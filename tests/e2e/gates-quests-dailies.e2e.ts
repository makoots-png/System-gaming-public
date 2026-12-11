import { test, expect, openApp, setupGoblinDenGM, onboardPlayer, createRoom, dismissAll, answerWindow, go, statusTab, workshopTab, gmTab, gmSection, gmRulesAdvanced, gmAction, openMore, activeHunter, gateByName, gateAct, questAct, bagAct, skillAct, rowMoreLabels, adhoc, ROOM_CODE, chooseList, PHONE, SMALL_PHONE, LAPTOP, type DeviceOptions } from './helpers.ts';
import type { Page } from '@playwright/test';
import { RULES } from '../../src/core/rules.ts';
import { CHAIN_WORDS } from '../../src/core/hunter/job-chain.ts';
import { RETURN_WORDS, returnNotice } from '../../src/core/hunter/penalty.ts';
import { newNpc, npcSheet, npcTierPreset, npcXp } from '../../src/core/registry/npcs.ts';
import { GATE_TEMPLATE_WORDS } from '../../src/core/gates/templates.ts';

/**
 * Each of `n` hunters' share of what a world gate pays, by the rule (design 4.1): a pot of `gateParty` times the
 * amount, shrunk by party / n past the party, split evenly and rounded down.
 */
const share = (amount: number, n: number, party = RULES.gateParty): number =>
  n <= 0 ? 0 : Math.floor(n <= party ? amount * party / n : amount * party * party / (n * n));
/** What each of `n` hunters takes of an E-rank Clear's gold roll (the Goblin Den's rank), as the Clear panel words it. */
const goldEachE = (n: number): string => {
  const [low = 0, high = 0] = RULES.loot.E.gold;
  return `${share(low, n).toLocaleString('en-US')} to ${share(high, n).toLocaleString('en-US')}`;
};

const lifetimeXp = (page: Page): Promise<Record<string, number>> => page.evaluate(() => Object.fromEntries(hunterApp.store.get().hunters.map((h: any) => {
  let total = h.xp;
  for (let l = 1; l < h.level; l++) total += 100 * l;
  return [h.name, total];
})));

const gained = (before: Record<string, number>, after: Record<string, number>): Record<string, number> => Object.fromEntries(Object.keys(after).map(k => [k, (after[k] ?? 0) - (before[k] ?? 0)]));

const gateCard = (page: Page, id: string) => page.locator(`#view-gates .gate[data-id="${id}"]`);

async function sys(page: Page, label: string): Promise<void> {
  const wanted = page.locator('.sys-overlay.show .sys-actions button', { hasText: label }).first();
  // only a window without the wanted button is tapped past: a window that opens between the two looks is not
  const anyPrimary = page.locator('.sys-overlay.show', { hasNot: page.locator('.sys-actions button', { hasText: label }) }).locator('.sys-actions button.primary').first();
  await expect.poll(async () => {
    if (await wanted.isVisible()) return true;
    if (await anyPrimary.isVisible()) await anyPrimary.tap();
    return false;
  }, { message: `System window button "${label}"` }).toBe(true);
  await wanted.tap();
}

async function startGate(page: Page, id: string): Promise<void> {
  await chooseList(page);
  await go(page, 'gates');
  await gateAct(page, gateCard(page, id), 'encounter');
  await page.locator('[aria-modal="true"] [data-apply]').tap();
  await expect(page.locator('#view-combat [data-end]').first()).toBeVisible();
}

const defeatAllMonsters = (page: Page) => page.evaluate(() => hunterApp.store.update((d: any) => {
  for (const r of d.fight.rows) if (r.side === 'foe') r.life = { at: 'dead' };
}, 'test-setup'));

async function endEncounter(page: Page): Promise<void> {
  const end = page.locator('#view-combat [data-end]').first();
  await end.evaluate((el: any) => el.scrollIntoView({ block: 'center' }));
  await end.tap();
}

async function openClearPanel(page: Page, id: string, tickAll = true) {
  const form = gateCard(page, id).locator('.gt-panel[data-form=clear]');
  await expect(form).toBeVisible();
  if (tickAll) for (const box of await form.locator('input[name=hid]').all()) if (!(await box.isChecked())) await box.tap();
  return form;
}

async function promisedXp(form: ReturnType<Page['locator']>): Promise<number> {
  const shown = form.locator('[data-clearxp]');
  const text = (await shown.count()) ? await shown.first().innerText() : await form.locator('.gt-notes').first().innerText();
  return Number((/\d[\d,]*/.exec(text) ?? ['NaN'])[0].replace(/,/g, ''));
}

async function submitClear(page: Page, form: ReturnType<Page['locator']>): Promise<Record<string, number>> {
  await form.locator('button[type=submit]').tap();
  await expect(form).toBeHidden();
  await dismissAll(page);
  return lifetimeXp(page);
}

const topWindow = (page: Page) => page.locator('.sys-overlay.show .sys-window').first();
const windowTitle = (page: Page) => topWindow(page).locator('.sys-title');

/** Taps Complete on a quest on Active, confirms, and returns once the completion window ("... COMPLETE") is on screen. */
async function completeQuest(page: Page, which: 'active' | 'daily', title?: RegExp | string): Promise<void> {
  await go(page, 'quests');
  await page.locator('#view-quests [data-tab="active"]').tap();
  const base = which === 'daily' ? page.locator('#view-quests .qc.kind-daily') : page.locator('#view-quests .qc');
  const scope = title ? base.filter({ hasText: title }) : base;
  const done = scope.locator('[data-done]').first();
  await done.evaluate((el: any) => el.scrollIntoView({ block: 'center' }));
  await done.tap();
  await expect(windowTitle(page)).toHaveText('Complete quest?');
  await topWindow(page).locator('.sys-actions button.primary', { hasText: 'Complete' }).tap();
  await expect(windowTitle(page)).toHaveText(/ COMPLETE$/);
}

/** A phone in New York whose clock starts at `start` and moves only as the test moves it. */
async function newYorkPhone(device: (label: string, options?: DeviceOptions) => Promise<{ page: Page }>, label: string, start: string): Promise<Page> {
  const { page } = await device(label, { timezoneId: 'America/New_York' });
  await page.clock.install({ time: new Date(start) });
  return page;
}

async function passMinutePast(page: Page, when: string): Promise<void> {
  await page.clock.setSystemTime(new Date(when));
  await page.clock.runFor(61_000);
  await page.waitForTimeout(300);
}

test('a gate cleared after End fight with XP pays each hunter its share of the gate XP once and the panel number matches', async ({ device }) => {
  const page = (await device('gm')).page;
  await setupGoblinDenGM(page);
  const gate = await gateByName(page, 'Goblin Den'), start = await lifetimeXp(page), n = Object.keys(start).length;
  await startGate(page, gate.id);
  const fought = await fightXp(page);
  await defeatAllMonsters(page);
  await endEncounter(page);
  await sys(page, 'Award XP to party');
  await sys(page, 'Mark gate cleared');
  const form = await openClearPanel(page, gate.id);
  const says = await promisedXp(form), beforeClear = await lifetimeXp(page);
  const after = await submitClear(page, form);
  expect(Object.values(gained(start, after)), 'XP each hunter got in total').toEqual(Object.values(start).map(() => share(fought, n) + share(Math.max(0, gate.xp - fought), n)));
  expect(Object.values(gained(beforeClear, after)), 'XP each hunter got at Clear').toEqual(Object.values(start).map(() => says));
});

test('a gate cleared from its card after End fight with XP and a reload pays each hunter its share of the gate XP once', async ({ device }) => {
  const page = (await device('gm')).page;
  await setupGoblinDenGM(page);
  const gate = await gateByName(page, 'Goblin Den'), start = await lifetimeXp(page), n = Object.keys(start).length;
  await startGate(page, gate.id);
  const fought = await fightXp(page);
  await defeatAllMonsters(page);
  await endEncounter(page);
  await sys(page, 'Award XP to party');
  await sys(page, 'Not yet');
  await dismissAll(page);
  await openApp(page);
  await dismissAll(page);
  await go(page, 'gates');
  await gateAct(page, gateCard(page, gate.id), 'clear');
  const form = await openClearPanel(page, gate.id);
  const says = await promisedXp(form), beforeClear = await lifetimeXp(page);
  const after = await submitClear(page, form);
  expect(Object.values(gained(start, after)), 'XP each hunter got in total').toEqual(Object.values(start).map(() => share(fought, n) + share(Math.max(0, gate.xp - fought), n)));
  expect(Object.values(gained(beforeClear, after)), 'XP each hunter got at Clear').toEqual(Object.values(start).map(() => says));
});

test('clearing a gate that never had an encounter pays each hunter the share of the gate XP the panel promises', async ({ device }) => {
  const page = (await device('gm')).page;
  await setupGoblinDenGM(page);
  const gate = await gateByName(page, 'Goblin Den'), start = await lifetimeXp(page), n = Object.keys(start).length;
  await go(page, 'gates');
  await gateAct(page, gateCard(page, gate.id), 'clear');
  const form = await openClearPanel(page, gate.id);
  const says = await promisedXp(form);
  // with no hunter picked the panel promises what the shares pay nobody: 0 (pay.ts `shareEach`)
  for (const box of await form.locator('input[name=hid]').all()) if (await box.isChecked()) await box.tap();
  await expect(form.locator('[data-clearxp]')).toHaveText('0');
  for (const box of await form.locator('input[name=hid]').all()) if (!(await box.isChecked())) await box.tap();
  const after = await submitClear(page, form);
  expect(says).toBe(share(gate.xp, n));
  expect(Object.values(gained(start, after))).toEqual(Object.values(start).map(() => share(gate.xp, n)));
});

test('a Clear panel open on a gate that is cleared elsewhere closes, and nothing can pay the gate a second time', async ({ device }) => {
  const page = (await device('gm')).page;
  await setupGoblinDenGM(page);
  const gate = await gateByName(page, 'Goblin Den'), start = await lifetimeXp(page);
  await gateAct(page, gateCard(page, gate.id), 'clear');
  const form = await openClearPanel(page, gate.id);
  // the gate cleared and paid from outside this card, as a player's solo run taken on this phone or another GM phone's world would leave it
  await page.evaluate(id => hunterApp.store.update((d: any) => {
    const g = d.gates.find((x: any) => x.id === id);
    g.status = 'cleared'; g.clearedDay = d.world.day; g.xpPaid = 999;
  }, 'test-setup'), gate.id);
  await expect(form).toHaveCount(0);
  await expect(gateCard(page, gate.id).locator('[data-act=clear]')).toHaveCount(0);
  await expect(gateCard(page, gate.id).locator('.gt-chip.st-cleared')).toHaveCount(1);
  const g = await page.evaluate(id => hunterApp.store.get().gates.find((x: any) => x.id === id), gate.id);
  expect([g.status, g.xpPaid, gained(start, await lifetimeXp(page))]).toEqual(['cleared', 999, Object.fromEntries(Object.keys(start).map(k => [k, 0]))]);
});

test('a gate cleared after End fight without XP still pays each hunter its share of the gate XP', async ({ device }) => {
  const page = (await device('gm')).page;
  await setupGoblinDenGM(page);
  const gate = await gateByName(page, 'Goblin Den'), start = await lifetimeXp(page), n = Object.keys(start).length;
  await startGate(page, gate.id);
  await defeatAllMonsters(page);
  await endEncounter(page);
  await sys(page, 'End without XP');
  await sys(page, 'Mark gate cleared');
  const form = await openClearPanel(page, gate.id);
  const says = await promisedXp(form);
  const after = await submitClear(page, form);
  expect(says).toBe(share(gate.xp, n));
  expect(Object.values(gained(start, after))).toEqual(Object.values(start).map(() => share(gate.xp, n)));
});

test('clearing a gate lists the room player, pre-ticked, and the party of 4 takes the gate XP each, the player once', async ({ device }) => {
  const gm = (await device('gm')).page, player = (await device('player')).page;
  await setupGoblinDenGM(gm);
  const code = await createRoom(gm);
  expect(code).toMatch(ROOM_CODE);
  await onboardPlayer(player, 'Kai Test', code);
  await expect.poll(() => gm.evaluate(() => hunterApp.api.sync.remoteSheets().some((r: any) => r.data && r.data.name === 'Kai Test'))).toBe(true);
  await dismissAll(player, 4);
  const gate = await gateByName(gm, 'Goblin Den'), start = await lifetimeXp(gm);
  const kaiBefore = await activeHunter(player);
  const kaiTotal = (h: any) => h.xp + 100 * (h.level - 1) * h.level / 2;

  await startGate(gm, gate.id);
  await gm.locator('#view-combat [data-tools-open]').tap();
  await gm.locator('#view-combat [data-addparty]').tap();
  await gm.locator('#view-combat [data-toolsx]').tap();
  await expect(gm.locator('#view-combat .cmb-row', { hasText: 'Kai Test' })).toHaveCount(1);
  await defeatAllMonsters(gm);
  await endEncounter(gm);
  await sys(gm, 'End without XP');
  await sys(gm, 'Mark gate cleared');
  const form = await openClearPanel(gm, gate.id, false);
  await expect(form.locator('label', { hasText: 'Kai Test' }).locator('input')).toHaveCount(1);
  const boxes = await form.locator('input[name=hid]').evaluateAll(all => all.map((b: any) => b.checked));
  expect(boxes.length, 'hunters listed in Award to').toBe(4);
  expect(boxes.every(Boolean), 'every hunter ticked').toBe(true);
  expect(share(gate.xp, boxes.length), 'a party of the gate\'s size takes the gate XP each').toBe(gate.xp);
  const after = await submitClear(gm, form);

  await expect.poll(async () => kaiTotal(await activeHunter(player)) - kaiTotal(kaiBefore)).toBe(gate.xp);
  await gm.waitForTimeout(2500);
  const kaiAfter = await activeHunter(player);
  expect(kaiTotal(kaiAfter) - kaiTotal(kaiBefore), 'XP Kai got').toBe(gate.xp);
  expect(kaiAfter.gold).toBeGreaterThan(kaiBefore.gold);
  expect(Object.values(gained(start, after)), 'XP the local hunters got').toEqual(Object.values(start).map(() => gate.xp));
});

test('the clear panel says the XP and gold each for the hunters ticked, more each as fewer are ticked, fits the phone, and pays exactly that', async ({ device }) => {
  const page = (await device('gm')).page;
  await setupGoblinDenGM(page);
  const gate = await gateByName(page, 'Goblin Den');
  const start = await lifetimeXp(page);
  expect(Object.keys(start).length, 'three hunters on the GM\'s phone').toBe(3);
  const goldBefore: number[] = await page.evaluate(() => hunterApp.store.get().hunters.map((h: any) => h.gold));
  await go(page, 'gates');
  await gateAct(page, gateCard(page, gate.id), 'clear');
  const form = await openClearPanel(page, gate.id);
  const gold = form.locator('[data-cleargold]'), boxes = form.locator('input[name=hid]');
  const [low = 0, high = 0] = RULES.loot.E.gold;
  const shownGold = async () => Number((await gold.innerText()).replace(/,/g, ''));
  await expect.poll(() => promisedXp(form)).toBe(share(gate.xp, 3));
  const gold3 = await shownGold();
  expect(gold3).toBeGreaterThanOrEqual(share(low, 3));
  expect(gold3).toBeLessThanOrEqual(share(high, 3));
  await test.step('the note fits a 390 px wide phone: nothing runs past the panel or the screen', async () => {
    const note = form.locator('.gt-notes');
    await note.scrollIntoViewIfNeeded();
    const fit = await note.evaluate((el: any) => ({ over: el.scrollWidth - el.clientWidth, right: el.getBoundingClientRect().right, wide: window.innerWidth }));
    expect(fit.wide).toBe(390);
    expect(fit.over, 'the note overflows its box').toBeLessThanOrEqual(0);
    expect(fit.right, 'the note runs past the screen').toBeLessThanOrEqual(fit.wide);
  });
  await boxes.nth(2).tap();
  await expect.poll(() => promisedXp(form)).toBe(share(gate.xp, 2));
  const gold2 = await shownGold();
  expect(gold2).toBeGreaterThan(gold3);
  expect(gold2).toBeGreaterThanOrEqual(share(low, 2));
  expect(gold2).toBeLessThanOrEqual(share(high, 2));
  await boxes.nth(2).tap();
  await expect.poll(() => promisedXp(form)).toBe(share(gate.xp, 3));
  await expect.poll(shownGold).toBe(gold3);
  const after = await submitClear(page, form);
  expect(Object.values(gained(start, after))).toEqual(Object.values(start).map(() => share(gate.xp, 3)));
  const goldGot = (await page.evaluate(() => hunterApp.store.get().hunters.map((h: any) => h.gold)) as number[]).map((g, i) => g - goldBefore[i]!);
  expect(new Set(goldGot).size, 'each hunter takes the same share of the roll').toBe(1);
  expect(goldGot[0]!).toBe(gold3);
});

