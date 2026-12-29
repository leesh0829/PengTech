const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { BrowserObjectStore } = require('../browser-objects/model.cjs');
const { BrowserObjectController } = require('../browser-objects/controller.cjs');

class Contents extends EventEmitter {
  constructor() {
    super(); this.mainFrame = {}; this.sent = []; this.url = '';
    this.session = { setPermissionCheckHandler: fn => { this.checkPermission = fn; },
      setPermissionRequestHandler: fn => { this.requestPermission = fn; } };
  }
  setWindowOpenHandler(fn) { this.openHandler = fn; }
  async insertCSS(css) { this.css = css; }
  async executeJavaScript(script) { this.script = script; if (this.scriptRunner) return this.scriptRunner(script); }
  send(channel, state) { this.sent.push({ channel, state }); }
  reloadIgnoringCache() { this.emit('did-finish-load'); }
}
class Window extends EventEmitter {
  static windows = [];
  static fromWebContents(contents) { return this.windows.find(w => w.webContents === contents && !w.destroyed) || null; }
  constructor(options) {
    super(); this.options = options; this.webContents = new Contents(); this.destroyed = false; this.visible = true;
    this.bounds = { x: options.x || 0, y: options.y || 0, width: options.width, height: options.height };
    Window.windows.push(this);
  }
  isDestroyed() { return this.destroyed; }
  isVisible() { return this.visible; }
  setMenuBarVisibility() {}
  setAlwaysOnTop(enabled) { this.onTop = enabled; }
  setIgnoreMouseEvents(enabled) { this.ignore = enabled; }
  setTitle(title) { this.title = title; }
  getBounds() { return { ...this.bounds }; }
  setBounds(bounds) {
    const before = this.bounds; this.bounds = { ...bounds };
    if (before.x !== bounds.x || before.y !== bounds.y) this.emit('move');
    if (before.width !== bounds.width || before.height !== bounds.height) this.emit('resize');
  }
  show() { this.visible = true; }
  hide() { this.visible = false; }
  focus() { this.emit('focus'); }
  async loadURL(url) { this.webContents.url = url; this.webContents.emit('did-finish-load'); }
  async loadFile(file) { this.file = file; if (Window.loadFileFailure) throw new Error('synthetic form load failure'); }
  close() { let prevented = false; this.emit('close', { preventDefault() { prevented = true; } }); if (!prevented) this.destroy(); }
  destroy() { if (this.destroyed) return; this.destroyed = true; this.emit('closed'); }
}
function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pengtech-browser-controller-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const store = new BrowserObjectStore(path.join(directory, 'browser-objects.json'));
  const ipcMain = new EventEmitter(); ipcMain.handlers = new Map();
  ipcMain.handle = (name, fn) => ipcMain.handlers.set(name, fn);
  ipcMain.removeHandler = name => ipcMain.handlers.delete(name);
  const external = [], errors = [];
  const electron = { BrowserWindow: Window, ipcMain, Menu: { buildFromTemplate: template => ({ template, popup() {} }) },
    dialog: { showErrorBox: (...args) => errors.push(args), showMessageBox: async () => ({ response: 0 }) },
    shell: { openExternal: url => external.push(url) } };
  const controller = new BrowserObjectController({ electron, store, icon: '/fixture/icon.ico', onChange() {}, quit() {} });
  t.after(() => controller.dispose());
  return { controller, store, ipcMain, external, errors };
}
const event = window => ({ sender: window.webContents, senderFrame: window.webContents.mainFrame });

