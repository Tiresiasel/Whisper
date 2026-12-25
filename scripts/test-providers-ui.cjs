const desktop = require('../tests/desktop.cjs');

// The renderer talks only to tests/settings-preload.cjs. No real credentials or network requests.
desktop(
  'provider routing, private key entry, interrupted sign-in, reconnect and explicit text selection',
  async ({
    state, overrides, assert, js, q, all, text, exists, value, click, field, select,
    refresh, submit, cancel, called, calls, wait, until, audit, size, event,
  }) => {
    const overview = () => until(q('#providerBody') + '?.isConnected');
    const hiddenDetails = /fnox|keychain|钥匙串|synthetic-secret|internal failure/i;
    const checkOverview = async () => {
      await overview();
      assert.doesNotMatch(await text('#modal'), hiddenDetails);
      assert.doesNotMatch(await text('#settings'), hiddenDetails);
      assert.equal(await exists('#newKey'), false);
    };
    const openKey = async (id) => {
      await click('#providerApi');
      if ((await value('#providerVendor')) !== id) await select('#providerVendor', id);
      assert.equal(await value('#providerVendor'), id);
    };
    const selectText = async (id, label, abort = false) => {
      const previous = state.settings.textProvider;
      await click('#providerText');
      await click('[data-provider="' + id + '"]');
      assert.equal(state.settings.textProvider, previous);
      assert.ok((await text('#modalTitle')).includes(label));
      assert.match(await text('#modal'), /audio retries still use OpenAI API/);
      if (abort) await cancel();
      else await submit();
      await checkOverview();
      assert.equal(state.settings.textProvider, abort ? previous : id);
      assert.match(await text('#providerSpeech'), state.hasKey ? /OpenAI API/ : /API key required/);
    };

    await size(850, 640);
    assert.equal(await js(q('#history') + '.hidden'), false, 'Open on history.');
    await click('[data-page=settings]');
    await click('[data-pref=models]');
    await click('#providerButton');
    await checkOverview();
    assert.equal(called('loadChatSession').length, 0);
    assert.match(await text('#providerSpeech'), /API key required/);
    assert.match(await text('#providerText'), /Choose method/);
    await audit();

    // A text-only key cannot unlock speech. A changed vendor never inherits the previous draft.
    state.sessionOnly = true;
    await click('#modalClose');
    await refresh();
    await click('#providerButton');
    assert.match(await text('#providerBody'), /until you quit/);
    await openKey('gemini');
    assert.deepEqual(await js(all('#providerVendor option') + '.map(o=>o.textContent)'), [
      'OpenAI', 'DeepSeek', 'Google Gemini',
    ]);
    assert.equal(await js(q('#newKey') + '.type'), 'password');
    await field('#newKey', 'synthetic-secret-discard');
    await select('#providerVendor', 'deepseek');
    assert.equal(await value('#newKey'), '');
    await select('#providerVendor', 'gemini');
    assert.equal(await value('#newKey'), '');
    await click('#getKey');
    assert.deepEqual(called('setupLink').at(-1).args, ['geminiKeys']);
    await field('#newKey', 'synthetic-secret-gemini');
    await submit();
    await checkOverview();
    assert.equal(state.providerKeys.gemini, true);
    assert.equal(state.providerKeys.deepseek, false);
    assert.equal(state.hasKey, false);
    assert.equal(state.settings.textProvider, 'api');
    await selectText('gemini', 'Google Gemini', true);
    await selectText('gemini', 'Google Gemini');
    await click('#modalClose');
    assert.match(await text('#preferenceBody'), /Gemini/);
    await click('#providerButton');

    // A validation failure must keep the current provider. The user can correct and retry.
    await click('#providerSpeech');
    assert.equal(await value('#providerVendor'), 'api');
    await field('#newKey', 'synthetic-secret-openai');
    overrides.saveKey = () => { throw Error('internal failure'); };
    await submit();
    assert.match(await text('#modalError'), /connect/i);
    assert.doesNotMatch(await text('#modalError'), hiddenDetails);
    assert.equal(state.hasKey, false);
    delete overrides.saveKey;
    await submit();
    await checkOverview();
    assert.equal(state.hasKey, true);
    assert.equal(state.settings.textProvider, 'gemini');
    assert.match(await text('#providerSpeech'), /OpenAI API/);
    await openKey('deepseek');
    await click('#getKey');
    assert.deepEqual(called('setupLink').at(-1).args, ['deepseekKeys']);
    await field('#newKey', 'synthetic-secret-deepseek');
    await submit();
    await checkOverview();
    assert.deepEqual(state.providerKeys, { deepseek: true, gemini: true });
    await selectText('deepseek', 'DeepSeek');
    await openKey('gemini');
    await click('#removeKey');
    assert.match(await text('#modal'), /current text provider will stay the same/i);
    await submit();
    await checkOverview();
    assert.equal(state.providerKeys.gemini, false);
    assert.equal(state.providerKeys.deepseek, true);
    assert.equal(state.settings.textProvider, 'deepseek');

    // A late session lookup must not restart browser authorization after cancellation.
    let releaseLookup;
    overrides.loadChatSession = () => new Promise((resolve) => { releaseLookup = resolve; });
    await click('#providerSignIn');
    await click('#providerCancelSignIn');
    assert.equal(called('cancelSignIn').length, 1);
    releaseLookup({ status: 'disconnected', sharing: false });
    delete overrides.loadChatSession;
    await wait();
    assert.equal(called('signIn').length, 0);
    overrides.signIn = () => { throw Error('internal failure'); };
    await click('#providerSignIn');
    await until(q('#providerSignIn') + '?.isConnected');
    assert.match(await text('#toast'), /sign in/i);
    assert.doesNotMatch(await text('#toast'), hiddenDetails);
    delete overrides.signIn;

    // Session changes must not overwrite a password draft in a child dialog.
    await openKey('deepseek');
    await click('#editKey');
    await field('#newKey', 'synthetic-secret-abandoned');
    state.session = { status: 'reauth_required', sharing: false };
    event('session', { session: state.session });
    await refresh();
    assert.equal(await js(q('#newKey') + '.value.length > 0'), true);
    await cancel();
    await checkOverview();
    assert.match(await text('#providerSignIn'), /Sign in again/);
    await click('#providerSignIn');
    await until(q('#providerChat') + '?.isConnected');
    assert.equal(state.session.sharing, true);
    assert.equal(state.settings.textProvider, 'deepseek');
    await selectText('chatgpt', 'ChatGPT');
    await click('#providerChat');
    await click('#disconnect');
    assert.match(await text('#modal'), /Text processing will pause/);
    await cancel();
    await checkOverview();
    assert.equal(state.session.sharing, true);
    await click('#providerChat');
    await click('#disconnect');
    overrides.disconnect = () => { throw Error('internal failure'); };
    await submit();
    assert.match(await text('#modalError'), /sign out/i);
    assert.doesNotMatch(await text('#modalError'), hiddenDetails);
    assert.equal(state.session.sharing, true);
    delete overrides.disconnect;
    await submit();
    await checkOverview();
    assert.equal(state.session.sharing, false);
    assert.equal(state.settings.textProvider, 'chatgpt', 'Signing out cannot silently route text to API billing.');
    assert.match(await text('#providerText'), /Sign in again/);

    await selectText('deepseek', 'DeepSeek');
    await openKey('deepseek');
    await click('#removeKey');
    assert.match(await text('#modal'), /Text processing will pause/);
    await submit();
    await checkOverview();
    assert.equal(state.settings.textProvider, 'deepseek');
    assert.match(await text('#providerText'), /DeepSeek.*Add key/);
    assert.equal(state.hasKey, true);
    await selectText('api', 'OpenAI API');
    await click('#providerSpeech');
    await click('#removeKey');
    assert.match(await text('#modal'), /Transcription and audio retries will pause/);
    await submit();
    await checkOverview();
    assert.equal(state.hasKey, false);
    assert.match(await text('#providerSpeech'), /API key required/);
    await audit();

    assert.ok(called('saveKey').every(({ args }) => args.length === 1 && args[0] === '<masked>'));
    assert.ok(called('saveProviderKey').every(({ args }) =>
      args.length === 2 && ['gemini', 'deepseek'].includes(args[0]) && args[1] === '<masked>'));
    assert.equal(JSON.stringify(calls).includes('synthetic-secret'), false, 'The IPC trace must mask all credentials.');
    await click('#modalClose');
    await click('#closeSettings');
    await until('!document.querySelector("dialog[open]")');
    await audit();
  },
  { state: { hasKey: false } },
);
