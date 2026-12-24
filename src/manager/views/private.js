// 私密空间：设置、解锁、管理隐藏的内容

import { getSettings } from '../../lib/store.js';
import { readBookmarks } from '../../lib/bookmarks.js';
import { withoutPrivate } from '../../lib/rules.js';
import { looksSensitive } from '../../lib/sites.js';
import { hostOf, matchPage, parseHostInput } from '../../lib/url.js';
import { busy, button, checkbox, confirmDialog, dialog, download, empty, favicon, h, icon, iconButton, segmented, send, timeAgo, toast, toggle } from '../../ui/dom.js';
import { hideDialog, matches, pageHead, searchBox } from './shared.js';

let tab = 'bookmark';

export async function render(page, ctx) {
  const status = await send('vault.status');
  if (!status.exists) return setupView(page, ctx);
  if (!status.unlocked) return lockedView(page, ctx);
  return openView(page, ctx);
}

const secretInput = (placeholder, autocomplete = 'off') => h('input', { class: 'input wide', type: 'password', placeholder, 'aria-label': placeholder, autocomplete });

function setupView(page, ctx) {
  const first = secretInput('设一个密码，至少 6 位', 'new-password');
  const again = secretInput('再输入一次', 'new-password');
  const error = h('div', { class: 'err', role: 'alert' });
  const submit = button('创建私密空间', null, { kind: 'primary', type: 'submit' });
  const point = (glyph, text) => h('li', {}, icon(glyph, 16), h('span', {}, text));
  page.append(h('section', { class: 'card gate', style: { maxWidth: '440px' } },
    h('div', { class: 'gate-ico' }, icon('lock', 26)), h('h2', {}, '私密空间'),
    h('ul', { class: 'points' },
      point('eyeOff', '藏起来的书签和标签页会加密保存，在书签栏和搜索里都看不到'),
      point('history', '私密网站不写入历史，地址栏也不会联想出来，连带的搜索一起清除'),
      point('key', '密码只有你知道，忘了只能用恢复码找回')),
    h('form', { onSubmit: async e => {
      e.preventDefault();
      error.textContent = '';
      if (first.value !== again.value) { error.textContent = '两次输入的密码不一样'; return; }
      await busy(submit, async () => {
        try {
          const code = await send('vault.setup', { password: first.value });
          await recoveryDialog(code);
          ctx.refresh();
        } catch (problem) { error.textContent = problem.message; }
      });
    } }, first, again, error, submit),
    h('div', { style: { marginTop: '10px' } }, button('从备份恢复', () => importBackup(ctx), { kind: 'ghost', small: true }))));
  setTimeout(() => first.focus());
}

function recoveryDialog(code) {
  let saved = false;
  return dialog({
    title: '保存恢复码', width: 440,
    body: h('div', { class: 'form' }, h('div', { class: 'hint' }, '忘记密码时，这是唯一的找回方式，只显示这一次。请存到手机备忘录或抄下来，不要只放在这台电脑上。'), h('div', { class: 'code' }, code),
      h('div', { style: { display: 'flex', gap: '8px', justifyContent: 'center' } },
        button('复制', async () => { await navigator.clipboard.writeText(code); toast('已复制'); }, { small: true, iconName: 'copy' }),
        button('存成文件', () => download('恢复码.txt', code, 'text/plain'), { small: true, iconName: 'download' })),
      h('label', { class: 'form-check' }, checkbox(false, on => { saved = on; }, '我已保存'), '我已经保存好了')),
    actions: [{ label: '完成', kind: 'primary', run: () => { if (!saved) throw new Error('请先保存恢复码，再勾选确认'); return true; } }]
  }).then(done => done || recoveryDialog(code)); // 没确认保存前不能关掉
}

