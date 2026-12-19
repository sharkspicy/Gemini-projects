import { Router } from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { v4 as uuidv4 } from 'uuid';
import { createAutoSnapshot, getDb, UPLOADS_DIR } from '../db.js';
import { buildHiringRecordsWorkbook, parseHiringExcel } from '../services/excel.js';
import { rowToCandidate, getAllBenchmarks } from './candidates.js';
import { generateWeeklyReportWithDeepSeek } from '../services/deepseek.js';

const router = Router();

const excelUpload = multer({
  dest: path.join(UPLOADS_DIR, 'excel_tmp'),
  limits: { fileSize: 20 * 1024 * 1024 },
});

function getDateCutoff(dateRange?: string): string | null {
  const now = new Date();
  if (dateRange === '7d') {
    const d = new Date(now.getTime() - 7 * 86400 * 1000);
    return d.toISOString().slice(0, 10);
  }
  if (dateRange === '30d') {
    const d = new Date(now.getTime() - 30 * 86400 * 1000);
    return d.toISOString().slice(0, 10);
  }
  if (dateRange === '90d') {
    const d = new Date(now.getTime() - 90 * 86400 * 1000);
    return d.toISOString().slice(0, 10);
  }
  if (dateRange === 'year') {
    return `${now.getFullYear()}-01-01`;
  }
  return null;
}

function normalizeStageBucket(stageOrResult: string): string {
  const s = (stageOrResult || '').trim();
  if (/入职|试用期/.test(s)) return '入职';
  if (/录用|Offer/i.test(s)) return '录用';
  if (/复试|终试|谈薪/.test(s)) return '复试';
  if (/初试/.test(s)) return '初试';
  if (/爽约|放鸽子/.test(s)) return '爽约';
  if (/淘汰|拒/.test(s)) return '淘汰';
  return '其他';
}

/**
 * 综合招聘数据看板（支持全维度交叉联动 Cross-Filtering 与精确下钻 Drill-Down）
 * Query Params:
 *   scope: 'all' | 'ats' | 'excel'
 *   date_range: 'all' | '30d' | '90d' | 'year'
 *   department: 部门名称
 *   source: 来源渠道 (BOSS直聘 / 猎聘 / PCB人才网 等)
 *   stability: 稳定性分级
 *   stage: 漏斗/结果阶段 (简历入库 / 已复核 / 初试 / 复试 / 录用 / 入职 / 爽约)
 *   month: YYYY-MM
 *   review_status: 'pending_review' | 'verified'
 *   benchmark_only: 'true'
 */
