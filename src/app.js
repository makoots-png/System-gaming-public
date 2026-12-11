// app.js: bootstrap, view/panel registry, nav, hash routing, header (hunter switcher + mode pill), banners.
import { store } from './edge/store.ts';
import { updateNow } from './edge/upgrade.ts';
import { newBus } from './edge/bus.ts';
import { apiTable } from './edge/api-table.ts';
import { reported } from './edge/report.ts';
import { RULES, rules } from './edge/rules.ts';
import * as sprites from './edge/sprites.ts';
import { chooseMode, roleOf, seatOf } from './core/role.ts';
import { atSettings } from './core/save-step.ts';
import { createHunter } from './core/save.ts';
import { visibleLocalHunters } from './core/party.ts';
import { packPanels, panelDraw, panelDrawn, panelPlanFor } from './core/panel.ts';
import { isReadOnlyWhy } from './core/store-life.ts';
import { available } from './core/hunter/progress.ts';
import { compareTimes } from './core/day.ts';
import { gmWords } from './core/sync/word.ts';
import { isPackHash } from './core/pack-link.ts';
import {
  BADGE_VIEWS, FALLBACK_VIEW, MORE_ACTION_WORDS, addressOf, barCovers, barPlaces,
  defaultViewFor, deskWorkspaceActive, deskWorkspaces, drawerPlaces, moreGroupsFor, navGlyph, packDefaultView,
  parseHash, placeIcon, placeLabel, resolvePlace, tabAliasOf,
} from './core/places.ts';
import { PANEL_DEFAULTS, VIEW_DEFAULTS } from './views/app.ts';
import * as ui from './views/ui.js';
import * as editGuard from './views/edit-guard.ts';
import * as tooltip from './views/tooltip.ts';
import * as pick from './views/pick.js';
import * as find from './views/find.js';
import * as takeover from './views/takeover.js';
import * as motion from './views/motion.ts';
import * as effects from './views/effects.js';
import * as detail from './views/detail.js';
import * as odds from './views/odds-box.js';
import * as feats from './views/feats.js';
import * as maker from './views/maker.js';
import * as hunter from './views/hunter.js';
import * as quests from './views/quests.js';
import * as skills from './views/skills.js';
import * as inventory from './views/inventory.js';
import * as dice from './views/dice.js';
import * as rulesref from './views/rulesref.js';
import * as keystones from './views/keystones.js';
import * as bestiary from './views/bestiary.js';
import * as gates from './views/gates.js';
import * as map from './views/map.js';
import * as combat from './views/combat.js';
import * as shadows from './views/shadows.js';
import * as classes from './views/classes.js';
import * as ledger from './views/ledger.js';
import * as cardsGm from './views/cards-gm.js';
import * as journal from './views/journal.js';
import * as houseRules from './views/house-rules.js';
import * as gm from './views/gm.js';
import * as io from './views/io.js';
import * as sync from './edge/sync.ts';
import * as roomPill from './views/room-pill.ts';
import * as room from './views/room.js';
import * as intro from './views/intro.js';
import * as tutorialGate from './views/tutorial-gate.js';
import * as onboard from './views/onboard.js';
import * as table from './views/table.js';
import * as uses from './views/uses.js';
import * as coin from './views/coin.js';
import * as forge from './views/forge.js';
import * as loot from './views/loot.js';
import * as workshop from './views/workshop.js';
import * as stories from './views/stories.js';
import * as trade from './views/trade.js';
import * as words from './views/words.js';
import * as mapMaker from './views/map-maker.js';
import * as npcMaker from './views/npc-maker.js';
import * as custom from './views/custom.js';
import * as guild from './views/guild.js';
import * as chronicle from './views/chronicle.js';

const views = new Map();
const viewTabs = new Map();
const panels = [];
/** Runs `fn`: true when it returned, false when it threw, which is logged at `where`. */
const ran = (where, fn) => { try { fn(); return true; } catch (e) { reported(where, e); return false; } };
/**
 * What a view's, a panel's or a key's `when` says (src/core/panel.ts `PanelSaid`): a `when` that throws is a bug, logged,
 * and the view or panel shows failed.
 * @returns {import('./core/panel.ts').PanelSaid}
 */
const asked = (x, where) => { try { return x.when() ? 'yes' : 'no'; } catch (e) { reported(where, e); return 'threw'; } };
/** @type {import('./edge/api-table.ts').ApiTable<import('./core/api.ts').AppApi>} */
const apis = apiTable();
const linkRoom = () => app.api.sync.room(); // the room the link is in (src/edge/sync.ts, registered before any view draws)
const seat = () => seatOf(store.get().settings, linkRoom()); // 'alone' | 'gm' | 'player': the one answer to "where does this phone sit"
const role = () => roleOf(store.get().settings, linkRoom()); // 'gm' | 'player': the one answer to "is this phone the GM"

