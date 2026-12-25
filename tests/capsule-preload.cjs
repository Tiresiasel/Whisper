const { contextBridge, ipcRenderer } = require('electron');
const api = Object.fromEntries(
  [
    'record',
    'stop',
    'cancel',
    'dismiss',
    'show',
    'recorderLanguages',
    'capsuleLayout',
    'cancelledAudio',
    'undoCancel',
    'copy',
    'audio',
    'recordError',
  ].map((name) => [name, (...args) => ipcRenderer.invoke('capsule-test', name, args)]),
);
api.started = (id) => ipcRenderer.send('capsule-started', id);
api.pcm = (id, chunk) => ipcRenderer.send('capsule-frame', id, chunk.byteLength);
api.onEvent = (cb) => {
  ipcRenderer.on('app:event', (_e, data) => cb(data));
  return () => {};
};
contextBridge.exposeInMainWorld('desk', api);
