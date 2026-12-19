import React, { useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  Briefcase,
  Building2,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Filter,
  History,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Plus,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { ReviewDrawer } from '../components/ReviewDrawer';
import { useToast } from '../components/Toast';
import {
  COMMON_CERTIFICATES,
  EDUCATION_LEVELS,
  PCB_PROCESSES_OPTIONS,
  PCB_PRODUCTS_OPTIONS,
} from '../../shared/types';

interface Props {
  refreshTick: number;
  initialFilters?: { review_status?: string; source_platform?: string; stability?: string; stamp?: number };
  onClearInitialFilters?: () => void;
  onDataChanged: () => void;
  onJumpToUpload: () => void;
  onJumpToJob: (jobId: string) => void;
}

interface FacetState {
  q: string;
  review: string;
  source: string;
  edu: string;
  stability: string;
  benchmarkOnly: boolean;
  fullTimeOnly: boolean;
  hideBlacklisted: boolean;
  hideHistorical: boolean;
  minSalary: string;
  maxSalary: string;
  minYears: string;
  maxYears: string;
  minAge: string;
  maxAge: string;
  selectedCerts: string[];
  selectedProcesses: string[];
  selectedProducts: string[];
}

const DEFAULT_FACETS: FacetState = {
  q: '',
  review: 'all',
  source: 'all',
  edu: 'all',
  stability: 'all',
  benchmarkOnly: false,
  fullTimeOnly: false,
  hideBlacklisted: true,
  hideHistorical: false,
  minSalary: '',
  maxSalary: '',
  minYears: '',
  maxYears: '',
  minAge: '',
  maxAge: '',
  selectedCerts: [],
  selectedProcesses: [],
  selectedProducts: [],
};

interface SavedPreset {
  id: string;
  name: string;
  builtin?: boolean;
  facets: Partial<FacetState>;
}

const BUILTIN_PRESETS: SavedPreset[] = [
  { id: 'all', name: '全部人才', builtin: true, facets: { ...DEFAULT_FACETS } },
  {
    id: 'bench_stable',
    name: '高稳对标大牛',
    builtin: true,
    facets: { ...DEFAULT_FACETS, benchmarkOnly: true, stability: '极稳(≥3年/跳)' },
  },
  {
    id: 'rd_degree',
    name: '研发统招本科池',
    builtin: true,
    facets: { ...DEFAULT_FACETS, fullTimeOnly: true, edu: '本科' },
  },
  {
    id: 'certified',
    name: '持证专业人才',
    builtin: true,
    facets: { ...DEFAULT_FACETS, selectedCerts: ['低压电工证'] },
  },
  {
    id: 'pending',
    name: '待复核速清',
    builtin: true,
    facets: { ...DEFAULT_FACETS, review: 'pending_review' },
  },
];

const PRESET_STORAGE_KEY = 'xtools_talent_pool_presets_v1';

export const TalentPoolPage: React.FC<Props> = ({
  refreshTick,
  initialFilters,
  onClearInitialFilters,
  onDataChanged,
  onJumpToUpload,
  onJumpToJob,
}) => {
  const { showToast } = useToast();
  const [allCandidates, setAllCandidates] = useState<any[]>([]);
  const [jobs, setJobs] = useState<any[]>([]);
  const [benchmarks, setBenchmarks] = useState<any[]>([]);

  const [facets, setFacets] = useState<FacetState>({
    ...DEFAULT_FACETS,
    review: initialFilters?.review_status || 'all',
    source: initialFilters?.source_platform || 'all',
    stability: initialFilters?.stability || 'all',
  });
  const [showAdvanced, setShowAdvanced] = useState(true);
  const [viewMode, setViewMode] = useState<'card' | 'table'>('card');

  const [customPresets, setCustomPresets] = useState<SavedPreset[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(PRESET_STORAGE_KEY) || '[]');
    } catch {
      return [];
    }
  });
  const [activePresetId, setActivePresetId] = useState<string>('all');

  useEffect(() => {
    if (initialFilters?.stamp) {
      setFacets({
        ...DEFAULT_FACETS,
        review: initialFilters.review_status || 'all',
        source: initialFilters.source_platform || 'all',
        stability: initialFilters.stability || 'all',
      });
      setActivePresetId('');
    }
  }, [initialFilters?.stamp]);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [targetJobId, setTargetJobId] = useState('');
  const [useAiScore, setUseAiScore] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [activeCandidateId, setActiveCandidateId] = useState<string | null>(null);

  const load = async () => {
    const [cRes, jRes, bRes] = await Promise.all([
      api.getCandidates(),
      api.getJobs(),
      api.getBenchmarks(),
    ]);
    setAllCandidates(cRes.candidates || []);
    const jList = jRes.jobs || [];
    setJobs(jList);
    setBenchmarks(bRes.benchmarks || []);
    if (!targetJobId && jList.length > 0) setTargetJobId(jList[0].id);
  };

  useEffect(() => {
    load();
  }, [refreshTick]);

  // 预计算每个候选人命中的对标公司（用于实时分面计数和徽章展示）
  const benchmarkMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of allCandidates) {
      const compText = (c.work_experience || []).map((w: any) => w.company || '').join(' ').toLowerCase();
      for (const b of benchmarks) {
        const names = [b.name, ...(b.aliases || [])].filter((x: string) => x && x.length >= 2);
        if (names.some((n: string) => compText.includes(n.toLowerCase()))) {
          map.set(c.id, b.name);
          break;
        }
      }
    }
    return map;
  }, [allCandidates, benchmarks]);

  // 实时分面统计（Faceted Counts）
  const facetCounts = useMemo(() => {
    const certCounts: Record<string, number> = {};
    const procCounts: Record<string, number> = {};
    const prodCounts: Record<string, number> = {};
    let benchCount = 0;
    let fullTimeCount = 0;
    let histCount = 0;
    let blackCount = 0;

    for (const c of allCandidates) {
      if (benchmarkMap.has(c.id)) benchCount++;
      if (c.is_full_time === true) fullTimeCount++;
      if (c.historical_interview) histCount++;
      if (c.is_blacklisted) blackCount++;
      for (const cert of c.certificates || []) certCounts[cert] = (certCounts[cert] || 0) + 1;
      for (const p of c.pcb_processes || []) procCounts[p] = (procCounts[p] || 0) + 1;
      for (const p of c.pcb_products || []) prodCounts[p] = (prodCounts[p] || 0) + 1;
    }

    return { certCounts, procCounts, prodCounts, benchCount, fullTimeCount, histCount, blackCount };
  }, [allCandidates, benchmarkMap]);

  // 执行多维分面过滤
  const candidates = useMemo(() => {
    return allCandidates.filter((c) => {
      if (facets.q.trim()) {
        const kw = facets.q.trim().toLowerCase();
        const hay = [
          c.name, c.phone, c.wechat, c.target_position, c.school, c.major,
          (c.skills || []).join(' '), (c.certificates || []).join(' '),
          (c.pcb_products || []).join(' '), (c.pcb_processes || []).join(' '),
          (c.work_experience || []).map((w: any) => `${w.company} ${w.title}`).join(' '),
          c.notes,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      if (facets.review !== 'all' && c.review_status !== facets.review) return false;
      if (facets.source !== 'all' && c.source_platform !== facets.source) return false;
      if (facets.edu !== 'all' && c.education_level !== facets.edu) return false;
      if (facets.stability !== 'all' && c.stability_info?.level !== facets.stability) return false;
      if (facets.benchmarkOnly && !benchmarkMap.has(c.id)) return false;
      if (facets.fullTimeOnly && c.is_full_time !== true) return false;
      if (facets.hideBlacklisted && c.is_blacklisted) return false;
      if (facets.hideHistorical && c.historical_interview) return false;

      // 区间滑块/范围过滤
      if (facets.minSalary !== '' && (c.expected_salary_min ?? 0) < Number(facets.minSalary)) return false;
      if (facets.maxSalary !== '' && (c.expected_salary_min ?? 999) > Number(facets.maxSalary)) return false;
      if (facets.minYears !== '' && (c.work_years ?? 0) < Number(facets.minYears)) return false;
      if (facets.maxYears !== '' && (c.work_years ?? 99) > Number(facets.maxYears)) return false;
      if (facets.minAge !== '' && (c.age ?? 0) < Number(facets.minAge)) return false;
      if (facets.maxAge !== '' && (c.age ?? 99) > Number(facets.maxAge)) return false;

      // 多选分面标签（同类 OR 匹配）
      if (facets.selectedCerts.length > 0) {
        const cCerts = c.certificates || [];
        if (!facets.selectedCerts.some((x) => cCerts.includes(x))) return false;
      }
      if (facets.selectedProcesses.length > 0) {
        const cProcs = c.pcb_processes || [];
        if (!facets.selectedProcesses.some((x) => cProcs.includes(x))) return false;
      }
      if (facets.selectedProducts.length > 0) {
        const cProds = c.pcb_products || [];
        if (!facets.selectedProducts.some((x) => cProds.includes(x))) return false;
      }

      return true;
    });
  }, [allCandidates, facets, benchmarkMap]);

  const toggleFacetArray = (key: 'selectedCerts' | 'selectedProcesses' | 'selectedProducts', val: string) => {
    setActivePresetId('');
    setFacets((prev) => {
      const list = prev[key];
      return {
        ...prev,
        [key]: list.includes(val) ? list.filter((x) => x !== val) : [...list, val],
      };
    });
  };

  const applyPreset = (p: SavedPreset) => {
    setActivePresetId(p.id);
    setFacets({ ...DEFAULT_FACETS, ...p.facets });
    onClearInitialFilters?.();
  };

  const saveCurrentAsPreset = () => {
    const name = window.prompt('给当前筛选组合起个名字（如：深圳压合高稳池）：');
    if (!name?.trim()) return;
    const next: SavedPreset[] = [
      ...customPresets,
      { id: `custom_${Date.now()}`, name: name.trim(), facets: { ...facets } },
    ];
    setCustomPresets(next);
    localStorage.setItem(PRESET_STORAGE_KEY, JSON.stringify(next));
    setActivePresetId(next[next.length - 1].id);
    showToast(`已保存快捷筛选方案「${name.trim()}」`, 'success');
  };

  const deletePreset = (id: string) => {
    const next = customPresets.filter((p) => p.id !== id);
    setCustomPresets(next);
    localStorage.setItem(PRESET_STORAGE_KEY, JSON.stringify(next));
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleSelectAll = () => {
    if (selectedIds.length === candidates.length) setSelectedIds([]);
    else setSelectedIds(candidates.map((c) => c.id));
  };

  const handlePushToJob = async () => {
    if (!targetJobId || selectedIds.length === 0) return;
    setPushing(true);
    try {
      const res = await api.scoreJobCandidates(targetJobId, selectedIds, useAiScore);
      const jobName = jobs.find((j) => j.id === targetJobId)?.title || '目标岗位';
      showToast(`已将 ${res.count} 位候选人推送至「${jobName}」并完成 10 维适配度打分`, 'success');
      setSelectedIds([]);
      await load();
      onDataChanged();
    } catch (e: any) {
      showToast(e.message, 'error');
    } finally {
      setPushing(false);
    }
  };

  const handleBatchDelete = async () => {
    if (selectedIds.length === 0) return;
    if (!confirm(`确定批量删除选中的 ${selectedIds.length} 位候选人吗？（删除前系统会自动创建本地快照以便回滚）`)) return;
    await api.batchDeleteCandidates(selectedIds);
    showToast(`已删除 ${selectedIds.length} 位候选人（删除前已自动快照备份）`, 'info');
    setSelectedIds([]);
    await load();
    onDataChanged();
  };

  const jobMap = new Map(jobs.map((j) => [j.id, j]));
  const allCertOptions = Array.from(new Set([...COMMON_CERTIFICATES, ...Object.keys(facetCounts.certCounts)]));

  return (
    <div className="space-y-4">
      {/* 顶部标题 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">本地简历库（高级分面筛选与人才池）</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            每个筛选标签实时显示库内命中人数 · 支持保存常用猎头筛选方案 · 一键批量推送至岗位打分
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={onJumpToUpload}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700"
          >
            <Upload className="w-3.5 h-3.5" />
            上传/解析新简历
          </button>
          <a
            href="/api/candidates/export"
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-700 text-xs font-medium hover:bg-emerald-100"
          >
            <Download className="w-3.5 h-3.5" />
            导出 Excel
          </a>
          <a
            href="/api/candidates/export?desensitize=true"
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-indigo-300 bg-indigo-50 text-indigo-700 text-xs font-medium hover:bg-indigo-100"
          >
            <Download className="w-3.5 h-3.5" />
            导出脱敏版
          </a>
        </div>
      </div>

      {/* 快捷筛选方案条（内置 + 自定义保存） */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="inline-flex items-center gap-1 text-slate-500 font-medium">
          <Bookmark className="w-3.5 h-3.5 text-blue-600" /> 快捷筛选方案：
        </span>
        {[...BUILTIN_PRESETS, ...customPresets].map((p) => {
          const active = activePresetId === p.id;
          return (
            <div
              key={p.id}
              className={`inline-flex items-center gap-1 rounded-full border transition ${
                active
                  ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-blue-300'
              }`}
            >
              <button onClick={() => applyPreset(p)} className="px-3 py-1 font-medium">
                {p.name}
              </button>
              {!p.builtin && (
                <button
                  onClick={() => deletePreset(p.id)}
                  className="pr-2 opacity-60 hover:opacity-100"
                  title="删除自定义方案"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          );
        })}
        <button
          onClick={saveCurrentAsPreset}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-dashed border-blue-300 text-blue-700 hover:bg-blue-50 font-medium"
        >
          <Plus className="w-3 h-3" /> 保存当前条件
        </button>
      </div>

      {/* 高级分面筛选面板 */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-3">
        {/* 第一行：主搜索 + 常规下拉 + 展开收起 */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              value={facets.q}
              onChange={(e) => {
                setActivePresetId('');
                setFacets({ ...facets, q: e.target.value });
              }}
              placeholder="实时检索：姓名、对标公司、技能(CAM/压合/电工证)、院校、电话..."
              className="w-full border border-slate-300 rounded-lg pl-9 pr-3 py-1.5 text-sm"
            />
          </div>
          <select value={facets.review} onChange={(e) => setFacets({ ...facets, review: e.target.value })} className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white">
            <option value="all">全部复核态</option>
            <option value="verified">已复核</option>
            <option value="pending_review">待人工复核</option>
          </select>
          <select value={facets.source} onChange={(e) => setFacets({ ...facets, source: e.target.value })} className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white">
            <option value="all">全部渠道</option>
            <option value="BOSS直聘">BOSS直聘</option>
            <option value="猎聘">猎聘</option>
            <option value="PCB人才网">PCB人才网</option>
            <option value="内推">内推</option>
            <option value="其他">其他</option>
          </select>
          <select value={facets.edu} onChange={(e) => setFacets({ ...facets, edu: e.target.value })} className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white">
            <option value="all">全部学历</option>
            {EDUCATION_LEVELS.filter((e) => e !== '不限').map((e) => <option key={e} value={e}>{e}</option>)}
          </select>
          <select value={facets.stability} onChange={(e) => setFacets({ ...facets, stability: e.target.value })} className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white">
            <option value="all">全部稳定性</option>
            <option value="极稳(≥3年/跳)">极稳(≥3年/跳)</option>
            <option value="较稳(2~3年/跳)">较稳(2~3年/跳)</option>
            <option value="偏频繁(1~2年/跳)">偏频繁(1~2年/跳)</option>
            <option value="高风险(一年一跳)">高风险(一年一跳)</option>
          </select>

          <button
            onClick={() => setShowAdvanced((v) => !v)}
            className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border text-xs font-medium ${
              showAdvanced ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            分面筛选
          </button>

          <button
            onClick={() => {
              setFacets(DEFAULT_FACETS);
              setActivePresetId('all');
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-slate-500 hover:text-slate-900"
          >
            <RotateCcw className="w-3.5 h-3.5" /> 重置
          </button>

          <div className="flex border border-slate-300 rounded-lg overflow-hidden ml-auto">
            <button
              onClick={() => setViewMode('card')}
              className={`p-1.5 ${viewMode === 'card' ? 'bg-blue-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}
              title="卡片缩略图视图"
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
            <button
              onClick={() => setViewMode('table')}
              className={`p-1.5 ${viewMode === 'table' ? 'bg-blue-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}
              title="紧凑表格视图"
            >
              <List className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 展开区域：带实时人数的开关 + 数值区间 + 制程/证书/产品分面标签 */}
        {showAdvanced && (
          <div className="pt-3 border-t border-slate-100 space-y-3 text-xs">
            {/* 快速布尔过滤开关 + 数值区间 */}
            <div className="flex flex-wrap items-center gap-2">
              <ToggleChip
                active={facets.benchmarkOnly}
                onClick={() => setFacets({ ...facets, benchmarkOnly: !facets.benchmarkOnly })}
                label="仅看对标厂"
                count={facetCounts.benchCount}
                tone="emerald"
              />
              <ToggleChip
                active={facets.fullTimeOnly}
                onClick={() => setFacets({ ...facets, fullTimeOnly: !facets.fullTimeOnly })}
                label="仅看统招全日制"
                count={facetCounts.fullTimeCount}
                tone="blue"
              />
              <ToggleChip
                active={facets.hideHistorical}
                onClick={() => setFacets({ ...facets, hideHistorical: !facets.hideHistorical })}
                label="隐藏曾面试过"
                count={facetCounts.histCount}
                tone="purple"
              />
              <ToggleChip
                active={facets.hideBlacklisted}
                onClick={() => setFacets({ ...facets, hideBlacklisted: !facets.hideBlacklisted })}
                label="隐藏黑名单"
                count={facetCounts.blackCount}
                tone="rose"
              />

              <div className="flex flex-wrap items-center gap-2 ml-auto">
                <RangeInput
                  label="月薪(K)"
                  minVal={facets.minSalary}
                  maxVal={facets.maxSalary}
                  onMin={(v) => setFacets({ ...facets, minSalary: v })}
                  onMax={(v) => setFacets({ ...facets, maxSalary: v })}
                />
                <RangeInput
                  label="工龄(年)"
                  minVal={facets.minYears}
                  maxVal={facets.maxYears}
                  onMin={(v) => setFacets({ ...facets, minYears: v })}
                  onMax={(v) => setFacets({ ...facets, maxYears: v })}
                />
                <RangeInput
                  label="年龄(岁)"
                  minVal={facets.minAge}
                  maxVal={facets.maxAge}
                  onMin={(v) => setFacets({ ...facets, minAge: v })}
                  onMax={(v) => setFacets({ ...facets, maxAge: v })}
                />
              </div>
            </div>

            {/* 制程分面（带实时人数） */}
            <div className="flex items-start gap-2">
              <span className="text-slate-500 font-medium w-16 shrink-0 pt-1">制程模块：</span>
              <div className="flex flex-wrap gap-1.5">
                {PCB_PROCESSES_OPTIONS.map((p) => {
                  const count = facetCounts.procCounts[p] || 0;
                  const on = facets.selectedProcesses.includes(p);
                  return (
                    <button
                      key={p}
                      onClick={() => toggleFacetArray('selectedProcesses', p)}
                      className={`px-2 py-0.5 rounded-md border transition inline-flex items-center gap-1 ${
                        on
                          ? 'bg-teal-600 text-white border-teal-600'
                          : count > 0
                            ? 'bg-slate-50 text-slate-700 border-slate-200 hover:border-teal-400'
                            : 'bg-slate-50/40 text-slate-400 border-slate-100'
                      }`}
                    >
                      <span>{p}</span>
                      <span className={`text-[10px] tabular-nums ${on ? 'text-teal-100' : 'text-slate-400'}`}>
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 证书分面（带实时人数） */}
            <div className="flex items-start gap-2">
              <span className="text-slate-500 font-medium w-16 shrink-0 pt-1">持有证书：</span>
              <div className="flex flex-wrap gap-1.5">
                {allCertOptions.map((cert) => {
                  const count = facetCounts.certCounts[cert] || 0;
                  const on = facets.selectedCerts.includes(cert);
                  return (
                    <button
                      key={cert}
                      onClick={() => toggleFacetArray('selectedCerts', cert)}
                      className={`px-2 py-0.5 rounded-md border transition inline-flex items-center gap-1 ${
                        on
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : count > 0
                            ? 'bg-slate-50 text-slate-700 border-slate-200 hover:border-indigo-400'
                            : 'bg-slate-50/40 text-slate-400 border-slate-100'
                      }`}
                    >
                      <span>{cert}</span>
                      <span className={`text-[10px] tabular-nums ${on ? 'text-indigo-100' : 'text-slate-400'}`}>
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* PCB产品分面（带实时人数） */}
            <div className="flex items-start gap-2">
              <span className="text-slate-500 font-medium w-16 shrink-0 pt-1">PCB产品：</span>
              <div className="flex flex-wrap gap-1.5">
                {PCB_PRODUCTS_OPTIONS.map((p) => {
                  const count = facetCounts.prodCounts[p] || 0;
                  const on = facets.selectedProducts.includes(p);
                  return (
                    <button
                      key={p}
                      onClick={() => toggleFacetArray('selectedProducts', p)}
                      className={`px-2 py-0.5 rounded-md border transition inline-flex items-center gap-1 ${
                        on
                          ? 'bg-blue-600 text-white border-blue-600'
                          : count > 0
                            ? 'bg-slate-50 text-slate-700 border-slate-200 hover:border-blue-400'
                            : 'bg-slate-50/40 text-slate-400 border-slate-100'
                      }`}
                    >
                      <span>{p}</span>
                      <span className={`text-[10px] tabular-nums ${on ? 'text-blue-100' : 'text-slate-400'}`}>
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 批量操作条：推送至岗位打分 + 批量删除 */}
      <div className="bg-gradient-to-r from-blue-50 to-indigo-50 rounded-xl border border-blue-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 text-sm">
          <label className="flex items-center gap-1.5 cursor-pointer font-medium text-slate-800">
            <input
              type="checkbox"
              checked={candidates.length > 0 && selectedIds.length === candidates.length}
              onChange={toggleSelectAll}
            />
            全选当前命中 ({selectedIds.length} / {candidates.length} 人)
          </label>
          {selectedIds.length > 0 && (
            <button
              onClick={handleBatchDelete}
              className="inline-flex items-center gap-1 text-xs text-rose-600 hover:text-rose-800 font-medium"
            >
              <Trash2 className="w-3.5 h-3.5" /> 批量删除
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={targetJobId}
            onChange={(e) => setTargetJobId(e.target.value)}
            className="border border-blue-300 rounded-lg px-3 py-1.5 text-xs bg-white min-w-[200px]"
          >
            <option value="">选择目标岗位...</option>
            {jobs.map((j) => (
              <option key={j.id} value={j.id}>
                {j.title}（{j.department}）
              </option>
            ))}
          </select>

          <label className="flex items-center gap-1 text-xs text-slate-700 cursor-pointer">
            <input type="checkbox" checked={useAiScore} onChange={(e) => setUseAiScore(e.target.checked)} />
            <Sparkles className="w-3.5 h-3.5 text-purple-600" />
            DeepSeek 语义加评
          </label>

          <button
            onClick={handlePushToJob}
            disabled={pushing || selectedIds.length === 0 || !targetJobId}
            className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" />
            {pushing ? '算分推送中...' : `推送至岗位打分 (${selectedIds.length})`}
          </button>
        </div>
      </div>

      {/* 卡片缩略图视图 / 紧凑表格视图 */}
      {candidates.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-12 text-center space-y-2">
          <div className="text-slate-500 text-sm">当前筛选条件下暂无匹配人选</div>
          <button
            onClick={() => {
              setFacets(DEFAULT_FACETS);
              setActivePresetId('all');
            }}
            className="text-xs text-blue-600 hover:underline font-medium"
          >
            清空筛选条件，查看全部 {allCandidates.length} 位候选人
          </button>
        </div>
      ) : viewMode === 'card' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {candidates.map((c) => {
            const checked = selectedIds.includes(c.id);
            const latest = c.work_experience?.[0];
            const benchName = benchmarkMap.get(c.id);
            return (
              <div
                key={c.id}
                className={`bg-white rounded-xl border p-4 shadow-sm flex flex-col justify-between gap-3 transition ${
                  checked ? 'border-blue-500 ring-2 ring-blue-100' : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex gap-3">
                  <div className="flex flex-col items-center gap-2 shrink-0">
                    <input type="checkbox" checked={checked} onChange={() => toggleSelect(c.id)} className="w-4 h-4 cursor-pointer" />
                    <ResumeThumb
                      filePath={c.file_path}
                      fileType={c.file_type}
                      fileName={c.file_name}
                      onPreview={() => setActiveCandidateId(c.id)}
                    />
                  </div>

                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex items-center justify-between gap-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <button
                          onClick={() => setActiveCandidateId(c.id)}
                          className="font-bold text-base text-slate-900 hover:text-blue-600 truncate"
                        >
                          {c.name}
                        </button>
                        {c.is_blacklisted && (
                          <span title={`慎用：${c.blacklist_reason}`}>
                            <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
                          </span>
                        )}
                      </div>
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 ${
                        c.review_status === 'verified' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800'
                      }`}>
                        {c.review_status === 'verified' ? '已复核' : '待复核'}
                      </span>
                    </div>

                    <div className="text-xs text-slate-600 truncate font-medium">
                      {c.target_position || '目标岗位待补'} · {c.target_city || c.current_city || '城市未知'}
                    </div>

                    <div className="text-[11px] text-slate-500 flex flex-wrap gap-x-2 gap-y-0.5 tabular-nums">
                      <span>{c.education_level || '学历未知'}{c.is_full_time === true ? '(统招)' : ''}</span>
                      <span>· {c.age ? `${c.age}岁` : '年龄未知'}</span>
                      <span>· {c.work_years !== null ? `${c.work_years}年` : '工龄未知'}</span>
                      <span>· {c.expected_salary_min ? `${c.expected_salary_min}-${c.expected_salary_max ?? c.expected_salary_min}K` : c.expected_salary_text || '薪资待核'}</span>
                    </div>

                    {latest && (
                      <div className="text-[11px] text-slate-600 bg-slate-50 px-2 py-1 rounded truncate" title={`${latest.company} · ${latest.title}`}>
                        🏢 {latest.company} · {latest.title}
                      </div>
                    )}

                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {benchName && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-medium">
                          <Building2 className="w-3 h-3" /> {benchName.replace(/股份有限公司|有限公司/g, '')}
                        </span>
                      )}
                      {c.historical_interview && (
                        <span
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-purple-100 text-purple-800 text-[10px] font-medium"
                          title={c.historical_interview}
                        >
                          <History className="w-3 h-3" /> 曾面过
                        </span>
                      )}
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px]">{c.source_platform}</span>
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                        c.stability_info?.level?.includes('极稳') ? 'bg-emerald-100 text-emerald-700' :
                        c.stability_info?.level?.includes('高风险') ? 'bg-rose-100 text-rose-700' :
                        'bg-blue-50 text-blue-700'
                      }`}>
                        {c.stability_info?.level || '稳定性待评'}
                      </span>
                      {(c.certificates || []).slice(0, 2).map((cert: string) => (
                        <span key={cert} className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px]">{cert}</span>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap gap-1 flex-1 min-w-0">
                    {c.applications_summary?.length > 0 ? (
                      c.applications_summary.map((a: any) => {
                        const job = jobMap.get(a.job_id);
                        return (
                          <button
                            key={a.job_id}
                            onClick={() => onJumpToJob(a.job_id)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 text-blue-700 hover:bg-blue-100 text-[11px] truncate max-w-[180px]"
                            title={`点击跳转到「${job?.title || '岗位'}」打分详情`}
                          >
                            <Briefcase className="w-3 h-3 shrink-0" />
                            <span className="truncate">{job?.title || '岗位'}</span>
                            <span className="font-bold">{a.match_score ?? '-'}分</span>
                          </button>
                        );
                      })
                    ) : (
                      <span className="text-[11px] text-slate-400">尚未关联岗位</span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {c.file_path && (
                      <a
                        href={c.file_path}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-0.5 px-2 py-1 rounded border border-slate-200 text-slate-600 hover:text-blue-600 hover:border-blue-300 text-[11px]"
                      >
                        原件 <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                    <button
                      onClick={() => setActiveCandidateId(c.id)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-900 text-white hover:bg-slate-800 text-[11px]"
                    >
                      <Eye className="w-3 h-3" /> 详情
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto shadow-sm">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 text-slate-600 border-b">
              <tr>
                <th className="px-3 py-2.5 w-8">
                  <input
                    type="checkbox"
                    checked={candidates.length > 0 && selectedIds.length === candidates.length}
                    onChange={toggleSelectAll}
                  />
                </th>
                <th className="px-3 py-2.5">原件</th>
                <th className="px-3 py-2.5">候选人 / 对标厂</th>
                <th className="px-3 py-2.5">学历/工龄/年龄</th>
                <th className="px-3 py-2.5">稳定性</th>
                <th className="px-3 py-2.5">已关联岗位与得分</th>
                <th className="px-3 py-2.5">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {candidates.map((c) => (
                <tr key={c.id} className="hover:bg-slate-50">
                  <td className="px-3 py-2.5">
                    <input type="checkbox" checked={selectedIds.includes(c.id)} onChange={() => toggleSelect(c.id)} />
                  </td>
                  <td className="px-3 py-2.5">
                    {c.file_path ? (
                      <a
                        href={c.file_path}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-blue-600 hover:underline font-medium"
                      >
                        {c.file_type === 'image' ? <ImageIcon className="w-3.5 h-3.5" /> : <FileText className="w-3.5 h-3.5" />}
                        原件 <ExternalLink className="w-3 h-3" />
                      </a>
                    ) : (
                      <span className="text-slate-400">手动建档</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex items-center gap-1.5">
                      <button onClick={() => setActiveCandidateId(c.id)} className="font-semibold text-sm text-slate-900 hover:text-blue-600">
                        {c.name}
                      </button>
                      {benchmarkMap.has(c.id) && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px]">
                          对标厂
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500">{c.target_position} · {c.source_platform}</div>
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap tabular-nums">
                    {c.education_level || '-'} · {c.work_years ?? '?'}年 · {c.age ?? '?'}岁
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{c.stability_info?.level || '待评估'}</td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-wrap gap-1">
                      {(c.applications_summary || []).map((a: any) => (
                        <button
                          key={a.job_id}
                          onClick={() => onJumpToJob(a.job_id)}
                          className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 hover:bg-blue-100 text-[11px]"
                        >
                          {jobMap.get(a.job_id)?.title?.slice(0, 10) || '岗位'} · <b>{a.match_score ?? '-'}分</b>
                        </button>
                      ))}
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    <button
                      onClick={() => setActiveCandidateId(c.id)}
                      className="px-2.5 py-1 rounded bg-blue-50 text-blue-700 hover:bg-blue-100 font-medium"
                    >
                      复核/详情
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {activeCandidateId && (
        <ReviewDrawer
          candidateId={activeCandidateId}
          candidateIds={candidates.map((c) => c.id)}
          onNavigate={(nextId) => setActiveCandidateId(nextId)}
          jobs={jobs}
          onClose={() => setActiveCandidateId(null)}
          onSaved={() => {
            load();
            onDataChanged();
          }}
        />
      )}
    </div>
  );
};

const ToggleChip: React.FC<{
  active: boolean;
  onClick: () => void;
  label: string;
  count: number;
  tone: 'emerald' | 'blue' | 'purple' | 'rose';
}> = ({ active, onClick, label, count, tone }) => {
  const activeMap = {
    emerald: 'bg-emerald-600 text-white border-emerald-600',
    blue: 'bg-blue-600 text-white border-blue-600',
    purple: 'bg-purple-600 text-white border-purple-600',
    rose: 'bg-rose-600 text-white border-rose-600',
  };
  return (
    <button
      type="button"
      onClick={onClick}
      className={`px-2.5 py-1 rounded-full border font-medium transition inline-flex items-center gap-1.5 ${
        active ? activeMap[tone] : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400'
      }`}
    >
      <Filter className="w-3 h-3 opacity-75" />
      <span>{label}</span>
      <span className={`px-1.5 py-0.2 rounded-full text-[10px] tabular-nums ${active ? 'bg-white/20' : 'bg-slate-100 text-slate-500'}`}>
        {count}
      </span>
    </button>
  );
};

const RangeInput: React.FC<{
  label: string;
  minVal: string;
  maxVal: string;
  onMin: (v: string) => void;
  onMax: (v: string) => void;
}> = ({ label, minVal, maxVal, onMin, onMax }) => (
  <div className="inline-flex items-center gap-1 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1">
    <span className="text-slate-500 font-medium">{label}</span>
    <input
      type="number"
      placeholder="最低"
      value={minVal}
      onChange={(e) => onMin(e.target.value)}
      className="w-12 bg-white border border-slate-200 rounded px-1 py-0.5 text-center tabular-nums"
    />
    <span className="text-slate-400">~</span>
    <input
      type="number"
      placeholder="最高"
      value={maxVal}
      onChange={(e) => onMax(e.target.value)}
      className="w-12 bg-white border border-slate-200 rounded px-1 py-0.5 text-center tabular-nums"
    />
  </div>
);

const ResumeThumb: React.FC<{
  filePath?: string;
  fileType?: string;
  fileName?: string;
  onPreview: () => void;
}> = ({ filePath, fileType, fileName, onPreview }) => {
  if (!filePath) {
    return (
      <button
        onClick={onPreview}
        className="w-14 h-16 rounded-lg border border-dashed border-slate-300 bg-slate-50 flex flex-col items-center justify-center text-[10px] text-slate-400 hover:border-blue-400"
        title="手动建档（点击查看详情）"
      >
        <FileText className="w-5 h-5 mb-0.5" />
        手工
      </button>
    );
  }

  if (fileType === 'image') {
    return (
      <a
        href={filePath}
        target="_blank"
        rel="noopener noreferrer"
        className="block w-14 h-16 rounded-lg border border-slate-200 overflow-hidden bg-slate-100 hover:ring-2 hover:ring-blue-400 transition relative group"
        title={`点击新标签页打开原图：${fileName}`}
      >
        <img src={filePath} alt={fileName} className="w-full h-full object-cover" />
        <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 flex items-center justify-center transition">
          <ExternalLink className="w-4 h-4 text-white opacity-0 group-hover:opacity-100" />
        </div>
      </a>
    );
  }

  const isPdf = fileType === 'pdf';
  return (
    <a
      href={filePath}
      target="_blank"
      rel="noopener noreferrer"
      className={`w-14 h-16 rounded-lg border flex flex-col items-center justify-center text-[10px] font-bold transition hover:shadow ${
        isPdf
          ? 'bg-rose-50 border-rose-200 text-rose-600 hover:bg-rose-100'
          : 'bg-blue-50 border-blue-200 text-blue-600 hover:bg-blue-100'
      }`}
      title={`点击新标签页直接打开：${fileName}`}
    >
      <FileText className="w-5 h-5 mb-0.5" />
      <span>{isPdf ? 'PDF ↗' : 'WORD ↗'}</span>
    </a>
  );
};
