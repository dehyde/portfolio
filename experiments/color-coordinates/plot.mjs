import { axesFor, positionOf, hex, channelGuides, channelTrack, clamp, controlPosition, lerp, spaces } from './model.mjs?v=no-hue-badge';
import { cameraTransform } from './camera.mjs?v=curve-routes';
import { projectedCloud, screenCloud, sliceContours } from './cloud.mjs?v=pair-paths';
import { createThirdColorSampler } from './story-third-color.mjs?v=1';

const thirdSamplers = new WeakMap();

// Each half shows saturation from neutral to its hue on the ring.
export function hslSaturationReference(yaw) {
  const direction = [Math.cos(yaw), 0, Math.sin(yaw)];
  const points = Array.from({ length: 49 }, (_, i) => {
    const amount = i / 24 - 1;
    const position = direction.map(component => component * amount);
    return { position, color: spaces.hsl.color(spaces.hsl.unproject(position)) };
  });
  return { points, labels: [{ text: 'S', position: direction }] };
}

function strokePath(ctx, path, color, width) {
  if (!path.length) return;
  ctx.beginPath();
  ctx.moveTo(path[0][0], path[0][1]);
  for (const [x, y] of path.slice(1)) ctx.lineTo(x, y);
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke();
}
function disc(ctx, x, y, radius, fill) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

const endpointRadius = 8.5;
export function endpointGrowth(touch) {
  return touch ? 37 - endpointRadius : 16;
}

function colorPoint(ctx, x, y, radius, rgb) {
  disc(ctx, x, y, radius, '#252525');
  disc(ctx, x, y, Math.max(0, radius - 1.3), '#ffffff');
  disc(ctx, x, y, Math.max(0, radius - 3.2), hex(rgb));
}

const contourOpacity = 0.06;
const contourColor = '#ffffff';
const layerGeometry = new WeakMap();
const layerImages = new WeakMap();
const silhouettePatterns = new WeakMap();
const shadowBuffers = new WeakMap();
let silhouetteNoise;

function gamutMesh(space) {
  if (!layerGeometry.has(space)) layerGeometry.set(space, space.boundarySurface());
  return layerGeometry.get(space);
}

function nearestDepth(space, project) {
  let front = -Infinity;
  for (const triangle of gamutMesh(space)) {
    for (const point of triangle) front = Math.max(front, project(point)[2]);
  }
  return front;
}

function silhouetteDither(ctx) {
  if (!silhouetteNoise) {
    silhouetteNoise = document.createElement('canvas');
    silhouetteNoise.width = silhouetteNoise.height = 128;
    const noiseContext = silhouetteNoise.getContext('2d');
    const pixels = noiseContext.createImageData(128, 128);
    let seed = 0x12345678;
    for (let i = 3; i < pixels.data.length; i += 4) {
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
      pixels.data[i] = (seed >>> 24) * 0.28;
    }
    noiseContext.putImageData(pixels, 0, 0);
  }
  if (!silhouettePatterns.has(ctx)) {
    silhouettePatterns.set(ctx, ctx.createPattern(silhouetteNoise, 'repeat'));
  }
  return silhouettePatterns.get(ctx);
}

function appendFace(path, polygon) {
  if (polygon.length < 3) return;
  const [a, b, c] = polygon;
  const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (Math.abs(area) < 1e-8) return;
  const vertices = area < 0 ? [...polygon].reverse() : polygon;
  path.moveTo(vertices[0][0], vertices[0][1]);
  for (let i = 1; i < vertices.length; i++) path.lineTo(vertices[i][0], vertices[i][1]);
  path.closePath();
}

const convexVertices = new WeakMap();

// Orthographic projection preserves convexity. A cube or cylinder therefore has
// one exterior screen polygon, even when many mesh faces project onto its interior.
function convexFootprint(triangles, project) {
  if (!convexVertices.has(triangles)) {
    const unique = new Map();
    for (const face of triangles) for (const point of face) unique.set(point.join(','), point);
    convexVertices.set(triangles, [...unique.values()]);
  }
  const points = convexVertices.get(triangles).map(project).sort((a,b) => a[0]-b[0] || a[1]-b[1]);
  function half(input) {
    const hull = [];
    for (const point of input) {
      while (hull.length >= 2) {
        const a = hull.at(-2), b = hull.at(-1);
        if ((b[0]-a[0])*(point[1]-a[1]) > (b[1]-a[1])*(point[0]-a[0])) break;
        hull.pop();
      }
      hull.push(point);
    }
    hull.pop();
    return hull;
  }
  const lower = half(points);
  return lower.concat(half(points.reverse()));
}

const silhouetteMeshes = new WeakMap();

// Keep shared edge identities across the six separately sampled faces of Lab.
function silhouetteMesh(triangles) {
  if (silhouetteMeshes.has(triangles)) return silhouetteMeshes.get(triangles);
  const vertices = [], edges = [], vertexIds = new Map(), edgeIds = new Map();
  function vertexId(point) {
    const key = point.join(',');
    if (!vertexIds.has(key)) {
      vertexIds.set(key, vertices.length);
      vertices.push(point);
    }
    return vertexIds.get(key);
  }
  function directedEdge(a, b) {
    const low = Math.min(a, b), high = Math.max(a, b);
    const key = low + '/' + high;
    if (!edgeIds.has(key)) {
      edges.push([low, high]);
      edgeIds.set(key, edges.length);
    }
    return (a < b ? 1 : -1) * edgeIds.get(key);
  }
  const faces = triangles.map(triangle => {
    const [a, b, c] = triangle.map(vertexId);
    return { a, b, c, sides: [directedEdge(a, b), directedEdge(b, c), directedEdge(c, a)] };
  });
  const mesh = { vertices, edges, faces, winding: new Int32Array(edges.length) };
  silhouetteMeshes.set(triangles, mesh);
  return mesh;
}

// Cancel oppositely directed edges in the projection. The remaining closed
// contours have the same nonzero fill as the triangle union, including concavities.
function meshFootprint(triangles, project) {
  const { vertices, edges, faces, winding } = silhouetteMesh(triangles);
  const points = vertices.map(project);
  winding.fill(0);
  for (const face of faces) {
    const a = points[face.a], b = points[face.b], c = points[face.c];
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(area) < 1e-8) continue;
    const orientation = Math.sign(area);
    for (const side of face.sides) winding[Math.abs(side) - 1] += orientation * Math.sign(side);
  }
  const outgoing = new Map();
  winding.forEach((count, i) => {
    if (!count) return;
    const [low, high] = edges[i];
    const from = count > 0 ? low : high, to = count > 0 ? high : low;
    if (!outgoing.has(from)) outgoing.set(from, []);
    const neighbors = outgoing.get(from);
    for (let n = 0; n < Math.abs(count); n++) neighbors.push(to);
  });
  const path = new Path2D();
  for (const [start, neighbors] of outgoing) {
    while (neighbors.length) {
      path.moveTo(points[start][0], points[start][1]);
      let id = start;
      do {
        id = outgoing.get(id).pop();
        path.lineTo(points[id][0], points[id][1]);
      } while (id !== start);
      path.closePath();
    }
  }
  return path;
}

