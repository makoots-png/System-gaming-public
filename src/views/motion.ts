// motion.ts: every move the app makes, in one place. A view calls a move from here; it never writes a time, an easing or
// a keyframe of its own (tests/lint.test.ts holds that). The times and easings are the tokens on :root in public/app.css,
// read here; the CSS this module owns is the "Motion" block at the end of that file.
//
// Every move keeps four rules:
// - only `transform` and `opacity` animate, so the compositor runs them and layout never does;
// - a move on an element that is already moving takes it over from where it is, it never queues;
// - under reduced motion (the device's choice in custom.js, else the OS) a move ends at once in its final state and
//   `burst` draws nothing;
// - a move blocks no input and no view awaits one before it sends: a move shows a result that already happened.
//
// A move answers a promise that settles when the move is done or was taken over. Nothing needs to wait on it.
import {
  SHEET_DRAG_IDLE,
  exceedsTouchSlop,
  isDuplicateAfterCoyote,
  sheetDragStep,
  shouldCoyoteClick,
  type SheetDragState,
} from '../core/sheet-drag.ts';

export type Move = Promise<void>;
/** `hold`: not a move's time, the press that reads a hotbar ability (map.js) instead of picking it. */
type Speed = 'fast' | 'base' | 'slow' | 'breath' | 'hold';
type Ease = 'arrive' | 'leave' | 'pop' | 'sway';
type Frame = { transform?: string; opacity?: number | string; offset?: number; easing?: string };

const SPEED_TOKEN: Record<Speed, string> = { fast: '--t-fast', base: '--t-base', slow: '--t-slow', breath: '--t-breath', hold: '--t-hold' };
const EASE_TOKEN: Record<Ease, string> = { arrive: '--ease-arrive', leave: '--ease-leave', pop: '--ease-pop', sway: '--ease-sway' };
const DONE: Move = Promise.resolve();

/** A CSS time token's value in ms ("120ms" or ".2s"); NaN when it is not a time. */
export function parseTime(v: string): number {
  const m = /^\s*(-?[\d.]+)(ms|s)\s*$/.exec(v);
  return m ? Number(m[1]) * (m[2] === 's' ? 1000 : 1) : NaN;
}

let tokens: { ms: Record<Speed, number>; ease: Record<Ease, string> } | null = null;
function token(): NonNullable<typeof tokens> {
  if (tokens) return tokens;
  const cs = getComputedStyle(document.documentElement);
  const time = (s: Speed) => { const n = parseTime(cs.getPropertyValue(SPEED_TOKEN[s])); return Number.isFinite(n) ? n : 0; };
  const ease = (e: Ease) => cs.getPropertyValue(EASE_TOKEN[e]).trim() || 'ease';
  tokens = {
    ms: { fast: time('fast'), base: time('base'), slow: time('slow'), breath: time('breath'), hold: time('hold') },
    ease: { arrive: ease('arrive'), leave: ease('leave'), pop: ease('pop'), sway: ease('sway') },
  };
  return tokens;
}
/** A token's time in ms, for a view that must pace something other than an animation by it. */
export const ms = (s: Speed): number => token().ms[s];

/** The device's choice (`<html data-motion>`, set by custom.js) wins over the OS setting. */
let osReduce: MediaQueryList | null = null;
export const reduced = (): boolean => {
  const m = document.documentElement.dataset['motion'];
  return m === 'reduce' || (m !== 'full' && (osReduce ??= matchMedia('(prefers-reduced-motion: reduce)')).matches);
};

// ── the one runner: takes over a running move from where the element is now ──
const running = new WeakMap<Element, Animation>();
const settle = (a: Animation): Move => a.finished.then(() => undefined, () => undefined);

/**
 * On the page and not inside a `hidden` element (a view not shown): a move there would be seen by no one. It reads the
 * DOM only, never style or layout, so a view that draws many bars forces no extra layout by asking.
 */
const seen = (el: Element): boolean => el.isConnected && !el.closest('[hidden]');

/** Where a moving element is now, for a move that takes it over. Read it before changing the page: it costs a style pass. */
const now = (el: Element): Frame | null => {
  const prev = running.get(el);
  if (!prev || prev.playState !== 'running') return null;
  const cs = getComputedStyle(el);
  return { transform: cs.transform, opacity: cs.opacity };
};

function play(
  el: Element,
  frames: Frame[],
  speed: Speed,
  ease: Ease,
  o: { fill?: FillMode; delay?: number; scale?: number; from?: Frame | null; iterations?: number; ms?: number; easing?: string; id?: string } = {},
): Move {
  if (reduced() || typeof el.animate !== 'function' || !seen(el)) return DONE;
  const at = o.from !== undefined ? o.from : now(el);
  if (at) frames = [{ ...frames[0], ...at }, ...frames.slice(1)];
  running.get(el)?.cancel();
  const a = el.animate(frames as Keyframe[], {
    duration: o.ms !== undefined ? o.ms : ms(speed) * (o.scale ?? 1),
    easing: o.easing !== undefined ? o.easing : token().ease[ease],
    fill: o.fill ?? 'none',
    delay: o.delay ?? 0,
    iterations: o.iterations ?? 1,
  });
  if (o.id) a.id = o.id;
  running.set(el, a);
  return settle(a).then(() => { if (running.get(el) === a) running.delete(el); });
}

/**
 * Something lasting on the ground breathes: its opacity eases down a fifth and back, over `--t-breath`, for as long as it
 * stays (a zone on the map). Calling it again on an element that breathes changes nothing.
 */
export function breathe(el: Element): Move {
  const a = running.get(el);
  if (a && a.playState === 'running' && a.effect?.getComputedTiming().iterations === Infinity) return DONE;
  return play(el, [{ opacity: 1 }, { opacity: 0.8 }, { opacity: 1 }], 'breath', 'sway', { iterations: Infinity, from: null });
}

/** True while `motion` holds a running animation on `el` (WeakMap lookup, zero style recalc). */
export function isAnimating(el: Element): boolean {
  const a = running.get(el);
  return Boolean(a && a.playState === 'running');
}

/** Stop whatever move an element is in, leaving it in its own (final) style. */
export function stop(el: Element): void {
  running.get(el)?.cancel();
  running.delete(el);
  el.classList?.remove?.('m-leaving');
}

/** Resolves after `delayMs` ms (at once under reduced motion or when `delayMs <= 0`), for timing map cosmetics to a sprite's contact frame. */
export function wait(delayMs: number): Move {
  if (reduced() || delayMs <= 0) return DONE;
  return new Promise(resolve => { setTimeout(resolve, delayMs); });
}

// ── arriving, going, answering ──
const FROM = { below: 'translateY(10px) scale(.98)', toast: 'translateY(14px)', fade: 'none' } as const;

/** Something arrives: it rises a little and settles (`--t-base`, `--ease-arrive`). */
export function enter(el: Element, from: keyof typeof FROM = 'below'): Move {
  if (el.classList?.contains('m-leaving')) el.classList.remove('m-leaving');
  return play(el, [{ opacity: 0, transform: FROM[from] }, { opacity: 1, transform: 'none' }], 'base', 'arrive');
}

