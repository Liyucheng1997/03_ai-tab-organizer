// 概览：搜索、状态、待办建议、最近操作

import { findDuplicates, findEmptyFolders, readBookmarks, removeNodes } from '../../lib/bookmarks.js';
import { listJournal } from '../../lib/journal.js';
import { withoutPrivate } from '../../lib/rules.js';
import { getSettings } from '../../lib/store.js';
import { discardIdle, findDuplicateTabs, focusTab, readTabs } from '../../lib/tabs.js';
import { hostOf } from '../../lib/url.js';
import { busy, button, debounce, empty, favicon, h, hasAI, icon, send, timeAgo, toast, toastUndo, unlockedItems } from '../../ui/dom.js';
import { matches, openUrl } from './shared.js';

const greeting = () => {
  const hour = new Date().getHours();
  return hour < 5 ? '夜深了' : hour < 11 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
};

export async function render(page, ctx) {
  const [tabs, tree, journal, ai] = await Promise.all([readTabs(), readBookmarks(), listJournal(), hasAI()]);
  const dupTabs = findDuplicateTabs(tabs).reduce((n, list) => n + list.length - 1, 0);
  const dupMarks = findDuplicates(tree.items).reduce((n, list) => n + list.length - 1, 0);
  const emptyFolders = findEmptyFolders(tree.folders);
  const loose = tree.items.filter(item => item.parentId === tree.barId);
  const web = tabs.filter(t => /^https?:/.test(t.url));
  const ungrouped = web.filter(t => !t.group && !t.pinned).length;
  const idle = web.filter(t => !t.active && !t.discarded && !t.audible && t.lastAccessed < Date.now() - 2 * 3600000).length;

  const stat = (label, num, note, to) => h('button', { type: 'button', class: 'card stat', onClick: () => ctx.go(to) },
    h('div', { class: 'stat-label' }, label), h('div', { class: 'stat-num' }, String(num)), h('div', { class: 'stat-note' }, note));

  const todos = [
    !ai && ['key', '接入 AI', '填好密钥后，整理会聪明得多。现在用的是本地规则', '去填写', () => ctx.go('settings')],
    ungrouped >= 5 && ['sparkles', `${ungrouped} 个标签页还没有分组`, '一次归好类，随时可以撤销', '整理', async () => {
      const { count, groups } = await send('tabs.organize', { mode: 'category' });
      count ? toastUndo(`已把 ${count} 个标签页归入 ${groups} 个分组`, ctx.refresh) : toast('没有需要归组的标签页');
      ctx.refresh();
    }],
    dupTabs && ['copy', `${dupTabs} 个重复的标签页`, '每个网页只保留最近用过的那个', '合并', async () => { await send('tabs.dedupe'); toastUndo(`已关闭 ${dupTabs} 个重复标签页`, ctx.refresh); ctx.refresh(); }],
    loose.length >= 6 && ['bookmark', `书签栏上散落着 ${loose.length} 个书签`, '归进合适的文件夹，先给你看方案', '去整理', () => ctx.go('bookmarks?do=organize')],
    dupMarks && ['bookmark', `${dupMarks} 个重复的书签`, '保留最早收藏的那条', '去处理', () => ctx.go('bookmarks?do=health')],
    emptyFolders.length && ['folder', `${emptyFolders.length} 个空文件夹`, emptyFolders.slice(0, 3).map(f => f.title).join('、'), '删除', async () => {
      await removeNodes(emptyFolders.map(f => f.id), `删除 ${emptyFolders.length} 个空文件夹`);
      toastUndo(`已删除 ${emptyFolders.length} 个空文件夹`, ctx.refresh);
      ctx.refresh();
    }],
    idle >= 5 && ['moon', `${idle} 个标签页两小时没看过`, '休眠后不占内存，点一下就恢复', '休眠', async () => { toast(`已休眠 ${await discardIdle(120)} 个标签页`); ctx.refresh(); }]
  ].filter(Boolean);

  page.append(
    h('div', { class: 'greet' }, greeting()),
    h('h1', {}, '今天想整理点什么？'),
    searchPanel(tabs, tree.items, ctx),
    h('div', { class: 'stats' },
      stat('打开的标签页', tabs.length, `${new Set(tabs.map(t => t.windowId)).size} 个窗口`, 'tabs'),
      stat('标签组', new Set(tabs.map(t => t.group?.id).filter(Boolean)).size, `${ungrouped} 个未分组`, 'tabs'),
      stat('书签', tree.items.length, `${tree.folders.filter(f => !f.isRoot).length} 个文件夹`, 'bookmarks'),
      stat('重复项', dupTabs + dupMarks, dupTabs + dupMarks ? '可以合并' : '很干净', dupTabs ? 'tabs' : 'bookmarks?do=health')),
    h('div', { class: 'two' },
      h('section', { class: 'card' },
        h('div', { class: 'card-head' }, h('h2', { class: 'card-title' }, '建议处理')),
        h('div', { class: 'pad' }, todos.length ? todos.map(([glyph, title, note, label, run]) => h('div', { class: 'todo' },
          h('div', { class: 'todo-ico' }, icon(glyph, 18)),
          h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, title), h('div', { class: 'row-sub' }, note)),
          button(label, e => busy(e.currentTarget, async () => run()), { small: true }))) : empty('check', '一切井井有条，没有要处理的'))),
      h('section', { class: 'card' },
        h('div', { class: 'card-head' }, h('h2', { class: 'card-title' }, '最近操作')),
        h('div', { class: 'pad' }, journal.length ? journal.slice(0, 6).map((entry, i) => h('div', { class: 'row' },
          h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, entry.label), h('div', { class: 'row-sub' }, timeAgo(entry.time))),
          i === 0 ? button('撤销', e => busy(e.currentTarget, async () => {
            const { failed } = await send('undo', { id: entry.id });
            toast(failed ? `已撤销，有 ${failed} 步没能还原` : '已撤销');
            ctx.refresh();
          }), { small: true, iconName: 'undo' }) : null)) : empty('undo', '整理过的内容会出现在这里，可以撤销')))));
}

