// Class locker, skill tree buyer, fork flip, GM unique-class registry, two-tab room uniqueness, and phone layout (PR 3).
import type { Page } from '@playwright/test';
import { CLASS_REFUSAL_WORDS, classNodeSaid, classSwapSaid } from '../../src/core/hunter/classes.ts';
import { HOLDER_REFUSAL_WORDS, grantNotTakenLine, grantRefusedLine } from '../../src/core/hunter/class-holders.ts';
import { CLASS_UI_WORDS, forkRefusalWords, jobRefusalWords, nodeRefusalWords, swapRefusalWords } from '../../src/core/hunter/class-view.ts';
import { UNIQUE_CLASS_NAMES } from '../../src/core/registry/jobs.ts';
import { CLASS_SIGNATURES } from '../../src/core/registry/class-powers.ts';
import { CLASS_TREES } from '../../src/core/registry/class-trees.ts';
import { test, expect, onboardGM, onboardPlayer, createRoom, dismissAll, go, statusTab, gmSection, gmAction, chooseList, PHONE, SMALL_PHONE } from './helpers.ts';

const modalWin = (page: Page, title: string) => page.locator('.sys-overlay.show', { hasText: title });

test('player class locker enforces setJob refusals, free vs paid swapClass, short-gold refusal, and mid-fight refusal', async ({ device }) => {
  const page = (await device('solo-locker')).page;
  await onboardPlayer(page, 'Kai Locker');
  await dismissAll(page);
  await statusTab(page, 'build');

  const panel = page.locator('#view-status [data-panel="classes"]');
  const jobInput = panel.locator('[data-cls-job]');
  const setBtn = panel.locator('[data-cls-job-set]');

  await test.step('setJob refuses unique names, Shadow Monarch alias, and unearned Rare names with CLASS_REFUSAL_WORDS, keeps custom labels clearable, and earns Fighter on an empty locker', async () => {
    for (const bad of ['Hemomancer', 'Necromancer', 'Shadow Monarch']) {
      await jobInput.fill(bad);
      await setBtn.tap();
      await expect(page.locator('#toasts .toast-warning').last()).toContainText(CLASS_REFUSAL_WORDS['unique-class']);
    }
    await jobInput.fill('Pyromancer');
    await setBtn.tap();
    await expect(page.locator('#toasts .toast-warning').last()).toContainText(CLASS_REFUSAL_WORDS['not-earned']);

    // Custom non-built-in label stays label-only with Clear job button
    await jobInput.fill('Rune Chef');
    await jobInput.press('Enter');
    await expect(panel.locator('[data-cls-active]')).toContainText('Rune Chef');
    await expect(panel.locator('[data-cls-active]')).toContainText(CLASS_UI_WORDS.labelBadge);
    await expect(panel.locator('[data-cls-job-clear]')).toBeVisible();
    await panel.locator('[data-cls-job-clear]').tap();
    await expect(panel.locator('[data-cls-job-clear]')).toHaveCount(0);

    // Common starter earns, awakens, hides starter input, and opens its 12-node skill tree on day 1
    await jobInput.fill('Fighter');
    await jobInput.press('Enter');
    await expect(panel.locator('[data-cls-active]')).toContainText('Fighter');
    await expect(panel.locator('[data-cls-active]')).toContainText(CLASS_UI_WORDS.awakenedBadge);
    await expect(panel.locator('[data-cls-starter]')).toHaveCount(0);
    await expect(panel.locator('[data-cls-entry="Fighter"]')).toBeVisible();
    await expect(panel.locator('[data-cls-tree="Fighter"]')).toBeVisible();
    expect(await page.evaluate(() => ({
      job: hunterApp.store.active().job,
      jobDone: hunterApp.store.active().jobDone,
      classes: Object.keys(hunterApp.store.active().classes),
    }))).toEqual({ job: 'Fighter', jobDone: 'Fighter', classes: ['Fighter'] });
  });

  await test.step('swapping between earned classes is free before first fight, then charges 25 gold at E rank with ui.warn confirm', async () => {
    await page.evaluate(() => {
      hunterApp.store.update((d: any) => {
        const h = d.hunters[0];
        const at = new Date().toISOString();
        h.classes = {
          Fighter: { unlockedAt: at, nodes: [] },
          Mage: { unlockedAt: at, nodes: [] },
        };
        h.job = 'Fighter';
        h.jobDone = 'Fighter';
      }, 'test-setup');
    });

    const mageRow = panel.locator('[data-cls-entry="Mage"]');
    await expect(mageRow).toContainText('Swap (Free)');
    await mageRow.locator('[data-cls-swap="Mage"]').tap();
    await expect(page.locator('.sys-overlay.show')).toHaveCount(0);
    await expect(panel.locator('[data-cls-active]')).toContainText('Mage');
    expect(await page.evaluate(() => hunterApp.store.active().job)).toBe('Mage');

    // After first fight: short on gold (10 < 25) refuses cleanly with exact gold numbers.
    await page.evaluate(() => {
      hunterApp.store.update((d: any) => {
        const h = d.hunters[0];
        h.chronicle.tally.fights = 1;
        h.gold = 10;
      }, 'test-setup');
    });
    const fighterRow = panel.locator('[data-cls-entry="Fighter"]');
    await expect(fighterRow).toContainText('Swap (25 gold)');
    await fighterRow.locator('[data-cls-swap="Fighter"]').tap();
    await expect(page.locator('#toasts .toast-warning').last()).toContainText(swapRefusalWords(25, 10).gold);
    expect(await page.evaluate(() => hunterApp.store.active().job)).toBe('Mage');

    // Fund with 100 gold: Cancel keeps Mage and gold; Pay swaps to Fighter and deducts 25 gold.
    await page.evaluate(() => {
      hunterApp.store.update((d: any) => { d.hunters[0].gold = 100; }, 'test-setup');
    });
    await fighterRow.locator('[data-cls-swap="Fighter"]').tap();
    const warn = page.locator('.sys-overlay.show .sys-window.sys-warn');
    await expect(warn).toBeVisible();
    await expect(warn).toContainText(CLASS_UI_WORDS.swapWarnTitle('Fighter'));
    await warn.locator('button', { hasText: 'Cancel' }).tap();
    await expect(warn).toHaveCount(0);
    expect(await page.evaluate(() => hunterApp.store.active().gold)).toBe(100);

    await fighterRow.locator('[data-cls-swap="Fighter"]').tap();
    await warn.locator('button', { hasText: CLASS_UI_WORDS.payAction(25) }).tap();
    await expect(warn).toHaveCount(0);
    await expect(panel.locator('[data-cls-active]')).toContainText('Fighter');
    expect(await page.evaluate(() => ({ job: hunterApp.store.active().job, gold: hunterApp.store.active().gold }))).toEqual({
      job: 'Fighter',
      gold: 75,
    });
  });

  await test.step('once locker has earned classes, Classes hides starter job and Identity Edit Job refuses earned and unearned Common classes', async () => {
    await expect(panel.locator('[data-cls-starter]')).toHaveCount(0);
    await statusTab(page, 'live');
    const statusWin = page.locator('#view-status [data-panel="status-window"]');
    await statusWin.locator('[data-idedit]').tap();
    const idJob = statusWin.locator('[data-f="job"]');
    await idJob.fill('Mage');
    await idJob.press('Enter');
    await expect(page.locator('#toasts .toast-warning').last()).toContainText(CLASS_REFUSAL_WORDS['earned-class']);
    await idJob.fill('Ranger');
    await idJob.press('Enter');
    await expect(page.locator('#toasts .toast-warning').last()).toContainText(CLASS_REFUSAL_WORDS['not-earned']);
    await statusWin.locator('[data-iddone]').tap();
  });
});

