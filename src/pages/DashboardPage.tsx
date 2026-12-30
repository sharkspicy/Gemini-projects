import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowDownRight,
  ArrowUp,
  ArrowUpRight,
  BellRing,
  Briefcase,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  Filter,
  Flame,
  GripVertical,
  LayoutDashboard,
  ListFilter,
  Plus,
  RotateCcw,
  Trash2,
  TrendingUp,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { EChartBox } from '../components/EChartBox';
import { DrilldownDrawer } from '../components/DrilldownDrawer';
import { ReviewDrawer } from '../components/ReviewDrawer';
import { ReportModal } from '../components/ReportModal';
import { useToast } from '../components/Toast';

export interface DashboardFilters {
  scope: 'all' | 'ats' | 'excel';
  date_range: 'all' | '7d' | '30d' | '90d' | 'year';
  department: string;
  source: string;
  stability: string;
  stage: string;
  month: string;
  review_status: string;
  benchmark_only: string;
}

const EMPTY_FILTERS: DashboardFilters = {
  scope: 'all',
  date_range: 'all',
  department: '',
  source: '',
  stability: '',
  stage: '',
  month: '',
  review_status: '',
  benchmark_only: '',
};

type WidgetId =
  | 'action_strip'
  | 'kpi_cards'
  | 'funnel'
  | 'dept_stats'
  | 'job_health'
  | 'roi_salary'
  | 'source_stability'
  | 'loss_reasons'
  | 'talent_profile'
  | 'reminders'
  | 'hiring_table';

type WidgetSpan = 4 | 5 | 6 | 7 | 8 | 12;
type WidgetHeight = 'compact' | 'normal' | 'tall';

interface WidgetConfig {
  id: WidgetId;
  title: string;
  span: WidgetSpan;
  height: WidgetHeight;
  visible: boolean;
}

const DEFAULT_LAYOUT: WidgetConfig[] = [
  { id: 'action_strip', title: '今日行动指挥条', span: 12, height: 'normal', visible: true },
  { id: 'kpi_cards', title: '核心 KPI 指标卡', span: 12, height: 'normal', visible: true },
  { id: 'funnel', title: '全流程招聘转化漏斗', span: 5, height: 'normal', visible: true },
  { id: 'dept_stats', title: '各部门面试与录用统计', span: 7, height: 'normal', visible: true },
  { id: 'job_health', title: '在招岗位 HC 健康度', span: 5, height: 'normal', visible: true },
  { id: 'roi_salary', title: '渠道 ROI & 市场薪资水位', span: 7, height: 'normal', visible: true },
  { id: 'source_stability', title: '来源渠道 / 稳定性分布', span: 4, height: 'normal', visible: true },
  { id: 'loss_reasons', title: '流失 / 淘汰原因分析', span: 4, height: 'normal', visible: true },
  { id: 'talent_profile', title: '人才画像多维分析', span: 4, height: 'normal', visible: true },
  { id: 'reminders', title: '近期候选人跟进日程', span: 12, height: 'normal', visible: true },
  { id: 'hiring_table', title: '《招聘面试邀约统计表》联动台账', span: 12, height: 'normal', visible: true },
];

const SPAN_CLASS_MAP: Record<WidgetSpan, string> = {
  4: 'lg:col-span-4',
  5: 'lg:col-span-5',
  6: 'lg:col-span-6',
  7: 'lg:col-span-7',
  8: 'lg:col-span-8',
  12: 'lg:col-span-12',
};

const CHART_HEIGHT_MAP: Record<WidgetHeight, number> = {
  compact: 195,
  normal: 250,
  tall: 340,
};

const LAYOUT_STORAGE_KEY = 'xtools_dashboard_layout_v1';

function loadSavedLayout(): WidgetConfig[] {
  try {
    const raw = localStorage.getItem(LAYOUT_STORAGE_KEY);
    if (!raw) return DEFAULT_LAYOUT;
    const saved = JSON.parse(raw) as WidgetConfig[];
    if (!Array.isArray(saved) || saved.length === 0) return DEFAULT_LAYOUT;
    const validIds = new Set(DEFAULT_LAYOUT.map((w) => w.id));
    const merged = saved.filter((w) => validIds.has(w.id));
    // 自动补齐未来新增的默认卡片
    for (const def of DEFAULT_LAYOUT) {
      if (!merged.some((m) => m.id === def.id)) merged.push(def);
    }
    return merged;
  } catch {
    return DEFAULT_LAYOUT;
  }
}

interface Props {
  refreshTick: number;
  onJumpToReview: () => void;
  onJumpToJob: (jobId: string) => void;
  onJumpToTalentPool: (filters: { review_status?: string; source_platform?: string; stability?: string }) => void;
}

