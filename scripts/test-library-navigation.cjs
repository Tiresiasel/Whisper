const desktop = require('../tests/desktop.cjs');

desktop('Fixed reader and independent library views', async ({
  state, assert, js, q, text, value, click, field, refresh, wait, size, audit, key, called, until, overrides,
}) => {
  await size(850, 640);
  state.history[3].text = 'A long example.\n'.repeat(60);
  await refresh();
  await field('#historySearch', 'raw');
  await click('#historyList [data-entry=h3]');
  await click('[data-tab=both]');
  await field('#historySeek', 3);
  await js("document.querySelector('#historyText').scrollTop=124; document.querySelector('#historyList').scrollTop=90");
  const reader = () => js(`['.history-reading','.history-player','#historyText'].map(s=>{
    const el=document.querySelector(s);
    if(!el)return null;
    const {x,y,width,height}=el.getBoundingClientRect();
    return [x,y,width,height,el.scrollTop]
  })`);
  const original = await reader();
  const scroll = await js(q('#historyList')+'.scrollTop');
  assert.ok(scroll > 0 && original[2][4] > 0);
  for (const page of ['dictionary', 'home', 'dictionary', 'history']) {
    await click('[data-page='+page+']');
    assert.deepEqual(await reader(), original, 'Switching must not move or reset the reader');
    assert.equal(await text('#historyElapsed'), '00:03');
    assert.equal(await text('.dictation-compare section:first-child p'), 'Raw 3');
    await audit();
  }
  await wait(250);
  assert.equal(await js(q('#historyList')+'.scrollTop'), scroll);
  assert.equal(await value('#historySearch'), 'raw');
  assert.equal(await js(q('#historyList [aria-current=true]')+'.dataset.entry'), 'h3');

  state.history[3].text = '把 Risograph 的封面放到 Keynote。Mail，AI 和 C++。';
  state.history[3].transcript = 'Raw 3 · 原文里有 Key note。';
  state.history[4].transcript = 'Key note';
  state.history[4].text = 'Yesterday’s Keynote.';
  state.dictionary.push({ id:'d6', term:'AI', aliases:[] }, { id:'d7', term:'C++', aliases:[] });
  await refresh();
  await click('[data-page=dictionary]');
  assert.deepEqual(await js("[...document.querySelectorAll('#historyText mark')].map(m=>m.textContent)"),
    ['Key note', 'Keynote', 'AI', 'C++']);
  assert.equal(await text('#dictionaryList .term span'), 'Keynote');
  await click('[data-edit-word=d2]');
  assert.equal(await value('#newAliases'), 'Key note');
  assert.equal(await js(q('#modal') + '.open'), false);
  await field('#newAliases', 'Key note | Key notes');
  await click('#wordMentions [data-preview=h4]');
  assert.equal(await text('#historyText'), 'Yesterday’s Keynote.');
  await click('#returnToHistory');
  assert.equal(await text('.dictation-compare section:first-child p'), state.history[3].transcript);
  assert.equal(await text('#historyElapsed'), '00:03');
  await click('[data-page=history]');
  await click('[data-page=dictionary]');
  assert.equal(await value('#newAliases'), 'Key note | Key notes');
  await click('#saveWord');
  assert.deepEqual(state.dictionary[2].aliases, ['Key note', 'Key notes']);
  assert.equal(await text('.dictation-compare section:last-child p'), state.history[3].text);
  await click('[data-page=history]');

  const today = new Date();
  const ago = (count) => {
    const d = new Date(today);
    d.setDate(d.getDate() - count);
    if (count) d.setHours(12,0,0,0);
    return d.toISOString();
  };
  state.history[0].createdAt = ago(0);
  state.history[1].createdAt = ago(2);
  state.history[2].createdAt = ago(2);
  state.history[3].createdAt = ago(3);
  state.history[4].createdAt = ago(11);
  await refresh();
  await click('[data-page=home]');
  assert.equal(await js("document.querySelectorAll('#weekBars [data-day]').length"), 7);
  assert.equal(await js(q('#statsDetails') + '.hidden'), true);
  await click('#weekBars [data-day]:nth-child(5)');
  assert.equal(await text('.dictation-compare section:first-child p'), state.history[3].transcript);
  await click('#dayEntries [data-preview=h1]');
  assert.equal(await text('#historyText'), state.history[1].text);
  await key('Escape','Escape');
  assert.equal(await text('.dictation-compare section:first-child p'), state.history[3].transcript);
  assert.equal(await text('#historyElapsed'), '00:03');
  await click('#priorWeek');
  await click('#weekBars [data-day]:nth-child(3)');
  await click('#dayEntries [data-preview=h4]');
  assert.equal(await text('#historyText'), state.history[4].text);
  await click('[data-page=history]');
  assert.equal(await text('.dictation-compare section:first-child p'), state.history[3].transcript);
  assert.equal(await value('#historySearch'), 'raw');
  await click('[data-page=home]');
  assert.ok(await js(q('#dayEntries [data-preview=h4]') + '?.isConnected'));
  await click('#statsMore');
  assert.equal(await js(q('#statsDetails') + '.hidden'), false);
  await audit();

  await click('[data-page=history]');
  await click('[data-tab=final]');
  await js(`(()=>{
    const node = document.querySelector('#historyText .transcript');
    const selection = window.getSelection();
    selection.setBaseAndExtent(node.firstChild, 2, node.firstChild, 11);
    node.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button:0 }));
  })()`);
  await until("!!document.querySelector('#selectionAction:popover-open')");
  await click('#selectionAction');
  assert.equal(await value('#newTerm'), 'Risograph');
  assert.equal(await js(q('#nav-dictionary') + '.ariaPressed'), 'true');
  await field('#newAliases', 'Riso graph');
  overrides.dictionaryAdd = () => { throw Error('Synthetic save failure'); };
  await click('#saveWord');
  assert.match(await text('#wordError'), /Synthetic save failure/);
  await click('[data-page=home]');
  state.settings.theme = 'light';
  await refresh();
  await click('[data-page=dictionary]');
  assert.equal(await value('#newAliases'), 'Riso graph');
  assert.equal(called('settingsDraft').at(-1).args[0], true);
  delete overrides.dictionaryAdd;
  await click('#saveWord');
  assert.equal(state.dictionary.at(-1).term, 'Risograph');
  assert.deepEqual(state.dictionary.at(-1).aliases, ['Riso graph']);
  assert.equal(await text('#historyText'), state.history[3].text);
  assert.equal(called('settingsDraft').at(-1).args[0], false);
  await click('#historyText mark[data-match=d2]');
  assert.equal(await value('#newTerm'), 'Keynote');
  await click('#cancelWord');

  // The waveform must come from a user-requested playback, not opening a
  // transcript or looking at an unrelated view.
  assert.equal(called('historyPlayback').length, 0);
  const { encodeWav } = await import('../renderer/wav.js');
  const samples = new Float32Array(16000);
  samples.fill(0.7, 8000, 12000);
  overrides.historyPlayback = () => new Uint8Array(encodeWav([samples], 16000));
  await js(`window.Audio=class{
    constructor(url){this.src=url;this.duration=1;this.readyState=1;this.paused=true}
    play(){this.paused=false;return Promise.resolve()}
    pause(){this.paused=true}
  };undefined`);
  await click('#historyPlay');
  await until('!!document.querySelector("#historyWave:not([hidden])")');
  const peaks = await js("[...document.querySelectorAll('#historyWave i')].map(bar=>bar.offsetHeight)");
  assert.ok(peaks.length >= 40 && peaks[0] < peaks[Math.floor(peaks.length*.6)]);
  await field('#historySeek', .55);
  await click('[data-page=home]');
  await click('[data-page=history]');
  assert.equal(await value('#historySeek'), '0.55');
  assert.equal(called('historyPlayback').length, 1);
  await click('#historyList [data-entry=h1]');
  assert.ok(await js("!document.querySelector('#historyWave:not([hidden])')"));

  // Browsing outside a filter must be reversible, even if that entry is
  // removed or a background retention change clears the list.
  state.history[1].text = 'First line\n'.repeat(45);
  await refresh();
  await js("document.querySelector('#historyText').scrollTop=105");
  await click('[data-page=home]');
  if (!(await js(q('#statsDetails') + '.hidden'))) await click('#statsMore');
  await click('#dayEntries [data-preview=h4]');
  await click('#historyEntryMore');
  await click('#menu [data-history=delete]');
  await click('#modal [type=submit]');
  await until("document.querySelector('#returnToHistory').hidden");
  assert.equal(await js(q('#historyText')+'.scrollTop'), 105);
  assert.equal(await js("document.querySelector('#dayEntries [data-preview=h4]')"), null);
  await click('[data-page=history]');
  assert.equal(await js(q('#historyList [aria-current=true]')+'.dataset.entry'), 'h1');
  state.history = [];
  state.settings.retentionDays = -1;
  await refresh();
  await click('[data-page=home]');
  assert.match(await text('#dayEntries'), /off/);
  assert.equal(await js("document.querySelector('#historyText')"), null);
  await click('[data-page=dictionary]');
  assert.equal(await js("document.querySelectorAll('#wordMentions [data-preview]').length"), 0);
  await audit();

  state.dictionary = Array.from({length:50000}, (_,i)=>({
    id:'entry'+i, term:'Test word '+i, aliases:['found '+i], source:'manual',
  }));
  await refresh();
  await until("document.querySelector('[data-word=entry0]')", 5000);
  assert.ok(await js("document.querySelectorAll('#dictionaryList .word').length < 1000"));
  await field('#dictionarySearch','found 49999');
  assert.equal(await text('#dictionaryList .term span'), 'Test word 49999');
  await js("for(let i=0;i<8;i++)for(const id of ['nav-history','nav-dictionary','nav-home'])document.getElementById(id).click()");
  await wait(250);
  assert.deepEqual(await js("[...document.querySelectorAll('#libraryPanes .page:not([inert])')].map(p=>p.id)"), ['home']);
  await click('#nav-dictionary');
  assert.equal(await value('#dictionarySearch'), 'found 49999');
  await audit();
});
