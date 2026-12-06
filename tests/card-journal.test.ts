import { describe, expect, test } from 'bun:test';
import { buildApp } from '../scripts/build.ts';
import { handler } from '../server.ts';
import {
  CARD_BOUNDS,
  CARD_WIRE_MAX,
  FEED_MAX,
  cardWireBytes,
  parseFeedReceipt,
  parseWireCard,
  shownText,
} from '../src/core/card.ts';
import type { WireCard } from '../src/core/card.ts';
import { cueToWireCard, keptText } from '../src/core/cue.ts';
import type { Cue } from '../src/core/cue.ts';
import { parseDayKey } from '../src/core/day.ts';
import { statusKey } from '../src/core/combat/effect-ops.ts';
import { parseCardId, parseDeviceId, parseEventId, parseFactKey, parseRoomCode, saveId, sheetKeyOf } from '../src/core/ids.ts';
import {
  JOURNAL_MAX,
  cardStep,
  compactJournal,
  feedOf,
  journalLandCard,
  journalOpenCard,
  journalReadCard,
  journalTakeBack,
  liveJournal,
  newJournalEntry,
  parseJournal,
  unreadJournalCount,
  withoutJournal,
} from '../src/core/journal.ts';
import { ledgerHooksOf } from '../src/core/ledger-hooks.ts';
import { session1Strip } from '../src/core/ledger-strip.ts';
import { parseEvent, parseSheet, servedTo, sheetFor } from '../src/core/protocol.ts';
import type { RoomEvent, StoredEvent } from '../src/core/protocol.ts';
import { newRewards } from '../src/core/rewards.ts';
import { RULES } from '../src/core/rules.ts';
import { makeHunter, newSave, parseSaveValue } from '../src/core/save.ts';
import type { Save } from '../src/core/save.ts';
import {
  markSentCardGone,
  markSentCardOpened,
  recordSentCard,
  recordSentLandings,
  sentLandingCount,
  sentLandingLine,
  stampSentCards,
} from '../src/core/sent-cards.ts';
import { applyRoomEvent, landAll } from '../src/edge/room-events.ts';
import type { ApplyDeps } from '../src/edge/room-events.ts';
import { appliedOnce } from '../src/core/applied.ts';
import { isRefused, refuse, TOLD } from '../src/core/save-step.ts';

const { build } = await buildApp();

const AT1 = '2026-12-03T12:00:00.000Z';
const AT2 = '2026-12-03T12:01:00.000Z';
const AT3 = '2026-12-03T12:02:00.000Z';
const TODAY = parseDayKey('2026-12-03')!;
const ROOM = parseRoomCode('ABCD23')!;
const GM_DEV = parseDeviceId('d-gm01')!;
const MIRA_DEV = parseDeviceId('d-mira1')!;
const KAI_DEV = parseDeviceId('d-kai2')!;
const MIRA_KEY = sheetKeyOf(MIRA_DEV, saveId('h', 1));
const KAI_KEY = sheetKeyOf(KAI_DEV, saveId('h', 1));
const cid = (s: string) => parseCardId(s)!;
const eid = (s: string) => parseEventId(s)!;
const fk = (s: string) => parseFactKey(s)!;

const token = (dev: string) => ({ 'x-device-token': dev.padEnd(16, 'x') });

