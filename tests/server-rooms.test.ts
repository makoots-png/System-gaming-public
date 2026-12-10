import { describe, expect, test } from 'bun:test';
import { buildApp } from '../scripts/build.ts';
import { MEM_EVENTS, database, handler, memoryStore, openDatabase, postgresStore, serverOf } from '../server.ts';
import { CATALOG_MAX, CATALOG_READ_MAX, apiError, parseEvent } from '../src/core/protocol.ts';
import type { CatalogDoc, StoredEvent } from '../src/core/protocol.ts';
import type { Store } from '../server.ts';
import { DOC_MAX, ROOM_PAGE, ROOM_SHEETS, SHEET_MAX, parseDeviceId, parseRoomCode, parseSheet, parseSheetKey } from '../src/core/protocol.ts';
import type { RoomCode } from '../src/core/protocol.ts';
import { CATALOG_TTL_MS, CLAIM_TTL_MS, ROOM_TTL_MS } from '../src/core/room-server.ts';
import { newEvent } from '../src/core/protocol.ts';
import { catalogIdOf } from '../src/core/catalog-id.ts';
import { builtInItemId, customItemDefId } from '../src/core/ids.ts';
import type { CatalogId, CatalogKey } from '../src/core/ids.ts';
import { itemDefDataOf } from '../src/core/registry/item-book.ts';
import { SHOP_ITEMS, parseItem } from '../src/core/registry/items.ts';
import { sha256Hex } from '../src/core/sha256.ts';
import { CHAPTER_MAX, chapterSize } from '../src/core/story/story.ts';
import { worstBody, worstChapter } from './fixtures/worst-chapter.ts';
import { roomRulesOf } from '../src/core/hunter/build.ts';
import { rulesOf } from '../src/core/rules.ts';

type Reply = { status: number; body: Record<string, any> };

/** The room's rules doc as a GM's phone publishes it (build.ts `roomRulesOf`). */
const RULES_DOC = roomRulesOf({});
const { build } = await buildApp();

/** Every request carries this build's id, as the app's requests do. tests/server-handshake.test.ts covers the refusals. */
type Server = (req: Request) => Promise<Response>;
async function call(method: string, path: string, opts: { body?: unknown; headers?: Record<string, string>; server?: Server } = {}): Promise<Reply> {
  const init: RequestInit = { method, headers: { 'content-type': 'application/json', 'x-hunter-build': build, ...opts.headers } };
  if (opts.body !== undefined) init.body = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
  const res = await (opts.server ?? handler)(new Request('http://test' + path, init));
  return { status: res.status, body: await res.json() };
}
/** A store of the kind the deploy uses when DATABASE_URL is set (an empty database), else a memory store. */
const PG = Bun.env.DATABASE_URL;
const freshStore = (): Promise<Store> => (PG ? postgresStore(PG) : Promise.resolve(memoryStore()));
/** A Postgres that is not there: nothing listens on port 1. */
const NO_PG = 'postgres://postgres:pg@127.0.0.1:1/none';

async function newRoom(): Promise<{ code: string; gm: Record<string, string> }> {
  const r = await call('POST', '/api/rooms');
  expect(r.status).toBe(200);
  return { code: r.body.code, gm: { 'x-gm-key': r.body.gmKey } };
}

const PLAYER = 'd-player1', OTHER = 'd-player2';
const token = (name: string) => ({ 'x-device-token': name.padEnd(16, 'x') });
/** Payloads as the app sends them (src/core/protocol.ts). tests/protocol.test.ts covers each parser. */
const system = (title: string, eid = 'd-gm-e1') => ({ eid, title });
const award = (xp: number, eid = 'd-gm-e2') => ({ eid, to: [`${PLAYER}:h1`], rewards: { xp } });
const roll = { eid: 'd-player1-e1', by: `${PLAYER}:h1`, name: 'Kai', total: 17 };
const questUpdate = { eid: 'd-player1-e2', by: `${PLAYER}:h1`, name: 'Kai', questId: 'q7', title: 'Den', kind: 'main', status: 'active' };
const used = { eid: 'd-player1-e3', by: `${PLAYER}:h1`, who: 'Kai', what: 'boon', name: 'Free resurrection', text: 'Once.', tell: true };
const step = { eid: 'd-player1-e4', by: `${PLAYER}:h1`, place: { x: 3, y: 4 }, at: 2500 };
const cast = { eid: 'd-player1-e5', by: `${PLAYER}:h1`, ability: 'strike', aim: 'c2', at: 2500 };
/** A player's solo run of the room's gate g1, as gates/solo.ts `soloRunBody` writes it. */
const soloRun = { eid: 'd-player1-e8', by: `${PLAYER}:h1`, gate: 'g1', name: 'Kai', outcome: 'won', rounds: 4, life: 'up' };
const systemRaise = { eid: 'd-player1-e9', by: `${PLAYER}:h1`, name: 'Kai', raise: 'free', owes: 0 };
const arm = { eid: 'd-player1-e8', by: `${PLAYER}:h1`, ability: 'parry', on: null };
const coinCall = { eid: 'd-player1-e6', by: `${PLAYER}:h1`, roll: `${PLAYER}:r12`, who: 'Kai', what: 'STR check', face: 20, call: 'heads' };
const coinLand = { eid: 'd-player1-e7', roll: `${PLAYER}:r12`, side: 'heads' };
/** The fight's totals for a player's hunter, as the GM's phone sends them. */
const vitals = { eid: 'd-gm-e5', to: [`${PLAYER}:h1`], fight: 'f3', life: { at: 'up', hp: 12 }, mana: 3, fatigue: 20, statuses: [] };
/** A hunter sheet for `dev`'s hunter h1. */
/** A sheet as a player's phone pushes it: its hunter. */
const sheetOf = (dev: string, name: string, fields: Record<string, unknown> = {}) => ({ from: dev, data: { hunter: { id: 'h1', name, ...fields } } });

