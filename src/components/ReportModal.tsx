import React, { useEffect, useState } from 'react';
import { Check, Copy, FileText, Printer, Sparkles, X } from 'lucide-react';
import { api } from '../api/client';
import { useToast } from './Toast';

interface Props {
  summary: any;
  periodLabel: string;
  onClose: () => void;
}

function buildLocalReport(summary: any, periodLabel: string): string {
  const kpi = summary?.kpi || {};
  const funnel = summary?.funnel || [];
  const deptStats = summary?.departmentStats || [];
  const jobHealth = summary?.jobHealth || [];
  const channelRoi = summary?.channelRoi || [];
  const salaryBenchmark = summary?.salaryBenchmark || [];
  const lossDist = summary?.lossDist || [];
  const action = summary?.actionCenter || {};

  const funnelLine = funnel
    .map((f: any) => `${f.name} ${f.value}人${f.conversionRate !== null ? `(转化${f.conversionRate}%)` : ''}`)
    .join(' → ');

  const deptLines = deptStats
    .slice(0, 8)
    .map((d: any) => `  • ${d.department}：初试 ${d.初试} | 复试 ${d.复试} | 录用 ${d.录用} | 入职 ${d.入职}（合计 ${d.总计} 人次）`)
    .join('\n');

  const urgentLines = jobHealth
    .filter((j: any) => j.health !== 'healthy')
    .map(
      (j: any) =>
        `  • [${j.health === 'urgent' ? '急缺预警' : '漏斗偏窄'}] ${j.title}（${j.department}，HC ${j.headcount}，已开放 ${j.open_days}天，在面 ${j.interviewing}人，已入职 ${j.onboarded}人）`
    )
    .join('\n');

  const channelLines = channelRoi
    .slice(0, 4)
    .map((c: any) => `  • ${c.source}：入库 ${c.count}人 | 对标厂占比 ${c.benchmarkRate}% | 均分 ${c.avgScore}分 | 面试 ${c.interviews}人`)
    .join('\n');

  const overBudgetLines = salaryBenchmark
    .filter((s: any) => s.overBudget)
    .map((s: any) => `  • ${s.jobTitle}：我司预算 ${s.budgetMin}~${s.budgetMax}K，市场简历中位数期望 ${s.marketMedian}K（建议评估调薪或放宽部分非核心条件）`)
    .join('\n');

  const lossLines = lossDist
    .slice(0, 4)
    .map((l: any) => `${l.name}(${l.value}人)`)
    .join('、');

  const upcomingLines = (action.todayInterviews || [])
    .slice(0, 6)
    .map((x: any) => `  • ${x.date} | ${x.candidate_name} — ${x.job_title}（${x.stage}）`)
    .join('\n');

  const dateStr = new Date().toISOString().slice(0, 10);

  return `【招聘工作进展汇报 · ${periodLabel}】（生成日期：${dateStr}）
════════════════════════════
一、核心招聘指标总览
• 简历库累计：${kpi.totalCandidates ?? 0} 人（已复核 ${kpi.verifiedCount ?? 0} 人，对标企业命中率 ${kpi.benchmarkHitRate ?? 0}%）
• 在招岗位：${kpi.openJobsCount ?? 0} 个（总 HC ${kpi.totalHeadcount ?? 0}）
• 面试推进：累计面试 ${kpi.interviewTotal ?? 0} 人次 | 录用 ${kpi.offerCount ?? 0} 人 | 已入职 ${kpi.onboardCount ?? 0} 人 | 爽约 ${kpi.noShowCount ?? 0} 人
• 全流程漏斗：${funnelLine || '暂无数据'}

二、各部门招聘推进明细
${deptLines || '  （当前周期暂无部门面试记录）'}

三、重点岗位 HC 进度与卡点预警
${urgentLines || '  ✅ 当前所有在招岗位推进节奏健康'}
${overBudgetLines ? `\n【市场薪资倒挂预警】\n${overBudgetLines}` : ''}

四、寻访渠道质量复盘（ROI）
${channelLines || '  （暂无渠道数据）'}
${lossLines ? `• 主要流失/淘汰原因：${lossLines}` : ''}

五、下阶段重点工作与排期
${upcomingLines ? `【近期已约面试】\n${upcomingLines}` : '• 持续推进重点急缺岗位的精准寻访与业务推简'}
${action.stalledApps?.length > 0 ? `• 重点催办 ${action.stalledApps.length} 位超 5 天未推进的卡顿候选人` : ''}
${action.pendingReviewCount > 0 ? `• 清理 ${action.pendingReviewCount} 份待人工复核简历并完成岗位适配评估` : ''}`;
}