export function drawSilhouette(ctx, mask, outline, triangles, project, width, height, dpi, zoom, visibility = 1, cutDepth = null, convex = false, drawShadow = true, outlineOpacity = contourOpacity) {
  const expansion = (64 * zoom) / 0.85;
  const blur = (96 * zoom) / 0.85;
  const padding = expansion + blur * 2;
  const maskWidth = Math.ceil((width + padding * 2) * dpi);
  const maskHeight = Math.ceil((height + padding * 2) * dpi);
  // The wide penumbra carries no fine detail. Rasterize it separately so orbiting
  // does not require a viewport-sized native-resolution shadow blur on every frame.
  const shadowScale = Math.min(dpi, 0.35);
  const shadowMaskWidth = Math.ceil((width + 2 * padding) * shadowScale);
  const shadowMaskHeight = Math.ceil((height + 2 * padding) * shadowScale);
  if (mask.width !== shadowMaskWidth) mask.width = shadowMaskWidth;
  if (mask.height !== shadowMaskHeight) mask.height = shadowMaskHeight;
  const maskContext = mask.getContext('2d');
  maskContext.setTransform(shadowScale, 0, 0, shadowScale, padding * shadowScale, padding * shadowScale);
  maskContext.clearRect(-padding, -padding, mask.width / shadowScale, mask.height / shadowScale);
  let path = new Path2D();
  if (convex && cutDepth === null) {
    const hull = convexFootprint(triangles, project);
    if (hull.length >= 3) {
      path.moveTo(hull[0][0], hull[0][1]);
      for (const [x, y] of hull.slice(1)) path.lineTo(x, y);
      path.closePath();
    }
  } else if (cutDepth === null) {
    path = meshFootprint(triangles, project);
  } else {
    for (const triangle of triangles) {
      const polygon = triangle.map(project);
      const retained = [];
      for (let i = 0; i < polygon.length; i++) {
        const a = polygon[i], b = polygon[(i + 1) % polygon.length];
        if (a[2] <= cutDepth) retained.push(a);
        if ((a[2] - cutDepth) * (b[2] - cutDepth) < 0) {
          const t = (cutDepth - a[2]) / (b[2] - a[2]);
          retained.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t)]);
        }
      }
      appendFace(path, retained);
    }
  }
  // Blur the expanded mask as a single shape to keep triangle edges invisible.
  maskContext.fillStyle = '#ffffff';
  maskContext.strokeStyle = '#ffffff';
  maskContext.lineWidth = expansion * 2;
  maskContext.lineJoin = 'round';
  maskContext.fill(path);
  maskContext.stroke(path);

  if (drawShadow) {
    // Draw only the shadow. The opaque mask sits just beyond the right edge.
    const offset = width + padding + 1;
    let shadow = shadowBuffers.get(mask);
    if (!shadow) {
      shadow = document.createElement('canvas');
      shadowBuffers.set(mask, shadow);
    }
    const sw = Math.ceil(width * shadowScale), sh = Math.ceil(height * shadowScale);
    if (shadow.width !== sw) shadow.width = sw;
    if (shadow.height !== sh) shadow.height = sh;
    const soft = shadow.getContext('2d');
    soft.clearRect(0, 0, sw, sh);
    soft.save();
    soft.shadowColor = `rgba(0,0,0,${0.46 * visibility})`;
    soft.shadowBlur = blur * shadowScale;
    soft.shadowOffsetX = -offset * shadowScale;
    soft.drawImage(mask, (offset - padding) * shadowScale, -padding * shadowScale);
    soft.restore();
    ctx.drawImage(shadow, 0, 0, sw / shadowScale, sh / shadowScale);

    // Dither the shadow's alpha at device-pixel resolution before it meets the background.
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = silhouetteDither(ctx);
    ctx.fillRect(0, 0, Math.ceil(width * dpi), Math.ceil(height * dpi));
    ctx.restore();
  }

  if (!outline) return path;

  // Subtract the inner shape from a slightly larger one, leaving only its outer contour.
  if (outline.width !== maskWidth) outline.width = maskWidth;
  if (outline.height !== maskHeight) outline.height = maskHeight;
  const outlineContext = outline.getContext('2d');
  outlineContext.setTransform(dpi, 0, 0, dpi, padding * dpi, padding * dpi);
  outlineContext.clearRect(-padding, -padding, outline.width / dpi, outline.height / dpi);
  outlineContext.save();
  outlineContext.fillStyle = contourColor;
  outlineContext.strokeStyle = contourColor;
  outlineContext.lineJoin = 'round';
  const contourOffset = (16 * zoom) / 0.85;
  outlineContext.lineWidth = (contourOffset + 1) * 2;
  outlineContext.fill(path);
  outlineContext.stroke(path);
  outlineContext.globalCompositeOperation = 'destination-out';
  outlineContext.lineWidth = contourOffset * 2;
  outlineContext.fill(path);
  outlineContext.stroke(path);
  outlineContext.restore();

  ctx.save();
  ctx.globalAlpha = outlineOpacity * visibility;
  ctx.drawImage(outline, -padding, -padding, outline.width / dpi, outline.height / dpi);
  ctx.restore();
  return path;
}

function roundedSliceOutline(contours) {
  const cornerLength = 6;
  const outline = new Path2D();
  for (const contour of contours) {
    contour.forEach(([x, y], i) => {
      const previous = contour[(i + contour.length - 1) % contour.length];
      const next = contour[(i + 1) % contour.length];
      const inset = ([px, py]) => {
        const t = Math.min(0.5, cornerLength / Math.hypot(px - x, py - y));
        return [lerp(x, px, t), lerp(y, py, t)];
      };
      const start = inset(previous);
      if (i === 0) outline.moveTo(...start);
      else outline.lineTo(...start);
      outline.quadraticCurveTo(x, y, ...inset(next));
    });
    outline.closePath();
  }
  return outline;
}

function distanceToSliceEdge(x, y, contours) {
  let nearest = Infinity;
  for (const contour of contours) {
    for (let i = 0; i < contour.length; i++) {
      const [ax, ay] = contour[i];
      const [bx, by] = contour[(i + 1) % contour.length];
      const dx = bx - ax, dy = by - ay;
      const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy));
      nearest = Math.min(nearest, (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2);
    }
  }
  return Math.sqrt(nearest);
}

