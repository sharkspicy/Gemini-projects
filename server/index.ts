import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DATA_DIR, getDb, UPLOADS_DIR } from './db.js';
import { authRouter, isAuthEnabled, requireAuth } from './middleware/auth.js';
import { blockDemoWrites, isDemoMode } from './middleware/demo.js';
import { seedDemoDataIfNeeded } from './demoSeed.js';
import candidatesRouter from './routes/candidates.js';
import jobsRouter from './routes/jobs.js';
import dashboardRouter from './routes/dashboard.js';
import settingsRouter from './routes/settings.js';
import bridgeRouter from './routes/bridge.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.set('trust proxy', 1);
const PORT = Number(process.env.PORT) || 3100;
const HOST = process.env.HOST || undefined;
const EXTRA_ALLOWED_ORIGINS = new Set(
  (process.env.XTOOLS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
);

app.use(
  cors((req, cb) => {
    const origin = req.headers.origin;
    const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    let allowed = false;

    if (
      !origin ||
      origin.startsWith('http://localhost:') ||
      origin.startsWith('http://127.0.0.1:') ||
      origin.startsWith('chrome-extension://') ||
      origin.startsWith('edge-extension://') ||
      EXTRA_ALLOWED_ORIGINS.has(origin)
    ) {
      allowed = true;
    } else if (reqHost) {
      try {
        if (new URL(origin).host === reqHost) {
          allowed = true;
        }
      } catch {
        allowed = false;
      }
    }

    if (allowed) {
      cb(null, {
        origin: true,
        credentials: true,
        allowedHeaders: ['Content-Type', 'X-Bridge-Token'],
      });
    } else {
      cb(new Error('不允许的跨站来源'));
    }
  })
);
app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true }));

// 禁止缓存动态接口与上传简历资源，避免浏览器看到旧数据
app.use('/api', (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  next();
});

// 健康检查（供 Docker/systemd 探活使用，不含敏感数据）
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    auth_enabled: isAuthEnabled(),
    demo_mode: isDemoMode(),
    time: new Date().toISOString(),
  });
});

// 单用户登录鉴权路由（当配置了 XTOOLS_AUTH_PASSWORD 且非演示模式时生效）
app.use('/api/auth', authRouter);

// 公开演示模式全局只读写保护（禁止增删改，保护演示库不被访客破坏）
app.use('/api', blockDemoWrites);

// 浏览器扩展桥接路由（演示模式下禁用，正常模式使用独立 X-Bridge-Token 鉴权）
app.use('/api/bridge', (req, res, next) => {
  if (isDemoMode()) {
    res.status(403).json({ error: '公开演示模式已关闭浏览器扩展桥接接口', demo_readonly: true });
    return;
  }
  next();
}, bridgeRouter);

// 静态托管上传的原始简历文件（受单用户登录鉴权保护，防止公网未授权下载）
app.use(
  '/uploads',
  requireAuth,
  (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    next();
  },
  express.static(UPLOADS_DIR)
);

// 业务路由（均受单用户登录鉴权保护）
app.use('/api/candidates', requireAuth, candidatesRouter);
app.use('/api/jobs', requireAuth, jobsRouter);
app.use('/api/dashboard', requireAuth, dashboardRouter);
app.use('/api/settings', requireAuth, settingsRouter);

// 未匹配的 API 路由直接返回 404 JSON，避免落入前端 index.html
app.use('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API 路由不存在' });
});

// 生产环境托管前端静态构建产物（优先读取便携版环境变量，其次工作目录与相对产物目录）
const distCandidates = [
  process.env.XTOOLS_DIST_DIR ? path.resolve(process.env.XTOOLS_DIST_DIR) : '',
  path.resolve(process.cwd(), 'dist'),
  path.resolve(__dirname, '../../dist'),
  path.resolve(__dirname, '../dist'),
].filter(Boolean);
const distDir = distCandidates.find((dir) => fs.existsSync(path.join(dir, 'index.html')));

if (distDir) {
  app.use(
    express.static(distDir, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
        }
      },
    })
  );
  app.get('*', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

// 初始化数据库并启动
getDb();
await seedDemoDataIfNeeded();
const pidFile = process.env.XTOOLS_WRITE_PID === '1' ? path.join(DATA_DIR, '.xtools.pid') : '';
const onReady = () => {
  if (pidFile) {
    try {
      fs.writeFileSync(pidFile, String(process.pid), 'utf8');
    } catch {
      // ignore pid write failure
    }
  }
  const modeTag = isDemoMode()
    ? ' (🎬 公开只读演示模式)'
    : isAuthEnabled()
      ? ' (🔒 已启用登录密码保护)'
      : '';
  console.log(`✅ X-TOOLS 个人招聘工作站已启动: http://${HOST || '127.0.0.1'}:${PORT}${modeTag}`);
};
if (HOST) {
  app.listen(PORT, HOST, onReady);
} else {
  app.listen(PORT, onReady);
}
