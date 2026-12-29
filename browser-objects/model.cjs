const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const FIELDS = ['id', 'name', 'url', 'bounds', 'editMode', 'clickThrough', 'alwaysOnTop', 'visible'];
const copy = value => JSON.parse(JSON.stringify(value));

function normalizeUrl(value) {
  if (typeof value !== 'string' || value.length > 8192) throw new Error('HTTP(S) 링크를 입력해 주세요.');
  const url = new URL(value.trim());
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('사용자 정보가 없는 HTTP(S) 링크만 사용할 수 있습니다.');
  return url.href;
}
function normalizeBounds(value) {
  if (!value || typeof value !== 'object') throw new Error('창 위치와 크기가 올바르지 않습니다.');
  for (const key of ['x', 'y', 'width', 'height']) {
    if (typeof value[key] !== 'number' || !Number.isFinite(value[key]) || Math.abs(value[key]) > 1000000) throw new Error('창 위치와 크기는 유한한 숫자여야 합니다.');
  }
  return { x: Math.round(value.x), y: Math.round(value.y),
    width: Math.max(80, Math.min(16384, Math.round(value.width))), height: Math.max(40, Math.min(16384, Math.round(value.height))) };
}
function normalizeObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !FIELDS.includes(key))) throw new Error('브라우저 오브젝트 설정 형식이 올바르지 않습니다.');
  if (typeof value.id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value.id)) throw new Error('오브젝트 ID가 올바르지 않습니다.');
  const url = normalizeUrl(value.url);
  if (typeof value.name !== 'string' || !value.name.trim() || value.name.length > 120) throw new Error('오브젝트 이름은 1~120자로 입력해 주세요.');
  const result = { id: value.id.toLowerCase(), name: value.name.trim(), url, bounds: normalizeBounds(value.bounds) };
  for (const key of ['editMode', 'clickThrough', 'alwaysOnTop', 'visible']) {
    if (typeof value[key] !== 'boolean') throw new Error('오브젝트 표시 설정 형식이 올바르지 않습니다.');
    result[key] = value[key];
  }
  return result;
}
function resizeBounds(bounds, payload = {}) {
  const original = normalizeBounds(bounds);
  const { dx = 0, dy = 0, resize = {} } = payload;
  if (![dx, dy].every(n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 16384) || !resize || typeof resize !== 'object') throw new Error('잘못된 창 크기 조절 요청입니다.');
  const next = { ...original };
  if (resize.left) { next.x += dx; next.width -= dx; }
  if (resize.right) next.width += dx;
  if (resize.top) { next.y += dy; next.height -= dy; }
  if (resize.bottom) next.height += dy;
  if (next.width < 80 && resize.left) next.x -= 80 - next.width;
  if (next.height < 40 && resize.top) next.y -= 40 - next.height;
  return normalizeBounds(next);
}

class BrowserObjectStore {
  constructor(file) {
    this.file = file;
    this.objects = [];
    if (!fs.existsSync(file)) return;
    if (fs.statSync(file).size > 2 * 1024 * 1024) throw new Error('브라우저 설정 파일이 너무 큽니다. 원본을 보존하고 확인해 주세요.');
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (data.schemaVersion !== 1 || !Array.isArray(data.objects)) throw new Error('지원하지 않는 브라우저 설정 파일입니다. 원본을 보존했습니다.');
    this.objects = data.objects.map(normalizeObject);
    if (new Set(this.objects.map(item => item.id)).size !== this.objects.length) throw new Error('중복된 오브젝트 ID가 있습니다. 원본을 보존했습니다.');
  }
  list() { return copy(this.objects); }
  get(id) { const item = this.objects.find(item => item.id === id); return item ? copy(item) : null; }
  commit(objects) {
    const serialized = JSON.stringify({ schemaVersion: 1, objects }, null, 2) + '\n';
    if (Buffer.byteLength(serialized) > 2 * 1024 * 1024) throw new Error('브라우저 설정 용량이 너무 큽니다. 기존 설정은 유지했습니다.');
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.tmp-${randomUUID()}`;
    let fd = null, created = false;
    try {
      fd = fs.openSync(temporary, 'wx', 0o600); created = true;
      fs.writeFileSync(fd, serialized);
      fs.fsyncSync(fd); fs.closeSync(fd); fd = null;
      fs.renameSync(temporary, this.file);
    } catch (error) {
      if (fd !== null) { try { fs.closeSync(fd); } catch {} }
      if (created) { try { fs.unlinkSync(temporary); } catch {} }
      throw error;
    }
    this.objects = objects;
  }
  add(spec) {
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) throw new Error('오브젝트 설정이 필요합니다.');
    const offset = (this.objects.length % 12) * 24;
    const url = normalizeUrl(spec.url);
    const object = normalizeObject({ id: randomUUID(), name: spec.name?.trim() || new URL(url).hostname,
      url, bounds: { x: 160 + offset, y: 160 + offset, width: 360, height: 160 },
      editMode: true, clickThrough: true, alwaysOnTop: true, visible: true, ...spec });
    if (this.objects.some(item => item.id === object.id)) throw new Error('중복된 오브젝트 ID입니다.');
    this.commit([...this.objects, object]);
    return copy(object);
  }
  update(id, patch) {
    const index = this.objects.findIndex(item => item.id === id);
    if (index < 0) throw new Error('오브젝트를 찾지 못했습니다.');
    if (!patch || typeof patch !== 'object' || Array.isArray(patch) || Object.keys(patch).some(key => key === 'id' || !FIELDS.includes(key))) throw new Error('변경할 수 없는 오브젝트 속성입니다.');
    const next = normalizeObject({ ...this.objects[index], ...patch });
    if (JSON.stringify(next) === JSON.stringify(this.objects[index])) return copy(next);
    const objects = this.list(); objects[index] = next;
    this.commit(objects);
    return copy(next);
  }
  remove(id) {
    if (!this.objects.some(item => item.id === id)) return false;
    this.commit(this.objects.filter(item => item.id !== id));
    return true;
  }
}
module.exports = { BrowserObjectStore, normalizeUrl, normalizeBounds, resizeBounds };
