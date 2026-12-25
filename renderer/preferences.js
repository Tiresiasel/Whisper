import {
  $,
  api,
  model,
  t,
  prefs,
  current,
  esc,
  icon,
  tool,
  closeMenu,
  menu,
  toast,
  message,
  run,
  actions,
  dialog,
  dismissOnBackdrop,
  formatKeys,
  modeName,
  modeKeys,
  opts,
  locale,
  active,
} from './ui.js';
import {
  connectionStatus,
  chatStatus,
  providerControl,
  openProvider,
  refreshProvider,
  connectHandlers,
  permissionControl,
  link,
} from './connections.js';
import { retention, retentionChange } from './library.js';
import { editTargets, editVariants, targetTitle } from './translation.js';
import { microphoneTest } from './microphone.js';
import { readerLabel, readerIcons, readingAppPicker } from './reading-apps.js';
import { personalInputs } from '../src/personal-memory.mjs';
import { shortcutFromEvent, lightweightModel } from '../src/settings.mjs';
import { audioModels, retires } from '../src/audio-models.mjs';
import { apiModels, dictationEditing } from '../src/intelligence.mjs';
import { textProviders } from '../src/text-providers.mjs';

const modes = { dictate: 'shortcut', translate: 'translateShortcut', ask: 'askShortcut' };
const tabNames = () => [
  ['settings', 'settings-2', t('General', '通用')],
  ['keys', 'keyboard', t('Shortcuts & paste', '快捷键与粘贴')],
  ['audio', 'mic', t('Audio & language', '音频与语言')],
  ['models', 'audio-lines', t('Voice & AI', '语音与 AI')],
  ['personalization', 'pen-line', t('Writing & learning', '写作与学习')],
  ['access', 'lock', t('Access & storage', '读取与存储')],
  ['account', 'circle-user-round', t('Connections', '连接与系统权限')],
  ['help', 'circle-help', t('Help & about', '帮助与关于')],
];
const row = (title, body, hint = '', extra = '') =>
  `<div class="pref-row ${extra}"><div class="pref-copy"><strong>${esc(title)}</strong>${hint ? `<p>${esc(hint)}</p>` : ''}</div><div class="pref-value">${body}</div></div>`;
const section = (glyph, title, rows, extra = '') =>
  `<section class="pref-group ${extra}"><h3>${icon(glyph)}${title}</h3>${rows}</section>`;
const button = (id, title, iconName = '') =>
  `<button id="${id}" class="pick">${esc(title)}${iconName ? icon(iconName) : ''}</button>`;
const toggle = (key, invert = false, disabled = false) =>
  `<input type="checkbox" role="switch" id="${key}" data-setting="${key}" ${invert ? 'data-invert' : ''} ${prefs()[key] === !invert ? 'checked' : ''} ${disabled ? 'disabled' : ''}>`;
const select = (id, items, value = prefs()[id], disabled = false) =>
  `<span class="select"><select id="${id}" data-setting="${id}" ${disabled ? 'disabled' : ''}>${opts(items, value)}</select>${icon('chevron-down')}</span>`;
const easy = (key, title, tip = '', invert = false, disabled = false) =>
  row(title, toggle(key, invert, disabled), tip);
const distinct = (items) => [...new Set(items.filter(Boolean))];

function shortcuts() {
  const s = prefs();
  const details = {
    dictate: t('Press to start and stop dictation.', '按下以开始和结束听写。'),
    translate: t('Press to start and stop translation.', '按下以开始和结束翻译。'),
    ask: t('Press to start and stop asking anything.', '按下以开始和结束提问。'),
  };
  if (s.fnKey) {
    details.dictate = t('Press Fn once to speak. Press again to finish.', '轻按 Fn 开始听写，再按一次结束。');
    details.translate = t(
      'Release both keys to translate. Press Fn to finish.',
      '轻按组合键并松开，再按 Fn 结束翻译。',
    );
    details.ask = t('Release both keys to ask. Press Fn to finish.', '轻按组合键并松开，再按 Fn 结束提问。');
  }
  const shortcut = (mode, value, index = -1) => {
    const fn = s.fnKey && index === -1,
      additional = index >= 0;
    if (!additional && s.removedShortcuts.includes(mode))
      return `<button class="add-key" data-restore-key="${mode}">${icon('rotate-cw')}${t('Restore shortcut', '恢复快捷键')}</button>`;
    const id = additional ? 'extra-' + mode + '-' + index : modes[mode];
    const disabled = fn && !current().fnActive;
    return `<div class="command-line"><button id="${id}" data-key="${mode}" data-index="${index}" class="key-button ${disabled ? 'error' : ''}" aria-label="${esc(modeName(mode) + ' ' + value)}">${formatKeys(value)}${disabled ? icon('circle-alert') : ''}</button>
     ${additional || mode !== 'dictate' ? tool('x', t('Remove shortcut', '移除快捷键'), `data-remove-shortcut="${mode}" data-index="${index}"`) : ''}</div>`;
  };
  return section(
    'keyboard',
    t('Shortcuts', '快捷键'),
    Object.keys(modes)
      .map((mode) =>
        row(
          modeName(mode),
          `<div class="key-stack">${shortcut(mode, modeKeys(s, mode))}${s.additionalShortcuts[mode].map((v, i) => shortcut(mode, v, i)).join('')}
     ${s.additionalShortcuts[mode].length < 6 ? `<button data-add-key="${mode}" class="add-key">${icon('plus')}${t('Add another', '添加其他快捷键')}</button>` : ''}</div>`,
          details[mode],
          'shortcut-row',
        ),
      )
      .join(''),
    'key-group',
  );
}

function settingsPanel() {
  return (
    section(
      'settings-2',
      t('Display', '显示'),
      row(
        t('Appearance', '外观'),
        select('theme', [
          ['system', t('System', '跟随系统')],
          ['light', t('Light', '浅色')],
          ['dark', t('Dark', '深色')],
        ]),
      ) +
        row(
          t('Interface language', '界面语言'),
          select('interfaceLanguage', [
            ['en', 'English (US)'],
            ['zh', '简体中文'],
          ]),
        ) +
        easy('showTips', t('Show shortcut hints', '显示快捷键提示')),
    ) +
    section(
      'house',
      t('Startup & Dock', '启动与程序坞'),
      easy('launchAtLogin', t('Open at login', '登录时启动')) +
        easy('hideDock', t('Show Whisper in Dock', '在程序坞显示 Whisper'), '', true),
    )
  );
}

