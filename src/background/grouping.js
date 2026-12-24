// 当前页面：归类、智能收藏、自动归类

import { tagChromeColor, tagHex } from '../lib/config.js';
import { readBookmarks } from '../lib/bookmarks.js';
import { record } from '../lib/journal.js';
import { classifyPage, getSiteRule, pickFolder, saveSiteRules } from '../lib/organize.js';
import { loadRules } from '../lib/rules.js';
import { getAIConfig, getSettings, getTags, serial, sget, sset } from '../lib/store.js';
import { hostOf, isRestrictedUrl, isWebUrl, matchTrace } from '../lib/url.js';

const AUTO_SCRIPT = 'auto-classify';

const isPrivate = async tab => !!matchTrace(await loadRules(), tab.url, tab.title);

// 注入到页面里执行：优先取正文区域
function readPage(maxLength) {
  const main = document.querySelector('main, article, [role="main"], #content, .content');
  const source = main && main.innerText.trim().length > 200 ? main : document.body;
  const meta = document.querySelector('meta[name="description"], meta[property="og:description"]');
  return {
    title: document.title || '',
    description: (meta?.content || '').slice(0, 300),
    text: (source?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, maxLength)
  };
}

async function pageOf(tab) {
  const [found] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readPage, args: [3000] }).catch(() => []);
  return { title: tab.title, description: '', text: '', ...found?.result, url: tab.url }; // 读不到正文时用标题和网址也能判断
}

export async function classifyTab(tabId, { force = false } = {}) {
  const tab = await chrome.tabs.get(tabId);
  if (isRestrictedUrl(tab.url)) throw new Error('浏览器内置页面和扩展商店无法归类');
  if (await isPrivate(tab)) throw new Error('这是私密页面，不会发给 AI');
  const result = await classifyPage(await pageOf(tab), { force });
  await joinGroup(tab, result.category);
  if (result.source === 'ai' && result.confidence !== 'low') await saveSiteRules([[hostOf(tab.url), result.category]]);
  return result;
}

export async function setCategory(tabId, category) {
  const tab = await chrome.tabs.get(tabId);
  await joinGroup(tab, category);
  if (!(await isPrivate(tab))) await saveSiteRules([[hostOf(tab.url), category]]);
}

export const joinGroup = (tab, title) => serial('group', async () => {
  const win = await chrome.windows.get(tab.windowId).catch(() => null);
  if (win?.type !== 'normal' || tab.pinned) return;
  const [existing] = (await chrome.tabGroups.query({ windowId: tab.windowId })).filter(g => g.title === title);
  if (existing && tab.groupId === existing.id) return;
  const groupId = await chrome.tabs.group(existing
    ? { tabIds: [tab.id], groupId: existing.id }
    : { tabIds: [tab.id], createProperties: { windowId: tab.windowId } });
  if (!existing) await chrome.tabGroups.update(groupId, { title, color: tagChromeColor(title), collapsed: false });
});

export async function smartBookmark(tabId) {
  const tab = await chrome.tabs.get(tabId);
  if (!isWebUrl(tab.url)) throw new Error('这个页面不能收藏');
  if (await isPrivate(tab)) throw new Error('这是私密页面，请用「收进私密空间」');
  const tree = await readBookmarks();
  const existing = tree.items.find(item => item.url === tab.url);
  if (existing) return { existed: true, id: existing.id, folder: existing.path[existing.path.length - 1] };
  const { folderId, reason } = await pickFolder({ url: tab.url, title: tab.title }, tree);
  const node = await chrome.bookmarks.create({ parentId: folderId, title: tab.title || tab.url, url: tab.url });
  await record(`收藏「${node.title}」`, [{ t: 'mkdir', id: node.id }]);
  return { existed: false, id: node.id, folder: tree.byId.get(folderId)?.title || '书签栏', reason };
}

// ---------- 自动归类 ----------

// 只有开启「停留后提示」时才往网页里注入脚本，关闭时对网页零影响
export async function syncAutoScript() {
  const { autoClassify } = await getSettings();
  const registered = await chrome.scripting.getRegisteredContentScripts({ ids: [AUTO_SCRIPT] });
  if (autoClassify && !registered.length) {
    await chrome.scripting.registerContentScripts([{
      id: AUTO_SCRIPT, js: ['src/content/auto.js'], matches: ['http://*/*', 'https://*/*'], runAt: 'document_idle'
    }]);
  } else if (!autoClassify && registered.length) {
    await chrome.scripting.unregisterContentScripts({ ids: [AUTO_SCRIPT] });
  }
}

export async function autoConfig(tab) {
  const { autoClassify, autoDelay } = await getSettings();
  return { on: autoClassify && !tab?.incognito, delay: autoDelay };
}

const tell = (tabId, message) => chrome.tabs.sendMessage(tabId, message).catch(() => {});
const remember = (key, patch) => serial(key, async () => sset(key, { ...(await sget(key, {})), ...patch }));

export async function suggestFor(tab) {
  if (!tab?.id || tab.incognito || isRestrictedUrl(tab.url) || !(await getSettings()).autoClassify || await isPrivate(tab)) return;
  if (tab.pinned || tab.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE) return;
  const host = hostOf(tab.url);

  const saved = await getSiteRule(tab.url);
  if (saved) {
    await joinGroup(tab, saved);
    return tell(tab.id, { type: 'auto.notice', category: saved, color: tagHex(saved), text: '已自动归入' });
  }
  if ((await sget('dismissed', {}))[host]) return;
  let result = (await sget('suggested', {}))[host]; // 同一网站这次开机内不重复问 AI
  if (!result) {
    if (!(await getAIConfig()).apiKey) return;
    result = await classifyPage(await pageOf(tab));
    await remember('suggested', { [host]: result });
  }
  return tell(tab.id, { type: 'auto.suggest', category: result.category, color: tagHex(result.category), reason: result.reason });
}

export async function acceptSuggestion(tab, category) {
  if (!(await getTags()).includes(category)) return;
  await joinGroup(tab, category);
  await saveSiteRules([[hostOf(tab.url), category]]);
}
export const dismissSuggestion = tab => remember('dismissed', { [hostOf(tab.url)]: true });

// 打开已知网站时直接归入标签组
export async function groupIfKnown(tab) {
  if (tab.incognito || tab.pinned || !isWebUrl(tab.url) || tab.groupId !== chrome.tabGroups.TAB_GROUP_ID_NONE) return;
  if (!(await getSettings()).autoGroupKnown || await isPrivate(tab)) return;
  const saved = await getSiteRule(tab.url);
  if (saved) await joinGroup(tab, saved);
}
