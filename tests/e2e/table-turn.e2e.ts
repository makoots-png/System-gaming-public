// A player's turn in the GM's fight (src/views/table.js, src/views/uses.js, the GM's side in src/views/combat.js): a
// use sent as `cast`, a step as `step`, a thrown item as its ability, each taken only on that hunter's turn.
import type { Page } from '@playwright/test';
import { RULES } from '../../src/core/rules.ts';
import { shadowSheet } from '../../src/core/combat/rows.ts';
import { tiles } from '../../src/core/combat/space.ts';
import { abilityId } from '../../src/core/combat/ability-types.ts';
import { abilityOf } from '../../src/core/registry/ability-kinds.ts';
import { OUTBOX_MAX, OUTBOX_WORDS } from '../../src/core/sync/outbox.ts';
import { TABLE_REFUSAL_WORDS } from '../../src/core/combat/refusal-words.ts';
import { test, expect, setupGoblinDenGM, onboardPlayer, createRoom, dismissAll, go, statusTab, openHpAdjust, inspectHunter, answerWindow, fightRow, openFeed, chooseList, openApp, gateAct, type DeviceOptions, setupDoc, adhoc } from './helpers.ts';
import type { ItemGrant } from '../../src/core/registry/item-book.ts';

const HUNTER = 'Kai Test', MONSTER = 'Cave Rat';
const combat = (page: Page) => page.locator('#view-combat');
const hudRow = (player: Page, name: string) => combat(player).locator('.tb-row', { hasText: name });
/** Every die rolls its lowest face: a reaction d20 of 1 is caught and a crit, so a use lands. */
const lowestDice = (page: Page) => page.evaluate(() => Object.defineProperty(crypto, 'getRandomValues', { configurable: true, value: (a: Uint32Array) => a.fill(0) }));

/** A GM and a player in one room, the player's card on the GM's party board. `carry`, the player's own items, goes in the player's bag first (setup). */
async function room(device: (label: string, o?: DeviceOptions) => Promise<{ page: Page }>, carry: ItemGrant[] = [], gmOptions: DeviceOptions = {}, playerOptions: DeviceOptions = {}): Promise<{ gm: Page; player: Page }> {
  const gm = (await device('gm', gmOptions)).page, player = (await device('player', playerOptions)).page;
  await setupGoblinDenGM(gm);
  await chooseList(gm);
  const code = await createRoom(gm);
  await onboardPlayer(player, HUNTER, code);
  await chooseList(player);
  await expect.poll(() => player.evaluate(() => hunterApp.api.sync.room())).toBe(code);
  await dismissAll(player, 4);
  if (carry.length) {
    await player.evaluate(list => { const s = hunterApp.store; s.update(() => { for (const t of list) s.active().items.push({ ...t, id: s.id('i') }); }, 'test-setup'); }, carry);
    const first = carry[0]!, name = first.kind === 'adhoc' ? first.item.name : first.defId;
    await expect.poll(() => gm.evaluate(n => (hunterApp.api.sync.remoteSheets() as any[]).some(r => hunterApp.api.inventory.bag(r.data).some((i: any) => i.name === n)), name)).toBe(true);
  }
  await go(gm, 'gm');
  await expect(gm.locator('#gm-board .gm-card.remote', { hasText: HUNTER })).toHaveCount(1);
  return { gm, player };
}

/**
 * The GM's fight with the player's hunter and one rat, started from the Combat view; with `ally`, the GM's own hunter
 * fights beside the player's, so the party still stands when the player's hunter falls, and `others` names other
 * players' hunters in the room who join too. Then (setup only) the player's
 * row stands at (2, 2) and the rat at `ratAt`, and the turn is the player's.
 */
async function fight(gm: Page, player: Page, ratAt: { x: number; y: number }, o: { ally?: boolean; others?: string[] } = {}) {
  await go(gm, 'combat');
  const names = [`${HUNTER} (player phone)`, ...(o.others ?? []).map(n => `${n} (player phone)`), ...(o.ally ? [await gm.evaluate(() => hunterApp.store.active().name as string)] : [])];
  for (const label of names) {
    await combat(gm).locator('[data-hsel]').selectOption({ label });
    await combat(gm).locator('[data-addh]').tap();
  }
  await combat(gm).locator('[data-qline]').fill(`${MONSTER}, E, brute`);
  await combat(gm).locator('[data-qadd]').tap();
  await combat(gm).locator('[data-start]').tap();
  await expect(combat(gm).locator('.cmb-row.cur')).toHaveCount(1);
  await gm.evaluate(([name, at]) => hunterApp.store.update((d: any) => {
    const f = d.fight, kai = f.rows.find((r: any) => r.name === name), rat = f.rows.find((r: any) => r.kind === 'monster');
    kai.place = { x: 2, y: 2 }; rat.place = at;
    kai.at = f.now; kai.tie = 0; rat.at = f.now + 1; rat.tie = 0;
    f.currentId = kai.id; f.log = [];
  }, 'test-setup'), [HUNTER, ratAt] as const);
  await setupDoc(player, HUNTER, { x: 2, y: 2 });
  await go(player, 'combat');
  await expect(combat(player).locator('.tb-mine')).toContainText('YOUR TURN');
}

test('a player\'s Strike sent on their turn changes the goblin\'s band on both phones, and the same tap after the turn moved on changes nothing', async ({ device }) => {
  const { gm, player } = await room(device);
  await fight(gm, player, { x: 2, y: 3 });
  // Healthy is above 75% of max HP (fight-doc.ts BANDS): one HP above three quarters, so any hit makes it Wounded.
  const rat = await fightRow(gm, MONSTER);
  await gm.evaluate(([n, hp]) => hunterApp.store.update((d: any) => { d.fight.rows.find((r: any) => r.name === n).life = { at: 'up', hp }; }, 'test-setup'), [MONSTER, Math.floor(rat.sheet.hpMax * 0.75) + 1] as const);
  await expect(hudRow(player, MONSTER).locator('.tb-band')).toHaveAttribute('data-band', 'healthy');
  await lowestDice(gm); await lowestDice(player);
  const sent: any[] = [];
  await player.exposeFunction('__castSent', (p: any) => { sent.push(p); });
  await player.evaluate(() => { const S = hunterApp.api.sync, post = S.post; S.post = (ev: any, o: any) => { if (ev.type === 'cast') (window as any).__castSent(ev.payload); return post(ev, o); }; });

  await test.step('the player taps Use on the Strike, picks the rat, and both phones show it Wounded', async () => {
    await combat(player).locator('[data-cast="attack"]').tap();
    await answerWindow(player, /Use .+ on…/, MONSTER);
    await expect.poll(async () => (await fightRow(gm, MONSTER)).hp, { timeout: 15_000 }).toBeLessThan(Math.floor(rat.sheet.hpMax * 0.75) + 1);
    const hit = await fightRow(gm, MONSTER);
    await expect(combat(gm).locator('.cmb-row', { hasText: MONSTER }).locator('.cmb-mini')).toContainText(`${hit.hp}/${hit.sheet.hpMax}`);
    await expect(hudRow(player, MONSTER).locator('.tb-band')).toHaveAttribute('data-band', 'wounded');
  });

  await test.step('the same cast sent again after the turn moved on changes nothing on the GM\'s phone', async () => {
    const hp = (await fightRow(gm, MONSTER)).hp, now = await gm.evaluate(() => hunterApp.store.get().fight.now);
    expect(sent).toHaveLength(1);
    expect(sent[0].at).toBeLessThan(now);
    await player.evaluate(p => hunterApp.api.sync.post(hunterApp.api.sync.event('cast', { by: p.by, ability: p.ability, aim: p.aim, at: p.at })), sent[0]);
    // a roll sent after it reaches the GM's Table feed after it, so by then the GM's phone has read the replay
    await player.evaluate(n => hunterApp.api.dice.roll('1d20', { label: 'after the replay', who: n }), HUNTER);
    await openFeed(gm);
    await expect(combat(gm).locator('[data-feed]', { hasText: 'after the replay' })).toBeVisible({ timeout: 15_000 });
    expect((await fightRow(gm, MONSTER)).hp).toBe(hp);
    await expect(combat(player).locator('[data-cast="attack"]')).toBeDisabled();
  });
});

