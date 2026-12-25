const desktop = require('../tests/desktop.cjs');
desktop(
  'History, transcript comparison, insights, shortcuts, Ask, corrections, export and dictionary import',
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
    event,
    refresh,
    submit,
    cancel,
    called,
    emit,
    wait,
    until,
    audit,
  }) => {
    const filter = async (name, value) => {
      await click(name === 'history' ? '#historyFilter' : '#wordOptions');
      await click('#menu [data-filter=' + value + ']');
    };
    await audit();
    assert.equal(await js(q('#history') + '.hidden'), false);
    assert.equal(await js(all('[data-entry]') + '.length'), state.history.length);
    const selected = () => js(q('#historyList [aria-current="true"]') + '?.dataset.entry');
    assert.equal(await selected(), 'h0');
    assert.equal(await text('#historyText'), 'Sample transcript 0');
    await click('[data-entry=h1]');
    assert.equal(await selected(), 'h1');
    assert.equal(await text('#historyText'), state.history[1].text);
    await click('#historyDocument [data-tab=raw]');
    assert.equal(await text('#historyText'), 'Raw 1');
    await click('[data-entry=h2]');
    assert.equal(await selected(), 'h2');
    assert.equal(await text('#historyText'), 'Four.');
    await click('#historyDocument [data-tab=both]');
    assert.equal(await text('.dictation-compare section:first-child p'), 'Two plus two?');
    assert.equal(await text('.dictation-compare section:last-child p'), 'Four.');
    await filter('history', 'translate');
    assert.equal(await js(all('[data-entry]') + '.length'), 1);
    assert.equal(await selected(), 'h1');
    await filter('history', 'all');
    await click('[data-page=home]');
    assert.equal(await text('#home h2'), 'Last 7 days');
    await click('#statsMore');
    await click('#share');
    await submit();
    assert.match(called('copy').at(-1).args[0], /Words dictated/);
    assert.doesNotMatch(called('copy').at(-1).args[0], /Sample transcript/);
    await click('#popular');
    await click('#modalClose');
    await click('#report');
    await submit();
    await until(q('#settings') + '.open');
    assert.equal(await text('#preferencesTitle'), 'Writing & learning');
    await click('#closeSettings');
    const recent = state.history.at(-1).createdAt;
    state.history.at(-1).createdAt = new Date(Date.now() - 120 * 86400000).toISOString();
    await refresh();
    await click('#earlier');
    await click('#later');
    await click('#calendar button[data-day]:not(:disabled):not(.level-0)');
    assert.ok(await exists('#dayEntries [data-preview]'));
    state.history.at(-1).createdAt = recent;
    await refresh();
    await click('[data-page=history]');
    await click('#historyMore');
    await click('#menu [data-record=ask]');
    assert.equal(called('record').at(-1).args[0], 'ask');
    await click('#recordButton');
    assert.equal(called('stop').length, 1);
    await click('#historyMore');
    assert.equal(await js(q('#menu [data-record=ask]') + '.disabled'), true);
    await key('Escape', 'Escape');
    await click('#cancelButton');
    assert.equal(called('cancel').length, 1);
    await emit({ phase: 'done', text: 'A sample answer', answer: true });
    await click('#copyResult');
    assert.equal(called('copy').at(-1).args[0], 'A sample answer');
    await audit();
    await filter('history', 'ask');
    assert.equal(await js(all('[data-entry]') + '.length'), 1);
    await click('[data-history=copy]');
    assert.equal(called('copy').at(-1).args[0], 'Four.');
    await filter('history', 'all');
    await key('KeyF', 'f', { metaKey: true });
    assert.equal(await js('document.activeElement.id'), 'historySearch');
    state.history[1].appName = 'Sample editor';
    await refresh();
    await field('#historySearch', 'sample editor');
    assert.equal(await selected(), 'h1');
    assert.equal(await js(all('[data-entry]') + '.length'), 1);
    await field('#historySearch', 'Raw 3');
    assert.equal(await selected(), 'h3');
    assert.equal(await text('#historyText'), 'Sample transcript 3');
    await field('#historySearch', 'no matching transcript');
    assert.equal(await js(all('[data-entry]') + '.length'), 0);
    assert.equal(await exists('#historyText'), false);
    assert.equal(await js(q('#historyEntryMore') + '.disabled'), true);
    await field('#historySearch', 'sample transcript 0');
    assert.equal(await js(all('[data-entry]') + '.length'), 1);
    assert.equal(await selected(), 'h0');
    state.history[0].contextOutcome = 'applied';
    state.history[0].editing = 'organize';
    await refresh();
    await click('#historyEntryMore');
    await click('#menu [data-history=original]');
    assert.equal(await text('.dictation-compare section:first-child p'), 'Raw 0');
    assert.equal(await text('.dictation-compare section:last-child p'), 'Sample transcript 0');
    assert.equal(await text('.dictation-compare section:last-child h3'), 'Organized text');
    assert.match(await text('.context-outcome'), /Screen context helped/);
    await audit();
    await click('#historyDocument [data-tab=raw]');
    await click('#historyDocument [data-history=copy]');
    assert.equal(called('copy').at(-1).args[0], 'Raw 0');
    await click('#historyDocument [data-tab=final]');
    await click('#historyDocument [data-history=word]');
    assert.ok(await exists('#newTerm'));
    await click('#cancelWord');
    await click('[data-page=history]');
    await click('[data-history=edit]');
    assert.match(await text('#modal'), /Saved on this device/);
    await field('#revision', 'Edited');
    await refresh();
    assert.equal(await value('#revision'), 'Edited');
    await cancel();
    state.settings.dictationContext = true;
    await refresh();
    await click('[data-history=edit]');
    assert.match(await text('#modal'), /text model may receive matching word corrections/);
    assert.equal(await value('#revision'), 'Edited');
    await submit();
    assert.equal(state.history[0].text, 'Edited');
    await key('KeyF', 'f', { metaKey: true });
    await key('Escape', 'Escape');
    assert.equal(await value('#historySearch'), '');
    assert.equal(await js(all('[data-entry]') + '.length'), 10);
    assert.equal(await selected(), 'h0');
    assert.equal(await text('#historyText'), 'Edited');
    const more = () => click('#historyEntryMore');
    await more();
    await click('#menu [data-history=audio]');
    assert.equal(called('historyAudio').at(-1).args[0], 'h0');
    await more();
    await click('#menu [data-history=retry]');
    assert.equal(called('historyRetry').at(-1).args[0], 'h0');
    await more();
    await click('#menu [data-history=delete]');
    await cancel();
    assert.equal(state.history.length, 10);
    await more();
    await click('#menu [data-history=delete]');
    await submit();
    assert.equal(state.history.length, 9);
    await click('#historyMore');
    await click('#exportHistory');
    assert.equal(called('historyExport').length, 1);
    await click('#historyMore');
    await click('#deleteAllHistory');
    await cancel();
    await click('[data-page=settings]');
    await click('[data-pref=access]');
    await select('#prefRetentionDays', '-1');
    await cancel();
    assert.equal(state.settings.retentionDays, 0);
    assert.equal(await value('#prefRetentionDays'), '0');
    await select('#prefRetentionDays', '7');
    assert.equal(state.settings.retentionDays, 7);
    await click('#closeSettings');
    await click('[data-page=dictionary]');
    await audit();
    await filter('dictionary', 'auto');
    assert.equal(await js(all('.word') + '.length'), 2);
    await filter('dictionary', 'manual');
    assert.equal(await js(all('.word') + '.length'), 4);
    await click('#newWord');
    await field('#newTerm', 'OpenAI');
    await click('#saveWord');
    assert.match(await text('#wordError'), /already/);
    await field('#newTerm', 'New term');
    await refresh();
    assert.equal(await value('#newTerm'), 'New term');
    await click('#saveWord');
    assert.equal(state.dictionary.at(-1).term, 'New term');
    assert.equal(await js(all('.word') + '.length'), 7);
    await click('[data-edit-word=d2]');
    await field('#newTerm', 'Draft');
    await click('#cancelWord');
    await cancel();
    assert.equal(await value('#newTerm'), 'Draft');
    await click('#cancelWord');
    await submit();
    assert.equal(state.dictionary[2].term, 'Keynote');
    await click('[data-edit-word=d2]');
    await field('#newAliases', 'Key note | Power');
    await click('#saveWord');
    assert.deepEqual(state.dictionary[2].aliases, ['Key note', 'Power']);
    await key('KeyF', 'f', { metaKey: true });
    assert.equal(await js('document.activeElement.id'), 'dictionarySearch');
    await field('#dictionarySearch', 'Power');
    assert.equal(await js(all('.word') + '.length'), 1);
    await field('#dictionarySearch', 'Git');
    await click('#wordOptions');
    await click('#selectWords');
    await click('[data-check=d3]');
    await click('#checkAll');
    assert.equal(await js(all('[data-check]:checked') + '.length'), 3);
    await click('#removeSelected');
    await cancel();
    assert.equal(state.dictionary.length, 7);
    await field('#dictionarySearch', 'Gitea');
    await click('#removeSelected');
    await submit();
    assert.equal(state.dictionary.length, 6);
    assert.ok(state.dictionary.some((w) => w.term === 'GitHub'));
    await field('#dictionarySearch', '');
    await click('#newWord');
    await click('#importDictionary');
    assert.equal(state.dictionary.at(-1).term, 'Imported');
    await click('#wordOptions');
    await click('#exportDictionary');
    assert.equal(called('dictionaryExport').length, 1);
    await click('[data-edit-word=d0]');
    await click('[data-delete-word=d0]');
    await cancel();
    await click('#cancelWord');
    assert.equal(state.dictionary.length, 7);
    state.frequentWords = [
      { id: 'fw1', source: 'frequent', term: 'ByteWeave', apps: ['Slack'], count: 5 },
      { id: 'fw2', source: 'correction', term: 'HTML', apps: ['Notes'], count: 1 },
      { id: 'fw3', source: 'saved', term: 'GitHub', apps: ['Notes'], count: 3, savedId: 'd3' },
    ];
    await refresh();
    await filter('dictionary', 'frequent');
    await audit();
    assert.equal(await js(all('[data-frequent]') + '.length'), 3);
    assert.match(await text('[data-frequent=fw1]'), /Slack/);
    assert.match(await text('[data-frequent=fw1]'), /5/);
    await key('KeyF', 'f', { metaKey: true });
    assert.equal(await js('document.activeElement.id'), 'dictionarySearch');
    await field('#dictionarySearch', 'Byte');
    assert.equal(await js(all('[data-frequent]') + '.length'), 1);
    await field('#dictionarySearch', '');
    await click('[data-forget=fw2]');
    await cancel();
    assert.equal(called('forgetFrequent').length, 0);
    await click('[data-forget=fw2]');
    await submit();
    assert.equal(called('forgetFrequent').length, 1);
    assert.equal(await exists('[data-frequent=fw2]'), false);
    await click('[data-save-word=fw1]');
    assert.equal(state.dictionary.at(-1).term, 'ByteWeave');
    assert.ok(await exists('[data-frequent=fw1] [data-edit-saved]'));
    await click('[data-frequent=fw3] [data-edit-saved]');
    assert.equal(await value('#newTerm'), 'GitHub');
    await click('#cancelWord');
    await filter('dictionary', 'all');
    await key('Digit2', '2', { metaKey: true });
    await click('#historyMore');
    await click('#deleteAllHistory');
    await submit();
    assert.equal(state.history.length, 0);
    await audit();
  },
);
