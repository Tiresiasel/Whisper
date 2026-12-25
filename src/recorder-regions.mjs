// All coordinates are Electron display points, including on Retina displays.
export function containsPoint(regions, x, y) {
  return regions.some(
    ([left, top, width, height]) => x >= left && x < left + width && y >= top && y < top + height,
  );
}

export function recorderRegions(win, screen) {
  let regions = [],
    dragging = false,
    ignoring,
    timer;
  function ignore(value) {
    if (ignoring === value || win.isDestroyed()) return;
    win.setIgnoreMouseEvents(value, { forward: true });
    ignoring = value;
  }
  function hitTest() {
    if (dragging || win.isDestroyed()) return;
    const point = screen.getCursorScreenPoint();
    const [left, top] = win.getPosition();
    ignore(!containsPoint(regions, point.x - left, point.y - top));
  }
  function stop() {
    clearInterval(timer);
    timer = undefined;
    dragging = false;
    ignore(true);
  }
  function sync() {
    if (!regions.length || !win.isVisible()) return stop();
    hitTest();
    timer ??= setInterval(hitTest, 1000 / 45);
  }
  win.on('show', sync);
  win.on('hide', stop);
  win.on('closed', stop);
  ignore(true);
  return (layout) => {
    const list = layout?.regions;
    if (
      !Array.isArray(list) ||
      list.length > 16 ||
      !list.every((rect) => Array.isArray(rect) && rect.length === 4 && rect.every(Number.isFinite))
    )
      return;
    regions = list;
    dragging = layout.dragging === true;
    sync();
  };
}
