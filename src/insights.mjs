// Use local calendar days, including across travel and DST. No user activity outside Whisper is sampled.
export function dayKey(date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}
export function offsetDay(date, n) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + n, 12);
}
export function wordCount(text = '') {
  return (
    text.match(
      /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{Script=Latin}\p{N}\p{Script=Hangul}\p{Script=Cyrillic}]+(?:['’-][\p{L}\p{N}]+)*/gu,
    ) || []
  ).length;
}
export function insights(data, now = new Date()) {
  let words = 0,
    recordings = 0,
    duration = 0,
    cur = 0,
    longest = 0,
    last;
  const daily = new Map(),
    personal = { glossary: 0, style: 0, corrections: 0 };
  const { history, settings, dictionary } = data;
  const terms = new Set(dictionary.map((w) => w.term.toLowerCase()));
  for (const entry of history) {
    if (entry.error || !entry.text || entry.mode === 'ask') continue;
    const date = new Date(entry.createdAt);
    if (!Number.isFinite(date.getTime()) || date > now) continue;
    const day = dayKey(date),
      amount = wordCount(entry.transcript || entry.text);
    if (!amount) continue;
    recordings++;
    words += amount;
    duration += Math.max(0, Number(entry.duration) || 0);
    daily.set(day, (daily.get(day) || 0) + amount);
    if (entry.corrected) personal.corrections++;
    else if (entry.mode === 'dictate' && (entry.appWritingStyle ?? !!settings.appStyles?.[entry.bundleId]))
      personal.style++;
    else if (
      terms.size &&
      entry.text
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .some((w) => terms.has(w))
    )
      personal.glossary++;
  }
  for (const d of [...daily.keys()].sort()) {
    cur = last === dayKey(offsetDay(new Date(d + 'T12:00:00'), -1)) ? cur + 1 : 1;
    longest = Math.max(longest, cur);
    last = d;
  }
  if (last !== dayKey(now) && last !== dayKey(offsetDay(now, -1))) cur = 0;
  return {
    words,
    duration,
    daily,
    recordings,
    activeDays: daily.size,
    current: cur,
    longest,
    speed: duration ? Math.round((words * 60) / duration) : 0,
    saved: Math.max(0, (words * 60) / 40 - duration),
    personal,
  };
}
