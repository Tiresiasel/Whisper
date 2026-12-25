import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { developmentOnly, privateFile } from '../scripts/release-files.mjs';

test('a consumer release excludes writing profiles, temporary files, credentials and development-only transports', async () => {
  for (const file of [
    '/src/writing-prompts.json',
    '/resources/branding/writing-prompts.json.0c433aeb-123.tmp',
    '/vendor/state.json',
    '/src/dictionary.seed.json',
    '/renderer/.env',
    '/resources/.env.local',
    '/src/reading-words.json',
    '/src/api-key-foo.enc',
    '/vendor/credentials-local.json',
    '/node_modules/test.wav',
  ])
    assert.ok(privateFile.test(file), file);
  for (const file of ['/src/fnox.mjs', '/src/provider-worker.mjs'])
    assert.ok(developmentOnly.test(file), file);
  for (const file of [
    '/src/writing-book.mjs',
    '/src/provider-credentials.mjs',
    '/src/writing-model.mjs',
    '/renderer/writing.css',
  ]) {
    assert.equal(privateFile.test(file) || developmentOnly.test(file), false, file);
  }
  for (const dir of ['src', 'renderer']) {
    for (const file of await readdir(dir)) {
      if (!/\.(m?js|cjs|html)$/.test(file) || developmentOnly.test('/' + dir + '/' + file)) continue;
      const source = await readFile(dir + '/' + file, 'utf8');
      assert.doesNotMatch(source, /['"\x60][^'"\x60\n]*(?:fnox|provider-worker)\.mjs['"\x60]/, file);
    }
  }
});
