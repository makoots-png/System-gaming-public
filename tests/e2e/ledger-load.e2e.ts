// Browser proof tests for Lane 6b: one-action Ledger load (fresh room + already-started room),
// wave-tagged ally NPCs on Tidewall Cannery Gate's roster, Edit party prefill from waveRoster, and one-tap start.
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import {
  PHONE,
  SMALL_PHONE,
  chooseList,
  createRoom,
  dismissAll,
  expect,
  fightRow,
  go,
  onboardPlayer,
  openApp,
  tapIfShown,
  test,
} from './helpers.ts';
import { RULES } from '../../src/core/rules.ts';
import { abilityId } from '../../src/core/combat/ability-types.ts';
import { NPC_AUTO_MS } from '../../src/core/combat/policy.ts';
import { tiles } from '../../src/core/combat/space.ts';
import { abilityOf } from '../../src/core/registry/ability-kinds.ts';
import { LEDGER_WORDS } from '../../src/core/ledger-copy.ts';
import { LEDGER_LOAD_WORDS } from '../../src/core/ledger-load.ts';
import { STRIP_WORDS } from '../../src/core/ledger-strip.ts';
import { LEDGER_NPC_NAMES, STARTER_GATE } from '../../src/core/starter.ts';

const SHOTS_DIR = process.env.LEDGER_LOAD_SHOTS || '.lead-scratch/ledger-load';
const PLAYER = 'Aria';
const STRIKE = abilityOf('strike', { id: abilityId('l6b-proof-strike'), name: 'Strike', range: tiles(1) }, RULES);

async function onboardBlankGM(page: Page): Promise<void> {
  await openApp(page, '/');
  for (const step of ['[data-yes]', '[data-gm]', '[data-blank]']) await tapIfShown(page, `.ob-overlay ${step}`);
  const ready = page.locator('.ob-overlay', { has: page.locator('h2', { hasText: 'Campaign ready' }) });
  await expect(ready).toBeVisible();
  await ready.locator('[data-oblater]').tap();
  await expect(page.locator('.ob-overlay')).toHaveCount(0);
  await dismissAll(page);
}

async function openGmSection(page: Page, id: string): Promise<void> {
  await go(page, 'gm');
  const tog = page.locator(`[data-tog="${id}"]`);
  await expect(tog).toBeVisible({ timeout: 15_000 });
  if ((await tog.getAttribute('aria-expanded')) !== 'true') await tog.tap();
}

const lowestDice = (page: Page) => page.evaluate(() =>
  Object.defineProperty(crypto, 'getRandomValues', { configurable: true, value: (a: Uint32Array) => a.fill(0) }));

