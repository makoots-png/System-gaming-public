import { test, expect, setupGoblinDenGM, onboardPlayer, createRoom, dismissAll, editIdentity, go, openHpAdjust, gmAction, gmSection, gmTab, gmRulesAdvanced, inspectHunter, activeHunter, answerWindow, chooseList, roomHeaders, startGoblinDenFight, type Page } from './helpers.ts';
import { RULE_SAVE_WORDS } from '../../src/core/hunter/build.ts';
import { available } from '../../src/core/hunter/progress.ts';

/** The day of room `code`'s world doc, as the server holds it. */
const worldDay = async (page: Page, code: string): Promise<number | null> =>
  (await (await page.request.get(`/api/rooms/${code}?after=0`, { headers: await roomHeaders(page) })).json()).docs?.world?.data?.day ?? null;
/** The GM's request to put a doc or send a message is held until `release`, then let through; one the page dropped meanwhile stays dropped. */
function held() {
  let release!: () => void, out = 0;
  const gate = new Promise<void>(r => { release = r; });
  return {
    release: () => release(),
    get out(): number { return out; },
    async handle(route: import('@playwright/test').Route): Promise<void> {
      out++;
      await gate;
      await route.continue().catch(() => undefined); // the page dropped it when it left the room: nothing to let through
    },
  };
}

test('a GM and a player in one room see each other\'s changes', async ({ device }) => {
  const gm = (await device('gm')).page, player = (await device('player')).page;
  const kaiCard = gm.locator('#gm-board .gm-card.remote', { hasText: 'Kai Test' });

  await test.step('the GM creates a room and the player joins with the code', async () => {
    await setupGoblinDenGM(gm);
    const code = await createRoom(gm);
    await onboardPlayer(player, 'Kai Test', code);
    await expect.poll(() => player.evaluate(() => hunterApp.api.sync.room())).toBe(code);
    await dismissAll(player, 4);
    await go(gm, 'gm');
    await expect(kaiCard).toHaveCount(1);
  });

  await test.step('a change on the player sheet reaches the GM card', async () => {
    await go(player, 'status');
    const before = await activeHunter(player);
    await openHpAdjust(player);
    await player.locator('#view-status [data-hp="-5"]').first().tap();
    await editIdentity(player, 'job', 'Mage');
    await expect(kaiCard).toContainText(`${before.hp - 5} / ${before.derived.hpMax}`);
    await expect(kaiCard).toContainText('Mage');
  });

  await test.step('a GM award of XP and gold arrives on the player once', async () => {
    const before = await activeHunter(player);
    await gmAction(gm, 'award');
    await gm.locator('#gm-targets label', { hasText: 'Kai Test' }).locator('input').check();
    await gm.fill('#gm-xp', '30');
    await gm.fill('#gm-gold', '12');
    await gm.locator('#gm-award-go').tap();
    await expect.poll(async () => (await activeHunter(player)).xp).toBe(before.xp + 30);
    expect((await activeHunter(player)).gold).toBe(before.gold + 12);
    await expect(player.locator('.sys-overlay.show, #toasts .toast').first()).toBeVisible();
    await dismissAll(player, 6);
  });

  await test.step('GM damage, mana and fatigue from the inspector update the player\'s sheet', async () => {
    const before = await activeHunter(player);
    const beforeMana = await player.evaluate(() => hunterApp.api.hunter.sheet(hunterApp.store.active()).mana as number);
    const sheet = await inspectHunter(gm, 'Kai Test');
    await sheet.locator('[data-hp="-5"]').tap();
    await expect.poll(async () => (await activeHunter(player)).hp).toBe(before.hp - 5);
    await sheet.locator('[data-mana-toggle]').tap();
    await sheet.locator('[data-mana="-5"]').tap();
    await expect.poll(() => player.evaluate(() => hunterApp.api.hunter.sheet(hunterApp.store.active()).mana as number)).toBe(beforeMana - 5);
    await sheet.locator('[data-ft-toggle]').tap();
    await sheet.locator('[data-ft="10"]').tap();
    await expect.poll(() => player.evaluate(() => hunterApp.store.active().fatigue as number)).toBe(10);
  });

  await test.step('a reload on the player applies nothing twice', async () => {
    const before = await activeHunter(player);
    await player.reload({ waitUntil: 'networkidle' });
    await player.waitForFunction(() => window.hunterApp && document.querySelectorAll('#nav-top a').length > 0);
    await expect.poll(() => player.evaluate(() => hunterApp.api.sync.conn())).toBe('live');
    // the GM's damage is the room's newest message: once it lands, every earlier one has been read again
    await gm.locator('#gm-sheet [data-hp="-5"]').tap();
    await expect.poll(async () => (await activeHunter(player)).hp).toBe(before.hp - 5);
    await dismissAll(player, 4);
    const after = await activeHunter(player);
    expect({ xp: after.xp, gold: after.gold, level: after.level }).toEqual({ xp: before.xp, gold: before.gold, level: before.level });
    await expect(kaiCard).toHaveCount(1);
  });
});

