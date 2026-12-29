const test = require('node:test');
const assert = require('node:assert/strict');
const { startViewer } = require('../browser-objects/startup.cjs');

test('browser objects and controls become available while Discord initialization is still pending', async () => {
  let release;
  const discord = new Promise(resolve => { release = resolve; });
  const visible = [], controls = [];
  let primaryVisible = false;
  const ready = startViewer({ browserObjects: { openAll() { visible.push('heart', 'clock'); } },
    createTray() { controls.push('tray'); }, installUpdates() { controls.push('updates'); },
    startDiscord: () => discord, refreshDiagnostics: async () => {}, createReactive() { primaryVisible = true; } });
  await Promise.resolve();
  assert.deepEqual(visible, ['heart', 'clock']);
  assert.deepEqual(controls, ['tray', 'updates']);
  assert.equal(primaryVisible, false);
  release(); await ready;
  assert.equal(primaryVisible, true);
});

test('Discord failures leave independent browser objects usable and still restore the legacy window', async () => {
  let visible = false, legacy = false;
  await startViewer({ browserObjects: { openAll() { visible = true; } }, createTray() {}, installUpdates() {},
    startDiscord: async () => { throw new Error('synthetic disconnected Discord'); },
    refreshDiagnostics: async () => { throw new Error('synthetic unavailable probe'); }, createReactive() { legacy = true; } });
  assert.equal(visible, true); assert.equal(legacy, true);
});
