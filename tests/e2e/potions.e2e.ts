// Rank-tiered potions and Elixir of Life (economy unit 2 of 4: potion-prices):
// 0.35x priceBase for standard consumables (Health Potion 50% max HP, Mana Potion +4 mana, Stamina Tonic -25 fatigue),
// 1.0x priceBase for full-heal Elixirs of Life (E to S), Shop rank filter, core rank-cap enforcement out of and inside
// a fight, and GM item maker rankCap + default value preview.
import { mkdir } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { RULES } from '../../src/core/rules.ts';
import { DEFAULT_SHOP_IDS } from '../../src/core/registry/items.ts';
import { RANK_CAP_TEXT } from '../../src/core/effects.ts';
import { USE_WORDS } from '../../src/core/hunter/use.ts';
import { REFUSAL_WORDS } from '../../src/core/combat/refusal-words.ts';
import { test, expect, setupGoblinDenGM, onboardPlayer, dismissAll, go, statusTab, gmTab, activeHunter, chooseList, startGoblinDenFight } from './helpers.ts';

const SHOT_DIR = process.env.POTION_SHOTS || '';
async function snap(page: Page, name: string): Promise<void> {
  if (!SHOT_DIR) return;
  await mkdir(SHOT_DIR, { recursive: true });
  await page.screenshot({ path: `${SHOT_DIR}/${name}`, fullPage: false });
}

