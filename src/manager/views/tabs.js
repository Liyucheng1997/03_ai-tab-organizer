// 标签页：按窗口和分组查看、AI 整理、去重、工作区

import { CHROME_COLORS } from '../../lib/config.js';
import { planTabs } from '../../lib/organize.js';
import { closeDuplicateTabs, closeTabs, discardIdle, findDuplicateTabs, focusTab, groupTabs, listWorkspaces, openWorkspace, readTabs, removeWorkspace, saveWorkspace, ungroupAll } from '../../lib/tabs.js';
import { hostOf } from '../../lib/url.js';
import { busy, button, checkbox, confirmDialog, debounce, dialog, empty, favicon, h, hasAI, iconButton, menu, promptDialog, segmented, send, timeAgo, toast, toastUndo } from '../../ui/dom.js';
import { hideDialog, matches, pageHead, searchBox, toastHidden } from './shared.js';

export async function render(page, ctx) {
  const [tabs, workspaces, ai] = await Promise.all([readTabs(), listWorkspaces(), hasAI()]);
  const selected = new Set();
  let query = '';
  const dupes = findDuplicateTabs(tabs).flatMap(list => list.slice(1));
  const listHost = h('div', {});
  const bulkHost = h('div', {});

  const drawBulk = () => {
    const picked = tabs.filter(t => selected.has(t.id));
    bulkHost.replaceChildren(picked.length ? h('div', { class: 'bulk' },
      h('span', { class: 'count' }, `已选 ${picked.length} 个`),
      button('放进分组', async () => {
        const name = await promptDialog('放进标签组', { placeholder: '分组名称' });
        if (!name) return;
        const count = await groupTabs([{ title: name, tabIds: picked.map(t => t.id) }], `放进「${name}」`);
        toastUndo(count ? `已放进「${name}」` : '固定的标签页不能分组', ctx.refresh);
        ctx.refresh();
      }, { small: true, iconName: 'layers' }),
      button('存成工作区', () => storeWorkspace(picked, ctx), { small: true, iconName: 'archive' }),
      button('隐藏', () => hide(picked, ctx), { small: true, iconName: 'eyeOff' }),
      button('关闭', async () => { await closeTabs(picked); toastUndo(`已关闭 ${picked.length} 个标签页`, ctx.refresh); ctx.refresh(); }, { small: true, kind: 'danger', iconName: 'x' }),
      iconButton('x', '取消选择', () => { selected.clear(); draw(); })) : '');
  };

  const row = tab => {
    const node = h('div', { class: `row link ${tab.discarded ? 'dim' : ''} ${selected.has(tab.id) ? 'selected' : ''}`, title: tab.url, onClick: () => focusTab(tab) },
      checkbox(selected.has(tab.id), on => { on ? selected.add(tab.id) : selected.delete(tab.id); node.classList.toggle('selected', on); drawBulk(); }, `选择 ${tab.title}`),
      favicon(tab.url),
      h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, tab.title), h('div', { class: 'row-sub' }, hostOf(tab.url) || tab.url)),
      h('div', { class: 'actions' },
        /^https?:/.test(tab.url) && iconButton('eyeOff', '隐藏到私密空间', () => hide([tab], ctx)),
        iconButton('x', '关闭', async () => { await closeTabs([tab], `关闭「${tab.title.slice(0, 30)}」`); toastUndo('已关闭', ctx.refresh); ctx.refresh(); })),
      h('span', { class: 'row-meta' }, tab.active ? h('span', { class: 'now' }, '正在看') : tab.pinned ? '已固定' : tab.discarded ? '已休眠' : timeAgo(tab.lastAccessed)));
    return node;
  };

  const draw = () => {
    const shown = tabs.filter(t => matches(t, query));
    const windows = [...new Set(shown.map(t => t.windowId))];
    listHost.replaceChildren(...(shown.length ? windows.map((id, i) => {
      const mine = shown.filter(t => t.windowId === id);
      const sections = [];
      for (const tab of mine) {
        const last = sections[sections.length - 1];
        if (last && last.group?.id === tab.group?.id) last.tabs.push(tab);
        else sections.push({ group: tab.group, tabs: [tab] });
      }
      return h('section', { class: 'card win' },
        h('div', { class: 'card-head' }, h('h2', { class: 'card-title' }, windows.length > 1 ? `窗口 ${i + 1}` : '当前窗口'), h('span', { class: 'count' }, `${mine.length} 个`), h('span', { class: 'spacer' }),
          button('收起窗口', () => storeWorkspace(mine, ctx), { small: true, iconName: 'archive', title: '存成工作区并关闭这些标签页' })),
        h('div', { class: 'pad' }, sections.map(({ group, tabs: list }) => [
          group && h('div', { class: 'group-head' }, h('span', { class: 'dot', style: { background: CHROME_COLORS[group.color] } }), group.title || '未命名分组', h('span', { class: 'count' }, String(list.length))),
          !group && sections.some(s => s.group) && h('div', { class: 'group-head' }, h('span', { class: 'dot off' }), '未分组', h('span', { class: 'count' }, String(list.length))),
          list.map(row)])));
    }) : [h('div', { class: 'card' }, empty('tabs', query ? '没有找到匹配的标签页' : '没有打开的标签页'))]));
    drawBulk();
  };
  draw();

  page.append(
    pageHead('标签页', `${tabs.length} 个标签页，按窗口和分组排列`,
      button('更多', e => menu(e.currentTarget, [
        { label: '休眠半小时没看的', icon: 'moon', run: async () => { toast(`已休眠 ${await discardIdle(30)} 个标签页`); ctx.refresh(); } },
        { label: '取消全部分组', icon: 'layers', run: async () => { const n = await ungroupAll(); n ? toastUndo('已取消全部分组', ctx.refresh) : toast('没有分组'); ctx.refresh(); } }
      ]), { iconName: 'more' }),
      dupes.length ? button(`合并 ${dupes.length} 个重复`, e => busy(e.currentTarget, async () => { const n = await closeDuplicateTabs(); toastUndo(`已关闭 ${n} 个重复标签页`, ctx.refresh); ctx.refresh(); }), { iconName: 'copy' }) : null,
      button(ai ? 'AI 整理' : '智能整理', () => organize(tabs, ctx, ai), { kind: 'primary', iconName: 'sparkles' })),
    h('div', { class: 'toolbar' }, searchBox('搜索标签页', text => { query = text; draw(); })),
    listHost,
    h('h2', { class: 'section-title' }, '工作区'),
    workspaces.length ? h('div', { class: 'ws' }, workspaces.map(ws => h('div', { class: 'card ws-card' },
      h('div', { class: 'row-title', style: { fontWeight: 600, fontSize: '15px' } }, ws.name),
      h('div', { class: 'row-sub' }, `${ws.tabs.length} 个网页 · ${timeAgo(ws.time)}`),
      h('div', { class: 'ws-icons' }, ws.tabs.slice(0, 9).map(t => favicon(t.url))),
      h('div', { style: { display: 'flex', gap: '6px' } },
        button('打开', e => busy(e.currentTarget, () => openWorkspace(ws)), { small: true }),
        button('删除', async () => { if (await confirmDialog('删除这个工作区？', `「${ws.name}」里保存的 ${ws.tabs.length} 个网页会一起删除，无法撤销。`, { ok: '删除', danger: true })) { await removeWorkspace(ws.id); ctx.refresh(); } }, { small: true, kind: 'danger' })))))
      : h('div', { class: 'card' }, empty('archive', '把一组标签页存成工作区，关掉也不怕，随时一键打开')),
    bulkHost);

  // 标签页有变化时自动刷新；正在多选、搜索或开着对话框时不打扰
  const refresh = debounce(() => {
    if (selected.size || query || document.querySelector('.modal-overlay') || document.hidden) return;
    ctx.autoRefresh();
  }, 500);
  const events = [chrome.tabs.onCreated, chrome.tabs.onRemoved, chrome.tabs.onMoved, chrome.tabs.onAttached, chrome.tabGroups.onUpdated, chrome.tabGroups.onRemoved];
  events.forEach(e => e.addListener(refresh));
  document.addEventListener('visibilitychange', refresh);
  return () => { events.forEach(e => e.removeListener(refresh)); document.removeEventListener('visibilitychange', refresh); };
}