test('a player\'s step on their turn moves their token on the GM\'s order', async ({ device }) => {
  const { gm, player } = await room(device);
  await fight(gm, player, { x: 2, y: 10 });
  // A body at speed 100 walks RULES.fight.moveBase (6) tiles a round and one move a stride, strideShare (half) of it: 3
  // steps. On the 5-10-5 map the nearest the rat at (2, 10) those reach is 5 tiles, from (1, 5), (2, 5) or (3, 5) (one
  // diagonal is free); a tie goes to the lowest y, then the lowest x (design 3.1 rule 8a), so (1, 5).
  await expect(combat(player).locator('[data-step="1"]')).toHaveText(`Move toward ${MONSTER}`);
  await combat(player).locator('[data-step="1"]').tap();
  await expect.poll(async () => (await fightRow(gm, HUNTER)).place, { timeout: 15_000 }).toEqual({ x: 1, y: 5 });
  await expect.poll(() => player.evaluate(n => hunterApp.api.sync.doc('fight').rows.find((r: any) => r.name === n).place, HUNTER)).toEqual({ x: 1, y: 5 });
  // the walk keeps the turn: it is still theirs, the line says so, and a second walk is off
  await expect(combat(player).locator('.tb-mine')).toContainText('You moved. You can still act.');
  await expect(combat(player).locator('[data-step="1"]')).toBeDisabled();
  await expect(combat(player).locator('[data-step="-1"]')).toBeDisabled();
});

test('a GM\'s −5 on a fighting player\'s card on the party board takes 5 from the fight\'s row, and the player\'s sheet shows it after the next turn', async ({ device }) => {
  const { gm, player } = await room(device);
  await fight(gm, player, { x: 2, y: 10 });
  const kai = await fightRow(gm, HUNTER);
  const sheet = await inspectHunter(gm, HUNTER);
  await sheet.locator('[data-hp="-5"]').tap();
  await expect.poll(async () => (await fightRow(gm, HUNTER)).hp).toBe(kai.hp - 5);
  await go(gm, 'combat');
  await combat(gm).locator('[data-next]').tap();
  await expect.poll(() => player.evaluate(() => hunterApp.api.hunter.sheet(hunterApp.store.active()).hp), { timeout: 15_000 }).toBe(kai.hp - 5);
  expect((await fightRow(gm, HUNTER)).hp).toBe(kai.hp - 5);
});

test('a player\'s hunter taken to 0 HP in the GM\'s fight is dead on the GM\'s row, and the player\'s sheet follows the row to Dead', async ({ device }) => {
  const { gm, player } = await room(device);
  await fight(gm, player, { x: 2, y: 10 }, { ally: true });
  const sheetLife = () => player.evaluate(() => hunterApp.store.active().life);
  await gm.evaluate(n => { const r = hunterApp.store.get().fight.rows.find((x: any) => x.name === n); hunterApp.api.combat.adjust(r.id, { hp: -9999 }); }, HUNTER);
  await expect.poll(async () => (await fightRow(gm, HUNTER)).life, { timeout: 15_000 }).toEqual({ at: 'dead' });
  await expect.poll(sheetLife, { timeout: 15_000 }).toEqual({ at: 'dead' });
  await go(player, 'status');
  const death = player.locator('#view-status [data-death]');
  await expect(death.locator('[data-life]')).toHaveText('Dead');
  await expect(death.locator('[data-dsave]')).toHaveCount(0);
  await expect.poll(() => gm.evaluate(n => (hunterApp.api.sync.remoteSheets() as any[]).find(r => r.data.name === n)?.data.life.at, HUNTER), { timeout: 15_000 }).toBe('dead');
});

test('a player\'s poisoned hunter who died in the GM\'s fight and whom the GM revives from the fight\'s card stands at 1 HP on the player\'s own phone, poison gone', async ({ device }) => {
  const { gm, player } = await room(device);
  await fight(gm, player, { x: 2, y: 10 });
  await player.evaluate(() => hunterApp.store.update(() => { hunterApp.store.active().life = { at: 'dead' }; }, 'test-setup'));
  await gm.evaluate(n => hunterApp.store.update((d: any) => {
    const r = d.fight.rows.find((x: any) => x.name === n), def = hunterApp.rules().conditions.poisoned;
    r.life = { at: 'dead' };
    r.statuses = [{ key: 'poisoned', def, source: { id: null, tier: 0 }, until: null, since: d.fight.now, settledAt: d.fight.now }];
  }, 'test-setup'), HUNTER);
  await expect.poll(() => gm.evaluate(n => (hunterApp.api.sync.remoteSheets() as any[]).find(r => r.data.name === n)?.data.life.at, HUNTER)).toBe('dead');
  await go(player, 'status');
  const death = player.locator('#view-status [data-death]');
  await expect(death.locator('[data-life]')).toHaveText('Dead');

  await test.step('the GM picks the player\'s row and taps Revive on its card', async () => {
    await combat(gm).locator('.cmb-row', { hasText: HUNTER }).locator('.cmb-pick').tap();
    const revive = combat(gm).locator('.cmb-card [data-revive]');
    await expect(revive).toHaveText('Revive');
    await revive.tap();
    await expect.poll(async () => (await fightRow(gm, HUNTER)).hp).toBe(1);
    expect((await fightRow(gm, HUNTER)).statuses).toEqual([]);
  });

  await test.step('the player\'s sheet is up at 1 HP with no status, and the death panel is gone', async () => {
    await expect(death).toBeHidden({ timeout: 15_000 });
    await expect(player.locator('#view-status [data-bar="hp"] [data-cur]')).toHaveText('1');
    expect(await player.evaluate(() => [hunterApp.store.active().life, hunterApp.store.active().conditions])).toEqual([{ at: 'up', hp: 1 }, []]);
  });
});

