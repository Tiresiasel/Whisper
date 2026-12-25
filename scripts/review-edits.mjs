// Read-only review. Never instantiate Store (load can prune and save data).
// The summary contains counts only, with no terms, transcripts, paths or IDs.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { changedWords, correctedTerm, isFactChange } from '../src/corrections.mjs';
import { looksPrivate, plainWords } from '../src/lexicon.mjs';
import { permittedApps } from '../src/visible-words.mjs';
import { wordID } from '../src/vocabulary.mjs';

const week = 7 * 86400000;
const compact = (s) => s.replace(/\s/gu, '');
const letters = (s) => compact(s).replace(/\p{P}/gu, '');
function localDay(time) {
  const date = new Date(time);
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}
const increment = (counts, key) => {
  counts[key] = (counts[key] ?? 0) + 1;
};

function classify(before, after) {
  if (before === after) return 'reverted';
  if (compact(before) === compact(after))
    return before.split(/\r?\n/).length === after.split(/\r?\n/).length ? 'spacing' : 'lineBreaks';
  if (letters(before) === letters(after)) return 'punctuation';
  if (before.toLowerCase() === after.toLowerCase()) return 'letterCase';
  if (after.startsWith(before)) return 'continuation';
  if (before.startsWith(after)) return 'truncation';
  if (Math.max(before.length, after.length) > 4000) return 'other';
  const { original, replacement } = changedWords(before, after);
  if (isFactChange(original) || isFactChange(replacement) || /\p{N}/u.test(original + replacement))
    return 'possibleFactChange';
  return correctedTerm(before, after) ? 'shortReplacement' : 'other';
}

