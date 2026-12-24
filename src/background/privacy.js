// 不留痕迹：清除历史、收起标签页、上锁时的访问验证
//
// Chrome 里会暴露浏览过什么的地方：历史记录、地址栏联想、最近关闭的标签页、
// 书签、下载记录。前两项删掉历史就会消失；「最近关闭」要等标签页关掉后，
// 把网址补写一次再删除，Chrome 才会一并清掉。

import { readBookmarks } from '../lib/bookmarks.js';
import { shortTitle } from '../lib/folders.js';
import { purgeJournal } from '../lib/journal.js';
import { decryptJson, deviceKey, encryptJson } from '../lib/crypto.js';
import { loadRules } from '../lib/rules.js';
import { get, getSettings, remove, serial, set, sget, sset } from '../lib/store.js';
import { hostOf, isWebUrl, matchPage, matchTrace, searchQuery } from '../lib/url.js';
import { ENTRANCE_URL } from '../lib/config.js';
import { isEntrance } from './entrance.js';
import { addRules, clearVisits, isUnlocked, lockVault, put, removeRules, takeItems, vaultData, vaultExists } from './vault.js';

const OWN = chrome.runtime.getURL('');
const LOCK_PAGE = chrome.runtime.getURL('src/lock/lock.html');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const newId = () => crypto.randomUUID();

// ---------- 标签页足迹（只在内存里） ----------
// trails[tabId] = { search: 最近一次搜索的网址, seen: [{ url, time, ghost }] }

const withTrails = change => serial('trails', async () => {
  const trails = await sget('trails', {});
  const result = await change(trails);
  await sset('trails', trails);
  return result;
});
const trailOf = (trails, tabId) => (trails[tabId] ||= { search: '', seen: [] });
const remember = (tabId, url, time, ghost = false) => withTrails(trails => {
  const { seen } = trailOf(trails, tabId);
  if (!seen.some(s => s.url === url && s.ghost === ghost && Math.abs(s.time - time) < 1000)) seen.push({ url, time, ghost });
  if (seen.length > 200) seen.shift();
});

async function normalTab(tabId) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  return tab && !tab.incognito ? tab : null;
}

// ---------- 清除 ----------

const forget = url => chrome.history.deleteUrl({ url }).catch(() => {});

// 连「最近关闭的标签页」一起清掉
async function forgetClosed(url) {
  await chrome.history.addUrl({ url }).catch(() => {});
  await forget(url);
}

export const isGhost = () => get('ghost', false);

export async function setGhost(on) {
  await set('ghost', !!on);
  await updateBadge();
  chrome.runtime.sendMessage({ type: 'event.ghost', on: !!on }).catch(() => {});
  return !!on;
}

export async function updateBadge() {
  const on = await isGhost();
  await chrome.action.setBadgeText({ text: on ? '●' : '' });
  if (on) {
    await chrome.action.setBadgeBackgroundColor({ color: '#1d1d1f' });
    await chrome.action.setBadgeTextColor({ color: '#ffffff' });
  }
  await chrome.action.setTitle({ title: on ? '归页 · 不留痕迹已开启' : '归页' });
}

// 每写入一条历史就检查一次
export async function onVisited(item) {
  if (item.url.startsWith(OWN)) return forget(item.url);
  if (matchTrace(await loadRules(), item.url, item.title) || item.url === ENTRANCE_URL || await isDoorSearch(item.url)) return forget(item.url);
  // 不留痕迹模式：只删这一次访问，不影响以前的记录
  if (await isGhost()) await chrome.history.deleteRange({ startTime: item.lastVisitTime - 1, endTime: item.lastVisitTime + 1 });
}

// 加密保存一条访问记录。不留痕迹模式下什么都不存
async function keepVisit(visit) {
  if (!(await getSettings()).keepPrivateVisits || await isGhost() || !(await vaultExists())) return;
  await put([{ k: 'visit', visit }]);
}

export async function onNavigated({ tabId, frameId, url, timeStamp }) {
  if (frameId !== 0 || !isWebUrl(url)) return;
  const tab = await normalTab(tabId);
  if (!tab) return;
  if (await openDoor(tabId, url) || await guard(tabId, url)) return;

  const rules = await loadRules();
  if (matchTrace(rules, url)) await remember(tabId, url, timeStamp);
  else if (await isGhost()) await remember(tabId, url, timeStamp, true);

  if (matchPage(rules, url)) {
    if ((await getSettings()).scrubSearches) {
      const search = await withTrails(trails => {
        const trail = trailOf(trails, tabId);
        const found = trail.search;
        trail.search = '';
        return found;
      });
      if (search) await scrubSearch(search, tabId);
    }
    await keepVisit({ url, title: '', time: timeStamp, count: 1 });
  } else if (searchQuery(url)) {
    await withTrails(trails => { trailOf(trails, tabId).search = url; });
  }
}

