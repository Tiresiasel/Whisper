import test from 'node:test';
import assert from 'node:assert/strict';
import { defaults, Store } from '../src/core.mjs';
import {
  dictationEditing,
  refinementRequest,
  selectTextModel,
  transcriptionHints,
  refineWithAPI,
  routeResult,
  effortFor,
} from '../src/intelligence.mjs';
import { insights, wordCount, offsetDay } from '../src/insights.mjs';

test('Ultra adapts to intent, explicit corrections, mixed speech and the available models', () => {
  assert.equal(defaults.interfaceLanguage, 'en');
  assert.equal(defaults.quality, 'ultra');
  assert.equal(defaults.liveAudio, true);
  assert.equal(defaults.streamModel, 'gpt-live-transcribe');
  assert.equal(defaults.textProvider, 'api');
  assert.equal(selectTextModel(defaults, 'dictate', 'Let’s meet soon.'), 'gpt-6-luna');
  for (const text of [
    '周四，不对，周五',
    'Review my API docs',
    '预算两万零三百元',
    '改到星期五下午三点半',
    '先别发邮件',
    'Five percent, make that eight percent.',
    '12.5%',
    '今天 review 这个结果',
    'Friday, actually Saturday',
    '1. Open\n2. Save',
  ]) {
    assert.equal(selectTextModel(defaults, 'dictate', text), 'gpt-6.2-sol', text);
  }
  assert.equal(selectTextModel(defaults, 'ask', 'Why?'), 'gpt-6.2-sol');
  assert.equal(selectTextModel(defaults, 'translate', 'Hi', ['gpt-6-luna']), 'gpt-6-luna');
  assert.equal(selectTextModel({ ...defaults, quality: 'fast' }, 'translate', 'Hi'), 'gpt-6-luna');
  assert.equal(selectTextModel({ ...defaults, quality: 'accurate' }, 'dictate', 'Hi'), 'gpt-6.2-sol');
  assert.equal(
    selectTextModel({ ...defaults, apiTextModel: 'my-pinned-model' }, 'ask', 'Hi'),
    'my-pinned-model',
  );
  assert.equal(
    selectTextModel({ ...defaults, textProvider: 'chatgpt', textModel: 'account-choice' }, 'ask', 'Hi'),
    'account-choice',
  );
  assert.equal(effortFor('gpt-6-luna', 'ultra', 'dictate'), 'none');
  assert.equal(effortFor('gpt-6.2-sol', 'ultra', 'ask'), 'low');
});
test('ASR ignores all lexical hints. Explicit language wins', () => {
  const hints = transcriptionHints(defaults, [
    { term: '  API ' },
    { term: 'API' },
    { term: 'drop\nme' },
    { term: '<skip>' },
    ...Array.from({ length: 270 }, (_, i) => ({ term: 'item' + i })),
  ]);
  assert.deepEqual(hints.languages, ['zh', 'en']);
  assert.equal('keywords' in hints, false);
  assert.deepEqual(transcriptionHints({ ...defaults, language: 'fr' }, []).languages, ['fr']);
  assert.deepEqual(transcriptionHints({ ...defaults, mixedLanguage: false }, []).languages, []);
});
test('model input remains independent of every local target, example and matching term', () => {
  const ctx = {
    text: 'Review git hub',
    settings: { ...defaults, languageVariants: { English: 'English (UK)' } },
    context: { bundleId: 'one', selection: 'A note about another project' },
    dictionary: [{ term: 'GitHub', aliases: ['git hub'] }, { term: 'Another' }, { term: 'Unrelated' }],
    examples: [
      { bundleId: 'one', original: 't', corrected: 'T' },
      { bundleId: 'two', original: 'other' },
    ],
  };
  const dictate = refinementRequest({ ...ctx, mode: 'dictate' });
  assert.match(dictate.instructions, /English \(UK\)/);
  for (const mode of ['dictate', 'ask', 'translate']) {
    const request = refinementRequest({ ...ctx, mode });
    assert.equal(request.input, ctx.text);
    assert.deepEqual(request, refinementRequest({ text: ctx.text, mode, settings: ctx.settings }));
  }
});
test('only an explicit valid action may edit a selection, replies are displayed by default', () => {
  const ctx = { selection: 'a paragraph', hasSelection: true };
  assert.deepEqual(routeResult('ask', 'REPLACE\r\nNew', ctx), { action: 'replace', text: 'New' });
  assert.deepEqual(routeResult('ask', 'DRAFT\nNew'), { action: 'draft', text: 'New' });
  for (const [raw, state] of [
    ['REPLACE\nNew', {}],
    ['REPLACE\nNew', { ...ctx, selectionTruncated: true }],
    ['DRAFT\nBody', ctx],
    ['DRAFT\nBody', { hasSelection: true }],
    ['REPLACE', ctx],
    ['New', ctx],
    ['ANSWER\nNew', ctx],
  ]) {
    assert.equal(routeResult('ask', raw, state).action, 'answer');
  }
  assert.deepEqual(routeResult('dictate', 'REPLACE\nNew', ctx), { action: 'insert', text: 'REPLACE\nNew' });
  assert.throws(() => routeResult('ask', ' '));
});
const request = { input: 'test', instructions: 'Fix punctuation.' };
const options = { model: 'gpt-6-luna', request, mode: 'dictate', quality: 'ultra', key: 'local-sentinel' };
test('API path is fixed, redirects and retention disabled, only final assistant text is used', async () => {
  const result = await refineWithAPI({
    ...options,
    fetchImpl: async (url, init) => {
      assert.equal(url, 'https://api.openai.com/v1/responses');
      assert.equal(init.redirect, 'error');
      assert.equal(init.headers.Authorization, 'Bearer local-sentinel');
      const body = JSON.parse(init.body);
      assert.equal(body.store, false);
      assert.deepEqual(body.reasoning, { effort: 'none' });
      return Response.json({
        status: 'completed',
        output: [
          { type: 'reasoning', content: [{ type: 'output_text', text: 'ignore' }] },
          {
            type: 'message',
            role: 'assistant',
            content: [
              { type: 'output_text', text: 'One ' },
              { type: 'output_text', text: 'two.' },
            ],
          },
        ],
      });
    },
  });
  assert.equal(result.text, 'One two.');
});
test('incomplete, empty and quota errors never silently retry, include a key or supply partial edits', async () => {
  for (const [status, data, pattern] of [
    [429, { error: { code: 'insufficient_quota', message: 'local-sentinel' } }, /credits exhausted/],
    [400, { error: { message: 'local-sentinel' } }, /400/],
    [200, { status: 'incomplete' }, /incomplete/],
    [200, { status: 'completed' }, /No text/],
  ]) {
    let calls = 0;
    await assert.rejects(
      refineWithAPI({
        ...options,
        fetchImpl: async () => {
          calls++;
          return Response.json(data, { status });
        },
      }),
      (error) => !error.message.includes('local-sentinel') && pattern.test(error.message),
    );
    assert.equal(calls, 1);
  }
});
test('insights use calendar days, skip questions, failures and future records, count mixed speech', () => {
  const now = new Date(2026, 2, 10, 14);
  const history = [0, -1, -2, -5, 3, -7, -8].map((delta, i) => ({
    createdAt: offsetDay(now, delta).toISOString(),
    mode: i === 5 ? 'ask' : 'dictate',
    error: i === 6 ? 'failed' : '',
    duration: 6,
    text: '中文 API',
    corrected: i === 1,
  }));
  const info = insights({ history, settings: defaults, dictionary: [{ term: 'API' }] }, now);
  assert.equal(wordCount('中文 API'), 3);
  assert.deepEqual(
    [info.activeDays, info.current, info.longest, info.recordings, info.words, info.duration, info.speed],
    [4, 3, 3, 4, 12, 24, 30],
  );
  assert.deepEqual(info.personal, { glossary: 3, style: 0, corrections: 1 });
});

