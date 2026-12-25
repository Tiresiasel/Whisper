import assert from 'node:assert/strict';
import test from 'node:test';
import { defaults, Store } from '../src/core.mjs';
import { refinementRequest, routeResult } from '../src/intelligence.mjs';

const app = { bundleId: 'com.openai.codex' };
const run = (raw, edited = raw, patch = {}, target = app) => {
  const store = new Store('/not-used');
  Object.assign(store.data.settings, patch);
  const text = routeResult('dictate', edited, target, raw).text;
  return store.personalize(text, target, 'dictate', undefined, { raw });
};
const source = '我有三点。第一点，先检查数据。第二点，改一下图。第三点，重新运行。';
const polished = '我有三点：\n\n1. 核对数据\n2. 修改图表\n3. 重新运行';
test('the fidelity check accepts a numbered rewrite of spoken points and steps', () => {
  for (const raw of [source, source.replaceAll('点，', '步，'), source.replaceAll('点，', '个问题是')]) {
    assert.equal(routeResult('dictate', polished, app, raw).text, polished);
    assert.equal(run(raw, polished), polished);
  }
  for (const raw of ['第二张图，不对，第一张图。', '第二个方案，不对，第一个方案。', '第二步不对，第一步。'])
    assert.equal(routeResult('dictate', '第二个。', app, raw).text, raw);
  const figures = '第一点，用第二张图。第二点，把第一张图隐藏。';
  assert.equal(routeResult('dictate', '1. 用第二张图\n2. 把第二张图隐藏', app, figures).text, figures);
});
test('clear spoken markers form an ordered list in the absence of model formatting', () => {
  const wanted = '有三件事：\n\n1. 核对数据\n2. 修改图表\n3. 重新运行';
  for (const raw of [
    '有三件事。第一点，核对数据。第二点，修改图表。第三点，重新运行。',
    '有三件事：第一，核对数据；第二，修改图表；第三，重新运行。',
    '有三件事，一是核对数据，二是修改图表，三是重新运行。',
    '有三件事：一、核对数据。二、修改图表。三、重新运行。',
    '有三件事，第一步核对数据，第二步修改图表，第三步重新运行。',
    '有三件事：第一点是核对数据第二点是修改图表第三点是重新运行',
    '有三件事：第1点，核对数据。第2点，修改图表。第3点，重新运行。',
    '有三件事：1、核对数据；2、修改图表；3、重新运行。',
    '有三件事：\n核对数据\n修改图表\n重新运行',
    '有三件事：核对数据；修改图表；重新运行。',
    '有三件事：首先，核对数据。其次，修改图表。最后，重新运行。',
  ])
    assert.equal(run(raw), wanted, raw);
});
test('separate an introduction, list and shared closing, without adding a fabricated heading', () => {
  const text = '第一，检查数据。第二，画图。第三，保存文件。以上三点先别发布。';
  assert.equal(run(text), '1. 检查数据\n2. 画图\n3. 保存文件\n\n以上三点先别发布。');
  const raw = '有两个问题：第一，样本变了吗？第二，控制变量变了吗？';
  assert.equal(run(raw), '有两个问题：\n\n1. 样本变了吗？\n2. 控制变量变了吗？');
  assert.equal(
    run('我有三个问题：结果如何？方向是否一致？需要复查吗？'),
    '我有三个问题：\n\n1. 结果如何？\n2. 方向是否一致？\n3. 需要复查吗？',
  );
  const note = '先听我说。\n\n还有两点：\n1) 截止周四\n\n2) 只给同事\n\n其他要求不变。';
  assert.equal(run(note), '先听我说。\n\n还有两点：\n\n1. 截止周四\n2. 只给同事\n\n其他要求不变。');
});
test('connected thoughts, follow-ups and sequences stay in prose', () => {
  for (const raw of [
    '我想知道，为什么这里会分点，是不是提示词太严格了？',
    '我想问一下，为什么这里会分点？是不是提示词太严格了？',
    '先以为是网络问题，然后发现本地也这样，最后才意识到是设置的问题。',
    '先检查数据，然后修改图表，然后重新运行。',
    '首先我们得知道为什么，其次才能决定怎么做。',
    '我刚解决了两个问题，然后试了一下，就好了。',
    '我昨天解决了两个问题，为什么今天还出错，是不是没更新？',
    '我有两个问题，但是我不确定，想先问一下。',
    '这两个问题，其实是同一个问题，没必要拆开。',
    '比如：苹果、香蕉、梨都可以。',
    'I was wondering why this happened. Could it be the prompt?',
  ])
    assert.equal(run(raw), raw, raw);
});
test('only announced points, questions and materials are expanded without ordinals', () => {
  assert.equal(run('我有以下几点：核对数据，修改图表。'), '我有以下几点：\n\n1. 核对数据\n2. 修改图表');
  assert.equal(
    run('I have two questions. Who is responsible? When is it due?'),
    'I have two questions:\n\n1. Who is responsible?\n2. When is it due?',
  );
  assert.equal(run('有以下几点。检查数据；修改图表。'), '有以下几点：\n\n1. 检查数据\n2. 修改图表');
  assert.equal(run('我有两个问题，谁负责，什么时候开始？'), '我有两个问题：\n\n1. 谁负责？\n2. 什么时候开始？');
  assert.equal(
    run('显示这些字段：\n- 标题\n- 颜色\n- 尺寸\n\n先不要导出。'),
    '显示这些字段：\n• 标题\n• 颜色\n• 尺寸\n\n先不要导出。',
  );
  assert.equal(
    run('需要的材料包括：签字表、营业执照、合同复印件。'),
    '需要的材料包括：\n• 签字表\n• 营业执照\n• 合同复印件',
  );
  assert.equal(
    run('I have two questions. First, did the sample change? Second, what about the figure?'),
    'I have two questions:\n\n1. Did the sample change?\n2. What about the figure?',
  );
});
test('retain the missing item when a model drops or combines explicit points', () => {
  const raw = '第一点，检查原始样本。第二点，只使用 2013 年。第三点，先别发布。';
  const answer = run(raw, '1. 检查 2013 年的原始样本\n2. 先别发布。');
  assert.equal(answer, '1. 检查原始样本\n2. 只使用 2013 年\n3. 先别发布');
  const flat = run(source, '我有三点：核对数据，修改图表，重新运行。');
  assert.equal(flat, polished);
});
test('single questions, dates, quoted examples, code, versions and numeric changes stay intact', () => {
  for (const raw of [
    '你能给我列三个建议吗？',
    '你先看一下，然后告诉我就行。',
    '比如说到“一、二、三点”，处理方式是什么？',
    '第一张图和第二张图放在一起。',
    '第一点五秒，第二点五秒。',
    '先看第二张图，不对，第一张图。',
    '周二下午一点、两点、三点都可以。',
    '版本 1.2.3 改成 2.0.1。',
    '一、二、三，开始。',
    '我数一下，一二三。',
    '第一个人到了，第二个人还没来。',
    '我追到第二步，第一步还有问题。',
    '1.2 版本和 2.1 版本不兼容。',
    '请保留原话“第一点，别删。第二点，别改。”',
    '这是 `第一点，测试，第二点，提交` 的例子。',
    '不要列清单，直接写一段。',
    'First place was unexpected. Second place was close.',
    '今天先开会，然后再说，然后呢就这样。',
    '我买了苹果、梨和香蕉。',
    '第一点，先确认。第三点，交付。',
  ])
    assert.equal(run(raw), raw, raw);
});
test('honor light, off, plain lines and destination choices, without touching questions and translations', () => {
  for (const patch of [{ cleanup: false }, { cleanupLevel: 'light' }, { style: '单段输出' }])
    assert.equal(run(source, source, patch), source);
  assert.equal(
    run(source, source, { style: '分行，不加项目符号' }),
    '我有三点：\n先检查数据\n改一下图\n重新运行',
  );
  const store = new Store('/unused');
  assert.equal(store.personalize(source, app, 'translate'), source);
  assert.equal(store.personalize(source, app, 'ask'), source);
  assert.equal(run(source, polished, {}, { bundleId: 'com.tencent.xinwechat' }), polished);
  const msg = refinementRequest({ mode: 'dictate', text: source, settings: defaults });
  assert.equal(msg.input, source);
  assert.match(msg.instructions, /编号/);
  assert.match(msg.instructions, /•/);
  assert.match(msg.instructions, /默认.*自然段/);
  assert.doesNotMatch(msg.instructions, /主动识别列举|即使没念序号/);
  const english = refinementRequest({ mode: 'dictate', text: 'I have a thought.', settings: defaults });
  assert.match(english.instructions, /default.*prose/i);
  assert.doesNotMatch(english.instructions, /even implicit sequences/i);
  assert.doesNotMatch(
    refinementRequest({ mode: 'dictate', text: source, settings: { ...defaults, cleanupLevel: 'light' } })
      .instructions,
    /编号/,
  );
});

