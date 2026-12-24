// 标签页：读取、分组、去重、休眠、工作区

import { tagChromeColor } from './config.js';
import { record } from './journal.js';
import { loadRules } from './rules.js';
import { get, serial, set } from './store.js';
import { dedupeKey, isWebUrl, matchPage } from './url.js';

const OWN = chrome.runtime.getURL('');

// 只处理普通窗口；默认排除私密页面和插件自己的页面
export async function readTabs({ includePrivate = false } = {}) {
  const [windows, groups, rules] = await Promise.all([
    chrome.windows.getAll({ populate: true, windowTypes: ['normal'] }),
    chrome.tabGroups.query({}),
    includePrivate ? [] : loadRules()
  ]);
  const byGroup = new Map(groups.map(g => [g.id, g]));
  const tabs = [];
  for (const win of windows) {
    if (win.incognito) continue;
    for (const tab of win.tabs || []) {
      const url = tab.url || tab.pendingUrl || '';
      if (!includePrivate && (matchPage(rules, url) || url.startsWith(OWN))) continue;
      const group = byGroup.get(tab.groupId);
      tabs.push({
        id: tab.id, windowId: win.id, index: tab.index, url, title: tab.title || url, active: tab.active, focused: win.focused,
        pinned: tab.pinned, audible: tab.audible, discarded: tab.discarded, lastAccessed: tab.lastAccessed || 0,
        group: group ? { id: group.id, title: group.title || '', color: group.color } : null
      });
    }
  }
  return tabs;
}

export function findDuplicateTabs(tabs) {
  const map = new Map();
  for (const tab of tabs) {
    if (!isWebUrl(tab.url)) continue;
    const key = dedupeKey(tab.url);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(tab);
  }
  // 每组第一个保留：固定的 > 正在看的 > 最近用过的
  return [...map.values()].filter(list => list.length > 1)
    .map(list => list.sort((a, b) => b.pinned - a.pinned || (b.active && b.focused) - (a.active && a.focused) || b.active - a.active || b.lastAccessed - a.lastAccessed));
}

export async function closeTabs(tabs, label = `关闭 ${tabs.length} 个标签页`) {
  if (!tabs.length) return 0;
  // 不让窗口因为关光标签页而消失
  const all = await chrome.tabs.query({});
  const closing = new Set(tabs.map(t => t.id));
  for (const windowId of new Set(tabs.map(t => t.windowId))) {
    const mine = all.filter(t => t.windowId === windowId);
    if (mine.length && mine.every(t => closing.has(t.id))) await chrome.tabs.create({ windowId, active: true });
  }
  await chrome.tabs.remove(tabs.map(t => t.id));
  await record(label, [{ t: 'closed', tabs: tabs.map(({ url, title, pinned, windowId, index, group }) => ({ url, title, pinned, windowId, index, group })) }]);
  return tabs.length;
}

export const closeDuplicateTabs = async () => {
  const extra = findDuplicateTabs(await readTabs()).flatMap(list => list.slice(1));
  await closeTabs(extra, `合并 ${extra.length} 个重复标签页`);
  return extra.length;
};

/*
 * 把标签页放进标签组。groups: [{ title, tabIds }]
 * 标签页留在各自的窗口里；窗口里已有同名分组就并进去。
 */
export async function groupTabs(groups, label = '整理标签页') {
  const current = await readTabs({ includePrivate: true });
  const byId = new Map(current.map(t => [t.id, t]));
  const touched = groups.flatMap(g => g.tabIds).map(id => byId.get(id)).filter(t => t && !t.pinned);
  let count = 0;
  const affected = new Set(touched.map(t => t.windowId));
  // 分组会改变窗口里其他标签页的位置，所以撤销时按整个窗口还原
  const before = current.filter(t => affected.has(t.windowId) && !t.pinned).map(({ id, windowId, index, group }) => ({ id, windowId, index, group }));
  try {
    for (const group of groups) {
      const perWindow = new Map();
      for (const id of group.tabIds) {
        const tab = byId.get(id);
        if (!tab || tab.pinned) continue; // 固定的标签页不能进组
        if (!perWindow.has(tab.windowId)) perWindow.set(tab.windowId, []);
        perWindow.get(tab.windowId).push(id);
      }
      for (const [windowId, tabIds] of perWindow) {
        const [existing] = (await chrome.tabGroups.query({ windowId })).filter(g => g.title === group.title);
        const groupId = await chrome.tabs.group(existing ? { tabIds, groupId: existing.id } : { tabIds, createProperties: { windowId } });
        if (!existing) await chrome.tabGroups.update(groupId, { title: group.title, color: tagChromeColor(group.title) });
        count += tabIds.length;
      }
    }
  } finally {
    if (count) await record(label, [{ t: 'groups', tabs: before }]);
  }
  return count;
}

export async function ungroupAll() {
  const tabs = (await readTabs()).filter(t => t.group);
  if (!tabs.length) return 0;
  await chrome.tabs.ungroup(tabs.map(t => t.id));
  await record('取消全部分组', [{ t: 'groups', tabs: tabs.map(({ id, windowId, index, group }) => ({ id, windowId, index, group })) }]);
  return tabs.length;
}

export async function focusTab(tab) {
  await chrome.tabs.update(tab.id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
}

// 休眠：标签页还在，但不再占内存
export async function discardIdle(minutes = 30) {
  const limit = Date.now() - minutes * 60000;
  const idle = (await readTabs()).filter(t => !t.active && !t.audible && !t.discarded && !t.pinned && isWebUrl(t.url) && t.lastAccessed < limit);
  for (const tab of idle) await chrome.tabs.discard(tab.id).catch(() => {});
  return idle.length;
}

// ---------- 工作区 ----------

export const listWorkspaces = () => get('workspaces', []);

export async function saveWorkspace(name, tabs, { close = false } = {}) {
  const keep = tabs.filter(t => isWebUrl(t.url));
  if (!keep.length) throw new Error('没有可以保存的网页');
  const workspace = {
    id: crypto.randomUUID(), name, time: Date.now(),
    tabs: keep.map(t => ({ url: t.url, title: t.title, pinned: t.pinned, group: t.group && { title: t.group.title, color: t.group.color } }))
  };
  await serial('workspaces', async () => set('workspaces', [workspace, ...(await listWorkspaces())]));
  if (close) await closeTabs(keep, `收起工作区「${name}」`);
  return workspace;
}

export const removeWorkspace = id => serial('workspaces', async () => set('workspaces', (await listWorkspaces()).filter(w => w.id !== id)));

export async function openWorkspace(workspace) {
  const [first, ...rest] = workspace.tabs;
  const win = await chrome.windows.create({ url: first.url, focused: true });
  const ids = [win.tabs[0].id];
  if (first.pinned) await chrome.tabs.update(ids[0], { pinned: true });
  for (const tab of rest) ids.push((await chrome.tabs.create({ windowId: win.id, url: tab.url, pinned: !!tab.pinned, active: false })).id);
  const groups = new Map();
  workspace.tabs.forEach((tab, i) => {
    if (!tab.group || tab.pinned) return;
    const key = `${tab.group.title}|${tab.group.color}`;
    if (!groups.has(key)) groups.set(key, { ...tab.group, ids: [] });
    groups.get(key).ids.push(ids[i]);
  });
  for (const group of groups.values()) {
    const groupId = await chrome.tabs.group({ tabIds: group.ids, createProperties: { windowId: win.id } });
    await chrome.tabGroups.update(groupId, { title: group.title, color: group.color });
  }
}

