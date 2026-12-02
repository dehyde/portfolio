import { clamp, isEditablePosition } from './model.mjs?v=no-hue-badge';

export const homeCamera = () => ({ yaw: -0.62, pitch: 0.34, zoom: 1 });
export function orbit(camera, dx, dy) {
  camera.yaw += dx * 0.009;
  camera.pitch = clamp(camera.pitch + dy * 0.009, -1.5, 1.5);
}
// Orthographic projection. Its inverse below keeps the grabbed point's depth
// fixed, so the pointer remains on the point throughout a screen-plane drag.
export function cameraTransform(camera, cx, cy, scale) {
  const c = Math.cos(camera.yaw),
    s = Math.sin(camera.yaw);
  const cp = Math.cos(camera.pitch),
    sp = Math.sin(camera.pitch);
  const cr = Math.cos(camera.roll ?? 0), sr = Math.sin(camera.roll ?? 0);
  scale *= camera.zoom;
  return {
    project([x, y, z]) {
      const forward = -s * x + c * z;
      const right = c * x + s * z, up = cp * y - sp * forward;
      return [
        cx + scale * (cr * right + sr * up),
        cy - scale * (cr * up - sr * right),
        cp * forward + sp * y,
      ];
    },
    atDepth(px, py, depth) {
      const dx = (px - cx) / scale, dy = (cy - py) / scale;
      const right = cr * dx - sr * dy, up = sr * dx + cr * dy;
      const forward = -sp * up + cp * depth;
      return [c * right - s * forward, cp * up + sp * depth, s * right + c * forward];
    },
  };
}

// Follow the pointer only as far as the first invalid point on its drag plane.
export function constrainSliceDrag(from, to, valid) {
  const distance = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const steps = Math.max(1, Math.min(4096, Math.ceil(distance)));
  let previous = from;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const next = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
    if (!valid(next)) {
      let low = previous, high = next;
      for (let j = 0; j < 20; j++) {
        const middle = [(low[0] + high[0]) / 2, (low[1] + high[1]) / 2];
        if (valid(middle)) low = middle;
        else high = middle;
      }
      return low;
    }
    previous = next;
  }
  return previous;
}

// Both the essay and the playground use the same screen-space drag constraints.
export function moveProjectedPoint(drag, space, screen, endpoint) {
  const { transform, depth } = drag;
  if (drag.slice) {
    drag.accepted = constrainSliceDrag(drag.accepted, screen,
      point => isEditablePosition(space, transform.atDepth(...point, depth)));
    return transform.atDepth(...drag.accepted, depth);
  }
  const position = transform.atDepth(...screen, depth);
  if (!endpoint || isEditablePosition(space, position)) return position;
  drag.faces ??= drag.projectBoundary();
  const boundary = nearestGamutPoint(screen, depth, drag.faces);
  return boundary ? transform.atDepth(...boundary) : position;
}

export function setEndpointSlice(drag, position, frontDepth, held) {
  const [x, y, depth] = drag.transform.project(position);
  if (held) {
    drag.accepted = [x, y];
    drag.depth = depth;
    drag.slice = { depth, frontDepth: Math.max(depth, frontDepth()) };
  } else {
    drag.slice = null;
    drag.hit = { ...drag.hit, x, y };
    drag.origin = [...drag.last];
  }
}

// Prefer the pointer's screen position, then the boundary nearest the grab depth.
export function nearestGamutPoint([x, y], depth, faces) {
  let best = null, bestDistance = Infinity, bestDepth = Infinity;
  function consider(px, py, z) {
    const distance = (px - x) ** 2 + (py - y) ** 2;
    const depthChange = Math.abs(z - depth);
    if (distance < bestDistance || (distance === bestDistance && depthChange < bestDepth)) {
      best = [px, py, z];
      bestDistance = distance;
      bestDepth = depthChange;
    }
  }
  for (const face of faces) {
    const [a, b, c] = face;
    const bx = b[0] - a[0], by = b[1] - a[1];
    const cx = c[0] - a[0], cy = c[1] - a[1];
    const area = bx * cy - by * cx;
    if (Math.abs(area) > 1e-8) {
      const u = ((x - a[0]) * cy - (y - a[1]) * cx) / area;
      const v = (bx * (y - a[1]) - by * (x - a[0])) / area;
      if (u >= 0 && v >= 0 && u + v <= 1) {
        consider(x, y, a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]));
        continue;
      }
    }
    if (bestDistance === 0) continue;
    for (let i = 0; i < 3; i++) {
      const start = face[i], end = face[(i + 1) % 3];
      const dx = end[0] - start[0], dy = end[1] - start[1];
      const lengthSquared = dx * dx + dy * dy;
      const t = lengthSquared ? clamp(((x - start[0]) * dx + (y - start[1]) * dy) / lengthSquared) : 0;
      consider(start[0] + t * dx, start[1] + t * dy, start[2] + t * (end[2] - start[2]));
    }
  }
  return best;
}
