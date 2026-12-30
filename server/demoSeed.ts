import fs from 'node:fs';
import path from 'node:path';
import { v4 as uuidv4 } from 'uuid';
import { getDb, safeJsonParse, UPLOADS_DIR } from './db.js';
import { DEFAULT_SCORING_WEIGHTS, type BenchmarkCompany, type Candidate, type Job, type WorkExperience } from '../shared/types.js';
import { scoreCandidateForJob } from './services/scorer.js';
import { isDemoMode } from './middleware/demo.js';

function daysOffset(offset: number): string {
  const d = new Date(Date.now() + offset * 86400000);
  return d.toISOString().slice(0, 10);
}

function isoOffset(days: number): string {
  return new Date(Date.now() + days * 86400000).toISOString();
}

function escSvg(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * 为公开演示模式生成高保真 SVG 模拟简历原件（纯虚构脱敏数据），
 * 方便面试官在分屏人工复核抽屉和岗位排行缩略图中直观体验原件预览效果。
 */
function writeDemoResumeSvg(fileName: string, c: {
  name: string;
  gender: string;
  age: number;
  phone: string;
  education_level: string;
  is_full_time: number;
  school: string;
  major: string;
  target_position: string;
  work_years: number;
  expected_salary_text: string;
  current_city: string;
  source_platform: string;
  skills: string[];
  certificates: string[];
  work_experience: WorkExperience[];
}): string {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  const absPath = path.join(UPLOADS_DIR, fileName);

  const expBlocks = c.work_experience
    .slice(0, 4)
    .map((w, idx) => {
      const y = 315 + idx * 145;
      const summary = (w.summary || '').slice(0, 44);
      const summary2 = (w.summary || '').slice(44, 88);
      return `
        <rect x="44" y="${y}" width="672" height="126" rx="10" fill="#f8fafc" stroke="#e2e8f0" stroke-width="1"/>
        <text x="64" y="${y + 30}" font-size="16" font-weight="700" fill="#0f172a">${escSvg(w.company)}</text>
        <text x="696" y="${y + 30}" font-size="13" text-anchor="end" fill="#64748b">${escSvg(w.start_date)} ~ ${escSvg(w.end_date)}</text>
        <text x="64" y="${y + 56}" font-size="14" font-weight="600" fill="#2563eb">${escSvg(w.title)}</text>
        <text x="64" y="${y + 84}" font-size="13" fill="#475569">${escSvg(summary)}</text>
        ${summary2 ? `<text x="64" y="${y + 106}" font-size="13" fill="#475569">${escSvg(summary2)}</text>` : ''}
      `;
    })
    .join('\n');

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="760" height="980" viewBox="0 0 760 980">
  <rect width="760" height="980" fill="#ffffff"/>
  <rect x="0" y="0" width="760" height="132" fill="#1e3a5f"/>
  <text x="44" y="54" font-size="28" font-weight="700" fill="#ffffff" font-family="Microsoft YaHei, PingFang SC, sans-serif">${escSvg(c.name)}</text>
  <text x="170" y="52" font-size="15" fill="#bfdbfe" font-family="Microsoft YaHei, sans-serif">${escSvg(c.target_position)} · ${c.work_years}年经验</text>
  <text x="44" y="88" font-size="13" fill="#dbeafe" font-family="Microsoft YaHei, sans-serif">${escSvg(c.gender)} | ${c.age}岁 | ${escSvg(c.current_city)} | ${escSvg(c.phone)} | 期望 ${escSvg(c.expected_salary_text)}</text>
  <text x="44" y="112" font-size="12" fill="#93c5fd" font-family="Microsoft YaHei, sans-serif">来源渠道：${escSvg(c.source_platform)} · X-TOOLS 演示模式虚构脱敏档案</text>

  <text x="44" y="172" font-size="16" font-weight="700" fill="#1e3a5f" font-family="Microsoft YaHei, sans-serif">教育背景与资质证书</text>
  <line x1="44" y1="182" x2="716" y2="182" stroke="#cbd5e1" stroke-width="1"/>
  <text x="44" y="210" font-size="14" fill="#0f172a" font-family="Microsoft YaHei, sans-serif">${escSvg(c.school)} · ${escSvg(c.major)} · ${escSvg(c.education_level)}（${c.is_full_time ? '全日制' : '非全日制'}）</text>
  <text x="44" y="238" font-size="13" fill="#334155" font-family="Microsoft YaHei, sans-serif">核心技能：${escSvg(c.skills.join(' / '))}</text>
  <text x="44" y="262" font-size="13" fill="#0f766e" font-family="Microsoft YaHei, sans-serif">持有证书：${escSvg(c.certificates.length ? c.certificates.join('、') : '无特殊要求证书')}</text>

  <text x="44" y="300" font-size="16" font-weight="700" fill="#1e3a5f" font-family="Microsoft YaHei, sans-serif">工作经历（PCB / 电子制造）</text>
  ${expBlocks}

  <text x="380" y="948" font-size="12" text-anchor="middle" fill="#94a3b8" font-family="Microsoft YaHei, sans-serif">仅用于 X-TOOLS 招聘工作站在线演示，所有姓名、电话及履历均为虚构数据</text>
</svg>`;

  fs.writeFileSync(absPath, svg, 'utf8');
  return `/uploads/${fileName}`;
}

export async function seedDemoDataIfNeeded(): Promise<void> {
  if (!isDemoMode()) return;

  const db = getDb();
  const existingCand = (db.prepare('SELECT COUNT(*) as c FROM candidates').get() as { c: number }).c;
  if (existingCand > 0) {
    // 兼容早期演示库已写入的非标准阶段值，确保 8 列拖拽看板完整展示全部候选人
    db.prepare("UPDATE applications SET stage = '人才库储备' WHERE stage = '储备'").run();
    db.prepare("UPDATE applications SET stage = '面试淘汰' WHERE stage = '面试未通过'").run();
    db.prepare("UPDATE applications SET stage = '拒Offer' WHERE stage = '候选人放弃'").run();
    return;
  }

  console.log('🎬 检测到公开演示模式 (XTOOLS_DEMO_MODE=1)，正在初始化虚构脱敏 PCB 演示数据...');

  // 1. 补充第 4 个典型岗位（品质经理）
  const now = isoOffset(0);
  const existingJobs = db.prepare('SELECT * FROM jobs ORDER BY created_at ASC').all() as any[];
  if (existingJobs.length < 4) {
    const pqeId = uuidv4();
    db.prepare(`
      INSERT INTO jobs (
        id, title, department, category, level, headcount, target_city,
        salary_min, salary_max, min_education, require_full_time,
        min_years, max_years, min_age, max_age, required_skills,
        responsibilities, weights, redlines, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)
    `).run(
      pqeId,
      'PCB品质经理（PQE / 汽车板体系）',
      '品质部',
      '品质',
      '经理',
      1,
      '深圳',
      20,
      32,
      '大专',
      0,
      6,
      18,
      28,
      45,
      JSON.stringify(['PCB', 'IATF16949', '8D', 'PQE', 'SQE', 'IPC-A-600', '客诉处理', '汽车板']),
      '负责汽车板/高多层板品质体系维护（IATF16949/VDA6.3）、客户端重大客诉8D闭环及PQE团队管理。',
      JSON.stringify({ ...DEFAULT_SCORING_WEIGHTS, stability: 14, duty_match: 20, education: 5, age: 5 }),
      JSON.stringify([
        { id: 'r1', type: 'pcb_industry', label: '必须具备PCB/电子制造行业经验', value: 'true', enabled: true },
        { id: 'r2', type: 'required_cert', label: '必须持有IPC-A-600/610证书', value: 'IPC-A-600', enabled: true },
      ]),
      now,
      now
    );
  }

  const jobRows = db.prepare('SELECT * FROM jobs ORDER BY created_at ASC').all() as any[];
  const jobs: Job[] = jobRows.map((r) => ({
    ...r,
    require_full_time: Boolean(r.require_full_time),
    required_skills: safeJsonParse(r.required_skills, []),
    weights: safeJsonParse(r.weights, DEFAULT_SCORING_WEIGHTS),
    redlines: safeJsonParse(r.redlines, []),
  }));

  const benchRows = db.prepare('SELECT * FROM benchmark_companies').all() as any[];
  const benchmarks: BenchmarkCompany[] = benchRows.map((r) => ({
    ...r,
    aliases: safeJsonParse(r.aliases, []),
  }));

  // 2. 14 位虚构脱敏 PCB 行业候选人
  const demoCandidates = [
    {
      name: '林致远', gender: '男', age: 32, phone: '138****0101', hometown: '广东梅州', current_city: '深圳', target_city: '深圳',
      source_platform: '猎聘', job_status: '离职-随时到岗', earliest_start: '1周内', leave_reason: '寻求高多层压合技术主导岗位',
      current_salary: '17K*14', expected_salary_min: 18, expected_salary_max: 22, expected_salary_text: '18-22K',
      education_level: '本科', is_full_time: 1, school: '广东工业大学', major: '材料成型及控制工程',
      certificates: ['IPC-A-600', '六西格玛绿带'], target_position: '高级PCB工艺工程师', work_years: 8.5, team_size: 4,
      pcb_products: ['高多层板', 'HDI', 'AI服务器板'], pcb_processes: ['压合', '电镀', '钻孔', '沉铜'],
      skills: ['PCB', '压合', '电镀', 'DOE', '8D', 'SPC', 'IPC-A-600', '良率提升'],
      work_experience: [
        { company: '深南电路股份有限公司', title: '高级工艺工程师', start_date: '2021-04', end_date: '2026-02', duration_months: 58, summary: '主导24层AI服务器高多层板压合涨缩管控与电镀纵横比优化，制程良率提升2.6%。' },
        { company: '景旺电子', title: '压合工艺工程师', start_date: '2017-07', end_date: '2021-03', duration_months: 44, summary: '负责HDI与多层板压合参数开发、DOE实验设计及8D异常闭环。' },
      ],
      stability_info: { avg_tenure_months: 51, job_count_5y: 1, level: '高稳定', note: '两家头部PCB大厂，平均在职超4年' },
      review_status: 'verified', created_days_ago: 18,
    },
    {
      name: '周明轩', gender: '男', age: 30, phone: '139****0102', hometown: '江西赣州', current_city: '深圳', target_city: '深圳',
      source_platform: 'BOSS直聘', job_status: '在职-月内到岗', earliest_start: '1个月内', leave_reason: '希望深耕AI高速板研发方向',
      current_salary: '22K*14', expected_salary_min: 25, expected_salary_max: 29, expected_salary_text: '25-29K',
      education_level: '硕士', is_full_time: 1, school: '华南理工大学', major: '电子科学与技术',
      certificates: ['IPC-A-600'], target_position: '高速板研发工程师', work_years: 6, team_size: 2,
      pcb_products: ['高速板', 'AI服务器板', 'IC载板'], pcb_processes: ['阻抗控制', '背钻', '压合'],
      skills: ['高速板', '信号完整性', 'SI', '高频材料', 'HDI', 'DFM', '阻抗控制', 'HFSS'],
      work_experience: [
        { company: '沪电股份', title: '高速材料研发工程师', start_date: '2022-03', end_date: '至今', duration_months: 48, summary: '负责PCIe 6.0及800G交换机板M8高速覆铜板评估、插损仿真及阻抗公差控制。' },
        { company: '生益电子', title: 'NPI研发工程师', start_date: '2020-07', end_date: '2022-02', duration_months: 19, summary: '负责通信高速多层板DFM评审、叠层设计与客户端技术对接。' },
      ],
      stability_info: { avg_tenure_months: 33.5, job_count_5y: 2, level: '较稳定', note: '985全日制硕士，沪电+生益背景' },
      review_status: 'verified', created_days_ago: 15,
    },
    {
      name: '吴国强', gender: '男', age: 39, phone: '136****0103', hometown: '湖南衡阳', current_city: '惠州', target_city: '深圳',
      source_platform: 'PCB人才网', job_status: '离职-随时到岗', earliest_start: '随时到岗', leave_reason: '家庭迁回深圳发展',
      current_salary: '20K*13', expected_salary_min: 20, expected_salary_max: 24, expected_salary_text: '20-24K',
      education_level: '大专', is_full_time: 1, school: '湖南机电职业技术学院', major: '机电一体化',
      certificates: ['低压电工证', '高压电工证', '设备管理师'], target_position: '设备维护经理', work_years: 14, team_size: 18,
      pcb_products: ['高多层板', 'HDI'], pcb_processes: ['VCP电镀线', '钻机', '压合', 'LDI曝光'],
      skills: ['PCB设备', 'PLC', 'VCP电镀线', '钻机', 'TPM', '预防性维护', '团队管理', '备件管控'],
      work_experience: [
        { company: '胜宏科技', title: '设备维护主管', start_date: '2019-05', end_date: '2026-01', duration_months: 80, summary: '带队18人统筹惠州厂区VCP垂直电镀线、大族钻机与压机TPM预防性维护，设备稼动率提升至96.5%。' },
        { company: '健鼎科技', title: '资深设备工程师', start_date: '2014-03', end_date: '2019-04', duration_months: 61, summary: '负责干区钻孔与湿区电镀线PLC改造、节能降耗及年度大修计划。' },
      ],
      stability_info: { avg_tenure_months: 70.5, job_count_5y: 1, level: '高稳定', note: '持有低压电工证，带队18人，超级稳定' },
      review_status: 'verified', created_days_ago: 22,
    },
    {
      name: '陈思琪', gender: '女', age: 35, phone: '137****0104', hometown: '湖北襄阳', current_city: '深圳', target_city: '深圳',
      source_platform: '猎聘', job_status: '在职-考虑机会', earliest_start: '1个月内', leave_reason: '寻求品质体系全面负责机会',
      current_salary: '24K*14', expected_salary_min: 25, expected_salary_max: 30, expected_salary_text: '25-30K',
      education_level: '本科', is_full_time: 1, school: '武汉工程大学', major: '化学工程与工艺',
      certificates: ['IPC-A-600', 'IATF16949内审员', 'VDA6.3审核员'], target_position: 'PCB品质经理', work_years: 11, team_size: 12,
      pcb_products: ['汽车板', '高多层板', 'HDI'], pcb_processes: ['品质体系', '可靠性测试', '客诉8D'],
      skills: ['PCB', 'IATF16949', '8D', 'PQE', 'SQE', 'IPC-A-600', '客诉处理', '汽车板', 'VDA6.3'],
      work_experience: [
        { company: '鹏鼎控股', title: 'PQE副经理', start_date: '2020-08', end_date: '至今', duration_months: 66, summary: '带领12人PQE团队对接新能源车企与消费电子大客户，主导VDA6.3过程审核与重大客诉8D闭环。' },
        { company: '世运电路', title: '资深PQE工程师', start_date: '2016-06', end_date: '2020-07', duration_months: 49, summary: '负责汽车电子板PPAP资料审核、可靠性试验策划及客户端质量改进。' },
      ],
      stability_info: { avg_tenure_months: 57.5, job_count_5y: 1, level: '高稳定', note: '鹏鼎+世运汽车板品质管理背景' },
      review_status: 'verified', created_days_ago: 12,
    },
    {
      name: '郑晓峰', gender: '男', age: 29, phone: '135****0105', hometown: '福建龙岩', current_city: '东莞', target_city: '深圳',
      source_platform: 'BOSS直聘', job_status: '离职-随时到岗', earliest_start: '随时到岗', leave_reason: '原厂区产线缩减',
      current_salary: '14K*13', expected_salary_min: 15, expected_salary_max: 18, expected_salary_text: '15-18K',
      education_level: '大专', is_full_time: 1, school: '深圳职业技术大学', major: '应用化工技术',
      certificates: ['IPC-A-600'], target_position: '电镀工艺工程师', work_years: 6.5, team_size: 0,
      pcb_products: ['高多层板', '通孔板'], pcb_processes: ['沉铜', '电镀', '蚀刻'],
      skills: ['PCB', '电镀', '沉铜', '药水分析', 'DOE', 'SPC', '8D'],
      work_experience: [
        { company: '生益电子', title: '电镀工艺工程师', start_date: '2022-06', end_date: '2026-01', duration_months: 43, summary: '负责VCP脉冲电镀填孔工艺与沉铜药水稳定性管控，背光等级稳定9.5级以上。' },
        { company: '崇达技术', title: '湿制程助理工程师', start_date: '2019-07', end_date: '2022-05', duration_months: 34, summary: '负责电镀线日常首件确认、切片分析及报废改善。' },
      ],
      stability_info: { avg_tenure_months: 38.5, job_count_5y: 2, level: '较稳定', note: '湿制程实战扎实，深圳可随时到岗' },
      review_status: 'verified', created_days_ago: 9,
    },
    {
      name: '黄嘉豪', gender: '男', age: 27, phone: '133****0106', hometown: '广东湛江', current_city: '深圳', target_city: '深圳',
      source_platform: 'BOSS直聘', job_status: '离职-随时到岗', earliest_start: '随时到岗', leave_reason: '寻求更规范研发平台',
      current_salary: '16K*13', expected_salary_min: 18, expected_salary_max: 21, expected_salary_text: '18-21K',
      education_level: '本科', is_full_time: 0, school: '深圳大学（自考）', major: '电子信息工程',
      certificates: [], target_position: '高速板研发工程师', work_years: 4.5, team_size: 0,
      pcb_products: ['HDI', '高速板'], pcb_processes: ['阻抗控制', '压合', 'MI工程'],
      skills: ['高速板', 'HDI', 'DFM', '阻抗控制', 'Genesis', 'CAM'],
      work_experience: [
        { company: '兴森科技', title: 'MI研发工程师', start_date: '2023-08', end_date: '2026-01', duration_months: 29, summary: '负责高阶样板阻抗模拟、叠层评估与新材料试产跟进。' },
        { company: '博敏电子', title: '工程MI工程师', start_date: '2021-07', end_date: '2023-02', duration_months: 19, summary: '负责HDI板工程资料制作与客户端EQ确认。' },
      ],
      stability_info: { avg_tenure_months: 24, job_count_5y: 2, level: '一般', note: '中间存在6个月空窗期，且为非全日制本科（触发研发岗红线）' },
      review_status: 'verified', created_days_ago: 14,
    },
    {
      name: '许文博', gender: '男', age: 34, phone: '158****0107', hometown: '安徽安庆', current_city: '珠海', target_city: '深圳',
      source_platform: 'PCB人才网', job_status: '在职-考虑机会', earliest_start: '1个月内', leave_reason: '期望薪资和平台升级',
      current_salary: '18K*13', expected_salary_min: 20, expected_salary_max: 25, expected_salary_text: '20-25K',
      education_level: '本科', is_full_time: 1, school: '合肥工业大学', major: '机械设计制造及其自动化',
      certificates: ['中级机电工程师'], target_position: '设备维护主管', work_years: 10, team_size: 8,
      pcb_products: ['HDI', '高多层板'], pcb_processes: ['钻机', 'LDI曝光', '压合'],
      skills: ['PCB设备', 'PLC', '钻机', 'TPM', '预防性维护', '团队管理'],
      work_experience: [
        { company: '方正PCB', title: '设备主管', start_date: '2021-03', end_date: '至今', duration_months: 58, summary: '管理8人设备团队，负责钻孔与压合车间自动化上下料改造及TPM推行。' },
        { company: '奥士康', title: '设备工程师', start_date: '2016-07', end_date: '2021-02', duration_months: 55, summary: '负责成型与钻孔设备日常点检、备件国产化替代降本。' },
      ],
      stability_info: { avg_tenure_months: 56.5, job_count_5y: 1, level: '高稳定', note: '未填写低压电工证（触发设备岗证书红线预警）' },
      review_status: 'verified', created_days_ago: 11,
    },
    {
      name: '刘志伟', gender: '男', age: 28, phone: '186****0108', hometown: '四川绵阳', current_city: '深圳', target_city: '深圳',
      source_platform: 'BOSS直聘', job_status: '离职-随时到岗', earliest_start: '随时到岗', leave_reason: '寻求薪资突破',
      current_salary: '15K*12', expected_salary_min: 17, expected_salary_max: 20, expected_salary_text: '17-20K',
      education_level: '大专', is_full_time: 1, school: '成都航空职业技术学院', major: '应用电子技术',
      certificates: [], target_position: 'PCB工艺工程师', work_years: 5, team_size: 0,
      pcb_products: ['多层板', '汽车板'], pcb_processes: ['压合', '防焊', '丝印'],
      skills: ['PCB', '压合', '防焊', '8D', 'SPC'],
      work_experience: [
        { company: '深圳某中型电路板厂', title: '工艺工程师', start_date: '2025-02', end_date: '2026-01', duration_months: 11, summary: '负责多层板压合与阻焊异常处理。' },
        { company: '东莞华联电路', title: '压合工程师', start_date: '2023-11', end_date: '2024-10', duration_months: 11, summary: '负责常规板压合程序维护与巡线。' },
        { company: '中京电子', title: '制程技术员', start_date: '2022-04', end_date: '2023-06', duration_months: 14, summary: '负责压合首件测量与日报整理。' },
      ],
      stability_info: { avg_tenure_months: 12, job_count_5y: 3, level: '频繁跳槽', note: '近5年换3份工作且含多段空窗，平均在职12个月（触发稳定性红线）' },
      review_status: 'verified', created_days_ago: 8,
    },
    {
      name: '郭俊杰', gender: '男', age: 33, phone: '138****0109', hometown: '江苏南通', current_city: '苏州', target_city: '深圳',
      source_platform: '猎聘', job_status: '在职-月内到岗', earliest_start: '1个月内', leave_reason: '计划南下大湾区发展',
      current_salary: '25K*15', expected_salary_min: 27, expected_salary_max: 32, expected_salary_text: '27-32K',
      education_level: '本科', is_full_time: 1, school: '南京理工大学', major: '高分子材料与工程',
      certificates: ['IPC-A-600'], target_position: '高级高速板研发工程师', work_years: 9.5, team_size: 5,
      pcb_products: ['高速板', 'AI服务器板', '通信背板'], pcb_processes: ['压合', '背钻', '阻抗控制'],
      skills: ['高速板', '信号完整性', 'SI', '高频材料', 'HDI', 'DFM', '阻抗控制', 'M7/M8材料'],
      work_experience: [
        { company: '沪电股份', title: '研发项目经理', start_date: '2021-01', end_date: '至今', duration_months: 60, summary: '带领5人团队攻关28层AI加速卡高速板CAF可靠性与低损耗背钻工艺，服务北美一线算力客户。' },
        { company: 'TTM Technologies', title: '高级研发工程师', start_date: '2016-07', end_date: '2020-12', duration_months: 53, summary: '负责航空与通信高可靠多层板新材料认证及客户端联合开发。' },
      ],
      stability_info: { avg_tenure_months: 56.5, job_count_5y: 1, level: '高稳定', note: '沪电+外资TTM双一线大厂研发核心' },
      review_status: 'verified', created_days_ago: 6,
    },
    {
      name: '沈佳怡', gender: '女', age: 29, phone: '150****0110', hometown: '广东佛山', current_city: '深圳', target_city: '深圳',
      source_platform: 'BOSS直聘', job_status: '在职-考虑机会', earliest_start: '1个月内', leave_reason: '寻求团队管理晋升空间',
      current_salary: '17K*13', expected_salary_min: 20, expected_salary_max: 24, expected_salary_text: '20-24K',
      education_level: '本科', is_full_time: 1, school: '华南农业大学', major: '应用化学',
      certificates: ['IPC-A-600', 'IATF16949内审员'], target_position: 'PQE主管/经理', work_years: 6.5, team_size: 4,
      pcb_products: ['汽车板', 'HDI'], pcb_processes: ['客诉8D', '品质体系', '可靠性测试'],
      skills: ['PCB', 'IATF16949', '8D', 'PQE', 'IPC-A-600', '客诉处理', '汽车板', 'FMEA'],
      work_experience: [
        { company: '依顿电子', title: 'PQE主管', start_date: '2022-04', end_date: '至今', duration_months: 46, summary: '负责新能源车用PCB大客户质量对接，客诉PPM同比下降38%。' },
        { company: '景旺电子', title: 'PQE工程师', start_date: '2019-07', end_date: '2022-03', duration_months: 32, summary: '负责汽车电子板8D报告审核及产线稽核。' },
      ],
      stability_info: { avg_tenure_months: 39, job_count_5y: 2, level: '较稳定', note: '汽车板PQE背景匹配度高' },
      review_status: 'verified', created_days_ago: 7,
    },
    {
      name: '何伟明', gender: '男', age: 36, phone: '139****0111', hometown: '广西玉林', current_city: '深圳', target_city: '深圳',
      source_platform: 'PCB人才网', job_status: '离职-随时到岗', earliest_start: '随时到岗', leave_reason: '寻求更稳定的制造厂平台',
      current_salary: '19K*13', expected_salary_min: 19, expected_salary_max: 23, expected_salary_text: '19-23K',
      education_level: '大专', is_full_time: 1, school: '桂林航天工业学院', major: '电气自动化技术',
      certificates: ['低压电工证', 'PLC编程师'], target_position: '设备主管', work_years: 12, team_size: 10,
      pcb_products: ['FPC', '高多层板'], pcb_processes: ['VCP电镀线', '曝光机', '钻机'],
      skills: ['PCB设备', 'PLC', 'VCP电镀线', '钻机', 'TPM', '预防性维护', '团队管理'],
      work_experience: [
        { company: '东山精密', title: '设备主管', start_date: '2020-06', end_date: '2025-12', duration_months: 66, summary: '带领10人团队保障湿制程VCP电镀线与自动光学检测设备稳定运行。' },
        { company: '珠海杰赛科技', title: '电气维修工程师', start_date: '2015-05', end_date: '2020-05', duration_months: 60, summary: '负责军工板产线电气维保与PLC改造。' },
      ],
      stability_info: { avg_tenure_months: 63, job_count_5y: 1, level: '高稳定', note: '持低压电工证、带队10人，东山精密背景' },
      review_status: 'verified', created_days_ago: 10,
    },
    {
      name: '唐子豪', gender: '男', age: 26, phone: '134****0112', hometown: '重庆万州', current_city: '深圳', target_city: '深圳',
      source_platform: 'BOSS直聘', job_status: '离职-随时到岗', earliest_start: '随时到岗', leave_reason: '换城市发展',
      current_salary: '12K*13', expected_salary_min: 13, expected_salary_max: 16, expected_salary_text: '13-16K',
      education_level: '本科', is_full_time: 1, school: '重庆理工大学', major: '化学工程与工艺',
      certificates: [], target_position: 'PCB工艺工程师', work_years: 3.5, team_size: 0,
      pcb_products: ['多层板', 'HDI'], pcb_processes: ['压合', '电镀'],
      skills: ['PCB', '压合', '电镀', 'DOE', '8D', 'SPC'],
      work_experience: [
        { company: '奥士康', title: '工艺工程师', start_date: '2022-07', end_date: '2026-01', duration_months: 42, summary: '负责汽车与数据中心多层板压合参数优化及制程异常处理。' },
      ],
      stability_info: { avg_tenure_months: 42, job_count_5y: 1, level: '高稳定', note: '应届起单厂3.5年，性价比高（待复核薪资底线）' },
      review_status: 'pending_review', created_days_ago: 2,
    },
    {
      name: '宋建华', gender: '男', age: 41, phone: '137****0113', hometown: '河南南阳', current_city: '惠州', target_city: '深圳',
      source_platform: 'PCB人才网', job_status: '在职-考虑机会', earliest_start: '1个月内', leave_reason: '希望加入大厂研发或品质线',
      current_salary: '22K*13', expected_salary_min: 24, expected_salary_max: 28, expected_salary_text: '24-28K',
      education_level: '本科', is_full_time: 1, school: '郑州轻工业大学', major: '材料化学',
      certificates: ['IPC-A-600', '六西格玛黑带'], target_position: 'PCB品质经理', work_years: 15, team_size: 16,
      pcb_products: ['高多层板', '汽车板', 'HDI'], pcb_processes: ['品质体系', '压合', '可靠性测试'],
      skills: ['PCB', 'IATF16949', '8D', 'PQE', 'SQE', 'IPC-A-600', '客诉处理', '六西格玛'],
      work_experience: [
        { company: '健鼎科技', title: '品质经理', start_date: '2018-04', end_date: '至今', duration_months: 92, summary: '统筹汽车板与服务器板QA/PQE部门16人团队，主导年度IATF16949换证与精益品质降本。' },
        { company: '建滔积层板', title: '品质主管', start_date: '2012-03', end_date: '2018-03', duration_months: 72, summary: '负责覆铜板与多层板来料及出货品质管控。' },
      ],
      stability_info: { avg_tenure_months: 82, job_count_5y: 1, level: '高稳定', note: '待人工复核异地到岗意愿与离职交接周期' },
      review_status: 'pending_review', created_days_ago: 1,
    },
    {
      name: '马志鹏', gender: '男', age: 31, phone: '159****0114', hometown: '山东临沂', current_city: '深圳', target_city: '深圳',
      source_platform: '猎聘', job_status: '在职-月内到岗', earliest_start: '1个月内', leave_reason: '看大厂高速板核心研发岗位',
      current_salary: '24K*14', expected_salary_min: 26, expected_salary_max: 30, expected_salary_text: '26-30K',
      education_level: '本科', is_full_time: 1, school: '西安电子科技大学', major: '电子信息科学与技术',
      certificates: ['IPC-A-600'], target_position: '高速板研发工程师', work_years: 7.5, team_size: 3,
      pcb_products: ['高速板', 'AI服务器板', 'HDI'], pcb_processes: ['阻抗控制', '背钻', '激光钻孔'],
      skills: ['高速板', '信号完整性', 'SI', '高频材料', 'HDI', 'DFM', '阻抗控制', 'ADS'],
      work_experience: [
        { company: '深南电路股份有限公司', title: '高速信号研发工程师', start_date: '2021-05', end_date: '至今', duration_months: 56, summary: '负责AI服务器主板高频损耗仿真、背钻残桩管控及客户端SI测试对标。' },
        { company: '兴森科技', title: 'SI工程师', start_date: '2018-07', end_date: '2021-04', duration_months: 33, summary: '负责通信高速样板阻抗仿真与测试验证。' },
      ],
      stability_info: { avg_tenure_months: 44.5, job_count_5y: 1, level: '高稳定', note: '西电全日制本科+深南电路高速研发（待复核现薪构成）' },
      review_status: 'pending_review', created_days_ago: 1,
    },
  ];

  const candStmt = db.prepare(`
    INSERT INTO candidates (
      id, name, gender, age, phone, wechat, email, hometown, current_city, target_city,
      accept_relocation_shift, source_platform, job_status, earliest_start, leave_reason,
      current_salary, expected_salary_min, expected_salary_max, expected_salary_text, min_acceptable_salary,
      education_level, is_full_time, school, major, certificates,
      target_position, work_years, team_size, pcb_products, pcb_processes, skills,
      work_experience, education_history, stability_info,
      review_status, verified_fields, missing_fields,
      is_blacklisted, blacklist_reason, file_name, file_path, file_type, parse_method, ocr_confidence,
      raw_text, notes, created_at, updated_at
    ) VALUES (
      ?, ?, ?, ?, ?, '', '', ?, ?, ?,
      '可接受', ?, ?, ?, ?,
      ?, ?, ?, ?, '',
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?,
      ?, '[]', ?,
      0, '', ?, ?, 'image', 'ocr+rule', 0.98,
      ?, ?, ?, ?
    )
  `);

  const insertedCandidates: Candidate[] = [];
  for (let i = 0; i < demoCandidates.length; i++) {
    const c = demoCandidates[i];
    const id = uuidv4();
    const svgName = `demo_resume_${String(i + 1).padStart(2, '0')}.svg`;
    const relPath = writeDemoResumeSvg(svgName, c);
    const createdAt = isoOffset(-c.created_days_ago);
    const missing = c.review_status === 'pending_review' ? ['min_acceptable_salary', 'accept_relocation_shift'] : [];
    const eduHistory = [{ school: c.school, major: c.major, degree: c.education_level, is_full_time: Boolean(c.is_full_time) }];
    const rawText = `${c.name} ${c.target_position} ${c.school} ${c.major} ${c.skills.join(' ')} ${c.work_experience.map((w) => `${w.company} ${w.title} ${w.summary}`).join('\n')}`;

    candStmt.run(
      id, c.name, c.gender, c.age, c.phone, c.hometown, c.current_city, c.target_city,
      c.source_platform, c.job_status, c.earliest_start, c.leave_reason,
      c.current_salary, c.expected_salary_min, c.expected_salary_max, c.expected_salary_text,
      c.education_level, c.is_full_time, c.school, c.major, JSON.stringify(c.certificates),
      c.target_position, c.work_years, c.team_size, JSON.stringify(c.pcb_products), JSON.stringify(c.pcb_processes), JSON.stringify(c.skills),
      JSON.stringify(c.work_experience), JSON.stringify(eduHistory), JSON.stringify(c.stability_info),
      c.review_status, JSON.stringify(missing),
      `${c.name}_${c.target_position}.svg`, relPath,
      rawText, c.stability_info.note, createdAt, createdAt
    );

    insertedCandidates.push({
      id,
      name: c.name,
      gender: c.gender,
      age: c.age,
      phone: c.phone,
      wechat: '',
      email: '',
      hometown: c.hometown,
      current_city: c.current_city,
      target_city: c.target_city,
      accept_relocation_shift: '可接受',
      source_platform: c.source_platform as any,
      job_status: c.job_status,
      earliest_start: c.earliest_start,
      leave_reason: c.leave_reason,
      current_salary: c.current_salary,
      expected_salary_min: c.expected_salary_min,
      expected_salary_max: c.expected_salary_max,
      expected_salary_text: c.expected_salary_text,
      min_acceptable_salary: '',
      education_level: c.education_level,
      is_full_time: Boolean(c.is_full_time),
      school: c.school,
      major: c.major,
      certificates: c.certificates,
      target_position: c.target_position,
      work_years: c.work_years,
      team_size: c.team_size,
      pcb_products: c.pcb_products,
      pcb_processes: c.pcb_processes,
      skills: c.skills,
      work_experience: c.work_experience,
      education_history: eduHistory,
      stability_info: c.stability_info as any,
      review_status: c.review_status as any,
      verified_fields: [],
      missing_fields: missing,
      is_blacklisted: false,
      blacklist_reason: '',
      file_name: `${c.name}_${c.target_position}.svg`,
      file_path: relPath,
      file_type: 'image',
      parse_method: 'ocr+rule',
      ocr_confidence: 0.98,
      raw_text: rawText,
      notes: c.stability_info.note,
      created_at: createdAt,
      updated_at: createdAt,
    });
  }

  // 3. 建立一人多岗关联 + 真实调用 10 维打分引擎生成分数与红线明细
  // jobs[0]=工艺工程师, jobs[1]=高速板研发, jobs[2]=设备主管/经理, jobs[3]=品质经理
  const appPlans: Array<{
    candIdx: number;
    jobIdx: number;
    stage: string;
    lossReason?: string;
    interviewOffset?: number;
    followupOffset?: number;
    note?: string;
  }> = [
    // 工艺工程师
    { candIdx: 0, jobIdx: 0, stage: '已入职', interviewOffset: -12, note: '深南+景旺高多层压合专家，已顺利入职' },
    { candIdx: 4, jobIdx: 0, stage: '复试', interviewOffset: 1, followupOffset: 0, note: '初试技术评价优秀，明日工艺总监复试' },
    { candIdx: 11, jobIdx: 0, stage: '已推业务', followupOffset: 1, note: '奥士康压合背景，已推部门初筛' },
    { candIdx: 7, jobIdx: 0, stage: '初筛淘汰', lossReason: '稳定性不达标', note: '触发频繁跳槽红线' },
    // 高速板研发
    { candIdx: 8, jobIdx: 1, stage: '已发Offer', interviewOffset: -5, followupOffset: 0, note: '沪电+TTM背景，已发29K Offer，今日跟进签字' },
    { candIdx: 1, jobIdx: 1, stage: '终试/谈薪', interviewOffset: -1, followupOffset: 0, note: '华工硕士，技术终面通过，核对薪资方案' },
    { candIdx: 13, jobIdx: 1, stage: '已邀约', interviewOffset: 2, followupOffset: 1, note: '深南电路SI研发，约后天一面' },
    { candIdx: 5, jobIdx: 1, stage: '初筛淘汰', lossReason: '学历/证书不符红线', note: '非全日制本科，未通过研发岗红线' },
    { candIdx: 0, jobIdx: 1, stage: '人才库储备', note: '一人多岗关联评估：偏向制程压合，留作备选' },
    // 设备维护主管/经理
    { candIdx: 2, jobIdx: 2, stage: '待入职', interviewOffset: -8, followupOffset: 1, note: '胜宏+健鼎背景、持低压电工证，下周一报到' },
    { candIdx: 10, jobIdx: 2, stage: '初试', interviewOffset: 0, followupOffset: 0, note: '东山精密设备主管，今日下午初试' },
    { candIdx: 6, jobIdx: 2, stage: '新入库', followupOffset: -1, note: '方正PCB设备主管，需确认是否持有低压电工证（逾期回访演示）' },
    // 品质经理
    { candIdx: 3, jobIdx: 3, stage: '复试', interviewOffset: 1, followupOffset: 0, note: '鹏鼎PQE副经理，明日总经理复试' },
    { candIdx: 12, jobIdx: 3, stage: '已推业务', followupOffset: 1, note: '健鼎品质经理，履历扎实，待业务反馈' },
    { candIdx: 9, jobIdx: 3, stage: '面试淘汰', lossReason: '管理经验不足', interviewOffset: -6, note: '汽车板PQE能力强，但经理级带队深度略欠' },
    { candIdx: 4, jobIdx: 3, stage: '拒Offer', lossReason: '薪资不符', interviewOffset: -9, note: '期望高于品质专员档位' },
  ];

  const appStmt = db.prepare(`
    INSERT INTO applications (
      id, candidate_id, job_id, stage, loss_reason, match_score, match_detail,
      next_followup_date, recruiter, interview_date, notes, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '演示招聘顾问', ?, ?, ?, ?)
  `);

  const followupStmt = db.prepare(`
    INSERT INTO followups (id, candidate_id, application_id, action_type, content, next_followup_date, created_at)
    VALUES (?, ?, ?, '电话沟通', ?, ?, ?)
  `);

  for (const plan of appPlans) {
    const cand = insertedCandidates[plan.candIdx];
    const job = jobs[plan.jobIdx];
    if (!cand || !job) continue;
    const detail = await scoreCandidateForJob(cand, job, benchmarks, false);
    const appId = uuidv4();
    const interviewDate = plan.interviewOffset !== undefined ? daysOffset(plan.interviewOffset) : '';
    const followupDate = plan.followupOffset !== undefined ? daysOffset(plan.followupOffset) : '';
    const createdAt = isoOffset(-(Math.abs(plan.interviewOffset || 5) + 3));

    appStmt.run(
      appId,
      cand.id,
      job.id,
      plan.stage,
      plan.lossReason || '',
      detail.total_score,
      JSON.stringify(detail),
      followupDate,
      interviewDate,
      plan.note || '',
      createdAt,
      now
    );

    if (plan.note) {
      followupStmt.run(uuidv4(), cand.id, appId, plan.note, followupDate, createdAt);
    }
  }

  // 4. 生成 36 条近期 3 个月《招聘面试邀约统计表》虚构联动台账，让各部门/趋势/录用图表饱满呈现
  const hrTemplates = [
    { dept: '工艺部', pos: 'PCB工艺工程师', name: '林致远', gender: '男', age: '32', home: '广东梅州', edu: '本科', school: '广东工业大学', major: '材料成型', res: '已入职', offset: -12 },
    { dept: '工艺部', pos: '电镀工艺工程师', name: '郑晓峰', gender: '男', age: '29', home: '福建龙岩', edu: '大专', school: '深圳职业技术大学', major: '应用化工', res: '复试中', offset: -3 },
    { dept: '工艺部', pos: '压合工程师', name: '王志强', gender: '男', age: '31', home: '湖南岳阳', edu: '大专', school: '长沙航空职院', major: '机电一体化', res: '初试未通过', offset: -19 },
    { dept: '工艺部', pos: '湿制程工程师', name: '赵明杰', gender: '男', age: '28', home: '江西吉安', edu: '本科', school: '南昌航空大学', major: '应用化学', res: '薪资不符', offset: -27 },
    { dept: '工艺部', pos: '钻孔工艺工程师', name: '孙建军', gender: '男', age: '34', home: '湖北荆州', edu: '大专', school: '武汉软件工程职院', major: '机械制造', res: '已录用', offset: -41 },
    { dept: '工艺部', pos: 'PCB工艺主管', name: '李成龙', gender: '男', age: '36', home: '广东韶关', edu: '本科', school: '东莞理工学院', major: '材料科学', res: '爽约', offset: -53 },
    { dept: '研发部', pos: '高速板研发工程师', name: '郭俊杰', gender: '男', age: '33', home: '江苏南通', edu: '本科', school: '南京理工大学', major: '高分子材料', res: '已发Offer', offset: -5 },
    { dept: '研发部', pos: '高速板研发工程师', name: '周明轩', gender: '男', age: '30', home: '江西赣州', edu: '硕士', school: '华南理工大学', major: '电子科学与技术', res: '终试通过', offset: -1 },
    { dept: '研发部', pos: 'SI仿真工程师', name: '马志鹏', gender: '男', age: '31', home: '山东临沂', edu: '本科', school: '西安电子科技大学', major: '电子信息', res: '待初试', offset: 2 },
    { dept: '研发部', pos: '高频材料工程师', name: '冯子昂', gender: '男', age: '32', home: '安徽合肥', edu: '硕士', school: '电子科技大学', major: '微电子', res: '候选人放弃', offset: -24 },
    { dept: '研发部', pos: 'HDI研发工程师', name: '钱俊伟', gender: '男', age: '29', home: '浙江温州', edu: '本科', school: '杭州电子科技大学', major: '通信工程', res: '已入职', offset: -38 },
    { dept: '研发部', pos: 'NPI工程师', name: '蒋晓明', gender: '男', age: '27', home: '四川德阳', edu: '本科', school: '西南石油大学', major: '化学工程', res: '初试未通过', offset: -62 },
    { dept: '设备部', pos: '设备维护经理', name: '吴国强', gender: '男', age: '39', home: '湖南衡阳', edu: '大专', school: '湖南机电职院', major: '机电一体化', res: '待入职', offset: -8 },
    { dept: '设备部', pos: '设备主管', name: '何伟明', gender: '男', age: '36', home: '广西玉林', edu: '大专', school: '桂林航天工业学院', major: '电气自动化', res: '初试中', offset: 0 },
    { dept: '设备部', pos: '自动化改造工程师', name: '邓文涛', gender: '男', age: '33', home: '广东茂名', edu: '本科', school: '广东技术师范大学', major: '自动化', res: '已入职', offset: -31 },
    { dept: '设备部', pos: '电镀线设备工程师', name: '谢志刚', gender: '男', age: '35', home: '湖南邵阳', edu: '大专', school: '湖南工业职院', major: '电气自动化', res: '未持电工证淘汰', offset: -47 },
    { dept: '设备部', pos: '钻机维修工程师', name: '罗国华', gender: '男', age: '30', home: '江西宜春', edu: '大专', school: '江西机电职院', major: '数控技术', res: '爽约', offset: -66 },
    { dept: '品质部', pos: 'PCB品质经理', name: '陈思琪', gender: '女', age: '35', home: '湖北襄阳', edu: '本科', school: '武汉工程大学', major: '化学工程', res: '复试中', offset: -2 },
    { dept: '品质部', pos: 'PQE主管', name: '沈佳怡', gender: '女', age: '29', home: '广东佛山', edu: '本科', school: '华南农业大学', major: '应用化学', res: '初试未通过', offset: -6 },
    { dept: '品质部', pos: 'SQE工程师', name: '韩雪梅', gender: '女', age: '31', home: '河南洛阳', edu: '本科', school: '郑州大学', major: '材料工程', res: '已入职', offset: -21 },
    { dept: '品质部', pos: '体系工程师', name: '曹志远', gender: '男', age: '34', home: '山东济宁', edu: '本科', school: '青岛科技大学', major: '高分子材料', res: '已录用', offset: -49 },
    { dept: '品质部', pos: '失效分析工程师', name: '杨宇航', gender: '男', age: '28', home: '陕西宝鸡', edu: '本科', school: '西安理工大学', major: '材料物理', res: '薪资不符', offset: -71 },
    { dept: '工程部', pos: 'CAM工程师', name: '梁家辉', gender: '男', age: '30', home: '广东清远', edu: '大专', school: '广东轻工职院', major: '电子信息', res: '已入职', offset: -16 },
    { dept: '工程部', pos: 'MI工程主管', name: '叶文彬', gender: '男', age: '35', home: '福建泉州', edu: '大专', school: '厦门理工学院', major: '电子工程', res: '已发Offer', offset: -10 },
    { dept: '工程部', pos: 'CAM工程师', name: '潘志超', gender: '男', age: '27', home: '广西柳州', edu: '大专', school: '柳州职业技术学院', major: '机电一体化', res: '初试未通过', offset: -34 },
    { dept: '工程部', pos: '工程报价工程师', name: '蔡佳玲', gender: '女', age: '29', home: '广东揭阳', edu: '本科', school: '深圳技术大学', major: '工业工程', res: '已入职', offset: -55 },
    { dept: '制造部', pos: '压合车间主管', name: '朱国庆', gender: '男', age: '38', home: '湖南永州', edu: '大专', school: '湘潭职业技术学院', major: '生产管理', res: '已入职', offset: -28 },
    { dept: '制造部', pos: '电镀生产经理', name: '徐建平', gender: '男', age: '40', home: '江西上饶', edu: '大专', school: '南昌工程学院', major: '工商管理', res: '薪资不符', offset: -44 },
    { dept: '制造部', pos: '精益生产工程师', name: '董明辉', gender: '男', age: '31', home: '湖北黄冈', edu: '本科', school: '湖北工业大学', major: '工业工程', res: '已录用', offset: -60 },
    { dept: '制造部', pos: '生产计划PMC主管', name: '魏佳欣', gender: '女', age: '32', home: '广东惠州', edu: '本科', school: '惠州学院', major: '物流管理', res: '复试未通过', offset: -75 },
  ];

  const hrStmt = db.prepare(`
    INSERT INTO hiring_records (
      id, seq_no, recruiter, interview_date, department, position, candidate_name,
      gender, age, hometown, education, school, major, phone, email, result, notes, source_file, created_at
    ) VALUES (?, ?, '演示招聘顾问', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, '演示虚构脱敏数据', 'demo_seed.xlsx', ?)
  `);

  hrTemplates.forEach((r, idx) => {
    hrStmt.run(
      uuidv4(),
      String(idx + 1),
      daysOffset(r.offset),
      r.dept,
      r.pos,
      r.name,
      r.gender,
      r.age,
      r.home,
      r.edu,
      r.school,
      r.major,
      `138****${String(2001 + idx)}`,
      r.res,
      isoOffset(r.offset)
    );
  });

  console.log(`✅ 演示数据初始化完成：${insertedCandidates.length} 位候选人、${jobs.length} 个岗位、${appPlans.length} 条打分关联、${hrTemplates.length} 条邀约台账`);
}
