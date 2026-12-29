const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('pengtechBrowser', {
  getState: () => ipcRenderer.invoke('browser:get-state'),
  setEditMode: enabled => ipcRenderer.send('browser:set-edit-mode', enabled),
  resize: payload => ipcRenderer.send('browser:resize', payload)
});
