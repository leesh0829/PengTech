const { contextBridge, ipcRenderer } = require('electron');
const argument = process.argv.find(value => value.startsWith('--pengtech-form='));
const channel = argument?.slice('--pengtech-form='.length);
if (channel && /^pengtech-form-[a-f0-9-]{36}$/.test(channel)) {
  contextBridge.exposeInMainWorld('browserForm', {
    ready: () => ipcRenderer.send(channel + ':ready'),
    submit: value => ipcRenderer.send(channel, value),
    cancel: () => ipcRenderer.send(channel + ':cancel'),
    onInitial: callback => ipcRenderer.on(channel + ':initial', (_event, data) => callback(data)),
    onError: callback => ipcRenderer.on(channel + ':error', (_event, message) => callback(message))
  });
}
