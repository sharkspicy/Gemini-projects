import { Router, type Request, type Response, type NextFunction } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { v4 as uuidv4 } from 'uuid';
import {
  getDb,
  getOrCreateBridgeToken,
  getSetting,
  safeJsonParse,
  UPLOADS_DIR,
} from '../db.js';
import type { Candidate } from '../../shared/types.js';
import {
  calculateStability,
  calculateTotalWorkYears,
  detectMissingFields,
  parseResumeByRules,
} from '../services/parser.js';
import { scoreCandidateForJob } from '../services/scorer.js';
import { refineResumeWithDeepSeek } from '../services/deepseek.js';
import {
  applyCandidatePatch,
  getAllBenchmarks,
  ingestSingleResumeFile,
  linkAndScore,
  rescoreAllApplicationsForCandidate,
  rowToCandidate,
  rowToJob,
} from './candidates.js';

const router = Router();

/** 严格本机 + 扩展安全校验中间件 */
function verifyBridgeToken(req: Request, res: Response, next: NextFunction): void {
  // 允许预检请求
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }

  const provided = String(req.headers['x-bridge-token'] || '').trim();
  const expected = getOrCreateBridgeToken();

  if (!provided || provided.length !== expected.length) {
    res.status(401).json({ error: 'Bridge Token 无效或缺失，请在 X-TOOLS 设置页复制正确的联动密钥' });
    return;
  }

  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (!crypto.timingSafeEqual(a, b)) {
    res.status(401).json({ error: 'Bridge Token 校验失败' });
    return;
  }

  next();
}

router.use(verifyBridgeToken);

