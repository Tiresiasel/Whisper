// Native desktop web views often put AXGroup wrappers outside AXWebArea.
// Use a fresh, uniquely identified local app; no other Electron process is eligible.
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { Native } from '../src/native.mjs';
import { ReadingSession } from '../src/reading-session.mjs';
import { Store } from '../src/core.mjs';

if (process.versions.electron) {
  const { app, BrowserWindow } = await import('electron');
  app.setPath('userData', process.argv.at(-1));
  app.whenReady().then(async () => {
    app.setAccessibilitySupportEnabled(true);
    const win = new BrowserWindow({ width: 540, height: 370, title: 'Whisper · Reading test', show: false });
    await win.loadFile(path.join(process.argv.at(-1), 'article.html'));
    win.show();
    app.focus({ steal: true });
    process.on('message', async (mode) => {
      if (mode === 'quit') return app.quit();
      const update = {
        article: 'article.focus()',
        editing: 'draft.focus()',
        sensitive: 'article.focus(); article.querySelector("h2").textContent="Password"',
        middle:
          'article.innerHTML="<p>OffscreenCandidate</p>"+"<p>prior section</p>".repeat(60)+"<p id=topic>Review RSiena GWESP.</p>"+"<p>later text</p>".repeat(60)+"<p>OffscreenCandidate</p>";article.focus();topic.scrollIntoView({block:"center"})',
        scrolled:
          'article.innerHTML="<p>OffscreenCandidate</p>"+"<p>prior section</p>".repeat(60)+"<p>Review RSiena GWESP.</p>";article.focus();window.scrollTo(0,document.body.scrollHeight)',
      };
      await win.webContents.executeJavaScript(update[mode] + ';true');
      process.send('focused');
    });
    process.on('disconnect', () => app.quit());
    setTimeout(() => app.quit(), 25000);
    process.send('ready');
  });
} else {
  const { default: electron } = await import('electron');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'whisper-static-'));
  const helper = process.argv[2] || 'build/WhisperDeskHelper';
  const bundle = path.join(dir, 'Paper.app');
  const id = 'org.example.paper.' + randomUUID();
  let child, done;
  try {
    await fs.writeFile(
      path.join(dir, 'article.html'),
      '<style>body{padding:42px 25px;font:16px system-ui}p{margin:18px 0}</style>' +
        '<main id="article" tabindex="0" role="group"><h2>Bibliometrics</h2><p>Review RSiena GWESP.</p>' +
        '<p hidden>HiddenCandidate</p><textarea id="draft">ConfidentialDraft</textarea>' +
        '<p style="margin-top:900px">OffscreenCandidate</p></main>',
    );
    const source = path.resolve(electron, '../../..');
    execFileSync('/usr/bin/ditto', [source, bundle]);
    execFileSync('/usr/libexec/PlistBuddy', [
      '-c',
      'Set :CFBundleIdentifier ' + id,
      path.join(bundle, 'Contents/Info.plist'),
    ]);
    execFileSync('codesign', ['--force', '--sign', '-', bundle], { stdio: 'ignore' });
    const executable = path.join(bundle, 'Contents/MacOS', path.basename(electron));
    child = spawn(executable, ['--disable-gpu', fileURLToPath(import.meta.url), dir], {
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    done = once(child, 'exit');
    const response = () => once(child, 'message', { signal: AbortSignal.timeout(8000) });
    await response();
    for (const mode of ['article', 'editing', 'sensitive', 'middle', 'scrolled']) {
      if (process.argv[3] && process.argv[3] !== mode) continue;
      const ready = response();
      child.send(mode);
      await ready;
      await wait(400);
      const events = [];
      const native = new Native(helper, (event) => {
        if (event.event === 'visibleWords') events.push(event);
      });
      const store = new Store(path.join(dir, mode));
      const reader = new ReadingSession(store, native);
      try {
        const candidate = await reader.browse(bundle);
        assert.equal(candidate?.bundleId, id);
        const visibleWordApps = await reader.select([id]);
        const settings = { ...store.data.settings, visibleWordApps, learnVisibleWords: true };
        reader.validate(settings);
        store.data.settings = settings;
        const focused = async () => {
          const target = await native.request('context', { capture: false });
          assert.equal(target.pid, child.pid, 'Synthetic article lost focus');
          assert.equal(target.bundleId, id);
          assert.ok(target.trusted);
        };
        await focused();
        await reader.configure();
        assert.equal(reader.status, 'on');
        await wait(2100);
        await focused();
        if (['article', 'middle', 'scrolled'].includes(mode)) {
          assert.equal(events.length, 1, 'No passive sample from the local desktop ' + mode);
          const [event] = events;
          assert.equal(event.bundleId, id);
          assert.ok(
            event.terms.includes('RSiena') && event.terms.includes('GWESP'),
            'Expected visible technical terms',
          );
          assert.ok(!event.terms.some((t) => /HiddenCandidate|OffscreenCandidate|ConfidentialDraft/.test(t)));
          await reader.receive(event);
          assert.ok(store.reading.rows.size >= 2);
          assert.ok([...store.reading.rows.values()].every((r) => !r.term));
          console.log(
            'PASS local app discovery, explicit permission, passive article and hashed counts',
            mode,
          );
        } else {
          assert.equal(events.length, 0, mode + ' should block passive reading');
          console.log('PASS blocked passive reading', mode);
        }
      } finally {
        reader.stop();
        native.close();
      }
    }
  } finally {
    if (child?.connected) child.send('quit');
    if (done) {
      const timer = setTimeout(() => child.kill(), 1200);
      await done;
      clearTimeout(timer);
    }
    await fs.rm(dir, { recursive: true, force: true });
  }
}
