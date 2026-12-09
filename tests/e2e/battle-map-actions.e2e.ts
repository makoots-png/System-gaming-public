// Battle map combat actions (split from tests/e2e/battle-map.e2e.ts): attacks, reach, splash, dodge, potions,
// end-turn replay, double tap, busy-page quick taps, and walk-and-Strike.
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Page } from '@playwright/test';
import { HELD_WORDS, REACH_WORDS, logWords } from '../../src/core/combat/map-view.ts';
import { RULES } from '../../src/core/rules.ts';
import { SKILL_ABILITIES } from '../../src/core/registry/abilities.ts';
import { test, expect, fightRow, PHONE, onboardGM, go } from './helpers.ts';
import { HUNTER, MONSTER, combat, fight, highestDice, lowestDice, map, placeOf, ringOf, room, tapTile, tileAt, token } from './battle-map-helpers.ts';

const MOVE_AND_HIT_SHOT = process.env.MOVE_AND_HIT_SHOT || '.lead-scratch/move-and-hit.png';
/** Geared starter weapon attack name for an unclassed From scratch hunter (`NEUTRAL_SCRATCH_ITEMS` in templates.ts). */
const ATTACK = 'Iron Dagger';

test('a player 4 tiles from a rat walks 3 closer and keeps the turn, then strikes: the rat is hit and the turn passes on both phones', async ({ device }) => {
  const { gm, player } = await room(label => device(label, { viewport: PHONE }));
  const { kai, rats } = await fight(gm, player, [{ x: 2, y: 6 }]);
  await lowestDice(gm); await lowestDice(player);
  const hp = (await fightRow(gm, MONSTER)).hp;
  await expect(map(player).locator('[data-shade="stride"]').first()).toBeAttached();

  await test.step('the player walks 3 tiles toward the rat: the token moves on both phones and the turn is still theirs', async () => {
    await tapTile(player, 2, 5);
    const confirm = map(player).locator('[data-confirm]');
    await expect(confirm.locator('[data-words]')).toHaveText('Move 3 tiles. You can still act.');
    await confirm.locator('[data-go]', { hasText: 'Move' }).tap();
    for (const p of [gm, player]) await expect.poll(() => placeOf(p, kai)).toEqual([2, 5]);
    await expect(combat(player).locator('.tb-mine')).toContainText('YOUR TURN');
    await expect(combat(player).locator('.tb-mine')).toContainText('You moved. You can still act.');
    await expect(token(player, kai)).toHaveClass(/\bnow\b/);
    await expect(token(gm, kai)).toHaveClass(/\bnow\b/);
    await expect(map(player).locator('[data-hot] .mp-hb', { hasText: ATTACK })).toBeEnabled();
  });

  await test.step('the player strikes the rat from there: it loses HP and the turn passes on both phones', async () => {
    await map(player).locator('[data-hot] .mp-hb', { hasText: ATTACK }).tap();
    await tapTile(player, 2, 6);
    await expect(map(player).locator('[data-words]')).toHaveText(`Hits ${MONSTER}.`);
    await map(player).locator('[data-go]').tap();
    await expect.poll(() => fightRow(gm, MONSTER).then(r => r.hp)).toBeLessThan(hp);
    await expect(combat(player).locator('.tb-mine')).toHaveCount(0);
    for (const p of [gm, player]) await expect(token(p, rats[0]!)).toHaveClass(/\bnow\b/);
    await expect(token(gm, kai)).not.toHaveClass(/\bnow\b/);
    await mkdir(dirname(MOVE_AND_HIT_SHOT), { recursive: true });
    await player.screenshot({ path: MOVE_AND_HIT_SHOT });
  });
});

test('the GM picks a monster\'s attack: its reach shows, a hunter out of reach cannot be picked, and the one in reach is hit and its ring shrinks on both phones', async ({ device }) => {
  const { gm, player } = await room(device);
  const { kai, rats } = await fight(gm, player, [{ x: 2, y: 3 }], { x: 8, y: 2 });
  await gm.evaluate(id => hunterApp.store.update((d: any) => { d.fight.currentId = id; d.fight.rows.find((r: any) => r.id === id).at = d.fight.now; }, 'test-setup'), rats[0]!);
  await expect(token(gm, rats[0]!)).toHaveClass(/\bnow\b/);
  await lowestDice(gm);
  const ring = await ringOf(player, kai);
  await map(gm).locator('[data-hot] .mp-hb').first().tap();
  await expect(map(gm).locator('[data-shade="reach"]').first()).toBeAttached();
  await expect(token(gm, kai)).toHaveClass(/\btgt\b/);
  await tapTile(gm, 8, 2);
  await expect(map(gm).locator('[data-news]')).toHaveText('Out of reach.');
  await expect(gm.locator('#toasts .toast')).toHaveCount(0);
  await expect(map(gm).locator('[data-go]')).toBeDisabled();
  await tapTile(gm, 2, 2);
  await expect(map(gm).locator('[data-words]')).toHaveText(`Hits ${HUNTER}.`);
  await map(gm).locator('[data-go]').tap();
  for (const p of [gm, player]) await expect.poll(() => ringOf(p, kai)).toBeLessThan(ring);
});

