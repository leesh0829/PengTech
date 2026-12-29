const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { BrowserObjectStore, normalizeUrl, resizeBounds } = require('../browser-objects/model.cjs');
const widget = 'https://pulsoid.net/widget/view/00000000-0000-0000-0000-000000000001';
function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pengtech-browser-model-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'browser-objects.json');
  return { directory, file, store: new BrowserObjectStore(file) };
}

test('an empty browser store leaves the existing Reactive settings untouched', t => {
  const { directory, file, store } = fixture(t);
  const legacy = path.join(directory, 'fugitech-window-state.json');
  fs.writeFileSync(legacy, '{"url":"https://example.invalid/reactive","bounds":{"x":8}}');
  const before = fs.readFileSync(legacy);
  assert.deepEqual(store.list(), []);
  assert.equal(fs.existsSync(file), false);
  store.add({ name: 'Heart', url: widget });
  assert.deepEqual(fs.readFileSync(legacy), before);
});

test('multiple objects retain independent names, links, geometry and flags across reload', t => {
  const { file, store } = fixture(t);
  const first = store.add({ name: 'Heart', url: widget });
  const second = store.add({ name: 'Clock', url: 'https://example.invalid/clock' });
  assert.notEqual(first.id, second.id);
  assert.equal(first.editMode, true);
  store.update(first.id, { name: 'Pulse', url: 'https://example.invalid/new-heart',
    bounds: { x: -400, y: 60, width: 240, height: 80 }, editMode: false, visible: false, clickThrough: false, alwaysOnTop: false });
  const loaded = new BrowserObjectStore(file);
  assert.deepEqual(loaded.get(first.id), { id: first.id, name: 'Pulse', url: 'https://example.invalid/new-heart',
    bounds: { x: -400, y: 60, width: 240, height: 80 }, editMode: false, visible: false, clickThrough: false, alwaysOnTop: false });
  assert.deepEqual(loaded.get(second.id), second);
});

test('removing one object preserves the other and does not recreate it on reload', t => {
  const { file, store } = fixture(t);
  const first = store.add({ name: 'One', url: widget });
  const second = store.add({ name: 'Two', url: widget });
  assert.equal(store.remove(first.id), true);
  assert.equal(store.remove(first.id), false);
  assert.deepEqual(new BrowserObjectStore(file).list(), [second]);
});

test('callers cannot mutate saved state by changing returned objects', t => {
  const { store } = fixture(t);
  const object = store.add({ name: 'Heart', url: widget });
  object.name = 'wrong'; object.bounds.x = 999;
  const listed = store.list(); listed[0].url = 'file:///wrong';
  assert.equal(store.get(object.id).name, 'Heart');
  assert.notEqual(store.get(object.id).bounds.x, 999);
  assert.equal(store.get(object.id).url, widget);
});

test('invalid schemes, credentials, flags and non-finite geometry never alter the saved file', t => {
  const { file, store } = fixture(t);
  const object = store.add({ name: 'Heart', url: widget });
  const before = fs.readFileSync(file);
  for (const patch of [{ url: 'javascript:alert(1)' }, { url: 'file:///secret' }, { url: 'data:text/html,hello' },
    { url: 'https://user:secret@example.invalid/' }, { editMode: 'false' },
    { bounds: { x: Infinity, y: 0, width: 200, height: 80 } }, { id: 'replacement' }]) {
    assert.throws(() => store.update(object.id, patch));
    assert.deepEqual(fs.readFileSync(file), before);
  }
  assert.equal(normalizeUrl(' http://127.0.0.1:8080/widget '), 'http://127.0.0.1:8080/widget');
});

test('malformed existing settings and duplicate IDs are preserved instead of resetting to empty', t => {
  const { file, store } = fixture(t);
  const object = store.add({ name: 'Heart', url: widget });
  for (const value of ['{broken', JSON.stringify({ schemaVersion: 2, objects: [] }),
    JSON.stringify({ schemaVersion: 1, objects: [object, object] })]) {
    fs.writeFileSync(file, value);
    assert.throws(() => new BrowserObjectStore(file));
    assert.equal(fs.readFileSync(file, 'utf8'), value);
  }
});

test('a failed atomic replacement preserves both original file and live in-memory state', t => {
  const { file, store } = fixture(t);
  const object = store.add({ name: 'Heart', url: widget });
  const before = fs.readFileSync(file);
  const rename = fs.renameSync;
  try {
    fs.renameSync = () => { throw new Error('synthetic rename failure'); };
    assert.throws(() => store.update(object.id, { name: 'Unsaved' }), /synthetic rename failure/);
  } finally { fs.renameSync = rename; }
  assert.equal(store.get(object.id).name, 'Heart');
  assert.deepEqual(fs.readFileSync(file), before);
});

test('minimum resize anchors the opposite edge and rejects invalid pointer deltas', () => {
  const bounds = { x: 10, y: 20, width: 100, height: 80 };
  assert.deepEqual(resizeBounds(bounds, { dx: 50, dy: 60, resize: { left: true, top: true } }),
    { x: 30, y: 60, width: 80, height: 40 });
  assert.throws(() => resizeBounds(bounds, { dx: NaN, dy: 0 }));
});


test('settings never save a collection that cannot be reopened because of the read-size limit', t => {
  const { file, store } = fixture(t);
  const example = store.add({ name: 'Widget', url: 'https://example.invalid/'+'x'.repeat(7900) });
  const objects = [];
  for (let i=0;;i++) {
    objects.push({ ...example, id: '00000000-0000-0000-0000-'+i.toString(16).padStart(12,'0') });
    if (Buffer.byteLength(JSON.stringify({ schemaVersion: 1, objects }, null, 2)) > 2*1024*1024-1) { objects.pop(); break; }
  }
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, objects }, null, 2));
  const loaded = new BrowserObjectStore(file);
  try { loaded.add({ name: 'Another', url: example.url }); } catch {}
  assert.deepEqual(new BrowserObjectStore(file).list(), loaded.list());
});

test('case variants of the same persistent ID cannot create overlapping session stores', t => {
  const { file, store } = fixture(t);
  const object = store.add({ name: 'Widget', url: widget });
  const id = 'abcdef01-0000-0000-0000-000000000001';
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, objects: [{ ...object, id }, { ...object, id: id.toUpperCase() }] }));
  const before = fs.readFileSync(file);
  assert.throws(() => new BrowserObjectStore(file));
  assert.deepEqual(fs.readFileSync(file), before);
});
