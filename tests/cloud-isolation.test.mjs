import test from 'node:test';
import assert from 'node:assert/strict';
import { Store, defaults, transcribe } from '../src/core.mjs';
import { realtimeSetup } from '../src/live-transcription.mjs';
import { refinementRequest, refineWithAPI } from '../src/intelligence.mjs';
import { looksPrivate, safeExcerpt } from '../src/lexicon.mjs';
import { privateTurn, speechPrivacy } from '../src/private-turn.mjs';
import { encodeWav } from '../renderer/wav.js';

const marker = 'SyntheticNeverTransmit';
const secret = 'sk-' + 'test-' + marker;
const context = {
  bundleId: 'com.apple.mail',
  appName: marker,
  selection: secret,
  hasSelection: true,
  webApp: marker,
};
const dictionary = [{ term: marker, aliases: ['local phrase'] }, { term: secret }];
const examples = [{ ...context, original: 'local phrase', corrected: marker }];
const settings = {
  ...defaults,
  screenContext: true,
  personalContext: marker,
  alwaysWords: [marker],
  usesAcronyms: true,
  style: secret,
  appStyles: { [context.bundleId]: marker },
  visibleWordApps: [context],
  recordEdits: true,
  learnVisibleWords: true,
  readingReviewUntil: 123456789,
};
const contaminated = {
  screen: { terms: [marker], editTerms: [marker] },
  localEdits: [{ source: 'target', before: marker, after: secret }],
  installedReadingApps: [{ ...context, path: marker }],
  context,
  dictionary,
  examples,
  settings,
  soundAlikes: [{ heard: 'local phrase', term: marker }],
  conventions: [secret],
};
const text = 'Please check the local phrase.';
test('only organized dictation can edit an explicit API key login discussion without references', () => {
  const references = { recentDictations: ['Previous private note.'], spellingHints: [] };
  const options = { ...settings, dictationContext: true, retentionDays: 7 };
  for (const speech of [
    '你想，那个登录就支持订阅登录和 API 登录，就是 API key 这样的一个做法。参考常见软件的 bring your own key 方案，其他方式先别加。',
    '支持 API key 登录吗？请比较 API Key 认证和订阅登录。',
    '先看看常见插件的登录方式是怎么设计的，再实现 API key 登录。',
    'Please compare subscription sign-in and API-key authentication.',
    'Add an API key login option.',
  ]) {
    assert.equal(looksPrivate(speech), true);
    assert.equal(safeExcerpt(speech), false);
    assert.equal(speechPrivacy('dictate', speech, options), 'transient', speech);
    assert.equal(privateTurn('dictate', speech, {}, 'zh', options), null);
    assert.equal(speechPrivacy('dictate', speech, { ...options, textProvider: 'chatgpt' }), 'transient');
    const request = refinementRequest({ mode: 'dictate', text: speech, settings: options, references });
    assert.equal(request.input, speech);
    assert.doesNotMatch(request.instructions, /recentDictations|spellingHints/);
    for (const [mode, patch] of [
      ['ask', {}], ['translate', {}], ['dictate', { cleanupLevel: 'light' }],
      ['dictate', { cleanup: false }], ['dictate', { textProvider: 'other' }],
    ]) {
      const prefs = { ...options, ...patch };
      assert.ok(privateTurn(mode, speech, {}, 'zh', prefs));
      assert.throws(() => refinementRequest({ mode, text: speech, settings: prefs }), /Sensitive speech/);
    }
  }
});

test('ambiguous, mixed and credential-like API key speech never reaches the editor', () => {
  for (const speech of [
    'API key', '我的 API key 是 demo', 'API  key 是 demo', 'API_KEY 是 demo', 'API key 这种做法。',
    'API key 登录：demo', 'API key 登录是 abc', 'API key 登录，输入 demo', 'API key 登录，值为 demo',
    'API key 登录，另一个 API key 是 demo', 'API key 登录，我的 API_KEY 是 demo',
    '支持 API key 登录。验证码是六五四三。', '请加 API key 认证，密码是 demo。',
    'API key 登录。' + secret, 'API key 登录。sk-demo', 'API key 登录，abc123',
    'API key 登录。API\u200b key = demo', 'API key 登录。ＡＰＩ ｋｅｙ：demo',
    'API key login abc', 'API key login. My key is demo.', 'API key login. Enter demo.',
  ]) {
    assert.equal(speechPrivacy('dictate', speech, settings), 'local', speech);
    assert.deepEqual(privateTurn('dictate', speech, {}, 'en', settings), { action: 'insert', text: speech });
    assert.throws(() => refinementRequest({ mode: 'dictate', text: speech, settings }), /Sensitive speech/);
  }
});

