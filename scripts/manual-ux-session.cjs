// Isolated, interactive UI walkthrough. Never touches the installed app's data or accounts.
const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('node:path'),
  fs = require('node:fs/promises');
app.setPath('userData', '/private/tmp/whisper-manual-ux-' + process.pid);
app.whenReady().then(async () => {
  const { defaults, normalizeEntries } = await import('../src/core.mjs');
  const { Native } = await import('../src/native.mjs');
  const { ReadingSession } = await import('../src/reading-session.mjs');
  const native = new Native(path.resolve('build/WhisperDeskHelper'));
  app.on('before-quit', () => native.close());
  const state = {
    settings: { ...defaults, appStyles: { 'com.apple.mail': '礼貌简洁，适合邮件。' } },
    onboarding: 'complete',
    dictionary: [
      { id: 'word-1', term: 'OpenAI', aliases: ['Open AI'] },
      { id: 'word-2', term: 'Whisper', aliases: [] },
    ],
    history: [
      {
        id: 'history-1',
        text: '请在明天上午发送报告。',
        transcript: '请在明天上午发送报告。',
        mode: 'dictate',
        createdAt: new Date().toISOString(),
        duration: 4,
        hasAudio: false,
      },
      {
        id: 'history-2',
        text: '',
        transcript: '',
        error: '网络连接中断，请重试。',
        mode: 'dictate',
        createdAt: new Date().toISOString(),
        duration: 3,
        hasAudio: false,
      },
    ],
    exampleCount: 0,
    hasKey: true,
    providerKeys: { deepseek: false, gemini: false },
    session: { status: 'connected', sharing: true },
    status: { phase: 'idle' },
    shortcutErrors: [],
    microphone: 'granted',
    accessibility: true,
  };
  const events = [];
  let w;
  const reading = new ReadingSession({ data: state }, native);
  const send = () => w.webContents.send('ui-event', { type: 'data' });
  ipcMain.handle('ui-test', async (_e, name, args) => {
    if (name !== 'state') events.push({ name, time: new Date().toISOString() });
    if (name === 'state') return structuredClone(state);
    if (name === 'styleAppNames') return native.request('appNames', { bundleIds: args[0] });
    if (name === 'installedReadingApps') return reading.discover();
    if (name === 'readerIcons') return reading.icons(args[0]);
    if (name === 'endReadingDiscovery') return reading.endDiscovery();
    if (name === 'chooseReadingApp') return reading.select(args[0]);
    if (name === 'browseReadingApp' || name === 'chooseStyleApp') {
      const result = await dialog.showOpenDialog(w, {
        title: '选择应用',
        defaultPath: '/System/Applications',
        properties: ['openFile'],
        filters: [{ name: '应用', extensions: ['app'] }],
      });
      if (result.canceled) return null;
      if (name === 'browseReadingApp') return reading.browse(result.filePaths[0]);
      return native.request('appIdentity', { path: result.filePaths[0] });
    }
    if (name === 'models')
      return [
        { slug: 'small', displayName: '快速模型' },
        { slug: 'large', displayName: '标准模型' },
      ];
    if (name === 'settings') {
      await new Promise((r) => setTimeout(r, 120));
      Object.assign(state.settings, args[0]);
      state.fnActive = state.settings.fnKey;
      send();
      return state;
    }
    if (name === 'loadChatSession') return state.session;
    if (name === 'historyIcons') return {};
    if (name === 'onboarding') {
      state.onboarding = args[0];
      send();
      return;
    }
    if (name === 'signIn') {
      state.session = { status: 'connected', sharing: true };
      send();
      return;
    }
    if (name === 'saveKey') {
      state.hasKey = !!args[0];
      send();
      return { hasKey: state.hasKey };
    }
    if (name === 'saveProviderKey' && Object.hasOwn(state.providerKeys, args[0])) {
      state.providerKeys[args[0]] = !!args[1];
      send();
      return { hasKey: !!args[1] };
    }
    if (name === 'dictionaryAdd') {
      const entries = normalizeEntries(args[0]);
      for (const e of entries) if (!state.dictionary.some((a) => a.term === e.term)) state.dictionary.push(e);
      send();
      return;
    }
    if (name === 'dictionaryUpdate') {
      Object.assign(
        state.dictionary.find((e) => e.id === args[0]),
        args[1],
      );
      send();
      return;
    }
    if (name === 'dictionaryDelete') {
      state.dictionary = state.dictionary.filter((e) => ![args[0]].flat().includes(e.id));
      send();
      return;
    }
    if (name === 'historyDelete') {
      state.history = state.history.filter((e) => ![args[0]].flat().includes(e.id));
      send();
      return;
    }
    if (name === 'learn') {
      state.history.find((e) => e.id === args[0]).text = args[1];
      state.exampleCount++;
      send();
      return;
    }
    if (name === 'record') {
      state.status = { phase: 'recording', mode: args[0] };
      w.webContents.send('ui-event', { type: 'status', status: state.status });
      return;
    }
    if (name === 'stop') {
      state.status = { phase: 'done', mode: 'dictate', text: '这是界面走查的模拟结果。' };
      w.webContents.send('ui-event', { type: 'status', status: state.status });
      return;
    }
    if (name === 'cancel') {
      state.status = { phase: 'idle' };
      w.webContents.send('ui-event', { type: 'status', status: state.status });
      return;
    }
    if (name === 'disconnect') {
      state.session = { status: 'disconnected', sharing: false };
      send();
      return;
    }
  });
  w = new BrowserWindow({
    show: false,
    width: 1000,
    height: 760,
    webPreferences: {
      preload: path.resolve('tests/settings-preload.cjs'),
      contextIsolation: true,
      sandbox: true,
    },
  });
  await w.loadFile(path.resolve('renderer/index.html'));
  w.showInactive();
  const timer = setInterval(
    () => fs.writeFile('/private/tmp/whisper-manual-ux-log.json', JSON.stringify({ state, events }, null, 2)),
    1000,
  );
  timer.unref();
  console.log(JSON.stringify({ pid: process.pid, windowId: w.id, fixture: true }));
  app.on('window-all-closed', () => app.quit());
});
