// gates.js: U08. Gates and dungeons: world day, spawn, break, encounter hand-off, clear + loot.
// The world day and the gates change only through the steps of src/core/gates/world.ts (a gate's status through `transition`).
import { refGrant } from '../core/registry/item-book.ts';
import { parseItemDefId, parseNpcId, parsePresetLineId, parseSheetKey, presetLineId } from '../core/ids.ts';
import { GATE_BOUNDS, GATE_STATUSES, GATE_TYPES, SPAWN_TYPES, activeGateWave, can, countdown, gateXp as rosterXp, hasGateWaves, monsterId, newGate, parseGate, waveRoster, xpDue } from '../core/gates/gate.ts';
import { PRESET_ITEMS_MAX, PRESET_WORDS, gatePreset, isActivePreset, presetStep, refKey } from '../core/gates/preset.ts';
import { OFFER_WORDS } from '../core/hunter/class-offer.ts';
import { DIFFICULTY_WORDS, difficultyFactor, effectiveBossLevel, effectiveGateLevel, parseDifficultyLevel, scaleNpcForGate, withDifficulty } from '../core/gates/difficulty.ts';
import { PARTY_SCALE_WORDS, gateNpcHeadcountRows, partyHeadcount, scaleMonsterForParty, scaleNpcForParty } from '../core/gates/party-scale.ts';
import { defaultParty } from '../core/party.ts';
import { bossDifficultyHtml, difficultySliderHtml, readEditDifficultyEvents, wireDifficultyLive } from './difficulty-control.js';
import { editToggleHtml } from './edit-guard.ts';
import { RANKS } from '../core/save.ts';
import { isSeedMapId } from '../core/registry/maps.ts';
import { GATE_TEMPLATES, GATE_TEMPLATE_WORDS, TEMPLATE_RANKS, blueprintFromGate, cloneGateTemplate, droppedNotice, templateRows } from '../core/gates/templates.ts';
import { copyName, namedLike, removeEntry, saveEntry, savedWords } from '../core/library.ts';
import { atLibrary, isRefused } from '../core/save-step.ts';
import { cryptoRandom } from '../edge/roll.ts';
import { clearCrystalFor, settleClear, settleClearPreset, shareEach } from '../core/gates/pay.ts';
import { REWARD_BOUNDS } from '../core/rewards.ts';
import { oneOf } from '../core/one-of.ts';
import { lootShareOf, placeholderName, recommendPreset, rollGate } from '../core/gates/spawn.ts';
import { gradeLabel } from '../core/effects.ts';
import { lootPool } from '../core/registry/items.ts';
import { MONSTER_BOUNDS, copiesOf, monsterSheetOf, monsterXp } from '../core/registry/monsters.ts';
import { NPC_BOUNDS, NPC_SIDES, npcSheet, npcXp } from '../core/registry/npcs.ts';
import { combatantId } from '../core/combat/ability-types.ts';
import { npcRows } from '../core/combat/rows.ts';
import { advanceDay as advanceWorld, closeGate, deleteGate, editGate, enterGate, mergeWorld as mergeDoc, sessionStarted, spawnGate, worldDoc as worldDocOf, worldDocUnmerged, worldEmptyWords } from '../core/gates/world.ts';
import { gateNews, gateTold, hunterNews } from '../core/told.ts';
import { stepTime } from '../core/day.ts';
import { OUTCOME_WORDS, SOLO_REFUSAL_WORDS, SOLO_WORDS, closesIn, keyUseWords, keyUsed, personalNews, runCostLines, soloAnswerBody, soloConfirmLines, soloDoc, soloFight, soloKey, soloPlan, soloRan, soloReady, soloRoute, soloRuleSet, soloRunBody, soloTaken, soloTargets, soloTick, takenLine } from '../core/gates/solo.ts';
import { defersPersonalGatePopup } from '../core/tutorial-gate.ts';
import { PENDING_WORDS, rewardWaits } from '../core/hunter/pending.ts';
import { byClosing } from '../core/gates/personal.ts';
import { STOP_WAITING, askDismissed, mayDismiss, shownOf, waitWords, waitingGates } from '../core/sync/asked.ts';
import { NO_RUN, mayEnter, playingOn, runPhaseStep } from '../core/gates/solo-run.ts';
import { IDLE, ODDS_FRAME_MS, oddsStep, progressOf } from '../core/combat/odds.ts';
import { oddsSeed } from '../edge/roll.ts';
import * as motion from './motion.ts';
import { questGateNavCss, questGateNavHtml } from './quest-gate-nav.ts';
import { DOC_MAX } from '../core/protocol.ts';
import { RULE_SAVE_WORDS } from '../core/hunter/build.ts';
import { ruleFieldByPath, ruleFieldSaid, ruleSwitchSaid, withRuleLog } from '../core/rule-fields.ts';
const STATUS_LABEL = { detected: 'Detected', raiding: 'Raiding', cleared: 'Cleared', broken: 'Dungeon break', closed: 'Closed' };
const TYPE_LABEL = { normal: 'Normal', red: 'Red', double: 'Double', break: 'Break' };
const typeChip = t => (t === 'break' ? 'Dungeon break' : `${TYPE_LABEL[t] || t} gate`);
/** A gate still to be cleared: detected, raiding or broken. The rest are listed under Finished gates. */
const active = g => can(g, 'clear');

/**
 * Splits `waveRoster(g, pick).npcs` into checkbox-controlled party ally ids (first copy of each `defaultSide === 'party'`
 * library NPC) and remaining roster NPC entries (foes, non-party-default allies, and extra copies beyond 1).
 * Keeps Start fight's Ally NPC checkboxes in sync with the gate's wave roster without duplicating combatants or headcount.
 */
function splitWaveNpcs(app, g, pick, joining = false) {
  const allyIds = [];
  const seenAlly = new Set();
  const extraEntries = [];
  for (const entry of waveRoster(g, pick).npcs) {
    if (joining && entry.wave === undefined) continue;
    const npc = app.api.npcs.get(entry.npcId);
    if (!npc) continue;
    if (entry.side === 'party' && npc.defaultSide === 'party' && !seenAlly.has(entry.npcId)) {
      seenAlly.add(entry.npcId);
      allyIds.push(entry.npcId);
      if (entry.count > 1) extraEntries.push({ ...entry, count: entry.count - 1 });
    } else {
      extraEntries.push(entry);
    }
  }
  return { allyIds, extraEntries };
}

/** Resolved gate NPCs for wave slice `pick` as weighted `HeadcountRow` entries (omitting untagged All-waves NPCs when `joining` a running fight of this gate). */
function gateRosterRowsOf(app, g, pick, joining = false, entries = null) {
  const list = entries ?? waveRoster(g, pick).npcs;
  return gateNpcHeadcountRows(
    list.flatMap(entry => {
      if (joining && entry.wave === undefined) return [];
      const n = app.api.npcs.get(entry.npcId);
      return n ? [{ side: entry.side, count: entry.count, tier: n.tier, tweak: n.tweak }] : [];
    }),
    app.rules(),
  );
}

/**
 * Opens the Start fight dialog for gate `id` (wave picker on wave gates, party picker with Ally NPCs from `waveRoster`,
 * and Combat hand-off), or starts directly when `prefill.directStart` is true.
 * Never mutates the gate on tap: `fightStarted` moves `detected` to `raiding` only when Start is confirmed,
 * so Cancel leaves the gate untouched. Shared by the Gates view, Dungeon Break prompts, and the GM Session 1 strip.
 * @param {import('./app.ts').App} app
 * @param {string} id
 * @param {{ wave?: string; partyKeys?: readonly string[]; directStart?: boolean }} [prefill]
 */
async function startGateFight(app, id, prefill = {}) {
  const { store, ui } = app;
  const api = app.api;
  const g = store.get().gates.find(x => x.id === id) || null;
  if (!g) return false;
  const monsterOf = mid => api.bestiary.get(mid);
  const npcOf = nid => api.npcs.get(nid);
  const gateWaveAllies = (pick, joining = false) => splitWaveNpcs(app, g, pick, joining).allyIds;
  const gateRosterRows = (pick, joining = false) => gateRosterRowsOf(app, g, pick, joining, splitWaveNpcs(app, g, pick, joining).extraEntries);
  const gateCombatants = (pick, joining = false) => {
    const R = app.rules(), gateLevel = effectiveGateLevel(g.difficulty, R), bossLevel = effectiveBossLevel(g.difficulty, R);
    const slice = waveRoster(g, pick), cs = [];
    for (const m of slice.monsters) {
      const mo = monsterOf(m.monsterId);
      const scale = mo ? difficultyFactor(mo.kind, mo.rank, gateLevel, R, mo.archetype) : undefined;
      cs.push(...api.bestiary.toCombatant(m.monsterId, m.count, scale));
    }
    if (slice.bossId) {
      const boss = monsterOf(slice.bossId);
      const scale = boss ? difficultyFactor(boss.kind, boss.rank, bossLevel, R, boss.archetype) : undefined;
      cs.push(...api.bestiary.toCombatant(slice.bossId, 1, scale));
    }
    for (const entry of splitWaveNpcs(app, g, pick, joining).extraEntries) {
      const npc = npcOf(entry.npcId); if (!npc) continue;
      const scaled = scaleNpcForGate(npc, entry.side, g, R);
      const ids = Array.from({ length: entry.count }, () => combatantId(store.id('c')));
      cs.push(...npcRows(scaled, ids, R, { side: entry.side }).map(row => ({ row, monsterId: null })));
    }
    return cs;
  };
  const hasResolvedFoes = s => s.monsters.some(m => !!monsterOf(m.monsterId))
    || (!!s.bossId && !!monsterOf(s.bossId))
    || s.npcs.some(x => x.side === 'foe' && !!npcOf(x.npcId));
  if (hasGateWaves(g)) {
    const s1 = waveRoster(g, 1), s2 = waveRoster(g, 2), sAll = waveRoster(g, 'all');
    if (hasResolvedFoes(s1) && hasResolvedFoes(s2)) {
      const countOf = s => s.monsters.reduce((n, m) => n + m.count, 0) + (s.bossId ? 1 : 0) + s.npcs.reduce((n, x) => n + x.count, 0);
      const namesOf = s => [
        ...s.monsters.map(m => `${m.count} ${monsterOf(m.monsterId)?.name || 'Unknown monster'}`),
        ...(s.bossId ? [`1 ${monsterOf(s.bossId)?.name || 'Unknown boss'}`] : []),
        ...s.npcs.map(x => `${x.count} ${npcOf(x.npcId)?.name || 'Unknown NPC'} (${x.side === 'party' ? 'ally' : 'foe'})`),
      ].join(', ');
      const waves = [
        { id: '1', label: `Wave 1 (${countOf(s1)}: ${namesOf(s1)})`, rows: joining => gateCombatants(1, joining), rosterRows: joining => gateRosterRows(1, joining), allyNpcIds: joining => gateWaveAllies(1, joining) },
        { id: '2', label: `Wave 2 (${countOf(s2)}: ${namesOf(s2)})`, rows: joining => gateCombatants(2, joining), rosterRows: joining => gateRosterRows(2, joining), allyNpcIds: joining => gateWaveAllies(2, joining) },
        { id: 'all', label: `${sAll.npcs.length ? 'All waves' : 'All monsters'} (${countOf(sAll)})`, rows: joining => gateCombatants('all', joining), rosterRows: joining => gateRosterRows('all', joining), allyNpcIds: joining => gateWaveAllies('all', joining) },
      ];
      return api.combat.startFlow([], {
        gateId: g.id,
        title: `Start fight: ${g.name}`,
        body: `Choose a wave and who fights in this ${g.rank}-rank gate.`,
        scalesWithParty: true,
        waves,
        wave: prefill.wave ?? String(activeGateWave(g)),
        partyKeys: prefill.partyKeys,
        directStart: prefill.directStart,
      });
    }
  }
  const sAll = waveRoster(g, 'all');
  if (!hasResolvedFoes(sAll)) { ui.toast('Gates', 'This gate has no foes.', { kind: 'warning' }); return false; }
  const monCount = sAll.monsters.reduce((n, m) => n + (monsterOf(m.monsterId) ? m.count : 0), 0) + (sAll.bossId && monsterOf(sAll.bossId) ? 1 : 0);
  const npcCount = sAll.npcs.reduce((n, x) => n + (npcOf(x.npcId) ? x.count : 0), 0);
  const parts = [
    ...(monCount ? [`${monCount} monster${monCount === 1 ? '' : 's'}`] : []),
    ...(npcCount ? [`${npcCount} NPC${npcCount === 1 ? '' : 's'}`] : []),
  ];
  // the combat view links the fight to the gate and marks the gate as fought in the same write (fight-save.ts `fought`)
  return api.combat.startFlow([], {
    gateId: g.id,
    title: `Start fight: ${g.name}`,
    body: `${parts.join(' and ')} from this ${g.rank}-rank gate. Choose who fights.`,
    scalesWithParty: true,
    rosterRows: joining => gateRosterRows('all', joining),
    buildFoes: joining => gateCombatants('all', joining),
    allyNpcIds: joining => gateWaveAllies('all', joining),
    partyKeys: prefill.partyKeys,
    directStart: prefill.directStart,
  });
}

