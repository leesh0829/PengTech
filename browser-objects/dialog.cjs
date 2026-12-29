const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { normalizeUrl } = require('./model.cjs');

function promptBrowserObject(electron, { icon, parent, initial = null }) {
  const { BrowserWindow, ipcMain } = electron;
  const channel = `pengtech-form-${randomUUID()}`;
  const title = initial ? '브라우저 오브젝트 수정' : '브라우저 오브젝트 추가';
  const window = new BrowserWindow({ width: 620, height: 380, resizable: false,
    minimizable: false, maximizable: false, autoHideMenuBar: true, title, icon,
    ...(parent && !parent.isDestroyed() ? { parent, modal: true } : {}), backgroundColor: '#181818',
    webPreferences: { preload: path.join(__dirname, 'form-preload.cjs'), sandbox: true,
      nodeIntegration: false, contextIsolation: true, additionalArguments: [`--pengtech-form=${channel}`] } });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  return new Promise((resolve, reject) => {
    let settled = false;
    const trusted = event => event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame;
    const finish = (answer, error = null) => {
      if (settled) return;
      settled = true;
      ipcMain.removeListener(channel, submit);
      ipcMain.removeListener(channel + ':ready', ready);
      ipcMain.removeListener(channel + ':cancel', cancel);
      if (error) reject(error); else resolve(answer);
    };
    const ready = event => { if (trusted(event)) window.webContents.send(channel + ':initial', { title, name: initial?.name || '', url: initial?.url || '' }); };
    const cancel = event => { if (trusted(event)) { finish(null); window.close(); } };
    const submit = (event, value) => {
      if (!trusted(event)) return;
      try {
        if (!value || typeof value.name !== 'string' || value.name.trim().length > 120) throw new Error('이름은 120자 이내로 입력해 주세요.');
        const url = normalizeUrl(value.url);
        finish({ name: value.name.trim() || new URL(url).hostname, url });
        window.close();
      } catch { window.webContents.send(channel + ':error', '이름과 올바른 http/https 링크를 확인해 주세요.'); }
    };
    ipcMain.on(channel, submit); ipcMain.on(channel + ':ready', ready); ipcMain.on(channel + ':cancel', cancel);
    window.on('closed', () => finish(null));
    window.loadFile(path.join(__dirname, 'form.html')).catch(error => { finish(null, error); if (!window.isDestroyed()) window.close(); });
  });
}
module.exports = { promptBrowserObject };
