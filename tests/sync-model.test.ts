// A breadth-first model check of the link and push machines together (src/core/sync/link.ts, push.ts). From each way
// a page can boot it plays every event of a finite alphabet (taps, timers, each kind of reply to each request that is
// out, online and offline, another build) and checks the rules below at every pair of states it reaches. The world and
// the alphabet are in tests/models/sync-world.ts, which the state charts (scripts/charts/link.ts) walk too.
// A failure prints the shortest event sequence that breaks a rule. Sequences it found are kept as named tests at the end.
import { describe, expect, test } from 'bun:test';
import { reduce as linkReduce } from '../src/core/sync/link.ts';
import type { BootInput, Link } from '../src/core/sync/link.ts';
import { reduce as pushReduce } from '../src/core/sync/push.ts';
import { A, ALL_REPLIES, BOOTS, KEY, L, deliver, g, key, moves, start, twoGmClaim, twoGmDeliverPut, twoGmEdit, twoGmForeignDocs, twoGmPoll, twoGmPollRounds, twoGmRepublish, twoGmRestartStretch, twoGmSettle, twoGmStart, twoGmTimer } from './models/sync-world.ts';
import type { Ev, World } from './models/sync-world.ts';
import { deadEnd } from './models/dead-ends.ts';

// ── the rules ──
function broken(before: World | null, label: string, w: World): string | null {
  const { link, push } = w, cur = link.gen;
  for (const ev of ALL_REPLIES(g(cur - 1))) {
    const r = ev.to === 'link' ? linkReduce(link, ev.e) : pushReduce(push, ev.e);
    const after = ev.to === 'link' ? link : push;
    if (r.state !== after || r.effects.length) return `a stale ${JSON.stringify(ev.e)} changed the ${ev.to}`;
  }
  if (w.out.some(r => r.gen !== cur)) return 'a request of an earlier gen is still out';
  // no dead ends, and the push runs exactly while the link is live as a player, on the link's gen
  const dead = deadEnd(link, push, w.timers, w.out);
  if (dead) return dead;
  if ((push.at === 'waiting' || push.at === 'backoff' || push.at === 'locked') && w.timers.push! > 60_000) return `push ${push.at} waits ${w.timers.push} ms`;
  if (before && before.link.at === 'upgrading' && link.at !== 'upgrading') return 'upgrading was left';
  if (before && label === '{"type":"leave"}' && before.link.at === 'live') {
    if (push.at !== 'off' || w.timers.push !== undefined) return 'the push still runs after Leave';
    if (w.out.length) return 'a request is out after Leave';
  }
  return null;
}

// ── the search ──
type Found = { states: number; transitions: number; depth: number; complete: boolean; failure: string | null };
function explore(maxDepth: number): Found {
  const seen = new Map<string, { parent: string | null; label: string }>();
  let frontier: { k: string; w: World }[] = [], transitions = 0, depth = 0;
  for (const b of BOOTS) {
    const w = start(b), k = key(w);
    if (seen.has(k)) continue;
    seen.set(k, { parent: null, label: `boot ${JSON.stringify(b)}` });
    const bad = broken(null, '', w);
    if (bad) return { states: seen.size, transitions, depth, complete: false, failure: `${bad}\n  boot ${JSON.stringify(b)}` };
    frontier.push({ k, w });
  }
  const path = (k: string): string[] => { const out: string[] = []; for (let c: string | null = k; c; c = seen.get(c)!.parent) out.unshift(seen.get(c)!.label); return out; };
  while (frontier.length && depth < maxDepth) {
    depth++;
    const next: typeof frontier = [];
    for (const { k, w } of frontier) {
      for (const m of moves(w)) {
        transitions++;
        const after = m.next(), k2 = key(after);
        const bad = broken(w, m.label, after);
        if (bad) return { states: seen.size, transitions, depth, complete: false, failure: `${bad}\n  ${[...path(k), m.label].join('\n  ')}` };
        if (seen.has(k2)) continue;
        seen.set(k2, { parent: k, label: m.label });
        next.push({ k: k2, w: after });
      }
    }
    frontier = next;
  }
  return { states: seen.size, transitions, depth, complete: frontier.length === 0, failure: null };
}

