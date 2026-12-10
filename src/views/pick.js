// pick.js: shell service that adds a live search box above any long `select[data-pick]`.
// Keeps `.mk-pick` and `.mk-pick-q` hooks so makers, effects, kits, and gate forms work without a call of their own.
import { matches, tokens } from '../core/find.ts';

/**
 * A select marked `data-pick` with more options than a phone's list shows (a 640 px screen at 44 px a row)
 * gets a search field above it; what is typed hides the options it does not match, never the chosen one.
 */
export const PICK_LONG = 14;

/** Wraps `sel` with a search input when it has more than `PICK_LONG` options and is not wrapped yet. */
export function searchable(sel) {
  if (!(sel instanceof HTMLSelectElement) || sel.closest('.mk-pick') || sel.options.length <= PICK_LONG) return;
  const box = document.createElement('span'), q = document.createElement('input');
  box.className = 'mk-pick';
  q.type = 'search'; q.className = 'mk-pick-q'; q.placeholder = 'Search'; q.autocomplete = 'off'; q.spellcheck = false;
  q.setAttribute('aria-label', `Search ${sel.getAttribute('aria-label') || 'the list'}`);
  // its typing changes only the list it filters: the form around it reads nothing from it
  for (const type of ['input', 'change']) q.addEventListener(type, e => e.stopPropagation());
  q.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); sel.focus(); }
  });
  q.addEventListener('input', () => {
    const ts = tokens(q.value);
    for (const o of sel.options) o.hidden = ts.length > 0 && !!o.value && !o.selected && !matches(ts, o.text);
    for (const g of sel.querySelectorAll('optgroup')) g.hidden = [...g.children].every(o => o instanceof HTMLOptionElement && o.hidden);
  });
  sel.replaceWith(box);
  box.append(q, sel);
}

/** Lays `searchable` on every `select[data-pick]` now on the page and every one drawn later. */
export function watchPicks() {
  const lay = root => {
    if (root instanceof Element) {
      if (root.matches('select[data-pick]')) searchable(root);
      root.querySelectorAll('select[data-pick]').forEach(searchable);
    }
  };
  lay(document.body);
  new MutationObserver(list => { for (const m of list) m.addedNodes.forEach(lay); }).observe(document.body, { childList: true, subtree: true });
}

/** @param {import('./app.ts').App} app */
export function register(app) {
  app.ui.css('pick', `
.mk-pick{display:flex;flex-direction:column;gap:4px;flex:1 1 0;min-width:0}
.mk-pick .mk-pick-q,.mk-pick select{width:100%;box-sizing:border-box;min-height:var(--ctl-h)}`);
  watchPicks();
}
