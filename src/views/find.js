// find.js: global Find box pinned at the top of More (and opened via `/` on desktop).
// Builds its index fresh from places (`src/core/places.ts`) and module providers (`app.find.provide`) whenever More opens;
// never stores or syncs any search state.
import { FIND_WORDS, buildFindIndex, placeFindRows, searchFind } from '../core/find.ts';
import { reported } from '../edge/report.ts';

const STYLE = `
.find-bar{display:flex;align-items:center;gap:6px;margin-bottom:10px;flex:none;min-width:0}
.find-input{flex:1 1 0;min-width:0;min-height:var(--ctl-h);font-size:14px}
.find-input::placeholder{font-size:13px}
.find-input::-webkit-search-cancel-button{-webkit-appearance:none;appearance:none}
.find-clear{flex:none;min-height:var(--ctl-h);padding:4px 10px;font-size:13px}
.find-clear[hidden]{display:none}
.find-status{margin:0 0 8px;font-size:12px;color:var(--cyan-dim)}
.find-status[hidden]{display:none}
.find-results{display:flex;flex-direction:column;gap:6px;margin:0;padding:0;list-style:none}
.find-results[hidden]{display:none}
.find-results li{margin:0;padding:0;min-width:0}
.find-item{display:flex;align-items:center;gap:10px;width:100%;min-height:var(--ctl-h);padding:8px 10px;text-align:left;min-width:0}
.find-item.is-active{border-color:var(--cyan);background:#152945}
.find-item .ni{font-size:calc(16px*var(--ts));line-height:1;flex:none;color:var(--cyan-dim)}
.find-item.is-active .ni{color:var(--cyan)}
.find-txt{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1 1 0}
.find-lbl{font-size:14px;color:var(--ice);overflow-wrap:anywhere;line-height:1.25}
.find-meta{font-size:12px;color:var(--cyan-dim);overflow-wrap:anywhere;line-height:1.25}
.find-empty{margin:4px 0 8px;font-size:13px;color:var(--muted)}
`;

/** Registered Find providers (`id -> FindProvider`), queried on open and never stored or synced. */
const providers = new Map();

/** Ephemeral DOM handles and live search state while More is open; index is cleared on close. */
let uiState = null;

/** Registers or updates a Find provider (`{ id, who, rows() }`). @param {import('../core/find.ts').FindProvider} provider */
export function provide(provider) {
  if (!provider || !provider.id || typeof provider.rows !== 'function') return;
  providers.set(provider.id, provider);
}

/**
 * Mounts Find inside the More sheet element. Called once by `src/app.js` after creating `#more-sheet`.
 * @param {HTMLElement} sheet
 * @param {{ esc: (s: unknown) => string; role: () => import('../core/role.ts').Role; openPlace: (id: string) => void; isViewAvail: (id: string) => boolean; closeMore: () => void }} hooks
 */
