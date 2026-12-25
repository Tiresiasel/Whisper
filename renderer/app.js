import { showQuickResult } from '../src/capsule-state.mjs';
import {
  $,
  api,
  model,
  t,
  current,
  prefs,
  toast,
  copy,
  tool,
  icon,
  menu,
  closeMenu,
  active,
  run,
  modeKeys,
  message,
} from './ui.js';
import { createHome } from './home.js';
import { createLibrary } from './library.js';
import { createPreferences } from './preferences.js';
import { createWritingEditor } from './app-styles.js';
import { createOnboarding } from './onboarding.js';

let pendingSession;
let revision = 0,
  busy = false,
  queue = Promise.resolve();
const ctx = {
  refresh,
  save,
  navigate,
  record,
  status: renderStatus,
  settings: (section) => settings.open(section),
  setup: () => onboarding.open(),
  writing: (target) => writing.open(target),
};
const writing = createWritingEditor(ctx);
const library = createLibrary(ctx);
const home = createHome(ctx, library);
const settings = createPreferences(ctx);
const onboarding = createOnboarding(ctx);
const quickStatus = $('quickStatus');
$('recordButton').onclick = () => run(() => api.stop());
$('cancelButton').onclick = () => run(() => api.cancel());
$('copyResult').onclick = () => run(() => copy(current().status.text));

