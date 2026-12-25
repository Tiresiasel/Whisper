import { selectTextModel, refineWithAPI } from './intelligence.mjs';
import { requestProviderText, textProviders } from './text-providers.mjs';
import { lightweightModel } from './settings.mjs';

// Dictation and writing preferences use the same model selection and transport.
// There is no credential lookup, provider switching or paid retry in this layer.
export async function resolveTextModel(settings, mode, text, available, listModels, signal) {
  let options = settings;
  if (
    settings.textProvider === 'chatgpt' &&
    !settings.textModel &&
    settings.textModelMode === 'lightweight'
  ) {
    options = { ...settings, textModel: lightweightModel(await listModels({ signal })) };
    signal?.throwIfAborted();
  }
  return selectTextModel(options, mode, text, available);
}

export function submitText({ settings, key, chat, providerKeys, channel, fetchImpl }, args) {
  const { textProvider, interfaceLanguage: language } = settings;
  const { request, model, signal } = args;
  signal?.throwIfAborted();
  if (textProvider === 'api')
    return channel ? channel.submit(args) : refineWithAPI({ ...args, key, fetchImpl });
  if (textProvider === 'chatgpt') return chat.streamResponse({ ...request, model, signal });
  if (Object.hasOwn(textProviders, textProvider))
    return requestProviderText(textProvider, providerKeys.get(textProvider), request, {
      signal,
      language,
      fetchImpl,
    });
  throw Error('Unsupported text service.');
}
