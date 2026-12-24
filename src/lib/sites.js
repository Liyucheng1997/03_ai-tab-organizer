// 内置网站库：没有填 API 密钥时靠它分类；有密钥时也能省下常见网站的调用

import { FALLBACK_TAG } from './config.js';
import { hostOf } from './url.js';

const SITES = {
  技术开发: 'github.com gitlab.com gitee.com bitbucket.org stackoverflow.com stackexchange.com npmjs.com pypi.org crates.io developer.mozilla.org dev.to csdn.net cnblogs.com juejin.cn segmentfault.com oschina.net v2ex.com docker.com kubernetes.io vercel.com netlify.com cloudflare.com aws.amazon.com azure.microsoft.com cloud.google.com console.cloud.google.com aliyun.com cloud.tencent.com leetcode.com leetcode.cn codepen.io jsfiddle.net replit.com python.org nodejs.org react.dev vuejs.org tailwindcss.com threejs.org developer.chrome.com developer.apple.com learn.microsoft.com digitalocean.com postman.com jetbrains.com visualstudio.com kaggle.com figma.com',
  AI工具: 'claude.ai claude.com anthropic.com chatgpt.com openai.com gemini.google.com aistudio.google.com notebooklm.google.com perplexity.ai huggingface.co midjourney.com civitai.com liblib.art runwayml.com suno.com suno.ai elevenlabs.io poe.com kimi.com moonshot.cn deepseek.com doubao.com yiyan.baidu.com tongyi.aliyun.com qianwen.com chatglm.cn klingai.com jimeng.jianying.com hailuoai.com hailuoai.video pika.art lumalabs.ai stability.ai replicate.com cursor.com copilot.microsoft.com grok.com x.ai mistral.ai ollama.com openrouter.ai langchain.com comfy.org character.ai heygen.com krea.ai ideogram.ai leonardo.ai manus.im genspark.ai dify.ai coze.com coze.cn modelscope.cn',
  影视娱乐: 'youtube.com bilibili.com netflix.com iqiyi.com youku.com v.qq.com mgtv.com douyin.com tiktok.com twitch.tv huya.com douyu.com spotify.com music.163.com y.qq.com music.apple.com music.youtube.com disneyplus.com primevideo.com hbomax.com hulu.com imdb.com themoviedb.org movie.douban.com steampowered.com steamcommunity.com epicgames.com nintendo.com playstation.com xbox.com ign.com crunchyroll.com soundcloud.com vimeo.com kuaishou.com',
  购物消费: 'taobao.com tmall.com jd.com pinduoduo.com yangkeduo.com 1688.com suning.com vip.com dewu.com smzdm.com amazon.com amazon.cn amazon.it amazon.de amazon.fr amazon.co.uk amazon.co.jp amazon.es ebay.com ebay.it aliexpress.com temu.com shein.com etsy.com zalando.it zalando.com ikea.com decathlon.com decathlon.it mediaworld.it unieuro.it subito.it vinted.it vinted.com apple.com walmart.com target.com bestbuy.com goofish.com',
  社交媒体: 'weibo.com x.com twitter.com facebook.com instagram.com threads.net threads.com reddit.com linkedin.com xiaohongshu.com zhihu.com douban.com tieba.baidu.com discord.com telegram.org web.telegram.org web.whatsapp.com whatsapp.com web.wechat.com pinterest.com tumblr.com quora.com mastodon.social bsky.app snapchat.com qzone.qq.com jike.city',
  新闻阅读: 'news.qq.com thepaper.cn news.sina.com.cn sina.com.cn sohu.com ifeng.com 163.com people.com.cn xinhuanet.com cctv.com bbc.com bbc.co.uk nytimes.com cnn.com theguardian.com reuters.com apnews.com washingtonpost.com dw.com rfi.fr zaobao.com zaobao.com.sg ansa.it corriere.it repubblica.it ilsole24ore.com lemonde.fr spiegel.de politico.com politico.eu economist.com theatlantic.com medium.com substack.com 36kr.com huxiu.com ithome.com sspai.com news.ycombinator.com techcrunch.com theverge.com wired.com arstechnica.com mp.weixin.qq.com toutiao.com guancha.cn feedly.com',
  金融理财: 'xueqiu.com eastmoney.com 10jqka.com.cn bloomberg.com investing.com wsj.com ft.com finance.yahoo.com tradingview.com coinmarketcap.com coingecko.com binance.com okx.com coinbase.com paypal.com wise.com revolut.com alipay.com icbc.com.cn cmbchina.com ccb.com boc.cn abchina.com intesasanpaolo.com unicredit.it fineco.it finecobank.com futunn.com tigerbrokers.com interactivebrokers.com robinhood.com morningstar.com cnbc.com',
  学习工作: 'docs.google.com drive.google.com sheets.google.com calendar.google.com mail.google.com gmail.com outlook.com outlook.live.com outlook.office.com office.com notion.so notion.com feishu.cn larksuite.com dingtalk.com yuque.com shimo.im wps.cn kdocs.cn trello.com asana.com monday.com atlassian.net atlassian.com slack.com zoom.us teams.microsoft.com meet.google.com coursera.org edx.org udemy.com khanacademy.org icourse163.org xuetangx.com scholar.google.com arxiv.org cnki.net wanfangdata.com.cn researchgate.net sciencedirect.com springer.com ieee.org ieeexplore.ieee.org acm.org nature.com science.org jstor.org semanticscholar.org connectedpapers.com overleaf.com zotero.org grammarly.com deepl.com translate.google.com wikipedia.org baike.baidu.com duolingo.com quizlet.com mail.qq.com mail.163.com canva.com miro.com evernote.com obsidian.md dropbox.com onedrive.live.com pan.baidu.com indeed.com zhipin.com',
  生活日常: 'maps.google.com amap.com map.baidu.com booking.com airbnb.com trip.com ctrip.com qunar.com 12306.cn trenitalia.com italotreno.it italotreno.com ryanair.com easyjet.com skyscanner.net skyscanner.com expedia.com tripadvisor.com tripadvisor.it flixbus.it flixbus.com meituan.com dianping.com ele.me deliveroo.it glovoapp.com justeat.it ubereats.com uber.com didiglobal.com weather.com ilmeteo.it xiachufang.com immobiliare.it idealista.it idealista.com casa.it poste.it agenziaentrate.gov.it inps.it questure.poliziadistato.it portaleimmigrazione.it zillow.com lianjia.com ke.com 58.com fly.google.com'
};

