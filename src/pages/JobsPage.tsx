import React, { useEffect, useState } from 'react';
import {
  AlertOctagon,
  Briefcase,
  Calendar,
  CheckCircle2,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  Kanban,
  List,
  Plus,
  Send,
  Sparkles,
  Trash2,
  UserPlus,
  X,
  Radar,
} from 'lucide-react';
import { api } from '../api/client';
import { EChartBox } from '../components/EChartBox';
import { ReviewDrawer } from '../components/ReviewDrawer';
import { RecommendationModal } from '../components/RecommendationModal';
import { JobKanbanBoard } from '../components/JobKanbanBoard';
import { CareerTimeline } from '../components/CareerTimeline';
import { useToast } from '../components/Toast';
import {
  ALL_STAGES,
  DEFAULT_DEPARTMENTS,
  DEFAULT_SCORING_WEIGHTS,
  EDUCATION_LEVELS,
  EXIT_STAGES,
  JOB_CATEGORIES,
  JOB_LEVELS,
  LOSS_REASONS,
  type Job,
  type RedlineRule,
  type RedlineType,
  type ScoringWeights,
} from '../../shared/types';

interface Props {
  refreshTick: number;
  initialJobId?: string;
  onDataChanged: () => void;
}

const PRESET_REDLINES: Array<{ type: RedlineType; label: string; value: string }> = [
  { type: 'full_time_degree', label: '必须全日制本科及以上学历', value: '本科' },
  { type: 'full_time_degree', label: '必须全日制大专及以上学历', value: '大专' },
  { type: 'required_cert', label: '必须持有低压电工证', value: '低压电工证' },
  { type: 'required_cert', label: '必须持有IPC-A-600/610证书', value: 'IPC-A-600' },
  { type: 'pcb_industry', label: '必须具备PCB/电子制造行业经验', value: 'true' },
  { type: 'min_team_size', label: '经理/主管岗需带队≥5人', value: '5' },
  { type: 'no_job_hopping', label: '禁止频繁跳槽（平均在职≥18个月）', value: '18' },
  { type: 'max_age', label: '年龄不得超过40岁', value: '40' },
];

const WEIGHT_LABELS: Array<{ key: keyof ScoringWeights; label: string }> = [
  { key: 'work_years', label: '工作年限' },
  { key: 'education', label: '学历要求' },
  { key: 'age', label: '年龄范围' },
  { key: 'benchmark_company', label: '对标公司' },
  { key: 'position_match', label: '岗位匹配' },
  { key: 'duty_match', label: '职责与技能' },
  { key: 'stability', label: '稳定性(跳槽)' },
  { key: 'intention', label: '求职意向度' },
  { key: 'target_city', label: '意向城市' },
  { key: 'salary_fit', label: '薪资期望' },
];

