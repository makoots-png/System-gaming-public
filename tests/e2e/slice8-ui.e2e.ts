// Games UI Slice 8: compact visual grids (Bestiary, Inventory, Titles), Edit mode delete guard,
// ghost HP bar & single-pulse active turn ring (honoring reduced motion), and desktop hover tooltips.
import type { Page } from '@playwright/test';
import { test, expect, setupGoblinDenGM, onboardPlayer, onboardDesktopPlayer, dismissAll, go, statusTab, inspectHunter, gateByName, enableEditMode, adhoc, ROOM_CODE, SMALL_PHONE, DESKTOP } from './helpers.ts';

async function startFightOnMap(page: Page): Promise<void> {
  const gate = await gateByName(page, 'Goblin Den');
  await page.locator(`#view-gates .gate[data-id="${gate.id}"] [data-act=encounter]`).click();
  await page.locator('[aria-modal="true"] [data-apply]').click();
  await expect(page.locator('#view-combat .mp-tok.now')).toHaveCount(1);
}

test('compact visual grids at 360 px and 1280 px for Bestiary, Inventory, and Titles with full-width detail expand', async ({ device }) => {
  const { page } = await device('gm-grids', { viewport: SMALL_PHONE });
  await setupGoblinDenGM(page);
  await page.evaluate(gs => {
    const h = hunterApp.store.active();
    for (const g of gs) hunterApp.api.inventory.addItem(h.id, g);
    hunterApp.store.update(() => {
      h.titles.push(
        { id: hunterApp.store.id('t'), name: 'Wolf Slayer', desc: 'Cleared the pack.', bonus: { str: 2 } },
        { id: hunterApp.store.id('t'), name: 'Iron Will', desc: 'Held the line.', bonus: { vit: 2 } },
      );
    }, 'test-setup');
  }, [
    adhoc({ name: 'Steel Blade', rar: 'uncommon', type: 'weapon', slot: 'weapon', dice: '1d8', desc: 'Balanced edge.' }),
    adhoc({ name: 'Mana Tonic', rar: 'rare', type: 'consumable', desc: 'Restores focus.' }),
  ]);

  await test.step('360 px phone shows 2 columns in Bestiary, Inventory, and Titles with zero overflow', async () => {
    await go(page, 'bestiary');
    const bst360 = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('#view-bestiary .bst-card')].slice(0, 2).map(el => el.getBoundingClientRect());
      return {
        sameRow: cards.length === 2 && Math.abs(cards[0]!.top - cards[1]!.top) <= 2 && cards[1]!.left >= cards[0]!.right - 1,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    expect(bst360).toEqual({ sameRow: true, overflow: 0 });

    const firstCard = page.locator('#view-bestiary .bst-card').first();
    const closedW = (await firstCard.boundingBox())!.width;
    await firstCard.locator('.bst-more summary').tap();
    await expect(firstCard.locator('.bst-more')).toHaveAttribute('open', '');
    const openW = (await firstCard.boundingBox())!.width;
    expect(openW, 'opening Bestiary Details expands tile full width').toBeGreaterThan(closedW * 1.6);
    await firstCard.locator('.bst-more summary').tap();
    await expect(firstCard.locator('.bst-more')).not.toHaveAttribute('open', '');

    await statusTab(page, 'gear');
    const inv360 = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('[data-panel="inventory"] [data-list] .inv-card')].slice(0, 2).map(el => el.getBoundingClientRect());
      const actBtns = [...document.querySelectorAll('[data-panel="inventory"] .inv-card .acts button')].map(b => b.getBoundingClientRect()).filter(r => r.width > 0);
      return {
        sameRow: cards.length === 2 && Math.abs(cards[0]!.top - cards[1]!.top) <= 2 && cards[1]!.left >= cards[0]!.right - 1,
        minBtnW: Math.min(...actBtns.map(r => Math.round(r.width))),
        minBtnH: Math.min(...actBtns.map(r => Math.round(r.height))),
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    expect(inv360.sameRow).toBe(true);
    expect(inv360.minBtnW, 'Bag action buttons >= 44 px wide at 360 px').toBeGreaterThanOrEqual(44);
    expect(inv360.minBtnH, 'Bag action buttons >= 44 px tall at 360 px').toBeGreaterThanOrEqual(44);
    expect(inv360.overflow).toBe(0);

    await page.locator('[data-panel="inventory"] [data-tab="shop"]').tap();
    const shop360 = await page.evaluate(() => {
      const btns = [...document.querySelectorAll('[data-panel="inventory"] [data-shoplist] .inv-card .acts button')].map(b => b.getBoundingClientRect()).filter(r => r.width > 0);
      return {
        minBtnW: Math.min(...btns.map(r => Math.round(r.width))),
        minBtnH: Math.min(...btns.map(r => Math.round(r.height))),
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    expect(shop360.minBtnW, 'Shop action buttons >= 44 px wide at 360 px').toBeGreaterThanOrEqual(44);
    expect(shop360.minBtnH, 'Shop action buttons >= 44 px tall at 360 px').toBeGreaterThanOrEqual(44);
    expect(shop360.overflow).toBe(0);
    await page.locator('[data-panel="inventory"] [data-tab="items"]').tap();

    const invCard = page.locator('[data-panel="inventory"] [data-list] .inv-card').first();
    const invClosedW = (await invCard.boundingBox())!.width;
    await invCard.locator('button.i-name').tap();
    await expect(invCard.locator('.dt')).toBeVisible();
    expect((await invCard.boundingBox())!.width, 'opening item detail expands tile full width').toBeGreaterThan(invClosedW * 1.6);

    await statusTab(page, 'build');
    const titles360 = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('[data-panel="titles"] [data-tlist] .row-li')].slice(0, 2).map(el => el.getBoundingClientRect());
      return {
        sameRow: cards.length === 2 && Math.abs(cards[0]!.top - cards[1]!.top) <= 2 && cards[1]!.left >= cards[0]!.right - 1,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    expect(titles360).toEqual({ sameRow: true, overflow: 0 });
  });

  await test.step('1280 px desktop shows 3 columns in Bestiary and multi-column Inventory/Titles with zero overflow', async () => {
    await page.setViewportSize(DESKTOP);
    await go(page, 'bestiary');
    const bst1280 = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('#view-bestiary .bst-card')].slice(0, 3).map(el => el.getBoundingClientRect());
      return {
        threeCols: cards.length === 3 && Math.abs(cards[0]!.top - cards[2]!.top) <= 2 && cards[2]!.left >= cards[1]!.right - 1,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    expect(bst1280).toEqual({ threeCols: true, overflow: 0 });

    await statusTab(page, 'gear');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);
    await statusTab(page, 'build');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);
  });
});

test('Edit mode guard hides deletes during live play, resets on route change and reload, and hides GM-only toggles from players', async ({ device }) => {
  const gm = (await device('gm-guard')).page;
  await setupGoblinDenGM(gm);
  await gm.evaluate(g => {
    const h = hunterApp.store.active();
    hunterApp.api.inventory.addItem(h.id, g);
  }, adhoc({ name: 'Guard Dagger', rar: 'common', type: 'weapon', slot: 'weapon' }));

  await statusTab(gm, 'gear');
  const inv = gm.locator('[data-panel="inventory"]');
  const delBtn = inv.locator('.inv-card', { hasText: 'Guard Dagger' }).locator('[data-del]');
  const editItemBtn = inv.locator('.inv-card', { hasText: 'Guard Dagger' }).locator('[data-edit-item]');
  await expect(delBtn).toBeHidden();
  await expect(editItemBtn, 'non-destructive Edit button stays visible').toBeVisible();

  await enableEditMode(gm, inv);
  await expect(delBtn).toBeVisible();
  await expect(inv.locator('button[data-edit-mode]:visible').first()).toHaveText('Done');

  // Auto-resets off on route change
  await go(gm, 'quests');
  await expect(gm.locator('body')).not.toHaveAttribute('data-edit-mode', 'on');
  await statusTab(gm, 'gear');
  await expect(delBtn).toBeHidden();

  // Never persists across reload
  await enableEditMode(gm, inv);
  await expect(delBtn).toBeVisible();
  await gm.reload();
  await statusTab(gm, 'gear');
  await expect(delBtn).toBeHidden();

  // Player sees no Edit toggle on GM-only delete screens (Bestiary, Gates, Titles)
  const player = (await device('player-guard')).page;
  await onboardPlayer(player, 'Mira Guard');
  await dismissAll(player, 4);
  await go(player, 'bestiary');
  await expect(player.locator('#view-bestiary button[data-edit-mode]:visible')).toHaveCount(0);
  await go(player, 'gates');
  await expect(player.locator('#view-gates button[data-edit-mode]:visible')).toHaveCount(0);
  await statusTab(player, 'build');
  await expect(player.locator('[data-panel="titles"] button[data-edit-mode]:visible')).toHaveCount(0);
  await expect(player.locator('[data-panel="party"] button[data-edit-mode]:visible')).toHaveCount(1);
});

test('ghost HP trail and single-pulse turn ring run in full motion and turn off under reduced motion', async ({ device }) => {
  const { page } = await device('gm-motion', { viewport: DESKTOP, mouse: true });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await setupGoblinDenGM(page);
  await page.evaluate(() => hunterApp.store.setPrefs({ motion: 'full' }));

  await test.step('GM Inspector damage creates .m-trail ghost bar', async () => {
    const sheet = await inspectHunter(page, 'Brakk Ironhide');
    await sheet.locator('[data-hp="-5"]').click();
    await expect(sheet.locator('.bar-hp .m-trail')).toHaveCount(1);
    await sheet.locator('[data-gm-sh-close]').click();
  });

  await test.step('battle map turn advance pulses .mp-turn-ring once on the arriving token', async () => {
    await startFightOnMap(page);
    await expect(page.locator('#view-combat .mp-tok.now')).toHaveCount(1);
    await expect(page.locator('#view-combat .mp-turn-ring.pulse'), 'no pulse on initial draw').toHaveCount(0);

    // Advance the turn via the GM Next button
    await page.locator('#view-combat [data-next]').first().click();
    const activeRing = page.locator('#view-combat .mp-tok.now .mp-turn-ring.pulse');
    await expect(activeRing).toHaveCount(1);
    const anim = await activeRing.evaluate(el => {
      const s = getComputedStyle(el);
      return { name: s.animationName, count: s.animationIterationCount };
    });
    expect(anim).toEqual({ name: 'm-turn-ring', count: '1' });
  });

  await test.step('reduced motion hides .mp-turn-ring and suppresses bar animations', async () => {
    await go(page, 'settings');
    await page.locator('[data-motion] button', { hasText: 'Reduce' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduce');
    await go(page, 'combat');
    const disp = await page.locator('#view-combat .mp-tok.now .mp-turn-ring').evaluate(el => getComputedStyle(el).display);
    expect(disp).toBe('none');
    await go(page, 'status');
    await page.locator('#view-status [data-hp="-5"]').first().click();
    const activeAnims = await page.evaluate(() => document.getAnimations().filter(a => a.playState === 'running').length);
    expect(activeAnims).toBe(0);
  });
});

test('desktop hover and keyboard tooltips work on status chips and map tokens without leaking foe HP, and stay silent on touch', async ({ device }) => {
  const gm = (await device('gm-tip', { viewport: DESKTOP, mouse: true })).page;
  const player = (await device('player-tip', { viewport: DESKTOP, mouse: true })).page;
  await setupGoblinDenGM(gm);
  await go(gm, 'gm');
  await gm.locator('#gm-room [data-gmcreate]').click();
  await expect(gm.locator('[data-gmroomcode]')).toHaveText(ROOM_CODE);
  const code = ((await gm.locator('[data-gmroomcode]').textContent()) ?? '').trim();
  await onboardDesktopPlayer(player, 'Mira Tip');
  await go(player, 'room');
  await player.locator('#view-room [data-code]').fill(code);
  await expect(player.locator('#view-room [data-join]')).toBeEnabled();
  await player.locator('#view-room [data-join]').click();
  await expect.poll(() => player.evaluate(() => hunterApp.api.sync.room())).toBe(code);
  await expect(gm.locator('#gm-board .gm-card.remote', { hasText: 'Mira Tip' })).toHaveCount(1, { timeout: 15_000 });

  await test.step('status chip hover opens tooltip on desktop, suppresses when inline detail is open, and closes on Escape', async () => {
    await gm.evaluate(() => {
      const h = hunterApp.store.active();
      hunterApp.api.hunter.addCondition(h.id, { key: 'poisoned', def: hunterApp.rules().conditions.poisoned, rounds: 3, source: { id: null, tier: 0 } });
    });
    await go(gm, 'status');
    const chipBtn = gm.locator('#view-status [data-chips] [data-chip="poisoned"] .c-info');
    const tip = gm.locator('#ui-tip');
    await expect(tip).toBeHidden();
    await chipBtn.hover();
    await expect(tip).toBeVisible({ timeout: 2000 });
    await expect(tip.locator('.ui-tip-t')).toHaveText('Poisoned');
    await expect(tip).toContainText('3 rounds left.');

    await gm.keyboard.press('Escape');
    await expect(tip).toBeHidden();

    // Expanding inline detail suppresses hover tooltip
    await chipBtn.click();
    await expect(chipBtn).toHaveAttribute('aria-expanded', 'true');
    await chipBtn.hover();
    await gm.waitForTimeout(260);
    await expect(tip).toBeHidden();
    await chipBtn.click();
    await expect(chipBtn).toHaveAttribute('aria-expanded', 'false');

    // Keyboard focus-visible opens tooltip immediately with aria-describedby
    await gm.locator('#view-status').click({ position: { x: 4, y: 4 } });
    await chipBtn.focus();
    await gm.keyboard.press('Tab');
    await gm.keyboard.press('Shift+Tab');
    await expect(tip).toBeVisible({ timeout: 1000 });
    await expect(chipBtn).toHaveAttribute('aria-describedby', 'ui-tip');
    await gm.keyboard.press('Escape');
    await expect(tip).toBeHidden();
    await expect(chipBtn).not.toHaveAttribute('aria-describedby', 'ui-tip');
  });

  await test.step('map token tooltips show exact HP to GM and only health band (no exact foe HP) to player', async () => {
    await startFightOnMap(gm);
    await gm.evaluate(() => {
      const f = hunterApp.store.get().fight;
      const rat = f.rows.find((r: any) => r.kind === 'monster');
      if (rat) hunterApp.api.combat.status(rat.id, { add: { key: 'poisoned', def: hunterApp.rules().conditions.poisoned, rounds: 2, tier: 0 } });
    });
    const gmRat = gm.locator('#view-combat .mp-tok.foe').first();
    const gmTip = gm.locator('#ui-tip');
    await gmRat.hover();
    await expect(gmTip).toBeVisible({ timeout: 2000 });
    await expect(gmTip).toContainText(/HP \d+\/\d+/);
    await expect(gmTip).toContainText('Has statuses (click to view)');

    await go(player, 'combat');
    const pRat = player.locator('#view-combat .mp-tok.foe').first();
    await expect(pRat).toBeVisible({ timeout: 20_000 });
    const pTip = player.locator('#ui-tip');
    await pRat.hover();
    await expect(pTip).toBeVisible({ timeout: 2000 });
    await expect(pTip).toContainText(/Healthy|Wounded|Bloodied|Critical/);
    await expect(pTip).not.toContainText(/HP \d+\/\d+/);
    await expect(pTip).toContainText('Has statuses (click to view)');
  });

  await test.step('touch phone stays silent on status chip tap', async () => {
    const phone = (await device('phone-tip', { viewport: SMALL_PHONE })).page;
    await onboardPlayer(phone, 'Touch Test');
    await dismissAll(phone, 4);
    await phone.evaluate(() => {
      const h = hunterApp.store.active();
      hunterApp.api.hunter.addCondition(h.id, { key: 'hasted', def: hunterApp.rules().conditions.hasted, rounds: 2, source: { id: null, tier: 0 } });
    });
    await go(phone, 'status');
    const chipBtn = phone.locator('#view-status [data-chips] [data-chip="hasted"] .c-info');
    await chipBtn.tap();
    await expect(phone.locator('#ui-tip')).toBeHidden();
    await expect(chipBtn).toHaveAttribute('aria-expanded', 'true');
  });
});
