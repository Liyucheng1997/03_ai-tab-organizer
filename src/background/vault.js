// 私密空间：加密存取、上锁解锁。所有写入都排队执行，只在后台进行

import {
  cleanRecoveryCode, decryptJson, encryptJson, importDek, newInboxKeys, newRecoveryCode,
  openSealed, randomB64, sealFor, unwrapDek, wrapDek
} from '../lib/crypto.js';
import { loadRules, mergeRules, saveRules } from '../lib/rules.js';
import { get, remove, serial, set, sget, sremove, sset } from '../lib/store.js';
import { dedupeKey, normalizeRule, ruleKey } from '../lib/url.js';

const MAX_VISITS = 3000;
const queue = task => serial('vault', task);

export const vaultExists = async () => !!(await get('vault_meta', null));
export const isUnlocked = async () => !!(await sget('dek', null));

function notify() {
  chrome.runtime.sendMessage({ type: 'event.vault' }).catch(() => {}); // 没有打开的界面时会报错，忽略
}

export async function vaultStatus() {
  const [exists, unlocked, tries] = await Promise.all([vaultExists(), isUnlocked(), get('vault_tries', {})]);
  return { exists, unlocked: exists && unlocked, waitUntil: tries.until || 0 };
}

// ---------- 读写 ----------

async function readData() {
  const dek = await sget('dek', null);
  if (!dek) throw new Error('私密空间已上锁');
  return decryptJson(await importDek(dek), await get('vault_data', null));
}
const writeData = async data => set('vault_data', await encryptJson(await importDek(await sget('dek')), data));

function applyEntries(data, entries) {
  for (const entry of entries) {
    if (entry.k === 'item') {
      // 同一个网址只收藏一份
      const key = dedupeKey(entry.item.url);
      if (entry.item.kind !== 'bookmark' || !data.items.some(i => i.kind === 'bookmark' && dedupeKey(i.url) === key)) data.items.unshift(entry.item);
    }
    if (entry.k === 'rule') data.rules = mergeRules(data.rules, [entry.rule]);
    if (entry.k === 'visit') {
      // 同一网址合并成一条，累计次数
      const at = data.visits.findIndex(v => v.url === entry.visit.url);
      const old = at >= 0 ? data.visits.splice(at, 1)[0] : null;
      data.visits.push({
        url: entry.visit.url, title: entry.visit.title || old?.title || '',
        time: Math.max(entry.visit.time, old?.time || 0), count: Math.max(1, (entry.visit.count ?? 1) + (old?.count || 0))
      });
    }
  }
  data.visits.sort((a, b) => b.time - a.time).splice(MAX_VISITS);
}

// 存进私密空间。上锁时用公钥加密放进收件箱，下次解锁再合并
export const put = entries => queue(async () => {
  if (!entries.length) return;
  const meta = await get('vault_meta', null);
  if (!meta) throw new Error('还没有设置私密空间');
  if (await isUnlocked()) {
    const data = await readData();
    applyEntries(data, entries);
    await writeData(data);
  } else {
    const box = await sealFor(meta.publicKey, entries);
    await set('vault_inbox', [...(await get('vault_inbox', [])), box]);
  }
  notify();
});

async function mergeInbox() {
  const inbox = await get('vault_inbox', []);
  const data = await readData();
  if (inbox.length) {
    applyEntries(data, (await openSealed(data.privateKey, inbox)).flat());
    await writeData(data);
    await remove('vault_inbox');
  }
  // 两边互补：本机副本丢了就用加密数据重建
  const rules = mergeRules(data.rules, await loadRules());
  if (rules.length !== data.rules.length) await writeData({ ...data, rules });
  await saveRules(rules);
}

export async function vaultData() {
  return queue(async () => {
    const { items, visits, rules } = await readData();
    return { items, visits, rules };
  });
}

const mutate = change => queue(async () => {
  const data = await readData();
  const result = await change(data);
  await writeData(data);
  notify();
  return result;
});

// ---------- 上锁与解锁 ----------

export function checkPassword(password) {
  if ([...String(password || '')].length < 6) throw new Error('密码至少 6 位');
}

export const setupVault = password => queue(async () => {
  if (await vaultExists()) throw new Error('私密空间已经设置过了');
  checkPassword(password);
  const dek = randomB64(32);
  const recovery = newRecoveryCode();
  const { publicKey, privateKey } = await newInboxKeys();
  const wraps = { password: await wrapDek(dek, password), recovery: await wrapDek(dek, cleanRecoveryCode(recovery)) };
  await sset('dek', dek);
  await writeData({ items: [], visits: [], rules: await loadRules(), privateKey });
  await set('vault_meta', { v: 1, publicKey, wraps, createdAt: Date.now() });
  notify();
  return recovery;
});