function strokePlus(ctx, x, y, arm, lineWidth, color, scale) {
  const width = Math.max(1, lineWidth * scale);
  const lower = Math.floor(width);
  const blend = width - lower;
  const opacity = ctx.globalAlpha;
  const snappedArm = Math.max(1, Math.round(arm * scale)) / scale;

  const stroke = (pixels, alpha) => {
    if (alpha <= 0) return;
    const offset = (pixels % 2) / 2;
    const px = (Math.round(x * scale - offset) + offset) / scale;
    const py = (Math.round(y * scale - offset) + offset) / scale;
    ctx.beginPath();
    ctx.moveTo(px - snappedArm, py);
    ctx.lineTo(px + snappedArm, py);
    ctx.moveTo(px, py - snappedArm);
    ctx.lineTo(px, py + snappedArm);
    ctx.strokeStyle = color;
    ctx.lineWidth = pixels / scale;
    ctx.globalAlpha = alpha;
    ctx.stroke();
  };

  const outerAlpha = opacity * blend;
  stroke(lower + 1, outerAlpha);
  stroke(lower, (opacity - outerAlpha) / (1 - outerAlpha));
  ctx.globalAlpha = opacity;
}

// Each grid mark eases between a small background cross and the slice surface as the rim passes.
function sliceMembership(cache, index, inside, timestamp, reducedMotion) {
  const target = inside ? 1 : 0;
  const marks = cache.membership;
  let mark = marks.get(index);
  if (!mark && !inside) return 0;
  if (!mark || mark.target !== target) {
    mark = { start: mark?.value ?? 0, target, started: timestamp };
    marks.set(index, mark);
  }
  const t = reducedMotion ? 1 : clamp((timestamp - mark.started) / 110);
  mark.value = lerp(mark.start, target, t * t * (3 - 2 * t));
  if (t < 1) cache.gridAnimating = true;
  else if (!inside) marks.delete(index);
  return mark.value;
}

function plusGrid(amount, displayScale, emphasis = 0) {
  // Screen spacing stays fixed as the model grows. Only thumbnails use a finer grid.
  // The opening animation scales the whole canvas after drawing.
  const lineWidth = (.65 - .1 * amount) / displayScale;
  const held = Math.max(0, emphasis);
  return {
    spacing: lerp(23, 7, amount) / displayScale, arm: (2.7 - 1.2 * amount) / displayScale, lineWidth,
    heldWidth: lineWidth * (1 + held), heldAlpha: lerp(.45, .24, amount) + .15 * held,
  };
}

function drawCloud(ctx, mode, space, triangles, transform, width, height, zoom, amount, displayScale, narrow, gridEmphasis, section, timestamp, reducedMotion, cache) {
  ctx.save();
  if (mode === 'grid') {
    const { spacing, arm, lineWidth, heldWidth, heldAlpha } = plusGrid(amount, displayScale, gridEmphasis);
    const grid = {
      x: width / 2,
      y: narrow ? height / 2 - 24 * (1 - amount) : height / 2,
      // Depth sampling follows the projected volume independently of spacing.
      scale: lerp(zoom / .85, 1, amount),
    };
    const sliceDepth = section?.depth ?? null;
    const fill = section?.fill ?? 0;
    const points = screenCloud(space, triangles, transform, width, height, spacing, grid, sliceDepth);
    const contours = section ? cache.dragContours ??= sliceContours(triangles, transform.project, sliceDepth) : [];
    const fullArm = spacing * 0.49;
    const fullWidth = spacing * 0.72;
    const fullRadius = Math.hypot(fullArm, fullWidth / 2);
    ctx.lineCap = 'butt';
    const pixelScale = ctx.getTransform().a;
    for (const [index, { x, y, rgb, inSlice }] of points.entries()) {
      const inside = section ? sliceMembership(cache, index, inSlice, timestamp, reducedMotion) : 0;
      const surface = fill * inside;
      const quiet = fill * (1 - inside) + (1 - fill) * Math.max(0, -gridEmphasis);
      const normal = Math.max(0, 1 - quiet - surface);
      let taper = 0;
      if (surface > 0) {
        const distance = distanceToSliceEdge(x, y, contours);
        const edge = clamp(distance / spacing);
        taper = Math.min(edge * edge * (3 - 2 * edge), Math.max(0, (distance - 7) / fullRadius));
      }
      const weight = heldWidth * normal + lineWidth * quiet + fullWidth * taper * surface;
      const armLength = arm * (normal + 0.45 * quiet) + fullArm * taper * surface;
      ctx.globalAlpha = heldAlpha * normal + 0.20 * quiet + 0.28 * surface;
      if (armLength > 0 && weight > 0) strokePlus(ctx, x, y, armLength, weight, hex(rgb), pixelScale);
    }
    if (section?.rim > 0) {
      const outline = cache.dragOutline ??= roundedSliceOutline(contours);
      ctx.globalAlpha = contourOpacity * section.rim;
      ctx.lineWidth = 1.1;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = contourColor;
      ctx.stroke(outline);
    }
  } else {
    const radius = 0.65 - 0.15 * amount;
    for (const { x, y, color, opacity } of projectedCloud(space, transform.project)) {
      ctx.globalAlpha = opacity * (1 - 0.18 * amount);
      disc(ctx, x, y, radius, color);
    }
  }
  ctx.restore();
}

