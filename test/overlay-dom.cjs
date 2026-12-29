const vm = require('node:vm');
// Minimal DOM/event boundary for the actual overlay output, not a replacement overlay.
class BoundaryEvents extends EventTarget {
  addEventListener(type, handler, options) { super.addEventListener(type, handler, typeof options === 'boolean' ? { capture: options } : options); }
  removeEventListener(type, handler, options) { super.removeEventListener(type, handler, typeof options === 'boolean' ? { capture: options } : options); }
}
class Element extends BoundaryEvents {
  constructor() { super(); this.children = []; this.style = {}; this.parent = null; this.id = ''; }
  appendChild(child) { child.parent = this; this.children.push(child); return child; }
  remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); }
}
function overlayDom(api) {
  const html = new Element();
  const find = (element, id) => element.id === id ? element : element.children.map(child => find(child,id)).find(Boolean);
  const document = { documentElement: html, createElement: () => new Element(), getElementById: id => find(html,id) || null };
  const window = new BoundaryEvents(); window.pengtechBrowser = api;
  const context = vm.createContext({ document, window, Event });
  return { document, window, execute: script => vm.runInContext(script, context),
    pointer(target, type, x=0, y=0) { const event = new Event(type, { cancelable: true }); Object.assign(event, { screenX:x, screenY:y }); target.dispatchEvent(event); } };
}
module.exports = { overlayDom };
