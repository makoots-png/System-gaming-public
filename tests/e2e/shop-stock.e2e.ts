// Stocking the shop from existing built-in and Workshop items, Workshop row toggles, and GM Prep entry (unit c5).
import type { Page } from '@playwright/test';
import { DEFAULT_SHOP_IDS } from '../../src/core/registry/items.ts';
import { SHOP_MAX, SHOP_STOCK_WORDS } from '../../src/core/hunter/inventory.ts';
import {
  test, expect, setupGoblinDenGM, onboardGM, onboardPlayer, createRoom, dismissAll,
  go, statusTab, openMore, workshopTab, addLibraryItem, answerWindow, SMALL_PHONE, LAPTOP,
} from './helpers.ts';

const shopDlg = (page: Page) => page.locator('.shoped-ov [role=dialog]');

test('GM Prep Shop opens the searchable shop editor to tick Workshop and built-in items, edit item price, create New item, and reset', async ({ device }) => {
  const page = (await device('gm', { viewport: SMALL_PHONE })).page;
  await setupGoblinDenGM(page);

  const bombId = await addLibraryItem(page, {
    name: 'Frost Bomb', rar: 'rare', type: 'consumable', slot: null, dice: '', bonus: {}, value: 180,
    desc: 'Freezes foes.', weight: 0, armor: 0, resist: 0, effects: [],
  });

  await openMore(page);
  const shopBtn = page.locator('#more-sheet [data-more-place="shop"]');
  await expect(shopBtn.locator('.nl')).toHaveText('Shop stock');
  await shopBtn.tap();

  const dlg = shopDlg(page);
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('[data-sh-count]')).toHaveText(`${DEFAULT_SHOP_IDS.length} items in shop (default)`);
  await expect(dlg.locator('[data-sh-reset]')).toBeHidden();

  await test.step('ticking a Workshop item stocks it and turns save.shop into a custom list', async () => {
    const bombBox = dlg.locator(`input[data-shop-toggle="${bombId}"]`);
    await expect(bombBox).not.toBeChecked();
    await dlg.locator(`[data-sh-item="${bombId}"] .shoped-row-lbl`).tap();
    await expect(bombBox).toBeChecked();
    await expect(dlg.locator('[data-sh-count]')).toHaveText(`${DEFAULT_SHOP_IDS.length + 1} items in shop`);
    await expect(dlg.locator('[data-sh-reset]')).toBeVisible();
  });

  await test.step('searching finds a non-shop built-in item (Gate Key E) and ticks it into the shop', async () => {
    const q = dlg.locator('[data-sh-q]');
    await q.fill('Gate Key (E)');
    const keyId = 'b:gate-key-e';
    const keyRow = dlg.locator(`[data-sh-item="${keyId}"]`);
    await expect(keyRow).toBeVisible();
    await expect(keyRow.locator(`input[data-shop-toggle="${keyId}"]`)).not.toBeChecked();
    await keyRow.locator('.shoped-row-lbl').tap();
    await expect(keyRow.locator(`input[data-shop-toggle="${keyId}"]`)).toBeChecked();
    await expect(dlg.locator('[data-sh-count]')).toHaveText(`${DEFAULT_SHOP_IDS.length + 2} items in shop`);
    await dlg.locator('[data-sh-clear]').first().tap();
    await expect(q).toHaveValue('');
  });

  await test.step('In shop filter shows only stocked items and unticking removes an item', async () => {
    await dlg.locator('[data-sh-filter="stocked"]').tap();
    await expect(dlg.locator('[data-sh-item]')).toHaveCount(DEFAULT_SHOP_IDS.length + 2);
    await dlg.locator(`[data-sh-item="${bombId}"] .shoped-row-lbl`).tap();
    await expect(dlg.locator(`[data-sh-item="${bombId}"]`)).toHaveCount(0);
    await expect(dlg.locator('[data-sh-count]')).toHaveText(`${DEFAULT_SHOP_IDS.length + 1} items in shop`);
  });

  await test.step('Workshop filter shows custom items and Edit updates the item price everywhere', async () => {
    await dlg.locator('[data-sh-filter="custom"]').tap();
    const bombRow = dlg.locator(`[data-sh-item="${bombId}"]`);
    await expect(bombRow.locator('.shoped-price')).toHaveText('180 g');
    await bombRow.locator(`[data-shop-item-edit="${bombId}"]`).tap();
    const lf = page.locator('.lf-overlay [role=dialog]');
    await expect(lf).toBeVisible();
    await lf.locator('#lf-value').fill('250');
    await lf.locator('[data-apply]').tap();
    await expect(lf).toHaveCount(0);
    await expect(bombRow.locator('.shoped-price')).toHaveText('250 g');
    const savedVal = await page.evaluate(id => hunterApp.store.get().library.items[id]?.value, bombId);
    expect(savedVal).toBe(250);
  });

  await test.step('New item at the top creates an item and immediately stocks it', async () => {
    await dlg.locator('[data-shop-new]').tap();
    const lf = page.locator('.lf-overlay [role=dialog]');
    await expect(lf).toBeVisible();
    await lf.locator('#lf-name').fill('Ember Flask');
    await lf.locator('[data-chips="type"] [data-chip="consumable"]').tap();
    await lf.locator('#lf-value').fill('120');
    await lf.locator('[data-apply]').tap();
    await expect(lf).toHaveCount(0);
    const emberRow = dlg.locator('.shoped-row', { hasText: 'Ember Flask' });
    await expect(emberRow).toBeVisible();
    await expect(emberRow.locator('input[data-shop-toggle]')).toBeChecked();
  });

  await test.step('Reset to default restores the default shop list, Escape clears search first then closes, and Bag Shop keeps only Stock shop for GM', async () => {
    await dlg.locator('[data-sh-reset]').tap();
    await answerWindow(page, 'Reset shop?', 'Reset shop');
    await expect(dlg.locator('[data-sh-count]')).toHaveText(`${DEFAULT_SHOP_IDS.length} items in shop (default)`);
    await expect(dlg.locator('[data-sh-reset]')).toBeHidden();

    // Escape in focused search input clears search first and keeps dialog open; second Escape closes dialog
    const q = dlg.locator('[data-sh-q]');
    await q.focus();
    await q.fill('Gate Key');
    await expect(q).toHaveValue('Gate Key');
    await page.keyboard.press('Escape');
    await expect(dlg).toBeVisible();
    await expect(q).toHaveValue('');
    await page.keyboard.press('Escape');
    await expect(dlg).toHaveCount(0);

    // Bag > Shop tab exposes only Stock shop (no redundant Reset shop, Edit toggle, or per-card delete)
    await statusTab(page, 'gear');
    await page.locator('#view-status [data-tab="shop"]').tap();
    await expect(page.locator('#view-status [data-shop-add]')).toHaveText('Stock shop');
    await expect(page.locator('#view-status [data-additem]')).toBeHidden();
    await expect(page.locator('#view-status [data-shop-reset]')).toHaveCount(0);
    await expect(page.locator('#view-status [data-shop-edit-toggle]')).toHaveCount(0);
    await expect(page.locator('#view-status [data-shop-del]')).toHaveCount(0);
  });

  await test.step('a full shop refuses adding another item with a toast and reverts the checkbox', async () => {
    await page.evaluate(max => {
      const s = hunterApp.store.get();
      const cat = s.library.catalogId;
      const full = Array.from({ length: max }, (_, i) => `c:${cat}:shopcap${String(i).padStart(9, '0')}`);
      hunterApp.store.update((d: any) => { d.shop = full; }, 'test-shop-full');
    }, SHOP_MAX);
    await page.locator('#view-status [data-shop-add]').tap();
    await expect(dlg).toBeVisible();
    await dlg.locator('[data-sh-q]').fill('Gate Key (E)');
    const keyId = 'b:gate-key-e';
    const box = dlg.locator(`input[data-shop-toggle="${keyId}"]`);
    await expect(box).not.toBeChecked();
    await dlg.locator(`[data-sh-item="${keyId}"] .shoped-row-lbl`).tap();
    await expect(page.locator('#toasts .toast', { hasText: SHOP_STOCK_WORDS.full })).toBeVisible();
    await expect(box).not.toBeChecked();
    const len = await page.evaluate(() => hunterApp.store.get().shop?.length ?? 0);
    expect(len).toBe(SHOP_MAX);
    await dlg.locator('[data-sh-done]').tap();
    await expect(dlg).toHaveCount(0);
  });
});

