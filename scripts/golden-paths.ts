// golden-paths.ts: typed registry of the 13 golden paths and open known bugs.
// Read by tests/guards.test.ts, scripts/golden.ts, scripts/ci-plan.ts, and scripts/ci-run.ts.
// Lives outside src/ so it never ships in dist/, and stays unit-only in scripts/ci-plan.ts.

export const GOLDEN_PATH_IDS = [
  'GP-01',
  'GP-02',
  'GP-03',
  'GP-04',
  'GP-05',
  'GP-06',
  'GP-07',
  'GP-08',
  'GP-09',
  'GP-10',
  'GP-11',
  'GP-12',
  'GP-13',
] as const;

export type GoldenPathId = (typeof GOLDEN_PATH_IDS)[number];

/** One designated browser test identified by file and verbatim title (or static title prefix for parameterized tests). */
export type DesignatedTest = {
  readonly file: string;
  readonly title: string;
};

/** One copied-edge symbol in a source file modelled by tests/models/ (used by symbol-scoped drift checks). */
export type ModelledSymbol = {
  readonly file: string;
  readonly symbol: string;
};

/** Primary persistence store a golden path writes to. */
export type WriteStore = 'room-store' | 'localStorage' | 'none';

export type GoldenPath = {
  readonly id: GoldenPathId;
  readonly title: string;
  readonly entry: string;
  /** Repo-relative owner files (or directory prefixes ending with `/`). */
  readonly owners: readonly string[];
  /** Exact `Machine.name` entries in scripts/statecharts.ts `MACHINES`. */
  readonly machines: readonly string[];
  /** Copied-edge symbols modelled in tests/models/. */
  readonly modelled: readonly ModelledSymbol[];
  /** Key unit and model test files covering this path. */
  readonly unitTests: readonly string[];
  /** Designated browser tests for this path (at least one, verbatim in file, never skipped). */
  readonly e2e: readonly DesignatedTest[];
  readonly writes: WriteStore;
};

export type KnownGoldenBug = {
  readonly id: string;
  readonly path: GoldenPathId;
  readonly summary: string;
  readonly test: DesignatedTest;
  readonly notes: string;
};

const SYNC_MODELLED: readonly ModelledSymbol[] = [
  { file: 'src/edge/sync.ts', symbol: 'fetchApi' },
  { file: 'src/edge/sync.ts', symbol: 'storedRoom' },
  { file: 'src/edge/sync.ts', symbol: 'runLink' },
  { file: 'src/edge/sync.ts', symbol: 'notice' },
  { file: 'src/edge/sync.ts', symbol: 'landPage' },
  { file: 'src/edge/sync.ts', symbol: 'once' },
  { file: 'src/edge/sync.ts', symbol: 'srvNow' },
  { file: 'src/edge/sync.ts', symbol: 'joining' },
  { file: 'src/edge/sync.ts', symbol: 'postLetter' },
  { file: 'src/edge/sync.ts', symbol: 'flush' },
  { file: 'src/edge/sync.ts', symbol: 'answered' },
  { file: 'src/edge/sync.ts', symbol: 'deliver' },
  { file: 'src/edge/sync.ts', symbol: 'roomOf' },
  { file: 'src/edge/sync.ts', symbol: 'putDoc' },
  { file: 'src/edge/sync.ts', symbol: 'kickSheet' },
  { file: 'src/edge/sync.ts', symbol: 'allowBack' },
];

