// 书签：文件夹树、列表、AI 整理、体检

import { applyBookmarkPlan, checkLinks, createFolder, editBookmark, exportHtml, findDuplicates, findEmptyFolders, moveBookmarks, readBookmarks, removeNodes, renameMany } from '../../lib/bookmarks.js';
import { iconOfTitle, plainTitle, shortTitle, suggestIcon } from '../../lib/folders.js';
import { importBookmarks, onlyNew, parseImport } from '../../lib/importer.js';
import { planBookmarks } from '../../lib/organize.js';
import { loadRules } from '../../lib/rules.js';
import { hostOf, matchTrace } from '../../lib/url.js';
import { busy, button, checkbox, confirmDialog, debounce, dialog, download, empty, favicon, h, hasAI, icon, iconButton, menu, promptDialog, segmented, send, spinner, timeAgo, toast, toastUndo } from '../../ui/dom.js';
import { hideDialog, matches, openUrl, pageHead, searchBox, toastHidden } from './shared.js';

// 刷新页面时记住正在看的文件夹
let current = '';

export async function render(page, ctx) {
  const action = ctx.params.get('do');
  if (action === 'organize') return organizeView(page, ctx);
  if (action === 'health') return healthView(page, ctx);
  if (action === 'import') return importView(page, ctx);

  const [tree, ai] = await Promise.all([readBookmarks(), hasAI()]);
  if (!tree.byId.has(current)) current = tree.barId;
  const selected = new Set();
  let query = '';
  let sort = 'default';
  const treeHost = h('nav', { class: 'card tree', 'aria-label': '书签文件夹' });
  const listHost = h('div', {});
  const bulkHost = h('div', {});
  const picked = () => tree.items.filter(i => selected.has(i.id));

  // 拖到文件夹上就是移动
  const dropTarget = (node, folderId) => {
    node.addEventListener('dragover', e => { e.preventDefault(); node.classList.add('drop'); });
    node.addEventListener('dragleave', () => node.classList.remove('drop'));
    node.addEventListener('drop', async e => {
      e.preventDefault();
      node.classList.remove('drop');
      const ids = JSON.parse(e.dataTransfer.getData('text/guiye') || '[]').filter(id => tree.items.some(i => i.id === id && i.parentId !== folderId));
      if (!ids.length) return;
      await moveBookmarks(ids, folderId, `移动 ${ids.length} 个书签到「${tree.byId.get(folderId).title}」`);
      toastUndo(`已移到「${tree.byId.get(folderId).title}」`, ctx.refresh);
      ctx.refresh();
    });
    return node;
  };

  const drawTree = () => treeHost.replaceChildren(...tree.folders.map(f => dropTarget(h('button', {
    type: 'button', class: `tree-item ${f.id === current && !query ? 'active' : ''}`, title: f.path.join(' / '), style: { paddingLeft: `${10 + f.depth * 14}px` },
    onClick: () => { current = f.id; selected.clear(); query = ''; page.querySelector('input[data-search]').value = ''; drawTree(); draw(); }
  }, folderIcon(f.title, 15), h('span', { class: 'name' }, plainTitle(f.title)), h('span', { class: 'count' }, String(f.total))), f.id)));

  const drawBulk = () => {
    const n = selected.size;
    bulkHost.replaceChildren(n ? h('div', { class: 'bulk' }, h('span', { class: 'count' }, `已选 ${n} 个`),
      button('移动', () => moveDialog(picked(), tree, ctx), { small: true, iconName: 'move' }),
      button('隐藏', () => hide(picked().map(i => i.id), picked(), ctx), { small: true, iconName: 'eyeOff' }),
      button('打开', async () => { if (n <= 10 || await confirmDialog('一次打开这么多？', `将打开 ${n} 个标签页。`)) for (const i of picked()) await openUrl(i.url, { background: true }); }, { small: true, iconName: 'open' }),
      button('删除', async () => { await removeNodes([...selected]); toastUndo(`已删除 ${n} 个书签`, ctx.refresh); ctx.refresh(); }, { small: true, kind: 'danger', iconName: 'trash' }),
      iconButton('x', '取消选择', () => { selected.clear(); draw(); })) : '');
  };

  const row = item => {
    const node = h('div', { class: `row link ${selected.has(item.id) ? 'selected' : ''}`, title: item.url, draggable: true, onClick: () => openUrl(item.url),
      onDragstart: e => { e.dataTransfer.setData('text/guiye', JSON.stringify(selected.has(item.id) ? [...selected] : [item.id])); e.dataTransfer.effectAllowed = 'move'; } },
      checkbox(selected.has(item.id), on => { on ? selected.add(item.id) : selected.delete(item.id); node.classList.toggle('selected', on); drawBulk(); }, `选择 ${item.title}`),
      favicon(item.url),
      h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, item.title), h('div', { class: 'row-sub' }, query ? `${item.path.join(' / ')} · ${hostOf(item.url)}` : hostOf(item.url) || item.url)),
      h('div', { class: 'actions' },
        iconButton('edit', '修改', () => editDialog(item, ctx)),
        iconButton('move', '移动', () => moveDialog([item], tree, ctx)),
        iconButton('eyeOff', '隐藏到私密空间', () => hide([item.id], [item], ctx)),
        iconButton('trash', '删除', async () => { await removeNodes([item.id], `删除「${item.title.slice(0, 30)}」`); toastUndo('已删除', ctx.refresh); ctx.refresh(); })),
      h('span', { class: 'row-meta' }, timeAgo(item.dateAdded)));
    return node;
  };

  const draw = () => {
    const folder = tree.byId.get(current);
    const subs = query ? [] : tree.folders.filter(f => f.parentId === current);
    let list = query ? tree.items.filter(i => matches(i, query)) : tree.items.filter(i => i.parentId === current);
    if (sort === 'name') list = [...list].sort((a, b) => a.title.localeCompare(b.title, 'zh'));
    if (sort === 'new') list = [...list].sort((a, b) => b.dateAdded - a.dateAdded);
    const all = list.length > 0 && list.every(i => selected.has(i.id));
    listHost.replaceChildren(h('section', { class: 'card' },
      h('div', { class: 'card-head' },
        list.length ? checkbox(all, on => { list.forEach(i => (on ? selected.add(i.id) : selected.delete(i.id))); draw(); }, '全选') : null,
        h('div', { class: 'crumb' }, query ? `搜索结果` : folder.path.join(' / ')), h('span', { class: 'count' }, `${list.length} 个`), h('span', { class: 'spacer' }),
        !query && button('新建文件夹', async () => {
          const name = await promptDialog('新建文件夹', { placeholder: '文件夹名称' });
          if (name) { await createFolder(current, name); toastUndo(`已新建「${name}」`, ctx.refresh); ctx.refresh(); }
        }, { small: true, iconName: 'folderPlus' }),
        !query && !folder.isRoot && iconButton('more', '文件夹操作', e => menu(e.currentTarget, [
          { label: '重命名', icon: 'edit', run: async () => { const name = await promptDialog('重命名文件夹', { value: folder.title }); if (name) { await editBookmark(folder.id, { title: name }); ctx.refresh(); } } },
          { label: '整个隐藏', icon: 'eyeOff', run: () => hide([folder.id], tree.items.filter(i => i.path.length >= folder.path.length && folder.path.every((p, k) => i.path[k] === p)), ctx) },
          '-',
          { label: '删除文件夹', icon: 'trash', danger: true, run: async () => {
            if (folder.total && !(await confirmDialog('删除这个文件夹？', `「${folder.title}」和里面的 ${folder.total} 个书签会一起删除，可以撤销。`, { ok: '删除', danger: true }))) return;
            await removeNodes([folder.id], `删除文件夹「${folder.title}」`);
            current = folder.parentId;
            toastUndo('已删除', ctx.refresh);
            ctx.refresh();
          } }
        ]))),
      h('div', { class: 'pad' },
        subs.length ? h('div', { class: 'folder-grid' }, subs.map(f => dropTarget(h('button', { type: 'button', class: 'folder-card', onClick: () => { current = f.id; selected.clear(); drawTree(); draw(); } },
          h('span', { class: 'folder-face' }, h('span', { class: 'emoji' }, suggestIcon(f.title))),
          h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, plainTitle(f.title)), h('span', { class: 'row-sub' }, `${f.total} 个书签`)),
          h('span', { class: 'folder-peek' }, tree.items.filter(i => f.path.every((p, k) => i.path[k] === p)).slice(0, 5).map(i => favicon(i.url)))), f.id))) : null,
        list.map(row),
        !list.length && !subs.length && empty('bookmark', query ? '没有找到匹配的书签' : '这个文件夹是空的'))));
    drawBulk();
  };
  drawTree();
  draw();

  page.append(
    pageHead('书签', `${tree.items.length} 个书签，${tree.folders.filter(f => !f.isRoot).length} 个文件夹。拖到左侧文件夹即可移动`,
      button('更多', e => menu(e.currentTarget, [
        { label: '从其他浏览器导入', icon: 'upload', run: () => ctx.go('bookmarks?do=import') },
        { label: '导出为 HTML', icon: 'download', run: async () => download(`书签备份-${new Date().toISOString().slice(0, 10)}.html`, await exportHtml(), 'text/html') }
      ]), { iconName: 'more' }),
      button('美化书签栏', () => beautify(tree, ctx), { iconName: 'edit' }),
      button('体检', () => ctx.go('bookmarks?do=health'), { iconName: 'pulse' }),
      button(ai ? 'AI 整理' : '智能整理', () => ctx.go('bookmarks?do=organize'), { kind: 'primary', iconName: 'sparkles' })),
    h('div', { class: 'toolbar' }, searchBox('搜索全部书签', text => { query = text; selected.clear(); drawTree(); draw(); }), h('span', { class: 'spacer' }),
      segmented([['default', '默认顺序'], ['new', '最近收藏'], ['name', '按名称']], sort, value => { sort = value; draw(); }, '排序')),
    h('div', { class: 'split' }, treeHost, listHost), bulkHost);

  const refresh = debounce(() => { if (!selected.size && !query && !document.querySelector('.modal-overlay')) ctx.autoRefresh(); }, 600);
  const events = [chrome.bookmarks.onCreated, chrome.bookmarks.onRemoved, chrome.bookmarks.onMoved, chrome.bookmarks.onChanged];
  events.forEach(e => e.addListener(refresh));
  return () => events.forEach(e => e.removeListener(refresh));
}

