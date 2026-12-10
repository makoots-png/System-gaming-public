// night.ts: pure session-end summary (`nightOf`), player-safe Journal recap card (`nightRecapCard`), copyable GM
// night report (`nightReportText`), and atomic `nightEnded` save step (F24, F25, R5). Pure.
// R5: recap cards read strictly from typed chronicle facts (`Hunter.chronicle.facts`), never from `Save.log` or
// GM-private text. The GM night report reads only structured metrics (and log timestamps for minutes to first fight),
// never copying log text or player-private notes.
import { CARD_BOUNDS, shownText } from './card.ts';
import type { ShownText, WireCard } from './card.ts';
import { compareTimes } from './day.ts';
import { FIGHT_STARTED_TITLE, sessionStartedTitle } from './gates/world.ts';
import { journalLandCard } from './journal.ts';
import { PUSHED_FACTS } from './hunter/chronicle.ts';
import { recapOf } from './hunter/chronicle-view.ts';
import type { HunterRecap } from './hunter/chronicle-view.ts';
import type { FactOf, Kept } from './hunter/facts.ts';
import type { CardId, HunterId, SheetKey } from './ids.ts';
import { visibleLocalHunters } from './party.ts';
import type { Rules } from './rules.ts';
import type { Hunter, Rank, Save } from './save.ts';
import { atHunter, orKeep } from './save-step.ts';
import { told } from './session-log.ts';
import type { Said, Stamp } from './session-log.ts';

/** Minimal remote sheet shape `nightOf` reads (matches `RemoteSheet` from `src/core/api.ts`). */
export type NightRemoteSheet = {
  readonly key: SheetKey;
  readonly at: string;
  readonly polledAt: string | null;
  readonly data: Pick<Hunter, 'name' | 'rank' | 'level' | 'chronicle'>;
};

/** One hunter's summary for `session`, derived strictly from typed chronicle facts. */
export type NightHunter = {
  readonly id: string;
  readonly name: string;
  readonly remote: boolean;
  readonly rank: Rank;
  readonly level: number;
  readonly recap: HunterRecap;
  /** True when this hunter recorded at least one kept fact in `session`. */
  readonly active: boolean;
  /** True when this remote sheet filled the `PUSHED_FACTS` (8) push window with `session`, so earlier facts may be cut. */
  readonly cut: boolean;
};

/** Complete pure summary of one played night (`session`), produced by `nightOf`. */
export type NightSummary = {
  readonly session: number;
  readonly day: number;
  /** Calendar date (`YYYY-MM-DD`) of the night, from local fact `day` keys first, else start/current ISO date. */
  readonly date: string;
  /** Participating hunters (remote players who came plus active local hunters). */
  readonly hunters: readonly NightHunter[];
  /** Distinct names of hunters who came to the session (had a session fact, or polled/pushed since session start). */
  readonly attendees: readonly string[];
  /** Remote hunter names whose pushed chronicle hit the `PUSHED_FACTS` (8) cut for this session, so totals may be partial. */
  readonly cut: readonly string[];
  /** Distinct table fights deduplicated across hunters fighting together. */
  readonly fights: number;
  /** Distinct table fights won. */
  readonly fightsWon: number;
  /** Distinct gate names cleared during `session` (from `gate` facts). */
  readonly gatesCleared: readonly string[];
  /** Total falls across all participating hunters in `session`. */
  readonly falls: number;
  /** Total level-ups across all participating hunters in `session`. */
  readonly levelsGained: number;
  /** Per-hunter highest level reached during `session` for hunters who leveled up. */
  readonly levelHighlights: readonly { readonly hunter: string; readonly level: number; readonly gained: number }[];
  /** Total bosses defeated across participating hunters in `session`. */
  readonly bossesDefeated: number;
  /** Feats earned during `session`, paired with hunter name. */
  readonly featsEarned: readonly { readonly hunter: string; readonly feat: string }[];
  /** Total solo runs finished during `session`. */
  readonly soloRuns: number;
  /** Whole minutes from `Session N began` to the first fight in `session`, or null when unknown. */
  readonly minutesToFirstFight: number | null;
};

