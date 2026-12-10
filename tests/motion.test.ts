// The motion system's rules that hold without a browser: a count lands on its value, the particle pool has a cap, the
// tokens are the times the design names, and under reduced motion every move ends at once in its final state.
import { afterEach, expect, test } from 'bun:test';
import { BURSTS, DISC_CONTACT_MS, DISC_HITSTOP_MS, DISC_LUNGE_MS, POOL_CAP, burst, countAt, countTo, crossfade, enter, fillTo, frames, impact, installTouchPress, isAnimating, lunge, makePool, parseTime, percent, sheetEnter, sheetLeave, sheetSnapBack, spreadOf, stop, tumbleFaces, vignette } from '../src/views/motion.ts';

const css = await Bun.file(import.meta.dir + '/../public/app.css').text();
const token = (name: string) => parseTime(new RegExp(`${name}:([^;]+);`).exec(css)?.[1] ?? '');

test('the three durations are the design\'s: about 120, 200 and 320 ms, each longer than the one before', () => {
  const [fast, base, slow] = [token('--t-fast'), token('--t-base'), token('--t-slow')];
  expect([fast, base, slow].every(Number.isFinite)).toBe(true);
  expect(Math.abs(fast - 120)).toBeLessThanOrEqual(20);
  expect(Math.abs(base - 200)).toBeLessThanOrEqual(30);
  expect(Math.abs(slow - 320)).toBeLessThanOrEqual(40);
  expect(fast < base && base < slow).toBe(true);
});

test('a count shows its start at the start, lands exactly on its value at the end, and never runs past it', () => {
  for (const [from, to] of [[0, 1], [10, 250], [250, 10], [-5, 7], [0, 1_000_000], [3, 3]] as const) {
    expect(countAt(from, to, 0)).toBe(from);
    expect(countAt(from, to, 1)).toBe(to);
    expect(countAt(from, to, 1.7)).toBe(to);
    const shown = Array.from({ length: 21 }, (_, i) => countAt(from, to, i / 20));
    expect(shown.every(n => Number.isInteger(n) && n >= Math.min(from, to) && n <= Math.max(from, to))).toBe(true);
    expect(shown.every((n, i) => i === 0 || (to >= from ? n >= shown[i - 1]! : n <= shown[i - 1]!))).toBe(true);
  }
});

test('the particle pool never makes more than its cap, and a burst past it gets fewer', () => {
  const pool = makePool(POOL_CAP, () => ({}));
  const first = pool.take(30), second = pool.take(30);
  expect(first).toHaveLength(30);
  expect(second).toHaveLength(POOL_CAP - 30);
  expect(pool.size()).toBe(POOL_CAP);
  first.forEach(t => pool.give(t));
  expect(pool.take(24)).toHaveLength(24);
  expect(pool.size()).toBe(POOL_CAP);
});

test('every burst kind keeps the budget: at most 24 particles, gone within 600 ms', () => {
  const slow = token('--t-slow');
  for (const [kind, k] of Object.entries(BURSTS)) {
    expect(k.count, kind).toBeLessThanOrEqual(24);
    expect(k.life * slow, kind).toBeLessThanOrEqual(600);
  }
  expect(POOL_CAP).toBeGreaterThanOrEqual(2 * Math.max(...Object.values(BURSTS).map(k => k.count)));
});

test('a burst throws its particles all round, none further than its spread', () => {
  const n = 16, spread = 64, at = Array.from({ length: n }, (_, i) => spreadOf(i, n, spread));
  expect(at.every(({ dx, dy }) => Math.hypot(dx, dy) <= spread + 1)).toBe(true);
  for (const quadrant of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) expect(at.some(({ dx, dy }) => Math.sign(dx) === quadrant[0] && Math.sign(dy) === quadrant[1])).toBe(true);
});

test('a percentage is whole and shows 100% only when all of it is there', () => {
  expect(percent(0)).toBe(0);
  expect(percent(0.426)).toBe(42);
  expect(percent(0.999)).toBe(99);
  expect(percent(1)).toBe(100);
  expect(percent(0.29)).toBe(29);
  expect(percent(2)).toBe(100);
  expect(percent(Number.NaN)).toBe(0);
});