const folderSelect = (tree, value, props = {}) => h('select', { class: 'input wide', ...props },
  tree.folders.map(f => h('option', { value: f.id, selected: f.id === value }, `${'　'.repeat(f.depth)}${f.title}`)));

async function moveDialog(items, tree, ctx) {
  const select = folderSelect(tree, items[0].parentId, { 'aria-label': '目标文件夹' });
  const target = await dialog({
    title: `移动 ${items.length} 个书签`, width: 400, body: h('div', { class: 'form' }, h('div', { class: 'form-label' }, '移到'), select),
    actions: [{ label: '取消' }, { label: '移动', kind: 'primary', run: async () => { await moveBookmarks(items.map(i => i.id), select.value); return select.value; } }]
  });
  if (target) { toastUndo(`已移到「${tree.byId.get(target).title}」`, ctx.refresh); ctx.refresh(); }
}

const folderIcon = (title, size) => (iconOfTitle(title) ? h('span', { class: 'emoji', style: { fontSize: `${size}px` } }, iconOfTitle(title)) : icon('folder', size + 1));

// 书签栏上的文件夹：配图标、缩短名字。Chrome 不能换文件夹图标，只能写进名字里
async function beautify(tree, ctx) {
  const folders = tree.folders.filter(f => f.parentId === tree.barId);
  if (!folders.length) return toast('书签栏上还没有文件夹', 'error');
  const entries = folders.map(f => ({ id: f.id, old: f.title, icon: suggestIcon(f.title), name: shortTitle(f.title) }));
  let style = 'both';
  const titleOf = e => ({ both: `${e.icon} ${e.name}`.trim(), icon: e.icon || e.name, text: e.name })[style];
  const strip = h('div', { class: 'bar-preview' });
  const paint = () => strip.replaceChildren(...entries.map(e => h('span', {}, icon('folder', 15), titleOf(e))));
  paint();
  const count = await dialog({
    title: '美化书签栏', width: 620,
    body: h('div', { class: 'form' },
      segmented([['both', '图标加名字'], ['icon', '只留图标'], ['text', '只留名字']], style, value => { style = value; paint(); }, '样式'),
      h('div', {}, h('div', { class: 'form-label', style: { marginBottom: '8px' } }, '预览'), strip),
      h('div', { class: 'hint' }, 'Chrome 不允许插件更换灰色的文件夹图标，所以图标加在名字前面。图标和名字都可以改，按 Win+句号 能选更多图标。'),
      h('div', { class: 'pick-list' }, entries.map(e => h('div', { class: 'row' },
        h('input', { class: 'input emoji-input', value: e.icon, 'aria-label': `${e.old} 的图标`, onInput: ev => { e.icon = ev.target.value.trim(); paint(); } }),
        h('input', { class: 'input', style: { flex: 1 }, value: e.name, 'aria-label': `${e.old} 的名字`, onInput: ev => { e.name = ev.target.value.trim(); paint(); } }),
        h('span', { class: 'row-meta' }, `原来：${e.old}`))))),
    actions: [{ label: '取消' }, { label: '应用', kind: 'primary', run: () => {
      if (entries.some(e => !titleOf(e))) throw new Error('有文件夹的名字是空的');
      return renameMany(entries.map(e => ({ id: e.id, title: titleOf(e) })), '美化书签栏');
    } }]
  });
  if (count) { toastUndo(`已美化 ${count} 个文件夹`, ctx.refresh); ctx.refresh(); }
  return undefined;
}

