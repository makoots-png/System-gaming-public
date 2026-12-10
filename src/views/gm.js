// gm.js (U11): the GM screen. Party board, awards, System broadcast, quest/gate shortcuts, roll tables,
// rules editor, session log and world day. Everything is called through app.api.X at call time (stub or real).
import { RANKS, dueAt as dueIn, parseOverrides, refusalWords } from '../edge/rules.ts';
import { STAT_KEYS, STAT_SHORT } from '../core/stats.ts';
import { SLOTS, SLOT_LABELS } from '../core/registry/items.ts';
import { can, vitalChipsOf } from '../core/hunter/vitals.ts';
import { chipDef, ofLife } from '../core/hunter/chips.ts';
import { RAISE_CHIPS, debtChip, debtStep, paysDebt } from '../core/hunter/revive-standing.ts';
import { GUILD_WORDS, clearPreviewLine, guildChip, guildGoldStep, takesGuildCut } from '../core/hunter/guild.ts';
import { CAP_DISPLAY_CHOICES, CAP_DISPLAY_WORDS, capDisplayChip, capDisplayOptionLabel, parseCapDisplay, setCapDisplay } from '../core/hunter/progress.ts';
import { gmSource } from '../core/effects.ts';
import { playerHeld } from '../core/combat/fight-save.ts';
import { parseSheetKey, sheetKeyOf } from '../core/ids.ts';
import { oneOf } from '../core/one-of.ts';
import { standsFor } from '../core/protocol.ts';
import { weighed, weighsFor, weightOf, weightOn, weightStep, weightsJoined } from '../core/table-weight.ts';
import { cheatSheet } from './rulesref.js';
import { bundleMaker } from './reward-editor.js';
import { UNFINISHED_ROWS, isEmptyReward, newRewards, rewardLines, stripRewardJob } from '../core/rewards.ts';
import { canonicalRareClass, canonicalUniqueClass } from '../core/registry/jobs.ts';
import { plainJobRefusalText, uniqueJobRefusalText } from '../core/hunter/grant.ts';
import { GIVE_HOLD_MS, SHELF_WORDS, readRecent, recentGives } from '../core/registry/bundles.ts';
import { giveShelf } from './give-shelf.js';
import { LOG_KINDS } from '../core/save.ts';
import { questOffer } from '../core/hunter/quests.ts';
import { SECRET_WORDS, questReaches } from '../core/hunter/quest-secret.ts';
import { pickables, sheetName, visibleLocalHunters } from '../core/party.ts';
import { tapWords } from '../core/sync/taps.ts';
import { BACKUP_WORDS, backupSaveErrorWords } from '../core/room-backup.ts';
import { damageTypeSet, featsSwitched, primerRuleSet, resetRuleNumbers, resetTable, writeTable } from '../core/rules.ts';
import { RULE_SAVE_WORDS, roomRulesFits, rulesSaved, rulesWritten } from '../core/hunter/build.ts';
import { RULE_CHANGE_WORDS, changedOverrideCount, ruleChangesOf } from '../core/rule-sheet.ts';
import { PRIMER_WORDS } from '../core/first-run.ts';
import { DAMAGE_HELP_LINE, DAMAGE_SHORT, DAMAGE_TYPES, DAMAGE_WORD, damageTypeOf, isDamage } from '../core/combat/damage-type.ts';
import { DEFAULT_GRIEVOUS_PCT, GRIEVOUS_MIN, grievousCapPct, grievousCutOf, hasTieredGrievousCut, parseGrievousCut, withGrievousCut } from '../core/combat/grievous.ts';
import { BUILT_IN_ABILITY_DAMAGE_ROWS, DAMAGING_STATUS_KEYS, DEFAULT_ATTACK_ROWS, KEYSTONE_DAMAGE_ROWS, isShippedStatusDef, statusDamageTypeOf, statusWithDamageType } from '../core/registry/damage-catalog.ts';
import { BUILT_IN_STATUSES } from '../core/registry/statuses.ts';
import { removeStatus, saveStatus } from '../core/library.ts';
import { atHunter, atLibrary } from '../core/save-step.ts';
import { CHRONICLE_WORDS, FEATS_SWITCH_WORDS, boardLine } from '../core/hunter/chronicle-view.ts';
import { BLANK_DRAFT, awardKeepsPending, awardSaid, draftStep, gmAward, sendApproves, sendDeals, sendGives, sent, tieStands } from '../core/award.ts';
import { PENDING_WORDS, localHunter, pendingApproveAll, pendingApproved, pendingAwardEvent, pendingEdited, pendingHeard, pendingOf, pendingRefused, rewardWaits, waitingIn } from '../core/hunter/pending.ts';
import { LOOT_WORDS, dropDealt, dropLine, dropWaiting, lootOffered } from '../core/gates/pay.ts';
import { SPAWN_TYPES, activeGateWave, can as canGate, hasGateWaves } from '../core/gates/gate.ts';
import { GATE_TEMPLATE_WORDS, TEMPLATE_RANKS, templateRows } from '../core/gates/templates.ts';
import { DIFFICULTY_WORDS, parseDifficultyLevel } from '../core/gates/difficulty.ts';
import { difficultySliderHtml, wireDifficultyLive } from './difficulty-control.js';
import { stepTime } from '../core/day.ts';
import { isRefused } from '../core/save-step.ts';
import { askToNotify, notifyState } from '../edge/notify.ts';
import { pick } from '../edge/roll.ts';
import * as motion from './motion.ts';
import { compareTimes } from '../core/day.ts';
import { postNews } from '../core/sync/connection.ts';
import { running } from '../core/story/run.ts';
import { WORD_WORDS, gmWords } from '../core/sync/word.ts';
import { raisedLine } from '../core/hunter/grant.ts';
import { NPC_NAME_SEEDS } from '../core/registry/npcs.ts';
import { STARTER_WORDS, starterGate } from '../core/starter.ts';
import { LEDGER_WORDS } from '../core/ledger-copy.ts';
import { ledgerOpenAtMount } from '../core/ledger.ts';
import { loadStarterCampaign } from './starter.js';
import { statusTipAttrs } from './tooltip.ts';

/** The Make row on the GM Prep tab: a kind the Workshop makes and its button. */
const MAKE = [['status', 'Status'], ['item', 'Item'], ['skill', 'Skill'], ['monster', 'Monster'], ['bundle', 'Bundle']];
const GM_TABS = [{ id: 'live', label: 'Live' }, { id: 'prep', label: 'Prep' }];
const GM_TAB_IDS = ['live', 'prep'];
const PREP_SECS = ['cheat', 'stories', 'classes', 'tables', 'rules'];
const ACTION_SHEETS = ['award', 'bcast', 'quest', 'gate'];
const ACTION_TITLES = { award: 'Award', bcast: 'System broadcast', quest: 'Issue quest', gate: 'Gates and world day' };
const PREP_JUMPS = [['bestiary', 'Bestiary'], ['shadows', 'Shadows'], ['keystones', 'Keystones']];

// ── seed roll tables (GM-editable; edits persist in rulesOverrides.gmTables, gate names in rulesOverrides.gateNames) ──
const SEED = {
  encounter: {
    E: ['Goblin pack: 4 goblins and a goblin shaman', 'Giant rats swarm out of the drains (2d6)', 'A lone Kasaka-touched wolf guards the corridor', 'Slime nest: 3 slimes, one splits when hit', 'Rogue E-rank hunter ambushes the party for their loot'],
    D: ['Orc raiding party: 3 orcs and an orc captain', 'Stone golem blocks the only exit', 'Giant spiders drop from the ceiling (1d4+2)', 'Lizardmen patrol with a tamer and two drakelings', 'Cursed knight rises from a collapsed shrine'],
    C: ['Ogre brute with two goblin war-drummers', 'Ice-bear pair guarding a frozen chamber', 'Wraith choir: 3 wraiths drain mana on hit', 'Mimic chest next to a very obvious treasure pile', 'Poison-ant queen and her soldier escort'],
    B: ['Minotaur warlord and his gore-hounds', 'Blood-red knights, four strong, in perfect formation', 'Basilisk lair: petrification gaze every other round', 'Shadow assassin duo hunting the strongest hunter', 'A mage tower of mirrors: duplicates of the party attack'],
    A: ['Cerberus-class gatekeeper with three heads and three initiative slots', 'Demon noble and two bound knights', 'Dragon wyrmling brood with a mother returning in 3 rounds', 'Commander-grade soldier ant and its honor guard', 'Ancient lich fragment tethered to the room'],
    S: ['Archdemon sovereign, phase one', 'Ruler-class entity: reality shifts each round', 'Calamity beast rampaging through the gate break', 'Monarch envoy offers a deal and an ambush', 'The gate itself is a creature'],
  },
  urgent: [
    'Rescue the survivors | A hunter team is trapped inside the gate. Reach them before the timer runs out. | 150',
    'Kill the escaped boss | A boss crossed over into the city. Eliminate it. | 300',
    'Protect the supply convoy | Escort the convoy to the Association branch without losses. | 120',
    'Seal the unstable gate | The gate pulses red. Clear it or evacuate the block. | 250',
    'Retrieve the stolen relic | A thief hunter fled with a relic. Bring it back. | 180',
    'Survive the ambush | An unknown force targets you. Survive until reinforcements arrive. | 100',
  ],
  npc: NPC_NAME_SEEDS,
  whisper: [
    'The System is watching.', 'You have not been forgotten.', 'The weak do not get to choose.', 'A new gate opens somewhere near you.',
    'Your level will not save you from a stronger gate.', 'The Player is stronger than yesterday.', 'Rest. The next gate will not wait.',
    'Your shadow is longer than it should be.', 'Daily quest pending. Failure carries a penalty.', 'Arise.',
  ],
};
const TABLES = [
  { id: 'encounter', label: 'Random fight (by rank)', ranked: true },
  { id: 'urgent', label: 'Urgent quest generator' },
  { id: 'gate', label: 'Gate names' },
  { id: 'npc', label: 'NPC hunter names (Korean / Japanese)' },
  { id: 'loot', label: 'Random loot (by rank)', ranked: true, noEdit: true },
  { id: 'whisper', label: 'System whisper' },
];
const SYS_KINDS = ['info', 'quest', 'warning', 'penalty', 'levelup', 'arise'];
const SYS_KIND_LABEL = { info: 'Info', quest: 'Quest', warning: 'Warning', penalty: 'Penalty', levelup: 'Level up', arise: 'Arise' };
const LOG_KIND_LABEL = { system: 'System', award: 'Awards', quest: 'Quests', gate: 'Gates', combat: 'Fights', rank: 'Ranks', use: 'Reported uses', story: 'Stories', trade: 'Trades', word: 'Player words', answer: 'GM answers' };
// broadcast presets (System voice): [label, tag, kind, title, body]
const PRESETS = [
  ['Emergency Quest', '! Emergency Quest', 'warning', 'EMERGENCY QUEST', 'An emergency quest has been issued. Failure to respond carries a penalty.'],
  ['Skill Acquired', '! Notification', 'info', 'SKILL ACQUIRED', 'You have acquired a new skill.'],
  ['Gate Break Warning', '! Warning', 'warning', 'GATE BREAK WARNING', 'A gate has not been cleared in time. Its monsters will come out into the world.'],
  ['Penalty Zone', '! Penalty', 'penalty', 'PENALTY ZONE', 'You have failed the daily quest. Survive for 4 hours to clear the penalty.'],
  ['Level Restriction Lifted', '! Notification', 'levelup', 'LEVEL RESTRICTION LIFTED', 'The level restriction has been lifted.'],
];

