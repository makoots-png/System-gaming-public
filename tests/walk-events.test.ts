// A golden machine's chart walk (scripts/statecharts.ts) feeds every event its reducer exports in a `*_EVENTS` list.
// The alphabet pins (tests/statecharts.test.ts) hash the events the walk feeds, not the reducer's event union, so an event
// added to the union and its list but left out of the walk's events (tests/models/*-events.ts) would pass the pin unseen.
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MACHINES, whereCoreFiles } from '../scripts/statecharts.ts';
import { goldenMachineNames } from '../scripts/golden-paths.ts';
import { TUTORIAL_EVENTS } from '../src/core/tutorial-gate.ts';
import { GESTURE_EVENTS } from '../src/core/combat/gesture.ts';
import { MAP_MOUNT_EVENTS } from '../src/core/combat/map-mount.ts';
import { ODDS_EVENTS } from '../src/core/combat/odds.ts';
import { ONBOARD_EVENTS } from '../src/core/onboarding.ts';
import { ENTRY_EVENTS } from '../src/core/sync/outbox.ts';
import { DB_EVENTS } from '../src/core/room-server.ts';
import { CHOICE_EVENTS } from '../src/core/combat/map-view.ts';
import { PUBLISH_EVENTS } from '../src/core/sync/publish.ts';
import { COIN_PROMPT_EVENTS } from '../src/core/coin.ts';
import { RUN_PHASE_EVENTS } from '../src/core/gates/solo-run.ts';
import { ASKED_EVENTS } from '../src/core/sync/asked.ts';
import { GIVER_EVENTS, RECORD_EVENTS, TAKER_EVENTS, WATCH_EVENTS } from '../src/core/trade/offer.ts';
import { WEAR_EVENTS } from '../src/core/hunter/inventory.ts';
import { QUEST_EVENTS } from '../src/core/hunter/quests.ts';
import { ATTEMPT_EVENTS } from '../src/core/sync/attempt.ts';
import { WALK_EVENTS as TUTORIAL_WALK } from './models/tutorial-events.ts';
import { WALK_EVENTS as GESTURE_WALK } from './models/gesture-events.ts';
import { MOUNT_WALK } from './models/map-mount-events.ts';
import { WALK_EVENTS as ODDS_WALK } from './models/odds-events.ts';
import { WALK_EVENTS as ONBOARD_WALK } from './models/onboarding-events.ts';
import { WALK_EVENTS as ENTRY_WALK } from './models/outbox-events.ts';
import { WALK_EVENTS as DB_WALK } from './models/db-events.ts';
import { START as CHOICE_START, WALK_EVENTS as CHOICE_WALK } from './models/choice-events.ts';
import { WALK_EVENTS as PUBLISH_WALK } from './models/publish-events.ts';
import { PROMPT_WALK } from './models/coin-events.ts';
import { RUN_PHASE_WALK } from './models/solo-run-events.ts';
import { WAIT_EVENTS } from './models/solo-events.ts';
import { RECORD_EVENTS as RECORD_WALK } from './models/trade-events.ts';
import { WALK_EVENTS as WEAR_WALK } from './models/gear-events.ts';
import { WALK_EVENTS as QUEST_WALK } from './models/quest-events.ts';
import { WALK_EVENTS as ATTEMPT_WALK } from './models/attempt-events.ts';

const ROOT = join(import.meta.dir, '..');

/** The event name a walk's event carries: a bare name, or its `type` or `kind`. */
const nameOf = (e: unknown): string => (typeof e === 'string' ? e : (e as { type?: string; kind?: string }).type ?? (e as { kind?: string }).kind ?? '');

/**
 * Each reducer's exported event list and the events its chart walks. `as`: a list's event the walk feeds under the name
 * of what causes it (the solo-wait model hears the outbox's `sent` as the ask `taken`, tests/models/solo-events.ts).
 */
