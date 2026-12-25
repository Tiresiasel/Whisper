export function encodeWav(chunks, inputRate) {
  const length = chunks.reduce((n, c) => n + c.length, 0);
  const joined = new Float32Array(length);
  let offset = 0;
  for (const c of chunks) {
    joined.set(c, offset);
    offset += c.length;
  }
  const count = Math.floor((length * 16000) / inputRate);
  const buffer = new ArrayBuffer(44 + count * 2);
  const view = new DataView(buffer);
  const ascii = (offset, s) => [...s].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + count * 2, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true);
  view.setUint32(28, 32000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, 'data');
  view.setUint32(40, count * 2, true);
  // Aggregate source samples when reducing the rate; no unchecked allocation from device input.
  for (let i = 0; i < count; i++) {
    const start = Math.floor((i * inputRate) / 16000),
      end = Math.max(start + 1, Math.floor(((i + 1) * inputRate) / 16000));
    let value = 0;
    for (let j = start; j < Math.min(end, length); j++) value += joined[j];
    value = Math.max(-1, Math.min(1, value / (Math.min(end, length) - start)));
    view.setInt16(44 + i * 2, value < 0 ? value * 32768 : value * 32767, true);
  }
  return buffer;
}
