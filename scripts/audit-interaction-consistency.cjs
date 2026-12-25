const desktop = require('../tests/desktop.cjs');
desktop(
  'history panes, navigation, Fn and custom bindings, status prompts and permission fallback',
  async ({
    state,
    overrides,
    assert,
    js,
    q,
    all,
    text,
    exists,
    value,
    click,
    key,
    refresh,
    called,
    emit,
    wait,
    until,
    audit,
  }) => {
    const bounds = (selector) => js(
      `(()=>{ const { left, right, top, bottom, width, height } = ${q(selector)}.getBoundingClientRect();
        return { left, right, top, bottom, width, height }; })()`,
    );
    const keys = (selector) =>
      js(all(selector) + ".map(el=>[...el.querySelectorAll('kbd')].map(k=>k.textContent).join('+'))");
    const hot = ['Fn', 'Fn+Left Shift', 'Fn+Space'];
    const size = await js('({width: innerWidth, height: innerHeight})');
    const inbox = await bounds('.history-inbox');
    const detail = await bounds('.history-reading');
    assert.equal(inbox.left, 0);
    assert.equal(inbox.top, 0);
    assert.equal(inbox.height, size.height);
    assert.ok(inbox.width >= 285 && inbox.width <= 350);
    assert.equal(detail.left, inbox.right);
    assert.equal(detail.right, size.width);
    assert.ok((await bounds('#libraryNav')).bottom <= (await bounds('#historySearch')).top);
    assert.ok((await bounds('#historySearch')).bottom <= (await bounds('#historyList')).top);
    assert.equal((await bounds('#historyDock')).bottom, inbox.bottom);
    assert.ok((await bounds('.history-toolbar')).bottom <= (await bounds('#historyDocument')).top);
    assert.ok((await bounds('#historyText')).bottom <= (await bounds('.history-actions')).top);
    assert.equal(await exists('.history-toolbar [data-mode], #recordModes, .history-toolbar kbd'), false);
    await click('#historyMore');
    assert.deepEqual(await js(all('#menu [data-record] small') + '.map(el=>el.textContent)'), hot);
    await click('#menu [data-record=translate]');
    assert.equal(called('record').at(-1).args[0], 'translate');
    await click('#cancelButton');
    await audit();
    await click('[data-page=dictionary]');
    const first = await bounds('.word');
    const second = await bounds('.word + .word');
    assert.equal(first.left, second.left);
    assert.ok(second.top >= first.bottom);
    assert.deepEqual(await bounds('.history-reading'), detail);
    assert.ok((await bounds('#newWord')).bottom <= (await bounds('#dictionaryList')).top);
    assert.equal(await text('[data-word=d2] .word-aliases'), 'Key note');
    for (const [id, source] of [['d1', 'Auto'], ['d2', 'Manual']]) {
      await click('[data-edit-word=' + id + ']');
      assert.equal(await text('#wordForm small'), source);
      await click('#cancelWord');
    }
    await click('#newWord');
    const editor = await bounds('#wordForm');
    assert.ok(editor.width > 0 && editor.height > 0);
    assert.ok(editor.left >= 0 && editor.top >= 0 && editor.right <= inbox.right && editor.bottom <= size.height);
    await click('#cancelWord');
    await click('[data-page=home]');
    assert.deepEqual(await bounds('.history-reading'), detail);
    assert.equal(await text('#home h2'), 'Last 7 days');
    assert.equal(await js(all('#weekBars button') + '.length'), 7);
    assert.equal(await js(q('#statsDetails') + '.hidden'), true);
    await click('#statsMore');
    assert.equal(await js(all('.metrics>.stat') + '.length'), 4);
    assert.equal(await js(all('.streaks>.stat') + '.length'), 3);
    assert.ok((await bounds('.metrics')).bottom <= (await bounds('#calendar')).top);
    assert.ok((await bounds('#calendar')).bottom <= (await bounds('#personalization')).top);
    assert.equal(await exists('#home .shortcut-list, #home [data-mode]'), false);
    assert.ok(await exists('#personalization + .insight-bottom'));
    await click('[data-page=settings]');
    const settings = await bounds('#settings');
    assert.equal(settings.width, size.width);
    assert.equal(settings.height, size.height);
    assert.equal((await bounds('.pref-sidebar')).right, (await bounds('.pref-main')).left);
    await click('[data-pref=keys]');
    assert.deepEqual(await keys('.shortcut-row [data-key]'), hot);
    await click('[data-remove-shortcut=ask][data-index="-1"]');
    assert.deepEqual(state.settings.removedShortcuts, ['ask']);
    assert.equal(await exists('.shortcut-row [data-key=ask]'), false);
    assert.equal(await text('#shortcut'), 'Fn');
    await click('[data-restore-key=ask]');
    assert.deepEqual(await keys('.shortcut-row [data-key]'), hot);
    await click('#fnKey');
    const custom = ['Control+Option+Space', 'Control+Option+T', 'Control+Option+A'];
    assert.deepEqual(await keys('.shortcut-row [data-key]'), custom);
    await click('#shortcut');
    await key('KeyK', 'k', { metaKey: true, shiftKey: true });
    custom[0] = 'Shift+Command+K';
    await click('#fnKey');
    assert.deepEqual(await keys('.shortcut-row [data-key]'), hot);
    await click('#fnKey');
    assert.deepEqual(await keys('.shortcut-row [data-key]'), custom);
    await click('#fnKey');
    await click('#closeSettings');
    await emit({ phase: 'recording', mode: 'translate' });
    assert.equal(await text('#shortcutHint'), 'Fn · Esc');
    await emit({ phase: 'done', mode: 'translate', text: 'Test', pasted: true, verified: true });
    assert.equal(
      await js(
        "document.querySelector('.quick-result').hidden && document.querySelector('#recordingStrip').hidden",
      ),
      true,
    );
    assert.equal(await text('#resultText'), '');
    await emit({ phase: 'done', mode: 'translate', text: 'Recoverable', pasted: true, verified: false });
    assert.equal(await js("document.querySelector('.quick-result').hidden"), false);
    assert.equal(await text('#resultText'), 'Recoverable');
    await emit({ phase: 'idle' });
    state.microphone = 'denied';
    await refresh();
    assert.match(await text('#quickIssue'), /Allow microphone access/);
    assert.doesNotMatch(await text('#quickIssue'), /OpenAI/);
    await click('#quickIssue button');
    assert.equal(state.microphone, 'granted');
    const retryCount = called('retryFn').length;
    state.fnActive = false;
    state.accessibility = false;
    await refresh();
    assert.match(await text('#quickIssue'), /Allow Accessibility/);
    await click('#quickIssue button');
    await until(q('#quickIssue') + '.hidden');
    assert.equal(state.fnActive, true);
    await refresh();
    assert.equal(called('retryFn').length, retryCount + 1);
    state.fnActive = false;
    await refresh();
    assert.equal(await js(q('#quickIssue') + '.hidden'), false);
    await click('#quickIssue button');
    await click('#retryFn');
    await click('#closeSettings');
    assert.equal(state.fnActive, true);
    assert.equal(await js(q('#quickIssue') + '.hidden'), true);
    await click('[data-page=history]');
    const beforeSetup = called('record').length;
    state.hasKey = false;
    await refresh();
    await click('#historyMore');
    await click('#menu [data-record=dictate]');
    assert.equal(await js(q('#setupDialog') + '.open'), true);
    assert.equal(called('record').length, beforeSetup);
    await click('#setupLater');
    state.hasKey = true;
    state.settings.textProvider = 'chatgpt';
    await refresh();
    await click('#historyMore');
    await click('#menu [data-record=translate]');
    assert.equal(await text('#preferencesTitle'), 'Connections');
    await click('#closeSettings');
    await click('#historyMore');
    await click('#menu [data-record=dictate]');
    assert.equal(called('record').length, beforeSetup + 1);
    await emit({ phase: 'refining', finalizing: true });
    assert.equal(await js(q('#cancelButton') + '.disabled'), true);
    await emit({ phase: 'error', error: 'Test transcription failed' });
    assert.match(await text('#quickIssue'), /Test transcription failed/);
    await audit();
  },
);
