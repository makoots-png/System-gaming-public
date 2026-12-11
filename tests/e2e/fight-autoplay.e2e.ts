// Browser tests for Lane 4a: consistent GM fight autoplay for NPCs and monsters in a solo fight
// (1 GM phone + 1 player phone + 1 ally NPC companion + 1 monster).
import type { Page } from '@playwright/test';
import { RULES } from '../../src/core/rules.ts';
import { abilityId } from '../../src/core/combat/ability-types.ts';
import { AUTO_PLAY_WORDS, NPC_AUTO_MS } from '../../src/core/combat/policy.ts';
import { tiles } from '../../src/core/combat/space.ts';
import { abilityOf } from '../../src/core/registry/ability-kinds.ts';
import { newNpc } from '../../src/core/registry/npcs.ts';
import {
  test, expect, setupGoblinDenGM, onboardPlayer, createRoom, dismissAll,
  go, fightRow, gateAct, chooseList, PHONE, SMALL_PHONE,
} from './helpers.ts';

const PLAYER = 'Aria Solo';
const ALLY_NPC = 'Tomas Greer';
const STRIKE = abilityOf('strike', { id: abilityId('auto-solo-strike'), name: 'Strike', range: tiles(1) }, RULES);

const combat = (page: Page) => page.locator('#view-combat');
const map = (page: Page) => combat(page).locator('[data-mapbox]');
const lowestDice = (page: Page) => page.evaluate(() =>
  Object.defineProperty(crypto, 'getRandomValues', { configurable: true, value: (a: Uint32Array) => a.fill(0) }));
const pauseClock = async (page: Page) => {
  await page.clock.install();
  await page.clock.pauseAt(Date.now());
};