/** Reveals `els` one after another (`opacity` + small rise, spaced by `--t-slow`). Instant under reduced motion. */
export function staggerReveal(els: readonly Element[]): Move {
  if (reduced() || !els.length) return DONE;
  const step = Math.max(ms('slow'), 120);
  return Promise.all(
    els.map((el, i) => play(el, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], 'base', 'arrive', { delay: i * step, fill: 'backwards', from: null })),
  ).then(() => undefined);
}

/** Something goes: faster than it came (`--t-fast`, `--ease-leave`). It stays invisible after; the caller removes it. */
const OUT: Frame[] = [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(6px) scale(.98)' }];
export const leave = (el: Element): Move => play(el, OUT, 'fast', 'leave', { fill: 'forwards' });

/**
 * Something that stays on the page goes: it becomes untouchable (`.m-leaving`), leaves as `leave` does, then is
 * `hidden`, and shows as itself when it is next unhidden. Brought back while it leaves (an `enter`), it stays.
 */
export function hide(el: HTMLElement): Move {
  el.classList.add('m-leaving');
  const m = leave(el), mine = running.get(el);
  if (!mine) { el.classList.remove('m-leaving'); el.hidden = true; return DONE; }
  return m.then(() => { if (mine.playState === 'finished') { el.classList.remove('m-leaving'); el.hidden = true; mine.cancel(); } });
}

/** Subtle desktop tooltip arrival (`--t-fast`, opacity + 3 px lift). Instant with zero animation under reduced motion. */
export function tipEnter(el: HTMLElement): Move {
  el.classList.remove('m-leaving');
  if (reduced() || !seen(el)) { stop(el); return DONE; }
  return play(el, [{ opacity: 0, transform: 'translateY(3px)' }, { opacity: 1, transform: 'none' }], 'fast', 'arrive', { scale: 0.75, from: null });
}

/** Brief desktop tooltip fade-out after exit grace (`--t-fast`, opacity only). Interruptible via `stop(el)`; instant under reduced motion. */
export function tipLeave(el: HTMLElement): Move {
  if (reduced() || !seen(el)) {
    stop(el);
    el.hidden = true;
    return DONE;
  }
  const m = play(el, [{ opacity: 1 }, { opacity: 0 }], 'fast', 'leave', { scale: 0.6, fill: 'forwards', from: null });
  const mine = running.get(el);
  if (!mine) { el.hidden = true; return DONE; }
  return m.then(() => {
    if (mine.playState === 'finished') {
      el.hidden = true;
      mine.cancel();
    }
  });
}

// ── bottom sheets: interruptible spring rise/leave and swipe-to-dismiss ──
const SHEET_SPRING_IN: Frame[] = [
  { transform: 'translateY(44px)', opacity: 0 },
  { transform: 'translateY(-3px)', opacity: 1, offset: 0.72 },
  { transform: 'translateY(1px)', opacity: 1, offset: 0.88 },
  { transform: 'none', opacity: 1 },
];
const SHEET_DROP_IN: Frame[] = [{ transform: 'translateY(-10px)', opacity: 0 }, { transform: 'none', opacity: 1 }];
const dragOffsets = new WeakMap<Element, number>();
const sheetDrags = new WeakMap<HTMLElement, true>();

/**
 * A bottom sheet rises with a subtle damped spring (`from: 'bottom'`, default) or a desktop popover drops in
 * (`from: 'drop'`). Clears `.m-leaving` and reverses cleanly mid-flight if interrupting `sheetLeave`.
 * Instant snap with no spring under reduced motion.
 */
export function sheetEnter(el: HTMLElement, o: { from?: 'bottom' | 'drop' } = {}): Move {
  const from = now(el);
  dragOffsets.delete(el);
  el.classList.remove('m-leaving');
  el.style.transform = '';
  el.style.opacity = '';
  if (reduced() || !seen(el)) { stop(el); return DONE; }
  const frames = o.from === 'drop' ? SHEET_DROP_IN : SHEET_SPRING_IN;
  return play(el, frames, 'base', 'arrive', { scale: o.from === 'drop' ? 1 : 1.25, from });
}

/**
 * A bottom sheet leaves immediately for input (`.m-leaving` = `pointer-events: none`) and slides away.
 * Continues smoothly from any swipe-to-dismiss release offset stored by `bindSheetDrag`. If interrupted by
 * `sheetEnter`, does not hide or call `onDone`. Instant snap under reduced motion.
 */
export function sheetLeave(
  el: HTMLElement,
  o: { from?: 'bottom' | 'drop'; keepHidden?: boolean; onDone?: () => void } = {},
): Move {
  const draggedY = dragOffsets.get(el);
  dragOffsets.delete(el);
  el.classList.add('m-leaving');
  if (reduced() || !seen(el)) {
    stop(el);
    el.style.transform = '';
    el.style.opacity = '';
    if (!o.keepHidden) el.hidden = true;
    o.onDone?.();
    return DONE;
  }
  const fromFrame: Frame | null = draggedY !== undefined
    ? { transform: `translateY(${draggedY}px)`, opacity: el.style.opacity || '1' }
    : now(el);
  el.style.transform = '';
  el.style.opacity = '';
  const endY = o.from === 'drop' ? -8 : Math.max(56, (draggedY ?? 0) + 64);
  const frames: Frame[] = [
    fromFrame ?? { transform: 'none', opacity: 1 },
    { transform: `translateY(${endY}px)`, opacity: 0 },
  ];
  const m = play(el, frames, 'fast', 'leave', { fill: 'forwards', from: fromFrame });
  const mine = running.get(el);
  if (!mine) {
    el.classList.remove('m-leaving');
    if (!o.keepHidden) el.hidden = true;
    o.onDone?.();
    return DONE;
  }
  return m.then(() => {
    if (mine.playState === 'finished') {
      el.classList.remove('m-leaving');
      el.style.transform = '';
      el.style.opacity = '';
      if (!o.keepHidden) el.hidden = true;
      mine.cancel();
      o.onDone?.();
    }
  });
}

/** Springs a partially dragged or rubber-banded sheet cleanly back to rest. Instant reset under reduced motion. */
export function sheetSnapBack(el: HTMLElement, fromY: number): Move {
  el.style.transform = '';
  el.style.opacity = '';
  if (reduced() || !seen(el) || Math.abs(fromY) < 0.5) { stop(el); return DONE; }
  const over = fromY > 0 ? -3 : 2;
  return play(el, [
    { transform: `translateY(${fromY}px)` },
    { transform: `translateY(${over}px)`, offset: 0.72 },
    { transform: 'none' },
  ], 'base', 'arrive', { from: null });
}

/** Highest `scrollTop` among `target` and its ancestors up to `root` (inclusive), to guard inner scrolling. */
function maxScrollTop(target: EventTarget | null, root: HTMLElement): number {
  let max = root.scrollTop;
  let cur: Element | null = target instanceof Element ? target : null;
  while (cur && cur !== root) {
    if (cur.scrollTop > max) max = cur.scrollTop;
    cur = cur.parentElement;
  }
  return max;
}

/**
 * Wires swipe-to-dismiss on a bottom sheet using `src/core/sheet-drag.ts`. Idempotent per element.
 * Drags only from the top handle strip / `handle` selector or when content is scrolled to the top (`scrollTop <= 1`);
 * inner scrolls never drag the sheet, `pointercancel` snaps back, and under reduced motion there is no drag animation
 * while a swipe past the threshold still dismisses.
 */
export function bindSheetDrag(
  el: HTMLElement,
  o: { handle?: string; enabled?: () => boolean; onDismiss: () => void },
): void {
  if (sheetDrags.has(el)) return;
  sheetDrags.set(el, true);
  let state: SheetDragState = SHEET_DRAG_IDLE;
  let downTarget: EventTarget | null = null;

  const suppressNextClick = () => {
    const block = (ev: MouseEvent) => { ev.preventDefault(); ev.stopImmediatePropagation(); };
    el.addEventListener('click', block, { capture: true, once: true });
    requestAnimationFrame(() => el.removeEventListener('click', block, { capture: true }));
  };

  const detach = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    el.removeEventListener('touchmove', onTouchMove);
    delete el.dataset['sheetDrag'];
    downTarget = null;
  };

  const onTouchMove = (ev: TouchEvent) => {
    if (state.kind === 'dragging' && ev.cancelable) ev.preventDefault();
  };

  const runFx = (fx: ReturnType<typeof sheetDragStep>['fx'], wasDragging: boolean) => {
    for (const f of fx) {
      if (f.kind === 'capture') {
        stop(el);
        el.dataset['sheetDrag'] = '1';
        try { el.setPointerCapture(f.id); } catch { /* synthetic pointer events without an active OS pointer */ }
      } else if (f.kind === 'drag') {
        if (!reduced()) el.style.transform = `translateY(${f.offsetY}px)`;
      } else if (f.kind === 'dismiss') {
        if (wasDragging) suppressNextClick();
        if (!reduced()) dragOffsets.set(el, f.offsetY);
        else { el.style.transform = ''; el.style.opacity = ''; }
        o.onDismiss();
      } else if (f.kind === 'snapBack') {
        if (wasDragging) suppressNextClick();
        void sheetSnapBack(el, f.offsetY);
      }
    }
  };

  const onMove = (ev: PointerEvent) => {
    const scrollTop = state.kind === 'armed' ? maxScrollTop(downTarget, el) : 0;
    const res = sheetDragStep(state, { kind: 'move', id: ev.pointerId, x: ev.clientX, y: ev.clientY, t: ev.timeStamp, scrollTop });
    state = res.state;
    runFx(res.fx, false);
    if (state.kind === 'idle') detach();
  };

  const onUp = (ev: PointerEvent) => {
    const wasDragging = state.kind === 'dragging';
    const res = sheetDragStep(state, { kind: 'up', id: ev.pointerId, t: ev.timeStamp });
    state = res.state;
    if (state.kind === 'idle') detach();
    runFx(res.fx, wasDragging);
  };

  const onCancel = (ev: PointerEvent) => {
    const wasDragging = state.kind === 'dragging';
    const res = sheetDragStep(state, { kind: 'cancel', id: ev.pointerId });
    state = res.state;
    if (state.kind === 'idle') detach();
    runFx(res.fx, wasDragging);
  };

  el.addEventListener('pointerdown', (ev: PointerEvent) => {
    if (o.enabled && !o.enabled()) return;
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    const target = ev.target instanceof Element ? ev.target : null;
    if (target?.closest('input, textarea, select, option, [contenteditable]')) return;
    const r = el.getBoundingClientRect();
    if (!r.height) return;
    const onHandle = (ev.clientY - r.top <= 44) || !!(o.handle && target?.closest(o.handle));
    const scrollTop = maxScrollTop(target, el);
    const res = sheetDragStep(state, {
      kind: 'down', id: ev.pointerId, x: ev.clientX, y: ev.clientY, t: ev.timeStamp,
      onHandle, scrollTop, height: r.height,
    });
    state = res.state;
    if (state.kind === 'armed') {
      downTarget = target;
      window.addEventListener('pointermove', onMove, { passive: true });
      window.addEventListener('pointerup', onUp, { passive: true });
      window.addEventListener('pointercancel', onCancel, { passive: true });
      el.addEventListener('touchmove', onTouchMove, { passive: false });
    }
  }, { passive: true });
}