test('a die tumbles through other faces of the die and lands on the value rolled', () => {
  for (const [value, sides] of [[1, 20], [20, 20], [4, 6], [2, 2], [57, 100]] as const) {
    const faces = tumbleFaces(value, sides, 6);
    expect(faces.at(-1)).toBe(value);
    expect(faces.slice(0, -1).every(f => f !== value && f >= 1 && f <= sides)).toBe(true);
  }
});

// ── reduced motion, with the smallest page the moves touch ──
const g = globalThis as Record<string, unknown>;
const saved = {
  document: g['document'],
  window: g['window'],
  matchMedia: g['matchMedia'],
  Element: g['Element'],
  Node: g['Node'],
  requestAnimationFrame: g['requestAnimationFrame'],
  cancelAnimationFrame: g['cancelAnimationFrame'],
};
afterEach(() => {
  g['document'] = saved.document;
  g['window'] = saved.window;
  g['matchMedia'] = saved.matchMedia;
  g['Element'] = saved.Element;
  g['Node'] = saved.Node;
  g['requestAnimationFrame'] = saved.requestAnimationFrame;
  g['cancelAnimationFrame'] = saved.cancelAnimationFrame;
});
function reducedPage(choice: 'reduce' | 'os') {
  const made: string[] = [];
  g['document'] = { documentElement: { dataset: { motion: choice === 'reduce' ? 'reduce' : 'os' } }, createElement: (t: string) => { made.push(t); return {}; } };
  g['matchMedia'] = (q: string) => ({ matches: choice === 'os' && q.includes('reduce') });
  return made;
}
const animated: string[] = [];
const fakeEl = () => {
  const style = new Map<string, string>();
  const classes = new Set<string>();
  return {
    textContent: '', isConnected: true, hidden: false,
    classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c), contains: (c: string) => classes.has(c) },
    classes,
    style: { transform: '', opacity: '', setProperty: (k: string, v: string) => style.set(k, v) },
    styleOf: style,
    closest: () => null,
    animate: () => { animated.push('animate'); throw new Error('a move animated under reduced motion'); },
    querySelector: () => null,
  };
};

for (const choice of ['reduce', 'os'] as const) {
  test(`under reduced motion (${choice === 'reduce' ? 'the device\'s choice' : 'the OS setting'}) a count, a bar and an entrance end at once in their final state, and a burst draws nothing`, async () => {
    const made = reducedPage(choice);
    const n = fakeEl();
    await countTo(n as unknown as HTMLElement, 10, 250, v => `${v} HP`);
    expect(n.textContent).toBe('250 HP');
    const fill = fakeEl(), bar = { querySelector: (s: string) => (s.includes('> i') ? fill : null) };
    await fillTo(bar as unknown as Element, 0.75);
    await fillTo(bar as unknown as Element, 0.25);
    expect(fill.styleOf.get('--f')).toBe('0.25');
    await enter(fakeEl() as unknown as Element);
    const sh = fakeEl();
    sh.classes.add('m-leaving');
    sh.style.transform = 'translateY(40px)';
    await sheetEnter(sh as unknown as HTMLElement);
    expect(sh.classes.has('m-leaving')).toBe(false);
    expect(sh.style.transform).toBe('');
    await sheetSnapBack(sh as unknown as HTMLElement, 60);
    expect(sh.style.transform).toBe('');
    await sheetLeave(sh as unknown as HTMLElement);
    expect(sh.hidden).toBe(true);
    expect(sh.classes.has('m-leaving')).toBe(false);
    let swapped = 0;
    await crossfade(fakeEl() as unknown as Element, () => { swapped++; return fakeEl() as unknown as Element; });
    expect(swapped).toBe(1);
    await burst('crit', { x: 10, y: 10 });
    expect(lunge(fakeEl() as unknown as Element, { dx: 1, dy: 0 })).toBe(0);
    await impact(fakeEl() as unknown as Element, { dx: 1, dy: 0 });
    await vignette();
    expect(made).toEqual([]);
    expect(animated).toEqual([]);
  });
}