/** Plain GM-facing labels for the End the night flow. */
export const NIGHT_WORDS = {
  button: 'End the night',
  title: (session: number): string => (session >= 1 ? `End the night (Session ${session})` : 'End the night'),
  recapTitle: (session: number): string => (session >= 1 ? `Session ${session} recap` : 'Night recap'),
  recapSection: 'Recap card for players',
  recapHint: 'Filled from recorded facts only. Sends to every player phone and pins at the top of Journal.',
  titleLabel: 'Recap title',
  noteLabel: 'Note for next time (optional)',
  notePlaceholder: 'Where the party picks up next session',
  previewLabel: 'What the players see in Journal',
  sendRoom: 'Send recap to Journal',
  sendLocal: 'Save recap to Journal',
  sentRoomBtn: 'Recap sent',
  sentLocalBtn: 'Recap saved',
  updateRoom: 'Update recap in Journal',
  updateLocal: 'Update recap in Journal',
  reportSection: 'Night report (GM only)',
  reportHint: 'Copy this report to track played nights. It holds no player-private notes.',
  copyReport: 'Copy night report',
  copied: 'Night report copied.',
  copyFailed: 'Could not access the clipboard. Select the text above and copy it.',
  tooLarge: 'This recap card is too large or incomplete to send.',
  postFailed: 'Could not send this recap card to the room.',
  cutNotice: (names: readonly string[]): string =>
    `Only the last ${PUSHED_FACTS} entries synced for ${names.join(', ')}. Earlier fights or falls may be missing.`,
  cutReport: (names: readonly string[]): string =>
    `Partial totals (last ${PUSHED_FACTS} entries synced): ${names.join(', ')}`,
  sentRoom: (session: number, backup: boolean): string =>
    `${session >= 1 ? `Session ${session} recap` : 'Night recap'} sent to the room. ${backup ? 'A backup was saved on this device.' : 'Could not save a backup in this browser.'}`,
  sentLocal: (session: number, backup: boolean): string =>
    `${session >= 1 ? `Session ${session} recap` : 'Night recap'} saved to Journal. ${backup ? 'A backup was saved on this device.' : 'Could not save a backup in this browser.'}`,
  emptyRecapBody: 'Session complete. No fights or milestones were recorded.',
  close: 'Close',
} as const;

const n = (v: number): string => v.toLocaleString('en-US');
const count = (v: number, one: string, many = `${one}s`): string => `${n(v)} ${v === 1 ? one : many}`;
const FIGHT_DEDUP_MS = 5 * 60_000;

type FightFact = Kept & FactOf<'fight'>;
type FightBucket = {
  readonly gate: string;
  readonly names: string;
  readonly rounds: number;
  readonly outcome: FightFact['outcome'];
  readonly atMs: number;
  readonly hunters: Set<string>;
};

/**
 * Deduplicates shared table fights across participating hunters from typed `fight` facts alone.
 * Hunters who fought in the same encounter share `(gate, names, rounds, outcome)` within `FIGHT_DEDUP_MS`,
 * while the same hunter appearing twice always starts a new fight bucket.
 */
function countTableFights(entries: readonly { readonly hunterId: string; readonly facts: readonly Kept[] }[]): {
  readonly fights: number;
  readonly fightsWon: number;
  readonly earliestFightAtMs: number | null;
} {
  const buckets: FightBucket[] = [];
  let earliestFightAtMs: number | null = null;
  for (const { hunterId, facts } of entries) {
    const fights = facts
      .filter((f): f is FightFact => f.kind === 'fight')
      .map(f => ({ f, ms: Date.parse(f.at) }))
      .sort((a, b) => (Number.isFinite(a.ms) ? a.ms : 0) - (Number.isFinite(b.ms) ? b.ms : 0));
    for (const { f, ms } of fights) {
      const atMs = Number.isFinite(ms) ? ms : 0;
      if (atMs > 0 && (earliestFightAtMs === null || atMs < earliestFightAtMs)) earliestFightAtMs = atMs;
      const match = buckets.find(b =>
        !b.hunters.has(hunterId)
        && b.gate === f.gate
        && b.names === f.names
        && b.rounds === f.rounds
        && b.outcome === f.outcome
        && (atMs === 0 || b.atMs === 0 || Math.abs(b.atMs - atMs) <= FIGHT_DEDUP_MS),
      );
      if (match) {
        match.hunters.add(hunterId);
      } else {
        buckets.push({
          gate: f.gate,
          names: f.names,
          rounds: f.rounds,
          outcome: f.outcome,
          atMs,
          hunters: new Set([hunterId]),
        });
      }
    }
  }
  return {
    fights: buckets.length,
    fightsWon: buckets.filter(b => b.outcome === 'won').length,
    earliestFightAtMs,
  };
}

