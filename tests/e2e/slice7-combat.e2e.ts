// Slice 7 browser tests: full-bleed 360 px phone combat + Token Strip, desktop 3-column command table
// (1280 / 1440 / 1920), rail collapse + ResizeObserver refit, #desk-drawer handoff, hover-highlight, click-pan, and keys.
import type { Page } from '@playwright/test';
import { test, expect, setupGoblinDenGM, onboardGM, onboardPlayer, createRoom, dismissAll, go, setupDoc, SMALL_PHONE, LAPTOP, WIDE } from './helpers.ts';

const combat = (page: Page) => page.locator('#view-combat');
const map = (page: Page) => combat(page).locator('[data-mapbox]');
const token = (page: Page, id: string) => map(page).locator(`[data-tok="${id}"]`);

const HUNTER = 'Kael Slice7';
const FOE = 'Cave Rat';

async function startGmFight(gm: Page, opts: { wideGrid?: boolean } = {}): Promise<{ heroId: string; foeId: string }> {
  await setupGoblinDenGM(gm);
  await go(gm, 'combat');
  await combat(gm).locator('[data-hsel]').selectOption({ label: 'Brakk Ironhide' });
  await combat(gm).locator('[data-addh]').click();
  await combat(gm).locator('[data-qline]').fill(`${FOE} x1, E, brute`);
  await combat(gm).locator('[data-qadd]').click();
  await combat(gm).locator('[data-start]').click();
  await expect(map(gm).locator('.mp-tok')).toHaveCount(2);
  return gm.evaluate(({ wideGrid }) => {
    let heroId = '', foeId = '';
    hunterApp.store.update((d: any) => {
      const f = d.fight;
      if (wideGrid) f.grid = { w: 18, h: 12, terrain: {} };
      const hero = f.rows.find((r: any) => r.kind === 'hunter');
      const foe = f.rows.find((r: any) => r.kind === 'monster');
      hero.place = { x: 2, y: 2 }; hero.at = f.now; hero.tie = 0;
      foe.place = wideGrid ? { x: 15, y: 9 } : { x: 2, y: 5 };
      foe.at = f.now + 100; foe.tie = 0;
      f.currentId = hero.id;
      heroId = hero.id;
      foeId = foe.id;
    }, 'slice7-setup');
    return { heroId, foeId };
  }, { wideGrid: !!opts.wideGrid });
}

