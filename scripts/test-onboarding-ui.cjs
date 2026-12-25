const desktop = require('../tests/desktop.cjs');
desktop(
  'first run, provider selection, secure key entry, optional ChatGPT, permissions and completion',
  async ({
    state,
    overrides,
    assert,
    js,
    q,
    text,
    value,
    exists,
    click,
    field,
    select,
    refresh,
    submit,
    called,
    emit,
    wait,
    until,
    audit,
  }) => {
    assert.equal(await js(q('#setupDialog') + '.open'), true);
    assert.equal(await js(q('#setupNext') + '.disabled'), true);
    await audit();
    assert.equal(called('loadChatSession').length, 0);
    await click('#setupLater');
    assert.equal(state.onboarding, 'deferred');
    await click('#resumeSetup');
    await click('#setupStream');
    assert.equal(state.settings.liveAudio, false);
    await click('#setupStream');
    assert.equal(state.settings.streamModel, 'gpt-live-transcribe');
    await click('[data-link=grants]');
    assert.equal(called('setupLink').at(-1).args[0], 'grants');
    await select('#setupLocale', 'zh');
    assert.equal(await text('#setupTitle'), '欢迎使用 Whisper');
    await click('#providerButton');
    assert.match(await text('#providerBody'), /ChatGPT 订阅.*自带 API Key/s);
    assert.doesNotMatch(await text('#modal'), /fnox|钥匙串|Keychain/i);
    assert.equal(called('loadChatSession').length, 0);
    await audit();
    await click('#modalClose');
    await select('#setupLocale', 'en');
    await click('#providerButton');
    state.session.status = 'connecting';
    await refresh();
    await click('#providerCancelSignIn');
    assert.equal(state.session.status, 'disconnected');
    await click('#providerSignIn');
    assert.equal(state.session.sharing, true);
    assert.equal(state.settings.textProvider, 'api', 'Signing in must not switch the text provider.');
    assert.equal(await js(q('#setupNext') + '.disabled'), true, 'Speech still requires an OpenAI API key.');
    await click('#providerApi');
    assert.equal(await value('#providerVendor'), 'api');
    assert.equal(await js(q('#newKey') + '.type'), 'password');
    await field('#newKey', 'draft-for-openai-only');
    await select('#providerVendor', 'gemini');
    assert.equal(await value('#newKey'), '', 'Changing providers must clear the previous input.');
    await click('#getKey');
    assert.equal(called('setupLink').at(-1).args[0], 'geminiKeys');
    await select('#providerVendor', 'api');
    await audit();
    await click('#getKey');
    assert.equal(called('setupLink').at(-1).args[0], 'keys');
    overrides.saveKey = () => {
      throw Error('Encryption unavailable');
    };
    await field('#newKey', 'local-test-value');
    await submit();
    assert.match(await text('#modalError'), /Couldn’t connect/);
    assert.doesNotMatch(await text('#modal'), /Encryption|fnox|Keychain|local-test-value/i);
    assert.equal(state.hasKey, false);
    delete overrides.saveKey;
    await submit();
    assert.equal(state.hasKey, true);
    assert.equal(await exists('#newKey'), false);
    assert.match(await text('#providerSpeech'), /OpenAI API/);
    assert.doesNotMatch(await text('#setupDialog'), /Keychain|fnox/i);
    await click('#providerText');
    await click('[data-provider=chatgpt]');
    await submit();
    assert.equal(state.settings.textProvider, 'chatgpt');
    await click('#providerChat');
    await click('#disconnect');
    await submit();
    assert.equal(state.session.sharing, false);
    assert.equal(state.settings.textProvider, 'chatgpt', 'Sign-out must not fall back to API billing.');
    assert.equal(state.hasKey, true);
    const signIns = called('signIn').length;
    overrides.loadChatSession = () => {
      state.session = { status: 'connected', sharing: true };
      return state.session;
    };
    await click('#providerSignIn');
    assert.equal(called('signIn').length, signIns, 'Already connected. Do not launch another sign-in.');
    delete overrides.loadChatSession;
    await click('#providerText');
    await click('[data-provider=api]');
    await submit();
    assert.equal(state.settings.textProvider, 'api');
    await click('#providerChat');
    await click('#disconnect');
    await submit();
    await click('#modalClose');
    await click('#setupNext');
    overrides.permission = () => {
      state.microphone = 'denied';
      return false;
    };
    await click('[data-grant=microphone]');
    assert.equal(await js(q('#setupNext') + '.disabled'), true);
    delete overrides.permission;
    await click('[data-grant=microphone]');
    assert.equal(state.microphone, 'granted');
    assert.equal(await js(q('#setupNext') + '.disabled'), false);
    await click('#setupNext');
    await click('#setupBack');
    assert.equal(await exists('#setupFn'), false);
    await click('[data-grant=accessibility]');
    assert.equal(state.accessibility, true);
    await until(q('#setupFn') + '?.isConnected');
    const initialFn = state.settings.fnKey;
    await click('#setupFn');
    await until(q('#setupNext') + '?.disabled===false');
    assert.equal(state.settings.fnKey, !initialFn);
    await click('#setupFn');
    await until(q('#setupNext') + '?.disabled===false');
    assert.equal(state.settings.fnKey, initialFn);
    await click('#setupNext');
    assert.match(await text('.setup-key'), /Fn/);
    await click('#setupTry');
    assert.equal(called('record').at(-1).args[0], 'dictate');
    assert.equal(await js(q('#setupDone') + '.disabled'), true);
    await click('#setupTry');
    assert.equal(called('stop').length, 1);
    await emit({ phase: 'done', text: 'Test completed.' });
    assert.equal(await text('#setupResult'), 'Test completed.');
    await click('#setupDone');
    assert.equal(state.onboarding, 'complete');
    await wait();
    assert.equal(await exists('#resumeSetup'), false);
    await click('[data-section=account]');
    await click('#openSetup');
    await until(q('#setupDialog') + '.open');
    await click('#setupLater');
    assert.equal(state.onboarding, 'complete');
    await audit();
  },
  {
    state: {
      onboarding: 'pending',
      hasKey: false,
      microphone: 'not-determined',
      accessibility: false,
    },
  },
);
