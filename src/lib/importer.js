// 从其他浏览器导入书签：读文件、去掉已有的、写入书签栏

import { ENTRANCE_URL } from './config.js';
import { readBookmarks } from './bookmarks.js';
import { shortTitle } from './folders.js';
import { record } from './journal.js';
import { dedupeKey } from './url.js';

export const IMPORT_APP = 'guiye-import';
const keyOf = path => path.map(shortTitle).join('\n');

// 浏览器导出的书签 HTML：<DT><H3> 是文件夹，<DT><A> 是书签
function parseHtml(text) {
  const doc = new DOMParser().parseFromString(text, 'text/html');
  return [...doc.querySelectorAll('a[href]')].map(link => {
    const path = [];
    for (let list = link.closest('dl'); list; list = list.parentElement?.closest('dl')) {
      const title = list.parentElement?.querySelector(':scope > h3') || list.previousElementSibling?.closest('h3');
      if (title) path.unshift(title.textContent.trim());
    }
    return { title: link.textContent.trim(), url: link.getAttribute('href'), path };
  });
}

/*
 * 返回 [{ title, url, folder?, path?, private? }]
 * folder：已经分好类的目标文件夹，「/」表示下一级；path：在原浏览器里的位置
 */
export function parseImport(text) {
  let list;
  if (/^\s*\{/.test(text)) {
    let data;
    try { data = JSON.parse(text); } catch { throw new Error('这个文件已损坏，读不出来'); }
    if (data.app !== IMPORT_APP || !Array.isArray(data.items)) throw new Error('这不是可以导入的书签文件');
    list = data.items;
  } else {
    if (!/<a\s/i.test(text)) throw new Error('这个文件里没有书签');
    list = parseHtml(text);
  }
  return list.filter(item => URL.canParse(item?.url) && !/^(javascript|data|chrome|about):/i.test(item.url) && item.url !== ENTRANCE_URL)
    .map(item => ({ title: String(item.title || item.url).slice(0, 500), url: item.url, folder: item.folder ? String(item.folder) : '', path: item.path || [], private: !!item.private }));
}

// 去掉书签栏里已经有的，以及文件里自己重复的
export function onlyNew(list, existing) {
  const seen = new Set(existing.map(item => dedupeKey(item.url)));
  return list.filter(item => {
    const key = dedupeKey(item.url);
    return !seen.has(key) && seen.add(key);
  });
}

// entries: [{ title, url, folder }]，文件夹不存在就新建。整次导入合成一条可撤销的记录
export async function importBookmarks(entries, label) {
  const { folders, barId, byId } = await readBookmarks();
  const root = byId.get(barId).path;
  const known = new Map(folders.map(f => [keyOf(f.path), f.id]));
  const ops = [];
  const ensure = async path => {
    if (path.length <= root.length) return barId;
    const key = keyOf(path);
    if (known.has(key)) return known.get(key);
    const parentId = await ensure(path.slice(0, -1));
    const folder = await chrome.bookmarks.create({ parentId, title: path[path.length - 1] });
    ops.push({ t: 'mkdir', id: folder.id });
    known.set(key, folder.id);
    return folder.id;
  };
  let failed = 0;
  try {
    for (const entry of entries) {
      try {
        const parentId = await ensure([...root, ...entry.folder.split('/').map(name => name.trim()).filter(Boolean)]);
        const node = await chrome.bookmarks.create({ parentId, title: entry.title, url: entry.url });
        ops.push({ t: 'mkdir', id: node.id });
      } catch (error) {
        failed++;
        console.warn('有一个书签没能导入', error);
      }
    }
  } finally {
    await record(label, ops);
  }
  return { added: entries.length - failed, failed };
}
