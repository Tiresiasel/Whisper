const desktop = require('../tests/desktop.cjs');
desktop(
  'races, playback, drafts, app preferences, permission recovery, clipping and translations',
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
    field,
    select,
    key,
    refresh,
    submit,
    cancel,
    called,
    emit,
    wait,
    until,
    audit,
    size,
  }) => {
    await js(
      `window.plays=[];window.pauses=0;window.Audio=class{
        constructor(url){this.src=url;this.duration=6;this.readyState=1;this.currentTime=0;this.paused=true}
        play(){this.paused=false;plays.push(this);return Promise.resolve()}
        pause(){this.paused=true;pauses++}
      };undefined`,
    );
    assert.equal(await js(q('#history') + '.hidden'), false);
    let resolve;
    overrides.historyPlayback = () => new Promise((r) => (resolve = r));
    const play = async (id) => {
      await click('[data-entry=' + id + ']');
      await click('#historyEntryMore');
      await click('#menu [data-history=play]');
    };
    await play('h0');
    await click('[data-page=home]');
    resolve([1]);
    await wait(60);
    assert.equal(await js('plays.length'), 0);
    delete overrides.historyPlayback;
    await click('[data-page=history]');
    await play('h1');
    await js('window.lateError = plays[0].onerror;undefined');
    await play('h2');
    assert.equal(await js('plays.length'), 2);
    const paused = await js('pauses');
    await js('lateError()');
    assert.equal(await js('pauses'), paused);
    assert.ok(await exists('[data-entry=h2][aria-current=true]'));
    assert.ok(await exists('#historyPlay .i-pause'));
    await field('#historySeek', 3);
    assert.equal(await js('plays[1].currentTime'), 3);
    assert.equal(await text('#historyElapsed'), '00:03');
    await click('#historyPlay');
    assert.ok(await exists('#historyPlay .i-play'));
    assert.equal(await js('pauses'), paused + 1);
    await click('#historyPlay');
    assert.equal(await js('plays[1]===plays[2]'), true);
    assert.equal(called('historyPlayback').length, 3);
    await click('[data-page=dictionary]');
    assert.equal(await js('pauses'), paused + 2);
    await click('#newWord');
    overrides.dictionaryImport = () => {
      throw Error('Invalid CSV');
    };
    await field('#newTerm', 'Keep draft');
    await click('#importDictionary');
    assert.match(await text('#wordError'), /CSV/);
    assert.equal(await value('#newTerm'), 'Keep draft');
    await click('#cancelWord');
    await submit();
    state.dictionary.push({ id: 'literal', term: '<img src=x onerror="throw Error()">', aliases: [] });
    await refresh();
    assert.equal(await exists('#dictionaryList img'), false);
    await click('[data-page=settings]');
    await click('[data-pref=personalization]');
    await click('#editStyle');
    await click('#w-advanced');
    await field('#w-prompt', 'Preserve on failure');
    assert.deepEqual(called('settingsDraft').at(-1).args, [true]);
    state.settings.targetLanguage = 'French';
    await refresh();
    assert.equal(await value('#w-prompt'), 'Preserve on failure');
    await click('#w-keep');
    overrides.saveWriting = () => { throw Error('Simulated disk failure'); };
    await click('#w-save');
    assert.match(await text('.w-error'), /disk failure/);
    await click('#w-advanced');
    assert.equal(await value('#w-prompt'), 'Preserve on failure');
    await click('#w-allstyles');
    delete overrides.saveWriting;
    await click('#w-save');
    assert.equal(state.writing.general.prompt, 'Preserve on failure');
    await wait();
    assert.deepEqual(called('settingsDraft').at(-1).args, [false]);
    await click('#w-exit');
    await click('#editAppStyles');
    await click('#w-add');
    await click('#w-advanced');
    await field('#w-prompt', 'Clear email\nSecond line');
    await click('#w-add');
    assert.equal(await js(all('[data-wto="com.apple.mail"]') + '.length'), 1);
    assert.match(await value('#w-prompt'), /Second line/);
    await click('#w-keep');
    await click('#w-save');
    assert.equal(state.writing.apps['com.apple.mail'].prompt, 'Clear email\nSecond line');
    await click('#w-reset');
    await click('#w-stay');
    assert.equal(state.writing.apps['com.apple.mail'].prompt, 'Clear email\nSecond line');
    await click('#w-exit');
    await click('#editAppStyles');
    await click('[data-wto="com.apple.mail"]');
    await click('#w-reset');
    await click('#w-confirm');
    assert.deepEqual(state.writing.apps, {});
    await click('#w-exit');
    await click('[data-pref=keys]');
    await click('#fnKey');
    state.accessibility = false;
    await refresh();
    await click('#fnKey');
    assert.equal(state.settings.fnKey, false);
    assert.match(await text('#modalTitle'), /Accessibility/);
    await cancel();
    await click('[data-pref=account]');
    await click('[data-grant=accessibility]');
    assert.equal(state.accessibility, true);
    await click('[data-pref=keys]');
    await click('#fnKey');
    assert.equal(state.settings.fnKey, true);
    await click('#shortcut');
    await key('Escape', 'Escape');
    assert.equal(await js(q('#settings') + '.open'), true);
    await click('[data-pref=audio]');
    await click('#testMic');
    await until(q('#testMic') + ".getAttribute('aria-pressed')==='true'");
    await js('window.dispatchEvent(new Event("blur"))');
    await wait();
    assert.equal(await js(q('#testMic') + ".getAttribute('aria-pressed')"), 'false');
    await click('#closeSettings');
    state.history[0].error = 'A'.repeat(410);
    state.history[1].text = 'wide'.repeat(100);
    state.dictionary.push({ id: 'long', term: 'Wide'.repeat(112), aliases: [] });
    await refresh();
    for (const [w, h] of [
      [780, 540],
      [850, 640],
      [1100, 780],
      [1728, 1084],
    ]) {
      await size(w, h);
      for (const language of ['zh', 'en']) {
        state.settings.interfaceLanguage = language;
        state.settings.theme = language === 'zh' ? 'light' : 'dark';
        await refresh();
        for (const page of ['home', 'history', 'dictionary']) {
          await click('[data-page=' + page + ']');
          await audit();
          if (page === 'history') {
            await click('[data-entry=h0]');
            assert.equal(await text('.history-failure .error'), state.history[0].error);
            assert.ok(await exists('#historyDocument [data-history=retry]'));
            await audit();
            await click('[data-entry=h1]');
            assert.equal(await text('#historyText'), state.history[1].text);
            await click('#historyDocument [data-tab=both]');
            await audit();
            assert.equal(await js(q('#historyText') + '.scrollWidth <= ' + q('#historyText') + '.clientWidth + 2'), true);
          }
          if (page === 'dictionary') {
            await key('KeyF', 'f', { metaKey: true });
            assert.equal(await js('document.activeElement.id'), 'dictionarySearch');
            await audit();
          }
          if (page === 'home') {
            if (await js(q('#statsDetails') + '.hidden')) await click('#statsMore');
            await audit();
            await click('#statsMore');
          }
        }
        await click('[data-page=settings]');
        for (const tab of ['settings', 'keys', 'audio', 'models', 'personalization', 'access', 'account', 'help']) {
          await click('[data-pref=' + tab + ']');
          await audit();
        }
        await click('[data-pref=audio]');
        await click('#targets');
        await audit();
        await cancel();
        await click('#closeSettings');
      }
    }
  },
);
