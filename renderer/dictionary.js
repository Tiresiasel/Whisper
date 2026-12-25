import { indexTerms, mentions } from './term-matches.js';
import {
  $, api, current, model, t, locale, esc, tool, icon, prefs, run, toast, menu, draft, confirmChange,
} from './ui.js';

export const automatic = (e) => e.source === 'auto' || e.original?.auto === true || e.original?.auto === 1;
const isMatch = (value, query) =>
  String(value || '')
    .toLocaleLowerCase()
    .includes(query.toLocaleLowerCase().trim());

export function createDictionary(ctx, reader) {
  const dict = { filter: 'all', query: '' };
  let selection = new Set(), visible = [], selecting = false, lastClicked, observer;
  const el = $('dictionary');
  let editor, busy = false, lookup, anchorItem, pendingRows = false, listTop = 0;
  let matchedIDs = new Set();
  function removeWords(ids) {
    if (!ids.length) return;
    const many = ids.length > 1;
    confirmChange(
      many
        ? t(`Delete ${ids.length} words?`, `删除 ${ids.length} 个词条？`)
        : t('Delete word?', '删除词条？'),
      many
        ? t('These words will be removed from your dictionary.', '所选词条将从词典中删除。')
        : current().dictionary.find((w) => w.id === ids[0])?.term,
      t('Delete', '删除'),
      async () => {
        await api.dictionaryDelete(many ? ids : ids[0]);
        selection.clear();
        selecting = false;
        await ctx.refresh();
      },
    );
  }
  function frequentRows(list) {
    selection.clear();
    lastClicked = null;
    visible = [];
    selectionBar();
    const rows = (current().frequentWords || []).filter((w) =>
      isMatch([w.term, ...w.apps].join(' '), dict.query),
    );
    if (!rows.length) {
      list.innerHTML = `<p class="empty">${dict.query ? t('No matching words', '没有找到匹配词条') : prefs().learnVisibleWords ? t('Recurring terms from dictation and reading appear here.', '听写和阅读中反复出现的词会显示在这里。') : t('Words you use in three dictations in the same app will appear here.', '在同一应用的三次听写中用过的词会显示在这里。')}</p>`;
      return;
    }
    list.innerHTML = rows
      .map((w) => {
        const label = w.savedId
          ? t('Saved', '已保存')
          : w.source === 'reading'
            ? t('From reading', '来自阅读')
            : w.source === 'correction'
              ? t('From an edit', '来自修订')
              : t('Frequent', '常用');
        const title = esc(w.term);
        const apps = esc(w.apps.join(', '));
        const count = w.readingCount
          ? t(w.count + ' sightings', w.count + ' 次出现')
          : t(w.count === 1 ? '1 dictation' : w.count + ' dictations', w.count + ' 次听写');
        return `<div class="frequent-row" data-frequent="${esc(w.id)}">
        <div class="frequent-word"><span class="ellipsis" dir="auto" data-tip="${title}">${title}</span>
        <small class="muted ellipsis" title="${apps}">${label} · ${count} · ${apps}</small></div>
        ${
          w.savedId
            ? tool('pencil', t('Edit saved word', '编辑已保存词条'), 'data-edit-saved')
            : `<button data-save-word="${esc(w.id)}" class="soft">${t('Add to dictionary', '存入词典')}</button>${tool('x', t('Forget word', '忘记此词'), `data-forget="${esc(w.id)}"`)}`
        }
      </div>`;
      })
      .join('');
  }
  function actOnFrequent(e, id) {
    const word = current().frequentWords?.find((w) => w.id === id);
    if (!word) return;
    if (e.target.closest('[data-edit-saved]'))
      return wordForm(current().dictionary.find((w) => w.id === word.savedId));
    if (e.target.closest('[data-forget]'))
      return confirmChange(t('Forget this word?', '忘记此词？'), word.term, t('Forget', '忘记'), async () => {
        await api.forgetFrequent(id);
        await ctx.refresh();
      });
    const button = e.target.closest('[data-save-word]');
    if (button)
      return run(async () => {
        button.disabled = true;
        try {
          await api.dictionaryAdd([{ term: word.term, aliases: [] }]);
          await ctx.refresh();
        } finally {
          button.disabled = false;
        }
      });
  }
  function selectionBar() {
    const bar = $('selectionBar');
    if (!bar) return;
    bar.hidden = !selecting;
    $('dictionaryList').classList.toggle('selecting', selecting);
    if (!selecting) return;
    bar.innerHTML = `<input type="checkbox" id="checkAll" aria-label="${t('Select filtered words', '全选筛选结果')}">
      <span class="grow">${selection.size} ${t('selected', '项已选')}</span>
      <button class="danger" id="removeSelected" ${selection.size ? '' : 'disabled'}>${t('Delete', '删除')}</button>
      <button id="clearSelected">${t('Cancel', '取消')}</button>`;
    const all = $('checkAll');
    all.checked = !!selection.size && selection.size === visible.length;
    all.disabled = !visible.length;
    all.indeterminate = !!selection.size && !all.checked;
    all.onchange = () => {
      selection = new Set(all.checked ? visible.map((v) => v.id) : []);
      syncChecked();
      $('checkAll').focus({ preventScroll: true });
    };
    $('removeSelected').onclick = () => removeWords([...selection]);
    $('clearSelected').onclick = endSelection;
  }
  function endSelection() {
    selecting = false;
    lastClicked = null;
    selection.clear();
    syncChecked();
    $('wordOptions').focus({ preventScroll: true });
  }
  function syncChecked() {
    el.querySelectorAll('[data-check]').forEach((box) => {
      box.checked = selection.has(box.dataset.check);
      box.closest('.word').classList.toggle('checked', box.checked);
    });
    selectionBar();
  }
  function wordRows(reset = false) {
    const list = $('dictionaryList');
    if (!list) return;
    observer?.disconnect();
    if (dict.filter === 'frequent') return frequentRows(list);
    const oldTop = reset ? 0 : list.scrollTop;
    const matches = current().dictionary.filter((w) =>
      (dict.filter === 'all' || automatic(w) === (dict.filter === 'auto')) &&
      (!dict.query || isMatch([w.term, ...(w.aliases || [])].join(' '), dict.query)),
    );
    const ids = matchedIDs;
    const here = matches.filter((w) => ids.has(w.id));
    visible = [...here, ...matches.filter((w) => !ids.has(w.id))];
    if (selection.size) {
      const keep = new Set(visible.map((v) => v.id));
      selection = new Set([...selection].filter((id) => keep.has(id)));
    }
    lastClicked = null;
    list.replaceChildren();
    let offset = 0;
    const heading = (title, count) => `<h3 class="pane-label">${title} · ${count.toLocaleString(locale())}
      ${offset === 0 ? `<span>${t('Misheard as', '常见误识别')}</span>` : ''}</h3>`;
    const append = () => {
      const group = visible.slice(offset, offset + 250);
      const chunk = group.map((w) => {
        const id = esc(w.id), term = esc(w.term), aliases = esc((w.aliases || []).join(', '));
        let head = '';
        if (!offset && here.length) head = heading(t('In this entry', '本条记录'), here.length);
        if (offset === here.length) head = heading(here.length ? t('Other words', '其他词条') : t('Words', '词条'), visible.length - here.length);
        offset++;
        return `${head}<div class="word ${selection.has(w.id) ? 'checked' : ''}" data-word="${id}">
          <input type="checkbox" data-check="${id}" aria-label="${t('Select', '选择')} ${term}" ${selection.has(w.id) ? 'checked' : ''}>
          <button class="term" data-edit-word="${id}" data-tip="${aliases ? aliases + ' → ' : ''}${term}">
            <span class="ellipsis" dir="auto">${term}</span>
            <span class="word-aliases ellipsis" dir="auto">${aliases}</span>${icon('chevron-right')}
          </button></div>`;
      }).join('');
      list.insertAdjacentHTML('beforeend', chunk);
      observer?.disconnect();
      if (offset < visible.length) observer.observe(list.lastElementChild);
    };
    const watcher = new IntersectionObserver((entries) => {
      if (watcher === observer && entries[0]?.isIntersecting && list.isConnected) append();
    }, { root: list, rootMargin: '280px' });
    observer = watcher;
    if (visible.length) {
      do { append(); } while (offset < visible.length && list.scrollHeight < oldTop + list.clientHeight);
      list.scrollTop = oldTop;
    } else list.innerHTML = `<p class="empty">${dict.query ? t('No matching words', '没有匹配的词条') : t('No words yet', '暂无词条')}</p>`;
    selectionBar();
  }
  function actOnRow(e) {
    const frequent = e.target.closest('[data-frequent]');
    if (frequent) return actOnFrequent(e, frequent.dataset.frequent);
    const row = e.target.closest('[data-word]');
    if (!row) return;
    const id = row.dataset.word;
    if (!selecting) return wordForm(current().dictionary.find(w => w.id === id));
    const checked = e.target.matches('[data-check]') ? e.target.checked : !selection.has(id);
    const index = visible.findIndex((w) => w.id === id);
    const [start, end] = e.shiftKey && lastClicked !== null
      ? [Math.min(index, lastClicked), Math.max(index, lastClicked)] : [index, index];
    for (const w of visible.slice(start, end + 1)) checked ? selection.add(w.id) : selection.delete(w.id);
    lastClicked = index;
    syncChecked();
  }
  async function importWords() {
    const result = await api.dictionaryImport();
    if (!result) return;
    const keepDraft = editor?.dirty;
    if (editor && !keepDraft) {
      editor = undefined;
      draft(false, 'word');
    }
    selection.clear();
    selecting = false;
    dict.filter = 'all';
    dict.query = '';
    await ctx.refresh();
    if (!keepDraft) renderList();
    toast(t(`${result.added} added · ${result.skipped} skipped`, `已导入 ${result.added} 条，跳过 ${result.skipped} 条`));
  }
  function filterOptions() {
    const frequent = prefs().learnFrequentWords !== false && prefs().retentionDays !== -1;
    return [
      ['all', t('All', '全部')], ['manual', t('Manual', '手动添加')], ['auto', t('Auto-added', '自动添加')],
      ...(frequent ? [['frequent', t('Frequent', '常用词')]] : []),
    ];
  }
  function setFilter(id) {
    dict.filter = id;
    selecting = false;
    selection.clear();
    renderList();
    $('wordOptions').focus({ preventScroll: true });
  }
  function options(anchor) {
    menu(anchor, [
      ...filterOptions().map(([id, label]) => ({
        label, checked: dict.filter === id, attr: `data-filter="${id}"`, action: () => setFilter(id),
      })),
      null,
      { label: t('Select words', '批量选择'), icon: 'check', attr: 'id="selectWords"',
        disabled: !visible.length || dict.filter === 'frequent',
        action: () => { selecting = true; selectionBar(); $('checkAll').focus(); } },
      { label: t('Import dictionary', '导入词典'), icon: 'upload', attr: 'id="importWords"', action: importWords },
      { label: t('Export dictionary', '导出词典'), icon: 'download', attr: 'id="exportDictionary"',
        action: async () => { if (await api.dictionaryExport()) toast(t('Dictionary exported', '已导出词典')); } },
    ]);
  }
  function renderList() {
    observer?.disconnect();
    const label = filterOptions().find(([id]) => id === dict.filter)?.[1];
    if (!label) dict.filter = 'all';
    const placeholder = t('Word or alias', '搜索词条或别名');
    el.innerHTML = `<div class="history-filters">
      <div class="dictionary-finder">
        <div class="history-search">${icon('search')}
          <input type="search" id="dictionarySearch" value="${esc(dict.query)}" placeholder="${placeholder}" aria-label="${placeholder}">
          ${tool('sliders-horizontal', t('Filter and manage words', '筛选与管理词条'), `id="wordOptions" aria-haspopup="menu" aria-pressed="${dict.filter !== 'all'}"`)}
        </div>
        ${tool('plus', t('Add word', '新增词条'), 'id="newWord"')}
      </div>
      ${dict.filter !== 'all' ? `<button class="filter-chip" id="wordFilterChip">${label}${icon('x')}</button>` : ''}
    </div><div id="selectionBar" hidden></div><div id="dictionaryList"></div>`;
    const field = $('dictionarySearch');
    field.oninput = () => {
      dict.query = field.value;
      wordRows(true);
    };
    field.onkeydown = (e) => {
      if (e.isComposing) return;
      if (e.key === 'Escape' && field.value) {
        e.preventDefault();
        field.value = dict.query = '';
        wordRows(true);
      } else if (['Enter', 'ArrowDown'].includes(e.key)) {
        e.preventDefault();
        $('dictionaryList').querySelector('button')?.focus();
      }
    };
    $('wordOptions').onclick = (e) => options(e.currentTarget);
    if ($('wordFilterChip')) $('wordFilterChip').onclick = () => setFilter('all');
    $('newWord').onclick = () => wordForm();
    const list = $('dictionaryList');
    list.onclick = actOnRow;
    list.onpointerover = list.onfocusin = (e) => emphasize(e.target.closest('[data-word]')?.dataset.word);
    list.onpointerleave = list.onfocusout = () => emphasize();
    list.onkeydown = (e) => {
      if (!['ArrowDown','ArrowUp'].includes(e.key)) return;
      const buttons = [...list.querySelectorAll('button.term')];
      const i = buttons.indexOf(e.target);
      if (i === -1) return;
      e.preventDefault();
      buttons[i + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
    };
    wordRows();
  }

  function emphasize(id) {
    for (const mark of document.querySelectorAll('#historyText mark'))
      mark.classList.toggle('active', mark.dataset.match === (id || editor?.word?.id));
  }
  // Annotate the current transcript only. Keep the original characters,
  // line breaks, scroll offsets and text returned by Copy unchanged.
  function highlight() {
    if (model.page !== 'dictionary') {
      for (const node of document.querySelectorAll('#historyText .transcript:has(mark)'))
        node.textContent = node.textContent;
      return;
    }
    lookup ??= indexTerms(current().dictionary);
    matchedIDs = new Set();
    const item = reader.chosen();
    const byText = new Map();
    for (const text of [item?.text, item?.transcript]) {
      if (!text || byText.has(text)) continue;
      const hits = lookup(text);
      for (const hit of hits) matchedIDs.add(hit.id);
      byText.set(text, hits);
    }
    for (const node of document.querySelectorAll('#historyText .transcript')) {
      const text = node.textContent;
      const hits = byText.get(text) || [];
      let start = 0, html = '';
      for (const hit of hits) {
        html += esc(text.slice(start, hit.start)) + `<mark data-match="${esc(hit.id)}">${esc(text.slice(hit.start, hit.end))}</mark>`;
        start = hit.end;
      }
      node.innerHTML = html + esc(text.slice(start));
    }
    emphasize();
  }
  function updateDraft() {
    if (!editor) return;
    editor.dirty = editor.term !== (editor.word?.term ?? editor.initial) ||
      editor.aliases !== (editor.word?.aliases || []).join(' | ');
    draft(editor.dirty, 'word');
    const from = editor.aliases.split('|')[0].trim(), to = editor.term.trim();
    $('wordExample').textContent = from && to ? from + ' → ' + to
      : t('Applies to future dictations only.', '仅用于之后的听写，原记录不变。');
  }
  function closeEditor(restoreFocus = true) {
    if (busy) return;
    const id = editor?.word?.id;
    editor = undefined;
    draft(false, 'word');
    emphasize();
    renderList();
    $('dictionaryList').scrollTop = listTop;
    if (restoreFocus && model.page === 'dictionary') {
      const target = id && el.querySelector(`[data-edit-word="${CSS.escape(id)}"]`);
      (target || $('newWord')).focus({ preventScroll: true });
    }
  }
  function cancelEdit() {
    if (busy) return;
    if (!editor?.dirty) return closeEditor();
    confirmChange(t('Discard changes?', '放弃修改？'),
      t('Your edits to this word will be lost.', '尚未保存的词条修改会丢失。'),
      t('Discard', '放弃修改'), closeEditor);
  }
  function wordForm(word, initial = '') {
    if (busy) return;
    if (editor && editor.word?.id === word?.id && editor.initial === initial) {
      $('newTerm').focus();
      return;
    }
    if (editor?.dirty) {
      confirmChange(t('Switch words?', '切换词条？'),
        t('Your current edits will be lost.', '当前词条的修改尚未保存。'),
        t('Discard edits', '放弃修改'), () => { editor = undefined; wordForm(word, initial); });
      return;
    }
    if (selecting) endSelection();
    if ($('dictionaryList')) listTop = $('dictionaryList').scrollTop;
    editor = { word, initial, term: word?.term ?? initial, aliases: (word?.aliases || []).join(' | '), dirty: false };
    renderEditor();
    const field = word || initial ? $('newAliases') : $('newTerm');
    field.focus({ preventScroll: true });
  }
  function renderMentions() {
    if (!editor?.word || !$('wordMentions')) return;
    const rows = mentions(editor.word, current().history);
    $('mentionCount').textContent = t('Mentions', '出现过的记录') + ' · ' + rows.length.toLocaleString(locale());
    $('mentionCount').hidden = !rows.length;
    reader.related($('wordMentions'), rows, true);
  }
  function setBusy(flag) {
    busy = flag;
    const form = $('wordForm');
    if (!form) return;
    form.setAttribute('aria-busy', String(flag));
    form.querySelectorAll('input,button').forEach((node) => node.disabled = flag);
  }
  async function perform(action) {
    if (busy) return;
    setBusy(true);
    $('wordError').hidden = true;
    try {
      await run(action, (error) => {
        if (!$('wordError')) return toast(error);
        $('wordError').textContent = error;
        $('wordError').hidden = false;
        if (model.page === 'dictionary') $('wordError').scrollIntoView({ block: 'nearest' });
      });
    } finally {
      setBusy(false);
    }
  }
  async function saveWord() {
    const { word } = editor;
    const term = editor.term.trim();
    if (!term) throw Error(t('Enter a word.', '请输入词条。'));
    const aliases = editor.aliases.split('|').map(a => a.trim()).filter(Boolean);
    if (aliases.some((a) => a.length > 500))
      throw Error(t('Keep each alias under 501 characters.', '每个别名最多 500 个字符。'));
    if (current().dictionary.some((item) => item.term === term && item.id !== word?.id))
      throw Error(t('This word is already in your dictionary.', '词条已存在。'));
    if (word) await api.dictionaryUpdate(word.id, { term, aliases });
    else await api.dictionaryAdd([{ term, aliases }]);
    if (!word) {
      dict.query = '';
      dict.filter = 'all';
      listTop = 0;
    }
    await ctx.refresh();
    setBusy(false);
    closeEditor();
    toast(t('Saved to dictionary', '已存入词典'));
  }
  function renderEditor() {
    observer?.disconnect();
    const { word } = editor;
    const title = word ? t('Edit word', '编辑词条') : t('Add word', '新增词条');
    el.innerHTML = `<div id="wordEditor">
      <form id="wordForm">
        <header>
          <button type="button" id="wordBack">${icon('chevron-left')}${t('Words', '词典')}</button>
          <h3>${title}</h3><small>${!word ? '' : automatic(word) ? t('Auto', '自动添加') : t('Manual', '手动添加')}</small>
        </header>
        <label>${t('Correct spelling', '正确写法')}<input id="newTerm" maxlength="500" value="${esc(editor.term)}"
          placeholder="${t('Enter a word', '输入词条')}" autocomplete="off" spellcheck="false"></label>
        <label>${t('Often misheard as', '常见误识别')}<input id="newAliases" value="${esc(editor.aliases)}"
          placeholder="${t('Optional · Separate with |', '可选，多个写法用 | 分隔')}" autocomplete="off" spellcheck="false"></label>
        <p id="wordExample" class="muted"></p>
        <p id="wordError" class="error" role="alert" hidden></p>
        <div class="row">
          ${word ? tool('trash-2', t('Delete word', '删除词条'), `data-delete-word="${esc(word.id)}"`)
            : `<button type="button" id="importDictionary" data-tip="CSV · JSON · TSV · TXT">${icon('upload')}${t('Import', '导入文件')}</button>`}
          <span class="grow"></span>
          <button type="button" id="cancelWord">${t('Cancel', '取消')}</button>
          <button type="submit" id="saveWord" class="primary">${t('Save', '保存')}</button>
        </div>
      </form>
      <h3 class="pane-label" id="mentionCount" hidden></h3><div id="wordMentions"></div>
    </div>`;
    const form = $('wordForm');
    form.oninput = () => {
      editor.term = $('newTerm').value;
      editor.aliases = $('newAliases').value;
      $('wordError').hidden = true;
      updateDraft();
    };
    form.onsubmit = (e) => { e.preventDefault(); perform(saveWord); };
    $('wordBack').onclick = $('cancelWord').onclick = cancelEdit;
    if (word) form.querySelector('[data-delete-word]').onclick = () => removeWords([word.id]);
    else $('importDictionary').onclick = () => perform(importWords);
    updateDraft();
    setBusy(busy);
    renderMentions();
    emphasize();
  }
  function find(phrase) {
    if (!phrase) return;
    const hits = (lookup ??= indexTerms(current().dictionary))(phrase);
    if (hits.length !== 1 || hits[0].start !== 0 || hits[0].end !== phrase.length) return;
    return current().dictionary.find(w => w.id === hits[0].id);
  }
  function openMatch(id) {
    const word = current().dictionary.find((w) => w.id === id);
    if (word) wordForm(word);
  }
  function sync({ language, historyChanged, wordsChanged, frequentChanged, difference } = {}) {
    if (wordsChanged) lookup = undefined;
    if (editor?.word && wordsChanged && !busy) {
      const word = current().dictionary.find(w => w.id === editor.word.id);
      if (!word) {
        draft(false, 'word');
        editor = undefined;
        el.replaceChildren();
      }
    }
    const item = reader.chosen();
    const changedEntry = anchorItem !== item?.id;
    anchorItem = item?.id;
    pendingRows ||= historyChanged || wordsChanged || frequentChanged || difference || language || changedEntry;
    if (model.page !== 'dictionary') {
      highlight();
      if (historyChanged || wordsChanged || language || frequentChanged || difference) {
        observer?.disconnect();
        if ($('dictionaryList')) listTop = $('dictionaryList').scrollTop;
        el.replaceChildren();
      }
      return;
    }
    highlight();
    if (editor) {
      if (language || !$('wordForm')) renderEditor();
      else if (historyChanged) renderMentions();
    } else if (!$('dictionaryList') || language || !filterOptions().some(([id]) => id === dict.filter)) {
      const top = $('dictionaryList')?.scrollTop ?? listTop;
      renderList();
      $('dictionaryList').scrollTop = top;
    } else if (pendingRows) wordRows();
    pendingRows = false;
  }
  return {
    switchPane: sync,
    updated: sync,
    highlight,
    openMatch,
    find,
    openSelection(initial) {
      ctx.navigate('dictionary');
      const existing = find(initial);
      wordForm(existing || undefined, existing ? '' : initial);
    },
    escape() {
      if (model.page !== 'dictionary') return false;
      if (editor) cancelEdit();
      else if (selecting) endSelection();
      else return false;
      return true;
    },
    search() {
      if (editor) {
        if (editor.dirty || busy) return $('newTerm').focus();
        closeEditor(false);
      }
      $('dictionarySearch')?.focus();
      $('dictionarySearch')?.select();
    },
  };
}
