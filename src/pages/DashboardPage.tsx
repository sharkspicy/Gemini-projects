import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Briefcase,
  Building2,
  Calendar,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Filter,
  ListFilter,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { EChartBox } from '../components/EChartBox';
import { DrilldownDrawer } from '../components/DrilldownDrawer';
import { ReviewDrawer } from '../components/ReviewDrawer';
import { useToast } from '../components/Toast';

export interface DashboardFilters {
  scope: 'all' | 'ats' | 'excel';
  date_range: 'all' | '30d' | '90d' | 'year';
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

interface Props {
  refreshTick: number;
  onJumpToReview: () => void;
  onJumpToTalentPool: (filters: { review_status?: string; source_platform?: string; stability?: string }) => void;
}

export const DashboardPage: React.FC<Props> = ({
  refreshTick,
  onJumpToReview,
  onJumpToTalentPool,
}) => {
  const { showToast } = useToast();
  const [filters, setFilters] = useState<DashboardFilters>(EMPTY_FILTERS);
  const [summary, setSummary] = useState<any>(null);
  const [jobs, setJobs] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);

  const [tableSearch, setTableSearch] = useState('');
  const [importMode, setImportMode] = useState<'append' | 'replace'>('append');
  const [importing, setImporting] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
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

  const activePills: Array<{ key: keyof DashboardFilters; label: string }> = [];
  if (filters.date_range !== 'all') {
    const map: Record<string, string> = { '30d': '近30天', '90d': '近90天', year: '今年' };
    activePills.push({ key: 'date_range', label: `时间：${map[filters.date_range]}` });
  }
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
  const monthlyTrend = summary?.monthlyTrend || [];
  const reminders = summary?.reminders || [];
  const availableDepts: string[] = summary?.availableDepartments || [];
  const availableSources: string[] = summary?.availableSources || [];
  const drillCandidates = summary?.drilldown?.candidates || [];
  const rawDrillRecords = summary?.drilldown?.hiringRecords || [];

  // 底部台账表直接同步看板的联动筛选结果，再叠加本地快速搜索
  const tableRecords = tableSearch.trim()
    ? rawDrillRecords.filter((r: any) =>
        `${r.candidate_name} ${r.position} ${r.department} ${r.phone} ${r.school} ${r.notes}`
          .toLowerCase()
          .includes(tableSearch.trim().toLowerCase())
      )
    : rawDrillRecords;

  const maxFunnelVal = Math.max(1, ...funnel.map((f) => f.value));

