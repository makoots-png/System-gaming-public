// pick.js: shell service that adds live search to long `select[data-pick]` controls and searchable list dialogs (`pickList`).
// Detaches and re-attaches `<option>`/`<optgroup>` nodes instead of toggling `option.hidden` (which native iOS/Android
// pickers ignore, AW-views-6), and enhances explicitly instead of observing `document.body`.
import { matches, tokens } from '../core/find.ts';

/**
 * A select marked `data-pick` with more options than a phone's list shows (a 640 px screen at 44 px a row)
 * gets a search field above it; what is typed detaches the options it does not match, never the chosen one.
 */
export const PICK_LONG = 14;

/**
 * @typedef {{ kind: 'option'; el: HTMLOptionElement }} OptionEntry
 * @typedef {{ kind: 'group'; el: HTMLOptGroupElement; options: HTMLOptionElement[] }} GroupEntry
 * @typedef {OptionEntry | GroupEntry} PickEntry
 * @typedef {{ box: HTMLSpanElement; q: HTMLInputElement; empty: HTMLSpanElement; entries: PickEntry[] }} PickState
 */

/** Original option/optgroup nodes and search controls for each wrapped select, released automatically when removed. @type {WeakMap<HTMLSelectElement, PickState>} */
const picks = new WeakMap();

/**
 * Captures the current `<option>` and `<optgroup>` children of `sel` in DOM order.
 * @param {HTMLSelectElement} sel
 * @returns {PickEntry[]}
 */
function snapshot(sel) {
  /** @type {PickEntry[]} */
  const entries = [];
  for (const child of [...sel.children]) {
    if (child instanceof HTMLOptionElement) entries.push({ kind: 'option', el: child });
    else if (child instanceof HTMLOptGroupElement) {
      entries.push({ kind: 'group', el: child, options: [...child.children].filter(c => c instanceof HTMLOptionElement) });
    }
  }
  return entries;
}

/** @param {readonly PickEntry[]} entries */
function countOptions(entries) {
  return entries.reduce((n, e) => n + (e.kind === 'option' ? 1 : e.options.length), 0);
}

/**
 * Filters `sel` against `st.q.value` by attaching only matching (and placeholder/selected) options and non-empty optgroups.
 * @param {HTMLSelectElement} sel
 * @param {PickState} st
 */
function apply(sel, st) {
  const ts = tokens(st.q.value);
  const cur = sel.selectedOptions[0] || null;
  const frag = document.createDocumentFragment();
  /** @param {HTMLOptionElement} o */
  const matched = o => ts.length > 0 && !!o.value && matches(ts, o.text);
  /** @param {HTMLOptionElement} o */
  const keep = o => ts.length === 0 || !o.value || o === cur || matches(ts, o.text);
  const hits = [];
  for (const entry of st.entries) {
    if (entry.kind === 'option') {
      if (matched(entry.el)) hits.push(entry.el);
      if (keep(entry.el)) frag.appendChild(entry.el);
    } else {
      /** @type {HTMLOptionElement[]} */
      const kept = [];
      for (const o of entry.options) {
        if (matched(o)) hits.push(o);
        if (keep(o)) kept.push(o);
      }
      if (kept.length) {
        entry.el.replaceChildren(...kept);
        frag.appendChild(entry.el);
      }
    }
  }
  sel.replaceChildren(frag);
  if (cur && sel.contains(cur)) cur.selected = true;
  st.empty.hidden = ts.length === 0 || hits.length > 0;
}

/**
 * Wraps `sel` with a search input when it has more than `PICK_LONG` options, or refreshes its snapshot when already wrapped.
 * Unwraps cleanly if a dynamic list shrinks to `PICK_LONG` or fewer options.
 * @param {Element | null | undefined} sel
 */
export function searchable(sel) {
  if (!(sel instanceof HTMLSelectElement)) return;
  const entries = snapshot(sel);
  const total = countOptions(entries);
  const existing = picks.get(sel);
  if (existing) {
    if (total <= PICK_LONG) {
      existing.box.replaceWith(sel);
      picks.delete(sel);
      return;
    }
    existing.entries = entries;
    existing.q.setAttribute('aria-label', `Search ${sel.getAttribute('aria-label') || 'the list'}`);
    if (existing.q.value) apply(sel, existing);
    else existing.empty.hidden = true;
    return;
  }
  if (sel.closest('.mk-pick') || total <= PICK_LONG || !sel.parentNode) return;
  const box = document.createElement('span');
  const q = document.createElement('input');
  const empty = document.createElement('span');
  box.className = 'mk-pick';
  q.type = 'search';
  q.className = 'mk-pick-q';
  q.placeholder = 'Search';
  q.autocomplete = 'off';
  q.spellcheck = false;
  q.setAttribute('aria-label', `Search ${sel.getAttribute('aria-label') || 'the list'}`);
  empty.className = 'mk-pick-empty';
  empty.setAttribute('role', 'status');
  empty.setAttribute('aria-live', 'polite');
  empty.textContent = 'No matches.';
  empty.hidden = true;
  // its typing changes only the list it filters: the form around it reads nothing from it
  for (const type of ['input', 'change']) q.addEventListener(type, e => e.stopPropagation());
  q.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); sel.focus(); }
  });
  /** @type {PickState} */
  const st = { box, q, empty, entries };
  picks.set(sel, st);
  q.addEventListener('input', () => apply(sel, st));
  sel.replaceWith(box);
  box.append(q, sel, empty);
}

