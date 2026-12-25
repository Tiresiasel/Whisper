const desktop = require('../tests/desktop.cjs');
desktop(
  'provider connections, settings search, bilingual language picker, models and shortcut capture',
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
    audit,
    called,
    wait,
    until,
  }) => {
    const overview = () => until(q('#providerBody') + '?.isConnected');
    const noStorageDetails = async (sel) => {
      assert.doesNotMatch(await text(sel), /fnox|keychain|钥匙串|storage failure|synthetic-provider-key/i);
    };
    await click('[data-page=settings]');
    assert.deepEqual(await js(all('#settings nav [data-pref]') + '.map(b=>b.dataset.pref)'), [
      'settings', 'keys', 'audio', 'models', 'personalization', 'access', 'account', 'help',
    ]);
    await key('KeyF', 'f', { metaKey: true });
    assert.equal(await js('document.activeElement.id'), 'settingsSearch');
    await field('#settingsSearch', 'mandarin');
    await key('Enter', 'Enter');
    assert.equal(await text('#preferencesTitle'), 'Voice & AI');
    assert.equal(await js('document.activeElement.id'), 'mandarinReview');
    await field('#settingsSearch', 'no-such-preference');
    assert.equal(await exists('#settings nav [data-pref]'), false);
    await key('Escape', 'Escape');
    assert.equal(await value('#settingsSearch'), '');
    await click('[data-pref=account]');
    await audit();
    assert.match(await text('#settings'), /OpenAI API.*Connected/);
    await noStorageDetails('#settings');
    assert.equal(called('loadChatSession').length, 0, 'Viewing API permissions must not unlock ChatGPT');
    await click('#providerButton');
    await overview();
    await noStorageDetails('#modal');
    assert.match(await text('#providerBody'), /ChatGPT subscription.*Bring Your Own Key/s);
    assert.equal(called('loadChatSession').length, 0, 'The overview must not start login');
    await audit();
    await click('#providerApi');
    assert.equal(await value('#providerVendor'), 'api');
    await click('#editKey');
    assert.equal(await js(q('#newKey') + '.type'), 'password');
    assert.equal(await js(q('#modal [type=submit]') + '.disabled'), true);
    await field('#newKey', '    ');
    assert.equal(await js(q('#modal [type=submit]') + '.disabled'), true);
    await field('#newKey', 'dummy-user-input');
    await refresh();
    assert.equal(await value('#newKey'), 'dummy-user-input');
    overrides.saveKey = () => {
      throw Error('Simulated safe storage failure');
    };
    await submit();
    assert.match(await text('#modalError'), /connect/i);
    await noStorageDetails('#modal');
    assert.equal(state.hasKey, true, 'failed replacement must leave the old connection intact');
    delete overrides.saveKey;
    await submit();
    await overview();
    assert.equal(state.hasKey, true);
    await noStorageDetails('#settings');
    assert.equal(await exists('#newKey'), false);
    await click('#providerSpeech');
    await click('#editKey');
    assert.equal(await value('#newKey'), '');
    await cancel();
    await overview();
    await click('#providerSpeech');
    await click('#removeKey');
    await cancel();
    await overview();
    assert.equal(state.hasKey, true);
    await click('#providerSpeech');
    await click('#removeKey');
    await submit();
    await overview();
    assert.equal(state.hasKey, false);
    await click('#providerSpeech');
    await field('#newKey', 'dummy-replacement');
    await submit();
    await overview();
    assert.equal(state.hasKey, true);

    // A key belongs to exactly one provider. Adding it must not reroute speech or text.
    await click('#providerApi');
    await select('#providerVendor', 'deepseek');
    await field('#newKey', 'synthetic-provider-key');
    await select('#providerVendor', 'gemini');
    assert.equal(await value('#newKey'), '');
    await select('#providerVendor', 'deepseek');
    assert.equal(await value('#newKey'), '');
    await field('#newKey', 'synthetic-provider-key');
    overrides.saveProviderKey = () => {
      throw Error('Simulated safe storage failure');
    };
    await submit();
    assert.match(await text('#modalError'), /connect/i);
    await noStorageDetails('#modal');
    assert.equal(state.providerKeys.deepseek, false);
    assert.equal(state.settings.textProvider, 'api');
    delete overrides.saveProviderKey;
    await submit();
    await overview();
    assert.equal(state.providerKeys.deepseek, true);
    assert.equal(state.providerKeys.gemini, false);
    assert.equal(state.settings.textProvider, 'api');
    assert.match(await text('#providerSpeech'), /OpenAI API/);
    await click('#providerText');
    await click('[data-provider=deepseek]');
    assert.match(await text('#modal'), /DeepSeek.*OpenAI API/s);
    assert.equal(state.settings.textProvider, 'api', 'switch requires confirmation');
    await submit();
    await overview();
    assert.equal(state.settings.textProvider, 'deepseek');
    assert.match(await text('#providerSpeech'), /OpenAI API/);
    await click('#modalClose');
    await click('[data-pref=models]');
    assert.match(await text('#preferenceBody'), /DeepSeek V4 Flash/);
    assert.equal(await exists('#chooseModel'), false);
    assert.equal(await exists('#apiTextModel'), false);
    await click('#providerButton');
    await click('#providerApi');
    assert.equal(await value('#providerVendor'), 'deepseek');
    await click('#removeKey');
    assert.match(await text('#modal'), /Text processing will pause/);
    await submit();
    await overview();
    assert.equal(state.providerKeys.deepseek, false);
    assert.equal(state.hasKey, true, 'removing a text key must keep speech connected');
    assert.equal(state.settings.textProvider, 'deepseek', 'removal must not silently switch providers');
    await click('#modalClose');
    await click('#goAccount');
    await click('#providerText');
    await click('[data-provider=api]');
    await submit();
    await overview();
    assert.equal(state.settings.textProvider, 'api');
    await click('#modalClose');
    await click('[data-pref=personalization]');
    await audit();
    for (const key of ['learnFrequentWords', 'adaptToApp']) {
      assert.equal(state.settings[key], true);
      await click('#' + key);
      assert.equal(state.settings[key], false);
      await click('#' + key);
      assert.equal(state.settings[key], true);
    }
    await click('[data-pref=audio]');
    await click('#targets');
    await field('#findTarget', '中文');
    assert.ok((await js(all('[data-language]') + '.length')) >= 1);
    await click('[data-language="Chinese (Simplified)"]');
    await field('#findTarget', '');
    await click('[data-language="Japanese"]');
    assert.equal(await js(q('[data-language="French"]') + '.disabled'), true);
    await click('#translationOutput');
    assert.equal(await exists('#secondaryTargetLanguage option[value="Japanese"]'), false);
    await select('#secondaryTargetLanguage', 'English (US)');
    await click('[data-idx="2"] [data-up]');
    await submit();
    assert.deepEqual(state.settings.translationTargets, ['English (UK)', 'Japanese', 'Chinese (Simplified)']);
    assert.equal(state.settings.targetLanguage, 'Japanese');
    assert.equal(state.settings.translationOutput, 'bilingual');
    assert.equal(state.settings.secondaryTargetLanguage, 'English (US)');
    assert.match(await text('#targets'), /Japanese \+ English \(US\)/);
    await click('#targets');
    await click('[data-idx="1"] [data-remove]');
    await cancel();
    assert.equal(state.settings.targetLanguage, 'Japanese');
    await click('#variants');
    await select('#variant-1', 'English (UK)');
    await submit();
    assert.equal(state.settings.languageVariants.English, 'English (UK)');
    await click('[data-pref=keys]');
    await click('#fnKey');
    assert.equal(state.settings.fnKey, false);
    await click('#shortcut');
    await key('KeyD', 'd', { metaKey: true, shiftKey: true });
    assert.equal(state.settings.shortcut, 'Shift+Command+D');
    assert.deepEqual(
      called('captureShortcut')
        .slice(-2)
        .map((c) => c.args[0]),
      [true, false],
    );
    await click('#translateShortcut');
    await key('KeyD', 'd', { metaKey: true, shiftKey: true });
    assert.match(await text('#toast'), /already in use/);
    assert.equal(state.settings.translateShortcut, 'Control+Alt+T');
    await click('#shortcut');
    await key('Escape', 'Escape');
    assert.equal(state.settings.shortcut, 'Shift+Command+D');
    await click('#askShortcut');
    await js('window.dispatchEvent(new Event("blur"))');
    await wait();
    assert.equal(called('captureShortcut').at(-1).args[0], false);
    await click('[data-add-key=ask]');
    await key('KeyR', 'r', { altKey: true, ctrlKey: true });
    assert.deepEqual(state.settings.additionalShortcuts.ask, ['Control+Alt+R']);
    await click('[data-remove-shortcut=ask][data-index="0"]');
    assert.deepEqual(state.settings.additionalShortcuts.ask, []);
    await click('[data-pref=models]');
    assert.equal(await value('#dictationEditing'), 'organize');
    assert.equal(await js(q('#dictationContext') + '.checked'), false);
    assert.equal(await js(q('#dictationContext') + '.getAttribute("aria-describedby")'), 'dictationContext-description');
    assert.match(await text('#dictationContext-description'), /past hour.*text model.*word corrections.*match logs/s);
    await select('#dictationEditing', 'light');
    assert.equal(state.settings.cleanupLevel, 'light');
    assert.equal(state.settings.cleanup, true);
    await click('#dictationContext');
    assert.equal(state.settings.dictationContext, true);
    assert.equal(state.settings.screenContext, false);
    assert.equal(state.settings.recordEdits, false);
    await click('[data-pref=personalization]');
    assert.match(await text('#recordEdits-description'), /word corrections may go to the text model/);
    await click('#learnCorrections');
    assert.doesNotMatch(await text('#recordEdits-description'), /text model/);
    assert.equal(state.settings.dictationContext, true);
    await click('#learnCorrections');
    await click('[data-pref=models]');
    await select('#dictationEditing', 'off');
    assert.equal(state.settings.cleanup, false);
    assert.equal(await value('#dictationEditing'), 'off');
    assert.match(await text('#preferenceBody'), /Paused.*saved history/);
    await click('#dictationContext');
    assert.equal(state.settings.dictationContext, false);
    assert.equal(await js(q('#dictationContext') + '.disabled'), true);
    await select('#dictationEditing', 'organize');
    assert.equal(state.settings.cleanupLevel, 'organize');
    assert.equal(state.settings.cleanup, true);
    assert.equal(state.settings.dictationEditing, undefined);
    state.settings.retentionDays = -1;
    await refresh();
    assert.equal(await js(q('#dictationContext') + '.disabled'), true);
    state.settings.retentionDays = 0;
    await refresh();
    assert.equal(await js(q('#dictationContext') + '.disabled'), false);
    await audit();
    assert.equal(state.settings.mandarinReview, true);
    await click('#mandarinReview');
    assert.equal(state.settings.mandarinReview, false);
    await click('#mandarinReview');
    await click('#mixedLanguage');
    assert.equal(await js(q('#mandarinReview') + '.disabled'), true);
    await click('#mixedLanguage');
    assert.equal(await js(q('#mandarinReview') + '.disabled'), false);
    await select('#fileModel', 'whisper-1');
    assert.equal(state.settings.audioModelMode, 'manual');
    await click('#checkAudioModels');
    assert.equal(state.settings.audioModel, 'whisper-1');
    state.audioModelCheck.liveAvailable = false;
    await refresh();
    assert.match(await text('#settings'), /Missing from your model list/);
    assert.equal(state.settings.streamModel, 'gpt-live-transcribe');
    await select('#delivery', 'gpt-transcribe');
    assert.doesNotMatch(await text('#settings'), /Missing from your model list/);
    assert.equal(state.settings.liveAudio, true);
    assert.equal(state.settings.streamModel, 'gpt-transcribe');
    await select('#delivery', 'file');
    assert.equal(state.settings.liveAudio, false);
    await select('#quality', 'ultra');
    assert.equal(await text('#quality option:checked'), 'Ultra');
    for (const [lang, label] of [['zh', '极致'], ['en', 'Ultra']]) {
      await click('[data-pref=settings]');
      await select('#interfaceLanguage', lang);
      await click('#settings nav [data-pref=models]');
      assert.equal(await value('#quality'), 'ultra');
      assert.equal(await text('#quality option:checked'), label);
    }
    await select('#quality', 'accurate');
    await select('#apiTextModel', 'gpt-6-luna');
    assert.equal(state.settings.apiTextModel, 'gpt-6-luna');
    await click('#providerButton');
    await click('#providerSignIn');
    await until(q('#providerChat') + '?.isConnected');
    assert.equal(state.session.sharing, true);
    assert.equal(state.settings.textProvider, 'api', 'signing in does not switch providers');
    await click('#providerText');
    await click('[data-provider=chatgpt]');
    await submit();
    await overview();
    assert.equal(state.settings.textProvider, 'chatgpt');
    assert.match(await text('#providerSpeech'), /OpenAI API/);
    await click('#modalClose');
    await click('#chooseModel');
    await click('#menu [data-index="2"]');
    assert.equal(state.settings.textModel, 'gpt-6.2-sol');
    await click('#chooseModel');
    await click('#menu [data-index="0"]');
    assert.equal(state.settings.textModelMode, 'lightweight');
    await click('[data-pref=settings]');
    await select('#interfaceLanguage', 'zh');
    assert.equal(await text('#preferencesTitle'), '通用');
    await select('#theme', 'light');
    assert.equal(await js('document.documentElement.dataset.theme'), 'light');
    await field('#settingsSearch', '听写整理');
    await click('#settings nav [data-pref=models]');
    assert.equal(await text('#preferencesTitle'), '语音与 AI');
    assert.match(await text('#preferenceBody'), /参考听写历史.*过去一小时.*纠正词对.*匹配日志/s);
    await click('#providerButton');
    await noStorageDetails('#modal');
    await audit();
    await click('#modalClose');
    await audit();
    await click('#closeSettings');
    await until('!document.querySelector("dialog[open]")');
    await audit();
  },
);