function drawReferenceLayers(canvas, ctx, space, camera, scene, transform, dpi, miniature, amount = miniature ? 1 : 0) {
  const showSilhouette = scene.showSilhouette && amount < 1;
  const { cloudMode } = scene;
  if (!showSilhouette && !scene.showBoundary && cloudMode === 'off') return;
  const mainGrid = !miniature && cloudMode === 'grid';
  const gridEmphasis = mainGrid ? scene.gridEmphasis ?? 0 : 0;
  const section = mainGrid ? scene.dragSlice : null;
  const rimEmphasis = section?.rim ?? 0;
  const fill = section?.fill ?? 0;
  const cutDepth = !miniature && showSilhouette && scene.cutaway ? scene.dragSlice?.depth ?? null : null;
  const sliceDepth = mainGrid ? scene.dragSlice?.depth ?? null : null;
  if (!layerImages.has(canvas))
    layerImages.set(canvas, { image: document.createElement('canvas') });
  const cache = layerImages.get(canvas);
  const key = [
    canvas.clientWidth,
    canvas.clientHeight,
    dpi,
    camera.yaw,
    camera.pitch,
    camera.roll ?? 0,
    camera.zoom,
    scene.displayScale ?? 1,
    scene.silhouetteZoom,
    scene.contourOpacity,
    cloudMode,
    scene.showBoundary,
    scene.boundaryWidth,
    scene.showContour,
    showSilhouette,
    miniature,
    amount,
    scene.transitionNarrow,
    Boolean(scene.storySilhouette),
    scene.presentation?.volume,
    scene.presentation?.cubeConstruction?.channels,
  ].join('/');
  const viewChanged = space !== cache.space || key !== cache.key;
  const depthChanged = sliceDepth !== cache.sliceDepth;
  const silhouetteChanged = viewChanged || cutDepth !== cache.cutDepth;
  // During high-density Lab motion, use a smaller buffer for the soft silhouette.
  // Request a single native-resolution refinement after the last camera change.
  if (silhouetteChanged) {
    clearTimeout(cache.refinement);
    cache.refinement = 0;
    if (showSilhouette && space === spaces.lab && dpi > 1 && scene.requestRender) {
      cache.refinement = setTimeout(() => {
        cache.refinement = 0;
        scene.requestRender();
      }, cache.space === space ? 120 : 450);
    }
  }
  const movingLab = space === spaces.lab && (cache.refinement || scene.liveTransition);
  const silhouetteDpi = dpi > 1 && movingLab ? .75 : dpi;
  const refine = showSilhouette && cache.silhouetteDpi !== silhouetteDpi;
  if (viewChanged || !section) cache.membership = null;
  if (section) cache.membership ??= new Map();
  if (viewChanged || depthChanged) {
    cache.dragContours = null;
    cache.dragOutline = null;
  }
  if (refine || cache.gridAnimating || fill !== cache.fill || viewChanged || depthChanged || cutDepth !== cache.cutDepth || rimEmphasis !== cache.rimEmphasis || gridEmphasis !== cache.gridEmphasis) {
    cache.gridAnimating = false;
    const image = cache.image;
    if (image.width !== canvas.width) image.width = canvas.width;
    if (image.height !== canvas.height) image.height = canvas.height;
    const layer = image.getContext('2d');
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    layer.setTransform(dpi, 0, 0, dpi, 0, 0);
    layer.clearRect(0, 0, width, height);
    const channels = scene.presentation?.cubeConstruction?.channels;
    const mesh = gamutMesh(space);
    const triangles = channels
      ? mesh.map(face => face.map(point => growRgbPoint(point, channels)))
      : mesh;
    if (showSilhouette) {
      if (refine || silhouetteChanged || !cache.silhouette) {
        cache.silhouette ??= document.createElement('canvas');
        cache.mask ??= document.createElement('canvas');
        if (scene.showContour !== false) cache.outline ??= document.createElement('canvas');
        cache.silhouetteDpi = silhouetteDpi;
        const sw = Math.round(width * silhouetteDpi), sh = Math.round(height * silhouetteDpi);
        if (cache.silhouette.width !== sw) cache.silhouette.width = sw;
        if (cache.silhouette.height !== sh) cache.silhouette.height = sh;
        const silhouette = cache.silhouette.getContext('2d');
        silhouette.setTransform(silhouetteDpi, 0, 0, silhouetteDpi, 0, 0);
        silhouette.clearRect(0, 0, width, height);
        cache.footprint = drawSilhouette(
          silhouette,
          cache.mask,
          scene.showContour === false ? null : cache.outline,
          triangles,
          transform.project,
          width,
          height,
          silhouetteDpi,
          scene.silhouetteZoom ?? camera.zoom,
          1 - amount,
          cutDepth,
          space === spaces.rgb || space === spaces.hsl,
          !scene.storySilhouette,
          scene.contourOpacity ?? contourOpacity,
        );

      }
      layer.drawImage(cache.silhouette, 0, 0, width, height);
    }
    if (scene.showBoundary) {
      const color = miniature ? 'rgba(66,66,66,.16)' : 'rgba(227,227,227,.16)';
      for (const path of space.frame) strokePath(layer, path.map(transform.project), color, scene.boundaryWidth ?? 0.85);
    }
    if (cloudMode !== 'off') {
      // Fade the footprint clip in with the surface, including marks straddling its edge.
      const softenClip = cutDepth !== null && mainGrid && fill > 0 && fill < 1;
      let gridLayer = layer;
      if (softenClip) {
        cache.gridImage ??= document.createElement('canvas');
        if (cache.gridImage.width !== image.width) cache.gridImage.width = image.width;
        if (cache.gridImage.height !== image.height) cache.gridImage.height = image.height;
        gridLayer = cache.gridImage.getContext('2d');
        gridLayer.setTransform(dpi, 0, 0, dpi, 0, 0);
        gridLayer.clearRect(0, 0, width, height);
      }
      gridLayer.save();
      if (cutDepth !== null && mainGrid && fill === 1) gridLayer.clip(cache.footprint);
      drawCloud(
        gridLayer,
        cloudMode,
        space,
        triangles,
        transform,
        width,
        height,
        camera.zoom,
        amount,
        scene.displayScale ?? 1,
        scene.transitionNarrow ?? width < 600,
        gridEmphasis,
        section,
        scene.timestamp,
        scene.reducedMotion,
        cache,
      );
      gridLayer.restore();
      if (softenClip) {
        gridLayer.save();
        gridLayer.globalCompositeOperation = 'destination-in';
        // Outside the footprint keeps a fraction of its alpha until the cut settles.
        cache.clipMask ??= document.createElement('canvas');
        if (cache.clipMask.width !== image.width) cache.clipMask.width = image.width;
        if (cache.clipMask.height !== image.height) cache.clipMask.height = image.height;
        const mask = cache.clipMask.getContext('2d');
        mask.setTransform(dpi, 0, 0, dpi, 0, 0);
        mask.clearRect(0, 0, width, height);
        mask.globalAlpha = 1 - fill;
        mask.fillRect(0, 0, width, height);
        mask.globalAlpha = 1;
        mask.fill(cache.footprint);
        gridLayer.drawImage(cache.clipMask, 0, 0, width, height);
        gridLayer.restore();
        layer.drawImage(cache.gridImage, 0, 0, width, height);
      }
    }
    cache.space = space;
    cache.key = key;
    cache.gridEmphasis = gridEmphasis;
    cache.sliceDepth = sliceDepth;
    cache.cutDepth = cutDepth;
    cache.rimEmphasis = rimEmphasis;
    cache.fill = fill;
  }
  if (scene.storySilhouette) {
    const target = scene.storySilhouette;
    const targetDpi = Math.min(window.devicePixelRatio || 1, 2);
    const width = target.clientWidth, height = target.clientHeight;
    const bw = Math.round(width * targetDpi), bh = Math.round(height * targetDpi);
    if (target.width !== bw) target.width = bw;
    if (target.height !== bh) target.height = bh;
    const background = target.getContext('2d');
    background.setTransform(targetDpi, 0, 0, targetDpi, 0, 0);
    background.clearRect(0, 0, width, height);
    if (showSilhouette && width && height) {
      const sourceRect = canvas.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const dx = sourceRect.left - targetRect.left, dy = sourceRect.top - targetRect.top;
      const project = point => {
        const projected = transform.project(point);
        return [projected[0] + dx, projected[1] + dy, projected[2]];
      };
      const channels = scene.presentation?.cubeConstruction?.channels;
      const mesh = gamutMesh(space);
      const triangles = channels ? mesh.map(face => face.map(point => growRgbPoint(point, channels))) : mesh;
      cache.storyMask ??= document.createElement('canvas');
      background.save();
      background.globalAlpha = ctx.globalAlpha;
      drawSilhouette(background, cache.storyMask, null, triangles, project, width, height, targetDpi, scene.silhouetteZoom ?? camera.zoom, 1 - amount, cutDepth, space === spaces.rgb || space === spaces.hsl);
      background.restore();
    }
  }
  ctx.drawImage(cache.image, 0, 0, canvas.clientWidth, canvas.clientHeight);
  return cache.gridAnimating;
}