// 从搜索结果页新开标签页时，把「来自哪次搜索」带过去
export const onNewTarget = ({ sourceTabId, tabId }) => withTrails(trails => {
  const search = trails[sourceTabId]?.search;
  if (search) trailOf(trails, tabId).search = search;
});

async function scrubSearch(url, tabId) {
  const query = searchQuery(url);
  const host = hostOf(url);
  // 同一次搜索，搜索引擎常会产生好几条带不同参数的网址
  const recent = await chrome.history.search({ text: '', startTime: Date.now() - 86400000, maxResults: 5000 });
  const same = recent.filter(item => hostOf(item.url) === host && searchQuery(item.url) === query).map(item => item.url);
  for (const target of new Set([url, ...same])) {
    await forget(target);
    await remember(tabId, target, Date.now());
  }
  // 停在搜索结果页的那个标签页，关掉时也要清干净
  for (const tab of await chrome.tabs.query({})) {
    if (!tab.incognito && tab.url && hostOf(tab.url) === host && searchQuery(tab.url) === query) await remember(tab.id, tab.url, Date.now());
  }
}

// 标题是后来才更新的，带私密关键词的标题要再查一遍
export async function onTitle(tabId, title, tab) {
  if (tab.incognito || !isWebUrl(tab.url)) return;
  const rules = await loadRules();
  if (!matchTrace(rules, tab.url, title)) return;
  await forget(tab.url);
  // 打开时还没有标题，现在补上，不重复计次
  if (matchPage(rules, tab.url)) await keepVisit({ url: tab.url, title, time: Date.now(), count: 0 });
  await remember(tabId, tab.url, Date.now());
}

export async function onTabClosed(tabId) {
  const trail = await withTrails(trails => {
    const found = trails[tabId];
    delete trails[tabId];
    return found;
  });
  if (!trail?.seen.length) return;
  await pause(400); // 等 Chrome 把它写进「最近关闭」
  await cleanSeen(trail.seen);
}

async function cleanSeen(seen) {
  for (const { url, time, ghost } of seen) {
    if (!ghost) {
      await forgetClosed(url);
    } else if (!(await chrome.history.getVisits({ url })).length) {
      await forgetClosed(url);
    } else {
      // 以前正常访问过这个网址：只清这段时间，保留旧记录
      await chrome.history.deleteRange({ startTime: time - 1500, endTime: time + 1500 });
    }
  }
}

// 清理「最近关闭」里残留的私密网址（例如上次直接关掉了浏览器）
export async function sweepRecentlyClosed() {
  const rules = await loadRules();
  if (!rules.length) return 0;
  const closed = await chrome.sessions.getRecentlyClosed();
  const urls = new Set(closed.flatMap(s => s.tab ? [s.tab] : s.window?.tabs || [])
    .filter(tab => isWebUrl(tab.url) && matchTrace(rules, tab.url, tab.title)).map(tab => tab.url));
  for (const url of urls) await forgetClosed(url);
  return urls.size;
}

export async function onDownloadDone(delta) {
  if (delta.state?.current !== 'complete' || !(await getSettings()).cleanDownloads) return;
  const [item] = await chrome.downloads.search({ id: delta.id });
  const rules = await loadRules();
  if (item && [item.url, item.finalUrl, item.referrer].some(url => url && matchTrace(rules, url))) {
    await chrome.downloads.erase({ id: delta.id }); // 只删记录，不删文件
  }
}

/*
 * 把所有已有的痕迹清干净。keep = true 时，历史先移进私密空间再删除。
 * extraUrls：没有对应规则、但也要清除的具体网址。
 */
