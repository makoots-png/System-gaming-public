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
  go,
  gateAct,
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
    await expect(player.locator('#more-sheet [data-more-place="room"]')).toHaveCount(0);
    await expect(player.locator('#more-sheet [data-more-place="shop"] .nl')).toHaveText('Shop');
    await expect(player.locator('#more-sheet [data-more-place="backup"] .nl')).toHaveText('Backup and restore');
    await expect(player.locator('#more-sheet [data-more-action="quickstart"] .nl')).toHaveText('Quick start');
    // Room stays reachable in Find even after leaving More
    await player.locator('#find-input').fill('Room');
    await expect(player.locator('#find-results button.find-item', { hasText: 'Room' }).first()).toBeVisible();
    await player.locator('#more-sheet [data-find-clear]').tap();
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

    // Skills is its own Sheet tab, survives reload, and aliases legacy #/status/gear/skills
    await statusTab(player, 'skills');
    await expect(player).toHaveURL(/#\/status\/skills$/);
    await expect(player.locator('#view-status [data-panel="skills"]')).toBeVisible();
    await player.reload({ waitUntil: 'networkidle' });
    await player.waitForFunction(() => window.hunterApp && document.querySelectorAll('#nav-bottom a').length > 0);
    await expect(player.locator('#view-status')).toBeVisible();
    await expect(player.locator('#view-status [data-status-tab="skills"]')).toHaveAttribute('aria-selected', 'true');
    await expect(player.locator('#view-status [data-panel="skills"]')).toBeVisible();
    await player.evaluate(() => { location.hash = '#/status/gear/skills'; });
    await expect(player).toHaveURL(/#\/status\/skills$/);
    await expect(player.locator('#view-status [data-status-tab="skills"]')).toHaveAttribute('aria-selected', 'true');

    // Shop in More opens #/status/gear/shop directly on the Bag's Shop pane and survives reload
    await openMore(player);
    await player.locator('#more-sheet [data-more-place="shop"]').tap();
    await expect(player).toHaveURL(/#\/status\/gear\/shop$/);
    await expect(player.locator('#view-status [data-status-tab="gear"]')).toHaveAttribute('aria-selected', 'true');
    await expect(player.locator('#view-status [data-panel="inventory"] [data-tab="shop"]')).toHaveAttribute('aria-selected', 'true');
    await expect(player.locator('#view-status [data-panel="inventory"] [data-pane="shop"]')).toBeVisible();
    await player.reload({ waitUntil: 'networkidle' });
    await player.waitForFunction(() => window.hunterApp && document.querySelectorAll('#nav-bottom a').length > 0);
    await expect(player).toHaveURL(/#\/status\/gear\/shop$/);
    await expect(player.locator('#view-status [data-panel="inventory"] [data-tab="shop"]')).toHaveAttribute('aria-selected', 'true');
    await expect(player.locator('#view-status [data-panel="inventory"] [data-pane="shop"]')).toBeVisible();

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

  await test.step('GM phone bar, More groups (Prep first, no Room, Keystones when on), Prep reload, and aliases work end to end', async () => {
    await expect(gm.locator('#nav-bottom .tab .nl')).toHaveText(['Table', 'Fight', 'Quests', 'Dice', 'More']);
    await openMore(gm);
    await expect(gm.locator('#more-sheet .more-grp > h3')).toHaveText(['Prep', 'Play', 'Reference', 'This phone']);
    await expect(gm.locator('#more-sheet [data-more-group="prep"] .more-item').first().locator('.nl')).toHaveText('Prep');
    await expect(gm.locator('#more-sheet [data-more-place="room"]')).toHaveCount(0);
    await expect(gm.locator('#more-sheet [data-more-place="status"] .nl')).toHaveText('Sheet');
    // Enable Keystones and confirm GM has a Keystones door in More and Find
    await gm.evaluate(() => hunterApp.store.update((d: any) => {
      d.rulesOverrides = { ...d.rulesOverrides, fight: { ...(d.rulesOverrides?.fight || {}), keystone: { on: true } } };
    }, 'test-keystones-on'));
    await gm.locator('#more-sheet [data-more-close]').tap();
    await openMore(gm);
    await expect(gm.locator('#more-sheet [data-more-place="keystones"] .nl')).toHaveText('Keystones');
    await gm.locator('#find-input').fill('Keystones');
    await expect(gm.locator('#find-results button.find-item', { hasText: 'Keystones' }).first()).toBeVisible();
    await gm.locator('#more-sheet [data-find-clear]').tap();
    await gm.locator('#more-sheet [data-more-place="prep"]').tap();

    await expect(gm).toHaveURL(/#\/prep$/);
    await expect(gm.locator('#view-prep')).toBeVisible();
    await gm.reload({ waitUntil: 'networkidle' });
    await gm.waitForFunction(() => window.hunterApp && document.querySelectorAll('#nav-bottom a').length > 0);
    await expect(gm.locator('#view-prep')).toBeVisible();

    // Legacy setTab('gm', 'prep') and #/gm/prep hashes alias to #/prep
    await gmTab(gm, 'live');
    await expect(gm.locator('#view-gm')).toBeVisible();
    await gm.evaluate(() => hunterApp.setTab('gm', 'prep'));
    await expect(gm).toHaveURL(/#\/prep$/);
    await expect(gm.locator('#view-prep')).toBeVisible();

    await workshopTab(gm, 'monster');
    await expect(gm).toHaveURL(/#\/workshop\/monster$/);
    await gm.reload({ waitUntil: 'networkidle' });
    await gm.waitForFunction(() => window.hunterApp && document.querySelectorAll('#nav-bottom a').length > 0);
    await expect(gm.locator('#view-workshop')).toBeVisible();
    await expect(gm.locator('#view-workshop [data-ws-tab="monster"]')).toHaveAttribute('aria-selected', 'true');

    // Deep jumps through app.open and legacy aliases
    await gm.evaluate(() => hunterApp.open('gm:stories'));
    await expect(gm).toHaveURL(/#\/prep\/stories$/);
    await expect(gm.locator('#view-prep [data-tog="stories"]')).toHaveAttribute('aria-expanded', 'true');

    await gm.evaluate(() => { location.hash = '#/gm/prep/tables'; });
    await expect(gm).toHaveURL(/#\/prep\/tables$/);
    await expect(gm.locator('#view-prep [data-tog="tables"]')).toHaveAttribute('aria-expanded', 'true');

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

test('desktop 1280 top bars and pruned More lists work for both player and GM', async ({ device }) => {
  const player = (await device('pl-places-1280', { viewport: LAPTOP, mouse: true })).page;
  await onboardDesktopPlayer(player, 'Sera Desk');
  await expect(player.locator('#nav-top .tab .nl')).toHaveText(['Sheet', 'Fight', 'Quests', 'Reference', 'Shop']);
  await openMore(player);
  await expect(player.locator('#more-sheet .more-grp > h3')).toHaveText(['This phone']);
  await expect(player.locator('#more-sheet [data-more-place="room"]')).toHaveCount(0);
  await player.keyboard.press('Escape');
  await player.locator('#nav-top .tab', { hasText: 'Shop' }).click();
  await expect(player).toHaveURL(/#\/status\/gear\/shop$/);
  await expect(player.locator('#nav-top .tab', { hasText: 'Shop' })).toHaveAttribute('aria-current', 'page');
  await expect(player.locator('#nav-top .tab', { hasText: 'Sheet' })).not.toHaveAttribute('aria-current', 'page');
  await expect(player.locator('#view-status [data-panel="inventory"] [data-tab="shop"]')).toHaveAttribute('aria-selected', 'true');
  await expect(player.locator('#view-status [data-panel="inventory"] [data-pane="shop"]')).toBeVisible();
  // Switching back to Bag Items returns desktop highlight to Sheet; tapping Bag Shop lights Shop again
  await player.locator('#view-status [data-panel="inventory"] [data-tab="items"]').click();
  await expect(player).toHaveURL(/#\/status\/gear$/);
  await expect(player.locator('#nav-top .tab', { hasText: 'Sheet' })).toHaveAttribute('aria-current', 'page');
  await expect(player.locator('#nav-top .tab', { hasText: 'Shop' })).not.toHaveAttribute('aria-current', 'page');
  await player.locator('#view-status [data-panel="inventory"] [data-tab="shop"]').click();
  await expect(player).toHaveURL(/#\/status\/gear\/shop$/);
  await expect(player.locator('#nav-top .tab', { hasText: 'Shop' })).toHaveAttribute('aria-current', 'page');
  await expect(player.locator('#nav-top .tab', { hasText: 'Sheet' })).not.toHaveAttribute('aria-current', 'page');

  const gm = (await device('gm-places-1280', { viewport: LAPTOP, mouse: true })).page;
  await setupGoblinDenGM(gm);
  await expect(gm.locator('#nav-top .tab .nl')).toHaveText(['Table', 'Fight', 'Quests', 'Prep', 'Sheet']);
  await gm.locator('#nav-top .tab', { hasText: 'Prep' }).click();
  await expect(gm).toHaveURL(/#\/prep$/);
  await expect(gm.locator('#view-prep')).toBeVisible();
  await expect(gm.locator('#nav-sub a')).toHaveText(['Overview', 'Workshop', 'House rules', 'Bestiary']);
  await expect(gm.locator('#nav-sub a[href="#/prep"]')).toHaveAttribute('aria-current', 'page');
  await openMore(gm);
  await expect(gm.locator('#more-sheet [data-more-place="shop"] .nl')).toHaveText('Shop stock');
  await expect(gm.locator('#more-sheet [data-more-place="shadows"] .nl')).toHaveText('Shadows');
  await expect(gm.locator('#more-sheet [data-more-place="room"]')).toHaveCount(0);
  await expect(gm.locator('#more-sheet [data-more-place="workshop"]')).toHaveCount(0);
  await gm.locator('#more-sheet [data-more-place="shop"]').click();
  await expect(gm.locator('.shoped-ov [role=dialog]')).toBeVisible();
  await gm.keyboard.press('Escape');
  await expect(gm.locator('.shoped-ov [role=dialog]')).toHaveCount(0);
});

test('d10 way back after cross-screen jumps shows at 360 and 1280 and clears on return or chrome nav', async ({ device }) => {
  const player = (await device('pl-back-360', { viewport: SMALL_PHONE })).page;
  await onboardPlayer(player, 'Sera Back');
  await dismissAll(player, 4);

  await test.step('player jump from Sheet > Build to Keystones shows Back to Sheet and returns to Build', async () => {
    await expect(player.locator('#back-bar')).toBeHidden();
    await player.evaluate(() => hunterApp.store.update((d: any) => {
      d.rulesOverrides = { ...d.rulesOverrides, fight: { ...(d.rulesOverrides?.fight || {}), keystone: { on: true } } };
    }, 'test-d10-ks-on'));
    await statusTab(player, 'build');
    await expect(player.locator('#view-status [data-ks-codex]')).toBeVisible();
    await player.locator('#view-status [data-ks-codex]').tap();
    await expect(player.locator('#view-keystones')).toBeVisible();
    await expect(player.locator('#back-bar')).toBeVisible();
    await expect(player.locator('#back-bar [data-back-lbl]')).toHaveText('Back to Sheet');
    const h = await player.locator('#back-bar [data-back-go]').evaluate(el => el.getBoundingClientRect().height);
    expect(h, 'back button meets 44px phone tap target').toBeGreaterThanOrEqual(44);
    await player.locator('#back-bar [data-back-go]').tap();
    await expect(player).toHaveURL(/#\/status\/build$/);
    await expect(player.locator('#view-status [data-status-tab="build"]')).toHaveAttribute('aria-selected', 'true');
    await expect(player.locator('#back-bar')).toBeHidden();
  });

  await test.step('player Quests to Gates sibling switch does not show a back bar', async () => {
    await player.locator('#nav-bottom a[href="#/quests"]').tap();
    await expect(player.locator('#view-quests')).toBeVisible();
    await expect(player.locator('#back-bar')).toBeHidden();
    await player.locator('#view-quests .qg-nav [data-qg="gates"]').tap();
    await expect(player.locator('#view-gates')).toBeVisible();
    await expect(player.locator('#back-bar')).toBeHidden();
  });

  const gm = (await device('gm-back-360', { viewport: SMALL_PHONE })).page;
  await setupGoblinDenGM(gm);

  await test.step('GM jumps from Rules Edit link and Workshop Bestiary/Gates show a quiet back bar and restore tab', async () => {
    await expect(gm.locator('#back-bar')).toBeHidden();

    // Plain programmatic hunterApp.go('gates') is not a jump and must not show a back bar
    await go(gm, 'gates');
    await expect(gm.locator('#view-gates')).toBeVisible();
    await expect(gm.locator('#back-bar')).toBeHidden();

    // Opening House rules via More (primary chrome) shows no back bar
    await openMore(gm);
    await gm.locator('#more-sheet [data-more-place="house-rules"]').tap();
    await expect(gm.locator('#view-house-rules')).toBeVisible();
    await expect(gm.locator('#back-bar')).toBeHidden();

    // Rules section Edit link -> House rules -> Back to Rules
    await openMore(gm);
    await gm.locator('#more-sheet [data-more-place="rules"]').tap();
    await expect(gm.locator('#view-rules')).toBeVisible();
    await expect(gm.locator('#back-bar')).toBeHidden();
    await gm.locator('#view-rules [data-rr-edit]').first().tap();
    await expect(gm.locator('#view-house-rules')).toBeVisible();
    await expect(gm.locator('#back-bar')).toBeVisible();
    await expect(gm.locator('#back-bar [data-back-lbl]')).toHaveText('Back to Rules');
    await gm.locator('#back-bar [data-back-go]').tap();
    await expect(gm.locator('#view-rules')).toBeVisible();
    await expect(gm.locator('#back-bar')).toBeHidden();

    // Workshop > Monsters -> Bestiary -> Back to Workshop (restores Monsters tab)
    await workshopTab(gm, 'monster');
    await expect(gm.locator('#view-workshop [data-bestiary]')).toBeVisible();
    await gm.locator('#view-workshop [data-bestiary]').tap();
    await expect(gm.locator('#view-bestiary')).toBeVisible();
    await expect(gm.locator('#back-bar')).toBeVisible();
    await expect(gm.locator('#back-bar [data-back-lbl]')).toHaveText('Back to Workshop');
    await gm.locator('#back-bar [data-back-go]').tap();
    await expect(gm).toHaveURL(/#\/workshop\/monster$/);
    await expect(gm.locator('#view-workshop [data-ws-tab="monster"]')).toHaveAttribute('aria-selected', 'true');
    await expect(gm.locator('#back-bar')).toBeHidden();

    // Workshop > Ready gates -> Gates -> Back to Workshop (restores Ready gates tab)
    await workshopTab(gm, 'gate');
    await gm.locator('#view-workshop [data-open-gates]').tap();
    await expect(gm.locator('#view-gates')).toBeVisible();
    await expect(gm.locator('#back-bar')).toBeVisible();
    await expect(gm.locator('#back-bar [data-back-lbl]')).toHaveText('Back to Workshop');

    // Scroll so sticky #back-bar sits at the top edge under both #more-backdrop and .sys-overlay, then verify backdrop taps never tap through
    await gm.evaluate(() => window.scrollTo(0, 120));
    const backBox = (await gm.locator('#back-bar [data-back-go]').boundingBox())!;
    const overBack = { x: Math.round(backBox.x + backBox.width / 2), y: Math.round(backBox.y + backBox.height / 2) };
    await openMore(gm);
    await gm.touchscreen.tap(overBack.x, overBack.y);
    await expect(gm.locator('#more-sheet')).toBeHidden();
    await expect(gm.locator('#view-gates')).toBeVisible();
    await expect(gm.locator('#back-bar')).toBeVisible();

    const goblinGate = gm.locator('#view-gates .gate[data-id]', { hasText: 'Goblin Den' });
    await gateAct(gm, goblinGate, 'delete');
    await expect(gm.locator('.sys-overlay.show .sys-window.sys-warn')).toBeVisible();
    const backBoxAfterScroll = (await gm.locator('#back-bar [data-back-go]').boundingBox())!;
    await gm.touchscreen.tap(Math.round(backBoxAfterScroll.x + backBoxAfterScroll.width / 2), Math.round(backBoxAfterScroll.y + backBoxAfterScroll.height / 2));
    await expect(gm.locator('.sys-overlay.show .sys-window.sys-warn')).toHaveCount(0);
    await expect(gm.locator('#view-gates')).toBeVisible();
    await expect(goblinGate).toBeVisible();
    await expect(gm.locator('#back-bar')).toBeVisible();

    await gm.locator('#back-bar [data-back-go]').tap();
    await expect(gm).toHaveURL(/#\/workshop\/gate$/);
    await expect(gm.locator('#back-bar')).toBeHidden();

    // Primary nav tap clears any active back bar
    await gm.locator('#view-workshop [data-open-gates]').tap();
    await expect(gm.locator('#view-gates')).toBeVisible();
    await expect(gm.locator('#back-bar')).toBeVisible();
    await gm.locator('#nav-bottom a[href="#/combat"]').tap();
    await expect(gm.locator('#view-combat')).toBeVisible();
    await expect(gm.locator('#back-bar')).toBeHidden();
  });

  const desk = (await device('gm-back-1280', { viewport: LAPTOP, mouse: true })).page;
  await setupGoblinDenGM(desk);

  await test.step('desktop 1280 Prep -> GM quick card and Rules -> House rules show Back and clear on sub-bar click', async () => {
    await desk.locator('#nav-top .tab', { hasText: 'Prep' }).click();
    await expect(desk.locator('#view-prep')).toBeVisible();
    await expect(desk.locator('#back-bar')).toBeHidden();
    await desk.locator('#view-prep [data-prep-go="cheat"]').click();
    await expect(desk.locator('#view-rules')).toBeVisible();
    await expect(desk.locator('#back-bar')).toBeVisible();
    await expect(desk.locator('#back-bar [data-back-lbl]')).toHaveText('Back to Prep');

    // Rules header House rules button -> Back to Rules
    await desk.locator('#view-rules [data-rr-hr]').click();
    await expect(desk.locator('#view-house-rules')).toBeVisible();
    await expect(desk.locator('#back-bar')).toBeVisible();
    await expect(desk.locator('#back-bar [data-back-lbl]')).toHaveText('Back to Rules');

    // Clicking desktop sub-bar clears the back bar
    await desk.locator('#nav-sub a[href="#/workshop"]').click();
    await expect(desk.locator('#view-workshop')).toBeVisible();
    await expect(desk.locator('#back-bar')).toBeHidden();
  });
});
