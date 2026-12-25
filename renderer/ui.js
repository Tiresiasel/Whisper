export const $ = (id) => document.getElementById(id);
export const api = window.desk;
export const model = { data: null, page: 'history', preferences: 'settings' };
export const t = (en, zh) => (model.data?.settings?.interfaceLanguage === 'zh' ? zh : en);
export const locale = () => t('en-US', 'zh-CN');
export const esc = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
export const icon = (name) => `<i class="ico i-${name}" aria-hidden="true"></i>`;
export const tool = (name, label, attr = '', extra = '') =>
  `<button type="button" class="tool ${extra}" aria-label="${esc(label)}" data-tip="${esc(label)}" ${attr}>${icon(name)}</button>`;
export const active = (phase) =>
  ['starting', 'recording', 'stopping', 'transcribing', 'refining'].includes(phase);
export const current = () => model.data;
export const prefs = () => model.data.settings;
export const copy = async (text) => {
  await api.copy(text);
  toast(t('Copied', '已复制'));
};
export function message(error) {
  const plain = String(error?.message || error)
    .replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
    .replace(/sk-[\w-]+|(?:AIza|AQ\.)[\w.-]{16,}/g, '[redacted]')
    .slice(0, 500);
  if (locale().startsWith('en')) {
    const reasons = [
      [/API Key 无效/, 'Invalid API key.'],
      [/额度不足/, 'Check your API credits or rate limit.'],
      [/快捷键不能重复/, 'This shortcut is already in use.'],
      [/快捷键不可用|Fn 未启用/, 'Shortcut unavailable. Check Accessibility or choose different keys.'],
      [/此词条已存在|此词条已经存在/, 'This word is already in your dictionary.'],
      [/未检测到语音/, 'Audio is silent.'],
      [/麦克风未启动/, 'Check microphone permissions and try again.'],
      [/密码输入框/, 'Move the cursor out of the password field.'],
      [/请先.*API Key/, 'Connect OpenAI first.'],
      [/双语输出请选择/, 'Select two different languages.'],
      [/请先.*录音|请等待当前/, 'Finish recording first.'],
      [
        /文件中没有|CSV 引号|未识别到词条|JSON 文件/,
        'Check that your dictionary file contains valid entries.',
      ],
      [/语音识别请求失败/, 'Transcription failed. Check the connection and model.'],
    ];
    for (const [pattern, text] of reasons) if (pattern.test(plain)) return text;
  }
  return plain;
}
export async function run(task, onError = toast) {
  try {
    return await task();
  } catch (error) {
    onError(message(error));
  }
}
let toastTimer;
export function toast(text) {
  const box = $('toast');
  clearTimeout(toastTimer);
  box.textContent = text;
  if (!box.matches(':popover-open')) box.showPopover();
  toastTimer = setTimeout(() => box.hidePopover(), 2600);
}
let tooltipTimer, tipOwner;
export function hideTip() {
  clearTimeout(tooltipTimer);
  tipOwner = null;
  if ($('tip').matches(':popover-open')) $('tip').hidePopover();
}
function showTip(owner) {
  const tip = $('tip');
  if (!owner.isConnected || !owner.dataset.tip || menuOwner) return;
  tip.textContent = owner.dataset.tip;
  tip.showPopover();
  const r = owner.getBoundingClientRect();
  tip.style.left = bound(r.x + (r.width - tip.offsetWidth) / 2, 8, innerWidth - tip.offsetWidth - 8) + 'px';
  tip.style.top = (r.top > tip.offsetHeight + 14 ? r.top - tip.offsetHeight - 7 : r.bottom + 7) + 'px';
}
document.addEventListener('pointerover', (e) => {
  const owner = e.target.closest('[data-tip]');
  if (!owner || owner === tipOwner) return;
  hideTip();
  tipOwner = owner;
  tooltipTimer = setTimeout(() => showTip(owner), owner.dataset.day ? 110 : 420);
});
document.addEventListener('pointerout', (e) => {
  if (tipOwner && !tipOwner.contains(e.relatedTarget)) hideTip();
});
document.addEventListener('pointerdown', hideTip, true);
const bound = (x, lo, hi) => Math.max(lo, Math.min(x, hi));
let menuOwner, menuClose;
export function closeMenu(returnFocus = false) {
  const menu = $('menu');
  if (menu.matches(':popover-open')) menu.hidePopover();
  if (menu.parentElement !== document.body) document.body.append(menu);
  menu.onclick = null;
  menu.replaceChildren();
  const owner = menuOwner;
  menuOwner = null;
  if (owner) {
    owner.setAttribute('aria-expanded', 'false');
    if (returnFocus && owner.isConnected) owner.focus({ preventScroll: true });
  }
  const callback = menuClose;
  menuClose = null;
  callback?.();
}
export function menu(anchor, items, options = {}) {
  if (anchor === menuOwner) {
    closeMenu(true);
    return;
  }
  closeMenu();
  hideTip();
  const box = $('menu'),
    parent = anchor.closest('dialog') || document.body;
  parent.append(box);
  menuOwner = anchor;
  menuClose = options.onClose;
  anchor.setAttribute('aria-expanded', 'true');
  box.className = options.className || '';
  box.innerHTML = items
    .map((item, i) =>
      item === null
        ? '<hr/>'
        : item.heading
          ? `<p class="subhead">${esc(item.heading)}</p>`
          : `<button type="button" role="menuitem" data-index="${i}" ${item.disabled ? 'disabled' : ''} class="${item.danger ? 'danger' : ''}" ${item.attr || ''}>
      ${item.icon ? icon(item.icon) : ''}<span>${esc(item.label)}</span>${item.checked ? icon('check') : item.hint ? `<small>${esc(item.hint)}</small>` : ''}
    </button>`,
    )
    .join('');
  box.style.minWidth = options.width ? options.width + 'px' : '';
  box.showPopover();
  const r = anchor.getBoundingClientRect(),
    w = box.offsetWidth,
    h = box.offsetHeight;
  box.style.left = bound(options.left ? r.left : r.right - w, 8, innerWidth - w - 8) + 'px';
  box.style.top =
    bound(
      options.above || r.bottom + h + 12 > innerHeight ? r.top - h - 5 : r.bottom + 5,
      8,
      innerHeight - h - 8,
    ) + 'px';
  box.onclick = (e) => {
    const button = e.target.closest('button');
    if (!button || button.disabled) return;
    const item = items[Number(button.dataset.index)];
    closeMenu(true);
    if (item.action) run(item.action);
  };
  box.querySelector('button:not([disabled])')?.focus({ preventScroll: true });
}
document.addEventListener(
  'pointerdown',
  (e) => {
    if (menuOwner && !$('menu').contains(e.target) && !menuOwner.contains(e.target)) closeMenu();
  },
  true,
);
document.addEventListener(
  'keydown',
  (e) => {
    if (!menuOwner) return;
    if (['Escape', 'Tab'].includes(e.key)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      closeMenu(true);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const buttons = [...$('menu').querySelectorAll('button:enabled')];
    const index = buttons.indexOf(document.activeElement);
    e.preventDefault();
    e.stopImmediatePropagation();
    buttons[
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? buttons.length - 1
          : (index + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
    ]?.focus();
  },
  true,
);
for (const event of ['resize', 'blur'])
  window.addEventListener(event, () => {
    closeMenu();
    hideTip();
  });
document.addEventListener(
  'scroll',
  (e) => {
    if (e.target !== $('menu')) {
      closeMenu();
      hideTip();
    }
  },
  true,
);

export function dismissOnBackdrop(box, close) {
  let outside = false;
  const backdrop = (e) => {
    const r = box.getBoundingClientRect();
    return (
      e.target === box &&
      (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
    );
  };
  box.onpointerdown = (e) => {
    outside = backdrop(e);
  };
  box.addEventListener('click', (e) => {
    if (outside && backdrop(e)) close();
    outside = false;
  });
  box.oncancel = (e) => {
    e.preventDefault();
    close();
  };
  box.addEventListener('close', () => {
    closeMenu();
    hideTip();
  });
}
const modal = $('modal');
// Inline edits can coexist with a modal. Closing a modal must not clear
// the quit guard for a draft in a different pane.
const drafts = new Set();
export function draft(active = true, owner = 'dialog') {
  const wasActive = drafts.size > 0;
  if (active) drafts.add(owner);
  else drafts.delete(owner);
  if (wasActive !== (drafts.size > 0)) api.settingsDraft?.(drafts.size > 0).catch(() => {});
}
modal.addEventListener('input', (event) => {
  if (!event.target.matches('input[type=search]')) draft();
});
export function dismiss() {
  if (modal.open && !modal.hasAttribute('aria-busy')) modal.close();
}
dismissOnBackdrop(modal, dismiss);
export function dialog({ title, body, actions = '', wide = false, className = '', mount, complete, focus }) {
  closeMenu();
  hideTip();
  const floating = modal.querySelector('#menu');
  if (floating) document.body.append(floating);
  draft(false);
  modal.className = `${wide ? 'wide' : ''} ${className}`;
  modal.innerHTML = `<form id="modalForm"><div class="modal-head"><h2 id="modalTitle">${esc(title)}</h2>${tool('x', t('Close', '关闭'), 'id="modalClose"')}</div>
    ${body}<p id="modalError" role="alert" class="error" hidden></p>${actions ? '<footer>' + actions + '</footer>' : ''}</form>`;
  $('modalClose').onclick = dismiss;
  modal.querySelector('[data-cancel]')?.addEventListener('click', dismiss);
  $('modalForm').onsubmit = async (e) => {
    e.preventDefault();
    if (!complete || modal.hasAttribute('aria-busy')) return;
    const form = e.currentTarget;
    const submit = form.querySelector('button[type=submit]');
    modal.setAttribute('aria-busy', 'true');
    if (submit) submit.disabled = true;
    try {
      if ((await complete(form)) !== false && form.isConnected) modal.close();
    } catch (error) {
      if (form.isConnected) {
        $('modalError').textContent = message(error);
        $('modalError').hidden = false;
      }
    } finally {
      modal.removeAttribute('aria-busy');
      if (submit) submit.disabled = false;
    }
  };
  if (!modal.open) modal.showModal();
  mount?.(modal);
  (focus
    ? modal.querySelector(focus)
    : modal.querySelector('input:not(:disabled),textarea,[data-cancel]')
  )?.focus({ preventScroll: true });
}
modal.addEventListener('close', () => {
  if (modal.open) return;
  if (modal.contains($('menu'))) document.body.append($('menu'));
  draft(false);
  modal.replaceChildren();
});
export const actions = (ok, destructive = false, cancel = t('Cancel', '取消')) =>
  `<button type="button" class="secondary" data-cancel>${esc(cancel)}</button><button type="submit" class="${destructive ? 'destructive' : 'primary'}">${esc(ok)}</button>`;
export function confirmChange(title, detail, label, complete) {
  dialog({
    title,
    body: `<p class="detail">${esc(detail)}</p>`,
    actions: actions(label, true),
    complete,
    focus: '[data-cancel]',
  });
}
export function formatKeys(value) {
  if (!value) return `<span class="muted">${t('No shortcut', '未设置快捷键')}</span>`;
  const names = {
    Control: 'Control',
    Alt: 'Option',
    Command: 'Command',
    Shift: 'Shift',
    Return: 'Return',
    Fn: 'Fn',
    Space: 'Space',
  };
  return value
    .split('+')
    .map((v) => `<kbd>${esc(names[v] || v)}</kbd>`)
    .join('');
}
export const modeName = (mode) =>
  ({ dictate: t('Dictate', '听写'), translate: t('Translate', '翻译'), ask: t('Ask anything', '随心提问') })[
    mode
  ];
export const modeKeys = (s, mode) =>
  s.removedShortcuts?.includes(mode)
    ? s.additionalShortcuts?.[mode]?.[0] || ''
    : s.fnKey
      ? { dictate: 'Fn', translate: 'Fn+Left Shift', ask: 'Fn+Space' }[mode]
      : s[{ dictate: 'shortcut', translate: 'translateShortcut', ask: 'askShortcut' }[mode]];
export const groupTabs = (id, labels, selection) =>
  `<div class="segmented" role="group" id="${id}">${labels.map(([value, label, svg]) => `<button type="button" data-filter="${value}" aria-pressed="${value === selection}">${svg ? icon(svg) : ''}${esc(label)}</button>`).join('')}</div>`;
export const opts = (values, selected) =>
  values
    .map((v) => {
      const [id, label] = Array.isArray(v) ? v : [v, v];
      return `<option value="${esc(id)}" ${String(id) === String(selected) ? 'selected' : ''}>${esc(label)}</option>`;
    })
    .join('');
