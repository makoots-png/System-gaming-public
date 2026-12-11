// inventory.js (U05): inventory, equipment, gold, shop and loot tables. Publishes app.api.inventory.
import { BONUS_KEYS, BONUS_LABELS, RANKS, rules } from '../edge/rules.ts';
import { ITEM_TYPES, SLOTS } from '../core/save.ts';
import { oneOf } from '../core/one-of.ts';
import { haystack, matches, tokens } from '../core/find.ts';
import { gateKeyConfirmText, itemOps, itemSource } from '../core/effects.ts';
import { builtInItems, DEFAULT_SHOP_IDS, lootPool, SLOT_LABELS, valueOf, WEAR_LIMIT, weightOf } from '../core/registry/items.ts';
import { adhocGrant, grantDefs, itemDefDataOf, refGrant, resolveDef, resolveGrant } from '../core/registry/item-book.ts';
import { heardStep } from '../core/item-refs.ts';
import { catalogOfItemDefId, isBuiltInItemId, isCustomItemDefId, parseItemDefId } from '../core/ids.ts';
import { itemAbilityId } from '../core/registry/abilities.ts';
import { itemIcon } from '../core/registry/icon-defaults.ts';
import { icon, sprite } from './icons.ts';
import { enter, flash } from './motion.ts';
import { placeIcon } from '../core/places.ts';
import { BAG_EDIT_WORDS, BORROW_WORDS, GEAR_WORDS, SHOP_CLOSED, SHOP_STOCK_WORDS, addGold, bagEdit, bagOf, borrowConfirm, buy, buyPlan, buyWords, detachItem, editItem, equip, handLockedBy, heldItem, inShop, putItem, removeItem, sell, sellable, sellPrice as sellPriceOf, sellTotal, shopCreditLine, shopOpen, shopToggled, stackOf, unequip, wearMove, wearPlan, withShop, wornCount, wornOf, writeShopItem } from '../core/hunter/inventory.ts';
import { CRYSTAL_BUYERS, CRYSTAL_WORDS, addCrystal, buyerRate, buyerStatus, defaultBuyer, sellCrystalStep, sellPlan } from '../core/hunter/crystal.ts';
import { stepTime } from '../core/day.ts';
import { fitted } from '../core/hunter/sheet.ts';
import { debtLine } from '../core/hunter/revive-standing.ts';
import { USE_WORDS, spendItem, tooLowOf, usable, usableKey, useDice, useItem, useWords } from '../core/hunter/use.ts';
import { hallLocksRevive } from '../core/ledger-types.ts';
import { atHunter, both, isRefused, refuse } from '../core/save-step.ts';
import { cryptoRandom, rollSettle } from '../edge/roll.ts';
import { rollLoot } from '../core/gates/spawn.ts';
import { keyCeiling } from '../core/gates/solo.ts';
import { postNews, reportWords } from '../core/sync/connection.ts';

/** The Bag's tabs: its items, the offers to and from its hunter and the party stash (both trade.js), the shop. */
const BAG_TABS = ['items', 'offers', 'stash', 'shop'];
/** The Shop's rank filter choices: All plus every hunter rank (view-only, no save field). */
const SHOP_RANKS = ['all', ...RANKS];
/** The Shop's type filter choices (view-only, no save field). */
const SHOP_KINDS = ['all', 'gear', 'consumable', 'key'];
const shopKindMatch = (t, kind) => kind === 'all' || (kind === 'consumable' ? t.type === 'consumable' : kind === 'key' ? t.type === 'key' : t.type === 'weapon' || t.type === 'armor' || t.type === 'accessory');
/** Filter chips in the GM's Stock shop editor (view-only, lives in the open dialog). */
const SHOP_EDIT_FILTERS = [['all', 'All'], ['stocked', 'In shop'], ['custom', 'Workshop'], ['gear', 'Gear'], ['consumable', 'Consumables'], ['key', 'Keys']];
const SHOP_EDIT_FILTER_IDS = SHOP_EDIT_FILTERS.map(([k]) => k);
const cap = s => s[0].toUpperCase() + s.slice(1);


const sellPrice = i => sellPriceOf(i, rules());
const bonusText = b => BONUS_KEYS.filter(k => b?.[k]).map(k => `${b[k] > 0 ? '+' : ''}${b[k]} ${BONUS_LABELS[k]}`).join(', ');
const itemHay = (it, R) => {
  const rank = R.rarities[it.rar] ? R.rarities[it.rar].rank : '';
  return haystack(it.name, it.rar, rank ? `rank ${rank}` : '', it.type, it.slot ? (SLOT_LABELS[it.slot] || it.slot) : '', it.desc, bonusText(it.bonus));
};