test('skill tree buyer and fork flip deduct gold, unlock capstone early, preserve convergence on flip, and refuse mid-fight', async ({ device }) => {
  const dev = await device('solo-tree');
  const page = dev.page;
  await onboardPlayer(page, 'Sora Tree');
  await dismissAll(page);
  await page.evaluate(() => {
    hunterApp.store.update((d: any) => {
      const h = d.hunters[0];
      const at = new Date().toISOString();
      h.classes = { Pyromancer: { unlockedAt: at, nodes: [] } };
      h.job = 'Pyromancer';
      h.jobDone = 'Pyromancer';
      h.chronicle.tally.fights = 1;
      h.gold = 2000;
    }, 'test-setup');
  });
  await statusTab(page, 'build');

  const panel = page.locator('#view-status [data-panel="classes"]');
  const tree = panel.locator('[data-cls-tree="Pyromancer"]');

  await test.step('Skill tree starts collapsed; opening it shows Root buyable, Depth 2 locked with parent hint, and buying Root deducts 15 gold', async () => {
    await expect(tree).toBeVisible();
    await expect(tree).not.toHaveAttribute('open', '');
    await tree.locator('summary').tap();
    await expect(tree).toHaveAttribute('open', '');
    await expect(tree.locator('[data-cls-node="pyro-root"]')).toHaveAttribute('data-cls-status', 'buyable');
    await expect(tree.locator('[data-cls-node="pyro-a2"]')).toHaveAttribute('data-cls-status', 'locked');
    await expect(tree.locator('[data-cls-node="pyro-a2"]')).toContainText('Needs: Kindled Focus');
    await expect(tree.locator('[data-cls-fork="pyro-a5"]')).toContainText(CLASS_UI_WORDS.forkPickOne);

    await tree.locator('[data-cls-buy="pyro-root"]').tap();
    const warn = page.locator('.sys-overlay.show .sys-window.sys-warn');
    await expect(warn).toContainText(CLASS_UI_WORDS.nodeWarnTitle('Kindled Focus'));
    await warn.locator('button', { hasText: CLASS_UI_WORDS.payAction(15) }).tap();
    await expect(warn).toHaveCount(0);

    await expect(tree.locator('[data-cls-node="pyro-root"]')).toHaveAttribute('data-cls-status', 'owned');
    await expect(tree.locator('[data-cls-node="pyro-a2"]')).toHaveAttribute('data-cls-status', 'buyable');
    expect(await page.evaluate(() => hunterApp.store.active().gold)).toBe(1985);
  });

  await test.step('buying down branch A reaches Depth 5 fork, locks its twin, unlocks Capstone, and flips fork keeping convergence', async () => {
    for (const id of ['pyro-a2', 'pyro-a3x', 'pyro-a3y', 'pyro-a4x', 'pyro-a4y', 'pyro-a5-l']) {
      await tree.locator(`[data-cls-buy="${id}"]`).tap();
      const warn = page.locator('.sys-overlay.show .sys-window.sys-warn');
      await warn.locator('button.primary').tap();
      await expect(warn).toHaveCount(0);
    }

    await expect(tree.locator('[data-cls-node="pyro-a5-l"]')).toHaveAttribute('data-cls-status', 'owned');
    await expect(tree.locator('[data-cls-node="pyro-a5-r"]')).toHaveAttribute('data-cls-status', 'fork-taken');
    await expect(tree.locator('[data-cls-node="pyro-a6"]')).toHaveAttribute('data-cls-status', 'buyable');

    // Buy branch A penultimate convergence node pyro-a6 -> unlocks Capstone early.
    await tree.locator('[data-cls-buy="pyro-a6"]').tap();
    await page.locator('.sys-overlay.show .sys-window.sys-warn button.primary').tap();
    await expect(tree.locator('[data-cls-capstone-ready]')).toHaveText(CLASS_UI_WORDS.capstoneReady);
    await expect(tree.locator('[data-cls-node="pyro-cap"]')).toHaveAttribute('data-cls-status', 'buyable');

    // Flip fork from pyro-a5-l to pyro-a5-r for 25 gold: pyro-a6 convergence survives.
    const goldBeforeFlip = await page.evaluate(() => hunterApp.store.active().gold);
    await tree.locator('[data-cls-flip-from="pyro-a5-l"][data-cls-flip-to="pyro-a5-r"]').tap();
    const flipWarn = page.locator('.sys-overlay.show .sys-window.sys-warn');
    await expect(flipWarn).toContainText(CLASS_UI_WORDS.flipWarnTitle('Cinder Pit'));
    await flipWarn.locator('button', { hasText: CLASS_UI_WORDS.payAction(25) }).tap();
    await expect(flipWarn).toHaveCount(0);

    await expect(tree.locator('[data-cls-node="pyro-a5-r"]')).toHaveAttribute('data-cls-status', 'owned');
    await expect(tree.locator('[data-cls-node="pyro-a5-l"]')).toHaveAttribute('data-cls-status', 'fork-taken');
    await expect(tree.locator('[data-cls-node="pyro-a6"]')).toHaveAttribute('data-cls-status', 'owned');
    expect(await page.evaluate(() => hunterApp.store.active().gold)).toBe(goldBeforeFlip - 25);
  });

  await test.step('short gold refuses buyClassNode and flipClassFork cleanly with exact gold numbers, and mid-fight refuses both', async () => {
    await page.evaluate(() => {
      hunterApp.store.update((d: any) => { d.hunters[0].gold = 5; }, 'test-setup');
    });
    await tree.locator('[data-cls-buy="pyro-cap"]').tap();
    await expect(page.locator('#toasts .toast-warning').last()).toContainText(nodeRefusalWords(180, 5).gold);

    await tree.locator('[data-cls-flip-from="pyro-a5-r"][data-cls-flip-to="pyro-a5-l"]').tap();
    await expect(page.locator('#toasts .toast-warning').last()).toContainText(forkRefusalWords(25, 5).gold);

    // Fund hunter and put them in an active fight (GM mode on solo device): both buy and flip refuse 'held'.
    await page.evaluate(() => {
      hunterApp.store.update((d: any) => {
        d.settings.mode = 'gm';
        d.hunters[0].gold = 2000;
      }, 'test-setup');
    });
    await go(page, 'combat');
    await page.locator('#view-combat [data-hsel]').selectOption({ label: 'Sora Tree' });
    await page.locator('#view-combat [data-addh]').tap();
    await page.locator('#view-combat [data-qline]').fill('Cave Rat, E, brute');
    await page.locator('#view-combat [data-qadd]').tap();
    await page.locator('#view-combat [data-start]').tap();

    await statusTab(page, 'build');
    if ((await tree.getAttribute('open')) === null) await tree.locator('summary').tap();
    await tree.locator('[data-cls-buy="pyro-cap"]').tap();
    await expect(page.locator('#toasts .toast-warning').last()).toContainText(CLASS_REFUSAL_WORDS.held);
    await tree.locator('[data-cls-flip-from="pyro-a5-r"][data-cls-flip-to="pyro-a5-l"]').tap();
    await expect(page.locator('#toasts .toast-warning').last()).toContainText(CLASS_REFUSAL_WORDS.held);

    // Mid-fight Identity Edit Job change is also refused by setJob in core.
    await statusTab(page, 'live');
    const statusWin = page.locator('#view-status [data-panel="status-window"]');
    await statusWin.locator('[data-idedit]').tap();
    await statusWin.locator('[data-f="job"]').fill('Fighter');
    await statusWin.locator('[data-f="job"]').press('Enter');
    await expect(page.locator('#toasts .toast-warning').last()).toContainText(CLASS_REFUSAL_WORDS.held);
    expect(await page.evaluate(() => hunterApp.store.active().job)).toBe('Pyromancer');
  });
});

