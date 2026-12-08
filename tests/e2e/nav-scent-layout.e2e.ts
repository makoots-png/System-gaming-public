// UI Feel Unit 4: Nav information scent, Status fight jump & GM-fight HP dim, (K)/Appearance spacing,
// Gear empty-slot disclosure on 360, GM Live 360 notifications fold + snap party rail, and layout fixes.
import {
  test,
  expect,
  setupGoblinDenGM,
  onboardPlayer,
  createRoom,
  dismissAll,
  go,
  gmTab,
  statusTab,
  openHpAdjust,
  SMALL_PHONE,
  LAPTOP,
  adhoc,
} from './helpers.ts';

test('U4 live room at 360px: nav badges, Status fight jump + dimmed HP + emblem spacing, Gear fold, GM Live snap rail, and GM combat bar uncrushed', async ({ device }) => {
  const gm = (await device('gm-u4-360', { viewport: SMALL_PHONE })).page;
  const player = (await device('pl-u4-360', { viewport: SMALL_PHONE })).page;

  await setupGoblinDenGM(gm);
  await gmTab(gm, 'live');
  const code = await createRoom(gm);
  await onboardPlayer(player, 'Kai Scent', code);
  await expect.poll(() => player.evaluate(() => hunterApp.api.sync.room())).toBe(code);
  await dismissAll(player, 4);
  await expect(gm.locator('#gm-board .gm-card.remote', { hasText: 'Kai Scent' })).toHaveCount(1, { timeout: 20_000 });

  await test.step('GM Live 360 folds notifications and puts horizontal scroll-snap party rail above the fold', async () => {
    const fold = gm.locator('#gm-notify-fold');
    await expect(fold).toBeVisible();
    await expect(fold).not.toHaveAttribute('open', '');
    const metrics = await gm.evaluate(() => {
      const board = document.getElementById('gm-board')!;
      const cs = getComputedStyle(board);
      const firstCard = board.querySelector('.gm-card')!.getBoundingClientRect();
      const nav = document.getElementById('nav-bottom')!.getBoundingClientRect();
      return {
        snap: cs.scrollSnapType,
        overflowX: cs.overflowX,
        scrollW: board.scrollWidth,
        clientW: board.clientWidth,
        cardTop: Math.round(firstCard.top),
        cardBottom: Math.round(firstCard.bottom),
        navTop: Math.round(nav.top),
        pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    expect(metrics.snap).toMatch(/^x(\s+proximity)?$/);
    expect(metrics.overflowX).toBe('auto');
    expect(metrics.scrollW, 'party rail scrolls horizontally across multiple cards').toBeGreaterThan(metrics.clientW);
    expect(metrics.cardBottom, 'first party card sits completely above bottom nav without scrolling').toBeLessThanOrEqual(metrics.navTop);
    expect(metrics.pageOverflow).toBe(0);

    // Expanding notifications fold reveals Turn on player notifications
    await fold.locator('summary').tap();
    await expect(fold).toHaveAttribute('open', '');
    await expect(gm.locator('#gm-notify')).toBeVisible();
    await fold.locator('summary').tap();
    await expect(fold).not.toHaveAttribute('open', '');
  });

  await test.step('Player STATUS tab shows Ability Points badge and Gear collapses empty slots so Bag sits above fold', async () => {
    // Fresh player starts with unspent ability points -> STATUS nav badge visible
    const statusBadge = player.locator('#nav-bottom a[href="#/status"] [data-nav-badge]');
    await expect(statusBadge).toBeVisible();
    await expect(statusBadge).toHaveAttribute('data-nav-badge', 'pts');

    // (K) emblem does not overlap Appearance text
    await go(player, 'status');
    const embGap = await player.evaluate(() => {
      const hb = document.querySelector('#view-status .emb-btn .hb')!.getBoundingClientRect();
      const lbl = document.querySelector('#view-status .emb-btn > span:last-child')!.getBoundingClientRect();
      return Math.round(lbl.left - hb.right);
    });
    expect(embGap, 'emblem circle has clear gap before Appearance label').toBeGreaterThanOrEqual(4);

    // Gear tab folds empty slots on 360 so Bag sits above the fold
    await statusTab(player, 'gear');
    const tog = player.locator('[data-panel="equipment"] [data-eq-empty-tog]');
    await expect(tog).toBeVisible();
    // the starter Iron Dagger fills the main hand, so 9 of the 10 slots are empty
    await expect(tog).toHaveText('Show 9 empty slots');
    const gearMetrics = await player.evaluate(() => {
      const togR = document.querySelector('[data-panel="equipment"] [data-eq-empty-tog]')!.getBoundingClientRect();
      const bagR = document.querySelector('[data-panel="inventory"]')!.getBoundingClientRect();
      const visSlots = [...document.querySelectorAll('[data-panel="equipment"] [data-slot].eq-empty')].filter(el => getComputedStyle(el).display !== 'none').length;
      const navTop = document.getElementById('nav-bottom')!.getBoundingClientRect().top;
      return { togH: Math.round(togR.height), bagTop: Math.round(bagR.top), navTop: Math.round(navTop), visSlots };
    });
    expect(gearMetrics.togH, 'Gear empty-slots toggle is >= 44px on phone').toBeGreaterThanOrEqual(44);
    expect(gearMetrics.visSlots, 'empty slots collapsed by default').toBe(0);
    await expect(player.locator('[data-panel="equipment"] [data-slot="weapon"]'), 'the starter dagger slot stays shown').toBeVisible();
    expect(gearMetrics.bagTop, 'Bag panel sits above the fold on 360').toBeLessThan(gearMetrics.navTop - 80);

    // Swapping in another weapon keeps the weapon slot visible while hiding the other 9 empty slots
    await player.evaluate(g => {
      const h = hunterApp.store.active();
      const it = hunterApp.api.inventory.addItem(h.id, g);
      hunterApp.api.inventory.equip(h.id, it.id);
    }, adhoc({ name: 'Iron Dirk', rar: 'common', type: 'weapon', slot: 'weapon', dice: '1d6' }));
    await expect(tog).toHaveText('Show 9 empty slots');
    await expect(player.locator('[data-panel="equipment"] [data-slot="weapon"]')).toBeVisible();
    await expect(player.locator('[data-panel="equipment"] [data-slot="feet"]')).toBeHidden();
    await tog.tap();
    await expect(tog).toHaveText('Hide 9 empty slots');
    await expect(player.locator('[data-panel="equipment"] [data-slot="feet"]')).toBeVisible();
  });

  await test.step('GM TABLE tab shows gold Waiting count from another screen and clears once marked seen', async () => {
    await go(gm, 'combat');
    await player.evaluate(() => {
      const s = hunterApp.store;
      s.update(() => {
        s.active().boons.push({ id: s.id('bn'), name: 'Table Ping', text: 'Signal test.', at: '2026-11-13T00:00:00.000Z' });
      }, 'u4-boon');
    });
    await statusTab(player, 'build');
    await player.locator('[data-panel="titles"] [data-redeem]').tap();
    const dlg = player.locator('.sys-overlay.show', { hasText: 'Redeem Table Ping?' });
    await expect(dlg).toBeVisible();
    await dlg.locator('.sys-actions button', { hasText: 'Redeem' }).tap();

    const gmWaitBadge = gm.locator('#nav-bottom a[href="#/gm"] [data-nav-badge]');
    await expect(gmWaitBadge).toBeVisible({ timeout: 15_000 });
    await expect(gmWaitBadge).toHaveAttribute('data-nav-badge', 'wait');
    await expect(gmWaitBadge).toHaveText('1');

    await go(gm, 'gm');
    await gm.locator('#gm-wq-use-list [data-use-seen]').first().tap();
    await expect(gmWaitBadge).toBeHidden();
  });

  await test.step('Fight starts: GM 360 monster turn does not crush Round/name; Player gets FIGHT nav badge off-screen, 44px Status jump button, and dimmed HP controls', async () => {
    await go(gm, 'combat');
    const combat = gm.locator('#view-combat');
    await combat.locator('[data-hsel]').selectOption({ label: 'Kai Scent (player phone)' });
    await combat.locator('[data-addh]').tap();
    await combat.locator('[data-qline]').fill('Cave Rat x1, E, brute');
    await combat.locator('[data-qadd]').tap();
    await combat.locator('[data-start]').tap();
    await expect(combat.locator('[data-mapbox] .mp-tok')).toHaveCount(2);

    // Put Cave Rat first (Auto turn visible on GM 360) and Kai second
    await gm.evaluate(() => {
      hunterApp.store.update((d: any) => {
        const f = d.fight;
        const kai = f.rows.find((r: any) => r.name === 'Kai Scent');
        const rat = f.rows.find((r: any) => r.kind === 'monster');
        rat.at = f.now; rat.tie = 0;
        kai.at = f.now + 10; kai.tie = 0;
        f.currentId = rat.id;
      }, 'u4-order');
    });

    await expect(combat.locator('[data-bar] [data-auto]')).toBeVisible();
    const gmHeadMetrics = await gm.evaluate(() => {
      const head = document.querySelector('#view-combat [data-bar] .cmb-head')!.getBoundingClientRect();
      return { w: Math.round(head.width), text: document.querySelector('#view-combat [data-bar] .cmb-head')!.textContent?.trim() };
    });
    expect(gmHeadMetrics.w, 'GM 360 combat head is wide and uncrushed when Auto turn shows').toBeGreaterThanOrEqual(200);
    expect(gmHeadMetrics.text).toContain('Round 1');
    expect(gmHeadMetrics.text).toContain('Cave Rat');

    // Player on Status sees 44px jump button and dimmed HP controls
    await go(player, 'status');
    await statusTab(player, 'live');
    const jumpBtn = player.locator('#view-status [data-fight-jump]');
    await expect(jumpBtn).toBeVisible({ timeout: 15_000 });
    expect(Math.round((await jumpBtn.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
    await expect(player.locator('#view-status [data-bar="hp"]')).toHaveClass(/\bgm-held\b/);
    await expect(player.locator('#view-status [data-hp-held]')).toBeVisible();
    await openHpAdjust(player);
    await player.locator('#view-status [data-hp="-5"]').tap();
    await expect(player.locator('#toasts .toast', { hasText: 'During the GM\'s fight' })).toBeVisible();

    // Move player to Quests (off-screen from Fight), then pass turn to Kai -> FIGHT tab shows live turn badge
    await go(player, 'quests');
    const fightBadge = player.locator('#nav-bottom a[href="#/combat"] [data-nav-badge]');
    await expect(fightBadge).toBeHidden();

    await combat.locator('[data-next]:visible').first().tap();
    await expect(fightBadge).toBeVisible({ timeout: 15_000 });
    await expect(fightBadge).toHaveAttribute('data-nav-badge', 'turn');
    // Badge is static (no running animation)
    const animCount = await fightBadge.evaluate(el => el.getAnimations().length);
    expect(animCount).toBe(0);

    // Go back to Status and tap the jump button -> lands on Combat
    await go(player, 'status');
    await expect(jumpBtn).toContainText('Your turn');
    await jumpBtn.tap();
    await expect(player.locator('#view-combat')).toBeVisible();
  });
});

test('U4 desktop 1280x800: Quest +/- buttons are 34px, player combat map footer is unclipped, and top-nav badges appear', async ({ device }) => {
  const gm = (await device('gm-u4-1280', { viewport: LAPTOP, mouse: true })).page;
  const player = (await device('pl-u4-1280', { viewport: LAPTOP, mouse: true })).page;

  await setupGoblinDenGM(gm);
  await gmTab(gm, 'live');
  await gm.locator('#gm-room [data-gmcreate]').click();
  await expect(gm.locator('[data-gmroomcode]')).toHaveText(/^[A-Z0-9]{6}$/);
  const code = ((await gm.locator('[data-gmroomcode]').textContent()) ?? '').trim();
  await player.goto('/');
  await player.waitForFunction(() => (window as any).hunterApp && document.querySelectorAll('#nav-top a').length > 0);
  await player.locator('.ob-overlay [data-player]').click();
  await player.locator('.ob-overlay [data-ob-mode="scratch"]').click();
  await expect(player.locator('.ob-overlay [data-ob-pane="scratch"]')).toBeVisible();
  await player.fill('.ob-overlay [data-name]', 'Kai Desk');
  await player.fill('.ob-overlay [data-room]', code);
  await player.locator('.ob-overlay [data-go]').click();
  const created = player.locator('.ob-overlay', { has: player.locator('[data-ob-awakened]') });
  await expect(created).toBeVisible();
  await created.locator('[data-obsheet]').click();
  await expect(player.locator('.ob-overlay')).toHaveCount(0);
  await expect.poll(() => player.evaluate(() => hunterApp.api.sync.room())).toBe(code);
  for (let i = 0; i < 4; i++) {
    const win = player.locator('.sys-overlay.show').first();
    if (!(await win.isVisible())) break;
    const id = await win.locator('.sys-window').first().getAttribute('aria-labelledby');
    await win.locator('.sys-actions button.primary, .sys-actions button').first().click();
    if (id) await expect(player.locator(`.sys-overlay.show .sys-window[aria-labelledby="${id}"]`)).toHaveCount(0);
    await player.waitForTimeout(150);
  }
  await expect(gm.locator('#gm-board .gm-card.remote', { hasText: 'Kai Desk' })).toHaveCount(1, { timeout: 20_000 });

  await test.step('1280 Quest +/- buttons measure 34x34px and top-nav STATUS badge shows unspent points', async () => {
    await go(player, 'quests');
    await expect(player.locator('#nav-top a[href="#/status"] [data-nav-badge="pts"]')).toBeVisible();
    const btnBox = (await player.locator('#view-quests [data-oi]').first().boundingBox())!;
    expect(Math.round(btnBox.height), 'desktop Quest + button height >= 34px').toBeGreaterThanOrEqual(34);
    expect(Math.round(btnBox.width), 'desktop Quest + button width >= 34px').toBeGreaterThanOrEqual(34);
  });

  await test.step('1280 Player map fight keeps footer fully visible inside 800px viewport and shows top-nav FIGHT badge on turn', async () => {
    await go(gm, 'combat');
    const combat = gm.locator('#view-combat');
    await combat.locator('[data-hsel]').selectOption({ label: 'Kai Desk (player phone)' });
    await combat.locator('[data-addh]').click();
    await combat.locator('[data-qline]').fill('Cave Rat x1, E, brute');
    await combat.locator('[data-qadd]').click();
    await combat.locator('[data-start]').click();
    await gm.evaluate(() => {
      hunterApp.store.update((d: any) => {
        const f = d.fight;
        const kai = f.rows.find((r: any) => r.name === 'Kai Desk');
        const rat = f.rows.find((r: any) => r.kind === 'monster');
        kai.at = f.now; kai.tie = 0;
        rat.at = f.now + 10; rat.tie = 0;
        f.currentId = kai.id;
      }, 'u4-desk-order');
    });

    await expect(player.locator('#nav-top a[href="#/combat"] [data-nav-badge="turn"]')).toBeVisible({ timeout: 15_000 });
    await go(player, 'combat');
    await expect(player.locator('#view-combat [data-mapbox] .mp-tok')).toHaveCount(2, { timeout: 15_000 });
    const footMetrics = await player.evaluate(() => {
      const foot = document.querySelector('footer.foot')!.getBoundingClientRect();
      return { top: Math.round(foot.top), bottom: Math.round(foot.bottom), vh: window.innerHeight };
    });
    expect(footMetrics.bottom, 'desktop footer sits unclipped inside 800px viewport').toBeLessThanOrEqual(footMetrics.vh);
  });
});