function audioPanel() {
  const s = prefs(),
    d = current(),
    variants = Object.values(s.languageVariants).filter(Boolean);
  return (
    section(
      'audio-lines',
      t('Input & sounds', '输入与声音'),
      row(
        t('Microphone', '麦克风'),
        `<div class="mic-field">${select('micId', [[s.micId, t('Auto-detect', '自动检测')]])}<div><meter id="micLevel" min="0" max="1" value="0" aria-label="${t('Microphone level', '麦克风音量')}"></meter><button id="testMic" class="soft">${t('Test', '测试')}</button></div></div>`,
        d.microphone === 'granted'
          ? ''
          : t('Enable microphone access in Connections.', '请在「连接与系统权限」中允许使用麦克风。'),
      ) +
        easy('sound', t('Interaction sounds', '交互提示音')) +
        easy('muteAudio', t('Mute when dictating', '听写时静音')),
    ) +
    section(
      'globe',
      t('Translation & region', '翻译与地区'),
      row(
        t('Translation targets', '翻译目标语言'),
        button('targets', targetTitle(), 'chevron-right'),
        t('Choose up to three languages. Bilingual output available.', '最多选择三种语言，支持双语输出。'),
      ) +
        row(
          t('Language variants', '语言变体'),
          button('variants', t('Manage', '管理'), 'chevron-right'),
          variants.join(', ') || t('Automatic', '自动'),
        ) +
        row(
          t('Spoken language', '语音语言'),
          button(
            'goVoice',
            s.language
              ? new Intl.DisplayNames(locale(), { type: 'language' }).of(s.language)
              : t('Auto-detect', '自动检测'),
            'chevron-right',
          ),
        ),
    )
  );
}

function keyboardPanel() {
  const s = prefs(),
    d = current();
  return (
    shortcuts() +
    section(
      'keyboard',
      t('Fn & paste', 'Fn 与粘贴'),
      easy(
        'fnKey',
        t('Use Fn shortcuts', '使用 Fn 快捷键'),
        s.fnKey
          ? t('Fn, Fn + Left Shift, Fn + Space', 'Fn、Fn + 左 Shift、Fn + 空格')
          : t('Switch all three primary shortcuts together.', '同步切换三组主快捷键。'),
      ) +
        (s.fnKey && d.fnSwitchesInput
          ? row(
              t('Fn also switches input sources', 'Fn 同时在切换输入法'),
              button('keyboardSettings', t('Keyboard settings', '键盘设置'), 'chevron-right'),
              t(
                'Set the Globe key action to “Do Nothing” in macOS.',
                '在 macOS 中将地球键设为「不执行任何操作」。',
              ),
            )
          : '') +
        (s.fnKey && !d.fnActive
          ? row(t('Shortcut unavailable', '快捷键未生效'), button('retryFn', t('Try again', '重试')))
          : '') +
        easy(
          'autoPaste',
          t('Paste at cursor', '自动粘贴到光标处'),
          t('Keep your cursor in the original field until you finish.', '结束前请将光标保留在原输入框。'),
        ) +
        row(
          t('Paste last result', '粘贴上次结果'),
          `<button class="key-button" data-key="paste" data-index="-1" id="pasteShortcut">${formatKeys(s.pasteShortcut)}</button>`,
        ),
    )
  );
}

function accountPanel() {
  return (
    section(
      'key-round',
      t('Services', '服务连接'),
      row(
        t('Provider', '服务'),
        providerControl(),
        t('Voice · OpenAI API · ', '语音转录 · OpenAI API · ') + connectionStatus() + '\nChatGPT · ' + chatStatus(),
      ) +
        row(
          t('API credits', 'API 额度'),
          `<div class="link-group">${link('credits', t('Link plan', '关联订阅'))}${link('grants', t('Credits', '额度'))}${link('usage', t('Usage', '用量'))}</div>`,
          t('Usage follows your API organization.', '用量计入密钥所属的 API 组织。'),
        ),
    ) +
    section(
      'lock',
      t('Permissions', '权限'),
      row(t('Microphone', '麦克风'), permissionControl('microphone')) +
        row(
          t('Accessibility', '辅助功能'),
          permissionControl('accessibility'),
          t(
            'Paste at cursor, Fn shortcuts and optional screen context',
            '自动粘贴、Fn 快捷键和可选的屏幕上下文',
          ),
        ),
    ) +
    row(
      t('Set up Whisper', '设置 Whisper'),
      button('openSetup', t('Open guide', '打开向导'), 'chevron-right'),
    )
  );
}

function textModelOptions(apiList, qualityHelp) {
  const s = prefs(),
    d = current(),
    label = t('Text model', '文字模型');
  if (s.textProvider === 'api')
    return (
      row(
        t('Profile', '偏好'),
        select('quality', [
          ['ultra', t('Ultra', '极致')],
          ['fast', t('Fast', '快速')],
          ['accurate', t('Precise', '精准')],
        ]),
        qualityHelp,
      ) + row(label, select('apiTextModel', apiList))
    );
  if (s.textProvider === 'chatgpt' && d.session.sharing)
    return row(
      label,
      button(
        'chooseModel',
        s.textModelMode === 'manual'
          ? s.textModel
          : t('Automatic', '自动') + (s.textModel ? ' · ' + s.textModel : ''),
        'chevron-down',
      ),
    );
  if (textProviders[s.textProvider] && d.providerKeys?.[s.textProvider])
    return row(
      label,
      esc(textProviders[s.textProvider].label),
      t('OpenAI API handles transcription.', '语音仍由 OpenAI API 转录。'),
    );
  return row(
    s.textProvider === 'chatgpt' ? t('Sign in required', '请先登录') : t('API key required', '请先添加 API 密钥'),
    button('goAccount', t('Connect', '连接'), 'chevron-right'),
  );
}