test('a player uses Strike from the map on their turn and the rat is hit; off their turn the hotbar is refused in the line over the map', async ({ device }) => {
  const { gm, player } = await room(device);
  const { rats } = await fight(gm, player, [{ x: 2, y: 3 }]);
  await lowestDice(gm); await lowestDice(player);
  const hp = (await fightRow(gm, MONSTER)).hp;
  await map(player).locator('[data-hot] .mp-hb').first().tap();
  await tapTile(player, 2, 3);
  await expect(map(player).locator('[data-words]')).toHaveText(`Hits ${MONSTER}.`);
  await map(player).locator('[data-go]').tap();
  await expect.poll(() => fightRow(gm, MONSTER).then(r => r.hp)).toBeLessThan(hp);
  await expect(combat(player).locator('.tb-mine')).toHaveCount(0);
  await expect(token(player, rats[0]!)).toHaveClass(/\bnow\b/);
  await map(player).locator('[data-hot] .mp-hb').first().tap();
  await expect(map(player).locator('[data-news]')).toContainText('It is not your turn.');
  await expect(player.locator('#toasts .toast')).toHaveCount(0);
});

test('after a player\'s Strike both phones say over the map what it did, with the damage, and the player\'s Log holds the line', async ({ device }) => {
  const { gm, player } = await room(device);
  await fight(gm, player, [{ x: 2, y: 3 }]);
  await lowestDice(gm); await lowestDice(player);
  const hp = (await fightRow(gm, MONSTER)).hp;
  await map(player).locator('[data-hot] .mp-hb', { hasText: ATTACK }).tap();
  await tapTile(player, 2, 3);
  await map(player).locator('[data-go]').tap();
  await expect.poll(() => fightRow(gm, MONSTER).then(r => r.hp)).toBeLessThan(hp);
  const lost = hp - (await fightRow(gm, MONSTER)).hp;
  // every die at its lowest face: the rat's reaction d20 is a 1, so the attack lands as a critical hit (resolve.ts rule 7b)
  const said = `${HUNTER} used ${ATTACK} and hit ${MONSTER} for ${lost} (critical hit).`;
  for (const p of [gm, player]) await expect(map(p).locator('[data-news] p', { hasText: said })).toHaveCount(1);
  // the Log shows the GM's line as it is stored, its round in words: "Round 1: ..."
  const stored = (await gm.evaluate(() => (hunterApp.store.get().fight.log as { text: string; use?: true }[]).find(l => l.use)?.text ?? '')) as string;
  expect(stored.endsWith(said), 'the log keeps the line said over the map').toBe(true);
  await map(player).locator('[data-logtog]').tap();
  await expect(map(player).locator('[data-maplog]')).toContainText(logWords(stored));
});

test('during a foe\'s turn the player sees their own HP, mana and fatigue under the map, as the GM\'s fight has them after their Strike', async ({ device }) => {
  const { gm, player } = await room(device);
  const { rats } = await fight(gm, player, [{ x: 2, y: 3 }]);
  await lowestDice(gm); await lowestDice(player);
  const fresh = await fightRow(gm, HUNTER);
  await map(player).locator('[data-hot] .mp-hb', { hasText: ATTACK }).tap();
  await tapTile(player, 2, 3);
  await map(player).locator('[data-go]').tap();
  await expect(token(player, rats[0]!)).toHaveClass(/\bnow\b/);
  const kai = await fightRow(gm, HUNTER);
  expect(kai.fatigue, 'the attack cost fatigue, so the number under the map moved').toBeGreaterThan(fresh.fatigue);
  const now = map(player).locator('[data-now]');
  await expect(now.locator('[data-vit="hp"]')).toHaveText(`HP ${kai.hp}/${kai.sheet.hpMax}`);
  await expect(now.locator('[data-vit="mana"]')).toHaveText(`Mana ${kai.mana}/${kai.sheet.manaMax}`);
  await expect(now.locator('[data-vit="fatigue"]')).toHaveText(`Fatigue ${kai.fatigue}/${kai.sheet.fatigueMax}`);
  await expect(now).not.toContainText(MONSTER);
});

test('the bar that confirms a choice takes the hotbar\'s row and covers neither the player\'s numbers nor the map', async ({ device }) => {
  const { gm, player } = await room(device);
  await fight(gm, player, [{ x: 2, y: 3 }]);
  await map(player).locator('[data-hot] .mp-hb', { hasText: ATTACK }).tap();
  await tapTile(player, 2, 3);
  const confirm = map(player).locator('[data-confirm]');
  await expect(confirm).toBeVisible();
  const c = (await confirm.boundingBox())!, v = (await map(player).locator('[data-now]').boundingBox())!, f = (await map(player).locator('[data-frame]').boundingBox())!;
  expect(c.y, 'the confirm bar starts below the numbers').toBeGreaterThanOrEqual(v.y + v.height - 0.5);
  expect(c.y, 'the confirm bar starts below the map').toBeGreaterThanOrEqual(f.y + f.height - 0.5);
  await expect(map(player).locator('[data-vit="hp"]')).toBeVisible();
});

