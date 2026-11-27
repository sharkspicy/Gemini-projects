import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import { getDb, UPLOADS_DIR } from './db.js';
import candidatesRouter from './routes/candidates.js';
import jobsRouter from './routes/jobs.js';
import dashboardRouter from './routes/dashboard.js';
import settingsRouter from './routes/settings.js';

const app = express();
const PORT = Number(process.env.PORT) || 3100;

app.use(cors());
app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true }));

// 静态托管上传的原始简历文件（用于左侧分屏人工复核预览 PDF/图片）
app.use('/uploads', express.static(UPLOADS_DIR));

// 健康检查
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

// 业务路由
app.use('/api/candidates', candidatesRouter);
app.use('/api/jobs', jobsRouter);
app.use('/api/dashboard', dashboardRouter);
app.use('/api/settings', settingsRouter);

// 生产环境托管前端静态构建产物
const distDir = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

// 初始化数据库并启动
getDb();
app.listen(PORT, () => {
  console.log(`✅ X-TOOLS 个人招聘工作站后端已启动: http://localhost:${PORT}`);
});
