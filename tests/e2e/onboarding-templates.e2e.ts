// onboarding-templates.e2e.ts: Unit U3 browser tests for the unified Template / Scratch hunter builder
// and System Awakening card across invite-link and direct entry at 360px phone and 1280px desktop.
import type { Locator } from '@playwright/test';
import {
  LAPTOP,
  ROOM_CODE,
  SMALL_PHONE,
  expect,
  go,
  openApp,
  test,
  type Page,
} from './helpers.ts';
import { AWAKENING_WORDS, BUILDER_WORDS } from '../../src/core/first-run.ts';
import { previewStarterHunter } from '../../src/core/hunter/templates.ts';
import { RULES } from '../../src/core/rules.ts';

const OB = '.ob-overlay';

async function dismissGatePopup(page: Page, mouse: boolean): Promise<void> {
  const gate = page.locator('.sys-overlay.show', { hasText: 'A GATE HAS APPEARED' });
  await expect(gate).toBeVisible();
  const id = await gate.locator('.sys-window').first().getAttribute('aria-labelledby');
  const btn = gate.locator('.sys-actions button.primary').first();
  if (mouse) await btn.click();
  else await btn.tap();
  await expect(id ? page.locator(`.sys-overlay.show .sys-window[aria-labelledby="${id}"]`) : gate).toHaveCount(0);
}