/**
 * Finds the session start timestamp (`Session <session> began`) and the upper bound (`Session <session + 1> began`).
 * Reads ONLY ISO timestamps (`at`) from log entries; never reads or copies log text.
 */
function findSessionWindow(log: Save['log'], session: number): {
  readonly startAt: string | null;
  readonly startMs: number;
  readonly nextMs: number;
} {
  if (session < 1) return { startAt: null, startMs: NaN, nextMs: Infinity };
  const startTitle = sessionStartedTitle(session);
  const nextTitle = sessionStartedTitle(session + 1);
  let startAt: string | null = null;
  let startMs = NaN;
  let nextMs = Infinity;

  for (const e of log) {
    if (e.kind === 'system' && e.title === startTitle && startAt === null) {
      const ms = Date.parse(e.at);
      if (Number.isFinite(ms)) {
        startAt = e.at;
        startMs = ms;
      }
    }
  }
  if (!Number.isFinite(startMs)) return { startAt: null, startMs: NaN, nextMs: Infinity };

  for (const e of log) {
    if (e.kind === 'system' && e.title === nextTitle) {
      const ms = Date.parse(e.at);
      if (Number.isFinite(ms) && ms >= startMs && ms < nextMs) nextMs = ms;
    }
  }
  return { startAt, startMs, nextMs };
}

/**
 * Computes whole minutes from `startMs` to the earliest fight timestamp in `[startMs, nextMs)`.
 * Reads ONLY ISO timestamps (`at`) from `Fight started` log entries and fight facts; never copies log text.
 */
function computeMinutesToFirstFight(
  log: Save['log'],
  startMs: number,
  nextMs: number,
  earliestFightFactMs: number | null,
): number | null {
  if (!Number.isFinite(startMs)) return null;
  let firstFightMs: number | null = null;
  for (const e of log) {
    if (e.kind === 'gate' && e.title === FIGHT_STARTED_TITLE) {
      const ms = Date.parse(e.at);
      if (Number.isFinite(ms) && ms >= startMs && ms < nextMs) {
        if (firstFightMs === null || ms < firstFightMs) firstFightMs = ms;
      }
    }
  }
  if (earliestFightFactMs !== null && earliestFightFactMs >= startMs && earliestFightFactMs < nextMs) {
    if (firstFightMs === null || earliestFightFactMs < firstFightMs) firstFightMs = earliestFightFactMs;
  }
  return firstFightMs !== null ? Math.max(0, Math.round((firstFightMs - startMs) / 60_000)) : null;
}

const isoDate = (iso: string | null | undefined): string => {
  if (!iso || typeof iso !== 'string') return '';
  const m = /^\d{4}-\d{2}-\d{2}/.exec(iso);
  return m ? m[0] : '';
};

const atOrAfter = (time: string | null | undefined, startAt: string): boolean =>
  typeof time === 'string' && time.length > 0 && compareTimes(time, startAt) >= 0;

/**
 * Pure session summary for `session` built from typed chronicle facts on remote sheets and local hunters.
 * - `world.session` is the marker; no second counter is added.
 * - A remote sheet counts as present ("Who came") when it has a kept fact in `session`, or when its `at` or
 *   `polledAt` is at or after the session start line (`startAt`). When `startAt` is unknown, facts only.
 * - Marks remote sheets whose pushed facts hit the `PUSHED_FACTS` (8) cut for `session` in `cut`.
 */
