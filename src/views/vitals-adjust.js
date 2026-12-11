// vitals-adjust.js: shared HP, Mana and Fatigue adjuster markup and event wiring for Sheet (hunter.js),
// GM Hunter Inspector (gm.js), and Player Fight HUD (table.js). Pure UI helper: no state of its own,
// and every write still goes through its caller's existing core steps.
import { oneOf } from '../core/one-of.ts';
import { esc } from './ui.js';

/** @typedef {'hp' | 'mana' | 'ft'} VitalKind */
/** @typedef {number | 'full' | 'none'} VitalStep */
/** @typedef {{ n: number; alt: boolean; heal: boolean }} ParsedVitalAmount */
/** @typedef {{ n: number; alt: boolean; heal: boolean; delta: number; msg: string }} KeyVitalAmount */

export const VITAL_KINDS = /** @type {const} */ (['hp', 'mana', 'ft']);

/**
 * Shared configuration for each vital bar's step buttons, typed amount input, and copy.
 * @type {Readonly<Record<VitalKind, {
 *   readonly label: string;
 *   readonly steps: readonly VitalStep[];
 *   readonly amtLabel: string;
 *   readonly placeholder: string;
 *   readonly title: string;
 *   readonly mainLabel: string;
 *   readonly mainDir: -1 | 1;
 *   readonly mainClass: string;
 *   readonly altLabel: string;
 *   readonly altDir: -1 | 1;
 *   readonly altSign: '+' | '-';
 *   readonly badMsg: string;
 * }>>}
 */
export const VITALS_SPEC = {
  hp: {
    label: 'HP',
    steps: [-5, -1, 1, 5, 'full'],
    amtLabel: 'HP amount',
    placeholder: '7 or +5',
    title: 'Press Enter to deal damage. Type +5 or press Shift+Enter to heal.',
    mainLabel: 'Damage',
    mainDir: -1,
    mainClass: 'danger',
    altLabel: 'Heal',
    altDir: 1,
    altSign: '+',
    badMsg: 'Type a whole number. Enter deals damage, and +5 or Shift+Enter heals.',
  },
  mana: {
    label: 'Mana',
    steps: [-5, -1, 1, 5, 'full'],
    amtLabel: 'Mana amount',
    placeholder: '5 or +5',
    title: 'Press Enter to spend mana. Type +5 or press Shift+Enter to restore.',
    mainLabel: 'Spend',
    mainDir: -1,
    mainClass: '',
    altLabel: 'Restore',
    altDir: 1,
    altSign: '+',
    badMsg: 'Type a whole number. Enter spends mana, and +5 or Shift+Enter restores it.',
  },
  ft: {
    label: 'Fatigue',
    steps: [-10, -5, 5, 10, 'none', 'full'],
    amtLabel: 'Fatigue amount',
    placeholder: '10 or -5',
    title: 'Press Enter to add fatigue. Type -5 or press Shift+Enter to clear.',
    mainLabel: 'Add',
    mainDir: 1,
    mainClass: '',
    altLabel: 'Clear',
    altDir: -1,
    altSign: '-',
    badMsg: 'Type a whole number. Enter adds fatigue, and -5 or Shift+Enter clears it.',
  },
};

export const VITALS_ADJUST_CSS = `
.hp-adjust[hidden],.hp-amt[hidden],.hp-adj-tog[hidden],.hp-held-note[hidden]{display:none}
.hp-adjust .bar-ctrl{margin-top:6px}
.hp-adjust .bar-ctrl button{flex:1 0 auto;min-width:44px;min-height:var(--ctl-h);padding:0 6px}
.hp-head-r{display:inline-flex;align-items:center;gap:8px}
.hp-adj-tog{min-height:var(--ctl-h);padding:0 8px;font-size:calc(12px*var(--ts))}
.hp-amt{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end;margin:6px 0 10px}
.hp-amt .field{flex:1 1 120px;min-width:0}
.hp-amt input{width:100%;min-height:var(--ctl-h);box-sizing:border-box}
.hp-amt button{min-height:var(--ctl-h);min-width:72px}
.hp-amt-msg{flex:1 1 100%;margin:0;font-size:13px;color:var(--cyan-dim);min-height:0}
.hp-amt-msg:empty{display:none}
.bar-row.gm-held .bar-ctrl button,.hp-amt.gm-held input,.hp-amt.gm-held button{opacity:.48;border-style:dashed}
.hp-held-note{margin:4px 0 8px;font-size:13px;color:var(--cyan-dim)}
@media (pointer:coarse),(max-width:720px){
  .hp-adj-tog,.hp-adjust .bar-ctrl button,.hp-amt input,.hp-amt button{min-height:44px}
}
`;

