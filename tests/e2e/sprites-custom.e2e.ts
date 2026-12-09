// sprites-custom.e2e.ts: Unit U4 browser tests for easy sprite customization at 360 phone and 1280 desktop widths.
// Covers: player 1-tap presets, Action animation preview, Randomize & Undo, flicker-free in-place picker updates,
// live sync from player to GM battle map without reload (both from Status and from player map token card),
// GM Bestiary Size (1x1/2x2/3x3) + Map sprite + fixed palette note + foot preservation, GM Fight card Sprite (setLook)
// syncing live to player map, and GM-only hidden monster safety.
import {
  LAPTOP,
  SMALL_PHONE,
  createRoom,
  dismissAll,
  expect,
  go,
  onboardPlayer,
  setupDoc,
  setupGoblinDenGM,
  test,
  type Page,
} from './helpers.ts';
import { combat, map, token } from './battle-map-helpers.ts';
import { PNG_HUNTER_WARDROBE } from '../../src/core/registry/sprites/figures.ts';
import { HUNTER_COLORS } from '../../src/core/rules.ts';
import { DEFAULT_SPRITE_LOOK } from '../../src/core/registry/sprites/palettes.ts';

const PLAYER = 'Kai Sprite';

async function setupRoomFight(
  device: (label: string, opts?: { viewport?: { width: number; height: number } }) => Promise<{ page: Page }>,
  viewport: { width: number; height: number },
) {
  const gm = (await device('gm', { viewport })).page;
  const player = (await device('player', { viewport })).page;
  await setupGoblinDenGM(gm);
  const code = await createRoom(gm);
  await onboardPlayer(player, PLAYER, code);
  await expect.poll(() => player.evaluate(() => hunterApp.api.sync.room())).toBe(code);
  await dismissAll(player, 4);
  await go(gm, 'gm');
  await expect(gm.locator('#gm-board .gm-card.remote', { hasText: PLAYER })).toHaveCount(1);

  await go(gm, 'combat');
  await combat(gm).locator('[data-hsel]').selectOption({ label: `${PLAYER} (player phone)` });
  await combat(gm).locator('[data-addh]').tap();
  await combat(gm).locator('[data-qline]').fill('Visible Imp x1, E, skirmisher');
  await combat(gm).locator('[data-qadd]').tap();
  await combat(gm).locator('[data-qline]').fill('Hidden Stalker x1, E, brute');
  await combat(gm).locator('[data-qadd]').tap();
  await combat(gm).locator('[data-start]').tap();
  await expect(map(gm).locator('.mp-tok.now')).toHaveCount(1);

  // Place player at (2, 2), Visible Imp at (4, 2), wall column at x=5, Hidden Stalker behind wall at (8, 2), with fog on.
  const ids = await gm.evaluate(name => {
    let out = { kai: '', visible: '', hidden: '' };
    hunterApp.store.update((d: any) => {
      const f = d.fight;
      const w = f.grid.w, h = f.grid.h;
      const tiles = Array.isArray(f.grid.tiles) ? [...f.grid.tiles] : Array(w * h).fill('floor');
      for (let y = 0; y < h; y += 1) tiles[y * w + 5] = 'wall';
      f.grid = { ...f.grid, tiles };
      f.fog = { sight: 20, seen: '0'.repeat(w * h) };
      const kai = f.rows.find((r: any) => r.name === name);
      const vis = f.rows.find((r: any) => r.name === 'Visible Imp');
      const hid = f.rows.find((r: any) => r.name === 'Hidden Stalker');
      kai.place = { x: 2, y: 2 }; kai.at = f.now; kai.tie = 0;
      vis.place = { x: 4, y: 2 }; vis.at = f.now + 1; vis.tie = 0;
      hid.place = { x: 8, y: 2 }; hid.at = f.now + 2; hid.tie = 0;
      f.currentId = kai.id; f.log = [];
      out = { kai: kai.id, visible: vis.id, hidden: hid.id };
    }, 'test-setup');
    return out;
  }, PLAYER);

  await combat(gm).locator('[data-fview="map"]').tap();
  await setupDoc(player, PLAYER, { x: 2, y: 2 });
  await go(player, 'combat');
  await expect(combat(player).locator('.tb-mine')).toContainText('YOUR TURN');
  await combat(player).locator('[data-fview="map"]').tap();
  await expect(token(gm, ids.kai)).toBeVisible();
  await expect(token(player, ids.kai)).toBeVisible();
  await expect(token(player, ids.visible)).toBeVisible();
  await expect(token(player, ids.hidden)).toHaveCount(0);
  return { gm, player, ids };
}

