// Unit d7 Global Find: pinned at the top of More (not auto-focused on touch), opened with / on desktop,
// finds places, rules, Workshop entries, monsters, items, skills, quests, and gates, and hides GM rows & secret quests from players.
import {
  test,
  expect,
  setupGoblinDenGM,
  onboardPlayer,
  onboardDesktopPlayer,
  dismissAll,
  openMore,
  SMALL_PHONE,
  LAPTOP,
} from './helpers.ts';
import { FIND_WORDS } from '../../src/core/find.ts';

test('phone Find at 360 px is not auto-focused on touch, jumps across rules/monsters/items, and hides GM rows & secret quests from players', async ({ device }) => {
  const player = (await device('pl-find-360', { viewport: SMALL_PHONE })).page;
  await onboardPlayer(player, 'Sera Find');
  await dismissAll(player, 4);

  // Seed one normal quest and one secret quest on the player's hunter to verify secret-quest filtering in Find
  await player.evaluate(() => {
    const hid = hunterApp.store.active().id;
    hunterApp.api.quests.issue([hid], { kind: 'main', title: 'Dockside Patrol', desc: 'Open quest', from: 'gm' });
    hunterApp.api.quests.issue([hid], { kind: 'urgent', title: 'Whispered Betrayal', desc: 'Secret GM note', from: 'gm', secret: true });
  });

  await test.step('Find box is pinned in More with exact placeholder and is NOT auto-focused on touch', async () => {
    await openMore(player);
    const input = player.locator('#find-input');
    await expect(input).toBeVisible();
    await expect(input).toHaveAttribute('placeholder', FIND_WORDS.placeholder);
    await expect(input).not.toBeFocused();
    await expect(player.locator('#more-sheet [data-more-body]')).toBeVisible();
  });

  await test.step('Player Find hides GM-only places and secret quests, while finding normal quests', async () => {
    const input = player.locator('#find-input');
    await input.fill('House rules');
    await expect(player.locator('#find-results')).toBeHidden();
    await expect(player.locator('#more-sheet [data-find-status]')).toContainText('No matches');

    await input.fill('Whispered Betrayal');
    await expect(player.locator('#find-results')).toBeHidden();

    await input.fill('Dockside Patrol');
    await expect(player.locator('#find-results button.find-item', { hasText: 'Dockside Patrol' })).toBeVisible();
    await player.locator('#find-results button.find-item', { hasText: 'Dockside Patrol' }).tap();
    await expect(player.locator('#more-sheet')).toBeHidden();
    await expect(player.locator('#view-quests')).toBeVisible();
    await expect(player.locator('#view-quests .qc-title', { hasText: 'Dockside Patrol' })).toBeVisible();
  });

  await test.step('Player Find opens a rule section and a shop item directly', async () => {
    await openMore(player);
    await player.locator('#find-input').fill('Fatigue and rests');
    await player.locator('#find-results button.find-item', { hasText: 'Fatigue and rests' }).first().tap();
    await expect(player.locator('#view-rules')).toBeVisible();
    await expect(player.locator('#rr-rest')).toHaveAttribute('open', '');

    await openMore(player);
    await player.locator('#find-input').fill('Health Potion');
    await player.locator('#find-results button.find-item', { hasText: 'Shop ·' }).first().tap();
    await expect(player).toHaveURL(/#\/status\/gear\/shop$/);
    await expect(player.locator('#view-status')).toBeVisible();
    await expect(player.locator('#view-status [data-status-tab="gear"]')).toHaveAttribute('aria-selected', 'true');
    await expect(player.locator('#view-status [data-panel="inventory"] [data-tab="shop"]')).toHaveAttribute('aria-selected', 'true');
    await expect(player.locator('#view-status [data-shopitem*="Health Potion"]').first()).toBeVisible();

    await openMore(player);
    await player.locator('#find-input').fill('Skills');
    await player.locator('#find-results button.find-item', { hasText: 'Skills' }).first().tap();
    await expect(player).toHaveURL(/#\/status\/skills$/);
    await expect(player.locator('#view-status [data-status-tab="skills"]')).toHaveAttribute('aria-selected', 'true');
    await expect(player.locator('#view-status [data-panel="skills"]')).toBeVisible();
  });
});

test('desktop 1280 px opens Find with / shortcut, supports keyboard selection, and lets GMs find GM tools and gates', async ({ device }) => {
  const player = (await device('pl-find-1280', { viewport: LAPTOP, mouse: true })).page;
  await onboardDesktopPlayer(player, 'Desk Finder');

  await test.step('/ opens More and focuses Find on desktop, Enter opens top result, Escape closes More', async () => {
    await player.keyboard.press('/');
    await expect(player.locator('#more-sheet')).toBeVisible();
    await expect(player.locator('#find-input')).toBeFocused();

    await player.locator('#find-input').fill('Goblin');
    const first = player.locator('#find-results button.find-item').first();
    await expect(first).toContainText('Goblin');
    await player.keyboard.press('Enter');
    await expect(player.locator('#more-sheet')).toBeHidden();
    await expect(player.locator('#view-bestiary')).toBeVisible();
    await expect(player.locator('#view-bestiary .bst-card', { hasText: 'Goblin' }).first()).toBeVisible();

    await player.keyboard.press('/');
    await expect(player.locator('#more-sheet')).toBeVisible();
    await expect(player.locator('#find-input')).toBeFocused();
    await player.keyboard.press('Escape');
    await expect(player.locator('#more-sheet')).toBeHidden();
  });

  const gm = (await device('gm-find-1280', { viewport: LAPTOP, mouse: true })).page;
  await setupGoblinDenGM(gm);

  await test.step('GM Find locates House rules, Workshop makers, and gates', async () => {
    await gm.keyboard.press('/');
    await expect(gm.locator('#find-input')).toBeFocused();
    await gm.locator('#find-input').fill('House rules');
    await gm.locator('#find-results button.find-item', { hasText: 'House rules' }).first().click();
    await expect(gm.locator('#view-house-rules')).toBeVisible();

    await gm.keyboard.press('/');
    await gm.locator('#find-input').fill('Goblin Den');
    await gm.locator('#find-results button.find-item', { hasText: 'Goblin Den' }).first().click();
    await expect(gm.locator('#view-gates')).toBeVisible();
    await expect(gm.locator('#view-gates .gate', { hasText: 'Goblin Den' }).first()).toBeVisible();

    await gm.keyboard.press('/');
    await gm.locator('#find-input').fill('Shop stock');
    await gm.locator('#find-results button.find-item', { hasText: 'Shop stock' }).first().click();
    await expect(gm.locator('.shoped-ov [role=dialog]')).toBeVisible();
    await gm.keyboard.press('Escape');
    await expect(gm.locator('.shoped-ov [role=dialog]')).toHaveCount(0);

    await gm.keyboard.press('/');
    await gm.locator('#find-input').fill('New monster');
    await gm.locator('#find-results button.find-item', { hasText: 'New monster' }).first().click();
    await expect(gm.locator('.enm-win')).toBeVisible();
    await gm.keyboard.press('Escape');
  });
});
