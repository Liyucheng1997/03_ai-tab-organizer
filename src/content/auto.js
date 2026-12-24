// 仅在开启「停留后提示归类」时注入。计时只统计页面可见的时间。
// 提示放在封闭的 Shadow DOM 里，与网页样式互不影响；文字全部用 textContent 写入。

(() => {
  let delay = 30000;
  let visible = 0;
  let last = 0;
  let timer = null;

  const send = message => {
    try {
      return chrome.runtime.sendMessage(message).catch(() => null);
    } catch {
      stop(); // 扩展已更新，旧页面里的脚本失效
      return Promise.resolve(null);
    }
  };

  function stop() {
    clearInterval(timer);
    timer = null;
  }
  async function start() {
    stop();
    const reply = await send({ type: 'auto.config' });
    if (!reply?.result?.on) return;
    delay = reply.result.delay;
    visible = 0;
    last = Date.now();
    timer = setInterval(() => {
      const now = Date.now();
      if (document.visibilityState === 'visible') visible += now - last;
      last = now;
      if (visible < delay) return;
      stop();
      send({ type: 'auto.ready' });
    }, 1000);
  }

  chrome.runtime.onMessage.addListener(message => {
    if (message.type === 'auto.suggest') suggest(message);
    if (message.type === 'auto.notice') notice(message);
    if (message.type === 'auto.restart') start();
  });

  const STYLE = `
    :host { all: initial; --panel:#fff; --fill:#e8e8ed; --fill-hover:#dedee3; --text:#1d1d1f; --text-2:#6e6e73; --primary:#0071e3; --primary-hover:#0077ed;
      font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif; }
    @media (prefers-color-scheme: dark) { :host { --panel:#1c1c1e; --fill:#2c2c2e; --fill-hover:#3a3a3c; --text:#f5f5f7; --text-2:#a1a1a6; --primary:#0a84ff; --primary-hover:#409cff; } }
    * { box-sizing: border-box; }
    .card { position: fixed; top: 16px; right: 16px; z-index: 2147483647; width: 300px; padding: 18px; border-radius: 20px; background: var(--panel); color: var(--text);
      box-shadow: 0 10px 38px rgba(0,0,0,.14), 0 0 0 .5px rgba(0,0,0,.08); font-size: 13px; line-height: 1.5; animation: in .35s cubic-bezier(.16,1,.3,1); }
    .eyebrow { color: var(--text-2); font-size: 12px; font-weight: 500; }
    .cat { display: flex; align-items: center; gap: 9px; margin: 6px 0 4px; font-size: 20px; font-weight: 600; letter-spacing: -.02em; }
    .dot { width: 10px; height: 10px; border-radius: 50%; flex: none; }
    p { margin: 0 0 14px; color: var(--text-2); }
    .row { display: flex; gap: 8px; }
    button { flex: 1; height: 34px; border: 0; border-radius: 99px; background: var(--fill); color: var(--text); font: 500 13px/1 inherit; font-family: inherit; cursor: pointer; }
    button:hover { background: var(--fill-hover); }
    button.primary { background: var(--primary); color: #fff; }
    button.primary:hover { background: var(--primary-hover); }
    button:focus-visible { outline: 3px solid rgba(0,113,227,.4); outline-offset: 2px; }
    .toast { position: fixed; top: 16px; right: 16px; z-index: 2147483647; display: flex; align-items: center; gap: 9px; padding: 10px 18px 10px 14px; border-radius: 99px;
      background: rgba(29,29,31,.92); color: #fff; font-size: 13px; font-weight: 500; animation: in .35s cubic-bezier(.16,1,.3,1); }
    @keyframes in { from { opacity: 0; transform: translateY(-10px) scale(.98); } }
    @media (prefers-reduced-motion: reduce) { * { animation-duration: .01ms !important; } }`;

  let root = null;
  function ui() {
    if (!root?.host.isConnected) {
      const host = document.createElement('guiye-ui');
      document.documentElement.append(host);
      root = host.attachShadow({ mode: 'closed' });
    }
    const style = document.createElement('style');
    style.textContent = STYLE;
    root.replaceChildren(style);
    return root;
  }
  function el(tag, className, text, color) {
    const node = document.createElement(tag);
    node.className = className;
    if (text) node.textContent = text;
    if (color) node.style.background = color;
    return node;
  }

  function notice({ category, color, text }) {
    const toast = el('div', 'toast');
    toast.setAttribute('role', 'status');
    toast.append(el('span', 'dot', '', color), el('span', '', `${text}「${category}」`));
    ui().append(toast);
    setTimeout(() => toast.remove(), 2600);
  }

  function suggest({ category, color, reason }) {
    const card = el('div', 'card');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', '归类建议');
    const cat = el('div', 'cat');
    cat.append(el('span', 'dot', '', color), el('span', '', category));
    const row = el('div', 'row');
    const no = el('button', '', '暂不');
    const yes = el('button', 'primary', '归入分组');
    no.onclick = () => { send({ type: 'auto.dismiss' }); card.remove(); };
    yes.onclick = () => { send({ type: 'auto.accept', category }); card.remove(); };
    row.append(no, yes);
    card.append(el('div', 'eyebrow', '建议归类到'), cat, el('p', '', reason || '以后打开这个网站会记住这个分类'), row);
    ui().append(card);
  }

  start();
})();