function voicePanel() {
  const d = current(),
    s = prefs(),
    check = d.audioModelCheck || {};
  const asr = [
    ['auto', t('Automatic', '自动')],
    ...distinct([...audioModels, s.audioModel]),
  ];
  const apiList = [
    ['auto', t('Automatic', '自动')],
    ...distinct([...(check.textModels || []), ...apiModels, s.apiTextModel]).filter((x) => x !== 'auto'),
  ];
  const languageChoices = [
    ['', t('Auto-detect', '自动检测')],
    ...distinct([
      'zh',
      'en',
      'ja',
      'ko',
      'es',
      'fr',
      'de',
      'pt',
      'it',
      'nl',
      'ru',
      'hi',
      'ar',
      'vi',
      'th',
      'tr',
      'sv',
      'pl',
      'uk',
      'da',
      'id',
      'ms',
      'fa',
      'fi',
      'no',
      'he',
      'el',
      s.language,
    ]).map((c) => [c, new Intl.DisplayNames(locale(), { type: 'language' }).of(c)]),
  ];
  const last = check.lastCheckedAt
    ? new Date(check.lastCheckedAt).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' })
    : '';
  const streamMissing =
    s.liveAudio &&
    !check.error &&
    (s.streamModel === 'gpt-live-transcribe'
      ? check.liveAvailable === false
      : Array.isArray(check.available) && !check.available.includes(s.streamModel));
  const manual = s.apiTextModel !== 'auto';
  const editing = dictationEditing(s);
  const contextPaused = s.retentionDays === -1 || editing === 'off';
  const qualityHelp = manual
    ? t('Manual model selected.', '已手动固定模型。')
    : s.quality === 'ultra'
      ? t('Luna for short dictation, Sol for complex speech.', '短句优先 Luna，复杂语音优先 Sol。')
      : s.quality === 'fast'
        ? t('Prefer Luna.', '优先使用 Luna。')
        : t('Prefer Sol.', '优先使用 Sol。');
  return (
    section(
      'mic',
      t('Speech recognition', '语音识别'),
      row(t('Spoken language', '语音语言'), select('language', languageChoices)) +
        easy(
          'mixedLanguage',
          t('Chinese and English', '中英混合'),
          s.language ? t('Select Auto-detect to use both.', '切换到自动检测以使用双语识别。') : '',
          false,
          !!s.language,
        ) +
        easy(
          'mandarinReview',
          t('Check Mandarin locally', '本机复核普通话'),
          t('For dictations up to 30 seconds.', '仅复核 30 秒以内的听写。'),
          false,
          s.language ? s.language !== 'zh' : !s.mixedLanguage,
        ) +
        row(
          t('Transcription', '转录方式'),
          select(
            'delivery',
            [
              ['file', t('After recording', '录完再上传')],
              ['gpt-transcribe', t('Stream · Balanced', '边录边传 · 均衡')],
              ['gpt-live-transcribe', t('Stream · Fastest', '边录边传 · 最快')],
            ],
            s.liveAudio ? s.streamModel : 'file',
          ),
          s.liveAudio
            ? (s.streamModel === 'gpt-transcribe' ? '$0.0045' : '$0.017') +
                t('/min. Sent audio cannot be recalled.', '/分钟。已上传的音频无法撤回。') +
                (streamMissing
                  ? ' ' +
                    t(
                      'Missing from your model list. Recheck access or change mode.',
                      '列表中没有此模型，请重新检查权限或切换转录方式。',
                    )
                  : '')
            : t('Send audio only after you finish.', '结束后才发送音频。'),
        ) +
        row(
          t('File model', '文件转录模型'),
          select('fileModel', asr, s.audioModelMode === 'auto' ? 'auto' : s.audioModel),
          retires[s.audioModel]
            ? t('Retires on ', '下线日期 ') + retires[s.audioModel]
            : t('For recordings and retries.', '用于录音和重试。'),
        ) +
        row(
          t('Model updates', '模型更新'),
          button('checkAudioModels', t('Check now', '立即检查'), 'refresh-cw'),
          check.error
            ? t('Check failed. Current model retained.', '检查失败，已保留当前模型。')
            : last || t('Checks weekly.', '每周自动检查。'),
        ),
    ) +
    section(
      'sparkles',
      t('Text processing', '文字处理'),
      row(t('Provider', '服务'), providerControl()) +
        textModelOptions(apiList, qualityHelp) +
        row(
          t('Dictation editing', '听写整理'),
          select(
            'dictationEditing',
            [
              ['organize', t('Organize ideas', '系统整理')],
              ['light', t('Proofread only', '轻度校对')],
              ['off', t('Off', '关闭')],
            ],
            editing,
          ),
          editing === 'organize'
            ? t(
                'Keep your tone and paragraphs. Format explicit lists.',
                '保留语气和自然段，仅在明确列举时分点。',
              )
            : editing === 'light'
              ? t(
                  'Fix punctuation and stumbles while keeping the original order.',
                  '保留原句和语序，修正标点、口误及改口。',
                )
              : t('Skip the text model. Local corrections still apply.', '跳过文字模型，保留本机纠错。'),
        ) +
        easy(
          'dictationContext',
          t('Use dictation history', '参考听写历史'),
          contextPaused
            ? t('Paused. Requires saved history and dictation editing.', '已暂停。需要保留听写历史并开启听写整理。')
            : t(
                'Send only relevant excerpts of raw dictation from the past hour to the selected text model. With “Learn from edits” on, also send matching word corrections. Full edits, screen text and match logs stay on this Mac.',
                '仅向当前文字模型发送过去一小时内相关的原始听写片段。开启「从修订中学习」后，也会发送匹配的纠正词对。完整修改记录、屏幕文字和匹配日志仅留在本机。',
              ),
          false,
          contextPaused && !s.dictationContext,
        ),
    )
  );
}

function localEditHistory(s) {
  const disabled = s.retentionDays === -1;
  const note = s.dictationContext && s.learnCorrections
    ? t(
        ' Matching word corrections may go to the text model.',
        '匹配的纠正词对可能会发给文字模型。',
      )
    : '';
  return easy(
    'recordEdits',
    t('Local edit history', '本地修改记录'),
    disabled
      ? t('Requires saved history.', '需要保留听写历史。')
      : t(
          'In allowed apps, save full before and after text on this Mac for edits made within two minutes of insertion.',
          '在允许读取的应用中，将插入后两分钟内修改前后的全文保存在本机。',
        ) + note,
    false,
    disabled,
  );
}

