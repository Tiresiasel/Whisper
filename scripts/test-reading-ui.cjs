const desktop = require('../tests/desktop.cjs');
desktop(
  'screen context permissions and independent reading vocabulary controls',
  async ({
    state,
    overrides,
    assert,
    js,
    q,
    all,
    text,
    exists,
    click,
    audit,
    field,
    submit,
    cancel,
    refresh,
    called,
  }) => {
    await click('[data-page=settings]');
    await click('[data-pref=keys]');
    assert.equal(await exists('#keyboardSettings'), false);
    state.fnSwitchesInput = true;
    await refresh();
    assert.equal(await exists('#keyboardSettings'), true, 'conflict guidance is missing');
    await click('#keyboardSettings');
    assert.equal(called('keyboardSettings').length, 1);
    state.fnSwitchesInput = false;
    await refresh();
    assert.equal(await exists('#keyboardSettings'), false, 'stale conflict guidance');
    await click('[data-pref=personalization]');
    assert.match(await text('#preferenceBody'), /Only on this Mac/);
    assert.equal(await js(q('#screenContext') + '.checked'), false);
    state.accessibility = false;
    await refresh();
    await click('#screenContext');
    assert.equal(await js(q('#screenContext') + '.checked'), false);
    assert.equal(state.settings.screenContext, false);
    assert.match(await text('#modal'), /Accessibility.*screen context/);
    await submit();
    await refresh();
    assert.equal(state.settings.screenContext, false, 'granting access should not enable context');
    await click('#screenContext');
    assert.equal(state.settings.screenContext, true);
    assert.equal(state.settings.learnVisibleWords, false);
    state.accessibility = false;
    await refresh();
    assert.match(await text('#preferenceBody'), /Screen context paused/);
    await click('[data-grant=accessibility]');
    assert.doesNotMatch(await text('#preferenceBody'), /Screen context paused/);
    await click('#editMemory');
    await field('#alwaysWords', 'ByteWeave, 林晓舟\nbyteweave');
    await submit();
    assert.deepEqual(state.settings.alwaysWords, ['ByteWeave', '林晓舟']);
    await click('#editMemory');
    assert.equal(await js(q('#alwaysWords') + '.value'), 'ByteWeave\n林晓舟');
    await field('#alwaysWords', 'sk-' + 'test-synthetic-never-save');
    await submit();
    assert.match(await text('#modalError'), /private|credential/i);
    await cancel();
    assert.deepEqual(state.settings.alwaysWords, ['ByteWeave', '林晓舟']);
    state.personalMemory = { edits: 5, acronyms: true, rules: ['space', 'bullets'] };
    await refresh();
    await click('#editMemory');
    assert.match(await text('#modal'), /5 edits/);
    assert.match(await text('#modal'), /acronyms/i);
    await audit();
    await field('#alwaysWords', '');
    await submit();
    assert.deepEqual(state.settings.alwaysWords, []);
    assert.equal(state.settings.learnVisibleWords, false);
    await click('#goAccess');
    assert.equal(await text('#preferencesTitle'), 'Access & storage');
    assert.equal(await js(q('#learnVisibleWords') + '.disabled'), true);
    const reader = { bundleId: 'org.example.reader', name: 'Reader & Charts' };
    overrides.installedReadingApps = () => [reader];
    overrides.chooseReadingApp = (ids) => {
      assert.deepEqual(ids, [reader.bundleId]);
      return [reader];
    };
    await click('#chooseReadingApp');
    await click('[data-install-id]');
    await cancel();
    assert.deepEqual(state.settings.visibleWordApps, []);
    assert.equal(called('chooseReadingApp').length, 0);
    await click('#chooseReadingApp');
    await click('[data-install-id]');
    await submit();
    assert.equal(state.settings.visibleWordApps.length, 1);
    assert.equal(state.settings.learnVisibleWords, false);
    assert.match(await text('#preferenceBody'), /Reader & Charts/);
    await click('#chooseReadingApp');
    assert.equal(await exists('[data-install-id]'), false);
    await cancel();
    assert.equal(state.settings.visibleWordApps.length, 1);
    await click('#learnVisibleWords');
    assert.equal(state.settings.learnVisibleWords, true);
    await audit();
    assert.doesNotMatch(await text('#preferenceBody'), /go to OpenAI|send to OpenAI/);
    await click('#clearReadingWords');
    await cancel();
    assert.equal(called('clearReadingWords').length, 0);
    await click('#clearReadingWords');
    await submit();
    assert.equal(called('clearReadingWords').length, 1);
    await click('[data-reader="0"]');
    assert.equal(state.settings.visibleWordApps[0].enabled, false);
    assert.equal(state.settings.learnVisibleWords, true);
    assert.equal(await js(q('[data-reader="0"]') + '.checked'), false);
    await click('[data-pref=personalization]');
    await click('#learnFrequentWords');
    assert.equal(state.settings.learnVisibleWords, false);
    assert.equal(await js(q('#screenContext') + '.checked'), true);
    await click('#screenContext');
    assert.equal(state.settings.screenContext, false);
    await click('[data-pref=access]');
    assert.equal(await js(q('#learnVisibleWords') + '.disabled'), true);
    assert.equal(await js(q('[data-reader="0"]') + '.checked'), false);
    await click('[data-pref=personalization]');
    await click('#learnFrequentWords');
    await click('[data-pref=access]');
    await click('[data-reader="0"]');
    assert.equal(state.settings.learnVisibleWords, false);
    await click('#learnVisibleWords');
    await click('[data-remove-reader]');
    await cancel();
    assert.equal(state.settings.visibleWordApps.length, 1);
    await click('[data-remove-reader]');
    await submit();
    assert.equal(state.settings.learnVisibleWords, false);
    assert.equal(state.settings.visibleWordApps.length, 0);
    assert.equal(await js(q('#learnVisibleWords') + '.disabled'), true);
    await audit();
  },
);
