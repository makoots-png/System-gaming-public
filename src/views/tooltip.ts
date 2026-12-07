// tooltip.ts: desktop hover and keyboard focus tooltips for status chips and battle-map tokens.
// Silent on touch pointers; suppressed while an inline detail is expanded, during map drag/pan, or behind modals.
import { detailOf, type Thing } from '../core/detail.ts';
import type { Rules } from '../core/rules.ts';
import type { MapToken } from '../core/combat/map-view.ts';
import type { App } from './app.ts';

type TipState = {
  el: HTMLElement;
  anchor: HTMLElement | null;
  timer: ReturnType<typeof setTimeout> | null;
  app: App;
};

const HOVER_DELAY_MS = 180;
const BAND_LABEL: Record<string, string> = {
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
  if (x.shield !== null) flags.push(t.bars ? `Shield ${Math.round(x.shield * t.bars.hp[1])}` : 'Shielded');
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

/** Immediately hides any open or pending tooltip and clears aria-describedby. */
export function hideTooltip(): void {
  clearTimer();
  if (!tip) return;
  if (tip.anchor && tip.anchor.getAttribute('aria-describedby') === 'ui-tip') {
    tip.anchor.removeAttribute('aria-describedby');
  }
  tip.anchor = null;
  tip.el.hidden = true;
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

function show(anchor: HTMLElement, describe: boolean): void {
  if (!tip || suppressed(anchor, tip.app)) {
    hideTooltip();
    return;
  }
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
  if (describe) anchor.setAttribute('aria-describedby', 'ui-tip');
  place(tip.el, anchor);
}

/** Registers the single fixed tooltip element and its pointer, keyboard, scroll and route handlers. */
export function register(app: App): void {
  const el = document.createElement('div');
  el.className = 'ui-tip';
  el.id = 'ui-tip';
  el.setAttribute('role', 'tooltip');
  el.hidden = true;
  document.body.appendChild(el);
  tip = { el, anchor: null, timer: null, app };

  document.addEventListener('pointerover', ev => {
    if (!tip || ev.pointerType === 'touch' || !canHover()) return;
    const raw = ev.target instanceof Element ? ev.target : null;
    if (!raw || raw.closest('.gm-x')) return;
    const target = raw.closest<HTMLElement>('[data-tip-t]');
    if (!target) return;
    if (tip.anchor === target && !tip.el.hidden) return;
    if (suppressed(target, tip.app)) return;
    clearTimer();
    if (!tip.el.hidden) {
      show(target, false);
      return;
    }
    tip.timer = setTimeout(() => {
      if (!tip) return;
      tip.timer = null;
      show(target, false);
    }, HOVER_DELAY_MS);
  });

  document.addEventListener('pointerout', ev => {
    if (!tip) return;
    const from = ev.target instanceof Element ? ev.target.closest<HTMLElement>('[data-tip-t]') : null;
    if (!from) return;
    const to = ev.relatedTarget instanceof Element ? ev.relatedTarget.closest<HTMLElement>('[data-tip-t]') : null;
    if (to === from) return;
    if (tip.anchor === from || tip.timer !== null) hideTooltip();
  });

  document.addEventListener('pointerdown', () => hideTooltip());

  document.addEventListener('focusin', ev => {
    if (!tip) return;
    const target = ev.target instanceof Element ? ev.target.closest<HTMLElement>('[data-tip-t]') : null;
    if (target && target.matches(':focus-visible')) {
      clearTimer();
      show(target, true);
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
