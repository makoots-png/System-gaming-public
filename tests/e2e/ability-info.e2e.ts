// Player combat hotbar ability info ('i') on a 390x844 phone: reading a ready move, a disabled cooldown move,
// and a More drawer item without firing the move or taking the turn, closing in one tap, and still firing moves normally.
import type { Page } from '@playwright/test';
import { RULES } from '../../src/core/rules.ts';
import { FIGHTER_SIGNATURE } from '../../src/core/registry/class-fighter.ts';
import { MAGE_SIGNATURE } from '../../src/core/registry/class-mage.ts';
import { BUILT_IN_ITEMS } from '../../src/core/registry/items.ts';
import { test, expect, PHONE, setupGoblinDenGM, onboardPlayer, createRoom, dismissAll, go, setupDoc } from './helpers.ts';

const HUNTER = 'Kai Info', MONSTER = 'Cave Rat';
const POWER_STRIKE = FIGHTER_SIGNATURE.actives![0]!;
const FIREBALL = MAGE_SIGNATURE.actives![0]!;
const [POTION_DEF_ID, POTION] = [...BUILT_IN_ITEMS.entries()].find(
  (e): e is [typeof e[0], Extract<typeof e[1], { type: 'consumable' }>] => e[1].type === 'consumable' && e[1].effects.length > 0,
)!;

const lowestDice = (page: Page) => page.evaluate(() => Object.defineProperty(crypto, 'getRandomValues', { configurable: true, value: (a: Uint32Array) => a.fill(0) }));
const highestDice = (page: Page) => page.evaluate(() => Object.defineProperty(crypto, 'getRandomValues', { configurable: true, value: (a: Uint32Array) => a.fill(0xffffffff) }));
const combat = (page: Page) => page.locator('#view-combat');
const map = (page: Page) => combat(page).locator('[data-mapbox]');
const token = (page: Page, id: string) => map(page).locator(`[data-tok="${id}"]`);

async function tileAt(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  await map(page).locator('[data-frame]').scrollIntoViewIfNeeded();
  return map(page).locator('[data-world]').evaluate((w, [tx, ty]) => {
    const r = w.getBoundingClientRect(), s = r.width / (w as HTMLElement).offsetWidth;
    return { x: r.left + (tx! + 0.5) * 40 * s, y: r.top + (ty! + 0.5) * 40 * s };
  }, [x, y]);
}
async function tapTile(page: Page, x: number, y: number): Promise<void> {
  const p = await tileAt(page, x, y);
  await page.touchscreen.tap(p.x, p.y);
}
const placeOf = (page: Page, id: string) => token(page, id).evaluate(el => [Number((el as HTMLElement).dataset['x']), Number((el as HTMLElement).dataset['y'])]);

const rowSnapshot = (gm: Page, kaiId: string) => gm.evaluate(id => {
  const f = hunterApp.store.get().fight;
  const r = f.rows.find((x: any) => x.id === id);
  return {
    now: f.now,
    currentId: f.currentId,
    logLen: f.log.length,
    fatigue: r.fatigue,
    mana: r.mana,
    used: r.used,
    channel: r.channel,
  };
}, kaiId);

