// Control colors are stored in encoded sRGB. Each drawing space supplies
// the spatial coordinates in which the cubic Bézier is constructed.
export const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
export const lerp = (a, b, t) => a + (b - a) * t;
export const hex = (rgb) =>
  '#' +
  rgb
    .map((v) =>
      Math.round(clamp(v) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')
    .toUpperCase();
export function fromHex(value) {
  if (!/^#[0-9a-f]{6}$/i.test(value)) throw new RangeError('Expected a six-digit hex color');
  return [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16) / 255);
}
export function curvePoint(controls, t) {
  const u = 1 - t;
  return controls[0].map(
    (_, i) =>
      u ** 3 * controls[0][i] +
      3 * u * u * t * controls[1][i] +
      3 * u * t * t * controls[2][i] +
      t ** 3 * controls[3][i],
  );
}
export const sampleCurve = (controls, count) =>
  Array.from({ length: count }, (_, i) => curvePoint(controls, i / (count - 1)));

function rgbToHsl(rgb) {
  const [r, g, b] = rgb,
    hi = Math.max(...rgb),
    lo = Math.min(...rgb);
  const d = hi - lo,
    l = (hi + lo) / 2;
  if (d < 1e-10) return [0, 0, l * 100];
  const sector = hi === r ? (g - b) / d : hi === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(sector * 60 + 360) % 360, (100 * d) / (1 - Math.abs(2 * l - 1)), l * 100];
}
function hslToRgb([h, s, l]) {
  l = clamp(l / 100);
  const a = clamp(s / 100) * Math.min(l, 1 - l);
  return [0, 8, 4].map((n) => {
    const k = (((n + h / 30) % 12) + 12) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  });
}

// CIE Lab with a D65 reference white, matching the sRGB white point.
const white = [0.95047, 1, 1.08883];
const delta = 6 / 29;
const linear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const encoded = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const labF = (t) => (t > delta ** 3 ? Math.cbrt(t) : t / (3 * delta * delta) + 4 / 29);
const labInv = (f) => (f > delta ? f ** 3 : 3 * delta ** 2 * (f - 4 / 29));
function rgbToLab(rgb) {
  const [r, g, b] = rgb.map(linear);
  const [x, y, z] = [
    0.4124564 * r + 0.3575761 * g + 0.1804375 * b,
    0.2126729 * r + 0.7151522 * g + 0.072175 * b,
    0.0193339 * r + 0.119192 * g + 0.9503041 * b,
  ].map((v, i) => labF(v / white[i]));
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
function labToRgb([l, a, b]) {
  const fy = (l + 16) / 116;
  const [x, y, z] = [fy + a / 500, fy, fy - b / 200].map((v, i) => labInv(v) * white[i]);
  return [
    3.2404542 * x - 1.5371385 * y - 0.4985314 * z,
    -0.969266 * x + 1.8760108 * y + 0.041556 * z,
    0.0556434 * x - 0.2040259 * y + 1.0572252 * z,
  ].map(encoded);
}
const sign = (v) => 2 * v - 1;
const channel = (name, label, min, max, unit = '') => ({ name, label, min, max, unit });
const cubeEdges = [];
for (let axis = 0; axis < 3; axis++) {
  for (const a of [0, 1])
    for (const b of [0, 1]) {
      const points = [];
      for (let i = 0; i <= 24; i++) {
        const rgb = [0, 0, 0];
        rgb[axis] = i / 24;
        rgb[(axis + 1) % 3] = a;
        rgb[(axis + 2) % 3] = b;
        points.push(rgb);
      }
      cubeEdges.push(points);
    }
}
const rgbPosition = (rgb) => rgb.map(sign);
const labPosition = ([l, a, b]) => [a / 100, l / 50 - 1, b / 100];
function hslPosition([h, s, l]) {
  const theta = (h * Math.PI) / 180;
  return [(Math.cos(theta) * s) / 100, l / 50 - 1, (Math.sin(theta) * s) / 100];
}
function cylinderFrame() {
  const ring = (l) => Array.from({ length: 73 }, (_, i) => hslPosition([i * 5, 100, l]));
  const meridians = Array.from({ length: 12 }, (_, i) => [
    hslPosition([30 * i, 100, 0]),
    hslPosition([30 * i, 100, 100]),
  ]);
  return [...[0, 25, 50, 75, 100].map(ring), ...meridians];
}

function cubeSurface(position, steps) {
  const triangles = [];
  for (let axis = 0; axis < 3; axis++) {
    for (const side of [0, 1]) {
      const rows = Array.from({ length: steps + 1 }, (_, row) =>
        Array.from({ length: steps + 1 }, (_, column) => {
          const rgb = [0, 0, 0];
          rgb[axis] = side;
          rgb[(axis + 1) % 3] = row / steps;
          rgb[(axis + 2) % 3] = column / steps;
          return position(rgb);
        }),
      );
      for (let row = 0; row < steps; row++) {
        for (let col = 0; col < steps; col++) {
          const a = rows[row][col],
            b = rows[row + 1][col];
          const c = rows[row + 1][col + 1],
            d = rows[row][col + 1];
          triangles.push([a, b, c], [a, c, d]);
        }
      }
    }
  }
  return triangles;
}

function cylinderSurface() {
  const faces = [];
  const bottom = [0, -1, 0],
    top = [0, 1, 0];
  for (let hue = 0; hue < 360; hue += 5) {
    const a = hslPosition([hue, 100, 0]),
      b = hslPosition([hue + 5, 100, 0]);
    const c = hslPosition([hue + 5, 100, 100]),
      d = hslPosition([hue, 100, 100]);
    faces.push([a, b, c], [a, c, d], [a, b, bottom], [c, d, top]);
  }
  return faces;
}

// Interpolate in native coordinates so the same operation can trace a line or a hue circle.
function axisPath(space, start, end, startLabel, endLabel, segments = 24) {
  const points = Array.from({ length: segments + 1 }, (_, i) => {
    const coords = start.map((value, axis) => lerp(value, end[axis], i / segments));
    return { position: space.position(coords), color: space.color(coords).map((v) => clamp(v)) };
  });
  const labels = [];
  if (startLabel) labels.push({ text: startLabel, position: points[0].position });
  if (endLabel) labels.push({ text: endLabel, position: points.at(-1).position });
  return { points, labels };
}

function rgbAxes(space) {
  return space.channels.map((channel, i) => {
    const end = [0, 0, 0];
    end[i] = channel.max;
    return axisPath(space, [0, 0, 0], end, null, channel.label);
  });
}

function hslAxes(space, selectedRgb) {
  const [h, s, l] = space.coords(selectedRgb);
  return [
    axisPath(space, [0, 100, 50], [360, 100, 50], null, null, 72),
    s > 0
      ? axisPath(space, [h, 0, l], [h, 100, l], null, 'Saturation')
      : { points: [], labels: [] },
    axisPath(space, [0, 0, 0], [0, 0, 100], 'L 0', 'L 100'),
  ];
}

function labAxes(space) {
  // Integer limits of displayable D65 sRGB on each chromatic axis at L*=50.
  return [
    axisPath(space, [0, 0, 0], [100, 0, 0], 'L* 0 · Black', 'L* 100 · White'),
    axisPath(space, [50, -34, 0], [50, 78, 0], '−a* Green', '+a* Red'),
    axisPath(space, [50, 0, -47], [50, 0, 55], '−b* Blue', '+b* Yellow'),
  ];
}

export const spaces = {
  rgb: {
    label: 'RGB',
    surface: '#f4efea',
    description: 'Additive color',
    axesDescription: 'Red, green and blue increase from black.',
    channels: [
      channel('R', 'Red', 0, 255),
      channel('G', 'Green', 0, 255),
      channel('B', 'Blue', 0, 255),
    ],
    coords: (rgb) => rgb.map((v) => 255 * v),
    color: (coords) => coords.map((v) => v / 255),
    position: (coords) => rgbPosition(coords.map((v) => v / 255)),
    unproject: (p) => p.map((v) => (v + 1) * 127.5),
    frame: cubeEdges.map((path) => path.map(rgbPosition)),
    boundarySurface: () => cubeSurface(rgbPosition, 1),
    axes: rgbAxes,
  },
  hsl: {
    label: 'HSL',
    surface: '#f1eff9',
    description: 'Hue, saturation & lightness',
    axesDescription:
      'Hue circles the center. Saturation extends outward at the selected lightness.',
    camera: { yaw: 0.79, pitch: 0.68 },
    channels: [
      {
        ...channel('H', 'Hue', 0, 360, '°'),
        wraps: true,
        unavailable: ([, s, l]) =>
          l <= 0 || l >= 100
            ? 'Adjust lightness first.'
            : s <= 0
              ? 'Add saturation to set hue.'
              : '',
      },
      {
        ...channel('S', 'Saturation', 0, 100, '%'),
        unavailable: ([, , l]) => (l <= 0 || l >= 100 ? 'Adjust lightness first.' : ''),
      },
      channel('L', 'Lightness', 0, 100, '%'),
    ],
    coords: rgbToHsl,
    color: hslToRgb,
    position: hslPosition,
    unproject: ([x, y, z]) => [
      ((Math.atan2(z, x) * 180) / Math.PI + 360) % 360,
      Math.hypot(x, z) * 100,
      (y + 1) * 50,
    ],
    frame: cylinderFrame(),
    boundarySurface: cylinderSurface,
    axes: hslAxes,
  },
  lab: {
    label: 'Lab',
    surface: '#edf1ed',
    description: 'Perceptual color · D65',
    axesDescription: 'Lightness runs vertically. Green–red and blue–yellow cross at neutral gray.',
    channels: [
      channel('L*', 'Lightness', 0, 100),
      channel('a*', 'Green–red', -128, 127),
      channel('b*', 'Blue–yellow', -128, 127),
    ],
    coords: rgbToLab,
    color: labToRgb,
    position: labPosition,
    unproject: ([x, y, z]) => [(y + 1) * 50, x * 100, z * 100],
    frame: cubeEdges.map((path) => path.map((rgb) => labPosition(rgbToLab(rgb)))),
    // Project the six sRGB faces into Lab, including the curved regions between edges.
    boundarySurface: () => cubeSurface((rgb) => labPosition(rgbToLab(rgb)), 16),
    axes: labAxes,
  },
};
export const axesFor = (space, selectedRgb) => space.axes(space, selectedRgb);
export const positionOf = (space, rgb) => space.position(space.coords(rgb));
export function controlPosition(space, rgb, handle) {
  return handle && spaces[handle.space] === space ? handle.position : positionOf(space, rgb);
}

export function samplePaletteCurve(controls, space, count, positions = null, freeHandles = []) {
  // RGB is affine in this plot. Sample the stored values directly to preserve
  // existing RGB palettes, including their rounding at 8-bit boundaries.
  if (space === spaces.rgb && !freeHandles.some((handle) => handle?.space === 'rgb')) {
    const colors = positions
      ? positions.map((t) => curvePoint(controls, t))
      : sampleCurve(controls, count);
    return colors.map((rgb) => ({
      position: positionOf(space, rgb),
      rgb,
      clipped: false,
    }));
  }
  const handles = controls.map((rgb, i) => controlPosition(space, rgb, freeHandles[i]));
  const parameters = positions ?? Array.from({ length: count }, (_, i) => i / (count - 1));
  return parameters.map((t) => {
    const position = curvePoint(handles, t);
    if (t === 0 || t === 1) {
      const endpoint = t === 0 ? controls[0] : controls.at(-1);
      return { position, rgb: [...endpoint], clipped: false };
    }
    // Keep the native position even where the display cannot reproduce its color.
    return { position, ...editableColor(space, space.unproject(position)) };
  });
}

export function palettePositions(count, shift) {
  const exponent = 2 ** (-shift / 100);
  return Array.from({ length: count }, (_, i) => (i / (count - 1)) ** exponent);
}

// Project a short segment of each selected channel. On a cylinder this
// produces a hue arc, a radial saturation handle and a vertical lightness handle.
export function channelGuides(space, rgb, project, coords = space.coords(rgb)) {
  const start = project(space.position(coords));
  const guides = [];
  for (const [index, channel] of space.channels.entries()) {
    if (channel.unavailable?.(coords)) continue;
    const span = channel.max - channel.min;
    const along = (delta) => {
      const values = [...coords];
      values[index] += delta;
      return project(space.position(values));
    };
    const preferred = channel.wraps || coords[index] < (channel.min + channel.max) / 2 ? 1 : -1;
    let best = null;
    let bestClearance = -1;
    // A camera can project two different channel directions onto the same target.
    // Try the other side of this channel without offsetting its track in screen space.
    for (const direction of [preferred, -preferred]) {
      const unit = (span * direction) / 160;
      const near = along(unit);
      const speed = Math.hypot(near[0] - start[0], near[1] - start[1]) / Math.abs(unit);
      if (speed < 0.04) continue;
      const limit = Math.max(0, direction > 0 ? channel.max - coords[index] : coords[index] - channel.min);
      const amount =
        Math.min(36 / speed, span * 0.17, channel.wraps ? Infinity : limit) * direction;
      const [x, y] = along(amount);
      const dx = x - start[0],
        dy = y - start[1],
        length = Math.hypot(dx, dy);
      if (length < 12) continue;
      const clearance = Math.min(...guides.map((g) => Math.hypot(g.x - x, g.y - y)));
      if (clearance > bestClearance) {
        best = { index, x, y, amount, dx, dy, length };
        bestClearance = clearance;
      }
      // Two adjacent touch targets need 13 CSS pixels of radius each.
      if (clearance >= 26) break;
    }
    if (!best) continue;
    const { amount } = best;
    const path = Array.from({ length: 13 }, (_, i) => along((amount * i) / 12));
    guides.push({ ...best, path });
  }
  return guides;
}
// For Lab, a constant sRGB channel defines each gamut face. Its local
// gradient in plot coordinates is normal to the face, including curved faces.
function boundaryRing(space, coords, axis, project) {
  const center = space.position(coords);
  let normal;
  if (space === spaces.rgb) {
    normal = [0, 0, 0];
    normal[axis] = 1;
  } else if (space === spaces.lab) {
    const rgb = space.color(coords);
    const gaps = rgb.map(v => Math.min(Math.abs(v), Math.abs(1 - v)));
    const face = gaps.indexOf(Math.min(...gaps));
    if (gaps[face] > 0.0001) return null;
    const sample = (direction, offset) => {
      const p = [...center];
      p[direction] += offset;
      return space.color(space.unproject(p))[face];
    };
    normal = center.map((_, i) => sample(i, 0.0001) - sample(i, -0.0001));
  } else if (space === spaces.hsl && axis === 2) {
    normal = [0, 1, 0];
  } else if (space === spaces.hsl && axis === 1 && coords[1] === 100) {
    normal = [center[0], 0, center[2]];
  } else return null;

  const normalize = vector => {
    const length = Math.hypot(...vector);
    return vector.map(component => component / length);
  };
  const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const n = normalize(normal);
  const u = normalize(cross(n, Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
  const v = cross(n, u);
  return Array.from({ length: 33 }, (_, i) => {
    const t = i * Math.PI / 16;
    return project(center.map((c, j) => c + 0.055 * (u[j] * Math.cos(t) + v[j] * Math.sin(t))));
  });
}

// Both the painted gradient and the drag use these projected, displayable colors.
export function channelTrack(space, base, index, project, free = false) {
  const channel = space.channels[index];
  function limit(bound) {
    if (free || space !== spaces.lab) return bound;
    const coords = [...base];
    let inside = base[index];
    // Stop at the first sRGB boundary on this Lab axis.
    for (let i = 1; i <= 48; i++) {
      coords[index] = lerp(base[index], bound, i / 48);
      if (editableColor(space, coords).clipped) {
        let outside = coords[index];
        for (let j = 0; j < 16; j++) {
          coords[index] = (inside + outside) / 2;
          if (editableColor(space, coords).clipped) outside = coords[index];
          else inside = coords[index];
        }
        return inside;
      }
      inside = coords[index];
    }
    return bound;
  }
  const span = channel.max - channel.min;
  const start = free && !channel.wraps ? base[index] - span * 4 : limit(Math.min(base[index], channel.min));
  const end = free && !channel.wraps ? base[index] + span * 4 : limit(Math.max(base[index], channel.max));
  const values = new Set(Array.from({ length: free ? 481 : 121 }, (_, i) => lerp(start, end, i / (free ? 480 : 120))));
  values.add(base[index]);
  const points = [...values].sort((a, b) => a - b).map(value => {
    const coords = [...base];
    coords[index] = value;
    const { rgb } = editableColor(space, coords);
    const position = space.position(coords);
    return { value, point: project(position), rgb };
  });
  const rings = [];
  if (!free && !channel.wraps) {
    for (const value of new Set([start, end])) {
      const coords = [...base];
      coords[index] = value;
      const ring = boundaryRing(space, coords, index, project);
      if (ring) rings.push(ring);
    }
  }
  return { free, points, rings };
}

export function trackValueAt(track, [x, y], previous, channel) {
  let bestDistance = Infinity, bestChange = Infinity, bestValue = previous;
  const span = channel.max - channel.min;
  for (let i = 1; i < track.points.length; i++) {
    const a = track.points[i - 1], b = track.points[i];
    const dx = b.point[0] - a.point[0], dy = b.point[1] - a.point[1];
    const lengthSquared = dx * dx + dy * dy;
    const t = lengthSquared > 1e-10
      ? clamp(((x - a.point[0]) * dx + (y - a.point[1]) * dy) / lengthSquared)
      : clamp((previous - a.value) / (b.value - a.value));
    const distance = Math.hypot(x - a.point[0] - t * dx, y - a.point[1] - t * dy);
    const value = lerp(a.value, b.value, t);
    const diff = Math.abs(value - previous);
    const change = channel.wraps ? Math.min(diff, Math.abs(span - diff)) : diff;
    if (distance < bestDistance - 1e-6 || (Math.abs(distance - bestDistance) <= 1e-6 && change < bestChange)) {
      bestDistance = distance;
      bestChange = change;
      bestValue = value;
    }
  }
  return bestValue;
}
export function editableColor(space, coords) {
  // Only displayable sRGB values may enter the palette. Surface clipping in the inspector.
  const raw = space.color(coords);
  const outsideHsl = space === spaces.hsl && coords.slice(1).some((v) => v < -1e-5 || v > 100.00001);
  return { rgb: raw.map((v) => clamp(v)), clipped: outsideHsl || raw.some((v) => v < -1e-5 || v > 1.00001) };
}
export function isEditablePosition(space, position) {
  const coords = space.unproject(position);
  const mapped = space.position(coords);
  if (mapped.some((value, i) => Math.abs(value - position[i]) > 1e-5)) return false;
  const { rgb, clipped } = editableColor(space, coords);
  if (clipped) return false;
  const roundTrip = positionOf(space, rgb);
  return roundTrip.every((value, i) => Math.abs(value - position[i]) < 1e-4);
}
export const presets = [
  { name: 'Afterglow', stops: ['#5241C8', '#A03BEC', '#FF6969', '#FCCA67'] },
  { name: 'Tidal pool', stops: ['#192A70', '#197FC5', '#1DD6A2', '#FFF3AD'] },
  { name: 'Wild orchid', stops: ['#305E51', '#6CBE79', '#D061CE', '#7F379F'] },
  { name: 'Blue hour', stops: ['#1E3553', '#3556CC', '#B18CDE', '#FDAB99'] },
];