export const GOLDEN_PATHS: readonly GoldenPath[] = [
  {
    id: 'GP-01',
    title: 'Room creation and join',
    entry: 'onboard.js Create room / invite link, room.js Create / Join / Rejoin, server.ts /api/rooms',
    owners: [
      'server.ts',
      'src/core/room-server.ts',
      'src/core/protocol.ts',
      'src/core/sync/link.ts',
      'src/core/sync/attempt.ts',
      'src/core/sync/bind.ts',
      'src/core/sync/lobby.ts',
      'src/core/sync/owner.ts',
      'src/core/sync/push.ts',
      'src/core/sync/outbox.ts',
      'src/core/sync/seen.ts',
      'src/core/sync/invite.ts',
      'src/core/sync/taps.ts',
      'src/core/sync/connection.ts',
      'src/edge/sync.ts',
      'src/views/room.js',
      'src/views/room-pill.ts',
    ],
    machines: [
      'The room link and the sheet push',
      'A player\'s bind',
      'The REMOVED FROM ROOM notice',
      'A code check in the Room view',
      'A GM\'s seat action',
      'The room server\'s database',
      'A message to the room',
      'A room doc the GM publishes',
      'A Create or Join tap',
    ],
    modelled: SYNC_MODELLED,
    unitTests: [
      'tests/sync-model.test.ts',
      'tests/room-system-model.test.ts',
      'tests/server-rooms.test.ts',
      'tests/server-handshake.test.ts',
      'tests/protocol.test.ts',
      'tests/bind.test.ts',
      'tests/attempt.test.ts',
      'tests/outbox.test.ts',
      'tests/push.test.ts',
      'tests/invite.test.ts',
      'tests/room-server.test.ts',
    ],
    e2e: [
      {
        file: 'tests/e2e/room-onboarding.e2e.ts',
        title: 'a new GM taps Run a Game, creates a room in one modal, lands on Room with code, QR, link, and Open GM Table',
      },
      {
        file: 'tests/e2e/room-onboarding.e2e.ts',
        title: 'opening an invite link shows a one-field join window and joins the room with the typed name',
      },
    ],
    writes: 'room-store',
  },
  {
    id: 'GP-02',
    title: 'Character creation, template and scratch',
    entry: 'onboard.js Awaken (template or scratch), templates.ts applyStarterTemplate / applyScratchHunter, save.ts createHunter',
    owners: [
      'src/core/onboarding.ts',
      'src/core/hunter/templates.ts',
      'src/core/starter.ts',
      'src/core/first-run.ts',
      'src/core/hunter/hunter.ts',
      'src/core/hunter/identity.ts',
      'src/core/hunter/progress.ts',
      'src/core/save.ts',
      'src/views/onboard.js',
    ],
    machines: [
      'First-run setup',
      'A hunter\'s points and their allocation',
      'A hunter\'s rank',
      'Gear',
    ],
    modelled: [],
    unitTests: [
      'tests/onboarding.test.ts',
      'tests/templates.test.ts',
      'tests/starter.test.ts',
      'tests/first-run.test.ts',
      'tests/setup-pointer.test.ts',
      'tests/progress.test.ts',
      'tests/identity.test.ts',
      'tests/party.test.ts',
    ],
    e2e: [
      {
        file: 'tests/e2e/onboarding-templates.e2e.ts',
        title: 'invite Template build + direct Scratch build with live preview and Appearance',
      },
    ],
    writes: 'localStorage',
  },
  {
    id: 'GP-03',
    title: 'Practice Gate',
    entry: 'tutorial-gate.ts startPracticeGate / stepPracticeGate / completeTutorialGate, driven by tutorial-gate.js',
    owners: [
      'src/core/tutorial-gate.ts',
      'src/views/tutorial-gate.js',
    ],
    machines: [],
    modelled: [],
    unitTests: [
      'tests/tutorial-gate.test.ts',
    ],
    e2e: [
      {
        file: 'tests/e2e/tutorial-gate.e2e.ts',
        title: 'Awakening -> 3-beat Practice Gate -> exact one-time reward + GM arrival chip',
      },
    ],
    writes: 'localStorage',
  },
  {
    id: 'GP-04',
    title: 'Solo gate runs',
    entry: 'gates.js enterAlone, gates/solo.ts soloRan, gates/solo-run.ts runPhaseStep, combat/play.ts playStep',
    owners: [
      'src/core/gates/solo.ts',
      'src/core/gates/solo-run.ts',
      'src/core/gates/personal.ts',
      'src/core/gates/pay.ts',
      'src/core/gates/gate.ts',
      'src/core/gates/spawn.ts',
      'src/core/combat/play.ts',
      'src/core/combat/odds.ts',
      'src/core/combat/policy.ts',
      'src/core/sync/asked.ts',
      'src/edge/odds-run.ts',
      'src/views/gates.js',
      'src/views/odds-box.js',
    ],
    machines: [
      'A hunter\'s personal gates',
      'An ask waiting for the GM\'s phone',
      'A solo run on this phone',
      'A player\'s solo run on the GM\'s phone',
      'The odds of a fight',
      'A gate',
      'A gate\'s clear preset',
      'A gate\'s difficulty',
    ],
    modelled: [],
    unitTests: [
      'tests/solo.test.ts',
      'tests/solo-run.test.ts',
      'tests/odds.test.ts',
      'tests/asked.test.ts',
      'tests/gate.test.ts',
      'tests/preset.test.ts',
      'tests/difficulty.test.ts',
      'tests/party-scale.test.ts',
    ],
    e2e: [
      {
        file: 'tests/e2e/solo.e2e.ts',
        title: 'alone, the System opens a personal gate when enabled; the hunter reads its odds, enters alone, and its cost and reward (a share of a world gate\'s gold) are written once',
      },
      {
        file: 'tests/e2e/solo.e2e.ts',
        title: 'in a room, the GM opens a gate to solo runs; a player clears it alone, its reward waits for the GM, and the GM\'s approval pays it once',
      },
    ],
    writes: 'room-store',
  },
  {
    id: 'GP-05',
    title: 'GM table fights and sync',
    entry: 'combat.js command, combat/fight.ts reduce, combat/fight-save.ts fought, edge/room-events.ts applyRoomEvent',
    owners: [
      'src/core/combat/',
      'src/core/registry/abilities.ts',
      'src/core/sync/fight-heard.ts',
      'src/core/gates/pay.ts',
      'src/core/hunter/vitals.ts',
      'src/core/hunter/revive-standing.ts',
      'src/core/hunter/grant.ts',
      'src/edge/room-events.ts',
      'src/views/combat.js',
      'src/views/table.js',
      'src/views/uses.js',
    ],
    machines: [
      'A fight',
      'A channel',
      'A mythic\'s standing in its script',
      'A stacking status',
      'A status\'s life',
      'A trigger\'s limit',
      'A delayed effect',
      'A zone with an upkeep and an end',
      'A timed summon',
      'A limited use',
      'A reaction',
      'An edge or a held die',
      'A push or a pull',
      'Stealth',
      'A ward',
      'A body\'s turn extras',
      'A player\'s held turn',
      'A foe\'s life in a fight',
      'A fallen monster\'s extraction',
      'A hunter\'s life',
      'A hunter\'s fatigue and collapse',
      'A hunter\'s rests',
      'A hunter\'s revive ladder',
      'A hunter\'s revive debt',
    ],
    modelled: [],
    unitTests: [
      'tests/fight.test.ts',
      'tests/fight-save.test.ts',
      'tests/fight-doc.test.ts',
      'tests/fight-heard.test.ts',
      'tests/resolve.test.ts',
      'tests/triggers.test.ts',
      'tests/effect-ops.test.ts',
      'tests/pay.test.ts',
      'tests/hold.test.ts',
      'tests/vitals.test.ts',
      'tests/revive-standing.test.ts',
      'tests/fight-model.test.ts',
    ],
    e2e: [
      {
        file: 'tests/e2e/session-whole.e2e.ts',
        title: 'a whole session: a death and a raising in a fight, a rest, a fudged roll, a trade, the stash, and the fight\'s end pays',
      },
    ],
    writes: 'room-store',
  },
  {
    id: 'GP-06',
    title: 'Map combat',
    entry: 'views/map.js over combat/{map-view,map-mount,gesture,space,sight}.ts',
    owners: [
      'src/core/combat/map-view.ts',
      'src/core/combat/map-mount.ts',
      'src/core/combat/gesture.ts',
      'src/core/combat/space.ts',
      'src/core/combat/sight.ts',
      'src/core/combat/hold.ts',
      'src/views/map.js',
      'src/views/figure.ts',
    ],
    machines: [
      'The battle map on the page',
      'The fight screen\'s map box',
      'Who holds the Build drawer',
      'A gesture on the map',
      'What the map has chosen',
      'A player\'s held turn',
    ],
    modelled: [],
    unitTests: [
      'tests/gesture.test.ts',
      'tests/space.test.ts',
      'tests/sight.test.ts',
      'tests/hold.test.ts',
      'tests/sprites-wiring.test.ts',
    ],
    e2e: [
      {
        file: 'tests/e2e/battle-map.e2e.ts',
        title: 'a player taps a tile inside their movement area and confirms, and their token is on that tile on both phones',
      },
    ],
    writes: 'none',
  },
  {
    id: 'GP-07',
    title: 'Loot, inventory, stash and coins',
    entry: 'gates/pay.ts settleEncounter / settleClear, hunter/grant.ts grant, trade/stash.ts, coin.ts stepCoin',
    owners: [
      'src/core/hunter/inventory.ts',
      'src/core/hunter/use.ts',
      'src/core/hunter/crystal.ts',
      'src/core/hunter/loadouts.ts',
      'src/core/registry/items.ts',
      'src/core/registry/item-book.ts',
      'src/core/item-refs.ts',
      'src/core/gates/spawn.ts',
      'src/core/gates/pay.ts',
      'src/core/trade/stash.ts',
      'src/core/trade/goods.ts',
      'src/core/coin.ts',
      'src/views/inventory.js',
      'src/views/trade.js',
      'src/views/coin.js',
    ],
    machines: [
      'Gear',
      'A coin call',
      'The GM\'s window for the coin calls',
      'An ask waiting for the GM\'s phone',
    ],
    modelled: [],
    unitTests: [
      'tests/inventory.test.ts',
      'tests/use.test.ts',
      'tests/items.test.ts',
      'tests/item-book.test.ts',
      'tests/item-refs.test.ts',
      'tests/crystal.test.ts',
      'tests/stash.test.ts',
      'tests/goods.test.ts',
      'tests/spawn.test.ts',
      'tests/pay.test.ts',
      'tests/coin.test.ts',
    ],
    e2e: [
      {
        file: 'tests/e2e/session-whole.e2e.ts',
        title: 'a whole session: a death and a raising in a fight, a rest, a fudged roll, a trade, the stash, and the fight\'s end pays',
      },
      {
        file: 'tests/e2e/stash.e2e.ts',
        title: 'Mira puts two potions in the stash and Eldrin takes one',
      },
    ],
    writes: 'room-store',
  },
  {
    id: 'GP-08',
    title: 'Save, load and app update',
    entry: 'edge/store.ts apply / boot, core/save.ts loadSave / parseSave / exportedSave, edge/upgrade.ts, sw.js',
    owners: [
      'src/core/save.ts',
      'src/core/store-life.ts',
      'src/core/repair.ts',
      'src/core/save-step.ts',
      'src/core/told.ts',
      'src/core/upgrade.ts',
      'src/core/hunter/imported.ts',
      'src/edge/store.ts',
      'src/edge/upgrade.ts',
      'src/sw.js',
      'src/views/io.js',
      'src/views/takeover.js',
    ],
    machines: [
      'The store',
      'The app update',
      'The campaign\'s told memory',
    ],
    modelled: [],
    unitTests: [
      'tests/save.test.ts',
      'tests/save-step.test.ts',
      'tests/store-life.test.ts',
      'tests/upgrade.test.ts',
      'tests/sw.test.ts',
      'tests/told.test.ts',
      'tests/server-handshake.test.ts',
    ],
    e2e: [
      {
        file: 'tests/e2e/save.e2e.ts',
        title: 'a renamed hunter and a newly stored item are still there after reloading the page',
      },
      {
        file: 'tests/e2e/save.e2e.ts',
        title: 'a campaign exported from the Data panel and imported on another phone brings the same hunters back',
      },
      {
        file: 'tests/e2e/save.e2e.ts',
        title: 'a save from a newer app opens read-only: the blocking takeover screen stops edits without Take over here, and nothing is overwritten',
      },
      {
        file: 'tests/e2e/upgrade.e2e.ts',
        title: 'a phone with an old app updates itself and is back in the room',
      },
    ],
    writes: 'localStorage',
  },
  {
    id: 'GP-09',
    title: 'GM reward approval and awards',
    entry: 'views/gm.js Pending rewards Approve / Approve all / Edit / Refuse, views/give-shelf.js, hunter/pending.ts',
    owners: [
      'src/core/hunter/pending.ts',
      'src/core/award.ts',
      'src/core/rewards.ts',
      'src/core/hunter/grant.ts',
      'src/core/applied.ts',
      'src/edge/room-events.ts',
      'src/views/gm.js',
      'src/views/give-shelf.js',
      'src/views/reward-editor.js',
    ],
    machines: [
      'A reward waiting for the GM',
    ],
    modelled: [],
    unitTests: [
      'tests/pending.test.ts',
      'tests/award.test.ts',
      'tests/rewards.test.ts',
      'tests/applied.test.ts',
      'tests/bundles.test.ts',
    ],
    e2e: [
      {
        file: 'tests/e2e/rewards-wait.e2e.ts',
        title: 'a player\'s counted quest completes; its reward waits for the GM, who edits the gold and approves it; the player gets the edited gold once',
      },
    ],
    writes: 'room-store',
  },
  {
    id: 'GP-10',
    title: 'Player-to-player trades',
    entry: 'views/trade.js give / accept / refuse / take back / GM Stop, core/trade/offer.ts',
    owners: [
      'src/core/trade/offer.ts',
      'src/core/trade/goods.ts',
      'src/core/trade/words.ts',
      'src/core/protocol.ts',
      'src/views/trade.js',
      'src/edge/sync.ts',
    ],
    machines: [
      'An offer in the room',
      'The giver\'s side of an offer',
      'The taker\'s side of an offer',
      'The GM\'s record of an offer',
    ],
    modelled: [],
    unitTests: [
      'tests/offer.test.ts',
      'tests/goods.test.ts',
      'tests/room-system-model.test.ts',
      'tests/server-rooms.test.ts',
    ],
    e2e: [
      {
        file: 'tests/e2e/trade.e2e.ts',
        title: 'Brakk offers Mira a Healing Potion and Mira accepts: it leaves his bag and lands in hers',
      },
    ],
    writes: 'room-store',
  },
  {
    id: 'GP-11',
    title: 'The Ledger (Session 1 mission)',
    entry: 'views/ledger.js Start The Ledger, core/ledger.ts, core/hold.ts',
    owners: [
      'src/core/ledger.ts',
      'src/core/ledger-types.ts',
      'src/core/ledger-load.ts',
      'src/core/ledger-copy.ts',
      'src/core/ledger-strip.ts',
      'src/core/ledger-hooks.ts',
      'src/core/hold.ts',
      'src/core/starter.ts',
      'src/views/ledger.js',
    ],
    machines: [
      'The Ledger mission phase',
      'A Ledger veteran page',
    ],
    modelled: [],
    unitTests: [
      'tests/ledger.test.ts',
      'tests/ledger-fights.test.ts',
      'tests/hold.test.ts',
      'tests/vis-leak.test.ts',
    ],
    e2e: [
      {
        file: 'tests/e2e/ledger.e2e.ts',
        title: '2-player Ledger mission runs Cannery, Hall, Isolation, Double-Sign, Dark Room verdicts, and Pier one-at-a-time offers with beat screenshots',
      },
    ],
    writes: 'room-store',
  },
  {
    id: 'GP-12',
    title: 'Class offers and unique-class registry',
    entry: 'views/classes.js openClassOffer / pick / claimUniqueClass / swapClass, hunter/class-offer.ts / class-holders.ts',
    owners: [
      'src/core/hunter/classes.ts',
      'src/core/hunter/class-holders.ts',
      'src/core/hunter/class-offer.ts',
      'src/core/hunter/class-locker.ts',
      'src/core/hunter/class-view.ts',
      'src/core/registry/class-trees.ts',
      'src/core/registry/class-powers.ts',
      'src/views/classes.js',
    ],
    machines: [],
    modelled: [],
    unitTests: [
      'tests/classes.test.ts',
      'tests/class-holders.test.ts',
      'tests/class-offer.test.ts',
      'tests/class-pins.test.ts',
      'tests/class-trees.test.ts',
      'tests/class-powers.test.ts',
      'tests/vis-leak.test.ts',
    ],
    e2e: [
      {
        file: 'tests/e2e/class-offer.e2e.ts',
        title: 'starter Goblin Den first fight prompts Offer classes, local hunters claim from wired Mythics + 3 Epics, and GM panel offers anytime',
      },
    ],
    writes: 'room-store',
  },
  {
    id: 'GP-13',
    title: 'Quests, dailies and Job Change chains',
    entry: 'views/quests.js checkDaily / Quests tab, hunter/quests.ts / job-chain.ts / penalty.ts, core/day.ts',
    owners: [
      'src/core/hunter/quests.ts',
      'src/core/hunter/quest-form.ts',
      'src/core/hunter/quest-rights.ts',
      'src/core/hunter/quest-secret.ts',
      'src/core/hunter/counts.ts',
      'src/core/hunter/job-chain.ts',
      'src/core/hunter/penalty.ts',
      'src/core/hunter/noticed.ts',
      'src/core/day.ts',
      'src/core/hunter/grant.ts',
      'src/views/quests.js',
      'src/views/quest-fields.js',
    ],
    machines: [
      'A quest',
      'The quest form',
      'A missed daily\'s penalty',
      'A Job Change chain',
      'A feat on a hunter',
      'A hunter\'s inbox of facts',
    ],
    modelled: [],
    unitTests: [
      'tests/quests.test.ts',
      'tests/job-chain.test.ts',
      'tests/penalty.test.ts',
      'tests/day.test.ts',
      'tests/quest-rights.test.ts',
      'tests/feats.test.ts',
      'tests/chronicle.test.ts',
    ],
    e2e: [
      {
        file: 'tests/e2e/gates-quests-dailies.e2e.ts',
        title: 'a Lv 10 hunter works the Job Change chain from the Quests tab and becomes a Fighter',
      },
    ],
    writes: 'room-store',
  },
];