test('two-tab room uniqueness: GM grants, strips spoofed unique, enforces in-fight refusal, reassigns atomically, resets nodes on re-grant, restores Necromancer extraction, and logs player swaps/nodes', async ({ device }) => {
  const gmDev = await device('gm-reg');
  const p1Dev = await device('p1-reg');
  const p2Dev = await device('p2-reg');
  const gm = gmDev.page, p1 = p1Dev.page, p2 = p2Dev.page;

  await onboardGM(gm);
  await chooseList(gm);
  const code = await createRoom(gm);
  await onboardPlayer(p1, 'Mira Unique', code);
  await chooseList(p1);
  await onboardPlayer(p2, 'Kael Unique', code);
  await chooseList(p2);
  await expect.poll(() => p1.evaluate(() => hunterApp.api.sync.room())).toBe(code);
  await expect.poll(() => p2.evaluate(() => hunterApp.api.sync.room())).toBe(code);
  await dismissAll(p1, 4);
  await dismissAll(p2, 4);

  await go(gm, 'gm');
  await expect(gm.locator('#gm-board .gm-card.remote', { hasText: 'Mira Unique' })).toHaveCount(1);
  await expect(gm.locator('#gm-board .gm-card.remote', { hasText: 'Kael Unique' })).toHaveCount(1);

  await gmSection(gm, 'classes');
  const regBox = gm.locator('#gm-classes');

  await test.step('GM grants Hemomancer to Mira Unique; DOCS.holders syncs it to Mira and blocks Kael from taking it', async () => {
    await expect(gm.locator('#gm-hsum-classes')).toHaveText('0 of 18 held');
    const hemoRow = regBox.locator('[data-cg-row="Hemomancer"]');
    await hemoRow.locator('[data-cg-grant="Hemomancer"]').tap();

    const dlg = modalWin(gm, CLASS_UI_WORDS.gmGrantTitle('Hemomancer'));
    await expect(dlg).toBeVisible();
    await dlg.locator('[data-cg-hsel]').selectOption({ label: 'Mira Unique (E-rank, Player phone)' });
    await dlg.locator('.sys-actions button.primary').tap();
    await expect(dlg).toHaveCount(0);

    await expect(gm.locator('#gm-hsum-classes')).toHaveText('1 of 18 held');
    await expect(hemoRow).toContainText('Held by Mira Unique (Player phone)');
    await expect(hemoRow.locator('[data-cg-nokit]'), 'Hemomancer has its kit since PR 2').toHaveCount(0);
    await expect(hemoRow.locator('[data-cg-grant]')).toHaveCount(0);
    await expect(hemoRow.locator('[data-cg-sync="synced"]')).toHaveText(CLASS_UI_WORDS.syncedBadge, { timeout: 15_000 });

    // Mira's phone converges from DOCS.holders automatically.
    await expect.poll(() => p1.evaluate(() => hunterApp.store.active().job), { timeout: 20_000 }).toBe('Hemomancer');
    await statusTab(p1, 'build');
    await expect(p1.locator('#view-status [data-panel="classes"] [data-cls-active]')).toContainText('Hemomancer');

    // Unbacked Hemomancer injected on Kael is dropped by DOCS.holders reconcile and never trusted on GM remoteSheets().
    await p2.evaluate(() => {
      hunterApp.store.update((d: any) => {
        const h = d.hunters[0];
        const at = new Date().toISOString();
        h.classes.Hemomancer = { unlockedAt: at, nodes: [] };
        h.job = 'Hemomancer';
        h.jobDone = 'Hemomancer';
      }, 'test-spoof');
    });
    await expect.poll(() => p2.evaluate(() => hunterApp.store.active().job), { timeout: 20_000 }).toBeNull();
    await expect.poll(() => gm.evaluate(() => (hunterApp.api.sync.remoteSheets() as any[]).filter(r => r.data.job === 'Hemomancer').map(r => r.data.name)), { timeout: 20_000 }).toEqual(['Mira Unique']);

    // Kael cannot type Hemomancer as free text.
    await statusTab(p2, 'build');
    await p2.locator('#view-status [data-panel="classes"] [data-cls-job]').fill('Hemomancer');
    await p2.locator('#view-status [data-panel="classes"] [data-cls-job-set]').tap();
    await expect(p2.locator('#toasts .toast-warning').last()).toContainText(CLASS_REFUSAL_WORDS['unique-class']);
  });

  await test.step('while Mira is held in a GM fight, Release and Reassign refuse in plain words and player swap refuses mid-fight', async () => {
    await go(gm, 'combat');
    const combat = gm.locator('#view-combat');
    await combat.locator('[data-hsel]').selectOption({ label: 'Mira Unique (player phone)' });
    await combat.locator('[data-addh]').tap();
    await combat.locator('[data-qline]').fill('Cave Rat, E, brute');
    await combat.locator('[data-qadd]').tap();
    await combat.locator('[data-start]').tap();
    await expect.poll(() => p1.evaluate(() => hunterApp.api.sync.doc('fight')?.active ?? false), { timeout: 15_000 }).toBe(true);

    // GM registry marks Hemomancer as In fight and refuses Release + Reassign with HOLDER_REFUSAL_WORDS.held.
    await gmSection(gm, 'classes');
    const hemoRow = regBox.locator('[data-cg-row="Hemomancer"]');
    await expect(hemoRow).toContainText(CLASS_UI_WORDS.inFightBadge);

    await hemoRow.locator('[data-cg-release="Hemomancer"]').tap();
    await expect(gm.locator('#toasts .toast-warning').last()).toContainText(HOLDER_REFUSAL_WORDS.held);
    await expect(regBox.locator('[data-cg-msg]')).toHaveText(HOLDER_REFUSAL_WORDS.held);

    await hemoRow.locator('[data-cg-reassign="Hemomancer"]').tap();
    await expect(gm.locator('.sys-overlay.show')).toHaveCount(0);
    await expect(gm.locator('#toasts .toast-warning').last()).toContainText(HOLDER_REFUSAL_WORDS.held);
    await expect(regBox.locator('[data-cg-msg]')).toHaveText(HOLDER_REFUSAL_WORDS.held);
    await expect(hemoRow).toContainText('Held by Mira Unique (Player phone)');

    // Mira's phone also refuses swapping classes mid-fight.
    await p1.evaluate(() => {
      hunterApp.store.update((d: any) => {
        const h = d.hunters[0];
        h.classes.Fighter = { unlockedAt: new Date().toISOString(), nodes: [] };
      }, 'test-setup');
    });
    await statusTab(p1, 'build');
    await p1.locator('#view-status [data-panel="classes"] [data-cls-swap="Fighter"]').tap();
    await expect(p1.locator('#toasts .toast-warning').last()).toContainText(CLASS_REFUSAL_WORDS.held);
    expect(await p1.evaluate(() => hunterApp.store.active().job)).toBe('Hemomancer');

    // End the fight so reassignment can proceed.
    await go(gm, 'combat');
    await gm.locator('#view-combat [data-end]').tap();
    await dismissAll(gm);
    await expect.poll(() => p1.evaluate(() => hunterApp.api.sync.doc('fight')?.ended ?? true), { timeout: 15_000 }).toBe(true);
  });

  await test.step('after fight ends, GM reassigns Hemomancer from Mira to Kael in one step, and both players converge', async () => {
    await gmSection(gm, 'classes');
    const hemoRow = regBox.locator('[data-cg-row="Hemomancer"]');
    await hemoRow.locator('[data-cg-reassign="Hemomancer"]').tap();
    const rdlg = modalWin(gm, CLASS_UI_WORDS.gmReassignTitle('Hemomancer'));
    await rdlg.locator('[data-cg-hsel]').selectOption({ label: 'Kael Unique (E-rank, Player phone)' });
    await rdlg.locator('.sys-actions button.primary').tap();
    await expect(rdlg).toHaveCount(0);

    await expect(hemoRow).toContainText('Held by Kael Unique (Player phone)');
    await expect.poll(() => p1.evaluate(() => hunterApp.store.active().job), { timeout: 20_000 }).toBeNull();
    await expect.poll(() => p2.evaluate(() => hunterApp.store.active().job), { timeout: 20_000 }).toBe('Hemomancer');
  });

  await test.step('GM releases and re-grants Hemomancer to Kael, issuing a fresh grantId and resetting bought nodes', async () => {
    const firstGrantId = await p2.evaluate(() => {
      hunterApp.store.update((d: any) => {
        const entry = d.hunters[0].classes.Hemomancer;
        if (entry) entry.nodes = ['root'];
      }, 'test-nodes');
      return hunterApp.store.active().classes.Hemomancer?.grantId ?? null;
    });
    expect(firstGrantId).toBeTruthy();

    const hemoRow = regBox.locator('[data-cg-row="Hemomancer"]');
    await hemoRow.locator('[data-cg-release="Hemomancer"]').tap();
    const rconf = modalWin(gm, CLASS_UI_WORDS.gmReleaseTitle('Hemomancer'));
    await rconf.locator('button', { hasText: CLASS_UI_WORDS.gmReleaseConfirm }).tap();
    await expect(rconf).toHaveCount(0);
    await expect.poll(() => p2.evaluate(() => hunterApp.store.active().job), { timeout: 20_000 }).toBeNull();

    await hemoRow.locator('[data-cg-grant="Hemomancer"]').tap();
    const gdlg = modalWin(gm, CLASS_UI_WORDS.gmGrantTitle('Hemomancer'));
    await gdlg.locator('[data-cg-hsel]').selectOption({ label: 'Kael Unique (E-rank, Player phone)' });
    await gdlg.locator('.sys-actions button.primary').tap();
    await expect(gdlg).toHaveCount(0);

    await expect.poll(() => p2.evaluate(() => hunterApp.store.active().job), { timeout: 20_000 }).toBe('Hemomancer');
    const secondGrant = await p2.evaluate(() => hunterApp.store.active().classes.Hemomancer);
    expect(secondGrant?.grantId).toBeTruthy();
    expect(secondGrant?.grantId).not.toBe(firstGrantId);
    expect(secondGrant?.nodes).toEqual([]);
  });

  await test.step('GM claims Seraph for an NPC and releases it back to Open', async () => {
    const seraphRow = regBox.locator('[data-cg-row="Seraph"]');
    await expect(seraphRow.locator('[data-cg-nokit]')).toHaveCount(0);
    await seraphRow.locator('[data-cg-grant="Seraph"]').tap();
    const dlg = modalWin(gm, CLASS_UI_WORDS.gmGrantTitle('Seraph'));
    await dlg.locator('[data-cg-kind] button[data-kind="npc"]').tap();
    await dlg.locator('[data-cg-npc-name]').fill('Archon Vael');
    await dlg.locator('.sys-actions button.primary').tap();
    await expect(dlg).toHaveCount(0);

    await expect(gm.locator('#gm-hsum-classes')).toHaveText('2 of 18 held');
    await expect(seraphRow).toContainText('Held by Archon Vael (NPC)');

    await seraphRow.locator('[data-cg-release="Seraph"]').tap();
    const conf = modalWin(gm, CLASS_UI_WORDS.gmReleaseTitle('Seraph'));
    await conf.locator('button', { hasText: CLASS_UI_WORDS.gmReleaseConfirm }).tap();
    await expect(conf).toHaveCount(0);
    await expect(gm.locator('#gm-hsum-classes')).toHaveText('1 of 18 held');
    await expect(seraphRow).toContainText(CLASS_UI_WORDS.gmUnclaimed);
  });

  await test.step('GM grants Necromancer to Mira restoring shadow extraction, and Kael swaps/buys a node logged by human name', async () => {
    const necroRow = regBox.locator('[data-cg-row="Necromancer"]');
    await necroRow.locator('[data-cg-grant="Necromancer"]').tap();
    const ndlg = modalWin(gm, CLASS_UI_WORDS.gmGrantTitle('Necromancer'));
    await ndlg.locator('[data-cg-hsel]').selectOption({ label: 'Mira Unique (E-rank, Player phone)' });
    await ndlg.locator('.sys-actions button.primary').tap();
    await expect(ndlg).toHaveCount(0);
    await expect.poll(() => p1.evaluate(() => hunterApp.api.shadows.canExtract(hunterApp.store.active())), { timeout: 20_000 }).toBe(true);

    await p2.evaluate(() => {
      hunterApp.store.update((d: any) => {
        const h = d.hunters[0];
        h.classes.Pyromancer = { unlockedAt: new Date().toISOString(), nodes: [] };
        h.gold = 200;
      }, 'test-setup');
    });
    await statusTab(p2, 'build');
    const p2Panel = p2.locator('#view-status [data-panel="classes"]');
    await p2Panel.locator('[data-cls-swap="Pyromancer"]').tap();
    await expect(p2Panel.locator('[data-cls-active]')).toContainText('Pyromancer');

    const p2Tree = p2Panel.locator('[data-cls-tree-fold]');
    await p2Tree.locator('summary').tap();
    await p2Panel.locator('[data-cls-buy="pyro-root"]').tap();
    await p2.locator('.sys-overlay.show .sys-window.sys-warn button.primary').tap();
    await expect(p2Panel.locator('[data-cls-node="pyro-root"]')).toHaveAttribute('data-cls-status', 'owned');

    const wantSwap = classSwapSaid('Kael Unique', 'Hemomancer', 'Pyromancer', 0).text;
    const wantBuy = classNodeSaid('Kael Unique', 'Pyromancer', 'Kindled Focus', 15).text;
    await expect.poll(() => gm.evaluate(() => hunterApp.store.get().log.map((l: any) => l.text)), { timeout: 20_000 }).toContain(wantSwap);
    await expect.poll(() => gm.evaluate(() => hunterApp.store.get().log.map((l: any) => l.text)), { timeout: 20_000 }).toContain(wantBuy);
  });
});