/** @type {import('./views/app.ts').App} */
export const app = {
  store, rules, ui, RULES, sprites,
  api: apis.api,
  ...newBus((name, e) => reported('handler:' + name, e)), // on(name, fn) and emit(name, payload), typed by src/core/events.ts
  registerView(v) { views.set(v.id, { ...VIEW_DEFAULTS, ...v }); chromeDirty(); },
  registerPanel(p) { panels.push({ ...PANEL_DEFAULTS, ...p }); },
  tab: id => activeTab(id),
  setTab(id, tabId) {
    const redirected = tabAliasOf(id, tabId);
    if (redirected) { app.open(redirected); return; }
    const v = views.get(id);
    if (!v || !v.tabs || !v.tabs.some(t => t.id === tabId)) return;
    const same = activeTab(id) === tabId;
    viewTabs.set(id, tabId);
    if (current === id) {
      currentPart = null;
      const want = addressOf({ view: id, tab: tabId });
      if (location.hash !== want) history.replaceState(history.state, '', location.pathname + location.search + want);
      if (!same) {
        if (editGuard.editModeOn()) editGuard.setEditMode(false);
        const when = said(v);
        if (when !== 'no') renderView(v, when);
      }
      renderNav();
    }
  },
  setPart(id, part) {
    if (current !== id) return;
    currentPart = part || null;
    const tab = activeTab(id);
    const want = addressOf({ view: id, ...(tab ? { tab } : {}), ...(currentPart ? { part: currentPart } : {}) });
    if (location.hash !== want) history.replaceState(history.state, '', location.pathname + location.search + want);
    renderNav();
  },
  open(placeId, opts) {
    const target = resolvePlace(placeId, role(), opts?.part);
    if (!target) return;
    if (target.action === 'shop-editor') {
      ui.went();
      void app.api.inventory.openShopEditor();
      return;
    }
    const want = addressOf(target);
    pendingJumpHash = takeJumpGesture() ? want : null;
    if (location.hash !== want) { location.hash = want; return; }
    route();
  },
  go(id) {
    const target = resolvePlace(id, role());
    const want = target && !target.action ? addressOf(target) : '#/' + id;
    pendingJumpHash = takeJumpGesture() ? want : null;
    if (location.hash !== want) { location.hash = want; return; } // its hashchange routes it
    route(); // the view shown, gone to again: a navigation all the same, so the sheets over it go (ui.went)
  },
  redraw: () => scheduleUpdate(),
  isGM: () => role() === 'gm',
  seat,
  // layout helper (B1): behaviour only, never for styling
  layout: { desktop: () => mqD.matches, wide: () => mqW.matches },
  drawer: {
    register(tab, def) { drawerTabs.set(tab, def); },
    open: tab => openDrawer(tab),
    toggle: tab => { if (drawerTab === tab) closeDrawer(true); else openDrawer(tab); },
    close: (restoreFocus = false) => closeDrawer(restoreFocus),
    active: () => drawerTab,
  },
  // keyboard registry (B5)
  keys: {
    add(def) { const d = { group: 'Global', ...def }; keyDefs.push(d); return () => { const i = keyDefs.indexOf(d); if (i >= 0) keyDefs.splice(i, 1); }; },
    list() { return live().map(({ key, label, group }) => ({ key, label, group })); },
  },
  // global Find (d7): providers are queried fresh whenever More opens, never stored or synced
  find: {
    provide: provider => find.provide(provider),
    open: (opts = {}) => {
      const ae = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
      setMoreOpen(true, ae || (mqD.matches ? $('desk-more-btn') : $('more-btn')), { focusFind: Boolean(opts.focus) });
    },
  },
};

// ── layout helper (B1): behaviour only, never for styling ──
const mqD = matchMedia('(min-width:1100px)'), mqW = matchMedia('(min-width:1500px)');
const layoutFlip = () => app.emit('layout', { desktop: mqD.matches, wide: mqW.matches });
mqD.addEventListener('change', layoutFlip); mqW.addEventListener('change', layoutFlip);

// ── keyboard registry (B5) ──
const keyDefs = [];
function live() {
  return keyDefs.filter(d => (!d.view || d.view === current) && (!d.gmOnly || role() === 'gm') && (!d.when || asked(d, 'key:' + d.key) === 'yes'));
}
document.addEventListener('keydown', e => {
  if (e.defaultPrevented || e.isComposing || e.repeat) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'Escape' && drawerTab !== null && !ui.windowOpen()) {
    e.preventDefault();
    closeDrawer(true);
    return;
  }
  const t = e.target;
  if (t && t.closest && t.closest('input,textarea,select,[contenteditable]')) return;
  if (ui.windowOpen()) return;
  const d = live().find(x => x.key === e.key); if (!d) return;
  e.preventDefault();
  ran('key:' + e.key, () => d.run(e));
});
window.hunterApp = app; // handy for verify scripts

const $ = id => document.getElementById(id);
/** What a view's or panel's `when` says this draw; one for the GM only says no on a player's phone. */
const said = def => (def.gmOnly && role() !== 'gm' ? 'no' : asked(def, 'when:' + def.id));
const avail = v => said(v) !== 'no'; // a failed one shows, drawn failed
const sortedViews = () => [...views.values()].filter(avail).sort((a, b) => a.order - b.order);
const navLabel = v => placeLabel(v.id, role());
const navIcon = v => placeIcon(v.id);
const desktopWorkspaces = () => deskWorkspaces(role()).filter(w => { const v = views.get(w.view); return v && avail(v); });

// ── desktop companion drawer (page region, >=1100px; not a WindowSheet so ui.went leaves it open across workspaces) ──
const DRAWER_FULL = drawerPlaces();
const drawerTabs = new Map();
const drawerMounted = new Set();
let drawerTab = null;

const drawerToggleFor = tab =>
  (tab === 'journal' ? document.querySelector('#journal-pill [data-journal-pill]') : tab === 'dice' ? $('dice-toggle') : $('rules-toggle'));

function syncDrawerToggles() {
  const dt = $('dice-toggle'), rt = $('rules-toggle'), jp = document.querySelector('#journal-pill [data-journal-pill]');
  const desk = mqD.matches;
  if (dt) {
    dt.setAttribute('aria-controls', desk ? 'desk-drawer' : 'dice-sheet');
    if (desk) {
      dt.setAttribute('aria-expanded', String(drawerTab === 'dice'));
      dt.setAttribute('aria-label', drawerTab === 'dice' ? 'Close dice roller' : 'Open dice roller');
    }
  }
  if (rt) {
    rt.setAttribute('aria-expanded', String(desk && drawerTab === 'rules'));
    rt.setAttribute('aria-label', desk && drawerTab === 'rules' ? 'Close rules reference' : 'Open rules reference');
  }
  if (jp && desk) jp.setAttribute('aria-expanded', String(drawerTab === 'journal'));
}

function updateDrawer() {
  if (!drawerTab) return;
  const el = $('desk-drawer');
  const pane = el && el.querySelector(`[data-drawer-pane="${drawerTab}"]`);
  const def = drawerTabs.get(drawerTab);
  if (pane && def && def.update) ran('drawer-update:' + drawerTab, () => def.update(pane));
}

