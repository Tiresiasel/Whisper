// Only locally recognized applications receive a built-in style. Never put a
// window title, domain, workspace name or unrecognized app name in model input.
const targets = {
  chat: [
    'com.tencent.xinwechat',
    'com.tencent.wechat',
    'com.tencent.qq',
    'com.apple.ichat',
    'com.apple.messages',
    'net.whatsapp.whatsapp',
    'net.whatsapp.whatsapp-desktop',
    'ru.keepcoder.telegram',
    'org.telegram.desktop',
    'org.whispersystems.signal-desktop',
    'com.hnc.discord',
    'wechat',
    '微信',
    'qq',
    'telegram',
    'whatsapp',
    'messages',
    '信息',
    'signal',
    'discord',
  ],
  work: [
    'com.tinyspeck.slackmacgap',
    'com.microsoft.teams',
    'com.microsoft.teams2',
    'com.tencent.weworkmac',
    'com.bytedance.studentdesktop',
    'com.electron.lark',
    'com.electron.lark.suite',
    'com.alibaba.dingtalkmac',
    'slack',
    'microsoft teams',
    'teams',
    'feishu',
    '飞书',
    '钉钉',
    'dingtalk',
    'lark',
    '企业微信',
    'wecom',
  ],
  email: [
    'com.apple.mail',
    'com.microsoft.outlook',
    'com.readdle.smartemail-mac',
    'com.superhuman.mail',
    'org.mozilla.thunderbird',
    'mail',
    '邮件',
    'outlook',
    'microsoft outlook',
    'spark',
    'thunderbird',
    'superhuman',
  ],
  notes: [
    'com.apple.notes',
    'md.obsidian',
    'notion.id',
    'com.microsoft.onenote.mac',
    'net.shinyfrog.bear',
    'notes',
    '备忘录',
    'obsidian',
    'notion',
    'bear',
    'onenote',
  ],
  document: [
    'com.apple.iwork.pages',
    'com.microsoft.word',
    'com.apple.textedit',
    'org.libreoffice.script',
    'pages',
    'microsoft word',
    'word',
    'textedit',
    'overleaf',
  ],
  assistant: [
    'com.openai.chat',
    'com.openai.codex',
    'com.anthropic.claudefordesktop',
    'chatgpt',
    'claude',
    'codex',
  ],
  code: [
    'com.microsoft.vscode',
    'com.microsoft.vscodeinsiders',
    'com.todesktop.230313mzl4w4u92',
    'com.apple.dt.xcode',
    'com.googlecode.iterm2',
    'com.apple.terminal',
    'dev.zed.zed',
    'org.rstudio.rstudio',
    'cursor',
    'visual studio code',
    'terminal',
    'iterm2',
    'zed',
    'xcode',
    'rstudio',
  ],
};
const byApp = new Map(Object.entries(targets).flatMap(([kind, names]) => names.map((name) => [name, kind])));
const browsers = new Set([
  'com.apple.safari',
  'com.apple.safaritechnologypreview',
  'com.google.chrome',
  'com.google.chrome.canary',
  'company.thebrowser.browser',
  'org.mozilla.firefox',
  'com.brave.browser',
  'com.microsoft.edgemac',
  'com.vivaldi.vivaldi',
  'com.operasoftware.opera',
  'app.zen-browser.zen',
]);
const sites = new Map(
  Object.entries({
    gmail: 'email',
    outlook: 'email',
    slack: 'work',
    teams: 'work',
    whatsapp: 'chat',
    telegram: 'chat',
    discord: 'chat',
    docs: 'document',
    notion: 'notes',
    overleaf: 'document',
    chatgpt: 'assistant',
    claude: 'assistant',
  }),
);
function appID(context) {
  return context.bundleId?.toLowerCase() || '';
}
export function vocabularyScope(context = {}) {
  const id = appID(context);
  if (!id) return '';
  if (!browsers.has(id)) return id;
  return sites.has(context.webApp) ? id + '/' + context.webApp : '';
}
export function writingContext(context = {}) {
  const id = appID(context);
  if (browsers.has(id)) return sites.get(context.webApp) || 'neutral';
  return byApp.get(id) || byApp.get(context.appName?.trim().toLowerCase()) || 'neutral';
}