export const JobsPage: React.FC<Props> = ({ refreshTick, initialJobId, onDataChanged }) => {
  const { showToast } = useToast();
  const [jobs, setJobs] = useState<any[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string>(initialJobId || '');
  const [applications, setApplications] = useState<any[]>([]);
  const [allCandidates, setAllCandidates] = useState<any[]>([]);
  const [scoring, setScoring] = useState(false);
  const [scoreProgress, setScoreProgress] = useState<{ current: number; total: number; text: string } | null>(null);
  const [detailApp, setDetailApp] = useState<any | null>(null);
  const [recommendApp, setRecommendApp] = useState<any | null>(null);
  const [reviewCandidateId, setReviewCandidateId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'table' | 'kanban'>('table');
  const [editingJob, setEditingJob] = useState<Partial<Job> | null>(null);
  const [showLinkModal, setShowLinkModal] = useState(false);
  const [selectedCandIds, setSelectedCandIds] = useState<string[]>([]);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    if (initialJobId) setSelectedJobId(initialJobId);
  }, [initialJobId]);

  const loadJobs = async () => {
    const [jRes, cRes] = await Promise.all([api.getJobs(), api.getCandidates()]);
    const list = jRes.jobs || [];
    setJobs(list);
    setAllCandidates(cRes.candidates || []);
    if (list.length > 0 && (!selectedJobId || !list.some((j: any) => j.id === selectedJobId))) {
      setSelectedJobId(list[0].id);
    }
  };

  const loadApps = async (jobId: string) => {
    if (!jobId) {
      setApplications([]);
      return;
    }
    const res = await api.getJobApplications(jobId);
    setApplications(res.applications || []);
  };

  useEffect(() => {
    loadJobs();
  }, [refreshTick]);

  useEffect(() => {
    if (selectedJobId) loadApps(selectedJobId);
  }, [selectedJobId, refreshTick]);

  const currentJob = jobs.find((j) => j.id === selectedJobId);

  const handleBatchScore = async (useAi: boolean) => {
    if (!selectedJobId) return;
    setScoring(true);
    setMsg('');
    setScoreProgress({ current: 0, total: 0, text: '正在初始化评分任务...' });
    try {
      let doneCount = 0;
      await api.scoreJobCandidatesStream(selectedJobId, [], useAi, (ev) => {
        if (ev.type === 'start') {
          setScoreProgress({ current: 0, total: ev.total, text: `共 ${ev.total} 位候选人待评估...` });
        } else if (ev.type === 'progress') {
          setScoreProgress({
            current: ev.current,
            total: ev.total,
            text: `正在评估 ${ev.current}/${ev.total}：${ev.candidateName || ''} (${ev.score ?? '-'}分)`,
          });
        } else if (ev.type === 'done') {
          doneCount = ev.count;
        } else if (ev.type === 'error') {
          throw new Error(ev.error);
        }
      });
      await loadApps(selectedJobId);
      await loadJobs();
      onDataChanged();
      showToast(`已完成 ${doneCount} 位候选人的 10 维适配度${useAi ? ' + DeepSeek 语义' : ''}打分`, 'success');
    } catch (e: any) {
      showToast(e.message, 'error');
    } finally {
      setScoring(false);
      setScoreProgress(null);
    }
  };

  const handleAppPatch = async (appId: string, patch: Record<string, any>) => {
    await api.updateApplication(appId, patch);
    await loadApps(selectedJobId);
    await loadJobs();
    onDataChanged();
  };

  const openNewJob = () => {
    setEditingJob({
      title: '',
      department: '工程部',
      category: '工艺',
      level: '工程师/专员',
      headcount: 1,
      target_city: '深圳',
      salary_min: 12,
      salary_max: 20,
      min_education: '大专',
      require_full_time: false,
      min_years: 3,
      max_years: 10,
      min_age: 23,
      max_age: 40,
      required_skills: [],
      responsibilities: '',
      weights: { ...DEFAULT_SCORING_WEIGHTS },
      redlines: [],
      status: 'open',
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">岗位需求、红线规则与 10 维适配度打分</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            支持一人多岗关联、不同岗位独立配置红线（如研发全日制本科 / 设备低压电工证）与 10 维加权雷达图评估
          </p>
        </div>
        <button
          onClick={openNewJob}
          className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
        >
          <Plus className="w-4 h-4" />
          新建招聘岗位
        </button>
      </div>

      {msg && (
        <div className="px-4 py-2.5 rounded-lg bg-blue-50 border border-blue-200 text-xs text-blue-800 flex justify-between">
          <span>{msg}</span>
          <button onClick={() => setMsg('')} className="text-blue-500">关闭</button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* 左侧岗位列表 */}
        <div className="lg:col-span-4 space-y-2.5">
          {jobs.map((j) => {
            const active = j.id === selectedJobId;
            return (
              <div
                key={j.id}
                onClick={() => setSelectedJobId(j.id)}
                className={`p-4 rounded-xl border cursor-pointer transition ${
                  active ? 'bg-blue-50/70 border-blue-500 shadow-sm' : 'bg-white border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-900 text-sm">{j.title}</div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {j.department} · {j.level} · {j.target_city} · HC {j.headcount}
                    </div>
                  </div>
                  <div className="flex gap-1">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingJob(j);
                      }}
                      className="p-1 text-slate-400 hover:text-blue-600"
                      title="编辑岗位/红线/权重"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={async (e) => {
                        e.stopPropagation();
                        if (!confirm(`确定删除岗位「${j.title}」吗？`)) return;
                        await api.deleteJob(j.id);
                        loadJobs();
                      }}
                      className="p-1 text-slate-400 hover:text-rose-600"
                      title="删除"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="mt-2.5 flex flex-wrap gap-1.5 text-[11px]">
                  <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                    {j.salary_min ?? '?'}~{j.salary_max ?? '?'}K
                  </span>
                  <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                    {j.min_education}{j.require_full_time ? '(统招)' : ''}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700">
                    红线 {(j.redlines || []).filter((r: any) => r.enabled).length} 条
                  </span>
                  <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-700">
                    关联 {j.stats?.total_apps || 0} 人
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {/* 右侧：当前岗位要求 + 候选人 10 维排行 */}
        <div className="lg:col-span-8 space-y-4">
          {currentJob ? (
            <>
              <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Briefcase className="w-5 h-5 text-blue-600" />
                      <h2 className="text-lg font-bold text-slate-900">{currentJob.title}</h2>
                    </div>
                    <div className="text-xs text-slate-500 mt-1">
                      {currentJob.department} · {currentJob.category} / {currentJob.level} · 预算 {currentJob.salary_min}~{currentJob.salary_max}K · 年限 {currentJob.min_years}~{currentJob.max_years}年 · 年龄 {currentJob.min_age}~{currentJob.max_age}岁
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={() => {
                        setSelectedCandIds([]);
                        setShowLinkModal(true);
                      }}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-medium hover:bg-slate-50"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      关联候选人
                    </button>
                    <button
                      onClick={() => handleBatchScore(false)}
                      disabled={scoring}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50"
                    >
                      <Radar className="w-3.5 h-3.5" />
                      {scoring ? '算分中...' : '全库匹配算分'}
                    </button>
                    <button
                      onClick={() => handleBatchScore(true)}
                      disabled={scoring}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-600 text-white text-xs font-medium hover:bg-purple-700 disabled:opacity-50"
                      title="在本地10维评分基础上，调用DeepSeek对岗位职责与经历做语义评估"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      DeepSeek 语义加评
                    </button>
                  </div>
                </div>

                {/* 实时算分进度条 */}
                {scoreProgress && (
                  <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 space-y-1.5 text-xs">
                    <div className="flex justify-between font-medium text-blue-900">
                      <span>{scoreProgress.text}</span>
                      {scoreProgress.total > 0 && (
                        <span className="tabular-nums">
                          {Math.round((scoreProgress.current / scoreProgress.total) * 100)}%
                        </span>
                      )}
                    </div>
                    {scoreProgress.total > 0 && (
                      <div className="w-full h-2 bg-blue-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-blue-600 transition-all duration-200"
                          style={{ width: `${Math.min(100, Math.round((scoreProgress.current / scoreProgress.total) * 100))}%` }}
                        />
                      </div>
                    )}
                  </div>
                )}

                {/* 红线展示 + 视图切换 */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-1 border-t border-slate-100">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-rose-700">岗位红线：</span>
                    {(currentJob.redlines || []).filter((r: any) => r.enabled).length === 0 ? (
                      <span className="text-slate-400">未设置硬性红线（点击左侧编辑按钮可添加）</span>
                    ) : (
                      currentJob.redlines
                        .filter((r: any) => r.enabled)
                        .map((r: any) => (
                          <span key={r.id} className="px-2 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-700">
                            🚫 {r.label}
                          </span>
                        ))
                    )}
                  </div>

                  {/* 列表视图 ↔ 拖拽看板视图切换 */}
                  <div className="inline-flex rounded-lg bg-slate-100 p-0.5 border border-slate-200 shrink-0">
                    <button
                      type="button"
                      onClick={() => setViewMode('table')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition ${
                        viewMode === 'table' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      <List className="w-3.5 h-3.5" /> 排行列表
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('kanban')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition ${
                        viewMode === 'kanban' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      <Kanban className="w-3.5 h-3.5" /> 拖拽看板
                    </button>
                  </div>
                </div>
              </div>

              {/* 候选人适配排行表 或 拖拽式 Kanban 看板 */}
              {viewMode === 'kanban' ? (
                <JobKanbanBoard
                  applications={applications}
                  onStageChange={(appId, nextStage) => {
                    handleAppPatch(appId, { stage: nextStage });
                    showToast(`已拖拽推进至「${nextStage}」（已自动同步面试台账）`, 'success');
                  }}
                  onOpenReview={(cid) => setReviewCandidateId(cid)}
                  onOpenDetail={(app) => setDetailApp(app)}
                  onOpenRecommend={(app) => setRecommendApp(app)}
                />
              ) : (
                <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto shadow-sm">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-3">候选人</th>
                      <th className="px-3 py-3">10维适配分</th>
                      <th className="px-3 py-3">红线检测</th>
                      <th className="px-3 py-3">稳定性 / 年限</th>
                      <th className="px-3 py-3">推进阶段 & 流失原因</th>
                      <th className="px-3 py-3">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {applications.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-10 text-center text-slate-400 text-sm">
                          该岗位尚未关联候选人，请点击上方「全库匹配算分」或「关联候选人」
                        </td>
                      </tr>
                    ) : (
                      applications.map((a) => {
                        const failedCount = a.match_detail?.redline_failed_count || 0;
                        const isExit = EXIT_STAGES.includes(a.stage);
                        return (
                          <tr key={a.id} className={`hover:bg-slate-50 ${failedCount > 0 ? 'bg-rose-50/30' : ''}`}>
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-2.5">
                                {/* 简历缩略图 / 超链接直开 */}
                                {a.candidate_file_path ? (
                                  a.candidate_file_type === 'image' ? (
                                    <a
                                      href={a.candidate_file_path}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="w-10 h-12 rounded border border-slate-200 overflow-hidden bg-slate-100 shrink-0 hover:ring-2 hover:ring-blue-400 transition block"
                                      title={`点击直接打开原图：${a.candidate_file_name || ''}`}
                                    >
                                      <img src={a.candidate_file_path} alt={a.candidate_name} className="w-full h-full object-cover" />
                                    </a>
                                  ) : (
                                    <a
                                      href={a.candidate_file_path}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className={`w-10 h-12 rounded border flex flex-col items-center justify-center text-[9px] font-bold shrink-0 hover:shadow transition ${
                                        a.candidate_file_type === 'pdf'
                                          ? 'bg-rose-50 border-rose-200 text-rose-600 hover:bg-rose-100'
                                          : 'bg-blue-50 border-blue-200 text-blue-600 hover:bg-blue-100'
                                      }`}
                                      title={`点击新窗口直接打开简历原件：${a.candidate_file_name || ''}`}
                                    >
                                      <FileText className="w-4 h-4" />
                                      <span>{a.candidate_file_type === 'pdf' ? 'PDF↗' : 'DOC↗'}</span>
                                    </a>
                                  )
                                ) : (
                                  <button
                                    onClick={() => setReviewCandidateId(a.candidate_id)}
                                    className="w-10 h-12 rounded border border-dashed border-slate-300 bg-slate-50 flex flex-col items-center justify-center text-[9px] text-slate-400 shrink-0 hover:border-blue-400"
                                    title="点击查看候选人档案"
                                  >
                                    <FileText className="w-4 h-4" />
                                    <span>档案</span>
                                  </button>
                                )}

                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      onClick={() => setReviewCandidateId(a.candidate_id)}
                                      className="font-semibold text-sm text-blue-700 hover:underline text-left"
                                      title="点击打开左右分屏简历复核"
                                    >
                                      {a.candidate_name}
                                    </button>
                                    {a.candidate_file_path && (
                                      <a
                                        href={a.candidate_file_path}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-0.5 text-[11px] text-slate-500 hover:text-blue-600"
                                        title={`新标签页打开原件：${a.candidate_file_name || ''}`}
                                      >
                                        原件<ExternalLink className="w-3 h-3" />
                                      </a>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-slate-500">
                                    {a.candidate_source} · {a.candidate_education || '学历未知'} · {a.candidate_salary || '薪资待核'}
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="px-3 py-3 whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                <span className={`text-lg font-bold ${
                                  (a.match_score ?? 0) >= 80 ? 'text-emerald-600' :
                                  (a.match_score ?? 0) >= 65 ? 'text-blue-600' : 'text-amber-600'
                                }`}>
                                  {a.match_score ?? '-'}
                                </span>
                                <span className={`px-1.5 py-0.5 rounded font-bold text-[11px] ${
                                  a.match_detail?.grade === 'S' ? 'bg-emerald-600 text-white' :
                                  a.match_detail?.grade === 'A' ? 'bg-blue-600 text-white' :
                                  a.match_detail?.grade === 'B' ? 'bg-indigo-100 text-indigo-700' :
                                  'bg-slate-200 text-slate-700'
                                }`}>
                                  {a.match_detail?.grade || '-'}
                                </span>
                              </div>
                            </td>
                            <td className="px-3 py-3">
                              {failedCount > 0 ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-100 text-rose-700 font-medium">
                                  <AlertOctagon className="w-3.5 h-3.5" /> 触发 {failedCount} 条红线
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-700">
                                  <CheckCircle2 className="w-3.5 h-3.5" /> 全部通过
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-3 whitespace-nowrap">
                              <div>{a.candidate_stability}</div>
                              <div className="text-[11px] text-slate-500">{a.candidate_work_years ?? '?'}年经验</div>
                            </td>
                            <td className="px-3 py-3">
                              <div className="flex flex-col gap-1.5 min-w-[165px]">
                                <select
                                  value={a.stage}
                                  onChange={(e) => {
                                    const nextSt = e.target.value;
                                    handleAppPatch(a.id, { stage: nextSt });
                                    showToast(`已切换为「${nextSt}」（自动同步面试台账）`, 'info');
                                  }}
                                  className="border border-slate-300 rounded px-2 py-1 text-xs bg-white font-medium"
                                >
                                  {ALL_STAGES.map((st) => (
                                    <option key={st} value={st}>{st}</option>
                                  ))}
                                </select>

                                {/* 面试/跟进日期行内快捷登记（自动同步至《招聘面试邀约统计表》与看板提醒） */}
                                {['已邀约', '初试', '复试', '终试/谈薪', '已发Offer', '待入职'].includes(a.stage) && (
                                  <div className="flex items-center gap-1 text-[11px] text-slate-600">
                                    <Calendar className="w-3 h-3 text-blue-600 shrink-0" />
                                    <input
                                      type="date"
                                      value={a.interview_date || ''}
                                      onChange={(e) => handleAppPatch(a.id, { interview_date: e.target.value, next_followup_date: e.target.value })}
                                      className="border border-blue-200 rounded px-1.5 py-0.5 text-[11px] bg-blue-50/40 w-full tabular-nums"
                                      title="登记面试/到岗日期（自动同步至统计表与看板提醒）"
                                    />
                                  </div>
                                )}

                                {isExit && (
                                  <select
                                    value={a.loss_reason || ''}
                                    onChange={(e) => handleAppPatch(a.id, { loss_reason: e.target.value })}
                                    className="border border-rose-300 rounded px-2 py-1 text-[11px] bg-rose-50 text-rose-800"
                                  >
                                    <option value="">选择流失/淘汰原因...</option>
                                    {LOSS_REASONS.map((lr) => <option key={lr} value={lr}>{lr}</option>)}
                                  </select>
                                )}
                              </div>
                            </td>
                            <td className="px-3 py-3 whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                <button
                                  onClick={() => setRecommendApp(a)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 font-medium"
                                  title="一键生成发给用人经理的推荐简报"
                                >
                                  <Send className="w-3 h-3" />
                                  推荐简报
                                </button>
                                <button
                                  onClick={() => setDetailApp(a)}
                                  className="px-2.5 py-1 rounded bg-blue-50 text-blue-700 hover:bg-blue-100 font-medium"
                                >
                                  10维明细
                                </button>
                                <button
                                  onClick={async () => {
                                    await api.deleteApplication(a.id);
                                    loadApps(selectedJobId);
                                    loadJobs();
                                  }}
                                  className="text-slate-400 hover:text-rose-600 p-1"
                                  title="取消关联（同步移除台账联动记录）"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
                </div>
              )}
            </>
          ) : (
            <div className="bg-white rounded-xl border p-12 text-center text-slate-400">请选择或新建一个岗位</div>
          )}
        </div>
      </div>

      {/* 10 维雷达图与评分明细弹窗 */}
      {detailApp && detailApp.match_detail && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-4xl w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b pb-3 gap-3">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  {detailApp.candidate_name} · 10 维适配度评估报告（{detailApp.match_score}分 / {detailApp.match_detail.grade}级）
                </h3>
                {detailApp.match_detail.ai_comment && (
                  <p className="text-xs text-purple-700 mt-1">✨ DeepSeek 综合评价：{detailApp.match_detail.ai_comment}</p>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {detailApp.candidate_file_path && (
                  <a
                    href={detailApp.candidate_file_path}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-blue-300 bg-blue-50 text-blue-700 text-xs font-medium hover:bg-blue-100"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    直接打开简历原件
                  </a>
                )}
                <button
                  onClick={() => {
                    const cid = detailApp.candidate_id;
                    setDetailApp(null);
                    setReviewCandidateId(cid);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
                >
                  <Eye className="w-3.5 h-3.5" />
                  分屏复核档案
                </button>
                <button onClick={() => setDetailApp(null)} className="p-1.5 hover:bg-slate-100 rounded-lg"><X className="w-5 h-5" /></button>
              </div>
            </div>

            {/* 红线结果 */}
            {detailApp.match_detail.redlines?.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-slate-700">岗位红线校验结果：</div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {detailApp.match_detail.redlines.map((r: any) => (
                    <div
                      key={r.rule_id}
                      className={`p-2.5 rounded-lg border text-xs ${
                        r.passed ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-300 text-rose-800 font-medium'
                      }`}
                    >
                      <div>{r.passed ? '✅' : '🚫'} {r.label}</div>
                      <div className="opacity-80 mt-0.5">{r.reason}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
              <div className="md:col-span-5">
                <EChartBox
                  height={280}
                  option={{
                    radar: {
                      indicator: detailApp.match_detail.dimensions.map((d: any) => ({ name: d.label, max: 100 })),
                      radius: '62%',
                    },
                    series: [
                      {
                        type: 'radar',
                        data: [
                          {
                            value: detailApp.match_detail.dimensions.map((d: any) => d.score),
                            name: '适配得分',
                            areaStyle: { opacity: 0.2 },
                          },
                        ],
                      },
                    ],
                  }}
                />
              </div>

              <div className="md:col-span-7 space-y-1.5">
                {detailApp.match_detail.dimensions.map((d: any) => (
                  <div key={d.key} className="flex items-center gap-2 text-xs p-1.5 rounded bg-slate-50">
                    <span className="w-20 font-medium text-slate-700 shrink-0">{d.label}</span>
                    <span className="w-10 text-right font-bold text-blue-700 shrink-0">{d.score}</span>
                    <span className="w-12 text-[11px] text-slate-400 shrink-0">({d.weight}%)</span>
                    <span className="text-slate-600 flex-1">{d.reason}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* 职业轨迹可视化时间轴（一目了然看对标厂、跳槽频率与空档期） */}
            <CareerTimeline workExperience={detailApp.candidate_work_experience || []} />

            {/* 亮点与风险 */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200">
                <div className="font-semibold text-emerald-800 mb-1">核心亮点</div>
                {(detailApp.match_detail.highlights || []).length === 0 ? (
                  <div className="text-emerald-700/70">暂无明显加分亮点</div>
                ) : (
                  detailApp.match_detail.highlights.map((h: string) => <div key={h}>• {h}</div>)
                )}
              </div>
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200">
                <div className="font-semibold text-amber-900 mb-1">潜在风险 / 面试核查点</div>
                {(detailApp.match_detail.risks || []).length === 0 ? (
                  <div className="text-amber-700/70">未发现明显风险项</div>
                ) : (
                  detailApp.match_detail.risks.map((r: string) => <div key={r}>• {r}</div>)
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 手动关联候选人弹窗（一人多岗） */}
      {showLinkModal && currentJob && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-lg w-full p-5 space-y-3 shadow-xl">
            <h3 className="font-bold text-slate-900">关联候选人到「{currentJob.title}」</h3>
            <div className="max-h-72 overflow-y-auto border rounded-lg divide-y">
              {allCandidates.map((c) => {
                const checked = selectedCandIds.includes(c.id);
                return (
                  <label key={c.id} className="flex items-center gap-2.5 px-3 py-2 text-sm hover:bg-slate-50 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelectedCandIds(checked ? selectedCandIds.filter((x) => x !== c.id) : [...selectedCandIds, c.id])
                      }
                    />
                    <span className="font-medium">{c.name}</span>
                    <span className="text-xs text-slate-500">{c.target_position} · {c.work_years ?? '?'}年 · {c.education_level}</span>
                  </label>
                );
              })}
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setShowLinkModal(false)} className="px-3 py-1.5 text-sm border rounded-lg">取消</button>
              <button
                disabled={selectedCandIds.length === 0}
                onClick={async () => {
                  await api.scoreJobCandidates(currentJob.id, selectedCandIds, false);
                  setShowLinkModal(false);
                  await loadApps(currentJob.id);
                  await loadJobs();
                }}
                className="px-4 py-1.5 text-sm bg-blue-600 text-white rounded-lg disabled:opacity-50"
              >
                关联并算分 ({selectedCandIds.length})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 候选人推荐简报弹窗（一键发给用人经理） */}
      {recommendApp && currentJob && (
        <RecommendationModal
          app={recommendApp}
          job={currentJob}
          onClose={() => setRecommendApp(null)}
        />
      )}

      {/* 在岗位打分页直接打开左右分屏简历复核抽屉 */}
      {reviewCandidateId && (
        <ReviewDrawer
          candidateId={reviewCandidateId}
          candidateIds={applications.map((a) => a.candidate_id)}
          onNavigate={(nextId) => setReviewCandidateId(nextId)}
          jobs={jobs}
          onClose={() => setReviewCandidateId(null)}
          onSaved={async () => {
            if (selectedJobId) await loadApps(selectedJobId);
            await loadJobs();
            onDataChanged();
          }}
        />
      )}

      {/* 新建 / 编辑岗位弹窗（含自定义红线与 10 维权重） */}
      {editingJob && (
        <JobEditorModal
          job={editingJob}
          onClose={() => setEditingJob(null)}
          onSaved={async () => {
            setEditingJob(null);
            await loadJobs();
            if (selectedJobId) await loadApps(selectedJobId);
            onDataChanged();
          }}
        />
      )}
    </div>
  );
};

const JobEditorModal: React.FC<{ job: Partial<Job>; onClose: () => void; onSaved: () => void }> = ({
  job,
  onClose,
  onSaved,
}) => {
  const [form, setForm] = useState<any>({
    ...job,
    skillsText: (job.required_skills || []).join('、'),
    weights: { ...DEFAULT_SCORING_WEIGHTS, ...(job.weights || {}) },
    redlines: [...(job.redlines || [])],
  });
  const [newRule, setNewRule] = useState<{ type: RedlineType; label: string; value: string }>({
    type: 'required_cert',
    label: '',
    value: '',
  });
  const [saving, setSaving] = useState(false);

  const togglePresetRedline = (preset: { type: RedlineType; label: string; value: string }) => {
    const exists = (form.redlines as RedlineRule[]).some((r) => r.label === preset.label);
    if (exists) {
      setForm({ ...form, redlines: form.redlines.filter((r: RedlineRule) => r.label !== preset.label) });
    } else {
      setForm({
        ...form,
        redlines: [...form.redlines, { id: `r_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, ...preset, enabled: true }],
      });
    }
  };

  const addCustomRedline = () => {
    if (!newRule.value.trim()) return;
    const label = newRule.label.trim() || `自定义红线：${newRule.value.trim()}`;
    setForm({
      ...form,
      redlines: [
        ...form.redlines,
        { id: `rc_${Date.now()}`, type: newRule.type, label, value: newRule.value.trim(), enabled: true },
      ],
    });
    setNewRule({ type: 'required_cert', label: '', value: '' });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title?.trim()) return;
    setSaving(true);
    try {
      const payload = {
        ...form,
        required_skills: String(form.skillsText || '')
          .split(/[,，、;\s]+/)
          .map((s) => s.trim())
          .filter(Boolean),
      };
      if (form.id) await api.updateJob(form.id, payload);
      else await api.createJob(payload);
      onSaved();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <form onSubmit={handleSubmit} className="bg-white rounded-2xl max-w-3xl w-full max-h-[92vh] overflow-y-auto p-6 space-y-5 shadow-2xl">
        <div className="flex justify-between items-center border-b pb-3">
          <h3 className="text-lg font-bold">{form.id ? '编辑岗位配置、红线与权重' : '新建招聘岗位'}</h3>
          <button type="button" onClick={onClose} className="p-1 hover:bg-slate-100 rounded"><X className="w-5 h-5" /></button>
        </div>

        {/* 基本条件 */}
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3 text-xs">
          <div className="col-span-2">
            <label className="text-slate-500 block mb-1">岗位名称*</label>
            <input required value={form.title || ''} onChange={(e) => setForm({ ...form, title: e.target.value })} className="w-full border rounded px-2.5 py-1.5 text-sm" placeholder="如：高速板研发工程师 / 设备维护经理" />
          </div>
          <div>
            <label className="text-slate-500 block mb-1">所属部门</label>
            <select value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} className="w-full border rounded px-2.5 py-1.5 bg-white">
              {DEFAULT_DEPARTMENTS.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>
          <div>
            <label className="text-slate-500 block mb-1">岗位职类</label>
            <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="w-full border rounded px-2.5 py-1.5 bg-white">
              {JOB_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div>
            <label className="text-slate-500 block mb-1">岗位职级</label>
            <select value={form.level} onChange={(e) => setForm({ ...form, level: e.target.value })} className="w-full border rounded px-2.5 py-1.5 bg-white">
              {JOB_LEVELS.map((l) => <option key={l} value={l}>{l}</option>)}
            </select>
          </div>
          <div>
            <label className="text-slate-500 block mb-1">目标城市 / HC</label>
            <div className="flex gap-1.5">
              <input value={form.target_city || ''} onChange={(e) => setForm({ ...form, target_city: e.target.value })} className="w-2/3 border rounded px-2 py-1.5" placeholder="深圳" />
              <input type="number" min={1} value={form.headcount || 1} onChange={(e) => setForm({ ...form, headcount: Number(e.target.value) })} className="w-1/3 border rounded px-2 py-1.5" />
            </div>
          </div>
          <div>
            <label className="text-slate-500 block mb-1">预算月薪 (K)</label>
            <div className="flex gap-1.5 items-center">
              <input type="number" value={form.salary_min ?? ''} onChange={(e) => setForm({ ...form, salary_min: e.target.value ? Number(e.target.value) : null })} className="w-full border rounded px-2 py-1.5" placeholder="下限" />
              <span>~</span>
              <input type="number" value={form.salary_max ?? ''} onChange={(e) => setForm({ ...form, salary_max: e.target.value ? Number(e.target.value) : null })} className="w-full border rounded px-2 py-1.5" placeholder="上限" />
            </div>
          </div>
          <div>
            <label className="text-slate-500 block mb-1">最低学历</label>
            <select value={form.min_education} onChange={(e) => setForm({ ...form, min_education: e.target.value })} className="w-full border rounded px-2 py-1.5 bg-white">
              {EDUCATION_LEVELS.map((e) => <option key={e} value={e}>{e}</option>)}
            </select>
          </div>
          <div>
            <label className="text-slate-500 block mb-1">工作年限 (年)</label>
            <div className="flex gap-1.5 items-center">
              <input type="number" value={form.min_years ?? ''} onChange={(e) => setForm({ ...form, min_years: e.target.value ? Number(e.target.value) : null })} className="w-full border rounded px-2 py-1.5" placeholder="最低" />
              <span>~</span>
              <input type="number" value={form.max_years ?? ''} onChange={(e) => setForm({ ...form, max_years: e.target.value ? Number(e.target.value) : null })} className="w-full border rounded px-2 py-1.5" placeholder="上限" />
            </div>
          </div>
          <div>
            <label className="text-slate-500 block mb-1">年龄区间 (岁)</label>
            <div className="flex gap-1.5 items-center">
              <input type="number" value={form.min_age ?? ''} onChange={(e) => setForm({ ...form, min_age: e.target.value ? Number(e.target.value) : null })} className="w-full border rounded px-2 py-1.5" placeholder="最小" />
              <span>~</span>
              <input type="number" value={form.max_age ?? ''} onChange={(e) => setForm({ ...form, max_age: e.target.value ? Number(e.target.value) : null })} className="w-full border rounded px-2 py-1.5" placeholder="最大" />
            </div>
          </div>
          <div className="col-span-2">
            <label className="text-slate-500 block mb-1">核心技能关键词（顿号/逗号分隔）</label>
            <input value={form.skillsText} onChange={(e) => setForm({ ...form, skillsText: e.target.value })} className="w-full border rounded px-2.5 py-1.5" placeholder="如：PCB、压合、DOE、8D、IPC-A-600" />
          </div>
          <div className="col-span-3">
            <label className="text-slate-500 block mb-1">岗位核心职责（用于 DeepSeek 语义评估）</label>
            <textarea rows={2} value={form.responsibilities || ''} onChange={(e) => setForm({ ...form, responsibilities: e.target.value })} className="w-full border rounded px-2.5 py-1.5" />
          </div>
        </div>

        {/* 岗位红线（默认多选 + 自定义） */}
        <div className="border border-rose-200 rounded-xl p-4 bg-rose-50/40 space-y-3">
          <div className="font-semibold text-sm text-rose-800">岗位硬性红线（可多选预设，或任意自定义）</div>
          <div className="flex flex-wrap gap-1.5">
            {PRESET_REDLINES.map((p) => {
              const on = (form.redlines as RedlineRule[]).some((r) => r.label === p.label);
              return (
                <button
                  type="button"
                  key={p.label}
                  onClick={() => togglePresetRedline(p)}
                  className={`px-2.5 py-1 rounded text-xs border transition ${
                    on ? 'bg-rose-600 text-white border-rose-600' : 'bg-white text-slate-700 border-slate-300 hover:border-rose-400'
                  }`}
                >
                  {on ? '✓ ' : '+ '}{p.label}
                </button>
              );
            })}
          </div>

          {/* 自定义红线添加 */}
          <div className="grid grid-cols-12 gap-2 pt-1 text-xs">
            <select
              value={newRule.type}
              onChange={(e) => setNewRule({ ...newRule, type: e.target.value as RedlineType })}
              className="col-span-3 border rounded px-2 py-1.5 bg-white"
            >
              <option value="required_cert">必备证书(如电工证)</option>
              <option value="full_time_degree">全日制学历要求</option>
              <option value="min_team_size">带队人数下限</option>
              <option value="max_age">年龄上限(岁)</option>
              <option value="min_years">工龄下限(年)</option>
              <option value="no_job_hopping">平均在职月数下限</option>
              <option value="custom_keyword">必含自定义关键词</option>
            </select>
            <input
              placeholder="红线说明（如：必须持有高压电工证）"
              value={newRule.label}
              onChange={(e) => setNewRule({ ...newRule, label: e.target.value })}
              className="col-span-4 border rounded px-2 py-1.5 bg-white"
            />
            <input
              placeholder="校验值（如：高压电工证 / 本科 / 10）"
              value={newRule.value}
              onChange={(e) => setNewRule({ ...newRule, value: e.target.value })}
              className="col-span-3 border rounded px-2 py-1.5 bg-white"
            />
            <button
              type="button"
              onClick={addCustomRedline}
              className="col-span-2 bg-rose-600 text-white rounded font-medium hover:bg-rose-700"
            >
              + 添加红线
            </button>
          </div>

          {/* 已启用的红线列表 */}
          {form.redlines.length > 0 && (
            <div className="space-y-1">
              {form.redlines.map((r: RedlineRule) => (
                <div key={r.id} className="flex items-center justify-between bg-white px-3 py-1.5 rounded border text-xs">
                  <span>🚫 <strong>{r.label}</strong> <span className="text-slate-400">({r.type}: {r.value})</span></span>
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, redlines: form.redlines.filter((x: RedlineRule) => x.id !== r.id) })}
                    className="text-slate-400 hover:text-rose-600"
                  >
                    移除
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 10 维权重配置 */}
        <div className="border border-slate-200 rounded-xl p-4 space-y-2.5">
          <div className="flex justify-between items-center">
            <span className="font-semibold text-sm text-slate-800">10 维度打分权重配置（系统自动按比例归一化）</span>
            <div className="flex gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => setForm({ ...form, weights: { ...DEFAULT_SCORING_WEIGHTS } })}
                className="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200"
              >
                工程师默认
              </button>
              <button
                type="button"
                onClick={() =>
                  setForm({
                    ...form,
                    weights: { ...DEFAULT_SCORING_WEIGHTS, work_years: 14, stability: 16, benchmark_company: 14, education: 5, age: 4 },
                  })
                }
                className="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200"
              >
                经理/总监偏重稳定性
              </button>
            </div>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-2 text-xs">
            {WEIGHT_LABELS.map((w) => (
              <div key={w.key} className="bg-slate-50 p-2 rounded border">
                <label className="text-slate-600 block mb-1">{w.label}</label>
                <input
                  type="number"
                  min={0}
                  max={50}
                  value={form.weights[w.key]}
                  onChange={(e) => setForm({ ...form, weights: { ...form.weights, [w.key]: Number(e.target.value) } })}
                  className="w-full border rounded px-2 py-1 bg-white"
                />
              </div>
            ))}
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm border rounded-lg">取消</button>
          <button type="submit" disabled={saving} className="px-5 py-2 text-sm bg-blue-600 text-white rounded-lg font-medium hover:bg-blue-700">
            {saving ? '保存中...' : '保存岗位并重算适配分'}
          </button>
        </div>
      </form>
    </div>
  );
};