/** Plays fixed events from a boot with the same rules as the search. Answers the first broken rule, or the final world. */
function replay(b: BootInput, events: ((w: World) => Ev[])[]): { problem: string | null; w: World } {
  let w = start(b);
  for (const [i, make] of events.entries()) {
    const before = w;
    for (const ev of make(w)) w = deliver(w, ev);
    const bad = broken(before, '', w);
    if (bad) return { problem: `event ${i + 1}: ${bad}`, w };
  }
  return { problem: null, w };
}

describe('what the model check found', () => {
  // The first run modelled "the poll page says the GM removed us" as a `removed` alone. For a GM the link ignores
  // `removed`, so it went on waiting for a poll answer it had already had. The edge contract this pins: a poll answer is
  // always `polled`, `failed` or `gone`, and `removed` comes after it, never instead of it.
  test('a GM whose poll page names a removed sheet keeps polling the room', () => {
    const gm: BootInput = { server: true, room: { code: A, key: KEY, cursor: 0 }, last: null };
    const r = replay(gm, [w => [L({ type: 'polled', gen: g(w.link.gen), cursor: 9, more: false, pace: 'table', fightAt: null }), L({ type: 'removed', gen: g(w.link.gen) })]]);
    expect(r.problem).toBeNull();
    expect(r.w.link).toMatchObject({ at: 'live', code: A, next: 'timer' });
    expect(r.w.timers.poll).toBe(5000);
  });
});

