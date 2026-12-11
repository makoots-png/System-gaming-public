// tutorial-gate.e2e.ts: Unit U6 browser tests for the 3-beat Practice Gate UI, 5x4 Wesnoth mini-arena,
// idle Fight warmup card, ? Quick start replay, skip on every beat, GM rule toggle, real-fight auto-close,
// reduced motion, and once-per-hunter reward guard at 360px phone and 1280px desktop.
import type { Locator } from '@playwright/test';
import {
  LAPTOP,
  ROOM_CODE,
  SMALL_PHONE,
  expect,
  go,
  onboardPlayer,
  openApp,
  test,
  type Page,
} from './helpers.ts';
import { PRACTICE_GATE_REWARD, PRACTICE_GRID, TUTORIAL_WORDS } from '../../src/core/tutorial-gate.ts';

const OB = '.ob-overlay';

async function createGmRoom(page: Page, mouse: boolean): Promise<string> {
  const tap = (loc: Locator) => (mouse ? loc.click() : loc.tap());
  await openApp(page);
  await tap(page.locator(`${OB} [data-gm]`));
  await tap(page.locator(`${OB} [data-obcreate]`));
  await expect(page.locator('#view-room [data-roomcode]')).toHaveText(ROOM_CODE);
  const code = ((await page.locator('#view-room [data-roomcode]').textContent()) ?? '').replace(/\s+/g, '').trim();
  return code;
}