/** The XP of every monster in the running fight: what Award XP shares among its hunters as the gate's pot. */
const fightXp = (page: Page): Promise<number> => page.evaluate(() => hunterApp.store.get().fight.rows
  .filter((r: any) => r.side === 'foe').reduce((sum: number, r: any) => sum + r.xp, 0));

async function editGateStatus(page: Page, id: string, status: string): Promise<void> {
  await go(page, 'gates');
  const done = page.locator('#gt-done');
  if (await done.isVisible() && !(await done.evaluate((el: any) => el.open))) await done.locator('summary').tap();
  await gateCard(page, id).locator('[data-act=edit]').tap();
  const form = gateCard(page, id).locator('.gt-panel[data-form=edit]');
  await form.locator('select[name=status]').selectOption(status);
  await form.locator('button[type=submit]').tap();
  await expect(form).toBeHidden();
}

async function endFightExpectingAward(page: Page): Promise<void> {
  await go(page, 'combat');
  await defeatAllMonsters(page);
  await endEncounter(page);
  await expect(topWindow(page)).toContainText('Fight over');
  await expect(topWindow(page), 'the End window does not say the XP was already paid').not.toContainText('already paid');
  await expect(page.locator('.sys-overlay.show .sys-actions button', { hasText: 'Award XP to party' })).toBeVisible();
}

test('a gate cleared with no hunters selected still lets its running fight award each hunter its share of the monster XP', async ({ device }) => {
  const page = (await device('gm')).page;
  await setupGoblinDenGM(page);
  const gate = await gateByName(page, 'Goblin Den');
  await startGate(page, gate.id);
  const xp = await fightXp(page), start = await lifetimeXp(page);

  await test.step('the GM clears the gate with every hunter unticked', async () => {
    await go(page, 'gates');
    await gateAct(page, gateCard(page, gate.id), 'clear');
    const form = await openClearPanel(page, gate.id, false);
    for (const box of await form.locator('input[name=hid]').all()) if (await box.isChecked()) await box.tap();
    await form.locator('button[type=submit]').tap();
    await sys(page, 'Clear without hunters');
    await expect(form).toBeHidden();
    await dismissAll(page);
    expect(await lifetimeXp(page), 'the clear paid nobody').toEqual(start);
  });

  await test.step('the fight ends and pays every hunter in it its share of the XP of its monsters', async () => {
    await endFightExpectingAward(page);
    await sys(page, 'Award XP to party');
    await dismissAll(page);
    const n = Object.keys(start).length;
    expect(Object.values(gained(start, await lifetimeXp(page)))).toEqual(Object.values(start).map(() => share(xp, n)));
  });
});

test('a gate set back to detected and cleared again in the edit form shows the day of the second clear', async ({ device }) => {
  const page = (await device('gm')).page;
  await setupGoblinDenGM(page);
  const gate = await gateByName(page, 'Goblin Den');
  const today = (): Promise<number> => page.evaluate(() => hunterApp.store.get().world.day);
  const first = await today();
  await editGateStatus(page, gate.id, 'cleared');
  await expect(gateCard(page, gate.id).locator('.gt-timer')).toHaveText(`Cleared on day ${first}`);
  await editGateStatus(page, gate.id, 'detected');
  for (let i = 0; i < 2; i++) {
    await page.locator('#view-gates [data-act=day][data-n="1"]').tap();
    await dismissAll(page);
  }
  expect(await today(), 'two days passed').toBe(first + 2);
  await editGateStatus(page, gate.id, 'cleared');
  await expect(gateCard(page, gate.id).locator('.gt-timer')).toHaveText(`Cleared on day ${first + 2}`);
});

test('a gate set to cleared in the edit form, which pays nobody, still lets its running fight award each hunter its share of the monster XP', async ({ device }) => {
  const page = (await device('gm')).page;
  await setupGoblinDenGM(page);
  const gate = await gateByName(page, 'Goblin Den');
  await startGate(page, gate.id);
  const xp = await fightXp(page), start = await lifetimeXp(page);
  await editGateStatus(page, gate.id, 'cleared');
  expect(await lifetimeXp(page), 'the edit form paid nobody').toEqual(start);
  await endFightExpectingAward(page);
  await sys(page, 'Award XP to party');
  await dismissAll(page);
  const n = Object.keys(start).length;
  expect(Object.values(gained(start, await lifetimeXp(page)))).toEqual(Object.values(start).map(() => share(xp, n)));
});

test('a Lv 10 hunter works the Job Change chain from the Quests tab and becomes a Fighter', async ({ device }) => {
  const page = (await device('gm')).page;
  await setupGoblinDenGM(page);
  await page.evaluate(() => hunterApp.store.update(() => { const h = hunterApp.store.active(); h.level = 10; h.xp = 0; }, 'test-setup'));
  const hunterName = (await activeHunter(page)).name;
  const job = (title: string) => page.locator('#view-quests .qc', { hasText: title });

  await test.step('the GM issues the chain and the quest list moves straight to step 2', async () => {
    await go(page, 'quests');
    await page.locator('#view-quests [data-chain]').tap();
    await sys(page, hunterName);
    await sys(page, 'Fighter');
    await expect(windowTitle(page)).toHaveText('QUEST COMPLETE');
    await dismissAll(page);
    await page.locator('#view-quests [data-tab="active"]').tap();
    await expect(job('Job Change 2/3: The Job Change Dungeon')).toHaveCount(1);
    await expect(job('Job Change 1/3')).toHaveCount(0);
  });

  await test.step('finishing step 2 unlocks step 3', async () => {
    await completeQuest(page, 'active', 'Job Change 2/3');
    await dismissAll(page);
    await go(page, 'quests');
    await page.locator('#view-quests [data-tab="active"]').tap();
    await expect(job('Job Change 3/3: Knight Captain')).toHaveCount(1);
  });

  await test.step('finishing step 3 announces the job and the hunter has it', async () => {
    await completeQuest(page, 'active', 'Job Change 3/3');
    await expect(topWindow(page)).toContainText('JOB CHANGE COMPLETE');
    await expect(topWindow(page)).toContainText('You are now a Fighter');
    await dismissAll(page);
    expect((await activeHunter(page)).job).toBe('Fighter');
    await go(page, 'quests');
    await page.locator('#view-quests [data-tab="active"]').tap();
    await expect(job('Job Change')).toHaveCount(0);
  });
});

test('every job can be earned through the Job Change chain when it is issued at Lv 1, 10 or 30', async ({ device }) => {
  const page = (await device('gm')).page;
  await setupGoblinDenGM(page);
  const failures = await page.evaluate(async () => {
    const A = hunterApp.api, s = hunterApp.store, out: string[] = [], pause = () => new Promise(r => setTimeout(r, 30));
    for (const job of ['Fighter', 'Assassin', 'Mage', 'Tanker', 'Healer', 'Ranger']) for (const level of [1, 10, 30]) {
      const hid = s.active().id;
      s.update(() => { const h = s.hunter(hid); h.level = level; h.peakLevel = level; h.xp = 0; h.job = null; h.jobChain = null; h.quests = h.quests.filter((q: any) => !q.chainId); }, 'test-setup');
      A.quests.issueJobChain(hid, job); await pause();
      // Level 1 to 10 costs 100 XP per level held (xpPerLevel in rules.ts): 100 x (1 + 2 + ... + 9) = 4500.
      if (level < 10) A.hunter.gainXP(hid, 4500);
      await pause();
      for (const step of [2, 3]) {
        const c = s.hunter(hid).jobChain, q = c && c.step === step && s.hunter(hid).quests.find((x: any) => x.id === c.questId && x.status === 'active');
        if (!q) { out.push(`${job}@${level}: no step ${step}`); break; }
        await A.quests.complete(hid, q.id); await pause();
      }
      if (s.hunter(hid).job !== job) out.push(`${job}@${level}: job ${s.hunter(hid).job}`);
    }
    return out;
  });
  await dismissAll(page, 40);
  expect(failures).toEqual([]);
});

test('on a GM device, pre-made hunters roll over without a penalty and a hunter who did a daily is penalized when they skip', async ({ device }) => {
  const page = await newYorkPhone(device, 'gm', '2026-11-10T12:00:00-05:00');
  await setupGoblinDenGM(page);
  const hunters: string[] = await page.evaluate(() => hunterApp.store.get().hunters.map((h: any) => h.name));
  const penaltyChips = page.locator('#gm-board .gm-card .gm-chip.pen');
  const dailyChips = page.locator('#gm-board .gm-card .gm-chip', { hasText: /^Daily \d\/1$/ });

  await test.step('the Quests tab does not warn of a penalty that will not come', async () => {
    await go(page, 'quests');
    await page.clock.runFor(2000);
    await expect(page.locator('#view-quests [data-warn]')).toBeHidden();
  });

  await test.step('a day passes with every daily at 40 progress and nobody is penalized', async () => {
    await page.evaluate(() => hunterApp.store.update(() => { for (const h of hunterApp.store.get().hunters) h.quests.find((q: any) => q.kind === 'daily').objectives[0].progress = 40; }, 'test-setup'));
    await passMinutePast(page, '2026-11-11T12:00:00-05:00');
    await expect(page.locator('.sys-overlay.show')).toHaveCount(0);
    await go(page, 'gm');
    await expect(penaltyChips).toHaveCount(0);
    await expect(dailyChips).toHaveText(hunters.map(() => 'Daily 0/1'));
  });

  await test.step('the GM hunter completes the new daily, then two days pass: only that hunter is penalized', async () => {
    await completeQuest(page, 'daily');
    await dismissAll(page);
    await passMinutePast(page, '2026-11-13T12:00:00-05:00');
    await expect(page.locator('.sys-overlay.show')).toHaveCount(0);
    await expect(page.locator('#toasts .toast[data-key="return-notice"]')).toContainText('Brakk');
    await go(page, 'gm');
    await expect(penaltyChips).toHaveCount(1);
    await expect(page.locator('#gm-board .gm-card', { hasText: 'Brakk Ironhide' }).locator('.gm-chip.pen')).toHaveCount(1);
  });
});

test('on a player device, a missed daily is penalized calmly without a blocking popup and the sheet shows the Penalized chip', async ({ device }) => {
  const page = await newYorkPhone(device, 'player', '2026-11-10T12:00:00-05:00');
  await onboardPlayer(page, 'Solo Test');
  await dismissAll(page);
  await passMinutePast(page, '2026-11-11T12:00:00-05:00');
  await expect(page.locator('.sys-overlay.show')).toHaveCount(0);
  await go(page, 'status');
  await expect(page.locator('#view-status [data-return-notice]')).toBeVisible();
  await expect(page.locator('#view-status [data-return-notice]')).toContainText(returnNotice({ days: 1, penaltyCheck: 2 }).title);
  await expect(page.locator('#view-status [data-chip="penalized"]')).toBeVisible();
});