export function reviewEdits(data, rows, start, end) {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start)
    throw Error('Invalid review window.');
  const included = (time) => time >= start && time < end;
  const scopes = new Set(permittedApps(data.settings).map((item) => item.bundleId.toLowerCase()));
  const forgotten = new Set(data.forgottenWords);
  const result = {
    dictations: 0,
    retries: 0,
    failed: 0,
    outOfScope: 0,
    capture: {},
    readableWithoutObservedEdit: 0,
    editedRecordings: 0,
    target: {},
    history: {},
    targetSnapshots: 0,
    multipleTargetSnapshots: 0,
    distinctChangedTargets: 0,
    formatting: {},
    context: {},
    overlap: { measured: 0, kept: 0, added: 0, removed: 0 },
    reading: {
      retainedAppTerms: 0,
      retainedSightings: 0,
      qualifiedAppTerms: 0,
      qualifiedBeforeReplacement: 0,
    },
    spelling: {
      candidates: 0,
      consistentRepeatedPairs: 0,
      conflictingOriginals: 0,
      recordingsWithRepeatedPairs: 0,
      crossDayPairs: 0,
      laterDayAgreement: 0,
      laterDayConflict: 0,
    },
  };
  // The rolling cache has finite capacity. Never interpret these totals as
  // complete screen activity or count an observation made after the edit.
  const evidence = new Map();
  if (
    data.settings.learnVisibleWords &&
    data.settings.learnFrequentWords &&
    data.settings.retentionDays !== -1
  ) {
    for (const row of rows) {
      if (!scopes.has(row?.scope) || !Array.isArray(row.times) || forgotten.has(row.id)) continue;
      const times = [];
      for (const time of row.times) {
        if (Number.isSafeInteger(time) && included(time) && (!times.length || time - times.at(-1) >= 300000))
          times.push(time);
      }
      if (!times.length) continue;
      result.reading.retainedAppTerms++;
      result.reading.retainedSightings += times.length;
      if (times.length < 3 || !row.term || looksPrivate(row.term) || wordID(row.term) !== row.id) continue;
      result.reading.qualifiedAppTerms++;
      evidence.set(row.scope + '/' + row.id, times[2]);
    }
  }
  const seen = new Set(),
    pairs = new Map();
  for (const h of data.history) {
    const time = Date.parse(h.createdAt);
    if (!included(time) || h.mode !== 'dictate' || !h.id) continue;
    if (h.retryOf || seen.has(h.id)) {
      result.retries++;
      continue;
    }
    seen.add(h.id);
    if (h.error) {
      result.failed++;
      continue;
    }
    result.dictations++;
    const scope = h.bundleId?.toLowerCase();
    if (!scopes.has(scope)) {
      result.outOfScope++;
      continue;
    }
    const capture = ['denied', 'notAttempted', 'unavailable', 'unverified', 'verified', 'readable'].includes(
      h.editCapture,
    )
      ? h.editCapture
      : 'unknown';
    increment(result.capture, capture);
    const outcome = ['late', 'empty', 'unused', 'applied'].includes(h.contextOutcome)
      ? h.contextOutcome
      : 'none';
    increment(result.context, outcome);
    const edits = (h.localEdits ?? []).filter(
      (e) => included(Date.parse(e.observedAt)) && Date.parse(e.observedAt) >= time,
    );
    const targets = edits.filter((e) => e.source === 'target');
    const manual = edits.filter((e) => e.source === 'history');
    if (!targets.length && capture === 'readable') result.readableWithoutObservedEdit++;
    if (!targets.length && !manual.length) continue;
    if (edits.some((e) => looksPrivate(e.before) || looksPrivate(e.after))) continue;
    result.editedRecordings++;
    // Keep explicit History corrections distinct. A dictation can have both.
    if (manual.length) increment(result.history, classify(manual[0].before, manual.at(-1).after));
    if (!targets.length) continue;
    result.targetSnapshots += targets.length;
    if (targets.length > 1) result.multipleTargetSnapshots++;
    const before = targets[0].before,
      last = targets.at(-1),
      after = last.after;
    const kind = classify(before, after);
    increment(result.target, kind);
    if (kind === 'reverted') continue;
    result.distinctChangedTargets++;
    if (kind === 'lineBreaks') {
      increment(
        result.formatting,
        after.split('\n').length > before.split('\n').length ? 'moreLines' : 'fewerLines',
      );
    } else if (kind === 'spacing') {
      increment(
        result.formatting,
        after.length === before.length
          ? 'otherSpacing'
          : after.length > before.length
            ? 'moreSpacing'
            : 'lessSpacing',
      );
    } else if (kind === 'punctuation') {
      const stop = /[。！？.!?]$/u;
      const was = stop.test(before.trim()),
        now = stop.test(after.trim());
      increment(
        result.formatting,
        was === now ? 'otherPunctuation' : was ? 'removedEndMark' : 'addedEndMark',
      );
    }
    const overlap = last.screenOverlap;
    const keys = ['kept', 'added', 'removed'];
    if (
      overlap &&
      last.before === before &&
      keys.every((k) => Number.isInteger(overlap[k]) && overlap[k] >= 0 && overlap[k] <= 48)
    ) {
      result.overlap.measured++;
      for (const k of keys) result.overlap[k] += overlap[k];
    }
    if (
      !['shortReplacement', 'letterCase'].includes(kind) ||
      plainWords(before) !== before ||
      plainWords(after) !== after
    )
      continue;
    const term = correctedTerm(before, after);
    if (!term || forgotten.has(wordID(term))) continue;
    const { original } = changedWords(before, after);
    const key = scope + '/' + wordID(original);
    if (forgotten.has(wordID(original))) continue;
    if (!pairs.has(key)) pairs.set(key, []);
    pairs.get(key).push({ term, day: localDay(time), observed: localDay(Date.parse(last.observedAt)) });
    result.spelling.candidates++;
    // Matching an ID is case insensitive. It does not establish which
    // capitalization appeared at a particular sighting.
    if (evidence.get(scope + '/' + wordID(term)) < time) result.reading.qualifiedBeforeReplacement++;
  }
  for (const events of pairs.values()) {
    if (new Set(events.map((e) => e.term)).size > 1) result.spelling.conflictingOriginals++;
    else if (events.length >= 2) {
      result.spelling.consistentRepeatedPairs++;
      result.spelling.recordingsWithRepeatedPairs += events.length;
      if (new Set(events.map((e) => e.day)).size >= 2) result.spelling.crossDayPairs++;
    }
    // Replay a nightly suggestion on later *edits* only. This cannot estimate
    // accuracy on unedited text. Never use later conflicts to censor a miss.
    const completed = [...events].sort((a, b) => a.observed - b.observed);
    const known = new Set();
    let count = 0;
    for (const event of events.sort((a, b) => a.day - b.day)) {
      while (count < completed.length && completed[count].observed < event.day)
        known.add(completed[count++].term);
      if (count >= 2 && known.size === 1)
        result.spelling[known.has(event.term) ? 'laterDayAgreement' : 'laterDayConflict']++;
    }
  }
  return result;
}

async function reviewCompletedPeriod() {
  const dir = path.join(os.homedir(), 'Library/Application Support/WhisperDesk');
  const data = JSON.parse(await fs.readFile(path.join(dir, 'state.json'), 'utf8'));
  const end = data.settings.readingReviewUntil;
  if (!Number.isSafeInteger(end) || end <= 0 || Date.now() < end) {
    console.log('No completed observation period available.');
  } else {
    const raw = await fs.readFile(path.join(dir, 'reading-words.json'), 'utf8').catch((error) => {
      if (error.code !== 'ENOENT') throw error;
      return '[]';
    });
    console.log(JSON.stringify(reviewEdits(data, JSON.parse(raw), end - week, end), null, 2));
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    await reviewCompletedPeriod();
  } catch {
    // JSON parser errors can quote the original data. Keep diagnostics generic.
    console.error('Could not review the local data. No changes were made.');
    process.exitCode = 1;
  }
}
