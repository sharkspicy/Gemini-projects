import React, { useEffect, useState } from 'react';
import {
  Briefcase,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Upload,
} from 'lucide-react';
import { api } from '../api/client';
import { ReviewDrawer } from '../components/ReviewDrawer';
import { EDUCATION_LEVELS } from '../../shared/types';

interface Props {
  refreshTick: number;
  initialFilters?: { review_status?: string; source_platform?: string; stability?: string; stamp?: number };
  onClearInitialFilters?: () => void;
  onDataChanged: () => void;
  onJumpToUpload: () => void;
  onJumpToJob: (jobId: string) => void;
}

export const TalentPoolPage: React.FC<Props> = ({
  refreshTick,
  initialFilters,
  onClearInitialFilters,
  onDataChanged,
  onJumpToUpload,
  onJumpToJob,
}) => {
  const [candidates, setCandidates] = useState<any[]>([]);
  const [jobs, setJobs] = useState<any[]>([]);
  const [q, setQ] = useState('');
  const [reviewFilter, setReviewFilter] = useState(initialFilters?.review_status || 'all');
  const [sourceFilter, setSourceFilter] = useState(initialFilters?.source_platform || 'all');
  const [eduFilter, setEduFilter] = useState('all');
  const [stabilityFilter, setStabilityFilter] = useState(initialFilters?.stability || 'all');
  const [viewMode, setViewMode] = useState<'card' | 'table'>('card');

  useEffect(() => {
    if (initialFilters?.stamp) {
      setReviewFilter(initialFilters.review_status || 'all');
      setSourceFilter(initialFilters.source_platform || 'all');
      setStabilityFilter(initialFilters.stability || 'all');
    }
  }, [initialFilters?.stamp]);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [targetJobId, setTargetJobId] = useState('');
  const [useAiScore, setUseAiScore] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [msg, setMsg] = useState('');
  const [activeCandidateId, setActiveCandidateId] = useState<string | null>(null);

  const load = async () => {
    const [cRes, jRes] = await Promise.all([
      api.getCandidates({
        ...(q.trim() ? { q: q.trim() } : {}),
        review_status: reviewFilter,
        source_platform: sourceFilter,
        stability: stabilityFilter,
      }),
      api.getJobs(),
    ]);
    let list = cRes.candidates || [];
    if (eduFilter !== 'all') {
      list = list.filter((c: any) => c.education_level === eduFilter);
    }
    setCandidates(list);
    const jList = jRes.jobs || [];
    setJobs(jList);
    if (!targetJobId && jList.length > 0) setTargetJobId(jList[0].id);
  };

  useEffect(() => {
    load();
  }, [refreshTick, reviewFilter, sourceFilter, stabilityFilter, eduFilter]);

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
    setMsg('');
    try {
      const res = await api.scoreJobCandidates(targetJobId, selectedIds, useAiScore);
      const jobName = jobs.find((j) => j.id === targetJobId)?.title || '目标岗位';
      setMsg(`✅ 已将 ${res.count} 位候选人推送至「${jobName}」并完成 10 维适配度打分！`);
      setSelectedIds([]);
      await load();
      onDataChanged();
    } catch (e: any) {
      setMsg(`❌ ${e.message}`);
    } finally {
      setPushing(false);
    }
  };

  const jobMap = new Map(jobs.map((j) => [j.id, j]));

  return (
    <div className="space-y-5">
      {/* 顶部标题 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">本地简历库（人才资产中心）</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            连接「简历解析」与「岗位打分」的统一人才池 · 支持多维筛选、缩略图/原件直开、批量推送至岗位算分（一人多岗）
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

      {msg && (
        <div className="px-4 py-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex justify-between items-center">
          <div className="flex items-center gap-3">
            <span>{msg}</span>
            {targetJobId && (
              <button
                onClick={() => onJumpToJob(targetJobId)}
                className="underline font-semibold text-blue-700 hover:text-blue-900"
              >
                去岗位打分页查看排行 →
              </button>
            )}
          </div>
          <button onClick={() => setMsg('')} className="text-emerald-600">关闭</button>
        </div>
      )}

      {/* 批量推送至岗位打分操作条 */}
      <div className="bg-gradient-to-r from-blue-50 to-indigo-50 rounded-xl border border-blue-200 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 text-sm">
          <label className="flex items-center gap-1.5 cursor-pointer font-medium text-slate-800">
            <input
              type="checkbox"
              checked={candidates.length > 0 && selectedIds.length === candidates.length}
              onChange={toggleSelectAll}
            />
            全选当前 ({selectedIds.length}/{candidates.length})
          </label>
          <span className="text-xs text-slate-500">勾选候选人后，可一键推送到任意岗位进行 10 维适配度打分</span>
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
            className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" />
            {pushing ? '算分推送中...' : `推送至岗位打分 (${selectedIds.length})`}
          </button>
        </div>
      </div>

      {/* 筛选与视图切换条 */}
      <div className="bg-white rounded-xl border border-slate-200 p-3.5 flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && load()}
            placeholder="搜姓名、对标公司、技能(CAM/压合/电工证)、院校、电话..."
            className="w-full border border-slate-300 rounded-lg pl-9 pr-3 py-1.5 text-sm"
          />
        </div>
        <select value={reviewFilter} onChange={(e) => setReviewFilter(e.target.value)} className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white">
          <option value="all">全部状态</option>
          <option value="verified">已复核</option>
          <option value="pending_review">待人工复核</option>
        </select>
        <select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)} className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white">
          <option value="all">全部渠道</option>
          <option value="BOSS直聘">BOSS直聘</option>
          <option value="猎聘">猎聘</option>
          <option value="PCB人才网">PCB人才网</option>
          <option value="内推">内推</option>
          <option value="其他">其他</option>
        </select>
        <select value={eduFilter} onChange={(e) => setEduFilter(e.target.value)} className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white">
          <option value="all">全部学历</option>
          {EDUCATION_LEVELS.filter((e) => e !== '不限').map((e) => <option key={e} value={e}>{e}</option>)}
        </select>
        <select value={stabilityFilter} onChange={(e) => setStabilityFilter(e.target.value)} className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white">
          <option value="all">全部稳定性</option>
          <option value="极稳(≥3年/跳)">极稳(≥3年/跳)</option>
          <option value="较稳(2~3年/跳)">较稳(2~3年/跳)</option>
          <option value="偏频繁(1~2年/跳)">偏频繁(1~2年/跳)</option>
          <option value="高风险(一年一跳)">高风险(一年一跳)</option>
        </select>
        <button onClick={load} className="px-3.5 py-1.5 rounded-lg bg-slate-800 text-white text-xs font-medium">搜索</button>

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

      {/* 卡片缩略图视图 */}
      {candidates.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-12 text-center text-slate-400 text-sm">
          简历库暂无匹配人选，点击右上角「上传/解析新简历」批量入库
        </div>
      ) : viewMode === 'card' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {candidates.map((c) => {
            const checked = selectedIds.includes(c.id);
            const latest = c.work_experience?.[0];
            return (
              <div
                key={c.id}
                className={`bg-white rounded-xl border p-4 shadow-sm flex flex-col justify-between gap-3 transition ${
                  checked ? 'border-blue-500 ring-2 ring-blue-100' : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex gap-3">
                  {/* 左侧：勾选 + 简历原件缩略图/直开链接 */}
                  <div className="flex flex-col items-center gap-2 shrink-0">
                    <input type="checkbox" checked={checked} onChange={() => toggleSelect(c.id)} className="w-4 h-4 cursor-pointer" />
                    <ResumeThumb
                      filePath={c.file_path}
                      fileType={c.file_type}
                      fileName={c.file_name}
                      onPreview={() => setActiveCandidateId(c.id)}
                    />
                  </div>

                  {/* 右侧：人选核心摘要 */}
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

                    <div className="text-[11px] text-slate-500 flex flex-wrap gap-x-2 gap-y-0.5">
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

                {/* 底部：已关联岗位（一人多岗）+ 快捷操作 */}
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
                        title="在新标签页直接打开简历原件"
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
        /* 紧凑表格视图 */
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
                <th className="px-3 py-2.5">原件/缩略图</th>
                <th className="px-3 py-2.5">候选人</th>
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
                        打开原件 <ExternalLink className="w-3 h-3" />
                      </a>
                    ) : (
                      <span className="text-slate-400">手动建档</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    <button onClick={() => setActiveCandidateId(c.id)} className="font-semibold text-sm text-slate-900 hover:text-blue-600">
                      {c.name}
                    </button>
                    <div className="text-[11px] text-slate-500">{c.target_position} · {c.source_platform}</div>
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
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

/** 简历原件缩略图组件（图片显示真实缩略图，PDF/Word显示可视化卡片并支持新窗口直开） */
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
        className="w-14 h-18 rounded-lg border border-dashed border-slate-300 bg-slate-50 flex flex-col items-center justify-center text-[10px] text-slate-400 hover:border-blue-400 py-2"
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
        className="block w-14 h-18 rounded-lg border border-slate-200 overflow-hidden bg-slate-100 hover:ring-2 hover:ring-blue-400 transition relative group"
        title={`点击新标签页打开原图：${fileName}`}
      >
        <img src={filePath} alt={fileName} className="w-full h-16 object-cover" />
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
