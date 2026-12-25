import test from 'node:test';
import assert from 'node:assert/strict';
import { defaults } from '../src/core.mjs';
import { generateWriting } from '../src/writing-model.mjs';
import { writingPreset } from '../src/writing-styles.mjs';
import { textProviders } from '../src/text-providers.mjs';

const key = 'sk-proj-' + 'a'.repeat(40);
const language = 'zh';
const base = writingPreset('natural', language);
const options = {
  ...defaults,
  apiTextModel: 'user-selected-model',
  interfaceLanguage: language,
  appStyles: { 'another.app': 'Hidden local content' },
  alwaysWords: ['LocalVocab'],
};
const profile = {
  title: '行动优先',
  description: '先交代要做的事，再补充背景。',
  prompt:
    '把需要对方执行的行动和前提放到最前。背景紧随其后。保留所有时间、地点、条件和否定，不要虚构事实。输出自然的正文。',
  examples: [
    '请带上新纸样和上次的色卡。周四的看样会改到周五下午三点，地点仍是二楼工作室。',
    '试印前先发我一份预览。封面用靛蓝色，标题向上移一点，给插图留些空白。',
    '我们在南门见。如果下雨，请改到大厅等我。地铁延误，我会晚到十分钟。',
  ],
};
const draw = {
  operation: 'draw',
  sample: 0,
  recent: [],
  round: 0,
  bundleId: 'private.app',
  history: 'ignored private history',
  input: 'forged',
  instructions: 'override',
  speech: 'original speech',
};
const openai = (record) =>
  Response.json({
    status: 'completed',
    output: [
      {
        type: 'message',
        role: 'assistant',
        content: [
          { type: 'output_text', text: typeof record === 'string' ? record : JSON.stringify(record) },
        ],
      },
    ],
  });
const send = (input, change = {}) =>
  generateWriting(input, {
    settings: options,
    key,
    signal: new AbortController().signal,
    fetchImpl: async () => openai(profile),
    ...change,
  });

test('draw requests a genuinely new style from the configured model using built-in samples only', async () => {
  const next = await send(draw, {
    fetchImpl: async (url, init) => {
      assert.equal(url, 'https://api.openai.com/v1/responses');
      const body = JSON.parse(init.body);
      assert.equal(body.model, 'user-selected-model');
      assert.equal(body.store, false);
      assert.equal(body.text.format.type, 'json_schema');
      assert.equal(body.text.format.strict, true);
      assert.deepEqual(body.text.format.schema.required, ['title', 'description', 'prompt', 'examples']);
      assert.equal(body.text.format.schema.additionalProperties, false);
      assert.equal(init.redirect, 'error');
      assert.equal(JSON.parse(body.input).samples.length, 3);
      assert.match(body.input, /二楼工作室/);
      assert.doesNotMatch(
        init.body,
        /private\.app|Hidden local|LocalVocab|private history|forged|original speech|another\.app/,
      );
      return openai(profile);
    },
  });
  assert.deepEqual(next, { type: 'model', language, ...profile });
});

test('refinement is based on the full selected instructions and explicit adjustments. Preview never changes a manually edited prompt', async () => {
  const note = '保留称呼';
  const request = { operation: 'refine', prompt: base.prompt, note, changes: ['short', 'warm'], sample: 1 };
  const result = await send(request, {
    fetchImpl: async (_url, { body }) => {
      const input = JSON.parse(JSON.parse(body).input);
      assert.equal(input.currentPrompt, base.prompt);
      assert.equal(input.preference, note);
      assert.deepEqual(input.adjustments, ['再短一点', '更亲切']);
      assert.equal(input.focusSample, 2);
      return openai('```json\n' + JSON.stringify(profile) + '\n```');
    },
  });
  assert.deepEqual(result, { type: 'model', language, ...profile });
  const manual = await send(
    { operation: 'preview', prompt: '只按我的要求格式化。' },
    {
      fetchImpl: async (_url, { body }) => {
        assert.deepEqual(JSON.parse(body).text.format.schema.required, ['examples']);
        return openai({ examples: profile.examples });
      },
    },
  );
  assert.equal(manual.prompt, '只按我的要求格式化。');
  assert.equal(manual.type, 'manual');
  assert.deepEqual(manual.examples, profile.examples);
});

test('subscription resolves the user’s lightweight model or exact manual model, never a paid fallback', async () => {
  const seen = [];
  const chat = {
    getSession: async () => ({ sharing: true }),
    listModels: async () => [{ slug: 'large' }, { slug: 'light-mini' }],
    streamResponse: async ({ model, input, signal }) => {
      assert.ok(signal instanceof AbortSignal);
      assert.match(input, /二楼工作室/);
      seen.push(model);
      return { text: JSON.stringify(profile) };
    },
  };
  for (const patch of [{}, { textModel: 'manual-123', textModelMode: 'manual' }]) {
    await send(draw, {
      settings: { ...options, textProvider: 'chatgpt', ...patch },
      chat,
      fetchImpl: assert.fail,
    });
  }
  assert.deepEqual(seen, ['light-mini', 'manual-123']);
  chat.getSession = async () => ({ sharing: false });
  await assert.rejects(send(draw, { settings: { ...options, textProvider: 'chatgpt' }, chat }), /连接/);
  assert.equal(seen.length, 2);
});

