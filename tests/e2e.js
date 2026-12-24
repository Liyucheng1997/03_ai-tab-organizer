// 端到端测试：在无头 Chrome 里加载扩展，走一遍主要流程。npm run e2e
// 分成几组互不依赖的流程，各用自己的浏览器同时跑；只跑一组：npm run e2e -- organize
// 网站是本机假站点，AI 是模拟应答，不会联网，也不会碰真实的浏览器数据。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = path.join(ROOT, 'tests', 'shots');
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const GROUPS = ['organize', 'privacy', 'daily', 'upgrade'];
const GROUP = process.argv[2];

if (!GROUP) {
  const codes = await Promise.all(GROUPS.map(name => new Promise(resolve => {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), name]);
    let output = '';
    child.stdout.on('data', d => { output += d; });
    child.stderr.on('data', d => { output += d; });
    child.on('close', code => { console.log(`【${name}】\n${output}`); resolve(code); });
  })));
  process.exit(codes.some(Boolean) ? 1 : 0);
}
setTimeout(() => { console.log('超过 100 秒，强制结束'); browser?.process()?.kill(); process.exit(2); }, 100000).unref();

const PORT = 8137 + GROUPS.indexOf(GROUP);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'guiye-'));
fs.mkdirSync(SHOTS, { recursive: true });
// 从临时副本加载扩展，隐形入口的网址换成本机假站点，测试不联网
const EXT = fs.mkdtempSync(path.join(os.tmpdir(), 'guiye-ext-'));
const ENTRANCE = `http://entrance.localhost:${PORT}/?clock`;
for (const name of ['manifest.json', 'icons', 'src']) fs.cpSync(path.join(ROOT, name), path.join(EXT, name), { recursive: true });
const config = path.join(EXT, 'src/lib/config.js');
fs.writeFileSync(config, fs.readFileSync(config, 'utf8').replace('https://example.com/?clock', ENTRANCE));
const wait = ms => new Promise(r => setTimeout(r, ms));
const site = (name, p = '/') => `http://${name}.localhost:${PORT}${p}`;

const server = http.createServer((req, res) => {
  const name = req.headers.host.split('.')[0];
  if (req.url.startsWith('/gone')) { res.statusCode = 404; return res.end('no'); }
  res.setHeader('content-type', 'text/html; charset=utf-8');
  return res.end(`<!DOCTYPE html><title>${name} ${req.url.split('?')[0]}${/query=/.test(req.url) ? decodeURIComponent(req.url) : ''}</title><main>${name} 的内容</main><a id="secret" href="${site('secret', '/from-search')}">secret</a><a id="blank" target="_blank" href="${site('secret', '/new-tab')}">blank</a>`);
}).listen(PORT);

// 模拟 Claude：按提示词的类型给出合法结果，并记录收到的请求
function mockAI() {
  const real = globalThis.fetch.bind(globalThis);
  globalThis.aiCalls = [];
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith('https://api.anthropic.com')) return real(url, init);
    const body = JSON.parse(init.body);
    globalThis.aiCalls.push({ headers: init.headers, body });
    const user = body.messages[0].content;
    const props = body.output_config.format.schema.properties;
    const lines = user.split('<items>\n')[1]?.split('\n</items>')[0].split('\n') || [];
    let out;
    if (props.items) {
      const targets = user.split('\n\n')[0].split('\n').slice(1).map(l => l.replace(/^\d+\. /, ''));
      const find = t => targets.findIndex(x => x.includes(t));
      out = { items: lines.map((l, i) => ({ i, t: /video/.test(l) ? find('视频') >= 0 ? find('视频') : find('影视') : /study/.test(l) ? find('学习') : -1 })).concat({ i: 999, t: 0 }, { i: 0, t: 999 }) };
    } else if (props.folders) out = { folders: ['视频', '学习资料'] };
    else if (props.groups) out = { groups: [{ title: '看视频', tabs: lines.map((l, i) => (/video/.test(l) ? i : -1)).filter(i => i >= 0) }] };
    else if (props.actions) out = { reply: '找到了视频标签页，要放到一组吗？', actions: [{ type: 'group_tabs', name: '追剧', tabs: user.split('\n').filter(l => /^\d+\. /.test(l)).map((l, i) => (/^\d+\. video/.test(l) ? i : -1)).filter(i => i >= 0), bookmarks: [] }] };
    else if (props.ok) out = { ok: true };
    else out = { category: '影视娱乐', reason: '视频网站', confidence: 'high' };
    return new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(out) }] }), { status: 200 });
  };
}

const launch = () => puppeteer.launch({
  protocolTimeout: 15000,
  executablePath: CHROME, headless: true, pipe: true, enableExtensions: [EXT], userDataDir: profile,
  args: ['--no-first-run', '--no-proxy-server', '--disable-features=HttpsUpgrades', '--host-resolver-rules=MAP www.sogou.com 127.0.0.1', '--window-size=1360,900', '--lang=zh-CN']
});
var browser = await launch();
let failed = 0;
const errors = [];
let current = '';
async function step(name, run) {
  if (current !== GROUP) return;
  try { await run(); console.log(`✔ ${name}`); } catch (error) { failed++; console.log(`✘ ${name}\n   ${error.message.slice(0, 700)}`); }
}

