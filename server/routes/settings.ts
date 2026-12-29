import { Router } from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import archiver from 'archiver';
import AdmZip from 'adm-zip';
import { v4 as uuidv4 } from 'uuid';
import {
  closeDb,
  createAutoSnapshot,
  DATA_DIR,
  getDb,
  getOrCreateBridgeToken,
  getSetting,
  listSnapshots,
  restoreSnapshot,
  rotateBridgeToken,
  safeJsonParse,
  setSetting,
  UPLOADS_DIR,
} from '../db.js';
import { COMMON_CERTIFICATES, DEFAULT_DEPARTMENTS } from '../../shared/types.js';
import { getDeepSeekClient } from '../services/deepseek.js';
import { isDemoMode } from '../middleware/demo.js';

const router = Router();
const zipUpload = multer({ dest: path.join(DATA_DIR, 'tmp_restore'), limits: { fileSize: 500 * 1024 * 1024 } });

// 获取系统设置（脱敏展示 API Key 状态）
router.get('/', (_req, res) => {
  try {
    const demo = isDemoMode();
    const apiKey = demo ? '' : getSetting('deepseek_api_key', '');
    res.json({
      deepseek_api_key_set: Boolean(apiKey),
      deepseek_api_key_masked: apiKey ? `${apiKey.slice(0, 5)}****${apiKey.slice(-4)}` : '',
      deepseek_base_url: getSetting('deepseek_base_url', 'https://api.deepseek.com'),
      deepseek_model: getSetting('deepseek_model', 'deepseek-chat'),
      default_recruiter: demo ? '演示招聘顾问' : getSetting('default_recruiter', '我'),
      default_city: getSetting('default_city', '深圳'),
      custom_departments: safeJsonParse<string[]>(getSetting('custom_departments', ''), DEFAULT_DEPARTMENTS),
      custom_certificates: safeJsonParse<string[]>(getSetting('custom_certificates', ''), COMMON_CERTIFICATES),
      bridge_token: demo ? '演示模式已隐藏' : getOrCreateBridgeToken(),
      bridge_auto_archive_downloads: getSetting('bridge_auto_archive_downloads', 'true') === 'true',
      bridge_archive_dir: demo ? '演示模式已隐藏' : getSetting('bridge_archive_dir', 'E:\\Administrator\\Documents'),
      extension_dir: demo
        ? '演示模式已隐藏'
        : process.env.XTOOLS_EXTENSION_DIR
          ? path.resolve(process.env.XTOOLS_EXTENSION_DIR)
          : path.resolve(process.cwd(), 'extension'),
      demo_mode: demo,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 保存系统设置
router.put('/', (req, res) => {
  try {
    const b = req.body || {};
    if (typeof b.deepseek_api_key === 'string' && b.deepseek_api_key.trim() && !b.deepseek_api_key.includes('****')) {
      setSetting('deepseek_api_key', b.deepseek_api_key.trim());
    }
    if (b.clear_api_key) setSetting('deepseek_api_key', '');
    if (typeof b.deepseek_base_url === 'string') setSetting('deepseek_base_url', b.deepseek_base_url.trim());
    if (typeof b.deepseek_model === 'string') setSetting('deepseek_model', b.deepseek_model.trim());
    if (typeof b.default_recruiter === 'string') setSetting('default_recruiter', b.default_recruiter.trim());
    if (typeof b.default_city === 'string') setSetting('default_city', b.default_city.trim());
    if (Array.isArray(b.custom_departments)) setSetting('custom_departments', JSON.stringify(b.custom_departments));
    if (Array.isArray(b.custom_certificates)) setSetting('custom_certificates', JSON.stringify(b.custom_certificates));
    if (typeof b.bridge_auto_archive_downloads === 'boolean') {
      setSetting('bridge_auto_archive_downloads', b.bridge_auto_archive_downloads ? 'true' : 'false');
    }
    if (typeof b.bridge_archive_dir === 'string') {
      setSetting('bridge_archive_dir', b.bridge_archive_dir.trim());
    }
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 测试 DeepSeek 连通性
router.post('/test-deepseek', async (_req, res) => {
  try {
    const ds = getDeepSeekClient();
    if (!ds) return res.status(400).json({ error: '请先填写并保存 DeepSeek API Key' });
    const resp = await ds.client.chat.completions.create({
      model: ds.model,
      max_tokens: 20,
      messages: [{ role: 'user', content: '请回复：OK' }],
    });
    res.json({ success: true, reply: resp.choices[0]?.message?.content || 'OK', model: ds.model });
  } catch (err: any) {
    res.status(500).json({ error: `连接失败：${err.message}` });
  }
});

// 对标公司库 CRUD
router.get('/benchmarks', (_req, res) => {
  try {
    const rows = getDb().prepare('SELECT * FROM benchmark_companies ORDER BY tier ASC, name ASC').all() as any[];
    res.json({
      benchmarks: rows.map((r) => ({
        ...r,
        aliases: safeJsonParse(r.aliases, []),
      })),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/benchmarks', (req, res) => {
  try {
    const { name, aliases, tier, category, notes } = req.body || {};
    if (!name?.trim()) return res.status(400).json({ error: '公司名称不能为空' });
    const id = uuidv4();
    const aliasArr = Array.isArray(aliases)
      ? aliases
      : typeof aliases === 'string'
        ? aliases.split(/[,，、\s]+/).filter(Boolean)
        : [];
    getDb()
      .prepare('INSERT INTO benchmark_companies (id, name, aliases, tier, category, notes) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, name.trim(), JSON.stringify(aliasArr), tier || 'Tier 2', category || 'PCB制造', notes || '');
    res.json({ id });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/benchmarks/:id', (req, res) => {
  try {
    getDb().prepare('DELETE FROM benchmark_companies WHERE id = ?').run(req.params.id);
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 多设备同步：一键导出完整数据包（数据库 + 所有原始简历附件 .zip）
router.get('/sync/export', (_req, res) => {
  try {
    // 确保 WAL 日志刷盘到主 db 文件
    getDb().exec('PRAGMA wal_checkpoint(TRUNCATE);');

    const dateStr = new Date().toISOString().slice(0, 10);
    const filename = encodeURIComponent(`X-TOOLS-多设备同步包-${dateStr}.zip`);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${filename}`);

    const archive = archiver('zip', { zlib: { level: 6 } });
    archive.on('error', (err) => {
      if (!res.headersSent) res.status(500).json({ error: err.message });
    });
    archive.pipe(res);

    const dbFile = path.join(DATA_DIR, 'workstation.db');
    if (fs.existsSync(dbFile)) {
      archive.file(dbFile, { name: 'workstation.db' });
    }
    if (fs.existsSync(UPLOADS_DIR)) {
      archive.directory(UPLOADS_DIR, 'uploads');
    }
    archive.finalize();
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 多设备同步：一键导入恢复数据包（.zip）
router.post('/sync/restore', zipUpload.single('file'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: '请上传 X-TOOLS 同步备份包 (.zip)' });

    const zip = new AdmZip(req.file.path);
    const entries = zip.getEntries();
    const hasDb = entries.some((e) => e.entryName === 'workstation.db');
    if (!hasDb) {
      fs.unlinkSync(req.file.path);
      return res.status(400).json({ error: '无效的同步包：缺少 workstation.db' });
    }

    // 恢复前自动创建一份本地安全快照（后悔药）
    createAutoSnapshot('恢复同步包前自动备份');

    // 先安全关闭当前数据库连接
    closeDb();

    // 清理旧 WAL/SHM 文件
    for (const suffix of ['-wal', '-shm']) {
      const f = path.join(DATA_DIR, `workstation.db${suffix}`);
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }

    // 解压覆盖 data 目录（仅允许 workstation.db 和 uploads/ 内文件，防路径穿越）
    for (const entry of entries) {
      if (entry.isDirectory) continue;
      const norm = path.normalize(entry.entryName).replace(/^(\.\.(\/|\\|$))+/, '');
      if (norm === 'workstation.db' || norm.startsWith(`uploads${path.sep}`) || norm.startsWith('uploads/')) {
        const destPath = path.join(DATA_DIR, norm);
        fs.mkdirSync(path.dirname(destPath), { recursive: true });
        fs.writeFileSync(destPath, entry.getData());
      }
    }

    fs.unlinkSync(req.file.path);

    // 重新打开数据库校验
    getDb();
    res.json({ success: true, message: '多设备同步包恢复成功！所有候选人、岗位、统计数据及原始简历已同步（恢复前旧库已自动存入快照）。' });
  } catch (err: any) {
    res.status(500).json({ error: `恢复失败：${err.message}` });
  }
});

// 本地自动快照列表 / 手动创建快照 / 一键回滚
router.get('/snapshots', (_req, res) => {
  try {
    res.json({ snapshots: listSnapshots() });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/snapshots', (req, res) => {
  try {
    const reason = req.body?.reason || '手动备份';
    const snap = createAutoSnapshot(reason);
    res.json({ snapshot: snap, snapshots: listSnapshots() });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/snapshots/restore', (req, res) => {
  try {
    const fileName = req.body?.file_name;
    if (!fileName) return res.status(400).json({ error: '请指定要恢复的快照文件' });
    restoreSnapshot(fileName);
    res.json({ success: true, message: `已成功回滚至快照「${fileName}」！` });
  } catch (err: any) {
    res.status(500).json({ error: `快照回滚失败：${err.message}` });
  }
});

// 重置浏览器扩展 Bridge Token（立即作废旧密钥）
router.post('/bridge-token/rotate', (_req, res) => {
  try {
    const token = rotateBridgeToken();
    res.json({ bridge_token: token });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