test('Workshop item rows toggle Add to shop / Remove from shop, sync to a joined player, and Stock shop opens the editor', async ({ device }) => {
  const gm = (await device('gm', { viewport: SMALL_PHONE })).page;
  const player = (await device('player', { viewport: SMALL_PHONE })).page;

  await onboardGM(gm);
  await dismissAll(gm);
  const bombId = await addLibraryItem(gm, {
    name: 'Frost Bomb', rar: 'rare', type: 'consumable', slot: null, dice: '', bonus: {}, value: 180,
    desc: 'Freezes foes.', weight: 0, armor: 0, resist: 0, effects: [],
  });
  const code = await createRoom(gm);
  await onboardPlayer(player, 'Mira', code);
  await expect.poll(() => player.evaluate(() => hunterApp.api.sync.room())).toBe(code);
  await dismissAll(player, 4);

  await workshopTab(gm, 'item');
  const row = gm.locator(`#view-workshop [data-ws="item"] li[data-id="${bombId}"]`);
  await expect(row.locator('[data-act="shopAdd"]')).toHaveText('Add to shop');
  await row.locator('[data-act="shopAdd"]').tap();
  await expect(row.locator('[data-act="shopDel"]')).toHaveText('Remove from shop');
  await expect(row).toContainText('in shop');

  // Reaches player's Shop tab (Frost Bomb is Rare / Rank C; switch to All ranks to view it)
  await statusTab(player, 'gear');
  await player.locator('#view-status [data-tab="shop"]').tap();
  await player.locator('#view-status [data-shop-rank="all"]').tap();
  await expect(player.locator('#view-status [data-shopitem="Frost Bomb"]')).toBeVisible({ timeout: 15_000 });
  await expect(player.locator('#view-status [data-shopitem="Frost Bomb"] .inv-qty')).toHaveText('180 g');

  // Remove from shop in Workshop removes it from player's Shop
  await row.locator('[data-act="shopDel"]').tap();
  await expect(row.locator('[data-act="shopAdd"]')).toHaveText('Add to shop');
  await expect(player.locator('#view-status [data-shopitem="Frost Bomb"]')).toHaveCount(0, { timeout: 15_000 });

  // Built-in items fold in Workshop also offers Add to shop / Remove from shop
  const builtFold = gm.locator('#view-workshop [data-ws="item"] .ws-built');
  await builtFold.locator('summary').tap();
  const thornRow = builtFold.locator('li[data-id="b:thornmail"]');
  await expect(thornRow.locator('[data-act="shopAdd"]')).toHaveText('Add to shop');
  await thornRow.locator('[data-act="shopAdd"]').tap();
  await expect(thornRow.locator('[data-act="shopDel"]')).toHaveText('Remove from shop');

  // Stock shop button in Workshop Items header opens the shared editor showing Thornmail checked
  await gm.locator('#view-workshop [data-ws="item"] [data-open-shop]').tap();
  const dlg = shopDlg(gm);
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('input[data-shop-toggle="b:thornmail"]')).toBeChecked();
  await gm.keyboard.press('Escape');
  await expect(dlg).toHaveCount(0);
});