async function editDialog(item, ctx) {
  const title = h('input', { class: 'input wide', value: item.title, 'aria-label': '名称' });
  const url = h('input', { class: 'input wide', value: item.url, 'aria-label': '网址' });
  const done = await dialog({
    title: '修改书签', body: h('div', { class: 'form' }, h('div', { class: 'form-label' }, '名称'), title, h('div', { class: 'form-label' }, '网址'), url),
    actions: [{ label: '取消' }, { label: '保存', kind: 'primary', run: async () => {
      if (!URL.canParse(url.value.trim())) throw new Error('网址不完整，需要以 https:// 开头');
      await editBookmark(item.id, { title: title.value.trim(), url: url.value.trim() });
      return true;
    } }]
  });
  if (done) { toastUndo('已保存', ctx.refresh); ctx.refresh(); }
}

async function hide(ids, items, ctx) {
  if (!items.length) return toast('这个文件夹是空的，没有可隐藏的书签', 'error');
  const count = await hideDialog(ctx, items, { title: `隐藏 ${items.length} 个书签`, run: rules => send('vault.hideBookmarks', { ids, rules }) });
  if (count) { toastHidden(ctx, `已把 ${count} 个书签收进私密空间`); ctx.refresh(); }
  return undefined;
}

// ---------- AI 整理 ----------