/**
 * Parses a typed vital amount: NFKC-normalized whole number 1..999999 (clamped to 99999).
 * For HP/Mana a leading `+` picks the recovery action (`alt: true`); for Fatigue a leading `-` clears (`alt: true`).
 * @param {VitalKind} kind
 * @param {string} text
 * @returns {ParsedVitalAmount | null}
 */
export function parseVitalAmount(kind, text) {
  const m = /^\s*([+-])?\s*(\d{1,6})\s*$/.exec(String(text ?? '').normalize('NFKC'));
  if (!m) return null;
  const n = Number(m[2]);
  if (!n) return null;
  const alt = m[1] === VITALS_SPEC[kind].altSign;
  return { n: Math.min(n, 99999), alt, heal: kind !== 'ft' ? alt : false };
}

/**
 * Validation message for a typed vital amount, or `''` when valid.
 * @param {VitalKind} kind
 * @param {string} text
 * @returns {string}
 */
export function vitalAmountMsg(kind, text) {
  if (parseVitalAmount(kind, text)) return '';
  return /^\s*[+-]?\s*0+\s*$/.test(String(text ?? '').normalize('NFKC'))
    ? 'Amount must be at least 1'
    : VITALS_SPEC[kind].badMsg;
}

/**
 * Signed delta for a parsed amount given whether the secondary button (or Shift+Enter) was used.
 * @param {VitalKind} kind
 * @param {ParsedVitalAmount} parsed
 * @param {boolean} clickedAlt
 * @returns {number}
 */
export function vitalAmountDelta(kind, parsed, clickedAlt) {
  const spec = VITALS_SPEC[kind];
  const useAlt = !!clickedAlt || parsed.alt;
  return (useAlt ? spec.altDir : spec.mainDir) * parsed.n;
}

/**
 * One key contract for every vital amount input: Enter applies the primary direction, Shift+Enter or the alternate
 * sign applies the secondary direction; ignores IME composition. Returns null when not a trigger key.
 * @param {VitalKind} kind
 * @param {KeyboardEvent} e
 * @param {string} text
 * @returns {KeyVitalAmount | null}
 */
export function vitalAmountFromKey(kind, e, text) {
  if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return null;
  const a = parseVitalAmount(kind, text);
  if (!a) return { n: 0, alt: false, heal: false, delta: 0, msg: vitalAmountMsg(kind, text) };
  const alt = a.alt || !!e.shiftKey;
  return { n: a.n, alt, heal: kind !== 'ft' ? alt : false, delta: vitalAmountDelta(kind, a, !!e.shiftKey), msg: '' };
}

/**
 * Signed delta for a step button value (`-5`, `1`, `'full'`, `'none'`, etc.) against the vital's maximum.
 * @param {VitalKind} kind
 * @param {string} rawVal
 * @param {number} max
 * @returns {number}
 */
export function vitalStepDelta(kind, rawVal, max) {
  const cap = Math.max(0, Math.trunc(Number(max)) || 0);
  if (rawVal === 'full') return cap;
  if (rawVal === 'none') return -cap;
  return Math.trunc(Number(rawVal)) || 0;
}

/**
 * Exact confirmation line after a typed vital amount lands.
 * @param {VitalKind} kind
 * @param {number} before
 * @param {number} after
 * @param {number} entered
 * @param {number} delta
 * @returns {string}
 */
