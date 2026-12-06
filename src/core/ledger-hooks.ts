// ledger-hooks.ts: GM-only Session 1 table hooks checklist, derived from docs/gm/ledger.md, RULES, STARTER_GATE,
// and LEDGER_PAGE_META so no lore or numbers drift. Never imported by player views or room docs (enforced by
// tests/ledger-strip.test.ts). Pure.
import { shownText } from './card.ts';
import { keptText } from './cue.ts';
import type { Cue } from './cue.ts';
import type { Gate } from './gates/gate.ts';
import { clearGoldEach } from './gates/pay.ts';
import { capDisplayLevel } from './hunter/progress.ts';
import { parseFactKey } from './ids.ts';
import type { FactKey } from './ids.ts';
import { LEDGER_PAGE_META } from './ledger-copy.ts';
import { formatCountedName, seedMonsterName } from './ledger-load.ts';
import { LEDGER_PAGES, parseLedgerId } from './ledger-types.ts';
import type { LedgerCanneryFlags, LedgerRun } from './ledger-types.ts';
import { headTiltDue } from './ledger.ts';
import { oneOf } from './one-of.ts';
import type { Npc } from './registry/npcs.ts';
import { isObj } from './repair.ts';
import { reviveCardLine } from './revive-card.ts';
import { RULES, clearOf, priceBaseOf } from './rules.ts';
import type { Rules } from './rules.ts';
import { STARTER_GATE, gateMatchesStarterCard } from './starter.ts';
import type { LegacyStarterGateState } from './starter.ts';

/** Reversible Cannery judgment flags shared by the GM checkboxes and the Sera favor hook. */
export const CANNERY_FLAG_LABELS: readonly (readonly [keyof LedgerCanneryFlags, string])[] = [
  ['greerSharedCover', 'Greer shared cover at the dock'],
  ['parkChalkMarked', 'Park floor chalk mark used'],
  ['maraTeaShared', 'Mara shared tea at the cordon'],
  ['seraBondNamed', 'Sera bond named before the gate'],
  ['slabWedge', 'Wedge placed under the stone slab'],
];

const SERA_FLAG_LABEL = CANNERY_FLAG_LABELS.find(([k]) => k === 'seraBondNamed')![1];

/** Canonical ids for the seven GM-only Session 1 table hooks, in run order. */
export const LEDGER_HOOK_IDS = [
  'pim-revive',
  'crying-man',
  'sera-favor',
  'fight-hooks',
  'poem-answers',
  'head-tilt',
  'collateral-taken',
] as const;

export type LedgerHookId = (typeof LEDGER_HOOK_IDS)[number];

/** One GM-only table hook entry rendered inside the Session 1 strip's hooks drawer (first cue data). */
export type LedgerHook = {
  readonly id: LedgerHookId;
  readonly title: string;
  readonly lines: readonly string[];
  readonly now: boolean;
  readonly checked: boolean;
  readonly badge: string | null;
  /** Structured GM cue (with optional player-safe card half and GM-only fact keys). */
  readonly cue: Cue;
  /** Derived landing receipt line for this hook's card (e.g. "Landed on 2 of 2 phones"), or null when unsent / cue-only. */
  readonly landedLine: string | null;
};

/** Phone-local memory stored in `store.device('ledger-hooks')`. Never saved in `Save` and never synced. */
export type LedgerHooksMemory = {
  readonly run: string | null;
  readonly done: readonly LedgerHookId[];
  readonly open: boolean | null;
  readonly primerRead: boolean;
};

/** Empty default for `store.device('ledger-hooks')`. */
export const DEFAULT_HOOKS_MEMORY: LedgerHooksMemory = {
  run: null,
  done: [],
  open: null,
  primerRead: false,
};

/** Plain GM-facing labels for the Session 1 hooks drawer. */
export const LEDGER_HOOK_WORDS = {
  drawerTitle: 'Table hooks (GM only)',
  nowTag: 'Now',
  headTiltBadge: 'Head tilt due',
  sendButton: 'Send',
  resendButton: 'Send again',
} as const;

/** Builds the checked-count summary line (`2 of 6 checked`). */
export function hooksCheckedLine(done: number, total: number): string {
  return `${done} of ${total} checked`;
}

