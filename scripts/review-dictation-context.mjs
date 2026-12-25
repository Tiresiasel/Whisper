// Read-only. No Store initialization, network calls, transcripts, terms or IDs
// in the report. Replaying the cutoff measures coverage, not accuracy.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';

export function reviewMatches({ history, settings }, now = Date.now()) {
  const since = settings.retentionDays > 0 ? now - settings.retentionDays * 86400000 : 0;
  const logs = [],
    seen = new Set();
  for (const item of history) {
    const time = Date.parse(item.createdAt);
    const log = item.contextMatches;
    if (
      settings.retentionDays === -1 ||
      !(time >= since && time <= now) ||
      !item.id ||
      item.mode !== 'dictate' ||
      item.error ||
      item.retryOf ||
      seen.has(item.id) ||
      log?.policy?.version !== 1 ||
      !Array.isArray(log.recent) ||
      !Array.isArray(log.corrections)
    )
      continue;
    seen.add(item.id);
    logs.push(log);
  }
  const elapsed = logs
    .map((log) => log.elapsedMs)
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  const percentile = (p) => elapsed[Math.ceil(elapsed.length * p) - 1] ?? null;
  const count = (matches) => logs.filter(matches).length;
  const selected = (r) => r.selected === true;
  const replay = [0.55, 0.6, 0.65, 0.7, 0.75, 0.8].map((cutoff) => {
    let recent = 0,
      corrections = 0,
      turns = 0;
    for (const log of logs) {
      const minimum = Math.max(cutoff, (log.recent[0]?.score ?? 0) - log.policy.maxGap);
      const n = Math.min(log.policy.maxRecent, log.recent.filter((r) => r.score >= minimum).length);
      const m = Math.min(log.policy.maxCorrections, log.corrections.filter((r) => r.score >= cutoff).length);
      recent += n;
      corrections += m;
      if (n || m) turns++;
    }
    return { cutoff, turns, recent, corrections };
  });
  return {
    turns: logs.length,
    withHistory: count((log) => log.recent.some(selected)),
    withCorrections: count((log) => log.corrections.some(selected)),
    noReferences: count((log) => !log.recent.some(selected) && !log.corrections.some(selected)),
    semantic: Object.fromEntries(
      ['ready', 'empty', 'timeout', 'unavailable'].map((status) => [
        status,
        count((log) => log.status === status),
      ]),
    ),
    medianMs: percentile(0.5),
    p95Ms: percentile(0.95),
    replay,
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const file = path.join(os.homedir(), 'Library/Application Support/WhisperDesk/state.json');
    const data = JSON.parse(await fs.readFile(file, 'utf8'));
    console.log(JSON.stringify(reviewMatches(data), null, 2));
  } catch {
    console.error('Could not review dictation matches. No changes were made.');
    process.exitCode = 1;
  }
}