test('a player\'s hunter who died in the GM\'s fight and whom the GM revives from the party board stands at 1 HP on both phones', async ({ device }) => {
  const { gm, player } = await room(device);
  await fight(gm, player, { x: 2, y: 10 });
  await player.evaluate(() => hunterApp.store.update(() => { hunterApp.store.active().life = { at: 'dead' }; }, 'test-setup'));
  await gm.evaluate(n => hunterApp.store.update((d: any) => { d.fight.rows.find((r: any) => r.name === n).life = { at: 'dead' }; }, 'test-setup'), HUNTER);
  await go(player, 'status');
  const death = player.locator('#view-status [data-death]');
  await expect(death.locator('[data-life]')).toHaveText('Dead');

  await test.step('the GM taps Revive on the player\'s Inspector', async () => {
    const sheet = await inspectHunter(gm, HUNTER);
    await sheet.locator('[data-grevive]').tap();
    await expect.poll(async () => (await fightRow(gm, HUNTER)).hp).toBe(1);
  });

  await test.step('the player\'s sheet is up at 1 HP, and the death panel is gone', async () => {
    await expect(death).toBeHidden();
    await expect(player.locator('#view-status [data-bar="hp"] [data-cur]')).toHaveText('1');
    expect(await player.evaluate(() => hunterApp.store.active().life)).toEqual({ at: 'up', hp: 1 });
  });
});

test('a player\'s phone shows another player\'s hunter Dead when it falls in the GM\'s fight, never Down', async ({ device }) => {
  const OTHER = 'Mira Test';
  const { gm, player } = await room(device);
  const other = (await device('other-player')).page;
  await onboardPlayer(other, OTHER, await gm.evaluate(() => hunterApp.api.sync.room() as string));
  await dismissAll(other, 4);
  await go(gm, 'gm');
  await expect(gm.locator('#gm-board .gm-card.remote', { hasText: OTHER })).toHaveCount(1);
  await fight(gm, player, { x: 2, y: 10 }, { others: [OTHER] });
  const face = hudRow(player, OTHER).locator('.lw');
  await combat(gm).locator('.cmb-row', { hasText: OTHER }).locator('.cmb-pick').tap();
  await combat(gm).locator('.cmb-card [data-defeat]').tap();
  await expect(face).toHaveText('Dead', { timeout: 15_000 });
  await expect(hudRow(player, OTHER)).toHaveClass(/\bdead\b/);
  await expect(hudRow(player, OTHER)).not.toContainText('Down');
});

test('the GM\'s card offers Revive on a dead player\'s hunter, and not while it stands', async ({ device }) => {
  const { gm, player } = await room(device);
  await fight(gm, player, { x: 2, y: 10 }, { ally: true });
  await combat(gm).locator('.cmb-row', { hasText: HUNTER }).locator('.cmb-pick').tap();
  const card = combat(gm).locator('.cmb-card');

  await test.step('standing, the card offers Mark defeated and no Revive', async () => {
    await expect(card.locator('[data-defeat]')).toHaveText('Mark dead');
    await expect(card.locator('[data-revive]')).toHaveCount(0);
  });

  await test.step('marked defeated, the card reads Dead and offers Revive, and nothing to roll or stabilize', async () => {
    await card.locator('[data-defeat]').tap();
    await expect(card.locator('.cmb-tag.lw')).toHaveText('Dead');
    await expect(card.locator('[data-revive]')).toHaveText('Revive');
    await expect(card.locator('[data-stabilize], [data-dsave], [data-defeat]')).toHaveCount(0);
    await expect(combat(player).locator('.tb-death .lw')).toHaveText('Dead', { timeout: 15_000 });
  });

  await test.step('revived, the card stands again with Mark defeated', async () => {
    await card.locator('[data-revive]').tap();
    await expect(card.locator('[data-defeat]')).toHaveText('Mark dead');
    await expect(card.locator('.cmb-tag.lw')).toHaveCount(0);
  });
});

test('a player who died while the GM\'s phone was away stays dead when the GM adds them to the fight: the row joins with the death (notes-dead-row.md section 10, leftover 1)', async ({ device }) => {
  const { gm, player } = await room(device, [], { blockServiceWorker: true, allowConsole: [/ERR_INTERNET_DISCONNECTED|net::ERR|Failed to fetch/] });
  const dead = { at: 'dead' };
  await gm.context().setOffline(true);
  await expect.poll(() => gm.evaluate(() => hunterApp.api.sync.status())).toBe('offline');
  await go(player, 'status');
  await openHpAdjust(player);
  await player.locator('#view-status [data-hpamt]').fill('999');
  await player.locator('#view-status [data-hpdmg]').tap();
  await expect.poll(() => player.evaluate(() => hunterApp.store.active().life)).toEqual(dead);
  await expect.poll(() => player.evaluate(() => hunterApp.api.sync.detail().unsent), { timeout: 15_000 }).toBe(false);
  await go(gm, 'combat');

  await test.step('while offline, adding the remote player is refused with a warning and local hunters can still join', async () => {
    await combat(gm).locator('[data-hsel]').selectOption({ label: `${HUNTER} (player phone)` });
    await combat(gm).locator('[data-addh]').tap();
    await expect(gm.locator('.toast', { hasText: `Your phone is not connected to the room, so ${HUNTER}'s sheet may be out of date. Reconnect, then add ${HUNTER}.` })).toBeVisible();
    expect(await gm.evaluate(n => (hunterApp.store.get().fight?.rows ?? []).some((r: any) => r.name === n), HUNTER)).toBe(false);
    const gmHunter = await gm.evaluate(() => hunterApp.store.active().name as string);
    await combat(gm).locator('[data-hsel]').selectOption({ label: gmHunter });
    await combat(gm).locator('[data-addh]').tap();
    expect(await gm.evaluate(n => (hunterApp.store.get().fight?.rows ?? []).some((r: any) => r.name === n), gmHunter)).toBe(true);
  });

  await test.step('after reconnecting, the GM reads the dead sheet, adds the player dead, and the player stays dead with no false raise', async () => {
    await gm.context().setOffline(false);
    await expect.poll(() => gm.evaluate(n => (hunterApp.api.sync.remoteSheets() as any[]).find(r => r.data.name === n)?.freshness === 'fresh', HUNTER), { timeout: 20_000 }).toBe(true);
    await combat(gm).locator('[data-hsel]').selectOption({ label: `${HUNTER} (player phone)` });
    await combat(gm).locator('[data-addh]').tap();
    await expect.poll(() => gm.evaluate(() => (hunterApp.store.get().settings.sync.outbox ?? []).length), { timeout: 20_000 }).toBe(0);
    await expect.poll(() => player.evaluate(n => (hunterApp.api.sync.doc('fight') as any)?.rows?.some((r: any) => r.name === n) ?? false, HUNTER), { timeout: 20_000 }).toBe(true);
    await expect.poll(async () => (await fightRow(gm, HUNTER)).life, { timeout: 20_000 }).toEqual(dead);
    await expect.poll(() => player.evaluate(() => hunterApp.store.active().life), { timeout: 20_000 }).toEqual(dead);
    expect(await player.evaluate(() => hunterApp.store.active().chronicle.inbox.filter((f: any) => f.kind === 'life' && f.news === 'raised'))).toEqual([]);
  });
});

