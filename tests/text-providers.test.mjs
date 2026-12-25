import test from 'node:test';
import assert from 'node:assert/strict';
import { isProviderKey, textProviders, requestProviderText, validateProviderKey } from '../src/text-providers.mjs';
import { selectTextModel } from '../src/intelligence.mjs';

// Only synthetic fixtures and injected transports. No provider is contacted.
const keys = {
  api: 'sk-proj-' + 'synthetic-openai-only',
  deepseek: 'sk-' + 'synthetic-deepseek-only',
  gemini: 'AIza' + 'synthetic-gemini-only',
};
const roots = {
  api: 'https://api.openai.com/v1',
  deepseek: 'https://api.deepseek.com',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
};
const models = { deepseek: 'deepseek-v4-flash', gemini: 'gemini-3.6-flash' };
const input = { instructions: 'Edit punctuation.', input: 'See you then' };
const complete = { finish_reason: 'stop', message: { role: 'assistant', content: 'See you then.' } };
const fixture = (content) => async () => Response.json(content);

test('provider catalogue is immutable and independent of the pinned OpenAI model and quality profile', () => {
  assert.deepEqual(Object.keys(textProviders).sort(), Object.keys(models));
  assert.ok(Object.isFrozen(textProviders));
  for (const [id, model] of Object.entries(models)) {
    assert.ok(Object.isFrozen(textProviders[id]));
    assert.equal(textProviders[id].model, model);
    const settings = { textProvider: id, apiTextModel: 'custom', quality: 'fast', textModel: 'account' };
    for (const mode of ['dictate', 'translate', 'ask'])
      assert.equal(selectTextModel(settings, mode, input.input, ['gpt-6-luna']), model);
  }
});

test('key validation sends a single authenticated GET to the matching model catalogue', async () => {
  for (const [id, root] of Object.entries(roots)) {
    const requests = [];
    const valid = await validateProviderKey(id, keys[id], {
      fetchImpl: async (url, init) => {
        requests.push([url, init]);
        return Response.json({ data: [{ id: models[id] || 'limited-access-model' }] });
      },
    });
    assert.equal(valid, true);
    assert.equal(requests.length, 1);
    const [[url, init]] = requests;
    assert.equal(url, root + '/models');
    assert.equal(init.method, 'GET');
    assert.equal(init.body, undefined);
    assert.equal(init.redirect, 'error');
    assert.equal(init.credentials, 'omit');
    assert.deepEqual(init.headers, { Authorization: 'Bearer ' + keys[id] });
  }
  assert.equal(await validateProviderKey('gemini', keys.gemini, {
    fetchImpl: fixture({ data: [{ id: 'models/' + models.gemini }] }),
  }), true);
});

test('missing permissions, malformed model lists and unavailable fixed models are rejected', async () => {
  for (const id of Object.keys(keys)) {
    for (const data of [undefined, {}, [], [null], [{ id: ' ' }], [{ id: 2 }]]) {
      await assert.rejects(validateProviderKey(id, keys[id], { fetchImpl: fixture({ data }) }), /model/);
    }
    if (id !== 'api')
      await assert.rejects(validateProviderKey(id, keys[id], {
        fetchImpl: fixture({ data: [{ id: 'different-model' }] }),
        language: 'zh',
      }), /模型/);
    await assert.rejects(validateProviderKey(id, keys[id], {
      fetchImpl: async () => Response.json({ data: [{ id: models[id] }] }, { status: 403 }),
    }), /permissions/);
  }
});

test('invalid inputs, mixed credentials and arbitrary hosts fail before fetch', async () => {
  let calls = 0;
  const options = { fetchImpl: async () => { calls++; } };
  for (const [id, key] of [
    ['api', keys.gemini], ['gemini', keys.deepseek], ['deepseek', keys.api],
    ['gemini', ''], ['deepseek', 'sk-abc'], ['api', null],
    ['api', keys.api + '\r\nInjected: 1'], ['deepseek', 'sk-' + 'a'.repeat(1000)],
    ['unknown', keys.api], ['__proto__', keys.gemini], ['https://example.invalid', keys.deepseek],
  ]) {
    assert.equal(isProviderKey(id, key), false);
    await assert.rejects(validateProviderKey(id, key, options), /key/);
    await assert.rejects(requestProviderText(id, key, input, options));
  }
  for (const id of ['api', 'chatgpt', 'constructor', 'toString'])
    await assert.rejects(requestProviderText(id, keys.api, input, options), /Unsupported/);
  for (const request of [null, {}, { ...input, input: '  ' }, { ...input, instructions: [input] },
    { ...input, input: keys.gemini }])
    await assert.rejects(requestProviderText('gemini', keys.gemini, request, options), /Invalid/);
  assert.equal(calls, 0);
});