/** Open golden-path bugs tracked directly beside the registry until fixed. */
export const KNOWN_GOLDEN_BUGS: readonly KnownGoldenBug[] = [
  {
    id: 'dead-player-join-standup',
    path: 'GP-05',
    summary: 'A player who died while the GM\'s phone was away is stood up when the GM adds them to a fight, read as a GM raise with levels lost.',
    test: {
      file: 'tests/e2e/table-turn.e2e.ts',
      title: 'a player who died while the GM\'s phone was away stays dead when the GM adds them to the fight: the row joins with the death (notes-dead-row.md section 10, leftover 1)',
    },
    notes: 'notes-dead-row.md section 10, leftover 1 (tracked in tests/skips.tsv; fix scheduled in unit F23)',
  },
  {
    id: 'death-revive-total-collapse',
    path: 'GP-05',
    summary: 'A death and a GM Revive posted while the room is away collapse into one outbox total, so the sheet records no death, no revive, and no levels lost.',
    test: {
      file: 'tests/applied.test.ts',
      title: 'a death then the GM\'s Revive posted while the room is away reach the sheet as a death and the GM\'s revive (notes-dead-row.md section 10, leftover 2)',
    },
    notes: 'notes-dead-row.md section 10, leftover 2 (tracked in tests/skips.tsv; fix scheduled in unit F23)',
  },
];

