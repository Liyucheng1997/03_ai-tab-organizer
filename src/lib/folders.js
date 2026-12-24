// 文件夹名字的美化：配图标、缩短、去掉图标。
// Chrome 不允许扩展更换书签栏上的文件夹图标，所以图标写在名字最前面。

const ICONS = [
  [/大模型|gpt|llm|机器人|智能体/i, '🤖'], [/视频|短片|剪辑|video/i, '🎬'], [/电影|影视|剧|动漫|movie/i, '🍿'],
  [/图片|照片|绘画|摄影|image|photo/i, '🖼️'], [/音乐|歌|music/i, '🎵'], [/书|阅读|小说|book/i, '📚'],
  [/旅行|旅游|机票|酒店|出行|travel/i, '✈️'], [/租房|房|住|家/, '🏠'], [/地图|导航|map/i, '🗺️'],
  [/学习|科研|论文|课程|教育|大学|考试|study/i, '🎓'], [/工作|办公|职|项目|work/i, '💼'], [/购物|买|电商|shop/i, '🛒'],
  [/艺术|设计|design|art/i, '🎨'], [/新闻|资讯|时报|news/i, '📰'], [/政治|法律|政府|政策/, '🏛️'],
  [/金融|理财|股票|投资|银行|钱|finance/i, '💰'], [/黑客|代码|编程|开发|技术|程序|dev|code/i, '💻'], [/游戏|game/i, '🎮'],
  [/社交|社区|论坛|聊天/, '💬'], [/邮|mail/i, '✉️'], [/美食|菜|餐|食/, '🍜'], [/健康|医|运动|健身/, '💪'],
  [/欧洲|意大利|法国|德国|国外|海外|世界/, '🌍'], [/工具|软件|tool/i, '🧰'], [/下载|资源/, '📥'], [/AI/i, '✨'],
  [/生活|日常/, '🌿'], [/其他|杂|未分类|other/i, '📦']
];
const LEADING = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|[\u{1F3FB}-\u{1F3FF}\uFE0F\u200D])+\s*/u;

// 去掉开头的图标，比较文件夹名时一律用它
export const plainTitle = title => String(title || '').replace(LEADING, '').trim() || String(title || '').trim();
export const iconOfTitle = title => (String(title || '').match(LEADING)?.[0] || '').trim();
export const suggestIcon = title => iconOfTitle(title) || ICONS.find(([pattern]) => pattern.test(title))?.[1] || '🔖';
export function shortTitle(title) {
  const plain = plainTitle(title);
  const short = plain.replace(/(网站|网页|相关|合集|大全)$/, '');
  return [...short].length >= 2 ? short : plain;
}