const isWorker = t => t.type() === 'service_worker' && t.url().endsWith('src/background/index.js');
const worker = async () => (await browser.waitForTarget(isWorker, { timeout: 8000 })).worker();
const sw = async (fn, ...args) => (await worker()).evaluate(fn, ...args);
const base = (await browser.waitForTarget(isWorker)).url().replace('/src/background/index.js', '');
await sw(mockAI);

const ui = await browser.newPage();
await ui.setViewport({ width: 1360, height: 900 });
ui.on('pageerror', e => errors.push(`${ui.url()} ${e.message}`));
ui.on('console', m => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(`${ui.url()} ${m.text()}`));
await ui.evaluateOnNewDocument(mockAI);
const goto = async hash => { await ui.goto(`${base}/src/manager/manager.html${hash}`); await ui.waitForSelector('.page', { timeout: 8000 }); await wait(350); };
const send = (type, payload = {}) => ui.evaluate(async (type, payload) => {
  const reply = await chrome.runtime.sendMessage({ type, ...payload });
  if (!reply.ok) throw new Error(reply.error);
  return reply.result;
}, type, payload);
const click = async (text, scope = 'body') => {
  const ok = await ui.evaluate((text, scope) => {
    const roots = [...document.querySelectorAll(scope)];
    const node = roots.reverse().flatMap(r => [...r.querySelectorAll('button')]).find(b => b.offsetParent && (b.textContent.trim() === text || b.getAttribute('aria-label') === text));
    node?.click();
    return !!node;
  }, text, scope);
  assert.ok(ok, `找不到按钮：${text}`);
  await wait(250);
};
const text = () => ui.evaluate(() => document.body.textContent);
const shot = async name => { await ui.bringToFront(); await wait(400); await ui.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
const historyUrls = () => sw(async () => (await chrome.history.search({ text: '', startTime: 0, maxResults: 1000 })).map(i => i.url));
const closedUrls = () => sw(async () => (await chrome.sessions.getRecentlyClosed()).flatMap(s => (s.tab ? [s.tab] : s.window.tabs)).map(t => t.url));
const open = async url => { const p = await browser.newPage(); await p.goto(url).catch(() => {}); await wait(250); return p; };
const tabUrls = () => sw(async () => (await chrome.tabs.query({})).map(t => t.url));
const bookmarkTree = () => sw(async () => {
  const [root] = await chrome.bookmarks.getTree();
  const out = {};
  const walk = (n, p) => (n.url ? (out[n.title] = p) : n.children.forEach(c => walk(c, n.title ? `${p}/${n.title}` : p)));
  walk(root, '');
  return out;
});

// ---------- 数据准备 ----------
await sw(async origin => {
  const o = name => origin.replace('NAME', name);
  const mk = (parentId, title, url) => chrome.bookmarks.create({ parentId, title, url });
  const study = await mk('1', '学习相关');
  const video = await mk('1', 'AI视频');
  const empty = await mk('1', '空文件夹');
  await mk('1', 'video 剧集', o('video') + '/a');
  await mk('1', 'study 课程', o('study') + '/a');
  await mk('1', '别的', o('other') + '/a');
  await mk('1', '秘密书签', o('secret') + '/bm');
  await mk(study.id, 'video 放错了', o('video') + '/b');
  await mk(video.id, 'study 重复', o('study') + '/a?utm_source=x');
  await mk(video.id, '失效', o('other') + '/gone');
  return empty.id;
}, `http://NAME.localhost:${PORT}`);

await goto('#/home');

// ---------- 标签页、书签、助手 ----------
current = 'organize';
await step('首页能打开，显示建议', async () => {
  await goto('#/home');
  assert.match(await text(), /接入 AI/);
  assert.match(await text(), /空文件夹/);
  await shot('home');
});

await step('没有密钥时用本地规则分组', async () => {
  const p = await open(site('video', '/1'));
  const q = await open(site('video', '/2'));
  const r = await send('tabs.organize', { mode: 'category' });
  assert.equal(r.usedAI, false);
  await p.close(); await q.close();
});

await step('设置：保存密钥并测试连接', async () => {
  await goto('#/settings');
  await ui.type('input[aria-label="API 密钥"]', 'sk-test');
  await click('保存并测试');
  await wait(500);
  assert.match(await text(), /可以使用/);
  const call = await ui.evaluate(() => globalThis.aiCalls.at(-1));
  assert.equal(call.body.model, 'claude-opus-5-6');
  assert.equal(call.body.fallbacks, 'default');
  assert.equal(call.headers['anthropic-version'], '2026-10-21');
  await shot('settings');
});

await step('AI 整理标签页：预览、应用、撤销', async () => {
  const pages = [];
  for (const u of [site('video', '/1'), site('other', '/x'), site('video', '/2?token=abc')]) pages.push(await open(u));
  await goto('#/tabs');
  await shot('tabs-before');
  const before = await tabUrls();
  await click('AI 整理'); await click('按主题', '.modal'); await click('生成方案', '.modal');
  await wait(500);
  await shot('tabs-plan');
  await click('应用', '.modal');
  await wait(500);
  const groups = await sw(async () => Promise.all((await chrome.tabGroups.query({})).map(async g => [g.title, (await chrome.tabs.query({ groupId: g.id })).length])));
  assert.deepEqual(groups, [['看视频', 2]]);
  const sent = await ui.evaluate(() => globalThis.aiCalls.at(-1).body.messages[0].content);
  assert.ok(!sent.includes('token=abc'), '网址参数不应发给 AI');
  await shot('tabs');
  await send('undo'); await wait(300);
  assert.equal(await sw(async () => (await chrome.tabGroups.query({})).length), 0);
  assert.deepEqual(await tabUrls(), before, '撤销后顺序应还原');
  for (const p of pages) await p.close();
});

await step('重复标签页合并，可撤销', async () => {
  const pages = [await open(site('other', '/dup')), await open(site('other', '/dup?utm_source=1'))];
  assert.equal(await send('tabs.dedupe'), 1);
  assert.equal((await tabUrls()).filter(u => u.includes('/dup')).length, 1);
  await send('undo'); await wait(400);
  assert.equal((await tabUrls()).filter(u => u.includes('/dup')).length, 2);
  await sw(async () => chrome.tabs.remove((await chrome.tabs.query({})).filter(t => t.url.includes('/dup')).map(t => t.id)));
  await Promise.all(pages.map(p => p.close().catch(() => {})));
});

await step('AI 整理书签：沿用文件夹，应用后撤销完全还原', async () => {
  const before = await bookmarkTree();
  await goto('#/bookmarks');
  await shot('bookmarks');
  await goto('#/bookmarks?do=organize');
  await ui.select('select[aria-label="范围"]', '');
  await shot('organize');
  await click('生成方案'); await wait(700);
  await shot('bookmarks-plan');
  await click('应用方案'); await wait(700);
  const after = await bookmarkTree();
  assert.match(after['video 剧集'], /AI视频$/);
  assert.match(after['video 放错了'], /AI视频$/);
  assert.match(after['study 课程'], /学习相关$/);
  assert.equal(after['别的'], before['别的']);
  await send('undo'); await wait(300);
  assert.deepEqual(await bookmarkTree(), before);
});

await step('AI 整理书签：重新设计，新建文件夹并删除空的，撤销还原', async () => {
  const before = await bookmarkTree();
  await goto('#/bookmarks?do=organize');
  await ui.select('select[aria-label="范围"]', '');
  await ui.click('input[value="redesign"]');
  await click('生成方案'); await wait(700);
  await click('应用方案'); await wait(700);
  const folders = await sw(async () => (await chrome.bookmarks.getChildren('1')).filter(n => !n.url).map(n => n.title));
  assert.ok(folders.includes('视频') && folders.includes('学习资料') && !folders.includes('空文件夹'), folders.join());
  await send('undo'); await wait(300);
  assert.deepEqual(await bookmarkTree(), before);
  assert.ok((await sw(async () => (await chrome.bookmarks.getChildren('1')).map(n => n.title))).includes('空文件夹'));
});

await step('美化书签栏：加图标、缩短，可撤销', async () => {
  const names = () => sw(async () => (await chrome.bookmarks.getChildren('1')).filter(n => !n.url).map(n => n.title));
  const before = await names();
  await goto('#/bookmarks');
  await click('美化书签栏'); await shot('beautify');
  await click('应用', '.modal'); await wait(500);
  assert.deepEqual(await names(), ['🎓 学习', '🎬 AI视频', '🔖 空文件夹']);
  await shot('bookmarks-pretty');
  await send('undo'); await wait(200);
  assert.deepEqual(await names(), before);
});

await step('导入：跳过已有的，放进对应文件夹，可撤销', async () => {
  const before = await bookmarkTree();
  const load = async (name, content) => {
    const target = path.join(EXT, name);
    fs.writeFileSync(target, content);
    await goto('#/bookmarks?do=import');
    await (await ui.$('input[type=file]')).uploadFile(target); await wait(900);
  };
  await load('sorted.json', JSON.stringify({ app: 'guiye-import', v: 1, items: [
    { title: '已有', url: site('study', '/a?utm_source=y'), folder: '🎓 学习' }, { title: '新课', url: site('study', '/new'), folder: '🎓 学习' },
    { title: '新课重复', url: site('study', '/new'), folder: '🎓 学习' }, { title: '工具', url: site('other', '/tool'), folder: '💻 开发/工具' }, { title: '脚本', url: 'javascript:alert(1)', folder: 'x' }] }));
  await shot('import');
  await click('导入'); await wait(700);
  const after = await bookmarkTree();
  assert.match(after['新课'], /学习相关$/, '名字只差图标和后缀，应放进现有文件夹');
  assert.match(after['工具'], /💻 开发\/工具$/);
  assert.equal(Object.keys(after).length, Object.keys(before).length + 2);
  await send('undo'); await wait(300);
  assert.deepEqual(await bookmarkTree(), before);
  await load('chrome.html', `<!DOCTYPE NETSCAPE-Bookmark-file-1><TITLE>B</TITLE><H1>B</H1><DL><p><DT><H3>栏</H3><DL><p><DT><A HREF="${site('video', '/fromhtml')}">video 网页版</A><DT><A HREF="${site('study', '/a')}">有了</A></DL><p></DL><p>`);
  await click('导入'); await wait(700);
  assert.match((await bookmarkTree())['video 网页版'], /AI视频$/, 'HTML 里的书签应由 AI 分类');
  await send('undo'); await wait(300);
  assert.deepEqual(await bookmarkTree(), before);
});

await step('书签体检：重复、失效、空文件夹', async () => {
  await goto('#/bookmarks?do=health');
  await ui.evaluate(() => [...document.querySelectorAll('button')].find(b => /^检查 \d+ 个书签/.test(b.textContent)).click());
  await ui.waitForFunction(() => /可能已失效/.test(document.body.innerText), { timeout: 15000 });
  const t = await text();
  assert.match(t, /页面不存在（404）/);
  assert.match(t, /1 个可能已失效/);
  await shot('health');
});

await step('助手：给出操作卡片并执行', async () => {
  const pages = [await open(site('video', '/1')), await open(site('video', '/2'))];
  await goto('#/assistant');
  await ui.type('.ask textarea', '把视频放一组');
  await ui.keyboard.press('Enter'); await wait(700);
  await shot('assistant');
  await click('执行'); await wait(500);
  assert.equal(await sw(async () => (await chrome.tabGroups.query({ title: '追剧' })).length), 1);
  for (const p of pages) await p.close();
});

// ---------- 私密空间 ----------
current = 'privacy';
if (GROUP !== 'organize') await sw(() => chrome.storage.local.set({ claude_api_key: 'sk-test' }));
let recovery = '';
await step('私密空间：创建并拿到恢复码', async () => {
  await goto('#/private');
  await shot('private-setup');
  const inputs = await ui.$$('.gate input');
  await inputs[0].type('mima123'); await inputs[1].type('mima123');
  await click('创建私密空间');
  await ui.waitForSelector('.code');
  recovery = await ui.$eval('.code', n => n.textContent);
  await shot('recovery');
  await ui.click('.modal .check'); await click('完成', '.modal'); await wait(500);
  assert.match(await text(), /已解锁/);
});

await step('设为私密前的历史、搜索、书签一起收起来', async () => {
  const p = await open(site('other', '/keep'));
  await p.goto(`http://www.sogou.com:${PORT}/web?query=mimi`); await wait(300);
  await p.click('#secret'); await wait(500);
  const before = await historyUrls();
  assert.ok(before.some(u => u.includes('secret.localhost')) && before.some(u => u.includes('query=mimi')), before.join('\n'));
  await goto('#/bookmarks');
  await ui.evaluate(() => [...document.querySelectorAll('.row')].find(r => r.textContent.includes('秘密书签')).querySelector('[aria-label="隐藏到私密空间"]').click());
  await wait(400);
  await shot('hide-dialog');
  await click('隐藏', '.modal'); await wait(1200);
  const after = await historyUrls();
  assert.ok(!after.some(u => u.includes('secret')), after.join('\n'));
  assert.ok(!after.some(u => u.includes('query=mimi')), '带到私密网站的搜索也应清除');
  assert.ok(after.some(u => u.includes('/keep')), '无关历史要保留');
  assert.ok(!('秘密书签' in await bookmarkTree()));
  const data = await send('vault.data');
  assert.equal(data.items[0].title, '秘密书签');
  assert.ok(data.visits.some(v => v.url.includes('/from-search')), '历史应移进私密空间');
  await p.close(); await wait(900);
  assert.ok(!(await closedUrls()).some(u => /secret|mimi/.test(u)), (await closedUrls()).join('\n'));
});

await step('设为私密后：访问不留历史，来源搜索和最近关闭也清掉', async () => {
  const p = await open(`http://www.sogou.com:${PORT}/web?query=again`);
  await p.click('#blank');
  const q = await (await browser.waitForTarget(t => t.type() === 'page' && t.url().endsWith('/new-tab'), { timeout: 5000 })).page();
  await wait(900);
  const urls = await historyUrls();
  assert.ok(!urls.some(u => /secret|query=again/.test(u)), urls.join('\n'));
  await q.close(); await p.close(); await wait(1500);
  assert.ok(!(await closedUrls()).some(u => /secret|again/.test(u)), (await closedUrls()).join('\n'));
  await wait(1000);
  assert.ok((await send('vault.data')).visits.some(v => v.url.includes('/new-tab') && v.title), '应有加密访问记录');
});

await step('关键词规则：搜索词和标题', async () => {
  await send('vault.makePrivate', { rules: [{ type: 'word', value: '生日惊喜' }] });
  const p = await open(`http://www.sogou.com:${PORT}/web?query=${encodeURIComponent('生日惊喜 礼物')}`);
  await wait(500);
  assert.ok(!(await historyUrls()).some(u => decodeURIComponent(u).includes('生日惊喜')));
  await p.close(); await wait(900);
  assert.ok(!(await closedUrls()).some(u => decodeURIComponent(u).includes('生日惊喜')));
});

await step('私密内容不会发给 AI', async () => {
  const p = await open(site('secret', '/tab'));
  const v = await open(site('video', '/9'));
  await sw(() => { globalThis.aiCalls.length = 0; });
  await sw(() => chrome.storage.local.remove('domain_rules'));
  await send('tabs.organize', { mode: 'category' });
  const sent = await sw(() => JSON.stringify(globalThis.aiCalls));
  assert.ok(sent.includes('video.localhost') && !sent.includes('secret'), sent.slice(0, 500));
  await v.close(); await p.close();
});

await step('老板键：收起私密标签页并上锁，存储里看不到明文', async () => {
  const p = await open(site('secret', '/boss'));
  assert.equal((await send('boss')).closed, 1);
  assert.ok(!(await tabUrls()).some(u => u.includes('secret')));
  assert.equal((await send('vault.status')).unlocked, false);
  await assert.rejects(send('vault.data'), /上锁/);
  const raw = await sw(async () => JSON.stringify(await chrome.storage.local.get(null)) + JSON.stringify(await chrome.storage.session.get(null)));
  const leaked = raw.match(/.{0,80}(secret|秘密|生日惊喜).{0,40}/);
  assert.equal(leaked, null, leaked?.[0]);
  await wait(900);
  assert.ok(!(await closedUrls()).some(u => u.includes('secret')));
  await p.close().catch(() => {});
  await goto('#/private'); await shot('private-locked');
});

await step('上锁时访问私密网站要验证，密码对了才放行', async () => {
  const p = await open(site('secret', '/guarded'));
  await wait(600);
  assert.match(p.url(), /lock\.html$/);
  await p.bringToFront();
  await p.setViewport({ width: 1100, height: 700 });
  await p.screenshot({ path: path.join(SHOTS, 'lock.png') });
  await p.type('input', 'wrongpass'); await p.keyboard.press('Enter'); await wait(900);
  assert.match(await p.evaluate(() => document.body.innerText), /密码不对/);
  await p.type('input', 'mima123'); await p.keyboard.press('Enter'); await wait(1500);
  assert.equal(p.url(), site('secret', '/guarded'));
  assert.ok(!(await historyUrls()).some(u => /secret|lock\.html/.test(u)));
  await p.close();
});

await step('解锁后能看到老板键收起的标签页，并能放回书签', async () => {
  const data = await send('vault.data');
  assert.ok(data.items.some(i => i.kind === 'tab' && i.url.includes('/boss')));
  await goto('#/private'); await shot('private-open');
  await click('标签页 1'); await shot('private-tabs');
  await click('私密网站 2'); await shot('private-rules');
  await click('安全设置'); await shot('private-safe');
  // 解锁后自己能搜到
  await goto('#/home'); await ui.bringToFront();
  await ui.type('.big-search input', '秘密'); await wait(600);
  assert.match(await ui.$eval('.results', n => n.textContent), /秘密书签.*私密/);
  // 放回书签：网站仍被收起的标签页用着，所以还是私密网站
  const back = await send('vault.restoreBookmarks', { ids: data.items.filter(i => i.kind === 'bookmark').map(i => i.id) });
  assert.deepEqual(back, { restored: 1, failed: 0 });
  assert.equal((await bookmarkTree())['秘密书签'], (await bookmarkTree())['别的']);
  assert.ok((await send('vault.data')).rules.some(r => r.value === 'secret.localhost'));
});

await step('输错多次会被限制；恢复码能重设密码', async () => {
  await send('vault.lock');
  for (let i = 0; i < 5; i++) await assert.rejects(send('vault.unlock', { secret: 'nope99' }), /密码不对/);
  await assert.rejects(send('vault.unlock', { secret: 'mima123' }), /秒后再试/);
  await sw(() => chrome.storage.local.remove('vault_tries'));
  await send('vault.setPassword', { secret: recovery, next: 'xinmima' });
  await assert.rejects(send('vault.unlock', { secret: 'mima123' }), /密码不对/);
  await send('vault.unlock', { secret: 'xinmima' });
});

await step('加密备份：清空后恢复', async () => {
  const count = (await send('vault.data')).items.length;
  const backup = await send('vault.export');
  assert.ok(!JSON.stringify(backup).includes('secret'));
  await send('vault.destroy');
  assert.equal((await send('vault.status')).exists, false);
  await send('vault.import', { backup });
  await send('vault.unlock', { secret: 'xinmima' });
  const data = await send('vault.data');
  assert.equal(data.items.length, count);
  assert.ok(data.rules.some(r => r.value === 'secret.localhost'));
});

await step('闲置时自动上锁，但不打断正在放声音的私密标签页', async () => {
  const idle = () => sw(() => chrome.idle.onStateChanged.dispatch('idle'));
  const p = await open(site('secret', '/music')); await p.bringToFront();
  // 无头浏览器没有声卡，改为让后台看到「正在播放声音」的状态
  await sw(() => { const real = chrome.tabs.query.bind(chrome.tabs); globalThis.realQuery = real; chrome.tabs.query = async o => (await real(o)).map(t => ({ ...t, audible: t.url.includes('/music') })); });
  await idle(); await wait(700);
  assert.equal((await send('vault.status')).unlocked, true);
  assert.equal(p.url(), site('secret', '/music'));
  await sw(() => { chrome.tabs.query = globalThis.realQuery; });
  await idle(); await wait(900);
  assert.equal((await send('vault.status')).unlocked, false);
  assert.ok(!(await tabUrls()).some(u => u.includes('/music')), '安静后应收起');
  await send('vault.unlock', { secret: 'xinmima' });
});

await step('整个窗口关掉后，最近关闭里没有私密网页', async () => {
  await sw(async urls => { const w = await chrome.windows.create({ url: urls }); await new Promise(r => setTimeout(r, 900)); await chrome.windows.remove(w.id); }, [site('other', '/win'), site('secret', '/win')]);
  await wait(1800);
  const urls = await closedUrls();
  assert.ok(!urls.some(u => u.includes('secret')), urls.join('\n'));
});

await step('可以改成用无痕窗口打开；弹窗显示已解锁', async () => {
  await send('settings.save', { patch: { openPrivateIn: 'incognito' } });
  await send('vault.open', { urls: [site('secret', '/incognito')] }); await wait(700);
  assert.ok(!(await historyUrls()).some(u => u.includes('secret')));
  assert.ok(browser.targets().some(t => t.url().endsWith('/incognito')));
  const pop = await browser.newPage();
  await pop.setViewport({ width: 372, height: 560, deviceScaleFactor: 2 });
  await pop.goto(`${base}/src/popup/popup.html`); await wait(600);
  assert.match(await pop.evaluate(() => document.body.innerText), /已解锁\s+打开\s+隐藏并上锁/);
  await pop.screenshot({ path: path.join(SHOTS, 'popup-unlocked.png') });
  await pop.close();
  await send('settings.save', { patch: { openPrivateIn: 'normal' } });
});

await step('暗门：地址栏输入暗号只看到时钟，键盘输入密码才打开', async () => {
  const id = await sw(async url => {
    const folder = await chrome.bookmarks.create({ parentId: '1', title: '暗格网站' });
    return (await chrome.bookmarks.create({ parentId: folder.id, title: '暗格里的书', url })).id;
  }, site('hush', '/'));
  await send('vault.hideBookmarks', { ids: [id], rules: [{ type: 'host', value: 'hush.localhost' }] });
  await assert.rejects(send('door.set', { word: 'ab' }), /至少 3/);
  await assert.rejects(send('door.set', { word: 'tok.com' }), /网址/);
  await send('door.set', { word: 'Tok' });
  await goto('#/private'); await click('安全设置'); await shot('door-settings');
  await send('vault.lock');
  await assert.rejects(send('door.get'), /上锁/);
  assert.ok(!JSON.stringify(await sw(() => chrome.storage.local.get('door'))).toLowerCase().includes('tok'));
  const plain = await open(`http://www.sogou.com:${PORT}/web?query=tokyo`);
  assert.ok(plain.url().includes('query=tokyo'), '相近的词要正常搜索');
  await plain.close();
  const p = await open(`http://www.sogou.com:${PORT}/web?query=tok`); await wait(900);
  assert.match(p.url(), /clock\.html$/);
  await p.bringToFront(); await p.setViewport({ width: 1200, height: 760 }); await wait(300);
  assert.equal(await p.title(), '时钟');
  assert.ok(!/密|锁|书签/.test(await p.evaluate(() => document.body.innerText)));
  await p.screenshot({ path: path.join(SHOTS, 'door-closed.png') });
  await p.keyboard.type('bad-pass'); await p.keyboard.press('Enter'); await wait(900);
  assert.ok(!(await p.$('.open')) && !(await p.$('.tile')));
  await p.keyboard.type('xinmima'); await p.keyboard.press('Enter');
  await p.waitForSelector('.open'); await wait(450);
  await p.screenshot({ path: path.join(SHOTS, 'door-opening.png') }); await wait(1200);
  assert.match(await p.$eval('#room', n => n.textContent), /暗格里的书/);
  await p.screenshot({ path: path.join(SHOTS, 'door-open.png') });
  await p.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent === '关门').click()); await wait(1800);
  assert.ok(!(await p.$('.open')) && !(await p.$('.tile')), '关门后内容应移除');
  assert.ok(!(await historyUrls()).some(u => /query=tok$|clock\.html/.test(u)));
  await p.close(); await wait(900);
  assert.ok(!(await closedUrls()).some(u => /query=tok$/.test(u)), (await closedUrls()).join('\n'));
  await send('vault.unlock', { secret: 'xinmima' });
});

