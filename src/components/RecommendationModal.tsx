import React, { useEffect, useState } from 'react';
import { Copy, Check, Printer, Sparkles, X, ShieldCheck } from 'lucide-react';
import { api } from '../api/client';
import { useToast } from './Toast';

interface Props {
  app: any;
  job: any;
  onClose: () => void;
}

function buildLocalBrief(app: any, job: any, desensitize: boolean): string {
  const nameText = desensitize && app.candidate_name
    ? `${app.candidate_name[0]}工（${app.candidate_gender || '性别待核'}）`
    : `${app.candidate_name}${app.candidate_gender ? `（${app.candidate_gender}）` : ''}`;

  const contactLine = !desensitize && (app.candidate_phone || app.candidate_wechat)
    ? `\n• 联系方式：${app.candidate_phone || '-'} ${app.candidate_wechat ? `| 微信：${app.candidate_wechat}` : ''}`
    : '';

  const eduLine = [
    app.candidate_education || '学历待核',
    app.candidate_is_full_time === true ? '统招全日制' : app.candidate_is_full_time === false ? '非全日制' : '',
    app.candidate_school || '',
    app.candidate_major || '',
  ]
    .filter(Boolean)
    .join(' · ');

  const salaryExpected = app.candidate_salary_min
    ? `${app.candidate_salary_min}${app.candidate_salary_max && app.candidate_salary_max !== app.candidate_salary_min ? `~${app.candidate_salary_max}` : ''}K/月`
    : app.candidate_salary || '面议/待确认';

  const workLines = (app.candidate_work_experience || [])
    .slice(0, 3)
    .map(
      (w: any, i: number) =>
        `  ${i + 1}. ${w.start_date || '?'} ~ ${w.end_date || '至今'} | ${w.company} | ${w.title || '工程师'}${w.summary ? `\n     职责亮点：${w.summary}` : ''}`
    )
    .join('\n');

  const pcbTags = [
    ...(app.candidate_pcb_products || []),
    ...(app.candidate_pcb_processes || []),
    ...(app.candidate_certificates || []),
  ];

  const highlights = (app.match_detail?.highlights || []).join('；') || '专业背景与岗位需求契合';
  const risks = (app.match_detail?.risks || []).join('；') || '暂无明显硬伤，建议面试深挖实操项目细节';

  return `【候选人推荐简报】${job.title}（${job.department}）
────────────────────────
【基本概况】
• 人选：${nameText} | ${app.candidate_age ? `${app.candidate_age}岁 | ` : ''}${app.candidate_work_years ?? '?'}年经验${app.candidate_team_size ? ` | 曾带队 ${app.candidate_team_size}人` : ''}
• 学历：${eduLine}${contactLine}
• 系统适配评估：${app.match_score ?? '-'}分（${app.match_detail?.grade || '-'}级）

【核心优势与专业画像】
• 匹配亮点：${highlights}
• 擅长领域/资质：${pcbTags.length > 0 ? pcbTags.join('、') : '详见原件简历'}

【代表性工作履历】
${workLines || '  （详见附带简历原件）'}

【求职状态与薪酬预期】
• 当前状态：${app.candidate_job_status || '待确认'}（最快到岗：${app.candidate_earliest_start || '待沟通'}）
• 当前薪资：${app.candidate_current_salary || '待核实'} | 期望薪资：${salaryExpected}
• 看机会原因：${app.candidate_leave_reason || '寻求更好平台与发展空间'}

【稳定性与面试建议关注点】
• 职业稳定性：${app.candidate_stability || '待评估'}${app.candidate_stability_note ? `（${app.candidate_stability_note}）` : ''}
• 建议面试核查：${risks}`;
}

export const RecommendationModal: React.FC<Props> = ({ app, job, onClose }) => {
  const { showToast } = useToast();
  const [desensitize, setDesensitize] = useState(true);
  const [briefText, setBriefText] = useState('');
  const [copied, setCopied] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);

  useEffect(() => {
    setBriefText(buildLocalBrief(app, job, desensitize));
  }, [app, job, desensitize]);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(briefText);
    setCopied(true);
    showToast('推荐简报已复制到剪贴板，可直接粘贴发微信/飞书！', 'success');
    setTimeout(() => setCopied(false), 2000);
  };

  const handleAiPolish = async () => {
    setAiLoading(true);
    try {
      const res = await api.generateRecommendationAi(app.id);
      setBriefText(res.brief);
      showToast('DeepSeek 已完成推荐简报润色！', 'success');
    } catch (e: any) {
      showToast(e.message, 'error');
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] flex flex-col shadow-2xl border border-slate-200">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/70 rounded-t-2xl">
          <div>
            <h3 className="font-bold text-base text-slate-900">
              用人经理推荐简报 · {app.candidate_name}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              目标岗位：{job.title}（{job.department}） · 适配分 {app.match_score ?? '-'}分
            </p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-500">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 工具栏 */}
        <div className="px-6 py-2.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
          <label className="inline-flex items-center gap-1.5 text-slate-700 font-medium cursor-pointer">
            <input
              type="checkbox"
              checked={desensitize}
              onChange={(e) => setDesensitize(e.target.checked)}
            />
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            隐私脱敏模式（姓氏+工、隐藏手机与微信）
          </label>

          <button
            type="button"
            onClick={handleAiPolish}
            disabled={aiLoading}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-purple-600 text-white font-medium hover:bg-purple-700 disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {aiLoading ? 'DeepSeek 撰写中...' : 'DeepSeek 猎头级润色'}
          </button>
        </div>

        {/* 可直接微调的推荐文案区 */}
        <div className="p-5 flex-1 overflow-y-auto">
          <textarea
            value={briefText}
            onChange={(e) => setBriefText(e.target.value)}
            rows={18}
            className="w-full border border-slate-200 rounded-xl p-4 text-[13px] leading-relaxed text-slate-800 bg-slate-50/50 focus:bg-white focus:border-blue-500 outline-none font-sans"
          />
        </div>

        {/* 底部操作 */}
        <div className="px-6 py-3.5 border-t border-slate-200 flex items-center justify-between bg-slate-50/50 rounded-b-2xl">
          <button
            type="button"
            onClick={() => {
              const win = window.open('', '_blank');
              if (!win) return;
              win.document.write(`
                <html><head><title>候选人推荐报告 - ${app.candidate_name}</title>
                <style>body{font-family:"Microsoft YaHei",sans-serif;padding:36px;max-width:760px;margin:0 auto;color:#0f172a;line-height:1.7}pre{white-space:pre-wrap;font-family:inherit;font-size:14px;background:#f8fafc;padding:24px;border:1px solid #e2e8f0;border-radius:12px}</style>
                </head><body><pre>${briefText.replace(/</g, '&lt;')}</pre><script>window.print();</script></body></html>
              `);
              win.document.close();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-100"
          >
            <Printer className="w-4 h-4" />
            打印 / 另存为 PDF 推荐卡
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
              {copied ? '已复制！' : '一键复制微信推荐文案'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