export function nightOf(
  save: Pick<Save, 'world' | 'hunters' | 'log'>,
  session: number,
  opts?: {
    readonly sheets?: readonly NightRemoteSheet[];
    readonly R?: Rules;
    readonly nowIso?: string;
  },
): NightSummary {
  const cleanSession = Math.max(0, Math.trunc(session) || 0);
  const { startAt, startMs, nextMs } = findSessionWindow(save.log, cleanSession);
  const sheets = opts?.sheets ?? [];
  const hasRemotes = sheets.length > 0;

  const remoteEntries = sheets.flatMap(r => {
    const allFacts = r.data.chronicle.facts;
    const facts = allFacts.filter(f => f.session === cleanSession);
    const came = facts.length > 0 || (startAt !== null && (atOrAfter(r.at, startAt) || atOrAfter(r.polledAt, startAt)));
    if (!came) return [];
    const cut = allFacts.length >= PUSHED_FACTS && allFacts[0]!.session === cleanSession;
    return [{
      id: r.key,
      name: r.data.name,
      remote: true as const,
      rank: r.data.rank,
      level: r.data.level,
      facts,
      recap: recapOf(r.data.chronicle, cleanSession),
      cut,
    }];
  });

  const localPool = hasRemotes
    ? save.hunters.filter(h => h.chronicle.facts.some(f => f.session === cleanSession))
    : (opts?.R
      ? visibleLocalHunters(save.hunters, { hasRemotes: false, R: opts.R })
      : [...save.hunters]);

  const localEntries = localPool.map(h => {
    const facts = h.chronicle.facts.filter(f => f.session === cleanSession);
    return {
      id: h.id,
      name: h.name,
      remote: false as const,
      rank: h.rank,
      level: h.level,
      facts,
      recap: recapOf(h.chronicle, cleanSession),
      cut: false,
    };
  });

  const rawEntries = [...remoteEntries, ...localEntries];

  const hunters: NightHunter[] = rawEntries.map(e => ({
    id: e.id,
    name: e.name,
    remote: e.remote,
    rank: e.rank,
    level: e.level,
    recap: e.recap,
    active: e.facts.length > 0,
    cut: e.cut,
  }));

  const anyLocalActive = !hasRemotes && hunters.some(h => h.active);
  const attendees: string[] = [];
  const cut: string[] = [];
  for (const h of hunters) {
    if (anyLocalActive && !h.active) continue;
    if (h.name && !attendees.includes(h.name)) attendees.push(h.name);
    if (h.cut && h.name && !cut.includes(h.name)) cut.push(h.name);
  }

  const gatesCleared: string[] = [];
  let falls = 0;
  let levelsGained = 0;
  let bossesDefeated = 0;
  let soloRuns = 0;
  const levelHighlights: { readonly hunter: string; readonly level: number; readonly gained: number }[] = [];
  const featsEarned: { readonly hunter: string; readonly feat: string }[] = [];
  let factDay: string | null = null;

  for (const e of rawEntries) {
    for (const g of e.recap.gates) if (!gatesCleared.includes(g)) gatesCleared.push(g);
    falls += e.recap.falls;
    levelsGained += e.recap.levels.length;
    bossesDefeated += e.recap.bosses;
    soloRuns += e.recap.soloRuns;
    if (e.recap.levels.length > 0) {
      levelHighlights.push({ hunter: e.name, level: Math.max(...e.recap.levels), gained: e.recap.levels.length });
    }
    for (const feat of e.recap.feats) featsEarned.push({ hunter: e.name, feat });
    for (const f of e.facts) {
      if (f.day && (factDay === null || f.day < factDay)) factDay = f.day;
    }
  }

  const { fights, fightsWon, earliestFightAtMs } = countTableFights(
    rawEntries.map(e => ({ hunterId: e.id, facts: e.facts })),
  );
  const minutesToFirstFight = computeMinutesToFirstFight(save.log, startMs, nextMs, earliestFightAtMs);
  const date = factDay || isoDate(startAt) || isoDate(opts?.nowIso);

  return {
    session: cleanSession,
    day: save.world.day,
    date,
    hunters,
    attendees,
    cut,
    fights,
    fightsWon,
    gatesCleared,
    falls,
    levelsGained,
    levelHighlights,
    bossesDefeated,
    featsEarned,
    soloRuns,
    minutesToFirstFight,
  };
}

