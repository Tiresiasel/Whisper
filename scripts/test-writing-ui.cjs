const desktop = require('../tests/desktop.cjs');
const path = require('node:path');
const fs = require('node:fs/promises');

desktop(
  'writing preferences, sample comparison and app-specific model changes',
  async ({
    win,
    state,
    overrides,
    called,
    assert,
    wait,
    js,
    q,
    all,
    text,
    exists,
    value,
    click,
    field,
    key,
    event,
    refresh,
    until,
    size,
    audit,
  }) => {
    const mail = 'com.apple.mail',
      notes = 'com.apple.notes';
    // Use Chromium hit testing and actual pointer events for the main acceptance path.
    const point = async (selector) => {
      const at = await js(`(() => {
      const el = ${q(selector)};
      el.scrollIntoView({block:'nearest'});
      const {x,y,width,height} = el.getBoundingClientRect();
      const p = {x:Math.round(x + width/2),y:Math.round(y + height/2)};
      return el.contains(document.elementFromPoint(p.x,p.y)) ? p : null;
    })()`);
      assert.ok(at, 'Unreachable control: ' + selector);
      for (const type of ['mouseMove', 'mouseDown', 'mouseUp'])
        win.webContents.sendInputEvent({ type, ...at, button: 'left', clickCount: 1 });
      await wait(100);
    };
    const go = (id) => click('[data-wto="' + id + '"]');
    const selected = () => js(q('[data-wto][aria-current=page]') + '.dataset.wto');
    const copies = () => js(all('.w-choice .w-copy') + '.map(n=>n.innerText)');
    const screenshot = async (name) => {
      if (!process.argv.includes('--capture')) return;
      const dir = path.resolve('build/writing-audit');
      await fs.mkdir(dir, { recursive: true });
      await wait(220);
      await fs.writeFile(path.join(dir, name + '.png'), (await win.webContents.capturePage()).toPNG());
    };
    Object.assign(state.settings, { interfaceLanguage: 'zh', theme: 'light' });
    Object.assign(state.history[0], { bundleId: mail, appName: '邮件' });
    Object.assign(state.history[1], { bundleId: notes, appName: '备忘录' });
    state.writingTarget = { bundleId: notes, name: '备忘录' };
    const messages = 'com.apple.MobileSMS',
      safari = 'com.apple.Safari';
    Object.assign(state.history[2], { bundleId: messages, appName: '信息' });
    Object.assign(state.history[3], { bundleId: safari, appName: 'Safari' });
    overrides.styleAppNames = () =>
      state.settings.interfaceLanguage === 'zh'
        ? { [mail]: '邮件', [notes]: '备忘录', [messages]: '信息' }
        : { [mail]: 'Mail', [notes]: 'Notes', [messages]: 'Messages' };
    if (process.argv.includes('--capture')) {
      const { Native } = await import('../src/native.mjs');
      const helper = new Native(path.resolve('build/WhisperDeskHelper'));
      try {
        const images = await helper.request('readerIcons', { bundleIds: [mail, notes, messages, safari] });
        overrides.styleIcons = () => images;
      } finally {
        helper.close();
      }
    }
    await size(1060, 760);
    await refresh();
    await click('[data-entry=h0]');
    await click('[data-history=style]');
    await until(q('#writing') + '?.open');
    assert.equal(await selected(), mail);
    assert.equal(await text('.w-inherit'), '跟随通用');
    assert.equal(await exists('#w-prompt'), false);
    assert.equal(await exists('#w-save:disabled'), true);
    const initial = await copies();
    assert.equal(new Set(initial).size, 3);
    await audit();
    await screenshot('compare');
    await click('#w-example');
    assert.notDeepEqual(await copies(), initial);
    await click('#w-example');
    await click('#w-example');
    assert.deepEqual(await copies(), initial);
    assert.equal(called('generateWriting').length, 0);
    assert.equal(called('saveWriting').length, 0);
    await point('[data-wselect="2"]');
    assert.equal(called('saveWriting').length, 0);
    await point('#w-save');
    assert.ok(state.writing.apps[mail].prompt.includes('礼貌'));
    await go(notes);
    assert.equal(await text('.w-inherit'), '跟随通用');
    await go('');
    await click('[data-wselect="1"]');
    await click('#w-save');
    await go(notes);
    assert.match(await text('.w-choice[aria-checked=true] strong'), /简明提要/);
    await go(mail);
    assert.match(await text('.w-choice[aria-checked=true] strong'), /正式得体/);
    await click('#w-reset');
    await click('#w-stay');
    assert.ok(state.writing.apps[mail]);
    await click('#w-reset');
    await click('#w-confirm');
    assert.equal(state.writing.apps[mail], undefined);
    assert.match(await text('.w-choice[aria-checked=true] strong'), /简明提要/);
    await click('#w-exit');
    await click('[data-entry=h1]');
    await click('[data-history=style]');
    assert.equal(await selected(), notes);
    await click('#w-exit');
    await click('[data-page=settings]');
    await click('[data-pref=personalization]');
    await click('#editAppStyles');
    assert.equal(await selected(), notes);
    await click('#w-exit');
    await click('#editStyle');
    assert.equal(await selected(), '');
    await click('#w-reset');
    await click('#w-save');
    await go(mail);

    const { generateWriting } = await import('../src/writing-model.mjs');
    const raw = {
      title: '分行速记',
      description: '每行一条，直接查看时间、地点和要带的材料。',
      prompt:
        '把独立信息整理成简短的分行提示，不增加编号。保留每个条件和对应行动的关系。用完整明确的关键词。',
      examples: [
        '看样会 · 周四改到周五下午三点\n地点 · 二楼工作室\n携带 · 新纸样、上次的色卡',
        '封面 · 靛蓝色\n标题 · 上移，增加插图留白\n试印前 · 发预览',
        '地铁延误 · 晚到十分钟\n碰面 · 南门\n下雨 · 大厅等我',
      ],
    };
    const tuned = {
      title: '分段致谢',
      description: '先说变动，另起一段说明要求，结尾致谢。',
      prompt:
        '简明说明时间与地点的变动，使用数字表示时间。将后续的请求单独写在第二段，结尾保留简短致谢。保持条件、意图与否定，不引入新信息。',
      examples: [
        '周四的看样会改到周五 15:00，地点仍是 2 楼工作室。\n\n请带上新纸样和上次的色卡。谢谢！',
        '封面用靛蓝色，标题上移，给插图多留些空白。\n\n请在试印前把预览发给我。谢谢！',
        '地铁延误，我会晚到 10 分钟。\n\n南门见，下雨就改到大厅等我。谢谢！',
      ],
    };
    const simulate = async (_id, input) =>
      generateWriting(input, {
        settings: state.settings,
        key: 'sk-' + 'z'.repeat(30),
        available: ['gpt-6-luna'],
        fetchImpl: async (_url, { body }) => {
          const request = JSON.parse(body);
          assert.equal(request.model, 'gpt-6-luna');
          assert.doesNotMatch(body, /com\.apple|Sample transcript|Raw 0|备忘录/);
          const answer = input.operation === 'draw' ? raw : tuned;
          return Response.json({
            status: 'completed',
            output: [
              {
                role: 'assistant',
                type: 'message',
                content: [{ type: 'output_text', text: JSON.stringify(answer) }],
              },
            ],
          });
        },
      });
    overrides.generateWriting = simulate;
    await point('#w-draw');
    assert.equal((await copies()).length, 4);
    assert.equal((await copies())[0], raw.examples[0]);
    assert.deepEqual((await copies()).slice(1), initial);
    assert.equal(called('generateWriting').length, 1);
    assert.deepEqual(state.writing.apps, {});
    await screenshot('draw');
    await click('#w-draw');
    assert.match(await text('.w-error'), /相似/);
    assert.equal((await copies()).length, 4);
    await click('#w-tune');
    assert.ok(await exists('#w-keep:disabled'));
    await click('[data-tweak=split]');
    await click('[data-tweak=thank]');
    await click('[data-tweak=numeric]');
    await until('!' + q('#w-keep') + '.disabled');
    assert.equal(called('generateWriting').length, 3, 'rapid changes should only preview once');
    assert.equal(called('generateWriting').at(-1).args[1].prompt, raw.prompt);
    assert.equal(await text('.w-after .w-copy'), tuned.examples[0]);
    await screenshot('refine');
    await click('#w-example');
    assert.equal(await text('.w-after .w-copy'), tuned.examples[1]);
    assert.equal(called('generateWriting').length, 3);
    await field('#w-note', '请保留完整称呼');
    assert.equal(await exists('#w-keep:disabled'), true);
    await wait(680);
    assert.equal(called('generateWriting').length, 3, 'typing alone must not send a freeform note');
    await key('Enter', 'Enter');
    assert.equal(called('generateWriting').at(-1).args[1].note, '请保留完整称呼');
    await click('#w-keep');
    assert.deepEqual((await copies()).slice(0, 2), [tuned.examples[1], raw.examples[1]]);
    assert.deepEqual(state.writing.apps, {});
    await click('#w-save');
    assert.deepEqual(state.writing.apps[mail], { type: 'model', language: 'zh', ...tuned });
    await click('#w-advanced');
    assert.equal(await value('#w-prompt'), tuned.prompt);
    await click('#w-allstyles');
    await click('#w-tune');
    await click('[data-tweak=warm]');
    await click('[data-tweak=formal]');
    assert.equal(await exists('[data-tweak=warm][aria-pressed=false]'), true);
    await until(q('.w-error') + '?.textContent.includes("相似")');
    assert.equal(called('generateWriting').at(-1).args[1].prompt, tuned.prompt);
    await click('#w-reset-tune');
    await click('#w-allstyles');
    await go(notes);
    await click('#w-advanced');
    assert.equal(await exists('#w-keep:disabled'), true);
    await field('#w-prompt', '');
    assert.equal(await exists('#w-keep:disabled'), true);
    await go(mail);
    assert.equal(await exists('#w-confirm:disabled'), true);
    await click('#w-stay');
    await field('#w-prompt', 'sk-proj-' + 'a'.repeat(38));
    assert.ok(await exists('#w-preview:disabled'));
    assert.ok(await exists('#w-keep:disabled'));
    await field('#w-prompt', '只用礼貌的措辞，保留完整称谓，结尾谢谢。');
    await click('#w-allstyles');
    assert.ok(await exists('#w-discard'));
    await click('#w-stay');
    assert.equal(await value('#w-prompt'), '只用礼貌的措辞，保留完整称谓，结尾谢谢。');
    await click('#w-preview');
    assert.equal(await text('.w-manual-result'), tuned.examples[1]);
    await click('#w-allstyles');
    await click('#w-confirm');
    assert.equal(state.writing.apps[notes], undefined);
    await go(mail);
    assert.ok(await exists('#w-confirm'));
    await click('#w-confirm');
    assert.equal(state.writing.apps[notes].prompt, '只用礼貌的措辞，保留完整称谓，结尾谢谢。');
    assert.equal(await selected(), mail);
    await click('#w-exit');
    assert.doesNotMatch(await text('#preferenceBody'), /礼貌的措辞|使用数字表示时间/);
    await click('#editAppStyles');
    assert.equal(await selected(), notes);
    await go(mail);
    assert.equal(await text('.w-choice:first-child strong'), '分段致谢');
    let late;
    overrides.generateWriting = () =>
      new Promise((resolve) => {
        late = resolve;
      });
    await click('#w-draw');
    assert.ok(await exists('#w-draw:disabled'));
    await click('#w-stop');
    assert.equal(called('cancelWriting').length, 1);
    late({ type: 'model', language: 'zh', ...raw });
    await wait();
    assert.equal(await text('.w-choice:first-child strong'), '分段致谢');
    await click('#w-draw');
    await go(notes);
    assert.equal(called('cancelWriting').length, 2);
    late({ type: 'model', language: 'zh', ...raw });
    await wait();
    assert.equal(await selected(), notes);
    assert.equal(await text('.w-choice:first-child strong'), '自定义写法');
    assert.equal(state.writing.apps[mail].prompt, tuned.prompt);
    await click('#w-exit');
    await click('#closeSettings');
    await click('[data-entry=h0]');
    await click('[data-history=style]');
    await key('ArrowDown', 'ArrowDown');
    assert.equal(await exists('[data-wselect="1"][aria-checked=true]'), true);
    await click('#w-exit');
    await click('#w-discard');
    assert.equal(state.writing.apps[mail].prompt, tuned.prompt);
    assert.equal(await text('#historyText'), 'Sample transcript 0');
    const saved = structuredClone(state.writing);
    state.writing.apps[mail] = { type: 'legacy', prompt: '保留句末标点。' };
    await click('[data-history=style]');
    assert.equal(await text('.w-choice:first-child strong'), '原有偏好');
    const beforeLegacy = called('generateWriting').length;
    await click('#w-tune');
    await click('#w-stay');
    assert.equal(called('generateWriting').length, beforeLegacy);
    await click('#w-tune');
    await click('#w-confirm');
    await field('#w-note', '请更亲切');
    await click('#w-allstyles');
    await click('#w-discard');
    assert.equal(await exists('#w-prompt'), false);
    assert.equal(await exists('#w-save:disabled'), true);
    await click('#w-exit');
    state.writing = saved;
    overrides.chooseStyleApp = () => ({
      bundleId: 'org.example.VeryLong',
      name: 'A very long application name '.repeat(4),
    });
    await click('[data-history=style]');
    await click('#w-add');
    await size(780, 540);
    await click('[data-wselect="1"]');
    await audit();
    await point('#w-save');
    assert.ok(state.writing.apps['org.example.verylong']);
    await click('#w-exit');
    state.writing = saved;
    delete state.writing.apps['org.example.verylong'];
    for (const lang of ['zh', 'en']) {
      for (const theme of ['light', 'dark']) {
        state.settings.interfaceLanguage = lang;
        state.settings.theme = theme;
        await refresh();
        await click('[data-entry=h0]');
        await click('[data-history=style]');
        await size(780, 540);
        await audit();
        await screenshot('small-' + lang + '-' + theme);
        await click('#w-tune');
        await audit();
        await click('#w-allstyles');
        await click('#w-advanced');
        await audit();
        await click('#w-allstyles');
        await go('');
        await size(1060, 760);
        await audit();
        await screenshot('compare-' + lang + '-' + theme);
        await click('#w-exit');
      }
    }
    // A previously saved built-in stays the same choice across UI languages.
    const { writingPreset } = await import('../src/writing-styles.mjs');
    state.writing.general = writingPreset('brief', 'zh');
    state.settings.interfaceLanguage = 'en';
    state.settings.cleanup = false;
    await refresh();
    await click('[data-entry=h0]');
    await click('[data-history=style]');
    await go('');
    assert.equal((await copies()).length, 3);
    assert.equal(new Set(await copies()).size, 3);
    assert.match(await text('.w-model p'), /Enable text editing/);
    await key('End', 'End');
    await key('KeyS', 's', { metaKey: true });
    assert.equal(state.writing.general.preset, 'polished');
    await click('#w-tune');
    await field('#w-note', 'sk-proj-' + 'c'.repeat(45));
    await click('[data-tweak=warm]');
    assert.ok(await exists('#w-preview:disabled'));
    assert.match(await text('.w-message'), /sensitive/);
    await click('#w-allstyles');
    await click('#w-discard');
    await click('#w-exit');
    state.settings.cleanup = true;
    state.settings.cleanupLevel = 'light';
    state.hasKey = true;
    await refresh();
    await click('[data-history=style]');
    assert.match(await text('.w-model p'), /formatting only/);
    await click('#w-exit');
    state.hasKey = false;
    const saves = called('saveWriting').length;
    overrides.generateWriting = (_id, input) => generateWriting(input, { settings: state.settings, key: '' });
    await refresh();
    await click('[data-history=style]');
    assert.match(await text('#w-provider'), /Connect a service/);
    await click('#w-draw');
    assert.match(await text('.w-error'), /Connect/);
    assert.equal(called('saveWriting').length, saves);
    await click('#w-provider');
    assert.equal(await js(q('#writing') + '.open'), false);
    assert.match(await text('#preferencesTitle'), /Connections/);
  },
);
