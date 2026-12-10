import { PUSH_MS } from '../../src/core/sync/push.ts';
import {
  test,
  expect,
  SMALL_PHONE,
  openApp,
  onboardGM,
  onboardPlayer,
  createRoom,
  go,
  dismissAll,
} from './helpers.ts';

async function openGmSection(gm: import('@playwright/test').Page, sec: string): Promise<void> {
  await go(gm, 'gm');
  const tog = gm.locator(`[data-tog="${sec}"]`);
  await expect(tog).toBeVisible({ timeout: 15_000 });
  if ((await tog.getAttribute('aria-expanded')) !== 'true') {
    await tog.tap();
  }
}

test('GM sends a handout and Session 1 cue card to two phones, player rereads in Journal without forced push, offline phone gets it on rejoin, and sealed card hides body until opened', async ({ device }) => {
  const gmDev = await device('gm');
  const miraDev = await device('mira', { viewport: SMALL_PHONE });
  const kaiDev = await device('kai', { blockServiceWorker: true, allowConsole: [/ERR_INTERNET_DISCONNECTED/] });
  const { page: gm } = gmDev;
  const { page: mira } = miraDev;
  const { page: kai } = kaiDev;

  await openApp(gm);
  await onboardGM(gm);
  const code = await createRoom(gm);

  await openApp(mira);
  await onboardPlayer(mira, 'Mira', code);
  await openApp(kai);
  await onboardPlayer(kai, 'Kai', code);

  // Wait until both player phones are seated on the GM's strip.
  await openGmSection(gm, 'ledger');
  await expect(gm.locator('#gm-ledger [data-ldg-ready-seats]')).toHaveText(
    /^Ready seats: (Mira, Kai|Kai, Mira)\.$/,
    { timeout: 20_000 },
  );

  // 1. Check 360px player layout: Journal pill sits beside room pill with zero horizontal overflow, bottom tabs unchanged, and Journal is in More.
  await expect(mira.locator('#journal-pill [data-journal-pill]')).toBeVisible();
  await expect(mira.locator('#sync-pill [data-roompill]')).toBeVisible();
  const layout360 = await mira.evaluate(() => {
    const navHrefs = [...document.querySelectorAll('#nav-bottom a')].map(a => a.getAttribute('href'));
    const pill = document.querySelector('#journal-pill [data-journal-pill]')!.getBoundingClientRect();
    return {
      overflow: document.scrollingElement!.scrollWidth > innerWidth + 1,
      navHrefs,
      pillW: Math.round(pill.width),
      pillH: Math.round(pill.height),
    };
  });
  expect(layout360.overflow, 'no sideways scroll at 360px').toBe(false);
  expect(layout360.navHrefs).toEqual(['#/status', '#/combat', '#/quests', '#/dice']);
  expect(layout360.pillW).toBeGreaterThanOrEqual(44);
  expect(layout360.pillH).toBeGreaterThanOrEqual(44);

  // Journal is listed in the grouped More sheet under Play.
  await mira.locator('#more-btn').tap();
  await expect(mira.locator('#more-sheet')).toBeVisible();
  await expect(mira.locator('#more-sheet [data-more-group="play"]')).toContainText('Journal');
  await mira.keyboard.press('Escape');
  await expect(mira.locator('#more-sheet')).toBeHidden();

  // 2. Session 1 hook drawer: crying man has NO Send button; Pim's card and Collateral taken do.
  const hooksDetails = gm.locator('#gm-ledger [data-ldg-hooks]');
  if ((await hooksDetails.getAttribute('open')) === null) {
    await gm.locator('#gm-ledger [data-ldg-hooks-sum]').tap();
  }
  await expect(gm.locator('#gm-ledger [data-ldg-hook-send="crying-man"]')).toHaveCount(0);
  await expect(gm.locator('#gm-ledger [data-ldg-hook-send="pim-revive"]')).toBeVisible();
  await expect(gm.locator('#gm-ledger [data-ldg-hook-send="collateral-taken"]')).toBeVisible();

  await gm.locator('#gm-ledger [data-ldg-hook-send="pim-revive"]').tap();
  await expect(mira.locator('#journal-pill [data-journal-badge]')).toHaveText('1', { timeout: 20_000 });
  await expect(kai.locator('#journal-pill [data-journal-badge]')).toHaveText('1', { timeout: 20_000 });
  await expect(gm.locator('#gm-ledger [data-ldg-hook-landed="pim-revive"]')).toHaveText('Landed on 2 of 2 phones', { timeout: 25_000 });

  // 3. GM sends an improvised handout via "Send a card" with live preview; Mira rereads it in Journal without forcing a sheet upload.
  await gm.locator('#gm-send-card').tap();
  const composer = gm.locator('.sys-overlay.show');
  await expect(composer).toBeVisible();
  await composer.locator('[data-cg-title]').fill('Dockside map note');
  await composer.locator('[data-cg-voice]').fill('Tomas Greer');
  await composer.locator('[data-cg-body]').fill('Watch the hoist lane near the brine vats.');
  await composer.locator('[data-cg-facts]').fill('dockside-hoist-warning');
  await expect(composer.locator('[data-cg-prev]')).toContainText('Dockside map note');
  await expect(composer.locator('[data-cg-prev]')).toContainText('Watch the hoist lane near the brine vats.');
  await composer.locator('[data-cg-send]').tap();
  await expect(composer).toHaveCount(0);

  await expect(mira.locator('#journal-pill [data-journal-badge]')).toHaveText('2', { timeout: 20_000 });
  await expect(kai.locator('#journal-pill [data-journal-badge]')).toHaveText('2', { timeout: 20_000 });

  // Wait for Mira's landed receipt sheet push to finish, then confirm opening a card fires ZERO sheet PUTs.
  await openGmSection(gm, 'cards');
  await expect(gm.locator('#gm-cards-list [data-cg-sent]').first()).toContainText('Landed on 2 of 2 phones', { timeout: 25_000 });

  let sheetPutsOnOpen = 0;
  mira.on('request', req => {
    if (req.method() === 'PUT' && req.url().includes('/sheets/')) sheetPutsOnOpen++;
  });

  await mira.locator('#journal-pill [data-journal-pill]').tap();
  await expect(mira.locator('#journal-sheet')).toBeVisible();
  await mira.locator('#journal-sheet [data-jr-shelf="handouts"]').tap();
  await expect(mira.locator('#journal-sheet')).toContainText('Dockside map note');
  await mira.locator('#journal-sheet [data-jr-open]').filter({ hasText: 'Dockside map note' }).tap();
  await expect(mira.locator('#journal-sheet [data-jr-body]')).toHaveText('Watch the hoist lane near the brine vats.');
  await expect(mira.locator('#journal-pill [data-journal-badge]')).toHaveText('1');
  await mira.waitForTimeout(PUSH_MS + 1000);
  expect(sheetPutsOnOpen, 'opening a card in Journal never forces a sheet upload').toBe(0);

  // Full screen button opens the standalone #/journal view cleanly.
  await mira.locator('#journal-sheet [data-jr-full]').tap();
  await expect(mira.locator('#journal-sheet')).toBeHidden();
  await expect(mira.locator('#view-journal')).toBeVisible();
  await expect(mira.locator('#view-journal [data-jr-body]')).toHaveText('Watch the hoist lane near the brine vats.');

  // Rereading persists after reload.
  await mira.reload();
  await mira.waitForFunction(() => window.hunterApp && document.querySelectorAll('#nav-top a').length > 0, null, { timeout: 15_000 });
  await mira.locator('#journal-pill [data-journal-pill]').tap();
  await expect(mira.locator('#journal-sheet')).toBeVisible();
  await mira.locator('#journal-sheet [data-jr-shelf="handouts"]').tap();
  await mira.locator('#journal-sheet [data-jr-open]').filter({ hasText: 'Dockside map note' }).tap();
  await expect(mira.locator('#journal-sheet [data-jr-body]')).toHaveText('Watch the hoist lane near the brine vats.');
  await mira.keyboard.press('Escape');
  await expect(mira.locator('#journal-sheet')).toBeHidden();

  // 4. Offline phone (Kai) misses a card while offline and receives it cleanly on rejoin.
  await kaiDev.ctx.setOffline(true);
  await gm.locator('#gm-send-card').tap();
  const offComposer = gm.locator('.sys-overlay.show');
  await offComposer.locator('[data-cg-title]').fill('Pier gate pass');
  await offComposer.locator('[data-cg-body]').fill('Stamped for return to dry concrete.');
  await offComposer.locator('[data-cg-send]').tap();
  await expect(offComposer).toHaveCount(0);

  await expect(mira.locator('#journal-pill [data-journal-badge]')).toHaveText('2', { timeout: 20_000 });
  await kaiDev.ctx.setOffline(false);
  await expect(kai.locator('#journal-pill [data-journal-badge]')).toHaveText('3', { timeout: 25_000 });
  await kai.locator('#journal-pill [data-journal-pill]').tap();
  await expect(kai.locator('#journal-sheet')).toBeVisible();
  await kai.locator('#journal-sheet [data-jr-shelf="handouts"]').tap();
  await expect(kai.locator('#journal-sheet')).toContainText('Pier gate pass');

  // 5. Sealed card shows cover only (no secret body) until GM opens it via cardOpen.
  const secretSealedBody = 'The return stone waits under the slab.';
  await gm.locator('#gm-send-card').tap();
  const sealComposer = gm.locator('.sys-overlay.show');
  await sealComposer.locator('[data-cg-title]').fill('Wax envelope');
  await sealComposer.locator('[data-cg-body]').fill(secretSealedBody);
  await sealComposer.locator('[data-cg-sealed]').check();
  await sealComposer.locator('[data-cg-openwhen]').fill('Opens after Fight 1');
  await expect(sealComposer.locator('[data-cg-prev]')).toContainText('Sealed');
  await expect(sealComposer.locator('[data-cg-prev]')).not.toContainText(secretSealedBody);
  await sealComposer.locator('[data-cg-send]').tap();
  await expect(sealComposer).toHaveCount(0);

  await expect(mira.locator('#journal-pill [data-journal-badge]')).toHaveText('3', { timeout: 20_000 });
  await mira.locator('#journal-pill [data-journal-pill]').tap();
  await expect(mira.locator('#journal-sheet')).toBeVisible();
  await mira.locator('#journal-sheet [data-jr-shelf="handouts"]').tap();
  await mira.locator('#journal-sheet [data-jr-open]').filter({ hasText: 'Wax envelope' }).tap();
  await expect(mira.locator('#journal-sheet [data-jr-sealed-cover]')).toContainText('Opens when: Opens after Fight 1');
  await expect(mira.locator('#journal-sheet')).not.toContainText(secretSealedBody);
  const miraSaveJson = await mira.evaluate(() => JSON.stringify(hunterApp.store.get()));
  expect(miraSaveJson).not.toContain(secretSealedBody);
  expect(miraSaveJson).not.toContain('dockside-hoist-warning');

  // GM opens the sealed card -> Mira receives cardOpen and can now read the revealed body.
  await openGmSection(gm, 'cards');
  await gm.locator('#gm-cards-list [data-cg-open]').first().tap();
  await expect(mira.locator('#journal-sheet [data-jr-body]')).toHaveText(secretSealedBody, { timeout: 20_000 });

  // Leaving the room keeps the hunter's Journal intact.
  await go(mira, 'room');
  await expect(mira.locator('#journal-sheet')).toBeHidden();
  await mira.locator('#view-room [data-leave]').tap();
  await expect(mira.locator('#sync-pill [data-roompill]')).toHaveText('Join room', { timeout: 10_000 });
  await expect(mira.locator('#journal-pill [data-journal-pill]')).toBeVisible();
  await mira.locator('#journal-pill [data-journal-pill]').tap();
  await expect(mira.locator('#journal-sheet')).toBeVisible();
  await mira.locator('#journal-sheet [data-jr-shelf="handouts"]').tap();
  await expect(mira.locator('#journal-sheet')).toContainText('Dockside map note');
  await expect(mira.locator('#view-journal')).toContainText('Wax envelope');
});

