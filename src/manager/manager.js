// 管理中心：导航和页面切换

import { getSettings } from '../lib/store.js';
import { applyTheme, debounce, h, icon, send, spinner, toast, toggle } from '../ui/dom.js';
import * as assistant from './views/assistant.js';
import * as bookmarks from './views/bookmarks.js';
import * as history from './views/history.js';
import * as home from './views/home.js';
import * as privateSpace from './views/private.js';
import * as settings from './views/settings.js';
import * as tabs from './views/tabs.js';

const ROUTES = [
  ['home', '概览', 'home', home],
  ['tabs', '标签页', 'tabs', tabs],
  ['bookmarks', '书签', 'bookmark', bookmarks],
  ['history', '历史记录', 'history', history],
  ['assistant', 'AI 助手', 'sparkles', assistant],
  ['private', '私密空间', 'lock', privateSpace],
  ['settings', '设置', 'settings', settings]
];

const main = document.getElementById('main');
const nav = document.getElementById('nav');
let current = { name: '', cleanup: null, token: 0 };

const parse = () => {
  const [name, query] = location.hash.replace(/^#\/?/, '').split('?');
  return { name: ROUTES.some(r => r[0] === name) ? name : 'home', params: new URLSearchParams(query) };
};
export const go = path => { location.hash = `#/${path}`; };

async function drawNav() {
  const { name } = parse();
  const { stealth } = await getSettings();
  nav.replaceChildren(...ROUTES.filter(([key]) => key !== 'private' || !stealth).map(([key, label, glyph]) =>
    h('button', { type: 'button', class: `nav-item ${key === name ? 'active' : ''}`, title: label, 'aria-current': key === name ? 'page' : undefined, onClick: () => go(key) },
      icon(glyph, 18), h('span', {}, label))));
}

// 同一页面内刷新时保留滚动位置、不重放进场动画
async function show({ still = false } = {}) {
  const { name, params } = parse();
  const same = still && name === current.name;
  const token = ++current.token;
  const scroll = main.scrollTop;
  current.cleanup?.();
  current.cleanup = null;
  if (!same) main.replaceChildren(spinner());
  await drawNav();
  const page = h('div', { class: `page ${name} ${same ? 'still' : ''}` });
  const view = ROUTES.find(r => r[0] === name)[3];
  document.title = `${ROUTES.find(r => r[0] === name)[1]} · 归页`;
  try {
    const cleanup = await view.render(page, { go, params, refresh: () => show({ still: true }),
      // 自动刷新专用：已经离开这个页面就不要再刷新，免得把别的页面冲掉
      autoRefresh: () => (token === current.token ? show({ still: true }) : undefined) });
    if (token !== current.token) return cleanup?.();
    current.name = name;
    current.cleanup = cleanup;
    main.replaceChildren(page);
    main.scrollTop = same ? scroll : 0;
  } catch (error) {
    console.error(error);
    if (token === current.token) main.replaceChildren(h('div', { class: 'empty' }, icon('pulse', 34), h('div', {}, `页面没能打开：${error.message}`)));
  }
}

async function drawFoot() {
  const ghost = await send('ghost.get').catch(() => false);
  document.getElementById('sideFoot').replaceChildren(h('div', { class: 'side-row' },
    h('div', {}, h('div', {}, '不留痕迹'), h('div', { class: 'row-sub' }, ghost ? '浏览不会写入历史' : '开启后不写入历史')),
    toggle(ghost, async on => { await send('ghost.set', { on }); toast(on ? '已开启，浏览不再写入历史' : '已关闭，恢复正常记录'); }, '不留痕迹')));
}

addEventListener('hashchange', () => show());
chrome.runtime.onMessage.addListener(message => {
  if (message?.type === 'event.ghost') drawFoot();
  // 对话框开着时先不刷新，免得打断操作
  if (message?.type === 'event.vault' && parse().name === 'private') refreshVault();
});
const refreshVault = debounce(() => {
  if (document.querySelector('.modal-overlay')) return refreshVault();
  return show({ still: true });
}, 200);
chrome.storage.local.onChanged.addListener(changes => {
  if (changes.settings && changes.settings.oldValue?.stealth !== changes.settings.newValue?.stealth) drawNav();
});
addEventListener('keydown', event => {
  if (event.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && !document.querySelector('.modal-overlay')) {
    const box = main.querySelector('input[data-search]');
    if (box) { event.preventDefault(); box.focus(); }
  }
});

await applyTheme();
drawFoot();
show();