/** Parses phone-local hooks memory read from `store.device('ledger-hooks')`, validating hook ids with `oneOf`. */
export function parseHooksMemory(raw: unknown): LedgerHooksMemory {
  if (!isObj(raw)) return DEFAULT_HOOKS_MEMORY;
  const run = parseLedgerId(raw.run);
  const done: LedgerHookId[] = [];
  if (Array.isArray(raw.done)) {
    for (const item of raw.done) {
      const id = oneOf(item, LEDGER_HOOK_IDS, null);
      if (id && !done.includes(id)) done.push(id);
    }
  }
  const open = typeof raw.open === 'boolean' ? raw.open : null;
  const primerRead = raw.primerRead === true;
  return { run, done, open, primerRead };
}

/**
 * Reconciles stored phone-local hook ticks against the active `runId`:
 * - Pre-run ticks (`stored.run === null`) carry forward into the run that starts next.
 * - Ending, resetting (`runId === null`), or starting a different run clears ticks.
 */
export function hooksKept(stored: LedgerHooksMemory, runId: string | null): LedgerHooksMemory {
  if (stored.run === runId) return stored;
  if (stored.run === null && runId !== null) {
    return { ...stored, run: runId };
  }
  return {
    run: runId,
    done: [],
    open: stored.open,
    primerRead: runId === null ? false : stored.primerRead,
  };
}

/** Builds the E-rank wages and entry-fee line for Pim's Halfway House briefing from `R`. */
export function eRankWagesLine(R: Rules = RULES): string {
  const eGold = clearGoldEach(R, 'E', R.gateParty);
  const eMid = Math.round(clearOf(R, 'E'));
  const eBase = priceBaseOf(R, 'E');
  const laborerDay = Math.max(1, Math.round(eBase * 0.12));
  const entryFee = Math.max(1, Math.round(eBase * 0.1));
  return `Wages: a laborer earns ${laborerDay} gold a day. An E-rank Clear pays ${eGold.low} to ${eGold.high} gold per hunter (average ${eMid}) after a ${entryFee}-gold entry fee.`;
}

/** Builds the E-rank level cap and starter potion line for Pim's Halfway House briefing from `R`. */
export function eRankCapLine(R: Rules = RULES): string {
  const eCap = capDisplayLevel('E', R) ?? 9;
  return `Level cap: an E-rank hunter stops at level ${eCap} (Cap: ${eCap}). Pim stamps the E-rank license and issues 2 Health Potions (E) per hunter. The daily quest does not heal wounds.`;
}

/** Gate context passed to `starterGateWavesNote` / `ledgerHooksOf` so the app-wave note never lists `STARTER_GATE` monsters for a different gate. */
export type HookGateContext = {
  readonly gate: Pick<Gate, 'bossId' | 'monsters' | 'classOffer' | 'npcs'> | null;
  readonly clearedGate?: Pick<Gate, 'id'> | null | undefined;
  readonly legacyGate?: LegacyStarterGateState | undefined;
  readonly npcs?: readonly Pick<Npc, 'id' | 'name'>[] | undefined;
};

/**
 * Builds the app wave note for Tidewall Cannery Gate directly from `STARTER_GATE` and `SEEDS`,
 * plus a class-offer warning only if `STARTER_GATE.classOffer` is ever turned back on.
 * When `gateCtx` is provided and the campaign does not hold an unedited current Ledger `STARTER_GATE`,
 * returns a plain status line instead of listing `STARTER_GATE` monsters for a gate that does not have them.
 */
