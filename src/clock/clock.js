// 暗门。上锁时只显示时钟，没有任何输入框或提示；直接在键盘上输入密码再回车，门就会打开

import { hostOf, matchPage, parseHostInput } from '../lib/url.js';
import { matches } from '../manager/views/shared.js';
import { applyTheme, busy, button, dialog, empty, favicon, h, icon, segmented, send, timeAgo, toast } from '../ui/dom.js';

const key = document.getElementById('key');
const room = document.getElementById('room');
const isOpen = () => document.body.classList.contains('open');

// ---------- 门 ----------

const leaves = [...document.querySelectorAll('.leaf')].map(leaf => {
  const time = h('div', { class: 'time' });
  const date = h('div', { class: 'date' });
  const dots = h('div', { class: 'dots' });
  leaf.append(h('div', { class: 'clock' }, time, date, dots));
  return { time, date, dots };
});
function tick() {
  const now = new Date();
  for (const { time, date } of leaves) {
    time.textContent = now.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
    date.textContent = now.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' });
  }
}
tick();
setInterval(tick, 1000);

const focusKey = () => { if (!isOpen()) key.focus({ preventScroll: true }); };
document.addEventListener('pointerup', focusKey);
addEventListener('focus', focusKey);
document.addEventListener('keydown', event => { if (!isOpen() && document.activeElement !== key) focusKey(); if (event.key === 'Escape') { key.value = ''; drawDots(); } }, true);

// 开始输入后才冒出小圆点，让自己知道键盘有反应
const drawDots = () => leaves.forEach(({ dots }) => { dots.textContent = '•'.repeat(key.value.length); });
key.addEventListener('input', drawDots);

let checking = false;
key.addEventListener('keydown', async event => {
  if (event.key !== 'Enter' || checking || !key.value) return;
  checking = true;
  const secret = key.value;
  key.value = '';
  drawDots();
  try {
    await send('vault.unlock', { secret });
    await enter();
  } catch {
    // 不显示文字，只让时钟轻轻晃一下
    document.body.classList.add('wrong');
    setTimeout(() => document.body.classList.remove('wrong'), 450);
  }
  checking = false;
});

async function enter() {
  await drawRoom();
  room.inert = false;
  key.blur();
  document.body.classList.add('open');
}
function shut() {
  document.body.classList.remove('open');
  room.inert = true;
  setTimeout(() => { if (!isOpen()) room.replaceChildren(); }, 1100);
  focusKey();
}

// ---------- 门后 ----------

let view = 'sites';