const BY_ID: ReadonlyMap<GoldenPathId, GoldenPath> = new Map(GOLDEN_PATHS.map(p => [p.id, p]));

/** Returns the GoldenPath row for `id`, or undefined when `id` is not registered. */
export function goldenPathById(id: string): GoldenPath | undefined {
  return BY_ID.get(id as GoldenPathId);
}

/** True when `file` matches an owner entry (exact path, or a directory prefix ending with `/`). */
export function ownerMatches(owner: string, file: string): boolean {
  return owner.endsWith('/') ? file.startsWith(owner) : file === owner;
}

/** Golden path IDs touched by `files` (matched against each path's `owners`), in registry order. */
export function touchedGoldenPaths(files: readonly string[] | null): GoldenPathId[] {
  if (!files || files.length === 0) return [];
  const out: GoldenPathId[] = [];
  for (const path of GOLDEN_PATHS) {
    if (files.some(f => path.owners.some(o => ownerMatches(o, f)))) out.push(path.id);
  }
  return out;
}

/** Deduplicated designated browser tests for the given golden path IDs, preserving registry order. */
export function designatedE2eFor(ids: readonly GoldenPathId[]): DesignatedTest[] {
  const seen = new Set<string>();
  const out: DesignatedTest[] = [];
  for (const id of ids) {
    const path = BY_ID.get(id);
    if (!path) continue;
    for (const t of path.e2e) {
      const k = `${t.file}\0${t.title}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(t);
    }
  }
  return out;
}

/** Deduplicated unit/model test files for the given golden path IDs, preserving registry order. */
export function unitTestsFor(ids: readonly GoldenPathId[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    const path = BY_ID.get(id);
    if (!path) continue;
    for (const f of path.unitTests) {
      if (seen.has(f)) continue;
      seen.add(f);
      out.push(f);
    }
  }
  return out;
}

/** Escapes a literal test title for use inside a Playwright `-g` regular expression. */
export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Builds the Playwright files and `-g` regex for the designated browser tests of `ids`, or null when empty. */
export function playwrightArgsFor(ids: readonly GoldenPathId[]): { readonly files: string[]; readonly grep: string } | null {
  const tests = designatedE2eFor(ids);
  if (tests.length === 0) return null;
  const files = [...new Set(tests.map(t => t.file))];
  const grep = tests.map(t => escapeRegex(t.title)).join('|');
  return { files, grep };
}
