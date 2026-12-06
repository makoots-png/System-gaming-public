// Shared helpers for the battle map browser tests (tests/e2e/battle-map.e2e.ts and tests/e2e/battle-map-actions.e2e.ts).
import type { Page } from '@playwright/test';
import { expect, setupGoblinDenGM, onboardPlayer, createRoom, dismissAll, go } from './helpers.ts';

export const HUNTER = 'Kai Map';
export const MONSTER = 'Cave Rat';
export const BRAKK = 'Brakk Ironhide';

/** Every die rolls its lowest face: a reaction d20 of 1 is caught and a crit, so a use lands. */
export const lowestDice = (page: Page) => page.evaluate(() => Object.defineProperty(crypto, 'getRandomValues', { configurable: true, value: (a: Uint32Array) => a.fill(0) }));
/** Every die rolls its highest face: a reaction d20 of 20 uses all the time a slow ability gives to move. */
export const highestDice = (page: Page) => page.evaluate(() => Object.defineProperty(crypto, 'getRandomValues', { configurable: true, value: (a: Uint32Array) => a.fill(0xffffffff) }));
export const combat = (page: Page) => page.locator('#view-combat');
export const map = (page: Page) => combat(page).locator('[data-mapbox]');
export const token = (page: Page, id: string) => map(page).locator(`[data-tok="${id}"]`);
/** The share of HP a token's ring shows (`--f` of its ring). */
export const ringOf = (page: Page, id: string) => token(page, id).locator('.mp-ring').evaluate(el => Number((el as HTMLElement).style.getPropertyValue('--f')));
export const placeOf = (page: Page, id: string) => token(page, id).evaluate(el => [Number((el as HTMLElement).dataset['x']), Number((el as HTMLElement).dataset['y'])]);
export const fightNow = (gm: Page) => gm.evaluate(() => hunterApp.store.get().fight.now as number);

/** A GM and a player in one room, the player's card on the GM's party board. */
export async function room(device: (label: string) => Promise<{ page: Page }>): Promise<{ gm: Page; player: Page }> {
  const gm = (await device('gm')).page, player = (await device('player')).page;
  await setupGoblinDenGM(gm);
  const code = await createRoom(gm);
  await onboardPlayer(player, HUNTER, code);
  await expect.poll(() => player.evaluate(() => hunterApp.api.sync.room())).toBe(code);
  await dismissAll(player, 4);
  await go(gm, 'gm');
  await expect(gm.locator('#gm-board .gm-card.remote', { hasText: HUNTER })).toHaveCount(1);
  return { gm, player };
}

/**
 * The GM's fight with the player's hunter and `rats` rats (setup: the hunter at (2, 2), the rats from `ratAt`, the turn
 * the hunter's), both phones on the map. Answers the row ids.
 */
export async function fight(gm: Page, player: Page, ratAt: { x: number; y: number }[], brakkAt: { x: number; y: number } | null = null): Promise<{ kai: string; rats: string[] }> {
  await go(gm, 'combat');
  await combat(gm).locator('[data-hsel]').selectOption({ label: `${HUNTER} (player phone)` });
  await combat(gm).locator('[data-addh]').tap();
  if (brakkAt) { await combat(gm).locator('[data-hsel]').selectOption({ label: BRAKK }); await combat(gm).locator('[data-addh]').tap(); }
  await combat(gm).locator('[data-qline]').fill(`${MONSTER} x${ratAt.length}, E, brute`);
  await combat(gm).locator('[data-qadd]').tap();
  await combat(gm).locator('[data-start]').tap();
  await expect(map(gm).locator('.mp-tok.now')).toHaveCount(1);
  const ids = await gm.evaluate(([name, at, brakk]) => {
    let out = { kai: '', rats: [] as string[] };
    hunterApp.store.update((d: any) => {
      const f = d.fight, kai = f.rows.find((r: any) => r.name === name), rats = f.rows.filter((r: any) => r.kind === 'monster');
      const b = f.rows.find((r: any) => r.name === 'Brakk Ironhide');
      if (b && brakk) { b.place = brakk; b.at = f.now + 50; b.tie = 0; }
      kai.place = { x: 2, y: 2 }; kai.at = f.now; kai.tie = 0;
      rats.forEach((r: any, i: number) => { r.place = at[i]; r.at = f.now + 1 + i; r.tie = 0; });
      f.currentId = kai.id; f.log = [];
      out = { kai: kai.id, rats: rats.map((r: any) => r.id) };
    }, 'test-setup');
    return out;
  }, [HUNTER, ratAt, brakkAt] as const);
  await combat(gm).locator('[data-fview="map"]').tap();
  await go(player, 'combat');
  await expect(combat(player).locator('.tb-mine')).toContainText('YOUR TURN');
  await combat(player).locator('[data-fview="map"]').tap();
  for (const p of [gm, player]) await expect(token(p, ids.kai)).toBeVisible();
  // the start's doc may already call the hunter's turn, from where the fight first stood it: wait for the doc of the setup
  for (const p of [gm, player]) await expect.poll(() => placeOf(p, ids.kai)).toEqual([2, 2]);
  // the map opened while the fight was built and framed the tokens where they stood then: a double tap frames them again
  for (const p of [gm, player]) await map(p).locator('[data-frame]').dblclick({ position: { x: 4, y: 4 } });
  return ids;
}

/** Where the centre of tile (x, y) is on the page: the world layer's box, scaled by its zoom. */
export async function tileAt(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  await map(page).locator('[data-frame]').scrollIntoViewIfNeeded();
  return map(page).locator('[data-world]').evaluate((w, [tx, ty]) => {
    // the world is 40 pixels a tile at zoom 1 (map.js TILE); its box on the page is that times the zoom
    const r = w.getBoundingClientRect(), s = r.width / (w as HTMLElement).offsetWidth;
    return { x: r.left + (tx! + 0.5) * 40 * s, y: r.top + (ty! + 0.5) * 40 * s };
  }, [x, y]);
}

export async function tapTile(page: Page, x: number, y: number): Promise<void> {
  const p = await tileAt(page, x, y);
  await page.touchscreen.tap(p.x, p.y);
}
