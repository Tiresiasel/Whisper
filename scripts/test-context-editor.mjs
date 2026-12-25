// macOS Accessibility integration test. Only request terms from our own
// synthetic Electron editor, including when its input is completely empty.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Native } from '../src/native.mjs';
import { Store } from '../src/core.mjs';
import { screenIndex } from '../src/screen-context.mjs';

if (process.versions.electron) {
  const { app, BrowserWindow } = await import('electron');
  app.setPath('userData', process.argv.at(-1));
  app.whenReady().then(async () => {
    app.setAccessibilitySupportEnabled(true);
    const win = new BrowserWindow({ width: 650, height: 485 });
    const html = `<main style="margin-top:80px"><p>We test RSiena and GWESP.</p>
    <p>陈晓明教授</p><div role="textbox" id="editor" contenteditable="true"></div>
    <p hidden>HiddenTerm</p><p style="margin-top:1400px">OffscreenTerm</p></main>`;
    const thread = `<style>body{font:15px system-ui;margin:0}nav{position:absolute;width:120px;height:420px;overflow:auto}main{margin-left:130px}#messages{overflow:auto;height:305px}#editor{height:64px}</style>
    <nav>${'<div><span>SidebarTool</span></div>'.repeat(40)}</nav>
    <main><section role="log" id="messages"><article><p>EarlierOffscreenName</p></article>${'<article><p>Previous message</p></article>'.repeat(65)}
    <article><h3>Current message</h3><p>Contact Navid Taylor and Lisa Green.</p>
    <p>建议同时联系 <strong>Lisa</strong> 和 <strong>Navid</strong>。</p>
    <p>To: <a href="mailto:NotVisible@example.org">NotVisible@example.org</a></p>
    <p>称呼可以写成 Dear Lisa and Navid。</p><p hidden>HiddenPerson</p></article></section>
    <div role="textbox" id="editor" contenteditable="true"></div></main>`;
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    win.show();
    app.focus({ steal: true });
    process.on('message', async (value) => {
      if (value === 'quit') return app.quit();
      const chat = ['thread', 'single', 'panel', 'deep', 'flat'].includes(value);
      if (chat) {
        let body =
          value !== 'thread'
            ? thread.replace(' 和 <strong>Navid</strong>', '').replace(' and Navid。', '。')
            : thread;
        if (value === 'flat') {
          // Some Chromium surfaces expose a single long container at
          // every hit point, with dozens of clipped, older siblings first.
          body = body
            .replaceAll(/<\/?article>/g, '')
            .replace('</style>', '#messages > * { pointer-events: none }</style>');
        }
        if (value === 'panel' || value === 'deep')
          body = body
            .replace(
              '<main>',
              '<main id="panel" role="group" tabindex="0">' +
                '<div role="group" aria-label="layer">'.repeat(value === 'deep' ? 28 : 3),
            )
            .replace('</main>', '</div>'.repeat(value === 'deep' ? 28 : 3) + '</main>');
        // Reuse the same document. Replacing a top-level data URL also swaps
        // Chromium's accessibility tree and can present a detached focus handle
        // to the helper even after did-finish-load.
        await win.webContents.executeJavaScript(
          `document.body.innerHTML=${JSON.stringify(body)}; window.scrollTo(0,0); true`,
        );
      }
      await win.webContents.executeJavaScript(`if(window.messages) messages.scrollTop=messages.scrollHeight;
      editor.textContent=${JSON.stringify(chat ? '' : value)};
      editor.focus(); window.getSelection().selectAllChildren(editor);window.getSelection().collapseToEnd();
      if (window.panel) panel.focus();true`);
      const ready = await win.webContents.executeJavaScript(`new Promise(resolve=>
        requestAnimationFrame(()=>requestAnimationFrame(()=>{
          if (!document.hasFocus()) return resolve('unfocused window');
          if (document.activeElement !== (window.panel || editor)) return resolve('unfocused control');
          if (window.messages && Math.abs(messages.scrollHeight - messages.scrollTop - messages.clientHeight) > 1)
            return resolve('scroll position changed');
          resolve('focused');
        })))`);
      process.send(ready);
    });
    process.on('disconnect', () => app.quit());
    setTimeout(() => app.quit(), 25000);
    process.send('ready');
  });
} else {
  const { default: electron } = await import('electron');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'whisper-editor-'));
  const native = new Native(process.argv[2] || 'build/WhisperDeskHelper');
  const fixture = spawn(electron, ['--disable-gpu', fileURLToPath(import.meta.url), dir], {
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  const done = once(fixture, 'exit');
  const message = () => once(fixture, 'message', { signal: AbortSignal.timeout(8000) });
  const store = new Store(dir);
  store.data.settings.screenContext = true;
  try {
    await message();
    for (const input of ['', 'CiteWeave and SAOM', 'thread', 'single', 'panel', 'deep', 'flat']) {
      fixture.send(input);
      assert.equal((await message())[0], 'focused', 'Fixture must have a focused, settled editor');
      // Allow the confirmed frame to reach the AX bridge, without sleeping
      // through an unrelated application switch. Check identity before capture.
      await wait(140);
      const foreground = await native.request('context', { capture: false });
      assert.ok(foreground.pid === fixture.pid, 'Fixture lost foreground focus before ' + input);
      const target = await native.request('context', {
        readers: ['com.github.Electron'], capture: true, captureTerms: true,
      });
      assert.equal(target.pid, fixture.pid, 'Only the synthetic editor may be sampled');
      assert.ok(target.trusted, 'Missing Accessibility permission');
      const start = performance.now();
      const { terms } = await native.request('contextTerms', {
        pid: target.pid,
        targetToken: target.targetToken,
      });
      const ms = Math.round(performance.now() - start);
      if (['thread', 'single', 'panel', 'deep', 'flat'].includes(input)) {
        assert.ok(
          terms.includes('Navid Taylor'),
          'The visible full name was missed in ' + input + '. Terms: ' + terms.join(', '),
        );
        const result = store.personalize(
          '应该是南卫的吧，还是发给南卫的？',
          target,
          'dictate',
          screenIndex(terms),
        );
        assert.equal(result, '应该是 Navid 的吧，还是发给 Navid 的？');
        assert.ok(!terms.some((t) => /HiddenPerson|EarlierOffscreenName|NotVisible|SidebarTool/.test(t)));
        console.log('PASS synthetic scrolled thread above an empty editor', input, ms, 'ms background read');
        continue;
      }
      const result = store.personalize(
        '陈小明教授用 R Sienna 看 gwesp 和 saom',
        target,
        'dictate',
        screenIndex(terms),
      );
      assert.equal(result, '陈晓明教授用 RSiena 看 GWESP 和 ' + (input ? 'SAOM' : 'saom'));
      assert.ok(!terms.includes('HiddenTerm') && !terms.includes('OffscreenTerm'));
      console.log('PASS synthetic Electron editor', input ? 'with text' : 'empty', ms, 'ms background read');
    }
  } finally {
    native.close();
    if (fixture.connected) fixture.send('quit');
    const finish = setTimeout(() => fixture.kill(), 1500);
    await done;
    clearTimeout(finish);
    await fs.rm(dir, { recursive: true, force: true });
  }
}