export function vitalOutcomeLine(kind, before, after, entered, delta) {
  const moved = Math.abs(after - before);
  if (kind === 'hp') return `${delta > 0 ? 'Healed' : 'Took'} ${moved} HP (entered ${entered}). Current HP: ${after}.`;
  if (kind === 'mana') return `${delta > 0 ? 'Restored' : 'Spent'} ${moved} mana (entered ${entered}). Current mana: ${after}.`;
  return `${delta > 0 ? 'Added' : 'Cleared'} ${moved} fatigue (entered ${entered}). Current fatigue: ${after}.`;
}

/**
 * Quiet `Adjust` toggle button that expands or collapses a vital's adjuster box.
 * @param {VitalKind} kind
 * @param {{ boxId: string; open?: boolean; who?: string; hidden?: boolean }} opts
 */
export function adjustToggleHtml(kind, opts) {
  const spec = VITALS_SPEC[kind];
  const open = !!opts.open;
  const label = opts.who ? `Adjust ${spec.label} for ${opts.who}` : `Adjust ${spec.label}`;
  return `<button type="button" class="quiet hp-adj-tog" data-${kind}-toggle data-va-toggle="${kind}" aria-label="${esc(label)}" aria-expanded="${open}" aria-controls="${esc(opts.boxId)}"${opts.hidden ? ' hidden' : ''}>Adjust</button>`;
}

/**
 * Step button label and accessible name for one vital step.
 * @param {VitalKind} kind
 * @param {VitalStep} step
 * @param {string | undefined} who
 */
function stepButtonHtml(kind, step, who) {
  const spec = VITALS_SPEC[kind];
  const forWho = who ? ` for ${who}` : '';
  if (step === 'full') {
    return `<button type="button" data-${kind}="full" data-va-step="${kind}" data-va-val="full" aria-label="${esc(`Set ${spec.label} to full${forWho}`)}">Full</button>`;
  }
  if (step === 'none') {
    return `<button type="button" data-${kind}="none" data-va-step="${kind}" data-va-val="none" aria-label="${esc(`Clear all ${spec.label.toLowerCase()}${forWho}`)}">Clear</button>`;
  }
  const n = Math.abs(step);
  const aria = kind === 'hp' && who
    ? `${step < 0 ? 'Damage' : 'Heal'} ${n} ${step < 0 ? 'to' : 'for'} ${who}`
    : `${step < 0 ? 'Decrease' : 'Increase'} ${spec.label} by ${n}${forWho}`;
  return `<button type="button" data-${kind}="${step}" data-va-step="${kind}" data-va-val="${step}" aria-label="${esc(aria)}"${who ? ` title="${esc(aria)}"` : ''}>${step < 0 ? '&minus;' : '+'}${n}</button>`;
}

/**
 * Typed amount row (`<input>` + primary/secondary action buttons + optional status line).
 * Used inside `adjustBoxHtml` and standalone on the Player Fight HUD.
 * @param {VitalKind} kind
 * @param {{
 *   who?: string;
 *   rowAttr?: string;
 *   inputAttr?: string;
 *   mainAttr?: string;
 *   altAttr?: string;
 *   msgId?: string;
 *   msgAttr?: string;
 *   showMsg?: boolean;
 * }} [opts]
 */
