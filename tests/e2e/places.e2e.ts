// Unit d6 Place registry: consistent Neon labels across phone & desktop bars and More,
// addressable sub-tabs surviving reload, app.open(placeId) & #/view/tab/part deep jumps,
// and non-#/ hashes ignored by the router.
import {
  test,
  expect,
  setupGoblinDenGM,
  onboardPlayer,
  onboardDesktopPlayer,
  dismissAll,
  statusTab,
  gmTab,
  settingsTab,
  workshopTab,
  openMore,
  SMALL_PHONE,
  LAPTOP,
} from './helpers.ts';

test('place registry labels, More groups, sub-tab reload addresses, app.open jumps, and non-#/ hash ignore at 360 px', async ({ device }) => {
  const player = (await device('pl-places-360', { viewport: SMALL_PHONE })).page;
  await onboardPlayer(player, 'Sera Places');
  await dismissAll(player, 4);

  await test.step('player phone bar shows Sheet, Fight, Quests, Dice, More and More shows This phone + Backup and restore', async () => {
    await expect(player.locator('#nav-bottom .tab .nl')).toHaveText(['Sheet', 'Fight', 'Quests', 'Dice', 'More']);
    await openMore(player);
    await expect(player.locator('#more-sheet .more-grp > h3')).toHaveText(['Play', 'Reference', 'This phone']);
    await expect(player.locator('#more-sheet [data-more-place="backup"] .nl')).toHaveText('Backup and restore');
    await expect(player.locator('#more-sheet [data-more-action="quickstart"] .nl')).toHaveText('Quick start');
    await player.locator('#more-sheet [data-more-place="backup"]').tap();
    await expect(player).toHaveURL(/#\/settings\/backup$/);
    await expect(player.locator('#view-settings [data-settings-tab="backup"]')).toHaveAttribute('aria-selected', 'true');
  });

  await test.step('sub-tabs update the address and survive reload on Sheet and Settings', async () => {
    await statusTab(player, 'gear');
    await expect(player).toHaveURL(/#\/status\/gear$/);
    await player.reload({ waitUntil: 'networkidle' });
    await player.waitForFunction(() => window.hunterApp && document.querySelectorAll('#nav-bottom a').length > 0);
    await expect(player.locator('#view-status')).toBeVisible();
    await expect(player.locator('#view-status [data-status-tab="gear"]')).toHaveAttribute('aria-selected', 'true');

    await settingsTab(player, 'sound');
    await expect(player).toHaveURL(/#\/settings\/sound$/);
    await player.reload({ waitUntil: 'networkidle' });
    await player.waitForFunction(() => window.hunterApp && document.querySelectorAll('#nav-bottom a').length > 0);
    await expect(player.locator('#view-settings')).toBeVisible();
    await expect(player.locator('#view-settings [data-settings-tab="sound"]')).toHaveAttribute('aria-selected', 'true');
  });

  await test.step('non-#/ hashes stay ignored by the router without leaving the current view', async () => {
    await player.evaluate(() => { location.hash = '#invite=ABCDEF'; });
    await expect(player.locator('#view-settings')).toBeVisible();
    await expect(player.locator('#view-settings [data-settings-tab="sound"]')).toHaveAttribute('aria-selected', 'true');
  });

  const gm = (await device('gm-places-360', { viewport: SMALL_PHONE })).page;
  await setupGoblinDenGM(gm);

  await test.step('GM phone bar, More groups, Prep/Workshop sub-tab reload, and app.open deep jumps work end to end', async () => {
    await expect(gm.locator('#nav-bottom .tab .nl')).toHaveText(['Table', 'Fight', 'Quests', 'Dice', 'More']);
    await openMore(gm);
    await expect(gm.locator('#more-sheet .more-grp > h3')).toHaveText(['Prep', 'Play', 'Reference', 'This phone']);
    await expect(gm.locator('#more-sheet [data-more-place="status"] .nl')).toHaveText('Sheet');
    await gm.locator('#more-sheet [data-more-close]').tap();

    await gmTab(gm, 'prep');
    await expect(gm).toHaveURL(/#\/gm\/prep$/);
    await gm.reload({ waitUntil: 'networkidle' });
    await gm.waitForFunction(() => window.hunterApp && document.querySelectorAll('#nav-bottom a').length > 0);
    await expect(gm.locator('#view-gm')).toBeVisible();
    await expect(gm.locator('#view-gm [data-gm-tab="prep"]')).toHaveAttribute('aria-selected', 'true');

    await workshopTab(gm, 'monster');
    await expect(gm).toHaveURL(/#\/workshop\/monster$/);
    await gm.reload({ waitUntil: 'networkidle' });
    await gm.waitForFunction(() => window.hunterApp && document.querySelectorAll('#nav-bottom a').length > 0);
    await expect(gm.locator('#view-workshop')).toBeVisible();
    await expect(gm.locator('#view-workshop [data-ws-tab="monster"]')).toHaveAttribute('aria-selected', 'true');

    // Deep jumps through app.open and legacy aliases
    await gm.evaluate(() => hunterApp.open('gm:stories'));
    await expect(gm).toHaveURL(/#\/gm\/prep\/stories$/);
    await expect(gm.locator('#view-gm [data-tog="stories"]')).toHaveAttribute('aria-expanded', 'true');

    await gm.evaluate(() => hunterApp.open('cheat'));
    await expect(gm).toHaveURL(/#\/rules\/cheat$/);
    await expect(gm.locator('#rr-cheat')).toHaveAttribute('open', '');

    await gm.evaluate(() => hunterApp.open('house-rules', { part: 'damage' }));
    await expect(gm).toHaveURL(/#\/house-rules\/damage$/);
    await expect(gm.locator('#gm-dt-statuses-fold')).toHaveAttribute('open', '');

    await gm.evaluate(() => { location.hash = '#/gm/prep/rules'; });
    await expect(gm).toHaveURL(/#\/house-rules$/);
    await expect(gm.locator('#view-house-rules')).toBeVisible();

    await gm.evaluate(() => hunterApp.open('shop'));
    await expect(gm.locator('.shoped-ov [role=dialog]')).toBeVisible();
    await gm.keyboard.press('Escape');
    await expect(gm.locator('.shoped-ov [role=dialog]')).toHaveCount(0);
  });
});

test('desktop 1280 player top bar uses Sheet from the place registry', async ({ device }) => {
  const player = (await device('pl-places-1280', { viewport: LAPTOP, mouse: true })).page;
  await onboardDesktopPlayer(player, 'Sera Desk');
  await expect(player.locator('#nav-top .tab .nl')).toHaveText(['Sheet', 'Fight', 'Quests', 'Reference', 'Room']);
});
