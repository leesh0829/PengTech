const path = require('node:path');
const { normalizeUrl, resizeBounds } = require('./model.cjs');
const { buildBrowserOverlay } = require('./overlay.cjs');
const { promptBrowserObject } = require('./dialog.cjs');

class BrowserObjectController {
  constructor({ electron, store, icon, onChange = () => {}, quit = () => {} }) {
    this.electron = electron; this.store = store; this.icon = icon; this.onChange = onChange; this.quit = quit;
    this.windows = new Map(); this.quitting = false; this.disposed = false;
    this.ipcListeners = [];
    const owner = event => {
      const window = electron.BrowserWindow.fromWebContents(event.sender);
      if (!window || window.isDestroyed() || event.senderFrame !== window.webContents.mainFrame) return null;
      return [...this.windows].find(([, entry]) => entry.window === window)?.[0] || null;
    };
    electron.ipcMain.handle('browser:get-state', event => { const id = owner(event); return id ? store.get(id) : null; });
    const listen = (channel, action) => {
      const listener = (event, value) => { const id = owner(event); if (id) { try { action(id, value); } catch {} } };
      electron.ipcMain.on(channel, listener); this.ipcListeners.push([channel, listener]);
    };
    listen('browser:set-edit-mode', (id, value) => { if (typeof value === 'boolean') this.update(id, { editMode: value }); });
    listen('browser:resize', (id, value) => {
      const object = store.get(id);
      if (object?.editMode) this.update(id, { bounds: resizeBounds(this.window(id).getBounds(), value) });
    });
  }
  safe(action) {
    try { Promise.resolve(action()).catch(error => this.error(error)); }
    catch (error) { this.error(error); }
  }
  error(error) { if (!this.quitting) this.electron.dialog.showErrorBox('브라우저 오브젝트', error.message); }
  changed() { if (!this.quitting) this.onChange(); }
  window(id) { return this.windows.get(id)?.window || null; }
  whenLoaded(id) { return this.windows.get(id)?.ready || Promise.resolve(false); }
  openAll() { for (const object of this.store.list()) if (object.visible) this.safe(() => this.create(object.id)); }
  add(spec) { const object = this.store.add(spec); if (object.visible) this.create(object.id); this.changed(); return object; }
  async promptAdd(parent = null) {
    const answer = await promptBrowserObject(this.electron, { icon: this.icon, parent });
    if (answer && !this.quitting) return this.add(answer);
    return null;
  }
  async promptEdit(id) {
    const object = this.store.get(id); if (!object) return;
    const answer = await promptBrowserObject(this.electron, { icon: this.icon, parent: this.window(id), initial: object });
    if (answer && !this.quitting && this.store.get(id)) this.update(id, answer);
  }
  create(id) {
    const existing = this.window(id); if (existing && !existing.isDestroyed()) return existing;
    const object = this.store.get(id); if (!object) return null;
    const window = new this.electron.BrowserWindow({ ...object.bounds, minWidth: 80, minHeight: 40,
      frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
      resizable: true, movable: true, alwaysOnTop: object.alwaysOnTop, icon: this.icon, autoHideMenuBar: true,
      webPreferences: { preload: path.join(__dirname, 'preload.cjs'), partition: `persist:pengtech-browser-${id}`,
        nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
        allowRunningInsecureContent: false, backgroundThrottling: false } });
    const entry = { window, ready: Promise.resolve(false) }; this.windows.set(id, entry);
    window.setMenuBarVisibility(false); window.setTitle(object.name);
    window.webContents.session.setPermissionCheckHandler(() => false);
    window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event, url) => { try { normalizeUrl(url); } catch { event.preventDefault(); } });
    window.webContents.on('page-title-updated', event => event.preventDefault());
    window.webContents.on('context-menu', () => this.popup(id));
    window.webContents.on('did-finish-load', () => { void this.inject(id); });
    const remember = () => {
      if (!this.quitting && this.store.get(id)) this.safe(() => { this.store.update(id, { bounds: window.getBounds() }); });
    };
    // Also track programmatic/OS geometry changes; `resized` is manual-only on Windows.
    window.on('move', remember); window.on('resize', remember);
    window.on('close', event => { if (!this.quitting && this.store.get(id)) { event.preventDefault(); this.safe(() => this.hide(id)); } });
    window.on('closed', () => { if (this.windows.get(id)?.window === window) this.windows.delete(id); this.changed(); });
    this.apply(id); this.load(id, object.url);
    return window;
  }
  load(id, url) {
    const entry = this.windows.get(id); if (!entry) return;
    entry.ready = entry.window.loadURL(url).then(() => this.inject(id)).then(() => true).catch(() => false);
  }
  async inject(id) {
    const window = this.window(id), object = this.store.get(id);
    if (!window || window.isDestroyed() || !object) return;
    try {
      await window.webContents.insertCSS('html,body{background:transparent!important}body{margin:0!important}');
      if (!window.isDestroyed() && this.store.get(id)) await window.webContents.executeJavaScript(buildBrowserOverlay(this.store.get(id)), true);
    } catch { /* Navigation or a closing page may interrupt injection. */ }
  }
  apply(id) {
    const window = this.window(id), object = this.store.get(id);
    if (!window || window.isDestroyed() || !object) return;
    window.setTitle(object.name); window.setAlwaysOnTop(object.alwaysOnTop, 'screen-saver');
    window.setIgnoreMouseEvents(object.clickThrough && !object.editMode, { forward: true });
  }
  update(id, patch) {
    const previous = this.store.get(id), next = this.store.update(id, patch);
    const window = this.window(id);
    if (window && !window.isDestroyed()) {
      if (patch.bounds) window.setBounds(next.bounds);
      this.apply(id);
      if (next.url !== previous.url) this.load(id, next.url);
      else if (next.name !== previous.name || next.editMode !== previous.editMode) void this.inject(id);
    }
    this.changed(); return next;
  }
  show(id) {
    this.store.update(id, { visible: true });
    const window = this.create(id); if (window) { window.show(); window.focus(); } this.changed();
  }
  hide(id) {
    this.store.update(id, { visible: false }); const window = this.window(id);
    if (window && !window.isDestroyed()) window.hide(); this.changed();
  }
  showAll() { for (const object of this.store.list()) this.show(object.id); }
  remove(id) {
    const removed = this.store.remove(id), window = this.window(id);
    this.windows.delete(id); if (window && !window.isDestroyed()) window.destroy(); this.changed(); return removed;
  }
  controls(id) {
    const object = this.store.get(id); if (!object) return [];
    return [
      { label: object.visible ? '숨기기' : '표시', click: () => this.safe(() => object.visible ? this.hide(id) : this.show(id)) },
      { label: '이름·링크 수정...', click: () => this.safe(() => this.promptEdit(id)) },
      { label: '크기·위치 조정', type: 'checkbox', checked: object.editMode, click: item => this.safe(() => this.update(id, { editMode: item.checked })) },
      { label: '클릭 통과', type: 'checkbox', checked: object.clickThrough, click: item => this.safe(() => this.update(id, { clickThrough: item.checked })) },
      { label: '항상 위', type: 'checkbox', checked: object.alwaysOnTop, click: item => this.safe(() => this.update(id, { alwaysOnTop: item.checked })) },
      { label: '크기·위치 초기화', click: () => this.safe(() => this.update(id, { bounds: { x: 160, y: 160, width: 360, height: 160 } })) },
      { label: '새로고침', click: () => this.safe(() => { this.show(id); this.window(id)?.webContents.reloadIgnoringCache(); }) },
      { label: '외부 브라우저에서 열기', click: () => this.safe(() => this.electron.shell.openExternal(normalizeUrl(this.store.get(id).url))) },
      { label: '오브젝트 삭제...', click: () => this.safe(async () => {
        const answer = await this.electron.dialog.showMessageBox({ type: 'question', message: `“${object.name}” 오브젝트를 삭제할까요?`, buttons: ['삭제', '취소'], defaultId: 1, cancelId: 1 });
        if (answer.response === 0) this.remove(id);
      }) }
    ];
  }
  managementTemplate() {
    const objects = this.store.list();
    return [
      { label: '브라우저 오브젝트 추가...', click: () => this.safe(() => this.promptAdd()) },
      { label: '브라우저 오브젝트', submenu: objects.length ? objects.map(object => ({ label: object.name, submenu: this.controls(object.id) })) : [{ label: '등록된 오브젝트 없음', enabled: false }] },
      { label: '브라우저 오브젝트 모두 표시', enabled: objects.length > 0, click: () => this.safe(() => this.showAll()) }
    ];
  }
  popup(id, point = {}) {
    const window = this.window(id); if (!window || window.isDestroyed()) return;
    this.electron.Menu.buildFromTemplate([...this.controls(id), { type: 'separator' }, ...this.managementTemplate(),
      { type: 'separator' }, { label: 'PengTech 종료', click: this.quit }]).popup({ window, ...point });
  }
  windowAtPoint({ x, y }) {
    for (const [id, { window }] of [...this.windows].reverse()) {
      if (window.isDestroyed() || !window.isVisible()) continue;
      const b = window.getBounds(); if (x >= b.x && x < b.x+b.width && y >= b.y && y < b.y+b.height) return id;
    }
    return null;
  }
  prepareForQuit() { this.quitting = true; }
  dispose() {
    if (this.disposed) return;
    this.disposed = true; this.prepareForQuit();
    for (const [channel, listener] of this.ipcListeners) this.electron.ipcMain.removeListener(channel, listener);
    this.electron.ipcMain.removeHandler('browser:get-state');
    for (const { window } of this.windows.values()) if (!window.isDestroyed()) window.destroy();
    this.windows.clear();
  }
}
module.exports = { BrowserObjectController };
