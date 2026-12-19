// X-TOOLS × PCB人才网 顶层悬浮提效面板 + 列表页无感查重与大厂高亮
// 严格遵循低风险原则：零额外爬虫请求、不自动翻页、不自动点击「查看联系方式」

(function () {
  if (window.top !== window.self) return;

  const state = {
    connected: false,
    error: '',
    jobs: [],
    benchmarks: [],
    selectedJobId: '',
    activeResume: null,
    previewResult: null,
    loadingScore: false,
    saving: false,
    collapsed: false,
  };

  function sendBg(type, payload) {
    return chrome.runtime.sendMessage({ type, payload });
  }

  function showToast(text, isError = false) {
    let el = document.getElementById('xtools-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'xtools-toast';
      document.body.appendChild(el);
    }
    el.style.background = isError ? '#991b1b' : '#065f46';
    el.textContent = text;
    el.style.display = 'block';
    clearTimeout(el._timer);
    el._timer = setTimeout(() => {
      el.style.display = 'none';
    }, 4500);
  }

  function maskPhone(phone) {
    if (!phone || phone.length < 7) return phone || '';
    return `${phone.slice(0, 3)}****${phone.slice(-4)}`;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // 创建悬浮面板 DOM
  function mountPanel() {
    if (document.getElementById('xtools-side-panel')) return;
    const panel = document.createElement('div');
    panel.id = 'xtools-side-panel';
    panel.innerHTML = `
      <div class="xt-header">
        <div class="xt-header-title">
          <span>⚡ X-TOOLS 招聘助手</span>
        </div>
        <button id="xtToggleBtn" class="xt-toggle-btn" title="折叠/展开">收起</button>
      </div>
      <div class="xt-body" id="xtBody">
        <div class="xt-section">正在连接本机 X-TOOLS...</div>
      </div>
    `;
    document.body.appendChild(panel);

    panel.querySelector('#xtToggleBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      state.collapsed = !state.collapsed;
      panel.classList.toggle('collapsed', state.collapsed);
      panel.querySelector('#xtToggleBtn').textContent = state.collapsed ? '⚡' : '收起';
    });

    panel.addEventListener('click', () => {
      if (state.collapsed) {
        state.collapsed = false;
        panel.classList.remove('collapsed');
        panel.querySelector('#xtToggleBtn').textContent = '收起';
      }
    });
  }

  function getSelectedJob() {
    return state.jobs.find((j) => j.id === state.selectedJobId) || null;
  }

  // 一键填入关键词到 PCB 人才网搜索框（不自动提交，由用户确认）
  function fillSearchKeyword(kw) {
    const input = document.querySelector('input#keyword[name="keyword"]');
    if (!input) {
      showToast('当前页面未找到搜索框，请在「搜索简历」页面使用', true);
      return;
    }
    input.value = kw;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
    showToast(`已填入关键词「${kw}」，请手动点击搜索`);
  }

  // 渲染面板主体
  function renderPanel() {
    const body = document.getElementById('xtBody');
    if (!body) return;

    if (!state.connected) {
      body.innerHTML = `
        <div class="xt-section">
          <div class="xt-alert xt-alert-warn">
            ${escapeHtml(state.error || '尚未连接本机 X-TOOLS')}
          </div>
          <div style="color:#64748b;line-height:1.5;margin-bottom:8px;">
            1. 确认已启动本地 X-TOOLS（<code>localhost:3100</code>）<br/>
            2. 在 X-TOOLS「设置」页复制 Bridge Token<br/>
            3. 点击浏览器右上角插件图标粘贴并保存
          </div>
          <button id="xtRetryBtn" class="xt-btn xt-btn-primary" style="width:100%;">重新连接</button>
        </div>
      `;
      body.querySelector('#xtRetryBtn')?.addEventListener('click', () => initBridge());
      return;
    }

    const job = getSelectedJob();
    const jobOptions = state.jobs
      .map(
        (j) =>
          `<option value="${escapeHtml(j.id)}" ${j.id === state.selectedJobId ? 'selected' : ''}>${escapeHtml(
            `${j.title}（${j.department || '不限'} · ${j.target_city || '不限'}）`
          )}</option>`
      )
      .join('');

    const skillChips = (job?.required_skills || [])
      .slice(0, 10)
      .map((sk) => `<span class="xt-chip" data-kw="${escapeHtml(sk)}" title="点击填入搜索框">${escapeHtml(sk)}</span>`)
      .join('');

    let resumeHtml = `
      <div class="xt-section">
        <div class="xt-section-title">
          <span>📄 当前查看简历</span>
          <span style="font-weight:400;color:#94a3b8;">零爬虫被动感知</span>
        </div>
        <div style="color:#64748b;line-height:1.5;">
          点击列表中任意候选人的「查看简历」，此处将自动在 <b>1 秒内</b> 给出 X-TOOLS 10 维度匹配度与红线预警，帮你决定是否查看联系方式或下载。
        </div>
      </div>
    `;

    if (state.activeResume) {
      const r = state.activeResume;
      const pr = state.previewResult;
      const md = pr?.match_detail;

      let contactHtml = '';
      if (r.contact_unlocked && r.phone) {
        contactHtml = `<div class="xt-alert xt-alert-ok">📞 页面已显示电话：<b>${escapeHtml(maskPhone(r.phone))}</b>（无需再点查看，入库自动保存）</div>`;
      } else {
        contactHtml = `<div class="xt-alert xt-alert-info">🔒 联系方式未解锁：建议先看下方匹配分，确认合适后再手动点击「查看联系方式」</div>`;
      }

      let warningHtml = '';
      if (pr?.existing_candidate?.is_blacklisted) {
        warningHtml += `<div class="xt-alert xt-alert-danger">⛔ 黑名单预警：${escapeHtml(pr.existing_candidate.blacklist_reason || '库中已标记黑名单')}</div>`;
      } else if (pr?.existing_candidate) {
        warningHtml += `<div class="xt-alert xt-alert-warn">🟡 库中已有「${escapeHtml(pr.existing_candidate.name)}」${pr.existing_candidate.phone_saved ? '（已存电话，无需重复花点数！）' : ''}</div>`;
      }
      if (pr?.historical_warning) {
        warningHtml += `<div class="xt-alert xt-alert-danger">⚠️ ${escapeHtml(pr.historical_warning)}</div>`;
      }

      let scoreBlock = state.loadingScore
        ? `<div style="color:#64748b;padding:6px 0;">正在调用 X-TOOLS 引擎评估...</div>`
        : '';

      if (md) {
        const redlineHtml = (md.redlines || [])
          .map(
            (rl) =>
              `<div style="font-size:11px;color:${rl.passed ? '#166534' : '#b91c1c'};">
                ${rl.passed ? '✅' : '❌'} ${escapeHtml(rl.label)}：${escapeHtml(rl.reason)}
              </div>`
          )
          .join('');

        const highlightsHtml = (md.highlights || [])
          .slice(0, 4)
          .map((h) => `<li>✨ ${escapeHtml(h)}</li>`)
          .join('');

        const risksHtml = (md.risks || [])
          .slice(0, 4)
          .map((rk) => `<li style="color:#b45309;">⚠️ ${escapeHtml(rk)}</li>`)
          .join('');

        scoreBlock = `
          <div class="xt-score-box">
            <div>
              <div style="font-size:11px;color:#64748b;">10 维度匹配度</div>
              <div style="font-size:20px;font-weight:800;color:#0f172a;">${Math.round(md.total_score)} <span style="font-size:11px;font-weight:500;color:#64748b;">/ 100</span></div>
            </div>
            <div class="xt-grade xt-grade-${escapeHtml(md.grade)}">${escapeHtml(md.grade)}</div>
          </div>
          ${redlineHtml ? `<div style="margin-bottom:6px;">${redlineHtml}</div>` : ''}
          ${highlightsHtml || risksHtml ? `<ul class="xt-list">${highlightsHtml}${risksHtml}</ul>` : ''}
          ${md.ai_comment ? `<div class="xt-alert xt-alert-info" style="margin-top:6px;">🤖 DeepSeek：${escapeHtml(md.ai_comment)}</div>` : ''}
        `;
      }

      resumeHtml = `
        <div class="xt-section">
          <div class="xt-section-title">
            <span>📄 ${escapeHtml(r.name || '当前简历')} ${r.external_resume_id ? `(#${escapeHtml(r.external_resume_id)})` : ''}</span>
            <span style="font-weight:400;color:#64748b;">${escapeHtml(r.overrides?.education_level || '')} ${r.overrides?.work_years ? `${r.overrides.work_years}年` : ''}</span>
          </div>
          ${warningHtml}
          ${contactHtml}
          ${scoreBlock}
          <div class="xt-btn-row">
            <button id="xtIngestBtn" class="xt-btn xt-btn-primary" ${state.saving ? 'disabled' : ''}>
              ${state.saving ? '同步中...' : '一键入库 X-TOOLS'}
            </button>
            <button id="xtAiBtn" class="xt-btn xt-btn-ai" ${state.loadingScore ? 'disabled' : ''}>
              AI 深度加评
            </button>
          </div>
        </div>
      `;
    }

    body.innerHTML = `
      <div class="xt-section">
        <div class="xt-section-title">
          <span>🎯 目标在招岗位</span>
          <button id="xtRefreshListBtn" class="xt-btn-ghost" style="border:none;border-radius:4px;padding:2px 6px;font-size:10px;cursor:pointer;">刷新查重</button>
        </div>
        <select id="xtJobSelect" class="xt-select">
          ${jobOptions || '<option value="">暂无在招岗位，请先在 X-TOOLS 创建</option>'}
        </select>
        ${
          skillChips
            ? `<div style="font-size:10px;color:#64748b;margin-top:6px;">点击关键词一键填入搜索框：</div><div class="xt-chips">${skillChips}</div>`
            : ''
        }
      </div>
      ${resumeHtml}
    `;

    body.querySelector('#xtJobSelect')?.addEventListener('change', async (e) => {
      state.selectedJobId = e.target.value;
      await sendBg('SAVE_CONFIG', { selectedJobId: state.selectedJobId });
      renderPanel();
      annotateResumeList();
      if (state.activeResume) runPreviewScore(false);
    });

    body.querySelectorAll('.xt-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        fillSearchKeyword(chip.getAttribute('data-kw') || '');
      });
    });

    body.querySelector('#xtRefreshListBtn')?.addEventListener('click', () => {
      annotateResumeList();
      showToast('已刷新当前页查重与标杆厂标记');
    });

    body.querySelector('#xtIngestBtn')?.addEventListener('click', () => ingestCurrentResume());
    body.querySelector('#xtAiBtn')?.addEventListener('click', () => runPreviewScore(true));
  }

  // 对列表页已渲染卡片执行无感查重 + PCB 标杆大厂高亮（绝不发爬虫请求）
  async function annotateResumeList() {
    if (!state.connected) return;
    const cards = Array.from(document.querySelectorAll('.resumMainPosts > .com_resumelistshow'));
    if (cards.length === 0) return;

    const items = [];
    const cardMap = new Map();

    // 构建标杆公司匹配词
    const benchTerms = [];
    for (const b of state.benchmarks) {
      const terms = [b.name, ...(b.aliases || [])].filter((t) => t && t.length >= 2);
      benchTerms.push({ name: b.name, tier: b.tier, terms });
    }

    cards.forEach((card, idx) => {
      const minc = card.querySelector('.resumeUserInMinc[id^="resumeUserEid_"]');
      const eid = minc ? minc.id.replace('resumeUserEid_', '').trim() : '';
      const name = (card.querySelector('.resumeUserInMincusername')?.textContent || '').trim();
      const cardText = card.innerText || '';
      const key = eid || `row_${idx}`;

      cardMap.set(key, { card, minc: minc || card.querySelector('.resumeUserInMinc'), cardText });
      items.push({ key, external_resume_id: eid, name });

      // 清理旧角标
      card.querySelectorAll('.xtools-inline-badge').forEach((b) => b.remove());

      // 本地直接标注命中的 PCB 标杆大厂（零网络开销）
      const hitBench = benchTerms.find((b) => b.terms.some((t) => cardText.includes(t)));
      if (hitBench && minc) {
        const badge = document.createElement('span');
        badge.className = 'xtools-inline-badge xtools-badge-bench';
        badge.textContent = `🏭 ${hitBench.tier} ${hitBench.name}`;
        minc.appendChild(badge);
      }
    });

    const resp = await sendBg('BRIDGE_CHECK_BATCH', {
      items,
      job_id: state.selectedJobId || '',
    });

    if (!resp?.ok || !Array.isArray(resp.data?.results)) return;

    for (const r of resp.data.results) {
      const entry = cardMap.get(r.key);
      if (!entry || !entry.minc) continue;

      const badge = document.createElement('span');
      if (r.status === 'blacklisted') {
        badge.className = 'xtools-inline-badge xtools-badge-black';
        badge.textContent = `⛔ 黑名单`;
        badge.title = r.blacklist_reason || '库中黑名单';
      } else if (r.status === 'historical_hit') {
        badge.className = 'xtools-inline-badge xtools-badge-warn';
        badge.textContent = `🔴 曾面预警`;
        badge.title = r.historical_note || '';
      } else if (r.status === 'exists') {
        badge.className = 'xtools-inline-badge xtools-badge-exists';
        const scorePart = r.match_score != null ? ` · ${Math.round(r.match_score)}分` : '';
        const phonePart = r.phone_saved ? ' · 已有电话' : '';
        badge.textContent = `🟡 库中已有 (${r.stage || '已入库'}${scorePart}${phonePart})`;
      } else {
        badge.className = 'xtools-inline-badge xtools-badge-new';
        badge.textContent = `🟢 新面孔`;
      }
      entry.minc.appendChild(badge);
    }
  }

  async function runPreviewScore(useAi = false) {
    if (!state.activeResume || !state.selectedJobId) return;
    state.loadingScore = true;
    renderPanel();
    try {
      const resp = await sendBg('BRIDGE_PREVIEW_SCORE', {
        ...state.activeResume,
        job_id: state.selectedJobId,
        use_ai: useAi,
      });
      if (resp?.ok) {
        state.previewResult = resp.data;
      } else {
        showToast(resp?.error || '试算评分失败', true);
      }
    } finally {
      state.loadingScore = false;
      renderPanel();
    }
  }

  async function ingestCurrentResume() {
    if (!state.activeResume) return;
    state.saving = true;
    renderPanel();
    try {
      const resp = await sendBg('BRIDGE_INGEST_PAGE', {
        ...state.activeResume,
        job_id: state.selectedJobId || undefined,
      });
      if (resp?.ok) {
        const actLabel = resp.data?.action === 'merged' ? '智能合并更新' : '新建入库';
        showToast(`✅ 「${resp.data?.name || state.activeResume.name}」已${actLabel}至 X-TOOLS！`);
        annotateResumeList();
        runPreviewScore(false);
      } else {
        showToast(resp?.error || '入库失败', true);
      }
    } finally {
      state.saving = false;
      renderPanel();
    }
  }

  // 监听来自 background.js 的 iframe 简历推送与下载归档通知
  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || !msg.type) return;
    if (msg.type === 'RESUME_IFRAME_UPDATED' && msg.payload) {
      const prevPhone = state.activeResume?.phone || '';
      const prevEid = state.activeResume?.external_resume_id || '';
      state.activeResume = msg.payload;
      if (prevEid !== msg.payload.external_resume_id) {
        state.previewResult = null;
      }
      if (!prevPhone && msg.payload.phone) {
        showToast(`📞 已捕获新解锁手机号：${maskPhone(msg.payload.phone)}，点击「一键入库」或「下载简历」即可同步`);
      }
      renderPanel();
      if (state.connected && state.selectedJobId) {
        runPreviewScore(false);
      }
    } else if (msg.type === 'ARCHIVE_NOTIFICATION' && msg.payload) {
      if (msg.payload.ok) {
        const act = msg.payload.action === 'merged' ? '合并更新' : '归档入库';
        showToast(`✅ 下载原件已自动${act} X-TOOLS：${msg.payload.archived_name || msg.payload.name}`);
        annotateResumeList();
      } else {
        showToast(`⚠️ 下载归档提示：${msg.payload.error}`, true);
      }
    }
  });

  async function initBridge() {
    mountPanel();
    const cfgRes = await sendBg('GET_CONFIG');
    const savedJobId = cfgRes?.config?.selectedJobId || '';

    const ping = await sendBg('BRIDGE_PING');
    if (!ping?.ok) {
      state.connected = false;
      state.error = ping?.error || '无法连接本机 X-TOOLS';
      renderPanel();
      return;
    }

    const jobsRes = await sendBg('BRIDGE_JOBS');
    if (!jobsRes?.ok) {
      state.connected = false;
      state.error = jobsRes?.error || '拉取岗位失败';
      renderPanel();
      return;
    }

    state.connected = true;
    state.jobs = jobsRes.data?.jobs || [];
    state.benchmarks = jobsRes.data?.benchmarks || [];
    state.selectedJobId =
      state.jobs.some((j) => j.id === savedJobId)
        ? savedJobId
        : state.jobs[0]?.id || '';

    if (state.selectedJobId && state.selectedJobId !== savedJobId) {
      await sendBg('SAVE_CONFIG', { selectedJobId: state.selectedJobId });
    }

    renderPanel();
    annotateResumeList();
  }

  initBridge();
})();