async function drawRoom() {
  const { items, visits, rules } = await send('vault.data');
  // 和普通书签一样在当前标签页打开；按住 Ctrl 或用鼠标中键就开新标签页
  const open = (event, url) => busy(null, () => send('vault.open', { urls: [url], here: !(event.ctrlKey || event.metaKey || event.button === 1) }));
  const link = url => ({ title: url, onClick: e => open(e, url), onAuxclick: e => { if (e.button === 1) open(e, url); } });

  const shelves = new Map();
  const put = (name, entry) => { if (!shelves.has(name)) shelves.set(name, []); shelves.get(name).push(entry); };
  const bookmarks = items.filter(i => i.kind === 'bookmark').sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  bookmarks.filter(i => (i.folder?.length || 0) <= 1).forEach(i => put('收藏', i));
  bookmarks.filter(i => (i.folder?.length || 0) > 1).forEach(i => put(i.folder.slice(1).join(' / '), i));
  items.filter(i => i.kind === 'tab').forEach(i => put('收起的标签页', i));
  rules.filter(r => r.type !== 'word' && !items.some(i => matchPage([r], i.url)))
    .forEach(r => put('没有收藏过的私密网站', { title: r.value, url: `https://${r.value}` }));

  const list = h('div', {});
  const name = item => h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, item.title || item.url), h('div', { class: 'row-sub' }, hostOf(item.url)));
  const sites = text => {
    const shown = [...shelves].map(([title, entries]) => [title, entries.filter(i => matches(i, text))]).filter(([, entries]) => entries.length);
    return shown.length ? shown.map(([title, entries]) => h('section', { class: 'shelf' }, h('h2', {}, title, h('span', { class: 'count' }, String(entries.length))),
      h('div', { class: 'tiles' }, entries.map(item => h('button', { type: 'button', class: 'tile', ...link(item.url) }, favicon(item.url, item.icon || ''), name(item))))))
      : [empty('bookmark', text ? '没有找到' : '还没有收藏。点「添加网站」，或在书签页把整个文件夹藏进来')];
  };
  const past = text => {
    const shown = visits.filter(v => matches(v, text)).slice(0, 300);
    return [h('section', { class: 'card visits' }, shown.length ? shown.map(v => h('div', { class: 'row link', role: 'button', tabIndex: 0, ...link(v.url), onKeydown: e => { if (e.key === 'Enter') open(e, v.url); } },
      favicon(v.url, items.find(i => hostOf(i.url) === hostOf(v.url))?.icon || ''), name(v), h('span', { class: 'row-meta' }, timeAgo(v.time)))) : empty('history', text ? '没有找到' : '在私密网站的浏览记录只会出现在这里'))];
  };
  const search = h('input', { type: 'text', placeholder: '搜索', 'aria-label': '搜索私密书签', autocomplete: 'off', spellcheck: false, onInput: () => draw() });
  const draw = () => list.replaceChildren(...(view === 'sites' ? sites : past)(search.value.trim().toLowerCase()));
  draw();

  room.replaceChildren(h('div', { class: 'inside' }, h('header', { class: 'bar' }, h('h1', {}, '私密收藏'), h('label', { class: 'find' }, icon('search', 16), search),
    button('添加网站', add, { iconName: 'plus' }), button('管理', () => send('manager.open', { hash: '#/private' })),
    button('关门', e => busy(e.currentTarget, () => send('vault.lock')), { kind: 'primary', iconName: 'lock', title: '上锁，并收起打开着的私密标签页' })),
  h('div', { class: 'switcher' }, segmented([['sites', '收藏'], ['past', '浏览记录']], view, value => { view = value; draw(); }, '内容')), list));
  setTimeout(() => { if (!document.querySelector('.modal-overlay')) search.focus(); }, 900);
}

async function add() {
  const url = h('input', { class: 'input wide', placeholder: '例如 example.com', 'aria-label': '网址', autocomplete: 'off', spellcheck: false });
  const title = h('input', { class: 'input wide', placeholder: '可不填', 'aria-label': '名称', autocomplete: 'off' });
  const done = await dialog({
    title: '添加私密网站', width: 420,
    body: h('div', { class: 'form' }, h('div', { class: 'form-label' }, '网址'), url, h('div', { class: 'form-label' }, '名称'), title, h('div', { class: 'hint' }, '以后访问它不会留在 Chrome 的历史里，只记在这里。')),
    actions: [{ label: '取消' }, { label: '添加', kind: 'primary', run: async () => {
      const text = url.value.trim();
      const full = /^https?:\/\//i.test(text) ? text : `https://${text}`;
      if (!parseHostInput(text)) throw new Error('请填写有效的网址');
      await send('vault.add', { url: full, title: title.value.trim() });
      return true;
    } }]
  });
  if (done) { toast('已添加'); view = 'sites'; await drawRoom(); }
}

// 在别处上锁或自动上锁时，门会自己关上
chrome.runtime.onMessage.addListener(message => {
  if (message?.type !== 'event.vault') return;
  send('vault.status').then(({ unlocked }) => {
    if (!unlocked && isOpen()) shut();
  }, () => {});
});

await applyTheme();
if ((await send('vault.status')).unlocked) enter(); else focusKey();
