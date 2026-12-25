import {
  app,
  BrowserWindow,
  ipcMain,
  globalShortcut,
  Tray,
  Menu,
  nativeImage,
  session,
  systemPreferences,
  dialog,
  shell,
  nativeTheme,
  screen,
} from 'electron';
import fs from 'node:fs/promises';
import { rmSync } from 'node:fs';
import { createProviderCredentials } from './provider-credentials.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createChatGPT } from '@siwc/local';
import {
  Store,
  defaults,
  normalizeEntries,
  parseDictionary,
  dictionaryExportData,
  transcribe,
  validateWav,
} from './core.mjs';
import { audioCheckDue, refreshAudioModels } from './audio-models.mjs';
import { lightweightModel } from './settings.mjs';
import { privateTurn } from './private-turn.mjs';
import { looksPrivate } from './lexicon.mjs';
import {
  refinementForTurn,
  dictationEditing,
  routeResult,
} from './intelligence.mjs';
import { prepareText } from './responses-channel.mjs';
import { openLive, streamModel, liveModel, turnModel } from './live-transcription.mjs';
import { appKey, styleLabel } from './writing-styles.mjs';
import { generateWriting } from './writing-model.mjs';
import { resolveTextModel, submitText } from './text-service.mjs';
import { isProviderKey, textProviders, validateProviderKey } from './text-providers.mjs';
import { screenIndex } from './screen-context.mjs';
import { canMatch, prepareDictations, retrieveDictations } from './dictation-context.mjs';
import { markCapture, publicHistory, watchEdits } from './edit-observation.mjs';
import { reviewEnabled, reviewDictation, startReview } from './mandarin-review.mjs';
import { warmPhonetics } from './phonetics.mjs';
import { ReadingSession } from './reading-session.mjs';
import { mayRead } from './visible-words.mjs';
import { Native } from './native.mjs';
import { correctedTerm } from './corrections.mjs';
import { createFnGestures } from './fn-gesture.mjs';
import { capsuleSurface, capsuleSize } from './capsule-state.mjs';
import { recorderRegions } from './recorder-regions.mjs';
import { languages } from '../renderer/languages.js';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nativePath = app.isPackaged
  ? path.join(process.resourcesPath, 'WhisperDeskHelper')
  : path.join(root, 'build/WhisperDeskHelper');
// Keep the existing history and settings directory when the visible app name changes.
app.setName('WhisperDesk');
app.setPath('userData', path.join(app.getPath('appData'), 'WhisperDesk'));
const smoke = process.argv.includes('--smoke-test');
if (smoke) {
  app.setPath('userData', path.join('/private/tmp', 'whisperdesk-smoke-' + process.pid));
  app.commandLine.appendSwitch('use-fake-device-for-media-stream');
  app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
}
let hub,
  recorder,
  tray,
  native,
  reading,
  store,
  chat,
  credentials,
  key = '',
  job = null,
  quitting = false,
  shortcutErrors = [],
  lastResult = '';
let fnActive = false;
let loginState = { status: 'disconnected', sharing: false };
function publishLogin({ status, sharing }) {
  if (loginState.status === status && loginState.sharing === !!sharing) return;
  loginState = { status, sharing: !!sharing };
  publish({ type: 'session', session: loginState });
}
let escapeJobId = '',
  openLanguageMenu,
  setRecorderRegions;
const tr = (en, zh) => (store?.data.settings.interfaceLanguage === 'zh' ? zh : en);
const providerKeys = new Map();
function readyForText({ textProvider }, session) {
  if (textProvider === 'api') return !!key;
  if (textProvider === 'chatgpt') return !!session?.sharing;
  return providerKeys.has(textProvider);
}
function checkTextKey(mode, { textProvider }) {
  if (mode !== 'dictate' && Object.hasOwn(textProviders, textProvider) && !providerKeys.has(textProvider))
    throw Error(tr('Connect your text provider in Settings.', '请在设置中连接文字服务。'));
}
async function loadKey(provider) {
  if (smoke || credentials.sessionOnly) return '';
  try {
    const file = await fs.readFile(store.keyFile(provider));
    const value = (await credentials.forProvider(provider).decrypt(file)).trim();
    return isProviderKey(provider, value) ? value : '';
  } catch {
    // A locked or unreadable key stays on disk until its owner replaces it.
    return '';
  }
}
function replaceKey(next) {
  key = next;
  store.data.audioModelCheck = {};
  if (status.phase === 'error' && !job && !status.text) update({ ...idle });
  if (audioCheckPending) void audioCheckPending.finally(() => scheduleAudioCheck(true)).catch(() => {});
  else scheduleAudioCheck(true);
  publish({ type: 'data' });
}
function syncEscape() {
  if (smoke || !native || native.dead) return;
  const id =
    job &&
    !job.finalizing &&
    ['starting', 'recording', 'stopping', 'transcribing', 'refining'].includes(status.phase)
      ? job.id
      : '';
  if (id === escapeJobId) return;
  escapeJobId = id;
  void native.request('escape', { enabled: !!id, jobId: id }).catch(() => {});
}
let cancelledRecording = null,
  capsuleHideTimer;
let settingsDraft = false,
  quitPrompt = false,
  allowQuit = false;
let shortcutCapturing = false,
  captureTimer;
let audioCheckPending, audioCheckTimer;
const windows = new Set();
const idle = {
  hasSelection: false,
  completedText: false,
  pendingGesture: false,
  answer: false,
  verified: false,
  pasted: false,
  uncertain: false,
  phase: 'idle',
  mode: 'dictate',
  text: '',
  error: '',
  finalizing: false,
  canUndo: false,
};
let status = { ...idle };
function publish(event) {
  for (const w of windows) if (!w.isDestroyed()) w.webContents.send('app:event', event);
}
function update(patch) {
  const previous = status;
  status = { ...status, ...patch };
  syncEscape();
  if (openLanguageMenu && !['recording', 'starting'].includes(status.phase))
    openLanguageMenu.closePopup(recorder);
  if (recorder && !recorder.isDestroyed()) {
    const surface = capsuleSurface(status);
    if (surface === 'hidden' || (status.phase === 'idle' && previous.phase !== 'idle')) recorder.hide();
    else if (
      previous.phase !== status.phase ||
      previous.mode !== status.mode ||
      capsuleSurface(previous) !== surface
    )
      positionRecorder(true);
  }
  publish({ type: 'status', status });
}
function safeError(e) {
  return String(e?.message ?? e)
    .replace(/sk-[\w-]+|(?:AIza|AQ\.)[\w.-]{16,}/g, '[redacted]')
    .slice(0, 500);
}
async function state() {
  const access = smoke ? {} : await native.request('accessibilityStatus').catch(() => ({}));
  const { credentialSource, style, appStyles, ...settings } = store.data.settings;
  const writing = store.writing.data;
  return {
    settings,
    writingSummary: {
      title: styleLabel(writing.general, settings.interfaceLanguage)[0],
      count: Object.keys(writing.apps).length,
    },
    audioModelCheck: store.data.audioModelCheck,
    frequentWords: store.vocabulary().frequent,
    readingStatus: reading?.status || 'off',
    personalMemory: store.memorySummary(),
    dictionary: store.data.dictionary.map(({ id, term, aliases, source, original }) => ({
      id,
      term,
      aliases,
      source,
      original: { auto: original?.auto === true || original?.auto === 1 },
    })),
    history: store.data.history.map((item) => {
      const row = publicHistory(item);
      // Pre-0.18 records had no usage flag. Preserve their local statistics
      // without copying the old rules into the public settings object.
      if (row.mode === 'dictate' && row.appWritingStyle === undefined && appStyles?.[row.bundleId])
        row.appWritingStyle = true;
      return row;
    }),
    exampleCount: store.data.examples.length,
    hasKey: !!key,
    sessionOnly: credentials.sessionOnly,
    providerKeys: Object.fromEntries(Object.keys(textProviders).map((id) => [id, providerKeys.has(id)])),
    version: app.getVersion(),
    onboarding: store.data.onboarding,
    session: loginState,
    status,
    shortcutErrors,
    fnActive: fnActive && !native.dead,
    microphone: systemPreferences.getMediaAccessStatus('microphone'),
    accessibility: access.trusted === true,
    fnSwitchesInput: access.fnSwitchesInput === true,
  };
}
function windowOptions(extra = {}) {
  return {
    show: false,
    width: 1100,
    height: 780,
    minWidth: 850,
    minHeight: 640,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#191b1f' : '#ffffff',
    title: 'Whisper',
    webPreferences: {
      spellcheck: false,
      preload: path.join(root, 'src/preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
    ...extra,
  };
}
async function createWindow(file, options) {
  const w = new BrowserWindow(windowOptions(options));
  windows.add(w);
  w.on('closed', () => windows.delete(w));
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', (e) => e.preventDefault());
  await w.loadFile(path.join(root, 'renderer', file));
  return w;
}
function refreshMenus() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'Whisper',
        submenu: [
          { label: tr('About Whisper', '关于 Whisper'), role: 'about' },
          { label: tr('Settings…', '设置…'), accelerator: 'Command+,', click: () => show('settings') },
          { type: 'separator' },
          { role: 'services' },
          { type: 'separator' },
          { label: tr('Hide Whisper', '隐藏 Whisper'), role: 'hide' },
          { role: 'hideOthers' },
          { role: 'unhide' },
          { type: 'separator' },
          { label: tr('Quit Whisper', '退出 Whisper'), role: 'quit' },
        ],
      },
      { role: 'fileMenu' },
      { role: 'editMenu' },
      { role: 'windowMenu' },
    ]),
  );
  if (!tray) return;
  const modes = [
    ['dictate', 'Dictate', '听写'],
    ['translate', 'Translate', '翻译'],
    ['ask', 'Ask anything', '随心提问'],
  ];
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: tr('Open Whisper', '打开 Whisper'), click: () => show() },
      { label: tr('Settings…', '设置…'), click: () => show('settings') },
      { type: 'separator' },
      ...modes.map(([mode, en, zh]) => ({
        label: tr(en, zh),
        click: () => toggle(mode).catch((e) => update({ error: safeError(e) })),
      })),
      { label: tr('Cancel recording', '取消录音'), click: () => cancel({ recoverable: true }) },
      ...(reading && reading.status !== 'off'
        ? [
            {
              label: reading.paused
                ? tr('Resume reading vocabulary', '继续学习阅读词汇')
                : tr('Pause reading vocabulary until quit', '暂停学习阅读词汇至退出'),
              click: () => reading.setPaused(!reading.paused).catch(() => show('settings')),
            },
          ]
        : []),
      { type: 'separator' },
      { label: tr('Quit Whisper', '退出 Whisper'), click: () => app.quit() },
    ]),
  );
}
function show(page) {
  if (typeof page === 'string' && ['home', 'history', 'dictionary', 'settings'].includes(page))
    hub.webContents.send('app:event', { type: 'navigate', page });
  hub.show();
  hub.focus();
}
async function configureFn(enabled, removed = store.data.settings.removedShortcuts) {
  fnActive = false;
  const result = await native.request('fn', { enabled, removed });
  fnActive = enabled && result.enabled;
  if (enabled && !fnActive)
    throw Error(
      tr(
        'Allow Accessibility for Whisper, then try again.',
        'Fn 未启用。请在系统设置中允许 Whisper 的辅助功能权限，再重试。',
      ),
    );
}
function registerShortcuts() {
  globalShortcut.unregisterAll();
  shortcutErrors = [];
  if (shortcutCapturing) return;
  const s = store.data.settings;
  const fields = [
    ['shortcut', 'dictate'],
    ['translateShortcut', 'translate'],
    ['askShortcut', 'ask'],
  ];
  const bindings = [['pasteShortcut', s.pasteShortcut, pasteLast]];
  for (const [field, mode] of fields) {
    if (!s.fnKey && !s.removedShortcuts.includes(mode)) bindings.push([field, s[field], () => toggle(mode)]);
    for (const key of s.additionalShortcuts[mode]) bindings.push([field, key, () => toggle(mode)]);
  }
  for (const [, accelerator, callback] of bindings) {
    try {
      if (
        !globalShortcut.register(accelerator, () =>
          Promise.resolve(callback()).catch((e) => update({ error: safeError(e) })),
        )
      )
        shortcutErrors.push(accelerator);
    } catch {
      shortcutErrors.push(accelerator);
    }
  }
}
function positionRecorder(preserve = false) {
  const [width, height] = capsuleSize(status);
  const old = recorder.getBounds();
  const d = screen.getDisplayNearestPoint(
    preserve ? { x: old.x + old.width / 2, y: old.y + old.height / 2 } : screen.getCursorScreenPoint(),
  ).workArea;
  recorder.setBounds({
    x: Math.max(
      d.x,
      Math.min(
        d.x + d.width - width,
        preserve ? Math.round(old.x + (old.width - width) / 2) : Math.round(d.x + (d.width - width) / 2),
      ),
    ),
    y: preserve ? Math.max(d.y, old.y + old.height - height) : d.y + d.height - height - 24,
    width,
    height,
  });
}
function capsuleSettings(settings) {
  return { ...settings, fnActive };
}
function hideCapsuleAfter(ms) {
  clearTimeout(capsuleHideTimer);
  // A harmless state refresh replaces the object. Only a new interaction or
  // different surface should keep the current window on screen.
  const phase = status.phase,
    surface = capsuleSurface(status);
  capsuleHideTimer = setTimeout(() => {
    if (
      !job &&
      !beginning &&
      status.phase === phase &&
      capsuleSurface(status) === surface &&
      !recorder.isDestroyed()
    )
      recorder.hide();
  }, ms);
}
function clearCancelledRecording() {
  if (cancelledRecording) clearTimeout(cancelledRecording.timer);
  cancelledRecording = null;
}
function showCapsule() {
  if (capsuleSurface(status) === 'hidden') return;
  positionRecorder();
  recorder.webContents.send('app:event', {
    type: 'capsuleSettings',
    settings: capsuleSettings(job?.settings || store.data.settings),
  });
  update({});
  recorder.showInactive();
  if (status.phase === 'idle') hideCapsuleAfter(1600);
}
async function setRecorderLanguage(value, secondary = false) {
  if (!job || job.mode !== 'translate' || !['starting', 'recording'].includes(status.phase))
    throw Error(tr('Choose a language while recording a translation.', '请在翻译录音时选择语言。'));
  if (!languages.some(([language]) => language === value))
    throw Error(tr('Unsupported language.', '不支持的语言。'));
  const field = secondary ? 'secondaryTargetLanguage' : 'targetLanguage';
  const other = secondary ? 'targetLanguage' : 'secondaryTargetLanguage';
  if (job.settings.translationOutput === 'bilingual' && job.settings[other] === value)
    throw Error(tr('Select two different languages.', '双语输出请选择两种不同的语言。'));
  const current = job;
  const previous = store.data.settings[field],
    priorTargets = store.data.settings.translationTargets;
  current.settings[field] = value;
  store.data.settings[field] = value;
  if (!secondary && !priorTargets.includes(value)) {
    store.data.settings.translationTargets = [value, ...priorTargets].slice(0, 3);
    current.settings.translationTargets = [...store.data.settings.translationTargets];
  }
  try {
    await store.save();
  } catch (e) {
    current.settings[field] = previous;
    store.data.settings[field] = previous;
    store.data.settings.translationTargets = priorTargets;
    current.settings.translationTargets = priorTargets;
    throw e;
  }
  if (job === current)
    recorder.webContents.send('app:event', {
      type: 'capsuleSettings',
      settings: capsuleSettings(current.settings),
    });
  publish({ type: 'data' });
}
function recorderLanguages(secondary = false) {
  if (!job || job.mode !== 'translate' || !['starting', 'recording'].includes(status.phase)) return;
  const options = (secondary = false) =>
    languages.map(([value, label]) => ({
      label: tr(value, label),
      type: 'radio',
      checked: job.settings[secondary ? 'secondaryTargetLanguage' : 'targetLanguage'] === value,
      enabled:
        job.settings.translationOutput !== 'bilingual' ||
        job.settings[secondary ? 'targetLanguage' : 'secondaryTargetLanguage'] !== value,
      click: () => setRecorderLanguage(value, secondary).catch((e) => update({ error: safeError(e) })),
    }));
  const active = job;
  if (openLanguageMenu) return;
  const second = secondary === true && active.settings.translationOutput === 'bilingual';
  const choices = options(second);
  const template = active.settings.translationTargets
    .map((target) => choices.find((_, i) => languages[i][0] === target))
    .filter(Boolean);
  template.push({ type: 'separator' }, { label: tr('All languages', '所有语言'), submenu: choices });
  if (job.settings.translationOutput === 'bilingual' && !second)
    template.push(
      { type: 'separator' },
      { label: tr('Second language', '第二种语言'), submenu: options(true) },
    );
  const menu = Menu.buildFromTemplate(template);
  openLanguageMenu = menu;
  return new Promise((resolve) =>
    menu.popup({
      window: recorder,
      callback: () => {
        if (openLanguageMenu === menu) openLanguageMenu = null;
        resolve();
      },
    }),
  );
}

