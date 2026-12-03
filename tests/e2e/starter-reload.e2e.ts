// A GM who finished first-time setup with Start blank can still load the starter campaign from Stories or the Room
// lobby, see Tidewall Cannery Gate and the sample hunters without preloading a story, copy The Empty Seat from the
// Workshop to run Chapter 1 in a room, and get an "already loaded" notice rather than duplicates after leaving the room.
import type { Page } from '@playwright/test';
import {
  PHONE,
  ROOM_CODE,
  answerWindow,
  createRoom,
  dismissAll,
  expect,
  go,
  onboardPlayer,
  openApp,
  tapIfShown,
  test,
} from './helpers.ts';
import { copyExampleStory } from './copy-story.ts';
import { EMPTY_SEAT_NAME } from '../../src/core/empty-seat.ts';
import {
  PREGENS,
  STARTER_GATE,
  STARTER_REFUSAL_WORDS,
  STARTER_WORDS,
} from '../../src/core/starter.ts';
import { STORY_WORDS } from '../../src/core/story/run.ts';

async function onboardBlankGM(page: Page): Promise<void> {
  await openApp(page);
  for (const step of ['[data-yes]', '[data-gm]', '[data-blank]']) await tapIfShown(page, `.ob-overlay ${step}`);
  const ready = page.locator('.ob-overlay', { has: page.locator('h2', { hasText: 'Campaign ready' }) });
  await expect(ready).toBeVisible();
  await ready.locator('[data-oblater]').tap();
  await expect(page.locator('.ob-overlay')).toHaveCount(0);
  await dismissAll(page);
}

async function openGmSection(page: Page, id: string): Promise<void> {
  const tog = page.locator(`[data-tog="${id}"]`);
  if ((await tog.getAttribute('aria-expanded')) !== 'true') await tog.tap();
}

async function answerEachLocal(page: Page, title: string, count: number): Promise<void> {
  for (let i = 0; i < count; i++) await answerWindow(page, title);
}