function openDrawer(tab) {
  if (!mqD.matches) return;
  const el = $('desk-drawer');
  if (!el || !DRAWER_FULL[tab]) return;
  const wasOpen = drawerTab !== null;
  drawerTab = tab;
  el.hidden = false;
  el.inert = false;
  for (const b of el.querySelectorAll('[data-drawer-tab]')) {
    const on = b.dataset.drawerTab === tab;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
  }
  const full = el.querySelector('[data-full]');
  if (full) full.textContent = DRAWER_FULL[tab].label;
  for (const p of el.querySelectorAll('[data-drawer-pane]')) p.hidden = p.dataset.drawerPane !== tab;
  const pane = el.querySelector(`[data-drawer-pane="${tab}"]`);
  const def = drawerTabs.get(tab);
  if (pane && def) {
    if (!drawerMounted.has(tab)) {
      drawerMounted.add(tab);
      ran('drawer-mount:' + tab, () => def.mount(pane));
    }
    if (def.update) ran('drawer-update:' + tab, () => def.update(pane));
  }
  syncDrawerToggles();
  if (!wasOpen) window.dispatchEvent(new Event('resize'));
  if (pane && def && def.focus) ran('drawer-focus:' + tab, () => def.focus(pane));
}

function closeDrawer(restoreFocus = false) {
  if (drawerTab === null) return;
  const prev = drawerTab;
  const el = $('desk-drawer');
  const wasInside = !!(el && el.contains(document.activeElement));
  drawerTab = null;
  if (el) { el.hidden = true; el.inert = true; }
  syncDrawerToggles();
  window.dispatchEvent(new Event('resize'));
  if (restoreFocus || wasInside) {
    const back = drawerToggleFor(prev);
    if (back && back.focus && back.offsetParent !== null) back.focus({ preventScroll: true });
  }
}

{
  const el = $('desk-drawer');
  if (el) {
    el.inert = true;
    el.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.drawerTab && DRAWER_FULL[b.dataset.drawerTab]) { openDrawer(b.dataset.drawerTab); return; }
      if ('drawerClose' in b.dataset) { closeDrawer(true); return; }
      if ('full' in b.dataset && drawerTab) {
        const target = DRAWER_FULL[drawerTab].route;
        closeDrawer(false);
        app.go(target);
      }
    });
  }
}
$('rules-toggle')?.addEventListener('click', () => {
  if (mqD.matches) app.drawer.toggle('rules');
  else app.go('rules');
});

// ── routing / mounting ──
let current = null; let currentPart = null; const sections = new Map();
/** Return target after a cross-screen jump (`{ view, hash }`), drawn by the shell back bar. */
let jumpBack = null;
/** Timestamp (`performance.now()`) of a click or Find Enter inside a jump origin (#main outside #back-bar/.qg-nav, #desk-drawer, or Find), or -1. */
let jumpGestureAt = -1;
/** Exact target hash of a jump started during a jump gesture, consumed by the next `route()`. */
let pendingJumpHash = null;

const isJumpOrigin = target => target instanceof Element && !target.closest('#back-bar, .qg-nav') && !!target.closest('#main, #desk-drawer, #find-results');
const takeJumpGesture = () => {
  const ok = jumpGestureAt >= 0 && performance.now() - jumpGestureAt < 50;
  jumpGestureAt = -1;
  return ok;
};
document.addEventListener('click', e => { jumpGestureAt = isJumpOrigin(e.target) ? performance.now() : -1; }, true);
document.addEventListener('keydown', e => {
  jumpGestureAt = (e.key === 'Enter' && e.target instanceof Element && e.target.id === 'find-input') ? performance.now() : -1;
}, true);

/** Reads and strips a `#pack=` share link from `location.hash`, replacing it with a normal view route. */
function takePackHash() {
  if (!isPackHash(location.hash)) return null;
  const packHash = location.hash;
  const target = current || packDefaultView(role());
  history.replaceState(history.state, '', location.pathname + location.search + '#/' + target);
  return packHash;
}

/** Opens a stripped `#pack=` share link, or shows a short toast when the tab is read-only or stuck updating. */
function openPackLink(packHash) {
  if (updateNow().at === 'stuck') {
    ui.toast('Import', 'Reload to finish updating before opening a pack link.', { kind: 'warning' });
    return;
  }
  if (store.readOnly) {
    ui.toast('Import', 'This tab is read-only, so the pack link was not opened.', { kind: 'warning' });
    return;
  }
  ui.went();
  void app.api.share.openLink(packHash);
}

/** The active sub-tab id for view `id`, or null when `id` declares no sub-tabs. */
function activeTab(id) {
  const v = views.get(id);
  if (!v || !v.tabs || !v.tabs.length) return null;
  const cur = viewTabs.get(id);
  return cur && v.tabs.some(t => t.id === cur) ? cur : v.tabs[0].id;
}

/** Where panel `p` of view `id` is (src/core/panel.ts `PanelState`): `asked` until its box is first made. */
const panelAt = (id, p) => sections.get(id)?.pmounted.get(p.id)?.at ?? 'asked';
/** The panels of view `id` shown this draw, in order, each with what its `when` said (asked once). */
function shownPanels(id) {
  const active = activeTab(id);
  return panels.filter(p => p.view === id && (!active || !p.tab || p.tab === active)).map(p => ({ p, said: said(p) })).filter(x => panelDraw(panelAt(id, x.p), x.said).shown).sort((a, b) => a.p.order - b.p.order);
}

/**
 * Draws a view's main part or a panel whose `when` said `when` this draw: the table of src/core/panel.ts says which of
 * its calls run, and a part that fails says so in place and runs no more until a reload. The one writer of `part.at`.
 */
function drawPart(part, def, when, what) {
  const was = part.at;
  part.at = panelDrawn(was, when, call => ran(call + ':' + def.id, () => def[call] && def[call](part.el)));
  if (part.at === 'failed' && was !== 'failed') {
    part.el.innerHTML = what === null ? '<p class="empty">This panel failed to load.</p>'
      : `<section class="win"><span class="cb"></span><h2>${ui.esc(what)}</h2><p class="empty">This section failed to load. The rest of the app still works.</p></section>`;
  }
}