describe('room lifecycle', () => {
  test('health reports the store kind', async () => {
    expect((await call('GET', '/api/health')).body).toEqual({ ok: true, db: Bun.env.DATABASE_URL ? 'postgres' : 'memory' });
  });

  test('a new room has a six character code and a GM key', async () => {
    const r = await call('POST', '/api/rooms');
    expect(r.body.code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(r.body.gmKey).toHaveLength(32);
  });

  test('every room code has a digit, so a code pasted in a message never reads like a word', async () => {
    for (let i = 0; i < 60; i++) expect((await call('POST', '/api/rooms')).body.code).toMatch(/\d/);
  });

  test('a room is always created with a GM key', async () => {
    for (const body of [undefined, {}, { v: 1 }, 'not json']) {
      const r = await call('POST', '/api/rooms', body === undefined ? {} : { body });
      expect(r.status).toBe(200);
      expect(r.body.gmKey).toHaveLength(32);
      const asPlayer = await call('POST', `/api/rooms/${r.body.code}/events`, { body: { from: 'd-player1', type: 'award', payload: {} } });
      expect(asPlayer).toEqual({ status: 403, body: apiError('gmOnly') });
    }
  });

  test('peek answers 200 for a real code and for a wrong one', async () => {
    const { code } = await newRoom();
    expect(await call('GET', `/api/rooms/${code}?peek=1`)).toEqual({ status: 200, body: { exists: true } });
    expect(await call('GET', '/api/rooms/ZZZZZZ?peek=1')).toEqual({ status: 200, body: { exists: false } });
    expect(await call('GET', '/api/rooms/not-a-code?peek=1')).toEqual({ status: 200, body: { exists: false } });
  });

  test('a room nobody polls for 180 days is gone, even when someone checked its code meanwhile', async () => {
    const { code } = await newRoom();
    const realNow = Date.now, t0 = realNow(), day = 24 * 3600 * 1000;
    try {
      Date.now = () => t0 + 179 * day;
      expect(await call('GET', `/api/rooms/${code}?peek=1`)).toEqual({ status: 200, body: { exists: true } });
      Date.now = () => t0 + 181 * day;
      expect(await call('GET', `/api/rooms/${code}?peek=1`)).toEqual({ status: 200, body: { exists: false } });
      expect(await call('GET', `/api/rooms/${code}?after=0`)).toEqual({ status: 404, body: apiError('noSuchRoom') });
    } finally { Date.now = realNow; }
  });

  test('reading an unknown room is 404 with the reason players see', async () => {
    expect(await call('GET', '/api/rooms/ZZZZZZ')).toEqual({ status: 404, body: apiError('noSuchRoom') });
  });

  test('polling an unknown room with a cursor is 404, the answer that marks a saved room gone', async () => {
    expect(await call('GET', `/api/rooms/ZZZZZZ?after=5&d=${PLAYER}`)).toEqual({ status: 404, body: apiError('noSuchRoom') });
  });

  test('a cursor past the last event returns no events but still returns the sheets', async () => {
    const { code, gm } = await newRoom();
    await call('POST', `/api/rooms/${code}/events`, { headers: gm, body: { from: 'gm', type: 'system', payload: system('one') } });
    await call('PUT', `/api/rooms/${code}/sheets/${PLAYER}:h1`, { headers: token('p1'), body: sheetOf(PLAYER, 'Kai') });
    const r = await call('GET', `/api/rooms/${code}?after=999999999`, { headers: gm });
    expect(r.body.events).toEqual([]);
    expect(r.body.sheets[`${PLAYER}:h1`].data.hunter.name).toBe('Kai');
  });

  test('a lower-case code reaches the same room', async () => {
    const { code } = await newRoom();
    expect((await call('GET', `/api/rooms/${code.toLowerCase()}`)).status).toBe(200);
  });
});

describe('who is the GM', () => {
  test('only the key holder is told it is the GM and sees presence', async () => {
    const { code, gm } = await newRoom();
    const asGm = await call('GET', `/api/rooms/${code}?d=d-gm`, { headers: gm });
    const asPlayer = await call('GET', `/api/rooms/${code}?d=${PLAYER}`);
    expect(asGm.body.gm).toBe(true);
    expect(Object.keys(asGm.body.presence)).toContain('d-gm');
    expect(asPlayer.body.gm).toBe(false);
    expect(asPlayer.body.presence).toBeUndefined();
  });

  test('the GM sees a polling player in presence, with a timestamp, and a bad device id is ignored', async () => {
    const { code, gm } = await newRoom();
    await call('GET', `/api/rooms/${code}?d=${PLAYER}`);
    await call('GET', `/api/rooms/${code}?d=${encodeURIComponent('bad id!')}`);
    const asGm = await call('GET', `/api/rooms/${code}`, { headers: gm });
    expect(Object.keys(asGm.body.presence)).toEqual([PLAYER]);
    expect(Number.isNaN(Date.parse(asGm.body.presence[PLAYER]))).toBe(false);
  });

  test('a wrong key is treated as a player', async () => {
    const { code } = await newRoom();
    const r = await call('GET', `/api/rooms/${code}`, { headers: { 'x-gm-key': 'A'.repeat(32) } });
    expect(r.body.gm).toBe(false);
  });
});

describe('events', () => {
  test('GM events reach a player in order and paging by "after" skips seen ones', async () => {
    const { code, gm } = await newRoom();
    expect((await call('PUT', `/api/rooms/${code}/sheets/${PLAYER}:h1`, { headers: token(PLAYER), body: sheetOf(PLAYER, 'Kai') })).status).toBe(200);
    const first = await call('POST', `/api/rooms/${code}/events`, { headers: gm, body: { from: 'gm', type: 'system', payload: system('one') } });
    const second = await call('POST', `/api/rooms/${code}/events`, { headers: gm, body: { from: 'gm', type: 'award', payload: award(50) } });
    expect([first.body.seq, second.body.seq]).toEqual([1, 2]);
    const all = await call('GET', `/api/rooms/${code}?d=${PLAYER}`, { headers: token(PLAYER) });
    expect(all.body.events.map((e: any) => [e.seq, e.type])).toEqual([[1, 'system'], [2, 'award']]);
    const later = await call('GET', `/api/rooms/${code}?after=1&d=${PLAYER}`, { headers: token(PLAYER) });
    expect(later.body.events.map((e: any) => e.seq)).toEqual([2]);
  });

  for (const type of ['system', 'award', 'quest', 'hp', 'vitals', 'spent', 'status', 'revive', 'chain', 'coinLand', 'shadow', 'soloAnswer', 'chapter', 'weigh']) {
    test(`a player cannot send a ${type} event`, async () => {
      const { code } = await newRoom();
      const r = await call('POST', `/api/rooms/${code}/events`, { body: { from: PLAYER, type, payload: {} } });
      expect(r).toEqual({ status: 403, body: apiError('gmOnly') });
    });
  }

  test('a player cannot set the fight\'s totals on their own hunter, and the room is unchanged', async () => {
    const { code } = await newRoom();
    const r = await call('POST', `/api/rooms/${code}/events`, { headers: token('p1'), body: { from: PLAYER, type: 'vitals', payload: vitals } });
    expect(r).toEqual({ status: 403, body: apiError('gmOnly') });
    expect((await call('GET', `/api/rooms/${code}`)).body.events).toEqual([]);
  });

  test('the GM sets the fight\'s totals on a player\'s hunter', async () => {
    const { code, gm } = await newRoom();
    expect((await call('POST', `/api/rooms/${code}/events`, { headers: gm, body: { from: 'gm', type: 'vitals', payload: vitals } })).status).toBe(200);
  });

  test('a player cannot keep an item by saying the GM\'s fight took it from another hunter, and the room is unchanged', async () => {
    const { code } = await newRoom();
    const spent = { eid: 'd-gm-e9', to: [`${PLAYER}:h1`], item: 'i3' };
    expect(await call('POST', `/api/rooms/${code}/events`, { headers: token('p1'), body: { from: PLAYER, type: 'spent', payload: spent } })).toEqual({ status: 403, body: apiError('gmOnly') });
    expect((await call('GET', `/api/rooms/${code}`)).body.events).toEqual([]);
  });

  test('a player cannot send facts of its own hunter as the GM\'s noted, and the room is unchanged; the GM can', async () => {
    const { code, gm } = await newRoom();
    const noted = { eid: 'd-gm-e11', to: [`${PLAYER}:h1`], facts: [{ kind: 'gate', name: 'Goblin Den', rank: 'E', above: 0, toBreak: 3 }] };
    expect(await call('POST', `/api/rooms/${code}/events`, { headers: token('p1'), body: { from: PLAYER, type: 'noted', payload: noted } })).toEqual({ status: 403, body: apiError('gmOnly') });
    expect((await call('GET', `/api/rooms/${code}`)).body.events).toEqual([]);
    expect((await call('POST', `/api/rooms/${code}/events`, { headers: gm, body: { from: 'gm', type: 'noted', payload: noted } })).status).toBe(200);
  });

  test('a player cannot raise a shadow for their own hunter, and the room is unchanged; the GM can', async () => {
    const { code, gm } = await newRoom();
    const shadow = { eid: 'd-gm-e10', to: [`${PLAYER}:h1`], shadow: { rank: 'C', archetype: 'brute', grade: 'Knight', monster: null, name: 'Ice Bear' } };
    expect(await call('POST', `/api/rooms/${code}/events`, { headers: token('p1'), body: { from: PLAYER, type: 'shadow', payload: shadow } })).toEqual({ status: 403, body: apiError('gmOnly') });
    expect((await call('GET', `/api/rooms/${code}`)).body.events).toEqual([]);
    expect((await call('POST', `/api/rooms/${code}/events`, { headers: gm, body: { from: 'gm', type: 'shadow', payload: shadow } })).status).toBe(200);
  });

  test('a player cannot open a story\'s chapter for their own hunter, and the room is unchanged', async () => {
    const { code } = await newRoom();
    const chapter = { eid: 'd-gm-e12', to: [`${PLAYER}:h1`], words: { title: 'THE DEEP ASKS', line: '' }, rewards: { points: 5 }, quest: null };
    expect(await call('POST', `/api/rooms/${code}/events`, { headers: token('p1'), body: { from: PLAYER, type: 'chapter', payload: chapter } })).toEqual({ status: 403, body: apiError('gmOnly') });
    expect((await call('GET', `/api/rooms/${code}`)).body.events).toEqual([]);
  });

  test('the largest chapter a GM can save, sent to the room\'s 24 hunters with the longest keys, is taken and reads back whole', async () => {
    const { code, gm } = await newRoom();
    const ev = newEvent('chapter', worstBody('2026-11-19T10:00:00.000Z') as never, { device: 'd-gm', now: Date.parse('2026-11-19T10:00:00.000Z'), rand: 0.5 })!;
    expect(chapterSize(worstChapter())).toBe(CHAPTER_MAX);
    expect((await call('POST', `/api/rooms/${code}/events`, { headers: gm, body: { from: 'd-gm', type: 'chapter', payload: ev.payload } })).status).toBe(200);
    const [back] = (await call('GET', `/api/rooms/${code}`, { headers: gm })).body.events;
    expect([back.type, back.payload]).toEqual(['chapter', ev.payload]);
  });

  test('a player cannot land the coin of their own call, and the room keeps only the call', async () => {
    const { code, gm } = await newRoom();
    expect((await call('POST', `/api/rooms/${code}/events`, { headers: token('p1'), body: { from: PLAYER, type: 'coinCall', payload: coinCall } })).status).toBe(200);
    const r = await call('POST', `/api/rooms/${code}/events`, { headers: token('p1'), body: { from: PLAYER, type: 'coinLand', payload: coinLand } });
    expect(r).toEqual({ status: 403, body: apiError('gmOnly') });
    expect((await call('GET', `/api/rooms/${code}`, { headers: gm })).body.events.map((e: any) => e.type)).toEqual(['coinCall']);
  });

  test('the GM lands a coin', async () => {
    const { code, gm } = await newRoom();
    expect((await call('POST', `/api/rooms/${code}/events`, { headers: gm, body: { from: 'gm', type: 'coinLand', payload: coinLand } })).status).toBe(200);
  });

  test('a player cannot start a Job Change chain on a hunter, even their own, and the room is unchanged', async () => {
    const { code } = await newRoom();
    const chain = { eid: 'd-player1-e9', to: [`${PLAYER}:h1`], job: 'Ranger', kind: 'issue' };
    const r = await call('POST', `/api/rooms/${code}/events`, { headers: token('p1'), body: { from: PLAYER, type: 'chain', payload: chain } });
    expect(r).toEqual({ status: 403, body: apiError('gmOnly') });
    expect((await call('GET', `/api/rooms/${code}`)).body.events).toEqual([]);
  });

  test('a player cannot answer its own solo run, and the room is unchanged; the GM\'s phone can', async () => {
    const { code, gm } = await newRoom();
    const answer = { eid: 'd-gm-e11', to: [`${PLAYER}:h1`], run: 'd-player1-e8', gate: 'g1', name: 'Den', verdict: 'cleared' };
    expect(await call('POST', `/api/rooms/${code}/events`, { headers: token('p1'), body: { from: PLAYER, type: 'soloAnswer', payload: answer } })).toEqual({ status: 403, body: apiError('gmOnly') });
    expect((await call('GET', `/api/rooms/${code}`)).body.events).toEqual([]);
    expect((await call('POST', `/api/rooms/${code}/events`, { headers: gm, body: { from: 'gm', type: 'soloAnswer', payload: answer } })).status).toBe(200);
  });

  test('a player cannot post capSet, and the GM can', async () => {
    const { code, gm } = await newRoom();
    const capEv = { eid: 'd-gm-cap1', to: [`${PLAYER}:h1`], cap: 'none' };
    expect(await call('POST', `/api/rooms/${code}/events`, { headers: token('p1'), body: { from: PLAYER, type: 'capSet', payload: capEv } })).toEqual({ status: 403, body: apiError('gmOnly') });
    expect((await call('GET', `/api/rooms/${code}`)).body.events).toEqual([]);
    expect((await call('POST', `/api/rooms/${code}/events`, { headers: gm, body: { from: 'gm', type: 'capSet', payload: capEv } })).status).toBe(200);
  });

  test('a player cannot post card, cardOpen, or cardGone, and the GM can', async () => {
    const { code, gm } = await newRoom();
    const cardEv = { eid: 'd-gm-c1', to: [`${PLAYER}:h1`], card: { id: 'c1', kind: 'handout', skin: 'paper', title: 'Note', private: true, sealed: true, openWhen: 'After Fight 1' } };
    const openEv = { eid: 'd-gm-c2', to: [`${PLAYER}:h1`], cardId: 'c1', body: 'Secret body.', lines: [] };
    const goneEv = { eid: 'd-gm-c3', to: [`${PLAYER}:h1`], cardId: 'c1' };
    for (const [type, payload] of [['card', cardEv], ['cardOpen', openEv], ['cardGone', goneEv]] as const) {
      expect(await call('POST', `/api/rooms/${code}/events`, { headers: token('p1'), body: { from: PLAYER, type, payload } })).toEqual({ status: 403, body: apiError('gmOnly') });
    }
    expect((await call('GET', `/api/rooms/${code}`)).body.events).toEqual([]);
    for (const [type, payload] of [['card', cardEv], ['cardOpen', openEv], ['cardGone', goneEv]] as const) {
      expect((await call('POST', `/api/rooms/${code}/events`, { headers: gm, body: { from: 'gm', type, payload } })).status).toBe(200);
    }
  });

  for (const [type, payload] of [['roll', roll], ['questUpdate', questUpdate], ['used', used], ['step', step], ['cast', cast], ['coinCall', coinCall], ['arm', arm], ['soloRun', soloRun], ['systemRaise', systemRaise]] as const) {
    test(`a player can send a ${type} event`, async () => {
      const { code } = await newRoom();
      const r = await call('POST', `/api/rooms/${code}/events`, { headers: token('p1'), body: { from: PLAYER, type, payload } });
      expect(r.status).toBe(200);
    });
  }

  for (const [type, payload] of [['roll', roll], ['questUpdate', questUpdate], ['used', used], ['step', step], ['cast', cast], ['coinCall', coinCall], ['arm', arm], ['soloRun', soloRun], ['systemRaise', systemRaise]] as const) {
    test(`a player cannot post a ${type} in another player's name, and the room is unchanged`, async () => {
      const { code } = await newRoom();
      const r = await call('POST', `/api/rooms/${code}/events`, { headers: token('p2'), body: { from: OTHER, type, payload } });
      expect(r).toEqual({ status: 403, body: apiError('notYourSheet') });
      expect((await call('GET', `/api/rooms/${code}`)).body.events).toEqual([]);
    });
  }

  test('a roll whose hunter key only starts with the sender\'s device id is refused', async () => {
    const { code } = await newRoom();
    const r = await call('POST', `/api/rooms/${code}/events`, { headers: token('p1'), body: { from: 'd-player', type: 'roll', payload: roll } });
    expect(r).toEqual({ status: 403, body: apiError('notYourSheet') });
  });

  // Each from the GM, so only the event itself is wrong. The reason code says which part.
  const refused: [string, unknown, string][] = [
    ['an unknown type', { from: 'gm', type: 'nuke', payload: system('one') }, 'type'],
    ['a type named after Object.prototype', { from: 'gm', type: '__proto__', payload: system('one') }, 'type'],
    ['a missing sender', { type: 'system', payload: system('one') }, 'sender'],
    ['a sender name over 40 characters', { from: 'x'.repeat(41), type: 'system', payload: system('one') }, 'sender'],
    ['no payload', { from: 'gm', type: 'system' }, 'payload'],
    ['no event id', { from: 'gm', type: 'system', payload: { title: 'one' } }, 'payload'],
    ['an award whose rewards are not an object', { from: 'gm', type: 'award', payload: { ...award(0), rewards: 'lots' } }, 'payload'],
    ['an award for no one', { from: 'gm', type: 'award', payload: { ...award(50), to: [] } }, 'payload'],
    ['an HP change for a target that is not a sheet key', { from: 'gm', type: 'hp', payload: { eid: 'd-gm-e3', to: ['__proto__'], hp: -5 } }, 'payload'],
    ['a status whose def is not an object', { from: 'gm', type: 'status', payload: { eid: 'd-gm-e4', to: [`${PLAYER}:h1`], add: 'burning' } }, 'payload'],
  ];
  for (const [what, body, reason] of refused) {
    test(`an event with ${what} is refused with its reason, and the room is unchanged`, async () => {
      const { code, gm } = await newRoom();
      expect(await call('POST', `/api/rooms/${code}/events`, { headers: gm, body })).toEqual({ status: 400, body: apiError('badEvent', { reason }) });
      expect((await call('GET', `/api/rooms/${code}`)).body.events).toEqual([]);
    });
  }

  test('the room keeps the parsed event: a field the type does not have never reaches a player', async () => {
    const { code, gm } = await newRoom();
    expect((await call('PUT', `/api/rooms/${code}/sheets/${PLAYER}:h1`, { headers: token(PLAYER), body: sheetOf(PLAYER, 'Kai') })).status).toBe(200);
    await call('POST', `/api/rooms/${code}/events`, { headers: gm, body: { from: 'gm', type: 'award', payload: { ...award(50), v: 2, junk: 'x'.repeat(1000) } } });
    const [ev] = (await call('GET', `/api/rooms/${code}?d=${PLAYER}`, { headers: token(PLAYER) })).body.events;
    expect(ev.payload).toEqual({ eid: 'd-gm-e2', to: [`${PLAYER}:h1`], rewards: { xp: 50, points: 0, gold: 0, crystal: 0, items: [], title: null, job: null, skills: [], statuses: [], boons: [] } });
  });

  test('an event sent again with its id (an answer that was lost) is one event: the room answers its first seq', async () => {
    const { code, gm } = await newRoom();
    const post = (payload: unknown, type = 'system') => call('POST', `/api/rooms/${code}/events`, { headers: gm, body: { from: 'gm', type, payload } });
    expect((await post(system('one', 'd-gm-a1'))).body).toEqual({ seq: 1 });
    expect((await post(system('two', 'd-gm-a2'))).body).toEqual({ seq: 2 });
    expect((await post(system('one', 'd-gm-a1'))).body).toEqual({ seq: 1 });
    expect((await post(system('three', 'd-gm-a3'))).body).toEqual({ seq: 3 });
    const all = await call('GET', `/api/rooms/${code}`);
    expect(all.body.events.map((e: any) => [e.seq, e.payload.eid])).toEqual([[1, 'd-gm-a1'], [2, 'd-gm-a2'], [3, 'd-gm-a3']]);
    const other = await newRoom();
    expect((await call('POST', `/api/rooms/${other.code}/events`, { headers: other.gm, body: { from: 'gm', type: 'system', payload: system('one', 'd-gm-a1') } })).body).toEqual({ seq: 1 });
  });

  test('another message under an id the room holds is refused (409 id taken) and not stored; the first, sent again, still answers its seq', async () => {
    const { code, gm } = await newRoom();
    const post = (payload: unknown, type = 'system') => call('POST', `/api/rooms/${code}/events`, { headers: gm, body: { from: 'gm', type, payload } });
    expect((await post(system('one', 'd-gm-a1'))).body).toEqual({ seq: 1 });
    expect(await post(system('another', 'd-gm-a1')), 'the same type with another body').toEqual({ status: 409, body: apiError('idTaken') });
    expect(await post(award(5, 'd-gm-a1'), 'award'), 'another type').toEqual({ status: 409, body: apiError('idTaken') });
    expect((await post(system('one', 'd-gm-a1'))).body).toEqual({ seq: 1 });
    const all = await call('GET', `/api/rooms/${code}`);
    expect(all.body.events.map((e: any) => [e.seq, e.type, e.payload.title])).toEqual([[1, 'system', 'one']]);
  });

  test('an offer ends once: a take back under the accept\'s id answers the accept\'s seq, and the room holds one end', async () => {
    const { code, gm } = await newRoom();
    const post = (from: string, type: string, payload: unknown, headers: Record<string, string> = token(from)) => call('POST', `/api/rooms/${code}/events`, { headers, body: { from, type, payload } });
    const offer = 'd-player1-mo1', end = `${offer}-e`, A = `${PLAYER}:h1`, B = `${OTHER}:h3`;
    const potion = { from: 'i2', item: { kind: 'adhoc', qty: 1, item: { name: 'Healing Potion' } } };
    expect((await post(PLAYER, 'offer', { eid: offer, by: A, to: [B], names: { by: 'Brakk', to: 'Mira' }, gives: { gold: 0, items: [potion] }, asks: { gold: 20, items: [] } })).body).toEqual({ seq: 1 });
    const answers = await Promise.all([
      post(OTHER, 'offerEnd', { eid: end, by: B, to: [A], offer, how: 'accept', gives: { gold: 20, items: [] } }),
      post(PLAYER, 'offerEnd', { eid: end, by: A, to: [B], offer, how: 'withdraw', gives: { gold: 0, items: [] } }),
      post('gm', 'offerStop', { eid: end, to: [A, B], offer }, gm),
    ]);
    expect(answers.map(a => a.body)).toEqual([{ seq: 2 }, { seq: 2 }, { seq: 2 }]);
    const all = await call('GET', `/api/rooms/${code}`, { headers: gm });
    expect(all.body.events.filter((e: any) => e.payload.eid === end)).toHaveLength(1);
    expect(all.body.events.map((e: any) => e.seq)).toEqual([1, 2]);
  });

  test('only the giver\'s phone may post its offer, only a hunter\'s own phone its end, and only the GM key a stop', async () => {
    const { code, gm } = await newRoom();
    const post = (from: string, type: string, payload: unknown, headers: Record<string, string> = token(from)) => call('POST', `/api/rooms/${code}/events`, { headers, body: { from, type, payload } });
    const offer = 'd-player1-mo2', A = `${PLAYER}:h1`, B = `${OTHER}:h3`;
    const body = { eid: offer, by: A, to: [B], names: { by: 'Brakk', to: 'Mira' }, gives: { gold: 5, items: [] }, asks: { gold: 0, items: [] } };
    expect(await post(OTHER, 'offer', body)).toEqual({ status: 403, body: apiError('notYourSheet') });
    expect(await post(OTHER, 'offerEnd', { eid: `${offer}-e`, by: A, to: [B], offer, how: 'withdraw', gives: { gold: 0, items: [] } })).toEqual({ status: 403, body: apiError('notYourSheet') });
    expect(await post(PLAYER, 'offerStop', { eid: `${offer}-e`, to: [A, B], offer })).toEqual({ status: 403, body: apiError('gmOnly') });
    expect(await post(PLAYER, 'roll', { ...roll, eid: `${offer}-e` })).toEqual({ status: 400, body: apiError('badEvent', { reason: 'payload' }) });
    expect((await post('gm', 'offerStop', { eid: `${offer}-e`, to: [A, B], offer }, gm)).status).toBe(200);
  });

  test('events posted at the same moment each take their own seq, and one id posted many times at once is stored once', async () => {
    const { code, gm } = await newRoom();
    const post = (eid: string) => call('POST', `/api/rooms/${code}/events`, { headers: gm, body: { from: 'gm', type: 'system', payload: system('n', eid) } });
    const answers = await Promise.all([...Array.from({ length: 8 }, (_, i) => post(`d-gm-b${i}`)), ...Array.from({ length: 6 }, () => post('d-gm-same'))]);
    expect(answers.every(a => a.status === 200)).toBe(true);
    const seqs = answers.map(a => a.body.seq as number);
    expect(new Set(seqs.slice(0, 8)).size).toBe(8);
    expect(new Set(seqs.slice(8)).size).toBe(1);
    const all = await call('GET', `/api/rooms/${code}`);
    expect(all.body.events.map((e: any) => e.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(all.body.events.filter((e: any) => e.payload.eid === 'd-gm-same')).toHaveLength(1);
  });

  test('a poll answer says where to ask from next, and whether the page was full', async () => {
    const { code, gm } = await newRoom();
    for (let i = 1; i <= 3; i++) await call('POST', `/api/rooms/${code}/events`, { headers: gm, body: { from: 'gm', type: 'system', payload: system('n', `d-gm-e${i}`) } });
    expect((await call('GET', `/api/rooms/${code}?after=1`)).body).toMatchObject({ next: 3, more: false });
    expect((await call('GET', `/api/rooms/${code}?after=3`)).body).toMatchObject({ next: 3, more: false });
  });

  test('a body that is not JSON is refused', async () => {
    const { code } = await newRoom();
    expect((await call('POST', `/api/rooms/${code}/events`, { body: '{nope' })).status).toBe(400);
    expect((await call('POST', `/api/rooms/${code}/events`, { body: '[1,2]' })).status).toBe(400);
  });

  test('a body over 64 KB is refused', async () => {
    const { code, gm } = await newRoom();
    const r = await call('POST', `/api/rooms/${code}/events`, { headers: gm, body: { from: 'gm', type: 'system', payload: { text: 'x'.repeat(70_000) } } });
    expect(r.status).toBe(413);
  });
});

describe('what each phone gets of the room (notes-5-trade.md 4.1)', () => {
  const THIRD = 'd-player3', A = `${PLAYER}:h1`, B = `${OTHER}:h3`;
  // bag lines by reference (item sync PR 2): a custom sword and potions whose defs the sheet carries, so the server names them on a face
  const SWORD_ID = 'c:cat-servertest00:ironsword0000000', POTION_ID = 'c:cat-servertest00:healingpotion000';
  const sword = { kind: 'ref', id: 'i1', defId: SWORD_ID, qty: 1 };
  const potions = { kind: 'ref', id: 'i2', defId: POTION_ID, qty: 3 };
  const defs = { [SWORD_ID]: { name: 'Iron Sword', rar: 'rare', type: 'weapon', slot: 'weapon', dice: '1d8', attack: 'strike', bonus: {}, desc: '', armor: 0, resist: 0 }, [POTION_ID]: { name: 'Healing Potion', rar: 'common', type: 'consumable', slot: null, dice: '', bonus: {}, desc: '', armor: 0, resist: 0 } };
  /** Mira, with a worn sword and three potions in her bag. */
  const mira = { from: OTHER, data: { hunter: { id: 'h3', name: 'Mira', level: 4, job: 'Healer', items: [sword, potions], equipped: { weapon: 'i1' } }, defs } };
  const offer = (eid: string) => ({ eid, by: A, to: [B], names: { by: 'Kai', to: 'Mira' }, gives: { gold: 5, items: [] }, asks: { gold: 0, items: [] } });
  /** A room with Kai's and Mira's sheets, a third player's, and an offer from Kai to Mira that Mira refused. */
  async function tradeRoom() {
    const { code, gm } = await newRoom();
    for (const [dev, body] of [[PLAYER, sheetOf(PLAYER, 'Kai')], [OTHER, mira], [THIRD, sheetOf(THIRD, 'Eldrin')]] as const) {
      expect((await call('PUT', `/api/rooms/${code}/sheets/${dev}:${dev === OTHER ? 'h3' : 'h1'}`, { headers: token(dev), body })).status).toBe(200);
    }
    const post = (from: string, type: string, payload: unknown, headers: Record<string, string> = token(from)) => call('POST', `/api/rooms/${code}/events`, { headers, body: { from, type, payload } });
    expect((await post('gm', 'system', system('Welcome', 'd-gm-w1'), gm)).body).toEqual({ seq: 1 });
    expect((await post(PLAYER, 'offer', offer('d-player1-mo1'))).body).toEqual({ seq: 2 });
    expect((await post(OTHER, 'offerEnd', { eid: 'd-player1-mo1-e', by: B, to: [A], offer: 'd-player1-mo1', how: 'refuse', gives: { gold: 0, items: [] } })).body).toEqual({ seq: 3 });
    const poll = (dev: string | null, headers: Record<string, string> = dev ? token(dev) : {}, after = 0) => call('GET', `/api/rooms/${code}?after=${after}${dev ? `&d=${dev}` : ''}`, { headers });
    return { code, gm, post, poll };
  }
  const eids = (r: Reply): string[] => r.body.events.map((e: any) => e.payload.eid);

  test('a player\'s poll carries its own sheet whole and the other players\' as faces: name, level, job and unworn bag lines', async () => {
    const { poll } = await tradeRoom();
    const sheets = (await poll(PLAYER)).body.sheets;
    expect(sheets[A].data).toMatchObject({ hunter: { id: 'h1', name: 'Kai' } });
    expect(sheets[B].data).toEqual({ face: { name: 'Mira', level: 4, job: 'Healer', bag: [{ id: 'i2', qty: 3, defId: POTION_ID, name: 'Healing Potion', rar: 'common' }] } });
    expect(sheets[`${THIRD}:h1`].data).toEqual({ face: { name: 'Eldrin', level: 1, job: null, bag: [] } });
  });

  test('with the GM\'s trading switch off, a player\'s faces carry no bag lines; turned on again, they do', async () => {
    const { code, gm, poll } = await tradeRoom();
    const rules = (on: boolean) => call('PUT', `/api/rooms/${code}/sheets/_rules`, { headers: gm, body: { from: 'gm', data: roomRulesOf({ trade: { on } }) } });
    expect((await rules(false)).status).toBe(200);
    expect((await poll(PLAYER)).body.sheets[B].data).toEqual({ face: { name: 'Mira', level: 4, job: 'Healer', bag: null } });
    expect((await rules(true)).status).toBe(200);
    expect((await poll(PLAYER)).body.sheets[B].data.face.bag).toEqual([{ id: 'i2', qty: 3, defId: POTION_ID, name: 'Healing Potion', rar: 'common' }]);
  });

  test('the GM\'s poll carries every sheet whole and every message, sealed ones too', async () => {
    const { gm, poll } = await tradeRoom();
    const r = await poll(null, gm);
    expect(r.body.sheets[B].data.hunter).toMatchObject({ name: 'Mira', items: [{ id: 'i1' }, { id: 'i2' }] });
    expect(eids(r)).toEqual(['d-gm-w1', 'd-player1-mo1', 'd-player1-mo1-e']);
  });

  test('a sealed message reaches the GM and its hunters\' phones and no other: an offer and its end reach Kai\'s and Mira\'s phones', async () => {
    const { poll } = await tradeRoom();
    for (const dev of [PLAYER, OTHER]) expect(eids(await poll(dev))).toEqual(['d-gm-w1', 'd-player1-mo1', 'd-player1-mo1-e']);
  });

  test('a third player\'s phone gets neither an offer between two others nor its end', async () => {
    const { poll } = await tradeRoom();
    expect(eids(await poll(THIRD))).toEqual(['d-gm-w1']);
  });

  test('a weigh reaches only its hunter\'s phone: the GM\'s poll and Kai\'s carry it, Mira\'s, a third player\'s and an unproven poll do not', async () => {
    const { gm, post, poll } = await tradeRoom();
    expect((await post('gm', 'weigh', { eid: 'd-gm-wt1', to: [A], total: 2, force: 20 }, gm)).body).toEqual({ seq: 4 });
    expect(eids(await poll(null, gm))).toContain('d-gm-wt1');
    expect(eids(await poll(PLAYER))).toContain('d-gm-wt1');
    for (const r of [await poll(OTHER), await poll(THIRD), await poll(null), await poll(PLAYER, token('thief'))]) expect(eids(r)).not.toContain('d-gm-wt1');
  });

  test('a word reaches the GM and not the other player: Kai\'s word and the GM\'s answer reach the GM\'s poll and Kai\'s, never Mira\'s, a third player\'s or an unproven poll', async () => {
    const { gm, post, poll } = await tradeRoom();
    expect((await post(PLAYER, 'word', { eid: 'd-player1-wd1', by: A, name: 'Kai', text: 'Can my shadow scout the gate?' })).body).toEqual({ seq: 4 });
    expect((await post('gm', 'wordBack', { eid: 'd-gm-wb1', to: [A], re: 'd-player1-wd1', text: 'Yes.' }, gm)).body).toEqual({ seq: 5 });
    for (const r of [await poll(null, gm), await poll(PLAYER)]) expect(eids(r).slice(-2)).toEqual(['d-player1-wd1', 'd-gm-wb1']);
    for (const r of [await poll(OTHER), await poll(THIRD), await poll(null), await poll(OTHER, token('thief'))]) {
      expect(eids(r)).not.toContain('d-player1-wd1');
      expect(eids(r)).not.toContain('d-gm-wb1');
    }
  });

  test('a secret quest and its progress reach only its hunter and the GM: Mira\'s quest, her progress and her sheet holding it reach the GM\'s poll and hers; Kai\'s, a third player\'s and an unproven poll get neither message and her sheet as a face', async () => {
    const { code, gm, post, poll } = await tradeRoom();
    const quest = { kind: 'side', title: 'Unmask the traitor', objectives: [{ label: 'Clues', target: 2, progress: 0 }], secret: true };
    expect((await post('gm', 'quest', { eid: 'd-gm-q1', to: [B], quest }, gm)).body).toEqual({ seq: 4 });
    const held = { ...quest, id: 'q4', from: 'gm', status: 'active', issuedAt: '2026-11-22T10:00:00.000Z' };
    expect((await call('PUT', `/api/rooms/${code}/sheets/${B}`, { headers: token(OTHER), body: { from: OTHER, data: { hunter: { ...mira.data.hunter, quests: [held] } } } })).status).toBe(200);
    const update = { eid: 'd-player2-qu1', by: B, name: 'Mira', questId: 'q4', title: 'Unmask the traitor', kind: 'side', status: 'active', objectives: [{ label: 'Clues', target: 2, progress: 1 }], secret: true };
    expect((await post(OTHER, 'questUpdate', update)).body).toEqual({ seq: 5 });
    for (const r of [await poll(null, gm), await poll(OTHER)]) {
      expect(eids(r).slice(-2)).toEqual(['d-gm-q1', 'd-player2-qu1']);
      expect(r.body.sheets[B].data.hunter.quests.map((q: any) => [q.title, q.secret])).toEqual([['Unmask the traitor', true]]);
    }
    for (const r of [await poll(PLAYER), await poll(THIRD), await poll(null), await poll(PLAYER, token('thief'))]) {
      expect(eids(r)).not.toContain('d-gm-q1');
      expect(eids(r)).not.toContain('d-player2-qu1');
      expect(JSON.stringify(r.body)).not.toContain('Unmask the traitor');
    }
  });

  test('a secret quest to two hunters is refused, and the room is unchanged', async () => {
    const { gm, post, poll } = await tradeRoom();
    const r = await post('gm', 'quest', { eid: 'd-gm-q2', to: [A, B], quest: { kind: 'side', title: 'Unmask the traitor', secret: true } }, gm);
    expect(r).toEqual({ status: 400, body: apiError('badEvent', { reason: 'payload' }) });
    expect(eids(await poll(null, gm))).toEqual(['d-gm-w1', 'd-player1-mo1', 'd-player1-mo1-e']);
  });

  test('a player cannot send another\'s word nor answer one, and the room is unchanged', async () => {
    const { post, poll, gm } = await tradeRoom();
    expect((await post(OTHER, 'word', { eid: 'd-player2-wd1', by: A, name: 'Kai', text: 'Not me' })).status).toBe(403);
    expect(await post(PLAYER, 'wordBack', { eid: 'd-player1-wb1', to: [A], re: 'd-player1-wd1', text: 'Yes.' })).toEqual({ status: 403, body: apiError('gmOnly') });
    expect(eids(await poll(null, gm))).toEqual(['d-gm-w1', 'd-player1-mo1', 'd-player1-mo1-e']);
  });

  test('a player cannot weigh their own hunter\'s dice, and the room is unchanged', async () => {
    const { post, poll, gm } = await tradeRoom();
    expect(await post(PLAYER, 'weigh', { eid: 'd-player1-wt1', to: [A], total: 5, force: 20 })).toEqual({ status: 403, body: apiError('gmOnly') });
    expect(eids(await poll(null, gm))).not.toContain('d-player1-wt1');
  });

  test('a poll without a proven device gets faces and no sealed message, and so does one with another phone\'s token', async () => {
    const { poll } = await tradeRoom();
    for (const r of [await poll(null), await poll(OTHER, token('thief'))]) {
      expect(eids(r)).toEqual(['d-gm-w1']);
      expect(r.body.sheets[B].data).toHaveProperty('face');
      expect(r.body.sheets[A].data).toHaveProperty('face');
    }
  });

  test('the cursor passes a sealed message a phone did not get, so its next poll starts after it', async () => {
    const { gm, post, poll } = await tradeRoom();
    const first = await poll(THIRD);
    expect(first.body).toMatchObject({ next: 3, more: false });
    expect((await post('gm', 'system', system('Later', 'd-gm-w2'), gm)).body).toEqual({ seq: 4 });
    const later = await poll(THIRD, token(THIRD), first.body.next);
    expect(eids(later)).toEqual(['d-gm-w2']);
    expect(later.body.next).toBe(4);
  });

  test('a phone back after a removal polls before its sheet binds it again: its cursor stops short of the offer sealed to it, and the poll after its push gets the offer', async () => {
    const { code, gm, post, poll } = await tradeRoom();
    expect((await call('DELETE', `/api/rooms/${code}/sheets/${B}`, { headers: gm })).status).toBe(200);
    expect((await post(PLAYER, 'offer', offer('d-player1-mo3'))).body).toEqual({ seq: 4 });
    expect((await post('gm', 'system', system('Later', 'd-gm-w3'), gm)).body).toEqual({ seq: 5 });
    const back = await poll(OTHER, token(OTHER), 3);
    expect([eids(back), back.body.next, back.body.more]).toEqual([[], 3, false]);
    expect((await call('DELETE', `/api/rooms/${code}/kicks/${B}`, { headers: gm })).status).toBe(200);
    expect((await call('PUT', `/api/rooms/${code}/sheets/${B}`, { headers: token(OTHER), body: mira })).status).toBe(200);
    const proven = await poll(OTHER, token(OTHER), back.body.next);
    expect([eids(proven), proven.body.next]).toEqual([['d-player1-mo3', 'd-gm-w3'], 5]);
    const thief = await poll(OTHER, token('thief'), 3);
    expect([eids(thief), thief.body.next], 'a phone that names Mira\'s device without her token is held there too, and learns nothing more').toEqual([[], 3]);
  });

  test('a poll binds no phone: before its first write a phone gets no message sealed to its hunter, and a thief who polled first cannot write for it', async () => {
    const { code, gm } = await newRoom();
    const NEW = 'd-player4', D = `${NEW}:h1`;
    await call('PUT', `/api/rooms/${code}/sheets/${A}`, { headers: token(PLAYER), body: sheetOf(PLAYER, 'Kai') });
    const toNew = { ...offer('d-player1-mo2'), to: [D] };
    expect((await call('POST', `/api/rooms/${code}/events`, { headers: token(PLAYER), body: { from: PLAYER, type: 'offer', payload: toNew } })).body).toEqual({ seq: 1 });
    expect(eids(await call('GET', `/api/rooms/${code}?after=0&d=${NEW}`, { headers: token('thief') }))).toEqual([]);
    expect(eids(await call('GET', `/api/rooms/${code}?after=0&d=${NEW}`, { headers: token(NEW) }))).toEqual([]);
    expect((await call('PUT', `/api/rooms/${code}/sheets/${D}`, { headers: token(NEW), body: sheetOf(NEW, 'Rin') })).status).toBe(200);
    expect(eids(await call('GET', `/api/rooms/${code}?after=0&d=${NEW}`, { headers: token(NEW) }))).toEqual(['d-player1-mo2']);
    expect(await call('PUT', `/api/rooms/${code}/sheets/${D}`, { headers: token('thief'), body: sheetOf(NEW, 'Mallory') })).toEqual({ status: 403, body: apiError('notYourSheet') });
    expect((await call('GET', `/api/rooms/${code}`, { headers: gm })).body.sheets[D].data.hunter.name).toBe('Rin');
  });

  test('a face pushed as a sheet is refused, and the room is unchanged', async () => {
    const { code, gm } = await newRoom();
    const face = { from: PLAYER, data: { face: { name: 'Kai', level: 99, job: null, bag: [] } } };
    expect(await call('PUT', `/api/rooms/${code}/sheets/${A}`, { headers: token(PLAYER), body: face })).toEqual({ status: 400, body: apiError('badSheet') });
    expect((await call('GET', `/api/rooms/${code}`, { headers: gm })).body.sheets).toEqual({});
  });
});

describe('a phone\'s hold on its hunters (SMX-sync-5)', () => {
  const VIC = 'd-vic1', ONE = `${VIC}:h1`, TWO = `${VIC}:h2`;
  const chapter = (eid: string, to: string) => ({ eid, to: [to], words: { title: 'SECRET CHAPTER', line: '' }, rewards: { points: 5 }, quest: null });
  const two = (name: string, id: string) => ({ from: VIC, data: { hunter: { id, name } } });
  /** A room where the victim's phone holds two hunters, Kai and Rin, and the GM has sent Rin a sealed chapter. */
  async function victimRoom() {
    const { code, gm } = await newRoom();
    for (const [key, body] of [[ONE, two('Kai', 'h1')], [TWO, two('Rin', 'h2')]] as const) {
      expect((await call('PUT', `/api/rooms/${code}/sheets/${key}`, { headers: token(VIC), body })).status).toBe(200);
    }
    expect((await call('POST', `/api/rooms/${code}/events`, { headers: gm, body: { from: 'd-gm', type: 'chapter', payload: chapter('d-gm-c1', TWO) } })).body).toEqual({ seq: 1 });
    const poll = (headers: Record<string, string>) => call('GET', `/api/rooms/${code}?after=0&d=${VIC}`, { headers });
    const push = (headers: Record<string, string>, name: string) => call('PUT', `/api/rooms/${code}/sheets/${TWO}`, { headers, body: two(name, 'h2') });
    return { code, gm, poll, push };
  }
  const titles = (r: Reply): string[] => r.body.events.map((e: any) => e.payload.words?.title ?? e.payload.title);

  test('after the GM removes one of a phone\'s two hunters, another phone polling with its id gets only faces and no sealed chapter, and the player still writes the other', async () => {
    const { code, gm, poll, push } = await victimRoom();
    expect((await call('DELETE', `/api/rooms/${code}/sheets/${ONE}`, { headers: gm })).status).toBe(200);
    const thief = await poll(token('thief'));
    expect(titles(thief)).toEqual([]);
    expect(thief.body.sheets[TWO].data).toEqual({ face: { name: 'Rin', level: 1, job: null, bag: [] } });
    expect(await push(token('thief'), 'Mallory')).toEqual({ status: 403, body: apiError('notYourSheet') });
    expect((await push(token(VIC), 'Rin')).status).toBe(200);
    expect(titles(await poll(token(VIC)))).toEqual(['SECRET CHAPTER']);
  });

  test('after the GM releases a phone, another phone that polls first with its id reads no sealed chapter and takes nothing: the player\'s new phone writes and holds it', async () => {
    const { code, gm, poll, push } = await victimRoom();
    expect((await call('POST', `/api/rooms/${code}/release`, { headers: gm, body: { device: VIC } })).body).toEqual({ ok: true });
    const thief = await poll(token('thief'));
    expect(titles(thief)).toEqual([]);
    expect(thief.body.sheets[TWO].data).toHaveProperty('face');
    expect((await push(token('newphone'), 'Rin')).status).toBe(200);
    expect(titles(await poll(token('newphone')))).toEqual(['SECRET CHAPTER']);
    expect(await push(token('thief'), 'Mallory')).toEqual({ status: 403, body: apiError('notYourSheet') });
    expect(await push(token(VIC), 'Rin')).toEqual({ status: 403, body: apiError('notYourSheet') });
  });

  test('removing a phone\'s last hunter frees it: once the GM allows it back, the player\'s new phone may push it', async () => {
    const { code, gm } = await newRoom();
    const path = `/api/rooms/${code}/sheets/${ONE}`;
    expect((await call('PUT', path, { headers: token(VIC), body: two('Kai', 'h1') })).status).toBe(200);
    expect((await call('DELETE', path, { headers: gm })).status).toBe(200);
    expect((await call('DELETE', `/api/rooms/${code}/kicks/${ONE}`, { headers: gm })).status).toBe(200);
    expect((await call('PUT', path, { headers: token('newphone'), body: two('Kai', 'h1') })).status).toBe(200);
    expect(await call('PUT', path, { headers: token(VIC), body: two('Kai', 'h1') })).toEqual({ status: 403, body: apiError('notYourSheet') });
  });
});

describe('sheets', () => {
  const sheet = (name: string) => sheetOf(PLAYER, name, { level: 1 });

  test('a player sheet reaches the GM whole', async () => {
    const { code, gm } = await newRoom();
    const put = await call('PUT', `/api/rooms/${code}/sheets/${PLAYER}:h1`, { headers: token('p1'), body: sheet('Kai') });
    expect(put).toEqual({ status: 200, body: { ok: true } });
    const room = await call('GET', `/api/rooms/${code}`, { headers: gm });
    expect(room.body.sheets[`${PLAYER}:h1`].data).toMatchObject({ hunter: { id: 'h1', name: 'Kai', level: 1 } });
  });

  test('another device cannot overwrite a sheet it does not own', async () => {
    const { code, gm } = await newRoom();
    await call('PUT', `/api/rooms/${code}/sheets/${PLAYER}:h1`, { headers: token('p1'), body: sheet('Kai') });
    const steal = await call('PUT', `/api/rooms/${code}/sheets/${PLAYER}:h1`, { headers: token('thief'), body: sheet('Mallory') });
    expect(steal).toEqual({ status: 403, body: apiError('notYourSheet') });
    const room = await call('GET', `/api/rooms/${code}`, { headers: gm });
    expect(room.body.sheets[`${PLAYER}:h1`].data.hunter.name).toBe('Kai');
  });

  test('a sheet the GM removed cannot be pushed straight back, until the GM allows it', async () => {
    const { code, gm } = await newRoom();
    const path = `/api/rooms/${code}/sheets/${PLAYER}:h1`;
    await call('PUT', path, { headers: token('p1'), body: sheet('Kai') });
    expect((await call('DELETE', path, { headers: gm })).status).toBe(200);
    expect((await call('GET', `/api/rooms/${code}`)).body.sheets).toEqual({});
    expect(await call('PUT', path, { headers: token('p1'), body: sheet('Kai') })).toEqual({ status: 403, body: apiError('removed') });
    expect((await call('DELETE', `/api/rooms/${code}/kicks/${PLAYER}:h1`, { headers: gm })).status).toBe(200);
    expect((await call('PUT', path, { headers: token('p1'), body: sheet('Kai') })).status).toBe(200);
  });

  test('the removal a player\'s next poll reads is written by the same request that removes the sheet, and lifted by Allow back', async () => {
    const { code, gm } = await newRoom();
    const key = `${PLAYER}:h1`, path = `/api/rooms/${code}/sheets/${key}`;
    await call('PUT', path, { headers: token('p1'), body: sheet('Kai') });
    const removed = await call('DELETE', path, { headers: gm });
    expect(removed.body.kicked.names).toEqual({ [key]: 'Kai' });
    const polled = await call('GET', `/api/rooms/${code}?after=0`);
    expect(Object.keys(polled.body.docs.kicked.data.keys)).toEqual([key]);
    const allowed = await call('DELETE', `/api/rooms/${code}/kicks/${key}`, { headers: gm });
    expect(allowed.body.kicked).toEqual({ keys: {}, names: {} });
    expect((await call('GET', `/api/rooms/${code}?after=0`)).body.docs.kicked.data.keys).toEqual({});
  });

  test('not even the GM can write the removal doc by hand', async () => {
    const { code, gm } = await newRoom();
    const r = await call('PUT', `/api/rooms/${code}/sheets/_kicked`, { headers: gm, body: { from: 'd-gm', data: { keys: {}, names: {} } } });
    expect(r).toEqual({ status: 403, body: apiError('serverDoc') });
  });

  test('a player cannot remove a sheet', async () => {
    const { code } = await newRoom();
    const path = `/api/rooms/${code}/sheets/${OTHER}:h1`;
    await call('PUT', path, { headers: token('p2'), body: sheetOf(OTHER, 'Bo') });
    expect((await call('DELETE', path, { headers: token('p1') })).status).toBe(403);
  });

  test('room documents are GM only and are listed apart from hunter sheets', async () => {
    const { code, gm } = await newRoom();
    const path = `/api/rooms/${code}/sheets/_fight`, ended = { id: 'e1', active: false, ended: true, at: '2026-11-12T12:00:00.000Z' };
    expect((await call('PUT', path, { body: { from: PLAYER, data: ended } })).status).toBe(403);
    expect((await call('PUT', path, { headers: gm, body: { from: 'gm', data: ended } })).status).toBe(200);
    const room = await call('GET', `/api/rooms/${code}`);
    expect(room.body.docs.fight.data).toEqual(ended);
    expect(room.body.sheets).toEqual({});
  });

  test(`a room doc of ${DOC_MAX} characters is stored, and one of a character more is refused as too large`, async () => {
    const { code, gm } = await newRoom();
    const path = `/api/rooms/${code}/sheets/_rules`;
    /** The room's rules, padded with a field the parser drops, so the doc's JSON is `n` characters long. */
    const padded = (n: number) => { const d = { ...RULES_DOC, pad: '' }; d.pad = 'x'.repeat(n - JSON.stringify(d).length); return d; };
    expect(JSON.stringify(padded(DOC_MAX)).length).toBe(DOC_MAX);
    expect((await call('PUT', path, { headers: gm, body: { from: 'gm', data: padded(DOC_MAX + 1) } }))).toEqual({ status: 413, body: apiError('tooLarge') });
    expect((await call('GET', `/api/rooms/${code}`)).body.docs).toEqual({});
    expect((await call('PUT', path, { headers: gm, body: { from: 'gm', data: padded(DOC_MAX) } })).status).toBe(200);
    expect((await call('GET', `/api/rooms/${code}`)).body.docs.rules.data).toEqual(RULES_DOC);
  });

  test(`a sheet push of ${SHEET_MAX} characters, the bound a player's phone counts by, is taken, and one of a character more is refused as too large`, async () => {
    const { code } = await newRoom();
    /** The push's data, padded in the hunter's notes so its JSON is `n` characters long. */
    const padded = (n: number) => { const d = { hunter: { id: 'h1', notes: '' } }; d.hunter.notes = 'x'.repeat(n - JSON.stringify(d).length); return d; };
    expect(JSON.stringify(padded(SHEET_MAX)).length).toBe(SHEET_MAX);
    const put = (n: number) => call('PUT', `/api/rooms/${code}/sheets/${PLAYER}:h1`, { headers: token('p1'), body: { from: PLAYER, data: padded(n) } });
    expect(await put(SHEET_MAX + 1)).toEqual({ status: 413, body: apiError('tooLarge') });
    expect((await put(SHEET_MAX)).status).toBe(200);
  });

  test('a sheet whose data is not an object is refused', async () => {
    const { code } = await newRoom();
    const r = await call('PUT', `/api/rooms/${code}/sheets/${PLAYER}:h1`, { headers: token('p1'), body: { from: PLAYER, data: 'hello' } });
    expect(r).toEqual({ status: 400, body: apiError('badSheet') });
  });

  test('the 25th hunter is told the room is full', async () => {
    const { code } = await newRoom();
    for (let i = 0; i < 24; i++) {
      const dev = `d-full${i}`;
      const r = await call('PUT', `/api/rooms/${code}/sheets/${dev}:h1`, { headers: token(dev), body: sheetOf(dev, 'H' + i) });
      expect(r.status).toBe(200);
    }
    const r = await call('PUT', `/api/rooms/${code}/sheets/d-late:h1`, { headers: token('late'), body: sheetOf('d-late', 'Late') });
    expect(r).toEqual({ status: 413, body: apiError('roomFull') });
  });

  const badSheets: [string, string, unknown, Record<string, unknown>][] = [
    ['a hunter id that is not the one in its key', `${PLAYER}:h1`, sheetOf(PLAYER, 'Kai', { id: 'h2' }), apiError('badSheet')],
    ['no hunter id', `${PLAYER}:h1`, { from: PLAYER, data: { hunter: { name: 'Kai' } } }, apiError('badSheet')],
    ['a key without the device', 'h1', sheetOf(PLAYER, 'Kai'), apiError('badHunterId')],
    ['a sender that is not a device id', `${PLAYER}:h1`, { ...sheetOf(PLAYER, 'Kai'), from: 'not a device!' }, apiError('badSheet')],
  ];
  for (const [what, key, body, error] of badSheets) {
    test(`a sheet with ${what} is refused, and the room is unchanged`, async () => {
      const { code } = await newRoom();
      expect(await call('PUT', `/api/rooms/${code}/sheets/${key}`, { headers: token('p1'), body })).toEqual({ status: 400, body: error });
      expect((await call('GET', `/api/rooms/${code}`)).body.sheets).toEqual({});
    });
  }

  test('the room keeps the repaired sheet: a huge name is cut and a __proto__ key is gone', async () => {
    const { code, gm } = await newRoom();
    const body = `{"from":"${PLAYER}","data":{"hunter":{"__proto__":{"admin":true},"id":"h1","name":"${'x'.repeat(1000)}"}}}`;
    expect((await call('PUT', `/api/rooms/${code}/sheets/${PLAYER}:h1`, { headers: token('p1'), body })).status).toBe(200);
    const data = (await call('GET', `/api/rooms/${code}`, { headers: gm })).body.sheets[`${PLAYER}:h1`].data.hunter;
    expect([data.name.length, data.admin, Object.hasOwn(data, '__proto__')]).toEqual([60, undefined, false]);
  });

  const badDocs: [string, string, unknown][] = [
    ['a name the app does not publish', '_nope', { enabled: true, playerPick: true }],
    ['a name Object.prototype has', '_constructor', { enabled: true, playerPick: true }],
    ['solo switch that is not true or false', '_rules', { ov: { solo: { personal: 'yes' } } }],
    ['the old build doc', '_build', { enabled: true, playerPick: true }],
    ['a running fight without its rows', '_fight', { id: 'e1', by: 'd-gm', active: true, ended: false, at: '', now: 0, currentId: null, ahead: [], grid: { w: 20, h: 14 }, log: [] }],
    ['the old encounter doc', '_encounter', { id: 'e1', active: false, ended: true, at: '' }],
  ];
  for (const [what, name, data] of badDocs) {
    test(`a room doc with ${what} is refused, and the room is unchanged`, async () => {
      const { code, gm } = await newRoom();
      expect(await call('PUT', `/api/rooms/${code}/sheets/${name}`, { headers: gm, body: { from: 'gm', data } })).toEqual({ status: 400, body: apiError('badDoc') });
      expect((await call('GET', `/api/rooms/${code}`)).body.docs).toEqual({});
    });
  }
});

const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ', DIGITS = '23456789';
/** A code no other run of these tests has made, so a database kept between runs never holds it. */
const someCode = (): RoomCode => parseRoomCode(Array.from({ length: 5 }, () => CHARS[Math.floor(Math.random() * CHARS.length)]).join('') + DIGITS[Math.floor(Math.random() * DIGITS.length)])!;
const KAI_KEY = parseSheetKey(`${PLAYER}:h1`)!, KAI_PHONE = parseDeviceId(PLAYER)!;

describe('a room\'s expiry and the sweep', () => {
  test('a room used 180 days ago is still there; a millisecond later the sweep removes it, its sheets with it', async () => {
    const st = await freshStore(), code = someCode(), t0 = Date.now(), sheet = parseSheet(KAI_KEY, sheetOf(PLAYER, 'Kai').data)!;
    try {
      expect(await st.create(code, 'hash', t0)).toBe(true);
      expect(await st.pushSheet(code, KAI_KEY, KAI_PHONE, sheet, t0)).toBe('stored');
      expect(await st.sweep(t0 + ROOM_TTL_MS)).not.toContain(code);
      expect(await st.exists(code, t0 + ROOM_TTL_MS)).toBe(true);
      expect(await st.exists(code, t0 + ROOM_TTL_MS + 1)).toBe(false);
      expect(await st.sweep(t0 + ROOM_TTL_MS + 1)).toContain(code);
      expect(await st.create(code, 'hash', t0 + ROOM_TTL_MS + 1)).toBe(true);
      expect((await st.board(code)).sheets).toEqual({});
    } finally { await st.close(); }
  });

  test('a new room under the code of one that expired shows the GM none of the old room\'s phones as present', async () => {
    const st = await freshStore(), code = someCode(), t0 = Date.now(), later = t0 + ROOM_TTL_MS + 1;
    try {
      await st.create(code, 'hash', t0);
      st.see(code, KAI_PHONE, t0);
      expect([...st.presence(code).keys()]).toEqual([KAI_PHONE]);
      await st.sweep(later);
      await st.create(code, 'hash', later);
      expect([...st.presence(code).keys()]).toEqual([]);
    } finally { await st.close(); }
  });

  test('creating a room sweeps the expired ones: after 31 days the old code is no longer a room', async () => {
    const { code } = await newRoom();
    const realNow = Date.now, t0 = realNow();
    try {
      Date.now = () => t0 + ROOM_TTL_MS + 1;
      expect((await call('POST', '/api/rooms')).status).toBe(200);
      Date.now = () => t0;
      expect(await call('GET', `/api/rooms/${code}?peek=1`)).toEqual({ status: 200, body: { exists: false } });
    } finally { Date.now = realNow; }
  });
});

describe('a room keeps every message it took (notes-5-trade.md 13, ruling 3)', () => {
  const GM_PHONE = parseDeviceId('d-gm')!;
  const told = (n: number) => parseEvent('system', { eid: `d-gm-s${n}`, title: `Message ${n}` })!;
  /** Every event of the room, read page by page from the start as a phone's cursor reads it. */
  async function all(st: Store, code: RoomCode): Promise<StoredEvent[]> {
    const out: StoredEvent[] = [];
    for (let after = 0; ;) { const p = await st.events(code, after); out.push(...p.events); if (!p.more) return out; after = p.next; }
  }

  // Over two full pages (ROOM_PAGE = 200) exercises multi-page paging, retention of seq 1, and resend deduplication
  // without 2,000 sequential Postgres transactions timing out in CI. The 20,000-event memory bound is covered below.
  const EXTRA = ROOM_PAGE * 2 + 5;
  test(`a phone that reads from the start after ${EXTRA} more messages still reads the first, and a resend of it is not stored again`, async () => {
    const st = await freshStore(), code = someCode(), t0 = Date.now(), first = parseEvent('award', award(10, 'd-gm-first'))!;
    try {
      await st.create(code, 'hash', t0);
      expect(await st.addEvent(code, GM_PHONE, first, t0)).toBe(1);
      for (let n = 1; n <= EXTRA; n++) await st.addEvent(code, GM_PHONE, told(n), t0);
      expect(String((await st.events(code, 0)).events[0]?.payload.eid), 'the award is the first message a phone reads from the start').toBe('d-gm-first');
      expect(await st.addEvent(code, GM_PHONE, first, t0), 'the outbox sends the award again: the room answers its seq').toBe(1);
      const events = await all(st, code);
      expect([events.length, events.filter(e => e.payload.eid === 'd-gm-first').length]).toEqual([EXTRA + 1, 1]);
    } finally { await st.close(); }
    // Even 405 sequential Postgres transactions can exceed 5 s on a loaded CI runner.
  }, 15_000);

  test('a memory room past its bound refuses a new message as full and forgets none; a resend of a message it holds still answers', async () => {
    const st = memoryStore(), server = serverOf(openDatabase(st));
    const made = await call('POST', '/api/rooms', { server }), code = parseRoomCode(made.body.code)!, gm = { 'x-gm-key': made.body.gmKey };
    try {
      for (let n = 1; n <= MEM_EVENTS; n++) await st.addEvent(code, GM_PHONE, told(n), Date.now());
      const post = (payload: unknown) => call('POST', `/api/rooms/${code}/events`, { server, headers: gm, body: { from: 'd-gm', type: 'system', payload } });
      expect(await post({ eid: 'd-gm-late', title: 'One too many' })).toEqual({ status: 413, body: apiError('roomFull') });
      expect(await post({ eid: 'd-gm-s1', title: 'Message 1' }), 'a message the room holds is that message again').toEqual({ status: 200, body: { seq: 1 } });
      const events = await all(st, code);
      expect([events.length, events[0]?.payload.eid, events.at(-1)?.seq]).toEqual([MEM_EVENTS, 'd-gm-s1', MEM_EVENTS]);
    } finally { await st.close(); }
  });
});

describe('a Postgres that does not answer', () => {
  test('rooms are not kept in memory: every room route answers 503, never "no such room", and health says why', async () => {
    const db = database(NO_PG, postgresStore, 60_000), server = serverOf(db);
    try {
      const health = await call('GET', '/api/health', { server });
      expect(health.status).toBe(503);
      expect(health.body).toMatchObject({ ok: false, db: 'postgres', error: 'ERR_POSTGRES_CONNECTION_REFUSED' });
      expect(Number.isNaN(Date.parse(health.body.since))).toBe(false);
      for (const [method, path] of [['POST', '/api/rooms'], ['GET', '/api/rooms/ABCD23?peek=1'], ['GET', '/api/rooms/ABCD23?after=0'], ['GET', `/api/catalogs/${catalogIdOf('down_pg_catalog_key_1234' as CatalogKey)}`]] as const) {
        expect(await call(method, path, { server })).toEqual({ status: 503, body: apiError('noDatabase') });
      }
    } finally { await db.close(); }
  });

  test('when Postgres answers again, rooms are served without a restart', async () => {
    let tries = 0, answered = (): void => {};
    const second = new Promise<void>(resolve => { answered = resolve; });
    const open = async (): Promise<Store> => {
      tries++;
      if (tries === 1) throw Object.assign(new Error('Failed to connect'), { code: 'ERR_POSTGRES_CONNECTION_REFUSED' });
      answered();
      return memoryStore();
    };
    const db = database('postgres://later', open, 5), server = serverOf(db);
    try {
      expect((await call('POST', '/api/rooms', { server })).status).toBe(503);
      await second;
      expect((await call('GET', '/api/health', { server })).body).toEqual({ ok: true, db: 'postgres' });
      expect((await call('POST', '/api/rooms', { server })).status).toBe(200);
    } finally { await db.close(); }
  });
});

describe('a database the server shuts (SMX-sync-7)', () => {
  const closedHealth = { status: 503, body: { ok: false, db: 'postgres', error: 'closed' } };

  test('shut while Postgres is still answering its first try: the store that try opens is closed, and no room is served', async () => {
    let answer = (_: Store): void => {}, closes = 0;
    const store: Store = { ...memoryStore(), kind: 'postgres', close: async () => { closes++; } };
    const db = database('postgres://later', () => new Promise<Store>(resolve => { answer = resolve; }), 60_000), server = serverOf(db);
    const closing = db.close();
    answer(store);
    await closing;
    expect((await db.now()).at).toBe('closed');
    expect(closes).toBe(1);
    expect(await call('GET', '/api/health', { server })).toEqual(closedHealth);
    expect(await call('POST', '/api/rooms', { server })).toEqual({ status: 503, body: apiError('noDatabase') });
  });

  test('shut while Postgres does not answer: no other try is made', async () => {
    let tries = 0;
    const open = async (): Promise<Store> => { tries++; throw Object.assign(new Error('Failed to connect'), { code: 'ERR_POSTGRES_CONNECTION_REFUSED' }); };
    const db = database('postgres://never', open, 5), server = serverOf(db);
    expect((await db.now()).at).toBe('down');
    await db.close();
    await new Promise(resolve => setTimeout(resolve, 40));
    expect(tries).toBe(1);
    expect(await call('GET', '/api/health', { server })).toEqual(closedHealth);
  });

  test('shut when ready: its store is closed once, and health and every room route answer 503', async () => {
    let closes = 0;
    const db = openDatabase({ ...memoryStore(), kind: 'postgres', close: async () => { closes++; } }), server = serverOf(db);
    expect((await call('POST', '/api/rooms', { server })).status).toBe(200);
    await db.close();
    await db.close();
    expect(closes).toBe(1);
    expect(await call('GET', '/api/health', { server })).toEqual(closedHealth);
    expect(await call('POST', '/api/rooms', { server })).toEqual({ status: 503, body: apiError('noDatabase') });
  });
});

describe('a removal is one record, the room\'s', () => {
  test('a server started again over the same rooms still refuses the removed sheet for 20 seconds, then takes it', async () => {
    const st = await freshStore(), first = serverOf(openDatabase(st));
    const again = PG ? await postgresStore(PG) : st, restarted = serverOf(openDatabase(again));
    const realNow = Date.now, t0 = realNow();
    try {
      Date.now = () => t0;
      const made = await call('POST', '/api/rooms', { server: first }), gm = { 'x-gm-key': made.body.gmKey };
      const path = `/api/rooms/${made.body.code}/sheets/${PLAYER}:h1`, kai = sheetOf(PLAYER, 'Kai');
      expect((await call('PUT', path, { server: first, headers: token('p1'), body: kai })).status).toBe(200);
      expect((await call('DELETE', path, { server: first, headers: gm })).status).toBe(200);
      Date.now = () => t0 + 19_000;
      expect(await call('PUT', path, { server: restarted, headers: token('p1'), body: kai })).toEqual({ status: 403, body: apiError('removed') });
      Date.now = () => t0 + 21_000;
      expect((await call('PUT', path, { server: restarted, headers: token('p1'), body: kai })).status).toBe(200);
    } finally {
      Date.now = realNow;
      await st.close();
      if (again !== st) await again.close();
    }
  });
});

describe('requests at the same moment (audit BUG-sync-6, AW-sync-2)', () => {
  const MIRA = 'd-player3';
  const keyOf = (dev: string) => `${dev}:h1`;
  /**
   * A room on a store whose every answer takes a turn of the event loop, as a database's does, so two requests sent
   * together run their store calls in turn about. `asked` names each call the server made of the store.
   */
  async function slowRoom() {
    const st = await freshStore(), asked: string[] = [];
    const slow = new Proxy(st, {
      get(target, name, receiver) {
        const v: unknown = Reflect.get(target, name, receiver);
        if (typeof v !== 'function' || name === 'see' || name === 'presence') return v;
        return async (...args: unknown[]) => { asked.push(String(name)); await new Promise(r => setTimeout(r, 0)); return v.apply(target, args); };
      },
    });
    const server = serverOf(openDatabase(slow));
    const made = await call('POST', '/api/rooms', { server }), code: string = made.body.code, gm = { 'x-gm-key': made.body.gmKey as string };
    return {
      asked,
      close: () => st.close(),
      push: (dev: string, name: string) => call('PUT', `/api/rooms/${code}/sheets/${keyOf(dev)}`, { server, headers: token(dev), body: sheetOf(dev, name) }),
      remove: (dev: string) => call('DELETE', `/api/rooms/${code}/sheets/${keyOf(dev)}`, { server, headers: gm }),
      allowBack: (dev: string) => call('DELETE', `/api/rooms/${code}/kicks/${keyOf(dev)}`, { server, headers: gm }),
      poll: () => call('GET', `/api/rooms/${code}?after=0`, { server, headers: gm }),
    };
  }

  test('two hunters the GM removes at the same moment are both removed: the room\'s record names both and neither pushes straight back', async () => {
    const room = await slowRoom();
    try {
      expect((await room.push(PLAYER, 'Kai')).status).toBe(200);
      expect((await room.push(OTHER, 'Bo')).status).toBe(200);
      const answers = await Promise.all([room.remove(PLAYER), room.remove(OTHER)]);
      expect(answers.map(a => a.status)).toEqual([200, 200]);
      const polled = await room.poll();
      expect(polled.body.sheets).toEqual({});
      expect(polled.body.docs.kicked.data.names).toEqual({ [keyOf(PLAYER)]: 'Kai', [keyOf(OTHER)]: 'Bo' });
      expect(await room.push(PLAYER, 'Kai')).toEqual({ status: 403, body: apiError('removed') });
      expect(await room.push(OTHER, 'Bo')).toEqual({ status: 403, body: apiError('removed') });
    } finally { await room.close(); }
  });

  test('an Allow back and another removal at the same moment both hold: the allowed hunter pushes again, the removed one does not', async () => {
    const room = await slowRoom();
    try {
      expect((await room.push(PLAYER, 'Kai')).status).toBe(200);
      expect((await room.push(OTHER, 'Bo')).status).toBe(200);
      expect((await room.remove(PLAYER)).status).toBe(200);
      const answers = await Promise.all([room.allowBack(PLAYER), room.remove(OTHER)]);
      expect(answers.map(a => a.status)).toEqual([200, 200]);
      expect(Object.keys((await room.poll()).body.docs.kicked.data.keys)).toEqual([keyOf(OTHER)]);
      expect((await room.push(PLAYER, 'Kai')).status).toBe(200);
      expect(await room.push(OTHER, 'Bo')).toEqual({ status: 403, body: apiError('removed') });
    } finally { await room.close(); }
  });

  test('a push that arrives with the GM\'s removal of the same hunter never leaves the sheet in the room', async () => {
    const room = await slowRoom();
    try {
      expect((await room.push(PLAYER, 'Kai')).status).toBe(200);
      await Promise.all([room.push(PLAYER, 'Kai'), room.remove(PLAYER)]);
      expect((await room.poll()).body.sheets).toEqual({});
    } finally { await room.close(); }
  });

  test(`two hunters joining a room of ${ROOM_SHEETS - 1} at the same moment: one is taken, the other is told the room is full`, async () => {
    const room = await slowRoom();
    try {
      for (let i = 0; i < ROOM_SHEETS - 1; i++) expect((await room.push(`d-full${i}`, 'H' + i)).status).toBe(200);
      const answers = await Promise.all([room.push(PLAYER, 'Kai'), room.push(MIRA, 'Mira')]);
      expect(answers.map(a => a.status).sort()).toEqual([200, 413]);
      expect(Object.keys((await room.poll()).body.sheets)).toHaveLength(ROOM_SHEETS);
    } finally { await room.close(); }
  });

  test('a player\'s sheet push, the GM\'s removal and Allow back ask the store for no room board: only a poll reads the room whole', async () => {
    const room = await slowRoom();
    try {
      room.asked.length = 0;
      expect((await room.push(PLAYER, 'Kai')).status).toBe(200);
      expect((await room.remove(PLAYER)).status).toBe(200);
      expect((await room.allowBack(PLAYER)).status).toBe(200);
      expect(room.asked).not.toContain('board');
      expect((await room.poll()).status).toBe(200);
      expect(room.asked).toContain('board');
    } finally { await room.close(); }
  });
});

describe('a write for a phone carries its token', () => {
  test('a sheet pushed with no device token is refused, and the room is unchanged', async () => {
    const { code } = await newRoom();
    expect(await call('PUT', `/api/rooms/${code}/sheets/${PLAYER}:h1`, { body: sheetOf(PLAYER, 'Kai') })).toEqual({ status: 403, body: apiError('notYourSheet') });
    expect((await call('GET', `/api/rooms/${code}`)).body.sheets).toEqual({});
  });

  test('a roll posted with no device token is refused, and the room is unchanged', async () => {
    const { code } = await newRoom();
    expect(await call('POST', `/api/rooms/${code}/events`, { body: { from: PLAYER, type: 'roll', payload: roll } })).toEqual({ status: 403, body: apiError('notYourSheet') });
    expect((await call('GET', `/api/rooms/${code}`)).body.events).toEqual([]);
  });

  test('a phone whose id is not of the app\'s form needs a token too: no write goes unowned', async () => {
    const { code } = await newRoom();
    const odd = 'phone7', path = `/api/rooms/${code}/sheets/${odd}:h1`;
    expect((await call('PUT', path, { body: sheetOf(odd, 'Kai') })).status).toBe(403);
    expect((await call('PUT', path, { headers: token('mine'), body: sheetOf(odd, 'Kai') })).status).toBe(200);
    expect(await call('PUT', path, { headers: token('thief'), body: sheetOf(odd, 'Mallory') })).toEqual({ status: 403, body: apiError('notYourSheet') });
  });

  test('the GM\'s key writes without a token', async () => {
    const { code, gm } = await newRoom();
    expect((await call('POST', `/api/rooms/${code}/events`, { headers: gm, body: { from: 'gm', type: 'system', payload: system('one') } })).status).toBe(200);
  });
});

const pgOnly = PG ? describe : describe.skip;
pgOnly('Postgres rows (with DATABASE_URL)', () => {
  test('a sheet and an event are kept as JSON objects, not as strings of JSON', async () => {
    const { code, gm } = await newRoom();
    await call('PUT', `/api/rooms/${code}/sheets/${PLAYER}:h1`, { headers: token('p1'), body: sheetOf(PLAYER, 'Kai') });
    await call('POST', `/api/rooms/${code}/events`, { headers: gm, body: { from: 'gm', type: 'system', payload: system('one') } });
    const sql = new Bun.SQL(PG!);
    try {
      expect((await sql`SELECT jsonb_typeof(data) AS t FROM sheets WHERE room = ${code}`).map(r => r.t)).toEqual(['object']);
      expect((await sql`SELECT jsonb_typeof(payload) AS t FROM events WHERE room = ${code}`).map(r => r.t)).toEqual(['object']);
    } finally { await sql.close(); }
  });

  test('a row an older build wrote as a string of JSON is read again after a start', async () => {
    const { code, gm } = await newRoom();
    const sql = new Bun.SQL(PG!), sheet = JSON.stringify(sheetOf(PLAYER, 'Kai').data);
    try {
      await sql`INSERT INTO sheets (room, hid, at, from_id, data) VALUES (${code}, ${PLAYER + ':h1'}, ${Date.now()}, ${PLAYER}, ${sheet}::jsonb)`;
      expect((await sql`SELECT jsonb_typeof(data) AS t FROM sheets WHERE room = ${code}`).map(r => r.t)).toEqual(['string']);
    } finally { await sql.close(); }
    const started = await postgresStore(PG!);
    try { expect((await call('GET', `/api/rooms/${code}`, { headers: gm, server: serverOf(openDatabase(started)) })).body.sheets[`${PLAYER}:h1`].data).toMatchObject(sheetOf(PLAYER, 'Kai').data); }
    finally { await started.close(); }
  });

  test('a row no parser of this build reads is left out, and the room still answers', async () => {
    const { code } = await newRoom();
    const sql = new Bun.SQL(PG!);
    try { await sql`INSERT INTO sheets (room, hid, at, from_id, data) VALUES (${code}, ${PLAYER + ':h1'}, ${Date.now()}, ${PLAYER}, ${{ nothing: true }}::jsonb)`; }
    finally { await sql.close(); }
    const r = await call('GET', `/api/rooms/${code}`);
    expect([r.status, r.body.sheets]).toEqual([200, {}]);
  });

  test('a catalog is stored as a JSONB object, not as a string of JSON', async () => {
    const key = `pg_jsonb_cat_key_${Date.now()}` as CatalogKey, id = catalogIdOf(key);
    const put = await call('PUT', `/api/catalogs/${id}`, { headers: { 'x-catalog-key': key }, body: { ifRev: 0, data: { items: {}, statuses: {}, shop: null } } });
    expect(put).toEqual({ status: 200, body: { id, rev: 1 } });
    const sql = new Bun.SQL(PG!);
    try {
      expect((await sql`SELECT jsonb_typeof(data) AS t FROM catalogs WHERE id = ${id}`).map(r => r.t)).toEqual(['object']);
    } finally { await sql.close(); }
  });
});

describe('GM item catalogs (item sync PR 3)', () => {
  let seq = 0;
  const freshKey = (tag: string): { key: CatalogKey; id: CatalogId; hdr: Record<string, string> } => {
    const key = `catkey_${tag}_${Date.now()}_${++seq}`.padEnd(28, 'x') as CatalogKey;
    const id = catalogIdOf(key);
    return { key, id, hdr: { 'x-catalog-key': key } };
  };
  const itemDef = (name: string, rar: 'common' | 'rare' | 'epic' = 'rare', desc = '') =>
    itemDefDataOf(parseItem({ name, rar, type: 'misc', slot: null, qty: 1, dice: '', bonus: {}, desc })!);
  const gwStatus = { label: 'Grievous Wounds', desc: 'Receives less healing.', ops: [{ op: 'share' as const, on: 'healed' as const, pct: -70 }] };
  const potionId = builtInItemId('health-potion');
  const swordId = SHOP_ITEMS[0]!.defId === potionId ? SHOP_ITEMS[1]!.defId : SHOP_ITEMS[0]!.defId;

  test('PUT creates at rev 1, updates on matching ifRev, GET returns the whole doc, and wrong or non-derived keys get 403', async () => {
    const { id, hdr } = freshKey('crud');
    const other = freshKey('other');
    const relicId = customItemDefId(id, 'relic00000000001');
    const doc1: CatalogDoc = { items: { [relicId]: itemDef('Sun Relic', 'epic') }, statuses: { grievous: gwStatus }, shop: null };
    const doc2: CatalogDoc = { items: { [relicId]: itemDef('Moon Relic', 'epic') }, statuses: { grievous: gwStatus }, shop: [relicId] };

    // Missing, wrong, or non-derived catalog keys are refused 403
    expect(await call('PUT', `/api/catalogs/${id}`, { body: { ifRev: 0, data: doc1 } })).toEqual({ status: 403, body: apiError('badCatalogKey') });
    expect(await call('PUT', `/api/catalogs/${id}`, { headers: other.hdr, body: { ifRev: 0, data: doc1 } })).toEqual({ status: 403, body: apiError('badCatalogKey') });
    expect(await call('PUT', '/api/catalogs/cat-notderived00000000', { headers: hdr, body: { ifRev: 0, data: doc1 } })).toEqual({ status: 403, body: apiError('badCatalogKey') });
    expect(await call('GET', `/api/catalogs/${id}`, { headers: other.hdr })).toEqual({ status: 403, body: apiError('badCatalogKey') });
    expect(await call('PUT', '/api/catalogs/bad-id', { headers: hdr, body: { ifRev: 0, data: doc1 } })).toEqual({ status: 400, body: apiError('badCatalog') });

    // Nonexistent catalog: GET is 404 and PUT with ifRev > 0 is 409 with rev 0
    expect(await call('GET', `/api/catalogs/${id}`, { headers: hdr })).toEqual({ status: 404, body: apiError('noSuchCatalog') });
    expect(await call('PUT', `/api/catalogs/${id}`, { headers: hdr, body: { ifRev: 1, data: doc1 } })).toEqual({ status: 409, body: apiError('revConflict', { rev: 0 }) });

    // Foreign custom key in doc is refused 400
    const foreignId = customItemDefId(other.id, 'foreign000000001');
    expect(await call('PUT', `/api/catalogs/${id}`, { headers: hdr, body: { ifRev: 0, data: { items: { [foreignId]: itemDef('Stolen') }, statuses: {}, shop: null } } }))
      .toEqual({ status: 400, body: apiError('badCatalog') });

    // Create with ifRev: 0 -> rev 1
    expect(await call('PUT', `/api/catalogs/${id}`, { headers: hdr, body: { ifRev: 0, data: doc1 } })).toEqual({ status: 200, body: { id, rev: 1 } });
    expect(await call('GET', `/api/catalogs/${id}`, { headers: hdr })).toEqual({ status: 200, body: { id, rev: 1, data: doc1 } });

    // Stale ifRev (0 or 99) -> 409 with current rev 1
    expect(await call('PUT', `/api/catalogs/${id}`, { headers: hdr, body: { ifRev: 0, data: doc2 } })).toEqual({ status: 409, body: apiError('revConflict', { rev: 1 }) });
    expect(await call('PUT', `/api/catalogs/${id}`, { headers: hdr, body: { ifRev: 99, data: doc2 } })).toEqual({ status: 409, body: apiError('revConflict', { rev: 1 }) });

    // Matching ifRev: 1 -> rev 2, and GET reflects the update
    expect(await call('PUT', `/api/catalogs/${id}`, { headers: hdr, body: { ifRev: 1, data: doc2 } })).toEqual({ status: 200, body: { id, rev: 2 } });
    expect(await call('GET', `/api/catalogs/${id}`, { headers: hdr })).toEqual({ status: 200, body: { id, rev: 2, data: doc2 } });

    // Two concurrent updates at ifRev: 2: exactly one wins (rev 3) and the other gets 409 with rev 3
    const race = await Promise.all([
      call('PUT', `/api/catalogs/${id}`, { headers: hdr, body: { ifRev: 2, data: doc1 } }),
      call('PUT', `/api/catalogs/${id}`, { headers: hdr, body: { ifRev: 2, data: doc2 } }),
    ]);
    expect(race.map(r => r.status).sort()).toEqual([200, 409]);
    expect(race.find(r => r.status === 200)!.body).toEqual({ id, rev: 3 });
    expect(race.find(r => r.status === 409)!.body).toEqual(apiError('revConflict', { rev: 3 }));
  });

  test('catalog PUT accepts up to 256 KiB (past the 64 KiB room cap) and refuses over 256 KiB with 413; room routes keep 64 KiB', async () => {
    const { id, hdr } = freshKey('size');
    // ~130 KiB catalog (200 items × ~650 bytes each): well past 64 KiB, well under 256 KiB
    const items: CatalogDoc['items'] = {};
    for (let i = 0; i < 200; i++) {
      items[customItemDefId(id, `bigitem${String(i).padStart(9, '0')}`)] = itemDef(`Big ${i}`, 'rare', 'd'.repeat(500));
    }
    const medium: CatalogDoc = { items, statuses: {}, shop: null };
    const mediumBytes = new TextEncoder().encode(JSON.stringify(medium)).length;
    expect(mediumBytes).toBeGreaterThan(100_000);
    expect(mediumBytes).toBeLessThan(CATALOG_MAX);
    expect(await call('PUT', `/api/catalogs/${id}`, { headers: hdr, body: { ifRev: 0, data: medium } })).toEqual({ status: 200, body: { id, rev: 1 } });

    // Over CATALOG_MAX (256 KiB) inside data -> 413
    const overData = { items: {}, statuses: {}, shop: null, pad: 'x'.repeat(CATALOG_MAX + 50) };
    expect(await call('PUT', `/api/catalogs/${id}`, { headers: hdr, body: { ifRev: 1, data: overData } })).toEqual({ status: 413, body: apiError('tooLarge') });

    // Over CATALOG_BODY_MAX raw body -> 413
    expect(await call('PUT', `/api/catalogs/${id}`, { headers: hdr, body: `{"ifRev":1,"data":{"items":{},"statuses":{},"shop":null},"pad":"${'y'.repeat(CATALOG_MAX + 2000)}"}` }))
      .toEqual({ status: 413, body: apiError('tooLarge') });

    // Non-catalog route (/catalog/read) still enforces 64 KiB MAX_BODY
    const { code } = await newRoom();
    expect((await call('POST', `/api/rooms/${code}/catalog/read`, { body: { ids: [], pad: 'z'.repeat(70_000) } })).status).toBe(413);
  });

  test('linking a room requires both keys, and one catalog PUT moves the pointer of two linked rooms', async () => {
    const { id, hdr } = freshKey('link');
    const other = freshKey('linkother');
    const roomA = await newRoom();
    const roomB = await newRoom();
    const doc1: CatalogDoc = { items: {}, statuses: {}, shop: null };
    const doc2: CatalogDoc = { items: { [potionId]: itemDef('Super Potion', 'rare') }, statuses: { grievous: gwStatus }, shop: [potionId] };

    // Room with no catalog omits catalog pointer and answers 404 on /catalog/read
    expect((await call('GET', `/api/rooms/${roomA.code}`)).body.catalog).toBeUndefined();
    expect(await call('POST', `/api/rooms/${roomA.code}/catalog/read`, { body: { ids: [] } })).toEqual({ status: 404, body: apiError('noSuchCatalog') });

    // Missing GM key -> 403 gmOnly; missing/wrong catalog key -> 403 badCatalogKey; missing catalog -> 404 noSuchCatalog
    expect(await call('PUT', `/api/rooms/${roomA.code}/catalog`, { headers: hdr, body: { id } })).toEqual({ status: 403, body: apiError('gmOnly') });
    expect(await call('PUT', `/api/rooms/${roomA.code}/catalog`, { headers: roomA.gm, body: { id } })).toEqual({ status: 403, body: apiError('badCatalogKey') });
    expect(await call('PUT', `/api/rooms/${roomA.code}/catalog`, { headers: { ...roomA.gm, ...other.hdr }, body: { id } })).toEqual({ status: 403, body: apiError('badCatalogKey') });
    expect(await call('PUT', `/api/rooms/${roomA.code}/catalog`, { headers: { ...roomA.gm, ...hdr }, body: { id } })).toEqual({ status: 404, body: apiError('noSuchCatalog') });

    // Create catalog, link both Room A and Room B
    expect((await call('PUT', `/api/catalogs/${id}`, { headers: hdr, body: { ifRev: 0, data: doc1 } })).status).toBe(200);
    expect(await call('PUT', `/api/rooms/${roomA.code}/catalog`, { headers: { ...roomA.gm, ...hdr }, body: { id } })).toEqual({ status: 200, body: { id, rev: 1 } });
    expect(await call('PUT', `/api/rooms/${roomB.code}/catalog`, { headers: { ...roomB.gm, ...hdr }, body: { id } })).toEqual({ status: 200, body: { id, rev: 1 } });
    expect((await call('GET', `/api/rooms/${roomA.code}`)).body.catalog).toEqual({ id, rev: 1 });
    expect((await call('GET', `/api/rooms/${roomB.code}`)).body.catalog).toEqual({ id, rev: 1 });

    // One PUT moves the pointer in BOTH rooms (even unopened Room B)
    expect(await call('PUT', `/api/catalogs/${id}`, { headers: hdr, body: { ifRev: 1, data: doc2 } })).toEqual({ status: 200, body: { id, rev: 2 } });
    expect((await call('GET', `/api/rooms/${roomA.code}`)).body.catalog).toEqual({ id, rev: 2 });
    expect((await call('GET', `/api/rooms/${roomB.code}`)).body.catalog).toEqual({ id, rev: 2 });
  });

  test('POST /api/rooms/:code/catalog/read returns only built-in overrides, shop items, and asked own custom ids, naming missing/foreign ids in gone', async () => {
    const { id, hdr } = freshKey('read');
    const other = freshKey('readother');
    const { code, gm } = await newRoom();
    const shopCustom = customItemDefId(id, 'shopcustom000001');
    const askedCustom = customItemDefId(id, 'askedcustom00002');
    const secretCustom = customItemDefId(id, 'secretcustom0003');
    const missingCustom = customItemDefId(id, 'missingcustom004');
    const foreignCustom = customItemDefId(other.id, 'foreigncustom005');
    const doc: CatalogDoc = {
      items: {
        [potionId]: itemDef('Edited Potion', 'common'),
        [shopCustom]: itemDef('Shop Dagger', 'rare'),
        [askedCustom]: itemDef('Asked Ring', 'epic'),
        [secretCustom]: itemDef('GM Secret Loot', 'epic'),
      },
      statuses: { grievous: gwStatus },
      shop: [swordId, shopCustom],
    };
    expect((await call('PUT', `/api/catalogs/${id}`, { headers: hdr, body: { ifRev: 0, data: doc } })).status).toBe(200);
    expect((await call('PUT', `/api/rooms/${code}/catalog`, { headers: { ...gm, ...hdr }, body: { id } })).status).toBe(200);

    // Asking for nothing returns built-in overrides + shop custom items + statuses + shop (never askedCustom or secretCustom)
    const emptyRead = await call('POST', `/api/rooms/${code}/catalog/read`, { body: { ids: [] } });
    expect(emptyRead.status).toBe(200);
    expect(emptyRead.body.id).toBe(id);
    expect(emptyRead.body.rev).toBe(1);
    expect(emptyRead.body.statuses).toEqual({ grievous: gwStatus });
    expect(emptyRead.body.shop).toEqual([swordId, shopCustom]);
    expect(Object.keys(emptyRead.body.defs).sort()).toEqual([potionId, shopCustom].sort());
    expect(emptyRead.body.gone).toEqual([]);

    // Asking for askedCustom, missingCustom, foreignCustom, and unedited built-in swordId
    const read = await call('POST', `/api/rooms/${code}/catalog/read`, { body: { ids: [askedCustom, missingCustom, foreignCustom, swordId] } });
    expect(read.status).toBe(200);
    expect(Object.keys(read.body.defs).sort()).toEqual([potionId, shopCustom, askedCustom].sort());
    expect(read.body.defs[secretCustom]).toBeUndefined();
    expect(read.body.gone).toEqual([missingCustom, foreignCustom]);

    // Over 400 ids or invalid id -> 400 badCatalog
    const tooMany = Array.from({ length: CATALOG_READ_MAX + 1 }, (_, i) => customItemDefId(id, `over${String(i).padStart(12, '0')}`));
    expect(await call('POST', `/api/rooms/${code}/catalog/read`, { body: { ids: tooMany } })).toEqual({ status: 400, body: apiError('badCatalog') });
    expect(await call('POST', `/api/rooms/${code}/catalog/read`, { body: { ids: ['bad-id'] } })).toEqual({ status: 400, body: apiError('badCatalog') });
    expect(await call('POST', `/api/rooms/${code}/catalog/read`, { body: { ids: 'not-array' } })).toEqual({ status: 400, body: apiError('badCatalog') });
  });

  test('a room poll reads only catalogPointer (never loading the catalog blob) and fills FaceLine names/rarities from sheet defs only', async () => {
    const st = await freshStore(), asked: string[] = [];
    const spy = new Proxy(st, {
      get(target, name, receiver) {
        const v: unknown = Reflect.get(target, name, receiver);
        if (typeof v !== 'function' || name === 'see' || name === 'presence') return v;
        return async (...args: unknown[]) => { asked.push(String(name)); return v.apply(target, args); };
      },
    });
    const server = serverOf(openDatabase(spy));
    try {
      const { id, hdr } = freshKey('noblog');
      const liveId = customItemDefId(id, 'livecatalog00001');
      const deletedId = customItemDefId(id, 'deleteditem00002');
      const made = await call('POST', '/api/rooms', { server }), code = made.body.code as string, gm = { 'x-gm-key': made.body.gmKey as string };
      const doc: CatalogDoc = { items: { [liveId]: itemDef('Live Blade', 'rare') }, statuses: {}, shop: null };
      expect((await call('PUT', `/api/catalogs/${id}`, { server, headers: hdr, body: { ifRev: 0, data: doc } })).status).toBe(200);
      expect((await call('PUT', `/api/rooms/${code}/catalog`, { server, headers: { ...gm, ...hdr }, body: { id } })).status).toBe(200);

      // Push Mira's sheet with: built-in potion, live catalog item (no sheet def), deleted custom item (with sheet def), and adhoc item
      const miraBody = {
        from: OTHER,
        data: {
          hunter: {
            id: 'h3',
            name: 'Mira',
            level: 3,
            job: null,
            items: [
              { kind: 'ref', id: 'i1', defId: potionId, qty: 2 },
              { kind: 'ref', id: 'i2', defId: liveId, qty: 1 },
              { kind: 'ref', id: 'i3', defId: deletedId, qty: 1 },
              { kind: 'adhoc', id: 'i4', qty: 1, item: itemDef('Rope', 'common') },
            ],
            equipped: {},
          },
          defs: { [deletedId]: itemDef('Old Relic', 'epic') },
        },
      };
      expect((await call('PUT', `/api/rooms/${code}/sheets/${OTHER}:h3`, { server, headers: token(OTHER), body: miraBody })).status).toBe(200);
      expect((await call('PUT', `/api/rooms/${code}/sheets/${PLAYER}:h1`, { server, headers: token(PLAYER), body: sheetOf(PLAYER, 'Kai') })).status).toBe(200);

      asked.length = 0;
      const poll = await call('GET', `/api/rooms/${code}?after=0&d=${PLAYER}`, { server, headers: token(PLAYER) });
      expect(poll.status).toBe(200);
      expect(poll.body.catalog).toEqual({ id, rev: 1 });
      expect(asked).toContain('catalogPointer');
      expect(asked).not.toContain('getCatalog');
      expect(asked).not.toContain('roomCatalog');
      expect(poll.body.sheets[`${OTHER}:h3`].data.face.bag).toEqual([
        { id: 'i1', qty: 2, defId: potionId },
        { id: 'i2', qty: 1, defId: liveId },
        { id: 'i3', qty: 1, defId: deletedId, name: 'Old Relic', rar: 'epic' },
        { id: 'i4', qty: 1, name: 'Rope', rar: 'common' },
      ]);
    } finally { await st.close(); }
  });

  test('sweep keeps catalogs linked by a live room and unlinked catalogs within 180 days, and sweeps expired unlinked or dead-room catalogs', async () => {
    const st = await freshStore();
    try {
      const t0 = Date.parse('2026-11-01T12:00:00.000Z');
      const liveRoomCode = parseRoomCode('LV2345')!;
      const deadRoomCode = parseRoomCode('DD2345')!;
      const cLive = freshKey('sweeplive');
      const cDead = freshKey('sweepdead');
      const cUnlinkedOld = freshKey('sweepold');
      const cUnlinkedFresh = freshKey('sweepfresh');
      const emptyDoc: CatalogDoc = { items: {}, statuses: {}, shop: null };

      await st.create(liveRoomCode, 'gm-live', t0);
      await st.create(deadRoomCode, 'gm-dead', t0);
      for (const c of [cLive, cDead, cUnlinkedOld]) {
        expect(await st.putCatalog(c.id, sha256Hex(c.key), 0, emptyDoc, t0)).toEqual({ ok: true, rev: 1 });
      }
      expect(await st.linkCatalog(liveRoomCode, cLive.id, sha256Hex(cLive.key), t0)).toEqual({ ok: true, pointer: { id: cLive.id, rev: 1 } });
      expect(await st.linkCatalog(deadRoomCode, cDead.id, sha256Hex(cDead.key), t0)).toEqual({ ok: true, pointer: { id: cDead.id, rev: 1 } });

      // Touch liveRoomCode at day 25 and create a fresh unlinked catalog at day 25
      const day = 24 * 3600 * 1000;
      expect(await st.touch(liveRoomCode, t0 + 25 * day)).toBe(true);
      expect(await st.putCatalog(cUnlinkedFresh.id, sha256Hex(cUnlinkedFresh.key), 0, emptyDoc, t0 + 25 * day)).toEqual({ ok: true, rev: 1 });

      // Sweep at t0 + 180 days + 1 ms: deadRoomCode expires, liveRoomCode is still live (last touched 155 days ago)
      const swept = await st.sweep(t0 + CATALOG_TTL_MS + 1);
      expect(swept).toContain(deadRoomCode);
      expect(swept).not.toContain(liveRoomCode);
      expect(await st.getCatalog(cLive.id), 'catalog linked by live room survives past 180 days').not.toBeNull();
      expect(await st.getCatalog(cUnlinkedFresh.id), 'unlinked catalog updated within 180 days survives').not.toBeNull();
      expect(await st.getCatalog(cDead.id), 'catalog linked only by swept dead room is swept').toBeNull();
      expect(await st.getCatalog(cUnlinkedOld.id), 'unlinked catalog older than 180 days is swept').toBeNull();
    } finally { await st.close(); }
  });
});

describe('paths outside the API', () => {
  test('dot files and parent paths are never served', async () => {
    for (const path of ['/.git/config', '/.claude/settings.json', '/..%2Fserver.ts']) {
      const res = await handler(new Request('http://test' + path));
      expect([400, 404]).toContain(res.status);
    }
  });
});

describe('wire error compatibility across one deploy', () => {
  test('live server error replies keep the legacy error string beside code so an older phone still matches', async () => {
    const { code, gm } = await newRoom();
    const missing = await call('GET', '/api/rooms/ZZZZZZ?after=0');
    expect(missing).toEqual({ status: 404, body: { code: 'NO_SUCH_ROOM', error: 'no such room' } });

    const asPlayer = await call('POST', `/api/rooms/${code}/events`, { headers: token('p1'), body: { from: PLAYER, type: 'award', payload: award(10) } });
    expect(asPlayer).toEqual({ status: 403, body: { code: 'GM_ONLY', error: 'gm only' } });

    const sheetPath = `/api/rooms/${code}/sheets/${PLAYER}:h1`;
    expect((await call('PUT', sheetPath, { headers: token('p1'), body: sheetOf(PLAYER, 'Kai') })).status).toBe(200);
    const thief = await call('PUT', sheetPath, { headers: token('thief'), body: sheetOf(PLAYER, 'Mallory') });
    expect(thief).toEqual({ status: 403, body: { code: 'NOT_YOUR_SHEET', error: 'not your sheet' } });

    expect((await call('DELETE', sheetPath, { headers: gm })).status).toBe(200);
    const kicked = await call('PUT', sheetPath, { headers: token('p1'), body: sheetOf(PLAYER, 'Kai') });
    expect(kicked).toEqual({ status: 403, body: { code: 'REMOVED', error: 'removed' } });

    const big = await call('POST', `/api/rooms/${code}/events`, { headers: gm, body: { from: 'gm', type: 'system', payload: { text: 'x'.repeat(70_000) } } });
    expect(big).toEqual({ status: 413, body: { code: 'TOO_LARGE', error: 'too large' } });

    const fullRoom = await newRoom();
    for (let i = 0; i < ROOM_SHEETS; i++) {
      const dev = `d-compat${i}`;
      expect((await call('PUT', `/api/rooms/${fullRoom.code}/sheets/${dev}:h1`, { headers: token(dev), body: sheetOf(dev, 'H' + i) })).status).toBe(200);
    }
    const full = await call('PUT', `/api/rooms/${fullRoom.code}/sheets/d-over:h1`, { headers: token('over'), body: sheetOf('d-over', 'Over') });
    expect(full).toEqual({ status: 413, body: { code: 'ROOM_FULL', error: 'room full' } });
  });
});

describe('world-primer _intro room doc', () => {
  test('only the GM may write _intro; it persists on GET and filters answered per player device', async () => {
    const { code, gm } = await newRoom();
    const at = '2026-11-27T20:00:00.000Z';
    const doc = { intro: { card: 16, run: 'i-gm-1', answered: [{ key: `${PLAYER}:h1`, name: 'Kai' }, { key: `${OTHER}:h3`, name: 'Mira' }] }, at };

    expect((await call('PUT', `/api/rooms/${code}/sheets/_intro`, { headers: token(PLAYER), body: { from: PLAYER, data: doc } })).status).toBe(403);
    expect((await call('PUT', `/api/rooms/${code}/sheets/_intro`, { headers: gm, body: { from: 'gm', data: doc } })).status).toBe(200);
    expect((await call('PUT', `/api/rooms/${code}/sheets/${PLAYER}:h1`, { headers: token(PLAYER), body: sheetOf(PLAYER, 'Kai') })).status).toBe(200);

    const asGm = await call('GET', `/api/rooms/${code}?after=0`, { headers: gm });
    expect(asGm.body.docs.intro.data.intro.card).toBe(16);
    expect(asGm.body.docs.intro.data.intro.answered).toHaveLength(2);

    const asPlayer = await call('GET', `/api/rooms/${code}?after=0&d=${PLAYER}`, { headers: token(PLAYER) });
    expect(asPlayer.body.docs.intro.data.intro.card).toBe(16);
    expect(asPlayer.body.docs.intro.data.intro.answered).toEqual([{ key: `${PLAYER}:h1`, name: 'Kai' }]);

    const unproven = await call('GET', `/api/rooms/${code}?after=0`);
    expect(unproven.body.docs.intro.data.intro.card).toBe(16);
    expect(unproven.body.docs.intro.data.intro.answered).toEqual([]);

    expect((await call('PUT', `/api/rooms/${code}/sheets/_intro`, { headers: gm, body: { from: 'gm', data: { intro: null, at } } })).status).toBe(200);
    const cleared = await call('GET', `/api/rooms/${code}?after=0&d=${PLAYER}`, { headers: token(PLAYER) });
    expect(cleared.body.docs.intro.data.intro).toBeNull();
  });
});

describe('stateless SSE wake stream', () => {
  const dec = new TextDecoder();
  const readChunk = async (reader: ReadableStreamDefaultReader<Uint8Array>, timeoutMs = 1500): Promise<string | null> => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const res = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('stream read timeout')), timeoutMs); }),
      ]);
      return res.done ? null : dec.decode(res.value);
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  };

  test('sends retry + comment first bytes immediately with proxy-safe SSE headers, and enforces room and method checks', async () => {
    const db = openDatabase(await freshStore());
    const srv = serverOf(db, { heartbeatMs: 60_000, maxAgeMs: 60_000 });
    try {
      const made = await call('POST', '/api/rooms', { server: srv });
      const code = made.body.code as string;

      expect((await call('GET', '/api/rooms/ZZZZZZ/stream', { server: srv })).status).toBe(404);
      expect((await call('POST', `/api/rooms/${code}/stream`, { server: srv })).status).toBe(405);

      const res = await srv(new Request(`http://test/api/rooms/${code}/stream?b=${encodeURIComponent(build)}&d=${PLAYER}`));
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/event-stream');
      expect(res.headers.get('cache-control')).toBe('no-cache, no-transform');
      expect(res.headers.get('x-accel-buffering')).toBe('no');
      const reader = res.body!.getReader();
      try {
        expect(await readChunk(reader)).toBe('retry: 3000\n: ok\n\n');
      } finally {
        await reader.cancel();
      }
    } finally {
      await db.close();
    }
  });

  test('emits payload-free wake on addEvent, putDoc, pushSheet, removals, and catalog link, skipping sender echo on addEvent/putDoc/pushSheet', async () => {
    const db = openDatabase(await freshStore());
    const srv = serverOf(db, { heartbeatMs: 60_000, maxAgeMs: 60_000 });
    try {
      const made = await call('POST', '/api/rooms', { server: srv });
      const code = made.body.code as string, gm = { 'x-gm-key': made.body.gmKey as string };
      const playerRes = await srv(new Request(`http://test/api/rooms/${code}/stream?b=${encodeURIComponent(build)}&d=${PLAYER}`));
      const gmRes = await srv(new Request(`http://test/api/rooms/${code}/stream?b=${encodeURIComponent(build)}&d=d-gm`));
      const pReader = playerRes.body!.getReader(), gReader = gmRes.body!.getReader();
      const buffered = (reader: ReadableStreamDefaultReader<Uint8Array>) => {
        let pending: ReturnType<typeof reader.read> | null = null;
        return async (timeoutMs = 1500): Promise<string | null> => {
          pending ??= reader.read();
          let timer: ReturnType<typeof setTimeout> | null = null;
          try {
            const res = await Promise.race([
              pending,
              new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('stream read timeout')), timeoutMs); }),
            ]);
            pending = null;
            return res.done ? null : dec.decode(res.value);
          } finally {
            if (timer !== null) clearTimeout(timer);
          }
        };
      };
      const nextP = buffered(pReader), nextG = buffered(gReader);
      try {
        expect(await nextP()).toBe('retry: 3000\n: ok\n\n');
        expect(await nextG()).toBe('retry: 3000\n: ok\n\n');

        // 1. addEvent wakes the other phone with zero payload and skips the sender's own stream
        const secret = 'TOP_SECRET_BROADCAST_99';
        expect((await call('POST', `/api/rooms/${code}/events`, { server: srv, headers: gm, body: { from: 'd-gm', type: 'system', payload: system(secret, 'd-gm-sse1') } })).status).toBe(200);
        const pEv = await nextP();
        expect(pEv).toBe('event: wake\ndata: \n\n');
        expect(pEv).not.toContain(secret);
        await expect(nextG(80)).rejects.toThrow('stream read timeout');

        // 2. putDoc wakes player and skips GM self-wake
        expect((await call('PUT', `/api/rooms/${code}/sheets/_rules`, { server: srv, headers: gm, body: { from: 'd-gm', data: RULES_DOC } })).status).toBe(200);
        expect(await nextP()).toBe('event: wake\ndata: \n\n');
        await expect(nextG(80)).rejects.toThrow('stream read timeout');

        // 3. pushSheet wakes GM and skips player self-wake
        expect((await call('PUT', `/api/rooms/${code}/sheets/${PLAYER}:h1`, { server: srv, headers: token('p1'), body: sheetOf(PLAYER, 'Kai') })).status).toBe(200);
        expect(await nextG()).toBe('event: wake\ndata: \n\n');
        await expect(nextP(80)).rejects.toThrow('stream read timeout');

        // 3b. player addEvent wakes GM and skips player self-wake
        expect((await call('POST', `/api/rooms/${code}/events`, { server: srv, headers: token('p1'), body: { from: PLAYER, type: 'roll', payload: roll } })).status).toBe(200);
        expect(await nextG()).toBe('event: wake\ndata: \n\n');
        await expect(nextP(80)).rejects.toThrow('stream read timeout');

        // 4. removal and allow-back wake listeners
        expect((await call('DELETE', `/api/rooms/${code}/sheets/${PLAYER}:h1`, { server: srv, headers: gm })).status).toBe(200);
        expect(await nextP()).toBe('event: wake\ndata: \n\n');
        expect(await nextG()).toBe('event: wake\ndata: \n\n');
        expect((await call('DELETE', `/api/rooms/${code}/kicks/${PLAYER}:h1`, { server: srv, headers: gm })).status).toBe(200);
        expect(await nextP()).toBe('event: wake\ndata: \n\n');
        expect(await nextG()).toBe('event: wake\ndata: \n\n');

        // 5. linkCatalog wakes listeners
        const catKey = 'sse_wake_catalog_key_123456' as CatalogKey, catId = catalogIdOf(catKey);
        const catDoc: CatalogDoc = { items: {}, statuses: {}, shop: null };
        expect((await call('PUT', `/api/catalogs/${catId}`, { server: srv, headers: { 'x-catalog-key': catKey }, body: { ifRev: 0, data: catDoc } })).status).toBe(200);
        expect((await call('PUT', `/api/rooms/${code}/catalog`, { server: srv, headers: { ...gm, 'x-catalog-key': catKey }, body: { id: catId } })).status).toBe(200);
        expect(await nextP()).toBe('event: wake\ndata: \n\n');
        expect(await nextG()).toBe('event: wake\ndata: \n\n');
      } finally {
        await pReader.cancel();
        await gReader.cancel();
      }
    } finally {
      await db.close();
    }
  });

  test('sends heartbeats on schedule and cleanly ends the stream at maxAgeMs', async () => {
    const db = openDatabase(await freshStore());
    const srv = serverOf(db, { heartbeatMs: 35, maxAgeMs: 130 });
    try {
      const made = await call('POST', '/api/rooms', { server: srv });
      const code = made.body.code as string;
      const res = await srv(new Request(`http://test/api/rooms/${code}/stream?b=${encodeURIComponent(build)}`));
      const reader = res.body!.getReader();
      const chunks: string[] = [];
      for (;;) {
        const c = await readChunk(reader, 1000);
        if (c === null) break;
        chunks.push(c);
      }
      expect(chunks[0]).toBe('retry: 3000\n: ok\n\n');
      expect(chunks.some(c => c === ': ping\n\n')).toBe(true);
    } finally {
      await db.close();
    }
  });

  test('caps listeners per room and frees slots when a stream closes', async () => {
    const db = openDatabase(await freshStore());
    const srv = serverOf(db, { heartbeatMs: 60_000, maxAgeMs: 60_000, maxListeners: 2 });
    try {
      const made = await call('POST', '/api/rooms', { server: srv });
      const code = made.body.code as string;
      const r1 = await srv(new Request(`http://test/api/rooms/${code}/stream?b=${encodeURIComponent(build)}`));
      const r2 = await srv(new Request(`http://test/api/rooms/${code}/stream?b=${encodeURIComponent(build)}`));
      const r3 = await srv(new Request(`http://test/api/rooms/${code}/stream?b=${encodeURIComponent(build)}`));
      expect([r1.status, r2.status, r3.status]).toEqual([200, 200, 503]);
      await r1.body!.cancel();
      const r4 = await srv(new Request(`http://test/api/rooms/${code}/stream?b=${encodeURIComponent(build)}`));
      expect(r4.status).toBe(200);
      await r2.body!.cancel();
      await r4.body!.cancel();
    } finally {
      await db.close();
    }
  });

  test('works over Bun.serve HTTP with server.timeout(req, 0)', async () => {
    const db = openDatabase(await freshStore());
    const srv = serverOf(db, { heartbeatMs: 40, maxAgeMs: 180 });
    const http = Bun.serve({ port: 0, fetch: srv });
    try {
      const base = `http://127.0.0.1:${http.port}`;
      const mk = await fetch(`${base}/api/rooms`, { method: 'POST', headers: { 'x-hunter-build': build } });
      const { code, gmKey } = await mk.json() as { code: string; gmKey: string };
      const res = await fetch(`${base}/api/rooms/${code}/stream?b=${encodeURIComponent(build)}&d=${PLAYER}`);
      expect(res.status).toBe(200);
      const reader = res.body!.getReader();
      let text = await readChunk(reader, 1000) ?? '';
      expect(text).toContain('retry: 3000');
      await fetch(`${base}/api/rooms/${code}/events`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-hunter-build': build, 'x-gm-key': gmKey },
        body: JSON.stringify({ from: 'd-gm', type: 'system', payload: system('Ping', 'd-gm-http1') }),
      });
      while (!text.includes('event: wake')) {
        const next = await readChunk(reader, 1000);
        if (next === null) break;
        text += next;
      }
      expect(text).toContain('event: wake\ndata: \n\n');
      await reader.cancel();
    } finally {
      await http.stop(true);
      await db.close();
    }
  });
});

