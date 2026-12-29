function buildBrowserOverlay(object) {
  const view = { name: object.name, editMode: object.editMode };
  return `(() => {
    const state = ${JSON.stringify(view)};
    const previous = document.getElementById('pengtech-browser-controls');
    previous?.dispatchEvent(new Event('pengtech-dispose'));
    previous?.remove();
    if (!state.editMode) return;
    const root = document.createElement('div');
    root.id = 'pengtech-browser-controls';
    root.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;border:1px dashed #fff;box-sizing:border-box';
    const bar = document.createElement('div');
    bar.style.cssText = 'position:fixed;top:0;left:0;right:0;height:32px;display:flex;align-items:center;gap:6px;padding:0 6px;background:rgba(20,20,20,.8);color:white;font:12px Segoe UI,sans-serif;pointer-events:auto;user-select:none;-webkit-app-region:drag';
    const name = document.createElement('span'); name.textContent = state.name;
    name.style.cssText = 'flex:1;overflow:hidden;white-space:nowrap;text-overflow:ellipsis';
    bar.appendChild(name);
    const done = document.createElement('button'); done.textContent = '완료';
    done.style.cssText = 'border:1px solid #aaa;border-radius:6px;background:#333;color:#fff;padding:3px 8px;cursor:pointer;-webkit-app-region:no-drag';
    done.addEventListener('click', () => window.pengtechBrowser.setEditMode(false));
    bar.appendChild(done); root.appendChild(bar);
    let stop = () => {};
    root.addEventListener('pengtech-dispose', () => stop());
    const handles = [
      ['left:0;top:0;width:12px;height:12px', 'nwse-resize', {left:true,top:true}],
      ['right:0;top:0;width:12px;height:12px', 'nesw-resize', {right:true,top:true}],
      ['left:0;bottom:0;width:12px;height:12px', 'nesw-resize', {left:true,bottom:true}],
      ['right:0;bottom:0;width:12px;height:12px', 'nwse-resize', {right:true,bottom:true}],
      ['left:0;top:12px;bottom:12px;width:5px', 'ew-resize', {left:true}],
      ['right:0;top:12px;bottom:12px;width:5px', 'ew-resize', {right:true}],
      ['left:12px;right:12px;top:0;height:5px', 'ns-resize', {top:true}],
      ['left:12px;right:12px;bottom:0;height:5px', 'ns-resize', {bottom:true}]
    ];
    for (const [style,cursor,resize] of handles) {
      const handle = document.createElement('div');
      handle.style.cssText = style + ';position:fixed;pointer-events:auto;cursor:' + cursor;
      handle.addEventListener('pointerdown', event => {
        event.preventDefault(); event.stopPropagation(); stop();
        let x = event.screenX, y = event.screenY;
        const move = next => {
          const dx = next.screenX-x, dy = next.screenY-y; x=next.screenX; y=next.screenY;
          window.pengtechBrowser.resize({dx,dy,resize});
        };
        stop = () => {
          window.removeEventListener('pointermove',move,true);
          window.removeEventListener('pointerup',stop,true);
          window.removeEventListener('blur',stop,true);
        };
        window.addEventListener('pointermove',move,true);
        window.addEventListener('pointerup',stop,true);
        window.addEventListener('blur',stop,true);
      });
      root.appendChild(handle);
    }
    document.documentElement.appendChild(root);
  })();`;
}
module.exports = { buildBrowserOverlay };