test('only instructions and utterance are sent to the chosen text endpoint; only assistant content returns', async () => {
  for (const [id, model] of Object.entries(models)) {
    const calls = [];
    const request = { ...input, url: 'https://example.invalid', model: 'wrong-model',
      context: { selection: 'local-only' }, dictionary: ['local-only'], settings: { key: 'local-only' } };
    const result = await requestProviderText(id, keys[id], request, {
      fetchImpl: async (url, init) => {
        calls.push([url, init]);
        return Response.json({
          choices: [{ ...complete, message: { ...complete.message, reasoning_content: 'private reasoning' } }],
        });
      },
    });
    assert.deepEqual(result, { text: 'See you then.' });
    assert.equal(calls.length, 1);
    const [[url, init]] = calls;
    assert.equal(url, roots[id] + '/chat/completions');
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'error');
    assert.equal(init.credentials, 'omit');
    assert.equal(init.headers.Authorization, 'Bearer ' + keys[id]);
    assert.equal(init.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(init.body), {
      model,
      messages: [
        { role: 'system', content: input.instructions },
        { role: 'user', content: input.input },
      ],
      ...(id === 'deepseek' ? { thinking: { type: 'disabled' } } : {}),
    });
  }
});

test('truncation, refusals, reasoning-only output, tool calls and key echoes cannot become inserted text', async () => {
  const message = (patch) => ({ ...complete, message: { ...complete.message, ...patch } });
  for (const first of [
    null, {}, { ...complete, finish_reason: 'length' }, { ...complete, finish_reason: 'content_filter' },
    { ...complete, finish_reason: undefined }, message({ content: ' ' }), message({ content: ['part'] }),
    message({ content: null, reasoning_content: 'private' }), message({ content: '<think>private</think>reply' }),
    message({ role: 'reasoning' }), message({ refusal: 'refused' }), message({ tool_calls: [{}] }),
    message({ function_call: {} }),
    message({ content: 'echo ' + keys.deepseek }),
  ]) {
    await assert.rejects(requestProviderText('deepseek', keys.deepseek, input, {
      fetchImpl: fixture({ choices: [first, complete] }),
    }), /complete text/);
  }
});

test('failures do not retry, reveal credentials, echo server text or include raw exceptions', async () => {
  const secret = keys.gemini + ' raw server detail';
  for (const [reply, pattern] of [
    [() => Response.json({ error: { message: secret } }, { status: 401 }), /密钥/],
    [() => new Response(secret, { status: 429 }), /额度/],
    [() => new Response(secret, { status: 500 }), /服务/],
    [() => Response.json({ choices: [complete], error: { message: secret } }), /服务/],
    [() => new Response(secret), /响应/],
    [() => { throw Error(secret); }, /服务/],
  ]) {
    let calls = 0;
    await assert.rejects(requestProviderText('gemini', keys.gemini, input, {
      language: 'zh',
      fetchImpl: async () => { calls++; return reply(); },
    }), (error) => {
      assert.match(error.message, pattern);
      assert.doesNotMatch(error.message, /synthetic|raw server/);
      assert.equal(error.cause, undefined);
      return true;
    });
    assert.equal(calls, 1);
  }
});

test('cancel before dispatch or during response reading without surfacing the abort reason', async () => {
  const controller = new AbortController();
  let calls = 0;
  const options = {
    signal: controller.signal,
    fetchImpl: async (_url, { signal }) => {
      calls++;
      return { ok: true, json: async () => {
        controller.abort(Error(keys.deepseek));
        signal.throwIfAborted();
      } };
    },
  };
  const cancelled = { name: 'AbortError', message: 'Cancelled.' };
  await assert.rejects(requestProviderText('deepseek', keys.deepseek, input, options), cancelled);
  await assert.rejects(validateProviderKey('deepseek', keys.deepseek, options), cancelled);
  assert.equal(calls, 1);
});

test('90-second timeout remains active while reading the response', async (t) => {
  const deadline = new AbortController();
  const timeout = t.mock.method(AbortSignal, 'timeout', () => deadline.signal);
  const fetchImpl = async (_url, { signal }) => ({
    ok: true,
    json: async () => {
      deadline.abort();
      signal.throwIfAborted();
    },
  });
  await assert.rejects(requestProviderText('deepseek', keys.deepseek, input, { fetchImpl }), { name: 'TimeoutError' });
  assert.deepEqual(timeout.mock.calls[0].arguments, [90000]);
});
