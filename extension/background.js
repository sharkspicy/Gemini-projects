// X-TOOLS × PCB人才网 Background Service Worker (Manifest V3)
// 职责：
// 1. 代理 Content Script 与本机 X-TOOLS (127.0.0.1:3100) 的安全通信（附带 X-Bridge-Token）
// 2. 监听 pcbjob.com 简历下载完成事件，自动将原件归档入库 X-TOOLS

const DEFAULT_CONFIG = {
  apiBase: 'http://127.0.0.1:3100',
  bridgeToken: '',
  selectedJobId: '',
  autoArchive: true,
};

async function getConfig() {
  const data = await chrome.storage.local.get([
    'apiBase',
    'bridgeToken',
    'selectedJobId',
    'autoArchive',
  ]);
  return { ...DEFAULT_CONFIG, ...data };
}

async function bridgeFetch(path, options = {}) {
  const cfg = await getConfig();
  if (!cfg.bridgeToken) {
    throw new Error('尚未配置 Bridge Token，请点击浏览器右上角插件图标粘贴 X-TOOLS 设置页中的密钥');
  }
  const base = (cfg.apiBase || 'http://127.0.0.1:3100').replace(/\/+$/, '');
  const headers = {
    'Content-Type': 'application/json',
    'X-Bridge-Token': cfg.bridgeToken,
    ...(options.headers || {}),
  };

  let resp;
  try {
    resp = await fetch(`${base}${path}`, {
      method: options.method || 'GET',
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
  } catch (err) {
    throw new Error(`无法连接本机 X-TOOLS (${base})，请确认已启动 X-TOOLS 服务`);
  }

  const json = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(json.error || `X-TOOLS 接口返回错误 (${resp.status})`);
  }
  return json;
}

// 统一消息路由
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return false;

  (async () => {
    try {
      switch (msg.type) {
        case 'GET_CONFIG': {
          const cfg = await getConfig();
          sendResponse({ ok: true, config: cfg });
          return;
        }
        case 'SAVE_CONFIG': {
          await chrome.storage.local.set(msg.payload || {});
          const cfg = await getConfig();
          sendResponse({ ok: true, config: cfg });
          return;
        }
        case 'BRIDGE_PING': {
          const data = await bridgeFetch('/api/bridge/ping');
          sendResponse({ ok: true, data });
          return;
        }
        case 'BRIDGE_JOBS': {
          const data = await bridgeFetch('/api/bridge/jobs');
          sendResponse({ ok: true, data });
          return;
        }
        case 'BRIDGE_CHECK_BATCH': {
          const data = await bridgeFetch('/api/bridge/check-batch', {
            method: 'POST',
            body: msg.payload,
          });
          sendResponse({ ok: true, data });
          return;
        }
        case 'BRIDGE_PREVIEW_SCORE': {
          const data = await bridgeFetch('/api/bridge/preview-score', {
            method: 'POST',
            body: msg.payload,
          });
          sendResponse({ ok: true, data });
          return;
        }
        case 'BRIDGE_INGEST_PAGE': {
          const data = await bridgeFetch('/api/bridge/ingest-page', {
            method: 'POST',
            body: msg.payload,
          });
          sendResponse({ ok: true, data });
          return;
        }
        case 'SET_ACTIVE_RESUME': {
          // 记录当前正在查看的简历上下文，供下载完成自动归档时关联 eid/姓名/手机号/岗位
          await chrome.storage.session.set({
            lastActiveResume: {
              ...(msg.payload || {}),
              tabId: sender?.tab?.id || null,
              updatedAt: Date.now(),
            },
          });
          // 同步转发给同 tab 的顶层窗口悬浮面板
          if (sender?.tab?.id) {
            chrome.tabs.sendMessage(sender.tab.id, {
              type: 'RESUME_IFRAME_UPDATED',
              payload: msg.payload,
            }).catch(() => {});
          }
          sendResponse({ ok: true });
          return;
        }
        default:
          sendResponse({ ok: false, error: `未知消息类型: ${msg.type}` });
      }
    } catch (err) {
      sendResponse({ ok: false, error: err?.message || String(err) });
    }
  })();

  return true; // 保持异步 sendResponse 通道
});

// 监听 PCB 人才网简历下载完成 -> 自动归档至 X-TOOLS
chrome.downloads.onChanged.addListener(async (delta) => {
  if (!delta.state || delta.state.current !== 'complete') return;

  try {
    const cfg = await getConfig();
    if (!cfg.autoArchive || !cfg.bridgeToken) return;

    const items = await chrome.downloads.search({ id: delta.id });
    const item = items && items[0];
    if (!item || !item.filename) return;

    const urlStr = `${item.finalUrl || ''} ${item.url || ''} ${item.referrer || ''}`.toLowerCase();
    if (!urlStr.includes('pcbjob.com')) return;

    // 尝试从下载 URL 中提取简历 ID (如 c=resume_word&id=518495)
    const idMatch = urlStr.match(/[?&](?:id|eid)=(\d+)/);
    const urlEid = idMatch ? idMatch[1] : '';

    const sess = await chrome.storage.session.get(['lastActiveResume']);
    const ctx = sess.lastActiveResume || {};
    const matchedCtx =
      ctx && (!urlEid || !ctx.external_resume_id || String(ctx.external_resume_id) === String(urlEid))
        ? ctx
        : {};

    const result = await bridgeFetch('/api/bridge/ingest-downloaded-file', {
      method: 'POST',
      body: {
        local_file_path: item.filename,
        original_filename: item.filename.split(/[\\/]/).pop(),
        job_id: cfg.selectedJobId || undefined,
        external_resume_id: urlEid || matchedCtx.external_resume_id || '',
        source_url: matchedCtx.source_url || '',
        phone: matchedCtx.phone || '',
        candidate_name: matchedCtx.name || '',
      },
    });

    // 通知当前标签页弹出成功提示
    if (matchedCtx.tabId) {
      chrome.tabs.sendMessage(matchedCtx.tabId, {
        type: 'ARCHIVE_NOTIFICATION',
        payload: {
          ok: true,
          action: result.action,
          name: result.name || matchedCtx.name || '候选人',
          archived_name: result.archived_name,
        },
      }).catch(() => {});
    }
  } catch (err) {
    const sess = await chrome.storage.session.get(['lastActiveResume']);
    const tabId = sess?.lastActiveResume?.tabId;
    if (tabId) {
      chrome.tabs.sendMessage(tabId, {
        type: 'ARCHIVE_NOTIFICATION',
        payload: {
          ok: false,
          error: err?.message || '自动归档失败',
        },
      }).catch(() => {});
    }
  }
});