function ensureSection(v) {
  let s = sections.get(v.id);
  if (!s) {
    const root = ui.h(`<section class="view" id="view-${ui.esc(v.id)}" aria-label="${ui.esc(placeLabel(v.id, role()))}" hidden><div class="view-main"></div><div class="panels"></div></section>`);
    $('main').appendChild(root);
    s = { root, pbox: root.querySelector('.panels'), main: { el: root.querySelector('.view-main'), at: 'asked' }, pmounted: new Map() };
    sections.set(v.id, s);
  }
  return s;
}

/** Whether `parent` holds the exact element list `want` in order. */
const sameChildren = (parent, want) =>
  parent.children.length === want.length && want.every((el, i) => parent.children[i] === el);

/** Places view `v`'s shown panels into `s.pbox`: flat stack below desktop (or with no plan), column wrappers on desktop. */
function placePanels(s, v, want) {
  const active = activeTab(v.id);
  const plans = (active && v.tabPanels && v.tabPanels[active]) || v.panels;
  const plan = panelPlanFor(plans, { desktop: mqD.matches, wide: mqW.matches });
  const ae = document.activeElement;
  if (!plan) {
    s.pbox.classList.remove('panels-packed');
    const boxes = want.map(({ p }) => s.pmounted.get(p.id).box);
    if (!sameChildren(s.pbox, boxes)) s.pbox.replaceChildren(...boxes); // never churn DOM the user may be typing in
  } else {
    const packed = packPanels(want.map(({ p }) => p.id), plan);
    const topBoxes = packed.top.map(id => s.pmounted.get(id).box);
    const colBoxes = packed.cols.map(col => col.map(id => s.pmounted.get(id).box));
    const colsCls = `panels-cols panels-c${packed.cols.length}`;
    const existingCols = s.pbox.lastElementChild;
    const matches = s.pbox.classList.contains('panels-packed')
      && s.pbox.children.length === topBoxes.length + 1
      && topBoxes.every((b, i) => s.pbox.children[i] === b)
      && existingCols && existingCols.className === colsCls
      && existingCols.children.length === colBoxes.length
      && colBoxes.every((col, i) => sameChildren(existingCols.children[i], col));
    if (!matches) {
      const wrap = document.createElement('div');
      wrap.className = colsCls;
      for (const col of colBoxes) {
        const c = document.createElement('div');
        c.className = 'panels-col';
        c.append(...col);
        wrap.appendChild(c);
      }
      s.pbox.classList.add('panels-packed');
      s.pbox.replaceChildren(...topBoxes, wrap);
    }
  }
  if (ae && ae instanceof HTMLElement && s.pbox.contains(ae) && document.activeElement !== ae) ae.focus({ preventScroll: true });
}

/** Draws view `v`, whose `when` said `when` this draw (not no), and the panels its own draw shows. */
function renderView(v, when) {
  const s = ensureSection(v);
  const want = shownPanels(v.id);
  // a panel's box is made the first time it shows; one no longer shown leaves the page, kept for when it shows again
  for (const { p } of want) {
    if (!s.pmounted.has(p.id)) {
      const box = ui.h(`<section class="win panel" data-panel="${ui.esc(p.id)}"><span class="cb"></span>${p.title ? `<h2>${ui.esc(p.title)}</h2>` : ''}<div class="panel-body"></div></section>`);
      s.pmounted.set(p.id, { box, el: box.querySelector('.panel-body'), at: 'asked' });
    }
  }
  placePanels(s, v, want);
  drawPart(s.main, v, when, placeLabel(v.id, role()));
  for (const { p, said: w } of want) drawPart(s.pmounted.get(p.id), p, w, null);
}

function route() {
  const jumpHash = pendingJumpHash;
  pendingJumpHash = null;
  if ((store.readOnly || updateNow().at === 'stuck') && current !== null) return;
  ui.went();
  const parsed = parseHash(location.hash);
  let id = parsed ? parsed.view : defaultViewFor(role()); // with no #/ view in the address a GM opens on Table, a player on Sheet
  let tab = parsed ? parsed.tab : null;
  let part = parsed ? parsed.part : null;
  if (parsed && parsed.aliased) {
    const want = addressOf({ view: id, ...(tab ? { tab } : {}), ...(part ? { part } : {}) });
    history.replaceState(history.state, '', location.pathname + location.search + want);
  }
  let v = views.get(id), when = v ? said(v) : 'no';
  if (when === 'no') {
    id = FALLBACK_VIEW;
    tab = null;
    part = null;
    v = views.get(id);
    if (!v) return;
    when = said(v);
  }
  const prevTab = activeTab(id);
  if (tab && v.tabs && v.tabs.some(t => t.id === tab)) viewTabs.set(id, tab);
  const from = current;
  const fromTab = from ? activeTab(from) : null;
  const isJump = jumpHash !== null && location.hash === jumpHash;
  if (from === id && prevTab !== activeTab(id) && editGuard.editModeOn()) editGuard.setEditMode(false);
  if (from && from !== id) {
    const o = sections.get(from);
    if (o) o.root.hidden = true;
    const r = role();
    const bar = barPlaces(r);
    const toBar = bar.some(p => p.target.view === id);
    const sameBarSlot = bar.some(p => barCovers(p, from) && barCovers(p, id));
    const returned = jumpBack !== null && jumpBack.view === id;
    if (!isJump || toBar || sameBarSlot || returned) {
      jumpBack = null;
    } else {
      jumpBack = { view: from, hash: addressOf({ view: from, ...(fromTab ? { tab: fromTab } : {}) }) };
    }
  } else if (!isJump) {
    jumpBack = null;
  }
  current = id;
  currentPart = part;
  // shown before it is drawn: a view that measures itself as it draws (the map's frame) measures nothing while hidden
  const s = ensureSection(v);
  s.root.hidden = false;
  renderView(v, when);
  if (from !== id) { window.scrollTo(0, 0); app.emit('view', { id, from }); }
  if (drawerTab !== null && DRAWER_FULL[drawerTab]?.route === id) closeDrawer(false);
  renderBackBar();
  renderNav();
  syncDrawerToggles();
  if (part) {
    if (v.openPart) ran('openPart:' + v.id, () => v.openPart(part, s.main.el));
    else {
      const panelEl = s.root.querySelector(`[data-panel="${CSS.escape(part)}"]`);
      if (panelEl instanceof HTMLElement) panelEl.scrollIntoView({ block: 'start' });
    }
  }
}
addEventListener('hashchange', () => {
  const packHash = takePackHash();
  if (packHash) { openPackLink(packHash); return; }
  if (location.hash && !location.hash.startsWith('#/')) return; // invite links and other non-#/ hashes are ignored by the router
  route();
});