describe('two GM phones publishing room docs (tests/models/sync-world.ts)', () => {
  test('a fresh second GM with a different save puts nothing when the first GM wrote the room', () => {
    const w = twoGmStart('{"gold":500}', '{"gold":999}');
    twoGmPoll(w, 0);
    twoGmSettle(w);
    expect(w.puts).toHaveLength(1);
    expect(w.docs.stash).toEqual({ from: 'd-gm1', text: '{"gold":500}' });

    // GM 2 joins the live room and polls repeatedly across 10 poll periods
    twoGmPoll(w, 1);
    twoGmSettle(w);
    twoGmPollRounds(w, [0, 1], 10);
    expect(w.puts).toHaveLength(1);
    expect(w.docs.stash).toEqual({ from: 'd-gm1', text: '{"gold":500}' });
    expect(twoGmForeignDocs(w, 0)).toEqual([]);
    expect(twoGmForeignDocs(w, 1)).toEqual(['stash']);
  });

  test('two GM phones with different saves racing into an empty room settle in at most two puts', () => {
    const w = twoGmStart('{"gold":500}', '{"gold":999}');
    // Both poll the empty room before either puts
    twoGmPoll(w, 0);
    twoGmPoll(w, 1);
    twoGmSettle(w);
    expect(w.puts.length).toBeLessThanOrEqual(2);
    const settledPuts = w.puts.length;
    const settledDoc = w.docs.stash;

    // Repeated polls and wake cycles produce zero further puts
    twoGmPollRounds(w, [0, 1], 20);
    expect(w.puts).toHaveLength(settledPuts);
    expect(w.docs.stash).toEqual(settledDoc);
  });

  test('a local edit on either GM phone lands and does not trigger a loop', () => {
    const w = twoGmStart('{"gold":500}', '{"gold":999}');
    twoGmPoll(w, 0);
    twoGmSettle(w);
    twoGmPoll(w, 1);
    twoGmSettle(w);
    expect(w.puts).toHaveLength(1);

    // Local edit on GM 2 lands in 1 put; GM 1 wakes, polls, and does not overwrite it
    twoGmEdit(w, 1, '{"gold":1050}');
    twoGmSettle(w);
    expect(w.puts).toHaveLength(2);
    expect(w.docs.stash).toEqual({ from: 'd-gm2', text: '{"gold":1050}' });
    twoGmPollRounds(w, [0, 1], 5);
    expect(w.puts).toHaveLength(2);

    // Local edit on GM 1 lands in 1 put; GM 2 wakes, polls, and does not overwrite it
    twoGmEdit(w, 0, '{"gold":600}');
    twoGmSettle(w);
    expect(w.puts).toHaveLength(3);
    expect(w.docs.stash).toEqual({ from: 'd-gm1', text: '{"gold":600}' });
    twoGmPollRounds(w, [0, 1], 5);
    expect(w.puts).toHaveLength(3);
  });

  test('an immediate local edit on GM 2 right after its first poll (before debounce fires) still lands', () => {
    const w = twoGmStart('{"gold":500}', '{"gold":999}');
    twoGmPoll(w, 0);
    twoGmSettle(w);

    twoGmPoll(w, 1); // first poll starts debounce timer and seeds docSeen
    twoGmEdit(w, 1, '{"gold":1111}'); // edit before debounce timer fires
    twoGmSettle(w);
    expect(w.puts).toHaveLength(2);
    expect(w.docs.stash).toEqual({ from: 'd-gm2', text: '{"gold":1111}' });
  });

  test('a failed PUT after a local edit retries on the next poll and lands once the network recovers', () => {
    const w = twoGmStart('{"gold":500}', '{"gold":999}');
    twoGmPoll(w, 0);
    twoGmSettle(w);
    twoGmPoll(w, 1);
    twoGmSettle(w);

    twoGmEdit(w, 1, '{"gold":1200}');
    twoGmTimer(w, 1);
    twoGmDeliverPut(w, 1, 'failed');
    expect(w.docs.stash).toEqual({ from: 'd-gm1', text: '{"gold":500}' });

    // Next poll retries and succeeds because docSeen was not overwritten by the failed PUT
    twoGmPoll(w, 1);
    twoGmSettle(w);
    expect(w.docs.stash).toEqual({ from: 'd-gm2', text: '{"gold":1200}' });
    expect(w.puts).toHaveLength(2);
  });

  test('a GM asleep for 20 minutes loses nothing and returns to 0 puts', () => {
    const w = twoGmStart(
      { stash: '{"gold":500}', world: '{"session":2}' },
      { stash: '{"gold":999}', world: '{"session":5}' },
    );
    twoGmPoll(w, 0);
    twoGmSettle(w);
    twoGmPoll(w, 1);
    twoGmSettle(w);
    const initialPuts = w.puts.length;
    expect(initialPuts).toBe(2);

    // GM 1 sleeps for 20 minutes while GM 2 polls and republishes repeatedly: 0 passive takeovers
    for (let i = 0; i < 4; i++) {
      w.now += 5 * 60_000;
      twoGmPoll(w, 1);
      twoGmRepublish(w, 1);
      twoGmSettle(w);
    }
    expect(w.puts).toHaveLength(initialPuts);
    expect(w.docs.stash).toEqual({ from: 'd-gm1', text: '{"gold":500}' });
    expect(w.docs.world).toEqual({ from: 'd-gm1', text: '{"session":2}' });

    // GM 1 returns after 20 minutes (both in the same stretch and after reloading a fresh stretch): 0 puts
    twoGmPoll(w, 0);
    twoGmSettle(w);
    expect(w.puts).toHaveLength(initialPuts);
    twoGmRestartStretch(w, 0);
    twoGmPoll(w, 0);
    twoGmSettle(w);
    twoGmPollRounds(w, [0, 1], 5);
    expect(w.puts).toHaveLength(initialPuts);
    expect(w.docs.stash).toEqual({ from: 'd-gm1', text: '{"gold":500}' });
    expect(w.docs.world).toEqual({ from: 'd-gm1', text: '{"session":2}' });
  });

  test('an explicit claim puts once per differing doc, skips equal docs and empty holders over filled, and an edit after a claim stays', () => {
    const filledHolders = '{"registryId":"r1","at":"","held":{"Necromancer":{"who":"d-p1:h1","grantId":"g1"}}}';
    const emptyHolders = '{"registryId":"r2","at":"","held":{}}';
    const w = twoGmStart(
      { stash: '{"gold":500}', world: '{"session":2}', rules: '{"ov":{}}', holders: filledHolders },
      { stash: '{"gold":999}', world: '{"session":5}', rules: '{"ov":{}}', holders: emptyHolders },
    );
    twoGmPoll(w, 0);
    twoGmSettle(w);
    twoGmPoll(w, 1);
    twoGmSettle(w);
    expect(w.puts).toHaveLength(4);
    // Only stash and world differ and are claimable (rules matches; empty holders over filled is excluded by rule 3)
    expect(twoGmForeignDocs(w, 1).sort()).toEqual(['stash', 'world']);

    // Claiming on GM 2 puts exactly once per differing claimable doc (stash + world = 2 puts)
    const beforeClaim = w.puts.length;
    twoGmClaim(w, 1);
    twoGmSettle(w);
    const claimPuts = w.puts.slice(beforeClaim);
    expect(claimPuts.map(p => `${p.from}:${p.name}`).sort()).toEqual(['d-gm2:stash', 'd-gm2:world']);
    expect(w.docs.stash).toEqual({ from: 'd-gm2', text: '{"gold":999}' });
    expect(w.docs.world).toEqual({ from: 'd-gm2', text: '{"session":5}' });
    expect(w.docs.rules).toEqual({ from: 'd-gm1', text: '{"ov":{}}' });
    expect(w.docs.holders).toEqual({ from: 'd-gm1', text: filledHolders });
    expect(twoGmForeignDocs(w, 1)).toEqual([]);

    // Repeated polls on both devices produce 0 further puts
    twoGmPollRounds(w, [0, 1], 10);
    expect(w.puts).toHaveLength(beforeClaim + 2);

    // An edit after a claim lands once and stays (neither phone fights back)
    twoGmEdit(w, 1, '{"gold":1400}', 'stash');
    twoGmSettle(w);
    expect(w.docs.stash).toEqual({ from: 'd-gm2', text: '{"gold":1400}' });
    expect(w.puts).toHaveLength(beforeClaim + 3);
    twoGmPollRounds(w, [0, 1], 5);
    expect(w.puts).toHaveLength(beforeClaim + 3);
    expect(w.docs.stash).toEqual({ from: 'd-gm2', text: '{"gold":1400}' });

    // An edit on GM 1 also lands once and stays
    twoGmEdit(w, 0, '{"gold":700}', 'stash');
    twoGmSettle(w);
    expect(w.docs.stash).toEqual({ from: 'd-gm1', text: '{"gold":700}' });
    expect(w.puts).toHaveLength(beforeClaim + 4);
    twoGmPollRounds(w, [0, 1], 5);
    expect(w.puts).toHaveLength(beforeClaim + 4);
  });

  test('a failed PUT during a claim retries on the next poll, and leaving the stretch clears the claim', () => {
    const w = twoGmStart('{"gold":500}', '{"gold":999}');
    twoGmPoll(w, 0);
    twoGmSettle(w);
    twoGmPoll(w, 1);
    twoGmSettle(w);

    twoGmClaim(w, 1);
    twoGmTimer(w, 1);
    twoGmDeliverPut(w, 1, 'failed');
    expect(w.docs.stash).toEqual({ from: 'd-gm1', text: '{"gold":500}' });

    // Next poll retries because the claim was not cleared on a failed PUT
    twoGmPoll(w, 1);
    twoGmSettle(w);
    expect(w.docs.stash).toEqual({ from: 'd-gm2', text: '{"gold":999}' });
    expect(w.puts).toHaveLength(2);

    // Leaving the stretch drops a pending claim before its PUT lands
    twoGmEdit(w, 0, '{"gold":600}');
    twoGmSettle(w);
    twoGmClaim(w, 1);
    twoGmRestartStretch(w, 1);
    twoGmPoll(w, 1);
    twoGmSettle(w);
    expect(w.docs.stash).toEqual({ from: 'd-gm1', text: '{"gold":600}' });
  });
});

describe('the link and the push under every event sequence', () => {
  // The depth bound is a guard, not a cut: from the four boots every reachable state is found by depth 30, and the test
  // fails if the search ever stops at the bound with states left, so a change that grows the space shows up here.
  test('every reachable pair of states keeps every rule', () => {
    const t0 = performance.now();
    const r = explore(60);
    console.log(`sync model: ${r.states} states, ${r.transitions} transitions, depth ${r.depth}, ${r.complete ? 'all reachable states explored' : 'stopped at the depth bound'}, ${Math.round(performance.now() - t0)} ms`);
    expect(r.failure).toBeNull();
    expect(r.complete).toBe(true);
    // about 69,000 states and 20 s since a player's chase (ten quick polls) and the room's pace are part of the link.
    // Inside the whole run with four workers (scripts/ci.ts), three runs on Nov 19: 19, 18 and 19 s; under concurrent
    // box load on Nov 26 it took 86 s and tripped 60 s. The budget is 180 s, over twice the loaded run.
  }, 180_000);
});
