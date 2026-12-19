import React, { useMemo } from 'react';
import { AlertTriangle, Award, Clock } from 'lucide-react';
import type { WorkExperience } from '../../shared/types';

interface Props {
  workExperience: WorkExperience[];
  benchmarkKeywords?: string[];
  compact?: boolean;
}

interface ParsedStint {
  company: string;
  title: string;
  startLabel: string;
  endLabel: string;
  startIdx: number;
  endIdx: number;
  months: number;
  isBenchmark: boolean;
  isShort: boolean;
  isLong: boolean;
  summary?: string;
}

type TimelineSegment =
  | { kind: 'stint'; data: ParsedStint }
  | { kind: 'gap'; months: number; from: string; to: string };

function parseYM(str?: string): { y: number; m: number } | null {
  if (!str) return null;
  const m = str.match(/(19\d{2}|20\d{2})\s*[.\-/年]?\s*(\d{1,2})?/);
  if (!m) return null;
  const y = Number(m[1]);
  const month = m[2] ? Math.min(12, Math.max(1, Number(m[2]))) : 6;
  return { y, m: month };
}

function fmtMonths(months: number): string {
  if (months < 12) return `${months}个月`;
  const y = Math.floor(months / 12);
  const m = months % 12;
  return m > 0 ? `${y}年${m}个月` : `${y}年`;
}

const DEFAULT_BENCH_HINTS = [
  '深南电路', '鹏鼎', '臻鼎', '东山精密', '沪电', '沪士', '胜宏', '景旺', '兴森',
  '生益', '健鼎', '欣兴', '崇达', '奥士康', '世运', '依顿', '方正', '博敏', '中京', '杰赛', '美维', '建滔',
];

