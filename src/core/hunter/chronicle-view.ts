// chronicle-view.ts: what the System remembers of a hunter, as a screen reads it (feature 1's notes 17.12). Pure:
// sentences and plain data, nothing written. `factLine` is one plain sentence a kind of fact, with its numbers
// (`FACT_LINES`: the typecheck asks for a line when a kind is added to facts.ts). `chronicleView` is the whole panel as
// data: the lifetime numbers, the feats earned (newest first) and the ones shown with their progress (closest first),
// the kept facts (newest first). The sheet's Chronicle panel and the GM's read-only window (src/views/chronicle.js)
// draw the same value, the GM's from a player's pushed sheet (chronicle.ts `pushedChronicle`: no feat in progress
// travels, so that list is empty there). `boardLine` is the GM board's line of a hunter's feats.
import type { Rules } from '../rules.ts';
import { dayGap } from '../day.ts';
import type { DayKey } from '../day.ts';
import { grantLines } from '../rewards.ts';
import type { RewardRules } from '../rewards.ts';
import { PUSHED_FACTS, PUSHED_FEATS } from './chronicle.ts';
import type { Chronicle, FeatState, TallyKey } from './chronicle.ts';
import type { Fact, FactKind, FactOf, Kept } from './facts.ts';
import { earnedLine, progressLine, startOf } from './feats.ts';
import type { FeatBook } from './feats.ts';
import type { LifeHow } from './facts.ts';
import type { LifeState } from './vitals.ts';
import type { QuestKind } from '../save.ts';

// ── one sentence a kind of fact ──
const n = (v: number): string => v.toLocaleString('en-US');
/** "1 round", "6 rounds". */
const count = (v: number, one: string, many = `${one}s`): string => `${n(v)} ${v === 1 ? one : many}`;
const QUEST_WORDS: { readonly [K in QuestKind]: string } = { daily: 'daily', main: 'main', side: 'side', job: 'Job Change', urgent: 'urgent', penalty: 'penalty' };
/** How a change of life came about, after its verb. */
const HOW_WORDS: { readonly [H in LifeHow]: string } = {
  fight: ' in a fight', gm: ' by the GM', item: ' with an item', system: ' by the System', hand: ' after a change by hand',
};
/** How a hunter came out of a lost solo run. */
const AFTER_WORDS: { readonly [L in LifeState]: string } = { up: 'survived', dead: 'died' };
/** A fight's foes and where it was: " in Goblin Den against 3 Goblins", each part left out when the fact has none. */
const against = (f: FactOf<'fight'>): string => `${f.gate ? ` in ${f.gate}` : ''}${f.names ? ` against ${f.names}` : ''}`;
/** How a hunter's row ended a fight: its HP share, or dead. */
const ended = (f: FactOf<'fight'>): string => (f.up ? `at ${n(f.endPct)}% HP` : 'dead at the end');

