// macOS only. The only target allowed to receive a paste is this test's editor.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Native } from '../src/native.mjs';
import { Store } from '../src/core.mjs';
import { watchEdits } from '../src/edit-observation.mjs';

const before = '用 gwesp 回归。';
const after = '用 GWESP 重新分析。' + '补充说明'.repeat(10);
const prefix = '前文🎧',
  suffix = '后文';
if (process.versions.electron) {
  const { app, BrowserWindow } = await import('electron');
  app.setPath('userData', process.argv.at(-1));
  app.whenReady().then(async () => {
    app.setAccessibilitySupportEnabled(true);
    const win = new BrowserWindow({ width: 480, height: 230, title: 'Whisper · 本地模拟测试' });
    await win.loadURL(
      'data:text/html;charset=utf-8,' +
        encodeURIComponent(
          '<main style="margin-top:40px">Whisper · 本地模拟测试<p>Visible: GWESP</p><div id="editor" role="textbox" contenteditable="true"></div><input id="second"></main>',
        ),
    );
    win.show();
    app.focus({ steal: true });
    process.on('message', async (message) => {
      if (message === 'quit') return app.quit();
      const value = message === 'initial' ? '' : after;
      await win.webContents.executeJavaScript(
        message === 'leave'
          ? 'second.type="password";second.focus();true'
          : `
        editor.textContent = ${JSON.stringify(prefix + value + suffix)};
        editor.focus();
        window.getSelection().collapse(editor.firstChild, ${prefix.length + value.length});
        true`,
      );
      process.send('ready');
    });
    process.on('disconnect', () => app.quit());
    setTimeout(() => app.quit(), 20000);
    process.send('ready');
  });
} else {
  const { default: electron } = await import('electron');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'whisper-edit-'));
  const native = new Native(process.argv[2] || 'build/WhisperDeskHelper');
  const fixture = spawn(electron, ['--disable-gpu', fileURLToPath(import.meta.url), dir], {
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  const done = once(fixture, 'exit');
  const message = () => once(fixture, 'message', { signal: AbortSignal.timeout(8000) });
  const scenario = async (name) => {
    const ready = message();
    fixture.send(name);
    await ready;
    await wait(300);
  };
  try {
    await message();
    await scenario('initial');
    const denied = await native.request('context', {
      readers: [],
      capture: true,
      captureTerms: true,
      includeSelection: true,
    });
    assert.equal(denied.pid, fixture.pid);
    assert.equal(denied.reader, '');
    const blocked = { pid: fixture.pid, targetToken: denied.targetToken };
    assert.deepEqual((await native.request('contextTerms', blocked)).terms, []);
    assert.equal((await native.request('selectionForTarget', blocked)).matched, false);
    const plain = await native.request('paste', {
      ...blocked,
      text: before,
      checkCorrections: true,
      journal: true,
    });
    assert.equal(plain.pasted, true);
    assert.equal(plain.verified, false);
    assert.equal((await native.request('editedSpan', blocked)).text, undefined);
    await scenario('initial');
    const context = await native.request('context', {
      readers: ['com.github.Electron'],
      capture: true,
      captureTerms: true,
    });
    assert.equal(context.pid, fixture.pid, 'Synthetic editor lost focus');
    assert.ok(context.trusted, 'Accessibility permission missing');
    const target = { pid: fixture.pid, targetToken: context.targetToken };
    const { terms } = await native.request('contextTerms', target);
    assert.ok(terms.includes('GWESP'), 'Visible technical term unavailable');
    const pasted = await native.request('paste', {
      ...target,
      text: before,
      checkCorrections: true,
      journal: true,
    });
    assert.equal(pasted.verified, true, 'Could not verify the insertion');
    const span = async () => (await native.request('editedSpan', target)).text;
    assert.ok((await span()) === before, 'Original span not read in isolation');
    await scenario('revised');
    assert.ok((await span()) === after, 'Revised span not read in isolation');
    const store = new Store(dir);
    store.data.settings.recordEdits = true;
    store.data.settings.screenContext = true;
    await store.addHistory({
      id: 'synthetic',
      mode: 'dictate',
      text: before,
      createdAt: new Date().toISOString(),
    });
    const item = store.data.history[0];
    const stop = watchEdits({
      store,
      item,
      active: () => true,
      screenTerms: terms,
      read: () => native.request('editedSpan', target),
      onWord: () => assert.fail('The test must not update the dictionary'),
    });
    for (let i = 0; i < 35 && !item.localEdits; i++) await wait(100);
    stop();
    await store.queue;
    assert.equal(item.editCapture, 'readable');
    assert.equal(item.localEdits?.length, 1);
    assert.ok(item.localEdits[0].screenOverlap?.added >= 1);
    const reopened = new Store(dir);
    await reopened.load();
    const [edit] = reopened.data.history[0].localEdits;
    assert.ok(edit.before === before && edit.after === after);
    await scenario('leave');
    assert.ok((await span()) === undefined, 'Read after leaving the original control');
    await scenario('initial');
    const granted = await native.request('context', {
      readers: ['com.github.Electron'],
      capture: true,
      captureTerms: true,
    });
    assert.equal(granted.reader, 'com.github.electron');
    const latest = { pid: fixture.pid, targetToken: granted.targetToken };
    await native.request('revokeReads');
    assert.deepEqual((await native.request('contextTerms', latest)).terms, []);
    assert.equal((await native.request('selectionForTarget', latest)).matched, false);
    console.log('PASS denied app paste without content reads, grant, revoke');
    console.log(
      'PASS isolated macOS editor: visible term, verified paste, UTF-16 range, full edit, reload, focus guard',
    );
  } finally {
    native.close();
    if (fixture.connected) fixture.send('quit');
    const timeout = setTimeout(() => fixture.kill(), 1500);
    await done;
    clearTimeout(timeout);
    await fs.rm(dir, { recursive: true, force: true });
  }
}