test('a death and GM Revive posted while the GM\'s phone is offline both reach the player\'s sheet as a death and a GM revive', async ({ device }) => {
  const { gm, player } = await room(device, [], { blockServiceWorker: true, allowConsole: [/ERR_INTERNET_DISCONNECTED|net::ERR|Failed to fetch/] });
  await fight(gm, player, { x: 2, y: 10 }, { ally: true });
  await combat(gm).locator('.cmb-row', { hasText: HUNTER }).locator('.cmb-pick').tap();
  const card = combat(gm).locator('.cmb-card');

  await gm.context().setOffline(true);
  await expect.poll(() => gm.evaluate(() => hunterApp.api.sync.status())).toBe('offline');
  await card.locator('[data-defeat]').tap();
  await expect(card.locator('[data-revive]')).toBeVisible();
  await card.locator('[data-revive]').tap();
  await expect(card.locator('[data-defeat]')).toBeVisible();
  // Both totals wait in the GM's outbox in order: dead first, then up
  const queued = await gm.evaluate(() => (hunterApp.store.get().settings.sync.outbox ?? [])
    .filter((e: any) => e.letter?.kind === 'event' && e.letter.event.type === 'vitals')
    .map((e: any) => e.letter.event.payload.life.at));
  expect(queued).toEqual(['dead', 'up']);

  await gm.context().setOffline(false);
  await expect.poll(() => gm.evaluate(() => (hunterApp.store.get().settings.sync.outbox ?? []).length), { timeout: 20_000 }).toBe(0);
  await expect.poll(
    () => player.evaluate(() => hunterApp.store.active().chronicle.inbox.filter((f: any) => f.kind === 'life').map((f: any) => [f.news, f.how])),
    { timeout: 20_000 },
  ).toEqual([['died', 'fight'], ['raised', 'gm']]);
  expect(await player.evaluate(() => hunterApp.store.active().life)).toEqual({ at: 'up', hp: 1 });
});

test('during the GM\'s fight, the player\'s sheet and HUD hide HP adjusters, and any direct HP edit is still turned down', async ({ device }) => {
  const { gm, player } = await room(device);
  await fight(gm, player, { x: 2, y: 10 });
  const kai = await fightRow(gm, HUNTER);

  // Player Fight HUD hides the HP amount row while the GM holds this hunter in the fight
  await expect(combat(player).locator('.tb-me .bar-nums').first()).toBeVisible();
  await expect(combat(player).locator('.tb-me [data-tbamt]')).toBeHidden();

  // Player sheet replaces HP Adjust with the GM-held note
  await go(player, 'status');
  await expect(player.locator('#view-status [data-hp-toggle]')).toBeHidden();
  await expect(player.locator('#view-status [data-hp-adjust]')).toBeHidden();
  await expect(player.locator('#view-status [data-hp-held]')).toHaveText('The GM changes your HP during this fight.');

  // Core/API guard still turns down direct edits while held
  await player.evaluate(() => hunterApp.api.hunter.damage(hunterApp.store.active().id, 5));
  await expect(player.locator('.toast', { hasText: 'During the GM\'s fight, the GM changes your HP' })).toBeVisible();
  expect(await player.evaluate(() => hunterApp.api.hunter.sheet(hunterApp.store.active()).hp)).toBe(kai.hp);
  expect((await fightRow(gm, HUNTER)).hp).toBe(kai.hp);
});

test('when a player is not in the GM\'s active fight, the Fight HUD still lets them adjust their own HP', async ({ device }) => {
  const { gm, player } = await room(device);
  // Start a fight with only the GM's local hunter and a rat (player's hunter Kai is not in the fight)
  await go(gm, 'combat');
  await chooseList(gm);
  await combat(gm).locator('[data-addh]').tap();
  await combat(gm).locator('[data-addm]').tap();
  await combat(gm).locator('[data-start]').tap();

  await go(player, 'combat');
  await chooseList(player);
  const amt = combat(player).locator('.tb-me [data-tbamt]');
  await expect(amt).toBeVisible({ timeout: 15_000 });
  const before = await player.evaluate(() => hunterApp.api.hunter.sheet(hunterApp.store.active()).hp as number);
  await amt.fill('6');
  await combat(player).locator('.tb-me [data-tbdmg]').tap();
  expect(await player.evaluate(() => hunterApp.api.hunter.sheet(hunterApp.store.active()).hp)).toBe(before - 6);
  await expect(combat(player).locator('.tb-me [data-tbmsg]')).toContainText(`Took 6 HP (entered 6). Current HP: ${before - 6}.`);
});

test('a potion a player drinks on their turn heals their row on both phones, and the healed HP stays after the next doc arrives', async ({ device }) => {
  // A Health Potion "Restores 30 HP" (src/core/registry/items.ts); it goes to its user.
  const potion = adhoc({ name: 'Health Potion', rar: 'common', type: 'consumable', slot: null, bonus: {}, effects: [{ op: 'heal', amount: { kind: 'number', value: 30 }, when: 'use' }], desc: 'Restores 30 HP.' }, 2);
  const { gm, player } = await room(device, [potion]);
  await fight(gm, player, { x: 2, y: 10 });
  const kai = await fightRow(gm, HUNTER), hurt = kai.sheet.hpMax - 35, healed = hurt + 30;
  await gm.evaluate(([id]) => hunterApp.api.combat.adjust(id, { hp: -35 }), [kai.id] as const);
  const ownHp = combat(player).locator('.tb-me .bar-nums').first();
  await expect(ownHp).toHaveText(`${hurt} / ${kai.sheet.hpMax}`, { timeout: 15_000 });

  await test.step('the player taps Use on the potion in their bag and both phones show the healed HP', async () => {
    await statusTab(player, 'gear');
    await player.locator('[data-panel="inventory"]').getByRole('button', { name: 'Use Health Potion', exact: true }).tap();
    await expect.poll(async () => (await fightRow(gm, HUNTER)).hp, { timeout: 15_000 }).toBe(healed);
    await expect(combat(gm).locator('.cmb-row', { hasText: HUNTER }).locator('.cmb-mini')).toContainText(`${healed}/${kai.sheet.hpMax}`);
    await go(player, 'combat');
    await expect(ownHp).toHaveText(`${healed} / ${kai.sheet.hpMax}`, { timeout: 15_000 });
    await expect(hudRow(player, HUNTER)).toContainText(`${healed}/${kai.sheet.hpMax}`);
    await expect.poll(() => player.evaluate(() => hunterApp.api.inventory.bag(hunterApp.store.active()).find((i: any) => i.name === 'Health Potion')?.qty)).toBe(1);
  });

  await test.step('the GM ends the turn, and the next doc keeps the healed HP on the player\'s phone', async () => {
    const now = await gm.evaluate(() => hunterApp.store.get().fight.now);
    await combat(gm).locator('[data-next]').tap();
    await expect.poll(() => player.evaluate(() => hunterApp.api.sync.doc('fight').now), { timeout: 15_000 }).toBeGreaterThan(now);
    await expect(ownHp).toHaveText(`${healed} / ${kai.sheet.hpMax}`);
    await expect(hudRow(player, HUNTER)).toContainText(`${healed}/${kai.sheet.hpMax}`);
    expect(await player.evaluate(() => hunterApp.api.hunter.sheet(hunterApp.store.active()).hp)).toBe(healed);
  });
});