async function organizeView(page, ctx) {
  const [tree, ai] = await Promise.all([readBookmarks(), hasAI()]);
  const abort = new AbortController();
  const back = () => ctx.go('bookmarks');
  const loose = tree.items.filter(i => i.parentId === tree.barId).length;
  let mode = 'tidy';
  const scope = h('select', { class: 'input', 'aria-label': '范围' }, h('option', { value: '' }, `全部书签（${tree.items.length} 个）`),
    loose ? h('option', { value: 'loose', selected: loose >= 6 }, `书签栏上散落的（${loose} 个）`) : null,
    tree.folders.filter(f => f.total && !f.isRoot).map(f => h('option', { value: f.id }, `${f.path.slice(1).join(' / ')}（${f.total} 个）`)));
  const note = h('textarea', { class: 'input wide', rows: 2, placeholder: '例如：按项目分；视频和图片工具放一起；政治类单独留着' });
  const choice = (value, title, text) => h('label', { class: 'choice' }, h('input', { type: 'radio', name: 'mode', value, checked: value === mode, onChange: () => { mode = value; } }), h('div', {}, h('b', {}, title), h('div', { class: 'hint' }, text)));
  const card = h('section', { class: 'card' });

  const setup = () => card.replaceChildren(
    h('div', { class: 'card-head' }, h('h2', { class: 'card-title' }, '怎么整理')),
    h('div', { class: 'card-body form' },
      h('div', {}, choice('tidy', '沿用我的文件夹', '只把散落的、放错的归位，文件夹结构不变。'), choice('redesign', '重新设计一套', '重新规划文件夹，合并意思重复的，再把书签放进去。')),
      h('div', { class: 'form-row' }, h('div', { class: 'form-label' }, '整理范围'), scope),
      ai && h('div', { class: 'form-label' }, '补充要求（可不填）'), ai && note,
      h('div', { class: 'hint' }, ai ? '会把书签的标题和网址（不含参数）发给你选择的 AI。私密内容不会发送。' : '还没有填 AI 密钥，将使用本地规则：只能认出常见网站。'),
      h('div', { style: { display: 'flex', justifyContent: 'flex-end' } }, button('生成方案', e => busy(e.currentTarget, run), { kind: 'primary', iconName: 'sparkles' }))));

  const run = async () => {
    const root = tree.byId.get(scope.value);
    const items = !scope.value ? tree.items : scope.value === 'loose' ? tree.items.filter(i => i.parentId === tree.barId)
      : tree.items.filter(i => root.path.every((p, k) => i.path[k] === p));
    const stage = h('div', {}, '准备中');
    const bar = h('div', {});
    card.replaceChildren(h('div', { class: 'loading' }, h('div', { class: 'spinner' }), stage, h('div', { class: 'progress', style: { width: '260px' } }, bar), button('取消', () => { abort.abort(); back(); }, { small: true })));
    try {
      const plan = await planBookmarks({ ...tree, items }, { mode, note: note.value, signal: abort.signal, onStage: text => { stage.textContent = text; },
        onProgress: (done, total) => { stage.textContent = `正在归类 ${done} / ${total}`; bar.style.width = `${done / total * 100}%`; } });
      preview(plan);
    } catch (error) {
      if (!abort.signal.aborted) { toast(error.message, 'error'); setup(); }
    }
  };

  const preview = plan => {
    if (!plan.moves.length) {
      card.replaceChildren(empty('check', `都在合适的位置，没有要移动的${plan.skipped ? `（跳过 ${plan.skipped} 个私密或特殊书签）` : ''}`, button('返回书签', back)));
      return;
    }
    const chosen = new Set(plan.moves);
    const cleanup = { on: mode === 'redesign' };
    const total = h('span', { class: 'count' });
    const body = h('div', { class: 'pad' });
    const count = () => { total.textContent = `将移动 ${chosen.size} 个，其余 ${plan.kept + plan.moves.length - chosen.size} 个不动`; };
    const paint = () => {
      const groups = plan.targets.map((target, index) => ({ target, moves: plan.moves.filter(m => m.targetIndex === index) })).filter(g => g.moves.length);
      body.replaceChildren(...groups.map(({ target, moves }) => h('div', { class: 'plan-group' },
        h('div', { class: 'plan-head' }, checkbox(moves.every(m => chosen.has(m)), on => { moves.forEach(m => (on ? chosen.add(m) : chosen.delete(m))); paint(); }, `全选 ${target.name}`),
          icon('folder', 16), target.name, target.newFolder && h('span', { class: 'badge' }, '新建'), h('span', { class: 'count' }, String(moves.length))),
        moves.map(move => h('div', { class: 'row', title: move.item.url },
          checkbox(chosen.has(move), on => { on ? chosen.add(move) : chosen.delete(move); count(); }, move.item.title), favicon(move.item.url),
          h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, move.item.title), h('div', { class: 'row-sub' }, `现在在 ${move.item.path.join(' / ')}`)),
          h('select', { class: 'input', 'aria-label': `${move.item.title} 的目标文件夹`, onChange: e => { move.targetIndex = Number(e.target.value); paint(); } },
            plan.targets.map((t, i) => h('option', { value: i, selected: i === move.targetIndex }, t.name))))))));
      count();
    };
    paint();
    card.replaceChildren(
      h('div', { class: 'card-head' }, h('div', {}, h('h2', { class: 'card-title' }, '整理方案'), h('p', { class: 'card-sub' }, '确认后才会移动，之后也能一键撤销。')), h('span', { class: 'spacer' }), button('重新选择', setup, { small: true })),
      body,
      h('div', { class: 'sticky-foot' }, total, h('span', { class: 'spacer' }),
        h('label', { class: 'form-check' }, checkbox(cleanup.on, on => { cleanup.on = on; }, '删除空文件夹'), '删掉腾空的文件夹'),
        button('应用方案', e => busy(e.currentTarget, async () => {
          if (!chosen.size) throw new Error('没有选中要移动的书签');
          const moved = await applyBookmarkPlan([...chosen].map(m => ({ id: m.item.id, ...(plan.targets[m.targetIndex].folderId ? { folderId: plan.targets[m.targetIndex].folderId } : { newFolder: plan.targets[m.targetIndex].newFolder }) })),
            { removeEmpty: cleanup.on, label: plan.usedAI ? 'AI 整理书签' : '智能整理书签' });
          toastUndo(`已整理 ${moved} 个书签`, back);
          back();
        }), { kind: 'primary' })));
  };

  setup();
  page.append(pageHead('整理书签', '先生成方案，你确认后才会动手', button('返回', back)), card);
  return () => abort.abort();
}