export const ReportModal: React.FC<Props> = ({ summary, periodLabel, onClose }) => {
  const { showToast } = useToast();
  const [text, setText] = useState('');
  const [copied, setCopied] = useState(false);
  const [polishing, setPolishing] = useState(false);

  useEffect(() => {
    setText(buildLocalReport(summary, periodLabel));
  }, [summary, periodLabel]);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    showToast('招聘汇报已复制，可直接粘贴发飞书/微信/钉钉！', 'success');
    setTimeout(() => setCopied(false), 2000);
  };

  const handleAiPolish = async () => {
    setPolishing(true);
    try {
      const res = await api.generateWeeklyReportAi(text, periodLabel);
      setText(res.report);
      showToast('DeepSeek 已润色为管理层汇报版本！', 'success');
    } catch (e: any) {
      showToast(e.message, 'error');
    } finally {
      setPolishing(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-3xl w-full max-h-[90vh] flex flex-col shadow-2xl border border-slate-200">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/80 rounded-t-2xl">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-blue-100 text-blue-700">
              <FileText className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-base text-slate-900">一键招聘周报 / 月报生成器（{periodLabel}）</h3>
              <p className="text-xs text-slate-500">基于当前看板实时统计数据自动汇编，可直接微调或用 DeepSeek 润色</p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-500">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-6 py-2.5 border-b border-slate-100 flex items-center justify-between text-xs">
          <span className="text-slate-500">提示：切换看板顶部「时间范围（近7天 / 近30天 / 本季）」可切换周报或月报口径</span>
          <button
            type="button"
            onClick={handleAiPolish}
            disabled={polishing}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-purple-600 text-white font-medium hover:bg-purple-700 disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {polishing ? 'DeepSeek 润色中...' : 'DeepSeek 润色管理层版'}
          </button>
        </div>

        <div className="p-5 flex-1 overflow-y-auto">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={20}
            className="w-full border border-slate-200 rounded-xl p-4 text-[13px] leading-relaxed text-slate-800 bg-slate-50/50 focus:bg-white focus:border-blue-500 outline-none font-sans"
          />
        </div>

        <div className="px-6 py-3.5 border-t border-slate-200 flex items-center justify-between bg-slate-50/60 rounded-b-2xl">
          <button
            type="button"
            onClick={() => {
              const win = window.open('', '_blank');
              if (!win) return;
              win.document.write(`
                <html><head><title>招聘工作汇报 - ${periodLabel}</title>
                <style>body{font-family:"Microsoft YaHei",sans-serif;padding:36px;max-width:780px;margin:0 auto;color:#0f172a;line-height:1.75}pre{white-space:pre-wrap;font-family:inherit;font-size:14px;background:#f8fafc;padding:24px;border:1px solid #e2e8f0;border-radius:12px}</style>
                </head><body><pre>${text.replace(/</g, '&lt;')}</pre><script>window.print();</script></body></html>
              `);
              win.document.close();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-100"
          >
            <Printer className="w-4 h-4" />
            打印 / 另存 PDF
          </button>

          <div className="flex items-center gap-2">
            <button onClick={onClose} className="px-3.5 py-2 rounded-lg border border-slate-300 text-xs text-slate-600">
              关闭
            </button>
            <button
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 shadow-sm"
            >
              {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              {copied ? '已复制！' : '一键复制发飞书/微信'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
