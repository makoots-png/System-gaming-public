// The battle map (src/views/map.js, its scene from src/core/combat/map-view.ts) on the GM's phone and a player's: the
// same tokens on both, layout and framing, a move picked from the movement area and confirmed, the GM's long-press
// drag, a pan, view switching, See as, and hotbar trace. Combat actions live in tests/e2e/battle-map-actions.e2e.ts.
import type { Page } from '@playwright/test';
import { RULES } from '../../src/core/rules.ts';
import { abilityId } from '../../src/core/combat/ability-types.ts';
import { abilityOf } from '../../src/core/registry/ability-kinds.ts';
import { test, expect, setupGoblinDenGM, go, fightRow, answerWindow, chooseList, startGoblinDenFight } from './helpers.ts';
import { BRAKK, HUNTER, MONSTER, combat, fight, fightNow, lowestDice, map, placeOf, room, tapTile, tileAt, token } from './battle-map-helpers.ts';

test('a player who taps the Fight tab as the GM\'s fight arrives is on the Fight tab', async ({ device }) => {
  const { gm, player } = await room(device);
  await go(player, 'status');
  // a tab's link sets the hash and its hashchange comes in a later task: the poll that brings the fight lands between
  await player.evaluate(() => {
    const was = JSON.stringify(hunterApp.api.sync.doc('fight'));
    let armed = true;
    hunterApp.on('sync:sheets', () => {
      if (!armed || JSON.stringify(hunterApp.api.sync.doc('fight')) === was) return;
      armed = false; location.hash = '#/combat';
    });
  });
  await go(gm, 'combat');
  await combat(gm).locator('[data-hsel]').selectOption({ label: `${HUNTER} (player phone)` });
  await combat(gm).locator('[data-addh]').tap();
  await combat(gm).locator('[data-qline]').fill(`${MONSTER} x1, E, brute`);
  await combat(gm).locator('[data-qadd]').tap();
  await combat(gm).locator('[data-start]').tap();
  await expect(combat(player)).toBeVisible();
  await expect(combat(player).locator('[data-panel="table-hud"]')).toBeVisible();
  expect(await player.evaluate(() => location.hash)).toBe('#/combat');
});

test('on a 360 by 640 phone the player\'s map opens on the fight with tokens a thumb can hit, names under them, and the hotbar on the first screen', async ({ device }) => {
  const { gm, player } = await room(label => device(label, label === 'player' ? { viewport: { width: 360, height: 640 } } : {}));
  const { kai, rats } = await fight(gm, player, [{ x: 6, y: 3 }]);
  await player.evaluate(() => scrollTo(0, 0));
  const nav = (await player.locator('.nav-bottom').boundingBox())!;
  const hot = (await map(player).locator('[data-hot]').boundingBox())!, frame = (await map(player).locator('[data-frame]').boundingBox())!;
  expect(hot.y + hot.height, 'the hotbar ends above the bottom bar with the page at its top').toBeLessThanOrEqual(nav.y);
  expect(frame.height, 'the map takes the room left, not a sliver').toBeGreaterThanOrEqual(200);
  for (const id of [kai, rats[0]!]) {
    const t = (await token(player, id).boundingBox())!;
    expect(Math.min(t.width, t.height), 'a token is at least 44 px').toBeGreaterThanOrEqual(44);
    expect(t.x >= frame.x && t.x + t.width <= frame.x + frame.width && t.y >= frame.y && t.y + t.height <= frame.y + frame.height, 'both bodies are in the frame').toBe(true);
  }
  await expect(token(player, kai).locator('.mp-name')).toHaveText('Kai');
  await expect(token(player, rats[0]!).locator('.mp-name')).toHaveText('Rat');
});

test('a player who opened the map on a foe\'s turn still has End turn above the bottom bar when the turn comes to them', async ({ device }) => {
  const { gm, player } = await room(label => device(label, label === 'player' ? { viewport: { width: 360, height: 640 } } : {}));
  const { kai } = await fight(gm, player, [{ x: 6, y: 3 }]);
  await map(player).locator('[data-pass]').tap();
  await expect(token(gm, kai)).not.toHaveClass(/\bnow\b/);
  await expect(combat(player).locator('.tb-mine')).toHaveCount(0);
  await test.step('the player opens the app again while the rat acts: the map frames with no YOUR TURN line over it', async () => {
    await player.reload();
    await player.waitForFunction(() => window.hunterApp && document.querySelectorAll('#nav-top a').length > 0);
    await go(player, 'combat');
    await expect(map(player).locator('.mp-tok')).toHaveCount(2);
  });
  await combat(gm).locator('[data-next], [data-fk="next"]').first().tap();
  await expect(combat(player).locator('.tb-mine')).toContainText('YOUR TURN');
  // the line over the map pushed the frame down: the frame gives the height back, so the hotbar stays on the first screen
  await expect.poll(async () => {
    await player.evaluate(() => scrollTo(0, 0));
    const end = await map(player).locator('[data-pass]').boundingBox(), nav = await player.locator('.nav-bottom').boundingBox();
    return end && nav ? end.y + end.height <= nav.y : false;
  }, { message: 'End turn is above the bottom bar' }).toBe(true);
});

for (const [width, height] of [[360, 640], [390, 844]] as const) {
  test(`on a ${width} px phone a player's turn with two abilities shows End turn whole on the first screen, and the bar fades where it scrolls`, async ({ device }) => {
    const { gm, player } = await room(label => device(label, label === 'player' ? { viewport: { width, height } } : {}));
    const fester = abilityOf('curse', { id: abilityId('fester'), name: 'Fester' }, RULES);
    await player.evaluate(a => { const s = hunterApp.store; s.update(() => { s.active().skills.push({ id: s.id('s'), name: 'Fester', type: 'active', level: 1, label: null, desc: '', ability: a }); }, 'test-setup'); }, fester);
    await expect.poll(() => gm.evaluate(() => (hunterApp.api.sync.remoteSheets() as any[]).some(r => r.data.skills.some((k: any) => k.name === 'Fester')))).toBe(true);
    await fight(gm, player, [{ x: 6, y: 3 }]);
    await player.evaluate(() => scrollTo(0, 0));
    const hot = map(player).locator('[data-hot]');
    await expect(hot.locator('.mp-hb', { hasText: 'Fester' })).toHaveCount(1);
    await expect(hot.locator('[data-more]')).toHaveCount(1);
    const end = (await hot.locator('[data-pass]').boundingBox())!, nav = (await player.locator('.nav-bottom').boundingBox())!;
    expect(end.x >= 0 && end.x + end.width <= width, 'End turn is whole across the screen').toBe(true);
    expect(end.y + end.height, 'End turn is above the bottom bar').toBeLessThanOrEqual(nav.y);
    expect(end.height, 'End turn is a 44 px target').toBeGreaterThanOrEqual(44);
    const slots = hot.locator('[data-slots]');
    await expect.poll(() => slots.evaluate(el => [el.scrollWidth > el.clientWidth + 1, el.classList.contains('cut')]), { message: 'the bar fades at its edge exactly when it scrolls' })
      .toEqual(await slots.evaluate(el => [el.scrollWidth > el.clientWidth + 1, el.scrollWidth > el.clientWidth + 1]));
  });
}