// ── frame-1 touch press feedback: passive delegation with touch tolerance, scroll cancel, and edge-slip coyote time ──
const PRESS_SELECTOR = 'button, .tab, [role="button"], [role="tab"], summary, .m-press, a[data-to]';
let touchPressInstalled = false;

/**
 * Installs passive delegated touch press feedback (`.m-down` applied in `requestAnimationFrame` on `pointerdown` for
 * `pointerType === 'touch'`). Zero DOM mutations and zero layout reads inside `pointerdown` or `pointerup` so
 * downstream handlers (such as `map.js` and `bindSheetDrag`) never force a synchronous layout inside a tap, while
 * `.m-down` still lands before frame 1 paints. Past `TOUCH_SLOP` (10 px) or once a scroll starts, cancels only `.m-down`
 * and coyote time while letting any browser-judged native click pass through (D3). Cancels on `pointercancel`, holds
 * 1 painted frame on lift, applies edge-slip coyote time (`COYOTE_PX`) on non-`.danger` buttons (D2) when a finger
 * within tolerance slips just past a button edge on lift, and drops a late duplicate native click on the same button
 * for `COYOTE_DEDUP_MS` (400 ms) after a fabricated coyote click.
 */
export function installTouchPress(): void {
  if (touchPressInstalled || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
  touchPressInstalled = true;
  type ActivePress = { el: HTMLElement; id: number; x: number; y: number; slopped: boolean; downRaf: number };
  let active: ActivePress | null = null;
  let coyoteDedup: { el: HTMLElement; at: number } | null = null;

  const cancelDownRaf = (p: ActivePress) => {
    if (p.downRaf) { cancelAnimationFrame(p.downRaf); p.downRaf = 0; }
  };

  const stopMoveWatch = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('scroll', onScroll, true);
  };
  const detachAll = () => {
    stopMoveWatch();
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
  };

  const tripSlop = () => {
    if (!active || active.slopped) return;
    active.slopped = true;
    cancelDownRaf(active);
    active.el.classList.remove('m-down');
    stopMoveWatch();
  };

  const onMove = (ev: PointerEvent) => {
    if (!active || ev.pointerId !== active.id) return;
    if (exceedsTouchSlop(ev.clientX - active.x, ev.clientY - active.y)) tripSlop();
  };

  const onScroll = (ev: Event) => {
    if (!active) return;
    const t = ev.target;
    if (t === document || t === window || (t instanceof Node && t.contains(active.el))) tripSlop();
  };

  const onCancel = (ev: PointerEvent) => {
    if (!active || ev.pointerId !== active.id) return;
    cancelDownRaf(active);
    active.el.classList.remove('m-down');
    active = null;
    detachAll();
  };

  const onUp = (ev: PointerEvent) => {
    if (!active || ev.pointerId !== active.id) return;
    const cur = active;
    active = null;
    detachAll();
    if (cur.slopped) {
      cancelDownRaf(cur);
      return;
    }
    const pendingDown = cur.downRaf !== 0;
    cancelDownRaf(cur);
    const liftX = ev.clientX, liftY = ev.clientY;
    let clicked = false;
    const seeClick = (cev: MouseEvent) => {
      if (cev.target instanceof Node && cur.el.contains(cev.target)) clicked = true;
    };
    document.addEventListener('click', seeClick, { capture: true, passive: true });
    requestAnimationFrame(() => {
      document.removeEventListener('click', seeClick, { capture: true });
      const canCoyote = !clicked && cur.el.isConnected && !cur.el.matches(':disabled')
        && cur.el.getAttribute('aria-disabled') !== 'true' && !cur.el.closest('[inert], [data-mapbox]');
      if (canCoyote) {
        const box = cur.el.getBoundingClientRect();
        if (shouldCoyoteClick({ x: liftX, y: liftY, box, clicked, danger: cur.el.classList.contains('danger') })) {
          cur.el.click();
          coyoteDedup = { el: cur.el, at: performance.now() };
        }
      }
      if (pendingDown) {
        if (seen(cur.el)) {
          cur.el.classList.add('m-down');
          requestAnimationFrame(() => {
            if (active?.el !== cur.el) cur.el.classList.remove('m-down');
          });
        }
      } else if (active?.el !== cur.el) {
        cur.el.classList.remove('m-down');
      }
    });
  };

  document.addEventListener('click', (ev: MouseEvent) => {
    if (!coyoteDedup) return;
    if (!isDuplicateAfterCoyote(coyoteDedup.at, performance.now())) {
      coyoteDedup = null;
      return;
    }
    const target = ev.target instanceof Node ? ev.target : null;
    if (target && coyoteDedup.el.contains(target)) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      coyoteDedup = null;
    }
  }, { capture: true });

  document.addEventListener('pointerdown', (ev: PointerEvent) => {
    coyoteDedup = null;
    if (ev.pointerType !== 'touch') return;
    const raw = ev.target instanceof Element ? ev.target : null;
    const el = raw?.closest<HTMLElement>(PRESS_SELECTOR) ?? null;
    if (!el || el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true' || el.closest('[inert]')) return;
    const prev = active;
    if (prev) {
      cancelDownRaf(prev);
      detachAll();
      if (prev.el !== el) requestAnimationFrame(() => { if (active?.el !== prev.el) prev.el.classList.remove('m-down'); });
    }
    const entry: ActivePress = { el, id: ev.pointerId, x: ev.clientX, y: ev.clientY, slopped: false, downRaf: 0 };
    active = entry;
    entry.downRaf = requestAnimationFrame(() => {
      entry.downRaf = 0;
      if (active === entry && !entry.slopped && entry.el.isConnected) entry.el.classList.add('m-down');
    });
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    window.addEventListener('pointerup', onUp, { passive: true });
    window.addEventListener('pointercancel', onCancel, { passive: true });
  }, { capture: true, passive: true });
}