/** One compact highlight line for a single hunter on the shared recap card, built strictly from typed facts. */
function hunterHighlightLine(h: NightHunter): string | null {
  const r = h.recap;
  const atLeast = h.cut ? 'at least ' : '';
  const parts: string[] = [];
  if (r.gates.length === 1) parts.push(`cleared ${r.gates[0]}`);
  else if (r.gates.length > 1) parts.push(`cleared ${atLeast}${count(r.gates.length, 'gate')}`);
  if (r.fights > 0) {
    const wonCut = r.fightsWon > 0 ? ` (at least ${n(r.fightsWon)} won)` : '';
    const base = h.cut
      ? (r.fightsWon === r.fights
        ? `won at least ${count(r.fights, 'fight')}`
        : `fought at least ${count(r.fights, 'fight')}${wonCut}`)
      : (r.fightsWon === r.fights
        ? `won ${count(r.fights, 'fight')}`
        : `fought ${count(r.fights, 'fight')} (${n(r.fightsWon)} won)`);
    parts.push(r.bosses > 0 ? `${base} and defeated ${atLeast}${count(r.bosses, 'boss', 'bosses')}` : base);
  }
  if (r.levels.length > 0) parts.push(`reached level ${n(Math.max(...r.levels))}`);
  if (r.feats.length === 1) parts.push(`earned ${r.feats[0]}`);
  else if (r.feats.length > 1) parts.push(`earned ${atLeast}${count(r.feats.length, 'feat')}`);
  if (r.falls > 0) {
    parts.push(h.cut
      ? (r.falls === 1 ? 'fell at least once' : `fell at least ${n(r.falls)} times`)
      : (r.falls === 1 ? 'fell once' : `fell ${n(r.falls)} times`));
  }
  if (r.soloRuns > 0 && parts.length < 3) parts.push(`completed ${atLeast}${count(r.soloRuns, 'solo run')}`);
  if (r.titles.length > 0 && parts.length < 3) parts.push(`got the title ${r.titles[0]}`);
  if (r.shadows.length > 0 && parts.length < 3) parts.push(`added ${atLeast}${count(r.shadows.length, 'shadow')}`);
  if (r.questsDone > 0 && parts.length < 3) parts.push(`finished ${atLeast}${count(r.questsDone, 'quest')}`);
  if (!parts.length) return null;
  const first = parts[0]!;
  const rest = parts.slice(1);
  const sentence = `${first[0]!.toUpperCase()}${first.slice(1)}${rest.length ? `, ${rest.join(', ')}` : ''}.`;
  return `${h.name}: ${sentence}`.slice(0, CARD_BOUNDS.line);
}

/**
 * Auto-filled recap title and fact lines for `summary` (never reads `Save.log` or GM-private notes).
 * When `summary.cut` is non-empty, fight/fall counts and cut hunters' lines never state partial counts as exact.
 */
export function nightRecapDraft(summary: NightSummary): {
  readonly title: string;
  readonly lines: readonly string[];
} {
  const title = NIGHT_WORDS.recapTitle(summary.session);
  const partial = summary.cut.length > 0;
  const lines: string[] = [];
  if (summary.gatesCleared.length > 0) {
    lines.push(`Gates cleared: ${summary.gatesCleared.join(', ')}.`.slice(0, CARD_BOUNDS.line));
  }
  if (summary.fights > 0) {
    const bossPart = summary.bossesDefeated > 0
      ? `, ${partial ? 'at least ' : ''}${count(summary.bossesDefeated, 'boss', 'bosses')} defeated`
      : '';
    const wonCut = summary.fightsWon > 0 ? ` (at least ${n(summary.fightsWon)} won)` : '';
    const fightLine = partial
      ? `Fights: at least ${n(summary.fights)}${wonCut}${bossPart}.`
      : `Fights: ${n(summary.fights)} (${n(summary.fightsWon)} won)${bossPart}.`;
    lines.push(fightLine.slice(0, CARD_BOUNDS.line));
  }
  if (summary.falls > 0) {
    lines.push(partial ? `Falls: at least ${n(summary.falls)}.` : `Falls: ${n(summary.falls)}.`);
  }
  for (const h of summary.hunters) {
    if (lines.length >= CARD_BOUNDS.linesMax) break;
    const line = hunterHighlightLine(h);
    if (line) lines.push(line);
  }
  return { title, lines: lines.slice(0, CARD_BOUNDS.linesMax) };
}

/**
 * Builds the player-safe `WireCard` sent to the room and pinned in every hunter's Journal (`session` marks the pin).
 * Filled strictly from typed chronicle facts in `summary` plus optional GM note (R5).
 */