// ── chrome: nav, header, banners, jump back bar ──
const backBar = ui.h('<nav id="back-bar" class="back-bar" aria-label="Back" hidden><button type="button" class="quiet back-btn" data-back-go><span class="back-arr" aria-hidden="true">\u2190</span><span class="back-lbl" data-back-lbl></span></button></nav>');
$('main').prepend(backBar);
backBar.addEventListener('click', e => {
  const btn = e.target.closest('[data-back-go]');
  if (!btn || !jumpBack) return;
  const target = jumpBack;
  jumpBack = null;
  pendingJumpHash = null;
  if (location.hash !== target.hash) location.hash = target.hash;
  else route();
});

function renderBackBar() {
  const r = role();
  if (jumpBack) {
    const bv = views.get(jumpBack.view);
    if (!bv || !avail(bv) || jumpBack.view === current || barPlaces(r).some(p => p.target.view === current)) {
      jumpBack = null;
    }
  }
  if (!jumpBack) {
    backBar.hidden = true;
    return;
  }
  const label = `Back to ${placeLabel(jumpBack.view, r)}`;
  const lblEl = backBar.querySelector('[data-back-lbl]');
  if (lblEl && lblEl.textContent !== label) lblEl.textContent = label;
  backBar.hidden = false;
}

let navSig = '';
let navBadgeSig = '';
let moreOpen = false;
let moreTrigger = null;
const moreBackdrop = ui.h('<div class="ui-sheet-backdrop" id="more-backdrop" hidden></div>');
const moreSheet = ui.h('<div class="ui-sheet" id="more-sheet" role="dialog" aria-label="More" hidden><header class="ui-sheet-head"><h2>More</h2><button type="button" class="quiet" data-more-close aria-label="Close More menu">&times;</button></header><div class="find-bar" role="search" data-find-bar><label class="sr-only" for="find-input">Find</label><input type="search" id="find-input" class="find-input" data-find-input maxlength="60" autocomplete="off" spellcheck="false" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="find-results"><button type="button" class="quiet find-clear" data-find-clear hidden>Clear</button></div><div class="more-scroll" data-more-scroll><p class="find-status" data-find-status role="status" aria-live="polite" hidden></p><ul class="plain find-results" id="find-results" data-find-results role="listbox" hidden></ul><div class="more-groups" data-more-body></div></div></div>');
moreSheet.inert = true;
document.body.append(moreBackdrop, moreSheet);
find.mountFind(moreSheet, {
  esc: ui.esc,
  role,
  openPlace: id => app.open(id),
  isViewAvail: id => { const v = views.get(id); return !!v && avail(v); },
  closeMore: () => setMoreOpen(false),
});
motion.installTouchPress();
motion.bindSheetDrag(moreSheet, {
  handle: '.ui-sheet-head',
  enabled: () => !mqD.matches && moreOpen,
  onDismiss: () => setMoreOpen(false),
});

function moreGroups() {
  const r = role(), gm = r === 'gm';
  const desk = mqD.matches;
  const groups = moreGroupsFor(r, desk).map(g => {
    const items = [];
    for (const p of g.places) {
      const v = views.get(p.target.view);
      if (!v || !avail(v)) continue;
      if (p.isView && p.target.view === 'journal' && !desk) {
        items.push({ kind: 'action', action: 'journal', icon: placeIcon(p.id), label: placeLabel(p.id, r), active: current === p.target.view });
        continue;
      }
      const active = p.gmAction && gm
        ? false
        : p.isTab
          ? current === p.target.view && activeTab(p.target.view) === p.target.tab
          : p.target.part
            ? current === p.target.view && currentPart === p.target.part
            : current === p.target.view;
      items.push({
        kind: 'place',
        placeId: p.id,
        routeId: p.isView ? p.target.view : null,
        icon: placeIcon(p.id),
        label: placeLabel(p.id, r),
        active,
        wide: !!p.moreWide,
      });
    }
    if (g.id === 'phone') {
      if (seat() === 'alone') items.push({ kind: 'action', action: 'mode', icon: placeIcon(gm ? 'status' : 'gm'), label: gm ? MORE_ACTION_WORDS.toPlayer : MORE_ACTION_WORDS.toGm, wide: true });
      items.push({ kind: 'action', action: 'quickstart', icon: '?', label: MORE_ACTION_WORDS.quickstart, wide: true });
      if (matchMedia('(hover:hover)').matches) items.push({ kind: 'action', action: 'keys', icon: navGlyph('⌨'), label: MORE_ACTION_WORDS.keys, wide: true });
    }
    return { id: g.id, title: g.title, items };
  });
  return groups.filter(g => g.items.length > 0);
}

function renderMoreSheet() {
  const body = moreSheet.querySelector('[data-more-body]');
  body.innerHTML = moreGroups().map(g => `<section class="more-grp" data-more-group="${ui.esc(g.id)}"><h3>${ui.esc(g.title)}</h3><div class="more-grid">${g.items.map(it =>
    it.kind === 'place'
      ? `<button type="button" class="more-item${it.wide ? ' wide' : ''}" data-more-place="${ui.esc(it.placeId)}"${it.routeId ? ` data-more-route="${ui.esc(it.routeId)}"` : ''}${it.active ? ' aria-current="page"' : ''}><span class="ni" aria-hidden="true">${ui.esc(it.icon)}</span><span class="nl">${ui.esc(it.label)}</span></button>`
      : `<button type="button" class="more-item${it.wide ? ' wide' : ''}" data-more-action="${ui.esc(it.action)}"${it.action === 'journal' ? ' data-journal-open' : ''}><span class="ni" aria-hidden="true">${ui.esc(it.icon)}</span><span class="nl">${ui.esc(it.label)}</span></button>`
  ).join('')}</div></section>`).join('');
}

