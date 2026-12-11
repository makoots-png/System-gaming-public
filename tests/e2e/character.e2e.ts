import type { Page } from '@playwright/test';
import { RANKS, RULES } from '../../src/core/rules.ts';
import { parseOverrides, refusalWords } from '../../src/core/overrides.ts';
import { restRefusalWords } from '../../src/core/hunter/rests.ts';
import { RAISE_TITLE } from '../../src/core/hunter/revive-standing.ts';
import { DIED_WORDS } from '../../src/core/hunter/vitals.ts';
import { dailyPointsLine, dailyRewardsLine, deathLine, gateBreakLine, naturalLines, penetrationLine, pointsLine, shadowLines, soloLines, statBonusLine } from '../../src/core/rules-text.ts';
import { test, expect, setupGoblinDenGM, onboardPlayer, createRoom, dismissAll, go, statusTab, workshopTab, openHpAdjust, openManaAdjust, openFatigueAdjust, openAddStatus, gmSection, gmRulesAdvanced, inspectHunter, activeHunter, openApp, tapIfShown, switchToPlayerMode, answerWindow, startGoblinDenFight, chooseList, adhoc, addLibraryItem, enableEditMode, bagAct, openRoster, closeRoster, switchHunter, rosterMore, openMore } from './helpers.ts';

const lifeWord = (p: Page) => p.locator('#view-status [data-death] [data-life]');

async function hpTo0(p: Page): Promise<void> {
  await openHpAdjust(p);
  for (let i = 0; i < 40 && (await activeHunter(p)).hp > 0; i++) await p.locator('#view-status [data-hp="-5"]').first().tap();
  await expect.poll(async () => (await activeHunter(p)).hp).toBe(0);
}

async function confirmDanger(p: Page): Promise<void> {
  const button = p.locator('.sys-overlay.show button.danger, [aria-modal="true"] button.danger');
  await button.first().tap();
  await expect(button).toHaveCount(0);
}

async function openSection(p: Page, id: string): Promise<void> {
  await gmSection(p, id);
}

async function addToCombat(p: Page, key: string): Promise<void> {
  await chooseList(p);
  await p.locator('#view-combat [data-hsel]').selectOption(key);
  await p.locator('#view-combat [data-addh]').tap();
  await dismissAll(p, 3);
}

async function addCondition(p: Page, key: string): Promise<void> {
  await go(p, 'status');
  await openAddStatus(p);
  await p.locator('#view-status [data-cond-sel]').selectOption(key);
  await p.locator('#view-status [data-cond-add]').tap();
  await expect(p.locator(`#view-status [data-chips] [data-chip="${key}"]`)).toHaveCount(1);
}

async function strCheck(p: Page): Promise<number> {
  await go(p, 'status');
  return +(await p.locator('#view-status [data-qroll="str"] [data-qm]').innerText()).replace('−', '-');
}

/** Accuracy and Will on the Derived panel, and the CTL and DIS checks on the sheet's Stats grid. */
async function sheetCells(p: Page): Promise<Record<'aim' | 'will' | 'ctl' | 'dis', string>> {
  await go(p, 'status');
  const dv = (sel: string) => p.locator(`#view-status ${sel} b`).innerText();
  const qm = (k: string) => p.locator(`#view-status [data-qroll="${k}"] [data-qm]`).innerText();
  return { aim: await dv('[data-dv-k="aim"]'), will: await dv('[data-dv-k="will"]'), ctl: await qm('ctl'), dis: await qm('dis') };
}

/** A running fight with the active hunter, another of the GM's hunters (a fight needs someone up on each side) and a rat. */
async function combatReady(p: Page): Promise<void> {
  const [hid, other] = await p.evaluate(() => { const s = hunterApp.store.get(), a = hunterApp.store.active().id; return [a, s.hunters.find((h: any) => h.id !== a).id]; });
  await go(p, 'combat');
  await addToCombat(p, hid!);
  await addToCombat(p, other!);
  await p.locator('#view-combat [data-qline]').fill('Cave Rat, E, brute');
  await p.locator('#view-combat [data-qadd]').tap();
  await p.locator('#view-combat [data-start]').tap();
  await expect(p.locator('#view-combat [data-next]')).toBeVisible();
  await dismissAll(p, 3);
}

async function awardXp(p: Page, xp: number): Promise<void> {
  await go(p, 'gm');
  await openSection(p, 'award');
  const hid = await p.evaluate(() => hunterApp.store.active().id);
  const box = p.locator(`#gm-targets input[data-sel="${hid}"]`);
  if (!(await box.isChecked())) await box.tap();
  await p.locator('#gm-xp').fill(String(xp));
  await p.locator('#gm-award-go').tap();
  await p.waitForTimeout(300);
  await dismissAll(p, 6);
}

async function sheetNumbers(p: Page) {
  await statusTab(p, 'live');
  const text = (s: string) => p.locator(s).first().innerText();
  const bar = async (k: string) => {
    const [cur, max] = (await text(`#view-status [data-bar="${k}"] .bar-nums`)).replace(/[,\s]/g, '').split('/').map(Number);
    return { cur: cur!, max: max! };
  };
  const lv = +(await text('#view-status [data-lv]')), hp = await bar('hp'), mana = await bar('mana');
  await statusTab(p, 'build');
  return { lv, ap: +(await text('#view-status [data-ap]')), hp, mana };
}

test('At 0 HP the hunter is dead: the chip says the same word as the death panel, has no remove button, and a heal does not raise it', async ({ device }) => {
  const p = (await device('player-chip')).page;
  await setupGoblinDenGM(p);
  await switchToPlayerMode(p);
  await go(p, 'status');

  await test.step('at 0 HP the chip and the death panel both read Dead, without a remove button', async () => {
    await hpTo0(p);
    await answerWindow(p, RAISE_TITLE, 'Not now');
    await expect(p.locator('#view-status [data-chips] [data-chip="dead"]')).toHaveText(/^\s*Dead/);
    await expect(lifeWord(p)).toHaveText('Dead');
    await expect(p.locator('#view-status [data-chips] [data-cond-del="dead"]')).toHaveCount(0);
    await expect(p.locator('#view-status [data-dsave]')).toHaveCount(0);
  });

  await test.step('a heal of 1 leaves the hunter dead at 0 HP', async () => {
    await openHpAdjust(p);
    await p.locator('#view-status [data-hp="1"]').first().tap();
    await expect(p.locator('#view-status [data-bar="hp"] [data-cur]')).toHaveText('0');
    await expect(lifeWord(p)).toHaveText('Dead');
  });
});

test('A local hunter at 0 HP shows Dead on the combat card, with no status to remove for it there', async ({ device }) => {
  const p = (await device('gm-combat')).page;
  await setupGoblinDenGM(p);
  const hid = await p.evaluate(() => hunterApp.store.active().id);
  await p.evaluate(id => hunterApp.store.update(() => {
    hunterApp.store.hunter(id).life = { at: 'dead' };
  }, 'test-setup'), hid);
  await go(p, 'combat');
  await addToCombat(p, hid);
  const cid = await p.evaluate(id => hunterApp.store.get().fight.rows.find((r: any) => r.holder && r.holder.hunterId === id).id, hid);
  await p.locator(`#view-combat [data-pick="${cid}"]`).tap();
  const card = p.locator(`#view-combat .cmb-card[data-cid="${cid}"]`);
  await expect(card.locator('.cmb-tag.lw')).toHaveText('Dead');
  await expect(card.locator('[data-rc="dead"]')).toHaveCount(0);
  await go(p, 'status');
  await expect(lifeWord(p)).toHaveText('Dead');
});

test('A GM sees a remote hunter at 0 HP as Dead with no remove button, on the board and in combat', async ({ device }) => {
  const gm = (await device('gm-room')).page, pl = (await device('player-room')).page;
  const card = gm.locator('#gm-board .gm-card.remote', { hasText: 'Kai Test' });

  await test.step('the player joins the room and drops to 0 HP', async () => {
    await setupGoblinDenGM(gm);
    const code = await createRoom(gm);
    await onboardPlayer(pl, 'Kai Test', code);
    await expect.poll(() => pl.evaluate(() => hunterApp.api.sync.room())).toBe(code);
    await dismissAll(pl, 4);
    await go(pl, 'status');
    await hpTo0(pl);
    await expect(lifeWord(pl)).toHaveText('Dead');
  });

  await test.step('the GM party board shows Dead without a remove button', async () => {
    await go(gm, 'gm');
    await expect(card).toHaveCount(1);
    await expect(card).toContainText(/Dead/);
    await expect(card).toContainText('0 /');
    await expect(card.locator('[data-rmstatus="dead"]')).toHaveCount(0);
  });

  await test.step('the remote combat card shows Dead and offers no status to remove for it', async () => {
    await go(gm, 'combat');
    const key = await gm.evaluate(() => {
      const o = [...document.querySelectorAll('#view-combat [data-hsel] option')].find(x => (x.textContent ?? '').endsWith('(player phone)')); // the player's hunter as the GM reads it
      return o && (o as HTMLOptionElement).value;
    });
    expect(key, 'remote hunter offered in Add hunter').toBeTruthy();
    await addToCombat(gm, key!);
    const cid = await gm.evaluate(() => hunterApp.store.get().fight.rows.find((r: any) => r.holder && r.holder.kind === 'remote').id);
    await gm.locator(`#view-combat [data-pick="${cid}"]`).tap();
    const rcard = gm.locator(`#view-combat .cmb-card[data-cid="${cid}"]`);
    await expect(rcard.locator('.cmb-tag.lw')).toHaveText('Dead');
    await expect(rcard.locator('[data-rc="dead"]')).toHaveCount(0);
    await expect(lifeWord(pl)).toHaveText('Dead');
  });
});

