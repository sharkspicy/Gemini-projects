import fs from 'node:fs';
import path from 'node:path';
import mammoth from 'mammoth';
import type {
  Candidate,
  EducationHistory,
  SourcePlatform,
  StabilityInfo,
  StabilityLevel,
  WorkExperience,
} from '../../shared/types.js';
import {
  COMMON_CERTIFICATES,
  PCB_PROCESSES_OPTIONS,
  PCB_PRODUCTS_OPTIONS,
} from '../../shared/types.js';
import { runLocalOcr, isImageFile } from './ocr.js';

// PCB & 制造业高频技能词典
const PCB_MANUFACTURING_SKILLS = [
  'PCB', 'FPC', 'HDI', 'IC载板', '封装基板', '软硬结合板', '高频高速', '厚铜板', '铝基板', '汽车板', '服务器板',
  'CAM', 'Genesis', 'Genesis2000', 'InCAM', 'Valor', 'DFM', 'MI', '工程制作', '阻抗计算', 'Polar', 'SI9000',
  '压合', '钻孔', '镭射', '激光钻孔', '盲埋孔', '背钻', '沉铜', '电镀', 'PTH', 'VCP', '脉冲电镀', '填孔电镀',
  '干膜', '湿膜', '曝光', 'LDI', '蚀刻', 'AOI', '阻焊', '防焊', '丝印', '沉金', 'ENIG', 'OSP', '喷锡', 'HASL', '电金', '沉锡', '沉银',
  '成型', '锣板', 'V-CUT', '飞针测试', '通用测试', '电测', 'SMT', 'PCBA',
  'IQC', 'IPQC', 'FQC', 'OQC', 'QA', 'QE', 'SQE', 'DQE', 'CQE', 'NPI', 'PE', 'ME', 'IE', 'PIE', 'RD',
  '8D', 'FMEA', 'SPC', 'MSA', 'APQP', 'PPAP', 'CPK', 'GRR', 'DOE', 'QCC', '6Sigma', '六西格玛', '精益生产', 'TPM',
  'IATF16949', 'ISO9001', 'ISO14001', 'ISO13485', 'IPC-A-600', 'IPC-A-610', 'IPC-6012', 'GJB', 'UL', 'RoHS', 'VDA6.3',
  'PLC', '西门子', '三菱', '欧姆龙', '变频器', '伺服', '机械制图', 'CAD', 'AutoCAD', 'SolidWorks', 'ProE', 'UG',
  'Altium', 'AD', 'Allegro', 'PADS', 'OrCAD', 'HFSS', 'SI', 'PI',
  'ERP', 'MES', 'SAP', '金蝶', '用友', 'Excel', 'Minitab', 'Python', 'SQL',
  '成本核算', 'BOM', '标准成本', '团队管理', '产线管理', '良率提升', '客诉处理', '体系审核',
];

export interface ExtractedDocument {
  rawText: string;
  fileType: 'pdf' | 'docx' | 'image' | 'unknown';
  parseMethod: string;
  ocrConfidence: number | null;
  warning?: string;
}

/**
 * 统一多格式文本提取：PDF / Word (.docx) / 图片 (本地 PaddleOCR)
 */
