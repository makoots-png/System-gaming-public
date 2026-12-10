import { describe, expect, test } from 'bun:test';
import { CARD_BOUNDS, parseWireCard, shownText } from '../src/core/card.ts';
import { parseDayKey } from '../src/core/day.ts';
import { FIGHT_STARTED_TITLE, sessionStartedTitle } from '../src/core/gates/world.ts';
import { PUSHED_FACTS } from '../src/core/hunter/chronicle.ts';
import {
  LAST_SESSION_WORDS,
  RECAP_LINES_MAX,
  lastSessionBannerFor,
  lastSessionDay,
  lastSessionOf,
  markLastSessionSeen,
  parseLastSessionSeen,
  recapOf,
} from '../src/core/hunter/chronicle-view.ts';
import type { Fact, Kept } from '../src/core/hunter/facts.ts';
import { parseCardId, parseDeviceId, sheetKeyOf } from '../src/core/ids.ts';
import {
  JOURNAL_MAX,
  compactJournal,
  journalTakeBack,
  newJournalEntry,
  parseJournal,
  pinnedRecap,
} from '../src/core/journal.ts';
import {
  NIGHT_WORDS,
  nightEnded,
  nightEndedLog,
  nightOf,
  nightRecapCard,
  nightRecapDraft,
  nightReportText,
} from '../src/core/night.ts';
import { RULES } from '../src/core/rules.ts';
import { makeHunter, newSave } from '../src/core/save.ts';
import type { Save } from '../src/core/save.ts';
import { told } from '../src/core/session-log.ts';

const GM_DEV = parseDeviceId('d-gm01')!;
const MIRA_DEV = parseDeviceId('d-mira1')!;
const KAI_DEV = parseDeviceId('d-kai2')!;
const TEO_DEV = parseDeviceId('d-teo3')!;
const DAY1 = parseDayKey('2026-12-04')!;
const DAY1_NEXT = parseDayKey('2026-12-05')!;
const DAY2 = parseDayKey('2026-12-11')!;
const AT_BEFORE = '2026-12-03T18:00:00.000Z';
const AT_START = '2026-12-04T19:00:00.000Z';
const AT_FIGHT1_START = '2026-12-04T19:08:00.000Z';
const AT_FIGHT1_END = '2026-12-04T19:22:00.000Z';
const AT_FIGHT2_END = '2026-12-04T19:50:00.000Z';
const cid = (s: string) => parseCardId(s)!;

const kept = (fact: Fact, session: number, at = AT_FIGHT1_END, day = DAY1): Kept => ({ ...fact, at, day, session });

const fightFact = (overrides: Partial<Extract<Fact, { kind: 'fight' }>> = {}): Extract<Fact, { kind: 'fight' }> => ({
  kind: 'fight',
  outcome: 'won',
  rounds: 4,
  up: true,
  downs: 0,
  low: 55,
  endPct: 70,
  exactOne: false,
  struck: 3,
  hits: 5,
  crits: 1,
  critRun: 1,
  avoided: 1,
  dealt: 48,
  taken: 18,
  healed: 0,
  hexes: 0,
  kills: 2,
  bosses: 1,
  turnKills: 1,
  items: 0,
  allies: 1,
  alliesDown: 0,
  sideUp: 2,
  foes: 3,
  foeTop: 0,
  bossTop: 0,
  gate: 'Tidewall Cannery Gate',
  names: 'Brine Goblin ×2, Goblin Chief',
  ...overrides,
});

function makeBaseSave(session = 1): Save {
  const base = newSave(GM_DEV);
  const { hunter: seed, seq } = makeHunter(base, 'Seed Hunter', RULES, new Date(AT_START));
  return {
    ...base,
    seq,
    world: { ...base.world, day: 2, session },
    hunters: [{ ...seed, seed: true }],
  };
}