test('blank GM loads starter campaign from Stories, starts Chapter 1 in a room, and after leaving sees the entry point report already loaded without duplicates', async ({ device }) => {
  const gm = (await device('gm-blank', { viewport: PHONE })).page;
  const player = (await device('player-blank', { viewport: PHONE })).page;
  const shotPath = process.env.STARTER_RELOAD_SHOT || '.lead-scratch/starter-reload-entry.png';

  await test.step('GM finishes setup with Start blank, opens Stories, and sees the Load starter campaign entry point', async () => {
    await onboardBlankGM(gm);
    await go(gm, 'gm');
    await openGmSection(gm, 'stories');

    const storiesBox = gm.locator('#gm-stories');
    const loadBtn = storiesBox.locator('[data-st-starter]');
    await expect(loadBtn).toBeVisible();
    await expect(loadBtn).toHaveText(STARTER_WORDS.button);
    await expect(loadBtn).not.toHaveClass(/\bprimary\b/);
    await expect(storiesBox.locator('[data-st-new]')).not.toHaveClass(/\bprimary\b/);
    await loadBtn.scrollIntoViewIfNeeded();
    await gm.waitForTimeout(150);
    await gm.screenshot({ path: shotPath, fullPage: false });
  });

  await test.step('loading from Stories adds Tidewall Cannery Gate and the 4 sample hunters with no story and without wiping Hunter', async () => {
    await gm.locator('#gm-stories [data-st-starter]').tap();
    const dialog = gm.locator('.sys-overlay.show .sys-window', { hasText: STARTER_WORDS.title });
    await expect(dialog).toBeVisible();
    const toggle = dialog.getByRole('checkbox', { name: STARTER_WORDS.pregensLabel });
    await expect(toggle).toBeChecked();
    await expect(dialog).toContainText(STARTER_WORDS.pregensHelp);

    await dialog.locator('.sys-actions button.primary', { hasText: STARTER_WORDS.button }).tap();
    await expect(dialog).toHaveCount(0);
    const toast = gm.locator('#toasts .toast', { hasText: STARTER_GATE.name });
    await expect(toast).toBeVisible();
    await expect(toast).not.toContainText(EMPTY_SEAT_NAME);

    await expect(gm.locator('#gm-stories')).toContainText(STORY_WORDS.noStories);
    await expect(gm.locator('#gm-stories [data-st-new]')).not.toHaveClass(/\bprimary\b/);

    const state = await gm.evaluate(() => {
      const s = hunterApp.store.get();
      return {
        stories: s.library.stories.map((st: any) => st.name),
        gates: s.gates.map((g: any) => g.name),
        hunters: s.hunters.map((h: any) => h.name),
        runs: s.storyRuns.length,
      };
    });
    expect(state.stories).toEqual([]);
    expect(state.gates).toEqual([STARTER_GATE.name]);
    expect(state.hunters).toEqual(['Hunter', ...PREGENS.map(p => p.name)]);
    expect(state.runs).toBe(0);

    await go(gm, 'gates');
    await expect(gm.locator('#view-gates .gate .gt-name', { hasText: STARTER_GATE.name })).toBeVisible();
  });

  await test.step('GM creates a room, a player joins, and copying The Empty Seat from Workshop lets the GM start Chapter 1', async () => {
    const code = await createRoom(gm);
    expect(code).toMatch(ROOM_CODE);

    await onboardPlayer(player, 'Kira Sol', code);
    await dismissAll(player);
    await expect.poll(
      () => gm.evaluate(() => (hunterApp.api.sync.remoteSheets() as any[]).map(r => r.data.name)),
      { timeout: 20_000 },
    ).toEqual(['Kira Sol']);

    await copyExampleStory(gm, EMPTY_SEAT_NAME);

    await go(gm, 'gm');
    await openGmSection(gm, 'stories');
    const turnOn = gm.locator('#gm-stories [data-st-turnon]');
    await expect(turnOn).toBeVisible();
    await expect(turnOn).not.toHaveClass(/\bprimary\b/);
    await turnOn.tap();
    const storyWin = gm.locator('.st-ov [role=dialog]');
    await storyWin.locator('[data-st-story]', { hasText: EMPTY_SEAT_NAME }).tap();
    await expect(storyWin.locator('[data-st-for="table"]')).toHaveAttribute('aria-pressed', 'true');
    await storyWin.locator('[data-st-go]').tap();

    // 5 local hunters (Hunter + 4 sample hunters) receive Chapter 1 on the GM device, and Kira Sol receives it in the room.
    await answerEachLocal(gm, 'SEAT ASSIGNED', PREGENS.length + 1);
    await expect(gm.locator('#gm-stories .st-card .st-at')).toContainText('Chapter 1 of 5: Seat Assigned.');
    await expect(player.locator('.sys-overlay.show', { hasText: 'SEAT ASSIGNED' })).toBeVisible({ timeout: 20_000 });
    await answerWindow(player, 'SEAT ASSIGNED');
  });

  await test.step('after leaving the room, the GM still finds the entry point in Room lobby and Stories, and tapping it reports already loaded without duplicates', async () => {
    await dismissAll(gm);
    await go(gm, 'room');
    await expect.poll(() => gm.evaluate(() => hunterApp.api.sync.room() as string | null)).not.toBeNull();
    await gm.evaluate(() => hunterApp.api.sync.leave());
    await expect.poll(() => gm.evaluate(() => hunterApp.api.sync.room() as string | null)).toBeNull();
    await expect(gm.locator('#view-room [data-lobby]')).toBeVisible();

    const lobbyBtn = gm.locator('#view-room [data-s="starter"] [data-roomstarter]');
    await expect(lobbyBtn).toBeVisible();
    await expect(lobbyBtn).toHaveText(STARTER_WORDS.button);
    await lobbyBtn.tap();
    const lobbyToast = gm.locator('#toasts .toast', { hasText: STARTER_REFUSAL_WORDS.already });
    await expect(lobbyToast).toBeVisible();
    await lobbyToast.locator('.t-x').tap();
    await expect(lobbyToast).toHaveCount(0);

    await go(gm, 'gm');
    await expect(gm.locator('#gm-room [data-gmstarter]')).toBeVisible();
    await openGmSection(gm, 'stories');
    const storiesBtn = gm.locator('#gm-stories [data-st-starter]');
    await expect(storiesBtn).toBeVisible();
    await storiesBtn.tap();
    await expect(gm.locator('#toasts .toast', { hasText: STARTER_REFUSAL_WORDS.already })).toBeVisible();

    const after = await gm.evaluate(() => {
      const s = hunterApp.store.get();
      return {
        stories: s.library.stories.map((st: any) => st.name),
        gates: s.gates.map((g: any) => g.name),
        hunters: s.hunters.map((h: any) => h.name),
      };
    });
    expect(after.stories).toEqual([EMPTY_SEAT_NAME]);
    expect(after.gates).toEqual([STARTER_GATE.name]);
    expect(after.hunters).toEqual(['Hunter', ...PREGENS.map(p => p.name)]);
  });
});