export async function wipeTraces({ keep = true, extraUrls = [] } = {}) {
  const rules = await loadRules();
  const extra = new Set(extraUrls);
  const isPrivate = (url, title) => extra.has(url) || !!matchTrace(rules, url, title);

  const history = await chrome.history.search({ text: '', startTime: 0, maxResults: 1000000 });
  const hits = history.filter(item => isPrivate(item.url, item.title));
  const searches = await searchesLeadingTo(hits, history).catch(() => []);
  const pages = hits.filter(item => matchPage(rules, item.url));
  if (keep && pages.length && (await getSettings()).keepPrivateVisits && await vaultExists()) {
    await put(pages.map(item => ({ k: 'visit', visit: { url: item.url, title: item.title || '', time: item.lastVisitTime, count: item.visitCount } })));
  }
  for (const url of new Set([...hits.map(item => item.url), ...searches])) await forget(url);
  for (const url of extra) await forgetClosed(url);

  await purgeJournal(isPrivate);
  await serial('workspaces', async () => {
    const list = await get('workspaces', []);
    await set('workspaces', list.map(w => ({ ...w, tabs: w.tabs.filter(t => !isPrivate(t.url, t.title)) })).filter(w => w.tabs.length));
  });
  await serial('domain_rules', async () => {
    const saved = await get('domain_rules', {});
    await set('domain_rules', Object.fromEntries(Object.entries(saved).filter(([host]) => !isPrivate(`https://${host}/`))));
  });
  await sweepRecentlyClosed();
  if (chrome.downloads && (await getSettings()).cleanDownloads) {
    for (const item of await chrome.downloads.search({})) {
      if ([item.url, item.finalUrl, item.referrer].some(url => url && isPrivate(url))) await chrome.downloads.erase({ id: item.id });
    }
  }
  return hits.length + searches.length;
}

// 过去是哪些搜索把人带到了私密页面
async function searchesLeadingTo(hits, history) {
  if (!hits.length || !(await getSettings()).scrubSearches) return [];
  const pages = history.filter(item => searchQuery(item.url)).slice(0, 3000);
  const byVisit = new Map();
  for (const page of pages) {
    for (const visit of await chrome.history.getVisits({ url: page.url })) byVisit.set(visit.visitId, page.url);
  }
  const found = new Set();
  for (const hit of hits.slice(0, 3000)) {
    for (const visit of await chrome.history.getVisits({ url: hit.url })) {
      const from = byVisit.get(visit.referringVisitId);
      if (from) found.add(from);
    }
  }
  return [...found];
}

// ---------- 隐藏 ----------

async function iconOf(url) {
  try {
    const response = await fetch(`${OWN}_favicon/?pageUrl=${encodeURIComponent(url)}&size=32`);
    const blob = await response.blob();
    if (!blob.size || blob.size > 12000) return '';
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return `data:${blob.type || 'image/png'};base64,${btoa(String.fromCharCode(...bytes))}`;
  } catch {
    return '';
  }
}

export async function hideTabs(tabs) {
  if (!tabs.length) return 0;
  const icons = await Promise.all(tabs.map(tab => iconOf(tab.url)));
  // 先存好，再关闭
  await put(tabs.map((tab, i) => ({ k: 'item', item: { id: newId(), kind: 'tab', title: tab.title || tab.url, url: tab.url, icon: icons[i], addedAt: Date.now() } })));

  const all = await chrome.tabs.query({});
  const closing = new Set(tabs.map(tab => tab.id));
  for (const windowId of new Set(tabs.map(tab => tab.windowId))) {
    if (all.filter(tab => tab.windowId === windowId).every(tab => closing.has(tab.id))) await chrome.tabs.create({ windowId });
  }
  for (const tab of tabs) await remember(tab.id, tab.url, Date.now());
  await chrome.tabs.remove([...closing]).catch(() => {});
  await wipeUrls(tabs.map(tab => tab.url));
  return tabs.length;
}

async function wipeUrls(urls) {
  for (const url of urls) await forget(url);
  const gone = new Set(urls);
  await purgeJournal(url => gone.has(url));
}

export async function privateTabs() {
  const rules = await loadRules();
  if (!rules.length) return [];
  return (await chrome.tabs.query({})).filter(tab => !tab.incognito && matchPage(rules, tab.url || tab.pendingUrl));
}

export async function lock({ hide = true } = {}) {
  if (!(await vaultExists())) return 0;
  const count = hide ? await hideTabs(await privateTabs()) : 0;
  await lockVault();
  return count;
}
// 自动上锁：没解锁也没有私密标签页时不用做任何事
export async function autoLock({ idle = false } = {}) {
  const settings = await getSettings();
  // 正在放视频或音乐时不算闲置，等声音停了再说
  if (idle && (await privateTabs()).some(tab => tab.audible)) return;
  if (await isUnlocked() || settings.hideTabsOnLock) await lock({ hide: settings.hideTabsOnLock });
}

/*
 * 把书签（或整个文件夹）移进私密空间，并清掉相关痕迹。
 * rules：同时设为私密的网站或页面
 */
