export type SourcePlatform = 'BOSS直聘' | '猎聘' | 'PCB人才网' | '内推' | '前程无忧' | '智联招聘' | '其他';

export type ReviewStatus = 'pending_review' | 'verified';

export type StabilityLevel = '极稳(≥3年/跳)' | '较稳(2~3年/跳)' | '偏频繁(1~2年/跳)' | '高风险(一年一跳)' | '待评估';

export type RecruitmentStage =
  | '新入库'
  | '待复核'
  | '初筛通过'
  | '已推业务'
  | '已邀约'
  | '初试'
  | '复试'
  | '终试/谈薪'
  | '已发Offer'
  | '待入职'
  | '已入职'
  | '已过试用期'
  | '初筛淘汰'
  | '业务拒简'
  | '邀约爽约'
  | '面试淘汰'
  | '拒Offer'
  | '人才库储备';

export const MAIN_STAGES: RecruitmentStage[] = [
  '新入库',
  '待复核',
  '初筛通过',
  '已推业务',
  '已邀约',
  '初试',
  '复试',
  '终试/谈薪',
  '已发Offer',
  '待入职',
  '已入职',
  '已过试用期',
];

export const EXIT_STAGES: RecruitmentStage[] = [
  '初筛淘汰',
  '业务拒简',
  '邀约爽约',
  '面试淘汰',
  '拒Offer',
  '人才库储备',
];

export const ALL_STAGES: RecruitmentStage[] = [...MAIN_STAGES, ...EXIT_STAGES];

export const LOSS_REASONS = [
  '技术/工艺不符',
  '管理经验不足',
  '薪资倒挂/超预算',
  '稳定性差/跳槽频繁',
  '年龄/学历红线不符',
  '无必备证书',
  '地点/通勤不接受',
  '不接受倒班/出差',
  '放鸽子/失联',
  '原公司挽留',
  '接了竞对Offer',
  '其他',
];

export const DEFAULT_DEPARTMENTS = [
  'QA部/品质部',
  '工程部',
  '工艺部',
  '研发部',
  '制造部/生产部',
  '设备部',
  '计划/PMC',
  '供应链/采购',
  '财务/成本',
  '销售/市场',
  '综合/其他',
];

export const JOB_CATEGORIES = ['制造', '工程', '工艺', '研发', '品质', '设备', '职能/管理', '其他'] as const;
export const JOB_LEVELS = ['工程师/专员', '高级工程师', '主管/课长', '经理', '总监/副总'] as const;
export const EDUCATION_LEVELS = ['不限', '中专/高中', '大专', '本科', '硕士', '博士'] as const;

export const PCB_PRODUCTS_OPTIONS = [
  '多层板',
  'HDI',
  'FPC柔性板',
  '软硬结合板',
  'IC载板/封装基板',
  '高频高速板',
  '厚铜板',
  '金属基板/铝基板',
  '汽车板',
  '服务器/AI算力板',
  'Mini LED板',
];

export const PCB_PROCESSES_OPTIONS = [
  'CAM',
  'MI工程',
  'DFM',
  '内层/干膜',
  '压合',
  '钻孔/镭射',
  '沉铜/电镀(PTH/VCP)',
  '图形转移/蚀刻',
  '阻焊/文字',
  '表面处理(沉金/OSP/喷锡)',
  '成型/电测',
  'IQC/IPQC/FQC/QA/SQE',
  '设备维护/自动化',
  '成本/IE精益',
];

export const COMMON_CERTIFICATES = [
  '低压电工证',
  '高压电工证',
  'IPC-A-600',
  'IPC-A-610',
  '6Sigma绿带',
  '6Sigma黑带',
  'IATF16949内审员',
  'ISO9001内审员',
  'PMP',
  '注册安全工程师',
  '特种设备操作证',
  '中级/高级工程师职称',
];

export interface WorkExperience {
  company: string;
  title: string;
  start_date: string; // YYYY-MM or YYYY
  end_date: string;   // YYYY-MM or 至今
  duration_months?: number;
  summary?: string;
}

export interface EducationHistory {
  school: string;
  major: string;
  degree: string;
  start_date?: string;
  end_date?: string;
  is_full_time?: boolean;
}

export interface StabilityInfo {
  level: StabilityLevel;
  avg_tenure_months: number;
  job_count: number;
  short_stints_count: number; // < 12 months
  total_months: number;
  note: string;
}

export interface Candidate {
  id: string;
  name: string;
  gender: string;
  age: number | null;
  phone: string;
  wechat: string;
  email: string;
  hometown: string;
  current_city: string;
  target_city: string;
  accept_relocation_shift: string; // e.g. '可接受异地', '不接受倒班', '待确认'

  source_platform: SourcePlatform;
  job_status: string; // '离职-随时到岗' | '在职-急看机会' | '在职-观望' | '未知'
  earliest_start: string;
  leave_reason: string;

  current_salary: string;
  expected_salary_min: number | null; // k/月
  expected_salary_max: number | null; // k/月
  expected_salary_text: string;
  min_acceptable_salary: string;

  education_level: string;
  is_full_time: boolean | null; // true=统招全日制, false=非全日制, null=待核实
  school: string;
  major: string;
  certificates: string[];

