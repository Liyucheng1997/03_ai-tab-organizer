// 网址工具与私密规则匹配

export function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}

export const isWebUrl = url => /^https?:\/\//i.test(url || '');

export function isRestrictedUrl(url) {
  if (!isWebUrl(url)) return true;
  return /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)/.test(url);
}

const TRACKING = /^(utm_\w+|spm|from|share_source|vd_source|fbclid|gclid|igshid|ref_src|si)$/i;

// 判断重复时用的归一化网址：忽略锚点、跟踪参数、末尾斜杠、www、http/https 差异
export function dedupeKey(url) {
  try {
    const u = new URL(url);
    // 单页应用常把路由写在 #/ 后面，这种锚点不能忽略
    if (!/^#[!/]/.test(u.hash)) u.hash = '';
    for (const key of [...u.searchParams.keys()]) if (TRACKING.test(key)) u.searchParams.delete(key);
    u.searchParams.sort();
    if (!isWebUrl(url)) return u.href;
    return `${u.host.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}${u.search}${u.hash}`;
  } catch {
    return url;
  }
}

// 用户输入的网址或域名 → 域名
export function parseHostInput(input) {
  const text = String(input || '').trim().toLowerCase();
  if (!text) return '';
  const host = hostOf(/^[a-z][a-z\d+.-]*:\/\//.test(text) ? text : `https://${text}`);
  return /^[^\s.]+(\.[^\s.]+)+$/.test(host) || host === 'localhost' ? host : '';
}

function safeDecode(text) {
  try {
    return decodeURIComponent(text.replace(/\+/g, ' '));
  } catch {
    return text;
  }
}

const bare = url => String(url).replace(/^https?:\/\/(www\.)?/i, '').replace(/#(?![!/]).*$/, '').replace(/\/$/, '');

/*
 * 私密规则：
 *   { type: 'host', value: 'example.com' }        整个网站（含子域名）
 *   { type: 'url',  value: 'example.com/some/x' } 单个页面（含其下级页面）
 *   { type: 'word', value: '关键词' }              网址、标题或搜索词里出现就算
 */
export const urlRuleValue = url => bare(url);

// 这个页面本身是不是私密页面（用于收起标签页、要求验证）
export function matchPage(rules, url) {
  if (!isWebUrl(url)) return null;
  const host = hostOf(url);
  const short = bare(url);
  return rules.find(rule => {
    if (rule.type === 'host') return host === rule.value || host.endsWith('.' + rule.value);
    if (rule.type === 'url') {
      return short === rule.value || (short.startsWith(rule.value) && /[/?#&]/.test(short[rule.value.length]));
    }
    return false;
  }) || null;
}

// 这条记录会不会泄露私密内容（用于清除历史）：除页面本身外，还包括
// 跳转链接里带着私密域名、搜索词或标题里含有私密关键词的情况
export function matchTrace(rules, url, title = '') {
  const page = matchPage(rules, url);
  if (page) return page;
  if (!rules.length || !url) return null;
  const text = `${safeDecode(url)}\n${title}`.toLowerCase();
  return rules.find(rule => {
    if (rule.type === 'word') return text.includes(rule.value.toLowerCase());
    if (rule.type === 'host') {
      let at = text.indexOf(rule.value);
      while (at !== -1) {
        const before = text[at - 1] || ' ';
        const after = text[at + rule.value.length] || ' ';
        if (!/[a-z\d-]/.test(before) && !/[a-z\d-]/.test(after) && !(after === '.' && /[a-z]/.test(text[at + rule.value.length + 1] || ''))) return true;
        at = text.indexOf(rule.value, at + 1);
      }
      return false;
    }
    return text.includes(rule.value.toLowerCase());
  }) || null;
}

const SEARCH_ENGINES = [
  [/(^|\.)google\.[a-z.]+$/, ['q']], [/(^|\.)bing\.com$/, ['q']], [/(^|\.)baidu\.com$/, ['wd', 'word']],
  [/(^|\.)duckduckgo\.com$/, ['q']], [/(^|\.)sogou\.com$/, ['query', 'keyword']], [/(^|\.)so\.com$/, ['q']],
  [/(^|\.)yandex\.[a-z.]+$/, ['text']], [/(^|\.)yahoo\.[a-z.]+$/, ['p']], [/(^|\.)ecosia\.org$/, ['q']],
  [/(^|\.)startpage\.com$/, ['query']], [/^search\.brave\.com$/, ['q']], [/(^|\.)youtube\.com$/, ['search_query']],
  [/(^|\.)bilibili\.com$/, ['keyword']], [/(^|\.)zhihu\.com$/, ['q']], [/(^|\.)weibo\.com$/, ['q']]
];

// 搜索结果页 → 搜索词
export function searchQuery(url) {
  try {
    const u = new URL(url);
    const engine = SEARCH_ENGINES.find(([pattern]) => pattern.test(u.hostname));
    if (!engine) return '';
    for (const key of engine[1]) {
      const value = u.searchParams.get(key);
      if (value) return value.trim();
    }
  } catch { /* 不是合法网址 */ }
  return '';
}

export function normalizeRule(rule) {
  const type = ['host', 'url', 'word'].includes(rule?.type) ? rule.type : 'host';
  let value = String(rule?.value || '').trim();
  if (type === 'host') value = parseHostInput(value);
  if (type === 'url') value = bare(value);
  if (type === 'word' && [...value].length < 2) value = '';
  return value ? { type, value } : null;
}

export const ruleKey = rule => `${rule.type}:${rule.value}`;