/**
 * Takes a window or a toast off the screen: it is out of the page at once (not modal, not focusable, no longer matched as
 * open, the page behind it scrolls again), fades while it goes, then is removed. `win` is the part that moves; the rest fades.
 */
export function dismiss(el: HTMLElement, win: Element | null = null): Move {
  if (reduced()) { el.remove(); return DONE; }
  // where a window still rising is, read before the page changes: after, the read would restyle the whole page
  const fromWin = win && now(win), fromEl = now(el);
  el.classList.remove('show', 'sys-overlay');
  el.classList.add('m-leaving');
  el.inert = true;
  el.setAttribute('aria-hidden', 'true');
  for (const w of [el, win]) for (const a of ['aria-modal', 'role', 'id', 'aria-labelledby', 'aria-live']) w?.removeAttribute(a);
  const moves = win
    ? [play(win, OUT, 'fast', 'leave', { fill: 'forwards', from: fromWin }), play(el, [{ opacity: 1 }, { opacity: 0 }], 'fast', 'leave', { fill: 'forwards', from: fromEl })]
    : [play(el, OUT, 'fast', 'leave', { fill: 'forwards', from: fromEl })];
  return Promise.all(moves).then(() => el.remove());
}

/** A press made without a finger (a key, a shortcut). A tap's press is CSS (`:active` in the Motion block), in the same frame. */
export const press = (el: Element): Move => play(el, [{ transform: 'scale(.96)' }, { transform: 'none' }], 'fast', 'arrive');

/** Something new that matters appears: it grows past its size and settles (`--ease-pop`). */
export const pop = (el: Element): Move =>
  play(el, [{ opacity: 0, transform: 'scale(.6)' }, { opacity: 1, transform: 'none' }], 'base', 'pop');

