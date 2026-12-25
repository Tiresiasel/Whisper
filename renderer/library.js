import {
  $,
  api,
  model,
  esc,
  icon,
  tool,
  t,
  prefs,
  locale,
  active,
  current,
  copy,
  run,
  dialog,
  actions,
  confirmChange,
  menu,
  modeName,
  modeKeys,
  toast,
} from './ui.js';
import { dayKey, offsetDay, wordCount } from '../src/insights.mjs';
import { createDictionary } from './dictionary.js';
import { textProviders } from '../src/text-providers.mjs';

const isMatch = (value, query) =>
  String(value || '')
    .toLocaleLowerCase()
    .includes(query.toLocaleLowerCase().trim());
const sectionDate = (day) => {
  const now = new Date();
  if (day === dayKey(now)) return t('Today', '今天');
  if (day === dayKey(offsetDay(now, -1))) return t('Yesterday', '昨天');
  if (!/^\d{4}-\d\d-\d\d$/.test(day)) return t('Earlier', '更早');
  return new Date(day + 'T12:00:00').toLocaleDateString(locale(), {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
};
const time = (stamp) =>
  Number.isFinite(Date.parse(stamp))
    ? new Date(stamp).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' })
    : '';
export const retention = () => [
  [0, t('Forever', '永久')],
  [365, t('1 year', '1 年')],
  [30, t('1 month', '1 个月')],
  [7, t('1 week', '1 周')],
  [1, t('24 hours', '24 小时')],
  [-1, t('Never', '从不')],
];
export function retentionChange(ctx, value) {
  const ids = current()
    .history.filter(
      (h) => value === -1 || (value > 0 && Date.parse(h.createdAt) < Date.now() - value * 86400000),
    )
    .map((h) => h.id);
  const apply = async () => {
    await ctx.save({ retentionDays: value });
  };
  for (const picker of [$('retentionDays'), $('prefRetentionDays')]) {
    if (picker) picker.value = prefs().retentionDays;
  }
  if (!ids.length && value !== -1) return run(apply);
  confirmChange(
    t('Change how long history is kept?', '修改历史保留时间？'),
    t(
      `This permanently deletes ${ids.length} transcripts and their recordings.${value === -1 ? ' New dictations will not be saved.' : ''}`,
      `将永久删除 ${ids.length} 条历史及录音。${value === -1 ? '不再保存新记录。' : ''}`,
    ),
    t('Continue', '继续'),
    apply,
  );
}
// Audio is loaded only by Play. Sample at most 84 × 256 mono frames from
// Whisper's own PCM format. Other formats retain the ordinary seek slider.
function playbackPeaks(bytes) {
  if (!ArrayBuffer.isView(bytes) || bytes.byteLength < 46) return;
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (data.getUint32(0) !== 0x52494646 || data.getUint32(8) !== 0x57415645 ||
      data.getUint16(20, true) !== 1 || data.getUint16(22, true) !== 1 ||
      data.getUint16(34, true) !== 16 || data.getUint32(40, true) !== data.byteLength - 44) return;
  const samples = Math.floor((data.byteLength - 44) / 2);
  const bars = Math.min(samples, 84);
  return Array.from({length: bars}, (_, i) => {
    const start = Math.floor(i * samples / bars);
    const end = Math.floor((i + 1) * samples / bars);
    const step = Math.ceil((end - start) / 256);
    let peak = 0;
    for (let j = start; j < end; j += step)
      peak = Math.max(peak, Math.abs(data.getInt16(44 + j * 2, true)));
    return 3 + Math.round(27 * Math.sqrt(peak / 32768));
  });
}

export function createLibrary(ctx) {
  const hist = { filter: 'all', query: '', selected: '', tab: 'final', latest: '' };
  let playing,
    playId,
    playToken = 0,
    position = 0,
    wave,
    retrying = false;
  const drafts = new Map();
  const clock = (n) => {
    const seconds = Math.max(0, Math.floor(n || 0));
    return [Math.floor(seconds / 60), seconds % 60].map((v) => String(v).padStart(2, '0')).join(':');
  };
  const chosen = () => current().history.find((h) => h.id === hist.selected);
  const dictionary = createDictionary(ctx, { chosen, related });
  let origin;
  const isPlaying = () => !!playId && (!playing || !playing.paused);
  function syncPlayer() {
    const seek = $('historySeek');
    if (!seek) return;
    const duration = Number.isFinite(playing?.duration) ? playing.duration : Number(seek.max);
    const value = Math.min(position, duration);
    seek.max = duration;
    seek.disabled = !duration;
    seek.value = value;
    const fraction = duration ? value / duration : 0;
    seek.style.setProperty('--played', fraction * 100 + '%');
    const graph = $('historyWave');
    const peaks = wave?.id === hist.selected && wave.peaks;
    graph.hidden = !peaks;
    if (peaks) {
      if (!graph.childElementCount) {
        for (const level of peaks) {
          const bar = document.createElement('i');
          bar.style.height = level + 'px';
          graph.append(bar);
        }
      }
      const elapsed = Math.floor(fraction * peaks.length);
      if (graph.dataset.index !== String(elapsed)) {
        graph.dataset.index = String(elapsed);
        for (let i = 0; i < peaks.length; i++) graph.children[i].classList.toggle('played', i < elapsed);
      }
    }
    seek.setAttribute('aria-valuetext', clock(value) + ' / ' + clock(duration));
    $('historyElapsed').textContent = clock(value);
    $('historyDuration').textContent = clock(duration);
    const playButton = $('historyPlay');
    const label = isPlaying() ? t('Pause audio', '暂停播放') : t('Play audio', '播放录音');
    playButton.dataset.tip = label;
    playButton.setAttribute('aria-label', label);
    playButton.firstElementChild.className = 'ico i-' + (isPlaying() ? 'pause' : 'play');
  }
  function pausePlayback() {
    if (playId && !playing) {
      ++playToken;
      playId = null;
    }
    if (playing && !playing.paused) playing.pause();
    syncPlayer();
  }
  function stopPlayback() {
    ++playToken; // Invalidate any pending IPC read before the selection changes.
    if (playing) {
      playing.onloadedmetadata = playing.ontimeupdate = playing.onended = playing.onerror = null;
      playing.pause();
      URL.revokeObjectURL(playing.src);
      playing = null;
    }
    playId = null;
    position = 0;
    syncPlayer();
  }
  async function play(item) {
    if (item.id !== hist.selected || !item.hasAudio) return;
    if (isPlaying()) {
      if (!playing) return stopPlayback();
      playing.pause();
      syncPlayer();
      return;
    }
    const ticket = ++playToken;
    playId = item.id;
    try {
      if (!playing) {
        syncPlayer();
        const data = await api.historyPlayback(item.id);
        if (ticket !== playToken) return;
        wave = { id: item.id, peaks: playbackPeaks(data) };
        const audio = (playing = new Audio(URL.createObjectURL(new Blob([data], { type: 'audio/wav' }))));
        audio.onloadedmetadata = () => {
          if (playing !== audio) return;
          if (position && position < audio.duration) audio.currentTime = position;
          syncPlayer();
        };
        audio.ontimeupdate = () => {
          if (playing !== audio) return;
          position = audio.currentTime;
          syncPlayer();
        };
        audio.onended = () => {
          if (playing === audio) stopPlayback();
        };
        audio.onerror = () => {
          if (playing !== audio) return;
          stopPlayback();
          toast(t('Could not play this recording.', '无法播放此录音。'));
        };
      }
      const pending = playing.play();
      syncPlayer();
      await pending;
    } catch (error) {
      if (ticket !== playToken || error.name === 'AbortError') return;
      stopPlayback();
      throw error;
    }
  }
  async function retry(item) {
    if (retrying || active(current().status.phase)) return;
    stopPlayback();
    retrying = true;
    const update = () => {
      document.querySelectorAll('[data-history="retry"]').forEach((b) => {
        b.disabled = retrying || active(current().status.phase);
      });
    };
    update();
    try {
      await api.historyRetry(item.id);
    } finally {
      retrying = false;
      update();
    }
  }

  const appIcons = new Map();
  function appGlyph(item) {
    const id = item.bundleId || '';
    const fallback = item.mode === 'ask' ? 'message-circle' : item.mode === 'translate' ? 'languages' : 'mic';
    return `<span class="history-glyph" aria-hidden="true">${icon(fallback)}${id ? `<img alt="" loading="lazy" data-history-icon="${esc(id)}" hidden>` : ''}</span>`;
  }
  async function showIcons(root) {
    if (!api.historyIcons) return;
    const nodes = [...root.querySelectorAll('[data-history-icon]')];
    const ids = [...new Set(nodes.map((img) => img.dataset.historyIcon))].filter((id) => !appIcons.has(id));
    // The selected entry is visible in both panes. Share its request, including while it is pending.
    for (let i = 0; i < ids.length; i += 16) {
      const batch = ids.slice(i, i + 16);
      const request = api.historyIcons(batch).catch(() => {
        for (const id of batch) appIcons.delete(id);
        return {};
      });
      for (const id of batch) appIcons.set(id, request.then((icons) => icons?.[id]));
    }
    await Promise.all(nodes.map(async (img) => {
      const src = await appIcons.get(img.dataset.historyIcon);
      if (!img.isConnected || typeof src !== 'string' || !src.startsWith('data:image/png;base64,')) return;
      img.src = src;
      img.hidden = false;
      img.previousElementSibling.hidden = true;
    }));
  }
  const historyMode = (item) => item.mode === 'ask' ? t('Ask', '提问') : modeName(item.mode) || modeName('dictate');
  const appName = (item) => item.appName || 'Whisper';
  function historyCard(item, preview = false, includeDate = false) {
    const content = item.mode === 'ask' ? item.transcript || item.text : item.text || item.transcript;
    const title = item.error ? t('Transcription failed', '转录未完成') : content || t('No text', '没有生成文本');
    const selected = item.id === (!preview && origin ? origin.id : hist.selected);
    const day = includeDate ? sectionDate(dayKey(new Date(item.createdAt))) + ' · ' : '';
    return `<button type="button" class="history-row ${item.error ? 'failed' : ''}" ${preview ? 'data-preview' : 'data-entry'}="${esc(item.id)}"
      tabindex="${preview || selected ? 0 : -1}" aria-current="${selected}">
      ${appGlyph(item)}
      <span class="history-summary"><span class="history-title ellipsis" dir="auto">${esc(title.slice(0, 180).replace(/\s+/gu, ' '))}</span>
      <span class="history-meta ellipsis">${esc(day + appName(item))} · ${historyMode(item)}</span></span>
      <time>${time(item.createdAt)}</time></button>`;
  }
  function related(list, rows, includeDate = false) {
    list.innerHTML = rows.map((item) => historyCard(item, true, includeDate)).join('');
    void showIcons(list);
    list.onclick = (event) => {
      const row = event.target.closest('[data-preview]');
      if (!row || row.dataset.preview === hist.selected) return;
      const item = current().history.find((h) => h.id === row.dataset.preview);
      if (!item) return;
      origin ??= {
        id: hist.selected, tab: hist.tab, position, wave,
        textTop: $('historyText')?.scrollTop || 0, outerTop: $('historyDocument').scrollTop,
      };
      if (origin.id === item.id) return restore();
      stopPlayback();
      hist.selected = item.id;
      hist.tab = 'final';
      renderDetail(item);
      updatePreview();
    };
    list.onkeydown = onListKey;
  }
  function updatePreview() {
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const doc = $('historyDocument');
      for (const animation of doc.getAnimations()) animation.cancel();
      doc.animate([{ opacity: .45 }, { opacity: 1 }], { duration: 145, easing: 'ease-out' });
    }
    $('returnToHistory').hidden = !origin;
    for (const button of document.querySelectorAll('[data-preview]'))
      button.setAttribute('aria-current', String(button.dataset.preview === hist.selected));
  }
  function resumeOrigin() {
    const saved = origin;
    origin = null;
    stopPlayback();
    hist.selected = saved.id;
    hist.tab = saved.tab;
    position = saved.position;
    wave = saved.wave;
    return saved;
  }
  function restoreScroll(saved) {
    if (!saved || saved.id !== hist.selected) return;
    $('historyDocument').scrollTop = saved.outerTop;
    if ($('historyText')) $('historyText').scrollTop = saved.textTop;
  }
  function restore() {
    if (!origin) return;
    const saved = resumeOrigin();
    if (chosen()) renderDetail(chosen());
    else historyRows();
    restoreScroll(saved);
    updatePreview();
  }
  function onListKey(event) {
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    const row = event.target.closest('[data-entry], [data-preview]');
    if (!row) return;
    event.preventDefault();
    const rows = [...event.currentTarget.querySelectorAll('[data-entry], [data-preview]')];
    const next = event.key === 'Home' ? rows[0] : event.key === 'End' ? rows.at(-1)
      : rows[rows.indexOf(row) + (event.key === 'ArrowUp' ? -1 : 1)];
    if (next) {
      next.focus();
      next.click();
    }
  }
  function noHistory() {
    const off = prefs().retentionDays === -1;
    const filtered = hist.query || hist.filter !== 'all';
    const title = off ? t('History is turned off', '历史记录已关闭') : filtered
      ? t('No matching transcripts', '没有匹配的记录') : t('No history yet', '还没有记录');
    return `<div class="history-empty">${icon('history')}<span>${title}</span>
      ${off ? `<button class="secondary" data-history="privacy">${t('Retention settings', '保留设置')}</button>`
        : filtered ? `<button class="secondary" data-history="clear">${t('Clear filters', '清除筛选')}</button>` : ''}</div>`;
  }
  function historyRows() {
    const list = $('historyList');
    if (!list) return;
    if (drafts.size) {
      const saved = new Set(current().history.map((h) => h.id));
      for (const id of drafts.keys()) if (!saved.has(id)) drafts.delete(id);
    }
    const items = current().history.filter((h) =>
      (hist.filter === 'all' || (h.mode || 'dictate') === hist.filter) &&
      (!hist.query || isMatch([h.text, h.transcript, appName(h)].join(' '), hist.query))
    );
    // A related entry can be outside the history filter. Never make its
    // preview the new history selection on a background data event.
    if (origin && !items.some((item) => item.id === origin.id) && origin.id) {
      const fallback = items[0]?.id || '';
      origin = { id: fallback, tab: 'final', position: 0, outerTop: 0, textTop: 0 };
    }
    const restored = origin && !chosen() ? resumeOrigin() : null;
    $('returnToHistory').hidden = !origin;
    const latest = current().history[0];
    const follow = model.page === 'history' && latest && latest.id !== hist.latest && !playId && !$('modal').open &&
      (hist.selected === hist.latest || latest.retryOf === hist.selected || (retrying && latest.retryOf));
    hist.latest = latest?.id || '';
    const selected = origin ? chosen() : (follow && items[0] === latest ? latest : items.find((h) => h.id === hist.selected)) || items[0];
    const changed = selected?.id !== hist.selected;
    if (changed || !selected?.hasAudio) stopPlayback();
    if (changed) hist.tab = 'final';
    hist.selected = selected?.id || '';
    const focused = list.contains(document.activeElement);
    let day;
    list.innerHTML = items.map((item) => {
      const next = dayKey(new Date(item.createdAt));
      const title = day !== next ? `<h3>${esc(sectionDate(next))}</h3>` : '';
      day = next;
      return title + historyCard(item);
    }).join('') || noHistory();
    if (focused) list.querySelector('[aria-current="true"]')?.focus({ preventScroll: true });
    if (changed && selected === items[0]) list.scrollTop = 0;
    renderDetail(selected);
    restoreScroll(restored);
    void showIcons(list);
  }
  function selectRow(button) {
    if (!button || button.dataset.entry === hist.selected) return;
    const selected = current().history.find((h) => h.id === button.dataset.entry);
    if (!selected) return;
    stopPlayback();
    const previous = $('historyList').querySelector('[aria-current="true"]');
    if (previous) {
      previous.setAttribute('aria-current', 'false');
      previous.tabIndex = -1;
    }
    button.setAttribute('aria-current', 'true');
    button.tabIndex = 0;
    hist.selected = selected.id;
    hist.tab = 'final';
    renderDetail(selected);
  }
  function audioControls(item) {
    if (!item.hasAudio) return '';
    return `<div class="history-player">
      ${tool('play', t('Play audio', '播放录音'), 'id="historyPlay" data-history="play"')}
      <time id="historyElapsed"></time>
      <div class="history-timeline">
        <div id="historyWave" hidden aria-hidden="true"></div>
        <input type="range" id="historySeek" min="0" max="${Math.max(0, Number(item.duration) || 0)}" step="0.01" aria-label="${t('Playback position', '播放位置')}">
      </div>
      <time id="historyDuration"></time>
      ${tool('download', t('Download audio', '下载录音'), 'data-history="audio"')}
    </div>`;
  }
  function resultLabel(item) {
    if (item.corrected) return t('My revision', '我的修订');
    if (item.mode === 'translate') return t('Translation', '译文');
    if (item.mode === 'ask') return item.action === 'replace' ? t('Edited', '修改后') : t('Answer', '回答');
    if (item.editing === 'light') return t('Proofread', '校对后');
    return item.editing === 'organize' ? t('Edited', '整理后') : t('Result', '结果');
  }
  function contextNote(item) {
    return new Map([
      ['applied', t('Screen context helped correct the text.', '已使用屏幕上下文纠错。')],
      ['unused', t('No matching screen terms.', '已取得上下文，未匹配到需要纠正的词。')],
      ['empty', t('No usable screen terms were available.', '未取得可用的屏幕词语。')],
      ['late', t('Screen context was not ready in time.', '输出时上下文尚未就绪，已跳过。')],
    ]).get(item.contextOutcome);
  }
  function transcriptBody(item) {
    const final = resultLabel(item);
    const comparisonLabel = !item.corrected && item.mode === 'dictate' && item.editing === 'organize'
      ? t('Organized text', '系统整理后') : final;
    const original = item.mode === 'ask' ? t('Question', '问题') : t('Original', '原文');
    if (!item.transcript || !item.text) hist.tab = 'final';
    const tabs = [['final', final], ['raw', original], ['both', t('Compare', '对照')]];
    const result = item.text || item.transcript;
    const words = wordCount(hist.tab === 'raw' ? item.transcript : result);
    const note = contextNote(item);
    const prose = (text) => `<p class="transcript" dir="auto">${esc(text)}</p>`;
    return `<div class="history-doc-head spaced">
      <div class="history-doc-tabs" role="group" aria-label="${t('Transcript view', '文字视图')}">
        ${item.transcript && item.text ? tabs.map(([id, name]) =>
          `<button data-tab="${id}" aria-pressed="${id === hist.tab}">${name}</button>`).join('')
          : `<b>${item.text ? final : original}</b>`}
      </div>
      <div class="row history-word-count">
        <span>${words.toLocaleString(locale())} ${t(words === 1 ? 'word' : 'words', '字')}</span>
        ${tool('book-open', t('Add selection to dictionary', '选中文字添加到词典'), 'data-history="word"')}
      </div>
    </div>
    <article id="historyText" tabindex="0">
      ${hist.tab === 'both' ? `<div class="dictation-compare"><section><h3>${original}</h3>${prose(item.transcript)}</section><section><h3>${comparisonLabel}</h3>${prose(item.text)}</section></div>`
        : prose(hist.tab === 'raw' ? item.transcript : result)}
      ${note && hist.tab !== 'final' ? `<p class="context-outcome">${esc(note)}</p>` : ''}
    </article>`;
  }
  const selectionAction = $('selectionAction');
  function hideSelection() {
    if (selectionAction.matches(':popover-open')) selectionAction.hidePopover();
  }
  function selectedPhrase() {
    const selection = window.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return '';
    const range = selection.getRangeAt(0);
    const node = range.commonAncestorContainer;
    const prose = (node.nodeType === Node.TEXT_NODE ? node.parentElement : node)?.closest('.transcript');
    return prose && $('historyText')?.contains(prose) ? selection.toString().trim() : '';
  }
  function offerSelection() {
    hideSelection();
    const phrase = selectedPhrase();
    if (!phrase || phrase.length > 500 || document.querySelector('dialog[open]')) return;
    const range = window.getSelection().getRangeAt(0).getBoundingClientRect();
    const existing = dictionary.find(phrase);
    selectionAction.innerHTML = icon('book-open') + (existing ? t('Edit word', '编辑词条') : t('Add to dictionary', '添加到词典'));
    selectionAction.showPopover();
    const {offsetWidth: width, offsetHeight: height} = selectionAction;
    const left = Math.max(10, Math.min(innerWidth - width - 10, range.left + (range.width - width) / 2));
    selectionAction.style.left = left + 'px';
    selectionAction.style.top = (range.top > height + 12 ? range.top - height - 7 : range.bottom + 7) + 'px';
  }
  selectionAction.onmousedown = (event) => event.preventDefault();
  selectionAction.onclick = () => {
    const value = selectedPhrase();
    hideSelection();
    if (value) dictionary.openSelection(value);
  };
  document.addEventListener('pointerdown', (event) => {
    if (!selectionAction.contains(event.target)) hideSelection();
  }, true);
  document.addEventListener('selectionchange', () => {
    if (window.getSelection()?.isCollapsed) hideSelection();
  });
  document.addEventListener('scroll', hideSelection, true);
  window.addEventListener('blur', hideSelection);
  window.addEventListener('resize', hideSelection);

  function renderDetail(item) {
    hideSelection();
    if (!item?.hasAudio || wave?.id !== item.id) wave = undefined;
    const doc = $('historyDocument');
    const same = item && item.id === doc.dataset.id && hist.tab === doc.dataset.tab;
    const scroll = same ? $('historyText')?.scrollTop || 0 : 0;
    const outer = same ? doc.scrollTop : 0;
    doc.dataset.id = item?.id || '';
    doc.dataset.tab = hist.tab;
    $('historyEntryMore').disabled = !item;
    if (!item) {
      doc.innerHTML = `<div class="history-empty">${icon('mic')}<span>${t('Start a recording from the Whisper menu.', '点左上角的「…」开始录音。')}</span></div>`;
      return;
    }
    const result = item.text || item.transcript;
    const source = t('Writing style', '写作偏好') + (item.corrected ? t(' · Revised', ' · 已手动修订')
      : item.contextOutcome === 'applied' ? t(' · Screen context', ' · 已使用屏幕上下文') : '');
    const copyLabel = hist.tab === 'both' ? t('Copy result', '复制结果') : t('Copy', '复制');
    const problem = item.error ? `<div class="history-failure" role="status">${icon('circle-alert')}
      <span class="error">${esc(item.error)}</span>
      ${item.hasAudio ? `<button class="primary" data-history="retry" ${retrying || active(current().status.phase) ? 'disabled' : ''}>${icon('rotate-cw')}${t('Retry', '重试')}</button>` : ''}</div>` : '';
    doc.innerHTML = `<header class="history-intro">
      ${appGlyph(item)}
      <div><h2 class="ellipsis">${esc(appName(item))}</h2><p>${esc(sectionDate(dayKey(new Date(item.createdAt))))} ${time(item.createdAt)}　·　${historyMode(item)}</p></div>
    </header>
    ${audioControls(item)}
    ${problem}
    ${result ? transcriptBody(item) : !problem ? `<p class="empty">${t('No text', '没有生成文本')}</p>` : ''}
    ${result ? `<div class="history-actions spaced">
      <button class="history-source" data-history="style">${icon('sparkles')}<span class="ellipsis">${source}</span></button>
      <div class="row">
        <button class="secondary" data-history="edit">${icon('pencil')}${t('Edit', '修订')}</button>
        <button class="primary" data-history="copy">${icon('copy')}${copyLabel}</button>
      </div></div>` : ''}`;
    doc.scrollTop = outer;
    if ($('historyText')) $('historyText').scrollTop = scroll;
    dictionary.highlight();
    void showIcons(doc);
    if (item.hasAudio) {
      syncPlayer();
      $('historySeek').oninput = (e) => {
        position = Number(e.target.value);
        if (playing?.readyState) playing.currentTime = position;
        syncPlayer();
      };
    }
  }
  function edit(item) {
    const initial = drafts.get(item.id) ?? (item.text || item.transcript || '');
    const s = prefs();
    const hint = item.mode === 'dictate' && s.dictationContext && s.learnCorrections
      ? t(
          'The full edit stays on this Mac. The text model may receive matching word corrections during future dictation.',
          '完整修订保存在本机。以后整理听写时，相关的纠正词对可能会发给文字模型。',
        )
      : t('Saved on this device.', '保存在这台设备上。');
    dialog({
      title: t('Improve this transcript', '修订文字'),
      wide: true,
      body: `<textarea id="revision" class="edit-result" aria-label="${t('Corrected text', '修订文本')}" rows="5" maxlength="16000">${esc(initial)}</textarea><p class="hint">${esc(hint)}</p>`,
      actions: actions(t('Save correction', '保存修订')),
      mount: () => {
        $('revision').oninput = () => drafts.set(item.id, $('revision').value);
      },
      complete: async () => {
        const next = $('revision').value.trim();
        if (!next) throw Error(t('Enter a correction.', '请输入修订文字。'));
        const outcome = await api.learn(item.id, next);
        drafts.delete(item.id);
        if (hist.selected === item.id) hist.tab = 'final';
        await ctx.refresh();
        if (hist.selected === item.id && !$('history').hidden) renderDetail(chosen());
        if (outcome?.learned) toast(t(`Learned “${outcome.learned}”`, `已学会“${outcome.learned}”`));
        else if (outcome?.added) toast(t('Saved to dictionary', '已存入词典'));
      },
    });
  }
  async function removeHistory(ids) {
    if (ids.includes(playId)) stopPlayback();
    await api.historyDelete(ids.length === 1 ? ids[0] : ids);
    ids.forEach((id) => drafts.delete(id));
    await ctx.refresh();
  }
  function removeAll() {
    const ids = current().history.map((h) => h.id);
    if (!ids.length) return;
    confirmChange(
      t('Delete all history?', '删除全部历史？'),
      t(
        `This permanently deletes ${ids.length} transcripts and their audio on this device.`,
        `本机的 ${ids.length} 条文字记录及录音将永久删除。`,
      ),
      t('Delete all', '全部删除'),
      () => removeHistory(ids),
    );
  }
  function recognitionDetails(item) {
    const rows = [
      [t('Duration', '时长'), clock(item.duration)],
      [t('Transcription', '语音识别'), item.audioModel],
      [t('Text provider', '文字服务'), item.provider === 'api' ? 'OpenAI API' : item.provider === 'chatgpt' ? 'ChatGPT' : textProviders[item.provider]?.name],
      [t('Text model', '文字模型'), item.textModel],
      [t('Dictation editing', '听写整理'), item.editing === 'organize' ? t('Organize ideas', '系统整理') : item.editing === 'light' ? t('Proofread only', '轻度校对') : ''],
      [t('Mandarin review', '普通话复核'), new Map([
        ['kept', t('Unchanged', '保留原文')],
        ['repaired', t('Corrected', '已纠错')],
        ['unclear', t('Unclear', '听不清')],
      ]).get(item.mandarinReview)],
    ];
    const note = contextNote(item);
    dialog({
      title: t('Recognition details', '识别详情'),
      body: `<div class="stack">${rows.filter(([, value]) => value).map(([name, value]) =>
        `<div class="spaced"><span class="muted">${name}</span><span class="selectable">${esc(value)}</span></div>`).join('')}</div>
        ${note ? `<p class="context-outcome">${esc(note)}</p>` : ''}`,
    });
  }
  function historyMenu(anchor, h) {
    if (!h) return;
    const items = [
      ...(h.hasAudio
        ? [
            {
              label: isPlaying() ? t('Pause audio', '暂停播放') : t('Play audio', '播放录音'),
              icon: isPlaying() ? 'pause' : 'play',
              attr: 'data-history="play"',
              action: () => play(h),
            },
            {
              label: t('Download audio', '下载录音'),
              icon: 'download',
              attr: 'data-history="audio"',
              action: () => api.historyAudio(h.id),
            },
            {
              label: t('Retry', '重新处理'),
              icon: 'rotate-cw',
              attr: 'data-history="retry"',
              disabled: retrying || active(current().status.phase),
              action: () => retry(h),
            },
            null,
          ]
        : []),
      {
        label: t('Compare original', '对照原文'),
        icon: 'file-text',
        attr: 'data-history="original"',
        disabled: !h.transcript || !h.text,
        action: () => {
          if (hist.selected !== h.id) return;
          hist.tab = 'both';
          renderDetail(chosen());
        },
      },
      {
        label: t('Copy original', '复制原文'),
        icon: 'copy',
        disabled: !h.transcript,
        action: () => copy(h.transcript),
      },
      {
        label: t('Improve this transcript', '修订文字'),
        icon: 'pencil',
        disabled: !h.text && !h.transcript,
        action: () => edit(h),
      },
      {
        label: t('Recognition details', '识别详情'),
        icon: 'info',
        action: () => recognitionDetails(h),
      },
      null,
      {
        label: t('Delete transcript', '删除记录'),
        icon: 'trash-2',
        attr: 'data-history="delete"',
        danger: true,
        action: () =>
          confirmChange(
            t('Delete transcript?', '删除这条记录？'),
            h.hasAudio ? t('This will also delete its audio.', '关联的录音也将一并删除。')
              : t('This cannot be undone.', '此操作无法撤销。'),
            t('Delete', '删除'),
            () => removeHistory([h.id]),
          ),
      },
    ];
    menu(anchor, items);
  }
  function updateFilter() {
    const chip = $('historyFilterChip');
    chip.hidden = hist.filter === 'all';
    chip.innerHTML = chip.hidden ? '' : modeName(hist.filter) + icon('x');
    $('historyFilter').setAttribute('aria-pressed', String(!chip.hidden));
  }
  function resetFilters() {
    hist.filter = 'all';
    hist.query = '';
    $('historySearch').value = '';
    updateFilter();
    $('historyList').scrollTop = 0;
    historyRows();
  }
  function history() {
    const el = $('historyPane');
    const top = $('historyList')?.scrollTop || 0;
    const searchLabel = t('Search text or app', '搜索内容或应用');
    document.querySelector('.history-brand').innerHTML = `<button id="allHistory" data-tip="${t('All history', '全部历史')}">Whisper</button>
      ${tool('ellipsis', t('Recording and history', '录音与历史记录'), 'id="historyMore"')}`;
    const menuButton = $('historyEntryMore');
    menuButton.innerHTML = icon('ellipsis');
    menuButton.dataset.tip = t('More', '更多');
    menuButton.setAttribute('aria-label', menuButton.dataset.tip);
    $('returnToHistory').innerHTML = icon('chevron-left') + t('Back to entry', '返回原记录');
    el.innerHTML = `<div class="history-filters">
      <div class="history-search">
        ${icon('search')}
        <input type="search" id="historySearch" placeholder="${searchLabel}" aria-label="${searchLabel}" value="${esc(hist.query)}">
        ${tool('sliders-horizontal', t('Filter history', '筛选记录'), 'id="historyFilter" aria-haspopup="menu"')}
      </div>
      <button class="filter-chip" id="historyFilterChip" hidden></button>
    </div>
    <div id="historyList"></div>`;
    $('allHistory').onclick = () => {
      ctx.navigate('history');
      resetFilters();
    };
    const search = $('historySearch');
    const list = $('historyList');
    const filter = () => {
      list.scrollTop = 0;
      hist.selected = '';
      historyRows();
    };
    search.oninput = () => {
      hist.query = search.value;
      filter();
    };
    search.onkeydown = (e) => {
      if (e.isComposing) return;
      if (e.key === 'Escape' && search.value) {
        e.preventDefault();
        search.value = hist.query = '';
        filter();
      }
      if (e.key === 'ArrowDown' || e.key === 'Enter') {
        e.preventDefault();
        list.querySelector('[aria-current="true"]')?.focus();
      }
    };
    $('historyMore').onclick = (e) =>
      menu(e.currentTarget, [
        ...['dictate', 'translate', 'ask'].map((mode, i) => ({
          icon: ['mic', 'languages', 'message-circle'][i],
          label: modeName(mode),
          hint: modeKeys(prefs(), mode),
          attr: 'data-record="' + mode + '"',
          disabled: active(current().status.phase),
          action: () => ctx.record(mode),
        })),
        null,
        { icon: 'search', label: t('Search history', '搜索历史记录'), hint: '⌘ F', action: () => { ctx.navigate('history'); search.focus(); search.select(); } },
        { icon: 'sliders-horizontal', label: t('Recognition profile', '识别配置'), action: () => ctx.settings('models') },
        { icon: 'circle-help', label: t('Help & about', '帮助与关于'), action: () => ctx.settings('help') },
        { icon: 'lock', label: t('History and privacy', '历史与隐私'), action: () => ctx.settings('access') },
        {
          icon: 'download',
          label: t('Export history', '导出历史记录'),
          attr: 'id="exportHistory"',
          action: () => api.historyExport(),
        },
        null,
        {
          icon: 'trash-2',
          danger: true,
          label: t('Delete all history', '删除全部历史'),
          disabled: !current().history.length,
          attr: 'id="deleteAllHistory"',
          action: removeAll,
        },
      ]);
    $('historyFilter').onclick = (e) => menu(e.currentTarget,
      [['all', t('All', '全部')], ['dictate', modeName('dictate')], ['translate', modeName('translate')], ['ask', t('Ask', '提问')]]
        .map(([id, label]) => ({
          label, checked: hist.filter === id, attr: `data-filter="${id}"`,
          action: () => {
            hist.filter = id;
            updateFilter();
            filter();
          },
        })),
    );
    $('historyFilterChip').onclick = () => {
      hist.filter = 'all';
      updateFilter();
      filter();
      search.focus();
    };
    updateFilter();
    list.onclick = (event) => {
      const button = event.target.closest('button');
      if (!button) return;
      if (button.dataset.history === 'privacy') return ctx.settings('access');
      if (button.dataset.history === 'clear') return resetFilters();
      selectRow(button);
    };
    list.onkeydown = onListKey;
    $('returnToHistory').onclick = restore;
    $('historyEntryMore').onclick = (e) => historyMenu(e.currentTarget, chosen());
    const doc = $('historyDocument');
    // Keep the selected phrase intact while the dictionary button receives a click.
    doc.onmousedown = (e) => {
      if (e.target.closest('[data-history="word"]')) e.preventDefault();
    };
    doc.onmouseup = (e) => { if (e.button === 0 && e.target.closest('.transcript')) offerSelection(); };
    doc.onkeyup = (e) => { if (e.key === 'Shift') offerSelection(); };
    doc.onclick = (event) => run(async () => {
      const hit = event.target.closest('mark[data-match]');
      if (hit && window.getSelection()?.isCollapsed) return dictionary.openMatch(hit.dataset.match);
      const button = event.target.closest('button');
      const item = chosen();
      if (!button || !item) return;
      const tab = button.dataset.tab;
      if (tab) {
        hist.tab = tab;
        renderDetail(item);
        doc.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
        return;
      }
      switch (button.dataset.history) {
        case 'play': return play(item);
        case 'audio': return api.historyAudio(item.id);
        case 'copy': return copy(hist.tab === 'raw' ? item.transcript : item.text || item.transcript);
        case 'retry': return retry(item);
        case 'edit': return edit(item);
        case 'style': return ctx.writing({ bundleId: item.bundleId, name: item.appName });
        case 'word': {
          const selected = selectedPhrase();
          if (selected.length > 500) return toast(t('Select a shorter phrase.', '请选择更短的词组。'));
          return dictionary.openSelection(selected);
        }
      }
    });
    historyRows();
    list.scrollTop = top;
  }
  return {
    history,
    historyRows,
    chosen,
    related,
    switchPane(previous) {
      hideSelection();
      if (model.page === 'history') restore();
      if (previous !== model.page) pausePlayback();
      dictionary.switchPane();
    },
    updated: dictionary.updated,
    escape() {
      if (selectionAction.matches(':popover-open')) { hideSelection(); return true; }
      if (origin) { restore(); return true; }
      return dictionary.escape();
    },
    search(page) {
      if (page === 'dictionary') return dictionary.search();
      $('historySearch').focus();
      $('historySearch').select();
    },
  };
}