export async function extractTextFromFile(filePath: string, fileName: string): Promise<ExtractedDocument> {
  const ext = path.extname(fileName).toLowerCase();

  if (ext === '.pdf') {
    const text = await extractPdfText(filePath);
    if (text.replace(/\s+/g, '').length < 40) {
      return {
        rawText: text,
        fileType: 'pdf',
        parseMethod: 'pdf-scan-warning',
        ocrConfidence: 0.2,
        warning: '该 PDF 疑似扫描件/纯图 PDF（提取文本过少），建议截图上传走本地 OCR 或在右侧人工复核补全。',
      };
    }
    return {
      rawText: text,
      fileType: 'pdf',
      parseMethod: 'rule',
      ocrConfidence: null,
    };
  }

  if (ext === '.docx') {
    const result = await mammoth.extractRawText({ path: filePath });
    return {
      rawText: (result.value || '').trim(),
      fileType: 'docx',
      parseMethod: 'rule',
      ocrConfidence: null,
    };
  }

  if (ext === '.doc') {
    // 许多国内招聘网站（含 PHPYun/PCB人才网）导出的 .doc 实际是 HTML/MHTML 封装，优先检测并清洗 HTML 标签
    const buf = fs.readFileSync(filePath);
    const utf8Text = buf.toString('utf8');
    if (/<html|<body|<table|<div/i.test(utf8Text.slice(0, 2000))) {
      const stripped = utf8Text
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<\/(p|div|tr|li|h[1-6]|br)>/gi, '\n')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<td[^>]*>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n\s*\n+/g, '\n')
        .trim();
      return {
        rawText: stripped.slice(0, 15000),
        fileType: 'docx',
        parseMethod: 'html-doc-rule',
        ocrConfidence: null,
      };
    }
    // 传统 .doc 二进制格式做简单可读字符提取兜底，并提示转存 .docx/.pdf
    const decoded = utf8Text.replace(/[^\u4e00-\u9fa5a-zA-Z0-9\s.,:;@\-_/()（）【】+]/g, ' ');
    return {
      rawText: decoded.replace(/\s{3,}/g, '\n').trim().slice(0, 8000),
      fileType: 'docx',
      parseMethod: 'doc-fallback',
      ocrConfidence: 0.3,
      warning: '检测到旧版 .doc 格式，建议另存为 .docx 或 .pdf 以获得更高准确率，请人工复核。',
    };
  }

  if (ext === '.html' || ext === '.htm') {
    const html = fs.readFileSync(filePath, 'utf8');
    const stripped = html
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<\/(p|div|tr|li|h[1-6]|br)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<td[^>]*>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n\s*\n+/g, '\n')
      .trim();
    return {
      rawText: stripped.slice(0, 15000),
      fileType: 'unknown',
      parseMethod: 'html-rule',
      ocrConfidence: null,
    };
  }

  if (isImageFile(fileName)) {
    const ocr = await runLocalOcr(filePath);
    return {
      rawText: ocr.text,
      fileType: 'image',
      parseMethod: 'ocr+rule',
      ocrConfidence: ocr.confidence,
      warning: ocr.warning,
    };
  }

  // 纯文本
  if (ext === '.txt' || ext === '.md') {
    return {
      rawText: fs.readFileSync(filePath, 'utf8'),
      fileType: 'unknown',
      parseMethod: 'rule',
      ocrConfidence: null,
    };
  }

  return {
    rawText: '',
    fileType: 'unknown',
    parseMethod: 'manual',
    ocrConfidence: null,
    warning: `暂不支持的格式 (${ext})，请人工录入。`,
  };
}

/**
 * 使用 pdfjs-dist 在 Node 端按 Y 坐标精准提取 PDF 文本（保留行结构）
 */
async function extractPdfText(filePath: string): Promise<string> {
  const pdfjsLib: any = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = new Uint8Array(fs.readFileSync(filePath));
  const loadingTask = pdfjsLib.getDocument({ data, useSystemFonts: true, disableFontFace: true });
  const pdf = await loadingTask.promise;

  const pageTexts: string[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const items = (content.items || []) as Array<{ str?: string; transform?: number[] }>;

    const lines: string[] = [];
    let currentLine: string[] = [];
    let lastY: number | null = null;

    for (const item of items) {
      const str = (item.str || '').trim();
      if (!str) continue;
      const y = item.transform ? Math.round(item.transform[5]) : 0;
      if (lastY !== null && Math.abs(y - lastY) > 4) {
        if (currentLine.length > 0) lines.push(currentLine.join(' '));
        currentLine = [str];
      } else {
        currentLine.push(str);
      }
      lastY = y;
    }
    if (currentLine.length > 0) lines.push(currentLine.join(' '));
    pageTexts.push(lines.join('\n'));
  }
  return pageTexts.join('\n\n').trim();
}