/** 1. 连通性探测 */
router.get('/ping', (_req, res) => {
  try {
    const db = getDb();
    const openJobs = (db.prepare("SELECT COUNT(*) as c FROM jobs WHERE status = 'open'").get() as { c: number }).c;
    const totalCandidates = (db.prepare('SELECT COUNT(*) as c FROM candidates').get() as { c: number }).c;
    res.json({
      ok: true,
      app: 'X-TOOLS',
      open_jobs: openJobs,
      total_candidates: totalCandidates,
      auto_archive_downloads: getSetting('bridge_auto_archive_downloads', 'true') === 'true',
      time: new Date().toISOString(),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

/** 2. 获取在招岗位列表 + 20 家 PCB 对标公司词表（用于插件侧边栏选岗 & 列表页大厂高亮） */
router.get('/jobs', (_req, res) => {
  try {
    const db = getDb();
    const rows = db
      .prepare("SELECT * FROM jobs WHERE status = 'open' ORDER BY updated_at DESC")
      .all() as Record<string, any>[];
    const jobs = rows.map(rowToJob);
    const benchmarks = getAllBenchmarks();
    res.json({ jobs, benchmarks });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

/** 辅助：在库中查找已有候选人（优先级：外部简历ID > 手机号 > 姓名+学校/公司） */
function findExistingCandidate(opts: {
  external_resume_id?: string;
  phone?: string;
  name?: string;
  school?: string;
  latest_company?: string;
}): Candidate | null {
  const db = getDb();
  const extId = (opts.external_resume_id || '').trim();
  if (extId) {
    const row = db.prepare('SELECT * FROM candidates WHERE external_resume_id = ? LIMIT 1').get(extId) as any;
    if (row) return rowToCandidate(row);
  }

  const phone = (opts.phone || '').replace(/\D/g, '');
  if (phone.length === 11) {
    const row = db.prepare('SELECT * FROM candidates WHERE phone = ? LIMIT 1').get(phone) as any;
    if (row) return rowToCandidate(row);
  }

  const name = (opts.name || '').trim();
  if (name && name.length >= 2 && !name.includes('*') && !name.includes('先生') && !name.includes('女士')) {
    const sameNameRows = db.prepare('SELECT * FROM candidates WHERE name = ?').all(name) as any[];
    if (sameNameRows.length === 1 && !opts.school && !opts.latest_company) {
      return rowToCandidate(sameNameRows[0]);
    }
    for (const r of sameNameRows) {
      const cand = rowToCandidate(r);
      const sameSchool = Boolean(opts.school && cand.school && cand.school.includes(opts.school));
      const sameCompany = Boolean(
        opts.latest_company && cand.work_experience?.some((w) => w.company && w.company.includes(opts.latest_company!))
      );
      if (sameSchool || sameCompany) return cand;
    }
  }
  return null;
}

/** 辅助：碰撞历史《招聘面试邀约统计表》 */
function findHistoricalInterview(phone?: string, name?: string): string | null {
  const db = getDb();
  const cleanPhone = (phone || '').replace(/\D/g, '');
  let hrHit: any = null;
  if (cleanPhone.length === 11) {
    hrHit = db
      .prepare('SELECT * FROM hiring_records WHERE phone = ? ORDER BY interview_date DESC LIMIT 1')
      .get(cleanPhone);
  }
  const cleanName = (name || '').trim();
  if (!hrHit && cleanName.length >= 2 && !cleanName.includes('*') && !cleanName.includes('先生') && !cleanName.includes('女士')) {
    hrHit = db
      .prepare('SELECT * FROM hiring_records WHERE candidate_name = ? ORDER BY interview_date DESC LIMIT 1')
      .get(cleanName);
  }
  if (!hrHit) return null;
  return `曾于 ${hrHit.interview_date || '历史'} 面试「${hrHit.department || ''}-${hrHit.position || ''}」（${hrHit.result || '记录'}）`;
}

/** 3. 列表页批量无感查重（仅读取当前页摘要，零爬虫请求） */
router.post('/check-batch', (req, res) => {
  try {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    const jobId = typeof req.body?.job_id === 'string' ? req.body.job_id.trim() : '';
    const db = getDb();

    const results = items.slice(0, 100).map((item: any) => {
      const existing = findExistingCandidate({
        external_resume_id: item.external_resume_id,
        phone: item.phone,
        name: item.name,
        school: item.school,
        latest_company: item.latest_company,
      });
      const historical = findHistoricalInterview(item.phone, item.name);

      if (existing) {
        const apps = db
          .prepare('SELECT job_id, stage, match_score FROM applications WHERE candidate_id = ? ORDER BY updated_at DESC')
          .all(existing.id) as Array<{ job_id: string; stage: string; match_score: number | null }>;
        const matchedApp = jobId ? apps.find((a) => a.job_id === jobId) : apps[0];
        const status = existing.is_blacklisted
          ? 'blacklisted'
          : historical
            ? 'historical_hit'
            : 'exists';

        return {
          key: item.key || item.external_resume_id || item.name || '',
          status,
          candidate_id: existing.id,
          name: existing.name,
          phone_saved: Boolean(existing.phone),
          contact_unlocked: Boolean(existing.contact_unlocked || existing.phone),
          stage: matchedApp?.stage || (apps[0]?.stage ?? '新入库'),
          match_score: matchedApp?.match_score ?? apps[0]?.match_score ?? null,
          historical_note: historical,
          blacklist_reason: existing.blacklist_reason || '',
        };
      }

      if (historical) {
        return {
          key: item.key || item.external_resume_id || item.name || '',
          status: 'historical_hit',
          historical_note: historical,
        };
      }

      return {
        key: item.key || item.external_resume_id || item.name || '',
        status: 'new',
      };
    });

    res.json({ results });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

/** 辅助：将网页提取文本 + DOM 结构化覆盖字段组装为标准 Candidate 预览对象 */
function buildParsedCandidateFromPage(body: any): Candidate {
  const rawText = String(body?.raw_text || '').trim();
  const overrides = (body?.overrides && typeof body.overrides === 'object') ? body.overrides : {};
  const parsed = parseResumeByRules(rawText, 'pcbjob_page.txt');

  const now = new Date().toISOString();
  const merged: Candidate = {
    id: 'preview',
    name: String(overrides.name || parsed.name || '').trim(),
    gender: String(overrides.gender || parsed.gender || '').trim(),
    age: overrides.age ?? parsed.age ?? null,
    phone: String(overrides.phone || parsed.phone || '').replace(/\D/g, '').slice(0, 11),
    wechat: String(overrides.wechat || parsed.wechat || '').trim(),
    email: String(overrides.email || parsed.email || '').trim(),
    hometown: String(overrides.hometown || parsed.hometown || '').trim(),
    current_city: String(overrides.current_city || parsed.current_city || '').trim(),
    target_city: String(overrides.target_city || parsed.target_city || '').trim(),
    accept_relocation_shift: parsed.accept_relocation_shift || '待确认',
    source_platform: 'PCB人才网',
    job_status: String(overrides.job_status || parsed.job_status || '未知'),
    earliest_start: parsed.earliest_start || '',
    leave_reason: '',
    current_salary: parsed.current_salary || '',
    expected_salary_min: overrides.expected_salary_min ?? parsed.expected_salary_min ?? null,
    expected_salary_max: overrides.expected_salary_max ?? parsed.expected_salary_max ?? null,
    expected_salary_text: String(overrides.expected_salary_text || parsed.expected_salary_text || ''),
    min_acceptable_salary: '',
    education_level: String(overrides.education_level || parsed.education_level || ''),
    is_full_time: overrides.is_full_time ?? parsed.is_full_time ?? null,
    school: String(overrides.school || parsed.school || ''),
    major: String(overrides.major || parsed.major || ''),
    certificates: Array.isArray(overrides.certificates)
      ? Array.from(new Set([...(parsed.certificates || []), ...overrides.certificates]))
      : parsed.certificates || [],
    target_position: String(overrides.target_position || parsed.target_position || ''),
    work_years: overrides.work_years ?? parsed.work_years ?? null,
    team_size: overrides.team_size ?? parsed.team_size ?? null,
    pcb_products: parsed.pcb_products || [],
    pcb_processes: parsed.pcb_processes || [],
    skills: parsed.skills || [],
    work_experience: Array.isArray(overrides.work_experience) && overrides.work_experience.length > 0
      ? overrides.work_experience
      : parsed.work_experience || [],
    education_history: parsed.education_history || [],
    stability_info: parsed.stability_info || {
      level: '待评估',
      avg_tenure_months: 0,
      job_count: 0,
      short_stints_count: 0,
      total_months: 0,
      note: '',
    },
    review_status: 'pending_review',
    verified_fields: [],
    missing_fields: parsed.missing_fields || [],
    is_blacklisted: false,
    blacklist_reason: '',
    file_name: '',
    file_path: '',
    file_type: 'manual',
    parse_method: 'bridge-dom',
    ocr_confidence: null,
    raw_text: rawText,
    notes: '',
    external_resume_id: String(body?.external_resume_id || '').trim(),
    source_url: String(body?.source_url || '').trim(),
    contact_unlocked: Boolean(overrides.phone || parsed.phone),
    created_at: now,
    updated_at: now,
  };

  if (merged.work_experience.length > 0) {
    merged.stability_info = calculateStability(merged.work_experience);
    if (!merged.work_years) {
      merged.work_years = calculateTotalWorkYears(merged.work_experience);
    }
  }
  merged.missing_fields = detectMissingFields(merged);
  return merged;
}

/** 4. 详情页 1 秒实时试算匹配度（不落库，花点数看电话前先评估！） */
router.post('/preview-score', async (req, res) => {
  try {
    const db = getDb();
    const jobId = String(req.body?.job_id || '').trim();
    const useAi = Boolean(req.body?.use_ai);
    if (!jobId) {
      return res.status(400).json({ error: '请先在侧边栏选择一个目标岗位' });
    }

    const jRow = db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId) as Record<string, any> | undefined;
    if (!jRow) return res.status(404).json({ error: '目标岗位不存在' });

    const candidate = buildParsedCandidateFromPage(req.body);
    const job = rowToJob(jRow);
    const benchmarks = getAllBenchmarks();
    const matchDetail = await scoreCandidateForJob(candidate, job, benchmarks, useAi);

    const existing = findExistingCandidate({
      external_resume_id: candidate.external_resume_id,
      phone: candidate.phone,
      name: candidate.name,
      school: candidate.school,
      latest_company: candidate.work_experience[0]?.company,
    });
    const historicalWarning = findHistoricalInterview(candidate.phone, candidate.name);

    res.json({
      parsed: {
        name: candidate.name,
        gender: candidate.gender,
        age: candidate.age,
        phone: candidate.phone,
        education_level: candidate.education_level,
        work_years: candidate.work_years,
        current_city: candidate.current_city,
        target_position: candidate.target_position,
        expected_salary_text: candidate.expected_salary_text,
        skills: candidate.skills,
        pcb_products: candidate.pcb_products,
        pcb_processes: candidate.pcb_processes,
        stability_info: candidate.stability_info,
        missing_fields: candidate.missing_fields,
      },
      match_detail: matchDetail,
      existing_candidate: existing
        ? {
            id: existing.id,
            name: existing.name,
            phone_saved: Boolean(existing.phone),
            is_blacklisted: existing.is_blacklisted,
            blacklist_reason: existing.blacklist_reason,
          }
        : null,
      historical_warning: historicalWarning,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

/** 5. 网页简历一键入库 / 智能合并（保留人工锁定字段 & 自动关联岗位算分） */
router.post('/ingest-page', async (req, res) => {
  try {
    const db = getDb();
    const jobId = typeof req.body?.job_id === 'string' && req.body.job_id.trim() ? req.body.job_id.trim() : null;
    const useDeepSeek = Boolean(req.body?.use_deepseek);
    const parsed = buildParsedCandidateFromPage(req.body);

    const existing = findExistingCandidate({
      external_resume_id: parsed.external_resume_id,
      phone: parsed.phone,
      name: parsed.name,
      school: parsed.school,
      latest_company: parsed.work_experience[0]?.company,
    });
    const historicalWarning = findHistoricalInterview(parsed.phone, parsed.name);
    const now = new Date().toISOString();

    if (existing) {
      const locked = new Set(existing.verified_fields || []);
      const patch: Partial<Candidate> = {
        skills: Array.from(new Set([...(existing.skills || []), ...(parsed.skills || [])])),
        certificates: Array.from(new Set([...(existing.certificates || []), ...(parsed.certificates || [])])),
        pcb_products: Array.from(new Set([...(existing.pcb_products || []), ...(parsed.pcb_products || [])])),
        pcb_processes: Array.from(new Set([...(existing.pcb_processes || []), ...(parsed.pcb_processes || [])])),
        external_resume_id: parsed.external_resume_id || existing.external_resume_id,
        source_url: parsed.source_url || existing.source_url,
        contact_unlocked: Boolean(existing.contact_unlocked || parsed.phone || existing.phone),
      };

      const scalarKeys: Array<keyof Candidate> = [
        'gender', 'age', 'phone', 'wechat', 'email', 'hometown', 'current_city', 'target_city',
        'job_status', 'expected_salary_min', 'expected_salary_max', 'expected_salary_text',
        'education_level', 'is_full_time', 'school', 'major', 'target_position', 'work_years', 'team_size',
      ];
      for (const k of scalarKeys) {
        if (locked.has(k)) continue;
        const val = parsed[k];
        if (val !== undefined && val !== null && val !== '' && val !== '未知') {
          (patch as any)[k] = val;
        }
      }
      if (!locked.has('work_experience') && parsed.work_experience.length > existing.work_experience.length) {
        patch.work_experience = parsed.work_experience;
        patch.stability_info = parsed.stability_info;
      }
      patch.missing_fields = detectMissingFields({ ...existing, ...patch });
      applyCandidatePatch(existing.id, patch);

      if (parsed.raw_text && parsed.raw_text.length > (existing.raw_text || '').length) {
        db.prepare('UPDATE candidates SET raw_text = ?, updated_at = ? WHERE id = ?').run(parsed.raw_text, now, existing.id);
      }

      db.prepare(
        'INSERT INTO followups (id, candidate_id, application_id, action_type, content, next_followup_date, created_at) VALUES (?, ?, NULL, ?, ?, ?, ?)'
      ).run(
        uuidv4(),
        existing.id,
        '插件同步',
        `从 PCB人才网 同步更新档案${parsed.phone ? '（已捕获联系方式）' : ''}${parsed.source_url ? `\n来源：${parsed.source_url}` : ''}`,
        '',
        now
      );

      let matchDetail = null;
      if (jobId) {
        const scored = await linkAndScore(existing.id, jobId, false);
        matchDetail = scored.match_detail;
      } else {
        await rescoreAllApplicationsForCandidate(existing.id);
      }

      return res.json({
        id: existing.id,
        name: existing.name || parsed.name,
        action: 'merged',
        historical_warning: historicalWarning,
        match_detail: matchDetail,
      });
    }

    // 新建入库
    const id = uuidv4();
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
        external_resume_id, source_url, contact_unlocked,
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
        '', '', 'manual', 'bridge-dom', NULL, ?, ?,
        ?, ?, ?,
        ?, ?
      )
    `).run(
      id,
      parsed.name || `PCB人才网_${parsed.external_resume_id || id.slice(0, 6)}`,
      parsed.gender,
      parsed.age,
      parsed.phone,
      parsed.wechat,
      parsed.email,
      parsed.hometown,
      parsed.current_city,
      parsed.target_city,
      parsed.accept_relocation_shift,
      'PCB人才网',
      parsed.job_status,
      parsed.earliest_start,
      parsed.leave_reason,
      parsed.current_salary,
      parsed.expected_salary_min,
      parsed.expected_salary_max,
      parsed.expected_salary_text,
      parsed.min_acceptable_salary,
      parsed.education_level,
      parsed.is_full_time === true ? 1 : parsed.is_full_time === false ? 0 : null,
      parsed.school,
      parsed.major,
      JSON.stringify(parsed.certificates),
      parsed.target_position,
      parsed.work_years,
      parsed.team_size,
      JSON.stringify(parsed.pcb_products),
      JSON.stringify(parsed.pcb_processes),
      JSON.stringify(parsed.skills),
      JSON.stringify(parsed.work_experience),
      JSON.stringify(parsed.education_history),
      JSON.stringify(parsed.stability_info),
      'pending_review',
      JSON.stringify(parsed.missing_fields),
      parsed.raw_text,
      historicalWarning ? `⚠️ ${historicalWarning}` : '',
      parsed.external_resume_id || '',
      parsed.source_url || '',
      parsed.phone ? 1 : 0,
      now,
      now
    );

    if (useDeepSeek) {
      const cRow = db.prepare('SELECT * FROM candidates WHERE id = ?').get(id) as any;
      if (cRow) {
        const aiRes = await refineResumeWithDeepSeek(rowToCandidate(cRow));
        if (aiRes.usedAi && Object.keys(aiRes.updated).length > 0) {
          applyCandidatePatch(id, aiRes.updated);
        }
      }
    }

    let matchDetail = null;
    if (jobId) {
      const scored = await linkAndScore(id, jobId, false);
      matchDetail = scored.match_detail;
    }

    res.json({
      id,
      name: parsed.name,
      action: 'imported',
      historical_warning: historicalWarning,
      match_detail: matchDetail,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

/** 6. 接管浏览器下载完成的 PCB 人才网简历文件，自动归档至 data/uploads/ 并入库合并 */
router.post('/ingest-downloaded-file', async (req, res) => {
  try {
    const {
      local_file_path,
      original_filename,
      job_id,
      external_resume_id,
      source_url,
      phone,
      candidate_name,
      use_deepseek,
    } = req.body || {};

    if (!local_file_path || typeof local_file_path !== 'string') {
      return res.status(400).json({ error: '缺少下载文件路径' });
    }

    const absSrc = path.resolve(local_file_path);
    if (!fs.existsSync(absSrc) || !fs.statSync(absSrc).isFile()) {
      return res.status(404).json({ error: '本地下载文件不存在，可能已被移动或仍在下载中' });
    }

    const ext = path.extname(original_filename || absSrc).toLowerCase();
    const allowedExts = new Set(['.pdf', '.docx', '.doc', '.html', '.htm', '.txt', '.png', '.jpg', '.jpeg']);
    if (!allowedExts.has(ext)) {
      return res.status(400).json({ error: `不支持的简历附件格式: ${ext}` });
    }

    // 计算 SHA-256 防完全重复附件
    const fileBuf = fs.readFileSync(absSrc);
    const fileHash = crypto.createHash('sha256').update(fileBuf).digest('hex');

    const dateTag = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const safeCandName = String(candidate_name || '').replace(/[\\/:*?"<>|\s]/g, '').slice(0, 20);
    const db = getDb();
    let safeJobTitle = '';
    if (typeof job_id === 'string' && job_id.trim()) {
      const jRow = db.prepare('SELECT title FROM jobs WHERE id = ?').get(job_id.trim()) as { title?: string } | undefined;
      if (jRow?.title) {
        safeJobTitle = jRow.title.replace(/[\\/:*?"<>|\s]/g, '').slice(0, 20);
      }
    }
    const cleanOriginalName =
      safeCandName
        ? `PCB人才网_${safeCandName}${safeJobTitle ? `_${safeJobTitle}` : ''}_${dateTag}${ext}`
        : path.basename(original_filename || absSrc);

    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    const destName = `${Date.now()}-${uuidv4().slice(0, 8)}${ext}`;
    const destAbs = path.join(UPLOADS_DIR, destName);
    fs.copyFileSync(absSrc, destAbs);

    // 同步归档一份规范命名的副本到用户指定目录（默认 E:\Administrator\Documents）
    let extraArchivePath = '';
    const archiveDir = getSetting('bridge_archive_dir', 'E:\\Administrator\\Documents').trim();
    if (archiveDir) {
      try {
        const resolvedArchiveDir = path.resolve(archiveDir);
        fs.mkdirSync(resolvedArchiveDir, { recursive: true });
        const baseNoExt = cleanOriginalName.slice(0, cleanOriginalName.length - ext.length);
        let targetPath = path.join(resolvedArchiveDir, cleanOriginalName);
        if (path.resolve(targetPath).toLowerCase() !== absSrc.toLowerCase()) {
          let seq = 1;
          while (fs.existsSync(targetPath)) {
            targetPath = path.join(resolvedArchiveDir, `${baseNoExt}_${seq}${ext}`);
            seq++;
          }
          fs.copyFileSync(absSrc, targetPath);
        }
        extraArchivePath = targetPath;
      } catch {
        // 自定义目录不可写时不阻塞主入库流程
      }
    }

    const result = await ingestSingleResumeFile({
      absFilePath: destAbs,
      relFilePath: `/uploads/${destName}`,
      originalName: cleanOriginalName,
      jobId: typeof job_id === 'string' && job_id.trim() ? job_id.trim() : null,
      useDeepSeek: Boolean(use_deepseek),
      duplicateStrategy: 'merge',
    });

    // 补全来源平台、外部ID、来源URL、文件哈希与网页捕获的手机号
    const patch: Partial<Candidate> = {
      source_platform: 'PCB人才网',
    };
    if (external_resume_id) patch.external_resume_id = String(external_resume_id).trim();
    if (source_url) patch.source_url = String(source_url).trim();
    const cleanPhone = String(phone || '').replace(/\D/g, '');
    if (cleanPhone.length === 11) {
      patch.phone = cleanPhone;
      patch.contact_unlocked = true;
    }
    applyCandidatePatch(result.id, patch);
    db.prepare('UPDATE candidates SET file_hash = ? WHERE id = ?').run(fileHash, result.id);

    res.json({
      ...result,
      archived_name: cleanOriginalName,
      extra_archive_path: extraArchivePath,
      file_hash: fileHash.slice(0, 12),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