export function amountRowHtml(kind, opts = {}) {
  const spec = VITALS_SPEC[kind];
  const who = opts.who;
  const groupAria = who ? `Type a ${spec.label} amount for ${who}` : `Type a ${spec.label} amount`;
  const inputAria = who ? `${spec.amtLabel} for ${who}` : spec.amtLabel;
  const mainAria = who ? `${spec.mainLabel} ${kind === 'hp' ? who : `${spec.label.toLowerCase()} for ${who}`}` : `${spec.mainLabel} ${spec.label}`;
  const altAria = who ? `${spec.altLabel} ${kind === 'hp' ? who : `${spec.label.toLowerCase()} for ${who}`}` : `${spec.altLabel} ${spec.label}`;
  const rowAttr = opts.rowAttr ? ` ${opts.rowAttr}` : '';
  const inputAttr = opts.inputAttr ? ` ${opts.inputAttr}` : '';
  const mainAttr = opts.mainAttr ? ` ${opts.mainAttr}` : '';
  const altAttr = opts.altAttr ? ` ${opts.altAttr}` : '';
  const msgAttr = opts.msgAttr ? ` ${opts.msgAttr}` : '';
  const msgId = opts.msgId || '';
  const describedBy = opts.showMsg !== false && msgId ? ` aria-describedby="${esc(msgId)}"` : '';
  const mainCls = spec.mainClass ? ` class="${spec.mainClass}"` : '';
  const msgHtml = opts.showMsg !== false
    ? `<p class="hp-amt-msg"${msgId ? ` id="${esc(msgId)}"` : ''}${msgAttr} data-va-msg="${kind}" role="status" aria-live="polite"></p>`
    : '';
  return `<div class="hp-amt" data-va-amt-row="${kind}" role="group" aria-label="${esc(groupAria)}"${rowAttr}>
    <label class="field"><span class="lbl">${esc(spec.amtLabel)}</span><input type="text" inputmode="numeric" enterkeyhint="done" autocomplete="off" spellcheck="false" placeholder="${esc(spec.placeholder)}" title="${esc(spec.title)}" data-va-amt="${kind}" aria-label="${esc(inputAria)}"${inputAttr}${describedBy}></label>
    <button type="button"${mainCls} data-va-main="${kind}" aria-label="${esc(mainAria)}"${mainAttr}>${esc(spec.mainLabel)}</button><button type="button" data-va-alt="${kind}" aria-label="${esc(altAria)}"${altAttr}>${esc(spec.altLabel)}</button>
    ${msgHtml}</div>`;
}

/**
 * Full collapsible adjuster box (steppers + amount row) for one vital.
 * @param {VitalKind} kind
 * @param {{
 *   boxId: string;
 *   open?: boolean;
 *   who?: string;
 *   rowAttr?: string;
 *   inputAttr?: string;
 *   mainAttr?: string;
 *   altAttr?: string;
 *   msgId?: string;
 *   msgAttr?: string;
 *   showMsg?: boolean;
 * }} opts
 */
export function adjustBoxHtml(kind, opts) {
  const spec = VITALS_SPEC[kind];
  const open = !!opts.open;
  const stepAria = opts.who ? `${spec.label} steps for ${opts.who}` : `${spec.label} steps`;
  return `<div class="hp-adjust" id="${esc(opts.boxId)}" data-${kind}-adjust data-va-box="${kind}"${open ? '' : ' hidden'}>
    <div class="bar-ctrl" role="group" aria-label="${esc(stepAria)}">${spec.steps.map(v => stepButtonHtml(kind, v, opts.who)).join('')}</div>
    ${amountRowHtml(kind, opts)}
  </div>`;
}

/**
 * @typedef {{
 *   onToggle?: (kind: VitalKind, open: boolean, btn: HTMLButtonElement, box: HTMLElement | null) => void;
 *   onStep?: (kind: VitalKind, rawVal: string, btn: HTMLButtonElement) => void;
 *   onAmount: (kind: VitalKind, parsed: { n: number; delta: number; alt: boolean }, inp: HTMLInputElement, fromKey: boolean) => void;
 *   onInvalid?: (kind: VitalKind, msg: string, inp: HTMLInputElement) => void;
 *   closeOnEsc?: boolean;
 * }} VitalHandlers
 */

/**
 * @param {Element} root
 * @param {VitalKind} kind
 * @param {HTMLInputElement} inp
 * @param {boolean} clickedAlt
 * @param {boolean} fromKey
 * @param {VitalHandlers} handlers
 */
function submitAmount(root, kind, inp, clickedAlt, fromKey, handlers) {
  const a = parseVitalAmount(kind, inp.value);
  if (!a) {
    const msg = vitalAmountMsg(kind, inp.value);
    if (handlers.onInvalid) {
      handlers.onInvalid(kind, msg, inp);
    } else {
      const box = inp.closest('[data-va-amt-row]') || root;
      const msgEl = box.querySelector(`[data-va-msg="${kind}"]`);
      if (msgEl) msgEl.textContent = msg;
    }
    return;
  }
  const delta = vitalAmountDelta(kind, a, clickedAlt);
  handlers.onAmount(kind, { n: a.n, delta, alt: clickedAlt || a.alt }, inp, fromKey);
}