/** One plain sentence for each kind of fact, saying what happened with its numbers. */
export const FACT_LINES: { readonly [K in FactKind]: (f: FactOf<K>) => string } = {
  fight: f => (f.outcome === 'ended' ? `The GM ended a fight${against(f)} after ${count(f.rounds, 'round')}, ${ended(f)}.`
    : `${f.outcome === 'won' ? 'Won' : 'Lost'} a fight${against(f)} in ${count(f.rounds, 'round')}, ${ended(f)}.`),
  kill: f => `Defeated ${f.monster}, a rank ${f.rank} ${f.mkind === 'normal' ? 'monster' : f.mkind}, with ${n(f.hpPct)}% HP left.`,
  solo: f => {
    const where = `a solo run in ${f.name} (rank ${f.rank})`;
    if (f.outcome === 'won') return `Won ${where} in ${count(f.rounds, 'round')}, at ${n(f.endPct)}% HP.`;
    if (f.outcome === 'stalled') return `Retreated from ${where} after ${count(f.rounds, 'round')}, at ${n(f.endPct)}% HP.`;
    return `Lost ${where} in ${count(f.rounds, 'round')} and ${AFTER_WORDS[f.life]}.`;
  },
  gate: f => `Cleared ${f.name}, a rank ${f.rank} gate${f.toBreak === null ? '' : `, ${count(f.toBreak, 'day')} before dungeon break`}.`,
  closed: f => `The personal gate ${f.name} (rank ${f.rank}) closed when its time ran out.`,
  quest: f => `${f.end === 'done' ? 'Completed' : 'Failed'} the ${QUEST_WORDS[f.qkind]} quest ${f.title}.`,
  daily: f => `Finished the day's daily quests, ${count(f.streak, 'day')} in a row.`,
  streakLost: f => `Lost a daily streak of ${count(f.streak, 'day')}.`,
  penaltyIssued: f => `Got the daily penalty for ${count(f.days, 'missed day')}.`,
  penaltyLifted: f => `The daily penalty ended after ${count(f.days, 'day')}.`,
  life: f => {
    switch (f.news) {
      case 'raised': return `Revived${HOW_WORDS[f.how]}.`;
      case 'died': return `Died${HOW_WORDS[f.how]}.`;
    }
  },
  level: f => `Reached level ${n(f.level)}.`,
  rank: f => `Became rank ${f.rank}.`,
  title: f => `Got the title ${f.name}.`,
  feat: f => `Earned the ${f.hidden ? 'hidden ' : ''}feat ${f.name}.`,
  given: f => `The GM gave the award ${f.name}.`,
  chapter: f => `Story: ${f.title}.${f.line ? ` ${f.line}` : ''}`,
  roll: f => `Rolled a natural ${n(f.natural)} on a check.`,
  coin: f => `Called the coin ${f.won ? 'right' : 'wrong'}.`,
  shop: f => `${f.act === 'buy' ? 'Bought' : 'Sold'} ${f.item} for ${n(f.price)} gold, with ${n(f.goldAfter)} gold left.`,
  rest: () => 'Took a rest.',
  used: f => `Used ${f.item}.`,
  shadow: f => `The shadow ${f.name} joined the army.`,
};
/** The sentence of fact `f`. */
export const factLine = (f: Fact): string => (FACT_LINES[f.kind] as (x: Fact) => string)(f);
/** When a kept fact happened, as a screen says it: its session once the GM has started one, else its day. */
export const factWhen = (f: Pick<Kept, 'session' | 'day'>): string => (f.session >= 1 ? `Session ${n(f.session)}` : f.day);

// ── the panel as data ──
/** The lifetime numbers a screen shows, in order, each a key of the tally with its label. */
export const NUMBERS: readonly (readonly [TallyKey, string])[] = [
  ['won', 'Fights won'], ['kills', 'Monsters defeated'], ['gates', 'Gates cleared'], ['died', 'Deaths'], ['feats', 'Feats'],
];
/** How many rows of each list the panel shows before "Show all". */
export const FIRST = { earned: 3, shown: 3, facts: 5 } as const;
export type ChronicleView = {
  readonly numbers: readonly { readonly label: string; readonly n: number }[];
  /** The feats earned, newest first: the name it was earned under, whether it was hidden until then, its description, when, and its reward's lines. */
  readonly earned: readonly { readonly key: string; readonly name: string; readonly hidden: boolean; readonly desc: string; readonly when: string; readonly gave: readonly string[] }[];
  /** The feats shown and not earned, the closest to done first: its name, its description and its progress line. */
  readonly shown: readonly { readonly key: string; readonly name: string; readonly desc: string; readonly progress: string }[];
  /** The kept facts, newest first. */
  readonly facts: readonly { readonly when: string; readonly line: string }[];
  /** The GM's switch is off: nothing counts toward a feat, and none is in progress. */
  readonly featsOff: boolean;
};
/**
 * Chronicle `c` as a screen reads it, against the feats that apply on this phone (`book`, feats.ts `featsFor`). An
 * earned feat reads by the name it was earned under; its description and what it gave come from the book, and are
 * empty for a feat the book no longer holds. Whether it was hidden: the book's rule, else its `feat` fact while the
 * chronicle still keeps it. A feat hidden and not earned is left out, and so is its count. `from`: the hunter's own
 * chronicle (`sheet`), or the cut a player's phone pushed (`push`), which carries no count of a feat in progress, so
 * none is listed: a count read as 0 there would be false.
 */