for (const cfg of [
  { label: '360 phone', viewport: SMALL_PHONE, mouse: false },
  { label: '1280 desktop', viewport: LAPTOP, mouse: true },
]) {
  test(`invite Template build + direct Scratch build with live preview and Appearance (${cfg.label})`, async ({ device }) => {
    const devOpts = { viewport: cfg.viewport, mouse: cfg.mouse };
    const tap = async (loc: Locator) => (cfg.mouse ? loc.click() : loc.tap());

    // GM creates a live room via the fast U1 modal.
    const gm = (await device(`gm-${cfg.label}`, devOpts)).page;
    await openApp(gm);
    await tap(gm.locator(`${OB} [data-gm]`));
    await tap(gm.locator(`${OB} [data-obcreate]`));
    await expect(gm.locator('#view-room [data-roomcode]')).toHaveText(ROOM_CODE);
    const code = ((await gm.locator('#view-room [data-roomcode]').textContent()) ?? '').replace(/\s+/g, '').trim();
    await tap(gm.locator('#view-room [data-opentable]'));
    await expect(gm.locator('#view-gm')).toBeVisible();

    await test.step('invited player sees 6 animated template cards, picks Assassin, rolls name, recolors, and joins geared', async () => {
      const p1 = (await device(`invite-tpl-${cfg.label}`, devOpts)).page;
      await openApp(p1, `/?room=${code}`);
      await expect(p1.locator(`${OB} h2`)).toHaveText(BUILDER_WORDS.titleInvite);
      await expect(p1.locator(`${OB} [data-roomchip]`)).toHaveText(code);
      await expect(p1.locator(`${OB} [data-check]`)).toContainText(/found/i);
      await expect(p1.locator(`${OB} [data-ob-tpl-thumb][data-fig-ready="1"]`)).toHaveCount(6);

      // Verify zero horizontal overflow on builder
      expect(await p1.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

      // Pick Assassin template -> readout updates to Iron Dagger + Dagger Rush
      await tap(p1.locator(`${OB} [data-tpl="assassin"]`));
      await expect(p1.locator(`${OB} [data-ob-hero-title]`)).toContainText('Assassin');
      await expect(p1.locator(`${OB} [data-ob-readout]`)).toContainText('Iron Dagger');
      await expect(p1.locator(`${OB} [data-ob-readout]`)).toContainText('Dagger Rush');

      // Roll name + recolor with inline palette dot
      await tap(p1.locator(`${OB} [data-roll-name]`));
      await expect(p1.locator(`${OB} [data-name]`)).not.toHaveValue('');
      const rolledName = (await p1.locator(`${OB} [data-name]`).inputValue()).trim();
      await tap(p1.locator(`${OB} [data-ob-color="#59e6a8"]`));
      await expect(p1.locator(`${OB} [data-ob-color="#59e6a8"]`)).toHaveAttribute('aria-pressed', 'true');

      // Awaken and join -> Awakening card -> Open my sheet
      await tap(p1.locator(`${OB} [data-go]`));
      const awake = p1.locator(OB, { has: p1.locator('[data-ob-awakened]') });
      await expect(awake).toBeVisible();
      await expect(awake.locator('h2')).toHaveText(AWAKENING_WORDS.title);
      await expect(awake).toContainText(AWAKENING_WORDS.rankBadge);
      await expect(awake.locator('[data-obnext] [data-k=join] > span:last-child')).toHaveText(`Done: In room ${code}.`);
      await tap(awake.locator('[data-obsheet]'));
      await expect(p1.locator(OB)).toHaveCount(0);
      await dismissGatePopup(p1, cfg.mouse);

      const snap = await p1.evaluate(() => {
        const h = hunterApp.store.active();
        return {
          name: h.name,
          job: h.job,
          items: h.items.length,
          equippedWeapon: Boolean(h.equipped.weapon),
          skills: h.skills.map((s: any) => s.name),
          spent: Object.values(h.spent || {}).reduce((a: number, b: any) => a + Number(b || 0), 0),
          color: h.color,
          figure: h.figure,
          room: hunterApp.api.sync.room(),
        };
      });
      expect(snap).toEqual({
        name: rolledName,
        job: 'Assassin',
        items: 2,
        equippedWeapon: true,
        skills: ['Dagger Rush'],
        spent: 12,
        color: '#59e6a8',
        figure: 'hunter-assassin',
        room: code,
      });

      // GM board sees the newly awakened hunter live.
      await expect(gm.locator('#gm-board .gm-card.remote', { hasText: rolledName })).toHaveCount(1, { timeout: 15_000 });
    });

    await test.step('direct From scratch preserves name across mode toggle, updates live readout, opens Appearance pickLook, and saves parity kit', async () => {
      const p2 = (await device(`direct-scratch-${cfg.label}`, devOpts)).page;
      await openApp(p2);
      await tap(p2.locator(`${OB} [data-player]`));
      await expect(p2.locator(`${OB} h2`)).toHaveText(BUILDER_WORDS.titleDirect);

      // Type name first, then switch to From scratch -> name stays intact.
      await p2.locator(`${OB} [data-name]`).fill('Sora Scratch');
      await tap(p2.locator(`${OB} [data-ob-mode="scratch"]`));
      await expect(p2.locator(`${OB} [data-ob-pane="scratch"]`)).toBeVisible();
      await expect(p2.locator(`${OB} [data-name]`)).toHaveValue('Sora Scratch');

      // Pick Mage class chip, test Auto-fill, Reset, and manual +4 allocations.
      await tap(p2.locator(`${OB} [data-scratch-job="Mage"]`));
      await expect(p2.locator(`${OB} [data-ob-readout]`)).toContainText('Arc Bolt');
      const mageMana = previewStarterHunter({ name: 'Sora Scratch', templateId: 'mage' }, RULES).sheet.sheet.manaMax;
      await tap(p2.locator(`${OB} [data-scratch-auto]`));
      await expect(p2.locator(`${OB} [data-scratch-left]`)).toHaveText('Ability points: 0 left');
      await expect(p2.locator(`${OB} [data-ob-readout]`)).toContainText(`Mana ${mageMana}`);

      await tap(p2.locator(`${OB} [data-scratch-reset]`));
      await expect(p2.locator(`${OB} [data-scratch-left]`)).toHaveText('Ability points: 12 left');
      await tap(p2.locator(`${OB} [data-st-inc4="pow"]`));
      await tap(p2.locator(`${OB} [data-st-inc4="ctl"]`));
      await tap(p2.locator(`${OB} [data-st-inc4="vit"]`));
      await expect(p2.locator(`${OB} [data-scratch-left]`)).toHaveText('Ability points: 0 left');
      await expect(p2.locator(`${OB} [data-st-val="pow"]`)).toHaveText('POW 14');
      await expect(p2.locator(`${OB} [data-st-val="vit"]`)).toHaveText('VIT 14');

      // Open full Appearance picker (identity.pickLook) pre-save, pick Sovereign preset, Save.
      await tap(p2.locator(`${OB} [data-ob-appearance]`));
      const appDlg = p2.locator('.sys-overlay.show .sys-window:has(.cz-pick)');
      await expect(appDlg).toBeVisible();
      await tap(appDlg.locator('[data-preset="sovereign"]'));
      await tap(appDlg.locator('.sys-actions button.primary'));
      await expect(appDlg).toHaveCount(0);

      // Verify zero horizontal overflow on Scratch builder
      expect(await p2.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

      // Awaken solo -> Awakening card -> Open my sheet
      await tap(p2.locator(`${OB} [data-go]`));
      const awake = p2.locator(OB, { has: p2.locator('[data-ob-awakened]') });
      await expect(awake).toBeVisible();
      await tap(awake.locator('[data-obsheet]'));
      await expect(p2.locator(OB)).toHaveCount(0);
      await dismissGatePopup(p2, cfg.mouse);

      const snap = await p2.evaluate(() => {
        const h = hunterApp.store.active();
        return {
          name: h.name,
          job: h.job,
          pow: h.stats.pow,
          ctl: h.stats.ctl,
          vit: h.stats.vit,
          items: h.items.length,
          skills: h.skills.map((s: any) => s.name),
          figure: h.figure,
          color: h.color,
          emblem: h.emblem,
        };
      });
      expect(snap).toEqual({
        name: 'Sora Scratch',
        job: 'Mage',
        pow: 14,
        ctl: 14,
        vit: 14,
        items: 2,
        skills: ['Arc Bolt'],
        figure: 'hunter-assassin-female',
        color: '#ffc94d',
        emblem: 'crown',
      });

      // Zero GM-only controls visible on Status
      await go(p2, 'status');
      await expect(p2.locator('a[href="#/gm"]:visible')).toHaveCount(0);
      await expect(p2.locator('.gm-only:visible')).toHaveCount(0);
    });
  });
}
