import React, { useEffect, useRef, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Copy,
  Download,
  HardDriveDownload,
  History,
  KeyRound,
  Plus,
  Puzzle,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../api/client';
import { useToast } from '../components/Toast';

interface Props {
  onDataRestored: () => void;
}

export const SettingsPage: React.FC<Props> = ({ onDataRestored }) => {
  const { showToast } = useToast();
  const [settings, setSettings] = useState<any>(null);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [benchmarks, setBenchmarks] = useState<any[]>([]);
  const [snapshots, setSnapshots] = useState<any[]>([]);
  const [newBench, setNewBench] = useState({ name: '', aliases: '', tier: 'Tier 1', category: 'PCB制造', notes: '' });
  const [msg, setMsg] = useState('');
  const [testing, setTesting] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const zipRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    const [s, b, snap] = await Promise.all([
      api.getSettings(),
      api.getBenchmarks(),
      api.getSnapshots(),
    ]);
    setSettings(s);
    setBenchmarks(b.benchmarks || []);
    setSnapshots(snap.snapshots || []);
  };

  useEffect(() => {
    load();
  }, []);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('');
    await api.saveSettings({
      ...(apiKeyInput.trim() ? { deepseek_api_key: apiKeyInput.trim() } : {}),
      deepseek_base_url: settings.deepseek_base_url,
      deepseek_model: settings.deepseek_model,
      default_recruiter: settings.default_recruiter,
      default_city: settings.default_city,
    });
    setApiKeyInput('');
    await load();
    setMsg('✅ 系统配置已保存！');
  };

  const handleTestDeepSeek = async () => {
    setTesting(true);
    setMsg('');
    try {
      const res = await api.testDeepSeek();
      setMsg(`✅ DeepSeek 连接成功（模型：${res.model}，回复：${res.reply}）`);
    } catch (e: any) {
      setMsg(`❌ ${e.message}`);
    } finally {
      setTesting(false);
    }
  };

  const handleAddBenchmark = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBench.name.trim()) return;
    await api.addBenchmark(newBench);
    setNewBench({ name: '', aliases: '', tier: 'Tier 1', category: 'PCB制造', notes: '' });
    await load();
  };

  const handleRestoreZip = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!confirm('导入同步包将覆盖当前电脑上的本地数据库与简历附件，确定继续吗？')) {
      if (zipRef.current) zipRef.current.value = '';
      return;
    }
    setRestoring(true);
    setMsg('');
    try {
      const res = await api.restoreSyncZip(file);
      setMsg(`✅ ${res.message}`);
      await load();
      onDataRestored();
    } catch (err: any) {
      setMsg(`❌ ${err.message}`);
    } finally {
      setRestoring(false);
      if (zipRef.current) zipRef.current.value = '';
    }
  };

  if (!settings) return <div className="text-sm text-slate-500">加载配置中...</div>;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">DeepSeek 模型、对标公司库与多设备同步</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          所有数据保存在本地 data/ 目录，支持公司电脑与家里电脑一键打包同步
        </p>
      </div>

      {msg && (
        <div className="px-4 py-2.5 rounded-lg bg-blue-50 border border-blue-200 text-sm text-blue-800 flex justify-between">
          <span>{msg}</span>
          <button onClick={() => setMsg('')} className="text-blue-500 text-xs">关闭</button>
        </div>
      )}

      {/* 0. 浏览器扩展联动（PCB人才网低风险提效助手） */}
      <div className="bg-white rounded-xl border border-emerald-200 p-5 shadow-sm space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2 font-semibold text-slate-900">
            <Puzzle className="w-5 h-5 text-emerald-600" />
            PCB 人才网浏览器提效助手（纯本地联动 · 零爬虫请求）
          </div>
          <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-xs font-medium border border-emerald-200">
            Bridge API 已就绪
          </span>
        </div>
        <p className="text-xs text-slate-600 leading-relaxed">
          在 Chrome / Edge 扩展管理页开启「开发者模式」→「加载已解压的扩展程序」，选择目录：
          <code className="mx-1 px-1.5 py-0.5 bg-slate-100 rounded text-slate-800">{settings.extension_dir}</code>
          ，然后粘贴下方本机联动密钥即可在 PCB 人才网实现：列表页无感查重、大厂高亮、看电话前 1 秒 10 维度打分、下载简历自动归档入库。
        </p>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <div className="flex-1 min-w-[260px] flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs">
            <span className="text-slate-500 shrink-0">本机联动密钥 (Bridge Token):</span>
            <code className="font-mono text-slate-800 select-all truncate">{settings.bridge_token}</code>
          </div>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(settings.bridge_token || '');
              showToast('已复制 Bridge Token 到剪贴板', 'success');
            }}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700"
          >
            <Copy className="w-3.5 h-3.5" /> 复制密钥
          </button>
          <button
            type="button"
            onClick={async () => {
              if (!confirm('重置密钥后，旧密钥将立即失效，需重新粘贴到浏览器插件中。确定重置吗？')) return;
              const r = await api.rotateBridgeToken();
              setSettings({ ...settings, bridge_token: r.bridge_token });
              showToast('已生成新的 Bridge Token', 'success');
            }}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50"
          >
            <RefreshCw className="w-3.5 h-3.5" /> 重置密钥
          </button>
        </div>

        <label className="flex items-center gap-2 text-xs text-slate-700 pt-1 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={Boolean(settings.bridge_auto_archive_downloads)}
            onChange={async (e) => {
              const checked = e.target.checked;
              setSettings({ ...settings, bridge_auto_archive_downloads: checked });
              await api.saveSettings({ bridge_auto_archive_downloads: checked });
              showToast(checked ? '已开启下载简历自动归档入库' : '已关闭下载自动归档', 'info');
            }}
            className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
          />
          <span>在 PCB 人才网点击「下载简历」后，自动将原件归档至 <code>data/uploads/</code> 并智能查重入库</span>
        </label>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span className="text-xs text-slate-500 shrink-0">额外规范命名归档目录:</span>
          <input
            type="text"
            value={settings.bridge_archive_dir || ''}
            onChange={(e) => setSettings({ ...settings, bridge_archive_dir: e.target.value })}
            placeholder="例如：E:\Administrator\Documents（留空则仅存于 X-TOOLS 内部）"
            className="flex-1 min-w-[240px] border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-mono"
          />
          <button
            type="button"
            onClick={async () => {
              await api.saveSettings({ bridge_archive_dir: settings.bridge_archive_dir || '' });
              showToast('已保存简历归档目录', 'success');
            }}
            className="px-3 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-700 text-xs font-medium hover:bg-emerald-100"
          >
            保存目录
          </button>
        </div>
      </div>

      {/* 1. 多设备同步中心 */}
      <div className="bg-white rounded-xl border border-blue-200 p-5 shadow-sm space-y-3">
        <div className="flex items-center gap-2 font-semibold text-slate-900">
          <HardDriveDownload className="w-5 h-5 text-blue-600" />
          多设备同步（公司电脑 ↔ 家里电脑一键迁移）
        </div>
        <p className="text-xs text-slate-600 leading-relaxed">
          点击「导出完整同步包」会将你的 SQLite 数据库（候选人档案、复核锁、10维打分、岗位红线、邀约统计表）连同全部原始 PDF/Word/图片简历一起打包为 <code>.zip</code>。拷贝到另一台电脑后，点「导入恢复同步包」即可 100% 还原工作进度。
        </p>
        <div className="flex flex-wrap gap-3 pt-1">
          <a
            href="/api/settings/sync/export"
            className="flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
          >
            <Download className="w-4 h-4" />
            一键导出完整同步包 (.zip)
          </a>
          <input ref={zipRef} type="file" accept=".zip" className="hidden" onChange={handleRestoreZip} />
          <button
            onClick={() => zipRef.current?.click()}
            disabled={restoring}
            className="flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50 disabled:opacity-50"
          >
            <Upload className="w-4 h-4" />
            {restoring ? '正在恢复同步包...' : '导入并恢复同步包 (.zip)'}
          </button>
        </div>
      </div>

      {/* 2. 本地自动快照备份（防误操作后悔药） */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold text-slate-900">
            <History className="w-5 h-5 text-amber-600" />
            本地自动快照备份（防误删 / 防错导“后悔药”，自动保留最近 8 份）
          </div>
          <button
            type="button"
            onClick={async () => {
              await api.createSnapshot('手动保存点');
              await load();
              showToast('已创建当前数据库快照保存点', 'success');
            }}
            className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-800 text-xs font-medium hover:bg-amber-100"
          >
            <Plus className="w-3.5 h-3.5" /> 立即创建快照保存点
          </button>
        </div>
        <p className="text-xs text-slate-500">
          每次执行「覆盖导入 Excel」、「恢复多设备同步包」或「批量删除」前，系统都会自动保存一份快照，随时可一键无损回滚。
        </p>
        {snapshots.length === 0 ? (
          <div className="text-xs text-slate-400 py-2">暂无历史快照，可点击右上角手动创建一个保存点</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {snapshots.map((sn) => (
              <div key={sn.file_name} className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/60 flex items-center justify-between text-xs">
                <div className="min-w-0">
                  <div className="font-medium text-slate-800 truncate">{sn.reason}</div>
                  <div className="text-[11px] text-slate-500 tabular-nums">
                    {sn.created_at.slice(0, 19).replace('T', ' ')} · {sn.size_kb} KB
                  </div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    if (!confirm(`确定回滚到快照「${sn.reason} (${sn.created_at.slice(0, 16).replace('T', ' ')})」吗？`)) return;
                    const r = await api.restoreSnapshot(sn.file_name);
                    showToast(r.message, 'success');
                    await load();
                    onDataRestored();
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white border border-slate-300 text-slate-700 hover:border-blue-500 hover:text-blue-600 shrink-0"
                >
                  <RotateCcw className="w-3 h-3" /> 一键回滚
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 3. DeepSeek 模型配置 */}
      <form onSubmit={handleSaveSettings} className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 font-semibold text-slate-900">
            <KeyRound className="w-5 h-5 text-purple-600" />
            DeepSeek API 配置（不填也可纯本地规则+OCR运行）
          </div>
          {settings.deepseek_api_key_set && (
            <span className="inline-flex items-center gap-1 text-xs text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-full">
              <CheckCircle2 className="w-3.5 h-3.5" /> 已配置 ({settings.deepseek_api_key_masked})
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
          <div>
            <label className="text-xs text-slate-500 block mb-1">DeepSeek API Key（留空则保持当前不变）</label>
            <input
              type="password"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder={settings.deepseek_api_key_set ? '已配置，如需更换请重新输入 sk-...' : '输入 DeepSeek API Key (sk-...)'}
              className="w-full border border-slate-300 rounded-lg px-3 py-2"
            />
          </div>
          <div>
            <label className="text-xs text-slate-500 block mb-1">模型名称</label>
            <select
              value={settings.deepseek_model}
              onChange={(e) => setSettings({ ...settings, deepseek_model: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 bg-white"
            >
              <option value="deepseek-chat">deepseek-chat (DeepSeek-V3，速度快/性价比最高)</option>
              <option value="deepseek-reasoner">deepseek-reasoner (DeepSeek-R1，深度推理)</option>
            </select>
          </div>
          <div>
            <label className="text-xs text-slate-500 block mb-1">API Base URL（兼容 OpenAI 协议）</label>
            <input
              value={settings.deepseek_base_url}
              onChange={(e) => setSettings({ ...settings, deepseek_base_url: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-3 py-2"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-xs text-slate-500 block mb-1">默认招聘负责人</label>
              <input
                value={settings.default_recruiter}
                onChange={(e) => setSettings({ ...settings, default_recruiter: e.target.value })}
                className="w-full border border-slate-300 rounded-lg px-3 py-2"
              />
            </div>
            <div>
              <label className="text-xs text-slate-500 block mb-1">默认工作城市</label>
              <input
                value={settings.default_city}
                onChange={(e) => setSettings({ ...settings, default_city: e.target.value })}
                className="w-full border border-slate-300 rounded-lg px-3 py-2"
              />
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button type="submit" className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800">
            保存配置
          </button>
          <button
            type="button"
            onClick={handleTestDeepSeek}
            disabled={testing}
            className="px-4 py-2 rounded-lg border border-purple-300 bg-purple-50 text-purple-700 text-sm font-medium hover:bg-purple-100 disabled:opacity-50"
          >
            {testing ? '测试中...' : '测试 DeepSeek 连接'}
          </button>
        </div>
      </form>

      {/* 3. PCB/制造行业对标公司库（用于 10 维打分 + Phase 3 Mapping 沉淀） */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4">
        <div className="flex items-center gap-2 font-semibold text-slate-900">
          <Building2 className="w-5 h-5 text-emerald-600" />
          PCB / 制造行业对标公司库（已预置 {benchmarks.length} 家，直接参与 10 维打分加权）
        </div>

        <form onSubmit={handleAddBenchmark} className="grid grid-cols-1 md:grid-cols-12 gap-2 text-xs">
          <input
            required
            placeholder="公司全称（如：深南电路股份有限公司）"
            value={newBench.name}
            onChange={(e) => setNewBench({ ...newBench, name: e.target.value })}
            className="md:col-span-3 border rounded-lg px-2.5 py-2"
          />
          <input
            placeholder="简称/子公司别名（逗号分隔）"
            value={newBench.aliases}
            onChange={(e) => setNewBench({ ...newBench, aliases: e.target.value })}
            className="md:col-span-3 border rounded-lg px-2.5 py-2"
          />
          <select
            value={newBench.tier}
            onChange={(e) => setNewBench({ ...newBench, tier: e.target.value })}
            className="md:col-span-2 border rounded-lg px-2.5 py-2 bg-white"
          >
            <option value="Tier 1">Tier 1 (头部标杆 100分)</option>
            <option value="Tier 2">Tier 2 (重点对标 85分)</option>
            <option value="Tier 3">Tier 3 (行业相关 70分)</option>
          </select>
          <input
            placeholder="细分领域（如 HDI/汽车板）"
            value={newBench.category}
            onChange={(e) => setNewBench({ ...newBench, category: e.target.value })}
            className="md:col-span-2 border rounded-lg px-2.5 py-2"
          />
          <button type="submit" className="md:col-span-2 flex items-center justify-center gap-1 bg-emerald-600 text-white rounded-lg font-medium hover:bg-emerald-700 py-2">
            <Plus className="w-3.5 h-3.5" /> 添加对标企业
          </button>
        </form>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {benchmarks.map((b) => (
            <div key={b.id} className="p-3 rounded-lg border border-slate-200 flex justify-between items-start text-xs">
              <div>
                <div className="flex items-center gap-1.5">
                  <span className="font-semibold text-slate-800">{b.name}</span>
                  <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                    b.tier === 'Tier 1' ? 'bg-emerald-100 text-emerald-800' :
                    b.tier === 'Tier 2' ? 'bg-blue-100 text-blue-800' : 'bg-slate-100 text-slate-600'
                  }`}>{b.tier}</span>
                </div>
                <div className="text-slate-500 mt-0.5">别名：{(b.aliases || []).join('、') || '-'}</div>
                <div className="text-slate-400 mt-0.5">{b.category}{b.notes ? ` · ${b.notes}` : ''}</div>
              </div>
              <button
                onClick={async () => { await api.deleteBenchmark(b.id); load(); }}
                className="text-slate-400 hover:text-rose-600 p-1"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