test('browser objects create independent secure transparent windows and preserve the other object on edit', async t => {
  const { controller, store } = fixture(t);
  const first = controller.add({ name: 'Heart', url: 'https://example.invalid/heart', bounds: { x: 0, y: 0, width: 200, height: 80 } });
  const second = controller.add({ name: 'Clock', url: 'https://example.invalid/clock', bounds: { x: 300, y: 0, width: 200, height: 80 } });
  await Promise.all([controller.whenLoaded(first.id), controller.whenLoaded(second.id)]);
  const a = controller.window(first.id), b = controller.window(second.id);
  assert.notEqual(a.options.webPreferences.partition, b.options.webPreferences.partition);
  assert.match(a.options.webPreferences.partition, /^persist:pengtech-browser-/);
  assert.equal(a.options.transparent, true); assert.equal(a.options.backgroundColor, '#00000000');
  assert.equal(a.options.frame, false); assert.equal(a.options.webPreferences.webSecurity, true);
  assert.equal(a.options.webPreferences.sandbox, true); assert.equal(a.options.webPreferences.nodeIntegration, false);
  assert.equal(a.options.webPreferences.contextIsolation, true);
  assert.equal(a.webContents.checkPermission(null, 'media', 'https://example.invalid'), false);
  controller.update(first.id, { name: 'Pulse', url: 'https://example.invalid/changed', editMode: false });
  await controller.whenLoaded(first.id);
  assert.equal(a.webContents.url, 'https://example.invalid/changed'); assert.equal(a.ignore, true);
  assert.deepEqual(store.get(second.id), second);
  assert.equal(controller.windowAtPoint({ x: 350, y: 10 }), second.id);
  assert.equal(controller.windowAtPoint({ x: 250, y: 10 }), null);
});

test('renderer IPC is bound to its managed main frame and never exposes another private URL', async t => {
  const { controller, store, ipcMain } = fixture(t);
  const first = controller.add({ name: 'One', url: 'https://example.invalid/one' });
  const second = controller.add({ name: 'Two', url: 'https://example.invalid/private-other' });
  await Promise.all([controller.whenLoaded(first.id), controller.whenLoaded(second.id)]);
  const a = controller.window(first.id), b = controller.window(second.id);
  const handler = ipcMain.handlers.get('browser:get-state');
  assert.deepEqual(handler(event(a)), first);
  assert.equal(JSON.stringify(handler(event(a))).includes('private-other'), false);
  ipcMain.emit('browser:set-edit-mode', event(a), false);
  assert.equal(store.get(first.id).editMode, false); assert.equal(store.get(second.id).editMode, true);
  const unmanaged = new Window({ width: 100, height: 100 });
  assert.equal(handler(event(unmanaged)), null);
  ipcMain.emit('browser:set-edit-mode', event(unmanaged), false);
  ipcMain.emit('browser:set-edit-mode', { sender: b.webContents, senderFrame: {} }, false);
  assert.equal(store.get(second.id).editMode, true);
  const before = store.get(first.id);
  ipcMain.emit('browser:resize', event(a), { dx: NaN });
  assert.deepEqual(store.get(first.id), before);
  unmanaged.destroy();
});

test('hiding, showing, resizing and removing windows persist only the intended object', async t => {
  const { controller, store } = fixture(t);
  const first = controller.add({ name: 'One', url: 'https://example.invalid/one' });
  const second = controller.add({ name: 'Two', url: 'https://example.invalid/two' });
  await Promise.all([controller.whenLoaded(first.id), controller.whenLoaded(second.id)]);
  const a = controller.window(first.id), b = controller.window(second.id);
  a.setBounds({ x: 80, y: 90, width: 250, height: 60 });
  assert.deepEqual(store.get(first.id).bounds, { x: 80, y: 90, width: 250, height: 60 });
  a.close(); assert.equal(a.isDestroyed(), false); assert.equal(a.isVisible(), false);
  assert.equal(store.get(first.id).visible, false);
  controller.show(first.id); assert.equal(a.isVisible(), true); assert.equal(store.get(first.id).visible, true);
  controller.remove(first.id); assert.equal(a.isDestroyed(), true); assert.equal(store.get(first.id), null);
  assert.equal(b.isDestroyed(), false); assert.deepEqual(store.get(second.id), second);
});

test('app shutdown keeps saved visible state and object definitions for the next launch', async t => {
  const { controller, store } = fixture(t);
  const first = controller.add({ name: 'One', url: 'https://example.invalid/one' });
  await controller.whenLoaded(first.id);
  controller.prepareForQuit(); controller.window(first.id).close();
  assert.equal(store.get(first.id).visible, true);
  controller.dispose();
  assert.deepEqual(new BrowserObjectStore(store.file).list(), [first]);
});