describe('card session field and Journal pinning (R5)', () => {
  test('parseWireCard accepts valid integer session and refuses malformed session values', () => {
    const valid = parseWireCard({
      id: 'c-recap1',
      kind: 'window',
      skin: 'system',
      title: 'Session 3 recap',
      session: 3,
      private: false,
      sealed: false,
      body: '',
      lines: ['Cleared Goblin Den.'],
    });
    expect(valid).not.toBeNull();
    expect(valid!.session).toBe(3);

    const zero = parseWireCard({
      id: 'c-recap0',
      kind: 'window',
      skin: 'system',
      title: 'Night recap',
      session: 0,
      private: false,
      sealed: false,
      body: 'Wrap up.',
      lines: [],
    });
    expect(zero).not.toBeNull();
    expect(zero!.session).toBe(0);

    for (const bad of [-1, 1.5, '3', null, true, Number.NaN, CARD_BOUNDS.sessionMax + 1]) {
      const parsed = parseWireCard({
        id: 'c-bad',
        kind: 'window',
        skin: 'system',
        title: 'Bad recap',
        session: bad,
        private: false,
        sealed: false,
        body: 'Body.',
        lines: [],
      });
      expect(parsed).toBeNull();
    }
  });

  test('pinnedRecap picks highest live session card, breaks ties to latest, ignores gone cards, and survives compaction', () => {
    const mk = (id: string, session?: number, title = `Card ${id}`) =>
      newJournalEntry({
        id: cid(id),
        kind: 'window',
        skin: 'system',
        title: shownText(title),
        ...(session !== undefined ? { session } : {}),
        private: false,
        sealed: false,
        body: shownText('Recap line.'),
        lines: [],
      }, AT_FIGHT1_END);

    const s1 = mk('c-s1', 1, 'Session 1 recap');
    const s2a = mk('c-s2a', 2, 'Session 2 draft');
    const s2b = mk('c-s2b', 2, 'Session 2 final');
    const plain = mk('c-plain');

    expect(pinnedRecap([plain])).toBeNull();
    expect(pinnedRecap([s1, plain])?.id).toBe(cid('c-s1'));
    expect(pinnedRecap([s1, s2a, s2b])?.id).toBe(cid('c-s2b'));

    const h = { journal: [s1, s2b] };
    const afterGone = journalTakeBack(h, cid('c-s2b'), AT_FIGHT2_END);
    expect(pinnedRecap(afterGone.journal)?.id).toBe(cid('c-s1'));

    const repaired = parseJournal(JSON.parse(JSON.stringify([s1, s2b])));
    expect(repaired.map(e => e.session)).toEqual([1, 2]);
    const flood = [s1, ...Array.from({ length: JOURNAL_MAX + 5 }, (_, i) => mk(`c-f${i}`))];
    const compacted = compactJournal(flood);
    expect(compacted.some(e => e.id === cid('c-s1'))).toBe(true);
  });
});