test('on a 360 px phone with two abilities and a Health Potion, the potion button is visible, unclipped, readable, and at least 44 px', async ({ device }) => {
  const { gm, player } = await room(label => device(label, label === 'player' ? { viewport: { width: 360, height: 640 } } : {}));
  const fester = abilityOf('curse', { id: abilityId('fester'), name: 'Fester' }, RULES);
  await player.evaluate(a => {
    const s = hunterApp.store;
    s.update(() => { s.active().skills.push({ id: s.id('s'), name: 'Fester', type: 'active', level: 1, label: null, desc: '', ability: a }); }, 'test-setup');
    const pot = hunterApp.api.inventory.shop().find((i: any) => i.name === 'Health Potion (E)');
    hunterApp.api.inventory.addItem(s.active().id, pot.grant);
  }, fester);
  await expect.poll(() => gm.evaluate(() => (hunterApp.api.sync.remoteSheets() as any[]).some(r => r.data.skills.some((k: any) => k.name === 'Fester') && hunterApp.api.inventory.bag(r.data).some((i: any) => i.name === 'Health Potion (E)')))).toBe(true);
  await fight(gm, player, [{ x: 6, y: 3 }]);
  await player.evaluate(() => scrollTo(0, 0));
  const hot = map(player).locator('[data-hot]');
  const potBtn = hot.locator('.mp-hb', { hasText: 'Health Potion (E)' });
  await expect(potBtn).toBeVisible();
  await expect(potBtn).toContainText('1 left');
  const box = (await potBtn.boundingBox())!, nav = (await player.locator('.nav-bottom').boundingBox())!;
  expect(box.width, 'potion button tap width is at least 44 px').toBeGreaterThanOrEqual(44);
  expect(box.height, 'potion button tap height is at least 44 px').toBeGreaterThanOrEqual(44);
  expect(box.x >= 0 && box.x + box.width <= 360, 'potion button is unclipped within the 360 px viewport').toBe(true);
  expect(box.y + box.height, 'potion button ends above the bottom bar').toBeLessThanOrEqual(nav.y);
  // Not clipped inside a horizontal scroll container
  const clipped = await potBtn.evaluate(el => {
    const sc = el.closest('[data-slots]');
    if (!sc) return false;
    const r = el.getBoundingClientRect(), sr = sc.getBoundingClientRect();
    return r.left < sr.left - 1 || r.right > sr.right + 1;
  });
  expect(clipped, 'potion button is not clipped by horizontal hotbar scroll').toBe(false);
});

test('the GM and the player see the same tokens on the map, the player\'s own marked as theirs', async ({ device }) => {
  const { gm, player } = await room(device);
  const { kai, rats } = await fight(gm, player, [{ x: 2, y: 4 }]);
  for (const p of [gm, player]) {
    expect(await placeOf(p, kai)).toEqual([2, 2]);
    expect(await placeOf(p, rats[0]!)).toEqual([2, 4]);
    await expect(token(p, rats[0]!)).toHaveClass(/\bfoe\b/);
  }
  await expect(token(player, kai)).toHaveClass(/\bmine\b/);
  await expect(token(player, kai)).toHaveAttribute('aria-label', new RegExp(`^${HUNTER}, HP \\d+ of \\d+, their turn`));
  await expect(token(gm, rats[0]!)).toHaveAttribute('aria-label', /^Cave Rat, healthy/);
});

test('a player taps a tile inside their movement area and confirms, and their token is on that tile on both phones', async ({ device }) => {
  const { gm, player } = await room(device);
  const { kai } = await fight(gm, player, [{ x: 10, y: 10 }]);
  await expect(map(player).locator('[data-shade="stride"]').first()).toBeAttached();
  await tapTile(player, 4, 2);
  const confirm = map(player).locator('[data-confirm]');
  await expect(confirm.locator('[data-words]')).toHaveText('Move 2 tiles. You can still act.');
  await confirm.locator('[data-go]', { hasText: 'Move' }).tap();
  await expect.poll(() => fightRow(gm, HUNTER).then(r => [r.place.x, r.place.y])).toEqual([4, 2]);
  for (const p of [gm, player]) await expect.poll(() => placeOf(p, kai)).toEqual([4, 2]);
});

test('on a short 390 by 640 phone screen the YOUR TURN subline stays visible before and after the free move', async ({ device }) => {
  const { gm, player } = await room(label => device(label, label === 'player' ? { viewport: { width: 390, height: 640 } } : {}));
  const { kai } = await fight(gm, player, [{ x: 2, y: 6 }]);
  const subline = combat(player).locator('.tb-mine small');
  await expect(subline).toBeVisible();
  await expect(subline).toHaveText('You can move and act.');
  const beforeBox = (await subline.boundingBox())!;
  expect(beforeBox.height, 'the YOUR TURN subline has non-zero rendered height').toBeGreaterThan(0);
  await player.evaluate(() => scrollTo(0, 0));
  const hot = (await map(player).locator('[data-hot]').boundingBox())!, nav = (await player.locator('.nav-bottom').boundingBox())!;
  expect(hot.y + hot.height, 'the hotbar stays above the bottom bar on a 640 px tall screen').toBeLessThanOrEqual(nav.y);

  await tapTile(player, 2, 4);
  await map(player).locator('[data-confirm] [data-go]', { hasText: 'Move' }).tap();
  for (const p of [gm, player]) await expect.poll(() => placeOf(p, kai)).toEqual([2, 4]);
  await expect(subline).toBeVisible();
  await expect(subline).toHaveText('You moved. You can still act.');
});

test('the player\'s map keeps one place and size on their turn and on a foe\'s, at least 560 px tall on a 390 by 844 phone, with whose turn it is in the strip over it', async ({ device }) => {
  const { gm, player } = await room(device);
  const { rats } = await fight(gm, player, [{ x: 6, y: 3 }]);
  const frame = map(player).locator('[data-frame]'), strip = combat(player).locator('.tb-strip');
  await player.evaluate(() => scrollTo(0, 0));
  await expect(strip).toHaveClass(/\btb-mine\b/);
  await expect(strip).toContainText('YOUR TURN');
  await expect(strip.locator('small')).toHaveText('You can move and act.');
  const mine = (await frame.boundingBox())!;
  expect(mine.height, 'the map takes most of the first screen').toBeGreaterThanOrEqual(560);
  await map(player).locator('[data-pass]').tap();
  await expect(token(player, rats[0]!)).toHaveClass(/\bnow\b/);
  await expect(strip).not.toHaveClass(/\btb-mine\b/);
  await expect(strip.locator('small')).toHaveText(`${MONSTER}'s turn (healthy).`);
  await player.evaluate(() => scrollTo(0, 0));
  expect(await frame.boundingBox(), 'the map\'s box on the foe\'s turn is the one on the player\'s').toEqual(mine);
});

