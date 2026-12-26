// Lint-style checks. Each test is one rule that a past bug or a design decision produced. AGENTS.md names them.
// To add a rule: add a test here that reads the source and fails with the file, the line and what to do instead.

import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'bun:test';
import { PRIMER_WORDS, WORLD_PRIMER } from '../src/core/first-run.ts';
import { GATE_STATUSES } from '../src/core/gates/gate.ts';
import { buildMap, lex } from '../scripts/deps.ts';
import { PLACES, VIEW_IDS, tabsOfView } from '../src/core/places.ts';
import { checkFileContent, refusedSourceError } from '../scripts/voice-check.ts';
import {
  AI_FILLER,
  BRITISH,
  EM_DASH,
  JUST_FILLER,
  NEW_VOICE_RULES,
  NEW_VOICE_RULE_IDS,
  SEMICOLON_CLAUSE,
  VOICE_RULES,
  applyVoiceExceptions,
  checkText,
  parseVoiceExceptions,
  scanMarkdown,
  scanVoiceTargets,
  type VoiceRepoTarget,
  type VoiceRule,
} from '../scripts/voice-rules.ts';
import { PACK_KINDS } from '../src/core/pack.ts';
import { domainOf, inDomain, RULE_OWNER, RULES } from '../src/core/rules.ts';
import type { Rules } from '../src/core/rules.ts';
import { roomRulesOf, withRoomRules } from '../src/core/hunter/build.ts';
import { DOCS, WIRES } from '../src/core/protocol.ts';
import { BUILT_IN_CLASSES } from '../src/core/registry/jobs.ts';
import { SEEDS, seedMonsters } from '../src/core/registry/monsters.ts';
import { PNG_SEED_TABLE, PNG_SPRITE_BY_ID, PNG_TYPE_TABLE } from '../src/core/registry/sprites/figures.ts';
import { ONE } from '../src/core/combat/space.ts';
import { monsterFigure } from '../src/core/combat/row-figure.ts';
import { E2E_MAKER_IDS, MAKER_OPEN_EXEMPTIONS, ROUNDTRIP_REGISTRY, UNIT_MAKER_IDS } from './fixtures/maker-registry.ts';
import type { MakerRegistryEntry } from './fixtures/maker-registry.ts';
import { mythicClassesOf, mythicSimFileOf } from './fixtures/mythic-roster.ts';
import { ruleNumbers } from './fixtures/rule-numbers.ts';

const ROOT = import.meta.dir + '/..';

type Line = { file: string; line: number; text: string };

async function sourceLines(dir: string): Promise<Line[]> {
  const names = (await readdir(`${ROOT}/${dir}`, { recursive: true })).filter(name => /\.(ts|js)$/.test(name)).sort();
  const lines: Line[] = [];
  for (const name of names) {
    const text = await Bun.file(`${ROOT}/${dir}/${name}`).text();
    text.split('\n').forEach((text, i) => lines.push({ file: `${dir}/${name}`, line: i + 1, text }));
  }
  return lines;
}

const isComment = (text: string) => /^\s*(\/\/|\*|\/\*)/.test(text);
const report = (hits: Line[]) => hits.map(hit => `${hit.file}:${hit.line}: ${hit.text.trim().slice(0, 120)}`);

test('src/core has source files to check', async () => {
  expect((await sourceLines('src/core')).length).toBeGreaterThan(0);
});

test('src/core imports nothing from src/edge or src/views', async () => {
  const hits = (await sourceLines('src/core')).filter(({ text }) => /\b(from|import)\b.*['"][^'"]*\/(edge|views)\//.test(text));
  expect(report(hits), 'core is the pure part. Move the shared code into src/core, or pass the value in as an argument.').toEqual([]);
});

test('src/core does not touch the browser, storage or the network', async () => {
  const banned = /\b(document|window|localStorage|sessionStorage|navigator|location)\s*\.|\bfetch\s*\(|\baddEventListener\s*\(/;
  const hits = (await sourceLines('src/core')).filter(({ text }) => !isComment(text) && banned.test(text));
  expect(report(hits), 'core is pure. Do this in src/edge and pass the result into core.').toEqual([]);
});

test('only src/core/role.ts decides the role', async () => {
  // save.ts and store.ts were permitted long after neither read the mode (implicit audit 2, step 3): a permit that
  // permits nothing is room for a new reader, so each one must still match a line
  const mayRead = ['src/core/role.ts'];
  const reads = /\bsettings\.mode\b(?!\s*=(?!=))|\.mode\s*[!=]==?\s*['"](gm|player)['"]/;
  const all = (await sourceLines('src')).filter(line => !isComment(line.text) && reads.test(line.text));
  expect(mayRead.filter(f => !all.some(l => l.file === f)), 'a permit that permits nothing leaves the list').toEqual([]);
  const hits = all.filter(line => !mayRead.includes(line.file));
  expect(report(hits), 'settings.mode is only what the phone chose while alone. Ask roleOf or seatOf from src/core/role.ts, or app.isGM() or app.seat() in a view.').toEqual([]);
});

test('a view asks app.seat() whether this phone is in a room, and as what', async () => {
  // The seat (alone, the room's GM, a player in it) was worked out in a dozen views by their own test: `app.isGM()` beside
  // `sync.room()`, `sync.isGM()`, a try that answered false. One that differed showed a control to the wrong phone.
  // `seatOf` (src/core/role.ts) is the one answer, `app.seat()` asks it, and a rule that differs by seat takes it as an
  // argument in core (`runsFight`, `mayChangeQuest`, `decider`). `sync.room()` is the room's code, never a yes or no.
  const room = String.raw`\w*[rR]oom\(\)`; // sync.room() and a view's own inRoom()
  const roomAsTruth = new RegExp(String.raw`(?:!|&&|\|\||\bif\s*\()\s*\(?\s*(?:[\w$]+(?:\(\))?\??\.)*${room}(?!\s*[!=]=)|\b${room}\s*(?:\?(?![.?])|&&|\|\|(?!\s*(?:null|'')))`);
  const roleWithRoom = /\bisGM\(.*[rR]oom\(|[rR]oom\(.*\bisGM\(/;
  const asks = (text: string) => roomAsTruth.test(text) || roleWithRoom.test(text);
  const old = [
    "  const canRun = () => { try { return !inRoom() || !!app.isGM(); } catch { return false; } };",
    "  const inRoom = () => { try { const S = A().sync; return !!(S && S.room && S.room()); } catch { return false; } };",
    "  const deciderNow = () => decider({ inRoom: !!(sync() && sync().room()), gm: app.isGM() });",
    "    const S = app.api.sync; if (!S || !S.room() || app.isGM()) return null;",
    "    const S = A().sync, d = S.room() ? S.doc('fight') : null;",
    "    if (Y().room()) return { hunterId: bound() };",
  ];
  for (const text of old) expect(asks(text), `the rule sees ${text.trim()}`).toBe(true);
  for (const text of ["title: `ROOM ${Y().room() || ''}`", "if (c && sy.conn() !== 'off' && sy.room() !== c) app.go('room');", "const posts = { room: S.room(), events };"])
    expect(asks(text), `the room's code passes: ${text}`).toBe(false);
  const owner = 'src/edge/sync.ts'; // the link's owner: it answers room() from the link itself
  const lines = [...await sourceLines('src/views'), ...await sourceLines('src/edge')];
  const hits = lines.filter(line => line.file !== owner && !isComment(line.text) && asks(line.text));
  expect(report(hits), 'ask app.seat() (alone, gm or player), or pass it to the core rule that differs by seat').toEqual([]);
});

test('a view redraws with the app\'s redraw, never by going to the view shown', async () => {
  // app.go sets the address: a redraw through it, landing between a tab's tap and its hashchange, undoes the tap
  const lines = [...await sourceLines('src/views'), ...await sourceLines('src/edge')];
  const hits = lines.filter(({ text }) => !isComment(text) && /\bapp\.go\((?!'[\w-]+'\))/.test(text));
  expect(report(hits), 'app.go takes the literal id of the view a tap or a flow goes to. To draw the shown view again, call app.redraw().').toEqual([]);
});

test('src/core has no module-level let', async () => {
  const hits = (await sourceLines('src/core')).filter(line => /^(export\s+)?(let|var)\s/.test(line.text));
  expect(report(hits), 'a module-level let in core is hidden state. Take the value as an argument or return it.').toEqual([]);
});

test('only the combat dispatcher writes the fight, in one step with what the command writes beside it', async () => {
  // The patterns the old tracker used: assigning the save's fight or a field of it, changing its lists in place, the
  // `en` of its mut() callbacks, and a store.update that reaches into the fight on one line. Audit row 13: the dispatcher
  // itself was `d.fight = r.fight;` in a store.update, with the hunters' totals written by a nested apply; now the fight
  // and its write-backs are one core step (src/core/combat/fight-save.ts `fought`), which send() hands to store.apply.
  const save = String.raw`(\b(d|s|save|state)|store\.get\(\))\.(encounter|fight)\b`, assign = String.raw`\s*([-+*/]?=(?![=>])|\+\+|--)`;
  const writes = [
    new RegExp(`${save}(\\.\\w+|\\[[^\\]]*\\])*${assign}`),
    new RegExp(`\\ben(\\.\\w+|\\[[^\\]]*\\])+${assign}`),
    new RegExp(`(${save}|\\ben)(\\.\\w+)*\\.(push|splice|sort|unshift|pop|shift|reverse)\\(`),
    /store\.update\(.*\b(encounter|fight)\b/,
  ];
  expect(writes.some(re => re.test('      d.fight = r.fight;')), 'the rule sees the old dispatcher').toBe(true);
  const lines = [...await sourceLines('src/views'), ...await sourceLines('src/edge')];
  const hits = lines.filter(line => !isComment(line.text) && writes.some(re => re.test(line.text)));
  expect(report(hits), 'a fight changes only through send() in src/views/combat.js. Add a command to src/core/combat/fight.ts (see docs/guide/combat.md) and send it.').toEqual([]);
  const srcLines = await sourceLines('src');
  const inner = srcLines.filter(line => !isComment(line.text) && /\bfought\(/.test(line.text) && !/^export function fought\(/.test(line.text));
  expect(inner.map(line => line.file), 'only gates/world.ts `gateFought` wraps fight-save.ts `fought`').toEqual(['src/core/gates/world.ts']);
  const steps = srcLines.filter(line => !isComment(line.text) && /\bgateFought\(/.test(line.text) && !/^export function gateFought\(/.test(line.text));
  expect(steps.map(line => `${line.file}: ${/store\.apply\(/.test(line.text) ? 'in store.apply' : 'outside store.apply'}`), 'send() in combat.js writes the fight with gates/world.ts `gateFought`, in one store.apply').toEqual(['src/views/combat.js: in store.apply']);
});

test('only src/core/gates/gate.ts changes a gate\'s status, cleared day or XP paid', async () => {
  // Three bugs came from views writing these by hand: the fight's End guessed "paid" from the status, and the edit form
  // kept a cleared day on a gate it moved back. `clearedDay` and `xpPaid` belong to gates only, so they are checked
  // everywhere. `status` is also a quest's, so it is checked in the view and edge files that read the save's gates.
  const assign = String.raw`\s*([-+*/]?=(?![=>])|\+\+|--)`;
  const gateOnly = new RegExp(String.raw`\b(clearedDay|xpPaid)${assign}|[{,]\s*(clearedDay|xpPaid)\s*:`);
  const status = new RegExp(String.raw`\.status${assign}|[{,]\s*status\s*:\s*['"](${GATE_STATUSES.join('|')})['"]`);
  const owner = 'src/core/gates/gate.ts';
  const src = (await sourceLines('src')).filter(line => line.file !== owner && !isComment(line.text));
  const readsGates = new Set(src.filter(line => /\.gates\b/.test(line.text)).map(line => line.file));
  const ui = (line: Line) => /^src\/(views|edge)\//.test(line.file) && readsGates.has(line.file);
  const hits = src.filter(line => gateOnly.test(line.text) || (ui(line) && status.test(line.text)));
  expect([...readsGates].filter(file => file.startsWith('src/views/')).length, 'the views that read gates are found').toBeGreaterThan(1);
  expect(report(hits), 'a gate changes only through transition() in src/core/gates/gate.ts. Add an event to its table (see docs/guide/gates-solo.md) and send it.').toEqual([]);
});

test('only src/core/gates/preset.ts writes a gate\'s preset', async () => {
  // A gate's clear preset is an explicit machine (`presetStep`, `gatePreset`, `payGatePreset`). No view, edge or other
  // core module writes `preset` on a gate directly; `gate.ts` only supplies `NO_PRESET` in `newGate` and reads it with
  // `parseClearPreset` in `parseGate`.
  const assign = String.raw`\s*([-+*/]?=(?![=>])|\+\+|--)`;
  const write = new RegExp(String.raw`\.preset${assign}|[{,]\s*preset\s*:`);
  const owners = ['src/core/gates/preset.ts', 'src/core/gates/gate.ts'];
  expect(write.test('g.preset = { at: "none" };'), 'the rule sees a dot write').toBe(true);
  expect(write.test('{ ...g, preset: next }'), 'the rule sees a spread write').toBe(true);
  expect(write.test('if (g.preset.at === "edited") return;'), 'and not a read').toBe(false);
  const hits = (await sourceLines('src')).filter(line => !owners.includes(line.file) && !isComment(line.text) && write.test(line.text));
  expect(report(hits), 'change a gate\'s preset only through gatePreset or payGatePreset in src/core/gates/preset.ts.').toEqual([]);
});

test('only src/core/gates/difficulty.ts writes a gate\'s difficulty', async () => {
  // A gate's difficulty is an explicit two-region machine (`difficultyStep`, `withDifficulty`, `gateDifficulty`). No view,
  // edge or other core module writes `difficulty` on a gate directly; `gate.ts` only supplies `DEFAULT_DIFFICULTY` in
  // `newGate`, copies it in `fieldsOf`, and reads it with `parseGateDifficulty` in `parseGate`.
  const assign = String.raw`\s*([-+*/]?=(?![=>])|\+\+|--)`;
  const dotWrite = new RegExp(String.raw`\.difficulty${assign}`);
  const spreadWrite = /\{\s*\.\.\.[^,{}]+,[^{}]*(?<![.\w$])difficulty\s*[:,}]/;
  const writes = (text: string) => dotWrite.test(text) || spreadWrite.test(text);
  const owners = ['src/core/gates/difficulty.ts', 'src/core/gates/gate.ts'];
  expect(writes('g.difficulty = { gate: { at: "default" }, boss: { at: "follows" } };'), 'the rule sees a dot write').toBe(true);
  expect(writes('{ ...g, difficulty: next }'), 'the rule sees a spread write').toBe(true);
  expect(writes('if (g.difficulty.boss.at === "own") return;'), 'and not a read').toBe(false);
  const hits = (await sourceLines('src')).filter(line => !owners.includes(line.file) && !isComment(line.text) && writes(line.text));
  expect(report(hits), 'change a gate\'s difficulty only through withDifficulty or gateDifficulty in src/core/gates/difficulty.ts.').toEqual([]);
});

test('only src/core/gates/pay.ts (and gate.ts defaults/repair/fieldsOf) writes a gate\'s bossFell', async () => {
  // bossFell is the one predicate gating post-fight Clear/class-offer prompts and the gate card's Offer classes button.
  // Only settleEncounter in pay.ts sets it at runtime; gate.ts supplies the default, copies it in fieldsOf, and parses it.
  const assign = String.raw`\s*([-+*/]?=(?![=>])|\+\+|--)`;
  const dotWrite = new RegExp(String.raw`\.bossFell${assign}`);
  const spreadWrite = /\{\s*\.\.\.[^,{}]+,[^{}]*(?<![.\w$])bossFell\s*[:,}]/;
  const writes = (text: string) => dotWrite.test(text) || spreadWrite.test(text);
  const owners = ['src/core/gates/pay.ts', 'src/core/gates/gate.ts'];
  expect(writes('g.bossFell = true;'), 'the rule sees a dot write').toBe(true);
  expect(writes('{ ...g, bossFell: true }'), 'the rule sees a spread write').toBe(true);
  expect(writes('{ ...g, fought, bossFell }'), 'the rule sees a shorthand spread write').toBe(true);
  expect(writes('if (g.bossId && !g.bossFell) return;'), 'and not a read').toBe(false);
  const hits = (await sourceLines('src')).filter(line => !owners.includes(line.file) && !isComment(line.text) && writes(line.text));
  expect(report(hits), 'set bossFell only through settleEncounter in src/core/gates/pay.ts.').toEqual([]);
});

test('a view sends a room event made by the constructor, never a type name and a payload of its own', async () => {
  // Each view used to build its payload and its event id by hand, so the server, the senders and the appliers drifted.
  const raw = /\.send\(\s*['"`]/;
  const hits = (await sourceLines('src/views')).filter(line => !isComment(line.text) && raw.test(line.text));
  expect(report(hits), 'post a built event: app.api.sync.post(app.api.sync.event(type, body)). The event is newEvent in src/core/protocol.ts.').toEqual([]);
});

test('only src/core/protocol.ts makes a room event id', async () => {
  // In TypeScript only a cast makes an EventId (ids.ts casts in its parser). In JavaScript: an eid written into a body,
  // or an eid maker.
  const cast = /\bas\s+EventId\b/, inJs = [/[{,]\s*eid\s*[:,}]/, /\beid\s*=\s*\(\)\s*=>/];
  const owners = ['src/core/protocol.ts', 'src/core/ids.ts'];
  const makes = (line: Line) => cast.test(line.text) || (line.file.endsWith('.js') && inJs.some(re => re.test(line.text)));
  const hits = (await sourceLines('src')).filter(line => !owners.includes(line.file) && !isComment(line.text) && makes(line));
  expect(report(hits), 'newEvent in src/core/protocol.ts makes the id of every event it builds. Build the event with it.').toEqual([]);
});

test('every module of src/edge names the state it keeps for the page: each let and each Map or Set, with what it holds', async () => {
  // sync.js had about 15 module-level variables; four of them made the pill, and create, join, rejoin and leave each
  // reset a different subset. Now the link and the push hold the state, and the rest is the edge's own, named at the
  // top of sync.ts and in docs/agent-handoff/p3/notes-link.md. The list named three files; the rules' source and cache,
  // the store's save, life, prefs and device, and report.ts's seen errors were in none, so a new flag in store.ts or
  // rules.ts passed every lint (implicit audit 2, N15). Every file of src/edge is read now.
  const named: Record<string, string> = {
    'sync.ts link': 'the link machine\'s state (src/core/sync/link.ts)', 'sync.ts push': 'the push machine\'s state (src/core/sync/push.ts)',
    'sync.ts attempt': 'the Create or Join tap machine\'s state (src/core/sync/attempt.ts)', 'sync.ts shown': 'what the room showed at the last poll',
    'sync.ts srvSkew': 'the server clock\'s distance from this one', 'sync.ts lastOk': 'when a request last came back',
    'sync.ts lastPollAt': 'local epoch ms when the last applied room events poll began in this link stretch (late-wake timeout guard)',
    'sync.ts sheetText': 'the bound sheet as the push last sent it', 'sync.ts invited': 'the invite this tab holds', 'sync.ts boundSeen': 'the bound hunter as the push was last told of it', 'sync.ts removal': 'the REMOVED FROM ROOM notice (src/core/sync/bind.ts)',
    'sync.ts running': 'whether the outbox\'s flush is running', 'sync.ts stamped': 'the time in the id of the last event this page made',
    'sync.ts catPub': 'the GM\'s catalog publish machine\'s state (src/core/sync/catalog-publish.ts)',
    'sync.ts catCache': 'the GM\'s last local catalog input text beside its built doc and hash (cachedCatalog)',
    'sync.ts catReq': 'the GM\'s open catalog PUT or GET request controller',
    'sync.ts catLinkGen': 'the link gen in which a room-catalog link PUT is in flight',
    'sync.ts catActive': 'the player phone\'s active synced catalog for the current link gen',
    'sync.ts catStaged': 'the player phone\'s staged synced catalog held back during a fight, promoted in release()',
    'sync.ts introWrite': 'the GM\'s serialized `_intro` doc writer machine (src/core/sync/intro-write.ts): idle, sending, sendingQueued, retrying',
    'sync.ts stream': 'the open stateless SSE wake EventSource for the live room, with reconnect backoff count and pending-while-polling flag',
    'bestiary.ts memo': 'the cached bestiary seeds, rows and id lookup map keyed on rules and custom monster list identity',
    'upgrade.ts update': 'the update machine\'s state (src/core/upgrade.ts)', 'upgrade.ts quiet': 'the timer of the quiet reload',
    'rules.ts sourceOf': 'the store\'s save, bound at start (`bindSave`)', 'rules.ts roomRulesOf': 'the room\'s sparse table-owned rules doc, bound by sync.ts (`bindRoom`)',
    'rules.ts made': 'the rules in force and the overrides, statuses, item defs, heard defs, sheets\' defs, synced catalog and room rules they were made from',
    'rules.ts sheetDefsOf': 'the custom item defs of the room\'s pushed sheets on the GM\'s phone, bound by sync.ts (`bindSheetDefs`)',
    'rules.ts catalogOf': 'the room\'s active synced catalog on a player\'s phone, bound by sync.ts (`bindCatalog`)',
    'sync.ts sheetDefs': 'the custom item defs of the room\'s pushed sheets, and the sheets object they were read from',
    'store.ts prefs': 'this phone\'s prefs as read and written', 'store.ts device': 'whether this phone\'s memory is kept or failing',
    'store.ts state': 'the save', 'store.ts flushTimer': 'the one wait for the save\'s next write: none, the next frame with a second\'s fallback, or the task after that frame (FlushTimer)', 'store.ts life': 'the store\'s life machine\'s state (src/core/store-life.ts)', 'store.ts unsavedBackup': 'this tab\'s unsaved save snapshot kept for Export backup while read-only (cleared when ready)',
    'sync.ts FIGHT_MOVES': 'a constant: the room messages that are a player\'s own moves in the GM\'s fight',
    'sync.ts inflight': 'the open requests of each gen, so the link\'s `abort` drops them', 'sync.ts timers': 'the poll\'s and the push\'s one timer each, set by their machines\' effects',
    'sync.ts publishers': 'what builds each doc the GM\'s phone publishes',
    'sync.ts publishing': 'each room doc\'s publish machine\'s state (src/core/sync/publish.ts)',
    'sync.ts docSeen': 'the last canonical SAME[name](want) text each GM publisher saw in this stretch, cleared in stretchLeft (publish.ts mayPut)',
    'sync.ts docClaim': 'published doc names explicitly claimed by the GM on this device (claimRoom), cleared in stretchLeft and per doc once stored or equal',
    'sync.ts peeked': 'the Room view\'s code checks, reused for 30 s',
    'upgrade.ts watchers': 'what is told of the update machine\'s state (the pill and the takeover window)',
    'store.ts subs': 'the store\'s subscribers', 'store.ts noticeOf': 'the notice step\'s session and fight hold, bound by sync.ts (`bindNotice`)', 'report.ts seen': 'each error already reported, by place and message, so each is logged once',
    'sprites.ts strips': 'LRU cache of baked figure strip blob URLs keyed by doc|color',
    'sprites.ts inflight': 'in-flight figure strip bake promises keyed by doc|color',
    'sprites.ts failed': 'failed doc|color (and notices) keys mapped to { at, wait } retry backoff, cleared on online or cache clear',
    'sprites.ts reportedKeys': 'keys already reported in this session so each key logs once via report.ts',
    'sprites.ts noticesDone': 'shared promise fetching the six sprite notice files before the first PNG',
  };
  const container = /^(?:new\s+(?:Weak)?(?:Map|Set)\b)/;
  const old = "const subs = new Set<(change: Change) => void>();\nlet state: Save = loaded.save;\nexport function register(app) {\n  let link = 1;\n  function f() { let local = 0; }\n}";
  expect(pageLets(old).map(l => l.text.split(/[\s:=]/)[0]), 'the rule sees the store\'s save, a register\'s let, and not a function\'s own').toEqual(['state', 'link']);
  const found: string[] = [];
  for (const name of (await readdir(`${ROOT}/src/edge`)).filter(n => /\.ts$/.test(n)).sort()) {
    const text = await Bun.file(`${ROOT}/src/edge/${name}`).text();
    for (const d of pageLets(text)) for (const p of splitTop(d.text)) found.push(`${name} ${/^\s*([\w$]+)/.exec(p)?.[1] ?? p}`);
    for (const d of pageLets(text, 'const')) for (const p of splitTop(d.text)) { const m = /^([\w$]+)\s*(?::[^=]*)?=\s*([\s\S]*)$/.exec(p); if (m && container.test(m[2]!.trim())) found.push(`${name} ${m[1]}`); }
  }
  expect(found.filter(k => !(k in named)), 'new link or push state goes in src/core/sync/link.ts or push.ts; edge state of its own is named here with what it holds (and at the top of its file)').toEqual([]);
  expect(Object.keys(named).filter(k => !found.includes(k)), 'a state that is gone leaves the list').toEqual([]);
});

test('a Create or Join tap moves only through attemptDo in src/edge/sync.ts, with a step of src/core/sync/attempt.ts', async () => {
  // The tap was an object of nullable fields that begin, settleAttempt and notice each wrote, and a second tap got the
  // first tap's promise (audit SM-sync-2). Its one state is now moved by one function, with what attemptStep answers.
  const writes = /\battempt\s*(=(?![=>])|\.\w+\s*=(?!=))/;
  expect(writes.test('if (attempt) attempt.notice = id;') && writes.test('attempt = null;'), 'the rule sees the old writes').toBe(true);
  const lines = (await sourceLines('src/edge')).filter(line => !isComment(line.text) && writes.test(line.text));
  const hits = lines.filter(line => !(line.file === 'src/edge/sync.ts' && /^\s*attempt = r\.state;$/.test(line.text)));
  expect(lines.length - hits.length, 'the one write, in attemptDo, is found').toBe(1);
  expect(report(hits), 'raise an event of src/core/sync/attempt.ts through attemptDo, and add its cell to the table there (docs/guide/room-sync.md).').toEqual([]);
});

test('only src/edge/sync.ts writes the room, cursor, last room and GM key of the save', async () => {
  // The link's `save` effect writes them; a view that wrote one put the save and the link in two different rooms.
  const owners = ['src/edge/sync.ts', 'src/core/save.ts'];
  const writes = /\.(room|cursor|lastRoom|gmKey)\s*=(?!=)|Object\.assign\([^,]*\.sync\b/;
  const lines = [...await sourceLines('src/views'), ...await sourceLines('src/edge'), ...(await sourceLines('src')).filter(l => l.file === 'src/app.js')];
  const hits = lines.filter(line => !owners.includes(line.file) && !isComment(line.text) && writes.test(line.text));
  expect(report(hits), 'ask the link: app.api.sync.joinRoom, rejoinGM, create, leave, forgetLast or forgetKey. The link saves what changes.').toEqual([]);
});

test('only src/core/coin.ts writes the save\'s coins and calls', async () => {
  // A coin's side is written by its table (src/core/coin.ts) from one place, so nothing else can store how a side was chosen.
  // The lint named coin.js and saw only `.coins =`, while the writer is coin.ts by spread (`{ ...save, coins: ... }`),
  // so it held nothing (implicit audit 2, step 3): it names the writer and sees a field in an object literal too.
  const owners = ['src/core/coin.ts', 'src/core/save.ts'];
  const writes = /\.(coins|calls)\s*=(?!=)|[{,]\s*(coins|calls)\s*:/;
  expect(writes.test('export const coinRolled = <S extends CoinSave>(save: S, coin: Coin): S => ({ ...save, coins: addCoin(save.coins, coin) });'), 'the rule sees a spread write').toBe(true);
  const hits = (await sourceLines('src')).filter(line => !owners.includes(line.file) && !isComment(line.text) && writes.test(line.text));
  expect(report(hits), 'ask app.api.coin, or add the change as a step of src/core/coin.ts through the coin\'s table.').toEqual([]);
});

test('only src/core/hunter/progress.ts changes a hunter\'s level, XP, peak level or ability points', async () => {
  // Bug 1: every writer kept a points counter in step by hand, and nothing recorded which levels had paid, so a lost
  // level regained paid its points and its HP refill twice. A view assigns what a progress function answers
  // (`Object.assign(h, gainXp(h, n, rules()).progress)`). `level` is also a skill's and a shadow's: those two are allowed.
  const assign = String.raw`\s*([-+*/]?=(?![=>])|\+\+|--)`;
  const field = new RegExp(String.raw`\.(xp|peakLevel|bonusPoints|spent|points)${assign}`);
  const level = new RegExp(String.raw`(\w+)\.level${assign}`);
  // a skill's (`k`) and a shadow's (`s`) level were permitted in skills.js and shadows.js long after neither wrote one
  // (implicit audit 2, step 3); a level write anywhere else is a hunter's
  const owners = ['src/core/hunter/progress.ts', 'src/core/hunter/hunter.ts'];
  const writes = (line: Line) => field.test(line.text) || level.test(line.text);
  const old: Line = { file: 'src/views/hunter.js', line: 0, text: 'h.level++; h.points = Math.max(0, h.points + pts);' };
  expect(writes(old), 'the rule sees the old counter').toBe(true);
  const hits = (await sourceLines('src')).filter(line => !owners.includes(line.file) && !isComment(line.text) && writes(line));
  expect(report(hits), 'level, XP and points change only through src/core/hunter/progress.ts (gainXp, setLevel, spend, refund, grantPoints, setPoints). Assign what it answers.').toEqual([]);
});

test('only src/core/hunter/progress.ts changes a hunter\'s stats or the points pending on them', async () => {
  // the owner: a point put on a stat and taken off before Confirm did not come back (ab79803). The allocation was two
  // full stat lists a view compared, with three writers and a GM branch. Now `stats` are the confirmed stats and
  // `pending` the points not yet confirmed, and raise, lower, confirm, raiseMany, setStat and startingStats own them.
  // A monster's or a fight row's stats are not a hunter's: the fight's modules and the monster maker are left out.
  const writes = /(?<![\w$])(h|x|hunter|p)\.(stats|pending)\b\s*(\[[^\]]*\]\s*)?([-+*/]?=(?![=>])|\+\+|--)|\b(h|x|hunter)\.(stats|pending)\s*=/;
  const owners = ['src/core/hunter/progress.ts', 'src/core/hunter/hunter.ts'];
  const old: Line = { file: 'src/views/hunter.js', line: 0, text: 'if (paid) { Object.assign(h, paid); h.stats[k]++; } else if (gm) { h.stats[k]++; h.statsLocked[k] = h.stats[k]; }' };
  expect(writes.test(old.text), 'the rule sees the old stat write').toBe(true);
  expect(writes.test('const h = takeAll(x); h.pending[k] -= 1;'), 'and a pending write').toBe(true);
  const hits = (await sourceLines('src')).filter(line => !owners.includes(line.file) && !isComment(line.text) && writes.test(line.text));
  expect(report(hits), 'change stats and pending points only through src/core/hunter/progress.ts (raise, lower, takeAll, confirm, raiseMany, setStat), in store.apply.').toEqual([]);
});

test('only src/core/hunter/vitals.ts changes a hunter\'s HP, mana, fatigue, life or collapse, and nothing names the chips drawn from them', async () => {
  // A hunter's HP, its Down chip and its death saves were three stores that `settle()` re-synced after every
  // change, and a "dead" hunter stood up on any heal. Now `life` is one state with one event table. A view assigns what
  // a vitals function answers (`Object.assign(h, hit(h, event, maxima))`) and reads HP through `app.api.hunter.sheet(h).hp`.
  // A shadow (`s`) is not a hunter: its HP is written by core shadows.ts (the fight's shadowHp effect, the Shadows panel).
  const assign = String.raw`\s*([-+*/]?=(?![=>])|\+\+|--|\|\|=)`;
  const field = new RegExp(String.raw`(\w+)\.(hp|mana|fatigue|life|collapsed|deathSaves)${assign}`, 'g');
  // `down` is a plain word elsewhere (a body, a pointer, a database), so it counts only as a key or a chip's argument.
  const chip = /['"]exhausted['"]|(?:addC|key|chip|Chip)\W[^'"\n]*['"]down['"]/;
  const owners = ['src/core/hunter/vitals.ts', 'src/core/hunter/hunter.ts'];
  // chips.ts draws the chips: it is the one place that may name one (the chip at 0 HP reads the life's word there).
  const chipNamers = [...owners, 'src/core/hunter/chips.ts', 'src/core/registry/statuses.ts'];
  const writes = (line: Line) => [...line.text.matchAll(field)].length > 0;
  const old: Line = { file: 'src/views/hunter.js', line: 0, text: "if (h.hp <= 0) { if (addC(h, 'down')) h.deathSaves ||= { s: 0, f: 0, stable: false }; } else h.hp = 1;" };
  expect(writes(old), 'the rule sees the old HP write').toBe(true);
  expect(chip.test(old.text), 'the rule sees the old chip').toBe(true);
  const lines = (await sourceLines('src')).filter(line => !isComment(line.text));
  const hits = lines.filter(line => (!owners.includes(line.file) && writes(line)) || (!chipNamers.includes(line.file) && chip.test(line.text)));
  expect(report(hits), 'HP, mana, fatigue, life and collapse change only through src/core/hunter/vitals.ts (hit, changeMana, setMana, changeFatigue, setFatigue, rest, refill, fitMaxima). Assign what it answers; draw the chips with chipsOf.').toEqual([]);
});

test('only grant.ts sheetEdit changes a hunter\'s rests taken in a gate, through rests.ts restStep', async () => {
  // the owner, Nov 22: two rests a gate, and everything back at its Clear. The count moves with the rest's vitals or the
  // Clear's in one answer (grant.ts `edited`); a second writer could count a rest whose vitals were never given.
  const writes = /\.restsTaken\s*([-+*/]?=(?![=>])|\+\+|--)|\brestsTaken\s*:/;
  expect(writes.test('h.restsTaken += 1;') && writes.test('({ ...h, restsTaken: 0 })'), 'the rule sees a write').toBe(true);
  const owners = ['src/core/hunter/grant.ts', 'src/core/hunter/hunter.ts'];
  const hits = (await sourceLines('src')).filter(line => !owners.includes(line.file) && !isComment(line.text) && writes.test(line.text));
  expect(report(hits), 'change a hunter\'s rests only through sheetEdit (grant.ts) with a rest, a Clear or a gate left (rests.ts restStep).').toEqual([]);
});

test('only grant.ts changes a hunter\'s revive standing, and only grant.ts and inventory.ts change debt, through standingStep and debtStep', async () => {
  // World rule 6 and the owner's System raise (Nov 22): the standing, the life and the debt move in one write in
  // `systemRaise`, gate clear gold pays down debt in `grant`, and shop borrowing adds debt in `inventory.ts` `buy`,
  // all through `standingStep` and `debtStep`. A second writer could spend a raise the hunter never took, bypass the
  // borrow cap, or collect debt on non-clear gold.
  const reviveWrites = /\.reviveLeft\s*([-+*/]?=(?![=>])|\+\+|--)|\breviveLeft\s*:(?!\s*ReviveStanding\b)/;
  const debtWrites = /\.debt\s*([-+*/]?=(?![=>])|\+\+|--)|\bdebt\s*:(?!\s*number\b)/;
  expect(reviveWrites.test('h.reviveLeft = \'debt\';') && debtWrites.test('({ ...h, debt: h.debt + 1000 })'), 'the rule sees a write').toBe(true);
  expect(debtWrites.test('  debt: number;'), 'and not the type').toBe(false);
  const reviveOwners = ['src/core/hunter/grant.ts', 'src/core/hunter/hunter.ts'];
  // revive-standing.ts keys its tables by the standing, whose name `debt` is the field's
  const debtOwners = ['src/core/hunter/grant.ts', 'src/core/hunter/inventory.ts', 'src/core/hunter/hunter.ts', 'src/core/hunter/revive-standing.ts'];
  const lines = (await sourceLines('src')).filter(line => !isComment(line.text));
  const reviveHits = lines.filter(line => !reviveOwners.includes(line.file) && reviveWrites.test(line.text));
  const debtHits = lines.filter(line => !debtOwners.includes(line.file) && debtWrites.test(line.text));
  expect(report(reviveHits), 'change a hunter\'s revive standing only through grant.ts (`systemRaise`), which steps revive-standing.ts `standingStep`.').toEqual([]);
  expect(report(debtHits), 'change a hunter\'s debt only through grant.ts (`systemRaise` and `grant`) or inventory.ts (`buy`), which step revive-standing.ts `debtStep`.').toEqual([]);
});

test('only src/core/hunter/penalty.ts changes a hunter\'s penalty, and nothing else names the Penalized chip', async () => {
  // A missed daily was stored three ways (the penalty, a Penalized condition and an active quest of kind penalty) and
  // three writers kept them in step by hand, so a cure, a combat card or a GM edit left them disagreeing. Now the
  // penalty is tied to its quest by id: a view assigns what `penaltyAfter` answers, and the chip is drawn by chipsOf.
  const writes = /\.penalty\s*([-+*/]?=(?![=>])|\|\|=)|\bpenalty\s*:\s*\{/;
  const chip = /['"]penalized['"]/;
  const owners = ['src/core/hunter/penalty.ts', 'src/core/hunter/hunter.ts'];
  const old: Line = { file: 'src/views/quests.js', line: 0, text: "h.penalty = h.penalty ? { since: h.penalty.since, days } : { since: iso(), days }; h.conditions.push({ key: 'penalized', rounds: null });" };
  expect(writes.test(old.text), 'the rule sees the old penalty write').toBe(true);
  expect(chip.test(old.text), 'the rule sees the old condition').toBe(true);
  const hits = (await sourceLines('src')).filter(line => !owners.includes(line.file) && !isComment(line.text) && (writes.test(line.text) || chip.test(line.text)));
  expect(report(hits), 'the penalty changes only through src/core/hunter/penalty.ts (penaltyAfter). Assign what it answers; draw the chip with chipsOf.').toEqual([]);
});

test('only src/core/hunter/job-chain.ts changes a hunter\'s Job Change chain, and nothing writes a quest\'s chain fields', async () => {
  // The chain was smeared across three quest fields (chainId, step, chainJob) and advanced by a `change` listener that
  // wrote the store behind a `syncing` flag, with no failed state. Now `jobChain` on the hunter is the chain: a view
  // assigns what `chainAfter` answers, and the step quests come from its `issueQuest` effect (stepQuest sets chainId).
  const writes = /\.jobChain\s*([-+*/]?=(?![=>])|\|\|=)|\bjobChain\s*:\s*\{|\.(chainId|step|chainJob)\s*=(?![=>])|\bchainJob\b|\bchainId\s*:/;
  const owners = ['src/core/hunter/job-chain.ts', 'src/core/hunter/hunter.ts'];
  const old: Line = { file: 'src/views/quests.js', line: 0, text: 'if (partial.chainId) { q.chainId = String(partial.chainId).slice(0, 40); q.step = clampInt(partial.step, 1, 99) || 1; }' };
  expect(writes.test(old.text), 'the rule sees the old quest chain write').toBe(true);
  const hits = (await sourceLines('src')).filter(line => !owners.includes(line.file) && !isComment(line.text) && writes.test(line.text));
  expect(report(hits), 'the Job Change chain changes only through src/core/hunter/job-chain.ts (chainAfter). Assign what it answers; push the quest its issueQuest effect carries.').toEqual([]);
});

test('only src/core/hunter/inventory.ts changes what a hunter wears', async () => {
  // What one item is to a hunter (in the bag, worn, gone) is one machine, the wear's `TABLE` and `wearMove` in
  // inventory.ts, and `equipped` is its stored half: `parseWorn`, `equip`, `unequip`, `editItem`, `wearSet`, and `unwear`
  // there are its writes, and the save's repair (`fixRefs` in hunter.ts) reads a stored one through `parseWorn`. A second
  // writer could wear an item in a slot it does not fit, wear one item twice, break the 6-item cap, or change gear in a fight. Loadouts and the views go through them.
  const owners = ['src/core/hunter/inventory.ts', 'src/core/hunter/hunter.ts'];
  // Not a change of wear: a seed made neutral has no items, so nothing worn; hunters added from a file keep what they
  // wear under the ids they are given.
  const notWear: Record<string, string> = { 'src/core/hunter/identity.ts': 'equipped: newEquipped()', 'src/core/hunter/imported.ts': 'h.equipped[slot] = moved(items, h.equipped[slot])' };
  const write = /\.equipped\s*(\[[^\]]*\]\s*)?(?:[-+*/]?=(?![=>])|\?\?=|\|\|=)|[{,]\s*equipped\s*:/;
  for (const text of ['if (h.equipped[s] === id) h.equipped[s] = null;', 'return { ...h, equipped: { ...h.equipped, [slot]: id } };']) expect(write.test(text), `the rule sees ${text}`).toBe(true);
  expect(write.test('const w = h.items.find(i => i.id === h.equipped[\'weapon\']);'), 'and not a read').toBe(false);
  const all = (await sourceLines('src')).filter(line => !owners.includes(line.file) && !isComment(line.text) && write.test(line.text));
  const permitted = (line: Line) => notWear[line.file] !== undefined && line.text.includes(notWear[line.file]!);
  expect(Object.keys(notWear).filter(f => !all.some(l => l.file === f && permitted(l))), 'a permit that permits nothing leaves the list').toEqual([]);
  expect(report(all.filter(line => !permitted(line))), 'what a hunter wears changes only through src/core/hunter/inventory.ts (equip, unequip, editItem, removeItem, sell, wearSet), each enforcing TABLE and parseWorn. Assign what it answers.').toEqual([]);
});

test('only src/core/hunter/shadows.ts changes a shadow\'s summoned and HP, through stepShadow', async () => {
  // A shadow's place (resting, summoned, released) and its HP are one machine (`stepShadow` and its `TABLE`, rules-10):
  // a released shadow refuses a heal and the fight's write-back, and a summon is refused while it is out. A second
  // writer of `summoned` or of a shadow's `hp` would go around the table. hunter.ts holds the type, its default and the
  // save's repair; a hunter's own HP is the life machine's (the vitals rule above).
  const owners = ['src/core/hunter/shadows.ts', 'src/core/hunter/hunter.ts'];
  const summoned = /\.summoned\s*(?:=(?![=>])|\?\?=|\|\|=)|[{,]\s*summoned\s*:/;
  // A shadow's HP is told apart from a hunter's or a row's by the file: one that reads a hunter's shadows.
  const hpWrite = /[\w$)\]!]\.hp\s*(?:[-+*/]?=(?![=>])|\?\?=|\|\|=)|\{\s*\.\.\.[^,{}]+,[^{}]*(?<![.\w$])hp\s*:/;
  for (const text of ['s.summoned = !s.summoned;', 'h.shadows = h.shadows.map(x => x.id === sid ? { ...x, summoned: true } : x);']) expect(summoned.test(text), `the rule sees ${text}`).toBe(true);
  for (const text of ['s.hp = Math.max(0, e.hp);', 'h.shadows = h.shadows.map(x => x.id === sid ? { ...x, hp: full } : x);']) expect(hpWrite.test(text), `the rule sees ${text}`).toBe(true);
  expect(summoned.test('const out = h.shadows.filter(x => x.summoned);') || hpWrite.test('const left = s.hp > 0;'), 'and not a read').toBe(false);
  const lines = (await sourceLines('src')).filter(line => !owners.includes(line.file) && !isComment(line.text));
  const readsShadows = new Set(lines.filter(line => /\.shadows\b/.test(line.text)).map(line => line.file));
  const hits = lines.filter(line => summoned.test(line.text) || (readsShadows.has(line.file) && hpWrite.test(line.text)));
  expect(report(hits), 'a shadow is summoned, dismissed, released, healed or left at a fight\'s HP only by stepShadow in src/core/hunter/shadows.ts (setShadowHp, healShadow). Assign what it answers.').toEqual([]);
});

test('only src/core/hunter/record.ts changes a hunter\'s rank', async () => {
  // A rank moves by the rank's machine (`rankStep`, `RANK_TABLE`, U11): the GM's choice, Re-evaluate when it is behind
  // the level, kept when the level moves; a new rank is a fact of the chronicle in the same step. hunter.ts holds the
  // type and the save's repair. A second writer would skip the fact or re-evaluate a rank that is not behind.
  const owners = ['src/core/hunter/record.ts', 'src/core/hunter/hunter.ts'];
  // Not a hunter's rank: a gate's (its edit, a roll), a rarity's in the room's rules, a rule override's entry, the
  // codex's filter, and the rank typed for a monster in the GM's quick add.
  const notHunters: Record<string, string> = {
    'src/core/gates/world.ts': 'rank: g.rank', 'src/views/gates.js': 'rank: roll.rank',
    'src/core/overrides.ts': '{ ...kept, rank }', 'src/views/bestiary.js': 'f.rank', 'src/views/combat.js': 'o.rank',
  };
  const write = /[\w$)\]!]\.rank\s*(?:=(?![=>])|\?\?=|\|\|=)|\{\s*\.\.\.[^,{}]+,[^{}]*(?<![.\w$])rank\s*[:,}]/;
  for (const text of ['h.rank = rankForLevel(rules(), h.level);', 'return { ...h, rank: e.rank };', 'store.update(s => ({ ...h, rank }));']) expect(write.test(text), `the rule sees ${text}`).toBe(true);
  expect(write.test('const r = rankStanding(h, rules()); if (h.rank === r.earns) return;'), 'and not a read').toBe(false);
  const all = (await sourceLines('src')).filter(line => !owners.includes(line.file) && !isComment(line.text) && write.test(line.text));
  const permitted = (line: Line) => notHunters[line.file] !== undefined && line.text.includes(notHunters[line.file]!);
  expect(Object.keys(notHunters).filter(f => !all.some(l => l.file === f && permitted(l))), 'a permit that permits nothing leaves the list').toEqual([]);
  expect(report(all.filter(line => !permitted(line))), 'a hunter\'s rank changes only through rankStep in src/core/hunter/record.ts (setRank, reevaluate; grant.ts `levelled` gives it levelMoved). Assign what it answers; a rank that is not a hunter\'s goes in this rule\'s list with what it is.').toEqual([]);
});

test('only src/views/dice.js moves the quick check\'s DC, and only by dcPickStep', async () => {
  // The Dice view's quick check DC is one machine (src/core/dc-pick.ts, SMX-views-13): it opens on one default for every
  // hunter (`DC_START`) and a pick makes it the player's (`dcPickStep`). The view keeps one `dc`; a second value or a write
  // that is not a step would drop the player's pick at a redraw, or hold a number the GM's rank table no longer gives.
  const owners = ['src/core/dc-pick.ts', 'src/views/dice.js'];
  const names = /\b(dcPickStep|DC_START)\b/;
  const lines = (await sourceLines('src')).filter(line => !isComment(line.text));
  expect(report(lines.filter(line => !owners.includes(line.file) && names.test(line.text))), 'the quick check\'s DC is the Dice view\'s: move it in src/views/dice.js through dcPickStep').toEqual([]);
  const assign = /(?<![\w$.])dc\s*=(?![=>])/, stepped = /=\s*(quickChecks \? )?(dcPickStep\(|DC_START\b)/;
  expect(assign.test('dc = { at: \'chosen\', key };') && !stepped.test('dc = { at: \'chosen\', key };'), 'the rule sees a write by hand').toBe(true);
  const dice = lines.filter(line => line.file === 'src/views/dice.js' && assign.test(line.text));
  expect(dice.length, 'the rule finds dice.js\'s dc').toBeGreaterThan(0);
  expect(report(dice.filter(line => !stepped.test(line.text))), 'set the DC only to what dcPickStep answers (or DC_START, as the view opens)').toEqual([]);
});

test('a choice from a list is read with the one oneOf in src/core/one-of.ts', async () => {
  // save.ts, gate.ts, spawn.ts, protocol.ts and store.ts each kept a private copy, with three different signatures.
  const lines = [...await sourceLines('src/core'), ...await sourceLines('src/edge'), ...await sourceLines('src/views')];
  const hits = lines.filter(({ file, text }) => file !== 'src/core/one-of.ts' && /\b(const|function)\s+oneOf\b/.test(text));
  expect(report(hits), 'import { oneOf } from src/core/one-of.ts').toEqual([]);
});

test('a time is shown in rounds only through roundsOf in src/core/combat/timeline.ts', async () => {
  // Ticks to rounds with one decimal was written a dozen times with two roundings: the GM's card rounded up, a player's table to nearest.
  const lines = [...await sourceLines('src/core'), ...await sourceLines('src/edge'), ...await sourceLines('src/views')];
  const hits = lines.filter(({ file, text }) => file !== 'src/core/combat/timeline.ts' && !isComment(text) && /\/\s*[\w.()]*round\s*\*\s*10\b/.test(text));
  expect(report(hits), "roundsOf(ticks, R, 'near') for a length, 'up' for what is left of something running").toEqual([]);
});

test('a quest\'s status and end time are set together by questState', async () => {
  // A status beside a date: five writers in quests.js set both by hand. One call sets both, so they cannot disagree.
  const lines = [...await sourceLines('src/core'), ...await sourceLines('src/edge'), ...await sourceLines('src/views')];
  const hits = lines.filter(({ text }) => !isComment(text) && /\.doneAt\s*=[^=]/.test(text));
  expect(report(hits), 'Object.assign(q, questState(status, at)) from src/core/hunter/hunter.ts').toEqual([]);
});

test('no browser code uses AbortSignal.timeout or AbortSignal.any, which iOS 15 lacks', async () => {
  const lines = [...await sourceLines('src/core'), ...await sourceLines('src/edge'), ...await sourceLines('src/views')];
  const hits = lines.filter(({ text }) => !isComment(text) && /AbortSignal\.(timeout|any)\b/.test(text));
  expect(report(hits), 'time a request out with setTimeout and an AbortController').toEqual([]);
});

test('a view never scrolls on a timer: the page moves in answer to an event, not some ms after one', async () => {
  // maker.js scrolled a focused field to the middle 250 ms after focus, standing in for "the keyboard has opened". A tap
  // made inside those 250 ms landed after the form jumped under the finger (push 26: the name chip's tap went 295 px off).
  const timed = /setTimeout\(/, moves = /\.scroll(IntoView|To|By)?\(|scrollTop\s*=/;
  const old: Line = { file: 'src/views/maker.js', line: 0, text: "el.addEventListener('focusin', e => { setTimeout(() => { e.target.scrollIntoView({ block: 'center' }); }, 250); });" };
  expect(timed.test(old.text) && moves.test(old.text), 'the rule sees the old delayed scroll').toBe(true);
  const hits = (await sourceLines('src/views')).filter(({ text }) => !isComment(text) && timed.test(text) && moves.test(text));
  expect(report(hits), 'scroll on the event that moves the page (the visual viewport\'s resize for the keyboard: `fit` in maker.js)').toEqual([]);
});

test('a window opens on the one window stack of src/views/ui.js: a view that draws aria-modal calls openWindow, and only ui.js keeps Tab in a window', async () => {
  // Three window systems (the System queue, the maker's own stack, onboarding's overlay) each had a document keydown
  // listener: Escape on a question over a maker closed both, and "is a window open" was two DOM selectors that disagreed.
  const trap = /querySelectorAll\(FOCUSABLE\)|document\.addEventListener\('keydown'/;
  const old: Line = { file: 'src/views/onboard.js', line: 0, text: "const f = [...root.querySelectorAll(FOCUSABLE)]; document.addEventListener('keydown', key, true);" };
  expect(trap.test(old.text), 'the rule sees the old trap').toBe(true);
  const lines = await sourceLines('src/views');
  const traps = lines.filter(({ file, text }) => file !== 'src/views/ui.js' && !isComment(text) && trap.test(text) && /FOCUSABLE|'Tab'|Escape|key,/.test(text));
  expect(report(traps), 'open the window with openWindow (ui.js): the stack hands its key handler the keys, and trapTab keeps Tab in it').toEqual([]);
  const files = (re: RegExp) => new Set(lines.filter(({ text }) => !isComment(text) && re.test(text)).map(l => l.file));
  const opens = files(/\bopenWindow\(/), modal = [...files(/aria-modal="true"/)].filter(f => f !== 'src/views/ui.js' && !opens.has(f));
  expect(modal, 'a modal window goes on the stack with openWindow, or is a System window (ui.system)').toEqual([]);
});

test('the seed hunter is told by its seed mark, never by its name or its starting fields', async () => {
  // starter.js told the seed by `h.name === 'Sung Jin-Woo' && h.level === 1 && h.titleId === 't1' && h.items.length === 2`:
  // a rename of the canon data or a tweak of its kit made the seed a player's hunter. `seedOf` (src/core/starter.ts) reads `seed`.
  const byName = /['"]Sung Jin-Woo['"]/;
  const old: Line = { file: 'src/views/starter.js', line: 0, text: "export const isPristineSeed = h => !!h && h.name === 'Sung Jin-Woo' && h.level === 1;" };
  expect(byName.test(old.text), 'the rule sees the old test').toBe(true);
  const lines = [...await sourceLines('src/core'), ...await sourceLines('src/edge'), ...await sourceLines('src/views')];
  const hits = lines.filter(({ file, text }) => !isComment(text) && byName.test(text) && !(file === 'src/core/save.ts' && /h\.name = /.test(text)));
  expect(report(hits), 'ask seedOf(save) (src/core/starter.ts); only starterHunter in save.ts names the seed').toEqual([]);
});

test('a view never keeps the time of its own send to judge room data by', async () => {
  // combat.js kept `lastSent.set(remote, Date.now())` and ignored a player's sheets for 12 s after, standing in for "has
  // this sheet seen my change?". A slow phone's stale sheet then overwrote the GM's change. Now a fight row's numbers
  // have one writer, the fight, and a player's sheet never overwrites them, so there is nothing to wait for.
  const time = /\bDate\.now\(\)/, send = /sent|send/i;
  const old: Line = { file: 'src/views/combat.js', line: 0, text: 'if (remote) lastSent.set(remote, Date.now());' };
  expect(time.test(old.text) && send.test(old.text), 'the rule sees the old grace stamp').toBe(true);
  const hits = (await sourceLines('src/views')).filter(({ text }) => !isComment(text) && time.test(text) && send.test(text));
  expect(report(hits), 'a fight row\'s numbers have one writer, the fight (combat.js `send`); a player\'s sheet only joins a row, never overwrites one').toEqual([]);
});

test('only parseItem builds an item from outside data, and only parseMonster a monster', async () => {
  // An item had four readers with four sets of bounds (fixItem in save.ts, givenItem in protocol.ts, clean in
  // inventory.js, cleanItem in quests.js), and a monster two (clean in bestiary.js and the save repair), so the same item
  // held 999 or 9999 depending on how it arrived. Each kind now has one parser, run by every path.
  const names = 'clean|cleanItem|fixItem|givenItem|stripItem|cleanMonster|fixMonster';
  const defines = new RegExp(String.raw`\bfunction\s+(${names})\s*\(|\b(const|let)\s+(${names})\s*=\s*(\(|\w+\s*=>|function\b)`);
  const old: Line[] = [
    { file: 'src/views/inventory.js', line: 0, text: 'function clean(raw) {' },
    { file: 'src/views/quests.js', line: 0, text: '  const cleanItem = it => {' },
    { file: 'src/views/bestiary.js', line: 0, text: '  const clean = (m, id) => ({' },
  ];
  for (const line of old) expect(defines.test(line.text), `the rule sees ${line.text.trim()}`).toBe(true);
  const hits = (await sourceLines('src')).filter(line => !isComment(line.text) && defines.test(line.text));
  expect(report(hits), 'read an item with parseItem (src/core/registry/items.ts) and a monster with parseMonster (src/core/registry/monsters.ts); add a bound there, once').toEqual([]);
});

test('no view or edge module reads statuses from the rule overrides', async () => {
  // The GM's statuses were kept in rulesOverrides.conditions with a `custom: true` mark, beside the rule numbers, and the
  // rules editor saved anything under that key unchecked. They live in library.statuses now; the save moves old ones at load.
  const reads = /rulesOverrides\b[\w\s|{}()?.]*?\.conditions\b|\bov\(\)\.conditions\b/;
  const old: Line = { file: 'src/views/forge.js', line: 0, text: "const c = (store().get().rulesOverrides || {}).conditions; return c;" };
  expect(reads.test(old.text), 'the rule sees the old library read').toBe(true);
  const lines = [...await sourceLines('src/edge'), ...await sourceLines('src/views')];
  const hits = lines.filter(line => !isComment(line.text) && reads.test(line.text));
  expect(report(hits), 'read and write the GM\'s statuses in store.get().library.statuses; rules().conditions has them merged over the built-ins').toEqual([]);
});

// ── the fight's boundaries (milestone 2): the views draw and send, the fight's modules own every fight number ──

/** Each source file of `dir` with its whole text, for a rule that reads across lines. */
async function sourceTexts(dir: string): Promise<{ file: string; text: string }[]> {
  const names = (await readdir(`${ROOT}/${dir}`, { recursive: true })).filter(name => /\.(ts|js)$/.test(name)).sort();
  return Promise.all(names.map(async name => ({ file: `${dir}/${name}`, text: await Bun.file(`${ROOT}/${dir}/${name}`).text() })));
}

test('a view or core rolls nothing of its own: every die, every pick and every random draw comes from src/edge/roll.ts', async () => {
  // The old combat.js rolled initiative, the hit, the damage and each status tick with Math.random of its own, and a
  // player's card rolled again its own way, so one use rolled differently on two phones. Every die of a fight is rolled
  // by src/edge/roll.ts (a seeded source in tests) and the numbers go to core. Implicit audit row 86: the GM's roll
  // tables and the loot roll drew with Math.random in the view, where no test can seed them; they draw from roll.ts
  // (`pick`, `cryptoRandom`) too.
  const rolls = /\bMath\.random\b|\bcrypto\.getRandomValues\b/;
  const anId = /Math\.random\(\)\.toString\(36\)/g; // an element or editor id, not a roll
  const rolled = (line: Line) => !isComment(line.text) && rolls.test(line.text.replace(anId, ''));
  const old: Line[] = [
    { file: 'src/views/combat.js', line: 0, text: 'const d20 = 1 + Math.floor(Math.random() * 20), tie = Math.random();' },
    { file: 'src/views/gm.js', line: 0, text: '      const pickLine = list[Math.floor(Math.random() * list.length)];' },
  ];
  expect(old.map(rolled), 'the rule sees the old initiative roll and the old roll table').toEqual([true, true]);
  expect(rolled({ ...old[0]!, text: "const uid = 'mk' + Math.random().toString(36).slice(2, 7);" }), 'an id is not a roll').toBe(false);
  const hits = [...await sourceLines('src/views'), ...await sourceLines('src/core')].filter(rolled);
  expect(report(hits), 'draw from src/edge/roll.ts: a fight\'s dice with rollNeeds, rollOpenings, rollSettle or rollDice, a table\'s line with pick, any other draw from cryptoRandom.').toEqual([]);
});

test('a view computes no fight number: from the modules that work one out it imports only names, constructors and the dice a use needs', async () => {
  // The old views each kept a copy of a rule: combat.js its to-hit and AC, hunter.js its derived(), skills.js its MP cost
  // and cooldown, table.js its HP band, so one number came out differently on two screens. A view now asks core for what
  // it shows: a fight screen's numbers from src/core/combat/fight-view.ts, a sheet's from src/core/hunter/sheet.ts
  // (app.api.hunter.sheet), a room row's from the fight doc (fight-doc.ts).
  const mayImport: Record<string, readonly string[]> = {
    // a formula's text, read and printed; a typed roll's edge and its natural (the Dice view); why a formula cannot be a lasting change, in words (the status maker); an amount in words (`amountWords`, the maker's words line)
    'src/core/formula.ts': ['parseFormula', 'printFormula', 'withEdge', 'naturalOf', 'bareRefusal', 'amountWords'],
    'src/core/hunter/derive.ts': ['SHEET_LABELS'],
    'src/core/combat/resolve.ts': ['needs'], // which dice a use asks for, rolled in src/edge/roll.ts
    // TERRAIN and TERRAINS: the map maker paints a terrain by its character; whether a body may stand there is the parser's
    'src/core/combat/space.ts': ['place', 'tiles', 'percent', 'openGrid', 'TERRAIN', 'TERRAINS'],
    'src/core/combat/timeline.ts': ['tick', 'roundOf', 'roundsOf'],
    'src/core/stats.ts': ['STAT_KEYS', 'STAT_LABELS', 'STAT_SHORT', 'above'], // `above`: the rules reference draws the curve it explains
    'src/core/combat/effect-ops.ts': ['healsFully', 'reactionMayHold', 'OP_KINDS', 'describeStatus', 'freeStatusKey', 'landLine', 'opLines', 'opsOffered'],
    // the move an omen lands and the dice it asks for: the GM's Land button rolls them as any use's (`needs` above)
    'src/core/combat/fight-turn.ts': ['omenMove', 'omenNeeds'],
    'src/core/combat/fight-channel.ts': [],
  };
  const named = /\bimport\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g;
  const whole = /\bimport\s*(?:\*\s*as\s+\w+\s+from\s*|\(\s*)['"]([^'"]+)['"]/g; // `import * as` and `import(...)` take everything
  const banned = (file: string, text: string): string[] => [
    ...[...text.matchAll(named)].flatMap(m => {
      const from = join(file, '..', m[2]!), allowed = mayImport[from];
      if (!allowed) return [];
      return m[1]!.split(',').map(n => n.trim().split(/\s+as\s+/)[0]!).filter(n => n && !allowed.includes(n)).map(n => `${file}: ${n} from ${from}`);
    }),
    ...[...text.matchAll(whole)].map(m => join(file, '..', m[1]!)).filter(from => from in mayImport).map(from => `${file}: all of ${from}`),
  ];
  expect(banned('src/views/combat.js', "import { needs, resolve } from '../core/combat/resolve.ts';\nimport {\n  sheetOf,\n} from '../core/hunter/derive.ts';"), 'the rule sees the old view\'s own numbers')
    .toEqual(['src/views/combat.js: resolve from src/core/combat/resolve.ts', 'src/views/combat.js: sheetOf from src/core/hunter/derive.ts']);
  // A JSDoc type (`{import('...').Sheet}`) is in a comment and names a type, not a number.
  const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '');
  const hits = (await sourceTexts('src/views')).flatMap(({ file, text }) => banned(file, code(text)));
  expect(hits, 'ask core for the number (fight-view.ts, sheet.ts through app.api.hunter.sheet, the fight doc) and draw it. A name or constructor a view needs goes in mayImport here.').toEqual([]);
});

test('the map view imports no rule module but the scene\'s: it draws src/core/combat/map-view.ts and converts tiles to pixels', async () => {
  // the owner's map is a second view of the same fight: if map.js worked out a reach, a path or a legality itself, the map
  // and the list could disagree. What the map shows comes from the scene (map-view.ts); what a tap or a gesture does from
  // the map's machines (`choose` in map-view.ts, gesture.ts), and when it frames from its life on the page
  // (map-mount.ts); `place` makes a tile from a tap.
  const allowed: Record<string, readonly string[]> = {
    'src/core/combat/map-view.ts': ['hotbar', 'mapScene', 'NO_CHOICE', 'choose', 'freshUses', 'freshUseCues', 'logWords', 'tokenDepth', 'TOKEN_LABEL_BASE', 'TOKEN_LIFT_Z', 'tapTile', 'dropPlace', 'canDropAt', 'focusOnlyChange'],
    'src/core/combat/gesture.ts': ['IDLE', 'MAX_ZOOM', 'clampView', 'gesture', 'glideStart', 'glideStep', 'panBounds', 'panClampOf', 'zoomAbout'],
    'src/core/combat/map-mount.ts': ['BLANK', 'mapMount'],
    'src/core/combat/space.ts': ['place'],
  };
  const imports = (file: string, text: string): string[] => [...text.matchAll(/\bimport\s*(?:\{([^}]*)\}|\*\s*as\s+\w+)\s*from\s*['"]([^'"]+)['"]/g)].flatMap(m => {
    const from = join(file, '..', m[2]!);
    if (!from.startsWith('src/core/')) return [];
    const names = m[1] === undefined ? ['*'] : m[1].split(',').map(n => n.trim().split(/\s+as\s+/)[0]!).filter(Boolean);
    return names.filter(n => !(allowed[from] ?? []).includes(n)).map(n => `${file}: ${n} from ${from}`);
  });
  expect(imports('src/views/map.js', "import { dist } from '../core/combat/space.ts';\nimport * as R from '../core/combat/resolve.ts';"), 'the rule sees a rule imported by the map')
    .toEqual(['src/views/map.js: dist from src/core/combat/space.ts', 'src/views/map.js: * from src/core/combat/resolve.ts']);
  const text = await Bun.file(`${ROOT}/src/views/map.js`).text();
  expect(imports('src/views/map.js', text), 'ask the scene (map-view.ts) for it: a new thing the map draws is a field of MapScene').toEqual([]);
});

test('only the fight changes a combatant\'s place, shield, stagger, channel, threat or statuses', async () => {
  // The old fight kept a hunter's fight state in two homes (the row and the sheet) and combat.js patched a row in place
  // (`c.hp = ...`), so the GM's screen, the save and the room disagreed. A row now changes only in the fight's modules,
  // by a command the GM's send() in combat.js gives the reducer; core elsewhere makes new rows (rows.ts) but changes none.
  // A row's HP is its life's, which has a rule of its own below ("a row's life changes only in row-life.ts").
  const owners = /^src\/core\/combat\/(fight[\w-]*|resolve|charge|effect-ops|land|triggers)\.ts$/;
  const fields = 'place|shield|stagger|channel|threat|statuses';
  const assign = new RegExp(String.raw`(\w+)\.(${fields})(\s*([-+*/]?=(?![=>])|\+\+|--|\|\|=|\?\?=)|(\.\w+)*\.(push|splice|sort|unshift|pop|shift|reverse)\()`, 'g');
  const copy = new RegExp(String.raw`\{\s*\.\.\.[^,{}]+,[^{}]*\b(${fields})\s*:`);
  // Not a combatant: a shadow a hunter's repair fixes (`x`, src/core/hunter/hunter.ts; shadows.js's `s`, permitted after it stopped writing one, is gone), the GM's status library (`library.statuses`, and its copies in library.ts), a room
  // payload or doc row that protocol.ts reads, a saved shadow healed by src/core/hunter/shadows.ts, and the statuses of a
  // reward given (src/core/hunter/grant.ts), which are a sheet's, never a row's; and the battle map's bodies (map-view.ts
  // `MapBody`, a view the scene draws from a row or the doc) set on a tile the free walk could end on, to ask what an
  // ability reaches from there (`endsFor`, `reachFocus`), never a row.
  const notRows: Record<string, string[]> = { 'src/core/hunter/hunter.ts': ['x'] };
  const notCopies = ['src/core/protocol.ts', 'src/core/library.ts', 'src/core/hunter/shadows.ts', 'src/core/hunter/grant.ts', 'src/core/combat/map-view.ts'];
  const writes = (line: Line) => [...line.text.matchAll(assign)].some(m => m[1] !== 'library' && !(notRows[line.file] ?? []).includes(m[1]!))
    || (!notCopies.includes(line.file) && copy.test(line.text));
  const old: Line[] = [
    { file: 'src/views/combat.js', line: 0, text: 'c.statuses.push({ key, rounds });' },
    { file: 'src/views/table.js', line: 0, text: 'rows = rows.map(r => r.id === id ? { ...r, place: to } : r);' },
  ];
  for (const line of old) expect(writes(line), `the rule sees ${line.text}`).toBe(true);
  const hits = (await sourceLines('src')).filter(line => !owners.test(line.file) && !isComment(line.text) && writes(line));
  expect(report(hits), 'a combatant changes only in src/core/combat/fight.ts and the rule modules it calls (resolve.ts, charge.ts, effect-ops.ts, fight-turn.ts, fight-channel.ts, and the kits\' land.ts and triggers.ts). Send a command (adjust, status, move, act) through send() in combat.js.').toEqual([]);
});

test('what a fight row\'s sheet hears is read once a command, by reduce: only sheetBacks makes a vitals, sendRemote, shadowHp or sendRemoteShadow', async () => {
  // Each step once called the write-back itself (`consequences`, a GM's edit in setup, a join), so a path that changed a
  // row and skipped it left the sheet behind: a turn reaction's mana and fatigue reached neither the hunter's sheet nor
  // the player's phone (BUG-rules-5). `reduce` now reads it from the fight the command found and the one it left.
  const maker = 'src/core/combat/fight-turn.ts', caller = 'src/core/combat/fight.ts';
  const builds = /\{\s*type:\s*'(vitals|sendRemote|shadowHp|sendRemoteShadow)'/, calls = /\bsheetBacks\s*\(/;
  const lines = (await sourceLines('src')).filter(line => !isComment(line.text));
  const built = lines.filter(line => builds.test(line.text));
  expect(built.length, 'the rule sees the write-backs sheetBacks makes').toBeGreaterThan(0);
  expect(report(built.filter(line => line.file !== maker)), 'a write-back to a sheet is made only in fight-turn.ts, by sheetBacks, which reduce calls for every command. Change the row; reduce tells its sheet.').toEqual([]);
  const called = lines.filter(line => calls.test(line.text) && !/\bfunction sheetBacks\b/.test(line.text));
  expect(report(called.filter(line => line.file !== caller || !line.text.includes('sheetBacks(f, g, ctx)'))), 'only reduce in fight.ts calls sheetBacks, once a command, from the fight it found to the one it left.').toEqual([]);
  expect(called.length, 'reduce calls sheetBacks').toBe(1);
});

test('a row\'s life changes only in row-life.ts', async () => {
  // A hunter's life in a fight had two homes, the row's HP and the sheet's life, and each rule that changed HP ran its own
  // clamp, so a heal raised a dead hunter's row while its sheet stayed dead (docs/agent-handoff/audit/notes-dead-row.md).
  // A row now holds its life (`Body.life`), and `rowLifeAfter` in src/core/combat/row-life.ts is its one writer, through
  // the hunter's life machine or the foe table. rows.ts and fight-parse.ts make whole new rows, which this rule does not
  // see. A hunter's own life on its sheet (src/core/hunter) is the life machine's, written by vitals.ts.
  const mayWrite = ['src/core/combat/row-life.ts'];
  // Not a row: a played row's end (`RowEnd`), whose `life` is the state the fight left it in, up or dead.
  const notRows: Record<string, string> = { 'src/core/combat/odds.ts': "life: isUp(r) ? 'up' : 'dead'" };
  // Not a row either: the fight doc's row (fight-doc.ts `docRow` makes it from a row, protocol.ts `fightRow` reads it off
  // the wire), whose `life` is a copy of the row's life's state for the players' table to read, never written back.
  const docRows = ['src/core/combat/fight-doc.ts', 'src/core/protocol.ts'];
  const assign = /[\w$)\]!]\.life\s*(?:[-+*/]?=(?![=>])|\?\?=|\|\|=)/;
  const copy = /\{\s*\.\.\.[^,{}]+,[^{}]*(?<![.\w$])life\s*[:,}]/;
  const writes = (text: string) => assign.test(text) || copy.test(text);
  for (const text of ['const row = { ...u, hp: 3, life: { at: \'up\', hp: 10 } };', 'r.life = { at: \'dead\' };', 'd.fight.rows[0]!.life = up;', 'return { ...b, mana, life };']) {
    expect(writes(text), `the rule sees ${text}`).toBe(true);
  }
  expect(writes('const told = { ...was, at: r.life.at };'), 'a read of a life is no write').toBe(false);
  const all = (await sourceLines('src')).filter(line => !line.file.startsWith('src/core/hunter/') && !isComment(line.text) && writes(line.text));
  const permitted = (line: Line) => mayWrite.includes(line.file) || docRows.includes(line.file) || (notRows[line.file] !== undefined && line.text.includes(notRows[line.file]!));
  expect([...mayWrite, ...docRows, ...Object.keys(notRows)].filter(f => !all.some(l => l.file === f && permitted(l))), 'a permit that permits nothing leaves the list').toEqual([]);
  expect(report(all.filter(line => !permitted(line))), 'a row\'s life changes only through rowLifeAfter (src/core/combat/row-life.ts), so no heal, hit or edit goes around the life machine. Call it with the life event, or send the fight\'s `revive` or `adjust` command.').toEqual([]);
});

test('only withThreat in src/core/combat/effect-ops.ts writes a fight row\'s threat table', async () => {
  // A row holds a threat table only by its kind (a monster, a foe's summon; `OWN` in fight-parse.ts, U4): `withThreat`
  // is the one writer, and it leaves a row of another kind as it is. The fight's own rule (above) keeps threat in the
  // fight's modules; this one keeps it in that function, so no rule writes a table onto a hunter's or a shadow's row.
  // rows.ts and fight-parse.ts make whole new rows, which this rule does not see.
  const owners = ['src/core/combat/effect-ops.ts'];
  const assign = /[\w$)\]!]\.threat(\[[^\]]*\])?\s*(?:[-+*/]?=(?![=>])|\?\?=|\|\|=|\+\+|--)/;
  const copy = /\{\s*\.\.\.[^,{}]+,[^{}]*(?<![.\w$])threat\s*[:,}]/;
  const writes = (text: string) => assign.test(text) || copy.test(text);
  for (const text of ['b.threat[from] = (b.threat[from] ?? 0) + amount;', 'return { ...t, threat: { ...t.threat, [from]: n } };']) expect(writes(text), `the rule sees ${text}`).toBe(true);
  expect(writes('const top = r.threat && Object.keys(r.threat)[0];'), 'and not a read').toBe(false);
  const hits = (await sourceLines('src')).filter(line => !owners.includes(line.file) && !isComment(line.text) && writes(line.text));
  expect(report(hits), 'change a row\'s threat table with withThreat(row, change) (src/core/combat/effect-ops.ts), which writes it only on a row whose kind holds one').toEqual([]);
});

test('only withMoved and resetMoved in src/core/combat/effect-ops.ts write a fight row\'s movement bank', async () => {
  // Only a hunter row keeps a per-turn movement bank (`HunterOwn.moved`, SMX-rules-8): `withMoved` and `resetMoved` are
  // the only writers and leave monsters, shadows, and summons untouched. fight-parse.ts builds whole rows from stored data.
  const owners = ['src/core/combat/effect-ops.ts', 'src/core/combat/fight-parse.ts'];
  const assign = /[\w$)\]!]\.moved\s*(?:[-+*/]?=(?![=>])|\?\?=|\|\|=|\+\+|--)/;
  const copy = /\{\s*\.\.\.[^,{}]+,[^{}]*(?<![.\w$])moved\s*[:,}]/;
  const writes = (text: string) => assign.test(text) || copy.test(text);
  for (const text of ['b.moved = (b.moved ?? 0) + steps;', 'return { ...t, moved: steps };', 'return { ...b, moved };']) expect(writes(text), `the rule sees ${text}`).toBe(true);
  expect(writes('const left = Math.max(0, Math.floor(b.sheet.move) - (b.moved ?? 0));'), 'and not a read').toBe(false);
  expect(writes("return { at: 'landed', moved: true };"), 'and not a shove state').toBe(false);
  const hits = (await sourceLines('src')).filter(line => !owners.includes(line.file) && !isComment(line.text) && writes(line.text));
  expect(report(hits), 'change a row\'s movement bank only with withMoved(row, steps) or resetMoved(row) (src/core/combat/effect-ops.ts)').toEqual([]);
});

test('a mythic\'s standing has one writer', async () => {
  // A mythic row's place in its script (`Body.mythic`, notes-11-keystones.md design B.3) moves only by its machine, so no
  // rule can skip a phase, stand a second omen or move a clock its table does not name. src/core/combat/mythic.ts is the
  // one writer: `mythicStep` moves a standing, `mythicStart` makes a new row's (rows.ts) and `mythicJoined` moves a
  // joining row's clock (fight.ts `joined`). Elsewhere a row's `mythic` is null or one of those two's answer. fight-parse.ts
  // reads a stored standing field by field (shorthand), which this rule does not see.
  const owner = 'src/core/combat/mythic.ts';
  const assign = /[\w$)\]!]\.mythic(\.\w+)?\s*(?:[-+*/]?=(?![=>])|\?\?=|\|\|=|\+\+|--)/;
  const built = /(?<!readonly\s+)\bat:\s*'(calm|omen|faltering)'/;
  const put = /(?<![.\w$'"-])mythic\s*:(?!\s*(null\b|(mythicStart|mythicJoined)\())/;
  const copy = /\{\s*\.\.\.[^,{}]+,[^{}]*(?<![.\w$'"-])mythic\s*:/;
  const isType = /\breadonly\s+mythic\s*\??:/;
  // A row is built and copied only in src/core (a view sends commands), and a key `mythic` elsewhere names a kind or a rarity.
  const writes = (line: Line) => assign.test(line.text) || built.test(line.text) || copy.test(line.text)
    || (line.file.startsWith('src/core/combat/') && put.test(line.text) && !isType.test(line.text));
  const at = (text: string): Line => ({ file: 'src/core/combat/fight.ts', line: 0, text });
  for (const text of ['return { ...b, mythic: next };', 'b.mythic = s;', "const s = { at: 'omen', script, phase, beat, since, omen, aim, hpAt };", 'mythic: { ...nr.mythic, since: now },']) {
    expect(writes(at(text)), `the rule sees ${text}`).toBe(true);
  }
  for (const text of ['mythic: null,', 'mythic: mythicStart(script, now),', 'const g = r.mythic && gateOf(r);', "type Calm = Extract<MythicStanding, { readonly at: 'calm' }>;"]) {
    expect(writes(at(text)), `and not ${text}`).toBe(false);
  }
  const hits = (await sourceLines('src')).filter(line => line.file !== owner && !isComment(line.text) && writes(line));
  expect(report(hits), 'a mythic\'s standing changes only in src/core/combat/mythic.ts: move it with mythicStep, make a new row\'s with mythicStart, move a joining row\'s clock with mythicJoined; a row of no mythic holds `mythic: null`').toEqual([]);
});

test('only the fight\'s fudge command writes a fight\'s fudge', async () => {
  // The GM's hidden weight on the fight's dice (docs/agent-handoff/features/notes-8-fudge.md section 2) is one piece of
  // state with one writer: `fudgeStep` in src/core/combat/fudge.ts, which fight.ts calls for the `fudge` command, for a
  // row that leaves (the GM's remove, or a summon that fades: `unweighed`) and for the forces a command's dice read (`spent`). A second writer could set a weight no command
  // sent, or carry one past the fight's end, where `Ended` holds none. fight-parse.ts makes whole new fights, which this rule does not see.
  const owner = 'src/core/combat/fudge.ts', caller = 'src/core/combat/fight.ts';
  const copy = /\{\s*\.\.\.[^,{}]+,[^{}]*(?<![.\w$])fudge\s*[:,}]/;
  const assign = /[\w$)\]!]\.fudge(\.(sides|rows|forced))?(\[[^\]]*\])?\s*(?:[-+*/]?=(?![=>])|\?\?=|\|\|=|\+\+|--)/;
  const spread = /\.\.\.[\w$.!]*\.fudge\b/;
  const writes = (text: string) => copy.test(text) || assign.test(text) || spread.test(text);
  for (const text of ['return { ...f, fudge: { ...f.fudge, rows: {} } };', 'f.fudge = NO_FUDGE;', 'fight.fudge.rows[id] = 2;', 'const g = { ...f, rows, fudge };']) {
    expect(writes(text), `the rule sees ${text}`).toBe(true);
  }
  expect(writes('const w = f.fudge.rows[id] ?? 0;'), 'a read of a fudge is no write').toBe(false);
  const lines = (await sourceLines('src')).filter(line => !isComment(line.text));
  const hits = lines.filter(line => line.file !== owner && writes(line.text));
  const permitted = (line: Line) => line.file === caller && /(?<![.\w$])fudge:\s*fudgeStep\(/.test(line.text);
  expect(hits.filter(permitted).length, 'the rule sees the fudge command\'s write, a leaving row\'s, a faded summon\'s and the spent forces\'').toBe(4);
  expect(report(hits.filter(line => !permitted(line))), 'a fight\'s fudge changes only as `fudge: fudgeStep(f.fudge, event)` in src/core/combat/fight.ts. Send the GM\'s `fudge` command through send() in combat.js.').toEqual([]);
  const calls = lines.filter(line => /\bfudgeStep\s*\(/.test(line.text) && line.file !== owner);
  expect(report(calls.filter(line => line.file !== caller)), 'only fight.ts calls fudgeStep').toEqual([]);
});

test('nothing a player\'s phone receives in a fight names the fight\'s fudge', async () => {
  // The GM's weight on a fight's dice stays on the GM's phone (docs/agent-handoff/features/notes-8-fudge.md section 3):
  // a player's phone gets the fight as the doc (fight-doc.ts, read back by protocol.ts), the room's messages and their
  // sync (protocol.ts, sync.ts), and draws it with table.js and uses.js. None of them may name the fudge, so nothing can
  // carry a weight, a force or a word about one to a player's screen. The table weight outside a fight is named
  // `weight`, never `fudge`, so this rule stays one word.
  const RECEIVED = ['src/core/combat/fight-doc.ts', 'src/core/protocol.ts', 'src/edge/sync.ts', 'src/views/table.js', 'src/views/uses.js'];
  const names = (text: string) => /fudge/i.test(text);
  expect(names('const w = f.fudge.rows[id];') && names('// the Fudge block'), 'the rule sees a fudge in code and in words').toBe(true);
  const lines: Line[] = [];
  for (const file of RECEIVED) (await Bun.file(`${ROOT}/${file}`).text()).split('\n').forEach((text, i) => lines.push({ file, line: i + 1, text }));
  expect(lines.length, 'every file the rule reads is there').toBeGreaterThan(RECEIVED.length);
  expect(report(lines.filter(line => names(line.text))), 'what a player\'s phone receives carries outcomes only: read the fudge in src/core/combat/fudge.ts on the GM\'s phone (the draws), never in the doc, a room message or a player\'s view').toEqual([]);
});

test('nothing a player\'s phone receives in a fight names an NPC\'s play skill, GM-only NPC state, or GM auto-play switches', async () => {
  // An NPC's play skill (`row.npc`, `npcSkill`, `setNpcSkill`), GM notes, `library.npcs`, and the GM's `npcAuto` /
  // `monsterAuto` / `autoPlay` switches stay on the GM's phone (npc-final.md section 2): a player's phone gets the fight
  // as the doc (fight-doc.ts, read back by protocol.ts), the room's messages and their sync (protocol.ts, sync.ts), and
  // draws it with table.js and uses.js. None of them may read or carry the NPC skill, GM-only NPC state, or auto-play state.
  const RECEIVED = ['src/core/combat/fight-doc.ts', 'src/core/protocol.ts', 'src/edge/sync.ts', 'src/views/table.js', 'src/views/uses.js'];
  const names = (text: string) => /npc|monsterAuto|autoPlay/i.test(text);
  for (const bad of ['const s = b.npc?.skill;', 'const { npc } = b;', "b['npc']", 'const list = npcs;', 'return { ...row, npc: { skill: 3 } };', 'if (r.npc) out.npcSkill = r.npc.skill;', 'NPC_SKILL_INFO[3]', "type: 'setNpcSkill'", 'store.device("npcAuto")', 'store.device("monsterAuto")', 'autoPlayDue(f, mode, guards)', 'save.library.npcs', 'How well this NPC plays']) {
    expect(names(bad), `the rule sees ${bad}`).toBe(true);
  }
  expect(names('const skills = h.skills;'), 'hunter skills are not NPC play skill').toBe(false);
  const lines: Line[] = [];
  for (const file of RECEIVED) (await Bun.file(`${ROOT}/${file}`).text()).split('\n').forEach((text, i) => lines.push({ file, line: i + 1, text }));
  expect(lines.length, 'every file the rule reads is there').toBeGreaterThan(RECEIVED.length);
  expect(report(lines.filter(line => !isComment(line.text) && names(line.text))), 'NPC play skill, GM-only NPC state, and GM auto-play switches stay on the GM\'s phone: never name or read them in the fight doc, room protocol, sync, or player fight views').toEqual([]);
});

test('policy.ts never reads fudge and fudge.ts never reads row.npc', async () => {
  // NPC skill modulation and hidden fight fudge stay strictly independent (npc-final.md section 3):
  // policy.ts chooses moves without looking at f.fudge, and fudge.ts weighs dice without looking at row.npc.
  const policyLines = (await Bun.file(`${ROOT}/src/core/combat/policy.ts`).text()).split('\n')
    .map((text, i) => ({ file: 'src/core/combat/policy.ts', line: i + 1, text }))
    .filter(l => !isComment(l.text) && /\bfudge\b/i.test(l.text));
  const fudgeLines = (await Bun.file(`${ROOT}/src/core/combat/fudge.ts`).text()).split('\n')
    .map((text, i) => ({ file: 'src/core/combat/fudge.ts', line: i + 1, text }))
    .filter(l => !isComment(l.text) && /\.npc\b|\bnpcSkill\b/i.test(l.text));
  expect(report(policyLines), 'policy.ts must never read f.fudge').toEqual([]);
  expect(report(fudgeLines), 'fudge.ts must never read row.npc').toEqual([]);
});

test('nothing imports a module deleted with the old fight', async () => {
  // Milestone 2 deleted the old fight whole, so nothing was left beside the new one. Each entry says where its job went.
  const DELETED: Record<string, string> = {
    'src/core/combat/encounter.ts': 'src/core/combat/fight.ts',
    'src/core/combat/encounter-types.ts': 'src/core/combat/fight-types.ts',
    'src/core/combat/encounter-parse.ts': 'src/core/combat/fight-parse.ts',
    'src/core/combat/use.ts': 'a use is the fight\'s act or a player\'s cast; its Outcome is in ability-types.ts',
    'src/core/combat/status.ts': 'src/core/combat/effect-ops.ts',
    'src/core/combat/ability.ts': 'typed abilities: ability-types.ts, registry/ability-kinds.ts, registry/abilities.ts',
    'scripts/charts/fight2.ts': 'scripts/charts/fight.ts',
    'tests/models/fight2-play.ts': 'tests/models/fight-play.ts',
  };
  for (const file of Object.keys(DELETED)) expect([file, await Bun.file(`${ROOT}/${file}`).exists()]).toEqual([file, false]);
  const bare = (p: string) => p.replace(/\.(ts|js)$/, '');
  const gone = new Map(Object.keys(DELETED).map(file => [bare(file), file]));
  const spec = /\b(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g;
  const imports = (line: Line): string[] => [...line.text.matchAll(spec)].map(m => gone.get(bare(join(line.file, '..', m[1]!)))).filter((f): f is string => !!f);
  expect(imports({ file: 'tests/x.test.ts', line: 0, text: "import { reduce } from '../src/core/combat/encounter.ts';" }), 'the rule sees an old import').toEqual(['src/core/combat/encounter.ts']);
  // This file names the deleted paths as data, not as imports.
  const lines = [...await sourceLines('src'), ...await sourceLines('scripts'), ...await sourceLines('tests')].filter(l => l.file !== 'tests/lint.test.ts');
  (await Bun.file(`${ROOT}/server.ts`).text()).split('\n').forEach((text, i) => lines.push({ file: 'server.ts', line: i + 1, text }));
  const hits = lines.filter(line => !isComment(line.text) && imports(line).length);
  expect(report(hits).map((h, i) => `${h} (now ${DELETED[imports(hits[i]!)[0]!]})`), 'import what replaced it, named after each hit').toEqual([]);
});

test('no balance number is a literal in the fight\'s rule modules: it is a rule in RULES.fight', async () => {
  // Every number of the fight was tuned on paper and in the simulation (design section 6, tests/fight-sim.test.ts), and a
  // GM may type over any of them. A number written into the code is one the sim, the paper tables and the GM cannot see.
  // The modules: the fight (fight*.ts), what one use does (resolve.ts), statuses (effect-ops.ts), places (space.ts) and
  // the sheet (derive.ts, sheet.ts). fight-parse.ts is left out: its numbers bound outside data (a name's length, a
  // stat's range) and decide no fight. timeline.ts reads a d20 it calls `roll`, and rows.ts letters a pack A to Z.
  const ruled = /^src\/core\/(combat\/(fight[\w-]*|resolve|effect-ops|space)|hunter\/(derive|sheet))\.ts$/;
  const cap = /^\s*(export\s+)?const\s+[A-Z][A-Z0-9_]*\s*[:=]/; // a named cap of data, which its name and comment explain
  const notBalance = new Set(['0', '1', '2', '100']); // nothing, one, a half or a pair, a percent
  const literal = /(?<![\w.$#])(?<!\w-)\d+(?:\.\d+)?(?:e\d+)?(?!\w)/g;
  const numbers = (text: string): string[] => {
    let t = text.replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g, "''").replace(/\s\/\/.*$/, '');
    t = t.replace(/\*\s*10\)\s*\/\s*10\b/g, ''); // rounded to one decimal place
    if (/\bd20\b/.test(t)) t = t.replace(/\b20\b/g, ''); // a d20's faces
    return [...t.matchAll(literal)].map(m => m[0]).filter(n => !notBalance.has(n));
  };
  expect(numbers('t *= 0.9; const bar = { fill: 0, max: hit * 4 }; // 4 hits'), 'the rule sees a decay and a bar written in').toEqual(['0.9', '4']);
  expect(numbers('const share = clamp((d20 + edge) / 20, 0, 1), left = Math.round(n / R.fight.round * 10) / 10;'), 'a d20 and one decimal are not balance').toEqual([]);
  const lines = (await sourceLines('src/core')).filter(l => ruled.test(l.file) && l.file !== 'src/core/combat/fight-parse.ts');
  expect(new Set(lines.map(l => l.file)).size, 'the fight\'s rule modules are found').toBeGreaterThan(5);
  const hits = lines.filter(l => !isComment(l.text) && !cap.test(l.text) && numbers(l.text).length);
  expect(report(hits), 'put the number in RULES.fight (src/core/rules.ts) with its reason as a comment and its domain (whole(), real() or of()), and read it as R.fight.<name>. A cap on data that decides no fight is a named UPPER_CASE constant.').toEqual([]);
});

test('every rule number has its domain beside it in RULES, and its shipped value is inside it', () => {
  // A GM's override took any finite number: 0 XP a level sent a hunter to level 9999, a stat base of 0 made every sheet
  // not a number, dice of a billion sides ate the phone's memory (audit BUG-rules-1). overrides.ts now refuses a number
  // out of its rule's domain, so a rule declared as a bare number would take any override again.
  const numbers = ruleNumbers();
  expect(numbers.length, 'the walk finds the rule numbers').toBeGreaterThan(300);
  expect(numbers.filter(n => !domainOf(n.path)).map(n => n.path), 'declare the rule in src/core/rules.ts with whole(value, least, most, why), real(...) or of(value, a shared domain)').toEqual([]);
  const outside = numbers.filter(n => { const d = domainOf(n.path)!; return ![n.value].flat().every(x => inDomain(x, d)) || d.least > d.most || !d.why.trim(); });
  expect(outside.map(n => [n.path, n.value, domainOf(n.path)]), 'a shipped number inside its domain, least at most most, and a why').toEqual([]);
});

test('every top-level key of RULES has an owner in RULE_OWNER, and the room rules doc carries only table-owned overrides', () => {
  // Fable R1 (fun-100x-cross-review.md): rules reach players through one path (`RoomRules = { ov }`, validated by
  // `parseOverrides` + `isTableOverrides`). Every top-level key of RULES must declare its owner in RULE_OWNER (`table`,
  // `gm`, or `phone`), and gm/phone keys must never travel in the room doc.
  const ruleKeys = Object.keys(RULES).sort();
  const ownerKeys = Object.keys(RULE_OWNER).sort();
  expect(ownerKeys, 'RULE_OWNER must cover every top-level key of RULES and no stale keys').toEqual(ruleKeys);
  const validOwners = new Set(['table', 'gm', 'phone']);
  for (const k of ownerKeys) expect(validOwners.has(RULE_OWNER[k as keyof Rules]), `${k} has a valid owner`).toBe(true);
  // gm and phone keys are stripped by roomRulesOf and refused by DOCS.rules
  const gmAndPhone: Record<string, unknown> = {
    gmTables: { loot: ['x'] },
    gateNames: ['Custom Gate'],
    titles: [{ key: 'secret', name: 'Secret', gmOnly: true }],
    itemBudget: { share: 1 },
    titleBudget: { E: 2 },
    logCap: 50,
    rollCap: 10,
    backupCap: 2,
    rarities: { rare: { color: '#112233' } },
  };
  expect(roomRulesOf(gmAndPhone), 'gm and phone overrides produce an empty room doc').toEqual({ ov: {} });
  for (const [k, v] of Object.entries(gmAndPhone)) {
    expect(DOCS.rules({ ov: { [k]: v } }), `DOCS.rules refuses non-table key ${k}`).toBeNull();
  }
  // A table-owned rule not previously in the hand list (pointsPerLevel) travels end-to-end
  const wire = WIRES.rules(roomRulesOf({ pointsPerLevel: 5 }));
  const parsed = DOCS.rules(JSON.parse(JSON.stringify(wire)));
  expect(parsed).toEqual({ ov: { pointsPerLevel: 5 } });
  expect(withRoomRules(RULES, parsed).pointsPerLevel).toBe(5);
});

// ── motion (src/views/motion.ts and the Motion block of public/app.css) ──
// Before the motion system each screen timed its own: a bar's width over 450 ms, a button's `transition: all` over 150,
// a window's title typed on with clip-path, a warning glitched with a filter, a broken gate pulsed its box-shadow forever.
// Some animated layout (a frame per change on a slow phone) and no two agreed on a time.

const appCss = (await Bun.file(`${ROOT}/public/app.css`).text()).split('\n').map((text, i): Line => ({ file: 'public/app.css', line: i + 1, text }));
/** The CSS and JS a page runs: public/app.css, and every view and edge file (module CSS is a string in them). */
const styledSources = async (): Promise<Line[]> => [...appCss, ...await sourceLines('src/views'), ...await sourceLines('src/edge')];
/** A line of public/app.css inside the Motion block, which motion.ts owns. */
const inMotionBlock = (line: Line): boolean => {
  const start = appCss.findIndex(l => l.text.startsWith('/* ── Motion:')), end = appCss.findIndex(l => l.text.startsWith('/* ── end of Motion'));
  return line.file === 'public/app.css' && start >= 0 && end > start && line.line > start && line.line <= end + 1;
};
/** Each `transition…` or `animation…` declaration (CSS `prop: value` or JS `.prop = value` / `prop: 'value'`) on a line. */
const declarations = (text: string, prop: 'transition' | 'animation'): { name: string; value: string }[] =>
  [...text.matchAll(new RegExp(`(?<![\\w-])(${prop}(?:-[a-z]+)?)\\s*(?::|=(?!=))\\s*['"\`]?([^;}'"\`]*)`, 'gi'))].map(m => ({ name: m[1]!, value: m[2]! }));
const literalTime = /(?<![\w.-])(?:\d*\.\d+|[1-9]\d*)m?s\b/;

test('no transition or animation is timed by a literal: only the motion tokens (--t-fast, --t-base, --t-slow)', async () => {
  const timed = (text: string) => (['transition', 'animation'] as const).some(p => declarations(text, p).some(d => literalTime.test(d.value)));
  expect(timed('button{transition:all .15s ease}') && timed('.x{animation:pulse 2.4s infinite}') && timed("el.style.transition = 'opacity 200ms'"), 'the rule sees a literal time').toBe(true);
  expect(timed('b{transition:transform var(--t-fast) var(--ease-arrive)}') || timed('a:active{transition-duration:0s}') || timed('import { transition } from x'), 'a token, a zero or a name is not a literal time').toBe(false);
  const hits = (await styledSources()).filter(l => !isComment(l.text) && timed(l.text));
  expect(report(hits), 'a time is a token on :root in public/app.css (--t-fast, --t-base, --t-slow), so every motion of the app agrees. Use a move from src/views/motion.ts, or var(--t-…) in CSS.').toEqual([]);
});

test('no @keyframes and no .animate( outside src/views/motion.ts and the Motion block of public/app.css', async () => {
  const draws = /@keyframes\b|\.animate\s*\(/;
  const owner = (l: Line) => l.file === 'src/views/motion.ts' || inMotionBlock(l);
  const lines = await styledSources();
  expect(lines.some(l => owner(l) && l.file === 'public/app.css' && /@keyframes/.test(l.text)), 'the Motion block is found').toBe(true);
  const hits = lines.filter(l => !owner(l) && !isComment(l.text) && draws.test(l.text));
  expect(report(hits), 'a move is a function in src/views/motion.ts (or a class in the Motion block it owns), so takeover and reduced motion hold for it. Call the move; add one there if none fits.').toEqual([]);
});

test('a transition moves only transform or opacity, never layout or paint (width, height, top, margin, box-shadow, all)', async () => {
  const allowed = new Set(['transform', 'opacity']);
  const moved = (value: string): string[] => value.split(',').map(part => part.trim().split(/\s+/)[0] ?? '').filter(Boolean);
  const bad = (text: string): string[] => declarations(text, 'transition').flatMap(d => {
    if (/^transition-(duration|delay|timing-function|behavior)$/i.test(d.name) || /^(none|inherit|initial|unset)$/.test(d.value.replace('!important', '').trim())) return [];
    const props = moved(d.value);
    return props.filter(p => !allowed.has(p.toLowerCase())).concat(props.length ? [] : ['all']);
  });
  expect(bad('.bar>i{transition:width .45s ease}'), 'the rule sees a width').toEqual(['width']);
  expect(bad('button{transition:all var(--t-fast)}'), 'the rule sees all').toEqual(['all']);
  expect(bad('b{transition:transform var(--t-fast),opacity var(--t-base)}'), 'transform and opacity pass').toEqual([]);
  const hits = (await styledSources()).filter(l => !isComment(l.text) && bad(l.text).length);
  expect(report(hits), 'width, height, top, left, margin, padding and box-shadow run layout or paint on every frame, and drop frames on a slow phone. Move it with transform (a bar is fillTo, scaleX) or opacity, through src/views/motion.ts.').toEqual([]);
});

test('src/core and src/edge do not import src/views/motion.ts: motion is a view concern', async () => {
  const imports = /\b(from|import)\b.*['"][^'"]*views\/motion(\.ts)?['"]/;
  const hits = [...await sourceLines('src/core'), ...await sourceLines('src/edge')].filter(l => imports.test(l.text));
  expect(report(hits), 'a fight or a link knows nothing of how a change is shown. Emit the effect or event; the view that draws it calls the move.').toEqual([]);
});

test('a hunter\'s HP, mana, fatigue, life and statuses are written only inside a call of vitalsEdit in hunter.js, which sends them to the fight\'s row while there is one', async () => {
  // In a fight the row holds them and the fight's next `vitals` writes the row over the sheet. A reward's status, a
  // level-up's refill and Revive each wrote the sheet beside a running fight and were lost or undone (notes-m2-vitals.md).
  // `vitalsEdit` asks `fightOf` where they live and sends the change to the row (`combat.adjust`, `combat.status`), refuses
  // it on a player's phone in the GM's fight, or writes the sheet; a grant's go through `grantWrite`. The fight's own write-back is
  // core's (src/core/combat/fight-save.ts); `lifeEvent` and `fit` are the helpers vitalsEdit's callers name.
  const call = /(?<![.\w$])(hit|lifeAfter|changeMana|setMana|setFatigue|changeFatigue|refill|rest|restOf|fitMaxima|lifeEvent|addC|delC)\(/g;
  const methodDef = /^\s*\w+\((?:[^()]|\([^()]*\))*\)\s*\{/; // `rest(kind, hid = store.active().id) {`: an API member's own name, not a call
  const statusWrite = /(?<![.\w$])addSheetStatus\(|\.conditions\s*(=(?![=>])|\.(push|splice|unshift|pop|shift)\()/;
  const owner = 'src/views/hunter.js';
  /** From each match to the bracket that closes the bracket it ends on. */
  const spans = (text: string, re: RegExp): [number, number][] => [...text.matchAll(re)].map(m => {
    let i = m.index! + m[0].length - 1, depth = 0;
    for (; i < text.length; i++) {
      const c = text[i]!;
      if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c) && --depth === 0) break;
    }
    return [m.index!, i];
  });
  const lineOf = (text: string, at: number) => text.slice(text.lastIndexOf('\n', at - 1) + 1, text.indexOf('\n', at) === -1 ? undefined : text.indexOf('\n', at));
  const allowedIn = (text: string): [number, number][] => [
    ...spans(text, /(?<![.\w$])(vitalsEdit|handEdit)\(/g),
    ...[...text.matchAll(/^ {2}const (lifeEvent|fit) = .*$/gm)].map((m): [number, number] => [m.index!, m.index! + m[0].length]),
  ];
  const isMethodDef = (text: string, at: number) => {
    const start = text.lastIndexOf('\n', at - 1) + 1;
    return /^\s*$/.test(text.slice(start, at)) && methodDef.test(lineOf(text, at));
  };
  const outside = (text: string) => {
    const allowed = allowedIn(text);
    return [...text.matchAll(call)].filter(m => !allowed.some(([a, b]) => m.index! >= a && m.index! < b) && !isMethodDef(text, m.index!))
      .map(m => text.slice(0, m.index!).split('\n').length);
  };
  const old = "    addCondition(hid, status) { let r = false; store.update(() => { const h = store.hunter(hid); if (h) r = addC(h, status); }, 'condition'); return r; },";
  expect(outside(old), 'the rule sees a sheet write beside vitalsEdit').toEqual([1]);
  expect(outside("    addCondition(hid, status) { return vitalsEdit(hid, 'condition', h => addC(h, status), cid => statusToRow(cid, status)); },"), 'and lets one inside it pass').toEqual([]);
  const text = await Bun.file(`${ROOT}/${owner}`).text();
  expect(allowedIn(text).length, 'the calls of vitalsEdit in hunter.js are found').toBeGreaterThan(8);
  const lines = [...await sourceLines('src/views'), ...await sourceLines('src/edge')];
  const others = lines.filter(l => l.file !== owner && !isComment(l.text) && ([...l.text.matchAll(call)].length > 0 || statusWrite.test(l.text)));
  const inHunter = outside(text).map(n => `${owner}:${n}: ${text.split('\n')[n - 1]!.trim().slice(0, 120)}`);
  expect([...report(others), ...inHunter], 'write a hunter\'s HP, mana, fatigue, life or statuses through app.api.hunter (damage, heal, changeMana, changeFatigue, life, refill, rest, addCondition, removeCondition); in hunter.js, inside a call of vitalsEdit, which asks fightOf where they live.').toEqual([]);
});

test('a view writes the save only through store.apply, with a step from core', async () => {
  // the owner: "Ok everything must be explicit. Everything." A rule written inside a view's update callback had no name,
  // no test and no undo: a stat point raised then lowered did not come back (ab79803). A view now asks a pure core
  // function for the next save (src/core/save-step.ts) and hands it to `store.apply(reason, step)`; it does not call
  // `store.update` or change anything it read from the store. The lists below are the views not yet converted, with
  // their count of writes; a list shrinks as its views are converted, and an entry must match its file exactly.
  const helperA: Record<string, number> = {};
  const helperB: Record<string, number> = {};
  const draft = String.raw`(?<![.\w$])(h|hunter|save|draft)`;
  const write = new RegExp([
    String.raw`\b(app\.)?store\.update\(`,
    String.raw`${draft}\.[\w$.\[\]'"]*?\s*([-+*/]?=(?![=>])|\+\+|--)`,
    String.raw`${draft}\.[\w$.]+\.(push|splice|pop|shift|unshift|sort)\(`,
    String.raw`\bdelete\s+(h|hunter|save|draft)\.`,
  ].join('|'), 'g');
  expect([..."store.update(() => { h.stats[k]++; h.items.push(it); delete h.x; });".matchAll(write)].length, 'the rule sees an update and its writes').toBe(4);
  expect([..."q.hunter.value = x; store.apply('equip', atHunter(hid, h => equip(h, id)));".matchAll(write)].length, 'and lets a field and an apply pass').toBe(0);
  const counts: Record<string, number> = {};
  for (const line of await sourceLines('src/views')) {
    if (isComment(line.text)) continue;
    const n = [...line.text.matchAll(write)].length;
    if (n) counts[line.file] = (counts[line.file] ?? 0) + n;
  }
  expect(counts, 'write the save with store.apply(reason, step), the step a pure function in the core module that owns that state (docs/guide/makers.md). A converted view leaves its list.').toEqual({ ...helperA, ...helperB });
  // Implicit audit 3, I3: the pattern saw assignments and `store.update`, not a step written in place as a spread
  // (`store.apply('shop-edit', s => ({ ...s, shop: null }))`), a rule with no name or test (the class row 13 closed).
  const inline = /store\.apply\([^,]+,\s*\(?\w+\)?\s*=>\s*\(\{\s*\.\.\./;
  const old = ["          if (await ui.confirm({ title: 'Reset shop?', body: 'Restore the default shop list.', danger: true, confirmLabel: 'Reset' })) store.apply('shop-edit', s => ({ ...s, shop: null }));", "      store.apply('gm-rules', s => ({ ...s, rulesOverrides: withBuildRule(s.rulesOverrides, patch) }));"];
  expect(old.map(t => inline.test(t)), 'the rule sees each old spread step').toEqual([true, true]);
  const spreads = (await sourceLines('src/views')).filter(l => !isComment(l.text) && inline.test(l.text));
  expect(report(spreads), 'name the step in the core module that owns the field (inventory.ts withShop, build.ts buildRuleSet) and test it').toEqual([]);
});

test('a view draws without changing anything: its render, update, draw and paint functions write no save, pref, invite or storage', async () => {
  // Audit row 67: the Room view's render dropped the invite and toasted "already in room" whenever it redrew, so the
  // toast came from a redraw, not from anything the player did. A change belongs to a tap, an event or the module that
  // owns the state (the link spends the invite, sync.ts `spendInvite`); drawing reads.
  const head = /(?:\bfunction\s+(?:render|update|draw|paint)\w*\s*\([^)]*\)\s*\{)|(?:^[ \t]*(?:render|update|draw|paint)\w*\s*\([^)]*\)\s*\{)/gm;
  const write = /\bstore\.(apply|update)\(|\.setPrefs\(|\.dropInvite\(|\b(local|session)Storage\.(setItem|removeItem|clear)\(|\.write\(/;
  /** The lines of each drawing function's body that write, as `line: text`. */
  const writesIn = (text: string): { at: number; text: string }[] => [...text.matchAll(head)].flatMap(m => {
    let i = m.index! + m[0].length - 1, depth = 0;
    for (; i < text.length; i++) {
      const c = text[i]!;
      if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c) && --depth === 0) break;
    }
    const first = text.slice(0, m.index!).split('\n').length;
    return text.slice(m.index!, i).split('\n').flatMap((l, k) => (write.test(l) && !isComment(l) ? [{ at: first + k, text: l }] : []));
  });
  const old = "  function render() {\n    let pend = A.invite();\n    if (pend && pend === code) { A.dropInvite(); if (!S.busy) ui.toast('System', 'already'); pend = null; }\n  }";
  expect(writesIn(old).map(w => w.at), 'the rule sees the old Room view drop the invite while drawing').toEqual([3]);
  expect(writesIn("  function render() { q.x.hidden = !Y().invite(); }\n  q.no.addEventListener('click', () => Y().dropInvite());"), 'and lets a tap do it').toEqual([]);
  // audit row 51: the Table feed's paint marked its rows seen in device memory while drawing
  expect(writesIn("  function paintFeed() {\n    if (shown()) { feed.forEach(f => { f.seen = true; }); feedMemory.write(feed); }\n  }").map(w => w.at), 'the rule sees a device memory written while drawing').toEqual([2]);
  const names = (await readdir(`${ROOT}/src/views`)).filter(n => /\.(js|ts)$/.test(n)).sort();
  let bodies = 0;
  const hits: string[] = [];
  for (const name of names) {
    const text = await Bun.file(`${ROOT}/src/views/${name}`).text();
    bodies += [...text.matchAll(head)].length;
    for (const w of writesIn(text)) hits.push(`src/views/${name}:${w.at}: ${w.text.trim().slice(0, 120)}`);
  }
  expect(bodies, 'the drawing functions of the views are found').toBeGreaterThan(20);
  expect(hits, 'draw from the state as it is; change it in a tap, an event handler, or the module that owns it (docs/guide, "Where things live")').toEqual([]);
});

test('a view or the edge cuts nothing by a size of its own: a size is a named bound of core', async () => {
  // Implicit audit row 76: bestiary.js cut the players' codex doc at a literal 15,500 characters while the room takes
  // DOC_MAX (64,000), so players saw a quarter of the entries the room could carry. A length checked against a number
  // written in place is a second copy of a bound core owns (protocol.ts DOC_MAX, a parser's cap), and drifts from it.
  const cuts = /\.length\s*[<>]=?\s*\d{4,}\b|\b\d{4,}\s*[<>]=?\s*[\w.()]*\.length\b/;
  const old: Line = { file: 'src/views/bestiary.js', line: 0, text: '    while (JSON.stringify(doc).length > 15500 && arr.length > 1) {' };
  expect(cuts.test(old.text), 'the rule sees the old codex cut').toBe(true);
  expect(cuts.test('    const body = JSON.stringify(data); if (body.length > DOC_MAX) return \'tooBig\';'), 'a named bound passes').toBe(false);
  const lines = [...await sourceLines('src/views'), ...await sourceLines('src/edge')];
  const hits = lines.filter(line => !isComment(line.text) && cuts.test(line.text));
  expect(report(hits), 'compare with the bound core names (protocol.ts DOC_MAX, a parser\'s cap), or build the thing in core within it (bestiary.ts codexDoc).').toEqual([]);
});

test('a view reads a bound core names, never writes its number: copies, item quantity, zones, map size, pins', async () => {
  // Implicit audit 3, B5, R2, C4, P1: a monster's copies (26) were written nine times in three views, an item's quantity
  // (9999) beside ITEM_BOUNDS.qty, the map's 16 zones and 4 to 40 tiles in the GM's words, and the hotbar's 4 pins in
  // map.js. A changed bound then differed between the box, its clamp and the words. Read MONSTER_BOUNDS.copies
  // (copiesOf), ITEM_BOUNDS.qty, MAX_ZONES, MAP_BOUNDS.size and the hotbar's `full`.
  const copy = /\bmax="(26|9999)"|Math\.min\((26|9999)\b|, 1, 26\)|> 26\b|\b\d+ fields at most\b|\b\d+ to \d+ tiles\b|\bpinned\.length >= \d/;
  const old = [
    '    n = Math.max(1, Math.min(26, Math.trunc(num(n, 1))));',
    "        const n = clamp(int(val('[data-mcount]'), 1), 1, 26), cs = A().bestiary.toCombatant(val('[data-msel]'), n); if (!cs.length) return;",
    '        <div class="rw-two">${field(\'Qty\', `<input type="number" min="1" max="9999" step="1" inputmode="numeric" data-f="qty" value="${esc(r.item.qty)}">`)}',
    "      if (no && no.type === 'refused') toast(no.reason === 'tooMany' ? 'The map holds 16 fields at most.' : 'Nothing to change there.');",
    "        if (no && no.type === 'refused') toast(no.reason === 'offGrid' ? 'A map is 4 to 40 tiles a side.' : 'Nothing to change.');",
    '      const pinned = h.bar.filter(s => s.pinned), full = pinned.length >= 4;',
  ];
  expect(old.map(t => copy.test(t)), 'the rule sees each old copy').toEqual(old.map(() => true));
  const hits = (await sourceLines('src/views')).filter(line => !isComment(line.text) && copy.test(line.text));
  expect(report(hits), 'read the bound from core (MONSTER_BOUNDS.copies and copiesOf, ITEM_BOUNDS.qty, MAX_ZONES, MAP_BOUNDS.size, hotbar\'s full)').toEqual([]);
});

test('a hunter\'s level is bounded once, in src/core/hunter/level.ts', async () => {
  // BUG-rules-18 and AW-rules-11: the fight's reader took a hunter row's level only up to 200 while the hunter's own
  // reader took 9999, so a running fight with a hunter above 200 was deleted on reload. The game has no top level
  // (the owner, Nov 20); the bound outside data is read within is MIN_LEVEL to MAX_LEVEL, and a reader asks parseLevel
  // (refuses) or levelOf (mends). A level read against numbers written in place is a second definition of a level.
  const bound = /\blevel\w*\s*,\s*\d+\s*,\s*\d|\blevel\w*\s*[:=]\s*[\w.]+\(\s*\d|Math\.(?:max|min)\(\s*\d+\s*,\s*(?:Math\.\w+\(\s*)?level\b/i;
  const old = [
    '  const level = whole(b.level, 1, 200);',
    '  h.level = int(h.level, 1, 1, MAX_LEVEL); h.xp = Math.max(0, h.xp); h.gold = Math.max(0, h.gold);',
    "const LEVEL = wholeIn(1, 9999, 'a level a hunter can reach: 1 to progress.ts MAX_LEVEL');",
    "    return { face: { name: text(NAME_MAX)(own(f, 'name')), level: int(1, MAX_LEVEL)(own(f, 'level')), job: null } };",
    '  const to = Math.min(MAX_LEVEL, Math.max(1, Math.trunc(level) || 1));',
    'export const xpToNext = (R: Rules, level: number): number => R.xpPerLevel * Math.max(1, level);',
  ];
  expect(old.map(t => bound.test(t)), 'the rule sees each old bound').toEqual(old.map(() => true));
  const lines = [...await sourceLines('src'), ...(await Bun.file(`${ROOT}/server.ts`).text()).split('\n').map((text, i) => ({ file: 'server.ts', line: i + 1, text }))];
  const hits = lines.filter(line => !isComment(line.text) && bound.test(line.text));
  expect(report(hits), 'read a level with parseLevel or levelOf, or name MIN_LEVEL and MAX_LEVEL (src/core/hunter/level.ts)').toEqual([]);
});

test('a view sends a room message as it is: the room\'s reader cuts each field to its bound', async () => {
  // quests.js cut a progress message's objective labels at 80 while the room's reader (protocol.ts) keeps 100, and
  // uses.js and quests.js cut names and titles at the reader's own numbers: two homes for one bound, already apart.
  const cut = /\.event\(\s*'[^']+'.*\.slice\(0,/;
  const old = "    const event = S.event('questUpdate', { by: S.myKey(hid), name: String(h.name).slice(0, 60), questId: q.id, title: q.title.slice(0, 120), kind: q.kind, status,";
  expect(cut.test(old), 'the rule sees the old progress message').toBe(true);
  const hits = (await sourceLines('src/views')).filter(line => !isComment(line.text) && cut.test(line.text));
  expect(report(hits), 'send the field as it is; its bound is the reader\'s in DEFS (src/core/protocol.ts)').toEqual([]);
});

test('whether a formula follows the rule is its effect\'s arm, never its text compared with the recommendation', async () => {
  // Implicit audit 3, M2: the maker marked a formula "edited" when its text differed from `recommended(...)`, and
  // ticksOf found an ability's ticks by printing every stat's recommendation and comparing text; after a GM changed a rule
  // the recommendation reads, every saved ability read as edited. An effect is `by: 'rule'` (its ticks) or `by: 'hand'`.
  const compare = /(?:!==|===)\s*rec\(\)\.text|recommended\([^)]*\)\.text\s*(?:===|!==)/;
  const old = ["    if (t.matches('[data-formula]')) { text = input.value; edited = text.trim() !== rec().text; draw(); return; }", '    if (recommended(kind, ticks, R).text === text) return ticks;'];
  expect(old.map(t => compare.test(t)), 'the rule sees the old compares').toEqual([true, true]);
  const hits = [...await sourceLines('src/core'), ...await sourceLines('src/views')].filter(l => !isComment(l.text) && compare.test(l.text));
  expect(report(hits), 'read the effect\'s `by`: typing makes it the GM\'s, Reset gives it back to the rule').toEqual([]);
});

/** What a function that writes the save answers: `store.apply`'s `Applied` (an object, so a refusal reads as true) or whether it wrote. */
type WriteAnswer = 'applied' | 'wrote';
/** The index after the `)` that closes the call whose `(` is at `open`. A string or a template is skipped whole. */
function callEnd(src: string, open: number): number {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const c = src[i]!;
    if (c === '"' || c === "'" || c === '`') { for (i++; i < src.length && src[i] !== c; i++) if (src[i] === '\\') i++; continue; }
    if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return i + 1;
  }
  return src.length;
}
/**
 * `head` with the parameter list it ends with (before a return type and `=>`) read as `()`, so a TypeScript function
 * whose typed parameters hold parentheses is named as a plain one is.
 */
function plainParams(head: string): string {
  const m = head.match(/\)(\s*:\s*[^(){};=]+)?(\s*=>)?$/); if (!m) return head;
  let depth = 0, i = head.length - m[0].length;
  for (; i >= 0; i--) { if (head[i] === ')') depth++; else if (head[i] === '(' && --depth === 0) break; }
  return i < 0 ? head : `${head.slice(0, i)}()${m[2] ?? ''}`;
}
/** What holds the call at `at`: a function of a name (its answer goes to the calls of that name), an api member (to another module), or an unnamed function (to no one). */
function holderOf(text: string, at: number): { kind: 'named'; name: string } | { kind: 'member' | 'unnamed' } {
  let depth = 0;
  for (let i = at - 1; i >= 0; i--) {
    if (text[i] === '}') depth++;
    else if (text[i] === '{' && depth > 0) depth--;
    else if (text[i] === '{') {
      const head = plainParams(text.slice(Math.max(0, i - 300), i).trimEnd());
      const fn = head.match(/function\s+([\w$]+)\s*\([^()]*\)(?:\s*:\s*[^{}();=]+)?$/) ?? head.match(/(?:const|let|,)\s*([\w$]+)\s*=\s*(?:async\s+)?(?:\([^()]*\)|[\w$]+)(?:\s*:\s*[^{}();=]+)?\s*=>$/);
      if (fn) return { kind: 'named', name: fn[1]! };
      if (/(?:^|[\s,{])(?!(?:if|for|while|switch|catch|function)\b)[\w$]+\s*\([^()]*\)$/.test(head) || /[\w$]+\s*:\s*(?:async\s+)?(?:\([^()]*\)|[\w$]+)\s*=>$/.test(head)) return { kind: 'member' };
      if (/=>$|function\s*\([^()]*\)$/.test(head)) return { kind: 'unnamed' };
    }
  }
  return { kind: 'unnamed' };
}
/** The index of the `}` that closes the block the index `at` is in (the end of `src` when none does). */
function blockEnd(src: string, at: number): number {
  let depth = 0;
  for (let i = at; i < src.length; i++) {
    const c = src[i]!;
    if (c === '"' || c === "'") { for (i++; i < src.length && src[i] !== c; i++) if (src[i] === '\\') i++; continue; }
    if (c === '{') depth++;
    else if (c === '}' && --depth < 0) return i;
  }
  return src.length;
}
/**
 * The writes of `src` whose refusal is not told. A writer is `store.apply`, a function `named` gives with what it
 * answers, or a function of a name whose body answers a writer's call (`const f = (...) => store.apply(...)`, `return`
 * of one, or `return` of the name that holds one): it answers what that call answers, or whether it wrote when it
 * reads `.ok`, and its own calls are checked the same way. An answer is told when it goes to `ui.wrote`, which says a
 * read-only tab's refusal as NOT_SAVED and a step's by the words its core module gives. It is handed on whole when it
 * is assigned to a name, handed to a function, the body of an unnamed arrow (a callback: the function it is handed to
 * reads it), or answered by an api member (its module's caller reads it). Four ways lose it. A call that stands as a
 * statement, or follows `void` or `return` in an unnamed function, drops it. An `Applied` tested as true or false (`!`,
 * `if (`, `&&`, `?`) reads a refusal as done. `.ok` or `.why` read by hand, on the call or on the name that holds it,
 * loses the refusal's kind: a read-only tab's refusal is then said as a step's ("Not enough mana") or not at all. And
 * a refusal answered as a `why` of other words (`if (!write()) return { ok: false, why: 'noRoom' }`) says what did not
 * happen.
 */
function unreadWrites(src: string, named: Record<string, WriteAnswer>): { line: number; call: string; why: string }[] {
  const text = src.split('\n').map(l => isComment(l) ? ' '.repeat(l.length) : l.replace(/(^|\s)\/\/[^'"`]*$/, '$1')).join('\n');
  const writers = new Map<string, WriteAnswer>([['store\\.apply', 'applied'], ['store\\(\\)\\.apply', 'applied'], ...Object.entries(named)]);
  const calls = () => [...writers].flatMap(([name, answer]) => [...text.matchAll(new RegExp(String.raw`(?<![\w$.])${name}\(`, 'g'))]
    .map(m => {
      const at = m.index, end = callEnd(text, at + m[0].length - 1);
      return { at, end, answer, call: text.slice(at, end), before: text.slice(Math.max(0, at - 200), at).trimEnd(), after: text.slice(end, end + 60) };
    }).filter(c => !/\bfunction$/.test(c.before)));
  const arrow = /(?:const|let|,)\s*([\w$]+)\s*=\s*(?:async\s+)?(?:\([^()]*\)|[\w$]+)(?:\s*:\s*[^{}();=]+)?\s*=>$/, member = /[\w$]+\s*:\s*(?:async\s+)?(?:\([^()]*\)|[\w$]+)\s*=>$/;
  const holds = /(?:const|let|,)\s*([\w$]+)\s*=$/;
  /** The name a call's answer is passed up to, with what it then answers; null when it is not passed up by name. */
  const passed = (c: ReturnType<typeof calls>[number]): [string, WriteAnswer] | null => {
    const answer: WriteAnswer = /^\s*\.ok\b/.test(c.after) ? 'wrote' : c.answer;
    const a = plainParams(c.before).match(arrow); if (a) return [a[1]!, answer];
    const held = c.before.match(holds)?.[1];
    const scope = held ? text.slice(c.end, blockEnd(text, c.end)) : '';
    if (held && (!new RegExp(String.raw`\breturn\s+${held.replace('$', '\\$')}\s*;`).test(scope) || new RegExp(String.raw`\bwrote\([^,()]*,\s*${held.replace('$', '\\$')}\b`).test(scope))) return null;
    if (!held && !/\breturn$/.test(c.before)) return null;
    const h = holderOf(text, c.at);
    return h.kind === 'named' ? [h.name, answer] : null;
  };
  for (let size = -1; size !== writers.size;) {
    size = writers.size;
    for (const c of calls()) { const p = passed(c); if (p && !writers.has(p[0])) writers.set(p[0], p[1]); }
  }
  const out: { line: number; call: string; why: string }[] = [];
  const hit = (c: { at: number; call: string }, at: number, why: string) => out.push({ line: text.slice(0, at).split('\n').length, call: c.call.replace(/\s+/g, ' '), why });
  const BY_HAND = 'its refusal is read by hand (.ok or .why), so a read-only tab\'s is said as a step\'s or not at all';
  for (const c of calls()) {
    if (/^\s*\.(ok|why)\b/.test(c.after)) { hit(c, c.at, BY_HAND); continue; }
    const held = c.before.match(holds)?.[1];
    if (held) {
      const from = c.end, rest = text.slice(from, blockEnd(text, from));
      // an answer ui.wrote told may then be read for its kind: what follows a refusal can differ by it
      if (new RegExp(String.raw`\bwrote\([^,()]*,\s*${held.replace('$', '\\$')}\b`).test(rest)) continue;
      const name = held.replace('$', '\\$'), whole = new RegExp(String.raw`^\s*(?:\?[^:;]*:|\)\s*return)\s*${name}\b`);
      for (const m of rest.matchAll(new RegExp(String.raw`(?<![\w$.])${name}\.(?:ok|why)\b`, 'g'))) if (!whole.test(rest.slice(m.index + m[0].length))) hit(c, from + m.index, BY_HAND);
    }
    if (/!$/.test(c.before) && /^\s*\)\s*return\s*\{\s*ok:\s*false\s*,\s*why:/.test(c.after)) { hit(c, c.at, 'its refusal is answered as a why of other words'); continue; }
    if (passed(c) || member.test(plainParams(c.before))) continue;
    if (/(?<![=!<>])=$/.test(c.before) || /[(,]$/.test(c.before)) continue;
    if (/\breturn$/.test(c.before) && holderOf(text, c.at).kind === 'member') continue;
    const dropped = c.before === '' || /(?:[;{})]|\belse|\bvoid|\breturn)$/.test(c.before);
    const truth = c.answer === 'applied' && /(?:!|&&|\|\||\?|:)$/.test(c.before);
    if (dropped || truth) hit(c, c.at, dropped ? 'its answer is dropped' : 'a refusal is an object, so it reads as done');
  }
  return out.sort((a, b) => a.line - b.line);
}

test('a view reads the answer of every write to the save: a refused write never goes on as done', async () => {
  // Audit 2026-11-19, AW-views-1 and the class "views ignore a refusal from store.apply" (BUG-views-5, -6, -7, -10, -19,
  // -20, -21): `store.apply` refuses in a read-only tab (another tab took over, a newer app's save) and a step refuses
  // what its rule does not allow, and a view that dropped the answer went on as if it wrote. A refused quest fail was
  // still reported to the GM (quests.js tested the refusal object as true), a refused coin ruling was still sent to the
  // room and asked again, a refused import read a report it never got. Implicit audit 3, M1 was the same class in the
  // makers. Read the answer: stop what follows the write, and tell the player by the refusal's kind (`ui.wrote`
  // tells a read-only tab's refusal; a step's own refusal has its words in the core module that refused it).
  // Re-audit 2026-11-20 (NEW-sync-1, NEW-gates-1, NEW-views-2, and spendMana and postLetter): four got past this rule,
  // which took `.ok` and `.why` as reading the answer and did not read src/edge. A solo run read `.why` against its own
  // words only, so a read-only tab's refusal said nothing; an objective tap stopped at `!...ok` and said nothing; the
  // sheet's write became a boolean (`toSheet`), so hunter.spendMana's caller said "Not enough mana"; sync.switchTo
  // dropped its write and answered true, and postLetter answered a refused write as "no room". Now only ui.wrote, or
  // the Applied handed on whole, reads an answer, and src/edge is read too.
  const named: Record<string, WriteAnswer> = { gmWrite: 'wrote', grantWrite: 'applied', questApply: 'applied' };
  const old = [
    "  function fail(hid, qid) {\n    if (!questApply('quest-fail', hid, x => failQuest(x, qid))) return false;\n    sendUpdate(hid, q, 'failed');\n  }\n  function questApply(reason, hid, f) {\n    const r = store.apply(reason, s => s);\n    return 'why' in r ? r : out;\n  }",
    "    store.apply('coin-rule', s => callRuled(s, id, ruling, body.side, stamp()));\n    sendLanding(body);",
    "  const onBag = (hid, why, step) => store.apply(why, atHunter(hid, step));\n  if (await ui.confirm(x)) onBag(h.id, 'item-del', x => removeItem(x, it.id));",
    "  const addLog = (kind, title) => gmWrite('gm-log', null, [], [line(kind, title)]);\n  addLog('system', 'Broadcast');",
    // NEW-views-2, NEW-gates-1: read by `.ok` and `.why`, a read-only tab's refusal said nothing
    "    if (!store.apply('quest-progress', atHunter(hid, x => progressSet(x, qid, i, value))).ok) return;",
    "    const w = store.apply('solo-run', s => s);\n    if (!w.ok || !ran) { if (!w.ok && 'why' in w && SOLO_REFUSAL_WORDS[w.why]) ui.toast('! Gate', SOLO_REFUSAL_WORDS[w.why]); return; }",
    // the spendMana leftover: the kind lost where a sheet write became whether it wrote, so the Shadows view said "Not enough mana"
    "  const onHunter = (hid, why, step) => store.apply(why, atHunter(hid, step));\n  const toSheet = (hid, why, write) => onHunter(hid, why, write).ok;\n  if (!toSheet(hid, 'mana', w)) return false;",
    // NEW-sync-1 in src/edge/sync.ts, and postLetter's read-only refusal answered as "no room"
    "  async function switchTo(hid: string): Promise<boolean> {\n    const act = (): void => { store.apply('switch-hunter', s => setActive(s, to.id)); };\n    act(); return true;\n  }",
    "  const boxDo = (reason: string, f: Step) => store.apply(reason, f).ok;\n  function flush(reason: string, first: Step): boolean {\n    const wrote = boxDo(reason, first);\n    return wrote;\n  }\n  function postLetter(letter: Letter): Posting {\n    if (!flush('outbox-post', b => b)) return { ok: false, why: 'noRoom' };\n  }",
  ];
  expect(old.map(src => unreadWrites(src, named).map(h => h.line)), 'the rule sees the old quest fail, coin ruling, bag removal, log line, objective, solo run, mana, hunter switch and post').toEqual([[2], [1], [2], [2], [1], [2, 2, 2, 2], [2], [2], [1, 7]]);
  const kept = [
    "  if (!ui.wrote('! Quest', store.apply('x', s => s))) return;\n  const w = store.apply('y', s => s);\n  if (!ui.wrote('! Gate', w, SOLO_REFUSAL_WORDS)) return;",
    "  const onHunter = (hid, why, step) => store.apply(why, atHunter(hid, step));\n  const toSheet = (hid, why, write) => onHunter(hid, why, write);\n  if (!ui.wrote('System', toSheet(hid, 'hp', w))) return;",
    "  if (!gmWrite('gm-hp', null, [ev], said)) return;\n  function gmWrite(why, change) { const w = store.apply(why, change); if (!ui.wrote('GM', w)) return false; return true; }",
    "  function questApply(reason, hid, f) {\n    const r = store.apply(reason, s => s);\n    return r.ok ? out : r;\n  }",
  ];
  expect(kept.map(src => unreadWrites(src, named)), 'and lets a told answer, or one handed on whole, pass').toEqual([[], [], [], []]);
  // A write whose refusal needs nothing: the list names each with why. A key is the file and the call's start.
  const ROOM = 'a room message or doc landing, which no one tapped: a read-only tab\'s banner says it cannot save, nothing after it reads the write as done, and the next landing tries again';
  const OUTBOX = 'the outbox\'s machine after a room\'s answer, a poll or a page load, which no one tapped: a message is sent only after a written step (flush), so a refused one stays in the box as it was';
  const ignored: Record<string, string> = {
    "src/views/gates.js: store.apply('solo-tick', s => { const r = soloTi": 'the System\'s clock on its timer: its one refusal is `unchanged` (soloTick: nothing fell due), a read-only tab never ticks (store.readOnly above it), and the news told after it reads the save as it is',
    'src/views/gm.js: addLog(\'system\', `Roll: ${t.label}`, text)': 'the roll table\'s line in the session log: gmWrite tells a refused write, the roll is shown either way, and nothing follows it',
    "src/views/gates.js: store.apply('gate-import', s => mergeDoc(s, { da": ROOM,
    "src/views/quests.js: store.apply('daily-rules', s => dailiesFollow(s,": ROOM,
    "src/views/quests.js: store.apply('quest-update', s => told(s, stamp()": ROOM,
    "src/views/coin.js: store.apply('coin-call', s => callTaken(s, { id:": ROOM,
    "src/views/bestiary.js: store.apply('codex-room', s => codexFromRoom(s, ": ROOM,
    "src/views/bestiary.js: store.apply('codex-record', s => recordDefeatSte": 'a defeat counted on the fight\'s events, which follow only a fight write the store took (combat.js `command`, `combat-ended`), so a read-only tab never gets here; its one refusal, `counted`, is a row counted already (the end counts every row down), which needs no word',
    "src/edge/sync.ts: store.apply('sync-status', atSync(serverSeen))": 'the mark that a server answered, for the next boot\'s probe: refused, the next boot probes from the page as before',
    "src/edge/sync.ts: store.apply('noticed', s => { const base = promo": 'facts, class holder reconciliation, and staged catalog release waiting on the room\'s fight doc: refused, they wait for the next release',
    "src/edge/sync.ts: store.apply('catalog-sent', catalogSentStep(sent": 'the GM\'s last published catalog rev/hash bookmark after a server reply: read-only tabs never publish, and if refused the next publish retries cleanly',
    "src/edge/sync.ts: boxDo('outbox-gone', b => roomGone(b, code), s =": OUTBOX,
    'src/edge/sync.ts: flush()': OUTBOX,
    "src/edge/sync.ts: boxDo('outbox-failed', b => outStep(b, e.id, ev)": OUTBOX,
    "src/edge/sync.ts: flush(`outbox-${ev.type}`, b => outStep(b, e.id,": OUTBOX,
    "src/edge/sync.ts: boxDo('outbox-reload', reloaded)": OUTBOX,
  };
  // A write whose refusal is lost today, in a file outside the unit that made this rule stricter (audit 2026-11-20,
  // NEW-sync-1). Each names what its fix needs. Fix one and its line leaves the list; a new one never joins it.
  const ANSWERS = 'an api member answers whether it wrote (its type in src/core/api.ts), so its caller cannot say a read-only tab\'s refusal: answer the Applied and let the caller tell it with ui.wrote';
  const open: Record<string, string> = {
    "src/edge/sync.ts: store.apply(reason, s => atOutbox(f)(heard ? hea": 'boxDo, under flush: answers whether it wrote, so postLetter cannot tell a read-only tab\'s refusal from no room',
    "src/edge/sync.ts: flush('outbox-post', b => { const r = postIn(b, ": 'postLetter answers a read-only tab\'s refusal as noRoom: `Posting` (src/core/api.ts) and `PostAnswer` (src/core/sync/connection.ts) need its own why, and the views that read it',
    "src/edge/sync.ts: store.apply('sync-link', s => linkWritten(s, fie": 'BUG-sync-7: a read-only tab\'s link moves on while its save does not',
    "src/edge/sync.ts: store.apply('sync-page', s => { const at = curso": 'BUG-sync-7: a read-only tab\'s poll cursor moves past events it could not land',
    "src/edge/sync.ts: store.apply('sync-applied', appliedOnce(eid, wri": `BUG-sync-7: once, ${ANSWERS}`,
    "src/edge/sync.ts: store.apply('sync-join', s => { const m = create": 'bindJoin: a Join in a read-only tab binds no hunter and says nothing',
    "src/edge/sync.ts: store.apply('sync-join', s => boundTo(s, binds.h": 'bindJoin: a Join in a read-only tab binds no hunter and says nothing',
    "src/edge/sync.ts: store.apply('gmkeys-forget', atSync(s => ringGon": 'forgetKey: a Forget in a read-only tab keeps the key and says nothing',
  };
  // src/edge writes the save too (sync.ts switches the active hunter and fills the outbox); store.ts is the writer itself
  const files = [...await sourceTexts('src/views'), { file: 'src/app.js', text: await Bun.file(`${ROOT}/src/app.js`).text() },
    ...(await sourceTexts('src/edge')).filter(f => f.file !== 'src/edge/store.ts')];
  expect(Object.keys(named).filter(name => !files.some(f => new RegExp(String.raw`function ${name}\(`).test(f.text))), 'each named writer is a function of a view').toEqual([]);
  const hits = files.flatMap(({ file, text }) => unreadWrites(text, named).map(h => ({ key: `${file}: ${h.call.slice(0, 48)}`, at: `${file}:${h.line}: ${h.call.slice(0, 100)} (${h.why})` })));
  expect(hits.filter(h => !(h.key in ignored) && !(h.key in open)).map(h => h.at), 'read the answer of the write: tell a refusal by its kind with ui.wrote (src/views/ui.js; it answers whether it wrote) or hand the Applied on whole, or name the call in `ignored` with why its refusal needs nothing').toEqual([]);
  expect([...Object.keys(ignored), ...Object.keys(open)].filter(key => !hits.some(h => h.key === key)), 'a write that is gone or fixed leaves its list').toEqual([]);
});

test('a view reads another module\'s api without a guard: a registered name is always there', async () => {
  // Implicit audit 3, H8: `app.api.identity ?`, `A().build ?`, `app.api.combat?.isActive?.()`, `app.keys && app.keys.add`
  // read as if a module may be absent, but the api table throws for a name read before or without its register
  // (src/edge/api-table.ts), so the guard is never false, and hunter.js's fallback `setActive` beside `sync.switchTo` was
  // dead code that read as a second way to switch hunter.
  const guard = /\b(?:app\.api|A\(\))\.\w+\s*(?:\?\.|\?(?![?.])|&&)|\bapp\.keys\s*&&|\b(?:sync|A)\(\)\?\./;
  const old = [
    "        if (d.pset) return app.api.sync?.switchTo ? app.api.sync.switchTo(h.id) : store.apply('switch-hunter', s => setActive(s, h.id)); // S03",
    "    const hid = esc(remote ? key : h.id), path = A().build ? A().build.label(h) : '';",
    '    const live = !!(app.api.combat?.isActive?.());',
    '  if (app.keys && app.keys.add) {',
    "  const encounter = () => sync()?.doc?.('fight') ?? null;",
  ];
  expect(old.map(t => guard.test(t)), 'the rule sees each old guard').toEqual(old.map(() => true));
  expect(guard.test("    const c = app.api.sync.room() ? 1 : 0;"), 'a member read after the name passes').toBe(false);
  const hits = (await sourceLines('src/views')).filter(l => !isComment(l.text) && guard.test(l.text));
  expect(report(hits), 'read app.api.<name> as it is: the api table throws for a name no module registered').toEqual([]);
});

test('a view posts a room message through the outbox, never sends it once', async () => {
  // Implicit audit rows 19 and 20: an award, a use or a roll for the room was one POST with no record; a phone offline
  // at that moment lost it, and a toast (or nothing) said so. `app.api.sync.post` keeps it in the save's outbox
  // (src/core/sync/outbox.ts) until the room takes it, once. The GM view's awards, HP, statuses, broadcasts and quests
  // were the last to move (U10).
  const sendsOnce = /\.send\(\s*[\w.()]*?\bevent\(/;
  const old: Line[] = [
    { file: 'src/views/uses.js', line: 0, text: "      const seq = await sy.send(sy.event('used', { by: sy.myKey(hid), who: h.name.slice(0, 60)," },
    { file: 'src/views/gm.js', line: 0, text: '  const roomSend = (type, body) => { const sy = A().sync; return sy.send(sy.event(type, body)); };' },
  ];
  expect(old.map(line => sendsOnce.test(line.text)), 'the rule sees the old sends').toEqual([true, true]);
  const lines = (await sourceLines('src/views')).filter(line => !isComment(line.text) && sendsOnce.test(line.text));
  expect(report(lines), 'post it: app.api.sync.post(app.api.sync.event(type, body)). The outbox sends it after each good poll until the room takes it.').toEqual([]);
});

test('only src/edge/sync.ts writes the save\'s outbox, with the steps of src/core/sync/outbox.ts', async () => {
  // The outbox is one machine per message (docs/state-machines.md, "A message to the room"). A second writer would
  // move a message past its table: a message marked sent that never went, or one sent twice from two places.
  // bind.ts: the bind of a player's hunter drops its tombstone with outbox.ts `rebound`, as party.ts does at a delete.
  // sync-owner.ts writes nothing: its `SYNC_OWNER` table names the outbox field's owner ('phone').
  const owners = ['src/edge/sync.ts', 'src/core/sync/outbox.ts', 'src/core/save.ts', 'src/core/party.ts', 'src/core/sync/bind.ts', 'src/core/sync-owner.ts'];
  const writes = /\boutbox\s*=(?![=>])|\boutbox\s*:\s*(?!Outbox\b)/;
  const hits = (await sourceLines('src')).filter(line => !owners.includes(line.file) && !isComment(line.text) && writes.test(line.text));
  expect(report(hits), 'post with app.api.sync.post; the box changes only in sync.ts through outbox.ts (post, step, reloaded, roomGone, rebound).').toEqual([]);
});

test('a room event id is recorded only by appliedOnce, in the same write as the change it records', async () => {
  // Implicit audit row 17: sync.ts recorded an event's id in a store update of its own (`once(eid, () => {})`), then the
  // applier changed the hunter in later updates, so an award that threw part way was marked applied and never came
  // again. `appliedOnce` (src/core/applied.ts) records the id inside the step that makes the change; sync.ts `once`
  // writes that step with `store.apply`. Nothing else writes the ring.
  const owners = ['src/core/applied.ts', 'src/core/save.ts'];
  const writes = /\bsync\.applied\s*=(?![=>])|\bsync\s*:\s*\{[^}]*\bapplied\s*:|\batSync\([^)]*\bapplied\s*:/;
  const old: Line = { file: 'src/edge/sync.ts', line: 0, text: '    d.settings.sync.applied = ring;' };
  expect(writes.test(old.text), 'the rule sees the old ring write').toBe(true);
  expect(writes.test('return atSync(sy => ({ ...sy, applied: ring }))(base);'), 'the rule sees an atSync applied write').toBe(true);
  const hits = (await sourceLines('src')).filter(line => !owners.includes(line.file) && !isComment(line.text) && writes.test(line.text));
  expect(report(hits), 'record a room event with app.api.sync.once(eid, step): the step is the change, and appliedOnce adds the id to it.').toEqual([]);
});

test('a hunter\'s level moves only in src/core/hunter/grant.ts, which tells the Job Change chain in the same step', async () => {
  // Implicit audit row 66: the chain's level step heard a level change only through a `level` event that two writers in
  // hunter.js emitted after their own write, so a new writer, an import or a throw between left the step behind. Every
  // step that moves a level is in grant.ts (`grant`, `levelEdit`), and each runs `levelled`.
  const owners = ['src/core/hunter/progress.ts', 'src/core/hunter/grant.ts'];
  const moves = /(?<![.\w$])(addXp|atLevel|setLevel|gainXp|raisedLevels)\(/;
  const old: Line = { file: 'src/views/hunter.js', line: 0, text: "    onHunter(hid, 'xp', both(x => addXp(x, n, rules()), fit));" };
  expect(moves.test(old.text), 'the rule sees the old XP write').toBe(true);
  const hits = (await sourceLines('src')).filter(line => !owners.includes(line.file) && !isComment(line.text) && moves.test(line.text));
  expect(report(hits), 'give XP with app.api.hunter.gainXP or applyRewards (grant.ts `grant`), and the GM\'s level edit with grant.ts `levelEdit`.').toEqual([]);
});

test('the day\'s clock is src/core/day.ts: no view or edge module works out a reset, a due time or whether a quest is overdue', async () => {
  // Implicit audit rows 58, 62 and 65: the countdown set the local hour in quests.js while core's dayKey subtracted
  // hours, an hour apart on a day the clocks change; a due time from hours and "overdue" were worked out in two views
  // each. day.ts (`dayKey`, `nextReset`, `dueAt`) and quests.ts (`overdue`, `pastDue`, `nextWake`) answer them.
  const works = /\.set(FullYear|Month|Date|Hours)\(|\bgetTimezoneOffset\(|\b(3600e3|86400e3|36e5|864e5)\b|Date\.parse\([^)]*dueAt\b/;
  const old: Line[] = [
    { file: 'src/views/quests.js', line: 0, text: '    if (r <= n) r.setDate(r.getDate() + 1);' },
    { file: 'src/views/quests.js', line: 0, text: "if (q0 && q0.kind === 'urgent' && q0.dueAt && Date.parse(q0.dueAt) <= Date.now()) {" },
  ];
  expect(old.map(line => works.test(line.text)), 'the rule sees the old countdown and the old Reopen guard').toEqual([true, true]);
  const lines = [...await sourceLines('src/views'), ...await sourceLines('src/edge')];
  const hits = lines.filter(line => !isComment(line.text) && works.test(line.text));
  expect(report(hits), 'ask src/core/day.ts (dayKey, nextReset, dueAt) or src/core/hunter/quests.ts (overdue, pastDue, nextWake) with the time.').toEqual([]);
});

test('a view waits on a timer only where this list names it with its reason', async () => {
  // Implicit audit kind 8 (row 64): the daily rollover ran from a 1 s tick, a 60 s interval and the page shown, none set
  // for the moment anything was due. A timer stands for an event; wait on the event (a store change, the page shown, a
  // machine's setTimer effect) or for the moment a rule in core names (`nextWake`). Each file's count is what it holds.
  const named: Record<string, { count: number; why: string }> = {
    'src/views/quests.js': { count: 2, why: 'the rollover\'s one timer (nextWake); the countdown drawn each second' },
    'src/views/ui.js': { count: 4, why: 'a toast\'s life, new and added up (two, kept in `toasts`); a System window opened late under E2E_POPUP_DELAY; the next waiting window opened a task after one closes (the `next` effect of src/core/windows.ts; `LATE`, 0 outside tests), so the closed one\'s leave runs first' },
    'src/views/room.js': { count: 2, why: 'a copied button\'s label put back; a typed code checked after a pause' },
    'src/views/onboard.js': { count: 1, why: 'a typed code checked after a pause' },
    'src/views/map.js': { count: 2, why: 'the gesture\'s hold timer, whose end is the `hold` event (a GM\'s token lifted, a hotbar slot\'s detail; U9, row 48); the news lines\' life (`NEWS_MS` after the newest)' },
    'src/views/gm.js': { count: 1, why: 'the room\'s presence ages drawn every 5 s' },
    'src/views/io.js': { count: 2, why: 'a download\'s URL revoked; a button\'s label put back' },
    'src/views/takeover.js': { count: 1, why: 'a backup download\'s URL revoked' },
    'src/views/combat.js': { count: 1, why: 'one named timer (`NPC_AUTO_MS`) playing the current NPC\'s turn automatically while `autoDue` holds, the GM switch is on, and the tab is visible' },
    'src/views/ledger.js': { count: 3, why: 'GM verdict deadline timer (`ledgerChoiceDueMs`), press-and-hold completion timer (`LEDGER_HOLD_MS`), and verdict countdown tick updating readout, bar, color stage, 0:15 stall line, and 0:00 lockout in place' },
    'src/views/tooltip.ts': { count: 1, why: 'single phase timer for desktop tooltip hover-intent settle (`SETTLE_DELAY_MS`, 110 ms) and exit hysteresis (`EXIT_GRACE_MS`, 70 ms), driven by src/core/tooltip-intent.ts and cancelled on leave, press, scroll, Escape, or route change' },
    'src/views/workshop.js': { count: 1, why: 'debounces Workshop cross-kind search input (`SEARCH_DEBOUNCE_MS`, 120 ms) after measuring 180 ms peak / 53 ms avg per keystroke on a 1,220-entry library at 360 px; cleared on Clear, Escape, tab switch, and redraw' },
  };
  const timer = /\bset(Timeout|Interval)\(/g;
  const old: Line = { file: 'src/views/quests.js', line: 0, text: '  setInterval(checkDaily, 60000);' };
  expect(old.text.match(timer)?.length, 'the rule sees the old 60 s rollover clock').toBe(1);
  const counts = new Map<string, number>();
  for (const line of await sourceLines('src/views')) {
    if (line.file === 'src/views/motion.ts' || isComment(line.text)) continue;
    const n = line.text.match(timer)?.length ?? 0;
    if (n) counts.set(line.file, (counts.get(line.file) ?? 0) + n);
  }
  // a count is the file's own, not a ceiling: a count above what a file holds was room for new timers with no reason
  // read (implicit audit 2, step 3: quests.js, maker.js and onboard.js named timers they no longer had)
  const off = [...new Set([...counts.keys(), ...Object.keys(named)])].filter(file => (counts.get(file) ?? 0) !== (named[file]?.count ?? 0))
    .map(file => `${file}: ${counts.get(file) ?? 0} timers, ${named[file]?.count ?? 0} named`);
  expect(off, 'wait on the event the timer stands for, or name the timer here with its reason; a timer that is gone lowers its count').toEqual([]);
});

test('a view hangs state on an element only where this list names it with its reason', async () => {
  // Audit SM-views-1: a toast kept its timer and its held write as `t._t` and `t._act` on its element, where no list
  // named them, and each way a toast went (its time, Undo, a third toast, the page hidden) cleared them by hand. A view
  // keeps such state in a named Map (ui.js `toasts`) or a machine of core; a property hung on an element is named here
  // with what it holds, and each file's count is what it holds.
  const named: Record<string, { count: number; why: string }> = {
    'src/views/chronicle.js': { count: 1, why: 'the markup a box drew last (`_h`), so only a change is drawn' },
    'src/views/hunter.js': { count: 2, why: 'the markup a box and a select drew last (`_h`), so only a change is drawn' },
    'src/views/gates.js': { count: 1, why: 'what a gate card was drawn from (`_sig`), so only a changed card is drawn again' },
    'src/views/room.js': { count: 1, why: 'a copied button\'s timer that puts its label back (`_t`)' },
    'src/views/io.js': { count: 1, why: 'a button\'s timer that puts its label back (`_t`)' },
  };
  const hung = /\b[\w$]+\._[\w$]+\s*=(?!=)/g;
  const old: Line = { file: 'src/views/ui.js', line: 0, text: "  if (hold) { t._act = hold.act; t.dataset.held = ''; }" };
  expect(old.text.match(hung)?.length, 'the rule sees the old held write on the toast').toBe(1);
  const counts = new Map<string, number>();
  for (const line of await sourceLines('src/views')) {
    if (isComment(line.text)) continue;
    const n = line.text.match(hung)?.length ?? 0;
    if (n) counts.set(line.file, (counts.get(line.file) ?? 0) + n);
  }
  const off = [...new Set([...counts.keys(), ...Object.keys(named)])].filter(file => (counts.get(file) ?? 0) !== (named[file]?.count ?? 0))
    .map(file => `${file}: ${counts.get(file) ?? 0} properties on elements, ${named[file]?.count ?? 0} named`);
  expect(off, 'keep the state in a named Map of the view or a machine of core, or name the property here with its reason; one that is gone lowers its count').toEqual([]);
});

test('a view keeps no machine in flags: its closure state is counted per file, and two booleans in one let fail', async () => {
  // Implicit audit kind 1 (rows 47, 48): the battle map's gestures were `g.kind`, `quiet`, `pts` and a timer, and its choice
  // `sel`, `picked`, `before` and `drawer`, each a `let` in the map's closure, so the states they made together were
  // nowhere written down. A thing with states is a machine in core with its table (gesture.ts, `choose` in map-view.ts);
  // a view keeps the one value it feeds and the UI values no rule reads. A `let` at the top of a module, of `register` or
  // of a component's `mount` (four spaces in or less) is counted, and each file's count is what it holds.
  const named: Record<string, { count: number; why: string }> = {
    'src/views/map.js': { count: 18, why: 'the count of maps mounted, for each one\'s detail list (mounts); the three machines\' values (choice, g, life: map-mount.ts holds what was framed and the words over the frame), the scene and what the last frame drew (areaSig, along, draws, zonesWas, far, seen, and the fight\'s log as last read, saidWas, so a use is said once), the resize waiting for a frame (sized), the frame\'s place and size under a finger (box), the pan inertial glide / edge spring-back rAF (glide), the hold timer, the paint brush, the news lines\' timer; the open detail is detail.js\'s' },
    'src/views/maker.js': { count: 17, why: 'the makers\' window stack and form (bodyEl, body, me, draft, previewEl), the formula field (ticks, type, gapOn, text, kind), an effect row\'s amount and value, the field\'s end editor (zendFx), the ability form\'s kind, the Icon row\'s machine (picker, src/core/icon-pick.ts, moved only by iconPickStep) and its window while up (sheetWin)' },
    'src/views/combat.js': { count: 10, why: 'the GM\'s fight screen: the side marked surprised, the one automatic NPC turn timer (`npcAutoTimer`), the doc\'s last refusal and burst, what is open over the map (over), the root and the map\'s handle, and locals of three functions (aim twice, actions); the odds\' run is odds-box.js\'s' },
    'src/views/gm.js': { count: 8, why: 'the Table and Prep roots (root, prepRoot), the open GM sheet union (activeSheet), the Award editor\'s and Issue quest\'s handles, the reward the Award form opens with, and locals of a tool\'s form (msg, text)' },
    'src/views/house-rules.js': { count: 5, why: 'the mounted container handle (root), ephemeral Table style preview/undo state (stylePanel: previewId and derived-valid undo), and three draw/check locals (parsed, ctrl, addedMute)' },
    'src/views/quests.js': { count: 7, why: 'the rollover\'s timer (wake), the tab on screen, the quest form\'s state (form, quest-form.ts), whether the title is the one the form made (autoTitle), the last drawn return banner signature (lastReturnBanner), the view\'s handle, and a function\'s local (out)' },
    'src/views/uses.js': { count: 1, why: 'the turn held from a command\'s tap on any screen (src/core/combat/hold.ts, moved only by turnHoldStep through holdTo)' },
    'src/views/table.js': { count: 6, why: 'a player\'s fight HUD: the tab\'s title, the open card, the doc drawn last, the bursts to draw, the GM\'s Table feed and its handle' },
    'src/views/dice.js': { count: 4, why: 'the last typed rolls, the quick check\'s DC (src/core/dc-pick.ts, moved only by dcPickStep), the view\'s handle, whether the tray is open' },
    'src/views/edit-guard.ts': { count: 1, why: 'whether destructive delete controls are currently revealed in this tab (ephemeral, resets off on route change)' },
    'src/views/find.js': { count: 1, why: 'handles and ephemeral open Find index while More is open (uiState, cleared on close and never stored)' },
    'src/views/ui.js': { count: 5, why: 'the audio context, a style element and the toast box (locals of two functions), the windows (src/core/windows.ts, moved only by `move`), the count of windows made, for their ids' },
    'src/views/reward-editor.js': { count: 4, why: 'the reward editor\'s rows, the numbers typed and the line it says, and a draw\'s locals (body, head)' },
    'src/views/hunter.js': { count: 6, why: 'the hunter and level the sheet drew last, the title being edited and the hunter it was for, the hunter the System raise window last opened for, the active hunter\'s last life state for the alive-to-dead Status tab switch, and locals of two functions (grantWrite\'s out, confirmAllocation\'s done)' },
    'src/views/io.js': { count: 3, why: "locals of two functions: the merge's report (merged), the import window's loaded pack and its read ticket (loaded, seq)" },
    'src/views/bestiary.js': { count: 1, why: 'a draw\'s locals (pool, unknown)' },
    'src/views/forge.js': { count: 1, why: 'the app, set by register for the module\'s helpers' },
    'src/views/gates.js': { count: 4, why: 'the room\'s solo rules this player phone last ticked on (soloSig), the room\'s world doc this GM phone merged last, the solo run machine\'s value (runPhase, its states are core gates/solo-run.ts), and a function\'s local (moved)' },
    'src/views/kit-parts.js': { count: 2, why: 'the count of blocks made, for their ids; a threshold\'s and an end\'s effects editors, drawn when first ticked' },
    'src/views/onboard.js': { count: 2, why: 'first-run setup\'s window and its step (its steps are core onboarding.ts)' },
    'src/views/takeover.js': { count: 1, why: 'the blocking takeover window\'s open handle and cause while shown (read-only or stuck update)' },
    'src/views/tooltip.ts': { count: 1, why: 'the single fixed tooltip element, current/pending anchor, hover-intent machine (src/core/tooltip-intent.ts), single phase timer, and app handle' },
    'src/views/coin.js': { count: 1, why: 'the GM\'s window for the coin calls: the call it asks and the calls put off (src/core/coin.ts CoinPrompt, moved only by coinPromptStep); lost on a reload by design' },
    'src/views/classes.js': { count: 3, why: 'the last DOCS.holders/classOffer snapshot drawn (holdersSig), the live class-offer window while open (offerWin), and ephemeral class-offer modal UI state (offerUi: auto-open id, pending pick, inline notice, GM local pick, last room)' },
    'src/views/custom.js': { count: 1, why: 'the HP last felt, so a buzz follows only a change' },
    'src/views/intro.js': { count: 2, why: 'the intro player state (src/core/intro.ts) and its open overlay / focus-restore refs' },
    'src/views/tutorial-gate.js': { count: 1, why: 'active ephemeral Practice Gate UI session (src/core/tutorial-gate.ts state plus open coach bar or mini-arena window refs)' },
    'src/views/inventory.js': { count: 3, why: 'the bag\'s tab, shop rank filter, and one-shot Find reveal target on screen' },
    'src/views/skills.js': { count: 1, why: 'one-shot skill id requested by global Find to scroll into view on next render' },
    'src/views/journal.js': { count: 1, why: 'the Journal view\'s active shelf, open card id, root handle, and last drawn markup (view)' },
    'src/views/ledger.js': { count: 8, why: 'ephemeral touch-clause ink feedback (inkPage, inkNotice), GM reading method toggle (gmMethod), immediate player completion state before next poll (localDone), active press-and-hold controller (hold), strip rail auto-center step (lastStep), primer disclosure open state (primerOpen), and mounted DOM/timer/markup handles (viewHandles)' },
    'src/views/words.js': { count: 2, why: 'the word whose answer\'s window is on screen (the save owes the window, src/core/sync/word.ts `owedAnswer`; this keeps a change of the save from opening it twice) and the GM\'s word whose answer field is open, a choice on screen' },
    'src/views/workshop.js': { count: 1, why: 'the 120 ms cross-kind search input debounce timer handle (searchTimer), cleared on Clear, Escape, tab switch, and redraw' },
    'src/views/room.js': { count: 2, why: 'one line of handles: the element, the root, the query, the frame a redraw waits for; the lobby\'s value (src/core/sync/lobby.ts, moved only by lobbyDo), its code check\'s pause timer and the hunter picked under Play as' },
    'src/views/rulesref.js': { count: 1, why: 'a draw\'s count of the rows it showed' },
    'src/views/motion.ts': { count: 17, why: 'the motion system\'s running moves, pooled vignette handle, delegated touch-press guard, and sheet-drag wiring' },
    'src/views/patch.ts': { count: 4, why: 'the patch system\'s bindings' },
  };
  const closure = /^ {0,4}let\s/;
  const twoFlags = /^\s*let\s+\w+\s*=\s*(true|false)\s*,\s*\w+\s*=\s*(true|false)\b/;
  const old = ['    let g = null, quiet = false;', '    let fitted = \'\', actorWas = null, drawer = false, areaSig = \'\', lastWay = null;'];
  expect(old.every(t => closure.test(t)), 'the rule sees the map\'s old gesture and choice values').toBe(true);
  expect(twoFlags.test('    let dragging = false, quiet = true;'), 'the rule sees two flags declared together').toBe(true);
  const lines = await sourceLines('src/views');
  const counts = new Map<string, number>();
  for (const line of lines) if (closure.test(line.text)) counts.set(line.file, (counts.get(line.file) ?? 0) + 1);
  // a count is the file's own, not a ceiling: eleven files were named above what they held, room for one to three new
  // lets each with no reason read (implicit audit 2, step 3)
  const off = [...new Set([...counts.keys(), ...Object.keys(named)])].filter(file => (counts.get(file) ?? 0) !== (named[file]?.count ?? 0))
    .map(file => `${file}: ${counts.get(file) ?? 0} closure lets, ${named[file]?.count ?? 0} named`);
  expect(off, 'a value with states is a machine in core (its table, its chart); a UI value no rule reads is named here with what it holds, and a let that is gone lowers its count').toEqual([]);
  expect(report(lines.filter(l => twoFlags.test(l.text))), 'two booleans that change together are a machine: a union in core').toEqual([]);
});

// ── the room server (server.ts) ──
const serverText = (): Promise<string> => Bun.file(`${ROOT}/server.ts`).text();
const serverLines = async (): Promise<Line[]> => (await serverText()).split('\n').map((text, i) => ({ file: 'server.ts', line: i + 1, text }));

test('server.ts keeps no room state of its own: no module-level let, Map or Set; a room\'s state lives in its store', async () => {
  // The removals kept in a module Map (`KICKS`) beside the room's `_kicked` doc were lost at a restart, and the
  // presence Map (`lastSeen`) kept every room it saw for the life of the process (audit rows 34 and 37). A module-level
  // value outlives every room and every request; what a room holds goes in the `Store`, which sweeps it with the room.
  const moduleState = /^(export\s+)?(let|var)\s|^(export\s+)?const\s.*=\s*new\s+(Map|Set|WeakMap)\b/;
  const old = ['let storeP: Promise<Store> | null = null;', 'const lastSeen = new Map<string, Map<string, number>>();', 'const KICK_MS = 20_000, KICKS = new Map<string, number>();'];
  expect(old.filter(t => moduleState.test(t)), 'the rule sees the old module state').toEqual(old);
  const hits = (await serverLines()).filter(l => moduleState.test(l.text));
  expect(report(hits), 'keep it in the Store or in a closure made per database; a rule of the server is a constant in src/core/room-server.ts').toEqual([]);
});

test('server.ts swallows no error: a catch rethrows, answers the request, or is a state the health route shows', async () => {
  // A Postgres that failed at start was one console line and a memory store, and every room vanished at the next
  // restart (audit row 33). A catch here either throws again, answers with `J(...)` (a refused request or the 500),
  // or is named below with the state it puts the error in.
  const named: Record<string, string> = {
    "event({ type: 'failed'": 'the database is down (src/core/room-server.ts): /api/health says since when and why, the log says it at each try',
    'streamClosed': 'an SSE client closed before a wake, heartbeat or close landed: drop its listener and timers',
  };
  const blocks = (src: string): { line: number; body: string }[] => [...src.matchAll(/\bcatch\b\s*(\([^)]*\))?\s*\{/g)].map(m => {
    const start = m.index! + m[0].length;
    let depth = 1, i = start;
    for (; i < src.length && depth > 0; i++) { if (src[i] === '{') depth++; else if (src[i] === '}') depth--; }
    return { line: src.slice(0, m.index).split('\n').length, body: src.slice(start, i - 1) };
  });
  const handled = (body: string) => /\bthrow\b|\breturn\s+J\(/.test(body) || Object.keys(named).some(k => body.includes(k));
  const old = "if (url) { try { return await postgresStore(url); } catch (e: any) { console.warn('[server] Postgres unavailable, using memory:', e?.message); } }";
  expect(blocks(old).filter(b => !handled(b.body)).length, 'the rule sees the old fallback').toBe(1);
  const text = await serverText();
  expect(blocks(text).length, 'the catches of server.ts are found').toBeGreaterThan(4);
  expect(blocks(text).filter(b => !handled(b.body)).map(b => `server.ts:${b.line}: catch {${b.body.trim().slice(0, 100)}}`), 'throw it again, answer the request with J(...), or make it a state the health route shows and name it here').toEqual([]);
  for (const k of Object.keys(named)) expect([k, text.includes(k)]).toEqual([k, true]);
});

test('server.ts has no any: a row, an error and a request body are read as unknown and parsed', async () => {
  // The store took plain strings and Postgres rows were `any` (audit row 36), so a row no parser of this build reads
  // reached the players as it was. The store takes RoomCode, SheetKey and DeviceId; rows go through src/core/protocol.ts.
  const any = /(:\s*any\b|\bas\s+any\b|<any>)/;
  expect(['const db: any = new Bun.SQL(url);', '} catch (e: any) {', 'rows.map((r: any): Ev => ('].filter(t => any.test(t)).length, 'the rule sees the old anys').toBe(3);
  const hits = (await serverLines()).filter(l => !isComment(l.text) && any.test(l.text));
  expect(report(hits), 'read it as unknown and parse it (src/core/protocol.ts, src/core/ids.ts)').toEqual([]);
});

// ── the app update (src/core/upgrade.ts) ──
test('the browser\'s storage is read and written only in src/edge/store.ts, beside the note the edge keeps before it', async () => {
  // Audit row 52: device memory sat beside the store in four views, each with its own try and its own swallowed failure,
  // so a full storage lost a gate's "already told" mark or the Table feed's Apply without a word. A view keeps its own
  // memory with `store.device(name)` (this phone, or `'tab'`), whose failed write is a banner as a failed save is
  // (src/core/store-life.ts `deviceFailed`). The list names each file that still reads storage itself, and why.
  const storage = /\b(localStorage|sessionStorage)\b/;
  expect(storage.test('let seen = null; try { seen = JSON.parse(localStorage.getItem(seenKey(code))); } catch { /* fresh */ }'), 'the rule sees a view reading storage').toBe(true);
  const allowed: Record<string, string> = {
    'src/edge/store.ts': 'the store',
    'src/edge/upgrade.ts': 'the note that this tab reloaded for a build, so it never reloads twice for one',
  };
  const lines = (await sourceLines('src')).filter(l => !isComment(l.text) && storage.test(l.text));
  expect(report(lines.filter(l => !(l.file in allowed))), 'keep a view\'s memory with store.device(name) (src/edge/store.ts), never with localStorage or sessionStorage').toEqual([]);
  expect(Object.keys(allowed).filter(file => !lines.some(l => l.file === file)), 'a file that no longer reads storage leaves the list').toEqual([]);
});

test('only src/edge/upgrade.ts listens to the service worker: the app update has one writer', async () => {
  // The pill listened to the worker's count on its own while upgrade.ts waited for its takeover on a 4 s timer, so the
  // two halves of one update did not know of each other (audit row 30). The update's state is the machine in
  // src/core/upgrade.ts; src/edge/upgrade.ts sends it every word of the worker, and a view reads `updateNow`.
  const listens = /serviceWorker\.(addEventListener|onmessage|oncontrollerchange)\b|\bworkers\.addEventListener\b/;
  const old = "  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e: MessageEvent) => {";
  expect(listens.test(old), 'the rule sees the pill\'s old listener').toBe(true);
  const lines = [...await sourceLines('src/edge'), ...await sourceLines('src/views'), ...(await sourceLines('src')).filter(l => l.file === 'src/app.js')];
  expect(lines.filter(l => l.file === 'src/edge/upgrade.ts' && listens.test(l.text)).length, 'the update\'s own listeners are found').toBeGreaterThan(0);
  const hits = lines.filter(l => l.file !== 'src/edge/upgrade.ts' && !isComment(l.text) && listens.test(l.text));
  expect(report(hits), 'a word of the worker is an event of the update (UpdateEvent in src/core/upgrade.ts), sent by src/edge/upgrade.ts; read the state with updateNow and onUpdate').toEqual([]);
});

// ── a view's own state (audit kind 1: a machine written as flags) ──
/**
 * The `let` (or `const`) statements a module keeps for the page: at its top, or at the top of its `register` function,
 * each as its line and its text after the keyword up to its `;`. Strings, templates, comments and regex literals are
 * stepped over, so a brace inside one does not count.
 */
function pageLets(src: string, kw: 'let' | 'const' = 'let'): { line: number; text: string }[] {
  const kwRe = new RegExp(`^${kw}\\s`);
  const out: { line: number; text: string }[] = [];
  const tpl: number[] = [];
  let depth = 0, inRegister = false, i = 0, line = 1, prev = '';
  const skipString = (q: string): void => { for (i++; i < src.length && src[i] !== q; i++) { if (src[i] === '\\') i++; else if (src[i] === '\n') line++; } i++; };
  const skipTemplate = (): void => {
    for (; i < src.length; i++) {
      if (src[i] === '\\') { i++; continue; }
      if (src[i] === '\n') line++;
      if (src[i] === '`') { i++; return; }
      if (src[i] === '$' && src[i + 1] === '{') { depth++; tpl.push(depth); i += 2; return; }
    }
  };
  while (i < src.length) {
    const c = src[i]!, two = src.slice(i, i + 2);
    if (c === '\n') { line++; i++; continue; }
    if (two === '//') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (two === '/*') { const e = src.indexOf('*/', i + 2); line += src.slice(i, e).split('\n').length - 1; i = e + 2; continue; }
    if (c === "'" || c === '"') { skipString(c); prev = 'x'; continue; }
    if (c === '`') { i++; skipTemplate(); prev = 'x'; continue; }
    if (c === '}' && tpl.length && tpl[tpl.length - 1] === depth) { tpl.pop(); depth--; i++; skipTemplate(); prev = 'x'; continue; }
    if (c === '/' && /^[(,=:[!&|?{};]?$/.test(prev)) {
      let cls = false;
      for (i++; i < src.length && (src[i] !== '/' || cls); i++) { if (src[i] === '\\') i++; else if (src[i] === '[') cls = true; else if (src[i] === ']') cls = false; }
      i++; prev = 'x'; continue;
    }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) inRegister = false; }
    else if (depth === 0 && /^export\s+function\s+register\s*\(/.test(src.slice(i, i + 40))) inRegister = true;
    else if ((depth === 0 || (depth === 1 && inRegister)) && kwRe.test(src.slice(i, i + kw.length + 1)) && !/[\w$.]/.test(src[i - 1] ?? '')) {
      out.push({ line, text: src.slice(i + kw.length + 1, src.indexOf(';', i)).replace(/\/\/.*$/gm, '').trim() });
    }
    if (!/\s/.test(c)) prev = /[\w$)\]]/.test(c) ? 'x' : c;
    i++;
  }
  return out;
}
/** The parts of a declaration list, split at its top-level commas. */
function splitTop(text: string): string[] {
  const parts: string[] = [];
  let depth = 0, from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (c === ',' && depth === 0) { parts.push(text.slice(from, i)); from = i + 1; }
  }
  parts.push(text.slice(from));
  return parts.map(p => p.trim()).filter(Boolean);
}

test('every let a view keeps for the page is named here with what it holds, and no two flags are declared together', async () => {
  // Flags set side by side became machines nobody drew: the room view's `wasRoom, wasGM`, a maker's open and edited, a
  // gesture's pressed and moved (audit kind 1, notes-implicit-U8.md). A `let` at a view module's top or in its
  // `register` lives as long as the page: each is named below with what it holds, so a new one is a choice someone
  // read. A state with more than two values, or two flags that change together, is a union or a machine in core
  // (a `TABLE`, docs/guide/machines.md), never two lets.
  const what = {
    handle: 'a handle on what the view drew or the browser gave, not a state of the game',
    drawn: 'what was drawn last, so only a change is drawn again',
    shown: 'a choice on screen in this tab, one control\'s, lost on a reload by design',
  };
  const named: Record<string, string> = {
    'bestiary.js lastHtml': what.drawn,
    'classes.js holdersSig': what.drawn,
    'classes.js offerWin': what.handle,
    'classes.js offerUi': 'ephemeral class-offer modal UI state in this tab (auto-open offer id, pending player pick, inline notice, GM local hunter selection, last room): ' + what.shown,
    'coin.js prompt': 'the GM\'s window for the coin calls: the call it asks and the calls put off (src/core/coin.ts CoinPrompt, moved only by coinPromptStep); lost on a reload by design',
    'combat.js surprised': 'the side the GM marked surprised before the start; the fight takes it at its start',
    'combat.js npcAutoTimer': 'the one timer waiting to play the current NPC\'s automatic turn (`autoDue`, `NPC_AUTO_MS`), tagged with its row id and fight tick; cleared whenever the turn moves, the tab hides, or the switch turns off',
    'combat.js tableRefusal': 'the last refusal of a player\'s move for the fight doc, its count inside it (`n`), so a repeat is told again',
    'combat.js lastBurst': 'the last threshold burst for the fight doc, its count inside it (`n`), so a repeat is drawn again',
    'combat.js root': what.handle, 'combat.js sel': what.shown, 'combat.js over': 'what is open over the map: nothing, a row\'s card or the Fight tools; one union, so two cannot be open at once', 'combat.js build': 'who holds the Build drawer (map-mount.ts BuildDrawer): the screen, or the GM\'s hand for one fight; moved only by drawerTo', 'map.js mounts': 'the count of maps mounted, for each one\'s own detail list',
    'combat.js lastOrder': what.drawn, 'combat.js shownLog': what.drawn,
 'combat.js mapView': what.handle,
    'custom.js hpSeen': 'the HP last felt, so a buzz follows only a change',
    'dice.js recent': 'the last typed rolls, kept with store.device',
    'dice.js viewInst': what.handle, 'dice.js sheetInst': what.handle, 'dice.js drawerInst': what.handle, 'dice.js isOpen': what.shown,
    'edit-guard.ts on': 'whether destructive delete controls are revealed on screen: ' + what.shown,
    'find.js uiState': 'handles and ephemeral open Find index while More is open (cleared on close, never stored): ' + what.handle,
    'forge.js A': 'the app, set by register for the module\'s helpers',
    'gates.js merged': 'the room\'s world doc this GM phone merged last',
    'gates.js soloSig': 'the room\'s solo rules this player phone last ticked on, so a doc ticks the solo clock only when they change',
    'gates.js runPhase': 'this phone\'s solo run from the tap on Enter alone until its window closes (src/core/gates/solo-run.ts, one machine, moved only by `runMoved`); page memory, as nothing of a run is stored before its one write',
    'gm.js root': what.handle, 'gm.js prepRoot': what.handle, 'gm.js activeSheet': 'the open GM sheet (Hunter Inspector or quick action sheet), one union so two cannot open at once: ' + what.shown, 'gm.js editor': what.handle,
    'gm.js awardDraft': 'the Award form\'s draft (award.ts AwardDraft), stepped only by draftStep', 'gm.js questForm': what.handle,
    'house-rules.js root': what.handle, 'house-rules.js stylePanel': 'ephemeral Table style preview id and derived-valid undo snapshot in this tab: ' + what.shown,
    'hunter.js shownHunter': what.drawn, 'hunter.js shownLevel': 'the level drawn last, so a rise is drawn as a level-up',
    'hunter.js editingTitle': what.shown, 'hunter.js lastHid': what.drawn,
    'hunter.js raiseOffered': 'the hunter the System raise window last opened for by itself, so one death opens it once; lost on a reload by design, which offers it again',
    'hunter.js lastLife': 'the active hunter\'s id and life state last seen, so only an alive-to-dead edge for the same hunter switches Status to Live',
    'intro.js state': 'the world-primer intro player state (src/core/intro.ts), moved only through pure transitions',
    'intro.js refs': what.handle,
    'inventory.js tab': what.shown,
    'inventory.js shopRank': what.shown,
    'inventory.js reveal': 'one-shot Bag or Shop item requested by global Find to scroll into view on next render: ' + what.shown,
    'journal.js view': what.handle,
    'ledger.js inkPage': what.shown,
    'ledger.js inkNotice': what.shown,
    'ledger.js gmMethod': what.shown,
    'ledger.js localDone': what.shown,
    'ledger.js hold': 'active press-and-hold gesture state (`src/core/hold.ts`), its target button/root, completion timer, and fill rAF handle',
    'ledger.js lastStep': what.drawn,
    'ledger.js primerOpen': what.shown,
    'ledger.js viewHandles': what.handle,
    'motion.ts tokens': 'the motion tokens read once from the page\'s CSS', 'motion.ts osReduce': what.handle,
    'motion.ts touchPressInstalled': 'whether the single delegated touch-press listener has been attached to document: ' + what.handle,
    'motion.ts layerEl': what.handle, 'motion.ts vigEl': what.handle, 'motion.ts bits': what.handle,
    'onboard.js root': what.handle, 'onboard.js me': what.handle,
    'onboard.js at': 'the first-run window: its step, what the step\'s tap has under way and the ? guide (src/core/onboarding.ts), moved only by go',
    'quests.js wake': 'the one timer\'s id, set for nextWake (src/core/hunter/quests.ts)',
    'quests.js tab': what.shown, 'quests.js form': 'the quest form\'s state (src/core/hunter/quest-form.ts), moved only by questFormStep through formMoved',
    'quests.js autoTitle': 'whether the quest form\'s title is still the one it made, so a pick may replace it',
    'quests.js lastReturnBanner': 'the last drawn return/Last-session banner signature so sync:docs redraws only when it changes: ' + what.drawn,
    'quests.js questForm': what.handle, 'quests.js viewEl': what.handle,
    'room.js el': what.handle, 'room.js root': what.handle, 'room.js q': what.handle, 'room.js raf': 'the frame a redraw waits for',
    'room.js lobbyNow': 'the Room view\'s two code checks and the GM\'s seat actions out (src/core/sync/lobby.ts, one value, moved only by lobbyDo)',
    'room.js pause': 'the typed code\'s pause timer, set and cleared only by the lobby\'s setTimer and clearTimer effects', 'room.js picked': what.shown,
    'skills.js revealSkill': 'one-shot skill id requested by global Find to scroll into view on next render: ' + what.shown,
    'words.js open': 'the word whose answer\'s window is on screen, so each change of the save does not open it again; the save owes the window until it closes (src/core/sync/word.ts `owedAnswer`)',
    'words.js answering': what.shown,
    'uses.js hold': 'the turn held from a command\'s tap on any screen until the room answers, refuses or drops it, or the phone leaves the room (src/core/combat/hold.ts, moved only by turnHoldStep; `command`)',
    'table.js titled': 'whether the tab\'s title says it is the player\'s turn',
    'table.js cardId': what.shown, 'table.js mapView': what.handle,
    'table.js lastDoc': what.drawn,
    'table.js pendingBursts': 'the bearers whose stacks went off in the doc just taken, drawn once the HUD shows it',
    'table.js feed': 'the GM\'s Table feed, kept in this tab with store.device',
    'table.js feedEl': what.handle, 'table.js feedSig': what.drawn, 'table.js feedOpen': what.shown,
    'takeover.js open': what.handle,
    'tooltip.ts tip': what.handle,
    'tutorial-gate.js session': 'active ephemeral Practice Gate UI session (src/core/tutorial-gate.ts state machine plus open coach bar or mini-arena window handles)',
    'ui.js actx': what.handle, 'ui.js windows': 'the windows on screen, waiting and going: the one value of src/core/windows.ts, moved only by `move`',
    'ui.js made': 'the count of windows made, for their ids',
    'workshop.js searchTimer': 'the 120 ms cross-kind search input debounce timer handle, cleared on Clear, Escape, tab switch, and redraw',
  };
  type Let = { key: string; at: string; flags: number };
  const found: Let[] = [];
  const dir = 'src/views';
  for (const name of (await readdir(`${ROOT}/${dir}`)).filter(n => /\.(js|ts)$/.test(n)).sort()) {
    for (const { line, text } of pageLets(await Bun.file(`${ROOT}/${dir}/${name}`).text())) {
      const parts = splitTop(text), flags = parts.filter(p => /=\s*(true|false|!)/.test(p)).length;
      for (const p of parts) found.push({ key: `${name} ${/^\s*([\w$]+)/.exec(p)?.[1] ?? p}`, at: `${dir}/${name}:${line}`, flags });
    }
  }
  const sample = "export function register(app) {\n  ui.css('x', `.a{b:c} ${x ? '}' : '{'}`);\n  let open = false, edited = !x;\n  const f = () => { let inner = 1; };\n  let room = null; // } a brace\n}\nlet top = 0;\nfunction other() {\n  let local = 0;\n}";
  expect(pageLets(sample).map(l => [l.line, splitTop(l.text).length]), 'the rule sees a page let and two flags together, and not a function\'s own').toEqual([[3, 2], [5, 1], [7, 1]]);
  expect(found.length, 'the lets of the views are found').toBe(Object.keys(named).length);
  expect(found.filter(l => !(l.key in named)).map(l => `${l.at}: ${l.key}`), 'name this let below with what it holds, or make the state a union or a machine in core').toEqual([]);
  expect(Object.keys(named).filter(k => !found.some(l => l.key === k)), 'a let that is gone leaves the list').toEqual([]);
  expect([...new Set(found.filter(l => l.flags > 1).map(l => l.at))], 'two flags declared together are a machine: one union of their states, or a TABLE in core').toEqual([]);
});

test('every Map, Set, list or object a view keeps for the page is named here with what it holds, and none holds a fight row\'s, hunter\'s or other saved thing\'s state', async () => {
  // A fallen monster's extraction attempts were `const tried = new Map()` in combat.js's register, keyed by the fight
  // row's id: a reload gave every corpse its tries back (audit row 39, notes-implicit-U4-combat.md). State of a row, a
  // hunter or anything the save holds lives in the save, written by a step of core. A container a view keeps for the
  // page holds only what the screen shows, so each is named below with what it holds and why it may die with the page.
  const what = {
    shown: 'a choice on screen in this tab, one control\'s, lost on a reload by design',
    drawn: 'what was drawn last, so a change is drawn as a change (a drawing cache)',
    handle: 'handles on what the view drew or the browser gave, not a state of the game',
  };
  const named: Record<string, string> = {
    'bestiary.js f': 'the codex filters on screen (rank, type, search, encountered only): ' + what.shown,
    'combat.js mapSource': 'what the GM\'s map is given: the fight\'s readers and the commands this phone sends (`MapSource`): ' + what.handle,
    'custom.js pick': 'the open identity picker\'s emblem, colour and hunter: ' + what.shown,
    'gates.js mounted': 'the Gates view\'s redraw, its paint of the solo run in flight and its open request, set by its mount: ' + what.handle,
    'odds-box.js boxes': 'each odds box on screen by its key: the engine\'s run asked there (src/core/combat/odds.ts, one machine), the fight it is drawn for, its element and who waits for its answer; never in the save: ' + what.shown,
    'room.js open': 'the roster rows whose Manage is open: ' + what.shown,
    'table.js hud': 'whether the HUD is drawn, the order and the line it drew last: ' + what.drawn,
    'table.js mapSource': 'what a player\'s map is given: the doc\'s readers and the moves this phone posts (`MapSource`): ' + what.handle,
    'coin.js fresh': 'the coins that landed while this page was open and whose result card is not closed: ' + what.shown,
    'combat.js picks': 'the target each row\'s move control and use picker start on, by row id: ' + what.shown,
    'combat.js amounts': 'the HP amount typed on a row\'s card before Damage or Heal is tapped, by row id: ' + what.shown,
    'detail.js open': 'the open detail of each list, list name to its state of src/core/detail-open.ts, the one place it is kept: ' + what.shown,
    'dice.js shown': 'the faces of the latest 20 rolls with their fates, by roll id (the log keeps the faces): ' + what.drawn,
    'gates.js asking': 'the gate news windows asked for and not answered yet, by room, kind and gate (told when answered): ' + what.shown,
    'feats.js asking': 'the feat windows asked for and not answered yet, by hunter and key (told when answered): ' + what.shown,
    'find.js providers': 'global Find providers registered by modules (`id -> FindProvider`), queried on open and never stored: ' + what.handle,
    'figure.ts mounted': 'mounted figure strip state per token element (loaded key, clip, facing, down, generation): ' + what.drawn,
    'quests.js telling': 'the windows of quests the System completed, asked for and not answered yet, by hunter and quest (told when answered): ' + what.shown,
    'quests.js returned': 'the calm return notices shown on Status after a missed-daily rollover, by hunter id (cleared on Dismiss or when the penalty ends): ' + what.shown,
    'gm.js pickers': 'the hunters ticked in the Award, Broadcast, and Quest sheets (independent Sets): ' + what.shown,
    'gm.js open': 'which GM Live and Prep folds are open in this tab: ' + what.shown,
    'gm.js gmBarFills': 'the last drawn HP/Mana/Fatigue bar fractions on GM Live slim cards and the Hunter Inspector, so drops animate the ghost trail: ' + what.drawn,
    'motion.ts running': 'the animation running on each element: ' + what.handle,
    'motion.ts dragOffsets': 'release translateY offset handed from bindSheetDrag to sheetLeave so dismissal continues without a jump: ' + what.handle,
    'motion.ts sheetDrags': 'sheets already wired with bindSheetDrag so listeners are attached once per element: ' + what.handle,
    'motion.ts marks': 'where each element was drawn before a layout change, for the move animation: ' + what.drawn,
    'motion.ts counting': 'the number an element is counting up to: ' + what.drawn,
    'motion.ts lastShown': 'the number last shown under a key, so a change counts from it: ' + what.drawn,
    'motion.ts lastShownOf': 'the number last shown in an element: ' + what.drawn,
    'motion.ts fillsOf': 'the fill a bar showed last: ' + what.drawn,
    'patch.ts bound': 'the nodes a patched list drew and what they drew: ' + what.drawn,
    'pick.js picks': 'the original option/optgroup nodes and search controls of each wrapped searchable select: ' + what.handle,
    'quests.js barsWas': 'what each objective\'s bar showed last, by quest id and objective: ' + what.drawn,
    'room.js WAITING': 'a constant: the link states the line pulses for',
    'takeover.js frozen': 'the document.body siblings frozen (inert + aria-hidden) while the takeover window is up, with their prior state for restore: ' + what.handle,
    'ui.js modalListeners': 'subscribers notified when a modal opens or the last modal closes (`onModal`): ' + what.handle,
    'ui.js newsLines': 'the maps\' news lines that take the fight\'s news while they show a fight: ' + what.handle,
    'ui.js parts': 'each window\'s parts on the page by its id (its overlay, its key handler; a System window\'s words, answer and Confirm all), kept until src/core/windows.ts says to forget it: ' + what.handle,
    'ui.js toasts': 'each toast on screen by its element, until it goes: its timer and the write a held toast makes as it ends, so the write runs once and no timer outlives it: ' + what.handle,
  };
  // Implicit audit 3, X1: page state kept in a const object with fields (room.js's `S`: two server checks, a pick, open
  // rows and a timer) escaped both page-state lints, so an object literal with fields is a container too.
  const container = /^(?:new\s+(?:Weak)?(?:Map|Set)\b|\{\s*\}|\[\s*\]|\{\s*[\w$]+\s*:)/;
  expect(container.test("{ jc: null, ic: null, hid: null, open: new Set(), t: 0 }"), 'the rule sees room.js\'s old page object').toBe(true);
  /** The containers a module keeps for the page: a const at its top or its register's top made as an empty or new Map, Set, list or object, or an object with fields. */
  const containersIn = (src: string): { line: number; name: string }[] => pageLets(src, 'const').flatMap(d => splitTop(d.text).flatMap(p => {
    const m = /^([\w$]+)\s*(?::[^=]*)?=\s*([\s\S]*)$/.exec(p);
    // an UPPER_CASE object is a constant table of words or values (KIND_LABEL), never written; any other name with fields is state
    const fields = /^\{\s*[\w$]+\s*:/.test(m?.[2]!.trim() ?? '');
    return m && container.test(m[2]!.trim()) && !(fields && /^[A-Z][A-Z0-9_]*$/.test(m[1]!)) ? [{ line: d.line, name: m[1]! }] : [];
  }));
  const old = "export function register(app) {\n  const { store, ui } = app;\n  /** Extraction attempts on a fallen monster by row id. */\n  const tried = new Map();\n  const picks = new Map();\n  function f() { const local = new Set(); }\n}\nconst top = {};";
  expect(containersIn(old).map(c => `${c.line} ${c.name}`), 'the rule sees the old Map of attempts, and not a function\'s own').toEqual(['4 tried', '5 picks', '8 top']);
  const found: { key: string; at: string }[] = [];
  const dir = 'src/views';
  for (const name of (await readdir(`${ROOT}/${dir}`)).filter(n => /\.(js|ts)$/.test(n)).sort()) {
    for (const c of containersIn(await Bun.file(`${ROOT}/${dir}/${name}`).text())) found.push({ key: `${name} ${c.name}`, at: `${dir}/${name}:${c.line}` });
  }
  expect(found.length, 'the containers of the views are found').toBe(Object.keys(named).length);
  expect(found.filter(c => !(c.key in named)).map(c => `${c.at}: ${c.key}`), 'state of a row, a hunter or a saved thing goes in the save through a step of core; a container for the screen only is named here with what it holds').toEqual([]);
  expect(Object.keys(named).filter(k => !found.some(c => c.key === k)), 'a container that is gone leaves the list').toEqual([]);
});

// ── swallowed errors (audit kind 7, unit U12) ──
type Catch = { file: string; line: number; text: string; ok: boolean };
/**
 * Each catch in a source text: a `catch` block (its binding and its body, braces matched) or a `.catch(...)` call (its
 * handler), and whether it reads its error, throws again, or gives a reason in a comment from it to the end of the
 * line where it ends.
 */
function catchesIn(file: string, src: string): Catch[] {
  const close = (from: number, open: string, shut: string): number => {
    let depth = 1, i = from;
    for (; i < src.length && depth > 0; i++) { if (src[i] === open) depth++; else if (src[i] === shut) depth--; }
    return i;
  };
  const lineOf = (at: number): number => src.slice(0, at).split('\n').length;
  const toEol = (at: number): string => { const e = src.indexOf('\n', at); return src.slice(at, e < 0 ? src.length : e); };
  /** A reason: a comment of four words or more, so `ignore`, `optional` or `gone` alone is not one. */
  const reasoned = (text: string): boolean => [...text.matchAll(/\/\/(.*)$|\/\*([\s\S]*?)\*\//gm)].some(m => (m[1] ?? m[2] ?? '').trim().split(/\s+/).filter(Boolean).length >= 4);
  const uses = (name: string | undefined, body: string): boolean => !!name && new RegExp(`\\b${name}\\b`).test(body);
  const shown = (from: number, to: number): string => src.slice(from, Math.min(to, from + 100)).replace(/\s+/g, ' ');
  const out: Catch[] = [];
  for (const m of src.matchAll(/(?<![.\w])catch\s*(?:\(\s*(\w+)[^)]*\))?\s*\{/g)) {
    const start = m.index + m[0].length, end = close(start, '{', '}'), body = src.slice(start, end - 1);
    const ok = uses(m[1], body) || /\bthrow\b/.test(body) || reasoned(src.slice(m.index, end) + toEol(end));
    out.push({ file, line: lineOf(m.index), text: shown(m.index, end), ok });
  }
  for (const m of src.matchAll(/\.catch\(/g)) {
    const start = m.index + m[0].length, end = close(start, '(', ')'), handler = src.slice(start, end - 1);
    const param = /^\s*(?:\(\s*(\w+)\s*(?::[^)]*)?\)|(\w+))\s*=>/.exec(handler), name = param?.[1] ?? param?.[2];
    const ok = (!!param && uses(name, handler.slice(param[0].length))) || reasoned(src.slice(m.index, end) + toEol(end));
    out.push({ file, line: lineOf(m.index), text: shown(m.index, end), ok });
  }
  return out;
}

test('no error is swallowed: a catch reads its error, throws it again, or says why it need not', async () => {
  // About thirty calls of another module's api answered an empty list, null or false on any throw, a death save rolled
  // its own die, `safe()` turned a throwing `when` into a default, and the worker's register and the worker's install
  // were `.catch(() => {})`: a bug looked like an empty screen, and a worker missing a file took over, with no word in
  // the console (audit rows 1, 9, 29, 80, 82). A catch in src/ or server.ts reads its error (logs it with `reported`,
  // src/edge/report.ts, or tells the player by its kind), throws it again, or carries a comment of four words or more
  // saying why the error itself is not needed (a fallback the browser forces, a typed failure the player is told).
  // Deleting the try is often the fix: app.js draws the failed part and logs it.
  const old = [
    "  const shopItems = () => { try { return app.api.inventory.shop() || []; } catch { return []; } };",
    "    try { const r = app.api.dice.roll('1d20', { label: 'Death save', who: h.name }); nat = r.natural ?? r.total; } catch { nat = rollDice({ count: 1, sides: 20 }); }",
    "const safe = (fn, dflt = true) => { try { return fn(); } catch { return dflt; } };",
    "    addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });",
    "  } catch { /* ignore */ }",
    "    await Promise.all(SHELL.map(u => c.add(u).catch(() => {}).then(() => { done++; tell(); })));",
    "    if (actx && actx.state === 'suspended') actx.resume().catch(() => {}); } catch { actx = null; }",
  ];
  expect(old.map(t => catchesIn('old', t).filter(c => !c.ok).length), 'the rule sees each old swallow').toEqual([1, 1, 1, 1, 1, 1, 2]);
  const fine = [
    "  } catch (e) { reported('sync', e); return 'server'; }",
    "    try { a = await fetchApi(); } catch (e) { if (e instanceof NoAnswer) return null; throw e; }",
    "  try { area(where).setItem(key, text); return true; } catch { return false; } // full or blocked: the caller's step says so",
    "    register().catch(e => reported('sync:worker', e));",
  ];
  expect(fine.map(t => catchesIn('fine', t).every(c => c.ok)), 'the rule passes each way of handling').toEqual([true, true, true, true]);
  const files = [...new Set((await sourceLines('src')).map(l => l.file))];
  const found = [...(await Promise.all(files.map(async f => catchesIn(f, await Bun.file(`${ROOT}/${f}`).text())))).flat(), ...catchesIn('server.ts', await serverText())];
  expect(found.length, 'the catches of src/ and server.ts are found').toBeGreaterThan(40);
  /** Catches another unit still owns, by file and line, each with its reason. Empty: none is left. */
  const allowed: Record<string, string> = {};
  const hits = found.filter(c => !c.ok && !(`${c.file}:${c.line}` in allowed)).map(c => `${c.file}:${c.line}: ${c.text}`);
  expect(hits, 'read the error (reported(where, e) in src/edge/report.ts, or tell the player by its kind), throw it again, delete the try so app.js shows the failure, or say in a comment of four words or more why the error is not needed').toEqual([]);
});

// ── kind 5 of the implicit audit: an id, a kind or a result carried as a bare string or guessed from words (U14) ──

test('a hunter is found by its id, never by its name', async () => {
  // A roll and a coin call named their hunter by `who`, its name, and the edge found the hunter by name: two hunters of
  // one name, or a renamed one, sent under the wrong hunter's key (audit row 23). The roll entry and the coin hold the
  // hunter's id (`hid`, `HunterRef`); `who` is only the words shown.
  const byName = /\b(?:hunters|monsters|rows|remotes\(\)|list\(\))\.(?:find|filter|some|findIndex)\([^)]*\.name\s*===/;
  const old = [
    '    const h = (entry?.who && store.get().hunters.find(x => x.name === entry.who)) || store.active();',
    '  const byOf = c => sync().myKey((store.get().hunters.find(h => h.name === c.who) || store.active()).id);',
  ];
  expect(old.map(t => byName.test(t)), 'the rule sees each old lookup').toEqual([true, true]);
  const hits = (await sourceLines('src')).filter(l => !isComment(l.text) && byName.test(l.text));
  expect(report(hits), 'find the hunter by the id the thing holds (a roll entry\'s `hid`, a coin\'s `hunter`, a sheet key\'s `hunterIdOf`)').toEqual([]);
});

test('no behaviour is decided by a regex on a label: a kind is set where the thing is made', async () => {
  // Whether a player's roll was damage (the feed's "Apply") was a regex on its label, and whether a monster was a gate's
  // placeholder a regex on its name: a damage roll labelled "Hit" offered nothing, and an extraction of a monster named
  // "Strike Wolf" offered damage (audit row 24, and the sweep). A roll's `kind` is set by the dice tray; a placeholder
  // carries `placeholder: true` from the spawn. A skill's badge followed the level when its label read "Lv.n": a label
  // is now the GM's words, and no label shows the level.
  const onLabel = /\.test\([\w.?]*\b(?:label|name|title|who)\b/;
  const old = [
    '    const dmg = !HEAL.test(label) && /damage|dmg|attack|strike/i.test(label);',
    "  const own = (m: SpawnMonster) => !!m.custom && !(m.type === 'Gate' && PLACEHOLDER.test(m.name));",
    "  const level = k.level + 1, label = k.label && /^lv\\.?\\s*\\d+$/i.test(k.label) ? `Lv.${level}` : k.label;",
  ];
  expect(old.map(t => onLabel.test(t)), 'the rule sees each old guess').toEqual([true, true, true]);
  const hits = [...await sourceLines('src/core'), ...await sourceLines('src/edge'), ...await sourceLines('src/views')]
    .filter(l => !isComment(l.text) && onLabel.test(l.text));
  expect(report(hits), 'store the fact where the thing is made (a kind, a mark) and read that').toEqual([]);
  // A use's toast was the fight log's line found by its words (`l.includes(\`${u.name} uses ${a.name}\`)`, audit 2 N5): a
  // reworded line toasted nothing. The fight answers the line it logged (the `used` effect); nothing finds a line by text.
  const byText = /\.(?:find|some|filter)\(\s*\w+\s*=>\s*\w+(?:\.text)?\.includes\(`/;
  expect(byText.test("    const line = newLines(before, fight()).find(l => l.includes(`${u.name} uses ${a.name}`));"), 'the rule sees the old toast').toBe(true);
  const found = [...await sourceLines('src/core'), ...await sourceLines('src/edge'), ...await sourceLines('src/views')].filter(l => !isComment(l.text) && byText.test(l.text));
  expect(report(found), 'answer the line from the step that writes it, as the fight\'s `used` effect does').toEqual([]);
  // Implicit audit 3, K1: which errors kit-parts.js showed again in a group's bottom line was a regex on their words
  // (`/^(Pick|HP|A share|...)/.test(e)`): the copy pass rewording "Pick a status." would show it twice, and a new error
  // starting "HP" was hidden. An error carries where it is shown (`{ text, at: 'row' | 'group' }`).
  const onWords = /\/\^\((?:[A-Z][\w ]*\|)+[A-Z][\w ]*\)\/\.test\(|\.test\([\w.?]*\b(?:err|errs|error|message|msg)\b/;
  expect(onWords.test("    if (err) err.textContent = errs.filter(e => !/^(Pick|HP|A share|Stacks|At least|Uses|Write the field|Rounds go)/.test(e))[0] || '';"), 'the rule sees the old bottom line').toBe(true);
  const worded = [...await sourceLines('src/core'), ...await sourceLines('src/edge'), ...await sourceLines('src/views')].filter(l => !isComment(l.text) && onWords.test(l.text));
  expect(report(worded), 'carry the fact with the error where it is made (where it is shown, its kind), never its words').toEqual([]);
});

test('no as never outside the line where a core table calls its step', async () => {
  // `sync.event(type: string, body: unknown)` cast both `as never`, so a wrong type or body compiled and was null at run
  // time (audit row 27). A table's dispatch (`step(state, event as never)`) is the one place the compiler cannot pair a
  // row's step with its event; anywhere else the type is fixed instead.
  const dispatch = /\(\s*\w+(?: as never)?,\s*(?:event|e|cmd) as never\b/;
  const old = "  const event = (type: string, body: unknown): RoomEvent | null => newEvent(type as never, body as never, { device: deviceId(), now: Date.now(), rand: Math.random() });";
  expect([/\bas never\b/.test(old) && !dispatch.test(old), dispatch.test('  return step ? step(coin, event as never) : coin;')], 'the rule sees the old cast and passes a dispatch').toEqual([true, true]);
  const hits = [...await sourceLines('src/core'), ...await sourceLines('src/edge')].filter(l => !isComment(l.text) && /\bas never\b/.test(l.text) && !dispatch.test(l.text));
  expect(report(hits), 'type the call: a generic over the table\'s key (as `event<K>(type: K, body: EventBody<K>)`), or a parser at the boundary').toEqual([]);
});

test('no any in src/core and src/edge', async () => {
  // The GM's overrides were merged by `merge(base: any, ...): any` (audit row 90): nothing checked what came out.
  // `MakerApi.open` answered `Promise<any>` and `KitFields` was `any`: open is generic over its body's answer, and the
  // kits fields are a type of their own.
  const anyType = /:\s*any\b|<any>|\bas any\b|\bany\[\]|\btype\s+\w+\s*=\s*any\b/;
  const old = [
    'const merge = (base: any, ov: Record<string, unknown>): any => {',
    '  open(o: { tag: string; title: string; build(body: HTMLElement, shell: MakerShell): MakerBody }): Promise<any>;',
    'export type KitFields = any;',
  ];
  expect(old.map(t => anyType.test(t)), 'the rule sees the old merge, the maker\'s answer and the kits fields').toEqual([true, true, true]);
  const hits = [...await sourceLines('src/core'), ...await sourceLines('src/edge')].filter(l => !isComment(l.text) && anyType.test(l.text));
  expect(report(hits), 'read the value as unknown and parse it, or name its type').toEqual([]);
});

test('one brand: only src/core/ids.ts declares the brand, and each branded name is used once', async () => {
  // Thirteen modules declared a brand symbol of their own, and `RemoteKey` and `SheetKey` were one id under two names
  // (audit row 87). A branded type is `Id<'Name'>` or `Brand<T, 'Name'>` from ids.ts; two types with one name would be
  // one type, so each name is used once.
  const lines = await sourceLines('src');
  const declares = lines.filter(l => /declare const brand\b/.test(l.text) && l.file !== 'src/core/ids.ts');
  expect(report(declares), 'import Id or Brand from src/core/ids.ts').toEqual([]);
  const names = lines.filter(l => !isComment(l.text)).flatMap(l => [...l.text.matchAll(/\b(?:Id<|Brand<[^,<>]+(?:<[^<>]*>)?,\s*)'(\w+)'>/g)].map(m => ({ name: m[1]!, at: `${l.file}:${l.line}` })));
  expect(names.length, 'the branded types are found').toBeGreaterThan(15);
  const twice = names.filter((n, i) => names.findIndex(x => x.name === n.name) !== i).map(n => `${n.at}: ${n.name}`);
  expect(twice, 'a branded name is one kind of value: use the type that has it').toEqual([]);
});

test('two stored times are compared with compareTimes, never as text', async () => {
  // The GM's unseen uses and the codex's newest entry compared ISO strings (audit row 59): right only while every time
  // is written the same way. `compareTimes` (src/core/day.ts) compares them as instants. The fight's `at` is a tick, a
  // number, so src/core/combat is not read.
  const stamp = String.raw`\.(?:at|[a-z]+At)\b`;
  const asText = new RegExp(String.raw`${stamp}\s*[<>]=?\s*[\w.]*(?:${stamp}|\bseen\b)|${stamp}[^;]*localeCompare|At\]\.filter\(Boolean\)\.sort\(\)`);
  const old = [
    "  const unseenUses = () => { const seen = store.prefs().usesSeen; return S().log.filter(l => l.kind === 'use' && l.at > seen).length; };",
    "  const own = Object.entries(codex).filter(([, r]) => !r.room).sort(([, a], [, b]) => (a.lastAt < b.lastAt ? 1 : a.lastAt > b.lastAt ? -1 : 0));",
    "      lastAt: [o2.lastAt, s.lastAt].filter(Boolean).sort().pop()!, monsterId: m.dst.id,",
    "      const fin = qs.filter(q => q.status !== 'active').sort((a, b) => String(b.doneAt || '').localeCompare(String(a.doneAt || ''))).slice(0, 3);",
  ];
  expect(old.map(t => asText.test(t)), 'the rule sees each old comparison').toEqual([true, true, true, true]);
  const hits = (await sourceLines('src')).filter(l => !l.file.startsWith('src/core/combat/') && !isComment(l.text) && asText.test(l.text));
  expect(report(hits), 'compare two stored times with compareTimes (src/core/day.ts)').toEqual([]);
});

test('a type name is exported by one module, unless this list names both with what each is', async () => {
  // Two modules exported `StatusKey` (a status's key, and a built-in's key) and two `SheetKey` (a room's key for a
  // hunter's sheet, and a number of a sheet), and two `Rank` and two `Random` stood for one thing kept twice (audit
  // row 88 and the sweep). A name now means one thing: two things have two names, and one thing is exported once.
  const lines = [...await sourceLines('src/core'), ...await sourceLines('src/edge')];
  const exported = lines.flatMap(l => { const m = /^export type ([A-Z]\w*)\b/.exec(l.text); return m ? [{ name: m[1]!, file: l.file }] : []; });
  expect(exported.length, 'the exported types are found').toBeGreaterThan(200);
  /** Names two modules export for two different things, with what each is. Empty: each such pair was renamed for what it is (notes-leftovers.md row 9). */
  const twoThings: Record<string, string> = {};
  const filesOf = (es: { name: string; file: string }[]): Map<string, string[]> => {
    const m = new Map<string, string[]>();
    for (const e of es) m.set(e.name, [...(m.get(e.name) ?? []), e.file]);
    return m;
  };
  const twiceIn = (es: { name: string; file: string }[]): string[] =>
    [...filesOf(es)].filter(([name, files]) => files.length > 1 && !(name in twoThings)).map(([name, files]) => `${name}: ${files.join(', ')}`);
  const old = [{ name: 'StatusKey', file: 'src/core/combat/effect-ops.ts' }, { name: 'StatusKey', file: 'src/core/registry/statuses.ts' }];
  expect(twiceIn(old), 'the rule sees the old pair').toEqual(['StatusKey: src/core/combat/effect-ops.ts, src/core/registry/statuses.ts']);
  const byName = filesOf(exported);
  expect(twiceIn(exported), 'give one of them another name, or import the one type from where it is defined').toEqual([]);
  const stale = Object.keys(twoThings).filter(name => (byName.get(name)?.length ?? 0) < 2);
  expect(stale, 'a name the list keeps that only one module exports now: take it off the list').toEqual([]);
});

test('a picker carries a hunter by its id or sheet key, never by a prefixed string it cuts off again', async () => {
  // Implicit audit row 57: the Job Change picker, the skill giver and the GM's fight select wrote 'l:' or 'r:' before an
  // id and sliced it off again, three readings of one fact. src/core/party.ts `pickables` lists the hunters with the id a
  // control carries (a hunter id or a sheet key, which never look alike), and `pickedRef` reads a control back.
  const prefixed = /(['"`])[rl]:\1\s*\+|`[rl]:\$\{|startsWith\(\s*['"][rl]:['"]\s*\)/;
  const old = ["value: 'r:' + r.key", 'pair(`l:${h.id}`, h.name)', "if (v.startsWith('r:')) { remote.push(v.slice(2)); continue; }"];
  expect(old.map(t => prefixed.test(t)), 'the rule sees the old prefixes').toEqual([true, true, true]);
  const hits = (await sourceLines('src/views')).filter(line => !isComment(line.text) && prefixed.test(line.text));
  expect(report(hits), 'list the hunters with pickables (src/core/party.ts) and read a control back with pickedRef').toEqual([]);
});

test('a view reads a player\'s sheet as the room\'s parser left it: no default or cut of its own on its name', async () => {
  // Implicit audit 2, N8: a player's sheet is parsed at the boundary as a Hunter (a name of 1 to 60 characters), yet
  // eleven reads guarded it again with their own default and cut, so one player was "Hunter" on one screen and "Player"
  // on another. A view reads `r.data.name`; a key with no sheet at all is party.ts `sheetName`, with its words.
  const guard = /\bdata\.name\)?\s*(\|\||\?\?)/;
  const old = ["n: String(r.data.name ?? 'Hunter').slice(0, 60)", "name: String(r.data.name || 'Hunter').slice(0, 40)", "return String((r && r.data.name) || 'hunter').slice(0, 60);"];
  expect(old.map(t => guard.test(t)), 'the rule sees the old guards').toEqual([true, true, true]);
  const hits = [...await sourceLines('src/views'), ...await sourceLines('src/edge')].filter(line => !isComment(line.text) && guard.test(line.text));
  expect(report(hits), 'read the parsed sheet\'s name as it is (src/core/protocol.ts parseSheet); a key with no sheet is party.ts sheetName').toEqual([]);
});

test('a step\'s day is day.ts stepTime: no view or edge module works out a day key from the reset hour itself', async () => {
  // Implicit audit 2, N13: "now, and today's day key at the save's reset hour" was written four times in views and the
  // link, each with a `|| 0` the save's repair already holds, so a fifth copy that differed would date a step another day.
  const own = /\bdayKey\(/;
  expect(own.test("today: dayKey(now, store.get().settings.dailyResetHour || 0), R: rules()"), 'the rule sees the old copies').toBe(true);
  const lines = [...await sourceLines('src/views'), ...await sourceLines('src/edge')];
  const hits = lines.filter(line => !isComment(line.text) && own.test(line.text));
  expect(report(hits), 'date a step with stepTime(save, now) from src/core/day.ts').toEqual([]);
});

test('"no job" is null: nothing compares a hunter\'s job with a word', async () => {
  // Implicit audit 3, H9: "no job" was the string 'None', compared in three views and the roster, so a job a GM typed as
  // "None" read as none and a rename of the default would show on every sheet. save.ts `jobOf` reads a job; null is none.
  const word = /\bjob\s*[!=]==?\s*['"]None['"]/;
  expect(word.test("[h.job !== 'None' ? h.job : '', t ? t.name : '']"), 'the rule sees the old compare').toBe(true);
  const hits = (await sourceLines('src')).filter(line => !isComment(line.text) && word.test(line.text));
  expect(report(hits), 'a hunter with no job holds null (save.ts jobOf); show the job when it is not null').toEqual([]);
});

test('no placeholder words are left marked', async () => {
  // Units left their words as placeholders marked TODO(copy), about 200 of them, and the wording pass read each once
  // against one glossary and voice (docs/agent-handoff/copy-tasks.md). A marked line ships words nobody has read. Write
  // the final words now, by that file's voice and glossary; a question for the owner goes in docs/agent-handoff/for-the-owner.md.
  const mark = /TODO\(copy\)/;
  expect(mark.test("      if (!sent.ok) ui.toast('Warning', 'Not sent.'); // TODO(copy): a skill given while this phone is in no room"), 'the rule sees a marked line').toBe(true);
  const text = /\.(ts|js|html|css|json|webmanifest|svg|txt)$/;
  const files = [...(await readdir(`${ROOT}/src`, { recursive: true })).map(n => `src/${n}`), ...(await readdir(`${ROOT}/public`, { recursive: true })).map(n => `public/${n}`), 'server.ts']
    .filter(f => text.test(f)).sort();
  const hits: Line[] = [];
  for (const file of files) (await Bun.file(`${ROOT}/${file}`).text()).split('\n').forEach((t, i) => { if (mark.test(t)) hits.push({ file, line: i + 1, text: t }); });
  expect(files.length, 'the rule reads the app\'s files').toBeGreaterThan(50);
  expect(report(hits), 'write the final words by the voice and the glossary in docs/agent-handoff/copy-tasks.md, and delete the mark').toEqual([]);
});

test('only chronicle.ts\'s record writes a hunter\'s inbox of facts, and only the notice step empties it', async () => {
  // A fact is recorded by the one function that does its thing, in that thing's write, and taken by the store's notice
  // step in the same write (docs/agent-handoff/features/notes-1-feats.md 4.1). A second writer of the inbox would record
  // a fact twice or drop one; a second reader would count one twice. Record a fact with `record(h, fact)`.
  const write = /\binbox\s*(:|[-+]?=(?!=))|\.inbox\.(push|splice|pop|shift|length\s*=)/;
  expect(write.test("return { ...h, chronicle: { ...h.chronicle, inbox: [...h.chronicle.inbox, f] } };"), 'the rule sees an inbox written').toBe(true);
  expect(write.test("if (!h.chronicle.inbox.length || c.held(save, h.id)) return h;"), 'and not one read').toBe(false);
  const owners = ['src/core/hunter/chronicle.ts', 'src/core/hunter/noticed.ts'];
  const hits = (await sourceLines('src')).filter(line => !owners.includes(line.file) && !isComment(line.text) && write.test(line.text));
  expect(report(hits), 'record a fact with chronicle.ts `record`; the store\'s `noticed` takes it').toEqual([]);
});

test('only src/core/hunter/crystal.ts writes a hunter\'s mana crystal balance', async () => {
  // Single writer for Hunter.crystal (economy unit 3): every live balance change goes through crystal.ts (`addCrystal`,
  // `setCrystal`, `sellCrystal`). hunter.ts holds the default (`newHunter`) and boundary repair (`fixHunter`).
  const owners = ['src/core/hunter/crystal.ts', 'src/core/hunter/hunter.ts'];
  const write = /\bh\.crystal\s*[-+]?=(?!=)|\{\s*\.\.\.(?:h|x|hunter)\b[^}]*\bcrystal\s*:/;
  expect(write.test('h.crystal = 50;'), 'the rule sees a direct write on h.crystal').toBe(true);
  expect(write.test('return { ...h, crystal: h.crystal + 10 };'), 'the rule sees a spread write on h.crystal').toBe(true);
  expect(write.test('if (h.crystal > 0) return h.crystal;'), 'and ignores reads').toBe(false);
  const hits = (await sourceLines('src')).filter(line => !owners.includes(line.file) && !isComment(line.text) && write.test(line.text));
  expect(report(hits), 'change a hunter\'s mana crystal only through src/core/hunter/crystal.ts (addCrystal, setCrystal, sellCrystal)').toEqual([]);
});

test('only src/core/hunter/guild.ts writes a hunter\'s guild membership', async () => {
  // Single writer for Hunter.guild (economy unit 4): every live membership change goes through guild.ts (`setGuild`,
  // `guildStep`). hunter.ts holds the default (`newHunter`) and boundary repair (`fixHunter`).
  const owners = ['src/core/hunter/guild.ts', 'src/core/hunter/hunter.ts'];
  const write = /\bh\.guild\s*=(?!=)|\{\s*\.\.\.(?:h|x|hunter)\b[^}]*\bguild\s*:/;
  expect(write.test('h.guild = null;'), 'the rule sees a direct write on h.guild').toBe(true);
  expect(write.test('return { ...h, guild: null };'), 'the rule sees a spread write on h.guild').toBe(true);
  expect(write.test('if (h.guild) return h.guild.archetype;'), 'and ignores reads').toBe(false);
  const hits = (await sourceLines('src')).filter(line => !owners.includes(line.file) && !isComment(line.text) && write.test(line.text));
  expect(report(hits), 'change a hunter\'s guild only through src/core/hunter/guild.ts (setGuild, guildStep)').toEqual([]);
});

test('only src/core/story/run.ts writes a story run', async () => {
  // A story moves only when the GM taps (notes-1-stories.md 3.4): its run on the GM's save has one writer, the machine's
  // `storyMove` in run.ts, so no notice step, quest, timer, room message or view can move it. save.ts holds the field's
  // type, its default and its repair. Move a story with a tap in src/views/stories.js, through `storyMove`.
  const owners = ['src/core/story/run.ts', 'src/core/save.ts'];
  const write = /\bstoryRuns\s*(:|=(?!=))|\.storyRuns\.(push|splice|pop|shift|unshift|length\s*=)/;
  expect(write.test('return { ...save, storyRuns: [...save.storyRuns, run] };'), 'the rule sees a run written by spread').toBe(true);
  expect(write.test("const live = save.storyRuns.filter(r => r.state.at === 'running');"), 'and not one read').toBe(false);
  const hits = (await sourceLines('src')).filter(line => !owners.includes(line.file) && !isComment(line.text) && write.test(line.text));
  expect(report(hits), 'a run changes only through storyMove in src/core/story/run.ts, called from a tap in src/views/stories.js').toEqual([]);
});

test('a story moves only from src/views/stories.js', async () => {
  // Every event of a story's machine is a tap of the GM's (notes-1-stories.md 3.4): its step is named only where it is
  // written (run.ts) and where a tap calls it (stories.js), so the store, the room's appliers, the quests, the feats, the
  // gates and the one timer cannot move a story, since none of them can reach its step.
  const owners = ['src/core/story/run.ts', 'src/views/stories.js'];
  const names = /\b(storyMove|runStep)\b/;
  const hits = (await sourceLines('src')).filter(line => !owners.includes(line.file) && !isComment(line.text) && names.test(line.text));
  expect(report(hits), 'a story moves only on the GM\'s tap: call storyMove from a button of src/views/stories.js').toEqual([]);
});

test('a doc comment sits over what it describes', async () => {
  // About fifteen doc comments in src/core sat over another doc comment, left behind when a declaration moved or a new one
  // was put between a comment and its own (notes-1-feats.md 17.10). An editor shows such a comment on nothing, and a reader
  // takes it for the next declaration's. A doc comment is followed by its declaration, never by another doc comment. A
  // JSDoc `@typedef` block is a declaration itself and describes nothing under it, so a run of them is fine.
  const stacked = /\/\*\*(?:[^*]|\*(?!\/))*\*\/(?=\s*\/\*\*)/g;
  expect('/** One. */\n\n/** Two. */\nconst two = 2;'.match(stacked), 'the rule sees a doc comment over another').toEqual(['/** One. */']);
  expect('/** One. */\nconst one = 1;\n/** Two. */\nconst two = 2;'.match(stacked), 'and not two over their own').toBeNull();
  expect('/** One. */\nconst one = /** @type {number} */ (1);\n/** Two. */\nconst two = 2;'.match(stacked), 'nor a cast before a doc comment that has its own').toBeNull();
  const describes = (block: string) => !/@typedef\b/.test(block);
  expect(['/** @typedef {number} N */', '/**\n * A count.\n * @typedef {number} N\n */', '/** One. */'].map(describes), 'a typedef block describes nothing under it').toEqual([false, false, true]);
  const files = [...(await readdir(`${ROOT}/src`, { recursive: true })).map(n => `src/${n}`), 'server.ts'].filter(f => /\.(ts|js)$/.test(f)).sort();
  const hits: Line[] = [];
  for (const file of files) {
    const text = await Bun.file(`${ROOT}/${file}`).text();
    for (const m of text.matchAll(stacked)) if (describes(m[0])) hits.push({ file, line: text.slice(0, m.index).split('\n').length, text: m[0].split('\n')[0]! });
  }
  expect(files.length, 'the rule reads the app\'s files').toBeGreaterThan(50);
  expect(report(hits), 'this doc comment describes nothing: the next thing under it is another doc comment. Read the declarations near it, move it to sit right over the one it describes, and change no code').toEqual([]);
});

test('AGENTS.md is an index of at most 150 lines that names every file of docs/guide/ and only files that exist', async () => {
  const text = await Bun.file(`${ROOT}/AGENTS.md`).text();
  const lines = text.replace(/\n$/, '').split('\n').length;
  const named = [...new Set([...text.matchAll(/docs\/guide\/[a-z-]+\.md/g)].map(m => m[0]))];
  const files = (await readdir(`${ROOT}/docs/guide`)).filter(name => name.endsWith('.md')).map(name => `docs/guide/${name}`);
  const missing = named.filter(path => !files.includes(path));
  const unnamed = files.filter(path => !named.includes(path));
  expect(lines, 'AGENTS.md is loaded into every session. Move the long part into the docs/guide file of its area and leave one line for it in "Where to look".').toBeLessThanOrEqual(150);
  expect(missing, 'AGENTS.md names a guide file that does not exist. Fix the path or add the file.').toEqual([]);
  expect(unnamed, 'a guide file is not named in AGENTS.md "Where to look". Add one line that names it and says what is in it.').toEqual([]);
});

test('no test opens a file under docs/agent-handoff/', async () => {
  // A push of only the lead's notes runs the typecheck and no unit test (`planOf`, scripts/ci-plan.ts). That holds only
  // while no test can read a note: here, no file of tests/ or scripts/ nor server.ts names the folder outside a comment,
  // and none lists docs/ as a whole, except `tests/qd-rows.test.ts` and `scripts/qd.ts` reading `docs/agent-handoff/questionable-decisions.md`
  // (excluded from `isNotes` in scripts/ci-plan.ts so edits to it run unit tests). src/ is left out: core touches no file
  // and the views run in a browser. To read another note from a test, move what the test needs into docs/guide/ or
  // tests/fixtures/, or take it out of `isNotes` in `planOf`.
  const NAMES_IT: Readonly<Record<string, string>> = {
    'scripts/ci-plan.ts': 'tells a push of notes by its paths; it opens nothing',
    'tests/ci-plan.test.ts': 'gives the plan paths as text; it opens nothing',
    'tests/lint.test.ts': 'this rule, and a message that tells a person where the glossary is',
  };
  const lines = [...await sourceLines('scripts'), ...await sourceLines('tests')];
  (await Bun.file(`${ROOT}/server.ts`).text()).split('\n').forEach((text, i) => lines.push({ file: 'server.ts', line: i + 1, text }));
  const code = lines.filter(line => !isComment(line.text));
  const names = (text: string) => /agent-handoff/.test(text);
  const opens = (text: string) => /\b(Bun\.file|readFile\w*|readdir\w*|import|require|fetch|open\w*|createReadStream)\s*\(|\bfrom\s+['"]/.test(text);
  const wholeDocs = (text: string) => /readdir\w*\([^)]*\bdocs\/?['"`]/.test(text);
  const readsQd = (line: Line) => (line.file === 'tests/qd-rows.test.ts' || line.file === 'scripts/qd.ts') && /docs\/agent-handoff\/questionable-decisions\.md/.test(line.text) && !wholeDocs(line.text);
  expect(opens("const t = await Bun.file(`${ROOT}/docs/agent-handoff/handoff.md`).text();") && names('docs/agent-handoff/handoff.md'), 'the rule sees a read').toBe(true);
  expect(wholeDocs("await readdir(`${ROOT}/docs`, { recursive: true })"), 'the rule sees docs/ listed whole').toBe(true);
  expect(wholeDocs("await readdir(`${ROOT}/docs/guide`)"), 'the rule lets a named folder of docs/ be listed').toBe(false);
  const outside = code.filter(line => names(line.text) && !(line.file in NAMES_IT) && !readsQd(line));
  const reads = code.filter(line => line.file !== 'tests/lint.test.ts' && !readsQd(line) && ((names(line.text) && opens(line.text)) || wholeDocs(line.text)));
  expect(report(outside), 'this file names docs/agent-handoff/ outside a comment. If it opens nothing there, add it to NAMES_IT with why; if it reads a note, see the comment above').toEqual([]);
  expect(report(reads), 'a test or a script reads the notes, so a push of notes could change a test: see the comment above').toEqual([]);
});

test('a view that mounts the battle map destroys it when it takes the map\'s box off the page', async () => {
  // A map mounted in a box listens to the window's resize, the hotbar's observer and the news line, and nothing tells it
  // that the box left the page: a player's switch between list and map left a map behind each time, still listening
  // (audit BUG-views-8). The screen that mounts it keeps the map it mounted and calls its `destroy` (map-mount.ts `gone`)
  // where it replaces the box's markup.
  const lines = (await sourceLines('src/views')).filter(line => !isComment(line.text));
  const mounting = [...new Set(lines.filter(line => /\bmap\.mount\(/.test(line.text)).map(line => line.file))];
  expect(mounting.length, 'the map is mounted somewhere').toBeGreaterThan(0);
  const keeping = new Set(lines.filter(line => /\.destroy\(\)/.test(line.text)).map(line => line.file));
  expect(mounting.filter(file => !keeping.has(file)), 'call the map view\'s destroy() before replacing its box').toEqual([]);
});

test('the Gates view makes a solo fight only by soloFight: the odds a card shows and the run play the one fight', async () => {
  // A run's foes are harder than the table's by `RULES.solo.autoHarder`, which soloFight (src/core/gates/solo.ts) applies.
  // A row built or a fight added in the view would be a second builder: its odds could be of one fight and its run of another.
  const lines = (await sourceLines('src/views')).filter(line => line.file === 'src/views/gates.js' && !isComment(line.text));
  expect(lines.filter(line => /\bsoloFight\s*\(/.test(line.text)).length, 'the rule sees the card\'s soloFight and the run\'s').toBe(2);
  const built = lines.filter(line => /\b(hunterRow|monsterRows|shadowRow|remoteShadowRow|remoteRow)\s*\(|(?<![.\w$])reduce\s*\(|type:\s*'add'/.test(line.text));
  expect(report(built), 'build a solo run\'s fight with soloFight in src/core/gates/solo.ts, for the odds box and for the run').toEqual([]);
});

test('a solo run\'s odds and its run are played by the rules soloFight gave its fight, never by other rules', async () => {
  // soloFight answers the fight with its rules (`made.R`: the phone's with the room's statuses laid over them). The odds
  // box once played a solo gate by the phone's own rules and the run by `made.R`: a status on a row at the start rides in
  // the fight, but one read as the fight plays (a summon's) split them on a world gate whose GM edited it. The card hands the box
  // soloFight's answer whole (`OddsApi.paintSolo`, which takes no rules), and the run plays every step by `made.R`.
  const lines = (await sourceLines('src/views')).filter(line => line.file === 'src/views/gates.js' && !isComment(line.text));
  const count = (text: string, re: RegExp): number => (text.match(re) ?? []).length;
  const table = lines.filter(line => /\.odds\.paint\s*\(/.test(line.text));
  expect(report(table), 'give a solo gate\'s odds box soloFight\'s answer by app.api.odds.paintSolo: paint plays by the phone\'s rules').toEqual([]);
  const solo = lines.filter(line => /\.odds\.paintSolo\s*\(/.test(line.text));
  expect(solo.length, 'the rule sees the card\'s paintSolo').toBe(1);
  expect(report(solo.filter(line => !/\.odds\.paintSolo\s*\([^;]*,\s*[\w.]*\bmade\s*\)/.test(line.text))), 'hand paintSolo the card\'s soloFight answer as it came').toEqual([]);
  const plays = lines.filter(line => /\b(oddsStep|progressOf)\s*\(/.test(line.text));
  expect(plays.length, 'the rule sees the run\'s play').toBeGreaterThan(0);
  const other = plays.filter(line => count(line.text, /\b(oddsStep|progressOf)\s*\(/g) !== count(line.text, /,\s*made\.R\s*\)/g));
  expect(report(other), 'play a solo run by made.R, the rules soloFight gave its fight').toEqual([]);
});

// A rule that a fight forbids an act (the System's raise, a crystal's revive, a trade) held only by a view's own check
// is past the first time two room messages arrive in the other order: on Nov 22 the System's raise window opened, and
// Rise raised the hunter, while the GM's fight held it (public run 45072456140), because only src/views/hunter.js asked
// `fightOf` and the step `systemRaise` did not. So the step in core refuses (`held`), with its table test, and a view
// asks `fightOf`/`heldIn`/`isHeld` only to draw or to pick a route. Each file's count of calls is listed; a change that
// adds a call fails here until the refusal is in the core step it guards and the number is raised in the same commit,
// naming the step's test:
// - hunter.js (+5 `heldIn` calls): `systemRaise` (`tests/revive-standing.test.ts`), `setJob` (`tests/classes.test.ts`,
//   `tests/class-view.test.ts`), `confirmPoints` (`tests/respec.test.ts`).
// - classes.js (19 calls, the `holderInFight` wrapper's two callers among them): `setJob`, `swapClass`, `buyClassNode`, `flipClassFork` (`tests/classes.test.ts`,
//   `tests/class-view.test.ts`), `claimUniqueClass`, `releaseUniqueClass`, `reassignUniqueClass` (`tests/class-holders.test.ts`), `pickClassFromOffer` (`tests/class-offer.test.ts`).
// - tutorial-gate.js (2 calls: `fightOf` for display/session guard and `heldIn` inside `store.apply`): `completeTutorialGate` (`tests/tutorial-gate.test.ts`).
const FIGHT_ASKS: Readonly<Record<string, number>> = {
  'src/views/quests.js': 3, 'src/views/custom.js': 1, 'src/views/coin.js': 1, 'src/views/trade.js': 1, 'src/views/effects.js': 1,
  'src/views/hunter.js': 11, 'src/views/stories.js': 2, 'src/views/gates.js': 1, 'src/views/inventory.js': 2, 'src/views/gm.js': 3,
  'src/views/classes.js': 19, 'src/views/tutorial-gate.js': 2,
};
test('a view adds no new question of whether a fight holds a hunter: the step in core refuses, and the view only draws it', async () => {
  const counts: Record<string, number> = {};
  for (const line of await sourceLines('src/views')) {
    if (isComment(line.text)) continue;
    const n = (line.text.match(/\b(?:fightOf|heldIn|isHeld|holderInFight)\s*\(/g) ?? []).length;
    if (n) counts[line.file] = (counts[line.file] ?? 0) + n;
  }
  const over = Object.entries(counts).filter(([file, n]) => n > (FIGHT_ASKS[file] ?? 0))
    .map(([file, n]) => `${file}: ${n} calls of fightOf/heldIn/isHeld/holderInFight, ${FIGHT_ASKS[file] ?? 0} listed. If the new call allows or refuses a write, put the refusal in the core step it guards (as grant.ts systemRaise refuses 'held', tested in tests/revive-standing.test.ts) and then raise this file's number in FIGHT_ASKS.`);
  expect(over).toEqual([]);
});

// Only the fight/table views read sync.doc('fight') directly; every other view asks whether a fight holds a hunter
// through app.api.hunter.fightOf/heldIn (fightHold + gmHolds), so GM fights heard via vitals before the doc lands and
// per-hunter local fight holds are never missed.
const FIGHT_DOC_VIEWS = new Set(['src/views/combat.js', 'src/views/gm.js', 'src/views/table.js', 'src/views/uses.js']);
test('only fight/table views read sync.doc(\'fight\') directly: every other view asks fightOf/heldIn', async () => {
  const bad = (await sourceLines('src/views')).filter(l => !isComment(l.text) && !FIGHT_DOC_VIEWS.has(l.file) && /\.doc\(\s*['"]fight['"]\s*\)/.test(l.text));
  expect(report(bad), 'read fight hold through app.api.hunter.fightOf or heldIn (fightHold + gmHolds), never sync.doc(\'fight\')').toEqual([]);
});

// Item sync PR 2 (Fable's final verdict, section 3, step 8): an item is read by its def id through item-book.ts, so a
// second reader of the item book or of the built-in seeds would read a def without its kit's numbers, its live statuses
// or its fallback order. Each file's count of `R.items` reads is listed (rules.ts builds the book, stash.ts lays a
// goods' defs under it, pack.ts's `R` is the status walks' table); a new reader fails here until it goes through
// item-book.ts `resolveDef`/`resolveItem`/`resolveGrant` or inventory.ts `bagOf`.
const ITEM_BOOK_READS: Readonly<Record<string, number>> = { 'src/core/rules.ts': 1, 'src/core/trade/stash.ts': 1, 'src/core/pack.ts': 2 };
test('only item-book.ts reads R.items and BUILT_IN_ITEMS: every other reader resolves an item through it', async () => {
  const counts: Record<string, number> = {}, seeds: Line[] = [];
  for (const line of [...await sourceLines('src'), ...(await Bun.file(`${ROOT}/server.ts`).text()).split('\n').map((text, i) => ({ file: 'server.ts', line: i + 1, text }))]) {
    if (isComment(line.text) || line.file === 'src/core/registry/item-book.ts') continue;
    const n = (line.text.match(/\bR\.items\b|\brules\(\)\.items\b/g) ?? []).length;
    if (n) counts[line.file] = (counts[line.file] ?? 0) + n;
    if (line.file !== 'src/core/registry/items.ts' && /\bBUILT_IN_ITEMS\b/.test(line.text)) seeds.push(line);
  }
  const over = Object.entries(counts).filter(([file, n]) => n > (ITEM_BOOK_READS[file] ?? 0)).map(([file, n]) => `${file}: ${n} reads of R.items, ${ITEM_BOOK_READS[file] ?? 0} listed`);
  expect(over, 'read an item through item-book.ts resolveDef/resolveItem/resolveGrant or inventory.ts bagOf, never R.items').toEqual([]);
  expect(report(seeds), 'read a built-in item through item-book.ts (builtInDefData, resolveDef), never BUILT_IN_ITEMS').toEqual([]);
});
test('library.items and heardItems each have one writer: library.ts saveItemDef/removeItemDef and item-refs.ts heardStep', async () => {
  const lib = /\blibrary\.items\s*=(?!=)|library:\s*\{\s*\.\.\.[\w.]*library,\s*items\b/, heard = /\bheardItems\s*(?:=(?!=)|:(?!\s*Record))/;
  expect(lib.test('{ ...save, library: { ...save.library, items: rest } }') && heard.test('{ ...save, heardItems: next }') && !heard.test('heardItems: Record<ItemDefId, ItemDefData>;'), 'the rule sees a spread write and not a type').toBe(true);
  const libOwners = ['src/core/library.ts', 'src/core/item-refs.ts', 'src/core/save.ts', 'src/core/pack.ts'], heardOwners = ['src/core/item-refs.ts', 'src/core/save.ts'];
  const lines = (await sourceLines('src')).filter(l => !isComment(l.text));
  expect(report(lines.filter(l => !libOwners.includes(l.file) && lib.test(l.text))), 'write library.items only through library.ts saveItemDef or removeItemDef (save.ts repairs it, pack.ts merges into it, item-refs.ts rekeys it)').toEqual([]);
  expect(report(lines.filter(l => !heardOwners.includes(l.file) && heard.test(l.text))), 'write heardItems only through item-refs.ts heardStep').toEqual([]);
});

// The voice rules a machine can check (docs/guide/voice.md, the owner, Nov 22: "I shouldn't have to guess", "Don't be clever").
// Each reads the words of every string and template literal in src/views, src/core, src/edge and src/app.js that reads as
// prose, never comments or code. Subtle judgment calls (clever lines, idioms, unclear labels) stay in voice.md.
type Words = { file: string; line: number; text: string; part?: number };

/** The string and template-literal text of a source file, with the line each starts on. A regex literal is skipped. */
function literalsOf(file: string, src: string): Words[] {
  const out: Words[] = [];
  let i = 0, line = 1, prev = '', word = '', depth = 0;
  const holes: number[] = []; // the brace depth at each open ${ of a template
  const step = () => { if (src[i] === '\n') line++; i++; };
  /** Reads template text from i (past the backtick or the closing brace of a hole) to the end of the template or the next hole. */
  let part = 0;
  const templateText = () => {
    const start = line, at = part++; let buf = '';
    while (i < src.length) {
      const c = src[i]!;
      if (c === '\\') { buf += src[i + 1] ?? ''; step(); step(); continue; }
      if (c === '`') { step(); part = 0; break; }
      if (c === '$' && src[i + 1] === '{') { step(); step(); holes.push(depth); depth++; break; }
      buf += c; step();
    }
    out.push({ file, line: start, text: buf, part: at });
  };
  while (i < src.length) {
    const c = src[i]!, n = src[i + 1];
    if (c === '/' && n === '/') { while (i < src.length && src[i] !== '\n') step(); continue; }
    if (c === '/' && n === '*') { step(); step(); while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) step(); step(); step(); continue; }
    if (c === '"' || c === "'") {
      const start = line; let buf = ''; step();
      while (i < src.length && src[i] !== c && src[i] !== '\n') { if (src[i] === '\\') { buf += src[i + 1] ?? ''; step(); step(); continue; } buf += src[i]; step(); }
      step(); out.push({ file, line: start, text: buf, part: holes.length ? 1 : 0 }); prev = 'x'; word = ''; continue;
    }
    if (c === '`') { step(); if (!holes.length) part = 0; templateText(); prev = 'x'; word = ''; continue; }
    if (c === '/' && (prev === '' || /[(,=:[!&|?{};+\-*%<>~^]/.test(prev) || /^(return|typeof|case|in|of|void|yield|await)$/.test(word))) {
      step(); let cls = false;
      while (i < src.length && src[i] !== '\n') { const d = src[i]; if (d === '\\') { step(); step(); continue; } if (d === '[') cls = true; else if (d === ']') cls = false; else if (d === '/' && !cls) break; step(); }
      step(); prev = 'x'; word = ''; continue;
    }
    if (c === '{') depth++;
    if (c === '}') {
      depth--;
      if (holes.length && holes[holes.length - 1] === depth) { holes.pop(); step(); templateText(); prev = 'x'; word = ''; continue; }
    }
    if (/[A-Za-z_$0-9]/.test(c)) word = /[A-Za-z_$0-9]/.test(prev) ? word + c : c;
    if (!/\s/.test(c)) prev = c;
    step();
  }
  return out;
}

const looksLikeProse = (t: string): boolean => {
  const s = t.replace(/<[^>]*>/g, ' ').replace(/&[a-z]+;|&#\d+;/g, ' ').trim();
  if (!/[A-Za-z]{2,}\s+[A-Za-z]{2,}/.test(s)) return false;
  if (/[{}]|(^|[\s;])[a-z-]+:\s*[^\s;]+;/.test(s)) return false; // a style sheet or a style attribute
  if (/=>|\bfunction\b|\bconst\b|\breturn\b|===/.test(s)) return false; // code inside a string
  return true;
};

/**
 * String and template literals of a source file with each template's static parts joined across `${...}` holes.
 * A hole after a word stem (`fight${s}`) attaches with no space, a hole before `-` (`${n}-day`) puts `2`, and any other
 * hole puts ` 2 `, so multi-word rules see the full clause while nested quoted strings inside holes are still emitted.
 * Templates starting with a console tag (`[sync]`, `[server]`) are skipped along with strings nested inside them.
 */
function joinedLiteralsOf(file: string, src: string): Words[] {
  const out: Words[] = [];
  let i = 0, line = 1, prev = '', word = '', depth = 0;
  const holes: { depth: number; start: number; buf: string; tagged: boolean }[] = [];
  const step = () => { if (src[i] === '\n') line++; i++; };
  const templateChunk = (tpl: { depth: number; start: number; buf: string; tagged: boolean }, isFirst: boolean) => {
    let buf = '', ended = false;
    while (i < src.length) {
      const c = src[i]!;
      if (c === '\\') { buf += src[i + 1] ?? ''; step(); step(); continue; }
      if (c === '`') { step(); ended = true; break; }
      if (c === '$' && src[i + 1] === '{') { step(); step(); break; }
      buf += c; step();
    }
    if (isFirst) tpl.tagged = /^\[\w+\]/.test(buf);
    if (!isFirst && tpl.buf.length > 0) {
      if (/[A-Za-z]$/.test(tpl.buf)) tpl.buf += '';
      else if (/^-/.test(buf)) tpl.buf += '2';
      else tpl.buf += ' 2 ';
    }
    tpl.buf += buf;
    if (ended) {
      if (!tpl.tagged) out.push({ file, line: tpl.start, text: tpl.buf, part: holes.length ? 1 : 0 });
    } else {
      holes.push(tpl);
      depth++;
    }
  };
  while (i < src.length) {
    const c = src[i]!, n = src[i + 1];
    if (c === '/' && n === '/') { while (i < src.length && src[i] !== '\n') step(); continue; }
    if (c === '/' && n === '*') { step(); step(); while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) step(); step(); step(); continue; }
    if (c === '"' || c === "'") {
      const start = line; let buf = ''; step();
      while (i < src.length && src[i] !== c && src[i] !== '\n') { if (src[i] === '\\') { buf += src[i + 1] ?? ''; step(); step(); continue; } buf += src[i]; step(); }
      step();
      if (!holes.length || !holes[holes.length - 1]!.tagged) out.push({ file, line: start, text: buf, part: holes.length ? 1 : 0 });
      prev = 'x'; word = ''; continue;
    }
    if (c === '`') { step(); templateChunk({ depth, start: line, buf: '', tagged: false }, true); prev = 'x'; word = ''; continue; }
    if (c === '/' && (prev === '' || /[(,=:[!&|?{};+\-*%<>~^]/.test(prev) || /^(return|typeof|case|in|of|void|yield|await)$/.test(word))) {
      step(); let cls = false;
      while (i < src.length && src[i] !== '\n') { const d = src[i]; if (d === '\\') { step(); step(); continue; } if (d === '[') cls = true; else if (d === ']') cls = false; else if (d === '/' && !cls) break; step(); }
      step(); prev = 'x'; word = ''; continue;
    }
    if (c === '{') depth++;
    if (c === '}') {
      depth--;
      if (holes.length && holes[holes.length - 1]!.depth === depth) {
        const tpl = holes.pop()!; step(); templateChunk(tpl, false); prev = 'x'; word = ''; continue;
      }
    }
    if (/[A-Za-z_$0-9]/.test(c)) word = /[A-Za-z_$0-9]/.test(prev) ? word + c : c;
    if (!/\s/.test(c)) prev = c;
    step();
  }
  return out;
}

/**
 * The owner's read-aloud world primer body (`WORLD_PRIMER` in `src/core/first-run.ts`) is in-world speech and exempt from
 * UI voice lints (`docs/guide/voice.md`). Drawer labels (`PRIMER_WORDS`, `src/views/onboard.js`) stay linted.
 */
const EXEMPT_PRIMER_BODY = new Set(WORLD_PRIMER.map(p => p.replace(/\s+/g, ' ').trim()));

async function proseLiterals(): Promise<Words[]> {
  const files = [
    ...(await readdir(`${ROOT}/src`, { recursive: true })).filter(n => /^(views|core|edge)\/.*\.(ts|js)$/.test(n) && !n.endsWith('.d.ts')),
    'app.js',
  ].sort();
  const all: Words[] = [];
  for (const name of files) {
    const src = await Bun.file(`${ROOT}/src/${name}`).text();
    for (const w of joinedLiteralsOf(`src/${name}`, src)) {
      const text = w.text.replace(/&mdash;|&#8212;/g, '\u2014').replace(/&ndash;/g, '\u2013').replace(/&[a-z]+;|&#\d+;/g, ' ');
      for (const m of text.matchAll(/[^<>]+/g)) {
        const piece = m[0];
        if (looksLikeProse(piece)) {
          const cleaned = piece.replace(/\s+/g, ' ').trim();
          if (name === 'core/first-run.ts' && EXEMPT_PRIMER_BODY.has(cleaned)) continue;
          if (name === 'core/intro-cards.ts' && WORLD_PRIMER.some(p => p.includes(cleaned))) continue;
          const pieceLine = w.line + text.slice(0, m.index).split('\n').length - 1;
          all.push({ ...w, line: pieceLine, text: cleaned });
        }
      }
    }
  }
  return all;
}
const said = (hits: Words[]) => hits.map(h => `${h.file}:${h.line}: ${h.text.slice(0, 120)}`);

test('the literal reader of the voice rules finds strings and template text, and skips comments and regexes', () => {
  const found = literalsOf('x.ts', "// a comment — here\nconst a = 'One two';\nconst r = /a;b/;\nconst t = `Hi ${n ? 'Big one' : 'x'} there friend`;\n");
  expect(found.map(f => f.text)).toEqual(['One two', 'Hi ', 'Big one', 'x', ' there friend']);
  const joined = joinedLiteralsOf(
    'x.ts',
    "const a = `You have ${n} offers waiting.`;\nconst b = `Loot from ${n} more fight${n === 1 ? '' : 's'} is waiting.`;\nconst c = `every ${n}-day streak gives`;\nconst d = `Hi ${n ? 'This tab shows it' : 'x'} friend`;\nconst e = `[sync] ${x} holds it`;\n",
  );
  expect(joined.map(f => f.text.replace(/\s+/g, ' ').trim())).toEqual([
    'You have 2 offers waiting.',
    '',
    's',
    'Loot from 2 more fight is waiting.',
    'every 2-day streak gives',
    'This tab shows it',
    'x',
    'Hi 2 friend',
  ]);
});

test('the UI voice lint exempts only the WORLD_PRIMER body, not the primer drawer labels around it', async () => {
  const all = await proseLiterals();
  const firstRunTexts = new Set(all.filter(w => w.file === 'src/core/first-run.ts').map(w => w.text));
  const onboardTexts = new Set(all.filter(w => w.file === 'src/views/onboard.js').map(w => w.text));
  const introCardTexts = new Set(all.filter(w => w.file === 'src/core/intro-cards.ts').map(w => w.text));
  for (const p of WORLD_PRIMER) expect(firstRunTexts.has(p), 'primer body paragraph is exempt').toBe(false);
  expect(firstRunTexts.has(PRIMER_WORDS.title), 'PRIMER_WORDS.title stays linted').toBe(true);
  expect(firstRunTexts.has(PRIMER_WORDS.hidden), 'PRIMER_WORDS.hidden stays linted').toBe(true);
  expect(firstRunTexts.has(PRIMER_WORDS.shown), 'PRIMER_WORDS.shown stays linted').toBe(true);
  expect(onboardTexts.has('Read aloud: World primer'), 'drawer summary label stays linted').toBe(true);
  expect(introCardTexts.has('First teams in'), 'intro card labels stay linted').toBe(true);
  expect(introCardTexts.has('System window titled The call.'), 'intro card alt text stays linted').toBe(true);
  expect(introCardTexts.has('You just got the call'), 'verbatim WORLD_PRIMER opening phrase is exempt').toBe(false);
});

test('no em dash in a player- or GM-facing string (voice.md: use a period, comma, colon or parentheses)', async () => {
  const hits = (await proseLiterals()).filter(w => EM_DASH.test(w.text));
  expect(said(hits), 'write a period, comma, colon or parentheses; a range is "1 to 10"').toEqual([]);
});

test('no semicolon joins two clauses in a player- or GM-facing string (voice.md: write two sentences)', async () => {
  const hits = (await proseLiterals()).filter(w => SEMICOLON_CLAUSE.test(w.text));
  expect(said(hits), 'split the clauses into two sentences').toEqual([]);
});

test('no "just" in a player- or GM-facing string (voice.md: filler)', async () => {
  const hits = (await proseLiterals()).filter(w => JUST_FILLER.test(w.text));
  expect(said(hits), 'cut "just", or say the exact thing ("right before", "only")').toEqual([]);
});

test('no AI-ism filler words in a player- or GM-facing string (voice.md: plain, literal verbs)', async () => {
  for (const bad of [
    'Syncs seamlessly across phones.',
    'Effortlessly manage your party.',
    'Dive in and start the session.',
    'Empowers Shield Slam on hit.',
    'A rich tapestry of guilds.',
    'Streamlines your party setup.',
  ]) expect(AI_FILLER.test(bad), `the rule catches: ${bad}`).toBe(true);
  for (const fine of [
    'In GM mode, you can grant XP on this device.',
    'Second chamber unlocks after the first boss falls.',
    'A three-day journey through the gate.',
    'Delve deeper to unleash the boss.',
    'Monster info recorded: Goblin (E).',
  ]) expect(AI_FILLER.test(fine), `the rule passes: ${fine}`).toBe(false);
  const hits = (await proseLiterals()).filter(w => AI_FILLER.test(w.text));
  expect(said(hits), 'replace AI-ism filler with a plain, literal verb or noun (docs/guide/voice.md)').toEqual([]);
});

test('a player- or GM-facing string uses American spelling (voice.md: color, center, defense, armor, canceled)', async () => {
  const hits = (await proseLiterals()).filter(w => BRITISH.test(w.text));
  expect(said(hits), 'spell it the American way').toEqual([]);
});

test('every rule in VOICE_RULES catches all bad lines, passes all fine lines, and scans markdown by paragraph', () => {
  expect(
    VOICE_RULES.map(r => r.id),
    'VOICE_RULES ids equal the five old voice rule ids plus NEW_VOICE_RULE_IDS',
  ).toEqual([
    'em-dash',
    'semicolon-clause',
    'just-filler',
    'ai-filler',
    'british-spelling',
    ...NEW_VOICE_RULE_IDS,
  ]);

  for (const rule of VOICE_RULES) {
    expect(rule.bad.length, `${rule.id} must have bad fixtures`).toBeGreaterThan(0);
    expect(rule.fine.length, `${rule.id} must have fine fixtures`).toBeGreaterThan(0);
    expect(rule.fix, `${rule.id} fix must name literal fact guidance`).toContain('literal fact');
    expect(rule.fix, `${rule.id} fix must name the CLI command`).toContain('bun scripts/voice-check.ts');
    for (const example of rule.bad) {
      expect(example.source.trim().length, `${rule.id} bad line needs a source note: ${example.text}`).toBeGreaterThan(0);
      const hits = checkText(example.text, [rule]);
      expect(
        hits.some(h => h.ruleId === rule.id),
        `${rule.id} must catch real bad line (${example.source}): ${example.text}`,
      ).toBe(true);
    }
    for (const fine of rule.fine) {
      const hits = checkText(fine, VOICE_RULES);
      expect(
        hits,
        `${rule.id} fine line must hit no rule: ${fine}`,
      ).toEqual([]);
    }
  }

  // scanMarkdown skips fenced code blocks by default, collapses hard-wrapped paragraphs, and does not skip "Bad:"/"banned" lines.
  const md = [
    '```',
    'NO CAP FELL, NO GOLD BLED, NO CLASS BROKE.',
    'THE PENALTY SCHEDULE WAS EMPTY.',
    '```',
    '',
    'THE PAGE 4 PENALTY SCHEDULE',
    'WAS EMPTY.',
    '',
    'Bad: EPIC RANK DOES NOT COVER THIS SIGNATURE.',
    '',
    'This banned example has the fight\'s weight\'s value.',
    '',
    'NO CAP FELL',
    'NO GOLD BLED',
  ].join('\n');
  const mdHits = scanMarkdown(md);
  expect(mdHits.map(h => `${h.line}:${h.ruleId}`)).toEqual([
    '6:abstract-state',
    '9:abstract-state',
    '11:possessive-chain',
    '13:incantation-chain',
  ]);

  // CLI refuses source extensions covered by tests/lint.test.ts and checks text/markdown files (including fenced draft blocks).
  expect(refusedSourceError('src/core/rules.ts')).toContain('tests/lint.test.ts');
  expect(refusedSourceError('src/views/gm.js')).toContain('tests/lint.test.ts');
  expect(refusedSourceError('package.json')).toContain('tests/lint.test.ts');
  expect(refusedSourceError('draft.md')).toBeNull();
  expect(refusedSourceError('notes.txt')).toBeNull();
  expect(checkFileContent('draft.md', '```\nTHE PENALTY SCHEDULE WAS EMPTY.\n```\n').map(h => `${h.line}:${h.ruleId}`)).toEqual(['2:abstract-state']);
  expect(scanMarkdown('```\nTHE PENALTY SCHEDULE WAS EMPTY.\n```\n')).toEqual([]);
  expect(checkFileContent('draft.txt', 'THE PENALTY SCHEDULE WAS EMPTY.')).toHaveLength(1);
});

async function readMarkdownDir(dir: string, recursive: boolean): Promise<string[]> {
  try {
    return (await readdir(`${ROOT}/${dir}`, recursive ? { recursive: true } : undefined))
      .filter(n => n.endsWith('.md'))
      .sort()
      .map(n => `${dir}/${n}`);
  } catch (err) {
    if ((err as { code?: string })?.code === 'ENOENT') return [];
    throw err;
  }
}

async function gmMarkdownTargets(): Promise<VoiceRepoTarget[]> {
  const paths = [
    ...(await readMarkdownDir('docs/world', false)),
    ...(await readMarkdownDir('docs/gm', true)),
  ];
  const targets: VoiceRepoTarget[] = [];
  for (const path of paths) {
    if (path === 'docs/guide/voice.md') continue;
    targets.push({ kind: 'markdown', path, line: 1, text: await Bun.file(`${ROOT}/${path}`).text() });
  }
  return targets;
}

async function voiceRepoTargets(): Promise<VoiceRepoTarget[]> {
  const prose: VoiceRepoTarget[] = (await proseLiterals()).map(w => ({
    kind: 'prose',
    path: w.file,
    line: w.line,
    text: w.text,
  }));
  return [...prose, ...(await gmMarkdownTargets())];
}

function voiceRuleById(id: string): VoiceRule {
  const rule = NEW_VOICE_RULES.find(r => r.id === id);
  if (!rule) throw new Error(`missing rule in NEW_VOICE_RULES: ${id}`);
  return rule;
}

async function checkRepoVoiceRule(ruleId: string): Promise<void> {
  const rule = voiceRuleById(ruleId);
  const today = new Date().toISOString().slice(0, 10);
  const parsed = parseVoiceExceptions(await Bun.file(`${ROOT}/tests/voice-exceptions.tsv`).text(), today);
  expect(parsed.errors, `${rule.id}: fix tests/voice-exceptions.tsv (${rule.fix})`).toEqual([]);

  const hits = scanVoiceTargets(rule, await voiceRepoTargets());
  const { unexcused, unused } = applyVoiceExceptions(rule, hits, parsed.rows);
  expect(
    unused.map(e => `tests/voice-exceptions.tsv:${e.line}: ${e.ruleId}\t${e.path}\t${e.match}`),
    `${rule.id}: delete this row from tests/voice-exceptions.tsv (matches nothing). ${rule.fix}`,
  ).toEqual([]);
  expect(
    unexcused.map(h => `${h.path}:${h.line}: ${h.ruleId}: ${h.match}`),
    `${rule.id}: ${rule.fix}`,
  ).toEqual([]);
}

test('tests/voice-exceptions.tsv loader rejects missing fields, expired dates, and unused rows, and repo scanner catches real past mistakes', async () => {
  const today = '2026-11-28';

  const missingField = parseVoiceExceptions(
    '# rule-id\tpath\tmatched text\tYYYY-MM-DD\treason\nabstract-state\tdocs/gm/m1.md\tschedule was empty\t2027-01-01\n',
    today,
  );
  expect(missingField.errors.length, 'missing tab field must fail').toBe(1);
  expect(missingField.errors[0]).toContain('5 tab-separated fields');

  const emptyField = parseVoiceExceptions(
    'abstract-state\tdocs/gm/m1.md\t\t2027-01-01\treason here\n',
    today,
  );
  expect(emptyField.errors.length, 'empty field must fail').toBe(1);
  expect(emptyField.errors[0]).toContain('missing field');

  const oldRuleId = parseVoiceExceptions(
    'em-dash\tdocs/gm/m1.md\tfoo — bar\t2027-01-01\told rule\n',
    today,
  );
  expect(oldRuleId.errors.length, 'non-NEW_VOICE_RULE_IDS row must fail').toBe(1);
  for (const id of NEW_VOICE_RULE_IDS) {
    expect(oldRuleId.errors[0]).toContain(id);
  }

  const expired = parseVoiceExceptions(
    'abstract-state\tdocs/gm/m1.md\tschedule was empty\t2026-11-27\told line\n',
    today,
  );
  expect(expired.errors.length, 'expired date must fail').toBe(1);
  expect(expired.errors[0]).toContain('expired on 2026-11-27');

  const tooLong = parseVoiceExceptions(
    'abstract-state\tdocs/gm/m1.md\tschedule was empty\t2027-11-30\ttoo far ahead\n',
    today,
  );
  expect(tooLong.errors.length, 'expiry more than 366 days after today must fail').toBe(1);
  expect(tooLong.errors[0]).toContain('exceptions last at most a year');

  const maxYear = parseVoiceExceptions(
    'abstract-state\tdocs/gm/m1.md\tschedule was empty\t2027-11-29\t366 days ahead\n',
    today,
  );
  expect(maxYear.errors).toEqual([]);

  const valid = parseVoiceExceptions(
    '# header\nabstract-state\tdocs/gm/m1.md\tSCHEDULE WAS EMPTY\t2026-12-31\tapproved fixture\n',
    today,
  );
  expect(valid.errors).toEqual([]);
  expect(valid.rows).toHaveLength(1);

  const abstractRule = voiceRuleById('abstract-state');
  const unusedRes = applyVoiceExceptions(abstractRule, [], valid.rows);
  expect(unusedRes.unused, 'exception row matching nothing must be reported').toHaveLength(1);

  // Synthetic repo scan proof: real past mistakes fail across prose and GM markdown, and a valid exception suppresses its match.
  const syntheticTargets: VoiceRepoTarget[] = [
    { kind: 'prose', path: 'src/views/fake.js', line: 12, text: 'NO CAP FELL, NO GOLD BLED, NO CLASS BROKE.' },
    { kind: 'markdown', path: 'docs/gm/m1.md', line: 1, text: '> `THE PENALTY SCHEDULE WAS EMPTY.`\n> `EPIC RANK DOES NOT COVER THIS SIGNATURE.`\n\n```\nTHE PENALTY SCHEDULE WAS EMPTY.\n```\n' },
    { kind: 'markdown', path: 'docs/guide/voice.md', line: 1, text: 'THE PENALTY SCHEDULE WAS EMPTY.\n' },
    { kind: 'prose', path: 'src/core/fake.ts', line: 4, text: "the gate's Clear's pot" },
  ];
  expect(scanVoiceTargets(voiceRuleById('incantation-chain'), syntheticTargets).map(h => `${h.path}:${h.line}`)).toEqual(['src/views/fake.js:12']);
  const abstractHits = scanVoiceTargets(abstractRule, syntheticTargets);
  expect(abstractHits.map(h => `${h.path}:${h.line}`)).toEqual(['docs/gm/m1.md:1', 'docs/gm/m1.md:2']);
  const excusedRes = applyVoiceExceptions(abstractRule, abstractHits, valid.rows);
  expect(excusedRes.unused).toEqual([]);
  expect(excusedRes.unexcused.map(h => `${h.path}:${h.line}`)).toEqual(['docs/gm/m1.md:2']);
  expect(scanVoiceTargets(voiceRuleById('possessive-chain'), syntheticTargets).map(h => `${h.path}:${h.line}`)).toEqual(['src/core/fake.ts:4']);

  const worldMd = await readMarkdownDir('docs/world', false);
  expect(worldMd.length, 'docs/world must yield at least one markdown file').toBeGreaterThan(0);
  const gmMd = await readMarkdownDir('docs/gm', true);
  expect(gmMd.every(p => p.startsWith('docs/gm/') && p.endsWith('.md')), 'docs/gm may be absent and yields only docs/gm markdown files when present').toBe(true);
  expect((await readMarkdownDir('docs', true)).some(p => p.startsWith('docs/world/')), 'recursive markdown directory listing descends into nested subdirectories as used for docs/gm').toBe(true);
  expect(await readMarkdownDir('docs/gm-nonexistent-check', true), 'absent markdown directory yields an empty list').toEqual([]);

  // Live exceptions file parses cleanly today.
  const live = parseVoiceExceptions(await Bun.file(`${ROOT}/tests/voice-exceptions.tsv`).text(), new Date().toISOString().slice(0, 10));
  expect(live.errors).toEqual([]);
});

test('no noun-verb incantation chain in a player- or GM-facing string or GM doc (incantation-chain)', async () => {
  await checkRepoVoiceRule('incantation-chain');
});

test('no vague abstract state in a player- or GM-facing string or GM doc (abstract-state)', async () => {
  await checkRepoVoiceRule('abstract-state');
});

test('no stacked possessive chain in a player- or GM-facing string or GM doc (possessive-chain)', async () => {
  await checkRepoVoiceRule('possessive-chain');
});

// Modeled on tbhb/vale-ai-tells BareHolds: determiner, up to two non-function modifiers, non-person noun,
// optional modal/auxiliary/adverb (up to two), then one of holds, waits, gives, keeps, shows, wants, knows, decides,
// or remembers (uninflected, -s, or -ing). Duration "takes" is outside this nine-verb list.
const PERSONIFY_DET = String.raw`(?:the|a|an|this|that|these|those|your|its|their|our|my|his|her|each|every|any|no|some|all|both|many|more|most|few|several|other|another|\d+)`;
const PERSONIFY_STOP = String.raw`(?:the|a|an|this|that|these|those|your|its|their|our|my|his|her|each|every|any|no|some|all|both|and|or|but|if|to|of|for|from|in|on|at|by|with|without|as|into|onto|about|after|before|until|while|when|where|who|whom|whose|which|you|they|we|he|she|it|them|us|him|me|not|never|still|only|also|can|cannot|will|would|may|might|must|should|does|do|did|is|are|was|were|be|been|being|has|have|had)`;
const PERSONIFY_MOD = String.raw`(?!${PERSONIFY_STOP}\b)[A-Za-z0-9][A-Za-z0-9'-]*`;
const PERSONIFY_NOUN = String.raw`(?!${PERSONIFY_STOP}\b)[A-Za-z][A-Za-z0-9'-]*`;
const PERSONIFY_AUX = String.raw`(?:(?:can|cannot|can't|will|won't|would|may|might|must|should|does|doesn't|do|don't|did|didn't|is|are|was|were|has|have|had|stopped|only|also|still|never|always|not)\s+){0,2}`;
const PERSONIFY_VERB = String.raw`(?:holds?|holding|waits?|waiting|gives?|giving|keeps?|keeping|shows?|showing|wants?|wanting|knows?|knowing|decides?|deciding|remembers?|remembering)`;
const PERSONIFY = new RegExp(String.raw`\b(${PERSONIFY_DET})\s+(?:(${PERSONIFY_MOD})\s+){0,2}(${PERSONIFY_NOUN})\s+${PERSONIFY_AUX}(${PERSONIFY_VERB})\b`, 'gi');
/** People and living combatants who can act, want, decide, or keep things. */
const PERSONIFY_PERSON = /^(?:you|gm|player|players|hunter|hunters|foe|foes|monster|monsters|ally|allies|enemy|enemies|target|targets|bearer|bearers|combatant|combatants|fighter|fighters|user|users|caster|casters|boss|bosses|shadow|shadows|anyone|everyone|someone|nobody|person|people|man|men|woman|women|stranger|listener|party|team|survivors)$/i;
type PersonifyAllow = { readonly re: RegExp; readonly why: string };
/** Short commented allowlist for in-world SYSTEM flavor, reward "gives", and proper-noun title names. */
const PERSONIFY_ALLOW: readonly PersonifyAllow[] = [
  { re: /^THE SYSTEM\b/, why: 'In-world SYSTEM window titles in bundles.ts.' },
  { re: /^THE STORY HOLDS$/, why: 'In-world SYSTEM window title idiom for a roleplay lie award.' },
  { re: /^THE HOUSE KEEPS$/, why: 'In-world SYSTEM window title gambling idiom in stories.ts.' },
  { re: /^The next gate will not wait$/, why: 'In-world System whisper roll table entry in gm.js.' },
  { re: /^The heavy pan holds what was lost,?$/, why: 'Verbatim Ledger Page 1 riddle poem line in ledger-copy.ts.' },
  { re: /^The ink holds$/, why: 'Verbatim Ledger revision 8 touch-clause line in ledger-copy.ts.' },
  { re: /^(?:each|every)\s+(?:[A-Za-z0-9'-]+\s+){0,2}(?:level|hit|move|streak)\s+gives$/i, why: 'Reward or mechanic "gives" for levels, hits, moves, and streaks.' },
  { re: /\b(?:Clearing|Running|Completing|Doubling)\b[^.,!?]*\bgives$/, why: 'Gerund action subject stating a game payout.' },
  { re: /\bA fight outside a gate gives$/, why: 'Game reward payout rule for fights outside a gate.' },
  { re: /\bthe title Knows Its Name\b/, why: 'Proper-noun title name "Knows Its Name", not a verb for "title".' },
];

/** Clause from the preceding sentence or comma boundary through the matched phrase. */
function personifyClause(text: string, index: number, match: string): string {
  const before = text.slice(0, index);
  const start = Math.max(before.lastIndexOf('.'), before.lastIndexOf('!'), before.lastIndexOf('?'), before.lastIndexOf(',')) + 1;
  return text.slice(start, index + match.length).trim();
}

function personifyHits(text: string): { match: string; allowedBy: PersonifyAllow | null }[] {
  const out: { match: string; allowedBy: PersonifyAllow | null }[] = [];
  for (const m of text.matchAll(PERSONIFY)) {
    if (PERSONIFY_PERSON.test(m[3]!)) continue;
    const match = m[0];
    const clause = personifyClause(text, m.index!, match);
    const tail = text.slice(m.index!).split(/[.!?]/)[0]!;
    const sentence = clause + tail.slice(match.length);
    const allowedBy = PERSONIFY_ALLOW.find(a => a.re.test(match) || a.re.test(clause) || a.re.test(sentence)) ?? null;
    out.push({ match, allowedBy });
  }
  return out;
}

test('no UI element or object is personified in a player- or GM-facing string (voice.md: name the person who acts)', async () => {
  const bad = [
    'Your library can hold at most 50 statuses.',
    'You have 10 offers waiting. Take one back first.',
    'Loot from 2 more fights is waiting after this.',
    'Too many messages are waiting for the room server, so the oldest message was dropped.',
    'This tab shows it but cannot change it.',
    'Each level gives 5 points. Your library can hold at most 50 items.',
  ];
  for (const s of bad) expect(personifyHits(s).filter(h => !h.allowedBy).length, `the rule catches: ${s}`).toBeGreaterThan(0);
  const fine = [
    'Waiting for the GM to confirm your last solo run of this gate.',
    'Cleared. Waiting for the room server.',
    'The GM decides how it plays.',
    'Each level gives 5 ability points.',
    'A quick action takes 70% of a standard action.',
  ];
  for (const s of fine) expect(personifyHits(s).filter(h => !h.allowedBy), `the rule passes: ${s}`).toEqual([]);

  const all = await proseLiterals();
  const seen = new Set<PersonifyAllow>();
  const hits: Words[] = [];
  for (const w of all) {
    for (const h of personifyHits(w.text)) {
      if (h.allowedBy) seen.add(h.allowedBy);
      else hits.push({ ...w, text: `${h.match} | ${w.text}` });
    }
  }
  const stale = PERSONIFY_ALLOW.filter(a => !seen.has(a)).map(a => a.why);
  expect(stale, 'remove allowlist entries that no longer match any string').toEqual([]);
  expect(said(hits), 'rewrite so a person, the GM, the player, or "you" acts (docs/guide/voice.md)').toEqual([]);
});

test('every test in tests/fight-sim.test.ts uses simTest with deterministic work budget and wide wall hang guard', async () => {
  // Wall time, process.cpuUsage(), and calling-thread user CPU (even with a Worker canary) all inflate
  // unpredictably on shared hosts under concurrent load (up to 19x). sim-budget.ts enforces deterministic
  // work counts (fights, steps, maxFightSteps) that cannot false-fail from the host, while keeping
  // WALL_TIMEOUT_MS >= 600_000 as a hang guard for true infinite loops.
  const usesProcessWide = (src: string) => /\bprocess\.cpuUsage\s*\(/.test(src);
  const usesWorkerCanary = (src: string) => /\bnode:worker_threads\b|\bnew\s+Worker\s*\(/.test(src);
  const assertsClock = (src: string) => /\bexpect\s*\([^)]*(?:wallMs|threadUserMs|threadSystemMs|effectiveUserMs|cpuMs)\b/.test(src);
  expect(usesProcessWide('const cpu = process.cpuUsage(cpu0);'), 'the rule catches process-wide cpuUsage').toBe(true);
  expect(usesWorkerCanary("import { Worker } from 'node:worker_threads';"), 'the rule catches re-introducing a Worker canary').toBe(true);
  expect(assertsClock('expect(t.threadUserMs).toBeLessThanOrEqual(cpuBudgetMs);'), 'the rule catches clock-based budget assertions').toBe(true);

  const budgetSrc = await Bun.file(`${ROOT}/tests/models/sim-budget.ts`).text();
  const wallMatch = /export const WALL_TIMEOUT_MS\s*=\s*([0-9_]+)\s*;/.exec(budgetSrc);
  expect(wallMatch, 'define export const WALL_TIMEOUT_MS in tests/models/sim-budget.ts').not.toBeNull();
  const wallMs = Number(wallMatch![1]!.replace(/_/g, ''));
  expect(wallMs, 'keep WALL_TIMEOUT_MS at least 600_000 ms so host pauses do not abort healthy rows').toBeGreaterThanOrEqual(600_000);
  expect(budgetSrc, 'define DEFAULT_WORK_BUDGET in tests/models/sim-budget.ts').toContain('export const DEFAULT_WORK_BUDGET');
  expect(budgetSrc, 'assert fights, steps, and maxFightSteps in tests/models/sim-budget.ts').toContain('expect(work.maxFightSteps');
  const budgetCode = budgetSrc.split('\n').filter(l => !isComment(l)).join('\n');
  expect(usesProcessWide(budgetCode), 'never call process.cpuUsage() in tests/models/sim-budget.ts').toBe(false);
  expect(usesWorkerCanary(budgetCode), 'do not spin up a Worker canary in tests/models/sim-budget.ts').toBe(false);
  expect(assertsClock(budgetCode), 'never fail a row on wall or CPU clock time in tests/models/sim-budget.ts').toBe(false);

  const modelSrc = await Bun.file(`${ROOT}/tests/models/fight-sim.ts`).text();
  expect(modelSrc, 'report each fight to sim-budget.ts from playFight').toContain('beginFight(');
  expect(modelSrc, 'report each playStep to sim-budget.ts from playFight').toContain('recordFightStep(');

  const testDir = await readdir(`${ROOT}/tests`);
  const fightSimFiles = testDir.filter(n => /^fight-sim(?:-[^.]+)?\.test\.ts$/.test(n)).sort().map(n => `tests/${n}`);
  expect(fightSimFiles.length, 'split fight-sim*.test.ts files are all covered by simTest lint').toBeGreaterThanOrEqual(5);
  const soloSimFiles = testDir.filter(n => /-(?:solo|smoke|scale)-sim\.test\.ts$/.test(n)).sort().map(n => `tests/${n}`);
  const simFiles = [...fightSimFiles, 'tests/npc-sim.test.ts', 'tests/erank-bestiary-balance.test.ts', ...soloSimFiles];
  for (const rel of simFiles) {
    const simSrc = await Bun.file(`${ROOT}/${rel}`).text();
    expect(simSrc, `import simTest from ./models/sim-budget.ts in ${rel}`).toMatch(/from\s+['"]\.\/models\/sim-budget\.ts['"]/);
    const simCode = simSrc.split('\n').filter(l => !isComment(l)).join('\n');
    expect(usesProcessWide(simCode), `do not call process.cpuUsage() in ${rel}; use simTest from sim-budget.ts`).toBe(false);
    expect(assertsClock(simCode), `do not assert clock times in ${rel}; use simTest work budgets`).toBe(false);
    const rawTests = simSrc.split('\n')
      .map((line, idx) => ({ line: idx + 1, text: line }))
      .filter(({ text: line }) => /\btest\s*\(/.test(line) && !/^\s*\/\//.test(line));
    expect(rawTests, `call simTest(...) instead of test(...) in ${rel} so every test uses the deterministic work guard and wall timeout`).toEqual([]);
  }
});

test('every Mythic solo-sim file derived from BUILT_IN_CLASSES imports and calls soloRow', async () => {
  // Keeps every Mythic solo-sim file on the shared soloRow contract (75%..98% bounds, 0 capped, exact win ratchet,
  // plain-only pressure clause, and tally floors) so no Mythic sim can quietly drop back to inline floor-only checks.
  const importsSoloRow = (code: string) => /import\s+(?!type\b)[^;]*\bsoloRow\b[^;]*from\s+['"]\.\/models\/mythic-row\.ts['"]/.test(code);
  const callsSoloRow = (code: string) => /\bsoloRow\s*\(/.test(code);
  const stripComments = (src: string) => src.split('\n').filter(l => !isComment(l)).join('\n');

  function checkMythicSoloRows(
    mythics: readonly string[],
    files: ReadonlyMap<string, string>,
  ): string[] {
    const issues: string[] = [];
    const expected = new Set<string>();
    for (const cls of mythics) {
      const rel = mythicSimFileOf(cls);
      expected.add(rel);
      const src = files.get(rel);
      if (src === undefined) {
        issues.push(`${cls}: missing Mythic solo-sim file ${rel}`);
        continue;
      }
      const code = stripComments(src);
      if (!importsSoloRow(code)) issues.push(`${rel}: must import soloRow from ./models/mythic-row.ts`);
      if (!callsSoloRow(code)) issues.push(`${rel}: must call soloRow(...) for its boss rows`);
    }
    for (const [rel, src] of files) {
      if (expected.has(rel)) continue;
      const code = stripComments(src);
      if (!importsSoloRow(code)) issues.push(`${rel}: extra *-solo-sim.test.ts must import soloRow from ./models/mythic-row.ts`);
      if (!callsSoloRow(code)) issues.push(`${rel}: extra *-solo-sim.test.ts must call soloRow(...)`);
    }
    return issues;
  }

  // Fail-capable negative self-tests: missing file, comment-only mention, missing import, missing call, and valid pass
  const validSrc = "import { soloRow } from './models/mythic-row.ts';\nsoloRow({ className: 'Synthetic', boss: 'plain' });\n";
  expect(checkMythicSoloRows(['FakeMythic'], new Map())).toEqual([
    'FakeMythic: missing Mythic solo-sim file tests/fakemythic-solo-sim.test.ts',
  ]);
  expect(checkMythicSoloRows(
    ['FakeMythic'],
    new Map([['tests/fakemythic-solo-sim.test.ts', "// import { soloRow } from './models/mythic-row.ts';\n// soloRow({});\nexpect(res.winRate).toBeGreaterThanOrEqual(0.75);\n"]]),
  )).toEqual([
    'tests/fakemythic-solo-sim.test.ts: must import soloRow from ./models/mythic-row.ts',
    'tests/fakemythic-solo-sim.test.ts: must call soloRow(...) for its boss rows',
  ]);
  expect(checkMythicSoloRows(
    ['FakeMythic'],
    new Map([['tests/fakemythic-solo-sim.test.ts', "const soloRow = () => {};\nsoloRow({});\n"]]),
  )).toEqual([
    'tests/fakemythic-solo-sim.test.ts: must import soloRow from ./models/mythic-row.ts',
  ]);
  expect(checkMythicSoloRows(
    ['FakeMythic'],
    new Map([['tests/fakemythic-solo-sim.test.ts', "import { soloRow } from './models/mythic-row.ts';\nexpect(true).toBe(true);\n"]]),
  )).toEqual([
    'tests/fakemythic-solo-sim.test.ts: must call soloRow(...) for its boss rows',
  ]);
  expect(checkMythicSoloRows(['FakeMythic'], new Map([['tests/fakemythic-solo-sim.test.ts', validSrc]]))).toEqual([]);

  const liveMythics = mythicClassesOf(BUILT_IN_CLASSES);
  expect(liveMythics.length).toBeGreaterThanOrEqual(10);
  const soloNames = (await readdir(`${ROOT}/tests`)).filter(n => /-solo-sim\.test\.ts$/.test(n)).sort();
  const liveFiles = new Map<string, string>();
  for (const name of soloNames) {
    liveFiles.set(`tests/${name}`, await Bun.file(`${ROOT}/tests/${name}`).text());
  }
  expect(
    checkMythicSoloRows(liveMythics, liveFiles),
    'every Mythic *-solo-sim.test.ts file (derived from BUILT_IN_CLASSES) must import and call soloRow from ./models/mythic-row.ts',
  ).toEqual([]);
});

/** Pure check backing the maker round-trip registry lint so a self-test can prove it fails on unregistered makers. */
function unregisteredMakers(
  viewFiles: ReadonlyArray<{ readonly file: string; readonly text: string }>,
  packKinds: readonly string[],
  registry: readonly MakerRegistryEntry[],
  exemptions: Readonly<Record<string, string>>,
): string[] {
  const issues: string[] = [];
  const byFile = new Map<string, MakerRegistryEntry[]>();
  for (const e of registry) {
    const list = byFile.get(e.viewFile) ?? [];
    list.push(e);
    byFile.set(e.viewFile, list);
  }
  for (const kind of packKinds) {
    if (!registry.some(e => e.packKind === kind)) issues.push(`PACK_KINDS entry "${kind}" has no row in ROUNDTRIP_REGISTRY`);
  }
  const makerFileRe = /^src\/views\/.+-(?:maker|editor)\.(?:js|ts)$/;
  const makerOpenRe = /\b(?:maker|M)\.open\s*\(/;
  const editStepRe = /\b(?:editQuest|editGate|gatePreset|writeTitle|guildStep|withBadge|saveRuleNumbers|writeTable)\s*\(/;
  for (const { file, text } of viewFiles) {
    const rows = byFile.get(file) ?? [];
    if (makerFileRe.test(file) && !rows.length) {
      issues.push(`maker/editor file ${file} has no row in ROUNDTRIP_REGISTRY`);
    }
    if (file !== 'src/views/maker.js' && makerOpenRe.test(text) && !(file in exemptions)) {
      if (!rows.some(r => r.opensMaker)) {
        issues.push(`maker.open( caller ${file} has no opensMaker row in ROUNDTRIP_REGISTRY (or MAKER_OPEN_EXEMPTIONS)`);
      }
    }
    if (editStepRe.test(text) && !rows.length) {
      issues.push(`saved-entity edit-step caller ${file} has no row in ROUNDTRIP_REGISTRY`);
    }
  }
  for (const file of Object.keys(exemptions)) {
    const found = viewFiles.find(v => v.file === file);
    if (!found || !makerOpenRe.test(found.text)) {
      issues.push(`stale MAKER_OPEN_EXEMPTIONS entry ${file}`);
    }
  }
  return issues;
}

test('every maker, editor, PACK_KINDS entry, and maker.open( caller has a row in ROUNDTRIP_REGISTRY and round-trip test coverage', async () => {
  const names = (await readdir(`${ROOT}/src/views`)).filter(n => /\.(js|ts)$/.test(n)).sort();
  const views = await Promise.all(names.map(async n => ({
    file: `src/views/${n}`,
    text: await Bun.file(`${ROOT}/src/views/${n}`).text(),
  })));

  // Self-test: prove the lint rejects a new unregistered *-maker.js file, a new unregistered maker.open( site,
  // a new unregistered M.open( site, and a new PACK_KINDS entry.
  const synthMakerFile = unregisteredMakers(
    [...views, { file: 'src/views/relic-maker.js', text: 'export function relicMaker() {}' }],
    PACK_KINDS,
    ROUNDTRIP_REGISTRY,
    MAKER_OPEN_EXEMPTIONS,
  );
  expect(synthMakerFile.some(m => m.includes('src/views/relic-maker.js')), 'lint catches a new *-maker.js file without a registry row').toBe(true);

  const synthMakerOpen = unregisteredMakers(
    [...views, { file: 'src/views/enchant.js', text: 'export function open(app) { return app.api.maker.open({ title: "New" }); }' }],
    PACK_KINDS,
    ROUNDTRIP_REGISTRY,
    MAKER_OPEN_EXEMPTIONS,
  );
  expect(synthMakerOpen.some(m => m.includes('src/views/enchant.js')), 'lint catches a new maker.open( caller without a registry row').toBe(true);

  const synthAliasOpen = unregisteredMakers(
    [...views, { file: 'src/views/runes.js', text: 'export function open(app) { const M = app.api.maker; return M.open({ title: "New" }); }' }],
    PACK_KINDS,
    ROUNDTRIP_REGISTRY,
    MAKER_OPEN_EXEMPTIONS,
  );
  expect(synthAliasOpen.some(m => m.includes('src/views/runes.js')), 'lint catches a new M.open( caller without a registry row').toBe(true);

  const synthPackKind = unregisteredMakers(
    views,
    [...PACK_KINDS, 'relics'],
    ROUNDTRIP_REGISTRY,
    MAKER_OPEN_EXEMPTIONS,
  );
  expect(synthPackKind.some(m => m.includes('relics')), 'lint catches a new PACK_KINDS entry without a registry row').toBe(true);

  // Real codebase check: zero unregistered makers or stale exemptions.
  expect(
    unregisteredMakers(views, PACK_KINDS, ROUNDTRIP_REGISTRY, MAKER_OPEN_EXEMPTIONS),
    'add the new maker or editor to tests/fixtures/maker-registry.ts and cover it in tests/maker-roundtrip.test.ts and/or tests/e2e/maker-roundtrip.e2e.ts',
  ).toEqual([]);

  // Every registered view file exists, ids are unique, and both test suites reference their registered ids.
  const ids = ROUNDTRIP_REGISTRY.map(e => e.id);
  expect(new Set(ids).size, 'ROUNDTRIP_REGISTRY ids are unique').toBe(ids.length);
  const viewSet = new Set(views.map(v => v.file));
  expect(ROUNDTRIP_REGISTRY.filter(e => !viewSet.has(e.viewFile)).map(e => e.viewFile), 'every registered viewFile exists').toEqual([]);

  const unitSrc = await Bun.file(`${ROOT}/tests/maker-roundtrip.test.ts`).text();
  const e2eSrc = await Bun.file(`${ROOT}/tests/e2e/maker-roundtrip.e2e.ts`).text();
  expect(unitSrc, 'unit round-trip suite checks UNIT_MAKER_IDS').toContain('UNIT_MAKER_IDS');
  expect(e2eSrc, 'browser round-trip suite checks E2E_MAKER_IDS').toContain('E2E_MAKER_IDS');
  for (const id of UNIT_MAKER_IDS) expect(unitSrc, `unit suite covers ${id}`).toContain(id);
  for (const id of E2E_MAKER_IDS) expect(e2eSrc, `e2e suite covers ${id}`).toContain(`'${id}'`);
});

test('no view or edge module tests a pattern against log text or .text', async () => {
  // Unit 1 (wire-codes): views and edge modules must read structured fields from core effects or state,
  // never scrape rendered log strings or display `.text` with regexes or string literals.
  const scrapes = [
    /\/(?:\\.|[^/\n])+\/[a-z]*\.test\([^)]*\.text\b/,
    /\.text\.match\s*\(/,
    /\.text\.(?:includes|startsWith|endsWith)\s*\(\s*['"`]/,
    /\.log\b[^;]*\.(?:find|findLast|some|filter)\([^)]*(?:\.test\(|\.match\(|\.(?:includes|startsWith|endsWith)\s*\(\s*['"`])/,
  ];
  const matches = (text: string) => scrapes.some(re => re.test(text));
  const bad = [
    "const line = (f.log || []).findLast(l => /is canceled\\.|will land as /.test(l.text));",
    "if (entry.text.match(/^R\\d+:/)) return;",
    "if (entry.text.includes('is canceled')) toast(entry.text);",
    "const hit = fight.log.some(l => l.text.startsWith('R1:'));",
  ];
  for (const s of bad) expect(matches(s), `the rule catches: ${s}`).toBe(true);
  const fine = [
    "for (const fx of of('omenAnswered')) toast(fx.line);",
    "if (q && !(e.title + ' ' + (e.text || '')).toLowerCase().includes(q)) return false;",
  ];
  for (const s of fine) expect(matches(s), `the rule passes: ${s}`).toBe(false);
  const lines = [...await sourceLines('src/views'), ...await sourceLines('src/edge')];
  const hits = lines.filter(l => !isComment(l.text) && matches(l.text));
  expect(report(hits), 'carry the fact as a structured field from core instead of matching patterns against log text or .text').toEqual([]);
});

test('server.ts and src/edge/sync.ts name room API errors only through API_ERRORS in src/core/protocol.ts', async () => {
  // Unit 1 (wire-codes): every room API error code lives once in src/core/protocol.ts (`API_ERRORS`, `apiError`,
  // `parseApiError`). server.ts builds room API error JSON with `apiError(...)`; sync.ts checks `parseApiError(...).code`
  // against `API_ERRORS.*.code` instead of matching English error strings.
  const serverLiteral = /\bJ\(\s*\{[^}]*\b(?:error|code)\s*:\s*['"`]/;
  const syncLiteral = /\b(?:errorOf\s*\(|data\??\.error\b|[\w$.]+\.error\s*[!=]==?\s*['"`])/;
  const badServer = [
    "if (!room) return J({ error: 'no such room' }, 404);",
    "return J({ code: 'GM_ONLY', error: 'gm only' }, 403);",
  ];
  for (const s of badServer) expect(serverLiteral.test(s), `the rule catches server.ts: ${s}`).toBe(true);
  const fineServer = [
    "if (!room) return J(apiError('noSuchRoom'), 404);",
    "if (!st) return J({ ok: false, db: database.kind, error: codeOf(e) }, 503);",
    "return J({ code, gmKey });",
  ];
  for (const s of fineServer) expect(serverLiteral.test(s), `the rule passes server.ts: ${s}`).toBe(false);

  const badSync = [
    "if (res.status === 426 && isObj(data) && data.error === 'upgrade') {",
    "if (a.status === 404 && errorOf(a) === 'no such room') return { type: 'gone', gen };",
    "if (r.status === 403 && err.error === 'not your sheet') return { type: 'notYours', gen };",
  ];
  for (const s of badSync) expect(syncLiteral.test(s), `the rule catches sync.ts: ${s}`).toBe(true);
  const fineSync = [
    "const err = parseApiError(a.data);",
    "if (a.status === 404 && err.code === API_ERRORS.noSuchRoom.code) return { type: 'gone', gen };",
  ];
  for (const s of fineSync) expect(syncLiteral.test(s), `the rule passes sync.ts: ${s}`).toBe(false);

  const sHits = (await serverLines()).filter(l => !isComment(l.text) && serverLiteral.test(l.text));
  expect(report(sHits), 'build every room API error in server.ts with apiError(...) from src/core/protocol.ts').toEqual([]);
  const syncText = await Bun.file(`${ROOT}/src/edge/sync.ts`).text();
  const yHits = syncText.split('\n').map((text, i) => ({ file: 'src/edge/sync.ts', line: i + 1, text }))
    .filter(l => !isComment(l.text) && syncLiteral.test(l.text));
  expect(report(yHits), 'parse room API errors in src/edge/sync.ts with parseApiError(...) and compare against API_ERRORS.*.code').toEqual([]);
});

test('tsconfig.views.strict.json enables strictNullChecks for its opted-in views, is checked by typecheck, test and CI, and no locked view drops off it', async () => {
  // Unit 6 (strict-views): views opt into strictNullChecks one file at a time by adding one path to `files` in
  // tsconfig.views.strict.json. Every view locked into STRICT_VIEWS below stays on the list permanently.
  const STRICT_VIEWS = [
    'src/views/combat.js',
    'src/views/map-maker.js',
    'src/views/mythic-html.js',
    'src/views/table.js',
    'src/views/ui.js',
    'src/views/uses.js',
  ] as const;
  const raw = JSON.parse(await Bun.file(`${ROOT}/tsconfig.views.strict.json`).text()) as {
    compilerOptions?: { strictNullChecks?: unknown; exactOptionalPropertyTypes?: unknown };
    files?: unknown;
  };
  expect(raw.compilerOptions?.strictNullChecks, 'keep strictNullChecks enabled in tsconfig.views.strict.json').toBe(true);
  expect(raw.compilerOptions?.exactOptionalPropertyTypes, 'keep exactOptionalPropertyTypes matching tsconfig.json').toBe(true);
  expect(Array.isArray(raw.files), 'list opted-in views in tsconfig.views.strict.json files').toBe(true);
  const files = raw.files as string[];
  expect(files, 'keep tsconfig.views.strict.json files sorted and deduplicated').toEqual([...new Set(files)].sort());
  for (const f of files) {
    expect(f === 'src/app.js' || (f.startsWith('src/views/') && f.endsWith('.js')), `strict view entry must be a JS view: ${f}`).toBe(true);
    expect(await Bun.file(`${ROOT}/${f}`).exists(), `strict view file must exist: ${f}`).toBe(true);
  }
  const dropped = STRICT_VIEWS.filter(f => !files.includes(f));
  expect(dropped, 'a view opted into strictNullChecks cannot drop off tsconfig.views.strict.json').toEqual([]);
  const pkg = JSON.parse(await Bun.file(`${ROOT}/package.json`).text()) as { scripts?: Record<string, string> };
  expect(pkg.scripts?.['typecheck'], 'bun run typecheck runs tsconfig.views.strict.json').toContain('tsconfig.views.strict.json');
  expect(pkg.scripts?.['test'], 'bun run test runs tsconfig.views.strict.json').toContain('tsconfig.views.strict.json');
  const ci = (await Bun.file(`${ROOT}/scripts/ci.ts`).text()) + '\n' + (await Bun.file(`${ROOT}/scripts/ci-run.ts`).text());
  expect(ci, 'scripts/ci.ts / scripts/ci-run.ts runs tsconfig.views.strict.json').toContain('tsconfig.views.strict.json');
});

test('opted-in strict views carry no @ts- suppressions, no @type {any}, and no JSDoc cast over a non-literal expression', async () => {
  // Unit 6 (strict-views): strictNullChecks only prevents null bugs when opted-in views fix missing values with real
  // guards instead of casting or suppressing the compiler (past bugs f11e6911, d7f67cf1, 9097c5ca).
  const suppress = /@ts-(?:ignore|expect-error|nocheck)\b/;
  const anyType = /\/\*\*\s*@type\s*\{[^}]*\bany\b[^}]*\}\s*\*\//;
  // Inline JSDoc cast `/** @type {T} */ (expr)` is allowed only for `const` assertions and literal initializers
  // (`(null)`, `([...])`, `({...})`, `('...')`), never for casting a variable, property access, or call result.
  const valueCast = /\/\*\*\s*@type\s*\{(?!const\s*\})[^}]+\}\s*\*\/\s*\((?!\s*(?:null\s*\)|\[|\{|'|"))/;
  const fails = (line: string) => suppress.test(line) || anyType.test(line) || valueCast.test(line);
  const bad = [
    '// @ts-ignore',
    '// @ts-expect-error',
    'const x = /** @type {any} */ (def);',
    'show(/** @type {SystemWin} */ (parts.get(fx.id)));',
    'void motion.numberTo(/** @type {HTMLElement} */ (n), 1);',
    'const p = /** @type {ArmPayload} */ (event.payload);',
  ];
  for (const s of bad) expect(fails(s), `the rule catches: ${s}`).toBe(true);
  const fine = [
    'let root = /** @type {HTMLElement | null} */ (null);',
    "const VIEWS = /** @type {const} */ (['map', 'list']);",
    "const NOT_WRITTEN = /** @type {readonly Effect[]} */ ([{ type: 'refused', reason: 'notNow' }]);",
    'eyesMemory.write(/** @type {KeptEyes} */ ({ fight: f.id, as: v }));',
    '/** @type {import("./api.ts").MapSource} */',
  ];
  for (const s of fine) expect(fails(s), `the rule passes: ${s}`).toBe(false);

  const cfg = JSON.parse(await Bun.file(`${ROOT}/tsconfig.views.strict.json`).text()) as { files: string[] };
  const hits: Line[] = [];
  for (const file of cfg.files) {
    const text = await Bun.file(`${ROOT}/${file}`).text();
    text.split('\n').forEach((line, i) => {
      if (fails(line)) hits.push({ file, line: i + 1, text: line });
    });
  }
  expect(report(hits), 'fix nulls and boundary values with real guards or lookups instead of casts or @ts- suppressions').toEqual([]);
});

test('a view returns a core step save whole inside store.apply instead of cherry-picking fields into an inline save spread', async () => {
  // Unit D1(a): io.js wrapped mergePack with `return { ...s, library: m.save.library, monsters: m.save.monsters, seq: m.save.seq }`
  // inside a block-bodied store.apply callback, bypassing the arrow-expression spread check and risking silent field drops
  // whenever mergePack updates another top-level save key.
  const blockSpread = /store\.apply\([^,]+,\s*\(?(\w+)\)?\s*=>\s*\{[^}]*\breturn\s*\{\s*\.\.\.\1\b/;
  const bad = [
    "store.apply('import-library', s => { const m = mergePack(s, r.pack, mode); report = m.report; return { ...s, library: m.save.library, monsters: m.save.monsters, seq: m.save.seq }; })",
    "store.apply('x', save => {\n  const r = step(save);\n  return { ...save, seq: r.seq };\n})",
  ];
  for (const s of bad) expect(blockSpread.test(s), `the rule catches: ${s}`).toBe(true);
  const fine = [
    "store.apply('import-library', s => { const m = mergePack(s, r.pack, mode); report = m.report; return m.save; })",
  ];
  for (const s of fine) expect(blockSpread.test(s), `the rule passes: ${s}`).toBe(false);
  const files = [...await sourceTexts('src/views'), { file: 'src/app.js', text: await Bun.file(`${ROOT}/src/app.js`).text() }];
  const hits = files.flatMap(({ file, text }) => {
    const clean = text.split('\n').map(l => (isComment(l) ? '' : l)).join('\n');
    const m = blockSpread.exec(clean);
    if (!m) return [];
    const line = clean.slice(0, m.index).split('\n').length;
    return [{ file, line, text: m[0].replace(/\s+/g, ' ') }];
  });
  expect(report(hits), 'return the whole Save answered by the core step (such as mergePack(s, pack, mode).save) instead of cherry-picking fields into { ...s, ... }').toEqual([]);
});

test('a view never fabricates a quest completion or status transition by spreading a quest', async () => {
  // Unit D1(b): quests.js built `{ ...q, status: 'done', objectives: q.objectives.map(...) }` in UI code instead of
  // reading the completed quest returned by grant.ts `finishQuest`.
  const questSpread = /\{\s*\.\.\.[^,{}]+,[^{}]*\bstatus\s*:\s*['"](?:active|done|failed)['"]/;
  const bad = [
    "const post = progressPost(hid, { ...q, status: 'done', objectives: q.objectives.map(o => ({ ...o, progress: o.target })) }, 'done');",
    "const failed = { ...quest, status: 'failed' };",
  ];
  for (const s of bad) expect(questSpread.test(s), `the rule catches: ${s}`).toBe(true);
  const fine = [
    "const post = progressPost(hid, r.quest, r.quest.status);",
  ];
  for (const s of fine) expect(questSpread.test(s), `the rule passes: ${s}`).toBe(false);
  const hits = (await sourceLines('src/views')).filter(l => !isComment(l.text) && questSpread.test(l.text));
  expect(report(hits), 'read the transitioned quest returned by core (such as finishQuest(s, hid, qid, o).quest) instead of fabricating { ...q, status: ... } in a view').toEqual([]);
});

test('a view never spreads a hunter to override pending or stats', async () => {
  // Unit D1(c): hunter.js built `keystoneBasis({ ...h, pending: {} })` in UI code instead of calling
  // `keystoneConfirmDiff(h, R.fight)` in src/core/hunter/keystones.ts.
  const hunterSpread = /\{\s*\.\.\.[^,{}]+,[^{}]*\b(?:pending|stats)\s*:/;
  const bad = [
    "const ksLine = keystoneConfirmLine(keystoneDiff(keystoneBasis({ ...h, pending: {} }), basis, R.fight), R);",
    "const preview = hunterSheet({ ...h, stats: nextStats }, R);",
  ];
  for (const s of bad) expect(hunterSpread.test(s), `the rule catches: ${s}`).toBe(true);
  const fine = [
    "const ksLine = ksOn && pending ? keystoneConfirmLine(keystoneConfirmDiff(h, R.fight), R) : '';",
  ];
  for (const s of fine) expect(hunterSpread.test(s), `the rule passes: ${s}`).toBe(false);
  const hits = (await sourceLines('src/views')).filter(l => !isComment(l.text) && hunterSpread.test(l.text));
  expect(report(hits), 'export a core projection helper (such as keystoneConfirmDiff in src/core/hunter/keystones.ts) instead of spreading { ...h, pending: ... } or { ...h, stats: ... } in a view').toEqual([]);
});

test('hunters are created through core steps (createHunter, makeHunter), never by mutating state.seq or Hunter in src/edge/store.ts', async () => {
  // Unit D1(d): store.newHunter mutated state.seq and Hunter fields in place outside store.apply, leaking seq increments
  // on refused writes and read-only tabs. Call createHunter (save.ts) inside store.apply or makeHunter inside a core step.
  const callRe = /\bstore\.newHunter\s*\(/;
  const defRe = /^\s*newHunter\s*\(|\bh\.(?:id|name|quests|daily)\b[^=]*=(?!=)/;
  expect(callRe.test("const h = store.newHunter(name);"), 'the rule catches store.newHunter calls').toBe(true);
  expect(defRe.test("  newHunter(name = 'Hunter'): Hunter {"), 'the rule catches store.newHunter definition').toBe(true);
  expect(defRe.test("    h.id = saveId('h', ++state.seq);"), 'the rule catches in-place Hunter mutation in store.ts').toBe(true);
  expect(callRe.test("store.apply('new-hunter', s => createHunter(s, name, rules(), new Date()).save)"), 'the rule passes createHunter').toBe(false);
  const callHits = (await sourceLines('src')).filter(l => !isComment(l.text) && callRe.test(l.text));
  expect(report(callHits), 'use createHunter or makeHunter from src/core/save.ts inside store.apply instead of store.newHunter').toEqual([]);
  const storeLines = (await sourceLines('src/edge')).filter(l => l.file === 'src/edge/store.ts' && !isComment(l.text));
  expect(report(storeLines.filter(l => defRe.test(l.text))), 'do not construct or mutate Hunter in place in src/edge/store.ts').toEqual([]);
});

test('views and edge modules update save.hunters through atHunter or a core step, never by spreading hunters on Save', async () => {
  // Unit D1(e): room-events.ts manually spread `{ ...save, hunters: save.hunters.map(...) }` in withHunter and landAward
  // instead of routing through atHunter (wrapped in orKeep when a missing hunter leaves the save unchanged).
  const huntersSpread = /\{\s*\.\.\.[^,{}]+,[^{}]*\bhunters\s*:/;
  const bad = [
    "const withHunter = (save: Save, h: Hunter): Save => ({ ...save, hunters: save.hunters.map(x => (x.id === h.id ? h : x)) });",
    "s = b ? { ...g.save, hunters: g.save.hunters.map(h => (h.id === hid ? record(h, fact) : h)) } : g.save;",
  ];
  for (const s of bad) expect(huntersSpread.test(s), `the rule catches: ${s}`).toBe(true);
  const fine = [
    "const withHunter = (save: Save, h: Hunter): Save => orKeep(atHunter(h.id, () => h))(save);",
    "s = b ? orKeep(atHunter(hid, h => record(h, { kind: 'given', key: b.key, name: b.name })))(g.save) : g.save;",
  ];
  for (const s of fine) expect(huntersSpread.test(s), `the rule passes: ${s}`).toBe(false);
  const lines = [
    ...await sourceLines('src/views'),
    ...await sourceLines('src/edge'),
    ...(await sourceLines('src')).filter(l => l.file === 'src/app.js'),
  ];
  const hits = lines.filter(l => !isComment(l.text) && huntersSpread.test(l.text));
  expect(report(hits), 'update save.hunters via atHunter (with orKeep for a quiet no-op on a missing hunter) or a core step in src/core/').toEqual([]);
});

test('no view or edge module opens a red System window directly: kind warning and penalty go through ui.warn', async () => {
  // Variant 1 warning sweep: every red warning or penalty window goes through ui.warn (or confirm/promptText with
  // danger: true, which call ui.warn). GM custom broadcasts pass dynamic `kind: b.kind` / `kind: p.kind` and keep the
  // centered System look.
  const findDirectRed = (file: string, src: string): string[] => {
    const out: string[] = [];
    const re = /\b(?:ui|app)\.system\s*\(\s*\{/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src)) !== null) {
      let depth = 1, i = m.index + m[0].length;
      while (i < src.length && depth > 0) {
        const c = src[i]!;
        if (c === '{') depth++;
        else if (c === '}') depth--;
        i++;
      }
      const block = src.slice(m.index, i);
      if (/\bkind\s*:\s*[^,}\n]*['"](?:warning|penalty)['"]/.test(block)) {
        const line = src.slice(0, m.index).split('\n').length;
        out.push(`${file}:${line}: ${block.replace(/\s+/g, ' ').slice(0, 120)}`);
      }
    }
    return out;
  };
  expect(findDirectRed('a.js', "ui.system({ tag: '! Gate', kind: 'warning', title: 'GATE BREAK' });").length, 'catches single-line warning').toBe(1);
  expect(findDirectRed('a.js', "app.system({\n  tag: '! Penalty',\n  kind: 'penalty',\n  title: 'PENALTY',\n});").length, 'catches multi-line penalty').toBe(1);
  expect(findDirectRed('a.js', "ui.system({ tag: '! Gate', kind: won ? 'quest' : 'warning', title: 'X' });").length, 'catches ternary warning').toBe(1);
  expect(findDirectRed('a.js', "ui.system({ tag: b.tag, title: b.title, kind: b.kind });"), 'allows dynamic GM broadcast').toEqual([]);
  expect(findDirectRed('a.js', "ui.toast('Sync', 'Err', { kind: 'warning' });"), 'ignores warning toasts').toEqual([]);

  const hits: string[] = [];
  for (const dir of ['src/views', 'src/edge']) {
    const names = (await readdir(`${ROOT}/${dir}`, { recursive: true })).filter(n => /\.(ts|js)$/.test(n)).sort();
    for (const name of names) {
      const file = `${dir}/${name}`;
      if (file === 'src/views/ui.js') continue;
      hits.push(...findDirectRed(file, await Bun.file(`${ROOT}/${file}`).text()));
    }
  }
  expect(hits, 'open red windows through ui.warn (or ui.confirm / ui.promptText with danger: true), not ui.system({ kind: "warning" | "penalty" })').toEqual([]);
});

test('every confirmLabel literal has at least two words', async () => {
  // Variant 1 warning sweep: bare one-word confirm labels ("Delete", "Remove", "Reset", "Confirm") force the player to
  // reread the body to know what is deleted or changed.
  const oneWordConfirm = (text: string): boolean => {
    const re = /\bconfirmLabel\s*:\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const val = m[2]!.replace(/\$\{[^}]*\}/g, 'word').trim();
      if (val.split(/\s+/).filter(Boolean).length < 2) return true;
    }
    return false;
  };
  for (const bad of ["confirmLabel: 'Delete'", "confirmLabel: 'Confirm'", "confirmLabel: 'Respec'", "confirmLabel: 'Replace'"]) {
    expect(oneWordConfirm(bad), `catches ${bad}`).toBe(true);
  }
  for (const fine of ["confirmLabel: 'Delete gate'", "confirmLabel: `${what} without backup`", "confirmLabel: `Respec for ${cost} gold`"]) {
    expect(oneWordConfirm(fine), `passes ${fine}`).toBe(false);
  }
  const lines = [...await sourceLines('src/views'), ...await sourceLines('src/core'), ...await sourceLines('src/edge')];
  const hits = lines.filter(l => !isComment(l.text) && oneWordConfirm(l.text));
  expect(report(hits), 'name the action and its target in confirmLabel (at least two words)').toEqual([]);
});

test('no exclamation mark on warning, confirm, input, or red toast tags', async () => {
  // Variant 1 warning sweep: "!" stays on System fiction (quests, level ups, broadcasts), never on warning windows,
  // confirm/input prompts, or red warning toasts.
  const bangModalTag = /\b(?:warn|confirm|promptText|promptNum)\s*\(\s*\{[^;\n]*\btag\s*:\s*['"`][^'"`]*!/;
  const bangRedToast = /\btoast\s*\(\s*['"`][^'"`]*![^'"`]*['"`][^;\n]*\bkind\s*:\s*(?:[^,}\n]*\?\s*['"]warning['"]|[^,}\n]*:\s*['"]warning['"]|['"]warning['"])/;
  const fails = (text: string) => bangModalTag.test(text) || bangRedToast.test(text);
  for (const bad of [
    "ui.warn({ tag: '! Warning', title: 'Gate Break' });",
    "ui.confirm({ tag: '! Confirm', title: 'Delete?', confirmLabel: 'Delete item' });",
    "ui.promptText({ tag: '! Input', title: 'Rename' });",
    "ui.toast('! Warning', 'You are dead.', { kind: 'warning' });",
    "ui.toast('! Gate', msg, { kind: 'warning' });",
    "ui.toast('! Quest', msg, { kind: ok ? 'info' : 'warning' });",
  ]) {
    expect(fails(bad), `catches ${bad}`).toBe(true);
  }
  for (const fine of [
    "ui.warn({ tag: 'Gate Break', title: 'Gate Break' });",
    "ui.toast('Warning', 'You are dead.', { kind: 'warning' });",
    "ui.toast('! Quest', 'Sent.', { kind: 'info' });",
    "ui.toast(ok ? '! Quest' : 'Quest', msg, { kind: ok ? 'info' : 'warning' });",
  ]) {
    expect(fails(fine), `passes ${fine}`).toBe(false);
  }
  const lines = [...await sourceLines('src/views'), ...await sourceLines('src/edge')];
  const hits = lines.filter(l => !isComment(l.text) && fails(l.text));
  expect(report(hits), 'remove "!" from warning, confirm, input, and red toast tags').toEqual([]);
});

test('no toast or fight-news call uses the broken "warn" kind', async () => {
  // Variant 1 warning sweep: public/app.css defines .toast-warning (not .toast-warn), and ToastKind enforces
  // 'info' | 'warning' | 'good' | 'levelup'.
  const badWarnKind = (text: string): boolean =>
    /\bkind\s*:\s*(?:[^,}\n]*[?:]\s*)?['"]warn['"]/.test(text) || /\bnews\s*\([^;\n]*['"]warn['"]/.test(text);
  for (const bad of [
    "ui.toast('Sync', 'Err', { kind: 'warn' });",
    "ui.toast('! Quest', msg, { kind: st === 'failed' ? 'warn' : 'info' });",
    "ui.news('Not in a room.', 'warn');",
    "ui.news(msg, ok ? 'good' : 'warn');",
  ]) {
    expect(badWarnKind(bad), `catches ${bad}`).toBe(true);
  }
  for (const fine of [
    "meter.classList.toggle('warn', pct >= 80);",
    "ui.toast('Sync', 'Err', { kind: 'warning' });",
    "ui.news('Not in a room.', 'warning');",
  ]) {
    expect(badWarnKind(fine), `passes ${fine}`).toBe(false);
  }
  const lines = [...await sourceLines('src/views'), ...await sourceLines('src/edge'), ...await sourceLines('src/core')];
  const hits = lines.filter(l => !isComment(l.text) && badWarnKind(l.text));
  expect(report(hits), 'use kind: "warning" (ToastKind), never "warn"').toEqual([]);
});

test('only save-step.ts atSync (and save.ts exportedSave) spreads settings.sync', async () => {
  // Unit D4: save.settings.sync has one writer (`atSync` in src/core/save-step.ts), generic over Pick<Save, 'settings'>.
  // `exportedSave` in src/core/save.ts is the one `sync: { ...` spread left because it strips phone-only fields into a
  // plain export object rather than returning a Save.
  const syncSpread = /\bsync\s*:\s*\{\s*\.\.\./g;
  const settingsSync = /\bsettings\s*:\s*\{\s*\.\.\.[^{}]*(?<![.\w$])sync\s*[:,}]/g;
  const find = (re: RegExp, file: string, text: string): string[] => {
    const { skel } = lex(text), out: string[] = [];
    for (const m of skel.matchAll(re)) {
      const line = text.slice(0, m.index!).split('\n').length;
      out.push(`${file}:${line}: ${text.split('\n')[line - 1]!.trim().slice(0, 120)}`);
    }
    return out;
  };
  for (const bad of [
    'const f = (s: Save): Save => ({ ...s, settings: { ...s.settings, sync: { ...s.settings.sync, weights } } });',
    'return {\n  ...s,\n  settings: {\n    ...s.settings,\n    sync: {\n      ...s.settings.sync,\n      held,\n    },\n  },\n};',
  ]) {
    expect(find(syncSpread, 'a.ts', bad).length, `syncSpread catches ${bad}`).toBe(1);
    expect(find(settingsSync, 'a.ts', bad).length, `settingsSync catches ${bad}`).toBe(1);
  }
  for (const bad of [
    'return { ...save, settings: { ...save.settings, sync: s } };',
    'return { ...save, settings: { ...save.settings, activeHunterId: active, sync } };',
  ]) {
    expect(find(settingsSync, 'a.ts', bad).length, `settingsSync catches ${bad}`).toBe(1);
  }
  for (const fine of [
    'const withHeld = (save: Save, weights: HeldWeights): Save => atSync(sy => ({ ...sy, weights }))(save);',
    'export const newSettings = (deviceId: DeviceId): Settings => ({ mode: "player", deviceId, sync: newSyncSettings() });',
    'export type RoleSettings = { mode: Role; sync: { gmKey?: string | null } };',
  ]) {
    expect(find(syncSpread, 'a.ts', fine), `syncSpread passes ${fine}`).toEqual([]);
    expect(find(settingsSync, 'a.ts', fine), `settingsSync passes ${fine}`).toEqual([]);
  }

  const names = (await readdir(`${ROOT}/src`, { recursive: true })).filter(n => /\.(ts|js)$/.test(n)).sort();
  const spreadHits: { file: string; hit: string }[] = [];
  const settingsHits: { file: string; hit: string }[] = [];
  for (const name of names) {
    const file = `src/${name}`, text = await Bun.file(`${ROOT}/${file}`).text();
    for (const hit of find(syncSpread, file, text)) spreadHits.push({ file, hit });
    for (const hit of find(settingsSync, file, text)) settingsHits.push({ file, hit });
  }
  const spreadOwners = ['src/core/save.ts'];
  expect(spreadOwners.filter(f => !spreadHits.some(h => h.file === f)), 'a sync: { ... permit that matches nothing leaves the list').toEqual([]);
  expect(spreadHits.filter(h => !spreadOwners.includes(h.file)).map(h => h.hit), 'write save.settings.sync through atSync in src/core/save-step.ts instead of a sync: { ... spread').toEqual([]);

  const settingsOwners = ['src/core/save-step.ts', 'src/core/save.ts'];
  expect(settingsOwners.filter(f => !settingsHits.some(h => h.file === f)), 'a settings.sync permit that matches nothing leaves the list').toEqual([]);
  expect(settingsHits.filter(h => !settingsOwners.includes(h.file)).map(h => h.hit), 'write save.settings.sync through atSync in src/core/save-step.ts instead of spreading settings with sync').toEqual([]);
});

test('fightRest is applied only in core fight-turn.ts: playDungeon carries post-ended fatigue without subtracting it again', async () => {
  const sim = await Bun.file(`${ROOT}/tests/models/fight-sim.ts`).text();
  const body = sim.slice(sim.indexOf('export function playDungeon'));
  const manualRest = /\bfatigue\s*-\s*(?:rest|fightRest|R\.fight\.fightRest)\b/;
  expect(manualRest.test('Math.max(0, v.fatigue - rest)'), 'catches manual rest subtraction in playDungeon').toBe(true);
  expect(manualRest.test(body), 'playDungeon must carry r.end fatigue directly from core ended(), never subtract fightRest a second time').toBe(false);
  const srcHits = (await sourceLines('src')).filter(l => !isComment(l.text) && /\bfightRest\b/.test(l.text)).map(l => l.file);
  const allowed = new Set(['src/core/rules.ts', 'src/core/rules-text.ts', 'src/core/rule-sheet.ts', 'src/core/rule-fields.ts', 'src/core/rule-presets.ts', 'src/core/combat/fight-turn.ts']);
  expect([...new Set(srcHits)].filter(f => !allowed.has(f)), 'only fight-turn.ts applies fightRest (rules.ts defines it, rules-text.ts describes it, and rule-sheet.ts maps its label)').toEqual([]);
});

test('the old damage-type word "magical" does not appear anywhere in src/ or public/', async () => {
  // Unit R6 replaced "magical" with "arcane"; unit status-type-rules (t122u) removed the temporary parser alias.
  const word = /\bmagical\b/i;
  expect(word.test("type: 'magical'"), 'catches lowercase token').toBe(true);
  expect(word.test('Magical damage'), 'catches capitalized copy').toBe(true);
  expect(word.test('non-magical damage'), 'catches hyphenated form').toBe(true);
  expect(word.test("formula('1d6 + mag')"), 'allows the saved formula variable mag').toBe(false);
  expect(word.test('Magic penetration (%)'), 'allows unrelated word magic').toBe(false);

  const hits: Line[] = [];
  for (const dir of ['src', 'public']) {
    const names = (await readdir(`${ROOT}/${dir}`, { recursive: true })).filter(n => /\.(ts|js|html|css|json|svg)$/.test(n)).sort();
    for (const name of names) {
      const file = `${dir}/${name}`, lines = (await Bun.file(`${ROOT}/${file}`).text()).split('\n');
      lines.forEach((text, i) => { if (word.test(text)) hits.push({ file, line: i + 1, text }); });
    }
  }
  expect(report(hits), 'use "arcane" instead of "magical" everywhere in src/ and public/').toEqual([]);
});

test('a damage-type literal is compared only in src/core/combat/damage-type.ts and src/core/combat/land.ts', async () => {
  // One predicate (`isDamage`) and one defence lookup (`defenceOf`) in damage-type.ts prevent literal-pair drift bugs.
  const pairCmp = /(?:===|!==)\s*'(?:physical|arcane)'|'(?:physical|arcane)'\s*(?:===|!==)/;
  const trueTypeCmp = /(?:\.type|\btype|\bdamageType)\s*(?:===|!==)\s*'true'|'true'\s*(?:===|!==)\s*(?:[a-zA-Z0-9_.]+\.type|\btype|\bdamageType)/;
  const badCmp = (s: string): boolean => pairCmp.test(s) || trueTypeCmp.test(s);
  expect(badCmp("if (o.type === 'physical' || o.type === 'arcane')"), 'catches literal pair check').toBe(true);
  expect(badCmp("if (type !== 'arcane')"), 'catches single arcane compare').toBe(true);
  expect(badCmp("if (o.type === 'true')"), 'catches true damage type compare').toBe(true);
  expect(badCmp("if (btn.getAttribute('aria-pressed') === 'true')"), 'allows DOM aria-pressed string compare').toBe(false);
  expect(badCmp("if (spec.t === 'flag') return raw === 'true';"), 'allows generic boolean string parse').toBe(false);

  const allowed = new Set(['src/core/combat/damage-type.ts', 'src/core/combat/land.ts']);
  const hits = (await sourceLines('src')).filter(l => !isComment(l.text) && !allowed.has(l.file) && badCmp(l.text));
  expect(report(hits), 'compare damage-type literals only in src/core/combat/damage-type.ts and src/core/combat/land.ts; use isDamage or defenceOf elsewhere').toEqual([]);
});

test('only src/core/hunter/classes.ts (and hunter.ts defaults/repair) writes hunter.classes, job, or jobDone', async () => {
  // PR 1 architecture care: keeping one writer for the class locker and active pointer guarantees uniqueness refusal,
  // locker cap, pricing, and outbox reporting cannot be bypassed. Scans comment-stripped full file text so multi-line
  // object spreads (`{ ...h,\n job: x }`) are caught as well.
  const owners = new Set(['src/core/hunter/classes.ts', 'src/core/hunter/hunter.ts']);
  const stripComments = (src: string): string =>
    src.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
  const write = /[\w$)\]!]\.(classes|job|jobDone)\s*(?:=(?![=>])|\?\?=|\|\|=)|\{\s*\.\.\.[^,{}]+,[^{}]*(?<![.\w$])(classes|job|jobDone)\s*[:,}]/g;
  const hasWrite = (s: string): boolean => { write.lastIndex = 0; return write.test(s); };
  for (const bad of [
    "h.job = 'Necromancer';",
    "h.jobDone = 'Fighter';",
    "h.classes = {};",
    "return { ...next, job: fx.job, jobDone: fx.job };",
    "return {\n  ...h,\n  job: 'Necromancer',\n};",
    "return { ...h, classes: { ...h.classes } };",
  ]) expect(hasWrite(bad), `catches ${bad}`).toBe(true);
  for (const ok of [
    "const j = h.job;",
    "if (h.jobDone === h.job) return true;",
    "const r = { ...newRewards(), xp: 10 };",
  ]) expect(hasWrite(ok), `allows ${ok}`).toBe(false);

  // Explicit zero-stale permit list for non-hunter objects that spread with a `job` field (rewards and chain payload).
  const notHunters: Record<string, string[]> = {
    'src/core/hunter/grant.ts': ['{ ...finished.rewards, job:', '{ ...r, xp, gold, crystal, points, job:'],
    'src/core/protocol.ts': ["{ ...base(o), to: toList(own(o, 'to')), job:"],
  };
  const files = (await readdir(`${ROOT}/src`, { recursive: true }))
    .filter(n => /\.(ts|js)$/.test(n))
    .sort()
    .map(n => `src/${n}`);
  const all: Line[] = [];
  for (const file of files) {
    if (owners.has(file)) continue;
    const cleaned = stripComments(await Bun.file(`${ROOT}/${file}`).text());
    write.lastIndex = 0;
    for (const m of cleaned.matchAll(write)) {
      const line = cleaned.slice(0, m.index).split('\n').length;
      all.push({ file, line, text: m[0].replace(/\s+/g, ' ').trim() });
    }
  }
  const permitted = (line: Line): boolean => (notHunters[line.file] ?? []).some(tok => line.text.includes(tok));
  const stale = Object.entries(notHunters).flatMap(([file, toks]) =>
    toks.filter(tok => !all.some(l => l.file === file && l.text.includes(tok))).map(tok => `${file}: ${tok}`),
  );
  expect(stale, 'remove stale non-hunter permits').toEqual([]);
  expect(report(all.filter(l => !permitted(l))), 'write hunter.classes, job, and jobDone only through src/core/hunter/classes.ts').toEqual([]);
});

test('only src/core/hunter/class-holders.ts (and save.ts defaults/repair) writes Save.classHolders', async () => {
  const owners = new Set(['src/core/hunter/class-holders.ts', 'src/core/save.ts']);
  const stripComments = (src: string): string =>
    src.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
  const write = /[\w$)\]!]\.classHolders\s*(?:=(?![=>])|\?\?=|\|\|=)|[{,]\s*classHolders\s*[:,}]/g;
  const hasWrite = (s: string): boolean => { write.lastIndex = 0; return write.test(s); };
  for (const bad of [
    'save.classHolders = {};',
    'return { ...save, classHolders: next };',
    'return {\n  ...save,\n  classHolders: next,\n};',
  ]) expect(hasWrite(bad), `catches ${bad}`).toBe(true);
  expect(hasWrite('const h = save.classHolders.held[cls];'), 'allows read').toBe(false);
  const files = (await readdir(`${ROOT}/src`, { recursive: true }))
    .filter(n => /\.(ts|js)$/.test(n))
    .sort()
    .map(n => `src/${n}`);
  const hits: Line[] = [];
  for (const file of files) {
    if (owners.has(file)) continue;
    const cleaned = stripComments(await Bun.file(`${ROOT}/${file}`).text());
    write.lastIndex = 0;
    for (const m of cleaned.matchAll(write)) {
      const line = cleaned.slice(0, m.index).split('\n').length;
      hits.push({ file, line, text: m[0].replace(/\s+/g, ' ').trim() });
    }
  }
  expect(report(hits), 'write Save.classHolders only through src/core/hunter/class-holders.ts').toEqual([]);
});

test('only src/core/hunter/class-offer.ts (and save.ts defaults/repair/export) writes Save.classOffer', async () => {
  const owners = new Set(['src/core/hunter/class-offer.ts', 'src/core/save.ts']);
  const stripComments = (src: string): string =>
    src.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
  const write = /[\w$)\]!]\.classOffer\s*(?:=(?![=>])|\?\?=|\|\|=)|\{\s*\.\.\.[^,{}]*save[^,{}]*,[^{}]*(?<![.\w$])classOffer\s*[:,}]/g;
  const hasWrite = (s: string): boolean => { write.lastIndex = 0; return write.test(s); };
  for (const bad of [
    'save.classOffer = null;',
    'return { ...save, classOffer: offer };',
    'return {\n  ...save,\n  classOffer: null,\n};',
  ]) expect(hasWrite(bad), `catches ${bad}`).toBe(true);
  expect(hasWrite('const o = save.classOffer;'), 'allows read').toBe(false);
  expect(hasWrite('const g = { ...gate, classOffer: true };'), 'allows gate.classOffer').toBe(false);
  const files = (await readdir(`${ROOT}/src`, { recursive: true }))
    .filter(n => /\.(ts|js)$/.test(n))
    .sort()
    .map(n => `src/${n}`);
  const hits: Line[] = [];
  for (const file of files) {
    if (owners.has(file)) continue;
    const cleaned = stripComments(await Bun.file(`${ROOT}/${file}`).text());
    write.lastIndex = 0;
    for (const m of cleaned.matchAll(write)) {
      const line = cleaned.slice(0, m.index).split('\n').length;
      hits.push({ file, line, text: m[0].replace(/\s+/g, ' ').trim() });
    }
  }
  expect(report(hits), 'write Save.classOffer only through src/core/hunter/class-offer.ts').toEqual([]);
});

test('only src/core/ledger.ts (and save.ts defaults/repair/export) writes Save.ledger', async () => {
  const owners = new Set(['src/core/ledger.ts', 'src/core/save.ts']);
  const stripComments = (src: string): string =>
    src.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
  const write = /(?<!\bopen|\bapi)\.ledger\s*(?:=(?![=>])|\?\?=|\|\|=)|\{\s*\.\.\.[^,{}]*save[^,{}]*,[^{}]*(?<![.\w$])ledger\s*[:,}]/g;
  const hasWrite = (s: string): boolean => { write.lastIndex = 0; return write.test(s); };
  for (const bad of [
    'save.ledger = null;',
    'return { ...save, ledger: run };',
    'return {\n  ...save,\n  ledger: null,\n};',
  ]) expect(hasWrite(bad), `catches ${bad}`).toBe(true);
  expect(hasWrite('const run = save.ledger;'), 'allows read').toBe(false);
  const files = (await readdir(`${ROOT}/src`, { recursive: true }))
    .filter(n => /\.(ts|js)$/.test(n))
    .sort()
    .map(n => `src/${n}`);
  const hits: Line[] = [];
  for (const file of files) {
    if (owners.has(file)) continue;
    const cleaned = stripComments(await Bun.file(`${ROOT}/${file}`).text());
    write.lastIndex = 0;
    for (const m of cleaned.matchAll(write)) {
      const line = cleaned.slice(0, m.index).split('\n').length;
      hits.push({ file, line, text: m[0].replace(/\s+/g, ' ').trim() });
    }
  }
  expect(report(hits), 'write Save.ledger only through src/core/ledger.ts').toEqual([]);
});

test('only classPowers reads class tree nodes for combat and the sheet', async () => {
  const nodeRead = /\.nodes\b/;
  expect(nodeRead.test('const list = h.classes[h.job].nodes;'), 'catches direct .nodes read').toBe(true);
  const files = [...(await sourceLines('src/core/combat')), ...(await sourceLines('src/core/hunter'))]
    .filter(l => l.file.startsWith('src/core/combat/') || l.file === 'src/core/hunter/sheet.ts');
  const hits = files.filter(l => !isComment(l.text) && nodeRead.test(l.text));
  expect(report(hits), 'read class nodes for combat and the sheet only through classPowers in src/core/registry/class-powers.ts').toEqual([]);
});

test('class trees live in class-trees.ts with no gold literals, and not in RULES', async () => {
  const { RULES } = await import('../src/core/rules.ts');
  expect('classTrees' in RULES).toBe(false);
  const treeLines = (await sourceLines('src/core/registry')).filter(
    l => (l.file === 'src/core/registry/class-trees.ts' || /^src\/core\/registry\/class-(?!powers\.ts$).+\.ts$/.test(l.file)) && !isComment(l.text),
  );
  const goldUse = /\b(gold|priceBase|classSwapPrices|classTreeRarityMult|classTreeDepthMult)\b/;
  expect(goldUse.test('const cost = priceBase * 0.5;'), 'catches pricing inside tree file').toBe(true);
  const hits = treeLines.filter(l => goldUse.test(l.text));
  expect(report(hits), 'keep gold pricing out of class-trees.ts and class tree data files; prices come from RULES via src/core/hunter/classes.ts').toEqual([]);
});

test('solo.ts never claims or grants unique classes', async () => {
  const soloText = await Bun.file(`${ROOT}/src/core/gates/solo.ts`).text();
  expect(soloText).not.toMatch(/\b(claimUniqueClass|earnClass|classHolders)\b/);
});

test('all 36 built-in class names are disjoint from keystones, built-in items, and forbidden names', async () => {
  const { CLASS_NAMES } = await import('../src/core/registry/jobs.ts');
  const { KEYSTONES } = await import('../src/core/registry/keystones.ts');
  const { RULES } = await import('../src/core/rules.ts');
  const { SHOP_ITEMS, LOOT_ITEMS, RECIPE_ITEMS, STARTER_GEAR } = await import('../src/core/registry/items.ts');
  const norm = (s: string) => s.trim().toLowerCase();
  const classes = new Set(CLASS_NAMES.map(norm));
  expect(classes.size).toBe(36);

  const banned = ['Spellblade', 'Warlord', 'Sovereign', 'Guardian', 'Deadeye'];
  expect(banned.filter(b => classes.has(norm(b))), 'never reuse banned keystone/item names').toEqual([]);

  const keystoneNames = [
    ...Object.values(KEYSTONES.mark).map(f => f(RULES).name),
    ...Object.values(KEYSTONES.apex).map(f => f(RULES).name),
    ...Object.values(KEYSTONES.confluence).map(f => f(RULES).name),
  ];
  expect(keystoneNames.length).toBe(44);
  expect(keystoneNames.filter(k => classes.has(norm(k))), 'no class name collides with a keystone').toEqual([]);

  const itemNames = [
    ...SHOP_ITEMS.map(x => x.name),
    ...LOOT_ITEMS.map(x => x.name),
    ...RECIPE_ITEMS.map(x => x.name),
    ...Object.values(STARTER_GEAR).flat().map(x => x.name),
  ];
  expect(itemNames.filter(n => classes.has(norm(n))), 'no class name collides with a built-in item').toEqual([]);
});

test('only src/core/hunter/progress.ts (and hunter.ts defaults/repair) writes hunter.capDisplay', async () => {
  const owners = new Set(['src/core/hunter/progress.ts', 'src/core/hunter/hunter.ts']);
  const stripComments = (src: string): string =>
    src.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
  const write = /[\w$)\]!]\.capDisplay\s*(?:=(?![=>])|\?\?=|\|\|=)|\{\s*\.\.\.[^,{}]*,[^{}]*(?<![.\w$])capDisplay\s*[:,}]/g;
  const hasWrite = (s: string): boolean => { write.lastIndex = 0; return write.test(s); };
  for (const bad of [
    'h.capDisplay = "none";',
    'return { ...h, capDisplay: "E" };',
  ]) expect(hasWrite(bad), `catches ${bad}`).toBe(true);
  expect(hasWrite('const c = h.capDisplay;'), 'allows read').toBe(false);
  const files = (await readdir(`${ROOT}/src`, { recursive: true }))
    .filter(n => /\.(ts|js)$/.test(n))
    .sort()
    .map(n => `src/${n}`);
  const hits: Line[] = [];
  for (const file of files) {
    if (owners.has(file)) continue;
    const cleaned = stripComments(await Bun.file(`${ROOT}/${file}`).text());
    write.lastIndex = 0;
    for (const m of cleaned.matchAll(write)) {
      const line = cleaned.slice(0, m.index).split('\n').length;
      hits.push({ file, line, text: m[0].replace(/\s+/g, ' ').trim() });
    }
  }
  expect(report(hits), 'write hunter.capDisplay only through setCapDisplay in src/core/hunter/progress.ts').toEqual([]);
});

test('only src/core/hunter/shadows.ts calls addShadow in src/ (callers go through shadowRises)', async () => {
  // addShadow stays exported for unit tests, while runtime code adds shadows only through shadowRises so every shadow
  // carries its chronicle fact and session log entry (Wave 2 PR 1).
  const owner = 'src/core/hunter/shadows.ts';
  const call = /\baddShadow\s*\(/;
  const lines = (await sourceLines('src')).filter(line => !isComment(line.text));
  const calls = lines.filter(line => call.test(line.text));
  expect(calls.length, 'the rule sees shadowRises calling addShadow').toBeGreaterThan(0);
  expect(report(calls.filter(line => line.file !== owner)), 'add shadows through shadowRises in src/core/hunter/shadows.ts, never addShadow directly').toEqual([]);
});

test('a per-round op in a status a class puts on a foe holds no stat term', async () => {
  // payDue (fight-turn.ts) evaluates per-round status and zone ops on the bearer's own sheet, not the caster's.
  // Pyromancer's header recorded this trap, and Dusk Bleed, Time Warp, and Bladefiend's Severed repeated it:
  // a per-round op on a foe status or foe-hitting zone must use rank-tiered dice/flat amounts, never stat/sheet terms.
  const { RULES } = await import('../src/core/rules.ts');
  const { parseFormula, printFormula } = await import('../src/core/formula.ts');
  const { perRound } = await import('../src/core/combat/effect-ops.ts');
  const { isTiers } = await import('../src/core/combat/op-amount.ts');
  const { CLASS_SIGNATURES } = await import('../src/core/registry/class-powers.ts');
  const { CLASS_TREES } = await import('../src/core/registry/class-trees.ts');

  type FormulaNode = import('../src/core/formula.ts').Formula;
  type StatusDefT = import('../src/core/combat/effect-ops.ts').StatusDef;
  type OpT = import('../src/core/combat/effect-ops.ts').Op;
  type LandOpT = import('../src/core/combat/effect-ops.ts').LandOp;
  type AbilityT = import('../src/core/combat/ability-types.ts').Ability;

  const hasStatTerm = (node: FormulaNode): boolean => {
    switch (node.kind) {
      case 'stat': case 'sheet': return true;
      case 'number': case 'dice': case 'charge': case 'stacks': case 'field': case 'missing': case 'held': case 'count': return false;
      case 'negate': case 'fn': return hasStatTerm(node.arg);
      case 'binary': case 'min': case 'max': return hasStatTerm(node.left) || hasStatTerm(node.right);
    }
  };
  const badOps = (where: string, ops: readonly OpT[]): string[] => {
    const out: string[] = [];
    for (const op of ops) {
      if (!perRound(op)) continue;
      const list = isTiers(op.amount) ? op.amount : [op.amount];
      for (const form of list) {
        if (hasStatTerm(form)) out.push(`${where}: ${op.op} = ${printFormula(form)}`);
      }
    }
    return out;
  };
  const foeKeys = new Set<string>();
  const scanStatus = (where: string, def: StatusDefT, onFoe: boolean, hits: string[]): void => {
    const hitsFoes = onFoe || def.ops.some(o => o.op === 'aura' && (o.on === 'foes' || o.on === 'all'));
    if (hitsFoes) hits.push(...badOps(`${where} (${def.label})`, def.ops));
    const walkLand = (ctx: string, ops: readonly LandOpT[], targetFoe: boolean) => {
      for (const op of ops) {
        if (op.op !== 'applyStatus') continue;
        if (targetFoe) foeKeys.add(op.key);
        scanStatus(ctx, op.def, targetFoe, hits);
      }
    };
    for (const tr of def.triggers ?? []) {
      // On a friendly bearer (onFoe=false), 'other' / 'foes' / 'all' hits foes; on a foe bearer, 'self' / 'allies' / 'all' hits foes.
      const trFoe = onFoe
        ? (tr.to === 'self' || (typeof tr.to === 'object' && (tr.to.kind === 'bearer' || tr.to.on === 'allies' || tr.to.on === 'all')))
        : (tr.to === 'other' || (typeof tr.to === 'object' && tr.to.kind !== 'bearer' && (tr.to.on === 'foes' || tr.to.on === 'all')));
      walkLand(`${where} -> trigger(${tr.on})`, tr.ops, trFoe);
    }
    if ('stack' in def && def.stack?.threshold) {
      const th = def.stack.threshold;
      const thFoe = onFoe
        ? (th.to.kind === 'bearer' || th.to.on === 'allies' || th.to.on === 'all')
        : (th.to.kind !== 'bearer' && (th.to.on === 'foes' || th.to.on === 'all'));
      walkLand(`${where} -> threshold`, th.ops, thFoe);
    }
    if (def.end) walkLand(`${where} -> end`, def.end.ops, onFoe);
  };
  const scanAbility = (where: string, a: AbilityT, hits: string[]): void => {
    const hitsFoe = a.aim === 'foe' || a.aim === 'place' || a.foesOnly;
    for (const op of a.ops) {
      if (op.op !== 'applyStatus') continue;
      if (hitsFoe) foeKeys.add(op.key);
      scanStatus(`${where} ${a.name}`, op.def, hitsFoe, hits);
    }
    if (a.zone) {
      const zoneFoe = a.foesOnly || a.aim === 'foe' || a.aim === 'place';
      if (zoneFoe) hits.push(...badOps(`${where} ${a.name} zone:${a.zone.name}`, a.zone.ops));
      for (const op of a.zone.ops) {
        if (op.op === 'applyStatus') {
          if (zoneFoe) foeKeys.add(op.key);
          scanStatus(`${where} ${a.name} zone:${a.zone.name}`, op.def, zoneFoe, hits);
        }
      }
      for (const op of a.zone.end ?? []) {
        if (op.op === 'applyStatus') {
          if (zoneFoe) foeKeys.add(op.key);
          scanStatus(`${where} ${a.name} zone.end:${a.zone.name}`, op.def, zoneFoe, hits);
        }
      }
    }
  };

  // Self-test against the three historical bugs and valid patterns
  const pf = (s: string) => { const r = parseFormula(s, RULES); if (!r.ok) throw new Error(s); return r.formula; };
  for (const bad of ['1d4 + 0.12 * finesse', '1d6 + 0.3 * aim', '0.25 * phys']) {
    const h: string[] = [];
    scanStatus('synthetic', { label: 'Bad', desc: '', ops: [{ op: 'damage', type: 'physical', when: 'turn', amount: pf(bad) }] }, true, h);
    expect(h.length, `rule catches foe per-round formula "${bad}"`).toBe(1);
  }
  const goodHits: string[] = [];
  scanStatus('synthetic-tiered', { label: 'Good', desc: '', ops: [{ op: 'damage', type: 'physical', when: 'turn', amount: [pf('1d4'), pf('1d6'), pf('1d8'), pf('2d6'), pf('2d8'), pf('3d6')] }] }, true, goodHits);
  scanStatus('synthetic-self', { label: 'SelfRegen', desc: '', ops: [{ op: 'heal', when: 'turn', amount: pf('0.05 * hpmax') }] }, false, goodHits);
  expect(goodHits, 'rule allows rank-tiered foe DoTs and self-buff per-round ops').toEqual([]);

  const hits: string[] = [];
  for (const [cls, sig] of Object.entries(CLASS_SIGNATURES)) {
    if (!sig) continue;
    if (sig.worn) scanStatus(`${cls} worn`, sig.worn.def, false, hits);
    for (const st of sig.statuses ?? []) scanStatus(`${cls} status:${st.key}`, st.def, false, hits);
    for (const a of sig.actives ?? []) scanAbility(`${cls} base`, a, hits);
  }
  for (const [cls, tree] of Object.entries(CLASS_TREES)) {
    if (!tree) continue;
    for (const n of tree.nodes) {
      for (const g of n.gifts) {
        if (g.kind === 'replace-worn') scanStatus(`${cls} ${n.id}`, g.worn.def, false, hits);
        else if (g.kind === 'replace-active') scanAbility(`${cls} ${n.id}`, g.active, hits);
      }
    }
  }
  // Second pass for upgrade-status gifts targeting any foe status key discovered above
  for (const [cls, tree] of Object.entries(CLASS_TREES)) {
    if (!tree) continue;
    for (const n of tree.nodes) {
      for (const g of n.gifts) {
        if (g.kind === 'upgrade-status' && foeKeys.has(g.targetKey)) {
          scanStatus(`${cls} ${n.id} upgrade:${g.key}`, g.def, true, hits);
        }
      }
    }
  }
  expect(hits, 'per-round ops on foe statuses or foe zones evaluate on the victim sheet; use rank-tiered dice/flat amounts instead of stat or sheet terms').toEqual([]);
});

test('no hasten op lands on its own user or bearer', async () => {
  // land.ts hasteOn returns the body unchanged when t.id === user.id, so a self-only ability (aim: 'self', shape: 'self',
  // or self-only reaction), a self-targeting trigger (to: 'self' or bearer), or a self-applied status's end/bearer-threshold
  // with a hasten op silently does nothing. Use a refund op (or a self-curing statusGained refund trigger on an active) instead.
  const { RULES } = await import('../src/core/rules.ts');
  const { CLASS_SIGNATURES } = await import('../src/core/registry/class-powers.ts');
  const { CLASS_TREES } = await import('../src/core/registry/class-trees.ts');
  const { KEYSTONES } = await import('../src/core/registry/keystones.ts');
  const { SKILL_ABILITIES } = await import('../src/core/registry/abilities.ts');
  const { exampleSkills, exampleStatuses } = await import('../src/core/registry/kit-examples.ts');
  const { BUILT_IN_STATUSES } = await import('../src/core/registry/statuses.ts');
  const { BUILT_IN_ITEMS, itemOf } = await import('../src/core/registry/items.ts');
  const { abilityOf, KIND_TAG } = await import('../src/core/registry/ability-kinds.ts');
  const { abilityId } = await import('../src/core/combat/ability-types.ts');
  const { tiles } = await import('../src/core/combat/space.ts');

  type StatusDefT = import('../src/core/combat/effect-ops.ts').StatusDef;
  type LandOpT = import('../src/core/combat/effect-ops.ts').LandOp;
  type TriggerT = import('../src/core/combat/triggers.ts').Trigger;
  type AbilityT = import('../src/core/combat/ability-types.ts').Ability;

  const isSelfTarget = (to: TriggerT['to']): boolean => to === 'self' || (typeof to === 'object' && to.kind === 'bearer');
  const isSelfAbility = (a: AbilityT): boolean =>
    a.aim === 'self'
    || a.shape.kind === 'self'
    || a.react?.when === 'turn'
    || ((a.react?.when === 'before' || a.react?.when === 'lethal') && a.react.reach === 0);

  const selfKeys = new Set<string>();
  const scanLand = (where: string, ops: readonly LandOpT[], targetsSelf: boolean, hits: string[]): void => {
    for (const op of ops) {
      if (targetsSelf && op.op === 'hasten') hits.push(`${where}: hasten lands on its own user/bearer`);
      if (op.op === 'applyStatus') {
        if (targetsSelf) selfKeys.add(op.key);
        scanStatus(where, op.def, targetsSelf, hits);
      }
    }
  };
  const scanTrigger = (where: string, tr: TriggerT, hits: string[]): void => {
    scanLand(`${where} -> trigger(${tr.on})`, tr.ops, isSelfTarget(tr.to), hits);
  };
  const scanStatus = (where: string, def: StatusDefT, onSelf: boolean, hits: string[]): void => {
    for (const tr of def.triggers ?? []) scanTrigger(`${where} (${def.label})`, tr, hits);
    if ('stack' in def && def.stack?.threshold) {
      const th = def.stack.threshold;
      scanLand(`${where} (${def.label}) -> threshold`, th.ops, onSelf && th.to.kind === 'bearer', hits);
    }
    if (def.end) scanLand(`${where} (${def.label}) -> end`, def.end.ops, onSelf, hits);
  };
  const scanAbility = (where: string, a: AbilityT, hits: string[]): void => {
    const selfOnly = isSelfAbility(a);
    for (const op of a.ops) {
      if (selfOnly && op.op === 'hasten') hits.push(`${where} ${a.name}: hasten on self-only ability`);
      if (op.op === 'applyStatus') {
        if (selfOnly) selfKeys.add(op.key);
        scanStatus(`${where} ${a.name}`, op.def, selfOnly, hits);
      }
    }
    if (a.zone) {
      for (const op of a.zone.ops) if (op.op === 'applyStatus') scanStatus(`${where} ${a.name} zone:${a.zone.name}`, op.def, false, hits);
      for (const op of a.zone.end ?? []) if (op.op === 'applyStatus') scanStatus(`${where} ${a.name} zone.end:${a.zone.name}`, op.def, false, hits);
      for (const tr of a.zone.triggers ?? []) scanTrigger(`${where} ${a.name} zone:${a.zone.name}`, tr, hits);
    }
  };

  // Self-test: catches self-aimed abilities, place+self-shape blinks, self/bearer triggers, and self end/threshold hastens, while allowing ally hastens.
  const badSelfActive = abilityOf('support', {
    id: abilityId('lint-bad-self'), name: 'Bad Roar', aim: 'self', shape: { kind: 'self' }, range: tiles(0), effect: null,
    ops: [{ op: 'hasten', share: 0.25 }],
  }, RULES);
  const badBlinkActive = abilityOf('support', {
    id: abilityId('lint-bad-blink'), name: 'Bad Blink', aim: 'place', shape: { kind: 'self' }, range: tiles(6), effect: null,
    ops: [{ op: 'hasten', share: 0.25 }],
  }, RULES);
  const badTriggerStatus: StatusDefT = {
    label: 'Bad Slip', desc: '', ops: [],
    triggers: [{ on: 'avoided', tag: null, to: 'self', limit: { kind: 'round' }, ops: [{ op: 'hasten', share: 0.33 }] }],
  };
  const badEndStatus: StatusDefT = {
    label: 'Bad End', desc: '', ops: [],
    end: { cleanse: 'cancel', ops: [{ op: 'hasten', share: 0.2 }] },
  };
  const syntheticBad: string[] = [];
  scanAbility('synthetic', badSelfActive, syntheticBad);
  scanAbility('synthetic', badBlinkActive, syntheticBad);
  scanStatus('synthetic', badTriggerStatus, true, syntheticBad);
  scanStatus('synthetic', badEndStatus, true, syntheticBad);
  expect(syntheticBad.length, 'rule catches all four self-hasten shapes').toBe(4);

  const goodAllyActive = abilityOf('support', {
    id: abilityId('lint-good-ally'), name: 'Good Rally', aim: 'ally', shape: { kind: 'touch', reach: tiles(6) }, range: tiles(6), effect: null,
    ops: [{ op: 'hasten', share: 0.4 }],
  }, RULES);
  const goodAreaStatus: StatusDefT = {
    label: 'Good Area', desc: '', ops: [],
    triggers: [{ on: 'used', tag: KIND_TAG.support, to: { kind: 'area', radius: tiles(2), on: 'allies' }, limit: { kind: 'each' }, ops: [{ op: 'hasten', share: 0.15 }] }],
  };
  const syntheticGood: string[] = [];
  scanAbility('synthetic', goodAllyActive, syntheticGood);
  scanStatus('synthetic', goodAreaStatus, true, syntheticGood);
  expect(syntheticGood, 'rule allows ally-targeted and ally-area hastens').toEqual([]);

  const hits: string[] = [];
  for (const [cls, sig] of Object.entries(CLASS_SIGNATURES)) {
    if (!sig) continue;
    if (sig.worn) scanStatus(`${cls} worn`, sig.worn.def, true, hits);
    for (const st of sig.statuses ?? []) scanStatus(`${cls} status:${st.key}`, st.def, false, hits);
    for (const a of sig.actives ?? []) scanAbility(`${cls} base`, a, hits);
  }
  for (const [cls, tree] of Object.entries(CLASS_TREES)) {
    if (!tree) continue;
    for (const n of tree.nodes) {
      for (const g of n.gifts) {
        if (g.kind === 'replace-worn') scanStatus(`${cls} ${n.id}`, g.worn.def, true, hits);
        else if (g.kind === 'replace-active') scanAbility(`${cls} ${n.id}`, g.active, hits);
      }
    }
  }
  for (const [cls, tree] of Object.entries(CLASS_TREES)) {
    if (!tree) continue;
    for (const n of tree.nodes) {
      for (const g of n.gifts) {
        if (g.kind === 'upgrade-status') scanStatus(`${cls} ${n.id} upgrade:${g.key}`, g.def, selfKeys.has(g.targetKey), hits);
      }
    }
  }
  for (const [tier, group] of Object.entries(KEYSTONES)) {
    for (const [k, make] of Object.entries(group)) {
      const ks = make(RULES);
      if (ks.worn) scanStatus(`keystone:${tier}:${k} ${ks.name}`, ks.worn, true, hits);
      if (ks.active) scanAbility(`keystone:${tier}:${k} ${ks.name}`, ks.active, hits);
      if (ks.awakened?.worn) scanStatus(`keystone:${tier}:${k} ${ks.name} awakened`, ks.awakened.worn, true, hits);
      if (ks.awakened?.active) scanAbility(`keystone:${tier}:${k} ${ks.name} awakened`, ks.awakened.active, hits);
    }
  }
  for (const [name, make] of Object.entries(SKILL_ABILITIES)) {
    const a = make(RULES);
    if (a) scanAbility(`skill:${name}`, a, hits);
  }
  for (const [k, def] of Object.entries(BUILT_IN_STATUSES)) scanStatus(`status:${k}`, def, false, hits);
  for (const [k, def] of Object.entries(exampleStatuses(RULES))) scanStatus(`example-status:${k}`, def, false, hits);
  for (const sk of exampleSkills(RULES)) {
    if (sk.type === 'active') {
      if (sk.ability) scanAbility(`example-skill:${sk.name}`, sk.ability, hits);
    } else if (sk.worn) scanStatus(`example-skill:${sk.name}`, sk.worn, true, hits);
  }
  for (const [defId, seed] of BUILT_IN_ITEMS) {
    const it = itemOf(RULES, seed);
    if (it.worn) scanStatus(`item:${defId} ${it.name}`, it.worn, true, hits);
    if (it.active) scanAbility(`item:${defId} ${it.name}`, it.active, hits);
    if (it.target !== 'other') {
      for (const op of it.effects ?? []) {
        if (op.op === 'hasten') hits.push(`item:${defId} ${it.name}: hasten on self consumable`);
        if (op.op === 'applyStatus') scanStatus(`item:${defId} ${it.name}`, op.def, true, hits);
      }
    }
  }
  expect(hits, 'hasteOn ignores t.id === user.id; use refund (or a self-curing statusGained refund trigger on a self-only active) instead of hasten').toEqual([]);
});

test('only src/core/intro.ts builds IntroDoc values and only src/edge/sync.ts writes the _intro room doc', async () => {
  // World-primer intro room state (`DOCS.intro`) has one pure builder (src/core/intro.ts) and one writer (sync.ts setIntro).
  const docOwner = 'src/core/intro.ts';
  const wireOwner = 'src/edge/sync.ts';
  const rawDocWrite = /sheets\/_intro\b|putDoc\(\s*['"]intro['"]/;
  const rawIntroObj = /\{\s*intro\s*:\s*(?:null|\{\s*card\b)/;
  expect(rawDocWrite.test("await putDoc('intro', data, gen);"), 'the rule sees a _intro putDoc').toBe(true);
  expect(rawIntroObj.test('return { intro: null, at: now };'), 'the rule sees a raw IntroDoc literal').toBe(true);

  const lines = await sourceLines('src');
  const wireHits = lines.filter(l => l.file !== wireOwner && !isComment(l.text) && rawDocWrite.test(l.text));
  expect(report(wireHits), 'write `_intro` only through app.api.sync.setIntro (src/edge/sync.ts)').toEqual([]);

  const docHits = lines.filter(l => l.file !== docOwner && l.file !== 'src/core/protocol.ts' && !isComment(l.text) && rawIntroObj.test(l.text));
  expect(report(docHits), 'build IntroDoc values only through src/core/intro.ts (introStart, introSetCard, introStep, introEnd, introRecordAnswer)').toEqual([]);
});

test('no shipped ability with swap or shove applies a status carrying root', async () => {
  // resolve.ts landOps runs before swapped() and pushed(), so a status carrying { op: 'root' } applied by the same
  // ability sets target stride to 0 and silently cancels both the swap and the shove (the Wave 3 Orbital Pull bug).
  const { RULES } = await import('../src/core/rules.ts');
  const { CLASS_SIGNATURES } = await import('../src/core/registry/class-powers.ts');
  const { CLASS_TREES } = await import('../src/core/registry/class-trees.ts');
  const { KEYSTONES } = await import('../src/core/registry/keystones.ts');
  const { SKILL_ABILITIES, monsterAbility } = await import('../src/core/registry/abilities.ts');
  const { SEEDS } = await import('../src/core/registry/monsters.ts');
  const { exampleSkills } = await import('../src/core/registry/kit-examples.ts');
  const { BUILT_IN_STATUSES } = await import('../src/core/registry/statuses.ts');
  const { BUILT_IN_ITEMS, itemOf } = await import('../src/core/registry/items.ts');
  const { abilityOf } = await import('../src/core/registry/ability-kinds.ts');
  const { abilityId } = await import('../src/core/combat/ability-types.ts');
  const { statusKey } = await import('../src/core/combat/effect-ops.ts');
  const { tiles } = await import('../src/core/combat/space.ts');
  const { tick } = await import('../src/core/combat/timeline.ts');

  type StatusDefT = import('../src/core/combat/effect-ops.ts').StatusDef;
  type AbilityT = import('../src/core/combat/ability-types.ts').Ability;
  type NodeGiftT = import('../src/core/registry/class-trees.ts').NodeGift;
  type TreeNodesT = { readonly nodes: readonly { readonly id: string; readonly gifts: readonly NodeGiftT[] }[] };
  type SigActivesT = { readonly actives?: readonly AbilityT[] };

  const movesTarget = (a: AbilityT): boolean => a.move?.kind === 'swap' || a.ops.some(o => o.op === 'shove');
  const hasRoot = (def: StatusDefT): boolean =>
    def.ops.some(o => o.op === 'root')
    || ('stack' in def && !!def.stack?.threshold?.ops.some(o => o.op === 'applyStatus' && hasRoot(o.def)));
  const statusHasRoot = (key: string, def: StatusDefT, follow?: true): boolean => {
    if (hasRoot(def)) return true;
    if (follow && key in BUILT_IN_STATUSES) return hasRoot(BUILT_IN_STATUSES[key as keyof typeof BUILT_IN_STATUSES]);
    return false;
  };
  const scanAbility = (where: string, a: AbilityT, hits: string[], movedStatusKeys?: Set<string>): void => {
    if (!movesTarget(a)) return;
    for (const op of a.ops) {
      if (op.op !== 'applyStatus') continue;
      movedStatusKeys?.add(op.key);
      if (statusHasRoot(op.key, op.def, op.follow)) {
        hits.push(`${where} ${a.name}: swap/shove applies status "${op.key}" (${op.def.label}) carrying root`);
      }
    }
  };
  const scanClass = (cls: string, sig: SigActivesT, tree: TreeNodesT | undefined, hits: string[]): void => {
    const movedKeys = new Set<string>();
    for (const a of sig.actives ?? []) scanAbility(`${cls} base`, a, hits, movedKeys);
    if (!tree) return;
    for (const n of tree.nodes) {
      for (const g of n.gifts) {
        if (g.kind === 'replace-active') scanAbility(`${cls} ${n.id}`, g.active, hits, movedKeys);
      }
    }
    for (const n of tree.nodes) {
      for (const g of n.gifts) {
        if (g.kind === 'upgrade-status' && movedKeys.has(g.targetKey) && hasRoot(g.def)) {
          hits.push(`${cls} ${n.id} upgrade:${g.key}: upgrades swap/shove status "${g.targetKey}" to carry root`);
        }
      }
    }
  };

  // Self-test: catches swap+root, shove+root, followed built-in root, and upgrade-status adding root (for both base and replace-active swap/shove actives); allows swap+shove+slow, plain root, and non-moving upgrade-status.
  const rootDef: StatusDefT = { label: 'Pinned', desc: '', ops: [{ op: 'root' }] };
  const slowDef: StatusDefT = { label: 'Crushed Stance', desc: '', ops: [{ op: 'speed', pct: -15 }, { op: 'share', on: 'dealt', pct: -15 }] };
  const badSwap = abilityOf('strike', {
    id: abilityId('lint-bad-swap'), name: 'Bad Swap', move: { kind: 'swap' },
    ops: [{ op: 'applyStatus', key: statusKey('lint-pin'), def: rootDef, duration: tick(2000) }],
  }, RULES);
  const badShove = abilityOf('blast', {
    id: abilityId('lint-bad-shove'), name: 'Orbital Pull',
    ops: [{ op: 'shove', dir: 'toward', from: 'aim', tiles: tiles(2) }, { op: 'applyStatus', key: statusKey('lint-pin'), def: rootDef, duration: tick(2000) }],
  }, RULES);
  const badFollow = abilityOf('strike', {
    id: abilityId('lint-bad-follow'), name: 'Bad Follow',
    ops: [{ op: 'shove', dir: 'away', from: 'user', tiles: tiles(1) }, { op: 'applyStatus', key: statusKey('restrained'), def: slowDef, duration: tick(2000), follow: true }],
  }, RULES);
  const goodSuplex = abilityOf('strike', {
    id: abilityId('lint-good-suplex'), name: 'Heavenly Suplex', move: { kind: 'swap' },
    ops: [{ op: 'shove', dir: 'away', from: 'user', tiles: tiles(2) }, { op: 'applyStatus', key: statusKey('lint-slow'), def: slowDef, duration: tick(2000) }],
  }, RULES);
  const goodAltShove = abilityOf('strike', {
    id: abilityId('lint-good-suplex'), name: 'Mountain Drop', move: { kind: 'swap' },
    ops: [{ op: 'shove', dir: 'away', from: 'user', tiles: tiles(3) }, { op: 'applyStatus', key: statusKey('lint-alt-slow'), def: slowDef, duration: tick(2000) }],
  }, RULES);
  const goodRoot = abilityOf('curse', {
    id: abilityId('lint-good-root'), name: 'Plain Snare',
    ops: [{ op: 'applyStatus', key: statusKey('lint-pin'), def: rootDef, duration: tick(2000) }],
  }, RULES);
  const goodPlainCurse = abilityOf('curse', {
    id: abilityId('lint-good-curse'), name: 'Plain Hex',
    ops: [{ op: 'applyStatus', key: statusKey('lint-hex'), def: slowDef, duration: tick(2000) }],
  }, RULES);
  const syntheticBad: string[] = [];
  scanAbility('synthetic', badSwap, syntheticBad);
  scanAbility('synthetic', badShove, syntheticBad);
  scanAbility('synthetic', badFollow, syntheticBad);
  expect(syntheticBad.length, 'rule catches swap+root, shove+root, and followed built-in root').toBe(3);

  const syntheticGood: string[] = [];
  scanAbility('synthetic', goodSuplex, syntheticGood);
  scanAbility('synthetic', goodRoot, syntheticGood);
  expect(syntheticGood, 'rule allows swap+shove with non-root statuses and non-moving roots').toEqual([]);

  const syntheticTreeHits: string[] = [];
  scanClass(
    'Synthetic',
    { actives: [goodSuplex, goodPlainCurse] },
    {
      nodes: [
        { id: 'n-replace', gifts: [{ kind: 'replace-active', targetId: goodSuplex.id, active: goodAltShove }] },
        { id: 'n-bad-base-upgrade', gifts: [{ kind: 'upgrade-status', targetKey: statusKey('lint-slow'), key: statusKey('lint-slow-2'), def: rootDef }] },
        { id: 'n-bad-alt-upgrade', gifts: [{ kind: 'upgrade-status', targetKey: statusKey('lint-alt-slow'), key: statusKey('lint-alt-slow-2'), def: rootDef }] },
        { id: 'n-ok-nonmoving-upgrade', gifts: [{ kind: 'upgrade-status', targetKey: statusKey('lint-hex'), key: statusKey('lint-hex-2'), def: rootDef }] },
        { id: 'n-ok-slow-upgrade', gifts: [{ kind: 'upgrade-status', targetKey: statusKey('lint-slow'), key: statusKey('lint-slow-3'), def: slowDef }] },
      ],
    },
    syntheticTreeHits,
  );
  expect(syntheticTreeHits.length, 'upgrade-status branch catches root added to base or replace-active swap/shove statuses and allows non-moving or non-root upgrades').toBe(2);
  expect(syntheticTreeHits[0]).toContain('n-bad-base-upgrade');
  expect(syntheticTreeHits[1]).toContain('n-bad-alt-upgrade');

  const hits: string[] = [];
  for (const [cls, sig] of Object.entries(CLASS_SIGNATURES)) {
    if (!sig) continue;
    scanClass(cls, sig, CLASS_TREES[cls as keyof typeof CLASS_TREES], hits);
  }
  for (const [tier, group] of Object.entries(KEYSTONES)) {
    for (const [k, make] of Object.entries(group)) {
      const ks = make(RULES);
      if (ks.active) scanAbility(`keystone:${tier}:${k} ${ks.name}`, ks.active, hits);
      if (ks.awakened?.active) scanAbility(`keystone:${tier}:${k} ${ks.name} awakened`, ks.awakened.active, hits);
    }
  }
  for (const [name, make] of Object.entries(SKILL_ABILITIES)) {
    const a = make(RULES);
    if (a) scanAbility(`skill:${name}`, a, hits);
  }
  for (const sk of exampleSkills(RULES)) {
    if (sk.type === 'active' && sk.ability) scanAbility(`example-skill:${sk.name}`, sk.ability, hits);
  }
  for (const [defId, seed] of BUILT_IN_ITEMS) {
    const it = itemOf(RULES, seed);
    if (it.active) scanAbility(`item:${defId} ${it.name}`, it.active, hits);
  }
  for (const seed of SEEDS) {
    for (const spec of seed[7]) scanAbility(`monster:${seed[0]}`, monsterAbility(spec, RULES), hits);
  }
  expect(hits, 'landOps runs before swapped()/pushed(), so a root applied on a swap or shove ability cancels the movement; use slow/stagger/hold instead of root').toEqual([]);
});

test('only tests/e2e/ledger.e2e.ts (and the CI files) names tests/e2e/shots, nothing reads it, and no test uses Playwright snapshot matchers', async () => {
  // The fast pre-push hook treats trees differing only by tests/e2e/shots/*.png as equivalent (scripts/ci-plan.ts,
  // scripts/ci-run.ts) and runs only typecheck for shots-only pushes. That is safe only while no test reads any
  // file under tests/e2e/shots/ and no Playwright snapshot matcher compares against committed PNGs.
  const namesShots = (text: string): boolean =>
    /tests\/e2e\/shots\b/.test(text)
    || /['"]tests['"]\s*,\s*['"]e2e['"]\s*,\s*['"]shots['"]/.test(text)
    || /['"]tests\/e2e['"]\s*,\s*['"]shots['"]/.test(text)
    || /['"]tests['"]\s*,\s*['"]e2e\/shots['"]/.test(text);
  const readsShots = (text: string): boolean =>
    /\b(Bun\.file|readFile(?:Sync)?|readdir(?:Sync)?|exists(?:Sync)?|l?stat(?:Sync)?|access(?:Sync)?|open(?:Sync|dir(?:Sync)?)?|createReadStream|require|fetch)\s*\(/.test(text);
  const importsShots = (text: string): boolean => /\bimport\s*\(|\bfrom\s+['"]/.test(text);
  const snapshotMatcher = /\b(toHaveScreenshot|toMatchSnapshot|snapshotDir)\b/;

  // CI test files in NAMES_SHOTS read .github/workflows/ci.yml (never tests/e2e/shots/).
  const CI_WORKFLOW_READ: Readonly<Record<string, RegExp>> = {
    'tests/ci-plan.test.ts': /^\s*const expected = jobsOfWorkflow\(readFileSync\(WORKFLOW, 'utf8'\)\)!\s*;?$/,
    'tests/ci-run.test.ts': /^\s*const WORKFLOW_YAML = readFileSync\(WORKFLOW, 'utf8'\)\s*;?$/,
  };

  const findShotReads = (lines: readonly Line[]): Line[] => {
    const filesNamingShots = new Set(lines.filter(l => namesShots(l.text)).map(l => l.file));
    return lines.filter(l => {
      if (l.file === 'tests/lint.test.ts') return false;
      if (!filesNamingShots.has(l.file)) return false;
      const isRead = readsShots(l.text) || (namesShots(l.text) && importsShots(l.text));
      if (!isRead) return false;
      const permit = CI_WORKFLOW_READ[l.file];
      return !(permit && permit.test(l.text));
    });
  };

  // Self-test: catches literal paths, join(...) segments, single-line and multi-line reads (including existsSync/statSync), and Playwright snapshot APIs; allows screenshot writes.
  expect(namesShots("const SHOTS_DIR = join('tests', 'e2e', 'shots', 'ledger');"), 'rule sees join() segments').toBe(true);
  expect(namesShots("const p = 'tests/e2e/shots/a.png';"), 'rule sees literal path').toBe(true);
  expect(namesShots("join('tests/e2e', 'shots', 'a.png')"), 'rule sees split path').toBe(true);
  expect(readsShots("readFileSync('tests/e2e/shots/a.png')"), 'rule sees readFileSync').toBe(true);
  expect(readsShots('existsSync(p)'), 'rule sees existsSync').toBe(true);
  expect(readsShots('statSync(p)'), 'rule sees statSync').toBe(true);
  expect(readsShots('readdir(dir)'), 'rule sees readdir').toBe(true);
  expect(findShotReads([
    { file: 'tests/e2e/ledger.e2e.ts', line: 1, text: "const dir = join('tests', 'e2e', 'shots', 'ledger');" },
    { file: 'tests/e2e/ledger.e2e.ts', line: 2, text: "const p = join(dir, 'cannery.png');" },
    { file: 'tests/e2e/ledger.e2e.ts', line: 3, text: 'if (existsSync(p)) statSync(p);' },
  ]).map(l => l.line), 'rule sees existsSync/statSync on a path built on another line').toEqual([3]);
  expect(findShotReads([
    { file: 'scripts/check.ts', line: 1, text: "const dir = 'tests/e2e/shots';" },
    { file: 'scripts/check.ts', line: 2, text: 'const names = readdirSync(dir);' },
    { file: 'scripts/check.ts', line: 3, text: 'const data = readFile(names[0]);' },
  ]).map(l => l.line), 'rule sees readdirSync and readFile on a path built on another line').toEqual([2, 3]);
  expect(findShotReads([
    { file: 'tests/e2e/ledger.e2e.ts', line: 1, text: "const dir = join('tests', 'e2e', 'shots', 'ledger');" },
    { file: 'tests/e2e/ledger.e2e.ts', line: 2, text: "await page.screenshot({ path: join(dir, 'a.png') });" },
  ]), 'plain screenshot write in ledger.e2e.ts passes').toEqual([]);
  expect(snapshotMatcher.test("await expect(page).toHaveScreenshot('a.png');"), 'rule sees toHaveScreenshot').toBe(true);
  expect(snapshotMatcher.test("expect(buf).toMatchSnapshot('a.png');"), 'rule sees toMatchSnapshot').toBe(true);
  expect(snapshotMatcher.test("snapshotDir: 'tests/e2e/shots',"), 'rule sees snapshotDir').toBe(true);
  expect(snapshotMatcher.test("await page.screenshot({ path: join(SHOTS_DIR, 'a.png') });"), 'plain screenshot write passes').toBe(false);

  const NAMES_SHOTS: Readonly<Record<string, string>> = {
    'tests/e2e/ledger.e2e.ts': 'writes beat screenshots into tests/e2e/shots/ledger; reads nothing from it',
    'scripts/ci-plan.ts': 'defines isShot and shotsOnly for tests/e2e/shots/*.png; reads nothing',
    'scripts/ci-run.ts': 'compares git trees for screenshot-only diffs; reads nothing from repo shots',
    'tests/ci-plan.test.ts': 'tests isShot, shotsOnly, and planOf with path strings; reads nothing',
    'tests/ci-run.test.ts': 'tests git shot equivalence in an isolated temp repo; reads nothing from repo shots',
    'tests/lint.test.ts': 'this rule',
  };

  const allLines: Line[] = [
    ...await sourceLines('src'),
    ...await sourceLines('scripts'),
    ...await sourceLines('tests'),
  ];
  for (const extra of ['server.ts', 'playwright.config.ts']) {
    (await Bun.file(`${ROOT}/${extra}`).text()).split('\n').forEach((text, i) => allLines.push({ file: extra, line: i + 1, text }));
  }
  const code = allLines.filter(line => !isComment(line.text));

  const ledgerNamed = code.filter(line => line.file === 'tests/e2e/ledger.e2e.ts' && namesShots(line.text));
  expect(ledgerNamed.length, 'rule sees tests/e2e/ledger.e2e.ts naming tests/e2e/shots via join(...)').toBeGreaterThan(0);

  const outside = code.filter(line => namesShots(line.text) && !(line.file in NAMES_SHOTS));
  expect(report(outside), 'only tests/e2e/ledger.e2e.ts (and the CI files) may name tests/e2e/shots').toEqual([]);

  const reads = findShotReads(code);
  expect(report(reads), 'nothing may read files under tests/e2e/shots/; screenshot equivalence depends on shots being write-only').toEqual([]);

  const snapScope = code.filter(line => (line.file.startsWith('tests/') || line.file === 'playwright.config.ts') && line.file !== 'tests/lint.test.ts');
  const snapHits = snapScope.filter(line => snapshotMatcher.test(line.text));
  expect(report(snapHits), 'do not use toHaveScreenshot, toMatchSnapshot, or snapshotDir; screenshot PNGs are not test inputs').toEqual([]);
});

test('width media breakpoints stay on 720, 721/1099, 1100 and 1500 (existing non-standard widths are frozen)', async () => {
  // Desktop and mobile layouts share one set of breakpoints: 720 (phone), 721..1099 (landscape phone / below desktop),
  // 1100 (desktop) and 1500 (wide desktop). Existing one-off and 900/899 widths are frozen at their exact counts so no
  // new 900 rules or ad-hoc widths creep in.
  const STANDARD = new Set([
    'max-width:720px',
    'min-width:721px',
    'max-width:1099px',
    'min-width:1100px',
    'min-width:1500px',
  ]);
  const FROZEN: Readonly<Record<string, number>> = {
    'public/app.css max-width:374px': 1,
    'public/app.css max-width:430px': 1,
    'src/views/maker.js max-width:600px': 1,
    'src/views/npc-maker.js min-width:460px': 1,
    'src/views/npc-maker.js min-width:520px': 1,
    'src/views/workshop.js min-width:900px': 1,
  };

  const extractWidths = (text: string): { width: string; offset: number }[] => {
    // Replace block comments with same-length whitespace/newlines so line numbers stay exact and commented examples are skipped.
    const clean = text.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '));
    const queries: { text: string; offset: number }[] = [];
    for (const m of clean.matchAll(/@media\s*([^{;'"`]+)/gi)) queries.push({ text: m[1]!, offset: m.index! });
    for (const m of clean.matchAll(/\bmatchMedia\s*\(\s*(['"`])([^'"`]+)\1/g)) queries.push({ text: m[2]!, offset: m.index! });
    const out: { width: string; offset: number }[] = [];
    for (const q of queries) {
      for (const m of q.text.matchAll(/\(\s*(min-width|max-width)\s*:\s*([^)]+)\)/gi)) {
        out.push({ width: `${m[1]!.toLowerCase()}:${m[2]!.replace(/\s+/g, '').toLowerCase()}`, offset: q.offset });
      }
      for (const m of q.text.matchAll(/\(\s*(?:width\s*[<>]=?\s*[^)]+|[^()<>]+?[<>]=?\s*width(?:\s*[<>]=?\s*[^)]+)?)\)/gi)) {
        out.push({ width: `range:${m[0]!.replace(/\s+/g, '').toLowerCase()}`, offset: q.offset });
      }
    }
    return out;
  };
  const widthsOnly = (text: string) => extractWidths(text).map(x => x.width);

  // Self-test: catches new 900px / ad-hoc / range width breakpoints in @media and matchMedia; ignores comments and CSS declarations.
  expect(widthsOnly('@media (min-width: 900px){.x{max-width:840px}}')).toEqual(['min-width:900px']);
  expect(widthsOnly('const mq = matchMedia("(max-width: 768px)");')).toEqual(['max-width:768px']);
  expect(widthsOnly('@media (width >= 900px){.x{display:grid}}')).toEqual(['range:(width>=900px)']);
  expect(widthsOnly('/* @media (min-width: 900px) */\n.box{max-width:840px}.win{min-width:0}')).toEqual([]);
  expect(widthsOnly('@media (min-width:1100px) and (hover:hover){.x{display:block}}')).toEqual(['min-width:1100px']);

  const filePaths: string[] = ['public/app.css', 'src/app.js'];
  for (const dir of ['src/views', 'src/edge']) {
    const names = (await readdir(`${ROOT}/${dir}`, { recursive: true })).filter(name => /\.(ts|js)$/.test(name)).sort();
    for (const name of names) filePaths.push(`${dir}/${name}`);
  }
  const counts = new Map<string, number>();
  const extra: string[] = [];

  for (const file of filePaths) {
    const raw = await Bun.file(`${ROOT}/${file}`).text();
    // Blank out // comment lines while preserving newlines so commented examples are skipped without shifting line numbers.
    const text = raw.split('\n').map(l => (/^\s*\/\//.test(l) ? '' : l)).join('\n');
    for (const hit of extractWidths(text)) {
      if (STANDARD.has(hit.width)) continue;
      const key = `${file} ${hit.width}`;
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key, next);
      if (!(key in FROZEN) || next > FROZEN[key]!) {
        const lineNo = text.slice(0, hit.offset).split('\n').length;
        extra.push(`${file}:${lineNo}: ${hit.width}`);
      }
    }
  }

  expect(extra, 'use one of the standard width breakpoints (720, 721/1099, 1100, 1500); do not add new 900 or ad-hoc width rules').toEqual([]);
  const stale = Object.entries(FROZEN).filter(([k, n]) => (counts.get(k) ?? 0) !== n).map(([k, n]) => `${k} (expected ${n}, found ${counts.get(k) ?? 0})`);
  expect(stale, 'update the frozen legacy width count when a non-standard breakpoint is removed').toEqual([]);
});

test('no getImageData call in src/: sprite pixels come from the pure PNG decoder, never canvas readback (L9)', async () => {
  // Reading pixels back from a canvas with getImageData premultiplies RGB by alpha and can shift soft pixels by 1,
  // breaking exact Wesnoth team-color and Rule 11 shadow matching. Decode PNG bytes with src/core/registry/sprites/png-decode.ts
  // and write recolored RGBA with putImageData instead.
  const reads = /\bgetImageData\s*\(/;
  expect(reads.test('const img = ctx.getImageData(0, 0, w, h);'), 'the rule sees getImageData').toBe(true);
  expect(reads.test('ctx.putImageData(img, 0, 0);'), 'putImageData is allowed').toBe(false);
  const hits = (await sourceLines('src')).filter(line => !isComment(line.text) && reads.test(line.text));
  expect(report(hits), 'never read sprite pixels back from a canvas with getImageData; decode PNG bytes with src/core/registry/sprites/png-decode.ts and write with putImageData').toEqual([]);
});

test('only src/core/journal.ts (and hunter.ts defaults/repair/wire-strip) writes hunter.journal', async () => {
  const owners = new Set(['src/core/journal.ts', 'src/core/hunter/hunter.ts']);
  const stripComments = (src: string): string =>
    src.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
  const write = /\.journal\s*(?:=(?![=>])|\?\?=|\|\|=)|\{\s*\.\.\.[^,{}]+,[^{}]*(?<![.\w$])journal\s*[:,}]/g;
  const hasWrite = (s: string): boolean => { write.lastIndex = 0; return write.test(s); };
  expect(hasWrite('h.journal = [];'), 'catches dot write').toBe(true);
  expect(hasWrite('return { ...h, journal: next };'), 'catches spread write').toBe(true);
  expect(hasWrite('const list = h.journal;'), 'allows read').toBe(false);
  const files = (await readdir(`${ROOT}/src`, { recursive: true }))
    .filter(n => /\.(ts|js)$/.test(n))
    .sort()
    .map(n => `src/${n}`);
  const hits: Line[] = [];
  for (const file of files) {
    if (owners.has(file)) continue;
    const cleaned = stripComments(await Bun.file(`${ROOT}/${file}`).text());
    write.lastIndex = 0;
    for (const m of cleaned.matchAll(write)) {
      const line = cleaned.slice(0, m.index).split('\n').length;
      hits.push({ file, line, text: m[0].replace(/\s+/g, ' ').trim() });
    }
  }
  expect(report(hits), 'write hunter.journal only through src/core/journal.ts').toEqual([]);
});

test('only src/core/sent-cards.ts (and save.ts defaults/repair) writes Save.sentCards', async () => {
  const owners = new Set(['src/core/sent-cards.ts', 'src/core/save.ts']);
  const stripComments = (src: string): string =>
    src.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
  const write = /\.sentCards\s*(?:=(?![=>])|\?\?=|\|\|=)|\{\s*\.\.\.[^,{}]+,[^{}]*(?<![.\w$])sentCards\s*[:,}]/g;
  const hasWrite = (s: string): boolean => { write.lastIndex = 0; return write.test(s); };
  expect(hasWrite('save.sentCards = [];'), 'catches dot write').toBe(true);
  expect(hasWrite('return { ...save, sentCards: next };'), 'catches spread write').toBe(true);
  expect(hasWrite('const sent = save.sentCards;'), 'allows read').toBe(false);
  const files = (await readdir(`${ROOT}/src`, { recursive: true }))
    .filter(n => /\.(ts|js)$/.test(n))
    .sort()
    .map(n => `src/${n}`);
  const hits: Line[] = [];
  for (const file of files) {
    if (owners.has(file)) continue;
    const cleaned = stripComments(await Bun.file(`${ROOT}/${file}`).text());
    write.lastIndex = 0;
    for (const m of cleaned.matchAll(write)) {
      const line = cleaned.slice(0, m.index).split('\n').length;
      hits.push({ file, line, text: m[0].replace(/\s+/g, ' ').trim() });
    }
  }
  expect(report(hits), 'write Save.sentCards only through src/core/sent-cards.ts').toEqual([]);
});

test('GM-only cue.ts and sent-cards.ts are never imported by wire code, player Journal modules, or player views', async () => {
  const allowedCue = new Set([
    'src/core/api.ts',
    'src/core/ledger-hooks.ts',
    'src/views/cards-gm.js',
  ]);
  const allowedSent = new Set([
    'src/core/save.ts',
    'src/core/ledger-strip.ts',
    'src/edge/sync.ts',
    'src/views/cards-gm.js',
  ]);
  const importRe = /\b(?:import|export)\b[\s\S]*?\bfrom\s*['"]([^'"]+)['"]/g;
  const files = (await readdir(`${ROOT}/src`, { recursive: true }))
    .filter(n => /\.(ts|js)$/.test(n))
    .sort()
    .map(n => `src/${n}`);
  const badCue: string[] = [];
  const badSent: string[] = [];
  for (const file of files) {
    const clean = (await Bun.file(`${ROOT}/${file}`).text())
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    for (const m of clean.matchAll(importRe)) {
      const resolved = join(file, '..', m[1]!);
      if (resolved === 'src/core/cue.ts' && !allowedCue.has(file)) badCue.push(file);
      if (resolved === 'src/core/sent-cards.ts' && !allowedSent.has(file)) badSent.push(file);
    }
  }
  expect(badCue, 'only GM-only modules may import src/core/cue.ts; player views and wire code import only src/core/card.ts').toEqual([]);
  expect(badSent, 'only GM save/strip/cards-gm/sync may import src/core/sent-cards.ts').toEqual([]);
});

// Footprints (plan.md L): every body-to-body or body-to-tile distance goes through between() or reach() in space.ts,
// never dist(a.place, b.place). Each remaining dist( call outside space.ts is counted here: map-view.ts (2, single-body
// displacement), fight.ts (2, nearestFreeTile sorting against a tile anchor), fight-view.ts (1, omenOnYou tile check).
const DIST_CALLS: Readonly<Record<string, number>> = {
  'src/core/combat/map-view.ts': 2,
  'src/core/combat/fight.ts': 2,
  'src/core/combat/fight-view.ts': 1,
};
test('no new dist( calls outside space.ts: use between and reach for multi-tile footprints', async () => {
  const call = /\bdist\s*\(/g;
  expect(('dist(a.place, b.place)'.match(call) ?? []).length).toBe(1);
  expect(('between(a, b) + reach(a, p)'.match(call) ?? []).length).toBe(0);
  const counts: Record<string, number> = {};
  for (const line of await sourceLines('src')) {
    if (isComment(line.text) || line.file === 'src/core/combat/space.ts') continue;
    const n = (line.text.match(call) ?? []).length;
    if (n) counts[line.file] = (counts[line.file] ?? 0) + n;
  }
  const over = Object.entries(counts).filter(([file, n]) => n > (DIST_CALLS[file] ?? 0))
    .map(([file, n]) => `${file}: ${n} dist( calls, ${DIST_CALLS[file] ?? 0} listed. Use between or reach from space.ts instead of dist.`);
  expect(over).toEqual([]);
});

// Footprints (plan.md L): body lists become occupied tiles via filled(bodies) in space.ts, never .map(x => x.place).
// map-view.ts holds 7 non-body tile maps (walks, ends, terrain, dodge tiles).
const PLACE_MAP_CALLS: Readonly<Record<string, number>> = {
  'src/core/combat/map-view.ts': 7,
};
test('no .map(x => x.place) in src/core/combat outside space.ts: use filled for bodies', async () => {
  const pat = /\.map\s*\(\s*\(?([a-zA-Z_$][\w$]*)\)?\s*=>\s*\1\.place\b/g;
  expect(('bodies.map(b => b.place)'.match(pat) ?? []).length).toBe(1);
  expect(('filled(bodies)'.match(pat) ?? []).length).toBe(0);
  const counts: Record<string, number> = {};
  for (const line of await sourceLines('src/core/combat')) {
    if (isComment(line.text) || line.file === 'src/core/combat/space.ts') continue;
    const n = (line.text.match(pat) ?? []).length;
    if (n) counts[line.file] = (counts[line.file] ?? 0) + n;
  }
  const over = Object.entries(counts).filter(([file, n]) => n > (PLACE_MAP_CALLS[file] ?? 0))
    .map(([file, n]) => `${file}: ${n} .map(x => x.place) calls, ${PLACE_MAP_CALLS[file] ?? 0} listed. Use filled(bodies) from space.ts instead.`);
  expect(over).toEqual([]);
});

test('sprite document footprints match monster seeds and keep type-table documents 1x1 (L10)', () => {
  const monsters = seedMonsters(RULES);
  expect(monsters.length).toBe(SEEDS.length);
  for (let i = 0; i < SEEDS.length; i++) {
    const slug = SEEDS[i]![0];
    const m = monsters[i]!;
    const expected = m.foot ?? ONE;
    const entry = PNG_SEED_TABLE[slug];
    expect(entry, `PNG_SEED_TABLE missing seed slug ${slug}`).toBeDefined();
    if (entry && entry !== 'icon') {
      const doc = PNG_SPRITE_BY_ID[entry];
      expect(doc, `missing sprite doc ${entry} for seed ${slug}`).toBeDefined();
      expect(doc!.footprint, `seed ${slug} doc ${entry} footprint must equal monster foot`).toEqual(expected);
    }
    if (m.foot) {
      const fig = monsterFigure(m);
      if (fig !== null) {
        const doc = PNG_SPRITE_BY_ID[fig];
        expect(doc, `missing resolved sprite doc ${fig} for large seed ${slug}`).toBeDefined();
        expect(doc!.footprint, `large seed ${slug} must resolve to a doc of its footprint or icon`).toEqual(m.foot);
      } else {
        expect(entry, `large seed ${slug} without figure must map to icon`).toBe('icon');
      }
    }
  }
  for (const [type, entry] of Object.entries(PNG_TYPE_TABLE)) {
    if (entry === 'icon') continue;
    const doc = PNG_SPRITE_BY_ID[entry];
    expect(doc, `missing sprite doc ${entry} for type ${type}`).toBeDefined();
    expect(doc!.footprint, `type-table doc ${entry} for ${type} must be 1x1`).toEqual(ONE);
  }
});

// ── UI smells regression guards (U1–U7) ──

async function uiStyleLines(): Promise<Line[]> {
  const pubNames = (await readdir(`${ROOT}/public`, { recursive: true }))
    .filter(n => /\.(css|html)$/.test(n))
    .sort();
  const pubLines: Line[] = [];
  for (const name of pubNames) {
    const text = await Bun.file(`${ROOT}/public/${name}`).text();
    text.split('\n').forEach((line, i) => pubLines.push({ file: `public/${name}`, line: i + 1, text: line }));
  }
  return [...pubLines, ...(await sourceLines('src'))];
}

test('no backdrop-filter blur in public/ or src/', async () => {
  const blur = /\b(?:-webkit-)?backdrop-filter\s*:\s*(?!none\b)/i;
  expect(blur.test('.win{backdrop-filter:blur(8px)}'), 'catches backdrop-filter blur').toBe(true);
  expect(blur.test('.win{-webkit-backdrop-filter:blur(12px)}'), 'catches webkit backdrop-filter blur').toBe(true);
  expect(blur.test('.win{backdrop-filter:none}'), 'allows explicit none').toBe(false);
  const hits = (await uiStyleLines()).filter(({ text }) => !isComment(text) && blur.test(text));
  expect(report(hits), 'use matte solid surfaces (--surf-0..2, --panel-solid) instead of backdrop-filter blur').toEqual([]);
});

// Motivated gameplay/tactical radial-gradients only (map dot grid, rough terrain pattern, large boss disc, hit vignette).
const RADIAL_GRADIENT_COUNTS: Readonly<Record<string, number>> = {
  'public/app.css': 1,        // .m-vig combat hit damage vignette
  'src/views/map.js': 4,      // .mp-frame::after edge vignette, .mp-floor dot grid, .mp-t.rough dots, large boss disc
  'src/views/map-maker.js': 1, // .mpm-c.rough terrain brush swatch
};
test('no ambient body, overlay, or modal radial-gradient backdrops in public/ or src/', async () => {
  const pat = /radial-gradient\s*\(/gi;
  expect(('body{background:radial-gradient(circle,#123,#000)}'.match(pat) ?? []).length, 'catches ambient radial-gradient').toBe(1);
  expect(('body{background:var(--ground)}'.match(pat) ?? []).length, 'allows flat ground').toBe(0);
  const counts: Record<string, number> = {};
  const extra: Line[] = [];
  for (const line of await uiStyleLines()) {
    if (isComment(line.text)) continue;
    const n = (line.text.match(pat) ?? []).length;
    if (!n) continue;
    counts[line.file] = (counts[line.file] ?? 0) + n;
    if (!(line.file in RADIAL_GRADIENT_COUNTS)) extra.push(line);
  }
  expect(report(extra), 'use flat surfaces (--ground, --surf-1, --surf-2) instead of ambient radial-gradient backdrops').toEqual([]);
  const over = Object.entries(counts)
    .filter(([file, n]) => n > (RADIAL_GRADIENT_COUNTS[file] ?? 0))
    .map(([file, n]) => `${file}: ${n} radial-gradient( calls, ${RADIAL_GRADIENT_COUNTS[file] ?? 0} permitted`);
  expect(over, 'do not add new radial-gradient backdrops').toEqual([]);
});

test('no color emoji or unguarded emoji-prone dingbats in controls, headings, or UI copy', async () => {
  // Bans Supplementary Plane color emojis and decorative warning/star/sparkle dingbats everywhere in non-comment UI source,
  // and ensures emoji-prone monochrome nav glyphs (⚔ ⚒ ☠ ⚙ ⌨) only appear inside src/app.js (which appends \uFE0E via glyph())
  // or registerView icon:'...' metadata routed through src/app.js glyph().
  const banned = /[\u{1F300}-\u{1FAFF}\u26A0\u2728\u2B50\u2605]/u;
  const unguardedNav = /[\u2694\u2692\u2620\u2699\u2328](?!\uFE0E)/u;
  const iconMeta = /\bicon\s*:\s*['"][\u2694\u2692\u2620\u2699\u2328]['"]/u;

  expect(banned.test('🚀 Fast performance'), 'catches color emoji').toBe(true);
  expect(banned.test('⚠ Daily quest incomplete'), 'catches decorative warning emoji').toBe(true);
  expect(banned.test('<span>★ Boss</span>'), 'catches decorative star').toBe(true);
  expect(unguardedNav.test('<h2>⚔ Fight</h2>'), 'catches unguarded dingbat').toBe(true);
  expect(unguardedNav.test('<h2>⚔\uFE0E Fight</h2>'), 'allows FE0E-guarded text glyph').toBe(false);

  const hits: Line[] = [];
  for (const line of await uiStyleLines()) {
    if (isComment(line.text)) continue;
    if (banned.test(line.text)) {
      hits.push(line);
      continue;
    }
    if (unguardedNav.test(line.text)) {
      if (line.file === 'src/app.js') continue; // TEXT_GLYPHS + nav definitions pass through glyph() which appends \uFE0E
      if (iconMeta.test(line.text)) continue;   // view icon metadata rendered through src/app.js glyph()
      hits.push(line);
    }
  }
  expect(report(hits), 'keep controls and headings free of color emojis and decorative dingbats; guard monochrome nav glyphs with \\uFE0E via src/app.js glyph()').toEqual([]);
});

// Colored >=28px box-shadow halos are permitted ONLY for the full-screen read-aloud intro stand-in (3 lines) and hit damage vignette (1 line).
const HALO_28_COUNTS: Readonly<Record<string, number>> = {
  'public/app.css': 4, // .intro-standin (3 accent fallbacks) + .m-vig combat damage vignette
};
test('no .3em toast tags and no >=28px colored glow halos outside intro and damage vignettes', async () => {
  const splitLayers = (val: string): string[] => {
    const out: string[] = [];
    let depth = 0, cur = '';
    for (const ch of val) {
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      if (ch === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
    }
    out.push(cur);
    return out;
  };
  const isColoredHalo28 = (layer: string): boolean => {
    let noFn = layer;
    while (/[a-zA-Z-]+\([^()]*\)/.test(noFn)) noFn = noFn.replace(/[a-zA-Z-]+\([^()]*\)/g, '');
    const lens = [...noFn.matchAll(/(?<![.\w-])(-?\d+(?:\.\d+)?)(?:px)?\b/g)].map(m => Number(m[1]));
    if (lens.length < 3 || (lens[2] ?? 0) < 28) return false;
    const rgb = layer.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
    if (rgb && Number(rgb[1]) <= 35 && Number(rgb[2]) <= 35 && Number(rgb[3]) <= 35) return false;
    return true;
  };
  const hasHalo28 = (line: string): boolean => {
    for (const m of line.matchAll(/box-shadow\s*:([^;}\n`]+)/gi)) {
      if (splitLayers(m[1]!).some(isColoredHalo28)) return true;
    }
    return false;
  };
  const wideToastTag = /\.toast[^{}\n]*\{[^}\n]*\bletter-spacing\s*:\s*(?:0?\.2[5-9]|0?\.[3-9]|[1-9]\d*(?:\.\d+)?)em\b/i;

  expect(wideToastTag.test('.toast .t-tag{letter-spacing:.3em}'), 'catches .3em toast tag').toBe(true);
  expect(wideToastTag.test('.toast .t-tag{letter-spacing:.04em}'), 'allows tight toast tag').toBe(false);
  expect(hasHalo28('.ob-win{box-shadow:0 0 40px rgba(63,192,255,.45)}'), 'catches 40px cyan halo').toBe(true);
  expect(hasHalo28('.tg-win{box-shadow:0 0 36px rgba(63,192,255,.42)}'), 'catches 36px cyan halo').toBe(true);
  expect(hasHalo28('.ob-win{box-shadow:0 12px 36px rgba(0,0,0,.62)}'), 'allows neutral dark elevation drop shadow').toBe(false);

  const toastHits: Line[] = [];
  const haloCounts: Record<string, number> = {};
  const haloExtra: Line[] = [];
  for (const line of await uiStyleLines()) {
    if (isComment(line.text)) continue;
    if (wideToastTag.test(line.text)) toastHits.push(line);
    if (hasHalo28(line.text)) {
      haloCounts[line.file] = (haloCounts[line.file] ?? 0) + 1;
      if (!(line.file in HALO_28_COUNTS)) haloExtra.push(line);
    }
  }
  expect(report(toastHits), 'keep .toast tag letter-spacing compact (<= .06em) so 360px toasts never crush their body text').toEqual([]);
  expect(report(haloExtra), 'use crisp 1-2px colored borders and matte dark elevation (rgba(0,0,0,...)) instead of >=28px colored glow halos').toEqual([]);
  const over = Object.entries(haloCounts)
    .filter(([file, n]) => n > (HALO_28_COUNTS[file] ?? 0))
    .map(([file, n]) => `${file}: ${n} >=28px colored box-shadow halos, ${HALO_28_COUNTS[file] ?? 0} permitted`);
  expect(over, 'do not add new >=28px colored glow halos').toEqual([]);
});

test('only approved gold and item writers call addGold or putItem (rewards must route through grant)', async () => {
  // Fable Architecture Ruling 8 (F16): rewards (including Practice Gate) pay gold and items through `grant` in
  // `src/core/hunter/grant.ts` so bag fitting, stacking, debt/guild rules, and heard defs stay in one place.
  // Any other caller of `addGold` or `putItem` must be explicitly listed here with its non-reward reason.
  const ADD_GOLD_OWNERS: Readonly<Record<string, string>> = {
    'src/core/hunter/inventory.ts': 'defines addGold',
    'src/core/hunter/grant.ts': 'the one reward writer (`grant`)',
    'src/core/hunter/classes.ts': 'gold fees for class swaps and locker unlocks',
    'src/core/hunter/crystal.ts': 'selling mana crystals for gold',
    'src/core/hunter/respec.ts': 'gold fee for stat respec',
    'src/core/trade/goods.ts': 'player-to-player trade and stash gold transfers',
    'src/views/inventory.js': 'GM manual gold edit (`InventoryApi.addGold`)',
  };
  const PUT_ITEM_OWNERS: Readonly<Record<string, string>> = {
    'src/core/hunter/inventory.ts': 'defines putItem and shop buy',
    'src/core/hunter/grant.ts': 'the one reward writer (`grant`)',
    'src/core/hunter/templates.ts': 'starter-template onboarding kit setup',
    'src/core/starter.ts': 'seeded starter campaign hunter setup',
    'src/core/trade/goods.ts': 'player-to-player trade and stash item transfers',
    'src/views/inventory.js': 'GM manual item add (`InventoryApi.giveItem`)',
    'src/views/ledger.js': 'The Ledger keepsake item grant',
  };
  const callAddGold = /(?<![.\w$])addGold\s*\(/;
  const callPutItem = /(?<![.\w$])putItem\s*\(/;
  const isDecl = /^\s*export\s+(?:function|const)\s+(?:addGold|putItem)\b/;
  const isInterfaceMethod = /^\s*addGold\s*\([^)]*\)\s*:\s*void\s*;/;

  expect(callAddGold.test('  let h = addGold(existing, 35);'), 'catches direct addGold call').toBe(true);
  expect(callPutItem.test('  h = putItem(h, potionGrant, next("i"), R);'), 'catches direct putItem call').toBe(true);
  expect(callAddGold.test('  if (n) api.addGold(id, n);'), 'ignores api.addGold method call').toBe(false);
  expect(isInterfaceMethod.test('  addGold(hid: string, n: number): void;'), 'ignores InventoryApi signature').toBe(true);

  const hits: Line[] = [];
  for (const line of await sourceLines('src')) {
    if (isComment(line.text) || isDecl.test(line.text)) continue;
    if (line.file === 'src/core/api.ts' && isInterfaceMethod.test(line.text)) continue;
    if (callAddGold.test(line.text) && !(line.file in ADD_GOLD_OWNERS)) hits.push(line);
    if (callPutItem.test(line.text) && !(line.file in PUT_ITEM_OWNERS)) hits.push(line);
  }
  expect(
    report(hits),
    'route rewards through grant() in src/core/hunter/grant.ts instead of calling addGold() or putItem() directly (or document a non-reward owner in tests/lint.test.ts)',
  ).toEqual([]);
});

test('nothing outside freshRemoteJoins calls remoteJoin, remoteShadowJoin, remoteRow, or remoteShadowRow', async () => {
  // F23 / review-g82: every remote player or remote shadow entering a fight must pass through `freshRemoteJoins` in
  // `src/views/combat.js` so no join path can stand up a dead remote player from a stale cached sheet.
  const callRe = /(?<![.\w$])(?:remoteJoin|remoteShadowJoin|remoteRow|remoteShadowRow)\s*\(/;
  const isRowDecl = /^\s*export\s+(?:function|const)\s+(?:remoteRow|remoteShadowRow)\b/;

  const freshSpan = (src: string): { startLine: number; endLine: number } | null => {
    const m = /\bfunction\s+freshRemoteJoins\s*\([^)]*\)\s*\{/.exec(src);
    if (!m) return null;
    const startLine = src.slice(0, m.index).split('\n').length;
    let depth = 1, i = m.index + m[0].length;
    for (; i < src.length && depth > 0; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}') depth--;
    }
    const endLine = src.slice(0, i).split('\n').length;
    return { startLine, endLine };
  };

  const outsideHits = (file: string, src: string): Line[] => {
    const span = file === 'src/views/combat.js' ? freshSpan(src) : null;
    const lines = src.split('\n');
    const bad: Line[] = [];
    for (let idx = 0; idx < lines.length; idx++) {
      const lineNo = idx + 1, text = lines[idx]!;
      if (isComment(text)) continue;
      if (file === 'src/core/combat/rows.ts' && isRowDecl.test(text)) continue;
      if (span && lineNo >= span.startLine && lineNo <= span.endLine) continue;
      if (callRe.test(text)) bad.push({ file, line: lineNo, text });
    }
    return bad;
  };

  // Self-tests: catches calls outside freshRemoteJoins and allows calls inside it.
  const okSample = [
    'function freshRemoteJoins(list) {',
    '  const remoteJoin = r => ({ row: remoteRow(r.data, r.key, id, R) });',
    '  const remoteShadowJoin = (s, k, o) => ({ row: remoteShadowRow(s, k, o, id, R) });',
    '  return remoteJoin(list[0]) || remoteShadowJoin(s, k, o);',
    '}',
  ].join('\n');
  expect(outsideHits('src/views/combat.js', okSample)).toEqual([]);
  expect(outsideHits('src/views/combat.js', `${okSample}\nadd([remoteJoin(rm)]);`).length).toBe(1);
  expect(outsideHits('src/views/combat.js', `${okSample}\nadd([remoteShadowJoin(s, rm.key, owner.id)]);`).length).toBe(1);
  expect(outsideHits('src/views/combat.js', `${okSample}\nconst x = remoteRow(rm.data, rm.key, id, R);`).length).toBe(1);
  expect(outsideHits('src/views/bestiary.js', 'const x = remoteShadowRow(s, key, owner, id, R);').length).toBe(1);

  const combatSrc = await Bun.file(`${ROOT}/src/views/combat.js`).text();
  const span = freshSpan(combatSrc);
  expect(span, 'freshRemoteJoins exists in src/views/combat.js').not.toBeNull();
  const body = combatSrc.split('\n').slice(span!.startLine - 1, span!.endLine).join('\n');
  expect(body.includes('remoteJoin('), 'freshRemoteJoins calls remoteJoin').toBe(true);
  expect(body.includes('remoteShadowJoin('), 'freshRemoteJoins calls remoteShadowJoin').toBe(true);

  const hits: Line[] = [];
  const names = (await readdir(`${ROOT}/src`, { recursive: true })).filter(name => /\.(ts|js)$/.test(name)).sort();
  for (const name of names) {
    const file = `src/${name}`;
    const src = await Bun.file(`${ROOT}/${file}`).text();
    hits.push(...outsideHits(file, src));
  }
  expect(
    report(hits),
    'route every remote fight join through freshRemoteJoins in src/views/combat.js instead of calling remoteJoin, remoteShadowJoin, remoteRow, or remoteShadowRow directly',
  ).toEqual([]);
});

test('only src/core/gates/solo.ts passes SelfPayCtx.approved', async () => {
  // review-g15: SelfPayCtx.approved bypasses the one reward router (pending.ts `ROUTE`). Only keyed personal gate
  // settlement in `src/core/gates/solo.ts` (clamped by `keyCeiling`) may pass it.
  const APPROVED_ALLOWED = new Set(['src/core/gates/solo.ts', 'src/core/hunter/pending.ts']);
  const selfPayRefRe = /\b(?:selfPay|selfPaid|SelfPayCtx)\b/;
  const approvedPropRe = /(?:^|[{,\s])approved\s*(?::|,|\})/;

  const badApprovedHits = (file: string, src: string): Line[] => {
    if (APPROVED_ALLOWED.has(file)) return [];
    if (!selfPayRefRe.test(src)) return [];
    const lines = src.split('\n');
    const bad: Line[] = [];
    for (let idx = 0; idx < lines.length; idx++) {
      const text = lines[idx]!;
      if (isComment(text)) continue;
      const code = text.replace(/\/\/.*$/, '');
      if (approvedPropRe.test(code)) bad.push({ file, line: idx + 1, text });
    }
    return bad;
  };

  // Self-tests: catches direct, spread, shorthand, and typed-ctx passing of `approved` outside solo.ts.
  expect(badApprovedHits('src/core/gates/solo.ts', 'selfPay(s, hid, r, { ...c, approved: true });')).toEqual([]);
  expect(badApprovedHits('src/core/hunter/pending.ts', 'export type SelfPayCtx = { readonly approved?: boolean };')).toEqual([]);
  expect(badApprovedHits('src/core/hunter/noticed.ts', 'selfPaid(s, hid, r, { ...c, seat: ALONE });')).toEqual([]);
  expect(badApprovedHits('src/core/hunter/noticed.ts', 'selfPaid(s, hid, r, { ...c, approved: true });').length).toBe(1);
  expect(badApprovedHits('src/core/hunter/noticed.ts', 'const ctx: SelfPayCtx = { ...c, approved };\nselfPay(s, hid, r, ctx);').length).toBe(1);
  expect(badApprovedHits('src/core/gates/pay.ts', 'selfPay(s, hid, r, { ...c, ...(ok ? { approved: true } : {}) });').length).toBe(1);

  const soloSrc = await Bun.file(`${ROOT}/src/core/gates/solo.ts`).text();
  expect(approvedPropRe.test(soloSrc), 'src/core/gates/solo.ts still passes SelfPayCtx.approved').toBe(true);

  const hits: Line[] = [];
  const names = (await readdir(`${ROOT}/src`, { recursive: true })).filter(name => /\.(ts|js)$/.test(name)).sort();
  for (const name of names) {
    const file = `src/${name}`;
    const src = await Bun.file(`${ROOT}/${file}`).text();
    hits.push(...badApprovedHits(file, src));
  }
  expect(
    report(hits),
    'only src/core/gates/solo.ts may pass SelfPayCtx.approved (all other self-paid rewards must route through pending.ts ROUTE)',
  ).toEqual([]);
});

test('a view writes rulesOverrides only through src/core/hunter/build.ts (never constructs rulesOverrides directly)', async () => {
  // Fable c1 ruling: one writer `ruleSet` (plus `rulesSaved`, `rulesReset`, `rollTableSaved`, `rollTableReset`, and the
  // switch steps that call `ruleSet`) in src/core/hunter/build.ts owns every view write to `save.rulesOverrides`.
  const directWrite = /(?<!\.)\brulesOverrides\s*:(?!\s*Record\b)|\brulesOverrides\s*=(?!=)/;
  const old = [
    "  const setOv = (fn, said = []) => gmWrite('gm-rules', d => ({ ...d, rulesOverrides: fn(isObj(d.rulesOverrides) ? d.rulesOverrides : {}) }), [], said);",
    "  save.rulesOverrides = { pointsPerLevel: 5 };",
  ];
  expect(old.every(t => directWrite.test(t)), 'the rule catches direct rulesOverrides object spreads and assignments').toBe(true);
  expect(directWrite.test("  const ov = () => (isObj(S().rulesOverrides) ? S().rulesOverrides : {});"), 'and allows reads').toBe(false);
  expect(directWrite.test("  store.apply('gm-rules', s => ruleSet(s, 'pointsPerLevel', 5));"), 'and allows ruleSet').toBe(false);

  const hits = (await sourceLines('src/views')).filter(l => !isComment(l.text) && directWrite.test(l.text.replace(/\/\/.*$/, '')));
  expect(report(hits), 'write rulesOverrides only through ruleSet, rulesSaved, rulesReset, rollTableSaved, rollTableReset, or a switch step in src/core/hunter/build.ts').toEqual([]);
});

test('every registered view, declared sub-tab, and titled panel has a place row in src/core/places.ts with one label', async () => {
  // Fable d6 ruling: src/core/places.ts is the one registry of every view, sub-tab, and titled panel, with one label per place.
  const map = await buildMap();
  const files = new Map((await sourceTexts('src/views')).map(f => [f.file, f.text]));

  // Helper: extract the balanced object literal starting at `openIdx` (must point to `{`).
  const readObj = (src: string, openIdx: number): string => {
    const { skel } = lex(src);
    let depth = 0;
    for (let i = openIdx; i < src.length; i++) {
      if (skel[i] === '{') depth++;
      else if (skel[i] === '}') {
        depth--;
        if (depth === 0) return src.slice(openIdx, i + 1);
      }
    }
    return src.slice(openIdx);
  };
  const litProp = (obj: string, prop: string): string | null => {
    const m = new RegExp(`(?:^|[{,\\s])${prop}\\s*:\\s*(['"])([^'"\\n]*)\\1`).exec(obj);
    return m ? m[2]! : null;
  };
  const hasProp = (obj: string, prop: string): boolean => new RegExp(`(?:^|[{,\\s])${prop}\\s*:`).test(obj);

  // 1. Every registered view has a matching `isView` place row and matching literal label (when literal).
  const viewPlaces = new Map(PLACES.filter(p => p.isView).map(p => [p.target.view as string, p]));
  const registeredViewIds = new Set(map.views.map(v => v.id));
  const missingViews: string[] = [];
  const viewLabelMismatches: string[] = [];
  const missingTabs: string[] = [];
  for (const v of map.views) {
    const p = viewPlaces.get(v.id);
    if (!p || p.id !== v.id) { missingViews.push(`${v.at.file}:${v.at.line}: view '${v.id}'`); continue; }
    const src = files.get(v.at.file) ?? '';
    const lineStart = src.split('\n').slice(0, v.at.line - 1).join('\n').length;
    const callIdx = src.indexOf('registerView', lineStart);
    const openIdx = callIdx >= 0 ? src.indexOf('{', callIdx) : -1;
    if (openIdx >= 0) {
      const obj = readObj(src, openIdx);
      const litLabel = litProp(obj, 'label');
      if (litLabel !== null && litLabel !== p.label) {
        viewLabelMismatches.push(`${v.at.file}:${v.at.line}: view '${v.id}' registers label '${litLabel}' but places.ts has '${p.label}'`);
      }
      if (hasProp(obj, 'tabs')) {
        const declared = tabsOfView(v.id as typeof VIEW_IDS[number]);
        if (declared.length === 0) missingTabs.push(`${v.at.file}:${v.at.line}: view '${v.id}' declares tabs but places.ts has no isTab rows`);
      }
    }
  }
  const extraViewPlaces = [...viewPlaces.keys()].filter(id => !registeredViewIds.has(id));
  expect(missingViews, 'add an isView row in src/core/places.ts for every registered view').toEqual([]);
  expect(extraViewPlaces, 'remove stale isView rows from src/core/places.ts').toEqual([]);
  expect(viewLabelMismatches, 'each view must use its one label from src/core/places.ts').toEqual([]);
  expect(missingTabs, 'every view that declares tabs must have isTab rows in src/core/places.ts').toEqual([]);

  // Workshop kind tabs must match workshop isTab rows in places.ts one-for-one (same id and label).
  const wsSrc = files.get('src/views/workshop.js') ?? '';
  const wsKinds = [...wsSrc.matchAll(/\{\s*id:\s*'([\w-]+)',\s*title:\s*'([^']+)'/g)].map(m => ({ id: m[1]!, label: m[2]! }));
  expect(wsKinds.length, 'workshop kinds are read from src/views/workshop.js').toBeGreaterThan(0);
  expect(tabsOfView('workshop')).toEqual(wsKinds);

  // 2. Every titled panel has a matching `panel` place row with matching view, tab, and literal label.
  const panelPlaces = new Map(PLACES.filter(p => p.panel).map(p => [p.panel!, p]));
  const registeredPanelIds = new Set(map.panels.map(p => p.id));
  const missingPanels: string[] = [];
  const panelMismatches: string[] = [];
  for (const pn of map.panels) {
    const src = files.get(pn.at.file) ?? '';
    const lineStart = src.split('\n').slice(0, pn.at.line - 1).join('\n').length;
    const callIdx = src.indexOf('registerPanel', lineStart);
    const openIdx = callIdx >= 0 ? src.indexOf('{', callIdx) : -1;
    if (openIdx < 0) continue;
    const obj = readObj(src, openIdx);
    if (!hasProp(obj, 'title')) continue; // untitled alert/banner panels are exempt
    const row = panelPlaces.get(pn.id);
    if (!row) { missingPanels.push(`${pn.at.file}:${pn.at.line}: titled panel '${pn.id}' on view '${pn.view}'`); continue; }
    if (row.target.view !== pn.view) panelMismatches.push(`panel '${pn.id}': view '${pn.view}' vs places.ts '${row.target.view}'`);
    const tab = litProp(obj, 'tab');
    if ((tab ?? undefined) !== row.target.tab) panelMismatches.push(`panel '${pn.id}': tab '${tab ?? ''}' vs places.ts '${row.target.tab ?? ''}'`);
    const litTitle = litProp(obj, 'title');
    if (litTitle !== null && litTitle !== row.label) panelMismatches.push(`panel '${pn.id}': title '${litTitle}' vs places.ts '${row.label}'`);
  }
  const extraPanelPlaces = [...panelPlaces.keys()].filter(id => !registeredPanelIds.has(id));
  expect(missingPanels, 'add a panel row in src/core/places.ts for every titled registerPanel').toEqual([]);
  expect(extraPanelPlaces, 'remove stale panel rows from src/core/places.ts').toEqual([]);
  expect(panelMismatches, 'every titled panel row in src/core/places.ts must match its registerPanel view, tab, and title').toEqual([]);
});

test('src/app.js holds no SHELL_LABELS and no separate list of view ids (all nav and route lists live in src/core/places.ts)', async () => {
  // Fable d6 ruling: SHELL_LABELS goes and app.js holds no other list of view ids.
  const viewIdSet = new Set<string>(VIEW_IDS);
  const bannedDecls = /\b(?:SHELL_LABELS|SHELL_ICONS|ROUTE_ALIASES|BOTTOM_PLAYER|BOTTOM_GM)\b/;

  const findViewLists = (src: string): string[] => {
    const { code, skel } = lex(src);
    const hits: string[] = [];
    const lines = src.split('\n');
    const lineOf = (idx: number) => src.slice(0, idx).split('\n').length;
    for (let i = 0; i < skel.length; i++) {
      if (skel[i] !== '[' && skel[i] !== '{') continue;
      const open = skel[i], close = open === '[' ? ']' : '}';
      let depth = 0, end = -1;
      for (let j = i; j < skel.length; j++) {
        if (skel[j] === open) depth++;
        else if (skel[j] === close) { depth--; if (depth === 0) { end = j; break; } }
      }
      if (end < 0) continue;
      const body = code.slice(i + 1, end);
      if (open === '[') {
        const lits = [...body.matchAll(/(['"])([\w-]+)\1/g)].map(m => m[2]!).filter(s => viewIdSet.has(s));
        const unique = [...new Set(lits)];
        if (unique.length >= 2) {
          const ln = lineOf(i);
          hits.push(`line ${ln}: array lists view ids [${unique.join(', ')}] (${lines[ln - 1]?.trim().slice(0, 80)})`);
        }
      } else {
        // Object literal whose property keys include 2+ view ids (e.g. SHELL_LABELS = { combat: ..., gm: ... } or DRAWER_FULL = { journal: ..., dice: ..., rules: ... }).
        const keys = [...body.matchAll(/(?:^|[,{\s])(['"]?)([\w-]+)\1\s*:/g)].map(m => m[2]!).filter(k => viewIdSet.has(k));
        const unique = [...new Set(keys)];
        if (unique.length >= 2) {
          const ln = lineOf(i);
          hits.push(`line ${ln}: object keys list view ids {${unique.join(', ')}} (${lines[ln - 1]?.trim().slice(0, 80)})`);
        }
      }
    }
    return hits;
  };

  // Self-tests: catches the old SHELL_LABELS, BOTTOM_PLAYER, desktopWorkspaces, and DRAWER_FULL lists.
  expect(findViewLists("const BOTTOM_PLAYER = ['status', 'combat', 'quests', 'dice'];").length).toBe(1);
  expect(findViewLists("const SHELL_LABELS = { combat: 'Fight', gm: 'Table' };").length).toBe(1);
  expect(findViewLists("const x = { covers: ['workshop', 'house-rules', 'bestiary'] };").length).toBe(1);
  expect(findViewLists("const DRAWER_FULL = { journal: { route: 'journal' }, dice: { route: 'dice' } };").length).toBe(1);
  expect(findViewLists("const MODULES = { combat, gm, status };").length).toBe(0);

  const appSrc = await Bun.file(`${ROOT}/src/app.js`).text();
  expect(bannedDecls.test(appSrc), 'SHELL_LABELS, SHELL_ICONS, ROUTE_ALIASES, BOTTOM_PLAYER, and BOTTOM_GM must stay deleted from src/app.js').toBe(false);
  expect(findViewLists(appSrc), 'src/app.js must draw every view list from src/core/places.ts, not declare another list of view ids').toEqual([]);
});

// Fable d3/d7 ruling: list filters in src/views use `tokens` and `matches` from src/core/find.ts rather than hand-rolled
// `.toLowerCase().includes(...)` or `.toLowerCase().split(/\s+/)` matchers. Every view's count is 0.
const HAND_ROLLED_FILTERS: Readonly<Record<string, number>> = {};
test('views use tokens and matches from src/core/find.ts instead of hand-rolled text filters', async () => {
  const handRolled = /\.toLowerCase\(\)\s*\.\s*(?:includes\s*\(|split\s*\(\s*\/\\s\+\/\s*\))|\bmatchesTokens\b/;
  expect(handRolled.test('wordsOf(m).some(t => t.toLowerCase().includes(q))'), 'catches bestiary-style filter').toBe(true);
  expect(handRolled.test('`${l.title} ${l.text}`.toLowerCase().includes(q)'), 'catches gm log-style filter').toBe(true);
  expect(handRolled.test('r.label.toLowerCase().includes(q)'), 'catches house-rules-style filter').toBe(true);
  expect(handRolled.test('r.textContent.toLowerCase().includes(q)'), 'catches rulesref-style filter').toBe(true);
  expect(handRolled.test('qRaw.toLowerCase().split(/\\s+/).filter(Boolean)'), 'catches workshop-style token split').toBe(true);
  expect(handRolled.test('matches(ts, [l.title, l.text])'), 'allows shared find.ts matcher').toBe(false);
  const counts: Record<string, number> = {};
  for (const line of await sourceLines('src/views')) {
    if (isComment(line.text)) continue;
    const n = (line.text.match(new RegExp(handRolled.source, 'g')) ?? []).length;
    if (n) counts[line.file] = (counts[line.file] ?? 0) + n;
  }
  const over = Object.entries(counts)
    .filter(([file, n]) => n > (HAND_ROLLED_FILTERS[file] ?? 0))
    .map(([file, n]) => `${file}: ${n} hand-rolled filter match(es), ${HAND_ROLLED_FILTERS[file] ?? 0} listed. Use tokens and matches from src/core/find.ts.`);
  expect(over).toEqual([]);
});

// Audit AW-views-6 / Fable d3-review ruling: pick.js enhances selects explicitly without a permanent document.body
// MutationObserver and detaches/re-attaches option nodes instead of toggling option.hidden (ignored on iOS/Android).
test('pick.js uses no MutationObserver and does not hide options with option.hidden', async () => {
  const src = await Bun.file(`${ROOT}/src/views/pick.js`).text();
  const code = src.split('\n').filter(l => !isComment(l)).join('\n');
  expect(/\bMutationObserver\b/.test(code), 'pick.js must not observe document.body with a MutationObserver').toBe(false);
  expect(/\.\s*hidden\s*=/.test(code.replace(/\b(?:st\.empty|empty|clear|b)\.hidden\s*=/g, '')), 'pick.js must detach/re-attach option and optgroup nodes instead of setting .hidden on them').toBe(false);
});

// Fable d17 ruling: House rules (`src/views/house-rules.js`) is the one writer (`ruleSet`) and one control drawer
// (`houseRules.switchControl(path)`) for table switches. Only `trade.js` mounts an in-context `switchControl`
// (`trade.on`); every other screen shows a read-only chip linking to House rules (`paintSwitchChip`).
const TABLE_SWITCH_CONTROLS: Readonly<Record<string, number>> = {
  'src/views/trade.js': 1,
};
const RULE_SET_VIEW_WRITERS: Readonly<Record<string, number>> = {
  'src/views/house-rules.js': 7,
};
test('House rules owns every table switch writer (ruleSet) and in-context switchControl (count lint)', async () => {
  const controlPat = /\bswitchControl\s*\(|data-(?:kstoggle|gmprimer|primertoggle|tutorialtoggle|tr-on|mythsw-btn|solohours)\b|data-act=["']solo-(?:on|off)["']/g;
  const writerPat = /\b(?:ruleSet|keystoneSwitched|featsRuleSet|tradeRuleSet|primerRuleSet|tutorialRuleSet|mythicSwitched|soloRuleSet|ruleSwitchSaid)\s*\(/g;

  const oldControls = [
    "  if (swHost) swHost.replaceChildren(A().houseRules.switchControl('trade.on'));",
    '  <button type="button" data-kstoggle>Keystones</button>',
    '  <button type="button" data-gmprimer>Show primer</button>',
    '  <button type="button" data-primertoggle>Show primer</button>',
    '  <button type="button" data-tutorialtoggle>Turn off</button>',
    '  <button type="button" data-tr-on="off">Off</button>',
    '  <button type="button" data-mythsw-btn>On</button>',
    '  <button type="button" data-act="solo-on">On</button>',
    '  <select name="solohours" data-solohours></select>',
  ];
  expect(oldControls.every(s => new RegExp(controlPat.source).test(s)), 'catches switchControl and all retired duplicate switch controls').toBe(true);
  expect(new RegExp(controlPat.source).test("  A().houseRules.paintSwitchChip(sw, 'fight.mythic.scripts');"), 'allows read-only paintSwitchChip').toBe(false);

  const oldWriters = [
    "  store.apply('gm-rules', s => ruleSet(s, 'primer.on', true));",
    "  store.apply('gm-rules', s => primerRuleSet(s, on));",
    "  store.apply('gm-rules', s => tutorialRuleSet(s, on));",
    "  store.apply('gm-rules', s => tradeRuleSet(s, on));",
    "  store.apply('gm-rules', s => keystoneSwitched(s, on));",
    "  store.apply('gm-rules', s => mythicSwitched(s, on));",
    "  store.apply('gm-rules', s => soloRuleSet(s, { personal: on }));",
    "  ruleSwitchSaid('trade.on', on);",
  ];
  expect(oldWriters.every(s => new RegExp(writerPat.source).test(s)), 'catches ruleSet and every switch writer step').toBe(true);

  const controlCounts: Record<string, number> = {};
  const writerCounts: Record<string, number> = {};
  for (const line of await sourceLines('src/views')) {
    if (isComment(line.text)) continue;
    const code = line.text.replace(/\/\/.*$/, '');
    if (line.file !== 'src/views/house-rules.js') {
      const nc = (code.match(controlPat) ?? []).length;
      if (nc) controlCounts[line.file] = (controlCounts[line.file] ?? 0) + nc;
    }
    const nw = (code.match(writerPat) ?? []).length;
    if (nw) writerCounts[line.file] = (writerCounts[line.file] ?? 0) + nw;
  }

  const overControls = Object.entries(controlCounts)
    .filter(([file, n]) => n > (TABLE_SWITCH_CONTROLS[file] ?? 0))
    .map(([file, n]) => `${file}: ${n} table switch control(s), ${TABLE_SWITCH_CONTROLS[file] ?? 0} allowed. Use houseRules.paintSwitchChip(box, path) to link to House rules instead of adding another control.`);
  const overWriters = Object.entries(writerCounts)
    .filter(([file, n]) => n > (RULE_SET_VIEW_WRITERS[file] ?? 0))
    .map(([file, n]) => `${file}: ${n} ruleSet/switch-writer call(s), ${RULE_SET_VIEW_WRITERS[file] ?? 0} allowed. Only src/views/house-rules.js may write table switches through ruleSet.`);

  expect(overControls).toEqual([]);
  expect(overWriters).toEqual([]);
});
