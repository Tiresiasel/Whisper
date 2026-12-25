// Shared with the settings renderer. Credentials and request bodies are supplied
// per call by the main process and never kept in the provider catalogue.
import { isOpenAIKey } from './cloud-options.mjs';

export const textProviders = Object.freeze({
  deepseek: Object.freeze({ name: 'DeepSeek', label: 'DeepSeek V4 Flash', model: 'deepseek-v4-flash' }),
  gemini: Object.freeze({ name: 'Google Gemini', label: 'Gemini 3.6 Flash', model: 'gemini-3.6-flash' }),
});

const endpoints = {
  api: 'https://api.openai.com/v1',
  deepseek: 'https://api.deepseek.com',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
};

const local = (language, en, zh) => language === 'zh' ? zh : en;

// Reject misplaced tokens and malformed headers before contacting a service.
// The model-list request, not this local shape check, verifies access.
export function isProviderKey(provider, key) {
  if (typeof key !== 'string' || key.length > 1000) return false;
  switch (provider) {
    case 'api': return isOpenAIKey(key);
    case 'deepseek': return /^sk-(?!(?:proj|svcacct|admin)-)[a-zA-Z0-9_-]{16,}$/.test(key);
    case 'gemini': return /^(?:AIza|AQ\.)[a-zA-Z0-9._-]{16,}$/.test(key);
    default: return false;
  }
}

async function send(provider, key, body, { signal, fetchImpl = fetch, language }) {
  if (!isProviderKey(provider, key))
    throw Error(local(language, 'Check the provider and API key.', '请检查服务商与 API 密钥。'));
  const deadline = AbortSignal.timeout(body ? 90000 : 12000);
  const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const headers = { Authorization: 'Bearer ' + key };
  const init = {
    method: 'GET',
    headers,
    signal: combined,
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
  };
  if (body) {
    init.method = 'POST';
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  let response, data;
  try {
    combined.throwIfAborted();
    response = await fetchImpl(endpoints[provider] + (body ? '/chat/completions' : '/models'), init);
    if (response.ok && !response.redirected) data = await response.json();
    else await response.body?.cancel();
    combined.throwIfAborted();
  } catch {
    // Neither remote errors nor abort reasons are safe to display or persist.
    if (signal?.aborted)
      throw new DOMException(local(language, 'Cancelled.', '已取消。'), 'AbortError');
    if (deadline.aborted)
      throw new DOMException(local(language, 'Request timed out.', '请求超时。'), 'TimeoutError');
    throw Error(local(language, 'Could not reach the service or read its response.', '无法连接服务或读取响应。'));
  }
  if (response.status === 401 || response.status === 403)
    throw Error(local(language, 'Check your API key and permissions.', '请检查 API 密钥和权限。'));
  if (response.status === 429)
    throw Error(local(language, 'Check your quota or try again later.', '请检查额度或稍后重试。'));
  if (!data || data.error)
    throw Error(local(language, 'The service did not complete this request.', '服务未完成本次请求。'));
  return data;
}

export async function validateProviderKey(provider, key, options = {}) {
  const { data } = await send(provider, key, null, options);
  // OpenAI keys can have restricted model visibility. The separate audio
  // settings check resolves the available transcription models.
  const available = Array.isArray(data) && data.some((entry) => {
    const id = entry?.id;
    if (typeof id !== 'string' || !id.trim()) return false;
    if (provider === 'api') return true;
    const model = textProviders[provider].model;
    return id === model || (provider === 'gemini' && id === 'models/' + model);
  });
  if (!available)
    throw Error(local(options.language, 'The required model is unavailable.', '所需模型不可用。'));
  return true;
}

export async function requestProviderText(provider, key, request, options = {}) {
  const { language } = options;
  if (typeof provider !== 'string' || !Object.hasOwn(textProviders, provider))
    throw Error(local(language, 'Unsupported text provider.', '不支持此文字服务。'));
  const { instructions, input } = request ?? {};
  if (
    typeof instructions !== 'string' || typeof input !== 'string' || !instructions.trim() || !input.trim() ||
    (typeof key === 'string' && key && (instructions.includes(key) || input.includes(key)))
  )
    throw Error(local(language, 'Invalid text request.', '文字请求无效。'));
  const body = {
    model: textProviders[provider].model,
    messages: [
      { role: 'system', content: instructions },
      { role: 'user', content: input },
    ],
  };
  if (provider === 'deepseek') body.thinking = { type: 'disabled' };
  const { choices } = await send(provider, key, body, options);
  const choice = Array.isArray(choices) && choices[0];
  const message = choice?.message;
  const text = typeof message?.content === 'string' ? message.content.trim() : '';
  if (
    choice?.finish_reason !== 'stop' || !text || (message.role != null && message.role !== 'assistant') ||
    message.refusal || message.tool_calls?.length || message.function_call || text.includes(key) ||
    /<\/?(?:think|thinking|reasoning|analysis)\b/i.test(text)
  )
    throw Error(local(language, 'No complete text response.', '未收到完整文字结果。'));
  return { text };
}
