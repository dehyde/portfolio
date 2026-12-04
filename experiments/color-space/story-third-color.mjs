import { isEditablePosition, lerp, positionOf, spaces } from './model.mjs?v=no-hue-badge';

const vectorLength = vector => Math.hypot(...vector);
const subtract = (a, b) => a.map((value, i) => value - b[i]);
const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
const hueDistance = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

// Favor a vivid point that makes a sharp detour. For a quadratic Bézier
// passing through it halfway, the implied control can lie outside the HSL
// volume. This is a geometric heuristic, not a test of color harmony.
export function createThirdColorSampler(transform, endpoints, width, height) {
  const points = endpoints.map(rgb => positionOf(spaces.hsl, rgb));
  const screens = points.map(transform.project);
  const endpointHues = endpoints.map(rgb => spaces.hsl.coords(rgb));
  const midpoint = [(screens[0][0] + screens[1][0]) / 2, (screens[0][1] + screens[1][1]) / 2];
  const screenDistance = Math.hypot(screens[0][0] - screens[1][0], screens[0][1] - screens[1][1]);
  const candidates = [];
  for (let hue = 0; hue < 360; hue += 15) {
    for (const saturation of [85, 100]) {
      for (const lightness of [52, 60, 68, 75]) {
        const position = spaces.hsl.position([hue, saturation, lightness]);
        if (!isEditablePosition(spaces.hsl, position)) continue;
        const screen = transform.project(position);
        if (screen[0] < 18 || screen[0] > width - 18 || screen[1] < 18 || screen[1] > height - 18) continue;
        const a = subtract(points[0], position), b = subtract(points[1], position);
        const divisor = vectorLength(a) * vectorLength(b);
        if (!divisor) continue;
        const nearest = Math.min(vectorLength(a), vectorLength(b));
        const hueSeparation = Math.min(...endpointHues.map(([h, saturation]) =>
          saturation < 15 ? 180 : hueDistance(hue, h)));
        if (nearest < .50 || (hue !== 0 && hueSeparation < 40)) continue;
        const angle = Math.acos(Math.max(-1, Math.min(1, dot(a, b) / divisor)));
        const turn = Math.PI - angle;
        const distance = Math.hypot(screen[0] - midpoint[0], screen[1] - midpoint[1]);
        const control = position.map((value, i) => 2 * value - (points[0][i] + points[1][i]) / 2);
        const outsideControl = !isEditablePosition(spaces.hsl, control);
        const score = turn / Math.PI * 3 + Math.min(nearest, 1.5) * 1.5 + hueSeparation / 180
          + (outsideControl ? 1.5 : 0) - distance / Math.max(80, screenDistance) * .35
          + saturation / 100 * .2 - Math.abs(lightness - 60) / 20 * .55;
        candidates.push({ position, hue, saturation, lightness, angle, score });
      }
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const preferredRed = candidates.find(candidate => candidate.hue === 0 &&
    candidate.saturation === 100 && candidate.lightness === 52 && candidate.angle < Math.PI * .54);
  const choices = preferredRed ? [preferredRed] : [];
  for (const candidate of candidates) {
    if (choices.every(choice => hueDistance(choice.hue, candidate.hue) >= 45)) choices.push(candidate);
    if (choices.length === 4) break;
  }
  if (!choices.length) {
    const position = points[0].map((value, i) => (value + points[1][i]) / 2);
    const candidate = { position, rgb: spaces.hsl.color(spaces.hsl.unproject(position)), screen: transform.project(position) };
    return () => candidate;
  }
  return progress => {
    const p = Math.max(0, Math.min(.999999, progress)) * Math.max(0, choices.length - 1);
    const index = Math.floor(p);
    const t = Math.max(0, Math.min(1, (p - index - .52) / .35));
    const eased = t * t * (3 - 2 * t);
    const target = choices[Math.min(index + 1, choices.length - 1)];
    const from = spaces.hsl.unproject(choices[index].position);
    const to = spaces.hsl.unproject(target.position);
    const hueDelta = ((to[0] - from[0] + 540) % 360) - 180;
    const position = spaces.hsl.position([
      from[0] + hueDelta * eased,
      lerp(from[1], to[1], eased),
      lerp(from[2], to[2], eased),
    ]);
    return { position, rgb: spaces.hsl.color(spaces.hsl.unproject(position)), screen: transform.project(position) };
  };
}