/**
 * Handles clicks on any toggle, step, or amount button rendered by `vitals-adjust.js`.
 * Returns `true` if the click belonged to a vitals adjuster control.
 * @param {Element} root
 * @param {EventTarget | null} target
 * @param {VitalHandlers} handlers
 * @returns {boolean}
 */
export function handleVitalClick(root, target, handlers) {
  if (!(target instanceof Element)) return false;
  const btn = target.closest('button');
  if (!(btn instanceof HTMLButtonElement) || !root.contains(btn)) return false;

  const togKind = oneOf(btn.dataset.vaToggle, VITAL_KINDS, null);
  if (togKind) {
    const box = root.querySelector(`[data-va-box="${togKind}"]`);
    const boxEl = box instanceof HTMLElement ? box : null;
    if (handlers.onToggle) {
      const nextOpen = boxEl ? Boolean(boxEl.hidden) : btn.getAttribute('aria-expanded') !== 'true';
      handlers.onToggle(togKind, nextOpen, btn, boxEl);
    } else if (boxEl) {
      const nextOpen = Boolean(boxEl.hidden);
      boxEl.hidden = !nextOpen;
      btn.setAttribute('aria-expanded', String(nextOpen));
      if (nextOpen) {
        const focusEl = boxEl.querySelector(`[data-va-amt="${togKind}"]`) || boxEl.querySelector('button');
        if (focusEl instanceof HTMLElement) focusEl.focus();
      }
    }
    return true;
  }

  const stepKind = oneOf(btn.dataset.vaStep, VITAL_KINDS, null);
  if (stepKind && btn.dataset.vaVal !== undefined) {
    if (handlers.onStep) handlers.onStep(stepKind, btn.dataset.vaVal, btn);
    return true;
  }

  const mainKind = oneOf(btn.dataset.vaMain, VITAL_KINDS, null);
  const altKind = oneOf(btn.dataset.vaAlt, VITAL_KINDS, null);
  const amtKind = mainKind || altKind;
  if (amtKind) {
    const row = btn.closest('[data-va-amt-row]') || root;
    const inp = row.querySelector(`[data-va-amt="${amtKind}"]`);
    if (inp instanceof HTMLInputElement) submitAmount(root, amtKind, inp, !!altKind, false, handlers);
    return true;
  }

  return false;
}

/**
 * Handles Enter / Shift+Enter inside `[data-va-amt]` and optional Escape inside `[data-va-box]`.
 * Returns `true` if the keydown was handled.
 * @param {Element} root
 * @param {KeyboardEvent} e
 * @param {VitalHandlers} handlers
 * @returns {boolean}
 */
export function handleVitalKeydown(root, e, handlers) {
  if (!(e.target instanceof Element) || !root.contains(e.target)) return false;
  if (e.key === 'Enter' && e.target instanceof HTMLInputElement && e.target.dataset.vaAmt) {
    const kind = oneOf(e.target.dataset.vaAmt, VITAL_KINDS, null);
    if (!kind) return false;
    e.preventDefault();
    if (vitalAmountFromKey(kind, e, e.target.value)) submitAmount(root, kind, e.target, e.shiftKey, true, handlers);
    return true;
  }
  if (handlers.closeOnEsc && e.key === 'Escape') {
    const box = e.target.closest('[data-va-box]');
    if (box instanceof HTMLElement && !box.hidden) {
      const kind = oneOf(box.dataset.vaBox, VITAL_KINDS, null);
      if (!kind) return false;
      const tog = root.querySelector(`[data-va-toggle="${kind}"]`);
      e.preventDefault();
      box.hidden = true;
      if (tog instanceof HTMLElement) {
        tog.setAttribute('aria-expanded', 'false');
        tog.focus();
      }
      return true;
    }
  }
  return false;
}

/**
 * Wires delegated click and keydown handlers for all vitals adjusters inside `root`.
 * @param {Element} root
 * @param {VitalHandlers} handlers
 */
export function wireVitalsAdjust(root, handlers) {
  root.addEventListener('click', e => { handleVitalClick(root, e.target, handlers); });
  root.addEventListener('keydown', e => {
    if (e instanceof KeyboardEvent) handleVitalKeydown(root, e, handlers);
  });
}