test('GM End the night sends fact-filled recap pinned in Journal, builds copyable night report, and returning hunter sees automatic Last session banner', async ({ device }) => {
  const gmDev = await device('gm');
  const miraDev = await device('mira', { viewport: SMALL_PHONE });
  const { page: gm } = gmDev;
  const { page: mira } = miraDev;

  await openApp(gm);
  await onboardGM(gm);
  const code = await createRoom(gm);

  await openApp(mira);
  await onboardPlayer(mira, 'Mira', code);

  // Before Session 1 begins, End the night is hidden on both GM Live and GM Prep.
  await go(gm, 'gm');
  await expect(gm.locator('#gm-end-night')).toBeHidden();
  await gm.locator('[data-gm-tab="prep"]').tap();
  const cheatTog = gm.locator('[data-tog="cheat"]');
  if ((await cheatTog.getAttribute('aria-expanded')) !== 'true') await cheatTog.tap();
  await expect(gm.locator('#gm-s-end')).toBeHidden();
  await gm.locator('#gm-s-go').tap();
  await expect(gm.locator('#gm-s-msg')).toContainText('Session 1 began');
  await expect(gm.locator('#gm-s-end')).toBeVisible();
  while (await gm.locator('.sys-overlay.show').count()) {
    await gm.keyboard.press('Escape');
  }
  await gm.locator('[data-gm-tab="live"]').tap();
  await expect(gm.locator('#gm-end-night')).toBeVisible();

  // Wait until Mira's pushed sheet arrives on the GM phone, then seed Session 1 facts on Mira and push.
  await expect.poll(async () => gm.evaluate(() => hunterApp.api.sync.remoteSheets().length), { timeout: 20_000 }).toBe(1);

  await mira.evaluate(() => {
    const day = '2026-12-01';
    const at = '2026-12-01T19:12:00.000Z';
    hunterApp.store.update((d: any) => {
      const h = d.hunters.find((x: any) => x.id === d.settings.activeHunterId);
      h.notes = 'MIRA_PRIVATE_DIARY_SECRET';
      h.chronicle.facts.push(
        {
          kind: 'fight', outcome: 'won', rounds: 3, up: true, downs: 0, low: 60, endPct: 80, exactOne: false,
          struck: 2, hits: 4, crits: 1, critRun: 1, avoided: 1, dealt: 32, taken: 10, healed: 0, hexes: 0,
          kills: 2, bosses: 1, turnKills: 1, items: 0, allies: 0, alliesDown: 0, sideUp: 1, foes: 2,
          foeTop: 0, bossTop: 0, gate: 'Tidewall Cannery Gate', names: 'Goblin Chief',
          at, day, session: 1,
        },
        { kind: 'gate', name: 'Tidewall Cannery Gate', rank: 'E', above: 0, toBreak: 2, at, day, session: 1 },
        { kind: 'level', level: 2, at, day, session: 1 },
        { kind: 'feat', key: 'first-blood', name: 'First Blood', hidden: false, at, day, session: 1 },
      );
    }, 'test-setup');
  });

  // Wait until Mira's Session 1 facts arrive in the GM's remoteSheets cache.
  await expect.poll(async () => gm.evaluate(() => {
    const s = hunterApp.api.sync.remoteSheets()[0];
    return s?.data?.chronicle?.facts?.filter((f: any) => f.session === 1).length ?? 0;
  }), { timeout: 25_000 }).toBeGreaterThanOrEqual(4);

  // Add a GM-only secret line to save.log and a Fight started timestamp 9 minutes after Session 1 began.
  await gm.evaluate(() => {
    hunterApp.store.update((d: any) => {
      const start = d.log.find((e: any) => e.title === 'Session 1 began');
      const startMs = start ? Date.parse(start.at) : Date.now() - 9 * 60_000;
      const fightAt = new Date(startMs + 9 * 60_000).toISOString();
      d.log.unshift(
        { id: 'l-gm-secret', at: fightAt, kind: 'gm', hunterId: null, title: 'GM Note', text: 'GM_ONLY_SECRET_LOG_LINE' },
        { id: 'l-fight-start', at: fightAt, kind: 'gate', hunterId: null, title: 'Fight started', text: 'Fighting inside "Tidewall Cannery Gate" (E-rank).' },
      );
    }, 'test-setup');
  });

  // GM opens End the night from GM Live room strip.
  await gm.locator('#gm-end-night').tap();
  const dlg = gm.locator('[data-end-night-dialog]');
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('[data-nt-prev]')).toContainText('Session 1 recap');
  await expect(dlg.locator('[data-nt-prev]')).toContainText('Tidewall Cannery Gate');
  await expect(dlg.locator('[data-nt-prev]')).not.toContainText('GM_ONLY_SECRET_LOG_LINE');
  await expect(dlg.locator('[data-nt-prev]')).not.toContainText('MIRA_PRIVATE_DIARY_SECRET');

  const report = await dlg.locator('[data-nt-report]').inputValue();
  expect(report).toContain('Session 1 night report');
  expect(report).toContain('Who came (1): Mira');
  expect(report).toContain('Fights: 1 (1 won)');
  expect(report).toContain('Gates cleared: Tidewall Cannery Gate');
  expect(report).toContain('Bosses defeated: 1');
  expect(report).toContain('Levels gained: 1 (Mira to level 2)');
  expect(report).toContain('Minutes from session start to first fight: 9');
  expect(report).not.toContain('GM_ONLY_SECRET_LOG_LINE');
  expect(report).not.toContain('MIRA_PRIVATE_DIARY_SECRET');

  await dlg.locator('[data-nt-note]').fill('Meet back at the pier.');
  await expect(dlg.locator('[data-nt-prev]')).toContainText('Meet back at the pier.');
  await dlg.locator('[data-nt-send]').tap();
  await expect(dlg.locator('[data-nt-send-msg]')).toContainText('Session 1 recap sent to the room.');
  // Send disables after success; editing re-enables as Update and reuses the same card id (no duplicate in Journal).
  await expect(dlg.locator('[data-nt-send]')).toBeDisabled();
  await dlg.locator('[data-nt-note]').fill('Meet back at the pier at dusk.');
  await expect(dlg.locator('[data-nt-send]')).toBeEnabled();
  await dlg.locator('[data-nt-send]').tap();
  await expect(dlg.locator('[data-nt-send]')).toBeDisabled();
  await dlg.locator('[data-nt-close]').tap();
  await expect(dlg).toHaveCount(0);
  // Resending an updated recap in the same modal writes only one "Session 1 ended" log entry.
  const endedLogs = await gm.evaluate(() => hunterApp.store.get().log.filter((e: any) => e.title === 'Session 1 ended').length);
  expect(endedLogs).toBe(1);

  // Mira receives ONE recap card updated in place, pinned at the top of Journal with Session 1 badge, and opens it cleanly at 360px.
  await expect(mira.locator('#journal-pill [data-journal-badge]')).toHaveText('1', { timeout: 20_000 });
  await dismissAll(mira, 4);
  await mira.locator('#journal-pill [data-journal-pill]').tap();
  await expect(mira.locator('#journal-sheet')).toBeVisible();
  await expect(mira.locator('#journal-sheet [data-jr-pinned]')).toContainText('Session 1 recap');
  await expect(mira.locator('#journal-sheet [data-jr-pinned] [data-jr-session="1"]')).toHaveText('Session 1');
  await expect(mira.locator('#journal-sheet .jr-list')).toHaveCount(0);
  await mira.locator('#journal-sheet [data-jr-pinned] [data-jr-open]').tap();
  await expect(mira.locator('#journal-sheet [data-jr-body]')).toHaveText('Meet back at the pier at dusk.');
  await expect(mira.locator('#journal-sheet [data-jr-lines]')).toContainText('Tidewall Cannery Gate');
  await mira.keyboard.press('Escape');
  await expect(mira.locator('#journal-sheet')).toBeHidden();

  // Mira opens Status on a later day (her Session 1 facts are stamped 2026-12-01) -> automatic Welcome back Last session banner shows with zero penalty!
  await go(mira, 'status');
  const banner = mira.locator('#view-status [data-return-notice]');
  await expect(banner).toBeVisible();
  await expect(banner.locator('[data-ret-last]')).toContainText('Last session (Session 1)');
  await expect(banner.locator('[data-ret-last]')).toContainText('Cleared Tidewall Cannery Gate.');
  await expect(banner.locator('[data-ret-last]')).toContainText('Won 1 fight and defeated 1 boss.');
  await expect(banner.locator('[data-ret-last]')).toContainText('Reached level 2.');
  await expect(banner.locator('[data-ret-last]')).toContainText('Earned the feat First Blood.');

  // Dismissing the banner persists in device memory across reload.
  await banner.locator('[data-ret-dismiss]').tap();
  await expect(banner).toHaveCount(0);
  await mira.reload();
  await mira.waitForFunction(() => window.hunterApp && document.querySelectorAll('#nav-top a').length > 0, null, { timeout: 15_000 });
  await go(mira, 'status');
  await expect(mira.locator('#view-status [data-return-notice]')).toHaveCount(0);

  // Starting Session 2 and sending a Session 2 recap pins Session 2 at the top of Mira's Journal while Session 1 stays in Story.
  await go(gm, 'gm');
  await gm.locator('[data-gm-tab="prep"]').tap();
  await gm.locator('#gm-s-go').tap();
  await expect(gm.locator('#gm-s-msg')).toContainText('Session 2 began');
  while (await gm.locator('.sys-overlay.show').count()) {
    await gm.keyboard.press('Escape');
  }
  await gm.locator('#gm-s-end').tap();
  const dlg2 = gm.locator('[data-end-night-dialog]');
  await expect(dlg2).toBeVisible();
  await dlg2.locator('[data-nt-send]').tap();
  await expect(dlg2.locator('[data-nt-send-msg]')).toContainText('Session 2 recap sent to the room.');
  await dlg2.locator('[data-nt-close]').tap();

  await expect(mira.locator('#journal-pill [data-journal-badge]')).toHaveText('1', { timeout: 20_000 });
  await dismissAll(mira, 4);
  await mira.locator('#journal-pill [data-journal-pill]').tap();
  await expect(mira.locator('#journal-sheet [data-jr-pinned]')).toContainText('Session 2 recap');
  await expect(mira.locator('#journal-sheet .jr-list')).toContainText('Session 1 recap');
});