test('after a foe\'s attack both phones say over the map what it did to the hunter, with the damage', async ({ device }) => {
  const { gm, player } = await room(device);
  const { kai, rats } = await fight(gm, player, [{ x: 2, y: 3 }]);
  await gm.evaluate(id => hunterApp.store.update((d: any) => { d.fight.currentId = id; d.fight.rows.find((r: any) => r.id === id).at = d.fight.now; }, 'test-setup'), rats[0]!);
  await expect(token(gm, rats[0]!)).toHaveClass(/\bnow\b/);
  await expect(token(player, rats[0]!)).toHaveClass(/\bnow\b/);
  await lowestDice(gm);
  const hp = (await fightRow(gm, HUNTER)).hp;
  await map(gm).locator('[data-hot] .mp-hb').first().tap();
  await tapTile(gm, 2, 2);
  const name = (await map(gm).locator('[data-go]').textContent())!.replace(/^Use /, '');
  await map(gm).locator('[data-go]').tap();
  await expect.poll(() => fightRow(gm, HUNTER).then(r => r.hp)).toBeLessThan(hp);
  const lost = hp - (await fightRow(gm, HUNTER)).hp;
  const said = `${MONSTER} used ${name} and hit ${HUNTER} for ${lost} (critical hit).`;
  for (const p of [gm, player]) await expect(map(p).locator('[data-news] p', { hasText: said })).toHaveCount(1);
  await expect(token(player, kai)).toBeVisible();
});

test('right after a pan with a finger, a tap on Use sends the use once', async ({ device }) => {
  const { gm, player } = await room(device);
  await fight(gm, player, [{ x: 2, y: 3 }]);
  await lowestDice(gm); await lowestDice(player);
  const hp = (await fightRow(gm, MONSTER)).hp;
  await map(player).locator('[data-hot] .mp-hb').first().tap();
  await tapTile(player, 2, 3);
  await expect(map(player).locator('[data-words]')).toHaveText(`Hits ${MONSTER}.`);
  const world = map(player).locator('[data-world]'), before = await world.evaluate(w => (w as HTMLElement).style.transform);
  const f = (await map(player).locator('[data-frame]').boundingBox())!, x = f.x + f.width / 2, y = f.y + f.height / 2;
  const cdp = await player.context().newCDPSession(player);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let i = 1; i <= 4; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - 15 * i, y }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(() => world.evaluate(w => (w as HTMLElement).style.transform), { message: 'the pan moved the world before tapping Use' }).not.toBe(before);
  const panned = await world.evaluate(w => (w as HTMLElement).style.transform);
  // Chrome sends no click for a tap this soon after a pan (measured about 60 ms after it); Use acts at the finger's lift
  await map(player).locator('[data-go]').tap();
  await expect.poll(() => fightRow(gm, MONSTER).then(r => r.hp)).toBeLessThan(hp);
  await expect(map(player).locator('[data-confirm]')).toBeHidden();
  await player.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  expect(await world.evaluate(w => (w as HTMLElement).style.transform), 'the pan survived Use and was not reset to fit').toBe(panned);
  const uses = await gm.evaluate(name => (hunterApp.store.get().fight.log as { text: string }[]).filter(l => l.text.includes(name)).length, ATTACK);
  expect(uses).toBe(1);
});

test('Cancel puts an aimed ability down and spends nothing', async ({ device }) => {
  const { gm, player } = await room(device);
  await fight(gm, player, [{ x: 2, y: 3 }]);
  const before = await gm.evaluate(() => { const f = hunterApp.store.get().fight; return JSON.stringify([f.now, f.rows.map((r: any) => [r.life, r.fatigue, r.mana, r.at])]); });
  await map(player).locator('[data-hot] .mp-hb').first().tap();
  await tapTile(player, 2, 3);
  await expect(map(player).locator('[data-go]')).toBeEnabled();
  await map(player).locator('[data-cancel]').tap();
  await expect(map(player).locator('[data-confirm]')).toBeHidden();
  await expect(map(player).locator('[data-shade="reach"]')).toHaveCount(0);
  expect(await gm.evaluate(() => { const f = hunterApp.store.get().fight; return JSON.stringify([f.now, f.rows.map((r: any) => [r.life, r.fatigue, r.mana, r.at])]); })).toBe(before);
});