/** @param {import('./app.ts').App} app */
export function register(app) {
  const { store, ui } = app;
  const { esc, fmt } = ui;
  sprite();

  /** Whether hunter `hid` is in a fight: inventory.ts refuses every change of what is worn there (`TABLE`). */
  const inFight = hid => app.api.loadouts.inFight(hid);
  /**
   * Whether `event` on item `itemId` is refused now (inventory.ts `wearMove`), after the toast that says why: the Bag asks
   * before it opens a confirm or the item maker, so a worn item in a fight is refused at the tap.
   */
  const wearRefused = (h, itemId, event) => {
    const to = wearMove(h, itemId, event, inFight(h.id), rules());
    if (!isRefused(to)) return false;
    ui.wrote('System', to, GEAR_WORDS);
    return true;
  };

  // ── the rules are src/core/hunter/inventory.ts; each write is store.apply of one of them ──
  const shopList = () => (app.seat() === 'player' ? app.api.sync.catalogShop() : store.get().shop) ?? [...DEFAULT_SHOP_IDS];
  /** The shop's items as they read now, each with its id. */
  const shopItems = () => shopList().map(defId => ({ ...resolveGrant(refGrant(defId), rules()), defId }));
  /**
   * A change to one hunter's bag. What is worn is on the sheet, and taking a worn thing away (selling it, removing it,
   * using up the last) lowers its maxima as unequipping does, so HP, mana and fatigue are fitted after every change,
   * and `heardStep` prunes any heard custom def no longer named by the save.
   */
  const onBag = (hid, why, step) => store.apply(why, s => {
    const at = atHunter(hid, both(step, x => fitted(x, rules())))(s);
    return isRefused(at) ? at : heardStep(at);
  });
  /** A grant put in hunter `hid`'s bag, the def it carries heard (item-refs.ts `heardStep`), in one write. */
  const putGrant = (hid, why, g, id) => store.apply(why, s => {
    const at = atHunter(hid, both(x => putItem(x, g, id, rules()), x => fitted(x, rules())))(s);
    return isRefused(at) ? at : heardStep(at, grantDefs([g]));
  });

  /**
   * A consumable used by a hunter whose HP, mana and fatigue a fight holds (`hunter.fightOf`) is the item's ability
   * (src/core/registry/abilities.ts `itemAbility`), never a write to the sheet beside the fight. On this phone's fight the
   * hunter's card uses it (`combat.useItem`, a target asked for when it goes to another); on a player's phone it is a
   * `cast` on the hunter's turn. Either way it leaves the bag in the write where the fight takes it (fight-save.ts
   * `itemSpent`; on a player's phone the room's `spent`), so a use the fight refuses costs nothing. Answers whether the
   * use went to the fight.
   * @param {{ at: 'row'; cid: string } | { at: 'gm' }} at
   */
  function useInFight(h, it, at) {
    if (at.at === 'gm') { void throwOnTable(h, it); return true; }
    if (app.api.combat.useItem(h.id, it.id)) return true;
    if (!app.api.combat.isActive()) ui.toast('System', `Use ${it.name} once the fight has started.`, { kind: 'warning' });
    else ui.toast('System', `${it.name} was not in ${h.name}'s bag when the fight began.`, { kind: 'warning' });
    return false;
  }
  /**
   * A consumable whose effects go to another, out of a fight: one leaves the bag and what it does is said for the GM to
   * rule on (app.api.uses), in one write. The user is not touched.
   */
  function useOnOther(h, it, ops) {
    const said = app.api.effects.describeItem(it, ops).join(', '), R = rules();
    const w = app.api.uses.told(h.id, 'item-use', x => spendItem(x, it.id, R), { what: 'item', name: it.name, text: [it.desc, said].filter(Boolean).join(' · '), target: 'other', tell: !!it.tell });
    if (!ui.wrote('System', w, useWords(it.name))) return false;
    ui.toast('System', `${it.name} used.${said ? ` On the target: ${said}.` : ''}${w.sent ? ` ${reportWords(app.api.sync.conn())}` : ''}`);
    return true;
  }
  /**
   * A player's item used in the GM's fight: the `cast` is posted through the turn's hold as a use from the bag (nothing
   * sent while the turn waits on a command), and the item stays in the bag until the GM's fight takes it.
   */
  async function throwOnTable(h, it) {
    const p = await app.api.uses.cast(h.id, itemAbilityId(it.id), undefined, 'bag');
    if (p && p.ok) ui.toast('System', postNews(p, app.api.sync.conn()) === 'sent' ? `${it.name}: sent to the GM.` : `${it.name}: saved. The GM will get it once the room server confirms it.`);
  }
  /** Consumable `it` used by hunter `h` on itself outside a fight: its ops, the item spent and the report, in one write. */
  function useOnSelf(h, it, ops) {
    const R = rules(), hallLocked = hallLocksRevive(app.api.sync.doc('ledger'));
    const rolls = useDice(ops, itemSource(it).tier).map(d => rollSettle(d)), u = useItem(h, it.id, rolls, R, { hallLocked });
    if (isRefused(u)) { ui.toast('System', USE_WORDS[u.why](it.name, tooLowOf(it, h, R)), { kind: 'warning' }); return false; }
    const said = u.lines.join(', ');
    const w = app.api.uses.told(h.id, 'item-use', x => { const y = useItem(x, it.id, rolls, R, { hallLocked }); return isRefused(y) ? y : y.hunter; },
      it.tell ? { what: 'item', name: it.name, text: [it.desc, said].filter(Boolean).join(' · '), target: 'self', tell: true } : null);
    if (!ui.wrote('System', w, useWords(it.name, tooLowOf(it, h, R)))) return false;
    ui.toast('System', `${it.name} used: ${said}.`);
    return true;
  }

  /** The one GM shop stock editor: searchable checklist of Workshop and built-in items, with New item at the top. */
  function openShopEditor() {
    if (!app.isGM()) return Promise.resolve();
    return new Promise(resolve => {
      const trigger = document.activeElement;
      const uid = 'sh' + Math.random().toString(36).slice(2, 7);
      const state = { filter: 'all', sig: '' };
      const el = ui.h(`<div class="overlay sys-overlay show shoped-ov">
        <div class="sys-window dlg-plain shoped-win dlg-wide" role="dialog" aria-modal="true" aria-labelledby="${uid}-t">
          <div class="shoped-head">
            <div class="shoped-head-main">
              <h2 class="n-big shoped-title" id="${uid}-t">Stock shop</h2>
              <p class="shoped-sub" data-sh-count role="status" aria-live="polite"></p>
            </div>
            <button type="button" class="quiet" data-sh-done>Done</button>
          </div>
          <div class="shoped-top-acts">
            <button type="button" class="primary" data-shop-new>New item</button>
            <button type="button" class="quiet" data-sh-reset hidden>Reset to default</button>
          </div>
          <div class="shoped-search" role="search">
            <input type="text" data-sh-q maxlength="60" placeholder="Search by name, rarity, or type" aria-label="Search items" autocomplete="off" spellcheck="false">
            <button type="button" class="quiet shoped-q-clear" data-sh-clear hidden>Clear</button>
          </div>
          <div class="shoped-chips seg" role="group" aria-label="Filter shop items">${SHOP_EDIT_FILTERS.map(([k, l]) =>
            `<button type="button" data-sh-filter="${k}" aria-pressed="${k === 'all'}">${esc(l)}</button>`).join('')}</div>
          <div class="shoped-list" data-sh-list><div data-sh-rows></div></div>
        </div></div>`);
      const win = el.firstElementChild;
      const countEl = el.querySelector('[data-sh-count]');
      const resetBtn = el.querySelector('[data-sh-reset]');
      const qInput = el.querySelector('[data-sh-q]');
      const clearBtn = el.querySelector('[data-sh-clear]');
      const listEl = el.querySelector('[data-sh-list]');
      const rowsEl = el.querySelector('[data-sh-rows]');

      const entryOf = (defId, source, stockedSet, R, own) => {
        const it = resolveGrant(refGrant(defId), R);
        const price = valueOf(it, R);
        const meta = metaLine(it);
        const editable = isBuiltInItemId(defId) || (!!own && catalogOfItemDefId(defId) === own);
        const hay = itemHay(it, R);
        return { defId, source, it, price, meta, editable, stocked: stockedSet.has(defId), hay };
      };
      const rowHtml = e => `<li class="shoped-row${e.stocked ? ' on' : ''}" data-sh-item="${esc(e.defId)}">
        <label class="shoped-row-lbl">
          <input type="checkbox" data-shop-toggle="${esc(e.defId)}"${e.stocked ? ' checked' : ''}>
          <span class="shoped-row-body">
            <span class="shoped-row-top">${pic(e.it)}<span class="shoped-nm">${esc(e.it.name)}</span><span class="shoped-price">${fmt(e.price)} g</span></span>
            <span class="shoped-row-sub">${chip(e.it.rar)}${e.meta ? `<span class="shoped-meta">${e.meta}</span>` : ''}</span>
          </span>
        </label>
        ${e.editable ? `<button type="button" class="quiet shoped-edit" data-shop-item-edit="${esc(e.defId)}" aria-label="Edit ${esc(e.it.name)}">Edit</button>` : ''}
      </li>`;

      const render = () => {
        const s = store.get(), R = rules(), own = s.library.catalogId;
        const stockedList = shopList(), stockedSet = new Set(stockedList);
        const total = stockedSet.size, isDefault = s.shop === null;
        countEl.textContent = `${total} ${total === 1 ? 'item' : 'items'} in shop${isDefault ? ' (default)' : ''}`;
        resetBtn.hidden = isDefault;
        const qRaw = qInput.value.trim();
        clearBtn.hidden = !qRaw;
        const ts = tokens(qRaw);
        const matchEntry = e => {
          if (state.filter === 'stocked' && !e.stocked) return false;
          if (state.filter === 'custom' && e.source !== 'custom') return false;
          if ((state.filter === 'gear' || state.filter === 'consumable' || state.filter === 'key') && !shopKindMatch(e.it, state.filter)) return false;
          return matches(ts, e.hay);
        };
        const customIds = Object.keys(s.library.items).flatMap(k => { const id = parseItemDefId(k); return id && isCustomItemDefId(id) ? [id] : []; });
        const builtIds = builtInItems(R).map(i => i.defId);
        const known = new Set([...customIds, ...builtIds]);
        const extraIds = stockedList.filter(id => !known.has(id));
        const groups = [
          { key: 'custom', head: 'Workshop items', items: customIds.map(id => entryOf(id, 'custom', stockedSet, R, own)).filter(matchEntry) },
          { key: 'builtin', head: 'Built-in items', items: builtIds.map(id => entryOf(id, 'builtin', stockedSet, R, own)).filter(matchEntry) },
          { key: 'extra', head: 'Other stocked items', items: extraIds.map(id => entryOf(id, 'extra', stockedSet, R, own)).filter(matchEntry) },
        ].filter(g => g.items.length > 0);
        const sig = `${state.filter}|${qRaw}|${groups.map(g => `${g.key}:${g.items.map(e => `${e.defId}=${e.it.name}=${e.it.rar}=${e.price}=${e.meta}`).join(',')}`).join(';')}`;
        if (sig === state.sig && rowsEl.children.length > 0) {
          for (const input of rowsEl.querySelectorAll('input[data-shop-toggle]')) {
            const defId = parseItemDefId(input.dataset.shopToggle);
            const on = !!defId && stockedSet.has(defId);
            if (input.checked !== on) input.checked = on;
            const li = input.closest('.shoped-row');
            if (li) li.classList.toggle('on', on);
          }
          return;
        }
        const prevScroll = listEl.scrollTop;
        state.sig = sig;
        if (!groups.length) {
          const msg = qRaw ? `No items match "${qRaw}".`
            : state.filter === 'stocked' ? 'The shop is empty. Switch to All to add items.'
              : state.filter === 'custom' ? 'No Workshop items yet. Tap New item to create one.'
                : 'No items match this filter.';
          rowsEl.innerHTML = `<p class="shoped-empty">${esc(msg)}</p>${qRaw ? '<div class="shoped-empty-acts"><button type="button" data-sh-clear>Clear search</button></div>' : ''}`;
        } else {
          rowsEl.innerHTML = groups.map(g => `<section data-sh-group="${g.key}"><h3 class="shoped-h">${esc(g.head)} (${g.items.length})</h3><ul class="shoped-rows">${g.items.map(rowHtml).join('')}</ul></section>`).join('');
        }
        listEl.scrollTop = prevScroll;
      };

      const unsub = store.subscribe(() => render());
      const done = () => {
        unsub();
        ui.closeWindow(me);
        if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
        resolve(undefined);
      };
      const me = ui.openWindow('shelf', () => { document.body.appendChild(el); return { root: el, win }; }, e => {
        if (e.key === 'Escape') {
          e.preventDefault(); e.stopPropagation();
          if (document.activeElement === qInput && qInput.value) {
            qInput.value = '';
            render();
            return;
          }
          done();
          return;
        }
        if (e.key === 'Tab') ui.trapTab(e, win);
      });

      qInput.addEventListener('input', () => render());
      el.addEventListener('change', e => {
        const input = e.target && e.target.closest && e.target.closest('input[data-shop-toggle]');
        if (!input) return;
        const defId = parseItemDefId(input.dataset.shopToggle);
        if (!defId) return;
        const w = store.apply('shop-edit', s => shopToggled(s, defId));
        if (!ui.wrote('Shop', w, SHOP_STOCK_WORDS)) input.checked = inShop(store.get(), defId);
      });
      el.addEventListener('click', async e => {
        if (e.target === el) { done(); return; }
        const btn = e.target.closest('button'); if (!btn) return;
        if (btn.hasAttribute('data-sh-done')) { done(); return; }
        if (btn.hasAttribute('data-sh-clear')) {
          qInput.value = '';
          qInput.focus({ preventScroll: true });
          render();
          return;
        }
        if (btn.dataset.shFilter !== undefined) {
          state.filter = oneOf(btn.dataset.shFilter, SHOP_EDIT_FILTER_IDS, 'all');
          for (const c of el.querySelectorAll('[data-sh-filter]')) c.setAttribute('aria-pressed', String(c === btn));
          listEl.scrollTop = 0;
          render();
          return;
        }
        if (btn.hasAttribute('data-shop-new')) {
          const g = await app.api.loot.ref({});
          if (g && g.kind === 'ref') {
            const w = store.apply('shop-edit', s => (inShop(s, g.defId) ? s : shopToggled(s, g.defId)));
            if (ui.wrote('Shop', w, SHOP_STOCK_WORDS)) {
              const added = resolveGrant(refGrant(g.defId), rules());
              ui.toast('Shop', `${added.name} added to the shop.`);
            }
          }
          return;
        }
        if (btn.hasAttribute('data-sh-reset')) {
          if (await ui.confirm({ title: 'Reset shop?', body: 'Restore the default shop list.', danger: true, confirmLabel: 'Reset shop' })) {
            if (ui.wrote('Shop', store.apply('shop-edit', s => withShop(s, null)))) {
              ui.toast('Shop', 'Shop reset to default.');
            }
          }
          return;
        }
        if (btn.dataset.shopItemEdit !== undefined) {
          const defId = parseItemDefId(btn.dataset.shopItemEdit);
          if (!defId) return;
          const it = resolveGrant(refGrant(defId), rules());
          await app.api.loot.edit(defId, it);
        }
      });

      render();
      void enter(win);
      void enter(el, 'fade');
      el.querySelector('[data-sh-done]').focus();
    });
  }

  const api = app.api.inventory = {
    shop: () => shopItems(),
    openShopEditor: () => openShopEditor(),
    openTab(nextTab) {
      const next = oneOf(nextTab, BAG_TABS, 'items');
      if (reveal && reveal.done) { reveal = null; return; }
      if (next === 'shop' && tab !== 'shop') {
        const R = rules(), want = oneOf(store.active()?.rank, RANKS, 'E');
        shopRank = shopItems().some(it => R.rarities[it.rar]?.rank === want) ? want : 'all';
      }
      tab = next;
      const panel = document.querySelector('#view-status [data-panel="inventory"]');
      const body = panel?.querySelector('.panel-body');
      if (body instanceof HTMLElement) renderInvBody(body);
      if (panel instanceof HTMLElement && (!app.layout.desktop() || panel.getBoundingClientRect().top > window.innerHeight * 0.5)) {
        panel.scrollIntoView({ block: 'start' });
      }
    },
    bag: h => bagOf(h, rules()),
    worn: h => wornOf(h, rules()),
    grant: g => resolveGrant(g, rules()),
    choices: () => ({
      builtIn: builtInItems(rules()).map(i => ({ defId: i.defId, name: i.name })),
      library: Object.keys(store.get().library.items).flatMap(k => { const id = parseItemDefId(k); return id && isCustomItemDefId(id) ? [{ defId: id, name: store.get().library.items[id].name }] : []; }),
    }),
    addItem(hid, g) {
      const h = store.hunter(hid); if (!h || !g) return null;
      const into = stackOf(h, g, rules()), id = into ? into.id : store.id('i');
      if (!ui.wrote('System', putGrant(hid, 'item-add', g, id))) return null;
      return heldItem(store.hunter(hid), id, rules());
    },
    addGold(hid, n) { ui.wrote('System', onBag(hid, 'gold', x => addGold(x, n))); },
    addCrystal(hid, n) { ui.wrote('System', onBag(hid, 'crystal', x => addCrystal(x, n))); },
    rollLoot: (rank, { boss = false, share = 1 } = {}) => rollLoot(rules(), rank, { boss, share }, lootPool(rules()), cryptoRandom)
      .map(d => (d.kind === 'item' ? { kind: 'item', item: refGrant(d.item.defId) } : d)),
    equip(hid, itemId) {
      const h = store.hunter(hid), it = h ? heldItem(h, itemId, rules()) : null;
      if (!it || !it.slot) return false;
      const splitId = it.qty > 1 ? store.id('i') : it.id;
      return ui.wrote('System', onBag(hid, 'equip', x => equip(x, itemId, splitId, inFight(hid), rules())), GEAR_WORDS);
    },
    unequip(hid, slot) { ui.wrote('System', onBag(hid, 'unequip', x => unequip(x, slot, inFight(hid), rules())), GEAR_WORDS); },
    use(hid, itemId) {
      const h = store.hunter(hid);
      const it = h ? usable(h, itemId, rules()) : null;
      if (!it) return false;
      // an item that revives is never the fight's: a dead hunter's row stays in the fight until it ends (use.ts)
      if (it.revive && hallLocksRevive(app.api.sync.doc('ledger'))) return useOnSelf(h, it, itemOps(it, 'use'));
      if (it.revive && app.api.hunter.fightOf({ hid })) { ui.toast('System', USE_WORDS.fight(it.name), { kind: 'warning' }); return false; }
      if (it.revive) return useOnSelf(h, it, itemOps(it, 'use'));
      const ops = itemOps(it, 'use'), at = ops.length ? app.api.hunter.fightOf({ hid }) : null;
      if (at) return useInFight(h, it, at);
      if (it.target === 'other' && ops.length) return useOnOther(h, it, ops);
      return useOnSelf(h, it, ops);
    },
    buy(hid, defId) {
      const h = store.hunter(hid);
      if (!h) return refuse('no-hunter');
      if (!shopList().includes(defId)) return refuse('no-item');
      const R = rules(), def = isCustomItemDefId(defId) ? resolveDef(defId, R) : null;
      const g = def ? { ...refGrant(defId), def } : refGrant(defId);
      const into = stackOf(h, g, R), id = into ? into.id : store.id('i');
      return store.apply('buy', s => {
        const at = atHunter(hid, both(x => buy(x, g, id, R), x => fitted(x, R)))(s);
        return isRefused(at) ? at : heardStep(at, grantDefs([g]));
      });
    },
    sell(hid, itemId, n = 1) {
      const h = store.hunter(hid), it = h ? heldItem(h, itemId, rules()) : null;
      if (!it) return 0;
      const got = sellTotal(it, n, rules());
      return ui.wrote('System', onBag(hid, 'sell', x => sell(x, itemId, n, rules(), inFight(hid))), GEAR_WORDS) ? got : 0;
    },
  };

  // ── UI ──
  ui.css('inventory', `
.inv-gold{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:10px}
.inv-gold .g{font-family:var(--font-mono);font-size:20px;color:var(--gold);font-variant-numeric:tabular-nums}
.inv-gold .c{font-family:var(--font-mono);font-size:20px;color:var(--cyan);font-variant-numeric:tabular-nums}
.inv-gold-acts{display:flex;gap:6px;flex-wrap:wrap;margin-left:auto}
.cx-form{display:flex;flex-direction:column;gap:10px;text-align:left}
.cx-quick{display:flex;gap:6px;flex-wrap:wrap}
.cx-buyers{display:flex;flex-direction:column;gap:6px}
.cx-buyer{display:flex;align-items:flex-start;gap:8px;border:1px solid var(--border-1);border-radius:var(--radius-2);background:var(--surf-2);padding:8px 10px;cursor:pointer}
.cx-buyer.off{opacity:.65;cursor:not-allowed}
.cx-buyer input{margin-top:3px;flex:0 0 auto}
.cx-buyer .cx-bmain{display:flex;flex-direction:column;gap:2px;min-width:0}
.cx-buyer .cx-btop{font-weight:600;display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.cx-buyer .cx-tag{font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);border:1px solid var(--line);padding:1px 5px}
.cx-buyer .cx-bnote{font-size:13px;color:var(--cyan-dim)}
.cx-preview{margin:0;font-size:14px;color:var(--ice)}
.cx-preview.bad{color:#ff8a96}
.inv-tabs{margin-bottom:10px}
.inv-search{display:flex;align-items:center;gap:6px;margin-bottom:8px}
.inv-search input{flex:1 1 auto;min-width:0;min-height:var(--ctl-h)}
.inv-q-clear{flex:0 0 auto;min-width:var(--ctl-h);min-height:var(--ctl-h)}
.inv-rank-wrap{display:flex;flex-direction:column;gap:4px;margin-bottom:8px}
.inv-ranks.seg{display:grid;grid-template-columns:repeat(7,minmax(var(--ctl-h),1fr));gap:4px}
.inv-ranks.seg>button{min-width:var(--ctl-h);min-height:var(--ctl-h);padding:0 6px}
.inv-bar{display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap;margin-bottom:10px}
.inv-add-bar{margin:10px 0 0}
.inv-add-bar button{min-height:var(--ctl-h)}
button.inv-eq-tog{display:inline-flex;align-items:center;justify-content:center;width:100%;min-height:var(--ctl-h);margin:8px 0 0;border:1px dashed var(--border-2);color:var(--cyan-dim)}
button.inv-eq-tog[hidden]{display:none}
.inv-empty-acts{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}
.inv-empty-acts button{min-height:var(--ctl-h);min-width:var(--ctl-h)}
ul.inv-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:10px;align-items:stretch}
.inv-grid>.empty{grid-column:1/-1}
.inv-card{border:1px solid var(--border-1);border-radius:var(--radius-2);background:var(--surf-2);padding:10px;display:flex;flex-direction:column;gap:6px;min-width:0}
.inv-card:has(.dt){grid-column:1/-1}
.inv-card .top{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.inv-card .inv-ic{--ic:var(--icon-bag);flex:0 0 auto}
.inv-card .i-name{flex:1 1 80px;min-width:0;overflow-wrap:anywhere;font-weight:600}
.inv-card button.i-name{min-height:var(--ctl-h);border:0;background:none;padding:0;text-align:left;color:inherit;font:inherit;font-weight:600}
.inv-card .meta{font-size:13px;color:var(--cyan-dim);overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.inv-card:has(.dt) .meta{display:block;-webkit-line-clamp:unset;overflow:visible}
.inv-slots{display:flex;flex-direction:column;gap:8px}
.inv-card .acts{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:auto}
.inv-card .acts button{min-height:var(--ctl-h)}
.inv-card .acts [data-act="more"]{margin-left:auto}
.inv-card .acts button.eq-blocked{opacity:.65}
.inv-card.eq{border-color:var(--border-2)}
.inv-qty{font-family:var(--font-mono);font-size:13px;color:var(--ice);font-variant-numeric:tabular-nums}
@media (max-width:720px){
  .inv-ranks.seg{grid-template-columns:repeat(4,minmax(0,1fr))}
  .inv-ranks.seg>.inv-rank-all{grid-column:span 2}
  .inv-bar .field{flex:1 1 130px}
  ul.inv-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
  .inv-card{padding:8px}
  .inv-card button.i-name{min-width:var(--ctl-h)}
  .inv-card .acts{gap:8px}
  .inv-card .acts button{padding:4px 8px;letter-spacing:.02em;min-width:var(--ctl-h);min-height:var(--ctl-h);max-width:100%}
  .inv-card .acts button:not(.icon-btn){flex:1 0 auto}
}
@media (min-width:1100px){
  ul.inv-grid{grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px}
}
@media (min-width:1500px){
  ul.inv-grid{grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px}
}
.eq-cap{margin:0 0 8px;font-family:var(--font-mono);font-size:13px;letter-spacing:.06em;color:var(--cyan-dim);font-variant-numeric:tabular-nums}
.eq-cap.full{color:var(--gold)}
.eq-slot{display:flex;align-items:center;gap:8px;flex-wrap:wrap;border:1px solid var(--border-1);border-radius:var(--radius-2);background:var(--surf-2);padding:8px 12px}
.eq-slot.locked{border-style:dashed;opacity:.85}
.eq-slot .sl{flex:0 0 82px;font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:var(--cyan-dim)}
.eq-slot .nm{flex:1 1 130px;min-width:0;overflow-wrap:anywhere}
.eq-slot .nm.none{color:var(--muted);font-style:italic}
.eq-empty-tog{display:none}
@media (max-width:720px){
  .inv-slots[data-show-empty="0"] .eq-slot.eq-empty{display:none}
  .inv-slots:empty{display:none}
  button.eq-empty-tog{display:inline-flex;align-items:center;justify-content:center;width:100%;min-height:44px;margin:8px 0 0;border:1px dashed var(--border-2);color:var(--cyan-dim)}
  button.eq-empty-tog[hidden]{display:none}
}
.shoped-ov{align-items:stretch}
.shoped-win.sys-window{display:flex;flex-direction:column;overflow:visible;text-align:left;padding:14px 14px 0;height:calc(100dvh - 32px - var(--sat) - var(--sab));max-height:calc(100dvh - 32px - var(--sat) - var(--sab));margin:auto}
.shoped-head{display:flex;align-items:flex-start;gap:10px;flex:0 0 auto}
.shoped-head-main{flex:1 1 auto;min-width:0}
.shoped-win .n-big.shoped-title{font-size:20px;margin:0;overflow-wrap:anywhere}
.shoped-sub{margin:2px 0 0;font-size:13px;color:var(--cyan-dim);font-variant-numeric:tabular-nums}
.shoped-head button,.shoped-top-acts button,.shoped-q-clear{min-height:var(--ctl-h);flex:0 0 auto}
.shoped-top-acts{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:10px 0 8px;flex:0 0 auto}
.shoped-search{display:flex;align-items:center;gap:6px;flex:0 0 auto;margin-bottom:6px}
.shoped-search input{flex:1 1 auto;min-width:0;min-height:var(--ctl-h)}
.shoped-q-clear{min-width:var(--ctl-h)}
.shoped-chips.seg{flex:0 0 auto;flex-wrap:nowrap;overflow-x:auto;overscroll-behavior-x:contain;gap:6px;padding:2px 0 8px;scrollbar-width:thin}
.shoped-chips.seg>button{flex:0 0 auto;min-height:var(--ctl-h);white-space:nowrap;padding:0 12px}
.shoped-list{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;padding:0 2px 14px;border-top:1px solid var(--line)}
.shoped-h{font-size:12px;letter-spacing:.16em;text-transform:uppercase;color:var(--cyan-dim);margin:12px 0 6px}
.shoped-rows{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.shoped-row{display:flex;flex-wrap:nowrap;align-items:stretch;gap:4px;border:1px solid var(--border-1);border-radius:var(--radius-2);background:var(--surf-2);min-width:0}
.shoped-row.on{border-color:var(--border-2)}
.shoped-row-lbl{flex:1 1 auto;min-width:0;min-height:var(--ctl-h);display:flex;align-items:center;gap:10px;padding:8px 8px 8px 10px;cursor:pointer}
.shoped-row-lbl input{width:20px;height:20px;margin:0;flex:0 0 auto;accent-color:var(--cyan)}
.shoped-row-body{flex:1 1 auto;min-width:0;display:flex;flex-direction:column;gap:3px}
.shoped-row-top{display:flex;align-items:center;gap:6px;min-width:0}
.shoped-row-top .inv-ic{--ic:var(--icon-bag);flex:0 0 auto}
.shoped-nm{flex:1 1 auto;min-width:0;font-weight:600;color:var(--ice);overflow-wrap:anywhere}
.shoped-price{flex:0 0 auto;font-family:var(--font-mono);font-size:13px;color:var(--gold);font-variant-numeric:tabular-nums;white-space:nowrap}
.shoped-row-sub{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}
.shoped-meta{font-size:13px;color:var(--cyan-dim);overflow-wrap:anywhere}
.shoped-edit{flex:0 0 auto;align-self:center;min-height:var(--ctl-h);min-width:var(--ctl-h);padding:0 10px;margin-right:2px}
.shoped-empty{margin:14px 0 8px;font-size:14px;color:var(--muted)}
.shoped-empty-acts{display:flex;gap:8px;flex-wrap:wrap}
.shoped-empty-acts button{min-height:var(--ctl-h)}
@media (min-width:1100px){
  .shoped-win.sys-window{overflow:hidden;padding:18px 20px 0;height:calc(100vh - 48px);height:calc(100dvh - 48px);max-height:calc(100vh - 48px);max-height:calc(100dvh - 48px)}
  .shoped-chips.seg{flex-wrap:wrap;overflow-x:visible}
  .shoped-rows{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
}
`);

  const chip = r => `<span class="rar rar-${esc(r)}">${esc(r)}</span>`;
  /** An item's picture (icon-defaults.ts `itemIcon`) in its rarity's colour, at the start of its line. */
  const pic = i => icon(itemIcon(i), `inv-ic rar-${esc(i.rar)}`);
  const metaLine = i => [i.type, i.key ? `Rank ${i.key.rank} gate` : '', i.slot ? `slot: ${SLOT_LABELS[i.slot] || i.slot}` : '', i.twoHanded ? 'two-handed' : '', i.finesse ? 'finesse' : '', i.dice ? `${i.dice}${i.attack ? ` ${i.attack}` : ''}` : '', bonusText(i.bonus),
    weightOf(i) ? `weight ${weightOf(i)}` : '', i.armor ? `armor ${i.armor}` : '', i.resist ? `resist ${i.resist}` : ''].filter(Boolean).map(esc).join(' · ');
  /** An item's name, which opens what it does and its description (app.api.detail) under its line. */
  const nameBtn = (list, key, i) => `<button type="button" class="i-name"${app.api.detail.control(list, key)}>${esc(i.name)}</button>`;
  /** What item `i` does, opened under its line; with `h`, the hunter whose bag holds it, its amounts say what they come to on `h`. */
  const itemDetail = (list, key, i, h) => app.api.detail.panel(list, key, () => ({ kind: 'item', item: i, hunter: h }));

  // Equipment panel
  app.registerPanel({
    view: 'status', id: 'equipment', tab: 'gear', order: 40, title: 'Gear',
    mount(el) {
      el.dataset.showEmpty = '0';
      el.innerHTML = '<p class="eq-cap" data-eqcap></p><div class="inv-slots" data-slots data-show-empty="0"></div><button type="button" class="eq-empty-tog quiet" data-eq-empty-tog aria-expanded="false" hidden></button><p class="empty" data-eqsum></p>';
      el.addEventListener('click', e => {
        const tog = e.target.closest('[data-eq-empty-tog]');
        if (tog) {
          el.dataset.showEmpty = el.dataset.showEmpty === '1' ? '0' : '1';
          app.redraw();
          return;
        }
        const b = e.target.closest('[data-unequip]'); if (b) api.unequip(store.active().id, oneOf(b.dataset.unequip, SLOTS, null));
      });
    },
    update(el) {
      const h = store.active(), R = rules(), count = wornCount(h, R), full = count >= WEAR_LIMIT, blocker = handLockedBy(h, R), bag = bagOf(h, R), worn = wornOf(h, R);
      const capEl = el.querySelector('[data-eqcap]');
      capEl.textContent = `Equipped: ${count} of ${WEAR_LIMIT}`;
      capEl.classList.toggle('full', full);
      let emptyCount = 0;
      const slotsEl = el.querySelector('[data-slots]');
      const showEmpty = el.dataset.showEmpty === '1';
      slotsEl.dataset.showEmpty = showEmpty ? '1' : '0';
      slotsEl.innerHTML = SLOTS.map(s => {
        const it = bag.find(i => i.id === worn[s]);
        if (!it && s === 'offhand' && blocker) {
          return `<div class="eq-slot locked" data-slot="offhand"><span class="sl">${esc(SLOT_LABELS[s])}</span>
            <span class="nm none">Held by ${esc(blocker.name)} (2H)</span>
            <button type="button" data-unequip="weapon" aria-label="Unequip ${esc(blocker.name)}">Unequip</button></div>`;
        }
        if (!it) emptyCount++;
        return `<div class="eq-slot${it ? '' : ' eq-empty'}" data-slot="${esc(s)}"><span class="sl">${esc(SLOT_LABELS[s] || s)}</span>
          ${it ? `<span class="nm">${esc(it.name)}<br><span class="meta note">${metaLine(it)}</span></span>${it.twoHanded ? '<span class="inv-qty">2H</span>' : ''}${chip(it.rar)}
            <button type="button" data-unequip="${esc(s)}" aria-label="Unequip ${esc(it.name)}">Unequip</button>` : `<span class="nm none">${full ? `Full (${WEAR_LIMIT} of ${WEAR_LIMIT})` : 'Empty'}</span>`}</div>`;
      }).join('');
      const tog = el.querySelector('[data-eq-empty-tog]');
      tog.hidden = emptyCount === 0;
      tog.setAttribute('aria-expanded', String(showEmpty));
      tog.textContent = `${showEmpty ? 'Hide' : 'Show'} ${emptyCount} empty ${emptyCount === 1 ? 'slot' : 'slots'}`;
      const { sheet } = app.api.hunter.sheet(h);
      el.querySelector('[data-eqsum]').textContent = `Gear weight ${fmt(sheet.weight)} of ${fmt(sheet.carry)} carry · Armor ${fmt(sheet.armor)} · Resist ${fmt(sheet.resist)}`;
    },
  });

  // Inventory panel (Items | Offers | Stash | Shop)
  let tab = 'items';
  let shopRank = 'all';
  let reveal = null;
  app.registerPanel({
    view: 'status', id: 'inventory', tab: 'gear', order: 41, title: 'Bag',
    mount(el) {
      el.dataset.showEquipped = '0';
      el.innerHTML = `
        <div class="inv-gold"><span class="lbl">Gold</span><span class="g" data-gold>0</span><span class="inv-gold-acts"><button type="button" data-give-gold>Give gold</button><button type="button" class="gm-only" data-gold-adj hidden>Adjust gold</button></span></div>
        <div class="inv-gold inv-crystal"><span class="lbl">${esc(CRYSTAL_WORDS.label)}</span><span class="c" data-crystal>0</span><span class="inv-gold-acts"><button type="button" data-sell-crystal hidden>${esc(CRYSTAL_WORDS.sellButton)}</button><button type="button" class="gm-only" data-crystal-adj hidden>${esc(CRYSTAL_WORDS.adjustButton)}</button></span></div>
        <p class="note" data-debt hidden></p>
        <div class="inv-tabs seg" role="tablist" aria-label="Bag sections">
          <button type="button" role="tab" data-tab="items" aria-selected="true">Items</button>
          <button type="button" role="tab" data-tab="offers" aria-selected="false">Offers</button>
          <button type="button" role="tab" data-tab="stash" aria-selected="false">Stash</button>
          <button type="button" role="tab" data-tab="shop" aria-selected="false">Shop</button>
        </div>
        <div data-pane="items">
          <div class="inv-search" role="search">
            <input type="text" name="bag-q" maxlength="60" placeholder="Search bag by name, rarity, or type" aria-label="Search bag items" autocomplete="off" spellcheck="false">
            <button type="button" class="quiet inv-q-clear" data-bag-clear hidden>Clear</button>
          </div>
          <div class="inv-bar">${ui.field('Filter by type', `<select name="filter"><option value="all">All types</option>${ITEM_TYPES.map(t => `<option value="${t}">${cap(t)}</option>`).join('')}</select>`)}</div>
          <ul class="plain inv-grid" data-list></ul>
          <button type="button" class="inv-eq-tog quiet" data-bag-eq-tog aria-expanded="false" hidden></button>
          <div class="inv-bar inv-add-bar"><button type="button" class="primary" data-additem>New item</button></div>
        </div>
        <div data-pane="offers" hidden><div data-offers></div></div>
        <div data-pane="stash" hidden><div data-stash></div></div>
        <div data-pane="shop" hidden>
          <div class="inv-search" role="search">
            <input type="text" name="shop-q" maxlength="60" placeholder="Search shop by name, rarity, or type" aria-label="Search shop items" autocomplete="off" spellcheck="false">
            <button type="button" class="quiet inv-q-clear" data-shop-clear hidden>Clear</button>
          </div>
          <div class="inv-rank-wrap">
            <span class="lbl">Filter by rank</span>
            <div class="inv-ranks seg" role="group" aria-label="Filter by rank">
              <button type="button" class="inv-rank-all" data-shop-rank="all" aria-label="All ranks" aria-pressed="false">All</button>
              ${RANKS.map(r => `<button type="button" data-shop-rank="${r}" aria-label="Rank ${r}" aria-pressed="false">${r}</button>`).join('')}
            </div>
          </div>
          <div class="inv-bar">
            ${ui.field('Filter by type', '<select name="shop-kind"><option value="all">All</option><option value="gear">Gear</option><option value="consumable">Consumables</option><option value="key">Keys</option></select>')}
            <button type="button" class="gm-only" data-shop-add hidden>Stock shop</button>
          </div>
          <p class="empty" role="note" data-shop-closed hidden></p>
          <p class="note" data-shop-credit hidden></p>
          <ul class="plain inv-grid" data-shoplist></ul>
        </div>`;
      const $q = s => el.querySelector(s);
      /** Where this phone stands for the Bag's Edit (inventory.ts `bagEdit`). */
      const seat = () => app.seat();
      /**
       * A new item for the active hunter's bag: a player in a room makes its own (ad hoc, kept with the line); alone or
       * the GM, a custom item of this campaign's catalog, so every copy follows its edits.
       */
      const newBagItem = async () => {
        const hid = store.active().id;
        if (seat() === 'player') { const it = await app.api.loot.item({ library: false }); if (it) api.addItem(hid, adhocGrant(itemDefDataOf(it), it.qty)); return; }
        const g = await app.api.loot.ref({}); if (g) api.addItem(hid, g);
      };
      /** The Bag's Edit of line `i` (resolved) of hunter `h`, by `bagEdit`: the def for every copy, or the player's own item. */
      const editLine = async (h, i) => {
        const line = h.items.find(x => x.id === i.id); if (!line) return;
        const how = bagEdit(line, seat(), store.get().library.catalogId);
        if (how === 'none') return;
        if (how === 'adhoc') {
          const it = await app.api.loot.item({ initial: i, library: false });
          if (it) ui.wrote('System', onBag(h.id, 'item-edit', x => editItem(x, i.id, itemDefDataOf(it), inFight(h.id), rules())), GEAR_WORDS);
          return;
        }
        const W = BAG_EDIT_WORDS;
        const pick = await ui.system({ tag: '! Item', title: W.title, body: W.body(i.name), actions: [{ label: W.every, value: 'every', primary: true }, { label: W.separate, value: 'separate' }, { label: W.cancel, value: false, cancel: true }] });
        if (pick === 'every') await app.api.loot.edit(line.defId, i, line);
        else if (pick === 'separate') {
          const g = await app.api.loot.ref({ initial: { ...i, name: i.name } });
          if (g && g.kind === 'ref') ui.wrote('System', onBag(h.id, 'item-edit', x => detachItem(x, i.id, g.defId, inFight(h.id), rules(), seat(), store.get().library.catalogId)), GEAR_WORDS);
        }
      };
      /** The GM's shop item: its own custom item edited for every copy; a built-in or another table's item made into one of this campaign's in its place. */
      const editShop = async t => {
        const own = store.get().library.catalogId;
        if (own && catalogOfItemDefId(t.defId) === own) { await app.api.loot.edit(t.defId, t); return; }
        const g = await app.api.loot.ref({ initial: t });
        if (g && g.kind === 'ref') ui.wrote('System', store.apply('shop-edit', s => writeShopItem(s, t.defId, g.defId)));
      };

      const setTab = t => {
        if (t === 'shop' && tab !== 'shop') {
          const R = rules(), want = oneOf(store.active()?.rank, RANKS, 'E');
          shopRank = shopItems().some(it => R.rarities[it.rar]?.rank === want) ? want : 'all';
        }
        tab = t;
        el.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === t)));
        el.querySelectorAll('[data-pane]').forEach(p => { p.hidden = p.dataset.pane !== t; });
        renderInvBody(el);
        app.setPart('status', t === 'shop' ? 'shop' : null);
      };
      app.api.detail.wire(el, () => renderInvBody(el));
      el.querySelector('[role=tablist]').addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) setTab(oneOf(b.dataset.tab, BAG_TABS, 'items')); });
      const bagQEl = $q('[name="bag-q"]'), shopQEl = $q('[name="shop-q"]');
      for (const qEl of [bagQEl, shopQEl]) {
        qEl.addEventListener('input', () => renderInvBody(el));
        qEl.addEventListener('keydown', e => {
          if (e.key === 'Escape' && qEl.value) {
            e.preventDefault(); e.stopPropagation();
            qEl.value = '';
            renderInvBody(el);
          }
        });
      }
      el.querySelector('[name=filter]').addEventListener('change', () => renderInvBody(el));
      el.querySelector('[name=shop-kind]').addEventListener('change', () => renderInvBody(el));

      const openSellCrystal = async hid => {
        const h = store.hunter(hid), R = rules(); if (!h) return;
        if (!shopOpen(h)) { ui.toast('System', CRYSTAL_WORDS.refusals.dead, { kind: 'warning' }); return; }
        if (inFight(hid)) { ui.toast('System', CRYSTAL_WORDS.refusals['in-fight'], { kind: 'warning' }); return; }
        const pick = { amount: h.crystal, buyer: defaultBuyer(h) };
        const pct = r => `${Math.round(r * 1000) / 10}%`;
        const buyerRows = CRYSTAL_BUYERS.map(b => {
          const st = buyerStatus(h, b), rate = buyerRate(h, b, R), info = CRYSTAL_WORDS.buyers[b];
          const note = st.open === false ? CRYSTAL_WORDS.buyerLocked[st.why] : info.note;
          return `<label class="cx-buyer${st.open ? '' : ' off'}" data-cx-row="${b}">
            <input type="radio" name="cx-buyer" value="${b}"${b === pick.buyer ? ' checked' : ''}${st.open ? '' : ' disabled'}>
            <span class="cx-bmain"><span class="cx-btop"><span>${esc(info.name)} (${esc(pct(rate))})</span>${st.open ? '' : `<span class="cx-tag">${esc(CRYSTAL_WORDS.unavailableTag)}</span>`}</span>
            <span class="cx-bnote">${esc(note)}</span></span></label>`;
        }).join('');
        const html = `<div class="cx-form">
          ${ui.field(CRYSTAL_WORDS.amountLabel, `<input type="number" min="1" max="${h.crystal}" step="1" inputmode="numeric" data-cx-amt value="${h.crystal}">`)}
          <div class="cx-quick">
            <button type="button" data-cx-frac="0.25">25%</button>
            <button type="button" data-cx-frac="0.5">50%</button>
            <button type="button" data-cx-frac="1">All</button>
          </div>
          <div class="lbl">${esc(CRYSTAL_WORDS.buyerLabel)}</div>
          <div class="cx-buyers" role="radiogroup" aria-label="${esc(CRYSTAL_WORDS.buyerLabel)}">${buyerRows}</div>
          <p class="cx-preview" data-cx-preview aria-live="polite"></p>
          ${h.debt > 0 ? `<p class="note">${esc(CRYSTAL_WORDS.debtNote)}</p>` : ''}
        </div>`;
        const yes = await ui.system({
          tag: '! Exchange', title: CRYSTAL_WORDS.modalTitle, body: CRYSTAL_WORDS.balanceLine(h.crystal), html, size: 'form',
          actions: [{ label: CRYSTAL_WORDS.cancel, value: false, cancel: true }, { label: CRYSTAL_WORDS.confirmDisabled, value: true, primary: true }],
          drawn(win) {
            const amtEl = win.querySelector('[data-cx-amt]'), prevEl = win.querySelector('[data-cx-preview]'), okBtn = win.querySelector('.sys-actions button.primary');
            const sync = () => {
              pick.amount = Math.trunc(Number(amtEl.value));
              const checked = win.querySelector('input[name=cx-buyer]:checked');
              if (checked) pick.buyer = oneOf(checked.value, CRYSTAL_BUYERS, pick.buyer);
              const plan = sellPlan(h, pick.amount, pick.buyer, R, false);
              if (isRefused(plan)) {
                prevEl.textContent = CRYSTAL_WORDS.refusals[plan.why];
                prevEl.classList.add('bad');
                okBtn.disabled = true;
                okBtn.textContent = CRYSTAL_WORDS.confirmDisabled;
              } else {
                prevEl.textContent = CRYSTAL_WORDS.preview(plan.amount, plan.buyer, plan.rate, plan.gold);
                prevEl.classList.remove('bad');
                okBtn.disabled = false;
                okBtn.textContent = CRYSTAL_WORDS.confirmBtn(plan.gold);
              }
            };
            amtEl.addEventListener('input', sync);
            win.querySelectorAll('input[name=cx-buyer]').forEach(r => r.addEventListener('change', sync));
            win.querySelectorAll('[data-cx-frac]').forEach(btn => btn.addEventListener('click', () => {
              const frac = Number(btn.dataset.cxFrac);
              amtEl.value = String(frac >= 1 ? h.crystal : Math.max(1, Math.floor(h.crystal * frac)));
              sync();
            }));
            sync();
          },
        });
        if (yes !== true) return;
        const done = { sold: null }, day = stepTime(store.get(), new Date());
        const w = store.apply('crystal-sell', s => {
          const r = sellCrystalStep(s, hid, pick.amount, pick.buyer, { at: day.at, R: rules(), inFight: inFight(hid) });
          if (isRefused(r)) return r;
          done.sold = r.sold;
          return r.save;
        });
        if (ui.wrote('System', w, CRYSTAL_WORDS.refusals) && done.sold) {
          ui.toast('System', CRYSTAL_WORDS.soldToast(done.sold.amount, done.sold.buyer, done.sold.gold));
        }
      };

      /**
       * Runs a single bag-item action `act` on item `itemId` for hunter `hid` (from an inline primary button or from the "⋯" menu).
       */
      const runItemAct = async (hid, itemId, act) => {
        const h = store.hunter(hid); if (!h) return;
        if (act === 'use') {
          const R = rules(), keyIt = usableKey(h, itemId, R);
          if (keyIt) {
            const yes = await ui.confirm({
              title: `Use ${keyIt.name}?`,
              body: gateKeyConfirmText(keyIt.name, keyIt.key.rank, R.solo.stays, keyCeiling(keyIt.key.rank, R)),
              confirmLabel: 'Open gate',
            });
            if (yes) app.api.gates.useKey(hid, itemId);
            return;
          }
          api.use(hid, itemId);
        } else if (act === 'equip') {
          api.equip(hid, itemId);
        } else if (act === 'unequip') {
          const worn = wornOf(h, rules()), s = SLOTS.find(k => worn[k] === itemId);
          if (s) api.unequip(hid, s);
        } else if (act === 'edit') {
          const it = heldItem(h, itemId, rules());
          if (it && !wearRefused(h, it.id, 'edit')) await editLine(h, it);
        } else if (act === 'sell') {
          const it = heldItem(h, itemId, rules());
          if (!it || wearRefused(h, it.id, 'remove')) return;
          let n = 1;
          if (it.qty > 1) { n = await ui.promptNum({ title: `Sell ${it.name}`, label: `Quantity to sell (${fmt(sellPrice(it))} gold each)`, value: 1, min: 1, max: it.qty }); if (!n) return; }
          else if (!(await ui.confirm({ title: 'Sell item?', body: `${it.name} for ${fmt(sellPrice(it))} gold`, confirmLabel: 'Sell item' }))) return;
          const got = api.sell(hid, it.id, n);
          if (got) ui.toast('System', `Sold ${it.name} for ${fmt(got)} gold.`);
        } else if (act === 'give') {
          void app.api.trade.give(hid, itemId);
        } else if (act === 'del') {
          const it = heldItem(h, itemId, rules());
          if (!it || wearRefused(h, it.id, 'remove')) return;
          if (await ui.confirm({ title: 'Remove item?', body: it.name, danger: true, confirmLabel: 'Remove item' })) {
            ui.wrote('System', onBag(h.id, 'item-del', x => removeItem(x, it.id, inFight(h.id), rules())), GEAR_WORDS);
          }
        }
      };

      el.addEventListener('click', async e => {
        const b = e.target.closest('button'); if (!b) return;
        const h = store.active(), id = h.id, d = b.dataset;
        if (b.hasAttribute('data-gold-adj')) {
          const n = await ui.promptNum({ title: 'Adjust gold', label: `Add or remove gold (current ${fmt(h.gold)})`, value: 0, min: -1e9, max: 1e9 });
          if (n) api.addGold(id, n);
        } else if (b.hasAttribute('data-crystal-adj')) {
          const n = await ui.promptNum({ title: CRYSTAL_WORDS.adjustTitle, label: CRYSTAL_WORDS.adjustLabel(h.crystal), value: 0, min: -1e9, max: 1e9 });
          if (n) api.addCrystal(id, n);
        } else if (b.hasAttribute('data-sell-crystal')) {
          await openSellCrystal(id);
        } else if (b.hasAttribute('data-give-gold')) void app.api.trade.give(id, null);
        else if (d.use) await runItemAct(id, d.use, 'use');
        else if (d.equip) await runItemAct(id, d.equip, 'equip');
        else if (d.unequipItem) await runItemAct(id, d.unequipItem, 'unequip');
        else if (d.act === 'more' && d.itemMore) {
          const R = rules(), it = heldItem(h, d.itemMore, R); if (!it) return;
          const eq = Object.values(wornOf(h, R)).includes(it.id);
          const line = h.items.find(x => x.id === it.id);
          const edits = !!line && bagEdit(line, app.seat(), store.get().library.catalogId) !== 'none';
          const { more } = bagItemActions(h, it, eq, edits, shopOpen(h), R);
          if (!more.length) return;
          const picked = await ui.more(it.name, more.map(a => ({ label: a.label, value: a.act, ...(a.danger ? { danger: true } : {}) })), { tag: 'Bag' });
          if (picked) await runItemAct(id, it.id, picked);
        } else if (d.buy !== undefined) {
          const tpl = shopItems()[Number(d.buy)]; if (!tpl) return;
          const R = rules(), plan = buyPlan(h, tpl, R);
          if (!isRefused(plan) && plan.borrow > 0) {
            const c = borrowConfirm(tpl.name, plan, R);
            const yes = await ui.warn({
              tag: 'Shop debt', title: c.title, body: c.body, lines: [...c.lines],
              actions: [{ label: c.confirm, value: true, primary: true }, { label: c.cancel, value: false, cancel: true }],
            });
            if (yes !== true) return;
          }
          const latest = store.hunter(id); if (!latest) return;
          const R2 = rules(), plan2 = buyPlan(latest, tpl, R2);
          if (ui.wrote('System', api.buy(id, tpl.defId), buyWords(latest, tpl, R2))) {
            ui.toast('System', !isRefused(plan2) && plan2.borrow > 0 ? BORROW_WORDS.bought(tpl.name, plan2) : `Purchased ${tpl.name}.`);
          }
        } else if (d.shopEdit !== undefined) { const tpl = shopItems()[Number(d.shopEdit)]; if (tpl) await editShop(tpl); }
        else if (d.shopRank !== undefined) { shopRank = oneOf(d.shopRank, SHOP_RANKS, 'all'); renderInvBody(el); }
        else if (b.hasAttribute('data-shop-show-all')) { shopRank = 'all'; renderInvBody(el); }
        else if (b.hasAttribute('data-bag-clear')) { bagQEl.value = ''; if (b.closest('.inv-search')) bagQEl.focus({ preventScroll: true }); renderInvBody(el); }
        else if (b.hasAttribute('data-bag-eq-tog')) { el.dataset.showEquipped = el.dataset.showEquipped === '1' ? '0' : '1'; renderInvBody(el); }
        else if (b.hasAttribute('data-shop-clear')) { shopQEl.value = ''; if (b.closest('.inv-search')) shopQEl.focus({ preventScroll: true }); renderInvBody(el); }
        else if (b.hasAttribute('data-shop-add')) await api.openShopEditor();
        else if (b.hasAttribute('data-additem')) await newBagItem();
      });
    },
    update(el) { renderInvBody(el); },
  });
  /**
   * Primary (inline) and overflow ("⋯") actions for a bag item card.
   * Keeps Use / Open gate or Equip / Swap / Unequip inline; moves Edit, Sell, Give, and Remove under "⋯".
   * @returns {{ primary: readonly { attr: string; label: string; aria: string; cls?: string }[]; more: readonly { act: string; label: string; danger?: boolean }[] }}
   */
  function bagItemActions(h, i, eq, edits, open, R) {
    const plan = i.slot && !eq ? wearPlan(h, i.id, false, R) : null;
    const swap = !!(plan && !isRefused(plan) && plan.replaces.length > 0);
    const blocked = !!(plan && isRefused(plan));
    const primary = [
      ...(i.type === 'consumable' ? [{ attr: 'data-use', label: 'Use', aria: `Use ${i.name}` }]
        : i.type === 'key' && i.key ? [{ attr: 'data-use', label: 'Open gate', aria: `Open gate with ${i.name}`, cls: 'primary' }]
          : []),
      ...(i.slot ? (eq
        ? [{ attr: 'data-unequip-item', label: 'Unequip', aria: `Unequip ${i.name}` }]
        : [{ attr: 'data-equip', label: swap ? 'Swap' : 'Equip', aria: `${swap ? 'Swap' : 'Equip'} ${i.name}`, ...(blocked ? { cls: 'eq-blocked' } : {}) }])
        : []),
    ];
    const more = [
      ...(edits ? [{ act: 'edit', label: 'Edit' }] : []),
      ...(sellable(i) && open ? [{ act: 'sell', label: `Sell for ${fmt(sellPrice(i))} gold` }] : []),
      ...(!eq ? [{ act: 'give', label: 'Give' }] : []),
      { act: 'del', label: 'Remove', danger: true },
    ];
    return { primary, more };
  }

  function renderInvBody(el) {
      const wantReveal = reveal && !reveal.done ? reveal : null;
      if (reveal && reveal.done) reveal = null;
      if (wantReveal) {
        reveal = { ...wantReveal, done: true };
        tab = wantReveal.tab;
        if (tab === 'shop') {
          shopRank = 'all';
          const sq = el.querySelector('[name="shop-q"]'); if (sq instanceof HTMLInputElement) sq.value = '';
          const sk = el.querySelector('[name="shop-kind"]'); if (sk instanceof HTMLSelectElement) sk.value = 'all';
        } else if (tab === 'items') {
          const bq = el.querySelector('[name="bag-q"]'); if (bq instanceof HTMLInputElement) bq.value = '';
          const bf = el.querySelector('[name="filter"]'); if (bf instanceof HTMLSelectElement) bf.value = 'all';
        }
      }
      el.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
      el.querySelectorAll('[data-pane]').forEach(p => { p.hidden = p.dataset.pane !== tab; });
      const h = store.active(), gm = app.isGM(), open = shopOpen(h);
      el.querySelector('[data-gold]').textContent = fmt(h.gold);
      el.querySelector('[data-give-gold]').hidden = h.gold <= 0;
      el.querySelector('[data-crystal]').textContent = fmt(h.crystal);
      el.querySelector('[data-sell-crystal]').hidden = h.crystal <= 0;
      const owed = debtLine(h.debt), debt = el.querySelector('[data-debt]');
      debt.hidden = !owed; debt.textContent = owed ?? '';
      const waiting = app.api.trade.waiting(h.id);
      el.querySelector('[data-tab="offers"]').textContent = waiting ? `Offers (${waiting})` : 'Offers';
      el.querySelectorAll('.gm-only').forEach(b => { b.hidden = !gm || (b.hasAttribute('data-shop-add') ? tab !== 'shop' : false); });
      const R = rules(), bag = bagOf(h, R), equippedIds = new Set(Object.values(wornOf(h, R)).filter(Boolean)), own = store.get().library.catalogId;
      if (wantReveal && wantReveal.tab === 'items' && equippedIds.has(wantReveal.key)) el.dataset.showEquipped = '1';
      const filter = el.querySelector('[name=filter]').value;
      const bagQRaw = el.querySelector('[name="bag-q"]').value.trim();
      el.querySelector('[data-bag-clear]').hidden = !bagQRaw;
      if (tab === 'items') {
        const showEquipped = el.dataset.showEquipped === '1';
        const equippedInBag = bag.filter(i => equippedIds.has(i.id)).length;
        const eqTog = el.querySelector('[data-bag-eq-tog]');
        eqTog.hidden = equippedInBag === 0;
        eqTog.setAttribute('aria-expanded', String(showEquipped));
        eqTog.textContent = `${showEquipped ? 'Hide' : 'Show'} equipped (${equippedInBag})`;
        const ts = tokens(bagQRaw);
        const matched = bag.filter(i => (filter === 'all' || i.type === filter) && matches(ts, itemHay(i, R)));
        const list = showEquipped ? matched : matched.filter(i => !equippedIds.has(i.id));
        const hiddenEquippedMatched = showEquipped ? 0 : matched.length - list.length;
        let emptyBag = 'Your bag is empty.';
        if (bag.length) {
          if (bagQRaw && hiddenEquippedMatched > 0) {
            emptyBag = `No unequipped items match "${esc(bagQRaw)}". ${hiddenEquippedMatched === 1 ? '1 equipped item matches.' : `${hiddenEquippedMatched} equipped items match.`}<div class="inv-empty-acts"><button type="button" data-bag-clear>Clear search</button></div>`;
          } else if (bagQRaw) {
            emptyBag = `No bag items match "${esc(bagQRaw)}".<div class="inv-empty-acts"><button type="button" data-bag-clear>Clear search</button></div>`;
          } else if (filter !== 'all' && hiddenEquippedMatched > 0) {
            emptyBag = hiddenEquippedMatched === 1 ? '1 equipped item matches this filter.' : `${hiddenEquippedMatched} equipped items match this filter.`;
          } else if (filter !== 'all') {
            emptyBag = 'No items of that type.';
          } else {
            emptyBag = 'No unequipped items in your bag.';
          }
        }
        el.querySelector('[data-list]').innerHTML = list.length ? list.map(i => {
          const eq = equippedIds.has(i.id), line = h.items.find(x => x.id === i.id);
          const edits = !!line && bagEdit(line, app.seat(), own) !== 'none';
          const { primary, more } = bagItemActions(h, i, eq, edits, open, R);
          const acts = [
            ...primary.map(a => `<button type="button"${a.cls ? ` class="${a.cls}"` : ''} ${a.attr}="${esc(i.id)}" aria-label="${esc(a.aria)}">${esc(a.label)}</button>`),
            ...(more.length ? [`<button type="button" class="icon-btn" data-act="more" data-item-more="${esc(i.id)}" aria-label="More for ${esc(i.name)}" aria-haspopup="dialog">⋯</button>`] : []),
          ].join('');
          return `<li class="inv-card${eq ? ' eq' : ''}" data-item="${esc(i.id)}"><div class="top">${pic(i)}${nameBtn('inv-items', i.id, i)}${i.twoHanded ? '<span class="inv-qty">2H</span>' : ''}${chip(i.rar)}${i.qty > 1 ? `<span class="inv-qty">×${esc(i.qty)}</span>` : ''}${eq ? '<span class="inv-qty">equipped</span>' : ''}</div>
            ${itemDetail('inv-items', i.id, i, h)}${metaLine(i) ? `<div class="meta">${metaLine(i)}</div>` : ''}
            <div class="acts">${acts}</div></li>`;
        }).join('') : `<li class="empty">${emptyBag}</li>`;
      } else if (tab === 'offers') app.api.trade.offers(el.querySelector('[data-offers]'), h.id);
      else if (tab === 'stash') app.api.trade.stash(el.querySelector('[data-stash]'), h.id);
      else {
        const closed = el.querySelector('[data-shop-closed]'), credit = el.querySelector('[data-shop-credit]');
        closed.hidden = open;
        closed.textContent = open ? '' : SHOP_CLOSED;
        const creditText = shopCreditLine(h, R);
        credit.hidden = !creditText;
        credit.textContent = creditText ?? '';
        const shopAll = shopItems();
        const rankFilter = shopRank;
        el.querySelectorAll('[data-shop-rank]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.shopRank === rankFilter)));
        const kindFilter = oneOf(el.querySelector('[name=shop-kind]').value, SHOP_KINDS, 'all');
        const shopQRaw = el.querySelector('[name="shop-q"]').value.trim();
        el.querySelector('[data-shop-clear]').hidden = !shopQRaw;
        const ts = tokens(shopQRaw);
        const byKindAndQ = shopAll.map((t, n) => ({ t, n })).filter(({ t }) => shopKindMatch(t, kindFilter) && matches(ts, itemHay(t, R)));
        const shown = rankFilter === 'all' ? byKindAndQ : byKindAndQ.filter(({ t }) => R.rarities[t.rar] && R.rarities[t.rar].rank === rankFilter);
        let emptyHtml = '';
        if (!shown.length) {
          if (!shopAll.length) emptyHtml = 'The shop is empty.';
          else if (shopQRaw && rankFilter !== 'all' && byKindAndQ.length > 0) {
            emptyHtml = `No Rank ${esc(rankFilter)} shop items match "${esc(shopQRaw)}". ${byKindAndQ.length === 1 ? '1 item matches' : `${byKindAndQ.length} items match`} in other ranks.<div class="inv-empty-acts"><button type="button" data-shop-show-all>Show all ranks</button><button type="button" data-shop-clear>Clear search</button></div>`;
          } else if (shopQRaw) {
            emptyHtml = `No shop items match "${esc(shopQRaw)}".<div class="inv-empty-acts"><button type="button" data-shop-clear>Clear search</button></div>`;
          } else if (rankFilter !== 'all' && kindFilter === 'all' && byKindAndQ.length > 0) {
            emptyHtml = `No Rank ${esc(rankFilter)} items in the shop. ${byKindAndQ.length === 1 ? '1 item is' : `${byKindAndQ.length} items are`} in other ranks.<div class="inv-empty-acts"><button type="button" data-shop-show-all>Show all ranks</button></div>`;
          } else {
            emptyHtml = 'No shop items match those filters.';
          }
        }
        el.querySelector('[data-shoplist]').innerHTML = shown.map(({ t, n }) => {
          const price = valueOf(t, R), plan = buyPlan(h, t, R);
          const blocked = isRefused(plan), borrows = !blocked && plan.borrow > 0;
          const label = borrows ? BORROW_WORDS.btnBorrow : BORROW_WORDS.btnBuy;
          const aria = borrows ? `Buy ${esc(t.name)} on debt, borrowing ${esc(plan.borrow)} gold` : `Buy ${esc(t.name)} for ${esc(price)} gold`;
          return `<li class="inv-card" data-shopitem="${esc(t.name)}"><div class="top">${pic(t)}${nameBtn('inv-shop', String(n), t)}${chip(t.rar)}<span class="inv-qty">${fmt(price)} g</span></div>
            ${itemDetail('inv-shop', String(n), t)}${metaLine(t) ? `<div class="meta">${metaLine(t)}</div>` : ''}
            <div class="acts">${open ? `<button type="button" data-buy="${n}" aria-label="${aria}"${blocked ? ' aria-disabled="true"' : ''}>${esc(label)}</button>` : ''}
              ${gm ? `<button type="button" data-shop-edit="${n}" aria-label="Edit shop item ${esc(t.name)}">Edit</button>` : ''}</div></li>`;
        }).join('') || `<li class="empty">${emptyHtml}</li>`;
      }
      if (wantReveal) {
        const targetEl = wantReveal.tab === 'items'
          ? el.querySelector(`[data-item="${CSS.escape(wantReveal.key)}"]`)
          : el.querySelector(`[data-shopitem="${CSS.escape(wantReveal.key)}"]`);
        if (targetEl instanceof HTMLElement) {
          targetEl.scrollIntoView({ block: 'nearest' });
          flash(targetEl);
        }
      }
  }

  app.find.provide({
    id: 'inventory',
    who: 'both',
    rows: () => {
      const h = store.active(), R = rules(), ic = placeIcon('status');
      const bagRows = h ? bagOf(h, R).map(it => ({
        label: it.name,
        who: /** @type {const} */ ('both'),
        meta: `Bag · ${it.rar}${it.qty > 1 ? ` ×${it.qty}` : ''}`,
        group: 'Items',
        icon: ic,
        keywords: ['bag', 'item', itemHay(it, R)],
        open: () => { reveal = { tab: 'items', key: it.id }; app.open('status:gear', { part: 'items' }); },
      })) : [];
      const shopRows = shopItems().map(t => ({
        label: t.name,
        who: /** @type {const} */ ('both'),
        meta: `Shop · ${t.rar} · ${fmt(valueOf(t, R))} g`,
        group: 'Items',
        icon: ic,
        keywords: ['shop', 'buy', 'item', itemHay(t, R)],
        open: () => { reveal = { tab: 'shop', key: t.name }; app.open('status:gear', { part: 'shop' }); },
      }));
      return [...bagRows, ...shopRows];
    },
  });
}
