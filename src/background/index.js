// 后台入口：消息路由和浏览器事件

import { closeDuplicateTabs, groupTabs, readTabs } from '../lib/tabs.js';
import { planTabs } from '../lib/organize.js';
import { undo } from '../lib/journal.js';
import { get, getSettings, remove, saveSettings, serial, set } from '../lib/store.js';
import { hostOf, isWebUrl, urlRuleValue } from '../lib/url.js';
import { isBigSite } from '../lib/sites.js';
import { ENTRANCE_URL } from '../lib/config.js';
import * as entrance from './entrance.js';
import * as grouping from './grouping.js';
import * as privacy from './privacy.js';
import * as vault from './vault.js';

const openManager = (hash = '') => openPage(`src/manager/manager.html${hash}`);
async function openPage(path) {
  const base = chrome.runtime.getURL('src/manager/manager.html');
  const [open] = (await chrome.tabs.query({})).filter(tab => tab.url?.startsWith(base) && !tab.incognito);
  const url = chrome.runtime.getURL(path);
  if (!open) return chrome.tabs.create({ url });
  await chrome.tabs.update(open.id, { active: true, ...(path.includes('#') && { url }) });
  await chrome.windows.update(open.windowId, { focused: true });
}

async function organizeTabs({ windowId, mode }) {
  const tabs = (await readTabs()).filter(tab => !windowId || tab.windowId === windowId);
  const { groups, usedAI } = await planTabs(tabs, { mode });
  const count = groups.length ? await groupTabs(groups, usedAI ? 'AI 整理标签页' : '整理标签页') : 0;
  return { count, groups: groups.length, usedAI };
}

// 老板键：收起私密标签页并上锁
async function boss() {
  if (!(await vault.vaultExists())) {
    await openManager('#/private');
    return { setup: true };
  }
  return { closed: await privacy.lock({ hide: true }) };
}

// 大型通用网站只隐藏这一页，其他网站隐藏整个网站
const ruleFor = url => (isBigSite(url) ? { type: 'url', value: urlRuleValue(url) } : { type: 'host', value: hostOf(url) });

const HANDLERS = {
  'tab.classify': ({ tabId, force }) => grouping.classifyTab(tabId, { force }),
  'tab.setCategory': ({ tabId, category }) => grouping.setCategory(tabId, category),
  'tab.bookmark': ({ tabId }) => grouping.smartBookmark(tabId),
  'tab.hide': async ({ tabId }) => privacy.hideTabs([await chrome.tabs.get(tabId)]),
  'tabs.organize': organizeTabs,
  'tabs.dedupe': () => closeDuplicateTabs(),
  'undo': ({ id }) => undo(id),
  'manager.open': ({ hash }) => openManager(hash),
  'settings.save': async ({ patch }) => {
    const settings = await saveSettings(patch);
    if ('idleLockMin' in patch) syncIdle(settings);
    if ('stealth' in patch) await syncMenus();
    if ('autoClassify' in patch) await grouping.syncAutoScript();
    return settings;
  },

  'ghost.get': () => privacy.isGhost(),
  'ghost.set': ({ on }) => privacy.setGhost(on),
  'boss': boss,

  'vault.status': () => vault.vaultStatus(),
  'vault.setup': ({ password }) => vault.setupVault(password),
  'vault.unlock': ({ secret }) => vault.unlockVault(secret),
  'vault.lock': async () => privacy.lock({ hide: (await getSettings()).hideTabsOnLock }),
  'vault.data': () => vault.vaultData(),
  'vault.setPassword': ({ secret, next }) => vault.setPassword(secret, next),
  'vault.renewRecovery': ({ secret }) => vault.renewRecovery(secret),
  'vault.destroy': async () => { await entrance.removeEntrance(); await vault.destroyVault(); },
  'vault.export': () => vault.exportVault(),
  'vault.makePrivate': ({ rules, bookmarks, tabs }) => privacy.makePrivate(rules, { bookmarks, tabs }),
  'vault.release': ({ rules }) => privacy.release(rules),
  'door.get': async () => { if (!(await vault.isUnlocked())) throw new Error('私密空间已上锁'); return privacy.getDoor(); },
  'door.set': async ({ word }) => { if (!(await vault.isUnlocked())) throw new Error('私密空间已上锁'); return privacy.setDoor(word); },
  'vault.hideBookmarks': ({ ids, rules }) => privacy.hideBookmarks(ids, rules),
  'vault.restoreBookmarks': ({ ids }) => privacy.restoreBookmarks(ids),
  'vault.restoreTabs': ({ ids }) => privacy.restoreTabs(ids),
  'vault.editItem': ({ id, patch }) => vault.editItem(id, patch),
  'vault.deleteItems': async ({ ids }) => (await vault.takeItems(ids)).length,
  'vault.open': ({ urls, here }, sender) => privacy.openPrivate(urls, here && sender.tab?.id),
  'vault.add': async ({ title, url }) => {
    if (!(await vault.isUnlocked())) throw new Error('私密空间已上锁');
    return privacy.addPrivate({ title, url }, ruleFor(url));
  },
  'vault.import': ({ backup }) => vault.importVault(backup),
  // 只为还没有对应规则的网址补规则，避免把「只隐藏一页」扩大成整个网站
  'vault.addMany': async ({ items }) => privacy.importPrivate(items, items.filter(item => !item.known).map(item => ruleFor(item.url))),
  'entrance.get': () => entrance.hasEntrance(),
  'entrance.set': ({ on }) => (on ? entrance.installEntrance() : entrance.removeEntrance()),
  'vault.clearVisits': ({ urls }) => vault.clearVisits(urls),
  'vault.wipe': () => privacy.wipeTraces(),
  'guard.continue': (_, sender) => privacy.continueGuarded(sender.tab.id)
};

