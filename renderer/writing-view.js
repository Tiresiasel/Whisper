import { current, prefs, esc, icon, t } from './ui.js';
import { styleLabel, writingAdjustments, writingLimit } from '../src/writing-styles.mjs';
import { writingSamples } from '../src/writing-samples.mjs';
import { textProviders } from '../src/text-providers.mjs';

export const language = () => prefs().interfaceLanguage;
export const label = (v) => styleLabel(v, language())[0];
export function output(v, sample) {
  if (v.type === 'preset') return writingSamples[language()][sample][v.preset];
  return v.language === language() ? v.examples?.[sample] : '';
}

export const same = (a, b) => a?.prompt === b?.prompt && a?.type === b?.type;
const name = (s, id = s.scope) => (id ? s.apps.get(id)?.name || id : t('General', '通用'));
const back = () => icon('chevron-left');
const disabled = (condition) => (condition ? 'disabled' : '');
const swap = () =>
  `<button id="w-example" class="w-subtle">${icon('refresh-cw')}${t('Next sample', '换个示例')}</button>`;

function mark(s, id) {
  const image = s.apps.get(id)?.image;
  if (image) return `<img alt="" src="${esc(image)}">`;
  return `<span class="w-symbol">${icon(id ? 'file-text' : 'sliders-horizontal')}</span>`;
}

function appRow(s, id) {
  return `<button class="w-app" data-wto="${esc(id)}" aria-current="${s.scope === id ? 'page' : 'false'}">
    ${mark(s, id)}<span class="ellipsis">${esc(name(s, id))}</span>
    ${id && s.profiles.apps[id] ? `<small>${t('Custom', '独立')}</small>` : ''}</button>`;
}

function modelFooter() {
  const { textProvider: provider, apiTextModel, textModel, cleanup, cleanupLevel } = prefs();
  const ready =
    provider === 'api'
      ? current().hasKey
      : provider === 'chatgpt'
        ? current().session?.sharing
        : current().providerKeys?.[provider];
  const model =
    provider === 'api'
      ? apiTextModel === 'auto'
        ? t('OpenAI · Auto', 'OpenAI · 自动')
        : apiTextModel
      : provider === 'chatgpt'
        ? textModel || 'ChatGPT'
        : textProviders[provider]?.label;
  const help = !ready
    ? t('Connect to generate and refine styles.', '连接文字服务后可生成和微调。')
    : !cleanup
      ? t('Enable text editing to apply this style.', '开启文字整理后，写法才会生效。')
      : cleanupLevel === 'light'
        ? t('Proofreading applies formatting only.', '轻度校对仅应用排版偏好。')
        : t(
            'The model receives examples and preferences. Saved instructions are used for dictation.',
            '模型接收示例和写作要求。保存后，听写时会发送所选指令。',
          );
  return `<div class="w-model">
    <button id="w-provider" data-target="${ready ? 'models' : 'account'}">${icon('sparkles')}
      <span class="ellipsis">${esc(ready ? model : t('Connect a service', '连接文字服务'))}</span>${icon('chevron-right')}</button>
    <p>${help}</p></div>`;
}

function nav(s) {
  return `<aside class="w-nav">
    <div class="w-drag"><button class="w-subtle" id="w-exit">${back()}${t('Back', '返回')}</button></div>
    <h2>${t('Writing style', '写作偏好')}</h2>
    <nav aria-label="${t('Scope', '配置范围')}">
      ${appRow(s, '')}<div class="w-navlabel">${t('Applications', '按应用')}</div>
      ${Array.from(s.apps.keys(), (id) => appRow(s, id)).join('')}
      <button id="w-add">${icon('plus')}${t('Add app', '添加应用')}</button>
    </nav>
    ${modelFooter()}
  </aside>`;
}

function heading(s) {
  const app = !!s.scope;
  const status = !app
    ? t('For apps without their own style', '未单独设置的应用都使用这份偏好')
    : s.own
      ? t('Customized', '独立设置')
      : t('Follows General', '跟随通用');
  return `<header class="w-apphead">
    <div class="w-heading">${mark(s, s.scope)}<h1 class="ellipsis" title="${esc(name(s))}">${esc(name(s))}</h1></div>
    <span class="w-inherit">${status}</span><span class="w-spacer"></span>
    ${
      s.page === 'pick' && s.own
        ? `<button class="w-subtle" id="w-reset">${icon('rotate-cw')}${
            app ? t('Use General', '恢复通用') : t('Reset', '恢复默认')
          }</button>`
        : ''
    }
    ${
      s.page === 'pick'
        ? `<button class="w-subtle" id="w-advanced" title="${t('Edit prompt directly', '直接编辑 Prompt')}">
      ${icon('pen-line')}${t('Edit prompt', '编辑指令')}</button>`
        : ''
    }
  </header>`;
}