async function api(method: string, path: string, opts: { body?: unknown; headers?: Record<string, string> } = {}) {
  const init: RequestInit = {
    method,
    headers: { 'content-type': 'application/json', 'x-hunter-build': build, ...opts.headers },
  };
  if (opts.body !== undefined) init.body = JSON.stringify(opts.body);
  const res = await handler(new Request('http://test' + path, init));
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

function makePlayerHarness(opts: { inFight?: boolean; roomAt?: string } = {}) {
  const base = newSave(MIRA_DEV);
  const { hunter, seq } = makeHunter(base, 'Mira', RULES, new Date(AT1));
  let save: Save = {
    ...base,
    seq,
    hunters: [hunter],
    settings: { ...base.settings, activeHunterId: hunter.id, sync: { ...base.settings.sync, room: ROOM, boundHunterId: hunter.id } },
  };
  const toasts: { tag: string; text: string }[] = [];
  const systems: unknown[] = [];
  const grantedCalls: { hid: string; opts: unknown }[] = [];
  let gmHoldsCount = 0;

  const deps: ApplyDeps = {
    store: { get: () => save },
    once: (id, step) => {
      const next = appliedOnce(id, step)(save);
      if (isRefused(next)) return false;
      save = next;
      return true;
    },
    rules: () => RULES,
    now: () => AT1,
    roomAt: () => opts.roomAt ?? AT2,
    today: () => TODAY,
    toast: (tag, text) => { toasts.push({ tag, text }); },
    system: w => { systems.push(w); },
    warn: w => { systems.push(w); },
    hunter: {
      fightOf: target => (opts.inFight && 'hid' in target && target.hid === hunter.id ? { at: 'row', cid: 'c1' as never } : null),
      granted: (hid, g, o) => {
        grantedCalls.push({ hid, opts: o });
        return { lines: g.lines, levelup: g.levelup, popup: null };
      },
      gmHolds: () => { gmHoldsCount++; return refuse(TOLD); },
    },
    stepsDone: () => {},
    coinRuled: () => {},
  };

  return {
    getSave: () => save,
    setSave: (s: Save) => { save = s; },
    hunterId: hunter.id,
    sheetKey: sheetKeyOf(MIRA_DEV, hunter.id),
    deps,
    toasts,
    systems,
    grantedCalls,
    gmHoldsCount: () => gmHoldsCount,
  };
}

describe('card wire bounds, worst-case size, and Reserve 1 (sealed cover + cardOpen, no notBefore)', () => {
  test('worst-case card fits comfortably inside CARD_WIRE_MAX and server 64 KiB cap; oversized card is refused', () => {
    const maxTo = Array.from({ length: 24 }, (_, i) => `d-p${String(i).padStart(2, '0')}:h1`);
    const maxLines = Array.from({ length: CARD_BOUNDS.linesMax }, () => 'L'.repeat(CARD_BOUNDS.line));
    const worstCard = {
      eid: 'd-gm01-worst1',
      to: maxTo,
      card: {
        id: 'c'.repeat(40),
        kind: 'npc',
        skin: 'paper',
        title: 'T'.repeat(CARD_BOUNDS.title),
        tag: 'G'.repeat(CARD_BOUNDS.tag),
        voice: 'V'.repeat(CARD_BOUNDS.voice),
        art: 'sword',
        npcStatus: 'returned',
        private: true,
        sealed: false,
        body: 'B'.repeat(CARD_BOUNDS.body),
        lines: maxLines,
      },
      rewards: {
        ...newRewards(),
        xp: 250,
        gold: 500,
        boons: [{ name: 'Pact', text: 'One favor owed.' }],
      },
    };
    const parsed = parseEvent('card', worstCard);
    expect(parsed).not.toBeNull();
    const bytes = cardWireBytes(parsed!.payload);
    expect(bytes).toBeLessThan(CARD_WIRE_MAX);
    expect(bytes).toBeLessThan(64 * 1024);

    // Multi-byte UTF-8 (3-byte BMP characters) that blows past CARD_WIRE_MAX is refused at the parser boundary.
    const hugeUtf8 = {
      ...worstCard,
      card: {
        ...worstCard.card,
        body: '\u4e2d'.repeat(CARD_BOUNDS.body),
        lines: Array.from({ length: CARD_BOUNDS.linesMax }, () => '\u4e2d'.repeat(CARD_BOUNDS.line)),
      },
    };
    expect(cardWireBytes(hugeUtf8)).toBeGreaterThan(CARD_WIRE_MAX);
    expect(parseEvent('card', hugeUtf8)).toBeNull();
  });

  test('Reserve 1: sealed cover carries no body, notBefore is refused, and sealed card cannot smuggle body or rewards', () => {
    const validCover = parseEvent('card', {
      eid: 'd-gm01-s1',
      card: {
        id: 'c-sealed-1',
        kind: 'handout',
        skin: 'stone',
        title: 'Folded slip',
        private: false,
        sealed: true,
        openWhen: 'Opens after Fight 1',
      },
    });
    expect(validCover).not.toBeNull();
    expect('body' in (validCover!.payload as { card: Record<string, unknown> }).card).toBe(false);
    expect('notBefore' in (validCover!.payload as { card: Record<string, unknown> }).card).toBe(false);

    // Refuses notBefore (Fable removed it)
    expect(parseWireCard({
      id: 'c-nb',
      kind: 'handout',
      skin: 'paper',
      title: 'Held?',
      private: false,
      sealed: true,
      openWhen: 'Later',
      notBefore: AT2,
    })).toBeNull();

    // Refuses body or lines on a sealed cover
    expect(parseWireCard({
      id: 'c-smug1',
      kind: 'handout',
      skin: 'paper',
      title: 'Sealed',
      private: false,
      sealed: true,
      openWhen: 'Later',
      body: 'LEAKED_BODY',
    })).toBeNull();
    expect(parseWireCard({
      id: 'c-smug2',
      kind: 'handout',
      skin: 'paper',
      title: 'Sealed',
      private: false,
      sealed: true,
      openWhen: 'Later',
      lines: ['LEAKED_LINE'],
    })).toBeNull();

    // Refuses rewards on a sealed cover
    expect(parseEvent('card', {
      eid: 'd-gm01-s2',
      card: { id: 'c-smug3', kind: 'handout', skin: 'paper', title: 'Sealed', private: false, sealed: true, openWhen: 'Later' },
      rewards: { gold: 50 },
    })).toBeNull();

    // Refuses private card broadcast without `to`
    expect(parseEvent('card', {
      eid: 'd-gm01-p1',
      card: { id: 'c-priv-bad', kind: 'line', skin: 'stamp', title: 'Whisper', private: true, sealed: false, body: 'Only for Mira.' },
    })).toBeNull();
  });
});

describe('card landing once, held-fight reward, sealed cover + cardOpen, cardGone, and Journal compaction', () => {
  test('a card lands once and replaying the same event id does not duplicate the card or its reward', () => {
    const h = makePlayerHarness({ inFight: false, roomAt: AT2 });
    const ev = parseEvent('card', {
      eid: 'd-gm01-once1',
      to: [h.sheetKey],
      card: {
        id: 'c-pim-1',
        kind: 'handout',
        skin: 'paper',
        title: "Pim's revive card",
        voice: 'Pim Aldous',
        private: false,
        sealed: false,
        body: 'First return within an hour is free.',
        lines: ['Cap: 9'],
      },
      rewards: { gold: 25 },
    })!;

    applyRoomEvent(ev, h.deps);
    applyRoomEvent(ev, h.deps); // replay with same eid

    const hunter = h.getSave().hunters[0]!;
    expect(hunter.journal).toHaveLength(1);
    expect(hunter.journal[0]!.id).toBe(cid('c-pim-1'));
    expect(hunter.journal[0]!.state).toBe('landed');
    expect(hunter.journal[0]!.roomAt).toBe(AT2);
    expect(hunter.gold).toBe(25);
    expect(h.toasts).toHaveLength(1);
  });

  test('a card with a reward during a held fight lands in the Journal without interrupting, grants sheet-safe rewards, and calls gmHolds for fight-held statuses/refill', () => {
    const h = makePlayerHarness({ inFight: true, roomAt: AT2 });
    const ev = parseEvent('card', {
      eid: 'd-gm01-fight1',
      to: [h.sheetKey],
      card: {
        id: 'c-fight-handout',
        kind: 'handout',
        skin: 'paper',
        title: 'Greer hilt-wrap',
        private: false,
        sealed: false,
        body: 'Greer tosses his spare leather hilt-wrap across the dock.',
        lines: [],
      },
      rewards: {
        gold: 40,
        fullRestore: true,
        statuses: [{ key: statusKey('empowered'), rounds: 2 }],
      },
    })!;

    applyRoomEvent(ev, h.deps);

    const hunter = h.getSave().hunters[0]!;
    expect(hunter.journal).toHaveLength(1);
    expect(hunter.journal[0]!.state).toBe('landed');
    expect(unreadJournalCount(hunter.journal)).toBe(1);
    expect(hunter.gold).toBe(40);
    // Mid-fight: never interrupts with a blocking System window or toast
    expect(h.systems).toEqual([]);
    expect(h.toasts).toEqual([]);
    // Fight-held status/refill triggers gmHolds and does not apply locally to sheet conditions
    expect(h.gmHoldsCount()).toBe(1);
    expect(hunter.conditions).toEqual([]);
  });

  test('sealed cover lands with no body, stays sealed when cover is read, reveals body on cardOpen, and transitions to gone on cardGone', () => {
    const h = makePlayerHarness({ inFight: false, roomAt: AT1 });
    const coverEv = parseEvent('card', {
      eid: 'd-gm01-cov1',
      to: [h.sheetKey],
      card: {
        id: 'c-seal-1',
        kind: 'handout',
        skin: 'stone',
        title: 'Sealed envelope',
        private: true,
        sealed: true,
        openWhen: 'Opens when the hall seals',
      },
    })!;
    applyRoomEvent(coverEv, h.deps);

    let entry = h.getSave().hunters[0]!.journal[0]!;
    expect(entry.state).toBe('landed');
    expect(entry.sealed).toBe(true);
    expect(entry.body).toBe(shownText(''));
    expect(entry.openWhen).toBe(shownText('Opens when the hall seals'));

    // Player reads the cover -> state becomes opened, still sealed with no body
    h.setSave({
      ...h.getSave(),
      hunters: h.getSave().hunters.map(x => journalReadCard(x, cid('c-seal-1'))),
    });
    entry = h.getSave().hunters[0]!.journal[0]!;
    expect(entry.state).toBe('opened');
    expect(entry.sealed).toBe(true);
    expect(unreadJournalCount(h.getSave().hunters[0]!.journal)).toBe(0);

    // GM sends cardOpen -> body arrives and card marks unread (landed) again
    const openEv = parseEvent('cardOpen', {
      eid: 'd-gm01-open1',
      to: [h.sheetKey],
      cardId: 'c-seal-1',
      body: 'The seven glyphs glow beneath the wax.',
      lines: ['Collect from them.'],
    })!;
    applyRoomEvent(openEv, h.deps);

    entry = h.getSave().hunters[0]!.journal[0]!;
    expect(entry.sealed).toBe(false);
    expect(entry.state).toBe('landed');
    expect(entry.body).toBe(shownText('The seven glyphs glow beneath the wax.'));
    expect(entry.lines).toEqual([shownText('Collect from them.')]);
    expect(unreadJournalCount(h.getSave().hunters[0]!.journal)).toBe(1);

    // GM sends cardGone -> transitions to gone, body cleared, hidden from liveJournal
    const goneEv = parseEvent('cardGone', {
      eid: 'd-gm01-gone1',
      to: [h.sheetKey],
      cardId: 'c-seal-1',
    })!;
    applyRoomEvent(goneEv, h.deps);

    entry = h.getSave().hunters[0]!.journal[0]!;
    expect(entry.state).toBe('gone');
    expect(entry.body).toBe(shownText(''));
    expect(entry.lines).toEqual([]);
    expect(liveJournal(h.getSave().hunters[0]!.journal)).toEqual([]);

    // Terminal state: a later cardOpen on a gone card does nothing
    const lateOpen = parseEvent('cardOpen', {
      eid: 'd-gm01-open2',
      to: [h.sheetKey],
      cardId: 'c-seal-1',
      body: 'Should not return.',
      lines: [],
    })!;
    applyRoomEvent(lateOpen, h.deps);
    expect(h.getSave().hunters[0]!.journal[0]!.state).toBe('gone');
    expect(h.getSave().hunters[0]!.journal[0]!.body).toBe(shownText(''));
  });

  test('Journal compacts past 300 cards oldest line first while never compacting handouts, clues, NPC cards, or private cards', () => {
    const entries = [];
    const protectedKinds = ['handout', 'clue', 'npc'] as const;
    for (let i = 0; i < 15; i++) {
      const kind = protectedKinds[i % 3]!;
      entries.push(newJournalEntry({
        id: cid(`prot-${i}`),
        kind,
        skin: 'paper',
        title: shownText(`Protected ${i}`),
        private: false,
        sealed: false,
        body: shownText('Keep me.'),
        lines: [],
      }, AT1));
    }
    for (let i = 0; i < 5; i++) {
      entries.push(newJournalEntry({
        id: cid(`priv-line-${i}`),
        kind: 'line',
        skin: 'stamp',
        title: shownText(`Private line ${i}`),
        private: true,
        sealed: false,
        body: shownText('Keep private line.'),
        lines: [],
      }, AT1));
    }
    for (let i = 0; i < 320; i++) {
      entries.push(newJournalEntry({
        id: cid(`pub-line-${i}`),
        kind: 'line',
        skin: 'system',
        title: shownText(`Line ${i}`),
        private: false,
        sealed: false,
        body: shownText(`Public line ${i}`),
        lines: [],
      }, AT1));
    }
    const compacted = compactJournal(entries);
    expect(compacted).toHaveLength(JOURNAL_MAX);
    // All 20 protected cards (15 handout/clue/npc + 5 private lines) survive
    for (let i = 0; i < 15; i++) expect(compacted.some(e => e.id === cid(`prot-${i}`))).toBe(true);
    for (let i = 0; i < 5; i++) expect(compacted.some(e => e.id === cid(`priv-line-${i}`))).toBe(true);
    // Oldest 40 public lines (0..39) were compacted away, newest 280 (40..319) stayed
    expect(compacted.some(e => e.id === cid('pub-line-0'))).toBe(false);
    expect(compacted.some(e => e.id === cid('pub-line-39'))).toBe(false);
    expect(compacted.some(e => e.id === cid('pub-line-40'))).toBe(true);
    expect(compacted.some(e => e.id === cid('pub-line-319'))).toBe(true);
  });

  test('NPC card updates in place: gaining a fact shows Updated tag, typo fix updates with no tag', () => {
    const npcCard1: WireCard = {
      id: cid('npc-sera'),
      kind: 'npc',
      skin: 'paper',
      title: shownText('Sera Lin'),
      npcStatus: 'alive',
      private: false,
      sealed: false,
      body: shownText('Healer at the cordon.'),
      lines: [shownText('Knows both rookies by first name.')],
    };
    let h = { journal: [newJournalEntry(npcCard1, AT1)] };
    h = journalReadCard(h, cid('npc-sera'));
    expect(h.journal[0]!.state).toBe('opened');
    expect(h.journal[0]!.updated).toBe(false);

    // Typo fix: same fact count and status -> stays opened, updated stays false
    h = journalLandCard(h, { ...npcCard1, body: shownText('Healer at the Tidewall cordon.') }, AT2);
    expect(h.journal).toHaveLength(1);
    expect(h.journal[0]!.body).toBe(shownText('Healer at the Tidewall cordon.'));
    expect(h.journal[0]!.state).toBe('opened');
    expect(h.journal[0]!.updated).toBe(false);

    // Gaining a fact -> updated: true, state returns to landed
    h = journalLandCard(h, {
      ...npcCard1,
      npcStatus: 'unconscious',
      lines: [shownText('Knows both rookies by first name.'), shownText('Wrapped scraped knuckles in clean cotton gauze.')],
    }, AT3);
    expect(h.journal).toHaveLength(1);
    expect(h.journal[0]!.updated).toBe(true);
    expect(h.journal[0]!.state).toBe('landed');
    expect(h.journal[0]!.npcStatus).toBe('unconscious');

    // Reading clears Updated
    h = journalReadCard(h, cid('npc-sera'));
    expect(h.journal[0]!.state).toBe('opened');
    expect(h.journal[0]!.updated).toBe(false);
  });

  test('with two hunters on one phone, table-wide card, cardOpen, and cardGone land only on the bound hunter', () => {
    const base = newSave(MIRA_DEV);
    const first = makeHunter(base, 'Mira', RULES, new Date(AT1));
    const second = makeHunter({ ...base, seq: first.seq }, 'Sora', RULES, new Date(AT1));
    const mira = first.hunter;
    const sora = second.hunter;
    let save: Save = {
      ...base,
      seq: second.seq,
      hunters: [mira, sora],
      settings: {
        ...base.settings,
        activeHunterId: sora.id,
        sync: { ...base.settings.sync, room: ROOM, boundHunterId: mira.id },
      },
    };
    const deps: ApplyDeps = {
      store: { get: () => save },
      once: (id, step) => {
        const next = appliedOnce(id, step)(save);
        if (isRefused(next)) return false;
        save = next;
        return true;
      },
      rules: () => RULES,
      now: () => AT1,
      roomAt: () => AT2,
      today: () => TODAY,
      toast: () => {},
      system: () => {},
      warn: () => {},
      hunter: {
        fightOf: () => null,
        granted: (_hid, g) => ({ lines: g.lines, levelup: g.levelup, popup: null }),
        gmHolds: () => refuse(TOLD),
      },
      stepsDone: () => {},
      coinRuled: () => {},
    };

    const getMira = () => save.hunters.find(x => x.id === mira.id)!;
    const getSora = () => save.hunters.find(x => x.id === sora.id)!;

    // Table-wide open card with reward (no `to`) -> only Mira gets the card and reward; Sora is untouched
    const openCardEv = parseEvent('card', {
      eid: 'd-gm01-wide-open',
      card: {
        id: 'c-wide-1',
        kind: 'handout',
        skin: 'paper',
        title: 'Dockside pass',
        private: false,
        sealed: false,
        body: 'Valid through sunset.',
        lines: [],
      },
      rewards: { gold: 30 },
    })!;
    applyRoomEvent(openCardEv, deps);

    expect(getMira().journal.map(e => e.id)).toEqual([cid('c-wide-1')]);
    expect(getMira().gold).toBe(30);
    expect(getSora().journal).toEqual([]);
    expect(getSora().gold).toBe(0);

    // Table-wide sealed card (no `to`) -> only Mira gets it
    const sealedEv = parseEvent('card', {
      eid: 'd-gm01-wide-seal',
      card: {
        id: 'c-wide-seal',
        kind: 'handout',
        skin: 'stone',
        title: 'Sealed slip',
        private: false,
        sealed: true,
        openWhen: 'After the fight',
      },
    })!;
    applyRoomEvent(sealedEv, deps);
    expect(getMira().journal.some(e => e.id === cid('c-wide-seal') && e.sealed)).toBe(true);
    expect(getSora().journal).toEqual([]);

    // Even if the unbound hunter holds a sealed card with the same id from another campaign,
    // table-wide cardOpen (with reward) and cardGone must touch only the bound hunter.
    const otherCampaignSeal = newJournalEntry({
      id: cid('c-wide-seal'),
      kind: 'handout',
      skin: 'stone',
      title: shownText('Other campaign slip'),
      private: false,
      sealed: true,
      openWhen: shownText('Another table'),
    }, AT1);
    save = {
      ...save,
      hunters: save.hunters.map(x => (x.id === sora.id ? { ...x, journal: [otherCampaignSeal] } : x)),
    };

    const cardOpenEv = parseEvent('cardOpen', {
      eid: 'd-gm01-wide-reveal',
      cardId: 'c-wide-seal',
      body: 'The vault opens at low tide.',
      lines: ['Meet at pier 3.'],
      rewards: { gold: 15 },
    })!;
    applyRoomEvent(cardOpenEv, deps);

    const miraSealAfterOpen = getMira().journal.find(e => e.id === cid('c-wide-seal'))!;
    expect(miraSealAfterOpen.sealed).toBe(false);
    expect(miraSealAfterOpen.body).toBe(shownText('The vault opens at low tide.'));
    expect(getMira().gold).toBe(45);

    const soraSealAfterOpen = getSora().journal.find(e => e.id === cid('c-wide-seal'))!;
    expect(soraSealAfterOpen.state).toBe('landed');
    expect(soraSealAfterOpen.sealed).toBe(true);
    expect(soraSealAfterOpen.body).toBe(shownText(''));
    expect(getSora().gold).toBe(0);

    const cardGoneEv = parseEvent('cardGone', {
      eid: 'd-gm01-wide-gone',
      cardId: 'c-wide-seal',
    })!;
    applyRoomEvent(cardGoneEv, deps);

    expect(getMira().journal.find(e => e.id === cid('c-wide-seal'))!.state).toBe('gone');
    const soraSealAfterGone = getSora().journal.find(e => e.id === cid('c-wide-seal'))!;
    expect(soraSealAfterGone.state).toBe('landed');
    expect(soraSealAfterGone.sealed).toBe(true);
    expect(getSora().gold).toBe(0);
  });
});

describe('leak test through the real room server (no GM-only text, no sealed body, no fact keys on player phones)', () => {
  test('GM cues, factKeys, sealed card body before cardOpen, private cards, and sheet feed receipts never leak to unauthorized phones', async () => {
    const GM_SECRET_CUE = 'GM_ONLY_WATCHER_MOTIVE_9911';
    const GM_UNSAID = 'GM_ONLY_HOSTS_BROADCAST_8822';
    const GM_FACT_KEY = fk('gm-only-secret-fact-7733');
    const SEALED_SECRET_BODY = 'SEALED_BODY_NEVER_BEFORE_OPEN_6644';
    const PRIVATE_MIRA_BODY = 'PRIVATE_MIRA_ONLY_5555';

    // 1. Cue projection drops GM-only text and fact keys
    const cue: Cue = {
      id: 'leak-cue',
      title: keptText(GM_SECRET_CUE),
      lines: [keptText(GM_SECRET_CUE)],
      leaveUnsaid: [keptText(GM_UNSAID)],
      card: {
        kind: 'handout',
        skin: 'paper',
        title: shownText('Public handout'),
        body: shownText('Player-safe words only.'),
        lines: [],
        private: false,
      },
      factKeys: [GM_FACT_KEY],
    };
    const projected = cueToWireCard(cue, cid('c-pub-1'))!;
    const projectedJson = JSON.stringify(projected);
    expect(projectedJson).not.toContain(GM_SECRET_CUE);
    expect(projectedJson).not.toContain(GM_UNSAID);
    expect(projectedJson).not.toContain(GM_FACT_KEY);

    // 2. Spin up real room with GM + Mira + Kai
    const made = await api('POST', '/api/rooms');
    expect(made.status).toBe(200);
    const code = made.body.code as string;
    const gmHeaders = { 'x-gm-key': made.body.gmKey as string };

    // Push Mira's sheet with a feed receipt and attempt to include a journal (server strips journal)
    const miraPut = await api('PUT', `/api/rooms/${code}/sheets/${encodeURIComponent(MIRA_KEY)}`, {
      headers: token(MIRA_DEV),
      body: {
        from: MIRA_DEV,
        data: {
          hunter: { id: 'h1', name: 'Mira', journal: [newJournalEntry(projected, AT1)] },
          defs: {},
          feed: { landed: ['c-priv-mira'], unopened: ['c-priv-mira'] },
        },
      },
    });
    expect(miraPut.status).toBe(200);
    const kaiPut = await api('PUT', `/api/rooms/${code}/sheets/${encodeURIComponent(KAI_KEY)}`, {
      headers: token(KAI_DEV),
      body: { from: KAI_DEV, data: { hunter: { id: 'h1', name: 'Kai' }, defs: {} } },
    });
    expect(kaiPut.status).toBe(200);

    // GM records sent card with factKeys & sealedBody on GM save only, sends sealed cover (no body) on wire
    let gmSave = newSave(GM_DEV);
    gmSave = { ...gmSave, settings: { ...gmSave.settings, mode: 'gm' } };
    gmSave = recordSentCard(gmSave, {
      id: cid('c-sealed-leak'),
      eventId: eid('d-gm01-sl1'),
      room: parseRoomCode(code)!,
      roomAt: AT1,
      to: null,
      kind: 'handout',
      title: shownText('Wax-sealed letter'),
      sealed: true,
      factKeys: [GM_FACT_KEY],
      sealedBody: shownText(SEALED_SECRET_BODY),
      sealedLines: [],
    });

    // Server refuses a sealed card that tries to carry body on the wire
    const badSealed = await api('POST', `/api/rooms/${code}/events`, {
      headers: gmHeaders,
      body: {
        from: GM_DEV,
        type: 'card',
        payload: {
          eid: 'd-gm01-badseal',
          card: { id: 'c-bad', kind: 'handout', skin: 'paper', title: 'Bad', private: false, sealed: true, openWhen: 'Never', body: SEALED_SECRET_BODY },
        },
      },
    });
    expect(badSealed.status).toBe(400);

    // GM sends valid sealed cover (room-wide) and a private card (Mira only)
    const postCover = await api('POST', `/api/rooms/${code}/events`, {
      headers: gmHeaders,
      body: {
        from: GM_DEV,
        type: 'card',
        payload: {
          eid: 'd-gm01-sl1',
          card: { id: 'c-sealed-leak', kind: 'handout', skin: 'stone', title: 'Wax-sealed letter', private: false, sealed: true, openWhen: 'Opens at the pier' },
        },
      },
    });
    expect(postCover.status).toBe(200);

    const postPriv = await api('POST', `/api/rooms/${code}/events`, {
      headers: gmHeaders,
      body: {
        from: GM_DEV,
        type: 'card',
        payload: {
          eid: 'd-gm01-pr1',
          to: [MIRA_KEY],
          card: { id: 'c-priv-mira', kind: 'line', skin: 'stamp', title: 'Private note', private: true, sealed: false, body: PRIVATE_MIRA_BODY, lines: [] },
        },
      },
    });
    expect(postPriv.status).toBe(200);

    // Poll as Mira, Kai, anyone, and GM
    const miraPoll = await api('GET', `/api/rooms/${code}?after=0&d=${MIRA_DEV}`, { headers: token(MIRA_DEV) });
    const kaiPoll = await api('GET', `/api/rooms/${code}?after=0&d=${KAI_DEV}`, { headers: token(KAI_DEV) });
    const anyonePoll = await api('GET', `/api/rooms/${code}?after=0`);
    const gmPoll = await api('GET', `/api/rooms/${code}?after=0`, { headers: gmHeaders });

    const miraText = JSON.stringify(miraPoll.body);
    const kaiText = JSON.stringify(kaiPoll.body);
    const anyoneText = JSON.stringify(anyonePoll.body);

    // Zero leaks of GM cue text, factKeys, or sealed body before cardOpen on ANY player/anyone poll
    for (const text of [miraText, kaiText, anyoneText]) {
      expect(text).not.toContain(GM_SECRET_CUE);
      expect(text).not.toContain(GM_UNSAID);
      expect(text).not.toContain(GM_FACT_KEY);
      expect(text).not.toContain(SEALED_SECRET_BODY);
    }

    // Mira gets her private card; Kai and anyone NEVER see it or Mira's feed receipt
    expect(miraText).toContain(PRIVATE_MIRA_BODY);
    expect(kaiText).not.toContain(PRIVATE_MIRA_BODY);
    expect(kaiText).not.toContain('c-priv-mira');
    expect(anyoneText).not.toContain(PRIVATE_MIRA_BODY);
    expect(anyoneText).not.toContain('c-priv-mira');

    // GM receives Mira's feed receipt AND server stripped journal from pushed sheet
    expect(gmPoll.body.sheets[MIRA_KEY].data.feed).toEqual({ landed: ['c-priv-mira'], unopened: ['c-priv-mira'] });
    expect(gmPoll.body.sheets[MIRA_KEY].data.hunter.journal).toEqual([]);
    expect(kaiPoll.body.sheets[MIRA_KEY].data.feed).toBeUndefined();

    // Now GM opens the sealed card -> body travels on cardOpen
    const postOpen = await api('POST', `/api/rooms/${code}/events`, {
      headers: gmHeaders,
      body: {
        from: GM_DEV,
        type: 'cardOpen',
        payload: { eid: 'd-gm01-op1', cardId: 'c-sealed-leak', body: SEALED_SECRET_BODY, lines: [] },
      },
    });
    expect(postOpen.status).toBe(200);
    const kaiAfterOpen = await api('GET', `/api/rooms/${code}?after=${kaiPoll.body.next}&d=${KAI_DEV}`, { headers: token(KAI_DEV) });
    expect(JSON.stringify(kaiAfterOpen.body)).toContain(SEALED_SECRET_BODY);

    // GM sentCards roomAt reconciles with server-stamped ev.at
    const gmEvents = gmPoll.body.events as StoredEvent[];
    const stamped = stampSentCards(gmSave, gmEvents);
    const serverEv = gmEvents.find(e => e.payload.eid === eid('d-gm01-sl1'))!;
    expect(stamped.sentCards[0]!.roomAt).toBe(serverEv.at);
    expect(stamped.sentCards[0]!.factKeys).toEqual([GM_FACT_KEY]);
  });
});

describe('Reserve 2 (sent-list room time and GM-only fact keys)', () => {
  test('sentCards keeps roomAt and factKeys on GM save only, and repair strips sentCards from player saves', () => {
    let gmSave = newSave(GM_DEV);
    gmSave = { ...gmSave, settings: { ...gmSave.settings, mode: 'gm' } };
    gmSave = recordSentCard(gmSave, {
      id: cid('c-1'),
      eventId: eid('d-gm01-e1'),
      room: ROOM,
      roomAt: AT1,
      to: [MIRA_KEY, KAI_KEY],
      kind: 'handout',
      title: shownText("Pim's revive card"),
      sealed: false,
      cueId: 'pim-revive',
      factKeys: [fk('pim-revive-ladder'), fk('e-rank-wages')],
    });
    expect(gmSave.sentCards).toHaveLength(1);
    expect(gmSave.sentCards[0]!.roomAt).toBe(AT1);
    expect(gmSave.sentCards[0]!.factKeys).toEqual([fk('pim-revive-ladder'), fk('e-rank-wages')]);

    // Round-trip as GM save preserves sentCards and factKeys
    const env = { now: new Date(AT2), newDeviceId: () => GM_DEV, newDeviceToken: () => 't'.repeat(24) };
    const parsedGm = parseSaveValue(JSON.parse(JSON.stringify(gmSave)), env);
    expect(parsedGm.kind).toBe('save');
    if (parsedGm.kind === 'save') {
      expect(parsedGm.save.sentCards).toHaveLength(1);
      expect(parsedGm.save.sentCards[0]!.roomAt).toBe(AT1);
      expect(parsedGm.save.sentCards[0]!.factKeys).toEqual([fk('pim-revive-ladder'), fk('e-rank-wages')]);
    }

    // Parsing the same data as a player save clears sentCards (fact keys stay on GM save only)
    const asPlayerRaw = JSON.parse(JSON.stringify(gmSave));
    asPlayerRaw.settings.mode = 'player';
    const parsedPlayer = parseSaveValue(asPlayerRaw, env);
    expect(parsedPlayer.kind).toBe('save');
    if (parsedPlayer.kind === 'save') {
      expect(parsedPlayer.save.sentCards).toEqual([]);
    }

    // Landing count & formatting
    const count1 = sentLandingCount(gmSave.sentCards[0]!, [
      { key: MIRA_KEY, feed: { landed: [cid('c-1')], unopened: [cid('c-1')] } },
      { key: KAI_KEY, feed: { landed: [], unopened: [] } },
    ]);
    expect(count1).toEqual({ landed: 1, total: 2 });
    expect(sentLandingLine(count1.landed, count1.total)).toBe('Landed on 1 of 2 phones');

    const count2 = sentLandingCount(gmSave.sentCards[0]!, [
      { key: MIRA_KEY, feed: { landed: [cid('c-1')], unopened: [] } },
      { key: KAI_KEY, feed: { landed: [cid('c-1')], unopened: [cid('c-1')] } },
    ]);
    expect(sentLandingLine(count2.landed, count2.total)).toBe('Landed on 2 of 2 phones');
    expect(sentLandingLine(1, 1)).toBe('Landed on 1 of 1 phone');

    // Opening and taking back update sentCards cleanly
    const sealed = recordSentCard(gmSave, {
      id: cid('c-2'),
      eventId: eid('d-gm01-e2'),
      room: ROOM,
      roomAt: AT1,
      to: null,
      kind: 'handout',
      title: shownText('Sealed'),
      sealed: true,
      sealedBody: shownText('Hidden'),
      sealedLines: [],
    });
    const opened = markSentCardOpened(sealed, cid('c-2'), eid('d-gm01-e3'), AT2);
    expect(opened.sentCards.find(c => c.id === cid('c-2'))!.sealed).toBe(false);
    expect(opened.sentCards.find(c => c.id === cid('c-2'))!.openedAt).toBe(AT2);
    expect(opened.sentCards.find(c => c.id === cid('c-2'))!.sealedBody).toBeUndefined();
    const gone = markSentCardGone(opened, cid('c-2'));
    expect(gone.sentCards.find(c => c.id === cid('c-2'))!.gone).toBe(true);
  });

  test('landings persist on GM sentCards so the first of 30 cards still reads 2 of 2 after rolling off FEED_MAX', () => {
    let gmSave = newSave(GM_DEV);
    gmSave = { ...gmSave, settings: { ...gmSave.settings, mode: 'gm' } };
    let mira = { journal: [] as ReturnType<typeof newJournalEntry>[] };
    let kai = { journal: [] as ReturnType<typeof newJournalEntry>[] };

    for (let i = 0; i < 30; i++) {
      const id = cid(`c-hist-${i}`);
      const card: WireCard = {
        id,
        kind: 'handout',
        skin: 'paper',
        title: shownText(`Card ${i}`),
        private: false,
        sealed: false,
        body: shownText(`Body ${i}`),
        lines: [],
      };
      gmSave = recordSentCard(gmSave, {
        id,
        eventId: eid(`d-gm01-h${i}`),
        room: ROOM,
        roomAt: AT1,
        to: null,
        kind: 'handout',
        title: card.title,
        sealed: false,
      });
      mira = journalLandCard(mira, card, AT1);
      kai = journalLandCard(kai, card, AT1);
      gmSave = recordSentLandings(gmSave, ROOM, [
        { key: MIRA_KEY, feed: feedOf(mira) },
        { key: KAI_KEY, feed: feedOf(kai) },
      ]);
    }

    const miraFeed = feedOf(mira);
    const kaiFeed = feedOf(kai);
    expect(miraFeed.landed).toHaveLength(FEED_MAX);
    expect(kaiFeed.landed).toHaveLength(FEED_MAX);
    expect(miraFeed.landed).not.toContain(cid('c-hist-0'));
    expect(kaiFeed.landed).not.toContain(cid('c-hist-0'));

    const first = gmSave.sentCards.find(c => c.id === cid('c-hist-0'))!;
    expect(first.landedBy).toEqual([MIRA_KEY, KAI_KEY]);

    const liveSheets = [
      { key: MIRA_KEY, feed: miraFeed },
      { key: KAI_KEY, feed: kaiFeed },
    ];
    expect(sentLandingCount(first, liveSheets)).toEqual({ landed: 2, total: 2 });
    expect(sentLandingLine(2, 2)).toBe('Landed on 2 of 2 phones');

    // No-op when re-applied with the same receipts (returns same reference)
    expect(recordSentLandings(gmSave, ROOM, liveSheets)).toBe(gmSave);

    // Union counts a persisted key plus a newly reporting live key not yet written to landedBy
    const partial = { ...first, landedBy: [MIRA_KEY] };
    expect(sentLandingCount(partial, [
      { key: MIRA_KEY, feed: { landed: [], unopened: [] } },
      { key: KAI_KEY, feed: { landed: [cid('c-hist-0')], unopened: [] } },
    ])).toEqual({ landed: 2, total: 2 });

    // Round-trip through save parser preserves landedBy on GM save
    const env = { now: new Date(AT2), newDeviceId: () => GM_DEV, newDeviceToken: () => 't'.repeat(24) };
    const parsed = parseSaveValue(JSON.parse(JSON.stringify(gmSave)), env);
    expect(parsed.kind).toBe('save');
    if (parsed.kind === 'save') {
      expect(parsed.save.sentCards.find(c => c.id === cid('c-hist-0'))!.landedBy).toEqual([MIRA_KEY, KAI_KEY]);
    }

    // Ignores keys outside `to` on a private card, cards in another room, and taken-back cards
    let privSave = recordSentCard(gmSave, {
      id: cid('c-priv-only'),
      eventId: eid('d-gm01-po1'),
      room: ROOM,
      roomAt: AT1,
      to: [MIRA_KEY],
      kind: 'line',
      title: shownText('Private'),
      sealed: false,
    });
    privSave = recordSentLandings(privSave, ROOM, [
      { key: KAI_KEY, feed: { landed: [cid('c-priv-only')], unopened: [] } },
    ]);
    expect(privSave.sentCards.find(c => c.id === cid('c-priv-only'))!.landedBy).toEqual([]);
    const otherRoom = parseRoomCode('WXYZ45')!;
    expect(recordSentLandings(privSave, otherRoom, [
      { key: MIRA_KEY, feed: { landed: [cid('c-priv-only')], unopened: [] } },
    ])).toBe(privSave);
    const takenBack = markSentCardGone(privSave, cid('c-priv-only'));
    expect(recordSentLandings(takenBack, ROOM, [
      { key: MIRA_KEY, feed: { landed: [cid('c-priv-only')], unopened: [] } },
    ])).toBe(takenBack);
  });
});

describe('Session 1 hooks as first cue data and feed receipt bounds', () => {
  test('only pim-revive and collateral-taken have player-safe cards; crying-man has no card and no Journal line', () => {
    const hooks = ledgerHooksOf(null, [], RULES);
    const sendable = hooks.filter(h => h.cue.card !== null).map(h => h.id);
    expect(sendable).toEqual(['pim-revive', 'collateral-taken']);

    const cryingMan = hooks.find(h => h.id === 'crying-man')!;
    expect(cryingMan.cue.card).toBeNull();
    expect(cryingMan.cue.factKeys).toEqual([]);
    expect(cueToWireCard(cryingMan.cue, cid('c-never'))).toBeNull();

    const pim = hooks.find(h => h.id === 'pim-revive')!;
    expect(pim.cue.card!.kind).toBe('handout');
    expect(pim.cue.factKeys.length).toBeGreaterThan(0);

    const collateral = hooks.find(h => h.id === 'collateral-taken')!;
    expect(collateral.cue.card!.title).toBe(shownText('Collateral taken'));
    expect(collateral.cue.card!.body).toBe(shownText('Collateral taken.'));

    // Strip derives "Landed on 2 of 2 phones" on the pim-revive hook row when sent
    let gmSave = newSave(GM_DEV);
    gmSave = recordSentCard(gmSave, {
      id: cid('c-pim-sent'),
      eventId: eid('d-gm01-p1'),
      room: ROOM,
      roomAt: AT1,
      to: null,
      kind: 'handout',
      title: shownText("Pim's revive card"),
      sealed: false,
      cueId: 'pim-revive',
      factKeys: pim.cue.factKeys,
    });
    const strip = session1Strip({
      run: null,
      seats: { seats: [{ key: MIRA_KEY, name: 'Mira' }, { key: KAI_KEY, name: 'Kai' }], names: ['Mira', 'Kai'], from: 'room' },
      inRoom: true,
      roomsOn: true,
      primerOn: false,
      primerRead: false,
      gate: null,
      fight: 'none',
      nowMs: Date.parse(AT1),
      capLabel: '9',
      room: ROOM,
      sentCards: gmSave.sentCards,
      receiptSheets: [
        { key: MIRA_KEY, feed: { landed: [cid('c-pim-sent')], unopened: [cid('c-pim-sent')] } },
        { key: KAI_KEY, feed: { landed: [cid('c-pim-sent')], unopened: [] } },
      ],
    });
    expect(strip.hooks.find(h => h.id === 'pim-revive')!.landedLine).toBe('Landed on 2 of 2 phones');
    expect(strip.hooks.find(h => h.id === 'crying-man')!.landedLine).toBeNull();
  });

  test('feed receipt is bounded to FEED_MAX (24) ids and withoutJournal strips journal off pushed sheets', () => {
    const entries = Array.from({ length: 40 }, (_, i) => newJournalEntry({
      id: cid(`c-${i}`),
      kind: 'handout',
      skin: 'paper',
      title: shownText(`Card ${i}`),
      private: false,
      sealed: false,
      body: shownText('Body'),
      lines: [],
    }, AT1));
    const receipt = feedOf({ journal: entries });
    expect(receipt.landed).toHaveLength(FEED_MAX);
    expect(receipt.unopened).toHaveLength(FEED_MAX);
    expect(receipt.landed[0]).toBe(cid('c-16'));
    expect(receipt.landed[23]).toBe(cid('c-39'));

    const parsed = parseFeedReceipt({ landed: Array.from({ length: 40 }, (_, i) => `c-${i}`), unopened: ['c-1', 'c-1', 'bad id!'] });
    expect(parsed).not.toBeNull();
    expect(parsed!.landed).toHaveLength(FEED_MAX);
    expect(parsed!.unopened).toEqual([cid('c-1')]);

    // withoutJournal + parseSheet strip journal from wire
    const base = newSave(MIRA_DEV);
    const { hunter } = makeHunter(base, 'Mira', RULES, new Date(AT1));
    const hunterKey = sheetKeyOf(MIRA_DEV, hunter.id);
    const withCards = { ...hunter, journal: entries };
    expect(withoutJournal(withCards).journal).toEqual([]);
    const parsedSheet = parseSheet(hunterKey, { hunter: withCards, defs: {}, feed: receipt });
    expect(parsedSheet).not.toBeNull();
    expect('hunter' in parsedSheet! && parsedSheet.hunter.journal).toEqual([]);
    expect('hunter' in parsedSheet! && parsedSheet.feed).toEqual(receipt);
    // sheetFor hides feed from other players
    const face = sheetFor(hunterKey, parsedSheet!, { kind: 'phone', device: KAI_DEV }, { bags: true });
    expect('face' in face).toBe(true);
    expect('feed' in face).toBe(false);
    // parseJournal repairs and deduplicates
    expect(parseJournal([...entries.slice(0, 2), entries[0], { bad: true }])).toHaveLength(2);
    // cardStep covers every CARD_TABLE transition cleanly
    const s0 = entries[0]!;
    const s1 = cardStep(s0, { type: 'read' });
    expect(s1.state).toBe('opened');
    expect(cardStep(s1, { type: 'read' })).toBe(s1);
    const s2 = cardStep(s1, { type: 'takeBack', roomAt: AT2 });
    expect(s2.state).toBe('gone');
    expect(cardStep(s2, { type: 'takeBack', roomAt: AT3 })).toBe(s2);
    // servedTo respects room vs named cards
    const pubEv: RoomEvent = parseEvent('card', { eid: 'd-gm-pub', card: { id: 'c-pub', kind: 'handout', skin: 'paper', title: 'All', private: false, sealed: false, body: 'Hi' } })!;
    const privEv: RoomEvent = parseEvent('card', { eid: 'd-gm-priv', to: [MIRA_KEY], card: { id: 'c-priv', kind: 'line', skin: 'stamp', title: 'One', private: true, sealed: false, body: 'Shh' } })!;
    expect(servedTo(pubEv, { kind: 'phone', device: KAI_DEV })).toBe(true);
    expect(servedTo(privEv, { kind: 'phone', device: MIRA_DEV })).toBe(true);
    expect(servedTo(privEv, { kind: 'phone', device: KAI_DEV })).toBe(false);
    expect(servedTo(privEv, { kind: 'anyone' })).toBe(false);
    expect(servedTo(privEv, { kind: 'gm' })).toBe(true);

    // landAll lands a card page atomically and records roomAt via appOf
    const h = makePlayerHarness({ inFight: false });
    const landed = landAll(h.getSave(), [], [pubEv], h.deps, () => ({ ...h.deps, roomAt: () => AT3 }));
    expect(landed.save.hunters[0]!.journal).toHaveLength(1);
    expect(landed.save.hunters[0]!.journal[0]!.roomAt).toBe(AT3);
  });
});