test('a player who left the room and came back gets the award the GM sent meanwhile, once, told in one window', async ({ device }) => {
  const gm = (await device('gm')).page, player = (await device('player')).page;
  await setupGoblinDenGM(gm);
  const code = await createRoom(gm);
  await onboardPlayer(player, 'Kai Test', code);
  await expect.poll(() => player.evaluate(() => hunterApp.api.sync.room())).toBe(code);
  await dismissAll(player, 4);
  await go(gm, 'gm');
  await expect(gm.locator('#gm-board .gm-card.remote', { hasText: 'Kai Test' })).toHaveCount(1);
  const before = await activeHunter(player);

  await test.step('the player leaves the room', async () => {
    await go(player, 'room');
    await player.locator('#view-room [data-leave]').tap();
    await expect.poll(() => player.evaluate(() => hunterApp.api.sync.room())).toBeNull();
  });

  await test.step('the GM awards Kai 30 XP and 12 gold, and the room takes it', async () => {
    await gmAction(gm, 'award');
    await gm.locator('#gm-targets label', { hasText: 'Kai Test' }).locator('input').check();
    await gm.fill('#gm-xp', '30');
    await gm.fill('#gm-gold', '12');
    await gm.locator('#gm-award-go').tap();
    await expect.poll(() => gm.evaluate(() => hunterApp.api.sync.detail().waiting)).toBe(0);
    expect((await activeHunter(player)).gold, 'nothing reaches a phone out of the room').toBe(before.gold);
  });

  await test.step('the player joins again with one tap and is given the award, told in the window of what was sent meanwhile', async () => {
    await player.locator('#view-room [data-rejoinlast]').tap();
    await expect.poll(() => player.evaluate(() => hunterApp.api.sync.room())).toBe(code);
    await expect.poll(async () => (await activeHunter(player)).xp).toBe(before.xp + 30);
    expect((await activeHunter(player)).gold).toBe(before.gold + 12);
    const away = player.locator('.sys-overlay.show', { hasText: 'WHILE YOU WERE AWAY' });
    await expect(away).toContainText('These were sent while this phone was out of the room.');
    await expect(away).toContainText('Reward: +30 XP. +12 gold');
    await expect(player.locator('.sys-overlay.show', { hasText: 'The System has delivered a reward.' }), 'no window of its own beside it').toHaveCount(0);
    await dismissAll(player, 4);
  });

  await test.step('a reload, and leaving and joining once more, give it no second time', async () => {
    await player.reload({ waitUntil: 'networkidle' });
    await player.waitForFunction(() => window.hunterApp && document.querySelectorAll('#nav-top a').length > 0);
    await expect.poll(() => player.evaluate(() => hunterApp.api.sync.conn())).toBe('live');
    await go(player, 'room');
    await player.locator('#view-room [data-leave]').tap();
    await expect.poll(() => player.evaluate(() => hunterApp.api.sync.room())).toBeNull();
    await player.locator('#view-room [data-rejoinlast]').tap();
    await expect.poll(() => player.evaluate(() => hunterApp.api.sync.conn())).toBe('live');
    // the GM's damage lands after the rejoin's page: once it shows, every earlier message has been read
    const hpBefore = (await activeHunter(player)).hp;
    const sheet = await inspectHunter(gm, 'Kai Test');
    await sheet.locator('[data-hp="-5"]').tap();
    await expect.poll(async () => (await activeHunter(player)).hp).toBe(hpBefore - 5);
    const after = await activeHunter(player);
    expect({ xp: after.xp, gold: after.gold }).toEqual({ xp: before.xp + 30, gold: before.gold + 12 });
    await expect(player.locator('.sys-overlay.show', { hasText: 'WHILE YOU WERE AWAY' })).toHaveCount(0);
  });
});