// ---------- 导入 ----------

async function importView(page, ctx) {
  const [tree, rules, ai, vault] = await Promise.all([readBookmarks(), loadRules(), hasAI(), send('vault.status')]);
  const abort = new AbortController();
  const card = h('section', { class: 'card' });
  const back = () => ctx.go('bookmarks');

  const file = h('input', { type: 'file', accept: '.html,.htm,.json', hidden: true, 'aria-label': '书签文件' });
  file.addEventListener('change', async () => { if (file.files[0]) await busy(null, async () => load(await file.files[0].text())); file.value = ''; });
  const start = () => card.replaceChildren(h('div', { class: 'card-body', style: { paddingTop: '24px' } },
    empty('upload', '选择书签文件。支持各种浏览器导出的 HTML，以及归页分好类的文件', button('选择文件', () => file.click(), { kind: 'primary' })), file));

  async function load(text) {
    const all = parseImport(text);
    const fresh = onlyNew(all, tree.items);
    const skipped = all.length - fresh.length;
    if (!fresh.length) { card.replaceChildren(empty('check', `文件里的 ${all.length} 个书签 Chrome 都有了，不用导入`, button('返回书签', back))); return; }

    // 已设为私密的网站直接进私密空间，这里只报数量，不列出来
    const hidden = fresh.filter(i => matchTrace(rules, i.url, i.title)).map(i => ({ ...i, known: true }));
    const open = fresh.filter(i => !matchTrace(rules, i.url, i.title));
    const flagged = open.filter(i => i.private);
    const normal = open.filter(i => !i.private);

    // 没分好类的，用 AI 或本地规则找一个合适的文件夹
    const unsorted = normal.filter(i => !i.folder);
    if (unsorted.length) {
      const stage = h('div', {}, '正在分类');
      card.replaceChildren(h('div', { class: 'loading' }, h('div', { class: 'spinner' }), stage));
      const items = unsorted.map((i, n) => ({ ...i, id: `new-${n}`, parentId: tree.barId, path: ['书签栏', ...i.path] }));
      const plan = await planBookmarks({ ...tree, items }, { signal: abort.signal, onProgress: (n, total) => { stage.textContent = `正在分类 ${n} / ${total}`; } });
      const byId = new Map(plan.moves.map(m => [m.item.id, plan.targets[m.targetIndex]]));
      unsorted.forEach((i, n) => {
        const target = byId.get(`new-${n}`);
        i.folder = target?.folderId ? tree.byId.get(target.folderId).path.slice(1).join('/') : target?.newFolder || '其他分类';
      });
    }
    preview({ normal, flagged, hidden, skipped, total: all.length });
  }

  function preview({ normal, flagged, hidden, skipped, total }) {
    // 名字只差图标的，算同一个文件夹
    const same = name => name.split('/').map(shortTitle).join('/');
    const current = tree.folders.filter(f => !f.isRoot).map(f => f.path.slice(1).join('/'));
    normal.forEach(i => { i.folder = current.find(name => same(name) === same(i.folder)) || i.folder; });
    const names = [...new Set([...current, ...normal.map(i => i.folder)])];
    const chosen = new Set([...normal, ...(vault.exists ? flagged : [])]);
    const note = h('span', { class: 'count' });
    const count = () => { note.textContent = `将导入 ${chosen.size + (vault.exists ? hidden.length : 0)} 个`; };
    const body = h('div', { class: 'pad' });
    const row = (item, control) => h('div', { class: 'row', title: item.url }, checkbox(chosen.has(item), on => { on ? chosen.add(item) : chosen.delete(item); count(); }, item.title), favicon(item.url),
      h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, item.title), h('div', { class: 'row-sub' }, hostOf(item.url) || item.url)), control);
    const group = (glyph, title, badge, list, control) => h('div', { class: 'plan-group' },
      h('div', { class: 'plan-head' }, checkbox(list.every(i => chosen.has(i)), on => { list.forEach(i => (on ? chosen.add(i) : chosen.delete(i))); paint(); }, `全选 ${title}`), glyph, title, badge && h('span', { class: 'badge' }, badge), h('span', { class: 'count' }, String(list.length))),
      list.map(item => row(item, control?.(item))));
    const paint = () => {
      body.replaceChildren(...names.map(name => [name, normal.filter(i => i.folder === name)]).filter(([, list]) => list.length).map(([name, list]) => group(
        folderIcon(name.split('/').pop(), 15), name.split('/').map(plainTitle).join(' / '), !current.includes(name) && '新建', list,
        item => h('select', { class: 'input', 'aria-label': `${item.title} 的文件夹`, onChange: e => { item.folder = e.target.value; paint(); } }, names.map(n => h('option', { value: n, selected: n === item.folder }, n))))),
      vault.exists && flagged.length ? group(icon('lock', 16), '收进私密空间', '', flagged, item => button('放到书签栏', () => { flagged.splice(flagged.indexOf(item), 1); normal.push(Object.assign(item, { folder: names.find(n => same(n) === '其他分类') || names[0] })); paint(); }, { small: true })) : '');
      count();
    };
    paint();
    card.replaceChildren(
      h('div', { class: 'card-head' }, h('div', {}, h('h2', { class: 'card-title' }, '导入预览'), h('p', { class: 'card-sub' }, [
        `文件里共 ${total} 个${skipped ? `，其中 ${skipped} 个已经有了，会跳过` : ''}。`,
        hidden.length ? (vault.exists ? `另有 ${hidden.length} 个属于你的私密网站，会直接收进私密空间。` : '') : '', '导入后可以一键撤销。'].join('')))),
      body,
      h('div', { class: 'sticky-foot' }, note, h('span', { class: 'spacer' }), button('取消', back), button('导入', e => busy(e.currentTarget, async () => {
        const secret = vault.exists ? [...hidden, ...flagged.filter(i => chosen.has(i))] : [];
        const { added, failed } = await importBookmarks(normal.filter(i => chosen.has(i)), '导入书签');
        if (secret.length) await send('vault.addMany', { items: secret });
        toastUndo(`已导入 ${added} 个书签${secret.length ? `，${secret.length} 个收进私密空间` : ''}${failed ? `，${failed} 个没成功` : ''}`, back);
        back();
      }), { kind: 'primary' })));
  }

  start();
  page.append(pageHead('导入书签', ai ? 'Chrome 里已有的会自动跳过，新的先分好类给你看' : '已有的会自动跳过。没填 AI 密钥时用本地规则分类', button('返回', back)), card);
  return () => abort.abort();
}

