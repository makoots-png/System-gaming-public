// tooltip.ts: desktop hover-intent and keyboard focus tooltips for status chips and battle-map tokens.
// Silent on touch/coarse pointers; suppressed while an inline detail is expanded, during map drag/pan, or behind modals.
import { detailOf, type Thing } from '../core/detail.ts';
import type { Rules } from '../core/rules.ts';
import type { Band } from '../core/combat/fight-doc.ts';
import type { MapToken } from '../core/combat/map-view.ts';
import {
  TOOLTIP_INTENT_IDLE,
  tooltipIntentStep,
  type TooltipIntent,
  type TooltipIntentEvent,
} from '../core/tooltip-intent.ts';
import { stop as motionStop, tipEnter, tipLeave } from './motion.ts';
import type { App } from './app.ts';

type TipState = {
  el: HTMLElement;
  anchor: HTMLElement | null;
  pending: HTMLElement | null;
  timer: ReturnType<typeof setTimeout> | null;
  intent: TooltipIntent;
  app: App;
};

const BAND_LABEL: Record<Band, string> = {
  healthy: 'Healthy',
  wounded: 'Wounded',
  bloodied: 'Bloodied',
  critical: 'Critical',
  down: 'Down',
};

let tip: TipState | null = null;

/** Builds tooltip title and concise lines (description, live stacks/rounds, and up to 3 effect lines) for a status chip. */
export function statusTipData(
  thing: Extract<Thing, { kind: 'status' }>,
  R: Rules,
): { title: string; lines: string[] } {
  const d = detailOf(thing, R);
  const lines: string[] = [];
  if (d.about) lines.push(d.about);
  for (const line of d.lines) {
    if (lines.length >= 4) break;
    lines.push(line);
  }
  return { title: d.title, lines };
}

/** HTML data attributes (`data-tip-t` and `data-tip-l`) for a status chip element. */
export function statusTipAttrs(
  thing: Extract<Thing, { kind: 'status' }>,
  R: Rules,
  esc: (s: unknown) => string,
): string {
  const { title, lines } = statusTipData(thing, R);
  if (!title) return '';
  const encodedLines = lines.map(l => esc(l)).join('&#10;');
  return ` data-tip-t="${esc(title)}"${encodedLines ? ` data-tip-l="${encodedLines}"` : ''}`;
}

/** Builds tooltip title and lines strictly from a viewer-safe MapToken (never leaks foe HP). */
export function tokenTipData(t: MapToken): { title: string; lines: string[] } {
  const lines: string[] = [];
  const state: string[] = [];
  if (t.current) state.push('Active turn');
  if (t.word) state.push(t.word);
  else if (t.down) state.push('Down');
  if (t.hidden) state.push('Unseen');
  if (t.summon) {
    const who = t.summon.owner ? `${t.summon.owner}'s summon` : 'Summon';
    const left = t.summon.left !== null ? ` (${t.summon.left} round${t.summon.left === 1 ? '' : 's'} left)` : '';
    state.push(`${who}${left}`);
  }
  if (state.length) lines.push(state.join(' · '));

  if (t.bars) {
    const vitals = [`HP ${t.bars.hp[0]}/${t.bars.hp[1]}`];
    if (t.bars.mana) vitals.push(`Mana ${t.bars.mana[0]}/${t.bars.mana[1]}`);
    if (t.bars.fatigue) vitals.push(`Fatigue ${t.bars.fatigue[0]}/${t.bars.fatigue[1]}`);
    lines.push(vitals.join(' · '));
  } else if (t.ring.band) {
    const band = BAND_LABEL[t.ring.band] ?? t.ring.band;
    if (band && band !== t.word) lines.push(band);
  }

  const x = t.extras;
  const flags: string[] = [];
  if (x.shield !== null) flags.push(x.shieldHp !== null ? `Shield ${x.shieldHp}` : 'Shielded');
  if (x.stagger) {
    if (x.stagger.staggered) flags.push('Staggered');
    else if (x.stagger.share > 0) flags.push(`Stagger ${Math.round(x.stagger.share * 100)}%`);
  }
  if (x.channel) flags.push(x.channel.state === 'broken' ? 'Channel broken' : `Channeling ${x.channel.charge}/${x.channel.max}`);
  if (x.taunted) flags.push('Taunted');
  if (x.reacted) flags.push('Reacted');
  if (flags.length) lines.push(flags.join(' · '));

  if (t.statuses) lines.push('Has statuses (click to view)');
  return { title: t.name, lines };
}