test('a blast aimed at a place marks who is caught and who is in its ring before Use, and after Use the hunter who outran it stands where they escaped to on both phones', async ({ device }) => {
  const { gm, player } = await room(device);
  const { kai, rats } = await fight(gm, player, [{ x: 2, y: 7 }]);
  await combat(gm).locator('[data-tools-open]').tap();
  await combat(gm).locator('[data-msel]').selectOption({ label: 'Cerberus (C boss)' });
  await combat(gm).locator('[data-addm]').tap();
  await combat(gm).locator('[data-toolsx]').tap();
  const boss = await gm.evaluate(() => {
    let id = '';
    hunterApp.store.update((d: any) => {
      const f = d.fight, b = f.rows.find((r: any) => r.name.startsWith('Cerberus'));
      b.place = { x: 10, y: 2 }; b.at = f.now; b.tie = 0; f.currentId = b.id; id = b.id;
    }, 'test-setup');
    return id;
  });
  await expect(token(gm, boss)).toHaveClass(/\bnow\b/);
  await highestDice(gm);
  await map(gm).locator('[data-hot] .mp-hb', { hasText: 'Hellfire Breath' }).tap();
  await expect(map(gm).locator('[data-shade="reach"]')).toHaveClass(/\bhostile\b/);
  // Hellfire Breath: 30 feet is a radius of 3 tiles and an outer ring to 4 (abilities.ts, RULES.fight.abilityKinds.blast);
  // aimed at (2, 3), the hunter at (2, 2) is 1 away and the rat at (2, 7) is 4 away. The map framed the boss when its turn
  // came, at a thumb's zoom where (2, 3) is off a phone's screen: the GM zooms out first
  const f = (await map(gm).locator('[data-frame]').boundingBox())!;
  await gm.mouse.move(f.x + f.width / 2, f.y + f.height / 2);
  for (let i = 0; i < 6; i++) await gm.mouse.wheel(0, 100);
  await tapTile(gm, 2, 3);
  await expect(map(gm).locator('[data-shade="splash"]')).toBeAttached();
  await expect(map(gm).locator('[data-shade="ring"]')).toBeAttached();
  await expect(token(gm, kai).locator('.mp-mark')).toHaveText('Caught');
  await expect(token(gm, rats[0]!).locator('.mp-mark')).toHaveText('Outer ring');
  await expect(map(gm).locator('[data-words]')).toHaveText(`Hits ${HUNTER}. In outer ring (reduced damage): ${MONSTER}.`);
  await map(gm).locator('[data-go]').tap();
  // Kai outran the blast and picks where to dodge on their phone (one tap confirms the nearest safe tile)
  const dodgeGo = map(player).locator('[data-confirm] [data-go]');
  await expect(dodgeGo).toHaveText('Dodge here');
  await dodgeGo.tap();
  await expect.poll(() => fightRow(gm, HUNTER).then(r => r.place.x !== 2 || r.place.y !== 2)).toBe(true);
  const escaped = await fightRow(gm, HUNTER).then(r => [r.place.x, r.place.y]);
  // out of the ring: more than 4 tiles from (2, 3) by 5-10-5
  const [ex, ey] = escaped as [number, number], dx = Math.abs(ex - 2), dy = Math.abs(ey - 3);
  expect(Math.max(dx, dy) + Math.floor(Math.min(dx, dy) / 2)).toBeGreaterThan(4);
  for (const p of [gm, player]) await expect.poll(() => placeOf(p, kai)).toEqual(escaped);
});

test('a player uses a Health Potion from the More drawer on the map: one leaves the bag and their HP rises on both phones', async ({ device }) => {
  const { gm, player } = await room(device);
  // the shop's Health Potion (E) (items.ts SHOP_ITEMS), two of them in the player's bag
  await player.evaluate(() => {
    const potion = hunterApp.api.inventory.shop().find((i: any) => i.name === 'Health Potion (E)');
    hunterApp.api.inventory.addItem(hunterApp.store.active().id, { kind: 'ref', defId: potion.defId, qty: 2 });
  });
  await expect.poll(() => gm.evaluate(name => {
    const r = hunterApp.api.sync.remoteSheets().find((x: any) => x.data && x.data.name === name);
    return !!r && hunterApp.api.inventory.bag(r.data).some((i: any) => i.name === 'Health Potion (E)');
  }, HUNTER)).toBe(true);
  await fight(gm, player, [{ x: 10, y: 10 }]);
  await gm.evaluate(name => hunterApp.store.update((d: any) => { const r = d.fight.rows.find((x: any) => x.name === name); r.life = { at: 'up', hp: r.life.hp - 25 }; }, 'test-setup'), HUNTER);
  const hp = (await fightRow(gm, HUNTER)).hp;
  const potions = () => player.evaluate(() => hunterApp.api.inventory.bag(hunterApp.store.active()).find((i: any) => i.name === 'Health Potion (E)')?.qty ?? 0);
  const had = await potions();
  expect(had).toBeGreaterThan(0);
  await map(player).locator('[data-more]').tap();
  await map(player).locator('[data-drawer] .mp-hb', { hasText: 'Health Potion (E)' }).tap();
  await expect(map(player).locator('[data-go]')).toBeEnabled();
  await map(player).locator('[data-go]').tap();
  await expect.poll(potions).toBe(had - 1);
  await expect.poll(() => fightRow(gm, HUNTER).then(r => r.hp)).toBeGreaterThan(hp);
  await expect(token(player, (await fightRow(gm, HUNTER)).id)).toHaveAttribute('aria-label', new RegExp(`HP ${(await fightRow(gm, HUNTER)).hp} of`));
});

