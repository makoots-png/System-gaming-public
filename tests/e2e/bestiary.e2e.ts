// Bestiary declutter (d4): folded Generate stat block form, single Add to fight button with count prompt,
// and runsFight(seat) gating (shown to GMs and solo players, hidden from room players).
import { test, expect, setupGoblinDenGM, onboardPlayer, createRoom, dismissAll, answerWindow, go, SMALL_PHONE } from './helpers.ts';
import { MONSTER_BOUNDS } from '../../src/core/registry/monsters.ts';

test('GM Generate stat block starts folded, opens to generate a monster, and stays hidden for players', async ({ device }) => {
  const gm = (await device('gm-gen', { viewport: SMALL_PHONE })).page;
  await setupGoblinDenGM(gm);
  await go(gm, 'bestiary');

  const fold = gm.locator('#view-bestiary [data-gen]');
  await expect(fold).toBeVisible();
  await expect(fold).not.toHaveAttribute('open', '');
  await expect(fold.locator('[data-genform] input[name="name"]')).toBeHidden();

  await fold.locator('summary').tap();
  await expect(fold).toHaveAttribute('open', '');
  await fold.locator('input[name="name"]').fill('Cave Stalker');
  await fold.locator('button[type="submit"]').tap();
  await expect(gm.locator('#view-bestiary .bst-card', { hasText: 'Cave Stalker' })).toBeVisible();

  const player = (await device('player-gen', { viewport: SMALL_PHONE })).page;
  await onboardPlayer(player, 'Sera');
  await dismissAll(player, 4);
  await go(player, 'bestiary');
  await expect(player.locator('#view-bestiary [data-gen]')).toBeHidden();
});

test('Bestiary cards omit per-card count inputs and Add to fight prompts for a count', async ({ device }) => {
  const gm = (await device('gm-add', { viewport: SMALL_PHONE })).page;
  await setupGoblinDenGM(gm);
  await go(gm, 'bestiary');

  await expect(gm.locator('#view-bestiary [data-count]')).toHaveCount(0);
  const goblinCard = gm.locator('#view-bestiary .bst-card', { hasText: 'Goblin' }).first();
  const cardName = (await goblinCard.locator('.nm').textContent())!.trim();
  const addBtn = goblinCard.locator('[data-addc]');
  await expect(addBtn).toHaveText('Add to fight');
  await expect(addBtn).toHaveAttribute('aria-label', `Add to fight: ${cardName}`);

  // Cancel leaves fight untouched
  await addBtn.tap();
  const promptWin = gm.locator('.sys-overlay.show .sys-window', { hasText: 'How many' });
  await expect(promptWin).toBeVisible();
  await expect(promptWin.locator('input.sys-input')).toHaveValue('1');
  await promptWin.locator('.sys-actions button', { hasText: 'Cancel' }).tap();
  await expect(promptWin).toHaveCount(0);
  expect(await gm.evaluate(() => (hunterApp.store.get().fight?.rows ?? []).length)).toBe(0);

  // Out-of-range counts (0 and copies + 1) stay open with a clear error and add nothing
  await addBtn.tap();
  await expect(promptWin).toBeVisible();
  const rangeErr = `Enter a value from 1 to ${MONSTER_BOUNDS.copies}.`;
  await promptWin.locator('input.sys-input').fill('0');
  await promptWin.locator('.sys-actions button', { hasText: 'Add to fight' }).tap();
  await expect(promptWin).toBeVisible();
  await expect(promptWin.locator('.sys-err')).toHaveText(rangeErr);
  expect(await gm.evaluate(() => (hunterApp.store.get().fight?.rows ?? []).length)).toBe(0);

  await promptWin.locator('input.sys-input').fill(String(MONSTER_BOUNDS.copies + 1));
  await promptWin.locator('.sys-actions button', { hasText: 'Add to fight' }).tap();
  await expect(promptWin).toBeVisible();
  await expect(promptWin.locator('.sys-err')).toHaveText(rangeErr);
  expect(await gm.evaluate(() => (hunterApp.store.get().fight?.rows ?? []).length)).toBe(0);

  // Confirm with 2 adds two copies
  await promptWin.locator('input.sys-input').fill('2');
  await promptWin.locator('.sys-actions button', { hasText: 'Add to fight' }).tap();
  await expect(promptWin).toHaveCount(0);
  await expect.poll(() => gm.evaluate(() => (hunterApp.store.get().fight?.rows ?? []).length)).toBe(2);
});

test('Add to fight stays gated only by runsFight: shown to solo players, hidden from room players', async ({ device }) => {
  const solo = (await device('solo-add', { viewport: SMALL_PHONE })).page;
  await onboardPlayer(solo, 'Solo Mira');
  await dismissAll(solo, 4);
  await go(solo, 'bestiary');

  await expect(solo.locator('#view-bestiary [data-count]')).toHaveCount(0);
  const firstAdd = solo.locator('#view-bestiary [data-addc]').first();
  await expect(firstAdd).toBeVisible();
  await firstAdd.tap();
  await answerWindow(solo, /Add .+ to fight/, 'Add to fight');
  await expect.poll(() => solo.evaluate(() => (hunterApp.store.get().fight?.rows ?? []).length)).toBe(1);

  const gm = (await device('gm-room')).page;
  await setupGoblinDenGM(gm);
  const code = await createRoom(gm);

  const player = (await device('player-room')).page;
  await onboardPlayer(player, 'Room Mira', code);
  await dismissAll(player, 4);
  await go(player, 'bestiary');
  await expect(player.locator('#view-bestiary [data-addc]')).toHaveCount(0);
});