for (const [width, height] of [[360, 640], [390, 844]] as const) {
  test(`on a ${width} by ${height} phone with a potion, the map frame keeps one box across hotbar, drawer, confirm and Use on both phones`, async ({ device }) => {
    const { gm, player } = await room(label => device(label, { viewport: { width, height } }));
    const { rats } = await fight(gm, player, [{ x: 2, y: 3 }, { x: 4, y: 3 }]);
    const fester = abilityOf('curse', { id: abilityId('venom-bite'), name: 'Venomous Bite' }, RULES);
    await gm.evaluate(([ratId, ab]) => {
      hunterApp.store.update((d: any) => {
        const r = d.fight.rows.find((x: any) => x.id === ratId);
        r.abilities.push(ab);
      }, 'test-setup');
    }, [rats[0]!, fester] as const);
    await lowestDice(gm); await lowestDice(player);
    // Verify the starter has a Health Potion (E) surfaced on the hotbar
    await expect(map(player).locator('[data-hot] .mp-hb', { hasText: 'Health Potion (E)' })).toBeVisible();

    const pFrame = map(player).locator('[data-frame]');
    await player.evaluate(() => scrollTo(0, 0));
    const pBefore = (await pFrame.boundingBox())!;
    if (width === 390 && height === 844) {
      expect(pBefore.height, 'the player map is at least 560 px tall at 390x844 with a potion').toBeGreaterThanOrEqual(560);
    }

    // Drawer open keeps the same frame box
    await map(player).locator('[data-more]').tap();
    await expect(map(player).locator('[data-drawer]')).toBeVisible();
    expect(await pFrame.boundingBox(), 'player frame unchanged with More drawer open').toEqual(pBefore);
    await map(player).locator('[data-more]').tap();
    await expect(map(player).locator('[data-drawer]')).toBeHidden();

    // Confirm bar open keeps the same frame box
    const ratHpOf = () => gm.evaluate(id => hunterApp.store.get().fight.rows.find((r: any) => r.id === id).life.hp as number, rats[0]!);
    const ratHp = await ratHpOf();
    await map(player).locator('[data-hot] .mp-hb').first().tap();
    await tapTile(player, 2, 3);
    await expect(map(player).locator('[data-confirm]')).toBeVisible();
    expect(await pFrame.boundingBox(), 'player frame unchanged while confirm bar shows').toEqual(pBefore);

    // After Use (turn passes to the rat), the frame box is still identical
    await map(player).locator('[data-go]').tap();
    await expect.poll(ratHpOf).toBeLessThan(ratHp);
    await expect(map(player).locator('[data-confirm]')).toBeHidden();
    await expect(token(gm, rats[0]!)).toHaveClass(/\bnow\b/);
    await player.evaluate(() => scrollTo(0, 0));
    expect(await pFrame.boundingBox(), 'player frame unchanged after Use').toEqual(pBefore);

    // Same for the GM's phone: 2-line monster hotbar -> drawer -> confirm -> Use -> next monster's turn
    const gFrame = map(gm).locator('[data-frame]');
    await expect(map(gm).locator('[data-hot] .mp-hb', { hasText: 'Venomous Bite' })).toBeVisible();
    await gm.evaluate(() => scrollTo(0, 0));
    const gBefore = (await gFrame.boundingBox())!;

    await map(gm).locator('[data-more]').tap();
    await expect(map(gm).locator('[data-drawer]')).toBeVisible();
    expect(await gFrame.boundingBox(), 'GM frame unchanged with More drawer open').toEqual(gBefore);
    await map(gm).locator('[data-more]').tap();
    await expect(map(gm).locator('[data-drawer]')).toBeHidden();

    const kaiHp = (await fightRow(gm, HUNTER)).hp;
    await map(gm).locator('[data-hot] .mp-hb').first().tap();
    await tapTile(gm, 2, 2);
    await expect(map(gm).locator('[data-confirm]')).toBeVisible();
    expect(await gFrame.boundingBox(), 'GM frame unchanged while confirm bar shows').toEqual(gBefore);

    await map(gm).locator('[data-go]').tap();
    await expect.poll(() => fightRow(gm, HUNTER).then(r => r.hp)).toBeLessThan(kaiHp);
    await expect(map(gm).locator('[data-confirm]')).toBeHidden();
    await expect(token(gm, rats[1]!)).toHaveClass(/\bnow\b/);
    await gm.evaluate(() => scrollTo(0, 0));
    expect(await gFrame.boundingBox(), 'GM frame unchanged after Use').toEqual(gBefore);
  });
}

test('on a 360 by 640 phone with two abilities and a potion (has-quick), the map frame keeps one box across hotbar, drawer, confirm and Use', async ({ device }) => {
  const { gm, player } = await room(label => device(label, label === 'player' ? { viewport: { width: 360, height: 640 } } : {}));
  const fester = abilityOf('curse', { id: abilityId('fester'), name: 'Fester' }, RULES);
  await player.evaluate(a => {
    const s = hunterApp.store;
    s.update(() => { s.active().skills.push({ id: s.id('s'), name: 'Fester', type: 'active', level: 1, label: null, desc: '', ability: a }); }, 'test-setup');
  }, fester);
  await expect.poll(() => gm.evaluate(() => (hunterApp.api.sync.remoteSheets() as any[]).some(r => r.data.skills.some((k: any) => k.name === 'Fester')))).toBe(true);
  await fight(gm, player, [{ x: 2, y: 3 }]);
  await lowestDice(gm); await lowestDice(player);
  await expect(map(player).locator('[data-low]')).toHaveClass(/\bhas-quick\b/);

  const pFrame = map(player).locator('[data-frame]');
  await player.evaluate(() => scrollTo(0, 0));
  const before = (await pFrame.boundingBox())!;

  await map(player).locator('[data-more]').tap();
  await expect(map(player).locator('[data-drawer]')).toBeVisible();
  expect(await pFrame.boundingBox(), 'has-quick frame unchanged with More drawer open').toEqual(before);
  await map(player).locator('[data-more]').tap();
  await expect(map(player).locator('[data-drawer]')).toBeHidden();

  const ratHp = (await fightRow(gm, MONSTER)).hp;
  await map(player).locator('[data-hot] .mp-hb').first().tap();
  await tapTile(player, 2, 3);
  await expect(map(player).locator('[data-confirm]')).toBeVisible();
  expect(await pFrame.boundingBox(), 'has-quick frame unchanged while confirm bar shows').toEqual(before);

  await map(player).locator('[data-go]').tap();
  await expect.poll(() => fightRow(gm, MONSTER).then(r => r.hp)).toBeLessThan(ratHp);
  await expect(map(player).locator('[data-confirm]')).toBeHidden();
  await player.evaluate(() => scrollTo(0, 0));
  expect(await pFrame.boundingBox(), 'has-quick frame unchanged after Use').toEqual(before);
});

test('a walk that ends on screen leaves the map\'s view where it was', async ({ device }) => {
  const { gm, player } = await room(device);
  const { kai } = await fight(gm, player, [{ x: 10, y: 10 }]);
  const world = map(player).locator('[data-world]'), view = () => world.evaluate(w => (w as HTMLElement).style.transform);
  const before = await view();
  await tapTile(player, 4, 3);
  await map(player).locator('[data-confirm] [data-go]', { hasText: 'Move' }).tap();
  for (const p of [gm, player]) await expect.poll(() => placeOf(p, kai)).toEqual([4, 3]);
  await expect(combat(player).locator('.tb-strip small')).toHaveText('You moved. You can still act.');
  await player.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  expect(await view(), 'the camera stayed').toBe(before);
});

test('a tile outside the player\'s movement area cannot be chosen', async ({ device }) => {
  const { gm, player } = await room(device);
  // a dash runs the whole move (6 tiles at base speed) in a straight line; 8 tiles down is past it
  const { kai } = await fight(gm, player, [{ x: 2, y: 12 }]);
  await expect(map(player).locator('[data-shade="stride"]').first()).toBeAttached();
  await tapTile(player, 2, 10);
  await expect(map(player).locator('[data-confirm]')).toBeHidden();
  await expect(map(player).locator('[data-shade="way"]')).toHaveCount(0);
  expect(await placeOf(gm, kai)).toEqual([2, 2]);
});

