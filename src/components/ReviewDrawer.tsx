import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileText,
  Lock,
  Unlock,
  Plus,
  Sparkles,
  Trash2,
  X,
  Briefcase,
  MessageSquare,
} from 'lucide-react';
import { api } from '../api/client';
import { CareerTimeline } from './CareerTimeline';
import type { Candidate, WorkExperience } from '../../shared/types';
import {
  COMMON_CERTIFICATES,
  EDUCATION_LEVELS,
  PCB_PROCESSES_OPTIONS,
  PCB_PRODUCTS_OPTIONS,
} from '../../shared/types';

interface Props {
  candidateId: string;
  candidateIds?: string[];
  onNavigate?: (nextId: string) => void;
  jobs: any[];
  onClose: () => void;
  onSaved: () => void;
}

export const ReviewDrawer: React.FC<Props> = ({
  candidateId,
  candidateIds = [],
  onNavigate,
  jobs,
  onClose,
  onSaved,
}) => {
  const [form, setForm] = useState<Candidate | null>(null);
  const [followups, setFollowups] = useState<any[]>([]);
  const [applications, setApplications] = useState<any[]>([]);
  const [leftTab, setLeftTab] = useState<'preview' | 'raw'>('preview');
  const [rightTab, setRightTab] = useState<'profile' | 'apps' | 'followups'>('profile');
  const [saving, setSaving] = useState(false);
  const [refining, setRefining] = useState(false);
  const [toast, setToast] = useState('');
  const [customCert, setCustomCert] = useState('');
  const [linkJobId, setLinkJobId] = useState('');
  const [newFollowup, setNewFollowup] = useState({ action_type: '电话沟通', content: '', next_followup_date: '' });

  const load = async () => {
    const res = await api.getCandidateDetail(candidateId);
    setForm(res.candidate);
    setFollowups(res.followups || []);
    setApplications(res.applications || []);
  };

  useEffect(() => {
    setToast('');
    load();
  }, [candidateId]);

  const currentIndex = candidateIds.indexOf(candidateId);
  const prevId = currentIndex > 0 ? candidateIds[currentIndex - 1] : null;
  const nextId = currentIndex >= 0 && currentIndex < candidateIds.length - 1 ? candidateIds[currentIndex + 1] : null;

  const toggleFieldLock = (fieldName: string) => {
    if (!form) return;
    const cur = form.verified_fields || [];
    const next = cur.includes(fieldName) ? cur.filter((k) => k !== fieldName) : [...cur, fieldName];
    setForm({ ...form, verified_fields: next });
  };

  const handleSave = async (markVerified: boolean, goNext = false) => {
    if (!form) return;
    setSaving(true);
    setToast('');
    try {
      const res = await api.updateCandidate(form.id, { ...form, mark_verified: markVerified });
      setForm(res.candidate);
      onSaved();
      if (goNext && nextId && onNavigate) {
        onNavigate(nextId);
        return;
      }
      await load();
      setToast(
        markVerified
          ? '✅ 已确认人工复核！关键字段已锁定，并自动重算所有关联岗位适配分。'
          : '✅ 修改已保存。'
      );
    } catch (e: any) {
      setToast(`❌ ${e.message}`);
    } finally {
      setSaving(false);
    }
  };

  // 快捷键支持：Ctrl+Enter 确认复核并自动切换下一份，Alt+左/右切换人选
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        handleSave(true, Boolean(nextId && onNavigate));
      } else if (e.altKey && e.key === 'ArrowRight' && nextId && onNavigate) {
        e.preventDefault();
        onNavigate(nextId);
      } else if (e.altKey && e.key === 'ArrowLeft' && prevId && onNavigate) {
        e.preventDefault();
        onNavigate(prevId);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (!form) {
    return (
      <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center">
        <div className="bg-white rounded-xl px-6 py-4 text-sm">正在加载候选人档案...</div>
      </div>
    );
  }

  const toggleArrayItem = (field: 'certificates' | 'pcb_products' | 'pcb_processes', val: string) => {
    const list = form[field] || [];
    const next = list.includes(val) ? list.filter((x) => x !== val) : [...list, val];
    setForm({ ...form, [field]: next });
  };

  const handleDeepSeek = async () => {
    setRefining(true);
    setToast('');
    try {
      const res = await api.refineCandidateWithDeepSeek(form.id);
      setForm(res.candidate);
      onSaved();
      setToast(`✅ ${res.message}`);
    } catch (e: any) {
      setToast(`❌ ${e.message}`);
    } finally {
      setRefining(false);
    }
  };

  const handleLinkJob = async () => {
    if (!linkJobId) return;
    await api.scoreJobCandidates(linkJobId, [form.id], false);
    setLinkJobId('');
    await load();
    onSaved();
    setToast('✅ 已关联该岗位并完成 10 维适配度打分！');
  };

  const handleAddFollowup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFollowup.content.trim()) return;
    await api.addFollowup(form.id, newFollowup);
    setNewFollowup({ action_type: '电话沟通', content: '', next_followup_date: '' });
    await load();
  };

  const updateWork = (idx: number, patch: Partial<WorkExperience>) => {
    const next = [...(form.work_experience || [])];
    next[idx] = { ...next[idx], ...patch };
    setForm({ ...form, work_experience: next });
  };

  const locked = new Set(form.verified_fields || []);

  return (
    <div className="fixed inset-0 bg-slate-900/60 z-50 flex">
      <div className="bg-white w-full h-full flex flex-col">
        {/* 顶部操作栏 */}
        <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50">
          <div className="flex items-center gap-3">
            <h2 className="font-bold text-lg text-slate-900">{form.name || '未命名候选人'}</h2>
            <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
              form.review_status === 'verified' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800'
            }`}>
              {form.review_status === 'verified' ? '已人工复核' : '待人工复核'}
            </span>
            <span className="text-xs text-slate-500">
              来源：{form.source_platform} · 解析方式：{form.parse_method}
              {form.ocr_confidence !== null && ` (OCR置信度 ${Math.round(form.ocr_confidence * 100)}%)`}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* 连续审阅流切换器 */}
            {candidateIds.length > 1 && onNavigate && (
              <div className="inline-flex items-center rounded-lg border border-slate-300 bg-white overflow-hidden text-xs mr-1">
                <button
                  type="button"
                  disabled={!prevId}
                  onClick={() => prevId && onNavigate(prevId)}
                  className="px-2 py-1.5 hover:bg-slate-100 disabled:opacity-35 flex items-center gap-0.5"
                  title="上一份 (Alt + ←)"
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> 上一份
                </button>
                <span className="px-2 py-1 text-[11px] text-slate-500 border-x border-slate-200 tabular-nums">
                  {currentIndex + 1} / {candidateIds.length}
                </span>
                <button
                  type="button"
                  disabled={!nextId}
                  onClick={() => nextId && onNavigate(nextId)}
                  className="px-2 py-1.5 hover:bg-slate-100 disabled:opacity-35 flex items-center gap-0.5"
                  title="下一份 (Alt + →)"
                >
                  下一份 <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <button
              onClick={handleDeepSeek}
              disabled={refining}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-600 text-white text-xs font-medium hover:bg-purple-700 disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {refining ? 'DeepSeek精提中...' : 'DeepSeek 深度精提'}
            </button>
            <button
              onClick={() => handleSave(false, false)}
              disabled={saving}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50"
            >
              保存草稿
            </button>
            <button
              onClick={() => handleSave(true, false)}
              disabled={saving}
              className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              确认复核
            </button>
            {nextId && onNavigate && (
              <button
                onClick={() => handleSave(true, true)}
                disabled={saving}
                className="flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 shadow-sm"
                title="快捷键：Ctrl + Enter"
              >
                确认并下一份 →
              </button>
            )}
            <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-500">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {toast && (
          <div className="px-5 py-2 bg-blue-50 border-b border-blue-200 text-xs text-blue-800 flex justify-between">
            <span>{toast}</span>
            <button onClick={() => setToast('')} className="text-blue-500">关闭</button>
          </div>
        )}

        {/* 左右分屏主体 */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12">
          {/* 左侧：原件对照预览 */}
          <div className="lg:col-span-5 border-r border-slate-200 flex flex-col bg-slate-100 min-h-0">
            <div className="px-4 py-2 bg-white border-b border-slate-200 flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700 truncate max-w-[260px]" title={form.file_name}>
                原件：{form.file_name || '手动录入（无附件）'}
              </span>
              <div className="flex gap-1">
                <button
                  onClick={() => setLeftTab('preview')}
                  className={`px-2.5 py-1 rounded ${leftTab === 'preview' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'}`}
                >
                  原件预览
                </button>
                <button
                  onClick={() => setLeftTab('raw')}
                  className={`px-2.5 py-1 rounded ${leftTab === 'raw' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'}`}
                >
                  提取原文
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-auto p-3">
              {leftTab === 'preview' && form.file_path ? (
                form.file_type === 'pdf' ? (
                  <iframe src={form.file_path} className="w-full h-full min-h-[500px] rounded border bg-white" title="PDF预览" />
                ) : form.file_type === 'image' ? (
                  <img src={form.file_path} alt={form.file_name} className="max-w-full rounded border bg-white mx-auto shadow" />
                ) : (
                  <div className="bg-white rounded-lg p-4 border text-xs whitespace-pre-wrap leading-relaxed text-slate-700">
                    <div className="text-amber-700 bg-amber-50 p-2 rounded mb-3">Word 文档已自动提取正文如下，可直接对照右侧复核：</div>
                    {form.raw_text || '暂无提取文本'}
                  </div>
                )
              ) : (
                <pre className="bg-white rounded-lg p-4 border text-xs whitespace-pre-wrap leading-relaxed text-slate-700 font-sans">
                  {form.raw_text || '暂无提取原文'}
                </pre>
              )}
            </div>
          </div>

          {/* 右侧：结构化人工复核 + 一人多岗 + 跟进时间轴 */}
          <div className="lg:col-span-7 flex flex-col min-h-0 bg-white">
            <div className="px-5 pt-3 border-b border-slate-200 flex items-center gap-4 text-sm">
              <button
                onClick={() => setRightTab('profile')}
                className={`pb-2.5 font-medium border-b-2 flex items-center gap-1.5 ${
                  rightTab === 'profile' ? 'border-blue-600 text-blue-600' : 'border-transparent text-slate-500'
                }`}
              >
                <FileText className="w-4 h-4" />
                完整档案与人工复核
              </button>
              <button
                onClick={() => setRightTab('apps')}
                className={`pb-2.5 font-medium border-b-2 flex items-center gap-1.5 ${
                  rightTab === 'apps' ? 'border-blue-600 text-blue-600' : 'border-transparent text-slate-500'
                }`}
              >
                <Briefcase className="w-4 h-4" />
                一人多岗关联 ({applications.length})
              </button>
              <button
                onClick={() => setRightTab('followups')}
                className={`pb-2.5 font-medium border-b-2 flex items-center gap-1.5 ${
                  rightTab === 'followups' ? 'border-blue-600 text-blue-600' : 'border-transparent text-slate-500'
                }`}
              >
                <MessageSquare className="w-4 h-4" />
                跟进时间轴 ({followups.length})
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {rightTab === 'profile' && (
                <>
                  {/* 缺失字段预警条 */}
                  {form.missing_fields && form.missing_fields.length > 0 && (
                    <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
                      <div className="font-semibold flex items-center gap-1.5 mb-1.5">
                        <AlertTriangle className="w-4 h-4 text-amber-600" />
                        系统体检发现以下关键信息缺失或待确认（请对照左侧原件或电话沟通后补齐）：
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {form.missing_fields.map((m) => (
                          <span key={m} className="px-2 py-0.5 rounded bg-amber-200/70 text-amber-900 font-medium">{m}</span>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 1. 基础与联系 */}
                  <Section
                    title="1. 基础与联系方式"
                    action={
                      locked.size > 0 && (
                        <button
                          type="button"
                          onClick={() => setForm({ ...form, verified_fields: [] })}
                          className="text-[11px] text-slate-500 hover:text-rose-600 flex items-center gap-1"
                          title="解除所有字段的人工保护锁，允许DeepSeek重提覆盖"
                        >
                          <Unlock className="w-3 h-3" /> 一键解锁全部字段 ({locked.size})
                        </button>
                      )
                    }
                  >
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                      <Field label="姓名" fieldKey="name" locked={locked.has('name')} onToggleLock={toggleFieldLock}>
                        <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="input" />
                      </Field>
                      <Field label="性别" fieldKey="gender" locked={locked.has('gender')} onToggleLock={toggleFieldLock}>
                        <select value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value })} className="input bg-white">
                          <option value="">未知</option>
                          <option value="男">男</option>
                          <option value="女">女</option>
                        </select>
                      </Field>
                      <Field label="年龄" fieldKey="age" locked={locked.has('age')} onToggleLock={toggleFieldLock}>
                        <input type="number" value={form.age ?? ''} onChange={(e) => setForm({ ...form, age: e.target.value ? Number(e.target.value) : null })} className="input" />
                      </Field>
                      <Field label="手机号" fieldKey="phone" locked={locked.has('phone')} onToggleLock={toggleFieldLock}>
                        <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="input" />
                      </Field>
                      <Field label="微信号" fieldKey="wechat" locked={locked.has('wechat')} onToggleLock={toggleFieldLock}>
                        <input value={form.wechat} onChange={(e) => setForm({ ...form, wechat: e.target.value })} className="input" placeholder="沟通转微信后录入" />
                      </Field>
                      <Field label="邮箱" fieldKey="email" locked={locked.has('email')} onToggleLock={toggleFieldLock}>
                        <input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="input" />
                      </Field>
                      <Field label="籍贯" fieldKey="hometown" locked={locked.has('hometown')} onToggleLock={toggleFieldLock}>
                        <input value={form.hometown} onChange={(e) => setForm({ ...form, hometown: e.target.value })} className="input" />
                      </Field>
                      <Field label="现居城市" fieldKey="current_city" locked={locked.has('current_city')} onToggleLock={toggleFieldLock}>
                        <input value={form.current_city} onChange={(e) => setForm({ ...form, current_city: e.target.value })} className="input" />
                      </Field>
                      <Field label="意向城市" fieldKey="target_city" locked={locked.has('target_city')} onToggleLock={toggleFieldLock}>
                        <input value={form.target_city} onChange={(e) => setForm({ ...form, target_city: e.target.value })} className="input" />
                      </Field>
                      <Field label="异地/倒班/出差接受度">
                        <select value={form.accept_relocation_shift} onChange={(e) => setForm({ ...form, accept_relocation_shift: e.target.value })} className="input bg-white">
                          <option value="待确认">待确认</option>
                          <option value="接受异地与倒班">接受异地与倒班</option>
                          <option value="接受异地/不倒班">接受异地/不倒班</option>
                          <option value="仅本地/可倒班">仅本地/可倒班</option>
                          <option value="仅本地/不倒班">仅本地/不倒班</option>
                        </select>
                      </Field>
                      <Field label="来源平台">
                        <select value={form.source_platform} onChange={(e) => setForm({ ...form, source_platform: e.target.value as any })} className="input bg-white">
                          <option value="BOSS直聘">BOSS直聘</option>
                          <option value="猎聘">猎聘</option>
                          <option value="PCB人才网">PCB人才网</option>
                          <option value="内推">内推</option>
                          <option value="前程无忧">前程无忧</option>
                          <option value="智联招聘">智联招聘</option>
                          <option value="其他">其他</option>
                        </select>
                      </Field>
                      <Field label="目标岗位">
                        <input value={form.target_position} onChange={(e) => setForm({ ...form, target_position: e.target.value })} className="input" />
                      </Field>
                    </div>
                  </Section>

                  {/* 2. 求职意向与薪酬结构 */}
                  <Section title="2. 求职状态与薪酬结构（谈薪关键信息）">
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                      <Field label="求职状态" fieldKey="job_status" locked={locked.has('job_status')} onToggleLock={toggleFieldLock}>
                        <select value={form.job_status} onChange={(e) => setForm({ ...form, job_status: e.target.value })} className="input bg-white">
                          <option value="未知">未知</option>
                          <option value="离职-随时到岗">离职-随时到岗</option>
                          <option value="在职-急看机会">在职-急看机会</option>
                          <option value="在职-观望">在职-观望</option>
                        </select>
                      </Field>
                      <Field label="最快到岗时间">
                        <input value={form.earliest_start} onChange={(e) => setForm({ ...form, earliest_start: e.target.value })} className="input" placeholder="如：随时 / 1个月" />
                      </Field>
                      <Field label="当前薪资结构">
                        <input value={form.current_salary} onChange={(e) => setForm({ ...form, current_salary: e.target.value })} className="input" placeholder="如：18k×14薪" />
                      </Field>
                      <Field label="期望月薪下限 (K)" fieldKey="expected_salary_min" locked={locked.has('expected_salary_min')} onToggleLock={toggleFieldLock}>
                        <input type="number" step="0.5" value={form.expected_salary_min ?? ''} onChange={(e) => setForm({ ...form, expected_salary_min: e.target.value ? Number(e.target.value) : null })} className="input" />
                      </Field>
                      <Field label="期望月薪上限 (K)" fieldKey="expected_salary_max" locked={locked.has('expected_salary_max')} onToggleLock={toggleFieldLock}>
                        <input type="number" step="0.5" value={form.expected_salary_max ?? ''} onChange={(e) => setForm({ ...form, expected_salary_max: e.target.value ? Number(e.target.value) : null })} className="input" />
                      </Field>
                      <Field label="最低可接受底薪">
                        <input value={form.min_acceptable_salary} onChange={(e) => setForm({ ...form, min_acceptable_salary: e.target.value })} className="input" placeholder="如：16K" />
                      </Field>
                    </div>
                    <div className="mt-2">
                      <Field label="离职 / 看机会核心原因">
                        <input value={form.leave_reason} onChange={(e) => setForm({ ...form, leave_reason: e.target.value })} className="input" placeholder="记录核心动机（薪资/发展/距离/原厂变动等）" />
                      </Field>
                    </div>
                  </Section>

                  {/* 3. 学历、统招红线与证书资质 */}
                  <Section title="3. 学历、统招核实与证书资质（红线校验依据）">
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                      <Field label="最高学历" fieldKey="education_level" locked={locked.has('education_level')} onToggleLock={toggleFieldLock}>
                        <select value={form.education_level} onChange={(e) => setForm({ ...form, education_level: e.target.value })} className="input bg-white">
                          <option value="">未知</option>
                          {EDUCATION_LEVELS.filter((x) => x !== '不限').map((e) => <option key={e} value={e}>{e}</option>)}
                        </select>
                      </Field>
                      <Field label="是否统招全日制" fieldKey="is_full_time" locked={locked.has('is_full_time')} onToggleLock={toggleFieldLock}>
                        <select
                          value={form.is_full_time === true ? 'true' : form.is_full_time === false ? 'false' : ''}
                          onChange={(e) => setForm({ ...form, is_full_time: e.target.value === 'true' ? true : e.target.value === 'false' ? false : null })}
                          className="input bg-white"
                        >
                          <option value="">待核实</option>
                          <option value="true">是（统招全日制）</option>
                          <option value="false">否（非全日制/自考等）</option>
                        </select>
                      </Field>
                      <Field label="毕业院校" fieldKey="school" locked={locked.has('school')} onToggleLock={toggleFieldLock}>
                        <input value={form.school} onChange={(e) => setForm({ ...form, school: e.target.value })} className="input" />
                      </Field>
                      <Field label="专业" fieldKey="major" locked={locked.has('major')} onToggleLock={toggleFieldLock}>
                        <input value={form.major} onChange={(e) => setForm({ ...form, major: e.target.value })} className="input" />
                      </Field>
                      <Field label="总工作年限(年)" fieldKey="work_years" locked={locked.has('work_years')} onToggleLock={toggleFieldLock}>
                        <input type="number" step="0.5" value={form.work_years ?? ''} onChange={(e) => setForm({ ...form, work_years: e.target.value ? Number(e.target.value) : null })} className="input" />
                      </Field>
                      <Field label="管理幅度(带队人数)" fieldKey="team_size" locked={locked.has('team_size')} onToggleLock={toggleFieldLock}>
                        <input type="number" value={form.team_size ?? ''} onChange={(e) => setForm({ ...form, team_size: e.target.value ? Number(e.target.value) : null })} className="input" placeholder="经理/总监必填" />
                      </Field>
                    </div>

                    {/* 证书多选 + 自定义 */}
                    <div className="mt-3">
                      <label className="text-xs font-medium text-slate-600 block mb-1.5">持有证书（点击勾选，或自定义添加如「低压电工证」）</label>
                      <div className="flex flex-wrap gap-1.5 mb-2">
                        {Array.from(new Set([...COMMON_CERTIFICATES, ...(form.certificates || [])])).map((cert) => {
                          const on = (form.certificates || []).includes(cert);
                          return (
                            <button
                              type="button"
                              key={cert}
                              onClick={() => toggleArrayItem('certificates', cert)}
                              className={`px-2 py-0.5 rounded text-xs border transition ${
                                on ? 'bg-blue-600 text-white border-blue-600' : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              {cert}
                            </button>
                          );
                        })}
                      </div>
                      <div className="flex gap-2">
                        <input
                          value={customCert}
                          onChange={(e) => setCustomCert(e.target.value)}
                          placeholder="输入其他证书名称..."
                          className="input max-w-xs"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (!customCert.trim()) return;
                            toggleArrayItem('certificates', customCert.trim());
                            setCustomCert('');
                          }}
                          className="px-2.5 py-1 text-xs rounded border border-slate-300 hover:bg-slate-50"
                        >
                          + 添加证书
                        </button>
                      </div>
                    </div>
                  </Section>

                  {/* 4. PCB 制造专业画像 */}
                  <Section title="4. PCB / 制造行业专业画像">
                    <div className="space-y-2.5">
                      <div>
                        <label className="text-xs text-slate-500 block mb-1">擅长产品类型</label>
                        <div className="flex flex-wrap gap-1.5">
                          {PCB_PRODUCTS_OPTIONS.map((p) => {
                            const on = (form.pcb_products || []).includes(p);
                            return (
                              <button
                                type="button"
                                key={p}
                                onClick={() => toggleArrayItem('pcb_products', p)}
                                className={`px-2 py-0.5 rounded text-xs border ${on ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-slate-50 text-slate-600 border-slate-200'}`}
                              >
                                {p}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      <div>
                        <label className="text-xs text-slate-500 block mb-1">擅长制程 / 模块</label>
                        <div className="flex flex-wrap gap-1.5">
                          {PCB_PROCESSES_OPTIONS.map((p) => {
                            const on = (form.pcb_processes || []).includes(p);
                            return (
                              <button
                                type="button"
                                key={p}
                                onClick={() => toggleArrayItem('pcb_processes', p)}
                                className={`px-2 py-0.5 rounded text-xs border ${on ? 'bg-teal-600 text-white border-teal-600' : 'bg-slate-50 text-slate-600 border-slate-200'}`}
                              >
                                {p}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </Section>

                  {/* 5. 工作经历与稳定性 */}
                  <Section
                    title={`5. 工作经历（自动稳定性评估：${form.stability_info?.level || '待评估'}）`}
                    action={
                      <button
                        type="button"
                        onClick={() =>
                          setForm({
                            ...form,
                            work_experience: [
                              ...(form.work_experience || []),
                              { company: '', title: '', start_date: '', end_date: '', summary: '' },
                            ],
                          })
                        }
                        className="text-xs text-blue-600 hover:underline flex items-center gap-0.5"
                      >
                        <Plus className="w-3.5 h-3.5" /> 添加一段经历
                      </button>
                    }
                  >
                    {form.stability_info?.note && (
                      <div className="text-xs text-slate-600 bg-slate-50 p-2 rounded mb-2.5">{form.stability_info.note}</div>
                    )}
                    <div className="mb-3">
                      <CareerTimeline workExperience={form.work_experience || []} />
                    </div>
                    <div className="space-y-2">
                      {(form.work_experience || []).map((w, idx) => (
                        <div key={idx} className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/50 space-y-2">
                          <div className="grid grid-cols-12 gap-2">
                            <input
                              placeholder="公司名称"
                              value={w.company}
                              onChange={(e) => updateWork(idx, { company: e.target.value })}
                              className="input col-span-5"
                            />
                            <input
                              placeholder="职位"
                              value={w.title}
                              onChange={(e) => updateWork(idx, { title: e.target.value })}
                              className="input col-span-3"
                            />
                            <input
                              placeholder="开始(YYYY-MM)"
                              value={w.start_date}
                              onChange={(e) => updateWork(idx, { start_date: e.target.value })}
                              className="input col-span-2"
                            />
                            <div className="col-span-2 flex gap-1">
                              <input
                                placeholder="结束/至今"
                                value={w.end_date}
                                onChange={(e) => updateWork(idx, { end_date: e.target.value })}
                                className="input w-full"
                              />
                              <button
                                type="button"
                                onClick={() => setForm({ ...form, work_experience: form.work_experience.filter((_, i) => i !== idx) })}
                                className="text-slate-400 hover:text-rose-600 px-1"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                          <input
                            placeholder="核心职责 / 业绩亮点"
                            value={w.summary || ''}
                            onChange={(e) => updateWork(idx, { summary: e.target.value })}
                            className="input w-full"
                          />
                        </div>
                      ))}
                    </div>
                  </Section>

                  {/* 6. 备注与风控黑名单 */}
                  <Section title="6. 综合备注与风控标记">
                    <textarea
                      rows={3}
                      value={form.notes}
                      onChange={(e) => setForm({ ...form, notes: e.target.value })}
                      placeholder="记录面试印象、家庭情况、背调线索等..."
                      className="input w-full"
                    />
                    <div className="mt-2 flex items-center gap-3">
                      <label className="flex items-center gap-1.5 text-xs text-rose-700 font-medium cursor-pointer">
                        <input
                          type="checkbox"
                          checked={form.is_blacklisted}
                          onChange={(e) => setForm({ ...form, is_blacklisted: e.target.checked })}
                        />
                        标记为慎用 / 黑名单（放鸽子/造假等）
                      </label>
                      {form.is_blacklisted && (
                        <input
                          value={form.blacklist_reason}
                          onChange={(e) => setForm({ ...form, blacklist_reason: e.target.value })}
                          placeholder="填写慎用/黑名单原因..."
                          className="input flex-1 border-rose-300"
                        />
                      )}
                    </div>
                  </Section>
                </>
              )}

              {/* Tab 2: 一人多岗关联 */}
              {rightTab === 'apps' && (
                <div className="space-y-4">
                  <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 flex flex-wrap items-center gap-2">
                    <select
                      value={linkJobId}
                      onChange={(e) => setLinkJobId(e.target.value)}
                      className="border border-blue-300 rounded-lg px-3 py-1.5 text-sm bg-white flex-1"
                    >
                      <option value="">选择要关联的在招岗位（支持一人多岗）...</option>
                      {jobs.map((j) => (
                        <option key={j.id} value={j.id}>{j.title}（{j.department}）</option>
                      ))}
                    </select>
                    <button
                      onClick={handleLinkJob}
                      disabled={!linkJobId}
                      className="px-4 py-1.5 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-50"
                    >
                      + 关联并计算 10 维分
                    </button>
                  </div>

                  {applications.length === 0 ? (
                    <div className="text-center py-10 text-sm text-slate-400">暂未关联任何岗位，请在上方选择岗位进行适配度打分</div>
                  ) : (
                    applications.map((a) => (
                      <div key={a.id} className="p-4 rounded-xl border border-slate-200 space-y-2">
                        <div className="flex items-center justify-between">
                          <div>
                            <div className="font-semibold text-slate-900">{a.job_title}</div>
                            <div className="text-xs text-slate-500">{a.job_department} · 当前阶段：{a.stage}</div>
                          </div>
                          <div className="text-right">
                            <span className="text-2xl font-bold text-blue-600">{a.match_score ?? '-'}</span>
                            <span className="text-xs text-slate-500 ml-1">分 ({a.match_detail?.grade || '-'})</span>
                          </div>
                        </div>
                        {a.match_detail?.redlines?.some((r: any) => !r.passed) && (
                          <div className="p-2 rounded bg-rose-50 border border-rose-200 text-xs text-rose-700 space-y-0.5">
                            {a.match_detail.redlines.filter((r: any) => !r.passed).map((r: any) => (
                              <div key={r.rule_id}>🚫 触发红线「{r.label}」：{r.reason}</div>
                            ))}
                          </div>
                        )}
                        <div className="grid grid-cols-2 md:grid-cols-5 gap-1.5 pt-1">
                          {(a.match_detail?.dimensions || []).map((d: any) => (
                            <div key={d.key} className="px-2 py-1 rounded bg-slate-50 border text-[11px]" title={d.reason}>
                              <div className="text-slate-500">{d.label}</div>
                              <div className="font-semibold text-slate-800">{d.score}分</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* Tab 3: 跟进时间轴 */}
              {rightTab === 'followups' && (
                <div className="space-y-4">
                  <form onSubmit={handleAddFollowup} className="p-3 rounded-lg bg-slate-50 border space-y-2">
                    <div className="flex gap-2">
                      <select
                        value={newFollowup.action_type}
                        onChange={(e) => setNewFollowup({ ...newFollowup, action_type: e.target.value })}
                        className="border rounded px-2.5 py-1.5 text-xs bg-white"
                      >
                        <option value="电话沟通">电话沟通</option>
                        <option value="微信联系">微信联系</option>
                        <option value="推荐业务">推荐业务</option>
                        <option value="面试反馈">面试反馈</option>
                        <option value="谈薪记录">谈薪记录</option>
                      </select>
                      <input
                        type="date"
                        value={newFollowup.next_followup_date}
                        onChange={(e) => setNewFollowup({ ...newFollowup, next_followup_date: e.target.value })}
                        className="border rounded px-2.5 py-1.5 text-xs bg-white"
                        title="下次跟进提醒日期"
                      />
                    </div>
                    <textarea
                      required
                      rows={2}
                      value={newFollowup.content}
                      onChange={(e) => setNewFollowup({ ...newFollowup, content: e.target.value })}
                      placeholder="记录沟通要点、薪资意向、面试官反馈..."
                      className="w-full border rounded px-2.5 py-1.5 text-sm bg-white"
                    />
                    <div className="flex justify-end">
                      <button type="submit" className="px-3.5 py-1.5 rounded bg-blue-600 text-white text-xs font-medium">记录跟进</button>
                    </div>
                  </form>

                  <div className="space-y-2.5">
                    {followups.map((f) => (
                      <div key={f.id} className="p-3 rounded-lg border border-slate-200 text-sm">
                        <div className="flex justify-between text-xs text-slate-500 mb-1">
                          <span className="font-medium text-blue-700">{f.action_type}</span>
                          <span>{f.created_at.slice(0, 16).replace('T', ' ')}</span>
                        </div>
                        <div className="text-slate-800 whitespace-pre-wrap">{f.content}</div>
                        {f.next_followup_date && (
                          <div className="text-xs text-amber-700 mt-1">⏰ 下次跟进提醒：{f.next_followup_date}</div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <style>{`
        .input {
          width: 100%;
          border: 1px solid #cbd5e1;
          border-radius: 0.5rem;
          padding: 0.35rem 0.6rem;
          font-size: 0.8125rem;
          outline: none;
        }
        .input:focus {
          border-color: #2563eb;
          box-shadow: 0 0 0 2px rgba(37,99,235,0.12);
        }
      `}</style>
    </div>
  );
};

const Section: React.FC<{ title: string; action?: React.ReactNode; children: React.ReactNode }> = ({ title, action, children }) => (
  <div className="border border-slate-200 rounded-xl p-4">
    <div className="flex items-center justify-between mb-3">
      <h3 className="font-semibold text-sm text-slate-800">{title}</h3>
      {action}
    </div>
    {children}
  </div>
);

const Field: React.FC<{
  label: string;
  fieldKey?: string;
  locked?: boolean;
  onToggleLock?: (key: string) => void;
  children: React.ReactNode;
}> = ({ label, fieldKey, locked, onToggleLock, children }) => (
  <div>
    <label className="text-[11px] font-medium text-slate-500 flex items-center justify-between mb-1">
      <span>{label}</span>
      {fieldKey && onToggleLock && (
        <button
          type="button"
          onClick={() => onToggleLock(fieldKey)}
          className={`p-0.5 rounded transition ${
            locked ? 'text-emerald-600 hover:bg-emerald-50' : 'text-slate-300 hover:text-slate-500'
          }`}
          title={locked ? '已人工锁定（AI/合并不会覆盖），点击可解锁' : '未锁定，点击可手动加锁保护'}
        >
          {locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
        </button>
      )}
    </label>
    {children}
  </div>
);