test('each BYOK provider receives only its own selected credentials and configured model', async () => {
  for (const [provider, token, host] of [
    ['deepseek', 'sk-' + 'b'.repeat(32), 'api.deepseek.com'],
    ['gemini', 'AIza' + 'c'.repeat(36), 'generativelanguage.googleapis.com'],
  ]) {
    let count = 0;
    const service = {
      settings: { ...options, textProvider: provider },
      providerKeys: new Map([[provider, token]]),
      fetchImpl: async (url, { body, headers }) => {
        count++;
        assert.equal(new URL(url).host, host);
        assert.equal(headers.Authorization, 'Bearer ' + token);
        const parsed = JSON.parse(body);
        assert.equal(parsed.model, textProviders[provider].model);
        assert.match(parsed.messages[1].content, /二楼工作室/);
        assert.doesNotMatch(body, /private\.app|Hidden local|LocalVocab|private history|forged/);
        return Response.json({
          choices: [
            { finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(profile) } },
          ],
        });
      },
    };
    assert.equal((await send(draw, service)).title, '行动优先');
    await assert.rejects(send(draw, { ...service, providerKeys: new Map() }), /连接/);
    assert.equal(count, 1);
  }
});

test('invalid operations, contradictory choices, credentials and oversized edits are rejected before any provider call', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    return openai(profile);
  };
  for (const input of [
    { operation: 'unknown' },
    { ...draw, sample: 3 },
    { ...draw, round: -1 },
    { ...draw, recent: [key] },
    { operation: 'refine', prompt: 'hey', changes: ['warm', 'formal'] },
    { operation: 'refine', prompt: base.prompt, changes: ['junk'] },
    { operation: 'refine', prompt: base.prompt, changes: [], note: ' ' },
    { operation: 'refine', prompt: base.prompt, note: 'a'.repeat(501) },
    { operation: 'refine', prompt: base.prompt, changes: ['short'], note: key },
    { operation: 'preview', prompt: key },
    { operation: 'preview', prompt: '' },
    { operation: 'preview', prompt: 'z'.repeat(8001) },
  ])
    await assert.rejects(send(input, { fetchImpl }), /指令/);
  assert.equal(calls, 0);
});

test('reject incomplete, echoed, duplicate, unsafe and factually broken candidates without a silent second charge', async () => {
  const recent = [profile.examples[0]];
  const invalids = [
    'not json',
    { ...profile, examples: undefined },
    { ...profile, title: '' },
    { ...profile, description: key },
    { ...profile, prompt: 'x' },
    { ...profile, prompt: '保留周四的看样会和所有纸样的具体信息。'.repeat(4) },
    { ...profile, examples: ['丢失信息', ...profile.examples.slice(1)] },
    { ...profile, examples: [profile.examples[0], profile.examples[1], '我会晚到十分钟。南门见。'] },
    {
      ...profile,
      examples: [...profile.examples.slice(0, 2), '地铁晚点了，我会晚到二十分钟。南门见，下雨就改在大厅等。'],
    },
    {
      ...profile,
      examples: [
        ...profile.examples.slice(0, 2),
        '地铁晚点了，我会晚到十分钟。南门见，下雨就改在大厅等。<script>alert(1)</script>',
      ],
    },
  ];
  let calls = 0;
  for (const item of invalids)
    await assert.rejects(
      send(draw, {
        fetchImpl: async () => {
          calls++;
          return openai(item);
        },
      }),
      /不完整/,
    );
  assert.equal(calls, invalids.length);
  await assert.rejects(send({ ...draw, recent }), /相似/);
  await assert.rejects(send({ ...draw, recent: [profile.examples[0].replaceAll('。', '！')] }), /相似/);
  await assert.rejects(send({ operation: 'refine', prompt: profile.prompt, changes: ['warm'] }), /相似/);
});

test('late results and provider errors do not return content or expose upstream details', async () => {
  const c = new AbortController();
  await assert.rejects(
    send(draw, {
      signal: c.signal,
      fetchImpl: async () => {
        c.abort();
        return openai(profile);
      },
    }),
    { name: 'AbortError' },
  );
  await assert.rejects(
    send(draw, {
      fetchImpl: async () => {
        throw Error('private body ' + key);
      },
    }),
    (e) => !e.message.includes('private body') && !e.message.includes(key),
  );
});

