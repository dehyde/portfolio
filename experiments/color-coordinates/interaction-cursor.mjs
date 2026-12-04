// Screen-space direction of a two-ended arrow. The rail can be followed either way.
const directions = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];

function directionCursor([x1, y1], [x2, y2]) {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const direction = Math.round(angle / (Math.PI / 4));
  return directions[(direction + directions.length) % directions.length];
}

export function plotCursor(point, axis, background = 'grab') {
  if (axis) return directionCursor(axis.path.at(-2), axis.path.at(-1));
  return point ? 'move' : background;
}

export function trackCursor(track, value) {
  const { points } = track;
  const next = points.findIndex(point => point.value >= value);
  const end = next === -1 ? points.length - 1 : Math.max(1, next);
  return directionCursor(points[end - 1].point, points[end].point);
}

export function cursorRotation(cursor) {
  return directions.indexOf(cursor) * Math.PI / 4;
}