test('recover lists in streaming Chinese without punctuation, mixed terms and natural lead-ins', () => {
  for (const voice of [
    '今天有三个要点：第一是检查数据，第二是核对签名，第三是提交申请。',
    '今天有三个要点。第一个点，检查数据；第二个点，核对签名；第三个点，提交申请。',
    '今天有三个要点，一，检查数据，二，核对签名，三，提交申请。',
    '今天有三个要点一是检查数据二是核对签名三是提交申请',
    '今天有三个要点第一检查数据第二核对签名第三提交申请',
    '今天有三个要点首先检查数据其次核对签名最后提交申请',
    '今天有三个要点：1. 检查数据 2. 核对签名 3. 提交申请',
    '今天有三个要点：1）检查数据，2）核对签名，3）提交申请。',
    '今天有三个要点：第一点检查数据第二点核对签名第三点提交申请',
    '今天有三个要点：①检查数据 ②核对签名 ③提交申请。',
  ])
    assert.equal(run(voice), '今天有三个要点：\n\n1. 检查数据\n2. 核对签名\n3. 提交申请', voice);
  for (const voice of [
    '我更新了配置，你先看一下参数，然后在测试环境验证，然后重新导出 PDF。',
    '我更新了配置你先看一下参数然后在测试环境验证然后重新导出 PDF',
  ])
    assert.equal(run(voice), voice);
  assert.equal(
    run('第一点使用 v1.2.3，第二点不要修改 dry_run，第三点检查 /tmp/a.csv。'),
    '1. 使用 v1.2.3\n2. 不要修改 dry_run\n3. 检查 /tmp/a.csv',
  );
});
test('formatting is stable and keeps code, mixed lists, unrelated labels and a common closing intact', () => {
  const fixed =
    '我的要求：\n\n1. 仅保留 2.5%\n2. 在 `file_name` 记录结果\n3. 不更改 https://example.org/v1.2/list\n\n全部完成后再提交。';
  assert.equal(run(fixed), fixed);
  assert.equal(run(source, run(source)), run(source));
  const mixed = '需要处理两处：\n\n1. 更新卡片\n   • 字体\n   • 间距\n2. 检查图例';
  for (const sample of [
    mixed,
    '第一批货已经发出，第二批货还在准备。',
    '我原定下午三点，后来又改成四点，五点也可以，等通知。',
    '会议在两点，能不能赶上，取决于交通。',
    '解释一下第一点的结论和第二点的区别。',
    '我的第一点意见和第二点意见互相冲突吗？',
    '他跑了第一，我跑了第二，明天再比。',
    '“第一句”并不等于“第一点”，“第二点”也一样。',
    '两个问题都差不多，改了第一个，第二个也就解决了。',
    '你先确认，然后再说，然后呢就这样。',
    '我先去了公园，然后遇到朋友，然后一起喝了咖啡。',
    '先是天阴了，然后下雨，然后我就打了把伞。',
    '第一点，第二点，第三点这样的措辞需要保留吗？',
    '你要的是 A. B. Smith 还是 C. D. Lee？',
    '1.5 小时后开会，2.0 版本照常发布。',
    '版本 v1.2.3 到 v2.0.1 期间不改 /a/b/file.csv。',
  ])
    assert.equal(run(sample), sample, sample);
});

