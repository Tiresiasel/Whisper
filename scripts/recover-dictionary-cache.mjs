import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
const dir = path.join(
  os.homedir(),
  'Library/Application Support/Typeless/Partitions/no-proxy-session/Cache/Cache_Data',
);
const records = [];
for (const file of await fs.readdir(dir)) {
  if (!file.endsWith('_0')) continue;
  const p = path.join(dir, file);
  const stat = await fs.stat(p);
  if (stat.size > 10 * 1024 * 1024) continue;
  const b = await fs.readFile(p);
  const length = b.readUInt32LE(12);
  if (length > 4000) continue;
  const url = b.subarray(24, 24 + length).toString();
  if (!url.includes('api.typeless.com/user/dictionary/list')) continue;
  try {
    const body = JSON.parse(zlib.brotliDecompressSync(b.subarray(24 + length)));
    const data = body.data;
    if (!Array.isArray(data?.words)) continue;
    records.push({ file, url, modified: stat.mtime.toISOString(), data });
  } catch {}
}
console.log(
  JSON.stringify(
    records.map((r) => ({
      file: r.file,
      url: r.url,
      modified: r.modified,
      count: r.data.words.length,
      total: r.data.total_count,
      keys: Object.keys(r.data.words[0] ?? {}),
    })),
    null,
    2,
  ),
);
await fs.mkdir('private', { recursive: true, mode: 0o700 });
await fs.writeFile('private/cache-dictionary-snapshots.json', JSON.stringify(records, null, 2), {
  mode: 0o600,
});
