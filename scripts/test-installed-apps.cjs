// Exercise the real scan, native identity check, settings UI and persistence
// in a fresh, disposable profile. No AX observation or personal history.
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const desktop = require('../tests/desktop.cjs');

desktop(
  'installed app discovery and permission persistence on this Mac',
  async ({
    state,
    overrides,
    assert,
    win,
    js,
    field,
    click,
    q,
    refresh,
    submit,
    audit,
    size,
    until,
    wait,
    cancel,
    text,
  }) => {
    const { Native } = await import('../src/native.mjs');
    const { ReadingSession } = await import('../src/reading-session.mjs');
    const { Store } = await import('../src/core.mjs');
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'whisper-discovery-'));
    const native = new Native(process.env.HELPER || 'build/WhisperDeskHelper');
    let store, reading, detected;
    const restore = async () => {
      store = new Store(tmp);
      await store.load();
      reading = new ReadingSession(store, native);
      state.settings = store.data.settings;
    };
    const screenshot = async (selector, name) => {
      if (!process.env.READER_PREVIEW_DIR) return;
      await wait(200);
      const rect = await js(`(()=>{const {x,y,width,height}=${q(selector)}.getBoundingClientRect();
      return {x:Math.floor(x),y:Math.floor(y),width:Math.ceil(width),height:Math.ceil(height)}})()`);
      const image = await win.webContents.capturePage(rect);
      await fs.writeFile(path.join(process.env.READER_PREVIEW_DIR, name + '.png'), image.toPNG());
    };
    try {
      await restore();
      assert.deepEqual(reading.access().readers, []);
      assert.equal(state.settings.learnVisibleWords, false);
      assert.equal(state.settings.screenContext, false);
      assert.equal(state.settings.recordEdits, false);
      overrides.installedReadingApps = async () => (detected = await reading.discover());
      overrides.endReadingDiscovery = () => reading.endDiscovery();
      overrides.chooseReadingApp = (ids) => reading.select(ids);
      overrides.readerIcons = (ids) => reading.icons(ids);
      overrides.settings = async (patch) => {
        const next = { ...state.settings, ...patch };
        reading.validate(next);
        store.data.settings = state.settings = next;
        await store.save();
        await reading.configure();
        return state;
      };
      Object.assign(state.settings, { interfaceLanguage: 'zh', theme: 'light' });
      await size(1120, 820);
      await refresh();
      await click('[data-section=account]');
      await click('[data-pref=access]');
      await click('#chooseReadingApp');
      await until(q('[data-install-id]') + '?.isConnected', 12000);
      const count = detected.length;
      const ids = process.env.WHISPER_TEST_BUNDLES?.split(',') || detected.slice(0, 3).map((a) => a.bundleId);
      assert.ok(ids.length > 1 && ids.every((id) => detected.some((a) => a.bundleId === id)));
      assert.equal(count, new Set(detected.map((a) => a.bundleId.toLowerCase())).size);
      assert.ok(detected.every((a) => Object.keys(a).sort().join(',') === 'bundleId,name'));
      assert.equal(await js('document.querySelectorAll("[data-install-id]").length'), count);
      assert.deepEqual(reading.access().readers, []);
      assert.equal(await reading.select(['org.example.not-installed']), null);
      await click('#rescanReaders');
      await until(q('[data-install-id]') + '?.isConnected', 12000);
      await audit();
      for (const id of ids) {
        const app = detected.find((a) => a.bundleId === id);
        await field('#readerSearch', (id === ids[0] ? app.name : id.split('.').at(-1)).toUpperCase());
        await click(`[data-install-id="${id}"]`);
      }
      await click('#readerSelection');
      assert.equal(await js('document.querySelectorAll("[data-install-id]:checked").length'), ids.length);
      assert.deepEqual(reading.access().readers, []);
      await until('document.querySelectorAll("#installedReaders img").length===' + ids.length, 4000);
      await screenshot('#modal', 'Whisper-选择应用');
      await submit();
      assert.deepEqual(reading.access().readers, ids);
      assert.equal(reading.installed.size, 0);
      assert.ok(
        !state.settings.learnVisibleWords && !state.settings.recordEdits && !state.settings.screenContext,
      );
      const toggle = '[data-reader="1"]';
      await click(toggle);
      await until(q(toggle) + '.checked===false');
      await restore();
      await refresh();
      assert.deepEqual(
        reading.access().readers,
        ids.filter((id) => id !== ids[1]),
      );
      assert.equal(await js(q(toggle) + '.checked'), false);
      await click(toggle);
      await restore();
      await refresh();
      assert.deepEqual(reading.access().readers, ids);
      const saved = JSON.parse(await fs.readFile(path.join(tmp, 'state.json')));
      assert.equal(saved.settings.visibleWordApps.length, ids.length);
      assert.ok(
        saved.settings.visibleWordApps.every((a) => Object.keys(a).sort().join(',') === 'bundleId,name'),
      );
      assert.ok(!JSON.stringify(saved).includes('/Applications/'));
      await click('#chooseReadingApp');
      await until(q('[data-install-id]') + '?.isConnected', 12000);
      assert.equal(await js('document.querySelectorAll("[data-install-id]").length'), count - ids.length);
      await cancel();
      for (const lang of ['zh', 'en']) {
        Object.assign(state.settings, {
          interfaceLanguage: lang,
          screenContext: true,
          recordEdits: true,
          learnVisibleWords: true,
        });
        await refresh();
        await until('document.querySelectorAll(".reader-row img").length===' + ids.length, 4000);
        await audit();
        await screenshot('#settings', lang === 'zh' ? 'Whisper-读取权限' : 'Whisper-Read-access');
      }
      console.log(
        JSON.stringify({
          detected: count,
          granted: ids.length,
          firstRun: 0,
          afterRestart: reading.access().readers.length,
        }),
      );
    } finally {
      reading?.stop();
      native.close();
      await fs.rm(tmp, { recursive: true, force: true });
    }
  },
);