async function hide(tabs, ctx) {
  const web = tabs.filter(t => /^https?:/.test(t.url));
  if (!web.length) return toast('浏览器内置页面不用隐藏', 'error');
  const result = await hideDialog(ctx, web, { title: `隐藏 ${web.length} 个标签页`, run: rules => send('vault.makePrivate', { rules }) });
  if (result) { toastHidden(ctx, `已收进私密空间：${result.closed} 个标签页，${result.hidden} 个书签`); ctx.refresh(); }
  return undefined;
}

async function storeWorkspace(tabs, ctx) {
  const name = await promptDialog('存成工作区', { label: '名称', value: tabs.find(t => t.group?.title)?.group.title || `${new Date().getMonth() + 1} 月 ${new Date().getDate()} 日`, ok: '保存并收起' });
  if (!name) return;
  await busy(null, async () => {
    const ws = await saveWorkspace(name, tabs, { close: true });
    toast(`已收起 ${ws.tabs.length} 个标签页`);
    ctx.refresh();
  });
}

// ---------- 整理：选方式 → 预览 → 执行 ----------

async function organize(tabs, ctx, ai) {
  let mode = 'category';
  const hints = {
    category: '按你设置的分类归组，例如「学习工作」「影视娱乐」。',
    topic: ai ? 'AI 看你正在忙什么来分组并起名，例如「罗马旅行」「论文资料」。' : '需要先在设置里填写 AI 密钥。',
    site: '同一个网站的放在一起，不使用 AI。'
  };
  const hint = h('div', { class: 'hint' }, hints[mode]);
  const plan = await dialog({
    title: '整理标签页', width: 460,
    body: h('div', { class: 'form' }, segmented([['category', '按分类'], ['topic', '按主题'], ['site', '按网站']], mode, value => { mode = value; hint.textContent = hints[value]; }, '整理方式'), hint),
    actions: [{ label: '取消' }, { label: '生成方案', kind: 'primary', run: async () => {
      if (mode === 'topic' && !ai) throw new Error('按主题整理需要 AI，请先在设置里填写密钥');
      const result = await planTabs(tabs, { mode });
      if (!result.groups.length) throw new Error('没有需要归组的标签页');
      return result;
    } }]
  });
  if (!plan) return;

  const byId = new Map(tabs.map(t => [t.id, t]));
  const groups = plan.groups.map(g => ({ title: g.title, ids: new Set(g.tabIds), all: g.tabIds }));
  const applied = await dialog({
    title: '预览分组', width: 620,
    body: h('div', {}, h('div', { class: 'hint' }, '可以改组名，或取消勾选不想移动的标签页。'),
      groups.map(group => h('div', { class: 'plan-group' },
        h('div', { class: 'plan-head' }, h('input', { class: 'input', value: group.title, 'aria-label': '组名', onInput: e => { group.title = e.target.value.trim(); } }), h('span', { class: 'count' }, `${group.all.length} 个`)),
        group.all.map(id => h('label', { class: 'row link' }, checkbox(true, on => { on ? group.ids.add(id) : group.ids.delete(id); }, byId.get(id).title), favicon(byId.get(id).url), h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, byId.get(id).title))))))),
    actions: [{ label: '取消' }, { label: '应用', kind: 'primary', run: () => groupTabs(groups.filter(g => g.ids.size && g.title).map(g => ({ title: g.title, tabIds: [...g.ids] })), plan.usedAI ? 'AI 整理标签页' : '整理标签页') }]
  });
  if (applied) { toastUndo(`已整理 ${applied} 个标签页`, ctx.refresh); ctx.refresh(); }
}
