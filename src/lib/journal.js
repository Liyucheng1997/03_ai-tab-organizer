// 操作日志：每次整理都记下逆操作，可以一键撤销

import { get, remove, serial, set } from './store.js';

const LIMIT = 20;

export const listJournal = () => get('journal', []);

export function record(label, ops) {
  if (!ops.length) return Promise.resolve(null);
  return serial('journal', async () => {
    const entry = { id: crypto.randomUUID(), time: Date.now(), label, ops };
    await set('journal', [entry, ...(await listJournal())].slice(0, LIMIT));
    return entry.id;
  });
}

export const clearJournal = () => remove('journal');

// 从日志里抹掉私密网址
export const purgeJournal = isPrivate => serial('journal', async () => {
  const scrubNode = node => {
    if (node.url && isPrivate(node.url, node.title)) return null;
    return node.children ? { ...node, children: node.children.map(scrubNode).filter(Boolean) } : node;
  };
  const entries = (await listJournal()).map(entry => ({
    ...entry,
    ops: entry.ops.map(op => {
      if (op.t === 'rm') {
        const node = scrubNode(op.node);
        return node && { ...op, node };
      }
      if (op.t === 'edit') return isPrivate(op.url || '', op.title) ? null : op;
      if (op.t === 'closed') return { ...op, tabs: op.tabs.filter(t => !isPrivate(t.url, t.title)) };
      return op;
    }).filter(Boolean)
  })).filter(entry => entry.ops.length);
  await set('journal', entries);
});

// Chrome 在同一文件夹里往后移动时，index 按「移走之前」的位置计算
export async function moveTo(id, parentId, index) {
  const [node] = await chrome.bookmarks.get(id);
  const target = node.parentId === parentId && index > node.index ? index + 1 : index;
  return chrome.bookmarks.move(id, { parentId, index: target });
}

async function recreate(node, parentId, index, ids) {
  const siblings = await chrome.bookmarks.getChildren(parentId);
  const created = await chrome.bookmarks.create({
    parentId, title: node.title, ...(node.url && { url: node.url }),
    ...(index !== undefined && { index: Math.min(index, siblings.length) })
  });
  ids.set(node.id, created.id);
  for (const child of node.children || []) await recreate(child, created.id, undefined, ids);
}

export const undo = entryId => serial('undo', async () => {
  const entries = await listJournal();
  const entry = entryId ? entries.find(e => e.id === entryId) : entries[0];
  if (!entry) throw new Error('这一步已经撤销过了');
  // 先移除，避免连点两次重复撤销
  await serial('journal', async () => set('journal', (await listJournal()).filter(e => e.id !== entry.id)));

  const ids = new Map(); // 重新创建的书签会换新 id
  const real = id => ids.get(id) || id;
  let failed = 0;
  for (const op of [...entry.ops].reverse()) {
    try {
      if (op.t === 'move') await moveTo(real(op.id), real(op.parentId), op.index);
      else if (op.t === 'mkdir') await chrome.bookmarks.remove(real(op.id));
      else if (op.t === 'rm') await recreate(op.node, real(op.parentId), op.index, ids);
      else if (op.t === 'edit') await chrome.bookmarks.update(real(op.id), { title: op.title, ...(op.url && { url: op.url }) });
      else if (op.t === 'groups') await restoreGroups(op.tabs);
      else if (op.t === 'closed') await reopenTabs(op.tabs);
    } catch (error) {
      failed++;
      console.warn('撤销时有一步没有成功', op.t, error);
    }
  }
  return { label: entry.label, failed };
});

async function restoreGroups(tabs) {
  const alive = new Map((await chrome.tabs.query({})).map(t => [t.id, t]));
  const present = tabs.filter(t => alive.has(t.id));
  if (present.length) await chrome.tabs.ungroup(present.map(t => t.id));
  // 先放回原来的位置，再分组：同组标签页此时是挨着的，分组不会再打乱顺序
  for (const tab of [...present].sort((a, b) => a.index - b.index)) {
    await chrome.tabs.move(tab.id, { windowId: tab.windowId, index: tab.index }).catch(() => {});
  }
  await regroup(present);
}

// 按记录里的 group（标题 + 颜色）重新建组，窗口里已有同名分组就并进去
async function regroup(tabs) {
  const groups = new Map();
  for (const tab of tabs) {
    if (!tab.group || tab.pinned) continue;
    const key = `${tab.windowId}:${tab.group.id}`;
    if (!groups.has(key)) groups.set(key, { ...tab.group, windowId: tab.windowId, ids: [] });
    groups.get(key).ids.push(tab.id);
  }
  for (const group of groups.values()) {
    const existing = (await chrome.tabGroups.query({ windowId: group.windowId }))
      .find(g => g.id === group.id || (g.title && g.title === group.title));
    const groupId = await chrome.tabs.group(existing
      ? { tabIds: group.ids, groupId: existing.id }
      : { tabIds: group.ids, createProperties: { windowId: group.windowId } });
    if (!existing) await chrome.tabGroups.update(groupId, { title: group.title, color: group.color });
  }
}

async function reopenTabs(tabs) {
  const windows = new Set((await chrome.windows.getAll({ windowTypes: ['normal'] })).filter(w => !w.incognito).map(w => w.id));
  const reopened = [];
  for (const tab of [...tabs].sort((a, b) => a.index - b.index)) {
    const created = await chrome.tabs.create({
      url: tab.url, active: false, pinned: !!tab.pinned,
      ...(windows.has(tab.windowId) && { windowId: tab.windowId, index: tab.index })
    });
    reopened.push({ ...tab, id: created.id, windowId: created.windowId });
  }
  await regroup(reopened);
}