test('plain dictation has no JSON wrapper to echo, and a copied request never reaches the editor', () => {
  const line = 'Please send the project notes to the team by Friday.';
  const args = { settings: defaults, mode: 'dictate', text: line, context: { bundleId: 'work' } };
  const echoed = JSON.stringify({ dictation: line, dictionary: [], examples: [] });
  assert.deepEqual(routeResult('dictate', echoed, {}, line), { action: 'insert', text: line });
  assert.equal(refinementRequest(args).input, line);
  assert.equal(refinementRequest({ ...args, mode: 'translate' }).input, line);
  const withData = refinementRequest({
    ...args,
    examples: [{ bundleId: 'work', original: 'sensitive original', corrected: 'unrelated' }],
  });
  assert.deepEqual(withData, refinementRequest(args));
  assert.equal(routeResult('dictate', '```json\n' + echoed + '\n```', {}, line).text, line);
  const code = '{"code": 200, "message": "ok"}';
  assert.deepEqual(routeResult('dictate', code, {}, 'say code'), { action: 'insert', text: code });
});
test('malformed and wrong-mode payloads may not become translations, answers or replacements', () => {
  const context = { selection: 'demo', hasSelection: true };
  for (const [mode, raw] of [
    ['translate', '{"dictation":"hello","dictionary":[],"examples":[]}'],
    ['ask', 'REPLACE\n{"selectedText":"demo","dictation":"hello"}'],
    ['ask', 'DRAFT\n{"examples":[{"original":"do not leak"'],
    ['dictate', 'Here you go\n{"dictation":"oops", "examples": ['],
    ['dictate', '{"dictation":"wrong sentence","dictionary":["term"]}'],
    ['dictate', '{"original":"old private text","corrected":"old correction"}'],
    ['dictate', '{"examples":[{"original":"old","corrected":"new"}]}'],
    ['dictate', '"{\\"dictation\\":\\"bad\\",\\"examples\\":[]}"'],
  ])
    assert.throws(() => routeResult(mode, raw, context, 'hello'), /unexpected format/i);
});

