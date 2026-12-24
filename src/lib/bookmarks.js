// 书签：读取、整理、体检。所有改动都会写入操作日志

import { ENTRANCE_URL } from './config.js';
import { plainTitle } from './folders.js';
import { record } from './journal.js';
import { dedupeKey, isWebUrl } from './url.js';

export async function readBookmarks() {
  const [root] = await chrome.bookmarks.getTree();
  const folders = [];
  const items = [];
  const walk = (node, path, depth) => {
    if (node.url) {
      if (node.url === ENTRANCE_URL) return; // 隐形入口不出现在任何列表里
      items.push({ id: node.id, title: node.title || node.url, url: node.url, parentId: node.parentId, index: node.index, path, dateAdded: node.dateAdded || 0 });
      return;
    }
    const own = [...path, node.title || '未命名文件夹'];
    const children = node.children || [];
    folders.push({
      id: node.id, title: own[own.length - 1], path: own, parentId: node.parentId, index: node.index, depth,
      isRoot: depth === 0, size: children.length, direct: children.filter(c => c.url).length, folderType: node.folderType
    });
    children.forEach(child => walk(child, own, depth + 1));
  };
  (root.children || []).forEach(child => walk(child, [], 0));

  // 每个文件夹含子文件夹在内的书签数
  const byId = new Map(folders.map(f => [f.id, f]));
  folders.forEach(f => { f.total = 0; });
  for (const item of items) {
    for (let f = byId.get(item.parentId); f; f = byId.get(f.parentId)) f.total++;
  }
  const bar = folders.find(f => f.folderType === 'bookmarks-bar') || folders.find(f => f.isRoot);
  const other = folders.find(f => f.folderType === 'other') || folders.filter(f => f.isRoot)[1] || bar;
  return { folders, items, byId, barId: bar?.id, otherId: other?.id };
}

export function findDuplicates(items) {
  const map = new Map();
  for (const item of items) {
    const key = dedupeKey(item.url);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  }
  // 保留最早收藏的那条
  return [...map.values()].filter(list => list.length > 1).map(list => list.sort((a, b) => a.dateAdded - b.dateAdded));
}

export const findEmptyFolders = folders => folders.filter(f => !f.isRoot && f.total === 0 &&
  !folders.some(p => p.id === f.parentId && !p.isRoot && p.total === 0)); // 只列最外层，删它就连同里面一起删

async function moveOp(id, parentId, index) {
  const [node] = await chrome.bookmarks.get(id);
  await chrome.bookmarks.move(id, { parentId, ...(index !== undefined && { index }) });
  return { t: 'move', id, parentId: node.parentId, index: node.index };
}

export async function moveBookmarks(ids, parentId, label = `移动 ${ids.length} 个书签`) {
  const ops = [];
  try {
    for (const id of ids) ops.push(await moveOp(id, parentId));
  } finally {
    await record(label, ops);
  }
}

export async function removeNodes(ids, label = `删除 ${ids.length} 个书签`) {
  const ops = [];
  try {
    for (const id of ids) {
      const [node] = await chrome.bookmarks.getSubTree(id).catch(() => []);
      if (!node) continue;
      await chrome.bookmarks.removeTree(id);
      ops.push({ t: 'rm', node: slim(node), parentId: node.parentId, index: node.index });
    }
  } finally {
    await record(label, ops);
  }
  return ops.length;
}
const slim = node => ({ id: node.id, title: node.title, ...(node.url ? { url: node.url } : { children: (node.children || []).map(slim) }) });

export async function editBookmark(id, patch) {
  const [node] = await chrome.bookmarks.get(id);
  await chrome.bookmarks.update(id, patch);
  await record(`修改「${node.title}」`, [{ t: 'edit', id, title: node.title, url: node.url }]);
}

// 一次改多个名字，合成一条可撤销的记录
export async function renameMany(changes, label) {
  const ops = [];
  try {
    for (const { id, title } of changes) {
      const [node] = await chrome.bookmarks.get(id);
      if (node.title === title) continue;
      await chrome.bookmarks.update(id, { title });
      ops.push({ t: 'edit', id, title: node.title });
    }
  } finally {
    await record(label, ops);
  }
  return ops.length;
}