test('a GM who leaves a room while it is slow to take the world doc has it put in the next room at once', async ({ device }) => {
  const gm = (await device('gm', { blockServiceWorker: true })).page;
  await setupGoblinDenGM(gm);
  const roomA = await createRoom(gm);
  await expect.poll(() => worldDay(gm, roomA)).toBe(1);
  const slow = held();
  await gm.route(`**/api/rooms/${roomA}/sheets/_world`, route => (route.request().method() === 'PUT' ? slow.handle(route) : route.continue()));

  await test.step('the GM advances the day, and room A is slow to take the world doc of day 2', async () => {
    await gmAction(gm, 'gate');
    await gm.locator('#gm-d1').tap();
    await expect(gm.locator('#gm-day')).toHaveText('Day 2');
    await expect.poll(() => slow.out).toBe(1);
  });

  const roomB = await test.step('the GM leaves room A and opens a new room', async () => {
    await go(gm, 'room');
    await gm.locator('#view-room [data-leave]').tap();
    await expect.poll(() => gm.evaluate(() => hunterApp.api.sync.room())).toBeNull();
    return createRoom(gm);
  });

  await test.step('the new room has day 2 well before room A\'s put would have given up (20 s)', async () => {
    await expect.poll(() => worldDay(gm, roomB), { timeout: 10_000 }).toBe(2);
    slow.release();
    await expect.poll(() => gm.evaluate(() => hunterApp.api.sync.conn())).toBe('live');
  });
});

test('a fight the room refused as too big, once cleared, leaves the pill saying live', async ({ device }) => {
  const gm = (await device('gm', { blockServiceWorker: true, allowConsole: [/status of 413/] })).page;
  await setupGoblinDenGM(gm);
  await chooseList(gm);
  const code = await createRoom(gm);
  const pill = gm.locator('#sync-pill [data-roompill]');
  await gm.route(`**/api/rooms/${code}/sheets/_fight`, route => (route.request().method() === 'PUT'
    ? route.fulfill({ status: 413, contentType: 'application/json', body: '{"error":"too large"}' }) : route.continue()));

  await test.step('the GM starts a fight, and the room refuses its doc as too big', async () => {
    await startGoblinDenFight(gm);
    await expect(pill).toHaveAttribute('data-conn', 'tooBig');
  });

  await test.step('the GM clears the fight: there is nothing too big to share, and the pill says live', async () => {
    await gm.locator('#view-combat').getByRole('button', { name: 'Clear the fight' }).tap();
    await answerWindow(gm, 'Clear the fight?', 'Clear');
    await expect(pill).toHaveAttribute('data-conn', 'live');
  });
});