// 连续输错会越等越久：第 5 次起 30 秒、1 分钟、2 分钟……最长 15 分钟
async function openWith(secret) {
  const meta = await get('vault_meta', null);
  if (!meta) throw new Error('还没有设置私密空间');
  const tries = await get('vault_tries', { count: 0, until: 0 });
  const wait = Math.ceil((tries.until - Date.now()) / 1000);
  if (wait > 0) throw new Error(`输错次数太多，请 ${wait} 秒后再试`);

  const code = cleanRecoveryCode(secret);
  for (const [wrap, value] of [[meta.wraps.password, secret], ...(code.length === 20 ? [[meta.wraps.recovery, code]] : [])]) {
    try {
      const dek = await unwrapDek(wrap, value);
      await remove('vault_tries');
      return dek;
    } catch { /* 试下一种 */ }
  }
  const count = tries.count + 1;
  await set('vault_tries', { count, until: count >= 5 ? Date.now() + Math.min(30000 * 2 ** (count - 5), 900000) : 0 });
  throw new Error('密码不对');
}

export const unlockVault = secret => queue(async () => {
  await sset('dek', await openWith(secret));
  await mergeInbox();
  notify();
});

export const lockVault = () => queue(async () => {
  await sremove('dek');
  notify();
});

export const setPassword = (secret, next) => queue(async () => {
  checkPassword(next);
  const dek = await openWith(secret);
  const meta = await get('vault_meta');
  meta.wraps.password = await wrapDek(dek, next);
  await set('vault_meta', meta);
});

export const renewRecovery = secret => queue(async () => {
  const dek = await openWith(secret);
  const recovery = newRecoveryCode();
  const meta = await get('vault_meta');
  meta.wraps.recovery = await wrapDek(dek, cleanRecoveryCode(recovery));
  await set('vault_meta', meta);
  return recovery;
});

export const destroyVault = () => queue(async () => {
  await sremove('dek');
  await chrome.storage.local.remove(['vault_meta', 'vault_data', 'vault_inbox', 'vault_tries', 'guard', 'door']);
  notify();
});

// ---------- 内容管理 ----------

export async function addRules(rules) {
  const clean = rules.map(normalizeRule).filter(Boolean);
  if (!clean.length) return [];
  await serial('guard', async () => saveRules(mergeRules(await loadRules(), clean)));
  await put(clean.map(rule => ({ k: 'rule', rule })));
  return clean;
}

export async function removeRules(rules) {
  const gone = new Set(rules.map(ruleKey));
  await mutate(data => { data.rules = data.rules.filter(r => !gone.has(ruleKey(r))); });
  await serial('guard', async () => saveRules((await loadRules()).filter(r => !gone.has(ruleKey(r)))));
}

export const takeItems = ids => mutate(data => {
  const wanted = new Set(ids);
  const taken = data.items.filter(item => wanted.has(item.id));
  data.items = data.items.filter(item => !wanted.has(item.id));
  return taken;
});

export const editItem = (id, patch) => mutate(data => {
  const item = data.items.find(i => i.id === id);
  if (item) Object.assign(item, { title: patch.title ?? item.title, url: patch.url ?? item.url });
});

export const clearVisits = urls => mutate(data => {
  const wanted = urls && new Set(urls);
  data.visits = wanted ? data.visits.filter(v => !wanted.has(v.url)) : [];
});

// 加密备份：内容全程是密文，要用原来的密码才能打开
export async function exportVault() {
  const [meta, data, inbox] = await Promise.all([get('vault_meta', null), get('vault_data', null), get('vault_inbox', [])]);
  if (!meta) throw new Error('还没有设置私密空间');
  return { app: 'guiye-vault', v: 1, meta, data, inbox };
}

export const importVault = backup => queue(async () => {
  if (backup?.app !== 'guiye-vault' || !backup.meta?.wraps?.password || !backup.data?.iv) throw new Error('这不是有效的私密空间备份');
  await sremove('dek');
  await chrome.storage.local.set({ vault_meta: backup.meta, vault_data: backup.data, vault_inbox: backup.inbox || [] });
  await remove('vault_tries');
  notify();
});