test('a player with nothing to do taps End turn on the map and the rat\'s turn comes on both phones; the same pass sent again changes nothing', async ({ device }) => {
  const { gm, player } = await room(device);
  const { kai, rats } = await fight(gm, player, [{ x: 10, y: 10 }]);
  const sent: any[] = [];
  await player.exposeFunction('__passSent', (p: any) => { sent.push(p); });
  await player.evaluate(() => { const S = hunterApp.api.sync, post = S.post; S.post = (ev: any, o: any) => { if (ev.type === 'pass') (window as any).__passSent(ev.payload); return post(ev, o); }; });
  await expect(map(gm).locator('[data-pass]')).toHaveCount(0);
  await map(player).locator('[data-pass]').tap();
  for (const p of [gm, player]) await expect(token(p, rats[0]!)).toHaveClass(/\bnow\b/);
  await expect(combat(player).locator('.tb-mine')).toHaveCount(0);
  await expect(map(player).locator('[data-pass]')).toHaveCount(0);
  const after = await gm.evaluate(() => JSON.stringify(hunterApp.store.get().fight));
  expect(sent).toHaveLength(1);
  await player.evaluate(p => hunterApp.api.sync.post(hunterApp.api.sync.event('pass', { by: p.by, at: p.at })), sent[0]);
  await player.evaluate(n => hunterApp.api.dice.roll('1d20', { label: 'after the replay', who: n }), HUNTER);
  // a roll sent after it reaches the GM's Table feed after it, so by then the GM's phone has read the replay
  await expect.poll(() => gm.evaluate(() => Object.keys(sessionStorage).some(k => k.endsWith('-feed') && (sessionStorage.getItem(k) ?? '').includes('after the replay'))), { timeout: 15_000 }).toBe(true);
  expect(await gm.evaluate(() => JSON.stringify(hunterApp.store.get().fight))).toBe(after);
  await expect(token(gm, kai)).not.toHaveClass(/\bnow\b/);
});

test('a double tap frames the map and chooses no tile', async ({ device }) => {
  const { gm, player } = await room(device);
  await fight(gm, player, [{ x: 10, y: 10 }]);
  await expect(map(player).locator('[data-shade="stride"]').first()).toBeAttached();
  const p = await tileAt(player, 4, 2);
  await player.mouse.dblclick(p.x, p.y);
  await expect(map(player).locator('[data-confirm]')).toBeHidden();
  await expect(map(player).locator('[data-shade="path"], [data-path]')).toHaveCount(0);
  await tapTile(player, 4, 2);
  await expect(map(player).locator('[data-confirm] [data-words]')).toHaveText('Move 2 tiles. You can still act.');
});

/**
 * A tap on `el` whose lift happened 100 ms after its press (the events' own times, set by CDP) but reaches the page only
 * after `held` shows the page ran the hold timer first: what a busy phone does to a quick tap. The times are given, so
 * the tap is the same on a quiet box and a loaded one.
 */
async function lateLiftTap(page: Page, el: ReturnType<Page['locator']>, held: () => Promise<void>): Promise<void> {
  const b = (await el.boundingBox())!, at = { x: b.x + b.width / 2, y: b.y + b.height / 2 }, cdp = await page.context().newCDPSession(page);
  const t0 = Date.now() / 1000;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at], timestamp: t0 });
  await held();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [], timestamp: t0 + 0.1 });
}

test('on a page too busy to hear a quick tap on a hotbar slot before its hold time, the tap still picks it', async ({ device }) => {
  const { gm, player } = await room(device);
  await fight(gm, player, [{ x: 2, y: 3 }]);
  const slot = map(player).locator('[data-hot] .mp-hb').first();
  await lateLiftTap(player, slot, () => expect(map(player).locator('[data-mapdt]')).not.toBeEmpty());
  await expect(slot).toHaveAttribute('aria-pressed', 'true');
  await expect(map(player).locator('[data-mapdt]')).toBeEmpty();
});

test('on a page too busy to hear the GM\'s quick tap on a monster before the hold time, the tap still opens its card', async ({ device }) => {
  const { gm, player } = await room(device);
  const { rats } = await fight(gm, player, [{ x: 6, y: 6 }]);
  await lateLiftTap(gm, token(gm, rats[0]!), () => expect(token(gm, rats[0]!)).toHaveClass(/\blifted\b/));
  await expect(combat(gm).locator('[data-cardbox]')).toHaveClass(/\bsheet\b/);
});