await step('导入时，私密网站直接进私密空间（上锁也行），不会重复', async () => {
  await send('vault.lock');
  const list = [{ title: '又来了', url: site('hush', '/'), known: true }, { title: '新私密', url: site('fresh2', '/x') }];
  await send('vault.addMany', { items: list }); await send('vault.addMany', { items: list });
  await send('vault.unlock', { secret: 'xinmima' });
  const { items, rules } = await send('vault.data');
  assert.equal(items.filter(i => i.kind === 'bookmark' && i.url === site('hush', '/')).length, 1);
  assert.equal(items.filter(i => i.url === site('fresh2', '/x')).length, 1);
  assert.ok(rules.some(r => r.value === 'fresh2.localhost'));
  assert.ok(!('新私密' in await bookmarkTree()));
});

await step('隐形入口：图标透明、排在最后、点开是时钟、不出现在列表和历史里', async () => {
  await send('entrance.set', { on: true });
  const bar = () => sw(async () => (await chrome.bookmarks.getChildren('1')).map(n => ({ title: n.title, url: n.url })));
  const last = (await bar()).at(-1);
  assert.equal(last.url, ENTRANCE);
  assert.equal(last.title.trim(), '');
  assert.ok(!(await historyUrls()).some(u => u.includes('entrance')), '安装时的访问不能留下历史');
  assert.ok(!(await closedUrls()).some(u => u.includes('entrance')), '也不能留在最近关闭里');
  await sw(() => chrome.bookmarks.create({ parentId: '1', title: '后来加的', url: 'https://later.example/' })); await wait(900);
  assert.equal((await bar()).at(-1).url, ENTRANCE, '新增书签后仍应在最后');
  await goto('#/bookmarks'); assert.ok(!(await ui.$$eval('.row', rows => rows.map(r => r.title))).includes(ENTRANCE));
  await send('vault.lock');
  const p = await open(ENTRANCE); await wait(700);
  assert.match(p.url(), /clock\.html$/);
  await p.bringToFront(); await p.setViewport({ width: 1200, height: 760 });
  await p.keyboard.type('xinmima'); await wait(200);
  await p.screenshot({ path: path.join(SHOTS, 'door-typing.png') });
  await p.keyboard.press('Enter'); await p.waitForSelector('.open'); await wait(1500);

  // 门后添加网站，像普通书签一样在当前标签页打开，记录只留在私密空间
  await p.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent === '添加网站').click()); await wait(300);
  await p.type('input[aria-label="网址"]', site('mine', '/home')); await p.type('input[aria-label="名称"]', '我的小站');
  await p.keyboard.press('Enter'); await wait(1200);
  await p.screenshot({ path: path.join(SHOTS, 'door-open.png') });
  await p.evaluate(() => [...document.querySelectorAll('.tile')].find(b => b.textContent.includes('我的小站')).click()); await wait(1200);
  assert.equal(p.url(), site('mine', '/home'), '应在当前标签页正常打开');
  assert.ok(!(await historyUrls()).some(u => /mine|entrance|clock/.test(u)), (await historyUrls()).join('\n'));
  assert.ok((await send('vault.data')).visits.some(v => v.url.includes('mine') && v.title.startsWith('mine')));
  await p.goBack(); await p.waitForSelector('.open'); await wait(1300);
  await p.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent === '浏览记录').click()); await wait(300);
  assert.match(await p.$eval('#room', n => n.textContent), /mine \/home/);
  await p.screenshot({ path: path.join(SHOTS, 'door-visits.png') });
  await p.close(); await wait(900);
  assert.ok(!(await closedUrls()).some(u => /mine|entrance/.test(u)), (await closedUrls()).join('\n'));
  await send('entrance.set', { on: false });
  assert.ok(!(await bar()).some(n => n.url === ENTRANCE));
});