function lockedView(page, ctx) {
  const secret = secretInput('密码', 'current-password');
  const error = h('div', { class: 'err', role: 'alert' });
  const submit = button('解锁', null, { kind: 'primary', type: 'submit' });
  page.append(h('section', { class: 'card gate' }, h('div', { class: 'gate-ico' }, icon('lock', 26)), h('h2', {}, '已上锁'),
    h('form', { onSubmit: e => {
      e.preventDefault();
      busy(submit, async () => {
        try { await send('vault.unlock', { secret: secret.value }); ctx.refresh(); } catch (problem) { error.textContent = problem.message; secret.select(); }
      });
    } }, secret, error, submit),
    h('div', { style: { marginTop: '10px' } }, button('忘记密码', () => forgot(ctx), { kind: 'ghost', small: true }))));
  setTimeout(() => secret.focus());
}

async function forgot(ctx) {
  const code = h('input', { class: 'input wide', placeholder: 'XXXXX-XXXXX-XXXXX-XXXXX', 'aria-label': '恢复码', autocomplete: 'off', spellcheck: false });
  const next = secretInput('新密码，至少 6 位', 'new-password');
  const done = await dialog({
    title: '用恢复码重设密码',
    body: h('div', { class: 'form' }, h('div', { class: 'form-label' }, '恢复码'), code, h('div', { class: 'form-label' }, '新密码'), next,
      h('div', { class: 'hint' }, '恢复码也丢了的话，内容无法找回，只能清空后重新开始。'), h('div', {}, button('清空私密空间', () => wipeAll(ctx), { kind: 'danger', small: true }))),
    actions: [{ label: '取消' }, { label: '重设并解锁', kind: 'primary', run: async () => { await send('vault.setPassword', { secret: code.value, next: next.value }); await send('vault.unlock', { secret: next.value }); return true; } }]
  });
  if (done) { toast('密码已重设'); ctx.refresh(); }
}

async function wipeAll(ctx) {
  if (!(await confirmDialog('清空私密空间？', '里面的书签、标签页、访问记录和私密网站名单会永久删除，谁也无法恢复。', { ok: '永久删除', danger: true }))) return;
  await send('vault.destroy');
  document.querySelectorAll('.modal-overlay').forEach(node => node.remove());
  toast('已清空');
  ctx.refresh();
}

async function pickFile() {
  return new Promise(resolve => {
    const input = h('input', { type: 'file', accept: '.json,application/json' });
    input.addEventListener('change', async () => resolve(await input.files[0]?.text()));
    input.click();
  });
}
async function importBackup(ctx) {
  const text = await pickFile();
  if (!text) return;
  await busy(null, async () => {
    let backup;
    try { backup = JSON.parse(text); } catch { throw new Error('这不是有效的备份文件'); }
    if ((await send('vault.status')).exists && !(await confirmDialog('用备份覆盖现在的内容？', '当前私密空间里的内容会被备份替换，无法撤销。', { ok: '覆盖', danger: true }))) return;
    await send('vault.import', { backup });
    toast('已恢复，请用备份时的密码解锁');
    ctx.refresh();
  });
}

// ---------- 解锁后 ----------

