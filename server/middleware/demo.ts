import type { Request, Response, NextFunction } from 'express';

export function isDemoMode(): boolean {
  const val = (process.env.XTOOLS_DEMO_MODE || '').trim().toLowerCase();
  return val === '1' || val === 'true' || val === 'yes';
}

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// 允许在演示模式下触发的纯计算/无写库预览接口
const DEMO_SAFE_POST_PATTERNS = [
  /^\/jobs\/[^/]+\/recommendation$/,
];

export function blockDemoWrites(req: Request, res: Response, next: NextFunction): void {
  if (!isDemoMode()) {
    next();
    return;
  }

  if (READ_METHODS.has(req.method.toUpperCase())) {
    // 禁止在公开演示模式下导出同步 zip 或暴露本地快照下载
    if (req.path === '/settings/export-sync' || req.path.startsWith('/settings/snapshots')) {
      res.status(403).json({
        error: '公开演示模式已关闭数据导出与快照操作',
        demo_readonly: true,
      });
      return;
    }
    next();
    return;
  }

  if (
    req.method.toUpperCase() === 'POST' &&
    DEMO_SAFE_POST_PATTERNS.some((re) => re.test(req.path))
  ) {
    next();
    return;
  }

  res.status(403).json({
    error: '当前为公开演示模式（只读保护），支持完整浏览、下钻筛选与看板交互，不支持修改或删除数据',
    demo_readonly: true,
  });
}