// Keep the reader mounted. Only the library pane changes when browsing.
const panes = { history: $('historyPane'), dictionary: $('dictionary'), home: $('home') };
function sidebar() {
  const s = prefs(), data = current();
  const ready = data.hasKey && data.microphone === 'granted' &&
    (!s.autoPaste || data.accessibility) && (!s.fnKey || data.fnActive);
  const nav = $('libraryNav');
  if (!nav.childElementCount || nav.lang !== document.documentElement.lang) {
    nav.lang = document.documentElement.lang;
    nav.setAttribute('aria-label', t('Library', '资料库'));
    nav.innerHTML = [
      ['history', 'history', t('History', '历史'), 2],
      ['dictionary', 'book-open', t('Words', '词典'), 3],
      ['home', 'chart', t('Stats', '统计'), 1],
    ].map(([id, glyph, label, key]) =>
      `<button id="nav-${id}" data-page="${id}" aria-controls="${panes[id].id}" aria-keyshortcuts="Meta+${key}" data-tip="${label} · ⌘${key}">${icon(glyph)}${label}</button>`
    ).join('');
    for (const [id, pane] of Object.entries(panes)) pane.setAttribute('aria-labelledby', 'nav-' + id);
    nav.onclick = onNavigation;
    nav.onkeydown = (event) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const buttons = [...nav.children];
      const index = buttons.indexOf(event.target);
      const next = event.key === 'Home' ? buttons[0] : event.key === 'End' ? buttons.at(-1)
        : buttons[(index + (event.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length];
      next.focus({ preventScroll: true });
      next.click();
    };
    const dock = $('historyDock');
    dock.innerHTML = `<span class="ellipsis grow" id="libraryCount"></span>
      ${tool('settings', t('Settings', '设置'), 'data-page="settings" data-section="settings"')}`;
    dock.onclick = onNavigation;
    const tools = $('historyTools');
    tools.innerHTML = `${tool('circle-user-round', t('Connections', '服务连接'), 'data-section="account"')}
      ${tool('clipboard', t('Recent results', '最近结果'), 'id="recent"')}`;
    tools.onclick = onNavigation;
  }
  if (ready && data.onboarding === 'complete') $('resumeSetup')?.remove();
  else if (!$('resumeSetup')) $('historyTools').insertAdjacentHTML('afterbegin',
    tool('circle-check', t('Finish setup', '继续配置'), 'id="resumeSetup"'));
  for (const b of nav.children) {
    const selected = b.dataset.page === model.page;
    b.setAttribute('aria-pressed', String(selected));
    b.tabIndex = selected ? 0 : -1;
    if (selected) nav.style.setProperty('--index', [...nav.children].indexOf(b));
  }
  $('libraryCount').textContent = model.page === 'history'
    ? t('All entries', '所有记录') + ' · ' + data.history.length.toLocaleString()
    : model.page === 'dictionary'
      ? t('Dictionary', '词典') + ' · ' + data.dictionary.length.toLocaleString()
      : t('Select a day to see its entries', '选择日期查看记录');
}
function onNavigation(e) {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.section) return settings.open(b.dataset.section);
  if (b.dataset.page) return navigate(b.dataset.page);
  if (b.id === 'resumeSetup') return onboarding.open();
  if (b.id === 'recent')
    return menu(
      b,
      [
        {
          icon: 'clipboard',
          label: t('Paste last result', '粘贴上次结果'),
          disabled: !current().status.text && !current().history.length,
          action: async () => {
            const reply = await api.pasteLast();
            if (!reply.pasted) toast(t('Copied', '已复制'));
          },
        },
        { icon: 'history', label: t('History', '历史记录'), action: () => navigate('history') },
      ],
    );
}
function navigate(page) {
  if (page === 'settings') return settings.open('settings');
  if (!Object.hasOwn(panes, page)) return;
  closeMenu();
  const previous = model.page;
  model.page = page;
  if (panes[previous].contains(document.activeElement)) $('nav-' + page)?.focus({ preventScroll: true });
  for (const [id, pane] of Object.entries(panes)) pane.inert = page !== id;
  library.switchPane(previous);
  if (page === 'home') home.open();
  sidebar();
  renderStatus();
}
function theme() {
  const s = prefs();
  document.documentElement.lang = s.interfaceLanguage === 'zh' ? 'zh-CN' : 'en-US';
  document.documentElement.dataset.theme = s.theme;
  quickStatus.querySelector('#cancelButton').textContent = t('Cancel', '取消');
  quickStatus.querySelector('#copyResult').innerHTML = icon('copy') + t('Copy', '复制');
}
function renderStatus() {
  const d = current();
  if (!d) return;
  const slot = $('historyStatus');
  if (quickStatus.parentElement !== slot) slot.prepend(quickStatus);
  const s = d.status,
    phase = s.phase,
    live = active(phase) && !s.pendingGesture,
    dictating = live && ['recording', 'starting'].includes(phase);
  const localeLabels = {
    starting: t('Starting…', '正在启动'),
    recording: t('Listening…', '正在聆听'),
    stopping: t('Processing…', '处理中'),
    transcribing: t('Processing…', '处理中'),
    refining: t('Processing…', '处理中'),
  };
  const statusText = live ? localeLabels[phase] || '' : '';
  if ($('phaseBadge').textContent !== statusText) $('phaseBadge').textContent = statusText;
  $('recordingStrip').hidden = !live;
  $('recordButton').hidden = !dictating;
  $('recordButton').textContent = t('Finish', '完成');
  $('cancelButton').disabled = !!s.finalizing;
  $('shortcutHint').textContent =
    dictating && prefs().showTips !== false ? modeKeys(prefs(), 'dictate') + ' · Esc' : '';
  const prompt = $('quickIssue');
  let issue = '',
    action = () => onboarding.open(),
    label = t('Finish setup', '完成配置');
  if (s.error) {
    issue = message(s.error);
    label = t('Settings', '设置');
    action = () => settings.open('models');
  } else if (!d.hasKey) {
    issue = t('Connect OpenAI to start dictating.', '连接 OpenAI 后开始听写。');
  } else if (d.microphone !== 'granted' || (!d.accessibility && (prefs().autoPaste || prefs().fnKey))) {
    const mic = d.microphone !== 'granted';
    issue = mic
      ? t('Allow microphone access.', '请允许麦克风访问。')
      : prefs().fnKey
        ? t('Allow Accessibility for Fn shortcuts.', '请允许辅助功能以启用 Fn 快捷键。')
        : t('Allow Accessibility for automatic paste.', '允许辅助功能后即可自动粘贴。');
    label = t('Allow', '授权');
    action = async () => {
      await api.permission(mic ? 'microphone' : 'accessibility');
      await refresh();
    };
  } else if ((prefs().fnKey && !d.fnActive) || d.shortcutErrors?.length) {
    issue = t('Shortcut unavailable', '快捷键未生效');
    label = t('Review shortcuts', '检查快捷键');
    action = () => settings.open('keys');
  }
  prompt.hidden = !issue || live;
  prompt.querySelector('p').textContent = issue;
  prompt.querySelector('button').textContent = label;
  prompt.querySelector('button').onclick = () => run(action);
  const showResult = showQuickResult(s);
  $('resultText').textContent = showResult ? s.text : '';
  $('resultText').parentElement.hidden = !showResult;
  quickStatus.hidden = !live && !issue && !showResult;
  document.querySelectorAll('[data-history=retry]').forEach((b) => (b.disabled = live));
  onboarding.phase?.(s);
}
async function refresh() {
  const seq = ++revision;
  const next = await api.state();
  if (seq !== revision) return;
  const last = current();
  const language = last?.settings.interfaceLanguage !== next.settings.interfaceLanguage;
  const difference = JSON.stringify(last?.settings) !== JSON.stringify(next.settings) ||
    JSON.stringify(last?.writingSummary) !== JSON.stringify(next.writingSummary);
  if (pendingSession) next.session = pendingSession;
  model.data = next;
  theme();
  const historyChanged = !last || JSON.stringify(last.history) !== JSON.stringify(next.history);
  const wordsChanged = !last || JSON.stringify(last.dictionary) !== JSON.stringify(next.dictionary);
  const frequentChanged = !last || JSON.stringify(last.frequentWords) !== JSON.stringify(next.frequentWords);
  if (!last || language) library.history();
  else if (historyChanged) library.historyRows();
  sidebar();
  if (!last || language || historyChanged || wordsChanged || frequentChanged || difference)
    library.updated({ language, historyChanged, wordsChanged, frequentChanged, difference });
  if (language || historyChanged || wordsChanged || difference) {
    if (model.page === 'home') home.render();
    else home.clear();
  } else if (model.page === 'home' && home.stale()) home.render();
  renderStatus();
  writing.updated(language);
  settings.updated(language, difference || next.readingStatus !== last?.readingStatus);
  onboarding.render();
  // Re-arm once on an actual permission transition. Failed retries remain manual.
  if (
    last?.accessibility === false &&
    next.accessibility &&
    next.settings.fnKey &&
    !next.fnActive &&
    !active(next.status.phase)
  )
    await run(() => api.retryFn());
}
function save(patch) {
  const task = queue.then(async () => {
    // Resolve per-app updates in order so rapid switches do not restore a stale list.
    const value = await api.settings(typeof patch === 'function' ? patch(prefs()) : patch);
    for (const warning of value?.settingsWarnings || []) toast(warning);
    await refresh();
    return value;
  });
  queue = task.catch(() => {});
  return task;
}
async function record(mode) {
  if (busy) return;
  if (['starting', 'recording'].includes(current().status.phase)) return api.stop();
  if (active(current().status.phase)) return;
  if (!current().hasKey || current().microphone !== 'granted') return onboarding.open();
  if (mode !== 'dictate') {
    const provider = prefs().textProvider;
    if (provider === 'chatgpt' ? !current().session.sharing : provider !== 'api' && !current().providerKeys?.[provider])
      return settings.open('account');
  }
  busy = true;
  try {
    await api.record(mode);
  } finally {
    busy = false;
  }
}
api.onEvent((event) => {
  if (event.type === 'data') return run(refresh);
  if (event.type === 'session') {
    // A session read itself emits this event. Never start another state read here.
    if (!event.session) return;
    pendingSession = event.session;
    const data = current();
    if (
      !data ||
      (data.session?.status === pendingSession.status && data.session?.sharing === pendingSession.sharing)
    )
      return;
    data.session = pendingSession;
    settings.updated(false, false);
    onboarding.render();
    return;
  }
  if (!current()) return;
  if (event.type === 'navigate') {
    if ($('modal').open || $('setupDialog').open || $('writing').open) return;
    if (event.page !== 'settings') settings.close();
    navigate(event.page);
  }
  if (event.type === 'captureEnded') settings.endCapture();
  if (event.type === 'status') {
    current().status = event.status;
    renderStatus();
    if (event.status.error && !$('quickIssue')) toast(message(event.status.error));
  }
});
window.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.isComposing || !current() || $('writing').open) return;
  if (e.metaKey && e.key === ',') {
    e.preventDefault();
    settings.open('settings');
    return;
  }
  if (document.querySelector('dialog[open]')) return;
  if (e.metaKey && e.key.toLowerCase() === 'f') {
    e.preventDefault();
    if (model.page === 'home') navigate('history');
    library.search(model.page);
    return;
  }
  if (e.key === 'Escape') {
    if (active(current().status.phase)) {
      if (!current().status.finalizing) run(() => api.cancel());
    } else if (!library.escape() && model.page !== 'history') navigate('history');
    return;
  }
  if (e.metaKey && ['1', '2', '3'].includes(e.key))
    navigate(['home', 'history', 'dictionary'][Number(e.key) - 1]);
});
window.addEventListener('focus', () => {
  if (current()) run(refresh);
});
window.matchMedia('(prefers-color-scheme:dark)').addEventListener('change', () => home.chart());
run(async () => {
  await refresh();
  if (current()?.onboarding === 'pending') onboarding.open();
});
