// 内容脚本：自动分类计时 + 页面内提示
// 提示框放在 Shadow DOM 里，样式与网页互不影响；所有文字用 textContent 写入，避免注入。

let autoEnabled = false;
let autoDelayMs = 30000;
let visibleMs = 0;
let lastTick = 0;
let autoTimer = null;

// ---------- 自动分类计时（只统计页面可见时长） ----------

chrome.storage.local.get('settings').then(({ settings = {} }) => {
  applySettings(settings);
  restartAutoTimer();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.settings) return;
  const wasEnabled = autoEnabled;
  applySettings(changes.settings.newValue || {});
  if (autoEnabled && !wasEnabled) restartAutoTimer();
  if (!autoEnabled) stopAutoTimer();
});

function applySettings(settings) {
  autoEnabled = !!settings.autoClassify;
  autoDelayMs = settings.autoDelay || 30000;
}

function restartAutoTimer() {
  stopAutoTimer();
  visibleMs = 0;
  if (!autoEnabled) return;
  lastTick = Date.now();
  autoTimer = setInterval(tickAutoTimer, 1000);
}

function stopAutoTimer() {
  clearInterval(autoTimer);
  autoTimer = null;
}

function tickAutoTimer() {
  const now = Date.now();
  if (document.visibilityState === 'visible') visibleMs += now - lastTick;
  lastTick = now;
  if (visibleMs < autoDelayMs) return;

  stopAutoTimer();
  try {
    chrome.runtime.sendMessage({ type: 'AUTO_CLASSIFY_READY' }).catch(() => {});
  } catch (e) {
    // 扩展已重新加载，旧页面里的脚本失效
  }
}

// ---------- 来自后台的消息 ----------

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === 'SHOW_AUTO_PROMPT') showAutoPrompt(request.classification);
  if (request.type === 'SHOW_NOTICE') showNotice(request.category, request.text);
  if (request.type === 'RESTART_AUTO_TIMER') restartAutoTimer();
  sendResponse({ success: true });
});

// ---------- 页面内提示 ----------

const UI_STYLE = `
  :host {
    all: initial;
    --panel: #ffffff; --fill: #e8e8ed; --fill-hover: #dedee3;
    --text: #1d1d1f; --text-2: #6e6e73; --text-3: #86868b;
    --primary: #0071e3; --primary-hover: #0077ed;
    --shadow-pop: 0 10px 38px rgba(0,0,0,.14), 0 0 0 .5px rgba(0,0,0,.08);
    --spring: cubic-bezier(.34,1.56,.64,1); --ease-out: cubic-bezier(.16,1,.3,1);
    font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'Helvetica Neue', 'Microsoft YaHei', sans-serif;
  }
  @media (prefers-color-scheme: dark) {
    :host {
      --panel: #1c1c1e; --fill: #2c2c2e; --fill-hover: #3a3a3c;
      --text: #f5f5f7; --text-2: #a1a1a6; --text-3: #8e8e93;
      --primary: #0a84ff; --primary-hover: #409cff;
      --shadow-pop: 0 10px 38px rgba(0,0,0,.6), 0 0 0 .5px rgba(255,255,255,.12);
    }
  }
  * { box-sizing: border-box; }
  .card {
    position: fixed; top: 16px; right: 16px; z-index: 2147483647; width: 300px;
    padding: 16px; border-radius: 18px; background: var(--panel); box-shadow: var(--shadow-pop);
    color: var(--text); font-size: 13px; letter-spacing: -.01em; -webkit-font-smoothing: antialiased;
    animation: panelIn .32s var(--ease-out);
  }
  .head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
  .eyebrow { font-size: 12px; font-weight: 500; color: var(--text-3); }
  .close {
    width: 24px; height: 24px; border: 0; border-radius: 50%; background: var(--fill); color: var(--text-2);
    display: flex; align-items: center; justify-content: center; cursor: pointer; padding: 0;
    transition: background .15s, color .15s;
  }
  .close:hover { background: var(--fill-hover); color: var(--text); }
  .category { display: flex; align-items: center; gap: 8px; font-size: 17px; font-weight: 600; letter-spacing: -.02em; }
  .dot { width: 8px; height: 8px; border-radius: 50%; flex: none; }
  .reason {
    margin: 6px 0 14px; color: var(--text-2); line-height: 1.55;
    display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
  }
  .actions { display: flex; gap: 8px; }
  .btn {
    flex: 1; height: 32px; border: 0; border-radius: 99px; font: inherit; font-weight: 500; cursor: pointer;
    background: var(--fill); color: var(--text); transition: background .15s, transform .15s;
  }
  .btn:hover { background: var(--fill-hover); }
  .btn:active { transform: scale(.97); }
  .btn.primary { background: var(--primary); color: #fff; }
  .btn.primary:hover { background: var(--primary-hover); }
  .toast {
    position: fixed; top: 16px; right: 16px; z-index: 2147483647;
    display: flex; align-items: center; gap: 9px; padding: 10px 18px 10px 14px; border-radius: 99px;
    background: rgba(29,29,31,.92); color: #fff; font-size: 13px; font-weight: 500;
    box-shadow: 0 10px 30px rgba(0,0,0,.25); animation: toastIn .35s var(--spring);
  }
  .toast .muted { color: rgba(255,255,255,.7); font-weight: 400; }
  .leaving { opacity: 0; transform: translateY(-8px) scale(.98); transition: opacity .2s, transform .2s; }
  @keyframes panelIn { from { opacity: 0; transform: translateY(-10px) scale(.98); } }
  @keyframes toastIn { from { opacity: 0; transform: translateY(-8px) scale(.96); } }
  @media (prefers-reduced-motion: reduce) { * { animation-duration: .01ms !important; transition-duration: .01ms !important; } }
`;

