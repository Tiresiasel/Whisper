import { capsuleSurface, canChooseLanguage } from '../src/capsule-state.mjs';
import { languageLabel } from './languages.js';
import { shortcutLabel } from '../src/settings.mjs';
import { createAnimation } from './tide/animation.mjs';
import { trackRegions } from './tide/regions.mjs';

export const recordingLimitSeconds = 9 * 60;
export function createCapsule(api) {
  const $ = (id) => document.getElementById(id);
  let phase = 'idle',
    settings = {},
    state = { phase },
    error = '',
    seconds = 0,
    hovered = null,
    menuOpen = false,
    menuTimer,
    hintTimer;
  const t = (en, zh) => (settings.interfaceLanguage === 'zh' ? zh : en);
  const scheduleLayout = trackRegions(api);
  const animation = createAnimation($('wave'), (scene, count) => {
    document.body.dataset.motion = scene;
    $('undoCount').textContent = count + 's';
    renderControls();
  });
  function shortcut() {
    if (settings.fnKey) return settings.fnActive === false ? '' : 'Fn';
    return shortcutLabel(settings.shortcut || '').replace('空格', t('Space', '空格'));
  }
  function elapsed(value) {
    if (phase !== 'recording' || seconds === value) return;
    seconds = value;
    renderTime();
  }
  function renderTime() {
    const format = (n) => Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0');
    const remaining = Math.max(0, recordingLimitSeconds - seconds);
    const limit = phase === 'recording' && remaining <= 60;
    const dictating = state.mode !== 'ask' && state.mode !== 'translate';
    const clock = phase === 'recording' && dictating && seconds >= 2;
    $('elapsed').textContent = format(seconds);
    $('elapsed').hidden = !clock || limit;
    $('remaining').hidden = !limit;
    $('remaining').textContent = t('Left ', '剩余 ') + format(remaining);
    $('prompt').hidden = clock;
    if (phase === 'recording')
      $('stop').setAttribute(
        'aria-label',
        t('Finish recording', '完成录音') +
          ' · ' +
          (limit ? t('Remaining ', '剩余 ') + format(remaining) : format(seconds)),
      );
  }
  function hintView() {
    const surface = capsuleSurface(state);
    let text = surface === 'error' ? error : '';
    if (!text && hovered && settings.showTips !== false && ['wave', 'progress'].includes(surface)) {
      if (hovered === 'cancel' && !$('cancel').disabled && !$('cancel').hidden)
        text = phase === 'idle' ? t('Hide', '隐藏') : t('Cancel · Esc', '取消 · Esc');
      if (hovered === 'stop' && !$('stop').disabled) {
        const name = phase === 'idle' ? t('Start dictation', '开始听写') : t('Finish recording', '完成录音');
        text = name + (shortcut() ? ' · ' + shortcut() : '');
      }
      if (hovered === 'activity' && phase === 'idle')
        text = t('Double-click to open Whisper', '双击打开 Whisper');
    }
    $('hint').textContent = text;
    $('hint').hidden = !text;
    scheduleLayout();
  }
  function configure(next) {
    settings = next;
    $('guideTitle').textContent = t('Tap once to start', '轻按一次开始');
    const keys = [
      ['dictate', t('Dictate', '听写'), 'Fn'],
      ['ask', t('Ask', '提问'), t('Fn + Space', 'Fn + 空格')],
      ['translate', t('Translate', '翻译'), t('Fn + Left Shift', 'Fn + 左 Shift')],
    ];
    $('guideRows').replaceChildren(
      ...keys
        .filter(([mode]) => !settings.removedShortcuts?.includes(mode))
        .map(([mode, name, key]) => {
          const row = document.createElement('button'),
            kbd = document.createElement('kbd');
          kbd.textContent = key;
          row.append(name, kbd);
          row.onclick = () => act(() => api.record(mode));
          return row;
        }),
    );
    const label = (value) => languageLabel(value, t('en', 'zh'));
    document.documentElement.lang = t('en-US', 'zh-CN');
    $('translation').firstElementChild.textContent = t(
      settings.translationOutput === 'bilingual' ? 'To' : 'Translate to',
      '译为',
    );
    $('join').textContent = t('and', '和');
    const bilingual = settings.translationOutput === 'bilingual';
    document.body.dataset.bilingual = String(bilingual);
    $('join').hidden = $('secondaryLanguage').hidden = !bilingual;
    for (const [button, span, value, title] of [
      [
        'language',
        'languageLabel',
        settings.targetLanguage || 'English',
        t('Choose a language', '选择翻译语言'),
      ],
      [
        'secondaryLanguage',
        'secondaryLabel',
        settings.secondaryTargetLanguage,
        t('Second language', '第二种语言'),
      ],
    ]) {
      const name = label(value) || '';
      if ($(span).textContent !== name) $(span).textContent = name;
      $(button).title = name;
      $(button).setAttribute('aria-label', title + ' · ' + name);
    }
    $('selection').textContent = t('Text selected', '已选中文字');
    $('dismissAnswer').setAttribute('aria-label', t('Close answer', '关闭回答'));
    $('dismissFeedback').setAttribute('aria-label', t('Dismiss', '关闭提示'));
    $('copyAnswer').textContent = t('Copy', '复制');
    renderControls();
    hintView();
  }

  function renderControls() {
    const scene = document.body.dataset.motion;
    if (!scene) return;
    const surface = capsuleSurface(state);
    const idle = scene === 'idle',
      live = scene === 'live',
      releasing = scene === 'stop',
      failed = surface === 'error';
    const translate = (live || releasing) && state.mode === 'translate';
    const choose = canChooseLanguage(state);
    const ask = (live || releasing) && state.mode === 'ask';
    const waiting = ['gather', 'transcribe', 'refine', 'commit'].includes(scene);
    $('translation').hidden = !translate;
    $('language').disabled = $('secondaryLanguage').disabled = !choose;
    if (!choose) clearTimeout(menuTimer);
    $('activity').hidden = translate || (!idle && !live && !releasing);
    $('activity').setAttribute('role', idle ? 'button' : 'img');
    $('activity').tabIndex = idle ? 0 : -1;
    const prompt =
      idle && shortcut() ? t('Tap ', '轻按 ') + shortcut() : ask ? t('Ask', '提问') : t('Dictate', '听写');
    if ($('prompt').textContent !== prompt) $('prompt').textContent = prompt;
    $('selection').hidden = !ask || !state.hasSelection;
    $('activity').setAttribute('aria-label', idle ? t('Open Whisper', '打开 Whisper') : prompt);
    const stage =
      state.mode === 'translate'
        ? t('Translating', '翻译中')
        : state.mode === 'ask'
          ? t('Thinking', '思考中')
          : t('Formatting', '整理中');
    $('progress').hidden = !waiting;
    $('progress').textContent = scene === 'refine' ? stage : '';
    $('cancel').disabled = !!state.finalizing && !failed;
    $('cancel').hidden = $('cancel').disabled || scene === 'gather';
    $('cancel').setAttribute(
      'aria-label',
      idle || failed ? t('Hide', '隐藏') : t('Cancel recording', '取消录音'),
    );
    $('stop').disabled = !['idle', 'recording', 'error'].includes(phase);
    $('stop').hidden = !(live || releasing || idle || failed);
    $('finish').hidden = failed;
    $('openLabel').hidden = !failed;
    $('openLabel').textContent = failed ? t('Open Whisper', '打开 Whisper') : '';
    const icon = idle ? 'microphone' : 'check';
    const src = '../resources/icons/' + icon + '.svg';
    if ($('finishIcon').getAttribute('src') !== src) $('finishIcon').src = src;
    $('stop').setAttribute(
      'aria-label',
      idle
        ? t('Start recording', '开始录音')
        : failed
          ? t('Open Whisper', '打开 Whisper')
          : t('Finish recording', '完成录音'),
    );
    if (!releasing) renderTime();
    scheduleLayout();
  }

  function status(next) {
    const changed =
      phase !== next.phase || state.mode !== next.mode || !!state.finalizing !== !!next.finalizing;
    if (next.phase === 'starting' || (next.phase === 'recording' && phase !== 'recording')) seconds = 0;
    state = next;
    phase = next.phase;
    error = next.error || '';
    if (changed) {
      hovered = null;
      clearTimeout(hintTimer);
      clearTimeout(menuTimer);
    }
    document.body.dataset.mode = next.mode || 'dictate';
    document.body.dataset.phase = phase;
    const recovered = phase === 'error' && !!next.text;
    const surface = capsuleSurface(next);
    const answer = surface === 'answer';
    const feedback = surface === 'copy' || surface === 'undo';
    document.body.dataset.surface = surface;
    $('answerTitle').textContent = recovered
      ? next.completedText
        ? t('Result', '处理结果')
        : t('Original transcript', '转录原文')
      : t('Answer', '回答');
    $('answerError').hidden = !recovered;
    $('answerError').textContent = recovered ? error : '';
    $('shortcutGuide').hidden = surface !== 'guide';
    $('capsule').hidden = !['progress', 'wave', 'error'].includes(surface);
    $('feedback').hidden = !feedback;
    $('answer').hidden = !answer;
    const text = answer ? next.text || '' : '';
    if ($('answerText').textContent !== text) {
      $('answerText').textContent = text;
      $('answerText').scrollTop = 0;
      $('copyAnswer').textContent = t('Copy', '复制');
      $('copyAnswer').disabled = !text;
    }
    const working = t('Processing', '处理中');
    const labels = {
      idle: t('Ready', '准备就绪'),
      shortcutGuide: $('guideTitle').textContent,
      starting: t('Starting', '启动中'),
      recording:
        (state.mode === 'ask'
          ? t('Ask', '提问')
          : state.mode === 'translate'
            ? t('Translate', '翻译')
            : t('Dictate', '听写')) +
        ' · ' +
        t('Listening', '正在聆听'),
      stopping: working,
      transcribing: working,
      refining: working,
      done: answer ? $('answerTitle').textContent : '',
      cancelled: t('Cancelled', '已取消'),
    };
    const label = surface === 'hidden' ? '' : labels[phase] || '';
    if ($('status').textContent !== label) $('status').textContent = label;
    const undo = surface === 'undo',
      unclear = surface === 'copy' && next.uncertain;
    $('feedbackAction').disabled = false;
    $('feedbackAction').hidden = !feedback;
    $('feedbackReason').textContent = undo
      ? t('Cancelled', '已取消')
      : unclear
        ? t('Unclear', '没听清')
        : t('Not inserted', '未写入');
    $('feedbackReason').hidden = !feedback;
    $('feedbackLabel').textContent = undo
      ? t('Undo', '恢复')
      : unclear
        ? t('Copy', '复制')
        : t('Copy text', '复制文字');
    $('feedbackAction').title = unclear ? next.text : '';
    $('undoCount').hidden = !undo;
    animation.status(next);
    hintView();
  }
  async function act(fn) {
    try {
      await fn();
    } catch (e) {
      status({
        phase: 'error',
        mode: document.body.dataset.mode,
        text: ['done', 'error'].includes(phase) ? state.text : '',
        completedText: phase === 'done' || state.completedText,
        error: e.message.replace(/^Error invoking remote method '[^']+': Error: /, ''),
      });
    }
  }
  $('stop').onclick = () =>
    act(() => (phase === 'idle' ? api.record('dictate') : phase === 'error' ? api.show('home') : api.stop()));
  $('cancel').onclick = () => act(() => api.cancel());
  function openLanguages(button) {
    clearTimeout(menuTimer);
    if (menuOpen || button.disabled || button.hidden || $('translation').hidden) return;
    menuOpen = true;
    button.setAttribute('aria-expanded', 'true');
    act(() => api.recorderLanguages(button.id === 'secondaryLanguage')).finally(() => {
      menuOpen = false;
      button.setAttribute('aria-expanded', 'false');
    });
  }
  for (const button of [$('language'), $('secondaryLanguage')]) {
    button.onclick = () => openLanguages(button);
    button.onmouseenter = () => {
      clearTimeout(menuTimer);
      if (!menuOpen) menuTimer = setTimeout(() => openLanguages(button), 220);
    };
    button.onmouseleave = () => clearTimeout(menuTimer);
  }
  $('activity').ondblclick = () => {
    if (phase === 'idle') act(() => api.show());
  };
  $('activity').onkeydown = (e) => {
    if (phase === 'idle' && ['Enter', ' '].includes(e.key)) {
      e.preventDefault();
      act(() => api.show());
    }
  };
  $('dismissAnswer').onclick = $('dismissFeedback').onclick = () => act(() => api.dismiss());
  $('copyAnswer').onclick = async () => {
    const answer = state;
    $('copyAnswer').disabled = true;
    try {
      await api.copy(answer.text);
      if (state === answer) $('copyAnswer').textContent = t('Copied', '已复制');
    } catch {
      if (state === answer) $('copyAnswer').textContent = t('Try again', '重试复制');
    } finally {
      if (state === answer) $('copyAnswer').disabled = false;
    }
  };
  $('feedbackAction').onclick = async () => {
    const current = state;
    $('feedbackAction').disabled = true;
    try {
      if (phase === 'cancelled') await api.undoCancel();
      else {
        await api.copy(current.text);
        if (state !== current) return;
        document.body.dataset.surface = 'copied';
        $('feedbackReason').hidden = true;
        $('feedbackLabel').textContent = t('Copied', '已复制');
      }
    } catch {
      if (state === current) $('feedbackLabel').textContent = t('Try again', '重试');
    } finally {
      if (state === current) $('feedbackAction').disabled = false;
    }
  };
  for (const id of ['cancel', 'stop', 'activity']) {
    const showHint = (event) => {
      clearTimeout(hintTimer);
      if (event.type === 'focus' && !$(id).matches(':focus-visible')) return;
      if ($(id).disabled || $(id).hidden || (id === 'activity' && phase !== 'idle')) return;
      hintTimer = setTimeout(() => {
        hovered = id;
        hintView();
      }, 480);
    };
    const hideHint = () => {
      clearTimeout(hintTimer);
      if (hovered === id) {
        hovered = null;
        hintView();
      }
    };
    $(id).onmouseenter = showHint;
    $(id).onmouseleave = hideHint;
    $(id).onfocus = showHint;
    $(id).onblur = hideHint;
  }
  window.addEventListener('blur', () => {
    clearTimeout(hintTimer);
    clearTimeout(menuTimer);
    hovered = null;
    hintView();
  });
  return {
    status,
    configure,
    elapsed,
    reset: animation.reset,
    samples: animation.samples,
    connect: animation.connect,
  };
}