test('Taking XP back removes the ability points of lost levels and never goes below 0 points', async ({ device }) => {
  const p = (await device('gm-xp')).page;
  await setupGoblinDenGM(p);
  const s0 = await sheetNumbers(p);

  await test.step('+500 then -500 XP returns level and points and keeps HP and mana within their maxima', async () => {
    await awardXp(p, 500);
    const s1 = await sheetNumbers(p);
    expect(s1.lv, 'level after +500 XP').toBeGreaterThan(s0.lv);
    await awardXp(p, -500);
    const s2 = await sheetNumbers(p);
    expect({ lv: s2.lv, ap: s2.ap }).toEqual({ lv: s0.lv, ap: s0.ap });
    expect(s2.hp.cur).toBeLessThanOrEqual(s2.hp.max);
    expect(s2.mana.cur).toBeLessThanOrEqual(s2.mana.max);
    for (let i = 0; i < 2; i++) { await awardXp(p, 500); await awardXp(p, -500); }
    expect((await sheetNumbers(p)).ap).toBe(s0.ap);
  });

  await test.step('losing levels with one unspent point left leaves 0 points', async () => {
    await awardXp(p, 500);
    const s1 = await sheetNumbers(p);
    for (let i = 0; i < s1.ap - 1; i++) await p.locator('#view-status .stat[data-k="str"] [data-dir="1"]').tap();
    await p.locator('#view-status [data-confirm]').first().tap();
    await expect.poll(async () => (await sheetNumbers(p)).ap).toBe(1);
    await awardXp(p, -500);
    expect((await sheetNumbers(p)).ap).toBe(0);
  });
});

test('A point put on a stat and taken off again before Confirm comes back, on the GM\'s phone and on a player\'s', async ({ device }) => {
  const stat = (p: Page) => p.locator('#view-status .stat[data-k="str"]');
  const read = async (p: Page) => ({ ap: (await sheetNumbers(p)).ap, str: (await activeHunter(p)).derived.stats.str });
  for (const who of ['gm', 'player'] as const) {
    await test.step(`on the ${who}'s phone`, async () => {
      const p = (await device(`${who}-undo`)).page;
      if (who === 'gm') await setupGoblinDenGM(p); else await onboardPlayer(p, 'Mira');
      await go(p, 'status');
      await p.evaluate(() => { const id = hunterApp.store.active().id; hunterApp.store.update((d: any) => { d.hunters.find((h: any) => h.id === id).bonusPoints += 3; }, 'test'); });
      const before = await read(p);
      expect(before.ap, 'points to spend').toBeGreaterThanOrEqual(3);
      await stat(p).locator('[data-dir="1"]').tap();
      await stat(p).locator('[data-dir="1"]').tap();
      await expect.poll(() => read(p)).toEqual({ ap: before.ap - 2, str: before.str + 2 });
      // a look at another tab confirms nothing: the points are still the player's to take back
      await go(p, 'dice');
      await go(p, 'status');
      await stat(p).locator('[data-dir="-1"]').tap();
      await expect.poll(() => read(p)).toEqual({ ap: before.ap - 1, str: before.str + 1 });
      await stat(p).locator('[data-dir="-1"]').tap();
      await expect.poll(() => read(p)).toEqual(before);
      await expect(p.locator('#view-status [data-confirm]')).toBeHidden();
    });
  }
});

// Brakk, the starter party's first hunter, has Control and Discipline at 10 and is E-rank: Accuracy and Will are
// eff(10) = 10 and a check of either is the rank bonus, +2. A status put on from the sheet is at the hunter's rank, E.
// Poisoned and Frightened each take 8 points at E (4 times the old -2, statuses.ts): eff(2) = 10 * 0.2 ^ 0.8 = 2.76,
// shown 2.8, and the check is floor((2.76 - 10) / 2) + 2 = -4 + 2 = -2.
test('Poisoned lowers Accuracy and the CTL check, Frightened lowers Will and the DIS check, and removing one gives them back', async ({ device }) => {
  const p = (await device('gm-poison')).page;
  await setupGoblinDenGM(p);

  await test.step('at the start Accuracy and Will are 10 and both checks +2', async () => {
    expect(await sheetCells(p)).toEqual({ aim: '10', will: '10', ctl: '+2', dis: '+2' });
  });

  await test.step('Frightened takes Will to 2.8 and the DIS check to -2', async () => {
    await addCondition(p, 'frightened');
    expect(await sheetCells(p)).toEqual({ aim: '10', will: '2.8', ctl: '+2', dis: '-2' });
    await p.locator('#view-status [data-chips] [data-cond-del="frightened"]').tap();
    await expect(p.locator('#view-status [data-chips] [data-chip="frightened"]')).toHaveCount(0);
    expect(await sheetCells(p)).toEqual({ aim: '10', will: '10', ctl: '+2', dis: '+2' });
  });

  await test.step('Poisoned takes Accuracy to 2.8 and the CTL check to -2', async () => {
    await addCondition(p, 'poisoned');
    expect(await sheetCells(p)).toEqual({ aim: '2.8', will: '10', ctl: '-2', dis: '+2' });
  });
});

// The GM's Venom takes 12 Control: Control -2 counts as 1, eff(1) = 10 * 0.1 ^ 0.8 = 1.58, shown 1.6, and the check is
// floor((1.58 - 10) / 2) + 2 = -5 + 2 = -3.
test('A GM\'s own Poisoned in the library, saved and reloaded, is the one the sheet applies', async ({ device }) => {
  const p = (await device('gm-poison-ov')).page;
  await setupGoblinDenGM(p);
  await p.evaluate(() => hunterApp.store.update((s: any) => {
    s.library.statuses = { poisoned: { label: 'Venom', desc: 'A GM\'s poison.', ops: [{ op: 'stat', key: 'ctl', amount: -12 }] } };
  }, 'test-setup'));
  await openApp(p);
  await dismissAll(p, 4);
  await addCondition(p, 'poisoned');
  await expect(p.locator('#view-status [data-chips] [data-chip="poisoned"]')).toHaveText(/^\s*Venom/);
  expect(await sheetCells(p)).toEqual({ aim: '1.6', will: '10', ctl: '-3', dis: '+2' });
});

test('GM Reset rules restores the rule numbers but keeps roll tables and the statuses in the Workshop', async ({ device }) => {
  const p = (await device('gm-reset')).page;
  await setupGoblinDenGM(p);
  const chipText = async (k: string) => (await p.locator(`#view-status [data-chips] [data-chip="${k}"] .c-info`).innerText()).trim();
  let before = { chk: 0, ember: '', pois: '' };

  await test.step('the GM sets fatigue to cost from 0, edits a roll table, forges a status and renames Poisoned, then a hunter wears both', async () => {
    await go(p, 'gm');
    await gmRulesAdvanced(p);
    await p.locator('#gm-r-text').fill('{"fatigue":{"penaltyAt":0}}');
    await p.locator('#gm-r-save').tap();
    await openSection(p, 'tables');
    await p.locator('#gm-t-sel').selectOption('whisper');
    await p.locator('#gm-t-list').fill('Check whisper row');
    await p.locator('#gm-t-save').tap();
    await go(p, 'workshop');
    await p.locator('#view-workshop [data-ws="status"] [data-new]').tap();
    await p.locator('[aria-modal="true"] [data-name]').first().fill('Ember Mark');
    await p.locator('[aria-modal="true"] [data-q="dis"]').first().tap();
    await p.locator('[aria-modal="true"] [data-apply]').first().tap();
    await p.locator('#view-workshop [data-ws="status"] .ws-built summary').tap();
    await p.locator('#view-workshop [data-ws="status"] li[data-id="poisoned"] [data-act="edit"]').tap();
    await p.locator('[aria-modal="true"] [data-name]').first().fill('Venom');
    await p.locator('[aria-modal="true"] [data-apply]').first().tap();
    await expect(p.locator('[aria-modal="true"]')).toHaveCount(0);
    await addCondition(p, 'ember-mark');
    await addCondition(p, 'poisoned');
    before = { chk: await strCheck(p), ember: await chipText('ember-mark'), pois: await chipText('poisoned') };
    expect(before.ember).toBe('Ember Mark');
    expect(before.pois).toBe('Venom');
  });

  await test.step('after Reset rules fatigue costs nothing at 0 again, and the table, the forged status and Venom stay', async () => {
    await go(p, 'gm');
    await openSection(p, 'rules');
    await p.locator('#gm-r-reset').tap();
    await confirmDanger(p);
    await go(p, 'status');
    expect(await chipText('ember-mark')).toBe('Ember Mark');
    expect(await chipText('poisoned')).toBe('Venom');
    expect(await strCheck(p)).toBe(before.chk + 2);
    await go(p, 'workshop');
    await expect(p.locator('#view-workshop [data-ws="status"] li', { hasText: 'Ember Mark' })).toHaveCount(1);
    await go(p, 'gm');
    await gmRulesAdvanced(p);
    await expect(p.locator('#gm-r-text')).not.toHaveValue(/penaltyAt/);
    await openSection(p, 'tables');
    await p.locator('#gm-t-sel').selectOption('urgent');
    await p.locator('#gm-t-sel').selectOption('whisper');
    await expect(p.locator('#gm-t-list')).toHaveValue(/Check whisper row/);
  });
});