test('an award on its way when the GM leaves the room waits for that room, says nothing meanwhile, and lands once when the GM is back', async ({ device }) => {
  const gm = (await device('gm', { blockServiceWorker: true })).page, player = (await device('player')).page;
  await setupGoblinDenGM(gm);
  const code = await createRoom(gm);
  await onboardPlayer(player, 'Kai Test', code);
  await expect.poll(() => player.evaluate(() => hunterApp.api.sync.room())).toBe(code);
  await dismissAll(player, 4);
  await go(gm, 'gm');
  await expect(gm.locator('#gm-board .gm-card.remote', { hasText: 'Kai Test' })).toHaveCount(1);
  const before = await activeHunter(player);
  const slow = held();
  await gm.route(`**/api/rooms/${code}/events`, route => (route.request().method() === 'POST' ? slow.handle(route) : route.continue()));
  await gm.evaluate(() => { (window as any).heard = []; hunterApp.on('sync:outbox', (o: unknown) => (window as any).heard.push(o)); });
  const box = (): Promise<{ room: string; at: string }[]> => gm.evaluate(() => hunterApp.store.get().settings.sync.outbox.map((e: any) => ({ room: e.room, at: e.at })));

  await test.step('the GM awards Kai 30 XP, and the room is slow to take it', async () => {
    await gmAction(gm, 'award');
    await gm.locator('#gm-targets label', { hasText: 'Kai Test' }).locator('input').check();
    await gm.fill('#gm-xp', '30');
    await gm.locator('#gm-award-go').tap();
    await expect.poll(() => slow.out).toBe(1);
    expect(await box()).toEqual([{ room: code, at: 'sending' }]);
  });

  await test.step('the GM leaves the room: the award waits again for that room, and nothing is told of it out of the room', async () => {
    await go(gm, 'room');
    await gm.locator('#view-room [data-leave]').tap();
    await expect.poll(() => gm.evaluate(() => hunterApp.api.sync.room())).toBeNull();
    expect(await box()).toEqual([{ room: code, at: 'queued' }]);
    slow.release();
    await expect.poll(() => gm.evaluate(() => hunterApp.api.sync.conn())).toBe('ready');
    expect(await gm.evaluate(() => (window as any).heard)).toEqual([]);
    expect((await activeHunter(player)).xp).toBe(before.xp);
  });

  await test.step('the GM opens the room again: the award goes, and Kai gets 30 XP once', async () => {
    await gm.unroute(`**/api/rooms/${code}/events`);
    await go(gm, 'gm');
    await gm.locator(`#gm-room [data-gmrejoin="${code}"]`).tap();
    await expect.poll(box).toEqual([]);
    await expect.poll(async () => (await activeHunter(player)).xp).toBe(before.xp + 30);
    expect(await gm.evaluate(() => (window as any).heard.map((o: { at: string }) => o.at))).toEqual(['sent']);
  });
});

test('live SSE wake lands GM broadcast and damage well under the poll interval, and the GM pill shows online count', async ({ device }) => {
  const gm = (await device('gm')).page, player = (await device('player')).page;
  await setupGoblinDenGM(gm);
  const code = await createRoom(gm);
  await onboardPlayer(player, 'Kai Wake', code);
  await expect.poll(() => player.evaluate(() => hunterApp.api.sync.room())).toBe(code);
  await dismissAll(player, 4);
  await go(gm, 'gm');
  await expect(gm.locator('#gm-board .gm-card.remote', { hasText: 'Kai Wake' })).toHaveCount(1);
  await expect(gm.locator('#sync-pill .sp-cnt')).toHaveText('· 1');

  await test.step('GM broadcast wakes the player well under the 5 s poll interval', async () => {
    await gmAction(gm, 'bcast');
    await gm.fill('#gm-b-title', 'Wake Check');
    await gm.fill('#gm-b-body', 'Instant signal.');
    const t0 = Date.now();
    await gm.locator('#gm-b-go').tap();
    await expect(player.locator('.sys-overlay.show', { hasText: 'Wake Check' })).toBeVisible({ timeout: 1500 });
    const ms = Date.now() - t0;
    console.log(`[u1-sse] gm-broadcast-wake=${ms}ms`);
    expect(ms, 'broadcast lands well under the 5 s poll interval').toBeLessThan(1500);
    await dismissAll(player, 4);
    await dismissAll(gm, 4);
  });

  await test.step('GM damage wakes the player well under the poll interval', async () => {
    const before = (await activeHunter(player)).hp;
    const sheet = await inspectHunter(gm, 'Kai Wake');
    const t0 = Date.now();
    await sheet.locator('[data-hp="-5"]').tap();
    await expect.poll(async () => (await activeHunter(player)).hp, { timeout: 1500 }).toBe(before - 5);
    const ms = Date.now() - t0;
    console.log(`[u1-sse] gm-damage-wake=${ms}ms`);
    expect(ms, 'GM damage lands well under the 5 s poll interval').toBeLessThan(1500);
  });
});