for (const vp of [SMALL_PHONE, PHONE]) {
  test(`Classes panel and GM Unique classes section fit cleanly at ${vp.width}px with no horizontal overflow`, async ({ device }) => {
    const dev = await device(`cls-vp-${vp.width}`, { viewport: vp });
    const page = dev.page;
    await onboardGM(page);
    await dismissAll(page);
    await page.evaluate(() => {
      hunterApp.store.update((d: any) => {
        const h = d.hunters[0];
        const at = new Date().toISOString();
        h.classes = { Pyromancer: { unlockedAt: at, nodes: ['pyro-root'] }, Fighter: { unlockedAt: at, nodes: [] } };
        h.job = 'Pyromancer';
        h.jobDone = 'Pyromancer';
      }, 'test-setup');
    });

    await statusTab(page, 'build');
    const fold = page.locator('#view-status [data-panel="classes"] [data-cls-tree-fold]');
    await fold.locator('summary').tap();
    await fold.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.scrollingElement!.scrollWidth <= window.innerWidth), `status overflow at ${vp.width}px`).toBe(true);

    await gmSection(page, 'classes');
    await page.locator('#gm-classes').scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.scrollingElement!.scrollWidth <= window.innerWidth), `gm overflow at ${vp.width}px`).toBe(true);
  });
}