test('a GM\'s round of 0 ticks is refused in the Rules editor: Save stays off and the fight keeps its 1000 ticks', async ({ device }) => {
  const p = (await device('gm-domain')).page;
  await setupGoblinDenGM(p);
  await go(p, 'gm');
  await gmRulesAdvanced(p);
  await p.locator('#gm-r-text').fill('{"fight":{"round":0}}');
  await expect(p.locator('#gm-r-text')).toHaveAttribute('aria-invalid', 'true');
  await expect(p.locator('#gm-r-save')).toBeDisabled();
  await p.locator('#gm-r-text').fill('{"fight":{"round":1200}}');
  await expect(p.locator('#gm-r-text')).toHaveAttribute('aria-invalid', 'false');
  await p.locator('#gm-r-save').tap();
  await expect.poll(() => p.evaluate(() => hunterApp.rules().fight.round as number)).toBe(1200);
});

// The words are refusalWords in src/core/overrides.ts, the one place a refused override is put into words.
test('the Rules editor names the bounds of a number out of its domain and why they are there', async ({ device }) => {
  const p = (await device('gm-domain-words')).page;
  await setupGoblinDenGM(p);
  await go(p, 'gm');
  await gmRulesAdvanced(p);
  await p.locator('#gm-r-text').fill('{"fight":{"round":0}}');
  await expect(p.locator('#gm-r-msg')).toHaveText(refusalWords(parseOverrides({ fight: { round: 0 } }).refused[0]!));
  await p.locator('#gm-r-text').fill('{"fight":{"bulkExp":0}}');
  await expect(p.locator('#gm-r-msg')).toHaveText(refusalWords(parseOverrides({ fight: { bulkExp: 0 } }).refused[0]!));
  await expect(p.locator('#gm-r-save')).toBeDisabled();
  await p.locator('#gm-r-text').fill('{"fight":{"bulkSlow":0.025}}');
  await expect(p.locator('#gm-r-msg')).toHaveText('Unknown rule: fight.bulkSlow');
  await expect(p.locator('#gm-r-save')).toBeDisabled();
  await p.locator('#gm-r-text').fill('{"fight":{"bulkFull":34,"bulkExp":1}}');
  await expect(p.locator('#gm-r-save')).toBeEnabled();
  await p.locator('#gm-r-save').tap();
  await expect.poll(() => p.evaluate(() => [hunterApp.rules().fight.bulkFull, hunterApp.rules().fight.bulkExp])).toEqual([34, 1]);
});

test('The skill maker starts the formula at the kind\'s recommendation, unmarked: a Shot is the quick share of 1d8 + phys, and the card says how it is used', async ({ device }) => {
  const p = (await device('skill-kind')).page;
  await setupGoblinDenGM(p);
  await statusTab(p, 'skills');
  const maker = p.locator('.skm-overlay [role=dialog]');
  await p.locator('#view-status [data-panel="skills"] [data-new]').tap();
  await maker.locator('#skm-name').fill('Twin Fang');
  // a new skill is a Strike: 1d8 + phys (ability-kinds.ts)
  await expect(maker.locator('[data-formula]')).toHaveValue('1d8 + phys');
  await maker.locator('[data-chips="kind"] [data-chip="shot"]').tap();
  // a quick action deals 0.7 of a standard one (RULES.fight.cost)
  await expect(maker.locator('[data-formula]')).toHaveValue('0.7 * (1d8 + phys)');
  await expect(maker.locator('[data-edited]')).toBeHidden();
  await maker.locator('[data-apply]').tap();
  await answerWindow(p, 'Skill acquired');
  await expect(p.locator('#view-status [data-skill]', { hasText: 'Twin Fang' })).toContainText('Shot (ranged), quick · On a foe, 12 tiles');
});

test('A missed daily shows one Penalized chip without a remove button and -2 on checks once', async ({ device }) => {
  const p = (await device('penalized')).page;
  await setupGoblinDenGM(p);
  await switchToPlayerMode(p);
  const check0 = await strCheck(p);
  // the rollover runs as soon as the save shows a day unchecked, updating calmly with no blocking modal
  await p.evaluate(() => hunterApp.store.update(() => { hunterApp.store.active().daily.lastCheckedKey = '2000-01-01'; }, 'test-setup'));
  await go(p, 'status');
  await expect(p.locator('.sys-overlay.show')).toHaveCount(0);
  await expect(p.locator('#view-status [data-return-notice]')).toBeVisible();
  await expect(p.locator('#view-status [data-chips] [data-chip="penalized"]')).toHaveCount(1);
  await expect(p.locator('#view-status [data-chips] [data-cond-del="penalized"]')).toHaveCount(0);
  expect(await strCheck(p)).toBe(check0 - 2);
  await go(p, 'dice');
  await expect(p.locator('#view-dice [data-check-note]')).toContainText('Penalty Zone: -2 to all checks.');
});

/** Every toast line the page shows from now on, in order (read off the page as the player sees it). */
async function recordToasts(p: Page): Promise<() => Promise<string[]>> {
  await p.evaluate(() => {
    const said: string[] = (window as any).__said = [];
    new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) if (n instanceof HTMLElement && n.matches('.toast')) said.push(n.querySelector('.t-msg')?.textContent ?? ''); })
      .observe(document.body, { childList: true, subtree: true });
  });
  return () => p.evaluate(() => [...(window as any).__said] as string[]);
}

test('the sheet says what a step did: fatigue is "critically high" once, as it crosses into disadvantage, and a fall to 0 HP says the hunter is dead', async ({ device }) => {
  const p = (await device('sheet-news')).page;
  await setupGoblinDenGM(p);
  await go(p, 'status');
  const said = await recordToasts(p), ft = p.locator('#view-status [data-bar="ft"] [data-cur]');
  const line = await p.evaluate(() => { const s = hunterApp.store, h = s.active(), max = hunterApp.api.hunter.sheet(h).sheet.fatigueMax, at = Math.ceil(max * 0.8) - 3; s.update(() => { s.active().fatigue = at; }, 'test-setup'); return at; });

  await test.step('a step of +5 past 80% of the capacity says so; another +5 while past, and -10 back under, say nothing more', async () => {
    await openFatigueAdjust(p);
    await p.locator('#view-status [data-ft="5"]').tap();
    await expect(ft).toHaveText(String(line + 5));
    await p.locator('#view-status [data-ft="5"]').tap();
    await expect(ft).toHaveText(String(line + 10));
    await p.locator('#view-status [data-ft="-10"]').tap();
    await expect(ft).toHaveText(String(line));
    expect((await said()).filter(t => /fatigue|collapsed/i.test(t))).toEqual(['Fatigue is critically high.']);
  });

  await test.step('at 0 HP the sheet says the hunter is dead, once, with the ways back', async () => {
    await hpTo0(p);
    await expect(lifeWord(p)).toHaveText('Dead');
    expect((await said()).filter(t => t.includes('You are dead'))).toEqual([DIED_WORDS]);
  });
});