await step('取消私密：书签放回，访问记录还给历史', async () => {
  // 期间文件夹改了名，也要放回同一个文件夹
  await sw(async () => { const [f] = await chrome.bookmarks.search({ title: '暗格网站' }); await chrome.bookmarks.update(f.id, { title: '🔖 暗格' }); });
  await send('vault.release', { rules: [{ type: 'host', value: 'hush.localhost' }] });
  assert.match((await bookmarkTree())['暗格里的书'], /🔖 暗格$/);
  const p = await open(site('hush', '/again')); await wait(300);
  assert.ok((await historyUrls()).some(u => u.includes('hush')));
  await p.close();
});

await step('隐藏入口后，侧栏看不到，搜索框输入可以进', async () => {
  await send('settings.save', { patch: { stealth: true } });
  await goto('#/home');
  assert.ok(!(await ui.$eval('#nav', n => n.textContent)).includes('私密空间'));
  await ui.bringToFront();
  await ui.type('.big-search input', '私密空间'); await ui.keyboard.press('Enter'); await wait(600);
  assert.match(ui.url(), /#\/private$/);
});

// ---------- 从 1.x 升级 ----------
current = 'upgrade';
await step('旧版的密钥、分类和归类记录都保留', async () => {
  await sw(async () => {
    await chrome.storage.local.clear();
    await chrome.storage.local.set({
      ai_provider: 'gemini', gemini_api_key: 'old-key', enabled_tags: ['学习工作', '影视娱乐', '其他分类'], settings: { autoClassify: true, autoDelay: 20000 },
      classifications: [{ url: 'https://x.com', title: '旧记录' }], domain_rules: { 'www.a.com': '学习工作', 'b.com': { category: '影视娱乐', timestamp: 'x' } }
    });
  });
  // 用同一份浏览器数据重新启动，相当于升级后第一次打开
  await browser.close();
  browser = await launch();
  await browser.waitForTarget(isWorker); await wait(1000);
  const s = await sw(() => chrome.storage.local.get(null));
  assert.equal(s.gemini_api_key, 'old-key');
  assert.equal(s.classifications, undefined, '旧的浏览标题记录应删除');
  assert.deepEqual(Object.entries(s.domain_rules).map(([h, r]) => [h, r.category]), [['a.com', '学习工作'], ['b.com', '影视娱乐']]);
  assert.equal(await sw(async () => (await chrome.scripting.getRegisteredContentScripts()).length), 1, '自动归类开关应延续');
});

// ---------- 日常使用 ----------
current = 'daily';
await step('不留痕迹：开启期间不写历史，旧记录保留，后退可用', async () => {
  const p = await open(site('other', '/keep'));
  await send('ghost.set', { on: true });
  await p.goto(site('other', '/g1')); await wait(300);
  await p.goto(site('other', '/g2')); await wait(300);
  await p.goBack(); await wait(300);
  assert.equal(p.url(), site('other', '/g1'));
  await p.goto(site('other', '/keep')); await wait(400);
  const urls = await historyUrls();
  assert.ok(!urls.some(u => /\/g[12]$/.test(u)), urls.join('\n'));
  assert.ok(urls.some(u => u.endsWith('/keep')), '之前的正常记录要保留');
  await p.goto(site('other', '/g3')); await wait(300);
  await p.close(); await wait(1000);
  assert.ok(!(await closedUrls()).some(u => /\/g[123]$/.test(u)), (await closedUrls()).join('\n'));
  await send('ghost.set', { on: false });
  const q = await open(site('other', '/normal')); await wait(300);
  assert.ok((await historyUrls()).some(u => u.endsWith('/normal')));
  await q.close();
});

await step('网页里的脚本碰不到私密空间和密钥', async () => {
  const p = await open(site('other', '/page'));
  const r = await sw(async url => {
    const [tab] = (await chrome.tabs.query({})).filter(t => t.url === url);
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: async () => {
      const reply = await chrome.runtime.sendMessage({ type: 'vault.data' }).catch(e => e.message);
      const store = await chrome.storage.local.get(null).catch(e => e.message);
      return { reply: reply ?? null, store: typeof store === 'string' ? store : Object.keys(store) };
    } });
    return result;
  }, site('other', '/page'));
  assert.ok(!r.reply?.ok, JSON.stringify(r));
  assert.equal(typeof r.store, 'string', JSON.stringify(r.store));
  await p.close();
});