/**
 * 计算候选人职业稳定性（纯代码精准计算，防止大模型幻觉）
 */
export function calculateStability(workExp: WorkExperience[]): StabilityInfo {
  if (!workExp || workExp.length === 0) {
    return {
      level: '待评估',
      avg_tenure_months: 0,
      job_count: 0,
      short_stints_count: 0,
      total_months: 0,
      note: '暂无结构化工作时间段，需人工复核',
    };
  }

  const now = new Date();
  const durations: number[] = [];
  let shortStints = 0;

  for (const w of workExp) {
    const start = parseYearMonth(w.start_date);
    const end = !w.end_date || /至今|目前|现在|present|now/i.test(w.end_date)
      ? { y: now.getFullYear(), m: now.getMonth() + 1 }
      : parseYearMonth(w.end_date);

    if (start && end) {
      const months = Math.max(1, (end.y - start.y) * 12 + (end.m - start.m) + 1);
      w.duration_months = months;
      durations.push(months);
      if (months < 12) shortStints++;
    }
  }

  if (durations.length === 0) {
    return {
      level: '待评估',
      avg_tenure_months: 0,
      job_count: workExp.length,
      short_stints_count: 0,
      total_months: 0,
      note: '工作起止日期格式不完整，需人工补充',
    };
  }

  const totalMonths = durations.reduce((a, b) => a + b, 0);
  const avgMonths = Math.round((totalMonths / durations.length) * 10) / 10;

  let level: StabilityLevel = '较稳(2~3年/跳)';
  let note = '';

  if (avgMonths >= 36) {
    level = '极稳(≥3年/跳)';
    note = `共 ${durations.length} 段经历，平均在职 ${(avgMonths / 12).toFixed(1)} 年，职业稳定性优秀`;
  } else if (avgMonths >= 24) {
    level = '较稳(2~3年/跳)';
    note = `共 ${durations.length} 段经历，平均在职 ${(avgMonths / 12).toFixed(1)} 年，稳定性良好`;
  } else if (avgMonths >= 14 && shortStints <= 1) {
    level = '偏频繁(1~2年/跳)';
    note = `共 ${durations.length} 段经历，平均在职 ${(avgMonths / 12).toFixed(1)} 年，建议面试核实离职原因`;
  } else {
    level = '高风险(一年一跳)';
    note = `共 ${durations.length} 段经历，平均仅 ${avgMonths} 个月（${shortStints} 段不足1年），跳槽频繁预警`;
  }

  return {
    level,
    avg_tenure_months: avgMonths,
    job_count: durations.length,
    short_stints_count: shortStints,
    total_months: totalMonths,
    note,
  };
}

function parseYearMonth(str?: string): { y: number; m: number } | null {
  if (!str) return null;
  const m = str.match(/(19\d{2}|20\d{2})\s*[.\-/年]?\s*(\d{1,2})?/);
  if (!m) return null;
  const y = Number(m[1]);
  const month = m[2] ? Math.min(12, Math.max(1, Number(m[2]))) : 6;
  return { y, m: month };
}

/**
 * 合并重叠区间精准计算总工作年限（避免多段并行经历重复累加）
 */
