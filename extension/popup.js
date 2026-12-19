document.addEventListener('DOMContentLoaded', async () => {
  const apiBaseEl = document.getElementById('apiBase');
  const tokenEl = document.getElementById('bridgeToken');
  const autoArchiveEl = document.getElementById('autoArchive');
  const saveBtn = document.getElementById('saveBtn');
  const openBtn = document.getElementById('openBtn');
  const badgeEl = document.getElementById('connBadge');
  const statusEl = document.getElementById('statusMsg');

  const res = await chrome.runtime.sendMessage({ type: 'GET_CONFIG' });
  if (res?.ok && res.config) {
    apiBaseEl.value = res.config.apiBase || 'http://127.0.0.1:3100';
    tokenEl.value = res.config.bridgeToken || '';
    autoArchiveEl.checked = res.config.autoArchive !== false;
  }

  async function testConn() {
    badgeEl.className = 'badge';
    badgeEl.textContent = '检测中...';
    const ping = await chrome.runtime.sendMessage({ type: 'BRIDGE_PING' });
    if (ping?.ok && ping.data?.ok) {
      badgeEl.className = 'badge ok';
      badgeEl.textContent = '已连接';
      statusEl.textContent = `✅ 连接成功！当前在招岗位 ${ping.data.open_jobs} 个，本地人才库 ${ping.data.total_candidates} 份简历。`;
    } else {
      badgeEl.className = 'badge err';
      badgeEl.textContent = '未连接';
      statusEl.textContent = `❌ ${ping?.error || '连接失败，请检查 X-TOOLS 是否已启动及密钥是否正确'}`;
    }
  }

  if (tokenEl.value.trim()) {
    testConn();
  }

  saveBtn.addEventListener('click', async () => {
    const apiBase = apiBaseEl.value.trim() || 'http://127.0.0.1:3100';
    const bridgeToken = tokenEl.value.trim();
    const autoArchive = autoArchiveEl.checked;
    await chrome.runtime.sendMessage({
      type: 'SAVE_CONFIG',
      payload: { apiBase, bridgeToken, autoArchive },
    });
    await testConn();
  });

  openBtn.addEventListener('click', () => {
    chrome.tabs.create({ url: 'http://localhost:5173' });
  });
});
