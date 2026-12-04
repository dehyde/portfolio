// Keep the outgoing content in place until its exit has finished. Each row
// owns its animation so a new status can interrupt an older dismissal.
export const noticeEnterDuration = 200;
const exitDuration = 150;
const states = new WeakMap();

export function updateNotice(element, key, render) {
  const previous = states.get(element);
  if ((previous?.key ?? '') === key) return;
  const area = element.parentElement;
  const otherVisible = [...area.children].some(row => row !== element && states.get(row)?.key);
  const motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const currentOpacity = previous?.animation ? getComputedStyle(element).opacity : null;
  previous?.animation?.cancel();
  const state = { key, animation: null };
  states.set(element, state);
  const opening = Boolean(key);
  area.toggleAttribute('data-closing', !opening && !otherVisible);
  element.inert = !opening;
  if (opening || !motion) render();
  if (!motion) return;

  const opacity = opening ? [currentOpacity ?? 0, 1] : [currentOpacity ?? 1, 0];
  state.animation = element.animate({ opacity }, { duration: opening ? noticeEnterDuration : exitDuration, easing: opening ? 'ease-out' : 'ease-in' });
  state.animation.onfinish = () => {
    if (states.get(element) !== state) return;
    state.animation = null;
    if (!opening) render();
  };
}

export function setNoticeText(element, text) {
  updateNotice(element, text, () => { element.textContent = text; });
}