test('with the SSE wake stream blocked, HTTP polling still delivers GM changes cleanly', async ({ device }) => {
  const gm = (await device('gm')).page;
  const player = (await device('player', { blockServiceWorker: true, allowConsole: [/ERR_FAILED|EventSource/] })).page;
  let blockedStreams = 0;
  await player.route('**/api/rooms/*/stream*', route => {
    blockedStreams++;
    return route.abort();
  });

  await setupGoblinDenGM(gm);
  const code = await createRoom(gm);
  await onboardPlayer(player, 'Kai Poll', code);
  await expect.poll(() => player.evaluate(() => hunterApp.api.sync.room())).toBe(code);
  await dismissAll(player, 4);
  await go(gm, 'gm');
  await expect(gm.locator('#gm-board .gm-card.remote', { hasText: 'Kai Poll' })).toHaveCount(1);
  expect(blockedStreams, 'stream was attempted and blocked').toBeGreaterThan(0);

  const before = (await activeHunter(player)).hp;
  const sheet = await inspectHunter(gm, 'Kai Poll');
  await sheet.locator('[data-hp="-5"]').tap();
  await expect.poll(async () => (await activeHunter(player)).hp, { timeout: 10_000 }).toBe(before - 5);
});

test('a hidden page closes its SSE wake stream and reopens it when visible again', async ({ device }) => {
  const gm = (await device('gm')).page;
  const player = (await device('player')).page;
  await player.addInitScript(() => {
    const Native = window.EventSource;
    const log = { opened: 0, closed: 0, open: 0 };
    (window as any).__sseLog = log;
    (window as any).EventSource = class extends Native {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init);
        log.opened++;
        log.open++;
      }
      override close(): void {
        if (this.readyState !== Native.CLOSED) { log.closed++; log.open--; }
        super.close();
      }
    };
  });

  await setupGoblinDenGM(gm);
  const code = await createRoom(gm);
  await onboardPlayer(player, 'Kai Hide', code);
  await expect.poll(() => player.evaluate(() => (window as any).__sseLog.open)).toBe(1);

  await player.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(() => player.evaluate(() => (window as any).__sseLog.open)).toBe(0);

  await player.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(() => player.evaluate(() => (window as any).__sseLog.open)).toBe(1);
  expect(await player.evaluate(() => (window as any).__sseLog.opened)).toBeGreaterThanOrEqual(2);
});

