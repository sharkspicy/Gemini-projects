import React, { useState } from 'react';
import {
  ArrowRight,
  Building2,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  Users,
  X,
} from 'lucide-react';

interface Props {
  title: string;
  subtitle?: string;
  candidates: any[];
  hiringRecords: any[];
  onClose: () => void;
  onOpenReview: (candidateId: string) => void;
  onJumpToTalentPool?: () => void;
}

export const DrilldownDrawer: React.FC<Props> = ({
  title,
  subtitle,
  candidates,
  hiringRecords,
  onClose,
  onOpenReview,
  onJumpToTalentPool,
}) => {
  const [tab, setTab] = useState<'candidates' | 'records'>(
    candidates.length > 0 ? 'candidates' : 'records'
  );

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-[1px]">
      <div className="absolute inset-0" onClick={onClose} />
      <div className="relative w-full max-w-2xl bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col animate-in">
        {/* 顶部标题 */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-3 bg-slate-50/70">
          <div>
            <h3 className="font-bold text-base text-slate-900">{title}</h3>
            {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onJumpToTalentPool && candidates.length > 0 && (
              <button
                onClick={() => {
                  onClose();
                  onJumpToTalentPool();
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 transition"
              >
                带条件去简历库 <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
            <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-500">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Tab 切换 */}
        <div className="px-6 pt-3 border-b border-slate-200 flex gap-5 text-sm">
          <button
            onClick={() => setTab('candidates')}
            className={`pb-2.5 font-medium border-b-2 flex items-center gap-1.5 transition ${
              tab === 'candidates' ? 'border-blue-600 text-blue-600' : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            <Users className="w-4 h-4" />
            简历库命中人选 ({candidates.length})
          </button>
          <button
            onClick={() => setTab('records')}
            className={`pb-2.5 font-medium border-b-2 flex items-center gap-1.5 transition ${
              tab === 'records' ? 'border-blue-600 text-blue-600' : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            <FileSpreadsheet className="w-4 h-4" />
            面试邀约台账 ({hiringRecords.length})
          </button>
        </div>

        {/* 内容列表 */}
        <div className="flex-1 overflow-y-auto p-5 space-y-2.5">
          {tab === 'candidates' ? (
            candidates.length === 0 ? (
              <div className="py-16 text-center text-sm text-slate-400">
                当前筛选条件下暂无简历库候选人
              </div>
            ) : (
              candidates.map((c) => (
                <div
                  key={c.id}
                  className="p-3.5 rounded-xl border border-slate-200 hover:border-blue-300 bg-white flex items-center justify-between gap-3 transition"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {c.file_path ? (
                      c.file_type === 'image' ? (
                        <a
                          href={c.file_path}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="w-10 h-12 rounded border overflow-hidden shrink-0 bg-slate-100 hover:ring-2 hover:ring-blue-400"
                          title={`打开原图：${c.file_name}`}
                        >
                          <img src={c.file_path} alt={c.name} className="w-full h-full object-cover" />
                        </a>
                      ) : (
                        <a
                          href={c.file_path}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`w-10 h-12 rounded border flex flex-col items-center justify-center text-[9px] font-bold shrink-0 ${
                            c.file_type === 'pdf'
                              ? 'bg-rose-50 border-rose-200 text-rose-600 hover:bg-rose-100'
                              : 'bg-blue-50 border-blue-200 text-blue-600 hover:bg-blue-100'
                          }`}
                          title={`打开原件：${c.file_name}`}
                        >
                          <FileText className="w-4 h-4" />
                          <span>{c.file_type === 'pdf' ? 'PDF↗' : 'DOC↗'}</span>
                        </a>
                      )
                    ) : (
                      <div className="w-10 h-12 rounded border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center text-slate-400 shrink-0">
                        <FileText className="w-4 h-4" />
                      </div>
                    )}

                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => onOpenReview(c.id)}
                          className="font-semibold text-sm text-slate-900 hover:text-blue-600 truncate"
                        >
                          {c.name}
                        </button>
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                          c.review_status === 'verified' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800'
                        }`}>
                          {c.review_status === 'verified' ? '已复核' : '待复核'}
                        </span>
                        {c.benchmark_name && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px]">
                            <Building2 className="w-3 h-3" /> {c.benchmark_name}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 truncate">
                        {c.target_position || '岗位待补'} · {c.education_level || '学历未知'} · {c.work_years ?? '?'}年 · {c.expected_salary_text || '薪资待核'}
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                        {c.source_platform} · {c.stability} {c.latest_company ? `· ${c.latest_company}` : ''}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {c.file_path && (
                      <a
                        href={c.file_path}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:text-blue-600 hover:border-blue-300"
                        title="新标签页打开简历原件"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                    <button
                      onClick={() => onOpenReview(c.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs hover:bg-slate-800"
                    >
                      <Eye className="w-3.5 h-3.5" /> 复核
                    </button>
                  </div>
                </div>
              ))
            )
          ) : hiringRecords.length === 0 ? (
            <div className="py-16 text-center text-sm text-slate-400">
              当前筛选条件下暂无面试邀约台账记录
            </div>
          ) : (
            hiringRecords.map((r) => (
              <div key={r.id} className="p-3.5 rounded-xl border border-slate-200 bg-white text-xs flex justify-between items-center gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-sm text-slate-900">{r.candidate_name}</span>
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-medium">{r.department}</span>
                    <span className="text-slate-600">{r.position}</span>
                  </div>
                  <div className="text-slate-500 mt-1">
                    面试日期：{r.interview_date || '-'} · 负责人：{r.recruiter || '-'} · {r.education} {r.school}
                  </div>
                  {r.notes && <div className="text-slate-400 mt-0.5 truncate">备注：{r.notes}</div>}
                </div>
                <span className={`px-2.5 py-1 rounded-full font-medium shrink-0 ${
                  /入职/.test(r.result) ? 'bg-emerald-100 text-emerald-700' :
                  /录用/.test(r.result) ? 'bg-blue-100 text-blue-700' :
                  /复试/.test(r.result) ? 'bg-indigo-100 text-indigo-700' :
                  /爽约|淘汰/.test(r.result) ? 'bg-rose-100 text-rose-700' :
                  'bg-slate-100 text-slate-700'
                }`}>
                  {r.result}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
