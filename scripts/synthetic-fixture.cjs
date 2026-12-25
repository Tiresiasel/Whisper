// Fixed synthetic fixture. Never open a personal recording from disk.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises'),
  os = require('node:os'),
  path = require('node:path');
module.exports = async function fixture() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'whisper-fixture-'));
  try {
    const source = path.join(dir, 'phrase.aiff'),
      file = path.join(dir, 'speech.wav');
    execFileSync('/usr/bin/say', ['-v', 'Samantha', '-o', source, 'Please send the report tomorrow.']);
    execFileSync('/usr/bin/afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', source, file]);
    const wave = await fs.readFile(file),
      offset = wave.indexOf('data', 36);
    if (offset < 36) throw Error('Missing synthetic audio');
    const pcm = wave.subarray(offset + 8, offset + 8 + wave.readUInt32LE(offset + 4));
    const { encodeWav } = await import('../renderer/wav.js');
    const samples = Float32Array.from({ length: pcm.length / 2 }, (_, i) => pcm.readInt16LE(i * 2) / 32768);
    return Buffer.from(encodeWav([samples], 16000));
  } finally {
    await fs.rm(dir, { force: true, recursive: true });
  }
};