test('a pending Last session banner does not trigger extra redraws on fight doc changes', async ({ device }) => {
  const gmDev = await device('gm');
  const miraDev = await device('mira', { viewport: SMALL_PHONE });
  const { page: gm } = gmDev;
  const { page: mira } = miraDev;

  await openApp(gm);
  await onboardGM(gm);
  const code = await createRoom(gm);

  await openApp(mira);
  await onboardPlayer(mira, 'Mira', code);

  // Wait for room sync, then seed a Session 1 fact from days ago so Mira has a pending Last session banner (undismissed).
  await expect.poll(async () => gm.evaluate(() => hunterApp.api.sync.remoteSheets().length), { timeout: 20_000 }).toBe(1);
  await mira.evaluate(() => {
    hunterApp.store.update((d: any) => {
      const h = d.hunters.find((x: any) => x.id === d.settings.activeHunterId);
      h.chronicle.facts.push({
        kind: 'fight', outcome: 'won', rounds: 2, up: true, downs: 0, low: 80, endPct: 90, exactOne: false,
        struck: 1, hits: 3, crits: 0, critRun: 0, avoided: 0, dealt: 20, taken: 5, healed: 0, hexes: 0,
        kills: 1, bosses: 0, turnKills: 1, items: 0, allies: 0, alliesDown: 0, sideUp: 1, foes: 1,
        foeTop: 0, bossTop: null, gate: 'Goblin Den', names: 'Goblin',
        at: '2026-12-01T19:00:00.000Z', day: '2026-12-01', session: 1,
      });
    }, 'test-setup');
  });

  // Confirm the Last session banner is pending on Status, then leave it undismissed.
  await go(mira, 'status');
  await expect(mira.locator('#view-status [data-return-notice] [data-ret-last]')).toBeVisible();

  // GM starts a real fight from GM Live -> Gate -> Ready gates, and wait until Mira receives the live fight doc.
  await go(gm, 'gm');
  await gm.locator('#gm-actions [data-gm-act="gate"]').tap();
  await gm.locator('#gm-sheet [data-gm-tpl-row="drainage-culvert-crawl"] [data-gm-tpl-start]').tap();
  await expect(gm.locator('#view-combat [data-next]:visible').first()).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => mira.evaluate(() => Boolean(hunterApp.api.sync.doc('fight'))), { timeout: 20_000 }).toBe(true);
  await dismissAll(mira, 4);

  // Move Mira to Dice (banner still pending on Status) and measure app.redraw() calls over exactly 1 fight-doc sync:docs.
  await go(mira, 'dice');
  await mira.evaluate(() => {
    const w = window as any;
    w.__g5Redraws = 0;
    w.__g5DocEvents = 0;
    w.__g5RedrawsAtOneDoc = null;
    const orig = w.hunterApp.redraw;
    w.hunterApp.redraw = () => { w.__g5Redraws++; return orig(); };
    // Registered after app listeners, so __g5Redraws holds the exact count after the 1st sync:docs completes.
    w.hunterApp.on('sync:docs', () => {
      w.__g5DocEvents++;
      if (w.__g5DocEvents === 1) w.__g5RedrawsAtOneDoc = w.__g5Redraws;
    });
  });

  await gm.locator('#view-combat [data-next]:visible').first().tap();
  await expect.poll(async () => mira.evaluate(() => (window as any).__g5RedrawsAtOneDoc), { timeout: 20_000 }).not.toBeNull();
  const pendingAtOneDoc = await mira.evaluate(() => (window as any).__g5RedrawsAtOneDoc as number);

  // Confirm the banner was genuinely pending, dismiss it, then measure the exact count over 1 fight-doc sync:docs again.
  await dismissAll(mira, 4);
  await go(mira, 'status');
  await dismissAll(mira, 4);
  const banner = mira.locator('#view-status [data-return-notice]');
  await expect(banner.locator('[data-ret-last]')).toBeVisible();
  await banner.locator('[data-ret-dismiss]').tap();
  await expect(banner).toHaveCount(0);

  await go(mira, 'dice');
  await mira.evaluate(() => {
    const w = window as any;
    w.__g5Redraws = 0;
    w.__g5DocEvents = 0;
    w.__g5RedrawsAtOneDoc = null;
  });
  await gm.locator('#view-combat [data-next]:visible').first().tap();
  await expect.poll(async () => mira.evaluate(() => (window as any).__g5RedrawsAtOneDoc), { timeout: 20_000 }).not.toBeNull();
  const dismissedAtOneDoc = await mira.evaluate(() => (window as any).__g5RedrawsAtOneDoc as number);

  // Without the lastReturnBanner guard in quests.js, the pending banner adds 1 extra app.redraw() on that 1 sync:docs.
  expect(pendingAtOneDoc).toBe(dismissedAtOneDoc);
});