const ROWS: readonly { readonly list: string; readonly events: readonly string[]; readonly walk: readonly string[]; readonly as?: Readonly<Record<string, string>> }[] = [
  { list: 'TUTORIAL_EVENTS', events: TUTORIAL_EVENTS, walk: TUTORIAL_WALK.map(nameOf) },
  { list: 'GESTURE_EVENTS', events: GESTURE_EVENTS, walk: GESTURE_WALK.map(nameOf) },
  { list: 'MAP_MOUNT_EVENTS', events: MAP_MOUNT_EVENTS, walk: MOUNT_WALK.map(nameOf) },
  { list: 'ODDS_EVENTS', events: ODDS_EVENTS, walk: ODDS_WALK.map(nameOf) },
  { list: 'ONBOARD_EVENTS', events: ONBOARD_EVENTS, walk: ONBOARD_WALK.map(nameOf) },
  { list: 'ENTRY_EVENTS', events: ENTRY_EVENTS, walk: ENTRY_WALK.map(nameOf) },
  { list: 'DB_EVENTS', events: DB_EVENTS, walk: DB_WALK.map(nameOf) },
  { list: 'CHOICE_EVENTS', events: CHOICE_EVENTS, walk: CHOICE_WALK.map(e => nameOf(e.of(CHOICE_START))) },
  { list: 'PUBLISH_EVENTS', events: PUBLISH_EVENTS, walk: PUBLISH_WALK.map(nameOf) },
  { list: 'COIN_PROMPT_EVENTS', events: COIN_PROMPT_EVENTS, walk: PROMPT_WALK.map(nameOf) },
  { list: 'RUN_PHASE_EVENTS', events: RUN_PHASE_EVENTS, walk: RUN_PHASE_WALK.map(nameOf) },
  { list: 'ASKED_EVENTS', events: ASKED_EVENTS, walk: WAIT_EVENTS.map(nameOf), as: { taken: 'sent' } },
  { list: 'RECORD_EVENTS', events: RECORD_EVENTS, walk: RECORD_WALK.map(nameOf) },
  { list: 'GIVER_EVENTS', events: GIVER_EVENTS, walk: RECORD_WALK.map(nameOf) },
  { list: 'TAKER_EVENTS', events: TAKER_EVENTS, walk: RECORD_WALK.map(nameOf) },
  { list: 'WATCH_EVENTS', events: WATCH_EVENTS, walk: RECORD_WALK.map(nameOf) },
  { list: 'WEAR_EVENTS', events: WEAR_EVENTS, walk: WEAR_WALK.map(nameOf) },
  { list: 'QUEST_EVENTS', events: QUEST_EVENTS, walk: QUEST_WALK.map(nameOf) },
  { list: 'ATTEMPT_EVENTS', events: ATTEMPT_EVENTS, walk: ATTEMPT_WALK.map(nameOf) },
];

/**
 * The `*_EVENTS` lists in a golden machine's files that are no machine's events: a trigger's `on` kinds
 * (src/core/combat/triggers.ts), which the trigger limit machine walks as trips (tests/models/trip-events.ts).
 */
const NOT_A_WALK: ReadonlySet<string> = new Set(['BEARER_EVENTS', 'PARTY_EVENTS', 'ALONE_EVENTS']);

/**
 * The lists whose chart walks events of its own, where a unit test plays every event of the list from every state (or
 * checks its events equal the list): the test file that does it, which must name the list.
 */
const TABLE_TESTED: Readonly<Record<string, string>> = {
  CHANNEL_EVENTS: 'tests/fight.test.ts', DIFFICULTY_EVENTS: 'tests/difficulty.test.ts', LOBBY_CHECK_EVENTS: 'tests/lobby.test.ts',
  LOBBY_SEAT_EVENTS: 'tests/lobby.test.ts', MYTHIC_EVENTS: 'tests/mythic.test.ts', PENDING_EVENTS: 'tests/pending.test.ts',
  PRESET_EVENTS: 'tests/preset.test.ts', REMOVED_EVENTS: 'tests/bind.test.ts', TURN_HOLD_EVENTS: 'tests/hold.test.ts',
};

describe('each golden machine walk covers its reducer\'s exported event list', () => {
  for (const row of ROWS) test(`the walk feeds every event of ${row.list}`, () => {
    const walked = new Set(row.walk);
    expect(row.events.filter(e => !walked.has(row.as?.[e] ?? e))).toEqual([]);
  });

  for (const [list, file] of Object.entries(TABLE_TESTED)) test(`${file} names ${list} (pointer to its table test)`, () => {
    expect(readFileSync(join(ROOT, file), 'utf8')).toMatch(new RegExp(`\\b${list}\\b`));
  });

  test('every *_EVENTS list in a golden machine\'s where-rows has a row here, a table test, or is walked by its chart directly', async () => {
    const byName = new Map(MACHINES.map(m => [m.name, m]));
    const chartDir = join(ROOT, 'scripts/charts');
    const chartText = readdirSync(chartDir).filter(f => f.endsWith('.ts')).map(f => readFileSync(join(chartDir, f), 'utf8')).join('\n');
    const files = [...new Set(goldenMachineNames().flatMap(name => {
      const m = byName.get(name);
      if (!m) throw new Error(`${name} is not a registered machine`);
      return whereCoreFiles(m);
    }))].sort();
    const lists: string[] = [];
    for (const file of files) {
      const mod = await import(`../${file}`) as Record<string, unknown>;
      for (const [name, v] of Object.entries(mod)) if (name.endsWith('_EVENTS') && Array.isArray(v)) lists.push(name);
    }
    expect(lists).toContain('TUTORIAL_EVENTS');
    const chartWalks = (name: string): boolean => new RegExp(`\\b${name}\\.(map|flatMap)\\(`).test(chartText);
    expect(lists.filter(name => !ROWS.some(r => r.list === name) && !NOT_A_WALK.has(name) && !(name in TABLE_TESTED) && !chartWalks(name)).sort()).toEqual([]);
  });
});
