// 设置：AI、分类、自动归类、外观、快捷键

import { askAI } from '../../lib/ai.js';
import { DEFAULT_PROVIDER, DEFAULT_TAGS, PROVIDERS, tagHex } from '../../lib/config.js';
import { clearJournal, listJournal } from '../../lib/journal.js';
import { removeSiteRules, saveSiteRules } from '../../lib/organize.js';
import { get, getSettings, getTags, set } from '../../lib/store.js';
import { busy, button, confirmDialog, empty, favicon, h, icon, iconButton, promptDialog, segmented, send, toast, toggle } from '../../ui/dom.js';
import { pageHead } from './shared.js';

export async function render(page, ctx) {
  const [settings, tags, siteRules, commands, journal] = await Promise.all([getSettings(), getTags(), get('domain_rules', {}), chrome.commands.getAll(), listJournal()]);
  const save = patch => send('settings.save', { patch });
  const row = (title, note, ...control) => h('div', { class: 'set-row' }, h('div', {}, h('div', { class: 'set-title' }, title), note && h('div', { class: 'hint' }, note)), ...control);
  const card = (title, sub, ...body) => h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('div', {}, h('h2', { class: 'card-title' }, title), sub && h('p', { class: 'card-sub' }, sub))), h('div', { class: 'card-body' }, body));

  page.append(pageHead('设置'), h('div', { class: 'stack' },
    await aiCard(card, row),
    tagCard(tags, card, ctx),
    card('自动归类', '',
      row('认识的网站直接归组', '打开归类过的网站时，自动放进对应的标签组', toggle(settings.autoGroupKnown, on => save({ autoGroupKnown: on }).then(() => true), '认识的网站直接归组')),
      row('停留后提示', '在新网站停留一会儿，页面右上角会给出归类建议。需要重新打开网页才生效', toggle(settings.autoClassify, on => save({ autoClassify: on }).then(() => true), '停留后提示')),
      row('停留多久', '', h('select', { class: 'input', 'aria-label': '停留多久', onChange: e => save({ autoDelay: Number(e.target.value) }) }, [10, 20, 30, 60].map(s => h('option', { value: s * 1000, selected: settings.autoDelay === s * 1000 }, `${s} 秒`))))),
    siteCard(siteRules, tags, ctx),
    card('外观', '', row('主题', '', segmented([['auto', '跟随系统'], ['light', '浅色'], ['dark', '深色']], settings.theme, theme => save({ theme }), '主题'))),
    card('快捷键', '', h('div', { class: 'keys' }, commands.flatMap(c => [h('span', {}, c.name === '_execute_action' ? '打开弹窗' : c.description), h('kbd', {}, c.shortcut || '未设置')])),
      h('div', { style: { marginTop: '16px' } }, button('修改快捷键', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }), { small: true }))),
    card('数据', '所有数据只存在这台电脑的浏览器里',
      row('撤销记录', `保存了最近 ${journal.length} 次整理`, button('清空', async () => { await clearJournal(); toast('已清空'); ctx.refresh(); })),
      row('版本', `归页 ${chrome.runtime.getManifest().version}`, button('项目主页', () => chrome.tabs.create({ url: 'https://github.com/Liyucheng1997/03_ai-tab-organizer' }), { iconName: 'open' })))));
}

