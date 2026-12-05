/**
 * Keyboard / gamepad navigation for the Iron Protocol out-of-battle screens.
 * A focus ring moves between the clickable elements of the current `.rl-screen` by on-screen position and
 * activates them through their existing click handlers, so every screen is playable without a mouse:
 * - Move: Arrows / WASD / D-pad / left stick
 * - Confirm: Enter / Space / U / J / Num4 / gamepad A
 * - Quick pick: 1-9 activates the n-th card of the screen (event choices show these numbers)
 * Read-only scroll panes (codex, loadout, battle report) are focusable too; Up/Down scrolls them.
 */
import { hideTip, showTip } from './tooltip';

type Dir = 'up' | 'down' | 'left' | 'right';

const NAV_SELECTOR = [
  '.rl-card:not(.disabled):not(.static-card):not(.locked-readable)',
  '.rl-map-node.selectable',
  '.rl-btn:not(:disabled)',
  '.rl-tab',
].join(',');
const PANE_SELECTOR = '.rl-scroll';
const FOCUS_CLS = 'rl-focus';
/** Initial focus on a new screen: first match in this order */
const DEFAULT_ORDER = ['.rl-card.selected', '.rl-map-node.selectable', '.rl-card', '.rl-btn-gold'];

const DIR_KEYS: Readonly<Record<string, Dir>> = {
  ArrowUp: 'up',
  KeyW: 'up',
  ArrowDown: 'down',
  KeyS: 'down',
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
};
const CONFIRM_KEYS = new Set(['Enter', 'NumpadEnter', 'Space', 'KeyU', 'KeyJ', 'Numpad4']);

/** Confirm is ignored briefly after the overlay opens so fire-button mashing at the end of a battle cannot pick a reward */
const ARM_DELAY_MS = 500;
const PANE_STEP = 48;
const PAD_DEAD = 0.5;
const PAD_REPEAT_DELAY_MS = 350;
const PAD_REPEAT_MS = 120;

type PadInput = Dir | 'confirm';
interface PadState {
  prev: Set<PadInput>;
  repeatAt: number;
}