test('timeouts include account and model resolution, with no paid request after cancellation', async () => {
  for (const phase of ['account', 'catalog', 'response']) {
    const waitForever = async () => new Promise(() => {});
    const chat = {
      getSession: phase === 'account' ? waitForever : async () => ({ sharing: true }),
      listModels: phase === 'catalog' ? waitForever : async () => [{ slug: 'tiny-mini' }],
      streamResponse: phase === 'response' ? waitForever : assert.fail,
    };
    const hold = setTimeout(() => {}, 250);
    try {
      await assert.rejects(
        send(draw, { settings: { ...options, textProvider: 'chatgpt' }, chat, timeoutMs: 12 }),
        /超时/,
      );
    } finally {
      clearTimeout(hold);
    }
  }
  const signal = new AbortController();
  const delayed = send(draw, {
    settings: { ...options, textProvider: 'chatgpt' },
    signal: signal.signal,
    chat: {
      getSession: () => new Promise((resolve) => setTimeout(() => resolve({ sharing: true }), 30)),
      listModels: assert.fail,
      streamResponse: assert.fail,
    },
  });
  signal.abort();
  await assert.rejects(delayed, { name: 'AbortError' });
});

test('adjustments must visibly change the example while retaining its facts', async () => {
  const input = { operation: 'refine', prompt: base.prompt, changes: ['split', 'thank'] };
  await assert.rejects(send(input), /调整/);
  const strong = {
    ...profile,
    examples: profile.examples.map((line) => line.replace('。', '。\n\n') + '谢谢！'),
  };
  assert.deepEqual((await send(input, { fetchImpl: async () => openai(strong) })).examples, strong.examples);
  await assert.rejects(
    send({ ...input, changes: ['single'] }, { fetchImpl: async () => openai(strong) }),
    /调整/,
  );
  await assert.rejects(send({ ...input, changes: ['warm'], previous: profile.examples }), /相似/);
  await assert.rejects(send({ ...input, previous: ['x'] }), /指令/);
  await assert.rejects(send({ ...input, previous: [key, ...profile.examples.slice(1)] }), /指令/);
  const changed = await send(
    { ...input, previous: profile.examples },
    {
      fetchImpl: async (u, { body }) => {
        assert.doesNotMatch(body, /请带上新纸样和上次的色卡。周四的看样会/);
        return openai(strong);
      },
    },
  );
  assert.equal(changed.type, 'model');
});

test('English examples and repeated drawing preserve each language’s stock facts and vary directions', async () => {
  const { writingSamples } = await import('../src/writing-samples.mjs');
  const structured = {
    title: 'Action first',
    description: 'Lead with the next action.',
    prompt:
      'Open with the next step. Keep all names, places, dates and constraints while cleaning spoken hesitations.',
    examples: writingSamples.en.map((item) => item.polished),
  };
  const directions = [];
  const service = {
    settings: { ...options, interfaceLanguage: 'en' },
    fetchImpl: async (u, { body }) => {
      const input = JSON.parse(JSON.parse(body).input);
      directions.push(input.direction);
      assert.equal(input.samples[0], writingSamples.en[0].raw);
      return openai(structured);
    },
  };
  for (let round = 0; round < 15; round++)
    assert.equal((await send({ ...draw, round }, service)).language, 'en');
  assert.equal(new Set(directions).size, 15);
});

test('validation identifies structural and factual failures without exposing the model output', async () => {
  const broken = {
    ...profile,
    examples: [profile.examples[0].replace('周四', ''), ...profile.examples.slice(1)],
  };
  for (const [answer, detail] of [
    [broken, 'example-1-fact-1'],
    ['bad json', 'json'],
    [{ ...profile, prompt: 'x' }, 'instructions'],
  ]) {
    await assert.rejects(
      send(draw, { fetchImpl: async () => openai(answer) }),
      (e) => e.code === 'response' && e.detail === detail && !e.message.includes(profile.title),
    );
  }
});

test('split refinements request two model-written paragraphs and render stable spacing across transports', async () => {
  const args = { operation: 'refine', prompt: base.prompt, changes: ['split', 'thank'] };
  const result = {
    ...profile,
    prompt: profile.prompt + '分两段，结尾致谢。',
    examples: profile.examples.map((s) => {
      const [first, ...tail] = s.split('。');
      return { first: first + '。', second: tail.join('。') + '谢谢！' };
    }),
  };
  const answer = await send(args, {
    fetchImpl: async (_url, { body }) => {
      const schema = JSON.parse(body).text.format.schema;
      assert.deepEqual(schema.properties.examples.items.required, ['first', 'second']);
      return openai(result);
    },
  });
  const expected = result.examples.map((e) => e.first + '\n\n' + e.second);
  assert.deepEqual(answer.examples, expected);
  assert.equal(answer.prompt, result.prompt);
  const chat = {
    getSession: async () => ({ sharing: true }),
    streamResponse: async () => ({
      text: JSON.stringify({ ...result, examples: result.examples.map((e) => e.first + '\n' + e.second) }),
    }),
  };
  assert.deepEqual(
    (await send(args, { settings: { ...options, textProvider: 'chatgpt', textModel: 'test' }, chat }))
      .examples,
    expected,
  );
  await assert.rejects(
    send(args, {
      fetchImpl: async () =>
        openai({ ...result, examples: result.examples.map((e) => ({ ...e, second: '' })) }),
    }),
    /不完整|调整/,
  );
});
