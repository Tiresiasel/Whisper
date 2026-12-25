import test from 'node:test';
import assert from 'node:assert/strict';
import { Store, defaults, refinementRequest, applyAliases } from '../src/core.mjs';
import { writingContext, vocabularyScope } from '../src/writing-context.mjs';
import { selectTextModel } from '../src/intelligence.mjs';

const wechat = { bundleId: 'com.tencent.xinWeChat', appName: '微信' };
const slack = { bundleId: 'com.tinyspeck.slackmacgap', appName: '工作聊天' };
const mail = { bundleId: 'com.apple.mail' };
const notes = { bundleId: 'md.obsidian' };
const browser = { bundleId: 'com.google.Chrome' };
const request = (
  context,
  settings = {},
  mode = 'dictate',
  text = '呃周四不对周五，第一 review API，第二先别上线',
) => refinementRequest({ mode, text, context, settings: { ...defaults, ...settings } });
test('the same mixed speech receives local app styling but makes identical cloud requests', () => {
  for (const [target, category] of [
    [wechat, 'chat', /conversational/i],
    [slack, 'work', /work chat/i],
    [mail, 'email', /email/i],
    [notes, 'notes', /notes/i],
    [{ appName: '飞书' }, 'work', /work chat/i],
    [{ appName: '企业微信' }, 'work', /work chat/i],
    [{ bundleId: 'com.microsoft.VSCode' }, 'code', /identifiers/i],
    [{ bundleId: 'com.openai.codex' }, 'assistant', /prompt/i],
    [{ bundleId: 'com.microsoft.Word' }, 'document', /document/i],
    [{ ...browser, webApp: 'gmail' }, 'email', /email/i],
  ]) {
    assert.equal(writingContext(target), category);
    const { instructions, input } = request(target);
    assert.equal(instructions, request({}).instructions);
    assert.equal(input, '呃周四不对周五，第一 review API，第二先别上线');
  }
  const unusual = {
    bundleId: 'com.random.not-slack',
    appName: 'My email title Slack',
    windowTitle: 'PRIVATE',
    selection: 'SECRET',
    textBeforeCursor: 'OTHER',
  };
  assert.equal(writingContext(unusual), 'neutral');
  assert.doesNotMatch(JSON.stringify(request(unusual)), /PRIVATE|SECRET|OTHER|My email title/);
  assert.equal(vocabularyScope(browser), '');
  assert.notEqual(
    vocabularyScope({ ...browser, webApp: 'gmail' }),
    vocabularyScope({ ...browser, webApp: 'docs' }),
  );
});
test('manual preferences win, disable switch drops app guidance and Ask retains its control protocol', () => {
  const edited = request(slack, { style: 'defaultcustom', appStyles: { [slack.bundleId]: 'onlycustom' } });
  assert.doesNotMatch(edited.instructions, /onlycustom/);
  assert.doesNotMatch(edited.instructions, /defaultcustom|work chat/i);
  assert.equal(
    request(wechat, { adaptToApp: false }).instructions,
    request(notes, { adaptToApp: false }).instructions,
  );
  assert.doesNotMatch(request(wechat, { adaptToApp: false }).input, /wechat|微信|chat/i);
  const ask = request(slack, {}, 'ask');
  assert.match(ask.instructions, /ANSWER/);
  assert.doesNotMatch(ask.instructions, /work chat/i);
});
test('a target variant overrides a conflicting preference, language mixing never implies translation', () => {
  const s = {
    targetLanguage: 'English (UK)',
    languageVariants: { English: 'English (US)', Chinese: 'Chinese (Traditional)' },
  };
  const translated = request(mail, s, 'translate').instructions;
  assert.match(translated, /English \(UK\)/);
  assert.doesNotMatch(translated, /English \(US\)|Chinese \(Traditional\)/);
  const dictation = request(wechat, s).instructions;
  assert.match(dictation, /English \(US\)/);
  assert.match(dictation, /Do not translate/);
  assert.match(dictation, /acronyms/i);
  assert.equal(selectTextModel(defaults, 'dictate', '用 ByteWeave 做 HTML'), 'gpt-6.2-sol');
  assert.equal(selectTextModel(defaults, 'dictate', '好呀'), 'gpt-6-luna');
});
test('explicit aliases respect word boundaries with Chinese neighbors and never cascade', () => {
  const entries = [
    { term: 'AI', aliases: ['ai'] },
    { term: 'RStudio', aliases: ['R'] },
    { term: 'GitHub', aliases: ['git hub'] },
    { term: 'GitHub Desktop', aliases: ['git hub desktop'] },
    { term: 'wrong', aliases: ['AI'] },
    { term: '$1', aliases: ['a+b'] },
  ];
  assert.equal(
    applyAliases('email和ai正在处理 RAW HTML R_2 R语言 git hub desktop a+b', entries),
    'email和AI正在处理 RAW HTML R_2 RStudio语言 GitHub Desktop $1',
  );
  assert.equal(
    applyAliases('user@ai.example https://example.com/ai `ai`', entries),
    'user@ai.example https://example.com/ai `ai`',
  );
  assert.equal(applyAliases('甲乙甲乙', [{ term: '甲', aliases: ['甲乙'] }]), '甲甲');
});

