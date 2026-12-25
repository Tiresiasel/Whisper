const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path'),
  fs = require('node:fs/promises'),
  assert = require('node:assert/strict');
app.setPath('userData', '/private/tmp/whisper-capsule-test-' + process.pid);
app.whenReady().then(async () => {
  try {
    app.dock.hide();
    const calls = [],
      errors = [];
    let rejectStart = false,
      regions = [];
    ipcMain.handle('capsule-test', (_e, name, args) => {
      if (name === 'capsuleLayout') {
        regions = args[0].regions;
        return;
      }
      calls.push({ name, args });
      if (name === 'record' && rejectStart) throw Error('请检查麦克风权限');
    });
    const w = new BrowserWindow({
      show: false,
      width: 384,
      height: 169,
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      webPreferences: {
        preload: path.resolve('tests/capsule-preload.cjs'),
        contextIsolation: true,
        sandbox: true,
        backgroundThrottling: false,
      },
    });
    w.webContents.on('console-message', (event) => {
      if (event.level === 'error') errors.push(event.message);
    });
    const js = (c) => w.webContents.executeJavaScript(c),
      wait = () => new Promise((r) => setTimeout(r, 80));
    const click = async (id) => {
      await js(`document.getElementById('${id}').click()`);
      await wait();
    };
    // Exercise the installed archive with the same isolated preload and fake audio.
    const root = process.env.WHISPER_TEST_BUNDLE
      ? path.resolve(process.env.WHISPER_TEST_BUNDLE, 'Contents/Resources/app.asar')
      : process.cwd();
    await w.loadFile(path.join(root, 'renderer/recorder.html'));
    await wait();
    await js(`import('./recorder.js').then(m=>{window.testCapsule=m.capsule})`);
    const status = async (phase, mode = 'dictate') => {
      w.setSize(384, 169);
      await js(`testCapsule.status(${JSON.stringify({ phase, mode })})`);
      await wait();
    };
    const dir = path.join(app.getPath('userData'), 'capsule');
    await fs.mkdir(dir, { recursive: true });
    const shot = async (name) => {
      await wait();
      await fs.writeFile(`${dir}/${name}.png`, (await w.webContents.capturePage()).toPNG());
    };
    await js("testCapsule.configure({interfaceLanguage:'en',fnKey:true,fnActive:true})");
    await js("testCapsule.status({phase:'starting',mode:'translate',pendingGesture:true})");
    assert.equal(
      await js(
        "document.getElementById('capsule').hidden && document.getElementById('translation').hidden && !document.getElementById('status').textContent",
      ),
      true,
    );
    await status('shortcutGuide');
    assert.deepEqual(
      await js("Array.from(document.querySelectorAll('#shortcutGuide kbd'),x=>x.textContent)"),
      ['Fn', 'Fn + Space', 'Fn + Left Shift'],
    );
    assert.equal(
      await js(
        "document.querySelector('#capsule').hidden && document.querySelector('#translation').hidden && !document.querySelector('#shortcutGuide').hidden && document.querySelector('#shortcutGuide').getBoundingClientRect().top > 0",
      ),
      true,
    );
    await shot('shortcut-guide');
    assert.equal(regions.length, 3);
    await js("document.querySelectorAll('#guideRows button')[1].click()");
    await wait();
    assert.deepEqual(calls.at(-1), { name: 'record', args: ['ask'] });
    await js(
      "testCapsule.configure({interfaceLanguage:'zh',fnKey:true,fnActive:true,removedShortcuts:['translate']})",
    );
    assert.equal(await js("document.querySelectorAll('#shortcutGuide kbd').length"), 2);
    await status('recording');
    await js('testCapsule.elapsed(4)');
    assert.equal(await js("document.querySelector('#hint').hidden"), true);
    await js('testCapsule.elapsed(5)');
    assert.equal(
      await js("document.querySelector('#hint').hidden"),
      true,
      'No timed instructions during dictation',
    );
    await shot('uninterrupted');
    await js('testCapsule.elapsed(9)');
    assert.equal(await js("document.querySelector('#hint').hidden"), true);
    await js(
      "testCapsule.configure({interfaceLanguage:'en',fnKey:true,fnActive:true,showTips:false});testCapsule.elapsed(5)",
    );
    assert.equal(await js("document.querySelector('#hint').hidden"), true);
    await status('idle');
    await click('stop');
    assert.equal(calls.at(-1).name, 'record');
    await shot('idle');
    await status('recording');
    assert.equal(await js(`document.getElementById('translation').hidden`), true);
    assert.deepEqual(
      await js(`(()=>{
      const c=document.querySelector('#capsule'),a=document.querySelector('#activity').getBoundingClientRect();
      return [Math.round(c.getBoundingClientRect().width-a.width),c.offsetHeight,Math.round(a.left+a.width/2),getComputedStyle(c).backgroundColor,
      getComputedStyle(document.body).backgroundColor,document.querySelector('#prompt').textContent];
    })()`),
      [92, 33, 192, 'rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)', 'Dictate'],
    );
    assert.equal(regions.length, 2, 'Only the two buttons should capture clicks');
    await shot('dictation');
    const waveform = () => js("document.getElementById('wave').toDataURL()");
    const scene = () => js('document.body.dataset.motion');
    const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const waitForScene = async (expected) => {
      for (let i = 0; i < 65; i++) {
        if ((await scene()) === expected) return;
        await delay(25);
      }
      assert.equal(await scene(), expected);
    };
    await delay(1300);
    const silence = await waveform();
    await js(`testCapsule.samples(new Float32Array(2048).fill(.18))`);
    await delay(175);
    assert.notEqual(await waveform(), silence);
    await shot('waveform');
    await click('stop');
    assert.equal(calls.at(-1).name, 'stop');
    await click('cancel');
    assert.equal(calls.at(-1).name, 'cancel');
    await status('stopping');
    assert.equal(await scene(), 'stop');
    await status('transcribing');
    await waitForScene('gather');
    await shot('full-line');
    assert.equal(regions.length, 0, 'No invisible buttons during the inward pull');
    await delay(215);
    await shot('gather');
    await waitForScene('transcribe');
    await delay(150);
    assert.deepEqual(
      await js(`(()=>{
      const c=document.querySelector('#wave'),d=c.width/384,ctx=c.getContext('2d');
      const light=(x,y,r)=>ctx.getImageData((x-r)*d,(y-r)*d,2*r*d,2*r*d).data.some((v,i)=>i%4===3&&v>12);
      return [light(183,77,2),light(192,77,2),light(201,77,2),light(192,90,1),light(192,84,1),light(64,90,1)];
    })()`),
      [true, true, true, true, false, false],
      'Three lights sit above a separate, short silver line',
    );
    assert.equal(await js("document.querySelector('#capsule').innerText.trim()"), '');
    assert.equal(
      await js("document.querySelector('#stop').disabled && document.querySelector('#stop').hidden"),
      true,
    );
    assert.equal(regions.length, 1);
    await shot('processing');
    await status('refining');
    assert.equal(await scene(), 'refine');
    assert.equal(await js("document.querySelector('#progress').innerText"), 'Formatting');
    await shot('refining');
    await js("testCapsule.status({phase:'refining',finalizing:true})");
    await shot('finalizing');
    assert.equal(
      await js("document.querySelector('#cancel').hidden && document.querySelector('#stop').hidden"),
      true,
    );
    assert.equal(regions.length, 0);
    await js(
      "testCapsule.configure({interfaceLanguage:'zh',fnKey:true});testCapsule.status({phase:'starting',mode:'ask'})",
    );
    assert.equal(await js("document.querySelector('#prompt').innerText"), '提问');
    assert.equal(await js("document.querySelector('#activity img, #activity svg')"), null);
    await js("testCapsule.status({phase:'recording',mode:'ask',hasSelection:true})");
    await shot('ask');
    await delay(640);
    assert.equal(await js("document.querySelector('#selection').hidden"), false);
    await shot('selected');
    await status('stopping', 'ask');
    await status('refining', 'ask');
    await waitForScene('refine');
    assert.equal(await js("document.querySelector('#progress').innerText"), '思考中');
    await shot('thinking');
    w.webContents.debugger.attach('1.3');
    await w.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    });
    await status('recording');
    assert.equal(await js("getComputedStyle(document.querySelector('#capsule')).animationName"), 'none');
    await status('transcribing');
    assert.equal(await scene(), 'transcribe');
    const still = await waveform();
    await shot('still');
    await delay(125);
    assert.equal(await waveform(), still);
    await w.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] });
    w.webContents.debugger.detach();
    await js(
      `testCapsule.configure({interfaceLanguage:'zh',targetLanguage:'English (UK)',translationOutput:'single'})`,
    );
    await status('recording', 'translate');
    await js(
      `for(const amplitude of [.025,.06,.12,.15,.1,.08,.07,.03,.01,.002,.001])testCapsule.samples(new Float32Array(2048).fill(amplitude))`,
    );
    await shot('translation');
    await click('language');
    assert.equal(calls.at(-1).name, 'recorderLanguages');
    await js(
      `testCapsule.configure({interfaceLanguage:'zh',targetLanguage:'English (UK)',secondaryTargetLanguage:'Chinese (Simplified)',translationOutput:'bilingual'})`,
    );
    assert.deepEqual(
      await js("['languageLabel','secondaryLabel'].map(id=>document.getElementById(id).textContent)"),
      ['English (UK)', '简体中文'],
    );
    await click('secondaryLanguage');
    assert.deepEqual(calls.at(-1), { name: 'recorderLanguages', args: [true] });
    assert.equal(
      await js(
        `document.getElementById('languageLabel').scrollWidth <= document.getElementById('languageLabel').clientWidth`,
      ),
      true,
    );
    // Narrow native-style controls may ellipsize long pairs; the complete choice must remain
    // available in the DOM text and hover title, without expanding the capsule.
    const labelAudit = await js(
      `(async()=>{const {languages}=await import('./languages.js');const missing=[];const truncated=[];for(const [a] of languages)for(const [b] of languages){if(a===b)continue;testCapsule.configure({interfaceLanguage:'zh',targetLanguage:a,secondaryTargetLanguage:b,translationOutput:'bilingual'});for(const name of ['language','secondaryLanguage']){const button=document.getElementById(name),label=button.firstElementChild;if(button.getBoundingClientRect().right>innerWidth||label.clientWidth<20)missing.push([a,b]);if(label.scrollWidth>label.clientWidth){truncated.push([a,b]);if(button.title!==label.textContent||getComputedStyle(label).textOverflow!=='ellipsis')missing.push([a,b]);}}}return {missing,truncated,pairsChecked:languages.length*(languages.length-1)}})()`,
    );
    assert.deepEqual(
      labelAudit.missing,
      [],
      'Full bilingual names must remain available when visually truncated',
    );
    await fs.writeFile(`${dir}/language-labels.json`, JSON.stringify({ ...labelAudit }, null, 2));
    await js(
      `testCapsule.configure({interfaceLanguage:'zh',targetLanguage:'English (UK)',secondaryTargetLanguage:'English (US)',translationOutput:'bilingual'})`,
    );
    await shot('bilingual-long-names');
    await js(
      `testCapsule.configure({interfaceLanguage:'zh',targetLanguage:'English (UK)',secondaryTargetLanguage:'Chinese (Simplified)',translationOutput:'bilingual'})`,
    );
    await shot('bilingual');
    await status('refining', 'translate');
    await waitForScene('refine');
    assert.equal(await js("document.querySelector('#progress').innerText"), '翻译中');
    assert.equal(
      await js(
        "document.getElementById('language').disabled && document.getElementById('translation').hidden",
      ),
      true,
    );
    await status('idle');
    rejectStart = true;
    await click('stop');
    assert.equal(await js('document.body.dataset.phase'), 'error');
    await click('stop');
    assert.equal(calls.at(-1).name, 'show');
    assert.match(await js(`document.getElementById('hint').textContent`), /麦克风/);
    assert.equal(await js("document.getElementById('stop').innerText.trim()"), '打开 Whisper');
    await shot('error');
    w.setSize(396, 256);
    await js(
      "testCapsule.configure({interfaceLanguage:'en'});testCapsule.status({phase:'error',mode:'translate',text:'The original transcript.',error:'Text processing timed out.'})",
    );
    assert.equal(await js("document.querySelector('#answer').hidden"), false);
    assert.equal(await js("document.querySelector('#hint').hidden"), true);
    assert.equal(await js("document.querySelector('#answerTitle').textContent"), 'Original transcript');
    assert.match(await js("document.querySelector('#answerError').textContent"), /timed out/);
    await click('copyAnswer');
    assert.equal(calls.at(-1).name, 'copy');
    assert.deepEqual(calls.at(-1).args, ['The original transcript.']);
    await shot('copy-after-failure');
    await js(
      "testCapsule.status({phase:'error',mode:'translate',text:'The final translation.',completedText:true,error:'Storage unavailable.'})",
    );
    assert.equal(await js("document.querySelector('#answerTitle').textContent"), 'Result');
    await click('copyAnswer');
    assert.deepEqual(calls.at(-1).args, ['The final translation.']);
    await click('dismissAnswer');
    assert.equal(calls.at(-1).name, 'dismiss');
    await js("testCapsule.configure({interfaceLanguage:'zh'})");
    await status('done');
    await js(`testCapsule.status({phase:'done',text:'Test result',pasted:false})`);
    assert.equal(await js("document.querySelector('#feedbackLabel').innerText.trim()"), '复制文字');
    await click('feedbackAction');
    assert.equal(calls.at(-1).name, 'copy');
    assert.deepEqual(calls.at(-1).args, ['Test result']);
    assert.equal(await js("document.querySelector('#feedbackLabel').textContent"), '已复制');
    await shot('done');
    for (const [lang, label] of [
      ['zh', '没听清 · 复制'],
      ['en', 'Unclear · Copy'],
    ]) {
      await js(
        `testCapsule.configure({interfaceLanguage:'${lang}'});testCapsule.status({phase:'done',text:'Candidate',pasted:false,uncertain:true})`,
      );
      assert.equal(
        await js(
          "[document.querySelector('#feedbackReason').textContent,document.querySelector('#feedbackLabel').textContent].join(' · ')",
        ),
        label,
      );
      assert.equal(await js("document.querySelector('#feedbackAction').title"), 'Candidate');
      assert.equal(await js("document.querySelector('#feedback').getBoundingClientRect().left >= 0"), true);
      await shot('unclear-' + lang);
      await click('feedbackAction');
      assert.deepEqual(calls.at(-1).args, ['Candidate']);
    }
    await js("testCapsule.configure({interfaceLanguage:'zh'})");
    await status('cancelled');
    assert.equal(await js("document.querySelector('#feedbackAction').title"), '');
    await js(`testCapsule.status({phase:'cancelled',canUndo:true})`);
    assert.equal(await js("document.querySelector('#feedbackLabel').innerText.trim()"), '恢复');
    assert.match(await js("document.querySelector('#undoCount').textContent"), /^[78]s$/);
    await shot('cancelled');
    await click('feedbackAction');
    assert.equal(calls.at(-1).name, 'undoCancel');
    await js(`testCapsule.status({phase:'cancelled',canUndo:false})`);
    assert.equal(await js("document.getElementById('feedback').hidden"), true);
    await status('recording');
    await js(
      "testCapsule.configure({interfaceLanguage:'zh',fnKey:true,showTips:false});document.getElementById('stop').dispatchEvent(new MouseEvent('mouseenter'))",
    );
    await new Promise((r) => setTimeout(r, 550));
    assert.equal(await js("document.getElementById('hint').hidden"), true);
    await js("document.getElementById('stop').dispatchEvent(new MouseEvent('mouseleave'))");
    await js(
      `testCapsule.configure({interfaceLanguage:'zh',fnKey:true,fnActive:true});document.getElementById('stop').dispatchEvent(new MouseEvent('mouseenter'))`,
    );
    await new Promise((r) => setTimeout(r, 280));
    assert.equal(await js("document.getElementById('hint').hidden"), true);
    await new Promise((r) => setTimeout(r, 290));
    assert.equal(await js(`document.getElementById('hint').textContent`), '完成录音 · Fn');
    await shot('finish-hint');
    await js(`document.getElementById('stop').dispatchEvent(new MouseEvent('mouseleave'))`);
    await wait();
    assert.equal(await js(`document.getElementById('hint').hidden`), true);
    await js(
      `testCapsule.configure({interfaceLanguage:'zh',fnKey:false,shortcut:'Control+Alt+Space'});document.getElementById('stop').dispatchEvent(new MouseEvent('mouseenter'))`,
    );
    await new Promise((r) => setTimeout(r, 280));
    assert.equal(await js("document.getElementById('hint').hidden"), true);
    await new Promise((r) => setTimeout(r, 290));
    assert.match(await js(`document.getElementById('hint').textContent`), /⌃ ⌥ 空格/);
    await js(`document.getElementById('stop').dispatchEvent(new MouseEvent('mouseleave'))`);

    for (const [width, height] of [
      [396, 256],
      [384, 169],
    ]) {
      await w.setSize(width, height);
      assert.equal(
        await js(
          'document.documentElement.scrollWidth<=innerWidth && document.documentElement.scrollHeight<=innerHeight',
        ),
        true,
      );
    }
    await status('recording');
    await js(
      "testCapsule.configure({interfaceLanguage:'en',fnKey:true,fnActive:true,translationOutput:'single',targetLanguage:'English (UK)'})",
    );
    await js('testCapsule.elapsed(479)');
    assert.equal(await js("document.getElementById('remaining').hidden"), true);
    await js('testCapsule.elapsed(480)');
    assert.equal(await js("document.getElementById('remaining').textContent"), 'Left 1:00');
    assert.equal(await js("document.getElementById('wave').hidden"), false);
    await js('testCapsule.elapsed(539)');
    assert.equal(await js("document.getElementById('remaining').textContent"), 'Left 0:01');
    await shot('limit');
    await status('recording', 'translate');
    await js('testCapsule.elapsed(10)');
    assert.equal(
      await js("document.getElementById('translation').firstElementChild.textContent"),
      'Translate to',
    );
    assert.equal(
      await js(
        "document.getElementById('languageLabel').scrollWidth<=document.getElementById('languageLabel').clientWidth",
      ),
      true,
      'English (UK) must be visible in full',
    );
    assert.deepEqual(
      await js(
        "['cancel','stop'].map(id=>{const r=document.getElementById(id).getBoundingClientRect();return [r.width,r.height]})",
      ),
      [
        [33, 33],
        [33, 33],
      ],
    );
    assert.equal(await js("document.querySelector('#translation').getBoundingClientRect().width<=272"), true);
    await shot('en-translation');
    const openCount = calls.filter((c) => c.name === 'recorderLanguages').length;
    await js("document.getElementById('language').dispatchEvent(new MouseEvent('mouseenter'))");
    await new Promise((resolve) => setTimeout(resolve, 310));
    assert.equal(calls.filter((c) => c.name === 'recorderLanguages').length, openCount + 1);
    await js(
      "document.getElementById('language').dispatchEvent(new MouseEvent('mouseenter'));document.getElementById('language').dispatchEvent(new MouseEvent('mouseleave'))",
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(calls.filter((c) => c.name === 'recorderLanguages').length, openCount + 1);
    for (const mode of ['dictate', 'translate', 'ask']) {
      for (const verified of [false, true]) {
        await js(
          `testCapsule.status({phase:'done',mode:'${mode}',pasted:true,verified:${verified},text:'Draft'})`,
        );
        assert.equal(
          await js(
            "['answer','feedback','capsule','hint','translation','shortcutGuide'].every(id=>document.getElementById(id).hidden)",
          ),
          true,
        );
        assert.equal(await js("document.getElementById('status').textContent"), '');
      }
    }
    w.setSize(396, 256);
    await js("testCapsule.status({phase:'done',mode:'ask',answer:true,text:'Two plus two is four.'})");
    assert.equal(await js("document.getElementById('answer').hidden"), false);
    assert.equal(await js("document.getElementById('answerTitle').textContent"), 'Answer');
    await shot('answer');
    await click('copyAnswer');
    assert.equal(calls.at(-1).name, 'copy');
    assert.deepEqual(calls.at(-1).args, ['Two plus two is four.']);
    await js("testCapsule.status({phase:'done',mode:'ask',answer:true,text:'A long answer. '.repeat(220)})");
    await wait();
    assert.ok(
      await js(
        "(()=>{const a=document.querySelector('#answerText');return a.clientHeight>0 && a.scrollHeight>a.clientHeight && a.closest('section').getBoundingClientRect().top>=0})()",
      ),
    );
    await click('dismissAnswer');
    assert.equal(calls.at(-1).name, 'dismiss');
    await js(
      "testCapsule.status({phase:'recording',mode:'dictate'});document.getElementById('stop').dispatchEvent(new MouseEvent('mouseenter'));testCapsule.status({phase:'done',pasted:true,text:'Draft'})",
    );
    await new Promise((r) => setTimeout(r, 550));
    assert.equal(
      await js("document.getElementById('hint').hidden && document.getElementById('feedback').hidden"),
      true,
    );
    console.log('Bilingual pairs checked', labelAudit.pairsChecked);
    await status('recording');
    w.webContents.debugger.attach('1.3');
    await w.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride', {
      width: 384,
      height: 169,
      deviceScaleFactor: 2,
      mobile: false,
    });
    await wait();
    const retina = await w.webContents.debugger.sendCommand('Page.captureScreenshot', {
      format: 'png',
      omitBackground: true,
    });
    const png = Buffer.from(retina.data, 'base64');
    assert.equal(png.readUInt32BE(16), 768);
    assert.equal(png.readUInt32BE(20), 338);
    await fs.writeFile(`${dir}/dictation-retina-2x.png`, png);
    await w.webContents.debugger.sendCommand('Emulation.clearDeviceMetricsOverride');
    // Place the same transparent layer against both kinds of desktop in this test window only.
    const preview = await w.webContents.insertCSS(`
      html { background:#f7f9fc !important }
      @media (prefers-color-scheme:dark) { html { background:#171d26 !important } }
    `);
    // Measure the rendered control centres against the actual waveform baseline.
    const rowGaps = (...ids) =>
      js(`(async () => {
      const {FLOOR, HEIGHT} = await import('./tide/draw.mjs');
      await Promise.all(document.getAnimations().map(animation => animation.finished));
      const canvas = document.querySelector('#wave').getBoundingClientRect();
      const baseline = canvas.top + canvas.height * FLOOR / HEIGHT;
      return ${JSON.stringify(ids)}.map(id => {
        const box = document.getElementById(id).getBoundingClientRect();
        return baseline - box.top - box.height / 2;
      });
    })()`);
    for (const scheme of ['dark', 'light']) {
      await w.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-color-scheme', value: scheme }],
      });
      const locale = scheme === 'dark' ? 'en' : 'zh';
      await js(
        `testCapsule.configure({interfaceLanguage:'${locale}',fnKey:true,targetLanguage:'English (UK)',translationOutput:'bilingual',secondaryTargetLanguage:'Chinese (Simplified)'})`,
      );
      await js("testCapsule.status({phase:'cancelled',canUndo:true})");
      const [gap] = await rowGaps('dismissFeedback');
      assert.equal(gap, 38.5);
      await shot(scheme + '-cancelled');
      await status('idle');
      await status('recording');
      await js('testCapsule.samples(new Float32Array(2048).fill(.08))');
      await shot(scheme + '-start');
      await delay(135);
      await shot(scheme + '-wave');
      await js('testCapsule.elapsed(9)');
      assert.deepEqual(await rowGaps('cancel', 'activity', 'stop'), [gap, gap, gap]);
      await shot(scheme + '-elapsed');
      await status('recording', 'ask');
      assert.deepEqual(await rowGaps('cancel', 'activity', 'stop'), [gap, gap, gap]);
      await shot(scheme + '-ask');
      await status('recording', 'translate');
      assert.deepEqual(await rowGaps('cancel', 'translation', 'stop'), [gap, gap, gap]);
      await shot(scheme + '-dual');
      await status('stopping', 'translate');
      await status('transcribing', 'translate');
      await waitForScene('gather');
      await shot(scheme + '-line');
      await waitForScene('transcribe');
      await delay(170);
      await shot(scheme + '-dots');
      await status('refining', 'translate');
      await shot(scheme + '-translation');
    }
    await w.webContents.removeInsertedCSS(preview);
    await w.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] });
    w.webContents.debugger.detach();
    await js(
      `window.trackStops=0;Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:()=>new Promise(r=>window.resolveStream=r)});undefined`,
    );
    w.webContents.send('app:event', {
      type: 'start',
      id: 'cancel-during-permission',
      mode: 'dictate',
      settings: { micId: 'default' },
    });
    await wait();
    w.webContents.send('app:event', { type: 'cancel', id: 'cancel-during-permission' });
    await wait();
    await js(`resolveStream({getTracks:()=>[{stop(){window.trackStops++}}]});undefined`);
    await wait();
    assert.equal(
      await js('window.trackStops'),
      1,
      'Late microphone stream must be stopped after cancellation',
    );
    assert.equal(
      calls.some((c) => c.name === 'audio'),
      false,
    );
    // Use the production microphone graph with a silent stream followed by a
    // tone. This source never connects to speakers or a physical microphone.
    const id = 'controlled-audio';
    let started = false,
      bytes = 0;
    ipcMain.on('capsule-started', (_event, key) => {
      if (key === id) started = true;
    });
    ipcMain.on('capsule-frame', (_event, key, n) => {
      if (key === id) bytes += n;
    });
    await js(`(async()=>{
      const context=window.toneContext=new AudioContext({sampleRate:24000});
      const tone=context.createOscillator(), gain=window.gain=context.createGain();
      const dest=window.synthetic=context.createMediaStreamDestination();
      gain.gain.value=0;
      tone.connect(gain).connect(dest);
      tone.start();
      await context.resume();
      Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>dest.stream});
      window.waveHeight=()=>{
        const canvas=document.querySelector('#wave'),ctx=canvas.getContext('2d');
        const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
        for(let i=3;i<pixels.length;i+=4)if(pixels[i]>45)return 90-Math.floor(i/(canvas.width*4))*105/canvas.height;
        return 0;
      };
    })()`);
    w.webContents.send('app:event', {
      type: 'start',
      id,
      mode: 'dictate',
      settings: { micId: 'default', liveAudio: true, fnKey: true, interfaceLanguage: 'en' },
    });
    for (let i = 0; i < 100 && !started; i++) await delay(35);
    assert.ok(started, 'worklet initialized');
    w.webContents.send('app:event', { type: 'status', status: { phase: 'recording', mode: 'dictate' } });
    await delay(1620);
    const quiet = await js('waveHeight()'),
      beforeClock = await js("document.querySelector('#stop').getBoundingClientRect().x");
    await shot('microphone-quiet');
    await js('gain.gain.value=.14');
    await delay(620);
    const loud = await js('waveHeight()');
    assert.ok(quiet <= 3 && loud > quiet + 3, 'A measured tone raises the wave after the opening settles');
    assert.equal(await js("document.querySelector('#stop').getBoundingClientRect().x"), beforeClock);
    assert.equal(await js("document.querySelector('#elapsed').hidden"), false);
    await shot('microphone-tone');
    w.webContents.send('app:event', { type: 'status', status: { phase: 'stopping', mode: 'dictate' } });
    w.webContents.send('app:event', { type: 'stop', id });
    for (let i = 0; i < 100 && !calls.some((c) => c.name === 'audio'); i++) await delay(35);
    const audio = calls.filter((c) => c.name === 'audio');
    assert.equal(audio.length, 1);
    assert.equal(audio[0].args[0], id);
    const wav = Buffer.from(audio[0].args[1]);
    assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
    assert.equal(wav.readUInt32LE(24), 16000);
    assert.equal(wav.length, 44 + Math.floor(((bytes / 2) * 16000) / 24000) * 2);
    assert.ok(bytes > 24000);
    assert.equal(await js('synthetic.stream.getTracks()[0].readyState'), 'ended');
    await js("toneContext.close();testCapsule.status({phase:'done',pasted:true,text:'test'})");
    await delay(150);
    assert.equal(await scene(), 'hidden');
    assert.equal(regions.length, 0);
    console.log('Measured quiet / voice heights in points', quiet, loud, 'and preserved PCM bytes', bytes);
    assert.deepEqual(errors, []);
    console.log('Capsule captures', dir);
    console.log(
      'PASS: capsule dimensions, live sample waveform, start/finish/cancel, processing lock, translation menu, bilingual labels and error recovery.',
    );
    w.destroy();
    app.exit(0);
  } catch (e) {
    console.error(e);
    app.exit(1);
  }
});