test('popups and non-web navigation cannot escape a generic browser object', async t => {
  const { controller, external } = fixture(t);
  const object = controller.add({ name: 'One', url: 'https://example.invalid/widget' });
  await controller.whenLoaded(object.id);
  const window = controller.window(object.id);
  assert.deepEqual(window.webContents.openHandler({ url: 'https://example.invalid/popup' }), { action: 'deny' });
  assert.deepEqual(external, []);
  let blocked = false;
  window.webContents.emit('will-navigate', { preventDefault() { blocked = true; } }, 'file:///secret');
  assert.equal(blocked, true);
  assert.equal(window.webContents.script.includes('Discord'), false);
});


test('the local editing form rejects other senders and invalid links without discarding the form', async t => {
  const { ipcMain, controller, store } = fixture(t);
  const { promptBrowserObject } = require('../browser-objects/dialog.cjs');
  const result = promptBrowserObject(controller.electron, { icon: '/fixture/icon.ico' });
  const form = Window.windows.at(-1);
  const channel = form.options.webPreferences.additionalArguments[0].slice('--pengtech-form='.length);
  const stranger = new Window({ width: 100, height: 100 });
  ipcMain.emit(channel, event(stranger), { name: 'Wrong', url: 'https://example.invalid/wrong' });
  assert.equal(form.isDestroyed(), false);
  ipcMain.emit(channel, event(form), { name: 'Bad', url: 'javascript:alert(1)' });
  assert.equal(form.isDestroyed(), false);
  assert.equal(form.webContents.sent.at(-1).channel, channel + ':error');
  ipcMain.emit(channel, event(form), { name: 'Heart', url: 'https://example.invalid/heart' });
  assert.deepEqual(await result, { name: 'Heart', url: 'https://example.invalid/heart' });
  assert.equal(form.isDestroyed(), true);
  assert.equal(ipcMain.listenerCount(channel), 0);
  assert.deepEqual(store.list(), []);
  stranger.destroy();
});

test('a form resource load failure is reported instead of silently appearing as cancellation', async t => {
  const { controller } = fixture(t);
  const { promptBrowserObject } = require('../browser-objects/dialog.cjs');
  Window.loadFileFailure = true;
  try {
    await assert.rejects(promptBrowserObject(controller.electron, { icon: '/fixture/icon.ico' }), /synthetic form load failure/);
  } finally { Window.loadFileFailure = false; }
});


test('a continuous resize gesture survives the main-process bounds updates until pointer release', async t => {
  const { controller, store, ipcMain } = fixture(t);
  const object = controller.add({ name: 'Heart', url: 'https://example.invalid/widget', bounds: { x: 0, y: 0, width: 200, height: 80 } });
  const window = controller.window(object.id);
  const { overlayDom } = require('./overlay-dom.cjs');
  const dom = overlayDom({ resize: payload => ipcMain.emit('browser:resize', event(window), payload),
    setEditMode: enabled => ipcMain.emit('browser:set-edit-mode', event(window), enabled) });
  window.webContents.scriptRunner = dom.execute;
  await controller.whenLoaded(object.id);
  const root = dom.document.getElementById('pengtech-browser-controls');
  const handle = root.children.find(child => child.style.cssText.includes('right:0;bottom:0;'));
  assert(handle);
  dom.pointer(handle, 'pointerdown');
  dom.pointer(dom.window, 'pointermove', 10, 10);
  await new Promise(resolve => setImmediate(resolve));
  dom.pointer(dom.window, 'pointermove', 20, 20);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(store.get(object.id).bounds, { x: 0, y: 0, width: 220, height: 100 });
  dom.pointer(dom.window, 'pointerup', 20, 20);
  dom.pointer(dom.window, 'pointermove', 30, 30);
  assert.equal(store.get(object.id).bounds.width, 220);
});


test('resize-only native geometry changes persist across reopen without requiring a moved or resized event', async t => {
  const { controller, store } = fixture(t);
  const first = controller.add({ name: 'One', url: 'https://example.invalid/one' });
  const second = controller.add({ name: 'Two', url: 'https://example.invalid/two' });
  await Promise.all([controller.whenLoaded(first.id), controller.whenLoaded(second.id)]);
  const window = controller.window(first.id);
  const expected = { ...window.getBounds(), width: 260, height: 100 };
  window.setBounds(expected);
  assert.deepEqual(new BrowserObjectStore(store.file).get(first.id).bounds, expected);
  assert.deepEqual(store.get(second.id), second);
});