await step('停留后提示：到时间给建议，确认后归组', async () => {
  await send('settings.save', { patch: { autoClassify: true, autoDelay: 1000 } });
  await sw(() => chrome.storage.local.remove('domain_rules'));
  const p = await open(site('fresh', '/a')); await p.bringToFront(); await wait(3500);
  await p.screenshot({ path: path.join(SHOTS, 'suggest.png') });
  assert.ok(await p.$('guiye-ui'), '应出现建议卡片');
  await p.close();
  await send('settings.save', { patch: { autoClassify: false } });
  assert.equal((await sw(async () => (await chrome.scripting.getRegisteredContentScripts()).length)), 0);
});

await step('弹窗、历史、深色、窄屏能正常显示', async () => {
  const target = await open(site('video', '/pop'));
  await goto('#/history'); await shot('history');
  const pop = await browser.newPage();
  pop.on('pageerror', e => errors.push(`popup ${e.message}`));
  await pop.setViewport({ width: 372, height: 520, deviceScaleFactor: 2 });
  // 弹窗在测试里是普通标签页，把「当前标签页」指到网页上
  await pop.evaluateOnNewDocument(() => { const q = chrome.tabs.query.bind(chrome.tabs); chrome.tabs.query = async o => (o?.active ? (await q({})).filter(t => t.url.endsWith('/pop')) : q(o)); });
  await pop.goto(`${base}/src/popup/popup.html`); await wait(700);
  await pop.evaluate(() => [...document.querySelectorAll('button')].find(b => b.textContent === '归类').click()); await wait(900);
  assert.match(await pop.evaluate(() => document.body.innerText), /已归入/);
  await pop.bringToFront();
  await pop.screenshot({ path: path.join(SHOTS, 'popup.png'), fullPage: true });
  await pop.close(); await target.close();
  await send('settings.save', { patch: { theme: 'dark' } });
  await goto('#/home'); await shot('home-dark');
  await goto('#/bookmarks'); await shot('bookmarks-dark');
  await ui.setViewport({ width: 700, height: 900 });
  for (const v of ['home', 'tabs', 'bookmarks', 'history', 'assistant', 'private', 'settings']) {
    await goto(`#/${v}`);
    const over = await ui.evaluate(() => { const m = document.getElementById('main'); return m.scrollWidth - m.clientWidth; });
    assert.ok(over <= 1, `${v} 窄屏横向溢出 ${over}px`);
  }
  await shot('narrow');
});

current = GROUP;
await step('界面没有报错', async () => assert.deepEqual(errors, []));

await browser.close();
server.close();
fs.rmSync(EXT, { recursive: true, force: true });
fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
console.log(failed ? `\n${failed} 项没有通过` : '\n全部通过');
process.exit(failed ? 1 : 0);
