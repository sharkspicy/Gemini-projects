import OpenAI from 'openai';
import type { Candidate, Job } from '../../shared/types.js';
import { getSetting } from '../db.js';
import { calculateStability, calculateTotalWorkYears, detectMissingFields } from './parser.js';

export function getDeepSeekClient(): { client: OpenAI; model: string } | null {
  const apiKey = getSetting('deepseek_api_key', process.env.DEEPSEEK_API_KEY || '').trim();
  if (!apiKey) return null;
  const baseURL = getSetting('deepseek_base_url', 'https://api.deepseek.com').trim();
  const model = getSetting('deepseek_model', 'deepseek-chat').trim();
  return {
    client: new OpenAI({ apiKey, baseURL }),
    model,
  };
}

/**
 * 使用 DeepSeek 对简历原文进行深度结构化精提，并严格保护人工已锁定的字段 (verified_fields)
 */
export async function refineResumeWithDeepSeek(
  existing: Candidate
): Promise<{ updated: Partial<Candidate>; usedAi: boolean; message?: string }> {
  const ds = getDeepSeekClient();
  if (!ds) {
    return { updated: {}, usedAi: false, message: '未配置 DeepSeek API Key，请在「系统设置」中配置。' };
  }

  const rawText = (existing.raw_text || '').slice(0, 12000);
  if (rawText.trim().length < 20) {
    return { updated: {}, usedAi: false, message: '简历原文为空，无法调用 DeepSeek 精提。' };
  }

  const systemPrompt = `你是资深PCB/电子制造行业招聘专家。请从候选人简历原文中提取结构化JSON，严格禁止编造简历中未出现的信息（没有的字段请返回 null 或空字符串/空数组）。
输出纯 JSON（不要markdown包裹），字段如下：
{
  "name": "姓名",
  "gender": "男/女/空",
  "age": 数字或null,
  "phone": "手机号",
  "wechat": "微信号",
  "email": "邮箱",
  "hometown": "籍贯",
  "current_city": "现居城市",
  "target_city": "期望工作城市",
  "job_status": "离职-随时到岗 | 在职-急看机会 | 在职-观望 | 未知",
  "earliest_start": "最快到岗时间",
  "leave_reason": "离职或看机会原因",
  "current_salary": "当前薪资描述",
  "expected_salary_min": 数字(单位k/月)或null,
  "expected_salary_max": 数字(单位k/月)或null,
  "expected_salary_text": "期望薪资原文",
  "education_level": "博士|硕士|本科|大专|中专/高中|空",
  "is_full_time": true/false/null,
  "school": "最高学历毕业院校",
  "major": "专业",
  "certificates": ["证书名称，如低压电工证、IPC-A-600、6Sigma绿带等"],
  "target_position": "目标岗位",
  "team_size": 曾管理团队人数(整数)或null,
  "pcb_products": ["擅长PCB产品，如多层板、HDI、FPC、IC载板、汽车板等"],
  "pcb_processes": ["擅长制程，如CAM、MI、压合、钻孔、电镀、品质、设备维护等"],
  "skills": ["核心技能关键词"],
  "work_experience": [
    {"company": "公司全称", "title": "职位", "start_date": "YYYY-MM", "end_date": "YYYY-MM或至今", "summary": "核心职责与业绩(50字内)"}
  ],
  "education_history": [
    {"school": "学校", "major": "专业", "degree": "学历", "start_date": "YYYY", "end_date": "YYYY", "is_full_time": true}
  ]
}`;

  const resp = await ds.client.chat.completions.create({
    model: ds.model,
    temperature: 0.1,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: `文件名：${existing.file_name}\n\n简历原文：\n${rawText}` },
    ],
  });

  const content = resp.choices[0]?.message?.content || '{}';
  const parsed = JSON.parse(content) as Partial<Candidate>;

  // 保护人工已复核锁定的字段，绝不覆盖！
  const locked = new Set(existing.verified_fields || []);
  const merged: Partial<Candidate> = {};
  const keys = Object.keys(parsed) as Array<keyof Candidate>;
  for (const k of keys) {
    if (locked.has(k)) continue;
    const val = parsed[k];
    if (val !== undefined && val !== null && val !== '') {
      (merged as any)[k] = val;
    }
  }

  // 用代码精准重算工作年限和稳定性（防止大模型算错）
  const workExp = merged.work_experience || existing.work_experience || [];
  if (!locked.has('work_years')) {
    const computedYears = calculateTotalWorkYears(workExp);
    if (computedYears !== null) merged.work_years = computedYears;
  }
  merged.stability_info = calculateStability(workExp);
  merged.parse_method = existing.file_type === 'image' ? 'ocr+deepseek' : 'deepseek';
  merged.missing_fields = detectMissingFields({ ...existing, ...merged });

  return { updated: merged, usedAi: true };
}

/**
 * 可选：使用 DeepSeek 对岗位职责匹配度做语义评估与面试建议
 */
