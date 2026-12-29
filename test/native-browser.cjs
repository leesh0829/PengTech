const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const traceFile = process.env.PENGTECH_NATIVE_TRACE;
const trace = (stage, extra = {}) => { if (traceFile) fs.writeFileSync(traceFile, JSON.stringify({ stage, argv: process.argv, ...extra }, null, 2)); };
trace('node-entry');
const { app, BrowserWindow, Menu, dialog, session } = require('electron');
trace('electron-api');
if (process.argv.includes('--host-probe')) {
  app.disableHardwareAcceleration();
  app.setPath('userData', path.dirname(traceFile));
  const deadline = setTimeout(() => { trace('host-timeout'); app.exit(1); }, 15000);
  app.whenReady().then(() => { trace('host-ready'); console.log('PASS: native Electron host reaches app readiness.'); clearTimeout(deadline); app.quit(); });
} else {
// Windows Electron rejects arguments after a URL; keep the fixture URL last.
const [directory, packaged, phase, base] = process.argv.slice(2);
if (process.platform !== 'win32' || !directory || !packaged || !base?.startsWith('http://127.0.0.1:')) throw new Error('Owned Windows browser fixture arguments required.');
trace('fixture-arguments');
app.disableHardwareAcceleration();
app.setName('PengTech native browser fixture');
app.setPath('userData', directory);
trace('fixture-profile');
const file = path.join(directory, 'browser-objects.json');
const legacyFile = path.join(directory, 'fugitech-window-state.json');
const heartId = '00000000-0000-0000-0000-000000000001';
const clockId = '00000000-0000-0000-0000-000000000002';
const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
if (phase === '1') {
  const object = (id, name, route, x) => ({ id, name, url: base+route,
    bounds: { x, y: 100, width: 260, height: 120 }, editMode: true, clickThrough: true, alwaysOnTop: true, visible: true });
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, objects: [object(heartId, 'Fixture heart', '/one', 60), object(clockId, 'Fixture clock', '/two', 400)] }));
  fs.writeFileSync(legacyFile, JSON.stringify({ url: base+'/legacy', bounds: { x: 720, y: 100, width: 420, height: 420 }, editMode: false, clickThrough: false, alwaysOnTop: true }));
}
const templates = [];
const buildMenu = Menu.buildFromTemplate;
Menu.buildFromTemplate = function (template) { templates.push(template); return buildMenu.call(this, template); };
let deleteApproved = false;
const ask = dialog.showMessageBox;
dialog.showMessageBox = function (...args) {
  const options = args.at(-1);
  if (deleteApproved && options?.type === 'question' && options?.message?.includes('Fixture clock')) return Promise.resolve({ response: 0 });
  return ask.apply(this, args);
};
dialog.showErrorBox = (title, message) => { throw new Error(`${title}: ${message}`); };
const deadline = setTimeout(() => { console.error('Native fixture deadline exceeded.'); app.exit(1); }, 40000);
process.on('uncaughtException', error => { console.error(error); app.exit(1); });
process.on('unhandledRejection', error => { console.error(error); app.exit(1); });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(predicate, message) {
  for (let n=0;n<240;n++) { const result = await predicate(); if (result) return result; await sleep(50); }
  throw new Error(message);
}
function browser(route) { return BrowserWindow.getAllWindows().find(window => !window.isDestroyed() && window.webContents.getURL() === base+route); }
function controls(name) {
  const template = [...templates].reverse().find(items => items.some(item => item.label === '브라우저 오브젝트'));
  assert(template, 'Actual main-process tray controls were not constructed.');
  const objects = template.find(item => item.label === '브라우저 오브젝트').submenu;
  const object = objects.find(item => item.label === name);
  assert(object, `Missing object menu: ${name}`); return object.submenu;
}
function click(name, label, value) {
  const item = controls(name).find(item => item.label === label); assert(item, `Missing control: ${label}`);
  item.click(value);
}
async function ready(window) {
  await waitFor(() => !window.webContents.isLoading(), 'Widget did not finish loading.');
  return waitFor(async () => window.webContents.executeJavaScript("typeof window.pengtechBrowser === 'object' && document.body && document.getElementById('pulse')?.textContent === '72'"), 'Packaged browser preload/widget did not load.');
}
app.whenReady().then(async () => {
  // Load the real packaged main process, not a test implementation or source substitute.
  trace('before-packaged-main');
  require(path.join(packaged, 'main.js'));
  trace('packaged-main-required');
  if (phase === '1') {
    const heart = await waitFor(() => browser('/one'), 'First independent browser window was not created.');
    const clock = await waitFor(() => browser('/two'), 'Second independent browser window was not created.');
    await ready(heart); await ready(clock);
    assert.notEqual(heart.webContents.session, session.defaultSession);
    assert.notEqual(heart.webContents.session, clock.webContents.session);
    const state = await heart.webContents.executeJavaScript('window.pengtechBrowser.getState()');
    assert.equal(state.id, heartId); assert.equal(JSON.stringify(state).includes('/two'), false);
    await waitFor(async () => (await heart.webContents.executeJavaScript("getComputedStyle(document.body).backgroundColor")) === 'rgba(0, 0, 0, 0)', 'Widget background is not transparent.');
    assert.equal(await heart.webContents.executeJavaScript("document.body.textContent.includes('Discord')"), false);
    assert.equal(heart.isVisible(), true);
    const beforeResize = heart.getBounds();
    await heart.webContents.executeJavaScript(`(() => {
      const root = document.getElementById('pengtech-browser-controls');
      const handle = [...root.children].find(child => child.style.cursor === 'nwse-resize' && child.style.right === '0px' && child.style.bottom === '0px');
      if (!handle) throw new Error('Missing actual resize handle');
      handle.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,screenX:100,screenY:100}));
      window.dispatchEvent(new PointerEvent('pointermove',{screenX:110,screenY:110}));
    })()`);
    await waitFor(() => read().objects.find(object => object.id === heartId).bounds.width === beforeResize.width+10, 'First pointer resize was not persisted.');
    await sleep(100);
    await heart.webContents.executeJavaScript("window.dispatchEvent(new PointerEvent('pointermove',{screenX:120,screenY:120}))");
    await waitFor(() => read().objects.find(object => object.id === heartId).bounds.width === beforeResize.width+20, 'Continuous resize gesture was terminated after its first movement.');
    await heart.webContents.executeJavaScript("window.dispatchEvent(new PointerEvent('pointerup',{screenX:120,screenY:120}));window.dispatchEvent(new PointerEvent('pointermove',{screenX:130,screenY:130}));");
    await sleep(100);
    assert.equal(heart.getBounds().width, beforeResize.width+20);

    await waitFor(() => browser('/legacy'), 'Existing Reactive window did not initialize without Discord.');
    session.defaultSession.webRequest.onBeforeRequest({ urls: [base+'/*'] }, (_details, callback) => callback({ cancel: true }));
    const outsider = new BrowserWindow({ show: false, width: 200, height: 100,
      webPreferences: { preload: path.join(packaged, 'browser-objects/preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
    await assert.rejects(outsider.loadURL(base+'/blocked-control'));
    await outsider.loadURL('data:text/html,<p>unmanaged</p>');
    assert.equal(await outsider.webContents.executeJavaScript('window.pengtechBrowser.getState()'), null);
    await outsider.webContents.executeJavaScript('window.pengtechBrowser.setEditMode(false)');
    assert.equal(read().objects.find(object => object.id === heartId).editMode, true);
    outsider.destroy();
    click('Fixture heart', '이름·링크 수정...');
    const form = await waitFor(() => BrowserWindow.getAllWindows().find(window => window.webContents.getURL().endsWith('/browser-objects/form.html')), 'Local editing form did not open.');
    await waitFor(async () => !form.webContents.isLoading() && await form.webContents.executeJavaScript(`document.getElementById('url')?.value === ${JSON.stringify(base+'/one')}`), 'Editing form preload/initial state did not load.');
    await form.webContents.executeJavaScript(`document.getElementById('name').value='Edited heart'; document.getElementById('url').value=${JSON.stringify(base+'/changed')}; document.getElementById('form').requestSubmit();`);
    await waitFor(() => form.isDestroyed(), 'Validated form did not close.');
    await waitFor(() => heart.webContents.getURL() === base+'/changed' && !heart.webContents.isLoading(), 'Edited widget did not load in its independent session.');
    await ready(heart);
    assert.equal(read().objects.find(object => object.id === clockId).url, base+'/two');
    assert.equal(await heart.webContents.executeJavaScript("document.body.textContent.includes('Discord')"), false);
    heart.setBounds({ x: 70, y: 80, width: 260, height: 100 });
    assert.equal(heart.getBounds().height, 100, 'Synthetic native resize must take effect before persistence is checked.');
    await heart.webContents.executeJavaScript('window.pengtechBrowser.setEditMode(false)');
    await waitFor(() => read().objects.find(object => object.id === heartId).editMode === false, 'Renderer IPC did not update its own object.');
    assert.equal(read().objects.find(object => object.id === clockId).editMode, true);
    click('Edited heart', '항상 위', { checked: false });
    await waitFor(() => !heart.isAlwaysOnTop(), 'Always-on-top control was not applied.');
    click('Edited heart', '숨기기'); assert.equal(heart.isVisible(), false);
    click('Edited heart', '표시'); assert.equal(heart.isVisible(), true);
    deleteApproved = true; click('Fixture clock', '오브젝트 삭제...');
    await waitFor(() => clock.isDestroyed() && read().objects.length === 1, 'Removing one object did not preserve the other.');
    await waitFor(() => read().objects[0].bounds.height === 100, 'Native bounds were not persisted.');
    assert.equal(JSON.parse(fs.readFileSync(legacyFile, 'utf8')).url, base+'/legacy');
    console.log('PASS: real packaged main/renderer/form/IPC, transparency, isolated network sessions and independent controls.');
  } else {
    const heart = await waitFor(() => browser('/changed'), 'Saved browser object was not restored on restart.');
    await ready(heart);
    assert.equal(browser('/two'), undefined);
    const state = await heart.webContents.executeJavaScript('window.pengtechBrowser.getState()');
    assert.equal(state.id, heartId); assert.equal(state.name, 'Edited heart'); assert.equal(state.editMode, false);
    assert.equal(state.visible, true); assert.equal(state.alwaysOnTop, false);
    assert.equal(state.bounds.height, 100);
    console.log('PASS: restart restores the edited object and leaves the removed object removed.');
  }
  trace('phase-complete', { phase });
  clearTimeout(deadline); app.quit();
}).catch(error => { console.error(error); app.exit(1); });

}
