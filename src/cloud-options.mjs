// This module intentionally has no dependency on the store or any learning code.
// Only a closed set of protocol options may accompany the current microphone turn.
import { languages, regionalOptions } from '../renderer/languages.js';
export const audioModels = Object.freeze([
  'gpt-transcribe',
  'gpt-4o-mini-transcribe',
  'gpt-4o-transcribe',
  'whisper-1',
]);
export const liveModel = 'gpt-live-transcribe';
export const turnModel = 'gpt-transcribe';
export const streamModel = (s) => (s.streamModel === turnModel ? turnModel : liveModel);
const spoken = new Set(
  'af am ar as az be bg bn bo br bs ca cs cy da de el en es et eu fa fi fo fr gl gu ha haw he hi hr ht hu hy id is it ja jw ka kk km kn ko la lb ln lo lt lv mg mi mk ml mn mr ms mt my ne nl nn no oc pa pl ps pt ro ru sa sd si sk sl sn so sq sr su sv sw ta te tg th tk tl tr tt uk ur uz vi yi yo yue zh'.split(
    ' ',
  ),
);
const targets = new Set(languages.map(([id]) => id));
const variants = new Map(regionalOptions);
export function audioSettings(settings) {
  return {
    audioModel: audioModels.includes(settings.audioModel) ? settings.audioModel : 'gpt-transcribe',
    streamModel: streamModel(settings),
    language: spoken.has(settings.language) ? settings.language : '',
    mixedLanguage: settings.mixedLanguage === true,
  };
}
export function languageSettings(settings) {
  const languageVariants = {};
  for (const [language, values] of variants) {
    const chosen = settings.languageVariants?.[language];
    if (values.includes(chosen)) languageVariants[language] = chosen;
  }
  return {
    languageVariants,
    targetLanguage: targets.has(settings.targetLanguage) ? settings.targetLanguage : 'English (UK)',
    secondaryTargetLanguage: targets.has(settings.secondaryTargetLanguage)
      ? settings.secondaryTargetLanguage
      : 'Chinese (Simplified)',
    translationOutput: settings.translationOutput === 'bilingual' ? 'bilingual' : 'single',
  };
}

// Reject accidental pastes and other providers' tokens before authentication.
export function isOpenAIKey(value) {
  return typeof value === 'string' && /^sk-[A-Za-z0-9_-]{16,997}$/.test(value);
}
