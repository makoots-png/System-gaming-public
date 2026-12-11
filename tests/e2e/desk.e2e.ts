import type { Page } from '@playwright/test';
import { test, expect, setupGoblinDenGM, onboardDesktopPlayer, openApp, createRoom, go, statusTab, workshopTab, gmTab, gmAction, inspectHunter, chooseList, gateAct, LAPTOP, DESKTOP, WIDE, PHONE, SMALL_PHONE, ROOM_CODE, type DeviceOptions } from './helpers.ts';

const DESK_SIZES = [LAPTOP, DESKTOP, WIDE] as const;

/** Every route this device's desktop shell offers (workspaces, sub-bars, header drawer/pill, paired Gates, and grouped More menu). */
async function viewsOf(page: Page): Promise<string[]> {
  await page.locator('#desk-more-btn').click();
  await expect(page.locator('#more-sheet')).toBeVisible();
  const base = await page.evaluate(() => [
    ...new Set([
      ...[...document.querySelectorAll('#nav-top a')].map(a => (a.getAttribute('href') ?? '').replace('#/', '').split('/')[0] ?? ''),
      ...[...document.querySelectorAll('#more-sheet [data-more-route]')].map(b => (b as HTMLElement).dataset.moreRoute ?? ''),
      'gates', 'room', 'dice', 'journal', 'rules',
    ].filter(Boolean)),
  ]);
  await page.keyboard.press('Escape');
  await expect(page.locator('#more-sheet')).toBeHidden();
  const subSeed = base.includes('prep') ? 'prep' : 'rules';
  await go(page, subSeed);
  const sub = await page.evaluate(() =>
    [...document.querySelectorAll('#nav-sub a')].map(a => (a.getAttribute('href') ?? '').replace('#/', '').split('/')[0] ?? '').filter(Boolean),
  );
  return [...new Set([...base, ...sub])];
}

/** A GM on a desktop viewport with a mouse, using the legacy Goblin Den fixture and a live room so all 13 tabs show. */
async function deskGM(
  device: (label: string, options?: DeviceOptions) => Promise<{ page: Page }>,
  viewport: { width: number; height: number },
): Promise<Page> {
  const gm = (await device('gm', { viewport, mouse: true })).page;
  await setupGoblinDenGM(gm);
  await createRoom(gm);
  return gm;
}