test('labels keep their own references, reported values, and restrictions', () => {
  const constraints = '第一点，甲的上限为 5%。第二点，乙的上限为 7%。第三点，先别发给客户。';
  for (const unsafe of [
    '1. 甲的上限为 7%\n2. 乙的上限为 5%\n3. 先别发给客户',
    '1. 甲不超过 5%\n2. 乙的上限为 7%\n3. 发给客户',
  ])
    assert.equal(routeResult('dictate', unsafe, app, constraints).text, constraints);
  assert.equal(
    run('第一点，打开目录。第二点，删除第一项。第三点，保持不变。'),
    '1. 打开目录\n2. 删除第一项\n3. 保持不变',
  );
  assert.equal(
    run('第一步，打开信封。第二步，检查第一步结果。第三步，拆信。'),
    '1. 打开信封\n2. 检查第一步结果\n3. 拆信',
  );
  assert.equal(run('第一点是检查第二步，第二点是保存。'), '1. 检查第二步\n2. 保存');
  for (const spoken of [
    '第一条规定和第二条规定的内容是否一样？',
    '第一步不对，第二步才对。',
    '第一点不对，第二点才是我说的。',
    '第一个方案不是第二个方案的简化版。',
  ])
    assert.equal(run(spoken), spoken);
  const correction = '第一点，保留 5%。第二点，定在 7%，不对，改成 8%。第三点，别动其他内容。';
  assert.equal(
    run(correction, '1. 保留 5%\n2. 定在 8%\n3. 别动其他内容'),
    '1. 保留 5%\n2. 定在 8%\n3. 别动其他内容',
  );
});

