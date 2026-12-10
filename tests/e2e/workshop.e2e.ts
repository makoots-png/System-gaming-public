// Workshop kind tabs with live counts, cross-kind search, and GM Prep's full 10-kind Make row (unit c4).
import type { Locator, Page } from '@playwright/test';
import { test, expect, setupGoblinDenGM, go, workshopTab, gmTab, addLibraryItem, SMALL_PHONE, LAPTOP } from './helpers.ts';

const ws = (page: Page) => page.locator('#view-workshop');
const EXPECTED_MAKE = ['Status', 'Item', 'Skill', 'Monster', 'NPC', 'Bundle', 'Map', 'Feat', 'Story', 'Ready gate'];

test('Workshop shows 10 kind chips with live counts, switches one kind at a time by tap and keyboard, and searches across all kinds', async ({ device }) => {
  const page = (await device('gm', { viewport: SMALL_PHONE })).page;
  await setupGoblinDenGM(page);

  const monstersBefore = await page.evaluate(() => hunterApp.store.get().monsters.length);
  await addLibraryItem(page, {
    name: 'Frost Bomb', rar: 'rare', type: 'consumable', slot: null, dice: '', bonus: {}, value: 60,
    desc: 'Freezes foes.', weight: 0, armor: 0, resist: 0, effects: [],
  });
  await page.evaluate(() => hunterApp.store.update((d: any) => {
    d.library.statuses.frostbite = { label: 'Frostbite', desc: 'Cold bites.', ops: [{ op: 'damage', type: 'arcane', amount: { kind: 'dice', count: 1, sides: 6 } }] };
    d.monsters.push({ id: 'm901', name: 'Frost Wolf', rank: 'C', type: 'Beast', archetype: 'skirmisher', kind: 'normal', tweak: {}, abilities: [], notes: [], xp: 200, extractable: true, desc: '', statuses: [], loot: { gold: 0, items: [] } });
    d.library.maps.push({ id: 'mp901', name: 'Frozen Vault', w: 12, h: 10, tiles: '.'.repeat(120), fog: true, sight: 6, starts: { party: [], foe: [] }, zones: [] });
  }, 'test-setup'));

  await go(page, 'workshop');

  await test.step('ten kind chips show saved counts, tabpanel wiring, and only the active kind section is drawn', async () => {
    const tabs = ws(page).locator('[data-ws-tab]');
    await expect(tabs).toHaveCount(10);
    await expect(ws(page).locator('[data-ws]')).toHaveCount(1);
    await expect(ws(page).locator('[data-ws="status"]')).toBeVisible();
    await expect(ws(page).locator('[data-ws-body]')).toHaveAttribute('role', 'tabpanel');
    await expect(ws(page).locator('[data-ws-body]')).toHaveAttribute('aria-labelledby', 'ws-tab-status');
    await expect(ws(page).locator('[data-ws-cnt="status"]')).toHaveText('1');
    await expect(ws(page).locator('[data-ws-cnt="item"]')).toHaveText('1');
    await expect(ws(page).locator('[data-ws-cnt="monster"]')).toHaveText(String(monstersBefore + 1));
    await expect(ws(page).locator('[data-ws-cnt="map"]')).toHaveText('1');
    await expect(ws(page).locator('[data-ws-cnt="skill"]')).toHaveText('0');
  });

  await test.step('keyboard ArrowRight, End, Home switch tabs cleanly', async () => {
    const statusTabBtn = ws(page).locator('[data-ws-tab="status"]');
    await statusTabBtn.focus();
    await page.keyboard.press('ArrowRight');
    await expect(ws(page).locator('[data-ws-tab="item"]')).toHaveAttribute('aria-selected', 'true');
    await expect(ws(page).locator('[data-ws="item"] li', { hasText: 'Frost Bomb' })).toHaveCount(1);
    await page.keyboard.press('End');
    await expect(ws(page).locator('[data-ws-tab="gate"]')).toHaveAttribute('aria-selected', 'true');
    await expect(ws(page).locator('[data-ws="gate"]')).toBeVisible();
    await page.keyboard.press('Home');
    await expect(ws(page).locator('[data-ws-tab="status"]')).toHaveAttribute('aria-selected', 'true');
  });

  await test.step('searching "frost" shows matching entries across kinds, notes built-ins, and clears aria-selected on tabs', async () => {
    const search = ws(page).locator('[data-ws-q]');
    await search.fill('frost');
    await expect(ws(page).locator('[data-ws-clear]').first()).toBeVisible();
    await expect(ws(page).locator('[data-ws-q-note]')).toContainText('across');
    await expect(ws(page).locator('[data-ws-q-note]')).toContainText('built-ins');
    await expect(ws(page).locator('[data-ws-body]')).toHaveAttribute('role', 'region');
    await expect(ws(page).locator('[data-ws-tab][aria-selected="true"]')).toHaveCount(0);
    await expect(ws(page).locator('[data-ws="status"] li', { hasText: 'Frostbite' })).toBeVisible();
    await expect(ws(page).locator('[data-ws="item"] li', { hasText: 'Frost Bomb' })).toBeVisible();
    await expect(ws(page).locator('[data-ws="monster"] li', { hasText: 'Frost Wolf' })).toBeVisible();
    await expect(ws(page).locator('[data-ws="gate"]')).toHaveCount(0);
    await expect(ws(page).locator('[data-ws-cnt="monster"]')).toHaveText('1');
    await expect(ws(page).locator('[data-ws-cnt="gate"]')).toHaveText('0');
  });

  await test.step('searching a built-in status opens its Built-in fold, and clearing search leaves the fold closed', async () => {
    const search = ws(page).locator('[data-ws-q]');
    await search.fill('poisoned');
    const built = ws(page).locator('[data-ws="status"] .ws-built');
    await expect(built).toHaveAttribute('open', '');
    await expect(built.locator('li[data-id="poisoned"]')).toBeVisible();
    await ws(page).locator('[data-ws-clear]').first().tap();
    await expect(search).toHaveValue('');
    await expect(ws(page).locator('[data-ws-body]')).toHaveAttribute('role', 'tabpanel');
    await expect(ws(page).locator('[data-ws="status"] .ws-built')).not.toHaveAttribute('open', '');
  });

  await test.step('a query with no matches shows an empty state with Clear search, and tapping Clear restores the active tab', async () => {
    const search = ws(page).locator('[data-ws-q]');
    await search.fill('zzznomatch999');
    await expect(ws(page).locator('[data-ws-empty]')).toContainText('No Workshop entries match "zzznomatch999".');
    await ws(page).locator('[data-ws-empty] [data-ws-clear]').tap();
    await expect(search).toHaveValue('');
    await expect(ws(page).locator('[data-ws]')).toHaveCount(1);
    await expect(ws(page).locator('[data-ws="status"]')).toBeVisible();
  });

  await test.step('tapping a matching kind chip during search keeps the query and jumps to its section; tapping a 0-match chip clears and opens that kind; Escape clears search', async () => {
    const search = ws(page).locator('[data-ws-q]');
    await search.fill('frost');
    await expect(ws(page).locator('[data-ws="monster"]')).toBeVisible();
    // Monster has 1 match: tapping its chip keeps the search query and stays in search results
    await ws(page).locator('[data-ws-tab="monster"]').tap();
    await expect(search).toHaveValue('frost');
    await expect(ws(page).locator('[data-ws="monster"] li', { hasText: 'Frost Wolf' })).toBeVisible();
    // Arrow keys while searching move focus across 0-match chips without clearing the query; Enter activates and clears
    const itemTab = ws(page).locator('[data-ws-tab="item"]');
    const skillTab = ws(page).locator('[data-ws-tab="skill"]');
    await itemTab.focus();
    await page.keyboard.press('ArrowRight');
    await expect(skillTab).toBeFocused();
    await expect(search).toHaveValue('frost');
    await expect(ws(page).locator('[data-ws="monster"]')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(search).toHaveValue('');
    await expect(ws(page).locator('[data-ws]')).toHaveCount(1);
    await expect(ws(page).locator('[data-ws="skill"]')).toBeVisible();

    await search.fill('frost');
    await expect(ws(page).locator('[data-ws="monster"]')).toBeVisible();
    // Ready gates has 0 matches for "frost": tapping its chip clears search and opens Ready gates
    await ws(page).locator('[data-ws-tab="gate"]').tap();
    await expect(search).toHaveValue('');
    await expect(ws(page).locator('[data-ws]')).toHaveCount(1);
    await expect(ws(page).locator('[data-ws="gate"]')).toBeVisible();

    await search.fill('fog');
    await expect(ws(page).locator('[data-ws="map"] li', { hasText: 'Frozen Vault' })).toBeVisible();
    await search.press('Escape');
    await expect(search).toHaveValue('');
    await expect(ws(page).locator('[data-ws-clear]').first()).toBeHidden();
  });

  await test.step('filling search and tapping a chip inside the 120 ms debounce flushes the search first', async () => {
    const search = ws(page).locator('[data-ws-q]');
    // 1. Change query to match Monster and immediately tap the Monster chip without waiting for debounce:
    //    flush must paint the new matches so Monster stays in search mode with Frost Wolf visible.
    await search.fill('frost');
    await ws(page).locator('[data-ws-tab="monster"]').tap();
    await expect(search).toHaveValue('frost');
    await expect(ws(page).locator('[data-ws="monster"] li', { hasText: 'Frost Wolf' })).toBeVisible();
    await expect(ws(page).locator('[data-ws-body]')).toHaveAttribute('role', 'region');

    // 2. Empty search and immediately tap the active chip inside 120 ms:
    //    flush must clear search results and restore the idle tabpanel instead of leaving stale results.
    await search.fill('');
    await ws(page).locator('[data-ws-tab="gate"]').tap();
    await expect(search).toHaveValue('');
    await expect(ws(page).locator('[data-ws-body]')).toHaveAttribute('role', 'tabpanel');
    await expect(ws(page).locator('[data-ws]')).toHaveCount(1);
    await expect(ws(page).locator('[data-ws="gate"]')).toBeVisible();
  });

  await test.step('last chosen Workshop kind is remembered on the device across a reload', async () => {
    await workshopTab(page, 'map');
    await page.reload();
    await go(page, 'workshop');
    await expect(ws(page).locator('[data-ws-tab="map"]')).toHaveAttribute('aria-selected', 'true');
    await expect(ws(page).locator('[data-ws="map"] li', { hasText: 'Frozen Vault' })).toBeVisible();
  });

  await test.step('creating a new skill updates the Skills chip count live', async () => {
    await workshopTab(page, 'skill');
    await expect(ws(page).locator('[data-ws-cnt="skill"]')).toHaveText('0');
    await ws(page).locator('[data-ws="skill"] [data-new]').tap();
    const dlg = page.locator('.skm-overlay [role=dialog]');
    await dlg.locator('#skm-name').fill('Ice Dart');
    await dlg.locator('[data-apply]').tap();
    await expect(dlg).toHaveCount(0);
    await expect(ws(page).locator('[data-ws-cnt="skill"]')).toHaveText('1');
  });
});

test('GM Prep Make row offers all 10 Workshop kinds and opens every maker including Ready gate', async ({ device }) => {
  const page = (await device('gm', { viewport: SMALL_PHONE })).page;
  await setupGoblinDenGM(page);
  await gmTab(page, 'prep');

  const buttons = page.locator('#gm-make .gm-make-row [data-make]');
  await expect(buttons).toHaveCount(EXPECTED_MAKE.length);
  await expect(buttons).toHaveText(EXPECTED_MAKE);

  const modals: [string, string, Locator][] = [
    ['status', 'New status', page.locator('.fg-overlay [role=dialog]')],
    ['item', 'New item', page.locator('.lf-overlay [role=dialog]')],
    ['skill', 'New skill', page.locator('.skm-overlay [role=dialog]')],
    ['monster', 'New monster', page.locator('.enm-overlay [role=dialog]')],
    ['npc', 'New NPC', page.locator('.npcm-overlay [role=dialog]')],
    ['bundle', 'New bundle', page.locator('.rwm-overlay [role=dialog]')],
    ['map', 'New map', page.locator('.mpm-overlay [role=dialog]')],
    ['feat', 'New feat', page.locator('.fm-overlay [role=dialog]')],
    ['story', 'New story', page.locator('.stm-overlay [role=dialog]')],
    ['gate', 'New ready gate', page.locator('.gfm-overlay [role=dialog]')],
  ];

  for (const [kind, heading, dlg] of modals) {
    await test.step(`Make ${kind} opens ${heading}`, async () => {
      await page.locator(`#gm-make [data-make="${kind}"]`).tap();
      await expect(dlg.getByRole('heading', { name: heading })).toBeVisible();
      await dlg.locator('[data-cancel]').tap();
      await expect(dlg).toHaveCount(0);
    });
  }
});

test('at 1280 Workshop wraps kind chips cleanly and GM Prep Make row fits without sideways overflow', async ({ device }) => {
  const page = (await device('gm', { viewport: LAPTOP, mouse: true })).page;
  await setupGoblinDenGM(page);

  await gmTab(page, 'prep');
  const gmOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(gmOverflow).toBe(false);
  await expect(page.locator('#gm-make .gm-make-row [data-make]')).toHaveCount(10);

  await go(page, 'workshop');
  const wsMetrics = await page.evaluate(() => {
    const nav = document.querySelector('#view-workshop [data-ws-tabs]') as HTMLElement;
    return {
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      tabOverflow: nav.scrollWidth > nav.clientWidth + 1,
      wrap: getComputedStyle(nav).flexWrap,
    };
  });
  expect(wsMetrics).toEqual({ overflow: false, tabOverflow: false, wrap: 'wrap' });
});