test('a rooted hunter has no movement area', async ({ device }) => {
  const { gm, player } = await room(device);
  const { kai } = await fight(gm, player, [{ x: 10, y: 10 }]);
  await expect(map(player).locator('[data-shade="stride"]').first()).toBeAttached();
  await gm.evaluate(id => hunterApp.api.combat.status(id, { add: { key: 'map-root', def: { label: 'Rooted', desc: '', ops: [{ op: 'root' }] }, rounds: 2, tier: 0 } }), kai);
  await expect(map(player).locator('[data-shade]')).toHaveCount(0);
  await tapTile(player, 3, 2);
  await expect(map(player).locator('[data-confirm]')).toBeHidden();
});

test('the GM picks a monster up with a long press, drops it on a new tile, and no time passes', async ({ device }) => {
  const { gm, player } = await room(device);
  const { rats } = await fight(gm, player, [{ x: 6, y: 6 }]);
  const now = await fightNow(gm), at = (await fightRow(gm, MONSTER)).at;
  const from = await tileAt(gm, 6, 6), to = await tileAt(gm, 8, 5);
  await gm.mouse.move(from.x, from.y);
  await gm.mouse.down();
  await expect(token(gm, rats[0]!)).toHaveClass(/\blifted\b/);
  await gm.mouse.move(to.x, to.y, { steps: 6 });
  await gm.mouse.up();
  await expect.poll(() => fightRow(gm, MONSTER).then(r => [r.place.x, r.place.y])).toEqual([8, 5]);
  expect([await fightNow(gm), (await fightRow(gm, MONSTER)).at]).toEqual([now, at]);
  await expect.poll(() => placeOf(player, rats[0]!)).toEqual([8, 5]);
});

test('the GM\'s slow tap on a monster, held until it lifts and let go where it was, opens its card and moves nothing', async ({ device }) => {
  const { gm, player } = await room(device);
  const { rats } = await fight(gm, player, [{ x: 6, y: 6 }]);
  const at = await tileAt(gm, 6, 6);
  await gm.mouse.move(at.x, at.y);
  await gm.mouse.down();
  await expect(token(gm, rats[0]!)).toHaveClass(/\blifted\b/);
  await gm.mouse.up();
  await expect(combat(gm).locator('[data-cardbox]')).toHaveClass(/\bsheet\b/);
  await expect(combat(gm).locator('[data-cardbox]')).toContainText(MONSTER);
  await expect(token(gm, rats[0]!)).not.toHaveClass(/\blifted\b/);
  expect(await fightRow(gm, MONSTER).then(r => [r.place.x, r.place.y])).toEqual([6, 6]);
});

test('right after a pan with a finger, a tap on a tile in the movement area chooses it', async ({ device }) => {
  const { gm, player } = await room(device);
  await fight(gm, player, [{ x: 6, y: 6 }]);
  const world = map(player).locator('[data-world]'), before = await world.evaluate(w => (w as HTMLElement).style.transform);
  const f = (await map(player).locator('[data-frame]').boundingBox())!, x = f.x + f.width / 2, y = f.y + f.height / 2;
  const cdp = await player.context().newCDPSession(player);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let i = 1; i <= 4; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - 15 * i, y }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(() => world.evaluate(w => (w as HTMLElement).style.transform)).not.toBe(before);
  // Chrome sends no click for a tap this soon after a pan; the map's tap is its finger's lift, so it is not lost
  await tapTile(player, 4, 2);
  await expect(map(player).locator('[data-confirm] [data-go]')).toHaveText('Move');
});

test('a pan moves the map, not a token', async ({ device }) => {
  const { gm, player } = await room(device);
  const { kai, rats } = await fight(gm, player, [{ x: 6, y: 6 }]);
  const world = map(gm).locator('[data-world]'), before = await world.evaluate(w => (w as HTMLElement).style.transform);
  const from = await tileAt(gm, 4, 4), dx = -60, dy = -40;
  await gm.mouse.move(from.x, from.y);
  await gm.mouse.down();
  await gm.mouse.move(from.x + dx, from.y + dy, { steps: 8 });
  await gm.mouse.up();
  await expect.poll(() => world.evaluate(w => (w as HTMLElement).style.transform)).not.toBe(before);
  expect([await placeOf(gm, rats[0]!), await placeOf(gm, kai)]).toEqual([[6, 6], [2, 2]]);
  expect(await fightRow(gm, MONSTER).then(r => [r.place.x, r.place.y])).toEqual([6, 6]);
  await expect(token(gm, rats[0]!)).not.toHaveClass(/\blifted\b/);
});

