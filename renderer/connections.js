import {
  $, api, t, current, prefs, esc, icon, actions, dialog, confirmChange, toast, run, opts,
} from './ui.js';
import { textProviders } from '../src/text-providers.mjs';

const vendors = { api: 'OpenAI', deepseek: textProviders.deepseek.name, gemini: textProviders.gemini.name };
const subscription = () => t('ChatGPT subscription', 'ChatGPT 订阅');
const providerName = (id) =>
  id === 'chatgpt' ? subscription() : id === 'api' ? 'OpenAI API' : vendors[id];
const connected = (id) =>
  id === 'chatgpt' ? current().session.sharing
    : id === 'api' ? current().hasKey : !!current().providerKeys?.[id];

export function connectionStatus() {
  return current().hasKey ? t('Connected', '已连接') : t('API key required', '需要 API Key');
}
export function chatStatus() {
  const s = current().session;
  if (s.sharing) return t('Signed in', '已登录');
  if (s.status === 'connecting') return t('Connecting…', '正在连接…');
  return s.status === 'reauth_required' ? t('Sign in again', '请重新登录') : t('Signed out', '未登录');
}
function activeProvider() {
  const id = prefs().textProvider;
  if (connected(id)) return providerName(id);
  if (id === 'chatgpt') return t('Sign in again', '重新登录');
  return id === 'api' ? t('Choose method', '选择连接方式') : vendors[id] + t(' · Add key', ' · 添加密钥');
}
export function providerControl() {
  return `<button type="button" class="provider-button" id="providerButton" aria-haspopup="dialog">${activeProvider()}${icon('chevron-right')}</button>`;
}

// Browser authorization is optional. Opening a settings page must not start it.
let signInAttempt;
async function signIn(ctx) {
  if (signInAttempt || current().session.status === 'connecting') return;
  const attempt = (signInAttempt = {});
  refreshProvider();
  try {
    const session = await api.loadChatSession();
    if (signInAttempt !== attempt || session.status === 'connecting') return;
    if (!session.sharing) await api.signIn();
    if (signInAttempt !== attempt) return;
    await ctx.refresh();
    if (signInAttempt === attempt && connected('chatgpt'))
      toast(t('Signed in to ChatGPT', '已登录 ChatGPT'));
  } catch {
    if (signInAttempt === attempt) toast(t('Couldn’t sign in. Please try again.', '登录未完成，请重试。'));
  } finally {
    if (signInAttempt === attempt) signInAttempt = null;
    refreshProvider();
  }
}
async function cancelSignIn(ctx) {
  signInAttempt = null;
  try {
    await api.cancelSignIn();
    await ctx.refresh();
  } catch {
    toast(t('Couldn’t cancel sign-in. Please try again.', '未能取消登录，请重试。'));
  } finally {
    refreshProvider();
  }
}

async function saveKey(ctx, id, value) {
  try {
    if (id === 'api') await api.saveKey(value);
    else await api.saveProviderKey(id, value);
  } catch (error) {
    // Never copy provider or secure-storage error details into the UI.
    if (/Finish recording|结束录音/i.test(error?.message))
      throw Error(t('Finish recording first.', '请先结束录音。'));
    if (/required model|所需模型/.test(error?.message))
      throw Error(t('This key cannot access the selected model.', '此密钥没有所选模型的访问权限。'));
    if (/quota|检查额度/.test(error?.message))
      throw Error(t('Check your quota or retry later.', '请检查额度或稍后重试。'));
    if (/permissions|密钥和权限|provider and API key|服务商与 API/.test(error?.message))
      throw Error(t('Check the provider, key and API permissions.', '请检查服务商、密钥和 API 权限。'));
    throw Error(value
      ? t('Couldn’t connect. Check your API key and network, then try again.', '连接失败，请检查 API Key 和网络后重试。')
      : t('Couldn’t disconnect this API key. Please try again.', '未能断开 API Key，请重试。'));
  }
  await ctx.refresh();
  toast(value ? t('Connected to ', '已连接 ') + vendors[id] : t('API key disconnected', '已断开 API Key'));
}