test('fresh room + 1 player phone: GM starts The Ledger in one action, gate wave roster and NPCs load, Edit party reflects waveRoster, and one tap starts Fight 1 with autoplay', async ({ device }) => {
  test.setTimeout(120_000);
  await mkdir(SHOTS_DIR, { recursive: true });

  const gm = (await device('gm-load-fresh', { viewport: SMALL_PHONE, blockServiceWorker: true })).page;
  const player = (await device('aria-load-fresh', { viewport: PHONE, blockServiceWorker: true })).page;

  // Blank GM: no Load starter campaign, no sample hunters, no Tidewall gate, no NPCs yet.
  await onboardBlankGM(gm);
  const code = await createRoom(gm);
  await onboardPlayer(player, PLAYER, code);
  await dismissAll(player, 4);

  // Open GM Ledger strip: Ready seats shows Aria, no Load starter campaign button on the Ledger path.
  await openGmSection(gm, 'ledger');
  await expect(gm.locator('#gm-ledger [data-ldg-ready-seats]')).toHaveText(`Ready seats: ${PLAYER}.`, { timeout: 20_000 });
  await expect(gm.locator('#gm-ledger [data-gmstarter]')).toHaveCount(0);

  // One action: Start The Ledger loads Tidewall Cannery Gate with its wave NPC roster, 4 canon NPCs, and both staged fights.
  await gm.locator('#gm-ledger [data-ldg-start]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-staged-fights]')).toBeVisible({ timeout: 15_000 });
  await expect(gm.locator('#gm-ledger [data-ldg-npcs-ready]')).toHaveText(LEDGER_LOAD_WORDS.npcsReadyChip(4));
  await expect(gm.locator('#gm-ledger [data-ldg-fight="1"]')).toContainText(LEDGER_LOAD_WORDS.fightTitle(1));
  await expect(gm.locator('#gm-ledger [data-ldg-fight="1"]')).toContainText('Tomas Greer, Mara Vance');
  await expect(gm.locator('#gm-ledger [data-ldg-fight="2"]')).toContainText(LEDGER_LOAD_WORDS.fightTitle(2));
  await expect(gm.locator('#gm-ledger [data-ldg-fight="2"]')).toContainText('Jin-ho Park, Sera Lin');

  const loadedState = await gm.evaluate(() => {
    const s = hunterApp.store.get();
    const g = s.gates[0];
    const nameOf = (id: string) => s.library.npcs.find((n: { id: string; name: string }) => n.id === id)?.name ?? null;
    return {
      hunters: s.hunters.map((h: { name: string }) => h.name),
      npcs: s.library.npcs.map((n: { name: string }) => n.name),
      gates: s.gates.map((x: { name: string }) => x.name),
      gateWave1Npcs: (g?.npcs ?? []).filter((x: { wave?: number; side: string }) => x.wave === 1 && x.side === 'party').map((x: { npcId: string }) => nameOf(x.npcId)),
      gateWave2Npcs: (g?.npcs ?? []).filter((x: { wave?: number; side: string }) => x.wave === 2 && x.side === 'party').map((x: { npcId: string }) => nameOf(x.npcId)),
      seats: s.ledger?.seats.map((seat: { name: string }) => seat.name) ?? [],
    };
  });
  expect(loadedState.hunters).toEqual(['Hunter']);
  expect(loadedState.npcs).toEqual([...LEDGER_NPC_NAMES]);
  expect(loadedState.gates).toEqual([STARTER_GATE.name]);
  expect(loadedState.gateWave1Npcs).toEqual(['Tomas Greer', 'Mara Vance']);
  expect(loadedState.gateWave2Npcs).toEqual(['Jin-ho Park', 'Sera Lin']);
  expect(loadedState.seats).toEqual([PLAYER]);
  await gm.screenshot({ path: join(SHOTS_DIR, 'load-fresh-strip.png') });

  // Edit party opens Start fight prefilled from gate waveRoster (selecting NPCs by name); switching to Wave 2 switches allies to Park and Sera.
  await gm.locator('#gm-ledger [data-ldg-stage-edit="1"]').tap();
  const dlg = gm.locator('[aria-modal="true"]');
  await expect(dlg).toBeVisible({ timeout: 15_000 });
  await expect(dlg.locator('[data-npc-pick] label', { hasText: 'Tomas Greer' }).locator('input')).toBeChecked();
  await expect(dlg.locator('[data-npc-pick] label', { hasText: 'Mara Vance' }).locator('input')).toBeChecked();
  await expect(dlg.locator('[data-npc-pick] label', { hasText: 'Jin-ho Park' }).locator('input')).not.toBeChecked();
  await expect(dlg.locator('[data-npc-pick] label', { hasText: 'Sera Lin' }).locator('input')).not.toBeChecked();
  await dlg.locator('input[name="wave"][value="2"]').check();
  await expect(dlg.locator('[data-npc-pick] label', { hasText: 'Jin-ho Park' }).locator('input')).toBeChecked();
  await expect(dlg.locator('[data-npc-pick] label', { hasText: 'Sera Lin' }).locator('input')).toBeChecked();
  await expect(dlg.locator('[data-npc-pick] label', { hasText: 'Tomas Greer' }).locator('input')).not.toBeChecked();
  await expect(dlg.locator('[data-npc-pick] label', { hasText: 'Mara Vance' }).locator('input')).not.toBeChecked();
  await dlg.getByRole('button', { name: 'Cancel' }).tap();
  await expect(dlg).toHaveCount(0);

  // Player phone never sees the GM strip or staged fights.
  await go(player, 'status');
  await expect(player.locator('[data-ldg-staged-fights]')).toHaveCount(0);
  await expect(player.locator('[data-ldg-stage-start]')).toHaveCount(0);

  // One tap starts Fight 1 directly in Combat with Aria + Tomas Greer + Mara Vance (each once) + Wave 1 foes (no dialog).
  await chooseList(gm);
  await gm.locator('#gm-ledger [data-ldg-stage-start="1"]').tap();
  await expect(gm.locator('#view-combat .cmb-row.cur')).toHaveCount(1, { timeout: 15_000 });
  await expect(gm.locator('[aria-modal="true"]')).toHaveCount(0);

  const fightRoster = await gm.evaluate(() => {
    const f = hunterApp.store.get().fight;
    return {
      phase: f?.phase ?? null,
      sizedFor: f?.sizedFor ?? null,
      names: (f?.rows ?? []).map((r: { name: string }) => r.name),
      npcs: (f?.rows ?? []).filter((r: { kind: string; npc?: unknown }) => r.kind === 'hunter' && Boolean(r.npc)).map((r: { name: string }) => r.name),
    };
  });
  expect(fightRoster.phase).toBe('running');
  expect(fightRoster.sizedFor).toBe(1 + 2 * RULES.fight.partyScale.allyWeight.support);
  expect(fightRoster.names).toContain(PLAYER);
  expect(fightRoster.names).not.toContain('Hunter');
  expect(fightRoster.npcs).toEqual(['Tomas Greer', 'Mara Vance']);
  expect(fightRoster.names.some((n: string) => n.startsWith('Brine Goblin Scrapper'))).toBe(true);
  expect(fightRoster.names.some((n: string) => n.startsWith('Harpoon Skirmisher'))).toBe(true);
  await gm.screenshot({ path: join(SHOTS_DIR, 'load-fight1-combat.png') });

  // Prove NPC autoplay (on by default) and monster autoplay both run automatically in Fight 1 and pause on Aria's turn.
  await gm.clock.install();
  await gm.clock.pauseAt(Date.now());
  await lowestDice(gm);
  const monName = await gm.evaluate(([pName, strike]) => {
    let pickedMon = '';
    hunterApp.store.update((d: any) => {
      const f = d.fight;
      const aria = f.rows.find((r: any) => r.name === pName);
      const greer = f.rows.find((r: any) => r.name === 'Tomas Greer');
      const mon = f.rows.find((r: any) => r.kind === 'monster');
      pickedMon = mon.name;
      for (const r of [aria, greer, mon]) {
        r.life = { at: 'up', hp: r.sheet.hpMax };
        r.statuses = [];
        r.readyAt = {};
        r.channel = null;
        r.shield = null;
      }
      greer.abilities = [strike];
      mon.abilities = [strike];
      greer.place = { x: 4, y: 4 }; greer.at = f.now; greer.tie = 0;
      mon.place = { x: 4, y: 5 }; mon.at = f.now + 10; mon.tie = 0;
      aria.place = { x: 4, y: 1 }; aria.at = f.now + 20; aria.tie = 0;
      f.rows = [aria, greer, mon];
      f.phase = 'running';
      f.dodge = null;
      f.turnMoved = 0;
      f.currentId = greer.id;
      f.log = [];
    }, 'test-setup');
    return pickedMon;
  }, [PLAYER, STRIKE] as const);

  const monId = (await fightRow(gm, monName)).id;
  const ariaId = (await fightRow(gm, PLAYER)).id;
  const monHp0 = (await fightRow(gm, monName)).hp;
  const greerHp0 = (await fightRow(gm, 'Tomas Greer')).hp;

  // NPC Auto-play is on by default -> Greer acts automatically and hands the turn to the monster. The turn is the timer
  // plus her walk and swing, which finish in real time after the fake clock fires, so the clock steps until the turn
  // is paid or 20 s of real time pass.
  await expect.poll(async () => {
    await gm.clock.runFor(NPC_AUTO_MS);
    return (await fightRow(gm, monName)).hp;
  }, { timeout: 20_000 }).toBeLessThan(monHp0);
  expect(await gm.evaluate(() => hunterApp.store.get().fight.currentId as string)).toBe(monId);

  // Flip Monster turns to Auto-play right on the monster's active card -> monster acts automatically and hands off to Aria.
  // The view redraws in requestAnimationFrame, so step the paused clock until the monster's turn card is painted.
  const monsterAutoOn = gm.locator('#view-combat .cmb-card.turn [data-card-auto="monster"][data-auto-val="on"]');
  await expect.poll(async () => {
    await gm.clock.runFor(50);
    return monsterAutoOn.count();
  }, { timeout: 20_000 }).toBe(1);
  await monsterAutoOn.tap();
  await expect.poll(async () => {
    await gm.clock.runFor(NPC_AUTO_MS);
    return (await fightRow(gm, 'Tomas Greer')).hp;
  }, { timeout: 20_000 }).toBeLessThan(greerHp0);
  expect(await gm.evaluate(() => hunterApp.store.get().fight.currentId as string)).toBe(ariaId);

  // Stops on the human player's turn even with both NPC and Monster autoplay on.
  const logAtAria = await gm.evaluate(() => hunterApp.store.get().fight.log.length as number);
  await gm.clock.runFor(NPC_AUTO_MS * 2);
  expect(await gm.evaluate(() => ({ cur: hunterApp.store.get().fight.currentId, log: hunterApp.store.get().fight.log.length })))
    .toEqual({ cur: ariaId, log: logAtAria });
});