function syncMoreExpanded() {
  for (const id of ['more-btn', 'desk-more-btn']) {
    const btn = $(id);
    if (btn) btn.setAttribute('aria-expanded', String(moreOpen));
  }
}

function setMoreOpen(open, trigger = null, opts = {}) {
  if (!open && !moreOpen) return;
  if (open) {
    ui.went();
    moreTrigger = trigger || $('more-btn');
    renderMoreSheet();
  }
  const wasInside = moreSheet.contains(document.activeElement);
  moreOpen = open;
  moreSheet.inert = !open;
  moreBackdrop.hidden = !open;
  ui.sheet('more', open, () => setMoreOpen(false));
  const from = mqD.matches ? 'drop' : 'bottom';
  if (open) {
    moreSheet.hidden = false;
    void motion.sheetEnter(moreSheet, { from });
  } else if (!moreSheet.hidden) {
    void motion.sheetLeave(moreSheet, { from });
  }
  syncMoreExpanded();
  if (open) {
    const isTouch = matchMedia('(pointer:coarse)').matches || !matchMedia('(hover:hover)').matches;
    const focusFind = Boolean(opts.focusFind) || (mqD.matches && !isTouch);
    find.onMoreOpen({ focus: focusFind });
    if (!focusFind) {
      const first = moreSheet.querySelector('button.more-item') || moreSheet.querySelector('[data-more-close]') || moreSheet;
      if (first && first.focus) first.focus({ preventScroll: true });
    }
  } else {
    find.onMoreClose();
    if (wasInside) {
      const back = (moreTrigger && moreTrigger.isConnected ? moreTrigger : null) || $('more-btn');
      if (back && back.focus) back.focus({ preventScroll: true });
    }
  }
}

ui.onBackdropDismiss(moreBackdrop, () => setMoreOpen(false));
moreSheet.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if ('moreClose' in b.dataset) { setMoreOpen(false); return; }
  if (b.dataset.morePlace) {
    const target = b.dataset.morePlace;
    setMoreOpen(false);
    app.open(target);
    return;
  }
  if (b.dataset.moreAction === 'mode') {
    setMoreOpen(false);
    void switchMode();
    return;
  }
  if (b.dataset.moreAction === 'quickstart') {
    setMoreOpen(false);
    if (app.api.onboard) app.api.onboard.quickstart();
    return;
  }
  if (b.dataset.moreAction === 'keys') {
    setMoreOpen(false);
    showKeys();
  }
});

function navBadges() {
  /** @type {Record<string, { kind: string; text: string; sr: string }>} */
  const out = {};
  const s = store.get(), r = role(), at = seat();
  if (r === 'gm') {
    const seen = store.prefs().usesSeen;
    const uses = s.log.filter(l => l.kind === 'use' && compareTimes(l.at, seen) > 0).length;
    const code = linkRoom();
    const words = code ? gmWords(s, code).filter(w => w.state.is !== 'answered').length : 0;
    const total = uses + words;
    if (total > 0) out.gm = { kind: 'wait', text: total > 99 ? '99+' : String(total), sr: `${total} waiting` };
  } else {
    const pts = available(store.active(), rules());
    if (pts > 0) out.status = { kind: 'pts', text: pts > 99 ? '99+' : String(pts), sr: `${pts} ability ${pts === 1 ? 'point' : 'points'} to spend` };
    if (at === 'player') {
      const e = app.api.sync.doc('fight');
      if (e && e.ended === false && e.active) {
        const keys = s.hunters.map(h => app.api.sync.myKey(h.id)).filter(Boolean);
        const mine = row => !!row && !!row.key && keys.includes(row.key);
        if (e.dodge && e.rows.some(row => row.id === e.dodge.who && mine(row))) {
          out.combat = { kind: 'dodge', text: '', sr: 'Dodge now' };
        } else if (!e.dodge && e.rows.some(row => row.id === e.currentId && mine(row))) {
          out.combat = { kind: 'turn', text: '', sr: 'Your turn' };
        }
      }
    }
  }
  return out;
}

function renderNavBadges(force = false) {
  const b = navBadges();
  const sig = BADGE_VIEWS.map(k => (b[k] ? `${k}:${b[k].kind}:${b[k].text}` : '')).join('|');
  if (!force && sig === navBadgeSig) return;
  navBadgeSig = sig;
  for (const nav of [$('nav-top'), $('nav-bottom')]) {
    if (!nav) continue;
    for (const a of nav.querySelectorAll('a.tab[href^="#/"]')) {
      const parsed = parseHash(a.getAttribute('href') || '');
      const id = parsed && !parsed.part ? parsed.view : '';
      const info = b[id] || null;
      const badge = a.querySelector('[data-nav-badge]');
      const sr = a.querySelector('[data-nav-sr]');
      if (badge) {
        badge.hidden = !info;
        badge.dataset.navBadge = info ? info.kind : '';
        badge.textContent = info ? info.text : '';
      }
      if (sr) sr.textContent = info ? `, ${info.sr}` : '';
    }
  }
}