test('on a 390x844 phone a player can read ready, disabled, and drawer abilities via the info button without firing them, then still use an ability', async ({ device }) => {
  const gm = (await device('gm', { viewport: PHONE })).page;
  const player = (await device('player', { viewport: PHONE })).page;
  await setupGoblinDenGM(gm);
  const code = await createRoom(gm);
  await onboardPlayer(player, HUNTER, code);
  await expect.poll(() => player.evaluate(() => hunterApp.api.sync.room())).toBe(code);
  await dismissAll(player, 4);

  // Give the player two real class actives (Power Strike and Fireball) and ensure a stacked consumable item so the
  // hotbar has ready and cooldown slots and the More drawer has one consumable row.
  await player.evaluate(([ps, fb, potId]) => {
    const s = hunterApp.store;
    s.update(() => {
      const h = s.active();
      h.skills.push(
        { id: s.id('s'), name: ps.name, type: 'active', level: 1, label: null, desc: ps.desc ?? '', ability: ps },
        { id: s.id('s'), name: fb.name, type: 'active', level: 1, label: null, desc: fb.desc ?? '', ability: fb },
      );
    }, 'test-setup');
    hunterApp.api.inventory.addItem(s.active().id, { kind: 'ref', defId: potId, qty: 1 });
  }, [POWER_STRIKE, FIREBALL, POTION_DEF_ID] as const);

  await go(gm, 'gm');
  await expect(gm.locator('#gm-board .gm-card.remote', { hasText: HUNTER })).toHaveCount(1);
  await expect.poll(() => gm.evaluate(name => (hunterApp.api.sync.remoteSheets() as any[]).some(r => r.data.skills.some((k: any) => k.name === name)), POWER_STRIKE.name)).toBe(true);

  await go(gm, 'combat');
  await combat(gm).locator('[data-hsel]').selectOption({ label: `${HUNTER} (player phone)` });
  await combat(gm).locator('[data-addh]').tap();
  await combat(gm).locator('[data-qline]').fill(`${MONSTER} x1, E, brute`);
  await combat(gm).locator('[data-qadd]').tap();
  await combat(gm).locator('[data-start]').tap();
  await expect(map(gm).locator('.mp-tok.now')).toHaveCount(1);

  const ids = await gm.evaluate(([name, fbId, cdTicks]) => {
    let out = { kai: '', rat: '' };
    hunterApp.store.update((d: any) => {
      const f = d.fight;
      const kai = f.rows.find((r: any) => r.name === name);
      const rat = f.rows.find((r: any) => r.kind === 'monster');
      kai.place = { x: 2, y: 2 }; kai.at = f.now; kai.tie = 0;
      kai.readyAt = { ...(kai.readyAt || {}), [fbId]: f.now + cdTicks };
      rat.place = { x: 3, y: 2 }; rat.at = f.now + 1; rat.tie = 0;
      f.currentId = kai.id; f.log = [];
      out = { kai: kai.id, rat: rat.id };
    }, 'test-setup');
    return out;
  }, [HUNTER, FIREBALL.id, 2 * RULES.fight.round] as const);

  await setupDoc(player, HUNTER, { x: 2, y: 2 });
  await combat(gm).locator('[data-fview="map"]').tap();
  await go(player, 'combat');
  await expect(combat(player).locator('.tb-mine')).toContainText('YOUR TURN');
  await combat(player).locator('[data-fview="map"]').tap();
  for (const p of [gm, player]) await expect(token(p, ids.kai)).toBeVisible();
  for (const p of [gm, player]) await expect.poll(() => placeOf(p, ids.kai)).toEqual([2, 2]);
  for (const p of [gm, player]) await map(p).locator('[data-frame]').dblclick({ position: { x: 4, y: 4 } });

  const hot = map(player).locator('[data-hot]');
  const psInfo = hot.locator(`[data-ab-info="${POWER_STRIKE.id}"]`);
  const fbUse = hot.locator(`[data-ab="${FIREBALL.id}"]`);
  const fbInfo = hot.locator(`[data-ab-info="${FIREBALL.id}"]`);
  const panel = map(player).locator('[data-mapdt] .dt');

  await expect(psInfo).toBeVisible();
  await expect(fbUse).toBeDisabled();
  await expect(fbInfo).toBeEnabled();

  // Sibling markup (not nested inside use button) and thumb-sized >= 44px hit target at 390x844.
  const nestedCount = await hot.locator('[data-ab] [data-ab-info], [data-arm] [data-ab-info]').count();
  expect(nestedCount).toBe(0);
  const psBox = (await psInfo.boundingBox())!;
  expect(Math.min(psBox.width, psBox.height)).toBeGreaterThanOrEqual(44);

  const before = await rowSnapshot(gm, ids.kai);

  // 1. Tap 'i' on Power Strike: opens panel with ability name and non-empty plain description, does not fire.
  await player.evaluate(() => scrollTo(0, 0));
  await psInfo.tap();
  await expect(panel).toBeVisible();
  await expect(panel.locator('b')).toHaveText(POWER_STRIKE.name);
  await expect(panel.locator('p')).toHaveText(POWER_STRIKE.desc!);
  await expect(psInfo).toHaveAttribute('aria-expanded', 'true');
  await expect(map(player).locator('[data-confirm]')).toBeHidden();

  // Both the full open detail panel and the hotbar stay visible above the bottom nav bar without scrolling.
  const navBox = (await player.locator('.nav-bottom').boundingBox())!;
  const dtBox = (await panel.boundingBox())!;
  const hotBox = (await hot.boundingBox())!;
  expect(dtBox.y + dtBox.height).toBeLessThanOrEqual(hotBox.y + 2);
  expect(hotBox.y + hotBox.height).toBeLessThanOrEqual(navBox.y);

  await player.screenshot({
    path: process.env.ABILITY_INFO_SHOT || '.lead-scratch/ability-info-player.png',
    fullPage: false,
  });

  // 2. Close in one tap via the Close button.
  await panel.locator('[data-dt-close]').tap();
  await expect(panel).toHaveCount(0);
  await expect(psInfo).toHaveAttribute('aria-expanded', 'false');

  // 3. Re-open and close in one tap by tapping the same 'i' button again.
  await psInfo.tap();
  await expect(panel).toBeVisible();
  await psInfo.tap();
  await expect(panel).toHaveCount(0);

  // 4. Tap 'i' on the disabled cooldown slot (Fireball): opens detail with description and live cooldown.
  await fbInfo.tap();
  await expect(panel).toBeVisible();
  await expect(panel.locator('b')).toHaveText(FIREBALL.name);
  await expect(panel.locator('p')).toHaveText(FIREBALL.desc!);
  await expect(panel).toContainText('Ready in 2 rounds.');
  await panel.locator('[data-dt-close]').tap();
  await expect(panel).toHaveCount(0);

  // 5. Open More drawer and tap 'i' on the consumable item row.
  await hot.locator('[data-more]').tap();
  const drawer = map(player).locator('[data-drawer]');
  await expect(drawer).toBeVisible();
  const potInfo = drawer.locator(`[aria-label="About ${POTION.name}"]`);
  await expect(potInfo).toBeVisible();
  await potInfo.tap();
  await expect(panel).toBeVisible();
  await expect(panel.locator('b')).toHaveText(POTION.name);
  await expect(panel.locator('p')).toHaveText(POTION.desc);
  await panel.locator('[data-dt-close]').tap();
  await expect(panel).toHaveCount(0);
  await hot.locator('[data-more]').tap();

  // Verify no act went out during any info tap: row state and log are untouched.
  expect(await rowSnapshot(gm, ids.kai)).toEqual(before);

  // 6. A later tap on the use button still uses the ability normally.
  await lowestDice(gm);
  await hot.locator('[data-ab="attack"]').tap();
  await expect(map(player).locator('[data-confirm]')).toBeVisible();
  await tapTile(player, 3, 2);
  await map(player).locator('[data-go]').tap();
  await expect.poll(() => gm.evaluate(() => hunterApp.store.get().fight.log.length)).toBeGreaterThan(0);
});