function center(r: DOMRect): { x: number; y: number } {
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/** Gap between two intervals (0 when they overlap) */
function gap(a0: number, a1: number, b0: number, b1: number): number {
  return Math.max(0, b0 - a1, a0 - b1);
}

function readPad(gp: Gamepad): Set<PadInput> {
  const out = new Set<PadInput>();
  const ax = gp.axes[0] ?? 0;
  const ay = gp.axes[1] ?? 0;
  if (ay < -PAD_DEAD || gp.buttons[12]?.pressed) out.add('up');
  if (ay > PAD_DEAD || gp.buttons[13]?.pressed) out.add('down');
  if (ax < -PAD_DEAD || gp.buttons[14]?.pressed) out.add('left');
  if (ax > PAD_DEAD || gp.buttons[15]?.pressed) out.add('right');
  if (gp.buttons[0]?.pressed) out.add('confirm');
  return out;
}

export class KeyNav {
  private root: HTMLElement | null = null;
  private focused: HTMLElement | null = null;
  private focusKey: string | null = null;
  private preferred: string | null = null;
  private focusPoint: { x: number; y: number } | null = null;
  private screenKey = '';
  private armedAt = 0;
  /** Keys whose first keydown happened while attached (auto-repeat of keys held from battle is ignored) */
  private held = new Set<string>();
  private pads = new Map<number, PadState>();
  private raf = 0;

  constructor(
    private readonly onMove: () => void,
    private readonly onFocus?: (el: HTMLElement) => void
  ) {}

  attach(root: HTMLElement): void {
    if (this.root === root) return;
    this.detach();
    this.root = root;
    this.armedAt = performance.now() + ARM_DELAY_MS;
    // Capture phase on window: runs before the game's InputManager, which must not see menu keys
    window.addEventListener('keydown', this.onKeyDown, true);
    window.addEventListener('keyup', this.onKeyUp, true);
    root.addEventListener('mousemove', this.onMouseMove);
    this.raf = requestAnimationFrame(this.pollPads);
  }

  detach(): void {
    if (!this.root) return;
    window.removeEventListener('keydown', this.onKeyDown, true);
    window.removeEventListener('keyup', this.onKeyUp, true);
    this.root.removeEventListener('mousemove', this.onMouseMove);
    cancelAnimationFrame(this.raf);
    this.root = null;
    this.focused = null;
    this.focusKey = null;
    this.preferred = null;
    this.focusPoint = null;
    this.screenKey = '';
    this.held.clear();
    this.pads.clear();
  }

  /** Focus the element with this key on the next refresh if present (e.g. jump to CONFIRM after picking a chassis) */
  prefer(key: string): void {
    this.preferred = key;
  }

  /** Re-apply focus after a re-render: same element when the screen is unchanged, otherwise the screen default */
  refresh(screenKey: string): void {
    if (!this.root) return;
    const items = this.items();
    const preferred = this.preferred;
    this.preferred = null;
    let next = preferred ? (items.find((el, i) => this.keyOf(el, i) === preferred) ?? null) : null;
    if (!next && screenKey === this.screenKey) {
      next = items.find((el, i) => this.keyOf(el, i) === this.focusKey) ?? this.closestTo(items, this.focusPoint);
    }
    this.screenKey = screenKey;
    this.setFocus(next ?? this.defaultTarget(items), false);
    // After layout-dependent scrolling (e.g. the sector map jumps to the next floor) settles
    const el = this.focused;
    if (el) {
      requestAnimationFrame(() => {
        if (this.focused !== el || !el.isConnected) return;
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        showTip(el);
      });
    }
  }

  // ---------------------------------------------------------------- input

  private blocked(target: EventTarget | null): boolean {
    if (!this.root?.isConnected) return true;
    if ((target as Element | null)?.closest?.('input, textarea, select')) return true;
    // A host dialog (Help / Options) is open on top of the overlay
    return document.querySelector('[aria-modal="true"]:not(.hidden)') !== null;
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.blocked(e.target) || e.ctrlKey || e.altKey || e.metaKey) return;
    const dir = DIR_KEYS[e.code];
    const digit = /^Digit([1-9])$/.exec(e.code);
    if (!dir && !digit && !CONFIRM_KEYS.has(e.code)) return;
    e.preventDefault();
    e.stopPropagation();
    // A mouse-clicked button keeps DOM focus and would also react natively to Enter / Space
    const active = document.activeElement;
    if (active instanceof HTMLElement && this.root!.contains(active)) active.blur();

    if (!e.repeat) this.held.add(e.code);
    else if (!dir || !this.held.has(e.code)) return;

    if (dir) this.move(dir);
    else if (digit) this.pick(Number(digit[1]));
    else this.activate();
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.held.delete(e.code);
  };

  private onMouseMove = (e: MouseEvent): void => {
    const el = (e.target as Element | null)?.closest?.<HTMLElement>(NAV_SELECTOR);
    if (el && el !== this.focused && this.root?.contains(el)) this.setFocus(el, false);
  };

  private pollPads = (now: number): void => {
    // The overlay can be removed without RunScreens.close() (e.g. closeAllOverlays on Title)
    if (!this.root?.isConnected) return this.detach();
    this.raf = requestAnimationFrame(this.pollPads);
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    if (this.blocked(null)) return;
    for (const gp of pads) {
      if (!gp) continue;
      const cur = readPad(gp);
      const st = this.pads.get(gp.index);
      // First sight of a pad: buttons already held (e.g. firing as the battle ended) do nothing
      if (!st) {
        this.pads.set(gp.index, { prev: cur, repeatAt: Infinity });
        continue;
      }
      if (cur.has('confirm') && !st.prev.has('confirm')) this.activate();
      const dir = (['up', 'down', 'left', 'right'] as const).find((d) => cur.has(d));
      if (dir && !st.prev.has(dir)) {
        this.move(dir);
        st.repeatAt = now + PAD_REPEAT_DELAY_MS;
      } else if (dir && now >= st.repeatAt) {
        this.move(dir);
        st.repeatAt = now + PAD_REPEAT_MS;
      }
      st.prev = cur;
    }
  };

  // ---------------------------------------------------------------- actions

  private activate(): void {
    if (performance.now() < this.armedAt) return;
    const el = this.focused;
    if (el?.isConnected && el.matches(NAV_SELECTOR)) el.click();
  }

  private pick(n: number): void {
    if (performance.now() < this.armedAt || !this.root) return;
    const el = this.root.querySelectorAll<HTMLElement>('.rl-stage-main .rl-card')[n - 1];
    if (!el?.matches(NAV_SELECTOR)) return;
    this.setFocus(el, true);
    el.click();
  }

  private move(dir: Dir): void {
    const items = this.items();
    const cur = this.focused;
    if (!cur?.isConnected) {
      this.setFocus(this.defaultTarget(items), true);
      return;
    }
    if ((dir === 'up' || dir === 'down') && cur.matches(PANE_SELECTOR)) {
      const before = cur.scrollTop;
      cur.scrollTop += dir === 'down' ? PANE_STEP : -PANE_STEP;
      if (cur.scrollTop !== before) return;
    }
    const next = this.nearest(items, cur, dir);
    if (!next) return;
    this.onMove();
    this.setFocus(next, true);
    this.onFocus?.(next);
  }

  // ---------------------------------------------------------------- focus helpers

  private items(): HTMLElement[] {
    const screen = this.root?.querySelector<HTMLElement>('.rl-screen');
    if (!screen) return [];
    const els = Array.from(screen.querySelectorAll<HTMLElement>(NAV_SELECTOR));
    const panes = Array.from(screen.querySelectorAll<HTMLElement>(PANE_SELECTOR)).filter(
      (p) => p.scrollHeight > p.clientHeight + 2 && !p.querySelector(NAV_SELECTOR)
    );
    return [...els, ...panes].filter((el) => el.getClientRects().length > 0);
  }

  private keyOf(el: HTMLElement, index: number): string {
    const d = el.dataset;
    if (el.id) return el.id;
    if (d.node) return `node:${d.node}`;
    if (d.uid) return `uid:${d.uid}`;
    if (d.chassis) return `chassis:${d.chassis}`;
    if (d.depot) return `depot:${d.depot}`;
    if (d.choice) return `choice:${d.choice}`;
    if (d.peek) return `peek:${d.peek}`;
    return `#${index}`;
  }

  private defaultTarget(items: HTMLElement[]): HTMLElement | null {
    for (const sel of DEFAULT_ORDER) {
      const el = items.find((e) => e.matches(sel));
      if (el) return el;
    }
    return items[0] ?? null;
  }

  private closestTo(items: HTMLElement[], p: { x: number; y: number } | null): HTMLElement | null {
    if (!p) return null;
    let best: HTMLElement | null = null;
    let bestD = Infinity;
    for (const el of items) {
      const c = center(el.getBoundingClientRect());
      const d = Math.hypot(c.x - p.x, c.y - p.y);
      if (d < bestD) {
        bestD = d;
        best = el;
      }
    }
    return best;
  }

  /** Closest element in `dir`, preferring ones aligned with the current element */
  private nearest(items: HTMLElement[], cur: HTMLElement, dir: Dir): HTMLElement | null {
    const a = cur.getBoundingClientRect();
    const ac = center(a);
    const vertical = dir === 'up' || dir === 'down';
    let best: HTMLElement | null = null;
    let bestScore = Infinity;
    for (const el of items) {
      if (el === cur || el.contains(cur) || cur.contains(el)) continue;
      const b = el.getBoundingClientRect();
      const bc = center(b);
      const primary = dir === 'up' ? ac.y - bc.y : dir === 'down' ? bc.y - ac.y : dir === 'left' ? ac.x - bc.x : bc.x - ac.x;
      // Same row/column (also absorbs the 1px lift of the focused card)
      if (primary <= (vertical ? Math.min(a.height, b.height) : Math.min(a.width, b.width)) / 2) continue;
      const cross = vertical ? gap(a.left, a.right, b.left, b.right) : gap(a.top, a.bottom, b.top, b.bottom);
      const score = primary + cross * 2;
      if (score < bestScore) {
        bestScore = score;
        best = el;
      }
    }
    return best;
  }

  private setFocus(el: HTMLElement | null, reveal: boolean): void {
    if (this.focused && this.focused !== el) this.focused.classList.remove(FOCUS_CLS);
    this.focused = el;
    if (!el) {
      hideTip();
      return;
    }
    el.classList.add(FOCUS_CLS);
    const items = this.items();
    this.focusKey = this.keyOf(el, items.indexOf(el));
    if (reveal) {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      showTip(el);
    }
    this.focusPoint = center(el.getBoundingClientRect());
  }
}