export async function hideBookmarks(ids, rules = []) {
  const nodes = [];
  for (const id of ids) nodes.push(...await chrome.bookmarks.getSubTree(id).catch(() => []));
  const { byId } = await readBookmarks();
  const found = new Map();
  const walk = node => {
    if (node.url) found.set(node.id, node);
    else (node.children || []).forEach(walk);
  };
  nodes.forEach(walk);
  const items = await Promise.all([...found.values()].map(async node => ({
    id: newId(), kind: 'bookmark', title: node.title || node.url, url: node.url, icon: await iconOf(node.url),
    folder: byId.get(node.parentId)?.path || [], parentId: node.parentId, index: node.index, addedAt: Date.now()
  })));
  await put(items.map(item => ({ k: 'item', item })));
  for (const node of nodes) await chrome.bookmarks.removeTree(node.id).catch(() => {}); // 同时选了文件夹和里面的书签时，后者已经没了
  if (rules.length) await addRules(rules);
  await wipeTraces({ extraUrls: items.map(item => item.url).filter(isWebUrl) });
  return items.length;
}

// 设为私密网站：连同已有的书签、历史、打开的标签页一起收起来
export async function makePrivate(rules, { bookmarks = true, tabs = true } = {}) {
  const added = await addRules(rules);
  if (!added.length) throw new Error('请填写有效的网址或关键词');
  const pages = added.filter(rule => rule.type !== 'word');
  let hidden = 0;
  if (bookmarks && pages.length) {
    const { items } = await readBookmarks();
    const ids = items.filter(item => matchPage(pages, item.url)).map(item => item.id);
    if (ids.length) hidden = await hideBookmarks(ids);
  }
  let closed = 0;
  if (tabs && pages.length) {
    closed = await hideTabs((await chrome.tabs.query({})).filter(tab => !tab.incognito && matchPage(pages, tab.url)));
  }
  const wiped = await wipeTraces();
  return { hidden, closed, wiped };
}

/*
 * 书签放回原来的文件夹；文件夹不在了就按原路径重建。
 * 先写回书签栏，成功一条才从私密空间移除一条，中途出错也不会丢。
 * 网站如果没有别的书签还藏着，就不再算私密网站。
 */
export async function restoreBookmarks(ids) {
  const wanted = new Set(ids);
  const { items, rules } = await vaultData();
  const chosen = items.filter(item => item.kind === 'bookmark' && wanted.has(item.id));
  const { folders, byId, barId } = await readBookmarks();
  // 文件夹可能在「美化书签栏」时改过名，比较时忽略图标和后缀
  const keyOf = path => path.map(shortTitle).join('\n');
  const known = new Map(folders.map(f => [keyOf(f.path), f.id]));
  const ensure = async path => {
    const key = keyOf(path);
    if (known.has(key)) return known.get(key);
    if (path.length <= 1) return barId;
    const parentId = await ensure(path.slice(0, -1));
    const folder = await chrome.bookmarks.create({ parentId, title: path[path.length - 1] });
    known.set(key, folder.id);
    return folder.id;
  };
  const done = [];
  for (const item of [...chosen].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))) {
    try {
      const parentId = byId.has(item.parentId) ? item.parentId : item.folder?.length ? await ensure(item.folder) : barId;
      const size = (await chrome.bookmarks.getChildren(parentId)).length;
      await chrome.bookmarks.create({ parentId, title: item.title, url: item.url, index: Math.min(item.index ?? size, size) });
      done.push(item);
    } catch (error) {
      console.warn('有一个书签没能放回，仍留在私密空间', error);
    }
  }
  await takeItems(done.map(item => item.id));

  const back = new Set(done.map(item => item.id));
  const still = items.filter(item => !back.has(item.id));
  const free = rules.filter(rule => done.some(item => matchPage([rule], item.url)) && !still.some(item => matchPage([rule], item.url)));
  await releaseRules(free);
  return { restored: done.length, failed: chosen.length - done.length };
}

// 取消私密，并把访问记录还给浏览器历史，这样地址栏又能联想出来（时间会变成现在）
async function releaseRules(rules) {
  if (!rules.length) return;
  await removeRules(rules);
  const { visits, rules: left } = await vaultData();
  const back = visits.filter(v => matchPage(rules, v.url) && !matchTrace(left, v.url, v.title)).slice(0, 1000);
  for (const visit of back) await chrome.history.addUrl({ url: visit.url }).catch(() => {});
  if (back.length) await clearVisits(back.map(v => v.url));
}

// 不再设为私密：连同藏起来的书签一起放回
export async function release(rules) {
  const { items } = await vaultData();
  const ids = items.filter(item => item.kind === 'bookmark' && matchPage(rules, item.url)).map(item => item.id);
  const result = await restoreBookmarks(ids);
  await releaseRules(rules);
  return result;
}

/*
 * 打开私密网站。默认就在普通窗口里，登录状态都在；访问记录由 onVisited 从历史里拿走，
 * 只加密存进私密空间。here：在哪个标签页里打开（像点普通书签一样）
 */
