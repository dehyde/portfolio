import { clamp, editableColor, hex, isEditablePosition, lerp, positionOf } from './model.mjs?v=no-hue-badge';

export function sliceContours(triangles, project, depth) {
  const vertices = new Map();
  const vertexAt = (point) => {
    const key = point.map((v) => Math.round(v * 1e5)).join('/');
    if (!vertices.has(key)) vertices.set(key, { point, neighbors: new Set() });
    return vertices.get(key);
  };

  for (const triangle of triangles) {
    const corners = triangle.map(project);
    const offsets = corners.map((corner) => corner[2] - depth);
    const crossings = new Set();
    for (let i = 0; i < 3; i++) {
      const j = (i + 1) % 3;
      if (Math.abs(offsets[i]) < 1e-9) {
        crossings.add(vertexAt(corners[i].slice(0, 2)));
      } else if (offsets[i] * offsets[j] < 0 && Math.abs(offsets[j]) >= 1e-9) {
        const t = offsets[i] / (offsets[i] - offsets[j]);
        crossings.add(vertexAt([lerp(corners[i][0], corners[j][0], t), lerp(corners[i][1], corners[j][1], t)]));
      }
    }
    // Fully coplanar faces have no edge inside the slice. Adjacent faces give their perimeter.
    if (crossings.size !== 2) continue;
    const [a, b] = crossings;
    a.neighbors.add(b);
    b.neighbors.add(a);
  }

  const contours = [];
  for (const start of vertices.values()) {
    while (start.neighbors.size) {
      const path = [start.point];
      let current = start;
      while (current.neighbors.size) {
        const next = current.neighbors.values().next().value;
        current.neighbors.delete(next);
        next.neighbors.delete(current);
        current = next;
        if (current === start) break;
        path.push(current.point);
      }
      if (current === start && path.length >= 3) contours.push(path);
    }
  }
  return contours;
}

const samplesBySpace = new WeakMap();

export function projectedCloud(space, project) {
  if (!samplesBySpace.has(space)) {
    const samples = [];
    for (let r = 0; r <= 6; r++) {
      for (let g = 0; g <= 6; g++) {
        for (let b = 0; b <= 6; b++) {
          const rgb = [r / 6, g / 6, b / 6];
          samples.push({ color: hex(rgb), position: positionOf(space, rgb) });
        }
      }
    }
    samplesBySpace.set(space, samples);
  }

  const points = samplesBySpace.get(space).map(({ color, position }) => ({
    color,
    screen: project(position),
  }));
  return points
    .sort((a, b) => a.screen[2] - b.screen[2])
    .map(({ color, screen: [x, y, depth] }) => ({
      x,
      y,
      color,
      opacity: clamp(0.58 + depth * 0.12),
    }));
}

export function screenCloud(
  space,
  triangles,
  { project, atDepth, flatSurface = false },
  width,
  height,
  spacing,
  grid = null,
  sliceDepth = null,
) {
  const offset = (center) => (((center + spacing / 2) % spacing) + spacing) % spacing;
  const offsetX = grid ? offset(grid.x) : spacing / 2;
  const offsetY = grid ? offset(grid.y) : spacing / 2;
  const columns = Math.max(0, Math.floor((width - offsetX) / spacing) + 1);
  const rows = Math.max(0, Math.floor((height - offsetY) / spacing) + 1);
  const far = new Float64Array(columns * rows).fill(Infinity);
  const near = new Float64Array(columns * rows).fill(-Infinity);

  for (const triangle of triangles) {
    const [[ax, ay, az], [bx, by, bz], [cx, cy, cz]] = triangle.map(project);
    const abX = bx - ax;
    const abY = by - ay;
    const acX = cx - ax;
    const acY = cy - ay;
    const area = abX * acY - abY * acX;
    if (Math.abs(area) < 1e-8) continue;

    const firstColumn = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - offsetX) / spacing));
    const lastColumn = Math.min(
      columns - 1,
      Math.floor((Math.max(ax, bx, cx) - offsetX) / spacing),
    );
    const firstRow = Math.max(0, Math.ceil((Math.min(ay, by, cy) - offsetY) / spacing));
    const lastRow = Math.min(rows - 1, Math.floor((Math.max(ay, by, cy) - offsetY) / spacing));
    for (let row = firstRow; row <= lastRow; row++) {
      const dy = offsetY + row * spacing - ay;
      for (let column = firstColumn; column <= lastColumn; column++) {
        const dx = offsetX + column * spacing - ax;
        const u = (dx * acY - dy * acX) / area;
        const v = (abX * dy - abY * dx) / area;
        if (u < -1e-9 || v < -1e-9 || u + v > 1 + 1e-9) continue;
        const depth = az + u * (bz - az) + v * (cz - az);
        const index = row * columns + column;
        far[index] = Math.min(far[index], depth);
        near[index] = Math.max(near[index], depth);
      }
    }
  }

  // A continuous depth field eases from the front in the center toward the back at the edges.
  const depthFalloff = (Math.min(width, height) * 0.34 * (grid?.scale ?? 1)) ** 2;
  const points = [];
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const index = row * columns + column;
      const thickness = near[index] - far[index];
      // A flat slice has a valid color even where its near and far depths coincide.
      if (flatSurface ? thickness < 0 : thickness <= 1e-6) continue;
      const x = offsetX + column * spacing;
      const y = offsetY + row * spacing;
      const distanceSquared =
        (x - (grid?.x ?? width / 2)) ** 2 + (y - (grid?.y ?? height / 2)) ** 2;
      const depthFraction = 0.15 + 0.7 * Math.exp(-distanceSquared / depthFalloff);
      const depth = lerp(far[index], near[index], depthFraction);
      const position = atDepth(x, y, depth);
      const { rgb, clipped } = editableColor(space, space.unproject(position));
      // Some rays through the concave Lab gamut pass through out-of-gamut gaps.
      if (!clipped) {
        const point = { x, y, depth, depthFraction, rgb };
        if (sliceDepth !== null) {
          point.inSlice = sliceDepth >= far[index] - 1e-6 && sliceDepth <= near[index] + 1e-6 && isEditablePosition(space, atDepth(x, y, sliceDepth));
        }
        points.push(point);
      }
    }
  }
  return points;
}