test('a player\'s Strike at the wrong rat while taunted is turned down by the GM\'s phone, and the player reads why', async ({ device }) => {
  const { gm, player } = await room(device);
  await go(gm, 'combat');
  await combat(gm).locator('[data-hsel]').selectOption({ label: `${HUNTER} (player phone)` });
  await combat(gm).locator('[data-addh]').tap();
  await combat(gm).locator('[data-qline]').fill(`${MONSTER} x2, E, brute`);
  await combat(gm).locator('[data-qadd]').tap();
  await combat(gm).locator('[data-start]').tap();
  await expect(combat(gm).locator('.cmb-row.cur')).toHaveCount(1);
  // Both rats stand next to Kai; Rat A has taunted Kai, so a use against a foe must aim at Rat A (design 3.1 rule 2).
  await gm.evaluate(name => hunterApp.store.update((d: any) => {
    const f = d.fight, kai = f.rows.find((r: any) => r.name === name), [a, b] = f.rows.filter((r: any) => r.kind === 'monster');
    kai.place = { x: 2, y: 2 }; a.place = { x: 2, y: 3 }; b.place = { x: 3, y: 2 };
    kai.at = f.now; kai.tie = 0; a.at = f.now + 1; b.at = f.now + 2;
    kai.statuses = [{ key: 'taunted', def: { label: 'Taunted', desc: '', ops: [{ op: 'taunt' }] }, source: { id: a.id, tier: 0 }, until: null, since: f.now, settledAt: f.now }];
    f.currentId = kai.id; f.log = [];
  }, 'test-setup'), HUNTER);
  await setupDoc(player, HUNTER, { x: 2, y: 2 });
  await go(player, 'combat');
  await expect(combat(player).locator('.tb-mine')).toContainText('YOUR TURN');
  const hp = (await fightRow(gm, `${MONSTER} B`)).hp;

  await combat(player).locator('[data-cast="attack"]').tap();
  await answerWindow(player, /Use .+ on…/, `${MONSTER} B`);
  await expect(player.locator('.toast', { hasText: TABLE_REFUSAL_WORDS.taunted })).toBeVisible({ timeout: 15_000 });
  expect((await fightRow(gm, `${MONSTER} B`)).hp).toBe(hp);
  await expect(combat(player).locator('.tb-mine')).toContainText('YOUR TURN');
});

test('an ability on cooldown says on the player\'s phone when it is ready again, and cannot be tapped until then', async ({ device }) => {
  const { gm, player } = await room(device);
  await fight(gm, player, { x: 2, y: 3 });
  // A use with a cooldown of 2 rounds (RULES.fight.round ticks each) made just now is ready again 2 rounds on.
  await gm.evaluate(name => hunterApp.store.update((d: any) => {
    const f = d.fight, kai = f.rows.find((r: any) => r.name === name);
    kai.readyAt = { ...kai.readyAt, attack: f.now + 2 * hunterApp.rules().fight.round };
  }, 'test-setup'), HUNTER);
  const use = combat(player).locator('[data-cast="attack"]');
  await expect(use).toBeDisabled({ timeout: 15_000 });
  await expect(combat(player).locator('.tb-kl li', { has: player.locator('[data-cast="attack"]') })).toContainText('Ready in 2 rounds');
});

test('a player taps End turn in the list on their turn and the rat\'s turn comes on both phones', async ({ device }) => {
  const { gm, player } = await room(device);
  await fight(gm, player, { x: 2, y: 10 });
  await combat(player).locator('[data-acts] [data-pass]').tap();
  await expect(combat(gm).locator('.cmb-row.cur', { hasText: MONSTER })).toHaveCount(1);
  await expect(combat(player).locator('.tb-mine')).toHaveCount(0);
  await expect(combat(player).locator('[data-acts] [data-pass]')).toHaveCount(0);
});

const OFFLINE: DeviceOptions = { blockServiceWorker: true, allowConsole: [/ERR_INTERNET_DISCONNECTED|net::ERR|Failed to fetch/] };

test('a player\'s End turn that a full outbox let go gives the turn back: End turn and the abilities come back on', async ({ device }) => {
  // setOffline reaches the app's requests only past no service worker
  const { gm, player } = await room(device, [], {}, OFFLINE);
  await fight(gm, player, { x: 2, y: 10 });
  const pass = combat(player).locator('[data-acts] [data-pass]'), strike = combat(player).locator('[data-cast="attack"]');

  await test.step('offline, the player taps End turn: the turn waits on it, its buttons off', async () => {
    await player.context().setOffline(true);
    await expect.poll(() => player.evaluate(() => hunterApp.api.sync.status())).toBe('offline');
    await pass.tap();
    await expect(pass).toHaveCount(0);
    await expect(strike).toBeDisabled();
  });

  await test.step('rolls fill the outbox past OUTBOX_MAX, the End turn waiting in it is let go, and the turn is the player\'s to take again', async () => {
    await player.evaluate(n => { const hid = hunterApp.store.active().id; for (let i = 0; i < n; i++) hunterApp.api.dice.roll('1d20', { label: 'filler', hid }); }, OUTBOX_MAX - 1);
    // A full box lets go its oldest message that waits; one on its way (each post sends the oldest again) is kept. So the
    // last roll goes while the End turn waits between two tries.
    await expect.poll(() => player.evaluate(() => {
      const end = () => (hunterApp.store.get().settings.sync.outbox ?? []).find((e: any) => e.letter.event?.type === 'pass');
      if (end()?.at === 'queued') hunterApp.api.dice.roll('1d20', { label: 'filler', hid: hunterApp.store.active().id });
      return end()?.at ?? 'gone';
    }), { timeout: 15_000 }).toBe('gone');
    await expect(player.locator('.toast', { hasText: OUTBOX_WORDS.dropped(1) })).toBeVisible();
    await expect(pass).toBeVisible();
    await expect(strike).toBeEnabled();
    await expect(combat(player).locator('.tb-mine')).toContainText('YOUR TURN');
  });
});

