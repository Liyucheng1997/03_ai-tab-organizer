// 私密规则。明文只存在于私密空间（加密）里；这里读写的是用本机密钥加密的副本，
// 因为上锁时后台仍然要知道哪些记录该清除。界面在上锁时不会显示这些规则。

import { decryptJson, deviceKey, encryptJson } from './crypto.js';
import { get, set } from './store.js';
import { matchTrace, normalizeRule, ruleKey } from './url.js';

let cache = null; // { iv, rules }

export async function loadRules() {
  const box = await get('guard', null);
  if (!box) return [];
  if (cache?.iv === box.iv) return cache.rules;
  try {
    const rules = await decryptJson(await deviceKey(), box);
    cache = { iv: box.iv, rules };
    return rules;
  } catch (error) {
    // 本机密钥丢失（例如清过扩展数据）：解锁一次后会用私密空间里的副本重建
    console.warn('私密规则无法读取，解锁后会自动恢复', error);
    return [];
  }
}

export async function saveRules(rules) {
  await set('guard', await encryptJson(await deviceKey(), rules));
}

export function mergeRules(...lists) {
  const map = new Map();
  for (const raw of lists.flat()) {
    const rule = normalizeRule(raw);
    if (rule) map.set(ruleKey(rule), rule);
  }
  return [...map.values()];
}

// 去掉私密页面。所有发给 AI 的内容都必须先经过这里
export async function withoutPrivate(items) {
  const rules = await loadRules();
  return rules.length ? items.filter(item => !matchTrace(rules, item.url, item.title)) : items;
}