export function chronicleView(c: Chronicle, book: FeatBook, R: RewardRules & Pick<Rules, 'feats'>, from: 'sheet' | 'push' = 'sheet'): ChronicleView {
  const defOf = (key: string) => book.find(([k]) => k === key)?.[1];
  const earned = Object.entries(c.feats).flatMap(([key, st]) => (st.at === 'earned' ? [{ key, st }] : []))
    .sort((a, b) => (a.st.on < b.st.on ? 1 : a.st.on > b.st.on ? -1 : 0))
    .map(({ key, st }) => {
      const def = defOf(key);
      const hidden = def ? def.show.at === 'never' : c.facts.some(f => f.kind === 'feat' && f.key === key && f.hidden);
      return { key, name: st.name, hidden, desc: def?.desc ?? '', when: earnedLine(st), gave: def ? grantLines(R, def.rewards) : [] };
    });
  const shown = (from === 'push' ? [] : book).flatMap(([key, def], at) => {
    const st = c.feats[key] ?? startOf(def);
    return st.at === 'shown' ? [{ key, name: def.name, desc: def.desc, progress: progressLine(def, st), share: st.n / def.rule.reach, at }] : [];
  }).sort((a, b) => b.share - a.share || a.at - b.at).map(({ key, name, desc, progress }) => ({ key, name, desc, progress }));
  return {
    numbers: NUMBERS.map(([k, label]) => ({ label, n: c.tally[k] })),
    earned, shown,
    facts: [...c.facts].reverse().map(f => ({ when: factWhen(f), line: factLine(f) })),
    featsOff: !R.feats.on,
  };
}

// ── the words ──
/** What the "Show all" button names: each list that holds more rows than the panel shows first. */
const more = (v: ChronicleView): string[] => [
  v.earned.length > FIRST.earned ? count(v.earned.length, 'feat') : '',
  v.shown.length > FIRST.shown ? `${n(v.shown.length)} in progress` : '',
  v.facts.length > FIRST.facts ? count(v.facts.length, 'entry', 'entries') : '',
].filter(Boolean);
export const CHRONICLE_WORDS = {
  title: 'Chronicle',
  feats: 'Feats', shown: 'In progress', facts: 'What happened', hidden: 'Hidden',
  noFeats: 'No feats earned yet.',
  hiddenNote: 'Some feats stay hidden until earned.',
  featsOff: 'Feats are turned off. Nothing counts toward a feat until they are on again.',
  noFacts: 'Nothing yet. The System writes what this hunter does here.',
  /** The button's label while the panel is short, or '' when every list is shown whole. */
  showAll: (v: ChronicleView): string => { const m = more(v); return m.length ? `Show all: ${m.join(', ')}` : ''; },
  showLess: 'Show less',
  pushed: `From the player's phone: lifetime totals, ${PUSHED_FEATS} newest feats, and last ${PUSHED_FACTS} entries.`,
  close: 'Close',
} as const;
/** The GM board's line of a hunter's feats: how many it earned and the newest by name. */
export function boardLine(c: Pick<Chronicle, 'feats'>): string {
  const earned = Object.values(c.feats).flatMap(st => (st.at === 'earned' ? [st] : [])).sort((a, b) => (a.on < b.on ? 1 : a.on > b.on ? -1 : 0));
  const newest = earned[0];
  if (!newest) return `${CHRONICLE_WORDS.title}: no feats yet`;
  return earned.length === 1 ? `${CHRONICLE_WORDS.title}: 1 feat, ${newest.name}` : `${CHRONICLE_WORDS.title}: ${n(earned.length)} feats, newest ${newest.name}`;
}
/** The GM's switch for every feat, its words, and the session log's line when it moves. */
export const FEATS_SWITCH_WORDS = {
  label: 'Track feats', on: 'On', off: 'Off',
  hint: 'While this is off, no hunter at this table earns a feat and nothing counts toward one. Earned feats stay.',
  logTitle: 'Feats', logLine: (on: boolean): string => `Feats turned ${on ? 'on' : 'off'} for the table.`,
  workshopOff: 'Feats are turned off for the table. Turn them on in the GM view, under Rules editor.',
} as const;