test('a grant onto a class the player keeps from another campaign is reported, and the GM\'s registry opens it again with a toast (statechart rule 4)', async ({ device }) => {
  const gm = (await device('gm-foreign')).page;
  const p1 = (await device('p1-foreign')).page;
  await onboardGM(gm);
  const code = await createRoom(gm);
  await onboardPlayer(p1, 'Mira Parked', code);
  await dismissAll(p1, 4);
  await expect.poll(() => p1.evaluate(() => hunterApp.api.sync.room())).toBe(code);
  // Mira's phone keeps Hemomancer, parked, from another campaign's registry
  await p1.evaluate(() => hunterApp.store.update((d: any) => {
    d.hunters[0].classes.Hemomancer = { unlockedAt: new Date().toISOString(), nodes: [], registryId: 'reg-elsewhere', grantId: 'cg1-old' };
  }, 'test-setup'));

  await go(gm, 'gm');
  await expect(gm.locator('#gm-board .gm-card.remote', { hasText: 'Mira Parked' })).toHaveCount(1);
  await gmSection(gm, 'classes');
  const hemoRow = gm.locator('#gm-classes [data-cg-row="Hemomancer"]');
  await hemoRow.locator('[data-cg-grant="Hemomancer"]').tap();
  const dlg = modalWin(gm, CLASS_UI_WORDS.gmGrantTitle('Hemomancer'));
  await dlg.locator('[data-cg-hsel]').selectOption({ label: 'Mira Parked (E-rank, Player phone)' });
  await dlg.locator('.sys-actions button.primary').tap();
  await expect(dlg).toHaveCount(0);

  await expect(p1.locator('#toasts .toast-warning', { hasText: grantNotTakenLine('Hemomancer', 'foreign-class') })).toHaveCount(1, { timeout: 20_000 });
  await expect(gm.locator('#toasts .toast-warning', { hasText: grantRefusedLine('Mira Parked', 'Hemomancer', 'foreign-class') })).toHaveCount(1, { timeout: 20_000 });
  await expect(hemoRow).toContainText(CLASS_UI_WORDS.gmUnclaimed);
  await expect(gm.locator('#gm-hsum-classes')).toHaveText('0 of 18 held');
  expect(await p1.evaluate(() => hunterApp.store.active().classes.Hemomancer.registryId)).toBe('reg-elsewhere');
  // the report went once: a later poll writes nothing and the toast is not repeated
  await p1.waitForTimeout(3000);
  expect(await p1.locator('#toasts .toast-warning', { hasText: grantNotTakenLine('Hemomancer', 'foreign-class') }).count()).toBeLessThanOrEqual(1);
  expect(await p1.evaluate(() => (hunterApp.store.get().settings.sync.outbox ?? []).filter((e: any) => e.letter.kind === 'event' && e.letter.event.type === 'classGrantRefused').length)).toBeLessThanOrEqual(1);
});

test('Common skill tree (Fighter): 12 buyable nodes with zero forks, early Depth 5 Capstone unlock, D-rank gold pricing, and preserved progress across swaps', async ({ device }) => {
  const page = (await device('solo-common')).page;
  await onboardPlayer(page, 'Ren Common');
  await dismissAll(page);
  await page.evaluate(() => {
    hunterApp.store.update((d: any) => {
      const h = d.hunters[0];
      const at = new Date().toISOString();
      h.rank = 'D';
      h.level = 10;
      h.gold = 500;
      h.classes = {
        Fighter: { unlockedAt: at, nodes: [] },
        Mage: { unlockedAt: at, nodes: [] },
      };
      h.job = 'Fighter';
      h.jobDone = 'Fighter';
    }, 'test-setup');
  });
  await statusTab(page, 'build');

  const panel = page.locator('#view-status [data-panel="classes"]');
  const tree = panel.locator('[data-cls-tree="Fighter"]');

  await test.step('Fighter tree shows 0/12 nodes, zero forks, and rushing Branch A unlocks Depth 5 Capstone early', async () => {
    await expect(tree).toBeVisible();
    await tree.locator('summary').tap();
    await expect(tree).toHaveAttribute('open', '');
    await expect(tree.locator('[data-cls-fork]')).toHaveCount(0);
    await expect(tree.locator('[data-cls-node="ftr-root"]')).toHaveAttribute('data-cls-status', 'buyable');
    await expect(tree.locator('[data-cls-node="ftr-cap"]')).toHaveAttribute('data-cls-status', 'locked');

    // Buy root (24g) -> a2 (41g) -> a3x (65g) -> a4x (98g) = 228g total
    for (const id of ['ftr-root', 'ftr-a2', 'ftr-a3x', 'ftr-a4x']) {
      await tree.locator(`[data-cls-buy="${id}"]`).tap();
      const warn = page.locator('.sys-overlay.show .sys-window.sys-warn');
      await warn.locator('button.primary').tap();
      await expect(warn).toHaveCount(0);
    }

    await expect(tree.locator('[data-cls-capstone-ready]')).toHaveText(CLASS_UI_WORDS.capstoneReady);
    await expect(tree.locator('[data-cls-node="ftr-cap"]')).toHaveAttribute('data-cls-status', 'buyable');

    // Buy Depth 5 Capstone (146g) -> total 374g spent, 126g left
    await tree.locator('[data-cls-buy="ftr-cap"]').tap();
    const capWarn = page.locator('.sys-overlay.show .sys-window.sys-warn');
    await expect(capWarn).toContainText(CLASS_UI_WORDS.nodeWarnTitle('Unbroken Grit'));
    await capWarn.locator('button', { hasText: CLASS_UI_WORDS.payAction(146) }).tap();
    await expect(capWarn).toHaveCount(0);

    await expect(tree.locator('[data-cls-node="ftr-cap"]')).toHaveAttribute('data-cls-status', 'owned');
    expect(await page.evaluate(() => hunterApp.store.active().gold)).toBe(126);
  });

  await test.step('swapping to Mage opens Mage 12-node tree and swapping back keeps Fighter nodes intact', async () => {
    await panel.locator('[data-cls-swap="Mage"]').tap();
    const mageTree = panel.locator('[data-cls-tree="Mage"]');
    await expect(mageTree).toBeVisible();
    await mageTree.locator('summary').tap();
    await expect(mageTree.locator('[data-cls-node="mag-root"]')).toHaveAttribute('data-cls-status', 'buyable');

    await panel.locator('[data-cls-swap="Fighter"]').tap();
    expect(await page.evaluate(() => hunterApp.store.active().classes.Fighter.nodes)).toEqual([
      'ftr-root',
      'ftr-a2',
      'ftr-a3x',
      'ftr-a4x',
      'ftr-cap',
    ]);
  });
});