test('A hunter at 0 HP is dead, a heal and a rest do not raise them, and the GM revives them at 1 HP from the board with every status gone', async ({ device }) => {
  const p = (await device('gm-dead')).page;
  await setupGoblinDenGM(p);
  await go(p, 'status');
  const panel = p.locator('#view-status [data-death]');

  await test.step('poisoned, then at 0 HP the hunter is Dead', async () => {
    await openAddStatus(p);
    await p.locator('#view-status [data-cond-sel]').selectOption('poisoned');
    await p.locator('#view-status [data-cond-add]').tap();
    await expect(p.locator('#view-status [data-chips] [data-chip="poisoned"]')).toHaveCount(1);
    await hpTo0(p);
    await expect(panel.locator('[data-life]')).toHaveText('Dead');
    await expect(p.locator('#view-status [data-chips] [data-chip="dead"]')).toHaveCount(1);
  });

  await test.step('healing 5 leaves the hunter dead at 0 HP, and a rest is refused with the ways back', async () => {
    const said = await recordToasts(p);
    await openHpAdjust(p);
    await p.locator('#view-status [data-hp="5"]').first().tap();
    await p.locator('#view-status [data-rest]').tap();
    await expect.poll(said).toContain(restRefusalWords(RULES).cannot);
    await expect(p.locator('#view-status [data-bar="hp"] [data-cur]')).toHaveText('0');
    await expect(panel.locator('[data-life]')).toHaveText('Dead');
    await expect(p.locator('#view-status [data-rests-left]')).toHaveText(`Rests left this gate: ${RULES.rest.perGate} of ${RULES.rest.perGate}.`);
  });

  await test.step('the GM board shows Dead with a Revive button, and Revive brings the hunter up at 1 HP with no status left', async () => {
    const name = (await activeHunter(p)).name;
    await go(p, 'gm');
    const card = p.locator('#gm-board .gm-card:not(.remote)', { hasText: name });
    await expect(card).toContainText('Dead');
    const sheet = await inspectHunter(p, name);
    await sheet.locator('[data-grevive]').tap();
    await expect(sheet.locator('[data-grevive]')).toHaveCount(0);
    await go(p, 'status');
    await expect(panel).toBeHidden();
    await expect(p.locator('#view-status [data-bar="hp"] [data-cur]')).toHaveText('1');
    await expect(p.locator('#view-status [data-chips] [data-chip="poisoned"]')).toHaveCount(0);
  });
});

test('A collapsed hunter stays Exhausted when fatigue drops by hand; a rest takes most of the fatigue off and lifts it, twice a gate', async ({ device }) => {
  const p = (await device('collapsed')).page;
  await setupGoblinDenGM(p);
  await switchToPlayerMode(p);
  await go(p, 'status');
  const exhausted = p.locator('#view-status [data-chips] [data-chip="exhausted"]');
  const fatigue = p.locator('#view-status [data-bar="ft"] [data-cur]');
  const left = p.locator('#view-status [data-rests-left]'), n = RULES.rest.perGate;

  // Brakk's Vitality is 18 and Iron Skin's 2, so 20: x(20) = 7.41 and the fatigue capacity is 100 + 50 * 7.41 / 47.41
  // = 107.8, 108 (`fatigueBase` 100, `fatigueCap` 50, `half` 40). Collapse is at 100 percent of it (`collapseAt`).
  await test.step('fatigue full, at the capacity of 108, collapses the hunter: Exhausted, with no remove button', async () => {
    await openFatigueAdjust(p);
    await p.locator('#view-status [data-ft="full"]').tap();
    await expect(fatigue).toHaveText('108');
    await expect(p.locator('#view-status [data-bar="ft"] [data-maxtxt]')).toHaveText('108');
    await expect(exhausted).toHaveCount(1);
    await expect(p.locator('#view-status [data-cond-del="exhausted"]')).toHaveCount(0);
    await expect(left).toHaveText(`Rests left this gate: ${n} of ${n}.`);
  });

  await test.step('fatigue down 10 by hand, and Exhausted stays', async () => {
    await p.locator('#view-status [data-ft="-10"]').tap();
    await expect(fatigue).toHaveText('98');
    await expect(exhausted).toHaveCount(1);
  });

  // "exhausted will largely clear" (the owner, Nov 22): a rest takes `RULES.rest.fatigue` of the 98 held off, rounded up
  await test.step('a rest takes its share of the fatigue off and ends the collapse', async () => {
    await p.locator('#view-status [data-rest]').tap();
    await expect(fatigue).toHaveText(String(98 - Math.ceil(98 * RULES.rest.fatigue)));
    await expect(exhausted).toHaveCount(0);
    await expect(left).toHaveText(`Rests left this gate: ${n - 1} of ${n}.`);
  });

  await test.step('the rests a gate spent, the next rest is refused with the words that say why', async () => {
    const said = await recordToasts(p);
    for (let i = 1; i < n; i++) await p.locator('#view-status [data-rest]').tap();
    await expect(left).toHaveText(`Rests left this gate: 0 of ${n}.`);
    await p.locator('#view-status [data-rest]').tap();
    await expect.poll(said).toContain(restRefusalWords(RULES).spent);
    await expect(left).toHaveText(`Rests left this gate: 0 of ${n}.`);
  });
});

/** Opens the named condition's chip on the sheet and answers what its detail says. */
async function chipCard(p: Page, key: string): Promise<string> {
  await statusTab(p, 'live');
  const info = p.locator(`#view-status [data-chips] [data-chip="${key}"] [data-dt-key]`);
  if ((await info.getAttribute('aria-expanded')) !== 'true') await info.tap();
  const detail = p.locator('#view-status [data-chips] .dt');
  await expect(detail).toBeVisible();
  return detail.innerText();
}

test('An item of a higher rarity applies a stronger status than a common one', async ({ device }) => {
  const p = (await device('flasks')).page;
  await onboardPlayer(p, 'Kai Test');
  await dismissAll(p);
  await p.evaluate(() => {
    const id = hunterApp.store.active().id, burn = [{ op: 'applyStatus', key: 'burning', def: hunterApp.rules().conditions.burning, duration: 3000 }];
    const flask = (name: string, rar: string) => ({ kind: 'adhoc', qty: 1, item: { name, rar, type: 'consumable', slot: null, dice: '', bonus: {}, desc: '', armor: 0, resist: 0, effects: burn } });
    hunterApp.api.inventory.addItem(id, flask('Ember Flask', 'common'));
    hunterApp.api.inventory.addItem(id, flask('Inferno Flask', 'epic'));
  });
  const card = (name: string) => p.locator('#view-status [data-panel="inventory"] .inv-card', { hasText: name });

  // Burning by rank is 1d6, 2d6, 3d8, 4d10, 5d12, 7d12 (statuses.ts); common is the first tier, epic the fourth
  await test.step('the common flask\'s detail says its Burning deals 1d6, the epic one\'s 4d10', async () => {
    await statusTab(p, 'gear');
    await card('Ember Flask').locator('.i-name').tap();
    await expect(card('Ember Flask').locator('.dt')).toContainText('Applies Burning (3 rounds): 1d6 arcane damage a round');
    await card('Inferno Flask').locator('.i-name').tap();
    await expect(card('Inferno Flask').locator('.dt')).toContainText('Applies Burning (3 rounds): 4d10 arcane damage a round');
    await expect(card('Ember Flask').locator('.dt'), 'one detail open at a time in a list').toHaveCount(0);
  });

  await test.step('using the common flask burns the hunter for 1d6 a round', async () => {
    await statusTab(p, 'gear');
    await card('Ember Flask').locator('[data-use]').tap();
    expect(await chipCard(p, 'burning')).toContain('1d6 arcane damage a round');
  });

  await test.step('using the epic flask on top makes it 4d10, still one Burning chip', async () => {
    await statusTab(p, 'gear');
    await card('Inferno Flask').locator('[data-use]').tap();
    expect(await chipCard(p, 'burning')).toContain('4d10 arcane damage a round');
    await expect(p.locator('#view-status [data-chips] [data-chip="burning"]')).toHaveCount(1);
  });
});