test('local glossary matches only complete words and adjacent Latin and Han boundaries', () => {
  const s = new Store('/unused');
  s.data.dictionary = ['AI', 'R', 'ByteWeave', 'GitHub'].map((term) => ({ term }));
  const terms = (text) =>
    s
      .vocabulary()
      .interpret(text, wechat)
      .dictionary.map((row) => row.term);
  assert.deepEqual(terms('email，RAW 在 https://example.com/ai'), []);
  assert.deepEqual(terms('用ai做 R语言，还有 Byte Weave 和 git hub'), ['AI', 'R', 'ByteWeave', 'GitHub']);
});
test('local styles adapt to the destination and respect explicit overrides', () => {
  const s = new Store('/unused');
  assert.equal(s.personalize('Thanks.', wechat), 'Thanks');
  assert.equal(s.personalize('Thanks.', slack), 'Thanks.');
  assert.equal(s.personalize('Dear Sam, Hello.', mail), 'Dear Sam,\n\nHello.');
  assert.equal(s.personalize('• Review\n• Test', notes), '- Review\n- Test');
  s.data.settings.style = 'keep final periods';
  s.data.settings.appStyles[slack.bundleId] = 'no final period';
  assert.equal(s.personalize('Thanks.', slack), 'Thanks');
  assert.equal(s.personalize('Thanks', wechat), 'Thanks.');
  assert.ok(!request(wechat, s.data.settings).instructions.includes(s.data.settings.style));
  s.data.settings.style = '';
  s.data.settings.adaptToApp = false;
  assert.equal(s.personalize('Thanks.', wechat), 'Thanks.');
});

test('generic targets use the saved region and explicit bilingual targets stay distinct', () => {
  const options = {
    targetLanguage: 'English',
    languageVariants: { English: 'English (Australia)', French: 'French (Canada)' },
  };
  assert.ok(request(mail, options, 'translate').instructions.includes('English (Australia)'));
  const dual = request(
    mail,
    { ...options, translationOutput: 'bilingual', secondaryTargetLanguage: 'French' },
    'translate',
  );
  assert.ok(dual.instructions.includes('English (Australia) and French (Canada)'));
  const selected = request(
    mail,
    {
      ...options,
      targetLanguage: 'English (UK)',
      translationOutput: 'bilingual',
      secondaryTargetLanguage: 'English (US)',
    },
    'translate',
  );
  assert.ok(selected.instructions.includes('English (UK) and English (US)'));
  assert.ok(!selected.instructions.includes('Australia'));
});

test('organized formatting adapts locally to the destination without adding new content', () => {
  const s = new Store('/unused');
  const sentence = '这是第一句话。\n\n麻烦你看一下。';
  const tasks = '今天有三件事：\n核对数据。\n修改图。\n确认预算。';
  const letter = '张老师，您好！下周方便讨论吗？谢谢老师！';
  const prompt =
    '你先核对这批数据里所有样本的年份，把两个年份的差异单独标出来。需要注意的是，先别跑下一轮模型。';
  assert.equal(s.personalize(sentence, wechat), '这是第一句话。麻烦你看一下');
  assert.equal(s.personalize(sentence, notes), sentence);
  assert.equal(s.personalize(letter, mail), '张老师，您好！\n\n下周方便讨论吗？\n\n谢谢老师！');
  assert.equal(s.personalize(tasks, notes), '今天有三件事：\n- 核对数据。\n- 修改图。\n- 确认预算。');
  assert.equal(
    s.personalize(prompt, { bundleId: 'com.openai.codex' }),
    prompt.replace('需要注意', '\n\n需要注意'),
  );
  assert.equal(s.personalize(prompt, { bundleId: 'com.microsoft.vscode' }), prompt.slice(0, -1));
  assert.equal(s.personalize(prompt, mail, 'translate'), prompt);
  s.data.settings.cleanupLevel = 'light';
  assert.equal(s.personalize(tasks, notes), tasks);
  s.data.settings.cleanupLevel = 'organize';
  s.data.settings.cleanup = false;
  assert.equal(s.personalize(tasks, notes), tasks);
  s.data.settings.cleanup = true;
  s.data.settings.adaptToApp = false;
  assert.equal(s.personalize(tasks, notes), tasks);
});