test('Wave 3 unique classes (Starforger, Nullweaver, Chronokeeper, Voidstalker): GM registry shows kits ready, grants each class, and opens each skill tree', async ({ device }) => {
  const page = (await device('gm-w3-unique')).page;
  await onboardGM(page);
  await dismissAll(page);

  await gmSection(page, 'classes');
  const regBox = page.locator('#gm-classes');

  const wave3Uniques = [
    { name: 'Starforger', rootId: 'star-root', forks: 6 },
    { name: 'Nullweaver', rootId: 'null-root', forks: 6 },
    { name: 'Chronokeeper', rootId: 'chrono-root', forks: 3 },
    { name: 'Voidstalker', rootId: 'void-root', forks: 3 },
  ] as const;

  await test.step('GM Unique-class registry shows all 4 Wave 3 unique classes with shipped kits (no No kit yet badge)', async () => {
    for (const cls of wave3Uniques) {
      const row = regBox.locator(`[data-cg-row="${cls.name}"]`);
      await expect(row).toBeVisible();
      await expect(row.locator('[data-cg-nokit]')).toHaveCount(0);
    }
    // Derive the unwired unique-class count (unique classes with neither a signature nor a tree) so new units do not collide.
    const unwiredUniqueCount = UNIQUE_CLASS_NAMES.filter(cls => !CLASS_SIGNATURES[cls] && !CLASS_TREES[cls]).length;
    await expect(regBox.locator('[data-cg-nokit]')).toHaveCount(unwiredUniqueCount);
  });

  await test.step('GM grants all 4 Wave 3 unique classes to the local hunter and opens each skill tree', async () => {
    for (const cls of wave3Uniques) {
      await regBox.locator(`[data-cg-grant="${cls.name}"]`).tap();
      const dlg = modalWin(page, CLASS_UI_WORDS.gmGrantTitle(cls.name));
      await expect(dlg).toBeVisible();
      await dlg.locator('.sys-actions button.primary').tap();
      await expect(dlg).toHaveCount(0);
    }
    await expect(page.locator('#gm-hsum-classes')).toHaveText('4 of 18 held');

    await statusTab(page, 'build');
    const panel = page.locator('#view-status [data-panel="classes"]');
    for (const cls of wave3Uniques) {
      const swapBtn = panel.locator(`[data-cls-swap="${cls.name}"]`);
      if ((await swapBtn.count()) > 0) await swapBtn.tap();
      await expect(panel.locator('[data-cls-active]')).toContainText(cls.name);
      const tree = panel.locator(`[data-cls-tree="${cls.name}"]`);
      await expect(tree).toBeVisible();
      if ((await tree.getAttribute('open')) === null) await tree.locator('summary').tap();
      await expect(tree.locator('[data-cls-fork]')).toHaveCount(cls.forks);
      await expect(tree.locator(`[data-cls-node="${cls.rootId}"]`)).toHaveAttribute('data-cls-status', 'buyable');
      await tree.locator(`[data-cls-buy="${cls.rootId}"]`).tap();
      await expect(tree.locator(`[data-cls-node="${cls.rootId}"]`)).toHaveAttribute('data-cls-status', 'owned');
    }
  });
});

test('Wave 3 Rare classes (Berserker, Cleric, Nightblade, Bastion): setJob refuses unearned Rares and Wave 3 uniques, and locker opens each Rare tree and buys a root node', async ({ device }) => {
  const page = (await device('solo-w3-rare')).page;
  await onboardPlayer(page, 'Taro Wave3');
  await dismissAll(page);
  await statusTab(page, 'build');

  const panel = page.locator('#view-status [data-panel="classes"]');
  const jobInput = panel.locator('[data-cls-job]');
  const setBtn = panel.locator('[data-cls-job-set]');

  await test.step('setJob refuses Wave 3 unique classes and unearned Wave 3 Rare classes', async () => {
    for (const bad of ['Starforger', 'Nullweaver', 'Chronokeeper', 'Voidstalker']) {
      await jobInput.fill(bad);
      await setBtn.tap();
      await expect(page.locator('#toasts .toast-warning').last()).toContainText(CLASS_REFUSAL_WORDS['unique-class']);
    }
    for (const bad of ['Berserker', 'Cleric', 'Nightblade', 'Bastion']) {
      await jobInput.fill(bad);
      await setBtn.tap();
      await expect(page.locator('#toasts .toast-warning').last()).toContainText(CLASS_REFUSAL_WORDS['not-earned']);
    }
  });

  await test.step('earned Wave 3 Rare classes render their 16-node trees with 2 Depth 5 forks and allow buying Depth 1 Root', async () => {
    await page.evaluate(() => {
      hunterApp.store.update((d: any) => {
        const h = d.hunters[0];
        const at = new Date().toISOString();
        h.gold = 500;
        h.classes = {
          Berserker: { unlockedAt: at, nodes: [] },
          Cleric: { unlockedAt: at, nodes: [] },
          Nightblade: { unlockedAt: at, nodes: [] },
          Bastion: { unlockedAt: at, nodes: [] },
        };
        h.job = 'Berserker';
        h.jobDone = 'Berserker';
      }, 'test-setup');
    });

    const wave3Rares = [
      { name: 'Berserker', rootId: 'zerk-root', rootName: 'Pit Hardened' },
      { name: 'Cleric', rootId: 'cleric-root', rootName: 'Votive Discipline' },
      { name: 'Nightblade', rootId: 'night-root', rootName: 'Alley Footing' },
      { name: 'Bastion', rootId: 'bastion-root', rootName: 'Shield Line Stance' },
    ] as const;

    for (const cls of wave3Rares) {
      const swapBtn = panel.locator(`[data-cls-swap="${cls.name}"]`);
      if ((await swapBtn.count()) > 0) await swapBtn.tap();
      await expect(panel.locator('[data-cls-active]')).toContainText(cls.name);
      const tree = panel.locator(`[data-cls-tree="${cls.name}"]`);
      await expect(tree).toBeVisible();
      if ((await tree.getAttribute('open')) === null) await tree.locator('summary').tap();
      await expect(tree.locator('[data-cls-fork]')).toHaveCount(2);
      await expect(tree.locator(`[data-cls-node="${cls.rootId}"]`)).toHaveAttribute('data-cls-status', 'buyable');
    }

    // Buy Bastion's Depth 1 Root (15 gold at E rank) and verify gold deduction and owned status
    const bastionTree = panel.locator('[data-cls-tree="Bastion"]');
    await bastionTree.locator('[data-cls-buy="bastion-root"]').tap();
    const warn = page.locator('.sys-overlay.show .sys-window.sys-warn');
    await expect(warn).toContainText(CLASS_UI_WORDS.nodeWarnTitle('Shield Line Stance'));
    await warn.locator('button', { hasText: CLASS_UI_WORDS.payAction(15) }).tap();
    await expect(warn).toHaveCount(0);
    await expect(bastionTree.locator('[data-cls-node="bastion-root"]')).toHaveAttribute('data-cls-status', 'owned');
    expect(await page.evaluate(() => hunterApp.store.active().gold)).toBe(485);
  });
});

test('Wave 4 unique classes (Soulforger, Dreadnought, Godfist): GM registry shows kits ready, grants each class, and opens each skill tree', async ({ device }) => {
  const page = (await device('gm-w4-unique')).page;
  await onboardGM(page);
  await dismissAll(page);

  await gmSection(page, 'classes');
  const regBox = page.locator('#gm-classes');

  const wave4Uniques = [
    { name: 'Soulforger', rootId: 'soul-root', forks: 3 },
    { name: 'Dreadnought', rootId: 'dread-root', forks: 6 },
    { name: 'Godfist', rootId: 'god-root', forks: 6 },
  ] as const;

  await test.step('GM Unique-class registry shows all 3 Wave 4 unique classes with shipped kits (no No kit yet badge)', async () => {
    for (const cls of wave4Uniques) {
      const row = regBox.locator(`[data-cg-row="${cls.name}"]`);
      await expect(row).toBeVisible();
      await expect(row.locator('[data-cg-nokit]')).toHaveCount(0);
    }
    const unwiredUniqueCount = UNIQUE_CLASS_NAMES.filter(cls => !CLASS_SIGNATURES[cls] && !CLASS_TREES[cls]).length;
    await expect(regBox.locator('[data-cg-nokit]')).toHaveCount(unwiredUniqueCount);
  });

  await test.step('GM grants all 3 Wave 4 unique classes to the local hunter and opens each skill tree', async () => {
    for (const cls of wave4Uniques) {
      await regBox.locator(`[data-cg-grant="${cls.name}"]`).tap();
      const dlg = modalWin(page, CLASS_UI_WORDS.gmGrantTitle(cls.name));
      await expect(dlg).toBeVisible();
      await dlg.locator('.sys-actions button.primary').tap();
      await expect(dlg).toHaveCount(0);
    }
    await expect(page.locator('#gm-hsum-classes')).toHaveText('3 of 18 held');

    await statusTab(page, 'build');
    const panel = page.locator('#view-status [data-panel="classes"]');
    for (const cls of wave4Uniques) {
      const swapBtn = panel.locator(`[data-cls-swap="${cls.name}"]`);
      if ((await swapBtn.count()) > 0) await swapBtn.tap();
      await expect(panel.locator('[data-cls-active]')).toContainText(cls.name);
      await expect(panel.locator('[data-cls-tree-empty]')).toHaveCount(0);
      const tree = panel.locator(`[data-cls-tree="${cls.name}"]`);
      await expect(tree).toBeVisible();
      if ((await tree.getAttribute('open')) === null) await tree.locator('summary').tap();
      await expect(tree.locator('[data-cls-fork]')).toHaveCount(cls.forks);
      await expect(tree.locator(`[data-cls-node="${cls.rootId}"]`)).toHaveAttribute('data-cls-status', 'buyable');
      await tree.locator(`[data-cls-buy="${cls.rootId}"]`).tap();
      await expect(tree.locator(`[data-cls-node="${cls.rootId}"]`)).toHaveAttribute('data-cls-status', 'owned');
    }
  });
});

