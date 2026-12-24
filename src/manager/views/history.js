// 历史记录：搜索、按天查看、删除、设为私密

import { withoutPrivate } from '../../lib/rules.js';
import { hostOf, isWebUrl, searchQuery } from '../../lib/url.js';
import { button, checkbox, confirmDialog, debounce, dialog, empty, favicon, h, iconButton, send, toast } from '../../ui/dom.js';
import { hideDialog, openUrl, pageHead, searchBox, toastHidden } from './shared.js';

const PAGE = 200;

export async function render(page, ctx) {
  const selected = new Map();
  let query = '';
  let limit = PAGE;
  const host = h('div', {});
  const bulk = h('div', {});

  const drawBulk = () => bulk.replaceChildren(selected.size ? h('div', { class: 'bulk' }, h('span', { class: 'count' }, `已选 ${selected.size} 条`),
    button('设为私密', () => hide([...selected.values()], ctx), { small: true, iconName: 'eyeOff' }),
    button('删除', async () => { for (const url of selected.keys()) await chrome.history.deleteUrl({ url }); toast(`已删除 ${selected.size} 条记录`); selected.clear(); draw(); }, { small: true, kind: 'danger', iconName: 'trash' }),
    iconButton('x', '取消选择', () => { selected.clear(); draw(); })) : '');

  const draw = async () => {
    const items = (await withoutPrivate(await chrome.history.search({ text: query, startTime: 0, maxResults: limit }))).filter(i => isWebUrl(i.url));
    const days = new Map();
    for (const item of items) {
      const day = new Date(item.lastVisitTime).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' });
      if (!days.has(day)) days.set(day, []);
      days.get(day).push(item);
    }
    const today = new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' });
    host.replaceChildren(h('div', { class: 'stack' }, days.size ? [...days].map(([day, list]) => h('section', { class: 'card' },
      h('div', { class: 'card-head' }, checkbox(list.every(i => selected.has(i.url)), on => { list.forEach(i => (on ? selected.set(i.url, i) : selected.delete(i.url))); draw(); }, `选择 ${day} 的全部记录`),
        h('h2', { class: 'card-title' }, day === today ? '今天' : day), h('span', { class: 'count' }, `${list.length} 条`)),
      h('div', { class: 'pad' }, list.map(item => {
        const words = searchQuery(item.url);
        const node = h('div', { class: `row link ${selected.has(item.url) ? 'selected' : ''}`, title: item.url, onClick: () => openUrl(item.url) },
          checkbox(selected.has(item.url), on => { on ? selected.set(item.url, item) : selected.delete(item.url); node.classList.toggle('selected', on); drawBulk(); }, `选择 ${item.title || item.url}`),
          favicon(item.url),
          h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, words ? `搜索：${words}` : item.title || item.url), h('div', { class: 'row-sub' }, hostOf(item.url))),
          h('div', { class: 'actions' }, iconButton('eyeOff', '设为私密', () => hide([item], ctx)),
            iconButton('trash', '删除', async () => { await chrome.history.deleteUrl({ url: item.url }); node.remove(); })),
          h('span', { class: 'row-meta' }, new Date(item.lastVisitTime).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })));
        return node;
      })))) : h('div', { class: 'card' }, empty('history', query ? '没有找到匹配的记录' : '还没有历史记录')),
    items.length >= limit * 0.9 && limit < 5000 ? h('div', { style: { textAlign: 'center' } }, button('加载更多', () => { limit += PAGE * 2; draw(); })) : null));
    drawBulk();
  };
  await draw();
  const search = debounce(text => { query = text; limit = PAGE; selected.clear(); draw(); }, 200);

  page.append(pageHead('历史记录', '搜索和清理浏览记录。私密网站不会出现在这里',
    button('清除一段时间', () => clearRange(draw), { iconName: 'trash' })),
  h('div', { class: 'toolbar' }, searchBox('搜索历史记录', search)), host, bulk);
}

async function hide(items, ctx) {
  const result = await hideDialog(ctx, items, { title: '设为私密', run: rules => send('vault.makePrivate', { rules }) });
  if (result) { toastHidden(ctx, `已收进私密空间，清除 ${result.wiped} 条记录`); ctx.refresh(); }
}

async function clearRange(after) {
  const select = h('select', { class: 'input wide', 'aria-label': '时间范围' }, [[1, '最近 1 小时'], [24, '最近 24 小时'], [168, '最近 7 天'], [720, '最近 4 周'], [0, '全部时间']].map(([v, t]) => h('option', { value: v }, t)));
  const hours = await dialog({ title: '清除历史记录', width: 380, body: h('div', { class: 'form' }, select, h('div', { class: 'hint' }, '只清除浏览记录，不影响书签和登录状态。清除后无法恢复。')),
    actions: [{ label: '取消' }, { label: '下一步', kind: 'danger-solid', run: () => select.value }] });
  if (hours === undefined) return;
  const label = select.selectedOptions[0].textContent;
  if (!(await confirmDialog(`清除${label}的记录？`, '这一步无法撤销。', { ok: '清除', danger: true }))) return;
  if (Number(hours)) await chrome.history.deleteRange({ startTime: Date.now() - hours * 3600000, endTime: Date.now() });
  else await chrome.history.deleteAll();
  toast('已清除');
  after();
}
