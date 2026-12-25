import fs from 'node:fs/promises';
import crypto from 'node:crypto';
const snapshots = JSON.parse(await fs.readFile('private/cache-dictionary-snapshots.json', 'utf8'));
const first = snapshots.find((r) => r.url.endsWith('/user/dictionary/list?size=150'));
const second = snapshots.find((r) => r.url.endsWith('/user/dictionary/list?offset=150&size=150'));
if (
  !first ||
  !second ||
  first.data.total_count !== second.data.total_count ||
  Math.abs(Date.parse(first.modified) - Date.parse(second.modified)) > 120000
)
  throw Error('需要同一次加载的完整分页。');
const words = [...first.data.words, ...second.data.words];
if (
  words.length !== first.data.total_count ||
  new Set(words.map((w) => w.user_dictionary_id)).size !== words.length
)
  throw Error('词典计数或词条 ID 不一致。');
const exportedAt = new Date().toISOString();
const entries = words.map((w) => ({
  id: `typeless-${w.user_dictionary_id}`,
  term: w.term,
  aliases: w.replace ? w.replace_targets : [],
  source: 'typeless',
  originalId: w.user_dictionary_id,
  importedAt: exportedAt,
  original: w,
}));
if (entries.some((e) => typeof e.term !== 'string' || !e.term.trim())) throw Error('无效词条。');
const seed = JSON.stringify({ version: 1, entries }, null, 2);
const sha256 = crypto.createHash('sha256').update(seed).digest('hex');
await fs.mkdir('resources', { recursive: true });
await fs.writeFile('resources/dictionary.seed.json', seed, { mode: 0o600 });
const manifest = {
  exportedAt,
  source: 'User-refreshed Typeless HTTP cache, read-only',
  pages: [first, second].map((r) => ({
    file: r.file,
    modified: r.modified,
    count: r.data.words.length,
    total: r.data.total_count,
  })),
  total: words.length,
  uniqueIds: words.length,
  sha256,
  complete: true,
};
await fs.writeFile('resources/migration-manifest.json', JSON.stringify(manifest, null, 2), { mode: 0o600 });
console.log(JSON.stringify({ total: words.length, uniqueIds: words.length, complete: true, sha256 }));