test('coordinate related subjects under their shared predicate only with literal support in speech', () => {
  const voice = '我想让你改两处。首先，按钮太小了，然后就是标题和副标题都偏大。';
  const split = '请调整两处：\n• 按钮太小了\n• 标题偏大\n• 副标题也偏大';
  assert.equal(run(voice, split), '请调整两处：\n\n1. 按钮太小了\n2. 标题和副标题都偏大');
  const casual = '首先按钮太小然后标题和副标题其实也是偏大的';
  assert.equal(run(casual, split), casual);
  const diff = split.replace('副标题也偏大', '副标题也偏小');
  assert.equal(run(voice, diff), diff);
  assert.equal(run('按钮小，标题大，副标题也大。', split), '按钮小，标题大，副标题也大。');
  assert.equal(run('我想看以下字段：颜色、重量和材质。'), '我想看以下字段：\n• 颜色\n• 重量\n• 材质');
  assert.equal(run('我想看以下字段：颜色、重量，还有材质。'), '我想看以下字段：\n• 颜色\n• 重量\n• 材质');
  assert.equal(run('随便写上颜色、重量和材质就好。'), '随便写上颜色、重量和材质就好。');
});
test('model numbering cannot create list intent or invent a heading for follow-ups', () => {
  const raw = '这份清单你能帮我看看吗？什么时候更新？有什么要留意的？';
  const out = '1. 这份清单，你能帮我看看吗？\n2. 什么时候更新？\n3. 有什么要留意的？';
  assert.equal(run(raw, out), raw);
  const prose = '这份清单，你能帮我看看吗？什么时候更新？有什么要留意的？';
  assert.equal(run(raw, prose), prose);
  const distinct = '1. 这份清单，你能帮我看看吗？\n2. 那份报告，能帮我修改吗？';
  const spoken = '这份清单你能帮我看看吗？那份报告能帮我修改吗？';
  assert.equal(run(spoken, distinct), spoken);
});
test('reject added numbering and bullets even when the model supplies its own list cue', () => {
  const raw = '我想知道，为什么这里会分点，是不是提示词太严格了？';
  for (const reply of [
    '我想知道：\n\n1. 为什么这里会分点？\n2. 是不是提示词太严格了？',
    '我有两个问题：\n1、为什么分点？\n2、提示词太严格了吗？',
    '1）为什么分点？2）提示词太严格了吗？',
    '一、为什么分点？二、提示词太严格了吗？',
    '（1）为什么分点？\n（2）提示词太严格了吗？',
    '• 为什么分点？\n• 提示词太严格了吗？',
    '- 为什么分点？\n- 提示词太严格了吗？',
    '我有两个问题：为什么分点？提示词太严格了吗？',
  ]) assert.equal(run(raw, reply), raw, reply);
  const english = 'Please review it and then let me know what you think.';
  assert.equal(run(english, '1. Review it.\n2. Let me know what you think.'), english);
  const notes = { bundleId: 'md.obsidian' };
  const sequence = '先看数据，然后检查一下图表，再告诉我结果。';
  assert.equal(run(sequence, '任务：\n看数据\n检查图表\n告诉我结果', {}, notes), sequence);
});