test('after clearing Tidewall Cannery Gate, Load starter campaign prompts to add a fresh detected Tidewall, keeps the cleared gate, and refuses a third load', async ({ device }) => {
  const gm = (await device('gm-cleared-tidewall', { viewport: PHONE })).page;

  await test.step('blank GM loads the starter campaign from Stories', async () => {
    await onboardBlankGM(gm);
    await go(gm, 'gm');
    await openGmSection(gm, 'stories');
    await gm.locator('#gm-stories [data-st-starter]').tap();

    const dialog = gm.locator('.sys-overlay.show .sys-window', { hasText: STARTER_WORDS.title });
    await expect(dialog).toBeVisible();
    await dialog.locator('.sys-actions button.primary', { hasText: STARTER_WORDS.button }).tap();
    await expect(dialog).toHaveCount(0);
    const toast = gm.locator('#toasts .toast', { hasText: STARTER_GATE.name });
    await expect(toast).toBeVisible();
    await toast.locator('.t-x').tap();
    await expect(toast).toHaveCount(0);
    expect(await gm.evaluate(() => hunterApp.store.get().library.stories.length)).toBe(0);
  });

  const firstGateId = await gm.evaluate(
    (name: string) => hunterApp.store.get().gates.find((g: any) => g.name === name)?.id as string,
    STARTER_GATE.name,
  );
  expect(firstGateId).toBeTruthy();

  await test.step('GM clears Tidewall Cannery Gate through the Clear gate panel', async () => {
    await go(gm, 'gates');
    const card = gm.locator(`#view-gates .gate[data-id="${firstGateId}"]`);
    await expect(card).toBeVisible();
    await card.locator('[data-act=clear]').tap();
    const cform = card.locator('form[data-form=clear]');
    await expect(cform).toBeVisible();
    await cform.locator('button[type=submit]').tap();
    await dismissAll(gm, 6);

    const status = await gm.evaluate(
      (id: string) => hunterApp.store.get().gates.find((g: any) => g.id === id)?.status as string,
      firstGateId,
    );
    expect(status).toBe('cleared');
  });

  let secondGateId = '';
  await test.step('tapping Load starter campaign opens the confirm dialog and adds a new detected Tidewall without removing the cleared one', async () => {
    await go(gm, 'gm');
    await openGmSection(gm, 'stories');
    await gm.locator('#gm-stories [data-st-starter]').tap();

    const dialog = gm.locator('.sys-overlay.show .sys-window', { hasText: STARTER_WORDS.title });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(STARTER_GATE.name);
    await expect(gm.locator('#toasts .toast', { hasText: STARTER_REFUSAL_WORDS.already })).toHaveCount(0);

    await dialog.locator('.sys-actions button.primary', { hasText: STARTER_WORDS.button }).tap();
    await expect(dialog).toHaveCount(0);

    const gates = await gm.evaluate(
      (name: string): { id: string; status: string }[] => hunterApp.store.get().gates
        .filter((g: any) => g.name === name)
        .map((g: any) => ({ id: g.id as string, status: g.status as string })),
      STARTER_GATE.name,
    );
    expect(gates).toHaveLength(2);
    expect(gates.find(g => g.id === firstGateId)?.status).toBe('cleared');
    const fresh = gates.find(g => g.id !== firstGateId);
    expect(fresh?.status).toBe('detected');
    secondGateId = fresh!.id;

    await go(gm, 'gates');
    await expect(gm.locator(`#gt-list .gate[data-id="${secondGateId}"]`)).toBeVisible();
  });

  await test.step('tapping Load starter campaign a third time reports already loaded and does not add a third gate', async () => {
    await go(gm, 'gm');
    await openGmSection(gm, 'stories');
    await gm.locator('#gm-stories [data-st-starter]').tap();

    await expect(gm.locator('#toasts .toast', { hasText: STARTER_REFUSAL_WORDS.already })).toBeVisible();
    await expect(gm.locator('.sys-overlay.show .sys-window', { hasText: STARTER_WORDS.title })).toHaveCount(0);

    const count = await gm.evaluate(
      (name: string) => hunterApp.store.get().gates.filter((g: any) => g.name === name).length,
      STARTER_GATE.name,
    );
    expect(count).toBe(2);
  });
});

