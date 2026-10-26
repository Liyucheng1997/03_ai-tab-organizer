// Popup界面逻辑

const ICON_PATHS = {
    globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
    refresh: '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
    inbox: '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
    eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
    eyeOff: '<path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"/><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"/><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"/><path d="m2 2 20 20"/>'
};

function icon(name, size = 16) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${ICON_PATHS[name]}</svg>`;
}

const $ = (id) => document.getElementById(id);

const state = {
    provider: DEFAULT_PROVIDER,
    savedKeys: {},      // 已保存的各服务商密钥
    models: {},         // 自定义模型名（留空用默认）
    enabledTags: [...DEFAULT_TAGS],
    settings: {},
    firstRun: false,
    activeTab: null,
    forceNext: false,   // 当前页面已有分类时，按钮改为"重新识别"
    draft: null         // 设置页的未保存修改
};

document.addEventListener('DOMContentLoaded', init);

async function init() {
    bindEvents();
    await loadState();
    if (state.firstRun) {
        openSettings();
    } else {
        showMain();
    }
}

async function loadState() {
    const keyFields = Object.values(PROVIDERS).map(p => p.keyField);
    const stored = await chrome.storage.local.get(['ai_provider', 'ai_models', 'enabled_tags', 'settings', ...keyFields]);
    state.provider = PROVIDERS[stored.ai_provider] ? stored.ai_provider : DEFAULT_PROVIDER;
    state.models = stored.ai_models || {};
    for (const [id, info] of Object.entries(PROVIDERS)) {
        state.savedKeys[id] = stored[info.keyField] || '';
    }
    state.firstRun = !stored.enabled_tags?.length;
    state.enabledTags = state.firstRun ? [...DEFAULT_TAGS] : stored.enabled_tags;
    state.settings = stored.settings || {};
}

function bindEvents() {
    $('openSettings').addEventListener('click', openSettings);
    $('keyHintBtn').addEventListener('click', openSettings);
    $('backBtn').addEventListener('click', showMain);
    $('classifyBtn').addEventListener('click', classifyCurrentPage);
    $('autoModeToggle').addEventListener('change', toggleAutoMode);
    $('delaySlider').addEventListener('input', (e) => updateDelayDisplay(e.target.value));
    $('delaySlider').addEventListener('change', saveAutoDelay);
    $('clearDomainRules').addEventListener('click', clearDomainRules);

    $('toggleApiKey').addEventListener('click', toggleApiKeyVisibility);
    $('apiKey').addEventListener('input', () => {
        state.draft.keys[state.draft.provider] = $('apiKey').value.trim();
        renderKeyStatus();
    });
    $('apiKey').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') saveSettings();
    });
    $('modelInput').addEventListener('input', () => {
        state.draft.models[state.draft.provider] = $('modelInput').value.trim();
    });
    $('saveSettingsBtn').addEventListener('click', saveSettings);
}

function showView(viewId) {
    document.querySelectorAll('.view').forEach(view => view.classList.toggle('hidden', view.id !== viewId));
    window.scrollTo(0, 0);
}

// ---------- 主视图 ----------

function showMain() {
    showView('mainView');
    const info = PROVIDERS[state.provider];
    $('providerBadge').textContent = `${info.label} · ${state.models[state.provider] || info.defaultModel}`;
    $('keyHint').classList.toggle('hidden', !!state.savedKeys[state.provider]);
    renderAutoMode();
    loadCurrentPage();
    loadDomainDatabase();
}

function isClassifiableUrl(url) {
    if (!url || !/^https?:\/\//.test(url)) return false;
    return !url.startsWith('https://chromewebstore.google.com') && !url.startsWith('https://chrome.google.com/webstore');
}

async function loadCurrentPage() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    state.activeTab = tab || null;
    const url = tab?.url || '';

    $('pageTitle').textContent = tab?.title || '无标题';
    renderFavicon(tab?.favIconUrl);
    $('resultBox').classList.add('hidden');
    $('errorMessage').classList.add('hidden');

    if (!isClassifiableUrl(url)) {
        $('pageDomain').textContent = '浏览器内置页面';
        setClassifyButton('此页面无法分类', { disabled: true });
        return;
    }
    $('pageDomain').textContent = getDomain(url);

    // 已有记录时直接展示，按钮改为重新识别
    const { domain_rules: rules = {}, classifications = [] } = await chrome.storage.local.get(['domain_rules', 'classifications']);
    const rule = rules[getDomain(url)];
    const record = classifications.find(c => c.url === url);
    if (rule) {
        displayResult({
            category: typeof rule === 'string' ? rule : rule.category,
            reason: '该网站已在域名分类库中。需要的话可以让 AI 重新识别。',
            source: 'domain'
        });
        setClassifyButton('重新识别', { force: true });
    } else if (record) {
        displayResult(record);
        setClassifyButton('重新识别', { force: true });
    } else {
        setClassifyButton('分类此页面');
    }
}

function renderFavicon(favIconUrl) {
    const box = $('pageFavicon');
    if (favIconUrl && /^(https?:|data:)/.test(favIconUrl)) {
        const img = document.createElement('img');
        img.alt = '';
        img.src = favIconUrl;
        img.onerror = () => { box.innerHTML = icon('globe', 18); };
        box.replaceChildren(img);
    } else {
        box.innerHTML = icon('globe', 18);
    }
}

function setClassifyButton(label, { disabled = false, force = false } = {}) {
    const btn = $('classifyBtn');
    btn.querySelector('.btn-label').textContent = label;
    btn.disabled = disabled;
    state.forceNext = force;
}

function setClassifyLoading(loading) {
    const btn = $('classifyBtn');
    btn.disabled = loading;
    btn.querySelector('.btn-spinner').classList.toggle('hidden', !loading);
    if (loading) btn.querySelector('.btn-label').textContent = 'AI 识别中…';
}

async function classifyCurrentPage() {
    const tab = state.activeTab;
    if (!tab) return;
    $('errorMessage').classList.add('hidden');
    const force = state.forceNext;
    setClassifyLoading(true);

    try {
        const response = await chrome.runtime.sendMessage({ type: 'CLASSIFY_TAB', tabId: tab.id, force });
        if (!response?.success) throw new Error(response?.error || '分类失败');
        const result = response.result;
        displayResult(result);
        toast(`已归入「${result.category}」`, 'success');
        loadDomainDatabase();
        setClassifyLoading(false);
        setClassifyButton('重新识别', { force: true });
    } catch (error) {
        showError(error.message);
        setClassifyLoading(false);
        setClassifyButton(force ? '重新识别' : '分类此页面', { force });
    }
}

function displayResult(result) {
    $('resultDot').style.background = getTagColor(result.category);
    $('resultCategory').textContent = result.category;
    $('resultMeta').textContent = result.source === 'domain' ? '域名分类库' : getConfidenceText(result.confidence);
    $('resultReason').textContent = result.reason || '';
    $('resultReason').classList.toggle('hidden', !result.reason);
    $('resultBox').classList.remove('hidden');
}

function showError(message) {
    const errorEl = $('errorMessage');
    errorEl.textContent = message;
    errorEl.classList.remove('hidden');
}

// ---------- 自动分类 ----------

function renderAutoMode() {
    const enabled = !!state.settings.autoClassify;
    $('autoModeToggle').checked = enabled;
    $('autoDelayContainer').classList.toggle('disabled', !enabled);
    const seconds = Math.round((state.settings.autoDelay || 30000) / 1000);
    $('delaySlider').value = seconds;
    updateDelayDisplay(seconds);
}

async function saveSetting(patch) {
    const { settings = {} } = await chrome.storage.local.get('settings');
    state.settings = { ...settings, ...patch };
    await chrome.storage.local.set({ settings: state.settings });
}

async function toggleAutoMode(e) {
    const enabled = e.target.checked;
    $('autoDelayContainer').classList.toggle('disabled', !enabled);
    await saveSetting({ autoClassify: enabled });
    if (enabled && !state.savedKeys[state.provider]) {
        toast('自动分类需要先填写 API 密钥', 'error');
    }
}

function updateDelayDisplay(value) {
    const seconds = parseInt(value, 10);
    $('delayValue').textContent = seconds >= 60 ? '1 分钟' : `${seconds} 秒`;
}

function saveAutoDelay(e) {
    saveSetting({ autoDelay: parseInt(e.target.value, 10) * 1000 });
}

// ---------- 域名分类库 ----------

async function loadDomainDatabase() {
    const { domain_rules: rules = {} } = await chrome.storage.local.get('domain_rules');
    const entries = Object.entries(rules).map(([domain, data]) => ({
        domain,
        // 兼容旧格式（字符串）和新格式（对象）
        category: typeof data === 'string' ? data : data.category,
        timestamp: typeof data === 'object' ? data.timestamp : null
    }));
    entries.sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0));

    $('domainCount').textContent = entries.length || '';
    $('clearDomainRules').disabled = entries.length === 0;

    const list = $('domainList');
    if (entries.length === 0) {
        list.innerHTML = `<div class="empty">${icon('inbox', 30)}<span>还没有记录</span></div>`;
        return;
    }
    list.replaceChildren(...entries.map(renderDomainRow));
}

function renderDomainRow(entry) {
    const row = document.createElement('div');
    row.className = 'domain-row';

    const info = document.createElement('div');
    info.className = 'domain-info';

    const name = document.createElement('div');
    name.className = 'domain-name';
    name.textContent = entry.domain;
    name.title = entry.domain;

    const meta = document.createElement('div');
    meta.className = 'domain-meta';
    meta.append(renderCategoryPicker(entry));
    const time = document.createElement('span');
    time.textContent = entry.timestamp ? formatTime(entry.timestamp) : '';
    meta.append(time);

    info.append(name, meta);

    const actions = document.createElement('div');
    actions.className = 'domain-actions';
    const reclassifyBtn = iconButton('refresh', '让 AI 重新识别');
    reclassifyBtn.addEventListener('click', () => reclassifyDomain(entry.domain, reclassifyBtn));
    const deleteBtn = iconButton('trash', '删除');
    deleteBtn.classList.add('danger');
    deleteBtn.addEventListener('click', () => deleteDomainRule(entry.domain));
    actions.append(reclassifyBtn, deleteBtn);

    row.append(info, actions);
    return row;
}

function iconButton(name, label) {
    const btn = document.createElement('button');
    btn.className = 'icon-btn';
    btn.title = label;
    btn.setAttribute('aria-label', label);
    btn.innerHTML = icon(name, 15);
    return btn;
}

// 类别可直接修改，用来纠正 AI 的错误判断
function renderCategoryPicker(entry) {
    const wrap = document.createElement('span');
    wrap.className = 'cat-pick';

    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.background = getTagColor(entry.category);

    const select = document.createElement('select');
    select.setAttribute('aria-label', `${entry.domain} 的分类`);
    const options = state.enabledTags.includes(entry.category) ? state.enabledTags : [entry.category, ...state.enabledTags];
    for (const tag of options) {
        const option = document.createElement('option');
        option.value = tag;
        option.textContent = tag;
        option.selected = tag === entry.category;
        select.append(option);
    }
    select.addEventListener('change', () => changeDomainCategory(entry.domain, select.value));

    wrap.append(dot, select);
    return wrap;
}

async function changeDomainCategory(domain, category) {
    const { domain_rules: rules = {} } = await chrome.storage.local.get('domain_rules');
    rules[domain] = { category, timestamp: new Date().toISOString() };
    await chrome.storage.local.set({ domain_rules: rules });
    toast(`${domain} 改为「${category}」`, 'success');
    loadDomainDatabase();
    if (state.activeTab && getDomain(state.activeTab.url) === domain) loadCurrentPage();
}

async function deleteDomainRule(domain) {
    const ok = await confirmDialog({
        title: `删除 ${domain}？`,
        message: '删除后，这个网站的页面会重新交给 AI 识别。',
        confirmText: '删除'
    });
    if (!ok) return;

    const { domain_rules: rules = {} } = await chrome.storage.local.get('domain_rules');
    delete rules[domain];
    await chrome.storage.local.set({ domain_rules: rules });
    toast(`已删除 ${domain}`);
    loadDomainDatabase();
    if (state.activeTab && getDomain(state.activeTab.url) === domain) loadCurrentPage();
}

async function reclassifyDomain(domain, button) {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find(t => isClassifiableUrl(t.url) && getDomain(t.url) === domain);
    if (!tab) {
        toast(`请先打开 ${domain} 的任意页面`, 'error');
        return;
    }

    button.disabled = true;
    button.classList.add('spinning');
    try {
        const response = await chrome.runtime.sendMessage({ type: 'CLASSIFY_TAB', tabId: tab.id, force: true });
        if (!response?.success) throw new Error(response?.error || '识别失败');
        toast(`${domain} 识别为「${response.result.category}」`, 'success');
        loadDomainDatabase();
        if (state.activeTab?.id === tab.id) loadCurrentPage();
    } catch (error) {
        toast(error.message, 'error');
        button.disabled = false;
        button.classList.remove('spinning');
    }
}

async function clearDomainRules() {
    const ok = await confirmDialog({
        title: '清空域名分类库？',
        message: '所有网站都会重新交给 AI 识别，此操作无法撤销。',
        confirmText: '清空'
    });
    if (!ok) return;

    await chrome.storage.local.set({ domain_rules: {} });
    toast('域名分类库已清空');
    loadDomainDatabase();
    loadCurrentPage();
}

// ---------- 设置视图 ----------

function openSettings() {
    state.draft = {
        provider: state.provider,
        keys: { ...state.savedKeys },
        models: { ...state.models },
        tags: [...state.enabledTags]
    };

    $('settingsTitle').textContent = state.firstRun ? '开始使用' : '设置';
    $('backBtn').style.visibility = state.firstRun ? 'hidden' : 'visible';
    $('saveSettingsBtn').textContent = state.firstRun ? '开始使用' : '保存';

    showView('settingsView');
    setApiKeyVisible(false);
    renderProviderSeg();
    renderProviderFields();
    renderTagsGrid();
}

function renderProviderSeg() {
    const seg = $('providerSeg');
    seg.replaceChildren(...Object.entries(PROVIDERS).map(([id, info]) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = info.label;
        btn.setAttribute('role', 'radio');
        btn.setAttribute('aria-checked', String(id === state.draft.provider));
        btn.classList.toggle('active', id === state.draft.provider);
        btn.addEventListener('click', () => {
            state.draft.provider = id;
            renderProviderSeg();
            renderProviderFields();
        });
        return btn;
    }));
}

function renderProviderFields() {
    const id = state.draft.provider;
    const info = PROVIDERS[id];
    $('apiKey').value = state.draft.keys[id] || '';
    $('modelInput').value = state.draft.models[id] || '';
    $('modelInput').placeholder = info.defaultModel;
    $('apiProviderLink').href = info.keyUrl;
    $('apiProviderLink').textContent = `在 ${info.keySite} 获取密钥`;
    renderKeyStatus();
}

function renderKeyStatus() {
    const id = state.draft.provider;
    const draftKey = state.draft.keys[id] || '';
    let dotClass = '';
    let text = '未填写';
    if (draftKey && draftKey === state.savedKeys[id]) {
        dotClass = 'ok';
        text = '已保存';
    } else if (draftKey) {
        dotClass = 'warn';
        text = '未保存';
    }
    $('keyStatus').innerHTML = `<span class="dot ${dotClass}"></span>${text}`;
}

function toggleApiKeyVisibility() {
    setApiKeyVisible($('apiKey').type === 'password');
}

function setApiKeyVisible(visible) {
    $('apiKey').type = visible ? 'text' : 'password';
    $('toggleApiKey').innerHTML = icon(visible ? 'eyeOff' : 'eye', 16);
    const label = visible ? '隐藏密钥' : '显示密钥';
    $('toggleApiKey').title = label;
    $('toggleApiKey').setAttribute('aria-label', label);
}

function renderTagsGrid() {
    const grid = $('tagsGrid');
    grid.replaceChildren(...DEFAULT_TAGS.map(tag => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'chip';
        const active = state.draft.tags.includes(tag);
        chip.classList.toggle('active', active);
        chip.setAttribute('aria-pressed', String(active));

        const dot = document.createElement('span');
        dot.className = 'dot';
        dot.style.background = getTagColor(tag);
        chip.append(dot, document.createTextNode(tag));

        chip.addEventListener('click', () => {
            const tags = state.draft.tags;
            state.draft.tags = tags.includes(tag) ? tags.filter(t => t !== tag) : [...tags, tag];
            renderTagsGrid();
        });
        return chip;
    }));
}

async function saveSettings() {
    const draft = state.draft;
    if (draft.tags.length === 0) {
        toast('请至少选择一个标签', 'error');
        return;
    }

    // 标签按默认顺序保存，提示词和下拉里顺序稳定
    const tags = DEFAULT_TAGS.filter(tag => draft.tags.includes(tag));
    const models = {};
    for (const [id, model] of Object.entries(draft.models)) {
        if (model && model !== PROVIDERS[id].defaultModel) models[id] = model;
    }

    const update = { ai_provider: draft.provider, ai_models: models, enabled_tags: tags };
    const removals = [];
    for (const [id, info] of Object.entries(PROVIDERS)) {
        const key = (draft.keys[id] || '').trim();
        if (key) {
            update[info.keyField] = key;
        } else {
            removals.push(info.keyField);
        }
    }

    await chrome.storage.local.set(update);
    if (removals.length) await chrome.storage.local.remove(removals);
    chrome.runtime.sendMessage({ type: 'SYNC_TAB_GROUP_COLORS' }).catch(() => {});

    await loadState();
    showMain();
    toast('设置已保存', 'success');
}

// ---------- 提示与确认框 ----------

function toast(message, type = 'info') {
    const host = $('toastHost');
    const node = document.createElement('div');
    node.className = `toast toast-${type}`;
    node.textContent = message;
    host.replaceChildren(node);
    requestAnimationFrame(() => node.classList.add('show'));
    setTimeout(() => {
        node.classList.remove('show');
        setTimeout(() => node.remove(), 300);
    }, 2400);
}

function confirmDialog({ title, message, confirmText }) {
    return new Promise((resolve) => {
        const overlay = document.createElement('div');
        overlay.className = 'overlay';
        overlay.innerHTML = `
            <div class="dialog" role="alertdialog" aria-modal="true">
              <div class="dialog-icon">${icon('trash', 20)}</div>
              <div class="dialog-title"></div>
              <p class="dialog-msg"></p>
              <div class="dialog-actions">
                <button class="btn" data-action="cancel">取消</button>
                <button class="btn btn-danger-solid" data-action="confirm"></button>
              </div>
            </div>`;
        overlay.querySelector('.dialog-title').textContent = title;
        overlay.querySelector('.dialog-msg').textContent = message;
        overlay.querySelector('[data-action="confirm"]').textContent = confirmText;

        const close = (result) => {
            document.removeEventListener('keydown', onKey);
            overlay.remove();
            resolve(result);
        };
        const onKey = (e) => {
            if (e.key === 'Escape') close(false);
            if (e.key === 'Enter') close(true);
        };

        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) close(false);
            const action = e.target.closest('[data-action]')?.dataset.action;
            if (action) close(action === 'confirm');
        });
        document.addEventListener('keydown', onKey);
        $('confirmHost').append(overlay);
        overlay.querySelector('[data-action="confirm"]').focus();
    });
}

// ---------- 辅助函数 ----------

function getConfidenceText(confidence) {
    return { high: '高置信度', medium: '中等置信度', low: '低置信度' }[confidence] || '';
}

function formatTime(timestamp) {
    const diff = Date.now() - new Date(timestamp).getTime();
    if (diff < 60000) return '刚刚';
    if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`;
    if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`;
    const date = new Date(timestamp);
    return `${date.getMonth() + 1}/${date.getDate()} ${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`;
}
