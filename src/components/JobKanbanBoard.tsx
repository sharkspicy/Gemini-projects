import React, { useState } from 'react';
import {
  AlertOctagon,
  Calendar,
  CheckCircle2,
  ExternalLink,
  FileText,
  GripVertical,
  Send,
} from 'lucide-react';
import type { RecruitmentStage } from '../../shared/types';

interface KanbanColumn {
  id: string;
  title: string;
  targetStage: RecruitmentStage;
  stages: string[];
  dotColor: string;
  headerBg: string;
}

const KANBAN_COLUMNS: KanbanColumn[] = [
  {
    id: 'screen',
    title: '待复核 / 初筛',
    targetStage: '初筛通过',
    stages: ['新入库', '待复核', '初筛通过'],
    dotColor: 'bg-slate-500',
    headerBg: 'bg-slate-100/80',
  },
  {
    id: 'pushed',
    title: '已推业务',
    targetStage: '已推业务',
    stages: ['已推业务'],
    dotColor: 'bg-sky-500',
    headerBg: 'bg-sky-50/80',
  },
  {
    id: 'invited',
    title: '已邀约',
    targetStage: '已邀约',
    stages: ['已邀约'],
    dotColor: 'bg-blue-500',
    headerBg: 'bg-blue-50/80',
  },
  {
    id: 'first',
    title: '初试',
    targetStage: '初试',
    stages: ['初试'],
    dotColor: 'bg-indigo-500',
    headerBg: 'bg-indigo-50/80',
  },
  {
    id: 'second',
    title: '复试 / 谈薪',
    targetStage: '复试',
    stages: ['复试', '终试/谈薪'],
    dotColor: 'bg-violet-500',
    headerBg: 'bg-violet-50/80',
  },
  {
    id: 'offer',
    title: 'Offer / 待入职',
    targetStage: '已发Offer',
    stages: ['已发Offer', '待入职'],
    dotColor: 'bg-teal-500',
    headerBg: 'bg-teal-50/80',
  },
  {
    id: 'onboard',
    title: '已入职',
    targetStage: '已入职',
    stages: ['已入职', '已过试用期'],
    dotColor: 'bg-emerald-600',
    headerBg: 'bg-emerald-50/80',
  },
  {
    id: 'exit',
    title: '淘汰 / 爽约 / 储备',
    targetStage: '人才库储备',
    stages: ['初筛淘汰', '业务拒简', '邀约爽约', '面试淘汰', '拒Offer', '人才库储备'],
    dotColor: 'bg-rose-500',
    headerBg: 'bg-rose-50/70',
  },
];

interface Props {
  applications: any[];
  onStageChange: (appId: string, nextStage: RecruitmentStage) => void;
  onOpenReview: (candidateId: string) => void;
  onOpenDetail: (app: any) => void;
  onOpenRecommend: (app: any) => void;
}

const KNOWN_KANBAN_STAGES = new Set(KANBAN_COLUMNS.flatMap((c) => c.stages));