export const CareerTimeline: React.FC<Props> = ({
  workExperience,
  benchmarkKeywords,
  compact = false,
}) => {
  const { segments, totalSpanMonths, gapCount, shortCount, benchmarkCount } = useMemo(() => {
    const now = new Date();
    const nowIdx = now.getFullYear() * 12 + now.getMonth();
    const benchList = (benchmarkKeywords && benchmarkKeywords.length > 0 ? benchmarkKeywords : DEFAULT_BENCH_HINTS)
      .map((s) => s.toLowerCase())
      .filter((s) => s.length >= 2);

    const parsed: ParsedStint[] = [];
    for (const w of workExperience || []) {
      if (!w.company?.trim()) continue;
      const s = parseYM(w.start_date);
      const isNow = !w.end_date || /至今|目前|现在|present|now/i.test(w.end_date);
      const e = isNow ? { y: now.getFullYear(), m: now.getMonth() + 1 } : parseYM(w.end_date);
      if (!s || !e) continue;
      const startIdx = s.y * 12 + (s.m - 1);
      const endIdx = Math.min(nowIdx, e.y * 12 + (e.m - 1));
      if (endIdx < startIdx) continue;
      const months = Math.max(1, endIdx - startIdx + 1);
      const compLower = w.company.toLowerCase();
      const isBenchmark = benchList.some((b) => compLower.includes(b));
      parsed.push({
        company: w.company,
        title: w.title || '工程师/职员',
        startLabel: `${s.y}.${String(s.m).padStart(2, '0')}`,
        endLabel: isNow ? '至今' : `${e.y}.${String(e.m).padStart(2, '0')}`,
        startIdx,
        endIdx,
        months,
        isBenchmark,
        isShort: months < 12 && !isNow,
        isLong: months >= 36,
        summary: w.summary,
      });
    }

    // 按时间从早到晚排列
    parsed.sort((a, b) => a.startIdx - b.startIdx);

    const segs: TimelineSegment[] = [];
    let gaps = 0;
    for (let i = 0; i < parsed.length; i++) {
      if (i > 0) {
        const gapMonths = parsed[i].startIdx - parsed[i - 1].endIdx - 1;
        if (gapMonths >= 3) {
          gaps++;
          segs.push({
            kind: 'gap',
            months: gapMonths,
            from: parsed[i - 1].endLabel,
            to: parsed[i].startLabel,
          });
        }
      }
      segs.push({ kind: 'stint', data: parsed[i] });
    }

    const span = segs.reduce((sum, s) => sum + (s.kind === 'stint' ? s.data.months : s.months), 0);
    return {
      segments: segs,
      totalSpanMonths: Math.max(1, span),
      gapCount: gaps,
      shortCount: parsed.filter((p) => p.isShort).length,
      benchmarkCount: parsed.filter((p) => p.isBenchmark).length,
    };
  }, [workExperience, benchmarkKeywords]);

  if (segments.length === 0) {
    return (
      <div className="p-3 rounded-lg bg-slate-50 border border-dashed border-slate-200 text-xs text-slate-400 text-center">
        暂无带起止年月的工作经历，补全日期后将自动生成可视化职业轨迹时间轴与空档期诊断
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-gradient-to-b from-slate-50/80 to-white p-3.5 space-y-3">
      {/* 顶部图例与诊断摘要 */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-2 font-semibold text-slate-700">
          <Clock className="w-3.5 h-3.5 text-blue-600" />
          <span>职业轨迹时间轴（跨度 {fmtMonths(totalSpanMonths)}）</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {benchmarkCount > 0 && (
            <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-medium">
              <Award className="w-3 h-3" /> 命中对标厂 {benchmarkCount} 段
            </span>
          )}
          {shortCount > 0 && (
            <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-orange-100 text-orange-800 font-medium">
              <AlertTriangle className="w-3 h-3" /> {shortCount} 段不足1年
            </span>
          )}
          {gapCount > 0 && (
            <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 font-medium">
              <AlertTriangle className="w-3 h-3" /> 发现 {gapCount} 处空档期(≥3月)
            </span>
          )}
        </div>
      </div>

      {/* 按真实月份比例拉长的横向时间条 */}
      <div className="w-full h-8 rounded-lg bg-slate-100 p-1 flex gap-1 overflow-hidden">
        {segments.map((seg, idx) => {
          const months = seg.kind === 'stint' ? seg.data.months : seg.months;
          const pct = Math.max(6, (months / totalSpanMonths) * 100);
          if (seg.kind === 'gap') {
            return (
              <div
                key={`gap-${idx}`}
                style={{ width: `${pct}%` }}
                className="h-full rounded bg-rose-100 border border-dashed border-rose-400 flex items-center justify-center text-[10px] font-semibold text-rose-700 truncate px-1"
                title={`空档期 ${fmtMonths(seg.months)} (${seg.from} ~ ${seg.to})`}
              >
                空档{seg.months}月
              </div>
            );
          }
          const d = seg.data;
          const barClass = d.isBenchmark
            ? 'bg-gradient-to-r from-amber-500 to-amber-400 text-white'
            : d.isShort
              ? 'bg-orange-400 text-white'
              : d.isLong
                ? 'bg-emerald-600 text-white'
                : 'bg-blue-600 text-white';

          return (
            <div
              key={`stint-${idx}`}
              style={{ width: `${pct}%` }}
              className={`h-full rounded ${barClass} flex items-center justify-center text-[10px] font-medium truncate px-1.5 shadow-sm transition-all`}
              title={`${d.company} · ${d.title} (${d.startLabel}~${d.endLabel}, ${fmtMonths(d.months)})`}
            >
              {d.isBenchmark && '★ '}
              {d.company.replace(/股份有限公司|有限责任公司|有限公司/g, '')} ({fmtMonths(d.months)})
            </div>
          );
        })}
      </div>

      {/* 里程碑详情节点卡片 */}
      {!compact && (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {segments.map((seg, idx) => {
            if (seg.kind === 'gap') {
              return (
                <div
                  key={`card-gap-${idx}`}
                  className="shrink-0 w-36 rounded-lg border border-dashed border-rose-300 bg-rose-50/70 p-2 text-[11px] flex flex-col justify-center"
                >
                  <div className="font-semibold text-rose-700">⚠️ 职业空档期</div>
                  <div className="text-rose-600 font-bold mt-0.5">{fmtMonths(seg.months)}</div>
                  <div className="text-[10px] text-rose-500 mt-0.5 tabular-nums">
                    {seg.from} → {seg.to}
                  </div>
                </div>
              );
            }
            const d = seg.data;
            return (
              <div
                key={`card-stint-${idx}`}
                className={`shrink-0 w-52 rounded-lg border p-2.5 text-[11px] space-y-1 ${
                  d.isBenchmark
                    ? 'border-amber-300 bg-amber-50/50'
                    : d.isShort
                      ? 'border-orange-200 bg-orange-50/40'
                      : 'border-slate-200 bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-1 text-[10px] text-slate-500 tabular-nums">
                  <span>{d.startLabel} ~ {d.endLabel}</span>
                  <span className={`font-bold ${d.isShort ? 'text-orange-600' : d.isLong ? 'text-emerald-700' : 'text-blue-700'}`}>
                    {fmtMonths(d.months)}
                  </span>
                </div>
                <div className="font-semibold text-slate-900 truncate" title={d.company}>
                  {d.isBenchmark && <span className="text-amber-600 mr-0.5">★</span>}
                  {d.company}
                </div>
                <div className="text-slate-600 truncate">{d.title}</div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