export function starterGateWavesNote(gateCtx?: HookGateContext): string {
  if (gateCtx) {
    if (gateCtx.gate) {
      if (!gateMatchesStarterCard(gateCtx.gate, gateCtx.npcs)) {
        return `In the app, ${STARTER_GATE.name} was edited from the default Ledger waves. Open Gates to check its current waves before starting Fight 1.`;
      }
    } else if (gateCtx.clearedGate) {
      return `In the app, ${STARTER_GATE.name} is cleared. Both Cannery fights are done.`;
    } else if (gateCtx.legacyGate === 'upgrade') {
      return `In the app, ${STARTER_GATE.name} uses an older fight card with different monsters. Tap Start The Ledger or Load Ledger fights to upgrade it to the Ledger waves before starting Fight 1.`;
    } else if (gateCtx.legacyGate === 'keep') {
      return `In the app, the older ${STARTER_GATE.name} uses different monsters and is marked as raiding or already has a fight or a fallen boss. Tap Start The Ledger or Load Ledger fights to leave it as it is and add a new ${STARTER_GATE.name} with the Ledger waves.`;
    } else {
      return `In the app, ${STARTER_GATE.name} is not in this campaign yet. Tap Start The Ledger or Load Ledger fights to add it with the Ledger waves.`;
    }
  }
  const w1 = STARTER_GATE.monsters
    .filter(m => m.wave === 1)
    .map(m => formatCountedName(m.count, seedMonsterName(m.monsterId) ?? m.monsterId))
    .join(', ');
  const bossName = seedMonsterName(STARTER_GATE.bossId) ?? STARTER_GATE.bossId;
  const w2Parts = [
    ...STARTER_GATE.monsters
      .filter(m => m.wave === 2)
      .map(m => formatCountedName(m.count, seedMonsterName(m.monsterId) ?? m.monsterId)),
    formatCountedName(1, bossName),
  ];
  const w2 = w2Parts.join(', ');
  const base = `In the app, ${STARTER_GATE.name} has Wave 1 (${w1}) and Wave 2 (${w2}). Tap Start Fight 1 or Start Fight 2 on the GM strip to start each fight with its veterans.`;
  if (!STARTER_GATE.classOffer) return base;
  return `${base} Defeating ${bossName} opens a gate class offer before the Ledger pier, so switch back to Wave 1 or run Fight 2 at the table instead.`;
}

/** Builds the four Known poem answers lines directly from `LEDGER_PAGE_META` with zero hand-typed answers. */
export function knownAnswerLines(): readonly string[] {
  return LEDGER_PAGES.map((pid, idx) => {
    const meta = LEDGER_PAGE_META[pid];
    const ans = meta.knownAnswer.endsWith('.') ? meta.knownAnswer : `${meta.knownAnswer}.`;
    const seals = meta.sealLabels.length > 0 ? ` Seals: ${meta.sealLabels.join(', ')}.` : '';
    return `Page ${idx + 1}, ${meta.fullName}: ${ans}${seals}`;
  });
}

const fact = (slug: string): FactKey => parseFactKey(slug)!;