function removeConnection(ctx, id) {
  const chat = id === 'chatgpt';
  const effect = id === 'api' ? t('Transcription and audio retries will pause.', '语音转录和录音重试将暂停。')
    : prefs().textProvider === id
      ? t('Text processing will pause until you reconnect or choose another provider.', '文字处理将暂停，直到你重新连接或选择其他服务。')
      : t('Your current text provider will stay the same.', '当前文字服务保持不变。');
  confirmChange(
    chat ? t('Sign out of ChatGPT?', '退出 ChatGPT？')
      : t(`Disconnect the ${vendors[id]} API key?`, `断开 ${vendors[id]} API Key？`),
    effect, chat ? t('Sign out', '退出登录') : t('Disconnect', '断开'),
    async () => {
      if (!chat) return saveKey(ctx, id, '');
      try {
        await api.disconnect();
      } catch {
        throw Error(t('Couldn’t sign out. Try again.', '未能退出登录，请重试。'));
      }
      await ctx.refresh();
    },
  );
}

function keyEditor(ctx, initial) {
  let id = initial, editing = !connected(id);
  const input = () => `<input id="newKey" required maxlength="1000" autocapitalize="none"
    autocomplete="off" type="password" spellcheck="false" placeholder="${vendors[id]} API Key" aria-label="${vendors[id]} API Key">`;
  const render = () => {
    const form = $('modalForm');
    const submit = form.querySelector('button[type=submit]');
    const description = id === 'api'
      ? t('Transcription, audio retries and optional text processing.', '用于语音转录和录音重试，也可处理文字。')
      : t('Text processing only. Speech still needs an OpenAI API key.', '仅处理文字。语音转录仍需 OpenAI API Key。');
    $('keyOptions').innerHTML = `<p class="muted">${description}</p>
      ${editing ? input() : `<div class="provider-saved"><span>${icon('check')}${t('Connected', '已连接')}</span>
        <button type="button" class="secondary" id="editKey">${t('Replace key', '更换密钥')}</button>
        <button type="button" class="danger" id="removeKey">${t('Disconnect', '断开')}</button></div>`}`;
    $('modalError').hidden = true;
    submit.hidden = !editing;
    submit.disabled = true;
    form.querySelector('[data-cancel]').textContent = editing ? t('Cancel', '取消') : t('Done', '完成');
    if (editing) {
      const field = $('newKey');
      field.oninput = () => (submit.disabled = !field.value.trim());
      field.focus();
    } else {
      $('editKey').onclick = () => { editing = true; render(); };
      $('removeKey').onclick = () => removeConnection(ctx, id);
    }
  };
  dialog({
    title: t('Bring Your Own Key', '自带 API Key'),
    className: 'provider-key',
    body: `<label class="provider-vendor">${t('Provider', '服务商')}
      <span class="select"><select id="providerVendor">${opts(Object.entries(vendors), id)}</select>${icon('chevron-down')}</span></label>
      <div id="keyOptions"></div>`,
    actions: `<button type="button" class="push" id="getKey">${t('Get API key', '获取 API Key')}${icon('external-link')}</button>${actions(t('Connect', '连接'))}`,
    focus: editing ? '#newKey' : '#providerVendor',
    mount() {
      const select = $('providerVendor');
      select.onchange = () => {
        // Replace the input when changing providers. A key must never move between services.
        id = select.value;
        editing = !connected(id);
        render();
      };
      $('getKey').onclick = () => run(() => api.setupLink(id === 'api' ? 'keys' : id + 'Keys'));
      render();
    },
    complete: async (form) => {
      const field = form.querySelector('#newKey'), vendor = form.querySelector('#providerVendor');
      const submit = form.querySelector('[type=submit]');
      if (!field?.value.trim()) return false;
      vendor.disabled = field.disabled = true;
      submit.textContent = t('Connecting…', '正在连接…');
      try {
        await saveKey(ctx, id, field.value.trim());
        field.value = '';
      } finally {
        vendor.disabled = field.disabled = false;
        submit.textContent = t('Connect', '连接');
      }
    },
  });
}