function renderNav() {
  const vs = sortedViews();
  const ws = desktopWorkspaces();
  const sig = vs.map(v => v.id).join() + '|' + ws.map(w => w.id).join() + '|' + current + '|' + (currentPart || '') + '|' + role();
  if (sig === navSig) { renderNavBadges(); return; }
  navSig = sig;
  $('nav-top').innerHTML = ws.map((w, i) => `<a class="tab" title="${ui.esc(w.label)} (${i + 1})" href="${ui.esc(addressOf(w.target))}" ${deskWorkspaceActive(ws, w, current, currentPart) ? 'aria-current="page"' : ''}><span class="ni" aria-hidden="true">${ui.esc(w.icon)}</span><span class="nl">${ui.esc(w.label)}</span><span class="nav-badge" data-nav-badge hidden aria-hidden="true"></span><span class="sr-only" data-nav-sr></span></a>`).join('');
  const subEl = $('nav-sub');
  if (subEl) {
    const activeWs = ws.find(w => w.sub && deskWorkspaceActive(ws, w, current, currentPart));
    const subItems = activeWs ? activeWs.sub.filter(s => { const v = views.get(s.id); return v && avail(v); }) : [];
    if (subItems.length > 1) {
      subEl.hidden = false;
      subEl.innerHTML = subItems.map(s => `<a href="#/${ui.esc(s.id)}" class="qg-link" ${s.id === current ? 'aria-current="page"' : ''}>${ui.esc(s.label)}</a>`).join('');
    } else {
      subEl.hidden = true;
      subEl.innerHTML = '';
    }
  }
  const bar = barPlaces(role()).map(p => ({ p, v: vs.find(v => v.id === p.target.view) })).filter(x => !!x.v);
  const moreActive = !bar.some(({ p }) => barCovers(p, current));
  const bottom = $('nav-bottom'), lit = () => bottom.querySelector('.tab[aria-current=page], .tab.on'), shown = bottom.offsetParent !== null;
  const prevMoreBtn = $('more-btn');
  const moreFocused = prevMoreBtn !== null && document.activeElement === prevMoreBtn;
  const was = shown && lit() ? lit().getBoundingClientRect() : null;
  const bottomLink = ({ p, v }) => `<a class="tab" href="${ui.esc(addressOf(p.target))}" ${barCovers(p, current) ? 'aria-current="page"' : ''}><span class="ni" aria-hidden="true">${ui.esc(navIcon(v))}</span><span class="nl">${ui.esc(navLabel(v))}</span><span class="nav-badge" data-nav-badge hidden aria-hidden="true"></span><span class="sr-only" data-nav-sr></span></a>`;
  bottom.innerHTML = bar.map(bottomLink).join('') +
    `<button type="button" class="tab more${moreActive ? ' on' : ''}" id="more-btn" aria-haspopup="dialog" aria-controls="more-sheet" aria-expanded="${moreOpen}"><span class="ni" aria-hidden="true">≡</span><span class="nl">More</span></button>`;
  if (moreFocused) {
    const nextMoreBtn = $('more-btn');
    if (nextMoreBtn) nextMoreBtn.focus({ preventScroll: true });
  }
  renderNavBadges(true);
  const now = was && lit();
  if (now) motion.travel(was, now.getBoundingClientRect(), getComputedStyle(bottom).flexDirection === 'column' ? 'left' : 'top');
  if (moreOpen) renderMoreSheet();
}
document.addEventListener('click', e => {
  const b = e.target.closest('#more-btn, #desk-more-btn');
  if (b) { setMoreOpen(!moreOpen, b); return; }
  if (moreOpen && e.target.closest('#nav-bottom a[href="#/dice"], [data-journal-pill]')) setMoreOpen(false);
});

let hdrSig = '';
function renderHeader() {
  const s = store.get(), hs = s.hunters, act = store.active();
  const at = seat(), gm = role() === 'gm', inRoom = at !== 'alone';
  const hasRemotes = at === 'gm' && app.api.sync.remoteSheets().length > 0;
  const shown = visibleLocalHunters(hs, { hasRemotes, R: rules() });
  const chip = $('hunter-chip'), sel = $('hunter-sel');
  if (chip) chip.hidden = hasRemotes && shown.length === 0;
  const shownIds = new Set(shown.map(h => h.id));
  const list = hs.filter(h => h.id === act.id || shownIds.has(h.id));
  const picked = act;
  const sig = list.map(h => h.id + h.name).join('|');
  if (sig !== hdrSig) {
    hdrSig = sig;
    sel.innerHTML = list.map(h => `<option value="${ui.esc(h.id)}">${ui.esc(h.name)}</option>`).join('') + '<option value="__new">+ New hunter</option>';
  }
  if (picked && sel.value !== picked.id) sel.value = picked.id;
  const rankEl = $('hunter-rank');
  if (rankEl && picked) {
    const rk = picked.rank || 'E';
    if (rankEl.textContent !== rk) rankEl.textContent = rk;
    const cls = `hc-rank rank-${rk}`;
    if (rankEl.className !== cls) rankEl.className = cls;
  }
  const pill = $('mode-pill');
  const pillFocused = document.activeElement === pill;
  pill.hidden = at === 'player';
  if (pill.textContent !== (gm ? 'GM' : 'PLAYER')) pill.textContent = gm ? 'GM' : 'PLAYER'; // a write of the same text still lays the header out again
  pill.classList.toggle('gm', gm);
  pill.setAttribute('aria-label', inRoom ? `Role in this room: ${gm ? 'GM' : 'Player'}. Tap to see why` : `Mode: ${gm ? 'GM' : 'Player'}. Tap to switch to ${gm ? 'Player' : 'GM'} mode`);
  if (pillFocused && pill.offsetParent === null) {
    const moreBtn = $('more-btn');
    const hunterSel = $('hunter-sel');
    const fallback = (moreBtn && moreBtn.offsetParent !== null) ? moreBtn
      : (hunterSel && hunterSel.offsetParent !== null) ? hunterSel
        : $('main');
    if (fallback) fallback.focus({ preventScroll: true });
  }
  document.body.dataset.mode = role();
  // banners (read-only causes are shown in the blocking takeover window instead)
  const notes = store.notices().filter(n => !isReadOnlyWhy(n.id)); const bs = JSON.stringify(notes);
  if (bs !== $('banners').dataset.sig) {
    $('banners').dataset.sig = bs;
    $('banners').innerHTML = notes.map(n => `<div class="banner" role="alert">${ui.esc(n.text)}</div>`).join('');
  }
}

