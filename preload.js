const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('fugiOverlay', {
  getState: () => ipcRenderer.invoke('app:get-state'),
  dragWindow: (delta) => ipcRenderer.send('window:drag', delta),
  resizeWindow: (delta) => ipcRenderer.send('window:resize', delta),
  setEditMode: (enabled) => ipcRenderer.send('app:set-edit-mode', enabled),
  openDashboard: () => ipcRenderer.send('app:open-dashboard'),
  refreshDiagnostics: () => ipcRenderer.invoke('app:refresh-diagnostics'),
  onStateChanged: (callback) => {
    ipcRenderer.on('app:state-changed', (_event, state) => callback(state));
  }
});