async function aiCard(card, row) {
  let provider = await get('ai_provider', DEFAULT_PROVIDER);
  if (!PROVIDERS[provider]) provider = DEFAULT_PROVIDER;
  const body = h('div', {});
  const draw = async () => {
    const info = PROVIDERS[provider];
    const models = await get('ai_models', {});
    const saved = await get(info.keyField, '');
    const key = h('input', { class: 'input', type: 'password', value: saved, placeholder: '粘贴 API 密钥', autocomplete: 'off', spellcheck: false, 'aria-label': 'API 密钥' });
    const model = h('input', { class: 'input', value: models[provider] || '', placeholder: info.defaultModel, 'aria-label': '模型', autocomplete: 'off', spellcheck: false });
    model.setAttribute('list', 'models');
    const state = h('span', { class: 'status' }, h('span', { class: `dot ${saved ? 'ok' : 'off'}` }), saved ? '已保存' : '还没有填写');
    const store = async () => {
      const next = { ...models };
      if (model.value.trim()) next[provider] = model.value.trim(); else delete next[provider];
      await set(info.keyField, key.value.trim());
      await set('ai_models', next);
      await set('ai_provider', provider);
    };
    const test = event => busy(event.currentTarget, async () => {
      if (!key.value.trim()) throw new Error('请先填写密钥');
      await store();
      state.replaceChildren(h('span', { class: 'dot off' }), '正在连接');
      try {
        await askAI({ system: '这是连接测试。', user: '请返回 ok 为 true。', maxTokens: 2000, schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false },
          config: { provider, label: info.label, apiKey: key.value.trim(), model: model.value.trim() || info.defaultModel } });
        state.replaceChildren(h('span', { class: 'dot ok' }), '已保存，可以使用');
        toast('连接成功');
      } catch (error) {
        state.replaceChildren(h('span', { class: 'dot warn' }), '已保存，但连接失败');
        throw error;
      }
    });
    body.replaceChildren(
      row('服务商', '', segmented(Object.entries(PROVIDERS).map(([k, p]) => [k, p.label]), provider, async value => { provider = value; await set('ai_provider', value); draw(); }, 'AI 服务商')),
      row('API 密钥', '只保存在本机，只用来直接连接你选的服务商', h('div', { class: 'key-line' }, key, iconButton('eye', '显示或隐藏密钥', () => { key.type = key.type === 'password' ? 'text' : 'password'; }))),
      row('模型', '留空就用默认模型', model, h('datalist', { id: 'models' }, info.models.map(m => h('option', { value: m })))),
      h('div', { class: 'set-row' }, h('div', {}, state), button('获取密钥', () => chrome.tabs.create({ url: info.keyUrl }), { kind: 'ghost' }), button('保存并测试', test, { kind: 'primary' })));
  };
  await draw();
  return card('AI 服务', '不填也能用本地规则整理。填写后分类更准，还能使用按主题分组和 AI 助手，费用由服务商按用量收取。', body);
}

function tagCard(tags, card, ctx) {
  const update = async next => { await set('enabled_tags', next); ctx.refresh(); };
  const missing = DEFAULT_TAGS.filter(tag => !tags.includes(tag));
  return card('我的分类', 'AI 只会从这些分类里挑选', h('div', { class: 'tag-chips' },
    tags.map(tag => h('span', { class: 'tag-chip' }, h('span', { class: 'dot', style: { background: tagHex(tag) } }), tag,
      tags.length > 2 ? h('button', { type: 'button', 'aria-label': `删除分类 ${tag}`, title: '删除', onClick: () => update(tags.filter(t => t !== tag)) }, icon('x', 12)) : null)),
    button('新增', async () => {
      const name = await promptDialog('新增分类', { placeholder: missing.length ? `例如：${missing[0]}` : '分类名称' });
      if (!name) return;
      if (tags.includes(name)) toast('已经有这个分类了', 'error');
      else update([...tags, name.slice(0, 20)]);
    }, { small: true, iconName: 'plus' })));
}

function siteCard(siteRules, tags, ctx) {
  const entries = Object.entries(siteRules).map(([host, data]) => ({ host, category: typeof data === 'string' ? data : data.category })).sort((a, b) => a.host.localeCompare(b.host));
  return h('section', { class: 'card' },
    h('div', { class: 'card-head' }, h('div', {}, h('h2', { class: 'card-title' }, '归类记录 ', h('span', { class: 'count' }, String(entries.length))), h('p', { class: 'card-sub' }, '归类过的网站会记住，下次不用再问 AI。分错了在这里改')), h('span', { class: 'spacer' }),
      entries.length ? button('清空', async () => { if (await confirmDialog('清空归类记录？', '以后遇到这些网站会重新判断。', { ok: '清空', danger: true })) { await removeSiteRules(entries.map(e => e.host)); ctx.refresh(); } }, { small: true, kind: 'danger' }) : null),
    h('div', { class: 'pad', style: { maxHeight: '340px', overflow: 'auto' } }, entries.length ? entries.map(({ host, category }) => {
      const node = h('div', { class: 'row' }, favicon(`https://${host}/`), h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, host)),
        h('select', { class: 'input', 'aria-label': `${host} 的分类`, onChange: e => saveSiteRules([[host, e.target.value]]).then(() => toast('已修改')) }, [...new Set([category, ...tags])].map(tag => h('option', { value: tag, selected: tag === category }, tag))),
        iconButton('x', '删除', async () => { await removeSiteRules([host]); node.remove(); }));
      return node;
    }) : empty('layers', '还没有记录')));
}
