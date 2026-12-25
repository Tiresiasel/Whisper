const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path'),
  fs = require('node:fs'),
  os = require('node:os');
const assert = require('node:assert/strict');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'whisper-ui-'));
app.setPath('userData', profile);
app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
const wait = (ms = 35) => new Promise((resolve) => setTimeout(resolve, ms));

module.exports = function desktop(name, run, options = {}) {
  app
    .whenReady()
    .then(async () => {
      app.dock.hide();
      const { defaults, normalizeEntries } = await import('../src/core.mjs');
      const failures = [],
        calls = [],
        overrides = {};
      const state = {
        settings: { ...structuredClone(defaults), theme: 'dark', fnKey: true },
        version: '0.11.2',
        onboarding: 'complete',
        session: { status: 'disconnected', sharing: false },
        status: { phase: 'idle' },
        hasKey: true,
        providerKeys: { deepseek: false, gemini: false },
        writing: { version:1, general:null, apps:{} },
        writingSummary: { title:'Natural', count:0 },
        fnActive: true,
        microphone: 'granted',
        accessibility: true,
        shortcutErrors: [],
        exampleCount: 0,
        history: Array.from({ length: 10 }, (_, i) => ({
          id: 'h' + i,
          createdAt: new Date(Date.now() - i * 5400000).toISOString(),
          mode: i === 2 ? 'ask' : i === 1 ? 'translate' : 'dictate',
          text: i === 1 ? '这是中文字幕。' : i === 2 ? 'Four.' : 'Sample transcript ' + i,
          transcript: i === 2 ? 'Two plus two?' : 'Raw ' + i,
          hasAudio: true,
          duration: 6,
        })),
        dictionary: ['OpenAI', 'Whisper', 'Keynote', 'GitHub', 'Gitea', 'GitLab'].map((term, i) => ({
          id: 'd' + i,
          term,
          aliases: i === 2 ? ['Key note'] : [],
          source: i === 1 ? 'auto' : 'manual',
          original: { auto: i === 4 },
        })),
        ...options.state,
      };
      const publicState = () => {
        const { writing, writingTarget, ...snapshot } = state;
        return snapshot;
      };
      let win,
        stateReads = 0;
      const event = (type, value = {}) => win.webContents.send('ui-event', { type, ...value });
      const refresh = async () => {
        event('data');
        await wait(70);
      };
      const emit = async (status) => {
        state.status = status;
        event('status', { status });
        await wait();
      };
      const models = [
        { slug: 'gpt-6-luna', name: 'Luna' },
        { slug: 'gpt-6.2-sol', name: 'Sol' },
      ];
      ipcMain.handle('ui-test', async (_, method, args) => {
        // Store only provider names in the trace, including failed or overridden requests.
        if (method !== 'state') {
          const logged = method === 'saveKey' ? ['<masked>']
            : method === 'saveProviderKey' ? [args[0], '<masked>'] : args;
          calls.push({ method, args: logged });
        }
        if (overrides[method]) return overrides[method](...args);
        const [a, b] = args;
        switch (method) {
          case 'state':
            // The sign-in SDK publishes its snapshot even on getSession().
            if (++stateReads > 100) throw Error('Session read feedback loop');
            event('session', { session: state.session });
            return publicState();
          case 'settings': {
            const s = { ...state.settings, ...a };
            const keys = [
              s.pasteShortcut,
              ...(s.fnKey ? [] : [s.shortcut, s.translateShortcut, s.askShortcut]),
              ...Object.values(s.additionalShortcuts).flat(),
            ];
            if (new Set(keys).size !== keys.length) throw Error('快捷键不能重复。');
            state.settings = s;
            state.fnActive = s.fnKey;
            event('data');
            return publicState();
          }
          case 'onboarding':
            if (a === 'complete' && (!state.hasKey || state.microphone !== 'granted'))
              throw Error('Not ready');
            state.onboarding = a;
            return { onboarding: a };
          case 'setupLink':
          case 'settingsDraft':
          case 'captureShortcut':
          case 'folder':
          case 'copy':
          case 'historyAudio':
          case 'historyRetry':
          case 'historyExport':
            return;
          case 'record':
            await emit({ mode: a, phase: 'recording' });
            return;
          case 'stop':
            await emit({ phase: 'transcribing' });
            return;
          case 'cancel':
            await emit({ phase: 'idle' });
            return;
          case 'pasteLast':
            return { pasted: false };
          case 'saveKey':
            state.hasKey = !!a;
            event('data');
            return { hasKey: !!a };
          case 'saveProviderKey':
            if (!['deepseek', 'gemini'].includes(a) || typeof b !== 'string') throw Error('Invalid provider');
            state.providerKeys[a] = !!b;
            event('data');
            return { hasKey: !!b };
          case 'loadChatSession':
            event('session', { session: state.session });
            return state.session;
          case 'signIn':
            state.session = { status: 'connected', sharing: true };
            event('session', { session: state.session });
            return;
          case 'disconnect':
          case 'cancelSignIn':
            state.session = { status: 'disconnected', sharing: false };
            event('session', { session: state.session });
            return;
          case 'models':
            return models;
          case 'checkAudioModels':
            state.audioModelCheck = {
              available: ['gpt-transcribe'],
              textModels: models.map((m) => m.slug),
              liveAvailable: true,
            };
            return state.audioModelCheck;
          case 'permission':
            if (a === 'microphone') state.microphone = 'granted';
            else state.accessibility = true;
            return true;
          case 'retryFn':
            state.fnActive = true;
            event('data');
            return;
          case 'clearReadingWords':
          case 'keyboardSettings':
          case 'resumeReading':
            return true;
          case 'readerIcons':
          case 'historyIcons':
            return {};
          case 'installedReadingApps':
            return [{ name: 'Mail', bundleId: 'com.apple.mail' }];
          case 'endReadingDiscovery':
          case 'browseReadingApp':
            return null;
          case 'chooseReadingApp':
            return [{ name: 'Mail', bundleId: 'com.apple.mail' }];
          case 'writingProfiles':
            return { ...state.writing, target:state.writingTarget || {} };
          case 'saveWriting': {
            const { cleanProfile, styleLabel, appKey } = await import('../src/writing-styles.mjs');
            const profile = cleanProfile(b);
            if (!a) state.writing.general = profile;
            else if (profile) state.writing.apps[appKey(a)] = profile;
            else delete state.writing.apps[appKey(a)];
            state.writingSummary = {
              title: styleLabel(state.writing.general, state.settings.interfaceLanguage)[0],
              count: Object.keys(state.writing.apps).length,
            };
            event('data');
            return state.writing;
          }
          case 'cancelWriting':
            return;
          case 'styleIcons':
            return {};
          case 'chooseStyleApp':
            return { name: 'Mail', bundleId: 'com.apple.mail' };
          case 'styleAppNames':
            return { 'com.apple.mail': 'Mail' };
          case 'forgetFrequent':
            state.frequentWords = state.frequentWords.filter((w) => w.id !== a);
            return;
          case 'dictionaryAdd':
            state.dictionary.push(...normalizeEntries(a));
            for (const word of state.frequentWords || []) {
              const pinned = state.dictionary.find((item) => item.term === word.term);
              if (pinned) Object.assign(word, { savedId: pinned.id, source: 'saved' });
            }
            return;
          case 'dictionaryUpdate':
            Object.assign(
              state.dictionary.find((w) => w.id === a),
              b,
            );
            return;
          case 'dictionaryDelete':
            state.dictionary = state.dictionary.filter((w) => ![a].flat().includes(w.id));
            return;
          case 'dictionaryExport':
            return true;
          case 'dictionaryImport':
            state.dictionary.push(...normalizeEntries(['Imported']));
            return { added: 1, skipped: 2 };
          case 'historyDelete':
            state.history = state.history.filter((h) => ![a].flat().includes(h.id));
            return;
          case 'historyPlayback':
            return new Uint8Array([0]);
          case 'learn':
            state.history.find((h) => h.id === a).text = b;
            return;
          default:
            failures.push('Missing test implementation ' + method);
            throw Error('Unexpected method');
        }
      });
      win = new BrowserWindow({
        show: false,
        frame: false,
        width: 1728,
        height: 1084,
        enableLargerThanScreen: true,
        webPreferences: {
          preload: path.resolve(__dirname, 'settings-preload.cjs'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          backgroundThrottling: false,
        },
      });
      const web = win.webContents;
      web.on('console-message', (d) => {
        if (d.level === 'error' || d.level === 3) {
          const message = d.message + ' (' + d.sourceId + ':' + d.lineNumber + ')';
          failures.push(message);
          console.error(message);
        }
      });
      web.on('render-process-gone', () => failures.push('Renderer exited'));
      const js = (source) => web.executeJavaScript(source);
      const q = (sel) => 'document.querySelector(' + JSON.stringify(sel) + ')';
      const all = (sel) => '[...document.querySelectorAll(' + JSON.stringify(sel) + ')]';
      const text = (sel) => js(q(sel) + '.textContent.trim()');
      const exists = (sel) => js('!!' + q(sel));
      const value = (sel) => js(q(sel) + '.value');
      const until = async (source, timeout = 3200) => {
        const end = Date.now() + timeout;
        while (Date.now() < end) {
          if (await js(source)) return;
          await wait(25);
        }
        throw Error(
          'Timed out waiting for ' +
            source +
            ' · ' +
            (await js('document.getElementById("toast").textContent')) +
            ' ' +
            failures.join(' '),
        );
      };
      const click = async (sel) => {
        await until(q(sel) + '?.isConnected');
        const blocked = await js(q(sel) + '.disabled===true');
        assert.equal(blocked, false, 'disabled ' + sel);
        await js(q(sel) + '.click()');
        await wait();
      };
      const field = async (sel, input, change = 'input') => {
        await js(
          `(()=>{const el=${q(sel)};el.focus();el.value=${JSON.stringify(input)};el.dispatchEvent(new Event('${change}',{bubbles:true}));})()`,
        );
        await wait();
      };
      const select = (sel, v) => field(sel, v, 'change');
      const key = async (code, key, extra = {}) => {
        await js(
          `document.activeElement.dispatchEvent(new KeyboardEvent('keydown',${JSON.stringify({ key, code, ...extra, cancelable: true, bubbles: true })}))`,
        );
        await wait(60);
      };
      const called = (method) => calls.filter((c) => c.method === method);
      const submit = async () => {
        await click('#modal button[type=submit]');
        // IPC and Chromium's dialog close event can finish on separate frames.
        await until(
          "!document.querySelector('#modal[aria-busy]') && !document.querySelector('#modal:not([open]) form')",
        );
      };
      const cancel = () => click('#modal [data-cancel]');
      const size = async (w, h) => {
        win.setSize(w, h);
        await wait(100);
      };
      const audit = async () => {
        const result = await js(`(()=>{
      const elements=[...document.querySelectorAll('[id]')];const ids=elements.map(e=>e.id);
      const missing=[...new Set([...document.querySelectorAll('.ico')].filter(e=>getComputedStyle(e).maskImage==='none').map(e=>e.className))];
      const duplicate=ids.filter((id,i)=>ids.indexOf(id)!==i);
      const overflow=[...document.querySelectorAll('main,.page,.pref-main,#preferenceBody,dialog[open]')].filter(e=>e.clientWidth&&e.scrollWidth>e.clientWidth+2).map(e=>[innerWidth,document.documentElement.lang,e.id||e.className,e.scrollWidth,e.clientWidth,[...e.querySelectorAll('*')].filter(x=>x.getBoundingClientRect().right>e.getBoundingClientRect().right+2).map(x=>x.id||x.className).slice(0,8)]);
      const unnamed=[...document.querySelectorAll('button')].filter(b=>b.offsetWidth&&!b.textContent.trim()&&!b.getAttribute('aria-label')).map(e=>e.outerHTML.slice(0,130));
      return {duplicate,missing,overflow,unnamed};
    })()`);
        assert.deepEqual(result, { duplicate: [], missing: [], overflow: [], unnamed: [] });
      };
      await win.loadFile(path.resolve(__dirname, '../renderer/index.html'));
      await until(q('[data-page=history]') + '?.isConnected');
      await js('document.fonts.ready.then(()=>true)');
      await run({
        win,
        state,
        overrides,
        calls,
        called,
        assert,
        wait,
        js,
        q,
        all,
        text,
        exists,
        value,
        click,
        field,
        select,
        key,
        event,
        emit,
        refresh,
        until,
        submit,
        cancel,
        size,
        audit,
      });
      await wait(75);
      assert.deepEqual(failures, []);
      console.log('PASS ' + name);
      win.destroy();
      app.exit(0);
    })
    .catch((error) => {
      console.error(error);
      app.exit(1);
    });
};