function chooseText(ctx, id) {
  const name = providerName(id);
  dialog({
    title: t(`Use ${name} for text?`, `使用 ${name} 处理文字？`),
    body: `<p class="detail">${id === 'chatgpt'
      ? t('Editing, translation and answers will use your subscription.', '整理文字、翻译和提问将使用你的订阅。')
      : t(`Editing, translation and answers will be sent to ${vendors[id]} and billed by API usage.`,
          `整理文字、翻译和提问将发送至 ${vendors[id]}，按 API 用量计费。`)}</p>
      ${prefs().dictationContext && prefs().cleanup && prefs().retentionDays !== -1 ?
        '<p class="key-help muted">' + t('Dictation history is on. Matching excerpts may also be sent.',
          '已开启「参考听写历史」，匹配的历史片段也可能发送给该服务。') + '</p>' : ''}
      <p class="key-help muted">${t('Transcription and audio retries still use OpenAI API.', '语音转录和录音重试仍使用 OpenAI API。')}</p>`,
    actions: actions(t('Switch', '切换')),
    complete: async () => {
      if (!connected(id)) throw Error(t('Reconnect this provider first.', '请先重新连接该服务。'));
      if (id === 'chatgpt' && !prefs().textModel) {
        try {
          await api.models();
        } catch {
          throw Error(t('Couldn’t load ChatGPT models. Try again.', '无法获取 ChatGPT 模型，请重试。'));
        }
      }
      await ctx.save({ textProvider: id });
      toast(t('Text provider changed', '已切换文字服务'));
    },
  });
}