test('a target picked after the fight changed under the window keeps the turn held until the GM\'s phone takes the use', async ({ device }) => {
  // setOffline reaches the app's requests only past no service worker
  const { gm, player } = await room(device, [], OFFLINE);
  await fight(gm, player, { x: 2, y: 3 });
  await lowestDice(gm); await lowestDice(player);
  const rat = await fightRow(gm, MONSTER), pass = combat(player).locator('[data-acts] [data-pass]');
  const docAt = () => player.evaluate(() => hunterApp.api.sync.doc('fight').at as string);

  await test.step('the player taps Use on the Strike and, while its window is open, the GM\'s phone changes the fight', async () => {
    await combat(player).locator('[data-cast="attack"]').tap();
    await expect(player.locator('.sys-overlay.show', { hasText: /Use .+ on…/ })).toBeVisible();
    const before = await docAt();
    await gm.evaluate(id => hunterApp.api.combat.adjust(id, { hp: -1 }), rat.id);
    await expect.poll(docAt, { timeout: 15_000 }).not.toBe(before);
  });

  await test.step('with the GM\'s phone away, the player picks the rat: once the room has the use, the turn still waits on it', async () => {
    await gm.context().setOffline(true);
    await answerWindow(player, /Use .+ on…/, MONSTER);
    await expect.poll(() => player.evaluate(() => hunterApp.api.sync.detail().waiting), { timeout: 15_000 }).toBe(0);
    await expect(pass).toHaveCount(0);
    await expect(combat(player).locator('[data-cast="attack"]')).toBeDisabled();
  });

  await test.step('the GM\'s phone back, it takes the use: the rat is hit', async () => {
    await gm.context().setOffline(false);
    await expect.poll(async () => (await fightRow(gm, MONSTER)).hp, { timeout: 20_000 }).toBeLessThan(rat.hp - 1);
  });
});

test('a Use on the Skills panel holds the turn as the table does: a second Use and a potion from the Bag send nothing until the GM\'s phone answers', async ({ device }) => {
  const potion = adhoc({ name: 'Health Potion', rar: 'common', type: 'consumable', slot: null, bonus: {}, effects: [{ op: 'heal', amount: { kind: 'number', value: 30 }, when: 'use' }], desc: 'Restores 30 HP.' }, 2);
  // setOffline reaches the app's requests only past no service worker
  const { gm, player } = await room(device, [potion], OFFLINE);
  const jab = abilityOf('strike', { id: abilityId('jab'), name: 'Jab' }, RULES);
  await player.evaluate(a => { const s = hunterApp.store; s.update(() => { s.active().skills.push({ id: s.id('s'), name: 'Jab', type: 'active', level: 1, label: null, desc: '', ability: a }); }, 'test-setup'); }, jab);
  await expect.poll(() => gm.evaluate(() => (hunterApp.api.sync.remoteSheets() as any[]).some(r => r.data.skills.some((k: any) => k.name === 'Jab')))).toBe(true);
  await fight(gm, player, { x: 2, y: 3 });
  await lowestDice(gm); await lowestDice(player);
  const rat = await fightRow(gm, MONSTER), strike = combat(player).locator('[data-cast="attack"]');
  const useJab = player.locator('#view-status [data-panel="skills"] button[aria-label="Use Jab"]');
  await player.evaluate(() => { const S = hunterApp.api.sync, post = S.post, w = window as any; w.__casts = 0; S.post = (ev: any, o: any) => { if (ev.type === 'cast') w.__casts++; return post(ev, o); }; });
  const casts = () => player.evaluate(() => (window as any).__casts as number);

  await test.step('with the GM\'s phone away, the player taps Use on Jab in the Skills panel and picks the rat: the table\'s buttons go off', async () => {
    await gm.context().setOffline(true);
    await expect.poll(() => gm.evaluate(() => hunterApp.api.sync.status())).toBe('offline');
    await statusTab(player, 'skills');
    await useJab.tap();
    await answerWindow(player, /Use .+ on…/, MONSTER);
    await expect.poll(casts).toBe(1);
    await go(player, 'combat');
    await expect(strike).toBeDisabled();
    await expect(combat(player).locator('[data-acts] [data-pass]')).toHaveCount(0);
  });

  await test.step('a second Use on Jab and the potion\'s Use in the Bag send nothing, and the player reads that the last move waits', async () => {
    await statusTab(player, 'skills');
    await useJab.tap();
    await expect(player.locator('.toast', { hasText: 'Waiting for the GM to process your last action.' }).first()).toBeVisible();
    await expect(player.locator('.sys-overlay.show')).toHaveCount(0);
    await statusTab(player, 'gear');
    await player.locator('[data-panel="inventory"]').getByRole('button', { name: 'Use Health Potion', exact: true }).tap();
    expect(await casts()).toBe(1);
  });

  await test.step('the GM\'s phone back, it takes the one Jab: the rat is hit and the turn lets go', async () => {
    await gm.context().setOffline(false);
    await expect.poll(async () => (await fightRow(gm, MONSTER)).hp, { timeout: 20_000 }).toBeLessThan(rat.hp);
    await expect.poll(() => player.evaluate(() => hunterApp.api.uses.hold().at), { timeout: 15_000 }).toBe('free');
    expect(await casts()).toBe(1);
  });
});

test('the GM ends the fight while the GM\'s phone is offline: the player still gets the XP, once, when the GM\'s phone is back', async ({ device }) => {
  // setOffline reaches the app's requests only past no service worker
  const { gm, player } = await room(device, [], { blockServiceWorker: true, allowConsole: [/ERR_INTERNET_DISCONNECTED|net::ERR|Failed to fetch/] });
  await fight(gm, player, { x: 2, y: 3 });
  const total = () => player.evaluate(() => { const h = hunterApp.store.active(); return h.xp + 100 * (h.level - 1) * h.level / 2; });
  const before = await total();
  await gm.evaluate(n => hunterApp.store.update((d: any) => { const rat = d.fight.rows.find((r: any) => r.name === n); rat.life = { at: 'dead' }; rat.xp = 40; }, 'test-setup'), MONSTER);

  await test.step('offline, the GM ends the encounter and awards the XP: the fight is gone and the player\'s award waits in the GM\'s outbox', async () => {
    await gm.context().setOffline(true);
    await expect.poll(() => gm.evaluate(() => hunterApp.api.sync.status())).toBe('offline');
    await combat(gm).locator('[data-end]').first().tap();
    await expect(gm.locator('.sys-overlay.show', { hasText: 'Fight over' })).toContainText('Each hunter receives 40 XP.');
    await answerWindow(gm, 'Fight over', 'Award XP to party');
    await expect.poll(() => gm.evaluate(() => hunterApp.store.get().fight)).toBeNull();
    // beside the award waits the fight's facts for the player's hunter (`noted`, feats unit 4), posted in the same write
    const waiting = await gm.evaluate(() => (hunterApp.store.get().settings.sync.outbox ?? []).map((e: any) => [e.at, e.letter.event.type, e.letter.event.payload.rewards?.xp ?? null]));
    expect(waiting.filter((w: any[]) => w[1] === 'award')).toEqual([['queued', 'award', 40]]);
    expect(waiting.map((w: any[]) => w[1]).sort()).toEqual(['award', 'noted']);
    expect(await total()).toBe(before);
  });

  await test.step('back online, the award reaches the player once, the GM\'s outbox is empty, and the player\'s page reading the room from its start again gives it nothing more', async () => {
    await gm.context().setOffline(false);
    await expect.poll(total, { timeout: 20_000 }).toBe(before + 40);
    await expect.poll(() => gm.evaluate(() => (hunterApp.store.get().settings.sync.outbox ?? []).length)).toBe(0);
    await player.evaluate(() => hunterApp.store.update((d: any) => { d.settings.sync.cursor = 0; }, 'test-setup'));
    await openApp(player);
    await expect.poll(() => player.evaluate(() => hunterApp.store.get().settings.sync.cursor)).toBeGreaterThan(0);
    expect(await total()).toBe(before + 40);
  });
});