// ── the GM's news of a feat a player earned (feature 1's notes 10.2, 17.15) ──
/** What a GM's phone has seen of the players' sheets: by sheet key, the keys of the feats each showed earned. Device memory (`feats-seen`), never in the save. */
export type FeatsSeen = Readonly<Record<string, readonly string[]>>;
/** A player's sheet as the news reads it: its key, its hunter's name, and its feats as its phone pushed them. */
export type SheetFeats = { readonly key: string; readonly name: string; readonly feats: Readonly<Record<string, FeatState>> };
/** One feat to tell the GM: the sheet, the feat's key and the line. */
export type FeatNews = { readonly key: string; readonly feat: string; readonly line: string };
/** "Mira earned the feat Thread's End.": the GM's toast and Table feed line. */
export const featNewsLine = (hunter: string, feat: string): string => `${hunter} earned the feat ${feat}.`;
const seenOf = (v: unknown): FeatsSeen => (v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.entries(v).filter(([, l]) => Array.isArray(l)).map(([k, l]) => [k, (l as unknown[]).filter((x): x is string => typeof x === 'string')]))
  : {});
/** The most sheets the memory holds, a bound for junk: a table's players over many rooms. */
export const SEEN_SHEETS_MAX = 100;
/**
 * The feats the players' sheets show earned that this phone has not seen, as news, and what it has seen after them.
 * A sheet the memory does not hold is seen for the first time: its earned feats are marked seen and none is told, so a
 * room with feats already earned is not told every one at once, and a memory that does not read is a first sight of
 * every sheet. A sheet missing from this poll keeps what was seen of it, so a player who drops out for a poll and earns a
 * feat is told when its sheet is back (SMX-gates-6.2); the memory holds the sheets in the room first, then the others
 * as they were, to `SEEN_SHEETS_MAX`. `seen` is the memory as stored, read here.
 */
export function featsSeen(seen: unknown, sheets: readonly SheetFeats[]): { readonly told: readonly FeatNews[]; readonly seen: FeatsSeen } {
  const was = seenOf(seen), told: FeatNews[] = [], next: Record<string, readonly string[]> = {};
  for (const s of sheets) {
    const earned = Object.entries(s.feats).flatMap(([k, st]) => (st.at === 'earned' ? [[k, st.name] as const] : []));
    const before = was[s.key];
    if (before) for (const [k, name] of earned) if (!before.includes(k)) told.push({ key: s.key, feat: k, line: featNewsLine(s.name, name) });
    next[s.key] = earned.map(([k]) => k);
  }
  for (const [k, l] of Object.entries(was)) if (!Object.hasOwn(next, k)) next[k] = l;
  return { told, seen: Object.fromEntries(Object.entries(next).slice(0, SEEN_SHEETS_MAX)) };
}

// ── per-hunter last-session recap (fun-100x U7 / F8) ──

/** Structured summary of what one hunter did during a single session, built strictly from typed chronicle facts. */
export type HunterRecap = {
  readonly session: number;
  readonly fights: number;
  readonly fightsWon: number;
  readonly soloRuns: number;
  readonly soloWon: number;
  readonly gates: readonly string[];
  readonly bosses: number;
  readonly kills: number;
  readonly levels: readonly number[];
  readonly feats: readonly string[];
  readonly questsDone: number;
  readonly falls: number;
  readonly titles: readonly string[];
  readonly shadows: readonly string[];
  /** At most 5 plain summary lines for the Welcome back banner and recap cards. */
  readonly lines: readonly string[];
};

/** Maximum summary lines shown per hunter in a Last session recap. */
export const RECAP_LINES_MAX = 5;

const unique = (items: readonly string[]): string[] => {
  const out: string[] = [];
  for (const s of items) if (s && !out.includes(s)) out.push(s);
  return out;
};

/**
 * Pure per-hunter summary of session `session` from kept chronicle facts (never reads `Save.log`).
 * Counts falls without double-counting fight deaths recorded in both `fight.downs` and `life` facts.
 */