export async function createFolder(parentId, title) {
  const folder = await chrome.bookmarks.create({ parentId, title });
  await record(`新建文件夹「${title}」`, [{ t: 'mkdir', id: folder.id }]);
  return folder;
}

/*
 * 执行整理方案。moves: [{ id, folderId }] 或 [{ id, newFolder: '名字' }]
 * 新文件夹建在书签栏；同名文件夹已存在就直接用。
 */
export async function applyBookmarkPlan(moves, { removeEmpty = false, label = 'AI 整理书签', onProgress } = {}) {
  const ops = [];
  let { folders, barId } = await readBookmarks();
  const created = new Map();
  try {
    let done = 0;
    for (const move of moves) {
      let target = move.folderId;
      if (!target) {
        target = created.get(move.newFolder) || folders.find(f => f.parentId === barId && plainTitle(f.title) === plainTitle(move.newFolder))?.id;
        if (!target) {
          target = (await chrome.bookmarks.create({ parentId: barId, title: move.newFolder })).id;
          ops.push({ t: 'mkdir', id: target });
        }
        created.set(move.newFolder, target);
      }
      const op = await moveOp(move.id, target).catch(() => null); // 期间被用户删掉的书签直接跳过
      if (op) ops.push(op);
      onProgress?.(++done, moves.length);
    }
    if (removeEmpty) {
      ({ folders } = await readBookmarks());
      for (const folder of findEmptyFolders(folders)) {
        const [node] = await chrome.bookmarks.getSubTree(folder.id);
        await chrome.bookmarks.removeTree(folder.id);
        ops.push({ t: 'rm', node: slim(node), parentId: node.parentId, index: node.index });
      }
    }
  } finally {
    await record(label, ops);
  }
  return ops.filter(op => op.t === 'move').length;
}

/*
 * 检查失效链接。只有 404 / 410 和域名连不上才算失效；
 * 需要登录（401/403）、限流、服务器临时出错都不算，避免误删。
 */
export async function checkLinks(items, { onProgress, signal, concurrency = 8 } = {}) {
  const queue = items.filter(item => isWebUrl(item.url));
  const total = queue.length;
  const dead = [];
  let done = 0;
  const probe = async (url, method) => {
    const response = await fetch(url, {
      method, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
      signal: AbortSignal.any([AbortSignal.timeout(12000), ...(signal ? [signal] : [])])
    });
    response.body?.cancel().catch(() => {});
    return response.status;
  };
  const check = async item => {
    let status;
    try {
      status = await probe(item.url, 'HEAD');
      if (status >= 400) status = await probe(item.url, 'GET'); // 不少网站不支持 HEAD
    } catch (error) {
      if (signal?.aborted) return;
      if (error.name === 'TimeoutError') return;
      try {
        status = await probe(item.url, 'GET');
      } catch (again) {
        if (!signal?.aborted && again.name !== 'TimeoutError') dead.push({ ...item, why: '连接不上' });
        return;
      }
    }
    if (status === 404 || status === 410) dead.push({ ...item, why: `页面不存在（${status}）` });
  };
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (queue.length && !signal?.aborted) {
      await check(queue.shift());
      onProgress?.(++done, total);
    }
  }));
  return { dead, total, offline: total >= 5 && dead.filter(d => d.why === '连接不上').length > total * 0.6 };
}

// 导出成浏览器通用的书签 HTML
export async function exportHtml() {
  const [root] = await chrome.bookmarks.getTree();
  const esc = text => String(text || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const render = (node, pad) => node.url
    ? `${pad}<DT><A HREF="${esc(node.url)}" ADD_DATE="${Math.floor((node.dateAdded || 0) / 1000)}">${esc(node.title)}</A>\n`
    : `${pad}<DT><H3>${esc(node.title)}</H3>\n${pad}<DL><p>\n${(node.children || []).filter(c => c.url !== ENTRANCE_URL).map(c => render(c, pad + '    ')).join('')}${pad}</DL><p>\n`;
  return `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n${(root.children || []).map(c => render(c, '    ')).join('')}</DL><p>\n`;
}
