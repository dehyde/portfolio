import { clamp, lerp } from './model.mjs?v=no-hue-badge';
import { cursorRotation } from './interaction-cursor.mjs';

const hotspot = [5, 5];
const center = [14, 20];

function paintCursor(canvas, shape) {
  const dpi = window.devicePixelRatio || 1;
  canvas.width = Math.ceil(28 * dpi);
  canvas.height = Math.ceil(40 * dpi);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpi, dpi);
  const centered = shape !== 'default';
  ctx.translate(...(centered ? center : hotspot));
  canvas.dataset.shape = shape;

  let outlinePath;
  if (shape === 'default') {
    outlinePath = new Path2D(
      'M 0 0 L 8 8 Q 8.7 8.7 8 9 Q 7.8 9.1 7.4 9.1 H 4.9 ' +
      'L 6.6 13.5 Q 7.2 14.7 6.1 15 Q 5.3 15.3 4.8 14.2 L 2.95 9.9 ' +
      'L 1 11.6 Q 0 12.3 0 11.2 Z',
    );
  } else if (shape === 'pointer') {
    outlinePath = new Path2D('M -2 0 V -7 Q -2 -9 0 -9 Q 2 -9 2 -7 V -2 Q 4 -3 5 -1 Q 7 -2 8 0 V 4 Q 8 8 4 9 H -2 Q -4 7 -6 4 L -8 1 Q -8 -1 -6 -1 L -2 2 Z');
  } else if (shape === 'move') {
    outlinePath = new Path2D(
      'M 0 -8 L 3.4 -4.4 H 1.3 V -1.3 H 4.4 V -3.4 L 8 0 L 4.4 3.4 V 1.3 ' +
      'H 1.3 V 4.4 H 3.4 L 0 8 L -3.4 4.4 H -1.3 V 1.3 H -4.4 V 3.4 ' +
      'L -8 0 L -4.4 -3.4 V -1.3 H -1.3 V -4.4 H -3.4 Z',
    );
  } else {
    ctx.rotate(cursorRotation(shape));
    outlinePath = new Path2D('M -8 0 L -4 -4 V -1.3 H 4 V -4 L 8 0 L 4 4 V 1.3 H -4 V 4 Z');
  }
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(0, 0, 0, .46)';
  ctx.shadowColor = 'rgba(0, 0, 0, .64)';
  ctx.shadowBlur = 3 * dpi;
  ctx.shadowOffsetY = 1.5 * dpi;
  ctx.stroke(outlinePath);

  ctx.shadowColor = 'transparent';
  const outline = ctx.createLinearGradient(0, 0, 6, 15);
  outline.addColorStop(0, '#fff');
  outline.addColorStop(.65, '#f7f7f7');
  outline.addColorStop(1, '#ededed');
  ctx.strokeStyle = outline;
  ctx.stroke(outlinePath);
  ctx.fillStyle = '#090909';
  ctx.fill(outlinePath);
}