test('a GM\'s fight opens on the map, and while it runs the screen is the fight: Add to the fight and the log wait behind Fight tools', async ({ device }) => {
  const { gm, player } = await room(device);
  await go(gm, 'combat');
  await combat(gm).locator('[data-hsel]').selectOption({ label: `${HUNTER} (player phone)` });
  await combat(gm).locator('[data-addh]').tap();
  await combat(gm).locator('[data-qline]').fill(`${MONSTER} x1, E, brute`);
  await combat(gm).locator('[data-qadd]').tap();
  await expect(combat(gm).locator('[data-fview="map"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(combat(gm).locator('[data-build]')).toBeVisible();
  await combat(gm).locator('[data-start]').tap();
  await expect(map(gm).locator('[data-frame]')).toBeVisible();
  await expect(map(gm).locator('.mp-tok.now')).toHaveCount(1);
  const { kai, rat } = await gm.evaluate(name => {
    let out = { kai: '', rat: '' };
    hunterApp.store.update((d: any) => {
      const f = d.fight, k = f.rows.find((r: any) => r.name === name), m = f.rows.find((r: any) => r.kind === 'monster');
      k.at = f.now; k.tie = 0; m.at = f.now + 1; m.tie = 0;
      f.currentId = k.id;
      out = { kai: k.id, rat: m.id };
    }, 'test-setup');
    return out;
  }, HUNTER);
  await expect(token(gm, kai)).toHaveClass(/\bnow\b/);
  await expect(map(gm).locator('[data-hot]')).toBeHidden();
  await combat(gm).locator('[data-next]').tap();
  await expect(token(gm, rat)).toHaveClass(/\bnow\b/);
  await expect(map(gm).locator('[data-hot]')).toBeVisible();
  await expect(map(gm).locator('[data-hot] .mp-hb').first()).toBeVisible();
  for (const hidden of ['[data-build]', '[data-log]', '[data-end]', '.cmb-list']) await expect(combat(gm).locator(hidden)).toBeHidden();
  await expect(combat(gm).locator('[data-rail-end]')).toHaveCount(0);
  await combat(gm).locator('[data-tools-open]').tap();
  const tools = combat(gm).getByRole('dialog', { name: 'Fight tools' });
  for (const shown of ['[data-build]', '[data-log]', '[data-end]']) await expect(tools.locator(shown)).toBeVisible();
  await tools.locator('[data-toolsx]').tap();
  await expect(tools).toBeHidden();
  await expect(combat(gm).locator('[data-tools-open]')).toBeFocused();
  await combat(gm).locator('[data-tools-open]').tap();
  await expect(tools).toBeVisible();
  await gm.keyboard.press('Escape');
  await expect(tools).toBeHidden();
  await expect(combat(gm).locator('[data-tools-open]')).toBeFocused();
  await go(player, 'combat');
  await expect(combat(player).locator('[data-fview="map"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(map(player).locator('[data-frame]')).toBeVisible();
  await expect(map(player).locator('[data-hot]')).toBeVisible();
});

test('a player who zoomed the map out in one fight finds the next fight on the same ground opened at the zoom a fight opens at', async ({ device }) => {
  const { gm, player } = await room(device);
  const { kai } = await fight(gm, player, [{ x: 6, y: 6 }]);
  const world = map(player).locator('[data-world]');
  const transform = () => world.evaluate(w => (w as HTMLElement).style.transform);

  await test.step('the player zooms out over their own token, which stays in sight', async () => {
    const framed = await transform(), b = (await token(player, kai).boundingBox())!;
    await player.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    for (let i = 0; i < 3; i++) await player.mouse.wheel(0, 100);
    await expect.poll(transform).not.toBe(framed);
  });

  const next = await test.step('the GM clears the fight and starts another on the same ground, Kai first again at (2, 2)', async () => {
    await combat(gm).locator('[data-tools-open]').tap();
    await combat(gm).getByRole('dialog', { name: 'Fight tools' }).locator('[data-clear]').tap();
    await answerWindow(gm, 'Clear the fight?', 'Clear');
    await combat(gm).locator('[data-hsel]').selectOption({ label: `${HUNTER} (player phone)` });
    await combat(gm).locator('[data-addh]').tap();
    await combat(gm).locator('[data-qline]').fill(`${MONSTER} x1, E, brute`);
    await combat(gm).locator('[data-qadd]').tap();
    await combat(gm).locator('[data-start]').tap();
    const id = await gm.evaluate(name => {
      let out = '';
      hunterApp.store.update((d: any) => {
        const f = d.fight, k = f.rows.find((r: any) => r.name === name), rat = f.rows.find((r: any) => r.kind === 'monster');
        k.place = { x: 2, y: 2 }; k.at = f.now; k.tie = 0; rat.place = { x: 9, y: 7 }; rat.at = f.now + 1; rat.tie = 0;
        f.currentId = k.id; out = k.id;
      }, 'test-setup');
      return out;
    }, HUNTER);
    await expect(combat(player).locator('.tb-mine')).toContainText('YOUR TURN');
    await expect.poll(() => placeOf(player, id)).toEqual([2, 2]);
    return id;
  });

  await test.step('the player\'s map opens the new fight as a map opens a fight: a token is at least 44 px', async () => {
    await expect(token(player, next)).toBeVisible();
    const t = (await token(player, next).boundingBox())!;
    expect(Math.min(t.width, t.height), 'a token is at least 44 px').toBeGreaterThanOrEqual(44);
  });
});

test('a player who switches the fight between list and map three times leaves no map behind listening to the window', async ({ device }) => {
  const { gm, player } = await room(device);
  await fight(gm, player, [{ x: 6, y: 6 }]);
  const cdp = await player.context().newCDPSession(player);
  const resizers = async () => {
    const { result } = await cdp.send('Runtime.evaluate', { expression: 'window' });
    const { listeners } = await cdp.send('DOMDebugger.getEventListeners', { objectId: result.objectId! });
    return listeners.filter(l => l.type === 'resize').length;
  };
  const first = await resizers();
  for (let i = 0; i < 3; i++) {
    await combat(player).locator('[data-fview="list"]').tap();
    await expect(map(player)).toHaveCount(0);
    await combat(player).locator('[data-fview="map"]').tap();
    await expect(map(player).locator('[data-frame]')).toBeVisible();
  }
  expect(await resizers()).toBe(first);
});

/** A GM alone with Brakk and one rat, the fight started on the map. */
async function gmMapFight(gm: Page): Promise<void> {
  await setupGoblinDenGM(gm);
  await go(gm, 'combat');
  await combat(gm).locator('[data-hsel]').selectOption({ label: BRAKK });
  await combat(gm).locator('[data-addh]').tap();
  await combat(gm).locator('[data-qline]').fill(`${MONSTER} x1, E, brute`);
  await combat(gm).locator('[data-qadd]').tap();
  await combat(gm).locator('[data-start]').tap();
  await expect(map(gm).locator('.mp-tok')).toHaveCount(2);
}

test('a GM who switches a running fight from map to list three times leaves no map behind in the hidden box, adds no window resize listener, and disconnects its ResizeObserver', async ({ device }) => {
  const gm = (await device('gm')).page;
  await gmMapFight(gm);
  const cdp = await gm.context().newCDPSession(gm);
  const resizers = async () => {
    const { result } = await cdp.send('Runtime.evaluate', { expression: 'window' });
    const { listeners } = await cdp.send('DOMDebugger.getEventListeners', { objectId: result.objectId! });
    return listeners.filter(l => l.type === 'resize').length;
  };
  await gm.evaluate(() => {
    const w = window as unknown as { __roActive?: number; __roOrig?: typeof ResizeObserver };
    w.__roActive = 0;
    const Orig = ResizeObserver;
    w.__roOrig = Orig;
    (window as unknown as { ResizeObserver: typeof ResizeObserver }).ResizeObserver = class extends Orig {
      private observed = false;
      override observe(target: Element, opts?: ResizeObserverOptions) {
        if (!this.observed) { this.observed = true; w.__roActive = (w.__roActive ?? 0) + 1; }
        super.observe(target, opts);
      }
      override disconnect() {
        if (this.observed) { this.observed = false; w.__roActive = Math.max(0, (w.__roActive ?? 0) - 1); }
        super.disconnect();
      }
    };
  });
  const first = await resizers();
  for (let i = 0; i < 3; i++) {
    await combat(gm).locator('[data-fview="list"]').tap();
    await expect(combat(gm).locator('.cmb-list .cmb-row')).toHaveCount(2);
    await expect(map(gm).locator('.mp-tok')).toHaveCount(0);
    expect(await resizers(), 'the map attaches no window resize listener').toBe(first);
    expect(await gm.evaluate(() => (window as unknown as { __roActive?: number }).__roActive ?? 0), 'hidden map disconnects its ResizeObserver').toBe(0);
    await combat(gm).locator('[data-fview="map"]').tap();
    await expect(map(gm).locator('.mp-tok')).toHaveCount(2);
    expect(await gm.evaluate(() => (window as unknown as { __roActive?: number }).__roActive ?? 0), 'mounted map observes its frame with ResizeObserver').toBe(1);
  }
  expect(await resizers()).toBe(first);
});

test('on a 390 px phone the GM\'s fight switched from map to list fits the screen\'s width, with the turn order and no map', async ({ device }) => {
  const gm = (await device('gm')).page;
  await gmMapFight(gm);
  await combat(gm).locator('[data-fview="list"]').tap();
  await expect(combat(gm).locator('.cmb-list .cmb-row')).toHaveCount(2);
  await expect(map(gm)).toBeHidden();
  await expect(combat(gm).locator('.cmb-row.cur')).toBeInViewport();
  expect(await gm.evaluate(() => document.documentElement.scrollWidth), 'nothing reaches past the screen\'s width').toBeLessThanOrEqual(390);
  await gm.screenshot({ path: '/tmp/pw-sm-u20-list-390.png' });
});

test('on a wide screen Add to the fight opened by hand in one fight folds away again when the next fight starts', async ({ device }) => {
  const gm = (await device('gm', { viewport: { width: 1280, height: 800 } })).page;
  await setupGoblinDenGM(gm);
  await chooseList(gm);
  await go(gm, 'combat');
  const build = combat(gm).locator('[data-build]');
  const start = async () => {
    await combat(gm).locator('[data-hsel]').selectOption({ label: BRAKK });
    await combat(gm).locator('[data-addh]').tap();
    await combat(gm).locator('[data-qline]').fill(`${MONSTER} x1, E, brute`);
    await combat(gm).locator('[data-qadd]').tap();
    await combat(gm).locator('[data-start]').tap();
    await expect(combat(gm).locator('.cmb-row.cur')).toHaveCount(1);
  };
  await test.step('the first fight starts and the drawer folds away inside Fight tools; the GM opens it by hand', async () => {
    await start();
    await expect(build).toBeHidden();
    await combat(gm).locator('[data-tools-open]').tap();
    await expect(build).toBeVisible();
    await expect(build).not.toHaveAttribute('open', '');
    await build.locator('summary').tap();
    await expect(build).toHaveAttribute('open', '');
    await combat(gm).locator('[data-toolsx]').tap();
  });
  await test.step('the GM clears the fight: with no fight the drawer is open on the page to build the next', async () => {
    await combat(gm).locator('[data-clear]').tap();
    await answerWindow(gm, 'Clear the fight?', 'Clear');
    await expect(combat(gm).locator('.cmb-row')).toHaveCount(0);
    await expect(combat(gm).locator('[data-tools-open]')).toHaveCount(0);
    await expect(build).toBeVisible();
    await expect(build).toHaveAttribute('open', '');
  });
  await test.step('the next fight starts and the drawer folds away inside Fight tools as it did in the first', async () => {
    await start();
    await combat(gm).locator('[data-tools-open]').tap();
    await expect(build).not.toHaveAttribute('open', '');
  });
});

test('in List view a running fight tucks Fudge, Auto-play, Add to the fight and Simulate 100 fights behind Fight tools while keeping the fight log on the page', async ({ device }) => {
  const gm = (await device('gm')).page;
  await setupGoblinDenGM(gm);
  await chooseList(gm);
  await go(gm, 'combat');

  // Setup keeps Add to the fight, Auto-play and Simulate 100 fights directly on the page with no Tools button.
  await expect(combat(gm).locator('[data-tools-open]')).toHaveCount(0);
  await expect(combat(gm).locator('[data-build]')).toBeVisible();
  await combat(gm).locator('[data-hsel]').selectOption({ label: BRAKK });
  await combat(gm).locator('[data-addh]').tap();
  await combat(gm).locator('[data-qline]').fill(`${MONSTER} x1, E, brute`);
  await combat(gm).locator('[data-qadd]').tap();
  await expect(combat(gm).locator('[data-fudge]')).toBeVisible();
  await expect(combat(gm).locator('[data-npcauto]')).toBeVisible();
  await expect(combat(gm).locator('[data-odds-ask]')).toBeVisible();

  // Once running in List view, setup and meta tools move behind Fight tools while turn order, unit card and fight log stay visible.
  await combat(gm).locator('[data-start]').tap();
  await expect(combat(gm).locator('.cmb-row.cur')).toHaveCount(1);
  await expect(combat(gm).locator('[data-tools-open]')).toBeVisible();
  for (const hidden of ['[data-build]', '[data-fudge]', '[data-npcauto]', '[data-mythsw]', '[data-odds]']) {
    await expect(combat(gm).locator(hidden)).toBeHidden();
  }
  await expect(combat(gm).locator('[data-loglbl]')).toBeVisible();
  await expect(combat(gm).locator('[data-log]')).toBeVisible();

  // Opening Tools shows the shared sheet (without Map-only View map as), lights the fudge dot when fudged, and closes with Close or Escape.
  await combat(gm).locator('[data-tools-open]').tap();
  const tools = combat(gm).getByRole('dialog', { name: 'Fight tools' });
  await expect(tools).toBeVisible();
  for (const shown of ['[data-fudge]', '[data-npcauto]', '[data-mythsw]', '[data-build]', '[data-odds-ask]']) {
    await expect(tools.locator(shown)).toBeVisible();
  }
  await expect(tools.locator('[data-eyesrow]')).toBeHidden();
  await expect(tools.locator('[data-log]')).toHaveCount(0);
  await expect(combat(gm).locator('[data-log]')).toBeVisible();
  await tools.locator('[data-fudge-side="party"]', { hasText: '+' }).tap();
  await expect(combat(gm).locator('[data-tools-open] .cmb-fdot')).toHaveCount(1);
  await expect(combat(gm).locator('[data-tools-open]')).toHaveAttribute('aria-label', 'Fight tools, fudge on');
  await tools.locator('[data-toolsx]').tap();
  await expect(tools).toBeHidden();
  await expect(combat(gm).locator('[data-tools-open]')).toBeFocused();
  await expect(combat(gm).locator('[data-log]')).toBeVisible();

  // Reopen and close with Escape.
  await combat(gm).locator('[data-tools-open]').tap();
  await expect(tools).toBeVisible();
  await gm.keyboard.press('Escape');
  await expect(tools).toBeHidden();
  await expect(combat(gm).locator('[data-tools-open]')).toBeFocused();

  // Pressing q in running List opens Fight tools and focuses the Quick add field.
  await gm.keyboard.press('q');
  await expect(tools).toBeVisible();
  await expect(tools.locator('[data-qline]')).toBeFocused();
  await gm.keyboard.press('Escape');
  await expect(tools).toBeHidden();
  await expect(combat(gm).locator('[data-tools-open]')).toBeFocused();
});

test('the GM taps See as a goblin and the hidden hunter it cannot see leaves the map; Everything brings it back dimmed', async ({ device }) => {
  const page = (await device('gm')).page;
  await setupGoblinDenGM(page);
  await chooseList(page);
  await startGoblinDenFight(page);
  const { brakk, goblin } = await page.evaluate(() => {
    let out = { brakk: '', goblin: '' };
    hunterApp.store.update((d: any) => {
      const f = d.fight, b = f.rows.find((r: any) => r.name === 'Brakk Ironhide'), g = f.rows.find((r: any) => r.side === 'foe');
      const veil = { label: 'Veiled', desc: '', ops: [{ op: 'hidden', level: 2, start: 'anywhere', ends: { hurt: true, revealed: true, dealt: true } }] };
      b.statuses = [...b.statuses, { key: 'veil', def: veil, source: { id: null, tier: 0 }, until: null, since: f.now, settledAt: f.now }];
      out = { brakk: b.id, goblin: g.name };
    }, 'test-setup');
    return out;
  });
  await combat(page).locator('[data-fview="map"]').tap();
  await expect(token(page, brakk)).toHaveClass(/\bhidden\b/);
  await combat(page).locator('[data-tools-open]').tap();
  const seeAs = combat(page).getByRole('dialog', { name: 'Fight tools' }).getByRole('group', { name: 'View map as' });
  await expect(seeAs.getByRole('button', { name: 'Everything' })).toHaveAttribute('aria-pressed', 'true');
  await test.step(`seen as ${goblin}`, async () => {
    await seeAs.getByRole('button', { name: goblin, exact: true }).tap();
    await expect(seeAs.getByRole('button', { name: goblin, exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(token(page, brakk)).toHaveCount(0);
    await expect(map(page).locator('[data-seenas]')).toHaveText(`Viewing as ${goblin}`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), 'the See as row fits a 390 px phone').toBeLessThanOrEqual(390);
  });
  await test.step('seen as everything', async () => {
    await seeAs.getByRole('button', { name: 'Everything' }).tap();
    await expect(token(page, brakk)).toHaveClass(/\bhidden\b/);
    await expect(map(page).locator('[data-seenas]')).toBeHidden();
  });
});

type TraceEvent = { name: string; ph: string; ts: number; dur?: number; pid: number; tid: number; args?: { name?: string; data?: { type?: string }; beginData?: { stackTrace?: { functionName: string; url: string; lineNumber: number; columnNumber: number }[] } } };
test('the GM\'s tap on a hotbar slot of a settled, framed map draws its reach with no layout of the page inside the tap', async ({ device }) => {
  // A layout read inside the tap lays the page out there, and the frame lays it out again after the redraw's writes: the
  // lag test's stutter on a pick (tests/e2e/feel.e2e.ts, "an ability picked on the map"). Settled: a move still running
  // when a new one starts on the same element is read from its computed style (motion.ts), which is motion's, not the map's.
  const page = (await device('gm')).page;
  await setupGoblinDenGM(page);
  await chooseList(page);
  await startGoblinDenFight(page);
  await combat(page).locator('[data-fview="map"]').tap();
  await expect(map(page).locator('.mp-tok.now')).toHaveCount(1);
  await map(page).locator('[data-frame]').dblclick({ position: { x: 4, y: 4 } });
  await expect.poll(() => page.evaluate(() => document.getAnimations().filter(a => a.playState === 'running' && (a.effect?.getTiming().iterations ?? 1) !== Infinity).length)).toBe(0);
  const browser = page.context().browser()!;
  await browser.startTracing(page, { categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.stack'] });
  await map(page).locator('[data-hot] .mp-hb').first().tap();
  await expect(map(page).locator('[data-shade="reach"]').first()).toBeAttached();
  const ev: TraceEvent[] = JSON.parse(String(await browser.stopTracing())).traceEvents;
  const main = ev.find(e => e.ph === 'M' && e.name === 'thread_name' && e.args?.name === 'CrRendererMain')!;
  const mine = ev.filter(e => e.pid === main.pid && e.tid === main.tid && e.ph === 'X' && e.dur);
  const taps = mine.filter(e => e.name === 'EventDispatch' && /^(pointer|touch|mouse)(down|up|start|end)$|^click$/.test(e.args?.data?.type ?? ''));
  expect(taps.length, 'the tap\'s events are in the trace').toBeGreaterThan(0);
  const where = (e: TraceEvent) => (e.args?.beginData?.stackTrace ?? []).slice(0, 3).map(s => `${s.functionName || '(anon)'}@${s.url.split('/').pop()}:${s.lineNumber}:${s.columnNumber}`).join(' < ');
  const laid = taps.flatMap(t => mine.filter(e => (e.name === 'Layout' || e.name === 'UpdateLayoutTree') && e.ts >= t.ts && e.ts + e.dur! <= t.ts + t.dur!).map(e => `${e.name} in ${t.args?.data?.type}, read at ${where(e)}`));
  expect(laid, 'each layout inside the tap and the read that forced it (dist/app.js after bun run build)').toEqual([]);
});

test.describe('map inertial panning, boundary rubber-band, and touch/mouse slop', () => {
  test.use({ contextOptions: { reducedMotion: 'no-preference' } });

  test('a flick glides to a damped stop, any touch interrupts it with zero jump, edge overscroll springs back into bounds, and reduced motion hard-clamps', async ({ device }) => {
    const gm = (await device('gm', { viewport: { width: 360, height: 780 } })).page;
    await gmMapFight(gm);
    const frame = map(gm).locator('[data-frame]');
    await frame.dblclick({ position: { x: 4, y: 4 } });

    // 1. Flick glides past release and settles cleanly in <= 280 ms
    const flick = await gm.evaluate(async () => {
      const f = document.querySelector('#view-combat [data-mapbox] [data-frame]') as HTMLElement;
      const w = document.querySelector('#view-combat [data-mapbox] [data-world]') as HTMLElement;
      const fr = f.getBoundingClientRect();
      const x0 = fr.left + fr.width * 0.6, y0 = fr.top + fr.height * 0.5;
      const parse = () => {
        const m = /translate\(\s*([-\d.]+)px\s*,\s*([-\d.]+)px\s*\)\s*scale\(\s*([-\d.]+)\s*\)/.exec(w.style.transform || '');
        return m ? { x: Number(m[1]), y: Number(m[2]), s: Number(m[3]) } : { x: 0, y: 0, s: 1 };
      };
      f.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 31, pointerType: 'touch', button: 0, buttons: 1, clientX: x0, clientY: y0, bubbles: true }));
      for (let i = 1; i <= 5; i++) {
        await new Promise(r => setTimeout(r, 12));
        f.dispatchEvent(new PointerEvent('pointermove', { pointerId: 31, pointerType: 'touch', button: 0, buttons: 1, clientX: x0 - 26 * i, clientY: y0, bubbles: true }));
      }
      f.dispatchEvent(new PointerEvent('pointerup', { pointerId: 31, pointerType: 'touch', button: 0, buttons: 0, clientX: x0 - 130, clientY: y0, bubbles: true }));
      const atUp = parse();
      const t0 = performance.now();
      let lastMoveMs = 0;
      await new Promise<void>(resolve => {
        let prev = atUp;
        const tick = (now: number) => {
          const cur = parse();
          if (Math.hypot(cur.x - prev.x, cur.y - prev.y) > 0.15) lastMoveMs = now - t0;
          prev = cur;
          if (now - t0 < 340) requestAnimationFrame(tick);
          else resolve();
        };
        requestAnimationFrame(tick);
      });
      const end = parse();
      return { glidePx: Math.hypot(end.x - atUp.x, end.y - atUp.y), glideMs: lastMoveMs };
    });
    expect(flick.glidePx, 'a brisk flick glides past its release point').toBeGreaterThan(25);
    expect(flick.glideMs, 'glide settles within ~260 ms').toBeLessThanOrEqual(275);

    // 2. Mid-glide touch interrupts on that frame with zero jump and no drift
    await frame.dblclick({ position: { x: 4, y: 4 } });
    const interrupted = await gm.evaluate(async () => {
      const f = document.querySelector('#view-combat [data-mapbox] [data-frame]') as HTMLElement;
      const w = document.querySelector('#view-combat [data-mapbox] [data-world]') as HTMLElement;
      const fr = f.getBoundingClientRect();
      const x0 = fr.left + fr.width * 0.65, y0 = fr.top + fr.height * 0.5;
      const parse = () => {
        const m = /translate\(\s*([-\d.]+)px\s*,\s*([-\d.]+)px\s*\)\s*scale\(\s*([-\d.]+)\s*\)/.exec(w.style.transform || '');
        return m ? { x: Number(m[1]), y: Number(m[2]) } : { x: 0, y: 0 };
      };
      f.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 32, pointerType: 'touch', button: 0, buttons: 1, clientX: x0, clientY: y0, bubbles: true }));
      for (let i = 1; i <= 5; i++) {
        await new Promise(r => setTimeout(r, 12));
        f.dispatchEvent(new PointerEvent('pointermove', { pointerId: 32, pointerType: 'touch', button: 0, buttons: 1, clientX: x0 - 28 * i, clientY: y0, bubbles: true }));
      }
      f.dispatchEvent(new PointerEvent('pointerup', { pointerId: 32, pointerType: 'touch', button: 0, buttons: 0, clientX: x0 - 140, clientY: y0, bubbles: true }));
      const atUp = parse();
      await new Promise(r => setTimeout(r, 45));
      const beforeDown = parse();
      f.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 33, pointerType: 'touch', button: 0, buttons: 1, clientX: x0, clientY: y0, bubbles: true }));
      const afterDown = parse();
      await new Promise(r => setTimeout(r, 80));
      const whileHeld = parse();
      f.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 33, pointerType: 'touch', bubbles: true }));
      return {
        movedBefore: Math.hypot(beforeDown.x - atUp.x, beforeDown.y - atUp.y),
        jump: Math.hypot(afterDown.x - beforeDown.x, afterDown.y - beforeDown.y),
        drift: Math.hypot(whileHeld.x - afterDown.x, whileHeld.y - afterDown.y),
      };
    });
    expect(interrupted.movedBefore, 'glide was in flight before interruption').toBeGreaterThan(5);
    expect(interrupted.jump, 'touch interruption has zero jump').toBe(0);
    expect(interrupted.drift, 'glide stays stopped while finger holds').toBe(0);

    // 3. Aggressive overscroll meets rubber-band resistance and springs back inside bounds
    await frame.dblclick({ position: { x: 4, y: 4 } });
    const overscroll = await gm.evaluate(async () => {
      const f = document.querySelector('#view-combat [data-mapbox] [data-frame]') as HTMLElement;
      const w = document.querySelector('#view-combat [data-mapbox] [data-world]') as HTMLElement;
      const fr = f.getBoundingClientRect();
      const share = () => {
        const wr = w.getBoundingClientRect();
        const ox = Math.max(0, Math.min(fr.right, wr.right) - Math.max(fr.left, wr.left));
        const oy = Math.max(0, Math.min(fr.bottom, wr.bottom) - Math.max(fr.top, wr.top));
        return { x: ox / (Math.min(fr.width, wr.width) || 1), y: oy / (Math.min(fr.height, wr.height) || 1) };
      };
      const x0 = fr.left + 20, y0 = fr.top + 20;
      f.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 34, pointerType: 'touch', button: 0, buttons: 1, clientX: x0, clientY: y0, bubbles: true }));
      for (let i = 1; i <= 10; i++) {
        await new Promise(r => setTimeout(r, 10));
        f.dispatchEvent(new PointerEvent('pointermove', { pointerId: 34, pointerType: 'touch', button: 0, buttons: 1, clientX: x0 + 70 * i, clientY: y0 + 50 * i, bubbles: true }));
      }
      const peak = share();
      f.dispatchEvent(new PointerEvent('pointerup', { pointerId: 34, pointerType: 'touch', button: 0, buttons: 0, clientX: x0 + 700, clientY: y0 + 500, bubbles: true }));
      await new Promise(r => setTimeout(r, 320));
      const settled = share();
      return { peak, settled };
    });
    expect(overscroll.peak.x, 'grid stays visible even at peak 700 px overscroll').toBeGreaterThan(0.35);
    expect(overscroll.settled.x, 'horizontal grid springs back to >= 70% visible').toBeGreaterThanOrEqual(0.69);
    expect(overscroll.settled.y, 'vertical grid springs back to >= 70% visible').toBeGreaterThanOrEqual(0.69);

    // 4. Reduced motion hard-clamps with zero glide and zero spring-back
    await frame.dblclick({ position: { x: 4, y: 4 } });
    await gm.evaluate(() => { document.documentElement.dataset['motion'] = 'reduce'; });
    const reduced = await gm.evaluate(async () => {
      const f = document.querySelector('#view-combat [data-mapbox] [data-frame]') as HTMLElement;
      const w = document.querySelector('#view-combat [data-mapbox] [data-world]') as HTMLElement;
      const fr = f.getBoundingClientRect();
      const x0 = fr.left + 20, y0 = fr.top + 20;
      f.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 35, pointerType: 'touch', button: 0, buttons: 1, clientX: x0, clientY: y0, bubbles: true }));
      for (let i = 1; i <= 5; i++) {
        await new Promise(r => setTimeout(r, 10));
        f.dispatchEvent(new PointerEvent('pointermove', { pointerId: 35, pointerType: 'touch', button: 0, buttons: 1, clientX: x0 + 140 * i, clientY: y0 + 100 * i, bubbles: true }));
      }
      const peakTf = w.style.transform;
      f.dispatchEvent(new PointerEvent('pointerup', { pointerId: 35, pointerType: 'touch', button: 0, buttons: 0, clientX: x0 + 700, clientY: y0 + 500, bubbles: true }));
      await new Promise(r => setTimeout(r, 120));
      const endTf = w.style.transform;
      const wr = w.getBoundingClientRect();
      const ox = Math.max(0, Math.min(fr.right, wr.right) - Math.max(fr.left, wr.left));
      return { same: peakTf === endTf, shareX: ox / (Math.min(fr.width, wr.width) || 1) };
    });
    expect(reduced.same, 'under reduced motion there is zero glide and zero spring-back').toBe(true);
    expect(reduced.shareX, 'under reduced motion pan hard-clamps inside 30% bounds').toBeGreaterThanOrEqual(0.69);
    await gm.evaluate(() => { delete document.documentElement.dataset['motion']; });
  });

  test('coarse touch uses 11 px slop and mouse uses 6 px slop on a map token', async ({ device }) => {
    const gm = (await device('gm', { viewport: { width: 360, height: 780 } })).page;
    await gmMapFight(gm);
    const ratId = await gm.evaluate(() => hunterApp.store.get().fight.rows.find((r: any) => r.kind === 'monster').id as string);
    const frame = map(gm).locator('[data-frame]');
    await frame.dblclick({ position: { x: 4, y: 4 } });

    const runWobble = async (pointerType: 'touch' | 'mouse', dx: number) => {
      if (await combat(gm).locator('[data-cardbox].sheet').count()) {
        await combat(gm).locator('[data-sheetclose]').tap();
        await expect(combat(gm).locator('[data-cardbox]:is(.sheet, .m-leaving)')).toHaveCount(0);
      }
      await frame.dblclick({ position: { x: 4, y: 4 } });
      return gm.evaluate(async ({ id, pt, dist }) => {
        const tok = document.querySelector(`#view-combat [data-mapbox] [data-tok="${id}"]`) as HTMLElement;
        const w = document.querySelector('#view-combat [data-mapbox] [data-world]') as HTMLElement;
        const r = tok.getBoundingClientRect();
        const x0 = r.left + r.width / 2, y0 = r.top + r.height / 2;
        const before = w.style.transform;
        const pid = 80 + dist;
        tok.dispatchEvent(new PointerEvent('pointerdown', { pointerId: pid, pointerType: pt, button: 0, buttons: 1, clientX: x0, clientY: y0, bubbles: true }));
        tok.dispatchEvent(new PointerEvent('pointermove', { pointerId: pid, pointerType: pt, button: 0, buttons: 1, clientX: x0 + dist, clientY: y0, bubbles: true }));
        tok.dispatchEvent(new PointerEvent('pointerup', { pointerId: pid, pointerType: pt, button: 0, buttons: 0, clientX: x0 + dist, clientY: y0, bubbles: true }));
        await new Promise(res => requestAnimationFrame(() => requestAnimationFrame(res)));
        return { panned: w.style.transform !== before, opened: !!document.querySelector('#view-combat [data-cardbox].sheet .cmb-card') };
      }, { id: ratId, pt: pointerType, dist: dx });
    };

    expect(await runWobble('touch', 9), '9 px touch wobble stays a tap on the token').toEqual({ panned: false, opened: true });
    expect(await runWobble('touch', 14), '14 px touch drag pans and never fires tap').toEqual({ panned: true, opened: false });
    expect(await runWobble('mouse', 5), '5 px mouse wobble stays a tap on the token').toEqual({ panned: false, opened: true });
    expect(await runWobble('mouse', 8), '8 px mouse drag pans and never fires tap').toEqual({ panned: true, opened: false });
  });
});