export const DashboardPage: React.FC<Props> = ({
  refreshTick,
  onJumpToReview,
  onJumpToJob,
  onJumpToTalentPool,
}) => {
  const { showToast } = useToast();
  const [filters, setFilters] = useState<DashboardFilters>(EMPTY_FILTERS);
  const [summary, setSummary] = useState<any>(null);
  const [jobs, setJobs] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);

  // 自定义看板布局状态（位置 / 宽窄 / 高度 / 显隐，自动持久化）
  const [layout, setLayout] = useState<WidgetConfig[]>(loadSavedLayout);
  const [editMode, setEditMode] = useState(false);
  const [dragWidgetId, setDragWidgetId] = useState<WidgetId | null>(null);
  const [overWidgetId, setOverWidgetId] = useState<WidgetId | null>(null);

  const [diagTab, setDiagTab] = useState<'roi' | 'salary'>('roi');
  const [distTab, setDistTab] = useState<'source' | 'stability'>('source');
  const [profileTab, setProfileTab] = useState<'education' | 'ageGroups' | 'cities' | 'hometowns' | 'trend'>('education');
  const [actionPopover, setActionPopover] = useState<'today' | 'stalled' | 'urgent' | null>(null);

  const [tableSearch, setTableSearch] = useState('');
  const [importMode, setImportMode] = useState<'append' | 'replace'>('append');
  const [importing, setImporting] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);
  const [drilldownTitle, setDrilldownTitle] = useState<string | null>(null);
  const [reviewCandidateId, setReviewCandidateId] = useState<string | null>(null);

  const [newRec, setNewRec] = useState({
    recruiter: '',
    interview_date: new Date().toISOString().slice(0, 10),
    department: '工程部',
    position: '',
    candidate_name: '',
    gender: '男',
    age: '',
    hometown: '',
    education: '本科',
    school: '',
    major: '',
    phone: '',
    result: '初试',
    notes: '',
  });
  const fileRef = useRef<HTMLInputElement>(null);

  const updateLayout = (next: WidgetConfig[]) => {
    setLayout(next);
    try {
      localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  };

  const toggleWidgetVisible = (id: WidgetId) => {
    updateLayout(layout.map((w) => (w.id === id ? { ...w, visible: !w.visible } : w)));
  };

  const changeWidgetSpan = (id: WidgetId, span: WidgetSpan) => {
    updateLayout(layout.map((w) => (w.id === id ? { ...w, span } : w)));
  };

  const changeWidgetHeight = (id: WidgetId, height: WidgetHeight) => {
    updateLayout(layout.map((w) => (w.id === id ? { ...w, height } : w)));
  };

  const moveWidgetByDelta = (id: WidgetId, delta: -1 | 1) => {
    const idx = layout.findIndex((w) => w.id === id);
    if (idx < 0) return;
    const targetIdx = idx + delta;
    if (targetIdx < 0 || targetIdx >= layout.length) return;
    const next = [...layout];
    const [moved] = next.splice(idx, 1);
    next.splice(targetIdx, 0, moved);
    updateLayout(next);
  };

  const reorderWidgets = (fromId: WidgetId, toId: WidgetId) => {
    if (fromId === toId) return;
    const fromIdx = layout.findIndex((w) => w.id === fromId);
    const toIdx = layout.findIndex((w) => w.id === toId);
    if (fromIdx < 0 || toIdx < 0) return;
    const next = [...layout];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    updateLayout(next);
  };

  const resetLayout = () => {
    updateLayout(DEFAULT_LAYOUT);
    showToast('看板布局已恢复默认设置', 'info');
  };

  const loadAll = async (activeFilters: DashboardFilters = filters) => {
    setLoading(true);
    try {
      const [sum, jRes] = await Promise.all([
        api.getDashboard(activeFilters as unknown as Record<string, string>),
        api.getJobs(),
      ]);
      setSummary(sum);
      setJobs(jRes.jobs || []);
    } catch (e: any) {
      showToast(`看板数据加载失败：${e.message}`, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll(filters);
  }, [refreshTick, filters]);

  const toggleFilter = (key: keyof DashboardFilters, value: string) => {
    setFilters((prev) => ({
      ...prev,
      [key]: prev[key] === value ? '' : value,
    }));
  };

  const resetFilters = () => setFilters(EMPTY_FILTERS);

  const periodLabelMap: Record<string, string> = {
    all: '全周期',
    '7d': '近7天周报',
    '30d': '近30天月报',
    '90d': '近90天季报',
    year: '今年以来',
  };

  const activePills: Array<{ key: keyof DashboardFilters; label: string }> = [];
  if (filters.date_range !== 'all') activePills.push({ key: 'date_range', label: `时间：${periodLabelMap[filters.date_range]}` });
  if (filters.department) activePills.push({ key: 'department', label: `部门：${filters.department}` });
  if (filters.source) activePills.push({ key: 'source', label: `渠道：${filters.source}` });
  if (filters.stability) activePills.push({ key: 'stability', label: `稳定性：${filters.stability}` });
  if (filters.stage) activePills.push({ key: 'stage', label: `阶段：${filters.stage}` });
  if (filters.month) activePills.push({ key: 'month', label: `月份：${filters.month}` });
  if (filters.review_status) {
    activePills.push({
      key: 'review_status',
      label: `复核：${filters.review_status === 'verified' ? '已复核' : '待人工复核'}`,
    });
  }
  if (filters.benchmark_only === 'true') activePills.push({ key: 'benchmark_only', label: '仅看对标公司命中' });

  const handleImportExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true);
    try {
      const res = await api.importHiringExcel(file, importMode);
      showToast(`已从「${res.fileName}」导入 ${res.imported} 条面试邀约记录`, 'success');
      await loadAll();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleAddRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRec.candidate_name.trim()) return;
    await api.addHiringRecord(newRec);
    setShowAddModal(false);
    setNewRec({ ...newRec, candidate_name: '', position: '', phone: '', notes: '' });
    showToast('已新增一条面试邀约记录', 'success');
    await loadAll();
  };

  const kpi = summary?.kpi || {};
  const funnel: Array<{ key: string; name: string; value: number; conversionRate: number | null }> = summary?.funnel || [];
  const deptStats = summary?.departmentStats || [];
  const sourceDist = summary?.sourceDist || [];
  const stabilityDist = summary?.stabilityDist || [];
  const lossDist = summary?.lossDist || [];
  const monthlyTrend = summary?.monthlyTrend || [];
  const reminders = summary?.reminders || [];
  const actionCenter = summary?.actionCenter || { todayInterviews: [], stalledApps: [], urgentJobs: [], pendingReviewCount: 0 };
  const jobHealth = summary?.jobHealth || [];
  const channelRoi = summary?.channelRoi || [];
  const salaryBenchmark = summary?.salaryBenchmark || [];
  const profileStats = summary?.profileStats || { education: [], ageGroups: [], cities: [], hometowns: [] };

  const availableDepts: string[] = summary?.availableDepartments || [];
  const availableSources: string[] = summary?.availableSources || [];
  const drillCandidates = summary?.drilldown?.candidates || [];
  const rawDrillRecords = summary?.drilldown?.hiringRecords || [];

  const tableRecords = tableSearch.trim()
    ? rawDrillRecords.filter((r: any) =>
        `${r.candidate_name} ${r.position} ${r.department} ${r.phone} ${r.school} ${r.notes}`
          .toLowerCase()
          .includes(tableSearch.trim().toLowerCase())
      )
    : rawDrillRecords;

  const maxFunnelVal = Math.max(1, ...funnel.map((f) => f.value));
  const activeProfileData =
    profileTab === 'education'
      ? profileStats.education
      : profileTab === 'ageGroups'
        ? profileStats.ageGroups
        : profileTab === 'cities'
          ? profileStats.cities
          : profileStats.hometowns;

  const renderWidgetBody = (w: WidgetConfig) => {
    const ch = CHART_HEIGHT_MAP[w.height || 'normal'];

    switch (w.id) {
      case 'action_strip':
        return (
          <div className="bg-white rounded-xl border border-slate-200/90 px-4 py-3 shadow-sm space-y-2.5 h-full">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <BellRing className="w-4 h-4 text-blue-600" />
                <span>今日行动指挥条</span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <ActionPill icon={<Calendar className="w-3.5 h-3.5" />} label="今明待面试" count={actionCenter.todayInterviews?.length || 0} tone="blue" active={actionPopover === 'today'} onClick={() => setActionPopover(actionPopover === 'today' ? null : 'today')} />
                <ActionPill icon={<Clock className="w-3.5 h-3.5" />} label="超5天卡顿人选" count={actionCenter.stalledApps?.length || 0} tone="amber" active={actionPopover === 'stalled'} onClick={() => setActionPopover(actionPopover === 'stalled' ? null : 'stalled')} />
                <ActionPill icon={<Flame className="w-3.5 h-3.5" />} label="急缺预警岗位" count={actionCenter.urgentJobs?.length || 0} tone="rose" active={actionPopover === 'urgent'} onClick={() => setActionPopover(actionPopover === 'urgent' ? null : 'urgent')} />
                <ActionPill icon={<AlertTriangle className="w-3.5 h-3.5" />} label="待人工复核" count={actionCenter.pendingReviewCount || 0} tone="slate" active={false} onClick={onJumpToReview} />
              </div>
            </div>

            {actionPopover === 'today' && (
              <div className="pt-2.5 border-t border-slate-100 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                {actionCenter.todayInterviews.length === 0 ? (
                  <div className="text-slate-400 py-1">今明两天暂无已排期面试</div>
                ) : (
                  actionCenter.todayInterviews.map((item: any) => (
                    <div key={item.id} className="p-2.5 rounded-lg bg-blue-50/70 border border-blue-200 flex items-center justify-between">
                      <div>
                        <div className="font-semibold text-slate-900">{item.candidate_name} · {item.stage}</div>
                        <div className="text-slate-500 mt-0.5">{item.job_title}</div>
                      </div>
                      <div className="text-right">
                        <div className="font-bold text-blue-700 tabular-nums">{item.date}</div>
                        {item.candidate_id && (
                          <button onClick={() => setReviewCandidateId(item.candidate_id)} className="text-[11px] text-blue-600 underline">看简历</button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {actionPopover === 'stalled' && (
              <div className="pt-2.5 border-t border-slate-100 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                {actionCenter.stalledApps.length === 0 ? (
                  <div className="text-emerald-700 py-1">✅ 当前没有超过 5 天未推进的卡顿候选人！</div>
                ) : (
                  actionCenter.stalledApps.map((item: any) => (
                    <div key={item.id} className="p-2.5 rounded-lg bg-amber-50/80 border border-amber-200 flex items-center justify-between">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">{item.candidate_name} · {item.stage}</div>
                        <div className="text-slate-500 truncate mt-0.5">{item.job_title}</div>
                      </div>
                      <div className="text-right shrink-0 ml-2">
                        <div className="font-bold text-amber-800">停滞 {item.stalled_days} 天</div>
                        <button onClick={() => onJumpToJob(item.job_id)} className="text-[11px] text-blue-600 underline">去催办 →</button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {actionPopover === 'urgent' && (
              <div className="pt-2.5 border-t border-slate-100 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                {actionCenter.urgentJobs.length === 0 ? (
                  <div className="text-emerald-700 py-1">✅ 暂无超期无进展的急缺岗位</div>
                ) : (
                  actionCenter.urgentJobs.map((j: any) => (
                    <div key={j.id} className="p-2.5 rounded-lg bg-rose-50/80 border border-rose-200 flex items-center justify-between">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">{j.title}</div>
                        <div className="text-slate-500 mt-0.5">{j.department} · 已开放 {j.open_days}天 · 关联 {j.total_apps}人</div>
                      </div>
                      <button onClick={() => onJumpToJob(j.id)} className="px-2 py-1 rounded bg-rose-600 text-white text-[11px] shrink-0">去寻访打分</button>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        );

      case 'kpi_cards':
        return (
          <div className={`grid grid-cols-2 md:grid-cols-3 ${w.span <= 6 ? 'lg:grid-cols-3' : 'lg:grid-cols-6'} gap-3.5 transition-opacity ${loading ? 'opacity-60' : ''}`}>
            <KpiCard icon={<Users className="w-4 h-4 text-blue-600" />} label="简历库总人数" value={kpi.totalCandidates ?? 0} sub={`已复核 ${kpi.verifiedCount ?? 0} 人`} onClick={() => setDrilldownTitle('简历库人选明细')} />
            <KpiCard icon={<AlertTriangle className="w-4 h-4 text-amber-500" />} label="待人工复核" value={kpi.pendingReviewCount ?? 0} sub="点击筛选待复核" active={filters.review_status === 'pending_review'} tone={kpi.pendingReviewCount > 0 ? 'amber' : 'default'} onClick={() => toggleFilter('review_status', 'pending_review')} />
            <KpiCard icon={<Building2 className="w-4 h-4 text-emerald-600" />} label="对标公司命中率" value={`${kpi.benchmarkHitRate ?? 0}%`} sub={`命中 ${kpi.benchmarkHitCount ?? 0} 人`} active={filters.benchmark_only === 'true'} onClick={() => toggleFilter('benchmark_only', 'true')} />
            <KpiCard icon={<Briefcase className="w-4 h-4 text-indigo-600" />} label="在招岗位 / HC" value={`${kpi.openJobsCount ?? 0} / ${kpi.totalHeadcount ?? 0}`} sub={filters.department ? `${filters.department} 需求` : '全部开放岗位'} onClick={() => setDrilldownTitle('当前筛选明细')} />
            <KpiCard icon={<FileSpreadsheet className="w-4 h-4 text-cyan-600" />} label="面试邀约台账" value={kpi.hiringRecordsCount ?? 0} sub={`累计面试 ${kpi.interviewTotal ?? 0} 人次`} onClick={() => setDrilldownTitle('面试邀约台账明细')} />
            <KpiCard icon={<CheckCircle2 className="w-4 h-4 text-rose-500" />} label="已入职 / 爽约" value={`${kpi.onboardCount ?? 0} / ${kpi.noShowCount ?? 0}`} sub="点击查看爽约记录" active={filters.stage === '爽约'} onClick={() => toggleFilter('stage', '爽约')} />
          </div>
        );

      case 'funnel':
        return (
          <div className="bg-white rounded-xl border border-slate-200/90 p-5 shadow-sm flex flex-col justify-between h-full">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="font-semibold text-sm text-slate-900">全流程招聘转化漏斗</h2>
                <p className="text-[11px] text-slate-400">点击任意阶段可联动筛选与下钻</p>
              </div>
              {filters.stage && (
                <button onClick={() => setFilters((f) => ({ ...f, stage: '' }))} className="text-[11px] text-blue-600 hover:underline">清除阶段筛选</button>
              )}
            </div>
            <div className="space-y-2">
              {funnel.map((step, idx) => {
                const pct = Math.max(6, Math.round((step.value / maxFunnelVal) * 100));
                const isSelected = filters.stage === step.key;
                const isBottleneck = step.conversionRate !== null && step.conversionRate < 35 && step.value > 0;
                const barColors = ['bg-slate-700', 'bg-blue-600', 'bg-indigo-500', 'bg-violet-500', 'bg-teal-500', 'bg-emerald-600'];
                return (
                  <div key={step.key}>
                    {idx > 0 && step.conversionRate !== null && (
                      <div className="flex items-center gap-1.5 pl-24 mb-0.5 text-[11px]">
                        <ArrowDownRight className={`w-3 h-3 ${isBottleneck ? 'text-amber-600' : 'text-slate-400'}`} />
                        <span className={isBottleneck ? 'text-amber-700 font-semibold' : 'text-slate-500'}>
                          环节转化 {step.conversionRate}%{isBottleneck ? ' · 偏低预警' : ''}
                        </span>
                      </div>
                    )}
                    <button
                      onClick={() => toggleFilter('stage', step.key)}
                      className={`w-full flex items-center gap-3 p-1.5 rounded-lg transition text-left ${isSelected ? 'bg-blue-50 ring-1 ring-blue-400' : 'hover:bg-slate-50'}`}
                    >
                      <span className="w-20 text-xs font-medium text-slate-700 shrink-0">{step.name}</span>
                      <div className="flex-1 h-6 bg-slate-100 rounded-md overflow-hidden">
                        <div
                          className={`h-full rounded-md transition-all duration-300 ${barColors[idx % barColors.length]} ${filters.stage && !isSelected ? 'opacity-35' : 'opacity-90'}`}
                          style={{ width: `${step.value === 0 ? 0 : pct}%` }}
                        />
                      </div>
                      <span className="w-10 text-right font-bold text-sm text-slate-900 tabular-nums shrink-0">{step.value}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        );

      case 'dept_stats':
        return (
          <div className="bg-white rounded-xl border border-slate-200/90 p-5 shadow-sm h-full">
            <div className="flex items-center justify-between mb-2">
              <div>
                <h2 className="font-semibold text-sm text-slate-900">各部门面试与录用统计</h2>
                <p className="text-[11px] text-slate-400">点击任意部门柱子，同步联动全看板与底部台账</p>
              </div>
              {filters.department && (
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 font-medium">已锁定：{filters.department}</span>
              )}
            </div>
            {deptStats.length === 0 ? (
              <div style={{ height: ch }} className="flex items-center justify-center text-sm text-slate-400">当前筛选条件下暂无部门面试数据</div>
            ) : (
              <EChartBox
                height={ch}
                onChartClick={(params) => params?.name && toggleFilter('department', params.name)}
                option={{
                  tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
                  legend: { top: 0, type: 'scroll', textStyle: { fontSize: 11 } },
                  grid: { top: 34, left: 10, right: 12, bottom: 8, containLabel: true },
                  xAxis: { type: 'category', data: deptStats.map((d: any) => d.department), axisLabel: { fontSize: 11, color: '#475569', hideOverlap: true } },
                  yAxis: { type: 'value', splitLine: { lineStyle: { color: '#f1f5f9' } } },
                  series: [
                    { name: '初试', type: 'bar', stack: 'total', barMaxWidth: 34, data: deptStats.map((d: any) => ({ value: d.初试, itemStyle: { color: '#60a5fa', opacity: filters.department && filters.department !== d.department ? 0.25 : 1 } })) },
                    { name: '复试', type: 'bar', stack: 'total', barMaxWidth: 34, data: deptStats.map((d: any) => ({ value: d.复试, itemStyle: { color: '#6366f1', opacity: filters.department && filters.department !== d.department ? 0.25 : 1 } })) },
                    { name: '录用', type: 'bar', stack: 'total', barMaxWidth: 34, data: deptStats.map((d: any) => ({ value: d.录用, itemStyle: { color: '#2dd4bf', opacity: filters.department && filters.department !== d.department ? 0.25 : 1 } })) },
                    { name: '入职', type: 'bar', stack: 'total', barMaxWidth: 34, data: deptStats.map((d: any) => ({ value: d.入职, itemStyle: { color: '#059669', opacity: filters.department && filters.department !== d.department ? 0.25 : 1 } })) },
                  ],
                }}
              />
            )}
          </div>
        );

      case 'job_health':
        return (
          <div className="bg-white rounded-xl border border-slate-200/90 p-5 shadow-sm flex flex-col h-full">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="font-semibold text-sm text-slate-900">在招岗位 HC 达成进度与健康度</h2>
                <p className="text-[11px] text-slate-400">点击岗位直达该岗位的 10 维打分与拖拽看板</p>
              </div>
              <span className="text-[11px] text-slate-500 tabular-nums">{jobHealth.length} 个开放岗位</span>
            </div>
            <div style={{ maxHeight: ch + 35 }} className="space-y-2.5 overflow-y-auto pr-1">
              {jobHealth.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400">暂无在招岗位</div>
              ) : (
                jobHealth.map((j: any) => {
                  const fillPct = Math.min(100, Math.round((j.onboarded / Math.max(1, j.headcount)) * 100));
                  return (
                    <button
                      key={j.id}
                      onClick={() => onJumpToJob(j.id)}
                      className="w-full text-left p-3 rounded-xl border border-slate-200 hover:border-blue-400 hover:bg-blue-50/30 transition space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-xs text-slate-900 truncate">{j.title}</div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {j.department} · 已开放 {j.open_days}天 · 均分 {j.avg_score ?? '-'}分
                          </div>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0 ${
                            j.health === 'healthy' ? 'bg-emerald-100 text-emerald-700' :
                            j.health === 'narrow' ? 'bg-amber-100 text-amber-800' : 'bg-rose-100 text-rose-700'
                          }`}
                        >
                          {j.health === 'healthy' ? '推进健康' : j.health === 'narrow' ? '漏斗偏窄' : '急缺预警'}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-[11px]">
                        <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                          <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${fillPct}%` }} />
                        </div>
                        <span className="tabular-nums text-slate-600 shrink-0">
                          入职 <b>{j.onboarded}</b>/{j.headcount} · 在面 {j.interviewing} · 关联 {j.total_apps}
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        );

      case 'roi_salary':
        return (
          <div className="bg-white rounded-xl border border-slate-200/90 p-5 shadow-sm h-full">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs">
                <button onClick={() => setDiagTab('roi')} className={`px-3 py-1 rounded-md font-medium transition ${diagTab === 'roi' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}>
                  🏆 渠道质量 ROI 对比
                </button>
                <button onClick={() => setDiagTab('salary')} className={`px-3 py-1 rounded-md font-medium transition ${diagTab === 'salary' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}>
                  💰 市场期望薪资 vs 岗位预算
                </button>
              </div>
              <span className="text-[11px] text-slate-400">
                {diagTab === 'roi' ? '对比简历量、对标大厂占比与平均适配分' : '红柱表示市场中位数期望高于我司预算上限'}
              </span>
            </div>

            {diagTab === 'roi' ? (
              channelRoi.length === 0 ? (
                <div style={{ height: ch }} className="flex items-center justify-center text-xs text-slate-400">暂无渠道数据</div>
              ) : (
                <div className="space-y-3">
                  <EChartBox
                    height={Math.max(165, ch - 55)}
                    onChartClick={(p) => p?.name && toggleFilter('source', p.name)}
                    option={{
                      tooltip: { trigger: 'axis' },
                      legend: { top: 0, type: 'scroll', textStyle: { fontSize: 11 } },
                      grid: { top: 34, left: 10, right: 12, bottom: 8, containLabel: true },
                      xAxis: { type: 'category', data: channelRoi.map((c: any) => c.source), axisLabel: { fontSize: 11, hideOverlap: true } },
                      yAxis: [
                        { type: 'value', name: '人数', nameTextStyle: { fontSize: 10 }, splitLine: { lineStyle: { color: '#f1f5f9' } } },
                        { type: 'value', name: '占比/均分', max: 100, nameTextStyle: { fontSize: 10 }, splitLine: { show: false } },
                      ],
                      series: [
                        { name: '简历量', type: 'bar', barMaxWidth: 26, itemStyle: { color: '#3b82f6', borderRadius: [4, 4, 0, 0] }, data: channelRoi.map((c: any) => c.count) },
                        { name: '对标厂占比(%)', type: 'line', yAxisIndex: 1, smooth: true, itemStyle: { color: '#10b981' }, data: channelRoi.map((c: any) => c.benchmarkRate) },
                        { name: '平均适配分', type: 'line', yAxisIndex: 1, smooth: true, itemStyle: { color: '#f59e0b' }, data: channelRoi.map((c: any) => c.avgScore) },
                      ],
                    }}
                  />
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                    {channelRoi.slice(0, 4).map((c: any) => (
                      <button key={c.source} onClick={() => toggleFilter('source', c.source)} className="p-2 rounded-lg bg-slate-50 hover:bg-blue-50/60 border border-slate-200 text-left transition">
                        <div className="font-semibold text-slate-800">{c.source}</div>
                        <div className="text-slate-500 mt-0.5 tabular-nums">{c.count}人 · 对标{c.benchmarkRate}% · 均分{c.avgScore}</div>
                      </button>
                    ))}
                  </div>
                </div>
              )
            ) : salaryBenchmark.length === 0 ? (
              <div style={{ height: ch }} className="flex items-center justify-center text-xs text-slate-400">暂无带预算区间的开放岗位</div>
            ) : (
              <div className="space-y-3">
                <EChartBox
                  height={Math.max(165, ch - 55)}
                  option={{
                    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
                    legend: { top: 0, type: 'scroll', textStyle: { fontSize: 11 } },
                    grid: { top: 34, left: 10, right: 12, bottom: 8, containLabel: true },
                    xAxis: { type: 'category', data: salaryBenchmark.map((s: any) => s.jobTitle.slice(0, 8)), axisLabel: { fontSize: 11, hideOverlap: true } },
                    yAxis: { type: 'value', name: '月薪(K)', nameTextStyle: { fontSize: 10 }, splitLine: { lineStyle: { color: '#f1f5f9' } } },
                    series: [
                      { name: '岗位预算上限(K)', type: 'bar', barMaxWidth: 22, itemStyle: { color: '#94a3b8', borderRadius: [4, 4, 0, 0] }, data: salaryBenchmark.map((s: any) => s.budgetMax) },
                      { name: '市场期望中位数(K)', type: 'bar', barMaxWidth: 22, data: salaryBenchmark.map((s: any) => ({ value: s.marketMedian ?? 0, itemStyle: { color: s.overBudget ? '#e11d48' : '#2563eb', borderRadius: [4, 4, 0, 0] } })) },
                    ],
                  }}
                />
                <div className="space-y-1.5 max-h-[82px] overflow-y-auto text-[11px]">
                  {salaryBenchmark.map((s: any) => (
                    <div key={s.jobId} className="flex items-center justify-between px-2.5 py-1.5 rounded bg-slate-50 border border-slate-200/80">
                      <span className="font-medium text-slate-800 truncate max-w-[45%]">{s.jobTitle}</span>
                      <span className="tabular-nums text-slate-600">预算 <b>{s.budgetMin}~{s.budgetMax}K</b> vs 市场中位 <b>{s.marketMedian ?? '-'}K</b> ({s.sampleCount}样本)</span>
                      {s.overBudget ? (
                        <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 font-semibold">预算偏低</span>
                      ) : (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 font-medium">预算合理</span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        );

      case 'source_stability':
        return (
          <div className="bg-white rounded-xl border border-slate-200/90 p-5 shadow-sm h-full">
            <div className="flex justify-between items-center mb-2">
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[11px]">
                <button onClick={() => setDistTab('source')} className={`px-2.5 py-1 rounded font-medium ${distTab === 'source' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}>来源渠道</button>
                <button onClick={() => setDistTab('stability')} className={`px-2.5 py-1 rounded font-medium ${distTab === 'stability' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}>稳定性分布</button>
              </div>
              <span className="text-[11px] text-slate-400">点击联动</span>
            </div>
            {(distTab === 'source' ? sourceDist : stabilityDist).length === 0 ? (
              <div style={{ height: ch - 20 }} className="flex items-center justify-center text-xs text-slate-400">暂无数据</div>
            ) : (
              <EChartBox
                height={ch - 20}
                onChartClick={(params) => params?.name && toggleFilter(distTab === 'source' ? 'source' : 'stability', params.name)}
                option={{
                  tooltip: { trigger: 'item', formatter: '{b}: {c}人 ({d}%)' },
                  legend: { bottom: 0, type: 'scroll', textStyle: { fontSize: 11 } },
                  series: [
                    {
                      type: 'pie',
                      radius: ['46%', '72%'],
                      center: ['50%', '43%'],
                      label: { show: false },
                      data: (distTab === 'source' ? sourceDist : stabilityDist).map((item: any) => ({
                        ...item,
                        itemStyle: {
                          opacity:
                            (distTab === 'source' ? filters.source : filters.stability) &&
                            (distTab === 'source' ? filters.source : filters.stability) !== item.name
                              ? 0.25
                              : 1,
                        },
                      })),
                    },
                  ],
                }}
              />
            )}
          </div>
        );

      case 'loss_reasons':
        return (
          <div className="bg-white rounded-xl border border-slate-200/90 p-5 shadow-sm h-full">
            <div className="flex justify-between items-center mb-2">
              <h2 className="font-semibold text-sm text-slate-900">流失 / 淘汰原因分析</h2>
              <span className="text-[11px] text-slate-400">定位招人卡点</span>
            </div>
            {lossDist.length === 0 ? (
              <div style={{ height: ch - 20 }} className="flex flex-col items-center justify-center text-xs text-slate-400 text-center px-4">
                <div>暂无淘汰/爽约原因记录</div>
                <div className="mt-1 text-[11px] text-slate-400/80">在岗位打分页标记淘汰/爽约/拒Offer原因后自动统计</div>
              </div>
            ) : (
              <EChartBox
                height={ch - 20}
                option={{
                  tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
                  grid: { top: 10, left: 95, right: 20, bottom: 20 },
                  xAxis: { type: 'value', splitLine: { lineStyle: { color: '#f1f5f9' } } },
                  yAxis: { type: 'category', inverse: true, data: lossDist.slice(0, 7).map((l: any) => l.name), axisLabel: { fontSize: 11, color: '#475569' } },
                  series: [{ type: 'bar', barMaxWidth: 16, itemStyle: { color: '#f43f5e', borderRadius: [0, 4, 4, 0] }, data: lossDist.slice(0, 7).map((l: any) => l.value) }],
                }}
              />
            )}
          </div>
        );

      case 'talent_profile':
        return (
          <div className="bg-white rounded-xl border border-slate-200/90 p-5 shadow-sm h-full">
            <div className="flex flex-wrap justify-between items-center gap-1 mb-2">
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[11px]">
                {(
                  [
                    ['education', '学历'],
                    ['ageGroups', '年龄'],
                    ['cities', '城市'],
                    ['hometowns', '籍贯'],
                    ['trend', '月趋势'],
                  ] as const
                ).map(([k, lbl]) => (
                  <button key={k} onClick={() => setProfileTab(k)} className={`px-2 py-1 rounded font-medium ${profileTab === k ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}>
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
            {profileTab === 'trend' ? (
              monthlyTrend.length === 0 ? (
                <div style={{ height: ch - 20 }} className="flex items-center justify-center text-xs text-slate-400">暂无带日期的面试记录</div>
              ) : (
                <EChartBox
                  height={ch - 20}
                  onChartClick={(p) => p?.name && toggleFilter('month', p.name)}
                  option={{
                    tooltip: { trigger: 'axis' },
                    grid: { top: 18, left: 32, right: 16, bottom: 26 },
                    xAxis: { type: 'category', data: monthlyTrend.map((m: any) => m.month), axisLabel: { fontSize: 11 } },
                    yAxis: { type: 'value', splitLine: { lineStyle: { color: '#f1f5f9' } } },
                    series: [{ type: 'line', smooth: true, symbolSize: 7, itemStyle: { color: '#2563eb' }, areaStyle: { color: 'rgba(37,99,235,0.12)' }, data: monthlyTrend.map((m: any) => m.count) }],
                  }}
                />
              )
            ) : activeProfileData.length === 0 ? (
              <div style={{ height: ch - 20 }} className="flex items-center justify-center text-xs text-slate-400">暂无该维度数据</div>
            ) : (
              <EChartBox
                height={ch - 20}
                option={{
                  tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
                  grid: { top: 12, left: 68, right: 18, bottom: 20 },
                  xAxis: { type: 'value', splitLine: { lineStyle: { color: '#f1f5f9' } } },
                  yAxis: { type: 'category', inverse: true, data: activeProfileData.slice(0, 8).map((x: any) => x.name), axisLabel: { fontSize: 11, color: '#475569' } },
                  series: [{ type: 'bar', barMaxWidth: 16, itemStyle: { color: '#6366f1', borderRadius: [0, 4, 4, 0] }, data: activeProfileData.slice(0, 8).map((x: any) => x.value) }],
                }}
              />
            )}
          </div>
        );

      case 'reminders':
        if (reminders.length === 0 && !editMode) return null;
        return (
          <div className="bg-white rounded-xl border border-slate-200/90 p-4 shadow-sm h-full">
            <h2 className="font-semibold text-sm text-slate-800 mb-2.5 flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-blue-600" />
              近期候选人跟进日程
            </h2>
            {reminders.length === 0 ? (
              <div className="text-xs text-slate-400 py-4 text-center">暂无已排期的未来跟进提醒</div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {reminders.map((r: any) => (
                  <button
                    key={r.id}
                    onClick={() => setReviewCandidateId(r.candidate_id)}
                    className="p-2.5 rounded-lg bg-slate-50 hover:bg-blue-50/60 border border-slate-200 text-xs flex justify-between items-center text-left transition"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-800 truncate">{r.candidate_name} · {r.job_title}</div>
                      <div className="text-slate-500 mt-0.5">{r.job_department} · 阶段：{r.stage}</div>
                    </div>
                    <span className="font-medium px-2 py-0.5 rounded bg-blue-100 text-blue-700 shrink-0 tabular-nums">{r.next_followup_date}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        );

      case 'hiring_table':
        return (
          <div className="bg-white rounded-xl border border-slate-200/90 p-5 shadow-sm space-y-3.5 h-full">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="font-semibold text-slate-900 text-sm">《招聘面试邀约统计表》联动台账</h2>
                  <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[11px] font-medium tabular-nums">当前匹配 {tableRecords.length} 条</span>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">随上方看板筛选自动同步 · 岗位拖拽推进后自动写入 · 支持一键沉淀至简历库防撞单</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input value={tableSearch} onChange={(e) => setTableSearch(e.target.value)} placeholder="台账内快速搜姓名/岗位/电话..." className="border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs w-44" />
                <select value={importMode} onChange={(e) => setImportMode(e.target.value as any)} className="text-xs border border-slate-200 rounded-lg px-2 py-1.5 bg-white">
                  <option value="append">追加导入</option>
                  <option value="replace">覆盖旧表</option>
                </select>
                <input ref={fileRef} type="file" accept=".xlsx,.xls" className="hidden" onChange={handleImportExcel} />
                <button onClick={() => fileRef.current?.click()} disabled={importing} className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50">
                  <Upload className="w-3.5 h-3.5" /> {importing ? '导入中...' : '导入 Excel'}
                </button>
                <button
                  onClick={async () => {
                    try {
                      const r = await api.syncHiringToPool();
                      showToast(`同步完成：新沉淀 ${r.created} 位历史面试人选至简历库（跳过已存在 ${r.skipped} 人）`, 'success');
                      await loadAll();
                    } catch (e: any) {
                      showToast(e.message, 'error');
                    }
                  }}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-purple-200 text-purple-700 bg-purple-50 text-xs font-medium hover:bg-purple-100"
                >
                  沉淀至简历库
                </button>
                <button onClick={() => setShowAddModal(true)} className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-700 text-xs font-medium hover:bg-slate-50">
                  <Plus className="w-3.5 h-3.5" /> 新增
                </button>
                <a href="/api/dashboard/hiring-records/export" className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-200 text-emerald-700 bg-emerald-50 text-xs font-medium hover:bg-emerald-100">
                  <Download className="w-3.5 h-3.5" /> 导出
                </a>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2.5">面试日期</th>
                    <th className="px-3 py-2.5">负责人</th>
                    <th className="px-3 py-2.5">应聘部门</th>
                    <th className="px-3 py-2.5">应聘职务</th>
                    <th className="px-3 py-2.5">姓名</th>
                    <th className="px-3 py-2.5">性别/年龄</th>
                    <th className="px-3 py-2.5">学历/院校</th>
                    <th className="px-3 py-2.5">电话</th>
                    <th className="px-3 py-2.5">面试结果</th>
                    <th className="px-3 py-2.5">备注</th>
                    <th className="px-3 py-2.5 w-10">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {tableRecords.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="px-4 py-8 text-center text-slate-400">
                        {activePills.length > 0 ? '当前联动筛选条件下暂无台账记录' : '暂无台账记录，点击右上角「导入 Excel」导入统计表'}
                      </td>
                    </tr>
                  ) : (
                    tableRecords.map((r: any) => (
                      <tr key={r.id} className="hover:bg-slate-50/80">
                        <td className="px-3 py-2 whitespace-nowrap tabular-nums text-slate-600">{r.interview_date || '-'}</td>
                        <td className="px-3 py-2 whitespace-nowrap">{r.recruiter || '-'}</td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <button onClick={() => toggleFilter('department', r.department)} className="font-medium text-slate-700 hover:text-blue-600 hover:underline">{r.department}</button>
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">{r.position}</td>
                        <td className="px-3 py-2 whitespace-nowrap font-medium text-slate-900">{r.candidate_name}</td>
                        <td className="px-3 py-2 whitespace-nowrap tabular-nums">{r.gender} {r.age}</td>
                        <td className="px-3 py-2 max-w-[170px] truncate" title={`${r.education} ${r.school} ${r.major}`}>{r.education} {r.school}</td>
                        <td className="px-3 py-2 whitespace-nowrap tabular-nums">{r.phone}</td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                            /入职/.test(r.result) ? 'bg-emerald-100 text-emerald-700' :
                            /录用/.test(r.result) ? 'bg-blue-100 text-blue-700' :
                            /复试/.test(r.result) ? 'bg-indigo-100 text-indigo-700' :
                            /爽约|淘汰/.test(r.result) ? 'bg-rose-100 text-rose-700' : 'bg-slate-100 text-slate-700'
                          }`}>{r.result}</span>
                        </td>
                        <td className="px-3 py-2 max-w-[150px] truncate text-slate-500" title={r.notes}>{r.notes}</td>
                        <td className="px-3 py-2">
                          <button onClick={async () => { await api.deleteHiringRecord(r.id); showToast('已删除该条台账记录', 'info'); loadAll(); }} className="text-slate-400 hover:text-rose-600">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        );
    }
  };

  const visibleWidgets = layout.filter((w) => w.visible);

  return (
    <div className="space-y-5">
      {/* 顶部标题与全局控制条 */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">招聘数据指挥舱</h1>
          <p className="text-xs text-slate-500 mt-1">
            今日待办预警 · HC 健康度 · 渠道 ROI · 市场薪资水位 · 支持自定义模块位置、大小与显隐
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-slate-200/70 p-0.5 text-xs">
            {(
              [
                ['all', '综合全景'],
                ['ats', '简历库与岗位'],
                ['excel', 'Excel台账'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                onClick={() => setFilters((f) => ({ ...f, scope: val }))}
                className={`px-3 py-1.5 rounded-md font-medium transition ${
                  filters.scope === val ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <select
            value={filters.date_range}
            onChange={(e) => setFilters((f) => ({ ...f, date_range: e.target.value as any }))}
            className="text-xs border border-slate-200 bg-white rounded-lg px-2.5 py-2 text-slate-700 shadow-sm"
          >
            <option value="all">全部时间</option>
            <option value="7d">近 7 天（周报）</option>
            <option value="30d">近 30 天（月报）</option>
            <option value="90d">近 90 天（季报）</option>
            <option value="year">今年以来</option>
          </select>

          <select
            value={filters.department}
            onChange={(e) => setFilters((f) => ({ ...f, department: e.target.value }))}
            className="text-xs border border-slate-200 bg-white rounded-lg px-2.5 py-2 text-slate-700 shadow-sm"
          >
            <option value="">全部部门</option>
            {availableDepts.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>

          <select
            value={filters.source}
            onChange={(e) => setFilters((f) => ({ ...f, source: e.target.value }))}
            className="text-xs border border-slate-200 bg-white rounded-lg px-2.5 py-2 text-slate-700 shadow-sm"
          >
            <option value="">全部渠道</option>
            {availableSources.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>

          {/* 自定义看板布局开关 */}
          <button
            onClick={() => setEditMode((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border transition shadow-sm ${
              editMode
                ? 'bg-blue-600 text-white border-blue-600 hover:bg-blue-700'
                : 'bg-white text-slate-700 border-slate-300 hover:border-blue-400 hover:text-blue-700'
            }`}
          >
            {editMode ? <Check className="w-3.5 h-3.5" /> : <LayoutDashboard className="w-3.5 h-3.5" />}
            {editMode ? '完成布局编辑' : '自定义看板'}
          </button>

          <button
            onClick={() => setShowReportModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 shadow-sm transition"
          >
            <FileText className="w-3.5 h-3.5 text-blue-300" />
            生成周报/月报
          </button>
        </div>
      </div>

      {/* 布局自定义控制面板（仅在 editMode 下展开） */}
      {editMode && (
        <div className="bg-indigo-50/90 border-2 border-indigo-200 rounded-xl p-4 space-y-3 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-indigo-950 font-semibold flex items-center gap-2">
              <LayoutDashboard className="w-4 h-4 text-indigo-600" />
              <span>自定义布局模式已开启：可拖拽卡片调整位置、点击卡片顶栏切换宽窄/高度，或在下方勾选显隐模块（自动保存）</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={resetLayout}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-white border border-indigo-300 text-indigo-700 text-xs font-medium hover:bg-indigo-100"
              >
                <RotateCcw className="w-3.5 h-3.5" /> 恢复默认布局
              </button>
              <button
                onClick={() => setEditMode(false)}
                className="inline-flex items-center gap-1 px-3.5 py-1 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700"
              >
                <Check className="w-3.5 h-3.5" /> 完成
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 text-xs">
            {layout.map((w) => (
              <button
                key={w.id}
                onClick={() => toggleWidgetVisible(w.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border font-medium transition ${
                  w.visible
                    ? 'bg-white border-indigo-300 text-indigo-800 shadow-sm'
                    : 'bg-slate-200/70 border-slate-300 text-slate-500 line-through'
                }`}
              >
                {w.visible ? <Eye className="w-3.5 h-3.5 text-emerald-600" /> : <EyeOff className="w-3.5 h-3.5 text-slate-400" />}
                <span>{w.title}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 联动筛选条件胶囊条 */}
      {activePills.length > 0 && (
        <div className="bg-blue-50/80 border border-blue-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1 font-semibold text-blue-800">
              <Filter className="w-3.5 h-3.5" /> 当前联动筛选：
            </span>
            {activePills.map((p) => (
              <span key={p.key} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white border border-blue-200 text-blue-800 font-medium shadow-sm">
                {p.label}
                <button onClick={() => setFilters((f) => ({ ...f, [p.key]: p.key === 'date_range' ? 'all' : '' }))} className="hover:text-rose-600">
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
            <button onClick={resetFilters} className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900 ml-1">
              <RotateCcw className="w-3 h-3" /> 重置全部
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={() => setDrilldownTitle('当前联动筛选命中明细')} className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-white border border-blue-300 text-blue-700 text-xs font-medium hover:bg-blue-100/60">
              <ListFilter className="w-3.5 h-3.5" /> 明细抽屉 ({drillCandidates.length}人 / {rawDrillRecords.length}条)
            </button>
            {drillCandidates.length > 0 && (
              <button
                onClick={() =>
                  onJumpToTalentPool({
                    review_status: filters.review_status || undefined,
                    source_platform: filters.source || undefined,
                    stability: filters.stability || undefined,
                  })
                }
                className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700"
              >
                带条件去简历库 <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* 12 列自由编排看板网格 */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {visibleWidgets.map((w) => {
          const content = renderWidgetBody(w);
          if (!content) return null;
          const isOver = overWidgetId === w.id && dragWidgetId !== w.id;
          const isDragging = dragWidgetId === w.id;

          return (
            <div
              key={w.id}
              draggable={editMode}
              onDragStart={(e) => {
                if (!editMode) return;
                setDragWidgetId(w.id);
                e.dataTransfer.setData('text/plain', w.id);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(e) => {
                if (!editMode) return;
                e.preventDefault();
                if (overWidgetId !== w.id) setOverWidgetId(w.id);
              }}
              onDragLeave={() => {
                if (overWidgetId === w.id) setOverWidgetId(null);
              }}
              onDrop={(e) => {
                if (!editMode) return;
                e.preventDefault();
                const fromId = (e.dataTransfer.getData('text/plain') as WidgetId) || dragWidgetId;
                setDragWidgetId(null);
                setOverWidgetId(null);
                if (fromId) reorderWidgets(fromId, w.id);
              }}
              onDragEnd={() => {
                setDragWidgetId(null);
                setOverWidgetId(null);
              }}
              className={`col-span-1 ${SPAN_CLASS_MAP[w.span]} transition-all flex flex-col ${
                editMode ? 'rounded-xl ring-2 ring-dashed ring-indigo-300 bg-indigo-50/20 p-1.5 cursor-grab active:cursor-grabbing' : ''
              } ${isOver ? 'ring-indigo-600 bg-indigo-100/40 scale-[1.01]' : ''} ${isDragging ? 'opacity-40' : ''}`}
            >
              {/* 编辑模式卡片专属控制顶栏 */}
              {editMode && (
                <div className="mb-1.5 px-2.5 py-1.5 rounded-lg bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <GripVertical className="w-3.5 h-3.5 text-slate-400" />
                    <span>{w.title}</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {/* 宽度切换 */}
                    <div className="inline-flex rounded bg-slate-800 p-0.5">
                      {(
                        [
                          [4, '1/3'],
                          [5, '5/12'],
                          [6, '1/2'],
                          [7, '7/12'],
                          [12, '全宽'],
                        ] as Array<[WidgetSpan, string]>
                      ).map(([sp, lbl]) => (
                        <button
                          key={sp}
                          type="button"
                          onClick={() => changeWidgetSpan(w.id, sp)}
                          className={`px-1.5 py-0.5 rounded text-[10px] transition ${
                            w.span === sp ? 'bg-blue-600 text-white font-bold' : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>

                    {/* 高度切换（图表类卡片有效） */}
                    {!['action_strip', 'kpi_cards', 'reminders', 'hiring_table'].includes(w.id) && (
                      <div className="inline-flex rounded bg-slate-800 p-0.5">
                        {(
                          [
                            ['compact', '矮'],
                            ['normal', '中'],
                            ['tall', '高'],
                          ] as Array<[WidgetHeight, string]>
                        ).map(([ht, lbl]) => (
                          <button
                            key={ht}
                            type="button"
                            onClick={() => changeWidgetHeight(w.id, ht)}
                            className={`px-1.5 py-0.5 rounded text-[10px] transition ${
                              (w.height || 'normal') === ht ? 'bg-emerald-600 text-white font-bold' : 'text-slate-300 hover:text-white'
                            }`}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    )}

                    {/* 上下微调 + 隐藏 */}
                    <button type="button" onClick={() => moveWidgetByDelta(w.id, -1)} className="p-1 rounded bg-slate-800 hover:bg-slate-700" title="前移一位">
                      <ArrowUp className="w-3 h-3" />
                    </button>
                    <button type="button" onClick={() => moveWidgetByDelta(w.id, 1)} className="p-1 rounded bg-slate-800 hover:bg-slate-700" title="后移一位">
                      <ArrowDown className="w-3 h-3" />
                    </button>
                    <button type="button" onClick={() => toggleWidgetVisible(w.id)} className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-600/90 hover:bg-rose-600 text-[10px]" title="从看板隐藏此模块">
                      <EyeOff className="w-3 h-3" /> 隐藏
                    </button>
                  </div>
                </div>
              )}

              <div className="flex-1">{content}</div>
            </div>
          );
        })}
      </div>

      {/* 周报 / 月报生成弹窗 */}
      {showReportModal && summary && (
        <ReportModal summary={summary} periodLabel={periodLabelMap[filters.date_range] || '全周期'} onClose={() => setShowReportModal(false)} />
      )}

      {/* 侧滑下钻明细抽屉 */}
      {drilldownTitle && (
        <DrilldownDrawer
          title={drilldownTitle}
          subtitle={activePills.length > 0 ? `当前条件：${activePills.map((p) => p.label).join(' · ')}` : '全量数据明细'}
          candidates={drillCandidates}
          hiringRecords={rawDrillRecords}
          onClose={() => setDrilldownTitle(null)}
          onOpenReview={(cid) => {
            setDrilldownTitle(null);
            setReviewCandidateId(cid);
          }}
          onJumpToTalentPool={() =>
            onJumpToTalentPool({
              review_status: filters.review_status || undefined,
              source_platform: filters.source || undefined,
              stability: filters.stability || undefined,
            })
          }
        />
      )}

      {/* 左右分屏人工复核抽屉 */}
      {reviewCandidateId && (
        <ReviewDrawer candidateId={reviewCandidateId} jobs={jobs} onClose={() => setReviewCandidateId(null)} onSaved={() => loadAll()} />
      )}

      {/* 新增单条台账弹窗 */}
      {showAddModal && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleAddRecord} className="bg-white rounded-2xl max-w-lg w-full p-5 space-y-3 shadow-2xl border border-slate-200">
            <h3 className="font-bold text-slate-900">新增面试邀约记录</h3>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <input required placeholder="应聘者姓名*" value={newRec.candidate_name} onChange={(e) => setNewRec({ ...newRec, candidate_name: e.target.value })} className="border border-slate-300 rounded-lg px-2.5 py-1.5" />
              <input placeholder="应聘部门（如 QA部/工程部）" value={newRec.department} onChange={(e) => setNewRec({ ...newRec, department: e.target.value })} className="border border-slate-300 rounded-lg px-2.5 py-1.5" />
              <input placeholder="应聘职务" value={newRec.position} onChange={(e) => setNewRec({ ...newRec, position: e.target.value })} className="border border-slate-300 rounded-lg px-2.5 py-1.5" />
              <input type="date" value={newRec.interview_date} onChange={(e) => setNewRec({ ...newRec, interview_date: e.target.value })} className="border border-slate-300 rounded-lg px-2.5 py-1.5" />
              <input placeholder="招聘负责人" value={newRec.recruiter} onChange={(e) => setNewRec({ ...newRec, recruiter: e.target.value })} className="border border-slate-300 rounded-lg px-2.5 py-1.5" />
              <select value={newRec.result} onChange={(e) => setNewRec({ ...newRec, result: e.target.value })} className="border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white">
                <option value="初试">初试</option>
                <option value="复试">复试</option>
                <option value="录用">录用</option>
                <option value="入职">入职</option>
                <option value="爽约">爽约</option>
                <option value="淘汰">淘汰</option>
              </select>
              <input placeholder="联系电话" value={newRec.phone} onChange={(e) => setNewRec({ ...newRec, phone: e.target.value })} className="border border-slate-300 rounded-lg px-2.5 py-1.5" />
              <input placeholder="最高学历" value={newRec.education} onChange={(e) => setNewRec({ ...newRec, education: e.target.value })} className="border border-slate-300 rounded-lg px-2.5 py-1.5" />
            </div>
            <textarea placeholder="备注" value={newRec.notes} onChange={(e) => setNewRec({ ...newRec, notes: e.target.value })} className="w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-sm" rows={2} />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowAddModal(false)} className="px-3.5 py-1.5 text-sm rounded-lg border border-slate-300">取消</button>
              <button type="submit" className="px-4 py-1.5 text-sm rounded-lg bg-blue-600 text-white font-medium hover:bg-blue-700">保存</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

const ActionPill: React.FC<{
  icon: React.ReactNode;
  label: string;
  count: number;
  tone: 'blue' | 'amber' | 'rose' | 'slate';
  active: boolean;
  onClick: () => void;
}> = ({ icon, label, count, tone, active, onClick }) => {
  const styles = {
    blue: count > 0 ? 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100' : 'bg-slate-50 text-slate-500 border-slate-200',
    amber: count > 0 ? 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100' : 'bg-slate-50 text-slate-500 border-slate-200',
    rose: count > 0 ? 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100' : 'bg-slate-50 text-slate-500 border-slate-200',
    slate: count > 0 ? 'bg-slate-100 text-slate-800 border-slate-300 hover:bg-slate-200' : 'bg-slate-50 text-slate-500 border-slate-200',
  };
  return (
    <button onClick={onClick} className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border font-medium transition ${styles[tone]} ${active ? 'ring-2 ring-blue-400' : ''}`}>
      {icon}
      <span>{label}</span>
      <span className="font-bold tabular-nums">{count}</span>
    </button>
  );
};

const KpiCard: React.FC<{
  icon: React.ReactNode;
  label: string;
  value: string | number;
  sub: string;
  active?: boolean;
  tone?: 'default' | 'amber';
  onClick?: () => void;
}> = ({ icon, label, value, sub, active, tone = 'default', onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className={`text-left rounded-xl border p-4 shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md group ${
      active ? 'bg-blue-50/90 border-blue-500 ring-2 ring-blue-100' : tone === 'amber' ? 'bg-amber-50/70 border-amber-200 hover:border-amber-300' : 'bg-white border-slate-200/90 hover:border-blue-300'
    }`}
  >
    <div className="flex items-center justify-between">
      <span className="text-xs text-slate-500 font-medium">{label}</span>
      <div className="p-1.5 rounded-lg bg-slate-100/80 group-hover:bg-white transition">{icon}</div>
    </div>
    <div className="text-2xl font-bold text-slate-900 mt-2 tabular-nums tracking-tight">{value}</div>
    <div className="text-[11px] text-slate-500 mt-1 flex items-center justify-between gap-1">
      <span className="leading-snug">{sub}</span>
      <ArrowUpRight className="w-3 h-3 text-slate-400 opacity-0 group-hover:opacity-100 transition shrink-0" />
    </div>
  </button>
);