const HOST_TO_TAG = new Map();
for (const [tag, list] of Object.entries(SITES)) {
  for (const host of list.split(' ')) HOST_TO_TAG.set(host, tag);
}

const KEYWORDS = [
  ['技术开发', /\b(api|docs?|developer|sdk|npm|python|javascript|typescript|linux|docker|git|代码|编程|开发者)\b|编程|源码|开发文档|教程.*(代码|程序)/i],
  ['AI工具', /\b(ai|gpt|llm|chatbot|diffusion|text.to.(image|video))\b|人工智能|大模型|提示词|文生图|智能体/i],
  ['影视娱乐', /电影|电视剧|动漫|番剧|游戏|音乐|综艺|在线观看|\b(movie|film|anime|game|music|streaming|watch)\b/i],
  ['购物消费', /购物|商城|优惠|折扣|旗舰店|\b(shop|store|buy|sale|cart|deal)\b/i],
  ['金融理财', /股票|基金|理财|银行|证券|汇率|\b(stock|finance|bank|invest|crypto|trading)\b/i],
  ['新闻阅读', /新闻|日报|时报|资讯|\b(news|times|daily|journal|magazine)\b/i],
  ['学习工作', /论文|课程|学术|大学|学习|考试|简历|办公|邮箱|\b(course|learn|university|paper|research|academy|mail)\b|\.edu(\.|$)/i],
  ['生活日常', /天气|菜谱|旅行|酒店|机票|租房|地图|医院|签证|居留|\b(weather|travel|hotel|flight|recipe|map|health)\b/i],
  ['社交媒体', /社区|论坛|贴吧|\b(forum|community|social)\b/i]
];

// 内置库精确命中（含父域名）
export function knownSite(url) {
  let host = hostOf(url);
  while (host.includes('.')) {
    if (HOST_TO_TAG.has(host)) return HOST_TO_TAG.get(host);
    host = host.slice(host.indexOf('.') + 1);
  }
  return '';
}

// 大型通用网站：把其中一页设为私密时，默认只针对这一页，不牵连整个网站
export const isBigSite = url => !!knownSite(url);

// 不联网的本地分类
export function localCategory(url, title, tags) {
  const fallback = tags.includes(FALLBACK_TAG) ? FALLBACK_TAG : tags[tags.length - 1];
  const known = knownSite(url);
  if (known && tags.includes(known)) return { category: known, confidence: 'high', source: 'builtin' };
  const text = `${hostOf(url)} ${title || ''}`;
  const hit = KEYWORDS.find(([tag, pattern]) => tags.includes(tag) && pattern.test(text));
  if (hit) return { category: hit[0], confidence: 'medium', source: 'keyword' };
  return { category: fallback, confidence: 'low', source: 'fallback' };
}

// 可能不想让别人看到的内容，只在本地判断，不会发给任何服务
const SENSITIVE = /porn|xxx|\bsex(y|ual)?\b|hentai|nsfw|adult|onlyfans|xvideo|escort|cam4|chaturbate|18\+|成人|情色|色情|约会|交友|相亲|征婚|\b(dating|tinder|bumble|casino|bet365|poker|betting)\b|博彩|彩票|赌|贷款|网贷|借钱|征信|心理咨询|抑郁|焦虑症|性病|艾滋|怀孕|流产|脱发|戒酒|离婚|律师|离职|跳槽|\b(loan|debt|divorce|therapy|depression|std test)\b/i;
export const looksSensitive = (url, title) => SENSITIVE.test(`${hostOf(url)} ${title || ''}`);