test('Wave 4 Rare classes (Artificer, Duelist, Oracle, Runeknight, Strider): setJob refuses unearned Rares and Wave 4 uniques, and locker opens each Rare tree and buys a root node', async ({ device }) => {
  const page = (await device('solo-w4-rare')).page;
  await onboardPlayer(page, 'Nori Wave4');
  await dismissAll(page);
  await statusTab(page, 'build');

  const panel = page.locator('#view-status [data-panel="classes"]');
  const jobInput = panel.locator('[data-cls-job]');
  const setBtn = panel.locator('[data-cls-job-set]');

  await test.step('setJob refuses Wave 4 unique classes and unearned Wave 4 Rare classes', async () => {
    for (const bad of ['Soulforger', 'Dreadnought', 'Godfist']) {
      await jobInput.fill(bad);
      await setBtn.tap();
      await expect(page.locator('#toasts .toast-warning').last()).toContainText(CLASS_REFUSAL_WORDS['unique-class']);
    }
    for (const bad of ['Artificer', 'Duelist', 'Oracle', 'Runeknight', 'Strider']) {
      await jobInput.fill(bad);
      await setBtn.tap();
      await expect(page.locator('#toasts .toast-warning').last()).toContainText(CLASS_REFUSAL_WORDS['not-earned']);
    }
  });

  await test.step('earned Wave 4 Rare classes show shipped kits, open their 16-node trees with 2 Depth 5 forks, and allow buying Depth 1 Root', async () => {
    await page.evaluate(() => {
      hunterApp.store.update((d: any) => {
        const h = d.hunters[0];
        const at = new Date().toISOString();
        h.gold = 500;
        h.classes = {
          Artificer: { unlockedAt: at, nodes: [] },
          Duelist: { unlockedAt: at, nodes: [] },
          Oracle: { unlockedAt: at, nodes: [] },
          Runeknight: { unlockedAt: at, nodes: [] },
          Strider: { unlockedAt: at, nodes: [] },
        };
        h.job = 'Artificer';
        h.jobDone = 'Artificer';
      }, 'test-setup');
    });

    const wave4Rares = [
      { name: 'Artificer', rootId: 'art-root', rootName: 'Foundry Blueprints' },
      { name: 'Duelist', rootId: 'duel-root', rootName: 'Ring Footwork' },
      { name: 'Oracle', rootId: 'oracle-root', rootName: 'Observatory Clarity' },
      { name: 'Runeknight', rootId: 'rune-root', rootName: 'Inscribed Hilt' },
      { name: 'Strider', rootId: 'strider-root', rootName: 'Road Tested' },
    ] as const;

    for (const cls of wave4Rares) {
      const swapBtn = panel.locator(`[data-cls-swap="${cls.name}"]`);
      if ((await swapBtn.count()) > 0) await swapBtn.tap();
      await expect(panel.locator('[data-cls-active]')).toContainText(cls.name);
      await expect(panel.locator('[data-cls-tree-empty]')).toHaveCount(0);
      const tree = panel.locator(`[data-cls-tree="${cls.name}"]`);
      await expect(tree).toBeVisible();
      if ((await tree.getAttribute('open')) === null) await tree.locator('summary').tap();
      await expect(tree.locator('[data-cls-fork]')).toHaveCount(2);
      await expect(tree.locator(`[data-cls-node="${cls.rootId}"]`)).toHaveAttribute('data-cls-status', 'buyable');
    }

    // Buy Strider's Depth 1 Root (15 gold at E rank) and verify gold deduction and owned status
    const striderTree = panel.locator('[data-cls-tree="Strider"]');
    await striderTree.locator('[data-cls-buy="strider-root"]').tap();
    const warn = page.locator('.sys-overlay.show .sys-window.sys-warn');
    await expect(warn).toContainText(CLASS_UI_WORDS.nodeWarnTitle('Road Tested'));
    await warn.locator('button', { hasText: CLASS_UI_WORDS.payAction(15) }).tap();
    await expect(warn).toHaveCount(0);
    await expect(striderTree.locator('[data-cls-node="strider-root"]')).toHaveAttribute('data-cls-status', 'owned');
    expect(await page.evaluate(() => hunterApp.store.active().gold)).toBe(485);
  });
});

test('Wave 5 Mythic classes (Dawnbringer, Usurper): GM registry shows all 18 unique kits ready, grants each class, and opens each skill tree', async ({ device }) => {
  const page = (await device('gm-w5-mythics')).page;
  await onboardGM(page);
  await dismissAll(page);

  await gmSection(page, 'classes');
  const regBox = page.locator('#gm-classes');

  const wave5Mythics = [
    { name: 'Dawnbringer', rootId: 'dawn-root', forks: 6 },
    { name: 'Usurper', rootId: 'usurp-root', forks: 6 },
  ] as const;

  await test.step('GM Unique-class registry shows Dawnbringer, Usurper, and all 18 unique classes with shipped kits (zero No kit yet badges)', async () => {
    for (const cls of wave5Mythics) {
      const row = regBox.locator(`[data-cg-row="${cls.name}"]`);
      await expect(row).toBeVisible();
      await expect(row.locator('[data-cg-nokit]')).toHaveCount(0);
    }
    const unwiredUniqueCount = UNIQUE_CLASS_NAMES.filter(cls => !CLASS_SIGNATURES[cls] && !CLASS_TREES[cls]).length;
    expect(unwiredUniqueCount).toBe(0);
    await expect(regBox.locator('[data-cg-nokit]')).toHaveCount(0);
  });

  await test.step('GM grants Dawnbringer and Usurper to the local hunter and opens each skill tree', async () => {
    for (const cls of wave5Mythics) {
      await regBox.locator(`[data-cg-grant="${cls.name}"]`).tap();
      const dlg = modalWin(page, CLASS_UI_WORDS.gmGrantTitle(cls.name));
      await expect(dlg).toBeVisible();
      await dlg.locator('.sys-actions button.primary').tap();
      await expect(dlg).toHaveCount(0);
    }
    await expect(page.locator('#gm-hsum-classes')).toHaveText('2 of 18 held');

    await statusTab(page, 'build');
    const panel = page.locator('#view-status [data-panel="classes"]');
    for (const cls of wave5Mythics) {
      const swapBtn = panel.locator(`[data-cls-swap="${cls.name}"]`);
      if ((await swapBtn.count()) > 0) await swapBtn.tap();
      await expect(panel.locator('[data-cls-active]')).toContainText(cls.name);
      await expect(panel.locator('[data-cls-tree-empty]')).toHaveCount(0);
      const tree = panel.locator(`[data-cls-tree="${cls.name}"]`);
      await expect(tree).toBeVisible();
      if ((await tree.getAttribute('open')) === null) await tree.locator('summary').tap();
      await expect(tree.locator('[data-cls-fork]')).toHaveCount(cls.forks);
      await expect(tree.locator(`[data-cls-node="${cls.rootId}"]`)).toHaveAttribute('data-cls-status', 'buyable');
      await tree.locator(`[data-cls-buy="${cls.rootId}"]`).tap();
      await expect(tree.locator(`[data-cls-node="${cls.rootId}"]`)).toHaveAttribute('data-cls-status', 'owned');
    }
  });
});