test('the GM\'s phone offline awards the party\'s XP and reads that the player gets it when the room answers, not that it was sent', async ({ device }) => {
  // setOffline reaches the app's requests only past no service worker
  const { gm, player } = await room(device, [], { blockServiceWorker: true, allowConsole: [/ERR_INTERNET_DISCONNECTED|net::ERR|Failed to fetch/] });
  await fight(gm, player, { x: 2, y: 3 });
  await gm.evaluate(n => hunterApp.store.update((d: any) => { const rat = d.fight.rows.find((r: any) => r.name === n); rat.life = { at: 'dead' }; rat.xp = 40; }, 'test-setup'), MONSTER);
  await gm.context().setOffline(true);
  await expect.poll(() => gm.evaluate(() => hunterApp.api.sync.status())).toBe('offline');
  await combat(gm).locator('[data-end]').first().tap();
  await answerWindow(gm, 'Fight over', 'Award XP to party');
  await expect(gm.getByText(`Saved. ${HUNTER} will get the XP once the room server confirms it.`)).toBeVisible();
  await expect(gm.getByText(`XP sent to ${HUNTER}.`)).toHaveCount(0);
});

test('a player\'s cast lands with the dice the GM\'s phone rolled for each target: a blast at two rats hurts both', async ({ device }) => {
  const { gm, player } = await room(device);
  const boom = { ...abilityOf('blast', { id: abilityId('boom'), name: 'Boom' }, RULES), range: tiles(6), shape: { kind: 'radius', radius: tiles(1), ring: null }, foesOnly: true };
  await player.evaluate(a => { const s = hunterApp.store; s.update(() => { s.active().skills.push({ id: s.id('s'), name: 'Boom', type: 'active', level: 1, label: null, desc: '', ability: a }); }, 'test-setup'); }, boom);
  await expect.poll(() => gm.evaluate(() => (hunterApp.api.sync.remoteSheets() as any[]).some(r => r.data.skills.some((k: any) => k.name === 'Boom')))).toBe(true);
  await go(gm, 'combat');
  await combat(gm).locator('[data-hsel]').selectOption({ label: `${HUNTER} (player phone)` });
  await combat(gm).locator('[data-addh]').tap();
  await combat(gm).locator('[data-qline]').fill(`${MONSTER}, E, brute, x2`);
  await combat(gm).locator('[data-qadd]').tap();
  await combat(gm).locator('[data-start]').tap();
  await expect(combat(gm).locator('.cmb-row.cur')).toHaveCount(1);
  await gm.evaluate(name => hunterApp.store.update((d: any) => {
    const f = d.fight, kai = f.rows.find((r: any) => r.name === name), [a, b] = f.rows.filter((r: any) => r.kind === 'monster');
    kai.place = { x: 2, y: 0 }; a.place = { x: 2, y: 3 }; b.place = { x: 2, y: 4 };
    kai.at = f.now; kai.tie = 0; a.at = f.now + 1; b.at = f.now + 2; f.currentId = kai.id; f.log = [];
  }, 'test-setup'), HUNTER);
  await setupDoc(player, HUNTER, { x: 2, y: 0 });
  await go(player, 'combat');
  await expect(combat(player).locator('.tb-mine')).toContainText('YOUR TURN');
  // the GM's phone rolls every die at its lowest (a reaction d20 of 1: caught)
  await lowestDice(gm);
  await combat(player).locator('[data-cast="boom"]').tap();
  await answerWindow(player, /Use .+ on…/, `${MONSTER} A`);
  const lost = async (n: string) => { const r = await fightRow(gm, n); return r.sheet.hpMax - r.hp; };
  await expect.poll(() => lost(`${MONSTER} A`), { timeout: 15_000 }).toBeGreaterThan(0);
  await expect.poll(() => lost(`${MONSTER} B`)).toBeGreaterThan(0);
  expect(await lost(`${MONSTER} A`)).toBe(await lost(`${MONSTER} B`));
});

test('the GM extracts a fallen monster with a player\'s Necromancer, and the shadow that rises joins the army on the player\'s phone', async ({ device }) => {
  const { gm, player } = await room(device);
  const army = () => player.evaluate(() => hunterApp.store.active().shadows.map((s: any) => [s.name, s.grade]) as [string, string][]);
  const playerKey = await player.evaluate(() => hunterApp.api.sync.myKey(hunterApp.store.active().id));
  // Seed ONLY the GM's classHolders: the room's _holders doc must grant Necromancer to the player's phone,
  // fire the grant toast, push the sheet back, and enable shadow extraction end-to-end.
  await gm.evaluate(({ key, name }) => {
    hunterApp.store.update((d: any) => {
      d.classHolders = {
        registryId: d.classHolders.registryId,
        held: { ...d.classHolders.held, Necromancer: { kind: 'remote', sheetKey: key, name, grantId: 'cg-e2e', claimedAt: new Date().toISOString() } },
      };
    }, 'test-setup');
  }, { key: playerKey, name: HUNTER });
  await expect.poll(() => player.evaluate(() => hunterApp.store.active().job), { timeout: 20_000 }).toBe('Necromancer');
  await expect(player.locator('#toasts .toast', { hasText: 'You received the unique class Necromancer.' }).first()).toBeVisible();
  await expect.poll(() => gm.evaluate(n => (hunterApp.api.sync.remoteSheets() as any[]).find(r => r.data.name === n)?.data.job, HUNTER), { timeout: 20_000 }).toBe('Necromancer');
  await gm.evaluate(() => hunterApp.store.update((d: any) => {
    d.monsters.push({ id: 'm900', name: 'Frost Wolf', rank: 'E', type: '', archetype: 'brute', kind: 'normal', tweak: {}, abilities: [], notes: [], xp: 40, extractable: true, desc: '', statuses: [], loot: { gold: 0, items: [] } });
  }, 'test-setup'));
  await go(gm, 'bestiary');
  await gm.locator('#view-bestiary [data-addc="m900"]').tap();
  await answerWindow(gm, /Add .+ to fight/, 'Add to fight');
  await go(gm, 'combat');
  await combat(gm).locator('[data-hsel]').selectOption({ label: `${HUNTER} (player phone)` });
  await combat(gm).locator('[data-addh]').tap();
  await combat(gm).locator('.cmb-row:has-text("Frost Wolf") .cmb-pick').tap();
  await combat(gm).locator('.cmb-card [data-defeat]').tap();
  const wolf = combat(gm).locator('.cmb-card', { hasText: 'Frost Wolf' });

  await test.step('the wolf\'s card offers Extract for the player\'s Necromancer, and a natural 20 raises it', async () => {
    await expect(wolf.locator('[data-extract]')).toHaveCount(1);
    // the extraction is a check rolled on the dice tray, which draws from Math.random (src/edge/roll.ts `trayRandom`)
    await gm.evaluate(() => { Math.random = () => 0.99; });
    await wolf.locator('[data-extract]').tap();
    await answerWindow(gm, 'Shadow Extraction', 'Extract shadow');
    await expect.poll(async () => (await fightRow(gm, 'Frost Wolf')).extraction).toEqual({ at: 'gone', why: 'risen' });
    await expect(wolf.locator('[data-extract]')).toHaveCount(0);
    expect(await gm.evaluate(() => hunterApp.store.get().hunters.flatMap((h: any) => h.shadows)), 'no hunter of the GM\'s phone took it').toEqual([]);
  });

  await test.step('the player\'s phone takes the shadow into its hunter\'s army once and says ARISE', async () => {
    await expect.poll(army, { timeout: 20_000 }).toEqual([['Frost Wolf', 'Normal']]);
    await expect(player.locator('#toasts .toast', { hasText: 'joins' }).first()).toBeVisible();
  });
});