test('already-started room + 1 player phone: GM starts The Ledger from Room tab without kicking player, repeat start is idempotent, and one tap starts Fight 1', async ({ device }) => {
  test.setTimeout(120_000);
  await mkdir(SHOTS_DIR, { recursive: true });

  const gm = (await device('gm-load-room', { viewport: PHONE, blockServiceWorker: true })).page;
  const player = (await device('aria-load-room', { viewport: PHONE, blockServiceWorker: true })).page;

  // Room is already running with Aria joined before The Ledger is touched.
  await onboardBlankGM(gm);
  const code = await createRoom(gm);
  await onboardPlayer(player, PLAYER, code);
  await dismissAll(player, 4);
  await expect.poll(() => gm.evaluate(() => hunterApp.api.sync.remoteSheets().length), { timeout: 20_000 }).toBe(1);

  const before = {
    gmRoom: await gm.evaluate(() => hunterApp.api.sync.room() as string),
    playerRoom: await player.evaluate(() => hunterApp.api.sync.room() as string),
    playerBound: await player.evaluate(() => hunterApp.api.sync.bound()?.id as string),
    gmHunters: await gm.evaluate(() => hunterApp.store.get().hunters.map((h: { id: string; name: string }) => [h.id, h.name])),
  };

  // Player on Room tab does not see the GM-only Ledger card.
  await go(player, 'room');
  await expect(player.locator('#view-room [data-ledgerbox]')).toBeHidden();

  // GM starts The Ledger in one tap directly from the active Room tab.
  await go(gm, 'room');
  const roomLedgerBtn = gm.locator('#view-room [data-roomledger]');
  await expect(roomLedgerBtn).toBeVisible({ timeout: 15_000 });
  await expect(roomLedgerBtn).toHaveText(LEDGER_WORDS.gmStartButton);
  await gm.screenshot({ path: join(SHOTS_DIR, 'load-room-entry.png') });
  await roomLedgerBtn.tap();

  // Lands on the GM strip in Cannery with the Ledger section open and focused, 4 ally NPCs, and both staged fights ready; player stayed seated with zero kick/rejoin.
  await expect(gm.locator('#view-gm')).toBeVisible({ timeout: 15_000 });
  await expect(gm.locator('#view-gm [data-tog="ledger"]')).toHaveAttribute('aria-expanded', 'true');
  await expect(gm.locator('#gm-ledger [data-ldg-staged-fights]')).toBeVisible({ timeout: 15_000 });
  await expect(gm.locator('#gm-ledger [data-ldg-fight="1"]')).toContainText(LEDGER_LOAD_WORDS.fightTitle(1));
  await expect(gm.locator('#gm-ledger [data-ldg-fight="2"]')).toContainText(LEDGER_LOAD_WORDS.fightTitle(2));

  const afterStart = await gm.evaluate(() => {
    const s = hunterApp.store.get();
    return {
      room: hunterApp.api.sync.room() as string,
      ledgerId: s.ledger?.id as string,
      seats: s.ledger?.seats.map((seat: { name: string }) => seat.name) ?? [],
      hunters: s.hunters.map((h: { id: string; name: string }) => [h.id, h.name]),
      npcs: s.library.npcs.map((n: { name: string }) => n.name),
      gates: s.gates.map((g: { name: string }) => g.name),
      gateNpcCount: s.gates[0]?.npcs.length ?? 0,
    };
  });
  expect(afterStart.room).toBe(before.gmRoom);
  expect(afterStart.seats).toEqual([PLAYER]);
  expect(afterStart.hunters).toEqual(before.gmHunters);
  expect(afterStart.npcs).toEqual([...LEDGER_NPC_NAMES]);
  expect(afterStart.gates).toEqual([STARTER_GATE.name]);
  expect(afterStart.gateNpcCount).toBe(4);
  expect(await player.evaluate(() => hunterApp.api.sync.room())).toBe(before.playerRoom);
  expect(await player.evaluate(() => hunterApp.api.sync.bound()?.id)).toBe(before.playerBound);

  // Idempotence and focus: collapsing the strip and tapping Open The Ledger from GM -> Stories re-opens and focuses the strip without a toast, reset, or duplicate NPCs/gates/fights.
  await dismissAll(gm);
  await gm.locator('#view-gm [data-tog="ledger"]').tap();
  await expect(gm.locator('#view-gm [data-tog="ledger"]')).toHaveAttribute('aria-expanded', 'false');
  await openGmSection(gm, 'stories');
  const storiesLedgerBtn = gm.locator('#gm-stories [data-st-ledger]');
  await expect(storiesLedgerBtn).toHaveText(LEDGER_LOAD_WORDS.openLedgerButton);
  await storiesLedgerBtn.tap();
  await expect(gm.locator('#view-gm [data-tog="ledger"]')).toHaveAttribute('aria-expanded', 'true');
  await expect(gm.locator('#toasts .toast')).toHaveCount(0);
  const afterRepeat = await gm.evaluate(() => {
    const s = hunterApp.store.get();
    return {
      ledgerId: s.ledger?.id as string,
      npcCount: s.library.npcs.length,
      gateCount: s.gates.length,
      gateNpcCount: s.gates[0]?.npcs.length ?? 0,
    };
  });
  expect(afterRepeat).toEqual({ ledgerId: afterStart.ledgerId, npcCount: 4, gateCount: 1, gateNpcCount: 4 });
  await expect(gm.locator('#gm-ledger [data-ldg-fight]')).toHaveCount(2);

  // One tap starts Fight 1 immediately with Aria + Greer + Mara + Wave 1 monsters, visible on player phone too.
  await gm.locator('#gm-ledger [data-ldg-stage-start="1"]').tap();
  await expect(gm.locator('#view-combat .cmb-bar')).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => gm.evaluate(() => hunterApp.store.get().fight?.phase ?? null), { timeout: 15_000 }).toBe('running');
  await expect.poll(() => player.evaluate(() => hunterApp.api.sync.doc('fight')?.active ?? false), { timeout: 20_000 }).toBe(true);
  await go(player, 'combat');
  await expect(player.locator('#view-combat')).toContainText('Tomas Greer', { timeout: 15_000 });
  await gm.screenshot({ path: join(SHOTS_DIR, 'load-room-fight1.png') });
});