const audio = Buffer.from(encodeWav([new Float32Array(1600).fill(0.1)], 16000));
async function upload(settings, dictionary) {
  let fields;
  const raw = await transcribe({
    key: 'test-authorization',
    settings,
    dictionary,
    audio,
    fetchImpl: async (url, { body, headers, redirect }) => {
      assert.equal(url, 'https://api.openai.com/v1/audio/transcriptions');
      assert.equal(headers.Authorization, 'Bearer test-authorization');
      assert.equal(redirect, 'error');
      fields = [...body.entries()].map(([key, value]) => [key, key === 'file' ? value.size : value]);
      return Response.json({ text });
    },
  });
  return { fields, raw };
}
test('live and file speech payloads are identical with or without any private state, even with legacy caller arguments', async () => {
  for (const streamModel of ['gpt-live-transcribe', 'gpt-transcribe']) {
    const options = { ...settings, streamModel };
    assert.deepEqual(realtimeSetup(options, dictionary), realtimeSetup({ ...defaults, streamModel }, []));
    assert.ok(!('keywords' in realtimeSetup(options, dictionary).session.audio.input.transcription));
  }
  for (const audioModel of ['gpt-transcribe', 'whisper-1', 'gpt-4o-mini-transcribe', 'gpt-4o-transcribe']) {
    const contaminated = await upload({ ...settings, audioModel }, dictionary);
    assert.deepEqual(contaminated, await upload({ ...defaults, audioModel }, []));
    assert.equal(contaminated.raw, text);
    assert.doesNotMatch(JSON.stringify(contaminated.fields), /keywords|SyntheticNeverTransmit/);
  }
});
test('text cleanup, translation and ask only use the current raw utterance and enumerated preferences', async () => {
  for (const mode of ['dictate', 'translate', 'ask']) {
    const request = refinementRequest({ ...contaminated, mode, text });
    assert.deepEqual(request, refinementRequest({ mode, text, settings: defaults }));
    assert.equal(request.input, text);
    await refineWithAPI({
      model: 'gpt-6-luna',
      key: 'test-authorization',
      request,
      mode,
      fetchImpl: async (url, init) => {
        assert.equal(url, 'https://api.openai.com/v1/responses');
        assert.equal(init.redirect, 'error');
        assert.doesNotMatch(
          init.body,
          /SyntheticNeverTransmit|test-authorization|com.apple.mail|personalContext/,
        );
        assert.equal(JSON.parse(init.body).input, text);
        return Response.json({
          status: 'completed',
          output: [{ role: 'assistant', type: 'message', content: [{ type: 'output_text', text: 'done' }] }],
        });
      },
    });
  }
});
test('corrupt preferences cannot smuggle arbitrary strings through language or model fields', async () => {
  const bad = {
    ...settings,
    language: marker,
    streamModel: secret,
    audioModel: secret,
    languageVariants: { English: marker, Chinese: secret },
    targetLanguage: marker,
    secondaryTargetLanguage: secret,
    translationOutput: 'bilingual',
  };
  assert.doesNotMatch(JSON.stringify(realtimeSetup(bad, dictionary)), /SyntheticNeverTransmit/);
  await assert.rejects(
    () =>
      transcribe({
        key: 'synthetic',
        settings: bad,
        dictionary,
        audio,
        fetchImpl: async () => assert.fail('model not accepted'),
      }),
    /model/i,
  );
  for (const mode of ['translate', 'dictate'])
    assert.doesNotMatch(
      JSON.stringify(refinementRequest({ mode, settings: bad, text })),
      /SyntheticNeverTransmit/,
    );
});
test('the transport does not receive personal settings, local aliases, or history', () => {
  const store = new Store('/never-used');
  Object.assign(store.data, {
    settings,
    dictionary,
    examples,
    history: [{ localEdits: contaminated.localEdits }],
  });
  assert.deepEqual(store.recognition(context), {
    settings: {
      mixedLanguage: true,
      language: '',
      streamModel: 'gpt-live-transcribe',
      audioModel: 'gpt-transcribe',
    },
  });
});

