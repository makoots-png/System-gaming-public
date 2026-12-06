import { test, expect, chooseList, go, openQuickstart, setupGoblinDenGM, onboardPlayer, startGoblinDenFight, type Page } from './helpers.ts';

/** Whether the System window `title` names is what the player sees at its own middle, with no other window drawn over it. */
const seenOnTop = (page: Page, title: string): Promise<boolean> => page.evaluate(t => {
  const win = [...document.querySelectorAll('.sys-overlay.show .sys-window')].find(w => w.textContent?.includes(t));
  if (!win) return false;
  const r = win.getBoundingClientRect(), at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return !!at && win.contains(at);
}, title);
/** Whether the focus is in the quick start guide. */
const focusInGuide = (page: Page): Promise<boolean> => page.evaluate(() => !!document.activeElement?.closest('.ob-overlay'));

test('a System window that comes while the quick start guide is open waits behind it: the guide keeps the focus and Escape, and the window shows when the guide closes', async ({ device }) => {
  const { page } = await device('player');
  const guide = page.locator('.ob-overlay', { has: page.locator('h2', { hasText: 'How it works' }) });
  const gate = page.locator('.sys-overlay.show', { hasText: 'GATE CLEARED' });

  await test.step('the player opens the quick start guide', async () => {
    await onboardPlayer(page, 'Window Watcher');
    await openQuickstart(page);
    await expect(guide).toBeVisible();
    await expect.poll(() => focusInGuide(page)).toBe(true);
  });

  await test.step('a System window comes, and the guide keeps the focus', async () => {
    await page.evaluate(() => { void hunterApp.ui.system({ tag: '! Notification', kind: 'quest', title: 'GATE CLEARED', body: 'The gate is closed.' }); });
    await expect(guide).toBeVisible();
    await expect.poll(() => focusInGuide(page)).toBe(true);
  });

  await test.step('Escape closes the guide, and the System window shows on top', async () => {
    await page.keyboard.press('Escape');
    await expect(guide).toHaveCount(0);
    await expect(gate).toBeVisible();
    await expect.poll(() => seenOnTop(page, 'GATE CLEARED')).toBe(true);
  });

  await test.step('Escape again takes off the System window', async () => {
    await page.keyboard.press('Escape');
    await expect(gate).toHaveCount(0);
  });
});

const DESKTOP = { width: 1280, height: 800 };
/** Whether the focus is in the desktop companion drawer. */
const focusInDrawer = (page: Page): Promise<boolean> => page.evaluate(() => !!document.activeElement?.closest('#desk-drawer'));

test('on a desktop, the Dice header toggle opens the docked drawer, Escape closes it with focus return, and ? shortcuts stay active', async ({ device }) => {
  const { page } = await device('player', { viewport: DESKTOP });
  const drawer = page.locator('#desk-drawer');
  await onboardPlayer(page, 'Quick Roller');

  await test.step('the player opens Dice in the docked drawer, switches workspaces while it stays open, then clicks beside it', async () => {
    await expect(page.locator('#dice-fab')).toHaveCount(0);
    await page.locator('#dice-toggle').click();
    await expect(drawer).toBeVisible();
    await expect(drawer.locator('[data-drawer-pane="dice"]')).toBeVisible();
    await page.locator('#nav-top a[href="#/quests"]').click();
    await expect(page.locator('#view-quests')).toBeVisible();
    await expect(drawer).toBeVisible();
    await page.locator('#nav-top a[href="#/status"]').click();
    await expect(page.locator('#view-status')).toBeVisible();
    await page.locator('#view-status h2').first().click();
    await expect.poll(() => focusInDrawer(page)).toBe(false);
  });

  await test.step('Escape closes the docked drawer and restores focus to the Dice toggle', async () => {
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(page.locator('#dice-toggle')).toBeFocused();
  });

  await test.step('? opens the keyboard list again', async () => {
    await page.keyboard.press('?');
    await expect(page.locator('.sys-overlay.show', { hasText: 'KEYBOARD' })).toBeVisible();
  });
});