/** Walks every route in the top nav and reports any that overflow the viewport width. */
async function checkRoutesFit(page: Page, role: string, expectedMin: number): Promise<string[]> {
  const views = await viewsOf(page);
  expect(views.length, `${role} desktop nav route count`).toBeGreaterThanOrEqual(expectedMin);
  const overflows: string[] = [];
  for (const view of views) {
    await go(page, view);
    await page.evaluate(() => scrollTo(0, 0));
    await expect(page.locator(`#view-${view}`)).toBeVisible();
    const { scrollWidth, innerWidth } = await page.evaluate(() => ({
      scrollWidth: document.scrollingElement!.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    if (scrollWidth > innerWidth) {
      overflows.push(`${role} #/${view}: scrollWidth ${scrollWidth} > innerWidth ${innerWidth}`);
    }
  }
  return overflows;
}

/** Checks that the old floating d20 FAB is gone and the header Dice toggle opens the docked companion drawer cleanly with no overflow. */
async function checkDiceDrawer(page: Page): Promise<void> {
  await expect(page.locator('#dice-fab')).toHaveCount(0);
  await page.locator('#dice-toggle').click();
  await expect(page.locator('#desk-drawer')).toBeVisible();
  await expect(page.locator('#desk-drawer [data-drawer-pane="dice"]')).toBeVisible();
  const overflow = await page.evaluate(() => document.scrollingElement!.scrollWidth > window.innerWidth);
  expect(overflow, 'docked companion drawer must not cause sideways scroll').toBe(false);
  await page.keyboard.press('Escape');
  await expect(page.locator('#desk-drawer')).toBeHidden();
  await expect(page.locator('#dice-toggle')).toBeFocused();
}

for (const size of DESK_SIZES) {
  test(`at ${size.width} by ${size.height} every main GM and player route fits with no horizontal scroll`, async ({ device }) => {
    const gm = await deskGM(device, size);
    const gmOverflows = await checkRoutesFit(gm, `gm ${size.width}x${size.height}`, 12);
    expect(gmOverflows, 'GM desktop routes must not scroll horizontally').toEqual([]);
    await go(gm, 'status');
    await checkDiceDrawer(gm);

    const player = (await device('player', { viewport: size, mouse: true })).page;
    await onboardDesktopPlayer(player, 'Mira Desk');
    const playerOverflows = await checkRoutesFit(player, `player ${size.width}x${size.height}`, 8);
    expect(playerOverflows, 'player desktop routes must not scroll horizontally').toEqual([]);
    await go(player, 'status');
    await checkDiceDrawer(player);
  });
}

test('at 1280 by 800 the GM top nav holds five workspaces on one row and header utilities fit cleanly, even with desktop scrollbars', async ({ device }) => {
  const gm = await deskGM(device, LAPTOP);
  const tabs = gm.locator('#nav-top .tab');
  await expect(tabs).toHaveCount(5);
  await expect(tabs.locator('.nl')).toHaveText(['Table', 'Fight', 'Quests', 'Prep', 'Sheet']);
  const rows = () => tabs.evaluateAll(els => new Set(els.map(el => Math.round(el.getBoundingClientRect().top))).size);
  expect(await rows()).toBe(1);
  await expect(gm.locator('#dice-toggle')).toBeVisible();
  await expect(gm.locator('#rules-toggle')).toBeVisible();
  await expect(gm.locator('#desk-more-btn')).toBeVisible();
  const headOverflow = await gm.evaluate(() => document.scrollingElement!.scrollWidth > innerWidth);
  expect(headOverflow).toBe(false);
  await gm.evaluate(() => {
    document.documentElement.style.overflowY = 'scroll';
    document.documentElement.style.scrollbarGutter = 'stable both-edges';
  });
  expect(await rows(), 'still one row with a desktop scrollbar on both edges, as when a window is open').toBe(1);
});

test('at 1280 by 800 wide windows and two-column makers fit without sideways scroll and keep previews in columns', async ({ device }) => {
  const gm = (await device('gm', { viewport: LAPTOP, mouse: true })).page;
  await setupGoblinDenGM(gm);
  await chooseList(gm);

  await test.step('Give shelf uses the wide tier and wraps its moment chips without clipping', async () => {
    const sheet = await inspectHunter(gm);
    await sheet.locator('[data-ggive]').click();
    const shelf = gm.locator('.gs-ov .gs-win');
    await expect(shelf).toBeVisible();
    await expect(shelf).toHaveClass(/dlg-wide/);
    const metrics = await shelf.evaluate(win => {
      const chips = win.querySelector('.gs-chips') as HTMLElement;
      return {
        width: (win as HTMLElement).offsetWidth,
        winOverflow: win.scrollWidth > win.clientWidth,
        chipsOverflow: chips.scrollWidth > chips.clientWidth,
        chipsWrap: getComputedStyle(chips).flexWrap,
      };
    });
    expect(metrics.width).toBeGreaterThanOrEqual(1000);
    expect(metrics.winOverflow).toBe(false);
    expect(metrics.chipsOverflow).toBe(false);
    expect(metrics.chipsWrap).toBe('wrap');
    await shelf.locator('[data-gs-cancel]').click();
    await expect(shelf).toHaveCount(0);
  });

  await test.step('Status apply uses the wide tier with wrapping row and swatches and no horizontal scroll', async () => {
    await go(gm, 'gates');
    await gateAct(gm, gm.locator('#view-gates .gate').first(), 'encounter', true);
    await gm.locator('[aria-modal="true"] [data-apply]').click();
    await expect(gm.locator('#view-combat .cmb-card [data-cforge]').first()).toBeVisible();
    await gm.locator('#view-combat .cmb-card [data-cforge]').first().click();
    const fg = gm.locator('.fg-overlay [role=dialog]');
    await expect(fg).toBeVisible();
    await expect(fg).toHaveClass(/dlg-wide/);
    await expect(fg.locator('[data-later]')).toHaveCount(0);
    const metrics = await fg.evaluate(win => {
      const scroller = win.querySelector('.mk-scroll') as HTMLElement;
      const row = win.querySelector('.fg-row') as HTMLElement;
      const sw = win.querySelector('.fg-sw') as HTMLElement;
      return {
        width: (win as HTMLElement).offsetWidth,
        overflow: scroller.scrollWidth > scroller.clientWidth + 1,
        rowWrap: getComputedStyle(row).flexWrap,
        swWrap: getComputedStyle(sw).flexWrap,
      };
    });
    expect(metrics.width).toBeGreaterThanOrEqual(1000);
    expect(metrics.overflow).toBe(false);
    expect(metrics.rowWrap).toBe('wrap');
    expect(metrics.swWrap).toBe('wrap');
    await fg.locator('.mk-actions [data-cancel]').click();
    await expect(fg).toHaveCount(0);
  });

  await go(gm, 'workshop');

  await test.step('Map maker uses the wide tier with its preview in the right column beside the map grid', async () => {
    await workshopTab(gm, 'map');
    await gm.locator('#view-workshop [data-ws="map"] [data-new]').click();
    const dlg = gm.locator('.mpm-overlay [role=dialog]');
    await expect(dlg).toBeVisible();
    await expect(dlg).toHaveClass(/dlg-wide/);
    const metrics = await dlg.evaluate(win => {
      const scroller = win.querySelector('.mk-scroll') as HTMLElement;
      const grid = (win.querySelector('.mpm-scroll') as HTMLElement).getBoundingClientRect();
      const prev = (win.querySelector('.mk-preview') as HTMLElement).getBoundingClientRect();
      return {
        width: (win as HTMLElement).offsetWidth,
        overflow: scroller.scrollWidth > scroller.clientWidth + 1,
        beside: prev.left >= grid.right - 2,
      };
    });
    expect(metrics.width).toBeGreaterThanOrEqual(1000);
    expect(metrics.overflow).toBe(false);
    expect(metrics.beside).toBe(true);
    await dlg.locator('.mk-actions [data-cancel]').click();
    await expect(dlg).toHaveCount(0);
  });

  await test.step('Story and Feat makers use the 840 px standard width with preview beside fields', async () => {
    await workshopTab(gm, 'story');
    await gm.locator('#view-workshop [data-ws="story"] [data-new]').click();
    const stm = gm.locator('.stm-overlay [role=dialog]');
    await expect(stm).toBeVisible();
    await expect(stm.locator('[data-later]')).toHaveCount(0);
    const stmMetrics = await stm.evaluate(win => {
      const scroller = win.querySelector('.mk-scroll') as HTMLElement;
      const chs = (win.querySelector('[data-chs]') as HTMLElement).getBoundingClientRect();
      const prev = (win.querySelector('.mk-preview') as HTMLElement).getBoundingClientRect();
      return {
        width: (win as HTMLElement).offsetWidth,
        overflow: scroller.scrollWidth > scroller.clientWidth + 1,
        beside: chs.left >= prev.right - 2,
      };
    });
    expect(stmMetrics.width).toBeGreaterThanOrEqual(800);
    expect(stmMetrics.width).toBeLessThanOrEqual(860);
    expect(stmMetrics.overflow).toBe(false);
    expect(stmMetrics.beside).toBe(true);
    await stm.locator('.mk-actions [data-cancel]').click();
    await expect(stm).toHaveCount(0);

    await workshopTab(gm, 'feat');
    await gm.locator('#view-workshop [data-ws="feat"] [data-new]').click();
    const fm = gm.locator('.fm-overlay [role=dialog]');
    await expect(fm).toBeVisible();
    await expect(fm.locator('[data-later]')).toHaveCount(0);
    const fmMetrics = await fm.evaluate(win => {
      const scroller = win.querySelector('.mk-scroll') as HTMLElement;
      const count = (win.querySelector('[data-fm-count]') as HTMLElement).getBoundingClientRect();
      const prev = (win.querySelector('.mk-preview') as HTMLElement).getBoundingClientRect();
      return {
        width: (win as HTMLElement).offsetWidth,
        overflow: scroller.scrollWidth > scroller.clientWidth + 1,
        beside: prev.left >= count.right - 2,
      };
    });
    expect(fmMetrics.width).toBeGreaterThanOrEqual(800);
    expect(fmMetrics.width).toBeLessThanOrEqual(860);
    expect(fmMetrics.overflow).toBe(false);
    expect(fmMetrics.beside).toBe(true);
    await fm.locator('.mk-actions [data-cancel]').click();
    await expect(fm).toHaveCount(0);
  });

  await test.step('Item and Skill makers reach 840 px and single-column Monster maker preview is not sticky', async () => {
    for (const [ws, ov] of [['item', '.lf-overlay'], ['skill', '.skm-overlay']] as const) {
      await workshopTab(gm, ws);
      await gm.locator(`#view-workshop [data-ws="${ws}"] [data-new]`).click();
      const dlg = gm.locator(`${ov} [role=dialog]`);
      await expect(dlg).toBeVisible();
      const w = await dlg.evaluate(win => (win as HTMLElement).offsetWidth);
      expect(w, `${ws} maker width`).toBeGreaterThanOrEqual(800);
      expect(w, `${ws} maker width`).toBeLessThanOrEqual(860);
      await dlg.locator('.mk-actions [data-cancel]').click();
      await expect(dlg).toHaveCount(0);
    }

    await workshopTab(gm, 'monster');
    await gm.locator('#view-workshop [data-ws="monster"] [data-new]').click();
    const enm = gm.locator('.enm-overlay [role=dialog]');
    await expect(enm).toBeVisible();
    await expect(enm.locator('[data-later]')).toHaveCount(0);
    const pos = await enm.locator('.mk-preview').evaluate(el => getComputedStyle(el).position);
    expect(pos).not.toBe('sticky');
    await enm.locator('.mk-actions [data-cancel]').click();
    await expect(enm).toHaveCount(0);
  });
});

test('at 1280 and 1920 Status splits into Live, Gear, Skills, and Build with per-tab packing, keyboard tab nav, and flat phone stack', async ({ device }) => {
  const gm = (await device('gm', { viewport: LAPTOP, mouse: true })).page;
  await setupGoblinDenGM(gm);
  await go(gm, 'status');

  const colMetrics = () => gm.evaluate(() => {
    const colEls = [...document.querySelectorAll('#view-status .panels-cols > .panels-col')];
    const ids = colEls.map(c => [...c.querySelectorAll(':scope > [data-panel]')].map(p => (p as HTMLElement).dataset.panel));
    const rects = colEls.map(c => c.getBoundingClientRect());
    const tabH = (document.querySelector('#view-status .status-tabs button') as HTMLElement).getBoundingClientRect().height;
    return {
      ids,
      ordered: rects.every((r, i) => i === 0 || r.left >= rects[i - 1]!.right - 2),
      tabH,
    };
  });

  await test.step('at 1280 Status defaults to Live in 2 balanced columns with a compact sub-tab bar, and packs Gear and Build cleanly', async () => {
    await expect(gm.locator('#view-status .jump-chips')).toHaveCount(0);
    await expect(gm.locator('#view-status [data-status-tab="live"]')).toHaveAttribute('aria-selected', 'true');
    const panels = gm.locator('#view-status .panels');
    await expect(panels).toHaveClass(/panels-packed/);
    const cols = gm.locator('#view-status .panels-cols');
    await expect(cols).toHaveClass(/panels-c2/);

    const live = await colMetrics();
    expect(live.ordered).toBe(true);
    expect(live.ids).toEqual([['status-window'], ['derived']]);
    expect(live.tabH).toBeLessThanOrEqual(38);

    await statusTab(gm, 'gear');
    const gear = await colMetrics();
    expect(gear.ordered).toBe(true);
    expect(gear.ids).toEqual([['equipment', 'loadouts'], ['inventory']]);

    await statusTab(gm, 'skills');
    const skills = await colMetrics();
    expect(skills.ordered).toBe(true);
    expect(skills.ids).toEqual([['skills']]);

    await statusTab(gm, 'build');
    const build = await colMetrics();
    expect(build.ordered).toBe(true);
    expect(build.ids[0]).toEqual(['attributes', 'build', 'classes']);
    expect(build.ids[1]).toEqual(['titles', 'chronicle', 'party', 'gm-edit']);

    // Switching hunter via #hunter-sel keeps the active sub-tab
    const miraId = await gm.evaluate(() => hunterApp.store.get().hunters.find((h: any) => h.name === 'Mira Vale').id as string);
    await gm.locator('#hunter-sel').selectOption(miraId);
    await expect(gm.locator('#view-status [data-status-tab="build"]')).toHaveAttribute('aria-selected', 'true');
  });

  await test.step('keyboard arrows, Home, and End switch tabs and keep focus on the active tab', async () => {
    const buildBtn = gm.locator('#view-status [data-status-tab="build"]');
    await buildBtn.focus();
    await gm.keyboard.press('Home');
    await expect(gm.locator('#view-status [data-status-tab="live"]')).toHaveAttribute('aria-selected', 'true');
    await expect(gm.locator('#view-status [data-status-tab="live"]')).toBeFocused();
    await gm.keyboard.press('ArrowRight');
    await expect(gm.locator('#view-status [data-status-tab="gear"]')).toHaveAttribute('aria-selected', 'true');
    await expect(gm.locator('#view-status [data-status-tab="gear"]')).toBeFocused();
    await gm.keyboard.press('ArrowRight');
    await expect(gm.locator('#view-status [data-status-tab="skills"]')).toHaveAttribute('aria-selected', 'true');
    await expect(gm.locator('#view-status [data-status-tab="skills"]')).toBeFocused();
    await gm.keyboard.press('End');
    await expect(gm.locator('#view-status [data-status-tab="build"]')).toHaveAttribute('aria-selected', 'true');
    await expect(gm.locator('#view-status [data-status-tab="build"]')).toBeFocused();
    await gm.keyboard.press('ArrowLeft');
    await expect(gm.locator('#view-status [data-status-tab="skills"]')).toHaveAttribute('aria-selected', 'true');
    await statusTab(gm, 'live');
  });

  await test.step('at 1920 Live and Gear stay 2 columns (no empty 3rd column), Skills stays 1 column, and Build expands to 3 columns', async () => {
    await gm.setViewportSize(WIDE);
    const cols = gm.locator('#view-status .panels-cols');
    await expect(cols).toHaveClass(/panels-c2/);
    expect((await colMetrics()).ids).toEqual([['status-window'], ['derived']]);

    await statusTab(gm, 'gear');
    await expect(cols).toHaveClass(/panels-c2/);
    const gearW = await colMetrics();
    expect(gearW.ordered).toBe(true);
    expect(gearW.ids).toEqual([['equipment', 'loadouts'], ['inventory']]);

    await statusTab(gm, 'skills');
    await expect(cols).toHaveClass(/panels-c1/);
    expect((await colMetrics()).ids).toEqual([['skills']]);

    await statusTab(gm, 'build');
    await expect(cols).toHaveClass(/panels-c3/);
    const buildW = await colMetrics();
    expect(buildW.ordered).toBe(true);
    expect(buildW.ids).toEqual([['attributes', 'build'], ['classes', 'titles'], ['chronicle', 'party', 'gm-edit']]);
  });

  await test.step('below 1100 each Status tab unwraps to a flat phone stack in DOM order', async () => {
    await gm.setViewportSize({ width: 390, height: 844 });
    const panels = gm.locator('#view-status .panels');
    await expect(panels).not.toHaveClass(/panels-packed/);
    await expect(gm.locator('#view-status .panels-cols')).toHaveCount(0);
    const directIds = () => gm.evaluate(() =>
      [...document.querySelectorAll('#view-status .panels > [data-panel]')].map(p => (p as HTMLElement).dataset.panel),
    );
    expect(await directIds()).toEqual(['attributes', 'build', 'classes', 'titles', 'chronicle', 'party', 'gm-edit']);
    await statusTab(gm, 'skills');
    expect(await directIds()).toEqual(['skills']);
    await statusTab(gm, 'gear');
    expect(await directIds()).toEqual(['equipment', 'inventory', 'loadouts']);
    await statusTab(gm, 'live');
    expect(await directIds()).toEqual(['status-window', 'derived']);
  });
});

test('at 1280 and 1920 GM board splits Live and Prep into desktop columns with capped Award inputs and height-capped Mission 1; phone stacks each tab cleanly', async ({ device }) => {
  const gm = (await device('gm', { viewport: LAPTOP, mouse: true })).page;
  await setupGoblinDenGM(gm);
  await go(gm, 'gm');

  await test.step('at 1280 Live uses 2 columns with Party and Ledger on left, right rail beside them, capped Award inputs in sheet, and height-capped Mission 1', async () => {
    const ldgTog = gm.locator('[data-tog="ledger"]');
    if ((await ldgTog.getAttribute('aria-expanded')) !== 'true') await ldgTog.click();

    const metrics = await gm.evaluate(() => {
      const livePane = document.querySelector('#view-gm [data-gm-pane="live"]') as HTMLElement;
      const bar = document.getElementById('gm-bar')!;
      const cols = livePane.querySelector('.gm-cols') as HTMLElement;
      const colLists = [...cols.querySelectorAll(':scope > .gm-col')].map(c => [...c.querySelectorAll(':scope > .gm-sec')].map(s => (s as HTMLElement).dataset.sec));
      const stripBody = document.querySelector('#gm-ledger .ldg-strip-body') as HTMLElement;
      return {
        barOverflow: bar.scrollWidth > bar.clientWidth + 1,
        colsClass: cols.className,
        colLists,
        stripMaxH: getComputedStyle(stripBody).maxHeight,
        stripH: stripBody.getBoundingClientRect().height,
      };
    });
    expect(metrics.barOverflow).toBe(false);
    expect(metrics.colsClass).toContain('gm-live-cols');
    expect(metrics.colLists[0]).toEqual(['party', 'ledger']);
    expect(metrics.colLists[1]?.length).toBeGreaterThan(0);
    expect(metrics.stripMaxH).toBe('280px');
    expect(metrics.stripH).toBeLessThanOrEqual(290);

    await gmAction(gm, 'award');
    const awardMetrics = await gm.evaluate(() => {
      const rw = document.querySelector('#gm-sheet #gm-rw .rw') as HTMLElement;
      const numWidths = [...document.querySelectorAll('#gm-sheet #gm-rw .rw-nums input')].map(i => (i as HTMLElement).getBoundingClientRect().width);
      return { rwWidth: rw.getBoundingClientRect().width, maxNumWidth: Math.max(...numWidths) };
    });
    expect(awardMetrics.rwWidth).toBeLessThanOrEqual(1060);
    expect(awardMetrics.maxNumWidth).toBeLessThanOrEqual(160);
  });

  await test.step('at 1280 and 1920 Prep shows Make row above 2 then 3 columns, and Mission 1 stays height-capped', async () => {
    await gmTab(gm, 'prep');
    await expect(gm.locator('#view-prep [data-gm-pane="prep"] .gm-cols')).toHaveClass(/gm-c2/);
    await gm.setViewportSize(WIDE);
    await expect(gm.locator('#view-prep [data-gm-pane="prep"] .gm-cols')).toHaveClass(/gm-c3/);
    await gmTab(gm, 'live');
    await gmAction(gm, 'award');
    const metrics = await gm.evaluate(() => {
      const rw = document.querySelector('#gm-sheet #gm-rw .rw') as HTMLElement;
      const numWidths = [...document.querySelectorAll('#gm-sheet #gm-rw .rw-nums input')].map(i => (i as HTMLElement).getBoundingClientRect().width);
      const stripBody = document.querySelector('#gm-ledger .ldg-strip-body') as HTMLElement;
      return {
        rwWidth: rw.getBoundingClientRect().width,
        maxNumWidth: Math.max(...numWidths),
        stripMaxH: getComputedStyle(stripBody).maxHeight,
      };
    });
    expect(metrics.rwWidth).toBeLessThanOrEqual(1060);
    expect(metrics.maxNumWidth).toBeLessThanOrEqual(160);
    expect(metrics.stripMaxH).toBe('320px');
  });

  await test.step('below 1100 GM restores single-column stacks on both Live and Prep', async () => {
    await gm.setViewportSize({ width: 390, height: 844 });
    await gmTab(gm, 'live');
    await expect(gm.locator('#view-gm .gm-cols')).toHaveCount(0);
    const liveOrder = await gm.evaluate(() =>
      [...document.querySelectorAll('#view-gm [data-gm-pane="live"] > .gm-sec')].map(s => (s as HTMLElement).dataset.sec),
    );
    expect(liveOrder[0]).toBe('party');
    expect(liveOrder[1]).toBe('ledger');
    await gmTab(gm, 'prep');
    const prepOrder = await gm.evaluate(() =>
      [...document.querySelectorAll('#view-prep [data-gm-pane="prep"] > .gm-sec')].map(s => (s as HTMLElement).dataset.sec),
    );
    expect(prepOrder[0]).toBe('stories');
  });
});

test('at 1280 and 1920 Quests, Gates, Dice, Shadows, Device, Data, Room and Combat use desktop layouts without breaking phone or quick sheet', async ({ device }) => {
  const gm = await deskGM(device, LAPTOP);
  await chooseList(gm);

  await test.step('Quests uses a card grid capped at 680 px with natural-width tabs and actions', async () => {
    await go(gm, 'quests');
    const metrics = await gm.evaluate(() => {
      const cards = [...document.querySelectorAll('#view-quests [data-list] > .qc')].map(el => el.getBoundingClientRect());
      const tabGrow = getComputedStyle(document.querySelector('#view-quests .q-tabs > button')!).flexGrow;
      const actGrow = getComputedStyle(document.querySelector('#view-quests .qa button')!).flexGrow;
      return {
        count: cards.length,
        beside: cards.length >= 2 && Math.abs(cards[1]!.top - cards[0]!.top) < 4 && cards[1]!.left >= cards[0]!.right - 2,
        maxW: Math.max(...cards.map(c => c.width)),
        tabGrow,
        actGrow,
      };
    });
    expect(metrics.count).toBeGreaterThanOrEqual(2);
    expect(metrics.beside).toBe(true);
    expect(metrics.maxW).toBeLessThanOrEqual(682);
    expect(metrics.tabGrow).toBe('0');
    expect(metrics.actGrow).toBe('0');

    const qgCurrent = gm.locator('#view-quests [data-qg="quests"]');
    await expect(qgCurrent).toBeVisible();
    await qgCurrent.hover();
    const qgState = await qgCurrent.evaluate(el => ({
      canHover: matchMedia('(hover: hover)').matches,
      hovered: el.matches(':hover'),
      color: getComputedStyle(el).color,
      ground: getComputedStyle(document.body).backgroundColor,
      flexGrow: getComputedStyle(el).flexGrow,
    }));
    expect(qgState.canHover).toBe(true);
    expect(qgState.hovered).toBe(true);
    expect(qgState.color).toBe(qgState.ground);
    expect(qgState.color).toBe('rgb(4, 7, 15)');
    expect(qgState.flexGrow).toBe('0');
  });

  await test.step('Gates puts GM controls in a 380 px left column, 1 card column at 1280, 2 at 1920, and open edit panels full width', async () => {
    await go(gm, 'gates');
    const at1280 = await gm.evaluate(() => {
      const top = document.querySelector('#view-gates .gt-top')!.getBoundingClientRect();
      const spawn = document.querySelector('#view-gates form.gt-spawn')!.getBoundingClientRect();
      const list = document.querySelector('#gt-list')!.getBoundingClientRect();
      const cards = [...document.querySelectorAll('#gt-list > .gate')].map(el => el.getBoundingClientRect());
      return {
        topW: top.width,
        spawnW: spawn.width,
        listRightOfControls: list.left >= top.right + 12,
        stacked: cards.length >= 2 && cards[1]!.top >= cards[0]!.bottom - 2,
      };
    });
    expect(at1280.topW).toBeGreaterThanOrEqual(376);
    expect(at1280.topW).toBeLessThanOrEqual(384);
    expect(at1280.spawnW).toBeGreaterThanOrEqual(376);
    expect(at1280.spawnW).toBeLessThanOrEqual(384);
    expect(at1280.listRightOfControls).toBe(true);
    expect(at1280.stacked).toBe(true);

    await gm.setViewportSize(WIDE);
    const at1920 = await gm.evaluate(() => {
      const cards = [...document.querySelectorAll('#gt-list > .gate')].map(el => el.getBoundingClientRect());
      return {
        beside: cards.length >= 2 && Math.abs(cards[1]!.top - cards[0]!.top) < 4 && cards[1]!.left >= cards[0]!.right - 2,
      };
    });
    expect(at1920.beside).toBe(true);

    await gm.locator('#gt-list > .gate [data-act="edit"]').first().click();
    const editSpans = await gm.evaluate(() => {
      const list = document.querySelector('#gt-list')!.getBoundingClientRect();
      const card = document.querySelector('#gt-list > .gate:has(.gt-panel)')!.getBoundingClientRect();
      return Math.abs(card.width - list.width) <= 2;
    });
    expect(editSpans).toBe(true);
    await gm.locator('#gt-list > .gate [data-act="cancel-panel"]').first().click();
    await gm.setViewportSize(LAPTOP);
  });

  await test.step('Dice splits #view-dice into two columns without altering the quick sheet', async () => {
    await go(gm, 'dice');
    const metrics = await gm.evaluate(() => {
      const wins = [...document.querySelectorAll('#view-dice > .view-main > .win')].map(el => el.getBoundingClientRect());
      const checks = [...document.querySelectorAll('#view-dice .dx-checks button')].map(el => el.getBoundingClientRect());
      const row1 = checks.filter(c => Math.abs(c.top - checks[0]!.top) < 4).length;
      return {
        beside: wins.length === 2 && Math.abs(wins[1]!.top - wins[0]!.top) < 4 && wins[1]!.left >= wins[0]!.right - 2,
        row1,
      };
    });
    expect(metrics.beside).toBe(true);
    expect(metrics.row1).toBe(4);
  });

  await test.step('Shadows caps the GM grant form, Device caps around 800 px, Data uses 2 columns with full-width Danger zone, and Room keeps action buttons natural width', async () => {
    await go(gm, 'shadows');
    const shW = await gm.locator('#view-shadows [data-shgm]').evaluate(el => el.getBoundingClientRect().width);
    expect(shW).toBeLessThanOrEqual(682);

    await go(gm, 'device');
    await expect(gm).toHaveURL(/#\/settings\/display$/);
    const devW = await gm.locator('#view-settings > .panels').evaluate(el => el.getBoundingClientRect().width);
    expect(devW).toBeLessThanOrEqual(802);

    await go(gm, 'data');
    await expect(gm).toHaveURL(/#\/settings\/backup$/);
    const dataMetrics = await gm.evaluate(() => {
      const main = document.querySelector('#view-settings > .panels')!.getBoundingClientRect();
      const wins = [...document.querySelectorAll('#view-settings > .panels > .win')].map(el => el.getBoundingClientRect());
      const dz = document.querySelector('#view-settings .danger-zone')!.getBoundingClientRect();
      return {
        beside: wins.length >= 2 && Math.abs(wins[1]!.top - wins[0]!.top) < 4 && wins[1]!.left >= wins[0]!.right - 2,
        dzFull: Math.abs(dz.width - main.width) <= 2,
        dzLast: dz.top >= wins[wins.length - 2]!.bottom - 2,
      };
    });
    expect(dataMetrics.beside).toBe(true);
    expect(dataMetrics.dzFull).toBe(true);
    expect(dataMetrics.dzLast).toBe(true);

    await go(gm, 'room');
    const rmBtnMax = await gm.evaluate(() =>
      Math.max(...[...document.querySelectorAll('#view-room .rm-r .rm-wide')].filter(el => !(el as HTMLElement).hidden && el.getBoundingClientRect().width > 0).map(el => el.getBoundingClientRect().width)),
    );
    expect(rmBtnMax).toBeGreaterThan(0);
    expect(rmBtnMax).toBeLessThanOrEqual(322);
  });

  await test.step('Combat puts empty turn bars side by side, keeps Quick HP +10 compact, pairs Mana buttons, and sizes Table Feed to 300 px at 1280 and 380 px at 1920', async () => {
    await go(gm, 'combat');
    const autoBeside = await gm.evaluate(() => {
      const rows = [...document.querySelectorAll('#view-combat .cmb-npcauto > .cmb-autorow')].map(el => el.getBoundingClientRect());
      return rows.length === 2 && Math.abs(rows[1]!.top - rows[0]!.top) < 4 && rows[1]!.left >= rows[0]!.right - 2;
    });
    expect(autoBeside).toBe(true);

    await go(gm, 'gates');
    await gateAct(gm, gm.locator('#view-gates .gate').first(), 'encounter', true);
    await gm.locator('[aria-modal="true"] [data-apply]').click();
    const brakkRow = gm.locator('#view-combat .cmb-row', { hasText: 'Brakk Ironhide' });
    await expect(brakkRow).toBeVisible();
    await brakkRow.locator('.cmb-pick').click();

    const fight1280 = await gm.evaluate(() => {
      const feedPanel = document.querySelector('#view-combat > .panels')!.getBoundingClientRect();
      const feedList = document.querySelector('#view-combat [data-tb-list]') as HTMLElement;
      const plus10 = document.querySelector('#view-combat .cmb-quick [data-q="10"]')!.getBoundingClientRect();
      const mMinus = document.querySelector('#view-combat [data-mana="-1"]')!.getBoundingClientRect();
      const mPlus = document.querySelector('#view-combat [data-mana="1"]')!.getBoundingClientRect();
      return {
        feedW: feedPanel.width,
        feedVisible: getComputedStyle(feedList).display !== 'none' && feedList.getBoundingClientRect().height > 0,
        plus10W: plus10.width,
        manaPaired: Math.abs(mMinus.top - mPlus.top) < 4,
      };
    });
    expect(fight1280.feedW).toBeGreaterThanOrEqual(295);
    expect(fight1280.feedW).toBeLessThanOrEqual(305);
    expect(fight1280.feedVisible).toBe(true);
    expect(fight1280.plus10W).toBeLessThanOrEqual(100);
    expect(fight1280.manaPaired).toBe(true);

    await gm.setViewportSize(WIDE);
    const wide = await gm.evaluate(() => {
      const feed = document.querySelector('#view-combat > .panels')!.getBoundingClientRect();
      const list = document.querySelector('#view-combat .cmb-list')!.getBoundingClientRect();
      const log = document.querySelector('#view-combat [data-log]')!.getBoundingClientRect();
      const card = document.querySelector('#view-combat [data-cardbox]')!.getBoundingClientRect();
      const intersects = !(log.right <= card.left + 1 || log.left >= card.right - 1 || log.bottom <= card.top + 1 || log.top >= card.bottom - 1);
      return {
        feedW: feed.width,
        sameColumn: Math.abs(log.left - list.left) <= 2 && Math.abs(log.right - list.right) <= 2 && log.top >= list.bottom - 2,
        intersects,
      };
    });
    expect(wide.feedW).toBeGreaterThanOrEqual(375);
    expect(wide.feedW).toBeLessThanOrEqual(385);
    expect(wide.sameColumn, 'at 1920 List view, [data-log] sits under .cmb-list in column 1').toBe(true);
    expect(wide.intersects, 'at 1920 List view, [data-log] does not intersect [data-cardbox]').toBe(false);
  });
});

test('at 1280 and 1920 fine-pointer density, Rules, Bestiary, Chronicle, Onboarding, Workshop pairing, Esc close, and 1500+ text tokens work while phone keeps 44 px and --ts', async ({ device }) => {
  const gm = (await device('gm', { viewport: LAPTOP, mouse: true })).page;
  await setupGoblinDenGM(gm);

  await test.step('fine pointer uses 34 px --ctl-h while a phone keeps 44 px', async () => {
    await go(gm, 'status');
    const deskCtl = await gm.evaluate(() => {
      const ctlH = getComputedStyle(document.documentElement).getPropertyValue('--ctl-h').trim();
      const editH = document.querySelector('#view-status .id-read [data-idedit]')!.getBoundingClientRect().height;
      return { ctlH, editH };
    });
    expect(deskCtl.ctlH).toBe('34px');
    expect(deskCtl.editH).toBeGreaterThanOrEqual(33);
    expect(deskCtl.editH).toBeLessThanOrEqual(38);

    const phone = (await device('phone-ctl', { viewport: PHONE })).page;
    await setupGoblinDenGM(phone);
    await go(phone, 'status');
    const phoneCtl = await phone.evaluate(() => {
      const ctlH = getComputedStyle(document.documentElement).getPropertyValue('--ctl-h').trim();
      const editH = document.querySelector('#view-status .id-read [data-idedit]')!.getBoundingClientRect().height;
      return { ctlH, editH };
    });
    expect(phoneCtl.ctlH).toBe('44px');
    expect(phoneCtl.editH).toBeGreaterThanOrEqual(44);
  });

  await test.step('Rules shows a 260 px sticky left list beside prose and Bestiary compacts filters and widens cards at 1500+', async () => {
    await go(gm, 'rules');
    const rr = await gm.evaluate(() => {
      const navWin = document.querySelector('#view-rules > .view-main > section.win:first-child') as HTMLElement;
      const body = document.querySelector('#view-rules [data-rr-body]') as HTMLElement;
      const toc = document.querySelector('#view-rules [data-rr-toc]') as HTMLElement;
      const nr = navWin.getBoundingClientRect(), br = body.getBoundingClientRect();
      return {
        navW: nr.width,
        sticky: getComputedStyle(navWin).position,
        tocDir: getComputedStyle(toc).flexDirection,
        beside: br.left >= nr.right + 12,
      };
    });
    expect(rr.navW).toBeGreaterThanOrEqual(256);
    expect(rr.navW).toBeLessThanOrEqual(264);
    expect(rr.sticky).toBe('sticky');
    expect(rr.tocDir).toBe('column');
    expect(rr.beside).toBe(true);

    await go(gm, 'bestiary');
    const bst1280 = await gm.evaluate(() => {
      const search = document.querySelector('#view-bestiary .bst-filter .grow')!.getBoundingClientRect();
      const addBtn = document.querySelector('#view-bestiary .bst-filter [data-gmnew]')!.getBoundingClientRect();
      return { searchW: search.width, addRight: addBtn.left > search.right };
    });
    expect(bst1280.searchW).toBeLessThanOrEqual(342);
    expect(bst1280.addRight).toBe(true);

    await gm.setViewportSize(WIDE);
    const cardW1920 = await gm.locator('#view-bestiary .bst-grid > .bst-card').first().evaluate(el => el.getBoundingClientRect().width);
    expect(cardW1920).toBeGreaterThanOrEqual(340);
    await gm.setViewportSize(LAPTOP);
  });

  await test.step('Chronicle widens via CSS at 1100+ and Escape closes Chronicle, Detail, Status maker and Share modal', async () => {
    const sheet = await inspectHunter(gm);
    await sheet.locator('[data-gchron]').click();
    const chrWin = gm.locator('.sys-overlay.show .sys-window', { has: gm.locator('.chr-win') });
    await expect(chrWin).toBeVisible();
    const chrW = await chrWin.evaluate(el => el.getBoundingClientRect().width);
    expect(chrW).toBeGreaterThanOrEqual(700);
    expect(chrW).toBeLessThanOrEqual(780);
    await gm.keyboard.press('Escape');
    await expect(chrWin).toHaveCount(0);

    await go(gm, 'status');
    await gm.locator('#view-status button.dv[data-dt-key]').first().click();
    const dt = gm.locator('#view-status [data-dt-panel="sheet-numbers"]');
    await expect(dt).toBeVisible();
    await gm.keyboard.press('Escape');
    await expect(dt).toHaveCount(0);

    await workshopTab(gm, 'status');
    await gm.locator('#view-workshop [data-ws="status"] [data-new]').click();
    const fg = gm.locator('.fg-overlay [role=dialog]');
    await expect(fg).toBeVisible();
    await gm.keyboard.press('Escape');
    await expect(fg).toHaveCount(0);
  });

  await test.step('at 1280 with a mouse, hovering a pressed icon picker cell keeps --ground text, focusing a text input shows the cyan border, and focused .id-input keeps box-shadow none', async () => {
    await workshopTab(gm, 'item');
    await gm.locator('#view-workshop [data-ws="item"] [data-new]').click();
    const dlg = gm.locator('.lf-overlay [role=dialog]');
    await expect(dlg).toBeVisible();

    const nameInput = dlg.locator('#lf-name');
    await nameInput.focus();
    const focusState = await nameInput.evaluate(el => ({
      focused: document.activeElement === el,
      borderColor: getComputedStyle(el).borderTopColor,
    }));
    expect(focusState.focused).toBe(true);
    expect(focusState.borderColor).toBe('rgb(77, 216, 255)');

    await dlg.locator('[data-ic-open]').click();
    const pressed = dlg.locator('.mk-ic-panel .mk-ic-cell[aria-pressed="true"]');
    await expect(pressed).toBeVisible();
    await pressed.hover();
    const hoverState = await pressed.evaluate(el => ({
      canHover: matchMedia('(hover: hover)').matches,
      hovered: el.matches(':hover'),
      color: getComputedStyle(el).color,
      ground: getComputedStyle(document.body).backgroundColor,
    }));
    expect(hoverState.canHover).toBe(true);
    expect(hoverState.hovered).toBe(true);
    expect(hoverState.color).toBe(hoverState.ground);
    expect(hoverState.color).toBe('rgb(4, 7, 15)');

    await dlg.locator('[data-ic-shut]').click();
    await expect(dlg.locator('.mk-ic-panel')).toHaveCount(0);
    await dlg.locator('.mk-actions [data-cancel]').click();
    await expect(dlg).toHaveCount(0);

    await go(gm, 'status');
    await gm.locator('#view-status .id-read [data-idedit]').click();
    const idInput = gm.locator('#view-status [data-idform] .id-input').first();
    await expect(idInput).toBeVisible();
    await idInput.focus();
    const idFocus = await idInput.evaluate(el => ({
      focused: document.activeElement === el,
      boxShadow: getComputedStyle(el).boxShadow,
    }));
    expect(idFocus.focused).toBe(true);
    expect(idFocus.boxShadow).toBe('none');
    await gm.locator('#view-status [data-idform] [data-iddone]').click();
    await expect(gm.locator('#view-status [data-idform]')).toBeHidden();
  });

  await test.step('Workshop shows kind chips wrapped at 1100+, active section full width with card grid, and Share modal closes on Escape', async () => {
    await workshopTab(gm, 'status');
    const chipsWrapped = await gm.evaluate(() => {
      const nav = document.querySelector('#view-workshop [data-ws-tabs]') as HTMLElement;
      const btns = [...nav.querySelectorAll('[data-ws-tab]')];
      return btns.length === 10 && nav.scrollWidth <= nav.clientWidth + 1 && getComputedStyle(nav).flexWrap === 'wrap';
    });
    expect(chipsWrapped).toBe(true);

    await gm.locator('#view-workshop [data-ws="status"] .ws-built summary').click();
    const expanded = await gm.evaluate(() => {
      const main = document.querySelector('#view-workshop > .view-main')!.getBoundingClientRect();
      const sec = document.querySelector('#view-workshop [data-ws="status"]')!.getBoundingClientRect();
      const cards = [...document.querySelectorAll('#view-workshop [data-ws="status"] .ws-built .ws-list > li')].slice(0, 2).map(el => el.getBoundingClientRect());
      return {
        full: Math.abs(sec.width - main.width) <= 2,
        beside: cards.length === 2 && Math.abs(cards[1]!.top - cards[0]!.top) < 4 && cards[1]!.left >= cards[0]!.right - 2,
      };
    });
    expect(expanded.full).toBe(true);
    expect(expanded.beside).toBe(true);

    await gm.locator('#view-workshop [data-ws="status"] [data-new]').click();
    const stWin = gm.locator('.fg-overlay [role=dialog]');
    await stWin.locator('[data-mk-starts] [data-start="dot"]').click();
    await stWin.locator('[data-apply]').click();
    await expect(stWin).toHaveCount(0);
    await expect(gm.locator('#view-workshop [data-ws-cnt="status"]')).toHaveText('1');
    await gm.locator('#view-workshop [data-share-all]').click();
    const shareWin = gm.locator('.sys-overlay.show .sys-window');
    await expect(shareWin).toBeVisible();
    await gm.keyboard.press('Escape');
    await expect(shareWin).toHaveCount(0);
  });

  await test.step('Onboarding welcome widens to 640 px with role cards side by side at 1100+', async () => {
    const fresh = (await device('welcome', { viewport: LAPTOP, mouse: true })).page;
    await openApp(fresh);
    const welcome = fresh.locator('.ob-overlay .ob-win.ob-welcome');
    await expect(welcome).toBeVisible();
    const ob = await welcome.evaluate(el => {
      const w = el.getBoundingClientRect().width;
      const roles = [...el.querySelectorAll('.ob-roles li')].map(li => li.getBoundingClientRect());
      return {
        w,
        beside: roles.length === 2 && Math.abs(roles[1]!.top - roles[0]!.top) < 4 && roles[1]!.left >= roles[0]!.right - 2,
      };
    });
    expect(ob.w).toBeGreaterThanOrEqual(600);
    expect(ob.w).toBeLessThanOrEqual(644);
    expect(ob.beside).toBe(true);
  });

  await test.step('text tokens rise by 1 px at 1500+ and scale with --ts at 360, 1280 and 1920', async () => {
    await go(gm, 'rules');
    const readSizes = () => gm.evaluate(() => ({
      lbl: parseFloat(getComputedStyle(document.querySelector('#view-rules .lbl')!).fontSize),
      toc: parseFloat(getComputedStyle(document.querySelector('#view-rules .rr-toc a')!).fontSize),
      btn: parseFloat(getComputedStyle(document.querySelector('#dice-toggle')!).fontSize),
      inp: parseFloat(getComputedStyle(document.querySelector('#view-rules [data-rr-q]')!).fontSize),
    }));
    const s1280 = await readSizes();
    expect(s1280.lbl).toBeCloseTo(12, 1);
    expect(s1280.toc).toBeCloseTo(12, 1);
    expect(s1280.btn).toBeCloseTo(13, 1);
    expect(s1280.inp).toBeCloseTo(14, 1);

    await gm.setViewportSize(WIDE);
    const s1920 = await readSizes();
    expect(s1920.lbl).toBeCloseTo(13, 1);
    expect(s1920.toc).toBeCloseTo(13, 1);
    expect(s1920.btn).toBeCloseTo(14, 1);
    expect(s1920.inp).toBeCloseTo(15, 1);

    await gm.evaluate(() => { document.documentElement.dataset.ts = '1.3'; });
    const s1920Scaled = await readSizes();
    expect(s1920Scaled.lbl).toBeCloseTo(16.9, 1);
    expect(s1920Scaled.toc).toBeCloseTo(16.9, 1);

    await gm.setViewportSize(SMALL_PHONE);
    const s360Scaled = await gm.evaluate(() => ({
      lbl: parseFloat(getComputedStyle(document.querySelector('#view-rules .lbl')!).fontSize),
      toc: parseFloat(getComputedStyle(document.querySelector('#view-rules .rr-toc a')!).fontSize),
    }));
    expect(s360Scaled.lbl).toBeCloseTo(15.6, 1);
    expect(s360Scaled.toc).toBeCloseTo(15.6, 1);
    await gm.evaluate(() => { delete document.documentElement.dataset.ts; });
  });
});

test('at 1280 by 800 an alone player keeps the PLAYER header pill visible and also has Switch to GM in More', async ({ device }) => {
  const player = (await device('desk-alone', { viewport: LAPTOP, mouse: true })).page;
  await onboardDesktopPlayer(player, 'Sera Desk');
  await expect(player.locator('#mode-pill')).toBeVisible();
  await expect(player.locator('#mode-pill')).toHaveText('PLAYER');
  await player.locator('#desk-more-btn').click();
  await expect(player.locator('#more-sheet')).toBeVisible();
  await expect(player.locator('#more-sheet [data-more-action="mode"]')).toHaveText(/Switch to GM/);
  await player.keyboard.press('Escape');
});