test('a save holding the older Head Usher Tidewall gate: the strip will not start it, Load starter campaign upgrades it in place and says so, and a second load changes nothing', async ({ device }) => {
  const gm = (await device('gm-legacy-tidewall', { viewport: PHONE })).page;

  await test.step('blank GM loads the starter campaign, starts The Ledger, and then the gate is rewritten to the older Head Usher card', async () => {
    await onboardBlankGM(gm);
    await go(gm, 'gm');
    await openGmSection(gm, 'stories');
    await gm.locator('#gm-stories [data-st-starter]').tap();
    const dialog = gm.locator('.sys-overlay.show .sys-window', { hasText: STARTER_WORDS.title });
    await dialog.locator('.sys-actions button.primary', { hasText: STARTER_WORDS.button }).tap();
    await expect(dialog).toHaveCount(0);
    await dismissAll(gm);
    await openGmSection(gm, 'ledger');
    await gm.locator('#gm-ledger [data-ldg-start]').tap();
    await expect(gm.locator('#gm-ledger [data-ldg-staged-fights]')).toBeVisible();
    await dismissAll(gm);
    await gm.evaluate((name: string) => hunterApp.store.update((d: any) => {
      const g = d.gates.find((x: any) => x.name === name);
      g.classOffer = true;
      g.bossId = 'seed:head-usher';
      g.monsters = [{ monsterId: 'seed:goblin', count: 1, wave: 1 }, { monsterId: 'seed:usher', count: 2, wave: 2 }];
      g.npcs = [];
    }, 'drive-legacy-gate'), STARTER_GATE.name);
  });

  const gateId = await gm.evaluate((name: string) => hunterApp.store.get().gates.find((g: any) => g.name === name).id as string, STARTER_GATE.name);

  await test.step('the active Cannery strip offers no staged fight buttons for the legacy gate, and Load starter campaign in Stories says it upgrades in place', async () => {
    await go(gm, 'gm');
    await openGmSection(gm, 'ledger');
    await gm.evaluate(() => scrollTo(0, 0));
    await expect(gm.locator('#gm-ledger [data-ldg-stage-start]')).toHaveCount(0);
    await openGmSection(gm, 'stories');
    await gm.locator('#gm-stories [data-st-starter]').tap();
    const dialog = gm.locator('.sys-overlay.show .sys-window', { hasText: STARTER_WORDS.title });
    await expect(dialog).toContainText('Upgrade the older');
    await dialog.locator('.sys-actions button.primary', { hasText: STARTER_WORDS.button }).tap();
    await expect(dialog).toHaveCount(0);
    await expect(gm.locator('#toasts .toast', { hasText: 'Upgraded the older' })).toBeVisible();
  });

  await test.step('the same gate now carries the Ledger card with its wave roster, there is one Tidewall gate, and a second load says already loaded', async () => {
    const gates = await gm.evaluate((name: string) => hunterApp.store.get().gates
      .filter((g: any) => g.name === name)
      .map((g: any) => ({ id: g.id as string, classOffer: g.classOffer as boolean, bossId: g.bossId as string, status: g.status as string, npcCount: (g.npcs ?? []).length })), STARTER_GATE.name);
    expect(gates).toEqual([{ id: gateId, classOffer: false, bossId: STARTER_GATE.bossId, status: 'detected', npcCount: 4 }]);
    await dismissAll(gm);
    await go(gm, 'gm');
    await openGmSection(gm, 'stories');
    await gm.locator('#gm-stories [data-st-starter]').tap();
    await expect(gm.locator('#toasts .toast', { hasText: STARTER_REFUSAL_WORDS.already })).toBeVisible();
    await go(gm, 'gm');
    await openGmSection(gm, 'ledger');
    await gm.evaluate(() => scrollTo(0, 0));
    const roster = await gm.evaluate((name: string) => {
      const s = hunterApp.store.get();
      const g = s.gates.find((x: any) => x.name === name);
      const nameOf = (id: string) => s.library.npcs.find((n: any) => n.id === id)?.name as string;
      return (g.npcs as { npcId: string; wave: number }[]).map(n => `${n.wave}:${nameOf(n.npcId)}`).sort();
    }, STARTER_GATE.name);
    expect(roster).toEqual(['1:Mara Vance', '1:Tomas Greer', '2:Jin-ho Park', '2:Sera Lin']);
  });
});