export function recapOf(chronicle: Pick<Chronicle, 'facts'>, session: number): HunterRecap {
  const facts = chronicle.facts.filter(f => f.session === session);
  let fights = 0, fightsWon = 0, soloRuns = 0, soloWon = 0, bosses = 0, kills = 0, questsDone = 0;
  let fightDowns = 0, fightLifeDeaths = 0, otherDeaths = 0;
  const gatesRaw: string[] = [];
  const levels: number[] = [];
  const featsRaw: string[] = [];
  const titlesRaw: string[] = [];
  const shadowsRaw: string[] = [];

  for (const f of facts) {
    switch (f.kind) {
      case 'fight':
        fights++;
        if (f.outcome === 'won') fightsWon++;
        bosses += f.bosses;
        kills += f.kills;
        fightDowns += f.downs;
        break;
      case 'solo':
        soloRuns++;
        if (f.outcome === 'won') soloWon++;
        break;
      case 'gate':
        if (f.name) gatesRaw.push(f.name);
        break;
      case 'level':
        levels.push(f.level);
        break;
      case 'feat':
        if (f.name) featsRaw.push(f.name);
        break;
      case 'quest':
        if (f.end === 'done') questsDone++;
        break;
      case 'life':
        if (f.news === 'died') {
          if (f.how === 'fight') fightLifeDeaths++;
          else otherDeaths++;
        }
        break;
      case 'title':
        if (f.name) titlesRaw.push(f.name);
        break;
      case 'shadow':
        if (f.name) shadowsRaw.push(f.name);
        break;
      default:
        break;
    }
  }

  const gates = unique(gatesRaw);
  const feats = unique(featsRaw);
  const titles = unique(titlesRaw);
  const shadows = unique(shadowsRaw);
  const falls = Math.max(fightDowns, fightLifeDeaths) + otherDeaths;

  const lines: string[] = [];
  if (gates.length === 1) lines.push(`Cleared ${gates[0]}.`);
  else if (gates.length === 2) lines.push(`Cleared ${gates[0]} and ${gates[1]}.`);
  else if (gates.length > 2) lines.push(`Cleared ${n(gates.length)} gates (${gates[0]}, ${gates[1]}, and ${n(gates.length - 2)} more).`);

  if (fights > 0) {
    const bossPart = bosses > 0 ? ` and defeated ${count(bosses, 'boss', 'bosses')}` : '';
    if (fights === 1 && fightsWon === 1) lines.push(`Won 1 fight${bossPart}.`);
    else if (fights > 1 && fightsWon === fights) lines.push(`Won ${count(fights, 'fight')}${bossPart}.`);
    else lines.push(`Fought ${count(fights, 'fight')} (${n(fightsWon)} won)${bossPart}.`);
  }

  if (levels.length > 0) {
    const top = Math.max(...levels);
    lines.push(levels.length === 1 ? `Reached level ${n(top)}.` : `Reached level ${n(top)} (+${count(levels.length, 'level')}).`);
  }

  if (feats.length === 1) lines.push(`Earned the feat ${feats[0]}.`);
  else if (feats.length === 2) lines.push(`Earned 2 feats: ${feats[0]} and ${feats[1]}.`);
  else if (feats.length > 2) lines.push(`Earned ${n(feats.length)} feats (${feats[0]}, ${feats[1]}, and ${n(feats.length - 2)} more).`);

  if (falls > 0) lines.push(falls === 1 ? 'Fell once.' : `Fell ${n(falls)} times.`);
  if (soloRuns > 0 && lines.length < RECAP_LINES_MAX) lines.push(`Completed ${count(soloRuns, 'solo run')} (${n(soloWon)} won).`);
  if (titles.length > 0 && lines.length < RECAP_LINES_MAX) lines.push(titles.length === 1 ? `Earned the title ${titles[0]}.` : `Earned ${count(titles.length, 'title')}.`);
  if (shadows.length > 0 && lines.length < RECAP_LINES_MAX) lines.push(`Added ${count(shadows.length, 'shadow')} to your army.`);
  if (questsDone > 0 && lines.length < RECAP_LINES_MAX) lines.push(`Completed ${count(questsDone, 'quest')}.`);

  return {
    session,
    fights,
    fightsWon,
    soloRuns,
    soloWon,
    gates,
    bosses,
    kills,
    levels,
    feats,
    questsDone,
    falls,
    titles,
    shadows,
    lines: lines.slice(0, RECAP_LINES_MAX),
  };
}