test('repair a counted technical term only with matching tones, a mathematical context and a second cue', () => {
  assert.equal(
    run('这个久参树模型的数学形式是什么？拟合代码也给我看看。'),
    '这个九参数模型的数学形式是什么？拟合代码也给我看看。',
  );
  assert.equal(
    run('我在做回归拟合，帮我写一下这个期餐数方程的公式。'),
    '我在做回归拟合，帮我写一下这个七参数方程的公式。',
  );
  for (const s of [
    '这个无参数模型的数学形式是什么？拟合代码也给我看看。',
    '这个思参数模型的数学形式是什么？拟合代码也给我看看。',
    '这个久参树模型怎么用？',
    '数学模型里有个函数，名字叫“久参树模型”，代码里别改。',
    '请核对食堂的用餐数模型和数学预测代码。',
    '食堂的数学公式和拟合代码要保留原有的期餐数模型。',
    '这段代码的数学表达写在 \x60久参树模型\x60 里。',
  ])
    assert.equal(run(s), s);
  const raw = '这个久参树模型的数学形式是什么？拟合代码也给我看看。';
  for (const patch of [{ cleanup: false }, { cleanupLevel: 'light' }])
    assert.equal(run(raw, raw, patch), raw);
  const custom = new Store('/unused');
  custom.data.dictionary = [{ term: '久参树模型', aliases: [] }];
  assert.equal(custom.personalize(raw, app, 'dictate', undefined, { raw }), raw);
  const generic = new Store('/unused');
  generic.data.dictionary = [{ term: '模型', aliases: [] }];
  assert.ok(generic.personalize(raw, app, 'dictate', undefined, { raw }).includes('九参数模型'));
});

test('standalone spoken numbering, repeated ordinals and introductory ordinal references', () => {
  const three = '1. 量尺寸\n2. 改图纸\n3. 打印';
  for (const raw of [
    '一，量尺寸，二，改图纸，三，打印。',
    '1，量尺寸，2，改图纸，3，打印。',
    '第一件，量尺寸。第二件，改图纸。第三件，打印。',
    '第一点就是量尺寸，第二点是改图纸，第三点是打印。',
    '1. 第一点，量尺寸。\n2. 第二点，改图纸。\n3. 第三点，打印。',
    '1. 首先，量尺寸。\n2. 其次，改图纸。\n3. 最后，打印。',
  ])
    assert.equal(run(raw), three, raw);
  assert.equal(run('第一点是不要涂色，第二点是检查尺寸。'), '1. 不要涂色\n2. 检查尺寸');
  assert.equal(
    run('One, check the date. Two, call the office. Three, send the invoice.'),
    '1. Check the date.\n2. Call the office.\n3. Send the invoice.',
  );
  const existing = '第一点是范围，第二点是进度。我的要求：\n\n1. keep_this 不要改\n2. 先做第一步，再做第二步';
  assert.equal(run(existing), existing);
  const two = '检查项：\n\n1. time series\n2. time zones\n\n改动：\n\n1. 放大\n2. 缩小';
  assert.equal(run(two), two);
  assert.equal(
    run('我有三点。第一，扫描。第二，审核。第三，保存，以上三点先别对外发。'),
    '我有三点：\n\n1. 扫描\n2. 审核\n3. 保存\n\n以上三点先别对外发。',
  );
});
test('a request for a list is dictated, never executed or filled in by the editor', () => {
  const one = '请帮我列出三种蔬菜。';
  assert.equal(run(one, '1. 胡萝卜\n2. 西兰花\n3. 南瓜'), one);
  const English = 'Please list three colors.';
  assert.equal(run(English, '1. Red\n2. Blue\n3. Green'), English);
  const request = '帮我拟三个要点，别展开，越简短越好，控制在五十字。';
  assert.equal(run(request), request);
  const raw = '你能帮我检查这封信吗？';
  assert.equal(
    run(
      raw,
      '以下是建议：\n\n1. 修改所有开头的称呼，并加上感谢语和具体背景信息。\n2. 结尾加入一个友好的邀请，以及对下次会议的安排和期待。',
    ),
    raw,
  );
  for (const speech of [
    '数到一，二，三就开始。',
    '1，2，3，出发！',
    'One, two, three, go!',
    '周一，跑步，周二，读书，周三，上班。',
    '第一件外套和第二件外套颜色一样吗？',
    '今天下午三点去教室，四点去操场，五点下课。',
  ])
    assert.equal(run(speech), speech, speech);
});