export const JobKanbanBoard: React.FC<Props> = ({
  applications,
  onStageChange,
  onOpenReview,
  onOpenDetail,
  onOpenRecommend,
}) => {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [overColId, setOverColId] = useState<string | null>(null);

  return (
    <div className="space-y-2">
      <div className="text-xs text-slate-500 flex items-center justify-between px-1">
        <span>💡 按住卡片可直接跨列拖拽推进招聘阶段，松手即自动保存并同步《招聘面试邀约统计表》</span>
        <span className="tabular-nums text-slate-400">共 {applications.length} 位候选人</span>
      </div>

      <div className="flex gap-3 overflow-x-auto pb-4 items-start">
        {KANBAN_COLUMNS.map((col) => {
          const cards = applications.filter(
            (a) =>
              col.stages.includes(a.stage) ||
              (col.id === 'exit' && !KNOWN_KANBAN_STAGES.has(a.stage))
          );
          const isOver = overColId === col.id;
          return (
            <div
              key={col.id}
              onDragOver={(e) => {
                e.preventDefault();
                if (overColId !== col.id) setOverColId(col.id);
              }}
              onDragLeave={() => {
                if (overColId === col.id) setOverColId(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                const appId = e.dataTransfer.getData('text/plain') || draggingId;
                setDraggingId(null);
                setOverColId(null);
                if (!appId) return;
                const app = applications.find((a) => a.id === appId);
                if (app && !col.stages.includes(app.stage)) {
                  onStageChange(appId, col.targetStage);
                }
              }}
              className={`w-[272px] shrink-0 rounded-xl border transition-all flex flex-col max-h-[680px] ${
                isOver
                  ? 'border-blue-500 bg-blue-50/40 ring-2 ring-blue-200'
                  : 'border-slate-200 bg-slate-100/60'
              }`}
            >
              {/* 列头 */}
              <div className={`px-3 py-2.5 rounded-t-xl border-b border-slate-200/80 flex items-center justify-between ${col.headerBg}`}>
                <div className="flex items-center gap-2">
                  <span className={`w-2 h-2 rounded-full ${col.dotColor}`} />
                  <span className="font-semibold text-xs text-slate-800">{col.title}</span>
                </div>
                <span className="px-2 py-0.5 rounded-full bg-white text-slate-700 text-[11px] font-bold tabular-nums shadow-sm">
                  {cards.length}
                </span>
              </div>

              {/* 卡片列表 */}
              <div className="p-2 space-y-2 overflow-y-auto flex-1 min-h-[140px]">
                {cards.length === 0 ? (
                  <div className="py-10 text-center text-[11px] text-slate-400 border border-dashed border-slate-200 rounded-lg bg-white/40">
                    拖入候选人至此阶段
                  </div>
                ) : (
                  cards.map((a) => {
                    const score = a.match_score ?? 0;
                    const failedCount = a.match_detail?.redline_failed_count || 0;
                    const isDragging = draggingId === a.id;
                    return (
                      <div
                        key={a.id}
                        draggable
                        onDragStart={(e) => {
                          setDraggingId(a.id);
                          e.dataTransfer.setData('text/plain', a.id);
                          e.dataTransfer.effectAllowed = 'move';
                        }}
                        onDragEnd={() => {
                          setDraggingId(null);
                          setOverColId(null);
                        }}
                        className={`bg-white rounded-xl border p-3 shadow-sm cursor-grab active:cursor-grabbing transition-all space-y-2 hover:border-blue-300 hover:shadow ${
                          isDragging ? 'opacity-40 scale-95' : ''
                        } ${failedCount > 0 ? 'border-l-4 border-l-rose-500' : 'border-slate-200'}`}
                      >
                        {/* 顶行：拖拽手柄 + 姓名 + 环形适配分 */}
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-start gap-1.5 min-w-0">
                            <GripVertical className="w-3.5 h-3.5 text-slate-300 mt-0.5 shrink-0" />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1">
                                <button
                                  onClick={() => onOpenReview(a.candidate_id)}
                                  className="font-bold text-sm text-slate-900 hover:text-blue-600 truncate"
                                >
                                  {a.candidate_name}
                                </button>
                                {a.candidate_file_path && (
                                  <a
                                    href={a.candidate_file_path}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(e) => e.stopPropagation()}
                                    className="text-slate-400 hover:text-blue-600"
                                    title={`打开简历原件：${a.candidate_file_name || ''}`}
                                  >
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate">
                                {a.candidate_education || '学历未知'} · {a.candidate_work_years ?? '?'}年 · {a.candidate_salary || '薪资待核'}
                              </div>
                            </div>
                          </div>
                          <ScoreRing score={score} grade={a.match_detail?.grade || '-'} />
                        </div>

                        {/* 标签行：红线 + 稳定性 + 子阶段 */}
                        <div className="flex flex-wrap gap-1 text-[10px]">
                          {failedCount > 0 ? (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 font-medium">
                              <AlertOctagon className="w-3 h-3" /> 触发{failedCount}红线
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700">
                              <CheckCircle2 className="w-3 h-3" /> 红线通过
                            </span>
                          )}
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                            {a.candidate_stability}
                          </span>
                          {col.stages.length > 1 && (
                            <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 font-medium">
                              {a.stage}
                            </span>
                          )}
                        </div>

                        {a.interview_date && (
                          <div className="flex items-center gap-1 text-[11px] text-blue-700 bg-blue-50/70 px-2 py-1 rounded tabular-nums">
                            <Calendar className="w-3 h-3" /> 面试/排期：{a.interview_date}
                          </div>
                        )}

                        {/* 底部快捷按钮 */}
                        <div className="pt-1.5 border-t border-slate-100 flex items-center justify-between gap-1 text-[11px]">
                          <button
                            onClick={() => onOpenRecommend(a)}
                            className="inline-flex items-center gap-1 text-emerald-700 hover:text-emerald-900 font-medium"
                          >
                            <Send className="w-3 h-3" /> 推荐简报
                          </button>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => onOpenDetail(a)}
                              className="text-blue-600 hover:underline font-medium"
                            >
                              10维明细
                            </button>
                            <button
                              onClick={() => onOpenReview(a.candidate_id)}
                              className="text-slate-500 hover:text-slate-800"
                              title="分屏查看原件与档案"
                            >
                              <FileText className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

/** 现代环形适配分徽章（SVG Ring Progress） */
const ScoreRing: React.FC<{ score: number; grade: string }> = ({ score, grade }) => {
  const radius = 16;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, score));
  const offset = circumference - (clamped / 100) * circumference;
  const strokeColor =
    clamped >= 80 ? '#059669' : clamped >= 65 ? '#2563eb' : clamped >= 50 ? '#d97706' : '#e11d48';

  return (
    <div className="relative w-10 h-10 shrink-0 flex items-center justify-center" title={`10维总分 ${score} (${grade}级)`}>
      <svg className="w-10 h-10 -rotate-90" viewBox="0 0 40 40">
        <circle cx="20" cy="20" r={radius} fill="none" stroke="#e2e8f0" strokeWidth="3.5" />
        <circle
          cx="20"
          cy="20"
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth="3.5"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center leading-none">
        <span className="text-[11px] font-bold text-slate-900 tabular-nums">{score}</span>
        <span className="text-[8px] font-bold text-slate-400">{grade}</span>
      </div>
    </div>
  );
};