/** @param {import('./app.ts').App} app */
export function register(app) {
  const { store, ui } = app;
  const { esc } = ui;
  const api = app.api;

  const day = () => store.get().world.day;
  const gate = id => store.get().gates.find(g => g.id === id) || null;
  /** When a world step writes its log line, and how many lines the log keeps (session-log.ts). */
  const stamp = () => ({ at: new Date().toISOString(), cap: app.rules().logCap });
  /** When a step happens: now, today's day key at the save's reset hour, and the rules (hunter.js `dayNow`). */
  const dayNow = () => ({ ...stepTime(store.get(), new Date()), R: app.rules() });
  /** What makes the id of a message a write here posts unique (protocol.ts `newEvent`): this phone, now, a random part. */
  const stampNow = () => ({ device: store.get().settings.deviceId, now: Date.now(), rand: cryptoRandom() });
  const monsterOf = id => api.bestiary.get(id);
  const npcOf = id => api.npcs.get(id);
  const xpOf = id => {
    const m = monsterOf(id); if (m) return monsterXp(m, app.rules());
    const n = npcOf(id); return n ? npcXp(n, app.rules()) : 0;
  };

  // ── spawn ──
  /** @type {import('../core/api.ts').GatesApi['spawn']} */
  function spawn(o = {}) {
    const { gate, monsters } = roll(o);
    return ui.wrote('! Gate', store.apply('gate-spawn', s => spawnGate(s, gate, monsters, stamp()))) ? gate : null;
  }
  /** @type {import('../core/api.ts').GatesApi['roll']} */
  function roll({ rank, type, name, difficulty } = {}) {
    const R = app.rules();
    const roll = rollGate(R, { rank: RANKS.includes(rank) ? rank : undefined, type: oneOf(type, SPAWN_TYPES, undefined), name }, api.bestiary.list(), cryptoRandom);
    // a rank with no monsters in the bestiary gets generated ones, so a gate always has monsters and a boss
    const made = [];
    const make = boss => {
      const m = { ...api.bestiary.statBlock(roll.rank, { boss, name: placeholderName(roll.rank, boss), type: 'Gate' }), placeholder: /** @type {const} */ (true), id: store.id('m') };
      made.push(m); return m.id;
    };
    const today = day();
    /** @type {import('../core/gates/gate.ts').Gate} */
    const base = parseGate({ ...newGate(), id: store.id('g'), name: roll.name, rank: roll.rank, type: roll.type, breakDay: today + roll.breakDays,
      monsters: roll.pack.map(p => ({ monsterId: p.monsterId ?? make(false), count: p.count })), bossId: roll.bossId ?? make(true), notes: '', createdDay: today });
    const g = difficulty !== undefined && difficulty !== R.fight.difficulty.default
      ? withDifficulty(base, [{ type: 'setGate', level: difficulty }])
      : base;
    return { gate: g, monsters: made };
  }

  // ── day advance: gates reaching breakDay become broken ──
  /**
   * A move of the world day written (`step`: world.ts `advanceDay` or `sessionStarted`), then a window for each gate it
   * broke. Answers what the step did without the save, or why nothing moved.
   */
  function moveDay(reason, step) {
    let moved = null;
    const r = store.apply(reason, s => { const m = step(s); if (isRefused(m)) return m; moved = m; return m.save; });
    if (!r.ok) return r;
    const { save: _written, ...did } = moved, broke = did.broke.map(g => ({ ...g }));
    (async () => {
      for (const g of broke) {
        const pick = await ui.warn({ tag: 'Dungeon Break', title: 'Dungeon Break',
          body: `${g.rank}-rank gate has broken: ${g.name}`, lines: ['Its monsters are coming out of the gate.'],
          actions: app.isGM() ? [{ label: 'Start fight', value: 'start', primary: true }, { label: 'Close', value: null, cancel: true }] : [{ label: 'Close', value: null, cancel: true }] });
        // the next break's window waits until this one's party picker is answered (SMX-gates-7.3b)
        if (pick === 'start') await startEncounter(g.id);
      }
    })();
    return { ok: true, ...did, broke };
  }
  /** @type {import('../core/api.ts').GatesApi['advanceDay']} */
  const advanceDay = (n = 1) => moveDay('advance-day', s => advanceWorld(s, Number(n), stamp()));
  /** @type {import('../core/api.ts').GatesApi['startSession']} */
  const startSession = backup => moveDay('session-start', s => sessionStarted(s, backup, stamp()));

  // ── encounter hand-off ──
  const gateRosterRows = (g, pick, joining = false) => gateRosterRowsOf(app, g, pick, joining);
  /** @type {import('../core/api.ts').GatesApi['startFight']} */
  const startFight = (id, opts) => startGateFight(app, id, opts);
  const startEncounter = startFight;

  /**
   * Clones a ready gate (`slug`: shipped template slug or saved ready gate id `gt<n>`) into `save.gates`.
   * @type {import('../core/api.ts').GatesApi['addTemplate']}
   */
  function addTemplate(slug) {
    const cloned = { res: null };
    const w = store.apply('gate-template-clone', s => {
      const r = cloneGateTemplate(s, slug, stamp(), app.rules());
      if (isRefused(r)) return r;
      cloned.res = r;
      return r.save;
    });
    if (!ui.wrote('! Gate', w) || !cloned.res) return null;
    const dropped = droppedNotice(cloned.res.dropped);
    if (dropped) ui.toast('Gates', dropped, { kind: 'warning' });
    return cloned.res.gate;
  }
  /**
   * Clones ready gate template `slug` and starts its fight directly on its paired seed map without a second confirm.
   * @type {import('../core/api.ts').GatesApi['startTemplate']}
   */
  async function startTemplate(slug) {
    const g = addTemplate(slug);
    if (!g) return false;
    return startGateFight(app, g.id, { directStart: true });
  }

  function enter(id) {
    ui.wrote('! Gate', store.apply('gate-enter', s => enterGate(s, id, stamp())));
  }

  // ── rewards: the gate's XP and what it still owes (src/core/gates/gate.ts). Its Clear pays what it owes. ──
  const gateXp = g => rosterXp(g, xpOf);
  const dueXp = g => xpDue(g, xpOf);

  // room players (GM device): remoteSheets() entries keyed '<deviceId>:<hunterId>', the key award events take in 'to'
  const remotes = () => api.sync.remoteSheets();
  /** The hunters in a fight: local hunter ids and remote keys, the values the clear panel's checkboxes use. */
  const fighterIds = f => new Set(f.rows.flatMap(r => (r.holder && r.holder.kind === 'local' ? [r.holder.hunterId] : r.holder && r.holder.kind === 'remote' ? [r.holder.remote] : [])));
  /**
   * Gate `id` cleared and its payees paid directly in one atomic step (`settleClearPreset`): commits any unsaved
   * unified Clear draft or un-blurred numeric input edits through `gatePreset` before settling, pays local payees
   * directly, posts `[award, noted]` to remote payees via `routeFor(seat, 'clear')`, deposits stash items, and opens
   * the completion window. `hids`: local hunter ids and/or remote keys; each is paid once.
   */
  async function clearGate(id, hids, clearData) {
    const g = gate(id); if (!g) return false;
    hids = [...new Set(hids)];
    const hunters = hids.map(store.hunter).filter(Boolean), rem = remotes().filter(r => hids.includes(r.key));
    /** @type {import('../core/gates/pay.ts').Payee[]} */
    const payees = [...hunters.map(h => ({ kind: 'local', hid: h.id, name: h.name })), ...rem.map(r => ({ kind: 'remote', key: r.key, name: r.data.name }))];
    const S = api.sync, code = S.room();
    if (g.preset.at === 'paid') {
      const pay = { due: 0, xp: 0, gold: 0, crystal: 0, items: [], payees: [] };
      if (!ui.wrote('! Gate', store.apply('gate-clear', s => { const r = settleClear(s, id, pay, [], null, dayNow()); return isRefused(r) ? r : r.save; }))) return false;
      S.flush();
      await ui.system({ tag: '! Notification', kind: 'quest', title: PRESET_WORDS.clearedTitle, body: PRESET_WORDS.clearedBody(g.rank, g.name), lines: [PRESET_WORDS.paidClearedLine] });
      return true;
    }
    const inRoom = code ? { code, stamp: stampNow(), ranks: new Map(rem.map(r => [r.key, r.data.rank ?? null])) } : null;
    const done = { settled: null };
    const applied = store.apply('gate-clear', s => {
      const cur = s.gates.find(x => x.id === g.id);
      if (!cur) { const r = settleClearPreset(s, g.id, xpOf, payees, inRoom, dayNow()); return isRefused(r) ? r : r.save; }
      const prepared = (() => {
        if (cur.preset.at === 'none') {
          return gatePreset(s, g.id, { type: 'recommend', xp: clearData.xp, gold: clearData.gold, crystal: clearData.crystal, items: clearData.items });
        }
        if (!isActivePreset(cur.preset)) return s;
        const steps = [
          clearData.xp !== cur.preset.xp ? { type: /** @type {const} */ ('setXp'), xp: clearData.xp } : null,
          clearData.gold !== cur.preset.gold ? { type: /** @type {const} */ ('setGold'), gold: clearData.gold } : null,
          clearData.crystal !== cur.preset.crystal ? { type: /** @type {const} */ ('setCrystal'), crystal: clearData.crystal } : null,
        ].filter(Boolean);
        return steps.reduce((acc, ev) => (isRefused(acc) ? acc : gatePreset(acc, g.id, ev)), /** @type {import('../core/save.ts').Save | import('../core/save-step.ts').Refused} */ (s));
      })();
      if (isRefused(prepared)) return prepared;
      const r = settleClearPreset(prepared, g.id, xpOf, payees, inRoom, dayNow(), clearData.crystalByPayee);
      if (isRefused(r)) return r;
      done.settled = r;
      return r.save;
    });
    if (!ui.wrote('! Gate', applied, PRESET_WORDS.refusals)) return false;
    const settled = done.settled;
    S.flush();
    const body = PRESET_WORDS.clearedBody(g.rank, g.name);
    const stashLine = settled.stashed.length ? [PRESET_WORDS.stashedLine(settled.stashed.map(g => api.inventory.grant(g).name))] : [];
    const rlines = settled.remotePaid.map(x => `${x.name}: ${[x.rewards.xp && `+${ui.fmt(x.rewards.xp)} XP`, x.rewards.gold && `${ui.fmt(x.rewards.gold)} gold`, x.rewards.crystal && `${ui.fmt(x.rewards.crystal)} mana crystal`, ...x.rewards.items.map(g => api.inventory.grant(g).name)].filter(Boolean).join(', ') || 'no rewards'}`);
    if (settled.granted.length) { await api.combat.showParty(settled.granted, { title: PRESET_WORDS.clearedTitle, body, lines: [...rlines, ...stashLine] }); return true; }
    const noGrantLines = rlines.length
      ? [...rlines, ...stashLine]
      : payees.length ? [PRESET_WORDS.rewardedLine(payees.map(p => p.name)), ...stashLine]
      : settled.stashed.length ? [PRESET_WORDS.nobodyGotXpGold, ...stashLine] : [PRESET_WORDS.nobodyGotRewards];
    await ui.system({ tag: '! Notification', kind: 'quest', title: PRESET_WORDS.clearedTitle, body, lines: noGrantLines });
    return true;
  }

  // ── shared world (_world doc, B3): GM publishes, players read + get System windows ──
  const sync = () => api.sync;
  const room = () => sync().room();
  /** The room's solo doc (gates/solo.ts `soloDoc`): what a player's phone plays the gates open to solo runs from, within the room's bound. */
  const soloShared = () => soloDoc(store.get(), app.rules(), DOC_MAX);
  // the world doc marks solo only the gates the solo doc holds, so a player never sees Enter alone on a gate it cannot play
  const worldDoc = () => worldDocOf(store.get(), day(), new Set(soloShared().doc.gates.map(g => g.id)), store.get().world.session);
  sync().publish('world', worldDoc); // sync.ts puts it after a merge below, never before
  sync().publish('solo', () => soloShared().doc);
  let merged = { code: null, last: null }; // the room's world doc this GM phone merged last (world.ts `WorldDocStamp`)
  // S06: when another GM device wrote the room's world last, upsert it (never delete).
  function mergeWorld(docs) {
    const code = room(); if (app.seat() !== 'gm' || !code) return;
    if (merged.code !== code) merged = { code, last: null };
    const raw = docs && docs.world, w = raw && raw.data;
    if (w && raw.from !== store.get().settings.deviceId && worldDocUnmerged({ at: raw.at, from: raw.from }, merged.last)) {
      const remoteDay = w.day, local = new Map(store.get().gates.map(g => [g.id, g])), clean = w.gates;
      const same = (a, b) => a.name === b.name && a.rank === b.rank && a.type === b.type && a.status === b.status && a.breakDay === b.breakDay;
      const changes = clean.some(g => !local.has(g.id) || !same(local.get(g.id), g));
      // a world this tab could not write is merged again with the next doc: a read-only tab's banner says why
      if (changes || remoteDay > day()) {
        if (!store.apply('gate-import', s => mergeDoc(s, { day: remoteDay, gates: clean }, (g, today) => parseGate({ ...g, createdDay: today }), stamp())).ok) return;
        refreshView();
      }
      merged = { code, last: { at: raw.at, from: raw.from } };
    }
  }
  app.on('sync:docs', ({ docs }) => { if (app.seat() === 'player') onWorld(); else mergeWorld(docs); });

  /** The room's world as the GM published it, on a player's phone. */
  const sharedWorld = () => (app.seat() === 'player' ? sync().doc('world') : null);
  /** The gate news windows asked for and not answered yet, by room, kind and gate: told when answered, asked once meanwhile. */
  const asking = new Set();
  /**
   * The room's gates on a player's phone: what to tell (told.ts `gateNews`, every piece at once), each in a System window
   * (ui.system shows them one at a time), told in the campaign's told memory when the player answers it (`gateTold`),
   * so a reload while it waits shows it. The room's first look takes its gates as told, so joining replays none.
   */
  function onWorld() {
    const code = room(), w = sharedWorld(); if (!code) return;
    const gates = w ? w.gates : [];
    store.tell({ type: 'looked', room: code, gates });
    const told = store.told(), ok = [{ label: 'Understood', value: null, primary: true }];
    for (const n of gateNews(told, code, gates)) {
      const key = `${code}|${n.kind}|${n.gate.id}`, g = n.gate; if (asking.has(key)) continue;
      asking.add(key);
      const shown = n.kind === 'appeared'
        ? ui.system({ tag: '! Gate', kind: 'quest', title: 'A GATE HAS APPEARED', body: g.name, lines: [`Rank: ${g.rank}`, `Type: ${typeChip(g.type)}`, `Breaks on day ${g.breakDay}`], actions: ok })
        : ui.warn({ tag: 'Gate Break', title: 'Gate Break', body: `${g.rank}-rank gate has broken: ${g.name}`, lines: ['Its monsters are coming out of the gate.'] });
      void shown.then(() => { asking.delete(key); store.tell(gateTold(told.campaign, code, n)); });
    }
    // a live change to the room's solo rules (the GM turns timed personal gates on) ticks now, not at the next minute's
    // recheck; any other doc only redraws, so a fight's docs never write the save
    const sig = JSON.stringify(app.rules().solo);
    if (!store.readOnly && sig !== soloSig) { soloSig = sig; tick(); return; }
    tellPersonal();
    refreshView();
  }
  /** The room's solo rules this phone last ticked on, so `onWorld` ticks only when they change. */
  let soloSig = '';
  /**
   * The mounted Gates view's redraw and its paint of the solo run in flight (both set by its `mount`, null before), and a
   * panel another view asked it to open (`asked`, read and put down by the next draw, so the view opens it whether it
   * was mounted already or not).
   */
  const mounted = { render: null, paintRun: null, asked: null };
  const refreshView = () => { if (mounted.render) mounted.render(); };

  // ── solo runs (src/core/gates/solo.ts, personal.ts, sync/asked.ts; notes-2-solo.md) ──
  /**
   * Each personal gate not told yet gets its window ("A GATE HAS APPEARED"), told in the campaign's told memory when
   * answered (told.ts `hunterNews`), so a reload while it waits shows it. Deferred while a brand-new hunter has not
   * completed or skipped the Practice Gate and `RULES.tutorial.on` is enabled (`defersPersonalGatePopup`).
   */
  function tellPersonal() {
    const R = app.rules(), canAnswer = !app.isGM() && !store.readOnly, many = store.get().hunters.length > 1, ok = [{ label: 'Understood', value: null, primary: true }];
    for (const h of store.get().hunters) {
      if (defersPersonalGatePopup(h, R, canAnswer)) continue;
      const told = store.told(), topic = { of: /** @type {const} */ ('personal'), hunter: h.id }, news = hunterNews(told, h, 'personal');
      for (const g of h.solo.gates) {
        const key = `personal|${h.id}|${g.id}`; if (!news.includes(g.id) || asking.has(key)) continue;
        asking.add(key);
        void ui.system({ tag: '! Gate', kind: 'quest', title: 'A GATE HAS APPEARED', body: `${many ? `${h.name}: ` : ''}${g.name}`, lines: personalNews(g, Date.now(), R), actions: ok })
          .then(() => { asking.delete(key); store.tell({ type: 'answered', campaign: told.campaign, topic, id: g.id }); });
      }
    }
  }
  /** @type {import('../core/api.ts').GatesApi['tick']} */
  function tick() {
    if (store.readOnly) return;
    store.apply('solo-tick', s => { const r = soloTick(s, { now: new Date(), R: app.rules(), gm: app.isGM(), seed: oddsSeed() }); return isRefused(r) ? r : r.save; });
    tellPersonal();
    refreshView();
  }
  /** @type {import('../core/api.ts').GatesApi['useKey']} */
  function useKey(hid, itemId) {
    const done = { used: null };
    const w = store.apply('key-use', s => {
      const r = keyUsed(s, hid, itemId, { now: new Date(), R: app.rules(), held: readyCtx(hid).held, seed: oddsSeed() });
      if (isRefused(r)) return r;
      done.used = r;
      return r.save;
    });
    if (!ui.wrote('! Gate', w, keyUseWords(app.rules().solo.held)) || !done.used) return null;
    const g = done.used.gate, told = store.told(), key = `personal|${hid}|${g.id}`;
    asking.add(key);
    store.tell({ type: 'answered', campaign: told.campaign, topic: { of: 'personal', hunter: hid }, id: g.id });
    refreshView();
    void ui.system({
      tag: '! Gate',
      kind: 'quest',
      title: 'A GATE HAS APPEARED',
      body: g.name,
      lines: personalNews(g, Date.now(), app.rules()),
      actions: [
        { label: 'Go to Gates', value: 'gates', primary: true },
        { label: 'Understood', value: null, cancel: true },
      ],
    }).then(pick => {
      asking.delete(key);
      if (pick === 'gates') app.go('gates');
    });
    return g;
  }

  /** The room's solo gates as this phone plays them: from the room's docs on a player's phone. */
  const roomTargets = () => (app.seat() === 'player' ? soloTargets(sync().doc('world'), sync().doc('solo'), app.rules()) : []);
  /** What `soloReady` reads of the phone now, for hunter `hid`: where a world gate's run settles now (`soloRoute`) among it. */
  function readyCtx(hid) {
    const seat = app.seat(), code = room(), bound = sync().bound(), route = soloRoute(seat, code);
    return { R: app.rules(), route, held: !!api.hunter.fightOf({ hid }), nowMs: Date.now(), bound: bound ? bound.id : null,
      room: route !== 'local' ? { targets: roomTargets(), waiting: waitingGates(store.get(), route.room, hid) } : null };
  }
  /** The key of a solo gate's odds box: one per gate and hunter. */
  const oddsKeyOf = (gate, hid) => `solo:${gate.kind}:${gate.id}:${hid}`;
  /**
   * The loot a Clear of `rank` rolls (a boss's when `boss`) at the share a gate of `kind` pays (spawn.ts `lootShareOf`: a
   * personal gate `solo.lootShare`, a world gate all of it), as `soloRan` and `soloTaken` take it.
   */
  const lootOf = (rank, boss, kind) => {
    const dropped = api.inventory.rollLoot(rank, { boss, share: lootShareOf(app.rules(), kind) }) || [];
    // the player's device assigns its own item ids
    return { gold: dropped.reduce((n, e) => n + (e.kind === 'gold' ? e.gold : 0), 0), items: dropped.flatMap(e => (e.kind === 'item' ? [e.item] : [])) };
  };

  let runPhase = NO_RUN; // this phone's solo run (core gates/solo-run.ts), moved only by `runMoved`; the solo panel draws from it
  /**
   * The run after `e` (gates/solo-run.ts `runPhaseStep`), drawn: a change of phase redraws the view, so every Enter alone
   * and the run's card follow it; a new round or move count paints the run's card. False when `e` changed nothing.
   */
  function runMoved(e) {
    const next = runPhaseStep(runPhase, e);
    if (next === runPhase) return false;
    const phase = next.at !== runPhase.at;
    runPhase = next;
    if (phase) refreshView(); else if (mounted.paintRun) mounted.paintRun();
    return true;
  }

  /**
   * Hunter `hid` enters `gate` alone, unless a run is in flight on this phone (then the tap changes nothing). The run's
   * phase is `runPhase` from the tap until its window closes, whichever way it ends (`done`).
   */
  async function enterAlone(gate, hid) {
    if (!runMoved({ type: 'enter', gate, hid })) return;
    try { await runAlone(gate, hid); } finally { runMoved({ type: 'done' }); }
  }
  /**
   * The run itself: the odds read first (played out if they are not), the one question with their numbers, then one play
   * of the engine with its count on the card, then the one write (`soloRan`) and its window. Nothing is stored before the
   * write, and nothing on screen during the play tells how it goes.
   */
  async function runAlone(gate, hid) {
    const first = soloReady(store.get(), hid, gate, readyCtx(hid));
    if (isRefused(first)) { ui.toast('Gate', SOLO_REFUSAL_WORDS[first.why], { kind: 'warning' }); return; }
    const read = await api.odds.ask(oddsKeyOf(gate, hid));
    if (!read) return;
    const go = await ui.warn({ tag: 'Solo gate', title: SOLO_WORDS.confirm, body: first.target.name, lines: soloConfirmLines(read),
      actions: [{ label: SOLO_WORDS.enter, value: 'go', primary: true }, { label: SOLO_WORDS.notNow, value: null, cancel: true }] });
    if (go !== 'go') return;
    const at = readyCtx(hid), ready = soloReady(store.get(), hid, gate, at);
    if (isRefused(ready)) { ui.toast('Gate', SOLO_REFUSAL_WORDS[ready.why], { kind: 'warning' }); return; }
    const made = soloFight(ready.h, ready.target, app.rules()); if (!made) return;
    // the hunter it plays and where it settles, as they stand at the start: the write is refused if either moved
    const from = soloKey(ready.h, app.rules()), route = at.route;
    runMoved({ type: 'go' });
    // one play: the odds' machine asked for one fight, a few commands a frame, with the round and the moves as its count
    const end = await new Promise(resolve => {
      let run = oddsStep(IDLE, { type: 'ask', fight: made.fight, seed: oddsSeed(), of: 1 }, made.R);
      const frame = () => {
        const until = performance.now() + ODDS_FRAME_MS;
        while (run.state === 'running' && performance.now() < until) run = oddsStep(run, { type: 'step', commands: 1 }, made.R);
        const p = progressOf(run, made.R);
        if (p) runMoved({ type: 'played', round: p.round, moves: p.commands });
        if (run.state === 'running') requestAnimationFrame(frame); else resolve(run.state === 'done' ? run.odds.ends[0] : null);
      };
      requestAnimationFrame(frame);
    });
    if (!end) return;
    const runOf = { end, hunter: made.hunter, shadows: made.shadows, from, route }, R = app.rules();
    const toRoom = gate.kind === 'world' && route !== 'local';
    // a cleared gate's loot, rolled before the write as a Clear's is (skipped when the gate has a preset, active or paid); the GM's phone rolls a room's gate's
    const worldGate = gate.kind === 'world' ? store.get().gates.find(x => x.id === gate.id) : null;
    const loot = end.outcome === 'won' && !toRoom && !(worldGate && worldGate.preset.at !== 'none') ? lootOf(ready.target.rank, ready.target.boss, gate.kind) : { gold: 0, items: [] };
    const body = toRoom ? soloRunBody(ready.h, runOf, ready.target, sync().myKey(hid), R) : null, event = body ? sync().event('soloRun', body) : null;
    const done = { ran: null };
    const w = store.apply('solo-run', s => { const r = soloRan(s, hid, gate, runOf, loot, { day: dayNow(), ready: readyCtx(hid), event }); if (isRefused(r)) return r; done.ran = r; return r.save; });
    if (!ui.wrote('! Gate', w, SOLO_REFUSAL_WORDS)) return;
    const ran = done.ran;
    const personalWaits = gate.kind === 'personal' && ran.outcome === 'won' && !ran.keyed && !ran.granted && rewardWaits(app.seat()) && (ran.xp > 0 || loot.gold > 0 || loot.items.length > 0);
    if (toRoom || personalWaits) sync().flush();
    runMoved({ type: 'wrote' });
    const h = store.hunter(hid), m = h ? api.hunter.sheet(h).sheet : { hpMax: 0, manaMax: 0, fatigueMax: 0 };
    const sy = store.get().settings.sync, waiting = event && (sy.asked || []).find(x => x.id === event.payload.eid);
    const outcomeBody = waiting ? `${ready.target.name}. ${waitWords(waiting, sy.outbox || [])}` : ready.target.name;
    const lines = runCostLines(ran.before, ran.after, m);
    if (ran.outcome === 'won') {
      await ui.system({ tag: '! Gate', kind: 'quest', title: OUTCOME_WORDS[ran.outcome].title, body: outcomeBody, lines,
        rewards: ran.granted ? ran.granted.lines : personalWaits ? [PENDING_WORDS.waits] : [] });
    } else {
      await ui.warn({ tag: 'Solo gate', title: OUTCOME_WORDS[ran.outcome].title, body: outcomeBody, lines });
    }
    if (ran.granted) api.hunter.granted(hid, ran.granted, { popup: false });
  }

  // the GM's phone takes a player's run of the room's solo gate once by its id: clears the gate for a won run, its
  // reward waiting for the GM's approval, or answers it taken, closed or gone; a lost run enters the gate (gates/solo.ts `soloTaken`)
  app.on('sync:event', ({ event: ev }) => {
    if (app.seat() !== 'gm' || ev.type !== 'soloRun') return;
    const p = ev.payload, s = store.get(), plan = soloPlan(s, p, app.rules()), g = gate(p.gate);
    const loot = plan.kind === 'paid' && g && g.preset.at === 'none' ? lootOf(g.rank, true, 'world') : { gold: 0, items: [] };
    const body = soloAnswerBody(s, p.eid, p, plan), answer = body ? sync().event('soloAnswer', body) : null;
    const code = room(), rank = sync().remoteSheets().find(r => r.key === p.by)?.data.rank ?? null;
    if (!sync().once(p.eid, x => soloTaken(x, p, plan, answer, loot, { day: dayNow(), room: code ? { code, stamp: stampNow() } : null, rank }))) return;
    sync().flush();
    refreshView();
    ui.toast('! Gate', takenLine(s, p, plan).text, { kind: 'info' });
  });

  // ── view ──
  questGateNavCss(ui.css);
  ui.css('gates', `
.gt-top{display:flex;flex-wrap:wrap;align-items:center;gap:10px}
.gt-day{font-family:var(--font-display);font-weight:700;font-size:26px;letter-spacing:.08em;text-transform:uppercase;color:var(--ice);font-variant-numeric:tabular-nums;margin-right:auto}
.gt-gm{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end}
.gt-spawn{margin-top:12px;display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end}
.gt-list{display:flex;flex-direction:column;gap:14px;margin-top:14px}
.gate{position:relative;border:1px solid var(--border-2);border-radius:var(--radius-1);background:var(--surf-2);padding:14px 16px}
.gate.t-red{border-color:var(--red);background:rgba(58,12,20,.58)}
.gate.t-double{border-color:var(--purple)}
.gate.s-broken{border-color:var(--red)}
.gate.s-cleared,.gate.s-closed{opacity:.7}
.gt-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.gt-name{font-family:var(--font-display);font-weight:700;font-size:18px;letter-spacing:.06em;color:var(--ice);overflow-wrap:anywhere;flex:1 1 140px;min-width:0}
.gt-chip{font-size:12px;letter-spacing:.14em;text-transform:uppercase;border:1px solid currentColor;padding:2px 7px;white-space:nowrap}
.gt-chip.st-detected{color:var(--cyan)}.gt-chip.st-raiding{color:var(--green)}.gt-chip.st-broken{color:var(--red);font-weight:700}
.gt-chip.st-cleared{color:var(--gold)}.gt-chip.st-closed{color:var(--muted)}.gt-chip.ty-red{color:var(--red)}.gt-chip.ty-double{color:var(--purple)}.gt-chip.ty-normal{color:var(--cyan-dim)}
.gt-red-banner{margin:10px 0 0;padding:8px 12px;border:1px solid var(--red);background:rgba(255,77,94,.15);color:#ff9aa5;font-weight:600;font-size:13px;letter-spacing:.04em}
.gt-timer{margin:8px 0 0;font-family:var(--font-mono);font-size:13px;color:var(--cyan-dim);font-variant-numeric:tabular-nums}
.gt-timer.soon{color:var(--gold)}.gt-timer.over{color:var(--red)}
.gt-mons{list-style:none;margin:10px 0 0;padding:0;display:flex;flex-direction:column;gap:4px;font-size:14px}
.gt-mons li{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}
.gt-mons .cnt{font-family:var(--font-mono);color:var(--cyan);font-variant-numeric:tabular-nums}
.gt-mons .boss{color:var(--gold);font-weight:600}
.gt-mons .gt-wave-h{font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:var(--cyan-dim);margin-top:4px}
.gt-mons .gt-wave-h:first-child{margin-top:0}
.gt-mons .mx{font-family:var(--font-mono);font-size:12px;color:var(--muted)}
.gt-notes{margin:8px 0 0;font-size:13px;color:var(--cyan-dim);overflow-wrap:anywhere}
.gt-acts{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}
.gt-panel{margin-top:12px;border-top:1px dashed var(--line);padding-top:10px;display:flex;flex-direction:column;gap:10px}
.gt-panel .grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px}
.gt-chk{display:flex;align-items:center;gap:10px;min-height:var(--ctl-h);min-width:0;overflow-wrap:anywhere;padding:0 10px;border:1px solid var(--border-1);border-radius:var(--radius-2);background:var(--surf-1);cursor:pointer}
.gt-chk input{width:20px;height:20px;flex:0 0 auto}
.gt-mrow{display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap}
.gt-mrow .field:first-child{flex:1 1 160px;min-width:0}.gt-mrow .field.n{flex:0 0 80px}.gt-mrow .field.s{flex:1 1 136px;min-width:0}.gt-mrow .field.w{flex:0 0 118px}
.gt-npcs{border:1px solid var(--line);padding:10px;margin:0;display:flex;flex-direction:column;gap:8px;min-width:0}
.gt-npcs legend{font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:var(--cyan-dim);padding:0 6px}
.gt-pitems{display:flex;flex-direction:column;gap:8px}
.gt-prow{display:flex;flex-direction:column;gap:6px;padding:8px;border:1px solid var(--border-1);border-radius:var(--radius-2);background:var(--surf-1)}
.gt-pchk{border:0;background:none;padding:0;min-height:var(--ctl-h)}
.gt-prar{color:var(--cyan-dim);font-size:12px;margin-left:4px}
.gt-pdest{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end}
.gt-pdest .field{flex:1 1 150px;min-width:0}
.gt-pdest select{width:100%;min-width:0;min-height:var(--ctl-h)}
.gt-prm{min-height:var(--ctl-h);flex:0 0 auto;white-space:nowrap}
.gt-padd{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end}
.gt-padd .field{flex:1 1 180px;min-width:0}
.gt-padd select{width:100%;min-width:0;min-height:var(--ctl-h)}
.gt-padd button{min-height:var(--ctl-h);flex:0 0 auto}
.gt-switch{margin-top:12px;display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end}
.gt-solo{margin-top:14px;display:flex;flex-direction:column;gap:14px}
.gt-solo h3{margin:0;font-size:15px;letter-spacing:.08em;text-transform:uppercase;color:var(--cyan)}
.gt-solo [data-solorun]{margin-top:10px}
.gt-done{margin-top:18px}.gt-done summary{cursor:pointer;color:var(--cyan-dim);min-height:40px;display:flex;align-items:center}
@media (pointer:coarse),(max-width:720px){.gt-done summary{min-height:44px}}
.gt-tpls{margin-top:14px;border-top:1px solid var(--line);padding-top:4px}
.gt-tpls summary{cursor:pointer;color:var(--cyan);min-height:40px;display:flex;align-items:center;font-weight:600}
@media (pointer:coarse),(max-width:720px){.gt-tpls summary{min-height:44px}}
.gt-tpl-filter{margin-top:8px;gap:6px}
.gt-tpl-filter>button{flex:0 1 auto;min-width:44px;min-height:var(--ctl-h)}
.gt-tpl-list{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;margin-top:10px}
.gt-tpl{border:1px solid var(--border-1);border-radius:var(--radius-1);background:var(--surf-2);padding:12px 14px;min-width:0}
.gt-tpl.t-red{border-color:var(--red)}.gt-tpl.t-double{border-color:var(--purple)}
.gt-tpl-name{font-family:var(--font-display);font-weight:700;font-size:16px;letter-spacing:.04em;color:var(--ice);overflow-wrap:anywhere;flex:1 1 140px;min-width:0}
.gt-tpl-waves{font-size:12px;color:var(--cyan-dim);white-space:nowrap}
.gt-spawn .diff-ctl{flex:1 1 100%}
.diff-reset{min-height:var(--ctl-h);font-size:12px}
.diff-boss{gap:8px}
.diff-boss-body{display:flex;flex-direction:column;gap:4px}
@media (min-width:1100px){
  /* GM view: 380px left control column (World Day, Personal Gate switch, Spawner) with gate cards on the right */
  #view-gates .win:has(> .gt-spawn:not([hidden])){display:flow-root;--gt-side:380px}
  #view-gates .win:has(> .gt-spawn:not([hidden])) > :is(.gt-top,.gt-switch,.gt-spawn){float:left;clear:left;width:var(--gt-side)}
  #view-gates .win:has(> .gt-spawn:not([hidden])) > :is(.gt-switch,.gt-spawn){padding-top:12px;border-top:1px solid var(--line)}
  #view-gates .win:has(> .gt-spawn:not([hidden])) .gt-spawn > .field{flex:1 1 140px}
  #view-gates .win:has(> .gt-spawn:not([hidden])) > :is(.gt-tpls,.gt-solo,.gt-list,.gt-done){margin-left:calc(var(--gt-side) + 18px)}
  #view-gates .win:has(> .gt-spawn:not([hidden])) > .gt-tpls{margin-top:0;border-top:0;padding-top:0}
  #view-gates .win:has(> .gt-spawn:not([hidden])) > .gt-tpls + .gt-solo:not([hidden]){margin-top:14px}
  #view-gates .win:has(> .gt-spawn:not([hidden])) > .gt-tpls + .gt-solo[hidden] + .gt-list{margin-top:14px}
  #view-gates .gt-tpl-list{grid-template-columns:repeat(auto-fill,minmax(320px,1fr));align-items:start}
  #view-gates .win:has(> .gt-spawn:not([hidden])) .gt-list{display:grid;grid-template-columns:minmax(0,1fr);gap:14px;align-items:start}
  #view-gates .win:has(> .gt-spawn:not([hidden])) .gt-solo{display:grid;grid-template-columns:minmax(0,1fr);gap:14px;align-items:start}
  /* Player view: card grid with each card capped at 680px */
  #view-gates .win:has(> .gt-spawn[hidden]) :is(.gt-solo,.gt-list){display:grid;grid-template-columns:repeat(auto-fill,minmax(380px,1fr));gap:14px;align-items:start}
  #view-gates .win:has(> .gt-spawn[hidden]) .gate{max-width:680px}
  #view-gates :is(.gt-solo,.gt-list) > :is(h3,.empty){grid-column:1/-1}
  #view-gates .gate{min-width:0}
  #view-gates .gate:has(.gt-panel){grid-column:1/-1;max-width:none}
}
@media (min-width:1500px){
  /* GM view at 1500+: two card columns when more than one gate is shown; open panels still span full width */
  #view-gates .win:has(> .gt-spawn:not([hidden])) .gt-list:has(> .gate + .gate){grid-template-columns:repeat(2,minmax(0,1fr))}
  #view-gates .win:has(> .gt-spawn:not([hidden])) .gt-solo:has(> .gate + .gate){grid-template-columns:repeat(2,minmax(0,1fr))}
}
`);

  app.registerView({
    id: 'gates', label: 'Gates', icon: '◎', order: 30,
    mount(el) {
      const opts = list => list.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('');
      el.innerHTML = `<section class="win"><span class="cb"></span>${questGateNavHtml('gates')}<h2>Gates</h2>
        <div class="gt-top"><div class="gt-day" id="gt-day" aria-live="polite"></div>
          <div class="gt-gm" data-gm><button type="button" data-act="day" data-n="-1" aria-label="Go back one day">−1 day</button>
            <button type="button" data-act="day" data-n="1" aria-label="Advance one day">+1 day</button>
            <button type="button" data-act="day-n">Advance days…</button>${editToggleHtml()}</div></div>
        <div class="gt-switch" data-gm><span class="lbl">${esc(SOLO_WORDS.switch)}</span>
          <div class="seg" role="group" aria-label="${esc(SOLO_WORDS.switch)}"><button type="button" data-act="solo-on">On</button><button type="button" data-act="solo-off">Off</button></div>
          ${ui.field(SOLO_WORDS.every, `<select name="solohours" data-solohours>${opts([2, 4, 6, 8, 12, 24].map(n => [String(n), `${n} hours`]))}</select>`)}</div>
        <form class="gt-spawn" data-gm>${ui.field('Gate rank', `<select name="rank">${opts([['', 'Random'], ...RANKS.map(r => [r, r + '-rank'])])}</select>`)}
          ${ui.field('Gate type', `<select name="type">${opts([['', 'Random'], ...SPAWN_TYPES.map(t => [t, t[0].toUpperCase() + t.slice(1)])])}</select>`)}
          ${difficultySliderHtml({ idPrefix: 'gt-sp', name: 'difficulty', label: DIFFICULTY_WORDS.gateLabel, level: app.rules().fight.difficulty.default, R: app.rules() })}
          <button type="submit" class="primary">Spawn gate</button></form>
        <details class="gt-tpls" id="gt-tpls" data-gm><summary data-tpl-summary>${esc(GATE_TEMPLATE_WORDS.foldTitle(GATE_TEMPLATES.length))}</summary>
          <div class="seg gt-tpl-filter" role="group" aria-label="${esc(GATE_TEMPLATE_WORDS.filterLabel)}">
            <button type="button" data-tpl-rank="all" aria-pressed="true">${esc(GATE_TEMPLATE_WORDS.filterAll)}</button>${TEMPLATE_RANKS.map(r => `<button type="button" data-tpl-rank="${esc(r)}" aria-pressed="false">${esc(r)}</button>`).join('')}<button type="button" data-tpl-rank="S" aria-pressed="false" hidden>S</button></div>
          <div class="gt-tpl-list" id="gt-tpl-list"></div></details>
        <section class="gt-solo" id="gt-solo" aria-label="${esc(SOLO_WORDS.room)}" hidden></section>
        <div class="gt-list" id="gt-list"></div>
        <details class="gt-done" id="gt-done"><summary>Finished gates (<span id="gt-done-n">0</span>)</summary><div class="gt-list" id="gt-done-list"></div></details>
      </section>`;
      const cards = new Map(), openPanel = new Map(), clearDrafts = new Map();
      const q = s => el.querySelector(s);
      app.api.detail.wire(el, () => render());
      wireDifficultyLive(el, () => app.rules());

      /** The gates open to solo runs that the room's solo doc cannot hold (gates/solo.ts `soloDoc`), on the room's GM phone. */
      const soloLeft = () => (app.seat() === 'gm' ? soloShared().left : []);
      /** Headcount shown on a GM gate card: live fight headcount if fighting this gate, else current hunters/room players (fallback `gateParty`) plus the gate's own ally NPCs for the active wave. */
      const previewSize = g => {
        const s = store.get(), R = app.rules();
        if (s.fight && s.fightRefs && s.fightRefs.gate === g.id) {
          if (s.fight.phase !== 'setup') {
            return s.fight.sizedFor !== undefined ? { head: s.fight.sizedFor, locked: true, showNote: true } : { head: R.gateParty, locked: true, showNote: false };
          }
          return { head: Math.max(1, partyHeadcount(s.fight.rows, R)), locked: false, showNote: true };
        }
        const def = defaultParty(s.hunters, remotes(), { inRoom: app.seat() === 'gm', nowMs: sync().serverNow(), R });
        const baseCount = def.hunters.length + def.remotes.length || R.gateParty;
        const baseRows = Array.from({ length: baseCount }, () => ({ kind: /** @type {const} */ ('hunter'), side: /** @type {const} */ ('party') }));
        return { head: Math.max(1, partyHeadcount([...baseRows, ...gateRosterRows(g, activeGateWave(g), false)], R)), locked: false, showNote: true };
      };
      const hasDefaultParty = () => {
        const s = store.get(), R = app.rules();
        const def = defaultParty(s.hunters, remotes(), { inRoom: app.seat() === 'gm', nowMs: sync().serverNow(), R });
        return def.hunters.length + def.remotes.length > 0;
      };
      const sigOf = g => JSON.stringify([g, day(), app.isGM(), hasDefaultParty(), app.rules().fight.difficulty, app.rules().fight.partyScale, previewSize(g), g.mapId ? api.maps.get(g.mapId)?.name : null, (g.monsters || []).map(m => monsterOf(m.monsterId)?.name), monsterOf(g.bossId)?.name, (g.npcs || []).map(x => { const n = npcOf(x.npcId); return n ? [n.name, n.rank, n.tier, n.tweak] : null; }), soloLeft().includes(g.id), !!store.get().classOffer]);
      // the one countdown (gate.ts `countdown`), as a player's card reads it; a red gate open still adds its inside time
      const timer = g => { const c = countdown(g, day()); return g.type === 'red' && active(g) && g.status !== 'broken' ? `${c.words} · time inside runs 10x faster` : c.words; };
      const timerCls = g => countdown(g, day()).tone ?? '';

      function cardHtml(g) {
        const gm = app.isGM(), R = app.rules(), { head, locked, showNote } = previewSize(g);
        const monLi = m => { const mo = monsterOf(m.monsterId); return `<li><span class="cnt">×${esc(m.count)}</span><span>${esc(mo ? mo.name : 'Unknown monster')}</span>${mo ? `<span class="mx">${ui.fmt(monsterXp(mo, R))} XP · HP ${ui.fmt(monsterSheetOf(scaleMonsterForParty(mo, g, 'pack', head, R), R).hpMax)}</span>` : ''}</li>`; };
        const npcLi = x => {
          const n = npcOf(x.npcId), role = x.side === 'party' ? 'Ally NPC' : 'Foe NPC';
          const hp = n ? npcSheet(scaleNpcForParty(n, x.side, g, head, R), R).hpMax : null;
          const stats = n ? (x.side === 'foe' ? `${ui.fmt(npcXp(n, R))} XP · HP ${ui.fmt(hp)}` : `HP ${ui.fmt(hp)}`) : '';
          return `<li data-gate-npc="${esc(x.npcId)}"><span class="cnt">×${esc(x.count)}</span><span>${esc(n ? n.name : 'Unknown NPC')}</span><span class="mx">${esc(role)}${stats ? ` · ${stats}` : ''}</span></li>`;
        };
        const boss = g.bossId ? monsterOf(g.bossId) : null;
        const bossLi = g.bossId ? `<li class="boss"><span>Boss</span><span>${esc(boss ? boss.name : 'Unknown boss')}</span>${boss ? `<span class="mx">${ui.fmt(monsterXp(boss, R))} XP · HP ${ui.fmt(monsterSheetOf(scaleMonsterForParty(boss, g, 'boss', head, R), R).hpMax)}</span>` : ''}</li>` : '';
        const rosterHtml = hasGateWaves(g)
          ? (() => {
              const w1 = waveRoster(g, 1), w2 = waveRoster(g, 2);
              return `<li class="gt-wave-h" data-wave-head="1">Wave 1</li>${w1.monsters.map(monLi).join('')}${w1.npcs.map(npcLi).join('')}`
                + `<li class="gt-wave-h" data-wave-head="2">Wave 2</li>${w2.monsters.map(monLi).join('')}${bossLi}${w2.npcs.map(npcLi).join('')}`;
            })()
          : `${[...g.monsters.map(monLi), ...(g.npcs || []).map(npcLi)].join('') || '<li class="empty">No regular monsters.</li>'}${bossLi}`;
        const canQuick = hasDefaultParty();
        const acts = !gm ? '' : [
          can(g, 'fightStarted') && canQuick ? `<button type="button" data-act="quick-start" class="primary">${esc(GATE_TEMPLATE_WORDS.quickStartButton)}</button>` : '',
          can(g, 'fightStarted') ? `<button type="button" data-act="encounter">${esc(GATE_TEMPLATE_WORDS.startFightButton)}</button>` : '',
          can(g, 'enter') ? '<button type="button" data-act="enter">Mark as raiding</button>' : '',
          g.classOffer && g.bossFell && !store.get().classOffer ? `<button type="button" data-act="class-offer">${esc(OFFER_WORDS.gmLiftAndOfferButton)}</button>` : '',
          can(g, 'clear') && g.preset.at !== 'paid' ? `<button type="button" data-act="preset">${esc(PRESET_WORDS.button)}</button>` : '',
          can(g, 'clear') ? '<button type="button" data-act="clear" class="primary">Clear gate</button>' : '',
          '<button type="button" data-act="edit">Edit</button>',
          `<button type="button" data-act="save-ready">${esc(GATE_TEMPLATE_WORDS.saveAsReadyButton)}</button>`,
          can(g, 'close') ? '<button type="button" data-act="close">Close gate</button>' : '',
          '<button type="button" data-act="delete" class="danger" data-edit-del>Delete</button>',
        ].join('');
        const pLine = gm && g.preset.at !== 'none' ? `<div class="gt-notes" data-preset-summary>${esc(PRESET_WORDS.summary(g.preset, g.preset.at === 'paid', ui.fmt))}</div>` : '';
        const paidList = gm && g.preset.at === 'paid' && g.preset.items.some(i => i.checked)
          ? `<ul class="gt-mons" data-preset-paid aria-label="${esc(PRESET_WORDS.paidItemsLabel)}">${g.preset.items.filter(i => i.checked).map(i => `<li><span>${esc(api.inventory.grant(i.item).name)}</span><span class="mx">${esc(PRESET_WORDS.itemWentTo(destName(i.to)))}</span></li>`).join('')}</ul>` : '';
        const cfg = app.rules().gateSpawn;
        return `<article class="gate t-${esc(g.type)} s-${esc(g.status)}" data-id="${esc(g.id)}" aria-label="${esc(g.rank)}-rank ${esc(typeChip(g.type))} ${esc(g.name)}">
          <div class="gt-head">${ui.rankBadge(g.rank)}<span class="gt-name">${esc(g.name)}</span>
            <span class="gt-chip ty-${esc(g.type)}">${esc(typeChip(g.type))}</span><span class="gt-chip st-${esc(g.status)}">${esc(STATUS_LABEL[g.status] || g.status)}</span></div>
          ${g.type === 'red' ? `<div class="gt-red-banner" role="note">Red gate: no exit until the boss is defeated. Check difficulty (DC) +${esc(cfg.redDcBonus)}.</div>` : ''}
          ${g.type === 'double' && gm ? '<div class="gt-notes">Double gate. Contains a hidden second dungeon for the GM to reveal.</div>' : ''}
          <div class="gt-timer ${timerCls(g)}">${esc(timer(g))}</div>
          <ul class="gt-mons" aria-label="Monsters">${rosterHtml}</ul>
          <div class="gt-notes" data-gate-xp>Gate XP per hunter (for ${app.rules().gateParty} hunters, higher for fewer): <span data-xp-val>${ui.fmt(gateXp(g))}</span></div>
          ${gm && showNote ? `<div class="gt-notes" data-party-size>${esc(locked ? PARTY_SCALE_WORDS.cardLocked(head) : PARTY_SCALE_WORDS.cardSize(head))}</div>` : ''}
          ${gm ? `<div class="gt-notes" data-diff-summary>${esc(DIFFICULTY_WORDS.cardSummary(g.difficulty, !!g.bossId, R))}</div>` : ''}
          ${pLine}${paidList}
          ${gm && g.mapId && api.maps.get(g.mapId) ? `<div class="gt-notes">Map: ${esc(api.maps.get(g.mapId).name)}</div>` : ''}
          ${g.notes ? `<div class="gt-notes">${esc(g.notes)}</div>` : ''}
          ${gm && g.solo ? `<div class="gt-notes">${esc(SOLO_WORDS.open)}${soloLeft().includes(g.id) ? `. ${esc(SOLO_WORDS.tooBig)}` : ''}</div>` : ''}
          ${acts ? `<div class="gt-acts">${acts}</div>` : ''}
          <div class="gt-panel-slot"></div></article>`;
      }

      function build(g) {
        const node = ui.h(cardHtml(g));
        node._sig = sigOf(g);
        return node;
      }
      function reopen(node, id) {
        const entry = openPanel.get(id), slot = node.querySelector('.gt-panel-slot');
        if (!entry || !slot) return;
        const mode = entry.mode;
        const prefillMonsterId = entry.monsterId ?? null;
        const g = gate(id);
        slot.replaceChildren(ui.h(mode === 'clear' ? clearPanel(g) : mode === 'preset' ? presetPanel(g) : editPanel(g, prefillMonsterId)));
      }
      // local hunters, then room players; value = hunter id or remote key
      const payees = () => [...store.get().hunters.map(h => ({ id: h.id, name: h.name })), ...remotes().map(r => ({ id: r.key, name: r.data.name }))];
      const hunterOpts = sel => payees().map(h => `<option value="${esc(h.id)}"${h.id === sel ? ' selected' : ''}>${esc(h.name)}</option>`).join('');
      const destName = ref => { if (!ref) return PRESET_WORDS.stash; const k = refKey(ref), found = payees().find(p => p.id === k); return found ? found.name : PRESET_WORDS.stash; };
      const refOf = v => { if (!v) return null; const sk = parseSheetKey(v); return sk ? { kind: /** @type {const} */ ('remote'), remote: sk } : { kind: /** @type {const} */ ('local'), hunterId: /** @type {import('../core/ids.ts').HunterId} */ (v) }; };
      const partySizeOf = g => { const s = store.get(); if (s.fight && s.fightRefs && s.fightRefs.gate === g.id) return fighterIds(s.fight).size; return g.fought.length || payees().length || app.rules().gateParty; };
      const presetPickOpts = () => {
        const grp = (label, list) => (list.length ? `<optgroup label="${esc(label)}">${list.join('')}</optgroup>` : '');
        const o = defId => { const t = api.inventory.grant(refGrant(defId)); return `<option value="def:${esc(defId)}">${esc(t.name)} (${esc(gradeLabel(t.rar, t.grade ?? 0))})</option>`; };
        const c = api.inventory.choices();
        return `<option value="">${esc(PRESET_WORDS.pickItem)}</option>`
          + grp('Library', c.library.map(x => o(x.defId)))
          + grp('Shop', api.inventory.shop().map(t => o(t.defId)))
          + grp('Built-in', c.builtIn.map(x => o(x.defId)))
          + `<option value="__new">${esc(PRESET_WORDS.newItem)}</option>`;
      };
      /** The grant a preset pick names (`def:<id>`), or null. */
      const presetItemTpl = v => { const id = String(v).startsWith('def:') ? parseItemDefId(String(v).slice(4)) : null; return id ? refGrant(id) : null; };
      const presetItemsBlock = items => {
        const rows = items.length ? items.map(line => ({ line, it: api.inventory.grant(line.item) })).map(({ line, it }) => `<div class="gt-prow" data-prow="${esc(line.id)}" data-pname="${esc(it.name)}">
          <label class="gt-chk gt-pchk"><input type="checkbox" data-pchk="${esc(line.id)}"${line.checked ? ' checked' : ''}><span>${esc(PRESET_WORDS.payItem(it.name))}<small class="gt-prar">${esc(gradeLabel(it.rar, it.grade ?? 0))}</small></span></label>
          <div class="gt-pdest">${ui.field(PRESET_WORDS.goesTo, `<select data-pto="${esc(line.id)}"><option value="">${esc(PRESET_WORDS.stash)}</option>${hunterOpts(line.to ? refKey(line.to) : '')}</select>`)}
            <button type="button" class="danger gt-prm" data-act="preset-rm" data-pid="${esc(line.id)}" aria-label="${esc(PRESET_WORDS.removeItem)}: ${esc(it.name)}">${esc(PRESET_WORDS.removeItem)}</button></div></div>`).join('')
          : `<p class="empty">${esc(PRESET_WORDS.noItems)}</p>`;
        const add = items.length < PRESET_ITEMS_MAX
          ? `<div class="gt-padd">${ui.field(PRESET_WORDS.addItemLabel, `<select data-padd-pick>${presetPickOpts()}</select>`)}<button type="button" data-act="preset-add">${esc(PRESET_WORDS.addItem)}</button></div>` : '';
        return `<div class="lbl">${esc(PRESET_WORDS.itemsLabel)}</div><div class="gt-pitems" data-clearitems>${rows}</div>${add}`;
      };
      function presetPanel(g) {
        if (!g || !isActivePreset(g.preset)) return '';
        const p = g.preset;
        const hasGuild = store.get().hunters.some(h => h.guild) || remotes().some(r => r.data.guild);
        return `<form class="gt-panel" data-form="preset" aria-label="${esc(PRESET_WORDS.title)}">
          <div class="lbl">${esc(PRESET_WORDS.title)}</div>
          <div class="grid2">
            ${ui.field(PRESET_WORDS.xpLabel, `<input type="number" name="xp" min="0" max="${REWARD_BOUNDS.xp}" step="1" inputmode="numeric" value="${esc(p.xp)}">`)}
            ${ui.field(PRESET_WORDS.goldLabel, `<input type="number" name="gold" min="0" max="${REWARD_BOUNDS.gold}" step="1" inputmode="numeric" value="${esc(p.gold)}">`)}
            ${ui.field(PRESET_WORDS.crystalLabel, `<input type="number" name="crystal" min="0" max="${REWARD_BOUNDS.crystal}" step="1" inputmode="numeric" value="${esc(p.crystal)}">`)}</div>
          ${hasGuild ? `<div class="gt-notes" data-preset-guild-note>${esc(PRESET_WORDS.mixedGuildNote)}</div>` : ''}
          ${presetItemsBlock(p.items)}
          <div class="gt-acts"><button type="button" data-act="preset-reset">${esc(PRESET_WORDS.reset)}</button>
            <button type="button" class="danger" data-act="preset-clear">${esc(PRESET_WORDS.clear)}</button>
            <button type="button" class="primary" data-act="cancel-panel">${esc(PRESET_WORDS.closePanel)}</button></div></form>`;
      }
      // who fought this gate: the live fight started from it, else its last settled one (the gate's `fought`); none -> the active hunter only
      const fighters = g => {
        const s = store.get();
        if (s.fight && s.fightRefs && s.fightRefs.gate === g.id) return fighterIds(s.fight);
        return g.fought.length ? new Set(g.fought) : new Set([store.active().id]);
      };
      /** Per-payee mana crystal breakdown for `selectedIds` on gate `g`: uniform value or mixed guild range. */
      const crystalInfo = (g, selectedIds) => {
        const picked = [...selectedIds], n = picked.length, R = app.rules();
        if (!n) return { uniform: true, value: 0, text: '0', byPayee: new Map() };
        const remMap = new Map(remotes().map(r => [r.key, r.data]));
        const byPayee = new Map(picked.map(id => [id, clearCrystalFor(g, n, store.hunter(id) || remMap.get(id) || null, R)]));
        const vals = [...byPayee.values()], lo = Math.min(...vals), hi = Math.max(...vals);
        return { uniform: lo === hi, value: lo, text: lo === hi ? ui.fmt(lo) : `${ui.fmt(lo)} to ${ui.fmt(hi)}`, byPayee };
      };
      /** Fresh ephemeral clear draft rolled from boss loot when opening Clear on a gate with no saved preset. */
      const makeClearDraft = (g, selectedIds) => {
        const dropped = api.inventory.rollLoot(g.rank, { boss: true }) || [];
        const rolledGold = dropped.reduce((sum, e) => sum + (e.kind === 'gold' ? e.gold : 0), 0);
        const items = dropped.flatMap(e => (e.kind === 'item' ? [e.item] : [])).slice(0, PRESET_ITEMS_MAX)
          .map((item, i) => ({ id: presetLineId(i + 1), item: { ...item }, checked: true, to: null }));
        const n = selectedIds.size, R = app.rules(), c = crystalInfo(g, selectedIds);
        return {
          rolled: true, selected: new Set(selectedIds), rolledGold,
          xpLocked: false, goldLocked: false, crystalLocked: false,
          xpVal: shareEach(dueXp(g), n, R.gateParty), goldVal: shareEach(rolledGold, n, R.gateParty),
          crystalVal: c.uniform ? c.value : 0, items,
        };
      };
      /** Applies a PresetEvent to an ephemeral rolled clear draft via core `presetStep`. */
      const stepDraftItems = (plan, ev) => {
        const next = presetStep({ at: 'edited', xp: plan.xpVal, gold: plan.goldVal, crystal: plan.crystalVal, items: plan.items }, ev);
        if (next && isActivePreset(next)) { plan.items = [...next.items]; return true; }
        return false;
      };
      const clampInput = (raw, max) => { const n = Number(raw); return Number.isFinite(n) ? Math.max(0, Math.min(max, Math.trunc(n))) : 0; };
      function clearPanel(g) {
        if (g.preset.at === 'paid') {
          return `<form class="gt-panel" data-form="clear" aria-label="Clear gate">
            <div class="gt-notes">${esc(PRESET_WORDS.paidClearNote)}</div>
            <div class="gt-acts"><button type="button" data-act="cancel-panel">${esc(PRESET_WORDS.cancelClear)}</button><button type="submit" class="primary">Confirm clear</button></div></form>`;
        }
        const active = isActivePreset(g.preset), list = payees(), prev = clearDrafts.get(g.id);
        const on = prev ? new Set([...prev.selected].filter(id => list.some(h => h.id === id))) : fighters(g);
        const plan = active
          ? { rolled: false, selected: on }
          : (prev && prev.rolled ? { ...prev, selected: on } : makeClearDraft(g, on));
        clearDrafts.set(g.id, plan);
        const n = list.filter(h => on.has(h.id)).length, R = app.rules();
        const cInfo = active ? null : crystalInfo(g, on);
        const xpVal = active ? g.preset.xp : (plan.xpLocked ? plan.xpVal : shareEach(dueXp(g), n, R.gateParty));
        const goldVal = active ? g.preset.gold : (plan.goldLocked ? plan.goldVal : shareEach(plan.rolledGold, n, R.gateParty));
        const crystalVal = active ? String(g.preset.crystal) : (plan.crystalLocked ? String(plan.crystalVal) : (cInfo.uniform ? String(cInfo.value) : ''));
        const crystalPh = !active && !plan.crystalLocked && !cInfo.uniform ? ` placeholder="${esc(PRESET_WORDS.guildAutoPlaceholder(cInfo.text))}"` : '';
        const xpText = ui.fmt(n ? xpVal : 0);
        const goldText = ui.fmt(n ? goldVal : 0);
        const crystalText = n ? (active ? ui.fmt(g.preset.crystal) : (plan.crystalLocked ? ui.fmt(plan.crystalVal) : cInfo.text)) : '0';
        const items = active ? g.preset.items : plan.items;
        const noteTail = active ? PRESET_WORDS.clearNoteTailCrystal() : PRESET_WORDS.clearNoteRolledTail(g.xpPaid, ui.fmt);
        return `<form class="gt-panel" data-form="clear" aria-label="Clear gate">
          <div class="lbl">Award to</div>
          <div class="grid2">${list.map(h => `<label class="gt-chk"><input type="checkbox" name="hid" value="${esc(h.id)}"${on.has(h.id) ? ' checked' : ''}><span>${esc(h.name)}</span></label>`).join('')}</div>
          <div class="grid2">
            ${ui.field(PRESET_WORDS.xpLabel, `<input type="number" name="xp" min="0" max="${REWARD_BOUNDS.xp}" step="1" inputmode="numeric" value="${esc(xpVal)}">`)}
            ${ui.field(PRESET_WORDS.goldLabel, `<input type="number" name="gold" min="0" max="${REWARD_BOUNDS.gold}" step="1" inputmode="numeric" value="${esc(goldVal)}">`)}
            ${ui.field(PRESET_WORDS.crystalLabel, `<input type="number" name="crystal" min="0" max="${REWARD_BOUNDS.crystal}" step="1" inputmode="numeric" value="${esc(crystalVal)}"${crystalPh}>`)}</div>
          <div class="gt-notes">Each selected hunter gets <span data-clearxp>${xpText}</span> XP, <span data-cleargold>${goldText}</span> gold, and <span data-clearcrystal>${crystalText}</span> mana crystal${esc(noteTail)}</div>
          ${presetItemsBlock(items)}
          <div class="gt-acts"><button type="button" data-act="cancel-panel">${esc(PRESET_WORDS.cancelClear)}</button><button type="button" data-act="preset-reset">${esc(PRESET_WORDS.reset)}</button><button type="submit" class="primary">Confirm clear</button></div></form>`;
      }
      function editPanel(g, prefillMonsterId = null) {
        const all = api.bestiary.list();
        const allNpcs = api.npcs.list();
        const prefill = prefillMonsterId ? api.bestiary.get(prefillMonsterId) : null;
        const prefillBoss = prefill && (prefill.kind === 'boss' || prefill.kind === 'mythic') ? prefill.id : g.bossId;
        const prefillMonsters = prefill && prefill.kind !== 'boss' && prefill.kind !== 'mythic' && !g.monsters.some(x => x.monsterId === prefill.id)
          ? [...g.monsters, { monsterId: prefill.id, count: 1 }]
          : g.monsters;
        const mopt = sel => all.map(m => `<option value="${esc(m.id)}"${m.id === sel ? ' selected' : ''}>${esc(m.name)} (${esc(m.rank)}${m.kind === 'normal' ? '' : `, ${m.kind}`})</option>`).join('');
        const wopt = w => `<option value="">Single fight</option><option value="1"${w === 1 ? ' selected' : ''}>Wave 1</option><option value="2"${w === 2 ? ' selected' : ''}>Wave 2</option>`;
        const row = m => `<div class="gt-mrow" data-mrow>${ui.field('Monster', `<select name="mid">${mopt(m.monsterId)}</select>`)}${ui.field('Count', `<input type="number" name="cnt" min="1" max="${MONSTER_BOUNDS.copies}" inputmode="numeric" value="${esc(m.count)}">`).replace('class="field"', 'class="field n"')}${ui.field('Wave', `<select name="wave">${wopt(m.wave)}</select>`).replace('class="field"', 'class="field w"')}<button type="button" class="danger" data-act="rm-row" aria-label="Remove this monster">Remove</button></div>`;
        const nopt = sel => {
          const found = allNpcs.some(n => n.id === sel);
          const missing = sel && !found ? `<option value="${esc(sel)}" selected>Unknown NPC</option>` : '';
          return missing + allNpcs.map(n => `<option value="${esc(n.id)}"${n.id === sel ? ' selected' : ''}>${esc(n.name)} (${esc(n.rank)}${n.tier === 'normal' ? '' : `, ${n.tier}`})</option>`).join('');
        };
        const nsopt = side => `<option value="party"${side === 'party' ? ' selected' : ''}>Hunters (ally)</option><option value="foe"${side === 'foe' ? ' selected' : ''}>Foes</option>`;
        const nwopt = w => `<option value=""${!w ? ' selected' : ''}>All waves</option><option value="1"${w === 1 ? ' selected' : ''}>Wave 1</option><option value="2"${w === 2 ? ' selected' : ''}>Wave 2</option>`;
        const nrow = x => `<div class="gt-mrow gt-nrow" data-nrow>${ui.field('NPC', `<select name="nid">${nopt(x.npcId)}</select>`)}${ui.field('Count', `<input type="number" name="ncnt" min="1" max="${NPC_BOUNDS.copies}" inputmode="numeric" value="${esc(x.count)}">`).replace('class="field"', 'class="field n"')}${ui.field('Fights for', `<select name="nside">${nsopt(x.side)}</select>`).replace('class="field"', 'class="field s"')}${ui.field('Wave', `<select name="nwave">${nwopt(x.wave)}</select>`).replace('class="field"', 'class="field w"')}<button type="button" class="danger" data-act="rm-npc" aria-label="Remove this NPC">Remove</button></div>`;
        const sOpt = (list, sel, label = v => v) => list.map(v => `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(label(v))}</option>`).join('');
        const gNpcs = g.npcs || [];
        return `<form class="gt-panel" data-form="edit" aria-label="Edit gate">
          <div class="grid2">${ui.field('Name', `<input type="text" name="name" maxlength="60" value="${esc(g.name)}">`)}
            ${ui.field('Rank', `<select name="rank">${sOpt(RANKS, g.rank)}</select>`)}
            ${ui.field('Type', `<select name="type">${sOpt(GATE_TYPES, g.type, v => TYPE_LABEL[v] || v)}</select>`)}
            ${ui.field('Status', `<select name="status">${sOpt(Object.keys(STATUS_LABEL), g.status, v => STATUS_LABEL[v] || v)}</select>`)}
            ${ui.field('Breaks on day', `<input type="number" name="breakDay" min="1" inputmode="numeric" value="${esc(g.breakDay)}">`)}</div>
          <div class="lbl">Monsters</div><div data-rows>${prefillMonsters.map(row).join('')}</div>
          <div><button type="button" data-act="add-row">+ Add monster</button></div>
          ${ui.field('Boss', `<select name="boss"><option value="">No boss</option>${mopt(prefillBoss)}</select>`)}
          <fieldset class="gt-npcs" data-gate-npcs><legend>NPCs in this gate</legend>
            <div data-nrows>${gNpcs.map(nrow).join('')}</div>
            ${!allNpcs.length && !gNpcs.length ? '<p class="empty" data-npcs-empty>No NPCs in your library yet. Build one in the Workshop first.</p>' : ''}
            <div><button type="button" data-act="add-npc"${allNpcs.length ? '' : ' disabled'}>Add NPC to raid</button></div>
          </fieldset>
          ${difficultySliderHtml({ idPrefix: `gt-ed-${g.id}`, name: 'difficulty', label: DIFFICULTY_WORDS.gateLabel, level: effectiveGateLevel(g.difficulty, app.rules()), isSet: g.difficulty.gate.at === 'set', R: app.rules() })}
          ${bossDifficultyHtml({ idPrefix: `gt-ed-${g.id}`, gateLevel: effectiveGateLevel(g.difficulty, app.rules()), bossTrack: g.difficulty.boss, hasBoss: !!g.bossId, R: app.rules() })}
          ${(() => {
            const allMaps = api.maps.list(), customMaps = allMaps.filter(m => !isSeedMapId(m.id)), seedList = allMaps.filter(m => isSeedMapId(m.id));
            const opt = m => `<option value="${esc(m.id)}"${m.id === g.mapId ? ' selected' : ''}>${esc(m.name)}</option>`;
            const grp = (label, list) => (list.length ? `<optgroup label="${esc(label)}">${list.map(opt).join('')}</optgroup>` : '');
            return ui.field('Battle map', `<select name="map"><option value="">Open arena</option>${grp('Library', customMaps)}${grp('Built-in', seedList)}</select>`);
          })()}
          ${ui.field('Notes', `<textarea name="notes" rows="2" maxlength="500">${esc(g.notes)}</textarea>`)}
          <label class="gt-chk"><input type="checkbox" name="solo"${g.solo ? ' checked' : ''}><span>${esc(SOLO_WORDS.open)}</span></label>
          <div class="gt-notes" data-solo-npc-note>${esc(SOLO_WORDS.openNpcNote)}</div>
          <template data-row-tpl>${row({ monsterId: all[0]?.id || '', count: 1 })}</template>
          <template data-npc-tpl>${nrow({ npcId: allNpcs[0]?.id || '', count: 1, side: allNpcs[0]?.defaultSide || 'party' })}</template>
          <div class="dlg-actions"><button type="button" data-act="cancel-panel">Cancel</button><button type="submit" class="primary">Save gate</button></div></form>`;
      }

      function sharedCard(g, d) {
        const c = countdown(g, d), t = c.words, cls = c.tone ?? '';
        return `<article class="gate t-${esc(g.type)} s-${esc(g.status)}" data-id="${esc(g.id)}" aria-label="${esc(g.rank)}-rank ${esc(typeChip(g.type))} ${esc(g.name)}">
          <div class="gt-head">${ui.rankBadge(g.rank)}<span class="gt-name">${esc(g.name)}</span>
            <span class="gt-chip ty-${esc(g.type)}">${esc(typeChip(g.type))}</span><span class="gt-chip st-${esc(g.status)}">${esc(STATUS_LABEL[g.status] || g.status)}</span></div>
          ${g.type === 'red' ? '<div class="gt-red-banner" role="note">Red gate: no exit until the boss is defeated.</div>' : ''}
          <div class="gt-timer ${cls}">${esc(t)}</div></article>`;
      }
      function renderShared(w, soloShown) {
        q('#gt-day').textContent = `World day ${w.day}`;
        const act = w.gates.filter(active), fin = w.gates.filter(g => !active(g));
        const put = (box, list, msg) => { const html = list.map(g => sharedCard(g, w.day)).join('') || `<p class="empty">${esc(msg)}</p>`; if (box.dataset.sig !== html) { box.dataset.sig = html; box.innerHTML = html; } };
        put(q('#gt-list'), act, worldEmptyWords(false, soloShown));
        put(q('#gt-done-list'), fin, 'Nothing here yet.');
        q('#gt-done-n').textContent = fin.length; q('#gt-done').hidden = !fin.length;
      }
      /** One solo gate's card for hunter `h`: its monsters, its time, its odds, Enter alone, or why not; a run waiting for the GM. */
      function soloCard(gate, h, name, rank, sub, keyRank = null) {
        const ready = soloReady(store.get(), h.id, gate, readyCtx(h.id)), R = app.rules();
        const target = isRefused(ready) ? null : ready.target, made = isRefused(ready) ? null : soloFight(ready.h, ready.target, R);
        const sy = store.get().settings.sync, code = room();
        const waiting = gate.kind === 'world' && code ? (sy.asked || []).find(x => x.kind === 'solo' && x.room === code && x.hid === h.id && x.gate === gate.id) : null;
        const away = waiting && mayDismiss(waiting, sy.outbox || []);
        const mons = target ? [
          ...target.monsters.map(m => `<li><span class="cnt">×${esc(m.count)}</span><span>${esc(m.monster.name)}</span></li>`),
          ...(target.npcs || []).map(n => `<li><span class="cnt">×${esc(n.count)}</span><span>${esc(n.npc.name)}</span><span class="mx">${esc(n.side === 'party' ? 'Ally NPC' : 'Foe NPC')}</span></li>`),
        ].join('') : '';
        const line = waiting ? waitWords(waiting, sy.outbox || []) : isRefused(ready) ? SOLO_REFUSAL_WORDS[ready.why] : '';
        const acts = away ? `<button type="button" data-solo-dismiss="${esc(waiting.id)}">${esc(SOLO_WORDS.dismiss)}</button>`
          : target ? `<button type="button" class="primary" data-solo-enter${mayEnter(runPhase) ? '' : ' disabled'}>${esc(SOLO_WORDS.enter)}</button>` : '';
        const chipText = gate.kind === 'personal' ? (keyRank ? SOLO_WORDS.keyedChip : SOLO_WORDS.personalChip) : SOLO_WORDS.worldChip;
        return { key: oddsKeyOf(gate, h.id), made, html: `<article class="gate solo" data-solo="${esc(gate.kind)}:${esc(gate.id)}"${keyRank ? ` data-key-rank="${esc(keyRank)}"` : ''} aria-label="${esc(rank)}-rank solo gate ${esc(name)}">
          <div class="gt-head">${ui.rankBadge(rank)}<span class="gt-name">${esc(name)}</span><span class="gt-chip st-detected">${esc(chipText)}</span></div>
          ${sub ? `<div class="gt-timer">${esc(sub)}</div>` : ''}
          ${mons ? `<ul class="gt-mons" aria-label="Monsters">${mons}</ul>` : ''}
          <div data-odds hidden></div><div data-solorun${playingOn(runPhase, gate, h.id) ? '' : ' hidden'}></div>
          ${line ? `<div class="gt-notes" role="status">${esc(line)}</div>` : ''}
          ${acts ? `<div class="gt-acts">${acts}</div>` : ''}</article>` };
      }
      /** The solo gates first: the active hunter's personal ones with their time left, then the world's (or the room's) open to solo runs. Answers whether the section shows. */
      function renderSolo() {
        const box = q('#gt-solo'), h = store.active(), R = app.rules(), now = Date.now();
        if (!box || !h) return false;
        const showPersonal = R.solo.personal || h.solo.gates.length > 0;
        const personal = showPersonal ? byClosing(h.solo.gates).map(g => soloCard(
          { kind: 'personal', id: g.id },
          h,
          g.name,
          g.rank,
          g.keyRank ? `${closesIn(g, now)} · ${SOLO_WORDS.keyPays}` : closesIn(g, now),
          g.keyRank ?? null,
        )) : [];
        const world = app.seat() === 'player' ? roomTargets().map(t => soloCard(t.gate, h, t.name, t.rank, ''))
          : store.get().gates.filter(g => g.solo && active(g)).map(g => soloCard({ kind: 'world', id: g.id }, h, g.name, g.rank, countdown(g, day()).words));
        const html = `${showPersonal ? `<h3>${esc(SOLO_WORDS.personal)}</h3>${personal.map(c => c.html).join('') || `<p class="empty">${esc(SOLO_WORDS.none)}</p>`}` : ''}`
          + `${world.length ? `<h3>${esc(SOLO_WORDS.room)}</h3>${world.map(c => c.html).join('')}` : ''}`;
        box.hidden = !html;
        if (box.dataset.sig !== html) { box.dataset.sig = html; box.innerHTML = html; }
        const all = [...personal, ...world], boxes = box.querySelectorAll('[data-odds]');
        all.forEach((c, i) => { if (boxes[i]) api.odds.paintSolo(/** @type {HTMLElement} */ (boxes[i]), c.key, c.made); });
        paintRun();
        return !box.hidden;
      }
      /** The run in flight (`runPhase`) painted on its card as the panel holds it now: its round and moves. */
      function paintRun() {
        const h = store.active(), box = q('#gt-solo'), run = runPhase;
        if (!h || !box || run.at !== 'playing') return;
        const at = playingOn(run, run.gate, h.id), card = at && [...box.querySelectorAll('[data-solo]')].find(c => c.dataset.solo === `${run.gate.kind}:${run.gate.id}`);
        const el = card && card.querySelector('[data-solorun]');
        if (el) motion.progress(el, null, SOLO_WORDS.running(at.round, at.moves));
      }
      /** Renders the GM-only Ready gates fold list (GM-saved ready gates first, then the 10 shipped templates) filtered by rank. */
      function renderTemplates() {
        const box = q('#gt-tpl-list');
        if (!box) return;
        if (!app.isGM()) { if (box.dataset.sig) { delete box.dataset.sig; box.replaceChildren(); } return; }
        const s = store.get(), R = app.rules();
        const sumEl = q('[data-tpl-summary]');
        const totalReady = GATE_TEMPLATES.length + s.library.gates.length;
        if (sumEl) sumEl.textContent = GATE_TEMPLATE_WORDS.foldTitle(totalReady);
        const sBtn = el.querySelector('#gt-tpls [data-tpl-rank="S"]');
        const hasS = s.library.gates.some(g => g.rank === 'S');
        if (sBtn instanceof HTMLElement) {
          sBtn.hidden = !hasS;
          if (!hasS && sBtn.getAttribute('aria-pressed') === 'true') {
            sBtn.setAttribute('aria-pressed', 'false');
            el.querySelector('#gt-tpls [data-tpl-rank="all"]')?.setAttribute('aria-pressed', 'true');
          }
        }
        const activeBtn = el.querySelector('#gt-tpls [data-tpl-rank][aria-pressed="true"]');
        const filterRank = activeBtn ? activeBtn.dataset.tplRank : 'all';
        const rows = templateRows(R, oneOf(filterRank, RANKS, 'all'), s);
        const monLi = m => { const mo = monsterOf(m.monsterId); return `<li><span class="cnt">×${esc(m.count)}</span><span>${esc(mo ? mo.name : 'Unknown monster')}</span></li>`; };
        const npcLi = x => { const n = npcOf(x.npcId), role = x.side === 'party' ? 'Ally NPC' : 'Foe NPC'; return `<li><span class="cnt">×${esc(x.count)}</span><span>${esc(n ? n.name : 'Unknown NPC')}</span><span class="mx">${esc(role)}</span></li>`; };
        const html = rows.map(row => {
          const d = row.design;
          const boss = d.bossId ? monsterOf(d.bossId) : null;
          const bossLi = d.bossId ? `<li class="boss"><span>Boss</span><span>${esc(boss ? boss.name : 'Unknown boss')}</span></li>` : '';
          const roster = row.waved
            ? (() => {
                const w1 = waveRoster({ monsters: [...d.monsters], bossId: d.bossId, npcs: [...d.npcs] }, 1);
                const w2 = waveRoster({ monsters: [...d.monsters], bossId: d.bossId, npcs: [...d.npcs] }, 2);
                return `<li class="gt-wave-h">Wave 1</li>${w1.monsters.map(monLi).join('')}${w1.npcs.map(npcLi).join('')}`
                  + `<li class="gt-wave-h">Wave 2</li>${w2.monsters.map(monLi).join('')}${bossLi}${w2.npcs.map(npcLi).join('')}`;
              })()
            : `${[...d.monsters.map(monLi), ...d.npcs.map(npcLi)].join('')}${bossLi}`;
          const diffLine = row.custom && (d.difficulty.gate.at === 'set' || d.difficulty.boss.at === 'own')
            ? `<div class="gt-notes">${esc(DIFFICULTY_WORDS.cardSummary(d.difficulty, !!d.bossId, R))}</div>` : '';
          const presetLine = row.custom && d.preset.at !== 'none'
            ? `<div class="gt-notes">${esc(PRESET_WORDS.summary(d.preset, false, ui.fmt))}</div>` : '';
          const soloLine = row.custom && d.solo ? `<div class="gt-notes">${esc(SOLO_WORDS.open)}</div>` : '';
          const customActs = row.custom
            ? `<button type="button" data-act="tpl-share" data-tpl-slug="${esc(row.slug)}">${esc(GATE_TEMPLATE_WORDS.shareButton)}</button><button type="button" class="danger" data-act="tpl-del" data-tpl-slug="${esc(row.slug)}">${esc(GATE_TEMPLATE_WORDS.deleteButton)}</button>`
            : '';
          return `<article class="gt-tpl t-${esc(row.type)}" data-tpl-card="${esc(row.slug)}"${row.custom ? ' data-tpl-custom="true"' : ''} aria-label="${esc(row.rank)}-rank ${esc(typeChip(row.type))} ${esc(row.name)}">
            <div class="gt-head">${ui.rankBadge(row.rank)}<span class="gt-tpl-name">${esc(row.name)}</span>
              ${row.custom ? `<span class="gt-chip st-detected">${esc(GATE_TEMPLATE_WORDS.savedTag)}</span>` : ''}
              <span class="gt-chip ty-${esc(row.type)}">${esc(typeChip(row.type))}</span><span class="gt-tpl-waves">${esc(row.wavesText)}</span></div>
            ${row.mapLine ? `<div class="gt-notes">${esc(row.mapLine)}</div>` : ''}
            ${roster ? `<ul class="gt-mons" aria-label="Monsters">${roster}</ul>` : ''}
            ${diffLine}${presetLine}${soloLine}
            ${d.notes ? `<div class="gt-notes">${esc(d.notes)}</div>` : ''}
            <div class="gt-acts"><button type="button" class="primary" data-act="tpl-start" data-tpl-slug="${esc(row.slug)}">${esc(GATE_TEMPLATE_WORDS.startButton)}</button><button type="button" data-act="tpl-clone" data-tpl-slug="${esc(row.slug)}">${esc(GATE_TEMPLATE_WORDS.addButton)}</button>${customActs}</div></article>`;
        }).join('');
        if (box.dataset.sig !== html) { box.dataset.sig = html; box.innerHTML = html; }
      }
      function render() {
        const gm = app.isGM();
        el.querySelectorAll('[data-gm]').forEach(n => { n.hidden = !gm; });
        renderTemplates();
        const S = app.rules().solo;
        el.querySelectorAll('[data-act=solo-on],[data-act=solo-off]').forEach(b => b.setAttribute('aria-pressed', String((b.dataset.act === 'solo-on') === S.personal)));
        const hours = q('[data-solohours]');
        if (hours) {
          const field = hours.closest('.field');
          if (field) field.hidden = !S.personal;
          if (hours.value !== String(S.hours)) { if (![...hours.options].some(o => o.value === String(S.hours))) hours.append(new Option(`${S.hours} hours`, String(S.hours))); hours.value = String(S.hours); }
        }
        const soloShown = renderSolo();
        const w = sharedWorld();
        if (w) { cards.clear(); renderShared(w, soloShown); return; }
        for (const k of ['#gt-list', '#gt-done-list']) { const b = q(k); if (b.dataset.sig) { delete b.dataset.sig; b.replaceChildren(); } }
        q('#gt-day').textContent = `World day ${day()}`;
        const gates = store.get().gates;
        // a panel asked for from another view (the fight's end, or Put in a gate from Monster Maker): open, its card drawn again with it
        const ask = mounted.asked; mounted.asked = null;
        if (ask && ask.mode === 'spawn') {
          const form = q('.gt-spawn');
          if (form) {
            const sel = form.querySelector('select[name=rank]');
            if (sel && ask.rank) sel.value = ask.rank;
            if (sel instanceof HTMLElement) sel.focus();
            form.scrollIntoView?.({ block: 'nearest' });
          }
        } else if (ask && gates.some(g => g.id === ask.id)) {
          openPanel.set(ask.id, ask.monsterId ? { mode: ask.mode, monsterId: ask.monsterId } : { mode: ask.mode });
          cards.delete(ask.id);
        }
        // a Clear or Preset panel stays open only while its gate can still be cleared (and preset not paid)
        for (const g of gates) {
          const m = openPanel.get(g.id)?.mode;
          if ((m === 'clear' && !can(g, 'clear')) || (m === 'preset' && (!can(g, 'clear') || !isActivePreset(g.preset)))) { openPanel.delete(g.id); clearDrafts.delete(g.id); }
        }
        const act = gates.filter(active), fin = gates.filter(g => !active(g));
        const fill = (box, list, emptyMsg) => {
          const els = list.map(g => {
            let node = cards.get(g.id);
            if (!node || (node._sig !== sigOf(g) && !openPanel.has(g.id))) { node = build(g); cards.set(g.id, node); reopen(node, g.id); }
            return node;
          });
          if (!els.length) { box.replaceChildren(ui.h(`<p class="empty">${esc(emptyMsg)}</p>`)); return; }
          if (els.length !== box.children.length || els.some((n, i) => box.children[i] !== n)) box.replaceChildren(...els);
        };
        fill(q('#gt-list'), act, worldEmptyWords(gm, soloShown));
        fill(q('#gt-done-list'), fin, 'Nothing here yet.');
        q('#gt-done-n').textContent = fin.length;
        q('#gt-done').hidden = !fin.length;
        for (const id of [...cards.keys()]) if (!gates.some(g => g.id === id)) { cards.delete(id); openPanel.delete(id); clearDrafts.delete(id); }
      }
      const refresh = id => { const g = gate(id); if (!g) return; const n = build(g); cards.set(id, n); reopen(n, id); render(); };
      mounted.render = render;
      mounted.paintRun = paintRun;

      /** Run `id` put away: a taken one only after the question, since it gives up the GM's pay (sync/asked.ts `STOP_WAITING`). */
      async function dismissRun(id) {
        const sy = store.get().settings.sync, w = (sy.asked || []).find(x => x.id === id);
        if (w && shownOf(w, sy.outbox || []).state === 'taken'
          && !await ui.confirm({ title: STOP_WAITING.title, body: STOP_WAITING.body, danger: true, confirmLabel: STOP_WAITING.confirm })) return;
        if (ui.wrote('! Gate', store.apply('solo-dismiss', s => askDismissed(s, id)))) render();
      }

      el.addEventListener('click', async e => {
        const solo = e.target.closest('[data-solo-enter],[data-solo-dismiss]');
        if (solo) {
          const card = solo.closest('[data-solo]'), [kind, id] = card.dataset.solo.split(':'), h = store.active();
          if (solo.hasAttribute('data-solo-dismiss')) { await dismissRun(solo.dataset.soloDismiss); return; }
          if (h) await enterAlone(kind === 'personal' ? { kind: 'personal', id } : { kind: 'world', id }, h.id);
          return;
        }
        const rankBtn = e.target.closest('[data-tpl-rank]');
        if (rankBtn && app.isGM()) {
          el.querySelectorAll('#gt-tpls [data-tpl-rank]').forEach(x => x.setAttribute('aria-pressed', String(x === rankBtn)));
          renderTemplates();
          return;
        }
        const b = e.target.closest('[data-act]'); if (!b) return;
        const act = b.dataset.act, card = b.closest('.gate'), id = card && card.dataset.id;
        if (!app.isGM()) return;
        if (act === 'tpl-clone') {
          const g = api.gates.addTemplate(b.dataset.tplSlug || '');
          if (!g) return;
          const map = g.mapId ? api.maps.get(g.mapId) : null;
          ui.toast('Gates', GATE_TEMPLATE_WORDS.addedToast(g.name, map ? map.name : GATE_TEMPLATE_WORDS.openArena), { kind: 'info' });
          return;
        }
        if (act === 'tpl-start') { await api.gates.startTemplate(b.dataset.tplSlug || ''); return; }
        if (act === 'tpl-share') { const slug = b.dataset.tplSlug || ''; if (slug) await api.share.entry('gates', slug); return; }
        if (act === 'tpl-del') {
          const bp = store.get().library.gates.find(x => x.id === (b.dataset.tplSlug || ''));
          if (!bp) return;
          if (await ui.confirm({ title: GATE_TEMPLATE_WORDS.deleteTitle(bp.name), body: GATE_TEMPLATE_WORDS.deleteBody, danger: true, confirmLabel: GATE_TEMPLATE_WORDS.deleteConfirm })) {
            if (ui.wrote('Gates', store.apply('library-gate-del', atLibrary(l => removeEntry(l, 'gates', bp.id))))) {
              ui.toast('Gates', GATE_TEMPLATE_WORDS.deletedToast(bp.name));
            }
          }
          return;
        }
        if (act === 'save-ready') {
          const g = gate(id); if (!g) return;
          const existing = store.get().library.gates;
          const baseName = (g.name || '').trim() || `${g.rank}-Rank Gate`;
          const suggested = namedLike(existing, baseName, null) ? copyName(baseName, existing.map(x => x.name), GATE_BOUNDS.name) : baseName;
          const picked = await ui.promptText({
            tag: 'Gates',
            title: GATE_TEMPLATE_WORDS.savePromptTitle,
            body: GATE_TEMPLATE_WORDS.savePromptBody,
            label: GATE_TEMPLATE_WORDS.savePromptLabel,
            value: suggested,
            maxlength: GATE_BOUNDS.name,
            confirmLabel: GATE_TEMPLATE_WORDS.savePromptConfirm,
            validate: v => {
              const trimmed = v.trim();
              if (!trimmed) return savedWords('gate', trimmed).blank;
              if (namedLike(store.get().library.gates, trimmed, null)) return savedWords('gate', trimmed).taken;
              return null;
            },
          });
          if (picked === null) return;
          const bp = blueprintFromGate(g, picked);
          if (!bp) { ui.toast('Gates', savedWords('gate', picked).blank, { kind: 'warning' }); return; }
          const newId = store.id('gt');
          if (ui.wrote('Gates', store.apply('library-gate-save', atLibrary(l => saveEntry(l, 'gates', { ...bp, id: newId }))), savedWords('gate', bp.name))) {
            ui.toast('Gates', GATE_TEMPLATE_WORDS.savedToast(bp.name));
          }
          return;
        }
        if (act === 'solo-on' || act === 'solo-off') {
          const on = act === 'solo-on';
          ui.wrote('Gates', store.apply('gm-rules', s => withRuleLog(s, soloRuleSet(s, { personal: on }), ruleSwitchSaid('solo.personal', on), new Date().toISOString(), app.rules().logCap)), RULE_SAVE_WORDS);
          return;
        }
        if (act === 'day') ui.wrote('Gates', advanceDay(Number(b.dataset.n)));
        else if (act === 'day-n') { const n = await ui.promptNum({ title: 'Advance world day', label: 'Days to advance (use a negative number to go back)', value: 5, min: -30, max: 365 }); if (n) ui.wrote('Gates', advanceDay(n)); }
        else if (act === 'enter') enter(id);
        else if (act === 'quick-start') void startFight(id, { directStart: true });
        else if (act === 'encounter') startEncounter(id);
        else if (act === 'class-offer') { const g = gate(id); if (g) api.classUi.openOffer(g.id); }
        else if (act === 'clear' || act === 'edit') { if (act === 'clear') clearDrafts.delete(id); openPanel.set(id, { mode: act }); refresh(id); cards.get(id)?.querySelector('.gt-panel input,.gt-panel select')?.focus(); }
        else if (act === 'preset') {
          const g = gate(id); if (!g || !can(g, 'clear') || g.preset.at === 'paid') return;
          if (g.preset.at === 'none') {
            const rec = recommendPreset(g, partySizeOf(g), xpOf, app.rules(), lootPool(app.rules()), cryptoRandom);
            if (!ui.wrote('! Gate', store.apply('gate-preset', s => gatePreset(s, g.id, rec)), PRESET_WORDS.refusals)) return;
          }
          clearDrafts.delete(id);
          openPanel.set(id, { mode: 'preset' }); refresh(id); cards.get(id)?.querySelector('.gt-panel input')?.focus();
        }
        else if (act === 'preset-reset') {
          const g = gate(id); if (!g) return;
          if (isActivePreset(g.preset)) {
            const rec = recommendPreset(g, partySizeOf(g), xpOf, app.rules(), lootPool(app.rules()), cryptoRandom);
            if (ui.wrote('! Gate', store.apply('gate-preset', s => gatePreset(s, g.id, rec)), PRESET_WORDS.refusals)) refresh(id);
          } else {
            const f = b.closest('form'), on = f ? new Set([...f.querySelectorAll('input[name=hid]:checked')].map(i => i.value)) : fighters(g);
            clearDrafts.set(id, makeClearDraft(g, on));
            refresh(id);
          }
        }
        else if (act === 'preset-clear') {
          const g = gate(id); if (!g) return;
          if (ui.wrote('! Gate', store.apply('gate-preset', s => gatePreset(s, g.id, { type: 'clear' })), PRESET_WORDS.refusals)) { openPanel.delete(id); clearDrafts.delete(id); refresh(id); }
        }
        else if (act === 'preset-rm') {
          const g = gate(id), pid = parsePresetLineId(b.dataset.pid); if (!g || !pid) return;
          if (isActivePreset(g.preset)) {
            if (ui.wrote('! Gate', store.apply('gate-preset', s => gatePreset(s, g.id, { type: 'removeItem', id: pid })), PRESET_WORDS.refusals)) refresh(id);
          } else {
            const d = clearDrafts.get(id);
            if (d && d.rolled && stepDraftItems(d, { type: 'removeItem', id: pid })) refresh(id);
          }
        }
        else if (act === 'preset-add') {
          const g = gate(id), pick = b.closest('form')?.querySelector('[data-padd-pick]'); if (!g || !pick) return;
          const v = pick.value; if (!v) return;
          const tpl = v === '__new' ? await api.loot.ref({}) : presetItemTpl(v);
          if (!tpl) return;
          if (isActivePreset(g.preset)) {
            if (ui.wrote('! Gate', store.apply('gate-preset', s => gatePreset(s, g.id, { type: 'addItem', item: tpl, to: null })), PRESET_WORDS.refusals)) refresh(id);
          } else {
            const d = clearDrafts.get(id);
            if (d && d.rolled && stepDraftItems(d, { type: 'addItem', item: tpl, to: null })) refresh(id);
          }
        }
        else if (act === 'cancel-panel') { openPanel.delete(id); clearDrafts.delete(id); refresh(id); }
        else if (act === 'close') { if (await ui.confirm({ title: 'Close this gate?', body: 'A closed gate can no longer break.', confirmLabel: 'Close gate' })) ui.wrote('! Gate', store.apply('gate-close', s => closeGate(s, id, stamp()))); }
        else if (act === 'delete') { const g = gate(id); if (await ui.confirm({ title: 'Delete this gate?', body: g ? `You cannot undo deleting ${g.name}.` : 'You cannot undo deleting this gate.', danger: true, confirmLabel: 'Delete gate' })) ui.wrote('! Gate', store.apply('gate-delete', s => deleteGate(s, id))); }
        else if (act === 'add-row') { const f = b.closest('form'); f.querySelector('[data-rows]').appendChild(ui.h(f.querySelector('[data-row-tpl]').innerHTML)); }
        else if (act === 'rm-row') b.closest('[data-mrow]').remove();
        else if (act === 'add-npc') {
          const f = b.closest('form'), tpl = f.querySelector('[data-npc-tpl]');
          if (tpl) { f.querySelector('[data-npcs-empty]')?.remove(); f.querySelector('[data-nrows]').appendChild(ui.h(tpl.innerHTML)); }
        }
        else if (act === 'rm-npc') b.closest('[data-nrow]').remove();
      });

      const syncClearSummary = (f, g) => {
        const x = f.querySelector('[data-clearxp]'), gd = f.querySelector('[data-cleargold]'), cr = f.querySelector('[data-clearcrystal]');
        if (!x || !gd || !cr || !g) return;
        const pickedIds = new Set([...f.querySelectorAll('input[name=hid]:checked')].map(i => i.value)), n = pickedIds.size;
        const d = clearDrafts.get(g.id);
        if (d) d.selected = pickedIds;
        if (isActivePreset(g.preset)) {
          const xpVal = clampInput(f.xp?.value ?? g.preset.xp, REWARD_BOUNDS.xp);
          const goldVal = clampInput(f.gold?.value ?? g.preset.gold, REWARD_BOUNDS.gold);
          const crVal = clampInput(f.crystal?.value ?? g.preset.crystal, REWARD_BOUNDS.crystal);
          x.textContent = ui.fmt(n ? xpVal : 0);
          gd.textContent = ui.fmt(n ? goldVal : 0);
          cr.textContent = ui.fmt(n ? crVal : 0);
          return;
        }
        if (!d || !d.rolled) return;
        const R = app.rules(), cInfo = crystalInfo(g, pickedIds);
        if (!d.xpLocked) { d.xpVal = shareEach(dueXp(g), n, R.gateParty); if (f.xp) f.xp.value = String(d.xpVal); }
        if (!d.goldLocked) { d.goldVal = shareEach(d.rolledGold, n, R.gateParty); if (f.gold) f.gold.value = String(d.goldVal); }
        if (!d.crystalLocked) {
          d.crystalVal = cInfo.uniform ? cInfo.value : 0;
          if (f.crystal) {
            f.crystal.value = cInfo.uniform ? String(cInfo.value) : '';
            f.crystal.placeholder = cInfo.uniform ? '' : PRESET_WORDS.guildAutoPlaceholder(cInfo.text);
          }
        }
        x.textContent = ui.fmt(n ? d.xpVal : 0);
        gd.textContent = ui.fmt(n ? d.goldVal : 0);
        cr.textContent = n ? (d.crystalLocked ? ui.fmt(d.crystalVal) : cInfo.text) : '0';
      };
      el.addEventListener('input', e => {
        const f = e.target.closest('form[data-form=clear]');
        if (!f || !app.isGM()) return;
        const id = f.closest('.gate').dataset.id, g = gate(id), t = e.target;
        if (!g || (t.name !== 'xp' && t.name !== 'gold' && t.name !== 'crystal')) return;
        const d = clearDrafts.get(id);
        if (d && d.rolled) {
          if (t.name === 'xp') { d.xpLocked = true; d.xpVal = clampInput(t.value, REWARD_BOUNDS.xp); }
          else if (t.name === 'gold') { d.goldLocked = true; d.goldVal = clampInput(t.value, REWARD_BOUNDS.gold); }
          else if (t.name === 'crystal') {
            if (t.value === '') { d.crystalLocked = false; }
            else { d.crystalLocked = true; d.crystalVal = clampInput(t.value, REWARD_BOUNDS.crystal); }
          }
        }
        syncClearSummary(f, g);
      });
      el.addEventListener('change', e => {
        // a refused change draws the select back from the rules (render)
        if (e.target.matches('[data-solohours]') && app.isGM()) {
          const hrs = Number(e.target.value), f = ruleFieldByPath('solo.hours');
          if (!ui.wrote('Gates', store.apply('gm-rules', s => {
            const next = soloRuleSet(s, { hours: hrs });
            return f ? withRuleLog(s, next, ruleFieldSaid(f, hrs), new Date().toISOString(), app.rules().logCap) : next;
          }), RULE_SAVE_WORDS)) render();
          return;
        }
        if (e.target.matches('form[data-form=edit] [data-nrow] select[name=nid]') && app.isGM()) {
          const npc = npcOf(e.target.value), sideSel = e.target.closest('[data-nrow]')?.querySelector('select[name=nside]');
          if (npc && sideSel) sideSel.value = npc.defaultSide;
          return;
        }
        const pf = e.target.closest('form[data-form=preset],form[data-form=clear]');
        if (pf && app.isGM()) {
          const id = pf.closest('.gate').dataset.id, g = gate(id), t = e.target; if (!g) return;
          const isClear = pf.dataset.form === 'clear';
          const syncSummary = () => {
            const g2 = gate(id), sEl = cards.get(id)?.querySelector('[data-preset-summary]');
            if (g2 && sEl && g2.preset.at !== 'none') sEl.textContent = PRESET_WORDS.summary(g2.preset, g2.preset.at === 'paid', ui.fmt);
            if (isClear && g2) syncClearSummary(pf, g2);
          };
          if (t.name === 'hid' && isClear) { syncClearSummary(pf, g); return; }
          if (t.name === 'xp' || t.name === 'gold' || t.name === 'crystal') {
            if (isActivePreset(g.preset)) {
              const n = Number(t.value);
              if (ui.wrote('! Gate', store.apply('gate-preset', s => gatePreset(s, g.id, t.name === 'xp' ? { type: 'setXp', xp: n } : t.name === 'gold' ? { type: 'setGold', gold: n } : { type: 'setCrystal', crystal: n })), PRESET_WORDS.refusals)) syncSummary();
            } else if (isClear) {
              const d = clearDrafts.get(id);
              if (d && d.rolled) {
                if (t.name === 'xp') { d.xpLocked = true; d.xpVal = clampInput(t.value, REWARD_BOUNDS.xp); }
                else if (t.name === 'gold') { d.goldLocked = true; d.goldVal = clampInput(t.value, REWARD_BOUNDS.gold); }
                else if (t.name === 'crystal') {
                  if (t.value === '') { d.crystalLocked = false; }
                  else { d.crystalLocked = true; d.crystalVal = clampInput(t.value, REWARD_BOUNDS.crystal); }
                }
                syncClearSummary(pf, g);
              }
            }
            return;
          }
          if (t.dataset.pchk) {
            const pid = parsePresetLineId(t.dataset.pchk); if (!pid) return;
            if (isActivePreset(g.preset)) {
              if (ui.wrote('! Gate', store.apply('gate-preset', s => gatePreset(s, g.id, { type: 'toggleItem', id: pid, checked: t.checked })), PRESET_WORDS.refusals)) syncSummary();
            } else {
              const d = clearDrafts.get(id);
              if (d && d.rolled) stepDraftItems(d, { type: 'toggleItem', id: pid, checked: t.checked });
            }
            return;
          }
          if (t.dataset.pto) {
            const pid = parsePresetLineId(t.dataset.pto); if (!pid) return;
            if (isActivePreset(g.preset)) {
              if (ui.wrote('! Gate', store.apply('gate-preset', s => gatePreset(s, g.id, { type: 'assignItem', id: pid, to: refOf(t.value) })), PRESET_WORDS.refusals)) syncSummary();
            } else {
              const d = clearDrafts.get(id);
              if (d && d.rolled) stepDraftItems(d, { type: 'assignItem', id: pid, to: refOf(t.value) });
            }
            return;
          }
          return;
        }
      });
      el.addEventListener('submit', async e => {
        e.preventDefault();
        const f = e.target;
        if (!app.isGM()) return;
        if (f.classList.contains('gt-spawn')) {
          const difficulty = parseDifficultyLevel(Number(f.difficulty?.value)) ?? undefined;
          const g = spawn({ rank: oneOf(f.rank.value, RANKS, undefined), type: oneOf(f.type.value, SPAWN_TYPES, undefined), difficulty });
          if (!g) return;
          ui.toast('Gates', `Detected ${g.rank}-rank ${g.type} gate: ${g.name}.`);
          return;
        }
        const id = f.closest('.gate').dataset.id, kind = f.dataset.form;
        if (kind === 'clear') {
          const g = gate(id), hids = [...f.querySelectorAll('input[name=hid]:checked')].map(i => i.value);
          const d = clearDrafts.get(id);
          const activePreset = g && isActivePreset(g.preset) ? g.preset : null;
          const items = activePreset ? activePreset.items : (d && d.rolled ? d.items : []);
          const hasStashItems = g && g.preset.at !== 'paid' && items.some(i => i.checked);
          if (!(g && g.preset.at === 'paid') && !hids.length && !(await ui.confirm(hasStashItems ? PRESET_WORDS.confirmNoHuntersWithStash : PRESET_WORDS.confirmNoHunters))) return;
          const cInfo = g && !activePreset && d && d.rolled && !d.crystalLocked ? crystalInfo(g, new Set(hids)) : null;
          const clearData = {
            xp: clampInput(f.xp?.value ?? (activePreset ? activePreset.xp : 0), REWARD_BOUNDS.xp),
            gold: clampInput(f.gold?.value ?? (activePreset ? activePreset.gold : 0), REWARD_BOUNDS.gold),
            crystal: cInfo ? (cInfo.uniform ? cInfo.value : 0) : clampInput(f.crystal?.value ?? (activePreset ? activePreset.crystal : 0), REWARD_BOUNDS.crystal),
            items,
            crystalByPayee: cInfo && !cInfo.uniform ? cInfo.byPayee : undefined,
          };
          // the panel closes before the write, so the redraw the write makes draws no Clear on a cleared gate; a refused Clear opens it again
          openPanel.delete(id);
          if (!(await clearGate(id, hids, clearData))) { openPanel.set(id, { mode: 'clear' }); return; }
          clearDrafts.delete(id);
        } else if (kind === 'edit') {
          const rows = [...f.querySelectorAll('[data-mrow]:not([data-nrow])')].map(r => {
            const mid = monsterId(r.querySelector('[name=mid]').value);
            const w = Number(r.querySelector('[name=wave]')?.value);
            return mid ? { monsterId: mid, count: copiesOf(r.querySelector('[name=cnt]').value), ...(w === 1 || w === 2 ? { wave: /** @type {import('../core/gates/gate.ts').GateWave} */ (w) } : {}) } : null;
          }).filter(Boolean);
          const npcLines = [...f.querySelectorAll('[data-nrow]')].map(r => {
            const nid = parseNpcId(r.querySelector('[name=nid]')?.value);
            if (!nid) return null;
            const cnt = Math.max(1, Math.min(NPC_BOUNDS.copies, Math.trunc(Number(r.querySelector('[name=ncnt]')?.value)) || 1));
            const side = oneOf(r.querySelector('[name=nside]')?.value, NPC_SIDES, 'party');
            const w = Number(r.querySelector('[name=nwave]')?.value);
            return { npcId: nid, count: cnt, side, ...(w === 1 || w === 2 ? { wave: /** @type {import('../core/gates/gate.ts').GateWave} */ (w) } : {}) };
          }).filter(Boolean);
          openPanel.delete(id);
          const g = gate(id);
          // a refused edit keeps the panel open with what was typed: nothing redraws it
          if (g && !ui.wrote('! Gate', store.apply('gate-edit', s => editGate(s, id, { name: f.name.value, rank: oneOf(f.rank.value, RANKS, g.rank), type: oneOf(f.type.value, GATE_TYPES, g.type),
            breakDay: Number(f.breakDay.value), monsters: rows, bossId: monsterId(f.boss.value), npcs: npcLines, notes: f.notes.value, mapId: f.map.value || null, status: oneOf(f.status.value, GATE_STATUSES, g.status), solo: f.solo ? f.solo.checked : g.solo,
            difficultyEvents: readEditDifficultyEvents(f, g.difficulty, app.rules()) }, stamp(), app.rules())))) { openPanel.set(id, { mode: 'edit' }); return; }
        }
        refresh(id);
      });
      render();
    },
    update() { refreshView(); },
  });

  // ── combat:end with a gateId offers to mark the gate cleared (and Offer classes on a classOffer gate, GM only) ──
  app.on('combat:end', async ({ fight, gateId, offerClasses }) => {
    const g = gateId ? gate(gateId) : null;
    if (!g || !can(g, 'clear') || !app.isGM()) return;
    if (g.bossId && !g.bossFell) return;
    const withOffer = !!offerClasses && offerClasses === g.id;
    const body = withOffer
      ? `Did the party clear "${g.name}" (${g.rank}-rank)? ${OFFER_WORDS.gatePromptNote}`
      : `Did the party clear "${g.name}" (${g.rank}-rank)?`;
    /** @type {import('./ui.js').SystemAction[]} */
    const actions = [
      { label: 'Not yet', value: null, cancel: true },
      ...(withOffer ? [{ label: OFFER_WORDS.gmLiftAndOfferButton, value: 'offer' }] : []),
      { label: 'Mark gate cleared', value: 'clear', primary: true },
    ];
    const pick = await ui.system({ tag: '! Notification', kind: 'quest', title: 'Gate cleared?', body, actions });
    if (pick === 'offer') { api.classUi.openOffer(g.id); return; }
    if (pick !== 'clear') return;
    mounted.asked = { id: g.id, mode: 'clear' };
    app.go('gates');
    refreshView();
  });

  /**
   * Write-free helper: opens Gates to put monster `mid` in a gate (direct Edit form for a lone open gate,
   * quick gate picker when two or more gates are open, or the Spawn gate form with a toast when no gate is open).
   */
  async function openGateForMonster(mid) {
    if (!app.isGM()) return;
    const m = monsterOf(mid);
    if (!m) return;
    const open = store.get().gates.filter(active);
    if (!open.length) {
      mounted.asked = { mode: 'spawn', rank: m.rank };
      app.go('gates');
      refreshView();
      ui.toast('Gates', 'No open gate. Spawn one first.', { kind: 'info' });
      return;
    }
    const target = open.length === 1 ? open[0] : await (async () => {
      const pickedId = await ui.system({
        chrome: 'dialog',
        title: 'Put in a gate',
        body: `Choose an open gate for ${m.name}.`,
        layout: 'list',
        actions: [
          ...open.map(g => ({ label: `${g.name} (${g.rank}-rank)`, value: g.id })),
          { label: 'Cancel', value: null, cancel: true },
        ],
      });
      return pickedId ? open.find(g => g.id === pickedId) ?? null : null;
    })();
    if (!target) return;
    mounted.asked = { id: target.id, mode: 'edit', monsterId: m.id };
    app.go('gates');
    refreshView();
  }

  app.api.gates = { spawn, roll, advanceDay, startSession, tick, useKey, startFight, addTemplate, startTemplate, openGateForMonster };
}