test('a player taps a rat out of Strike\'s reach with Strike picked: the map draws the walk and its end, and one confirm walks in and strikes on both phones', async ({ device }) => {
  const { gm, player } = await room(device);
  const { kai, rats } = await fight(gm, player, [{ x: 2, y: 6 }]);
  await lowestDice(gm); await lowestDice(player);
  const hp = (await fightRow(gm, MONSTER)).hp;
  await map(player).locator('[data-hot] .mp-hb', { hasText: ATTACK }).tap();
  await tapTile(player, 2, 6);
  // a strike reaches one tile; of the tiles beside the rat, (1, 5), (2, 5) and (3, 5) are each three steps of the
  // stride, and the walk ends on the first top to bottom, left to right (map-view.ts `endsFor`)
  const confirm = map(player).locator('[data-confirm]');
  await expect(confirm.locator('[data-words]')).toHaveText(`Walk 3 tiles, then use ${ATTACK} on ${MONSTER}.`);
  await expect(confirm.locator('[data-go]')).toHaveText('Walk and use');
  await expect(map(player).locator('[data-dtile="1,5"]')).toHaveCount(1);
  await expect(map(player).locator('[data-shade="way"]')).toHaveCount(1);
  await confirm.locator('[data-go]').tap();
  for (const p of [gm, player]) await expect.poll(() => placeOf(p, kai)).toEqual([1, 5]);
  await expect.poll(() => fightRow(gm, MONSTER).then(r => r.hp)).toBeLessThan(hp);
  for (const p of [gm, player]) await expect(token(p, rats[0]!)).toHaveClass(/\bnow\b/);
  const lost = hp - (await fightRow(gm, MONSTER)).hp;
  await expect(map(player).locator('[data-news] p', { hasText: `${HUNTER} used ${ATTACK} and hit ${MONSTER} for ${lost} (critical hit).` })).toHaveCount(1);
  const strikes = await gm.evaluate(name => (hunterApp.store.get().fight.log as { text: string }[]).filter(l => l.text.includes(`used ${name}`)).length, ATTACK);
  expect(strikes, 'one confirm sent one attack').toBe(1);
});

test('a player who chose a walk and a Strike taps another tile of the walk beside the rat and walks there instead; a tile from which Strike would not reach says so', async ({ device }) => {
  const { gm, player } = await room(device);
  const { kai } = await fight(gm, player, [{ x: 2, y: 6 }]);
  await lowestDice(gm); await lowestDice(player);
  await map(player).locator('[data-hot] .mp-hb', { hasText: ATTACK }).tap();
  await tapTile(player, 2, 6);
  await expect(map(player).locator('[data-dtile="1,5"]')).toHaveCount(1);
  await tapTile(player, 3, 5);
  await expect(map(player).locator('[data-dtile="3,5"]')).toHaveCount(1);
  await expect(map(player).locator('[data-confirm] [data-words]')).toHaveText(`Walk 3 tiles, then use ${ATTACK} on ${MONSTER}.`);
  await tapTile(player, 2, 3);
  await expect(map(player).locator('[data-news]')).toContainText(REACH_WORDS.noReach(ATTACK, MONSTER));
  await expect(map(player).locator('[data-dtile="3,5"]')).toHaveCount(1);
  await map(player).locator('[data-confirm] [data-go]').tap();
  for (const p of [gm, player]) await expect.poll(() => placeOf(p, kai)).toEqual([3, 5]);
});

test('when the GM\'s fight refuses the walk of a walk and a Strike, the Strike is not sent, the player is told why, and the turn is still theirs', async ({ device }) => {
  const { gm, player } = await room(device);
  const { kai, rats } = await fight(gm, player, [{ x: 2, y: 6 }, { x: 1, y: 5 }]);
  // the second rat hides where the party cannot see it, on the tile the walk would end on: the player's map does not hold it
  await gm.evaluate(id => hunterApp.store.update((d: any) => {
    const r = d.fight.rows.find((x: any) => x.id === id);
    r.statuses = [...r.statuses, { key: 'veil', def: { label: 'Veiled', desc: '', ops: [{ op: 'hidden', level: 5, start: 'anywhere', ends: { hurt: true, revealed: true, dealt: true } }] }, source: { id: null, tier: 0 }, until: null, since: d.fight.now, settledAt: d.fight.now }];
  }, 'test-setup'), rats[1]!);
  await expect(token(player, rats[1]!)).toHaveCount(0);
  const target = (await gm.evaluate(id => hunterApp.store.get().fight.rows.find((r: any) => r.id === id).name, rats[0]!)) as string;
  const hp = (await gm.evaluate(id => hunterApp.store.get().fight.rows.find((r: any) => r.id === id).life.hp, rats[0]!)) as number;
  await map(player).locator('[data-hot] .mp-hb', { hasText: ATTACK }).tap();
  await tapTile(player, 2, 6);
  await expect(map(player).locator('[data-dtile="1,5"]')).toHaveCount(1);
  await map(player).locator('[data-confirm] [data-go]').tap();
  await expect(map(player).locator('[data-news]')).toContainText(HELD_WORDS.walk(ATTACK));
  expect(await gm.evaluate(id => hunterApp.store.get().fight.rows.find((r: any) => r.id === id).life.hp, rats[0]!), `${target} was not struck`).toBe(hp);
  expect(await placeOf(gm, kai)).toEqual([2, 2]);
  await expect(combat(player).locator('.tb-strip')).toHaveClass(/\btb-mine\b/);
  await expect(token(gm, kai)).toHaveClass(/\bnow\b/);
});

