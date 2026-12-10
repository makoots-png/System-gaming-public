// journal.js: player-safe Journal pill in the top bar and Journal view (#/journal, also listed in More).
// Imports ONLY player-safe card.ts and journal.ts. Never imports GM cues (cue.ts) or sent-cards.ts.
import {
  CARD_WORDS,
  DEFAULT_SHELVES,
  JOURNAL_SHELVES,
  shelfOfKind,
} from '../core/card.ts';
import {
  journalReadCard,
  liveJournal,
  pinnedRecap,
  unreadJournalCount,
} from '../core/journal.ts';
import { parseCardId } from '../core/ids.ts';
import { oneOf } from '../core/one-of.ts';
import { atHunter } from '../core/save-step.ts';
import { icon } from './icons.ts';
import * as motion from './motion.ts';

const CSS = `
.journal-pill{font-size:var(--fs-13);padding:3px 12px;letter-spacing:.08em;white-space:nowrap;display:inline-flex;align-items:center;gap:6px;cursor:pointer;color:var(--cyan)}
.journal-pill.has-unread{border-color:var(--gold);box-shadow:inset 0 0 0 1px var(--gold);color:var(--gold)}
.jp-ic{display:none}
.jp-badge{display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:20px;padding:0 5px;border-radius:999px;background:var(--gold);color:#141000;font-family:var(--font-mono);font-size:var(--fs-12);font-weight:700;line-height:1;font-variant-numeric:tabular-nums}
@media (max-width:720px){#journal-pill .pill{position:relative;width:44px;padding:0}.jp-ic{display:inline;font-size:calc(18px*var(--ts));line-height:1}.jp-lbl{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}.journal-pill .jp-badge{position:absolute;top:2px;right:2px;min-width:18px;height:18px;padding:0 4px}}
.jr-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:10px}
.jr-shelves{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px}
.jr-shelf{display:inline-flex;align-items:center;gap:6px;min-height:var(--ctl-h);padding:6px 12px;border:1px solid var(--border-1);border-radius:var(--radius-2);background:var(--surf-2);color:var(--ice);font-size:var(--fs-13);cursor:pointer}
.jr-shelf[aria-selected="true"]{border-color:var(--cyan);color:var(--cyan);background:#152945;font-weight:600}
.jr-shelf-cnt{font-family:var(--font-mono);font-size:var(--fs-12);padding:1px 6px;border-radius:999px;background:var(--gold);color:#141000;font-weight:700;font-variant-numeric:tabular-nums}
.jr-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}
.jr-card-btn{width:100%;text-align:left;display:flex;flex-direction:column;gap:6px;padding:12px;border:1px solid var(--border-1);border-radius:var(--radius-2);background:var(--surf-2);color:var(--ice);cursor:pointer;min-height:var(--ctl-h)}
.jr-card-btn.is-unread{border-color:var(--gold)}
.jr-card-top{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;width:100%}
.jr-card-title{font-size:calc(15px*var(--ts));font-weight:600;color:var(--ice);display:inline-flex;align-items:center;gap:8px}
.jr-art{width:20px;height:20px;display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;color:var(--cyan)}
.jr-badges{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.jr-chip{font-family:var(--font-mono);font-size:var(--fs-12);letter-spacing:.05em;padding:2px 7px;border:1px solid var(--line);color:var(--cyan-dim)}
.jr-chip.is-new{border-color:var(--gold);color:#ffe29a}
.jr-chip.is-sealed{border-color:rgba(245,196,81,.6);color:#ffe29a}
.jr-chip.is-priv{border-color:rgba(77,216,255,.6);color:var(--cyan)}
.jr-chip.is-upd{border-color:rgba(107,230,163,.6);color:var(--green,#6be6a3)}
.jr-chip.is-recap{border-color:var(--cyan);color:var(--cyan)}
.jr-pinned{margin:0 0 12px;padding:0 0 12px;border-bottom:1px solid var(--border-1);display:flex;flex-direction:column;gap:6px}
.jr-pinned-lbl{font-size:var(--fs-12);font-weight:600;color:var(--cyan-dim);margin:0}
.jr-chip.st-alive{border-color:rgba(107,230,163,.55);color:var(--green,#6be6a3)}
.jr-chip.st-unconscious{border-color:rgba(245,196,81,.55);color:#ffe29a}
.jr-chip.st-returned{border-color:rgba(77,216,255,.55);color:var(--cyan)}
.jr-chip.st-dead{border-color:rgba(255,93,115,.55);color:#ff9ba8}
.jr-voice{font-size:var(--fs-12);color:var(--cyan-dim);margin:0}
.jr-snippet{font-size:var(--fs-13);line-height:1.45;color:var(--muted);margin:0;overflow-wrap:anywhere}
.jr-detail{display:flex;flex-direction:column;gap:12px}
.jr-sheet{padding:14px;border:1px solid var(--border-2);border-radius:var(--radius-1);display:flex;flex-direction:column;gap:10px}
.jr-skin-system{background:rgba(6,18,34,.85);border-color:var(--cyan)}
.jr-skin-paper{background:#181611;border-color:#8d7b58;color:#f3ead7}
.jr-skin-paper .jr-voice,.jr-skin-paper .jr-tag{color:#d3c3a2}
.jr-skin-stone{background:#11151b;border-color:#647589;color:#e4ecf4}
.jr-skin-stamp{background:#160b10;border-color:#d46878;color:#fce8eb}
.jr-tag{font-family:var(--font-mono);font-size:var(--fs-12);letter-spacing:.1em;text-transform:uppercase;color:var(--cyan-dim)}
.jr-body{margin:0;font-size:var(--fs-14);line-height:1.55;white-space:pre-wrap;overflow-wrap:anywhere}
.jr-lines{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:6px;font-size:var(--fs-14);line-height:1.45}
.jr-sealed-box{padding:12px;border:1px dashed rgba(245,196,81,.6);background:rgba(40,30,10,.35);display:flex;flex-direction:column;gap:6px;font-size:var(--fs-14);line-height:1.45}
.jr-back-row{display:flex;align-items:center;gap:8px}
.jr-back-row button{min-height:var(--ctl-h)}
@media (min-width:1100px){#view-journal .jr-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}#view-journal .jr-sheet{max-width:74ch}}
`;