test('ending a live fight recovers fightRest fatigue on the GM\'s summary and on the player\'s sheet through vitals sync', async ({ device }) => {
  const { gm, player } = await room(device);
  await fight(gm, player, { x: 2, y: 3 });
  const startFatigue = RULES.fight.fightRest + 15;
  await gm.evaluate(({ name, fat }) => {
    const f = hunterApp.store.get().fight, row = f.rows.find((r: any) => r.name === name);
    hunterApp.store.update((d: any) => {
      const r = d.fight.rows.find((x: any) => x.id === row.id);
      r.fatigue = fat;
    }, 'test-setup');
  }, { name: HUNTER, fat: startFatigue });
  await player.evaluate(fat => hunterApp.store.update(() => { hunterApp.store.active().fatigue = fat; }, 'test-setup'), startFatigue);

  await combat(gm).locator('[data-end]').first().tap();
  const win = gm.locator('.sys-overlay.show', { hasText: 'Fight over' });
  await expect(win).toBeVisible();
  await expect(win).toContainText(`Fatigue recovered: ${HUNTER} ${RULES.fight.fightRest}.`);
  await answerWindow(gm, 'Fight over', 'End without XP');

  await expect.poll(() => player.evaluate(() => hunterApp.store.active().fatigue), { timeout: 20_000 }).toBe(15);
  await expect(player.locator('#toasts .toast', { hasText: `You recovered ${RULES.fight.fightRest} fatigue.` }).first()).toBeVisible();
});

test('an S-rank Necromancer summons an S-rank shadow with the new mana cost, GM summonMp overrides sync to the player, and Gate Clear heals resting shadows', async ({ device }) => {
  const { gm, player } = await room(device);
  const sCost = RULES.shadow.summonMp.S;
  // Seed the player as a level 70 S-rank 2:1 Necromancer (26 mana) with an S-rank Marshal at full HP, a fallen resting shadow (0 HP), and a summoned shadow at 5 HP.
  const playerKey = await player.evaluate(() => hunterApp.api.sync.myKey(hunterApp.store.active().id));
  const regId: string = await gm.evaluate(({ key, name }) => {
    hunterApp.store.update((d: any) => {
      d.classHolders = {
        registryId: d.classHolders.registryId,
        held: { ...d.classHolders.held, Necromancer: { kind: 'remote', sheetKey: key, name, grantId: 'cg-e2e', claimedAt: new Date().toISOString() } },
      };
    }, 'test-setup');
    return hunterApp.store.get().classHolders.registryId;
  }, { key: playerKey, name: HUNTER });
  await player.evaluate(registryId => {
    hunterApp.store.update(() => {
      const h = hunterApp.store.active();
      h.classes = { ...h.classes, Necromancer: { unlockedAt: new Date().toISOString(), nodes: [], registryId, grantId: 'cg-e2e' } };
      h.job = 'Necromancer';
      h.jobDone = 'Necromancer';
      h.rank = 'S';
      h.level = 70;
      h.peakLevel = 70;
      h.stats = { str: 10, agi: 10, vit: 10, ins: 10, dis: 10, pre: 156, pow: 83, ctl: 10 };
      h.mana = 26;
      h.shadows = [
        { id: hunterApp.store.id('sh'), name: 'Igris', monster: null, rank: 'S', archetype: 'brute', grade: 'Marshal', hp: 719, summoned: false, notes: '' },
        { id: hunterApp.store.id('sh'), name: 'Beru', monster: null, rank: 'D', archetype: 'brute', grade: 'Elite', hp: 0, summoned: false, notes: '' },
        { id: hunterApp.store.id('sh'), name: 'Tank', monster: null, rank: 'C', archetype: 'skirmisher', grade: 'Normal', hp: 5, summoned: true, notes: '' },
      ];
    }, 'test-setup');
  }, regId);
  await go(player, 'shadows');
  const igris = player.locator('#view-shadows .sh-card', { hasText: 'Igris' });
  const beru = player.locator('#view-shadows .sh-card', { hasText: 'Beru' });

  await test.step('player summons an S-rank shadow for 10 mana and sees the fallen resting shadow disabled at 0 HP', async () => {
    await expect(igris).toContainText(`Summon ${sCost} mana`);
    await expect(beru.locator('[data-act="summon"]')).toBeDisabled();
    await igris.locator('[data-act="summon"]').tap();
    await expect(igris.locator('[data-act="summon"]')).toHaveText('Unsummon');
    expect(await player.evaluate(() => hunterApp.store.active().mana)).toBe(26 - sCost);
  });

  await test.step('GM clearing Goblin Den for the player heals the fallen resting shadow on the player phone and leaves the summoned shadow at 5 HP', async () => {
    await go(gm, 'gates');
    const card = gm.locator('#view-gates .gate', { hasText: 'Goblin Den' });
    await gateAct(gm, card, 'clear');
    const form = card.locator('.gt-panel[data-form="clear"]');
    await expect(form).toBeVisible();
    const playerBox = form.locator('label', { hasText: HUNTER }).locator('input[type="checkbox"]');
    if (!(await playerBox.isChecked())) await playerBox.tap();
    await form.locator('button[type="submit"]').tap();
    await expect(form).toBeHidden();
    await dismissAll(gm, 4);
    const beruMax = shadowSheet({ name: 'Beru', rank: 'D', archetype: 'brute', grade: 'Elite' }, RULES).hpMax;
    await expect.poll(() => player.evaluate(() => {
      const sh = hunterApp.store.active().shadows;
      return [sh.find((s: any) => s.name === 'Beru')?.hp, sh.find((s: any) => s.name === 'Tank')?.hp];
    }), { timeout: 20_000 }).toEqual([beruMax, 5]);
    await dismissAll(player, 4);
    await expect(beru.locator('[data-act="summon"]')).toBeEnabled();
  });

  await test.step('GM override of shadow.summonMp syncs to the player Shadows view through RoomRules', async () => {
    await gm.evaluate(() => hunterApp.store.update((d: any) => {
      d.rulesOverrides = { ...(d.rulesOverrides || {}), shadow: { summonMp: { S: 12 } } };
    }, 'test-setup'));
    await expect.poll(async () => igris.innerText(), { timeout: 20_000 }).toContain('Summon 12 mana');
  });
});
