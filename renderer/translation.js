import { $, t, icon, draft, prefs, esc, tool, dialog, actions, opts, locale } from './ui.js';
import { languages, languageLabel, regionalOptions } from './languages.js';

export const label = (name) => languageLabel(name, locale());
export const targetTitle = () =>
  prefs().translationOutput === 'bilingual'
    ? [prefs().targetLanguage, prefs().secondaryTargetLanguage].map(label).join(' + ')
    : label(prefs().targetLanguage);

export function editTargets(ctx) {
  const s = prefs(),
    selected = [...s.translationTargets];
  let chosen = s.targetLanguage,
    second = s.secondaryTargetLanguage,
    dragging = '';
  const all = languages.map(([id]) => [id, label(id)]);
  dialog({
    title: t('Translation targets', '翻译目标语言'),
    className: 'targets-dialog',
    body: `<p class="muted">${t('Choose up to 3 languages. Drag to reorder.', '最多选择 3 种语言。拖动调整顺序。')}</p>
      <div id="selectedTargets"></div>
      <label class="switch-row">${t('Bilingual output', '双语输出')}<input role="switch" type="checkbox" id="translationOutput" ${s.translationOutput === 'bilingual' ? 'checked' : ''}></label>
      <div id="secondRow"><label for="secondaryTargetLanguage">${t('Second language', '第二种语言')}</label>
      <span class="select"><select id="secondaryTargetLanguage"></select>${icon('chevron-down')}</span></div>
      <input id="findTarget" type="search" placeholder="${t('Search languages', '搜索语言')}" aria-label="${t('Search languages', '搜索语言')}">
      <div id="languageList" role="group" aria-label="${t('Available languages', '可选语言')}"></div>`,
    actions: actions(t('Done', '完成')),
    focus: '#findTarget',
    mount() {
      const selectedBox = $('selectedTargets'),
        list = $('languageList'),
        search = $('findTarget'),
        other = $('secondaryTargetLanguage'),
        bilingual = $('translationOutput');
      function renderList() {
        const key = search.value.trim().toLowerCase();
        const matches = languages.filter(([id, text]) => (id + ' ' + text).toLowerCase().includes(key));
        list.innerHTML =
          matches
            .map(
              ([id, local]) =>
                `<button type="button" data-language="${esc(id)}" aria-pressed="${selected.includes(id)}" ${!selected.includes(id) && selected.length >= 3 ? 'disabled' : ''}>${esc(label(id))}${selected.includes(id) ? icon('check') : ''}</button>`,
            )
            .join('') || `<p class="empty">${t('No results', '未找到结果')}</p>`;
      }
      function refresh() {
        if (!selected.includes(chosen)) chosen = selected[0];
        if (chosen === second)
          second = selected.find((l) => l !== chosen) || all.find(([id]) => id !== chosen)[0];
        selectedBox.innerHTML = selected
          .map(
            (
              id,
              i,
            ) => `<div class="target-row" draggable="true" data-idx="${i}">${icon('grip-vertical')}<button type="button" data-choose aria-pressed="${id === chosen}">${esc(label(id))}${id === chosen ? icon('check') : ''}</button>
          ${i ? tool('arrow-up', t('Move up', '上移'), 'data-up') : ''}
          ${selected.length > 1 ? tool('x', t('Remove', '移除'), 'data-remove') : ''}</div>`,
          )
          .join('');
        other.innerHTML = opts(
          all.filter(([id]) => id !== chosen),
          second,
        );
        $('secondRow').hidden = !bilingual.checked;
        renderList();
      }
      function move(i, j) {
        if (i === j || i < 0 || j < 0) return;
        draft();
        const [item] = selected.splice(i, 1);
        selected.splice(j, 0, item);
        refresh();
      }
      selectedBox.onclick = (e) => {
        const button = e.target.closest('button');
        if (!button) return;
        draft();
        const i = Number(button.closest('[data-idx]').dataset.idx);
        if (button.hasAttribute('data-up')) return move(i, i - 1);
        if (button.hasAttribute('data-remove') && selected.length > 1) selected.splice(i, 1);
        if (button.hasAttribute('data-choose')) chosen = selected[i];
        refresh();
      };
      selectedBox.ondragstart = (e) => {
        dragging = e.target.closest('[data-idx]')?.dataset.idx ?? '';
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', dragging);
      };
      selectedBox.ondragover = (e) => {
        if (dragging !== '') e.preventDefault();
      };
      selectedBox.ondrop = (e) => {
        e.preventDefault();
        const dest = e.target.closest('[data-idx]')?.dataset.idx;
        if (dest !== undefined && dragging !== '') move(Number(dragging), Number(dest));
        dragging = '';
      };
      selectedBox.ondragend = () => {
        dragging = '';
      };
      list.onclick = (e) => {
        const target = e.target.closest('button')?.dataset.language;
        if (!target) return;
        draft();
        if (selected.includes(target)) {
          if (selected.length === 1) return;
          selected.splice(selected.indexOf(target), 1);
        } else if (selected.length < 3) {
          selected.push(target);
          chosen = target;
        }
        refresh();
      };
      other.onchange = () => (second = other.value);
      bilingual.onchange = refresh;
      search.oninput = renderList;
      search.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          list.querySelector('button:enabled')?.click();
        }
      };
      refresh();
    },
    complete: () =>
      ctx.save({
        translationTargets: selected,
        targetLanguage: chosen,
        translationOutput: $('translationOutput').checked ? 'bilingual' : 'single',
        secondaryTargetLanguage: second,
      }),
  });
}
export function editVariants(ctx) {
  const variants = { ...prefs().languageVariants };
  dialog({
    title: t('Language variants', '语言变体'),
    body: `<div class="variants">${regionalOptions.map(([id, items], i) => `<label>${esc(label(id === 'Chinese' ? 'Chinese (Simplified)' : id))}<span class="select"><select id="variant-${i}">${opts([['', t('Automatic', '自动')], ...items], variants[id] || '')}</select>${icon('chevron-down')}</span></label>`).join('')}</div>`,
    actions: actions(t('Done', '完成')),
    complete: () =>
      ctx.save({
        languageVariants: Object.fromEntries(
          regionalOptions.map(([id], i) => [id, $('variant-' + i).value]).filter(([, v]) => v),
        ),
      }),
  });
}
