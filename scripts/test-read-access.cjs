const desktop = require('../tests/desktop.cjs');
const apps = ['Atlas', 'Reader', 'Notebook', 'Charts'].map((name) => ({
  name,
  bundleId: 'org.example.' + name.toLowerCase(),
}));
desktop(
  'per-app read access, discovery, rollback, rapid switches and bilingual layouts',
  async ({
    state,
    overrides,
    field,
    select,
    cancel,
    called,
    assert,
    js,
    q,
    text,
    click,
    refresh,
    submit,
    audit,
    size,
    wait,
    until,
    exists,
  }) => {
    Object.assign(state.settings, {
      visibleWordApps: structuredClone(apps),
      learnVisibleWords: true,
      screenContext: true,
      recordEdits: true,
      readingReviewUntil: Date.now() + 7 * 86400000,
    });
    await refresh();
    await click('[data-page=settings]');
    await click('[data-pref=access]');
    assert.equal(await text('#preferencesTitle'), 'Access & storage');
    assert.equal(await js(q('#prefRetentionDays') + '.value'), '0');
    await select('#prefRetentionDays', '-1');
    assert.match(await text('#modal'), /permanently deletes/);
    await cancel();
    assert.equal(state.settings.retentionDays, 0, 'cancelling must keep the stored history');
    assert.equal(await js(q('#prefRetentionDays') + '.value'), '0');
    await select('#prefRetentionDays', '30');
    assert.equal(state.settings.retentionDays, 30);
    assert.equal(await js(q('#keepAudio') + '.disabled'), false);
    const read = (i) => '[data-reader="' + i + '"]';
    assert.match(await text('#preferenceBody'), /Charts/);
    await js(q(read(0)) + '.click();' + q(read(2)) + '.click()');
    await until(q(read(0)) + '.checked===false && ' + q(read(2)) + '.checked===false');
    await wait(100);
    assert.deepEqual(
      state.settings.visibleWordApps.map((a) => a.enabled !== false),
      [false, true, false, true],
    );
    await click(read(0));
    overrides.settings = () => {
      throw Error('Not saved');
    };
    await click(read(2));
    assert.equal(await js(q(read(2)) + '.checked'), false);
    delete overrides.settings;
    await click('[data-remove-reader="2"]');
    await submit();
    assert.equal(state.settings.visibleWordApps.length, 3);
    const other = { name: 'Field & Lab', bundleId: 'org.example.field' };
    const extra = { name: 'Another App', bundleId: 'org.example.extra' };
    let installed = [...apps, other];
    overrides.installedReadingApps = () => installed;
    overrides.browseReadingApp = () => extra;
    overrides.chooseReadingApp = (ids) =>
      ids.map((id) => [...installed, extra].find((app) => app.bundleId === id));
    await click('#chooseReadingApp');
    assert.equal(await js('document.querySelectorAll("[data-install-id]").length'), 2);
    await field('#readerSearch', 'org.example.note');
    assert.match(await text('#installedReaders'), /Notebook/);
    assert.doesNotMatch(await text('#installedReaders'), /Field/);
    await click('[data-install-id]');
    await field('#readerSearch', 'field');
    await click('[data-install-id]');
    await click('#readerSelection');
    assert.equal(await js('document.querySelectorAll("[data-install-id]:checked").length'), 2);
    installed = apps;
    await click('#rescanReaders');
    assert.equal(await js('document.querySelectorAll("[data-install-id]:checked").length'), 1);
    await click('#browseReader');
    assert.equal(await js('document.querySelectorAll("[data-install-id]:checked").length'), 2);
    await submit();
    assert.deepEqual(called('chooseReadingApp').at(-1).args, [[apps[2].bundleId, extra.bundleId]]);
    assert.equal(state.settings.visibleWordApps.length, 5);
    assert.equal(state.settings.visibleWordApps[3].bundleId, apps[2].bundleId);
    assert.equal(state.settings.visibleWordApps[4].bundleId, extra.bundleId);
    overrides.installedReadingApps = () => {
      throw Error('Scan failed');
    };
    await click('#chooseReadingApp');
    assert.match(await text('#modalError'), /Scan failed/);
    assert.equal(await js(q('#modal [type=submit]') + '.disabled'), true);
    overrides.installedReadingApps = () => [other];
    await click('#rescanReaders');
    assert.match(await text('#installedReaders'), /Field & Lab/);
    await cancel();
    for (const lang of ['en', 'zh']) {
      for (const theme of ['light', 'dark']) {
        state.settings.interfaceLanguage = lang;
        state.settings.theme = theme;
        state.settings.visibleWordApps = structuredClone(apps);
        if (theme === 'dark') state.settings.visibleWordApps[1].enabled = false;
        await refresh();
        assert.equal(await text('#preferencesTitle'), lang === 'zh' ? '读取与存储' : 'Access & storage');
        assert.equal(await js(q('#prefRetentionDays') + '.value'), '30');
        await size(1120, 820);
        await audit();
        await click('#chooseReadingApp');
        await audit();
        await size(780, 540);
        await audit();
        await cancel();
        await audit();
      }
    }
    state.accessibility = false;
    await refresh();
    assert.match(await text('#preferenceBody'), /读取已暂停/);
    await click('[data-grant=accessibility]');
    assert.equal(state.accessibility, true);
  },
);