function endShortcutCapture() {
  if (!shortcutCapturing) return;
  shortcutCapturing = false;
  clearTimeout(captureTimer);
  if (hub && !hub.isDestroyed()) hub.webContents.setIgnoreMenuShortcuts(false);
  registerShortcuts();
}
async function checkAudioModels(force = false) {
  if (smoke || !key) return store.data.audioModelCheck;
  if (audioCheckPending) return audioCheckPending;
  if (!force && !audioCheckDue(store.data.audioModelCheck)) return store.data.audioModelCheck;
  const checkedKey = key;
  audioCheckPending = refreshAudioModels({
    store, key: checkedKey, isCurrent: () => key === checkedKey && !quitting,
  })
    .then((check) => {
      publish({ type: 'data' });
      return check;
    })
    .finally(() => {
      audioCheckPending = null;
    });
  return audioCheckPending;
}
function scheduleAudioCheck(force = false) {
  void checkAudioModels(force).catch((e) => console.error(safeError(e)));
}
async function availableModels(options) {
  const models = await chat.listModels(options);
  if (store.data.settings.textModelMode === 'lightweight' || !store.data.settings.textModel) {
    const model = lightweightModel(models);
    if (model && model !== store.data.settings.textModel) {
      store.data.settings.textModel = model;
      await store.save();
    }
  }
  return models;
}
async function toggle(mode) {
  if (shortcutCapturing) return;
  if (job) {
    if (status.phase === 'recording') stop();
    else if (status.phase === 'starting') job.stopRequested = true;
    else if (beginning) beginning.stopRequested = true;
    return;
  }
  if (beginning) {
    beginning.stopRequested = true;
    return;
  }
  await begin(mode);
}
let beginning = null,
  changingCredential = false;
