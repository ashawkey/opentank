/**
 * Floating tooltip for `[data-tip]` elements inside an Iron Protocol screen.
 * Rendered as the top-most child of `.rl-screen` so scrolling panels and frames never clip or cover it;
 * it is only kept within the 640x480 screen bounds. Shown on mouse hover and for the keyboard/gamepad
 * focus (see keyNav.ts).
 */
const SCREEN_W = 640;
const SCREEN_H = 480;
const GAP = 3;
const EDGE = 2;

let installed = false;
let tip: HTMLDivElement | null = null;
let target: HTMLElement | null = null;

export function hideTip(): void {
  tip?.remove();
  tip = null;
  target = null;
}

/** Show the tooltip for `el` (hides it when `el` has no `data-tip` or is outside an `.rl-screen`) */
export function showTip(el: HTMLElement | null): void {
  if (el === target && tip?.isConnected) return;
  hideTip();
  const screen = el?.closest<HTMLElement>('.rl-screen');
  if (!el || !screen || !el.dataset.tip) return;

  target = el;
  tip = document.createElement('div');
  tip.className = 'rl-tip';
  tip.textContent = el.dataset.tip;
  screen.appendChild(tip);

  // Convert from zoomed viewport pixels to the screen's native 640x480 grid
  const sr = screen.getBoundingClientRect();
  const zoom = sr.width / SCREEN_W || 1;
  const er = el.getBoundingClientRect();
  const tr = tip.getBoundingClientRect();
  const w = tr.width / zoom;
  const h = tr.height / zoom;
  const cx = (er.left + er.width / 2 - sr.left) / zoom;
  const top = (er.top - sr.top) / zoom;
  const bottom = (er.bottom - sr.top) / zoom;

  const x = Math.max(EDGE, Math.min(SCREEN_W - EDGE - w, cx - w / 2));
  const y = top - GAP - h >= EDGE ? top - GAP - h : Math.min(SCREEN_H - EDGE - h, bottom + GAP);
  tip.style.left = `${Math.round(x)}px`;
  tip.style.top = `${Math.round(y)}px`;
}

export function installRoguelikeTooltips(): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;

  document.addEventListener('mouseover', (ev) => {
    const el = (ev.target as Element | null)?.closest?.<HTMLElement>('[data-tip]') ?? null;
    if (el === target) return;
    showTip(el);
  });

  // The hovered element may be removed by a re-render, which emits no mouseout
  document.addEventListener('mouseout', (ev) => {
    if (target && !target.contains(ev.relatedTarget as Node | null)) hideTip();
  });
}