export function drawAxes(ctx, axes, project, miniature, amount = miniature ? 1 : 0, hueAxis = null) {
  const segments = [];
  for (const axis of axes) {
    const path = axis.points.map(({ position }) => project(position));
    for (let i = 1; i < path.length; i++) {
      segments.push({
        from: path[i - 1],
        to: path[i],
        start: axis.points[i - 1].color,
        end: axis.points[i].color,
        depth: (path[i - 1][2] + path[i][2]) / 2,
        width: 1.7 - 0.5 * amount - (axis === hueAxis ? 0.45 * amount : 0),
      });
    }
  }
  segments.sort((a, b) => a.depth - b.depth);
  for (const { from, to, start, end, width } of segments) {
    const ramp = ctx.createLinearGradient(from[0], from[1], to[0], to[1]);
    ramp.addColorStop(0, hex(start));
    ramp.addColorStop(1, hex(end));
    strokePath(ctx, [from, to], ramp, width);
  }
}

// Repaint only portions of axes that pass in front of the projected curve.
export function drawForegroundAxes(ctx, axes, project, curve, amount, hueAxis = null) {
  if (curve.length < 2) return;
  const curveRadius = (9 - 5 * amount) / 2 + 2;
  const radiusSquared = curveRadius ** 2;
  // Cull non-overlapping curve segments once per axis segment, before testing individual pixels.
  const segments = curve.slice(1).map((b, i) => {
    const a = curve[i], dx = b[0] - a[0], dy = b[1] - a[1];
    return { a, b, dx, dy, span: dx*dx + dy*dy,
      left: Math.min(a[0], b[0]) - curveRadius, right: Math.max(a[0], b[0]) + curveRadius,
      top: Math.min(a[1], b[1]) - curveRadius, bottom: Math.max(a[1], b[1]) + curveRadius };
  });
  for (const axis of axes) {
    const points = axis.points.map(({ position }) => project(position));
    for (let i = 1; i < points.length; i++) {
      const from = points[i - 1], to = points[i];
      const left = Math.min(from[0], to[0]), right = Math.max(from[0], to[0]);
      const top = Math.min(from[1], to[1]), bottom = Math.max(from[1], to[1]);
      const nearby = segments.filter(s => s.right >= left && s.left <= right && s.bottom >= top && s.top <= bottom);
      if (!nearby.length) continue;
      const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
      const steps = Math.max(1, Math.ceil(length / 2));
      const ramp = ctx.createLinearGradient(from[0], from[1], to[0], to[1]);
      ramp.addColorStop(0, hex(axis.points[i - 1].color));
      ramp.addColorStop(1, hex(axis.points[i].color));
      for (let j = 0; j < steps; j++) {
        const t = (j + 0.5) / steps;
        const x = lerp(from[0], to[0], t), y = lerp(from[1], to[1], t);
        const depth = lerp(from[2], to[2], t);
        let foreground = false;
        for (const { a, b, dx, dy, span } of nearby) {
          const u = span ? clamp(((x - a[0]) * dx + (y - a[1]) * dy) / span) : 0;
          if ((x - lerp(a[0], b[0], u)) ** 2 + (y - lerp(a[1], b[1], u)) ** 2 <= radiusSquared &&
              depth > lerp(a[2], b[2], u) + 1e-6) {
            foreground = true;
            break;
          }
        }
        if (foreground) {
          const start = j / steps, end = (j + 1) / steps;
          strokePath(ctx, [
            [lerp(from[0], to[0], start), lerp(from[1], to[1], start)],
            [lerp(from[0], to[0], end), lerp(from[1], to[1], end)],
          ], ramp, 1.7 - 0.5 * amount - (axis === hueAxis ? 0.45 * amount : 0));
        }
      }
    }
  }
}

const around = ([x, y], radius) => ({
  left: x - radius,
  right: x + radius,
  top: y - radius,
  bottom: y + radius,
});

function pointTagBounds(x, y) {
  return { left: x + 14, top: y - 19, right: x + 39, bottom: y - 2 };
}

function placeLabel(x, y, labelWidth, width, height, obstacles, direction) {
  let best,
    minimumOverlap = Infinity;
  for (const gap of [10, 26, 46]) {
    for (const turn of [0, 1, -1, 2, -2, 3, -3, 4]) {
      const angle = direction + (turn * Math.PI) / 4;
      const left = Math.min(
        width - labelWidth - 4,
        Math.max(4, x + Math.cos(angle) * (labelWidth / 2 + gap) - labelWidth / 2),
      );
      const middle = Math.min(height - 12, Math.max(12, y + Math.sin(angle) * (5 + gap)));
      const box = {
        left: left - 3,
        top: middle - 8,
        right: left + labelWidth + 3,
        bottom: middle + 8,
      };
      const overlap = obstacles.reduce(
        (area, other) =>
          area +
          Math.max(0, Math.min(box.right, other.right) - Math.max(box.left, other.left)) *
            Math.max(0, Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top)),
        0,
      );
      if (overlap < minimumOverlap) {
        best = { left, middle, box };
        minimumOverlap = overlap;
      }
      if (overlap === 0) return best;
    }
  }
  return best;
}