describe('board rev and conditional poll (?have=<tag>)', () => {
  test('store rev bumps atomically on sheet, doc, removal, allow-back and catalog link, and never on addEvent or refused writes', async () => {
    const st = await freshStore();
    try {
      const code = parseRoomCode('REV234')!;
      const dev = parseDeviceId(PLAYER)!, key = parseSheetKey(`${PLAYER}:h1`)!;
      const sheet = parseSheet(key, sheetOf(PLAYER, 'Kai').data)!;
      const ev = parseEvent('system', system('hi', 'd-gm-rev1'))!;
      const t0 = Date.now();
      expect(await st.create(code, 'hash-rev', t0)).toBe(true);
      expect(await st.rev(code)).toBe(0);
      expect((await st.board(code)).rev).toBe(0);

      // addEvent does not bump rev
      expect(await st.addEvent(code, parseDeviceId('d-gm')!, ev, t0)).toBe(1);
      expect(await st.rev(code)).toBe(0);

      // pushSheet bumps rev
      expect(await st.pushSheet(code, key, dev, sheet, t0)).toBe('stored');
      expect(await st.rev(code)).toBe(1);
      expect((await st.board(code)).rev).toBe(1);

      // putDoc bumps rev
      await st.putDoc(code, 'rules', parseDeviceId('d-gm')!, RULES_DOC, t0);
      expect(await st.rev(code)).toBe(2);

      // setRemoval (remove) bumps rev; refused push while removed does not
      await st.setRemoval(code, key, 'remove', t0);
      expect(await st.rev(code)).toBe(3);
      expect(await st.pushSheet(code, key, dev, sheet, t0 + 1000)).toBe('removed');
      expect(await st.rev(code)).toBe(3);

      // setRemoval (allow) bumps rev
      await st.setRemoval(code, key, 'allow', t0 + 2000);
      expect(await st.rev(code)).toBe(4);

      // linkCatalog bumps rev only when accepted
      const catKey = 'rev_test_catalog_key_123456' as CatalogKey, catId = catalogIdOf(catKey), catHash = sha256Hex(catKey);
      expect((await st.linkCatalog(code, catId, catHash, t0)).ok).toBe(false);
      expect(await st.rev(code)).toBe(4);
      expect((await st.putCatalog(catId, catHash, 0, { items: {}, statuses: {}, shop: null }, t0)).ok).toBe(true);
      expect((await st.linkCatalog(code, catId, catHash, t0)).ok).toBe(true);
      expect(await st.rev(code)).toBe(5);
      expect((await st.board(code)).rev).toBe(5);
    } finally {
      await st.close();
    }
  });

  test('a matching ?have=<tag> returns same: true without sheets or docs, skips reading board, and still delivers events and presence', async () => {
    const st = await freshStore();
    const asked: string[] = [];
    const spy = new Proxy(st, {
      get(target, name, receiver) {
        const v: unknown = Reflect.get(target, name, receiver);
        if (typeof v !== 'function' || name === 'see' || name === 'presence') return v;
        return async (...args: unknown[]) => { asked.push(String(name)); return v.apply(target, args); };
      },
    });
    const srv = serverOf(openDatabase(spy));
    try {
      const made = await call('POST', '/api/rooms', { server: srv });
      const code = made.body.code as string, gm = { 'x-gm-key': made.body.gmKey as string };
      expect((await call('PUT', `/api/rooms/${code}/sheets/${PLAYER}:h1`, { server: srv, headers: token('p1'), body: sheetOf(PLAYER, 'Kai') })).status).toBe(200);
      expect((await call('PUT', `/api/rooms/${code}/sheets/_rules`, { server: srv, headers: gm, body: { from: 'd-gm', data: RULES_DOC } })).status).toBe(200);

      // 1. Old client (no have) always gets full board + tag
      const gmFull = await call('GET', `/api/rooms/${code}?after=0&d=d-gm`, { server: srv, headers: gm });
      expect(gmFull.status).toBe(200);
      expect(gmFull.body.same).toBeUndefined();
      expect(typeof gmFull.body.tag).toBe('string');
      expect(Object.keys(gmFull.body.sheets)).toEqual([`${PLAYER}:h1`]);
      expect(gmFull.body.docs.rules).toBeDefined();

      // 2. Post an event (no board change) and poll with matching have=<tag>
      expect((await call('POST', `/api/rooms/${code}/events`, { server: srv, headers: token('p1'), body: { from: PLAYER, type: 'roll', payload: roll } })).status).toBe(200);
      asked.length = 0;
      const gmSame = await call('GET', `/api/rooms/${code}?after=0&d=d-gm&have=${encodeURIComponent(gmFull.body.tag)}`, { server: srv, headers: gm });
      expect(gmSame.status).toBe(200);
      expect(gmSame.body.same).toBe(true);
      expect(gmSame.body.tag).toBe(gmFull.body.tag);
      expect(gmSame.body.sheets).toBeUndefined();
      expect(gmSame.body.docs).toBeUndefined();
      expect(gmSame.body.events.map((e: any) => e.type)).toEqual(['roll']);
      expect(gmSame.body.next).toBe(1);
      expect(gmSame.body.presence['d-gm']).toBeDefined();
      expect(typeof gmSame.body.now).toBe('string');
      expect(asked).not.toContain('board');

      // 3. Old client polling again without have still gets full board
      const oldClient = await call('GET', `/api/rooms/${code}?after=1&d=d-gm`, { server: srv, headers: gm });
      expect(oldClient.body.same).toBeUndefined();
      expect(oldClient.body.sheets[`${PLAYER}:h1`]).toBeDefined();
      expect(oldClient.body.docs.rules).toBeDefined();

      // 4. Viewer isolation: GM tag never matches player poll; player tag never matches anonymous or another player
      const p1WithGmTag = await call('GET', `/api/rooms/${code}?after=0&d=${PLAYER}&have=${encodeURIComponent(gmFull.body.tag)}`, { server: srv, headers: token('p1') });
      expect(p1WithGmTag.body.same).toBeUndefined();
      expect(p1WithGmTag.body.tag).not.toBe(gmFull.body.tag);
      expect(p1WithGmTag.body.sheets[`${PLAYER}:h1`].data.hunter.name).toBe('Kai');

      const p1Same = await call('GET', `/api/rooms/${code}?after=0&d=${PLAYER}&have=${encodeURIComponent(p1WithGmTag.body.tag)}`, { server: srv, headers: token('p1') });
      expect(p1Same.body.same).toBe(true);
      expect(p1Same.body.sheets).toBeUndefined();
      expect(p1Same.body.docs).toBeUndefined();

      const anonWithP1Tag = await call('GET', `/api/rooms/${code}?after=0&d=${PLAYER}&have=${encodeURIComponent(p1WithGmTag.body.tag)}`, { server: srv });
      expect(anonWithP1Tag.body.same).toBeUndefined();
      expect(anonWithP1Tag.body.tag).not.toBe(p1WithGmTag.body.tag);

      // 5. Releasing a device slot changes viewer from phone -> anyone, invalidating the old phone tag
      expect((await call('POST', `/api/rooms/${code}/release`, { server: srv, headers: gm, body: { device: PLAYER } })).status).toBe(200);
      const afterRelease = await call('GET', `/api/rooms/${code}?after=0&d=${PLAYER}&have=${encodeURIComponent(p1WithGmTag.body.tag)}`, { server: srv, headers: token('p1') });
      expect(afterRelease.body.same).toBeUndefined();
      expect(afterRelease.body.tag).not.toBe(p1WithGmTag.body.tag);

      // 6. A board write bumps rev and invalidates the GM's old tag
      expect((await call('PUT', `/api/rooms/${code}/sheets/${PLAYER}:h1`, { server: srv, headers: token('p1'), body: sheetOf(PLAYER, 'Kai Updated') })).status).toBe(200);
      const gmAfterSheet = await call('GET', `/api/rooms/${code}?after=1&d=d-gm&have=${encodeURIComponent(gmFull.body.tag)}`, { server: srv, headers: gm });
      expect(gmAfterSheet.body.same).toBeUndefined();
      expect(gmAfterSheet.body.tag).not.toBe(gmFull.body.tag);
      expect(gmAfterSheet.body.sheets[`${PLAYER}:h1`].data.hunter.name).toBe('Kai Updated');

      // 7. Linking a catalog bumps rev; updating the catalog later still surfaces the new catalog.rev on a same: true poll
      const catKey = 'cond_poll_catalog_key_123456' as CatalogKey, catId = catalogIdOf(catKey);
      expect((await call('PUT', `/api/catalogs/${catId}`, { server: srv, headers: { 'x-catalog-key': catKey }, body: { ifRev: 0, data: { items: {}, statuses: {}, shop: null } } })).status).toBe(200);
      expect((await call('PUT', `/api/rooms/${code}/catalog`, { server: srv, headers: { ...gm, 'x-catalog-key': catKey }, body: { id: catId } })).status).toBe(200);
      const gmAfterLink = await call('GET', `/api/rooms/${code}?after=1&d=d-gm&have=${encodeURIComponent(gmAfterSheet.body.tag)}`, { server: srv, headers: gm });
      expect(gmAfterLink.body.same).toBeUndefined();
      expect(gmAfterLink.body.catalog).toEqual({ id: catId, rev: 1 });

      expect((await call('PUT', `/api/catalogs/${catId}`, { server: srv, headers: { 'x-catalog-key': catKey }, body: { ifRev: 1, data: { items: {}, statuses: {}, shop: [] } } })).status).toBe(200);
      const gmCatRev = await call('GET', `/api/rooms/${code}?after=1&d=d-gm&have=${encodeURIComponent(gmAfterLink.body.tag)}`, { server: srv, headers: gm });
      expect(gmCatRev.body.same).toBe(true);
      expect(gmCatRev.body.catalog).toEqual({ id: catId, rev: 2 });
    } finally {
      await st.close();
    }
  });
});