function canHover(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches;
}

function suppressed(anchor: HTMLElement, app: App): boolean {
  if (!anchor.isConnected || !anchor.dataset.tipT) return true;
  if (anchor.getAttribute('aria-expanded') === 'true') return true;
  if (anchor.closest('.mp-frame.panning,.mp-frame.busy') || anchor.classList.contains('lifted') || document.querySelector('.mp-tok.lifted')) return true;
  if (app.ui.windowOpen()) {
    if (document.querySelector('.overlay.show')) return true;
    if (!anchor.closest('.ui-sheet:not([hidden])')) return true;
  }
  return false;
}

function clearTimer(): void {
  if (tip && tip.timer !== null) {
    clearTimeout(tip.timer);
    tip.timer = null;
  }
}

function clearAnchorDesc(): void {
  if (tip?.anchor && tip.anchor.getAttribute('aria-describedby') === 'ui-tip') {
    tip.anchor.removeAttribute('aria-describedby');
  }
}

function hardHide(): void {
  clearTimer();
  if (!tip) return;
  motionStop(tip.el);
  clearAnchorDesc();
  tip.anchor = null;
  tip.pending = null;
  tip.el.hidden = true;
}

function fadeHide(): void {
  if (!tip) return;
  clearAnchorDesc();
  tip.anchor = null;
  tip.pending = null;
  void tipLeave(tip.el);
}

function armTimer(ms: number): void {
  clearTimer();
  if (!tip) return;
  tip.timer = setTimeout(() => {
    if (!tip) return;
    tip.timer = null;
    drive({ kind: 'timer', t: performance.now() }, tip.pending);
  }, ms);
}

/** Immediately hides any open or pending tooltip, clears aria-describedby, and resets warm-group state. */
export function hideTooltip(): void {
  if (!tip || (tip.intent.kind === 'idle' && tip.el.hidden && tip.timer === null)) return;
  drive({ kind: 'reset' });
}

function place(el: HTMLElement, anchor: HTMLElement): void {
  const r = anchor.getBoundingClientRect();
  const margin = 8, gap = 8;
  el.style.left = '0px';
  el.style.top = '0px';
  el.hidden = false;
  const tw = el.offsetWidth, th = el.offsetHeight;
  const left = Math.max(margin, Math.min(window.innerWidth - tw - margin, r.left + r.width / 2 - tw / 2));
  const above = r.top - th - gap;
  const top = above < margin ? Math.min(window.innerHeight - th - margin, r.bottom + gap) : above;
  el.style.left = `${Math.round(left)}px`;
  el.style.top = `${Math.round(top)}px`;
}

function show(anchor: HTMLElement, describe: boolean, animate: boolean): void {
  if (!tip || suppressed(anchor, tip.app)) {
    hideTooltip();
    return;
  }
  motionStop(tip.el);
  if (tip.anchor && tip.anchor !== anchor && tip.anchor.getAttribute('aria-describedby') === 'ui-tip') {
    tip.anchor.removeAttribute('aria-describedby');
  }
  const titleText = anchor.dataset.tipT ?? '';
  const lineList = (anchor.dataset.tipL ?? '').split('\n').filter(Boolean);
  const titleEl = document.createElement('div');
  titleEl.className = 'ui-tip-t';
  titleEl.textContent = titleText;
  const nodes: HTMLElement[] = [titleEl];
  if (lineList.length) {
    const ul = document.createElement('ul');
    ul.className = 'ui-tip-l';
    for (const line of lineList) {
      const li = document.createElement('li');
      li.textContent = line;
      ul.appendChild(li);
    }
    nodes.push(ul);
  }
  tip.el.replaceChildren(...nodes);
  tip.anchor = anchor;
  tip.pending = null;
  if (describe) anchor.setAttribute('aria-describedby', 'ui-tip');
  place(tip.el, anchor);
  if (animate) void tipEnter(tip.el);
}