test('Worn and used items do what their effects say: a rare potion heals its rare amount, a tonic a quarter of max HP, a ring its Strength', async ({ device }) => {
  const p = (await device('tiers')).page;
  await onboardPlayer(p, 'Kai Test');
  await dismissAll(p);
  const n = (value: number) => ({ kind: 'number', value });
  await p.evaluate(gs => {
    const id = hunterApp.store.active().id;
    for (const g of gs) hunterApp.api.inventory.addItem(id, g);
  }, [
    adhoc({ name: 'Rank Draught', rar: 'rare', type: 'consumable', effects: [{ op: 'heal', amount: [1, 2, 3, 4, 5, 6].map(n), when: 'use' }] }),
    adhoc({ name: 'Quarter Tonic', rar: 'common', type: 'consumable', effects: [{ op: 'heal', amount: { kind: 'binary', op: '*', left: n(0.25), right: { kind: 'sheet', whose: 'user', key: 'hpMax' } }, when: 'use' }] }),
    adhoc({ name: 'Rank Ring', rar: 'epic', type: 'accessory', slot: 'ring1', bonus: { str: 2 } }),
  ]);
  const card = (name: string) => p.locator('#view-status [data-panel="inventory"] .inv-card', { hasText: name });
  const now = () => p.evaluate(() => { const x = hunterApp.api.hunter.sheet(hunterApp.store.active()); return { hp: x.hp as number, hpMax: x.sheet.hpMax as number, str: x.stats.str as number }; });
  await go(p, 'status');
  await openHpAdjust(p);
  for (let i = 0; i < 3; i++) await p.locator('#view-status [data-hp="-5"]').first().tap();
  const start = await now();
  expect(start.hp).toBe(start.hpMax - 15);

  await test.step('the rare draught heals 3, the third of its six numbers', async () => {
    await statusTab(p, 'gear');
    await card('Rank Draught').locator('[data-use]').tap();
    await expect.poll(async () => (await now()).hp).toBe(start.hp + 3);
  });

  await test.step('the tonic heals a quarter of max HP', async () => {
    await card('Quarter Tonic').locator('[data-use]').tap();
    await expect.poll(async () => (await now()).hp).toBe(start.hp + 3 + Math.round(start.hpMax / 4));
  });

  await test.step('wearing the ring adds its 2 Strength', async () => {
    await card('Rank Ring').locator('[data-equip]').tap();
    await expect.poll(async () => (await now()).str).toBe(start.str + 2);
  });
});

test('Editing a library item in the item maker shows a row for each of its six effects, and saving it keeps them', async ({ device }) => {
  const p = (await device('gm-forge-keep')).page;
  await setupGoblinDenGM(p);
  const dice = (count: number, sides: number) => ({ kind: 'dice', count, sides }), n = (value: number) => ({ kind: 'number', value });
  const effects = [
    { op: 'heal', amount: [1, 2, 3, 4, 5, 6].map(c => dice(c, 4)), when: 'use' }, { op: 'damage', type: 'arcane', amount: n(10), when: 'use' },
    { op: 'mana', amount: n(5), when: 'use' }, { op: 'fatigue', amount: n(-10), when: 'use' }, { op: 'cureStatus', key: 'poisoned' }, { op: 'note', text: 'Smells of ash' },
  ];
  const vial = await addLibraryItem(p, { name: 'Ash Vial', rar: 'rare', type: 'consumable', slot: null, dice: '', bonus: {}, value: 70, desc: '', weight: 0, armor: 0, resist: 0, effects });
  const stored = () => p.evaluate(id => hunterApp.store.get().library.items[id], vial);
  const before = await stored();
  expect(before.effects).toHaveLength(6);

  await workshopTab(p, 'item');
  await p.locator(`#view-workshop [data-ws="item"] li[data-id="${vial}"] [data-act="edit"]`).tap();
  const win = p.locator('[aria-modal="true"]', { hasText: 'Edit item' });
  await expect(win).toBeVisible();
  await expect(win.locator('.mk-fx')).toHaveCount(6);
  await expect(win.locator('.mk-keep')).toHaveCount(0);
  await win.locator('[data-apply]').tap();
  await expect(win).toHaveCount(0);
  expect((await stored()).effects).toEqual(before.effects);
});

test('A GM\'s edit of Burning to a flat 1d4 is flat at every rank in the rules reference, and a status of the GM\'s own is listed beside it', async ({ device }) => {
  const p = (await device('gm-flat')).page;
  await setupGoblinDenGM(p);
  const d = p.locator('.fg-overlay [role=dialog]');
  await go(p, 'workshop');
  await test.step('the GM edits the built-in Burning: one row of 1d4, by no rank', async () => {
    await p.locator('#view-workshop [data-ws="status"] .ws-built summary').tap();
    await p.locator('#view-workshop [data-ws="status"] .ws-built li', { hasText: 'Burning' }).locator('[data-act="edit"]').tap();
    await expect(d.locator('[data-row="0"] [data-mode="rank"]')).toHaveAttribute('aria-pressed', 'true');
    await d.locator('[data-row="0"] [data-mode="flat"]').tap();
    await d.locator('[data-row="0"] [data-f="q"]').fill('1d4');
    await d.locator('[data-apply]').tap();
    await expect(d).toHaveCount(0);
  });
  await test.step('the GM makes Ember Mark: 1d6 arcane a round', async () => {
    await p.locator('#view-workshop [data-ws="status"] [data-new]').tap();
    await d.locator('[data-name]').fill('Ember Mark');
    await d.locator('[data-quick] [data-q="d6"]').tap();
    await d.locator('[data-apply]').tap();
    await expect(d).toHaveCount(0);
  });
  await test.step('the rules reference lists Burning at 1d4 with no rank and Ember Mark at 1d6', async () => {
    await go(p, 'rules');
    const burning = p.locator('#rr-conditions tr', { hasText: 'Burning' });
    await expect(burning).toContainText('1d4 arcane damage a round');
    await expect(burning).not.toContainText('by rank');
    await expect(p.locator('#rr-conditions tr', { hasText: 'Ember Mark' })).toContainText('1d6 arcane damage a round');
  });
});

test('The rules reference shows a scaled status\'s six values, E to S', async ({ device }) => {
  const p = (await device('rules-ref')).page;
  await onboardPlayer(p, 'Kai Test');
  await dismissAll(p);
  await go(p, 'rules');
  await p.locator('#rr-conditions > summary').tap();
  const row = p.locator('#view-rules tr', { hasText: 'Burning' }).first();
  await row.scrollIntoViewIfNeeded();
  await expect(row).toContainText('1d6 / 2d6 / 3d8 / 4d10 / 5d12 / 7d12 arcane damage a round, by rank E to S');
});

test('the rules reference says a timed status is paid at the start of its bearer\'s turn and ends when its rounds have passed, as the fight counts it', async ({ device }) => {
  const p = (await device('rules-timing')).page;
  await onboardPlayer(p, 'Kai Test');
  await dismissAll(p);
  await go(p, 'rules');
  await expect(p.locator('#view-rules')).toContainText('per-round effects apply at the start of the affected target\'s turn');
  await expect(p.locator('#view-rules')).toContainText('the status ends once its rounds run out');
  await expect(p.locator('#view-rules')).not.toContainText('count down at the end');
});

test('a player\'s rules page opens with How checks work and has no GM quick card, and the 0 HP line says dead', async ({ device }) => {
  const p = (await device('rules-player')).page;
  await onboardPlayer(p, 'Kai Test');
  await dismissAll(p);
  await go(p, 'rules');
  await expect(p.locator('#view-rules [data-rr-changed]')).toBeHidden();
  await expect(p.locator('#view-rules [data-rr-mark]')).toHaveCount(0);
  await expect(p.locator('#view-rules .rr-sec').first()).toContainText('How checks work');
  await expect(p.locator('#rr-cheat')).toHaveCount(0);
  await test.step('the stat line and the worked example state the same bonus for a score of 14, once', async () => {
    await p.locator('#rr-checks > summary').tap();
    const checks = await p.locator('#rr-checks').innerText();
    expect(checks).toContain(statBonusLine(RULES));
    expect(checks.split('effective points are close to')).toHaveLength(2);
    expect(checks).toMatch(/Strength 14 \([\d.]+ effective points above 10, for a \+1 stat bonus\)/);
    expect(checks).toContain('adds +1.');
    expect(checks).not.toContain('adds about 2');
  });
  await test.step('a natural 1 names the coin, and only Confirm locks points', async () => {
    await expect(p.locator('#rr-checks')).toContainText(naturalLines()[1]!);
    await expect(p.locator('#view-rules')).toContainText(pointsLine());
    await expect(p.locator('#view-rules')).not.toContainText('or leave the Status view, to lock it in');
  });
  await expect(p.locator('#view-rules')).toContainText('At 0 HP, a hunter is dead.');
  await expect(p.locator('#view-rules')).toContainText(deathLine(RULES));
  await expect(p.locator('#view-rules')).not.toContainText('death save');
  await expect(p.locator('#view-rules')).not.toContainText('Unconscious');
  await test.step('the Gates, Rank table, and Daily sections match live XP, break days, and streak-only daily points', async () => {
    await expect(p.locator('#rr-leveling')).toContainText(dailyPointsLine(RULES));
    await expect(p.locator('#rr-daily')).toContainText(dailyRewardsLine(RULES));
    await expect(p.locator('#rr-daily')).not.toContainText('0 ability point');
    await expect(p.locator('#rr-gates')).toContainText(gateBreakLine(RULES));
    const rankRows = p.locator('#rr-ranktable tbody tr');
    await expect(rankRows).toHaveCount(RANKS.length);
    for (let i = 0; i < RANKS.length; i++) {
      await expect(rankRows.nth(i).locator('th')).toHaveText(RANKS[i]!);
      await expect(rankRows.nth(i).locator('td').nth(1)).toHaveText(RULES.rankTable[RANKS[i]!].xp.toLocaleString('en-US'));
      await expect(rankRows.nth(i).locator('td').last()).toHaveText(String(RULES.rankTable[RANKS[i]!].breakDays));
    }
    for (const line of soloLines(RULES)) await expect(p.locator('#rr-gates')).toContainText(line);
  });
  await test.step('the Armor and Shadows sections agree with the live labels and extraction rules', async () => {
    await expect(p.locator('#rr-armor')).toContainText(penetrationLine(RULES));
    await expect(p.locator('#rr-armor')).not.toContainText('Lethality');
    await expect(p.locator('#rr-armor')).not.toContainText('Unravel');
    for (const line of shadowLines(RULES)) await expect(p.locator('#rr-shadows')).toContainText(line);
    await expect(p.locator('#rr-shadows')).not.toContainText('Necromancer (Necromancer)');
  });
});

