import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Briefcase,
  Database,
  FileUser,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Settings,
  Sparkles,
} from 'lucide-react';
import { api } from './api/client';
import { LoginGate } from './components/LoginGate';
import { ToastProvider } from './components/Toast';
import { DashboardPage } from './pages/DashboardPage';
import { CandidatesPage } from './pages/CandidatesPage';
import { TalentPoolPage } from './pages/TalentPoolPage';
import { JobsPage } from './pages/JobsPage';
import { SettingsPage } from './pages/SettingsPage';

type TabKey = 'dashboard' | 'candidates' | 'talent_pool' | 'jobs' | 'settings';

interface PoolHandoffFilters {
  review_status?: string;
  source_platform?: string;
  stability?: string;
  stamp?: number;
}

export default function App() {
  const [authChecking, setAuthChecking] = useState(true);
  const [authEnabled, setAuthEnabled] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [demoMode, setDemoMode] = useState(false);

  const [activeTab, setActiveTab] = useState<TabKey>('dashboard');
  const [collapsed, setCollapsed] = useState(() => (typeof window !== 'undefined' ? window.innerWidth < 768 : false));
  const [pendingReviewCount, setPendingReviewCount] = useState<number>(0);
  const [totalCandidatesCount, setTotalCandidatesCount] = useState<number>(0);
  const [targetJobId, setTargetJobId] = useState<string>('');
  const [poolFilters, setPoolFilters] = useState<PoolHandoffFilters | undefined>(undefined);
  const [refreshTick, setRefreshTick] = useState(0);

  const checkAuth = async () => {
    try {
      const status = await api.getAuthStatus();
      setAuthEnabled(Boolean(status.auth_enabled));
      setAuthenticated(Boolean(status.authenticated));
      setDemoMode(Boolean(status.demo_mode));
    } catch {
      setAuthEnabled(false);
      setAuthenticated(true);
    } finally {
      setAuthChecking(false);
    }
  };

  useEffect(() => {
    checkAuth();
    const onUnauthorized = () => {
      setAuthEnabled(true);
      setAuthenticated(false);
    };
    window.addEventListener('xtools:unauthorized', onUnauthorized);
    return () => window.removeEventListener('xtools:unauthorized', onUnauthorized);
  }, []);

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // ignore logout error
    } finally {
      setAuthenticated(false);
    }
  };

  const loadBadge = async () => {
    if (!authenticated) return;
    try {
      const data = await api.getDashboard();
      setPendingReviewCount(data.kpi?.pendingReviewCount || 0);
      setTotalCandidatesCount(data.kpi?.totalCandidates || 0);
    } catch {
      // ignore initial error
    }
  };

  useEffect(() => {
    if (authenticated) {
      loadBadge();
    }
  }, [activeTab, refreshTick, authenticated]);

  const navGroups: Array<{
    group: string;
    items: Array<{
      key: TabKey;
      label: string;
      icon: React.ReactNode;
      badge?: number;
      badgeTone?: 'amber' | 'slate';
      desc: string;
    }>;
  }> = [
    {
      group: '数据总览',
      items: [
        {
          key: 'dashboard',
          label: '招聘数据看板',
          icon: <BarChart3 className="w-4 h-4 shrink-0" />,
          desc: '联动漏斗与邀约台账',
        },
      ],
    },
    {
      group: '招聘流水线',
      items: [
        {
          key: 'candidates',
          label: '简历解析与复核',
          icon: <FileUser className="w-4 h-4 shrink-0" />,
          badge: pendingReviewCount,
          badgeTone: 'amber',
          desc: 'PDF/Word/图片OCR',
        },
        {
          key: 'talent_pool',
          label: '本地简历库',
          icon: <Database className="w-4 h-4 shrink-0" />,
          badge: totalCandidatesCount,
          badgeTone: 'slate',
          desc: '筛选检索与推送打分',
        },
        {
          key: 'jobs',
          label: '岗位与10维打分',
          icon: <Briefcase className="w-4 h-4 shrink-0" />,
          desc: '一人多岗与红线校验',
        },
      ],
    },
    {
      group: '系统与资产',
      items: [
        {
          key: 'settings',
          label: '模型/对标/同步',
          icon: <Settings className="w-4 h-4 shrink-0" />,
          desc: 'DeepSeek与多设备同步',
        },
      ],
    },
  ];

  if (authChecking) {
    return (
      <div className="min-h-screen bg-[#f6f8fb] flex items-center justify-center text-sm text-slate-400">
        正在校验访问状态...
      </div>
    );
  }

  if (authEnabled && !authenticated) {
    return (
      <LoginGate
        onSuccess={() => {
          setAuthenticated(true);
          setRefreshTick((t) => t + 1);
        }}
      />
    );
  }

  return (
    <ToastProvider>
      <div className="h-screen overflow-hidden flex bg-[#f6f8fb] text-slate-900">
        {/* 清爽浅色可折叠侧边栏（类飞书 / Ashby 风格） */}
        <aside
          className={`${
            collapsed ? 'w-[68px]' : 'w-[236px]'
          } bg-white border-r border-slate-200/90 flex flex-col shrink-0 transition-all duration-200 shadow-[1px_0_4px_rgba(15,23,42,0.03)]`}
        >
          {/* Logo 与折叠按钮 */}
          <div
            className={`border-b border-slate-100 flex ${
              collapsed
                ? 'flex-col items-center gap-2 py-3 px-2'
                : 'px-3.5 py-4 items-center justify-between gap-2'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-blue-600 to-indigo-600 flex items-center justify-center font-bold text-white shadow-sm shrink-0">
                X
              </div>
              {!collapsed && (
                <div className="min-w-0">
                  <div className="font-bold text-sm text-slate-900 truncate">X-TOOLS 工作站</div>
                  <div className="text-[11px] text-slate-400 truncate">PCB / 制造垂直招聘</div>
                </div>
              )}
            </div>
            <button
              onClick={() => setCollapsed((c) => !c)}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition shrink-0"
              title={collapsed ? '展开侧边栏' : '收起侧边栏（扩大视野）'}
            >
              {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
            </button>
          </div>

          {/* 分组导航 */}
          <nav className="flex-1 p-2.5 space-y-4 overflow-y-auto">
            {navGroups.map((g) => (
              <div key={g.group} className="space-y-1">
                {!collapsed && (
                  <div className="px-2.5 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                    {g.group}
                  </div>
                )}
                {g.items.map((item) => {
                  const active = activeTab === item.key;
                  return (
                    <button
                      key={item.key}
                      onClick={() => setActiveTab(item.key)}
                      title={collapsed ? `${item.label} - ${item.desc}` : undefined}
                      className={`w-full flex items-center ${
                        collapsed ? 'justify-center px-2 py-2.5' : 'justify-between px-3 py-2'
                      } rounded-lg text-left transition-all relative ${
                        active
                          ? 'bg-blue-50 text-blue-700 font-semibold ring-1 ring-blue-200/80'
                          : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className={active ? 'text-blue-600' : 'text-slate-400'}>{item.icon}</span>
                        {!collapsed && (
                          <div className="min-w-0">
                            <div className="text-[13px] leading-tight truncate">{item.label}</div>
                            <div className={`text-[11px] mt-0.5 truncate ${active ? 'text-blue-500/80' : 'text-slate-400'}`}>
                              {item.desc}
                            </div>
                          </div>
                        )}
                      </div>
                      {item.badge !== undefined && item.badge > 0 && (
                        <span
                          className={`${
                            collapsed ? 'absolute top-1 right-1 px-1 text-[9px]' : 'px-1.5 py-0.5 text-[11px]'
                          } font-semibold rounded-full tabular-nums ${
                            item.badgeTone === 'amber'
                              ? 'bg-amber-100 text-amber-800'
                              : active
                                ? 'bg-blue-600 text-white'
                                : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>

          {/* 底部状态 */}
          <div className="p-3 border-t border-slate-100 text-xs text-slate-500 space-y-2">
            {!collapsed && (
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500 px-1">
                <Sparkles className={`w-3.5 h-3.5 shrink-0 ${demoMode ? 'text-emerald-600' : 'text-blue-500'}`} />
                <span className="truncate">
                  {demoMode ? '在线演示 · 只读保护' : '纯本地存储 · 离线 OCR'}
                </span>
              </div>
            )}
            <button
              onClick={() => setRefreshTick((t) => t + 1)}
              title="刷新工作站数据"
              className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200/80 text-slate-700 font-medium transition"
            >
              <RefreshCw className="w-3.5 h-3.5 shrink-0" />
              {!collapsed && <span>刷新数据</span>}
            </button>
            {authEnabled && (
              <button
                onClick={handleLogout}
                title="退出登录"
                className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-medium transition"
              >
                <LogOut className="w-3.5 h-3.5 shrink-0" />
                {!collapsed && <span>退出登录</span>}
              </button>
            )}
          </div>
        </aside>

        {/* 主内容区 */}
        <main className="flex-1 min-w-0 overflow-y-auto">
          <div className="max-w-[1480px] mx-auto p-6">
            {activeTab === 'dashboard' && (
              <DashboardPage
                refreshTick={refreshTick}
                onJumpToReview={() => setActiveTab('candidates')}
                onJumpToJob={(jobId) => {
                  setTargetJobId(jobId);
                  setActiveTab('jobs');
                }}
                onJumpToTalentPool={(f) => {
                  setPoolFilters({ ...f, stamp: Date.now() });
                  setActiveTab('talent_pool');
                }}
              />
            )}
            {activeTab === 'candidates' && (
              <CandidatesPage
                refreshTick={refreshTick}
                onDataChanged={() => setRefreshTick((t) => t + 1)}
              />
            )}
            {activeTab === 'talent_pool' && (
              <TalentPoolPage
                refreshTick={refreshTick}
                initialFilters={poolFilters}
                onClearInitialFilters={() => setPoolFilters(undefined)}
                onDataChanged={() => setRefreshTick((t) => t + 1)}
                onJumpToUpload={() => setActiveTab('candidates')}
                onJumpToJob={(jobId) => {
                  setTargetJobId(jobId);
                  setActiveTab('jobs');
                }}
              />
            )}
            {activeTab === 'jobs' && (
              <JobsPage
                refreshTick={refreshTick}
                initialJobId={targetJobId}
                onDataChanged={() => setRefreshTick((t) => t + 1)}
              />
            )}
            {activeTab === 'settings' && (
              <SettingsPage onDataRestored={() => setRefreshTick((t) => t + 1)} />
            )}
          </div>
        </main>
      </div>
    </ToastProvider>
  );
}