  target_position: string;
  work_years: number | null;
  team_size: number | null; // 管理幅度（带团队人数）
  pcb_products: string[];
  pcb_processes: string[];
  skills: string[];

  work_experience: WorkExperience[];
  education_history: EducationHistory[];
  stability_info: StabilityInfo;

  review_status: ReviewStatus;
  verified_fields: string[]; // 人工确认锁定的字段名
  missing_fields: string[];  // 自动体检缺失的关键字段

  is_blacklisted: boolean;
  blacklist_reason: string;

  file_name: string;
  file_path: string;
  file_type: string; // 'pdf' | 'docx' | 'image' | 'manual'
  parse_method: string; // 'rule' | 'ocr+rule' | 'deepseek' | 'manual'
  ocr_confidence: number | null;
  raw_text: string;
  notes: string;
  external_resume_id?: string;
  source_url?: string;
  contact_unlocked?: boolean;
  created_at: string;
  updated_at: string;
}

export type RedlineType =
  | 'full_time_degree'
  | 'required_cert'
  | 'pcb_industry'
  | 'max_age'
  | 'min_years'
  | 'min_team_size'
  | 'no_job_hopping'
  | 'custom_keyword';

export interface RedlineRule {
  id: string;
  type: RedlineType;
  label: string;
  value: string; // e.g. '本科', '低压电工证', '40', '5', '12'
  enabled: boolean;
}

export interface ScoringWeights {
  work_years: number;      // 1. 工作年限
  education: number;       // 2. 学历
  age: number;             // 3. 年龄
  benchmark_company: number; // 4. 是否对标公司
  position_match: number;  // 5. 岗位匹配
  duty_match: number;      // 6. 岗位职责与技能匹配
  stability: number;       // 7. 稳定性
  intention: number;       // 8. 求职意向度
  target_city: number;     // 9. 意向城市
  salary_fit: number;      // 10. 薪资期望范围
}

export const DEFAULT_SCORING_WEIGHTS: ScoringWeights = {
  work_years: 10,
  education: 8,
  age: 6,
  benchmark_company: 12,
  position_match: 14,
  duty_match: 18,
  stability: 12,
  intention: 6,
  target_city: 6,
  salary_fit: 8,
};

export interface Job {
  id: string;
  title: string;
  department: string;
  category: string;
  level: string;
  headcount: number;
  target_city: string;
  salary_min: number | null; // k/月
  salary_max: number | null; // k/月
  min_education: string;
  require_full_time: boolean;
  min_years: number | null;
  max_years: number | null;
  min_age: number | null;
  max_age: number | null;
  required_skills: string[];
  responsibilities: string;
  weights: ScoringWeights;
  redlines: RedlineRule[];
  status: 'open' | 'paused' | 'closed';
  created_at: string;
  updated_at: string;
}

export interface DimensionScore {
  key: keyof ScoringWeights;
  label: string;
  score: number;      // 0-100
  weight: number;     // 权重占比
  weighted: number;   // 加权得分
  reason: string;
}

export interface RedlineAlert {
  rule_id: string;
  label: string;
  passed: boolean;
  reason: string;
}

export interface MatchDetail {
  total_score: number;
  grade: 'S' | 'A' | 'B' | 'C' | 'D';
  dimensions: DimensionScore[];
  redlines: RedlineAlert[];
  redline_failed_count: number;
  highlights: string[];
  risks: string[];
  used_ai: boolean;
  ai_comment?: string;
}

export interface Application {
  id: string;
  candidate_id: string;
  job_id: string;
  stage: RecruitmentStage;
  loss_reason: string;
  match_score: number | null;
  match_detail: MatchDetail | null;
  next_followup_date: string;
  recruiter: string;
  interview_date: string;
  notes: string;
  created_at: string;
  updated_at: string;
  // Joined fields for UI convenience
  candidate_name?: string;
  candidate_phone?: string;
  candidate_review_status?: ReviewStatus;
  candidate_stability?: StabilityLevel;
  job_title?: string;
  job_department?: string;
}

export interface Followup {
  id: string;
  candidate_id: string;
  application_id: string | null;
  action_type: string; // '电话沟通' | '微信联系' | '推荐业务' | '面试反馈' | '谈薪记录' | '状态变更' | '人工复核'
  content: string;
  next_followup_date: string;
  created_at: string;
}

export interface BenchmarkCompany {
  id: string;
  name: string;
  aliases: string[]; // 别名/简称，便于匹配
  tier: 'Tier 1' | 'Tier 2' | 'Tier 3';
  category: string; // PCB龙头 / IC载板 / FPC / 汽车板 / 设备材料
  notes: string;
}

export interface HiringRecord {
  id: string;
  seq_no: string;
  recruiter: string;
  interview_date: string;
  department: string;
  position: string;
  candidate_name: string;
  gender: string;
  age: string;
  hometown: string;
  education: string;
  school: string;
  major: string;
  phone: string;
  email: string;
  result: string; // 初试 / 复试 / 录用 / 入职 / 爽约 / 淘汰
  notes: string;
  source_file: string;
  created_at: string;
}

export interface AppSettings {
  deepseek_api_key: string;
  deepseek_base_url: string;
  deepseek_model: string;
  default_recruiter: string;
  default_city: string;
  custom_departments: string[];
  custom_certificates: string[];
}