// 一个框搜标签页、书签和历史；也是隐藏入口的暗号输入处
function searchPanel(tabs, bookmarks, ctx) {
  const list = h('div', { class: 'results', role: 'listbox' });
  const holder = h('div', { class: 'big-search' });
  let found = [];
  let at = 0;
  const paint = () => {
    list.replaceChildren(...(found.length ? found.map((item, i) => h('div', {
      class: `row link ${i === at ? 'on' : ''}`, role: 'option', 'aria-selected': String(i === at), onMousedown: e => { e.preventDefault(); pick(item); }
    }, favicon(item.url, item.icon), h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, item.title), h('div', { class: 'row-sub' }, hostOf(item.url))), h('span', { class: 'tag-kind' }, item.kind)))
      : [h('div', { class: 'empty' }, '没有找到')]));
    list.children[at]?.scrollIntoView({ block: 'nearest' });
    if (!list.isConnected) holder.append(list);
  };
  const pick = item => (item.kind === '标签页' ? focusTab(item) : item.kind === '私密' ? busy(null, () => send('vault.open', { urls: [item.url] })) : openUrl(item.url));
  const search = debounce(async text => {
    if (!text) return list.remove();
    const lower = text.toLowerCase();
    const past = await withoutPrivate(await chrome.history.search({ text, startTime: 0, maxResults: 30 }));
    const seen = new Set();
    found = [
      ...(await unlockedItems()).filter(i => matches(i, lower)).slice(0, 8),
      ...tabs.filter(t => matches(t, lower)).slice(0, 6).map(t => ({ ...t, kind: '标签页' })),
      ...bookmarks.filter(b => matches(b, lower)).slice(0, 8).map(b => ({ ...b, kind: '书签' })),
      ...past.slice(0, 8).map(p => ({ title: p.title || p.url, url: p.url, kind: '历史' }))
    ].filter(item => !seen.has(item.url) && seen.add(item.url));
    at = 0;
    return paint();
  }, 120);
  const input = h('input', { type: 'text', placeholder: '搜索标签页、书签和历史记录', 'aria-label': '搜索', dataset: { search: '1' }, autocomplete: 'off', spellcheck: false,
    onInput: e => search(e.target.value.trim()),
    onBlur: () => setTimeout(() => list.remove(), 150),
    onKeydown: async e => {
      if (e.isComposing) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % (found.length || 1); paint(); }
      if (e.key === 'Escape') { input.value = ''; list.remove(); }
      if (e.key === 'Enter') {
        // 隐藏了入口时，输入「私密空间」回车即可进入
        if (input.value.trim() === '私密空间' && (await getSettings()).stealth) return ctx.go('private');
        if (found[at] && list.isConnected) pick(found[at]);
      }
      return undefined;
    } });
  holder.append(h('div', { class: 'box' }, icon('search', 18), input, h('kbd', {}, '/')));
  return holder;
}