test('on the Dice page, the docked drawer\'s Open Dice tab button closes the drawer', async ({ device }) => {
  const { page } = await device('player', { viewport: DESKTOP });
  const drawer = page.locator('#desk-drawer');
  await onboardPlayer(page, 'Quick Roller');
  await go(page, 'dice');
  await page.locator('#dice-toggle').click();
  await expect(drawer).toBeVisible();
  await drawer.locator('[data-full]').click();
  await expect(drawer).toBeHidden();
  await expect(page.locator('#view-dice')).toBeVisible();
});

test('on a 360px phone, More, Dice, and Journal sheets close on Escape and on navigation, returning focus to their triggers', async ({ device }) => {
  const { page } = await device('player', { viewport: { width: 360, height: 640 } });
  await onboardPlayer(page, 'Sheet Walker');

  await test.step('More sheet opens, closes on Escape with focus return, and closes on navigation', async () => {
    await page.locator('#more-btn').tap();
    await expect(page.locator('#more-sheet')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#more-sheet')).toBeHidden();
    await expect(page.locator('#more-btn')).toBeFocused();

    await page.locator('#more-btn').tap();
    await expect(page.locator('#more-sheet')).toBeVisible();
    await page.locator('#nav-bottom a[href="#/quests"]').tap();
    await expect(page.locator('#more-sheet')).toBeHidden();
    await expect(page.locator('#view-quests')).toBeVisible();
  });

  await test.step('Dice sheet opens from the bottom bar, closes on Escape with focus return, and closes on navigation', async () => {
    const diceTab = page.locator('#nav-bottom a[href="#/dice"]');
    await diceTab.tap();
    await expect(page.locator('#dice-sheet')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#dice-sheet')).toBeHidden();
    await expect(diceTab).toBeFocused();

    await diceTab.tap();
    await expect(page.locator('#dice-sheet')).toBeVisible();
    await page.locator('#nav-bottom a[href="#/status"]').tap();
    await expect(page.locator('#dice-sheet')).toBeHidden();
    await expect(page.locator('#view-status')).toBeVisible();
  });

  await test.step('Journal sheet opens from the top pill, closes on Escape with focus return, and closes on navigation', async () => {
    const pill = page.locator('#journal-pill [data-journal-pill]');
    await pill.tap();
    await expect(page.locator('#journal-sheet')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#journal-sheet')).toBeHidden();
    await expect(pill).toBeFocused();

    await pill.tap();
    await expect(page.locator('#journal-sheet')).toBeVisible();
    await page.locator('#nav-bottom a[href="#/quests"]').tap();
    await expect(page.locator('#journal-sheet')).toBeHidden();
    await expect(page.locator('#view-quests')).toBeVisible();
  });
});

test('a GM\'s Fight tools over the map go with Escape, and are not open again on the way back to Combat', async ({ device }) => {
  const { page } = await device('gm');
  const tools = page.locator('#view-combat').getByRole('dialog', { name: 'Fight tools' });
  await setupGoblinDenGM(page);
  await chooseList(page);
  await go(page, 'gates');
  await startGoblinDenFight(page);
  await page.locator('#view-combat [data-fview="map"]').tap();

  await test.step('the GM opens the Fight tools and presses Escape', async () => {
    await page.locator('#view-combat [data-tools-open]').tap();
    await expect(tools).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tools).toBeHidden();
  });

  await test.step('the GM opens them again, goes to the GM tab and back to Combat', async () => {
    await page.locator('#view-combat [data-tools-open]').tap();
    await expect(tools).toBeVisible();
    await page.locator('#nav-bottom a[href="#/gm"]').tap();
    await expect(page.locator('#view-gm')).toBeVisible();
    await page.locator('#nav-bottom a[href="#/combat"]').tap();
    await expect(page.locator('#view-combat [data-tools-open]')).toBeVisible();
    await expect(tools).toBeHidden();
  });
});