test('a GM\'s rules page opens with the GM quick card', async ({ device }) => {
  const p = (await device('rules-gm')).page;
  await setupGoblinDenGM(p);
  await go(p, 'rules');
  await expect(p.locator('#view-rules .rr-sec').first()).toContainText('GM quick card');
});

test('the rules reference explains the eight stats, Armor and Resist, and the turn order by speed', async ({ device }) => {
  const p = (await device('rules-stats')).page;
  await onboardPlayer(p, 'Kai Test');
  await dismissAll(p);
  await go(p, 'rules');
  const stats = p.locator('#rr-stats tbody tr');
  await expect(stats).toHaveCount(8);
  await expect(stats.first()).toContainText('Strength');
  // dealt = damage * 100 / (100 + defence) (RULES.fight.armorK); the heavy kit's 60 armor takes 38% off
  await expect(p.locator('#rr-armor')).toContainText('60 armor cuts damage by 38%');
  await expect(p.locator('#rr-combat')).toContainText('Turn order uses speed');
});

test('a hunter who falls in a fight is Dead on the GM\'s card, which offers Revive, and the Revive stands it up at 1 HP', async ({ device }) => {
  const p = (await device('gm-dead-card')).page;
  await setupGoblinDenGM(p);
  const hid = await p.evaluate(() => hunterApp.store.active().id);
  const cid = async () => p.evaluate(id => hunterApp.store.get().fight.rows.find((r: any) => r.holder && r.holder.hunterId === id).id, hid);

  await test.step('the GM runs a fight with the hunter, who falls to 0 HP and is dead', async () => {
    await combatReady(p);
    await p.locator(`#view-combat [data-pick="${await cid()}"]`).tap();
    await p.locator(`#view-combat .cmb-card[data-cid="${await cid()}"] [data-defeat]`).tap();
    await expect.poll(async () => (await activeHunter(p)).life.at).toBe('dead');
  });

  await test.step('the hunter\'s card reads Dead and offers Revive, which stands it up at 1 HP', async () => {
    const card = p.locator(`#view-combat .cmb-card[data-cid="${await cid()}"]`);
    await expect(card.locator('.cmb-tag.lw')).toHaveText('Dead');
    await expect(card.locator('[data-dsave], [data-stabilize]')).toHaveCount(0);
    await card.locator('[data-revive]').tap();
    await expect.poll(async () => (await activeHunter(p)).life).toEqual({ at: 'up', hp: 1 });
  });
});

test('a player in a room at 0 HP reads Dead on their HUD in the GM\'s fight, with the ways back and nothing to roll', async ({ device }) => {
  const gm = (await device('gm-room-dead')).page, pl = (await device('player-room-dead')).page;

  await test.step('the player joins the room and drops to 0 HP', async () => {
    await setupGoblinDenGM(gm);
    const code = await createRoom(gm);
    await onboardPlayer(pl, 'Kai Test', code);
    await expect.poll(() => pl.evaluate(() => hunterApp.api.sync.room())).toBe(code);
    await dismissAll(pl, 4);
    await go(pl, 'status');
    await hpTo0(pl);
  });

  await test.step('the GM puts the player in a fight and the player\'s HUD reads Dead', async () => {
    await go(gm, 'gm');
    await expect(gm.locator('#gm-board .gm-card.remote', { hasText: 'Kai Test' })).toHaveCount(1);
    // the row joins with the life of the sheet the GM's phone has read, and from then on the row's life is the sheet's
    await expect.poll(() => gm.evaluate(() => (hunterApp.api.sync.remoteSheets() as any[]).find(r => r.data.name === 'Kai Test')?.data.life.at)).toBe('dead');
    await go(gm, 'combat');
    await expect(gm.locator('#view-combat [data-hsel] option', { hasText: 'Kai Test' })).toHaveCount(1);
    const key = await gm.evaluate(() => {
      const o = [...document.querySelectorAll('#view-combat [data-hsel] option')].find(x => (x.textContent ?? '').endsWith('(player phone)')); // the player's hunter as the GM reads it
      return o && (o as HTMLOptionElement).value;
    });
    await addToCombat(gm, key!);
    const own = await gm.evaluate(() => hunterApp.store.active().id);
    await addToCombat(gm, own);
    await gm.locator('#view-combat [data-qline]').fill('Cave Rat, E, brute');
    await gm.locator('#view-combat [data-qadd]').tap();
    await gm.locator('#view-combat [data-start]').tap();
    await dismissAll(gm, 3);
    await go(pl, 'combat');
    const row = pl.locator('#view-combat .tb-death');
    await expect(row.locator('b')).toHaveText('Dead');
    await expect(row).toContainText('The GM\'s Revive brings you back during a fight.');
    await expect(row.locator('button')).toHaveCount(0);
  });
});

test('each control on the sheet and the one that undoes it leave the hunter as it was, on the GM\'s phone and on a player\'s', async ({ device }) => {
  const hunter = (p: Page) => p.evaluate(() => JSON.parse(JSON.stringify(hunterApp.store.active())));
  for (const who of ['gm', 'player'] as const) {
    await test.step(`on the ${who}'s phone`, async () => {
      const p = (await device(`${who}-roundtrip`)).page;
      if (who === 'gm') await setupGoblinDenGM(p); else await onboardPlayer(p, 'Mira');
      await go(p, 'status');
      await p.evaluate(g => hunterApp.api.inventory.addItem(hunterApp.store.active().id, g), adhoc({ name: 'Test Ring', rar: 'rare', type: 'accessory', slot: 'ring1', bonus: { str: 1 } }));
      const before = await hunter(p);

      await statusTab(p, 'gear');
      await p.locator('#view-status [aria-label="Equip Test Ring"]').tap();
      await expect(p.locator('#view-status [data-panel="equipment"] [aria-label="Unequip Test Ring"]')).toBeVisible();
      await p.locator('#view-status [data-panel="equipment"] [aria-label="Unequip Test Ring"]').tap();
      await expect.poll(() => hunter(p), 'equip, then unequip').toEqual(before);

      await statusTab(p, 'live');
      await openAddStatus(p);
      await p.locator('#view-status [data-cond-sel]').selectOption({ label: 'Hasted' });
      await p.locator('#view-status [data-cond-add]').tap();
      await p.locator('#view-status [aria-label="Remove status Hasted"]').tap();
      await expect.poll(() => hunter(p), 'a status put on, then taken off').toEqual(before);

      if (who === 'gm') {
        await statusTab(p, 'build');
        await p.locator('#view-status [data-seedwrap] summary').tap();
        const grant = p.locator('#view-status [data-grant-title]').first(), name = (await grant.getAttribute('aria-label'))!.replace(/^Grant title /, '');
        await grant.tap();
        const delTitle = p.locator(`#view-status [aria-label="Delete title ${name}"]`);
        await expect(delTitle).toBeHidden();
        await enableEditMode(p, p.locator('#view-status [data-panel="titles"]'));
        await delTitle.tap();
        await answerWindow(p, 'Delete title?', 'Delete');
        // but for what the System remembers: the title given stays a fact of the chronicle (notes-1-feats.md 1.5)
        await expect.poll(async () => ({ ...await hunter(p), chronicle: before.chronicle }), 'a title granted, then deleted').toEqual(before);
        const given = await hunter(p);
        expect(given.chronicle.facts.map((f: { kind: string; name?: string }) => [f.kind, f.name])).toEqual([...before.chronicle.facts.map((f: { kind: string; name?: string }) => [f.kind, f.name]), ['title', name]]);
      }
    });
  }
});

