// Project the square slices at isometric elevation. The total twist stays
// constant as the number of swatches changes, preserving the cube silhouette.
export function createPaletteMark(svg, icon) {
  const ns = svg.namespaceURI;
  let layers = [];
  let lastColors = [];
  let lastIconUpdate = -Infinity;
  let iconTimer = null;
  function updateIcon() {
    iconTimer = null;
    lastIconUpdate = performance.now();
    const xml = new XMLSerializer().serializeToString(svg);
    icon.href = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml);
  }
  function slice(index, count) {
    const angle = Math.PI / 4 + (.5 - index / (count - 1)) * .38;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const height = 20 / count;
    const top = 10 - index * height, bottom = top - height * .87;
    function corner(x, z, y) {
      const px = x * cos + z * sin;
      const py = (z * cos - x * sin) / Math.sqrt(3) - y * Math.sqrt(2 / 3);
      return px.toFixed(2) + ',' + py.toFixed(2);
    }
    const corners = [[-10,-10], [10,-10], [10,10], [-10,10]];
    const upper = corners.map(([x,z]) => corner(x,z,top));
    const lower = corners.map(([x,z]) => corner(x,z,bottom));
    const group = document.createElementNS(ns, 'g');
    const faces = [
      [upper[3], upper[0], lower[0], lower[3]],
      [upper[2], upper[3], lower[3], lower[2]],
      upper,
    ];
    const fills = ['color-mix(in srgb, currentColor 68%, black)', 'color-mix(in srgb, currentColor 90%, black)', 'currentColor'];
    faces.forEach((points, i) => {
      const face = document.createElementNS(ns, 'polygon');
      face.setAttribute('points', points.join(' '));
      face.setAttribute('fill', fills[i]);
      group.append(face);
    });
    return group;
  }
  return samples => {
    if (samples.length === lastColors.length && samples.every((color, i) => color === lastColors[i])) return;
    lastColors = samples;
    if (samples.length !== layers.length) {
      layers = samples.map((_, i) => slice(i, samples.length));
      svg.replaceChildren(...layers.slice().reverse());
    }
    layers.forEach((layer, i) => layer.setAttribute('color', samples[i]));
    // The hero can change every frame. Publish the latest cube at most twice a second.
    if (iconTimer === null) {
      const delay = 500 - (performance.now() - lastIconUpdate);
      if (delay <= 0) updateIcon();
      else iconTimer = setTimeout(updateIcon, delay);
    }
  };
}