test('a leaked phonetic suggestion cannot be pasted as dictation, a translation or an edit', () => {
  for (const text of ['{"heard":"bite weave","term":"ByteWeave"}', '{"soundAlikes":[]}']) {
    assert.throws(() => routeResult('dictate', text, {}, 'bite weave'));
    assert.throws(() => routeResult('translate', text));
    assert.throws(() => routeResult('ask', 'REPLACE\n' + text, { selection: 'Unchanged.' }));
  }
});

test('dictation keeps late changes, negations and dates if cleanup drops a material detail', () => {
  const dictate = (source, result) => routeResult('dictate', result, {}, source).text;
  for (const [source, result] of [
    ['只展示第二张图。哦，抱歉，第第一张图。', '只展示第二张图。'],
    ['第2个图，sorry，第1个图', '显示第10个图。'],
    ['把数据调整到二零一二年。', '把数据调整到 2021 年。'],
    ['周四，不对周五下午 review API，先别上线。', '周五下午 review API，上线。'],
    ['这个功能先不要发布啊，不要上线，等检查过编码再说。能保留列名吗？', '检查过编码后再发布上线。能保留列名吗？'],
  ]) {
    assert.equal(dictate(source, result), source);
    assert.equal(routeResult('translate', result, {}, source).text, result);
  }
  for (const [source, result] of [
    ['第二张图，sorry，第第一张图。', '图一。'],
    ['第二个方案，不对，第一个方案。', '第 1 个方案。'],
    ['二零一二年', '2012 年'],
    ['从2012年改到2013年', '改到 2013 年。'],
    ['先别发，不对，现在发。', '现在发。'],
    ['今天先不要发', '今天暂缓发送。'],
    ['先别上线，等检查过编码再说。', '检查编码后再决定是否上线。'],
    ['先别上线，等检查过编码再说。不对，现在就上线。', '现在就上线。'],
  ])
    assert.equal(dictate(source, result), result);
  const { instructions } = refinementRequest({ mode: 'dictate', settings: defaults, text: '今天' });
  assert.match(instructions, /last explicit correction/);
  assert.match(instructions, /Never discard a conflicting final fragment/);
});

