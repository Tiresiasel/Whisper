import {
  $,
  api,
  t,
  current,
  prefs,
  icon,
  formatKeys,
  modeKeys,
  run,
  dismissOnBackdrop,
  closeMenu,
  toast,
  active,
  opts,
} from './ui.js';
import {
  providerControl,
  openProvider,
  refreshProvider,
  connectHandlers,
  permissionControl,
  link,
} from './connections.js';

export function createOnboarding(ctx) {
  const box = $('setupDialog');
  let step = 0,
    working = false,
    refreshTimer,
    signature = '';
  const ready = () => current().hasKey && current().microphone === 'granted';
  function open() {
    if ($('modal').open) return;
    closeMenu();
    if ($('settings').open) $('settings').close();
    step = 0;
    signature = '';
    if (!box.open) box.showModal();
    render();
    if (prefs().textProvider === 'chatgpt') void run(() => api.loadChatSession(),
      () => toast(t('Sign in to ChatGPT again.', '请重新登录 ChatGPT。')));
  }
  async function finish(later = false) {
    if (working) return;
    working = true;
    try {
      if (current().onboarding !== 'complete') await api.onboarding(later ? 'deferred' : 'complete');
      box.close();
      await ctx.refresh();
      if (!later) toast(t('Whisper is ready', 'Whisper 已就绪'));
    } finally {
      working = false;
    }
  }
  function phase(status) {
    if (!box.open || !$('setupTry')) return;
    const recording = ['starting', 'recording'].includes(status.phase);
    const waiting = active(status.phase) && !recording;
    $('setupTry').disabled = waiting || !ready();
    $('setupTry').textContent = recording
      ? t('Finish dictation', '结束听写')
      : waiting
        ? t('Transcribing…', '正在转录')
        : t('Try dictation', '试试听写');
    $('setupDone').disabled = !ready() || active(status.phase);
    $('setupResult').textContent = status.error || status.text || '';
    $('setupResult').hidden = !$('setupResult').textContent;
  }
  function render() {
    if (!box.open || !current()) return;
    refreshProvider();
    const d = current(),
      s = prefs();
    const next = JSON.stringify([
      step,
      s.interfaceLanguage,
      d.hasKey,
      d.providerKeys,
      s.textProvider,
      d.session.status,
      d.session.sharing,
      d.microphone,
      d.accessibility,
      d.fnActive,
      s.autoPaste,
      s.fnKey,
      s.shortcut,
      s.streamModel,
      s.liveAudio,
    ]);
    if (signature === next) {
      phase(d.status);
      return;
    }
    signature = next;
    closeMenu();
    clearInterval(refreshTimer);
    const row = (svg, title, detail, control) =>
      `<div class="setup-row">${icon(svg)}<div><strong>${title}</strong>${detail ? `<p>${detail}</p>` : ''}</div>${control}</div>`;
    const pages = [
      [
        t('Welcome to Whisper', '欢迎使用 Whisper'),
        `${row('key-round', t('Provider', '服务提供方'), d.hasKey
          ? t('OpenAI API key added for speech.', '已添加语音转录所需的 OpenAI API Key。')
          : t('Speech and audio retries require an OpenAI API key.', '语音转录和录音重试需要 OpenAI API Key。'), providerControl())}
        <div class="setup-links">${link('keys', t('Get API key', '获取密钥'))}${link('grants', t('API credits', 'API 额度'))}${link('credits', t('Link your plan', '关联订阅'))}</div>
        <label class="setup-stream"><input type="checkbox" id="setupStream" ${s.liveAudio ? 'checked' : ''}>${t('Stream while recording', '边录边传')}<small class="muted">${s.streamModel === 'gpt-transcribe' ? '$0.0045' : '$0.017'}/min</small></label>`,
      ],
      [
        t('Set up your Mac', '配置你的 Mac'),
        `${row('mic', t('Microphone', '麦克风'), t('Record your voice', '录制语音'), permissionControl('microphone'))}
        ${row('mouse-pointer-2', t('Accessibility', '辅助功能'), t('Insert text at your cursor', '将文字插入光标位置'), permissionControl('accessibility'))}
        ${d.accessibility ? `<label class="setup-stream"><input type="checkbox" id="setupFn" ${s.fnKey ? 'checked' : ''}>${t('Use Fn shortcuts', '使用 Fn 快捷键')}<small class="muted">${t('Tap Fn, Fn + Left Shift or Fn + Space. Press Fn to finish.', '轻按 Fn、Fn + 左 Shift 或 Fn + 空格开始，按 Fn 结束。')}</small></label>` : ''}
        ${!d.accessibility ? `<p class="muted">${t('Without Accessibility, click Copy, then press ⌘V.', '未授权辅助功能时，先点复制，再用 ⌘V 粘贴。')}</p>` : ''}`,
      ],
      [
        t('Speak, don’t type', '说出来，就能输入'),
        `${
          s.fnKey && !d.fnActive
            ? `<p class="hint">${t('Fn is unavailable. Use the button below or check Accessibility.', 'Fn 不可用，请点击下方按钮或检查辅助功能权限。')}</p>`
            : `<p class="setup-key">${formatKeys(modeKeys(s, 'dictate'))}</p><p class="hint">${t('Press once to start, then again to finish.', '按一次开始，再按一次结束。')}</p>`
        }
        <button type="button" class="secondary" id="setupTry"></button><p id="setupResult" class="selectable" dir="auto" hidden></p>`,
      ],
    ];
    box.innerHTML = `<div class="setup-top"><img src="../resources/branding/WhisperDesk.png" alt="Whisper"><label class="select"><select aria-label="Interface language" id="setupLocale">${opts(
      [
        ['en', 'English (US)'],
        ['zh', '简体中文'],
      ],
      s.interfaceLanguage,
    )}</select>${icon('chevron-down')}</label></div>
      <h2 id="setupTitle">${pages[step][0]}</h2>
      <div class="setup-body step-${step}">${pages[step][1]}</div>
      <footer><button class="push" id="setupLater">${t('Set up later', '稍后配置')}</button>
        <div class="stepper" aria-label="${step + 1} / 3">${[0, 1, 2].map((i) => `<i class="${i === step ? 'current' : ''}"></i>`).join('')}</div>
        ${step > 0 ? `<button id="setupBack">${t('Back', '上一步')}</button>` : ''}
        ${step === 2 ? `<button id="setupDone" class="primary">${t('Done', '完成')}</button>` : `<button id="setupNext" class="primary" ${(!step && !d.hasKey) || (step === 1 && !ready()) ? 'disabled' : ''}>${t('Continue', '继续')}</button>`}
      </footer>`;
    connectHandlers(ctx, box);
    if (step === 0) box.querySelector('#providerButton').onclick = () => openProvider(ctx);
    $('setupLocale').onchange = (e) => run(() => ctx.save({ interfaceLanguage: e.target.value }));
    for (const [id, key] of [
      ['setupStream', 'liveAudio'],
      ['setupFn', 'fnKey'],
    ]) {
      const input = $(id);
      if (!input) continue;
      input.onchange = () => {
        input.disabled = true;
        if ($('setupNext')) $('setupNext').disabled = true;
        return run(
          () => ctx.save({ [key]: input.checked }),
          (error) => {
            signature = '';
            render();
            toast(error);
          },
        ).finally(() => {
          if (input.isConnected) {
            signature = '';
            render();
          }
        });
      };
    }
    $('setupLater').onclick = () => run(() => finish(true));
    if ($('setupBack'))
      $('setupBack').onclick = () => {
        step--;
        render();
      };
    if ($('setupNext'))
      $('setupNext').onclick = () => {
        step++;
        render();
      };
    if ($('setupDone')) $('setupDone').onclick = () => run(() => finish(false));
    if ($('setupTry')) $('setupTry').onclick = () => run(() => ctx.record('dictate'));
    if (step === 1 && (!d.accessibility || d.microphone !== 'granted'))
      refreshTimer = setInterval(() => run(ctx.refresh), 2000);
    phase(d.status);
  }
  box.addEventListener('close', () => {
    if (!box.open) {
      clearInterval(refreshTimer);
      box.replaceChildren();
    }
  });
  dismissOnBackdrop(box, () => run(() => finish(true)));
  return { open, render, phase };
}