test('under full motion, disc lunge carries 140 ms lunge + 45 ms hitstop, impact flashes white then red with recoil, and vignette pools one node', async () => {
  const calls: Array<{ id: string; frames: Keyframe[]; opts: KeyframeAnimationOptions }> = [];
  const makeNode = (tag: string, children: Record<string, unknown> = {}) => {
    const el: Record<string, unknown> = {
      tagName: tag.toUpperCase(),
      className: '',
      isConnected: true,
      hidden: false,
      closest: () => null,
      setAttribute: () => {},
      appendChild: (c: Record<string, unknown>) => { c['isConnected'] = true; return c; },
      querySelector: (s: string) => children[s] ?? null,
      animate: (frames: Keyframe[], opts: KeyframeAnimationOptions) => {
        const rec = { id: '', frames, opts };
        const anim = {
          get id() { return rec.id; },
          set id(v: string) { rec.id = v; },
          playState: 'finished',
          cancel: () => {},
          finished: Promise.resolve(),
        };
        calls.push(rec);
        return anim;
      },
    };
    return el;
  };
  let created = 0;
  const body = makeNode('body');
  g['document'] = {
    documentElement: { dataset: { motion: 'full' } },
    body,
    createElement: (t: string) => { created++; return makeNode(t); },
  };
  g['matchMedia'] = () => ({ matches: false });
  g['getComputedStyle'] = () => ({ getPropertyValue: (k: string) => (k === '--t-fast' ? '120ms' : k === '--t-base' ? '200ms' : k === '--t-slow' ? '320ms' : 'ease') });

  const white = makeNode('i');
  const imp = makeNode('span', { i: white });
  const disc = makeNode('span', { '.mp-imp': imp });

  const contact = lunge(disc as unknown as Element, { dx: 1, dy: 0 });
  expect(contact).toBe(DISC_CONTACT_MS);
  const lungeCall = calls.find(c => c.id === 'm-lunge');
  expect(lungeCall).toBeDefined();
  expect(lungeCall!.opts.duration).toBe(DISC_LUNGE_MS + DISC_HITSTOP_MS);
  // Contact peak holds frozen across the 45 ms hitstop window
  expect(lungeCall!.frames[1]!.transform).toBe(lungeCall!.frames[2]!.transform);
  expect(Math.round(((lungeCall!.frames[2]!.offset as number) - (lungeCall!.frames[1]!.offset as number)) * (lungeCall!.opts.duration as number))).toBe(DISC_HITSTOP_MS);

  await impact(disc as unknown as Element, { dx: 1, dy: 0 });
  expect(calls.some(c => c.id === 'm-impact-recoil')).toBe(true);
  expect(calls.some(c => c.id === 'm-impact-red')).toBe(true);
  expect(calls.some(c => c.id === 'm-impact-white')).toBe(true);

  await vignette();
  const afterFirstVig = created;
  await vignette();
  expect(created, 'vignette reuses its single pooled node').toBe(afterFirstVig);
  expect(calls.filter(c => c.id === 'm-vignette')).toHaveLength(2);
});

test('isAnimating tracks running motion animations without calling element.getAnimations()', () => {
  let resolveFinish!: () => void;
  const anim = {
    playState: 'running',
    cancel: () => { anim.playState = 'idle'; },
    finished: new Promise<void>(r => { resolveFinish = r; }),
  };
  const el = {
    isConnected: true,
    closest: () => null,
    classList: { remove: () => {} },
    animate: () => anim,
    getAnimations: () => { throw new Error('isAnimating must not call getAnimations()'); },
  } as unknown as Element;
  g['document'] = { documentElement: { dataset: { motion: 'full' } } };
  g['matchMedia'] = () => ({ matches: false });
  g['getComputedStyle'] = () => ({ getPropertyValue: () => '200ms' });

  expect(isAnimating(el)).toBe(false);
  void frames(el, [0, 1], [100, 100], { cellW: 64, loop: true });
  expect(isAnimating(el)).toBe(true);
  stop(el);
  expect(isAnimating(el)).toBe(false);
  resolveFinish();
});