router.get('/summary', (req, res) => {
  try {
    const db = getDb();
    const scope = String(req.query.scope || 'all');
    const dateRange = String(req.query.date_range || 'all');
    const fDept = String(req.query.department || '').trim();
    const fSource = String(req.query.source || '').trim();
    const fStability = String(req.query.stability || '').trim();
    const fStage = String(req.query.stage || '').trim();
    const fMonth = String(req.query.month || '').trim();
    const fReview = String(req.query.review_status || '').trim();
    const fBenchmarkOnly = req.query.benchmark_only === 'true';
    const cutoff = getDateCutoff(dateRange);

    const allCandidates = (db.prepare('SELECT * FROM candidates ORDER BY updated_at DESC').all() as any[]).map(rowToCandidate);
    const allJobs = db.prepare('SELECT * FROM jobs').all() as any[];
    const allApplications = db.prepare('SELECT * FROM applications ORDER BY updated_at DESC').all() as any[];
    const allHiringRecords = db.prepare('SELECT * FROM hiring_records ORDER BY interview_date DESC, created_at DESC').all() as any[];
    const benchmarks = getAllBenchmarks();

    const jobMap = new Map(allJobs.map((j) => [j.id, j]));

    // 预计算每个候选人的对标命中与关联部门/阶段
    const candMeta = new Map<
      string,
      {
        isBenchmark: boolean;
        benchmarkName: string;
        departments: Set<string>;
        stages: Set<string>;
        stageBuckets: Set<string>;
        interviewMonths: Set<string>;
      }
    >();

    for (const c of allCandidates) {
      const txt = `${c.work_experience.map((w) => w.company).join(' ')} ${c.raw_text.slice(0, 2500)}`.toLowerCase();
      let matchedBench = '';
      for (const b of benchmarks) {
        if ([b.name, ...b.aliases].some((n) => n.length >= 2 && txt.includes(n.toLowerCase()))) {
          matchedBench = b.name;
          break;
        }
      }
      candMeta.set(c.id, {
        isBenchmark: Boolean(matchedBench),
        benchmarkName: matchedBench,
        departments: new Set<string>(),
        stages: new Set<string>(),
        stageBuckets: new Set<string>(),
        interviewMonths: new Set<string>(),
      });
    }

    for (const a of allApplications) {
      const meta = candMeta.get(a.candidate_id);
      if (!meta) continue;
      const j = jobMap.get(a.job_id);
      if (j?.department) meta.departments.add(j.department);
      meta.stages.add(a.stage);
      meta.stageBuckets.add(normalizeStageBucket(a.stage));
      const m = (a.interview_date || a.updated_at || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(m)) meta.interviewMonths.add(m);
    }

    // 收集全局筛选下拉选项（不受筛选限制，保证选项完整）
    const availableDepartments = Array.from(
      new Set([
        ...allHiringRecords.map((r) => (r.department || '').trim()).filter(Boolean),
        ...allJobs.map((j) => (j.department || '').trim()).filter(Boolean),
      ])
    ).sort();
    const availableSources = Array.from(
      new Set(allCandidates.map((c) => c.source_platform || '其他'))
    );

    // ===== 1. 过滤 Candidates =====
    let candidates = scope === 'excel' ? [] : allCandidates.filter((c) => {
      const meta = candMeta.get(c.id)!;
      if (cutoff && (c.created_at || '').slice(0, 10) < cutoff) return false;
      if (fSource && (c.source_platform || '其他') !== fSource) return false;
      if (fStability && (c.stability_info?.level || '待评估') !== fStability) return false;
      if (fReview && c.review_status !== fReview) return false;
      if (fBenchmarkOnly && !meta.isBenchmark) return false;
      if (fDept && !meta.departments.has(fDept)) return false;
      if (fMonth) {
        const createdM = (c.created_at || '').slice(0, 7);
        if (createdM !== fMonth && !meta.interviewMonths.has(fMonth)) return false;
      }
      if (fStage) {
        if (fStage === '已复核') {
          if (c.review_status !== 'verified') return false;
        } else if (fStage !== '简历入库') {
          if (!meta.stageBuckets.has(fStage) && !meta.stages.has(fStage)) return false;
        }
      }
      return true;
    });

    const filteredCandIdSet = new Set(candidates.map((c) => c.id));

    // ===== 2. 过滤 Applications =====
    const applications = scope === 'excel' ? [] : allApplications.filter((a) => {
      if (!filteredCandIdSet.has(a.candidate_id)) return false;
      const j = jobMap.get(a.job_id);
      if (fDept && j?.department !== fDept) return false;
      if (fMonth) {
        const m = (a.interview_date || a.updated_at || '').slice(0, 7);
        if (m !== fMonth) return false;
      }
      if (fStage && fStage !== '简历入库' && fStage !== '已复核') {
        if (normalizeStageBucket(a.stage) !== fStage && a.stage !== fStage) return false;
      }
      return true;
    });

    // ===== 3. 过滤 Hiring Records (Excel台账) =====
    // 如果用户选了简历专属条件（source / stability / review_status / benchmark_only），Excel 台账不具备这些维度，在 scope=all 时仍可通过手机号/姓名尽量关联，否则按条件过滤
    const hiringRecords = scope === 'ats' ? [] : allHiringRecords.filter((r) => {
      if (cutoff && r.interview_date && r.interview_date < cutoff) return false;
      if (fDept && (r.department || '未分类').trim() !== fDept) return false;
      if (fMonth && (r.interview_date || '').slice(0, 7) !== fMonth) return false;
      if (fStage && fStage !== '简历入库' && fStage !== '已复核') {
        if (normalizeStageBucket(r.result) !== fStage && r.result !== fStage) return false;
      }
      if (fSource || fStability || fReview || fBenchmarkOnly) {
        // 仅保留在当前过滤候选人中能匹配上姓名或电话的台账记录
        const matched = candidates.some(
          (c) => (r.phone && c.phone && r.phone === c.phone) || (r.candidate_name && c.name === r.candidate_name)
        );
        if (!matched) return false;
      }
      return true;
    });

    // ===== 4. 计算一致的 KPI =====
    const totalCandidates = candidates.length;
    const pendingReviewCount = candidates.filter((c) => c.review_status === 'pending_review').length;
    const verifiedCount = candidates.filter((c) => c.review_status === 'verified').length;
    const openJobs = allJobs.filter((j) => j.status === 'open' && (!fDept || j.department === fDept));
    const openJobsCount = openJobs.length;
    const totalHeadcount = openJobs.reduce((s, j) => s + (j.headcount || 1), 0);

    const benchmarkHitCount = candidates.filter((c) => candMeta.get(c.id)?.isBenchmark).length;

    const appBuckets: Record<string, number> = {};
    for (const a of applications) {
      const b = normalizeStageBucket(a.stage);
      appBuckets[b] = (appBuckets[b] || 0) + 1;
    }
    const hrBuckets: Record<string, number> = {};
    for (const r of hiringRecords) {
      const b = normalizeStageBucket(r.result);
      hrBuckets[b] = (hrBuckets[b] || 0) + 1;
    }

    const cFirst = (appBuckets['初试'] || 0) + (hrBuckets['初试'] || 0);
    const cSecond = (appBuckets['复试'] || 0) + (hrBuckets['复试'] || 0);
    const cOffer = (appBuckets['录用'] || 0) + (hrBuckets['录用'] || 0);
    const cOnboard = (appBuckets['入职'] || 0) + (hrBuckets['入职'] || 0);
    const cNoShow = (appBuckets['爽约'] || 0) + (hrBuckets['爽约'] || 0);

    // 累计漏斗（进入下一阶段的人必然经历过前一阶段）
    const funnelRaw = [
      { key: '简历入库', name: '简历入库', value: totalCandidates },
      { key: '已复核', name: '已复核/初筛', value: Math.max(verifiedCount, applications.length) },
      { key: '初试', name: '初试', value: cFirst + cSecond + cOffer + cOnboard },
      { key: '复试', name: '复试/终试', value: cSecond + cOffer + cOnboard },
      { key: '录用', name: '录用/Offer', value: cOffer + cOnboard },
      { key: '入职', name: '已入职', value: cOnboard },
    ];

    const funnel = funnelRaw.map((step, idx) => {
      const prev = idx > 0 ? funnelRaw[idx - 1].value : null;
      const conversionRate = prev && prev > 0 ? Math.min(100, Math.round((step.value / prev) * 100)) : null;
      return { ...step, conversionRate };
    });

    // ===== 5. 部门维度统计 =====
    const deptMap: Record<string, { department: string; 初试: number; 复试: number; 录用: number; 入职: number; 爽约: number; 其他: number; 总计: number }> = {};
    const addDept = (dept: string, result: string) => {
      const d = (dept || '未分类').trim();
      if (!deptMap[d]) deptMap[d] = { department: d, 初试: 0, 复试: 0, 录用: 0, 入职: 0, 爽约: 0, 其他: 0, 总计: 0 };
      const b = normalizeStageBucket(result);
      if (b === '入职') deptMap[d].入职++;
      else if (b === '录用') deptMap[d].录用++;
      else if (b === '复试') deptMap[d].复试++;
      else if (b === '初试') deptMap[d].初试++;
      else if (b === '爽约') deptMap[d].爽约++;
      else deptMap[d].其他++;
      deptMap[d].总计++;
    };
    for (const r of hiringRecords) addDept(r.department, r.result || '');
    for (const a of applications) {
      const j = jobMap.get(a.job_id);
      if (j && ['初试', '复试', '录用', '入职', '爽约'].includes(normalizeStageBucket(a.stage))) {
        addDept(j.department, a.stage);
      }
    }
    const departmentStats = Object.values(deptMap).sort((a, b) => b.总计 - a.总计);

    // ===== 6. 渠道 / 稳定性 / 学历 / 流失原因 / 月度趋势 =====
    const sourceDist = countBy(candidates, (c) => c.source_platform || '其他');
    const stabilityDist = countBy(candidates, (c) => c.stability_info?.level || '待评估');
    const educationDist = countBy(candidates, (c) => c.education_level || '未知');
    const lossDist = countBy(
      applications.filter((a) => a.loss_reason),
      (a) => a.loss_reason
    );

    const monthMap: Record<string, number> = {};
    for (const r of hiringRecords) {
      const m = (r.interview_date || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(m)) monthMap[m] = (monthMap[m] || 0) + 1;
    }
    for (const a of applications) {
      const m = (a.interview_date || '').slice(0, 7);
      if (/^\d{4}-\d{2}$/.test(m)) monthMap[m] = (monthMap[m] || 0) + 1;
    }
    const monthlyTrend = Object.entries(monthMap)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, count]) => ({ month, count }));

    // ===== 7. 近期跟进提醒 & 今日行动指挥条 (Action Center) =====
    const nowMs = Date.now();
    const today = new Date(nowMs).toISOString().slice(0, 10);
    const tomorrow = new Date(nowMs + 86400 * 1000).toISOString().slice(0, 10);

    const reminders = db
      .prepare(`
        SELECT a.id, a.candidate_id, a.job_id, a.stage, a.next_followup_date,
               c.name as candidate_name, j.title as job_title, j.department as job_department
        FROM applications a
        JOIN candidates c ON c.id = a.candidate_id
        JOIN jobs j ON j.id = a.job_id
        WHERE a.next_followup_date != '' AND a.next_followup_date >= ?
        ORDER BY a.next_followup_date ASC
        LIMIT 10
      `)
      .all(today);

    const candById = new Map(allCandidates.map((c) => [c.id, c]));

    // 7.1 今日/明日待面试
    const todayInterviews = [
      ...allApplications
        .filter((a) => a.interview_date && a.interview_date >= today && a.interview_date <= tomorrow)
        .map((a) => ({
          id: a.id,
          candidate_id: a.candidate_id,
          candidate_name: candById.get(a.candidate_id)?.name || '候选人',
          job_id: a.job_id,
          job_title: jobMap.get(a.job_id)?.title || '',
          stage: a.stage,
          date: a.interview_date,
        })),
      ...allHiringRecords
        .filter((r) => !r.application_id && r.interview_date && r.interview_date >= today && r.interview_date <= tomorrow)
        .map((r) => ({
          id: r.id,
          candidate_id: r.candidate_id || null,
          candidate_name: r.candidate_name,
          job_id: null,
          job_title: `${r.department}-${r.position}`,
          stage: r.result || '初试',
          date: r.interview_date,
        })),
    ];

    // 7.2 超 5 天无进展卡顿人选
    const activeMidStages = new Set(['已推业务', '已邀约', '初试', '复试', '终试/谈薪']);
    const stalledApps = allApplications
      .filter((a) => activeMidStages.has(a.stage))
      .map((a) => {
        const updatedMs = Date.parse(a.updated_at || a.created_at || '') || nowMs;
        const days = Math.floor((nowMs - updatedMs) / 86400000);
        return {
          id: a.id,
          candidate_id: a.candidate_id,
          candidate_name: candById.get(a.candidate_id)?.name || '候选人',
          job_id: a.job_id,
          job_title: jobMap.get(a.job_id)?.title || '',
          stage: a.stage,
          stalled_days: days,
        };
      })
      .filter((x) => x.stalled_days >= 5)
      .sort((a, b) => b.stalled_days - a.stalled_days)
      .slice(0, 15);

    // 7.3 在招岗位 HC 达成进度与健康度
    const jobHealth = openJobs.map((j) => {
      const jApps = allApplications.filter((a) => a.job_id === j.id);
      const interviewing = jApps.filter((a) => ['已邀约', '初试', '复试', '终试/谈薪'].includes(a.stage)).length;
      const offered = jApps.filter((a) => ['已发Offer', '待入职'].includes(a.stage)).length;
      const onboarded = jApps.filter((a) => ['已入职', '已过试用期'].includes(a.stage)).length;
      const scores = jApps.map((a) => a.match_score).filter((s): s is number => typeof s === 'number');
      const avgScore = scores.length > 0 ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
      const openDays = Math.max(1, Math.floor((nowMs - (Date.parse(j.created_at || '') || nowMs)) / 86400000));
      const hc = j.headcount || 1;
      let health: 'healthy' | 'narrow' | 'urgent' = 'healthy';
      if (onboarded >= hc) health = 'healthy';
      else if ((openDays >= 14 && interviewing + offered === 0) || jApps.length === 0) health = 'urgent';
      else if (interviewing + offered < hc) health = 'narrow';

      return {
        id: j.id,
        title: j.title,
        department: j.department,
        level: j.level,
        headcount: hc,
        open_days: openDays,
        total_apps: jApps.length,
        interviewing,
        offered,
        onboarded,
        avg_score: avgScore,
        health,
      };
    });

    const urgentJobs = jobHealth.filter((j) => j.health === 'urgent');

    // 7.4 渠道质量 ROI 对比（数量 + 对标大厂占比 + 平均适配分 + 面试/录用转化）
    const channelMap: Record<
      string,
      { source: string; count: number; benchmarkCount: number; scores: number[]; interviews: number; offers: number }
    > = {};
    for (const c of candidates) {
      const src = c.source_platform || '其他';
      if (!channelMap[src]) {
        channelMap[src] = { source: src, count: 0, benchmarkCount: 0, scores: [], interviews: 0, offers: 0 };
      }
      channelMap[src].count++;
      if (candMeta.get(c.id)?.isBenchmark) channelMap[src].benchmarkCount++;
    }
    for (const a of applications) {
      const c = candById.get(a.candidate_id);
      if (!c) continue;
      const src = c.source_platform || '其他';
      if (!channelMap[src]) continue;
      if (typeof a.match_score === 'number') channelMap[src].scores.push(a.match_score);
      const b = normalizeStageBucket(a.stage);
      if (['初试', '复试', '录用', '入职'].includes(b)) channelMap[src].interviews++;
      if (['录用', '入职'].includes(b)) channelMap[src].offers++;
    }
    const channelRoi = Object.values(channelMap)
      .map((item) => ({
        source: item.source,
        count: item.count,
        benchmarkRate: item.count > 0 ? Math.round((item.benchmarkCount / item.count) * 100) : 0,
        avgScore:
          item.scores.length > 0
            ? Math.round(item.scores.reduce((s, v) => s + v, 0) / item.scores.length)
            : 0,
        interviews: item.interviews,
        offers: item.offers,
        interviewRate: item.count > 0 ? Math.round((item.interviews / item.count) * 100) : 0,
      }))
      .sort((a, b) => b.count - a.count);

    // 7.5 市场期望薪资水位 vs 岗位预算对标
    const salaryBenchmark = openJobs
      .filter((j) => j.salary_min || j.salary_max)
      .map((j) => {
        const linkedCands = allApplications
          .filter((a) => a.job_id === j.id)
          .map((a) => candById.get(a.candidate_id))
          .filter(Boolean) as any[];
        const samplePool = linkedCands.length > 0 ? linkedCands : candidates;
        const salaries = samplePool
          .map((c) => {
            if (c.expected_salary_min && c.expected_salary_max) {
              return Math.round(((c.expected_salary_min + c.expected_salary_max) / 2) * 10) / 10;
            }
            return c.expected_salary_min || c.expected_salary_max || null;
          })
          .filter((v): v is number => typeof v === 'number' && v > 0 && v < 200)
          .sort((a, b) => a - b);

        const marketMin = salaries.length > 0 ? salaries[0] : null;
        const marketMax = salaries.length > 0 ? salaries[salaries.length - 1] : null;
        const marketMedian =
          salaries.length > 0 ? salaries[Math.floor(salaries.length / 2)] : null;
        const budgetMax = j.salary_max ?? j.salary_min ?? 0;

        return {
          jobId: j.id,
          jobTitle: j.title,
          department: j.department,
          budgetMin: j.salary_min ?? 0,
          budgetMax,
          marketMin,
          marketMedian,
          marketMax,
          sampleCount: salaries.length,
          overBudget: Boolean(marketMedian && budgetMax && marketMedian > budgetMax),
        };
      });

    // 7.6 人才画像多维统计（学历 / 年龄段 / 意向城市 / 籍贯 Top 10）
    const ageGroupDist = countBy(candidates, (c) => {
      if (!c.age) return '未知';
      if (c.age < 25) return '25岁以下';
      if (c.age <= 30) return '25~30岁';
      if (c.age <= 35) return '31~35岁';
      if (c.age <= 40) return '36~40岁';
      return '40岁以上';
    });
    const cityDist = countBy(candidates, (c) => c.target_city || c.current_city || '未知').slice(0, 10);
    const hometownDist = countBy(candidates, (c) => c.hometown || '未知')
      .filter((x) => x.name !== '未知')
      .slice(0, 10);

    // ===== 8. 附带轻量化下钻明细（用于右侧 DrilldownDrawer 零延迟展示） =====
    const drilldownCandidates = candidates.slice(0, 80).map((c) => ({
      id: c.id,
      name: c.name,
      target_position: c.target_position,
      source_platform: c.source_platform,
      education_level: c.education_level,
      work_years: c.work_years,
      age: c.age,
      expected_salary_text:
        c.expected_salary_min
          ? `${c.expected_salary_min}${c.expected_salary_max && c.expected_salary_max !== c.expected_salary_min ? `-${c.expected_salary_max}` : ''}K`
          : c.expected_salary_text,
      stability: c.stability_info?.level || '待评估',
      review_status: c.review_status,
      benchmark_name: candMeta.get(c.id)?.benchmarkName || '',
      file_path: c.file_path,
      file_name: c.file_name,
      file_type: c.file_type,
      latest_company: c.work_experience?.[0]?.company || '',
    }));

    res.json({
      kpi: {
        totalCandidates,
        pendingReviewCount,
        verifiedCount,
        openJobsCount,
        totalHeadcount,
        hiringRecordsCount: hiringRecords.length,
        benchmarkHitCount,
        benchmarkHitRate: totalCandidates > 0 ? Math.round((benchmarkHitCount / totalCandidates) * 100) : 0,
        noShowCount: cNoShow,
        onboardCount: cOnboard,
        offerCount: cOffer,
        interviewTotal: cFirst + cSecond + cOffer + cOnboard,
      },
      funnel,
      departmentStats,
      sourceDist,
      stabilityDist,
      educationDist,
      lossDist,
      monthlyTrend,
      reminders,
      actionCenter: {
        todayInterviews,
        stalledApps,
        urgentJobs,
        pendingReviewCount,
      },
      jobHealth,
      channelRoi,
      salaryBenchmark,
      profileStats: {
        education: educationDist,
        ageGroups: ageGroupDist,
        cities: cityDist,
        hometowns: hometownDist,
      },
      availableDepartments,
      availableSources,
      drilldown: {
        candidates: drilldownCandidates,
        hiringRecords: hiringRecords.slice(0, 100),
      },
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// DeepSeek 一键润色招聘周报 / 月报
router.post('/report-ai', async (req, res) => {
  try {
    const { draft, period_label } = req.body || {};
    if (!draft?.trim()) return res.status(400).json({ error: '汇报草稿不能为空' });
    const text = await generateWeeklyReportWithDeepSeek(draft, period_label || '本周');
    if (!text) return res.status(400).json({ error: '未配置 DeepSeek API Key，请直接使用本地结构化周报或前往设置页配置 Key。' });
    res.json({ report: text });
  } catch (err: any) {
    res.status(500).json({ error: `DeepSeek 生成失败：${err.message}` });
  }
});

// 获取《招聘面试邀约统计表》台账列表
router.get('/hiring-records', (req, res) => {
  try {
    const db = getDb();
    const { department, result, month, q } = req.query;
    let rows = db.prepare('SELECT * FROM hiring_records ORDER BY interview_date DESC, created_at DESC').all() as any[];

    if (department && department !== 'all') rows = rows.filter((r) => (r.department || '').trim() === department);
    if (result && result !== 'all') rows = rows.filter((r) => normalizeStageBucket(r.result) === result || r.result === result);
    if (month && month !== 'all') rows = rows.filter((r) => (r.interview_date || '').slice(0, 7) === month);
    if (typeof q === 'string' && q.trim()) {
      const kw = q.trim().toLowerCase();
      rows = rows.filter((r) =>
        `${r.candidate_name} ${r.position} ${r.department} ${r.phone} ${r.school} ${r.notes}`.toLowerCase().includes(kw)
      );
    }

    res.json({ records: rows, total: rows.length });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 导入 Excel《招聘面试邀约统计表》
router.post('/hiring-records/import', excelUpload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: '请上传 .xlsx 统计表文件' });
    const originalName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
    const mode = req.body?.mode || 'append';

    const records = await parseHiringExcel(req.file.path, originalName);
    fs.unlink(req.file.path, () => {});

    const db = getDb();
    if (mode === 'replace') {
      createAutoSnapshot('覆盖导入Excel统计表前');
      db.prepare('DELETE FROM hiring_records').run();
    }

    const stmt = db.prepare(`
      INSERT INTO hiring_records (
        id, seq_no, recruiter, interview_date, department, position, candidate_name,
        gender, age, hometown, education, school, major, phone, email, result, notes, source_file, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const r of records) {
      stmt.run(
        r.id, r.seq_no, r.recruiter, r.interview_date, r.department, r.position, r.candidate_name,
        r.gender, r.age, r.hometown, r.education, r.school, r.major, r.phone, r.email, r.result, r.notes, r.source_file, r.created_at
      );
    }

    res.json({ imported: records.length, fileName: originalName });
  } catch (err: any) {
    res.status(500).json({ error: `导入失败：${err.message}` });
  }
});

// 新增单条面试邀约台账
router.post('/hiring-records', (req, res) => {
  try {
    const b = req.body || {};
    const id = uuidv4();
    const now = new Date().toISOString();
    getDb()
      .prepare(`
        INSERT INTO hiring_records (
          id, seq_no, recruiter, interview_date, department, position, candidate_name,
          gender, age, hometown, education, school, major, phone, email, result, notes, source_file, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?)
      `)
      .run(
        id, '', b.recruiter || '', b.interview_date || now.slice(0, 10), b.department || '工程部',
        b.position || '', b.candidate_name || '', b.gender || '', b.age || '', b.hometown || '',
        b.education || '', b.school || '', b.major || '', b.phone || '', b.email || '',
        b.result || '初试', b.notes || '', now
      );
    res.json({ id });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 删除单条面试邀约台账
router.delete('/hiring-records/:id', (req, res) => {
  try {
    getDb().prepare('DELETE FROM hiring_records WHERE id = ?').run(req.params.id);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 一键将《招聘面试邀约统计表》历史人选沉淀同步至本地简历库（打通防撞单闭环）
router.post('/hiring-records/sync-to-pool', (_req, res) => {
  try {
    const db = getDb();
    const records = db.prepare('SELECT * FROM hiring_records ORDER BY interview_date DESC').all() as any[];
    const existingPhones = new Set(
      (db.prepare("SELECT phone FROM candidates WHERE phone != ''").all() as Array<{ phone: string }>).map((r) => r.phone)
    );
    const existingNames = new Set(
      (db.prepare("SELECT name FROM candidates WHERE name != ''").all() as Array<{ name: string }>).map((r) => r.name)
    );

    let created = 0;
    let skipped = 0;
    const now = new Date().toISOString();

    const insertCand = db.prepare(`
      INSERT INTO candidates (
        id, name, gender, age, phone, email, hometown, education_level, school, major,
        target_position, source_platform, review_status, missing_fields,
        file_type, parse_method, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '其他', 'verified', '[]', 'manual', 'excel_sync', ?, ?, ?)
    `);
    const insertFollowup = db.prepare(
      "INSERT INTO followups (id, candidate_id, application_id, action_type, content, next_followup_date, created_at) VALUES (?, ?, NULL, ?, ?, '', ?)"
    );

    for (const r of records) {
      const name = (r.candidate_name || '').trim();
      const phone = (r.phone || '').trim();
      if (!name) continue;
      if ((phone && existingPhones.has(phone)) || existingNames.has(name)) {
        skipped++;
        continue;
      }

      const cid = uuidv4();
      const ageNum = r.age && /^\d+$/.test(String(r.age).trim()) ? Number(r.age) : null;
      const summaryNote = `[历史面试台账沉淀] ${r.interview_date || ''} 应聘 ${r.department || ''}-${r.position || ''}，结果：${r.result || '-'}${r.notes ? `（备注：${r.notes}）` : ''}`;

      insertCand.run(
        cid, name, r.gender || '', ageNum, phone, r.email || '', r.hometown || '',
        r.education || '', r.school || '', r.major || '', r.position || '',
        summaryNote, now, now
      );
      insertFollowup.run(uuidv4(), cid, '历史面评沉淀', summaryNote, now);

      if (phone) existingPhones.add(phone);
      existingNames.add(name);
      created++;
    }

    res.json({ created, skipped, total: records.length });
  } catch (err: any) {
    res.status(500).json({ error: `同步失败：${err.message}` });
  }
});

// 导出标准《招聘面试邀约统计表》Excel
router.get('/hiring-records/export', async (_req, res) => {
  try {
    const records = getDb().prepare('SELECT * FROM hiring_records ORDER BY interview_date DESC').all() as any[];
    const wb = await buildHiringRecordsWorkbook(records);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const filename = encodeURIComponent(`招聘面试邀约统计表-${new Date().toISOString().slice(0, 10)}.xlsx`);
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${filename}`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

function countBy<T>(items: T[], fn: (item: T) => string): Array<{ name: string; value: number }> {
  const map: Record<string, number> = {};
  for (const item of items) {
    const k = fn(item) || '未知';
    map[k] = (map[k] || 0) + 1;
  }
  return Object.entries(map)
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);
}

export default router;