// 网页里的脚本只能用这几个，碰不到私密空间
const CONTENT_HANDLERS = {
  'auto.config': (_, sender) => grouping.autoConfig(sender.tab),
  'auto.ready': (_, sender) => grouping.suggestFor(sender.tab),
  'auto.accept': ({ category }, sender) => grouping.acceptSuggestion(sender.tab, category),
  'auto.dismiss': (_, sender) => grouping.dismissSuggestion(sender.tab)
};

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const trusted = sender.id === chrome.runtime.id && sender.url?.startsWith(chrome.runtime.getURL(''));
  const handler = (trusted && HANDLERS[message?.type]) || CONTENT_HANDLERS[message?.type];
  if (!handler) return false;
  Promise.resolve()
    .then(() => handler(message, sender))
    .then(result => reply({ ok: true, result }), error => reply({ ok: false, error: error?.message || String(error) }));
  return true;
});

// ---------- 浏览器事件 ----------

const safely = task => (...args) => { Promise.resolve(task(...args)).catch(error => console.warn(error)); };

chrome.history.onVisited.addListener(safely(privacy.onVisited));
chrome.webNavigation.onBeforeNavigate.addListener(safely(async ({ tabId, frameId, url, documentLifecycle }) => {
  // 输入网址时 Chrome 会在后台预先加载页面，那时用户还没有按回车
  if (frameId !== 0 || documentLifecycle === 'prerender') return;
  if (!(await privacy.openDoor(tabId, url))) await privacy.guard(tabId, url);
}));
chrome.webNavigation.onCommitted.addListener(safely(details => details.documentLifecycle !== 'prerender' && privacy.onNavigated(details)));
chrome.webNavigation.onHistoryStateUpdated.addListener(safely(privacy.onNavigated));
chrome.webNavigation.onCreatedNavigationTarget.addListener(safely(privacy.onNewTarget));
chrome.tabs.onRemoved.addListener(safely(privacy.onTabClosed));
chrome.sessions.onChanged.addListener(safely(privacy.sweepRecentlyClosed));
chrome.tabs.onUpdated.addListener(safely(async (tabId, change, tab) => {
  if (change.title) await privacy.onTitle(tabId, change.title, tab);
  // 预先加载好的页面直接亮出来时，不会再有导航事件
  if (change.url && !tab.incognito && !(await privacy.openDoor(tabId, change.url))) await privacy.guard(tabId, change.url);
  if (change.url) chrome.tabs.sendMessage(tabId, { type: 'auto.restart' }).catch(() => {});
  // 声音停了：如果电脑早就闲置了，补一次自动上锁
  if (change.audible === false) {
    const { idleLockMin } = await getSettings();
    if (idleLockMin && await chrome.idle.queryState(idleLockMin * 60) === 'idle') await privacy.autoLock({ idle: true });
  }
  if (change.status === 'complete') await grouping.groupIfKnown(tab);
}));
let tidyTimer;
const tidyEntrance = () => { clearTimeout(tidyTimer); tidyTimer = setTimeout(safely(entrance.keepLast), 400); };
chrome.bookmarks.onCreated.addListener((_, node) => node.url !== ENTRANCE_URL && tidyEntrance());
chrome.bookmarks.onMoved.addListener(tidyEntrance);