async function openView(page, ctx) {
  const [{ items, visits, rules }, settings, door, entrance] = await Promise.all([send('vault.data'), getSettings(), send('door.get'), send('entrance.get')]);
  const bookmarks = items.filter(i => i.kind === 'bookmark');
  const hiddenTabs = items.filter(i => i.kind === 'tab');
  const body = h('div', {});
  const draw = () => body.replaceChildren(...[{ bookmark: bookmarkTab, tab: tabsTab, rule: rulesTab, visit: visitsTab, safe: safeTab }[tab]()].flat());
  const open = urls => busy(null, () => send('vault.open', { urls }));
  const putBack = ids => busy(null, async () => {
    const { restored, failed } = await send('vault.restoreBookmarks', { ids });
    toast(failed ? `放回了 ${restored} 个，${failed} 个没成功，还留在这里` : `已放回 ${restored} 个书签`, failed ? 'error' : 'success');
    ctx.refresh();
  });
  // 取消私密：藏着的书签一起放回，访问记录还给浏览器
  const release = async list => {
    const count = bookmarks.filter(i => matchPage(list, i.url)).length;
    const name = list.length === 1 ? `「${list[0].value}」` : `这 ${list.length} 项`;
    if (!(await confirmDialog(`${name}不再设为私密？`, `${count ? `藏着的 ${count} 个书签会放回书签栏。` : ''}访问记录会还给浏览器历史，地址栏又能搜到，时间会显示为现在。`, { ok: '不再私密' }))) return;
    await act('已取消私密', () => send('vault.release', { rules: list }));
  };
  const act = async (text, task) => { await busy(null, async () => { await task(); toast(text); ctx.refresh(); }); };

  function itemList(list, { emptyText, emptyIcon, restore, restoreLabel }) {
    let query = '';
    const selected = new Set();
    const host = h('div', { class: 'pad' });
    const bulk = h('div', {});
    const drawBulk = () => bulk.replaceChildren(selected.size ? h('div', { class: 'bulk' }, h('span', { class: 'count' }, `已选 ${selected.size} 个`),
      button('打开', () => open(list.filter(i => selected.has(i.id)).map(i => i.url)), { small: true, iconName: 'open' }),
      button(restoreLabel, () => restore([...selected]), { small: true, iconName: 'eye' }),
      button('删除', () => remove([...selected]), { small: true, kind: 'danger', iconName: 'trash' })) : '');
    const remove = async ids => {
      if (await confirmDialog(`永久删除 ${ids.length} 项？`, '从私密空间删除后无法恢复。', { ok: '删除', danger: true })) await act('已删除', () => send('vault.deleteItems', { ids }));
    };
    const paint = () => {
      const shown = list.filter(i => matches(i, query));
      host.replaceChildren(...(shown.length ? shown.map(item => {
        const node = h('div', { class: 'row link', title: item.url, onClick: () => open([item.url]) },
          checkbox(selected.has(item.id), on => { on ? selected.add(item.id) : selected.delete(item.id); node.classList.toggle('selected', on); drawBulk(); }, `选择 ${item.title}`),
          favicon(item.url, item.icon || ''), h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, item.title), h('div', { class: 'row-sub' }, [hostOf(item.url), item.folder?.slice(-1)[0]].filter(Boolean).join(' · 原来在 '))),
          h('div', { class: 'actions' }, iconButton('eye', restoreLabel, () => restore([item.id])), iconButton('trash', '删除', () => remove([item.id]))),
          h('span', { class: 'row-meta' }, timeAgo(item.addedAt)));
        return node;
      }) : [empty(emptyIcon, query ? '没有找到' : emptyText)]));
    };
    paint();
    return [list.length > 8 ? h('div', { class: 'toolbar' }, searchBox('搜索', text => { query = text; paint(); })) : '', h('section', { class: 'card' }, host), bulk];
  }

  const bookmarkTab = () => [...itemList(bookmarks, {
    emptyIcon: 'bookmark', emptyText: '在「书签」页选中书签，点「隐藏」就会收到这里', restoreLabel: '放回书签',
    restore: putBack
  }), h('div', { style: { marginTop: '14px', display: 'flex', gap: '8px' } }, bookmarks.length ? button(`全部放回（${bookmarks.length} 个）`, async () => {
    if (await confirmDialog('全部放回书签栏？', `${bookmarks.length} 个书签会回到原来的文件夹，对应的网站也不再是私密网站。`, { ok: '全部放回' })) await putBack(bookmarks.map(i => i.id));
  }, { iconName: 'eye' }) : null, button('帮我找找还有哪些该藏', e => busy(e.currentTarget, () => suggest(ctx)), { iconName: 'search' }))];

  const tabsTab = () => [
    hiddenTabs.length > 1 ? h('div', { class: 'toolbar' }, button(`全部恢复（${hiddenTabs.length} 个）`, () => act('已恢复', () => send('vault.restoreTabs', { ids: hiddenTabs.map(i => i.id) })), { iconName: 'tabs' })) : '',
    ...itemList(hiddenTabs, { emptyIcon: 'tabs', emptyText: '按 Alt+Shift+H，私密标签页会立刻收到这里并上锁', restoreLabel: '恢复标签页', restore: ids => act('已恢复', () => send('vault.restoreTabs', { ids })) })];

  const rulesTab = () => {
    const input = h('input', { class: 'input', placeholder: '网站，例如 example.com', 'aria-label': '网站或关键词' });
    let type = 'host';
    const add = async () => {
      const value = input.value.trim();
      if (type === 'host' && !parseHostInput(value)) return toast('请填写有效的网址', 'error');
      if (type === 'word' && [...value].length < 2) return toast('关键词至少 2 个字，太短会误伤', 'error');
      return act('已添加，相关痕迹已清除', () => send('vault.makePrivate', { rules: [{ type, value }] }));
    };
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) add(); });
    const kind = { host: '整个网站', url: '单个页面', word: '关键词' };
    return [h('section', { class: 'card' },
      h('div', { class: 'card-head' }, h('div', {}, h('h2', { class: 'card-title' }, '私密网站和关键词'), h('p', { class: 'card-sub' }, '访问这些网站不留历史；网址、标题或搜索里出现关键词的记录也会清除。')), h('span', { class: 'spacer' }), rules.length > 1 ? button('全部取消私密', () => release(rules), { small: true }) : null),
      h('div', { class: 'add-line' }, segmented([['host', '网站'], ['word', '关键词']], type, value => { type = value; input.placeholder = value === 'host' ? '网站，例如 example.com' : '关键词，例如某个人名'; input.focus(); }, '类型'), input, button('添加', e => busy(e.currentTarget, add), { kind: 'primary' })),
      h('div', { class: 'pad' }, rules.length ? rules.map(rule => h('div', { class: 'row' }, icon(rule.type === 'word' ? 'search' : 'globe', 17), h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, rule.value)), 
        h('div', { class: 'actions' }, iconButton('x', '不再设为私密', () => release([rule]))), h('span', { class: 'row-meta' }, kind[rule.type]))) : empty('shield', '还没有私密网站')))];
  };

  const visitsTab = () => {
    let query = '';
    const host = h('div', { class: 'pad' });
    const paint = () => {
      const shown = visits.filter(v => matches(v, query)).slice(0, 500);
      host.replaceChildren(...(shown.length ? shown.map(v => h('div', { class: 'row link', title: v.url, onClick: () => open([v.url]) }, favicon(v.url, ''),
        h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, v.title || v.url), h('div', { class: 'row-sub' }, `${hostOf(v.url)}${v.count > 1 ? ` · 访问 ${v.count} 次` : ''}`)),
        h('div', { class: 'actions' }, iconButton('trash', '删除', () => act('已删除', () => send('vault.clearVisits', { urls: [v.url] })))), h('span', { class: 'row-meta' }, timeAgo(v.time)))) : [empty('history', query ? '没有找到' : settings.keepPrivateVisits ? '私密网站的访问记录会加密存在这里，只有你能看' : '已设置为不保存访问记录')]));
    };
    paint();
    return [h('div', { class: 'toolbar' }, searchBox('搜索访问记录', text => { query = text; paint(); }), h('span', { class: 'spacer' }),
      visits.length ? button('全部清除', async () => { if (await confirmDialog('清除全部访问记录？', '清除后无法恢复。', { ok: '清除', danger: true })) await act('已清除', () => send('vault.clearVisits')); }, { kind: 'danger', iconName: 'trash' }) : null), h('section', { class: 'card' }, host)];
  };

  const safeTab = () => {
    const save = patch => send('settings.save', { patch });
    const row = (title, note, control) => h('div', { class: 'set-row' }, h('div', {}, h('div', { class: 'set-title' }, title), note && h('div', { class: 'hint' }, note)), control);
    const flag = (key, title, note) => row(title, note, toggle(settings[key], on => save({ [key]: on }).then(() => true), title));
    const word = h('input', { class: 'input', type: 'password', value: door, placeholder: '例如 tok', 'aria-label': '暗号', autocomplete: 'off', spellcheck: false });
    const saveDoor = event => busy(event.currentTarget, async () => {
      const value = word.value.trim();
      await send('door.set', { word: value });
      if (value) await save({ stealth: true });
      toast(value ? '暗号已生效，侧栏里的入口也隐藏了' : '暗号已取消');
      ctx.refresh();
    });
    return [h('div', { class: 'stack' },
      h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('div', {}, h('h2', { class: 'card-title' }, '暗门'), h('p', { class: 'card-sub' }, '从下面的入口进去，看到的是一个普通的时钟。直接用键盘输入密码再回车，门就会打开，里面是你收藏的私密网站。'))), h('div', { class: 'card-body' },
        row('书签栏上的隐形入口', '在书签栏最后一个文件夹右边的空白处，平时看不见，鼠标移上去才显出来', toggle(entrance, async on => {
          await send('entrance.set', { on });
          if (on) await save({ stealth: true });
          toast(on ? '装好了，把鼠标移到书签栏右边的空白处试试' : '已拆除');
          return true;
        }, '书签栏上的隐形入口')),
        row('地址栏暗号', '在地址栏输入它再回车也能进来。只有你知道的词，至少 3 个字符。别用平时会搜的词，也别用常去网站的开头', h('div', { class: 'key-line' }, word, iconButton('eye', '显示或隐藏暗号', () => { word.type = word.type === 'password' ? 'text' : 'password'; }), button(door ? '更新' : '启用', saveDoor, { kind: 'primary' }))),
        row('试一试', '先上锁再打开，看看别人会看到什么', button('打开暗门', async () => { await send('vault.lock'); await chrome.tabs.create({ url: chrome.runtime.getURL('src/clock/clock.html') }); }, { iconName: 'open' })))),
      h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { class: 'card-title' }, '自动上锁')), h('div', { class: 'card-body' },
        row('电脑闲置多久后上锁', '关闭浏览器后总是会上锁', h('select', { class: 'input', 'aria-label': '闲置时间', onChange: e => save({ idleLockMin: Number(e.target.value) }) }, [[1, '1 分钟'], [5, '5 分钟'], [10, '10 分钟'], [30, '30 分钟'], [0, '不自动上锁']].map(([v, t]) => h('option', { value: v, selected: settings.idleLockMin === v }, t)))),
        flag('lockOnScreenLock', '锁屏时上锁', '按 Win+L 或屏幕锁定时'),
        flag('hideTabsOnLock', '上锁时收起私密标签页', '标签页会关闭并存进私密空间，没提交的表单内容会丢失'),
        flag('guardPrivate', '上锁后访问私密网站要输密码', '别人用你的浏览器点开时，只会看到验证页'))),
      h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { class: 'card-title' }, '不留痕迹')), h('div', { class: 'card-body' },
        row('打开私密书签时', '普通窗口和平时一样浏览，登录状态都在，记录只存进私密空间', h('select', { class: 'input', 'aria-label': '打开方式', onChange: e => save({ openPrivateIn: e.target.value }) }, h('option', { value: 'normal', selected: settings.openPrivateIn === 'normal' }, '用普通窗口'), h('option', { value: 'incognito', selected: settings.openPrivateIn === 'incognito' }, '用无痕窗口'))),
        flag('scrubSearches', '连同搜索一起清除', '从搜索结果点进私密网站时，那次搜索也不留记录'),
        flag('keepPrivateVisits', '在这里保留加密的访问记录', '关闭后，私密网站的访问完全不保存'),
        row('清除下载记录', '从私密网站下载的，只删记录不删文件。需要额外授权', toggle(settings.cleanDownloads, async on => { if (on && !(await chrome.permissions.request({ permissions: ['downloads'] }))) return false; await save({ cleanDownloads: on }); return true; }, '清除下载记录')),
        flag('stealth', '隐藏「私密空间」入口', '从侧栏和右键菜单里消失。在概览页搜索框输入「私密空间」再回车就能进来'),
        row('Google 账号里的搜索记录', '登录 Google 搜索时，记录还会存在 Google 那边，插件清不掉，要到它的页面关闭', button('去查看', () => chrome.tabs.create({ url: 'https://myactivity.google.com/activitycontrols' }), { iconName: 'open' })))),
      h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { class: 'card-title' }, '密码与备份')), h('div', { class: 'card-body' },
        row('修改密码', '', button('修改', () => changePassword())),
        row('换一个恢复码', '旧的恢复码会失效', button('更换', async () => { const code = await askSecret('换恢复码', secret => send('vault.renewRecovery', { secret })); if (code) await recoveryDialog(code); })),
        row('加密备份', '卸载插件会清空私密空间，建议定期备份。备份文件要用密码才能打开', h('div', { style: { display: 'flex', gap: '8px' } },
          button('导出', async () => busy(null, async () => { download(`归页备份-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(await send('vault.export'))); }), { iconName: 'download' }), button('恢复', () => importBackup(ctx), { iconName: 'upload' }))),
        row('清空私密空间', '永久删除里面的全部内容', button('清空', () => wipeAll(ctx), { kind: 'danger' })))))];
  };

  draw();
  page.append(
    pageHead('私密空间', '已解锁。离开前记得上锁，或者等它自动锁',
      button('立即清理痕迹', e => busy(e.currentTarget, async () => toast(`已清除 ${await send('vault.wipe')} 条相关记录`)), { iconName: 'shield' }),
      button('上锁', e => busy(e.currentTarget, async () => { await send('vault.lock'); ctx.refresh(); }), { kind: 'primary', iconName: 'lock' })),
    h('div', { class: 'toolbar' }, segmented([['bookmark', `书签 ${bookmarks.length}`], ['tab', `标签页 ${hiddenTabs.length}`], ['rule', `私密网站 ${rules.length}`], ['visit', '访问记录'], ['safe', '安全设置']], tab, value => { tab = value; draw(); }, '分类')),
    body);
}

function askSecret(title, run) {
  const secret = secretInput('当前密码', 'current-password');
  return dialog({ title, width: 380, body: h('div', { class: 'form' }, secret), actions: [{ label: '取消' }, { label: '继续', kind: 'primary', run: () => run(secret.value) }] });
}

async function changePassword() {
  const secret = secretInput('当前密码', 'current-password');
  const next = secretInput('新密码，至少 6 位', 'new-password');
  const again = secretInput('再输入一次新密码', 'new-password');
  const done = await dialog({ title: '修改密码', width: 380, body: h('div', { class: 'form' }, secret, next, again),
    actions: [{ label: '取消' }, { label: '修改', kind: 'primary', run: async () => { if (next.value !== again.value) throw new Error('两次输入的新密码不一样'); await send('vault.setPassword', { secret: secret.value, next: next.value }); return true; } }] });
  if (done) toast('密码已修改');
}

// 只在本地按关键词判断，不联网
async function suggest(ctx) {
  const { items } = await readBookmarks();
  const past = await chrome.history.search({ text: '', startTime: 0, maxResults: 20000 });
  const marks = items.filter(i => looksSensitive(i.url, i.title));
  const seen = new Set(marks.map(i => hostOf(i.url)));
  const visits = (await withoutPrivate(past)).filter(i => looksSensitive(i.url, i.title) && !seen.has(hostOf(i.url)) && seen.add(hostOf(i.url))).map(i => ({ title: i.title || i.url, url: i.url }));
  const all = [...marks, ...visits];
  if (!all.length) return toast('没有发现明显需要隐藏的内容');
  const chosen = new Set();
  const picked = await dialog({ title: '这些要不要藏起来？', width: 560,
    body: h('div', {}, h('div', { class: 'hint' }, '按关键词在本机判断，没有联网，难免有误。请勾选真正想藏的。'), h('div', { class: 'pick-list', style: { maxHeight: '340px' } }, all.map(item => h('label', { class: 'row link' }, checkbox(false, on => { on ? chosen.add(item) : chosen.delete(item); }, item.title), favicon(item.url), h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, item.title), h('div', { class: 'row-sub' }, `${hostOf(item.url)} · ${item.id ? '书签' : '历史记录'}`)))))),
    actions: [{ label: '取消' }, { label: '下一步', kind: 'primary', run: () => { if (!chosen.size) throw new Error('没有选中任何内容'); return [...chosen]; } }] });
  if (!picked) return undefined;
  const done = await hideDialog(ctx, picked, { title: `隐藏 ${picked.length} 项`, run: async rules => { await send('vault.hideBookmarks', { ids: picked.map(i => i.id).filter(Boolean), rules }); return true; } });
  if (done) { toast('已隐藏'); ctx.refresh(); }
  return undefined;
}