test('on a 390 px phone the Shop defaults to the hunter\'s rank, filters cleanly by rank chips, type and search, hides New item, and lets a hunter buy, search the bag, and drink a 50%-HP potion', async ({ device }) => {
  const { page } = await device('shop-390', { viewport: { width: 390, height: 844 } });
  await onboardPlayer(page, 'Mira Potion');
  await dismissAll(page);
  await page.evaluate(() => hunterApp.store.update((d: any) => {
    d.rulesOverrides.solo = { personal: false };
    const h = d.hunters.find((x: any) => x.id === d.settings.activeHunterId) ?? d.hunters[0];
    h.gold = 2000;
    h.life = { at: 'up', hp: 10 };
  }, 'test-setup'));

  await statusTab(page, 'gear');
  await page.locator('#view-status [data-tab="shop"]').tap();
  const rankChip = (r: string) => page.locator(`#view-status [data-shop-rank="${r}"]`);
  const kindSel = page.locator('#view-status select[name="shop-kind"]');
  const shopQ = page.locator('#view-status input[name="shop-q"]');

  // Shop defaults to active hunter's rank (E) and hides the bag's New item button
  await expect(rankChip('E')).toHaveAttribute('aria-pressed', 'true');
  await expect(rankChip('all')).toHaveAttribute('aria-pressed', 'false');
  await expect(kindSel).toHaveValue('all');
  await expect(page.locator('#view-status [data-additem]')).toBeHidden();
  await expect(page.locator('#view-status [data-shopitem="Health Potion (E)"]')).toBeVisible();
  await expect(page.locator('#view-status [data-shopitem="Health Potion (C)"]')).toHaveCount(0);

  // Check 390 px fit and >= 44 px control size for rank chips, search input, and type select
  const fit = await page.evaluate(() => {
    const chips = [...document.querySelectorAll('#view-status [data-shop-rank]')].map(el => el.getBoundingClientRect());
    const q = document.querySelector('#view-status input[name="shop-q"]')!.getBoundingClientRect();
    const kind = document.querySelector('#view-status select[name="shop-kind"]')!.getBoundingClientRect();
    return {
      wide: window.innerWidth,
      scroll: document.documentElement.scrollWidth,
      minChipW: Math.min(...chips.map(r => r.width)),
      minChipH: Math.min(...chips.map(r => r.height)),
      qH: q.height,
      kindH: kind.height,
    };
  });
  expect(fit.scroll).toBeLessThanOrEqual(fit.wide);
  expect(fit.minChipW).toBeGreaterThanOrEqual(44);
  expect(fit.minChipH).toBeGreaterThanOrEqual(44);
  expect(fit.qH).toBeGreaterThanOrEqual(44);
  expect(fit.kindH).toBeGreaterThanOrEqual(44);

  // Searching a higher-rank item while on Rank E notes matches in other ranks and offers Show all ranks
  await shopQ.fill('elixir (c)');
  await expect(page.locator('#view-status [data-shopitem]')).toHaveCount(0);
  await expect(page.locator('#view-status [data-shoplist] .empty')).toContainText('1 item matches in other ranks.');
  await page.locator('#view-status [data-shop-show-all]').tap();
  await expect(rankChip('all')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#view-status [data-shopitem="Elixir of Life (C)"]')).toBeVisible();
  await page.locator('#view-status [data-shop-clear]').tap();
  await expect(shopQ).toHaveValue('');

  // With All selected, Shop lists all 57 default items
  await expect(page.locator('#view-status [data-shopitem]')).toHaveCount(DEFAULT_SHOP_IDS.length);
  await expect(page.locator('#view-status [data-shopitem="Greater Health Potion"]')).toHaveCount(0);
  await page.locator('#view-status [data-panel="inventory"]').scrollIntoViewIfNeeded();
  await snap(page, 'shop-all-390.png');

  // Filter by Type: Gear (27) and Consumables (30), plus combined Rank chip + Type
  await kindSel.selectOption('gear');
  await expect(page.locator('#view-status [data-shopitem]')).toHaveCount(27);
  await expect(page.locator('#view-status [data-shopitem="Health Potion (E)"]')).toHaveCount(0);
  await expect(page.locator('#view-status [data-shopitem="Spellblade"] .inv-qty')).toHaveText('1,875 g');
  await rankChip('C').tap();
  await expect(page.locator('#view-status [data-shopitem]')).toHaveCount(9);
  await rankChip('S').tap();
  await expect(page.locator('#view-status [data-shopitem]')).toHaveCount(0);
  await expect(page.locator('#view-status [data-shoplist] .empty')).toHaveText('No shop items match those filters.');
  await rankChip('all').tap();
  await kindSel.selectOption('consumable');
  await expect(page.locator('#view-status [data-shopitem]')).toHaveCount(30);
  await expect(page.locator('#view-status [data-shopitem="Iron Dagger"]')).toHaveCount(0);
  await kindSel.selectOption('all');

  // Filter to Rank C: shows the C-rank potions, Elixir, crystal, and rare shop gear
  await rankChip('C').tap();
  await expect(page.locator('#view-status [data-shopitem="Health Potion (C)"] .inv-qty')).toHaveText('438 g');
  await expect(page.locator('#view-status [data-shopitem="Elixir of Life (C)"] .inv-qty')).toHaveText('1,250 g');
  await expect(page.locator('#view-status [data-shopitem="Health Potion (E)"]')).toHaveCount(0);
  await snap(page, 'shop-rank-c-390.png');

  // Buy Elixir of Life (C) (1,250 g)
  await page.locator('#view-status [data-shopitem="Elixir of Life (C)"] [data-buy]').tap();
  await expect(page.locator('#toasts .toast').last()).toContainText('Purchased Elixir of Life (C).');

  // Filter to Rank E, inspect Health Potion (E) detail card, buy it (35 g)
  const potQtyOf = (h: any): number => h.bag.find((i: any) => i.name === 'Health Potion (E)')?.qty ?? 0;
  const potBefore = potQtyOf(await activeHunter(page));
  await rankChip('E').tap();
  const hpE = page.locator('#view-status [data-shopitem="Health Potion (E)"]');
  await expect(hpE.locator('.inv-qty')).toHaveText('35 g');
  await hpE.locator('.i-name').tap();
  await expect(hpE).toContainText(RANK_CAP_TEXT);
  await hpE.locator('[data-buy]').tap();
  await expect(page.locator('#toasts .toast').last()).toContainText('Purchased Health Potion (E).');
  expect(potQtyOf(await activeHunter(page))).toBe(potBefore + 1);

  // Switch to Items, search the bag for Health Potion (E), clear, and drink it -> heals 50% of max HP
  await page.locator('#view-status [data-tab="items"]').tap();
  const bagQ = page.locator('#view-status input[name="bag-q"]');
  await bagQ.fill('health (e)');
  await expect(page.locator('#view-status [data-item]')).toHaveCount(1);
  const bagPotion = page.locator('#view-status [data-item]', { hasText: 'Health Potion (E)' });
  await expect(bagPotion).toBeVisible();
  await page.locator('#view-status [data-bag-clear]').tap();
  await expect(bagQ).toHaveValue('');
  await bagPotion.locator('[data-use]').tap();
  const h = await activeHunter(page);
  const wantHp = 10 + Math.round(0.5 * RULES.fight.hpBase);
  expect([h.gold, h.life.hp, potQtyOf(h)]).toEqual([2000 - 1250 - 35, wantHp, potBefore]);
});

test('a rank B hunter is refused a rank E potion outside a fight and inside a fight by core, keeping the bottle', async ({ device }) => {
  const { page } = await device('cap-refuse');
  await setupGoblinDenGM(page);
  await dismissAll(page);
  await page.evaluate(() => hunterApp.store.update((d: any) => {
    d.rulesOverrides.solo = { personal: false };
    const h = d.hunters.find((x: any) => x.name === 'Brakk Ironhide');
    d.settings.activeHunterId = h.id;
    h.rank = 'B';
    h.rankBy = 'gm';
    h.life = { at: 'up', hp: 10 };
    const potionE = hunterApp.api.inventory.choices().builtIn.find((i: any) => i.name === 'Health Potion (E)');
    h.items.push({ kind: 'ref', id: hunterApp.store.id('i'), defId: potionE.defId, qty: 2 });
  }, 'test-setup'));

  // Out of a fight: refused with USE_WORDS['too-low'], bottle kept
  await statusTab(page, 'gear');
  const bagPotion = page.locator('#view-status [data-item]', { hasText: 'Health Potion (E)' });
  await bagPotion.locator('[data-use]').tap();
  await expect(page.locator('#toasts .toast').last()).toContainText(
    USE_WORDS['too-low']('Health Potion (E)', { upTo: 'E', name: 'Brakk Ironhide', rank: 'B', revive: false }),
  );
  const afterBag = await activeHunter(page);
  expect([afterBag.life.hp, afterBag.bag.find((i: any) => i.name === 'Health Potion (E)')?.qty]).toEqual([10, 2]);

  // Inside a fight: refused in core by charge.ts (`tooLow`), bottle kept and HP unchanged
  await chooseList(page);
  await startGoblinDenFight(page);
  await page.evaluate(() => hunterApp.store.update((d: any) => {
    const f = d.fight;
    const brakk = f.rows.find((r: any) => r.name === 'Brakk Ironhide');
    f.currentId = brakk.id;
    brakk.at = f.now;
  }, 'test-setup'));
  await statusTab(page, 'gear');
  await page.locator('#view-status [data-item]', { hasText: 'Health Potion (E)' }).locator('[data-use]').tap();
  await expect(page.locator('#toasts .toast').last()).toContainText(REFUSAL_WORDS.tooLow);
  const afterFight = await activeHunter(page);
  expect([afterFight.life.hp, afterFight.bag.find((i: any) => i.name === 'Health Potion (E)')?.qty]).toEqual([10, 2]);
});

test('in the item maker a GM can toggle rank cap on a consumable and sees 1.0x default price for full-heal consumables', async ({ device }) => {
  const { page } = await device('gm-maker');
  await setupGoblinDenGM(page);
  await gmTab(page, 'prep');
  await page.locator('#gm-make [data-make="item"]').tap();
  const d = page.locator('.lf-overlay [role=dialog]');
  await d.locator('#lf-name').fill('Royal Elixir');
  await d.locator('[data-chips="type"] [data-chip="consumable"]').tap();
  await d.locator('#lf-rar').selectOption('rare');
  // Standard consumable default: 0.35 * 1250 = 438
  await expect(d.locator('#lf-value')).toHaveAttribute('placeholder', `Default: ${Math.round(RULES.priceBase.C * RULES.usedUpShare)}`);
  await d.locator('[data-quick] [data-q="heal"]').tap();
  await d.locator('[data-row="0"] [data-f="q"]').fill('target.hpMax');
  // Full-heal consumable default: 1.0 * 1250 = 1250
  await expect(d.locator('#lf-value')).toHaveAttribute('placeholder', `Default: ${Math.round(RULES.priceBase.C * RULES.elixirPrices)}`);
  await d.locator('#lf-rank-cap').check();
  await expect(d.locator('.mk-preview')).toContainText(RANK_CAP_TEXT);
  await d.locator('[data-apply]').tap();
  await expect(d).toHaveCount(0);
  const saved = await page.evaluate(() => (Object.values(hunterApp.store.get().library.items) as any[]).find(i => i.name === 'Royal Elixir'));
  expect(saved.rankCap).toBe(true);
});

/** The active hunter at `level` (the peak with it) and of `rank`, as the GM's edits would leave it (same helper as crystal.e2e.ts). */
const standing = (page: Page, level: number, rank: string) => page.evaluate(([level, rank]) => hunterApp.store.update((d: any) => {
  const h = d.hunters.find((x: any) => x.id === d.settings.activeHunterId) ?? d.hunters[0];
  h.level = level; h.peakLevel = level; h.xp = 0; h.rank = rank; h.rankBy = 'gm';
}, 'test-setup'), [level, rank] as const);

test('a rank C hunter opens the Shop on C, resets to C on reopen, falls back to All on a C-less stock, and empty-state Clear search keeps the keyboard down', async ({ device }) => {
  const { page } = await device('shop-rank-c', { viewport: { width: 390, height: 844 } });
  await onboardPlayer(page, 'Sera Rank C');
  await dismissAll(page);
  await standing(page, 21, 'C');

  await statusTab(page, 'gear');
  await page.locator('#view-status [data-tab="shop"]').tap();
  const rankChip = (r: string) => page.locator(`#view-status [data-shop-rank="${r}"]`);
  await expect(rankChip('C')).toHaveAttribute('aria-pressed', 'true');
  await expect(rankChip('E')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#view-status [data-shopitem="Health Potion (E)"]')).toHaveCount(0);
  await expect(page.locator('#view-status [data-shopitem="Health Potion (C)"]')).toBeVisible();

  // Switching to All, leaving Shop, and reopening Shop recomputes default rank C
  await rankChip('all').tap();
  await expect(rankChip('all')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#view-status [data-shopitem="Health Potion (E)"]')).toBeVisible();
  await page.locator('#view-status [data-tab="items"]').tap();
  await page.locator('#view-status [data-tab="shop"]').tap();
  await expect(rankChip('C')).toHaveAttribute('aria-pressed', 'true');
  await expect(rankChip('E')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#view-status [data-shopitem="Health Potion (E)"]')).toHaveCount(0);

  // Empty-state Clear search does not focus the input; header Clear focuses it
  const shopQ = page.locator('#view-status input[name="shop-q"]');
  await shopQ.fill('zzzz-no-match');
  await expect(page.locator('#view-status [data-shoplist] .empty')).toContainText('No shop items match');
  await page.locator('#view-status [data-shoplist] [data-shop-clear]').tap();
  await expect(shopQ).toHaveValue('');
  expect(await page.evaluate(() => document.activeElement?.getAttribute('name') ?? '')).not.toBe('shop-q');

  await shopQ.fill('potion');
  await page.locator('#view-status .inv-search [data-shop-clear]').tap();
  await expect(shopQ).toHaveValue('');
  expect(await page.evaluate(() => document.activeElement?.getAttribute('name') ?? '')).toBe('shop-q');

  // Custom stock with no C-rank items falls back to All when Shop opens; tapping C explains other ranks
  await page.evaluate(() => hunterApp.store.update((d: any) => {
    d.shop = ['b:health-potion-e', 'b:iron-dagger'];
  }, 'test-c-less-shop'));
  await page.locator('#view-status [data-tab="items"]').tap();
  await page.locator('#view-status [data-tab="shop"]').tap();
  await expect(rankChip('all')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#view-status [data-shopitem]')).toHaveCount(2);
  await rankChip('C').tap();
  await expect(page.locator('#view-status [data-shopitem]')).toHaveCount(0);
  await expect(page.locator('#view-status [data-shoplist] .empty')).toContainText('No Rank C items in the shop. 2 items are in other ranks.');
  await page.locator('#view-status [data-shop-show-all]').tap();
  await expect(rankChip('all')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#view-status [data-shopitem]')).toHaveCount(2);
});