function drive(event: TooltipIntentEvent, target: HTMLElement | null = null): void {
  if (!tip) return;
  const res = tooltipIntentStep(tip.intent, event);
  tip.intent = res.state;
  for (const fx of res.fx) {
    if (fx.kind === 'cancelTimer') {
      clearTimer();
    } else if (fx.kind === 'arm') {
      if (tip.intent.kind === 'pending') tip.pending = target;
      armTimer(fx.ms);
    } else if (fx.kind === 'show') {
      const who = target ?? tip.pending ?? tip.anchor;
      if (who) show(who, fx.describe, fx.animate);
    } else if (fx.kind === 'fadeHide') {
      fadeHide();
    } else if (fx.kind === 'hardHide') {
      hardHide();
    }
  }
}

/** Registers the single fixed tooltip element and its pointer, keyboard, scroll and route handlers. */
export function register(app: App): void {
  const el = document.createElement('div');
  el.className = 'ui-tip';
  el.id = 'ui-tip';
  el.setAttribute('role', 'tooltip');
  el.hidden = true;
  document.body.appendChild(el);
  tip = { el, anchor: null, pending: null, timer: null, intent: TOOLTIP_INTENT_IDLE, app };

  document.addEventListener('pointerover', ev => {
    if (!tip || ev.pointerType === 'touch' || !canHover()) return;
    const raw = ev.target instanceof Element ? ev.target : null;
    if (!raw || raw.closest('.gm-x')) return;
    const target = raw.closest<HTMLElement>('[data-tip-t]');
    if (!target) return;
    if (suppressed(target, tip.app)) return;
    const active = tip.intent.kind === 'pending' ? tip.pending : tip.anchor;
    drive({ kind: 'over', sameTarget: active === target, x: ev.clientX, y: ev.clientY, t: performance.now() }, target);
  });

  document.addEventListener('pointermove', ev => {
    if (!tip || tip.intent.kind !== 'pending' || ev.pointerType === 'touch') return;
    drive({ kind: 'move', x: ev.clientX, y: ev.clientY, t: performance.now() }, tip.pending);
  }, { passive: true });

  document.addEventListener('pointerout', ev => {
    if (!tip || ev.pointerType === 'touch') return;
    const from = ev.target instanceof Element ? ev.target.closest<HTMLElement>('[data-tip-t]') : null;
    if (!from) return;
    const to = ev.relatedTarget instanceof Element ? ev.relatedTarget.closest<HTMLElement>('[data-tip-t]') : null;
    if (to === from) return;
    if (tip.anchor === from || tip.pending === from) {
      if (tip.pending === from) tip.pending = null;
      drive({ kind: 'out', t: performance.now() });
    }
  });

  document.addEventListener('pointerdown', () => hideTooltip());

  document.addEventListener('focusin', ev => {
    if (!tip) return;
    const target = ev.target instanceof Element ? ev.target.closest<HTMLElement>('[data-tip-t]') : null;
    if (target && target.matches(':focus-visible')) {
      drive({ kind: 'focus' }, target);
    }
  });

  document.addEventListener('focusout', ev => {
    if (!tip || !tip.anchor) return;
    if (ev.target instanceof Element && tip.anchor.contains(ev.target)) hideTooltip();
  });

  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape') hideTooltip();
  });

  window.addEventListener('scroll', () => hideTooltip(), true);
  app.on('view', () => hideTooltip());
  app.ui.onModal(open => {
    if (open && tip && tip.anchor && !tip.anchor.closest('.ui-sheet:not([hidden])')) hideTooltip();
  });
}