test('optimistic ghost and 1-slot buffer: Move shows a frame-1 ghost, queueing Strike during walk shows a queued target lock and fires automatically on confirmation (static under reduced motion)', async ({ device }) => {
  const { gm, player } = await room(label => device(label, label === 'gm'
    ? { viewport: PHONE, blockServiceWorker: true, allowConsole: [/ERR_INTERNET_DISCONNECTED|net::ERR|Failed to fetch/] }
    : { viewport: PHONE }));
  const { kai, rats } = await fight(gm, player, [{ x: 2, y: 6 }]);
  await lowestDice(gm); await lowestDice(player);
  const hp = (await fightRow(gm, MONSTER)).hp;
  // Count posted cast events to prove at most one command is in flight while the walk is pending
  await player.evaluate(() => {
    const S = hunterApp.api.sync as any, orig = S.post.bind(S);
    (window as any).__u5Posted = [] as string[];
    S.post = (ev: any, o?: any) => { if (ev?.type) (window as any).__u5Posted.push(ev.type); return orig(ev, o); };
  });

  // Hold GM offline while player taps Move -> immediately picks Strike -> queues on the rat
  await gm.context().setOffline(true);
  await tapTile(player, 2, 5);
  await expect(map(player).locator('[data-go]', { hasText: 'Move' })).toBeVisible();
  await map(player).locator('[data-go]', { hasText: 'Move' }).tap();

  // Frame-1 destination ghost appears at (2, 5) while Move waits
  const ghost = map(player).locator(`.mp-ghost[data-ghost="${kai}"][data-gx="2"][data-gy="5"]`);
  await expect(ghost).toHaveCount(1);

  // Immediately pick Strike and aim at the rat from the projected destination (2, 5)
  await map(player).locator('[data-hot] .mp-hb', { hasText: ATTACK }).tap();
  await tapTile(player, 2, 6);
  const goBtn = map(player).locator('[data-confirm] [data-go]');
  await expect(goBtn).toHaveText(`Queue ${ATTACK}`);
  await expect(goBtn).toBeEnabled();
  await goBtn.tap();

  // Queued target lock ring + plain queued bar show; still only 'step' has been posted (at most 1 command in flight)
  const queuedRing = map(player).locator(`.mp-pending-tgt[data-pending-tgt="${rats[0]!}"][data-queued="true"]`);
  await expect(queuedRing).toHaveCount(1);
  await expect(queuedRing.locator('.mp-pending-tag')).toHaveText('Queued');
  await expect(map(player).locator('[data-confirm] [data-words]')).toHaveText(`Queued: ${ATTACK} on ${MONSTER}.`);
  expect(await player.evaluate(() => (window as any).__u5Posted as string[])).toEqual(['step']);

  // Under reduced motion, both ghost and ring are static (no pulse animation)
  const reducedAnim = await player.evaluate(() => {
    document.documentElement.dataset['motion'] = 'reduce';
    const g = document.querySelector('#view-combat .mp-ghost-disc');
    const r = document.querySelector('#view-combat .mp-pending-ring');
    const res = { ghost: g ? getComputedStyle(g).animationName : null, ring: r ? getComputedStyle(r).animationName : null };
    delete document.documentElement.dataset['motion'];
    return res;
  });
  expect(reducedAnim).toEqual({ ghost: 'none', ring: 'none' });

  // Bring GM back online: Move lands, queued Strike flushes automatically, ghost & pending ring clear
  await gm.context().setOffline(false);
  for (const p of [gm, player]) await expect.poll(() => placeOf(p, kai), { timeout: 15_000 }).toEqual([2, 5]);
  await expect.poll(() => fightRow(gm, MONSTER).then(r => r.hp), { timeout: 15_000 }).toBeLessThan(hp);
  await expect(map(player).locator('.mp-ghost')).toHaveCount(0);
  await expect(map(player).locator('.mp-pending-tgt')).toHaveCount(0);
  expect(await player.evaluate(() => (window as any).__u5Posted as string[])).toEqual(['step', 'cast']);
});