$('hunter-sel').addEventListener('change', async e => {
  const sel = e.target;
  if (sel.value === '__new') {
    const name = await ui.promptText({ title: 'New hunter', label: 'Hunter name', value: '' });
    // a hunter not added leaves the select on the active one
    if (!name || !ui.wrote('System', store.apply('new-hunter', d => createHunter(d, name, app.rules(), new Date()).save))) sel.value = store.active().id;
    return;
  }
  // a hunter not switched to (a refusal sync.switchTo told, or a Cancel in a room) leaves the select on the active one
  if (!(await app.api.sync.switchTo(sel.value))) sel.value = store.active().id;
});

const ROLE_IN_ROOM = { gm: 'You are the GM of this room.', player: 'You are a player in this room. Whoever created the room is the GM.' };
async function switchMode() {
  // in a room the role comes from the room (core/role.ts): the pill explains it and changes nothing
  const at = seat();
  if (at !== 'alone') { ui.system({ tag: '! System', title: at === 'gm' ? 'GM' : 'Player', body: ROLE_IN_ROOM[at], actions: [{ label: 'Understood', value: null, primary: true }] }); return; }
  const toGM = role() !== 'gm';
  const ok = await ui.confirm({ title: toGM ? 'Switch to GM mode?' : 'Switch to Player mode?',
    body: toGM ? 'In GM mode, you can grant XP, edit stats freely, and use GM tools on this device.' : 'In Player mode, GM tools and direct XP grants are hidden.', confirmLabel: toGM ? 'Enter GM mode' : 'Enter Player mode' });
  if (ok) ui.wrote('System', store.apply('mode', atSettings(x => chooseMode(x, toGM ? 'gm' : 'player')))); // alone, the phone chooses
}
$('mode-pill').addEventListener('click', switchMode);

document.querySelector('.skip-link').addEventListener('click', e => { e.preventDefault(); $('main').focus(); }); // a '#main' hash would trip the router

// Global keys: ? overlay and 1-5 workspace switching
app.keys.add({ key: '?', label: 'Show this keyboard list', group: 'Global', run: () => showKeys() });
for (let n = 1; n <= 5; n++) app.keys.add({ key: String(n), label: 'Go to workspace ' + n, group: 'Global', when: () => !!desktopWorkspaces()[n - 1], run: () => app.open(desktopWorkspaces()[n - 1].id) });
function showKeys() {
  const rows = app.keys.list();
  const digits = rows.filter(r => /^[1-9]$/.test(r.key));
  const rest = rows.filter(r => !/^[1-9]$/.test(r.key));
  if (digits.length) rest.splice(rest.findIndex(r => r.key === '?') + 1, 0, { key: digits.length > 1 ? `1\u2013${digits.length}` : '1', label: 'Switch to tab by number', group: 'Global' });
  const groups = [...new Set(rest.map(r => r.group))];
  const html = groups.map(g => `<div class="lbl kbd-grp">${ui.esc(g)}</div><ul class="kbd-list">${rest.filter(r => r.group === g).map(r => `<li><kbd>${ui.esc(r.key)}</kbd><span class="kl">${ui.esc(r.label)}</span></li>`).join('')}</ul>`).join('');
  ui.system({ tag: '! System', title: 'KEYBOARD', size: 'form', html,
    actions: [{ label: MORE_ACTION_WORDS.quickstart, value: 'qs' }, { label: 'Close', value: null, cancel: true, primary: true }] })
    .then(v => { if (v === 'qs' && app.api.onboard && app.api.onboard.quickstart) app.api.onboard.quickstart(); });
}

function chromeDirty() { navSig = ''; scheduleUpdate(); }

// ── update loop: after any store change, refresh chrome + visible view (rAF-batched) ──
let pending = false;
function scheduleUpdate() {
  if (pending) return; pending = true;
  requestAnimationFrame(() => {
    pending = false;
    renderHeader();
    const v = views.get(current), when = v ? said(v) : 'no';
    if (when === 'no') return route();
    renderBackBar();
    renderView(v, when); renderNav(); updateDrawer(); syncDrawerToggles();
  });
}
store.subscribe(p => { app.emit('change', p); scheduleUpdate(); });
// a player's rules follow the room's build doc and synced catalog (src/edge/rules.ts), which change with no save change: redraw when they move
let ruled = rules();
const rulesMoved = () => { const R = rules(); if (R !== ruled) { ruled = R; scheduleUpdate(); } };
app.on('sync:docs', () => { rulesMoved(); renderNavBadges(); });
app.on('sync:sheets', () => renderHeader());
app.on('sync:status', () => { rulesMoved(); renderHeader(); renderNavBadges(); });
app.on('sync:catalog', () => { ruled = rules(); scheduleUpdate(); });
app.on('layout', () => {
  if (moreOpen) setMoreOpen(false);
  if (!mqD.matches && drawerTab !== null) closeDrawer(false);
  syncDrawerToggles();
  const v = views.get(current), s = v && sections.get(v.id);
  if (!v || !s || (!v.panels && !v.tabPanels)) return;
  const want = shownPanels(v.id);
  if (want.every(({ p }) => s.pmounted.has(p.id))) placePanels(s, v, want);
  else scheduleUpdate();
});

// ── boot ──
// Registration order is load order: a module's register may read the api of a module listed before it (a read of one
// listed after it throws, src/edge/api-table.ts). A register that throws is logged and the rest still register.
const MODULES = { takeover, editGuard, tooltip, pick, find, effects, detail, odds, maker, guild, hunter, quests, skills, inventory, trade, dice, rulesref, keystones, sync, roomPill, bestiary, gates, map, combat, shadows, stories, classes, cardsGm, journal, ledger, houseRules, gm, io, room, intro, tutorialGate, onboard, table, uses, coin, forge, loot, mapMaker, npcMaker, workshop, custom, chronicle, feats, words };
for (const [name, mod] of Object.entries(MODULES)) {
  ran('register:' + name, () => mod.register(app));
}
apis.booted();
const bootPackHash = takePackHash();
renderHeader();
route();
app.emit('ready');
if (bootPackHash) openPackLink(bootPackHash);
