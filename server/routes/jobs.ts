import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { getDb, getSetting, safeJsonParse } from '../db.js';
import { DEFAULT_SCORING_WEIGHTS } from '../../shared/types.js';
import { linkAndScore, rowToCandidate, rowToJob } from './candidates.js';
import { generateRecommendationWithDeepSeek } from '../services/deepseek.js';

const router = Router();

// 获取所有岗位（含关联候选人数、待复核数、平均适配分）
router.get('/', (_req, res) => {
  try {
    const db = getDb();
    const rows = db.prepare('SELECT * FROM jobs ORDER BY created_at DESC').all() as any[];
    const jobs = rows.map(rowToJob);

    const statsRows = db
      .prepare(`
        SELECT job_id, COUNT(*) as total_apps,
               SUM(CASE WHEN stage IN ('初试','复试','终试/谈薪') THEN 1 ELSE 0 END) as interviewing,
               SUM(CASE WHEN stage IN ('已发Offer','待入职','已入职','已过试用期') THEN 1 ELSE 0 END) as offered,
               AVG(match_score) as avg_score
        FROM applications
        GROUP BY job_id
      `)
      .all() as any[];

    const statMap = new Map(statsRows.map((s) => [s.job_id, s]));
    const enriched = jobs.map((j) => ({
      ...j,
      stats: statMap.get(j.id) || { total_apps: 0, interviewing: 0, offered: 0, avg_score: null },
    }));

    res.json({ jobs: enriched });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 新建岗位
router.post('/', (req, res) => {
  try {
    const db = getDb();
    const b = req.body || {};
    if (!b.title?.trim()) return res.status(400).json({ error: '岗位名称不能为空' });

    const id = uuidv4();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO jobs (
        id, title, department, category, level, headcount, target_city,
        salary_min, salary_max, min_education, require_full_time,
        min_years, max_years, min_age, max_age, required_skills,
        responsibilities, weights, redlines, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      b.title.trim(),
      b.department || '工程部',
      b.category || '工程',
      b.level || '工程师/专员',
      Number(b.headcount) || 1,
      b.target_city || '深圳',
      b.salary_min ?? null,
      b.salary_max ?? null,
      b.min_education || '大专',
      b.require_full_time ? 1 : 0,
      b.min_years ?? null,
      b.max_years ?? null,
      b.min_age ?? null,
      b.max_age ?? null,
      JSON.stringify(b.required_skills || []),
      b.responsibilities || '',
      JSON.stringify(b.weights || DEFAULT_SCORING_WEIGHTS),
      JSON.stringify(b.redlines || []),
      b.status || 'open',
      now,
      now
    );

    const job = rowToJob(db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as any);
    res.json({ job });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 更新岗位配置（权重或红线变更后自动重算该岗位下所有候选人适配分）
router.put('/:id', async (req, res) => {
  try {
    const db = getDb();
    const existing = db.prepare('SELECT * FROM jobs WHERE id = ?').get(req.params.id) as any;
    if (!existing) return res.status(404).json({ error: '岗位不存在' });

    const b = req.body || {};
    const now = new Date().toISOString();
    db.prepare(`
      UPDATE jobs SET
        title = ?, department = ?, category = ?, level = ?, headcount = ?, target_city = ?,
        salary_min = ?, salary_max = ?, min_education = ?, require_full_time = ?,
        min_years = ?, max_years = ?, min_age = ?, max_age = ?, required_skills = ?,
        responsibilities = ?, weights = ?, redlines = ?, status = ?, updated_at = ?
      WHERE id = ?
    `).run(
      b.title ?? existing.title,
      b.department ?? existing.department,
      b.category ?? existing.category,
      b.level ?? existing.level,
      b.headcount ?? existing.headcount,
      b.target_city ?? existing.target_city,
      b.salary_min !== undefined ? b.salary_min : existing.salary_min,
      b.salary_max !== undefined ? b.salary_max : existing.salary_max,
      b.min_education ?? existing.min_education,
      b.require_full_time !== undefined ? (b.require_full_time ? 1 : 0) : existing.require_full_time,
      b.min_years !== undefined ? b.min_years : existing.min_years,
      b.max_years !== undefined ? b.max_years : existing.max_years,
      b.min_age !== undefined ? b.min_age : existing.min_age,
      b.max_age !== undefined ? b.max_age : existing.max_age,
      b.required_skills ? JSON.stringify(b.required_skills) : existing.required_skills,
      b.responsibilities ?? existing.responsibilities,
      b.weights ? JSON.stringify(b.weights) : existing.weights,
      b.redlines ? JSON.stringify(b.redlines) : existing.redlines,
      b.status ?? existing.status,
      now,
      req.params.id
    );

    const apps = db.prepare('SELECT candidate_id FROM applications WHERE job_id = ?').all(req.params.id) as Array<{ candidate_id: string }>;
    for (const a of apps) {
      await linkAndScore(a.candidate_id, req.params.id, false);
    }

    const job = rowToJob(db.prepare('SELECT * FROM jobs WHERE id = ?').get(req.params.id) as any);
    res.json({ job });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 删除岗位
router.delete('/:id', (req, res) => {
  try {
    getDb().prepare('DELETE FROM jobs WHERE id = ?').run(req.params.id);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 获取某岗位下所有候选人（附带推荐简报所需完整字段，避免二次请求）
router.get('/:id/applications', (req, res) => {
  try {
    const db = getDb();
    const rows = db
      .prepare(`
        SELECT a.*,
               c.name as candidate_name,
               c.gender as candidate_gender,
               c.age as candidate_age,
               c.phone as candidate_phone,
               c.wechat as candidate_wechat,
               c.review_status as candidate_review_status,
               c.stability_info as candidate_stability_raw,
               c.work_years as candidate_work_years,
               c.education_level as candidate_education,
               c.is_full_time as candidate_is_full_time,
               c.school as candidate_school,
               c.major as candidate_major,
               c.current_salary as candidate_current_salary,
               c.expected_salary_min as candidate_salary_min,
               c.expected_salary_max as candidate_salary_max,
               c.expected_salary_text as candidate_salary,
               c.job_status as candidate_job_status,
               c.earliest_start as candidate_earliest_start,
               c.leave_reason as candidate_leave_reason,
               c.team_size as candidate_team_size,
               c.certificates as candidate_certificates,
               c.pcb_products as candidate_pcb_products,
               c.pcb_processes as candidate_pcb_processes,
               c.work_experience as candidate_work_experience,
               c.source_platform as candidate_source,
               c.file_path as candidate_file_path,
               c.file_name as candidate_file_name,
               c.file_type as candidate_file_type
        FROM applications a
        JOIN candidates c ON c.id = a.candidate_id
        WHERE a.job_id = ?
        ORDER BY a.match_score DESC, a.updated_at DESC
      `)
      .all(req.params.id) as any[];

    const applications = rows.map((r) => {
      const stab = safeJsonParse<any>(r.candidate_stability_raw, {});
      return {
        ...r,
        candidate_is_full_time: r.candidate_is_full_time === 1 ? true : r.candidate_is_full_time === 0 ? false : null,
        candidate_stability: stab?.level || '待评估',
        candidate_stability_note: stab?.note || '',
        candidate_certificates: safeJsonParse(r.candidate_certificates, []),
        candidate_pcb_products: safeJsonParse(r.candidate_pcb_products, []),
        candidate_pcb_processes: safeJsonParse(r.candidate_pcb_processes, []),
        candidate_work_experience: safeJsonParse(r.candidate_work_experience, []),
        match_detail: safeJsonParse(r.match_detail, null),
      };
    });

    res.json({ applications });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 批量关联候选人到岗位并打分（受控并发 + 支持 ?stream=true SSE 实时进度）
router.post('/:id/score', async (req, res) => {
  const { candidate_ids, use_ai } = req.body || {};
  const streamMode = req.query.stream === 'true';
  const db = getDb();

  let ids: string[] = Array.isArray(candidate_ids) ? candidate_ids : [];
  if (ids.length === 0) {
    ids = (db.prepare('SELECT id FROM candidates WHERE is_blacklisted = 0').all() as Array<{ id: string }>).map((r) => r.id);
  }

  if (streamMode) {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
  }

  const sendSse = (data: Record<string, any>) => {
    if (streamMode) res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  try {
    sendSse({ type: 'start', total: ids.length });
    const scored: any[] = [];
    let current = 0;
    const concurrency = use_ai ? 4 : 10;

    for (let i = 0; i < ids.length; i += concurrency) {
      const batch = ids.slice(i, i + concurrency);
      await Promise.all(
        batch.map(async (cid) => {
          const r = await linkAndScore(cid, req.params.id, Boolean(use_ai));
          current++;
          scored.push({ candidate_id: cid, ...r });
          sendSse({
            type: 'progress',
            current,
            total: ids.length,
            candidateName: r.candidate_name,
            score: r.match_detail?.total_score,
          });
        })
      );
    }

    if (streamMode) {
      sendSse({ type: 'done', count: scored.length });
      res.end();
    } else {
      res.json({ count: scored.length, scored });
    }
  } catch (err: any) {
    if (streamMode) {
      sendSse({ type: 'error', error: err.message });
      res.end();
    } else {
      res.status(500).json({ error: err.message });
    }
  }
});

// 更新单个关联记录的推进阶段 / 流失原因 / 面试时间 -> 自动同步写入《招聘面试邀约统计表》！
router.put('/applications/:appId', (req, res) => {
  try {
    const db = getDb();
    const existing = db.prepare('SELECT * FROM applications WHERE id = ?').get(req.params.appId) as any;
    if (!existing) return res.status(404).json({ error: '关联记录不存在' });

    const { stage, loss_reason, next_followup_date, recruiter, interview_date, notes } = req.body || {};
    const nextStage = stage ?? existing.stage;
    const nextInterviewDate = interview_date ?? existing.interview_date;
    const nextLossReason = loss_reason ?? existing.loss_reason;
    const nextNotes = notes ?? existing.notes;
    const defaultRecruiter = getSetting('default_recruiter', '我');
    const nextRecruiter = recruiter ?? (existing.recruiter || defaultRecruiter);
    const now = new Date().toISOString();

    db.prepare(`
      UPDATE applications SET
        stage = ?, loss_reason = ?, next_followup_date = ?, recruiter = ?, interview_date = ?, notes = ?, updated_at = ?
      WHERE id = ?
    `).run(
      nextStage,
      nextLossReason,
      next_followup_date ?? existing.next_followup_date,
      nextRecruiter,
      nextInterviewDate,
      nextNotes,
      now,
      req.params.appId
    );

    if (stage && stage !== existing.stage) {
      db.prepare(
        'INSERT INTO followups (id, candidate_id, application_id, action_type, content, next_followup_date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(
        uuidv4(),
        existing.candidate_id,
        req.params.appId,
        '状态变更',
        `推进状态变更为「${nextStage}」${nextInterviewDate ? `（面试排期：${nextInterviewDate}）` : ''}${nextLossReason ? `（原因：${nextLossReason}）` : ''}`,
        next_followup_date || '',
        now
      );
    }

    // 双表联动：当进入初试/复试/录用/入职/爽约/面试淘汰阶段时，自动同步到 hiring_records 台账表！
    const syncStages = new Set(['初试', '复试', '终试/谈薪', '已发Offer', '待入职', '已入职', '已过试用期', '邀约爽约', '面试淘汰', '拒Offer']);
    if (syncStages.has(nextStage)) {
      syncApplicationToHiringRecord(req.params.appId, nextStage, nextInterviewDate, nextRecruiter, nextLossReason, nextNotes);
    }

    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

function syncApplicationToHiringRecord(
  appId: string,
  stage: string,
  interviewDate: string,
  recruiter: string,
  lossReason: string,
  notes: string
): void {
  const db = getDb();
  const app = db.prepare('SELECT * FROM applications WHERE id = ?').get(appId) as any;
  if (!app) return;
  const candRow = db.prepare('SELECT * FROM candidates WHERE id = ?').get(app.candidate_id) as any;
  const jobRow = db.prepare('SELECT * FROM jobs WHERE id = ?').get(app.job_id) as any;
  if (!candRow || !jobRow) return;

  // 映射为标准《招聘面试邀约统计表》结果口径
  let resultText = stage;
  if (stage === '终试/谈薪') resultText = '复试';
  else if (stage === '已发Offer' || stage === '待入职') resultText = '录用';
  else if (stage === '已入职' || stage === '已过试用期') resultText = '入职';
  else if (stage === '邀约爽约') resultText = '爽约';
  else if (stage === '面试淘汰' || stage === '拒Offer') resultText = '淘汰';

  const dateVal = interviewDate || new Date().toISOString().slice(0, 10);
  const combinedNote = [lossReason ? `原因:${lossReason}` : '', notes || ''].filter(Boolean).join(' | ');

  const existingHr = db.prepare('SELECT id FROM hiring_records WHERE application_id = ? LIMIT 1').get(appId) as { id: string } | undefined;
  if (existingHr) {
    db.prepare(`
      UPDATE hiring_records SET
        recruiter = ?, interview_date = ?, department = ?, position = ?,
        candidate_name = ?, gender = ?, age = ?, hometown = ?, education = ?,
        school = ?, major = ?, phone = ?, email = ?, result = ?, notes = ?
      WHERE id = ?
    `).run(
      recruiter, dateVal, jobRow.department, jobRow.title,
      candRow.name, candRow.gender || '', candRow.age ? String(candRow.age) : '', candRow.hometown || '', candRow.education_level || '',
      candRow.school || '', candRow.major || '', candRow.phone || '', candRow.email || '', resultText, combinedNote,
      existingHr.id
    );
  } else {
    db.prepare(`
      INSERT INTO hiring_records (
        id, seq_no, recruiter, interview_date, department, position, candidate_name,
        gender, age, hometown, education, school, major, phone, email, result, notes,
        source_file, application_id, candidate_id, created_at
      ) VALUES (?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'workstation_sync', ?, ?, ?)
    `).run(
      uuidv4(), recruiter, dateVal, jobRow.department, jobRow.title, candRow.name,
      candRow.gender || '', candRow.age ? String(candRow.age) : '', candRow.hometown || '',
      candRow.education_level || '', candRow.school || '', candRow.major || '',
      candRow.phone || '', candRow.email || '', resultText, combinedNote,
      appId, candRow.id, new Date().toISOString()
    );
  }
}

// 调用 DeepSeek 润色生成发给用人经理的推荐简报
router.post('/applications/:appId/recommend-ai', async (req, res) => {
  try {
    const db = getDb();
    const app = db.prepare('SELECT * FROM applications WHERE id = ?').get(req.params.appId) as any;
    if (!app) return res.status(404).json({ error: '关联记录不存在' });

    const cRow = db.prepare('SELECT * FROM candidates WHERE id = ?').get(app.candidate_id) as any;
    const jRow = db.prepare('SELECT * FROM jobs WHERE id = ?').get(app.job_id) as any;
    if (!cRow || !jRow) return res.status(404).json({ error: '候选人或岗位不存在' });

    const text = await generateRecommendationWithDeepSeek(
      rowToCandidate(cRow),
      rowToJob(jRow),
      safeJsonParse(app.match_detail, null)
    );
    if (!text) return res.status(400).json({ error: '未配置 DeepSeek API Key，请使用本地即时模板或前往设置页配置 Key。' });

    res.json({ brief: text });
  } catch (err: any) {
    res.status(500).json({ error: `DeepSeek 生成失败：${err.message}` });
  }
});

// 解除候选人与某岗位的关联
router.delete('/applications/:appId', (req, res) => {
  try {
    const db = getDb();
    db.prepare('DELETE FROM hiring_records WHERE application_id = ?').run(req.params.appId);
    db.prepare('DELETE FROM applications WHERE id = ?').run(req.params.appId);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
