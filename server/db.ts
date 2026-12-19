import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { v4 as uuidv4 } from 'uuid';
import {
  DEFAULT_DEPARTMENTS,
  DEFAULT_SCORING_WEIGHTS,
  COMMON_CERTIFICATES,
} from '../shared/types.js';

export const DATA_DIR = process.env.XTOOLS_DATA_DIR
  ? path.resolve(process.env.XTOOLS_DATA_DIR)
  : path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
export const BACKUPS_DIR = path.join(DATA_DIR, 'backups');
export const DB_PATH = path.join(DATA_DIR, 'workstation.db');

fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(BACKUPS_DIR, { recursive: true });

let dbInstance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (!dbInstance) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    dbInstance = new DatabaseSync(DB_PATH);
    dbInstance.exec('PRAGMA journal_mode = WAL;');
    dbInstance.exec('PRAGMA foreign_keys = ON;');
    initSchema(dbInstance);
  }
  return dbInstance;
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS candidates (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL DEFAULT '',
      gender TEXT DEFAULT '',
      age INTEGER,
      phone TEXT DEFAULT '',
      wechat TEXT DEFAULT '',
      email TEXT DEFAULT '',
      hometown TEXT DEFAULT '',
      current_city TEXT DEFAULT '',
      target_city TEXT DEFAULT '',
      accept_relocation_shift TEXT DEFAULT '待确认',

      source_platform TEXT DEFAULT '其他',
      job_status TEXT DEFAULT '未知',
      earliest_start TEXT DEFAULT '',
      leave_reason TEXT DEFAULT '',

      current_salary TEXT DEFAULT '',
      expected_salary_min REAL,
      expected_salary_max REAL,
      expected_salary_text TEXT DEFAULT '',
      min_acceptable_salary TEXT DEFAULT '',

      education_level TEXT DEFAULT '',
      is_full_time INTEGER,
      school TEXT DEFAULT '',
      major TEXT DEFAULT '',
      certificates TEXT DEFAULT '[]',

      target_position TEXT DEFAULT '',
      work_years REAL,
      team_size INTEGER,
      pcb_products TEXT DEFAULT '[]',
      pcb_processes TEXT DEFAULT '[]',
      skills TEXT DEFAULT '[]',

      work_experience TEXT DEFAULT '[]',
      education_history TEXT DEFAULT '[]',
      stability_info TEXT DEFAULT '{}',

      review_status TEXT DEFAULT 'pending_review',
      verified_fields TEXT DEFAULT '[]',
      missing_fields TEXT DEFAULT '[]',

      is_blacklisted INTEGER DEFAULT 0,
      blacklist_reason TEXT DEFAULT '',

      file_name TEXT DEFAULT '',
      file_path TEXT DEFAULT '',
      file_type TEXT DEFAULT 'manual',
      parse_method TEXT DEFAULT 'rule',
      ocr_confidence REAL,
      raw_text TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      department TEXT DEFAULT '工程部',
      category TEXT DEFAULT '工程',
      level TEXT DEFAULT '工程师/专员',
      headcount INTEGER DEFAULT 1,
      target_city TEXT DEFAULT '深圳',
      salary_min REAL,
      salary_max REAL,
      min_education TEXT DEFAULT '大专',
      require_full_time INTEGER DEFAULT 0,
      min_years REAL,
      max_years REAL,
      min_age INTEGER,
      max_age INTEGER,
      required_skills TEXT DEFAULT '[]',
      responsibilities TEXT DEFAULT '',
      weights TEXT NOT NULL,
      redlines TEXT DEFAULT '[]',
      status TEXT DEFAULT 'open',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS applications (
      id TEXT PRIMARY KEY,
      candidate_id TEXT NOT NULL,
      job_id TEXT NOT NULL,
      stage TEXT DEFAULT '新入库',
      loss_reason TEXT DEFAULT '',
      match_score REAL,
      match_detail TEXT,
      next_followup_date TEXT DEFAULT '',
      recruiter TEXT DEFAULT '',
      interview_date TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(candidate_id, job_id),
      FOREIGN KEY (candidate_id) REFERENCES candidates(id) ON DELETE CASCADE,
      FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS followups (
      id TEXT PRIMARY KEY,
      candidate_id TEXT NOT NULL,
      application_id TEXT,
      action_type TEXT DEFAULT '电话沟通',
      content TEXT NOT NULL,
      next_followup_date TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      FOREIGN KEY (candidate_id) REFERENCES candidates(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS benchmark_companies (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      aliases TEXT DEFAULT '[]',
      tier TEXT DEFAULT 'Tier 1',
      category TEXT DEFAULT 'PCB龙头',
      notes TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS hiring_records (
      id TEXT PRIMARY KEY,
      seq_no TEXT DEFAULT '',
      recruiter TEXT DEFAULT '',
      interview_date TEXT DEFAULT '',
      department TEXT DEFAULT '',
      position TEXT DEFAULT '',
      candidate_name TEXT DEFAULT '',
      gender TEXT DEFAULT '',
      age TEXT DEFAULT '',
      hometown TEXT DEFAULT '',
      education TEXT DEFAULT '',
      school TEXT DEFAULT '',
      major TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      email TEXT DEFAULT '',
      result TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      source_file TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_candidates_phone ON candidates(phone);
    CREATE INDEX IF NOT EXISTS idx_candidates_name ON candidates(name);
    CREATE INDEX IF NOT EXISTS idx_candidates_review ON candidates(review_status);
    CREATE INDEX IF NOT EXISTS idx_candidates_updated ON candidates(updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_apps_job ON applications(job_id);
    CREATE INDEX IF NOT EXISTS idx_apps_cand ON applications(candidate_id);
    CREATE INDEX IF NOT EXISTS idx_apps_stage ON applications(stage);
    CREATE INDEX IF NOT EXISTS idx_hr_phone ON hiring_records(phone);
    CREATE INDEX IF NOT EXISTS idx_hr_name ON hiring_records(candidate_name);
    CREATE INDEX IF NOT EXISTS idx_hr_dept ON hiring_records(department);
  `);

  // 轻量平滑迁移：为 hiring_records 增加 application_id 与 candidate_id 用于双表联动同步
  const hrCols = (db.prepare('PRAGMA table_info(hiring_records)').all() as Array<{ name: string }>).map((c) => c.name);
  if (!hrCols.includes('application_id')) {
    db.exec("ALTER TABLE hiring_records ADD COLUMN application_id TEXT DEFAULT '';");
  }
  if (!hrCols.includes('candidate_id')) {
    db.exec("ALTER TABLE hiring_records ADD COLUMN candidate_id TEXT DEFAULT '';");
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_hr_app_id ON hiring_records(application_id);');

  // 轻量平滑迁移：为 candidates 增加浏览器扩展联动字段（外部简历ID、来源URL、联系方式解锁状态、文件哈希）
  const candCols = (db.prepare('PRAGMA table_info(candidates)').all() as Array<{ name: string }>).map((c) => c.name);
  if (!candCols.includes('external_resume_id')) {
    db.exec("ALTER TABLE candidates ADD COLUMN external_resume_id TEXT DEFAULT '';");
  }
  if (!candCols.includes('source_url')) {
    db.exec("ALTER TABLE candidates ADD COLUMN source_url TEXT DEFAULT '';");
  }
  if (!candCols.includes('contact_unlocked')) {
    db.exec('ALTER TABLE candidates ADD COLUMN contact_unlocked INTEGER DEFAULT 0;');
  }
  if (!candCols.includes('file_hash')) {
    db.exec("ALTER TABLE candidates ADD COLUMN file_hash TEXT DEFAULT '';");
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_candidates_ext_id ON candidates(external_resume_id);');

  seedDefaults(db);
}

function seedDefaults(db: DatabaseSync): void {
  // 1. Seed default PCB/Electronics benchmark companies if empty
  const benchCount = (db.prepare('SELECT COUNT(*) as c FROM benchmark_companies').get() as { c: number }).c;
  if (benchCount === 0) {
    const companies = [
      { name: '深南电路股份有限公司', aliases: ['深南电路', 'SCC'], tier: 'Tier 1', category: 'PCB/IC载板龙头', notes: '国企背景，通信/服务器/封装基板标杆' },
      { name: '鹏鼎控股', aliases: ['鹏鼎', '臻鼎', '庆鼎', '宏启胜', '礼鼎'], tier: 'Tier 1', category: 'FPC/SLP全球第一', notes: '苹果链龙头，自动化与品质体系强' },
      { name: '东山精密', aliases: ['MFLEX', '维信电子', 'Multek', '超毅'], tier: 'Tier 1', category: 'FPC/硬板龙头', notes: '消费电子+新能源车板' },
      { name: '沪电股份', aliases: ['沪士电子', '黄石沪士'], tier: 'Tier 1', category: '数通/汽车板龙头', notes: '高端高速板与汽车板标杆' },
      { name: '胜宏科技', aliases: ['胜宏'], tier: 'Tier 1', category: '显卡/AI算力/HDI', notes: '惠州大厂，高多层与HDI扩张快' },
      { name: '景旺电子', aliases: ['景旺'], tier: 'Tier 1', category: '综合PCB龙头', notes: '硬板+软板+金属基全品类，管理规范' },
      { name: '兴森科技', aliases: ['兴森快捷', '广州兴森', '珠海兴科'], tier: 'Tier 1', category: '样板/IC载板', notes: 'IC载板与高阶快板' },
      { name: '生益电子', aliases: ['生益科技', '东城生益'], tier: 'Tier 1', category: '高端数通板', notes: '覆铜板+高端多层板' },
      { name: '健鼎科技', aliases: ['健鼎', '无锡健鼎', '仙桃健鼎'], tier: 'Tier 1', category: '台资PCB大厂', notes: '成本管控与精益生产标杆' },
      { name: '欣兴电子', aliases: ['欣兴', '昆山鼎鑫', '黄石欣益兴'], tier: 'Tier 1', category: '台资HDI/载板龙头', notes: '载板与高阶HDI' },
      { name: '崇达技术', aliases: ['崇达', '江门崇达', '珠海崇达', '大连崇达'], tier: 'Tier 2', category: '多品种小批量', notes: '工业/通信/汽车板' },
      { name: '奥士康', aliases: ['奥士康科技', '喜珍电路'], tier: 'Tier 2', category: '汽车/数据中心板', notes: '湖南益阳/广东肇庆基地' },
      { name: '世运电路', aliases: ['世运'], tier: 'Tier 2', category: '汽车板', notes: '特斯拉等新能源车产业链' },
      { name: '依顿电子', aliases: ['依顿'], tier: 'Tier 2', category: '汽车/通信板', notes: '中山大厂' },
      { name: '方正PCB', aliases: ['珠海方正', '方正科技'], tier: 'Tier 2', category: '快板/HDI/高层板', notes: '珠海基地，通信与HDI' },
      { name: '博敏电子', aliases: ['博敏'], tier: 'Tier 2', category: 'HDI/特色工艺', notes: '梅州/深圳/江苏基地' },
      { name: '中京电子', aliases: ['中京', '元盛电子'], tier: 'Tier 2', category: 'HDI/FPC', notes: '惠州/珠海基地' },
      { name: '珠海杰赛科技', aliases: ['杰赛科技', '中电科普天'], tier: 'Tier 2', category: '军工/通信PCB', notes: '国企背景，高可靠/军工板' },
      { name: 'TTM Technologies', aliases: ['美维', '广州添利', '上海美维', '东莞美维'], tier: 'Tier 1', category: '外资高端PCB', notes: '外资体系，航空/医疗/高阶HDI' },
      { name: '建滔积层板', aliases: ['建滔', '依利安达'], tier: 'Tier 2', category: '覆铜板/PCB', notes: '垂直一体化大厂' },
    ];
    const stmt = db.prepare(
      'INSERT OR IGNORE INTO benchmark_companies (id, name, aliases, tier, category, notes) VALUES (?, ?, ?, ?, ?, ?)'
    );
    for (const c of companies) {
      stmt.run(uuidv4(), c.name, JSON.stringify(c.aliases), c.tier, c.category, c.notes);
    }
  }

  // 2. Seed sample jobs (3 typical PCB/Manufacturing roles with different redlines!)
  const jobCount = (db.prepare('SELECT COUNT(*) as c FROM jobs').get() as { c: number }).c;
  if (jobCount === 0) {
    const now = new Date().toISOString();
    const sampleJobs = [
      {
        id: uuidv4(),
        title: 'PCB工艺工程师（压合/电镀方向）',
        department: '工艺部',
        category: '工艺',
        level: '工程师/专员',
        headcount: 2,
        target_city: '深圳',
        salary_min: 12,
        salary_max: 20,
        min_education: '大专',
        require_full_time: 0,
        min_years: 3,
        max_years: 10,
        min_age: 24,
        max_age: 40,
        required_skills: ['PCB', '压合', '电镀', 'DOE', '8D', 'SPC', 'IPC-A-600'],
        responsibilities: '负责高多层/HDI板压合或沉铜电镀制程工艺开发、良率提升、异常分析(8D/FMEA)及作业指导书编写。',
        weights: DEFAULT_SCORING_WEIGHTS,
        redlines: [
          { id: 'r1', type: 'pcb_industry', label: '必须具备PCB/电子制造行业经验', value: 'true', enabled: true },
          { id: 'r2', type: 'no_job_hopping', label: '禁止频繁跳槽（平均在职≥18个月）', value: '18', enabled: true },
        ],
      },
      {
        id: uuidv4(),
        title: '高速板研发工程师',
        department: '研发部',
        category: '研发',
        level: '高级工程师',
        headcount: 1,
        target_city: '深圳',
        salary_min: 18,
        salary_max: 30,
        min_education: '本科',
        require_full_time: 1,
        min_years: 3,
        max_years: 12,
        min_age: 25,
        max_age: 40,
        required_skills: ['高速板', '信号完整性', 'SI', '高频材料', 'HDI', 'DFM', '阻抗控制'],
        responsibilities: '负责AI服务器/通信高速PCB新材料评估、阻抗与损耗仿真、新产品导入(NPI)及客户端技术对接。',
        weights: { ...DEFAULT_SCORING_WEIGHTS, education: 12, duty_match: 22, age: 4, target_city: 4 },
        redlines: [
          { id: 'r1', type: 'full_time_degree', label: '必须全日制本科及以上学历', value: '本科', enabled: true },
          { id: 'r2', type: 'pcb_industry', label: '必须具备PCB/电子制造行业经验', value: 'true', enabled: true },
        ],
      },
      {
        id: uuidv4(),
        title: '设备维护主管 / 经理',
        department: '设备部',
        category: '设备',
        level: '经理',
        headcount: 1,
        target_city: '深圳',
        salary_min: 16,
        salary_max: 26,
        min_education: '大专',
        require_full_time: 0,
        min_years: 5,
        max_years: 18,
        min_age: 28,
        max_age: 45,
        required_skills: ['PCB设备', 'PLC', 'VCP电镀线', '钻机', 'TPM', '预防性维护', '团队管理'],
        responsibilities: '统筹PCB厂区核心设备（钻机、电镀线、压机、曝光机）预防性维护体系建设、备件管理、自动化改造及团队管理。',
        weights: { ...DEFAULT_SCORING_WEIGHTS, work_years: 14, stability: 14, education: 4, duty_match: 16 },
        redlines: [
          { id: 'r1', type: 'required_cert', label: '必须持有低压电工证', value: '低压电工证', enabled: true },
          { id: 'r2', type: 'min_team_size', label: '经理/主管岗需带队≥5人', value: '5', enabled: true },
        ],
      },
    ];

    const stmt = db.prepare(`
      INSERT INTO jobs (
        id, title, department, category, level, headcount, target_city,
        salary_min, salary_max, min_education, require_full_time,
        min_years, max_years, min_age, max_age, required_skills,
        responsibilities, weights, redlines, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)
    `);
    for (const j of sampleJobs) {
      stmt.run(
        j.id, j.title, j.department, j.category, j.level, j.headcount, j.target_city,
        j.salary_min, j.salary_max, j.min_education, j.require_full_time,
        j.min_years, j.max_years, j.min_age, j.max_age, JSON.stringify(j.required_skills),
        j.responsibilities, JSON.stringify(j.weights), JSON.stringify(j.redlines), now, now
      );
    }
  }

  // 3. Seed default settings
  const defaultSettings: Record<string, string> = {
    deepseek_api_key: '',
    deepseek_base_url: 'https://api.deepseek.com',
    deepseek_model: 'deepseek-chat',
    default_recruiter: '我',
    default_city: '深圳',
    custom_departments: JSON.stringify(DEFAULT_DEPARTMENTS),
    custom_certificates: JSON.stringify(COMMON_CERTIFICATES),
  };
  const sStmt = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(defaultSettings)) {
    sStmt.run(k, v);
  }
}

export function getSetting(key: string, fallback = ''): string {
  const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? row.value : fallback;
}

export function setSetting(key: string, value: string): void {
  getDb()
    .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, value);
}

export function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export interface SnapshotInfo {
  file_name: string;
  size_kb: number;
  created_at: string;
  reason: string;
}

/**
 * 自动滚动快照备份（最多保留最近 maxKeep 份，覆盖导入/恢复前自动触发）
 */
export function createAutoSnapshot(reason = 'manual', maxKeep = 8): SnapshotInfo | null {
  try {
    fs.mkdirSync(BACKUPS_DIR, { recursive: true });
    if (dbInstance) {
      dbInstance.exec('PRAGMA wal_checkpoint(PASSIVE);');
    }
    if (!fs.existsSync(DB_PATH)) return null;

    const safeReason = reason.replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]/g, '_').slice(0, 24);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const fileName = `snap_${stamp}__${safeReason}.db`;
    const dest = path.join(BACKUPS_DIR, fileName);
    fs.copyFileSync(DB_PATH, dest);

    // 清理超出数量的旧快照
    const files = fs
      .readdirSync(BACKUPS_DIR)
      .filter((f) => f.startsWith('snap_') && f.endsWith('.db'))
      .map((f) => {
        const st = fs.statSync(path.join(BACKUPS_DIR, f));
        return { f, mtime: st.mtimeMs, size: st.size };
      })
      .sort((a, b) => b.mtime - a.mtime);

    for (const old of files.slice(maxKeep)) {
      try {
        fs.unlinkSync(path.join(BACKUPS_DIR, old.f));
      } catch {
        // ignore
      }
    }

    const stat = fs.statSync(dest);
    return {
      file_name: fileName,
      size_kb: Math.max(1, Math.round(stat.size / 1024)),
      created_at: new Date(stat.mtimeMs).toISOString(),
      reason: safeReason,
    };
  } catch {
    return null;
  }
}

export function listSnapshots(): SnapshotInfo[] {
  fs.mkdirSync(BACKUPS_DIR, { recursive: true });
  return fs
    .readdirSync(BACKUPS_DIR)
    .filter((f) => f.startsWith('snap_') && f.endsWith('.db'))
    .map((f) => {
      const full = path.join(BACKUPS_DIR, f);
      const st = fs.statSync(full);
      const parts = f.replace(/\.db$/, '').split('__');
      return {
        file_name: f,
        size_kb: Math.max(1, Math.round(st.size / 1024)),
        created_at: new Date(st.mtimeMs).toISOString(),
        reason: parts[1] || 'backup',
      };
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export function restoreSnapshot(fileName: string): void {
  const clean = path.basename(fileName);
  const src = path.join(BACKUPS_DIR, clean);
  if (!fs.existsSync(src)) {
    throw new Error('快照文件不存在');
  }
  closeDb();
  for (const suffix of ['-wal', '-shm']) {
    const f = `${DB_PATH}${suffix}`;
    if (fs.existsSync(f)) fs.unlinkSync(f);
  }
  fs.copyFileSync(src, DB_PATH);
  getDb();
}

/**
 * 获取或自动生成本地浏览器扩展 Bridge Token（32位随机十六进制，仅保存在本机 SQLite）
 */
export function getOrCreateBridgeToken(): string {
  const existing = getSetting('bridge_token', '');
  if (existing && existing.length >= 16) return existing;
  const token = crypto.randomBytes(16).toString('hex');
  setSetting('bridge_token', token);
  return token;
}

export function rotateBridgeToken(): string {
  const token = crypto.randomBytes(16).toString('hex');
  setSetting('bridge_token', token);
  return token;
}

