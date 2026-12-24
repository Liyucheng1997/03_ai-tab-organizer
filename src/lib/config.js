// 共享配置：分类、颜色、AI 服务商、默认设置

export const APP_NAME = '归页';

// 隐形入口用的网址：example.com 是专供示例使用的保留域名，加上参数后不会和真实书签重复
export const ENTRANCE_URL = 'https://example.com/?clock';

export const DEFAULT_TAGS = [
  '学习工作', '影视娱乐', 'AI工具', '购物消费',
  '社交媒体', '新闻阅读', '技术开发', '金融理财',
  '生活日常', '其他分类'
];

// 兜底分类：AI 或本地规则都判断不了时使用
export const FALLBACK_TAG = '其他分类';

const TAG_CHROME_COLORS = {
  学习工作: 'blue', 影视娱乐: 'purple', AI工具: 'cyan', 购物消费: 'red', 社交媒体: 'pink',
  新闻阅读: 'grey', 技术开发: 'green', 金融理财: 'orange', 生活日常: 'yellow', 其他分类: 'grey'
};

// Chrome 标签组支持的颜色
export const CHROME_COLORS = {
  blue: '#1a73e8', purple: '#9334e6', cyan: '#12b5cb', red: '#d93025', pink: '#e52592',
  grey: '#5f6368', green: '#1e8e3e', orange: '#e8710a', yellow: '#f9ab00'
};

// 自定义分类没有固定颜色，按名字算出一个稳定的颜色
export function tagChromeColor(tag) {
  if (TAG_CHROME_COLORS[tag]) return TAG_CHROME_COLORS[tag];
  const names = Object.keys(CHROME_COLORS);
  let hash = 0;
  for (const ch of String(tag)) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return names[hash % names.length];
}

export const tagHex = tag => CHROME_COLORS[tagChromeColor(tag)];

export const PROVIDERS = {
  claude: {
    label: 'Claude',
    keyField: 'claude_api_key',
    defaultModel: 'claude-opus-5-6',
    models: ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5'],
    keyUrl: 'https://platform.claude.com/settings/keys'
  },
  gemini: {
    label: 'Gemini',
    keyField: 'gemini_api_key',
    defaultModel: 'gemini-3-flash-preview',
    models: ['gemini-3-flash-preview'],
    keyUrl: 'https://aistudio.google.com/app/apikey'
  },
  openai: {
    label: 'OpenAI',
    keyField: 'openai_api_key',
    defaultModel: 'gpt-5-mini',
    models: ['gpt-5-mini'],
    keyUrl: 'https://platform.openai.com/api-keys'
  }
};
export const DEFAULT_PROVIDER = 'claude';

export const DEFAULT_SETTINGS = {
  theme: 'auto',            // auto | light | dark
  // 自动归类
  autoClassify: false,      // 停留一段时间后给出分类建议
  autoDelay: 30000,
  autoGroupKnown: false,    // 打开已知网站时直接归入标签组
  // 私密空间
  idleLockMin: 10,          // 电脑闲置多少分钟后自动上锁，0 = 不自动
  lockOnScreenLock: true,
  hideTabsOnLock: true,     // 上锁时收起私密标签页
  guardPrivate: true,       // 上锁时访问私密网站要先验证
  keepPrivateVisits: true,  // 在私密空间里保留加密的访问记录
  scrubSearches: true,      // 连同带到私密网站的那次搜索一起清除
  cleanDownloads: false,    // 清除私密网站的下载记录（需要额外权限）
  openPrivateIn: 'normal',  // normal | incognito
  stealth: false            // 隐藏私密空间入口
};