for (const cfg of [
  { label: '360 phone', viewport: SMALL_PHONE, mouse: false },
  { label: '1280 desktop', viewport: LAPTOP, mouse: true },
]) {
  test(`Awakening -> 3-beat Practice Gate -> exact one-time reward + GM arrival chip (${cfg.label})`, async ({ device }) => {
    const devOpts = { viewport: cfg.viewport, mouse: cfg.mouse };
    const tap = (loc: Locator) => (cfg.mouse ? loc.click() : loc.tap());

    const gm = (await device(`gm-${cfg.label}`, devOpts)).page;
    const code = await createGmRoom(gm, cfg.mouse);

    const player = (await device(`player-${cfg.label}`, devOpts)).page;
    await openApp(player, `/?room=${code}`);
    await expect(player.locator(`${OB} [data-tpl="fighter"]`)).toBeVisible();
    await player.fill(`${OB} [data-name]`, 'Sera');
    await tap(player.locator(`${OB} [data-go]`));

    // Awakening card shows Practice Gate CTA alongside Open my sheet
    const awake = player.locator(OB, { has: player.locator('[data-ob-awakened]') });
    await expect(awake).toBeVisible();
    await expect(awake.locator('[data-ob-practice]')).toHaveText(TUTORIAL_WORDS.offerCta);
    await expect(awake).toContainText(TUTORIAL_WORDS.offerReward);

    const before = await player.evaluate(() => {
      const h = hunterApp.store.active();
      const pots = h.items.filter((i: any) => i.defId === 'b:health-potion-e').reduce((n: number, i: any) => n + (i.qty ?? 1), 0);
      return { gold: h.gold, xp: h.xp, pots, titles: h.titles.length };
    });

    // Tap Enter Practice Gate -> Beat 1 coach bar + real highlighted stat button on Status
    await tap(awake.locator('[data-ob-practice]'));
    await expect(player.locator(OB)).toHaveCount(0);
    await expect(player.locator('[data-tg-coach]')).toBeVisible();
    await expect(player.locator('#view-status .stat[data-k="str"] .s-roll.tg-hl')).toBeVisible();
    expect(await player.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

    // Beat 1: tap the REAL highlighted STR check button on the Status sheet
    await tap(player.locator('#view-status .stat[data-k="str"] .s-roll.tg-hl'));

    // Beat 2: 5x4 Wesnoth mini-arena opens
    const win = player.locator('.tg-overlay .tg-win');
    await expect(win).toHaveAttribute('data-tg-beat', 'strike');
    await expect(win.locator('[data-tg-arena] .tg-cell')).toHaveCount(PRACTICE_GRID.w * PRACTICE_GRID.h);
    await expect(win.locator('[data-tg-cell="hunter"]')).toBeVisible();
    await expect(win.locator('[data-tg-cell="goblin"]')).toBeVisible();
    await expect(win.locator('[data-tg-skip]')).toBeVisible();
    expect(await player.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

    // Beat 2 strike -> Beat 3 heal (or claim if one-shot)
    await tap(win.locator('[data-tg-act]').first());
    const beatAfterStrike = await win.getAttribute('data-tg-beat');
    if (beatAfterStrike === 'heal') {
      await expect(win.locator('[data-tg-heal="potion"]')).toBeVisible();
      await tap(win.locator('[data-tg-heal="potion"]'));
      await expect(win.locator('[data-tg-act]').first()).toBeVisible();
      await tap(win.locator('[data-tg-act]').first());
    }

    // Claim screen -> tap Claim reward
    await expect(win).toHaveAttribute('data-tg-beat', 'claim');
    await expect(win.locator('[data-tg-reward]')).toContainText(TUTORIAL_WORDS.rewardSummary);
    await tap(win.locator('[data-tg-claim]'));
    await expect(player.locator('.tg-overlay')).toHaveCount(0);

    // Verify exact one-time reward and untouched save.fight
    const after = await player.evaluate(() => {
      const s = hunterApp.store.get();
      const h = hunterApp.store.active();
      const pots = h.items.filter((i: any) => i.defId === 'b:health-potion-e').reduce((n: number, i: any) => n + (i.qty ?? 1), 0);
      return {
        gold: h.gold,
        xp: h.xp,
        pots,
        tutorial: h.tutorial,
        hasTitle: h.titles.some((t: any) => t.name === 'Gate-Tested' && Object.keys(t.bonus || {}).length === 0),
        fight: s.fight,
        canStartAgain: hunterApp.api.tutorialGate.available(),
      };
    });
    expect(after.gold - before.gold).toBe(PRACTICE_GATE_REWARD.gold);
    expect(after.pots - before.pots).toBe(1);
    expect(after.xp).toBe(before.xp);
    expect(after.tutorial).toBe('done');
    expect(after.hasTitle).toBe(true);
    expect(after.fight).toBeNull();
    expect(after.canStartAgain).toBe(false);

    // Reload: Practice Gate stays done and offers do not return on Status or Fight
    await player.reload({ waitUntil: 'networkidle' });
    await expect(player.locator('#view-status')).toBeVisible();
    await expect(player.locator('[data-tg-offer]')).toHaveCount(0);
    await go(player, 'combat');
    await expect(player.locator('[data-tg-warmup]')).toHaveCount(0);

    // GM arrival lobby reflects Practice done status chip
    await expect(gm.locator('#view-room [data-arrival]', { hasText: 'Sera' })).toContainText('Practice done', { timeout: 20_000 });
  });
}

test('skip on every beat pays zero reward, while idle Fight warmup and ? Quick start allow one replay', async ({ device }) => {
  const player = (await device('skipper', { viewport: SMALL_PHONE })).page;
  await onboardPlayer(player, 'Ryn', '', { mode: 'template', template: 'assassin' });

  // Non-blocking Status offer banner is visible on arrival
  const offer = player.locator('#view-status [data-tg-offer]');
  await expect(offer).toBeVisible();

  // Start -> Skip on Beat 1 (coach bar)
  await offer.locator('[data-tg-start]').tap();
  await expect(player.locator('[data-tg-coach]')).toBeVisible();
  await player.locator('[data-tg-coach] [data-tg-skip]').tap();
  await expect(player.locator('[data-tg-coach]')).toHaveCount(0);
  await expect(offer).toHaveCount(0);
  await expect.poll(() => player.evaluate(() => hunterApp.store.active().tutorial)).toBe('skipped');
  expect(await player.evaluate(() => hunterApp.store.active().gold)).toBe(0);

  // Idle Fight tab shows the warmup card
  await go(player, 'combat');
  const warmup = player.locator('#view-combat [data-tg-warmup]');
  await expect(warmup).toBeVisible();

  // Re-enter from Fight warmup -> Beat 1 via coach Roll button -> Skip on Beat 2
  await warmup.locator('[data-tg-start]').tap();
  await expect(player.locator('[data-tg-coach] [data-tg-roll]')).toBeVisible();
  await player.locator('[data-tg-coach] [data-tg-roll]').tap();
  const win = player.locator('.tg-overlay .tg-win');
  await expect(win).toHaveAttribute('data-tg-beat', 'strike');
  await win.locator('[data-tg-skip]').tap();
  await expect(player.locator('.tg-overlay')).toHaveCount(0);
  expect(await player.evaluate(() => hunterApp.store.active().gold)).toBe(0);

  // Re-enter from ? Quick start -> Skip on Beat 3 -> still zero reward
  await player.evaluate(() => hunterApp.api.onboard.quickstart());
  const qsBtn = player.locator(`${OB} [data-quickstart-practice]`);
  await expect(qsBtn).toBeVisible();
  await qsBtn.tap();
  await expect(player.locator('[data-tg-coach] [data-tg-roll]')).toBeVisible();
  await player.locator('[data-tg-coach] [data-tg-roll]').tap();
  await expect(win).toHaveAttribute('data-tg-beat', 'strike');
  await win.locator('[data-tg-act]').first().tap();
  const afterBeat2 = await win.getAttribute('data-tg-beat');
  expect(['heal', 'claim']).toContain(afterBeat2);
  await win.locator('[data-tg-skip]').tap();
  await expect(player.locator('.tg-overlay')).toHaveCount(0);
  expect(await player.evaluate(() => ({
    gold: hunterApp.store.active().gold,
    tutorial: hunterApp.store.active().tutorial,
    fight: hunterApp.store.get().fight,
  }))).toEqual({ gold: 0, tutorial: 'skipped', fight: null });
});

test('role-aware coaching: Tanker casts Shield Wall on Beat 2 and Healer casts Mending Aura on Beat 3', async ({ device }) => {
  await test.step('Tanker shields first and blocks the goblin counterhit', async () => {
    const p = (await device('tanker', { viewport: SMALL_PHONE })).page;
    await onboardPlayer(p, 'Bram', '', { mode: 'template', template: 'tanker' });
    await p.locator('#view-status [data-tg-offer] [data-tg-start]').tap();
    await p.locator('[data-tg-coach] [data-tg-roll]').tap();
    const win = p.locator('.tg-overlay .tg-win');
    await expect(win).toHaveAttribute('data-tg-beat', 'strike');
    await expect(win.locator('[data-tg-prompt]')).toHaveText(TUTORIAL_WORDS.step2TankShield);
    await win.locator('[data-tg-act]', { hasText: 'Cast Shield Wall' }).tap();
    await expect(win.locator('[data-tg-shield]')).toBeVisible();
    await win.locator('[data-tg-act]').first().tap();
    await expect(win).toHaveAttribute('data-tg-beat', 'heal');
    await expect(win.locator('[data-tg-log]')).toContainText(/shield absorbed/i);
    await win.locator('[data-tg-skip]').tap();
  });

  await test.step('Healer casts Mending Aura on Beat 3 and claims once', async () => {
    const p = (await device('healer', { viewport: SMALL_PHONE })).page;
    await onboardPlayer(p, 'Lina', '', { mode: 'template', template: 'healer' });
    await p.locator('#view-status [data-tg-offer] [data-tg-start]').tap();
    await p.locator('[data-tg-coach] [data-tg-roll]').tap();
    const win = p.locator('.tg-overlay .tg-win');
    await win.locator('[data-tg-act]').first().tap();
    await expect(win).toHaveAttribute('data-tg-beat', 'heal');
    await expect(win.locator('[data-tg-heal="skill"]')).toContainText('Cast Mending Aura');
    await win.locator('[data-tg-heal="skill"]').tap();
    await expect(win.locator('[data-tg-log]')).toContainText('Mending Aura');
    await win.locator('[data-tg-act]').first().tap();
    await expect(win).toHaveAttribute('data-tg-beat', 'claim');
    await win.locator('[data-tg-claim]').tap();
    await expect(p.locator('.tg-overlay')).toHaveCount(0);
    await expect.poll(() => p.evaluate(() => hunterApp.store.active().tutorial)).toBe('done');
  });
});

test('RULES.tutorial.on off hides all Practice Gate entry points, real GM fight auto-closes it, and reduced motion completes cleanly', async ({ device }) => {
  const gm = (await device('gm-ctrl', { viewport: SMALL_PHONE })).page;
  const code = await createGmRoom(gm, false);

  await test.step('GM turns Practice Gate off via Room link to House rules: Awakening, Status, Fight, and ? Quick start hide all entry points', async () => {
    const chip = gm.locator('#view-room [data-rmtutorial] [data-hr-chip="tutorial.on"]');
    await expect(chip).toHaveAttribute('data-hr-state', 'on');
    await chip.locator('[data-hr-sw-go="tutorial.on"]').tap();
    await expect(gm.locator('#view-house-rules')).toBeVisible();
    const swOff = gm.locator('#view-house-rules [data-hr-sw-set="tutorial.on"][data-hr-sw-val="off"]');
    await swOff.tap();
    await expect(swOff).toHaveAttribute('aria-pressed', 'true');

    const pOff = (await device('player-off', { viewport: SMALL_PHONE })).page;
    await openApp(pOff, `/?room=${code}`);
    await pOff.fill(`${OB} [data-name]`, 'NoTut');
    await pOff.locator(`${OB} [data-go]`).tap();
    const awake = pOff.locator(OB, { has: pOff.locator('[data-ob-awakened]') });
    await expect(awake).toBeVisible();
    await expect(awake.locator('[data-obsheet]')).toBeVisible();
    await awake.locator('[data-obsheet]').tap();
    // Wait for room rules doc to land so RULES.tutorial.on is false on the player phone
    await expect.poll(() => pOff.evaluate(() => hunterApp.rules().tutorial.on), { timeout: 20_000 }).toBe(false);
    await expect(pOff.locator('[data-tg-offer]')).toHaveCount(0);
    await go(pOff, 'combat');
    await expect(pOff.locator('#view-combat [data-idle]')).toHaveText('The GM is not running a fight.');
    await expect(pOff.locator('[data-tg-warmup]')).toHaveCount(0);
    await pOff.evaluate(() => hunterApp.api.onboard.quickstart());
    await expect(pOff.locator(`${OB} [data-quickstart-practice]`)).toHaveCount(0);
    await pOff.locator(`${OB} [data-ok]`).tap();
  });

  await test.step('real GM fight auto-closes an in-progress Practice Gate and leaks nothing GM-only', async () => {
    const swOn = gm.locator('#view-house-rules [data-hr-sw-set="tutorial.on"][data-hr-sw-val="on"]');
    await swOn.tap();
    await expect(swOn).toHaveAttribute('aria-pressed', 'true');

    const pLive = (await device('player-live', { viewport: SMALL_PHONE })).page;
    await pLive.emulateMedia({ reducedMotion: 'reduce' });
    await onboardPlayer(pLive, 'Kael', code, { mode: 'template', template: 'ranger' });
    await expect.poll(() => pLive.evaluate(() => hunterApp.api.sync.room())).toBe(code);

    // Room player's idle Fight tab preserves [data-idle] alongside the Practice Gate warmup card
    await go(pLive, 'combat');
    await expect(pLive.locator('#view-combat [data-idle]')).toHaveText('The GM is not running a fight.');
    await expect(pLive.locator('#view-combat [data-tg-warmup]')).toBeVisible();

    // Open Practice Gate into Beat 2 under reduced motion
    await pLive.locator('#view-combat [data-tg-warmup] [data-tg-start]').tap();
    await pLive.locator('[data-tg-coach] [data-tg-roll]').tap();
    await expect(pLive.locator('.tg-overlay .tg-win')).toHaveAttribute('data-tg-beat', 'strike');
    // Under reduced motion, sprite strip runs zero CSS/WAAPI animation loops
    expect(await pLive.evaluate(() => {
      const strip = document.querySelector('[data-tg-fig]');
      return strip ? strip.getAnimations().length : 0;
    })).toBe(0);

    // GM starts a real fight with Kael on #/combat -> player's Practice Gate auto-closes with zero save.fight
    await go(gm, 'combat');
    const combat = gm.locator('#view-combat');
    await expect(combat.locator('[data-hsel] option', { hasText: 'Kael (player phone)' })).toHaveCount(1, { timeout: 20_000 });
    await combat.locator('[data-hsel]').selectOption({ label: 'Kael (player phone)' });
    await combat.locator('[data-addh]').tap();
    await combat.locator('[data-qline]').fill('Cave Rat x1, E, brute');
    await combat.locator('[data-qadd]').tap();
    await combat.locator('[data-start]').tap();

    // Practice Gate closes automatically on player phone as the GM fight doc arrives
    await expect(pLive.locator('.tg-overlay')).toHaveCount(0, { timeout: 20_000 });
    expect(await pLive.evaluate(() => ({
      fight: hunterApp.store.get().fight,
      tutorial: hunterApp.store.active().tutorial,
      gmTabs: document.querySelectorAll('#nav-top a[href="#/gm"], #nav-bot a[href="#/gm"]').length,
    }))).toEqual({ fight: null, tutorial: 'new', gmTabs: 0 });
  });
});

test('skipped-then-dead or collapsed hunter sees no Practice Gate entry on Status, Fight tab, or ? Quick start', async ({ device }) => {
  const player = (await device('dead-skipper', { viewport: SMALL_PHONE })).page;
  await onboardPlayer(player, 'Vex', '', { mode: 'template', template: 'fighter' });

  // Skip Practice Gate on Status offer
  await player.locator('#view-status [data-tg-offer] [data-tg-skip]').tap();
  await expect.poll(() => player.evaluate(() => hunterApp.store.active().tutorial)).toBe('skipped');

  // While alive, skipped hunter sees Fight warmup and ? Quick start replay
  await go(player, 'combat');
  await expect(player.locator('#view-combat [data-tg-warmup]')).toBeVisible();
  await player.evaluate(() => hunterApp.api.onboard.quickstart());
  await expect(player.locator(`${OB} [data-quickstart-practice]`)).toBeVisible();
  await player.locator(`${OB} [data-ok]`).tap();

  // Hunter dies -> Practice Gate disappears from Status, Fight tab, and ? Quick start, and start() refuses
  await player.evaluate(() => hunterApp.store.update((d: any) => {
    const h = d.hunters.find((x: any) => x.id === d.settings.activeHunterId) ?? d.hunters[0];
    h.life = { at: 'dead' };
  }, 'test-dead'));
  expect(await player.evaluate(() => ({
    avail: hunterApp.api.tutorialGate.available(),
    started: hunterApp.api.tutorialGate.start(),
  }))).toEqual({ avail: false, started: false });
  await expect(player.locator('#view-combat [data-tg-warmup]')).toHaveCount(0);
  await go(player, 'status');
  await expect(player.locator('#view-status [data-tg-offer]')).toHaveCount(0);
  await player.evaluate(() => hunterApp.api.onboard.quickstart());
  await expect(player.locator(`${OB} [data-quickstart-practice]`)).toHaveCount(0);
  await player.locator(`${OB} [data-ok]`).tap();

  // Collapsed hunter is also refused and hidden everywhere
  await player.evaluate(() => hunterApp.store.update((d: any) => {
    const h = d.hunters.find((x: any) => x.id === d.settings.activeHunterId) ?? d.hunters[0];
    h.life = { at: 'up', hp: 10 };
    h.collapsed = true;
  }, 'test-collapsed'));
  expect(await player.evaluate(() => hunterApp.api.tutorialGate.available())).toBe(false);
  await go(player, 'combat');
  await expect(player.locator('#view-combat [data-tg-warmup]')).toHaveCount(0);

  // Recovered hunter sees Fight warmup again
  await player.evaluate(() => hunterApp.store.update((d: any) => {
    const h = d.hunters.find((x: any) => x.id === d.settings.activeHunterId) ?? d.hunters[0];
    h.collapsed = false;
  }, 'test-recover'));
  await expect(player.locator('#view-combat [data-tg-warmup]')).toBeVisible();
});

test('Practice Gate uses fightHold/gmHolds: heard GM vitals closes it before fight doc lands, and a second hunter outside a local fight still claims and refills', async ({ device }) => {
  await test.step('GM fight vitals heard before fight doc arrives hides and auto-closes Practice Gate', async () => {
    const gm = (await device('gm-heard', { viewport: SMALL_PHONE })).page;
    const code = await createGmRoom(gm, false);
    const p = (await device('pl-heard', { viewport: SMALL_PHONE })).page;
    await onboardPlayer(p, 'Nora', code, { mode: 'template', template: 'assassin' });
    await expect.poll(() => p.evaluate(() => hunterApp.api.sync.room())).toBe(code);

    // Open Practice Gate into Beat 1 coach
    await p.locator('#view-status [data-tg-offer] [data-tg-start]').tap();
    await expect(p.locator('[data-tg-coach]')).toBeVisible();
    expect(await p.evaluate(() => hunterApp.api.sync.doc('fight'))).toBeNull();

    // GM fight vitals heard before the fight doc lands -> fightHold/gmHolds holds Nora
    await p.evaluate(roomCode => {
      const h = hunterApp.store.active();
      const key = hunterApp.api.sync.myKey(h.id);
      hunterApp.store.update((d: any) => {
        d.settings.sync.heard = { room: roomCode, key, fight: 'f-early-vitals', at: new Date().toISOString() };
      }, 'test-heard');
    }, code);

    await expect(p.locator('[data-tg-coach]')).toHaveCount(0);
    expect(await p.evaluate(() => ({
      doc: hunterApp.api.sync.doc('fight'),
      avail: hunterApp.api.tutorialGate.available(),
      started: hunterApp.api.tutorialGate.start(),
    }))).toEqual({ doc: null, avail: false, started: false });
    await go(p, 'combat');
    await expect(p.locator('#view-combat [data-tg-warmup]')).toHaveCount(0);
    await p.evaluate(() => hunterApp.api.onboard.quickstart());
    await expect(p.locator(`${OB} [data-quickstart-practice]`)).toHaveCount(0);
    await p.locator(`${OB} [data-ok]`).tap();
  });

  await test.step('second hunter not in local fight claims Practice Gate and gets full vitals refill', async () => {
    const p = (await device('two-hunters', { viewport: SMALL_PHONE })).page;
    await onboardPlayer(p, 'First', '', { mode: 'template', template: 'fighter' });

    // Create a second hunter (injured) and add ONLY First to a local fight via the Fight view
    const ids = await p.evaluate(() => {
      const first = hunterApp.store.active();
      const secondId = hunterApp.store.id('h');
      hunterApp.store.update((d: any) => {
        const second = structuredClone(d.hunters.find((x: any) => x.id === first.id));
        second.id = secondId;
        second.name = 'Second';
        second.tutorial = 'new';
        second.gold = 0;
        second.life = { at: 'up', hp: 10 };
        second.mana = 2;
        second.fatigue = 20;
        d.hunters.push(second);
      }, 'test-injure-second');
      return { firstId: first.id, secondId };
    });
    await go(p, 'combat');
    await p.locator('#view-combat [data-hsel]').selectOption(ids.firstId);
    await p.locator('#view-combat [data-addh]').tap();
    await expect.poll(() => p.evaluate(() => Boolean(hunterApp.store.get().fight))).toBe(true);

    // First is held by the local fight -> cannot run Practice Gate
    expect(await p.evaluate(() => hunterApp.api.tutorialGate.available())).toBe(false);

    // Switch to Second (NOT in the local fight) -> can run, claim, and receive vitals refill
    await p.evaluate(secondId => hunterApp.store.update((d: any) => { d.settings.activeHunterId = secondId; }, 'test-switch'), ids.secondId);
    expect(await p.evaluate(() => hunterApp.api.tutorialGate.available())).toBe(true);
    expect(await p.evaluate(() => hunterApp.api.tutorialGate.start())).toBe(true);
    await p.locator('[data-tg-coach] [data-tg-roll]').tap();
    const win = p.locator('.tg-overlay .tg-win');
    await expect(win).toHaveAttribute('data-tg-beat', 'strike');
    await win.locator('[data-tg-act]').first().tap();
    const beat = await win.getAttribute('data-tg-beat');
    if (beat === 'heal') {
      await win.locator('[data-tg-heal="potion"]').tap();
      await win.locator('[data-tg-act]').first().tap();
    }
    await expect(win).toHaveAttribute('data-tg-beat', 'claim');
    await win.locator('[data-tg-claim]').tap();
    await expect(p.locator('.tg-overlay')).toHaveCount(0);

    const after = await p.evaluate(secondId => {
      const h = hunterApp.store.hunter(secondId);
      const sh = hunterApp.api.hunter.sheet(h).sheet;
      return { tutorial: h.tutorial, gold: h.gold, hp: h.life.hp, hpMax: sh.hpMax, mana: h.mana, manaMax: sh.manaMax, fatigue: h.fatigue };
    }, ids.secondId);
    expect(after).toEqual({ tutorial: 'done', gold: 35, hp: after.hpMax, hpMax: after.hpMax, mana: after.manaMax, manaMax: after.manaMax, fatigue: 0 });
  });
});
