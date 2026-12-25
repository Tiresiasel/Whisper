// Offline synthetic benchmark. No Store, live microphone, screen reads or provider.
import assert from 'node:assert/strict';
import path from 'node:path';
import { Native } from '../src/native.mjs';
import { prepareDictations, retrieveDictations } from '../src/dictation-context.mjs';
import { warmPhonetics } from '../src/phonetics.mjs';

const native = new Native(path.resolve(process.argv[2] || 'build/WhisperDeskHelper'));
const topics = [
  '我们之前讨论过论文中的理论假设和研究设计。',
  '检查语音识别的错误率，看看听写模型的表现。',
  '我想买晚上去上海的高铁票。',
  'What does the weather forecast say for London?',
  'What should we cook for supper at home?',
  'Can we deploy the GitHub desktop client?',
  '这个网络模型的 GWESP 参数没有收敛。',
  '今年的论文初稿需要删减一些背景介绍。',
  '做一个详细的研究计划。',
  'Please give me a detailed plan for dinner.',
  'How much time is left?',
];
const cases = [
  ['我想再检查一次论文的理论假设。', 0],
  ['听写的语音识别错误率为什么那么高？', 1],
  ['高铁票还有吗，要去上海的。', 2],
  ['Is it going to rain in London tomorrow?', 3],
  ['What are we having for dinner tonight?', 4],
  ['Please test the GitHub desktop client.', 5],
  ['重新估计网络模型里的 GWESP 参数。', 6],
  ['给猫咪买点猫粮。', -1],
  ['明天给牙医打个电话。', -1],
  ['Please reschedule my dentist appointment.', -1],
  ['那就这样吧。', -1],
  ['请给我做一个详细的英国旅行计划。', -1],
  ['Please give me a detailed plan for this software project.', -1],
  ['How much does this cost?', -1],
];
const settings = {
  cleanup: true,
  dictationContext: true,
  retentionDays: 7,
  recordEdits: true,
  learnCorrections: true,
  visibleWordApps: [{ name: 'Probe', bundleId: 'org.test.probe' }],
};
const current = { settings, mode: 'dictate' };
const sample = (transcript, n) => ({
  id: String(n),
  transcript,
  text: transcript,
  mode: 'dictate',
  createdAt: new Date(Date.now() - (n + 1) * 15000).toISOString(),
});
const data = { settings, history: topics.map(sample) };
try {
  warmPhonetics();
  await prepareDictations(current, data, native);
  let positives = 0,
    top = 0,
    included = 0,
    unrelated = 0;
  for (const [query, expected] of cases) {
    const { log } = await retrieveDictations(current, data, native, query);
    const selected = log.recent.filter((r) => r.selected).map((r) => +r.id);
    console.log(JSON.stringify({ query, expected, selected, top: log.recent[0] }));
    if (expected === -1) {
      assert.equal(selected.length, 0);
      unrelated++;
    } else {
      positives++;
      if (selected[0] === expected) top++;
      if (selected.includes(expected)) included++;
    }
  }
  console.log(JSON.stringify({ positives, top, included, unrelatedRejected: unrelated }));
  for (let i = topics.length; i < 64; i++)
    data.history.push(sample('第' + i + '轮，请核对样例商店的营业时间和配送区域。', i));
  for (let i = 64; i < 84; i++) {
    const item = sample('这个模型用 Get Hub 提交。', i);
    item.bundleId = 'org.test.probe';
    item.createdAt = new Date(Date.now() - 7200000).toISOString();
    item.localEdits = [
      {
        source: 'target',
        before: item.text,
        after: item.text.replace('Get Hub', 'GitHub'),
        observedAt: new Date(Date.now() - 7195000).toISOString(),
      },
    ];
    data.history.push(item);
  }
  await prepareDictations(current, data, native);
  const elapsed = [];
  let timeouts = 0,
    ready = 0;
  for (let i = 0; i < 100; i++) {
    const result = await retrieveDictations(
      current,
      data,
      native,
      '请在 Get Hub 上检查这个网络模型的 GWESP 参数。',
    );
    const { log, references } = result;
    assert.equal(references.spellingHints[0]?.term, 'GitHub');
    assert.equal(log.recent[0].id, '6');
    if (log.status === 'ready') ready++;
    if (log.status === 'timeout') timeouts++;
    elapsed.push(log.elapsedMs);
  }
  elapsed.sort((a, b) => a - b);
  console.log(
    JSON.stringify({ samples: elapsed.length, ready, timeouts, medianMs: elapsed[49], p95Ms: elapsed[94] }),
  );
} finally {
  native.close();
}