test('at 360 by 640 phone combat bleeds full width with slim turn strip, thumb dock, and compact Token Strip for both GM and player', async ({ device }) => {
  const gm = (await device('gm', { viewport: SMALL_PHONE })).page;
  const player = (await device('player', { viewport: SMALL_PHONE })).page;
  await onboardGM(gm);
  const code = await createRoom(gm);
  await onboardPlayer(player, HUNTER, code);
  await expect.poll(() => player.evaluate(() => hunterApp.api.sync.room())).toBe(code);
  await dismissAll(player, 4);
  await go(gm, 'gm');
  await expect(gm.locator('#gm-board .gm-card.remote', { hasText: HUNTER })).toHaveCount(1);

  await go(gm, 'combat');
  await combat(gm).locator('[data-hsel]').selectOption({ label: `${HUNTER} (player phone)` });
  await combat(gm).locator('[data-addh]').tap();
  await combat(gm).locator('[data-qline]').fill(`${FOE} x1, E, brute`);
  await combat(gm).locator('[data-qadd]').tap();
  await combat(gm).locator('[data-start]').tap();
  await expect(map(gm).locator('.mp-tok')).toHaveCount(2);

  const ids = await gm.evaluate(name => {
    let heroId = '', foeId = '';
    hunterApp.store.update((d: any) => {
      const f = d.fight;
      const me = f.rows.find((r: any) => r.name === name);
      const rat = f.rows.find((r: any) => r.kind === 'monster');
      me.place = { x: 2, y: 2 }; me.at = f.now; me.tie = 0;
      rat.place = { x: 2, y: 5 }; rat.at = f.now + 100; rat.tie = 0;
      f.currentId = me.id;
      heroId = me.id;
      foeId = rat.id;
    }, 'slice7-room-setup');
    return { heroId, foeId };
  }, HUNTER);

  await setupDoc(player, HUNTER, { x: 2, y: 2 });
  await go(player, 'combat');
  await expect(combat(player).locator('.tb-strip')).toHaveClass(/\btb-mine\b/);

  await test.step('player 360 map is full bleed with no horizontal overflow and thumb dock above nav', async () => {
    const m = await player.evaluate(() => {
      const frame = document.querySelector('#view-combat [data-frame]')!.getBoundingClientRect();
      const strip = document.querySelector('#view-combat .tb-strip')!.getBoundingClientRect();
      const hot = document.querySelector('#view-combat [data-hot]')!.getBoundingClientRect();
      const nav = document.querySelector('.nav-bottom')!.getBoundingClientRect();
      return {
        scrollW: document.documentElement.scrollWidth,
        frameLeft: frame.left,
        frameW: frame.width,
        frameH: frame.height,
        stripH: strip.height,
        hotBottom: hot.bottom,
        navTop: nav.top,
      };
    });
    expect(m.scrollW, 'no sideways scroll on player 360').toBeLessThanOrEqual(360);
    expect(m.frameLeft, 'player map bleeds to left edge').toBeLessThanOrEqual(1);
    expect(m.frameW, 'player map spans full 360 width').toBeGreaterThanOrEqual(358);
    expect(m.frameH, 'player map height is generous on 360x640').toBeGreaterThanOrEqual(300);
    expect(m.stripH, 'player turn strip stays slim').toBeLessThanOrEqual(48);
    expect(m.hotBottom, 'player hotbar clears bottom nav').toBeLessThanOrEqual(m.navTop + 1);
  });

  await test.step('tapping a foe token on player phone opens compact Token Strip without leaking exact HP', async () => {
    await token(player, ids.foeId).tap();
    const sheet = combat(player).locator('[data-tbsheet]');
    await expect(sheet).toBeVisible();
    await expect(sheet).toContainText(FOE);
    await expect(sheet).toContainText('Healthy');
    await expect(sheet).not.toContainText(/\bHP\s*\d+\s*\//);
    const box = (await sheet.boundingBox())!;
    expect(box.height, 'player Token Strip stays compact over map').toBeLessThanOrEqual(220);
    await sheet.locator('[data-tbsheetx]').tap();
    await expect(sheet).toBeHidden();
  });

  await test.step('GM 360 map is full bleed with 1-row turn strip and compact expandable Token Strip', async () => {
    const m = await gm.evaluate(() => {
      const frame = document.querySelector('#view-combat [data-frame]')!.getBoundingClientRect();
      const bar = document.querySelector('#view-combat [data-bar]')!.getBoundingClientRect();
      const nav = document.querySelector('.nav-bottom')!.getBoundingClientRect();
      return {
        scrollW: document.documentElement.scrollWidth,
        frameLeft: frame.left,
        frameW: frame.width,
        frameH: frame.height,
        barH: bar.height,
        frameBottom: frame.bottom,
        navTop: nav.top,
      };
    });
    expect(m.scrollW, 'no sideways scroll on GM 360').toBeLessThanOrEqual(360);
    expect(m.frameLeft, 'GM map bleeds to left edge').toBeLessThanOrEqual(1);
    expect(m.frameW, 'GM map spans full 360 width').toBeGreaterThanOrEqual(358);
    expect(m.frameH, 'GM map height is generous on 360x640').toBeGreaterThanOrEqual(300);
    expect(m.barH, 'GM turn bar stays on one compact row').toBeLessThanOrEqual(52);
    expect(m.frameBottom, 'GM map clears bottom nav').toBeLessThanOrEqual(m.navTop);

    await token(gm, ids.foeId).tap();
    const sheet = combat(gm).locator('[data-cardbox].sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet).toHaveClass(/\bcompact\b/);
    const compactH = (await sheet.boundingBox())!.height;
    expect(compactH, 'GM compact Token Strip shows Quick HP without clipping while leaving map visible').toBeLessThanOrEqual(240);
    await sheet.locator('[data-sheetmore]').tap();
    await expect(sheet).not.toHaveClass(/\bcompact\b/);
    const fullH = (await sheet.boundingBox())!.height;
    expect(fullH, 'Details expands the GM Token Strip').toBeGreaterThan(compactH + 40);
    await sheet.locator('[data-sheetclose]').tap();
    await expect(sheet).toHaveCount(0);
  });
});

test('on desktop 1280, 1440, and 1920 GM fight shows 3-column command table, collapses rails with ResizeObserver refit, and hands off cleanly to #desk-drawer', async ({ device }) => {
  const gm = (await device('gm', { viewport: LAPTOP, mouse: true })).page;
  await startGmFight(gm);

  for (const vp of [
    { name: '1280x800', width: 1280, height: 800 },
    { name: '1440x900', width: 1440, height: 900 },
    { name: '1920x1080', width: WIDE.width, height: WIDE.height },
  ]) {
    await test.step(`3-column geometry at ${vp.name}`, async () => {
      await gm.setViewportSize({ width: vp.width, height: vp.height });
      await expect.poll(() => gm.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      const g = await gm.evaluate(() => {
        const l = document.querySelector('#view-combat .cmb-rail-l')!.getBoundingClientRect();
        const f = document.querySelector('#view-combat [data-frame]')!.getBoundingClientRect();
        const r = document.querySelector('#view-combat [data-cardbox]')!.getBoundingClientRect();
        return {
          lLeft: l.left, lRight: l.right, lW: l.width,
          fLeft: f.left, fRight: f.right, fW: f.width, fH: f.height,
          rLeft: r.left, rRight: r.right, rW: r.width,
          scrollW: document.documentElement.scrollWidth,
          innerW: window.innerWidth,
        };
      });
      expect(g.scrollW, `${vp.name} no horizontal overflow`).toBeLessThanOrEqual(g.innerW);
      expect(g.lRight, `${vp.name} left rail left of map`).toBeLessThanOrEqual(g.fLeft + 1);
      expect(g.fRight, `${vp.name} map left of right rail`).toBeLessThanOrEqual(g.rLeft + 1);
      expect(g.lW, `${vp.name} left rail width`).toBeGreaterThanOrEqual(210);
      expect(g.rW, `${vp.name} right rail width`).toBeGreaterThanOrEqual(300);
      expect(g.fW, `${vp.name} center map width`).toBeGreaterThanOrEqual(450);
      expect(g.fH, `${vp.name} center map height`).toBeGreaterThanOrEqual(400);
    });
  }

  await gm.setViewportSize(LAPTOP);

  await test.step('right-rail tabs switch Unit/Log and hand off Journal/Dice to #desk-drawer without double sidebars', async () => {
    const unitTab = combat(gm).locator('[data-rail-tab="unit"]');
    const logTab = combat(gm).locator('[data-rail-tab="log"]');
    const journalTab = combat(gm).locator('[data-rail-tab="journal"]');
    const diceTab = combat(gm).locator('[data-rail-tab="dice"]');

    await logTab.click();
    await expect(logTab).toHaveAttribute('aria-selected', 'true');
    await expect(combat(gm).locator('[data-log]')).toBeVisible();
    await expect(combat(gm).locator('[data-cardbox]')).toBeHidden();

    // Roving tabindex keyboard nav on tablist
    await logTab.focus();
    await gm.keyboard.press('ArrowRight');
    await expect(journalTab).toBeFocused();
    await gm.keyboard.press('Home');
    await expect(unitTab).toBeFocused();
    await gm.keyboard.press('End');
    await expect(diceTab).toBeFocused();

    await unitTab.click();
    await expect(combat(gm).locator('[data-cardbox]')).toBeVisible();

    // Open Journal from right rail -> #desk-drawer opens, Combat right rail hides (no double sidebars)
    await journalTab.click();
    await expect(gm.locator('#desk-drawer')).toBeVisible();
    await expect(combat(gm).locator('[data-rail-r-head]')).toBeHidden();
    await expect(combat(gm).locator('[data-cardbox]')).toBeHidden();
    const retBtn = combat(gm).locator('[data-rail-return]');
    await expect(retBtn).toBeVisible();
    await retBtn.click();
    await expect(gm.locator('#desk-drawer')).toBeHidden();
    await expect(combat(gm).locator('[data-cardbox]')).toBeVisible();

    // Open Dice from right rail -> Escape restores Combat right rail
    await diceTab.click();
    await expect(gm.locator('#desk-drawer')).toBeVisible();
    await expect(combat(gm).locator('[data-cardbox]')).toBeHidden();
    await gm.keyboard.press('Escape');
    await expect(gm.locator('#desk-drawer')).toBeHidden();
    await expect(combat(gm).locator('[data-cardbox]')).toBeVisible();
  });

  await test.step('collapsing left and right rails widens the map and ResizeObserver refits automatically', async () => {
    // Spread tokens horizontally across the grid so refitting on rail collapse visibly moves camera/scale.
    await gm.evaluate(() => {
      hunterApp.store.update((d: any) => {
        const f = d.fight;
        f.grid = { w: 16, h: 10, terrain: {} };
        f.rows[0].place = { x: 4, y: 3 };
        f.rows[1].place = { x: 11, y: 6 };
      }, 'slice7-spread');
    });
    await gm.keyboard.press('f');
    const frameW = () => map(gm).locator('[data-frame]').evaluate(el => Math.round(el.getBoundingClientRect().width));
    const worldXform = () => map(gm).locator('[data-world]').evaluate(el => (el as HTMLElement).style.transform);
    const w0 = await frameW();
    const t0 = await worldXform();

    await gm.keyboard.press('[');
    await expect(combat(gm).locator('.cmb-rail-l')).toBeHidden();
    await expect.poll(frameW).toBeGreaterThan(w0 + 200);
    await expect.poll(worldXform).not.toBe(t0);
    const w1 = await frameW();
    const t1 = await worldXform();

    await gm.keyboard.press(']');
    await expect(combat(gm).locator('[data-cardbox]')).toBeHidden();
    await expect.poll(frameW).toBeGreaterThan(w1 + 280);
    await expect.poll(worldXform).not.toBe(t1);

    // Re-expand both rails via [ and ]
    await gm.keyboard.press('[');
    await gm.keyboard.press(']');
    await expect(combat(gm).locator('.cmb-rail-l')).toBeVisible();
    await expect(combat(gm).locator('[data-cardbox]')).toBeVisible();
    await expect.poll(frameW).toBeLessThanOrEqual(w0 + 4);
  });
});

test('on desktop GM Turn Order hover highlights token, click selects and pans preserving zoom, and f refits', async ({ device }) => {
  const gm = (await device('gm', { viewport: LAPTOP, mouse: true })).page;
  const { heroId, foeId } = await startGmFight(gm, { wideGrid: true });

  const foePick = combat(gm).locator(`.cmb-list [data-pick="${foeId}"]`);
  const foeTok = token(gm, foeId);
  const heroTok = token(gm, heroId);

  await test.step('hovering Turn Order row sets data-hovered on its token and clears on leave', async () => {
    await foePick.hover();
    await expect(foeTok).toHaveAttribute('data-hovered', 'true');
    await expect(heroTok).not.toHaveAttribute('data-hovered', 'true');
    await combat(gm).locator('[data-bar]').hover();
    await expect(foeTok).not.toHaveAttribute('data-hovered', 'true');
  });

  await test.step('zooming in and clicking a distant Turn Order row pans to center that token while preserving zoom', async () => {
    const frame = map(gm).locator('[data-frame]');
    const fb = (await frame.boundingBox())!;
    await gm.mouse.move(fb.x + fb.width / 2, fb.y + fb.height / 2);
    for (let i = 0; i < 6; i++) await gm.mouse.wheel(0, -120);

    const scaleOf = () => map(gm).locator('[data-world]').evaluate(w => {
      const m = /scale\(([^)]+)\)/.exec((w as HTMLElement).style.transform);
      return m ? Number(m[1]) : 1;
    });
    const zoomedScale = await scaleOf();
    expect(zoomedScale, 'zoomed in above base scale').toBeGreaterThan(1.3);

    const beforeTransform = await map(gm).locator('[data-world]').evaluate(w => (w as HTMLElement).style.transform);
    await foePick.click();
    await expect(combat(gm).locator('.cmb-card h3')).toContainText(FOE);
    await expect.poll(() => map(gm).locator('[data-world]').evaluate(w => (w as HTMLElement).style.transform)).not.toBe(beforeTransform);
    expect(await scaleOf(), 'click-pan preserves zoom scale').toBeCloseTo(zoomedScale, 2);

    const inFrame = await gm.evaluate(id => {
      const f = document.querySelector('#view-combat [data-frame]')!.getBoundingClientRect();
      const t = document.querySelector(`#view-combat [data-tok="${id}"]`)!.getBoundingClientRect();
      return t.left >= f.left - 1 && t.right <= f.right + 1 && t.top >= f.top - 1 && t.bottom <= f.bottom + 1;
    }, foeId);
    expect(inFrame, 'panned token sits inside the map frame').toBe(true);

    // Pressing f refits the fight back to full framing
    await gm.keyboard.press('f');
    await expect.poll(scaleOf).toBeLessThan(zoomedScale - 0.1);
  });
});

test('on desktop player Map mode shows side token inspector beside map and hides it when #desk-drawer opens', async ({ device }) => {
  const gm = (await device('gm', { viewport: LAPTOP })).page;
  const player = (await device('player', { viewport: LAPTOP })).page;
  await onboardGM(gm);
  const code = await createRoom(gm);
  await onboardPlayer(player, HUNTER, code);
  await expect.poll(() => player.evaluate(() => hunterApp.api.sync.room())).toBe(code);
  await dismissAll(player, 4);
  await go(gm, 'gm');
  await expect(gm.locator('#gm-board .gm-card.remote', { hasText: HUNTER })).toHaveCount(1);

  await go(gm, 'combat');
  await combat(gm).locator('[data-hsel]').selectOption({ label: `${HUNTER} (player phone)` });
  await combat(gm).locator('[data-addh]').tap();
  await combat(gm).locator('[data-qline]').fill(`${FOE} x1, E, brute`);
  await combat(gm).locator('[data-qadd]').tap();
  await combat(gm).locator('[data-start]').tap();
  const foeId = await gm.evaluate(name => {
    let id = '';
    hunterApp.store.update((d: any) => {
      const f = d.fight;
      const me = f.rows.find((r: any) => r.name === name);
      const rat = f.rows.find((r: any) => r.kind === 'monster');
      me.place = { x: 2, y: 2 }; me.at = f.now; me.tie = 0;
      rat.place = { x: 5, y: 4 }; rat.at = f.now + 100; rat.tie = 0;
      f.currentId = me.id;
      id = rat.id;
    }, 'slice7-player-desk');
    return id;
  }, HUNTER);

  await setupDoc(player, HUNTER, { x: 2, y: 2 });
  await go(player, 'combat');
  await expect(map(player).locator('[data-frame]')).toBeVisible();

  const wBefore = await map(player).locator('[data-frame]').evaluate(el => Math.round(el.getBoundingClientRect().width));
  await token(player, foeId).tap();
  const sheet = combat(player).locator('[data-tbsheet]');
  await expect(sheet).toBeVisible();
  await expect.poll(() => map(player).locator('[data-frame]').evaluate(el => Math.round(el.getBoundingClientRect().width))).toBeLessThan(wBefore - 250);

  // Opening #desk-drawer hides .tb-sheet so there are never double sidebars
  await player.locator('#dice-toggle').click();
  await expect(player.locator('#desk-drawer')).toBeVisible();
  await expect(sheet).toBeHidden();
  await player.keyboard.press('Escape');
  await expect(player.locator('#desk-drawer')).toBeHidden();
  await expect(sheet).toBeVisible();
});
