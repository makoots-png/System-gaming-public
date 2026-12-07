// uses.js: a use reaching the GM. A player's phone in a room reports a told use, or one on another, with the room's
// `used` message (src/core/protocol.ts); any other phone writes a told use to its own session log. In the GM's fight a
// player's phone sends a use as `cast` on its own turn (`cast`): the table, the Skills panel and the bag all go through
// it. The aim comes from `aims` (src/core/combat/fight-view.ts) over the room's fight doc, or from the map, the dice from
// src/edge/roll.ts; the GM's phone does the rest (combat.js). Every command of the turn (a cast, a step, End turn) goes
// out through `command`, under the turn's one hold (src/core/combat/hold.ts), kept here. Publishes app.api.uses.
import { logLine, logged } from '../core/session-log.ts';
import { toldStep } from '../core/use-told.ts';
import { heardStep } from '../core/item-refs.ts';
import { atHunter, both, isRefused, refuse } from '../core/save-step.ts';
import { notifyHidden } from '../edge/notify.ts';
import { aims, docAimOk, docCantAfford, docSpots, readyIn } from '../core/combat/fight-view.ts';
import { gridOfDoc } from '../core/combat/fight-doc.ts';
import { HELD_WORDS } from '../core/combat/map-view.ts';
import { openGrid, place } from '../core/combat/space.ts';
import { hunterAbilities } from '../core/combat/rows.ts';
import { useRoute } from '../core/protocol.ts';
import { TURN_FREE, canBufferTurn, turnHoldStep } from '../core/combat/hold.ts';

/** @type {import('../core/use-told.ts').UseTold} */
const NOBODY = { kind: 'none' };
const WHAT = { item: 'Item', skill: 'Skill', boon: 'Boon' };
/** The session log's words for a use: who used what, then its text (the words `usedLine` of the old use.ts wrote). */
const usedWords = u => ({ title: `${u.who || 'A hunter'} used ${WHAT[u.what] || 'Item'}: ${u.name}`.slice(0, 120), text: String(u.text || '').slice(0, 500) });

