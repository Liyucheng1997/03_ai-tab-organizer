// 共享配置：标签、颜色、AI提供商（background / content / popup 共用）

// 默认标签列表
const DEFAULT_TAGS = [
    '学习工作', '影视娱乐', 'AI工具', '购物消费',
    '社交媒体', '新闻阅读', '技术开发', '金融理财',
    '生活日常', '其他分类'
];

// 兜底标签：AI返回的类别不在启用列表中时使用
const FALLBACK_TAG = '其他分类';

// 固定颜色映射（Chrome标签组颜色 + 界面圆点颜色）
// Chrome支持: grey, blue, red, yellow, green, pink, purple, cyan, orange
const TAG_COLORS = {
    '学习工作': { chrome: 'blue', hex: '#1A73E8' },
    '影视娱乐': { chrome: 'purple', hex: '#9334E6' },
    'AI工具': { chrome: 'cyan', hex: '#12B5CB' },
    '购物消费': { chrome: 'red', hex: '#D93025' },
    '社交媒体': { chrome: 'pink', hex: '#E52592' },
    '新闻阅读': { chrome: 'grey', hex: '#5F6368' },
    '技术开发': { chrome: 'green', hex: '#1E8E3E' },
    '金融理财': { chrome: 'orange', hex: '#E8710A' },
    '生活日常': { chrome: 'yellow', hex: '#F9AB00' },
    '其他分类': { chrome: 'grey', hex: '#5F6368' }
};

// 常见网站提示：只把已启用标签对应的规则写进提示词
const DOMAIN_HINTS = {
    '技术开发': ['github.com', 'gitlab.com', 'stackoverflow.com', 'npmjs.com', 'developer.mozilla.org'],
    'AI工具': ['claude.ai', 'chatgpt.com', 'gemini.google.com', 'aistudio.google.com', 'perplexity.ai'],
    '影视娱乐': ['youtube.com', 'bilibili.com', 'netflix.com', 'douyin.com', 'iqiyi.com'],
    '购物消费': ['taobao.com', 'jd.com', 'amazon.com', 'pinduoduo.com', 'aliexpress.com'],
    '社交媒体': ['weibo.com', 'x.com', 'xiaohongshu.com', 'facebook.com', 'instagram.com'],
    '新闻阅读': ['news.qq.com', 'thepaper.cn', 'bbc.com', 'nytimes.com', 'reuters.com'],
    '金融理财': ['xueqiu.com', 'eastmoney.com', 'bloomberg.com', 'investing.com']
};

// AI提供商
const PROVIDERS = {
    claude: {
        label: 'Claude',
        keyField: 'claude_api_key',
        defaultModel: 'claude-opus-5-5',
        keyUrl: 'https://platform.claude.com/settings/keys',
        keySite: 'Claude Console'
    },
    gemini: {
        label: 'Gemini',
        keyField: 'gemini_api_key',
        defaultModel: 'gemini-3-flash-preview',
        keyUrl: 'https://aistudio.google.com/app/apikey',
        keySite: 'Google AI Studio'
    },
    openai: {
        label: 'OpenAI',
        keyField: 'openai_api_key',
        defaultModel: 'gpt-5-mini',
        keyUrl: 'https://platform.openai.com/api-keys',
        keySite: 'OpenAI Platform'
    }
};

const DEFAULT_PROVIDER = 'claude';

function getTagColor(tag) {
    return TAG_COLORS[tag]?.hex || '#8E8E93';
}

function getTagChromeColor(tag) {
    return TAG_COLORS[tag]?.chrome || 'grey';
}

function getDomain(url) {
    try {
        return new URL(url).hostname;
    } catch (e) {
        return null;
    }
}