function watchDownloads() {
  chrome.downloads?.onChanged.addListener(safely(privacy.onDownloadDone));
}
watchDownloads();
chrome.permissions.onAdded.addListener(({ permissions }) => { if (permissions?.includes('downloads')) watchDownloads(); });

// 闲置或锁屏时自动上锁
function syncIdle({ idleLockMin }) {
  chrome.idle.setDetectionInterval(Math.max(15, (idleLockMin || 60) * 60));
}
chrome.idle.onStateChanged.addListener(safely(async state => {
  const settings = await getSettings();
  if (state === 'idle' && settings.idleLockMin) await privacy.autoLock({ idle: true });
  if (state === 'locked' && settings.lockOnScreenLock) await privacy.autoLock();
}));

chrome.commands.onCommand.addListener(safely(async command => {
  if (command === 'boss-key') await boss();
  if (command === 'toggle-ghost') await privacy.setGhost(!(await privacy.isGhost()));
  if (command === 'open-manager') await openManager();
  if (command === 'open-door') await chrome.tabs.create({ url: chrome.runtime.getURL('src/clock/clock.html') });
}));

async function syncMenus() {
  const { stealth } = await getSettings();
  await chrome.contextMenus.removeAll();
  const add = (id, title, contexts) => chrome.contextMenus.create({ id, title, contexts });
  add('classify', '归类到标签组', ['page']);
  add('bookmark', '智能收藏到书签', ['page']);
  if (!stealth) add('private', '设为私密页面', ['page']);
}
chrome.contextMenus.onClicked.addListener(safely(async (info, tab) => {
  if (info.menuItemId === 'classify') await grouping.classifyTab(tab.id);
  if (info.menuItemId === 'bookmark') await grouping.smartBookmark(tab.id);
  if (info.menuItemId === 'private' && isWebUrl(tab.url)) {
    if (!(await vault.vaultExists())) return openManager('#/private');
    await privacy.makePrivate([ruleFor(tab.url)]);
  }
}));

// ---------- 启动 ----------

// 不让网页里的脚本读到密钥和设置
chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {});
privacy.updateBadge().catch(() => {});
getSettings().then(syncIdle).catch(() => {});

chrome.runtime.onStartup.addListener(safely(privacy.sweepRecentlyClosed));

// 每次后台启动都核对版本号，不只依赖 onInstalled：直接替换文件升级时它不一定触发
const setup = ({ force = false } = {}) => serial('setup', async () => {
  const version = chrome.runtime.getManifest().version;
  const stored = await chrome.storage.local.get(null);
  if (stored.app_version === version && !force) return;
  await syncMenus();
  await grouping.syncAutoScript();
  if (stored.app_version === version) return;
  await migrate();
  await set('app_version', version);
  if (!Object.keys(stored).length) await openManager('#/home'); // 全新安装
});
chrome.runtime.onInstalled.addListener(safely(() => setup({ force: true })));
safely(setup)();

// 1.x → 2.0：密钥、分类、归类记录原样保留；不再保存浏览过的页面标题
async function migrate() {
  await remove('classifications');
  const rules = await get('domain_rules', null);
  if (rules) {
    const clean = {};
    for (const [host, data] of Object.entries(rules)) {
      clean[host.replace(/^www\./, '')] = typeof data === 'string' ? { category: data, timestamp: new Date().toISOString() } : data;
    }
    await set('domain_rules', clean);
  }
}