test('Stock shop editor fits 360 phone and 1280 desktop with zero sideways overflow and 44px controls', async ({ device }) => {
  for (const [label, vp, mouse] of [['phone', SMALL_PHONE, false], ['desktop', LAPTOP, true]] as const) {
    const page = (await device(`gm-${label}`, { viewport: vp, mouse })).page;
    await setupGoblinDenGM(page);
    await addLibraryItem(page, {
      name: 'Frost Bomb', rar: 'rare', type: 'consumable', slot: null, dice: '', bonus: {}, value: 180,
      desc: 'Freezes foes.', weight: 0, armor: 0, resist: 0, effects: [],
    });
    await openMore(page);
    if (mouse) await page.locator('#more-sheet [data-more-place="shop"]').click();
    else await page.locator('#more-sheet [data-more-place="shop"]').tap();

    const dlg = shopDlg(page);
    await expect(dlg).toBeVisible();
    const minH = label === 'phone' ? 43.5 : 33.5;
    const metrics = await page.evaluate(minH => {
      const win = document.querySelector('.shoped-win') as HTMLElement;
      const list = document.querySelector('.shoped-list') as HTMLElement;
      const rows = document.querySelector('.shoped-rows') as HTMLElement;
      const smallBtns = [...win.querySelectorAll('button, .shoped-row-lbl')]
        .map(el => ({ text: (el.textContent || '').trim().slice(0, 24), r: el.getBoundingClientRect() }))
        .filter(x => x.r.width > 0 && x.r.height > 0 && x.r.height < minH);
      return {
        pageOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
        winOverflow: win.scrollWidth > win.clientWidth + 1,
        listOverflow: list.scrollWidth > list.clientWidth + 1,
        gridCols: getComputedStyle(rows).display,
        smallBtns,
      };
    }, minH);
    expect(metrics.pageOverflow, `${label} page overflow`).toBe(false);
    expect(metrics.winOverflow, `${label} dialog overflow`).toBe(false);
    expect(metrics.listOverflow, `${label} list overflow`).toBe(false);
    expect(metrics.smallBtns, `${label} control height >= ${minH}`).toEqual([]);
    if (label === 'desktop') expect(metrics.gridCols).toBe('grid');
  }
});