test('solo fight: GM sets NPC and monster autoplay before fight and switches mid-fight on card and map bar with zero player exposure', async ({ device }) => {
  const gm = (await device('gm-autoplay', { viewport: SMALL_PHONE })).page;
  const player = (await device('player-autoplay', { viewport: PHONE })).page;

  await setupGoblinDenGM(gm);
  await chooseList(gm);

  // Seed one canon ally NPC companion (never a player seat).
  const greer = {
    ...newNpc({ name: ALLY_NPC, rank: 'E', archetype: 'brute', defaultSide: 'party', skill: 5 }),
  };
  await gm.evaluate(npc => hunterApp.store.update((d: any) => {
    d.library.npcs = [npc];
  }, 'test-setup'), greer);

  // One solo player joins the room.
  const code = await createRoom(gm);
  await onboardPlayer(player, PLAYER, code);
  await chooseList(player);
  await expect.poll(() => player.evaluate(() => hunterApp.api.sync.room())).toBe(code);
  await dismissAll(player, 4);
  await go(gm, 'gm');
  await expect(gm.locator('#gm-board .gm-card.remote', { hasText: PLAYER })).toHaveCount(1);

  const sent: string[] = [];
  for (const p of [gm, player]) p.on('request', r => { const b = r.postData(); if (b) sent.push(b); });

  // 1. Pre-fight Start fight dialog shows both switches with defaults preserving today's behavior (NPCs on, monsters off).
  await go(gm, 'gates');
  const gateId = await gm.evaluate(() => hunterApp.store.get().gates[0].id as string);
  await gateAct(gm, gm.locator(`#view-gates .gate[data-id="${gateId}"]`), 'encounter');

  const dlg = gm.locator('[aria-modal="true"]');
  await expect(dlg).toBeVisible();
  const autoBox = dlg.locator('[data-autoplay-pick]');
  await expect(autoBox).toContainText(AUTO_PLAY_WORDS.dialogLegend);
  await expect(autoBox.locator('[data-dlg-auto="npc"][data-auto-val="on"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(autoBox.locator('[data-dlg-auto="monster"][data-auto-val="off"]')).toHaveAttribute('aria-pressed', 'true');

  // Keep only the solo remote player + ally NPC companion.
  const localBoxes = dlg.locator('input[name="hid"]');
  const localCount = await localBoxes.count();
  for (let i = 0; i < localCount; i++) await localBoxes.nth(i).uncheck();
  await dlg.locator('[data-npc-pick] label', { hasText: ALLY_NPC }).locator('input[name="nid"]').check();

  // Set NPC turns -> Play by hand and Monster turns -> Auto-play before starting.
  await autoBox.locator('[data-dlg-auto="npc"][data-auto-val="off"]').tap();
  await autoBox.locator('[data-dlg-auto="monster"][data-auto-val="on"]').tap();
  await expect(autoBox.locator('[data-dlg-auto="npc"][data-auto-val="off"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(autoBox.locator('[data-dlg-auto="monster"][data-auto-val="on"]')).toHaveAttribute('aria-pressed', 'true');

  // Open in setup first so we verify device-only persistence before initiative rolls.
  await dlg.locator('input[name="roll"]').uncheck();
  await dlg.locator('[data-apply]').tap();
  await expect(combat(gm).locator('[data-start]')).toBeVisible();

  const savedPrefs = await gm.evaluate(() => ({
    npc: hunterApp.store.device('npcAuto').read(),
    monster: hunterApp.store.device('monsterAuto').read(),
    inSave: /npcAuto|monsterAuto/.test(JSON.stringify(hunterApp.store.get())),
  }));
  expect(savedPrefs).toEqual({ npc: false, monster: true, inSave: false });
  await expect(combat(gm).locator('[data-npc-auto="off"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(combat(gm).locator('[data-monster-auto="on"]')).toHaveAttribute('aria-pressed', 'true');

  // Start the fight and confirm player phone sees the fight with zero autoplay controls or wire fields.
  await combat(gm).locator('[data-start]').tap();
  await expect(combat(gm).locator('.cmb-row.cur')).toHaveCount(1);
  await expect.poll(() => player.evaluate(() => hunterApp.api.sync.doc('fight') !== null)).toBe(true);
  await go(player, 'combat');
  await expect(combat(player).locator('.tb-row', { hasText: ALLY_NPC })).toBeVisible();

  const playerText = await player.evaluate(() => document.body.innerText);
  expect(playerText).not.toContain(AUTO_PLAY_WORDS.on);
  expect(playerText).not.toContain(AUTO_PLAY_WORDS.off);
  expect(playerText).not.toContain(AUTO_PLAY_WORDS.groupLabel.npc);
  expect(playerText).not.toContain(AUTO_PLAY_WORDS.groupLabel.monster);
  expect(sent.filter(b => /npcAuto|monsterAuto/i.test(b))).toEqual([]);

  // 2. Deterministic 3-row fight (Greer -> Monster -> Aria) to prove both modes for NPCs and for monsters.
  await pauseClock(gm);
  await lowestDice(gm);
  const monsterName = await gm.evaluate(([pName, aName, strike]) => {
    let monName = '';
    hunterApp.store.update((d: any) => {
      const f = d.fight;
      const aria = f.rows.find((r: any) => r.name === pName);
      const ally = f.rows.find((r: any) => r.name === aName);
      const mon = f.rows.find((r: any) => r.kind === 'monster');
      monName = mon.name;
      for (const r of [aria, ally, mon]) {
        r.life = { at: 'up', hp: r.sheet.hpMax };
        r.statuses = [];
        r.readyAt = {};
        r.channel = null;
        r.shield = null;
      }
      ally.abilities = [strike];
      mon.abilities = [strike];
      ally.place = { x: 4, y: 4 }; ally.at = f.now; ally.tie = 0;
      mon.place = { x: 4, y: 5 }; mon.at = f.now + 10; mon.tie = 0;
      aria.place = { x: 4, y: 1 }; aria.at = f.now + 20; aria.tie = 0;
      f.rows = [aria, ally, mon];
      f.phase = 'running';
      f.dodge = null;
      f.turnMoved = 0;
      f.currentId = ally.id;
      f.log = [];
    }, 'test-setup');
    return monName;
  }, [PLAYER, ALLY_NPC, STRIKE] as const);

  const allyId = (await fightRow(gm, ALLY_NPC)).id;
  const monId = (await fightRow(gm, monsterName)).id;
  const ariaId = (await fightRow(gm, PLAYER)).id;
  const monHp0 = (await fightRow(gm, monsterName)).hp;
  const allyHp0 = (await fightRow(gm, ALLY_NPC)).hp;

  // 2a. NPC Play by hand (off from dialog): stays on Greer past NPC_AUTO_MS.
  await gm.clock.runFor(NPC_AUTO_MS * 2);
  expect(await gm.evaluate(() => ({ cur: hunterApp.store.get().fight.currentId, log: hunterApp.store.get().fight.log.length })))
    .toEqual({ cur: allyId, log: 0 });

  // Active NPC card shows Auto turn and inline NPC turns switch at 360 px with >= 44 px targets.
  const npcCard = combat(gm).locator('.cmb-card.turn');
  await expect(npcCard.locator('[data-auto]')).toHaveText(AUTO_PLAY_WORDS.step);
  const cardNpcOn = npcCard.locator('[data-card-auto="npc"][data-auto-val="on"]');
  const cardNpcOff = npcCard.locator('[data-card-auto="npc"][data-auto-val="off"]');
  await expect(cardNpcOff).toHaveAttribute('aria-pressed', 'true');
  expect((await cardNpcOn.boundingBox())!.height, 'card NPC Auto-play >= 44 px').toBeGreaterThanOrEqual(44);
  expect(await gm.evaluate(() => document.scrollingElement!.scrollWidth <= innerWidth), 'no sideways scroll on card at 360 px').toBe(true);

  // 2b. Switch NPC turns to Auto-play right on Greer's card -> an open GM modal blocks re-arming across sync:docs,
  // and closing the modal resumes the timer so Greer attacks automatically.
  await cardNpcOn.tap();
  await combat(gm).locator('[data-end]').tap();
  await gm.clock.runFor(50);
  const summary = gm.locator('.sys-overlay.show', { hasText: 'Fight over' });
  await expect(summary).toBeVisible();
  await gm.evaluate(() => hunterApp.emit('sync:docs', { docs: {} }));
  await gm.clock.runFor(NPC_AUTO_MS * 2);
  expect(await gm.evaluate(() => ({ cur: hunterApp.store.get().fight.currentId, log: hunterApp.store.get().fight.log.length })))
    .toEqual({ cur: allyId, log: 0 });
  expect((await fightRow(gm, monsterName)).hp, 'NPC stayed paused behind open modal after sync:docs').toBe(monHp0);
  await summary.locator('.sys-actions button', { hasText: 'Keep fighting' }).tap();
  await gm.clock.runFor(50);
  await expect(summary).toHaveCount(0);
  await gm.clock.runFor(NPC_AUTO_MS);
  expect((await fightRow(gm, monsterName)).hp, 'NPC auto-play damaged monster').toBeLessThan(monHp0);
  expect(await gm.evaluate(() => hunterApp.store.get().fight.currentId as string)).toBe(monId);

  // 2c. Monster Auto-play is ON from dialog -> timer is armed now; switching to Play by hand mid-countdown cancels it!
  const half = Math.floor(NPC_AUTO_MS / 2);
  await gm.clock.runFor(half);
  expect(await gm.evaluate(() => hunterApp.store.get().fight.currentId as string)).toBe(monId);
  const monCard = combat(gm).locator('.cmb-card.turn');
  await expect(monCard.locator('[data-card-auto="monster"][data-auto-val="on"]')).toHaveAttribute('aria-pressed', 'true');
  await monCard.locator('[data-card-auto="monster"][data-auto-val="off"]').tap();
  await gm.clock.runFor(NPC_AUTO_MS * 2);
  expect(await gm.evaluate(() => hunterApp.store.get().fight.currentId as string)).toBe(monId);
  expect((await fightRow(gm, ALLY_NPC)).hp, 'monster stayed paused after Play by hand').toBe(allyHp0);

  // 2d. Switch to Map view -> the top bar keeps only Auto turn (the switches live on the card, in Fight tools and in
  // Start fight, so the bar stays one row and the map keeps its frame) and the hotbar stays above the bottom nav.
  await combat(gm).locator('[data-fview="map"]').tap();
  await gm.clock.runFor(50);
  const barAuto = combat(gm).locator('[data-bar] [data-auto]');
  await expect(barAuto).toHaveText(AUTO_PLAY_WORDS.step);
  await expect(combat(gm).locator('[data-bar-auto]')).toHaveCount(0);
  expect(await gm.evaluate(() => document.scrollingElement!.scrollWidth <= innerWidth), 'no sideways scroll in Map view at 360 px').toBe(true);
  const nav = (await gm.locator('.nav-bottom').boundingBox())!;
  const hot = (await map(gm).locator('[data-hot]').boundingBox())!;
  expect(hot.y + hot.height, 'hotbar stays above bottom nav').toBeLessThanOrEqual(nav.y);

  // 2e. Switch Monster turns back to Auto-play from Fight tools in Map view -> monster acts automatically and hands off to Aria.
  await combat(gm).locator('[data-tools-open]').tap();
  await gm.clock.runFor(50);
  const toolsMonOn = combat(gm).locator('[data-monster-auto="on"]');
  expect((await toolsMonOn.boundingBox())!.height, 'Fight tools Monster Auto-play >= 44 px').toBeGreaterThanOrEqual(44);
  await toolsMonOn.tap();
  await gm.clock.runFor(NPC_AUTO_MS + 50);
  expect((await fightRow(gm, ALLY_NPC)).hp, 'monster auto-play damaged NPC').toBeLessThan(allyHp0);
  expect(await gm.evaluate(() => hunterApp.store.get().fight.currentId as string)).toBe(ariaId);

  // 2f. Stops on the solo human player's turn even with both NPC and Monster autoplay ON.
  const logAtPlayer = await gm.evaluate(() => hunterApp.store.get().fight.log.length as number);
  await gm.clock.runFor(NPC_AUTO_MS * 2);
  expect(await gm.evaluate(() => ({ cur: hunterApp.store.get().fight.currentId, log: hunterApp.store.get().fight.log.length })))
    .toEqual({ cur: ariaId, log: logAtPlayer });
});
