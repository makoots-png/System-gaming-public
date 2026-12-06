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