test('organizing is selectable, keeps the unmodified input, and never changes other modes', () => {
  const text = '嗯，我就是说就是这件事还有一个问题啊，就是先检查原始数据到底发生了什么变化，再决定。';
  const config = (cleanupLevel, mode = 'dictate') =>
    refinementRequest({ mode, text, settings: { ...defaults, cleanupLevel } });
  assert.equal(dictationEditing(defaults), 'organize');
  assert.equal(dictationEditing({ ...defaults, cleanup: false }), 'off');
  assert.equal(dictationEditing({ ...defaults, cleanupLevel: 'light' }), 'light');
  const organized = config('organize'),
    light = config('light');
  assert.equal(organized.input, text);
  assert.equal(light.input, text);
  assert.match(organized.instructions, /主动重组语序/);
  assert.match(organized.instructions, /do not translate, answer/i);
  assert.doesNotMatch(organized.instructions, /summarize or rewrite/);
  assert.match(light.instructions, /wording, order/i);
  assert.equal(selectTextModel(defaults, 'dictate', text), 'gpt-6.2-sol');
  assert.equal(selectTextModel({ ...defaults, cleanupLevel: 'light' }, 'dictate', text), 'gpt-6-luna');
  for (const mode of ['ask', 'translate']) assert.deepEqual(config('organize', mode), config('light', mode));
});

test('task dictation removes conversational padding but preserves genuine questions and scope', () => {
  const text = '你想，那个导入先只支持 CSV 嘛，对吧？别的先不要加。可以预览。就是只要 CSV。失败了能重试吗？';
  const edited = '导入暂时只支持 CSV，可以预览。失败后能重试吗？';
  const mode = 'dictate';
  const request = refinementRequest({ mode, text, settings: defaults });
  assert.equal(request.input, text);
  assert.match(request.instructions, /同一意思只写一次/);
  assert.match(request.instructions, /对吧.*口头填充.*真正的确认/);
  assert.match(request.instructions, /建议不要改成命令/);
  assert.match(request.instructions, /日常聊天保留自然口吻/);
  const english = refinementRequest({ mode, text: 'You know, just import CSV. Can I retry?', settings: defaults });
  assert.match(english.instructions, /State each idea once.*genuine requests for confirmation/);
  const target = { bundleId: 'com.openai.codex' };
  const result = routeResult(mode, edited, target, text);
  assert.equal(new Store('/unused').personalize(result.text, target, mode, null, { raw: text }), edited);
  for (const input of ['你想吃什么？', '我们约的是周五，对吧？', '请保留原话“那个就是我”。']) {
    const { instructions } = refinementRequest({ mode, text: input, settings: defaults });
    assert.equal(instructions, request.instructions);
    assert.equal(routeResult(mode, input, target, input).text, input);
  }
});

test('editing must not silently change literals, decimal percentages, or a negated instruction', () => {
  for (const [raw, edited] of [
    ['只改 src/parser.ts。', '只改 src/parser.js。'],
    ['不要改 price_gap。', '不要改 price_gaps。'],
    ['把 timeLimit 调成 10。', '把 timeout 调成 10。'],
    ['版本是 v2.3.1。', '版本是 v2.3.0。'],
    ['费用不超过 12.5%。', '费用不超过 2.5%。'],
    ['以前没让你发布。', '以前没有看到你发布。'],
    ['用 `git status` 确认。', '用 `git add` 确认。'],
  ])
    assert.equal(routeResult('dictate', edited, {}, raw).text, raw);
  const corrected = '保留第二版，改为 12.5%。';
  assert.equal(
    routeResult('dictate', corrected, {}, '用 13%，不对，保留第二版，改为 12.5%。').text,
    corrected,
  );
});
