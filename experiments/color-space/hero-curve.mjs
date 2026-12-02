// Each pose is a cubic Bézier in the HSL cylinder, ordered start, handle, handle, end.
// Angles and radii place the points on the opening disk. Height controls lightness.
const poses = [
  [[195, .80, .04], [135, .75, .14], [45, .75, -.13], [345, .80, .02]],
  [[216, .65, -.16], [82, .78, .24], [283, .72, -.21], [19, .87, .14]],
  [[180, .88, .15], [245, .70, -.18], [298, .79, .13], [350, .60, -.14]],
  [[149, .69, -.09], [215, .82, .19], [65, .82, -.17], [324, .84, .10]],
  [[198, .83, .14], [100, .78, -.14], [144, .68, .21], [356, .71, -.16]],
  [[172, .70, -.12], [276, .70, .17], [26, .84, -.20], [32, .82, .12]],
].map(pose => pose.map(([degrees, radius, height]) => {
  const angle = degrees * Math.PI / 180;
  return [radius * Math.cos(angle), height, radius * Math.sin(angle)];
}));

const cycleMs = 4500;
const holdMs = 3270;
const shiftMs = 1080;
const delays = [70, 0, 150, 95];

export function heroCurvePoints(elapsedMs) {
  // The first morph starts halfway through a normal cycle. Only the pose
  // clock is advanced, so the opening still begins in the first pose.
  const poseTime = elapsedMs + holdMs - cycleMs / 2;
  const poseIndex = Math.floor(poseTime / cycleMs) % poses.length;
  const next = poses[(poseIndex + 1) % poses.length];
  const time = elapsedMs / 1000;
  return poses[poseIndex].map((point, i) => {
    const t = Math.max(0, Math.min(1, (poseTime % cycleMs - holdMs - delays[i]) / shiftMs));
    const ease = t * t * t * (10 + t * (6 * t - 15));
    const [x, y, z] = point.map((v, axis) => v + (next[i][axis] - v) * ease);
    const amplitude = i === 1 || i === 2 ? .12 : .052;
    // Different phases and rates let both tangents keep bending during a hold.
    return [
      x + amplitude * Math.sin(time * (.76 + .09 * i) + 2.2 * i),
      y + .055 * Math.sin(time * (.58 + .07 * i) + 1.1 * i),
      z + amplitude * Math.cos(time * (.89 - .08 * i) + 1.7 * i),
    ];
  });
}

// The left subdivision of a cubic has the same path and endpoint tangents as
// tracing the original from zero to t (de Casteljau subdivision).
export function prefixControls([start, first, second, end], t) {
  const between = (a, b) => a.map((v, i) => v + (b[i] - v) * t);
  const a = between(start, first), b = between(first, second), c = between(second, end);
  const d = between(a, b);
  return [start, a, d, between(d, between(b, c))];
}