async function begin(mode, gesture) {
  if (changingCredential) throw Error(tr('Wait for the API key to finish saving.', '请稍候，正在保存密钥。'));
  if (beginning) throw Error(tr('The microphone is starting.', '麦克风正在启动，请稍候。'));
  clearCancelledRecording();
  clearTimeout(capsuleHideTimer);
  stopCorrectionCheck();
  const attempt = { gesture };
  beginning = attempt;
  try {
    return await beginRecording(mode, attempt);
  } catch (e) {
    if (!job && beginning === attempt) {
      update({ ...idle, phase: 'error', mode, error: safeError(e) });
      if (recorder && !smoke) showCapsule();
    }
    throw e;
  } finally {
    if (beginning === attempt) beginning = null;
  }
}
async function beginRecording(mode, attempt) {
  if (job) throw Error(tr('Finish the current recording first.', '请等待当前录音结束。'));
  if (!['dictate', 'translate', 'ask'].includes(mode))
    throw Error(tr('Unknown recording mode.', '未知录音模式。'));
  if (!key) throw Error(tr('Connect OpenAI in Settings.', '请先在设置中保存 OpenAI API Key。'));
  if (!attempt.gesture) checkTextKey(mode, store.data.settings);
  if (
    !attempt.gesture &&
    mode !== 'dictate' &&
    store.data.settings.textProvider === 'chatgpt' &&
    !(await chat.getSession()).sharing
  )
    throw Error(tr('Connect ChatGPT first.', '请先连接 ChatGPT。'));
  if (beginning !== attempt) return;
  const context = await native
    .request('context', {
      capture: true,
      ...reading.access(),
      captureTerms: store.data.settings.screenContext === true && mode === 'dictate',
      includeSelection: !attempt.gesture && mode === 'ask',
      adaptToApp: store.data.settings.adaptToApp,
    })
    .catch(() => ({ pid: 0, bundleId: '', selection: '', trusted: false }));
  if (beginning !== attempt) return;
  if (context.secure)
    throw Error(tr('Move out of the password field before starting.', '无法在密码输入框中录音或粘贴。'));
  if (context.pid === process.pid) context.pid = 0;
  const id = randomUUID();
  job = {
    id,
    mode: attempt.gesture?.mode || mode,
    gesture: attempt.gesture,
    earlyPCM: [],
    earlyBytes: 0,
    context,
    writing: store.writing.resolve(context.bundleId),
    controller: new AbortController(),
    started: Date.now(),
    settings: structuredClone(store.data.settings),
  };
  const current = job;
  if (!current.gesture && current.settings.muteAudio) await native.request('mute').catch(() => {});
  if (job !== current) return;
  if (attempt.stopRequested) current.stopRequested = true;
  current.key = key;
  // Prepare the microphone on key-down. The capsule, sound and system mute
  // belong to a confirmed tap, never to a hold or an unrelated Fn chord.
  const pendingGesture = !!current.gesture && !current.gesture.accepted;
  update({ ...idle, phase: 'starting', mode: current.mode, pendingGesture });
  positionRecorder();
  if (!smoke && !pendingGesture) recorder.showInactive();
  recorder.webContents.send('app:event', {
    type: 'start',
    id,
    pendingGesture,
    mode: current.mode,
    settings: capsuleSettings(job.settings),
  });
  job.startTimer = setTimeout(() => {
    if (job?.id === id && ['starting', 'stopping'].includes(status.phase))
      failRecording(tr('Allow microphone access and try again.', '麦克风未启动，请检查权限。'));
  }, 30000);
}
const fnGestures = createFnGestures({
  busy: () => !!(beginning || job),
  start(press) {
    void begin(press.mode, press).catch(() => {}); // begin reports errors through the capsule
  },
  select(press) {
    if (job?.gesture !== press) return;
    job.mode = press.mode;
    if (status.phase === 'starting') update({ mode: press.mode });
  },
  accept(press) {
    if (job?.gesture !== press) return;
    if (status.phase === 'starting' && status.pendingGesture) {
      update({ pendingGesture: false });
      if (!smoke) recorder.showInactive();
    }
    void activateRecording(job);
  },
  discard(press) {
    if (job?.gesture === press || beginning?.gesture === press) cancel();
  },
  finish() {
    if (beginning) beginning.stopRequested = true;
    if (job) stop();
  },
  guide(visible) {
    if (visible && !job && !beginning && !quitting) {
      update({ ...idle, phase: 'shortcutGuide' });
      showCapsule();
    } else if (!visible && status.phase === 'shortcutGuide') {
      recorder.hide();
      update({ ...idle });
    }
  },
});
function handleNativeEvent(event) {
  if (quitting) return;
  if (event.event === 'visibleWords') {
    if (!job && !beginning && !smoke) void reading?.receive(event);
    return;
  }
  if (event.event === 'reconnected') {
    if (!smoke) void native.request('watchWritingTarget').catch(() => {});
    // A fresh helper has no timers, target tokens or permissions. Rebuild the
    // current policy only. Do not repeat a previous screen read or paste.
    void Promise.allSettled([
      configureFn(store.data.settings.fnKey),
      reading?.configure(),
    ]).then(() => {
      if (!quitting) publish({ type: 'data' });
    });
    return;
  }
  if (event.event === 'disconnected') {
    stopCorrectionCheck();
    if (job) job.screen = undefined;
    reading?.disconnected();
    fnActive = false;
    fnGestures.reset();
    if (job?.gesture && !job.finalizing) cancel({ recoverable: true });
    publish({ type: 'data' });
    return;
  }
  if (event.event === 'cancel' && event.jobId === job?.id && job && !job.finalizing) {
    cancel({ recoverable: true });
    return;
  }
  if (event.event !== 'shortcut') return;
  if (
    event.edge === 'reset' ||
    shortcutCapturing ||
    !store.data.settings.fnKey ||
    !fnActive ||
    store.data.settings.removedShortcuts.includes(event.mode)
  ) {
    fnGestures.reset();
    return;
  }
  fnGestures.handle(event);
}
// Sample only after the microphone and gesture have committed. Neither the
// audio stream nor final insertion waits for Accessibility to respond.
async function prepareScreen(current) {
  const { pid, targetToken, trusted } = current.context;
  if (
    current.mode !== 'dictate' ||
    !mayRead(store.data.settings, current.context) ||
    current.settings.screenContext !== true ||
    store.data.settings.screenContext !== true ||
    !trusted ||
    !pid ||
    !targetToken
  )
    return;
  const snapshot = {};
  current.screen = snapshot;
  const { terms } = await native.request('contextTerms', { pid, targetToken });
  if (job === current && current.screen === snapshot && mayRead(store.data.settings, current.context) && store.data.settings.screenContext === true) {
    snapshot.index = screenIndex(terms, current.context);
    if (current.settings.recordEdits === true && store.data.settings.recordEdits === true &&
        store.data.settings.retentionDays !== -1 && Array.isArray(terms) && terms.length <= 48)
      snapshot.editTerms = terms;
    snapshot.ready = true;
  }
}
async function activateRecording(current) {
  if (
    job !== current ||
    status.phase !== 'starting' ||
    !current.micReady ||
    current.committing ||
    (current.gesture && !current.gesture.accepted)
  )
    return;
  current.committing = true;
  const { settings, context, mode } = current;
  try {
    checkTextKey(mode, settings);
    if (
      current.gesture &&
      mode !== 'dictate' &&
      settings.textProvider === 'chatgpt' &&
      !(await chat.getSession()).sharing
    )
      throw Error(tr('Connect ChatGPT first.', '请先连接 ChatGPT。'));
    if (job !== current) return;
    if (current.gesture && mode === 'ask' && context.pid > 0 && context.targetToken && mayRead(store.data.settings, context)) {
      const selection = await native
        .request('selectionForTarget', {
          pid: context.pid,
          targetToken: context.targetToken,
        })
        .catch(() => null);
      if (job !== current) return;
      if (selection?.matched && mayRead(store.data.settings, context)) Object.assign(context, selection);
      else Object.assign(context, { pid: 0, selection: '', hasSelection: true });
    }
    if (current.gesture && settings.muteAudio) {
      await native.request('mute').catch(() => {});
      if (job !== current) return;
    }
    clearTimeout(current.startTimer);
    const voice =
      settings.liveAudio && current.earlyBytes <= 144000 ? store.recognition(context, settings) : null;
    if (smoke && voice) current.sentOptions = voice;
    if (voice && !smoke) {
      const options = { ...voice, signal: current.controller.signal };
      current.live = openLive({ ...options, key: current.key });
      if (settings.textProvider === 'api' && (mode !== 'dictate' || settings.cleanup))
        current.channel = prepareText(current.key);
    }
    if (smoke) current.live = current.mockLive;
    for (const frame of current.earlyPCM) current.live?.append(frame);
    current.earlyPCM = [];
    update({
      phase: 'recording',
      mode,
      pendingGesture: false,
      hasSelection: mode === 'ask' && !!context.selection?.trim(),
    });
    void prepareScreen(current).catch(() => {});
    // Build an expired local index while speech is still in progress. The
    // cache is invalidated on edits, and the final pass checks again.
    if (mode === 'dictate')
      setImmediate(() => {
        if (job !== current || status.phase !== 'recording') return;
        void prepareDictations(current, store.data, native).catch(() => {});
        store.vocabulary();
      });
    if (current.stopRequested) stop();
    else if (settings.sound) recorder.webContents.send('app:event', { type: 'startSound', id: current.id });
  } catch (e) {
    if (job === current) await failRecording(safeError(e));
  }
}
function stop() {
  if (!job) return;
  if (['recording', 'starting'].includes(status.phase)) {
    if (status.phase === 'starting') {
      job.stopRequested = true;
      return;
    }
    clearTimeout(job.startTimer);
    update({ phase: 'stopping' });
    recorder.webContents.send('app:event', { type: 'stop', id: job.id });
  }
}
function cancel({ recoverable = false } = {}) {
  // Once persistence starts, finish that result instead of offering an undo that could duplicate it.
  if (recoverable && job?.finalizing) return;
  beginning = null;
  clearTimeout(capsuleHideTimer);
  clearCancelledRecording();
  if (!job) {
    recorder?.hide();
    return;
  }
  const current = job;
  job = null;
  clearTimeout(current.startTimer);
  current.screen = undefined;
  current.controller.abort();
  current.live?.cancel();
  current.channel?.close();
  native.request('restoreMute').catch(() => {});
  const preserve =
    recoverable && !quitting && ['recording', 'stopping', 'transcribing', 'refining'].includes(status.phase);
  if (preserve) {
    cancelledRecording = {
      current,
      audio: current.audio,
      duration: current.duration ?? Math.round((Date.now() - current.started) / 1000),
    };
    const pending = cancelledRecording;
    pending.timer = setTimeout(() => {
      if (cancelledRecording === pending) {
        clearCancelledRecording();
        if (status.phase === 'cancelled') {
          recorder.hide();
          update({ ...idle });
        }
      }
    }, 8000);
  }
  recorder.webContents.send('app:event', { type: 'cancel', id: current.id, preserve });
  if (preserve) {
    update({ ...idle, phase: 'cancelled', mode: current.mode, canUndo: !!cancelledRecording.audio });
    if (!smoke && status.canUndo) recorder.showInactive();
  } else {
    recorder.hide();
    update({ ...idle });
  }
}
function cancelledAudio(id, bytes) {
  const pending = cancelledRecording;
  if (!pending || pending.current.id !== id) return;
  const audio = Buffer.from(bytes);
  if (audio.length <= 44 || audio.length > 25_000_000) return;
  pending.audio = audio;
  if (status.phase === 'cancelled' && !status.canUndo) {
    update({ canUndo: true });
    if (!smoke) recorder.showInactive();
  }
}
async function undoCancel() {
  const pending = cancelledRecording;
  if (!pending?.audio || job || beginning)
    throw Error(tr('This recording can no longer be restored.', '这段录音已无法恢复。'));
  clearCancelledRecording();
  clearTimeout(capsuleHideTimer);
  job = {
    ...pending.current,
    id: randomUUID(),
    duration: pending.duration,
    processing: false,
    live: undefined,
    channel: undefined,
    key,
    controller: new AbortController(),
  };
  recorder.webContents.send('app:event', {
    type: 'capsuleSettings',
    settings: capsuleSettings(job.settings),
  });
  update({
    phase: 'stopping',
    mode: job.mode,
    error: '',
    text: '',
    canUndo: false,
    finalizing: false,
  });
  if (!smoke) recorder.showInactive();
  await processAudio(job.id, pending.audio);
}
async function failRecording(error) {
  cancel();
  update({ phase: 'error', error });
  if (!smoke) showCapsule();
}
async function processAudio(id, bytes) {
  const current = job;
  if (!current || current.id !== id) {
    cancelledAudio(id, bytes);
    return;
  }
  if (current.processing || (current.gesture && !current.gesture.accepted)) return;
  current.processing = true;
  clearTimeout(current.startTimer);
  const audio = Buffer.from(bytes);
  current.audio = audio;
  current.duration ??= Math.round(Math.max(0, audio.length - 44) / 32000);
  // Do not lose the last buffer if the user cancels while the helper is restoring sound.
  const restore = native.request('restoreMute').catch(() => {});
  const signal = current.controller.signal,
    settings = current.settings,
    credential = current.key || key;
  // Audio requests never receive history. Retrieve only after private-turn routing.
  const timings = {};
  const start = performance.now();
  current.controller.signal.addEventListener('abort', () => current.live?.cancel(), { once: true });
  let transcript = '';
  let skipHistory =
    current.mode === 'ask' &&
    !!(current.context.hasSelection || current.context.selection || current.context.selectionTruncated);
  const item = {
    id,
    createdAt: new Date().toISOString(),
    mode: current.mode,
    appName: current.context.appName ?? '',
    webApp: current.context.webApp,
    retryOf: current.retryOf,
    bundleId: current.context.bundleId ?? '',
    duration: current.duration ?? Math.round((Date.now() - current.started) / 1000),
    text: '',
    transcript: '',
    error: '',
    hasAudio: false,
  };
  try {
    update({ phase: 'transcribing' });
    validateWav(audio);
    if (!smoke && reviewEnabled(settings, current.mode) && reviewEnabled(store.data.settings, current.mode))
      current.review = startReview({ executable: nativePath, audio, signal });
    const options = current.live ? null : { audio, ...store.recognition(current.context, settings), signal };
    if (smoke && options) current.sentOptions = { settings: options.settings };
    item.audioModel = current.live ? streamModel(settings) : settings.audioModel;
    let weakRanges;
    if (current.live) {
      const decoded = await current.live.finish({ details: !!current.review });
      transcript = typeof decoded === 'string' ? decoded : decoded.text;
      weakRanges = decoded.uncertain;
    } else if (smoke)
      transcript = await transcribe({
        ...options,
        key: 'test-only',
        fetchImpl: async () => new Response(JSON.stringify({ text: 'Local audio pipeline test.' })),
      });
    else transcript = await transcribe({ ...options, key: credential });
    timings.recognition = Math.round(performance.now() - start);
    await restore;
    signal.throwIfAborted();
    item.transcript = transcript;
    if (!transcript) throw Error(tr('Audio is silent.', '未检测到语音。'));
    // The original sets the storage boundary even if the editor removes the
    // sensitive term or throws before returning any text.
    skipHistory ||= looksPrivate(transcript);
    const editing = dictationEditing(settings);
    const local = privateTurn(current.mode, transcript, current.context, settings.interfaceLanguage, settings);
    skipHistory ||= !!local;
    const needsText = !local && (current.mode !== 'dictate' || settings.cleanup);
    const session = needsText && settings.textProvider === 'chatgpt' ? await chat.getSession() : null;
    signal.throwIfAborted();
    let writingApplied = false;
    let result = local?.text ?? transcript,
      action = local?.action ?? 'insert';
    if (needsText) {
      if (readyForText(settings, session)) {
        // A missing account model is resolved only for a requested cloud operation.
        const model = await resolveTextModel(
          settings, current.mode, transcript, store.data.audioModelCheck?.textModels, availableModels, signal,
        );
        signal.throwIfAborted();
        if (!model) throw Error(tr('Select a text model.', '请选择文字模型。'));
        item.textModel = model;
        item.provider = settings.textProvider;
        if (current.mode === 'dictate') item.editing = editing;
        update({ phase: 'refining' });
        let references;
        if (!skipHistory && canMatch(current, store.data)) {
          const match = await retrieveDictations(current, store.data, native, transcript).catch(() => null);
          signal.throwIfAborted();
          if (match && canMatch(current, store.data)) {
            references = match.references;
            item.contextMatches = match.log;
          }
        }
        // Freeze the target at the start, but respect a reset before upload.
        const latest = store.writing.resolve(current.context.bundleId);
        const writing = current.writing?.prompt === latest?.prompt && current.writing?.type === latest?.type
          ? current.writing : null;
        const { request, style } = refinementForTurn({
          mode: current.mode, text: transcript, settings, references, writing,
        });
        if (style)
          item.appWritingStyle = Object.hasOwn(store.writing.data.apps, appKey(current.context.bundleId));
        if (smoke) current.sentRequest = request;
        const args = { model, request, signal, quality: settings.quality, mode: current.mode };
        const refinedAt = performance.now();
        let response;
        if (smoke) response = { text: current.mockReply || 'ANSWER\nSynthetic answer' };
        else response = await submitText(
          { settings, key: credential, chat, providerKeys, channel: current.channel }, args,
        );
        if (response.transport) timings.transport = response.transport;
        timings.refinement = Math.round(performance.now() - refinedAt);
        const routed = routeResult(current.mode, response.text, current.context, transcript, references, style);
        writingApplied = !!style;
        result = routed.text;
        action = routed.action;
      } else if (current.mode !== 'dictate')
        throw Error(tr('Connect your text provider in Settings.', '请在设置中连接文字服务。'));
    }
    signal.throwIfAborted();
    // No provider calls below this point. A revoked permission or edit while
    // awaiting the response is reflected in the current local index.
    const snapshot = mayRead(store.data.settings, current.context) ? current.screen : undefined;
    const index = snapshot?.index;
    current.screen = undefined;
    let uncertain = false;
    if (!skipHistory && current.review && reviewEnabled(store.data.settings, current.mode)) {
      const parts = current.review.take();
      const reviewed = reviewDictation({
        text: result,
        raw: transcript,
        weakRanges,
        parts,
        audio,
        organized: item.editing === 'organize',
      });
      uncertain = reviewed.uncertain;
      if (parts) item.mandarinReview = uncertain ? 'unclear' : reviewed.text === result ? 'kept' : 'repaired';
      result = reviewed.text;
    }
    if (!skipHistory) {
      const feedback = {};
      if (current.mode === 'dictate' && !writingApplied)
        item.appWritingStyle = store.writing.data.apps[appKey(current.context.bundleId)]?.type === 'legacy';
      // Finish the same editing mode that was requested for this utterance.
      // Screen permission, dictionary and forgotten words still come from live settings.
      result = store.personalize(result, current.context, current.mode, index, {
        raw: transcript,
        feedback,
        editing,
        writingApplied,
      });
      if (snapshot && store.data.settings.screenContext === true) {
        // Save only the outcome. Neither a candidate list nor the sampled text is retained.
        item.contextOutcome = feedback.applied
          ? 'applied'
          : index
            ? 'unused'
            : snapshot.ready
              ? 'empty'
              : 'late';
      }
    }
    skipHistory ||= looksPrivate(result);
    item.action = action;
    if (smoke) current.resultAction = action;
    item.timings = timings;
    const answer = action === 'answer';
    item.text = result;
    lastResult = result;
    current.finalizing = true;
    update({ finalizing: true });
    const observe = !skipHistory && current.mode === 'dictate' && !smoke &&
      store.data.settings.retentionDays !== -1;
    const journal = observe && settings.recordEdits === true && store.data.settings.recordEdits === true;
    const permitted = mayRead(store.data.settings, current.context);
    const monitor = permitted && (journal || (observe && settings.autoAddWords && store.data.settings.autoAddWords));
    if (journal) item.editCapture = permitted ? 'notAttempted' : 'denied';
    if (!skipHistory) await store.addHistory(item, audio);
    let pasted = false,
      verified = false;
    if (
      !answer &&
      !uncertain &&
      current.settings.autoPaste &&
      current.context.pid > 0 &&
      job === current &&
      current.context.targetToken
    ) {
      // The native helper may wait to restore the clipboard. Don't keep a
      // progress window over the text during that wait.
      recorder.hide();
      const reply = await native
        .request('paste', {
          pid: current.context.pid,
          targetToken: current.context.targetToken,
          journal,
          checkCorrections: monitor,
          text: result,
        })
        .catch(() => ({ pasted: false }));
      pasted = !!reply.pasted;
      verified = pasted && !!reply.verified;
      if (monitor && verified && mayRead(store.data.settings, current.context)) {
        if (journal) item.editCapture = 'verified';
        checkCorrection(item, current.context, snapshot?.editTerms);
      } else if (journal && permitted) void markCapture(store, item, 'unverified');
    }
    if (job === current) {
      job = null;
      update({
        phase: 'done',
        answer,
        uncertain,
        verified,
        pasted,
        finalizing: false,
        text: result,
        error: '',
      });
      if (capsuleSurface(status) === 'copy') {
        if (!smoke) recorder.showInactive();
        hideCapsuleAfter(6000);
      }
      publish({ type: 'data' });
    }
  } catch (e) {
    if (current.controller.signal.aborted) return;
    // If the history write failed, keep the completed translation or edit as well.
    // A text-model failure leaves only the original speech, which must never auto-paste.
    const completedText = !!item.text;
    item.text ||= transcript;
    item.error =
      e?.message === 'Unexpected format. No text was inserted.'
        ? tr(e.message, '返回格式异常，未插入文字。')
        : safeError(e);
    current.finalizing = true;
    update({ finalizing: true });
    try {
      if (!skipHistory) await store.addHistory(item, audio);
    } catch {
      item.error = tr('Cannot save history. Copy the text before closing.', '历史保存失败，请先复制文字。');
    }
    if (job === current) {
      job = null;
      recorder.hide();
      update({
        ...idle,
        phase: 'error',
        mode: current.mode,
        text: item.text,
        completedText,
        error: item.error,
      });
      if (!smoke) showCapsule();
      publish({ type: 'data' });
    }
  } finally {
    current.review?.dispose();
    current.channel?.close();
  }
}
let correctionCheck;
function stopCorrectionCheck() {
  correctionCheck?.stop();
  correctionCheck = null;
}
function checkCorrection(item, { targetToken: token, reader }, screenTerms) {
  stopCorrectionCheck();
  const context = { reader };
  const stop = watchEdits({
    store, item, screenTerms,
    active: () => !quitting && !job && !beginning && mayRead(store.data.settings, context),
    read: () => native.request('editedSpan', { targetToken: token }),
    onWord: () => publish({ type: 'data' }),
  });
  correctionCheck = { stop, context };
}
async function localCopy(text) {
  const result = await native.request('copyLocal', { text });
  if (!result.copied) throw Error(tr('Couldn’t copy on this device.', '无法复制到本机剪贴板。'));
}
async function pasteLast() {
  const text = lastResult || store.data.history.find((h) => h.text && !h.error)?.text;
  if (!text) throw Error(tr('There is nothing to paste yet.', '还没有可粘贴的文本。'));
  if (job || beginning) throw Error(tr('Finish recording first.', '请先结束录音。'));
  const target = await native.request('context', { capture: true, includeSelection: false });
  if (target.secure) throw Error(tr('Cannot paste into a password field.', '无法粘贴到密码框。'));
  if (target.pid === process.pid || !target.trusted || !target.pid) {
    await localCopy(text);
    if (capsuleSurface(status) === 'copy' && text === status.text) hideCapsuleAfter(650);
    return { pasted: false, reason: tr('Copied.', '文本已复制。') };
  }
  const reply = await native.request('paste', { pid: target.pid, targetToken: target.targetToken, text });
  if (!reply.pasted)
    throw Error(tr('The target changed. Place the cursor and retry.', '输入位置已变化，请定位光标后重试。'));
  return reply;
}
function trusted(event, source) {
  const owner = BrowserWindow.fromWebContents(event.sender);
  const expected = path.join(root, 'renderer', owner === recorder ? 'recorder.html' : 'index.html');
  if (
    !windows.has(owner) ||
    fileURLToPath(new URL(event.senderFrame.url)) !== expected ||
    (source === 'recorder' && owner !== recorder) ||
    (source === 'hub' && owner !== hub)
  )
    throw Error('Unauthorized IPC');
}
function handle(name, callback, source) {
  ipcMain.handle(`app:${name}`, async (event, ...args) => {
    trusted(event, source);
    try {
      return await callback(...args);
    } catch (e) {
      throw Error(safeError(e));
    }
  });
}
let writingRequest;
function cancelWriting(id) {
  if (!writingRequest || (id !== undefined && writingRequest.id !== id)) return;
  writingRequest.controller.abort();
  writingRequest = null;
}
function wireWriting() {
  handle('writingProfiles', async () => {
    if (!store.writing.available)
      throw Error(tr('Writing preferences couldn’t be read. The file was left intact.', '写作偏好无法读取，已保留原文件。'));
    const target = smoke ? { bundleId: 'local.smoke', name: 'Synthetic Editor' }
      : await native.request('writingTarget').catch(() => ({}));
    return { ...store.writing.profiles(), target };
  }, 'hub');
  handle('saveWriting', async (id, profile) => {
    try {
      const profiles = await store.writing.save(id, profile);
      publish({ type: 'data' });
      return profiles;
    } catch {
      throw Error(tr('Couldn’t save. Check the instructions and try again.', '未能保存，请检查指令后重试。'));
    }
  }, 'hub');
  handle('generateWriting', async (id, input) => {
    if (!Number.isSafeInteger(id) || id < 1 || changingCredential || smoke || !hub?.isVisible())
      throw Error(tr('Writing service unavailable.', '文字服务暂不可用。'));
    cancelWriting();
    const controller = new AbortController();
    writingRequest = { id, controller };
    try {
      return await generateWriting(input, {
        settings: store.data.settings, available: store.data.audioModelCheck?.textModels,
        key, chat, providerKeys, signal: controller.signal,
      });
    } finally {
      if (writingRequest?.controller === controller) writingRequest = null;
    }
  }, 'hub');
  handle('cancelWriting', cancelWriting, 'hub');
  handle('styleIcons', async (ids) => {
    if (!Array.isArray(ids) || !ids.length || ids.length > 16 || ids.some((id) => !appKey(id))) return {};
    return native.request('readerIcons', { bundleIds: ids });
  }, 'hub');
}
function wire() {
  wireWriting();
  handle('state', state);
  handle('show', show);
  handle('settingsDraft', (value) => {
    settingsDraft = value === true;
  });
  handle('recorderLanguages', recorderLanguages, 'recorder');
  handle('styleAppNames', async (ids) => {
    if (
      !Array.isArray(ids) ||
      ids.length > 300 ||
      ids.some((id) => typeof id !== 'string' || id.length > 255)
    )
      throw Error(tr('Invalid app list.', '应用列表无效。'));
    return native.request('appNames', { bundleIds: ids });
  }, 'hub');
  async function chooseAppFile() {
    const result = await dialog.showOpenDialog(hub, {
      title: tr('Choose app', '选择应用'),
      defaultPath: '/Applications',
      properties: ['openFile'],
      filters: [{ name: tr('Applications', '应用'), extensions: ['app'] }],
    });
    if (result.canceled) return null;
    const file = result.filePaths[0];
    if (path.extname(file).toLowerCase() !== '.app')
      throw Error(tr('Choose an application.', '请选择应用程序。'));
    return file;
  }
  async function chooseApp() {
    const file = await chooseAppFile();
    if (!file) return null;
    const identity = await native.request('appIdentity', { path: file });
    if (!appKey(identity.bundleId)) throw Error(tr('Unrecognized application.', '无法识别这个应用。'));
    return identity;
  }
  handle('chooseStyleApp', chooseApp, 'hub');
  handle('installedReadingApps', () => reading.discover());
  handle('endReadingDiscovery', () => reading.endDiscovery());
  handle('readerIcons', (ids) => reading.icons(ids));
  handle('historyIcons', (ids) => {
    if (!Array.isArray(ids) || !ids.length || ids.length > 16 ||
      ids.some((id) => typeof id !== 'string' || !id || id.length > 255 ||
        !store.data.history.some((item) => item.bundleId === id))) return {};
    return native.request('readerIcons', { bundleIds: ids });
  });
  handle('browseReadingApp', async () => {
    const file = await chooseAppFile();
    if (!file) return null;
    const app = await reading.browse(file);
    if (!app) throw Error(tr('Choose an eligible desktop app.', '请选择支持读取的前台应用。'));
    return app;
  });
  handle('chooseReadingApp', async (ids) => {
    const apps = await reading.select(ids);
    if (!apps) throw Error(tr('The app list changed. Refresh and try again.', '应用列表已变化，请刷新后重试。'));
    return apps;
  });
  handle('clearReadingWords', () => reading.clear());
  handle('resumeReading', () => reading.setPaused(false));
  handle('setupLink', (kind) => {
    const links = {
      keys: 'https://platform.openai.com/api-keys',
      deepseekKeys: 'https://platform.deepseek.com/api_keys',
      geminiKeys: 'https://aistudio.google.com/apikey',
      billing: 'https://platform.openai.com/settings/organization/billing/overview',
      credits: 'https://developers.openai.com/api/docs/guides/chatgpt-api-credits',
      grants: 'https://platform.openai.com/settings/organization/billing/credit-grants',
      usage: 'https://platform.openai.com/usage',
    };
    if (!Object.hasOwn(links, kind)) throw Error(tr('Unknown setup page.', '未知配置页面。'));
    return shell.openExternal(links[kind]);
  });
  handle('onboarding', async (value) => {
    if (!['deferred', 'complete'].includes(value)) throw Error(tr('Invalid setup state.', '配置状态无效。'));
    if (
      value === 'complete' &&
      (!key || systemPreferences.getMediaAccessStatus('microphone') !== 'granted')
    )
      throw Error(tr('Connect OpenAI and allow microphone access first.', '请先保存 API Key 并允许麦克风。'));
    store.data.onboarding = value;
    await store.save();
    return { onboarding: value };
  });
  handle('captureShortcut', (enabled) => {
    if (!enabled) {
      endShortcutCapture();
      return;
    }
    if (job)
      throw Error(tr('Finish recording before editing shortcuts.', '请先结束当前录音或处理，再修改快捷键。'));
    fnGestures.reset();
    shortcutCapturing = true;
    globalShortcut.unregisterAll();
    hub.webContents.setIgnoreMenuShortcuts(true);
    clearTimeout(captureTimer);
    captureTimer = setTimeout(() => {
      endShortcutCapture();
      publish({ type: 'captureEnded' });
    }, 60000);
  });
  handle('settings', async (patch) => {
    if (changingCredential)
      throw Error(tr('Wait for the API key to finish saving.', '请稍候，正在保存密钥。'));
    if (!patch || typeof patch !== 'object') throw Error(tr('Invalid settings.', '设置格式错误。'));
    const next = { ...store.data.settings };
    for (const [k, v] of Object.entries(patch)) {
      if (!Object.hasOwn(defaults, k) || ['credentialSource', 'readingReviewUntil', 'style', 'appStyles'].includes(k))
        continue;
      if (typeof v !== typeof defaults[k]) throw Error(tr('Invalid field type.', '设置类型错误。'));
      if (typeof v === 'string' && v.length > 4000)
        throw Error(tr('Shorten the preference text.', '设置文本过长。'));
      next[k] = v;
    }
    if (
      !['system', 'light', 'dark'].includes(next.theme) ||
      ![-1, 0, 1, 7, 30, 365].includes(next.retentionDays) ||
      !/^[-\w.]{1,80}$/.test(next.audioModel) ||
      (next.language && !/^[a-z]{2,3}$/.test(next.language))
    )
      throw Error(tr('Invalid preference.', '设置值无效。'));
    if (
      ![liveModel, turnModel].includes(next.streamModel) ||
      !['en', 'zh'].includes(next.interfaceLanguage) ||
      !['api', 'chatgpt', ...Object.keys(textProviders)].includes(next.textProvider) ||
      !['ultra', 'fast', 'accurate'].includes(next.quality) ||
      !['organize', 'light'].includes(next.cleanupLevel) ||
      !/^[a-zA-Z0-9._-]{1,100}$/.test(next.apiTextModel) ||
      !next.languageVariants ||
      Array.isArray(next.languageVariants) ||
      Object.values(next.languageVariants).some((v) => typeof v !== 'string' || v.length > 80) ||
      ![next.targetLanguage, next.secondaryTargetLanguage].every((name) =>
        languages.some(([id]) => id === name),
      ) ||
      !Array.isArray(next.translationTargets) ||
      next.translationTargets.length < 1 ||
      next.translationTargets.length > 3 ||
      new Set(next.translationTargets).size !== next.translationTargets.length ||
      next.translationTargets.some((t) => !languages.some(([id]) => id === t)) ||
      !Array.isArray(next.removedShortcuts) ||
      next.removedShortcuts.length > 2 ||
      next.removedShortcuts.some((mode) => !['translate', 'ask'].includes(mode)) ||
      !next.additionalShortcuts ||
      ['dictate', 'translate', 'ask'].some(
        (k) =>
          !Array.isArray(next.additionalShortcuts[k]) ||
          next.additionalShortcuts[k].length > 6 ||
          next.additionalShortcuts[k].some((v) => typeof v !== 'string' || !v || v.length > 100),
      )
    )
      throw Error(tr('Invalid preference.', '设置值无效。'));
    if (!next.learnFrequentWords || next.retentionDays === -1) next.learnVisibleWords = false;
    if (!next.learnVisibleWords && store.data.settings.learnVisibleWords) next.readingReviewUntil = 0;
    reading.validate(next);
    if ('alwaysWords' in patch) {
      try {
        Object.assign(next, store.validateMemory(next));
      } catch {
        throw Error(
          tr(
            'Use up to 8 short names, without credentials or contact details.',
            '最多填写 8 个简短名称，请勿包含密钥或联系方式。',
          ),
        );
      }
    }
    if (!next.translationTargets.includes(next.targetLanguage)) {
      if (patch.targetLanguage)
        next.translationTargets = [next.targetLanguage, ...next.translationTargets].slice(0, 3);
      else next.targetLanguage = next.translationTargets[0];
    }
    if (next.fnKey !== store.data.settings.fnKey) next.removedShortcuts = [];
    const primary = [next.shortcut];
    if (!next.removedShortcuts.includes('translate')) primary.push(next.translateShortcut);
    if (!next.removedShortcuts.includes('ask')) primary.push(next.askShortcut);
    const shortcuts = [
      ...(next.fnKey ? [] : primary),
      next.pasteShortcut,
      ...['dictate', 'translate', 'ask'].flatMap((k) => next.additionalShortcuts[k]),
    ];
    if (new Set(shortcuts).size !== shortcuts.length)
      throw Error(tr('This shortcut is already in use.', '快捷键不能重复。'));
    if (
      !['single', 'bilingual'].includes(next.translationOutput) ||
      !['lightweight', 'manual'].includes(next.textModelMode) ||
      !['auto', 'manual'].includes(next.audioModelMode)
    )
      throw Error(tr('Invalid preference.', '设置值无效。'));
    if (next.translationOutput === 'bilingual' && next.targetLanguage === next.secondaryTargetLanguage)
      throw Error(tr('Select two different languages.', '双语输出请选择两种不同的语言。'));
    // Saving a learning preference must work offline, even before a model is chosen.
    endShortcutCapture();
    const previous = store.data.settings;
    if (previous.textProvider !== next.textProvider && !readyForText(next, loginState))
      throw Error(tr('Connect this provider first.', '请先连接该服务。'));
    if (next.audioModelMode === 'auto') {
      const available = store.data.audioModelCheck?.available;
      next.audioModel = available?.includes('gpt-transcribe') ? 'gpt-transcribe' : previous.audioModel;
    }
    try {
      if (next.fnKey !== previous.fnKey || (next.fnKey && 'removedShortcuts' in patch))
        await configureFn(next.fnKey, next.removedShortcuts);
      store.data.settings = next;
      registerShortcuts();
      if (shortcutErrors.length)
        throw Error(
          tr(
            `Shortcut unavailable · ${shortcutErrors.join(', ')}`,
            `快捷键不可用：${shortcutErrors.join(', ')}。请选择其他组合键。`,
          ),
        );
      await store.save();
    } catch (e) {
      store.data.settings = previous;
      await configureFn(previous.fnKey).catch(() => {});
      registerShortcuts();
      throw Error(tr(`Changes not saved. ${safeError(e)}`, `设置未保存，原设置已保留：${safeError(e)}`));
    }
    const modelSettings = ['textProvider', 'apiTextModel', 'textModel', 'textModelMode', 'interfaceLanguage', 'quality'];
    if (modelSettings.some((k) => previous[k] !== next[k]))
      cancelWriting();
    const permissionsChanged = JSON.stringify(previous.visibleWordApps) !== JSON.stringify(next.visibleWordApps);
    if (permissionsChanged) {
      if (correctionCheck && !mayRead(next, correctionCheck.context)) stopCorrectionCheck();
      if (job && !mayRead(next, job.context)) {
        job.screen = undefined;
        job.context.selection = '';
        job.context.reader = '';
      }
      await native.request('revokeReads', reading.access()).catch(() => {});
    }
    if (!next.screenContext && job) job.screen = undefined;
    if (previous.dictationContext && (!next.dictationContext || !next.cleanup || next.retentionDays === -1))
      void native.request('prepareDictations', { candidates: [] }).catch(() => {});
    if (job?.review && !reviewEnabled(next, job.mode)) job.review.dispose();
    if (
      (next.screenContext && !previous.screenContext) ||
      (next.dictationContext && !previous.dictationContext) ||
      (reviewEnabled(next, 'dictate') && !reviewEnabled(previous, 'dictate'))
    )
      warmPhonetics();
    const settingsWarnings = [];
    const readingChanged =
      previous.learnVisibleWords !== next.learnVisibleWords ||
      previous.learnFrequentWords !== next.learnFrequentWords ||
      previous.retentionDays !== next.retentionDays ||
      permissionsChanged;
    if (readingChanged) {
      try {
        await reading.configure();
      } catch {
        settingsWarnings.push(tr('Reading preferences need attention.', '阅读词汇设置未完全应用。'));
      }
    }
    try {
      await store.prune();
    } catch {
      settingsWarnings.push(tr('History cleanup failed. Try again later.', '历史清理未完成，请稍后重试'));
    }
    if (readingChanged || previous.interfaceLanguage !== next.interfaceLanguage) refreshMenus();
    if (!job && recorder && !recorder.isDestroyed()) {
      recorder.webContents.send('app:event', { type: 'capsuleSettings', settings: capsuleSettings(next) });
      recorder.webContents.send('app:event', { type: 'status', status });
    }
    if (previous.recordEdits !== next.recordEdits || previous.screenContext !== next.screenContext ||
        next.retentionDays === -1 || (!next.autoAddWords && !next.recordEdits)) stopCorrectionCheck();
    nativeTheme.themeSource = next.theme;
    registerShortcuts();
    try {
      if (!smoke && next.launchAtLogin !== previous.launchAtLogin)
        app.setLoginItemSettings({ openAtLogin: next.launchAtLogin });
    } catch {
      settingsWarnings.push(tr('Login item was not updated.', '开机启动设置未应用'));
    }
    if (!smoke) next.hideDock ? app.dock.hide() : app.dock.show();
    if (previous.audioModelMode !== next.audioModelMode) scheduleAudioCheck(true);
    publish({ type: 'data' });
    return { ...(await state()), settingsWarnings };
  });
  const credentialChange = (action) => async (...input) => {
    if (job || beginning) throw Error(tr('Finish recording first.', '请先结束录音。'));
    if (changingCredential) throw Error(tr('Wait for the current change to finish.', '正在保存，请稍候。'));
    cancelWriting();
    changingCredential = true;
    try {
      return await action(...input);
    } finally {
      changingCredential = false;
    }
  };
  async function saveProviderKey(provider, value) {
    if (smoke || typeof value !== 'string' || value.length > 1000 || (value && !value.trim()))
      throw Error(tr('Invalid API key.', 'API Key 格式无效。'));
    const cleaned = value.trim();
    // Verify the replacement before changing any stored key or active session.
    if (cleaned)
      await validateProviderKey(provider, cleaned, { language: store.data.settings.interfaceLanguage });
    if (!credentials.sessionOnly) {
      const sealed = cleaned ? await credentials.forProvider(provider).encrypt(cleaned) : null;
      await store.saveEncryptedKey(sealed, provider);
    }
    if (provider === 'api') replaceKey(cleaned);
    else {
      if (cleaned) providerKeys.set(provider, cleaned);
      else providerKeys.delete(provider);
      publish({ type: 'data' });
    }
    return { hasKey: !!cleaned };
  }
  handle('saveKey', credentialChange((value) => saveProviderKey('api', value)));
  handle('saveProviderKey', credentialChange((provider, value) => {
    if (typeof provider !== 'string' || !Object.hasOwn(textProviders, provider))
      throw Error(tr('Unknown provider.', '未知服务商。'));
    return saveProviderKey(provider, value);
  }));
  handle('signIn', async () => {
    await chat.signIn();
    // Model discovery is deferred until this account is actually selected.
    publish({ type: 'data' });
    return state();
  });
  handle('loadChatSession', async () => {
    await chat.getSession();
    return loginState;
  });
  handle('cancelSignIn', () => chat.cancelSignIn());
  handle('disconnect', () => { cancelWriting(); return chat.disconnect(); });
  handle('models', () => availableModels());
  handle('checkAudioModels', () => checkAudioModels(true));
  handle('retryFn', async () => {
    if (!store.data.settings.fnKey) throw Error(tr('Enable Fn shortcuts first.', '请先保存 Fn 快捷键方案。'));
    await native.request('permission');
    await configureFn(true);
    if (reading.status === 'unavailable') await reading.configure();
    publish({ type: 'data' });
    return state();
  });
  handle('record', (mode) => begin(mode));
  handle('stop', stop);
  handle('cancel', () => {
    fnGestures.reset();
    cancel({ recoverable: true });
  });
  handle(
    'dismiss',
    () => {
      if (job || beginning) return;
      clearTimeout(capsuleHideTimer);
      clearCancelledRecording();
      recorder.hide();
      update({ ...idle });
    },
    'recorder',
  );
  handle('undoCancel', undoCancel);
  handle('cancelledAudio', cancelledAudio, 'recorder');
  handle('capsuleLayout', (layout) => setRecorderRegions?.(layout), 'recorder');
  handle('audio', processAudio, 'recorder');
  handle(
    'recordError',
    async (id, error) => {
      if (job?.id === id) await failRecording(String(error).slice(0, 500));
    },
    'recorder',
  );
  ipcMain.on('app:pcm', (event, id, bytes) => {
    trusted(event, 'recorder');
    if (job?.id !== id || job.processing || !(bytes instanceof Uint8Array) || bytes.byteLength > 96000)
      return;
    if (smoke) job.pcmBytes = (job.pcmBytes || 0) + bytes.byteLength;
    if (status.phase === 'starting' && job.settings.liveAudio) {
      // At most three seconds of 24 kHz PCM while waiting for key-up or the selection check.
      // If startup takes longer, use the complete local WAV instead of dropping the first syllables.
      job.earlyBytes += bytes.byteLength;
      if (job.earlyBytes <= 144000) job.earlyPCM.push(bytes);
      return;
    }
    if (['recording', 'stopping'].includes(status.phase)) job.live?.append(bytes);
  });
  ipcMain.on('app:started', (event, id) => {
    trusted(event, 'recorder');
    if (job?.id !== id || status.phase !== 'starting' || job.micReady) return;
    job.micReady = true;
    job.started = Date.now();
    void activateRecording(job);
  });
  handle('forgetFrequent', async (id) => {
    await store.forgetFrequent(id);
    publish({ type: 'data' });
  });
  handle('dictionaryAdd', async (input) => {
    const entries = normalizeEntries(input);
    const known = new Set(store.data.dictionary.map((e) => e.term));
    if (entries.length === 1 && known.has(entries[0].term))
      throw Error(tr('This word is already in your dictionary.', '此词条已存在，可以在列表中编辑。'));
    const next = [...store.data.dictionary];
    for (const e of entries)
      if (!known.has(e.term)) {
        next.push(e);
        known.add(e.term);
      }
    await store.saveDictionary(next);
    publish({ type: 'data' });
  });
  handle('dictionaryUpdate', async (id, input) => {
    const existing = store.data.dictionary.find((e) => e.id === id);
    if (!existing) throw Error(tr('This word no longer exists.', '词条不存在。'));
    const [entry] = normalizeEntries([input]);
    if (store.data.dictionary.some((e) => e.id !== id && e.term === entry.term))
      throw Error(tr('This word is already in your dictionary.', '此词条已经存在。'));
    const next = store.data.dictionary.map((word) =>
      word.id === id ? { ...word, term: entry.term, aliases: entry.aliases } : word,
    );
    await store.saveDictionary(next, existing.term !== entry.term ? existing.term : undefined);
    publish({ type: 'data' });
  });
  handle('dictionaryDelete', async (id) => {
    await store.removeIds('dictionary', id);
    publish({ type: 'data' });
  });
  handle('dictionaryImport', async () => {
    const result = await dialog.showOpenDialog(hub, {
      properties: ['openFile'],
      filters: [{ name: tr('Dictionary files', '字典文件'), extensions: ['json', 'csv', 'txt', 'tsv'] }],
    });
    if (result.canceled) return;
    const file = result.filePaths[0];
    if ((await fs.stat(file)).size > 5 * 1024 * 1024)
      throw Error(tr('Choose a file under 5 MB.', '导入文件不能超过 5 MB。'));
    const entries = parseDictionary(await fs.readFile(file, 'utf8'), path.extname(file));
    const known = new Set(store.data.dictionary.map((e) => e.term));
    let added = 0;
    const next = [...store.data.dictionary];
    for (const e of entries)
      if (!known.has(e.term)) {
        next.push(e);
        known.add(e.term);
        added++;
      }
    await store.saveDictionary(next);
    publish({ type: 'data' });
    return { added, skipped: entries.length - added };
  });
  handle('dictionaryExport', async () => {
    const result = await dialog.showSaveDialog(hub, { defaultPath: 'Whisper-dictionary.json' });
    if (!result.canceled)
      await fs.writeFile(
        result.filePath,
        JSON.stringify(dictionaryExportData(store.data.dictionary), null, 2),
        { mode: 0o600 },
      );
    return !result.canceled;
  });
  handle('historyDelete', async (id) => {
    await store.deleteHistory(id);
    if (store.data.settings.dictationContext)
      void native.request('prepareDictations', { candidates: [] }).catch(() => {});
    publish({ type: 'data' });
  });
  handle('historyExport', async () => {
    const result = await dialog.showSaveDialog(hub, { defaultPath: 'Whisper-history.json' });
    if (!result.canceled)
      await fs.writeFile(result.filePath, JSON.stringify(store.data.history.map(publicHistory), null, 2), { mode: 0o600 });
  });
  handle('historyPlayback', async (id) => {
    const h = store.data.history.find((h) => h.id === id && h.hasAudio);
    if (!h) throw Error(tr('Recording not found.', '录音不存在。'));
    return fs.readFile(store.audioPath(id));
  });
  handle('historyAudio', async (id) => {
    const h = store.data.history.find((h) => h.id === id && h.hasAudio);
    if (!h) throw Error(tr('Recording not found.', '录音不存在。'));
    const result = await dialog.showSaveDialog(hub, { defaultPath: `${id}.wav` });
    if (!result.canceled) await fs.copyFile(store.audioPath(id), result.filePath);
  });
  handle('historyRetry', async (id) => {
    if (changingCredential)
      throw Error(tr('Wait for the API key to finish saving.', '请稍候，正在保存密钥。'));
    if (job || beginning) throw Error(tr('Finish the current task first.', '请等待当前任务结束。'));
    clearCancelledRecording();
    clearTimeout(capsuleHideTimer);
    const h = store.data.history.find((h) => h.id === id && h.hasAudio);
    if (!h) throw Error(tr('This recording is unavailable.', '没有保留此条录音。'));
    if (!key) throw Error(tr('Connect OpenAI first.', '请先保存 API Key。'));
    checkTextKey(h.mode, store.data.settings);
    const newId = randomUUID();
    job = {
      id: newId,
      mode: h.mode,
      retryOf: h.retryOf || h.id,
      writing: store.writing.resolve(h.bundleId),
      context: {
        pid: 0,
        bundleId: h.bundleId,
        appName: h.appName,
        webApp: store.data.settings.adaptToApp ? h.webApp : undefined,
        selection: h.selectedText,
      },
      settings: { ...store.data.settings, autoPaste: false },
      controller: new AbortController(),
      started: Date.now() - h.duration * 1000,
    };
    const current = job;
    update({ ...idle, phase: 'transcribing', mode: h.mode });
    if (!smoke) showCapsule();
    try {
      const audio = await fs.readFile(store.audioPath(id));
      if (job === current) await processAudio(newId, audio);
    } catch (e) {
      if (job === current) await failRecording(safeError(e));
      throw e;
    }
  });
  handle('copy', async (text) => {
    if (typeof text !== 'string' || text.length > 500000) throw Error(tr('Text is too long.', '文本过长。'));
    await localCopy(text);
    if (capsuleSurface(status) === 'copy' && text === status.text) hideCapsuleAfter(650);
  });
  handle('pasteLast', pasteLast);
  handle('learn', async (id, corrected) => {
    const item = store.data.history.find((entry) => entry.id === id);
    const previous = item?.text || item?.transcript;
    const added = await store.correct(id, corrected);
    const spelling =
      item.mode === 'dictate' && store.data.settings.learnCorrections && correctedTerm(previous, item.text);
    const learned =
      spelling &&
      store.vocabulary().frequent.some((w) => w.term === spelling && w.source === 'correction') &&
      store
        .vocabulary()
        .forTarget(item)
        .some((w) => w.term === spelling);
    publish({ type: 'data' });
    return { added, learned: learned ? spelling : '' };
  });
  handle('permission', async (type) => {
    if (type === 'microphone') {
      if (systemPreferences.getMediaAccessStatus('microphone') === 'denied') {
        await shell.openExternal(
          'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
        );
        return false;
      }
      return systemPreferences.askForMediaAccess('microphone');
    }
    if (type === 'accessibility') return native.request('permission');
  });
  handle('keyboardSettings', () =>
    shell.openExternal('x-apple.systempreferences:com.apple.Keyboard-Settings.extension'),
  );
  handle('folder', () => shell.openPath(store.dir));
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => show());
  void app.whenReady().then(async () => {
    if (smoke) console.log('smoke: ready');
    try {
      store = new Store(app.getPath('userData'));
      await store.load();
      if (store.data.settings.screenContext === true || store.data.settings.dictationContext ||
          reviewEnabled(store.data.settings, 'dictate'))
        warmPhonetics();
      if (smoke) {
        store.data.dictionary = normalizeEntries([{ term: 'Whisper', aliases: ['whisper app'] }]);
        Object.assign(store.data.settings, {
          shortcut: 'Control+Alt+Shift+F9',
          translateShortcut: 'Control+Alt+Shift+F10',
          askShortcut: 'Control+Alt+Shift+F11',
          pasteShortcut: 'Control+Alt+Shift+F12',
        });
        await store.save();
      }
      if (smoke) console.log('smoke: store');
      credentials = await createProviderCredentials(nativePath, { smoke });
      if (!smoke) {
        key = await loadKey('api');
        for (const id of Object.keys(textProviders)) {
          const value = await loadKey(id);
          if (value) providerKeys.set(id, value);
        }
      }
      native = new Native(nativePath, handleNativeEvent);
      if (!smoke) void native.request('watchWritingTarget').catch(() => {});
      if (smoke) {
        app.dock.hide();
        const delegate = native.request.bind(native);
        native.request = (command, payload) =>
          command === 'context'
            ? Promise.resolve({ pid: 0, bundleId: 'local.smoke', trusted: false, selection: '' })
            : delegate(command, payload);
      }
      reading = new ReadingSession(store, native, () => {
        if (quitting) return;
        if (tray) refreshMenus();
        if (hub?.isVisible()) publish({ type: 'data' });
      });
      if (!smoke) {
        await reading.configure().catch(() => {});
      }
      // A separate location keeps older authorizations intact. Never try
      // another account or change billing when a connection cannot be opened.
      const storageDir = credentials.sessionOnly
        ? await fs.mkdtemp(path.join(app.getPath('temp'), 'whisper-session-'))
        : path.join(store.dir, 'subscription-v1');
      if (credentials.sessionOnly) app.once('quit', () => {
        try { rmSync(storageDir, { recursive: true, force: true }); } catch {}
      });
      chat = createChatGPT({
        appName: 'Whisper',
        appId: smoke ? 'whisper-smoke' : 'whisperdesk',
        redirectPort: 0,
        sendHostId: false,
        storageDir,
        credentialEncryption: credentials.forProvider('chatgpt'),
        openBrowser: async (url) => {
          if (smoke || new URL(url).origin !== 'https://auth.openai.com')
            throw Error('Unexpected authorization origin');
          await shell.openExternal(url);
        },
      });
      chat.subscribe(publishLogin);
      // API transcription does not depend on an optional ChatGPT session.
      // The SDK reads its local session without starting authorization. A saved
      // subscription can remain connected while an API provider is selected.
      if (!smoke && !credentials.sessionOnly)
        void fs.access(path.join(storageDir, 'chatgpt-auth.json')).then(() => chat.getSession()).catch(() => {});
      session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) =>
        callback(
          windows.has(BrowserWindow.fromWebContents(contents)) &&
            permission === 'media' &&
            details.mediaTypes?.every((t) => t === 'audio'),
        ),
      );
      session.defaultSession.setPermissionCheckHandler(
        (contents, permission) =>
          windows.has(BrowserWindow.fromWebContents(contents)) && permission === 'media',
      );
      if (smoke) console.log('smoke: services');
      wire();
      refreshMenus();
      app.setAboutPanelOptions({ applicationName: 'Whisper' });
      hub = await createWindow('index.html', {
        titleBarStyle: 'hiddenInset',
        trafficLightPosition: { x: 26, y: 24 },
        minWidth: 780,
        minHeight: 540,
      });
      if (smoke) console.log('smoke: hub');
      for (const event of ['blur', 'hide']) hub.on(event, endShortcutCapture);
      hub.on('hide', () => cancelWriting());
      hub.webContents.on('did-start-loading', () => { cancelWriting(); settingsDraft = false; });
      hub.webContents.on('render-process-gone', () => {
        cancelWriting();
        settingsDraft = false;
        endShortcutCapture();
        reading.endDiscovery();
      });
      hub.webContents.on('did-start-loading', endShortcutCapture);
      hub.on('close', (event) => {
        if (!quitting) {
          event.preventDefault();
          cancelWriting();
          hub.hide();
        }
      });
      const [recorderWidth, recorderHeight] = capsuleSize(idle);
      recorder = await createWindow('recorder.html', {
        width: recorderWidth,
        height: recorderHeight,
        minWidth: recorderWidth,
        minHeight: recorderHeight,
        backgroundColor: '#00000000',
        frame: false,
        transparent: true,
        resizable: false,
        focusable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        hasShadow: false,
      });
      if (smoke) console.log('smoke: recorder');
      setRecorderRegions = recorderRegions(recorder, screen);
      recorder.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      nativeTheme.themeSource = store.data.settings.theme;
      if (store.data.settings.hideDock) app.dock.hide();
      const svg =
        '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22"><rect x="8" y="2" width="6" height="12" rx="3" fill="black"/><path d="M5 9v2a6 6 0 0 0 12 0V9M11 17v4M7 21h8" fill="none" stroke="black" stroke-width="1.7"/></svg>';
      const icon = nativeImage.createFromDataURL(
        'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64'),
      );
      icon.setTemplateImage(true);
      if (!smoke) {
        tray = new Tray(icon);
        tray.setToolTip('Whisper');
        refreshMenus();
        tray.on('click', show);
      }
      registerShortcuts();
      if (store.data.settings.fnKey) await configureFn(true).catch(() => {});
      publish({ type: 'data' });
      app.on('activate', show);
      if (smoke) {
        setTimeout(() => {
          console.error('Smoke verification timeout');
          app.exit(1);
        }, 65000).unref();
        console.log('smoke: inspect');
        showCapsule();
        if (status.phase !== 'idle' || !recorder.isVisible()) throw Error('Missing compact startup capsule');
        update({}); // A status refresh must not keep the startup window alive.
        await new Promise((resolve) => setTimeout(resolve, 2200));
        if (recorder.isVisible()) throw Error('Idle microphone capsule stayed on screen after startup');
        if (reading.status !== 'off' || store.data.settings.visibleWordApps.length)
          throw Error('Visible learning not opt-in');
        const forgedSources = await hub.webContents.executeJavaScript(
          `window.desk.settings({learnVisibleWords:true,visibleWordApps:[{bundleId:'org.example.Forged',name:'Forged'}]}).then(()=>true,()=>false)`,
        );
        if (forgedSources || reading.status !== 'off') throw Error('Accepted an unselected app');
        const discoveryOK = await hub.webContents.executeJavaScript(`(async () => {
          const apps = await window.desk.installedReadingApps();
          if (!apps.length || apps.some(a => Object.keys(a).sort().join(',') !== 'bundleId,name')) return false;
          const [app] = await window.desk.chooseReadingApp([apps[0].bundleId]);
          if ((await window.desk.state()).settings.visibleWordApps.length) return false;
          const saved = await window.desk.settings({ visibleWordApps: [{ ...app, enabled: false }] });
          await window.desk.endReadingDiscovery();
          await window.desk.settings({ visibleWordApps: [] });
          return saved.settings.visibleWordApps[0].enabled === false;
        })()`);
        if (!discoveryOK || reading.status !== 'off' || reading.installed.size || reading.access().readers.length)
          throw Error('App discovery or permission cleanup failed');
        const rare = normalizeEntries([
          ...Array.from({ length: 84 }, (_, i) => 'Sample' + i),
          '周志华',
          'ByteWeave',
        ]);
        const local = store.data.dictionary;
        store.data.dictionary = rare;
        store.wordIndex = null;
        const phonetic = store
          .vocabulary()
          .interpret('请周智华看 bite weave', { bundleId: 'org.example.Reader' });
        if (phonetic.soundAlikes.length !== 2) throw Error('Offline dictionary lookup failed');
        store.data.dictionary = local;
        store.wordIndex = null;
        let notifications = 0;
        const unsubscribe = chat.subscribe(() => {
          notifications++;
        });
        await chat.getSession();
        const afterQuery = notifications;
        const initial = await state();
        await new Promise((r) => setTimeout(r, 120));
        unsubscribe();
        if (
          afterQuery < 2 ||
          notifications !== afterQuery ||
          !(await hub.webContents.executeJavaScript(
            `!!document.querySelector('[data-page="home"]') && !!document.querySelector('#historySearch')`,
          ))
        )
          throw Error('Login event loop or missing initial screen');

        const result = {
          startupAndPrivacy: 'idle hidden, unselected apps refused, bilingual lookup ready',
          appDiscovery: 'native scan, explicit choice, disabled permission, cleanup verified',
          loginSnapshot: 'Real SDK notifications without a recursive state read',
          dictionaryCount: initial.dictionary.length,
          shortcuts: initial.shortcutErrors,
          session: initial.session,
          renderer: await hub.webContents.executeJavaScript(
            '({title:document.title,ready:!!window.desk,body:document.body.innerText.slice(0,100)})',
          ),
        };
        result.onboarding = await hub.webContents.executeJavaScript(`(async () => {
          for (let i=0; i<60 && !document.getElementById('setupDialog').open; i++) await new Promise(r=>setTimeout(r,50));
          const shown = document.getElementById('setupDialog').open;
          let prematureCompletionBlocked = false;
          try { await window.desk.onboarding('complete'); } catch { prematureCompletionBlocked = true; }
          document.getElementById('setupLater').click();
          for (let i=0; i<30 && document.getElementById('setupDialog').open; i++) await new Promise(r=>setTimeout(r,50));
          return {shown, prematureCompletionBlocked, deferred:!document.getElementById('setupDialog').open};
        })()`);
        if (!Object.values(result.onboarding).every(Boolean) || store.data.onboarding !== 'deferred')
          throw Error(
            'Onboarding smoke failed: ' + JSON.stringify(result.onboarding) + ' / ' + store.data.onboarding,
          );
        await hub.webContents.executeJavaScript('window.desk.captureShortcut(true)');
        if (!shortcutCapturing || globalShortcut.isRegistered(store.data.settings.shortcut))
          throw Error('Capture did not suspend shortcuts');
        await hub.webContents.executeJavaScript('window.desk.captureShortcut(false)');
        if (shortcutCapturing || !globalShortcut.isRegistered(store.data.settings.shortcut))
          throw Error('Capture did not restore shortcuts');
        result.shortcutCapture = 'global shortcuts suspended and restored';
        result.pasteGuard = await native.request('paste', { pid: 0, text: 'must not paste' });
        const ensure = (ok, message) => {
          if (!ok) throw Error(message);
        };
        let missingKeyBlocked = false;
        try {
          await begin('dictate');
        } catch {
          missingKeyBlocked = true;
        }
        ensure(missingKeyBlocked && status.phase === 'error' && !job, 'Missing-key error stayed hidden');
        result.missingKeyFeedback = true;
        const previousSettings = structuredClone(store.data.settings);
        const originalSave = store.save;
        store.save = async () => {
          throw Error('Simulated disk failure');
        };
        const failedSave = await hub.webContents.executeJavaScript(
          `window.desk.settings({theme:'dark'}).then(()=>false,()=>true)`,
        );
        store.save = originalSave;
        ensure(
          failedSave && JSON.stringify(store.data.settings) === JSON.stringify(previousSettings),
          'Failed save changed active settings',
        );
        result.settingsRollback = true;
        // Exercise the real settings transaction and global registration; only the OS permission reply is mocked.
        const originalNativeRequest = native.request.bind(native);
        let rejectFn = false,
          simulatedFn = false;
        native.request = async (command, payload) => {
          if (command !== 'fn') return originalNativeRequest(command, payload);
          simulatedFn = payload.enabled && !rejectFn;
          return { enabled: !payload.enabled || simulatedFn };
        };
        await hub.webContents.executeJavaScript('window.desk.settings({fnKey:true})');
        ensure(
          fnActive &&
            simulatedFn &&
            !globalShortcut.isRegistered(previousSettings.shortcut) &&
            globalShortcut.isRegistered(previousSettings.pasteShortcut),
          'Fn scheme left custom dictation registered',
        );
        // Close only the isolated smoke helper. Its replacement must re-arm
        // the configured Fn scheme without restarting the Electron app.
        const firstHelper = native.process;
        simulatedFn = false;
        firstHelper.stdin.end();
        const restartDeadline = Date.now() + 5000;
        while ((!simulatedFn || !fnActive) && Date.now() < restartDeadline)
          await new Promise((r) => setTimeout(r, 20));
        ensure(
          native.process !== firstHelper && !native.dead && simulatedFn && fnActive &&
            (await originalNativeRequest('accessibilityStatus')).trusted !== undefined,
          'Fn did not recover after the native helper exited',
        );
        result.fnRecovery = true;
        store.save = async () => {
          throw Error('Simulated disk failure');
        };
        const fnRollback = await hub.webContents.executeJavaScript(
          'window.desk.settings({fnKey:false}).then(()=>false,()=>true)',
        );
        store.save = originalSave;
        ensure(
          fnRollback &&
            store.data.settings.fnKey &&
            fnActive &&
            simulatedFn &&
            !globalShortcut.isRegistered(previousSettings.shortcut),
          'Fn rollback lost active scheme',
        );
        // An upgrade can revoke OS permission without changing the selected Fn scheme.
        // This must not prevent updating unrelated preferences while access is pending.
        rejectFn = true;
        simulatedFn = fnActive = false;
        const originalAdapt = store.data.settings.adaptToApp;
        await hub.webContents.executeJavaScript(`window.desk.settings({adaptToApp:${!originalAdapt}})`);
        ensure(!fnActive && store.data.settings.adaptToApp !== originalAdapt, 'Fn blocked unrelated changes');
        await hub.webContents.executeJavaScript(`window.desk.settings({adaptToApp:${originalAdapt}})`);
        await hub.webContents.executeJavaScript('window.desk.settings({fnKey:false})');
        rejectFn = true;
        const fnDenied = await hub.webContents.executeJavaScript(
          'window.desk.settings({fnKey:true}).then(()=>false,()=>true)',
        );
        ensure(
          fnDenied &&
            !store.data.settings.fnKey &&
            !fnActive &&
            globalShortcut.isRegistered(previousSettings.shortcut),
          'Denied Fn displaced working custom shortcut',
        );
        native.request = originalNativeRequest;
        result.fnScheme =
          'exclusive global shortcuts; Fn enable failure and storage failure preserve prior scheme (native permission mocked)';

        const originalDialog = dialog.showMessageBox;
        const originalQuit = app.quit;
        let dialogCalls = 0,
          blockedQuits = 0,
          resolveQuit;
        settingsDraft = true;
        dialog.showMessageBox = () => {
          dialogCalls++;
          return new Promise((r) => (resolveQuit = r));
        };
        app.emit('before-quit', {
          preventDefault() {
            blockedQuits++;
          },
        });
        app.emit('before-quit', {
          preventDefault() {
            blockedQuits++;
          },
        });
        ensure(dialogCalls === 1 && blockedQuits === 2, 'Unsaved quit prompt duplicated');
        resolveQuit({ response: 0 });
        await new Promise((r) => setTimeout(r, 20));
        ensure(!allowQuit && !quitPrompt && !quitting, 'Cancel quit lost draft');
        let confirmedQuit = false;
        app.quit = () => {
          confirmedQuit = true;
        };
        dialog.showMessageBox = async () => ({ response: 1 });
        app.emit('before-quit', { preventDefault() {} });
        await new Promise((r) => setTimeout(r, 20));
        ensure(confirmedQuit && allowQuit, 'Confirmed quit did not proceed');
        app.quit = originalQuit;
        dialog.showMessageBox = originalDialog;
        settingsDraft = false;
        allowQuit = false;
        result.unsavedQuit = 'cancel, repeated request and discard verified';
        key = 'synthetic-test-key';
        store.data.settings.cleanup = false;
        store.data.settings.autoPaste = false;
        const originalRequest = native.request.bind(native);
        let resolveContext;
        native.request = (command, payload) =>
          command === 'context'
            ? new Promise((r) => (resolveContext = r))
            : originalRequest(command, payload);
        const pendingStart = begin('dictate');
        cancel();
        resolveContext({ pid: 0, bundleId: '', selection: '' });
        await pendingStart;
        native.request = originalRequest;
        ensure(!job, 'Cancelled context capture started recording');
        let resolveMute;
        store.data.settings.muteAudio = true;
        native.request = (command, payload) =>
          command === 'mute' ? new Promise((r) => (resolveMute = r)) : originalRequest(command, payload);
        const pendingMute = begin('dictate');
        while (!resolveMute) await new Promise((r) => setTimeout(r, 10));
        cancel();
        resolveMute({});
        await pendingMute;
        native.request = originalRequest;
        store.data.settings.muteAudio = false;
        ensure(!job && status.phase === 'idle', 'Cancelled audio mute started recording');
        result.startupCancellation = true;
        const preGesture = structuredClone(store.data.settings),
          savedFnActive = fnActive;
        Object.assign(store.data.settings, {
          fnKey: true,
          screenContext: true,
          visibleWordApps: [{ bundleId: 'local.test', name: 'Test' }],
          removedShortcuts: [],
          liveAudio: true,
          textProvider: 'api',
          muteAudio: true,
          sound: true,
        });
        fnActive = true;
        let mutes = 0;
        await recorder.webContents.executeJavaScript(`(()=>{
          const proto = AudioContext.prototype;
          window.smokeTones = 0;
          window.originalOscillator = proto.createOscillator;
          proto.createOscillator = function(...args) {
            window.smokeTones++;
            const oscillator = window.originalOscillator.apply(this, args);
            oscillator.start = oscillator.stop = () => {};
            return oscillator;
          };
        })()`);
        let reads = 0,
          contextReads = 0,
          termReads = 0,
          releaseTerms;
        native.request = async (command, payload) => {
          if (command === 'mute') {
            mutes++;
            return { muted: true };
          }
          if (command === 'contextTerms') {
            termReads++;
            if (termReads === 1) return new Promise((resolve) => (releaseTerms = resolve));
            return { terms: ['LocalAudio', 'NeverPersistThisCandidate'] };
          }
          if (command === 'context') {
            if (payload?.includeSelection) contextReads++;
            return {
              pid: 999999,
              targetToken: 'controlled',
              trusted: true,
              bundleId: 'local.test',
              reader: 'local.test',
              selection: '',
              hasSelection: true,
            };
          }
          if (command === 'selectionForTarget') {
            reads++;
            return { matched: payload.targetToken === 'controlled', selection: 'Test passage.' };
          }
          return originalRequest(command, payload);
        };
        const gesture = (edge, mode = 'dictate', at = 0) =>
          handleNativeEvent({ event: 'shortcut', edge, mode, at });
        const waitUntil = async (check, reason) => {
          const until = Date.now() + 5000;
          while (!check() && Date.now() < until) await new Promise((r) => setTimeout(r, 10));
          ensure(check(), reason);
        };
        // Verify real renderer IPC, storage and microphone share one vocabulary snapshot.
        const retained = structuredClone(store.data);
        ensure(!store.data.settings.autoAddWords, 'Ambient learning must be opt-in');
        for (const id of ['demo-a', 'demo-b', 'demo-c']) {
          await store.addHistory({
            id,
            mode: 'dictate',
            createdAt: new Date().toISOString(),
            bundleId: 'local.test',
            appName: 'Demo',
            text: 'Review ByteWeave and sidewave today.',
            transcript: 'Review ByteWeave and sidewave today.',
          });
        }
        const correction = await hub.webContents.executeJavaScript(
          `window.desk.learn('demo-c','Review ByteWeave and OpenAI today.')`,
        );
        const activeWords = (await state()).frequentWords;
        ensure(
          correction.learned === 'OpenAI' && activeWords.find((w) => w.term === 'ByteWeave')?.count === 3,
          'Correction or frequent count not visible in state',
        );
        const beforeGestures = store.data.history.length;
        gesture('begin');
        gesture('select', 'translate', 45);
        gesture('release', 'translate', 108);
        await waitUntil(
          () => status.phase === 'recording',
          'Quick Fn + Shift was lost while the mic started',
        );
        ensure(
          !job.sentOptions.dictionary &&
            Object.keys(job.sentOptions.settings).sort().join(',') ===
              'audioModel,language,mixedLanguage,streamModel' &&
            store
              .vocabulary()
              .forTarget(job.context)
              .some((w) => w.term === 'ByteWeave') &&
            store.personalize('Use sidewave.', job.context) === 'Use OpenAI.',
          'Local vocabulary isolation or application failed',
        );
        ensure(
          job.mode === 'translate' && recorder.getBounds().width === 384,
          'Translation lost the transparent recorder bounds',
        );
        handleNativeEvent({ event: 'cancel', jobId: job.id });
        clearCancelledRecording();
        // Key-up is independent of microphone warmup. Force a slow device and
        // feed a known frame over the real IPC path before the recorder signals ready.
        await recorder.webContents.executeJavaScript(`(()=>{
          const media=navigator.mediaDevices, original=media.getUserMedia;
          media.getUserMedia=async function(...args){
            media.getUserMedia=original;
            await new Promise(resolve=>setTimeout(resolve,750));
            return original.apply(media,args);
          };
        })()`);
        gesture('begin', 'dictate', 1200);
        await waitUntil(() => !!job, 'No local capture');
        const buffered = job;
        const marker = [89, 23, 40, 97];
        let received = 0;
        buffered.mockLive = {
          append(bytes) {
            if (bytes.length === marker.length && marker.every((n, i) => bytes[i] === n)) received++;
          },
          cancel() {},
        };
        await recorder.webContents.executeJavaScript(
          `window.desk.pcm(${JSON.stringify(buffered.id)}, new Uint8Array(${JSON.stringify(marker)}))`,
        );
        await waitUntil(() => job?.earlyBytes >= marker.length, 'No pre-roll');
        gesture('select', 'ask', 1410);
        ensure(
          job === buffered &&
            !reads &&
            !contextReads &&
            !job.committing &&
            !received &&
            !job.micReady &&
            status.pendingGesture &&
            mutes === 1 &&
            job.mode === 'ask' &&
            status.phase === 'starting',
          'Unconfirmed Fn uploaded audio or read selection',
        );
        gesture('release', 'ask', 1470);
        await waitUntil(() => status.phase === 'recording', 'Fn + Space did not commit');
        ensure(
          job === buffered &&
            reads === 1 &&
            received === 1 &&
            job.context.selection === 'Test passage.' &&
            !job.earlyPCM.length,
          'Fn + Space lost initial recording or selection',
        );
        gesture('begin', 'dictate', 2050);
        ensure(status.phase === 'stopping', 'Fn did not finish Ask on key-down');
        cancel();
        gesture('release', 'dictate', 2100);
        gesture('begin', 'dictate', 3000);
        gesture('select', 'ask', 3120);
        await waitUntil(() => status.phase === 'shortcutGuide', 'Hold guide missing');
        ensure(
          !job &&
            !beginning &&
            reads === 1 &&
            mutes === 2 &&
            recorder.getBounds().width === 384 &&
            (await recorder.webContents.executeJavaScript('window.smokeTones')) === 2,
          'Hold exposed Ask data',
        );
        gesture('release', 'ask', 3710);
        ensure(status.phase === 'idle' && !recorder.isVisible(), 'Hold guide did not close');
        gesture('begin', 'dictate', 4000);
        gesture('discard', 'dictate', 4030);
        await new Promise((r) => setTimeout(r, 120));
        ensure(
          !job && !beginning && !contextReads && store.data.history.length === beforeGestures,
          'Rejected gesture saved data',
        );
        fnGestures.reset();
        await recorder.webContents.executeJavaScript(
          'AudioContext.prototype.createOscillator = window.originalOscillator; delete window.originalOscillator; delete window.smokeTones;',
        );
        ensure(!termReads, 'Unconfirmed, ask or translation gesture read screen text');
        for (const ready of [false, true]) {
          await begin('dictate');
          await waitUntil(() => status.phase === 'recording', 'Waiting for terms blocked microphone');
          const turn = job;
          await new Promise((resolve) => setTimeout(resolve, 200));
          stop();
          await waitUntil(() => !job, 'Waiting for terms blocked insertion');
          if (!ready) releaseTerms({ terms: ['LocalAudio'] });
          const entry = store.data.history[0];
          ensure(
            !turn.screen &&
              termReads === (ready ? 2 : 1) &&
              entry.transcript === 'Local audio pipeline test.' &&
              entry.text === (ready ? 'LocalAudio pipeline test.' : entry.transcript) &&
              entry.contextOutcome === (ready ? 'applied' : 'late') &&
              !JSON.stringify([turn.sentOptions, store.data]).includes('NeverPersistThisCandidate'),
            'Screen matching crossed a recording or persistence boundary',
          );
        }
        result.screenContext = 'dictation only, late response skipped, original transcript preserved';
        const forgotten = activeWords.find((w) => w.term === 'ByteWeave').id;
        await hub.webContents.executeJavaScript(`window.desk.forgetFrequent(${JSON.stringify(forgotten)})`);
        ensure(
          !(await state()).frequentWords.some((w) => w.term === 'ByteWeave') &&
            !store
              .vocabulary()
              .forTarget({ bundleId: 'local.test' })
              .some((w) => w.term === 'ByteWeave'),
          'Forgotten spelling returned in recognition hints',
        );
        result.frequentWords = 'history to live hints, correction priority, forget, ambient off';
        store.data = retained;
        store.data.settings = preGesture;
        await store.save();
        native.request = originalRequest;
        fnActive = savedFnActive;
        result.fnGestures =
          'tap before 750ms mic, pre-roll delivered once, mode switch, gated selection, Fn to finish, hold, discard';

        // Go through the actual preload and main process using only the isolated
        // smoke profile. The recorder must never be able to open the prompt book.
        const testWriting = {
          type: 'manual',
          language: 'en',
          prompt: 'Use clear statements.\n\nSeparate the request from the update.',
        };
        const saveTestStyle = (id, profile) => hub.webContents.executeJavaScript(
          `window.desk.saveWriting(${JSON.stringify(id)}, ${JSON.stringify(profile)})`,
        );
        const editorSaved = await hub.webContents.executeJavaScript(`(async () => {
          const el = (selector) => document.querySelector(selector);
          const waitFor = async (selector) => {
            for (let i=0; i<100 && !el(selector); i++) await new Promise(resolve=>setTimeout(resolve,25));
            if (!el(selector)) throw Error('Missing writing control ' + selector);
            return el(selector);
          };
          const click = async (selector) => (await waitFor(selector)).click();
          await click('[data-page=settings]');
          await click('[data-pref=personalization]');
          await click('#editAppStyles');
          await waitFor('[data-wto="local.smoke"][aria-current=page]');
          if (el('#w-prompt') || document.querySelectorAll('.w-choice').length !== 3) return false;
          await click('#w-advanced');
          const prompt = await waitFor('#w-prompt');
          prompt.value = ${JSON.stringify(testWriting.prompt)};
          prompt.dispatchEvent(new Event('input', {bubbles:true}));
          await click('#w-keep:enabled');
          await click('#w-save:enabled');
          await waitFor('#w-reset');
          await click('#w-exit');
          await click('#closeSettings');
          return !el('#writing').open;
        })()`);
        ensure(editorSaved, 'Could not apply writing preferences through the main editor');
        ensure(await recorder.webContents.executeJavaScript(
          'window.desk.writingProfiles().then(() => false, () => true)',
        ), 'The recording window could read writing preferences');
        ensure(!JSON.stringify(await state()).includes('Separate the request'), 'Prompt exposed in public state');
        const reopened = new Store(store.dir);
        await reopened.writing.load({});
        ensure(
          reopened.writing.resolve('local.smoke')?.prompt === testWriting.prompt &&
            !reopened.writing.resolve('local.other'),
          'Writing preferences failed to round-trip independently',
        );
        await begin('dictate');
        ensure(job?.writing?.prompt === testWriting.prompt, 'Recording did not snapshot the target style');
        await saveTestStyle('local.smoke', null);
        const deadline = Date.now() + 12000;
        while (status.phase === 'starting' && Date.now() < deadline)
          await new Promise((r) => setTimeout(r, 50));
        if (status.phase !== 'recording')
          throw Error('Fake microphone did not start: ' + JSON.stringify(status));
        const capsuleBounds = recorder.getBounds();
        if (capsuleBounds.width !== 384 || capsuleBounds.height !== 169 || recorder.isFocusable())
          throw Error('Transparent recorder window regression');
        result.capsule = {
          bounds: { width: capsuleBounds.width, height: capsuleBounds.height },
          focusable: recorder.isFocusable(),
          transparent: true,
        };
        await recorder.webContents.executeJavaScript(`
          document.querySelector('#stop').dispatchEvent(new MouseEvent('mouseenter'));
          new Promise(resolve => setTimeout(resolve, 530));
        `);
        const hintBounds = recorder.getBounds();
        ensure(
          hintBounds.y + hintBounds.height === capsuleBounds.y + capsuleBounds.height &&
            hintBounds.x + hintBounds.width / 2 === capsuleBounds.x + capsuleBounds.width / 2,
          'Hover hint moved the capsule',
        );
        await recorder.webContents.executeJavaScript(
          "document.querySelector('#stop').dispatchEvent(new MouseEvent('mouseleave'))"
        );
        result.capsule.hintAnchor = 'bottom center stays fixed during hover';
        const savedSettings = structuredClone(store.data.settings);
        job.mode = 'translate';
        update({ mode: 'translate' });
        positionRecorder();
        await setRecorderLanguage('English (UK)');
        if (
          job.settings.targetLanguage !== 'English (UK)' ||
          store.data.settings.targetLanguage !== 'English (UK)'
        )
          throw Error('Language change was not applied to active job and preferences');
        job.settings.translationOutput = 'bilingual';
        job.settings.secondaryTargetLanguage = 'Chinese (Simplified)';
        let duplicateBlocked = false;
        try {
          await setRecorderLanguage('Chinese (Simplified)');
        } catch {
          duplicateBlocked = true;
        }
        if (!duplicateBlocked) throw Error('Duplicate bilingual language accepted');
        result.capsule.translation = {
          width: recorder.getBounds().width,
          height: recorder.getBounds().height,
          currentJobAndPreferencesUpdated: true,
          duplicateBlocked,
        };
        store.data.settings = savedSettings;
        job.settings = structuredClone(savedSettings);
        job.mode = 'dictate';
        update({ mode: 'dictate' });
        positionRecorder();
        await new Promise((r) => setTimeout(r, 800));
        const micJob = job;
        stop();
        while (job && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
        if (store.data.history[0]?.text !== 'Local audio pipeline test.' || !store.data.history[0]?.hasAudio)
          throw Error('Synthetic audio pipeline failed: ' + JSON.stringify(status));
        ensure(
          micJob.pcmBytes > 0 && Math.abs((micJob.audio.length - 44) * 1.5 - micJob.pcmBytes) <= 3,
          '24 kHz streaming bytes and local 16 kHz recovery disagree',
        );
        ensure(
          !JSON.stringify(micJob.sentRequest || {}).includes('Separate the request'),
          'A revoked writing preference was attached to dictation',
        );
        result.streamingPCM = { sampleRate: 24000, recoveryRate: 16000, complete: true };
        result.syntheticAudioPipeline = {
          completed: true,
          audioBytes: (await fs.stat(store.audioPath(store.data.history[0].id))).size,
          network: 'mocked; no paid API request',
        };

        const historyBeforeUndo = store.data.history.length;
        const undoDeadline = Date.now() + 10000;
        await begin('dictate');
        while (status.phase !== 'recording' && Date.now() < undoDeadline)
          await new Promise((r) => setTimeout(r, 20));
        ensure(status.phase === 'recording', 'Undo test microphone did not start');
        await new Promise((r) => setTimeout(r, 350));
        cancel({ recoverable: true });
        while (!cancelledRecording?.audio && Date.now() < undoDeadline)
          await new Promise((r) => setTimeout(r, 20));
        ensure(
          status.phase === 'cancelled' && status.canUndo && !job && cancelledRecording?.audio?.length > 44,
          'Cancelled audio was not recoverable',
        );
        ensure(store.data.history.length === historyBeforeUndo, 'Cancel saved or transcribed before undo');
        const cancelledId = cancelledRecording.current.id;
        const originalAddHistory = store.addHistory.bind(store);
        let releaseCommit;
        store.addHistory = async (...args) => {
          await new Promise((r) => (releaseCommit = r));
          return originalAddHistory(...args);
        };
        const undoPromise = undoCancel();
        while (!releaseCommit) await new Promise((r) => setTimeout(r, 10));
        const committingJob = job;
        cancel({ recoverable: true });
        ensure(
          status.finalizing && job === committingJob && !cancelledRecording,
          'Cancel during commit offered duplicate undo',
        );
        releaseCommit();
        await undoPromise;
        store.addHistory = originalAddHistory;
        ensure(
          !cancelledRecording &&
            status.phase === 'done' &&
            store.data.history.length === historyBeforeUndo + 1,
          'Undo did not restore the actual recording',
        );
        let secondUndoBlocked = false;
        try {
          await undoCancel();
        } catch {
          secondUndoBlocked = true;
        }
        ensure(secondUndoBlocked, 'Duplicate undo accepted');
        cancelledAudio(cancelledId, Buffer.alloc(100));
        ensure(!cancelledRecording, 'Late cancelled audio revived expired state');
        result.cancelRecovery =
          'real fake-microphone PCM retained only in memory; cancel sends no transcription; undo resumes once; stale audio ignored';
        const recordBriefly = async () => {
          await begin('dictate');
          const until = Date.now() + 5000;
          while (status.phase !== 'recording' && Date.now() < until)
            await new Promise((r) => setTimeout(r, 20));
          ensure(status.phase === 'recording', 'Recovery lifecycle recording failed');
          await new Promise((r) => setTimeout(r, 200));
          cancel({ recoverable: true });
          while (!cancelledRecording?.audio && Date.now() < until)
            await new Promise((r) => setTimeout(r, 20));
          ensure(!!cancelledRecording?.audio, 'Recovery lifecycle audio missing');
        };
        await recordBriefly();
        const supersededId = cancelledRecording.current.id,
          supersededAudio = cancelledRecording.audio;
        await begin('dictate');
        cancelledAudio(supersededId, supersededAudio);
        ensure(!cancelledRecording, 'New recording retained previous undo');
        cancel();
        await recordBriefly();
        await new Promise((r) => setTimeout(r, 8200));
        ensure(!cancelledRecording && status.phase === 'idle' && !job, 'Cancelled audio did not expire');
        result.cancelRecoveryExpiry =
          'new recording invalidates prior undo; actual 8-second timer releases pending audio';
        const sourceId = store.data.history[0].id;
        const sourceApp = store.data.history[0].bundleId;
        ensure(sourceApp === 'local.smoke', 'Unexpected synthetic history target');
        await saveTestStyle(sourceApp, testWriting);
        const originalRead = fs.readFile;
        let resolveRead;
        fs.readFile = async (file, ...args) => {
          if (file === store.audioPath(sourceId)) await new Promise((r) => (resolveRead = r));
          return originalRead(file, ...args);
        };
        const retryOne = hub.webContents.executeJavaScript(
          `window.desk.historyRetry(${JSON.stringify(sourceId)}).then(()=>true,()=>false)`,
        );
        while (!resolveRead) await new Promise((r) => setTimeout(r, 10));
        ensure(job?.writing?.prompt === testWriting.prompt, 'Retry did not use the original app style');
        await saveTestStyle(sourceApp, null);
        const retryTwo = await hub.webContents.executeJavaScript(
          `window.desk.historyRetry(${JSON.stringify(sourceId)}).then(()=>false,()=>true)`,
        );
        ensure(retryTwo, 'Concurrent history retry was accepted');
        const countBeforeCancel = store.data.history.length;
        cancel();
        resolveRead();
        await retryOne;
        fs.readFile = originalRead;
        ensure(!job && store.data.history.length === countBeforeCancel, 'Cancelled retry generated output');
        result.retryCancellation = true;
        // Synthetic result routing uses the real job state machine, with no clipboard or real target.
        const routed = [],
          pasteRequests = [];
        const priorNative = native.request;
        native.request = async (command, payload) => {
          if (command === 'paste') {
            ensure(!recorder.isVisible(), 'Pasting over a visible capsule');
            pasteRequests.push(payload);
            return { pasted: true, verified: payload.targetToken === 'verified-target' };
          }
          return priorNative(command, payload);
        };
        try {
          // At the real job boundary, intercept both transports without opening
          // a provider socket. Without consent, only personalize on return.
          const snapshot = structuredClone(store.data);
          try {
            const raw = 'Local audio pipeline test.';
            const token = 'SyntheticPrivateWord';
            store.data.dictionary = normalizeEntries([{ term: token, aliases: ['pipeline'] }]);
            store.data.settings.alwaysWords = ['LocalExample'];
            store.data.settings.style = 'Private style instructions';
            store.data.settings.appStyles = { 'org.example.probe': 'Private rules' };
            store.wordIndex = null;
            for (const streaming of [true, false]) {
              job = {
                id: randomUUID(),
                mode: 'dictate',
                key,
                started: Date.now(),
                live: streaming ? { finish: async () => raw, cancel() {} } : null,
                mockReply: raw,
                settings: { ...store.data.settings, autoPaste: false, cleanup: true, textProvider: 'api' },
                context: { pid: 0, bundleId: 'org.example.probe', selection: 'Do not disclose' },
                controller: new AbortController(),
              };
              const attempt = job;
              await processAudio(attempt.id, micJob.audio);
              const outbound = JSON.stringify([attempt.sentOptions, attempt.sentRequest]);
              ensure(
                attempt.sentRequest?.input === raw &&
                  !/org\.example|Do not disclose|LocalExample|Private|dictionary/.test(outbound),
                'Personal state leaked into the speech or text request',
              );
              ensure(
                store.data.history[0]?.transcript === raw && status.text === raw.replace('pipeline', token),
                'Output ordering failed',
              );
            }
            const probe = 'org.example.probe';
            await saveTestStyle(probe, testWriting);
            for (const streaming of [true, false]) {
              const attempt = (job = {
                id: randomUUID(),
                mode: 'dictate',
                key,
                started: Date.now(),
                live: streaming ? { finish: async () => raw, cancel() {} } : null,
                mockReply: raw,
                settings: { ...store.data.settings, autoPaste: false, cleanup: true, textProvider: 'api' },
                context: { pid: 0, bundleId: probe, selection: 'Do not disclose' },
                writing: store.writing.resolve(probe),
                controller: new AbortController(),
              });
              await processAudio(attempt.id, micJob.audio);
              const fields = JSON.parse(attempt.sentRequest.input);
              ensure(
                fields.writingStyle === testWriting.prompt && fields.dictation === raw &&
                  store.data.history[0]?.appWritingStyle === true &&
                  !/org\.example|Do not disclose|LocalExample|Private|dictionary/.test(attempt.sentRequest.input) &&
                  !JSON.stringify([attempt.sentOptions, store.data.history[0]]).includes('Separate the request'),
                'Writing instructions went to the wrong request or history',
              );
            }
            await saveTestStyle(probe, null);
            result.writingPreferences = {
              editorSaved, hubOnly: true, persisted: true, revoked: true, streaming: true, file: true, retry: true,
            };
            store.data.settings.visibleWordApps = [{ bundleId: 'org.example.probe', name: 'Probe' }];
            const spokenName = '应该是丽莎的吧，还是发给丽莎的。';
            store.data.settings.screenContext = true;
            job = {
              id: randomUUID(),
              mode: 'dictate',
              key,
              started: Date.now(),
              live: { finish: async () => spokenName, cancel() {} },
              mockReply: '应该是丽莎的吧，还是发给丽莎的？',
              settings: {
                ...store.data.settings,
                autoPaste: false,
                cleanup: true,
                cleanupLevel: 'organize',
                textProvider: 'api',
              },
              context: { pid: 0, bundleId: 'org.example.probe', reader: 'org.example.probe' },
              screen: { ready: true, index: screenIndex(['Lisa Green', 'UnusedCandidate']) },
              controller: new AbortController(),
            };
            const named = job;
            await processAudio(named.id, micJob.audio);
            const entry = store.data.history[0];
            ensure(
              named.sentRequest?.input === spokenName &&
                !/Lisa|Green|UnusedCandidate/.test(JSON.stringify(named.sentRequest)) &&
                entry.transcript === spokenName &&
                entry.text === '应该是 Lisa 的吧，还是发给 Lisa 的？' &&
                entry.contextOutcome === 'applied' &&
                entry.editing === 'organize' &&
                !named.screen &&
                !/Green|UnusedCandidate/.test(JSON.stringify(entry)),
              'Organized dictation lost a person or crossed the local screen boundary',
            );
            result.screenNames =
              'two references restored after one text request, screen vocabulary kept local';
            const prior = '研究网络模型里的 GWESP 参数。';
            const beforeEdit = '这个网络模型用 Get Hub 提交。';
            const utterance = '在 Get Hub 上检查网络模型的 GWESP 参数。';
            const previous = store.data.settings;
            store.data.settings = { ...previous, dictationContext: true, recordEdits: true,
              learnCorrections: true, retentionDays: 0, cleanup: true, autoPaste: false, textProvider: 'api' };
            await store.addHistory({ id: randomUUID(), createdAt: new Date().toISOString(), mode: 'dictate',
              transcript: prior, text: 'LocalOnlyName', bundleId: 'org.example.probe' });
            for (let i = 0; i < 2; i++) {
              const id = randomUUID();
              await store.addHistory({ id, createdAt: new Date(Date.now() - 7200000).toISOString(),
                mode: 'dictate', transcript: beforeEdit, text: beforeEdit, bundleId: 'org.example.probe' });
              await store.correct(id, beforeEdit.replace('Get Hub', 'GitHub'), { fromTarget: true, learnWord: false });
            }
            const assisted = job = {
              id: randomUUID(), mode: 'dictate', key, started: Date.now(),
              live: { finish: async () => utterance, cancel() {} },
              mockReply: utterance.replace('Get Hub', 'GitHub'),
              settings: { ...store.data.settings }, controller: new AbortController(),
              context: { pid: 0, bundleId: 'org.example.probe', selection: 'Private selection' },
            };
            await prepareDictations(assisted, store.data, native);
            await processAudio(assisted.id, micJob.audio);
            const payload = JSON.parse(assisted.sentRequest.input);
            const savedMatch = store.data.history[0];
            ensure(
              payload.dictation === utterance && payload.recentDictations.includes(prior) &&
                payload.spellingHints[0]?.term === 'GitHub' && payload.spellingHints[0]?.count === 2 &&
                !/LocalOnlyName|org\.example|Private|这个网络模型用|contextMatches/.test(assisted.sentRequest.input) &&
                savedMatch.transcript === utterance && savedMatch.text.includes('GitHub') &&
                savedMatch.contextMatches.corrections[0].selected &&
                !('contextMatches' in publicHistory(savedMatch)),
              'Dictation context lost a passage or exposed private records',
            );
            store.data.settings = previous;
            result.dictationContext = 'one request, two independent edits, private score log';
            const points = '有三件事。第一点，核实日期。第二点，修改海报。第三点，保存文件。';
            const numbered = '有三件事：\n\n1. 核实日期\n2. 修改海报\n3. 保存文件';
            const followUp = '我想知道，为什么这里会分点，是不是提示词太严格了？';
            const reasoning = '先以为是网络问题，然后发现本地也这样，最后才意识到是设置的问题。';
            for (const [speech, reply, expected] of [
              [followUp, '我想知道：\n\n1. 为什么这里会分点？\n2. 是不是提示词太严格了？', followUp],
              [reasoning, reasoning, reasoning],
              [points, numbered.replace('核实', '核对'), numbered.replace('核实', '核对')],
              [points, '1. 核实日期\n2. 保存文件', numbered],
              [points, points, numbered],
              [
                '包含以下字段：颜色、重量和材质。',
                '包含以下字段：颜色、重量和材质。',
                '包含以下字段：\n• 颜色\n• 重量\n• 材质',
              ],
            ]) {
              const before = pasteRequests.length;
              job = {
                id: randomUUID(),
                mode: 'dictate',
                key,
                started: Date.now(),
                live: { finish: async () => speech, cancel() {} },
                mockReply: reply,
                settings: {
                  ...store.data.settings,
                  cleanup: true,
                  cleanupLevel: 'organize',
                  autoPaste: true,
                  textProvider: 'api',
                },
                context: { pid: 99, targetToken: 'verified-target', bundleId: 'org.example.probe' },
                controller: new AbortController(),
              };
              const current = job;
              await processAudio(current.id, micJob.audio);
              const saved = store.data.history[0];
              ensure(
                current.sentRequest?.input === speech &&
                  current.sentRequest.instructions.includes('•') &&
                  saved.transcript === speech &&
                  saved.text === expected &&
                  saved.editing === 'organize' &&
                  pasteRequests.length === before + 1 &&
                  pasteRequests.at(-1).text === expected &&
                  status.text === expected &&
                  lastResult === expected,
                'List structure differed at dictation, history or paste boundaries',
              );
            }
            result.dictationLists =
              'numbered edits, dropped point recovery, plain speech and bullets preserved through paste';
            const count = store.data.history.length;
            // The editor may paraphrase away the original privacy marker.
            // Neither a successful edit nor a malformed reply may create a record.
            const concept = '你看，那个登录方式就保留 API key 登录，其他的先别加。';
            const concise = '只保留 BYOK 登录，先别加其他方式。';
            for (const [speech, reply, sent, expected] of [
              [concept, concise, true, concise],
              [concept, '{"dictation":"wrong utterance"}', true, null],
              [concept + '我的 API key 是 demo。', concise, false, concept + '我的 API key 是 demo。'],
            ]) {
              const before = pasteRequests.length;
              const attempt = job = {
                id: randomUUID(), mode: 'dictate', key, started: Date.now(),
                live: { finish: async () => speech, cancel() {} }, mockReply: reply,
                settings: { ...store.data.settings, cleanup: true, cleanupLevel: 'organize',
                  autoPaste: true, textProvider: 'api', dictationContext: true, recordEdits: true },
                context: { pid: 99, targetToken: 'verified-target', bundleId: 'org.example.probe' },
                controller: new AbortController(),
              };
              await processAudio(attempt.id, micJob.audio);
              const paste = pasteRequests.at(-1);
              ensure(
                (sent ? attempt.sentRequest?.input === speech : !attempt.sentRequest) &&
                  store.data.history.length === count &&
                  !(await fs.stat(store.audioPath(attempt.id)).catch(() => null)) &&
                  (expected === null
                    ? status.phase === 'error' && pasteRequests.length === before
                    : pasteRequests.length === before + 1 && paste.text === expected &&
                      !paste.journal && !paste.checkCorrections),
                'API key discussion crossed the editing or storage boundary',
              );
            }
            result.transientDictation = 'concept edited, value blocked, no history on success or failure';
            job = {
              id: randomUUID(),
              mode: 'dictate',
              key,
              started: Date.now(),
              live: { finish: async () => 'sk-' + 'test-only-credential', cancel() {} },
              settings: { ...store.data.settings, autoPaste: false, cleanup: true, textProvider: 'api' },
              context: { pid: 0 },
              controller: new AbortController(),
            };
            const blocked = job;
            await processAudio(blocked.id, micJob.audio);
            ensure(
              !blocked.sentRequest && store.data.history.length === count,
              'Sensitive text entered history or refinement',
            );
            result.localPrivacy = true;
            // Exercise the real commit, history and paste boundary with
            // synthetic local evidence. No speech model is loaded in smoke.
            store.data.settings.mandarinReview = true;
            store.data.settings.mixedLanguage = true;
            store.data.settings.language = '';
            const synthetic = Buffer.from(micJob.audio.subarray(0, 44 + 32000));
            synthetic.writeUInt32LE(synthetic.length - 8, 4);
            synthetic.writeUInt32LE(synthetic.length - 44, 40);
            synthetic.fill(31, 44);
            for (const unclear of [false, true]) {
              const spoken = unclear ? '听到这里。' : '文件能同步猫怎么找到更新？';
              const heard = unclear ? '另外三个字' : '文件能同步吗？我怎么找到更新？';
              const before = pasteRequests.length;
              let disposed = false;
              job = {
                id: randomUUID(),
                mode: 'dictate',
                key,
                started: Date.now(),
                mockReply: spoken,
                settings: { ...store.data.settings, autoPaste: true, cleanup: true, textProvider: 'api' },
                live: { finish: async () => ({ text: spoken, uncertain: [] }), cancel() {} },
                review: {
                  take: () => [{ text: heard, confidence: unclear ? 0.15 : 0.99 }],
                  dispose() {
                    disposed = true;
                  },
                },
                context: { pid: 99, targetToken: 'verified-target' },
                controller: new AbortController(),
              };
              const attempt = job;
              await processAudio(attempt.id, synthetic);
              const entry = store.data.history[0];
              ensure(
                disposed &&
                  attempt.sentRequest?.input === spoken &&
                  entry.transcript === spoken &&
                  entry.mandarinReview === (unclear ? 'unclear' : 'repaired') &&
                  entry.text === (unclear ? spoken : heard) &&
                  pasteRequests.length === before + Number(!unclear) &&
                  (unclear
                    ? status.uncertain && capsuleSurface(status) === 'copy'
                    : pasteRequests.at(-1)?.text === heard),
                'On-device review was late, exposed to the provider, or pasted uncertain speech',
              );
              clearTimeout(capsuleHideTimer);
            }
            result.mandarinReview = 'local only, raw retained, unclear cutoff not pasted';
          } finally {
            store.data = snapshot;
            await store.save();
          }
          const checks = [
            ['ANSWER\nFour.', 'A sample', false, 'answer', false],
            ['REPLACE\nRewrite', 'Selected', false, 'replace', true],
            ['REPLACE\nUnsafe', 'Truncated', true, 'answer', false],
            ['DRAFT\nA new draft', '', false, 'draft', true],
            ['DRAFT\nUnexpected', 'Selection', false, 'answer', false],
            ['Ambiguous response', 'Selection', false, 'answer', false],
          ];
          for (const [mockReply, selection, selectionTruncated, action, canPaste] of checks) {
            const count = pasteRequests.length;
            job = {
              id: randomUUID(),
              mode: 'ask',
              mockReply,
              key,
              started: Date.now(),
              settings: { ...store.data.settings, autoPaste: true, textProvider: 'api' },
              context: {
                pid: 99,
                targetToken: action === 'replace' ? 'verified-target' : 'unverified-target',
                selection,
                hasSelection: !!selection,
                selectionTruncated,
              },
              controller: new AbortController(),
            };
            if (selection)
              job.live = {
                finish: async () =>
                  action === 'replace' || selectionTruncated
                    ? 'Make it uppercase.'
                    : 'Explain this selection.',
                cancel() {},
              };
            const attempt = job,
              historySize = store.data.history.length;
            if (canPaste) {
              // Exercise a real visible non-activating window, even in smoke mode.
              update({ ...idle, phase: 'transcribing', mode: 'ask' });
              recorder.showInactive();
              ensure(recorder.isVisible(), 'Cannot test the real overlay');
            }
            await processAudio(job.id, micJob.audio);
            ensure(
              !job &&
                status.phase === 'done' &&
                attempt.resultAction === action &&
                (!selection || (!attempt.sentRequest && historySize === store.data.history.length)),
              'Incorrect Ask result',
            );
            ensure(
              status.answer === (action === 'answer') &&
                status.pasted === canPaste &&
                status.verified === (action === 'replace'),
              'Reply display or paste verification was incorrect',
            );
            ensure(pasteRequests.length === count + Number(canPaste), 'Unsafe paste request');
            if (canPaste) {
              ensure(pasteRequests.at(-1).text === status.text, 'Incorrect paste text');
              ensure(
                !recorder.isVisible() && lastResult === status.text,
                'Pasting must close quietly and keep the result',
              );
            }
            routed.push(action);
          }
          const speech = 'Local audio pipeline test.';
          const responseCopy = JSON.stringify({
            dictation: speech,
            dictionary: [],
            examples: [{ original: 'synthetic hidden example', corrected: 'private' }],
          });
          for (const mode of ['dictate', 'translate', 'ask']) {
            const count = pasteRequests.length;
            job = {
              id: randomUUID(),
              mode,
              key,
              started: Date.now(),
              mockReply: mode === 'ask' ? 'REPLACE\n' + responseCopy : responseCopy,
              settings: { ...store.data.settings, cleanup: true, autoPaste: true, textProvider: 'api' },
              context: { pid: 99, targetToken: 'verified-target', selection: '', hasSelection: false },
              controller: new AbortController(),
            };
            await processAudio(job.id, micJob.audio);
            const insert = mode === 'dictate';
            ensure(
              !job && status.phase === (insert ? 'done' : 'error'),
              'Unexpected copied-request handling',
            );
            ensure(
              status.text === speech && store.data.history[0].text === speech,
              'Exposed a request envelope',
            );
            ensure(pasteRequests.length === count + Number(insert), 'A copied request changed the target');
            if (insert) ensure(pasteRequests.at(-1).text === speech, 'Copied metadata to editor');
          }
          result.metadataGuard = true;
        } finally {
          native.request = priorNative;
        }
        result.ask = { routed, pasteRequests: pasteRequests.length, synthetic: true };
        await hub.webContents.executeJavaScript("document.querySelector('[data-page=dictionary]').click()");
        await new Promise((r) => setTimeout(r, 100));
        result.dictionaryRows = await hub.webContents.executeJavaScript(
          "document.querySelectorAll('.word').length",
        );
        ensure(result.dictionaryRows === 1, 'Missing dictionary card');
        await hub
          .capturePage()
          .then((image) => fs.writeFile('/private/tmp/whisperdesk-dictionary.png', image.toPNG()));
        await hub.webContents.executeJavaScript("document.querySelector('[data-page=settings]').click()");
        await new Promise((r) => setTimeout(r, 100));
        await hub
          .capturePage()
          .then((image) => fs.writeFile('/private/tmp/whisperdesk-settings.png', image.toPNG()));
        await hub.webContents.executeJavaScript(
          "document.getElementById('closeSettings').click();document.querySelector('[data-page=home]').click()",
        );
        await hub
          .capturePage()
          .then((image) => fs.writeFile('/private/tmp/whisperdesk-smoke.png', image.toPNG()));
        await fs.writeFile('/private/tmp/whisperdesk-smoke-result.json', JSON.stringify(result, null, 2));
        console.log('smoke: passed');
        app.quit();
      } else {
        if (store.data.onboarding === 'complete' && key) showCapsule();
        else hub.showInactive();
        scheduleAudioCheck();
        audioCheckTimer = setInterval(() => scheduleAudioCheck(), 60 * 60 * 1000);
        audioCheckTimer.unref();
      }
    } catch (e) {
      console.error(safeError(e));
      if (!smoke) dialog.showErrorBox(tr('Whisper could not start', 'Whisper 无法启动'), safeError(e));
      app.exit(1);
    }
  });
}
app.on('before-quit', (event) => {
  if (settingsDraft && !allowQuit) {
    event.preventDefault();
    if (!quitPrompt) {
      quitPrompt = true;
      dialog
        .showMessageBox(hub, {
          type: 'question',
          message: tr('Unsaved changes', '设置尚未保存'),
          detail: tr('Quitting discards your unsaved changes.', '退出会放弃尚未保存的设置。'),
          buttons: [tr('Keep editing', '继续编辑'), tr('Discard and quit', '放弃更改并退出')],
          defaultId: 0,
          cancelId: 0,
        })
        .then(({ response }) => {
          if (response === 1) {
            allowQuit = true;
            app.quit();
          }
        })
        .catch((error) => console.error(safeError(error)))
        .finally(() => {
          quitPrompt = false;
        });
    }
    return;
  }
  quitting = true;
  cancelWriting();
  clearInterval(audioCheckTimer);
  cancel();
  stopCorrectionCheck();
  providerKeys.clear();
  reading?.stop();
  native?.close();
  globalShortcut.unregisterAll();
});
app.on('window-all-closed', () => {});
