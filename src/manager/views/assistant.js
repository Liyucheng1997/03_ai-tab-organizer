// AI 助手：一句话管理浏览器。先列出要做的事，确认后才执行

import { applyBookmarkPlan, readBookmarks, removeNodes } from '../../lib/bookmarks.js';
import { plainTitle } from '../../lib/folders.js';
import { ACTIONS, askAssistant } from '../../lib/organize.js';
import { closeTabs, focusTab, groupTabs, readTabs, saveWorkspace } from '../../lib/tabs.js';
import { busy, button, checkbox, empty, favicon, h, hasAI, icon, send, spinner, toast, toastUndo } from '../../ui/dom.js';
import { hideDialog, openUrl, pageHead } from './shared.js';

const EXAMPLES = ['把和旅行有关的标签页放到一组', '关掉三天没看过的标签页', '我收藏过哪些 AI 绘画网站？', '把视频类书签都移到「AI视频」文件夹', '把今天开的购物网页存成工作区'];

export async function render(page, ctx) {
  const abort = new AbortController();
  const ai = await hasAI();
  const log = h('div', { 'aria-live': 'polite' });
  const input = h('textarea', { rows: 1, placeholder: '想怎么整理？直接说', 'aria-label': '输入要求', disabled: !ai,
    onInput: () => { input.style.height = 'auto'; input.style.height = `${input.scrollHeight}px`; },
    onKeydown: e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(); } } });
  const sendButton = h('button', { class: 'send', type: 'button', 'aria-label': '发送', disabled: !ai, onClick: () => ask() }, icon('send', 18));
  const chips = h('div', { class: 'chips', style: { marginBottom: '22px' } }, EXAMPLES.map(text => h('button', { type: 'button', class: 'chip', disabled: !ai, onClick: () => { input.value = text; ask(); } }, text)));

  async function ask() {
    const text = input.value.trim();
    if (!text || sendButton.disabled) return;
    input.value = '';
    input.style.height = 'auto';
    sendButton.disabled = true;
    const answer = h('div', { class: 'card reply' }, spinner('正在看你的标签页和书签'));
    log.append(h('div', { class: 'turn' }, h('div', { class: 'said' }, text), answer));
    answer.scrollIntoView({ block: 'end' });
    try {
      const [tabs, tree] = await Promise.all([readTabs(), readBookmarks()]);
      const result = await askAssistant(text, { tabs, ...tree }, abort.signal);
      answer.replaceChildren(h('div', {}, result.reply || '好了。'),
        result.truncated ? h('div', { class: 'hint' }, `书签太多，这次有 ${result.truncated} 个没有看到。`) : '', ...result.actions.map(action => actionCard(action, tree, ctx)));
    } catch (error) {
      if (!abort.signal.aborted) answer.replaceChildren(h('span', { class: 'status' }, h('span', { class: 'dot warn' }), error.message));
    }
    sendButton.disabled = false;
    answer.scrollIntoView({ block: 'end', behavior: 'smooth' });
    input.focus();
  }

  page.append(pageHead('AI 助手', '用一句话整理或查找标签页和书签。执行前都会先问你'),
    ai ? '' : h('div', { class: 'card', style: { marginBottom: '18px' } }, empty('key', '助手需要 AI 才能工作，先填一个密钥', button('去填写', () => ctx.go('settings'), { kind: 'primary' }))),
    log, chips, h('div', { class: 'ask' }, input, sendButton),
    h('p', { class: 'hint', style: { margin: '12px 22px' } }, '提问时会把标签页和书签的标题、网址（不含参数）发给你选择的 AI；私密内容不会发送。'));
  setTimeout(() => input.focus());
  return () => abort.abort();
}

function actionCard(action, tree, ctx) {
  const info = ACTIONS[action.type];
  const chosen = new Set(action.targets);
  const card = h('div', { class: 'act' });
  const execute = async () => {
    const list = [...chosen];
    if (!list.length) throw new Error('没有选中任何内容');
    let text = '';
    if (action.type === 'group_tabs') { await groupTabs([{ title: action.name, tabIds: list.map(t => t.id) }], `放进「${action.name}」`); text = `已放进「${action.name}」`; }
    if (action.type === 'close_tabs') { await closeTabs(list); text = `已关闭 ${list.length} 个标签页`; }
    if (action.type === 'save_workspace') { await saveWorkspace(action.name, list); toast(`已存成工作区「${action.name}」`); }
    if (action.type === 'move_bookmarks') {
      const folder = tree.folders.find(f => !f.isRoot && plainTitle(f.title) === plainTitle(action.name));
      await applyBookmarkPlan(list.map(b => ({ id: b.id, ...(folder ? { folderId: folder.id } : { newFolder: action.name }) })), { label: `移到「${action.name}」` });
      text = `已移到「${action.name}」`;
    }
    if (action.type === 'delete_bookmarks') { await removeNodes(list.map(b => b.id)); text = `已删除 ${list.length} 个书签`; }
    if (action.type === 'open_bookmarks') { for (const b of list) await openUrl(b.url, { background: true }); toast(`已打开 ${list.length} 个`); }
    if (info.private) {
      const done = await hideDialog(ctx, list, { title: `隐藏 ${list.length} 项`, run: rules => (info.of === 'tabs' ? send('vault.makePrivate', { rules }) : send('vault.hideBookmarks', { ids: list.map(b => b.id), rules })) });
      if (!done) return;
      toast('已收进私密空间');
    }
    if (text) toastUndo(text);
    card.replaceChildren(h('div', { class: 'plan-head' }, h('span', { class: 'status' }, h('span', { class: 'dot ok' }), `${info.label}：已完成 ${list.length} 项`)));
  };
  card.append(
    h('div', { class: 'plan-head' }, info.named ? `${info.label}「${action.name}」` : info.label, h('span', { class: 'count' }, `${action.targets.length} 个`), h('span', { class: 'spacer' }),
      button(info.danger ? '确认' + info.label.slice(0, 2) : '执行', e => busy(e.currentTarget, execute), { small: true, kind: info.danger ? 'danger-solid' : 'primary' })),
    h('div', { style: { maxHeight: '300px', overflow: 'auto' } }, action.targets.map(item => h('div', { class: 'row link', title: item.url, onClick: () => (info.of === 'tabs' ? focusTab(item) : openUrl(item.url)) },
      checkbox(true, on => { on ? chosen.add(item) : chosen.delete(item); }, item.title), favicon(item.url),
      h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, item.title), item.path && h('div', { class: 'row-sub' }, item.path.join(' / ')))))));
  return card;
}