test('reopening a player after 7 days away shows a calm return notice, zero penalty popup, and zero unrequested personal gates at 360 and 1280', async ({ device }) => {
  for (const viewport of [SMALL_PHONE, LAPTOP]) {
    const { page } = await device(`return-7d-${viewport.width}`, { timezoneId: 'America/New_York', viewport });
    await page.clock.install({ time: new Date('2026-11-10T12:00:00-05:00') });
    await onboardPlayer(page, 'Sora Return');
    await dismissAll(page);
    await passMinutePast(page, '2026-11-17T12:00:00-05:00');
    await expect(page.locator('.sys-overlay.show')).toHaveCount(0);

    await go(page, 'status');
    const notice = page.locator('#view-status [data-return-notice]');
    const expected = returnNotice({ days: 7, penaltyCheck: 2 });
    await expect(notice).toBeVisible();
    await expect(notice).toContainText(expected.title);
    await expect(notice).toContainText(expected.body);
    await expect(page.locator('#view-status [data-chip="penalized"]')).toBeVisible();
    await expect(page.locator('#view-status [data-dnote]')).toContainText('Penalty Zone: -2 to all checks.');
    const noOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    expect(noOverflow).toBe(true);

    const h = await activeHunter(page);
    expect(h.solo.gates).toHaveLength(0);

    await go(page, 'gates');
    await expect(page.locator('#view-gates .gate.solo[data-solo^="personal:"]')).toHaveCount(0);

    await go(page, 'dice');
    await expect(page.locator('#view-dice [data-check-note]')).toContainText('Penalty Zone: -2 to all checks.');

    await go(page, 'status');
    await notice.locator('[data-ret-quests]').tap();
    await expect(page).toHaveURL(/#\/quests$/);
    await expect(page.locator('#view-quests .qc.kind-penalty')).toHaveCount(1);
    expect(RETURN_WORDS.openQuests).toBe('Open Quests');
  }
});

test('a daily streak keeps counting across the night the clocks fall back', async ({ device }) => {
  const page = await newYorkPhone(device, 'player', '2026-10-31T12:00:00-04:00');
  await onboardPlayer(page, 'Solo Test');
  await dismissAll(page);

  await completeQuest(page, 'daily');
  await expect(topWindow(page)).toContainText('DAILY QUEST COMPLETE');
  await expect(topWindow(page)).toContainText('Streak: 1 day');
  await dismissAll(page);

  await test.step('with the daily completed: no Daily tab, countdown hidden on Active, daily in Completed, and Quests | Gates header switches views', async () => {
    await expect(page.locator('#view-quests [data-tab="daily"]')).toHaveCount(0);
    await expect(page.locator('#view-quests [data-countdown]')).toBeHidden();
    await page.locator('#view-quests [data-tab="done"]').tap();
    await expect(page.locator('#view-quests .qc.kind-daily[data-st="done"]')).toHaveCount(1);
    await page.locator('#view-quests [data-qg="gates"]').tap();
    await expect(page).toHaveURL(/#\/gates$/);
    await expect(page.locator('#view-gates')).toBeVisible();
    await expect(page.locator('#view-gates [data-qg="gates"]')).toHaveAttribute('aria-current', 'page');
    await page.locator('#view-gates [data-qg="quests"]').tap();
    await expect(page).toHaveURL(/#\/quests$/);
    await expect(page.locator('#view-quests')).toBeVisible();
    await expect(page.locator('#view-quests [data-qg="quests"]')).toHaveAttribute('aria-current', 'page');
  });

  await passMinutePast(page, '2026-11-01T23:30:00-05:00');
  await dismissAll(page);
  await completeQuest(page, 'daily');
  await expect(topWindow(page)).toContainText('DAILY QUEST COMPLETE');
  await expect(topWindow(page)).toContainText('Streak: 2 days');
});

test('on the morning the clocks spring forward, a missed daily is penalized when the countdown reaches zero, not an hour later', async ({ device }) => {
  const page = await newYorkPhone(device, 'player', '2026-03-07T12:00:00-05:00');
  await onboardPlayer(page, 'Solo Test');
  await dismissAll(page);
  // setup: personal gates off, so the gates the System opens over the night do not stand in front of the penalty's window
  await page.evaluate(() => hunterApp.store.update((d: any) => { d.settings.dailyResetHour = 4; d.rulesOverrides.solo = { personal: false }; }, 'test-setup'));

  await test.step('a minute before 4:00 the countdown is under a minute and nothing has happened', async () => {
    await page.clock.pauseAt(new Date('2026-03-08T03:58:00-04:00'));
    await page.clock.runFor(61_000);
    await go(page, 'quests');
    await page.locator('#view-quests [data-tab="active"]').tap();
    await expect(page.locator('#view-quests [data-countdown]')).toBeVisible();
    await expect(page.locator('#view-quests [data-countdown]')).toHaveText('Resets in 00:00:59');
    await page.clock.runFor(58_000);
    expect(await topWindow(page).isVisible()).toBe(false);
  });

  await test.step('at 4:00 EDT the penalty applies calmly with no blocking popup and the Penalty Zone quest appears', async () => {
    await page.clock.runFor(2_000);
    await expect(page.locator('#view-quests .qc.kind-penalty')).toHaveCount(1);
    await expect(page.locator('.sys-overlay.show')).toHaveCount(0);
    await expect(page.locator('#toasts .toast[data-key="return-notice"]')).toBeVisible();
  });
});

test('an urgent quest fails at its due time, and asks for a new due time before it is reopened', async ({ device }) => {
  const page = await newYorkPhone(device, 'player', '2026-11-10T12:00:00-05:00');
  await onboardPlayer(page, 'Solo Test');
  await dismissAll(page);
  const form = page.locator('#view-quests form[data-form]');
  const card = page.locator('#view-quests .qc', { hasText: 'Hold the bridge' });

  await test.step('the player makes an urgent quest due at 12:10', async () => {
    await go(page, 'quests');
    await page.locator('#view-quests [data-new]').tap();
    await form.locator('[name=kind]').selectOption('urgent');
    await form.locator('[name=title]').fill('Hold the bridge');
    await form.locator('[name=dueAt]').fill('2026-11-10T12:10');
    await form.locator('button[type=submit]').tap();
    await expect(card).toHaveCount(1);
  });

  await test.step('it fails at 12:10, not before', async () => {
    await page.clock.pauseAt(new Date('2026-11-10T12:09:59-05:00'));
    expect(await topWindow(page).isVisible()).toBe(false);
    await page.clock.runFor(2_000);
    await expect(windowTitle(page)).toHaveText('Quest failed');
    await dismissAll(page);
  });

  await test.step('Reopen asks for a new due time; with one the quest is active again', async () => {
    await page.locator('#view-quests [data-tab="failed"]').tap();
    await questAct(page, card, 'reopen');
    await expect(page.locator('#toasts .toast').last()).toContainText('Set a new due time first.');
    await expect(form.locator('[data-ftitle]')).toHaveText('Edit quest');
    await form.locator('[name=dueAt]').fill('2026-11-10T13:00');
    await form.locator('button[type=submit]').tap();
    await questAct(page, card, 'reopen');
    await page.locator('#view-quests [data-tab="active"]').tap();
    await expect(card.locator('[data-done]')).toBeVisible();
  });
});

test('E gates spawn E-sized packs of regular monsters and D gates keep 2 to 6', async ({ device }) => {
  const page = (await device('gm')).page;
  await setupGoblinDenGM(page);
  const r = await page.evaluate(() => {
    const A = hunterApp.api, counts: Record<string, number[]> = { E: [], D: [] };
    for (const rank of ['E', 'D']) for (let i = 0; i < 60; i++) {
      const g = A.gates.spawn({ rank, type: 'normal' });
      counts[rank]!.push(g.monsters.reduce((a: number, m: any) => a + m.count, 0));
    }
    const range = hunterApp.rules().gateSpawn.regulars;
    return { E: [Math.min(...counts.E!), Math.max(...counts.E!)], D: [Math.min(...counts.D!), Math.max(...counts.D!)], rule: range ? range.E : null };
  });
  expect(r.rule, 'E range in the rules').not.toBeNull();
  expect(r.E[0]).toBeGreaterThanOrEqual(r.rule[0]);
  expect(r.E[1]).toBeLessThanOrEqual(r.rule[1]);
  expect(r.E[1]).toBeLessThan(6);
  expect(r.D[0]).toBeGreaterThanOrEqual(2);
  expect(r.D[1]).toBeLessThanOrEqual(6);
});

test('ability points and the HP refill cannot be farmed by gaining levels, spending the points, losing the levels and regaining them', async ({ device }) => {
  const page = (await device('gm')).page;
  await setupGoblinDenGM(page);
  const sheet = async () => {
    await statusTab(page, 'live');
    const text = async (sel: string) => (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ').trim();
    const level = Number(await text('#view-status [data-lv]'));
    const hp = await text('#view-status [data-bar="hp"] .bar-nums');
    const mana = await text('#view-status [data-bar="mana"] .bar-nums');
    await statusTab(page, 'build');
    return {
      level,
      points: Number(await text('#view-status [data-ap]')),
      str: Number(await text('#view-status .stat[data-k="str"] [data-v]')),
      hp,
      mana,
    };
  };
  const award = async (xp: number) => {
    await gmAction(page, 'award');
    const hid = (await activeHunter(page)).id, box = page.locator(`#gm-targets input[data-sel="${hid}"]`);
    if (!(await box.isChecked())) await box.tap();
    await page.locator('#gm-xp').fill(String(xp));
    await page.locator('#gm-award-go').tap();
  };

  const start = await sheet();
  expect(start.level).toBe(1);

  await award(500);
  await expect.poll(async () => (await activeHunter(page)).level).toBeGreaterThan(1);
  await answerWindow(page, 'REWARDS ACQUIRED');
  await answerWindow(page, 'LEVEL UP!');
  const levelled = await sheet();
  expect(levelled.points).toBeGreaterThan(0);

  for (let i = 0; i < levelled.points; i++) await page.locator('#view-status .stat[data-k="str"] [data-dir="1"]').tap();
  await page.locator('#view-status [data-confirm]').tap();
  await expect(page.locator('#view-status [data-ap]')).toHaveText('0');
  const spent = await sheet();
  expect(spent.str).toBe(levelled.str + levelled.points);

  await award(-500);
  await expect.poll(async () => (await activeHunter(page)).level).toBe(1);
  await answerWindow(page, 'REWARDS ACQUIRED');

  await award(500);
  await expect.poll(async () => (await activeHunter(page)).level).toBe(levelled.level);
  await answerWindow(page, 'REWARDS ACQUIRED');
  await answerWindow(page, 'LEVEL UP!');
  const again = await sheet();
  expect(again.level).toBe(levelled.level);
  expect(again.str + again.points, 'STR plus unspent points').toBe(spent.str + spent.points);
  // Level 1 clamped HP to the level 1 maximum. Regaining levels 2 and 3 does not refill, so HP stays there. Brakk's
  // Vitality is 18, Iron Skin's 2 and his earned Tanker signature's 1, so 21, and a level 1 body has 52 HP
  // (`hpBase` 45, `hpVitCap` 0.9, `half` 40). Level 3 grows that by 1 + 2/24 (`growthDiv` 24) to 56.
  // Mana does not grow with level (`manaBase`), so it stays full.
  const [hp, hpMax] = again.hp.replace(/[,\s]/g, '').split('/').map(Number);
  const [mana, manaMax] = again.mana.replace(/[,\s]/g, '').split('/').map(Number);
  expect({ hp, hpMax, mana }, 'HP and mana after regaining lost levels').toEqual({ hp: 52, hpMax: 56, mana: manaMax });
});

const strCheck = async (page: Page): Promise<number> => {
  await go(page, 'status');
  return +(await page.locator('#view-status [data-qroll="str"] [data-qm]').innerText()).replace('−', '-');
};
const penalizedChip = (page: Page) => page.locator('#view-status [data-chips] [data-chip="penalized"]');
/** The Penalty Zone quest cards on one tab of the Quests view. */
async function penaltyCards(page: Page, tab: 'active' | 'failed') {
  await go(page, 'quests');
  await page.locator(`#view-quests [data-tab="${tab}"]`).tap();
  return page.locator('#view-quests .qc.kind-penalty');
}
/** A player on the New York clock whose daily stays undone, after the first rollover: penalized calmly with no blocking modal. */
async function penalizedPlayer(device: (label: string) => Promise<{ page: Page }>): Promise<{ page: Page; check0: number }> {
  const page = await newYorkPhone(device, 'player', '2026-11-10T12:00:00-05:00');
  await onboardPlayer(page, 'Solo Test');
  await dismissAll(page);
  const check0 = await strCheck(page);
  await passMinutePast(page, '2026-11-11T12:00:00-05:00');
  await expect(page.locator('.sys-overlay.show')).toHaveCount(0);
  await expect.poll(async () => Boolean((await activeHunter(page)).penalty)).toBe(true);
  return { page, check0 };
}

test('a player who clears the Penalty Zone quest loses the Penalized chip and the -2 on checks', async ({ device }) => {
  const { page, check0 } = await penalizedPlayer(device);

  await test.step('after a missed daily the sheet shows Penalized and checks are 2 lower (penaltyCheck in rules.ts)', async () => {
    await go(page, 'status');
    await expect(penalizedChip(page)).toHaveCount(1);
    expect(await strCheck(page)).toBe(check0 - 2);
  });

  await test.step('completing the Penalty Zone quest says PENALTY ZONE CLEARED', async () => {
    await (await penaltyCards(page, 'active')).locator('[data-done]').tap();
    await expect(windowTitle(page)).toHaveText('Complete quest?');
    await topWindow(page).locator('.sys-actions button.primary', { hasText: 'Complete' }).tap();
    await expect(windowTitle(page)).toHaveText('PENALTY ZONE CLEARED');
    await dismissAll(page);
  });

  await test.step('the chip is gone and checks are back where they were', async () => {
    await go(page, 'status');
    await expect(penalizedChip(page)).toHaveCount(0);
    expect(await strCheck(page)).toBe(check0);
  });
});

test('a player who fails the Penalty Zone quest stays Penalized, and the next missed day brings a new Penalty Zone quest', async ({ device }) => {
  const { page } = await penalizedPlayer(device);

  await test.step('failing the Penalty Zone quest leaves the hunter Penalized', async () => {
    await questAct(page, await penaltyCards(page, 'active'), 'fail');
    await expect(windowTitle(page)).toHaveText('Fail quest?');
    await topWindow(page).locator('.sys-actions button', { hasText: 'Fail quest' }).tap();
    await expect(page.locator('.sys-overlay.show')).toHaveCount(0);
    await expect(await penaltyCards(page, 'active')).toHaveCount(0);
    await go(page, 'status');
    await expect(penalizedChip(page)).toHaveCount(1);
  });

  await test.step('the next missed day gives a new Penalty Zone quest with no blocking popup; the failed one stays failed', async () => {
    await passMinutePast(page, '2026-11-12T12:00:00-05:00');
    await expect(page.locator('.sys-overlay.show')).toHaveCount(0);
    await expect(await penaltyCards(page, 'active')).toHaveCount(1);
    await expect(await penaltyCards(page, 'failed')).toHaveCount(1);
    await go(page, 'status');
    await expect(penalizedChip(page)).toHaveCount(1);
  });

  await test.step('the penalty holds both missed days and is tied to the new quest', async () => {
    // Nov 11 and Nov 12 each rolled over with the daily undone: 1 + 1 = 2 days.
    const h = await activeHunter(page);
    const open = h.quests.find((q: any) => q.kind === 'penalty' && q.status === 'active');
    expect(h.penalty).toMatchObject({ days: 2, questId: open.id });
  });
});

test('the edit form of a Penalty Zone quest has no Kind, and a saved edit keeps it the Penalty Zone quest', async ({ device }) => {
  const { page } = await penalizedPlayer(device);
  const card = await penaltyCards(page, 'active');
  await card.locator('[data-edit]').tap();
  const form = page.locator('#view-quests form[data-form]');
  await expect(form.locator('[data-ftitle]')).toHaveText('Edit quest');
  await expect(form.locator('select[name="kind"]')).toBeHidden();
  await expect(form.locator('input[name="title"]')).toBeVisible();
  await form.locator('input[name="title"]').fill('Penalty Zone: the swamp');
  await form.locator('button[type="submit"]').tap();
  await expect(form).toBeHidden();
  await expect((await penaltyCards(page, 'active')).locator('.qc-title')).toHaveText('Penalty Zone: the swamp');
  const h = await activeHunter(page);
  expect(h.quests.find((q: any) => q.id === h.penalty.questId)).toMatchObject({ kind: 'penalty', title: 'Penalty Zone: the swamp' });
});

test('a player sees no Delete on the Penalty Zone quest that holds their penalty; the GM deletes it and the penalty is lifted', async ({ device }) => {
  await test.step('the player\'s Penalty Zone quest offers Complete and Fail but no Delete, open or failed; their daily still offers Delete', async () => {
    const { page } = await penalizedPlayer(device);
    const open = await penaltyCards(page, 'active');
    expect(await rowMoreLabels(page, open)).toEqual(['Fail']);
    await questAct(page, open, 'fail');
    await expect(windowTitle(page)).toHaveText('Fail quest?');
    await topWindow(page).locator('.sys-actions button', { hasText: 'Fail quest' }).tap();
    await expect(page.locator('.sys-overlay.show')).toHaveCount(0);
    const failed = await penaltyCards(page, 'failed');
    await expect(failed).toHaveCount(1);
    expect(await rowMoreLabels(page, failed)).toEqual(['Reopen']);
    await page.locator('#view-quests [data-tab="active"]').tap();
    expect(await rowMoreLabels(page, page.locator('#view-quests .qc.kind-daily'))).toContain('Delete');
  });

  await test.step('on the GM\'s phone the same quest offers Delete, the window says it lifts the penalty, and the Penalized chip is gone', async () => {
    const page = await newYorkPhone(device, 'gm', '2026-11-10T12:00:00-05:00');
    await setupGoblinDenGM(page);
    const name: string = await page.evaluate(() => {
      const h = hunterApp.store.active();
      hunterApp.store.update(() => { h.daily.lastCompleteKey = '2026-11-09'; }, 'test-setup');
      return h.name;
    });
    await passMinutePast(page, '2026-11-11T12:00:00-05:00');
    await expect(page.locator('.sys-overlay.show')).toHaveCount(0);
    await go(page, 'status');
    await expect(page.locator('#view-status [data-return-notice]')).toContainText(name);
    await expect(penalizedChip(page)).toHaveCount(1);
    const penCard = await penaltyCards(page, 'active');
    await expect(page.locator('#view-quests button[data-edit-mode]')).toHaveCount(0);
    await expect(penCard.locator('[data-del]')).toHaveCount(0);
    await questAct(page, penCard, 'del');
    await expect(windowTitle(page)).toHaveText('Delete quest?');
    await expect(topWindow(page)).toContainText(`Deleting it clears ${name}'s penalty.`);
    await topWindow(page).locator('.sys-actions button', { hasText: 'Delete' }).tap();
    await expect(page.locator('.sys-overlay.show')).toHaveCount(0);
    await expect(await penaltyCards(page, 'active')).toHaveCount(0);
    await go(page, 'status');
    await expect(penalizedChip(page)).toHaveCount(0);
  });
});

test('a failed Job Change shows on the Quests tab: the player is told the GM can reissue it, and the GM reissues the step and the hunter becomes a Fighter', async ({ device }) => {
  const failedCard = (page: Page) => page.locator('#view-quests [data-jobchain]');
  const job = (page: Page, title: string) => page.locator('#view-quests .qc', { hasText: title });
  async function failStep(page: Page, title: string): Promise<void> {
    await go(page, 'quests');
    await page.locator('#view-quests [data-tab="active"]').tap();
    await questAct(page, job(page, title), 'fail');
    await expect(windowTitle(page)).toHaveText('Fail quest?');
    await topWindow(page).locator('.sys-actions button', { hasText: 'Fail quest' }).tap();
    await expect(page.locator('.sys-overlay.show')).toHaveCount(0);
  }

  await test.step('a player whose step 1 fails sees the failed Job Change and no Reissue or Reopen', async () => {
    const page = (await device('player')).page;
    await onboardPlayer(page, 'Solo Test');
    await dismissAll(page);
    await page.evaluate(() => hunterApp.api.quests.issueJobChain(hunterApp.store.active().id, 'Mage'));
    await failStep(page, 'Job Change 1/3');
    await expect(failedCard(page)).toBeVisible();
    await expect(failedCard(page)).toContainText('Job Change failed: Mage, step 1 of 3');
    await expect(failedCard(page)).toContainText('The GM can reissue it.');
    await expect(failedCard(page).locator('[data-reissue], [data-act="chain-more"]')).toHaveCount(0);
    await page.locator('#view-quests [data-tab="failed"]').tap();
    expect(await rowMoreLabels(page, job(page, 'Job Change 1/3'))).not.toContain('Reopen');
  });

  await test.step('the GM fails step 2 of a Lv 10 hunter\'s chain, reissues it, and the hunter finishes steps 2 and 3', async () => {
    const page = (await device('gm')).page;
    await setupGoblinDenGM(page);
    await page.evaluate(() => hunterApp.store.update(() => { const h = hunterApp.store.active(); h.level = 10; h.peakLevel = 10; h.xp = 0; }, 'test-setup'));
    const hunterName = (await activeHunter(page)).name;
    await go(page, 'quests');
    await page.locator('#view-quests [data-chain]').tap();
    await sys(page, hunterName);
    await sys(page, 'Fighter');
    // Level 10 is step 1's level (CHAIN_LEVEL in src/core/registry/jobs.ts), so step 1 completes as the chain is issued.
    await expect(windowTitle(page)).toHaveText('QUEST COMPLETE');
    await dismissAll(page);
    await failStep(page, 'Job Change 2/3');
    await expect(failedCard(page)).toContainText('Job Change failed: Fighter, step 2 of 3');
    await failedCard(page).locator('[data-reissue]').tap();
    await expect(failedCard(page)).toBeHidden();
    await page.locator('#view-quests [data-tab="active"]').tap();
    await expect(job(page, 'Job Change 2/3')).toHaveCount(1);
    await completeQuest(page, 'active', 'Job Change 2/3');
    await dismissAll(page);
    await completeQuest(page, 'active', 'Job Change 3/3');
    await expect(topWindow(page)).toContainText('You are now a Fighter');
    await dismissAll(page);
    expect((await activeHunter(page)).job).toBe('Fighter');
  });
});

test('the Job Change\'s last step tapped during a fight is refused in words, and completes once the fight is over (statechart rule 1)', async ({ device }) => {
  const page = (await device('gm')).page;
  await setupGoblinDenGM(page);
  await chooseList(page);
  await page.evaluate(() => hunterApp.store.update(() => { const h = hunterApp.store.active(); h.level = 10; h.peakLevel = 10; h.xp = 0; }, 'test-setup'));
  const { name: hunterName, job: jobBefore } = await activeHunter(page);
  await go(page, 'quests');
  await page.locator('#view-quests [data-chain]').tap();
  await sys(page, hunterName);
  await sys(page, 'Fighter');
  await dismissAll(page);
  await completeQuest(page, 'active', 'Job Change 2/3');
  await dismissAll(page);

  await test.step('in the Goblin Den fight, Complete on step 3 says the job cannot change, and nothing changes', async () => {
    await go(page, 'gates');
    const den = page.locator('#view-gates .gate', { hasText: 'Goblin Den' });
    await gateAct(page, den, 'encounter');
    await page.locator('[aria-modal="true"] [data-apply]').tap();
    await expect(page.locator('#view-combat [data-end]').first()).toBeVisible();
    expect(await page.evaluate(n => hunterApp.store.get().fight.rows.some((r: any) => r.name === n), hunterName)).toBe(true);
    await go(page, 'quests');
    await page.locator('#view-quests [data-tab="active"]').tap();
    const done = page.locator('#view-quests .qc', { hasText: 'Job Change 3/3' }).locator('[data-done]').first();
    await done.evaluate((el: any) => el.scrollIntoView({ block: 'center' }));
    await done.tap();
    await expect(windowTitle(page)).toHaveText('Complete quest?');
    await topWindow(page).locator('.sys-actions button.primary', { hasText: 'Complete' }).tap();
    await expect(page.locator('#toasts .toast', { hasText: CHAIN_WORDS.held! })).toHaveCount(1);
    const h = await activeHunter(page);
    expect([h.job, h.jobChain?.step, h.quests.find((q: any) => q.id === h.jobChain?.questId)?.status]).toEqual([jobBefore, 3, 'active']);
  });

  await test.step('after the fight ends, the same Complete makes the hunter a Fighter', async () => {
    await go(page, 'combat');
    await page.evaluate(() => hunterApp.store.update((d: any) => { for (const r of d.fight.rows) if (r.side === 'foe') r.life = { at: 'dead' }; }, 'test-setup'));
    await page.locator('#view-combat [data-end]').first().tap();
    await dismissAll(page);
    await expect.poll(() => page.evaluate(() => { const f = hunterApp.store.get().fight; return !f || f.phase === 'ended'; })).toBe(true);
    await completeQuest(page, 'active', 'Job Change 3/3');
    await expect(topWindow(page)).toContainText('You are now a Fighter');
    await dismissAll(page);
    expect((await activeHunter(page)).job).toBe('Fighter');
  });
});

test('Start session counts on from the campaign\'s last session after its log has dropped the old lines, and moves the day once', async ({ device }) => {
  const page = (await device('gm')).page;
  await setupGoblinDenGM(page);
  await page.evaluate(() => hunterApp.store.update((d: any) => { d.world.session = 41; d.world.day = 7; d.log = []; d.gates = []; }, 'test-setup'));
  await gmTab(page, 'live');
  await page.locator('#gm-s-go').tap();
  await expect(page.locator('#gm-s-msg')).toHaveText('Session 42 began on day 8. A backup was saved on this device.');
  const after = await page.evaluate(() => { const s = hunterApp.store.get(); return { world: s.world, log: s.log.map((l: any) => [l.title, l.text]) }; });
  expect(after.world).toMatchObject({ day: 8, session: 42 });
  expect(after.log).toEqual([['Session 42 began', 'A backup was saved. World day 8.'], ['World day', 'Day advanced by 1 to 8.']]);
});

test('a GM makes a quest the System counts: two rests complete it with its window, and a quest that fails costs what If it fails says', async ({ device }) => {
  const page = (await device('gm')).page;
  await setupGoblinDenGM(page);
  await dismissAll(page, 6);
  await page.evaluate(() => hunterApp.store.update((d: any) => { d.rulesOverrides.feats = { on: false }; d.rulesOverrides.solo = { personal: false }; }, 'test-setup'));
  const form = page.locator('#view-quests form[data-form]');
  const card = (title: string) => page.locator('#view-quests .qc', { hasText: title });

  await test.step('the GM writes "Catch your breath": two rests, counted by the System', async () => {
    await go(page, 'quests');
    await page.locator('#view-quests [data-new]').tap();
    await form.locator('[name=title]').fill('Catch your breath');
    await form.locator('[name=olabel]').fill('Rests');
    await form.locator('[name=otarget]').fill('2');
    await form.locator('[data-ocb]').selectOption('system');
    await form.locator('[data-ocount] [data-ck]').selectOption('rest');
    await form.locator('button[type=submit]').tap();
    await expect(card('Catch your breath').locator('[data-counted]')).toHaveText('Counted by the System');
    await expect(card('Catch your breath').locator('[data-done]'), 'the System completes it, so no tap does').toHaveCount(0);
  });

  await test.step('two rests on the sheet complete it, and its window opens once', async () => {
    await go(page, 'status');
    await page.locator('#view-status [data-rest]').tap();
    const q = () => page.evaluate(() => hunterApp.store.active().quests.find((x: any) => x.title === 'Catch your breath'));
    await expect.poll(async () => (await q()).objectives[0].progress).toBe(1);
    await page.locator('#view-status [data-rest]').tap();
    await answerWindow(page, 'QUEST COMPLETE');
    const done = await q();
    expect(done.status).toBe('done');
    await expect.poll(async () => (await q()).told, 'the window answered is told in the quest').toBe(true);
    await page.reload();
    await expect(page.locator('#view-status [data-rest]')).toBeVisible();
  });

  await test.step('a hunter with 80 gold, on a quest that costs 50 gold if it fails, has 30 when the GM taps Fail', async () => {
    await page.evaluate(() => hunterApp.store.update(() => { hunterApp.store.active().gold = 80; }, 'test-setup'));
    await go(page, 'quests');
    await page.locator('#view-quests [data-new]').tap();
    await form.locator('[name=title]').fill('Hold the line');
    await form.locator('[name=olabel]').fill('Hold');
    await form.locator('#qf-fail-gold').fill('-50');
    await form.locator('button[type=submit]').tap();
    await expect(card('Hold the line').locator('[data-onfail]')).toContainText('Loses 50 gold');
    await questAct(page, card('Hold the line'), 'fail');
    await answerWindow(page, 'Fail quest?', 'Fail quest');
    const win = page.locator('.sys-overlay.show', { hasText: 'Quest failed' });
    await expect(win).toContainText('Hold the line');
    await expect(win).toContainText('Loses 50 gold');
    await expect(page.locator('.sys-overlay', { hasText: 'QUEST COMPLETE' }), 'the completed quest\'s window, told before the reload, was not queued again by it').toHaveCount(0);
    expect(await page.evaluate(() => hunterApp.store.active().gold)).toBe(30);
    expect((await page.evaluate(() => hunterApp.store.active().quests.find((x: any) => x.title === 'Hold the line'))).status).toBe('failed');
  });
});

test('from the GM view with Issue quest open, "Defeat 10 Beasts in one session, or lose 50 gold" takes 9 taps besides the typing', async ({ device }) => {
  const page = (await device('gm')).page;
  await setupGoblinDenGM(page);
  await page.evaluate(() => hunterApp.store.update((d: any) => { d.rulesOverrides.feats = { on: false }; d.rulesOverrides.solo = { personal: false }; }, 'test-setup'));
  const name = (await activeHunter(page)).name as string;
  await go(page, 'gm');
  await expect(page.locator('#gm-sheet'), 'Issue quest sheet starts closed').toBeHidden();
  await gmAction(page, 'quest');
  const form = page.locator('#gm-qf'), count = form.locator('[data-ocount]');
  let taps = 0;
  const tap = async (l: import('@playwright/test').Locator) => { taps += 1; await l.tap(); };
  /** A select is two taps on a phone: one opens it, one picks. */
  const pick = async (l: import('@playwright/test').Locator, value: string) => { taps += 2; await l.selectOption(value); };

  await form.locator('[name=title]').fill('Beast hunt');
  await form.locator('[name=olabel]').fill('Defeat Beasts');
  await form.locator('[name=otarget]').fill('10');
  await pick(form.locator('[data-ocb]'), 'system');
  await tap(count.locator('[data-tadd]'));
  await pick(count.locator('[data-test] [data-tf]'), 'type');
  await count.locator('[data-test] [data-tv]').fill('Beast');
  await pick(count.locator('[data-cw]'), 'session');
  await form.locator('#gmq-fail-gold').fill('-50');
  await tap(page.locator('#gm-q-targets label', { hasText: name }));
  await tap(page.locator('#gm-q-go'));
  await expect(page.locator('#gm-q-msg')).toHaveText('Issued to 1 hunter.');

  const q = (await activeHunter(page)).quests.find((x: any) => x.title === 'Beast hunt');
  expect(q.objectives).toEqual([{ label: 'Defeat Beasts', target: 10, progress: 0,
    count: { rule: { on: 'kill', where: [{ field: 'type', op: '=', value: 'Beast' }], measure: { of: 'facts' }, within: 'session' }, mark: '' } }]);
  expect(q.onFail).toMatchObject({ gold: -50 });
  expect(taps, 'Counted by 2, Add a condition 1, its field 2, Within 2, the hunter 1, Issue quest 1').toBe(9);
});

/** The GM's phone alone, its feats and personal gates off, so no window of theirs stands in front of the ones a test waits for. */
async function quietGM(device: (label: string, options?: DeviceOptions) => Promise<{ page: Page }>, start: string): Promise<Page> {
  const page = await newYorkPhone(device, 'gm', start);
  await setupGoblinDenGM(page);
  await dismissAll(page, 6);
  await page.evaluate(() => hunterApp.store.update((d: any) => { d.rulesOverrides.feats = { on: false }; d.rulesOverrides.solo = { personal: false }; }, 'test-setup'));
  return page;
}
/** The GM writes an urgent quest for the hunter on screen, due in `hours`, that costs `gold` if it fails. */
async function urgentWithCost(page: Page, title: string, hours: number, gold: number): Promise<void> {
  const form = page.locator('#view-quests form[data-form]');
  await page.locator('#view-quests [data-new]').tap();
  await form.locator('[name=kind]').selectOption('urgent');
  await form.locator('[name=title]').fill(title);
  await form.locator('[name=dueHours]').fill(String(hours));
  await form.locator('#qf-fail-gold').fill(String(-gold));
  await form.locator('button[type=submit]').tap();
  await expect(form).toBeHidden();
  await expect(page.locator('#view-quests .qc', { hasText: title }).locator('[data-onfail]')).toContainText(`Loses ${gold} gold`);
}

test('two urgent quests that run out at once each show their own cost, and each cost is paid', async ({ device }) => {
  const page = await quietGM(device, '2026-11-10T12:00:00-05:00');
  const gold = () => page.evaluate(() => hunterApp.store.active().gold);
  await go(page, 'quests');
  await urgentWithCost(page, 'Hold the bridge', 0.25, 30);
  await urgentWithCost(page, 'Guard the gate', 0.25, 5);
  await page.evaluate(() => hunterApp.store.update(() => { hunterApp.store.active().gold = 100; }, 'test-setup'));
  await page.clock.runFor(16 * 60_000);
  const failed = page.locator('.sys-overlay.show', { hasText: 'Quest failed' });
  await expect(failed.first()).toContainText('Hold the bridge');
  await expect(failed.first()).toContainText('Loses 30 gold');
  await answerWindow(page, 'Hold the bridge');
  await expect(failed.first()).toContainText('Guard the gate');
  await expect(failed.first()).toContainText('Loses 5 gold');
  await expect(failed.first()).not.toContainText('Loses 30 gold');
  await answerWindow(page, 'Guard the gate');
  expect(await gold()).toBe(65);
});

test('an urgent quest whose failing write is refused shows no QUEST FAILED and stays active; a minute on the rollover fails it once', async ({ device }) => {
  const page = await newYorkPhone(device, 'player', '2026-11-10T12:00:00-05:00');
  await onboardPlayer(page, 'Solo Test');
  await dismissAll(page);
  const form = page.locator('#view-quests form[data-form]');
  const status = () => page.evaluate(() => hunterApp.store.active().quests.find((q: any) => q.title === 'Hold the bridge').status);
  const failed = page.locator('.sys-overlay', { hasText: 'Quest failed' });
  await go(page, 'quests');
  await page.locator('#view-quests [data-new]').tap();
  await form.locator('[name=kind]').selectOption('urgent');
  await form.locator('[name=title]').fill('Hold the bridge');
  await form.locator('[name=dueAt]').fill('2026-11-10T12:10');
  await form.locator('button[type=submit]').tap();
  await expect(form).toBeHidden();

  await test.step('the write is refused at 12:10: no window, the quest still active, and no second try within the minute', async () => {
    await page.evaluate(() => {
      const api = hunterApp.api.hunter, w = window as any;
      w.kept = api.grantWrite; w.tries = 0;
      api.grantWrite = (why: string, step: (s: unknown) => unknown) => (why === 'daily-check' ? (w.tries++, step(hunterApp.store.get()), { ok: false, why: 'fight' }) : w.kept(why, step));
    });
    await page.clock.runFor(10 * 60_000 + 1_000);
    expect(await page.evaluate(() => (window as any).tries)).toBe(1);
    await page.clock.runFor(30_000);
    expect(await page.evaluate(() => (window as any).tries), 'tried again a minute on, not at once').toBe(1);
    await expect(failed).toHaveCount(0);
    expect(await status()).toBe('active');
  });

  await test.step('the refusal gone, the next try fails it with one window', async () => {
    await page.evaluate(() => { hunterApp.api.hunter.grantWrite = (window as any).kept; });
    await page.clock.runFor(31_000);
    await expect(failed).toHaveCount(1);
    await expect(failed).toContainText('Hold the bridge: the time limit has expired.');
    expect(await status()).toBe('failed');
  });
});

test('a GM editing one hunter\'s quest who picks another hunter sees the form close, and no quest is copied to the other hunter', async ({ device }) => {
  const page = await quietGM(device, '2026-11-10T12:00:00-05:00');
  const form = page.locator('#view-quests form[data-form]');
  const titles = (i: number) => page.evaluate(n => hunterApp.store.get().hunters[n].quests.map((q: any) => q.title), i);
  const [first, second] = await page.evaluate(() => hunterApp.store.get().hunters.slice(0, 2).map((h: any) => h.id));
  await page.evaluate(h => hunterApp.api.quests.issue([h], { kind: 'side', title: 'Clear the den', objectives: [{ label: 'Goblins', target: 3 }] }), first);
  await page.locator('#hunter-sel').selectOption(first);
  await go(page, 'quests');
  const before = await titles(1);
  const card = page.locator('#view-quests .qc', { hasText: 'Clear the den' });
  await card.locator('[data-edit]').tap();
  await expect(form).toBeVisible();
  await form.locator('[name=title]').fill('Copied over');
  await page.locator('#hunter-sel').selectOption(second);
  await expect(form).toBeHidden();
  expect(await titles(1)).toEqual(before);
  expect((await titles(0)).includes('Copied over')).toBe(false);
});

test('a New quest form opened as a player closes when the phone switches to GM mode, and saves nothing', async ({ device }) => {
  const page = (await device('player')).page;
  await onboardPlayer(page, 'Solo Test');
  await dismissAll(page);
  const form = page.locator('#view-quests form[data-form]');
  await go(page, 'quests');
  await page.locator('#view-quests [data-new]').tap();
  await form.locator('[name=title]').fill('Half written');
  await openMore(page);
  await page.locator('#more-sheet [data-more-action="mode"]').tap();
  await answerWindow(page, 'Switch to GM mode?', 'Enter GM mode');
  await expect(form).toBeHidden();
  await page.locator('#view-quests [data-new]').tap();
  await expect(form.locator('[data-who]'), 'opened again as the GM, the form asks whom it is for').toBeVisible();
  expect(await page.evaluate(() => hunterApp.store.get().hunters.flatMap((h: any) => h.quests.map((q: any) => q.title)))).not.toContain('Half written');
});

test('a GM\'s daily the System counts opens QUEST COMPLETE on the second day as on the first', async ({ device }) => {
  const page = await quietGM(device, '2026-11-10T12:00:00-05:00');
  const form = page.locator('#view-quests form[data-form]');
  const rest = async () => { await go(page, 'status'); await page.locator('#view-status [data-rest]').tap(); };

  await test.step('the GM writes a daily of one rest, counted by the System', async () => {
    await go(page, 'quests');
    await page.locator('#view-quests [data-new]').tap();
    await form.locator('[name=kind]').selectOption('daily');
    await form.locator('[name=title]').fill('Catch your breath');
    await form.locator('[name=olabel]').fill('Rests');
    await form.locator('[data-ocb]').selectOption('system');
    await form.locator('[data-ocount] [data-ck]').selectOption('rest');
    await form.locator('button[type=submit]').tap();
    await expect(form).toBeHidden();
  });

  await test.step('day 1: a rest completes it and its window opens', async () => {
    await rest();
    await answerWindow(page, 'QUEST COMPLETE');
  });

  await test.step('day 2: the daily is active again, and a rest opens its window again', async () => {
    await passMinutePast(page, '2026-11-11T12:00:00-05:00');
    await dismissAll(page);
    await go(page, 'quests');
    await page.locator('#view-quests [data-tab="active"]').tap();
    await expect(page.locator('#view-quests .qc', { hasText: 'Catch your breath' })).toHaveAttribute('data-st', 'active');
    await rest();
    await answerWindow(page, 'QUEST COMPLETE');
  });
});

test('gate NPC raid roster: Add NPC to raid places NPCs into the right waves, scales foes only, counts foe XP, and stays off the room world doc', async ({ device }) => {
  const gm = (await device('gm', { viewport: SMALL_PHONE })).page;
  const player = (await device('player', { viewport: PHONE })).page;

  await setupGoblinDenGM(gm);
  await chooseList(gm);
  const allyNpc = {
    ...newNpc({ name: 'Mira Scout', rank: 'E', archetype: 'skirmisher', defaultSide: 'party', skill: 4, notes: 'Secret ally raid note' }),
    id: 'npc_201',
  };
  const foeNpc = {
    ...newNpc({ name: 'Rival Vance', rank: 'E', archetype: 'brute', ...npcTierPreset('elite'), defaultSide: 'foe', skill: 2, notes: 'Secret foe raid note' }),
    id: 'npc_202',
  };
  await gm.evaluate(([a, f]) => hunterApp.store.update((d: any) => { d.library.npcs = [a, f]; }, 'test-setup'), [allyNpc, foeNpc] as const);

  const code = await createRoom(gm);
  await onboardPlayer(player, 'Kai Raid', code);
  await expect.poll(() => player.evaluate(() => hunterApp.api.sync.room())).toBe(code);
  await dismissAll(player, 4);

  const gate = await gateByName(gm, 'Goblin Den');
  const baseXp = gate.xp;
  const foeNpcXp = npcXp(foeNpc, RULES);
  const allyBaseHp = npcSheet(allyNpc, RULES).hpMax;
  const foeBaseHp = npcSheet(foeNpc, RULES).hpMax;

  await test.step('GM adds an all-waves ally NPC and a wave-2 foe NPC via Add NPC to raid at 360 px and sets gate difficulty to 9', async () => {
    await go(gm, 'gates');
    const card = gateCard(gm, gate.id);
    await card.locator('[data-act="edit"]').tap();
    const form = card.locator('form[data-form="edit"]');
    await expect(form).toBeVisible();
    await expect(form.locator('[data-gate-npcs] legend')).toHaveText('NPCs in this gate');

    const addBtn = form.locator('[data-act="add-npc"]');
    await expect(addBtn).toHaveText('Add NPC to raid');
    expect((await addBtn.boundingBox())!.height, 'Add NPC to raid tap target >= 44 px').toBeGreaterThanOrEqual(44);

    // Put regular monsters in Wave 1.
    for (const w of await form.locator('[data-mrow]:not([data-nrow]) select[name="wave"]').all()) {
      await w.selectOption('1');
    }

    // Add ally NPC (defaults to Mira Scout, Hunters (ally), All waves).
    await addBtn.tap();
    const row1 = form.locator('[data-nrow]').nth(0);
    await expect(row1.locator('select[name="nid"]')).toHaveValue('npc_201');
    await expect(row1.locator('select[name="nside"]')).toHaveValue('party');
    await expect(row1.locator('select[name="nwave"]')).toHaveValue('');

    // Add foe NPC (switching to Rival Vance updates Fights for to foe; count 2, Wave 2).
    await addBtn.tap();
    const row2 = form.locator('[data-nrow]').nth(1);
    await row2.locator('select[name="nid"]').selectOption('npc_202');
    await expect(row2.locator('select[name="nside"]')).toHaveValue('foe');
    await row2.locator('input[name="ncnt"]').fill('2');
    await row2.locator('select[name="nwave"]').selectOption('2');

    // Raise gate difficulty to 9 so foe NPCs scale while ally NPCs stay unscaled.
    await form.locator('input[type="range"][name="difficulty"]').fill('9');
    await form.locator('input[type="range"][name="difficulty"]').dispatchEvent('input');

    expect(await gm.evaluate(() => document.scrollingElement!.scrollWidth <= innerWidth), 'no horizontal overflow at 360 px').toBe(true);

    await form.locator('button[type="submit"]').tap();
    await expect(form).toHaveCount(0);

    // Card shows Wave 1 and Wave 2 with the NPCs and counts foe NPC XP (not ally XP).
    await expect(card).toContainText('Mira Scout');
    await expect(card).toContainText('Rival Vance');
    await expect(card.locator('[data-xp-val]')).toHaveText((baseXp + foeNpcXp * 2).toLocaleString('en-US'));
  });

  await test.step('the room world doc and player Gates view hold no NPC data', async () => {
    await go(player, 'gates');
    await expect(player.locator('#view-gates .gate', { hasText: 'Goblin Den' })).toBeVisible({ timeout: 15_000 });
    const worldCheck = await player.evaluate(() => {
      const doc = hunterApp.api.sync.doc('world');
      const raw = JSON.stringify(doc);
      return {
        hasGates: Array.isArray(doc?.gates) && doc.gates.length > 0,
        hasNpcsKey: raw.includes('"npcs"'),
        hasNpcId: raw.includes('npc_201') || raw.includes('npc_202'),
        hasNpcName: raw.includes('Mira Scout') || raw.includes('Rival Vance'),
        hasNotes: raw.includes('Secret ally raid note') || raw.includes('Secret foe raid note'),
      };
    });
    expect(worldCheck).toEqual({ hasGates: true, hasNpcsKey: false, hasNpcId: false, hasNpcName: false, hasNotes: false });
    const playerText = await player.locator('#view-gates').innerText();
    expect(playerText).not.toContain('Mira Scout');
    expect(playerText).not.toContain('Rival Vance');
  });

  await test.step('starting Wave 1 brings the all-waves ally NPC (unscaled) and excludes the Wave 2 foe NPC', async () => {
    await go(gm, 'gates');
    await gateAct(gm, gateCard(gm, gate.id), 'encounter');
    const dlg = gm.locator('[aria-modal="true"]');
    await expect(dlg.locator('[data-wave-pick]')).toBeVisible();
    await expect(dlg.locator('[data-wave-pick]')).toContainText('Mira Scout (ally)');
    await expect(dlg.locator('[data-wave-pick]')).toContainText('2 Rival Vance (foe)');
    await dlg.locator('input[name="wave"][value="1"]').check();
    await dlg.locator('[data-apply]').tap();
    await expect(gm.locator('#view-combat [data-end]').first()).toBeVisible();

    const wave1 = await gm.evaluate(() => hunterApp.store.get().fight.rows.map((r: any) => ({
      name: r.name, side: r.side, kind: r.kind, hasNpc: !!r.npc, hpMax: r.sheet.hpMax,
    })));
    const mira1 = wave1.find((r: any) => r.name === 'Mira Scout');
    expect(mira1).toMatchObject({ side: 'party', kind: 'hunter', hasNpc: true, hpMax: allyBaseHp });
    expect(wave1.some((r: any) => r.name.startsWith('Rival Vance'))).toBe(false);
  });

  await test.step('starting Wave 2 into the running Wave 1 fight joins Rival Vance without duplicating All-waves Mira Scout', async () => {
    await go(gm, 'gates');
    await gateAct(gm, gateCard(gm, gate.id), 'encounter');
    const dlg = gm.locator('[aria-modal="true"]');
    await dlg.locator('input[name="wave"][value="2"]').check();
    await dlg.locator('[data-apply]').tap();
    await expect(gm.locator('#view-combat [data-end]').first()).toBeVisible();

    const joined = await gm.evaluate(() => hunterApp.store.get().fight.rows.map((r: any) => r.name));
    expect(joined.filter((n: string) => n === 'Mira Scout')).toHaveLength(1);
    expect(joined).toContain('Rival Vance A');
    expect(joined).toContain('Rival Vance B');

    // Clear the combined fight cleanly before starting Wave 2 standalone.
    await gm.locator('#view-combat [data-clear]').tap();
    await answerWindow(gm, 'Clear the fight?', 'Clear fight');
    await expect.poll(() => gm.evaluate(() => hunterApp.store.get().fight)).toBeNull();
  });

  await test.step('starting Wave 2 brings the unscaled ally NPC plus 2 difficulty-scaled foe NPCs', async () => {
    await go(gm, 'gates');
    await gateAct(gm, gateCard(gm, gate.id), 'encounter');
    const dlg = gm.locator('[aria-modal="true"]');
    await dlg.locator('input[name="wave"][value="2"]').check();
    await dlg.locator('[data-apply]').tap();
    await expect(gm.locator('#view-combat [data-end]').first()).toBeVisible();

    const wave2 = await gm.evaluate(() => hunterApp.store.get().fight.rows.map((r: any) => ({
      name: r.name, side: r.side, kind: r.kind, hasNpc: !!r.npc, hpMax: r.sheet.hpMax, xp: r.xp,
    })));
    const mira2 = wave2.find((r: any) => r.name === 'Mira Scout');
    const vanceA = wave2.find((r: any) => r.name === 'Rival Vance A');
    const vanceB = wave2.find((r: any) => r.name === 'Rival Vance B');
    expect(mira2).toMatchObject({ side: 'party', kind: 'hunter', hasNpc: true, hpMax: allyBaseHp, xp: 0 });
    expect(vanceA).toMatchObject({ side: 'foe', kind: 'hunter', hasNpc: true, xp: foeNpcXp });
    expect(vanceB).toMatchObject({ side: 'foe', kind: 'hunter', hasNpc: true, xp: foeNpcXp });
    expect(vanceA.hpMax, 'foe NPC scales up at gate difficulty 9').toBeGreaterThan(foeBaseHp);
    expect(vanceB.hpMax, 'foe NPC scales up at gate difficulty 9').toBeGreaterThan(foeBaseHp);
  });
});

test('GM clones a ready gate from Ready gates (10), reuses its paired map, edits it, and players never see GM template details', async ({ device }) => {
  const gm = (await device('gm')).page;
  const player = (await device('player')).page;
  await setupGoblinDenGM(gm);
  const code = await createRoom(gm);
  await onboardPlayer(player, 'Sora Han', code);
  await dismissAll(gm);
  await dismissAll(player);

  await test.step('Ready gates fold starts collapsed, filters by rank, and clones gate + map in one tap', async () => {
    await go(gm, 'gates');
    const fold = gm.locator('#view-gates #gt-tpls');
    await expect(fold).toBeVisible();
    await expect(fold.locator('summary')).toContainText('Ready gates (10)');
    expect(await fold.evaluate(el => (el as HTMLDetailsElement).open)).toBe(false);

    await fold.locator('summary').tap();
    await expect(fold.locator('[data-tpl-card]')).toHaveCount(10);

    await fold.locator('[data-tpl-rank="E"]').tap();
    await expect(fold.locator('[data-tpl-card]')).toHaveCount(4);
    await fold.locator('[data-tpl-rank="A"]').tap();
    await expect(fold.locator('[data-tpl-card]')).toHaveCount(1);
    await fold.locator('[data-tpl-rank="all"]').tap();
    await expect(fold.locator('[data-tpl-card]')).toHaveCount(10);

    const mapsBefore = await gm.evaluate(() => hunterApp.store.get().library.maps.length);
    await fold.locator('[data-tpl-card="drainage-culvert-crawl"] [data-act="tpl-clone"]').tap();
    const afterFirst = await gm.evaluate(() => {
      const s = hunterApp.store.get();
      const g = s.gates.find((x: any) => x.name === 'Drainage Culvert Crawl');
      return {
        maps: s.library.maps.length,
        gateId: g?.id ?? null,
        mapId: g?.mapId ?? null,
        mapName: g?.mapId ? hunterApp.api.maps.get(g.mapId)?.name ?? null : null,
      };
    });
    expect(afterFirst.maps).toBe(mapsBefore);
    expect(afterFirst.mapId).toBe('seed:drainage-culvert');
    expect(afterFirst.mapName).toBe('Drainage Culvert');
    expect(afterFirst.gateId).toBeTruthy();

    // Cloning the same template a second time references the same shipped seed map without adding to library.maps.
    await fold.locator('[data-tpl-card="drainage-culvert-crawl"] [data-act="tpl-clone"]').tap();
    const afterSecond = await gm.evaluate(() => {
      const s = hunterApp.store.get();
      const matching = s.gates.filter((x: any) => x.name === 'Drainage Culvert Crawl');
      return {
        maps: s.library.maps.length,
        gateCount: matching.length,
        sameMap: matching.length === 2 && matching[0].mapId === 'seed:drainage-culvert' && matching[1].mapId === 'seed:drainage-culvert',
      };
    });
    expect(afterSecond).toEqual({ maps: mapsBefore, gateCount: 2, sameMap: true });

    // The cloned gate is a standard editable gate showing its waves and paired seed map, and Edit keeps the seed selected.
    const clonedCard = gateCard(gm, afterFirst.gateId!);
    await expect(clonedCard).toContainText('Map: Drainage Culvert');
    await expect(clonedCard).toContainText('Wave 1');
    await expect(clonedCard).toContainText('Wave 2');
    await expect(clonedCard).toContainText('Sump Troll');
    await clonedCard.locator('[data-act="edit"]').tap();
    const editForm = clonedCard.locator('.gt-panel[data-form="edit"]');
    await expect(editForm).toBeVisible();
    await expect(editForm.locator('select[name="map"]')).toHaveValue('seed:drainage-culvert');
    await editForm.locator('input[name="name"]').fill('Culvert Patrol');
    await editForm.locator('button[type="submit"]').tap();
    await expect(clonedCard.locator('.gt-name')).toHaveText('Culvert Patrol');
    await expect(clonedCard).toContainText('Map: Drainage Culvert');
  });

  await test.step('player phone never sees Ready gates fold or GM-only template map and monster details', async () => {
    await go(player, 'gates');
    await expect(player.locator('#view-gates .gate', { hasText: 'Culvert Patrol' })).toBeVisible({ timeout: 15_000 });
    await expect(player.locator('#view-gates #gt-tpls')).toBeHidden();
    const playerText = await player.locator('#view-gates').innerText();
    expect(playerText).not.toContain('Ready gates');
    expect(playerText).not.toContain('Add to gates');
    expect(playerText).not.toContain('Map:');
    expect(playerText).not.toContain('Tunnel Rat');
    expect(playerText).not.toContain('Sump Troll');
  });
});

test('GM launches a ready gate via Start and an active gate via Quick start on Gates, matching manual Start fight scaling, hidden from players', async ({ device }) => {
  const gm = (await device('gm')).page;
  const player = (await device('player')).page;
  await setupGoblinDenGM(gm);
  const code = await createRoom(gm);
  await onboardPlayer(player, 'Sora Quick', code);
  await expect.poll(() => gm.evaluate(() => hunterApp.api.sync.remoteSheets().some((r: any) => r.data?.name === 'Sora Quick'))).toBe(true);
  await dismissAll(gm);
  await dismissAll(player);

  let cryptGateId = '';
  await test.step('Ready gates Start clones and launches Wave 1 directly into Combat on Sunken Crypt', async () => {
    await go(gm, 'gates');
    const fold = gm.locator('#view-gates #gt-tpls');
    await fold.locator('summary').tap();
    const cryptCard = fold.locator('[data-tpl-card="sunken-crypt-of-ledger-row"]');
    await expect(cryptCard.locator('[data-act="tpl-start"]')).toHaveText('Start');
    await expect(cryptCard.locator('[data-act="tpl-clone"]')).toHaveText('Add to gates');

    await cryptCard.locator('[data-act="tpl-start"]').tap();
    await expect(gm.locator('#view-combat')).toBeVisible();
    await expect(gm.locator('.sys-overlay.show')).toHaveCount(0);

    const started = await gm.evaluate(() => {
      const s = hunterApp.store.get();
      const g = s.gates.find((x: any) => x.name === 'Sunken Crypt of Ledger Row');
      return {
        gateId: g?.id ?? '',
        phase: s.fight?.phase ?? null,
        mapW: s.fight?.grid?.w ?? null,
        mapH: s.fight?.grid?.h ?? null,
        fog: Boolean(s.fight?.fog),
        sizedFor: s.fight?.sizedFor ?? null,
        foes: (s.fight?.rows || []).filter((r: any) => r.side === 'foe').map((r: any) => r.name),
      };
    });
    cryptGateId = started.gateId;
    expect(cryptGateId).toBeTruthy();
    expect(started.phase).toBe('running');
    expect(started.mapW).toBe(12);
    expect(started.mapH).toBe(10);
    expect(started.fog).toBe(true);
    expect(started.sizedFor).toBeGreaterThanOrEqual(1);
    expect(started.foes.some((n: string) => n.includes('Hollow Thrall'))).toBe(true);
  });

  await test.step('Active gate Quick start launches Wave 2 directly and matches manual Start fight scaling', async () => {
    await gm.locator('#view-combat [data-tools-open]').tap();
    await gm.locator('#view-combat [data-end]').tap();
    await dismissAll(gm, 6);
    await expect.poll(() => gm.evaluate(() => hunterApp.store.get().fight)).toBeNull();
    await go(gm, 'gates');

    const card = gateCard(gm, cryptGateId);
    await expect(card.locator('[data-act="quick-start"]')).toHaveText('Quick start');
    await expect(card.locator('[data-act="encounter"]')).toHaveCount(0);

    // Tap Quick start -> launches Wave 2 (Crypt Warden) directly into live Combat
    await card.locator('[data-act="quick-start"]').tap();
    await expect(gm.locator('#view-combat')).toBeVisible();
    const quickState = await gm.evaluate(() => {
      const s = hunterApp.store.get();
      const boss = (s.fight?.rows || []).find((r: any) => r.name === 'Crypt Warden');
      return {
        phase: s.fight?.phase ?? null,
        sizedFor: s.fight?.sizedFor ?? null,
        bossHp: boss?.sheet?.hpMax ?? null,
        mapW: s.fight?.grid?.w ?? null,
        mapH: s.fight?.grid?.h ?? null,
      };
    });
    expect(quickState.phase).toBe('running');
    expect(quickState.bossHp).toBeGreaterThan(0);

    // End fight and launch the same Wave 2 via manual Start fight dialog to confirm identical scaling
    await gm.locator('#view-combat [data-tools-open]').tap();
    await gm.locator('#view-combat [data-end]').tap();
    await dismissAll(gm, 6);
    await expect.poll(() => gm.evaluate(() => hunterApp.store.get().fight)).toBeNull();
    await go(gm, 'gates');
    await gateAct(gm, gateCard(gm, cryptGateId), 'encounter');
    const dlg = gm.locator('.sys-overlay.show');
    await expect(dlg).toBeVisible();
    await dlg.locator('[data-apply]').tap();
    await expect(gm.locator('#view-combat')).toBeVisible();
    const manualState = await gm.evaluate(() => {
      const s = hunterApp.store.get();
      const boss = (s.fight?.rows || []).find((r: any) => r.name === 'Crypt Warden');
      return {
        phase: s.fight?.phase ?? null,
        sizedFor: s.fight?.sizedFor ?? null,
        bossHp: boss?.sheet?.hpMax ?? null,
        mapW: s.fight?.grid?.w ?? null,
        mapH: s.fight?.grid?.h ?? null,
      };
    });
    expect(quickState).toEqual(manualState);
  });

  await test.step('player phone never sees Quick start, Start fight, or Ready gates Start', async () => {
    await go(player, 'gates');
    await expect(player.locator('#view-gates .gate', { hasText: 'Sunken Crypt of Ledger Row' })).toBeVisible({ timeout: 15_000 });
    await expect(player.locator('#view-gates [data-act="quick-start"]')).toHaveCount(0);
    await expect(player.locator('#view-gates [data-act="encounter"]')).toHaveCount(0);
    await expect(player.locator('#view-gates [data-act="tpl-start"]')).toHaveCount(0);
    await expect(player.locator('#view-gates #gt-tpls')).toBeHidden();
  });
});

test('Bestiary Put in a gate never spawns a gate on cancel, targets a lone open gate directly, and opens a picker when multiple gates are open (U8 + D8)', async ({ device }) => {
  const gm = (await device('gm-put')).page;
  await setupGoblinDenGM(gm);

  await test.step('0 open gates: Save, Put in a gate opens Gates spawn form with toast and leaves store.get().gates empty', async () => {
    await gm.evaluate(() => hunterApp.store.update((d: any) => { d.gates = []; }, 'test-clear-gates'));
    await go(gm, 'bestiary');
    await gm.locator('#view-bestiary [data-new]').tap();
    const maker = gm.locator('.enm-overlay');
    await maker.locator('#enm-name').fill('Ash Stalker');
    await maker.locator('.sys-actions button.primary').tap();
    await expect(maker).toHaveCount(0);

    await gm.locator('#toasts button', { hasText: 'Put in a gate' }).tap();
    await expect(gm.locator('#view-gates')).toBeVisible();
    await expect(gm.locator('#toasts')).toContainText('No open gate. Spawn one first.');
    expect(await gm.evaluate(() => hunterApp.store.get().gates)).toEqual([]);
  });

  await test.step('1 open gate: Put in a gate opens Edit prefilled and Cancel leaves gates unchanged', async () => {
    const g1 = await gm.evaluate(() => hunterApp.api.gates.spawn({ rank: 'E', name: 'Ash Gate' }));
    const before = await gm.evaluate(() => JSON.stringify(hunterApp.store.get().gates));
    const mid = await gm.evaluate(() => hunterApp.store.get().monsters.find((m: any) => m.name === 'Ash Stalker').id);
    await gm.evaluate((id: string) => void hunterApp.api.gates.openGateForMonster(id), mid);
    const form = gateCard(gm, g1.id).locator('.gt-panel[data-form="edit"]');
    await expect(form).toBeVisible();
    await expect(form.locator('select[name="mid"]')).toContainText('Ash Stalker');
    await form.locator('button[data-act="cancel-panel"]').tap();
    await expect(form).toBeHidden();
    expect(await gm.evaluate(() => JSON.stringify(hunterApp.store.get().gates))).toBe(before);
  });

  await test.step('2 open gates (D8): Put in a gate opens a quick gate picker, picks the second gate, and Cancel leaves gates unchanged', async () => {
    const g2 = await gm.evaluate(() => hunterApp.api.gates.spawn({ rank: 'D', name: 'Iron Gate' }));
    const before = await gm.evaluate(() => JSON.stringify(hunterApp.store.get().gates));
    const mid = await gm.evaluate(() => hunterApp.store.get().monsters.find((m: any) => m.name === 'Ash Stalker').id);
    await gm.evaluate((id: string) => void hunterApp.api.gates.openGateForMonster(id), mid);
    const picker = gm.locator('.sys-overlay.show .sys-window');
    await expect(picker).toBeVisible();
    await expect(picker).toContainText('Put in a gate');
    await picker.locator('.sys-actions button', { hasText: `${g2.name} (${g2.rank}-rank)` }).tap();
    const form = gateCard(gm, g2.id).locator('.gt-panel[data-form="edit"]');
    await expect(form).toBeVisible();
    await form.locator('button[data-act="cancel-panel"]').tap();
    await expect(form).toBeHidden();
    expect(await gm.evaluate(() => JSON.stringify(hunterApp.store.get().gates))).toBe(before);
  });
});

test('an existing hunter adopts updated daily rewards on rollover, keeps past points and the 7-day streak point, and a GM-edited daily keeps custom rewards (D11)', async ({ device }) => {
  const page = await newYorkPhone(device, 'player', '2026-11-10T12:00:00-05:00');
  await onboardPlayer(page, 'Veteran Kai');
  await dismissAll(page);

  await test.step('seed a pre-B2c hunter: completed old system daily (+1 ability point), 6-day streak, and 5 past bonus points', async () => {
    await page.evaluate(() => hunterApp.store.update(() => {
      const h = hunterApp.store.active();
      const q = h.quests.find((x: any) => x.kind === 'daily');
      q.from = 'system';
      q.rewards.xp = 25;
      q.rewards.points = 1;
      q.status = 'done';
      q.doneAt = '2026-11-10T11:00:00-05:00';
      q.told = true;
      for (const o of q.objectives) o.progress = o.target;
      h.bonusPoints = 5;
      h.daily = { streak: 6, lastCompleteKey: '2026-11-10', lastCheckedKey: '2026-11-10' };
    }, 'test-setup-old-daily'));
    await go(page, 'quests');
    await page.locator('#view-quests [data-tab="done"]').tap();
    await expect(page.locator('#view-quests .qc.kind-daily .qr')).toContainText('+1 ability point');
  });

  await test.step('day 7 rollover syncs the unchanged System daily to 0 ability points while keeping past points and streak', async () => {
    await passMinutePast(page, '2026-11-11T12:00:00-05:00');
    await page.locator('#view-quests [data-tab="active"]').tap();
    const dailyCard = page.locator('#view-quests .qc.kind-daily');
    await expect(dailyCard).toHaveCount(1);
    await expect(dailyCard.locator('.qr span')).toHaveText(['+25 XP']);
    const h = await activeHunter(page);
    expect(h.bonusPoints).toBe(5);
    expect(h.daily.streak).toBe(6);
    expect(h.quests.find((q: any) => q.kind === 'daily').rewards.points).toBe(0);
  });

  await test.step('completing day 7 pays +1 streak bonus point (6 total); day 8 pays +25 XP and 0 ability points', async () => {
    await completeQuest(page, 'daily');
    await expect(topWindow(page)).toContainText('DAILY QUEST COMPLETE');
    await expect(topWindow(page)).toContainText('Streak: 7 days (+1 bonus point)');
    await dismissAll(page);
    expect((await activeHunter(page)).bonusPoints).toBe(6);

    await passMinutePast(page, '2026-11-12T12:00:00-05:00');
    await completeQuest(page, 'daily');
    await expect(topWindow(page)).toContainText('Streak: 8 days');
    await dismissAll(page);
    const h8 = await activeHunter(page);
    expect(h8.bonusPoints).toBe(6);
    expect(h8.xp).toBe(50);
  });

  await test.step('a GM text-only edit keeps from: system, while changing rewards flips to gm and survives rollover', async () => {
    const gm = await newYorkPhone(device, 'gm', '2026-11-10T12:00:00-05:00');
    await setupGoblinDenGM(gm);
    await go(gm, 'quests');
    await gm.locator('#view-quests .qc.kind-daily [data-edit]').tap();
    const form = gm.locator('#view-quests form[data-form]');
    await form.locator('[name="desc"]').fill('Finish the daily training before reset.');
    await form.locator('button[type=submit]').tap();
    await expect(form).toBeHidden();
    expect((await activeHunter(gm)).quests.find((q: any) => q.kind === 'daily').from).toBe('system');

    await gm.locator('#view-quests .qc.kind-daily [data-edit]').tap();
    await form.locator('[data-rweditor] [data-n="gold"]').fill('45');
    await form.locator('button[type=submit]').tap();
    await expect(form).toBeHidden();
    await expect(gm.locator('#view-quests .qc.kind-daily .qr')).toContainText('+45 gold');

    await passMinutePast(gm, '2026-11-11T12:00:00-05:00');
    await expect(gm.locator('#view-quests .qc.kind-daily .qr')).toContainText('+45 gold');
    const daily = (await activeHunter(gm)).quests.find((q: any) => q.kind === 'daily');
    expect(daily.from).toBe('gm');
    expect(daily.rewards.gold).toBe(45);
  });
});

test('a seated player phone that rolls over before its first poll keeps yesterday\'s table rewards until room rules arrive, then adopts updates', async ({ device }) => {
  const gm = (await device('gm')).page;
  const player = (await device('player', { blockServiceWorker: true, pinTo: '2026-11-11T12:00:00.000Z' })).page;
  await setupGoblinDenGM(gm);
  await gm.evaluate(() => hunterApp.store.update((d: any) => {
    d.rulesOverrides = { ...d.rulesOverrides, dailyTemplate: { rewards: { xp: 40, gold: 15, points: 0 } } };
  }, 'test-setup-table-daily'));
  const code = await createRoom(gm);
  expect(code).toMatch(ROOM_CODE);

  await onboardPlayer(player, 'Seated Kai', code);
  await dismissAll(player, 4);
  await expect.poll(() => player.evaluate(() => hunterApp.api.sync.doc('rules')?.ov?.dailyTemplate?.rewards ?? null))
    .toMatchObject({ xp: 40, gold: 15 });
  await expect.poll(async () => (await activeHunter(player)).quests.find((q: any) => q.kind === 'daily').rewards)
    .toMatchObject({ xp: 40, gold: 15, points: 0 });

  await test.step('seed yesterday\'s completed daily, hold the first poll across reload so rollover skips dailiesFollow before rules land', async () => {
    await expect.poll(() => player.evaluate(() => !hunterApp.api.sync.detail().unsent)).toBe(true);
    let releasePoll!: () => void;
    const gate = new Promise<void>(resolve => { releasePoll = resolve; });
    const isPoll = (url: URL) => url.pathname === `/api/rooms/${code}` && url.searchParams.has('after');
    await player.route(isPoll, async route => {
      await gate;
      await route.continue();
    });

    // Write yesterday's save directly to localStorage so checkDaily does not run on the old page before reload.
    await player.evaluate(() => {
      const d = JSON.parse(JSON.stringify(hunterApp.store.get()));
      const h = d.hunters.find((x: any) => x.id === d.settings.activeHunterId) ?? d.hunters[0];
      const q = h.quests.find((x: any) => x.kind === 'daily');
      q.status = 'done';
      q.doneAt = '2026-11-10T18:00:00.000Z';
      q.told = true;
      for (const o of q.objectives) o.progress = o.target;
      h.daily = { streak: 2, lastCompleteKey: '2026-11-10', lastCheckedKey: '2026-11-10' };
      d.world.lastDailyKey = '2026-11-10';
      localStorage.setItem('hunter-system-v5', JSON.stringify(d));
    });

    await player.reload({ waitUntil: 'domcontentloaded' });
    await player.waitForFunction(() => Boolean((window as any).hunterApp && hunterApp.api.quests));

    // Before the first poll lands, ready's rollover resets the daily with no penalty and keeps yesterday's table rewards (no flash of shipped 25 XP).
    await expect.poll(async () => {
      const h = await activeHunter(player);
      const q = h.quests.find((x: any) => x.kind === 'daily');
      const hasRulesDoc = await player.evaluate(() => Boolean(hunterApp.api.sync.doc('rules')));
      return {
        hasRulesDoc, penalty: h.penalty, streak: h.daily.streak,
        status: q.status, xp: q.rewards.xp, gold: q.rewards.gold, points: q.rewards.points, progress: q.objectives[0].progress,
      };
    }).toEqual({ hasRulesDoc: false, penalty: null, streak: 2, status: 'active', xp: 40, gold: 15, points: 0, progress: 0 });

    // GM updates the table's daily rewards mid-day via Rules save: GM's local hunter updates immediately too.
    await go(gm, 'gm');
    await gmRulesAdvanced(gm);
    await gm.locator('#gm-r-text').fill(JSON.stringify({ dailyTemplate: { rewards: { xp: 55, gold: 20, points: 0 } } }));
    await gm.locator('#gm-r-save').tap();
    await expect.poll(async () => (await activeHunter(gm)).quests.find((q: any) => q.kind === 'daily').rewards)
      .toMatchObject({ xp: 55, gold: 20, points: 0 });

    // Release the first poll so the room's updated rules doc arrives and syncRoomDailies adopts 55 XP, 20 gold.
    releasePoll();
    await player.unroute(isPoll);
  });

  await test.step('once the room rules doc lands, the daily shows and pays the table\'s updated rewards', async () => {
    await expect.poll(() => player.evaluate(() => hunterApp.api.sync.doc('rules')?.ov?.dailyTemplate?.rewards ?? null))
      .toMatchObject({ xp: 55, gold: 20 });
    await expect.poll(async () => (await activeHunter(player)).quests.find((q: any) => q.kind === 'daily').rewards)
      .toMatchObject({ xp: 55, gold: 20, points: 0 });

    await go(player, 'quests');
    await player.locator('#view-quests [data-tab="active"]').tap();
    const dailyCard = player.locator('#view-quests .qc.kind-daily');
    await expect(dailyCard.locator('.qr span')).toHaveText(['+55 XP', '+20 gold']);

    const before = await activeHunter(player);
    await completeQuest(player, 'daily');
    await expect(topWindow(player)).toContainText('DAILY QUEST COMPLETE');
    await dismissAll(player);
    const after = await activeHunter(player);
    expect([after.xp - before.xp, after.gold - before.gold, after.bonusPoints - before.bonusPoints]).toEqual([55, 20, 0]);
  });
});

test('a seated player phone rolling over before its first poll keeps a renamed old daily\'s rewards until room rules arrive, then adopts the table\'s rewards', async ({ device }) => {
  const gm = (await device('gm')).page;
  const player = (await device('player', { blockServiceWorker: true, pinTo: '2026-11-11T12:00:00.000Z' })).page;
  await setupGoblinDenGM(gm);
  await gm.evaluate(() => hunterApp.store.update((d: any) => {
    d.rulesOverrides = { ...d.rulesOverrides, dailyTemplate: { rewards: { xp: 40, gold: 15, points: 0 } } };
  }, 'test-setup-table-daily-renamed'));
  const code = await createRoom(gm);
  expect(code).toMatch(ROOM_CODE);

  await onboardPlayer(player, 'Renamed Kai', code);
  await dismissAll(player, 4);
  await expect.poll(() => player.evaluate(() => hunterApp.api.sync.doc('rules')?.ov?.dailyTemplate?.rewards ?? null))
    .toMatchObject({ xp: 40, gold: 15 });

  await test.step('seed yesterday\'s renamed pre-D11 daily (25 XP, 1 point) and hold the first poll across reload', async () => {
    await expect.poll(() => player.evaluate(() => !hunterApp.api.sync.detail().unsent)).toBe(true);
    let releasePoll!: () => void;
    const gate = new Promise<void>(resolve => { releasePoll = resolve; });
    const isPoll = (url: URL) => url.pathname === `/api/rooms/${code}` && url.searchParams.has('after');
    await player.route(isPoll, async route => {
      await gate;
      await route.continue();
    });

    await player.evaluate(() => {
      const d = JSON.parse(JSON.stringify(hunterApp.store.get()));
      const h = d.hunters.find((x: any) => x.id === d.settings.activeHunterId) ?? d.hunters[0];
      const q = h.quests.find((x: any) => x.kind === 'daily');
      q.title = 'Morning Sword Drills';
      q.from = 'system';
      q.rewards = { ...q.rewards, xp: 25, gold: 0, points: 1 };
      q.status = 'done';
      q.doneAt = '2026-11-10T18:00:00.000Z';
      q.told = true;
      for (const o of q.objectives) o.progress = o.target;
      h.daily = { streak: 2, lastCompleteKey: '2026-11-10', lastCheckedKey: '2026-11-10' };
      d.world.lastDailyKey = '2026-11-10';
      localStorage.setItem('hunter-system-v5', JSON.stringify(d));
    });

    await player.reload({ waitUntil: 'domcontentloaded' });
    await player.waitForFunction(() => Boolean((window as any).hunterApp && hunterApp.api.quests));

    // Pre-poll rollover skips dailiesFollow, so the renamed old daily keeps 25 XP, 1 point instead of being stamped to 25 XP, 0 points.
    await expect.poll(async () => {
      const h = await activeHunter(player);
      const q = h.quests.find((x: any) => x.kind === 'daily');
      const hasRulesDoc = await player.evaluate(() => Boolean(hunterApp.api.sync.doc('rules')));
      return {
        hasRulesDoc, penalty: h.penalty, streak: h.daily.streak, title: q.title,
        status: q.status, xp: q.rewards.xp, gold: q.rewards.gold, points: q.rewards.points, progress: q.objectives[0].progress,
      };
    }).toEqual({ hasRulesDoc: false, penalty: null, streak: 2, title: 'Morning Sword Drills', status: 'active', xp: 25, gold: 0, points: 1, progress: 0 });

    releasePoll();
    await player.unroute(isPoll);
  });

  await test.step('once the room rules doc lands, the renamed old daily adopts and pays the table\'s rewards', async () => {
    await expect.poll(() => player.evaluate(() => Boolean(hunterApp.api.sync.doc('rules')))).toBe(true);
    await expect.poll(async () => (await activeHunter(player)).quests.find((q: any) => q.kind === 'daily').rewards)
      .toMatchObject({ xp: 40, gold: 15, points: 0 });

    await go(player, 'quests');
    await player.locator('#view-quests [data-tab="active"]').tap();
    const dailyCard = player.locator('#view-quests .qc.kind-daily');
    await expect(dailyCard.locator('.qc-title')).toHaveText('Morning Sword Drills');
    await expect(dailyCard.locator('.qr span')).toHaveText(['+40 XP', '+15 gold']);

    const before = await activeHunter(player);
    await completeQuest(player, 'daily');
    await expect(topWindow(player)).toContainText('DAILY QUEST COMPLETE');
    await dismissAll(player);
    const after = await activeHunter(player);
    expect([after.xp - before.xp, after.gold - before.gold, after.bonusPoints - before.bonusPoints]).toEqual([40, 15, 0]);
  });
});

test('GM saves a gate as a ready gate, launches it from GM Gate sheet, deletes the saved copy without harming active gates, and players see none of it', async ({ device }) => {
  const gm = (await device('gm')).page;
  const player = (await device('player')).page;
  await setupGoblinDenGM(gm);
  const code = await createRoom(gm);
  await onboardPlayer(player, 'Yuna Park', code);
  await dismissAll(gm);
  await dismissAll(player);

  await go(gm, 'gates');
  const firstGateId = await gm.evaluate(() => hunterApp.store.get().gates[0].id);
  const card = gateCard(gm, firstGateId);
  await gateAct(gm, card, 'save-ready');
  const promptDlg = gm.locator('.sys-overlay.show .sys-window');
  await expect(promptDlg).toBeVisible();
  await promptDlg.locator('input').fill('Friday Goblin Vault');
  await promptDlg.locator('.sys-actions button.primary').tap();
  await expect(promptDlg).toHaveCount(0);

  const fold = gm.locator('#view-gates #gt-tpls');
  await expect(fold.locator('summary')).toContainText('Ready gates (11)');
  await fold.locator('summary').tap();
  const savedCard = fold.locator('[data-tpl-custom="true"]', { hasText: 'Friday Goblin Vault' });
  await expect(savedCard).toBeVisible();

  // GM Live -> Gate sheet shows the saved ready gate first with its Saved tag.
  await go(gm, 'gm');
  await gm.locator('#view-gm [data-gm-act="gate"]').tap();
  const gmRow = gm.locator('[data-gm-gate-tpls] [data-gm-tpl-row]').first();
  await expect(gmRow).toContainText('Friday Goblin Vault');
  await expect(gmRow).toContainText('Saved');
  await gm.locator('[data-gm-sh-close]').tap();

  // Deleting the saved ready gate leaves active gates intact.
  await go(gm, 'gates');
  await savedCard.locator('[data-act="tpl-del"]').tap();
  await gm.locator('.sys-overlay.show .sys-actions button.danger').tap();
  await expect(fold.locator('summary')).toContainText('Ready gates (10)');
  await expect(gateCard(gm, firstGateId)).toBeVisible();

  // Player phone never sees Save as ready gate or Ready gates.
  await go(player, 'gates');
  const playerText = await player.locator('#view-gates').innerText();
  expect(playerText).not.toContain('Save as ready gate');
  expect(playerText).not.toContain('Friday Goblin Vault');
});

test('Ready gates can be created and edited in place from Workshop and Gates, with searchable pickers and readable phone monster rows at 360px', async ({ device }) => {
  const page = (await device('gm', { viewport: SMALL_PHONE })).page;
  await setupGoblinDenGM(page);

  // Seed 2 custom maps (1 + 12 built-in + 2 custom = 15 > 14 -> searchable map picker) and 15 NPCs (> 14 -> searchable NPC picker).
  await page.evaluate(() => {
    hunterApp.store.update((d: any) => {
      d.library.maps.push(
        { id: 'mp901', name: 'Amber Foundry', w: 12, h: 10, tiles: '.'.repeat(120), fog: false, sight: 8, starts: { party: [], foe: [] }, zones: [] },
        { id: 'mp902', name: 'Glass Spire', w: 12, h: 10, tiles: '.'.repeat(120), fog: true, sight: 6, starts: { party: [], foe: [] }, zones: [] },
      );
      for (let i = 1; i <= 15; i++) {
        d.library.npcs.push({
          id: `npc_${900 + i}`,
          name: i === 12 ? 'Sera Vance' : `Guild Scout ${i}`,
          rank: 'D',
          defaultSide: i === 12 ? 'foe' : 'party',
          archetype: 'skirmisher',
          tier: 'normal',
          skill: 3,
          tweak: {},
          abilities: [],
          statuses: [],
          notes: '',
        });
      }
    }, 'test-c7-setup');
  });

  await test.step('New ready gate from Workshop uses Start from a template, omits live status and break day, and saves to library.gates', async () => {
    await workshopTab(page, 'gate');
    await expect(page.locator('#view-workshop [data-ws="gate"] [data-new]')).toHaveText(GATE_TEMPLATE_WORDS.newButton);
    await page.locator('#view-workshop [data-ws="gate"] [data-new]').tap();

    const dlg = page.locator('.gfm-overlay [role=dialog]');
    await expect(dlg).toBeVisible();
    await expect(dlg.getByRole('heading', { name: 'New ready gate' })).toBeVisible();
    await expect(dlg.locator('select[name="status"]')).toHaveCount(0);
    await expect(dlg.locator('input[name="breakDay"]')).toHaveCount(0);

    // Blank name is refused calmly
    await dlg.locator('[data-apply]').tap();
    await expect(dlg.locator('[data-err]')).toContainText('Name the ready gate.');

    // Start from a shipped template populates the form cleanly
    await dlg.locator('[data-mk-starts] [data-start="drainage-culvert-crawl"]').tap();
    await expect(dlg.locator('input[name="name"]')).toHaveValue('Drainage Culvert Crawl');
    await dlg.locator('input[name="name"]').fill('Obsidian Trench');
    await dlg.locator('select[name="rank"]').selectOption('C');
    await dlg.locator('select[name="type"]').selectOption('red');

    // Searchable map picker filters across Library and Built-in optgroups and detaches empty optgroups (AW-views-6)
    const mapSel = dlg.locator('select[name="map"]');
    const mapField = mapSel.locator('xpath=ancestor::span[contains(@class,"mk-pick")]');
    await expect(mapField.locator('.mk-pick-q')).toBeVisible();
    // Clear selected Built-in map to Open arena so typing "glass" detaches every Built-in option and the Built-in optgroup itself
    await mapSel.selectOption('');
    await mapField.locator('.mk-pick-q').fill('glass');
    const mapFilter = await mapSel.evaluate((s: HTMLSelectElement) => {
      const vals = [...s.options].map(o => o.value);
      const hasGrp = (label: string) => s.querySelector(`optgroup[label="${label}"]`) !== null;
      return {
        hasGlass: vals.includes('mp902'),
        hasAmber: vals.includes('mp901'),
        hasCrypt: vals.includes('seed:sunken-crypt'),
        hasLibraryGrp: hasGrp('Library'),
        hasBuiltInGrp: hasGrp('Built-in'),
      };
    });
    expect(mapFilter).toEqual({
      hasGlass: true,
      hasAmber: false,
      hasCrypt: false,
      hasLibraryGrp: true,
      hasBuiltInGrp: false,
    });
    await mapSel.selectOption('mp902');

    // Searchable boss picker filters the bestiary and detaches non-matching options
    const bossSel = dlg.locator('select[name="boss"]');
    const bossField = bossSel.locator('xpath=ancestor::span[contains(@class,"mk-pick")]');
    await expect(bossField.locator('.mk-pick-q')).toBeVisible();
    await bossField.locator('.mk-pick-q').fill('igris');
    const bossFilter = await bossSel.evaluate((s: HTMLSelectElement) => {
      const vals = [...s.options].map(o => o.value);
      return {
        hasIgris: vals.includes('seed:igris'),
        hasGoblin: vals.includes('seed:goblin'),
      };
    });
    expect(bossFilter).toEqual({ hasIgris: true, hasGoblin: false });
    await bossSel.selectOption('seed:igris');

    // Searchable NPC picker filters >14 NPCs, detaches non-matching NPCs, and auto-sets Fights for from defaultSide
    await dlg.locator('[data-act="add-npc"]').tap();
    const npcRow = dlg.locator('[data-nrow]').first();
    const npcSearch = npcRow.locator('.mk-pick-q');
    await expect(npcSearch).toBeVisible();
    await npcSearch.fill('sera');
    const npcFilter = await npcRow.locator('select[name="nid"]').evaluate((s: HTMLSelectElement) => {
      const vals = [...s.options].map(o => o.value);
      return {
        hasSera: vals.includes('npc_912'),
        hasOther: vals.includes('npc_905'),
      };
    });
    expect(npcFilter).toEqual({ hasSera: true, hasOther: false });
    await npcRow.locator('select[name="nid"]').selectOption('npc_912');
    await expect(npcRow.locator('select[name="nside"]')).toHaveValue('foe');

    // Phone monster row at 360px: full-width Monster select over one Count/Wave/Remove row with zero sideways overflow
    const firstRow = dlg.locator('[data-mrow]:not([data-nrow])').first();
    const rowGeom = await firstRow.evaluate(el => {
      const rowRect = el.getBoundingClientRect();
      const m = el.querySelector('select[name="mid"]')!.getBoundingClientRect();
      const c = el.querySelector('input[name="cnt"]')!.getBoundingClientRect();
      const w = el.querySelector('select[name="wave"]')!.getBoundingClientRect();
      const r = el.querySelector('[data-act="rm-row"]')!.getBoundingClientRect();
      return {
        fullWidthMonster: m.width >= rowRect.width - 2,
        controlsBelow: c.top >= m.bottom - 1 && Math.abs(c.bottom - w.bottom) <= 2 && Math.abs(w.bottom - r.bottom) <= 2,
        ordered: c.right <= w.left + 1 && w.right <= r.left + 1,
        rmHeight: r.height,
        pageOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      };
    });
    expect(rowGeom.fullWidthMonster).toBe(true);
    expect(rowGeom.controlsBelow).toBe(true);
    expect(rowGeom.ordered).toBe(true);
    expect(rowGeom.rmHeight).toBeGreaterThanOrEqual(44);
    expect(rowGeom.pageOverflow).toBe(false);

    await dlg.locator('[data-apply]').tap();
    await expect(dlg).toHaveCount(0);

    const saved = await page.evaluate(() => hunterApp.store.get().library.gates.find((g: any) => g.name === 'Obsidian Trench'));
    expect(saved).toMatchObject({ name: 'Obsidian Trench', rank: 'C', type: 'red', mapId: 'mp902', bossId: 'seed:igris' });
    expect(saved.npcs).toEqual([{ npcId: 'npc_912', count: 1, side: 'foe' }]);
    expect('status' in saved).toBe(false);
    expect('breakDay' in saved).toBe(false);
  });

  await test.step('Saved ready gate gets Edit in Workshop and in the Ready Gates panel, and Ready Gates panel gets New ready gate', async () => {
    // Edit from Workshop by tapping the saved row
    await page.locator('#view-workshop [data-ws="gate"] li', { hasText: 'Obsidian Trench' }).locator('[data-act="edit"]').tap();
    const dlg = page.locator('.gfm-overlay [role=dialog]');
    await expect(dlg.getByRole('heading', { name: 'Edit ready gate' })).toBeVisible();
    await expect(dlg.locator('[data-mk-starts]')).toHaveCount(0);
    await dlg.locator('textarea[name="notes"]').fill('Edited in Workshop.');
    await dlg.locator('[data-apply]').tap();
    await expect(dlg).toHaveCount(0);

    // Go to Gates -> Ready gates fold: verify New ready gate button and Edit on the saved card
    await go(page, 'gates');
    const fold = page.locator('#view-gates #gt-tpls');
    await fold.locator('summary').tap();
    await expect(fold.locator('[data-act="tpl-new"]')).toHaveText(GATE_TEMPLATE_WORDS.newButton);

    const savedCard = fold.locator('[data-tpl-custom="true"]', { hasText: 'Obsidian Trench' });
    await expect(savedCard).toContainText('Edited in Workshop.');
    await savedCard.locator('[data-act="tpl-edit"]').tap();
    await expect(dlg.getByRole('heading', { name: 'Edit ready gate' })).toBeVisible();
    await dlg.locator('input[name="name"]').fill('Obsidian Trench II');
    await dlg.locator('[data-apply]').tap();
    await expect(dlg).toHaveCount(0);

    await expect(fold.locator('[data-tpl-custom="true"]', { hasText: 'Obsidian Trench II' })).toBeVisible();
    const count = await page.evaluate(() => hunterApp.store.get().library.gates.length);
    expect(count).toBe(1);

    // New ready gate from Ready gates panel also opens the maker
    await fold.locator('[data-act="tpl-new"]').tap();
    await expect(dlg.getByRole('heading', { name: 'New ready gate' })).toBeVisible();
    await dlg.locator('input[name="name"]').fill('Quick Vault');
    await dlg.locator('[data-apply]').tap();
    await expect(dlg).toHaveCount(0);
    expect(await page.evaluate(() => hunterApp.store.get().library.gates.length)).toBe(2);
  });

  await test.step('Editing a ready gate with deleted monster, boss, NPC, and map preserves all ids unchanged and flags a stale preset when rank changes', async () => {
    await page.evaluate(() => {
      hunterApp.store.update((d: any) => {
        d.library.gates.push({
          id: 'gt99',
          name: 'Orphan Vault',
          rank: 'B',
          type: 'double',
          mapId: 'mp999',
          monsters: [{ monsterId: 'm999', count: 2 }],
          bossId: 'm998',
          npcs: [{ npcId: 'npc_999', count: 1, side: 'foe' }],
          difficulty: { gate: { at: 'default' }, boss: { at: 'follows' } },
          solo: false,
          notes: 'References deleted entities.',
          preset: { at: 'edited', xp: 400, gold: 120, crystal: 2, items: [] },
        });
      }, 'test-c7-orphan-gate');
    });
    await workshopTab(page, 'gate');
    await page.locator('#view-workshop [data-ws="gate"] li[data-id="gt99"] [data-act="edit"]').tap();
    const dlg = page.locator('.gfm-overlay [role=dialog]');
    await expect(dlg).toBeVisible();
    const unknownLabels = await dlg.evaluate(root => {
      const selText = (q: string) => {
        const s = root.querySelector(q) as HTMLSelectElement | null;
        return s && s.selectedOptions[0] ? s.selectedOptions[0].textContent : null;
      };
      return {
        monster: selText('select[name="mid"]'),
        boss: selText('select[name="boss"]'),
        npc: selText('select[name="nid"]'),
        map: selText('select[name="map"]'),
      };
    });
    expect(unknownLabels).toEqual({
      monster: 'Unknown monster',
      boss: 'Unknown monster',
      npc: 'Unknown NPC',
      map: 'Unknown map',
    });
    // Changing rank flags the saved clear reward as set for the previous roster; restoring rank clears the note
    await expect(dlg.locator('.mk-preview')).not.toContainText('set for the previous roster');
    await dlg.locator('select[name="rank"]').selectOption('A');
    await expect(dlg.locator('.mk-preview')).toContainText('set for the previous roster');
    await dlg.locator('select[name="rank"]').selectOption('B');
    await expect(dlg.locator('.mk-preview')).not.toContainText('set for the previous roster');

    await dlg.locator('[data-apply]').tap();
    await expect(dlg).toHaveCount(0);

    const saved = await page.evaluate(() => hunterApp.store.get().library.gates.find((g: any) => g.id === 'gt99'));
    expect(saved).toMatchObject({
      id: 'gt99',
      name: 'Orphan Vault',
      rank: 'B',
      type: 'double',
      mapId: 'mp999',
      monsters: [{ monsterId: 'm999', count: 2 }],
      bossId: 'm998',
      npcs: [{ npcId: 'npc_999', count: 1, side: 'foe' }],
      preset: { at: 'edited', xp: 400, gold: 120, crystal: 2, items: [] },
    });
    await go(page, 'gates');
  });

  await test.step('Live gate edit form keeps status and breakDay, has searchable monster picker, and starts/runs unchanged', async () => {
    const liveId = await page.evaluate(() => hunterApp.store.get().gates[0].id);
    const card = gateCard(page, liveId);
    await card.locator('[data-act="edit"]').tap();
    const form = card.locator('form[data-form="edit"]');
    await expect(form).toBeVisible();
    await expect(form.locator('select[name="status"]')).toBeVisible();
    await expect(form.locator('input[name="breakDay"]')).toBeVisible();

    // Monster picker is searchable, detaches non-matching options, and Enter moves focus to select instead of submitting
    const monRow = form.locator('[data-mrow]:not([data-nrow])').first();
    const monSearch = monRow.locator('.mk-pick-q');
    await expect(monSearch).toBeVisible();
    await monSearch.fill('shaman');
    const monFilter = await monRow.locator('select[name="mid"]').evaluate((s: HTMLSelectElement) => {
      const vals = [...s.options].map(o => o.value);
      return {
        hasShaman: vals.includes('seed:goblin-shaman'),
        hasRat: vals.includes('seed:tunnel-rat'),
      };
    });
    expect(monFilter).toEqual({ hasShaman: true, hasRat: false });
    await monSearch.press('Enter');
    await expect(form).toBeVisible();
    await monRow.locator('select[name="mid"]').selectOption('seed:goblin-shaman');

    // Phone monster row at 360px in live edit panel: full-width Monster select over one Count/Wave/Remove row
    const liveGeom = await monRow.evaluate(el => {
      const rowRect = el.getBoundingClientRect();
      const m = el.querySelector('select[name="mid"]')!.getBoundingClientRect();
      const c = el.querySelector('input[name="cnt"]')!.getBoundingClientRect();
      const w = el.querySelector('select[name="wave"]')!.getBoundingClientRect();
      const r = el.querySelector('[data-act="rm-row"]')!.getBoundingClientRect();
      return {
        fullWidthMonster: m.width >= rowRect.width - 2,
        controlsBelow: c.top >= m.bottom - 1 && Math.abs(c.bottom - w.bottom) <= 2 && Math.abs(w.bottom - r.bottom) <= 2,
        pageOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      };
    });
    expect(liveGeom.fullWidthMonster).toBe(true);
    expect(liveGeom.controlsBelow).toBe(true);
    expect(liveGeom.pageOverflow).toBe(false);

    await form.locator('button[type="submit"]').tap();
    await expect(form).toHaveCount(0);
    await expect(card).toContainText('Goblin Shaman');

    // Live gate starts and enters combat cleanly
    await gateAct(page, card, 'encounter');
    const startDlg = page.locator('.sys-overlay.show [role=dialog], .mk-overlay [role=dialog]').first();
    await expect(startDlg).toBeVisible();
    await startDlg.locator('[data-apply], button.primary').first().tap();
    await expect(page.locator('#view-combat')).toBeVisible();
  });
});

test('Gate cards show Quick start (or Clear gate) and Edit inline, move secondary actions and Delete into ⋯, and retire the page Edit toggle (d12)', async ({ device }) => {
  const gm = (await device('gm-d12', { viewport: SMALL_PHONE })).page;
  await setupGoblinDenGM(gm);
  await go(gm, 'gates');

  await expect(gm.locator('#view-gates button[data-edit-mode]')).toHaveCount(0);

  const gate = await gateByName(gm, 'Goblin Den');
  const card = gateCard(gm, gate.id);
  await expect(card.locator('.gt-acts > button')).toHaveCount(3);
  await expect(card.locator('[data-act="quick-start"]')).toHaveText('Quick start');
  await expect(card.locator('[data-act="edit"]')).toHaveText('Edit');
  await expect(card.locator('[data-act="more"]')).toHaveAttribute('aria-label', 'More for Goblin Den');
  await expect(card.locator('[data-act="encounter"], [data-act="enter"], [data-act="preset"], [data-act="clear"], [data-act="save-ready"], [data-act="close"], [data-act="delete"]')).toHaveCount(0);

  await test.step('opening ⋯ lists secondary actions with danger Delete and safe Cancel focus, and Mark as raiding updates status', async () => {
    await card.locator('[data-act="more"]').tap();
    const menu = gm.locator('.sys-overlay.show .sys-window');
    await expect(menu).toBeVisible();
    await expect(menu.locator('.sys-title')).toHaveText('Goblin Den');
    const labels = await menu.locator('.sys-actions button').allTextContents();
    expect(labels).toEqual(['Start fight', 'Clear gate', 'Mark as raiding', 'Set clear rewards', 'Save as ready gate', 'Close gate', 'Delete', 'Cancel']);
    await expect(menu.locator('.sys-actions button.danger')).toHaveText('Delete');
    await expect.poll(() => gm.evaluate(() => (document.activeElement as HTMLElement | null)?.textContent?.trim() ?? '')).toBe('Cancel');
    await menu.locator('.sys-actions button', { hasText: 'Mark as raiding' }).tap();
    await expect(menu).toHaveCount(0);
    await expect(card.locator('.gt-chip.st-raiding')).toHaveText('Raiding');
  });

  await test.step('once the boss has fallen, Clear gate promotes to primary inline and Quick start moves into ⋯', async () => {
    await gm.evaluate(id => hunterApp.store.update((d: any) => {
      const g = d.gates.find((x: any) => x.id === id);
      if (g) { g.bossFell = true; g.classOffer = false; }
    }, 'test-boss-fell'), gate.id);
    await expect(card.locator('.gt-acts > button')).toHaveCount(3);
    await expect(card.locator('[data-act="clear"]')).toHaveText('Clear gate');
    await expect(card.locator('[data-act="quick-start"]')).toHaveCount(0);
    await card.locator('[data-act="more"]').tap();
    const menu = gm.locator('.sys-overlay.show .sys-window');
    await expect(menu).toBeVisible();
    const labels = await menu.locator('.sys-actions button').allTextContents();
    expect(labels).toEqual(['Quick start', 'Start fight', 'Set clear rewards', 'Save as ready gate', 'Close gate', 'Delete', 'Cancel']);
    await menu.locator('.sys-actions button', { hasText: 'Close gate' }).tap();
    await answerWindow(gm, 'Close this gate?', 'Close gate');
  });

  await test.step('a finished gate keeps Edit and ⋯ (Save as ready gate, Delete) and Delete confirms inside ⋯', async () => {
    const done = gm.locator('#gt-done');
    if (!(await done.evaluate((el: any) => el.open))) await done.locator('summary').tap();
    const closedCard = gm.locator(`#gt-done-list .gate[data-id="${gate.id}"]`);
    await expect(closedCard.locator('.gt-acts > button')).toHaveCount(2);
    await expect(closedCard.locator('[data-act="edit"]')).toHaveText('Edit');
    await closedCard.locator('[data-act="more"]').tap();
    const menu = gm.locator('.sys-overlay.show .sys-window');
    await expect(menu).toBeVisible();
    expect(await menu.locator('.sys-actions button').allTextContents()).toEqual(['Save as ready gate', 'Delete', 'Cancel']);
    await menu.locator('.sys-actions button', { hasText: 'Delete' }).tap();
    await answerWindow(gm, 'Delete this gate?', 'Delete gate');
    await expect(closedCard).toHaveCount(0);
  });
});

test('Quests, Bag items, and Skills keep primary actions inline, move secondary actions and Delete/Remove into ⋯, and retire the page Edit toggle (d13)', async ({ device }) => {
  const gm = (await device('gm-d13', { viewport: SMALL_PHONE })).page;
  await setupGoblinDenGM(gm);
  await gm.evaluate(({ weapon, potion }) => {
    const h = hunterApp.store.active();
    hunterApp.api.inventory.addItem(h.id, weapon);
    hunterApp.api.inventory.addItem(h.id, potion);
    hunterApp.store.update((d: any) => {
      const x = d.hunters.find((u: any) => u.id === h.id);
      if (x) {
        x.skills = [
          { id: hunterApp.store.id('s'), name: 'Power Slash', type: 'active', level: 1, label: null, desc: 'Heavy cut.', ability: null },
          { id: hunterApp.store.id('s'), name: 'Iron Will', type: 'passive', level: 10, label: null, desc: 'Unshaken.', bonus: { vit: 1 } },
        ];
      }
    }, 'test-d13-skills');
  }, {
    weapon: adhoc({ name: 'Scout Blade', rar: 'common', type: 'weapon', slot: 'weapon', value: 40 }),
    potion: adhoc({ name: 'Minor Tonic', rar: 'common', type: 'consumable', value: 20 }),
  });

  await test.step('Quests: Complete and Edit stay inline, Fail/Issue/Delete sit in ⋯, page Edit toggle is retired', async () => {
    await go(gm, 'quests');
    await expect(gm.locator('#view-quests button[data-edit-mode]')).toHaveCount(0);
    await gm.locator('#view-quests [data-new]').tap();
    const form = gm.locator('#view-quests form[data-form]');
    await form.locator('[name=title]').fill('Clear the cellar');
    await form.locator('button[type=submit]').tap();
    const card = gm.locator('#view-quests .qc', { hasText: 'Clear the cellar' });
    await expect(card.locator('.qa > button')).toHaveText(['Complete', 'Edit', '⋯']);
    expect(await rowMoreLabels(gm, card)).toEqual(['Fail', 'Issue to…', 'Delete']);
    await questAct(gm, card, 'fail');
    await answerWindow(gm, 'Fail quest?', 'Fail quest');
    await gm.locator('#view-quests [data-tab="failed"]').tap();
    await expect(card.locator('.qa > button')).toHaveText(['Edit', '⋯']);
    expect(await rowMoreLabels(gm, card)).toEqual(['Reopen', 'Issue to…', 'Delete']);
    await questAct(gm, card, 'del');
    await answerWindow(gm, 'Delete quest?', 'Delete quest');
    await expect(card).toHaveCount(0);
  });

  await test.step('Bag items: Equip/Use stay inline, Edit/Sell/Give/Remove sit in ⋯, page Edit toggle is retired', async () => {
    await statusTab(gm, 'gear');
    const inv = gm.locator('#view-status [data-panel="inventory"]');
    await expect(inv.locator('button[data-edit-mode]')).toHaveCount(0);
    const blade = inv.locator('.inv-card', { hasText: 'Scout Blade' });
    const tonic = inv.locator('.inv-card', { hasText: 'Minor Tonic' });
    await expect(blade.locator('.acts > button')).toHaveText(['Equip', '⋯']);
    await expect(tonic.locator('.acts > button')).toHaveText(['Use', '⋯']);
    expect(await rowMoreLabels(gm, blade)).toEqual(['Edit', 'Sell for 10 gold', 'Give', 'Remove']);
    await bagAct(gm, tonic, 'del');
    await answerWindow(gm, 'Remove item?', 'Remove item');
    await expect(tonic).toHaveCount(0);
  });

  await test.step('Skills: active keeps Use + ⋯, passive keeps ⋯, Level up hides at MAX, Remove confirms inside ⋯', async () => {
    await statusTab(gm, 'skills');
    const sk = gm.locator('#view-status [data-panel="skills"]');
    await expect(sk.locator('button[data-edit-mode]')).toHaveCount(0);
    const activeCard = sk.locator('.skill', { hasText: 'Power Slash' });
    const passiveCard = sk.locator('.skill', { hasText: 'Iron Will' });
    await expect(activeCard.locator('.sk-acts > button')).toHaveText(['Use', '⋯']);
    await expect(passiveCard.locator('.sk-acts > button')).toHaveText(['⋯']);
    expect(await rowMoreLabels(gm, activeCard)).toEqual(['Level up', 'Edit', 'Remove']);
    expect(await rowMoreLabels(gm, passiveCard)).toEqual(['Edit', 'Remove']);
    await skillAct(gm, activeCard, 'lvup');
    await expect(activeCard.locator('.s-rank')).toHaveText('Lv.2');
    await skillAct(gm, activeCard, 'del');
    await answerWindow(gm, 'Remove skill?', 'Remove skill');
    await expect(activeCard).toHaveCount(0);
  });
});