export function calculateTotalWorkYears(workExp: WorkExperience[]): number | null {
  const intervals: Array<[number, number]> = [];
  const now = new Date();
  const nowIdx = now.getFullYear() * 12 + now.getMonth();

  for (const w of workExp) {
    const s = parseYearMonth(w.start_date);
    const e = !w.end_date || /至今|目前|现在|present|now/i.test(w.end_date)
      ? { y: now.getFullYear(), m: now.getMonth() + 1 }
      : parseYearMonth(w.end_date);
    if (s && e) {
      const startIdx = s.y * 12 + (s.m - 1);
      const endIdx = Math.min(nowIdx, e.y * 12 + (e.m - 1));
      if (endIdx >= startIdx) intervals.push([startIdx, endIdx]);
    }
  }
  if (intervals.length === 0) return null;

  intervals.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [intervals[0]];
  for (let i = 1; i < intervals.length; i++) {
    const prev = merged[merged.length - 1];
    if (intervals[i][0] <= prev[1] + 1) {
      prev[1] = Math.max(prev[1], intervals[i][1]);
    } else {
      merged.push(intervals[i]);
    }
  }
  const totalMonths = merged.reduce((sum, [s, e]) => sum + (e - s + 1), 0);
  return Math.round((totalMonths / 12) * 10) / 10;
}

/**
 * 自动体检：识别简历中缺失的关键招聘字段，用于驱动【人工复核】队列
 */
export function detectMissingFields(c: Partial<Candidate>): string[] {
  const missing: string[] = [];
  if (!c.name || c.name.length < 2 || /先生|女士|简历/.test(c.name)) missing.push('真实姓名');
  if (!c.phone && !c.wechat) missing.push('联系方式(手机/微信)');
  if (!c.age) missing.push('年龄');
  if (!c.education_level) missing.push('最高学历');
  if (c.is_full_time === null || c.is_full_time === undefined) missing.push('是否统招全日制');
  if (!c.work_years && (!c.work_experience || c.work_experience.length === 0)) missing.push('工作年限/经历');
  if (!c.expected_salary_min && !c.expected_salary_text) missing.push('期望薪资');
  if (!c.target_city && !c.current_city) missing.push('意向城市');
  if (!c.job_status || c.job_status === '未知') missing.push('求职状态');
  return missing;
}

/**
 * 识别来源平台（BOSS直聘 / 猎聘 / PCB人才网）
 */
function detectSourcePlatform(rawText: string, fileName: string): SourcePlatform {
  const combined = `${fileName}\n${rawText}`;
  if (/猎聘|liepin/i.test(combined)) return '猎聘';
  if (/BOSS直聘|zhipin|【.+_.+\s+\d+[-~]\d+[kK万]】/.test(combined)) return 'BOSS直聘';
  if (/PCB人才网|pcbjob|线路板人才/i.test(combined)) return 'PCB人才网';
  if (/前程无忧|51job/i.test(combined)) return '前程无忧';
  if (/智联招聘|zhaopin/i.test(combined)) return '智联招聘';
  return '其他';
}

/**
 * 针对 BOSS直聘 / 猎聘 / PCB人才网 的本地规则解析引擎（零成本、秒级完成）
 */
