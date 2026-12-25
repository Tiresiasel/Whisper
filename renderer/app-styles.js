import { $, api, current, t, draft, toast, message, closeMenu, hideTip, run } from './ui.js';
import { appKey, allowedWritingText, opposites, presetIds, writingPreset } from '../src/writing-styles.mjs';
import { writingContext } from '../src/writing-context.mjs';
import { applyLabel, language, output, same, writingView } from './writing-view.js';

function distinct(versions) {
  const seen = new Set();
  return versions.filter((v) => {
    // A preset saved in another UI language still describes the same style.
    const key = v.type === 'preset' ? 'preset:' + v.preset : 'prompt:' + v.prompt;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function createWritingEditor(ctx) {
  const box = $('writing');
  const get = (selector) => box.querySelector(selector);
  let s,
    opening = false,
    serial = 0,
    previewTimer;
  const position = () => get('.w-list, .w-subpage')?.scrollTop || 0;

  function derive() {
    s.editing =
      s.page === 'advanced'
        ? s.prompt.trim() !== s.chosen.prompt
        : s.page === 'tune' && (s.changes.length > 0 || !!s.note.trim());
    s.dirty = s.editing || !same(s.chosen, s.active) || s.resetDefault;
    s.canSave =
      !s.busy &&
      !s.saving &&
      (s.page === 'pick' ||
        !s.editing ||
        (s.page === 'advanced' ? allowedWritingText(s.prompt) : !!s.result));
    draft(s.dirty);
  }

  function updateButtons() {
    derive();
    const preview = get('#w-preview'),
      keep = get('#w-keep');
    if (keep) keep.disabled = !s.editing || !s.canSave;
    if (preview)
      preview.disabled =
        !!s.busy ||
        (s.page === 'advanced' && !allowedWritingText(s.prompt)) ||
        (s.page === 'tune' &&
          (!s.editing || !!s.result || (s.note.trim() && !allowedWritingText(s.note, 500))));
    if (get('#w-reset-tune')) get('#w-reset-tune').disabled = !s.editing;
    const text = s.page === 'advanced' ? s.prompt : s.note;
    if (text.trim() && !allowedWritingText(text, s.page === 'advanced' ? undefined : 500)) {
      get('.w-message').hidden = false;
      get('.w-message').textContent = t('Remove sensitive information first.', '请先移除可能的敏感信息。');
    }
  }

  function render({ scroll = 0, focus, fresh = false } = {}) {
    const offset = get('.w-nav nav')?.scrollTop || 0;
    // A preview may complete while the user is about to type. Keep both
    // the insertion point and the scroll offset of the field being edited.
    const field = document.activeElement;
    const typing = field?.matches('#w-note, #w-prompt') && !s.pending;
    const cursor = typing ? [field.selectionStart, field.selectionEnd, field.selectionDirection] : null;
    const fieldScroll = typing ? field.scrollTop : 0;
    derive();
    box.setAttribute('aria-label', t('Writing preferences', '写作偏好'));
    box.innerHTML = writingView(s);
    updateButtons();
    get('.w-nav nav').scrollTop = offset;
    get('.w-list, .w-subpage').scrollTop = scroll;
    if (fresh) get('.w-choice')?.classList.add('w-fresh');
    if (s.pending) get('#w-stay').focus({ preventScroll: true });
    else if (typing && get('#' + field.id)) {
      const active = get('#' + field.id);
      active.focus({ preventScroll: true });
      active.setSelectionRange(...cursor);
      active.scrollTop = fieldScroll;
    } else if (focus) get(focus)?.focus({ preventScroll: true });
  }

  function cancel() {
    clearTimeout(previewTimer);
    previewTimer = null;
    if (!s?.busy) return;
    const id = s.busy;
    s.busy = 0;
    void api.cancelWriting(id).catch(() => {});
  }

  function setApp(id, appName) {
    const key = appKey(id);
    if (!key || s.apps.has(key)) return;
    const name = typeof appName === 'string' ? appName.trim() : '';
    s.apps.set(key, { id, name: name || id.split('.').at(-1) || id });
  }

  // The editor is usable immediately. Late native lookups may only update
  // the individual app badges, never recreate an in-progress text field.
  async function loadApps(session, list) {
    for (let i = 0; i < list.length && s === session; i += 16) {
      const batch = list.slice(i, i + 16);
      const ids = batch.map((item) => item.id);
      const [names, icons] = await Promise.all([
        api.styleAppNames(ids).catch(() => ({})),
        api.styleIcons(ids).catch(() => ({})),
      ]);
      if (s !== session) return;
      for (const item of batch) {
        const id = appKey(item.id);
        if (typeof names?.[item.id] === 'string' && names[item.id]) item.name = names[item.id];
        const image = icons?.[item.id];
        if (typeof image === 'string' && /^data:image\/png;base64,[a-z0-9+/=]+$/i.test(image))
          item.image = image;
        const targets = [get('[data-wto="' + id + '"]')];
        if (s.scope === id) {
          targets.push(get('.w-heading'));
          const save = get('#w-save');
          if (save) save.title = save.textContent = applyLabel(s);
        }
        for (const target of targets) {
          if (!target) continue;
          const name = target.querySelector('.ellipsis');
          name.title = name.textContent = item.name;
          if (item.image && target.querySelector('.w-symbol')) {
            const icon = new Image();
            icon.alt = '';
            icon.src = item.image;
            target.querySelector('.w-symbol').replaceWith(icon);
          }
        }
      }
    }
  }

  function view(id, resetSample = true) {
    const own = id ? s.profiles.apps[id] : s.profiles.general;
    const initial = presetIds.map((preset) => writingPreset(preset, language()));
    const active = own || s.profiles.general || initial[0];
    const bank = s.library.get(id) || [];
    const choices = distinct([active, ...bank, ...initial]);
    const kind = writingContext({ bundleId: id, appName: s.apps.get(id)?.name });
    const sample = kind === 'notes' ? 1 : kind === 'chat' || kind === 'work' ? 2 : 0;
    Object.assign(s, {
      scope: id,
      own,
      active,
      chosen: active,
      picks: choices,
      sample: resetSample ? sample : s.sample,
      page: 'pick',
      resetDefault: false,
      pending: null,
      result: null,
      note: '',
      prompt: '',
      changes: [],
      error: '',
      busy: 0,
    });
    render({ focus: '.w-choice[aria-checked=true]' });
    get('[data-wto][aria-current=page]')?.scrollIntoView({ block: 'nearest' });
  }

  async function open(target) {
    if (opening || box.open || $('modal').open || $('setupDialog').open) return;
    opening = true;
    closeMenu();
    hideTip();
    try {
      const { target: front, ...profiles } = await api.writingProfiles();
      const selected = target === 'general' ? null : appKey(target?.bundleId) ? target : front;
      s = { profiles, apps: new Map(), library: new Map(), rounds: new Map(), saving: false };
      setApp(selected?.bundleId, selected?.name);
      setApp(front?.bundleId, front?.name);
      for (const { bundleId, appName } of current().history) {
        if (s.apps.size >= 7) break;
        setApp(bundleId, appName);
      }
      for (const id of Object.keys(profiles.apps)) setApp(id);
      if ($('modal').open || $('setupDialog').open) return;
      view(appKey(selected?.bundleId));
      box.showModal();
      void loadApps(s, [...s.apps.values()]);
      get('.w-choice[aria-checked=true]')?.focus({ preventScroll: true });
    } finally {
      opening = false;
    }
  }

  function close() {
    cancel();
    draft(false);
    box.close();
    box.replaceChildren();
    s = undefined;
  }

  function pick(version, scroll = 0, focus) {
    cancel();
    s.chosen = version;
    s.error = '';
    s.resetDefault = false;
    render({ scroll, focus });
  }

  function enter(page) {
    cancel();
    if (s.page === 'pick') s.previousScroll = position();
    Object.assign(s, { page, note: '', changes: [], prompt: s.chosen.prompt, result: null, error: '' });
    render({ focus: page === 'advanced' ? '#w-prompt' : '[data-tweak]' });
  }

  function compare(keep) {
    cancel();
    if (keep && s.editing) {
      const version = s.result || { type: 'manual', prompt: s.prompt.trim(), language: language() };
      s.picks = distinct([version, s.chosen, ...s.picks]);
      s.chosen = version;
      s.resetDefault = false;
    }
    Object.assign(s, { page: 'pick', error: '', changes: [], prompt: '', note: '', result: null });
    render({ scroll: keep ? 0 : s.previousScroll, fresh: keep, focus: '.w-choice[aria-checked=true]' });
  }

  function archive() {
    s.library.set(
      s.scope,
      s.picks.filter((v) => v.type === 'model' || v.type === 'manual'),
    );
  }

  function act(target, keep = false) {
    cancel();
    if (keep) archive();
    if (target === ':exit') return close();
    if (target === ':account' || target === ':models') {
      close();
      return ctx.settings(target.slice(1));
    }
    view(target);
  }

  function navigate(target) {
    if (target === s.scope) return;
    cancel();
    if (!s.dirty) return act(target, true);
    s.pending = { kind: 'leave', target };
    render({ scroll: position() });
  }

  async function save({ reset = false, target } = {}) {
    if (s.saving || s.busy || (!reset && !s.canSave)) return;
    const scope = s.scope;
    const value =
      reset || (s.resetDefault && !s.editing)
        ? null
        : !s.editing
          ? s.chosen
          : s.result || { type: 'manual', language: language(), prompt: s.prompt.trim() };
    const scroll = position();
    s.saving = true;
    s.pending = null;
    s.error = '';
    render({ scroll });
    try {
      s.profiles = await api.saveWriting(scope, value);
    } catch (error) {
      s.error = message(error);
      s.saving = false;
      render({ scroll });
      return;
    }
    s.saving = false;
    if (reset || !value) s.library.delete(scope);
    else archive();
    if (target !== undefined) act(target);
    else {
      view(scope, false);
      const appName = s.apps.get(scope)?.name;
      toast(
        reset
          ? t('Now following General.', '已重新跟随通用偏好。')
          : scope
            ? t(`Saved for ${appName}. Applies to new dictations.`, `已用于${appName}，仅影响今后的听写。`)
            : t('General updated. Custom apps are unchanged.', '已更新通用偏好，独立设置不变。'),
      );
    }
    await run(ctx.refresh);
  }

  function requestBody(operation) {
    const { scope, sample } = s;
    if (operation === 'draw') {
      const round = s.rounds.get(scope) || 0;
      s.rounds.set(scope, round + 1);
      const recent = distinct([s.chosen, ...s.picks])
        .map((v) => output(v, sample))
        .filter(Boolean)
        .slice(0, 10);
      return { operation, sample, round, recent };
    }
    const prompt = s.page === 'advanced' ? s.prompt.trim() : s.chosen.prompt;
    if (operation === 'refine') {
      const previous = [0, 1, 2].map((index) => output(s.chosen, index));
      return {
        operation,
        sample,
        prompt,
        changes: [...s.changes],
        note: s.note.trim(),
        ...(previous.every(Boolean) ? { previous } : {}),
      };
    }
    return { operation, sample, prompt };
  }

  async function generate(operation) {
    cancel();
    const scroll = position(),
      id = ++serial;
    s.error = '';
    s.busy = id;
    const input = requestBody(operation);
    render({ scroll });
    try {
      const version = await api.generateWriting(id, input);
      if (s?.busy !== id) return;
      if (operation === 'draw') {
        const text = output(version, s.sample);
        if (!text || s.picks.some((v) => v.prompt === version.prompt || text === output(v, s.sample)))
          throw Error(t('The result was too similar. Try another.', '这次写法太相似，再试一次。'));
        s.picks = [version, s.chosen, ...s.picks.filter((v) => v !== s.chosen)];
        s.chosen = version;
        s.resetDefault = false;
      } else if (s.page === 'pick') {
        const replacement =
          s.chosen.type === 'model'
            ? { ...s.chosen, language: language(), examples: version.examples }
            : version;
        s.picks = distinct([replacement, ...s.picks]);
        s.chosen = replacement;
      } else {
        s.result = version;
      }
      s.busy = 0;
      render({
        scroll: s.page === 'pick' ? 0 : scroll,
        fresh: operation === 'draw',
        focus: s.page === 'pick' ? '.w-choice[aria-checked=true]' : '#w-keep',
      });
      if (!document.activeElement?.matches('#w-note, #w-prompt'))
        get('.w-after,.w-manual-result')?.scrollIntoView({ block: 'nearest' });
    } catch (error) {
      if (s?.busy !== id) return;
      s.busy = 0;
      s.error = message(error);
      render({ scroll });
    }
  }

  function start(action) {
    if (s.chosen.type === 'legacy' && ['tune', 'preview'].includes(action)) {
      s.pending = { kind: 'legacy', action };
      render({ scroll: position() });
    } else if (action === 'tune') enter(action);
    else void generate(action);
  }

  function tweak(id, keyboard) {
    cancel();
    const on = s.changes.includes(id);
    s.changes = s.changes.filter((v) => v !== id && v !== opposites[id]);
    if (!on) s.changes.push(id);
    s.result = null;
    s.error = '';
    render({ scroll: position(), focus: keyboard ? '[data-tweak="' + id + '"]' : undefined });
    if (s.editing && !s.note.trim()) previewTimer = setTimeout(() => generate('refine'), 550);
  }

  function back() {
    if (s.saving) return;
    if (s.pending) {
      s.pending = null;
      return render({ scroll: position() });
    }
    if (s.busy) {
      cancel();
      return render({ scroll: position() });
    }
    if (s.page !== 'pick') return returnToChoices();
    navigate(':exit');
  }

  function returnToChoices() {
    cancel();
    if (!s.editing) return compare(false);
    s.pending = { kind: 'compare' };
    render({ scroll: position() });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && s && box.open && (s.busy || previewTimer)) {
      cancel();
      render({ scroll: position() });
    }
  });

  box.addEventListener('cancel', (event) => {
    event.preventDefault();
    back();
  });

  box.addEventListener('input', (event) => {
    if (!s || s.saving || s.pending) return;
    const { id, value } = event.target;
    if (id !== 'w-prompt' && id !== 'w-note') return;
    cancel();
    s.error = '';
    s.result = null;
    if (id === 'w-prompt') {
      s.prompt = value;
      get('.w-manual-result')?.previousElementSibling?.remove();
      get('.w-manual-result')?.remove();
    } else {
      s.note = value;
      get('.w-after .w-copy').textContent = get('.w-stack .w-copy').textContent;
    }
    get('.w-message').hidden = true;
    updateButtons();
  });

  box.addEventListener('keydown', (event) => {
    if (event.isComposing || !s || s.pending || s.saving) return;
    if ((event.metaKey || event.ctrlKey) && ['s', 'Enter'].includes(event.key)) {
      event.preventDefault();
      const button = get(s.page === 'pick' ? '#w-save' : '#w-keep');
      if (!button.disabled) button.click();
      else if (s.page === 'tune' && s.editing) get('#w-preview').click();
      return;
    }
    if (event.target.id === 'w-note' && event.key === 'Enter') {
      event.preventDefault();
      get('#w-preview').click();
      return;
    }
    if (
      !event.target.matches('[data-wselect]') ||
      !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)
    )
      return;
    event.preventDefault();
    const i = Number(event.target.dataset.wselect);
    const last = s.picks.length - 1;
    const index =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? last
          : Math.max(0, Math.min(last, i + (event.key === 'ArrowDown' ? 1 : -1)));
    pick(s.picks[index], position(), '.w-choice[aria-checked=true]');
    get('.w-choice[aria-checked=true]').scrollIntoView({ block: 'nearest' });
  });

  async function addApp() {
    const session = s;
    const app = await api.chooseStyleApp();
    const id = appKey(app?.bundleId);
    if (!id || !s || s !== session || s.pending || s.saving) return;
    setApp(app.bundleId, app.name);
    if (id !== s.scope) navigate(id);
    void loadApps(s, [s.apps.get(id)]);
  }

  async function click(button, keyboard) {
    if (!s || s.saving || button.disabled || button.closest('[inert]')) return;
    const { id, dataset } = button;
    const scroll = position();
    if ('wto' in dataset) return navigate(dataset.wto);
    if ('wselect' in dataset)
      return pick(
        s.picks[Number(dataset.wselect)],
        scroll,
        keyboard ? '.w-choice[aria-checked=true]' : undefined,
      );
    if (dataset.tweak) return tweak(dataset.tweak, keyboard);
    switch (id) {
      case 'w-exit':
        return navigate(':exit');
      case 'w-provider':
        return navigate(':' + dataset.target);
      case 'w-add':
        return addApp();
      case 'w-tune':
        return start('tune');
      case 'w-reset-tune':
        return enter('tune');
      case 'w-advanced':
      case 'w-reset-prompt':
        return enter('advanced');
      case 'w-example':
        s.sample = (s.sample + 1) % 3;
        return render({ scroll, focus: '#w-example' });
      case 'w-draw':
        return generate('draw');
      case 'w-preview':
        return start(s.page === 'tune' ? 'refine' : 'preview');
      case 'w-stop':
        return back();
      case 'w-keep':
        return compare(true);
      case 'w-allstyles':
        return returnToChoices();
      case 'w-undo':
        s.picks = distinct([s.active, ...s.picks]);
        return pick(s.active);
      case 'w-save':
        return save();
      case 'w-reset':
        cancel();
        if (s.scope) {
          s.pending = { kind: 'reset' };
          return render({ scroll });
        }
        s.resetDefault = true;
        s.chosen = writingPreset('natural', language());
        s.picks = distinct([s.chosen, ...s.picks]);
        return render();
      case 'w-stay':
        return back();
      case 'w-discard': {
        const { kind, target } = s.pending;
        s.pending = null;
        return kind === 'compare' ? compare(false) : act(target);
      }
      case 'w-confirm': {
        const { kind, action, target } = s.pending;
        s.pending = null;
        if (kind === 'compare') return compare(true);
        if (kind === 'legacy') return action === 'tune' ? enter(action) : generate(action);
        return save({ reset: kind === 'reset', target });
      }
    }
  }

  box.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (button) void run(() => click(button, event.detail === 0));
  });
  function updated(changedLanguage) {
    if (!s || !box.open || s.saving) return;
    if (changedLanguage) {
      cancel();
      s.result = null;
      render({ scroll: position() });
    }
  }
  return { open, updated };
}
