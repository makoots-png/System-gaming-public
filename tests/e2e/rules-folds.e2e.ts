// Rules section folds (d11) and shared .ui-fold disclosure marker (carried from review-d4).
import { test, expect, setupGoblinDenGM, onboardPlayer, createRoom, dismissAll, go, openQuickstart, SMALL_PHONE, LAPTOP } from './helpers.ts';

test('Rules sections start folded under 2,000 px on 360 px phones, open on contents tap, search, and Changed only, and jump Back to top', async ({ device }) => {
  const gm = (await device('gm-rules-folds', { viewport: SMALL_PHONE })).page;
  await setupGoblinDenGM(gm);
  await dismissAll(gm, 4);
  await go(gm, 'rules');

  await test.step('all 22 GM sections start folded with phone scroll height under 2,000 px and zero horizontal overflow', async () => {
    const metrics = await gm.evaluate(() => {
      const secs = [...document.querySelectorAll('#view-rules details.rr-sec')] as HTMLDetailsElement[];
      return {
        total: secs.length,
        open: secs.filter(s => s.open).length,
        scrollH: document.documentElement.scrollHeight,
        scrollW: document.documentElement.scrollWidth,
        innerW: window.innerWidth,
        allUiFold: secs.every(s => s.classList.contains('ui-fold')),
      };
    });
    expect(metrics.total).toBeGreaterThanOrEqual(21);
    expect(metrics.open).toBe(0);
    expect(metrics.allUiFold).toBe(true);
    expect(metrics.scrollH, '360px GM Rules initial scroll height stays under 2,000 px').toBeLessThan(2000);
    expect(metrics.scrollW, 'no horizontal overflow at 360px').toBeLessThanOrEqual(metrics.innerW);
  });

  await test.step('tapping a contents link opens that section and Back to top returns to the top', async () => {
    const lootLink = gm.locator('#view-rules [data-rr-toc] a[data-to="#rr-loot"]');
    await lootLink.scrollIntoViewIfNeeded();
    await lootLink.tap();
    await expect(gm.locator('#rr-loot')).toHaveAttribute('open', '');
    await expect(gm.locator('#rr-loot .rr-tw').first()).toBeVisible();

    const backTop = gm.locator('#rr-loot [data-rr-top]');
    await backTop.scrollIntoViewIfNeeded();
    await expect.poll(() => gm.evaluate(() => window.scrollY)).toBeGreaterThan(0);
    await backTop.tap();
    await expect.poll(() => gm.evaluate(() => window.scrollY)).toBeLessThanOrEqual(2);
  });

  await test.step('search opens matching sections and clearing via Escape restores pre-filter open state', async () => {
    const q = gm.locator('#view-rules [data-rr-q]');
    await expect(gm.locator('#rr-rest')).not.toHaveAttribute('open', '');
    await q.fill('fatigue');
    await expect(gm.locator('#rr-rest')).toBeVisible();
    await expect(gm.locator('#rr-rest')).toHaveAttribute('open', '');
    await expect(gm.locator('#rr-shadows')).toBeHidden();
    await expect(gm.locator('#view-rules [data-rr-toc] a[data-to="#rr-shadows"]')).toBeHidden();

    await q.focus();
    await q.press('Escape');
    await expect(q).toHaveValue('');
    await expect(gm.locator('#rr-rest')).not.toHaveAttribute('open', '');
    await expect(gm.locator('#rr-loot')).toHaveAttribute('open', '');
    await expect(gm.locator('#rr-shadows')).toBeVisible();
  });

  await test.step('Changed only opens changed sections and unchecking restores pre-filter state', async () => {
    await gm.evaluate(() => {
      hunterApp.store.update((d: any) => {
        d.rulesOverrides = { ...d.rulesOverrides, pointsPerLevel: 5 };
      }, 'test-rules-override');
    });
    const only = gm.locator('#view-rules [data-rr-only]');
    await expect(only).toBeVisible();
    await expect(gm.locator('#rr-leveling')).not.toHaveAttribute('open', '');
    await only.check();
    await expect(gm.locator('#rr-leveling')).toHaveAttribute('open', '');
    await expect(gm.locator('#rr-stats')).toHaveAttribute('open', '');
    await expect(gm.locator('#rr-checks')).toBeHidden();

    await only.uncheck();
    await expect(gm.locator('#rr-leveling')).not.toHaveAttribute('open', '');
    await expect(gm.locator('#rr-loot')).toHaveAttribute('open', '');
  });

  await test.step('tapping Edit on a folded section jumps to House rules without opening the fold', async () => {
    await expect(gm.locator('#rr-shadows')).not.toHaveAttribute('open', '');
    await gm.locator('#rr-shadows [data-rr-edit="shadows"]').tap();
    await expect(gm.locator('#view-house-rules')).toBeVisible();
    await go(gm, 'rules');
    await expect(gm.locator('#rr-shadows')).not.toHaveAttribute('open', '');
  });
});

