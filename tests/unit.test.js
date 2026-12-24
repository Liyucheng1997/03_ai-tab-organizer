// 纯逻辑测试：npm test
import assert from 'node:assert/strict';
import test from 'node:test';
import { parseJson, toGeminiSchema } from '../src/lib/ai.js';
import * as c from '../src/lib/crypto.js';
import { plainTitle, shortTitle, suggestIcon } from '../src/lib/folders.js';
import { knownSite, localCategory, looksSensitive } from '../src/lib/sites.js';
import { dedupeKey, matchPage, matchTrace, normalizeRule, parseHostInput, searchQuery, urlRuleValue } from '../src/lib/url.js';
import { DEFAULT_TAGS } from '../src/lib/config.js';

test('重复网址判断', () => {
  const same = (a, b) => assert.equal(dedupeKey(a), dedupeKey(b));
  same('https://www.a.com/x/?utm_source=1#top', 'http://a.com/x');
  same('https://a.com/?b=1&a=2', 'https://a.com/?a=2&b=1');
  assert.notEqual(dedupeKey('https://a.com/#/one'), dedupeKey('https://a.com/#/two'));
  assert.notEqual(dedupeKey('https://a.com/watch?v=1'), dedupeKey('https://a.com/watch?v=2'));
});

test('私密规则：页面', () => {
  const rules = [{ type: 'host', value: 'secret.com' }, { type: 'url', value: 'big.com/user/me' }, { type: 'word', value: '生日惊喜' }];
  for (const url of ['https://secret.com/', 'https://www.secret.com/a?b', 'http://m.secret.com/x', 'https://big.com/user/me', 'https://www.big.com/user/me?tab=1', 'https://big.com/user/me/post']) assert.ok(matchPage(rules, url), url);
  for (const url of ['https://notsecret.com/', 'https://secret.com.cn/', 'https://big.com/', 'https://big.com/user/meow', 'chrome://settings', 'https://x.com/生日惊喜']) assert.equal(matchPage(rules, url), null, url);
});

test('私密规则：痕迹', () => {
  const rules = [{ type: 'host', value: 'secret.com' }, { type: 'word', value: '生日惊喜' }];
  for (const url of ['https://www.google.com/url?q=https%3A%2F%2Fsecret.com%2Fa', 'https://www.google.com/search?q=secret.com', 'https://www.baidu.com/s?wd=%E7%94%9F%E6%97%A5%E6%83%8A%E5%96%9C']) assert.ok(matchTrace(rules, url), url);
  assert.ok(matchTrace(rules, 'https://a.com/', '给她的生日惊喜清单'));
  for (const url of ['https://www.google.com/search?q=notsecret.com', 'https://www.google.com/search?q=secret.com.cn', 'https://a.com/%E0%A4%A']) assert.equal(matchTrace(rules, url), null, url);
});

test('规则和输入的规范化', () => {
  assert.equal(parseHostInput(' HTTPS://www.Example.com/path '), 'example.com');
  assert.equal(parseHostInput('hello world'), '');
  assert.equal(parseHostInput('abc'), '');
  assert.equal(normalizeRule({ type: 'word', value: 'a' }), null);
  assert.equal(urlRuleValue('https://www.a.com/b/#x'), 'a.com/b');
});

test('搜索词识别', () => {
  assert.equal(searchQuery('https://www.google.com/search?q=hello+world&hl=it'), 'hello world');
  assert.equal(searchQuery('https://www.google.it/search?q=ciao'), 'ciao');
  assert.equal(searchQuery('https://www.baidu.com/s?wd=%E4%BD%A0%E5%A5%BD'), '你好');
  assert.equal(searchQuery('https://example.com/?q=x'), '');
});

test('本地分类', () => {
  assert.equal(knownSite('https://gist.github.com/x'), '技术开发');
  assert.equal(knownSite('https://docs.google.com/x'), '学习工作');
  assert.equal(localCategory('https://unknown.example/', '最新股票行情', DEFAULT_TAGS).category, '金融理财');
  assert.equal(localCategory('https://unknown.example/', '???', DEFAULT_TAGS).category, '其他分类');
  assert.equal(localCategory('https://github.com/', '', ['甲', '乙']).category, '乙');
  assert.ok(!looksSensitive('https://essex.ac.uk', '学校'));
  assert.ok(looksSensitive('https://a.com', '在线博彩'));
});

test('加密：密码、恢复码、收件箱', async () => {
  const dek = c.randomB64(32);
  const code = c.newRecoveryCode();
  assert.match(code, /^([0-9A-HJKMNP-TV-Z]{5}-){3}[0-9A-HJKMNP-TV-Z]{5}$/);
  const wrap = await c.wrapDek(dek, 'pässword密码', 1000);
  assert.equal(await c.unwrapDek(wrap, 'pässword密码'), dek);
  await assert.rejects(c.unwrapDek(wrap, 'wrong'));
  const byCode = await c.wrapDek(dek, c.cleanRecoveryCode(code), 1000);
  assert.equal(await c.unwrapDek(byCode, c.cleanRecoveryCode(code.toLowerCase().replace(/-/g, ' '))), dek);

  const key = await c.importDek(dek);
  const box = await c.encryptJson(key, { 甲: [1, 2] });
  assert.ok(!JSON.stringify(box).includes('甲'));
  assert.deepEqual(await c.decryptJson(key, box), { 甲: [1, 2] });

  const { publicKey, privateKey } = await c.newInboxKeys();
  const sealed = await c.sealFor(publicKey, { url: 'https://secret.com' });
  assert.deepEqual(await c.openSealed(privateKey, [sealed, { ...sealed, data: 'AAAA' }]), [{ url: 'https://secret.com' }]);
});

test('文件夹美化', () => {
  assert.equal(shortTitle('大模型网站'), '大模型');
  assert.equal(shortTitle('✈️ 8月旅行'), '8月旅行');
  assert.equal(shortTitle('网站'), '网站');
  assert.equal(plainTitle('🖼️ 图片'), '图片');
  assert.equal(plainTitle('🤖'), '🤖');
  assert.equal(plainTitle('2024 计划'), '2024 计划');
  assert.equal(suggestIcon('租房网站'), '🏠');
  assert.equal(suggestIcon('🎯 租房'), '🎯');
});

test('AI 返回解析', () => {
  assert.deepEqual(parseJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseJson('好的：{"a":1} 完成'), { a: 1 });
  assert.throws(() => parseJson('抱歉'));
  assert.deepEqual(toGeminiSchema({ type: 'object', properties: { t: { type: 'string', enum: ['x'] } }, required: ['t'], additionalProperties: false }),
    { type: 'OBJECT', required: ['t'], properties: { t: { type: 'STRING', enum: ['x'] } } });
});