// Only the overview subscribes to state changes. A child form owns its draft until closed.
let updateOverview;
export function refreshProvider() {
  updateOverview?.();
}
export function openProvider(ctx) {
  const box = $('modal');
  const owner = $('setupDialog').open ? $('setupDialog') : $('settings');
  let expanded = '';
  function child(show) {
    updateOverview = null;
    show();
    box.addEventListener('close', () => {
      if (!box.open && owner.open) overview();
    }, { once: true });
  }
  function overview() {
    dialog({
      title: t('Provider', '服务提供方'),
      body: '<div id="providerBody"></div>',
      className: 'provider-overview',
      wide: true,
      mount() {
        const body = $('providerBody');
        let previous = '';
        function update() {
          if (!body.isConnected || !box.open) return;
          const chat = connected('chatgpt'), waiting = !chat && (signInAttempt || current().session.status === 'connecting');
          const keys = Object.keys(vendors).filter(connected);
          const state = JSON.stringify([chat, !!waiting, chatStatus(), keys, prefs().textProvider, expanded]);
          if (previous === state) return;
          previous = state;
          const focused = body.contains(document.activeElement) ? document.activeElement.id : '';
          const method = (glyph, label, detail, status, id, action) =>
            `<div class="provider-method"><span class="provider-symbol">${icon(glyph)}</span>
            <div class="provider-info"><h3>${label}</h3><p>${detail}</p>${status ? `<small>${icon('check')}${status}</small>` : ''}</div>
            <button type="button" class="provider-button" id="${id}">${action}${icon('chevron-right')}</button></div>`;
          const route = (title, label, id) =>
            `<button type="button" class="provider-route" id="${id}">${title}<span>${label}${icon('chevron-right')}</span></button>`;
          const choices = ['chatgpt', ...Object.keys(vendors)].map((id) => {
            const using = connected(id) && prefs().textProvider === id;
            const action = using ? icon('check') + t('In use', '使用中') : connected(id) ? t('Switch', '切换') :
              id === 'chatgpt' ? t('Sign in', '登录') : t('Add key', '添加密钥');
            return `<button type="button" data-provider="${id}" ${using || (id === 'chatgpt' && waiting) ? 'disabled' : ''}>
              ${providerName(id)}<span>${action}</span></button>`;
          }).join('');
          const sessionHint = current().sessionOnly
            ? t('Connections last until you quit on this Mac.', '这台 Mac 上的连接仅保留到退出应用。') : '';
          body.innerHTML = `<h4>${t('Connection methods', '连接方式')}</h4>
            ${method('circle-user-round', subscription(),
              waiting ? t('Complete sign-in in your browser.', '请在浏览器中完成登录。')
                : t('Use your plan for text. Speech still requires an OpenAI API key.', '用订阅处理文字。语音转录仍需 OpenAI API Key。'),
              chat ? chatStatus() : '', chat ? 'providerChat' : waiting ? 'providerCancelSignIn' : 'providerSignIn',
              chat ? t('Manage', '管理') : waiting ? t('Cancel', '取消') : current().session.status === 'reauth_required' ? chatStatus() : t('Sign in', '登录'))}
            ${chat && expanded === 'chat' ? `<div class="provider-options">
              ${prefs().textProvider !== 'chatgpt' ? `<button type="button" data-provider="chatgpt">${t('Use for text', '用于文字处理')}${icon('chevron-right')}</button>` : ''}
              <button type="button" class="danger" id="disconnect">${t('Sign out', '退出登录')}</button></div>` : ''}
            ${method('key-round', t('Bring Your Own Key', '自带 API Key'),
              t('OpenAI for speech and text. DeepSeek and Google Gemini for text only.', 'OpenAI 支持语音和文字。DeepSeek、Google Gemini 仅处理文字。'),
              keys.map(id => vendors[id]).join(' · '), 'providerApi', keys.length ? t('Manage', '管理') : t('Add key', '添加密钥'))}
            <h4>${t('In use', '当前使用')}</h4>
            ${route(t('Speech recognition', '语音转录'), connected('api') ? 'OpenAI API' : connectionStatus(), 'providerSpeech')}
            ${route(t('Text processing', '文字处理'), activeProvider(), 'providerText')}
            ${expanded === 'text' ? `<div class="provider-options">${choices}</div>` : ''}
            <p class="provider-note">${icon('info')}${t('Signing in or adding a key won’t switch your text provider.', '登录或添加密钥不会切换当前文字服务。')} ${sessionHint}</p>`;
          const toggle = (section) => {
            expanded = expanded === section ? '' : section;
            update();
            if (expanded) body.querySelector('.provider-options')?.scrollIntoView({ block: 'nearest' });
          };
          const vendor = prefs().textProvider;
          const edit = (id) => child(() => keyEditor(ctx, id));
          const handlers = {
            providerApi: () => edit(Object.hasOwn(vendors, vendor) && connected('api') ? vendor : 'api'),
            providerSpeech: () => edit('api'),
            providerSignIn: () => signIn(ctx),
            providerCancelSignIn: () => cancelSignIn(ctx),
            providerChat: () => toggle('chat'),
            disconnect: () => {
              expanded = '';
              child(() => removeConnection(ctx, 'chatgpt'));
            },
            providerText: () => toggle('text'),
          };
          for (const [id, action] of Object.entries(handlers)) {
            const button = body.querySelector('#' + id);
            if (button) button.onclick = action;
          }
          $('providerText').setAttribute('aria-expanded', expanded === 'text');
          $('providerChat')?.setAttribute('aria-expanded', expanded === 'chat');
          body.querySelectorAll('[data-provider]').forEach((button) => {
            const id = button.dataset.provider;
            button.onclick = () => {
              if (!connected(id)) return id === 'chatgpt' ? signIn(ctx) : edit(id);
              expanded = '';
              child(() => chooseText(ctx, id));
            };
          });
          if (focused) $(focused)?.focus({ preventScroll: true });
        }
        updateOverview = update;
        update();
        box.addEventListener('close', () => {
          if (updateOverview === update) updateOverview = null;
        }, { once: true });
      },
    });
  }
  overview();
}
export function connectHandlers(ctx, host) {
  host
    .querySelectorAll('[data-link]')
    .forEach((button) => (button.onclick = () => run(() => api.setupLink(button.dataset.link))));
  host.querySelectorAll('[data-grant]').forEach(
    (button) =>
      (button.onclick = () =>
        run(async () => {
          button.disabled = true;
          try {
            await api.permission(button.dataset.grant);
            await ctx.refresh();
          } finally {
            if (button.isConnected) button.disabled = false;
          }
        })),
  );
}
export function permissionControl(kind) {
  const ok = kind === 'microphone' ? current().microphone === 'granted' : current().accessibility;
  return ok
    ? `<span class="granted">${icon('check')}${t('Allowed', '已允许')}</span>`
    : `<button class="secondary" data-grant="${kind}">${t('Allow', '允许')}</button>`;
}
export function link(kind, label) {
  return `<button class="link" data-link="${kind}">${esc(label)}${icon('external-link')}</button>`;
}
