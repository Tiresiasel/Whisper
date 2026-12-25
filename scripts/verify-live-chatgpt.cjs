// User-authorized live check through the same encrypted official SDK profile.
if (!process.argv.includes('--run')) {
  console.error('Explicit --run required.');
  process.exit(2);
}
const { app, safeStorage } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
app.setName('WhisperDesk');
app.setPath('userData', path.join(os.tmpdir(), 'whisperdesk-chatgpt-check-' + process.pid));
app.whenReady().then(async () => {
  const report = {
    checkedAt: new Date().toISOString(),
    kind: 'real ChatGPT token-sharing text cleanup; no personal text',
  };
  try {
    const root = path.join(os.homedir(), 'Library/Application Support/WhisperDesk');
    const { createChatGPT } = await import('@siwc/local');
    const chat = createChatGPT({
      appName: 'WhisperDesk',
      appId: 'whisperdesk',
      redirectPort: 0,
      sendHostId: false,
      storageDir: path.join(root, 'chatgpt'),
      credentialEncryption: {
        id: 'electron-safe-storage-v1',
        isAvailable: () => safeStorage.isEncryptionAvailable(),
        encrypt: (s) => safeStorage.encryptString(s),
        decrypt: (b) => safeStorage.decryptString(Buffer.from(b)),
      },
    });
    const session = await chat.getSession();
    report.sessionStatus = session.status;
    report.sharing = session.sharing;
    if (!session.sharing) throw Error('ChatGPT token sharing is not connected yet.');
    const models = await chat.listModels();
    report.availableModelCount = models.length;
    const { lightweightModel } = await import('../src/settings.mjs');
    const model = lightweightModel(models);
    if (!model) throw Error('No model available.');
    report.model = model;
    const result = await chat.streamResponse({
      model,
      instructions:
        'Remove speech fillers and add punctuation. Preserve the meaning. Return only the cleaned sentence.',
      input: 'Um, please send the report, uh, tomorrow morning.',
      signal: AbortSignal.timeout(120000),
    });
    report.text = result.text;
    report.passed =
      /report/i.test(result.text) &&
      /tomorrow morning/i.test(result.text) &&
      !/(\bum\b|\buh\b)/i.test(result.text);
  } catch (e) {
    report.passed = false;
    report.error = 'Synthetic ChatGPT check failed.';
  }
  console.log(JSON.stringify(report));
  app.exit(report.passed ? 0 : 1);
});