test('selected passages stay on-device, require an explicit edit and cannot fall through to a request', async () => {
  const { privateTurn } = await import('../src/private-turn.mjs');
  const turn = (text, changes = {}) =>
    privateTurn('ask', text, { selection: 'Hello World', hasSelection: true, ...changes }, 'en');
  assert.deepEqual(turn('Make it uppercase.'), { action: 'replace', text: 'HELLO WORLD' });
  assert.deepEqual(turn('改成小写'), { action: 'replace', text: 'hello world' });
  assert.deepEqual(turn('把 World 换成 Team。'), { action: 'replace', text: 'Hello Team' });
  assert.deepEqual(turn('How many words?'), { action: 'answer', text: '2 words' });
  assert.equal(turn('Do not make it uppercase').action, 'answer');
  assert.equal(turn('Translate this passage').action, 'answer');
  assert.equal(turn('Make it uppercase', { selectionTruncated: true }).action, 'answer');
  assert.equal(turn('Make it uppercase', { selection: secret }).action, 'answer');
  assert.ok(!JSON.stringify(turn('Make it uppercase', { selection: secret })).includes(marker));
  assert.equal(turn('Write a draft', { selection: '', hasSelection: false }), null);
  for (const mode of ['ask', 'translate', 'dictate']) {
    assert.ok(privateTurn(mode, secret, {}, 'en'));
    assert.equal(privateTurn(mode, text, {}, 'en'), null);
  }
});
test('local-only paste never invokes the universal clipboard fallback', async () => {
  const { readFile } = await import('node:fs/promises');
  const main = await readFile(new URL('../src/main.mjs', import.meta.url), 'utf8');
  const native = await readFile(new URL('../native/Helper.swift', import.meta.url), 'utf8');
  assert.equal(/clipboard\.write|navigator\.clipboard/.test(main), false);
  assert.equal(/board\.clearContents/.test(native), false);
  assert.ok((native.match(/prepareForNewContents\(with: \.currentHostOnly\)/g) || []).length >= 3);
});
test('credentials are excluded from learned corrections, even when dates and other words occur next to them', async () => {
  const store = new Store('/never-used');
  store.save = async () => {
    store.wordIndex = null;
  };
  for (let i = 0; i < 3; i++) {
    const phrase = 'Notes with ' + secret + ' GeneratedAlias';
    store.data.history.push({
      id: String(i),
      mode: 'dictate',
      bundleId: context.bundleId,
      text: phrase,
      transcript: phrase,
    });
    await store.correct(String(i), phrase + 'X');
  }
  assert.equal(store.data.examples.length, 0);
  assert.deepEqual(store.vocabulary().frequent, []);
});

test('a credential-like string cannot be selected as a model, used as a refinement, or attached as a host id', async () => {
  const { selectTextModel } = await import('../src/intelligence.mjs');
  const { readFile } = await import('node:fs/promises');
  for (const textProvider of ['api', 'chatgpt']) {
    assert.notEqual(
      selectTextModel(
        { ...defaults, textProvider, apiTextModel: secret, textModel: secret },
        'dictate',
        text,
      ),
      secret,
    );
  }
  assert.throws(() => refinementRequest({ text: secret, mode: 'dictate', settings: defaults }));
  for (const path of ['../src/main.mjs', '../scripts/verify-live-chatgpt.cjs']) {
    const code = await readFile(new URL(path, import.meta.url), 'utf8');
    assert.doesNotMatch(code, /sendHostId:\s*true/);
  }
});
test('only a deliberate edit can replace selected text, even with a long command', async () => {
  const { privateTurn } = await import('../src/private-turn.mjs');
  const result = privateTurn(
    'ask',
    'Replace Friday with Monday in the selected sentence. Keep everything else exactly the same.',
    { selection: 'We will meet on Friday at noon.' },
  );
  assert.deepEqual(result, { action: 'replace', text: 'We will meet on Monday at noon.' });
  const uncertain = privateTurn('ask', 'Replace Friday with Monday and email this to someone.', {
    selection: 'We will meet on Friday at noon.',
  });
  assert.equal(uncertain.action, 'answer');
});

