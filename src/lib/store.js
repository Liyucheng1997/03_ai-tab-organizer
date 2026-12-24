// chrome.storage 读写封装。所有数据只存在本机。

import { DEFAULT_PROVIDER, DEFAULT_SETTINGS, DEFAULT_TAGS, PROVIDERS } from './config.js';

export async function get(key, fallback) {
  const data = await chrome.storage.local.get(key);
  return data[key] ?? fallback;
}
export const set = (key, value) => chrome.storage.local.set({ [key]: value });
export const remove = key => chrome.storage.local.remove(key);

// 会话存储：只在内存里，浏览器关闭即清空；service worker 休眠后仍然保留
export async function sget(key, fallback) {
  const data = await chrome.storage.session.get(key);
  return data[key] ?? fallback;
}
export const sset = (key, value) => chrome.storage.session.set({ [key]: value });
export const sremove = key => chrome.storage.session.remove(key);

// 串行执行同名任务，避免「读-改-写」互相覆盖。用 Web Locks，后台和各个界面之间也互斥
export const serial = (name, task) => navigator.locks.request(`guiye:${name}`, task);

export const getSettings = async () => ({ ...DEFAULT_SETTINGS, ...(await get('settings', {})) });
export const saveSettings = patch => serial('settings', async () => {
  const next = { ...(await get('settings', {})), ...patch };
  await set('settings', next);
  return { ...DEFAULT_SETTINGS, ...next };
});

export async function getTags() {
  const tags = await get('enabled_tags', []);
  return tags.length ? tags : DEFAULT_TAGS;
}

export async function getAIConfig() {
  const fields = Object.values(PROVIDERS).map(p => p.keyField);
  const stored = await chrome.storage.local.get(['ai_provider', 'ai_models', ...fields]);
  const provider = PROVIDERS[stored.ai_provider] ? stored.ai_provider : DEFAULT_PROVIDER;
  const info = PROVIDERS[provider];
  return {
    provider,
    label: info.label,
    apiKey: stored[info.keyField] || '',
    model: stored.ai_models?.[provider] || info.defaultModel
  };
}