describe('released-seat one-time claim codes (F29)', () => {
  test('releasing a sheet mints a one-time claim code that hands the stored sheet to a new phone, binds its token, and rejects reuse', async () => {
    const st = await freshStore();
    const srv = serverOf(openDatabase(st));
    try {
      const created = await call('POST', '/api/rooms', { server: srv });
      const code = created.body.code as string, gm = { 'x-gm-key': created.body.gmKey as string };
      const key = `${PLAYER}:h1`;
      expect((await call('PUT', `/api/rooms/${code}/sheets/${key}`, { server: srv, headers: token('old-phone'), body: sheetOf(PLAYER, 'Mira', { level: 6, gold: 350 }) })).status).toBe(200);

      // GM releases with key: gets one-time 8-char claimCode + expiresAt
      const rel = await call('POST', `/api/rooms/${code}/release`, { server: srv, headers: gm, body: { device: PLAYER, key } });
      expect(rel.status).toBe(200);
      expect(rel.body.ok).toBe(true);
      expect(typeof rel.body.claimCode).toBe('string');
      expect(rel.body.claimCode).toHaveLength(8);
      expect(Number.isFinite(Date.parse(rel.body.expiresAt))).toBe(true);

      // Missing device token does NOT consume the valid claim code
      const noTok = await call('POST', `/api/rooms/${code}/claim`, { server: srv, body: { code: rel.body.claimCode } });
      expect(noTok).toEqual({ status: 400, body: apiError('badDevice') });

      // Malformed claim code is rejected as 400 badClaim
      const badFmt = await call('POST', `/api/rooms/${code}/claim`, { server: srv, headers: token('new-phone'), body: { code: 'TOO-SHORT' } });
      expect(badFmt).toEqual({ status: 400, body: apiError('badClaim') });

      // Wrong 8-char claim code is rejected as 404 invalidClaim
      const wrong = await call('POST', `/api/rooms/${code}/claim`, { server: srv, headers: token('new-phone'), body: { code: 'ZZZZZZZZ' } });
      expect(wrong).toEqual({ status: 404, body: apiError('invalidClaim') });

      // New phone redeems the one-time claim code -> gets full stored sheet and owns the slot
      const claimed = await call('POST', `/api/rooms/${code}/claim`, { server: srv, headers: token('new-phone'), body: { code: rel.body.claimCode } });
      expect(claimed.status).toBe(200);
      expect(claimed.body.ok).toBe(true);
      expect(claimed.body.key).toBe(key);
      expect(claimed.body.sheet.hunter.name).toBe('Mira');
      expect(claimed.body.sheet.hunter.level).toBe(6);
      expect(claimed.body.sheet.hunter.gold).toBe(350);

      // Reusing the same claim code fails
      const again = await call('POST', `/api/rooms/${code}/claim`, { server: srv, headers: token('thief-phone'), body: { code: rel.body.claimCode } });
      expect(again).toEqual({ status: 404, body: apiError('invalidClaim') });

      // New phone can push updates; old phone is permanently locked out
      expect((await call('PUT', `/api/rooms/${code}/sheets/${key}`, { server: srv, headers: token('new-phone'), body: sheetOf(PLAYER, 'Mira', { level: 7, gold: 400 }) })).status).toBe(200);
      expect(await call('PUT', `/api/rooms/${code}/sheets/${key}`, { server: srv, headers: token('old-phone'), body: sheetOf(PLAYER, 'Old Mira') })).toEqual({ status: 403, body: apiError('notYourSheet') });
    } finally {
      await st.close();
    }
  });

  test('re-releasing replaces the old claim code, removing the sheet deletes the claim, and expired claims fail', async () => {
    const st = await freshStore();
    const srv = serverOf(openDatabase(st));
    const realNow = Date.now;
    try {
      const t0 = Date.parse('2026-12-09T20:00:00.000Z');
      Date.now = () => t0;
      const created = await call('POST', '/api/rooms', { server: srv });
      const code = created.body.code as string, gm = { 'x-gm-key': created.body.gmKey as string };
      const key = `${PLAYER}:h1`;
      expect((await call('PUT', `/api/rooms/${code}/sheets/${key}`, { server: srv, headers: token('p1'), body: sheetOf(PLAYER, 'Kai') })).status).toBe(200);

      // Release twice: first code is invalidated immediately
      const r1 = await call('POST', `/api/rooms/${code}/release`, { server: srv, headers: gm, body: { device: PLAYER, key } });
      const r2 = await call('POST', `/api/rooms/${code}/release`, { server: srv, headers: gm, body: { device: PLAYER, key } });
      expect(r1.body.claimCode).not.toBe(r2.body.claimCode);
      expect(await call('POST', `/api/rooms/${code}/claim`, { server: srv, headers: token('p2'), body: { code: r1.body.claimCode } })).toEqual({ status: 404, body: apiError('invalidClaim') });

      // Advance past CLAIM_TTL_MS: sweep deletes the expired claim row (even if clock is checked back at t0)
      const rSweep = await call('POST', `/api/rooms/${code}/release`, { server: srv, headers: gm, body: { device: PLAYER, key } });
      expect(rSweep.body.claimCode).toHaveLength(8);
      await st.sweep(t0 + CLAIM_TTL_MS + 1);
      // Even at t0 (before expiry), the swept claim row is gone
      expect(await call('POST', `/api/rooms/${code}/claim`, { server: srv, headers: token('p2'), body: { code: rSweep.body.claimCode } })).toEqual({ status: 404, body: apiError('invalidClaim') });

      // Expiry check without sweep also refuses past CLAIM_TTL_MS
      const rExp = await call('POST', `/api/rooms/${code}/release`, { server: srv, headers: gm, body: { device: PLAYER, key } });
      Date.now = () => t0 + CLAIM_TTL_MS + 1;
      expect(await call('POST', `/api/rooms/${code}/claim`, { server: srv, headers: token('p2'), body: { code: rExp.body.claimCode } })).toEqual({ status: 404, body: apiError('invalidClaim') });
      Date.now = () => t0;

      // Pushing a tombstone deletes a pending claim
      const rTomb = await call('POST', `/api/rooms/${code}/release`, { server: srv, headers: gm, body: { device: PLAYER, key } });
      expect((await call('PUT', `/api/rooms/${code}/sheets/${key}`, { server: srv, headers: token('p1'), body: { from: PLAYER, data: { deleted: true } } })).status).toBe(200);
      expect(await call('POST', `/api/rooms/${code}/claim`, { server: srv, headers: token('p2'), body: { code: rTomb.body.claimCode } })).toEqual({ status: 404, body: apiError('invalidClaim') });

      // Re-push live sheet, release again, then remove the sheet: claim is deleted too
      expect((await call('PUT', `/api/rooms/${code}/sheets/${key}`, { server: srv, headers: token('p1'), body: sheetOf(PLAYER, 'Kai') })).status).toBe(200);
      const r3 = await call('POST', `/api/rooms/${code}/release`, { server: srv, headers: gm, body: { device: PLAYER, key } });
      expect(r3.body.claimCode).toHaveLength(8);
      expect((await call('DELETE', `/api/rooms/${code}/sheets/${key}`, { server: srv, headers: gm })).status).toBe(200);
      expect(await call('POST', `/api/rooms/${code}/claim`, { server: srv, headers: token('p3'), body: { code: r3.body.claimCode } })).toEqual({ status: 404, body: apiError('invalidClaim') });

      // Mismatched device vs key is rejected as 400 badHunterId
      expect(await call('POST', `/api/rooms/${code}/release`, { server: srv, headers: gm, body: { device: 'd-other', key } })).toEqual({ status: 400, body: apiError('badHunterId') });
    } finally {
      Date.now = realNow;
      await st.close();
    }
  });

  test('two concurrent /claim calls with the same code and different tokens yield exactly one 200 and one 404 INVALID_CLAIM', async () => {
    const st = await freshStore();
    const srv = serverOf(openDatabase(st));
    try {
      const created = await call('POST', '/api/rooms', { server: srv });
      const code = created.body.code as string, gm = { 'x-gm-key': created.body.gmKey as string };
      const key = `${PLAYER}:h1`;
      expect((await call('PUT', `/api/rooms/${code}/sheets/${key}`, { server: srv, headers: token('old-phone'), body: sheetOf(PLAYER, 'Mira', { level: 5 }) })).status).toBe(200);
      const rel = await call('POST', `/api/rooms/${code}/release`, { server: srv, headers: gm, body: { device: PLAYER, key } });
      expect(rel.status).toBe(200);

      const [a, b] = await Promise.all([
        call('POST', `/api/rooms/${code}/claim`, { server: srv, headers: token('racer-a'), body: { code: rel.body.claimCode } }),
        call('POST', `/api/rooms/${code}/claim`, { server: srv, headers: token('racer-b'), body: { code: rel.body.claimCode } }),
      ]);
      const statuses = [a.status, b.status].sort((x, y) => x - y);
      expect(statuses).toEqual([200, 404]);
      const winnerTok = a.status === 200 ? 'racer-a' : 'racer-b';
      const loser = a.status === 200 ? b : a;
      const loserTok = a.status === 200 ? 'racer-b' : 'racer-a';
      expect(loser.body).toEqual(apiError('invalidClaim'));
      expect((await call('PUT', `/api/rooms/${code}/sheets/${key}`, { server: srv, headers: token(winnerTok), body: sheetOf(PLAYER, 'Mira', { level: 6 }) })).status).toBe(200);
      expect(await call('PUT', `/api/rooms/${code}/sheets/${key}`, { server: srv, headers: token(loserTok), body: sheetOf(PLAYER, 'Mira', { level: 6 }) })).toEqual({ status: 403, body: apiError('notYourSheet') });
    } finally {
      await st.close();
    }
  });
});

