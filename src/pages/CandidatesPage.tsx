import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  FolderSearch,
  History,
  Plus,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../api/client';
import { ReviewDrawer } from '../components/ReviewDrawer';
import { useToast } from '../components/Toast';

interface Props {
  refreshTick: number;
  onDataChanged: () => void;
}

export const CandidatesPage: React.FC<Props> = ({ refreshTick, onDataChanged }) => {
  const { showToast } = useToast();
  const [candidates, setCandidates] = useState<any[]>([]);
  const [jobs, setJobs] = useState<any[]>([]);
  const [q, setQ] = useState('');
  const [reviewFilter, setReviewFilter] = useState('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [stabilityFilter, setStabilityFilter] = useState('all');

  const [uploadJobId, setUploadJobId] = useState('');
  const [dupStrategy, setDupStrategy] = useState<'merge' | 'skip' | 'create_new'>('merge');
  const [useDeepSeek, setUseDeepSeek] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadReport, setUploadReport] = useState<any[]>([]);

  // 本地文件夹增量快导状态
  const [showFolderScanner, setShowFolderScanner] = useState(false);
  const [folderPath, setFolderPath] = useState('c:\\Users\\Administrator\\Desktop\\招聘TOOLS\\简历');
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<{
    current: number;
    total: number;
    fileName: string;
    summary?: string;
  } | null>(null);

  const [activeCandidateId, setActiveCandidateId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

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
    setCandidates(cRes.candidates || []);
    setJobs(jRes.jobs || []);
  };

  useEffect(() => {
    load();
  }, [refreshTick, reviewFilter, sourceFilter, stabilityFilter]);

  const handleUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    setUploadReport([]);
    try {
      const res = await api.uploadResumes(files, uploadJobId || undefined, useDeepSeek, dupStrategy);
      setUploadReport(res.uploaded || []);
      showToast(
        `处理完成：新增 ${res.importedCount} 份，智能合并 ${res.mergedCount} 份，跳过 ${res.skippedCount} 份`,
        'success'
      );
      await load();
      onDataChanged();
    } catch (e: any) {
      showToast(`上传解析失败：${e.message}`, 'error');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleScanFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!folderPath.trim()) return;
    setScanning(true);
    setScanProgress({ current: 0, total: 0, fileName: '正在扫描目录文件...' });
    try {
      await api.scanLocalFolderStream(
        {
          folder_path: folderPath.trim(),
          job_id: uploadJobId || undefined,
          duplicate_strategy: dupStrategy,
        },
        (ev) => {
          if (ev.type === 'start') {
            setScanProgress({
              current: 0,
              total: ev.toProcess,
              fileName: `共发现 ${ev.totalFound} 份简历（已入库自动跳过 ${ev.alreadySkipped} 份，本次待处理 ${ev.toProcess} 份）`,
            });
          } else if (ev.type === 'progress') {
            setScanProgress({
              current: ev.current,
              total: ev.total,
              fileName: `${ev.fileName} → ${ev.candidateName || ''} (${ev.action === 'merged' ? '智能合并' : ev.action === 'imported' ? '新增' : '跳过'})`,
            });
          } else if (ev.type === 'done') {
            setScanProgress({
              current: ev.imported + ev.merged,
              total: ev.imported + ev.merged,
              fileName: '扫描入库完成！',
              summary: `✅ 新增 ${ev.imported} 份 · 智能合并 ${ev.merged} 份 · 自动跳过已存在 ${ev.skipped} 份 · 碰撞历史面评预警 ${ev.historicalHits} 人`,
            });
            showToast(`文件夹快导完成：新增 ${ev.imported} 份，合并 ${ev.merged} 份`, 'success');
          } else if (ev.type === 'error') {
            showToast(`扫描异常：${ev.error}`, 'error');
          }
        }
      );
      await load();
      onDataChanged();
    } catch (err: any) {
      showToast(err.message, 'error');
    } finally {
      setScanning(false);
    }
  };

  const handleCreateManual = async () => {
    const res = await api.createCandidate({ name: '新候选人（待完善）', review_status: 'pending_review' });
    await load();
    setActiveCandidateId(res.candidate.id);
  };

  const candidateIdList = candidates.map((c) => c.id);

  return (
    <div className="space-y-5">
      {/* 顶部标题 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">本地简历解析与人工复核中心</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            支持 PDF / Word / 图片离线 OCR · 智能查重合并 · 历史面评碰撞预警 · 连续审阅流 (Ctrl+Enter)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setShowFolderScanner((v) => !v)}
            className={`flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium transition ${
              showFolderScanner
                ? 'bg-blue-600 text-white border-blue-600'
                : 'border-blue-300 bg-blue-50 text-blue-700 hover:bg-blue-100'
            }`}
          >
            <FolderSearch className="w-3.5 h-3.5" />
            本地文件夹一键快导 (300+份)
          </button>
          <button
            onClick={handleCreateManual}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50"
          >
            <Plus className="w-3.5 h-3.5" />
            手工建档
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

      {/* 本地文件夹一键增量扫描面板 */}
      {showFolderScanner && (
        <form onSubmit={handleScanFolder} className="bg-blue-50/70 rounded-xl border border-blue-200 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-blue-900">
              📂 指定本机文件夹全量/增量扫描入库（自动跳过已入库同名文件，适合一次性导入几百份历史简历）
            </div>
            <button
              type="button"
              onClick={() => setFolderPath('c:\\Users\\Administrator\\Desktop\\招聘TOOLS\\简历')}
              className="text-[11px] text-blue-700 underline"
            >
              填入桌面「招聘TOOLS\简历」目录
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              value={folderPath}
              onChange={(e) => setFolderPath(e.target.value)}
              placeholder="输入本机文件夹绝对路径，如 D:\招聘简历库\2026"
              className="flex-1 min-w-[280px] border border-blue-300 rounded-lg px-3 py-1.5 text-sm bg-white"
            />
            <button
              type="submit"
              disabled={scanning}
              className="px-4 py-1.5 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-50"
            >
              {scanning ? '正在流式扫描解析...' : '开始增量扫描入库'}
            </button>
          </div>

          {scanProgress && (
            <div className="bg-white rounded-lg border border-blue-200 p-3 space-y-1.5 text-xs">
              <div className="flex justify-between text-slate-700 font-medium">
                <span className="truncate max-w-[75%]">{scanProgress.fileName}</span>
                {scanProgress.total > 0 && (
                  <span className="tabular-nums text-blue-700">
                    {scanProgress.current} / {scanProgress.total} ({Math.round((scanProgress.current / scanProgress.total) * 100)}%)
                  </span>
                )}
              </div>
              {scanProgress.total > 0 && (
                <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-600 transition-all duration-200"
                    style={{ width: `${Math.min(100, Math.round((scanProgress.current / scanProgress.total) * 100))}%` }}
                  />
                </div>
              )}
              {scanProgress.summary && <div className="text-emerald-700 font-medium pt-0.5">{scanProgress.summary}</div>}
            </div>
          )}
        </form>
      )}

      {/* 拖拽上传区（支持查重策略选择） */}
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          handleUpload(e.dataTransfer.files);
        }}
        className="bg-white rounded-xl border-2 border-dashed border-blue-300 p-5 flex flex-col lg:flex-row items-center justify-between gap-4 hover:border-blue-500 transition"
      >
        <div className="flex items-center gap-4">
          <div className="w-11 h-11 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
            <Upload className="w-5 h-5" />
          </div>
          <div>
            <div className="font-semibold text-slate-800 text-sm">拖拽或批量选择简历文件上传（单次最多 100 份）</div>
            <div className="text-xs text-slate-500 mt-0.5">
              支持 <span className="font-medium text-slate-700">.pdf / .docx / .doc / .png / .jpg</span> · 完整简历自动初核，残缺简历自动进「待复核」队列
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={dupStrategy}
            onChange={(e) => setDupStrategy(e.target.value as any)}
            className="border border-slate-300 rounded-lg px-2.5 py-2 text-xs bg-white"
            title="遇到同手机号或同名同经历候选人时的处理策略"
          >
            <option value="merge">撞单策略：智能合并更新(推荐)</option>
            <option value="skip">撞单策略：直接跳过重复</option>
            <option value="create_new">撞单策略：保留多份分身</option>
          </select>

          <select
            value={uploadJobId}
            onChange={(e) => setUploadJobId(e.target.value)}
            className="border border-slate-300 rounded-lg px-2.5 py-2 text-xs bg-white max-w-[190px]"
          >
            <option value="">上传后自动关联岗位（可选）</option>
            {jobs.map((j) => (
              <option key={j.id} value={j.id}>{j.title}</option>
            ))}
          </select>

          <label className="flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
            <input type="checkbox" checked={useDeepSeek} onChange={(e) => setUseDeepSeek(e.target.checked)} />
            DeepSeek 精提
          </label>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".pdf,.docx,.doc,.png,.jpg,.jpeg,.webp,.bmp"
            className="hidden"
            onChange={(e) => handleUpload(e.target.files)}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50"
          >
            {uploading ? '解析/合并中...' : '选择简历文件'}
          </button>
        </div>
      </div>

      {/* 上传结果反馈与查重/历史面评告警 */}
      {uploadReport.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2 text-xs">
          <div className="flex justify-between items-center font-semibold text-slate-800">
            <span>本次处理 {uploadReport.length} 份简历（点击可直接进入连续复核流）：</span>
            <button onClick={() => setUploadReport([])} className="text-slate-400 hover:text-slate-600">收起</button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {uploadReport.map((r, idx) => (
              <div
                key={`${r.id}-${idx}`}
                onClick={() => setActiveCandidateId(r.id)}
                className="p-2.5 rounded-lg border border-slate-200 hover:border-blue-400 cursor-pointer flex justify-between items-center gap-2"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-slate-900">{r.name}</span>
                    <span className={`px-1.5 py-0.5 rounded text-[10px] ${
                      r.action === 'merged' ? 'bg-indigo-100 text-indigo-700' :
                      r.action === 'skipped' ? 'bg-slate-200 text-slate-600' :
                      'bg-emerald-100 text-emerald-700'
                    }`}>
                      {r.action === 'merged' ? '已合并更新' : r.action === 'skipped' ? '已跳过' : '新入库'}
                    </span>
                  </div>
                  {r.duplicate_warning && <div className="text-indigo-700 mt-0.5">🔄 {r.duplicate_warning}</div>}
                  {r.historical_warning && <div className="text-rose-600 font-medium mt-0.5">🚨 {r.historical_warning}</div>}
                  {r.warning && <div className="text-amber-700 mt-0.5">ℹ️ {r.warning}</div>}
                </div>
                <span className={`px-2 py-0.5 rounded shrink-0 ${
                  r.missing_count > 0 ? 'bg-amber-100 text-amber-800' : 'bg-emerald-50 text-emerald-700'
                }`}>
                  {r.missing_count > 0 ? `缺 ${r.missing_count} 项` : '信息完整'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 搜索筛选条 */}
      <div className="bg-white rounded-xl border border-slate-200 p-3.5 flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && load()}
            placeholder="搜姓名、公司(如深南/景旺)、技能(如压合/CAM/电工证)、电话..."
            className="w-full border border-slate-300 rounded-lg pl-9 pr-3 py-1.5 text-sm"
          />
        </div>
        <select value={reviewFilter} onChange={(e) => setReviewFilter(e.target.value)} className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white">
          <option value="all">全部复核状态 ({candidates.length})</option>
          <option value="pending_review">待人工复核</option>
          <option value="verified">已复核/初核通过</option>
        </select>
        <select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)} className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white">
          <option value="all">全部来源平台</option>
          <option value="BOSS直聘">BOSS直聘</option>
          <option value="猎聘">猎聘</option>
          <option value="PCB人才网">PCB人才网</option>
          <option value="内推">内推</option>
          <option value="其他">其他</option>
        </select>
        <select value={stabilityFilter} onChange={(e) => setStabilityFilter(e.target.value)} className="border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs bg-white">
          <option value="all">全部稳定性</option>
          <option value="极稳(≥3年/跳)">极稳(≥3年/跳)</option>
          <option value="较稳(2~3年/跳)">较稳(2~3年/跳)</option>
          <option value="偏频繁(1~2年/跳)">偏频繁(1~2年/跳)</option>
          <option value="高风险(一年一跳)">高风险(一年一跳)</option>
        </select>
        <button onClick={load} className="px-4 py-1.5 rounded-lg bg-slate-800 text-white text-xs font-medium">搜索</button>
      </div>

      {/* 候选人列表 */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto shadow-sm">
        <table className="w-full text-xs text-left">
          <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
            <tr>
              <th className="px-4 py-3">候选人 / 复核与历史面评</th>
              <th className="px-3 py-3">来源 / 格式</th>
              <th className="px-3 py-3">目标岗位 / 最近经历</th>
              <th className="px-3 py-3">学历 / 年龄 / 工龄</th>
              <th className="px-3 py-3">稳定性</th>
              <th className="px-3 py-3">期望薪资 / 城市</th>
              <th className="px-3 py-3">关联岗位(一人多岗)</th>
              <th className="px-3 py-3">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {candidates.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-12 text-center text-slate-400 text-sm">
                  暂无候选人，可拖入简历文件或点击右上角「本地文件夹一键快导」批量入库
                </td>
              </tr>
            ) : (
              candidates.map((c) => {
                const latest = c.work_experience?.[0];
                return (
                  <tr key={c.id} className={`hover:bg-slate-50 ${c.is_blacklisted ? 'bg-rose-50/40' : ''}`}>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => setActiveCandidateId(c.id)}
                          className="font-semibold text-sm text-blue-700 hover:underline"
                        >
                          {c.name}
                        </button>
                        {c.is_blacklisted && (
                          <span title={`慎用：${c.blacklist_reason}`}>
                            <ShieldAlert className="w-3.5 h-3.5 text-rose-600" />
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        {c.review_status === 'verified' ? (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 text-[10px]">
                            <CheckCircle2 className="w-3 h-3" /> 已复核
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px]">
                            <AlertTriangle className="w-3 h-3" /> 待复核({c.missing_fields?.length || 0}项缺)
                          </span>
                        )}
                        {c.historical_interview && (
                          <span
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-purple-100 text-purple-800 text-[10px] font-medium"
                            title={c.historical_interview}
                          >
                            <History className="w-3 h-3" /> 曾面试过
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <div className="font-medium text-slate-700">{c.source_platform}</div>
                      <div className="text-[11px] text-slate-400 uppercase">{c.file_type}</div>
                    </td>
                    <td className="px-3 py-3 max-w-[240px]">
                      <div className="font-medium text-slate-800 truncate">{c.target_position || '-'}</div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {latest ? `${latest.company} · ${latest.title}` : '未提取到工作经历'}
                      </div>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <div>
                        {c.education_level || '学历待核'}
                        {c.is_full_time === true && <span className="ml-1 text-emerald-600">[统招]</span>}
                        {c.is_full_time === false && <span className="ml-1 text-amber-600">[非全]</span>}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                        {c.age ? `${c.age}岁` : '年龄未知'} · {c.work_years !== null ? `${c.work_years}年` : '工龄未知'}
                      </div>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <span className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                        c.stability_info?.level?.includes('极稳') ? 'bg-emerald-100 text-emerald-700' :
                        c.stability_info?.level?.includes('较稳') ? 'bg-blue-100 text-blue-700' :
                        c.stability_info?.level?.includes('高风险') ? 'bg-rose-100 text-rose-700' :
                        'bg-slate-100 text-slate-600'
                      }`}>
                        {c.stability_info?.level || '待评估'}
                      </span>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <div className="font-medium text-slate-800">
                        {c.expected_salary_min ? `${c.expected_salary_min}${c.expected_salary_max && c.expected_salary_max !== c.expected_salary_min ? `-${c.expected_salary_max}` : ''}K` : c.expected_salary_text || '待确认'}
                      </div>
                      <div className="text-[11px] text-slate-500">{c.target_city || c.current_city || '-'}</div>
                    </td>
                    <td className="px-3 py-3">
                      {c.applications_summary?.length > 0 ? (
                        <div className="space-y-0.5">
                          {c.applications_summary.map((a: any) => (
                            <div key={a.job_id} className="text-[11px] text-slate-700">
                              <span className="font-semibold text-blue-600">{a.match_score ?? '-'}分</span> · {a.stage}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <span className="text-slate-400 text-[11px]">未关联岗位</span>
                      )}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => setActiveCandidateId(c.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-blue-50 text-blue-700 hover:bg-blue-100 font-medium"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          复核
                        </button>
                        <button
                          onClick={async () => {
                            if (!confirm(`确定删除候选人「${c.name}」吗？（物理附件也将同步清理）`)) return;
                            await api.deleteCandidate(c.id);
                            showToast(`已删除「${c.name}」并回收无引用原件`, 'info');
                            load();
                            onDataChanged();
                          }}
                          className="text-slate-400 hover:text-rose-600 p-1"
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

      {/* 左右分屏人工复核抽屉（支持连续审阅流） */}
      {activeCandidateId && (
        <ReviewDrawer
          candidateId={activeCandidateId}
          candidateIds={candidateIdList}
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
