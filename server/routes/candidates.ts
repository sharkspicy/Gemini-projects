import { Router } from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { v4 as uuidv4 } from 'uuid';
import { createAutoSnapshot, getDb, safeJsonParse, UPLOADS_DIR } from '../db.js';
import type { BenchmarkCompany, Candidate, Job, WorkExperience } from '../../shared/types.js';
import {
  calculateStability,
  calculateTotalWorkYears,
  detectMissingFields,
  extractTextFromFile,
  parseResumeByRules,
} from '../services/parser.js';
import { refineResumeWithDeepSeek } from '../services/deepseek.js';
import { scoreCandidateForJob } from '../services/scorer.js';
import { buildCandidatesWorkbook } from '../services/excel.js';

const router = Router();

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const original = Buffer.from(file.originalname, 'latin1').toString('utf8');
    const ext = path.extname(original);
    cb(null, `${Date.now()}-${uuidv4().slice(0, 8)}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 30 * 1024 * 1024 },
});

// 列表查询排除大字段 raw_text，300~2000+ 简历秒级响应
const LIST_COLUMNS = `
  id, name, gender, age, phone, wechat, email, hometown, current_city, target_city,
  accept_relocation_shift, source_platform, job_status, earliest_start, leave_reason,
  current_salary, expected_salary_min, expected_salary_max, expected_salary_text, min_acceptable_salary,
  education_level, is_full_time, school, major, certificates,
  target_position, work_years, team_size, pcb_products, pcb_processes, skills,
  work_experience, education_history, stability_info,
  review_status, verified_fields, missing_fields,
  is_blacklisted, blacklist_reason,
  file_name, file_path, file_type, parse_method, ocr_confidence, notes,
  external_resume_id, source_url, contact_unlocked,
  created_at, updated_at
`;

export function rowToCandidate(row: Record<string, any>): Candidate {
  return {
    id: row.id,
    name: row.name || '',
    gender: row.gender || '',
    age: row.age ?? null,
    phone: row.phone || '',
    wechat: row.wechat || '',
    email: row.email || '',
    hometown: row.hometown || '',
    current_city: row.current_city || '',
    target_city: row.target_city || '',
    accept_relocation_shift: row.accept_relocation_shift || '待确认',
    source_platform: row.source_platform || '其他',
    job_status: row.job_status || '未知',
    earliest_start: row.earliest_start || '',
    leave_reason: row.leave_reason || '',
    current_salary: row.current_salary || '',
    expected_salary_min: row.expected_salary_min ?? null,
    expected_salary_max: row.expected_salary_max ?? null,
    expected_salary_text: row.expected_salary_text || '',
    min_acceptable_salary: row.min_acceptable_salary || '',
    education_level: row.education_level || '',
    is_full_time: row.is_full_time === 1 ? true : row.is_full_time === 0 ? false : null,
    school: row.school || '',
    major: row.major || '',
    certificates: safeJsonParse(row.certificates, []),
    target_position: row.target_position || '',
    work_years: row.work_years ?? null,
    team_size: row.team_size ?? null,
    pcb_products: safeJsonParse(row.pcb_products, []),
    pcb_processes: safeJsonParse(row.pcb_processes, []),
    skills: safeJsonParse(row.skills, []),
    work_experience: safeJsonParse(row.work_experience, []),
    education_history: safeJsonParse(row.education_history, []),
    stability_info: safeJsonParse(row.stability_info, {
      level: '待评估',
      avg_tenure_months: 0,
      job_count: 0,
      short_stints_count: 0,
      total_months: 0,
      note: '',
    }),
    review_status: row.review_status || 'pending_review',
    verified_fields: safeJsonParse(row.verified_fields, []),
    missing_fields: safeJsonParse(row.missing_fields, []),
    is_blacklisted: row.is_blacklisted === 1,
    blacklist_reason: row.blacklist_reason || '',
    file_name: row.file_name || '',
    file_path: row.file_path || '',
    file_type: row.file_type || 'manual',
    parse_method: row.parse_method || 'rule',
    ocr_confidence: row.ocr_confidence ?? null,
    raw_text: row.raw_text || '',
    notes: row.notes || '',
    external_resume_id: row.external_resume_id || '',
    source_url: row.source_url || '',
    contact_unlocked: row.contact_unlocked === 1 || Boolean(row.phone),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/** 安全清理不再被任何候选人引用的磁盘附件 */
export function cleanupOrphanUploadFile(relFilePath?: string): void {
  if (!relFilePath || !relFilePath.startsWith('/uploads/')) return;
  try {
    const db = getDb();
    const ref = db.prepare('SELECT COUNT(*) as c FROM candidates WHERE file_path = ?').get(relFilePath) as { c: number };
    if (ref.c === 0) {
      const base = path.basename(relFilePath);
      const abs = path.join(UPLOADS_DIR, base);
      if (fs.existsSync(abs)) fs.unlinkSync(abs);
    }
  } catch {
    // ignore file cleanup errors
  }
}

/** 列表 + 搜索 + 筛选（剥离 raw_text + 支持可选分页） */
router.get('/', (req, res) => {
  try {
    const db = getDb();
    const { q, review_status, source_platform, stability, blacklisted, page, page_size } = req.query;
    const rows = db.prepare(`SELECT ${LIST_COLUMNS} FROM candidates ORDER BY updated_at DESC`).all() as Record<string, any>[];
    let list = rows.map(rowToCandidate);

    if (typeof q === 'string' && q.trim()) {
      const kw = q.trim().toLowerCase();
      list = list.filter((c) => {
        const hay = [
          c.name, c.phone, c.wechat, c.target_position, c.school, c.major,
          c.skills.join(' '), c.certificates.join(' '), c.pcb_products.join(' '),
          c.pcb_processes.join(' '), c.work_experience.map((w) => `${w.company} ${w.title}`).join(' '),
          c.notes,
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(kw);
      });
    }
    if (review_status && review_status !== 'all') {
      list = list.filter((c) => c.review_status === review_status);
    }
    if (source_platform && source_platform !== 'all') {
      list = list.filter((c) => c.source_platform === source_platform);
    }
    if (stability && stability !== 'all') {
      list = list.filter((c) => c.stability_info?.level === stability);
    }
    if (blacklisted === 'true') {
      list = list.filter((c) => c.is_blacklisted);
    }

    const appRows = db.prepare('SELECT candidate_id, job_id, match_score, stage FROM applications').all() as any[];
    const appMap = new Map<string, Array<{ job_id: string; match_score: number | null; stage: string }>>();
    for (const a of appRows) {
      if (!appMap.has(a.candidate_id)) appMap.set(a.candidate_id, []);
      appMap.get(a.candidate_id)!.push(a);
    }

    // 关联历史《招聘面试邀约统计表》曾面记录预警
    const hrRows = db.prepare('SELECT candidate_name, phone, interview_date, department, position, result FROM hiring_records').all() as any[];
    const hrByPhone = new Map<string, any>();
    const hrByName = new Map<string, any>();
    for (const r of hrRows) {
      if (r.phone) hrByPhone.set(r.phone, r);
      if (r.candidate_name) hrByName.set(r.candidate_name, r);
    }

    const total = list.length;
    if (page && page_size) {
      const p = Math.max(1, Number(page) || 1);
      const ps = Math.min(200, Math.max(10, Number(page_size) || 50));
      list = list.slice((p - 1) * ps, p * ps);
    }

    const enriched = list.map((c) => {
      const hrHit = (c.phone && hrByPhone.get(c.phone)) || (c.name && hrByName.get(c.name)) || null;
      return {
        ...c,
        applications_summary: appMap.get(c.id) || [],
        historical_interview: hrHit
          ? `${hrHit.interview_date || '历史'} 曾面「${hrHit.department}-${hrHit.position}」(${hrHit.result})`
          : null,
      };
    });

    res.json({ candidates: enriched, total });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 导出候选人 Excel（支持脱敏参数 ?desensitize=true）
router.get('/export', async (req, res) => {
  try {
    const db = getDb();
    const desensitize = req.query.desensitize === 'true';
    const rows = db.prepare(`SELECT ${LIST_COLUMNS} FROM candidates ORDER BY updated_at DESC`).all() as Record<string, any>[];
    const candidates = rows.map(rowToCandidate);
    const wb = await buildCandidatesWorkbook(candidates, desensitize);

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const filename = encodeURIComponent(`X-TOOLS候选人库${desensitize ? '-脱敏版' : ''}-${new Date().toISOString().slice(0, 10)}.xlsx`);
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${filename}`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 单个候选人详情（含完整 raw_text、跟进记录 & 关联岗位）
router.get('/:id', (req, res) => {
  try {
    const db = getDb();
    const row = db.prepare('SELECT * FROM candidates WHERE id = ?').get(req.params.id) as Record<string, any> | undefined;
    if (!row) return res.status(404).json({ error: '候选人不存在' });

    const candidate = rowToCandidate(row);
    const followups = db
      .prepare('SELECT * FROM followups WHERE candidate_id = ? ORDER BY created_at DESC')
      .all(req.params.id);

    const applications = db
      .prepare(`
        SELECT a.*, j.title as job_title, j.department as job_department
        FROM applications a
        JOIN jobs j ON j.id = a.job_id
        WHERE a.candidate_id = ?
        ORDER BY a.updated_at DESC
      `)
      .all(req.params.id)
      .map((a: any) => ({
        ...a,
        match_detail: safeJsonParse(a.match_detail, null),
      }));

    res.json({ candidate, followups, applications });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export type DuplicateStrategy = 'merge' | 'skip' | 'create_new';

interface IngestResult {
  id: string;
  name: string;
  file_name: string;
  action: 'imported' | 'merged' | 'skipped';
  duplicate_warning?: string;
  historical_warning?: string;
  warning?: string;
  missing_count: number;
}

/**
 * 核心入库流水线：解析 + 历史面评碰撞预警 + 查重智能合并（保留人工锁与历史跟进）
 */
export async function ingestSingleResumeFile(opts: {
  absFilePath: string;
  relFilePath: string;
  originalName: string;
  jobId: string | null;
  useDeepSeek: boolean;
  duplicateStrategy: DuplicateStrategy;
}): Promise<IngestResult> {
  const { absFilePath, relFilePath, originalName, jobId, useDeepSeek, duplicateStrategy } = opts;
  const db = getDb();

  const extracted = await extractTextFromFile(absFilePath, originalName);
  const parsed = parseResumeByRules(extracted.rawText, originalName);

  // 1. 碰撞历史《招聘面试邀约统计表》防二次盲约
  let historicalWarning: string | undefined;
  const hrHit = parsed.phone
    ? (db.prepare('SELECT * FROM hiring_records WHERE phone = ? ORDER BY interview_date DESC LIMIT 1').get(parsed.phone) as any)
    : parsed.name && parsed.name.length >= 2
      ? (db.prepare('SELECT * FROM hiring_records WHERE candidate_name = ? ORDER BY interview_date DESC LIMIT 1').get(parsed.name) as any)
      : null;

  if (hrHit) {
    historicalWarning = `历史台账命中：曾在 ${hrHit.interview_date || '过往'} 应聘「${hrHit.department}-${hrHit.position}」，结果：${hrHit.result}`;
  }

  // 2. 查重匹配：优先手机号精确匹配，其次「姓名 + (同校 或 同最近公司)」
  let existingRow: any = null;
  if (parsed.phone) {
    existingRow = db.prepare('SELECT * FROM candidates WHERE phone = ? LIMIT 1').get(parsed.phone);
  }
  if (!existingRow && parsed.name && parsed.name.length >= 2) {
    const sameNameRows = db.prepare('SELECT * FROM candidates WHERE name = ?').all(parsed.name) as any[];
    for (const r of sameNameRows) {
      const cand = rowToCandidate(r);
      const latestComp = parsed.work_experience?.[0]?.company;
      const sameSchool = Boolean(parsed.school && cand.school && parsed.school === cand.school);
      const sameCompany = Boolean(
        latestComp && cand.work_experience?.some((w) => w.company && w.company === latestComp)
      );
      const sameFile = cand.file_name === originalName;
      if (sameSchool || sameCompany || sameFile) {
        existingRow = r;
        break;
      }
    }
  }

  // 策略分支 A：跳过重复
  if (existingRow && duplicateStrategy === 'skip') {
    cleanupOrphanUploadFile(relFilePath);
    const ex = rowToCandidate(existingRow);
    return {
      id: ex.id,
      name: ex.name,
      file_name: originalName,
      action: 'skipped',
      duplicate_warning: `已跳过重复简历（库中已有「${ex.name}」）`,
      historical_warning: historicalWarning,
      missing_count: ex.missing_fields.length,
    };
  }

  // 策略分支 B：智能合并更新（默认！保护人工锁字段 + 合并技能与经历 + 保留跟进记录）
  if (existingRow && duplicateStrategy === 'merge') {
    const existing = rowToCandidate(existingRow);
    const oldFilePath = existing.file_path;
    const locked = new Set(existing.verified_fields || []);

    const mergedWork = mergeWorkExperiences(existing.work_experience, parsed.work_experience || []);
    const computedYears = calculateTotalWorkYears(mergedWork);
    const mergedStability = calculateStability(mergedWork);

    const patch: Partial<Candidate> = {
      skills: Array.from(new Set([...(existing.skills || []), ...(parsed.skills || [])])),
      certificates: Array.from(new Set([...(existing.certificates || []), ...(parsed.certificates || [])])),
      pcb_products: Array.from(new Set([...(existing.pcb_products || []), ...(parsed.pcb_products || [])])),
      pcb_processes: Array.from(new Set([...(existing.pcb_processes || []), ...(parsed.pcb_processes || [])])),
      work_experience: locked.has('work_experience') ? existing.work_experience : mergedWork,
      stability_info: mergedStability,
    };

    const scalarKeys: Array<keyof Candidate> = [
      'gender', 'age', 'phone', 'wechat', 'email', 'hometown', 'current_city', 'target_city',
      'source_platform', 'job_status', 'earliest_start', 'expected_salary_min', 'expected_salary_max',
      'expected_salary_text', 'education_level', 'is_full_time', 'school', 'major', 'target_position', 'team_size',
    ];
    for (const k of scalarKeys) {
      if (locked.has(k)) continue;
      const newVal = parsed[k];
      if (newVal !== undefined && newVal !== null && newVal !== '' && newVal !== '未知') {
        (patch as any)[k] = newVal;
      }
    }
    if (!locked.has('work_years') && (parsed.work_years || computedYears)) {
      patch.work_years = parsed.work_years ?? computedYears;
    }

    // 更新原件路径与原文
    const now = new Date().toISOString();
    db.prepare(
      'UPDATE candidates SET file_name = ?, file_path = ?, file_type = ?, parse_method = ?, ocr_confidence = ?, raw_text = ?, updated_at = ? WHERE id = ?'
    ).run(
      originalName,
      relPathOrKeep(relFilePath, oldFilePath),
      extracted.fileType,
      extracted.parseMethod,
      extracted.ocrConfidence,
      extracted.rawText || existing.raw_text,
      now,
      existing.id
    );

    const combinedForMissing = { ...existing, ...patch };
    patch.missing_fields = detectMissingFields(combinedForMissing);
    applyCandidatePatch(existing.id, patch);

    if (oldFilePath && oldFilePath !== relFilePath) {
      cleanupOrphanUploadFile(oldFilePath);
    }

    db.prepare(
      'INSERT INTO followups (id, candidate_id, application_id, action_type, content, next_followup_date, created_at) VALUES (?, ?, NULL, ?, ?, ?, ?)'
    ).run(
      uuidv4(),
      existing.id,
      '简历合并',
      `检测到同人选新简历「${originalName}」（${parsed.source_platform}），已自动合并更新附件与履历（人工锁定字段已保护）。${historicalWarning ? `\n⚠️ ${historicalWarning}` : ''}`,
      '',
      now
    );

    let finalCand = rowToCandidate(db.prepare('SELECT * FROM candidates WHERE id = ?').get(existing.id) as any);
    if (useDeepSeek) {
      const aiRes = await refineResumeWithDeepSeek(finalCand);
      if (aiRes.usedAi && Object.keys(aiRes.updated).length > 0) {
        applyCandidatePatch(existing.id, aiRes.updated);
        finalCand = rowToCandidate(db.prepare('SELECT * FROM candidates WHERE id = ?').get(existing.id) as any);
      }
    }
    if (jobId) await linkAndScore(existing.id, jobId, false);
    else await rescoreAllApplicationsForCandidate(existing.id);

    return {
      id: existing.id,
      name: finalCand.name,
      file_name: originalName,
      action: 'merged',
      duplicate_warning: `已自动合并至已有档案「${finalCand.name}」，历史跟进已保留`,
      historical_warning: historicalWarning,
      warning: extracted.warning,
      missing_count: finalCand.missing_fields.length,
    };
  }

  // 策略分支 C：全新入库
  const id = uuidv4();
  const now = new Date().toISOString();
  const noteParts = [extracted.warning, historicalWarning ? `⚠️ ${historicalWarning}` : ''].filter(Boolean);

  db.prepare(`
    INSERT INTO candidates (
      id, name, gender, age, phone, wechat, email, hometown, current_city, target_city,
      accept_relocation_shift, source_platform, job_status, earliest_start, leave_reason,
      current_salary, expected_salary_min, expected_salary_max, expected_salary_text, min_acceptable_salary,
      education_level, is_full_time, school, major, certificates,
      target_position, work_years, team_size, pcb_products, pcb_processes, skills,
      work_experience, education_history, stability_info,
      review_status, verified_fields, missing_fields,
      is_blacklisted, blacklist_reason,
      file_name, file_path, file_type, parse_method, ocr_confidence, raw_text, notes,
      created_at, updated_at
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?,
      ?, '[]', ?,
      0, '',
      ?, ?, ?, ?, ?, ?, ?,
      ?, ?
    )
  `).run(
    id,
    parsed.name || originalName,
    parsed.gender || '',
    parsed.age ?? null,
    parsed.phone || '',
    parsed.wechat || '',
    parsed.email || '',
    parsed.hometown || '',
    parsed.current_city || '',
    parsed.target_city || '',
    parsed.accept_relocation_shift || '待确认',
    parsed.source_platform || '其他',
    parsed.job_status || '未知',
    parsed.earliest_start || '',
    parsed.leave_reason || '',
    parsed.current_salary || '',
    parsed.expected_salary_min ?? null,
    parsed.expected_salary_max ?? null,
    parsed.expected_salary_text || '',
    parsed.min_acceptable_salary || '',
    parsed.education_level || '',
    parsed.is_full_time === true ? 1 : parsed.is_full_time === false ? 0 : null,
    parsed.school || '',
    parsed.major || '',
    JSON.stringify(parsed.certificates || []),
    parsed.target_position || '',
    parsed.work_years ?? null,
    parsed.team_size ?? null,
    JSON.stringify(parsed.pcb_products || []),
    JSON.stringify(parsed.pcb_processes || []),
    JSON.stringify(parsed.skills || []),
    JSON.stringify(parsed.work_experience || []),
    JSON.stringify(parsed.education_history || []),
    JSON.stringify(parsed.stability_info || {}),
    parsed.review_status || 'pending_review',
    JSON.stringify(parsed.missing_fields || []),
    originalName,
    relFilePath,
    extracted.fileType,
    extracted.parseMethod,
    extracted.ocrConfidence,
    extracted.rawText,
    noteParts.join('\n'),
    now,
    now
  );

  if (historicalWarning) {
    db.prepare(
      'INSERT INTO followups (id, candidate_id, application_id, action_type, content, next_followup_date, created_at) VALUES (?, ?, NULL, ?, ?, ?, ?)'
    ).run(uuidv4(), id, '历史面评预警', historicalWarning, '', now);
  }

  let finalCandidate = rowToCandidate(db.prepare('SELECT * FROM candidates WHERE id = ?').get(id) as any);
  if (useDeepSeek) {
    const aiRes = await refineResumeWithDeepSeek(finalCandidate);
    if (aiRes.usedAi && Object.keys(aiRes.updated).length > 0) {
      applyCandidatePatch(id, aiRes.updated);
      finalCandidate = rowToCandidate(db.prepare('SELECT * FROM candidates WHERE id = ?').get(id) as any);
    }
  }
  if (jobId) {
    await linkAndScore(id, jobId, false);
  }

  return {
    id,
    name: finalCandidate.name,
    file_name: originalName,
    action: 'imported',
    historical_warning: historicalWarning,
    warning: extracted.warning,
    missing_count: finalCandidate.missing_fields.length,
  };
}

function relPathOrKeep(nextRel: string, oldRel: string): string {
  return nextRel || oldRel;
}

function mergeWorkExperiences(existing: WorkExperience[], incoming: WorkExperience[]): WorkExperience[] {
  const map = new Map<string, WorkExperience>();
  for (const w of [...incoming, ...existing]) {
    const key = (w.company || '').trim();
    if (!key) continue;
    if (!map.has(key)) {
      map.set(key, w);
    } else {
      const cur = map.get(key)!;
      map.set(key, {
        company: cur.company,
        title: cur.title || w.title,
        start_date: cur.start_date || w.start_date,
        end_date: cur.end_date || w.end_date,
        summary: (cur.summary && cur.summary.length >= (w.summary || '').length) ? cur.summary : w.summary,
      });
    }
  }
  return Array.from(map.values()).slice(0, 10);
}

// 批量上传解析简历（支持重复策略 merge/skip/create_new）
router.post('/upload', upload.array('files', 100), async (req, res) => {
  try {
    const files = (req.files as Express.Multer.File[]) || [];
    if (files.length === 0) return res.status(400).json({ error: '请选择至少一个简历文件' });

    const jobId = typeof req.body?.job_id === 'string' && req.body.job_id.trim() ? req.body.job_id.trim() : null;
    const useDeepSeek = req.body?.use_deepseek === 'true';
    const duplicateStrategy = (req.body?.duplicate_strategy as DuplicateStrategy) || 'merge';

    const results: IngestResult[] = [];
    for (const file of files) {
      const originalName = Buffer.from(file.originalname, 'latin1').toString('utf8');
      const relPath = `/uploads/${file.filename}`;
      const item = await ingestSingleResumeFile({
        absFilePath: file.path,
        relFilePath: relPath,
        originalName,
        jobId,
        useDeepSeek,
        duplicateStrategy,
      });
      results.push(item);
    }

    res.json({
      uploaded: results,
      count: results.length,
      importedCount: results.filter((r) => r.action === 'imported').length,
      mergedCount: results.filter((r) => r.action === 'merged').length,
      skippedCount: results.filter((r) => r.action === 'skipped').length,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 指定本地文件夹路径一键全量扫描增量入库（支持 300+ 历史简历 SSE 实时进度反馈！）
router.post('/scan-folder', async (req, res) => {
  const { folder_path, job_id, duplicate_strategy = 'merge', force_reimport = false } = req.body || {};
  if (!folder_path || typeof folder_path !== 'string' || !fs.existsSync(folder_path)) {
    return res.status(400).json({ error: '本地文件夹路径不存在，请检查路径是否正确' });
  }

  // 开启 SSE 流式进度推送
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const sendEvent = (payload: Record<string, any>) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  try {
    const allowedExts = new Set(['.pdf', '.docx', '.doc', '.png', '.jpg', '.jpeg', '.webp', '.bmp']);
    const allFiles: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (allowedExts.has(path.extname(entry.name).toLowerCase())) {
          allFiles.push(full);
        }
      }
    };
    walk(folder_path.trim());

    const db = getDb();
    const existingNames = new Set(
      (db.prepare('SELECT file_name FROM candidates').all() as Array<{ file_name: string }>).map((r) => r.file_name)
    );

    const toProcess = force_reimport
      ? allFiles
      : allFiles.filter((f) => !existingNames.has(path.basename(f)));
    const alreadySkipped = allFiles.length - toProcess.length;

    sendEvent({
      type: 'start',
      totalFound: allFiles.length,
      toProcess: toProcess.length,
      alreadySkipped,
    });

    let imported = 0;
    let merged = 0;
    let skipped = alreadySkipped;
    let historicalHits = 0;
    let current = 0;

    // 受控并发（每批 3 个文件），兼顾速度与 UI 流式平滑刷新
    const CONCURRENCY = 3;
    for (let i = 0; i < toProcess.length; i += CONCURRENCY) {
      const batch = toProcess.slice(i, i + CONCURRENCY);
      await Promise.all(
        batch.map(async (srcPath) => {
          const originalName = path.basename(srcPath);
          const ext = path.extname(originalName);
          const destName = `${Date.now()}-${uuidv4().slice(0, 8)}${ext}`;
          const destAbs = path.join(UPLOADS_DIR, destName);
          fs.copyFileSync(srcPath, destAbs);

          try {
            const r = await ingestSingleResumeFile({
              absFilePath: destAbs,
              relFilePath: `/uploads/${destName}`,
              originalName,
              jobId: job_id || null,
              useDeepSeek: false,
              duplicateStrategy: duplicate_strategy as DuplicateStrategy,
            });
            current++;
            if (r.action === 'imported') imported++;
            else if (r.action === 'merged') merged++;
            else skipped++;
            if (r.historical_warning) historicalHits++;

            sendEvent({
              type: 'progress',
              current,
              total: toProcess.length,
              fileName: originalName,
              candidateName: r.name,
              action: r.action,
              historicalWarning: r.historical_warning,
            });
          } catch (e: any) {
            current++;
            cleanupOrphanUploadFile(`/uploads/${destName}`);
            sendEvent({
              type: 'progress',
              current,
              total: toProcess.length,
              fileName: originalName,
              action: 'error',
              error: e.message,
            });
          }
        })
      );
    }

    sendEvent({
      type: 'done',
      totalFound: allFiles.length,
      imported,
      merged,
      skipped,
      historicalHits,
    });
    res.end();
  } catch (err: any) {
    sendEvent({ type: 'error', error: err.message });
    res.end();
  }
});

// 手动新建候选人
router.post('/', (req, res) => {
  try {
    const db = getDb();
    const id = uuidv4();
    const now = new Date().toISOString();
    const body = req.body || {};
    const workExp = Array.isArray(body.work_experience) ? body.work_experience : [];
    const stability = calculateStability(workExp);
    const missing = detectMissingFields(body);

    db.prepare(`
      INSERT INTO candidates (
        id, name, gender, age, phone, wechat, email, hometown, current_city, target_city,
        source_platform, job_status, expected_salary_min, expected_salary_max, expected_salary_text,
        education_level, is_full_time, school, major, certificates,
        target_position, work_years, team_size, pcb_products, pcb_processes, skills,
        work_experience, education_history, stability_info,
        review_status, verified_fields, missing_fields,
        file_type, parse_method, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', 'manual', ?, ?, ?)
    `).run(
      id,
      body.name || '未命名候选人',
      body.gender || '',
      body.age ?? null,
      body.phone || '',
      body.wechat || '',
      body.email || '',
      body.hometown || '',
      body.current_city || '',
      body.target_city || '',
      body.source_platform || 'BOSS直聘',
      body.job_status || '未知',
      body.expected_salary_min ?? null,
      body.expected_salary_max ?? null,
      body.expected_salary_text || '',
      body.education_level || '',
      body.is_full_time === true ? 1 : body.is_full_time === false ? 0 : null,
      body.school || '',
      body.major || '',
      JSON.stringify(body.certificates || []),
      body.target_position || '',
      body.work_years ?? calculateTotalWorkYears(workExp),
      body.team_size ?? null,
      JSON.stringify(body.pcb_products || []),
      JSON.stringify(body.pcb_processes || []),
      JSON.stringify(body.skills || []),
      JSON.stringify(workExp),
      JSON.stringify(body.education_history || []),
      JSON.stringify(stability),
      body.review_status || 'verified',
      JSON.stringify(body.verified_fields || []),
      JSON.stringify(missing),
      body.notes || '',
      now,
      now
    );

    const created = rowToCandidate(db.prepare('SELECT * FROM candidates WHERE id = ?').get(id) as any);
    res.json({ candidate: created });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 人工复核 & 更新候选人信息（支持 verified_fields 自由加锁/解锁 + 自动重算适配分）
router.put('/:id', async (req, res) => {
  try {
    const db = getDb();
    const existingRow = db.prepare('SELECT * FROM candidates WHERE id = ?').get(req.params.id) as any;
    if (!existingRow) return res.status(404).json({ error: '候选人不存在' });

    const existing = rowToCandidate(existingRow);
    const body = req.body || {};

    const lockedSet = new Set<string>(
      Array.isArray(body.verified_fields) ? body.verified_fields : existing.verified_fields || []
    );
    if (body.mark_verified) {
      const lockable = [
        'name', 'gender', 'age', 'phone', 'wechat', 'email', 'hometown', 'current_city', 'target_city',
        'job_status', 'expected_salary_min', 'expected_salary_max', 'education_level', 'is_full_time',
        'school', 'major', 'work_years', 'team_size', 'certificates', 'work_experience',
      ];
      for (const k of lockable) {
        if (body[k] !== undefined && body[k] !== null && body[k] !== '') {
          lockedSet.add(k);
        }
      }
    }

    const workExp = Array.isArray(body.work_experience) ? body.work_experience : existing.work_experience;
    const stability = calculateStability(workExp);
    const mergedForCheck: Partial<Candidate> = {
      ...existing,
      ...body,
      work_experience: workExp,
      stability_info: stability,
    };
    const missing = detectMissingFields(mergedForCheck);

    applyCandidatePatch(req.params.id, {
      ...body,
      work_experience: workExp,
      stability_info: stability,
      verified_fields: Array.from(lockedSet),
      missing_fields: missing,
      review_status: body.mark_verified ? 'verified' : body.review_status ?? existing.review_status,
    });

    if (body.mark_verified) {
      db.prepare(
        'INSERT INTO followups (id, candidate_id, application_id, action_type, content, next_followup_date, created_at) VALUES (?, ?, NULL, ?, ?, ?, ?)'
      ).run(uuidv4(), req.params.id, '人工复核', '完成人工复核并核实关键档案信息，已触发岗位适配分重算。', '', new Date().toISOString());
    }

    await rescoreAllApplicationsForCandidate(req.params.id);

    const updated = rowToCandidate(db.prepare('SELECT * FROM candidates WHERE id = ?').get(req.params.id) as any);
    res.json({ candidate: updated });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 调用 DeepSeek 深度精提（保护人工已锁定字段）
router.post('/:id/deepseek-refine', async (req, res) => {
  try {
    const db = getDb();
    const row = db.prepare('SELECT * FROM candidates WHERE id = ?').get(req.params.id) as any;
    if (!row) return res.status(404).json({ error: '候选人不存在' });

    const existing = rowToCandidate(row);
    const result = await refineResumeWithDeepSeek(existing);
    if (!result.usedAi) {
      return res.status(400).json({ error: result.message || 'DeepSeek 不可用' });
    }

    applyCandidatePatch(req.params.id, result.updated);
    await rescoreAllApplicationsForCandidate(req.params.id);

    const updated = rowToCandidate(db.prepare('SELECT * FROM candidates WHERE id = ?').get(req.params.id) as any);
    res.json({ candidate: updated, message: 'DeepSeek 精提完成（已自动保护人工复核锁定字段）' });
  } catch (err: any) {
    res.status(500).json({ error: `DeepSeek 解析失败：${err.message}` });
  }
});

// 添加跟进记录
router.post('/:id/followups', (req, res) => {
  try {
    const db = getDb();
    const { action_type, content, next_followup_date, application_id } = req.body || {};
    if (!content?.trim()) return res.status(400).json({ error: '跟进内容不能为空' });

    const id = uuidv4();
    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO followups (id, candidate_id, application_id, action_type, content, next_followup_date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(id, req.params.id, application_id || null, action_type || '电话沟通', content.trim(), next_followup_date || '', now);

    if (application_id && next_followup_date) {
      db.prepare('UPDATE applications SET next_followup_date = ?, updated_at = ? WHERE id = ?').run(
        next_followup_date,
        now,
        application_id
      );
    }

    res.json({ id, created_at: now });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 删除候选人（同步回收无引用的物理附件）
router.delete('/:id', (req, res) => {
  try {
    const db = getDb();
    const row = db.prepare('SELECT file_path FROM candidates WHERE id = ?').get(req.params.id) as { file_path?: string } | undefined;
    db.prepare('DELETE FROM candidates WHERE id = ?').run(req.params.id);
    if (row?.file_path) {
      cleanupOrphanUploadFile(row.file_path);
    }
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 批量删除候选人（前自动创建快照 + 回收磁盘原件）
router.post('/batch-delete', (req, res) => {
  try {
    const ids: string[] = Array.isArray(req.body?.ids) ? req.body.ids : [];
    if (ids.length === 0) return res.status(400).json({ error: '未选择候选人' });
    createAutoSnapshot(`批量删除${ids.length}人前`);
    const db = getDb();
    const getStmt = db.prepare('SELECT file_path FROM candidates WHERE id = ?');
    const delStmt = db.prepare('DELETE FROM candidates WHERE id = ?');
    const paths: string[] = [];
    for (const id of ids) {
      const r = getStmt.get(id) as { file_path?: string } | undefined;
      if (r?.file_path) paths.push(r.file_path);
      delStmt.run(id);
    }
    for (const p of paths) cleanupOrphanUploadFile(p);
    res.json({ deleted: ids.length });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export function applyCandidatePatch(id: string, patch: Partial<Candidate>): void {
  const db = getDb();
  const jsonFields = new Set([
    'certificates', 'pcb_products', 'pcb_processes', 'skills',
    'work_experience', 'education_history', 'stability_info',
    'verified_fields', 'missing_fields',
  ]);
  const boolFields = new Set(['is_full_time', 'is_blacklisted', 'contact_unlocked']);
  const allowedFields = new Set([
    'name', 'gender', 'age', 'phone', 'wechat', 'email', 'hometown', 'current_city', 'target_city',
    'accept_relocation_shift', 'source_platform', 'job_status', 'earliest_start', 'leave_reason',
    'current_salary', 'expected_salary_min', 'expected_salary_max', 'expected_salary_text', 'min_acceptable_salary',
    'education_level', 'is_full_time', 'school', 'major', 'certificates',
    'target_position', 'work_years', 'team_size', 'pcb_products', 'pcb_processes', 'skills',
    'work_experience', 'education_history', 'stability_info',
    'review_status', 'verified_fields', 'missing_fields',
    'is_blacklisted', 'blacklist_reason', 'parse_method', 'notes',
    'external_resume_id', 'source_url', 'contact_unlocked',
  ]);

  const sets: string[] = [];
  const params: any[] = [];

  for (const [key, val] of Object.entries(patch)) {
    if (!allowedFields.has(key) || val === undefined) continue;
    sets.push(`${key} = ?`);
    if (jsonFields.has(key)) {
      params.push(JSON.stringify(val));
    } else if (boolFields.has(key)) {
      params.push(val === true ? 1 : val === false ? 0 : null);
    } else {
      params.push(val);
    }
  }

  if (sets.length === 0) return;
  sets.push('updated_at = ?');
  params.push(new Date().toISOString());
  params.push(id);

  db.prepare(`UPDATE candidates SET ${sets.join(', ')} WHERE id = ?`).run(...params);
}

export function getAllBenchmarks(): BenchmarkCompany[] {
  const rows = getDb().prepare('SELECT * FROM benchmark_companies ORDER BY tier ASC, name ASC').all() as any[];
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    aliases: safeJsonParse(r.aliases, []),
    tier: r.tier,
    category: r.category,
    notes: r.notes || '',
  }));
}

export function rowToJob(row: Record<string, any>): Job {
  return {
    id: row.id,
    title: row.title,
    department: row.department || '',
    category: row.category || '',
    level: row.level || '',
    headcount: row.headcount || 1,
    target_city: row.target_city || '',
    salary_min: row.salary_min ?? null,
    salary_max: row.salary_max ?? null,
    min_education: row.min_education || '不限',
    require_full_time: row.require_full_time === 1,
    min_years: row.min_years ?? null,
    max_years: row.max_years ?? null,
    min_age: row.min_age ?? null,
    max_age: row.max_age ?? null,
    required_skills: safeJsonParse(row.required_skills, []),
    responsibilities: row.responsibilities || '',
    weights: safeJsonParse(row.weights, {} as any),
    redlines: safeJsonParse(row.redlines, []),
    status: row.status || 'open',
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function linkAndScore(candidateId: string, jobId: string, useAi = false): Promise<any> {
  const db = getDb();
  const cRow = db.prepare('SELECT * FROM candidates WHERE id = ?').get(candidateId) as any;
  const jRow = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId) as any;
  if (!cRow || !jRow) throw new Error('候选人或岗位不存在');

  const candidate = rowToCandidate(cRow);
  const job = rowToJob(jRow);
  const benchmarks = getAllBenchmarks();
  const detail = await scoreCandidateForJob(candidate, job, benchmarks, useAi);

  const now = new Date().toISOString();
  const existing = db
    .prepare('SELECT id FROM applications WHERE candidate_id = ? AND job_id = ?')
    .get(candidateId, jobId) as { id: string } | undefined;

  if (existing) {
    db.prepare('UPDATE applications SET match_score = ?, match_detail = ?, updated_at = ? WHERE id = ?').run(
      detail.total_score,
      JSON.stringify(detail),
      now,
      existing.id
    );
    return { id: existing.id, candidate_name: candidate.name, match_detail: detail };
  } else {
    const id = uuidv4();
    const initialStage = candidate.review_status === 'pending_review' ? '待复核' : '初筛通过';
    db.prepare(`
      INSERT INTO applications (id, candidate_id, job_id, stage, match_score, match_detail, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, candidateId, jobId, initialStage, detail.total_score, JSON.stringify(detail), now, now);
    return { id, candidate_name: candidate.name, match_detail: detail };
  }
}

export async function rescoreAllApplicationsForCandidate(candidateId: string): Promise<void> {
  const db = getDb();
  const apps = db.prepare('SELECT job_id FROM applications WHERE candidate_id = ?').all(candidateId) as Array<{ job_id: string }>;
  for (const a of apps) {
    await linkAndScore(candidateId, a.job_id, false);
  }
}

export default router;