/**
 * Clears the search box of a wrapped select and restores all of its options.
 * @param {Element | null | undefined} sel
 */
export function resetPick(sel) {
  if (!(sel instanceof HTMLSelectElement)) return;
  const st = picks.get(sel);
  if (!st || !st.q.value) return;
  st.q.value = '';
  apply(sel, st);
}

/**
 * Enhances every `select[data-pick]` inside `root` (including `root` itself when it is one).
 * @param {ParentNode | null | undefined} root
 */
export function enhance(root) {
  if (!(root instanceof Element || root instanceof Document || root instanceof DocumentFragment)) return;
  if (root instanceof Element && root.matches('select[data-pick]')) searchable(root);
  root.querySelectorAll('select[data-pick]').forEach(searchable);
}

/**
 * @template T
 * @typedef {{ readonly label: string; readonly value: T; readonly text?: string }} PickListItem
 */

/**
 * Opens a searchable list dialog on `ui.system` (`layout: 'list'`), keeping the picker in `pick.js` instead of inside a view.
 * Typing filters the option buttons via `tokens`/`matches` from `src/core/find.ts`; Cancel always stays visible.
 * @template T
 * @param {import('./app.ts').App['ui']} ui
 * @param {{
 *   readonly tag?: string;
 *   readonly title: string;
 *   readonly items: readonly PickListItem<T>[];
 *   readonly searchLabel?: string;
 *   readonly placeholder?: string;
 *   readonly empty?: string;
 *   readonly none?: string;
 *   readonly cancelLabel?: string;
 * }} opts
 * @returns {Promise<T | null>}
 */
export function pickList(ui, opts) {
  const { esc } = ui;
  const tag = opts.tag || '! Pick';
  const items = opts.items || [];
  const cancelLabel = opts.cancelLabel || 'Cancel';
  if (!items.length) {
    return /** @type {Promise<T | null>} */ (ui.system({
      tag,
      title: opts.title,
      layout: 'list',
      chrome: 'dialog',
      body: opts.none || 'Nothing left to add.',
      actions: [{ label: cancelLabel, value: null, cancel: true }],
    }));
  }
  const searchLabel = opts.searchLabel || `Search ${opts.title || 'the list'}`;
  const placeholder = opts.placeholder || 'Search';
  const emptyText = opts.empty || 'No matches.';
  const html = `<div class="pk-search"><input type="search" class="pk-q" data-pk-q placeholder="${esc(placeholder)}" aria-label="${esc(searchLabel)}" autocomplete="off" spellcheck="false"><button type="button" class="quiet pk-clear" data-pk-clear aria-label="Clear search" hidden>Clear</button></div><p class="pk-empty" data-pk-empty role="status" aria-live="polite" hidden>${esc(emptyText)}</p>`;
  return /** @type {Promise<T | null>} */ (ui.system({
    tag,
    title: opts.title,
    layout: 'list',
    chrome: 'dialog',
    focus: 'window',
    html,
    drawn(win) {
      const q = win.querySelector('[data-pk-q]');
      const clear = win.querySelector('[data-pk-clear]');
      const empty = win.querySelector('[data-pk-empty]');
      if (!(q instanceof HTMLInputElement)) return;
      const btns = [...win.querySelectorAll('.sys-actions button:not([data-cancel])')];
      const filter = () => {
        const ts = tokens(q.value);
        let shown = 0;
        btns.forEach((b, i) => {
          const item = items[i];
          const hit = ts.length === 0 || (!!item && matches(ts, item.text ?? item.label));
          if (b instanceof HTMLElement) b.hidden = !hit;
          if (hit) shown++;
        });
        if (clear instanceof HTMLElement) clear.hidden = !q.value;
        if (empty instanceof HTMLElement) empty.hidden = ts.length === 0 || shown > 0;
      };
      q.addEventListener('input', filter);
      q.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
          const first = btns.find(b => b instanceof HTMLElement && !b.hidden);
          if (first instanceof HTMLElement) { e.preventDefault(); first.focus(); }
        }
      });
      if (clear instanceof HTMLElement) {
        clear.addEventListener('click', () => { q.value = ''; filter(); q.focus(); });
      }
    },
    actions: [
      ...items.map(it => ({ label: it.label, value: it.value })),
      { label: cancelLabel, value: null, cancel: true },
    ],
  }));
}

/** @param {import('./app.ts').App} app */
export function register(app) {
  app.ui.css('pick', `
.mk-pick{display:flex;flex-direction:column;gap:4px;flex:1 1 0;min-width:0}
.mk-pick .mk-pick-q,.mk-pick select{width:100%;box-sizing:border-box;min-height:var(--ctl-h)}
.mk-pick-empty{font-size:12px;color:var(--muted)}
.pk-search{display:flex;align-items:center;gap:6px;margin:0 0 10px;min-width:0}
.pk-q{flex:1 1 0;min-width:0;min-height:var(--ctl-h)}
.pk-q::-webkit-search-cancel-button{-webkit-appearance:none;appearance:none}
.pk-clear{flex:none;min-height:var(--ctl-h);padding:4px 10px}
.pk-empty{margin:0 0 10px;font-size:13px;color:var(--muted)}`);
}