function drawAxisLabels(ctx, axes, project, width, height, obstacles) {
  ctx.save();
  ctx.font = '500 11px ui-monospace, monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#e6e6e6';
  ctx.strokeStyle = '#272727';
  ctx.lineWidth = 3;
  for (const { text, position, fullPosition, opacity = 1 } of axes.flatMap((axis) => axis.labels)) {
    const [x, y] = project(position);
    if (x < 0 || x > width || y < 0 || y > height) continue;
    const labelWidth = ctx.measureText(text).width;
    // Growing axes keep the same label bearing all the way to their full tip.
    const [endX, endY] = fullPosition ? project(fullPosition) : [x, y];
    const direction = Math.atan2(endY - height / 2, endX - width / 2);
    const best = placeLabel(x, y, labelWidth, width, height, obstacles, direction);
    ctx.save();
    ctx.globalAlpha *= opacity;
    const nearX = Math.max(best.box.left, Math.min(x, best.box.right));
    const nearY = Math.max(best.box.top, Math.min(y, best.box.bottom));
    if (Math.hypot(x - nearX, y - nearY) > 15) {
      ctx.save();
      strokePath(
        ctx,
        [
          [x, y],
          [nearX, nearY],
        ],
        'rgba(220,220,220,.45)',
        0.8,
      );
      ctx.restore();
    }
    ctx.strokeText(text, best.left, best.middle);
    ctx.fillText(text, best.left, best.middle);
    ctx.restore();
    obstacles.push(best.box);
  }
  ctx.restore();
}

function drawChannelTrack(ctx, track, isEndpoint, center) {
  const points = track.points;
  const path = points.map(sample => sample.point);
  if (!isEndpoint) {
    ctx.save();
    ctx.setLineDash([4, 5]);
    const distance = Math.min(300, Math.min(ctx.canvas.clientWidth, ctx.canvas.clientHeight) * 0.45);
    for (let i = 1; i < path.length; i++) {
      const point = path[i];
      const fade = 0.12 + 0.88 * clamp(1 - Math.hypot(point[0] - center[0], point[1] - center[1]) / distance);
      const edge = 0.12 + 0.88 * clamp(Math.min(point[0], point[1], ctx.canvas.clientWidth - point[0], ctx.canvas.clientHeight - point[1]) / 55);
      ctx.globalAlpha = 0.4 * fade * edge;
      ctx.lineDashOffset = -i * 3;
      strokePath(ctx, [path[i - 1], point], '#aeaeae', 1);
    }
    ctx.restore();
    return;
  }
  const width = 2.75;
  ctx.save();
  ctx.fillStyle = 'rgba(224, 224, 224, 0.18)';
  for (const ring of track.rings) {
    ctx.beginPath();
    appendFace(ctx, ring);
    ctx.fill();
  }
  strokePath(ctx, path, '#131313', width + 2);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    strokePath(ctx, [a.point, b.point], hex(b.rgb), width);
  }
  ctx.restore();
}

function drawChannelHandle(ctx, guide, channel, hot) {
  const { x, y, path } = guide;
  strokePath(ctx, path, hot ? '#fff' : '#999', 1);
  const previous = path.at(-2);
  const angle = Math.atan2(y - previous[1], x - previous[0]);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  for (const sign of [-1, 1]) {
    strokePath(ctx, [[sign * 10, -2.5], [sign * 13, 0], [sign * 10, 2.5]],
      hot ? '#fff' : '#c8c8c8', 1.3);
  }
  ctx.restore();
  disc(ctx, x, y, 8, hot ? '#ededed' : '#303030');
  ctx.lineWidth = 1;
  ctx.strokeStyle = hot ? '#fff' : '#aaa';
  ctx.stroke();
  ctx.fillStyle = hot ? '#222' : '#eee';
  ctx.font = 'bold 9px ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(channel.name, x, y);
}

export function guideAt(x, y, touch, guides, radius = touch ? 16 : 14) {
  return guides?.reduce((best, guide) => {
    const distance = Math.hypot(x - guide.x, y - guide.y);
    return distance < radius && (!best || distance < best.distance) ? { guide, distance } : best;
  }, null)?.guide;
}

function growRgbPoint(position, channels) {
  return position.map((v, i) => lerp(-1, v, channels[i]));
}

// Grow the same RGB frame used by the playground from its black corner.
function drawRgbConstruction(ctx, project, axes, { channels, opacity }) {
  const rgb = spaces.rgb;
  const corner = rgb.position([0, 0, 0]);
  const extend = position => growRgbPoint(position, channels);
  const origin = project(corner);
  ctx.save();
  ctx.globalAlpha *= opacity;

  // The channel axes are drawn last at full strength. Secondary edges
  // describe depth only as the plane opens into a cube.
  ctx.save();
  ctx.globalAlpha *= .28 * channels[2];
  for (const edge of rgb.frame) {
    const start = edge[0], end = edge.at(-1);
    // The regular axis renderer draws the three edges that start at black.
    if (start.every(v => v === -1) || start.some((v, i) => v === 1 && channels[i] === 0)) continue;
    const from = extend(start), to = extend(end);
    if (from.every((v, i) => v === to[i])) continue;
    const a = project(from), b = project(to);
    const ramp = ctx.createLinearGradient(a[0], a[1], b[0], b[1]);
    ramp.addColorStop(0, hex(rgb.color(rgb.unproject(from))));
    ramp.addColorStop(1, hex(rgb.color(rgb.unproject(to))));
    strokePath(ctx, [a, b], ramp, 1.3);
  }
  ctx.restore();
  disc(ctx, origin[0], origin[1], 5, '#aaa');
  disc(ctx, origin[0], origin[1], 4, '#000');
  ctx.restore();
  return axes.flatMap((axis, i) => channels[i] === 0 ? [] : [{
    points: axis.points.map(({ position, color }) => ({
      position: extend(position), color: color.map(value => value * channels[i]),
    })),
    labels: channels[i] < .12 ? [] : axis.labels.map(label => ({
      ...label, position: extend(label.position), fullPosition: label.position,
      opacity: clamp((channels[i] - .12) / .14),
    })),
  }]);
}