/** One brief liveness pulse on a small status mark (`--t-base`, opacity + scale only, zero layout reads). Off under reduced motion. */
export const pulse = (el: Element): Move =>
  play(el, [{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(1.55)', opacity: .45, offset: .35 }, { transform: 'scale(1)', opacity: 1 }], 'base', 'arrive', { from: null });

/** One short shake: a crit, a hunter going down. Never for an ordinary hit. */
export const shake = (el: Element): Move => play(el, [
  { transform: 'none' }, { transform: 'translateX(-6px)', offset: .15 }, { transform: 'translateX(5px)', offset: .35 },
  { transform: 'translateX(-3px)', offset: .55 }, { transform: 'translateX(2px)', offset: .75 }, { transform: 'none' },
], 'slow', 'arrive');

// ── the coin (src/views/coin.js): it goes up and turns over until it is told where it landed ──
// Every frame is `translateY() rotateY()`, so the browser turns the angle itself; a frame of another shape would be
// blended as a matrix, which takes the shortest way round and loses the turns. Neither move takes over from where the
// coin is (`from: null`): a coin turns too fast for the jump to its first frame to show.
/**
 * A called coin in the air: it rises, turns over and over and stays up, one turn each `--t-slow`, until `landOn` takes
 * it over. It never settles by itself. Under reduced motion it holds still and the words say it is in the air.
 */
export const spin = (el: Element): Move => play(el, [
  { transform: 'translateY(-18px) rotateY(0deg)' }, { transform: 'translateY(-24px) rotateY(180deg)', offset: .5 }, { transform: 'translateY(-18px) rotateY(360deg)' },
], 'slow', 'arrive', { iterations: Infinity, from: null });
/**
 * The coin comes down on `side` with two more turns and settles with a small bounce (`--ease-pop`). It ends where the
 * coin's CSS rests it: heads up, or turned over (180 degrees, here 900) for tails.
 */
export const landOn = (el: Element, side: 'heads' | 'tails'): Move => play(el, [
  { transform: 'translateY(-24px) rotateY(0deg)' }, { transform: `translateY(0px) rotateY(${side === 'tails' ? 900 : 720}deg)` },
], 'slow', 'pop', { scale: 2, from: null });

// ── the layer: one fixed, untouchable layer over the page for what is drawn above an element (a flash, a burst) ──
let layerEl: HTMLElement | null = null;
let vigEl: HTMLElement | null = null;
function layer(): HTMLElement {
  if (layerEl && layerEl.isConnected) return layerEl;
  layerEl = document.createElement('div');
  layerEl.className = 'm-layer';
  layerEl.setAttribute('aria-hidden', 'true');
  document.body.appendChild(layerEl);
  return layerEl;
}

/** Brief crimson edge vignette on the pooled overlay layer when the player takes damage. Zero layout reads; off under reduced motion. */
export function vignette(): Move {
  if (reduced() || typeof document === 'undefined' || !document.body) return DONE;
  if (!vigEl || !vigEl.isConnected) {
    vigEl = document.createElement('i');
    vigEl.className = 'm-vig';
    layer().appendChild(vigEl);
  }
  return play(vigEl, [{ opacity: 0, offset: 0 }, { opacity: 0.92, offset: 0.14 }, { opacity: 0, offset: 1 }], 'slow', 'leave', {
    from: null,
    id: 'm-vignette',
  });
}

/** A pale light over an element, gone in `--t-slow`: "this one just changed" (a card saved, a row updated). */
export function flash(el: Element, tone: 'acc' | 'gold' | 'red' = 'acc'): Move {
  if (reduced() || !el.isConnected) return DONE;
  const r = el.getBoundingClientRect();
  const f = document.createElement('i');
  f.className = `m-flash m-${tone}`;
  layer().appendChild(f);
  const at = `translate(${r.left}px,${r.top}px) scale(${r.width / 100},${r.height / 100})`;
  return play(f, [{ transform: at, opacity: 0 }, { transform: at, opacity: .3, offset: .25 }, { transform: at, opacity: 0 }], 'slow', 'leave')
    .then(() => f.remove());
}

/**
 * A thing removed fades off where it stood: a copy of it on the layer, with no id, data or role, so nothing finds or taps
 * it while it goes. Call it just before the element is removed or redrawn.
 */
export function fadeOff(el: Element): Move {
  if (reduced() || !el.isConnected) return DONE;
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return DONE;
  const c = el.cloneNode(true) as HTMLElement;
  for (const n of [c, ...c.querySelectorAll('*')]) for (const a of [...n.attributes]) if (a.name !== 'class' && a.name !== 'style') n.removeAttribute(a.name);
  c.style.width = `${r.width}px`; c.style.height = `${r.height}px`; c.style.margin = '0'; c.style.boxSizing = 'border-box';
  layer().appendChild(c);
  const at = `translate(${r.left}px,${r.top}px)`;
  return play(c, [{ transform: at, opacity: 1 }, { transform: `${at} scale(.92)`, opacity: 0 }], 'fast', 'leave', { fill: 'forwards' }).then(() => c.remove());
}

/**
 * Crossfades from `outgoing` to the element `change()` returns, over `--t-base`. The outgoing copy lives on the layer
 * with its attributes stripped (keeping `src` on images so the decoded bitmap fades out cleanly) and any animated
 * descendants frozen at their live `transform` with `animation: none`, so the page never holds two copies of a card
 * and a drifting image fades from where it stood. Under reduced motion `change()` runs at once for a plain cut.
 */
export function crossfade(outgoing: Element | null, change: () => Element | null): Move {
  if (reduced()) { change(); return DONE; }
  const rect = outgoing && outgoing.isConnected ? outgoing.getBoundingClientRect() : null;
  const ghost = rect && rect.width && rect.height ? (outgoing!.cloneNode(true) as HTMLElement) : null;
  const frozen: Array<{ index: number; transform: string }> = [];
  if (ghost && outgoing) {
    [...outgoing.querySelectorAll('*')].forEach((node, index) => {
      const cs = getComputedStyle(node);
      const anim = cs.animationName && cs.animationName !== 'none';
      const waapi = !anim && typeof node.getAnimations === 'function' && node.getAnimations().some(a => a.playState === 'running');
      if (anim || waapi) frozen.push({ index, transform: cs.transform });
    });
  }
  const incoming = change();
  const moves: Move[] = [];
  if (ghost && rect) {
    const L = layer();
    for (const prev of L.querySelectorAll('.m-crossfade')) prev.remove();
    const ghostNodes = ghost.querySelectorAll('*');
    for (const { index, transform } of frozen) {
      const gNode = ghostNodes.item(index) as HTMLElement | null;
      if (gNode && gNode.style) {
        gNode.style.animation = 'none';
        gNode.style.transform = transform;
      }
    }
    for (const n of [ghost, ...ghostNodes]) {
      for (const a of [...n.attributes]) {
        if (a.name !== 'class' && a.name !== 'style' && !(n.tagName === 'IMG' && a.name === 'src')) n.removeAttribute(a.name);
      }
    }
    ghost.classList.add('m-crossfade');
    ghost.style.width = `${rect.width}px`; ghost.style.height = `${rect.height}px`; ghost.style.margin = '0'; ghost.style.boxSizing = 'border-box';
    L.appendChild(ghost);
    const at = `translate(${rect.left}px,${rect.top}px)`;
    moves.push(play(ghost, [{ transform: at, opacity: 1 }, { transform: at, opacity: 0 }], 'base', 'leave', { fill: 'forwards', from: null }).then(() => ghost.remove()));
  }
  if (incoming) moves.push(play(incoming, [{ opacity: 0 }, { opacity: 1 }], 'base', 'arrive', { from: null }));
  return moves.length ? Promise.all(moves).then(() => undefined) : DONE;
}

/** A mark of light travels from one box's edge to another's (the bottom bar's lit tab), so the eye follows where it went. */
export function travel(from: DOMRect, to: DOMRect, edge: 'top' | 'left' = 'top'): Move {
  if (reduced() || (from.left === to.left && from.top === to.top)) return DONE;
  const m = document.createElement('i');
  m.className = `m-travel m-travel-${edge}`;
  layer().appendChild(m);
  const at = (r: DOMRect) => (edge === 'top' ? `translate(${r.left}px,${r.top}px) scaleX(${r.width / 100})` : `translate(${r.left}px,${r.top}px) scaleY(${r.height / 100})`);
  return play(m, [{ transform: at(from), opacity: 1 }, { transform: at(to), opacity: 1, offset: .8 }, { transform: at(to), opacity: 0 }], 'base', 'arrive')
    .then(() => m.remove());
}

// ── slide: rows move to their new places (FLIP: where they were, change, where they are, move back by transform, let go) ──
type Spot = { x: number; y: number };
const marks = new WeakMap<Element, Map<string, Spot>>();
/** Where each row is inside `box`, so a scroll between two looks changes nothing. */
function spots(box: Element, rows: () => Iterable<HTMLElement>, key: (el: HTMLElement) => string | undefined): Map<string, Spot> {
  const b = box.getBoundingClientRect(), out = new Map<string, Spot>();
  for (const el of rows()) { const k = key(el); if (k) { const r = el.getBoundingClientRect(); out.set(k, { x: r.left - b.left, y: r.top - b.top }); } }
  return out;
}

/**
 * `change` redraws the rows inside `box` (`rows()` finds them, `key` names each). With `moved`, a row that was there
 * before slides from its old place to its new one and a new row just appears; without, the change is drawn as it is.
 * Where the rows were is remembered from the last redraw (read at the start of the next frame, when the page is laid out
 * already), so a slide costs one layout, the one the frame needs anyway.
 */
export function slideTo(box: Element, rows: () => Iterable<HTMLElement>, key: (el: HTMLElement) => string | undefined, change: () => void, moved = true): Move {
  if (reduced() || !seen(box)) { change(); marks.delete(box); return DONE; }
  const before = moved ? marks.get(box) ?? spots(box, rows, key) : null;
  change();
  if (!before) { requestAnimationFrame(() => { if (seen(box)) marks.set(box, spots(box, rows, key)); }); return DONE; }
  const list = [...rows()];
  list.forEach(stop);
  const after = spots(box, rows, key);
  marks.set(box, after);
  const moves: Move[] = [];
  for (const el of list) {
    const k = key(el), was = k ? before.get(k) : undefined, is = k ? after.get(k) : undefined;
    if (!was || !is) continue;
    const dx = was.x - is.x, dy = was.y - is.y;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
    moves.push(play(el, [{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], 'base', 'arrive', { from: null }));
  }
  return Promise.all(moves).then(() => undefined);
}

// ── the map (src/views/map.js): a token goes its way, a number rises off it, a blast's ring opens ──
/**
 * A token goes along its way: through each of `points` (its `transform` at each tile, the first where it stood) at a
 * walk's pace, a tile at a time, and ends in its own style. A straight move is two points.
 */
export function along(el: Element, points: readonly string[], o: { readonly ms?: number } = {}): Move {
  if (points.length < 2) return DONE;
  const frames = points.map((transform, i) => ({ transform, offset: i / (points.length - 1) }));
  return play(el, frames, 'base', 'arrive', {
    ...(o.ms !== undefined ? { ms: o.ms } : { scale: Math.min(2.5, Math.max(1, (points.length - 1) / 2)) }),
    from: null,
  });
}
/** A number rises off a token and fades: what a hit or a heal just did. It stays invisible after; the caller removes it. */
export const rise = (el: Element): Move => play(el, [
  { transform: 'translateY(0) scale(.8)', opacity: 0 }, { transform: 'translateY(-10px) scale(1)', opacity: 1, offset: .2 }, { transform: 'translateY(-30px)', opacity: 0 },
], 'slow', 'leave', { scale: 1.25, fill: 'forwards', from: null });
/** A blast's ring opens from its centre to its size and fades where it landed. */
export const spread = (el: Element): Move => play(el, [{ transform: 'scale(.15)', opacity: .9 }, { transform: 'scale(1)', opacity: 0 }], 'slow', 'arrive', { fill: 'forwards', from: null });

/** Disc-token attack lunge motion duration (ms), excluding the contact hitstop freeze. */
export const DISC_LUNGE_MS = 140;
/** Visual hitstop hold at the apex of a disc-token attack lunge (ms, never blocks input). */
export const DISC_HITSTOP_MS = 45;
/** Contact delay (ms) when a disc lunge meets its target and triggers impact/rising numbers. */
export const DISC_CONTACT_MS = 65;
const DISC_LUNGE_PX = 11;
const DISC_RECOIL_PX = 6;

/**
 * Directional lunge + 45 ms hitstop on a disc token's `.mp-disc` (compositor `transform` only, zero layout reads).
 * Returns `DISC_CONTACT_MS` when the lunge starts, or `0` under reduced motion or when the token is not shown.
 */
export function lunge(
  disc: Element,
  toward: { readonly dx: number; readonly dy: number } | null,
  o: { readonly facing?: 1 | -1 } = {},
): number {
  if (reduced() || typeof disc.animate !== 'function' || !seen(disc)) return 0;
  const dx = toward ? toward.dx : (o.facing ?? 1);
  const dy = toward ? toward.dy : 0;
  const len = Math.hypot(dx, dy);
  const ux = len > 0 ? dx / len : (o.facing ?? 1);
  const uy = len > 0 ? dy / len : 0;
  const lx = Math.round(ux * DISC_LUNGE_PX);
  const ly = Math.round(uy * DISC_LUNGE_PX);
  const total = DISC_LUNGE_MS + DISC_HITSTOP_MS;
  const outAt = DISC_CONTACT_MS / total;
  const holdAt = (DISC_CONTACT_MS + DISC_HITSTOP_MS) / total;
  const peak = `translate(${lx}px,${ly}px) scale(1.12)`;
  void play(
    disc,
    [
      { transform: 'none', offset: 0 },
      { transform: peak, offset: outAt },
      { transform: peak, offset: holdAt },
      { transform: 'none', offset: 1 },
    ],
    'base',
    'arrive',
    { ms: total, from: null, id: 'm-lunge' },
  );
  return DISC_CONTACT_MS;
}

/**
 * 1-frame white -> crimson impact flash + directional hitstop recoil on a disc token's `.mp-disc`.
 * Pure compositor `transform` + `opacity` with zero `getBoundingClientRect` and zero DOM allocation.
 * No-ops immediately under reduced motion.
 */
export function impact(
  disc: Element,
  toward?: { readonly dx: number; readonly dy: number } | null,
): Move {
  if (reduced() || typeof disc.animate !== 'function' || !seen(disc)) return DONE;
  const dx = toward ? toward.dx : -1;
  const dy = toward ? toward.dy : 0;
  const len = Math.hypot(dx, dy);
  const rx = Math.round((len > 0 ? dx / len : -1) * DISC_RECOIL_PX);
  const ry = Math.round((len > 0 ? dy / len : 0) * DISC_RECOIL_PX);
  const recoil = `translate(${rx}px,${ry}px) scale(.92)`;
  const moves: Move[] = [
    play(
      disc,
      [
        { transform: 'none', offset: 0 },
        { transform: recoil, offset: 0.2 },
        { transform: recoil, offset: 0.5 },
        { transform: 'none', offset: 1 },
      ],
      'base',
      'arrive',
      { ms: 150, from: null, id: 'm-impact-recoil' },
    ),
  ];
  const imp = disc.querySelector('.mp-imp');
  if (imp) {
    moves.push(
      play(
        imp,
        [
          { opacity: 0, offset: 0 },
          { opacity: 0.78, offset: 0.16 },
          { opacity: 0, offset: 1 },
        ],
        'base',
        'leave',
        { ms: 150, from: null, id: 'm-impact-red' },
      ),
    );
    const white = imp.querySelector('i');
    if (white) {
      moves.push(
        play(
          white,
          [
            { opacity: 0.96, offset: 0 },
            { opacity: 0.96, offset: 0.55 },
            { opacity: 0, offset: 1 },
          ],
          'fast',
          'leave',
          { ms: 42, easing: 'linear', from: null, id: 'm-impact-white' },
        ),
      );
    }
  }
  return Promise.all(moves).then(() => undefined);
}

/** One step-end keyframe on a horizontal figure strip (`translateX` only, never `background-position`). */
export type FrameStep = { readonly transform: string; readonly offset: number; readonly easing?: string };

/** Builds cumulative step-end keyframes for stepping a horizontal sprite strip across `cells` with `holds` (ms). */
export function frameKeyframes(
  cells: readonly number[],
  holds: readonly number[],
  cellW: number,
): { readonly frames: FrameStep[]; readonly totalMs: number } {
  const totalMs = holds.reduce((sum, d) => sum + Math.max(0, d), 0);
  if (cells.length < 2 || totalMs <= 0) return { frames: [], totalMs };
  const out: FrameStep[] = [];
  cells.reduce((elapsed, cell, i) => {
    out.push({ transform: `translateX(${-cell * cellW}px)`, offset: elapsed / totalMs, easing: 'step-end' });
    return elapsed + Math.max(0, holds[i] ?? 0);
  }, 0);
  out.push({ transform: `translateX(${-cells[cells.length - 1]! * cellW}px)`, offset: 1 });
  return { frames: out, totalMs };
}

/**
 * Steps a figure strip (`strip`) through `cells` with cumulative `holds` (ms) using WAAPI `step-end` on `transform`.
 * One-entry clips and reduced motion stop any running strip animation and return at once so the strip rests on its
 * inline style. Pass negative `delay` for per-token idle phase; pass `hold: true` to hold the final cell (e.g. `down`).
 */
export function frames(
  strip: Element,
  cells: readonly number[],
  holds: readonly number[],
  o: { readonly cellW: number; readonly loop?: boolean; readonly delay?: number; readonly hold?: boolean },
): Move {
  const { frames: kf, totalMs } = frameKeyframes(cells, holds, o.cellW);
  if (kf.length < 2 || totalMs <= 0 || reduced()) {
    stop(strip);
    return DONE;
  }
  return play(strip, kf, 'base', 'arrive', {
    ms: totalMs,
    easing: 'linear',
    iterations: o.loop ? Infinity : 1,
    delay: o.delay ?? 0,
    fill: o.hold ? 'forwards' : 'none',
    from: null,
  });
}

// ── numbers ──
/** Leaves fast and settles: where a counted number is at time t (0 to 1) of its count. */
export const easeOut = (t: number): number => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;
/** The whole number a count from `from` to `to` shows at time t; exactly `to` at the end. */
export const countAt = (from: number, to: number, t: number): number => (t >= 1 ? to : Math.round(from + (to - from) * easeOut(t)));

const counting = new WeakMap<Element, { shown: number; stop(): void }>();
/** Forgets what a bar or number showed, so the next `fillTo` or `numberTo` on it is drawn at once: it shows another thing now. */
export function forget(el: Element): void { fillsOf.delete(el); lastShownOf.delete(el); counting.get(el)?.stop(); }

/** What a number redrawn as new markup showed last, by key (the sheet's XP percentage). Kept to the most recent SHOWN_CAP keys. */
const SHOWN_CAP = 400;
/**
 * A number rolls to its value over `--t-slow`. Its digits are tabular, so its width does not jump. A count already running
 * on the element is taken over from the number it shows.
 */
export function countTo(el: HTMLElement, from: number, to: number, format: (n: number) => string = String): Move {
  el.classList.add('m-num');
  const prev = counting.get(el);
  if (prev) { from = prev.shown; prev.stop(); }
  if (reduced() || from === to || !seen(el)) { el.textContent = format(to); return DONE; }
  const dur = ms('slow');
  return new Promise(resolve => {
    let raf = 0;
    const t0 = performance.now();
    const state = { shown: from, stop: () => { cancelAnimationFrame(raf); counting.delete(el); resolve(); } };
    counting.set(el, state);
    const tick = (now: number) => {
      const t = el.isConnected ? (now - t0) / dur : 1;
      state.shown = countAt(from, to, t);
      el.textContent = format(state.shown);
      if (t < 1) raf = requestAnimationFrame(tick); else { counting.delete(el); resolve(); }
    };
    el.textContent = format(from);
    raf = requestAnimationFrame(tick);
  });
}

const lastShown = new Map<string, number>();
const lastShownOf = new WeakMap<Element, number>();
/**
 * Shows `n` in `el`: it counts from the number shown there last (by `key` when the element is redrawn as new markup), or
 * is set at once the first time, while hidden, or when it did not change.
 */
export function numberTo(el: HTMLElement, n: number, format: (n: number) => string = String, key?: string): Move {
  const was = key !== undefined ? lastShown.get(key) : lastShownOf.get(el);
  if (key !== undefined) { lastShown.delete(key); lastShown.set(key, n); if (lastShown.size > SHOWN_CAP) lastShown.delete(lastShown.keys().next().value ?? ''); }
  lastShownOf.set(el, n);
  if (was === undefined || was === n) { el.classList.add('m-num'); if (!counting.has(el)) el.textContent = format(n); return DONE; }
  return countTo(el, was, n, format);
}

/** The face of a die while it tumbles: `steps` numerals that are not the rolled one, then the rolled one. */
export const tumbleFaces = (value: number, sides: number, steps: number): number[] =>
  Array.from({ length: steps }, (_, i) => { const n = ((value - 1 + (i + 1) * 7) % Math.max(2, sides)) + 1; return n === value ? (n % sides) + 1 : n; }).concat(value);

/** A die's numerals tumble for `--t-slow` and land on the value already rolled (src/edge/roll.ts rolled it; this only shows it). */
export function tumble(el: HTMLElement, value: number, sides: number, format: (n: number) => string = String): Move {
  el.classList.add('m-num');
  const prev = counting.get(el);
  if (prev) prev.stop();
  if (reduced() || sides < 2 || !seen(el)) { el.textContent = format(value); return DONE; }
  const faces = tumbleFaces(value, sides, 6), dur = ms('slow');
  return new Promise(resolve => {
    let raf = 0;
    const t0 = performance.now();
    const state = { shown: value, stop: () => { cancelAnimationFrame(raf); counting.delete(el); el.textContent = format(value); resolve(); } };
    counting.set(el, state);
    const tick = (now: number) => {
      const t = el.isConnected ? (now - t0) / dur : 1;
      el.textContent = format(faces[Math.min(faces.length - 1, Math.floor(t * (faces.length - 1)))] ?? value);
      if (t < 1) { raf = requestAnimationFrame(tick); return; }
      el.textContent = format(value); counting.delete(el); void pop(el).then(resolve);
    };
    raf = requestAnimationFrame(tick);
  });
}

// ── bars ──
const clamp01 = (f: number): number => (Number.isFinite(f) ? Math.min(1, Math.max(0, f)) : 0);

/** The markup of a bar's fill at a fraction, for a view's first draw: `<div class="bar …">${fillMarkup(f)}</div>`. */
export const fillMarkup = (fraction: number): string => `<i style="--f:${clamp01(fraction)}"></i>`;

const fillsOf = new WeakMap<Element, number>();
/**
 * A bar fills or drains to `fraction` by `transform: scaleX` over `--t-slow`. On a loss a pale trail stays at the old
 * value for a beat and then follows, so the size of the hit is seen. The bar remembers what it showed, so a screen that
 * updates in place (src/views/patch.ts) keeps the node and the move starts from there; the first fill is drawn at once.
 */
export function fillTo(bar: Element, fraction: number, o: { trail?: boolean; from?: number } = {}): Move {
  const f = clamp01(fraction);
  const fill = bar.querySelector<HTMLElement>(':scope > i');
  if (!fill) return DONE;
  const was = o.from !== undefined ? clamp01(o.from) : fillsOf.get(bar);
  let trail = bar.querySelector<HTMLElement>(':scope > .m-trail');
  // where a moving fill and trail are, read before the bar changes: after a write the read restyles it in this task
  const fillAt = now(fill), trailAt = trail && now(trail);
  fillsOf.set(bar, f);
  fill.style.setProperty('--f', String(f));
  if (reduced()) { trail?.style.setProperty('--f', String(f)); return DONE; }
  if (o.trail !== false && was !== undefined && f < was) {
    if (!trail) { trail = document.createElement('b'); trail.className = 'm-trail'; bar.insertBefore(trail, fill); }
    trail.style.setProperty('--f', String(f));
  } else if (trail) trail.style.setProperty('--f', String(f));
  if (was === undefined || was === f) return DONE;
  const moves = [play(fill, [{ transform: `scaleX(${was})` }, { transform: `scaleX(${f})` }], f < was ? 'base' : 'slow', 'arrive', { scale: f < was ? 1.3 : 1, from: fillAt })];
  if (trail && f < was) moves.push(play(trail, [{ transform: `scaleX(${was})` }, { transform: `scaleX(${was})`, offset: .35 }, { transform: `scaleX(${f})` }], 'slow', 'leave', { scale: 1.3, from: trailAt }));
  return Promise.all(moves).then(() => undefined);
}

/** The whole percentage a fraction shows: 100% only when it is all there. */
export const percent = (fraction: number): number => Math.floor(clamp01(fraction) * 100 + 1e-9);

/**
 * Real progress in `el`: a fraction is a bar and a whole percentage; null is "waiting, no number to show": a quiet pulse
 * and the words of what it waits for. Never a made-up number.
 */
export function progress(el: HTMLElement, fraction: number | null, words = ''): void {
  const mode = fraction === null ? 'wait' : 'bar';
  if (el.dataset['prog'] !== mode) {
    el.dataset['prog'] = mode;
    el.classList.add('m-prog');
    el.innerHTML = mode === 'wait'
      ? '<span class="m-wait" aria-hidden="true"></span><span class="m-prog-words"></span>'
      : `<span class="bar m-prog-bar">${fillMarkup(0)}</span><span class="m-prog-pct m-num"></span><span class="m-prog-words"></span>`;
  }
  // the bar first: it reads where its fill is moving, a style pass of its own once the words below have changed
  if (fraction !== null) void fillTo(el.querySelector('.m-prog-bar') as Element, fraction, { trail: false });
  (el.querySelector('.m-prog-words') as HTMLElement).textContent = words;
  if (fraction === null) { el.setAttribute('role', 'status'); el.removeAttribute('aria-valuenow'); return; }
  const p = percent(fraction);
  el.setAttribute('role', 'progressbar');
  el.setAttribute('aria-valuemin', '0'); el.setAttribute('aria-valuemax', '100'); el.setAttribute('aria-valuenow', String(p));
  (el.querySelector('.m-prog-pct') as HTMLElement).textContent = `${p}%`;
}

// ── bursts: particles on earned moments only. A kind is a row; `life` is in units of --t-slow ──
type BurstKind = { colour: string; count: number; spread: number; rise: number; life: number };
export const BURSTS = {
  /** a critical hit: gold sparks thrown out evenly */
  crit: { colour: '--gold', count: 16, spread: 64, rise: 0, life: 1.4 },
  /** a monster goes down: red shards fall away */
  kill: { colour: '--red', count: 20, spread: 72, rise: 36, life: 1.75 },
  /** a level-up: the System's blue light rises */
  levelup: { colour: '--cyan', count: 24, spread: 80, rise: -120, life: 1.8 },
  /** a boss staggered: a tight gold ring */
  stagger: { colour: '--gold', count: 12, spread: 48, rise: 0, life: 1.2 },
  /** a channel released: mana motes thrown out */
  channel: { colour: '--mp', count: 18, spread: 70, rise: -24, life: 1.5 },
  /** a shadow extracted: violet smoke rising */
  extract: { colour: '--purple', count: 22, spread: 60, rise: -90, life: 1.8 },
} as const satisfies Record<string, BurstKind>;
export type Burst = keyof typeof BURSTS;

/** The most particles alive at once, across every burst: two full bursts. A burst past it draws fewer. */
export const POOL_CAP = 48;

/** A fixed set of things made at most `cap` times and reused. `take` answers fewer than asked when all are in use. */
export function makePool<T>(cap: number, make: () => T): { take(n: number): T[]; give(t: T): void; size(): number } {
  const free: T[] = [];
  let made = 0;
  return {
    take(n) {
      const out: T[] = [];
      while (out.length < n) {
        const t = free.pop() ?? (made < cap ? (made++, make()) : undefined);
        if (t === undefined) break;
        out.push(t);
      }
      return out;
    },
    give(t) { free.push(t); },
    size: () => made,
  };
}

/** Where particle i of n goes: evenly round the circle (golden angle), at a distance that varies so it is not a ring. */
export function spreadOf(i: number, n: number, spread: number): { dx: number; dy: number } {
  const a = i * 2.39996, d = spread * (0.55 + 0.45 * (((i * 7) % n) / Math.max(1, n - 1)));
  return { dx: Math.round(Math.cos(a) * d), dy: Math.round(Math.sin(a) * d) };
}

let bits: ReturnType<typeof makePool<HTMLElement>> | null = null;
/** A burst of particles at a point or an element's centre. Nothing under reduced motion. */
export function burst(kind: Burst, at: Element | { x: number; y: number }): Move {
  if (reduced() || ('getBoundingClientRect' in at && !seen(at))) return DONE;
  const k: BurstKind = BURSTS[kind];
  const p = 'getBoundingClientRect' in at ? (r => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 }))(at.getBoundingClientRect()) : at;
  const L = layer();
  bits ??= makePool(POOL_CAP, () => { const b = document.createElement('i'); b.className = 'm-bit'; return b; });
  const got = bits.take(k.count);
  return Promise.all(got.map((b, i) => {
    if (b.parentNode !== L) L.appendChild(b);
    b.style.background = `var(${k.colour})`;
    const { dx, dy } = spreadOf(i, k.count, k.spread);
    const from = `translate(${p.x}px,${p.y}px) scale(1)`, to = `translate(${p.x + dx}px,${p.y + dy + k.rise}px) scale(.3)`;
    return play(b, [{ transform: from, opacity: 1 }, { transform: to, opacity: 0 }], 'slow', 'arrive', { scale: k.life, fill: 'forwards' })
      .then(() => { bits?.give(b); });
  })).then(() => undefined);
}