export function createStoryCursor() {
  const root = document.documentElement;
  const canvas = document.querySelector('#story-cursor');
  const refresh = document.createElement('span');
  refresh.id = 'story-cursor-refresh';
  refresh.setAttribute('aria-hidden', 'true');
  document.body.append(refresh);
  let mouse, target, position, travel;
  let awaitingReentry = false;
  let refreshAnimation;
  let frame = 0;
  let shape;
  let enabled = false;

  setShape('default');

  function setShape(next) {
    if (shape === next) return;
    shape = next;
    paintCursor(canvas, shape);
  }

  function setVisible(visible) {
    canvas.hidden = !visible;
    root.toggleAttribute('data-story-cursor', visible);
    // Give the browser a cursor style change to repaint even if the mouse is stationary.
    refreshAnimation?.cancel();
    refreshAnimation = refresh.animate(
      [{ cursor: 'default' }, { cursor: 'crosshair' }],
      { duration: 65, iterations: 4, direction: 'alternate' },
    );
  }

  function place(point) {
    position = point;
    canvas.style.left = point[0] + 'px';
    canvas.style.top = point[1] + 'px';
  }

  function release() {
    cancelAnimationFrame(frame);
    frame = 0;
    position = travel = null;
    delete root.dataset.storyDemo;
    if (!canvas.hidden) setVisible(false);
  }

  function forgetMouse() {
    awaitingReentry ||= Boolean(mouse);
    mouse = null;
    release();
    target?.onContactChange();
  }

  function animate(timestamp) {
    frame = 0;
    const destination = travel.returning ? mouse : target.point();
    const t = clamp((timestamp - travel.started) / (travel.returning ? 230 : target.duration ?? 340));
    const eased = t * t * (3 - 2 * t);
    place(travel.from.map((start, i) => lerp(start, destination[i], eased)));
    if (t < 1) {
      frame = requestAnimationFrame(animate);
    } else if (travel.returning) {
      travel = null;
      delete root.dataset.storyDemo;
      setShape('default');
      place(mouse);
    } else {
      const onContactChange = target.onContactChange;
      travel = null;
      setShape(target.shape);
      onContactChange();
    }
  }

  function update(next) {
    const previous = target;
    target = next;
    if (!enabled || !mouse) return;
    root.toggleAttribute('data-story-demo', Boolean(target || travel));
    if (!target && !previous && !travel) return;
    if (!position) {
      if (!target) return;
      place(mouse);
      setVisible(true);
    } else if (!travel && target && previous?.id === target.id) {
      setShape(target.shape);
      place(target.point());
      return;
    } else if (travel && (travel.returning ? !target : target && previous?.id === target.id)) {
      return;
    }
    setShape('default');
    travel = { from: position, returning: !target, started: performance.now() };
    if (!frame) frame = requestAnimationFrame(animate);
  }

  function track(event) {
    if (document.hidden) return;
    if (event.pointerType && event.pointerType !== 'mouse') {
      if (event.type === 'pointerdown') {
        forgetMouse();
        awaitingReentry = false;
      }
      return;
    }
    if (event.clientX < 0 || event.clientY < 0 || event.clientX >= innerWidth || event.clientY >= innerHeight) {
      if (mouse) forgetMouse();
      return;
    }
    awaitingReentry = false;
    mouse = [event.clientX, event.clientY];
    if (!enabled) return;
    if (!position) {
      place(mouse);
      setVisible(true);
      if (target) {
        const next = target;
        target = null;
        update(next);
      }
    } else if (!target && !travel) {
      const element = event.target instanceof Element ? event.target : null;
      const plot = element?.closest('#essay-plot');
      const plotShape = plot?.style.getPropertyValue('--plot-cursor');
      setShape(plotShape && ['move', 'ew-resize', 'ns-resize', 'nesw-resize', 'nwse-resize'].includes(plotShape)
        ? plotShape : element?.closest('button, a, input, select, summary') ? 'pointer' : 'default');
      place(mouse);
    }
  }

  for (const type of ['pointermove', 'pointerdown', 'pointerup']) {
    window.addEventListener(type, event => {
      queueMicrotask(() => {
        if (enabled && mouse && !target && !travel && !canvas.hidden) track(event);
      });
    }, { capture: true, passive: true });
  }
  window.addEventListener('pointermove', track, { capture: true, passive: true });
  window.addEventListener('pointerover', track, { capture: true, passive: true });
  window.addEventListener('pointerdown', track, { capture: true, passive: true });
  window.addEventListener('wheel', track, { capture: true, passive: true });
  window.addEventListener('pointerout', event => {
    if (!event.relatedTarget && event.pointerType === 'mouse') forgetMouse();
  });
  window.addEventListener('pointercancel', event => {
    if (event.pointerType === 'mouse') forgetMouse();
  });
  window.addEventListener('blur', forgetMouse);
  window.addEventListener('pagehide', forgetMouse);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) forgetMouse();
  });

  return {
    start() { enabled = true; },
    follow() {
      target = null;
      cancelAnimationFrame(frame);
      frame = 0;
      travel = null;
      delete root.dataset.storyDemo;
      if (enabled && mouse) { setShape('default'); place(mouse); if (canvas.hidden) setVisible(true); }
    },
    isDemonstrating: () => Boolean(target || travel),
    update,
    release() {
      enabled = false;
      target = null;
      release();
    },
    hasMouse: () => Boolean(mouse),
    awaitingReentry: () => awaitingReentry,
    hasArrived: id => Boolean(position && !travel && target?.id === id),
  };
}