describe('recapOf and automatic Last session Welcome back banner (F8)', () => {
  test('builds 3 to 5 plain lines from typed facts and never double-counts fight deaths', () => {
    const chronicle = {
      facts: [
        kept({ kind: 'gate', name: 'Tidewall Cannery Gate', rank: 'E', above: 0, toBreak: 2 }, 2),
        kept(fightFact({ downs: 1, bosses: 1 }), 2),
        kept({ kind: 'life', news: 'died', how: 'fight' }, 2),
        kept({ kind: 'level', level: 2 }, 2),
        kept({ kind: 'feat', key: 'first-blood', name: 'First Blood', hidden: false }, 2),
        kept({ kind: 'gate', name: 'Old Gate', rank: 'E', above: 0, toBreak: 1 }, 1),
      ],
    };

    const r = recapOf(chronicle, 2);
    expect(r.session).toBe(2);
    expect(r.gates).toEqual(['Tidewall Cannery Gate']);
    expect(r.fights).toBe(1);
    expect(r.fightsWon).toBe(1);
    expect(r.bosses).toBe(1);
    expect(r.levels).toEqual([2]);
    expect(r.feats).toEqual(['First Blood']);
    expect(r.falls).toBe(1);
    expect(r.lines.length).toBeLessThanOrEqual(RECAP_LINES_MAX);
    expect(r.lines).toEqual([
      'Cleared Tidewall Cannery Gate.',
      'Won 1 fight and defeated 1 boss.',
      'Reached level 2.',
      'Earned the feat First Blood.',
      'Fell once.',
    ]);

    const multiFall = recapOf({
      facts: [
        kept(fightFact({ downs: 2, bosses: 0 }), 3),
        kept({ kind: 'life', news: 'died', how: 'fight' }, 3),
        kept({ kind: 'life', news: 'died', how: 'hand' }, 3),
      ],
    }, 3);
    expect(multiFall.falls).toBe(3);
    expect(multiFall.lines).toContain('Fell 3 times.');
  });

  test('lastSessionBannerFor avoids false triggers past midnight in a room (even before first poll), shows on newer session or 2+ days away, and persists dismissal', () => {
    const h = {
      id: 'h1',
      chronicle: {
        facts: [kept(fightFact({ bosses: 0 }), 2, AT_FIGHT1_END, DAY1)],
      },
    };
    expect(lastSessionOf(h.chronicle)).toBe(2);
    expect(lastSessionDay(h.chronicle, 2)).toBe(DAY1);

    // Same day, same session: stays quiet while playing
    expect(lastSessionBannerFor(h, { today: DAY1, seated: true, roomSession: 2, seen: {} })).toBeNull();
    // Playing past midnight in the same room session (dayGap = 1): stays quiet
    expect(lastSessionBannerFor(h, { today: DAY1_NEXT, seated: true, roomSession: 2, seen: {} })).toBeNull();
    // Seated with room session not yet polled (roomSession: null), dayGap = 1: uses 2-day rule only, so stays quiet
    expect(lastSessionBannerFor(h, { today: DAY1_NEXT, seated: true, roomSession: null, seen: {} })).toBeNull();
    // Single-phone GM table (seated: false) with known session 2 playing past midnight (dayGap = 1): uses 2-day rule, stays quiet
    expect(lastSessionBannerFor(h, { today: DAY1_NEXT, seated: false, roomSession: 2, seen: {} })).toBeNull();
    // Seated with room session unknown, dayGap >= 2: shows automatically
    expect(lastSessionBannerFor(h, { today: DAY2, seated: true, roomSession: null, seen: {} })?.lines).toEqual(['Won 1 fight.']);
    // Not seated (offline): next day shows automatically
    expect(lastSessionBannerFor(h, { today: DAY1_NEXT, seated: false, roomSession: null, seen: {} })?.lines).toEqual(['Won 1 fight.']);

    // Returning in a room 2+ days later (e.g. next week before GM starts Session 3): shows automatically
    const onLaterDay = lastSessionBannerFor(h, { today: DAY2, seated: true, roomSession: 2, seen: {} });
    expect(onLaterDay).not.toBeNull();
    expect(onLaterDay!.heading).toBe(LAST_SESSION_WORDS.heading(2));
    expect(onLaterDay!.lines).toEqual(['Won 1 fight.']);

    // Newer room session on the same day: shows automatically
    const onNewSession = lastSessionBannerFor(h, { today: DAY1, seated: true, roomSession: 3, seen: {} });
    expect(onNewSession?.session).toBe(2);

    // Dismissing marks session 2 seen in device memory
    const seen = parseLastSessionSeen(markLastSessionSeen({}, 'h1', 2));
    expect(lastSessionBannerFor(h, { today: DAY2, seated: true, roomSession: 3, seen })).toBeNull();

    // Penalty return banner (`force: true`) still attaches the hunter's last session recap
    const forced = lastSessionBannerFor(h, { today: DAY2, seated: true, roomSession: 3, seen, force: true });
    expect(forced?.heading).toBe('Last session (Session 2)');
    expect(forced?.lines).toEqual(['Won 1 fight.']);
  });
});