test.describe('Customizable sprites: player sync, GM bestiary & fight setLook, hidden safety', () => {
  for (const cfg of [
    { label: '360 phone', viewport: SMALL_PHONE },
    { label: '1280 desktop', viewport: LAPTOP },
  ]) {
    test(`player presets/randomize/undo/action + live sync to GM map + GM monster sprite & hidden safety (${cfg.label})`, async ({ device }) => {
      const { gm, player, ids } = await setupRoomFight(device, cfg.viewport);
      const gmTokKai = token(gm, ids.kai);
      const plTokKai = token(player, ids.kai);
      const gmTokVis = token(gm, ids.visible);
      const plTokVis = token(player, ids.visible);
      const gmTokHid = token(gm, ids.hidden);

      await test.step('player opens Appearance from Status, checks layout, uses Preset, Action, Randomize, Undo, Save -> GM map updates live without reload', async () => {
        const stripBefore = await gmTokKai.locator('.mp-strip').evaluate(el => getComputedStyle(el).backgroundImage);
        await go(player, 'status');
        await player.locator('#view-status [data-emblem]').tap();
        const dlg = player.locator('.sys-overlay.show .sys-window');
        await expect(dlg.locator('.cz-pick')).toBeVisible();
        await expect(dlg.locator('[data-cz-thumb][data-fig-ready="1"]')).toHaveCount(8);

        // No sideways overflow; 1280 uses 2-column split, 360 stays single-column with sticky preview.
        const layout = await player.evaluate(() => {
          const win = document.querySelector('.sys-overlay.show .sys-window') as HTMLElement;
          const pick = win.querySelector('.cz-pick') as HTMLElement;
          const cols = getComputedStyle(pick).gridTemplateColumns;
          const saveBtn = win.querySelector('.sys-actions button.primary') as HTMLElement;
          const saveRect = saveBtn.getBoundingClientRect();
          return {
            docOverflow: document.scrollingElement!.scrollWidth - window.innerWidth,
            winOverflow: win.scrollWidth - win.clientWidth,
            display: getComputedStyle(pick).display,
            colCount: cols && cols !== 'none' ? cols.trim().split(/\s+/).length : 1,
            saveInView: saveRect.top >= 0 && saveRect.bottom <= window.innerHeight + 1,
            creditsHref: win.querySelector('[data-cz-credit] a[href="sprites/CREDITS.txt"]')?.getAttribute('href') ?? '',
          };
        });
        expect(layout.docOverflow).toBeLessThanOrEqual(0);
        expect(layout.winOverflow).toBeLessThanOrEqual(0);
        expect(layout.saveInView).toBe(true);
        expect(layout.creditsHref).toBe('sprites/CREDITS.txt');
        if (cfg.viewport.width >= 1100) {
          expect(layout.display).toBe('grid');
          expect(layout.colCount).toBe(2);
        }

        // Tap 1-tap preset Reaper (hunter-necromancer, #ff4d5e, skull) and verify Undo enables.
        const undoBtn = dlg.locator('[data-cz-undo]');
        await expect(undoBtn).toBeDisabled();
        await dlg.locator('[data-preset="reaper"]').tap();
        await expect(dlg.locator('[data-cz-prev-box]')).toHaveAttribute('data-fig-id', 'hunter-necromancer');
        await expect(dlg.locator('[data-cz-prev-box]')).toHaveAttribute('data-fig-color', '#ff4d5e');
        await expect(dlg.locator('[data-preset="reaper"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(undoBtn).toBeEnabled();

        // Action button skips animation under reduced motion, and plays the attack clip under full motion.
        await dlg.locator('[data-cz-action]').tap();
        expect(await dlg.locator('[data-cz-prev-fig]').evaluate(el => el.getAnimations().length)).toBe(0);
        await player.evaluate(() => {
          hunterApp.store.setPrefs({ motion: 'full' });
          document.documentElement.dataset.motion = 'full';
        });
        await dlg.locator('[data-cz-action]').tap();
        const animCount = await dlg.locator('[data-cz-prev-fig]').evaluate(el => el.getAnimations().length);
        expect(animCount).toBeGreaterThanOrEqual(1);
        await player.evaluate(() => {
          hunterApp.store.setPrefs({ motion: 'reduce' });
          document.documentElement.dataset.motion = 'reduce';
        });

        // Randomize changes look, Undo restores Reaper cleanly.
        await dlg.locator('[data-cz-rand]').tap();
        // the preview redraws after the tap; read it until it does (Randomize never repeats the current look)
        await expect.poll(() => dlg.locator('[data-cz-prev-box]').evaluate(el =>
          (el as HTMLElement).dataset.figId === 'hunter-necromancer' && (el as HTMLElement).dataset.figColor === '#ff4d5e')).toBe(false);
        await undoBtn.tap();
        await expect(dlg.locator('[data-cz-prev-box]')).toHaveAttribute('data-fig-id', 'hunter-necromancer');
        await expect(dlg.locator('[data-cz-prev-box]')).toHaveAttribute('data-fig-color', '#ff4d5e');

        // Save -> GM's map updates LIVE without reloading GM.
        await dlg.locator('.sys-actions button.primary').tap();
        await expect(dlg).toHaveCount(0);

        await expect(gmTokKai).toHaveAttribute('data-fig-id', 'hunter-necromancer', { timeout: 10000 });
        await expect.poll(
          () => gmTokKai.locator('.mp-strip').evaluate(el => getComputedStyle(el).backgroundImage),
          { timeout: 10000 },
        ).not.toBe(stripBefore);
      });

      await test.step('player customizes own sprite from Fight map token sheet (and foe sheet has no Appearance button)', async () => {
        await go(player, 'combat');
        await expect(plTokKai).toHaveAttribute('data-fig-id', 'hunter-necromancer', { timeout: 10000 });

        // Foe token sheet has Close but NO Appearance button.
        await plTokVis.tap();
        const sheet = combat(player).locator('.tb-sheet');
        await expect(sheet).toBeVisible();
        await expect(sheet.locator('[data-tb-appear]')).toHaveCount(0);
        await sheet.locator('[data-tbsheetx]').tap();

        // Own token sheet has Appearance beside Close -> pick Huntsman + Mint (#59e6a8) -> Save.
        await plTokKai.tap();
        await expect(sheet.locator('[data-tb-appear]')).toBeVisible();
        await sheet.locator('[data-tb-appear]').tap();
        const dlg = player.locator('.sys-overlay.show .sys-window');
        await expect(dlg.locator('.cz-pick')).toBeVisible();
        await dlg.locator('[data-pf="hunter-huntsman"]').tap();
        await dlg.locator('[data-pc="#59e6a8"]').tap();
        await expect(dlg.locator('[data-cz-prev-box]')).toHaveAttribute('data-fig-id', 'hunter-huntsman');
        await expect(dlg.locator('[data-cz-prev-box]')).toHaveAttribute('data-fig-color', '#59e6a8');
        await dlg.locator('.sys-actions button.primary').tap();
        await expect(dlg).toHaveCount(0);

        // Both player map and GM map reflect hunter-huntsman live without reload.
        await expect(gmTokKai).toHaveAttribute('data-fig-id', 'hunter-huntsman', { timeout: 10000 });
        await expect(plTokKai).toHaveAttribute('data-fig-id', 'hunter-huntsman', { timeout: 10000 });
      });

      await test.step('GM changes visible monster sprite via Fight card Sprite (setLook) -> player map updates live', async () => {
        await gmTokVis.tap();
        const card = combat(gm).locator(`.cmb-card[data-cid="${ids.visible}"]`);
        await expect(card.locator('[data-sprite]')).toBeVisible();
        await card.locator('[data-sprite]').tap();
        const dlg = gm.locator('.sys-overlay.show .sys-window');
        await expect(dlg.locator('.cz-pick[data-cz-mode="monster"]')).toBeVisible();
        await dlg.locator('[data-pf="hunter-assassin"]').tap();
        await dlg.locator('[data-pc="#c79bff"]').tap();
        await expect(dlg.locator('[data-cz-prev-box]')).toHaveAttribute('data-fig-id', 'hunter-assassin');
        await expect(dlg.locator('[data-cz-prev-box]')).toHaveAttribute('data-fig-color', '#c79bff');
        await dlg.locator('.sys-actions button.primary').tap();
        await expect(dlg).toHaveCount(0);

        await expect(gmTokVis).toHaveAttribute('data-fig-id', 'hunter-assassin', { timeout: 10000 });
        await expect(plTokVis).toHaveAttribute('data-fig-id', 'hunter-assassin', { timeout: 10000 });
      });

      await test.step('GM changes hidden monster sprite -> GM map updates, player receives zero hidden monster data', async () => {
        await gmTokHid.tap();
        const card = combat(gm).locator(`.cmb-card[data-cid="${ids.hidden}"]`);
        await expect(card.locator('[data-sprite]')).toBeVisible();
        await card.locator('[data-sprite]').tap();
        const dlg = gm.locator('.sys-overlay.show .sys-window');
        await dlg.locator('[data-pf="enemy-igris"]').tap();
        await dlg.locator('[data-pc="#ff4d5e"]').tap();
        await dlg.locator('.sys-actions button.primary').tap();
        await expect(dlg).toHaveCount(0);

        await expect(gmTokHid).toHaveAttribute('data-fig-id', 'enemy-igris', { timeout: 10000 });
        // Wait briefly for a sync cycle and assert hidden monster never reaches player.
        await player.waitForTimeout(600);
        await expect(token(player, ids.hidden)).toHaveCount(0);
        const docJson = await player.evaluate(() => JSON.stringify(hunterApp.api.sync.doc('fight')));
        expect(docJson).not.toContain(ids.hidden);
        expect(docJson).not.toContain('Hidden Stalker');
        expect(docJson).not.toContain('enemy-igris');
        expect(docJson).not.toContain('#ff4d5e');
      });

      await test.step('identity.pickLook works pre-save without mutating the save, returning look on Save and null on Cancel', async () => {
        const beforeSave = await player.evaluate(() => JSON.stringify(hunterApp.store.get()));

        // Open pickLook with a draft Ranger look (no hunter id) and Save a preset pick.
        const savedPick = player.evaluate(() =>
          hunterApp.api.identity.pickLook({ name: 'Draft Nova', job: 'Ranger', rank: 'E', figure: '', color: '', emblem: '' }),
        );
        const dlg = player.locator('.sys-overlay.show .sys-window:has(.cz-pick)');
        await expect(dlg).toBeVisible();
        await expect(dlg.locator('[data-cz-prev-name]')).toHaveText('Auto (Huntsman)');
        await dlg.locator('[data-preset="arcane"]').tap();
        await expect(dlg.locator('[data-cz-prev-name]')).toHaveText('Adept');
        await dlg.locator('.sys-actions button.primary').tap();
        await expect(dlg).toHaveCount(0);
        expect(await savedPick).toEqual({ figure: 'hunter-adept', color: '#4d8cff', emblem: 'bolt' });

        // Cancel returns null and save remains untouched throughout.
        const cancelledPick = player.evaluate(() =>
          hunterApp.api.identity.pickLook({ name: 'Draft Nova', job: 'Fighter', figure: 'hunter-shocktrooper', color: '#ff6b3d', emblem: 'blade' }),
        );
        await expect(dlg).toBeVisible();
        await dlg.locator('[data-preset="shadow"]').tap();
        await dlg.locator('.sys-actions button:not(.primary)').tap();
        await expect(dlg).toHaveCount(0);
        expect(await cancelledPick).toBeNull();

        const afterSave = await player.evaluate(() => JSON.stringify(hunterApp.store.get()));
        expect(afterSave).toBe(beforeSave);
      });

      await test.step('GM Bestiary Size (2x2 & 3x3) + Map sprite + fixed palette note + saved foot/figure/figureColor', async () => {
        await go(gm, 'bestiary');
        await gm.locator('#view-bestiary [data-new]').tap();
        const maker = gm.locator('.enm-overlay');
        await expect(maker).toBeVisible();
        await maker.locator('#enm-name').fill('Azure Colossus');

        // 3x3 fixed-palette check: Bone Dragon hides color grid and shows Fixed palette note.
        await maker.locator('[data-chips="size"] button', { hasText: '3×3' }).tap();
        await maker.locator('[data-pick-sprite]').tap();
        const dlg3 = gm.locator('.sys-overlay.show .sys-window:has(.cz-pick)');
        await dlg3.locator('[data-pf="enemy-kamish"]').tap();
        await expect(dlg3.locator('[data-cz-fixed-note]')).toBeVisible();
        await expect(dlg3.locator('[data-cz-color-sec]')).toBeHidden();
        await dlg3.locator('.sys-actions button:not(.primary)').tap();
        await expect(dlg3).toHaveCount(0);

        // 2x2 recolorable giant -> Save monster -> verify foot, figure, figureColor persist.
        await maker.locator('[data-chips="size"] button', { hasText: '2×2' }).tap();
        await maker.locator('[data-pick-sprite]').tap();
        const dlg2 = gm.locator('.sys-overlay.show .sys-window:has(.cz-pick)');
        await dlg2.locator('[data-pf="enemy-giant"]').tap();
        await dlg2.locator('[data-pc="#4dd8ff"]').tap();
        await dlg2.locator('.sys-actions button.primary').tap();
        await expect(dlg2).toHaveCount(0);

        await maker.locator('.sys-actions button.primary').tap();
        await expect(maker).toHaveCount(0);

        const saved = await gm.evaluate(() =>
          hunterApp.store.get().monsters.find((m: any) => m.name === 'Azure Colossus'),
        );
        expect(saved).toMatchObject({
          name: 'Azure Colossus',
          foot: { w: 2, h: 2 },
          figure: 'enemy-giant',
          figureColor: '#4dd8ff',
        });
      });

      await test.step('Randomize on a classed hunter with Auto figure seeds from the resolved class figure (ui-feel U4)', async () => {
        const fi = PNG_HUNTER_WARDROBE.indexOf('hunter-adept');
        const ci = HUNTER_COLORS.indexOf(DEFAULT_SPRITE_LOOK.accentHex);
        await player.evaluate(({ fi: figIdx, flen, ci: colIdx, clen }) => {
          const vals = [
            Math.floor(((figIdx + 0.5) / flen) * 0x100000000),
            Math.floor(((colIdx + 0.5) / clen) * 0x100000000),
          ];
          let idx = 0;
          const orig = crypto.getRandomValues.bind(crypto);
          (window as any).__origGRV = orig;
          Object.defineProperty(crypto, 'getRandomValues', {
            configurable: true,
            value: (arr: Uint32Array<ArrayBuffer>) => {
              if (idx < vals.length) { arr[0] = vals[idx++]!; return arr; }
              return orig(arr);
            },
          });
        }, { fi, flen: PNG_HUNTER_WARDROBE.length, ci, clen: HUNTER_COLORS.length });

        const picked = player.evaluate(() =>
          hunterApp.api.identity.pickLook({ name: 'Mage Auto', job: 'Mage', rank: 'E', figure: '', color: '', emblem: '' }),
        );
        const dlg = player.locator('.sys-overlay.show .sys-window:has(.cz-pick)');
        await expect(dlg).toBeVisible();
        await expect(dlg.locator('[data-cz-prev-name]')).toHaveText('Auto (Adept)');
        await dlg.locator('[data-cz-rand]').tap();
        const chosenFig = await dlg.locator('[data-pf][aria-pressed="true"]').getAttribute('data-pf');
        expect(chosenFig).not.toBe('hunter-adept');
        await dlg.locator('.sys-actions button:not(.primary)').tap();
        await expect(dlg).toHaveCount(0);
        expect(await picked).toBeNull();
        await player.evaluate(() => {
          if ((window as any).__origGRV) {
            Object.defineProperty(crypto, 'getRandomValues', { configurable: true, value: (window as any).__origGRV });
          }
        });
      });
    });
  }
});