const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const int = v => Math.trunc(Number(v)) || 0;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** @param {import('./app.ts').App} app */
export function register(app) {
  const { store, ui } = app;
  const { esc } = ui;
  const A = () => app.api; // never cache function refs: stubs are replaced by owners
  const S = () => store.get();
  /** The ids of the hunters picked in each action sheet (`targetList`'s `id`): independent Sets so Award, Broadcast, and Quest never couple. */
  const pickers = { award: new Set(), bcast: new Set(), quest: new Set() };
  let root = null;       // view body, set on mount
  /** @type {null | { kind: 'inspect'; hid: string; remote: boolean; tab: 'gear' | 'skills'; fudgeOpen: boolean; trigger: HTMLElement | null } | { kind: 'award' | 'bcast' | 'quest' | 'gate'; trigger: HTMLElement | null }} */
  let activeSheet = null;
  /** @type {Partial<Record<import('../core/api.ts').GmSectionId, boolean>>} */
  const open = matchMedia('(max-width:720px)').matches ? { party: true } : matchMedia('(min-width:1100px)').matches ? { party: true } : { cheat: true, party: true };

  const ov = () => (isObj(S().rulesOverrides) ? S().rulesOverrides : {});
  const ovPublic = () => { const o = { ...ov() }; delete o.gmTables; return o; };
  /** The rule overrides after `fn` (a function of src/core/rules.ts from the overrides to the next), and `said` (a log line), in one write. */
  const setOv = (fn, said = []) => gmWrite('gm-rules', d => ({ ...d, rulesOverrides: fn(isObj(d.rulesOverrides) ? d.rulesOverrides : {}) }), [], said);
  /** A line of the session log the GM view says (src/core/session-log.ts `Said`). */
  const line = (kind, title, text, hunterId = null) => ({ kind, hunterId, title: String(title), text: String(text) });
  /**
   * `change` (a step on the save, or none), the room events posted and the lines said, in one write (src/core/award.ts
   * `sent`): a GM action is written whole or not at all. The outbox sends what it posted after the write. Answers whether
   * it wrote; a refused write is told (ui.js `wrote`).
   */
  function gmWrite(why, change, events, said, words) {
    const S = A().sync, code = events.length ? S.room() : null;
    const w = store.apply(why, s => { const x = change ? change(s) : s; return isRefused(x) ? x : sent(x, { room: code, events, said }, { at: new Date().toISOString(), cap: app.rules().logCap }); });
    if (!ui.wrote('GM', w, words)) return false;
    if (code) S.flush();
    return true;
  }
  const addLog = (kind, title, text, hunterId = null) => gmWrite('gm-log', null, [], [line(kind, title, text, hunterId)]);
  /** A built room event this phone may post: the event, or why not (no room; a body the room would refuse). */
  const postableEvent = ev => (app.seat() === 'alone' ? { why: 'noRoom' } : ev ? { ev } : { why: 'notEvent' });
  /** A room event of `type` this phone may post: the event, or why not (no room; a body the room would refuse). */
  const postable = (type, body) => postableEvent(A().sync.event(type, body));
  const room = () => A().sync.room();
  const remotes = () => A().sync.remoteSheets();
  const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
  /** HP, mana and fatigue with their maxima, as the hunter's own sheet shows them (`hunter.sheet`). */
  const vitalsOf = h => { const d = A().hunter.sheet(h); return { hp: d.hp, hpMax: d.sheet.hpMax, mana: d.mana, manaMax: d.sheet.manaMax, fatigueMax: d.sheet.fatigueMax }; };
  const $ = sl => (root && root.querySelector(sl)) || document.getElementById('gm-sheet')?.querySelector(sl) || null;
  const say = (id, text, bad = false) => {
    const e = $(id) || document.querySelector(id);
    if (e) { e.textContent = text; e.classList.toggle('bad', !!bad); }
    if (id === '#gm-board-msg') {
      const ins = document.getElementById('gm-inspect-msg');
      if (ins) { ins.textContent = text; ins.classList.toggle('bad', !!bad); }
    }
  };
  const clock = iso => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

  ui.css('gm', `
.gm-tabs{position:sticky;top:0;z-index:20;display:flex;flex-wrap:nowrap;gap:6px;padding:4px 0 6px;margin:0 0 8px;background:var(--surf-0);border-bottom:1px solid var(--border-1)}
.gm-tabs>button{flex:1 1 0;min-height:var(--ctl-h);min-width:0;display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:0 10px}
.gm-room-strip{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin:0 0 10px;padding:8px 12px;border:1px solid var(--border-1);border-radius:var(--radius-1);background:var(--surf-1)}
.gm-room-strip .gm-room{margin:0;flex:1 1 200px;min-width:0}
.gm-live-day{font-family:var(--font-mono);font-size:13px;font-weight:700;font-variant-numeric:tabular-nums;padding:3px 9px;border:1px solid var(--border-2);border-radius:4px;background:var(--surf-2);color:var(--ice);white-space:nowrap;flex:0 0 auto}
.gm-room-strip #gm-end-night{min-height:var(--ctl-h);padding:4px 10px;white-space:nowrap;flex:0 0 auto}
.gm-actions{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 12px}
.gm-actions>button{flex:1 1 auto;min-height:var(--ctl-h);padding:6px 10px;white-space:nowrap}
.gm-sh-pane{display:flex;flex-direction:column;gap:8px;min-width:0}
.gm-sh-pane[hidden]{display:none}
.gm-sheet input[type=text],.gm-sheet input[type=number],.gm-sheet select,.gm-sheet textarea{width:100%;box-sizing:border-box}
.gm-sheet textarea{font-family:var(--font-mono);font-size:13px;resize:vertical;min-height:90px}
.gm-sheet .ui-sheet-foot{position:sticky;bottom:0;z-index:2;margin:12px 0 0;padding:10px 0 calc(12px + var(--sab));background:var(--surf-2);border-top:1px solid var(--border-1)}
.gm-sheet .ui-sheet-foot .gm-msg{flex:1 1 0;min-width:0;margin:0;align-self:center;text-align:left}
.gm-sheet .ui-sheet-foot button{min-height:var(--ctl-h);flex:0 0 auto}
.gm-g-sec{display:flex;flex-direction:column;gap:6px;padding-bottom:10px;border-bottom:1px solid var(--border-1);min-width:0}
.gm-g-sec:last-of-type{border-bottom:0;padding-bottom:0}
.gm-g-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 8px}
.gm-g-filter{display:flex;flex-wrap:wrap;gap:4px;max-width:100%}
.gm-g-filter>button{flex:0 1 auto;min-width:44px;min-height:var(--ctl-h);padding:4px 8px;font-size:13px}
.gm-g-list{display:flex;flex-direction:column;min-width:0}
.gm-g-list>.empty{margin:2px 0}
.gm-g-row{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px 10px;padding:8px 0;border-bottom:1px solid var(--line-hair);min-width:0}
.gm-g-row:last-child{border-bottom:0;padding-bottom:2px}
.gm-g-info{display:flex;flex-direction:column;gap:2px;flex:1 1 160px;min-width:0}
.gm-g-top{display:flex;align-items:center;gap:6px;min-width:0}
.gm-g-name{font-size:14px;font-weight:700;color:var(--ice);overflow-wrap:anywhere;min-width:0;line-height:1.25}
.gm-g-meta{font-size:12px;color:var(--muted);overflow-wrap:anywhere;line-height:1.3}
.gm-g-acts{display:flex;flex-wrap:wrap;gap:6px;align-items:center;flex:0 0 auto}
.gm-g-acts button{min-height:var(--ctl-h);padding:6px 10px;white-space:nowrap}
.gm-story-pill{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 10px;padding:6px 12px;border:1px solid var(--border-2);border-radius:var(--radius-2);background:var(--surf-1);font-size:13px;color:var(--ice)}
.gm-story-pill[hidden]{display:none}
.gm-story-pill button{min-height:var(--ctl-h)}
.gm-prep-top{display:flex;flex-direction:column;gap:8px;margin:0 0 12px;padding:10px 12px;border:1px solid var(--border-1);border-radius:var(--radius-1);background:var(--surf-1)}
.gm-prep-jumps{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.gm-prep-jumps button{min-height:var(--ctl-h);padding:4px 10px;font-size:13px}
.gm-sec>.gm-body{margin-top:4px}
.gm-sec h2{padding:0}
.gm-hsum{font-size:13px;color:var(--cyan-dim);letter-spacing:.04em;text-transform:none;font-family:var(--font-body,inherit);font-weight:400;overflow-wrap:anywhere;min-width:0}
.gm-hsum{flex:0 1 auto;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gm-sec h2:has(.gm-hsum)::after{display:none}
.gm-tog{flex:0 1 auto;background:none;border:0;box-shadow:none;padding:0 4px 0 0;min-height:40px;font:inherit;letter-spacing:inherit;text-transform:inherit;color:inherit;text-align:left;display:inline-flex;align-items:center;gap:8px}
.gm-tog:hover{box-shadow:none}
.gm-tog .ar{font-size:12px;color:var(--cyan-dim)}
.gm-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px 10px;margin-bottom:10px}
.gm-grid .wide{grid-column:1/-1}
.gm-sec input[type=text],.gm-sec input[type=number],.gm-sec select,.gm-sec textarea{width:100%;box-sizing:border-box}
.gm-sec textarea{font-family:var(--font-mono);font-size:13px;resize:vertical;min-height:110px}
.gm-chk{display:flex;align-items:center;gap:8px;min-height:40px;padding:0 10px;border:1px solid var(--border-1);border-radius:var(--radius-2);background:var(--surf-2);cursor:pointer;overflow-wrap:anywhere}
.gm-chk input{width:20px;height:20px;flex:0 0 auto;margin:0}
.gm-targets{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;margin-bottom:10px}
.gm-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px}
.gm-card{border:1px solid var(--border-1);border-radius:var(--radius-2);background:var(--surf-2);padding:0;min-width:0;overflow:hidden}
.gm-card.remote{border-style:dashed}
.gm-card-btn{display:flex;flex-direction:column;gap:6px;width:100%;min-height:44px;padding:10px 12px;margin:0;border:0;border-radius:0;background:transparent;box-shadow:none;color:inherit;font:inherit;text-align:left;cursor:pointer;min-width:0;box-sizing:border-box}
.gm-card-btn:hover{background:rgba(77,216,255,.05);box-shadow:none}
.gm-card-top{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;width:100%;min-width:0}
.gm-card-who{flex:1 1 88px;min-width:0;display:flex;flex-direction:column;gap:1px}
.gm-card-name{font-size:15px;font-weight:700;color:var(--ice);overflow-wrap:anywhere;line-height:1.2}
.gm-card-sub{font-size:12px;color:var(--muted);letter-spacing:.03em;overflow-wrap:anywhere;line-height:1.2}
.gm-card-end{display:inline-flex;flex-wrap:wrap;align-items:center;gap:4px 6px;flex:0 1 auto;max-width:100%;margin-left:auto}
.gm-card-chev{font-size:12px;color:var(--cyan-dim);white-space:nowrap}
.gm-pres-dot{display:inline-block;width:8px;height:8px;border-radius:50%;flex:none;background:var(--muted)}
.gm-pres-dot[data-pres=online]{background:var(--green)}
.gm-pres-dot[data-pres=away]{background:var(--gold)}
.gm-turn-pill{font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;padding:2px 6px;border-radius:4px;background:rgba(77,216,255,.16);border:1px solid var(--cyan);color:var(--cyan);white-space:nowrap}
.gm-card-bars{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center}
.gm-cbar{flex:1 1 100px;min-width:0}
.gm-cbar .bar{border:0;height:8px}
.gm-cbar .bar-head{margin-bottom:2px}
.gm-cbar .bar-nums{font-size:12px;font-variant-numeric:tabular-nums}
.gm-ft-pill{font-size:12px;font-family:var(--font-mono);font-variant-numeric:tabular-nums;padding:1px 6px;border:1px solid var(--border-1);border-radius:4px;color:var(--purple);white-space:nowrap}
.gm-fudge-chip{border-color:var(--gold);color:var(--gold)}
.gm-wfold{border:1px solid var(--border-1);border-radius:var(--radius-2);background:var(--surf-1);padding:4px 10px;margin:0 0 10px}
.gm-wfold>summary{cursor:pointer;min-height:var(--ctl-h);display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:13px;color:var(--cyan-dim);letter-spacing:.04em}
.gm-wfold[open]>summary{margin-bottom:6px}
.gm-wfold-sum{color:var(--gold);font-family:var(--font-mono);font-size:12px;font-variant-numeric:tabular-nums}
.gm-sheet.ui-sheet{display:flex;flex-direction:column;gap:8px;padding-bottom:0}
.gm-sheet.ui-sheet[hidden]{display:none}
.gm-sh-title{display:flex;align-items:center;gap:8px;min-width:0;flex:1 1 auto}
.gm-sh-title h2{margin:0;font-size:16px;font-weight:700;color:var(--ice);text-transform:none;letter-spacing:0;overflow-wrap:anywhere}
.gm-sh-sub{font-size:12px;color:var(--muted);overflow-wrap:anywhere}
.gm-sh-body{display:flex;flex-direction:column;gap:12px;min-width:0;padding-bottom:calc(12px + var(--sab))}
.gm-ins-fight{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:6px 0 6px 10px;border-left:2px solid var(--cyan);background:var(--surf-1);font-size:12px;color:var(--ice)}
.gm-ins-ctrl{display:flex;flex-direction:column;gap:6px;padding:10px 0 0;border-top:1px solid var(--border-1);min-width:0}
.gm-ins-ctrl input[type=text],.gm-ins-ctrl select{width:100%;box-sizing:border-box}
.gm-ifudge{border-top:1px solid var(--line-hair);padding:4px 0 0;margin-top:4px}
.gm-ifudge>summary{cursor:pointer;min-height:var(--ctl-h);display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:13px;color:var(--cyan-dim)}
.gm-ifudge[open]>summary{margin-bottom:6px}
.gm-ins-snap{display:flex;flex-direction:column;gap:8px;padding:10px 0 0;border-top:1px solid var(--border-1);min-width:0}
.gm-ins-snap-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px}
.gm-ins-tabs{display:flex;gap:6px;width:100%}
.gm-ins-tabs>button{flex:1 1 0;min-height:var(--ctl-h);padding:4px 8px}
.gm-ins-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}
.gm-ins-stat{display:flex;flex-direction:column;align-items:center;padding:6px 4px;border-radius:var(--radius-2);background:var(--surf-1);font-variant-numeric:tabular-nums;min-width:0}
.gm-ins-stat .st-k{font-size:12px;letter-spacing:.1em;color:var(--cyan-dim)}
.gm-ins-stat .st-v{font-family:var(--font-display);font-weight:700;font-size:16px;color:var(--ice)}
.gm-ins-stat .st-m{font-family:var(--font-mono);font-size:12px;color:var(--cyan)}
.gm-ins-kv{display:flex;flex-wrap:wrap;gap:6px}
.gm-ins-pill{font-size:12px;font-family:var(--font-mono);font-variant-numeric:tabular-nums;padding:3px 8px;border-radius:4px;background:var(--surf-1);color:var(--ice)}
.gm-ins-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
.gm-ins-list li{padding:6px 2px;border-bottom:1px solid var(--line-hair);font-size:13px;overflow-wrap:anywhere}
.gm-ins-list li:last-child{border-bottom:0}
.gm-ins-note{margin:0;padding:8px 10px;border-radius:var(--radius-2);background:var(--surf-1);font-size:13px;color:var(--ice);white-space:pre-wrap;overflow-wrap:anywhere}
.gm-chron{width:100%;min-height:var(--ctl-h);margin:6px 0 0;text-align:left;white-space:normal;overflow-wrap:anywhere}
.gm-switch{margin:0 0 14px}.gm-switch .seg{margin:6px 0}.gm-switch .seg button{min-height:var(--ctl-h);min-width:72px}
.gm-dt{margin:0 0 14px;display:flex;flex-direction:column;gap:8px}
.gm-dt-list{display:flex;flex-direction:column;gap:8px}
.gm-dt-row{display:flex;flex-direction:column;gap:4px;padding:8px 10px;border:1px solid var(--border-1);border-radius:var(--radius-2);background:var(--surf-2);min-width:0}
.gm-dt-lbl{font-size:13px;color:var(--ice);overflow-wrap:anywhere}
.gm-dt-sub{font-size:11px;color:var(--cyan-dim);margin-left:6px;letter-spacing:.06em;text-transform:uppercase}
.gm-dt-seg{display:flex;gap:4px;width:100%}.gm-dt-seg button{flex:1 1 0;min-width:0;min-height:var(--ctl-h);padding:6px 4px;font-size:13px}
.gm-dt-fold{border:1px solid var(--border-1);border-radius:var(--radius-2);background:var(--surf-2);padding:6px 10px}
.gm-dt-fold>summary{cursor:pointer;min-height:var(--ctl-h);display:flex;align-items:center;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:var(--cyan-dim)}
.gm-dt-fold[open]>summary{margin-bottom:8px}
.gm-dt-q{margin-bottom:8px}
.gm-gw-ctrl{display:flex;gap:6px;align-items:center;flex-wrap:wrap}.gm-gw-ctrl input{width:92px;min-height:var(--ctl-h)}.gm-gw-ctrl button{min-height:var(--ctl-h)}
.gm-gw-note{font-size:12px;color:var(--cyan-dim)}
.gm-r-chg{margin:0 0 14px;display:flex;flex-direction:column;gap:8px}
.gm-r-chg-n{font-size:13px;font-weight:600;color:var(--ice)}
.gm-r-chg-list{margin:4px 0 0;padding-left:18px;font-size:13px;display:flex;flex-direction:column;gap:3px}
.gm-r-chg-list li{overflow-wrap:anywhere}
.gm-r-chg-def{color:var(--muted);font-size:12px}
.gm-chips{display:flex;flex-wrap:wrap;gap:4px;margin:6px 0}
.gm-chip{font-size:12px;padding:1px 7px;border:1px solid var(--line);color:var(--ice)}
.gm-chip.pen{border-color:var(--red);color:#ff8a96}
.gm-chip.pen[data-life-at]{border-color:var(--life);color:var(--life)}.gm-chip.pen[data-life-at=dead]{background:rgba(255,77,94,.16)}
.gm-chip.ok{border-color:var(--green);color:var(--green)}
.gm-hp{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}
.gm-cap{margin-top:8px}
.gm-hp-lbl{flex:1 1 100%;margin-bottom:-2px}
.gm-hp button{flex:1 1 44px;min-height:40px}
.gm-hp [data-grevive],.gm-hp [data-hguild],.gm-hp [data-ggive],.gm-hp [data-rstatus]{flex:1 0 auto;padding-inline:12px} /* labeled actions keep their whole words on a 360 px phone */
.gm-chip.rm{display:inline-flex;align-items:center;gap:4px;padding-right:0}
.gm-x{min-width:40px;min-height:40px;padding:0;background:none;border:0;box-shadow:none;color:inherit;font-size:14px}
.gm-seg{display:flex;gap:8px;flex-wrap:wrap;margin:6px 0}.gm-seg .gm-chk{flex:1 1 140px}
.gm-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0}
.gm-msg{min-height:20px;font-size:13px;color:var(--green);margin:4px 0}
.gm-msg.bad{color:#ff8a96}
.gm-tie{margin:6px 0;padding:6px 8px;border-left:3px solid var(--gold);font-size:13px;overflow-wrap:anywhere}
.gm-pw{list-style:none;margin:6px 0 0;padding:0;display:flex;flex-direction:column;gap:8px}
.gm-pw-bar{margin:4px 0 6px}.gm-pw-bar button{min-height:var(--ctl-h)}
.gm-pw-row{border:1px solid var(--border-1);border-left:3px solid var(--gold);border-radius:var(--radius-2);background:var(--surf-2);padding:8px 10px;overflow-wrap:anywhere}
.gm-pw-what{color:var(--cyan);font-size:13px}
.gm-pw-lines{font-size:13px;margin:4px 0 6px}
.dlg-actions .gm-msg{flex:1 1 0;min-width:0;margin:0;align-self:center}
.gm-prev{position:relative;margin:8px 0 12px;padding:18px 16px;text-align:center;border:1px solid var(--border-3);border-radius:var(--radius-1);background:var(--panel-solid)}
.gm-prev .n-tag{font-size:12px;letter-spacing:.22em;text-transform:uppercase;color:var(--cyan);margin-bottom:8px;overflow-wrap:anywhere}
.gm-prev .n-big{margin:0 0 8px;font-family:var(--font-display);letter-spacing:.1em;text-transform:uppercase;color:var(--ice)}
.gm-prev.k-warning,.gm-prev.k-penalty{border-color:var(--red)}.gm-prev.k-warning .n-big,.gm-prev.k-penalty .n-big{color:#ff8a96}
.gm-prev.k-levelup{border-color:var(--gold)}.gm-prev.k-levelup .n-big{color:var(--gold)}
.gm-prev.k-arise{border-color:var(--purple)}.gm-prev.k-arise .n-big{color:var(--purple)}
.gm-prev .n-big{font-size:22px;overflow-wrap:anywhere}
.gm-prev .n-body{margin:0;color:var(--cyan-dim);white-space:pre-wrap;overflow-wrap:anywhere}
.gm-result{border:1px solid var(--border-2);border-radius:var(--radius-2);background:var(--surf-2);padding:10px 12px;margin:8px 0;overflow-wrap:anywhere;min-height:40px}
.gm-log{list-style:none;margin:8px 0 0;padding:0;display:flex;flex-direction:column;gap:6px;max-height:420px;overflow:auto}
.gm-log li{border:1px solid var(--border-1);border-radius:var(--radius-2);background:var(--surf-2);padding:6px 10px;font-size:13px;overflow-wrap:anywhere}
.gm-log .k{font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:var(--cyan)}
.gm-log .t{color:var(--muted);font-family:var(--font-mono);font-size:12px}
.gm-log .lt{display:block;margin-top:2px}.gm-log .lx{display:block;color:var(--ice);margin-top:2px}
.gm-make{display:flex;flex-direction:column;gap:4px;margin:0 0 10px}
.gm-make-h{display:flex;align-items:center;justify-content:space-between}.gm-make-h button{min-height:var(--ctl-h)}
.gm-make-row{display:flex;flex-wrap:wrap;gap:6px}
.gm-make-row button{flex:1 1 calc(33.333% - 6px);min-width:0;min-height:var(--ctl-h);padding:6px 10px;font-size:14px;white-space:nowrap}
@media (min-width:1100px){.gm-tabs{width:fit-content;border-bottom:0;gap:6px;padding:4px 0 6px;margin:0 0 8px}.gm-tabs>button{flex:0 0 auto;min-width:108px;min-height:var(--ctl-h);padding:0 14px}.gm-prep-top{flex-direction:row;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 16px;margin:0 0 18px}.gm-prep-top .gm-make{flex-direction:row;align-items:center;flex-wrap:wrap;gap:6px 10px;margin:0}.gm-make-h{justify-content:flex-start;gap:8px}.gm-make-h button{min-height:var(--ctl-h)}.gm-make-row{display:flex;flex-wrap:wrap;gap:6px}.gm-make-row button{flex:0 0 auto;min-height:var(--ctl-h);padding:4px 12px;font-size:inherit}.gm-wq[data-wq-empty="1"]{display:flex}.gm-notify-bar{flex-direction:row;align-items:center;flex-wrap:wrap;gap:6px 10px}.gm-notify-bar #gm-notify-state{margin:0;min-height:0}}
.gm-bar{display:flex;flex-direction:column;gap:8px;margin:0 0 10px;min-width:0}
.gm-wq{display:flex;flex-direction:column;gap:10px;padding:10px 12px;border:1px solid var(--border-1);border-radius:var(--radius-1);background:var(--surf-1);min-width:0}
.gm-wq[data-wq-empty="1"]{display:none}
@media (min-width:1100px){.gm-wq[data-wq-empty="1"]{display:flex}}
.gm-wq-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.gm-wq-title{display:inline-flex;align-items:center;gap:8px;font-family:var(--font-display);font-size:14px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:var(--ice)}
.gm-wq-n{min-width:24px;padding:1px 8px;border-radius:12px;background:var(--gold);color:#000;font-family:var(--font-mono);font-size:12px;font-weight:700;text-align:center;font-variant-numeric:tabular-nums}
.gm-wq-n[hidden]{display:none}
.gm-wq-empty{margin:0}
.gm-wq-block{display:flex;flex-direction:column;gap:6px;min-width:0}
.gm-wq-block[hidden]{display:none}
.gm-wq-sub{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px}
.gm-wq-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.gm-wq-item{display:flex;flex-direction:column;gap:4px;padding:8px 10px;border:1px solid var(--border-1);border-left:3px solid var(--gold);border-radius:var(--radius-2);background:var(--surf-2);overflow-wrap:anywhere;min-width:0}
.gm-wq-meta{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--muted)}
.gm-wq-kind{font-size:12px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:var(--gold)}
.gm-wq-txt{margin:0;font-size:13px;color:var(--ice)}
.gm-wq-acts{display:flex;flex-wrap:wrap;gap:6px;margin-top:2px}
.gm-wq-acts button{min-height:var(--ctl-h)}
.gm-notify-fold{border:1px solid var(--border-1);border-radius:var(--radius-1);background:var(--surf-1);padding:2px 12px}
.gm-notify-fold>summary{cursor:pointer;min-height:var(--ctl-h);display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:13px;color:var(--cyan-dim);letter-spacing:.04em}
.gm-notify-pill{font-family:var(--font-mono);font-size:12px;color:var(--muted)}
.gm-notify-pill[data-nst=granted]{color:var(--green)}
.gm-notify-pill[data-nst=denied]{color:#ff8a96}
.gm-notify-bar{display:flex;flex-direction:column;gap:4px;padding:6px 0 8px}
.gm-notify-bar button{align-self:flex-start;min-height:var(--ctl-h)}
.gm-uses-go{min-height:var(--ctl-h);display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:4px 10px;font-size:13px}
.gm-uses-n{min-width:22px;padding:1px 7px;border-radius:12px;background:var(--gold);color:#000;font-weight:700;font-size:12px;font-variant-numeric:tabular-nums}
.gm-day{font-family:var(--font-display);font-weight:700;font-size:28px;color:var(--ice);font-variant-numeric:tabular-nums}
.gm-room{margin:0 0 12px}.gm-room:empty{display:none}
.gm-wtable{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;margin:0 0 12px}
.gm-whint{flex:1 1 100%;margin:0;font-size:13px;color:var(--cyan-dim)}
.gm-weight{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;margin-top:8px}
.gm-wstep{display:flex;flex-wrap:nowrap;align-items:center;gap:6px}.gm-wstep b{min-width:2.2em;text-align:center;font-variant-numeric:tabular-nums}
.gm-wstep button{min-width:var(--ctl-h);min-height:var(--ctl-h);padding:0}
.gm-wnext{display:flex;flex-wrap:wrap;align-items:center;gap:6px}.gm-wnext .seg{margin:0}.gm-wnext .seg button{min-height:var(--ctl-h);min-width:var(--ctl-h)}
.gm-wline{display:flex;gap:10px;font-size:13px;color:var(--gold);margin:4px 0 0}
.gm-wdot{display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--gold);box-shadow:0 0 6px rgba(255,201,77,.7);margin-left:4px}
.gm-rm-row{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px}
.gm-rm-code{display:flex;gap:.7em;font-family:var(--font-mono);font-size:24px;letter-spacing:.15em;color:var(--gold);line-height:1.1;font-variant-numeric:tabular-nums}
.gm-rm-st{font-size:13px;color:var(--cyan-dim);white-space:nowrap}.gm-rm-st[data-conn=reconnecting]{color:#ffb02e}
.gm-rm-n{flex:1 1 auto;min-width:0;font-size:13px;color:var(--cyan-dim)}
.gm-rm-acts{display:flex;gap:8px;flex-wrap:wrap;margin-left:auto}.gm-rm-acts button{min-height:var(--ctl-h)}
.gm-rm-none{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px}.gm-rm-none p,.gm-rm-hint{margin:0;color:var(--cyan-dim);overflow-wrap:anywhere;flex:1 1 180px}.gm-rm-hint{margin-top:6px;font-size:13px}
@media (min-width:1100px){.gm-sheet.ui-sheet{width:min(680px,calc(100vw - 48px));max-height:min(86dvh,780px)}.gm-sheet .rw-nums{grid-template-columns:repeat(4,minmax(0,150px));align-items:end}.gm-actions{flex-wrap:nowrap}.gm-actions>button{flex:0 1 auto;padding:6px 14px}.gm-sec.gm-wide-top{margin-bottom:18px}.gm-wide-top .gm-cards{grid-template-columns:repeat(auto-fill,minmax(280px,1fr))}.gm-cols{display:grid;gap:18px;align-items:start}.gm-cols.gm-live-cols{grid-template-columns:minmax(0,1.65fr) minmax(280px,1fr)}.gm-cols.gm-c2{grid-template-columns:repeat(2,minmax(0,1fr))}.gm-col{display:flex;flex-direction:column;gap:18px;min-width:0}.gm-col>.gm-sec{margin:0}.gm-col .gm-cards{grid-template-columns:repeat(auto-fill,minmax(240px,1fr))}}
@media (min-width:1100px){.gm-sec.gm-wide{margin-top:18px}.gm-wide .gm-targets{grid-template-columns:repeat(auto-fill,minmax(180px,220px));max-width:1040px}.gm-wide .rw{display:grid;grid-template-columns:minmax(280px,360px) minmax(0,1fr);gap:10px 18px;align-items:end;max-width:1040px}.gm-wide .rw-nums{grid-template-columns:repeat(4,minmax(0,150px));align-items:end}.gm-wide .rw > :not(.rw-bundle):not(.rw-nums){grid-column:1/-1}.gm-wide .rw-rows{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 18px;align-items:start}.gm-wide .rw-rows:empty{display:none}.gm-wide .rw-preview{max-width:680px}}
@media (min-width:1500px){.gm-cols.gm-c3{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media (pointer:coarse),(max-width:720px){.gm-tabs>button,.gm-actions>button,.gm-room-strip #gm-end-night,.gm-tog,.gm-hp button,.gm-x,.gm-g-acts button,.gm-g-filter>button{min-height:44px}.gm-x{min-width:44px}.gm-sec textarea,.gm-sheet textarea{font-size:16px}}
@media (min-width:721px) and (max-width:1099px) and (max-height:500px){.gm-tabs{position:static}}
@media(max-width:720px){.gm-tabs{top:var(--sat)}.gm-sheet.ui-sheet{padding-bottom:0}.gm-sheet .ui-sheet-foot{padding-bottom:12px}.gm-room-strip{padding:6px 10px;gap:6px 10px;margin-bottom:8px}.gm-actions{margin-bottom:8px}.gm-bar:has(.gm-wq[data-wq-empty="1"]):not(:has(.gm-notify-fold)){display:none}.gm-notify-fold{margin:0 0 10px}.gm-uses-go{align-self:stretch}.gm-sec{padding:4px 14px}.gm-sec h2{margin:0;letter-spacing:.2em}.gm-sec>.gm-body{margin:6px 0 10px}.gm-chk{min-height:44px}.gm-cards{display:flex;flex-wrap:nowrap;overflow-x:auto;scroll-snap-type:x proximity;gap:10px;padding-bottom:4px;-webkit-overflow-scrolling:touch}.gm-cards>.gm-card{flex:0 0 min(292px,calc(100% - 24px));scroll-snap-align:start}.gm-cards>.gm-card:only-child,.gm-cards>.empty{flex:1 0 100%}}`);

  // ── section shell ──
  const section = (id, title, body, openDefault = false, hsum = false) => {
    const isOpen = open[id] ?? openDefault;
    return `<section class="win gm-sec" data-sec="${id}"><span class="cb"></span><h2><button type="button" class="gm-tog" data-tog="${id}" aria-expanded="${isOpen}" aria-controls="gm-b-${id}"><span class="ar" aria-hidden="true">${isOpen ? '▾' : '▸'}</span>${esc(title)}</button>${hsum ? `<span class="gm-hsum" id="gm-hsum-${id}"></span>` : ''}</h2><div class="gm-body" id="gm-b-${id}" ${isOpen ? '' : 'hidden'}>${body}</div></section>`;
  };
  const txt_ = (id, label, extra = '') => ui.field(label, `<input type="text" id="${id}" autocomplete="off" ${extra}>`);
  const sel_ = (id, label, opts, extra = '') => ui.field(label, `<select id="${id}" ${extra}>${opts}</select>`);
  const opt = (v, l = v) => `<option value="${esc(v)}">${esc(l)}</option>`;

  // ── party board ──
  /** Last drawn fill fraction per GM board/inspector bar (`card:${hid}:${cls}` or `ins:${hid}:${cls}`), so drops play the ghost trail. */
  const gmBarFills = new Map();
  const paintBars = box => {
    if (!box) return;
    for (const bar of box.querySelectorAll('[data-gmbar]')) {
      const k = bar.dataset.gmbar, f = Number(bar.dataset.f);
      if (!k) continue;
      const prev = gmBarFills.get(k);
      gmBarFills.set(k, f);
      if (prev !== undefined && prev !== f) void motion.fillTo(bar, f, { from: prev });
    }
  };
  // a condition carries its def (a SheetStatus): its label is the one the hunter's own sheet shows
  const condLabel = c => String(c.def.label).slice(0, 40);
  const condTip = c => statusTipAttrs({ kind: 'status', key: c.key, label: condLabel(c), def: c.def || null, tier: c.source ? c.source.tier : null, ...(c.stacks ? { stacks: c.stacks } : {}), left: c.rounds ?? null }, app.rules(), esc);
  const barHtml = (cls, label, v, m, compact = false, key = '') => {
    const f = m > 0 ? Math.min(1, Math.max(0, v / m)) : 0;
    return `<div class="${compact ? 'gm-cbar' : 'bar-row'}"><div class="bar-head"><span class="lbl">${label}</span><span class="bar-nums">${esc(ui.fmt(v))} / ${esc(ui.fmt(m))}</span></div><div class="bar bar-${cls}"${key ? ` data-gmbar="${esc(key)}" data-f="${f}"` : ''} role="progressbar" aria-label="${label}" aria-valuemin="0" aria-valuemax="${esc(m)}" aria-valuenow="${esc(v)}">${motion.fillMarkup(f)}</div></div>`;
  };
  const fightDocRowOf = wkey => {
    const doc = A().sync.doc('fight');
    return doc && doc.active ? { doc, row: doc.rows.find(r => r.key === wkey) || null } : { doc: null, row: null };
  };
  const cardHtml = (h, remote, key, roster) => {
    const v = vitalsOf(h), ft = clamp(num(h.fatigue), 0, v.fatigueMax), wkey = remote ? key : sheetKeyOf(S().settings.deviceId, h.id);
    const rank = RANKS.includes(h.rank) ? h.rank : 'E';
    // the vitals' chips; the penalty's chip is `pen` below, with its days. While this phone's fight holds the hunter its row
    // holds the life (row-life.ts), so the chips read the row's, as the combat card does
    const row = heldRow(remote ? { key } : { hid: h.id }), life = row ? row.life : h.life;
    const { doc: fightDoc, row: docRow } = fightDocRowOf(wkey);
    const fight = S().fight;
    const activeTurn = (!!(fightDoc && docRow && fightDoc.currentId === docRow.id))
      || (!!(fight && fight.phase === 'running' && row && fight.currentId === row.id));
    const pres = remote ? (roster.find(r => r.key === key)?.state || 'unknown') : '';
    const presDot = pres === 'online' || pres === 'away'
      ? `<i class="gm-pres-dot" data-pres="${esc(pres)}" title="${pres === 'online' ? 'Online' : 'Away'}" aria-label="${pres === 'online' ? 'Online' : 'Away'}"></i>` : '';
    const drawn = life ? vitalChipsOf({ life, collapsed: h.collapsed }).map(k => `<span class="gm-chip pen"${ofLife(k) ? ` data-life-at="${life.at}"` : ''}>${esc(chipDef(k).label)}</span>`).join('') : '';
    const ladder = life && life.at === 'dead' && RAISE_CHIPS[h.reviveLeft] ? `<span class="gm-chip" data-raise-chip>${esc(RAISE_CHIPS[h.reviveLeft])}</span>` : '';
    const debtTag = debtChip(h.debt), debt = debtTag ? `<span class="gm-chip pen" data-debt-chip>${esc(debtTag)}</span>` : '';
    const guildTag = guildChip(h.guild), guild = guildTag ? `<span class="gm-chip" data-guild-chip>${esc(guildTag)}</span>` : '';
    const capTag = capDisplayChip(h.capDisplay, app.rules()), capChip = capTag ? `<span class="gm-chip" data-cap-chip>${esc(capTag)}</span>` : '';
    const dailies = (h.quests || []).filter(q => q && q.kind === 'daily'), dailyDone = dailies.filter(q => q.status === 'done').length;
    const dailyChip = dailies.length ? `<span class="gm-chip${dailyDone === dailies.length ? ' ok' : ''}">Daily ${dailyDone}/${dailies.length}</span>` : '';
    const pen = h.penalty ? `<span class="gm-chip pen">Penalty${h.penalty.days ? ` (${esc(int(h.penalty.days))} day${int(h.penalty.days) === 1 ? '' : 's'})` : ''}</span>` : '';
    const w = weightOf(S().tableWeight, wkey);
    const fudgeParts = [w.total !== 0 ? `Fudge ${signed(w.total)}` : '', w.force !== null ? `Next d20: ${w.force}` : ''].filter(Boolean);
    const fudgeChip = fudgeParts.length ? `<span class="gm-chip gm-fudge-chip" data-fudge-chip>${esc(fudgeParts.join(' · '))}</span>` : '';
    const conds = (Array.isArray(h.conditions) ? h.conditions : []).filter(c => c && typeof c.key === 'string');
    const condHtml = conds.slice(0, 3).map(c => `<span class="gm-chip"${condTip(c)}>${esc(condLabel(c))}${c.rounds ? ` (${esc(int(c.rounds))})` : ''}</span>`).join('')
      + (conds.length > 3 ? `<span class="gm-chip">+${conds.length - 3}</span>` : '');
    const chips = `${drawn}${ladder}${debt}${guild}${capChip}${dailyChip}${pen}${fudgeChip}${condHtml}`;
    const hid = esc(remote ? key : h.id);
    return `<article class="gm-card${remote ? ' remote' : ''}" data-hid="${hid}">
      <button type="button" class="gm-card-btn" data-inspect="${hid}" data-inspect-remote="${remote ? '1' : '0'}" aria-label="Inspect ${esc(h.name)}">
        <div class="gm-card-top">
          ${ui.rankBadge(rank)}${A().identity.badge(h, 'sm')}
          <span class="gm-card-who"><span class="gm-card-name">${esc(h.name)}</span><span class="gm-card-sub">Lv ${esc(int(h.level) || 1)}${h.job ? ` · ${esc(h.job)}` : ''}${remote ? ' · player phone' : ''}</span></span>
          <span class="gm-card-end">${presDot}${activeTurn ? '<span class="gm-turn-pill">Active turn</span>' : ''}<span class="gm-card-chev" aria-hidden="true">Inspect ›</span></span>
        </div>
        <div class="gm-card-bars">${barHtml('hp', 'HP', v.hp, v.hpMax, true, `card:${hid}:hp`)}${barHtml('mana', 'Mana', v.mana, v.manaMax, true, `card:${hid}:mana`)}${ft > 0 ? `<span class="gm-ft-pill">FT ${esc(ui.fmt(ft))}/${esc(ui.fmt(v.fatigueMax))}</span>` : ''}</div>
        ${chips ? `<div class="gm-chips">${chips}</div>` : ''}
      </button>
    </article>`;
  };
  // ── Hunter Inspector & GM sheet host (ui.sheet('gmSheet', ...)) ──
  function ensureSheet() {
    const existing = document.getElementById('gm-sheet');
    if (existing) return existing;
    const rankOpts = RANKS.map(r => opt(r, `${r}-rank`)).join('');
    const backdrop = ui.h('<div class="ui-sheet-backdrop" id="gm-sheet-backdrop" hidden></div>');
    const sheet = ui.h(`<div class="ui-sheet gm-sheet" id="gm-sheet" role="dialog" aria-label="GM panel" hidden>
      <header class="ui-sheet-head"><div class="gm-sh-title" data-gm-sh-title></div><button type="button" class="quiet" data-gm-sh-close aria-label="Close panel">&times;</button></header>
      <div class="gm-sh-pane" data-gm-sh-pane="inspect" hidden><div class="gm-sh-body" data-gm-sh-body></div></div>
      <div class="gm-sh-pane" data-gm-sh-pane="award" hidden>
        <div class="lbl">Hunters <span id="gm-sel-sum-a" class="gm-sum"></span></div>
        <div class="gm-targets"><label class="gm-chk"><input type="checkbox" id="gm-all" data-sel-all="award"><span><strong>All hunters</strong></span></label></div>
        <div class="gm-targets" id="gm-targets"></div>
        <p class="gm-tie" id="gm-award-tie" hidden></p>
        <div class="gm-rw" id="gm-rw"></div>
        <div class="ui-sheet-foot"><div class="gm-msg" id="gm-award-msg" role="status"></div><button type="button" class="primary" id="gm-award-go">Send award</button></div>
      </div>
      <div class="gm-sh-pane" data-gm-sh-pane="bcast" hidden>
        <div class="lbl" id="gm-b-to-l">Send to</div>
        <div class="gm-seg" role="radiogroup" aria-labelledby="gm-b-to-l"><label class="gm-chk"><input type="radio" name="gm-b-to" id="gm-b-to-all" value="all" checked><span>Everyone</span></label><label class="gm-chk"><input type="radio" name="gm-b-to" id="gm-b-to-sel" value="sel"><span>Selected hunters <span id="gm-sel-sum-b" class="gm-sum"></span></span></label></div>
        <div id="gm-b-pick-wrap" hidden>
          <div class="gm-targets"><label class="gm-chk"><input type="checkbox" id="gm-b-all" data-sel-all="bcast"><span><strong>All hunters</strong></span></label></div>
          <div class="gm-targets" id="gm-b-targets"></div>
        </div>
        <div class="gm-grid">${sel_('gm-b-preset', 'Preset', '<option value="">Custom</option>' + PRESETS.map((p, i) => opt(i, p[0])).join(''))}</div>
        <div class="gm-grid">${txt_('gm-b-tag', 'Banner tag', 'value="! Notification" maxlength="40"')}${sel_('gm-b-kind', 'Style', SYS_KINDS.map(k => opt(k, SYS_KIND_LABEL[k] || k)).join(''))}
          <div class="wide">${txt_('gm-b-title', 'Title', 'maxlength="80"')}</div>
          <div class="wide">${ui.field('Message', '<textarea id="gm-b-body" rows="3" maxlength="500"></textarea>')}</div></div>
        <div class="lbl">Preview</div>
        <div class="gm-prev k-info" id="gm-prev" aria-hidden="true"><div class="n-tag"></div><h3 class="n-big"></h3><p class="n-body"></p></div>
        <div class="ui-sheet-foot"><div class="gm-msg" id="gm-b-msg" role="status"></div><button type="button" class="primary" id="gm-b-go">Send broadcast</button></div>
      </div>
      <div class="gm-sh-pane" data-gm-sh-pane="quest" hidden>
        <div class="lbl">Hunters <span id="gm-sel-sum-q" class="gm-sum"></span></div>
        <div class="gm-targets"><label class="gm-chk"><input type="checkbox" id="gm-q-all" data-sel-all="quest"><span><strong>All hunters</strong></span></label></div>
        <div class="gm-targets" id="gm-q-targets"></div>
        <div id="gm-qf"></div>
        <label class="gm-chk"><input type="checkbox" id="gm-q-secret"><span>${esc(SECRET_WORDS.box)}</span></label>
        <div class="ui-sheet-foot"><div class="gm-msg" id="gm-q-msg" role="status"></div><button type="button" class="primary" id="gm-q-go">Issue quest</button></div>
      </div>
      <div class="gm-sh-pane" data-gm-sh-pane="gate" hidden>
        <div class="gm-g-sec">
          <div class="lbl">${esc(GATE_TEMPLATE_WORDS.activeGatesLabel)}</div>
          <div class="gm-g-list" id="gm-g-active" data-gm-gate-active></div>
        </div>
        <div class="gm-g-sec">
          <div class="gm-g-head">
            <span class="lbl">${esc(GATE_TEMPLATE_WORDS.readyGatesLabel)}</span>
            <div class="seg gm-g-filter" role="group" aria-label="${esc(GATE_TEMPLATE_WORDS.filterLabel)}">
              <button type="button" data-gm-tpl-rank="all" aria-pressed="true">${esc(GATE_TEMPLATE_WORDS.filterAll)}</button>${TEMPLATE_RANKS.map(r => `<button type="button" data-gm-tpl-rank="${esc(r)}" aria-pressed="false">${esc(r)}</button>`).join('')}<button type="button" data-gm-tpl-rank="S" aria-pressed="false" hidden>S</button>
            </div>
          </div>
          <div class="gm-g-list" id="gm-g-tpls" data-gm-gate-tpls></div>
        </div>
        <div class="gm-g-sec">
          <div class="lbl">${esc(GATE_TEMPLATE_WORDS.randomSpawnLabel)}</div>
          <div class="gm-grid">${sel_('gm-g-rank', 'Rank', `<option value="">Random</option>${rankOpts}`)}${sel_('gm-g-type', 'Type', '<option value="">Random</option>' + SPAWN_TYPES.map(k => opt(k, k[0].toUpperCase() + k.slice(1))).join(''))}
            <div class="wide">${txt_('gm-g-name', 'Name (optional)', 'maxlength="60"')}</div>
            <div class="wide">${difficultySliderHtml({ idPrefix: 'gm-g', inputId: 'gm-g-diff', name: 'difficulty', label: DIFFICULTY_WORDS.gateLabel, level: app.rules().fight.difficulty.default, R: app.rules() })}</div></div>
          <div class="lbl">World day</div>
          <div class="gm-row"><span class="gm-day" id="gm-day" aria-live="polite">Day 1</span><button type="button" id="gm-d1">Advance 1 day</button><button type="button" id="gm-dn">Advance days…</button></div>
        </div>
        <div class="ui-sheet-foot"><div class="gm-msg" id="gm-g-msg" role="status"></div><button type="button" class="primary" id="gm-g-go">Spawn gate</button></div>
      </div>
    </div>`);
    sheet.inert = true;
    document.body.append(backdrop, sheet);
    motion.bindSheetDrag(sheet, {
      handle: '.ui-sheet-head',
      enabled: () => activeSheet !== null && !sheet.hidden && !sheet.classList.contains('m-leaving'),
      onDismiss: () => closeSheet(),
    });
    wireDifficultyLive(sheet, () => app.rules());
    backdrop.addEventListener('pointerdown', () => closeSheet());
    sheet.addEventListener('click', e => {
      const b = /** @type {Element | null} */ (e.target)?.closest?.('button');
      if (!b) return;
      if ('gmShClose' in b.dataset) { closeSheet(); return; }
      if (b.dataset.insTab && activeSheet && activeSheet.kind === 'inspect') {
        activeSheet = { ...activeSheet, tab: oneOf(b.dataset.insTab, ['gear', 'skills'], 'gear') };
        renderSheet();
        return;
      }
      if (b.dataset.gmTplRank) {
        sheet.querySelectorAll('[data-gm-tpl-rank]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        renderGateSheet();
        return;
      }
      if (b.dataset.gmGateStart) {
        if (!app.isGM()) return;
        const gid = b.dataset.gmGateStart;
        closeSheet();
        void A().gates.startFight(gid, { directStart: true });
        return;
      }
      if (b.dataset.gmGateEdit) {
        if (!app.isGM()) return;
        const gid = b.dataset.gmGateEdit;
        closeSheet();
        void A().gates.startFight(gid);
        return;
      }
      if (b.dataset.gmTplStart) {
        if (!app.isGM()) return;
        const slug = b.dataset.gmTplStart;
        closeSheet();
        void A().gates.startTemplate(slug);
        return;
      }
      if (handleCardClick(b)) return;
      const act = {
        'gm-award-go': doAward, 'gm-b-go': doBroadcast, 'gm-q-go': doIssue, 'gm-g-go': doSpawn,
        'gm-d1': () => advance(1),
        'gm-dn': async () => { const n = await ui.promptNum({ title: 'Advance world day', label: 'Days', value: 1, min: 1, max: 365 }); if (n) advance(n); },
      }[b.id];
      if (act) act();
    });
    sheet.addEventListener('change', e => {
      const t = e.target;
      if (handleCardChange(t)) return;
      if (t instanceof HTMLInputElement && t.dataset.selAll) {
        const k = oneOf(t.dataset.selAll, ['award', 'bcast', 'quest'], 'award');
        pickers[k].clear();
        if (t.checked) for (const i of targetList()) pickers[k].add(i.id);
        renderTargets();
        return;
      }
      if (t instanceof HTMLInputElement && t.dataset.sel && t.dataset.selFor) {
        const k = oneOf(t.dataset.selFor, ['award', 'bcast', 'quest'], 'award');
        t.checked ? pickers[k].add(t.dataset.sel) : pickers[k].delete(t.dataset.sel);
        renderTargets();
        return;
      }
      if (t instanceof HTMLInputElement && t.name === 'gm-b-to') { renderTargets(); return; }
      if (t instanceof HTMLSelectElement && t.matches('#gm-rw [data-rw-bundle]') && t.value) { draft({ type: 'bundle' }); return; }
      if (t instanceof HTMLSelectElement && t.id === 'gm-b-preset') {
        const p = PRESETS[t.value]; if (p) { $('#gm-b-tag').value = p[1]; $('#gm-b-kind').value = p[2]; $('#gm-b-title').value = p[3]; $('#gm-b-body').value = p[4]; renderPreview(); }
      }
    });
    sheet.addEventListener('input', e => {
      const id = e.target instanceof Element ? e.target.id : '';
      if (id.startsWith('gm-b-')) renderPreview();
    });
    sheet.addEventListener('keydown', e => {
      if (e.key === 'Enter' && e.target instanceof HTMLInputElement && e.target.matches('[data-gmamt]')) {
        e.preventDefault();
        if (A().hunter.amountFromKey(e, e.target.value)) void typedHp(e.target.closest('[data-hid]'), e.shiftKey, true);
      }
    });
    sheet.addEventListener('toggle', e => {
      if (e.target instanceof HTMLDetailsElement && 'insFudge' in e.target.dataset && activeSheet && activeSheet.kind === 'inspect') {
        activeSheet = { ...activeSheet, fudgeOpen: e.target.open };
      }
    }, true);
    return sheet;
  }
  function showSheetPane(sheet, kind) {
    for (const p of sheet.querySelectorAll('[data-gm-sh-pane]')) p.hidden = p.dataset.gmShPane !== kind;
    sheet.setAttribute('data-gm-sheet', kind);
  }
  function closeSheet(fromUi = false) {
    const sheet = document.getElementById('gm-sheet');
    const backdrop = document.getElementById('gm-sheet-backdrop');
    if (!activeSheet && (!sheet || sheet.hidden)) return;
    const prev = activeSheet;
    const wasInside = !!(sheet && sheet.contains(document.activeElement));
    activeSheet = null;
    if (prev?.kind === 'award') draft({ type: 'fold' });
    if (sheet) {
      sheet.inert = true;
      sheet.removeAttribute('data-gm-sheet');
      if (!sheet.hidden) void motion.sheetLeave(sheet);
    }
    if (backdrop) backdrop.hidden = true;
    if (!fromUi) ui.sheet('gmSheet', false, () => {});
    if (wasInside && prev?.trigger && prev.trigger.isConnected) prev.trigger.focus({ preventScroll: true });
  }
  function openAction(kind, trigger = null) {
    const sheet = ensureSheet();
    const backdrop = document.getElementById('gm-sheet-backdrop');
    const wasOpen = activeSheet !== null;
    if (activeSheet && activeSheet.kind === 'award' && kind !== 'award') draft({ type: 'fold' });
    activeSheet = { kind, trigger };
    if (!wasOpen) ui.went();
    ui.sheet('gmSheet', true, () => closeSheet(true));
    showSheetPane(sheet, kind);
    const title = ACTION_TITLES[kind] || 'GM';
    const titleEl = sheet.querySelector('[data-gm-sh-title]');
    const titleHtml = `<h2>${esc(title)}</h2>`;
    if (titleEl && titleEl.dataset.sig !== titleHtml) { titleEl.dataset.sig = titleHtml; titleEl.innerHTML = titleHtml; }
    sheet.setAttribute('aria-label', title);
    renderTargets();
    if (kind === 'award') { say('#gm-award-msg', ''); showTie(); if (editor) editor.refresh(); }
    if (kind === 'bcast') renderPreview();
    if (kind === 'gate') renderGateSheet();
    sheet.inert = false;
    if (backdrop) backdrop.hidden = false;
    if (!wasOpen || sheet.hidden || sheet.classList.contains('m-leaving')) {
      sheet.hidden = false;
      void motion.sheetEnter(sheet);
    }
    sheet.scrollTop = 0;
    const closeBtn = sheet.querySelector('[data-gm-sh-close]');
    if (closeBtn instanceof HTMLElement) closeBtn.focus({ preventScroll: true });
  }
  function openInspect(hid, remote, trigger = null) {
    const sheet = ensureSheet();
    const backdrop = document.getElementById('gm-sheet-backdrop');
    const wasOpen = activeSheet !== null;
    if (activeSheet && activeSheet.kind === 'award') draft({ type: 'fold' });
    const prevTab = activeSheet && activeSheet.kind === 'inspect' && activeSheet.hid === hid ? activeSheet.tab : 'gear';
    const prevFudge = activeSheet && activeSheet.kind === 'inspect' && activeSheet.hid === hid ? activeSheet.fudgeOpen : false;
    activeSheet = { kind: 'inspect', hid, remote, tab: prevTab, fudgeOpen: prevFudge, trigger };
    if (!wasOpen) ui.went();
    ui.sheet('gmSheet', true, () => closeSheet(true));
    showSheetPane(sheet, 'inspect');
    renderSheet();
    if (!activeSheet) return;
    sheet.inert = false;
    if (backdrop) backdrop.hidden = false;
    if (!wasOpen || sheet.hidden || sheet.classList.contains('m-leaving')) {
      sheet.hidden = false;
      void motion.sheetEnter(sheet);
    }
    if (!wasOpen) {
      const closeBtn = sheet.querySelector('[data-gm-sh-close]');
      if (closeBtn instanceof HTMLElement) closeBtn.focus({ preventScroll: true });
    }
  }
  function inspectSnapshotHtml(h, d, tab) {
    if (tab === 'gear') {
      const stats = STAT_KEYS.map(k => `<div class="gm-ins-stat"><span class="st-k">${esc(STAT_SHORT[k])}</span><span class="st-v">${esc(d.stats[k])}</span><span class="st-m">${esc(signed(d.checks.bonus[k]))}</span></div>`).join('');
      const derived = [
        `Armor ${d.sheet.armor}`, `Resist ${d.sheet.resist}`, `Speed ${d.sheet.speed}`, `Move ${d.sheet.move}`,
        `Aim ${signed(d.sheet.aim)}`, `Phys ${d.sheet.phys}`, `Arcane ${d.sheet.mag}`,
      ].map(s => `<span class="gm-ins-pill">${esc(s)}</span>`).join('');
      const econ = [
        `Gold ${ui.fmt(h.gold || 0)}`, `Crystals ${ui.fmt(h.crystal || 0)}`,
        ...(h.debt > 0 ? [`Debt ${ui.fmt(h.debt)}`] : []),
      ].map(s => `<span class="gm-ins-pill">${esc(s)}</span>`).join('');
      const bag = A().inventory.bag(h), worn = A().inventory.worn(h);
      const eqRows = SLOTS.flatMap(slot => {
        const id = worn[slot];
        if (!id) return [];
        const item = bag.find(i => i.id === id);
        return item ? [`<li><strong>${esc(SLOT_LABELS[slot])}:</strong> ${esc(item.name)}</li>`] : [];
      });
      const wornIds = new Set(Object.values(worn).filter(Boolean));
      const bagRows = bag.map(i => `<li>${esc(i.name)}${i.qty > 1 ? ` ×${esc(i.qty)}` : ''} <span class="gm-sh-sub">${esc(i.rar)} · ${esc(i.type)}${wornIds.has(i.id) ? ' · equipped' : ''}</span></li>`);
      return `<div class="gm-ins-stats">${stats}</div>
        <div class="gm-ins-kv">${derived}</div>
        <div class="gm-ins-kv">${econ}</div>
        <div><span class="lbl">Equipped</span>${eqRows.length ? `<ul class="gm-ins-list">${eqRows.join('')}</ul>` : '<p class="empty">Nothing equipped.</p>'}</div>
        <div><span class="lbl">Bag</span>${bagRows.length ? `<ul class="gm-ins-list">${bagRows.join('')}</ul>` : '<p class="empty">Bag is empty.</p>'}</div>`;
    }
    const activeTitle = h.titleId ? (h.titles || []).find(t => t.id === h.titleId) : null;
    const classEntries = Object.entries(h.classes || {});
    const classHtml = classEntries.length
      ? `<ul class="gm-ins-list">${classEntries.map(([name, c]) => `<li><strong>${esc(name)}</strong> <span class="gm-sh-sub">${esc((c.nodes || []).length)} node${(c.nodes || []).length === 1 ? '' : 's'}</span></li>`).join('')}</ul>`
      : (h.job ? `<p class="empty">${esc(h.job)}</p>` : '<p class="empty">No class set.</p>');
    const skillsHtml = (h.skills || []).length
      ? `<ul class="gm-ins-list">${h.skills.map(k => `<li><strong>${esc(k.name)}</strong> <span class="gm-sh-sub">${esc(k.type)}${k.level ? ` · Lv ${esc(k.level)}` : ''}</span></li>`).join('')}</ul>`
      : '<p class="empty">No skills.</p>';
    const activeQuests = (h.quests || []).filter(q => q && q.status === 'active');
    const questsHtml = activeQuests.length
      ? `<ul class="gm-ins-list">${activeQuests.map(q => {
        const objs = (q.objectives || []).map(o => `${o.label}: ${o.progress}/${o.target}`).join(' · ');
        return `<li><strong>${esc(q.title)}</strong>${q.secret ? ' <span class="gm-chip">Secret</span>' : ''}${objs ? `<div class="gm-sh-sub">${esc(objs)}</div>` : ''}</li>`;
      }).join('')}</ul>`
      : '<p class="empty">No active quests.</p>';
    const boonsHtml = (h.boons || []).length
      ? `<div><span class="lbl">Boons</span><ul class="gm-ins-list">${h.boons.map(b => `<li><strong>${esc(b.name)}</strong>${b.text ? ` <span class="gm-sh-sub">${esc(b.text)}</span>` : ''}</li>`).join('')}</ul></div>` : '';
    const shadowsHtml = (h.shadows || []).length
      ? `<div><span class="lbl">Shadows</span><ul class="gm-ins-list">${h.shadows.map(s => `<li><strong>${esc(s.name)}</strong> <span class="gm-sh-sub">${esc(s.grade)} · HP ${esc(s.hp)}${s.summoned ? ' · Summoned' : ''}</span></li>`).join('')}</ul></div>` : '';
    const notesHtml = h.notes && h.notes.trim() ? `<div><span class="lbl">Notes</span><p class="gm-ins-note">${esc(h.notes)}</p></div>` : '';
    return `${activeTitle ? `<div><span class="lbl">Title</span><p class="gm-ins-note">${esc(activeTitle.name)}</p></div>` : ''}
      <div><span class="lbl">Class</span>${classHtml}</div>
      <div><span class="lbl">Skills</span>${skillsHtml}</div>
      <div><span class="lbl">Active quests</span>${questsHtml}</div>
      ${boonsHtml}${shadowsHtml}${notesHtml}`;
  }
  function renderSheet() {
    if (!activeSheet || activeSheet.kind !== 'inspect') return;
    const sheet = document.getElementById('gm-sheet');
    if (!sheet) return;
    const { hid, remote, tab, fudgeOpen } = activeSheet;
    const rs = remote ? remotes().find(r => r.key === hid) || null : null;
    const h = remote ? rs?.data || null : store.hunter(hid);
    if (!h) { closeSheet(); return; }
    const d = A().hunter.sheet(h);
    const v = { hp: d.hp, hpMax: d.sheet.hpMax, mana: d.mana, manaMax: d.sheet.manaMax, fatigueMax: d.sheet.fatigueMax };
    const ft = clamp(num(h.fatigue), 0, v.fatigueMax);
    const wkey = remote ? rs.key : sheetKeyOf(S().settings.deviceId, h.id);
    const rank = RANKS.includes(h.rank) ? h.rank : 'E';
    const row = heldRow(remote ? { key: hid } : { hid: h.id }), life = row ? row.life : h.life;
    const { doc: fightDoc, row: docRow } = fightDocRowOf(wkey);
    const roster = A().sync.roster();
    const pres = remote ? (roster.find(r => r.key === hid)?.state || 'unknown') : 'local';
    const syncedAt = remote && rs?.at ? clock(rs.at) : '';
    const presText = remote
      ? `${pres === 'online' ? 'Online' : pres === 'away' ? 'Away' : 'Player phone'}${syncedAt ? ` · Synced ${syncedAt}` : ''}`
      : 'This phone';
    const titleEl = sheet.querySelector('[data-gm-sh-title]');
    const titleHtml = `${ui.rankBadge(rank)}${A().identity.badge(h, 'sm')}<div><h2>${esc(h.name)}</h2><div class="gm-sh-sub">Lv ${esc(int(h.level) || 1)}${h.job ? ` · ${esc(h.job)}` : ''} · ${esc(presText)}</div></div>`;
    if (titleEl && titleEl.dataset.sig !== titleHtml) { titleEl.dataset.sig = titleHtml; titleEl.innerHTML = titleHtml; }
    sheet.setAttribute('aria-label', `Inspect ${h.name}`);

    const fightBits = [];
    if (row || docRow) {
      const fight = S().fight;
      const activeTurn = (!!(fightDoc && docRow && fightDoc.currentId === docRow.id))
        || (!!(fight && fight.phase === 'running' && row && fight.currentId === row.id));
      if (activeTurn) fightBits.push('<span class="gm-turn-pill">Active turn</span>');
      const pl = docRow?.place || row?.place;
      if (pl) fightBits.push(`<span class="gm-ins-pill">Tile (${esc(pl.x)}, ${esc(pl.y)})</span>`);
      const sh = docRow?.shield ?? (row?.shield ? row.shield.amount : null);
      if (sh) fightBits.push(`<span class="gm-ins-pill">Shield ${esc(sh)}</span>`);
      if (docRow?.channel) fightBits.push(`<span class="gm-ins-pill">Channel: ${esc(docRow.channel.name)} (${esc(docRow.channel.charge)}/${esc(docRow.channel.max)})</span>`);
      if (docRow?.taunt) fightBits.push('<span class="gm-ins-pill">Taunted</span>');
      if (row && 'reacted' in row && row.reacted) fightBits.push('<span class="gm-ins-pill">Reacted</span>');
    }
    const fightHtml = fightBits.length ? `<div class="gm-ins-fight" data-ins-fight>${fightBits.join('')}</div>` : '';

    const drawn = life ? vitalChipsOf({ life, collapsed: h.collapsed }).map(k => `<span class="gm-chip pen"${ofLife(k) ? ` data-life-at="${life.at}"` : ''}>${esc(chipDef(k).label)}</span>`).join('') : '';
    const ladder = life && life.at === 'dead' && RAISE_CHIPS[h.reviveLeft] ? `<span class="gm-chip" data-raise-chip>${esc(RAISE_CHIPS[h.reviveLeft])}</span>` : '';
    const debtTag = debtChip(h.debt), debt = debtTag ? `<span class="gm-chip pen" data-debt-chip>${esc(debtTag)}</span>` : '';
    const guildTag = guildChip(h.guild), guild = guildTag ? `<span class="gm-chip" data-guild-chip>${esc(guildTag)}</span>` : '';
    const capTag = capDisplayChip(h.capDisplay, app.rules()), capChip = capTag ? `<span class="gm-chip" data-cap-chip>${esc(capTag)}</span>` : '';
    const capOpts = CAP_DISPLAY_CHOICES.map(val => {
      const raw = val === null ? '' : val;
      return `<option value="${esc(raw)}"${(h.capDisplay ?? '') === raw ? ' selected' : ''}>${esc(capDisplayOptionLabel(val, app.rules()))}</option>`;
    }).join('');
    const revive = life && can(life, 'revive') ? `<button type="button" class="primary" data-grevive aria-label="Revive ${esc(h.name)}">Revive</button>` : '';
    const cond = drawn + (Array.isArray(h.conditions) ? h.conditions : []).filter(c => c && typeof c.key === 'string')
      .map(c => remote
        ? `<span class="gm-chip rm"${condTip(c)}>${esc(condLabel(c))}${c.rounds ? ` · ${esc(int(c.rounds))} round${int(c.rounds) === 1 ? '' : 's'}` : ''}<button type="button" class="gm-x" data-rmstatus="${esc(c.key)}" aria-label="Remove ${esc(condLabel(c))} from ${esc(h.name)}">✕</button></span>`
        : `<span class="gm-chip"${condTip(c)}>${esc(condLabel(c))}${c.rounds ? ` (${esc(int(c.rounds))})` : ''}</span>`).join('');
    const dailies = (h.quests || []).filter(q => q && q.kind === 'daily'), dailyDone = dailies.filter(q => q.status === 'done').length;
    const dailyChip = dailies.length ? `<span class="gm-chip${dailyDone === dailies.length ? ' ok' : ''}">Daily ${dailyDone}/${dailies.length}</span>` : '';
    const pen = h.penalty ? `<span class="gm-chip pen">Penalty${h.penalty.days ? ` (${esc(int(h.penalty.days))} day${int(h.penalty.days) === 1 ? '' : 's'})` : ''}</span>` : '';
    const w = weightOf(S().tableWeight, wkey);
    const fudgeParts = [w.total !== 0 ? `Fudge ${signed(w.total)}` : '', w.force !== null ? `Next d20: ${w.force}` : ''].filter(Boolean);
    const fudgeExpanded = fudgeOpen || fudgeParts.length > 0;
    const prevMsgEl = document.getElementById('gm-inspect-msg');
    const prevMsg = prevMsgEl ? prevMsgEl.textContent : '';
    const prevBad = prevMsgEl ? prevMsgEl.classList.contains('bad') : false;

    const bodyHtml = `${fightHtml}
      <div class="gm-ins-ctrl${remote ? ' remote' : ''}" data-hid="${esc(hid)}">
        ${barHtml('hp', 'HP', v.hp, v.hpMax, false, `ins:${hid}:hp`)}${barHtml('mana', 'Mana', v.mana, v.manaMax, false, `ins:${hid}:mana`)}${barHtml('ft', 'Fatigue', ft, v.fatigueMax, false, `ins:${hid}:ft`)}
        <div class="gm-chips">${capChip}${ladder}${debt}${guild}${dailyChip}${pen}${cond}</div>
        <div class="gm-hp" role="group" aria-label="Quick HP for ${esc(h.name)}">
          <span class="lbl gm-hp-lbl">Quick HP</span>
          <button type="button" data-hp="-5" aria-label="Damage 5 to ${esc(h.name)}" title="Damage 5 to ${esc(h.name)}">−5</button><button type="button" data-hp="-1" aria-label="Damage 1 to ${esc(h.name)}" title="Damage 1 to ${esc(h.name)}">−1</button>
          <button type="button" data-hp="1" aria-label="Heal 1 to ${esc(h.name)}" title="Heal 1 to ${esc(h.name)}">+1</button><button type="button" data-hp="5" aria-label="Heal 5 to ${esc(h.name)}" title="Heal 5 to ${esc(h.name)}">+5</button>
          ${revive}${remote ? `<button type="button" data-rstatus aria-label="Add status to ${esc(h.name)}" title="Add status to ${esc(h.name)}">+ Status</button>` : ''}<button type="button" data-hguild aria-label="Guild for ${esc(h.name)}">${esc(GUILD_WORDS.button)}</button><button type="button" data-ggive aria-label="Give a bundle to ${esc(h.name)}">Give award…</button>
        </div>
        <div class="hp-amt" role="group" aria-label="Type an HP amount for ${esc(h.name)}">
          <label class="field"><span class="lbl">HP amount</span><input type="text" inputmode="numeric" enterkeyhint="done" autocomplete="off" spellcheck="false" placeholder="7 (or +5 to heal)" title="Press Enter to deal damage. Type +5 or press Shift+Enter to heal." data-gmamt aria-label="HP amount for ${esc(h.name)}"></label>
          <button type="button" class="danger" data-gmdmg aria-label="Damage ${esc(h.name)}">Damage</button><button type="button" data-gmheal aria-label="Heal ${esc(h.name)}">Heal</button>
        </div>
        <div class="gm-cap">${ui.field(CAP_DISPLAY_WORDS.label, `<select data-gmcap aria-label="${esc(CAP_DISPLAY_WORDS.label)} for ${esc(h.name)}">${capOpts}</select>`)}</div>
        ${h.chronicle ? `<button type="button" class="gm-chron" data-gchron aria-label="${esc(CHRONICLE_WORDS.title)} of ${esc(h.name)}">${esc(boardLine(h.chronicle))}</button>` : ''}
        <details class="gm-ifudge" data-ins-fudge${fudgeExpanded ? ' open' : ''}><summary><span>Roll fudge</span><span class="gm-wfold-sum">${esc(fudgeParts.join(' · '))}</span></summary>${weightCard(h.name, wkey)}</details>
        <div class="gm-msg${prevBad ? ' bad' : ''}" id="gm-inspect-msg" role="status">${esc(prevMsg)}</div>
      </div>
      <section class="gm-ins-snap" aria-label="Hunter sheet snapshot">
        <div class="gm-ins-snap-head"><span class="lbl">Sheet snapshot</span><span class="gm-sh-sub">Read-only · ${esc(remote ? (syncedAt ? `Synced ${syncedAt}` : 'Synced') : 'This phone')}</span></div>
        <div class="seg gm-ins-tabs" role="tablist" aria-label="Sheet snapshot">
          <button type="button" role="tab" data-ins-tab="gear" aria-selected="${tab === 'gear'}">Stats &amp; Gear</button>
          <button type="button" role="tab" data-ins-tab="skills" aria-selected="${tab === 'skills'}">Skills &amp; Quests</button>
        </div>
        ${inspectSnapshotHtml(h, d, tab)}
      </section>`;
    const bodyEl = sheet.querySelector('[data-gm-sh-body]');
    if (bodyEl && bodyEl.dataset.sig !== bodyHtml) {
      const ae = document.activeElement;
      const keep = ae instanceof HTMLInputElement && ae.matches('[data-gmamt]') && bodyEl.contains(ae) ? { v: ae.value, at: ae.selectionStart } : null;
      bodyEl.dataset.sig = bodyHtml;
      bodyEl.innerHTML = bodyHtml;
      paintBars(bodyEl);
      if (keep) { const inp = bodyEl.querySelector('[data-gmamt]'); if (inp instanceof HTMLInputElement) { inp.value = keep.v; inp.focus(); inp.setSelectionRange(keep.at, keep.at); } }
    }
  }
  async function typedHp(card, heal, keepFocus) {
    if (!card) return;
    const inp = card.querySelector('[data-gmamt]'), a = A().hunter.parseAmount(inp.value), hid = card.dataset.hid;
    if (!a) return say('#gm-board-msg', A().hunter.amountMsg(inp.value), true);
    const n = heal || a.heal ? a.n : -a.n; inp.value = '';
    if (card.classList.contains('remote')) sendHp(hid, n);
    else if (ui.wrote('GM', n < 0 ? A().hunter.damage(hid, -n) : A().hunter.heal(hid, n))) say('#gm-board-msg', `${n < 0 ? 'Damaged' : 'Healed'} ${(S().hunters.find(x => x.id === hid) || {}).name || 'hunter'} by ${a.n}.`);
    if (keepFocus) {
      const host = document.getElementById('gm-sheet')?.contains(card) ? document.getElementById('gm-sheet') : $('#gm-board');
      const i2 = host?.querySelector(`[data-hid="${CSS.escape(hid)}"] [data-gmamt]`);
      if (i2 instanceof HTMLInputElement) i2.focus();
    }
  }
  function handleCardClick(t) {
    if (t.hasAttribute('data-gmdmg') || t.hasAttribute('data-gmheal')) { void typedHp(t.closest('[data-hid]'), t.hasAttribute('data-gmheal'), false); return true; }
    if (t.dataset.weighScope) {
      const n = Number(t.dataset.weighTo), k = parseSheetKey(t.dataset.weighKey);
      if (Number.isInteger(n) && t.dataset.weighScope === 'hunters') weighTap({ kind: 'hunters', n });
      else if (Number.isInteger(n) && k) weighTap({ kind: 'own', key: k, n });
      return true;
    }
    if (t.dataset.weighForce !== undefined) {
      const k = parseSheetKey(t.dataset.weighForce), face = oneOf(t.dataset.face, ['20', '1', ''], '');
      if (k) weighTap({ kind: 'force', key: k, face: face === '' ? null : /** @type {20 | 1} */ (Number(face)) });
      return true;
    }
    if (t.dataset.rmstatus !== undefined) { const key = t.closest('[data-hid]').dataset.hid, sk = t.dataset.rmstatus;
      const r = remotes().find(x => x.key === key), c = r && (r.data.conditions || []).find(x => x && x.key === sk);
      sendStatus(key, { remove: sk }, n => `Removed ${c ? condLabel(c) : sk} from ${n}`); return true; }
    if (t.dataset.rstatus !== undefined) { void addRemoteStatus(t.closest('[data-hid]').dataset.hid); return true; }
    if (t.dataset.hguild !== undefined) { const c = t.closest('[data-hid]'), r = c.classList.contains('remote') && remotes().find(x => x.key === c.dataset.hid); const h = r ? null : store.hunter(c.dataset.hid); if (r) void A().guild.edit({ kind: 'remote', remote: r.key }, r.data); else if (h) void A().guild.edit({ kind: 'local', hunterId: h.id }, null); return true; }
    if (t.dataset.ggive !== undefined) { void giveFrom(t.closest('[data-hid]').dataset.hid); return true; }
    if (t.dataset.gchron !== undefined) { A().chronicle.open(t.closest('[data-hid]').dataset.hid); return true; }
    if (t.dataset.grevive !== undefined) {
      const c = t.closest('[data-hid]');
      if (c && c.classList.contains('remote')) { sendRevive(c.dataset.hid); return true; }
      const hid = c.dataset.hid, was = (S().hunters.find(x => x.id === hid) || {}).level;
      if (ui.wrote('GM', A().hunter.revive(hid))) { const now = S().hunters.find(x => x.id === hid); say('#gm-board-msg', now ? `${now.name} is back up. ${raisedLine(was, now.level)}.` : 'Revived hunter.'); }
      return true;
    }
    if (t.dataset.hp) {
      const c = t.closest('[data-hid]');
      if (c && c.classList.contains('remote')) { sendHp(c.dataset.hid, int(t.dataset.hp)); return true; }
      const hid = c.dataset.hid, n = int(t.dataset.hp);
      ui.wrote('GM', n < 0 ? A().hunter.damage(hid, -n) : A().hunter.heal(hid, n));
      return true;
    }
    return false;
  }
  function handleCardChange(t) {
    if (!(t instanceof HTMLSelectElement) || !('gmcap' in t.dataset)) return false;
    const card = t.closest('[data-hid]');
    if (!card) return true;
    const hid = card.dataset.hid, cap = parseCapDisplay(t.value), chip = capDisplayChip(cap, app.rules());
    if (card.classList.contains('remote')) { const key = parseSheetKey(hid); if (key) sendCap(key, cap); return true; }
    const name = nameOf(hid);
    if (gmWrite('gm-cap', atHunter(hid, x => setCapDisplay(x, cap)), [], [line('system', 'Cap display updated', `${name}: ${chip ?? CAP_DISPLAY_WORDS.hiddenOption}.`, hid)])) {
      say('#gm-board-msg', CAP_DISPLAY_WORDS.updated(name, chip));
    } else {
      renderBoard();
    }
    return true;
  }
  // ── the table weight (core/table-weight.ts): the GM's hidden weight on the hunters' dice outside a fight ──
  /** The sheet keys of the hunters at the table: this phone's, made from its device, then the players' in the room. */
  const tableKeys = () => S().hunters.map(h => sheetKeyOf(S().settings.deviceId, h.id)).concat(remotes().map(r => r.key));
  const signed = n => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');
  /** A stepper of the table weight: `attrs` names what it sets, each tap sets the value it shows plus or minus one. */
  const weightStepper = (label, n, attrs, name) => `<span class="gm-wstep"><span class="lbl">${esc(label)}</span>`
    + `<button type="button" ${attrs} data-weigh-to="${n - 1}" aria-label="Lower fudge on ${esc(name)}">−</button><b>${signed(n)}</b>`
    + `<button type="button" ${attrs} data-weigh-to="${n + 1}" aria-label="Raise fudge on ${esc(name)}">+</button></span>`;
  /** The Party board's line for every hunter's weight. */
  const weightTable = () => `${weightStepper('Fudge on all hunters\' rolls', S().tableWeight.hunters, 'data-weigh-scope="hunters"', 'all hunters\' rolls')}<p class="gm-whint">Hidden roll bias (secret from players). Positive numbers nudge dice higher. Negative numbers nudge them lower.</p>`;
  /**
   * A card's weight: the line that says what its hunter's dice read while any is on, the hunters' and its own added
   * ("Fudge +2", "Next d20 forced to 20"), then the stepper of its own and its Force next d20 choice.
   */
  function weightCard(name, wkey) {
    const tw = S().tableWeight, w = weightOf(tw, wkey), face = [[20, 'Natural 20'], [1, 'Natural 1'], [null, 'Don\'t force']];
    const line = w.total !== 0 || w.force !== null ? `<div class="gm-wline" data-weightline>${w.total !== 0 ? `<b>Fudge ${signed(w.total)}</b>` : ''}${w.force !== null ? `<b>Next d20 forced to ${w.force}</b>` : ''}</div>` : '';
    return `${line}<div class="gm-weight" role="group" aria-label="Fudge on ${esc(name)}'s rolls">${weightStepper(`Fudge on ${name}'s rolls`, tw.own[wkey] ?? 0, `data-weigh-scope="own" data-weigh-key="${esc(wkey)}"`, `${name}'s rolls`)}`
      + `<span class="gm-wnext"><span class="lbl">Force ${esc(name)}'s next d20</span><span class="seg" role="group" aria-label="Force ${esc(name)}'s next d20">${face.map(([f, l]) =>
        `<button type="button" data-weigh-force="${esc(wkey)}" data-face="${f ?? ''}" aria-pressed="${w.force === f}">${l}</button>`).join('')}</span></span></div>`;
  }
  /** The Party board's heading carries the gold dot while a hunter at the table has a weight or a forced roll. */
  function paintWeightDot() {
    const tog = root.querySelector('[data-tog="party"]'), on = weightOn(S().tableWeight, tableKeys()), dot = tog.querySelector('.gm-wdot');
    if (on === !!dot) return;
    if (on) { tog.insertAdjacentHTML('beforeend', '<i class="gm-wdot" aria-hidden="true"></i>'); tog.setAttribute('aria-label', 'Party board, fudge on'); }
    else { dot.remove(); tog.removeAttribute('aria-label'); }
  }
  /** The `weigh` messages of `bodies` (table-weight.ts `Weigh`), each under its hunter's key so a newer one takes the place of one still waiting. */
  const weighEvents = bodies => bodies.flatMap(body => { const ev = A().sync.event('weigh', body); return ev ? [{ key: standsFor(ev), event: ev }] : []; });
  /**
   * `e` on the GM's table weight, and a `weigh` to each player's hunter in the room whose weight it changes (`weighsFor`),
   * in one write. A tap comes here (`tap`: the board says so when what it sent waits for the room), and so does a
   * player's roll that spends a force, so the player's phone hears every change the GM's phone makes.
   */
  function weigh(e, tap) {
    const tw = S().tableWeight, after = weightStep(tw, e);
    if (after === tw) return;
    const events = weighEvents(weighsFor(tw, after, remotes().map(r => r.key)));
    if (gmWrite('gm-weight', s => weighed(s, e), events, []) && tap && events.length && !goesNow()) say('#gm-board-msg', 'Saved. Players\' phones will get the fudge once the room confirms it.');
  }
  const weighTap = e => weigh(e, true);
  /** The players' hunters this phone has sent their weight to since each joined the room (table-weight.ts `WeightsTold`). */
  const toldMemory = store.device('weights-told');
  /**
   * The room's sheets changed (or a store write ran after a refused attempt): each player's hunter that joined since is
   * sent its whole weight (`weightsJoined`), in one write; the hunters told are kept only once that write is made, so a
   * refused one is tried with the next sheets or store change.
   */
  function weighJoined() {
    const code = room();
    if (!code || app.seat() !== 'gm' || !A().sync.detail().heard) return;
    const was = toldMemory.read(), r = weightsJoined(was, code, remotes().map(x => x.key), S().tableWeight);
    if (r.weighs.length && !gmWrite('gm-weight-join', null, weighEvents(r.weighs), [])) return;
    if (JSON.stringify(r.told) !== JSON.stringify(was)) toldMemory.write(r.told);
  }

  // the GM tab's room strip: state at a glance; the Room view (#/room) has the QR, link and the player list
  const MARK = { connecting: '○ Connecting', reconnecting: '! Reconnecting' };
  function renderRoom() {
    const box = $('#gm-room'); if (!box) return;
    const sy = A().sync, st = sy.status(), cn = sy.conn();
    const code = room(); let html = '';
    if (st === 'off') html = '';
    else if (!code) {
      // the last room when this phone holds its key, else the newest key in the ring; a room that is gone took its key with it (link.ts)
      const lr = sy.lastRoom(), rc = lr && lr.gm ? lr.code : sy.gmRooms()[0]?.code || '';
      html = `<div class="gm-rm-none"><p>${rc ? 'Not in a room.' : 'No room yet.'}</p><div class="gm-rm-acts">${rc ? `<button type="button" class="primary" data-gmrejoin="${esc(rc)}">Reopen ${esc(rc)} as GM</button><button type="button" data-gmcreate>New room</button>` : '<button type="button" class="primary" data-gmcreate>Create room</button>'}<button type="button" data-gmstarter>${esc(STARTER_WORDS.button)}</button></div></div>`;
    } else {
      const rs = sy.roster();
      const on = rs.filter(r => r.state === 'online').length, away = rs.filter(r => r.state === 'away').length, unk = rs.some(r => r.state === 'unknown');
      const n = !rs.length ? '' : unk ? `${rs.length} player${rs.length === 1 ? '' : 's'}` : `${on} online${away ? `, ${away} away` : ''}`;
      const primerOn = app.rules().primer.on;
      html = `<div class="gm-rm-row"><b class="gm-rm-code" data-gmroomcode><span>${esc(code.slice(0, 3))}</span><span>${esc(code.slice(3))}</span></b>${MARK[cn] ? `<span class="gm-rm-st" data-conn="${esc(cn)}">${MARK[cn]}</span>` : ''}<span class="gm-rm-n" data-gmcount>${esc(n)}</span>
        <div class="gm-rm-acts"><button type="button" data-gmprimer>${esc(primerOn ? PRIMER_WORDS.hide : PRIMER_WORDS.show)}</button><button type="button" class="${rs.length ? '' : 'primary'}" data-gminvite>Invite</button></div></div>${rs.length ? '' : '<p class="gm-rm-hint">No players yet.</p>'}`;
    }
    if (box.dataset.sig !== html) { box.dataset.sig = html; box.innerHTML = html; }
  }
  function renderBoard() {
    renderRoom();
    paintWeightDot();
    const wt = $('#gm-weight'), wsig = weightTable();
    if (wt && wt.dataset.sig !== wsig) { wt.dataset.sig = wsig; wt.innerHTML = wsig; }
    const wsum = $('#gm-wfold-sum');
    if (wsum) wsum.textContent = S().tableWeight.hunters ? `Fudge ${signed(S().tableWeight.hunters)}` : '';
    const s = S(), rs = remotes(), roster = A().sync.roster();
    const shownLocal = visibleLocalHunters(s.hunters, { hasRemotes: rs.length > 0, R: app.rules() });
    const cards = shownLocal.map(h => cardHtml(h, false, '', roster)).concat(rs.map(r => cardHtml(r.data, true, r.key, roster)));
    const html = cards.join('') || '<p class="empty">No hunters yet.</p>';
    const b = $('#gm-board');
    if (b && b.dataset.sig !== html) { b.dataset.sig = html; b.innerHTML = html; paintBars(b); }
    renderSheet();
  }
  /**
   * The hunters the GM may pick: this phone's (skipping an untouched placeholder while room players are present),
   * then the players' sheets. Each is a hunter reference (src/core/ids.ts `HunterRef`) and the id its checkbox carries:
   * a hunter id or a sheet key, which never look alike (a sheet key holds a ':').
   */
  const targetList = () => {
    const rs = remotes();
    return pickables(visibleLocalHunters(S().hunters, { hasRemotes: rs.length > 0, R: app.rules() }), rs);
  };
  function renderTargetPicker(kind, boxId, allId, sumId, items) {
    const set = pickers[kind];
    for (const k of [...set]) if (!items.some(i => i.id === k)) set.delete(k);
    const box = $(boxId);
    if (!box) return;
    const sig = items.map(i => i.id + i.name).join('|');
    if (box.dataset.sig !== sig) {
      box.dataset.sig = sig;
      box.innerHTML = items.map(i => `<label class="gm-chk"><input type="checkbox" data-sel-for="${kind}" data-sel="${esc(i.id)}"><span>${esc(i.name)}${i.ref.kind === 'remote' ? ' (player phone)' : ''}</span></label>`).join('');
    }
    box.querySelectorAll('input[data-sel]').forEach(c => { c.checked = set.has(c.dataset.sel); });
    const all = $(allId);
    if (all) all.checked = items.length > 0 && set.size === items.length;
    const sum = $(sumId);
    if (sum) sum.textContent = kind === 'bcast' ? (set.size ? `(${set.size})` : '(none)') : (set.size ? `${set.size} selected` : 'No hunters selected');
  }
  function renderTargets() {
    const items = targetList();
    renderTargetPicker('award', '#gm-targets', '#gm-all', '#gm-sel-sum-a', items);
    renderTargetPicker('bcast', '#gm-b-targets', '#gm-b-all', '#gm-sel-sum-b', items);
    renderTargetPicker('quest', '#gm-q-targets', '#gm-q-all', '#gm-sel-sum-q', items);
    const bWrap = $('#gm-b-pick-wrap'), bSel = $('#gm-b-to-sel');
    if (bWrap && bSel) bWrap.hidden = !bSel.checked;
    return items;
  }
  /** The picked hunters for action sheet `kind`: this phone's by hunter id, the players' by sheet key. */
  const pickedFor = kind => {
    const set = pickers[kind];
    const refs = targetList().filter(i => set.has(i.id)).map(i => i.ref);
    return { local: refs.flatMap(r => (r.kind === 'local' ? [r.hunterId] : [])), remote: refs.flatMap(r => (r.kind === 'remote' ? [r.remote] : [])) };
  };
  const nameOf = id => (store.hunter(id) || {}).name || id;

  // ── remote hunters: HP and status for the player's phone, posted to the outbox (src/core/sync/outbox.ts) ──
  /** Posts a room message: the outbox keeps it in the save and sends it until the room takes it, once. Answers `sync.post`'s answer. */
  const roomPost = (type, body) => { const sy = A().sync; return sy.post(sy.event(type, body)); };
  /**
   * Whether a message just posted goes now (this phone is connected to the room) or waits in the outbox for the room's next
   * answer (`postNews`): asked only after a post that was made.
   */
  const goesNow = () => postNews({ ok: true }, A().sync.conn()) === 'sent';
  /** Why `sync.post` posted nothing (`noRoom`, `notEvent`), or null when it posted. */
  const whyNot = r => ('why' in r ? r.why : null);
  /** Why a message was not posted, for the line under the form. */
  const notPosted = (r, who) => (whyNot(r) === 'noRoom' ? `${who}. Create a room with the room button at the top to reach players' phones.` : `${who}. The room rejected this message.`);
  const remoteName = key => sheetName(remotes(), key, 'hunter');
  /** A remote hunter's row in this phone's fight: it holds the hunter's HP and statuses until the fight ends, so the board's edit goes to it. */
  const fightRowOf = key => { const at = A().hunter.fightOf({ key }); return at && at.at === 'row' ? at.cid : null; };
  /** The row of this phone's fight that holds hunter `who` (this phone's by `hid`, a player's by `key`), or null. */
  const heldRow = who => { const at = A().hunter.fightOf(who), f = S().fight; return at && at.at === 'row' && f ? f.rows.find(r => r.id === at.cid) || null : null; };
  function sendHp(key, n) {
    const name = remoteName(key), cid = fightRowOf(key);
    if (cid !== null) { if (ui.wrote('GM', A().combat.adjust(cid, { hp: n }))) say('#gm-board-msg', `${n < 0 ? 'Damaged' : 'Healed'} ${name} by ${Math.abs(n)} in the fight.`); return; }
    const p = postable('hp', { to: [key], hp: n, reason: 'GM' }), hp = `${n < 0 ? '−' : '+'}${Math.abs(n)} HP`;
    if (!p.ev) return say('#gm-board-msg', notPosted(p, `Not sent to ${name}`), true);
    if (!gmWrite('gm-hp', null, [p.ev], [line('system', `${n < 0 ? 'Damage' : 'Heal'} ${Math.abs(n)}`, name)])) return;
    say('#gm-board-msg', goesNow() ? `Sent ${hp} to ${name}.` : `Saved. ${name} will get ${hp} once the room confirms it.`);
  }
  /**
   * Revive of a player's dead hunter. One this phone's fight holds is revived there (the fight's `life` command), and its
   * phone hears the new life in the room's `vitals`; one no fight holds gets the room's `revive`, with its log line.
   */
  function sendRevive(key) {
    const name = remoteName(key), cid = fightRowOf(key);
    if (cid !== null) { if (ui.wrote('GM', A().combat.revive(cid))) say('#gm-board-msg', `Revived ${name} in the fight.`); return; }
    const p = postable('revive', { to: [key] });
    if (!p.ev) return say('#gm-board-msg', notPosted(p, `Not sent to ${name}`), true);
    if (!gmWrite('gm-revive', null, [p.ev], [line('system', 'Revive', name)])) return;
    say('#gm-board-msg', goesNow() ? `Sent Revive to ${name}.` : `Saved. ${name} will be revived once the room confirms it.`);
  }
  /** Sets or hides a player hunter's display-only level cap chip through the room `capSet` event. */
  function sendCap(key, cap) {
    const name = remoteName(key), chip = capDisplayChip(cap, app.rules());
    const p = postable('capSet', { to: [key], cap });
    if (!p.ev) { say('#gm-board-msg', notPosted(p, `Not sent to ${name}`), true); renderBoard(); return; }
    if (!gmWrite('gm-cap', null, [p.ev], [line('system', 'Cap display updated', `${name}: ${chip ?? CAP_DISPLAY_WORDS.hiddenOption}.`)])) { renderBoard(); return; }
    say('#gm-board-msg', goesNow() ? CAP_DISPLAY_WORDS.sent(name, chip) : CAP_DISPLAY_WORDS.savedSync(name, chip));
  }
  /** One status put on (`add`) or taken off (`remove`) a player's hunter: on its row in this phone's fight, else posted. */
  function sendStatus(key, change, verb) { // verb(name) → confirmation line
    const name = remoteName(key), cid = fightRowOf(key), a = change.add;
    if (cid !== null) {
      if (ui.wrote('GM', A().combat.status(cid, a ? { add: { key: a.key, def: a.def, rounds: a.rounds, tier: a.source.tier } } : { remove: change.remove }))) say('#gm-board-msg', `${verb(name)}.`);
      return;
    }
    const r = roomPost('status', { to: [key], ...(a ? { add: [a] } : { remove: [change.remove] }) });
    if (!r.ok) return say('#gm-board-msg', notPosted(r, `Not sent to ${name}`), true);
    say('#gm-board-msg', goesNow() ? `${verb(name)}.` : `Saved. The status change for ${name} will sync once the room confirms it.`);
  }
  async function addRemoteStatus(key) {
    const name = remoteName(key);
    const rank = (remotes().find(x => x.key === key) || { data: { rank: 'E' } }).data.rank;
    const res = await A().forge.status({ mode: 'apply', title: `Status for ${name}`, target: name, rank });
    const r = remotes().find(x => x.key === key);
    if (!res || !res.key || !r) return;
    const def = res.def || app.rules().conditions[res.key];
    sendStatus(key, { add: { key: res.key, rounds: res.rounds ?? null, def, source: res.source || gmSource(r.data.rank) } }, n => `Sent ${def.label} status to ${n}`);
  }

  // ── award: the reward editor (app.api.maker.rewards) and who gets it ──
  /** @type {import('../core/api.ts').RewardEditor | null} */
  let editor = null;
  /**
   * The Award form's tie to a fight's drop, and what it opens with when the GM view is next drawn: the one value of the
   * machine in src/core/award.ts, stepped only by `draft`.
   * @type {import('../core/award.ts').AwardDraft}
   */
  let awardDraft = BLANK_DRAFT;
  /** @type {import('../core/api.ts').QuestFields | null} Issue quest's fields: the one quest form (quest-fields.js) */
  let questForm = null;
  /**
   * The Award form after `e`: its draft stepped (award.ts `draftStep`), the form filled or emptied as the step says, and
   * the line that names the loot it holds drawn again. Answers whether the table took it.
   * @param {import('../core/award.ts').AwardDraftEvent} e
   */
  function draft(e) {
    const r = draftStep(awardDraft, e); if (!r) return false;
    awardDraft = r.draft;
    if (r.form.do === 'fill') editor.set(r.form.rewards, r.form.bundle || undefined);
    else if (r.form.do === 'clear') editor.set(newRewards());
    showTie();
    return true;
  }
  /** The drop the Award form holds while it waits; null for a form tied to none, or once the drop was dealt with. */
  const tiedDrop = () => (awardDraft.at === 'tied' && awardDraft.tie.kind === 'drop' ? dropWaiting(S().loot, awardDraft.tie.fight) : null);
  /** The waiting reward a send from `form` approves, while it still waits; null for a form tied to none. */
  const waitingOf = (form = awardDraft) => { const id = sendApproves(form); return id ? pendingOf(S()).find(p => p.id === id && p.at === 'waiting') || null : null; };
  /** The line over the reward that says what the form is tied to (a fight's loot, a waiting reward), and the send's words. */
  function showTie() {
    const p = $('#gm-award-tie'), d = tiedDrop(), w = waitingOf(), g = sendGives(awardDraft); if (!p) return;
    p.hidden = !d && !w && !g;
    p.textContent = d ? `Fight loot: ${dropLine(d, ui.fmt, app.rules())}. Tap Send award to give it, or close Award to save it for later.` : w ? PENDING_WORDS.tie(w.name, w.from, w.what)
      : g ? SHELF_WORDS.tie(g.given.name, whoName(g.to)) : '';
    const go = $('#gm-award-go'); if (go) go.textContent = w ? PENDING_WORDS.approve : g ? SHELF_WORDS.send : 'Send award';
  }
  // Award loot… opens the drop the Loot dropped window offered, the oldest waiting (combat.js `offerDrop`)
  app.api.award = { open(rewards, bundleId, drop) {
    const d = drop ? lootOffered(S().loot) : null;
    draft({ type: 'open', rewards, bundle: bundleId || null, tie: d ? { kind: 'drop', fight: d.fight } : null }); app.go('gm');
  } };
  const syncTabs = () => {
    if (!root) return;
    const cur = app.tab('gm') || 'live';
    for (const b of root.querySelectorAll('[data-gm-tab]')) {
      const on = b.dataset.gmTab === cur;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    }
    for (const p of root.querySelectorAll('[data-gm-pane]')) p.hidden = p.dataset.gmPane !== cur;
  };
  const activateTab = (tabId, focusBtn) => {
    app.setTab('gm', tabId);
    syncTabs();
    if (root && root.getBoundingClientRect().top < 0) window.scrollTo(0, 0);
    if (focusBtn) root?.querySelector(`[data-gm-tab="${tabId}"]`)?.focus({ preventScroll: true });
  };
  app.api.gm = {
    /** @param {import('../core/api.ts').GmSectionId} id */
    openSection(id) {
      if (ACTION_SHEETS.includes(id)) {
        app.setTab('gm', 'live');
        app.go('gm');
        if (!root) return;
        syncTabs();
        openAction(oneOf(id, ['award', 'bcast', 'quest', 'gate'], 'award'));
        return;
      }
      if (id === 'words') {
        app.setTab('gm', 'live');
        app.go('gm');
        if (!root) return;
        syncTabs();
        A().words.seen();
        const wq = $('#gm-waiting-queue');
        if (wq instanceof HTMLElement) wq.scrollIntoView({ block: 'start' });
        return;
      }
      open[id] = true;
      app.setTab('gm', PREP_SECS.includes(id) ? 'prep' : 'live');
      app.go('gm');
      if (!root) return;
      syncTabs();
      applyOpen();
      const sec = root.querySelector(`.gm-sec[data-sec="${id}"]`);
      if (sec instanceof HTMLElement) sec.scrollIntoView({ block: 'start' });
    },
  };
  function openDraft() {
    if (!draft({ type: 'drawn' })) return;
    app.setTab('gm', 'live');
    syncTabs();
    openAction('award');
    say('#gm-award-msg', waitingOf() || sendGives(awardDraft) ? '' : 'Select who gets it, then tap Send award.');
  }
  function doAward() {
    const g = sendGives(awardDraft);
    if (g) {
      if (editor.blocked()) return say('#gm-award-msg', UNFINISHED_ROWS, true);
      const tied = awardDraft;
      holdGive(g.to, editor.value(), g.given, '#gm-board-msg', () => { if (awardDraft === tied) draft({ type: 'sent' }); });
      closeSheet();
      return;
    }
    const w = waitingOf(), { local, remote } = w ? recipient(w) : pickedFor('award');
    if (!local.length && !remote.length) return say('#gm-award-msg', 'Select at least one hunter.', true);
    if (editor.blocked()) return say('#gm-award-msg', UNFINISHED_ROWS, true);
    const rw = editor.value();
    if (isEmptyReward(rw)) return say('#gm-award-msg', 'Add something to the reward: XP, gold, ability points, or an item, skill, title, boon, or status.', true);
    const res = sendAward(local, remote, rw, null, '#gm-award-msg', awardDraft);
    if (res.sent) {
      draft({ type: 'sent' });
      if (!res.bad) {
        closeSheet();
        if (res.note) {
          say('#gm-board-msg', res.note);
          ui.toast('GM', res.note, { kind: 'info', key: 'gm-award-sent' });
        }
      }
    }
  }
  /** Who a waiting reward is for, as Send award takes it: this phone's hunter by id, a player's by sheet key. */
  const recipient = w => { const hid = localHunter(S(), w); return hid ? { local: [hid], remote: [] } : { local: [], remote: [w.to] }; };
  /**
   * `rw` given to this phone's hunters `local` and posted to the players' `remote`, in one write with its log line (and,
   * from the Award form, the drop its draft holds dealt with, award.ts `sendDeals`: a loot send that would miss a picked
   * player is not made). `bundle`: the bundle it was given from by hand (the GM's awards for roleplay), recorded in each
   * hunter's chronicle and shown in its window's words. From a form tied to a reward waiting for the GM, the send is its
   * approval: the record approved in the same write (hunter/pending.ts `pendingApproved`), so a second approve, from the
   * list or another tab, writes and posts nothing. Says what it did under `msg`; answers `{ sent, note, bad }`.
   * @param {string[]} local @param {import('../core/ids.ts').SheetKey[]} remote @param {import('../core/rewards.ts').Rewards} rw
   * @param {import('../core/protocol.ts').GivenBundle | null} bundle @param {string} msg @param {import('../core/award.ts').AwardDraft} [form]
   * @returns {{ sent: boolean; note: string; bad: boolean }}
   */
  function sendAward(local, remote, rw, bundle, msg, form = BLANK_DRAFT) {
    const failWith = note => { say(msg, note, true); return { sent: false, note, bad: true }; };
    const approves = sendApproves(form), w = waitingOf(form);
    if (approves && !w) return failWith(PENDING_WORDS.refusals.answered);
    const earned = w ? { from: w.from, what: w.what } : null;
    const hasUniqueJob = !!(rw.job && canonicalUniqueClass(rw.job));
    const hasRareJob = !!(rw.job && !hasUniqueJob && canonicalRareClass(rw.job));
    const wireBase = hasUniqueJob ? stripRewardJob(rw) : rw;
    const held = remote.length && wireBase.statuses.length ? remote.filter(k => fightRowOf(k) !== null) : [], free = remote.filter(k => !held.includes(k));
    const { statuses: _onRow, ...kept } = wireBase, rest = { ...newRewards(), ...kept };
    const awards = [{ to: free, rewards: wireBase }, { to: held, rewards: rest }].filter(a => a.to.length && (bundle || !isEmptyReward(a.rewards)))
      .map(a => ({ to: a.to, p: w ? postableEvent(pendingAwardEvent(w, a.rewards)) : postable('award', { ...a, ...(bundle ? { bundle } : {}) }) }));
    const lost = remote.filter(k => awards.some(a => !a.p.ev && a.to.includes(k))), posted = remote.filter(k => !lost.includes(k));
    const failed = !lost.length ? '' : awards.some(a => a.p.why === 'noRoom') ? `${andList(lost.map(remoteName))} need${lost.length === 1 ? 's' : ''} a room. Create or reopen one with the room button at the top.` : `Not sent to ${andList(lost.map(remoteName))}. The room rejected this award.`;
    const deal = sendDeals(form, lost.length);
    if (isRefused(deal)) return failWith(`${failed} Nothing was sent, and the loot is still saved.`);
    // a waiting reward is approved only with its award: one the room would not take stays waiting, never lost
    if (approves && lost.length) return failWith(`${failed} Nothing was sent, and the reward is still pending.`);
    const here = local.map(nameOf), away = posted.map(remoteName);
    // the log line says only the job that landed: built once the grants and claims are known (award.ts `awardSaid`)
    const said = awardSaid({ R: app.rules(), rewards: rw, bundle: bundle ? bundle.name : null, to: { local, remote: posted }, names: { local: nameOf, remote: remoteName },
      line: (bits, names) => line('award', bundle ? 'GM gave' : earned ? 'GM approved' : 'GM award', `${earned ? `${PENDING_WORDS.earned(earned.from, earned.what)}: ` : ''}${bits} → ${names.join(', ')}`, local[0] || null) });
    // every hunter of this phone granted, every player's award posted, the log line, and what this phone's fight holds
    // (each local hunter's fight parts, a held player's statuses) on the rows: one write (src/core/award.ts, hunter.grantWrite)
    const locals = local.map(hid => ({ hid, vitals: /** @type {import('../core/hunter/grant.ts').VitalsAt} */ (A().hunter.fightOf({ hid }) ? 'fight' : 'sheet') }));
    const day = { ...stepTime(S(), new Date()), R: app.rules() }, events = awards.flatMap(a => (a.p.ev ? [a.p.ev] : [])), code = room();
    const players = playerHeld(remotes(), posted.filter(k => held.includes(k)), wireBase.statuses);
    const remoteJobTargets = (hasUniqueJob || hasRareJob) ? posted.map(key => ({ key, name: remoteName(key) })) : [];
    const jobStamp = hasUniqueJob && remoteJobTargets.length && code ? A().sync.stamp() : null;
    const jobOnly = !!(rw.job && isEmptyReward(stripRewardJob(rw)));
    const jobOnlyUnique = hasUniqueJob && jobOnly;
    const out = A().hunter.grantWrite(bundle ? 'gm-give' : 'gm-award', sv => {
      const a = gmAward(
        sv, locals, rw, { room: code, events, said }, day, bundle, earned ? earned.from : null,
        remoteJobTargets.length ? { targets: remoteJobTargets, heldRemote: k => fightRowOf(k) !== null, stamp: jobStamp } : null,
      );
      const dealt = deal.deals ? dropDealt(a.save, deal.deals) : a.save;
      // Leave a job-only waiting reward pending if every recipient's job was refused (unique refusal or local held/down),
      // while saving any GM edit made in the Award form.
      const keepPending = !!(approves && !bundle && awardKeepsPending(rw, a));
      const save = approves && !isRefused(dealt)
        ? (keepPending ? pendingEdited(dealt, approves, rw) : pendingApproved(dealt, approves, rw))
        : dealt;
      if (isRefused(save)) return save;
      return { ...a, save, keepPending, held: [...a.granted.map(({ hid, g }) => ({ who: { hid }, ...g.fight })), ...players] };
    });
    if (isRefused(out)) return failWith(out.why === 'no-drop' ? `${LOOT_WORDS['no-drop']} Nothing was sent.` : out.why === 'answered' || out.why === 'no-reward' ? PENDING_WORDS.refusals[out.why] : 'Could not save. Nothing was sent.');
    if (events.length || out.remoteClaimed.length) A().sync.flush();
    // one System popup per hunter, queued by ui.system; a bundle's in its own words.
    // Skip the popup when the reward stayed pending or when a unique-job-only award/bundle was refused (no empty window).
    /** @type {import('../core/api.ts').RewardWindow | undefined} */
    const words = bundle && bundle.window ? { title: bundle.window.title, body: bundle.window.line || bundle.name, tag: '! Reward', kind: 'quest' }
      : earned ? { title: 'REWARD RECEIVED', body: PENDING_WORDS.approvedBody(earned.from, earned.what), tag: '! Reward', kind: 'quest' } : undefined;
    for (const { hid, g } of out.granted) {
      const hidePopup = out.keepPending || (jobOnly && g.job === null && !!g.jobRefused);
      A().hunter.granted(hid, g, hidePopup ? { ...(words ?? {}), popup: false } : words);
    }
    const refusalNotes = out.remoteJobRefused.map(r => uniqueJobRefusalText(r.refusal, r.name));
    for (const note of refusalNotes) ui.toast('Class', note, { kind: 'warning' });
    const remoteHeldNotes = out.remoteJobHeld.map(r => plainJobRefusalText(r.job, r.name, 'held'));
    const localRefusalNotes = out.granted.flatMap(({ hid, g }) => (
      g.jobRefused ? [uniqueJobRefusalText(g.jobRefused, nameOf(hid))]
        : g.jobWhy && rw.job ? [plainJobRefusalText(canonicalRareClass(rw.job) ?? rw.job, nameOf(hid), g.jobWhy)] : []
    ));
    const remoteHeldKeys = new Set(out.remoteJobHeld.map(r => r.key));
    const awayReached = jobOnlyUnique ? out.remoteClaimed.map(remoteName)
      : (jobOnly && remoteHeldKeys.size ? posted.filter(k => !remoteHeldKeys.has(k)).map(remoteName) : away);
    const hereReached = jobOnly ? out.granted.filter(({ g }) => g.job !== null).map(({ hid }) => nameOf(hid)) : here;
    const sentTo = names => (names.length ? (earned ? PENDING_WORDS.approved(andList(names)) : `${bundle ? `Gave ${bundle.name} to` : 'Sent to'} ${andList(names)}.`) : '');
    const waiting = awayReached.length && !goesNow() ? `Saved. ${andList(awayReached)} will get it once the room confirms it.` : '';
    const allNotes = [waiting ? sentTo(hereReached) : sentTo([...hereReached, ...awayReached]), waiting, failed, ...localRefusalNotes, ...remoteHeldNotes, ...refusalNotes].filter(Boolean);
    const note = allNotes.join(' ');
    const bad = !!lost.length || refusalNotes.length > 0 || localRefusalNotes.length > 0 || remoteHeldNotes.length > 0;
    say(msg, note, bad);
    return { sent: !out.keepPending, note, bad };
  }
  /** The keys of the last awards given from this phone, newest first (bundles.ts `readRecent`, `recentGives`). */
  const recentMemory = store.device('give-recent');
  /**
   * The GM's awards for roleplay (src/core/registry/bundles.ts): Give… opens the shelf (give-shelf.js) for one hunter of
   * the board. In a room the award tapped opens in the Award form, tied to its bundle and hunter, and the form's Give is
   * held (`holdGive`); alone the award tapped is held at once. `id`: this phone's hunter id or a player's sheet key.
   * @param {string} id
   */
  async function giveFrom(id) {
    const own = A().bundles.list().map(b => ({ key: b.id, name: b.name, rewards: b.rewards, window: b.window || null }));
    const b = await giveShelf({ name: whoName(id), own, recent: readRecent(recentMemory.read()), R: app.rules() });
    if (!b) return;
    const given = { key: b.key, name: b.name, window: b.window };
    // ruling 20 (SMX-gates-5.2): in a room every reward is editable before a player sees it, so the pick opens the Award
    // form with the award filled in and only its Give is held; alone it is held as picked (hunter/pending.ts `ROUTE`)
    if (!rewardWaits(app.seat())) return holdGive(id, b.rewards, given, '#gm-board-msg');
    pickers.award.clear(); pickers.award.add(id);
    draft({ type: 'open', rewards: b.rewards, bundle: null, tie: { kind: 'shelf', given, to: id } }); openDraft(); renderTargets();
  }
  /** The name of hunter `id`: this phone's by hunter id, a player's by sheet key. */
  const whoName = id => (parseSheetKey(id) ? remoteName(id) : nameOf(id));
  /**
   * Award `rw` given as bundle `given` to hunter `id` (this phone's hunter id or a player's sheet key), held back for
   * `GIVE_HOLD_MS` under a toast with Undo (held.ts), then given by the one path an award takes (`sendAward`). Undo drops
   * it; nothing was written. `then` runs once it is given.
   */
  function holdGive(id, rw, given, msg, then = () => {}) {
    const key = parseSheetKey(id), heldIn = room();
    const give = () => {
      // a player's award goes to the room it was picked in, or not at all (SMX-gates-5.3b)
      if (key && room() !== heldIn) return say(msg, `Not given. The room changed before ${given.name} was sent.`, true);
      if (!sendAward(key ? [] : [id], key ? [key] : [], rw, given, msg).sent) return;
      recentMemory.write(recentGives(recentMemory.read(), given.key));
      then();
    };
    ui.toast(SHELF_WORDS.toastTag, SHELF_WORDS.given(given.name, whoName(id)), { hold: { what: { kind: 'give', to: id, bundle: given.key }, ms: GIVE_HOLD_MS, act: give, undo: SHELF_WORDS.undo } });
  }
  // ── Waiting for you: the rewards the app would have paid by itself, until the GM answers each (hunter/pending.ts) ──
  /** The rewards waiting in this phone's room, oldest first; none out of a room. */
  const waitingHere = () => { const code = room(); return code ? waitingIn(S(), code) : []; };
  /** Draws the list and its head summary ("2 waiting"). */
  function renderWaiting() {
    const list = waitingHere(), R = app.rules(), W = PENDING_WORDS, rs = remotes();
    const hunterOf = w => { const hid = localHunter(S(), w); return hid ? store.hunter(hid) : (rs.find(r => r.key === w.to)?.data ?? null); };
    const html = list.length ? list.map(w => {
      const targetH = hunterOf(w), owed = targetH?.debt ?? 0;
      const pay = paysDebt(w.from) && w.rewards.gold > 0 && owed > 0
        ? debtStep(owed, { type: 'clearGold', gold: w.rewards.gold }, R)
        : null;
      const paidInfo = pay && (pay.paid > 0 || pay.burn > 0)
        ? { total: w.rewards.gold, paid: pay.paid, burn: pay.burn, kept: pay.kept, left: pay.debt }
        : null;
      const keptAfterDebt = pay ? pay.kept : w.rewards.gold;
      const gCut = targetH && takesGuildCut(w.from) && keptAfterDebt > 0 ? guildGoldStep(keptAfterDebt, targetH, R) : null;
      const afterDebt = pay?.debt ?? owed;
      const baseXp = Math.trunc(w.rewards.xp || 0);
      const xpCut = afterDebt > 0 && baseXp > 0 && R.reviveDebtXpRate < 1
        ? { base: baseXp, xp: debtStep(afterDebt, { type: 'xp', xp: baseXp }, R).xp, rate: R.reviveDebtXpRate, left: afterDebt }
        : null;
      const dline = clearPreviewLine(paidInfo, gCut, xpCut);
      return `<li class="gm-pw-row" data-pw="${esc(w.id)}"><div><b>${esc(w.name)}</b> <span class="gm-pw-what">${esc(W.earned(w.from, w.what))}</span></div>`
        + `<div class="gm-pw-lines">${esc(rewardLines(R, w.rewards).join(', '))}</div>`
        + (dline ? `<div class="gm-pw-lines" data-pw-debt>${esc(dline)}</div>` : '')
        + `<div class="gm-row"><button type="button" class="primary" data-pw-approve>${esc(W.approve)}</button><button type="button" data-pw-edit>${esc(W.edit)}</button><button type="button" class="danger" data-pw-refuse>${esc(W.refuse)}</button></div></li>`;
    }).join('')
      : `<li class="empty">${esc(W.none)}</li>`;
    const ul = $('#gm-pw'); if (ul.dataset.sig !== html) { ul.dataset.sig = html; ul.innerHTML = html; }
    const bar = $('#gm-pw-bar'), allBtn = $('#gm-pw-all');
    if (bar && allBtn) {
      bar.hidden = list.length < 2;
      allBtn.textContent = W.approveAllCount(list.length);
    }
    $('#gm-hsum-waiting').textContent = W.summary(list.length);
  }
  /** Approves all waiting rewards in this room in one atomic core step (hunter/pending.ts `pendingApproveAll`). */
  function approveAllWaiting() {
    const code = room(); if (!code) return;
    const heldLocals = new Set(S().hunters.filter(h => heldRow({ hid: h.id })).map(h => h.id));
    const heldRemotes = new Set(remotes().filter(r => fightRowOf(r.key) !== null).map(r => r.key));
    const day = { ...stepTime(S(), new Date()), R: app.rules() };
    const stamp = A().sync.stamp();
    const out = A().hunter.grantWrite('gm-approve-all', sv => {
      const res = pendingApproveAll(sv, code, { day, heldLocals, heldRemotes, stamp });
      if (isRefused(res)) return res;
      const remoteHeld = res.remoteStatuses.flatMap(x => playerHeld(remotes(), [x.key], x.statuses));
      return { ...res, held: [...res.granted.map(({ hid, g }) => ({ who: { hid }, ...g.fight })), ...remoteHeld] };
    });
    if (isRefused(out)) {
      say('#gm-pw-msg', out.why === 'no-reward' || out.why === 'outbox-full' ? PENDING_WORDS.refusals[out.why] : 'Could not save. Nothing was sent.', true);
      return;
    }
    if (out.posted.length || out.remoteClaimed.length) A().sync.flush();
    for (const { hid, g, rec } of out.granted) {
      A().hunter.granted(hid, g, { title: 'REWARD RECEIVED', body: PENDING_WORDS.approvedBody(rec.from, rec.what), tag: '! Reward', kind: 'quest' });
    }
    const remoteRefusalNotes = out.remoteJobRefused.map(r => uniqueJobRefusalText(r.refusal, r.name));
    for (const note of remoteRefusalNotes) ui.toast('Class', note, { kind: 'warning' });
    const toastedLocal = new Set(out.granted.filter(({ g }) => !!g.jobRefused).map(({ hid, g }) => `${hid}:${g.jobRefused.className}`));
    const localRefusalNotes = out.localJobRefused.map(r => {
      const note = uniqueJobRefusalText(r.refusal, r.name);
      if (!toastedLocal.has(`${r.hid}:${r.refusal.className}`)) ui.toast('Class', note, { kind: 'warning' });
      return note;
    });
    const localHeldNotes = out.localJobHeld.map(r => plainJobRefusalText(r.job, r.name, r.why));
    const refusalNotes = [...localRefusalNotes, ...localHeldNotes, ...remoteRefusalNotes];
    const n = out.approved.length;
    const msg = n === 0 && refusalNotes.length ? refusalNotes.join(' ')
      : out.remaining > 0 ? PENDING_WORDS.approvedAllPartial(n, out.remaining)
      : (out.posted.length || out.remoteClaimed.length) && !goesNow() ? PENDING_WORDS.approvedAllSaved(n)
      : PENDING_WORDS.approvedAll(n);
    say('#gm-pw-msg', refusalNotes.length && n > 0 ? `${msg} ${refusalNotes.join(' ')}` : msg, out.remaining > 0 || refusalNotes.length > 0);
  }
  /**
   * The GM's answer to waiting reward `id`: approved as it stands (Send award's one path, tied to the record), opened in
   * the Award form's fields to edit first, or refused (its record and the player's window, one write).
   * @param {string} id @param {'approve' | 'edit' | 'refuse'} how
   */
  function answerWaiting(id, how) {
    const w = waitingHere().find(p => p.id === id); if (!w) return say('#gm-pw-msg', PENDING_WORDS.refusals['no-reward'], true);
    const to = recipient(w);
    if (how === 'approve') { sendAward(to.local, to.remote, w.rewards, null, '#gm-pw-msg', { at: 'tied', tie: { kind: 'pending', id: w.id } }); return; }
    if (how === 'edit') {
      pickers.award.clear(); pickers.award.add(to.local[0] || w.to);
      draft({ type: 'open', rewards: w.rewards, bundle: null, tie: { kind: 'pending', id: w.id } }); openDraft(); renderTargets(); return;
    }
    const log = { at: new Date().toISOString(), cap: app.rules().logCap };
    if (!ui.wrote('GM', store.apply('gm-refuse', s => pendingRefused(s, w.id, { stamp: A().sync.stamp(), log })))) return;
    A().sync.flush();
    say('#gm-pw-msg', PENDING_WORDS.refused(w.name));
  }
  /** "Mira", "Mira and Brakk", "Mira, Brakk and Eldrin". */
  const andList = names => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

  // ── broadcast ──
  const bcast = () => ({ tag: $('#gm-b-tag').value.trim() || '! Notification', title: $('#gm-b-title').value.trim(), body: $('#gm-b-body').value, kind: $('#gm-b-kind').value });
  function renderPreview() {
    const b = bcast(), p = $('#gm-prev');
    p.className = `gm-prev k-${SYS_KINDS.includes(b.kind) ? b.kind : 'info'}`;
    p.querySelector('.n-tag').textContent = b.tag; p.querySelector('.n-big').textContent = b.title || '(title)'; p.querySelector('.n-body').textContent = b.body;
  }
  function doBroadcast() {
    const b = bcast();
    if (!b.title) return say('#gm-b-msg', 'Enter a title.', true);
    const only = $('#gm-b-to-sel').checked, { local, remote } = pickedFor('bcast');
    if (only && !remote.length && !local.length) return say('#gm-b-msg', 'Select at least one hunter, or choose Everyone.', true);
    // the log line and the post are one write: the line never says Broadcast for a post that was not made, nor the
    // reverse; the window here shows only what was written
    const said = [line('system', `Broadcast: ${b.title}`, b.body)], shown = () => ui.system({ tag: b.tag, title: b.title, body: b.body || undefined, kind: b.kind });
    if (only && !remote.length) {
      if (!addLog('system', `Broadcast: ${b.title}`, b.body)) return;
      shown(); say('#gm-b-msg', `Shown here for the ${local.length === 1 ? 'hunter' : `${local.length} hunters`} picked on this phone.`); return;
    }
    const p = postable('system', { ...b, ...(only ? { to: remote } : {}) }), whom = only ? `${remote.length} selected hunter${remote.length === 1 ? '' : 's'}` : `room ${room()}`;
    if (!gmWrite('gm-broadcast', null, p.ev ? [p.ev] : [], said)) return;
    shown();
    if (!p.ev) say('#gm-b-msg', p.why === 'noRoom' ? 'Shown here. To reach players\' phones, create a room with the room button at the top.' : 'Shown here. The room rejected this broadcast.', p.why !== 'noRoom');
    else say('#gm-b-msg', goesNow() ? (only ? `Sent to ${whom}.` : `Shown here and sent to ${whom}.`) : `Shown here and saved. It will go to ${whom} once the room confirms it.`);
  }

  // ── issue quest ──
  function doIssue() {
    const why = questForm.check();
    if (why) return say('#gm-q-msg', why, true);
    const { local, remote } = pickedFor('quest'), secret = $('#gm-q-secret').checked;
    if (!local.length && !remote.length) return say('#gm-q-msg', 'Select at least one hunter.', true);
    if (!questReaches({ secret }, local.length + remote.length)) return say('#gm-q-msg', SECRET_WORDS.oneHunter, true);
    const v = questForm.value();
    // the offer the room carries and the draft a hunter here is issued are the same quest (quests.ts `questOffer`)
    const quest = questOffer({ ...v, secret }, v.dueHours !== null ? dueIn(v.dueHours, new Date()) : null), partial = { ...quest, from: /** @type {const} */ ('gm') };
    let msg = '';
    if (local.length) { const ids = A().quests.issue(local, partial); msg = Array.isArray(ids) && ids.length ? `Issued to ${local.length} hunter${local.length === 1 ? '' : 's'}.` : 'Could not issue the quest. Try again.'; }
    if (remote.length) {
      const r = roomPost('quest', { to: remote, quest });
      msg += !r.ok ? (whyNot(r) === 'noRoom' ? ' Create or reopen a room to send quests to players on other phones.' : ' The room rejected this quest.') : goesNow() ? ` Sent to ${remote.length} player${remote.length === 1 ? '' : 's'} in the room.` : ` Saved. ${remote.length} player${remote.length === 1 ? '' : 's'} in the room will get it once the room confirms it.`;
    }
    say('#gm-q-msg', msg.trim());
  }

  // ── session start: a backup, then the session count and the world day in one step (world.ts `sessionStarted`) ──
  function startSession() {
    const backup = store.backupNow('session'), r = A().gates.startSession(backup);
    if (!r.ok) return say('#gm-s-msg', 'Could not start the session because the world day could not advance.', true);
    const base = `Session ${r.session} began on day ${r.day}. ${backup ? 'A backup was saved on this device.' : 'Could not save a backup in this browser.'}`;
    say('#gm-s-msg', base, !backup);
    if (app.seat() === 'gm') {
      void A().sync.backupRoom('session-start').then(res => {
        const msgEl = document.querySelector('#gm-s-msg');
        if (!msgEl || !msgEl.textContent.startsWith(`Session ${r.session} began on day ${r.day}.`)) return;
        if ('kind' in res) say('#gm-s-msg', `${base} ${backupSaveErrorWords(res.kind)}`, true);
        else say('#gm-s-msg', `${base} ${BACKUP_WORDS.sessionSaved}`, !backup);
      });
    }
  }

  // ── spawn gate / quick fight launch / world day ──
  /** Renders active gates (Start fight / Edit party) and ready gates (Start) inside the GM Gate sheet. */
  function renderGateSheet() {
    const sheet = document.getElementById('gm-sheet');
    if (!sheet) return;
    const actBox = sheet.querySelector('#gm-g-active');
    const tplBox = sheet.querySelector('#gm-g-tpls');
    const R = app.rules();
    if (actBox) {
      const list = S().gates.filter(g => canGate(g, 'clear'));
      const html = list.length ? list.map(g => {
        const map = g.mapId ? A().maps.get(g.mapId) : null;
        const parts = [
          map ? map.name : GATE_TEMPLATE_WORDS.openArena,
          ...(hasGateWaves(g) ? [GATE_TEMPLATE_WORDS.waveLabel(activeGateWave(g) === 2 ? 2 : 1)] : []),
          ...(g.status === 'broken' ? ['Dungeon break'] : g.status === 'raiding' ? ['Raiding'] : []),
        ];
        const btns = canGate(g, 'fightStarted')
          ? `<button type="button" class="primary" data-gm-gate-start="${esc(g.id)}">${esc(GATE_TEMPLATE_WORDS.startFightButton)}</button><button type="button" class="quiet" data-gm-gate-edit="${esc(g.id)}">${esc(GATE_TEMPLATE_WORDS.editPartyButton)}</button>`
          : '';
        return `<div class="gm-g-row" data-gm-gate-row="${esc(g.id)}"><div class="gm-g-info"><div class="gm-g-top">${ui.rankBadge(g.rank)}<span class="gm-g-name">${esc(g.name)}</span></div><div class="gm-g-meta">${esc(parts.join(' · '))}</div></div>${btns ? `<div class="gm-g-acts">${btns}</div>` : ''}</div>`;
      }).join('') : `<p class="empty">${esc(GATE_TEMPLATE_WORDS.noActiveGates)}</p>`;
      if (actBox.dataset.sig !== html) { actBox.dataset.sig = html; actBox.innerHTML = html; }
    }
    if (tplBox) {
      const sBtn = sheet.querySelector('[data-gm-tpl-rank="S"]');
      const hasS = S().library.gates.some(g => g.rank === 'S');
      if (sBtn instanceof HTMLElement) {
        sBtn.hidden = !hasS;
        if (!hasS && sBtn.getAttribute('aria-pressed') === 'true') {
          sBtn.setAttribute('aria-pressed', 'false');
          sheet.querySelector('[data-gm-tpl-rank="all"]')?.setAttribute('aria-pressed', 'true');
        }
      }
      const activeBtn = sheet.querySelector('[data-gm-tpl-rank][aria-pressed="true"]');
      const filterRank = activeBtn instanceof HTMLElement ? (activeBtn.dataset.gmTplRank || 'all') : 'all';
      const rows = templateRows(R, oneOf(filterRank, RANKS, 'all'), S());
      const html = rows.map(row => `<div class="gm-g-row" data-gm-tpl-row="${esc(row.slug)}"><div class="gm-g-info"><div class="gm-g-top">${ui.rankBadge(row.rank)}<span class="gm-g-name">${esc(row.name)}</span></div><div class="gm-g-meta">${esc(row.meta)}</div></div><div class="gm-g-acts"><button type="button" data-gm-tpl-start="${esc(row.slug)}">${esc(GATE_TEMPLATE_WORDS.startButton)}</button></div></div>`).join('');
      if (tplBox.dataset.sig !== html) { tplBox.dataset.sig = html; tplBox.innerHTML = html; }
    }
  }
  function doSpawn() {
    const rank = $('#gm-g-rank').value, type = $('#gm-g-type').value, name = $('#gm-g-name').value.trim();
    const difficulty = parseDifficultyLevel(Number($('#gm-g-diff')?.value)) ?? undefined;
    const g = A().gates.spawn({ rank: rank || undefined, type: type || undefined, name: name || undefined, difficulty });
    if (!g) return;
    renderGateSheet();
    say('#gm-g-msg', `Spawned ${g.rank}-rank ${g.type} gate "${g.name}". It breaks on day ${g.breakDay}.`);
  }
  /** The world day moved by `n` (gates.js `advanceDay` writes its line); the day shown is redrawn by the change. */
  function advance(n) {
    if (!A().gates.advanceDay(n).ok) say('#gm-g-msg', 'Could not change the world day.', true);
  }

  // ── roll tables ──
  const tbl = () => TABLES.find(t => t.id === $('#gm-t-sel').value) || TABLES[0];
  const rank_ = () => $('#gm-t-rank').value;
  function listFor(t, rank = rank_()) {
    const tabs = /** @type {{ encounter?: Record<string, unknown>, [id: string]: unknown }} the GM's own tables, kept in the rules overrides */ (ov().gmTables || {});
    if (t.id === 'gate') return app.rules().gateNames.slice();
    if (t.id === 'encounter') return (tabs.encounter && Array.isArray(tabs.encounter[rank]) ? tabs.encounter[rank] : SEED.encounter[rank] || []).slice();
    return (Array.isArray(tabs[t.id]) ? tabs[t.id] : SEED[t.id] || []).slice();
  }
  /** The GM's roll table `t` written with `lines`: whether it was written. */
  const saveList = (t, lines) => setOv(o => writeTable(o, t.id, rank_(), lines));
  /** The GM's roll table `t` back to its seed: whether it was written. */
  const resetList = t => setOv(o => resetTable(o, t.id, rank_()));
  const lines = s => s.split('\n').map(x => x.trim()).filter(Boolean).slice(0, 200).map(x => x.slice(0, 300));
  function syncTableUi(force = false) {
    const t = tbl(), ta = $('#gm-t-list');
    $('#gm-t-rank-f').hidden = !t.ranked; $('#gm-t-edit').hidden = !!t.noEdit;
    const want = listFor(t).join('\n');
    if (force || (document.activeElement !== ta && !ta.dataset.dirty)) { if (ta.value !== want) ta.value = want; ta.dataset.dirty = ''; }
  }
  function doRoll() {
    const t = tbl(), rank = rank_();
    let text = '', fill = null;
    if (t.id === 'loot') {
      const r = A().inventory.rollLoot(rank, { boss: false });
      text = r.length ? r.map(e => (e.kind === 'gold' ? `${ui.fmt(e.gold)} gold` : (it => `${it.name} (${it.rar})`)(A().inventory.grant(e.item)))).join(', ') : 'Nothing.';
      text = `${rank}-rank loot: ${text}`;
    } else {
      const list = listFor(t);
      if (!list.length) return say('#gm-t-out', 'This table is empty. Add lines in the list below.', true);
      const pickLine = pick(list);
      if (t.id === 'urgent') {
        const [title, desc = '', xp = '0'] = pickLine.split('|').map(x => x.trim());
        text = `${title}${desc ? ': ' + desc : ''}${int(xp) ? ` (${int(xp)} XP)` : ''}`; fill = { title, desc, xp: int(xp) };
      } else text = t.id === 'encounter' ? `${rank}-rank fight: ${pickLine}` : pickLine;
    }
    const out = $('#gm-t-out'); out.textContent = text; out.classList.remove('bad');
    $('#gm-t-use').hidden = !fill; $('#gm-t-use').onclick = () => {
      if (!fill) return;
      const was = questForm.value();
      questForm.set({ kind: 'urgent', title: fill.title, desc: fill.desc, rewards: { ...was.rewards, xp: fill.xp || 0 }, dueHours: was.dueHours ?? 24 });
      app.setTab('gm', 'live'); syncTabs(); openAction('quest'); say('#gm-q-msg', 'Filled from the roll table. Select hunters above, then tap Issue quest.'); $('#gm-qf [name=title]')?.focus();
    };
    addLog('system', `Roll: ${t.label}`, text);
  }

  // ── rules editor ──
  function checkRules() {
    const ta = $('#gm-r-text'), raw = ta.value.trim() || '{}';
    let parsed; try { parsed = JSON.parse(raw); } catch (e) { return { err: `Invalid JSON: ${e.message}` }; }
    const { overrides, refused } = parseOverrides(parsed);
    if (refused.length) return { err: refusalWords(refused[0]) };
    if (!roomRulesFits(overrides)) return { err: RULE_SAVE_WORDS['too-big'] };
    return { parsed: overrides, diff: changedOverrideCount(overrides) };
  }
  /** Draws the live changed-from-default count and list in the Rules editor header and body. */
  function renderRuleChanges() {
    const ch = ruleChangesOf(app.rules(), { includeGm: true, includePhone: true });
    const hsum = $('#gm-hsum-rules');
    if (hsum) hsum.textContent = RULE_CHANGE_WORDS.summaryChip(ch.count);
    const box = $('#gm-r-changed');
    if (!box) return;
    const sig = JSON.stringify(ch.changes);
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    if (ch.count === 0) {
      box.innerHTML = `<p class="empty" data-gm-rules-count>${esc(RULE_CHANGE_WORDS.editorDefault)}</p>`;
      return;
    }
    const wasOpen = Boolean(box.querySelector('[data-gm-rules-fold]')?.hasAttribute('open'));
    const items = ch.changes
      .map(c => `<li><b>${esc(c.label)}</b>: ${esc(c.current)} <span class="gm-r-chg-def">(${esc(RULE_CHANGE_WORDS.defaultTag(c.shipped))})</span></li>`)
      .join('');
    box.innerHTML = `<span class="gm-r-chg-n" data-gm-rules-count>${esc(RULE_CHANGE_WORDS.editorCount(ch.count))}</span>
      <details class="gm-dt-fold" data-gm-rules-fold${wasOpen ? ' open' : ''}><summary>${esc(RULE_CHANGE_WORDS.viewChanges(ch.count))}</summary>
        <ul class="gm-r-chg-list">${items}</ul>
      </details>`;
  }
  function liveRules() {
    const r = checkRules(), m = $('#gm-r-msg');
    $('#gm-r-save').disabled = !!r.err;
    m.textContent = r.err || `Valid JSON. ${r.diff} ${r.diff === 1 ? 'setting' : 'settings'} in this box differ${r.diff === 1 ? 's' : ''} from default.`; m.classList.toggle('bad', !!r.err);
    $('#gm-r-text').setAttribute('aria-invalid', r.err ? 'true' : 'false');
  }
  const rulesJson = () => JSON.stringify(ovPublic(), null, 2);
  function saveRules() {
    const r = checkRules(); if (r.err) return liveRules();
    if (!gmWrite('gm-rules', d => rulesWritten(d, s => rulesSaved(s, r.parsed)), [], [line('system', 'Rules overrides saved', `${r.diff} setting${r.diff === 1 ? '' : 's'} differ${r.diff === 1 ? 's' : ''} from the defaults.`)], RULE_SAVE_WORDS)) return;
    const ta = $('#gm-r-text'); ta.dataset.dirty = ''; ta.value = rulesJson();
    say('#gm-r-msg', `Saved. ${r.diff} setting${r.diff === 1 ? '' : 's'} overridden.`);
  }
  /** The GM's switch for every feat: one write of the override and its line in the session log; the rules doc carries it to the players. */
  function switchFeats(on) {
    if (app.rules().feats.on === on) return;
    setOv(o => featsSwitched(o, on), [line('system', FEATS_SWITCH_WORDS.logTitle, FEATS_SWITCH_WORDS.logLine(on))]);
  }
  /** One damage-type control row: "<Label> deals" followed by Physical, Arcane, and True buttons. */
  function dtRowHtml({ kind, key, label, sub = '', current, shipped }) {
    const lid = `gm-dt-l-${kind}-${key}`.replace(/[^a-zA-Z0-9_-]/g, '_');
    return `<div class="gm-dt-row" data-dt-row="${esc(label.toLowerCase())}">
      <span class="gm-dt-lbl" id="${lid}">${esc(label)} deals${sub ? `<span class="gm-dt-sub">${esc(sub)}</span>` : ''}</span>
      <div class="seg gm-dt-seg" role="group" aria-labelledby="${lid}">${DAMAGE_TYPES.map(t => `<button type="button" data-dt-kind="${kind}" data-dt-key="${esc(key)}" data-dt-label="${esc(label)}" data-dt-shipped="${shipped}" data-dt-val="${t}" aria-pressed="${t === current}">${esc(DAMAGE_SHORT[t])}</button>`).join('')}</div>
    </div>`;
  }
  /** Draws the GM's Damage types rows in the Rules editor: statuses, default attacks, and built-in plus custom damaging abilities. */
  function renderDamageTypes() {
    const statusBox = $('#gm-dt-statuses'), atkBox = $('#gm-dt-attacks'), abBox = $('#gm-dt-abilities');
    if (!statusBox || !atkBox || !abBox) return;
    const R = app.rules();
    const statusHtml = [
      ...DAMAGING_STATUS_KEYS.map(key => {
        const curDef = R.conditions[key] || BUILT_IN_STATUSES[key];
        const shipped = statusDamageTypeOf(BUILT_IN_STATUSES[key]) || DAMAGE_TYPES[0];
        const current = statusDamageTypeOf(curDef) || shipped;
        return dtRowHtml({ kind: 'status', key, label: curDef.label || key, current, shipped });
      }),
      ...KEYSTONE_DAMAGE_ROWS.map(r => dtRowHtml({ kind: 'rule', key: r.key, label: r.label, sub: 'Keystone', current: damageTypeOf(r.key, r.shipped, R), shipped: r.shipped })),
    ].join('');
    if (statusBox.dataset.sig !== statusHtml) { statusBox.dataset.sig = statusHtml; statusBox.innerHTML = statusHtml; }

    const atkHtml = DEFAULT_ATTACK_ROWS.map(r => dtRowHtml({ kind: 'rule', key: r.key, label: r.label, current: damageTypeOf(r.key, r.shipped, R), shipped: r.shipped })).join('');
    if (atkBox.dataset.sig !== atkHtml) { atkBox.dataset.sig = atkHtml; atkBox.innerHTML = atkHtml; }

    const q = ($('#gm-dt-q')?.value || '').trim().toLowerCase();
    const customSkills = S().library.skills.flatMap(k =>
      k.type === 'active' && k.ability?.effect && isDamage(k.ability.effect.type)
        ? [{ id: k.ability.id, label: k.name, group: 'Custom', shipped: k.ability.effect.type }]
        : []);
    const allAbilities = [...BUILT_IN_ABILITY_DAMAGE_ROWS, ...customSkills]
      .filter(r => !q || r.label.toLowerCase().includes(q) || r.group.toLowerCase().includes(q));
    const abHtml = allAbilities.length
      ? allAbilities.map(r => dtRowHtml({ kind: 'rule', key: r.id, label: r.label, sub: r.group, current: damageTypeOf(r.id, r.shipped, R), shipped: r.shipped })).join('')
      : '<p class="empty">No matching abilities.</p>';
    if (abBox.dataset.sig !== abHtml) { abBox.dataset.sig = abHtml; abBox.innerHTML = abHtml; }
  }
  /** Applies a GM damage-type tap: built-in statuses write through `saveStatus` / `removeStatus`; abilities and reserved keys write `rulesOverrides.fight.damageTypes`. */
  function setDamageType(kind, key, val, label, shipped) {
    if (!isDamage(val)) return;
    if (kind === 'status') {
      const builtInKey = DAMAGING_STATUS_KEYS.find(k => k === key);
      if (!builtInKey) return;
      const cur = app.rules().conditions[builtInKey] || BUILT_IN_STATUSES[builtInKey];
      if (statusDamageTypeOf(cur) === val) return;
      const next = statusWithDamageType(cur, val);
      const step = isShippedStatusDef(builtInKey, next)
        ? atLibrary(l => (Object.hasOwn(l.statuses, builtInKey) ? removeStatus(l, builtInKey) : l))
        : atLibrary(l => saveStatus(l, builtInKey, next));
      if (gmWrite('gm-damage-type', step, [], [line('system', 'Damage type updated', `${label} deals ${DAMAGE_WORD[val].toLowerCase()}.`)])) {
        say('#gm-r-msg', `${label} now deals ${DAMAGE_WORD[val].toLowerCase()}.`);
      }
      return;
    }
    const cur = damageTypeOf(key, isDamage(shipped) ? shipped : DAMAGE_TYPES[0], app.rules());
    if (cur === val) return;
    if (setOv(o => damageTypeSet(o, key, val === shipped ? null : val), [line('system', 'Damage type updated', `${label} deals ${DAMAGE_WORD[val].toLowerCase()}.`)])) {
      say('#gm-r-msg', `${label} now deals ${DAMAGE_WORD[val].toLowerCase()}.`);
    }
  }
  /** Draws the GM's Grievous Wounds healing-cut control in the Rules editor. */
  function renderGrievousCuts(force = false) {
    const box = $('#gm-gw-list');
    if (!box) return;
    const R = app.rules(), cap = grievousCapPct();
    const gwDef = R.conditions.grievous || BUILT_IN_STATUSES.grievous;
    const tiered = hasTieredGrievousCut(gwDef);
    const flatCut = tiered ? null : grievousCutOf(gwDef);
    const editable = flatCut !== null;
    const shown = editable ? Math.min(flatCut, cap) : null;
    const resetTarget = DEFAULT_GRIEVOUS_PCT;
    const label = gwDef.label || 'Grievous Wounds';
    const note = editable ? `Healing received −${shown}%` : tiered ? 'Varies by rank (edit in Status Maker)' : 'No flat healing cut (edit in Status Maker)';
    const html = `<div class="gm-dt-row" data-gw-row="grievous">
      <span class="gm-dt-lbl" id="gm-gw-l-grievous">${esc(label)}<span class="gm-dt-sub">Default for new sources</span></span>
      <span class="gm-gw-note">${esc(note)}</span>
      <div class="gm-gw-ctrl">
        <input type="number" min="${GRIEVOUS_MIN}" max="${cap}" step="1" inputmode="numeric" data-gw-input="grievous" data-gw-label="${esc(label)}" aria-labelledby="gm-gw-l-grievous" aria-label="${esc(label)} healing cut (%)" value="${shown === null ? '' : shown}"${editable ? '' : ' disabled'}>
        <button type="button" data-gw-apply data-gw-key="grievous" data-gw-label="${esc(label)}"${editable ? '' : ' disabled'}>Apply</button>
        <button type="button" data-gw-reset data-gw-key="grievous" data-gw-label="${esc(label)}"${!editable || flatCut === resetTarget ? ' disabled' : ''}>Reset</button>
      </div>
    </div>`;
    const typing = document.activeElement instanceof HTMLInputElement && box.contains(document.activeElement);
    if (force || (box.dataset.sig !== html && !typing)) { box.dataset.sig = html; box.innerHTML = html; }
  }
  /** Applies a GM Grievous Wounds healing-cut edit to built-in `library.statuses.grievous` (1 to `GRIEVOUS_MAX`). */
  function setGrievousCut(rawVal, label) {
    const cap = grievousCapPct(), pct = parseGrievousCut(Number(String(rawVal).trim()));
    if (pct === null || pct > cap) { say('#gm-r-msg', `Healing cut must be a whole number from ${GRIEVOUS_MIN} to ${cap}.`, true); return; }
    const cur = app.rules().conditions.grievous || BUILT_IN_STATUSES.grievous;
    if (hasTieredGrievousCut(cur) || grievousCutOf(cur) === null) return;
    const next = withGrievousCut(cur, pct);
    if (grievousCutOf(next) === grievousCutOf(cur)) return;
    const step = isShippedStatusDef('grievous', next)
      ? atLibrary(l => (Object.hasOwn(l.statuses, 'grievous') ? removeStatus(l, 'grievous') : l))
      : atLibrary(l => saveStatus(l, 'grievous', next));
    if (gmWrite('gm-grievous-cut', step, [], [line('system', 'Grievous Wounds updated', `${label}: Healing received −${pct}%.`)])) {
      renderGrievousCuts(true);
      say('#gm-r-msg', `${label}: Healing received −${pct}%.`);
    }
  }
  async function resetRules() {
    if (!await ui.confirm({ title: 'Reset rules?', body: 'Every rule number goes back to its default. Your roll tables and everything in the Workshop stay.', danger: true, confirmLabel: 'Reset rules' })) return;
    // the GM's statuses live in the library, which a reset of the rule numbers keeps
    if (!gmWrite('gm-rules', d => rulesWritten(d, s => ({ ...s, rulesOverrides: resetRuleNumbers(isObj(s.rulesOverrides) ? s.rulesOverrides : {}) })), [], [line('system', 'Rules reset', 'Every rule number is back to its default.')])) return;
    const ta = $('#gm-r-text'); ta.dataset.dirty = ''; ta.value = rulesJson(); liveRules();
    say('#gm-r-msg', 'Every rule number is back to its default.');
  }

  // ── notifications (src/edge/notify.ts): a told use while this page is hidden ──
  const NOTIFY_WORDS = { granted: 'On. Notifications appear for player reward uses, messages, and coin calls while this page is hidden.', denied: 'Blocked in this browser\'s settings.',
    default: '', unsupported: 'Notifications are unavailable on this device.' };
  const NOTIFY_PILL = { granted: 'On', denied: 'Blocked', default: 'Off', unsupported: 'Unavailable' };
  const renderNotify = () => {
    const st = notifyState(), e = $('#gm-notify-state'), b = $('#gm-notify'), pill = $('#gm-notify-pill');
    if (e) {
      e.textContent = NOTIFY_WORDS[st];
      e.hidden = !NOTIFY_WORDS[st];
      e.classList.toggle('bad', st === 'denied' || st === 'unsupported');
    }
    if (b) b.hidden = st === 'unsupported';
    if (pill) { pill.textContent = NOTIFY_PILL[st]; pill.dataset.nst = st; }
  };
  async function askNotify() { await askToNotify(); renderNotify(); }

  // ── Waiting queue: reported uses (oldest first) and unanswered player words (open trades stay out) ──
  const unseenUseRows = () => {
    const seen = store.prefs().usesSeen;
    return S().log.filter(l => l.kind === 'use' && compareTimes(l.at, seen) > 0).reverse();
  };
  function markUseSeen(at) {
    if (!at) return;
    if (compareTimes(at, store.prefs().usesSeen) > 0) store.setPrefs({ usesSeen: at });
    renderWaitingQueue();
    app.redraw();
  }
  function renderWaitingQueue() {
    const uses = unseenUseRows();
    const code = room();
    const words = code ? gmWords(S(), code) : [];
    const openWords = words.filter(w => w.state.is !== 'answered');
    const total = uses.length + openWords.length;

    const wqN = $('#gm-wq-n');
    if (wqN) { wqN.textContent = String(total); wqN.hidden = !total; }

    const e = $('#gm-uses-n'), b = $('#gm-uses-go');
    if (e) { e.textContent = String(uses.length); e.hidden = !uses.length; }
    if (b) b.setAttribute('aria-label', uses.length ? `Reported uses, ${uses.length} new` : 'Reported uses');

    const usesBox = $('#gm-wq-uses');
    if (usesBox) usesBox.hidden = uses.length === 0;
    const ul = $('#gm-wq-use-list');
    if (ul) {
      const html = uses.map(l => `<li class="gm-wq-item" data-wq-use="${esc(l.at)}">
        <div class="gm-wq-meta"><span class="gm-wq-kind">Use</span><span>${esc(clock(l.at))}</span></div>
        <strong>${esc(l.title)}</strong>${l.text ? `<p class="gm-wq-txt">${esc(l.text)}</p>` : ''}
        <div class="gm-wq-acts"><button type="button" class="quiet" data-use-seen="${esc(l.at)}">Mark seen</button></div>
      </li>`).join('');
      if (ul.dataset.sig !== html) { ul.dataset.sig = html; ul.innerHTML = html; }
    }

    const wordsBox = $('#gm-wq-words');
    const wordsEl = $('#gm-words');
    const wordsSum = $('#gm-hsum-words');
    if (wordsEl && wordsSum) wordsSum.textContent = A().words.paint(wordsEl);
    if (wordsBox) {
      wordsBox.hidden = words.length === 0;
      wordsBox.dataset.wqNew = A().words.unseen() ? '1' : '0';
    }

    const empty = $('#gm-wq-empty');
    if (empty) empty.hidden = total > 0 || words.length > 0;
    const panel = $('#gm-waiting-queue');
    if (panel) panel.dataset.wqEmpty = total === 0 && words.length === 0 ? '1' : '0';
  }
  /** One tap from Waiting: the Session log, unfolded and filtered to reward uses; they count as seen. */
  function openUses() {
    app.setTab('gm', 'live');
    open.log = true; syncTabs(); applyOpen();
    $('#gm-l-kind').value = 'use'; renderLog();
    store.setPrefs({ usesSeen: new Date().toISOString() }); renderWaitingQueue(); app.redraw();
    const sec = root.querySelector('.gm-sec[data-sec="log"]'); if (sec) sec.scrollIntoView({ block: 'start' });
  }

  // ── session log ──
  function renderLog() {
    const kind = $('#gm-l-kind').value, q = $('#gm-l-q').value.trim().toLowerCase();
    const rows = S().log.filter(l => (!kind || l.kind === kind) && (!q || `${l.title} ${l.text}`.toLowerCase().includes(q)));
    $('#gm-l-count').textContent = `${rows.length} of ${S().log.length} entries`;
    const html = rows.slice(0, 120).map(l => {
      const t = new Date(l.at), hn = l.hunterId && store.hunter(l.hunterId);
      return `<li><span class="k">${esc(l.kind)}</span> <span class="t">${esc(Number.isNaN(t.getTime()) ? '' : t.toLocaleString())}</span>${hn ? ` · ${esc(hn.name)}` : ''}<strong class="lt">${esc(l.title)}</strong>${l.text ? `<span class="lx">${esc(l.text)}</span>` : ''}</li>`;
    }).join('') || '<li class="empty">No log entries match.</li>';
    const ul = $('#gm-l-list'); if (ul.dataset.sig !== html) { ul.dataset.sig = html; ul.innerHTML = html; }
  }

  function applyOpen() {
    root.querySelectorAll('[data-tog]').forEach(b => {
      const id = b.dataset.tog, o = open[id] ?? false;
      b.setAttribute('aria-expanded', o); b.querySelector('.ar').textContent = o ? '▾' : '▸';
      document.getElementById('gm-b-' + id).hidden = !o;
    });
  }

  // ── the Make row: each button opens the maker the Workshop opens ──
  function make(kind) {
    if (kind === 'workshop') return app.go('workshop');
    if (kind === 'status') return void A().forge.status({ mode: 'library' });
    if (kind === 'item') return void A().loot.item({});
    if (kind === 'skill') return void A().skills.make({ give: [] });
    if (kind === 'monster') return void A().bestiary.make(null);
    if (kind === 'bundle') return void bundleMaker(app, null);
  }

  function paintLedger() {
    if (!root || !root.isConnected) return;
    const box = $('#gm-ledger'), sum = $('#gm-hsum-ledger');
    if (box && sum) sum.textContent = A().ledger.paint(box);
  }
  function paintCards() {
    if (!root || !root.isConnected) return;
    const box = $('#gm-cards-list'), sum = $('#gm-hsum-cards');
    if (box && sum) sum.textContent = A().cards.paint(box);
  }

  function arrange(el) {
    // Live and Prep panes each arrange independently for phone (<1100) vs desktop (>=1100) and wide (>=1500).
    // During a Ledger run (or while Tidewall Cannery Gate is uncleared), Mission 1 leads Live above the fold.
    const LIVE_ORDER = ['party', 'ledger', 'waiting', 'cards', 'log', 'trade'];
    const PREP_ORDER = ['cheat', 'stories', 'classes', 'tables', 'rules'];
    const PREP_PLAN2 = [
      ['stories', 'classes', 'cheat'],
      ['tables', 'rules'],
    ];
    const PREP_PLAN3 = [
      ['stories', 'classes'],
      ['tables', 'cheat'],
      ['rules'],
    ];
    const L = app.layout || { desktop: () => false, wide: () => false };
    const desk = L.desktop(), wide = L.wide();
    const ledgerLeads = ledgerOpenAtMount(S().ledger, starterGate(S()));
    const sig = `${desk ? (wide ? '3' : '2') : '0'}:${ledgerLeads ? 'L' : 'P'}`;
    if (sig === el.dataset.planSig) return;
    el.dataset.planSig = sig;
    const ae = document.activeElement;
    const livePane = el.querySelector('[data-gm-pane="live"]');
    const prepPane = el.querySelector('[data-gm-pane="prep"]');
    if (livePane) {
      const pill = livePane.querySelector('#gm-story-pill');
      const roomStrip = livePane.querySelector('#gm-room-strip');
      const actions = livePane.querySelector('#gm-actions');
      const bar = livePane.querySelector('#gm-bar');
      const notifyFold = livePane.querySelector('#gm-notify-fold');
      const secs = Object.fromEntries(LIVE_ORDER.map(id => [id, livePane.querySelector(`.gm-sec[data-sec="${id}"]`)]).filter(([, v]) => v));
      livePane.querySelector('.gm-cols')?.remove();
      if (notifyFold) notifyFold.open = desk;
      if (!desk) {
        if (pill) livePane.appendChild(pill);
        if (ledgerLeads && secs.ledger) livePane.appendChild(secs.ledger);
        if (roomStrip) livePane.appendChild(roomStrip);
        if (bar) livePane.appendChild(bar);
        if (actions) livePane.appendChild(actions);
        for (const id of LIVE_ORDER) {
          if (ledgerLeads && id === 'ledger') continue;
          if (secs[id]) livePane.appendChild(secs[id]);
          if (id === 'party' && notifyFold) livePane.appendChild(notifyFold);
        }
      } else {
        if (pill) livePane.appendChild(pill);
        if (bar && notifyFold) bar.appendChild(notifyFold);
        const wrap = document.createElement('div'); wrap.className = 'gm-cols gm-live-cols';
        const left = document.createElement('div'); left.className = 'gm-col';
        if (ledgerLeads && secs.ledger) left.appendChild(secs.ledger);
        if (roomStrip) left.appendChild(roomStrip);
        if (actions) left.appendChild(actions);
        for (const id of ['party', 'ledger']) if (!(ledgerLeads && id === 'ledger') && secs[id]) left.appendChild(secs[id]);
        const right = document.createElement('div'); right.className = 'gm-col';
        if (bar) right.appendChild(bar);
        for (const id of ['waiting', 'cards', 'log', 'trade']) if (secs[id]) right.appendChild(secs[id]);
        wrap.append(left, right);
        livePane.appendChild(wrap);
      }
    }
    if (prepPane) {
      const top = prepPane.querySelector('#gm-prep-top');
      const secs = Object.fromEntries(PREP_ORDER.map(id => [id, prepPane.querySelector(`.gm-sec[data-sec="${id}"]`)]).filter(([, v]) => v));
      prepPane.querySelector('.gm-cols')?.remove();
      if (top) prepPane.appendChild(top);
      if (!desk) {
        for (const id of PREP_ORDER) if (secs[id]) prepPane.appendChild(secs[id]);
      } else {
        const plan = wide ? PREP_PLAN3 : PREP_PLAN2;
        const wrap = document.createElement('div'); wrap.className = 'gm-cols gm-c' + plan.length;
        for (const col of plan) { const c = document.createElement('div'); c.className = 'gm-col'; for (const id of col) if (secs[id]) c.appendChild(secs[id]); wrap.appendChild(c); }
        prepPane.appendChild(wrap);
      }
    }
    if (ae && el.contains(ae) && document.activeElement !== ae) ae.focus({ preventScroll: true });
  }

  // ── view ──
  app.registerView({
    id: 'gm', label: 'GM', icon: '♛', order: 90, gmOnly: true, tabs: GM_TABS,
    mount(el) {
      root = el;
      // the Stories section opens with the page while a story runs; after that it keeps the GM's choice, as each section does
      if (!('stories' in open) && running(S().storyRuns).length) open.stories = true;
      // Waiting for you opens with the page while a reward waits
      if (!('waiting' in open) && waitingHere().length) open.waiting = true;
      // The Ledger Session 1 strip opens with the page while a run is active or Tidewall Cannery Gate is still to be cleared
      if (!('ledger' in open) && ledgerOpenAtMount(S().ledger, starterGate(S()))) open.ledger = true;
      const rankOpts = RANKS.map(r => opt(r, `${r}-rank`)).join('');
      const tabsHtml = `<nav class="gm-tabs seg" role="tablist" aria-label="GM sections">${GM_TABS.map(t =>
        `<button type="button" role="tab" data-gm-tab="${t.id}" aria-selected="${t.id === 'live'}" tabindex="${t.id === 'live' ? 0 : -1}">${esc(t.label)}</button>`).join('')}</nav>`;
      const liveHtml = `<div class="gm-pane" data-gm-pane="live">`
        + `<div class="gm-story-pill" id="gm-story-pill" hidden><span>Story running</span><button type="button" class="quiet" data-gm-open-stories>Open</button></div>`
        + `<div class="gm-room-strip" id="gm-room-strip"><div class="gm-room" id="gm-room"></div><span class="gm-live-day" id="gm-live-day">Day 1</span><button type="button" class="quiet" id="gm-end-night" hidden>End the night</button></div>`
        + `<div class="gm-actions" id="gm-actions" role="toolbar" aria-label="GM quick actions">`
        + `<button type="button" class="primary" data-gm-act="award">Award</button>`
        + `<button type="button" data-gm-act="bcast">Broadcast</button>`
        + `<button type="button" data-gm-act="quest">Quest</button>`
        + `<button type="button" data-gm-act="gate">Gate</button>`
        + `<button type="button" id="gm-send-card">Send a card</button>`
        + `</div>`
        + `<div class="gm-bar" id="gm-bar">`
        + `<section class="gm-wq" id="gm-waiting-queue" aria-label="Waiting" data-wq-empty="1">`
        + `<div class="gm-wq-head"><span class="gm-wq-title">Waiting <span class="gm-wq-n" id="gm-wq-n" hidden></span></span></div>`
        + `<p class="empty gm-wq-empty" id="gm-wq-empty">Nothing waiting.</p>`
        + `<div class="gm-wq-block" id="gm-wq-uses" hidden><div class="gm-wq-sub"><span class="lbl">Reported uses</span><button type="button" class="gm-uses-go" id="gm-uses-go">View in log <span class="gm-uses-n" id="gm-uses-n" hidden></span></button></div><ol class="gm-wq-list" id="gm-wq-use-list"></ol></div>`
        + `<div class="gm-wq-block" id="gm-wq-words" hidden><div class="gm-wq-sub"><span class="lbl">${esc(WORD_WORDS.gm.title)}</span><span class="gm-hsum" id="gm-hsum-words"></span></div><div id="gm-words"></div></div>`
        + `</section>`
        + `<details class="gm-notify-fold" id="gm-notify-fold"><summary><span>Player notifications</span><span class="gm-notify-pill" id="gm-notify-pill">Off</span></summary><div class="gm-notify-bar"><button type="button" id="gm-notify">Turn on player notifications</button><span class="gm-msg" id="gm-notify-state" role="status"></span></div></details>`
        + `</div>`
        + [
          section('party', 'Party board', `<details class="gm-wfold" id="gm-wfold"><summary><span>Fudge on all hunters' rolls</span><span class="gm-wfold-sum" id="gm-wfold-sum"></span></summary><div class="gm-wtable" id="gm-weight" role="group" aria-label="Fudge on all hunters' rolls"></div></details><div class="gm-cards" id="gm-board" aria-live="polite"></div><div class="gm-msg" id="gm-board-msg" role="status"></div>`),
          section('ledger', LEDGER_WORDS.gmSectionTitle, '<div id="gm-ledger"></div>', false, true),
          section('waiting', PENDING_WORDS.title, `<div class="gm-row gm-pw-bar" id="gm-pw-bar" hidden><button type="button" class="primary" id="gm-pw-all">${esc(PENDING_WORDS.approveAll)}</button></div><div class="gm-msg" id="gm-pw-msg" role="status"></div><ol class="gm-pw" id="gm-pw"></ol>`, false, true),
          section('cards', 'Cards', '<div id="gm-cards-list"></div>', false, true),
          section('log', 'Session log', `
          <div class="gm-grid">${sel_('gm-l-kind', 'Event type', '<option value="">All types</option>' + LOG_KINDS.map(k => opt(k, LOG_KIND_LABEL[k] || k[0].toUpperCase() + k.slice(1))).join(''))}${txt_('gm-l-q', 'Search', 'maxlength="60"')}</div>
          <div class="lbl" id="gm-l-count"></div><ul class="gm-log" id="gm-l-list" tabindex="0" aria-label="Session log entries"></ul>`),
          section('trade', 'Trades and stash', '<div id="gm-trade"></div>', false, true),
        ].join('') + `</div>`;
      const prepHtml = `<div class="gm-pane" data-gm-pane="prep" hidden>`
        + `<div class="gm-prep-top" id="gm-prep-top"><nav class="gm-make" id="gm-make" aria-label="Make"><div class="gm-make-h"><span class="lbl">Make</span><button type="button" class="quiet" data-make="workshop">Open Workshop</button></div>
          <div class="gm-make-row">${MAKE.map(([k, l]) => `<button type="button" data-make="${k}" aria-label="Make ${l.toLowerCase()}">${l}</button>`).join('')}</div></nav>
          <div class="gm-prep-jumps" id="gm-prep-jumps" role="navigation" aria-label="Prep screens">${PREP_JUMPS.map(([id, label]) => `<button type="button" class="quiet" data-prep-go="${id}">${esc(label)}</button>`).join('')}</div></div>`
        + [
          section('cheat', 'GM cheat sheet', `
          <div class="gm-row"><button type="button" class="primary" id="gm-s-go">Start session</button><button type="button" id="gm-s-end" hidden>End the night</button></div>
          <div class="gm-msg" id="gm-s-msg" role="status"></div><div id="gm-cheat"></div>`),
          section('stories', 'Stories', '<div id="gm-stories"></div>', false, true),
          section('classes', 'Unique classes', '<div id="gm-classes"></div>', false, true),
          section('tables', 'Roll tables', `
          <div class="gm-grid">${sel_('gm-t-sel', 'Table', TABLES.map(t => opt(t.id, t.label)).join(''))}<div id="gm-t-rank-f">${sel_('gm-t-rank', 'Rank', rankOpts)}</div></div>
          <div class="gm-row"><button type="button" class="primary" id="gm-t-go">Roll</button><button type="button" id="gm-t-use" hidden>Use in Issue quest</button></div>
          <div class="gm-result" id="gm-t-out" role="status">Choose a table, then tap Roll.</div>
          <div id="gm-t-edit">${ui.field('Table entries (one per line)', '<textarea id="gm-t-list" rows="6" spellcheck="false"></textarea>')}
            <div class="gm-row"><button type="button" id="gm-t-save">Save list</button><button type="button" id="gm-t-reset">Reset to defaults</button></div>
            <div class="gm-msg" id="gm-t-msg" role="status"></div></div>`),
          section('rules', 'Rules editor', `
          <div class="gm-r-chg" id="gm-r-changed" data-gm-rules-changed></div>
          <div class="gm-switch"><span class="lbl" id="gm-feats-l">${esc(FEATS_SWITCH_WORDS.label)}</span>
            <div class="seg" role="group" aria-labelledby="gm-feats-l"><button type="button" data-feats="on">${esc(FEATS_SWITCH_WORDS.on)}</button><button type="button" data-feats="off">${esc(FEATS_SWITCH_WORDS.off)}</button></div>
            <p class="empty">${esc(FEATS_SWITCH_WORDS.hint)}</p></div>
          <div class="gm-dt" id="gm-dt">
            <span class="lbl">Damage types</span>
            <p class="empty">${esc(DAMAGE_HELP_LINE)}</p>
            <p class="empty">Fights already running and saved copies of skills or monsters keep their current damage type.</p>
            <div class="gm-dt-list" id="gm-dt-statuses"></div>
            <details class="gm-dt-fold" id="gm-dt-attacks-fold"><summary>Default attacks</summary><div class="gm-dt-list" id="gm-dt-attacks"></div></details>
            <details class="gm-dt-fold" id="gm-dt-abilities-fold"><summary>Abilities</summary>
              <div class="gm-dt-q">${txt_('gm-dt-q', 'Filter abilities', 'maxlength="60" placeholder="Search skills, monsters, or mythic moves"')}</div>
              <div class="gm-dt-list" id="gm-dt-abilities"></div></details>
            <p class="empty">To change a weapon's damage type, edit the weapon in the Workshop or in a hunter's bag.</p>
          </div>
          <div class="gm-dt" id="gm-gw">
            <span class="lbl">Grievous Wounds</span>
            <p class="empty">Default healing cut (%) for built-in Grievous Wounds. Items, skills, and monster statuses set to the default use this cut. Sources with a custom cut stay at their set value. When several sources hit one target, the strongest cut applies.</p>
            <div class="gm-dt-list" id="gm-gw-list"></div>
          </div>
          <p class="empty">Enter JSON overrides for the default rules, such as {"pointsPerLevel":5}. Unknown rules and invalid values are rejected.</p>
          ${ui.field('Rules overrides (JSON)', '<textarea id="gm-r-text" rows="9" spellcheck="false" autocomplete="off"></textarea>')}
          <div class="gm-msg" id="gm-r-msg" role="status"></div>
          <div class="gm-row"><button type="button" id="gm-r-val">Validate</button><button type="button" class="primary" id="gm-r-save">Save</button><button type="button" class="danger" id="gm-r-reset">Reset</button></div>`, false, true),
        ].join('') + `</div>`;
      el.innerHTML = tabsHtml + liveHtml + prepHtml;
      ensureSheet();
      arrange(el);
      app.on('layout', () => {
        arrange(el);
        if (root && root.isConnected && !root.closest('[hidden]')) paintLedger();
      });

      // static fills
      editor = A().maker.rewards($('#gm-rw'), { id: 'gm' });
      questForm = A().quests.fields($('#gm-qf'), { id: 'gmq', use: 'new', role: 'gm' });
      $('#gm-r-text').value = rulesJson();
      renderPreview();

      el.addEventListener('keydown', e => {
        const tabBtn = e.target.closest && e.target.closest('[data-gm-tab]');
        if (tabBtn) {
          const i = GM_TAB_IDS.indexOf(tabBtn.dataset.gmTab);
          if (i >= 0) {
            const next = e.key === 'ArrowRight' ? GM_TAB_IDS[(i + 1) % GM_TAB_IDS.length]
              : e.key === 'ArrowLeft' ? GM_TAB_IDS[(i + GM_TAB_IDS.length - 1) % GM_TAB_IDS.length]
                : e.key === 'Home' ? GM_TAB_IDS[0]
                  : e.key === 'End' ? GM_TAB_IDS[GM_TAB_IDS.length - 1]
                    : null;
            if (next) { e.preventDefault(); activateTab(next, true); return; }
          }
        }
        if (e.key === 'Enter' && e.target.matches && e.target.matches('[data-gmamt]')) { e.preventDefault(); if (A().hunter.amountFromKey(e, e.target.value)) void typedHp(e.target.closest('[data-hid]'), e.shiftKey, true); }
        if (e.key === 'Enter' && e.target.matches && e.target.matches('[data-gw-input]')) { e.preventDefault(); const inp = e.target; setGrievousCut(inp.value, inp.dataset.gwLabel || 'Grievous Wounds'); }
      });
      el.addEventListener('click', e => {
        const t = e.target.closest('button'); if (!t) return;
        if (t.dataset.gmTab) { activateTab(oneOf(t.dataset.gmTab, GM_TAB_IDS, 'live'), false); return; }
        if (t.dataset.gmAct) { openAction(oneOf(t.dataset.gmAct, ['award', 'bcast', 'quest', 'gate'], 'award'), t); return; }
        if (t.dataset.inspect) { openInspect(t.dataset.inspect, t.dataset.inspectRemote === '1', t); return; }
        if (t.hasAttribute('data-gm-open-stories')) { app.api.gm.openSection('stories'); return; }
        if (t.dataset.prepGo === 'bestiary') { app.go('bestiary'); return; }
        if (t.dataset.prepGo === 'shadows') { app.go('shadows'); return; }
        if (t.dataset.prepGo === 'keystones') { app.go('keystones'); return; }
        if (t.id === 'gm-send-card') { void A().cards.compose(); return; }
        if (t.id === 'gm-end-night' || t.id === 'gm-s-end') { void A().cards.endNight(); return; }
        if (t.hasAttribute('data-gminvite')) { app.go('room'); return; }
        if (t.hasAttribute('data-gmstarter')) { void loadStarterCampaign(app); return; }
        if (t.hasAttribute('data-gmprimer')) {
          const next = !app.rules().primer.on;
          if (ui.wrote('GM', store.apply('gm-rules', s => primerRuleSet(s, next)))) say('#gm-board-msg', next ? PRIMER_WORDS.shown : PRIMER_WORDS.hidden);
          return;
        }
        if (t.dataset.gmrejoin || t.hasAttribute('data-gmcreate')) { // busy until settled: a second tap must not start a second request
          if (t.disabled) return; t.disabled = true; t.setAttribute('aria-busy', 'true');
          (async () => {
            const c = t.dataset.gmrejoin;
            try { if (c) await A().sync.rejoinGM(c); else await A().sync.create(); }
            catch (e) {
              const words = tapWords(e && e.kind ? e.kind : 'net', c || '');
              if (words) say('#gm-board-msg', words, true);
            } finally { t.disabled = false; t.removeAttribute('aria-busy'); renderRoom(); paintLedger(); }
          })(); return;
        }
        if (t.dataset.useSeen) { markUseSeen(t.dataset.useSeen); return; }
        if (t.dataset.make) { make(t.dataset.make); return; }
        if (t.dataset.tog) {
          open[t.dataset.tog] = !(open[t.dataset.tog] ?? false); applyOpen();
          return;
        }
        const pw = t.closest('[data-pw]');
        if (pw) { answerWaiting(pw.dataset.pw, t.hasAttribute('data-pw-approve') ? 'approve' : t.hasAttribute('data-pw-edit') ? 'edit' : 'refuse'); return; }
        if (t.dataset.feats) { switchFeats(t.dataset.feats === 'on'); return; }
        if (t.dataset.dtKind) { setDamageType(t.dataset.dtKind, t.dataset.dtKey, t.dataset.dtVal, t.dataset.dtLabel || t.dataset.dtKey, t.dataset.dtShipped); return; }
        if (t.hasAttribute('data-gw-apply')) { const inp = t.closest('[data-gw-row]')?.querySelector('[data-gw-input]'); setGrievousCut(inp ? inp.value : '', t.dataset.gwLabel || 'Grievous Wounds'); return; }
        if (t.hasAttribute('data-gw-reset')) { setGrievousCut(DEFAULT_GRIEVOUS_PCT, t.dataset.gwLabel || 'Grievous Wounds'); return; }
        if (handleCardClick(t)) return;
        const act = { 'gm-notify': askNotify, 'gm-uses-go': openUses, 'gm-pw-all': approveAllWaiting, 'gm-s-go': startSession, 'gm-t-go': doRoll,
          'gm-r-val': liveRules, 'gm-r-save': saveRules, 'gm-r-reset': resetRules,
          'gm-t-save': () => { const l = lines($('#gm-t-list').value); if (!l.length) return say('#gm-t-msg', 'A table needs at least one line. Tap Reset to defaults to restore the original list.', true); if (!saveList(tbl(), l)) return; $('#gm-t-list').dataset.dirty = ''; say('#gm-t-msg', `Saved ${l.length} entries.`); },
          'gm-t-reset': () => { if (!resetList(tbl())) return; syncTableUi(true); say('#gm-t-msg', 'Reset to the default list.'); } }[t.id];
        if (act) act();
      });
      el.addEventListener('change', e => {
        const t = e.target;
        if (handleCardChange(t)) return;
        if (t.id === 'gm-t-sel' || t.id === 'gm-t-rank') { syncTableUi(true); $('#gm-t-use').hidden = true; }
        if (t.id === 'gm-l-kind') renderLog();
      });
      el.addEventListener('input', e => {
        const id = e.target.id;
        if (id === 'gm-l-q') renderLog();
        if (id === 'gm-r-text') { e.target.dataset.dirty = '1'; liveRules(); }
        if (id === 'gm-dt-q') renderDamageTypes();
        if (id === 'gm-t-list') e.target.dataset.dirty = '1';
      });
      this.update(el);
    },
    update(el) {
      root = el;
      arrange(el);
      syncTabs();
      const storyPill = $('#gm-story-pill'); if (storyPill) storyPill.hidden = running(S().storyRuns).length === 0;
      const ksJump = root.querySelector('[data-prep-go="keystones"]'); if (ksJump) ksJump.hidden = !app.rules().fight.keystone.on;
      if (awardDraft.at === 'opening') openDraft();
      // the drop, pending reward, or shelf recipient the form holds is gone: the form lets it go
      if (awardDraft.at === 'tied' && !tieStands(awardDraft, {
        drop: () => !!tiedDrop(),
        pending: () => !!waitingOf(),
        shelf: to => (parseSheetKey(to) ? remotes().some(r => r.key === to) : !!store.hunter(to)),
      })) draft({ type: 'gone' });
      showTie();
      const csig = JSON.stringify([ov(), S().library.statuses]), cs = $('#gm-cheat'); if (cs.dataset.sig !== csig) { cs.dataset.sig = csig; cs.innerHTML = cheatSheet(); }
      renderBoard(); renderTargets(); renderWaiting();
      if (!('waiting' in open) && waitingHere().length) { open.waiting = true; applyOpen(); }
      $('#gm-hsum-trade').textContent = A().trade.paint($('#gm-trade'));
      $('#gm-hsum-stories').textContent = A().stories.paint($('#gm-stories'));
      $('#gm-hsum-classes').textContent = A().classUi.paint($('#gm-classes'));
      paintCards();
      paintLedger();
      editor.refresh();
      const dayText = `Day ${S().world.day}`;
      const dayEl = $('#gm-day'); if (dayEl) dayEl.textContent = dayText;
      const liveDayEl = $('#gm-live-day'); if (liveDayEl) liveDayEl.textContent = dayText;
      const noSession = S().world.session < 1;
      const endLiveEl = $('#gm-end-night'); if (endLiveEl) endLiveEl.hidden = noSession;
      const endPrepEl = $('#gm-s-end'); if (endPrepEl) endPrepEl.hidden = noSession;
      if (activeSheet && activeSheet.kind === 'gate') renderGateSheet();
      syncTableUi(); renderLog(); renderNotify(); renderWaitingQueue(); renderDamageTypes(); renderGrievousCuts(); renderRuleChanges();
      root.querySelectorAll('[data-feats]').forEach(b => b.setAttribute('aria-pressed', String((b.dataset.feats === 'on') === app.rules().feats.on)));
      const ta = $('#gm-r-text');
      if (document.activeElement !== ta && !ta.dataset.dirty && ta.value !== rulesJson()) { ta.value = rulesJson(); liveRules(); }
      else if (!ta.dataset.init) { ta.dataset.init = '1'; liveRules(); }
    },
  });

  setInterval(() => { if (root && root.isConnected && !root.closest('[hidden]') && document.visibilityState === 'visible') { renderRoom(); renderSheet(); } }, 5000); // presence ages
  app.on('sync:status', () => { if (root && root.isConnected && !root.closest('[hidden]')) { renderRoom(); paintCards(); paintLedger(); renderSheet(); } });
  app.on('sync:presence', () => { if (root && root.isConnected && !root.closest('[hidden]')) { renderRoom(); renderBoard(); } });
  app.on('sync:sheets', () => { if (root && root.isConnected && !root.closest('[hidden]')) { renderBoard(); renderTargets(); $('#gm-hsum-stories').textContent = A().stories.paint($('#gm-stories')); $('#gm-hsum-classes').textContent = A().classUi.paint($('#gm-classes')); paintCards(); paintLedger(); } });
  app.on('sync:sheets', weighJoined);
  // defer past the outer gmWrite + flush so toldMemory updates before any retry runs (feats.js, quests.js)
  app.on('change', c => { if (c.reason !== 'gm-weight-join') queueMicrotask(weighJoined); });
  // a player's reward asked of the GM (hunter/pending.ts): kept waiting once by its id, with its log line
  app.on('sync:event', ({ event: ev }) => {
    const code = room();
    if (ev.type !== 'rewardAsk' || app.seat() !== 'gm' || !code) return;
    const p = ev.payload, log = { at: new Date().toISOString(), cap: app.rules().logCap };
    if (!A().sync.once(p.eid, s => pendingHeard(s, p, code, log))) return;
    const who = p.name || 'A hunter';
    ui.toast('GM', PENDING_WORDS.notify(who), {
      kind: 'info',
      key: `rewardAsk:${p.by || who}`,
      amount: 1,
      fmt: n => (n > 1 ? `${who} earned ${n} rewards that need your approval.` : PENDING_WORDS.notify(who)),
    });
  });
  // a player's roll reached the Table feed: one that shows the forced face spends the force the GM set on that hunter's
  // next roll, and the spend goes to the player's phone like any change (table-weight.ts `showsForced`)
  app.on('sync:event', ({ event }) => {
    if (event.type !== 'roll' || app.seat() !== 'gm') return;
    weigh({ kind: 'rolled', key: event.payload.by, expr: event.payload.expr, rolls: event.payload.rolls }, false);
  });
}