test('removing a worn amulet that raised max HP brings HP down to the new maximum, as taking it off does', async ({ device }) => {
  const p = (await device('gm-amulet')).page;
  await setupGoblinDenGM(p);
  await go(p, 'status');
  const id = await p.evaluate(g => {
    const A = hunterApp.api, hid = hunterApp.store.active().id;
    const it = A.inventory.addItem(hid, g);
    A.inventory.equip(hid, it.id); A.hunter.heal(hid, 999);
    return it.id as string;
  }, adhoc({ name: 'Vital Amulet', rar: 'rare', type: 'accessory', slot: 'neck', bonus: { hpMax: 20 } }));
  const hp = () => p.evaluate(() => { const h = hunterApp.store.active(); return { stored: h.life.hp, max: hunterApp.api.hunter.sheet(h).sheet.hpMax }; });
  const worn = await hp();
  await statusTab(p, 'gear');
  const inv = p.locator('#view-status [data-panel="inventory"]');
  await expect(inv.locator('button[data-edit-mode]')).toHaveCount(0);
  await inv.locator('[data-bag-eq-tog]').tap();
  const card = inv.locator(`[data-item="${id}"]`);
  await expect(card.locator('[data-del]')).toHaveCount(0);
  await bagAct(p, card, 'del');
  await answerWindow(p, 'Remove item?', 'Remove');
  await expect.poll(hp).toEqual({ stored: worn.max - 20, max: worn.max - 20 });
});

test('Status Live folds HP, Mana and Fatigue steppers behind Adjust, tucks Add status behind + Status, and opens bar breakdowns without repeating them in Combat stats', async ({ device }) => {
  const p = (await device('hp-toggle')).page;
  await onboardPlayer(p, 'Sora Toggle');
  await dismissAll(p, 4);
  await go(p, 'status');

  await test.step('HP, Mana, and Fatigue Adjust toggles open and close with Escape', async () => {
    const hpTog = p.locator('#view-status [data-hp-toggle]'), hpBox = p.locator('#view-status [data-hp-adjust]');
    await expect(hpTog).toHaveAttribute('aria-expanded', 'false');
    await expect(hpTog).toHaveAttribute('aria-controls', 'hp-adjust-box');
    await expect(hpBox).toBeHidden();
    await expect(p.locator('#view-status [data-hp="-5"]')).toBeHidden();
    await hpTog.tap();
    await expect(hpTog).toHaveAttribute('aria-expanded', 'true');
    await expect(hpBox).toBeVisible();
    await expect(p.locator('#view-status [data-hpamt]')).toBeFocused();
    await p.keyboard.press('Escape');
    await expect(hpBox).toBeHidden();
    await expect(hpTog).toHaveAttribute('aria-expanded', 'false');
    await expect(hpTog).toBeFocused();

    const mTog = p.locator('#view-status [data-mana-toggle]'), mBox = p.locator('#view-status [data-mana-adjust]');
    await expect(mTog).toHaveAttribute('aria-expanded', 'false');
    await expect(mBox).toBeHidden();
    await openManaAdjust(p);
    await expect(p.locator('#view-status [data-mana="-5"]')).toBeVisible();
    await expect(mBox.locator('[data-va-amt="mana"]')).toBeFocused();
    await expect(mBox.locator('[data-va-main="mana"]')).toHaveText('Spend');
    await expect(mBox.locator('[data-va-alt="mana"]')).toHaveText('Restore');
    const manaBefore = await p.evaluate(() => hunterApp.api.hunter.sheet(hunterApp.store.active()).mana as number);
    await mBox.locator('[data-va-amt="mana"]').fill('4');
    await mBox.locator('[data-va-main="mana"]').tap();
    expect(await p.evaluate(() => hunterApp.api.hunter.sheet(hunterApp.store.active()).mana)).toBe(manaBefore - 4);
    await expect(mBox.locator('[data-va-msg="mana"]')).toContainText(`Spent 4 mana (entered 4). Current mana: ${manaBefore - 4}.`);
    await mBox.locator('[data-va-amt="mana"]').fill('+2');
    await p.keyboard.press('Enter');
    expect(await p.evaluate(() => hunterApp.api.hunter.sheet(hunterApp.store.active()).mana)).toBe(manaBefore - 2);
    await p.keyboard.press('Escape');
    await expect(mBox).toBeHidden();
    await expect(mTog).toBeFocused();

    const ftTog = p.locator('#view-status [data-ft-toggle]'), ftBox = p.locator('#view-status [data-ft-adjust]');
    await expect(ftTog).toHaveAttribute('aria-expanded', 'false');
    await expect(ftBox).toBeHidden();
    await openFatigueAdjust(p);
    await expect(p.locator('#view-status [data-ft="full"]')).toBeVisible();
    await expect(p.locator('#view-status [data-ft="none"]')).toHaveText('Clear');
    await expect(ftBox.locator('[data-va-amt="ft"]')).toBeFocused();
    await expect(ftBox.locator('[data-va-main="ft"]')).toHaveText('Add');
    await expect(ftBox.locator('[data-va-alt="ft"]')).toHaveText('Clear');
    await ftBox.locator('[data-va-amt="ft"]').fill('12');
    await ftBox.locator('[data-va-main="ft"]').tap();
    expect(await p.evaluate(() => hunterApp.store.active().fatigue)).toBe(12);
    await ftBox.locator('[data-va-amt="ft"]').fill('-5');
    await p.keyboard.press('Enter');
    expect(await p.evaluate(() => hunterApp.store.active().fatigue)).toBe(7);
    await p.locator('#view-status [data-ft="none"]').tap();
    expect(await p.evaluate(() => hunterApp.store.active().fatigue)).toBe(0);
    await p.keyboard.press('Escape');
    await expect(ftBox).toBeHidden();
    await expect(ftTog).toBeFocused();
  });

  await test.step('+ Status reveals the status picker, closes on Escape, and folds back after adding a status', async () => {
    const tog = p.locator('#view-status [data-cond-toggle]'), box = p.locator('#view-status [data-cond-box]');
    await expect(tog).toHaveAttribute('aria-expanded', 'false');
    await expect(box).toBeHidden();
    await tog.tap();
    await expect(box).toBeVisible();
    await expect(p.locator('#view-status [data-cond-sel]')).toBeFocused();
    await p.keyboard.press('Escape');
    await expect(box).toBeHidden();
    await expect(tog).toBeFocused();

    await tog.tap();
    await p.locator('#view-status [data-cond-sel]').selectOption('poisoned');
    await p.locator('#view-status [data-cond-add]').tap();
    await expect(p.locator('#view-status [data-chips] [data-chip="poisoned"]')).toHaveCount(1);
    await expect(box).toBeHidden();
    await expect(tog).toHaveAttribute('aria-expanded', 'false');
    await expect(tog).toBeFocused();
  });

  await test.step('Mana and Fatigue bars open their breakdowns, Close restores focus, Escape closes one layer at a time, and steppers sit directly under the bar', async () => {
    await expect(p.locator('#view-status [data-dv-k="manaMax"]')).toHaveCount(0);
    await expect(p.locator('#view-status [data-dv-k="fatigueMax"]')).toHaveCount(0);
    await expect(p.locator('#view-status [data-cb]')).toHaveCount(0);

    const manaInfo = p.locator('#view-status [data-bar-info="manaMax"]');
    await manaInfo.tap();
    const dt = p.locator('#view-status [data-bar="mana"] [data-dt-panel="sheet-bars"]');
    await expect(dt).toBeVisible();
    await expect(dt).toContainText('Max mana');
    await expect(dt).toContainText('Base');

    // Open Mana Adjust while breakdown is open: steppers sit directly under the bar above the breakdown,
    // and Escape inside Adjust closes only Adjust (leaving the breakdown open until a second Escape).
    await openManaAdjust(p);
    const mBox = p.locator('#view-status [data-mana-adjust]');
    const orderOk = await p.evaluate(() => {
      const adj = document.querySelector('#view-status [data-mana-adjust]')!.getBoundingClientRect();
      const det = document.querySelector('#view-status [data-bar="mana"] [data-dt-panel="sheet-bars"]')!.getBoundingClientRect();
      return adj.bottom <= det.top + 2;
    });
    expect(orderOk, 'steppers sit directly under the bar above the breakdown').toBe(true);
    await p.keyboard.press('Escape');
    await expect(mBox).toBeHidden();
    await expect(p.locator('#view-status [data-mana-toggle]')).toBeFocused();
    await expect(dt).toBeVisible();
    await dt.locator('[data-dt-close="sheet-bars"]').tap();
    await expect(dt).toHaveCount(0);
    await expect(manaInfo).toBeFocused();

    await p.locator('#view-status [data-bar-info="fatigueMax"]').tap();
    const ftDt = p.locator('#view-status [data-bar="ft"] [data-dt-panel="sheet-bars"]');
    await expect(ftDt).toBeVisible();
    await expect(ftDt).toContainText('Fatigue capacity');
    await expect(ftDt).toContainText('Base');
    await p.keyboard.press('Escape');
    await expect(ftDt).toHaveCount(0);
  });
});