export function nightRecapCard(
  summary: NightSummary,
  opts: {
    readonly id: CardId;
    readonly title?: string;
    readonly note?: string;
  },
): WireCard {
  const draft = nightRecapDraft(summary);
  const titleStr = (opts.title?.trim() || draft.title).slice(0, CARD_BOUNDS.title);
  const lines: ShownText[] = draft.lines.slice(0, CARD_BOUNDS.linesMax).map(l => shownText(l.slice(0, CARD_BOUNDS.line)));
  const rawNote = (opts.note ?? '').trim().slice(0, CARD_BOUNDS.body);
  const bodyStr = rawNote || (lines.length === 0 ? NIGHT_WORDS.emptyRecapBody : '');
  return {
    id: opts.id,
    kind: 'window',
    skin: 'system',
    title: shownText(titleStr),
    session: summary.session,
    private: false,
    sealed: false,
    body: shownText(bodyStr),
    lines,
  };
}

/**
 * Builds the copyable plain-text GM night report for `summary` (F24, F25).
 * Holds structured session counts and names only, with no player-private text or log excerpts.
 */
export function nightReportText(summary: NightSummary): string {
  const header = summary.session >= 1
    ? `Session ${n(summary.session)} night report${summary.date ? ` (${summary.date})` : ''}`
    : `Night report${summary.date ? ` (${summary.date})` : ''}`;
  const who = summary.attendees.length > 0
    ? `Who came (${n(summary.attendees.length)}): ${summary.attendees.join(', ')}`
    : 'Who came: None recorded';
  const fights = `Fights: ${n(summary.fights)} (${n(summary.fightsWon)} won)`;
  const gates = summary.gatesCleared.length > 0
    ? `Gates cleared: ${summary.gatesCleared.join(', ')}`
    : 'Gates cleared: None';
  const bosses = `Bosses defeated: ${n(summary.bossesDefeated)}`;
  const falls = `Falls: ${n(summary.falls)}`;
  const levels = summary.levelHighlights.length > 0
    ? `Levels gained: ${n(summary.levelsGained)} (${summary.levelHighlights.map(l => `${l.hunter} to level ${n(l.level)}`).join(', ')})`
    : 'Levels gained: 0';
  const feats = summary.featsEarned.length > 0
    ? `Feats earned: ${n(summary.featsEarned.length)} (${summary.featsEarned.map(f => `${f.hunter}: ${f.feat}`).join(', ')})`
    : 'Feats earned: 0';
  const firstFight = summary.minutesToFirstFight !== null
    ? `Minutes from session start to first fight: ${n(summary.minutesToFirstFight)}`
    : 'Minutes from session start to first fight: Not recorded';

  const out = [
    header,
    `World day: ${n(summary.day)}`,
    who,
    fights,
    gates,
    bosses,
    falls,
    levels,
    feats,
  ];
  if (summary.soloRuns > 0) out.push(`Solo runs: ${n(summary.soloRuns)}`);
  out.push(firstFight);
  if (summary.cut.length > 0) out.push(NIGHT_WORDS.cutReport(summary.cut));
  return out.join('\n');
}

/** Session log line recorded when the GM ends the night. */
export function nightEndedLog(summary: NightSummary, backup: boolean): Said {
  const title = summary.session >= 1 ? `Session ${summary.session} ended` : 'Night ended';
  const parts = [
    `${count(summary.fights, 'fight')}`,
    `${count(summary.gatesCleared.length, 'gate')} cleared`,
    `${count(summary.falls, 'fall')}`,
    `${count(summary.levelsGained, 'level')} gained`,
  ];
  const backupNote = backup ? 'A backup was saved.' : 'No backup was saved because this browser blocked storage.';
  return {
    kind: 'system',
    hunterId: null,
    title,
    text: `${parts.join(', ')}. ${backupNote}`,
  };
}

/**
 * Atomic core step for ending the night: lands `card` on each visible local hunter's Journal (so single-phone and
 * local-party games see the pinned recap too) and appends the session-ended log line when `logEnd` is true (default).
 */
export function nightEnded(
  save: Save,
  opts: {
    readonly card: WireCard;
    readonly localHunterIds: readonly HunterId[];
    readonly roomAt: string;
    readonly summary: NightSummary;
    readonly backup: boolean;
    readonly stamp: Stamp;
    readonly logEnd?: boolean;
  },
): Save {
  let next = save;
  for (const hid of opts.localHunterIds) {
    next = orKeep(atHunter(hid, h => journalLandCard(h, opts.card, opts.roomAt)))(next);
  }
  return opts.logEnd === false ? next : told(next, opts.stamp, nightEndedLog(opts.summary, opts.backup));
}
