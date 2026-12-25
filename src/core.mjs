import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { applyAliases, looksPrivate } from './lexicon.mjs';
import { buildVocabulary, wordID } from './vocabulary.mjs';
import { WritingBook } from './writing-book.mjs';
import { ReadingBook, validSources } from './visible-words.mjs';
import { personalInputs, buildPersonalMemory } from './personal-memory.mjs';
import { localOutput } from './local-output.mjs';
import { correctedTerm } from './corrections.mjs';
import { screenOverlap } from './edit-observation.mjs';
import { dictationEditing, transcriptionHints } from './intelligence.mjs';
import { audioSettings, audioModels } from './cloud-options.mjs';
import { textProviders } from './text-providers.mjs';
export { refinementRequest } from './intelligence.mjs';
export const defaults = {
  interfaceLanguage: 'en',
  textProvider: 'api',
  credentialSource: 'auto',
  apiTextModel: 'auto',
  quality: 'ultra',
  mixedLanguage: true,
  mandarinReview: true,
  adaptToApp: true,
  screenContext: false,
  dictationContext: false,
  liveAudio: true,
  streamModel: 'gpt-live-transcribe',
  languageVariants: {},
  translationTargets: ['English (UK)'],
  removedShortcuts: [],
  additionalShortcuts: { dictate: [], translate: [], ask: [] },
  learnCorrections: true,
  alwaysWords: [],
  learnFrequentWords: true,
  learnVisibleWords: false,
  readingReviewUntil: 0,
  visibleWordApps: [],
  autoAddWords: false,
  recordEdits: false,
  showTips: true,
  audioModel: 'gpt-transcribe',
  audioModelMode: 'auto',
  textModel: '',
  textModelMode: 'lightweight',
  translationOutput: 'single',
  secondaryTargetLanguage: 'Chinese (Simplified)',
  language: '',
  targetLanguage: 'English (UK)',
  cleanup: true,
  cleanupLevel: 'organize',
  autoPaste: true,
  keepAudio: true,
  retentionDays: 0,
  micId: 'default',
  theme: 'system',
  sound: true,
  muteAudio: false,
  fnKey: false,
  launchAtLogin: false,
  hideDock: false,
  style: '',
  appStyles: {},
  shortcut: 'Control+Alt+Space',
  translateShortcut: 'Control+Alt+T',
  askShortcut: 'Control+Alt+A',
  pasteShortcut: 'Control+Alt+V',
};
export async function atomicJSON(file, data, indent = 2) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temp, JSON.stringify(data, null, indent), { mode: 0o600 });
    await fs.rename(temp, file);
  } finally {
    await fs.rm(temp, { force: true }).catch(() => {});
  }
}
export class Store {
  constructor(dir) {
    this.dir = dir;
    this.data = {
      version: 1,
      onboarding: 'pending',
      settings: structuredClone(defaults),
      dictionary: [],
      history: [],
      examples: [],
      forgottenWords: [],
      migration: null,
    };
    this.queue = Promise.resolve();
    this.wordCache = {};
    this.writing = new WritingBook(dir, atomicJSON);
    this.reading = new ReadingBook(dir, () => this.data, atomicJSON);
  }
  async load(seed, manifest) {
    try {
      const saved = JSON.parse(await fs.readFile(path.join(this.dir, 'state.json'), 'utf8'));
      if (saved.version !== 1) throw Error('Unsupported data version');
      const settings = { ...structuredClone(defaults), ...saved.settings };
      settings.dictationContext = settings.dictationContext === true;
      if (!['organize', 'light'].includes(settings.cleanupLevel))
        settings.cleanupLevel = defaults.cleanupLevel;
      Object.assign(settings, personalInputs(settings) || { alwaysWords: [] });
      if (!validSources(settings.visibleWordApps)) settings.visibleWordApps = [];
      if (!Number.isSafeInteger(settings.readingReviewUntil) || settings.readingReviewUntil < 0) {
        settings.learnVisibleWords = false;
        settings.readingReviewUntil = 0;
      }
      if (
        !settings.visibleWordApps.length ||
        settings.retentionDays === -1 ||
        !settings.learnFrequentWords ||
        settings.learnVisibleWords !== true
      )
        settings.learnVisibleWords = false;
      if (!saved.settings?.translationTargets) settings.translationTargets = [settings.targetLanguage];
      // Keep a user's explicit manual selection in the catalog that supplied it.
      if (!saved.settings?.textProvider && saved.settings?.textModelMode === 'manual')
        settings.textProvider = 'chatgpt';
      this.data = { ...this.data, ...saved, settings };
    } catch (e) {
      if (e.code !== 'ENOENT') throw Error('本地数据无法读取；为保护原数据，未覆盖文件。');
    }
    if (seed && this.data.migration?.sha256 !== manifest?.sha256) {
      const ids = new Set(this.data.dictionary.map((e) => e.id));
      for (const e of seed.entries)
        if (!ids.has(e.id)) {
          this.data.dictionary.push(e);
          ids.add(e.id);
        }
      this.data.migration = manifest;
    }
    await this.save();
    await this.prune();
    // An unreadable optional profile must never be overwritten or prevent dictation.
    await this.writing.load(this.data.settings).catch(() => { this.writing.available = false; });
    try {
      await this.reading.load();
    } catch {
      // A broken optional cache must never take down Fn or microphone access.
      this.reading = new ReadingBook(this.dir, () => this.data, atomicJSON);
      this.reading.unavailable = true;
      if (this.data.settings.learnVisibleWords) {
        this.data.settings.learnVisibleWords = false;
        await this.save();
      }
    }
    return this.data;
  }
  vocabulary() {
    // Rebuild on mutation and expire the cache even if retention pruning hasn't run yet.
    const now = Date.now();
    if (!this.wordIndex || now >= this.wordIndex.until || this.wordIndex.reading !== this.reading.version) {
      const observed = this.reading.qualified(now);
      const memory = buildPersonalMemory(this.data, now);
      this.wordIndex = {
        value: buildVocabulary(this.data, this.wordCache, observed, memory),
        memory,
        reading: this.reading.version,
        until: Math.min(now + 60000, this.reading.expiry),
      };
    }
    return this.wordIndex.value;
  }
  validateMemory(input) {
    const choice = personalInputs(input);
    if (!choice) throw Error('Invalid personal context.');
    return choice;
  }
  recognition(_context, options = this.data.settings) {
    return { settings: audioSettings(options) };
  }
  memorySummary() {
    this.vocabulary();
    return this.wordIndex.memory.summary;
  }
  personalize(text, context = {}, mode = 'dictate', screen, { raw, feedback, editing, writingApplied = false } = {}) {
    if (mode === 'ask' || looksPrivate(text)) return text;
    const vocabulary = this.vocabulary();
    return localOutput(text, context, mode, {
      vocabulary,
      raw,
      feedback,
      writingApplied,
      legacyStyle: this.writing.legacyFor(context.bundleId),
      editing: editing ?? dictationEditing(this.data.settings),
      screen: this.data.settings.screenContext === true ? screen : undefined,
      forgottenWords: this.data.forgottenWords,
      memory: this.wordIndex.memory,
      settings: this.data.settings,
    });
  }
  async saveDictionary(entries, replaced) {
    if (entries.length > 50000) throw Error('Dictionary limit reached (50,000 words).');
    const before = this.data.dictionary,
      forgotten = this.data.forgottenWords;
    this.data.dictionary = entries;
    if (replaced) this.data.forgottenWords = [...new Set([...forgotten, wordID(replaced)])];
    try {
      await this.save();
    } catch (error) {
      this.data.dictionary = before;
      this.data.forgottenWords = forgotten;
      this.wordIndex = null;
      throw error;
    }
    if (replaced) await this.reading.sync();
  }
  async forgetFrequent(id) {
    const word = this.vocabulary().frequent.find((w) => !w.savedId && w.id === id);
    if (!word) throw Error('The word list changed.');
    const previous = this.data.forgottenWords,
      examples = this.data.examples;
    this.data.forgottenWords = [...new Set([...previous, id])];
    this.data.examples = examples.filter(
      (example) =>
        ![example.original, example.corrected].some((text) =>
          text?.normalize('NFKC').toLowerCase().includes(word.term.normalize('NFKC').toLowerCase()),
        ),
    );
    try {
      await this.save();
    } catch (error) {
      this.data.forgottenWords = previous;
      this.data.examples = examples;
      this.wordIndex = null;
      throw error;
    }
    await this.reading.sync();
  }
  save() {
    this.wordIndex = null;
    const snapshot = structuredClone(this.data);
    this.queue = this.queue
      .catch(() => {})
      .then(() => atomicJSON(path.join(this.dir, 'state.json'), snapshot));
    return this.queue;
  }
  keyFile(provider) {
    if (provider === 'api') return path.join(this.dir, 'api-key-openai.enc');
    if (typeof provider !== 'string' || !Object.hasOwn(textProviders, provider))
      throw Error('Unsupported provider.');
    return path.join(this.dir, 'api-key-' + provider + '.enc');
  }
  // The caller supplies ciphertext only. A failed save must not strand a user
  // with the new key on disk and the previous one still active in memory.
  async saveEncryptedKey(ciphertext, provider = 'api') {
    if (ciphertext !== null && (!Buffer.isBuffer(ciphertext) || !ciphertext.length))
      throw Error('Invalid encrypted key.');
    const file = this.keyFile(provider);
    const previous = await fs.readFile(file).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    const write = async (next) => {
      if (next === null) return fs.rm(file, { force: true });
      const pending = path.join(this.dir, `api-key.${randomUUID()}.enc`);
      try {
        await fs.writeFile(pending, next, { flag: 'wx', mode: 0o600 });
        await fs.rename(pending, file);
      } finally {
        await fs.rm(pending, { force: true }).catch(() => {});
      }
    };
    const source = this.data.settings.credentialSource;
    await write(ciphertext);
    if (provider !== 'api') return;
    this.data.settings.credentialSource = 'api';
    try {
      await this.save();
    } catch (error) {
      this.data.settings.credentialSource = source;
      await write(previous);
      throw error;
    }
  }
  async prune() {
    const days = Number(this.data.settings.retentionDays);
    if (!days) return;
    // Never keeps no new entries. Existing entries are cleared on explicit confirmation only.
    if (days === -1 && !this.data.history.length) return;
    const cutoff = days === -1 ? Infinity : Date.now() - days * 86400000;
    const old = this.data.history.filter((h) => Date.parse(h.createdAt) < cutoff);
    if (!old.length) return;
    const previous = this.data.history,
      examples = this.data.examples;
    const ids = new Set(old.map((h) => h.id));
    this.data.history = previous.filter((h) => !ids.has(h.id));
    this.data.examples = examples.filter((e) => !ids.has(e.historyId));
    try {
      await this.save();
    } catch (error) {
      this.data.history = previous;
      this.data.examples = examples;
      throw error;
    }
    for (const h of old) await fs.rm(this.audioPath(h.id), { force: true });
  }
  audioPath(id) {
    if (!/^[a-zA-Z0-9-]+$/.test(id)) throw Error('Invalid record id');
    return path.join(this.dir, 'recordings', `${id}.wav`);
  }
  async addHistory(item, audio) {
    if (this.data.settings.retentionDays === -1) return;
    if (audio && this.data.settings.keepAudio) {
      await fs.mkdir(path.join(this.dir, 'recordings'), { recursive: true, mode: 0o700 });
      await fs.writeFile(this.audioPath(item.id), audio, { mode: 0o600 });
      item.hasAudio = true;
    }
    const previous = this.data.history;
    this.data.history = [item, ...previous.filter((existing) => existing.id !== item.id)];
    try {
      await this.save();
    } catch (error) {
      this.data.history = previous;
      throw error;
    }
    await this.prune();
  }
  async correct(id, corrected, { fromTarget = false, screenTerms, learnWord = true } = {}) {
    const item = this.data.history.find((h) => h.id === id);
    if (!item || typeof corrected !== 'string' || !corrected.trim() ||
        corrected.length > (fromTarget ? 64000 : 16000))
      throw Error('Invalid correction.');
    const { settings, dictionary, examples } = this.data;
    const previous = item.text || item.transcript || '';
    const next = corrected.trim();
    if (fromTarget && (looksPrivate(previous) || looksPrivate(corrected))) return false;
    const reverted = fromTarget && settings.recordEdits && item.localEdits?.at(-1)?.source === 'target'
      && item.localEdits.at(-1).after !== corrected;
    if (!previous || (!reverted && previous === (fromTarget ? corrected : next))) return false;
    const original = { ...item };
    const term =
      learnWord && settings.autoAddWords && item.mode === 'dictate'
        ? correctedTerm(previous, next, { anchored: fromTarget })
        : '';
    const add = term && dictionary.length < 50000 && !dictionary.some((entry) => entry.term === term);
    const record = settings.recordEdits === true && settings.retentionDays !== -1 &&
      item.mode === 'dictate' && !looksPrivate(previous) && !looksPrivate(corrected);
    if (fromTarget && !add && !record) return false;
    if (record) {
      const source = fromTarget ? 'target' : 'history';
      const edits = item.localEdits || [];
      const last = edits.at(-1);
      if (!fromTarget || last?.source !== source || last.after !== corrected) {
        const edit = { source, before: previous, after: fromTarget ? corrected : next,
          observedAt: new Date().toISOString() };
        if (fromTarget && settings.screenContext === true) {
          const counts = screenOverlap(previous, corrected, screenTerms, this.data.forgottenWords);
          if (counts) edit.screenOverlap = counts;
        }
        item.localEdits = [...edits, edit];
      } else if (!add) return false;
    }
    if (add) {
      const [newEntry] = normalizeEntries([term]);
      this.data.dictionary = [{ ...newEntry, source: 'auto' }, ...dictionary];
    }
    // Target snapshots never replace the dictation or enter learning examples.
    if (!fromTarget) {
      if (
        settings.learnCorrections &&
        item.mode === 'dictate' &&
        !looksPrivate(previous) &&
        !looksPrivate(next)
      ) {
        this.data.examples = [
          ...examples,
          {
            original: previous,
            corrected: next,
            bundleId: item.bundleId,
            webApp: item.webApp,
            historyId: id,
          },
        ].slice(-100);
      }
      item.text = next;
      item.corrected = true;
      item.error = '';
    }
    try {
      await this.save();
    } catch (error) {
      this.data.dictionary = dictionary;
      this.data.examples = examples;
      for (const k of Object.keys(item)) if (!Object.hasOwn(original, k)) delete item[k];
      Object.assign(item, original);
      throw error;
    }
    return !!add;
  }
  async removeIds(field, input) {
    const ids = Array.isArray(input) ? input : [input];
    if (
      !['dictionary', 'history'].includes(field) ||
      !ids.length ||
      ids.some((id) => typeof id !== 'string' || !id)
    )
      throw Error('Invalid selection.');
    const selected = new Set(ids);
    const before = this.data[field];
    const removed = before.filter((item) => selected.has(item.id));
    if (removed.length !== selected.size) throw Error('The list changed. Please select again.');
    const files = field === 'history' ? removed.map((item) => this.audioPath(item.id)) : [];
    const examples = this.data.examples,
      forgotten = this.data.forgottenWords;
    if (field === 'dictionary')
      this.data.forgottenWords = [...new Set([...forgotten, ...removed.map((item) => wordID(item.term))])];
    this.data[field] = before.filter((item) => !selected.has(item.id));
    if (field === 'history') this.data.examples = examples.filter((e) => !selected.has(e.historyId));
    try {
      await this.save();
    } catch (error) {
      this.data[field] = before;
      this.data.forgottenWords = forgotten;
      this.wordIndex = null;
      this.data.examples = examples;
      throw error;
    }
    if (field === 'dictionary') await this.reading.sync();
    for (const file of files) await fs.rm(file, { force: true });
    return removed.length;
  }
  deleteHistory(input) {
    return this.removeIds('history', input);
  }
}
export function normalizeEntries(input) {
  if (!Array.isArray(input) || input.length > 50000) throw Error('词典格式不正确或超过 50,000 条。');
  return input.map((item) => {
    const value = typeof item === 'string' ? item : item?.term;
    const term = typeof value === 'string' ? value.trim() : '';
    if (!term || term.length > 500) throw Error('每个词条需为 1–500 个字符。');
    const aliases = Array.isArray(item.aliases)
      ? item.aliases.filter((a) => typeof a === 'string' && a.length && a.length <= 500)
      : [];
    return { id: randomUUID(), term, aliases, source: 'manual', importedAt: new Date().toISOString() };
  });
}
export function dictionaryExportData(entries) {
  return { version: 1, entries: entries.map(({ term, aliases = [] }) => ({ term, aliases })) };
}
export function parseDictionary(text, extension) {
  if (Buffer.byteLength(text) > 5 * 1024 * 1024) throw Error('导入文件不能超过 5 MB。');
  text = text.replace(/^\uFEFF/, '').trim();
  if (!text) throw Error('文件中没有词条。');
  let rows;
  if (/^[\[{]/.test(text) || extension.toLowerCase() === '.json') {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw Error('JSON 文件格式不正确。');
    }
    for (let depth = 0; depth < 4 && data && !Array.isArray(data); depth++)
      data = data.entries ?? data.words ?? data.dictionary ?? data.items ?? data.data;
    if (!Array.isArray(data)) throw Error('未识别到词条列表，请选择 JSON、CSV 或 TXT 字典文件。');
    rows = data.map((item) =>
      typeof item === 'string'
        ? item
        : {
            term: item?.term ?? item?.word ?? item?.phrase ?? item?.text,
            aliases: item?.aliases ?? (typeof item?.alias === 'string' ? [item.alias] : []),
          },
    );
  } else if (extension.toLowerCase() === '.txt') {
    rows = text
      .split(/\r?\n/)
      .map((term) => term.trim())
      .filter(Boolean);
  } else {
    const table = [];
    let row = [],
      cell = '',
      quoted = false;
    for (let i = 0; i <= text.length; i++) {
      const c = text[i] ?? '\n';
      if (c === '"') {
        if (quoted && text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = !quoted;
      } else if (!quoted && (c === ',' || c === '\t' || c === '\n')) {
        row.push(cell.trim());
        cell = '';
        if (c === '\n') {
          if (row.some(Boolean)) table.push(row);
          row = [];
        }
      } else if (c !== '\r') cell += c;
    }
    if (quoted) throw Error('CSV 引号未闭合。');
    const headers = (table[0] || []).map((x) => x.toLowerCase());
    const termColumn = headers.findIndex((x) =>
      ['term', 'word', 'phrase', 'text', '词条', '词语', '单词'].includes(x),
    );
    const aliasesColumn = headers.findIndex((x) => ['aliases', 'alias', '替换', '误识别词'].includes(x));
    if (termColumn >= 0) table.shift();
    rows = table.map((row) => ({
      term: row[termColumn < 0 ? 0 : termColumn],
      aliases:
        aliasesColumn < 0
          ? []
          : (row[aliasesColumn] || '')
              .split('|')
              .map((x) => x.trim())
              .filter(Boolean),
    }));
  }
  if (!rows.length) throw Error('文件中没有词条。');
  return normalizeEntries(rows);
}
export { applyAliases };
export function validateWav(buffer) {
  if (
    buffer.length < 44 ||
    buffer.length > 25 * 1024 * 1024 ||
    buffer.toString('ascii', 0, 4) !== 'RIFF' ||
    buffer.toString('ascii', 8, 12) !== 'WAVE' ||
    buffer.readUInt16LE(20) !== 1 ||
    buffer.readUInt16LE(22) !== 1 ||
    buffer.readUInt32LE(24) !== 16000 ||
    buffer.readUInt16LE(34) !== 16 ||
    buffer.readUInt32LE(40) !== buffer.length - 44
  )
    throw Error('录音格式无效；需要 16 kHz 单声道 PCM WAV，最大 25 MB。');
}
export async function transcribe({ audio, key, settings, signal, fetchImpl = fetch }) {
  validateWav(audio);
  if (!key) throw Error('请先在设置中保存 OpenAI API Key。');
  if (!audioModels.includes(settings.audioModel)) throw Error('Unsupported audio model.');
  settings = audioSettings(settings);
  const body = new FormData();
  body.append('file', new Blob([audio], { type: 'audio/wav' }), 'recording.wav');
  body.append('model', settings.audioModel);
  body.append('response_format', 'json');
  if (settings.audioModel === 'gpt-transcribe') {
    const hints = transcriptionHints(settings);
    for (const language of hints.languages) body.append('languages[]', language);
    if (settings.mixedLanguage && !settings.language) body.append('prompt', hints.prompt);
  } else if (settings.language) body.append('language', settings.language);
  const response = await fetchImpl('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}` },
    body,
    signal: AbortSignal.any([signal ?? new AbortController().signal, AbortSignal.timeout(180000)]),
    redirect: 'error',
  });
  if (!response.ok) {
    const hints = {
      401: 'API Key 无效或已撤销',
      403: '此项目没有访问权限',
      429: 'API 额度不足或请求过于频繁',
      413: '录音文件过大',
    };
    throw Error(`语音识别请求失败（${response.status}）：${hints[response.status] ?? '请稍后重试'}。`);
  }
  const data = await response.json();
  if (typeof data.text !== 'string') throw Error('转录接口未返回文本。');
  return data.text.trim();
}
