// 隐形入口：书签栏最后一个「看不见」的书签，鼠标移上去才显出底色，点开就是暗门。
//
// 指向插件自身页面的书签，Chrome 总会显示插件图标，藏不住。所以让它指向一个普通网址，
// 先在后台打开一次，把那一页的图标换成全透明的，Chrome 会记住；以后点击时由插件拦下来开门。

import { ENTRANCE_URL } from '../lib/config.js';
import { readBookmarks } from '../lib/bookmarks.js';
import { serial } from '../lib/store.js';
import { vaultExists } from './vault.js';

// 全角空格不会显示任何内容，只让按钮宽一点，鼠标容易碰到
const TITLE = '\u3000'.repeat(8);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let seeding = false;

export const isEntrance = url => !seeding && url === ENTRANCE_URL;
const find = async () => (await chrome.bookmarks.search({ url: ENTRANCE_URL }))[0];
export const hasEntrance = async () => !!(await find());

export async function removeEntrance() {
  for (const node of await chrome.bookmarks.search({ url: ENTRANCE_URL })) await chrome.bookmarks.remove(node.id);
}

export async function installEntrance() {
  if (!(await vaultExists())) throw new Error('请先设置私密空间');
  if (await find()) return;
  const { barId } = await readBookmarks();
  await chrome.bookmarks.create({ parentId: barId, title: TITLE, url: ENTRANCE_URL });
  try {
    if (!(await isBlank())) await seedIcon();
    if (!(await isBlank())) throw new Error();
  } catch {
    // 图标没换成功就会露馅，宁可不装
    await removeEntrance();
    throw new Error('没能装上，需要联网一次才能准备好透明图标，请检查网络后再试');
  }
}

async function seedIcon() {
  seeding = true;
  let tab;
  try {
    const response = await fetch(chrome.runtime.getURL('icons/blank.png'));
    const icon = `data:image/png;base64,${btoa(String.fromCharCode(...new Uint8Array(await response.arrayBuffer())))}`;
    tab = await chrome.tabs.create({ url: ENTRANCE_URL, active: false });
    for (let i = 0; i < 60 && (await chrome.tabs.get(tab.id)).status !== 'complete'; i++) await pause(200);
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, args: [icon], func: href => {
      document.querySelectorAll('link[rel~="icon"]').forEach(node => node.remove());
      document.head.append(Object.assign(document.createElement('link'), { rel: 'icon', href }));
    } });
    for (let i = 0; i < 15 && !(await isBlank()); i++) await pause(200);
  } finally {
    if (tab) await chrome.tabs.remove(tab.id).catch(() => {});
    seeding = false;
    // 清掉这次后台访问的历史和「最近关闭」
    await pause(400);
    await chrome.history.addUrl({ url: ENTRANCE_URL }).catch(() => {});
    await chrome.history.deleteUrl({ url: ENTRANCE_URL }).catch(() => {});
  }
}

// Chrome 现在给这个网址显示的图标是不是全透明
async function isBlank() {
  const response = await fetch(chrome.runtime.getURL(`_favicon/?pageUrl=${encodeURIComponent(ENTRANCE_URL)}&size=16`));
  const image = await createImageBitmap(await response.blob());
  const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, image.width, image.height).data.every((value, i) => i % 4 !== 3 || value === 0);
}

// 书签栏有变化时，让入口始终排在最后的空白处。用户自己拖进文件夹的不去动
export const keepLast = () => serial('entrance', async () => {
  const node = await find();
  if (!node) return;
  const { barId } = await readBookmarks();
  if (node.parentId !== barId) return;
  const siblings = await chrome.bookmarks.getChildren(barId);
  if (siblings[siblings.length - 1].id !== node.id) await chrome.bookmarks.move(node.id, { parentId: barId });
});