/** Builds all seven GM-only Session 1 table hooks as the first Cue data, with phase-aware `Now` tags, ticks, and head-tilt badge. */
export function ledgerHooksOf(
  run: LedgerRun | null,
  done: readonly LedgerHookId[] = [],
  R: Rules = RULES,
  gateCtx?: HookGateContext,
): readonly LedgerHook[] {
  const doneSet = new Set<LedgerHookId>(done);
  const phase = run?.phase ?? null;
  const pageState = run && run.phase === 'hall' ? run.pages[run.currentPage]?.state ?? null : null;
  const tilt = headTiltDue(run);
  const pimLines = [
    reviveCardLine(R),
    eRankWagesLine(R),
    eRankCapLine(R),
  ];
  const cryingLines = [
    'An unnamed man in his fifties does squats in the Halfway House queue (the crying man). Do not explain him.',
  ];
  const seraLines = [
    `Before Bureau Form 14-B wraps at the cordon, Sera Lin already knows each rookie by first name. Ask each player aloud: "What small favor did Sera do for you before today that you still owe her for?" Write the answer down, then check ${SERA_FLAG_LABEL} once a player names a favor.`,
  ];
  const fightLines = [
    'Fight 1 (Brine Dock Skirmish): 2 players (or 1 solo player) plus Tomas Greer and Mara Vance against 3 Brine Goblin Scrappers and 1 Harpoon Skirmisher. Greer gives his spare leather hilt-wrap afterward.',
    'During the breather before Fight 2, Sera wraps scraped knuckles in clean cotton gauze, calls back to that exact favor, and gets a promise to grab dinner after check-out.',
    'Fight 2 (Packing Floor): 2 players (or 1 solo player) plus Jin-ho Park and Sera Lin against 2 Brine Goblin Scrappers, 1 Packing Brute, 1 Bone Shaman, and 1 Goblin Chief. Sera takes the falling iron hoist pulley to save the player party and is knocked unconscious.',
    starterGateWavesNote(gateCtx),
  ];
  const poemLines = knownAnswerLines();
  const tiltLines = [
    'If a hunter took a public unscripted action during the hall (for example, an Other reading held, a defiance mark was tapped, or a wedge was placed under the stone slab), add one unremarked head tilt during the good-entity scene. Never tilt for a private verdict and never explain it.',
  ];
  const collateralLines = [
    'If a hunter dies and is raised outside the hall, send one GM-approved line: Collateral taken. Do not say what was taken.',
  ];

  return [
    {
      id: 'pim-revive',
      title: 'Pim\'s revive card',
      lines: pimLines,
      now: phase === null || phase === 'cannery',
      checked: doneSet.has('pim-revive'),
      badge: null,
      cue: {
        id: 'pim-revive',
        title: keptText('Pim\'s revive card'),
        lines: pimLines.map(keptText),
        leaveUnsaid: [keptText('Do not explain why the first revive is free or where collateral goes.')],
        card: {
          kind: 'handout',
          skin: 'paper',
          title: shownText('Pim\'s revive card'),
          voice: shownText('Pim Aldous'),
          body: shownText(pimLines[0]!),
          lines: [shownText(pimLines[1]!), shownText(pimLines[2]!)],
          private: false,
        },
        factKeys: [fact('pim-revive-ladder'), fact('e-rank-wages'), fact('e-rank-cap')],
      },
      landedLine: null,
    },
    {
      id: 'crying-man',
      title: 'The crying man',
      lines: cryingLines,
      now: phase === null || phase === 'cannery',
      checked: doneSet.has('crying-man'),
      badge: null,
      cue: {
        id: 'crying-man',
        title: keptText('The crying man'),
        lines: cryingLines.map(keptText),
        leaveUnsaid: [keptText('Do not explain him.')],
        card: null,
        factKeys: [],
      },
      landedLine: null,
    },
    {
      id: 'sera-favor',
      title: 'Sera favor question',
      lines: seraLines,
      now: phase === 'cannery',
      checked: doneSet.has('sera-favor'),
      badge: null,
      cue: {
        id: 'sera-favor',
        title: keptText('Sera favor question'),
        lines: seraLines.map(keptText),
        leaveUnsaid: [keptText('Do not tell players this is a test.')],
        card: null,
        factKeys: [],
      },
      landedLine: null,
    },
    {
      id: 'fight-hooks',
      title: 'Fight hooks',
      lines: fightLines,
      now: phase === 'cannery',
      checked: doneSet.has('fight-hooks'),
      badge: null,
      cue: {
        id: 'fight-hooks',
        title: keptText('Fight hooks'),
        lines: fightLines.map(keptText),
        leaveUnsaid: [keptText('Do not tell players Sera is removed from the hall choices.')],
        card: null,
        factKeys: [],
      },
      landedLine: null,
    },
    {
      id: 'poem-answers',
      title: 'Known poem answers',
      lines: poemLines,
      now: phase === 'hall' && pageState === 'reading',
      checked: doneSet.has('poem-answers'),
      badge: null,
      cue: {
        id: 'poem-answers',
        title: keptText('Known poem answers'),
        lines: poemLines.map(keptText),
        leaveUnsaid: [keptText('Never send poem answers to player phones.')],
        card: null,
        factKeys: [],
      },
      landedLine: null,
    },
    {
      id: 'head-tilt',
      title: 'Head-tilt rule',
      lines: tiltLines,
      now: phase === 'hall' || phase === 'dark',
      checked: doneSet.has('head-tilt'),
      badge: tilt ? LEDGER_HOOK_WORDS.headTiltBadge : null,
      cue: {
        id: 'head-tilt',
        title: keptText('Head-tilt rule'),
        lines: tiltLines.map(keptText),
        leaveUnsaid: [keptText('Never explain the head tilt or name the Watcher.')],
        card: null,
        factKeys: [],
      },
      landedLine: null,
    },
    {
      id: 'collateral-taken',
      title: 'Collateral taken',
      lines: collateralLines,
      now: phase === 'cannery' || phase === 'pier',
      checked: doneSet.has('collateral-taken'),
      badge: null,
      cue: {
        id: 'collateral-taken',
        title: keptText('Collateral taken'),
        lines: collateralLines.map(keptText),
        leaveUnsaid: [keptText('Do not say what was taken or who took it.')],
        card: {
          kind: 'line',
          skin: 'stamp',
          title: shownText('Collateral taken'),
          body: shownText('Collateral taken.'),
          lines: [],
          private: false,
        },
        factKeys: [fact('first-return-collateral')],
      },
      landedLine: null,
    },
  ];
}