test('GM alone grants Berserker at level 1 via Award Job, shows GM typing hint, opens tree, buys root node, keeps level 1 across reload, and grants same Rare to a second hunter (PNV-14)', async ({ device }) => {
  const page = (await device('gm-rare-award')).page;
  await onboardGM(page);
  await dismissAll(page);

  const [firstName, secondName] = await page.evaluate(() => {
    const hs = hunterApp.store.get().hunters;
    return [hs[0].name as string, hs[1].name as string];
  });

  await test.step('GM typing an unearned Rare name in Identity Edit Job shows the Award hint without adding Berserker', async () => {
    await statusTab(page, 'live');
    const statusWin = page.locator('#view-status [data-panel="status-window"]');
    await statusWin.locator('[data-idedit]').tap();
    const idJob = statusWin.locator('[data-f="job"]');
    await idJob.fill('Berserker');
    await idJob.press('Enter');
    await expect(page.locator('#toasts .toast-warning').last()).toContainText(jobRefusalWords('gm')['not-earned']);
    await statusWin.locator('[data-iddone]').tap();
    expect(await page.evaluate(() => Object.keys(hunterApp.store.active().classes))).toEqual(['Tanker']);
  });

  await test.step('GM awards Berserker to a level 1 local hunter via Award Job; Classes panel shows Berserker, Rare, Awakened, locker row, and tree', async () => {
    await go(page, 'gm');
    await gmAction(page, 'award');
    const ed = page.locator('#gm-rw');
    await ed.locator('[data-add="job"]').tap();
    await ed.locator('[data-kind="job"] [data-rw-job]').fill('Berserker');
    await page.locator('#gm-targets label', { hasText: firstName }).locator('input').check();
    await page.locator('#gm-award-go').tap();

    const win = modalWin(page, 'REWARDS ACQUIRED');
    await expect(win).toBeVisible();
    await expect(win).toContainText('Job: Berserker');
    await dismissAll(page);

    await statusTab(page, 'build');
    const panel = page.locator('#view-status [data-panel="classes"]');
    const active = panel.locator('[data-cls-active]');
    await expect(active).toContainText('Berserker');
    await expect(active).toContainText('Rare');
    await expect(active).toContainText(CLASS_UI_WORDS.awakenedBadge);
    await expect(panel.locator('[data-cls-entry="Berserker"]')).toBeVisible();

    const tree = panel.locator('[data-cls-tree="Berserker"]');
    await expect(tree).toBeVisible();
    if ((await tree.getAttribute('open')) === null) await tree.locator('summary').tap();
    await expect(tree.locator('[data-cls-node="zerk-root"]')).toHaveAttribute('data-cls-status', 'buyable');
    await tree.locator('[data-cls-buy="zerk-root"]').tap();
    await expect(tree.locator('[data-cls-node="zerk-root"]')).toHaveAttribute('data-cls-status', 'owned');

    const beforeReload = await page.evaluate(() => {
      const h = hunterApp.store.active();
      return { level: h.level, job: h.job, jobDone: h.jobDone, nodes: h.classes.Berserker?.nodes ?? [] };
    });
    expect(beforeReload).toEqual({ level: 1, job: 'Berserker', jobDone: 'Berserker', nodes: ['zerk-root'] });

    await page.reload();
    await dismissAll(page);
    await statusTab(page, 'build');
    await expect(panel.locator('[data-cls-active]')).toContainText('Berserker');
    const afterReload = await page.evaluate(() => {
      const h = hunterApp.store.active();
      return { level: h.level, job: h.job, jobDone: h.jobDone, nodes: h.classes.Berserker?.nodes ?? [] };
    });
    expect(afterReload).toEqual({ level: 1, job: 'Berserker', jobDone: 'Berserker', nodes: ['zerk-root'] });
  });

  await test.step('same Rare class Berserker can be granted to a second hunter with no uniqueness block', async () => {
    await go(page, 'gm');
    await gmAction(page, 'award');
    const ed = page.locator('#gm-rw');
    await ed.locator('[data-add="job"]').tap();
    await ed.locator('[data-kind="job"] [data-rw-job]').fill('Berserker');
    await page.locator('#gm-targets label', { hasText: secondName }).locator('input').check();
    await page.locator('#gm-award-go').tap();
    await dismissAll(page);

    const both = await page.evaluate(() => hunterApp.store.get().hunters.slice(0, 2).map((h: any) => ({
      level: h.level,
      job: h.job,
      jobDone: h.jobDone,
      hasLocker: Object.hasOwn(h.classes, 'Berserker'),
    })));
    expect(both).toEqual([
      { level: 1, job: 'Berserker', jobDone: 'Berserker', hasLocker: true },
      { level: 1, job: 'Berserker', jobDone: 'Berserker', hasLocker: true },
    ]);
  });
});

test('two-phone room: GM awards Pyromancer to a level 1 player, player sees REWARD RECEIVED with Job: Pyromancer and earned panel, GM board shows the job (PNV-14)', async ({ device }) => {
  const gmDev = await device('gm-rare-room');
  const pDev = await device('p1-rare-room');
  const gm = gmDev.page, p1 = pDev.page;

  await onboardGM(gm);
  await chooseList(gm);
  const code = await createRoom(gm);
  await onboardPlayer(p1, 'Mira Rare', code);
  await chooseList(p1);
  await expect.poll(() => p1.evaluate(() => hunterApp.api.sync.room())).toBe(code);
  await dismissAll(p1, 4);

  await go(gm, 'gm');
  const remoteCard = gm.locator('#gm-board .gm-card.remote', { hasText: 'Mira Rare' });
  await expect(remoteCard).toHaveCount(1);

  await gmAction(gm, 'award');
  const ed = gm.locator('#gm-rw');
  await ed.locator('[data-add="job"]').tap();
  await ed.locator('[data-kind="job"] [data-rw-job]').fill('Pyromancer');
  await gm.locator('#gm-targets label', { hasText: 'Mira Rare' }).locator('input').check();
  await gm.locator('#gm-award-go').tap();

  const win = modalWin(p1, 'REWARD RECEIVED');
  await expect(win).toBeVisible({ timeout: 15_000 });
  await expect(win).toContainText('Job: Pyromancer');
  await dismissAll(p1);

  await statusTab(p1, 'build');
  const panel = p1.locator('#view-status [data-panel="classes"]');
  const active = panel.locator('[data-cls-active]');
  await expect(active).toContainText('Pyromancer');
  await expect(active).toContainText('Rare');
  await expect(active).toContainText(CLASS_UI_WORDS.awakenedBadge);
  await expect(panel.locator('[data-cls-entry="Pyromancer"]')).toBeVisible();
  await expect(panel.locator('[data-cls-tree="Pyromancer"]')).toBeVisible();
  expect(await p1.evaluate(() => ({ level: hunterApp.store.active().level, job: hunterApp.store.active().job, jobDone: hunterApp.store.active().jobDone }))).toEqual({
    level: 1,
    job: 'Pyromancer',
    jobDone: 'Pyromancer',
  });

  await expect(remoteCard).toContainText('Pyromancer', { timeout: 15_000 });
});