export async function openPrivate(urls, here) {
  if (!urls.length) return;
  const { openPrivateIn } = await getSettings();
  if (openPrivateIn === 'incognito') {
    if (await chrome.extension.isAllowedIncognitoAccess()) {
      const open = (await chrome.windows.getAll({ windowTypes: ['normal'] })).find(w => w.incognito);
      if (open) {
        for (const url of urls) await chrome.tabs.create({ windowId: open.id, url });
        return chrome.windows.update(open.id, { focused: true });
      }
    }
    return chrome.windows.create({ incognito: true, url: urls, focused: true });
  }
  if (here && urls.length === 1) return chrome.tabs.update(here, { url: urls[0] });
  for (const url of urls) await chrome.tabs.create({ url });
}

// 导入时遇到的私密书签直接收进来。只进不出，上锁时也可以用
export async function importPrivate(items, rules) {
  const web = items.filter(item => isWebUrl(item.url));
  await put(web.map(item => ({ k: 'item', item: { id: newId(), kind: 'bookmark', title: item.title, url: item.url, icon: '', folder: [], addedAt: Date.now() } })));
  if (rules.length) await addRules(rules);
  if (web.length) await wipeTraces({ extraUrls: web.map(item => item.url) });
  return web.length;
}

// 在门后直接添加一个网站：收藏进私密空间，并设为私密
export async function addPrivate({ title, url }, rule) {
  if (!isWebUrl(url)) throw new Error('请填写完整的网址');
  await put([{ k: 'item', item: { id: newId(), kind: 'bookmark', title: title || hostOf(url), url, icon: await iconOf(url), folder: [], addedAt: Date.now() } }]);
  await addRules([rule]);
  await wipeTraces({ extraUrls: [url] });
}

export async function restoreTabs(ids) {
  const wanted = new Set(ids);
  const items = (await vaultData()).items.filter(item => item.kind === 'tab' && wanted.has(item.id));
  const done = [];
  for (const item of items) {
    try {
      await chrome.tabs.create({ url: item.url, active: false });
      done.push(item.id);
    } catch { /* 打不开的留在私密空间 */ }
  }
  await takeItems(done);
  return done.length;
}

// ---------- 暗门 ----------
// 在地址栏输入暗号并回车，浏览器会去搜索它；看到搜索词就是暗号，便改为打开暗门

const DOOR_PAGE = chrome.runtime.getURL('src/clock/clock.html');

export async function getDoor() {
  const box = await get('door', null);
  if (!box) return '';
  return decryptJson(await deviceKey(), box).catch(() => '');
}

export async function setDoor(word) {
  const code = String(word || '').trim().toLowerCase();
  if (!code) return remove('door');
  if ([...code].length < 3) throw new Error('暗号至少 3 个字符');
  if (/^[^\s]+\.[a-z]{2,}$/.test(code)) throw new Error('暗号不能像网址，否则浏览器会直接打开它');
  return set('door', await encryptJson(await deviceKey(), code));
}

const isDoorSearch = async url => {
  const query = searchQuery(url).toLowerCase();
  return !!query && query === await getDoor();
};

export async function openDoor(tabId, url) {
  const entrance = isEntrance(url);
  if (!isWebUrl(url) || !(entrance || await isDoorSearch(url)) || !(await vaultExists()) || !(await normalTab(tabId))) return false;
  await chrome.tabs.update(tabId, { url: DOOR_PAGE }).catch(() => {});
  if (!entrance) await scrubSearch(url, tabId);
  else { await forget(url); await remember(tabId, url, Date.now()); }
  return true;
}

// ---------- 上锁时访问私密网站 ----------

export async function guard(tabId, url) {
  if (!isWebUrl(url) || !matchPage(await loadRules(), url)) return false;
  if (!(await vaultExists()) || await isUnlocked() || !(await getSettings()).guardPrivate) return false;
  if (!(await normalTab(tabId))) return false;
  await serial('guarded', async () => sset('guarded', { ...(await sget('guarded', {})), [tabId]: url }));
  await chrome.tabs.update(tabId, { url: LOCK_PAGE }).catch(() => {});
  await forget(url);
  await remember(tabId, url, Date.now());
  return true;
}

export async function continueGuarded(tabId) {
  const url = (await sget('guarded', {}))[tabId];
  if (!url) return false;
  await serial('guarded', async () => {
    const guarded = await sget('guarded', {});
    delete guarded[tabId];
    await sset('guarded', guarded);
  });
  await chrome.tabs.update(tabId, { url });
  return true;
}
