import { setNoticeText } from './notice-motion.mjs';
import { clamp, editableColor, fromHex, hex, spaces } from './model.mjs?v=no-hue-badge';

export function createEndpointEditor(form, update, finish) {
  const title = form.querySelector('#endpoint-title');
  const options = form.querySelector('#editor-spaces');
  const fields = form.querySelector('.channel-fields');
  const hexField = form.querySelector('#endpoint-hex');
  const status = document.getElementById('editor-status');
  const preview = form.querySelector('.color-preview');
  const comparison = form.querySelector('.color-comparison');
  let trigger = null;
  let space;
  let rgb;
  let original;
  let coords;
  let scrub;
  let animation;
  let widthAnimation;

  function close(restoreFocus = false, cancel = false) {
    if (!trigger) return;
    widthAnimation?.cancel();
    const previous = trigger;
    endScrub();
    setNoticeText(status, '');
    trigger = null;
    animation?.cancel();
    form.inert = true;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      form.hidden = true;
    } else {
      animation = form.animate(
        [{ opacity: 1, transform: 'translate(-50%, 0) scale(1)' }, { opacity: 0, transform: 'translate(-50%, 5px) scale(.99)' }],
        { duration: 140, easing: 'ease-in' },
      );
      const closing = animation;
      closing.finished.then(() => {
        if (animation === closing) form.hidden = true;
      }, () => {});
    }
    finish(cancel);
    previous.setAttribute('aria-expanded', 'false');
    if (restoreFocus) previous.focus({ preventScroll: true });
  }
  function showPreview() {
    preview.style.backgroundColor = hex(rgb);
    const changed = rgb.some((value, index) => Math.abs(value - original[index]) > 1e-8);
    comparison.classList.toggle('is-visible', changed);
    comparison.inert = !changed;
    comparison.setAttribute('aria-hidden', String(!changed));
  }
  function formatChannel(input, value, editing = false) {
    if (editing) {
      // Color conversion can overshoot a channel boundary by a few millionths.
      return String(clamp(value, Number(input.min), Number(input.max)));
    }
    if (space !== spaces.lab) return String(Math.round(value));
    const rounded = value.toFixed(1);
    return rounded === '-0.0' ? '0.0' : rounded;
  }
  function fillChannels() {
    coords = space.coords(rgb);
    [...fields.querySelectorAll('input')].forEach((input, axis) => {
      input.value = formatChannel(input, coords[axis], input === document.activeElement);
    });
  }
  function showSpace(key) {
    endScrub();
    const isHex = key === 'hex';
    fields.hidden = isHex;
    hexField.parentElement.hidden = !isHex;
    hexField.disabled = !isHex;
    space = spaces[key];
    for (const button of options.children) {
      button.setAttribute('aria-pressed', String(button.value === key));
    }
    setNoticeText(status, '');
    if (isHex) {
      fields.replaceChildren();
      hexField.value = hex(rgb);
      hexField.setCustomValidity('');
      return;
    }
    fields.replaceChildren(...space.channels.map((channel, axis) => {
      const label = document.createElement('label');
      const caption = document.createElement('span');
      caption.className = 'scrub-label';
      caption.tabIndex = -1;
      caption.onclick = event => event.preventDefault();
      caption.textContent = channel.name;
      caption.title = 'Drag horizontally to adjust ' + channel.label.toLowerCase() + (channel.unit ? ' (' + channel.unit + ')' : '');
      const input = document.createElement('input');
      input.type = 'number';
      input.required = true;
      input.min = channel.min;
      input.max = channel.max;
      input.step = 'any';
      input.onfocus = () => {
        if (!input.validity.valid) return;
        input.value = formatChannel(input, coords[axis], true);
        input.select();
      };
      input.onblur = () => {
        if (input.validity.valid) input.value = formatChannel(input, coords[axis]);
      };
      input.setAttribute('aria-label', channel.label);
      label.append(caption, input);
      return label;
    }));
    fillChannels();
  }
  for (const [key, model] of Object.entries({ ...spaces, hex: { label: 'Hex' } })) {
    const button = document.createElement('button');
    button.type = 'button';
    button.value = key;
    button.textContent = model.label;
    button.onclick = () => {
      if (button.getAttribute('aria-pressed') === 'true') return;
      const before = getComputedStyle(form).width;
      widthAnimation?.cancel();
      showSpace(key);
      const after = getComputedStyle(form).width;
      if (before !== after && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        widthAnimation = form.animate([{ width: before }, { width: after }],
          { duration: 230, easing: 'cubic-bezier(.2,.8,.2,1)' });
      }
    };
    options.append(button);
  }
  function applyChannels() {
    const invalid = fields.querySelector('input:invalid');
    if (invalid) {
      setNoticeText(status, invalid.getAttribute('aria-label') + ' accepts ' + invalid.min + ' to ' + invalid.max + '.');
      return;
    }
    const result = editableColor(space, coords);
    rgb = result.rgb;
    hexField.value = hex(rgb);
    hexField.setCustomValidity('');
    setNoticeText(status, result.clipped ? 'Outside sRGB. Showing the clipped color.' : '');
    showPreview();
    update(rgb);
  }
  fields.oninput = event => {
    const axis = [...fields.children].indexOf(event.target.parentElement);
    coords[axis] = event.target.valueAsNumber;
    applyChannels();
  };
  hexField.oninput = () => {
    const digits = hexField.value.trim().replace(/^#/, '');
    const valid = /^(?:[\da-f]{3}|[\da-f]{6})$/i.test(digits);
    hexField.setCustomValidity(valid ? '' : 'Enter a three- or six-digit hex color.');
    setNoticeText(status, valid ? '' : 'Use 3 or 6 hex digits.');
    if (!valid) return;
    rgb = fromHex('#' + (digits.length === 3 ? [...digits].map(d => d + d).join('') : digits));
    showPreview();
    update(rgb);
  };
  function endScrub() {
    if (!scrub) return;
    const { caption, id } = scrub;
    scrub = null;
    if (caption.hasPointerCapture(id)) caption.releasePointerCapture(id);
    delete caption.dataset.held;
  }
  fields.onpointerdown = event => {
    const caption = event.target.closest('.scrub-label');
    if (scrub || !caption || event.button !== 0 || !event.isPrimary) return;
    const input = caption.nextElementSibling;
    if (!input.validity.valid) return;
    event.preventDefault();
    const axis = [...fields.children].indexOf(caption.parentElement);
    scrub = { caption, input, axis, id: event.pointerId, x: event.clientX, value: coords[axis],
      originalRgb: rgb, originalCoords: [...coords] };
    caption.focus({ preventScroll: true });
    caption.setPointerCapture(event.pointerId);
    caption.dataset.held = '';
  };
  fields.onpointermove = event => {
    if (!scrub || event.pointerId !== scrub.id) return;
    const { axis, input, x, value } = scrub;
    const channel = space.channels[axis];
    const delta = Math.round(event.clientX - x);
    const span = channel.max - channel.min;
    const next = channel.wraps && delta !== 0
      ? channel.min + (((value + delta - channel.min) % span) + span) % span
      : clamp(value + delta, channel.min, channel.max);
    if (coords[axis] === next) return;
    coords[axis] = next;
    input.value = formatChannel(input, next);
    applyChannels();
  };
  fields.onpointerup = event => {
    if (event.pointerId === scrub?.id) endScrub();
  };
  fields.onpointercancel = fields.onlostpointercapture = event => {
    if (event.pointerId !== scrub?.id) return;
    rgb = scrub.originalRgb;
    coords = scrub.originalCoords;
    hexField.value = hex(rgb);
    scrub.input.value = formatChannel(scrub.input, scrub.value);
    endScrub();
    setNoticeText(status, '');
    showPreview();
    update(rgb);
  };
  form.onsubmit = event => {
    event.preventDefault();
    if (!trigger || !form.reportValidity()) return;
    close(true);
  };
  form.onkeydown = event => {
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement && !event.isComposing) {
      event.preventDefault();
      form.requestSubmit();
    }
  };
  form.querySelector('#revert-color').onclick = () => {
    endScrub();
    rgb = [...original];
    hexField.value = hex(rgb);
    hexField.setCustomValidity('');
    setNoticeText(status, '');
    if (space) fillChannels();
    showPreview();
    finish(true);
  };
  document.addEventListener('keydown', event => {
    if (trigger && event.key === 'Escape') {
      event.preventDefault();
      close(true, true);
    }
  });
  document.addEventListener('pointerdown', event => {
    if (trigger && !form.contains(event.target) && !trigger.contains(event.target)) close();
  }, true);
  document.addEventListener('focusin', event => {
    if (trigger && !form.contains(event.target) && !trigger.contains(event.target)) close();
  });
  return {
    close,
    isOpenFor: swatch => trigger === swatch,
    syncColor(color) {
      if (!trigger || color.every((value, axis) => value === rgb[axis])) return;
      // Canvas drags are committed by the gesture history. Start subsequent numeric edits here.
      original = [...color];
      rgb = [...color];
      form.querySelector('.original-preview').style.backgroundColor = hex(original);
      hexField.value = hex(rgb);
      if (space) fillChannels();
      showPreview();
    },
    open(swatch, key, color, first, focusEditor) {
      trigger = swatch;
      original = [...color];
      rgb = [...color];
      form.querySelector('.original-preview').style.backgroundColor = hex(original);
      hexField.value = hex(color);
      hexField.setCustomValidity('');
      setNoticeText(status, '');
      showSpace(key);
      showPreview();
      title.textContent = first ? 'Start color' : 'End color';
      form.hidden = false;
      form.inert = false;
      animation?.cancel();
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        animation = form.animate(
          [{ opacity: 0, transform: 'translate(-50%, 8px) scale(.985)' }, { opacity: 1, transform: 'translate(-50%, 0) scale(1)' }],
          { duration: 240, easing: 'cubic-bezier(.2,.8,.2,1)' },
        );
      }
      trigger.setAttribute('aria-expanded', 'true');
      if (focusEditor) title.focus({ preventScroll: true });
    },
  };
}