test('Sheet Build folds GM Edit hunter and Available titles by default, and Bag Items hides equipped gear behind Show equipped (N)', async ({ device }) => {
  const p = (await device('d19-folds')).page;
  await setupGoblinDenGM(p);
  await p.evaluate(gs => {
    const id = hunterApp.store.active().id;
    for (const g of gs) hunterApp.api.inventory.addItem(id, g);
  }, [
    adhoc({ name: 'Frostblade', rar: 'rare', type: 'weapon', slot: 'weapon', dice: '1d8' }),
    adhoc({ name: 'Camp Ration', rar: 'common', type: 'consumable' }),
  ]);

  await test.step('Sheet Build folds GM Edit hunter and Available titles until tapped, and Find auto-opens GM Edit hunter', async () => {
    await statusTab(p, 'build');
    const rawFold = p.locator('#view-status [data-raw-fold]');
    const seedFold = p.locator('#view-status [data-seedwrap]');
    await expect(rawFold).not.toHaveAttribute('open', '');
    await expect(p.locator('#view-status [data-raw="level"]')).toBeHidden();
    await expect(seedFold).not.toHaveAttribute('open', '');
    await expect(seedFold.locator('[data-seed-summary]')).toHaveText(/^Available titles \(\d+\)$/);
    await expect(seedFold.locator('[data-grant-title]').first()).toBeHidden();

    await seedFold.locator('summary').tap();
    await expect(seedFold).toHaveAttribute('open', '');
    await expect(seedFold.locator('[data-grant-title]').first()).toBeVisible();

    await rawFold.locator('summary').tap();
    await expect(rawFold).toHaveAttribute('open', '');
    await expect(p.locator('#view-status [data-raw="level"]')).toBeVisible();
    await rawFold.locator('summary').tap();
    await expect(rawFold).not.toHaveAttribute('open', '');

    // Opening via app.open('status:gm-edit') (the Find jump path) expands the fold automatically
    await p.evaluate(() => hunterApp.open('status:gm-edit'));
    await expect(rawFold).toHaveAttribute('open', '');
    await expect(p.locator('#view-status [data-raw="level"]')).toBeVisible();
  });

  await test.step('Bag Items hides equipped gear behind Show equipped (N), searches clearly, and Find reveals equipped items', async () => {
    await statusTab(p, 'gear');
    const eq = p.locator('#view-status [data-panel="equipment"]');
    const inv = p.locator('#view-status [data-panel="inventory"]');
    const tog = inv.locator('[data-bag-eq-tog]');

    // Dolan starts with his starter shield equipped; unequipping it verifies Show equipped hides at 0 equipped
    await expect(tog).toBeVisible();
    await expect(tog).toHaveText('Show equipped (1)');
    await eq.locator('[data-unequip="offhand"]').tap();
    await expect(tog).toBeHidden();

    const bladeCard = inv.locator('.inv-card', { hasText: 'Frostblade' });
    await expect(bladeCard).toBeVisible();
    await bladeCard.locator('[data-equip]').tap();

    // Sword now shows once (in Gear) and is hidden in Bag behind Show equipped (1)
    await expect(eq.locator('[data-slot="weapon"]')).toContainText('Frostblade');
    await expect(bladeCard).toHaveCount(0);
    await expect(tog).toBeVisible();
    await expect(tog).toHaveText('Show equipped (1)');
    await expect(tog).toHaveAttribute('aria-expanded', 'false');

    // Searching for the equipped sword tells the player an equipped item matches
    await inv.locator('[name="bag-q"]').fill('Frostblade');
    await expect(inv.locator('[data-list] .empty')).toContainText('1 equipped item matches.');
    await inv.locator('[data-bag-clear]').first().tap();

    // Tapping Show equipped (1) reveals the equipped sword card in Bag; Hide equipped (1) tucks it back away
    await tog.tap();
    await expect(tog).toHaveText('Hide equipped (1)');
    await expect(tog).toHaveAttribute('aria-expanded', 'true');
    await expect(bladeCard).toBeVisible();
    await expect(bladeCard.locator('[data-unequip-item]')).toBeVisible();
    await tog.tap();
    await expect(tog).toHaveText('Show equipped (1)');
    await expect(bladeCard).toHaveCount(0);

    // Jumping to an equipped item via Find opens Show equipped so the item is revealed
    await p.locator('#more-btn').tap();
    await p.locator('#find-input').fill('Frostblade');
    await p.locator('#find-results button', { hasText: 'Frostblade' }).first().tap();
    await expect(tog).toHaveText('Hide equipped (1)');
    await expect(bladeCard).toBeVisible();

    // Unequipping from Gear returns Frostblade to Bag Items and hides the Show equipped toggle
    await eq.locator('[data-unequip="weapon"]').tap();
    await expect(bladeCard).toBeVisible();
    await expect(tog).toBeHidden();
  });
});

test('header hunter chip owns switch, add, rename, and delete in one Roster window while Sheet Build shows a one-line pointer', async ({ device }) => {
  const p = (await device('d20-roster')).page;
  await onboardPlayer(p, 'Sera Lin');
  await dismissAll(p, 4);
  await p.evaluate(() => hunterApp.store.update((s: any) => { s.rulesOverrides.solo = { personal: false }; }, 'test-setup'));

  await test.step('Sheet Build omits the Party panel and shows a one-line pointer that opens the Roster window', async () => {
    await statusTab(p, 'build');
    await expect(p.locator('#view-status [data-panel="party"]')).toHaveCount(0);
    const ptr = p.locator('#view-status [data-roster-ptr]');
    await expect(ptr).toBeVisible();
    await expect(ptr).toContainText('Switch, add, rename, or delete hunters from the header.');
    await ptr.locator('[data-open-roster]').tap();
    await expect(p.locator('.roster-ov.show .roster-win')).toBeVisible();
    await closeRoster(p);
    // Pointer hides on other Sheet tabs
    await statusTab(p, 'live');
    await expect(ptr).toBeHidden();
  });

  await test.step('header chip opens Roster to add, rename, switch, and delete hunters', async () => {
    await expect(p.locator('#hunter-name')).toHaveText('Sera Lin');
    const roster = await openRoster(p);
    await expect(roster.locator('[data-roster-count]')).toHaveText(/^1 hunter$/);
    await roster.locator('[data-padd]').tap();
    const addWin = p.locator('.sys-overlay.show');
    await addWin.locator('input').fill('Kael Voss');
    await addWin.locator('.sys-actions button.primary').tap();
    await expect(p.locator('.roster-ov.show')).toHaveCount(0);
    await expect(p.locator('#hunter-name')).toHaveText('Kael Voss');
    expect((await activeHunter(p)).name).toBe('Kael Voss');

    // Rename Kael Voss via ⋯
    await rosterMore(p, 'Kael Voss', 'Rename');
    const renWin = p.locator('.sys-overlay.show');
    await renWin.locator('input').fill('Kael Renamed');
    await renWin.locator('.sys-actions button.primary').tap();
    await expect(p.locator('#hunter-name')).toHaveText('Kael Renamed');
    await expect(p.locator('.roster-ov.show [data-plist] .roster-nm')).toHaveText(['Sera Lin', 'Kael Renamed']);
    await closeRoster(p);

    // Switch back to Sera Lin via Roster
    await switchHunter(p, 'Sera Lin');
    await expect(p.locator('.roster-ov.show')).toHaveCount(0);
    await expect(p.locator('#hunter-name')).toHaveText('Sera Lin');
    expect((await activeHunter(p)).name).toBe('Sera Lin');

    // Delete Kael Renamed via ⋯ and typed confirmation
    await rosterMore(p, 'Kael Renamed', 'Delete');
    const delWin = p.locator('.sys-overlay.show');
    await delWin.locator('input').fill('Kael Renamed');
    await delWin.locator('.sys-actions button.danger').tap();
    await expect(p.locator('.roster-ov.show [data-plist] .roster-nm')).toHaveText(['Sera Lin']);
    await closeRoster(p);
  });

  await test.step('Find opens the Roster window by Roster or legacy Party alias', async () => {
    await openMore(p);
    await p.locator('#find-input').fill('Party');
    await expect(p.locator('#find-results button.find-item', { hasText: 'Roster' }).first()).toBeVisible();
    await p.locator('#find-results button.find-item', { hasText: 'Roster' }).first().tap();
    await expect(p.locator('.roster-ov.show .roster-win')).toBeVisible();
    await p.keyboard.press('Escape');
    await expect(p.locator('.roster-ov.show')).toHaveCount(0);
  });
});