test('installTouchPress exempts .danger from coyote tap (D2), lets native clicks pass past 10 px slop (D3), and drops late duplicate clicks after coyote (U2-1)', () => {
  type Listener = (ev: Record<string, unknown>) => void;
  const makeBus = () => {
    const map = new Map<string, Set<Listener>>();
    return {
      addEventListener: (type: string, fn: Listener) => {
        if (!map.has(type)) map.set(type, new Set());
        map.get(type)!.add(fn);
      },
      removeEventListener: (type: string, fn: Listener) => { map.get(type)?.delete(fn); },
      emit: (type: string, ev: Record<string, unknown>) => {
        for (const fn of [...(map.get(type) ?? [])]) {
          if (ev['__stopped']) break;
          fn(ev);
        }
      },
    };
  };
  const docBus = makeBus();
  const winBus = makeBus();
  const rafQueue = new Map<number, FrameRequestCallback>();
  let nextRaf = 1;
  const flushRaf = () => {
    const batch = [...rafQueue.entries()];
    rafQueue.clear();
    for (const [, fn] of batch) fn(0);
  };

  class FakeNode {}
  class FakeElement extends FakeNode {
    classes: Set<string>;
    isConnected = true;
    clicks = 0;
    rectReads = 0;
    box = { left: 20, top: 100, right: 120, bottom: 144, width: 100, height: 44 };
    classList: { add: (c: string) => void; remove: (c: string) => void; contains: (c: string) => boolean };
    constructor(cls: string[] = []) {
      super();
      this.classes = new Set(cls);
      this.classList = {
        add: (c: string) => { this.classes.add(c); },
        remove: (c: string) => { this.classes.delete(c); },
        contains: (c: string) => this.classes.has(c),
      };
    }
    closest(sel: string) { return sel.includes('button') ? this : null; }
    matches() { return false; }
    getAttribute() { return null; }
    contains(n: unknown) { return n === this; }
    getBoundingClientRect() { this.rectReads++; return this.box; }
    click() {
      this.clicks++;
      docBus.emit('click', { target: this, preventDefault: () => {}, stopImmediatePropagation: () => {} });
    }
  }

  g['Node'] = FakeNode;
  g['Element'] = FakeElement;
  g['document'] = {
    documentElement: { dataset: { motion: 'full' } },
    addEventListener: docBus.addEventListener,
    removeEventListener: docBus.removeEventListener,
  };
  g['window'] = {
    addEventListener: winBus.addEventListener,
    removeEventListener: winBus.removeEventListener,
  };
  g['requestAnimationFrame'] = (cb: FrameRequestCallback) => { const id = nextRaf++; rafQueue.set(id, cb); return id; };
  g['cancelAnimationFrame'] = (id: number) => { rafQueue.delete(id); };

  installTouchPress();

  const dispatchNativeClick = (btn: FakeElement) => {
    let prevented = false;
    const ev: Record<string, unknown> = {
      target: btn,
      preventDefault: () => { prevented = true; },
      stopImmediatePropagation: () => { ev['__stopped'] = true; },
    };
    docBus.emit('click', ev);
    if (!prevented && !ev['__stopped']) btn.clicks++;
    return { prevented, stopped: !!ev['__stopped'] };
  };

  // 0. Ordinary touch tap whose native click lands never reads layout (getBoundingClientRect) in the frame callback.
  const plainBtn = new FakeElement();
  docBus.emit('pointerdown', { pointerType: 'touch', pointerId: 0, target: plainBtn, clientX: 60, clientY: 120 });
  flushRaf();
  winBus.emit('pointerup', { pointerType: 'touch', pointerId: 0, clientX: 60, clientY: 120 });
  dispatchNativeClick(plainBtn);
  flushRaf();
  expect(plainBtn.clicks, 'ordinary tap clicks once').toBe(1);
  expect(plainBtn.rectReads, 'ordinary tap never calls getBoundingClientRect in the frame callback').toBe(0);

  // 1. D2: .danger button never fires coyote click when finger lifts 3 px past edge within slop.
  const dangerBtn = new FakeElement(['danger']);
  docBus.emit('pointerdown', { pointerType: 'touch', pointerId: 1, target: dangerBtn, clientX: 60, clientY: 142 });
  flushRaf();
  expect(dangerBtn.classes.has('m-down')).toBe(true);
  winBus.emit('pointermove', { pointerType: 'touch', pointerId: 1, clientX: 60, clientY: 147 });
  winBus.emit('pointerup', { pointerType: 'touch', pointerId: 1, clientX: 60, clientY: 147 });
  flushRaf();
  expect(dangerBtn.clicks, '.danger button never fires coyote tap').toBe(0);
  expect(dangerBtn.classes.has('m-down')).toBe(false);

  // 2. Non-danger button fires coyote click once, and drops a delayed duplicate native click within 400 ms (U2-1).
  const okBtn = new FakeElement();
  docBus.emit('pointerdown', { pointerType: 'touch', pointerId: 2, target: okBtn, clientX: 60, clientY: 142 });
  flushRaf();
  winBus.emit('pointermove', { pointerType: 'touch', pointerId: 2, clientX: 60, clientY: 147 });
  winBus.emit('pointerup', { pointerType: 'touch', pointerId: 2, clientX: 60, clientY: 147 });
  flushRaf();
  expect(okBtn.clicks, 'coyote click fires once').toBe(1);
  const lateDup = dispatchNativeClick(okBtn);
  expect(lateDup.prevented && lateDup.stopped, 'late native click after coyote is dropped').toBe(true);
  expect(okBtn.clicks, 'button still fired only once').toBe(1);

  // 2b. A real second tap on the same button after a coyote click clears coyoteDedup on pointerdown and is never eaten.
  const secondTapBtn = new FakeElement();
  docBus.emit('pointerdown', { pointerType: 'touch', pointerId: 4, target: secondTapBtn, clientX: 60, clientY: 142 });
  flushRaf();
  winBus.emit('pointermove', { pointerType: 'touch', pointerId: 4, clientX: 60, clientY: 147 });
  winBus.emit('pointerup', { pointerType: 'touch', pointerId: 4, clientX: 60, clientY: 147 });
  flushRaf();
  expect(secondTapBtn.clicks, 'first coyote tap fires once').toBe(1);
  docBus.emit('pointerdown', { pointerType: 'touch', pointerId: 5, target: secondTapBtn, clientX: 60, clientY: 120 });
  const secondTap = dispatchNativeClick(secondTapBtn);
  expect(secondTap.prevented, 'second tap click is not prevented').toBe(false);
  expect(secondTap.stopped, 'second tap click is not stopped').toBe(false);
  expect(secondTapBtn.clicks, 'real second tap registers as a second click').toBe(2);
  winBus.emit('pointercancel', { pointerType: 'touch', pointerId: 5 });

  // 2c. A mouse or pen press after a coyote click clears coyoteDedup too (before the touch-only check), so its click is never eaten.
  for (const [pointerType, pointerId] of [['mouse', 6], ['pen', 8]] as const) {
    const btn = new FakeElement();
    docBus.emit('pointerdown', { pointerType: 'touch', pointerId, target: btn, clientX: 60, clientY: 142 });
    flushRaf();
    winBus.emit('pointermove', { pointerType: 'touch', pointerId, clientX: 60, clientY: 147 });
    winBus.emit('pointerup', { pointerType: 'touch', pointerId, clientX: 60, clientY: 147 });
    flushRaf();
    expect(btn.clicks, `coyote tap before the ${pointerType} press fires once`).toBe(1);
    docBus.emit('pointerdown', { pointerType, pointerId: pointerId + 1, target: btn, clientX: 60, clientY: 120 });
    const pressed = dispatchNativeClick(btn);
    expect(pressed.prevented || pressed.stopped, `a ${pointerType} click after a coyote click is not eaten`).toBe(false);
    expect(btn.clicks, `the ${pointerType} click registers as a second click`).toBe(2);
  }

  // 3. D3: travel past 10 px cancels .m-down and skips coyote tap, while letting a browser-judged native click pass through immediately after pointerup (before the next frame).
  const wobbleBtn = new FakeElement();
  docBus.emit('pointerdown', { pointerType: 'touch', pointerId: 3, target: wobbleBtn, clientX: 60, clientY: 120 });
  flushRaf();
  expect(wobbleBtn.classes.has('m-down')).toBe(true);
  winBus.emit('pointermove', { pointerType: 'touch', pointerId: 3, clientX: 60, clientY: 138 });
  expect(wobbleBtn.classes.has('m-down'), '.m-down clears past 10 px slop').toBe(false);
  winBus.emit('pointerup', { pointerType: 'touch', pointerId: 3, clientX: 60, clientY: 147 });
  const nativePass = dispatchNativeClick(wobbleBtn);
  expect(nativePass.prevented, 'native click straight after pointerup is not prevented').toBe(false);
  expect(nativePass.stopped, 'native click straight after pointerup is not stopped').toBe(false);
  expect(wobbleBtn.clicks, 'browser-judged native click reaches button before the frame').toBe(1);
  flushRaf();
  expect(wobbleBtn.clicks, 'coyote tap stays off past 10 px slop after the frame').toBe(1);
});