/** Highest session number (`>= 1`) with kept facts in `chronicle`, or null if none. */
export function lastSessionOf(chronicle: Pick<Chronicle, 'facts'>): number | null {
  let max = 0;
  for (const f of chronicle.facts) if (f.session > max) max = f.session;
  return max >= 1 ? max : null;
}

/** Latest `DayKey` among facts of `session` in `chronicle`, or null if none. */
export function lastSessionDay(chronicle: Pick<Chronicle, 'facts'>, session: number): DayKey | null {
  let latest: DayKey | null = null;
  for (const f of chronicle.facts) {
    if (f.session !== session) continue;
    if (latest === null || f.day > latest) latest = f.day;
  }
  return latest;
}

/** Labels for the automatic per-hunter Last session lines on the Welcome back banner. */
export const LAST_SESSION_WORDS = {
  heading: (session: number): string => (session >= 1 ? `Last session (Session ${n(session)})` : 'Last session'),
  welcomeTitle: (name?: string): string => (name ? `Welcome back, ${name}.` : 'Welcome back.'),
} as const;

/** Device-local memory (`store.device('last-session-seen')`) mapping hunter id to last dismissed recap session number. */
export type LastSessionSeen = Readonly<Record<string, number>>;
const LAST_SEEN_MAX = 50;

/** Parses device memory for dismissed Last session banners. */
export function parseLastSessionSeen(raw: unknown): LastSessionSeen {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(-LAST_SEEN_MAX)) {
    if (k.length > 0 && k.length <= 80 && typeof v === 'number' && Number.isFinite(v) && Number.isInteger(v) && v >= 1) {
      out[k] = v;
    }
  }
  return out;
}

/** Marks `session` as seen for `hunterId` in device memory, keeping the highest seen session per hunter. */
export function markLastSessionSeen(seen: LastSessionSeen, hunterId: string, session: number): LastSessionSeen {
  if (!hunterId || session < 1) return seen;
  const prev = seen[hunterId] ?? 0;
  const next = Math.max(prev, Math.trunc(session));
  const rest = Object.entries(seen).filter(([k]) => k !== hunterId);
  return Object.fromEntries([...rest, [hunterId, next] as const].slice(-LAST_SEEN_MAX));
}

/** Last session lines to display on the Welcome back banner for hunter `h`, or null when none apply. */
export type LastSessionBanner = {
  readonly session: number;
  readonly heading: string;
  readonly lines: readonly string[];
};

/**
 * Decides whether the Welcome back banner shows automatic Last session lines for `h`.
 * - With `force: true` (a return-after-days-away penalty banner is already showing): includes `h`'s last played
 *   session recap whenever facts exist for a session `>= 1`.
 * - Without `force`: shows once per returning session when `h` has facts in `session >= 1` and:
 *   - seated in a room (`seated: true`) or the session count is known (`roomSession !== null`, including a single-phone
 *     GM table): either `roomSession` is known and newer (`roomSession > session`), or at least 2 calendar days passed
 *     since that session's last fact (avoiding false mid-night triggers past the reset hour, including before the first
 *     room poll lands when `roomSession` is null);
 *   - neither seated nor session-known (`seated: false` and `roomSession === null`): today's day key is after that
 *     session's latest fact day.
 */
export function lastSessionBannerFor(
  h: { readonly id: string; readonly chronicle: Pick<Chronicle, 'facts'> },
  opts: {
    readonly today: DayKey;
    readonly seated: boolean;
    readonly roomSession: number | null;
    readonly seen: LastSessionSeen;
    readonly force?: boolean;
  },
): LastSessionBanner | null {
  const session = lastSessionOf(h.chronicle);
  if (session === null) return null;
  const recap = recapOf(h.chronicle, session);
  if (recap.lines.length === 0) return null;
  if (!opts.force) {
    if ((opts.seen[h.id] ?? 0) >= session) return null;
    const factDay = lastSessionDay(h.chronicle, session);
    const newerSession = opts.roomSession !== null && opts.roomSession > session;
    const returned = opts.seated || opts.roomSession !== null
      ? newerSession || (factDay !== null && dayGap(factDay, opts.today) >= 2)
      : factDay !== null && opts.today > factDay;
    if (!returned) return null;
  }
  return { session, heading: LAST_SESSION_WORDS.heading(session), lines: recap.lines };
}
