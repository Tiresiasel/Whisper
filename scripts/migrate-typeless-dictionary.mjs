// One-time, user-authorized export. Read only the existing account's dictionary.
// The session credential stays in memory, is sent only to its original service,
// and is never printed, persisted, refreshed, or included in the new application.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(os.homedir(), 'Library/Application Support/Typeless/user-data.json');
const encrypted = await fs.readFile(source);
const platformHash = crypto.createHash('sha256').update(`${os.platform()}-${os.arch()}`).digest('hex');
const storageKey = crypto.pbkdf2Sync(platformHash + 'Typeless', 'typeless-user-service', 10000, 32, 'sha256');
const iv = encrypted.subarray(0, 16);
const key = crypto.pbkdf2Sync(storageKey, iv.toString(), 10000, 32, 'sha512');
const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
const store = JSON.parse(
  Buffer.concat([decipher.update(encrypted.subarray(17)), decipher.final()]).toString(),
);
const user = JSON.parse(store.userData);
if (!user.access_token) throw new Error('Typeless is not signed in; no dictionary export performed.');
let words = [],
  total = null,
  pages = [];
for (let offset = 0; offset < 100000;) {
  const url = new URL('https://api.typeless.com/user/dictionary/list');
  url.search = new URLSearchParams({ offset: String(offset), size: '150' }).toString();
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${user.access_token}`, 'x-locale': 'en' },
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok)
    throw new Error(`Dictionary export HTTP ${response.status}; existing Typeless account was not changed.`);
  const body = await response.json();
  const page = body?.data;
  if (!Array.isArray(page?.words) || !Number.isInteger(page.total_count))
    throw new Error('Unexpected dictionary response; cannot certify completeness.');
  if (total !== null && total !== page.total_count)
    throw new Error('Dictionary changed during export; retry to obtain a consistent snapshot.');
  total = page.total_count;
  pages.push({ offset, returned: page.words.length, total });
  words.push(...page.words);
  offset += page.words.length;
  if (offset >= total) break;
  if (!page.words.length) throw new Error('Dictionary pagination ended before the declared total.');
}
const ids = new Set(words.map((w) => w.user_dictionary_id));
if (words.length !== total || ids.size !== total || ids.has(undefined))
  throw new Error('Dictionary count/identity verification failed.');
const exportedAt = new Date().toISOString();
await fs.mkdir(path.join(root, 'private'), { recursive: true, mode: 0o700 });
await fs.mkdir(path.join(root, 'resources'), { recursive: true });
const raw = JSON.stringify({ exportedAt, words }, null, 2);
await fs.writeFile(path.join(root, 'private/typeless-dictionary-export.json'), raw, { mode: 0o600 });
const entries = words.map((w) => ({
  id: `typeless-${w.user_dictionary_id}`,
  term: w.term,
  source: 'typeless',
  originalId: w.user_dictionary_id,
  importedAt: exportedAt,
}));
if (entries.some((e) => typeof e.term !== 'string' || !e.term.trim()))
  throw new Error('Empty dictionary terms need review.');
const seed = JSON.stringify({ version: 1, entries }, null, 2);
await fs.writeFile(path.join(root, 'resources/dictionary.seed.json'), seed, { mode: 0o600 });
const manifest = {
  exportedAt,
  endpoint: 'https://api.typeless.com/user/dictionary/list',
  total,
  exported: words.length,
  uniqueIds: ids.size,
  pages,
  sha256: crypto.createHash('sha256').update(seed).digest('hex'),
  complete: true,
};
await fs.writeFile(path.join(root, 'resources/migration-manifest.json'), JSON.stringify(manifest, null, 2), {
  mode: 0o600,
});
console.log(
  JSON.stringify({ complete: true, count: total, pages: pages.length, seedSha256: manifest.sha256 }),
);