function choice(s, version, i) {
  const [title, summary] = styleLabel(version, language());
  const selected = same(version, s.chosen);
  const stamp = same(version, s.active) ? t('Current', '当前') : selected ? t('Preview', '试选') : '';
  const copy = output(version, s.sample);
  return `<button class="w-choice" type="button" role="radio" data-wselect="${i}" aria-checked="${selected}"
    tabindex="${selected ? 0 : -1}">
    <span class="w-dot">${selected ? icon('check') : ''}</span>
    <span class="w-example-txt">
      <span class="w-name"><strong>${esc(title)}</strong><span>${esc(summary)}</span>${stamp ? `<small>${stamp}</small>` : ''}</span>
      ${
        copy
          ? `<span class="w-copy">${esc(copy)}</span>`
          : `<span class="w-unseen">${t('Preview this version with your model.', '可通过所选模型预览这版。')}</span>`
      }
    </span></button>`;
}

function compare(s) {
  return `<section class="w-source">
      <div class="w-section"><h3>${icon('mic')}${t('Dictation sample', '原始口述')}</h3>${swap()}</div>
      <p>${esc(writingSamples[language()][s.sample].raw)}</p>
    </section>
    <div class="w-section w-options">
      <h3>${t('Choose a style', '选择写法')}${s.picks.length > 3 ? `<span class="w-count">${s.picks.length}</span>` : ''}</h3>
      <button id="w-draw" ${disabled(s.busy)}>${icon('plus')}${t('Try another', '再来一个')}</button>
    </div>
    <div class="w-list" role="radiogroup" aria-label="${t('Choose a style', '选择写法')}">${s.picks.map((v, i) => choice(s, v, i)).join('')}</div>`;
}

function refine(s) {
  const before = output(s.chosen, s.sample) || writingSamples[language()][s.sample].raw;
  const after = s.result ? output(s.result, s.sample) : before;
  return `<div class="w-subpage">
    <div class="w-section"><h2>${t('Refine', '微调')} · ${esc(label(s.chosen))}</h2>${swap()}</div>
    <section class="w-stack">
      <div><h3>${output(s.chosen, s.sample) ? t('Before', '调整前') : t('Dictation sample', '原始口述')}</h3><p class="w-copy">${esc(before)}</p></div>
      <div class="w-after"><h3>${t('After', '调整后')}</h3><p class="w-copy" aria-live="polite">${esc(after)}</p></div>
    </section>
    <div class="w-edit-controls">
      <div class="w-section"><h3>${t('What would you change?', '还想怎么改？')}</h3>
        <button id="w-reset-tune" class="w-subtle" ${disabled(!s.editing)}>${icon('rotate-cw')}${t('Reset', '重置')}</button></div>
      <div class="w-mods">${Object.entries(writingAdjustments)
        .map(
          ([id, words]) =>
            `<button data-tweak="${id}" aria-pressed="${s.changes.includes(id)}">${s.changes.includes(id) ? icon('check') : ''}${t(...words)}</button>`,
        )
        .join('')}</div>
      <label class="w-extra" for="w-note">${t('Additional preferences (optional)', '补充要求（选填）')}</label>
      <div class="w-note-row"><input id="w-note" maxlength="500" value="${esc(s.note)}" placeholder="${t('Keep my original greeting', '例如，保留我对收件人的称呼')}">
        <button id="w-preview" class="w-light">${t('Preview', '预览效果')}</button></div>
      <p class="w-notehelp">${t(
        'Options preview automatically. Press Return to send your additional request.',
        '点选后自动预览。补充要求按回车发送。',
      )}</p>
    </div>
  </div>`;
}

function advanced(s) {
  return `<div class="w-subpage w-advanced">
    <div class="w-section"><h2>${t('Edit prompt', '直接编辑 Prompt')}</h2>
      <button id="w-reset-prompt" class="w-subtle">${icon('rotate-cw')}${t('Reset', '还原')}</button></div>
    <p>${t(
      'These instructions will be sent to your text model when previewing or dictating. Leave out private information.',
      '预览和听写时，指令将发送给所选模型。请勿填写敏感信息。',
    )}</p>
    <textarea id="w-prompt" aria-label="Prompt" maxlength="${writingLimit}" spellcheck="false">${esc(s.prompt)}</textarea>
    ${
      s.result
        ? `<div class="w-section"><h3>${t('Preview', '效果预览')}</h3>${swap()}</div>
      <p class="w-copy w-manual-result">${esc(output(s.result, s.sample))}</p>`
        : ''
    }
  </div>`;
}