test('opening a dodge prompt off turn or tapping a reachable tile closes the open info panel so the confirm bar stays tappable', async ({ device }) => {
  const gm = (await device('gm-overlap', { viewport: PHONE })).page;
  const player = (await device('player-overlap', { viewport: PHONE })).page;
  await setupGoblinDenGM(gm);
  const code = await createRoom(gm);
  await onboardPlayer(player, HUNTER, code);
  await expect.poll(() => player.evaluate(() => hunterApp.api.sync.room())).toBe(code);
  await dismissAll(player, 4);

  await go(gm, 'gm');
  await expect(gm.locator('#gm-board .gm-card.remote', { hasText: HUNTER })).toHaveCount(1);

  await go(gm, 'combat');
  await combat(gm).locator('[data-hsel]').selectOption({ label: `${HUNTER} (player phone)` });
  await combat(gm).locator('[data-addh]').tap();
  await combat(gm).locator('[data-msel]').selectOption({ label: 'Cerberus (C boss)' });
  await combat(gm).locator('[data-addm]').tap();
  await combat(gm).locator('[data-start]').tap();
  await expect(map(gm).locator('.mp-tok.now')).toHaveCount(1);

  const ids = await gm.evaluate((name) => {
    let out = { kai: '', boss: '' };
    hunterApp.store.update((d: any) => {
      const f = d.fight;
      const kai = f.rows.find((r: any) => r.name === name);
      const boss = f.rows.find((r: any) => r.name.startsWith('Cerberus'));
      kai.place = { x: 2, y: 2 }; kai.at = f.now; kai.tie = 0;
      boss.place = { x: 6, y: 2 }; boss.at = f.now + 1; boss.tie = 0;
      f.currentId = kai.id; f.log = [];
      out = { kai: kai.id, boss: boss.id };
    }, 'test-setup');
    return out;
  }, HUNTER);

  await setupDoc(player, HUNTER, { x: 2, y: 2 });
  await combat(gm).locator('[data-fview="map"]').tap();
  await go(player, 'combat');
  await expect(combat(player).locator('.tb-mine')).toContainText('YOUR TURN');
  await combat(player).locator('[data-fview="map"]').tap();
  for (const p of [gm, player]) await expect(token(p, ids.kai)).toBeVisible();
  for (const p of [gm, player]) await expect.poll(() => placeOf(p, ids.kai)).toEqual([2, 2]);
  for (const p of [gm, player]) await map(p).locator('[data-frame]').dblclick({ position: { x: 4, y: 4 } });

  const hot = map(player).locator('[data-hot]');
  const atkInfo = hot.locator('[data-ab-info="attack"]');
  const panel = map(player).locator('[data-mapdt] .dt');
  const goBtn = map(player).locator('[data-confirm] [data-go]');

  // Case 1: info open on turn, tap a reachable tile -> info closes and Move is tappable.
  await atkInfo.tap();
  await expect(panel).toBeVisible();
  await tapTile(player, 2, 3);
  await expect(panel).toHaveCount(0);
  await expect(goBtn).toHaveText('Move');
  await goBtn.tap();
  await expect.poll(() => placeOf(player, ids.kai)).toEqual([2, 3]);
  await expect.poll(() => placeOf(gm, ids.kai)).toEqual([2, 3]);

  // Case 2: pass to Cerberus (player off turn), open info off turn, GM fires dodgeable Hellfire Breath -> info closes and Dodge here is tappable.
  await gm.evaluate(({ kaiId, bossId }) => {
    hunterApp.store.update((d: any) => {
      const f = d.fight;
      const kai = f.rows.find((r: any) => r.id === kaiId);
      const boss = f.rows.find((r: any) => r.id === bossId);
      kai.place = { x: 2, y: 2 };
      boss.place = { x: 6, y: 2 }; boss.at = f.now; boss.tie = 0;
      f.currentId = boss.id;
    }, 'test-setup');
  }, { kaiId: ids.kai, bossId: ids.boss });
  await setupDoc(player, HUNTER, { x: 2, y: 2 });
  await expect(token(gm, ids.boss)).toHaveClass(/\bnow\b/);
  await expect.poll(() => placeOf(player, ids.kai)).toEqual([2, 2]);
  await expect(combat(player).locator('.tb-mine')).toBeHidden();

  await atkInfo.tap();
  await expect(panel).toBeVisible();

  await highestDice(gm);
  await map(gm).locator('[data-hot] .mp-hb', { hasText: 'Hellfire Breath' }).tap();
  const fbox = (await map(gm).locator('[data-frame]').boundingBox())!;
  await gm.mouse.move(fbox.x + fbox.width / 2, fbox.y + fbox.height / 2);
  for (let i = 0; i < 4; i++) await gm.mouse.wheel(0, 100);
  await tapTile(gm, 2, 3);
  await map(gm).locator('[data-go]').tap();

  await expect(goBtn).toHaveText('Dodge here');
  await expect(panel).toHaveCount(0);
  await goBtn.tap();
  await expect.poll(() => placeOf(gm, ids.kai).then(([x, y]) => x !== 2 || y !== 2)).toBe(true);
});