// ---------- 体检 ----------

async function healthView(page, ctx) {
  const tree = await readBookmarks();
  const abort = new AbortController();
  const dupes = findDuplicates(tree.items);
  const extra = dupes.flatMap(list => list.slice(1));
  const empties = findEmptyFolders(tree.folders);
  const done = text => { toastUndo(text, ctx.refresh); ctx.refresh(); };
  const itemRow = (item, note) => h('div', { class: 'row link', title: item.url, onClick: () => openUrl(item.url) }, favicon(item.url),
    h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, item.title), h('div', { class: 'row-sub' }, note)));

  const links = h('div', { class: 'card-body' });
  const linkIdle = () => links.replaceChildren(h('p', { class: 'card-sub' }, '逐个访问书签，找出已经打不开的。只有页面不存在或域名连不上才算失效；需要登录的不算。'),
    h('div', { style: { marginTop: '14px' } }, button(`检查 ${tree.items.length} 个书签`, checkAll, { iconName: 'pulse' })));
  async function checkAll() {
    const bar = h('div', {});
    const text = h('p', { class: 'card-sub', style: { marginBottom: '10px' } }, '正在检查');
    links.replaceChildren(text, h('div', { class: 'progress' }, bar));
    const { dead, total, offline } = await checkLinks(tree.items, { signal: abort.signal, onProgress: (n, all) => { text.textContent = `正在检查 ${n} / ${all}`; bar.style.width = `${n / all * 100}%`; } });
    if (abort.signal.aborted) return;
    if (offline) { linkIdle(); toast('大部分网站都连不上，可能是网络问题，这次结果不算数', 'error'); return; }
    if (!dead.length) { links.replaceChildren(empty('check', `${total} 个书签都能打开`)); return; }
    const chosen = new Set(dead.map(d => d.id));
    links.replaceChildren(h('p', { class: 'card-sub' }, `${dead.length} 个可能已失效，点开确认一下再删除：`),
      h('div', { style: { margin: '8px -12px' } }, dead.map(item => { const node = itemRow(item, `${item.why} · ${item.path.join(' / ')}`); node.prepend(checkbox(true, on => { on ? chosen.add(item.id) : chosen.delete(item.id); }, item.title)); return node; })),
      button('删除选中的', e => busy(e.currentTarget, async () => { if (chosen.size) { await removeNodes([...chosen], `删除 ${chosen.size} 个失效书签`); done(`已删除 ${chosen.size} 个`); } }), { kind: 'danger', iconName: 'trash' }));
  }
  linkIdle();

  page.append(pageHead('书签体检', '找出重复的、失效的和空的', button('返回', () => ctx.go('bookmarks'))),
    h('div', { class: 'stack' },
      h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { class: 'card-title' }, '重复书签'), h('span', { class: 'count' }, `${extra.length} 个`), h('span', { class: 'spacer' }),
        extra.length ? button('全部去重', e => busy(e.currentTarget, async () => { await removeNodes(extra.map(i => i.id), `删除 ${extra.length} 个重复书签`); done(`已删除 ${extra.length} 个重复书签`); }), { small: true, kind: 'primary' }) : null),
        h('div', { class: 'pad' }, dupes.length ? dupes.map(list => h('div', { class: 'plan-group' }, list.map((item, i) => itemRow(item, `${i ? '将删除' : '保留'} · ${item.path.join(' / ')}`)))) : empty('check', '没有重复的书签'))),
      h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { class: 'card-title' }, '失效链接')), links),
      h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', { class: 'card-title' }, '空文件夹'), h('span', { class: 'count' }, `${empties.length} 个`), h('span', { class: 'spacer' }),
        empties.length ? button('全部删除', e => busy(e.currentTarget, async () => { await removeNodes(empties.map(f => f.id), `删除 ${empties.length} 个空文件夹`); done(`已删除 ${empties.length} 个空文件夹`); }), { small: true }) : null),
        h('div', { class: 'pad' }, empties.length ? empties.map(f => h('div', { class: 'row' }, icon('folder', 18), h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, f.title), h('div', { class: 'row-sub' }, f.path.slice(0, -1).join(' / '))))) : empty('check', '没有空文件夹')))));
  return () => abort.abort();
}