export function parseResumeByRules(rawText: string, fileName: string): Partial<Candidate> {
  const text = rawText || '';
  const cleanName = path.basename(fileName, path.extname(fileName));
  const sourcePlatform = detectSourcePlatform(text, fileName);

  // 1. 文件名高准确率提取
  // BOSS格式: 【工艺工程师_深圳 15-20K】张三 5年.pdf
  // 猎聘格式: 饶甜甜-34岁-10年经验-成本会计-猎聘简历.pdf
  let name = '';
  let targetPosition = '';
  let targetCity = '';
  let expectedSalaryText = '';
  let age: number | null = null;
  let workYears: number | null = null;

  const bossMatch = cleanName.match(/【([^_】]+)_([^】\s]+)(?:\s+([^】]+))?】\s*([^\s\-_]+)(?:\s+(\d+)年)?/);
  if (bossMatch) {
    targetPosition = bossMatch[1]?.trim() || '';
    targetCity = bossMatch[2]?.trim() || '';
    expectedSalaryText = bossMatch[3]?.trim() || '';
    name = bossMatch[4]?.trim() || '';
    if (bossMatch[5]) workYears = Number(bossMatch[5]);
  }

  const liepinMatch = cleanName.match(/^([^-_+]+)-(\d{2})岁-(\d+)年经验-([^-_+]+)/);
  if (liepinMatch) {
    name = name || liepinMatch[1].trim();
    age = Number(liepinMatch[2]);
    workYears = Number(liepinMatch[3]);
    targetPosition = targetPosition || liepinMatch[4].trim();
  }

  // 普通文件名兜底提取姓名（如 "陈彬伟简历.pdf" / "张伟-品质经理.pdf"）
  if (!name) {
    const basePart = cleanName.split(/[-_+（(【\s]/)[0].replace(/个人简历|求职简历|简历|应聘/g, '').trim();
    if (/^[\u4e00-\u9fa5]{2,4}$/.test(basePart)) {
      name = basePart;
    }
  }

  // 2. 正文提取基础信息
  const phoneMatch = text.match(/(?<!\d)(1[3-9]\d[\s-]?\d{4}[\s-]?\d{4})(?!\d)/);
  const phone = phoneMatch ? phoneMatch[1].replace(/[\s-]/g, '') : '';

  const emailMatch = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  const email = emailMatch ? emailMatch[0] : '';

  const wechatMatch = text.match(/(?:微信|WeChat)[：:\s]*([a-zA-Z0-9_-]{5,24})/i);
  const wechat = wechatMatch ? wechatMatch[1] : '';

  let gender = '';
  if (/(?:性别[：:\s]*男|\b男\b|[|｜/\s]男[|｜/\s])/.test(text)) gender = '男';
  else if (/(?:性别[：:\s]*女|\b女\b|[|｜/\s]女[|｜/\s])/.test(text)) gender = '女';

  if (!age) {
    const ageMatch = text.match(/(\d{2})\s*岁/);
    if (ageMatch) {
      const n = Number(ageMatch[1]);
      if (n >= 18 && n <= 65) age = n;
    } else {
      const birthMatch = text.match(/(19[6-9]\d|200[0-8])\s*[.\-/年]\s*\d{1,2}/);
      if (birthMatch) {
        age = new Date().getFullYear() - Number(birthMatch[1]);
      }
    }
  }

  if (!workYears) {
    const wyMatch = text.match(/(\d{1,2}(?:\.\d)?)\s*年(?:工作)?经验/);
    if (wyMatch) workYears = Number(wyMatch[1]);
  }

  // 籍贯 / 现居地 / 期望城市
  const hometownMatch = text.match(/(?:籍贯|户籍|户口)[：:\s]*([\u4e00-\u9fa5]{2,10})/);
  const hometown = hometownMatch ? hometownMatch[1] : '';

  const cityMatch = text.match(/(?:现居地?|所在地|居住地)[：:\s]*([\u4e00-\u9fa5]{2,8})/);
  const currentCity = cityMatch ? cityMatch[1] : '';

  const targetCityMatch = text.match(/(?:期望城市|期望地点|工作地点)[：:\s]*([\u4e00-\u9fa5]{2,8})/);
  if (targetCityMatch) targetCity = targetCityMatch[1];

  const targetPosMatch = text.match(/(?:期望职位|期望职能|求职意向|应聘岗位)[：:\s]*([^\n|｜]{2,20})/);
  if (targetPosMatch && !targetPosition) targetPosition = targetPosMatch[1].trim();

  // 期望薪资解析 (支持 15-20K, 1.2万-1.5万, 15000-20000)
  const salMatch = text.match(/(?:期望薪资|期望月薪|薪资要求)[：:\s]*([^\n]{2,20})/);
  if (salMatch && !expectedSalaryText) expectedSalaryText = salMatch[1].trim();
  const { min: expectedSalaryMin, max: expectedSalaryMax } = parseSalaryRange(expectedSalaryText || text);

  // 求职状态
  let jobStatus = '未知';
  if (/离职[-—\s]*随时到岗|目前已离职|随时到岗/.test(text)) jobStatus = '离职-随时到岗';
  else if (/在职[-—\s]*(?:考虑机会|急看|月内到岗|看机会)/.test(text)) jobStatus = '在职-急看机会';
  else if (/在职[-—\s]*暂不考虑|观望/.test(text)) jobStatus = '在职-观望';

  // 学历与是否统招
  let educationLevel = '';
  if (/博士/.test(text)) educationLevel = '博士';
  else if (/硕士|研究生/.test(text)) educationLevel = '硕士';
  else if (/本科/.test(text)) educationLevel = '本科';
  else if (/大专|专科/.test(text)) educationLevel = '大专';
  else if (/中专|高中|技校/.test(text)) educationLevel = '中专/高中';

  let isFullTime: boolean | null = null;
  if (/统招|全日制/.test(text)) isFullTime = true;
  else if (/自考|成考|函授|网络教育|非全日制|电大/.test(text)) isFullTime = false;

  const schoolMatch = text.match(/([\u4e00-\u9fa5]{2,16}(?:大学|学院|职业技术学院|专科学校|学校))/);
  const school = schoolMatch ? schoolMatch[1] : '';

  const majorMatch = text.match(/(?:专业[：:\s]*|本科[\s|｜/]+|大专[\s|｜/]+)([\u4e00-\u9fa5]{2,14}(?:工程|技术|自动化|化学|材料|电子|机械|管理|会计|科学|应用|设计))/);
  const major = majorMatch ? majorMatch[1] : '';

  // 管理幅度提取 (如 "管理30人团队" / "带领15人")
  let teamSize: number | null = null;
  const teamMatch = text.match(/(?:带领|管理|下属|团队规模)[^\d\n]{0,6}(\d{1,4})\s*(?:人|名)/);
  if (teamMatch) teamSize = Number(teamMatch[1]);

  // 技能、证书、PCB产品/制程提取
  const lowerText = text.toLowerCase();
  const skills = PCB_MANUFACTURING_SKILLS.filter((s) => lowerText.includes(s.toLowerCase()));
  const certificates = COMMON_CERTIFICATES.filter((c) => {
    const key = c.replace(/内审员|操作证|中级\/高级/g, '');
    return text.includes(c) || (key.length >= 3 && lowerText.includes(key.toLowerCase()));
  });
  const pcbProducts = PCB_PRODUCTS_OPTIONS.filter((p) => {
    const parts = p.split('/');
    return parts.some((part) => lowerText.includes(part.replace(/板$/, '').toLowerCase()) && part.length >= 2);
  });
  const pcbProcesses = PCB_PROCESSES_OPTIONS.filter((p) => {
    const parts = p.split(/[\/()]/).filter((x) => x.length >= 2);
    return parts.some((part) => lowerText.includes(part.toLowerCase()));
  });

  // 3. 工作经历提取（公司后缀扫描 + 就近时间段匹配）
  const workExperience = extractWorkExperiences(text);
  const computedYears = calculateTotalWorkYears(workExperience);
  if (!workYears && computedYears) workYears = computedYears;

  const stabilityInfo = calculateStability(workExperience);

  const educationHistory: EducationHistory[] = school
    ? [{ school, major, degree: educationLevel, is_full_time: isFullTime ?? undefined }]
    : [];

  const candidate: Partial<Candidate> = {
    name: name || cleanName.slice(0, 12),
    gender,
    age,
    phone,
    wechat,
    email,
    hometown,
    current_city: currentCity,
    target_city: targetCity || currentCity,
    accept_relocation_shift: '待确认',
    source_platform: sourcePlatform,
    job_status: jobStatus,
    earliest_start: jobStatus === '离职-随时到岗' ? '随时到岗' : '',
    leave_reason: '',
    current_salary: '',
    expected_salary_min: expectedSalaryMin,
    expected_salary_max: expectedSalaryMax,
    expected_salary_text: expectedSalaryText,
    min_acceptable_salary: '',
    education_level: educationLevel,
    is_full_time: isFullTime,
    school,
    major,
    certificates,
    target_position: targetPosition,
    work_years: workYears,
    team_size: teamSize,
    pcb_products: pcbProducts,
    pcb_processes: pcbProcesses,
    skills,
    work_experience: workExperience,
    education_history: educationHistory,
    stability_info: stabilityInfo,
    raw_text: text,
  };

  candidate.missing_fields = detectMissingFields(candidate);
  candidate.review_status =
    candidate.missing_fields.length === 0 && workExperience.length > 0 ? 'verified' : 'pending_review';
  return candidate;
}

function parseSalaryRange(str: string): { min: number | null; max: number | null } {
  if (!str) return { min: null, max: null };
  // 15-20K / 15k-20k
  const kMatch = str.match(/(\d+(?:\.\d+)?)\s*[-~至]\s*(\d+(?:\.\d+)?)\s*[kK千]/);
  if (kMatch) return { min: Number(kMatch[1]), max: Number(kMatch[2]) };

  // 1.2万-1.8万 / 1-1.5万
  const wMatch = str.match(/(\d+(?:\.\d+)?)\s*万?\s*[-~至]\s*(\d+(?:\.\d+)?)\s*万/);
  if (wMatch) {
    let a = Number(wMatch[1]);
    let b = Number(wMatch[2]);
    // 判断是月薪(万/月)还是年薪(万/年)
    if (/年|年薪/.test(str) || a >= 10) {
      a = Math.round((a * 10) / 12);
      b = Math.round((b * 10) / 12);
    } else {
      a = Math.round(a * 10 * 10) / 10;
      b = Math.round(b * 10 * 10) / 10;
    }
    return { min: a, max: b };
  }

  // 12000-18000
  const numMatch = str.match(/([1-9]\d{3,4})\s*[-~至]\s*([1-9]\d{3,4})/);
  if (numMatch) {
    return {
      min: Math.round((Number(numMatch[1]) / 1000) * 10) / 10,
      max: Math.round((Number(numMatch[2]) / 1000) * 10) / 10,
    };
  }
  return { min: null, max: null };
}

function extractWorkExperiences(text: string): WorkExperience[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const results: WorkExperience[] = [];
  const seenCompanies = new Set<string>();

  const dateRangeRe = /((?:19|20)\d{2}\s*[.\-/年]\s*\d{1,2})\s*(?:[-~至—–]+)\s*((?:19|20)\d{2}\s*[.\-/年]\s*\d{1,2}|至今|目前|现在)/;
  const companyRe = /([\u4e00-\u9fa5A-Za-z0-9（）()]{2,26}(?:股份有限公司|有限责任公司|有限公司|科技公司|电子公司|集团|工厂|电路厂))/;
  const titleRe = /([\u4e00-\u9fa5A-Za-z]{2,14}(?:总监|副总|经理|主管|课长|科长|组长|工程师|专员|技术员|助理|会计|顾问|负责人))/;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const compMatch = line.match(companyRe);
    if (!compMatch) continue;

    let company = compMatch[1].replace(/^[期月年至个内工经司现前目当的与及在今\d.\-/]+/, '').trim();
    if (company.length < 4 || seenCompanies.has(company)) continue;

    // 在当前行及上下 2 行寻找时间段和职位
    const windowLines = [lines[i - 1] || '', line, lines[i + 1] || '', lines[i + 2] || ''];
    const windowText = windowLines.join(' ');
    const dm = windowText.match(dateRangeRe);
    const tm = windowText.replace(company, '').match(titleRe);

    seenCompanies.add(company);
    results.push({
      company,
      title: tm ? tm[1].trim() : '',
      start_date: dm ? dm[1].replace(/[年./]/g, '-').replace(/\s+/g, '') : '',
      end_date: dm ? dm[2].replace(/[年./]/g, '-').replace(/\s+/g, '') : '',
      summary: lines[i + 2] ? lines[i + 2].slice(0, 120) : '',
    });
  }

  return results.slice(0, 8);
}