test('cleared Tidewall gate shows done state with non-primary Load Ledger fights, Open The Ledger does not respawn a gate, Load Ledger fights adds one, and empty-party direct start opens Start fight dialog', async ({ device }) => {
  test.setTimeout(90_000);
  const gm = (await device('gm-load-cleared', { viewport: PHONE, blockServiceWorker: true })).page;

  await onboardBlankGM(gm);
  await openGmSection(gm, 'ledger');
  await gm.locator('#gm-ledger [data-ldg-start]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-staged-fights]')).toBeVisible({ timeout: 15_000 });
  await dismissAll(gm);

  const firstGateId = await gm.evaluate(
    (name: string) => hunterApp.store.get().gates.find((g: { name: string }) => g.name === name)?.id as string,
    STARTER_GATE.name,
  );
  expect(firstGateId).toBeTruthy();

  // Clear Tidewall Cannery Gate through the Clear gate panel.
  await go(gm, 'gates');
  const card = gm.locator(`#view-gates .gate[data-id="${firstGateId}"]`);
  await expect(card).toBeVisible();
  await card.locator('[data-act=clear]').tap();
  const cform = card.locator('form[data-form=clear]');
  await expect(cform).toBeVisible();
  await cform.locator('button[type=submit]').tap();
  await dismissAll(gm, 6);

  // Strip shows cleared state (both fights done) with a non-primary Load Ledger fights button.
  await openGmSection(gm, 'ledger');
  const clearedCard = gm.locator('#gm-ledger [data-ldg-fight-link="cleared-gate"]');
  await expect(clearedCard).toBeVisible({ timeout: 15_000 });
  await expect(clearedCard).toContainText(STRIP_WORDS.clearedGateHelp);
  const reloadBtn = clearedCard.locator('[data-ldg-reload]');
  await expect(reloadBtn).toHaveText(LEDGER_LOAD_WORDS.reloadFightsButton);
  await expect(reloadBtn).not.toHaveClass(/\bprimary\b/);

  // Tapping Open The Ledger from Stories while the gate is cleared opens the strip without spawning a second gate or showing a toast.
  await gm.locator('#view-gm [data-tog="ledger"]').tap();
  await expect(gm.locator('#view-gm [data-tog="ledger"]')).toHaveAttribute('aria-expanded', 'false');
  await openGmSection(gm, 'stories');
  await gm.locator('#gm-stories [data-st-ledger]').tap();
  await expect(gm.locator('#view-gm [data-tog="ledger"]')).toHaveAttribute('aria-expanded', 'true');
  await expect(gm.locator('#toasts .toast')).toHaveCount(0);
  expect(await gm.evaluate(() => hunterApp.store.get().gates.length)).toBe(1);
  await expect(clearedCard).toBeVisible();

  // Explicit Load Ledger fights adds a fresh detected Tidewall gate, shows the exact outcome toast, and restores both staged fights.
  await reloadBtn.tap();
  await expect(gm.locator('#gm-ledger [data-ldg-staged-fights]')).toBeVisible({ timeout: 15_000 });
  await expect(gm.locator('#toasts .toast')).toContainText(
    LEDGER_LOAD_WORDS.outcomeLine({ addedGate: true, upgradedGate: false, repairedRoster: false, addedNpcs: [] }, false),
  );
  const gatesAfterReload = await gm.evaluate(
    () => hunterApp.store.get().gates.map((g: { id: string; status: string }) => ({ id: g.id, status: g.status })),
  );
  expect(gatesAfterReload).toHaveLength(2);
  expect(gatesAfterReload.filter((g: { status: string }) => g.status === 'cleared')).toHaveLength(1);
  expect(gatesAfterReload.filter((g: { status: string }) => g.status === 'detected')).toHaveLength(1);
  const freshGateId = gatesAfterReload.find((g: { status: string }) => g.status === 'detected')!.id;

  // Empty-party direct start (run seats hold stale remote keys with no live room players) opens Start fight dialog instead of starting with 0 hunters.
  await gm.evaluate(() => hunterApp.store.update((d: any) => {
    d.ledger.seats = [{ key: 'gone-dev-0001:h99', name: 'Away Player', slot: 0, form: { promise: '', beneficiary: '', keepsake: '' } }];
  }, 'stale-remote-seats'));
  await gm.locator('#gm-ledger [data-ldg-stage-start="1"]').tap();
  const dlg = gm.locator('[aria-modal="true"]');
  await expect(dlg).toBeVisible({ timeout: 15_000 });
  expect(await gm.evaluate((gid: string) => ({
    fight: hunterApp.store.get().fight,
    gateStatus: hunterApp.store.get().gates.find((g: { id: string }) => g.id === gid)?.status,
  }), freshGateId)).toEqual({ fight: null, gateStatus: 'detected' });
  await dlg.getByRole('button', { name: 'Cancel' }).tap();
  await expect(dlg).toHaveCount(0);
});