export function drawPlot(canvas, space, camera, scene, miniature = false, transitionAmount = null) {
  const amount = transitionAmount ?? (miniature ? 1 : 0);
  if (scene.storySilhouette) scene.storySilhouette.getContext('2d').clearRect(0, 0, scene.storySilhouette.width, scene.storySilhouette.height);
  const w = canvas.clientWidth,
    h = canvas.clientHeight;
  if (!w || !h) return null;
  const displayDpi = window.devicePixelRatio || 1;
  const dpi = scene.nativeResolution ? displayDpi : Math.min(displayDpi, 2);
  const bw = Math.round(w * dpi),
    bh = Math.round(h * dpi);
  if (canvas.width !== bw || canvas.height !== bh) {
    canvas.width = bw;
    canvas.height = bh;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpi, 0, 0, dpi, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const scale = Math.min(w / (3.65 - 0.5 * amount), h / (3.35 - 0.3 * amount));
  // The story viewport can shrink independently of camera zoom. Scale the
  // silhouette's expansion and blur along with the model's projected size.
  if (scene.storySilhouette) {
    scene = { ...scene, silhouetteZoom: camera.zoom * scale / (w / 3.65) };
  }
  const centerY = (scene.transitionNarrow ?? w < 600) ? h / 2 - 24 * (1 - amount) : h / 2;
  const transform = cameraTransform(camera, w / 2, centerY, scale);
  const project = transform.project;
  const toScreen = (color) => project(positionOf(space, color));
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const view = scene.presentation;
  ctx.save();
  const build = view?.cubeConstruction;
  ctx.globalAlpha = build ? build.channels[1] : view?.referenceOpacity ?? 1;
  // Compress the HSL mesh about L=50%. Inverse projection stays in display
  // coordinates so each cross samples the lightness of the displayed slice.
  const volume = view?.volume ?? 1;
  const referenceTransform = build && build.channels[2] === 0 ? { ...transform, flatSurface: true } : volume === 1 ? transform : {
    ...transform,
    flatSurface: volume === 0,
    project: ([x, y, z]) => project([x, y * volume, z]),
  };
  const gridAnimating = ctx.globalAlpha > 0 && drawReferenceLayers(canvas, ctx, space, camera, build ? { ...scene, showContour: false, showBoundary: false } : scene, referenceTransform, dpi, miniature, amount);
  ctx.restore();
  const selected = scene.selected === null ? null : scene.controls[scene.selected];
  const allAxes = axesFor(
    space,
    scene.samples[scene.hoverSwatch]?.rgb ?? selected ?? scene.controls[0],
  );
  const showSaturation = !miniature && (scene.hoverAxis === 1 || scene.heldAxis === 1);
  let axes = space === spaces.hsl
    ? [...allAxes.filter((_, index) => index !== 1 || showSaturation), hslSaturationReference(camera.yaw)]
    : allAxes;
  if (view?.cubeConstruction) axes = drawRgbConstruction(ctx, project, axes, view.cubeConstruction);
  const hueAxis = space === spaces.hsl ? allAxes[0] : null;
  if (view?.axisMode === 'none') axes = [];
  if (view?.axisMode === 'hue') axes = [hueAxis];
  const axisOpacity = (view?.axisOpacity ?? 1) * (miniature ? 1 : 1 - (scene.axisFadeStrength ?? 0.6) * (scene.axisEmphasis ?? 0));
  ctx.save();
  ctx.globalAlpha *= axisOpacity;
  drawAxes(ctx, axes, project, miniature, amount, hueAxis);
  ctx.restore();
  const projectSample =
    space === scene.drawingSpace
      ? (sample) => project(sample.position)
      : (sample) => toScreen(sample.rgb);
  const curve = scene.path.map(projectSample);
  const stops = scene.controls.map((rgb, i) => {
    // White and black still have a position on the mobile lightness rail.
    if (i === 0 && view?.touchAxis != null && view.guideCoords) return project(space.position(view.guideCoords));
    return project(controlPosition(space, rgb, scene.freeHandles?.[i]));
  });
  const stopOpacity = i => (i === 0 ? view?.markerOpacity : i === stops.length - 1 ? view?.pair : view?.handles) ?? 1;
  const maxEndpointGrowth = endpointGrowth(false);
  const heldGrowth = (index) => Math.max(
    index === scene.endpointIndex ? scene.endpointGrowth : 0,
    index === 0 ? maxEndpointGrowth * (view?.markerFocus ?? 0) : 0,
  );
  const samples = scene.samples.map(projectSample);
  let thirdCandidate;
  if (!miniature && space === spaces.hsl && view?.thirdCandidate && view.thirdCandidate.opacity > 0) {
    const endpoints = [scene.controls[0], scene.controls.at(-1)];
    const key = [w, h, camera.yaw, camera.pitch, camera.roll, camera.zoom, ...endpoints.flat()].join('/');
    let cached = thirdSamplers.get(canvas);
    if (!cached || cached.key !== key) {
      cached = { key, sample: createThirdColorSampler(transform, endpoints, w, h) };
      thirdSamplers.set(canvas, cached);
    }
    thirdCandidate = cached.sample(view.thirdCandidate.phase);
  }
  const freeHandle = scene.freeHandles?.[scene.selected];
  const guideCoords = freeHandle && spaces[freeHandle.space] === space
    ? space.unproject(freeHandle.position)
    : view?.guideCoords;
  const guides = miniature || !selected || scene.hideChannelGuides
    ? []
    : channelGuides(space, selected, project, guideCoords)
      .filter(guide => view?.guideAxis == null || guide.index === view.guideAxis);
  if (!miniature) {
    ctx.save();
    ctx.globalAlpha = 1 - amount;
    const obstacles = [
      ...curve.map((point) => around(point, 5)),
      ...samples.map((point, i) => around(point, scene.hoverSwatch === i ? 14 : 6)),
      ...stops.flatMap((point, i) => build && !stopOpacity(i) ? [] : [around(point, 15 + heldGrowth(i))]),
      ...guides.map(({ x, y }) => around([x, y], 10)),
    ];
    if (thirdCandidate) {
      obstacles.push(around(thirdCandidate.screen, 20));
      obstacles.push(around([thirdCandidate.screen[0], thirdCandidate.screen[1] - 30], 20));
    }
    for (const [i, [x, y]] of stops.entries()) {
      if (i === scene.selected && scene.heldAxis != null) obstacles.push(pointTagBounds(x + heldGrowth(i), y));
    }
    ctx.save();
    ctx.globalAlpha *= view?.handles ?? 1;
    ctx.setLineDash([3, 5]);
    strokePath(ctx, [stops[0], stops[1]], 'rgba(194,194,194,0.45)', 1);
    strokePath(ctx, [stops[2], stops[3]], 'rgba(194,194,194,0.45)', 1);
    ctx.restore();
    const labelOpacity = (1 - (scene.axisEmphasis ?? 0)) * (view?.labelOpacity ?? 1);
    if (labelOpacity > 0) {
      ctx.save();
      ctx.globalAlpha *= labelOpacity;
      drawAxisLabels(ctx, axes, project, w, h, obstacles);
      ctx.restore();
    }
    ctx.restore();
  }
  strokePath(
    ctx,
    curve,
    'rgba(15,15,15,0.85)',
    9 - 5 * amount,
  );
  for (let i = 1; i < curve.length; i++) {
    strokePath(ctx, [curve[i - 1], curve[i]], hex(scene.path[i].rgb), 5.8 - 3.5 * amount);
  }
  ctx.save();
  ctx.globalAlpha *= axisOpacity;
  drawForegroundAxes(ctx, axes, project, curve, amount, hueAxis);
  ctx.restore();
  for (let i = 0; i < scene.samples.length; i++) {
    const [x, y] = samples[i];
    const r = 4.2 - 1.6 * amount;
    disc(ctx, x, y, r + lerp(1, 0.55, amount), miniature ? '#ffffff' : '#eaeaea');
    disc(ctx, x, y, r, hex(scene.samples[i].rgb));
    if (!miniature && scene.hoverSwatch === i) {
      ctx.beginPath();
      ctx.arc(x, y, 12, 0, Math.PI * 2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'white';
      ctx.stroke();
    }
  }
  if (!miniature) {
    ctx.save();
    ctx.globalAlpha = 1 - amount;
    const hovered = guides.find(guide => guide.index === scene.hoverAxis);
    const isEndpoint = scene.selected === 0 || scene.selected === scene.controls.length - 1;
    const trackAxis = scene.heldAxis ?? hovered?.index;
    const track = scene.heldTrack ?? (selected && trackAxis != null &&
      channelTrack(space, guideCoords ?? space.coords(selected), trackAxis, project, !isEndpoint));
    if (track) {
      drawChannelTrack(ctx, track, isEndpoint, stops[scene.selected]);
    }
    ctx.save();
    for (const guide of guides) {
      drawChannelHandle(ctx, guide, space.channels[guide.index], guide === hovered);
    }
    ctx.restore();
    const handles = stops.map(([x, y, z], i) => ({ x, y, z, i })).sort((a, b) => a.z - b.z);
    for (const { x, y, i } of handles) {
      ctx.globalAlpha = (1 - amount) * stopOpacity(i);
      if (!ctx.globalAlpha) continue;
      const active = scene.selected === i,
        hover = scene.hoverHandle === i,
        growth = heldGrowth(i);
      if (active || hover) {
        ctx.beginPath();
        ctx.arc(x, y, (hover ? 14 : 12.5) + growth, 0, Math.PI * 2);
        ctx.lineWidth = 1.25;
        ctx.strokeStyle = hover ? '#ffffff' : '#c3c3c3';
        ctx.stroke();
      }
      if (i === 0 || i === scene.controls.length - 1) {
        const scale = i === 0 ? view?.markerScale ?? 1 : 1;
        if (scale === 0) continue;
        const radius = (endpointRadius + growth) * scale;
        colorPoint(ctx, x, y, radius, scene.controls[i]);
        const travel = view?.labelReveal ?? 1;
        if (i === 0 && view?.readout && travel > 0) {
          ctx.save();
          ctx.globalAlpha *= travel;
          ctx.font = '500 14px "Nunito Sans", sans-serif';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          const padding = 8;
          const nextWidth = ctx.measureText(view.readout).width;
          const roll = view.labelRoll ?? 1;
          const width = (view.outgoingLabel ? lerp(ctx.measureText(view.outgoingLabel).width, nextWidth, roll) : nextWidth) + 2 * padding;
          const anchorRadius = view.showingColorName ? endpointRadius + maxEndpointGrowth : radius;
          const onRight = x + anchorRadius + 10 + width <= w - 6;
          const gap = 10 - (view.showingColorName ? 3 : 8) * (1 - travel);
          const left = clamp(onRight ? x + anchorRadius + gap : x - anchorRadius - gap - width, 6, w - width - 6);
          const top = clamp(y - 12, 4, h - 28);
          ctx.fillStyle = '#303030';
          ctx.beginPath();
          ctx.roundRect(left, top, width, 24, 5);
          ctx.fill();
          ctx.fillStyle = '#eae8e5';
          const textY = top + 14;
          if (view.outgoingLabel) {
            ctx.clip();
            ctx.fillText(view.outgoingLabel, left + padding, textY - 24 * roll);
          }
          ctx.fillText(view.readout, left + padding, textY + 24 * (1 - roll));
          ctx.restore();
        }
      } else {
        ctx.beginPath();
        const radius = 8 * (view?.handleScale ?? 1);
        ctx.moveTo(x, y - radius);
        ctx.lineTo(x + radius, y);
        ctx.lineTo(x, y + radius);
        ctx.lineTo(x - radius, y);
        ctx.closePath();
        ctx.fillStyle = active || hover ? '#f5f5f5' : '#343434';
        ctx.fill();
        ctx.lineWidth = 1.5 * (view?.handleScale ?? 1);
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
        if (active || hover) disc(ctx, x, y, 2, '#343434');
      }
      if (active && track && scene.heldAxis != null && !(i === 0 && view?.readout)) {
        ctx.font = '600 11px ui-monospace, monospace';
        const label = space.channels[scene.heldAxis].name;
        ctx.fillStyle = '#2d2d2d';
        const tag = pointTagBounds(x + growth, y);
        ctx.fillRect(tag.left, tag.top, tag.right - tag.left, tag.bottom - tag.top);
        ctx.fillStyle = '#f8f8f8';
        ctx.fillText(label, tag.left + 5, y - 7);
      }
    }
    if (thirdCandidate) {
      const [x, y] = thirdCandidate.screen;
      const nearestEndpoint = Math.min(...[stops[0], stops.at(-1)].map(point => Math.hypot(x - point[0], y - point[1])));
      const lift = nearestEndpoint < 26 ? 30 * (1 - nearestEndpoint / 26) : 0;
      const cy = y - lift;
      const opacity = view.thirdCandidate.opacity;
      ctx.save();
      ctx.globalAlpha = opacity * (1 - amount);
      ctx.setLineDash([3, 5]);
      strokePath(ctx, [stops[0], [x, y], stops.at(-1)], 'rgba(230,230,230,.48)', 1);
      ctx.setLineDash([]);
      if (lift > 1) {
        ctx.setLineDash([2, 3]);
        strokePath(ctx, [[x, y], [x, cy]], 'rgba(230,230,230,.6)', 1);
        ctx.setLineDash([]);
        disc(ctx, x, y, 2.5, hex(thirdCandidate.rgb));
      }
      colorPoint(ctx, x, cy, endpointRadius * opacity, thirdCandidate.rgb);
      ctx.restore();
    }
    ctx.restore();
    return {
      handles, guides, transform, gridAnimating, thirdCandidate,
      frontDepth: () => nearestDepth(space, project),
      projectBoundary: () => gamutMesh(space).map(face => face.map(project)),
    };
  }
  return null;
}