export const applyLabel = (s) =>
  s.scope ? t('Apply to ', '仅用于') + name(s) : t('Save General', '保存通用偏好');

function foot(s) {
  const apply = applyLabel(s);
  return `<div class="w-foot">${
    s.page === 'pick'
      ? `<button id="w-tune" class="w-light">${icon('sliders-horizontal')}${t('Refine this style', '微调这版')}</button>
    ${!output(s.chosen, s.sample) ? `<button id="w-preview" class="w-subtle">${t('Preview', '预览效果')}</button>` : ''}
    <span class="w-spacer"></span>
    ${s.dirty ? `<button id="w-undo" class="w-subtle">${t('Cancel', '取消')}</button>` : ''}
    <button id="w-save" class="primary ellipsis" title="${esc(apply)}" ${disabled(!s.dirty || s.busy)}>${esc(apply)}</button>`
      : `<button id="w-allstyles" class="w-subtle">${back()}${t('Compare styles', '返回比较')}</button>
    <span class="w-spacer"></span>
    ${s.page === 'advanced' ? `<button id="w-preview" class="w-light">${t('Preview', '预览效果')}</button>` : ''}
    <button id="w-keep" class="primary">${t('Add to comparison', '加入比较')}</button>`
  }
    </div>`;
}

function confirm(s) {
  if (!s.pending) return '';
  const { kind } = s.pending;
  const reset = kind === 'reset',
    legacy = kind === 'legacy';
  let title = t('Keep these changes?', '保留这次修改吗？');
  let detail = t(`Your changes to ${name(s)} haven’t been saved.`, `你在「${name(s)}」试选的写法还没保存。`);
  if (kind === 'compare') {
    title = t('Add your edit to the comparison?', '将修改加入比较？');
    detail = t('You can compare it with other styles before saving.', '加入后可以继续比较，选好再保存。');
  }
  if (reset) {
    title = t('Use the general style?', '恢复通用写法？');
    detail = t(
      `${name(s)} will follow General again. Its own settings will be removed.`,
      `「${name(s)}」将重新跟随通用偏好，当前独立设置会移除。`,
    );
  }
  if (legacy) {
    title = t('Use this preference with your model?', '将原有偏好交给模型？');
    detail = t(
      'Previously this preference stayed local. Continuing sends it with the samples for preview or refinement.',
      '这份偏好此前仅在本机使用。继续后会将它和示例一起发给所选模型。',
    );
  }
  if (!reset && !legacy && !s.canSave)
    detail =
      s.page === 'advanced'
        ? t('Check your instructions or discard this draft.', '请检查指令，或放弃这次修改。')
        : t('Finish previewing or discard this draft.', '请先完成预览，或放弃这次修改。');
  return `<div class="w-shade"><section class="w-confirm" role="alertdialog" aria-modal="true" aria-labelledby="w-confirm-title" aria-describedby="w-confirm-detail">
    <h2 id="w-confirm-title">${title}</h2><p id="w-confirm-detail">${esc(detail)}</p>
    <div>${!reset && !legacy ? `<button id="w-discard">${t('Discard', '放弃修改')}</button>` : ''}
      <span class="w-spacer"></span><button class="secondary" id="w-stay">${t('Cancel', '取消')}</button>
      <button class="primary" id="w-confirm" ${disabled(!legacy && !reset && !s.canSave)}>${
        reset
          ? t('Use General', '恢复通用')
          : legacy
            ? t('Continue', '继续')
            : kind === 'compare'
              ? t('Add to comparison', '加入比较')
              : t('Save', '保存')
      }</button>
    </div></section></div>`;
}

export function writingView(s) {
  return `<div class="w-shell" ${s.pending || s.saving ? 'inert' : ''}>${nav(s)}
    <section class="w-main"><div class="w-inner" data-view="${s.page}">${heading(s)}
      ${s.page === 'pick' ? compare(s) : s.page === 'tune' ? refine(s) : advanced(s)}
      <div class="w-message" role="status" ${s.busy || s.error || s.saving ? '' : 'hidden'}>
        ${
          s.busy
            ? `<span>${t('Generating…', '正在生成…')}</span><button id="w-stop">${t('Cancel', '取消')}</button>`
            : s.saving
              ? t('Saving…', '正在保存…')
              : `<span class="w-error" role="alert">${esc(s.error)}</span>`
        }
      </div>
      ${foot(s)}
    </div></section></div>${confirm(s)}`;
}