let uiRoot = null;

function getUiRoot() {
  if (uiRoot && uiRoot.host.isConnected) return uiRoot;
  const host = document.createElement('ai-classify-ui');
  document.documentElement.appendChild(host);
  uiRoot = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = UI_STYLE;
  uiRoot.appendChild(style);
  return uiRoot;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function dot(category) {
  const node = el('span', 'dot');
  node.style.background = getTagColor(category);
  return node;
}

function removeWithFade(node) {
  if (!node || !node.isConnected) return;
  node.classList.add('leaving');
  setTimeout(() => node.remove(), 200);
}

// "已归类"轻提示：深色胶囊，3秒后消失
function showNotice(category, text) {
  const root = getUiRoot();
  if (root.querySelector('.card:not(.leaving), .toast:not(.leaving)')) return;

  const toast = el('div', 'toast');
  toast.setAttribute('role', 'status');
  toast.append(dot(category), el('span', '', category), el('span', 'muted', text));
  root.appendChild(toast);
  setTimeout(() => removeWithFade(toast), 3000);
}

// 自动分类建议：确认后归入标签组
function showAutoPrompt(classification) {
  const root = getUiRoot();
  if (root.querySelector('.card:not(.leaving)')) return;
  root.querySelectorAll('.toast').forEach(toast => toast.remove());

  const card = el('div', 'card');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', 'AI 分类建议');

  const close = el('button', 'close');
  close.setAttribute('aria-label', '关闭');
  close.innerHTML = '<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M1.5 1.5l7 7M8.5 1.5l-7 7"/></svg>';

  const head = el('div', 'head');
  head.append(el('span', 'eyebrow', 'AI 分类建议'), close);

  const category = el('div', 'category');
  category.append(dot(classification.category), el('span', '', classification.category));

  const reason = el('p', 'reason', classification.reason || '是否把这个页面归入该分组？');

  const dismissBtn = el('button', 'btn', '暂不');
  const confirmBtn = el('button', 'btn primary', '归入分组');
  const actions = el('div', 'actions');
  actions.append(dismissBtn, confirmBtn);

  card.append(head, category, reason, actions);
  root.appendChild(card);

  const onKey = (e) => {
    if (e.key === 'Escape') dismiss();
  };
  document.addEventListener('keydown', onKey);

  function closeCard() {
    document.removeEventListener('keydown', onKey);
    removeWithFade(card);
  }

  function dismiss() {
    sendSafely({ type: 'DISMISS_AUTO_CLASSIFY' });
    closeCard();
  }

  confirmBtn.addEventListener('click', () => {
    sendSafely({ type: 'CONFIRM_AUTO_CLASSIFY', category: classification.category });
    closeCard();
  });
  dismissBtn.addEventListener('click', dismiss);
  close.addEventListener('click', dismiss);
}

function sendSafely(message) {
  try {
    chrome.runtime.sendMessage(message).catch(() => {});
  } catch (e) {
    // 扩展已重新加载，旧页面里的脚本失效
  }
}
