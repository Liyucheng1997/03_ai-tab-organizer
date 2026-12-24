// 暗门。上锁时只显示时钟，没有任何输入框或提示；直接在键盘上输入密码再回车，门就会打开

import { hostOf, matchPage } from '../lib/url.js';
import { matches } from '../manager/views/shared.js';
import { applyTheme, busy, button, empty, favicon, h, icon, send } from '../ui/dom.js';

const key = document.getElementById('key');
const room = document.getElementById('room');
const isOpen = () => document.body.classList.contains('open');

// ---------- 门 ----------

const leaves = [...document.querySelectorAll('.leaf')].map(leaf => {
  const time = h('div', { class: 'time' });
  const date = h('div', { class: 'date' });
  leaf.append(h('div', { class: 'clock' }, time, date));
  return { time, date };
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
document.addEventListener('keydown', event => { if (!isOpen() && document.activeElement !== key) focusKey(); if (event.key === 'Escape') key.value = ''; }, true);

let checking = false;
key.addEventListener('keydown', async event => {
  if (event.key !== 'Enter' || checking || !key.value) return;
  checking = true;
  const secret = key.value;
  key.value = '';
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

async function drawRoom() {
  const { items, rules } = await send('vault.data');
  const shelves = new Map();
  const put = (name, entry) => { if (!shelves.has(name)) shelves.set(name, []); shelves.get(name).push(entry); };
  const bookmarks = items.filter(i => i.kind === 'bookmark').sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  bookmarks.filter(i => (i.folder?.length || 0) > 1).forEach(i => put(i.folder.slice(1).join(' / '), i));
  bookmarks.filter(i => (i.folder?.length || 0) <= 1).forEach(i => put('书签栏', i));
  items.filter(i => i.kind === 'tab').forEach(i => put('收起的标签页', i));
  rules.filter(r => r.type !== 'word' && !items.some(i => matchPage([r], i.url)))
    .forEach(r => put('没有收藏过的私密网站', { title: r.value, url: `https://${r.value}` }));

  const list = h('div', {});
  const draw = (text = '') => {
    const shown = [...shelves].map(([name, entries]) => [name, entries.filter(i => matches(i, text))]).filter(([, entries]) => entries.length);
    list.replaceChildren(...(shown.length ? shown.map(([name, entries]) => h('section', { class: 'shelf' },
      h('h2', {}, name, h('span', { class: 'count' }, String(entries.length))),
      h('div', { class: 'tiles' }, entries.map(item => h('button', { type: 'button', class: 'tile', title: item.url, onClick: () => busy(null, () => send('vault.open', { urls: [item.url] })) },
        favicon(item.url, item.icon || ''), h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, item.title), h('div', { class: 'row-sub' }, hostOf(item.url))))))))
      : [empty('bookmark', text ? '没有找到' : '这里还是空的。在「书签」里选中书签或整个文件夹，点「隐藏」就会放进来')]));
  };
  draw();
  const search = h('input', { type: 'text', placeholder: '搜索', 'aria-label': '搜索私密书签', autocomplete: 'off', spellcheck: false, onInput: e => draw(e.target.value.trim().toLowerCase()) });
  room.replaceChildren(h('div', { class: 'inside' }, h('header', { class: 'bar' }, h('h1', {}, '私密书签'), h('label', { class: 'find' }, icon('search', 16), search),
    button('管理', () => send('manager.open', { hash: '#/private' })),
    button('关门', e => busy(e.currentTarget, () => send('vault.lock')), { kind: 'primary', iconName: 'lock' })), list));
  setTimeout(() => search.focus(), 900);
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