describe('nightOf, recap card, copyable night report, and nightEnded (F24, F25, R5)', () => {
  test('deduplicates shared fights, checks presence since session start, excludes GM log and private notes, and measures minutes to first fight', () => {
    let save = makeBaseSave(1);
    save = told(save, { at: AT_START, cap: 50 }, { kind: 'system', hunterId: null, title: sessionStartedTitle(1), text: 'A backup was saved. World day 2.' });
    save = told(save, { at: AT_FIGHT1_START, cap: 50 }, { kind: 'gate', hunterId: null, title: FIGHT_STARTED_TITLE, text: 'Fighting inside "Tidewall Cannery Gate" (E-rank).' });
    save = told(save, { at: AT_FIGHT1_END, cap: 50 }, { kind: 'system', hunterId: null, title: 'GM Fudge', text: 'SECRET_GM_LOG_TEXT fudge +5 on Mira' });

    const miraBase = makeHunter(newSave(MIRA_DEV), 'Mira', RULES, new Date(AT_START)).hunter;
    const kaiBase = makeHunter(newSave(KAI_DEV), 'Kai', RULES, new Date(AT_START)).hunter;
    const teoBase = makeHunter(newSave(TEO_DEV), 'Teo', RULES, new Date(AT_BEFORE)).hunter;

    const mira = {
      ...miraBase,
      level: 2,
      notes: 'PRIVATE_PLAYER_SECRET_DIARY',
      chronicle: {
        ...miraBase.chronicle,
        facts: [
          kept(fightFact({ bosses: 1, downs: 0 }), 1, AT_FIGHT1_END),
          kept({ kind: 'gate', name: 'Tidewall Cannery Gate', rank: 'E', above: 0, toBreak: 2 }, 1, AT_FIGHT1_END),
          kept({ kind: 'level', level: 2 }, 1, AT_FIGHT1_END),
          kept({ kind: 'feat', key: 'first-blood', name: 'First Blood', hidden: false }, 1, AT_FIGHT1_END),
        ],
      },
    };
    const kai = {
      ...kaiBase,
      level: 2,
      notes: 'KAI_PRIVATE_BACKSTORY',
      chronicle: {
        ...kaiBase.chronicle,
        facts: [
          kept(fightFact({ bosses: 0, downs: 1 }), 1, AT_FIGHT1_END),
          kept(fightFact({ outcome: 'lost', rounds: 3, gate: 'Pier Alley', names: 'Harpoon Skirmisher', bosses: 0, downs: 1 }), 1, AT_FIGHT2_END),
          kept({ kind: 'level', level: 2 }, 1, AT_FIGHT1_END),
        ],
      },
    };

    // Teo is seated in the room, has NO Session 1 facts, and both at and polledAt are before Session 1 start -> NOT in attendees
    const sheets = [
      { key: sheetKeyOf(MIRA_DEV, mira.id), at: AT_FIGHT1_END, polledAt: AT_FIGHT1_END, data: mira },
      { key: sheetKeyOf(KAI_DEV, kai.id), at: AT_FIGHT2_END, polledAt: AT_FIGHT2_END, data: kai },
      { key: sheetKeyOf(TEO_DEV, teoBase.id), at: AT_BEFORE, polledAt: AT_BEFORE, data: teoBase },
    ];

    // Add a non-seed GM-local sample hunter with 0 facts in Session 1 (must NOT appear in Who came)
    const sample = makeHunter(save, 'Dolan Kestrel', RULES, new Date(AT_START));
    save = { ...save, seq: sample.seq, hunters: [...save.hunters, { ...sample.hunter, level: 2 }] };

    const summary = nightOf(save, 1, { sheets, R: RULES, nowIso: AT_FIGHT2_END });
    expect(summary.attendees).toEqual(['Mira', 'Kai']);
    expect(summary.cut).toEqual([]);
    expect(summary.fights).toBe(2);
    expect(summary.fightsWon).toBe(1);
    expect(summary.gatesCleared).toEqual(['Tidewall Cannery Gate']);
    expect(summary.bossesDefeated).toBe(1);
    expect(summary.falls).toBe(2);
    expect(summary.levelsGained).toBe(2);
    expect(summary.featsEarned).toEqual([{ hunter: 'Mira', feat: 'First Blood' }]);
    expect(summary.minutesToFirstFight).toBe(8);
    expect(summary.date).toBe('2026-12-04');

    // If Teo polled at or after startAt with 0 session facts (roleplay night), Teo IS in attendees
    const teoPresent = nightOf(save, 1, {
      sheets: [
        ...sheets.slice(0, 2),
        { key: sheetKeyOf(TEO_DEV, teoBase.id), at: AT_BEFORE, polledAt: AT_FIGHT1_END, data: teoBase },
      ],
      R: RULES,
      nowIso: AT_FIGHT2_END,
    });
    expect(teoPresent.attendees).toEqual(['Mira', 'Kai', 'Teo']);

    // When startAt is unknown (no Session N began log line), presence uses facts only
    const noStartSave = { ...save, log: [] };
    const noStartSummary = nightOf(noStartSave, 1, {
      sheets: [
        ...sheets.slice(0, 2),
        { key: sheetKeyOf(TEO_DEV, teoBase.id), at: AT_FIGHT1_END, polledAt: AT_FIGHT1_END, data: teoBase },
      ],
      R: RULES,
      nowIso: AT_FIGHT2_END,
    });
    expect(noStartSummary.attendees).toEqual(['Mira', 'Kai']);

    // Recap card passes parseWireCard, carries session=1, and contains ZERO GM log or private player text
    const card = nightRecapCard(summary, { id: cid('c-night1'), note: 'Pick up at the pier.' });
    const parsed = parseWireCard(JSON.parse(JSON.stringify(card)));
    expect(parsed).not.toBeNull();
    expect(parsed!.session).toBe(1);
    expect(parsed!.kind).toBe('window');
    expect(parsed!.private).toBe(false);
    expect(parsed!.sealed).toBe(false);
    const cardJson = JSON.stringify(parsed);
    expect(cardJson).toContain('Session 1 recap');
    expect(cardJson).toContain('Tidewall Cannery Gate');
    expect(cardJson).toContain('Pick up at the pier.');
    expect(cardJson).not.toContain('SECRET_GM_LOG_TEXT');
    expect(cardJson).not.toContain('PRIVATE_PLAYER_SECRET_DIARY');
    expect(cardJson).not.toContain('KAI_PRIVATE_BACKSTORY');

    // Copyable night report includes all metrics and zero GM log or private player text
    const report = nightReportText(summary);
    expect(report).toContain('Session 1 night report (2026-12-04)');
    expect(report).toContain('World day: 2');
    expect(report).toContain('Who came (2): Mira, Kai');
    expect(report).toContain('Fights: 2 (1 won)');
    expect(report).toContain('Gates cleared: Tidewall Cannery Gate');
    expect(report).toContain('Bosses defeated: 1');
    expect(report).toContain('Falls: 2');
    expect(report).toContain('Levels gained: 2 (Mira to level 2, Kai to level 2)');
    expect(report).toContain('Feats earned: 1 (Mira: First Blood)');
    expect(report).toContain('Minutes from session start to first fight: 8');
    expect(report).not.toContain('Partial totals');
    expect(report).not.toContain('SECRET_GM_LOG_TEXT');
    expect(report).not.toContain('PRIVATE_PLAYER_SECRET_DIARY');
    expect(report).not.toContain('KAI_PRIVATE_BACKSTORY');

    // Voice discipline check on draft lines and report: no em dashes, semicolons, or exclamation marks
    const draft = nightRecapDraft(summary);
    for (const line of [...draft.lines, report]) {
      expect(line).not.toMatch(/[—–;!]/);
    }
  });

  test('marks a remote sheet with PUSHED_FACTS (8) facts all in the session as cut, names them in the report, and avoids exact counts in recap', () => {
    let save = makeBaseSave(2);
    // Start line is UTC next day (evening game west of UTC), while facts carry local day 2026-12-04 (note d)
    save = told(save, { at: '2026-12-05T02:00:00.000Z', cap: 50 }, { kind: 'system', hunterId: null, title: sessionStartedTitle(2), text: 'A backup was saved. World day 3.' });

    const miraBase = makeHunter(newSave(MIRA_DEV), 'Mira', RULES, new Date(AT_START)).hunter;
    const eightFacts: Kept[] = Array.from({ length: PUSHED_FACTS }, (_, i) =>
      kept(
        fightFact({
          outcome: i < 5 ? 'won' : 'lost',
          rounds: 2 + i,
          bosses: i === 0 ? 1 : 0,
          downs: i === 1 ? 1 : 0,
          names: `Goblin Wave ${i + 1}`,
        }),
        2,
        `2026-12-05T02:${String(10 + i * 5).padStart(2, '0')}:00.000Z`,
        DAY1,
      ),
    );
    const miraCut = {
      ...miraBase,
      chronicle: { ...miraBase.chronicle, facts: eightFacts },
    };

    const summary = nightOf(save, 2, {
      sheets: [{ key: sheetKeyOf(MIRA_DEV, miraCut.id), at: '2026-12-05T02:55:00.000Z', polledAt: '2026-12-05T02:55:00.000Z', data: miraCut }],
      R: RULES,
    });

    expect(summary.cut).toEqual(['Mira']);
    // Report date prefers the facts' local day key (2026-12-04) over UTC startAt (2026-12-05)
    expect(summary.date).toBe('2026-12-04');

    const report = nightReportText(summary);
    expect(report).toContain('Session 2 night report (2026-12-04)');
    expect(report).toContain(NIGHT_WORDS.cutReport(['Mira']));

    const draft = nightRecapDraft(summary);
    const fightsLine = draft.lines.find(l => l.startsWith('Fights:'));
    const fallsLine = draft.lines.find(l => l.startsWith('Falls:'));
    const miraLine = draft.lines.find(l => l.startsWith('Mira:'));
    expect(fightsLine).toBe('Fights: at least 8 (at least 5 won), at least 1 boss defeated.');
    expect(fallsLine).toBe('Falls: at least 1.');
    expect(miraLine).toContain('Fought at least 8 fights (at least 5 won)');
    expect(miraLine).toContain('fell at least once');
    for (const line of [...draft.lines, report, NIGHT_WORDS.cutNotice(summary.cut)]) {
      expect(line).not.toMatch(/[—–;!]/);
    }

    // When the oldest of 8 pushed facts is from an earlier session, session 2 is NOT cut
    const uncutFacts: Kept[] = [
      kept(fightFact({ names: 'Old Fight' }), 1, AT_BEFORE, DAY1),
      ...eightFacts.slice(1),
    ];
    const uncutSummary = nightOf(save, 2, {
      sheets: [{ key: sheetKeyOf(MIRA_DEV, miraCut.id), at: '2026-12-05T02:55:00.000Z', polledAt: '2026-12-05T02:55:00.000Z', data: { ...miraBase, chronicle: { ...miraBase.chronicle, facts: uncutFacts } } }],
      R: RULES,
    });
    expect(uncutSummary.cut).toEqual([]);
  });

  test('empty session produces a valid parseable recap card and clean nightEnded atomic write', () => {
    const save = makeBaseSave(0);
    const summary = nightOf(save, 0, { R: RULES, nowIso: AT_START });
    expect(summary.session).toBe(0);
    expect(summary.fights).toBe(0);
    expect(summary.minutesToFirstFight).toBeNull();

    const card = nightRecapCard(summary, { id: cid('c-empty0') });
    const parsed = parseWireCard(JSON.parse(JSON.stringify(card)));
    expect(parsed).not.toBeNull();
    expect(parsed!.session).toBe(0);
    expect('body' in parsed! && parsed!.body).toBe(shownText(NIGHT_WORDS.emptyRecapBody));

    const localId = save.hunters[0]!.id;
    const after = nightEnded(save, {
      card,
      localHunterIds: [localId],
      roomAt: AT_START,
      summary,
      backup: true,
      stamp: { at: AT_START, cap: 50 },
    });
    expect(pinnedRecap(after.hunters[0]!.journal)?.id).toBe(cid('c-empty0'));
    expect(after.log[0]!.title).toBe(nightEndedLog(summary, true).title);
    expect(after.log[0]!.text).toContain('A backup was saved.');

    // Resend update in the same modal (`logEnd: false`) updates the card in place without adding a second log entry
    const updatedCard = nightRecapCard(summary, { id: cid('c-empty0'), note: 'Updated note.' });
    const afterUpdate = nightEnded(after, {
      card: updatedCard,
      localHunterIds: [localId],
      roomAt: AT_FIGHT1_END,
      summary,
      backup: true,
      stamp: { at: AT_FIGHT1_END, cap: 50 },
      logEnd: false,
    });
    expect(afterUpdate.log.length).toBe(after.log.length);
    expect(afterUpdate.hunters[0]!.journal.length).toBe(1);
    expect(afterUpdate.hunters[0]!.journal[0]!.body).toBe(shownText('Updated note.'));
  });
});