test('a running dictation keeps its editing mode while local permissions remain live', () => {
  const store = new Store('/unused');
  store.data.settings.cleanup = false;
  const fromJob = (editing) => store.personalize(source, app, 'dictate', undefined, { raw: source, editing });
  assert.equal(fromJob('organize'), '我有三点：\n\n1. 先检查数据\n2. 改一下图\n3. 重新运行');
  assert.equal(fromJob(undefined), source);
  store.data.settings.cleanup = true;
  assert.equal(fromJob('light'), source);
  assert.equal(fromJob('off'), source);
});

test('three real questions are not an order, a prohibition or a request for suggestions', () => {
  const raw = '关于图书馆我有几个问题，周日开门吗，能不能带水进去，还要不要预约？';
  const edited = '关于图书馆，我想确认几件事：\n\n1. 周日开门吗？\n2. 可以带水进去吗？\n3. 还需要预约吗？';
  assert.equal(run(raw, edited), edited);
  assert.equal(
    run(raw),
    '关于图书馆我有几个问题：\n\n1. 周日开门吗？\n2. 能不能带水进去？\n3. 还要不要预约？',
  );
  const alternate = '这个场馆还有几个事情不清楚，在哪里集合啊，带水可以吗，参观完以后有没有摆渡车？';
  assert.equal(
    run(alternate),
    '这个场馆还有几个事情不清楚：\n\n1. 在哪里集合啊？\n2. 带水可以吗？\n3. 参观完以后有没有摆渡车？',
  );
  const q = '有几个问题：在哪里集合？几点出发？能带宠物吗？';
  assert.equal(run(q), '有几个问题：\n\n1. 在哪里集合？\n2. 几点出发？\n3. 能带宠物吗？');
  const veto = '第一点，停一下。第二点，不要取消预约。';
  assert.equal(routeResult('dictate', '1. 停一下\n2. 取消预约', app, veto).text, veto);
  assert.equal(run('箱子需要装这些材料：纸张、墨水和标签。'), '箱子需要装这些材料：\n• 纸张\n• 墨水\n• 标签');
});
test('avoid generating requested examples even when the speaker specifies length or format', () => {
  const raw = '帮我想三条适合春天的广告词，每条简短一点。';
  for (const response of [
    '1. 春色满园！\n2. 走进春天！\n3. 迎接春光！',
    'Spring is here.\nSpring for joy.\nSee the flowers.',
  ])
    assert.equal(run(raw, response), raw);
  const other = '能不能推荐三个露营地，交通方便就行。';
  assert.equal(run(other, '1. 北山\n2. 南湖\n3. 东谷'), other);
  const actual = '帮我想三个问题。第一，去哪里？第二，谁负责？第三，预算是多少？';
  assert.equal(
    run(actual, '三个问题：\n\n1. 去哪里？\n2. 谁负责？\n3. 预算是多少？'),
    '三个问题：\n\n1. 去哪里？\n2. 谁负责？\n3. 预算是多少？',
  );
});
test('a single paragraph override is applied after a structured model reply', () => {
  const s = '我有三点：核对数据，修改图表，重新运行。';
  assert.equal(run(source, polished, { style: '单段输出' }), s);
  assert.equal(run(source, polished, { appStyles: { 'com.openai.codex': 'Single paragraph' } }), s);
  assert.equal(
    run(source, polished, { style: '分行，不加项目符号' }),
    '我有三点：\n核对数据\n修改图表\n重新运行',
  );
  assert.equal(
    run(source, polished, { style: 'bullet points' }),
    '我有三点：\n- 核对数据\n- 修改图表\n- 重新运行',
  );
});

test('do not turn numeric labels, approximate counts or menu descriptions into lists', () => {
  for (const line of [
    '检查 level 等于 1、等于 2、等于 3 的情况。',
    '看看 Step 1、Step 2、Step 3 的逻辑能否合并。',
    '你上面说 Phase 1、Phase 2、Phase 3 各是什么意思？',
    '第二个问题，能不能合并，成本高吗？',
    '我看只有一两个点，稍微修一下就好，不用重做。',
    '你点一下右上角的三个点，然后选择分享，发到群里，最后关掉窗口。',
    '先检查原来的设置。\n\n然后去另一个页面，然后点击按钮。',
  ])
    assert.equal(run(line), line, line);
});