/** @param {import('./app.ts').App} app */
export function register(app) {
  const { store, ui } = app;

  /** A step that writes the session log line of a use (src/core/session-log.ts). */
  const logUse = (hunterId, u) => { const { title, text } = usedWords(u); return logged(logLine(store.id('l'), new Date().toISOString(), 'use', hunterId, title, text), app.rules()); };

  /** The room's running fight and hunter `hid`'s row in it, on a player's phone; null when it has none. */
  const tableOf = hid => {
    if (app.seat() !== 'player') return null;
    const S = app.api.sync, doc = S.doc('fight'); if (!doc || doc.ended || !doc.active) return null;
    const key = S.myKey(hid), me = doc.rows.find(r => r.key === key);
    return me ? { doc, me } : null;
  };
  /** `tableOf(hid)` while it is that row's turn; else null, after the player reads why when the row is in the fight. */
  const turnOf = hid => {
    const t = tableOf(hid); if (!t) return null;
    if (t.doc.currentId !== t.me.id) { ui.news('Not your turn.', 'warning'); return null; }
    return t;
  };

  /**
   * Where use `u` of hunter `h` is told on this phone (src/core/use-told.ts): a player's phone in a room posts `used`, any
   * other phone logs a told use, and a use nobody asked to hear of is told to nobody (`useRoute`).
   * @returns {import('../core/use-told.ts').UseTold}
   */
  const toldOf = (h, u) => {
    const route = useRoute(app.seat(), u), sy = app.api.sync;
    if (route === 'log') { const { title, text } = usedWords({ ...u, who: h.name }); return { kind: 'log', line: logLine(store.id('l'), new Date().toISOString(), 'use', h.id, title, text) }; }
    if (route !== 'post') return NOBODY;
    const room = sy.room(), event = sy.event('used', { by: sy.myKey(h.id), who: h.name, what: u.what, name: u.name, text: u.text, target: u.target, tell: u.tell }); // the room's reader cuts each to its bound
    return room && event ? { kind: 'post', room, event } : NOBODY;
  };

  /**
   * Whether this phone's turn waits on a command it tapped, on any screen: the machine of src/core/combat/hold.ts, moved
   * only by `holdTo`. While it is not free the table's turn buttons are off and a command sends nothing.
   * @type {import('../core/combat/hold.ts').TurnHold}
   */
  let hold = TURN_FREE;
  /**
   * Fires a buffered follow-up cast once the free walk's confirming doc arrives, only when it is still this hunter's turn,
   * no dodge prompt opened, the walk actually landed on `f.to`, and the ability is still legal and affordable.
   * @param {import('../core/combat/hold.ts').TurnHoldFlush} f
   */
  function flushQueued(f) {
    const q = f.queued, h = store.hunter(q.hid), t = tableOf(q.hid);
    if (!h || !t || t.doc.dodge || t.doc.currentId !== t.me.id || t.me.id !== f.by) {
      ui.news(HELD_WORDS.turn(q.name), 'warning');
      return;
    }
    if ((t.doc.refused && t.doc.refused.id === t.me.id) || t.me.place.x !== f.to.x || t.me.place.y !== f.to.y) {
      ui.news(HELD_WORDS.walk(q.name), 'warning');
      return;
    }
    const R = app.rules(), a = hunterAbilities(h, R).find(x => x.id === q.ability);
    if (!a || readyIn(t.doc.ready, a.id, t.doc.now, R) > 0) {
      ui.news(HELD_WORDS.turn(q.name), 'warning');
      return;
    }
    const cant = docCantAfford(t.doc, t.me, h.rank, app.api.hunter.sheet(h), a, R);
    if (cant) { ui.news(cant, 'warning'); return; }
    if (!docAimOk(docSpots(t.doc.rows), t.me.id, a, q.aim, gridOfDoc(t.doc.grid))) {
      const targetRow = typeof q.aim === 'string' ? t.doc.rows.find(r => r.id === q.aim) : null;
      ui.news(HELD_WORDS.reach(q.name, targetRow ? targetRow.name : 'the target'), 'warning');
      return;
    }
    void app.api.uses.cast(q.hid, q.ability, q.aim, q.via);
  }
  /** The hold after `ev`, the screen redrawn when it moved; flushes any buffered cast released by a confirming doc. */
  const holdTo = ev => {
    const m = turnHoldStep(hold, ev);
    if (m.hold !== hold) { hold = m.hold; app.redraw(); }
    if (m.flush) flushQueued(m.flush);
    return m.send;
  };
  app.on('sync:outbox', o => { if (o.at === 'refused' || o.at === 'dropped') holdTo({ kind: o.at, id: o.id }); });
  app.on('sync:room', () => holdTo({ kind: 'left' }));
  app.on('sync:docs', () => { const e = app.api.sync.doc('fight'); if (e) holdTo({ kind: 'doc', at: e.at }); });

  /** @type {import('../core/api.ts').UsesApi} */
  app.api.uses = {
    told(hid, why, change, u) {
      const h = store.hunter(hid); if (!h) return refuse('no-hunter');
      const t = u ? toldOf(h, u) : NOBODY;
      if (!change && t.kind === 'none') return { ok: true, sent: false };
      const w = store.apply(why, both(both(change ? atHunter(hid, change) : s => s, toldStep(t, app.rules())), heardStep));
      if (isRefused(w)) return w;
      if (t.kind !== 'post' || !u) return { ok: true, sent: false };
      const sy = app.api.sync;
      sy.flush();
      if (sy.status() !== 'connected') ui.toast('Sync', `Saved. The GM will be notified that you used ${u.name} when your phone reconnects to the room server.`, { kind: 'info' });
      return { ok: true, sent: true };
    },
    async report(hid, u) { return app.api.uses.told(hid, 'use-report', null, u); },
    onTable: hid => !!tableOf(hid),
    hold: () => hold,
    async command(post, via = 'turn', pending) {
      const send = holdTo(pending ? { kind: 'tap', via, pending } : { kind: 'tap', via });
      if (send === 'none') { ui.news('Waiting for the GM to process your last action.', 'warning'); return null; }
      /** @type {import('../core/api.ts').Posting | null} */
      let r = null;
      try { r = await post(); } finally {
        // the doc of the moment the post answered: the GM's phone's answer is a doc of another `at`
        const now = app.api.sync.doc('fight');
        holdTo(r && r.ok === true && now ? { kind: 'posted', from: now.at, id: r.id } : { kind: 'unposted' });
      }
      return r;
    },
    queue(hid, abilityId, aim, via = 'turn') {
      if (!canBufferTurn(hold)) { ui.news('Waiting for the GM to process your last action.', 'warning'); return false; }
      const h = store.hunter(hid), t = tableOf(hid);
      if (!h || !t || t.doc.dodge || t.doc.currentId !== t.me.id || t.me.id !== hold.pending.by) return false;
      const R = app.rules(), a = hunterAbilities(h, R).find(x => x.id === abilityId);
      if (!a || readyIn(t.doc.ready, a.id, t.doc.now, R) > 0) return false;
      const cant = docCantAfford(t.doc, t.me, h.rank, app.api.hunter.sheet(h), a, R);
      if (cant) { ui.news(cant, 'warning'); return false; }
      const normAim = typeof aim === 'string' ? aim : place(aim.x, aim.y);
      holdTo({ kind: 'queue', queued: { hid: h.id, ability: a.id, name: a.name, aim: normAim, via } });
      return hold.at === 'sent' && !!hold.queued;
    },
    unqueue() {
      holdTo({ kind: 'unqueue' });
    },
    cast(hid, abilityId, given, via = 'turn') {
      if (hold.at !== 'free') { ui.news('Waiting for the GM to process your last action.', 'warning'); return Promise.resolve(null); }
      const h0 = store.hunter(hid), t0 = turnOf(hid);
      if (!h0 || !t0) return Promise.resolve(null);
      const a0 = hunterAbilities(h0, app.rules()).find(x => x.id === abilityId);
      if (!a0) return Promise.resolve(null);
      // Releasing an already-holding channel was paid at begin, so skip the affordability check for its release tap.
      const releasing = !!(t0.me.channel && t0.me.channel.state === 'holding' && t0.me.channel.ability === a0.id);
      if (!releasing) {
        const cant = docCantAfford(t0.doc, t0.me, h0.rank, app.api.hunter.sheet(h0), a0, app.rules());
        if (cant) { ui.news(cant, 'warning'); return Promise.resolve(null); }
      }
      const knownAim = given !== undefined
        ? (typeof given === 'string' ? given : place(given.x, given.y))
        : a0.aim === 'self' ? t0.me.id
          : a0.aim === 'place' && a0.range === 0 ? place(t0.me.place.x, t0.me.place.y)
            : null;
      /** @type {import('../core/combat/hold.ts').TurnPending | undefined} */
      const pending = knownAim !== null ? { kind: 'cast', by: t0.me.id, ability: a0.id, name: a0.name, aim: knownAim } : undefined;
      return app.api.uses.command(async () => {
        const h = store.hunter(hid), t = turnOf(hid); if (!h || !t) return null;
        const a = hunterAbilities(h, app.rules()).find(x => x.id === abilityId); if (!a) return null;
        /** @type {import('../core/protocol.ts').CastPayload['aim']} */
        let aim = t.me.id;
        if (given !== undefined) aim = typeof given === 'string' ? given : { x: given.x, y: given.y }; // the map picked it (map-view.ts)
        else if (a.aim === 'place' && a.range === 0) aim = { x: t.me.place.x, y: t.me.place.y };
        else if (a.aim !== 'self') {
          const all = aims(docSpots(t.doc.rows), t.me.id, a, openGrid(t.doc.grid.w, t.doc.grid.h));
          const list = all.filter(x => x.inRange && x.inShape);
          if (!list.length) {
            const msg = a.aim === 'corpse'
              ? (all.length ? `No fallen monsters in range of ${a.name}. Move closer to a fallen monster first.` : `No fallen monsters can be raised with ${a.name} right now.`)
              : `No targets in range of ${a.name}. Move closer to ${a.aim === 'ally' ? 'an ally' : 'a foe'} first.`;
            ui.news(msg, 'warning'); return null;
          }
          const id = await ui.system({ tag: '! Fight', title: `Use ${a.name} on…`, layout: 'list',
            actions: [...list.map((x, i) => ({ label: `${x.target.name} · ${x.dist} tile${x.dist === 1 ? '' : 's'}`, value: x.target.id, primary: i === 0 })), { label: 'Cancel', value: null, cancel: true }] });
          const pick = id ? list.find(x => x.target.id === id) : null; if (!pick) return null;
          aim = a.aim === 'place' ? { x: pick.at.x, y: pick.at.y } : pick.target.id;
        }
        // the window answers later, over a doc that may have moved on: the cast goes at the doc of this moment, on the turn then
        const at = turnOf(hid); if (!at) return null;
        const S = app.api.sync;
        return S.post(S.event('cast', { by: S.myKey(h.id), ability: a.id, aim, at: at.doc.now }));
      }, via, pending);
    },
  };

  // ── the GM's phone: a told use goes in the session log once per event id, with a toast, and a notification when the
//    page is hidden and the GM allowed them (src/edge/notify.ts) ──
  // (the Table feed's row is table.js's)
  app.on('sync:event', ({ event: ev }) => {
    if (!app.isGM() || ev.type !== 'used' || !ev.payload.tell) return;
    const p = ev.payload, words = usedWords(p);
    if (!app.api.sync.once(p.eid, logUse(null, p))) return;
    ui.toast('! Used', words.title, { kind: 'info' });
    void notifyHidden(words.title, words.text, p.eid);
  });
}
