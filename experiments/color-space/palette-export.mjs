import { spaces } from './model.mjs?v=no-hue-badge';

export function paletteText(colors, format) {
  if (format === 'json') return JSON.stringify(colors, null, 2);
  return ':root {\n' + colors.map((color, i) => '  --color-' + (i + 1) + ': ' + color + ';').join('\n') + '\n}';
}

export function paletteHash({ key, drawIn, controls, freeHandles, colorCount, shift }) {
  const data = JSON.stringify([1, key, drawIn, controls, freeHandles, colorCount, shift]);
  return '#palette=' + btoa(data).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function paletteLink(location, palette) {
  const url = new URL(location);
  url.search = '';
  url.hash = paletteHash(palette);
  return url.href;
}

export function readSharedPalette(hash) {
  if (!hash.startsWith('#palette=')) return null;
  const token = hash.slice(9);
  try {
    if (!/^[A-Za-z0-9_-]{1,4096}$/.test(token)) throw new Error();
    const data = JSON.parse(atob(token.replaceAll('-', '+').replaceAll('_', '/')));
    if (!Array.isArray(data) || data.length !== 7) throw new Error();
    const [version, key, drawIn, controls, freeHandles, colorCount, shift] = data;
    const knownSpace = value => typeof value === 'string' && Object.hasOwn(spaces, value);
    const triple = (point, min, max) => Array.isArray(point) && point.length === 3 &&
      point.every(v => Number.isFinite(v) && v >= min && v <= max);
    const midpoint = 0.5 ** (2 ** (-shift / 100));
    if (version !== 1 || !knownSpace(key) || !knownSpace(drawIn) ||
      !Array.isArray(controls) || controls.length !== 4 || !controls.every(rgb => triple(rgb, 0, 1)) ||
      !Array.isArray(freeHandles) || freeHandles.length !== 4 ||
      !freeHandles.every((h, i) => h === null || ((i === 1 || i === 2) &&
        knownSpace(h?.space) && triple(h.position, -1e6, 1e6))) ||
      !Number.isInteger(colorCount) || colorCount < 2 || colorCount > 12 ||
      !Number.isFinite(shift) || midpoint < .05 - 1e-10 || midpoint > .95 + 1e-10) throw new Error();
    return { key, drawIn, controls, freeHandles, colorCount, shift };
  } catch {
    throw new Error('This palette link could not be read. Showing the starting palette.');
  }
}

async function paletteImage(colors) {
  const canvas = document.createElement('canvas');
  // Equal widths keep every color and its hex label legible, even for twelve swatches.
  canvas.width = colors.length * 180;
  canvas.height = 300;
  const ctx = canvas.getContext('2d');
  for (const [i, color] of colors.entries()) {
    const x = i * 180;
    ctx.fillStyle = color;
    ctx.fillRect(x, 0, 180, 244);
    ctx.fillStyle = '#222222';
    ctx.fillRect(x, 244, 180, 56);
    ctx.fillStyle = '#ffffff';
    ctx.font = '20px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(color, x + 90, 279);
  }
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Could not create the palette image.');
  return new File([blob], 'color-space-palette.png', { type: 'image/png' });
}

export function bindPaletteExports(bar, paletteCopy, getColors, getLink, notify) {
  const imageShare = bar.querySelector('[data-export="image"]');
  imageShare.hidden = !navigator.canShare?.({ files: [new File([], 'palette.png', { type: 'image/png' })] });
  paletteCopy.append(bar.querySelector('.copy-action .export-menu').cloneNode(true));
  const menus = [...bar.querySelectorAll('details'), paletteCopy];
  function closeMenus(restoreFocus = false) {
    for (const menu of menus) {
      if (!menu.open) continue;
      menu.open = false;
      if (restoreFocus) menu.querySelector('summary').focus();
    }
  }
  document.addEventListener('pointerdown', event => {
    if (!bar.contains(event.target) && !paletteCopy.contains(event.target)) closeMenus();
  });
  for (const root of [bar, paletteCopy]) {
    root.addEventListener('focusout', event => {
      if (!root.contains(event.relatedTarget)) closeMenus();
    });
    root.addEventListener('keydown', event => {
      if (event.key === 'Escape') closeMenus(true);
    });
    root.addEventListener('click', exportPalette);
  }
  async function copy(text, label) {
    try {
      await navigator.clipboard.writeText(text);
      notify(label + ' copied.');
    } catch {
      window.prompt('Copy ' + label.toLowerCase(), text);
    }
  }
  async function exportPalette(event) {
    const action = event.target.closest('[data-export]')?.dataset.export;
    if (!action) return;
    closeMenus(true);
    if (action === 'link') return copy(getLink(), 'Editable link');
    const colors = getColors();
    if (action === 'css' || action === 'json') return copy(paletteText(colors, action), action.toUpperCase() + ' palette');
    try {
      const file = await paletteImage(colors);
      if (action === 'image' && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: 'Color Coordinates palette' });
      } else {
        const url = URL.createObjectURL(file);
        const link = document.createElement('a');
        link.href = url;
        link.download = file.name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
        notify('Palette PNG downloaded.');
      }
    } catch (error) {
      if (error.name !== 'AbortError') notify('Could not share the palette image. Please try again.');
    }
  }
}
