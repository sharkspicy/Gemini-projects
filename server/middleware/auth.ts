import crypto from 'node:crypto';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { getSetting, setSetting } from '../db.js';
import { isDemoMode } from './demo.js';

const COOKIE_NAME = 'xtools_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 天
const MAX_FAILS = 8;
const WINDOW_MS = 15 * 60 * 1000; // 15 分钟防暴力破解窗口

interface FailRecord {
  count: number;
  resetAt: number;
}

const loginFailures = new Map<string, FailRecord>();

function getConfiguredPassword(): string {
  return (process.env.XTOOLS_AUTH_PASSWORD || '').trim();
}

export function isAuthEnabled(): boolean {
  if (isDemoMode()) return false;
  return getConfiguredPassword().length > 0;
}

function getSessionSecret(): string {
  const fromEnv = (process.env.XTOOLS_SESSION_SECRET || '').trim();
  if (fromEnv.length >= 16) return fromEnv;
  const fromDb = getSetting('auth_session_secret', '');
  if (fromDb && fromDb.length >= 32) return fromDb;
  const generated = crypto.randomBytes(32).toString('hex');
  setSetting('auth_session_secret', generated);
  return generated;
}

function passwordVersion(password: string): string {
  return crypto.createHash('sha256').update(`xtools-pv:${password}`).digest('hex').slice(0, 12);
}

function timingSafeCompareText(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function signSessionToken(password: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: 'owner',
      exp: Date.now() + SESSION_TTL_MS,
      pv: passwordVersion(password),
    }),
    'utf8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token: string, expectedPassword: string): boolean {
  if (!token || !token.includes('.')) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return false;

  const expectedSig = crypto.createHmac('sha256', getSessionSecret()).update(payloadB64).digest('base64url');
  const sigBuf = Buffer.from(sigB64, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return false;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      exp?: number;
      pv?: string;
    };
    if (typeof parsed.exp !== 'number' || parsed.exp < Date.now()) return false;
    if (parsed.pv !== passwordVersion(expectedPassword)) return false;
    return true;
  } catch {
    return false;
  }
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return proto === 'https';
}

function buildCookieHeader(value: string, maxAgeSec: number, secure: boolean): string {
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function checkRateLimit(ip: string): { blocked: boolean; waitMinutes: number } {
  const now = Date.now();
  const rec = loginFailures.get(ip);
  if (!rec) return { blocked: false, waitMinutes: 0 };
  if (rec.resetAt <= now) {
    loginFailures.delete(ip);
    return { blocked: false, waitMinutes: 0 };
  }
  if (rec.count >= MAX_FAILS) {
    return { blocked: true, waitMinutes: Math.max(1, Math.ceil((rec.resetAt - now) / 60000)) };
  }
  return { blocked: false, waitMinutes: 0 };
}

function recordFailure(ip: string): number {
  const now = Date.now();
  const existing = loginFailures.get(ip);
  if (!existing || existing.resetAt <= now) {
    loginFailures.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return MAX_FAILS - 1;
  }
  existing.count += 1;
  return Math.max(0, MAX_FAILS - existing.count);
}

export function isRequestAuthenticated(req: Request): boolean {
  const password = getConfiguredPassword();
  if (!password) return true;
  const cookies = parseCookies(req.headers.cookie);
  return verifySessionToken(cookies[COOKIE_NAME] || '', password);
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (isRequestAuthenticated(req)) {
    next();
    return;
  }
  res.status(401).json({
    error: '未登录或会话已过期，请先输入访问密码',
    auth_required: true,
  });
}

export const authRouter = Router();

authRouter.get('/status', (req, res) => {
  const demo = isDemoMode();
  const enabled = isAuthEnabled();
  res.json({
    auth_enabled: enabled,
    authenticated: enabled ? isRequestAuthenticated(req) : true,
    demo_mode: demo,
  });
});

authRouter.post('/login', (req, res) => {
  const expected = getConfiguredPassword();
  if (!expected) {
    res.json({ ok: true, auth_enabled: false });
    return;
  }

  const ip = getClientIp(req);
  const limit = checkRateLimit(ip);
  if (limit.blocked) {
    res.status(429).json({ error: `密码错误次数过多，请 ${limit.waitMinutes} 分钟后再试` });
    return;
  }

  const input = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!input || !timingSafeCompareText(input, expected)) {
    const remaining = recordFailure(ip);
    res.status(401).json({
      error: remaining > 0 ? `访问密码不正确（剩余 ${remaining} 次尝试机会）` : '密码错误次数过多，已暂时锁定 15 分钟',
    });
    return;
  }

  loginFailures.delete(ip);
  const token = signSessionToken(expected);
  res.setHeader('Set-Cookie', buildCookieHeader(token, Math.floor(SESSION_TTL_MS / 1000), isHttpsRequest(req)));
  res.json({ ok: true, auth_enabled: true });
});

authRouter.post('/logout', (req, res) => {
  res.setHeader('Set-Cookie', buildCookieHeader('', 0, isHttpsRequest(req)));
  res.json({ ok: true });
});