export async function evaluateDutyWithDeepSeek(
  candidate: Candidate,
  job: Job
): Promise<{ dutyScore: number; comment: string; highlights: string[]; risks: string[] } | null> {
  const ds = getDeepSeekClient();
  if (!ds) return null;

  const prompt = `你是资深PCB/电子制造行业招聘官。请对比以下岗位与候选人经历，评估【岗位职责与实际经验匹配度】(0-100分)，并给出简短亮点、风险点与1句话综合评价。
岗位：${job.title}（${job.department} / ${job.level}）
岗位要求技能：${job.required_skills.join('、')}
岗位职责：${job.responsibilities}

候选人：${candidate.name}，${candidate.work_years ?? '未知'}年经验，管理团队：${candidate.team_size ?? '未提及'}人
擅长产品：${candidate.pcb_products.join('、')}；擅长制程：${candidate.pcb_processes.join('、')}
技能：${candidate.skills.join('、')}
工作经历：${JSON.stringify(candidate.work_experience.slice(0, 5))}

请返回纯 JSON：
{"dutyScore": 0-100整数, "comment": "60字内核心评价", "highlights": ["亮点1","亮点2"], "risks": ["风险1"]}`;

  try {
    const resp = await ds.client.chat.completions.create({
      model: ds.model,
      temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: prompt }],
    });
    const parsed = JSON.parse(resp.choices[0]?.message?.content || '{}');
    return {
      dutyScore: Math.max(0, Math.min(100, Number(parsed.dutyScore) || 60)),
      comment: String(parsed.comment || ''),
      highlights: Array.isArray(parsed.highlights) ? parsed.highlights.slice(0, 4) : [],
      risks: Array.isArray(parsed.risks) ? parsed.risks.slice(0, 4) : [],
    };
  } catch {
    return null;
  }
}

/**
 * 使用 DeepSeek 生成发给用人经理的候选人专业推荐简报（支持脱敏）
 */
export async function generateRecommendationWithDeepSeek(
  candidate: Candidate,
  job: Job,
  matchDetail: any
): Promise<string | null> {
  const ds = getDeepSeekClient();
  if (!ds) return null;

  const prompt = `你是资深PCB/电子制造行业猎头顾问。请根据以下候选人档案与岗位10维匹配结果，撰写一份直接发给用人部门经理/总监的【候选人推荐简报】（微信/飞书可直接复制发送的纯文本排版，使用清晰的符号分段，控制在280~400字，专业干练、客观真实，不要编造未提及的数据，不要暴露手机号）。

推荐岗位：${job.title}（${job.department} · 预算 ${job.salary_min ?? '?'}~${job.salary_max ?? '?'}K）
候选人姓名：${candidate.name}（${candidate.gender || ''} ${candidate.age ? `${candidate.age}岁` : ''} | ${candidate.education_level || '学历待核'}${candidate.is_full_time ? '·统招' : ''}·${candidate.school || ''} ${candidate.major || ''} | ${candidate.work_years ?? '?'}年经验）
求职意向与薪酬：当前状态「${candidate.job_status}」，到岗时间「${candidate.earliest_start || '待确认'}」，当前薪资「${candidate.current_salary || '待确认'}」，期望薪资「${candidate.expected_salary_text || (candidate.expected_salary_min ? `${candidate.expected_salary_min}-${candidate.expected_salary_max ?? candidate.expected_salary_min}K` : '待沟通')}」，离职原因「${candidate.leave_reason || '个人发展'}」
专业画像：产品(${candidate.pcb_products.join('/') || '待补充'}) | 制程(${candidate.pcb_processes.join('/') || '待补充'}) | 证书(${candidate.certificates.join('/') || '无'}) | 管理幅度(${candidate.team_size ? `${candidate.team_size}人` : '未提及'})
稳定性：${candidate.stability_info?.level || '待评估'}（${candidate.stability_info?.note || ''}）
过往经历：${JSON.stringify(candidate.work_experience.slice(0, 4))}
系统10维适配总分：${matchDetail?.total_score ?? '-'}分 (${matchDetail?.grade ?? '-'}级)，亮点：${(matchDetail?.highlights || []).join('；')}，风险提示：${(matchDetail?.risks || []).join('；')}

请按以下结构输出纯文本：
【推荐岗位】...
【人选概况】...
【核心优势与对标履历】（3条精炼要点）
【薪酬与到岗预期】...
【稳定性与面试关注建议】（客观提示1~2个面试需核查点）`;

  const resp = await ds.client.chat.completions.create({
    model: ds.model,
    temperature: 0.3,
    messages: [{ role: 'user', content: prompt }],
  });
  return resp.choices[0]?.message?.content?.trim() || null;
}

/**
 * 使用 DeepSeek 将本地生成的招聘统计数据润色为管理层周报/月报
 */
export async function generateWeeklyReportWithDeepSeek(
  draftReport: string,
  periodLabel: string
): Promise<string | null> {
  const ds = getDeepSeekClient();
  if (!ds) return null;

  const prompt = `你是资深制造业/PCB行业招聘负责人。请将以下统计草稿润色成一份直接发给老板/HRD的【${periodLabel}招聘工作汇报】（微信/飞书可直接复制的纯文本排版，条理清晰、数据严谨、重点突出卡点与下阶段行动计划，350~550字，绝对不要编造草稿中没有的数字）：

${draftReport}`;

  const resp = await ds.client.chat.completions.create({
    model: ds.model,
    temperature: 0.3,
    messages: [{ role: 'user', content: prompt }],
  });
  return resp.choices[0]?.message?.content?.trim() || null;
}