  return (
    <div className="space-y-5">
      {/* 顶部标题与全局控制条 */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">招聘数据看板</h1>
          <p className="text-xs text-slate-500 mt-1">
            点击任意 KPI 卡片或图表区块，全看板数据与底部台账自动交叉联动，支持侧滑抽屉下钻看人选原件
          </p>
        </div>

        {/* 全局视角与时间控制 */}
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
                  filters.scope === val
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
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
            <option value="30d">近 30 天</option>
            <option value="90d">近 90 天</option>
            <option value="year">今年以来</option>
          </select>

          <select
            value={filters.department}
            onChange={(e) => setFilters((f) => ({ ...f, department: e.target.value }))}
            className="text-xs border border-slate-200 bg-white rounded-lg px-2.5 py-2 text-slate-700 shadow-sm"
          >
            <option value="">全部部门</option>
            {availableDepts.map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>

          <select
            value={filters.source}
            onChange={(e) => setFilters((f) => ({ ...f, source: e.target.value }))}
            className="text-xs border border-slate-200 bg-white rounded-lg px-2.5 py-2 text-slate-700 shadow-sm"
          >
            <option value="">全部来源渠道</option>
            {availableSources.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </div>
      </div>

      {/* 联动筛选条件胶囊条 (Active Cross-Filter Pills) */}
      {activePills.length > 0 && (
        <div className="bg-blue-50/80 border border-blue-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1 font-semibold text-blue-800">
              <Filter className="w-3.5 h-3.5" /> 当前联动筛选：
            </span>
            {activePills.map((p) => (
              <span
                key={p.key}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white border border-blue-200 text-blue-800 font-medium shadow-sm"
              >
                {p.label}
                <button
                  onClick={() =>
                    setFilters((f) => ({ ...f, [p.key]: p.key === 'date_range' ? 'all' : '' }))
                  }
                  className="hover:text-rose-600"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
            <button
              onClick={resetFilters}
              className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900 ml-1"
            >
              <RotateCcw className="w-3 h-3" /> 重置全部
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setDrilldownTitle('当前联动筛选命中明细')}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-white border border-blue-300 text-blue-700 text-xs font-medium hover:bg-blue-100/60"
            >
              <ListFilter className="w-3.5 h-3.5" />
              查看明细抽屉 ({drillCandidates.length}人 / {rawDrillRecords.length}条台账)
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

      {/* Tier 1: 可点击下钻的 KPI 指标卡 */}
      <div className={`grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5 transition-opacity ${loading ? 'opacity-60' : ''}`}>
        <KpiCard
          icon={<Users className="w-4 h-4 text-blue-600" />}
          label="简历库总人数"
          value={kpi.totalCandidates ?? 0}
          sub={`已复核 ${kpi.verifiedCount ?? 0} 人`}
          onClick={() => setDrilldownTitle('简历库人选明细')}
        />
        <KpiCard
          icon={<AlertTriangle className="w-4 h-4 text-amber-500" />}
          label="待人工复核"
          value={kpi.pendingReviewCount ?? 0}
          sub="点击筛选待复核人选"
          active={filters.review_status === 'pending_review'}
          tone={kpi.pendingReviewCount > 0 ? 'amber' : 'default'}
          onClick={() => {
            toggleFilter('review_status', 'pending_review');
          }}
        />
        <KpiCard
          icon={<Building2 className="w-4 h-4 text-emerald-600" />}
          label="对标公司命中率"
          value={`${kpi.benchmarkHitRate ?? 0}%`}
          sub={`命中 ${kpi.benchmarkHitCount ?? 0} 人 · 点击筛选`}
          active={filters.benchmark_only === 'true'}
          onClick={() => toggleFilter('benchmark_only', 'true')}
        />
        <KpiCard
          icon={<Briefcase className="w-4 h-4 text-indigo-600" />}
          label="在招岗位 / HC"
          value={`${kpi.openJobsCount ?? 0} / ${kpi.totalHeadcount ?? 0}`}
          sub={filters.department ? `${filters.department} 开放需求` : '全部开放岗位'}
          onClick={() => setDrilldownTitle('当前筛选明细')}
        />
        <KpiCard
          icon={<FileSpreadsheet className="w-4 h-4 text-cyan-600" />}
          label="面试邀约台账"
          value={kpi.hiringRecordsCount ?? 0}
          sub={`面试累计 ${kpi.interviewTotal ?? 0} 人次`}
          onClick={() => setDrilldownTitle('面试邀约台账明细')}
        />
        <KpiCard
          icon={<CheckCircle2 className="w-4 h-4 text-rose-500" />}
          label="已入职 / 爽约"
          value={`${kpi.onboardCount ?? 0} / ${kpi.noShowCount ?? 0}`}
          sub="点击查看爽约记录"
          active={filters.stage === '爽约'}
          onClick={() => toggleFilter('stage', '爽约')}
        />
      </div>

      {/* Tier 2-A: 升级版转化率交互漏斗 + 部门堆叠联动柱状图 */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* 定制交互式漏斗（带相邻转化率与瓶颈预警） */}
        <div className="lg:col-span-5 bg-white rounded-xl border border-slate-200/90 p-5 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="font-semibold text-sm text-slate-900">全流程招聘转化漏斗</h2>
              <p className="text-[11px] text-slate-400">点击任意阶段可联动筛选与下钻</p>
            </div>
            {filters.stage && (
              <button
                onClick={() => setFilters((f) => ({ ...f, stage: '' }))}
                className="text-[11px] text-blue-600 hover:underline"
              >
                清除阶段筛选
              </button>
            )}
          </div>

          <div className="space-y-2.5">
            {funnel.map((step, idx) => {
              const pct = Math.max(6, Math.round((step.value / maxFunnelVal) * 100));
              const isSelected = filters.stage === step.key;
              const isBottleneck = step.conversionRate !== null && step.conversionRate < 35 && step.value > 0;
              const barColors = [
                'bg-slate-700',
                'bg-blue-600',
                'bg-indigo-500',
                'bg-violet-500',
                'bg-teal-500',
                'bg-emerald-600',
              ];
              return (
                <div key={step.key}>
                  {idx > 0 && step.conversionRate !== null && (
                    <div className="flex items-center gap-1.5 pl-24 mb-1 text-[11px]">
                      <ArrowDownRight className={`w-3 h-3 ${isBottleneck ? 'text-amber-600' : 'text-slate-400'}`} />
                      <span className={isBottleneck ? 'text-amber-700 font-semibold' : 'text-slate-500'}>
                        环节转化 {step.conversionRate}%
                        {isBottleneck ? ' · 转化偏低预警' : ''}
                      </span>
                    </div>
                  )}
                  <button
                    onClick={() => toggleFilter('stage', step.key)}
                    className={`w-full flex items-center gap-3 p-1.5 rounded-lg transition text-left ${
                      isSelected
                        ? 'bg-blue-50 ring-1 ring-blue-400'
                        : 'hover:bg-slate-50'
                    }`}
                  >
                    <span className="w-20 text-xs font-medium text-slate-700 shrink-0">{step.name}</span>
                    <div className="flex-1 h-7 bg-slate-100 rounded-md overflow-hidden relative">
                      <div
                        className={`h-full rounded-md transition-all duration-300 ${barColors[idx % barColors.length]} ${
                          filters.stage && !isSelected ? 'opacity-35' : 'opacity-90'
                        }`}
                        style={{ width: `${step.value === 0 ? 0 : pct}%` }}
                      />
                    </div>
                    <span className="w-12 text-right font-bold text-sm text-slate-900 tabular-nums shrink-0">
                      {step.value}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* 各部门面试进展（点击部门联动） */}
        <div className="lg:col-span-7 bg-white rounded-xl border border-slate-200/90 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-2">
            <div>
              <h2 className="font-semibold text-sm text-slate-900">各部门面试与录用统计</h2>
              <p className="text-[11px] text-slate-400">点击任意部门柱子，同步联动全看板与底部台账</p>
            </div>
            {filters.department && (
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 font-medium">
                已锁定：{filters.department}
              </span>
            )}
          </div>
          {deptStats.length === 0 ? (
            <div className="h-[270px] flex items-center justify-center text-sm text-slate-400">
              当前筛选条件下暂无部门面试数据
            </div>
          ) : (
            <EChartBox
              height={270}
              onChartClick={(params) => {
                if (params?.name) toggleFilter('department', params.name);
              }}
              option={{
                tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
                legend: { bottom: 0, textStyle: { fontSize: 11 } },
                grid: { top: 18, left: 36, right: 16, bottom: 38 },
                xAxis: {
                  type: 'category',
                  data: deptStats.map((d: any) => d.department),
                  axisLabel: { fontSize: 11, color: '#475569' },
                },
                yAxis: { type: 'value', splitLine: { lineStyle: { color: '#f1f5f9' } } },
                series: [
                  {
                    name: '初试',
                    type: 'bar',
                    stack: 'total',
                    barMaxWidth: 34,
                    data: deptStats.map((d: any) => ({
                      value: d.初试,
                      itemStyle: {
                        color: '#60a5fa',
                        opacity: filters.department && filters.department !== d.department ? 0.25 : 1,
                      },
                    })),
                  },
                  {
                    name: '复试',
                    type: 'bar',
                    stack: 'total',
                    barMaxWidth: 34,
                    data: deptStats.map((d: any) => ({
                      value: d.复试,
                      itemStyle: {
                        color: '#6366f1',
                        opacity: filters.department && filters.department !== d.department ? 0.25 : 1,
                      },
                    })),
                  },
                  {
                    name: '录用',
                    type: 'bar',
                    stack: 'total',
                    barMaxWidth: 34,
                    data: deptStats.map((d: any) => ({
                      value: d.录用,
                      itemStyle: {
                        color: '#2dd4bf',
                        opacity: filters.department && filters.department !== d.department ? 0.25 : 1,
                      },
                    })),
                  },
                  {
                    name: '入职',
                    type: 'bar',
                    stack: 'total',
                    barMaxWidth: 34,
                    data: deptStats.map((d: any) => ({
                      value: d.入职,
                      itemStyle: {
                        color: '#059669',
                        opacity: filters.department && filters.department !== d.department ? 0.25 : 1,
                      },
                    })),
                  },
                ],
              }}
            />
          )}
        </div>
      </div>

      {/* Tier 2-B: 渠道 + 稳定性 + 月度趋势（全部支持点击交叉联动） */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl border border-slate-200/90 p-5 shadow-sm">
          <div className="flex justify-between items-center mb-1">
            <h2 className="font-semibold text-sm text-slate-900">简历来源渠道分布</h2>
            <span className="text-[11px] text-slate-400">点击扇区联动</span>
          </div>
          {sourceDist.length === 0 ? (
            <div className="h-[220px] flex items-center justify-center text-xs text-slate-400">暂无渠道数据</div>
          ) : (
            <EChartBox
              height={220}
              onChartClick={(params) => {
                if (params?.name) toggleFilter('source', params.name);
              }}
              option={{
                tooltip: { trigger: 'item', formatter: '{b}: {c}人 ({d}%)' },
                legend: { bottom: 0, type: 'scroll', textStyle: { fontSize: 11 } },
                series: [
                  {
                    type: 'pie',
                    radius: ['46%', '72%'],
                    center: ['50%', '43%'],
                    label: { show: false },
                    data: sourceDist.map((item: any) => ({
                      ...item,
                      itemStyle: {
                        opacity: filters.source && filters.source !== item.name ? 0.25 : 1,
                      },
                    })),
                  },
                ],
              }}
            />
          )}
        </div>

        <div className="bg-white rounded-xl border border-slate-200/90 p-5 shadow-sm">
          <div className="flex justify-between items-center mb-1">
            <h2 className="font-semibold text-sm text-slate-900">人才稳定性分布（跳槽频率）</h2>
            <span className="text-[11px] text-slate-400">点击扇区联动</span>
          </div>
          {stabilityDist.length === 0 ? (
            <div className="h-[220px] flex items-center justify-center text-xs text-slate-400">暂无稳定性数据</div>
          ) : (
            <EChartBox
              height={220}
              onChartClick={(params) => {
                if (params?.name) toggleFilter('stability', params.name);
              }}
              option={{
                tooltip: { trigger: 'item', formatter: '{b}: {c}人 ({d}%)' },
                legend: { bottom: 0, type: 'scroll', textStyle: { fontSize: 11 } },
                series: [
                  {
                    type: 'pie',
                    radius: ['46%', '72%'],
                    center: ['50%', '43%'],
                    label: { show: false },
                    data: stabilityDist.map((item: any) => ({
                      ...item,
                      itemStyle: {
                        opacity: filters.stability && filters.stability !== item.name ? 0.25 : 1,
                      },
                    })),
                  },
                ],
              }}
            />
          )}
        </div>

        <div className="bg-white rounded-xl border border-slate-200/90 p-5 shadow-sm">
          <div className="flex justify-between items-center mb-1">
            <h2 className="font-semibold text-sm text-slate-900">月度面试邀约趋势</h2>
            <span className="text-[11px] text-slate-400">点击月份联动</span>
          </div>
          {monthlyTrend.length === 0 ? (
            <div className="h-[220px] flex items-center justify-center text-xs text-slate-400">暂无带日期的面试记录</div>
          ) : (
            <EChartBox
              height={220}
              onChartClick={(params) => {
                if (params?.name) toggleFilter('month', params.name);
              }}
              option={{
                tooltip: { trigger: 'axis' },
                grid: { top: 20, left: 32, right: 16, bottom: 26 },
                xAxis: { type: 'category', data: monthlyTrend.map((m: any) => m.month), axisLabel: { fontSize: 11 } },
                yAxis: { type: 'value', splitLine: { lineStyle: { color: '#f1f5f9' } } },
                series: [
                  {
                    type: 'line',
                    smooth: true,
                    symbolSize: 8,
                    itemStyle: { color: '#2563eb' },
                    areaStyle: { color: 'rgba(37, 99, 235, 0.12)' },
                    data: monthlyTrend.map((m: any) => m.count),
                  },
                ],
              }}
            />
          )}
        </div>
      </div>

      {/* 近期跟进提醒 */}
      {reminders.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200/90 p-4 shadow-sm">
          <h2 className="font-semibold text-sm text-slate-800 mb-2.5 flex items-center gap-2">
            <Calendar className="w-4 h-4 text-blue-600" />
            近期候选人跟进提醒
          </h2>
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
                <span className="font-medium px-2 py-0.5 rounded bg-blue-100 text-blue-700 shrink-0 tabular-nums">
                  {r.next_followup_date}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Tier 3: 与看板全域同步的《招聘面试邀约统计表》台账 */}
      <div className="bg-white rounded-xl border border-slate-200/90 p-5 shadow-sm space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-semibold text-slate-900 text-sm">《招聘面试邀约统计表》联动台账</h2>
              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[11px] font-medium tabular-nums">
                当前匹配 {tableRecords.length} 条
              </span>
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              随上方看板筛选自动同步 · 支持直接导入你的《招聘面试邀约统计表-宁俊基.xlsx》与标准导出
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={tableSearch}
              onChange={(e) => setTableSearch(e.target.value)}
              placeholder="台账内快速搜姓名/岗位/电话..."
              className="border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs w-48"
            />
            <select
              value={importMode}
              onChange={(e) => setImportMode(e.target.value as any)}
              className="text-xs border border-slate-200 rounded-lg px-2 py-1.5 bg-white"
            >
              <option value="append">追加导入</option>
              <option value="replace">覆盖旧表</option>
            </select>
            <input ref={fileRef} type="file" accept=".xlsx,.xls" className="hidden" onChange={handleImportExcel} />
            <button
              onClick={() => fileRef.current?.click()}
              disabled={importing}
              className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" />
              {importing ? '导入中...' : '导入 Excel'}
            </button>
            <button
              onClick={async () => {
                try {
                  const r = await api.syncHiringToPool();
                  showToast(
                    `同步完成：新沉淀 ${r.created} 位历史面试人选至简历库（跳过已存在 ${r.skipped} 人）`,
                    'success'
                  );
                  await loadAll();
                } catch (e: any) {
                  showToast(e.message, 'error');
                }
              }}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-purple-200 text-purple-700 bg-purple-50 text-xs font-medium hover:bg-purple-100"
              title="将台账中尚未入库的历史面试人选一键沉淀到「本地简历库」，后续上传新简历撞单自动预警"
            >
              沉淀至简历库
            </button>
            <button
              onClick={() => setShowAddModal(true)}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-700 text-xs font-medium hover:bg-slate-50"
            >
              <Plus className="w-3.5 h-3.5" /> 新增
            </button>
            <a
              href="/api/dashboard/hiring-records/export"
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-200 text-emerald-700 bg-emerald-50 text-xs font-medium hover:bg-emerald-100"
            >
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
                    {activePills.length > 0
                      ? '当前联动筛选条件下暂无台账记录，可点击顶部「重置全部」查看全量数据'
                      : '暂无台账记录，点击右上角「导入 Excel」即可导入你的《招聘面试邀约统计表》'}
                  </td>
                </tr>
              ) : (
                tableRecords.map((r: any) => (
                  <tr key={r.id} className="hover:bg-slate-50/80">
                    <td className="px-3 py-2 whitespace-nowrap tabular-nums text-slate-600">{r.interview_date || '-'}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{r.recruiter || '-'}</td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <button
                        onClick={() => toggleFilter('department', r.department)}
                        className="font-medium text-slate-700 hover:text-blue-600 hover:underline"
                        title="点击按该部门联动看板"
                      >
                        {r.department}
                      </button>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">{r.position}</td>
                    <td className="px-3 py-2 whitespace-nowrap font-medium text-slate-900">{r.candidate_name}</td>
                    <td className="px-3 py-2 whitespace-nowrap tabular-nums">{r.gender} {r.age}</td>
                    <td className="px-3 py-2 max-w-[170px] truncate" title={`${r.education} ${r.school} ${r.major}`}>
                      {r.education} {r.school}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap tabular-nums">{r.phone}</td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                        /入职/.test(r.result) ? 'bg-emerald-100 text-emerald-700' :
                        /录用/.test(r.result) ? 'bg-blue-100 text-blue-700' :
                        /复试/.test(r.result) ? 'bg-indigo-100 text-indigo-700' :
                        /爽约|淘汰/.test(r.result) ? 'bg-rose-100 text-rose-700' :
                        'bg-slate-100 text-slate-700'
                      }`}>{r.result}</span>
                    </td>
                    <td className="px-3 py-2 max-w-[150px] truncate text-slate-500" title={r.notes}>{r.notes}</td>
                    <td className="px-3 py-2">
                      <button
                        onClick={async () => {
                          await api.deleteHiringRecord(r.id);
                          showToast('已删除该条台账记录', 'info');
                          loadAll();
                        }}
                        className="text-slate-400 hover:text-rose-600"
                        title="删除"
                      >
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

      {/* 侧滑下钻明细抽屉 */}
      {drilldownTitle && (
        <DrilldownDrawer
          title={drilldownTitle}
          subtitle={
            activePills.length > 0
              ? `当前条件：${activePills.map((p) => p.label).join(' · ')}`
              : '全量数据明细（可点击人选直接进入左右分屏复核）'
          }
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

      {/* 左右分屏人工复核抽屉（直接从看板下钻打开，不丢上下文） */}
      {reviewCandidateId && (
        <ReviewDrawer
          candidateId={reviewCandidateId}
          jobs={jobs}
          onClose={() => setReviewCandidateId(null)}
          onSaved={() => loadAll()}
        />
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
      active
        ? 'bg-blue-50/90 border-blue-500 ring-2 ring-blue-100'
        : tone === 'amber'
          ? 'bg-amber-50/70 border-amber-200 hover:border-amber-300'
          : 'bg-white border-slate-200/90 hover:border-blue-300'
    }`}
  >
    <div className="flex items-center justify-between">
      <span className="text-xs text-slate-500 font-medium">{label}</span>
      <div className="p-1.5 rounded-lg bg-slate-100/80 group-hover:bg-white transition">{icon}</div>
    </div>
    <div className="text-2xl font-bold text-slate-900 mt-2 tabular-nums tracking-tight">{value}</div>
    <div className="text-[11px] text-slate-500 mt-1 flex items-center justify-between">
      <span className="truncate">{sub}</span>
      <ArrowUpRight className="w-3 h-3 text-slate-400 opacity-0 group-hover:opacity-100 transition shrink-0" />
    </div>
  </button>
);