test('desktop Rules drawer folds the same way, scrolls inside the drawer only, and Back to top resets drawer scroll', async ({ device }) => {
  const gm = (await device('gm-desk-drawer', { viewport: LAPTOP, mouse: true })).page;
  await setupGoblinDenGM(gm);
  await dismissAll(gm, 4);
  await go(gm, 'gm');

  await gm.locator('#rules-toggle').click();
  const pane = gm.locator('#desk-drawer .dr-pane[data-drawer-pane="rules"]');
  await expect(pane).toBeVisible();

  const initial = await pane.evaluate(el => {
    const secs = [...el.querySelectorAll('details.rr-sec')] as HTMLDetailsElement[];
    return { total: secs.length, open: secs.filter(s => s.open).length };
  });
  expect(initial.total).toBeGreaterThanOrEqual(21);
  expect(initial.open).toBe(0);

  // Clicking a contents link opens the fold inside the drawer without scrolling the window
  const winYBefore = await gm.evaluate(() => window.scrollY);
  await pane.locator('[data-rr-toc] a[data-to="#rrd-guilds"]').click();
  await expect(pane.locator('#rrd-guilds')).toHaveAttribute('open', '');
  expect(await gm.evaluate(() => window.scrollY)).toBe(winYBefore);

  // Back to top inside drawer resets .dr-body scrollTop to 0
  const backBtn = pane.locator('#rrd-guilds [data-rr-top]');
  await backBtn.scrollIntoViewIfNeeded();
  await expect.poll(() => gm.evaluate(() => document.querySelector('#desk-drawer .dr-body')!.scrollTop)).toBeGreaterThan(0);
  await backBtn.click();
  await expect.poll(() => gm.evaluate(() => document.querySelector('#desk-drawer .dr-body')!.scrollTop)).toBe(0);

  // Search opens matching folds in the drawer and Escape clears and restores
  const q = pane.locator('[data-rr-q]');
  await q.fill('fatigue');
  await expect(pane.locator('#rrd-rest')).toHaveAttribute('open', '');
  await q.press('Escape');
  await expect(q).toHaveValue('');
  await expect(pane.locator('#rrd-rest')).not.toHaveAttribute('open', '');
  await expect(pane.locator('#rrd-guilds')).toHaveAttribute('open', '');
  await expect(gm.locator('#desk-drawer')).toBeVisible();
});

test('shared .ui-fold disclosure marker powers Rules sections, Bestiary Generate stat block, and World primer', async ({ device }) => {
  const gm = (await device('gm-ui-fold', { viewport: SMALL_PHONE })).page;
  await setupGoblinDenGM(gm);
  await dismissAll(gm, 4);

  const markerOf = (sel: string) => gm.evaluate(s => {
    const det = document.querySelector(s) as HTMLDetailsElement | null;
    if (!det) return null;
    const sum = det.querySelector(':scope > summary');
    return {
      hasClass: det.classList.contains('ui-fold'),
      open: det.open,
      marker: sum ? getComputedStyle(sum, '::before').content : '',
    };
  }, sel);

  // 1. Rules section fold
  await go(gm, 'rules');
  expect(await markerOf('#rr-checks')).toEqual({ hasClass: true, open: false, marker: '"\u25b8"' });
  await gm.locator('#rr-checks > summary').tap();
  expect(await markerOf('#rr-checks')).toEqual({ hasClass: true, open: true, marker: '"\u25be"' });

  // 2. Bestiary Generate stat block fold
  await go(gm, 'bestiary');
  expect(await markerOf('#view-bestiary [data-gen]')).toEqual({ hasClass: true, open: false, marker: '"\u25b8"' });
  await gm.locator('#view-bestiary [data-gen] > summary').tap();
  expect(await markerOf('#view-bestiary [data-gen]')).toEqual({ hasClass: true, open: true, marker: '"\u25be"' });

  // 3. Onboarding Quick Start World primer fold
  await openQuickstart(gm);
  expect(await markerOf('.ob-overlay [data-primer]')).toEqual({ hasClass: true, open: false, marker: '"\u25b8"' });
  await gm.locator('.ob-overlay [data-primer] > summary').tap();
  expect(await markerOf('.ob-overlay [data-primer]')).toEqual({ hasClass: true, open: true, marker: '"\u25be"' });
  await gm.locator('.ob-overlay [data-ok]').tap();

  // Player Rules at 360px also stays well under 2,000 px
  const player = (await device('player-rules-folds', { viewport: SMALL_PHONE })).page;
  await onboardPlayer(player, 'Sera');
  await dismissAll(player, 4);
  await go(player, 'rules');
  const pH = await player.evaluate(() => document.documentElement.scrollHeight);
  expect(pH, '360px player Rules initial scroll height stays under 2,000 px').toBeLessThan(2000);
});

test('GM cheat-sheet shows for a solo GM and a room GM, and is hidden from a room player', async ({ device }) => {
  const gm = (await device('gm-cheat-vis', { viewport: SMALL_PHONE })).page;
  await setupGoblinDenGM(gm);
  await dismissAll(gm, 4);

  // Solo GM mode sees GM cheat-sheet in Rules and TOC
  await go(gm, 'rules');
  await expect(gm.locator('#rr-gm')).toBeVisible();
  await expect(gm.locator('#view-rules [data-rr-toc] a[data-to="#rr-gm"]')).toBeVisible();

  // Room GM still sees GM cheat-sheet; room player does not
  const code = await createRoom(gm);
  await go(gm, 'rules');
  await expect(gm.locator('#rr-gm')).toBeVisible();

  const player = (await device('pl-cheat-vis', { viewport: SMALL_PHONE })).page;
  await onboardPlayer(player, 'Sera', code);
  await dismissAll(player, 4);
  await expect.poll(() => player.evaluate(() => hunterApp.seat())).toBe('player');
  await go(player, 'rules');
  await expect(player.locator('#rr-gm')).toHaveCount(0);
  await expect(player.locator('#rr-cheat')).toHaveCount(0);
  await expect(player.locator('#view-rules [data-rr-toc] a[data-to="#rr-gm"]')).toHaveCount(0);
  await expect(player.locator('#view-rules')).not.toContainText('GM cheat-sheet');
});