test('when a walk with a buffered Strike is refused by the GM, both the ghost and queued Strike roll back cleanly and the turn stays the player\'s', async ({ device }) => {
  const { gm, player } = await room(label => device(label, label === 'gm'
    ? { viewport: PHONE, blockServiceWorker: true, allowConsole: [/ERR_INTERNET_DISCONNECTED|net::ERR|Failed to fetch/] }
    : { viewport: PHONE }));
  const { kai, rats } = await fight(gm, player, [{ x: 2, y: 6 }, { x: 2, y: 5 }]);
  // Hide the second rat on (2, 5) so the player does not see it and the GM refuses the walk
  await gm.evaluate(id => hunterApp.store.update((d: any) => {
    const r = d.fight.rows.find((x: any) => x.id === id);
    r.statuses = [...r.statuses, { key: 'veil', def: { label: 'Veiled', desc: '', ops: [{ op: 'hidden', level: 5, start: 'anywhere', ends: { hurt: true, revealed: true, dealt: true } }] }, source: { id: null, tier: 0 }, until: null, since: d.fight.now, settledAt: d.fight.now }];
  }, 'test-setup'), rats[1]!);
  await expect(token(player, rats[1]!)).toHaveCount(0);
  const hp = (await gm.evaluate(id => hunterApp.store.get().fight.rows.find((r: any) => r.id === id).life.hp, rats[0]!)) as number;

  await gm.context().setOffline(true);
  await tapTile(player, 2, 5);
  await map(player).locator('[data-go]', { hasText: 'Move' }).tap();
  await expect(map(player).locator('.mp-ghost')).toHaveCount(1);
  await map(player).locator('[data-hot] .mp-hb', { hasText: ATTACK }).tap();
  await tapTile(player, 2, 6);
  await map(player).locator('[data-confirm] [data-go]', { hasText: `Queue ${ATTACK}` }).tap();
  await expect(map(player).locator('.mp-pending-tgt[data-queued="true"]')).toHaveCount(1);

  // GM reconnects and refuses the walk: ghost + queued ring roll back cleanly, rat untouched, still YOUR TURN
  await gm.context().setOffline(false);
  await expect(map(player).locator('[data-news]')).toContainText(HELD_WORDS.walk(ATTACK), { timeout: 15_000 });
  await expect(map(player).locator('.mp-ghost')).toHaveCount(0);
  await expect(map(player).locator('.mp-pending-tgt')).toHaveCount(0);
  await expect(map(player).locator('[data-confirm]')).toBeHidden();
  expect(await gm.evaluate(id => hunterApp.store.get().fight.rows.find((r: any) => r.id === id).life.hp, rats[0]!)).toBe(hp);
  expect(await placeOf(gm, kai)).toEqual([2, 2]);
  await expect(combat(player).locator('.tb-strip')).toHaveClass(/\btb-mine\b/);
});

test('picking a self-aimed ability redraws a nearby zone label cleanly and matches a forced full draw (MT-1)', async ({ device }) => {
  const gm = (await device('gm-mt1', { viewport: { width: 1280, height: 800 } })).page;
  await onboardGM(gm);
  const mendAb = SKILL_ABILITIES['Mending Aura'](RULES);
  await gm.evaluate((ab) => {
    hunterApp.store.update((d: any) => {
      const h = d.hunters[0];
      h.name = 'Aria Vance';
      h.figure = '';
      h.skills = [{ id: 'sk1', name: 'Mending Aura', type: 'active', desc: 'Healing aura.', level: 1, label: null, ability: ab }];
    }, 'setup-mt1');
  }, mendAb);
  await go(gm, 'combat');
  await combat(gm).locator('[data-hsel]').selectOption({ label: 'Aria Vance' });
  await combat(gm).locator('[data-addh]').tap();
  await combat(gm).locator('[data-qline]').fill(`${MONSTER} x1, E, brute`);
  await combat(gm).locator('[data-qadd]').tap();
  await combat(gm).locator('[data-start]').tap();
  await expect(map(gm).locator('.mp-tok.now')).toHaveCount(1);

  await gm.evaluate(() => {
    hunterApp.store.update((d: any) => {
      const f = d.fight;
      const aria = f.rows.find((r: any) => r.side === 'party');
      const foe = f.rows.find((r: any) => r.side === 'foe');
      aria.place = { x: 3, y: 2 };
      aria.figure = null;
      foe.place = { x: 8, y: 8 };
      f.currentId = aria.id;
      aria.at = f.now;
      foe.at = f.now + 100;
      f.zones = [{
        id: 'z1',
        name: 'Poison Cloud',
        ground: { kind: 'tiles', tiles: [{ x: 4, y: 3 }, { x: 5, y: 3 }] },
        owner: null,
        spares: null,
        tier: 0,
        until: null,
        endsWithOwner: false,
        ops: [],
      }];
    }, 'setup-mt1-zone');
  });

  await expect(map(gm).locator('[data-zlabels]')).toContainText('Poison Cloud');
  const beforeZ = await map(gm).locator('[data-zlabels]').innerHTML();

  // Pick self-aimed Mending Aura: widens Aria's plate from "Aria" to "Aria Vance" and shifts Poison Cloud's label.
  await map(gm).locator('[data-hot] .mp-hb', { hasText: 'Mending Aura' }).tap();
  await expect(map(gm).locator('[data-tokens] .mp-tok.party .mp-name')).toHaveText('Aria Vance');
  const afterPickTokens = await map(gm).locator('[data-tokens]').innerHTML();
  const afterPickZones = await map(gm).locator('[data-zlabels]').innerHTML();
  expect(afterPickZones).not.toBe(beforeZ);

  // Force a full draw by toggling Grid twice and assert identical token and zone-label markup.
  await map(gm).locator('[data-grid]').tap();
  await map(gm).locator('[data-grid]').tap();
  expect(await map(gm).locator('[data-tokens]').innerHTML()).toBe(afterPickTokens);
  expect(await map(gm).locator('[data-zlabels]').innerHTML()).toBe(afterPickZones);
});