function readingPanel(s) {
  const apps = s.visibleWordApps || [];
  const count = apps.filter((a) => a.enabled !== false).length;
  const paused = current().readingStatus === 'paused';
  const offline = current().readingStatus === 'unavailable';
  const available = current().accessibility;
  const canLearn = s.learnFrequentWords && s.retentionDays !== -1;
  const review = s.readingReviewUntil > 0;
  const end =
    review &&
    new Date(s.readingReviewUntil).toLocaleString(locale(), {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  const tip = !canLearn
    ? t('Requires saved history and frequent words.', '需要保留历史并开启常用词学习。')
    : !count
      ? t('Allow an app above to start.', '请先允许至少一个应用。')
      : review && Date.now() >= s.readingReviewUntil
        ? t(
            'Observation ended. Saved words are excluded from dictation.',
            '观察期已结束，已保存的阅读词汇不会用于听写。',
          )
        : review
          ? t(
              `Until ${end}, collect terms locally without changing dictation.`,
              `截至 ${end}，只在本机统计术语，不影响听写。`,
            )
          : t(
              'Learn repeated terms from visible text when the window changes.',
              '窗口变化时，从可见静态文字中学习重复出现的术语。',
            );
  const list = apps
    .map(
      (app, i) => `<div class="reader-row">
      <label for="reader-${i}" class="reader-app">${readerLabel(app)}</label>
      <input type="checkbox" role="switch" id="reader-${i}" data-reader="${i}" aria-label="${esc(t('Allow reading in ', '允许读取 ') + app.name)}" ${app.enabled !== false ? 'checked' : ''}>
      ${tool('x', t('Remove ', '移除 ') + app.name, `data-remove-reader="${i}"`)}
    </div>`,
    )
    .join('');
  return (
    section(
      'hard-drive',
      t('Local storage', '本机存储'),
      row(
        t('Keep history', '保留历史记录'),
        select('prefRetentionDays', retention(), s.retentionDays),
      ) +
        easy(
          'keepAudio',
          t('Save recordings', '保存录音'),
          s.retentionDays === -1
            ? t('History is off.', '历史记录已关闭。')
            : t('Removed with the corresponding transcript.', '与对应的历史记录一起删除。'),
          false,
          s.retentionDays === -1,
        ),
    ) +
    `<p class="reader-note">${t('Only enabled foreground apps can be read. Other apps still accept dictation.', '仅读取已允许的前台应用。其他应用仍可正常听写。')}</p>
    ${!available ? row(t('Reading paused', '读取已暂停'), permissionControl('accessibility'), t('Allow Accessibility on this Mac.', '请在系统设置中授予辅助功能权限。')) : ''}
    <section class="pref-group reader-group">
      <div class="reader-heading"><h3>${t('Applications', '应用')}<span>${t(`${count} allowed`, `已允许 ${count} 个`)}</span></h3>
      <div class="pref-value">${apps.length < 16 ? button('chooseReadingApp', t('Add apps', '添加应用'), 'plus') : esc(t('16 app limit', '已达 16 个应用上限'))}</div></div>
      ${list || `<p class="reader-empty">${t('No apps selected. Add an app to allow reading.', '当前不读取任何应用。添加应用后，可单独开关权限。')}</p>`}
    </section>` +
    section(
      'sliders-horizontal',
      t('What Whisper can read', '读取范围'),
      easy(
        'screenContext',
        t('Screen context', '听写上下文'),
        t(
          'Read nearby text once per dictation to match names and terms.',
          '听写时读取一次附近文字，辅助校正人名和术语。',
        ),
      ) +
        localEditHistory(s) +
        easy(
          'learnVisibleWords',
          t('Reading vocabulary', '阅读词汇'),
          tip,
          false,
          !canLearn || !apps.length,
        ) +
        (s.learnVisibleWords && (paused || offline)
          ? row(
              paused ? t('Paused until quit', '已暂停至退出') : t('Learning paused', '学习已暂停'),
              button('resumeReading', paused ? t('Resume', '继续') : t('Try again', '重试')),
            )
          : '') +
        (s.learnVisibleWords
          ? row(
              t('Reading data', '阅读数据'),
              button('clearReadingWords', t('Clear', '清除')),
              t(
                'App switches keep counts for up to 14 days. Turning off reading vocabulary clears all counts.',
                '关闭单个应用后，计数最多保留 14 天。关闭阅读词汇会清空所有计数。',
              ),
            )
          : ''),
    ) +
    `<p class="reader-note">${t('No screenshots. Screen text stays on this Mac. Selection commands and automatic spelling checks also respect app access.', '不截屏，屏幕文字仅在本机处理。选区指令和自动检查拼写也遵循以上权限。')}</p>`
  );
}

function personalPanel() {
  const s = prefs();
  return (
    section(
      'mic',
      t('Dictation', '听写'),
      easy(
        'screenContext',
        t('Use screen context', '使用屏幕上下文'),
        t(
          'Match names and terms locally in allowed apps.',
          '仅在已授权的应用内读取附近文字，在本机校正人名和术语。',
        ),
      ) +
        (s.screenContext && !current().accessibility
          ? row(
              t('Screen context paused', '屏幕上下文已暂停'),
              permissionControl('accessibility'),
              t('Allow Accessibility to resume.', '请允许辅助功能以恢复使用。'),
            )
          : ''),
    ) +
    section(
      'pen-line',
      t('Writing preferences', '写作偏好'),
      easy(
        'adaptToApp',
        t('Match the app', '按应用调整排版'),
        t(
          'Format locally when a saved style isn’t applied.',
          '未应用已保存的写法时，在本机按场景调整段落与列表。',
        ),
      ) +
        row(
          t('General style', '通用写法'),
          button('editStyle', t('Edit', '编辑'), 'pencil'),
          current().writingSummary?.title || t('Natural', '自然表达'),
        ) +
        row(
          t('App-specific styles', '按应用设置'),
          button('editAppStyles', t('Manage', '管理'), 'chevron-right'),
          current().writingSummary?.count
            ? t(`Customized apps · ${current().writingSummary.count}`, `${current().writingSummary.count} 个应用已单独设置`)
            : t('All apps follow General.', '所有应用均跟随通用写法。'),
        ),
    ) +
    section(
      'sparkles',
      t('Learning', '学习'),
      row(
        t('Personal memory', '个人记忆'),
        button('editMemory', t('Manage', '管理'), 'chevron-right'),
        t('Only on this Mac', '仅保存在本机') +
          (s.alwaysWords?.length
            ? ' · ' + t(`${s.alwaysWords.length} pinned`, `已固定 ${s.alwaysWords.length} 个词`)
            : ''),
      ) +
        easy(
          'learnFrequentWords',
          t('Learn frequent words', '学习常用词'),
          s.retentionDays === -1
            ? t('Requires saved history.', '需要保留听写历史。')
            : t('Prioritize recurring words in the same app.', '在同一应用中优先识别常用词。'),
          false,
          s.retentionDays === -1,
        ) +
        easy(
          'learnCorrections',
          t('Learn from edits', '从修订中学习'),
          s.dictationContext
            ? t(
                'Share matching word corrections from History with the text model. Also match corrections in “Local edit history” when enabled.',
                '向文字模型提供历史修订中匹配的纠正词对。开启「本地修改记录」后，也会从中匹配。',
              )
            : t('Use edits saved in History.', '使用你在历史记录中保存的修订。'),
        ) +
        localEditHistory(s) +
        easy(
          'autoAddWords',
          t('Auto-add words', '自动添加词条'),
          t(
            'Check your last insertion for spelling edits for 15 seconds and learn from corrections in History.',
            '在插入后 15 秒内检查该段拼写修正，也从历史修订中学习。',
          ),
        ) +
        row(t('Dictionary', '词典'), button('goDictionary', t('Open', '打开'), 'chevron-right')),
    ) +
    section(
      'lock',
      t('Access & storage', '读取与存储'),
      row(
        t('App permissions', '管理应用权限'),
        button('goAccess', t('Manage', '管理'), 'chevron-right'),
        t(
          'Choose apps for screen context, edits and reading vocabulary.',
          '选择允许读取听写上下文、修改记录和阅读词汇的应用。',
        ),
      ),
    )
  );
}
function information() {
  return (
    section(
      'book-open',
      t('Using Whisper', '使用 Whisper'),
      row(t('Setup guide', '配置向导'), button('openSetup', t('Open guide', '打开向导'), 'chevron-right')) +
      [
        [
          t('Speak into any text field', '在任意输入框中听写'),
          t(
            'Place the cursor, start dictation, then press the same shortcut again. Keep the field active for automatic paste.',
            '先定位光标，再按一次快捷键开始，第二次结束。保持输入框焦点即可自动粘贴。',
          ),
        ],
        [
          t('Translate as you speak', '边说边翻译'),
          t('Start translation and choose a language above the waveform.', '启动翻译，在波形上方选择语言。'),
        ],
        [
          t('Ask anything', '随心提问'),
          t(
            'Select a passage, then ask a question or describe how to edit it.',
            '选中文本后直接提问，或说出修改要求。',
          ),
        ],
        [
          t('Cancel or recover', '取消与恢复'),
          t(
            'Use Esc to cancel. Select Undo on the capsule to recover.',
            '按 Esc 取消。点击胶囊上的撤销即可恢复。',
          ),
        ],
        [
          t('Paste didn’t work?', '没有自动粘贴？'),
          t(
            'Check Accessibility in Connections. If the field changed, click Copy, then press ⌘V.',
            '在「连接与系统权限」中检查辅助功能。切换输入框后请先点复制，再按 ⌘V 粘贴。',
          ),
        ],
      ]
        .map(([a, b]) => `<details><summary>${a}${icon('chevron-down')}</summary><p>${b}</p></details>`)
        .join(''),
    ) +
    section(
      'info',
      t('About', '关于'),
      `<div class="about-hero" id="aboutWhisper"><img src="../resources/branding/WhisperDesk.png" alt=""><div><h2>Whisper</h2><p class="muted">${esc(t('Version', '版本'))} ${esc(current().version)}</p></div></div>` +
        row(t('Local data', '本地数据'), button('openFolder', t('Show in Finder', '在访达中显示'), 'folder')),
    )
  );
}

function memoryDialog(ctx) {
  const summary = current().personalMemory || { edits: 0, rules: [] };
  const labels = {
    space: t('Space between Chinese and English', '中英间留空格'),
    join: t('No mixed-language spaces', '中英间不留空格'),
    compact: t('No closing period', '省略句末句号'),
    period: t('Closing periods', '保留句末句号'),
    bullets: t('Bulleted lists', '项目符号列表'),
    lines: t('Plain lists', '分行列表'),
  };
  const habits = [
    ...(summary.acronyms ? [t('English acronyms', '英文缩写')] : []),
    ...summary.rules.map((id) => labels[id]).filter(Boolean),
  ];
  const count =
    summary.edits === 1 ? t('1 edit', '1 次修订') : t(`${summary.edits} edits`, `${summary.edits} 次修订`);
  dialog({
    title: t('Personal memory', '个人记忆'),
    className: 'memory-dialog',
    body: `<label for="alwaysWords">${t('Pinned names and terms', '固定人名和术语')}</label>
      <p class="muted" id="memoryTip">${t('Used in every app. Up to 8, one per line.', '在所有应用中使用，最多 8 个，每行一个。')}</p>
      <textarea id="alwaysWords" rows="4" maxlength="256" aria-describedby="memoryTip" autocomplete="off" spellcheck="false" placeholder="OpenAI&#10;Whisper">${esc((prefs().alwaysWords || []).join('\n'))}</textarea>
      <div class="memory-meta"><span>${t('Learned on this Mac', '本机学习')}</span><span class="muted">${esc(count)}</span></div>
      <p class="muted">${esc(habits.join(' · ') || t('Saved edits in History shape your spelling and formatting.', '根据历史记录中保存的修订学习拼写和格式。'))}</p>
      <div class="memory-local">${icon('lock')}${t('Pinned terms stay on this Mac.', '固定词条仅在本机使用。')}</div>`,
    actions: actions(t('Save', '保存')),
    focus: '#alwaysWords',
    complete: async () => {
      const raw = $('alwaysWords')
        .value.split(/[\r\n,，、]+/u)
        .map((s) => s.trim())
        .filter(Boolean);
      const data = personalInputs({ alwaysWords: raw });
      if (!data)
        throw Error(
          t(
            'Use up to 8 short terms (96 characters total). Leave out credentials and private details.',
            '最多 8 个短词，共 96 个字符。请勿填写密钥或个人联系方式。',
          ),
        );
      await ctx.save(data);
    },
  });
}

const panels = {
  settings: settingsPanel,
  keys: keyboardPanel,
  audio: audioPanel,
  models: voicePanel,
  personalization: personalPanel,
  access: () => readingPanel(prefs()),
  account: accountPanel,
  help: information,
};
const aliases = {
  basic: 'settings', voice: 'models', style: 'personalization', privacy: 'access', about: 'help',
};
const searchSelector = '.pref-group > h3, .pref-row .pref-copy strong, .reader-heading h3, summary, .about-hero h2';
const searchHints = {
  providerButton: 'openai api chatgpt deepseek google gemini byok login sign in key 订阅 登录 密钥 服务商',
  theme: 'dark light system dark mode 浅色 深色 跟随系统',
  delivery: 'stream latency fastest balanced live audio 上传 边录边传 延迟',
  targets: 'bilingual output 双语输出',
  prefRetentionDays: 'retention days 存储 保留时间',
};

// Collect visible setting labels only. Detached templates never attach microphone or account handlers.
function searchIndex(tabs) {
  const template = document.createElement('template');
  return tabs.flatMap(([id, glyph, title]) => {
    template.innerHTML = panels[id]();
    const labels = Array.from(template.content.querySelectorAll(searchSelector), (node, index) => {
      const label = node.textContent.trim();
      const control = node.closest('.pref-row')?.querySelector('input, select, button');
      const hint = searchHints[control?.id] || '';
      return { id, glyph, title, label, index, query: (label + ' ' + hint).toLowerCase() };
    });
    return [{ id, glyph, title, label: title, query: title.toLowerCase() }, ...labels];
  });
}

export function createPreferences(ctx) {
  const box = $('settings'),
    mic = microphoneTest();
  let listener,
    signature = '',
    opening = 0;
  function endCapture(notify = true) {
    if (!listener) return;
    const old = listener;
    listener = null;
    window.removeEventListener('keydown', old.handle, true);
    old.button.classList.remove('listening');
    old.button.innerHTML = old.html;
    old.button.onblur = null;
    if (notify) return api.captureShortcut(false).catch((e) => toast(message(e)));
  }
  async function capture(button, mode, index, changeScheme = false) {
    await endCapture();
    if (!button.isConnected) return;
    const existing = button.innerHTML;
    button.focus();
    let pending = true,
      ended = false;
    const handle = async (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (ended || event.repeat) return;
      const value = shortcutFromEvent(event);
      if (pending && value !== null) return;
      if (value === null) {
        ended = true;
        endCapture();
        return;
      }
      if (!value) {
        button.textContent =
          [
            event.ctrlKey ? 'Control' : '',
            event.altKey ? 'Option' : '',
            event.shiftKey ? 'Shift' : '',
            event.metaKey ? 'Command' : '',
          ]
            .filter(Boolean)
            .join(' + ') || t('Add a modifier', '请加修饰键');
        return;
      }
      ended = true;
      const patch = {};
      if (index < 0) patch[mode === 'paste' ? 'pasteShortcut' : modes[mode]] = value;
      else {
        patch.additionalShortcuts = structuredClone(prefs().additionalShortcuts);
        patch.additionalShortcuts[mode][index] = value;
      }
      if (changeScheme) patch.fnKey = false;
      await endCapture();
      await run(() => ctx.save(patch));
    };
    listener = { handle, button, html: existing };
    button.classList.add('listening');
    button.textContent = t('Press keys…', '请按下快捷键…');
    button.onblur = () => endCapture();
    window.addEventListener('keydown', handle, true);
    try {
      await api.captureShortcut(true);
      pending = false;
      if (!button.isConnected && listener?.button === button) endCapture();
    } catch (error) {
      endCapture(false);
      throw error;
    }
  }
  function chooseKeys(button, mode, index) {
    if (mode === 'paste' || index >= 0) return capture(button, mode, index);
    if (!prefs().fnKey) return capture(button, mode, index);
    const items = [
      { label: t('Use Fn shortcuts', '使用 Fn 快捷键'), checked: true },
      { label: t('Restore custom shortcuts', '恢复自定义快捷键'), action: () => ctx.save({ fnKey: false }) },
      {
        label: t('Record a custom shortcut', '录入自定义快捷键'),
        action: () => capture(button, mode, index, true),
      },
    ];
    if (!current().fnActive)
      items.unshift({ label: t('Try enabling Fn again', '重新启用 Fn'), action: () => api.retryFn() });
    menu(button, items);
  }
  function close() {
    endCapture();
    mic.stop();
    closeMenu();
    if (box.open) box.close();
  }
  function open(section = 'settings', matchIndex) {
    if ($('setupDialog').open) return;
    if ($('modal').open) {
      if ($('modal').hasAttribute('aria-busy'))
        $('modal').addEventListener('close', () => open(section, matchIndex), { once: true });
      return;
    }
    closeMenu();
    endCapture();
    const target = aliases[section] || section;
    model.preferences = Object.hasOwn(panels, target) ? target : 'settings';
    render(true);
    if (
      (model.preferences === 'account' || model.preferences === 'models') &&
      prefs().textProvider === 'chatgpt'
    )
      void run(
        () => api.loadChatSession(),
        () => toast(t('Couldn’t load your ChatGPT session. Please sign in again.', '未能读取 ChatGPT 登录状态，请重新登录。')),
      );
    if (!box.open) box.showModal();
    $('preferencesTitle').focus({ preventScroll: true });
    if (section !== 'about' && matchIndex == null) return;
    const match = section === 'about'
      ? $('aboutWhisper')
      : $('preferenceBody').querySelectorAll(searchSelector)[matchIndex];
    if (!match) return;
    const row = match.closest('.pref-row, details') || match;
    if (row.matches('details')) row.open = true;
    row.scrollIntoView({ block: 'center' });
    row.classList.add('pref-found');
    row.querySelector('button, input, select, summary')?.focus({ preventScroll: true });
  }
  function updated(language, difference) {
    refreshProvider();
    if (!box.open) return;
    if (active(current().status.phase)) mic.stop();
    if (language || difference || stamp() !== signature) render(false);
  }
  function stamp() {
    const d = current();
    return JSON.stringify([
      d.accessibility,
      d.microphone,
      d.hasKey,
      d.providerKeys,
      d.fnActive,
      d.fnSwitchesInput,
      d.audioModelCheck,
      d.session.status,
      d.session.sharing,
    ]);
  }
  function render(reset) {
    const previous = $('preferenceBody');
    const offset = reset ? 0 : previous?.scrollTop || 0;
    const query = reset ? '' : $('settingsSearch')?.value || '';
    const focused = box.contains(document.activeElement) ? document.activeElement.id : '';
    opening++;
    mic.stop();
    endCapture();
    closeMenu();
    const tabs = tabNames(),
      activeId = model.preferences;
    signature = stamp();
    const searchLabel = t('Search settings', '搜索设置');
    box.innerHTML = `<div class="pref-sidebar">
      <div class="pref-bar"><button id="closeSettings">${icon('chevron-left')}${t('Back', '返回')}</button></div>
      <h2>${t('Settings', '设置')}</h2>
      <label class="pref-search">${icon('search')}<input type="search" id="settingsSearch" autocomplete="off" placeholder="${searchLabel}" aria-label="${searchLabel}"></label>
      <nav aria-label="${t('Preferences', '偏好设置')}"></nav>
    </div><div class="pref-main"><div id="preferenceBody"><div class="pref-inside">
      <h2 id="preferencesTitle" tabindex="-1">${tabs.find(([id]) => id === activeId)[2]}</h2>
      ${panels[activeId]()}</div></div></div>`;
    const search = $('settingsSearch');
    const nav = box.querySelector('.pref-sidebar nav');
    let index;
    function filter() {
      const term = search.value.trim().toLowerCase();
      if (!term) {
        nav.innerHTML = tabs.map(([id, glyph, label]) =>
          `<button data-pref="${id}" aria-current="${activeId === id ? 'page' : 'false'}">${icon(glyph)}${label}</button>`,
        ).join('');
        nav.querySelector('[aria-current="page"]').scrollIntoView({ block: 'nearest' });
        return;
      }
      index ??= searchIndex(tabs);
      nav.innerHTML = index.filter((entry) => entry.query.includes(term)).map(({ id, glyph, title, label, index }) =>
        `<button data-pref="${id}" ${index == null ? '' : 'data-match="' + index + '"'}>${icon(glyph)}<span>${esc(label)}${index == null ? '' : '<small>' + esc(title) + '</small>'}</span></button>`,
      ).join('') || `<p class="muted" role="status">${t('No matching settings', '没有匹配的设置')}</p>`;
      nav.scrollTop = 0;
    }
    search.value = query;
    search.oninput = filter;
    filter();
    $('preferenceBody').scrollTop = offset;
    box.querySelectorAll('.pref-row').forEach((line) => {
      const control = line.querySelector('input,select');
      if (!control) return;
      control.setAttribute('aria-label', line.querySelector('strong').textContent);
      const description = line.querySelector('.pref-copy p');
      if (control.id && description) {
        description.id = control.id + '-description';
        control.setAttribute('aria-describedby', description.id);
      }
    });
    if (focused) $(focused)?.focus({ preventScroll: true });
    if (activeId === 'audio') mic.attach();
    if (activeId === 'models') {
      $('fileModel').dataset.tip = prefs().audioModel;
      if (prefs().liveAudio) $('delivery').dataset.tip = prefs().streamModel;
      $('mandarinReview').dataset.tip = t(
        'Uses installed speech files. Unclear cutoffs stay available to copy.',
        '使用本机语音模型。明显截断且听不清的短句仅供复制。',
      );
    }
    if (activeId === 'access') readerIcons(box.querySelectorAll('[data-reader-icon]'));
    connectHandlers(ctx, box);
  }

  const clickActions = {
    closeSettings: close,
    keyboardSettings: () => api.keyboardSettings(),
    retryFn: async () => {
      await api.retryFn();
      await ctx.refresh();
    },
    targets: () => editTargets(ctx),
    variants: () => editVariants(ctx),
    openSetup: () => {
      close();
      ctx.setup();
    },
    openFolder: () => api.folder(),
    providerButton: () => openProvider(ctx),
    goAccount: () => openProvider(ctx),
    goVoice: () => open('models'),
    goAccess: () => open('access'),
    goDictionary: () => {
      close();
      ctx.navigate('dictionary');
    },
    chooseReadingApp: () => readingAppPicker(ctx),
    async resumeReading() {
      if (!current().accessibility) return api.permission('accessibility');
      await api.resumeReading();
      await ctx.refresh();
    },
    clearReadingWords: () =>
      dialog({
        title: t('Clear reading data?', '清除阅读数据？'),
        body: `<p class="hint">${t('This clears reading counts and suggestions. Dictation history and saved words stay.', '将清除阅读计数和建议，保留听写历史与已保存的词条。')}</p>`,
        actions: actions(t('Clear', '清除'), true),
        complete: async () => {
          await api.clearReadingWords();
          await ctx.refresh();
          toast(t('Reading data cleared', '阅读数据已清除'));
        },
      }),
    editMemory: () => memoryDialog(ctx),
    editStyle: () => ctx.writing('general'),
    editAppStyles: () => ctx.writing(),
    async checkAudioModels(button) {
      if (!current().hasKey) {
        open('account');
        return;
      }
      button.disabled = true;
      try {
        const result = await api.checkAudioModels();
        await ctx.refresh();
        toast(
          result?.error
            ? t('Check failed. Current model retained.', '检查失败，已保留当前模型。')
            : t('Models checked', '已检查可用模型'),
        );
      } finally {
        button.disabled = false;
      }
    },
    async chooseModel(button) {
      const sign = opening;
      button.disabled = true;
      try {
        const models = await api.models().catch(() => {
          throw Error(t('Couldn’t load ChatGPT models. Try again.', '无法获取 ChatGPT 模型，请重试。'));
        });
        if (!box.open || sign !== opening) return;
        const s = prefs();
        menu(button, [
          {
            label: t('Automatic', '自动'),
            checked: s.textModelMode === 'lightweight',
            action: () => ctx.save({ textModelMode: 'lightweight', textModel: lightweightModel(models) }),
          },
          ...models.map((m) => ({
            label: m.name || m.displayName || m.slug,
            checked: s.textModelMode === 'manual' && m.slug === s.textModel,
            action: () => ctx.save({ textModel: m.slug, textModelMode: 'manual' }),
          })),
        ]);
      } finally {
        button.disabled = false;
      }
    },
  };
  box.onkeydown = (e) => {
    if (e.isComposing || e.defaultPrevented) return;
    const search = $('settingsSearch');
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      search.focus();
      search.select();
    } else if (e.target === search && e.key === 'Enter' && search.value.trim()) {
      e.preventDefault();
      box.querySelector('nav [data-pref]')?.click();
    } else if (e.key === 'Escape' && search.value) {
      e.preventDefault();
      search.value = '';
      search.oninput();
      search.focus();
    }
  };
  box.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b || b.closest('#menu') || b.disabled) return;
    const data = b.dataset;
    if (data.pref) return open(data.pref, data.match);
    if (data.key) return run(() => chooseKeys(b, data.key, Number(data.index)));
    if (data.addKey)
      return run(() => capture(b, data.addKey, prefs().additionalShortcuts[data.addKey].length));
    if (data.restoreKey)
      return run(() =>
        ctx.save({ removedShortcuts: prefs().removedShortcuts.filter((mode) => mode !== data.restoreKey) }),
      );
    if (data.removeReader !== undefined) {
      const app = prefs().visibleWordApps[Number(data.removeReader)];
      if (!app) return;
      return dialog({
        title: t(`Remove ${app.name}?`, `移除 ${app.name}？`),
        body: `<p class="hint">${t('This clears its reading counts. Turn off its switch to keep them.', '移除会清除该应用的阅读计数。只想暂停时，请关闭开关。')}</p>`,
        actions: actions(t('Remove', '移除'), true),
        complete: () =>
          ctx.save((s) => {
            const remaining = s.visibleWordApps.filter((a) => a.bundleId !== app.bundleId);
            return { visibleWordApps: remaining, ...(!remaining.length ? { learnVisibleWords: false } : {}) };
          }),
      });
    }
    if (data.removeShortcut) {
      if (Number(data.index) < 0)
        return run(() => ctx.save({ removedShortcuts: [...prefs().removedShortcuts, data.removeShortcut] }));
      const additionalShortcuts = structuredClone(prefs().additionalShortcuts);
      additionalShortcuts[data.removeShortcut].splice(Number(data.index), 1);
      return run(() => ctx.save({ additionalShortcuts }));
    }
    if (Object.hasOwn(clickActions, b.id)) run(() => clickActions[b.id](b));
  };
  box.onchange = (e) => {
    const field = e.target,
      key = field.dataset.setting;
    if (field.dataset.reader !== undefined) {
      const { bundleId } = prefs().visibleWordApps[Number(field.dataset.reader)];
      const enabled = field.checked;
      field.disabled = true;
      return run(async () => {
        try {
          await ctx.save((s) => ({
            visibleWordApps: s.visibleWordApps.map((a) => (a.bundleId === bundleId ? { ...a, enabled } : a)),
          }));
        } finally {
          if (box.open && field.isConnected) render(false);
        }
      });
    }
    if (!key) return;
    if (key === 'prefRetentionDays') return retentionChange(ctx, Number(field.value));
    let value = field.type === 'checkbox' ? field.checked : field.value;
    if (field.hasAttribute('data-invert')) value = !value;
    let patch = { [key]: value };
    if (key === 'dictationEditing')
      patch = value === 'off' ? { cleanup: false } : { cleanup: true, cleanupLevel: value };
    if (key === 'delivery')
      patch = value === 'file' ? { liveAudio: false } : { liveAudio: true, streamModel: value };
    if (key === 'fileModel')
      patch = value === 'auto' ? { audioModelMode: 'auto' } : { audioModelMode: 'manual', audioModel: value };
    if (key === 'learnFrequentWords' && !value) patch.learnVisibleWords = false;
    if (
      ['learnVisibleWords', 'screenContext', 'recordEdits', 'fnKey'].includes(key) &&
      value &&
      !current().accessibility
    ) {
      field.checked = false;
      const hint =
        key === 'fnKey'
          ? t(
              'Enable Whisper under Privacy & Security → Accessibility, then turn on Fn shortcuts.',
              '请在隐私与安全性 → 辅助功能中允许 Whisper，再打开 Fn 快捷键。',
            )
          : key === 'screenContext'
            ? t(
                'Allow Whisper in Accessibility, then turn on screen context here.',
                '请先在辅助功能中允许 Whisper，再回到此处开启屏幕上下文。',
              )
            : t(
                'Allow Whisper in Accessibility, then enable learning here.',
                '请先在辅助功能中允许 Whisper，再回到此处开启学习。',
              );
      dialog({
        title: t('Allow Accessibility', '允许辅助功能'),
        body: `<p class="hint">${hint}</p>`,
        actions: actions(t('Open settings', '打开系统设置')),
        complete: () => api.permission('accessibility'),
      });
      return;
    }
    field.disabled = true;
    run(async () => {
      try {
        await ctx.save(patch);
      } catch (error) {
        if (box.open) render(false);
        throw error;
      } finally {
        if (field.isConnected) field.disabled = false;
      }
    });
  };
  window.addEventListener('blur', () => endCapture());
  dismissOnBackdrop(box, close);
  box.addEventListener('close', () => {
    if (!box.open) {
      endCapture();
      mic.stop();
      box.replaceChildren();
    }
  });
  return { open, updated, endCapture, close };
}
