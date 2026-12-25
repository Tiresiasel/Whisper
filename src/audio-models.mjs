import { apiModels } from './intelligence.mjs';
// Reviewed against OpenAI file transcription docs on 2026-12-16.
// Model listing does not establish endpoint compatibility: only reviewed aliases are eligible.
import { audioModels } from './cloud-options.mjs';
export { audioModels };
// The catalog does not consistently include a shutdown_date for a deprecated model.
export const retires = {
  'whisper-1': '2027-02-26',
  'gpt-4o-transcribe': '2027-02-26',
  'gpt-4o-mini-transcribe': '2027-02-26',
};
const day = 86400000;
export function audioCheckDue(check = {}, now = Date.now()) {
  const elapsed = now - Date.parse(check.lastAttemptAt || '');
  return !Number.isFinite(elapsed) || elapsed < 0 || elapsed >= (check.error ? day : 7 * day);
}
export function compatibleAudioModels(models, now = Date.now()) {
  return audioModels.filter(
    (id) =>
      (!retires[id] || Date.parse(retires[id]) > now) &&
      models.some((m) => m.id === id && (!m.shutdown_date || Date.parse(m.shutdown_date) > now)),
  );
}
export function selectAudioModel(models, current, now = Date.now()) {
  const available = compatibleAudioModels(models, now);
  return available.includes('gpt-transcribe')
    ? 'gpt-transcribe'
    : available.includes(current)
      ? current
      : available[0];
}
export async function refreshAudioModels({
  store,
  key,
  isCurrent = () => true,
  fetchImpl = fetch,
  now = Date.now(),
}) {
  if (!key) return;
  const previous = store.data.audioModelCheck || {};
  const lastAttemptAt = new Date(now).toISOString();
  let check;
  try {
    const response = await fetchImpl('https://api.openai.com/v1/models', {
      headers: { Authorization: `Bearer ${key}` },
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw Error(`HTTP ${response.status}`);
    const body = await response.json();
    if (!Array.isArray(body.data)) throw Error('Invalid model list');
    if (!isCurrent()) return;
    const selected = selectAudioModel(body.data, store.data.settings.audioModel, now);
    check = {
      lastAttemptAt,
      lastCheckedAt: lastAttemptAt,
      available: compatibleAudioModels(body.data, now),
      textModels: apiModels.filter((id) =>
        body.data.some((m) => m.id === id && (!m.shutdown_date || Date.parse(m.shutdown_date) > now)),
      ),
      liveAvailable: body.data.some(
        (m) => m.id === 'gpt-live-transcribe' && (!m.shutdown_date || Date.parse(m.shutdown_date) > now),
      ),
      error: selected ? '' : '账户未返回已适配的可用语音模型，已保留原设置。',
    };
    // Re-read current mode after the request: a user may pin a model while the check is running.
    if (selected && store.data.settings.audioModelMode === 'auto') store.data.settings.audioModel = selected;
  } catch {
    if (!isCurrent()) return;
    check = {
      ...previous,
      lastAttemptAt,
      error: '检查未完成，已保留原模型；请检查网络和 API Key，稍后重试。',
    };
  }
  store.data.audioModelCheck = check;
  await store.save();
  return check;
}