test('table rules reach every phone: GM sets pointsPerLevel 5, player levels up by 5, own overrides stay ignored in room, and oversized rules refuse', async ({ device }) => {
  const gm = (await device('gm')).page;
  const player = (await device('player')).page;
  let code = '';

  await test.step('GM creates a default room and player joins with local overrides on their own save', async () => {
    await setupGoblinDenGM(gm);
    code = await createRoom(gm);
    await onboardPlayer(player, 'Kai Rules', code);
    await expect.poll(() => player.evaluate(() => hunterApp.api.sync.room())).toBe(code);
    await dismissAll(player, 4);

    // Give the player local table and phone overrides on their own save; in a room, only phone-owned rules stay
    await player.evaluate(() => {
      hunterApp.store.update((d: any) => {
        d.rulesOverrides = { pointsPerLevel: 9, solo: { autoHarder: 3 }, logCap: 42 };
      }, 'test-local-ov');
    });
    await expect.poll(() => player.evaluate(() => Boolean(hunterApp.api.sync.doc('rules')))).toBe(true);
    const inDefaultRoom = await player.evaluate(() => ({
      doc: hunterApp.api.sync.doc('rules'),
      ppl: hunterApp.rules().pointsPerLevel,
      autoHarder: hunterApp.rules().solo.autoHarder,
      logCap: hunterApp.rules().logCap,
    }));
    expect(inDefaultRoom.doc).toEqual({ ov: {} });
    expect(inDefaultRoom.ppl, 'player\'s own pointsPerLevel 9 is ignored in the room').toBe(3);
    expect(inDefaultRoom.autoHarder, 'player\'s own solo.autoHarder 3 is ignored in the room').toBe(1.25);
    expect(inDefaultRoom.logCap, 'phone-owned logCap stays the player\'s own').toBe(42);
  });

  await test.step('GM sets pointsPerLevel to 5 and solo.autoHarder to 1.5; player receives them, sees Rules page marks, and levels up by 5 points', async () => {
    await go(gm, 'gm');
    await gmRulesAdvanced(gm);
    await expect(gm.locator('#gm-r-changed [data-gm-rules-count]')).toHaveText('No rules changed from default.');
    await gm.locator('#gm-r-text').fill('{"pointsPerLevel":5,"solo":{"autoHarder":1.5}}');
    await gm.locator('#gm-r-save').tap();
    await expect(gm.locator('#gm-r-changed [data-gm-rules-count]')).toHaveText('2 rules changed from default.');
    await gmTab(gm, 'prep');
    await expect(gm.locator('#gm-hsum-rules')).toHaveText('2 changed');
    await expect.poll(() => player.evaluate(() => hunterApp.rules().pointsPerLevel), { timeout: 20_000 }).toBe(5);
    expect(await player.evaluate(() => hunterApp.rules().solo.autoHarder)).toBe(1.5);

    // Player's Rules page shows the changed-from-default summary, section marks, and Changed only filter.
    await go(player, 'rules');
    await expect(player.locator('#view-rules [data-rr-changed-count]')).toHaveText('2 house rules active.');
    await expect(player.locator('#rr-leveling [data-rr-mark]')).toHaveText('Changed');
    await expect(player.locator('#rr-stats [data-rr-mark]')).toHaveText('Changed');
    await expect(player.locator('#rr-gates [data-rr-mark]')).toHaveText('Changed');
    await expect(player.locator('#rr-checks [data-rr-mark]')).toHaveCount(0);
    await player.locator('#view-rules [data-rr-only]').check();
    await expect(player.locator('#view-rules .rr-sec:not([hidden])')).toHaveCount(3);
    await expect(player.locator('#rr-leveling')).toHaveAttribute('open', '');
    await expect(player.locator('#rr-stats')).toHaveAttribute('open', '');
    await expect(player.locator('#rr-gates')).toHaveAttribute('open', '');
    await player.locator('#view-rules [data-rr-only]').uncheck();
    await expect(player.locator('#rr-leveling')).not.toHaveAttribute('open', '');

    const before = await activeHunter(player);
    const beforePts = available(before, await player.evaluate(() => hunterApp.rules()));
    await gmAction(gm, 'award');
    await gm.locator('#gm-targets label', { hasText: 'Kai Rules' }).locator('input').check();
    await gm.fill('#gm-xp', '100');
    await gm.locator('#gm-award-go').tap();

    await expect.poll(async () => (await activeHunter(player)).level, { timeout: 20_000 }).toBe(before.level + 1);
    const after = await activeHunter(player);
    const afterPts = available(after, await player.evaluate(() => hunterApp.rules()));
    expect(afterPts, 'level-up grants the GM\'s 5 points, not 3 or 9').toBe(beforePts + 5);
    await dismissAll(player, 6);
    await go(player, 'status');
    await expect(player.locator('#view-status [data-st-pts]')).toHaveText(String(beforePts + 5));
  });

  await test.step('GM rules editor refuses an override set whose room doc would pass DOC_MAX', async () => {
    await go(gm, 'gm');
    await gmRulesAdvanced(gm);
    const huge = JSON.stringify({ jobs: Array.from({ length: 2000 }, (_, i) => `Custom-Class-${String(i).padStart(4, '0')}-${'x'.repeat(30)}`) });
    await gm.locator('#gm-r-text').fill(huge);
    await expect(gm.locator('#gm-r-save')).toBeDisabled();
    await expect(gm.locator('#gm-r-msg')).toContainText(RULE_SAVE_WORDS['too-big']);
  });

  await test.step('leaving the room restores the player\'s own local overrides untouched', async () => {
    await go(player, 'room');
    await player.locator('#view-room [data-leave]').tap();
    await expect.poll(() => player.evaluate(() => hunterApp.api.sync.room())).toBeNull();
    const alone = await player.evaluate(() => ({
      ppl: hunterApp.rules().pointsPerLevel,
      autoHarder: hunterApp.rules().solo.autoHarder,
      saved: hunterApp.store.get().rulesOverrides,
    }));
    expect(alone.ppl).toBe(9);
    expect(alone.autoHarder).toBe(3);
    expect(alone.saved).toEqual({ pointsPerLevel: 9, solo: { autoHarder: 3 }, logCap: 42 });
  });
});