test('each credential source rejects arbitrary local text before it can become authentication', async () => {
  const { isOpenAIKey } = await import('../src/cloud-options.mjs');
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const worker = fileURLToPath(new URL('../src/provider-worker.mjs', import.meta.url));
  for (const v of [
    null,
    '',
    marker,
    'sk-' + 'short',
    'sk-' + 'x'.repeat(998),
    'sk-' + marker + '\n' + marker,
    'ghp_' + marker,
  ]) {
    assert.equal(isOpenAIKey(v), false);
  }
  assert.equal(isOpenAIKey(secret), true);
  const invalid = spawnSync(process.execPath, [worker], {
    env: { OPENAI_API_KEY: marker },
    input: '',
    encoding: 'utf8',
    timeout: 4000,
  });
  assert.equal(invalid.status, 3);
  assert.equal(invalid.stdout + invalid.stderr, '');
});

test('local settings changes never contact ChatGPT even in an unconfigured session', async () => {
  const { readFile } = await import('node:fs/promises');
  const app = await readFile(new URL('../src/main.mjs', import.meta.url), 'utf8');
  const handler = app.slice(app.indexOf("handle('settings',"), app.indexOf('const credentialChange'));
  assert.ok(handler.includes('reading.validate'));
  assert.equal(/chat\.|availableModels\(|fetch\(/.test(handler), false);
  assert.match(
    handler,
    /if \(previous\.audioModelMode !== next\.audioModelMode\) scheduleAudioCheck\(true\)/,
  );
});

test('replacement commands reject qualifications, negation, partial words and protected spans', async () => {
  const { privateTurn } = await import('../src/private-turn.mjs');
  const edit = (speech, selection) => privateTurn('ask', speech, { selection });
  for (const phrase of [
    '把周五改成周一，但不要真的改',
    '把周五改成周一但先别改',
    '把周五改成周一，可以吗',
    '把周五改成周一再改成周二',
    '把周五改成周一还是周二',
    '把周五改成周一？',
  ])
    assert.equal(edit(phrase, '周五').action, 'answer', phrase);
  for (const phrase of [
    'replace he with she but keep the header',
    'replace he with she if necessary',
    'replace he with she, maybe',
    'replace he with she or they',
    'replace he with she?',
  ])
    assert.equal(edit(phrase, 'he').action, 'answer', phrase);
  assert.deepEqual(edit('replace he with she', 'the cat and he'), {
    action: 'replace',
    text: 'the cat and she',
  });
  assert.equal(edit('replace he with she', 'the cat').action, 'answer');
  assert.deepEqual(edit('replace he with she', 'he, `he` https://example.com/he the'), {
    action: 'replace',
    text: 'she, `he` https://example.com/he the',
  });
  assert.deepEqual(edit('请把周五改成周一。', '周五发给他'), { action: 'replace', text: '周一发给他' });
  assert.deepEqual(edit('replace “New York” with “London”', 'To New York'), {
    action: 'replace',
    text: 'To London',
  });
});

test('an inferred recipient is used only on this Mac and never learned from the screen itself', async () => {
  const { screenIndex } = await import('../src/screen-context.mjs');
  const store = new Store('/not-used');
  const spoken = '发给丽莎，还是发给丽莎。';
  const target = { bundleId: 'com.openai.codex' };
  store.data.settings.screenContext = true;
  const screen = screenIndex(['Lisa Green', 'Other Person']);
  const request = refinementRequest({
    mode: 'dictate',
    text: spoken,
    settings: store.data.settings,
    context: target,
    screen,
  });
  assert.equal(request.input, spoken);
  assert.doesNotMatch(
    JSON.stringify([request, store.recognition(target)]),
    /Lisa|Green|Other Person|openai.codex/,
  );
  const feedback = {};
  assert.equal(
    store.personalize('发给丽莎。', target, 'dictate', screen, { raw: spoken, feedback }),
    '发给 Lisa。',
  );
  assert.deepEqual(feedback, { applied: true });
  assert.doesNotMatch(JSON.stringify(store.data), /Lisa|Green|Other Person/);
});