/** @param {import('./app.ts').App} app */
export function register(app) {
  const { store, ui } = app;
  const { esc } = ui;
  ui.css('journal', CSS);

  // Page-local display handle (registered in tests/lint.test.ts): active shelf, open card id, full-view & overlay handles.
  let view = /** @type {{ shelf: import('../core/card.ts').JournalShelf; openId: import('../core/ids.ts').CardId | null; root: HTMLElement | null; html: string; sheet: HTMLElement | null; sheetBody: HTMLElement | null; sheetBackdrop: HTMLElement | null; sheetOpen: boolean; sheetHtml: string; sheetTrigger: HTMLElement | null; drawerEl: HTMLElement | null; drawerHtml: string }} */ ({
    shelf: 'story',
    openId: null,
    root: null,
    html: '',
    sheet: null,
    sheetBody: null,
    sheetBackdrop: null,
    sheetOpen: false,
    sheetHtml: '',
    sheetTrigger: null,
    drawerEl: null,
    drawerHtml: '',
  });

  function activeHunter() {
    return store.active();
  }

  function renderPill() {
    const el = document.getElementById('journal-pill');
    if (!el) return;
    const h = activeHunter();
    const live = liveJournal(h.journal);
    const show = !app.isGM() || live.length > 0;
    if (!show) {
      if (el.innerHTML !== '') el.innerHTML = '';
      return;
    }
    const unread = unreadJournalCount(h.journal);
    const badge = unread > 0 ? `<span class="jp-badge" data-journal-badge>${unread}</span>` : '';
    const html = `<button type="button" class="pill journal-pill${unread > 0 ? ' has-unread' : ''}" data-journal-pill data-unread="${unread}" aria-label="${esc(CARD_WORDS.pillAria(unread))}"><span class="jp-ic" aria-hidden="true">▤</span><span class="jp-lbl">${esc(CARD_WORDS.journalTitle)}</span>${badge}</button>`;
    const first = /** @type {(Element & { _sig?: string }) | null} */ (el.firstElementChild);
    if (first && first._sig === html) return;
    el.innerHTML = html;
    if (el.firstElementChild) /** @type {Element & { _sig?: string }} */ (el.firstElementChild)._sig = html;
  }

  function shelvesFor(entries) {
    const hasClues = entries.some(e => e.kind === 'clue');
    const hasPlaces = entries.some(e => e.kind === 'place');
    return JOURNAL_SHELVES.filter(s => DEFAULT_SHELVES.includes(s) || (s === 'clues' && hasClues) || (s === 'places' && hasPlaces));
  }

  function badgesHtml(entry) {
    const parts = [];
    if (entry.state === 'landed') parts.push(`<span class="jr-chip is-new" data-jr-unread>${esc(CARD_WORDS.unreadBadge)}</span>`);
    if (entry.sealed) parts.push(`<span class="jr-chip is-sealed" data-jr-sealed>${esc(CARD_WORDS.sealedBadge)}</span>`);
    if (entry.private) parts.push(`<span class="jr-chip is-priv" data-jr-private>${esc(CARD_WORDS.privateBadge)}</span>`);
    if (entry.updated) parts.push(`<span class="jr-chip is-upd" data-jr-updated>${esc(CARD_WORDS.updatedBadge)}</span>`);
    if (entry.session !== undefined) parts.push(`<span class="jr-chip is-recap" data-jr-session="${entry.session}">${esc(CARD_WORDS.sessionBadge(entry.session))}</span>`);
    if (entry.kind === 'npc' && entry.npcStatus) {
      parts.push(`<span class="jr-chip st-${esc(entry.npcStatus)}" data-jr-npc-status="${esc(entry.npcStatus)}">${esc(CARD_WORDS.npcStatuses[entry.npcStatus])}</span>`);
    }
    return parts.length ? `<span class="jr-badges">${parts.join('')}</span>` : '';
  }

  function detailHtml(entry) {
    const art = entry.art ? `<span class="jr-art" aria-hidden="true">${icon(entry.art)}</span>` : '';
    const tag = entry.tag ? `<div class="jr-tag">${esc(entry.tag)}</div>` : '';
    const voice = entry.voice ? `<p class="jr-voice">${esc(entry.voice)}</p>` : '';
    const content = entry.sealed
      ? `<div class="jr-sealed-box" data-jr-sealed-cover>
          <strong>${esc(CARD_WORDS.sealedBadge)}</strong>
          <p class="jr-body">${esc(entry.openWhen ? `${CARD_WORDS.openWhenPrefix}${entry.openWhen}` : CARD_WORDS.sealedBodyFallback)}</p>
        </div>`
      : `${entry.body ? `<p class="jr-body" data-jr-body>${esc(entry.body)}</p>` : ''}
         ${entry.lines.length ? `<ul class="jr-lines" data-jr-lines>${entry.lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}`;
    return `<div class="jr-detail" data-jr-detail="${esc(entry.id)}">
      <div class="jr-back-row"><button type="button" data-jr-back>${esc(CARD_WORDS.backToList)}</button></div>
      <article class="jr-sheet jr-skin-${esc(entry.skin)}" data-jr-skin="${esc(entry.skin)}">
        ${tag}
        <div class="jr-card-top">
          <h3 class="jr-card-title">${art}<span>${esc(entry.title)}</span></h3>
          ${badgesHtml(entry)}
        </div>
        ${voice}
        ${content}
      </article>
    </div>`;
  }

  function innerHtml() {
    const h = activeHunter();
    const live = liveJournal(h.journal);
    const shelves = shelvesFor(live);
    if (!shelves.includes(view.shelf)) view.shelf = 'story';

    const openEntry = view.openId ? live.find(e => e.id === view.openId) ?? null : null;
    if (view.openId && !openEntry) view.openId = null;

    if (openEntry) return detailHtml(openEntry);

    const cardBtnHtml = entry => {
      const art = entry.art ? `<span class="jr-art" aria-hidden="true">${icon(entry.art)}</span>` : '';
      const snippet = entry.sealed
        ? (entry.openWhen ? `${CARD_WORDS.openWhenPrefix}${entry.openWhen}` : CARD_WORDS.sealedBodyFallback)
        : (entry.body || entry.lines[0] || '');
      return `<button type="button" class="jr-card-btn jr-skin-${esc(entry.skin)}${entry.state === 'landed' ? ' is-unread' : ''}" data-jr-open="${esc(entry.id)}">
        <div class="jr-card-top">
          <span class="jr-card-title">${art}<span>${esc(entry.title)}</span></span>
          ${badgesHtml(entry)}
        </div>
        ${entry.voice ? `<p class="jr-voice">${esc(entry.voice)}</p>` : ''}
        ${snippet ? `<p class="jr-snippet">${esc(snippet.slice(0, 140))}</p>` : ''}
      </button>`;
    };

    const pinned = pinnedRecap(live);
    const pinnedHtml = pinned
      ? `<div class="jr-pinned" data-jr-pinned="${esc(pinned.id)}"><p class="jr-pinned-lbl">${esc(CARD_WORDS.pinnedRecap)}</p>${cardBtnHtml(pinned)}</div>`
      : '';
    const shelfTabs = shelves.map(sh => {
      const unread = live.filter(e => shelfOfKind(e.kind) === sh && e.state === 'landed').length;
      return `<button type="button" class="jr-shelf" role="tab" aria-selected="${view.shelf === sh ? 'true' : 'false'}" data-jr-shelf="${esc(sh)}"><span>${esc(CARD_WORDS.shelves[sh])}</span>${unread > 0 ? `<span class="jr-shelf-cnt">${unread}</span>` : ''}</button>`;
    }).join('');
    const onShelfAll = live.filter(e => shelfOfKind(e.kind) === view.shelf).reverse();
    const onShelf = pinned ? onShelfAll.filter(e => e.id !== pinned.id) : onShelfAll;
    const listHtml = live.length === 0
      ? `<p class="empty" data-jr-empty>${esc(CARD_WORDS.emptyJournal)}</p>`
      : onShelfAll.length === 0
        ? `<p class="empty" data-jr-empty-shelf>${esc(CARD_WORDS.emptyShelf)}</p>`
        : onShelf.length === 0
          ? ''
          : `<ul class="jr-list">${onShelf.map(entry => `<li>${cardBtnHtml(entry)}</li>`).join('')}</ul>`;
    return `${pinnedHtml}<div class="jr-shelves" role="tablist" aria-label="Journal shelves">${shelfTabs}</div>${listHtml}`;
  }

  function renderView() {
    const inner = innerHtml();
    if (view.root) {
      const html = `<section class="win"><span class="cb"></span>
        <div class="jr-head"><h2>${esc(CARD_WORDS.journalTitle)}</h2></div>
        ${inner}
      </section>`;
      if (html !== view.html) {
        view.html = html;
        view.root.innerHTML = html;
      }
    }
    if (view.sheetOpen && view.sheetBody && inner !== view.sheetHtml) {
      view.sheetHtml = inner;
      view.sheetBody.innerHTML = inner;
    }
    if (view.drawerEl && !view.drawerEl.hidden && inner !== view.drawerHtml) {
      view.drawerHtml = inner;
      view.drawerEl.innerHTML = inner;
    }
  }

  function handleBodyClick(el, e) {
    const b = /** @type {Element | null} */ (e.target)?.closest?.('button');
    if (!b || !el.contains(b)) return;
    if (b.dataset.jrShelf) {
      const sh = oneOf(b.dataset.jrShelf, JOURNAL_SHELVES, null);
      if (sh) {
        view.shelf = sh;
        view.openId = null;
        renderView();
      }
      return;
    }
    if (b.dataset.jrOpen) {
      const cid = parseCardId(b.dataset.jrOpen);
      if (cid) openCard(cid);
      return;
    }
    if ('jrBack' in b.dataset) {
      view.openId = null;
      renderView();
    }
  }

  function ensureSheet() {
    if (view.sheet) return;
    view.sheetBackdrop = ui.h('<div class="ui-sheet-backdrop" id="journal-backdrop" hidden></div>');
    view.sheet = ui.h(`<div class="ui-sheet" id="journal-sheet" role="dialog" aria-label="${esc(CARD_WORDS.journalTitle)}" hidden>
      <header class="ui-sheet-head"><h2>${esc(CARD_WORDS.journalTitle)}</h2><span><button type="button" class="quiet" data-jr-full>Full screen</button><button type="button" class="quiet" data-jr-close aria-label="Close Journal">&times;</button></span></header>
      <div data-jr-sheet-body></div>
    </div>`);
    view.sheet.inert = true;
    view.sheetBody = view.sheet.querySelector('[data-jr-sheet-body]');
    document.body.append(view.sheetBackdrop, view.sheet);
    motion.bindSheetDrag(view.sheet, {
      handle: '.ui-sheet-head',
      enabled: () => !app.layout.desktop() && view.sheetOpen,
      onDismiss: () => setSheetOpen(false),
    });
    view.sheetBackdrop.addEventListener('pointerdown', () => setSheetOpen(false));
    view.sheet.addEventListener('click', e => {
      const b = /** @type {Element | null} */ (e.target)?.closest?.('button');
      if (!b) return;
      if ('jrClose' in b.dataset) { setSheetOpen(false); return; }
      if ('jrFull' in b.dataset) { setSheetOpen(false); app.go('journal'); return; }
      if (view.sheetBody) handleBodyClick(view.sheetBody, e);
    });
  }

  function setSheetOpen(open, trigger = null) {
    ensureSheet();
    if (!open && !view.sheetOpen) return;
    if (open) {
      ui.went();
      view.sheetTrigger = trigger || /** @type {HTMLElement | null} */ (document.querySelector('#journal-pill [data-journal-pill]'));
    }
    const wasInside = !!(view.sheet && view.sheet.contains(document.activeElement));
    view.sheetOpen = open;
    if (view.sheet) view.sheet.inert = !open;
    if (view.sheetBackdrop) view.sheetBackdrop.hidden = !open;
    ui.sheet('journal', open, () => setSheetOpen(false));
    const pill = document.querySelector('#journal-pill [data-journal-pill]');
    if (pill && !app.layout.desktop()) pill.setAttribute('aria-expanded', String(open));
    if (open && view.sheet) {
      view.sheetHtml = '';
      renderView();
      view.sheet.hidden = false;
      void motion.sheetEnter(view.sheet);
      const first = /** @type {HTMLElement | null} */ (view.sheet.querySelector('.jr-shelf[aria-selected="true"], .jr-shelf, [data-jr-close]')) || view.sheet;
      first.focus({ preventScroll: true });
    } else if (view.sheet && !view.sheet.hidden) {
      void motion.sheetLeave(view.sheet);
    }
    if (!open && wasInside) {
      const back = (view.sheetTrigger && view.sheetTrigger.isConnected ? view.sheetTrigger : null)
        || /** @type {HTMLElement | null} */ (document.querySelector('#journal-pill [data-journal-pill]'));
      if (back && back.focus) back.focus({ preventScroll: true });
    }
  }

  function openCard(cardId) {
    const h = activeHunter();
    const entry = liveJournal(h.journal).find(e => e.id === cardId);
    if (!entry) return;
    view.openId = entry.id;
    view.shelf = shelfOfKind(entry.kind);
    if (entry.state === 'landed') {
      ui.wrote(CARD_WORDS.journalTitle, store.apply('journal-read', atHunter(h.id, x => journalReadCard(x, entry.id))));
    }
    renderView();
  }

  function pickUnreadShelf() {
    const h = activeHunter();
    const firstUnread = liveJournal(h.journal).slice().reverse().find(c => c.state === 'landed');
    if (firstUnread) view.shelf = shelfOfKind(firstUnread.kind);
    view.openId = null;
  }

  document.addEventListener('click', e => {
    const t = /** @type {Element | null} */ (e.target);
    const pill = /** @type {HTMLElement | null} */ (t?.closest?.('[data-journal-pill]'));
    if (pill) {
      pickUnreadShelf();
      if (app.layout.desktop()) app.drawer.toggle('journal');
      else setSheetOpen(!view.sheetOpen, pill);
      return;
    }
    const moreBtn = /** @type {HTMLElement | null} */ (t?.closest?.('[data-journal-open]'));
    if (moreBtn) {
      pickUnreadShelf();
      setSheetOpen(true, /** @type {HTMLElement | null} */ (document.getElementById('more-btn')));
    }
  });

  app.drawer.register('journal', {
    mount(el) {
      view.drawerEl = el;
      view.drawerHtml = '';
      el.addEventListener('click', e => handleBodyClick(el, e));
    },
    update() { renderView(); },
    focus(el) {
      const first = /** @type {HTMLElement | null} */ (el.querySelector('.jr-shelf[aria-selected="true"], .jr-shelf, [data-jr-back]'));
      if (first) first.focus({ preventScroll: true });
    },
  });

  app.registerView({
    id: 'journal',
    label: CARD_WORDS.journalTitle,
    icon: '▤',
    order: 25,
    when: () => true,
    mount(el) {
      view.root = el;
      view.html = '';
      el.addEventListener('click', e => handleBodyClick(el, e));
      renderView();
    },
    update() {
      renderView();
    },
  });

  app.on('layout', () => {
    if (app.layout.desktop() && view.sheetOpen) setSheetOpen(false);
  });
  app.on('change', () => {
    renderPill();
    renderView();
  });
  app.on('sync:status', renderPill);
  renderPill();
}