test('a player with an HTML-like hunter name renders as plain text on the GM phone and executes nothing', async ({ device }) => {
  const HOSTILE_NAME = '<img src=x onerror="window.__xss=1">';
  const gm = (await device('gm')).page;
  const player = (await device('player')).page;

  const assertSafe = async (page: Page, where: string): Promise<void> => {
    const state = await page.evaluate(() => ({
      xss: Boolean((window as any).__xss),
      injectedImgs: document.querySelectorAll('img[src="x"]').length,
    }));
    expect(state, `${where}: hostile hunter name must never inject DOM or run script`).toEqual({ xss: false, injectedImgs: 0 });
  };

  await test.step('GM creates a room and a player joins with an HTML-like hunter name', async () => {
    await setupGoblinDenGM(gm);
    const code = await createRoom(gm);
    await onboardPlayer(player, HOSTILE_NAME, code);
    await expect.poll(() => player.evaluate(() => hunterApp.api.sync.room())).toBe(code);
    await dismissAll(player, 4);

    await go(player, 'status');
    await expect(player.locator('#view-status [data-idname]')).toHaveText(HOSTILE_NAME);
    await assertSafe(player, 'player status sheet');
  });

  await test.step('GM Room roster renders the hostile name as literal text', async () => {
    await go(gm, 'room');
    const arrival = gm.locator('#view-room [data-roster] li.rm-p').first();
    await expect(arrival).toBeVisible();
    await expect(arrival.locator('.rm-phead b')).toHaveText(HOSTILE_NAME);
    await assertSafe(gm, 'GM Room roster');
  });

  await test.step('GM Party Board, Hunter Inspector, and Award picker render the hostile name as literal text', async () => {
    await go(gm, 'gm');
    const card = gm.locator('#gm-board .gm-card.remote').first();
    await expect(card).toBeVisible();
    await expect(card.locator('.gm-card-name')).toHaveText(HOSTILE_NAME);
    await assertSafe(gm, 'GM Party Board');

    const sheet = await inspectHunter(gm, { remote: true });
    await expect(sheet.locator('h2')).toHaveText(HOSTILE_NAME);
    await assertSafe(gm, 'GM Hunter Inspector');

    await gmAction(gm, 'award');
    const targetLabel = gm.locator('#gm-targets label', { hasText: '(player phone)' }).first();
    await expect(targetLabel).toHaveText(`${HOSTILE_NAME} (player phone)`);
    await assertSafe(gm, 'GM Award target picker');
  });

  await test.step('player rolls a die and GM Table feed renders the hostile name as literal text', async () => {
    await go(player, 'dice');
    await player.locator('#view-dice [data-roller] [data-checks] [data-st="str"]').tap();

    await go(gm, 'combat');
    const tog = gm.locator('#view-combat [data-tb-open]');
    await expect(tog).toBeVisible();
    await expect.poll(async () => (await gm.locator('#view-combat [data-tb-n]').textContent())?.trim() ?? '').not.toBe('Empty');
    if ((await tog.getAttribute('aria-expanded')) !== 'true') await tog.tap();
    const feedItem = gm.locator('#view-combat .tb-feed li .tb-txt').first();
    await expect(feedItem).toContainText(HOSTILE_NAME);
    await assertSafe(gm, 'GM Table feed');
  });
});