export function mountFind(sheet, hooks) {
  const input = sheet.querySelector('[data-find-input]');
  const clearBtn = sheet.querySelector('[data-find-clear]');
  const statusEl = sheet.querySelector('[data-find-status]');
  const listEl = sheet.querySelector('[data-find-results]');
  const groupsEl = sheet.querySelector('[data-more-body]');
  const scrollEl = sheet.querySelector('[data-more-scroll]');
  if (!(input instanceof HTMLInputElement) || !clearBtn || !statusEl || !listEl || !groupsEl) return;

  input.placeholder = FIND_WORDS.placeholder;
  clearBtn.textContent = FIND_WORDS.clear;
  clearBtn.setAttribute('aria-label', FIND_WORDS.clearAria);
  listEl.setAttribute('aria-label', FIND_WORDS.resultsAria);

  uiState = {
    input,
    clearBtn,
    statusEl,
    listEl,
    groupsEl,
    scrollEl,
    hooks,
    index: /** @type {readonly import('../core/find.ts').FindRow[]} */ ([]),
    shown: /** @type {readonly import('../core/find.ts').FindRow[]} */ ([]),
    activeIdx: -1,
  };

  function syncActive() {
    if (!uiState) return;
    const btns = uiState.listEl.querySelectorAll('button.find-item');
    btns.forEach((b, i) => {
      const on = i === uiState.activeIdx;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', String(on));
      if (on) b.scrollIntoView({ block: 'nearest' });
    });
    if (uiState.activeIdx >= 0 && uiState.activeIdx < btns.length) {
      uiState.input.setAttribute('aria-activedescendant', `find-opt-${uiState.activeIdx}`);
    } else {
      uiState.input.removeAttribute('aria-activedescendant');
    }
  }

  function pick(idx) {
    if (!uiState) return;
    const row = uiState.shown[idx];
    if (!row) return;
    uiState.hooks.closeMore();
    try {
      row.open();
    } catch (e) {
      reported('find:open:' + row.label, e);
    }
  }

  function renderResults() {
    if (!uiState) return;
    const raw = uiState.input.value;
    const q = raw.trim();
    const { esc } = uiState.hooks;
    uiState.clearBtn.hidden = !raw;
    if (!q) {
      uiState.shown = [];
      uiState.activeIdx = -1;
      uiState.input.setAttribute('aria-expanded', 'false');
      uiState.input.removeAttribute('aria-activedescendant');
      uiState.statusEl.hidden = true;
      uiState.statusEl.textContent = '';
      uiState.listEl.hidden = true;
      uiState.listEl.innerHTML = '';
      uiState.groupsEl.hidden = false;
      return;
    }
    const { results, total } = searchFind(uiState.index, q);
    uiState.shown = results;
    uiState.activeIdx = results.length > 0 ? 0 : -1;
    uiState.groupsEl.hidden = true;
    uiState.input.setAttribute('aria-expanded', String(results.length > 0));
    uiState.statusEl.hidden = false;
    uiState.statusEl.textContent = results.length ? FIND_WORDS.count(results.length, total) : FIND_WORDS.empty(q);
    if (!results.length) {
      uiState.listEl.hidden = true;
      uiState.listEl.innerHTML = '';
      uiState.input.removeAttribute('aria-activedescendant');
      return;
    }
    uiState.listEl.hidden = false;
    uiState.listEl.innerHTML = results.map((r, i) => `<li><button type="button" class="find-item${i === 0 ? ' is-active' : ''}" id="find-opt-${i}" role="option" aria-selected="${i === 0}" data-find-idx="${i}">${r.icon ? `<span class="ni" aria-hidden="true">${esc(r.icon)}</span>` : ''}<span class="find-txt"><span class="find-lbl">${esc(r.label)}</span>${r.meta ? `<span class="find-meta">${esc(r.meta)}</span>` : ''}</span></button></li>`).join('');
    uiState.input.setAttribute('aria-activedescendant', 'find-opt-0');
    if (uiState.scrollEl) uiState.scrollEl.scrollTop = 0;
  }

  input.addEventListener('input', renderResults);
  input.addEventListener('keydown', e => {
    if (!uiState) return;
    if (e.key === 'ArrowDown' && uiState.shown.length > 0) {
      e.preventDefault();
      uiState.activeIdx = (uiState.activeIdx + 1) % uiState.shown.length;
      syncActive();
    } else if (e.key === 'ArrowUp' && uiState.shown.length > 0) {
      e.preventDefault();
      uiState.activeIdx = (uiState.activeIdx - 1 + uiState.shown.length) % uiState.shown.length;
      syncActive();
    } else if (e.key === 'Enter' && uiState.shown.length > 0) {
      e.preventDefault();
      pick(uiState.activeIdx >= 0 ? uiState.activeIdx : 0);
    }
  });

  clearBtn.addEventListener('click', () => {
    if (!uiState) return;
    uiState.input.value = '';
    renderResults();
    uiState.input.focus({ preventScroll: true });
  });

  listEl.addEventListener('click', e => {
    const t = e.target instanceof Element ? e.target.closest('[data-find-idx]') : null;
    if (!(t instanceof HTMLElement)) return;
    const idx = Number(t.dataset.findIdx);
    if (Number.isInteger(idx)) pick(idx);
  });

  uiState.renderResults = renderResults;
}

/** Rebuilds the ephemeral Find index whenever More opens and resets the box cleanly. */
export function onMoreOpen(opts = {}) {
  if (!uiState) return;
  const r = uiState.hooks.role();
  const safeProviders = [
    {
      id: '__places__',
      who: /** @type {const} */ ('both'),
      rows: () => placeFindRows(r, uiState.hooks.openPlace, uiState.hooks.isViewAvail),
    },
    ...[...providers.values()].map(p => ({
      id: p.id,
      who: p.who,
      rows: () => {
        try {
          return p.rows();
        } catch (e) {
          reported('find:provide:' + p.id, e);
          return [];
        }
      },
    })),
  ];
  uiState.index = buildFindIndex(safeProviders, r);
  uiState.input.value = '';
  uiState.renderResults();
  if (uiState.scrollEl) uiState.scrollEl.scrollTop = 0;
  if (opts.focus) uiState.input.focus({ preventScroll: true });
}

/** Clears the ephemeral Find index when More closes so stale references never linger. */
export function onMoreClose() {
  if (!uiState) return;
  uiState.index = [];
  uiState.shown = [];
  uiState.activeIdx = -1;
}

/** @param {import('./app.ts').App} app */
export function register(app) {
  app.ui.css('find', STYLE);
  app.keys.add({
    key: '/',
    label: FIND_WORDS.shortcutLabel,
    group: 'Global',
    when: () => app.layout.desktop() || matchMedia('(hover:hover)').matches,
    run: () => app.find.open({ focus: true }),
  });
}