describe('GM campaign backup and restore in the room store (F28)', () => {
  const sampleCampaign = (code: string, session: number, extraPad = '') => ({
    schema: 6,
    savedAt: '2026-12-09T21:00:00.000Z',
    seq: 120,
    settings: {
      mode: 'gm',
      activeHunterId: 'h1',
      dailyResetHour: 4,
      onboarded: true,
      sound: true,
      sync: { room: code, cursor: 5, lastRoom: null },
    },
    rulesOverrides: {},
    world: { day: 3, lastDailyKey: null, session },
    hunters: [{ id: 'h1', name: 'Jin-Woo', level: 4 }],
    gates: [{ id: 'g1', name: extraPad ? `Gate ${extraPad}` : 'Tidewall Gate', rank: 'E' }],
    monsters: [],
    library: { items: {}, catalogId: null, statuses: {}, skills: [], rewards: [], maps: [], feats: {}, stories: [], npcs: [] },
    shop: null,
    heardItems: {},
    stash: { gold: 50, items: [] },
    classHolders: { held: {} },
    classOffer: null,
    ledger: null,
    sentCards: [],
    fight: null,
    fightRefs: null,
    log: [],
    rolls: [],
  });

  test('GM puts, overwrites, polls metadata, and fetches full backup; players and wrong keys are refused; >64 KiB saves fit', async () => {
    const st = await freshStore();
    const srv = serverOf(openDatabase(st));
    try {
      const created = await call('POST', '/api/rooms', { server: srv });
      const code = created.body.code as string;
      const gm = { 'x-gm-key': created.body.gmKey as string };
      const wrongGm = { 'x-gm-key': 'W'.repeat(32) };

      // No backup yet -> 404 NO_SUCH_BACKUP for GM, 403 GM_ONLY for non-GM
      expect(await call('GET', `/api/rooms/${code}/backup`, { server: srv, headers: gm })).toEqual({ status: 404, body: apiError('noSuchBackup') });
      expect(await call('GET', `/api/rooms/${code}/backup`, { server: srv, headers: token('player1') })).toEqual({ status: 403, body: apiError('gmOnly') });
      expect(await call('GET', `/api/rooms/${code}/backup`, { server: srv, headers: wrongGm })).toEqual({ status: 403, body: apiError('gmOnly') });
      expect(await call('PUT', `/api/rooms/${code}/backup`, { server: srv, headers: token('player1'), body: { reason: 'manual', session: 1, data: sampleCampaign(code, 1) } })).toEqual({ status: 403, body: apiError('gmOnly') });
      expect(await call('DELETE', `/api/rooms/${code}/backup`, { server: srv, headers: gm })).toEqual({ status: 405, body: apiError('method') });

      // GM saves a >64 KiB campaign backup (past MAX_BODY = 64 KiB, well inside BACKUP_MAX = 1 MiB)
      const largeData = sampleCampaign(code, 1, 'X'.repeat(80 * 1024));
      const put1 = await call('PUT', `/api/rooms/${code}/backup`, {
        server: srv,
        headers: gm,
        body: { reason: 'session-start', session: 1, data: largeData },
      });
      expect(put1.status).toBe(200);
      expect(put1.body.ok).toBe(true);
      expect(put1.body.backup.session).toBe(1);
      expect(put1.body.backup.reason).toBe('session-start');
      expect(put1.body.backup.bytes).toBeGreaterThan(80 * 1024);

      // GM poll carries backup metadata (including on conditional same:true poll); player poll never sees it
      const gmPoll = await call('GET', `/api/rooms/${code}?after=0&d=d-gm`, { server: srv, headers: gm });
      expect(gmPoll.status).toBe(200);
      expect(gmPoll.body.backup).toEqual(put1.body.backup);

      const gmSame = await call('GET', `/api/rooms/${code}?after=0&d=d-gm&have=${encodeURIComponent(gmPoll.body.tag)}`, { server: srv, headers: gm });
      expect(gmSame.status).toBe(200);
      expect(gmSame.body.same).toBe(true);
      expect(gmSame.body.backup).toEqual(put1.body.backup);

      const playerPoll = await call('GET', `/api/rooms/${code}?after=0&d=${PLAYER}`, { server: srv, headers: token('player1') });
      expect(playerPoll.status).toBe(200);
      expect('backup' in playerPoll.body).toBe(false);

      // Overwrite at End the night updates metadata and data in place
      const endData = sampleCampaign(code, 2);
      const put2 = await call('PUT', `/api/rooms/${code}/backup`, {
        server: srv,
        headers: gm,
        body: { reason: 'session-end', session: 2, data: endData },
      });
      expect(put2.status).toBe(200);
      expect(put2.body.backup.reason).toBe('session-end');
      expect(put2.body.backup.session).toBe(2);

      // Full GET returns the latest backup whole
      const got = await call('GET', `/api/rooms/${code}/backup`, { server: srv, headers: gm });
      expect(got.status).toBe(200);
      expect(got.body.session).toBe(2);
      expect(got.body.reason).toBe('session-end');
      expect(got.body.data.world.session).toBe(2);
      expect(got.body.data.gates[0].name).toBe('Tidewall Gate');
    } finally {
      await st.close();
    }
  });

  test('backup endpoint refuses bad payloads, leaked secrets, oversized backups, and sweeps expired rooms', async () => {
    const st = await freshStore();
    const srv = serverOf(openDatabase(st));
    const realNow = Date.now;
    try {
      const t0 = Date.parse('2026-12-09T20:00:00.000Z');
      Date.now = () => t0;
      const created = await call('POST', '/api/rooms', { server: srv });
      const code = created.body.code as string;
      const gm = { 'x-gm-key': created.body.gmKey as string };
      const base = sampleCampaign(code, 1);

      // Invalid reason / session / hunter file / leaked secrets -> 400 BAD_BACKUP
      expect(await call('PUT', `/api/rooms/${code}/backup`, { server: srv, headers: gm, body: { reason: 'bad', session: 1, data: base } })).toEqual({ status: 400, body: apiError('badBackup') });
      expect(await call('PUT', `/api/rooms/${code}/backup`, { server: srv, headers: gm, body: { reason: 'manual', session: -1, data: base } })).toEqual({ status: 400, body: apiError('badBackup') });
      expect(await call('PUT', `/api/rooms/${code}/backup`, { server: srv, headers: gm, body: { reason: 'manual', session: 1, data: { ...base, kind: 'hunter' } } })).toEqual({ status: 400, body: apiError('badBackup') });
      expect(await call('PUT', `/api/rooms/${code}/backup`, { server: srv, headers: gm, body: { reason: 'manual', session: 1, data: { ...base, settings: { ...base.settings, deviceId: 'd-leak' } } } })).toEqual({ status: 400, body: apiError('badBackup') });
      expect(await call('PUT', `/api/rooms/${code}/backup`, { server: srv, headers: gm, body: { reason: 'manual', session: 1, data: { ...base, settings: { ...base.settings, sync: { ...base.settings.sync, gmKey: 'secret' } } } } })).toEqual({ status: 400, body: apiError('badBackup') });

      // Oversized payload (> 1 MiB) -> 413 TOO_LARGE
      const tooBig = sampleCampaign(code, 1, 'Z'.repeat(1024 * 1024 + 2048));
      expect(await call('PUT', `/api/rooms/${code}/backup`, { server: srv, headers: gm, body: { reason: 'manual', session: 1, data: tooBig } })).toEqual({ status: 413, body: apiError('tooLarge') });

      // Store a valid backup, then sweep after room TTL -> room and backup are removed
      expect((await call('PUT', `/api/rooms/${code}/backup`, { server: srv, headers: gm, body: { reason: 'manual', session: 1, data: base } })).status).toBe(200);
      await st.sweep(t0 + ROOM_TTL_MS + 1);
      Date.now = () => t0 + ROOM_TTL_MS + 1;
      expect(await call('GET', `/api/rooms/${code}/backup`, { server: srv, headers: gm })).toEqual({ status: 404, body: apiError('noSuchRoom') });
    } finally {
      Date.now = realNow;
      await st.close();
    }
  });
});
