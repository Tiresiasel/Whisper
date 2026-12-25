import {
  $,
  t,
  esc,
  icon,
  tool,
  modeKeys,
  formatKeys,
  current,
  prefs,
  dialog,
  copy,
  locale,
} from './ui.js';
import { insights, dayKey, offsetDay } from '../src/insights.mjs';
const compact = (n) =>
  new Intl.NumberFormat(locale(), { notation: n >= 100000 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(n);
const duration = (n) =>
  n >= 3600
    ? [+(n / 3600).toFixed(n >= 36000 ? 0 : 1), t('hr', '小时')]
    : n >= 60
      ? [Math.round(n / 60), t('min', '分钟')]
      : [Math.round(n), t('sec', '秒')];
const dayUnit = (n) => t(n === 1 ? 'day' : 'days', '天');
const units = (n) => t(n === 1 ? 'word' : 'words', '字');
export function createHome(ctx, reader) {
  let view, weekOffset = 0, lastWeeks;
  let today = '', selectedDay = '', endDay = '', earliest = '', expanded = false;
  const byDay = new Map();
  const shortDate = (date) => date.toLocaleDateString(locale(), { month: 'short', day: 'numeric' });
  const asDate = (key) => new Date(key + 'T12:00:00');
  const el = $('home');
  const observer = new ResizeObserver(() => {
    if (expanded && view && el.clientWidth && $('calendar')) calendar();
  });
  observer.observe(el);
  function metrics() {
    return [
      [compact(view.words), units(view.words), t('Words dictated', '听写字数')],
      [
        ...duration(view.saved),
        t('Time saved', '节省时间'),
        t('Estimated using a typing speed of 40 WPM.', '按每分钟 40 词的打字速度估算。'),
      ],
      [compact(view.speed), 'WPM', t('Average speed', '平均语速')],
      [...duration(view.duration), t('Dictation time', '听写时长')],
    ];
  }
  function calendar(force = false) {
    const container = $('calendar');
    if (!container || !view) return;
    const weeks = Math.max(8, Math.min(15, Math.floor((container.clientWidth - 24) / 19)));
    if (!force && lastWeeks === weeks) return;
    lastWeeks = weeks;
    const now = new Date(),
      last = offsetDay(now, 6 - now.getDay() - weekOffset * 7);
    const start = offsetDay(last, 1 - weeks * 7);
    let max = 1;
    for (const count of view.daily.values()) max = Math.max(max, count);
    const labels = t(['', 'Mon', '', 'Wed', '', 'Fri', ''], [...' 一 三 五 ']);
    const dates = Array.from({ length: weeks * 7 }, (_, i) => offsetDay(start, i));
    const fmt = new Intl.DateTimeFormat(locale(), { month: 'short', day: 'numeric', year: 'numeric' });
    let month = -1;
    const marks = dates
      .filter((_, i) => i % 7 === 0)
      .map((d, i) => {
        const show = d.getMonth() !== month && (i > 2 || i === 0) && i < weeks - 1;
        month = d.getMonth();
        return `<span>${show ? d.toLocaleString(locale(), { month: 'short' }) : ''}</span>`;
      });
    const levels = dates.map((day) => {
      const count = view.daily.get(dayKey(day)) || 0;
      const ahead = dayKey(day) > dayKey(now);
      const level = count === 0 ? 0 : Math.min(4, Math.ceil(Math.sqrt(count / max) * 4));
      const info = `${fmt.format(day)} · ${count.toLocaleString(locale())} ${units(count)}`;
      if (ahead) return '<span></span>';
      return `<button data-day="${dayKey(day)}" class="heat-cell level-${level}" aria-label="${esc(info)}" data-tip="${esc(info)}" ${!count ? 'disabled' : ''} ${dayKey(day) === dayKey(now) ? 'aria-current="date"' : ''}></button>`;
    });
    const end = weekOffset ? last : now;
    const range = new Intl.DateTimeFormat(locale(), { year: 'numeric', month: 'numeric', day: 'numeric' });
    container.innerHTML = `<div class="spaced activity-title">
      ${tool('chevron-left', t('Earlier', '前一段时间'), 'id="earlier" ' + (dayKey(start) <= earliest ? 'disabled' : ''))}
        <span>${esc(range.formatRange(start, end))}</span>
        ${tool('chevron-right', t('Later', '后一段时间'), 'id="later" ' + (weekOffset === 0 ? 'disabled' : ''))}
      </div>
      <div class="months">${marks.join('')}</div>
      <div class="weekdays">${labels.map((l) => '<span>' + l + '</span>').join('')}</div>
      <div class="heat-grid">${levels.join('')}</div>`;
    $('earlier').onclick = () => {
      weekOffset += weeks;
      calendar(true);
    };
    $('later').onclick = () => {
      weekOffset = Math.max(0, weekOffset - weeks);
      calendar(true);
    };
    container.querySelector('.heat-grid').onclick = (e) => {
      const day = e.target.closest('[data-day]')?.dataset.day;
      if (!day || !view.daily.has(day)) return;
      selectedDay = day;
      const since = Math.round((Date.parse(today) - Date.parse(day)) / 86400000);
      endDay = dayKey(offsetDay(asDate(today), -7 * Math.floor(since / 7)));
      expanded = false;
      drawWeek();
      el.scrollTop = 0;
      $('weekBars').querySelector('[aria-pressed=true]').focus({ preventScroll: true });
    };
  }
  function chart() {
    const node = $('personalChart');
    if (!node) return;
    const c = node.getContext('2d'),
      dpr = window.devicePixelRatio || 1;
    const size = node.clientWidth;
    if (!size) return;
    node.width = node.height = Math.round(size * dpr);
    c.scale(dpr, dpr);
    c.translate(size / 2, size / 2);
    const radius = size / 2 - 2;
    const values = Object.values(view.personal).map((value) => value / Math.max(1, view.recordings));
    const palette = ['#3278e5', '#70a4f4', '#9cbdf0'];
    const parts = [...values, Math.max(0, 1 - values.reduce((s, n) => s + n, 0))];
    const base = Math.PI;
    let angle = base;
    for (const [i, fraction] of parts.entries()) {
      const end = angle + 2 * Math.PI * fraction;
      if (fraction > 0) {
        c.beginPath();
        c.moveTo(0, 0);
        c.arc(0, 0, radius, angle, end);
        c.closePath();
        c.fillStyle = i === 3 ? 'rgba(140,136,143,0.14)' : palette[i];
        c.fill();
        c.strokeStyle = getComputedStyle(document.body).backgroundColor;
        c.lineWidth = 2;
        c.stroke();
      }
      angle = end;
    }
  }
  function share() {
    const lines = metrics().map(([v, u, label]) => label + ' · ' + v + ' ' + u);
    dialog({
      title: t('Share your insights', '分享使用统计'),
      className: 'share',
      body: `<section class="summary"><h3>Whisper</h3>${lines.map((l) => '<p>' + esc(l) + '</p>').join('')}</section>`,
      actions: `<button type="button" class="secondary" data-cancel>${t('Cancel', '取消')}</button><button type="submit" class="primary">${icon('copy')} ${t('Copy', '复制')}</button>`,
      complete: () => copy(['Whisper', ...lines].join('\n')),
    });
  }
  function report() {
    const rows = [
      ['glossary', t('Dictionary matches', '词典匹配')],
      ['style', t('App writing preferences', '应用写作偏好')],
      ['corrections', t('Your corrections', '手动修订')],
    ];
    dialog({
      title: t('Personalization', '个性化'),
      body: `<div class="summary">${rows.map(([key, label]) => `<div class="spaced"><span>${label}</span><b>${view.personal[key]}</b></div>`).join('')}</div><p class="muted report-note">${t('Share of saved dictations with a dictionary match, app preference or correction.', '已保存听写中使用词典、应用偏好或手动修订的比例。')}</p>`,
      actions: `<button class="primary" type="submit">${t('Personalization settings', '个性化设置')}</button>`,
      complete: () => ctx.settings('personalization'),
    });
  }
  function examples() {
    const list = [
      [
        'dictate',
        t('Turn thoughts into a message', '把想法写成消息'),
        t('Let’s meet Thursday, sorry, Friday at 3.', '周四，不对，周五下午三点见。'),
      ],
      [
        'translate',
        t('Write in another language', '用另一种语言写作'),
        t('Select a target language above the waveform.', '在波形上方选一个目标语言。'),
      ],
      [
        'ask',
        t('Edit selected text', '修改选中的文字'),
        t('Make this warmer and cut it to two sentences.', '语气柔和一点，精简成两句话。'),
      ],
    ];
    dialog({
      title: t('Popular use cases', '常见用法'),
      body: `<div class="examples">${list
        .map(
          ([mode, label, example]) =>
            `<section><div class="spaced"><h3>${label}</h3><span class="row">${formatKeys(modeKeys(prefs(), mode))}</span></div><p class="hint">${example}</p></section>`,
        )
        .join('')}</div>`,
    });
  }
  function renderDetails() {
    lastWeeks = 0;
    const count = Object.values(view.personal).reduce((a, b) => a + b, 0),
      percentage = +((count / Math.max(1, view.recordings)) * 100).toFixed(1);
    const streaks = [
      [view.activeDays, t('Active days', '活跃天数')],
      [view.current, t('Current streak', '当前连续')],
      [view.longest, t('Longest streak', '最长连续')],
    ];
    $('statsDetails').innerHTML = `<div class="spaced insight-header">
      <h3>${t('All saved history', '全部历史记录')}</h3>
      <button type="button" id="share" class="secondary">${icon('share')}${t('Share', '分享')}</button>
    </div>
    <p class="stats-note">${t('Word totals exclude questions and failed entries.', '字数不含提问和失败记录。')}</p>
    <div class="metrics">${metrics().map(([v, u, label, hint]) =>
      `<div class="stat" ${hint ? 'data-tip="' + esc(hint) + '"' : ''}><p>${label}</p><div><b>${v}</b> <span>${u}</span></div></div>`
    ).join('')}</div>
    <section class="activity-block">
      <div id="calendar"></div>
      <div class="spaced calendar-note">
        <span>${t('Select a day to see its history', '点选日期查看记录')}</span>
        <div class="legend">${t('Less', '少')} ${[0, 1, 2, 3, 4].map((v) => `<span class="level-${v}"></span>`).join('')} ${t('More', '多')}</div>
      </div>
      <div class="streaks">${streaks.map(([n, label]) =>
        `<div class="stat"><p>${label}</p><div><b>${n}</b> <span>${dayUnit(n)}</span></div></div>`
      ).join('')}</div>
    </section>
    <section id="personalization" class="spaced">
      <div class="row"><canvas id="personalChart" aria-hidden="true"></canvas>
        <span>${t('Personalization', '个性化')}</span><b>${percentage}%</b></div>
      <button id="report">${t('View report', '查看报告')}${icon('chevron-right')}</button>
    </section>
    <div class="spaced insight-bottom">
      <button id="popular">${t('Popular use cases', '常见用法')}${icon('chevron-right')}</button>
      <p id="version" class="muted">Whisper · v${esc(current().version)}</p>
    </div>`;
    calendar(true);
    chart();
    $('share').onclick = share;
    $('report').onclick = report;
    $('popular').onclick = examples;
  }
  function showDay() {
    for (const button of $('weekBars').children)
      button.setAttribute('aria-pressed', String(button.dataset.day === selectedDay));
    const entries = byDay.get(selectedDay) || [];
    const words = view.daily.get(selectedDay) || 0;
    const date = selectedDay === today ? t('Today', '今天') : shortDate(asDate(selectedDay));
    $('dayLabel').innerHTML = `<b>${date}</b><span>${entries.length} ${t(entries.length === 1 ? 'entry' : 'entries','条')} · ${compact(words)} ${units(words)}</span>`;
    reader.related($('dayEntries'), entries);
    if (!entries.length) $('dayEntries').innerHTML = `<p class="empty">${prefs().retentionDays === -1
      ? t('History is turned off.', '历史记录已关闭。') : t('No entries on this day.', '这天没有记录。')}</p>`;
  }
  function changeWeek(direction) {
    const next = offsetDay(asDate(endDay), direction * 7);
    endDay = dayKey(next);
    selectedDay = endDay;
    for (let i = 0; i < 7; i++) {
      const key = dayKey(offsetDay(next, -i));
      if (byDay.has(key)) { selectedDay = key; break; }
    }
    drawWeek();
    const target = direction < 0 ? $('priorWeek') : $('nextWeek');
    (target.disabled ? $(direction < 0 ? 'nextWeek' : 'priorWeek') : target).focus({ preventScroll: true });
  }
  function drawWeek() {
    const end = asDate(endDay), start = offsetDay(end, -6);
    const days = Array.from({length: 7}, (_, i) => offsetDay(start, i));
    const history = days.flatMap((day) => byDay.get(dayKey(day)) || []);
    const week = insights({history, settings: prefs(), dictionary: []});
    const peak = Math.max(1, ...week.daily.values());
    const [saved, unit] = duration(week.saved);
    const range = endDay === today ? t('Last 7 days', '最近 7 天') : new Intl.DateTimeFormat(locale(),
      { month:'short', day:'numeric' }).formatRange(start, end);
    el.innerHTML = `<div class="week-overview">
      <div class="spaced">
        <h2>${range}</h2>
        <div class="week-nav">
          ${tool('chevron-left', t('Previous 7 days', '前七天'), 'id="priorWeek" ' + (dayKey(start) <= earliest ? 'disabled' : ''))}
          ${tool('chevron-right', t('Next 7 days', '后七天'), 'id="nextWeek" ' + (endDay === today ? 'disabled' : ''))}
        </div>
      </div>
      <div class="week-numbers">
        <b>${compact(week.words)}</b> ${units(week.words)}
        <span data-tip="${t('Compared with typing at 40 WPM.', '按每分钟打字 40 字估算。')}">${t('~' + saved + ' ' + unit + ' saved', '约节省 ' + saved + ' ' + unit)}</span>
      </div>
      <div id="weekBars" role="group" aria-label="${t('Daily activity', '每日活动')}">${days.map((date) => {
        const key = dayKey(date);
        const count = week.daily.get(key) || 0;
        const label = key === today ? t('Today', '今天') : date.toLocaleDateString(locale(), { weekday: 'short' });
        const info = shortDate(date) + ' · ' + count.toLocaleString(locale()) + ' ' + units(count);
        return `<button data-day="${key}" aria-label="${esc(info)}" data-tip="${esc(info)}">
          <span><i></i></span>${label}</button>`;
      }).join('')}</div>
      <div class="spaced week-note">
        <span>${history.length} ${t(history.length === 1 ? 'entry' : 'entries', '条记录')} · ${t('', '活跃 ')}${week.activeDays} ${t(week.activeDays === 1 ? 'active day' : 'active days', '天')}</span>
        <button id="statsMore" aria-expanded="${expanded}" aria-controls="statsDetails"></button>
      </div>
      <div id="statsDetails" hidden></div>
    </div>
    <h3 id="dayLabel" class="pane-label" aria-live="polite"></h3>
    <div id="dayEntries"></div>`;
    for (const btn of $('weekBars').children) {
      const count = week.daily.get(btn.dataset.day) || 0;
      btn.querySelector('i').style.height = (count ? Math.max(5, 58 * count / peak) : 2) + 'px';
    }
    $('priorWeek').onclick = () => changeWeek(-1);
    $('nextWeek').onclick = () => changeWeek(1);
    $('weekBars').onclick = (event) => {
      const day = event.target.closest('[data-day]')?.dataset.day;
      if (!day) return;
      selectedDay = day;
      if (expanded) toggleDetails(false);
      showDay();
    };
    $('statsMore').onclick = () => toggleDetails(!expanded);
    toggleDetails(expanded);
    showDay();
  }
  function toggleDetails(open) {
    expanded = open;
    $('statsMore').setAttribute('aria-expanded', String(open));
    $('statsMore').innerHTML = (open ? t('Hide', '收起') : t('Details', '详情')) + icon(open ? 'chevron-up' : 'chevron-right');
    $('statsDetails').hidden = !open;
    if (open) renderDetails();
  }
  function render() {
    const scroll = el.scrollTop;
    const data = current(), now = new Date();
    const next = dayKey(now);
    if (!endDay || endDay === today) endDay = next;
    if (!selectedDay || (next !== today && endDay === next)) selectedDay = next;
    today = next;
    view = insights(data, now);
    byDay.clear();
    earliest = today;
    for (const item of data.history) {
      const date = new Date(item.createdAt);
      if (!Number.isFinite(date.getTime()) || date > now) continue;
      const key = dayKey(date);
      if (!byDay.has(key)) byDay.set(key, []);
      byDay.get(key).push(item);
      if (key < earliest) earliest = key;
    }
    if (endDay < earliest) endDay = selectedDay = today;
    drawWeek();
    el.scrollTop = scroll;
  }
  function open() {
    if (!view || today !== dayKey(new Date())) return render();
    const selected = reader.chosen()?.id;
    for (const button of el.querySelectorAll('[data-preview]'))
      button.setAttribute('aria-current', String(button.dataset.preview === selected));
  }
  function clear() {
    byDay.clear();
    view = null;
    el.replaceChildren();
  }
  return { render, open, chart, clear, stale: () => !view || today !== dayKey(new Date()) };
}
