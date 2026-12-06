// sprites-map.e2e.ts: Unit 5b browser tests for standing cut 1 figures on the battle map at 360 phone and 1280
// desktop widths (figure mount, disc fallback, failed-fetch single report, grounded rings and overlays, paint order,
// row-0 top margin, multi-frame idle with per-id phase vs 1-frame idle vs reduced motion, down look, and targeting).
import { PNG_SPRITE_BY_ID } from '../../src/core/registry/sprites/png-manifest.ts';
import {
  LAPTOP,
  SMALL_PHONE,
  chooseList,
  createRoom,
  dismissAll,
  expect,
  go,
  onboardPlayer,
  setupGoblinDenGM,
  startGoblinDenFight,
  test,
  type Page,
} from './helpers.ts';

async function setupMixedFigureFight(page: Page) {
  await setupGoblinDenGM(page);
  await chooseList(page);
  await startGoblinDenFight(page);
  return page.evaluate(() => {
    const app = (window as any).hunterApp;
    let out: { brakk: string; mira: string; igris: string; goblin: string } = {
      brakk: '',
      mira: '',
      igris: '',
      goblin: '',
    };
    app.store.update((d: any) => {
      const brakkH = d.hunters.find((h: any) => h.name === 'Brakk Ironhide');
      const miraH = d.hunters.find((h: any) => h.name === 'Mira Vale');
      brakkH.figure = 'hunter-adept';
      brakkH.color = '#4dd8ff';
      brakkH.emblem = 'crown';
      miraH.figure = 'hunter-necromancer';
      miraH.color = '';
      miraH.emblem = '';

      const f = d.fight;
      const brakk = f.rows.find((r: any) => r.name === 'Brakk Ironhide');
      const mira = f.rows.find((r: any) => r.name === 'Mira Vale');
      const foes = f.rows.filter((r: any) => r.side === 'foe');
      const igris = foes[0];
      const goblin = foes[1];

      // Give foe 0 the locked enemy-igris figure + overlays (shield, stagger, status, taunt, channel).
      igris.name = 'Blood-Red Commander Igris';
      igris.origin.figure = 'enemy-igris';
      igris.origin.type = 'Undead';
      igris.place = { x: 4, y: 1 };
      igris.shield = { amount: 20, until: f.now + 2000 };
      igris.stagger = { fill: 40, max: 100, hit: 25 };
      igris.statuses = [{
        key: 'burning',
        def: { label: 'Burning', desc: 'Takes fire damage.', ops: [] },
        until: f.now + 2000,
        stacks: 1,
        source: { id: brakk.id, tier: 1 },
      }];
      igris.taunt = { by: brakk.id, until: f.now + 2000 };
      igris.channel = { ability: igris.abilities[0].id, aim: brakk.id, charge: 2, state: 'holding' };

      // Keep foe 1 without a figure (disc fallback).
      goblin.name = 'Goblin';
      delete goblin.origin.figure;
      goblin.place = { x: 4, y: 3 };

      // Mira on row 0 (necromancer topOverhang > 20 px), Brakk on row 2 and acting now.
      mira.place = { x: 2, y: 0 };
      brakk.place = { x: 3, y: 1 };
      brakk.at = f.now;
      brakk.tie = 0;
      f.currentId = brakk.id;
      // Place Brakk on row 2 after putting Mira on row 0 and Igris on row 1 so rows strictly order 0 < 1 < 2 < 3.
      brakk.place = { x: 3, y: 2 };
      // Move any extra rows out of the way.
      f.rows
        .filter((r: any) => ![brakk, mira, igris, goblin].includes(r))
        .forEach((r: any, idx: number) => {
          r.place = { x: 8, y: 2 + idx };
        });

      out = { brakk: brakk.id, mira: mira.id, igris: igris.id, goblin: goblin.id };
    }, 'test-setup');
    return out;
  });
}

test.describe('Unit 5b: standing figures on the battle map', () => {
  for (const cfg of [
    { label: '360 phone', viewport: SMALL_PHONE },
    { label: '1280 desktop', viewport: LAPTOP },
  ]) {
    test(`renders figures, disc fallback, overlays, paint order, facing, top margin, and targeting at ${cfg.label}`, async ({
      device,
    }) => {
      const dev = await device(cfg.label, { viewport: cfg.viewport });
      const page = dev.page;
      const ids = await setupMixedFigureFight(page);

      const combat = page.locator('#view-combat');
      await combat.locator('[data-fview="map"]').tap();
      const map = combat.locator('[data-mapbox]');
      const tok = (id: string) => map.locator(`[data-tok="${id}"]`);

      // Wait for baked figures to swap in (never sleep).
      await expect(tok(ids.brakk)).toHaveClass(/\bfig\b/);
      await expect(tok(ids.mira)).toHaveClass(/\bfig\b/);
      await expect(tok(ids.igris)).toHaveClass(/\bfig\b/);

      // Unfigured token keeps its disc cleanly.
      await expect(tok(ids.goblin)).not.toHaveClass(/\bfig\b/);

      // Refit the map now that row-0 Mira (necromancer) is on screen, then inspect layout.
      await map.locator('[data-frame]').dblclick({ position: { x: 4, y: 4 } });

      const metrics = await page.evaluate(rowIds => {
        const box = document.querySelector('#view-combat [data-mapbox]')!;
        const frame = box.querySelector('[data-frame]')!.getBoundingClientRect();
        const tokensLayer = box.querySelector('[data-tokens]')!;
        const read = (id: string) => {
          const el = box.querySelector(`[data-tok="${id}"]`) as HTMLElement;
          const disc = el.querySelector('.mp-disc') as HTMLElement;
          const stag = el.querySelector('.mp-stag') as HTMLElement;
          const fig = el.querySelector('.mp-fig') as HTMLElement;
          const strip = el.querySelector('.mp-strip') as HTMLElement;
          const ic = el.querySelector('.mp-ic') as HTMLElement;
          const lbl = el.querySelector('.mp-lbl') as HTMLElement;
          const dot = el.querySelector('.mp-dot') as HTMLElement;
          const pips = el.querySelector('.mp-pips') as HTMLElement | null;
          const figCs = getComputedStyle(fig);
          const stripCs = getComputedStyle(strip);
          return {
            hasFigClass: el.classList.contains('fig'),
            figId: el.dataset.figId ?? null,
            figTopVar: el.style.getPropertyValue('--fig-top'),
            zIndex: Number(el.style.zIndex || 0),
            figParentIsDisc: fig.parentElement === disc,
            figAfterStag: stag.nextElementSibling === fig,
            figPointerEvents: figCs.pointerEvents,
            figDisplay: figCs.display,
            figTransform: figCs.transform,
            stripBg: stripCs.backgroundImage,
            stripRender: stripCs.imageRendering,
            icDisplay: getComputedStyle(ic).display,
            icVisibility: getComputedStyle(ic).visibility,
            lblDisplay: getComputedStyle(lbl).display,
            lblVisibility: getComputedStyle(lbl).visibility,
            discWidth: parseFloat(getComputedStyle(disc).width),
            dotLeft: getComputedStyle(dot).left,
            dotBottom: getComputedStyle(dot).bottom,
            pipsDisplay: pips ? getComputedStyle(pips).display : null,
            figRectTop: fig.getBoundingClientRect().top,
            tokRect: el.getBoundingClientRect(),
          };
        };
        return {
          isolation: getComputedStyle(tokensLayer).isolation,
          frameTop: frame.top,
          scrollOverflow: document.scrollingElement!.scrollWidth - window.innerWidth,
          brakk: read(rowIds.brakk),
          mira: read(rowIds.mira),
          igris: read(rowIds.igris),
          goblin: read(rowIds.goblin),
        };
      }, ids);

      // No horizontal overflow at either 360 or 1280.
      expect(metrics.scrollOverflow).toBeLessThanOrEqual(0);
      expect(metrics.isolation).toBe('isolate');

      // Token DOM contract (Fable Ruling B): .mp-fig inside .mp-disc after .mp-stag, pointer-events:none,
      // blob strip background, pixelated rendering, and .mp-ic/.mp-lbl hidden by visibility (never display:none).
      for (const t of [metrics.brakk, metrics.mira, metrics.igris]) {
        expect(t.hasFigClass).toBe(true);
        expect(t.figParentIsDisc).toBe(true);
        expect(t.figAfterStag).toBe(true);
        expect(t.figPointerEvents).toBe('none');
        expect(t.figDisplay).toBe('block');
        expect(t.stripBg).toContain('blob:');
        expect(t.stripRender).toBe('pixelated');
        expect(t.icVisibility).toBe('hidden');
        expect(t.lblVisibility).toBe('hidden');
        expect(t.discWidth).toBe(34);
        expect(t.figTopVar).toMatch(/^-\d+px$/);
      }
      // Brakk and Igris have icons (not [hidden]), so .mp-ic stays non-display:none; Mira has no emblem, so .mp-lbl stays non-display:none.
      expect(metrics.brakk.icDisplay).not.toBe('none');
      expect(metrics.igris.icDisplay).not.toBe('none');
      expect(metrics.mira.lblDisplay).not.toBe('none');

      // Disc fallback stays a plain disc.
      expect(metrics.goblin.hasFigClass).toBe(false);
      expect(metrics.goblin.figDisplay).toBe('none');
      expect(metrics.goblin.icVisibility).toBe('visible');

      // Facing: party right (none), foe left (scaleX(-1) -> matrix(-1, 0, 0, 1, 0, 0)).
      expect(metrics.brakk.figTransform).toBe('none');
      expect(metrics.mira.figTransform).toBe('none');
      expect(metrics.igris.figTransform).toBe('matrix(-1, 0, 0, 1, 0, 0)');

      // Overlays on Igris: dot bottom-left, channel pips horizontal flex row.
      expect(metrics.igris.dotLeft).toBe('-2px');
      expect(metrics.igris.dotBottom).toBe('-2px');
      expect(metrics.igris.pipsDisplay).toBe('flex');

      // Paint order strictly increases down the rows: Mira (y=0) < Igris (y=1) < Brakk (y=2) < Goblin (y=3).
      expect(metrics.mira.zIndex).toBeLessThan(metrics.igris.zIndex);
      expect(metrics.igris.zIndex).toBeLessThan(metrics.brakk.zIndex);
      expect(metrics.brakk.zIndex).toBeLessThan(metrics.goblin.zIndex);

      // Row-0 figure top margin: Mira's necromancer standing head AND row-0 current turn chevron stay inside the map frame top.
      expect(metrics.mira.figRectTop + 16).toBeGreaterThanOrEqual(metrics.frameTop - 1);

      // Make row-0 Mira (necromancer) the current token, refit, and verify her turn chevron sits strictly inside the map frame top (MUST 2).
      await page.evaluate(miraId => {
        const app = (window as any).hunterApp;
        app.store.update((d: any) => {
          const f = d.fight;
          const mira = f.rows.find((r: any) => r.id === miraId);
          mira.at = f.now;
          mira.tie = 0;
          f.currentId = miraId;
        }, 'test-row0-cur');
      }, ids.mira);
      await expect(tok(ids.mira)).toHaveClass(/\bnow\b/);
      await map.locator('[data-frame]').dblclick({ position: { x: 4, y: 4 } });
      const row0Cur = await page.evaluate(miraId => {
        const box = document.querySelector('#view-combat [data-mapbox]')!;
        const frame = box.querySelector('[data-frame]')!.getBoundingClientRect();
        const el = box.querySelector(`[data-tok="${miraId}"]`) as HTMLElement;
        const tokRect = el.getBoundingClientRect();
        const figTopPx = parseFloat(el.style.getPropertyValue('--fig-top'));
        const scale = tokRect.height / 40;
        const chevronTop = tokRect.top + figTopPx * scale;
        return { frameTop: frame.top, chevronTop };
      }, ids.mira);
      expect(row0Cur.chevronTop).toBeGreaterThanOrEqual(row0Cur.frameTop - 0.5);

      // Put Brakk back as current token before testing targeting tap.
      await page.evaluate(brakkId => {
        const app = (window as any).hunterApp;
        app.store.update((d: any) => {
          d.fight.currentId = brakkId;
        }, 'test-restore-cur');
      }, ids.brakk);
      await expect(tok(ids.brakk)).toHaveClass(/\bnow\b/);

      // Taps and targeting work unchanged through the figure token (pointer-events: none on art).
      await map.locator('[data-hot] [data-ab]').first().tap();
      await tok(ids.igris).tap();
      await expect(map.locator('[data-words]')).toContainText('Blood-Red Commander Igris');
    });
  }

  test('runs multi-frame idles with distinct per-id phase, keeps 1-frame idles still, and honors reduced motion and down look', async ({
    device,
  }) => {
    const dev = await device('motion', { viewport: LAPTOP });
    const page = dev.page;
    await setupGoblinDenGM(page);
    await chooseList(page);
    await startGoblinDenFight(page);

    // Put two hunter-adepts (21-frame idle, has down clip) and one enemy-flayed-ghost (1-frame idle, no down clip) on map.
    const ids = await page.evaluate(() => {
      const app = (window as any).hunterApp;
      app.store.setPrefs({ motion: 'full' });
      let out = { adept1: '', adept2: '', stillFig: '' };
      app.store.update((d: any) => {
        const f = d.fight;
        const hRows = f.rows.filter((r: any) => r.kind === 'hunter');
        for (const r of hRows.slice(0, 2)) {
          const hid = r.holder?.hunterId;
          const h = d.hunters.find((x: any) => (hid ? x.id === hid : x.name === r.name));
          if (h) h.figure = 'hunter-adept';
        }
        hRows[0].place = { x: 2, y: 2 };
        hRows[1].place = { x: 4, y: 2 };
        // Give the first foe a 1-frame figure (enemy-flayed-ghost, no down clip) to contrast with 21-frame adept.
        const foe = f.rows.find((r: any) => r.side === 'foe');
        foe.origin.figure = 'enemy-flayed-ghost';
        foe.place = { x: 6, y: 2 };
        out = {
          adept1: hRows[0].id,
          adept2: hRows[1].id,
          stillFig: foe.id,
        };
      }, 'test-setup');
      return out;
    });

    await page.locator('#view-combat [data-fview="map"]').tap();
    const map = page.locator('#view-combat [data-mapbox]');
    const tok = (id: string) => map.locator(`[data-tok="${id}"]`);

    await expect(tok(ids.adept1)).toHaveAttribute('data-fig-id', 'hunter-adept');
    await expect(tok(ids.adept2)).toHaveAttribute('data-fig-id', 'hunter-adept');
    await expect(tok(ids.stillFig)).toHaveAttribute('data-fig-id', 'enemy-flayed-ghost');

    const animInfo = await page.evaluate(rowIds => {
      const box = document.querySelector('#view-combat [data-mapbox]')!;
      const info = (id: string) => {
        const strip = box.querySelector(`[data-tok="${id}"] .mp-strip`) as HTMLElement;
        const anims = strip.getAnimations().filter(a => a.playState === 'running');
        const timing = anims[0]?.effect?.getTiming();
        return {
          count: anims.length,
          iterations: timing?.iterations ?? null,
          delay: timing?.delay ?? null,
        };
      };
      // MUST 1 proof: set anim.currentTime inside two different holds of adept1's 21-frame idle and verify computed transform advances.
      const adeptStrip = box.querySelector(`[data-tok="${rowIds.adept1}"] .mp-strip`) as HTMLElement;
      const anim = adeptStrip.getAnimations().find(a => a.playState === 'running')!;
      anim.pause();
      anim.currentTime = 50;
      const cellAt50 = getComputedStyle(adeptStrip).transform;
      anim.currentTime = 550;
      const cellAt550 = getComputedStyle(adeptStrip).transform;
      anim.play();
      return {
        adept1: info(rowIds.adept1),
        adept2: info(rowIds.adept2),
        stillFig: info(rowIds.stillFig),
        cellAt50,
        cellAt550,
      };
    }, ids);

    // Multi-frame idles loop infinitely with distinct negative phase delays and visibly step across strip cells.
    expect(animInfo.adept1.count).toBe(1);
    expect(animInfo.adept1.iterations).toBe(Infinity);
    expect(Number(animInfo.adept1.delay)).toBeLessThanOrEqual(0);
    expect(animInfo.adept2.count).toBe(1);
    expect(animInfo.adept2.iterations).toBe(Infinity);
    expect(animInfo.adept1.delay).not.toBe(animInfo.adept2.delay);
    expect(animInfo.cellAt50).not.toBe(animInfo.cellAt550);

    // 1-frame idle runs zero animations.
    expect(animInfo.stillFig.count).toBe(0);

    // Switching to reduced motion stops all idle animations; down look applies real down frame vs dim fallback.
    const reducedAndDown = await page.evaluate(rowIds => {
      const app = (window as any).hunterApp;
      app.store.setPrefs({ motion: 'reduce' });
      app.store.update((d: any) => {
        const r1 = d.fight.rows.find((r: any) => r.id === rowIds.adept1);
        const r2 = d.fight.rows.find((r: any) => r.id === rowIds.adept2);
        const hid2 = r2.holder?.hunterId;
        const h2 = d.hunters.find((x: any) => (hid2 ? x.id === hid2 : x.name === r2.name));
        if (h2) h2.figure = 'hunter-assassin';
        r1.life = { at: 'dead' };
        r2.life = { at: 'dead' };
      }, 'test-setup');
      return true;
    }, ids);
    expect(reducedAndDown).toBe(true);

    // Wait for the rAF redraw to apply .down and swap adept2 to hunter-assassin.
    await expect(tok(ids.adept1)).toHaveClass(/\bdown\b/);
    await expect(tok(ids.adept2)).toHaveAttribute('data-fig-id', 'hunter-assassin');

    const after = await page.evaluate(rowIds => {
      const box = document.querySelector('#view-combat [data-mapbox]')!;
      const read = (id: string) => {
        const el = box.querySelector(`[data-tok="${id}"]`) as HTMLElement;
        const fig = el.querySelector('.mp-fig') as HTMLElement;
        const strip = el.querySelector('.mp-strip') as HTMLElement;
        return {
          running: strip.getAnimations().filter(a => a.playState === 'running').length,
          hasDown: fig.classList.contains('has-down'),
          figOpacity: parseFloat(getComputedStyle(fig).opacity),
          stripTransform: strip.style.transform,
          stripComputed: getComputedStyle(strip).transform,
        };
      };
      return {
        adept1: read(rowIds.adept1),
        assassinDown: read(rowIds.adept2),
        stillFig: read(rowIds.stillFig),
      };
    }, ids);

    // Under reduced motion, zero strip animations run.
    expect(after.adept1.running).toBe(0);
    expect(after.assassinDown.running).toBe(0);
    expect(after.stillFig.running).toBe(0);
    // hunter-adept has a down clip -> holds last down cell cleanly without fallback dimming.
    expect(after.adept1.hasDown).toBe(true);
    expect(after.adept1.figOpacity).toBe(1);
    expect(after.adept1.stripTransform).toMatch(/^translateX\(-\d+px\)$/);
    // hunter-assassin has no down clip -> dims and shifts down 4 px.
    expect(after.assassinDown.hasDown).toBe(false);
    expect(after.assassinDown.figOpacity).toBeLessThan(0.5);
    expect(after.assassinDown.stripComputed).toBe('matrix(1, 0, 0, 1, 0, 4)');
  });

  test('failed PNG fetch keeps disc fallback on the map, reports once, does not refetch on redraw, and retries when back online', async ({
    device,
  }) => {
    const dev = await device('fail-map', {
      viewport: SMALL_PHONE,
      blockServiceWorker: true,
      allowConsole: [/\[sprites:enemy-igris\]/, /Failed to load resource: the server responded with a status of 500/],
    });
    const page = dev.page;
    const igrisFirst = PNG_SPRITE_BY_ID['enemy-igris']!.files[0]!;
    let failIgris = true;
    let igrisFetches = 0;
    await page.route(`**/${igrisFirst}`, route => {
      igrisFetches += 1;
      if (failIgris) return route.fulfill({ status: 500, body: 'fail' });
      return route.continue();
    });

    const ids = await setupMixedFigureFight(page);
    await page.locator('#view-combat [data-fview="map"]').tap();
    const map = page.locator('#view-combat [data-mapbox]');
    const tok = (id: string) => map.locator(`[data-tok="${id}"]`);

    // Hunters still load and show their figures.
    await expect(tok(ids.brakk)).toHaveClass(/\bfig\b/);
    await expect(tok(ids.mira)).toHaveClass(/\bfig\b/);
    await expect.poll(() => igrisFetches).toBe(1);

    // Trigger another redraw while igris is failed; igris stays a disc, warns once, and does NOT refetch (SHOULD 5).
    await map.locator('[data-grid]').tap();
    await expect(tok(ids.igris)).not.toHaveClass(/\bfig\b/);
    await expect(tok(ids.igris).locator('.mp-ic')).toBeVisible();
    expect(igrisFetches).toBe(1);
    expect(dev.errors.filter(e => e.includes('[sprites:enemy-igris]'))).toHaveLength(1);

    // Back online + redraw retries cleanly and mounts the figure.
    failIgris = false;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await map.locator('[data-grid]').tap();
    await expect(tok(ids.igris)).toHaveClass(/\bfig\b/);
    expect(igrisFetches).toBe(2);
  });
});

test.describe('Unit 6: action cue, facing flip, hitstop, contact delay, target hurt, and move clip', () => {
  test('attacker flips toward target, plays action clip with 50 ms hitstop, delays rising damage and target hurt to contact, and nightgaunt plays move clip', async ({
    device,
  }) => {
    const dev = await device('action-cue', { viewport: LAPTOP });
    const page = dev.page;
    await setupGoblinDenGM(page);
    await chooseList(page);
    await startGoblinDenFight(page);

    // Place Brakk (hunter-assassin) at (4, 2) facing right by default, Igris to his LEFT at (3, 2) so attacking flips Brakk left,
    // and Nightgaunt at (6, 2) with plenty of room to walk.
    const ids = await page.evaluate(() => {
      const app = (window as any).hunterApp;
      app.store.setPrefs({ motion: 'full' });
      let out = { brakk: '', igris: '', nightgaunt: '' };
      app.store.update((d: any) => {
        const brakkH = d.hunters.find((h: any) => h.name === 'Brakk Ironhide');
        brakkH.figure = 'hunter-assassin';
        const f = d.fight;
        const brakk = f.rows.find((r: any) => r.name === 'Brakk Ironhide');
        const foes = f.rows.filter((r: any) => r.side === 'foe');
        const igris = foes[0];
        const ng = foes[1];

        brakk.place = { x: 4, y: 2 };
        brakk.at = f.now;
        brakk.tie = 0;
        f.currentId = brakk.id;

        igris.name = 'Blood-Red Commander Igris';
        igris.origin.figure = 'enemy-igris';
        igris.place = { x: 3, y: 2 };
        igris.life = { at: 'up', hp: igris.sheet.hpMax };

        ng.name = 'Head Usher';
        ng.origin.figure = 'enemy-nightgaunt';
        ng.place = { x: 6, y: 2 };
        ng.life = { at: 'up', hp: ng.sheet.hpMax };

        f.rows
          .filter((r: any) => ![brakk, igris, ng].includes(r))
          .forEach((r: any, idx: number) => {
            r.place = { x: 9, y: 1 + idx };
          });
        out = { brakk: brakk.id, igris: igris.id, nightgaunt: ng.id };
      }, 'test-setup');
      return out;
    });

    await page.locator('#view-combat [data-fview="map"]').tap();
    const map = page.locator('#view-combat [data-mapbox]');
    const tok = (id: string) => map.locator(`[data-tok="${id}"]`);

    await expect(tok(ids.brakk)).toHaveAttribute('data-fig-id', 'hunter-assassin');
    await expect(tok(ids.igris)).toHaveAttribute('data-fig-id', 'enemy-igris');
    await expect(tok(ids.nightgaunt)).toHaveAttribute('data-fig-id', 'enemy-nightgaunt');

    // Initially Brakk faces right (none) and Igris faces left.
    const initFacing = await page.evaluate(rowIds => {
      const box = document.querySelector('#view-combat [data-mapbox]')!;
      const figOf = (id: string) => getComputedStyle(box.querySelector(`[data-tok="${id}"] .mp-fig`) as HTMLElement).transform;
      return { brakk: figOf(rowIds.brakk), igris: figOf(rowIds.igris) };
    }, ids);
    expect(initFacing.brakk).toBe('none');
    expect(initFacing.igris).toBe('matrix(-1, 0, 0, 1, 0, 0)');

    // Record the moment Brakk's attack clip starts, HP ring changes, and rising number + Igris hurt fire.
    await page.evaluate(rowIds => {
      const box = document.querySelector('#view-combat [data-mapbox]')!;
      const fx = box.querySelector('[data-fx]')!;
      const igrisEl = box.querySelector(`[data-tok="${rowIds.igris}"]`) as HTMLElement;
      const ringEl = igrisEl.querySelector('.mp-ring') as HTMLElement;
      const rec = {
        ringAt: null as number | null,
        numAt: null as number | null,
        hurtAt: null as number | null,
      };
      (window as any).__u6Rec = rec;
      const moFx = new MutationObserver(() => {
        if (rec.numAt === null && fx.querySelector('.mp-num')) rec.numAt = performance.now();
      });
      moFx.observe(fx, { childList: true, subtree: true });
      const moRing = new MutationObserver(() => {
        if (rec.ringAt === null) rec.ringAt = performance.now();
      });
      moRing.observe(ringEl, { attributes: true, attributeFilter: ['style'] });
      const moHurt = new MutationObserver(() => {
        if (rec.hurtAt === null && igrisEl.dataset.figClip === 'hurt') rec.hurtAt = performance.now();
      });
      moHurt.observe(igrisEl, { attributes: true, attributeFilter: ['data-fig-clip'] });
      (window as any).__u6Clean = () => { moFx.disconnect(); moRing.disconnect(); moHurt.disconnect(); };
    }, ids);

    // Apply a landed strike cue from Brakk -> Igris at (3, 2) with 12 HP damage (deterministic, no roll miss).
    const immediate = await page.evaluate(rowIds => {
      const app = (window as any).hunterApp;
      const t0 = performance.now();
      app.store.update((d: any) => {
        const f = d.fight;
        const igris = f.rows.find((r: any) => r.id === rowIds.igris);
        igris.life = { at: 'up', hp: Math.max(1, igris.life.hp - Math.max(12, Math.ceil(igris.sheet.hpMax * 0.4))) };
        f.log = [
          {
            text: 'Round 1: Brakk Ironhide uses Basic Attack on Blood-Red Commander Igris for 12 damage.',
            rows: [rowIds.brakk, rowIds.igris],
            zones: [],
            use: { by: rowIds.brakk, kind: 'slash', to: { x: 3, y: 2 } },
          },
          ...f.log,
        ];
      }, 'test-attack');
      return t0;
    }, ids);

    // Wait for the rAF redraw to mount the attack clip on Brakk.
    await expect(tok(ids.brakk)).toHaveAttribute('data-fig-clip', 'slash');

    const duringAttack = await page.evaluate(rowIds => {
      const box = document.querySelector('#view-combat [data-mapbox]')!;
      const brakkEl = box.querySelector(`[data-tok="${rowIds.brakk}"]`) as HTMLElement;
      const brakkFig = brakkEl.querySelector('.mp-fig') as HTMLElement;
      const brakkStrip = brakkEl.querySelector('.mp-strip') as HTMLElement;
      const anim = brakkStrip.getAnimations().find(a => a.playState === 'running');
      return {
        facing: getComputedStyle(brakkFig).transform,
        duration: Number(anim?.effect?.getTiming().duration ?? 0),
        ringUpdated: (window as any).__u6Rec.ringAt !== null,
      };
    }, ids);

    // Brakk flipped left toward Igris, plays slash with +50 ms hitstop (425 + 50 = 475 ms), and HP ring updated immediately.
    expect(duringAttack.facing).toBe('matrix(-1, 0, 0, 1, 0, 0)');
    expect(duringAttack.duration).toBe(475);
    expect(duringAttack.ringUpdated).toBe(true);

    // Wait for both figures to settle back to idle after contact (125 ms) + hurt (252 ms) + slash (475 ms).
    await expect(tok(ids.brakk)).toHaveAttribute('data-fig-clip', 'idle');
    await expect(tok(ids.igris)).toHaveAttribute('data-fig-clip', 'idle');

    const timing = await page.evaluate(() => {
      const rec = (window as any).__u6Rec;
      (window as any).__u6Clean?.();
      return rec;
    });
    expect(timing.ringAt).not.toBeNull();
    expect(timing.numAt).not.toBeNull();
    expect(timing.hurtAt).not.toBeNull();
    // Rising damage and target hurt waited for contact (~125 ms after ring update, well past immediate frame).
    expect(timing.numAt - timing.ringAt).toBeGreaterThanOrEqual(80);
    expect(timing.hurtAt - timing.ringAt).toBeGreaterThanOrEqual(80);
    expect(timing.ringAt - immediate).toBeLessThan(200);

    // Nightgaunt plays its `move` clip while sliding horizontally and returns to `idle` after landing.
    await page.evaluate(rowIds => {
      const app = (window as any).hunterApp;
      app.store.update((d: any) => {
        const ng = d.fight.rows.find((r: any) => r.id === rowIds.nightgaunt);
        ng.place = { x: 8, y: 2 };
      }, 'test-move');
    }, ids);
    await expect(tok(ids.nightgaunt)).toHaveAttribute('data-fig-clip', 'move');
    await expect(tok(ids.nightgaunt)).toHaveAttribute('data-fig-clip', 'idle');

    // Under reduced motion, attacking still flips facing but runs zero clips and pops rising damage immediately.
    await page.evaluate(rowIds => {
      const app = (window as any).hunterApp;
      app.store.setPrefs({ motion: 'reduce' });
      app.store.update((d: any) => {
        const f = d.fight;
        const ng = f.rows.find((r: any) => r.id === rowIds.nightgaunt);
        ng.life = { at: 'up', hp: Math.max(1, ng.life.hp - 10) };
        f.log = [
          {
            text: 'Round 1: Brakk Ironhide uses Basic Attack on Head Usher for 10 damage.',
            rows: [rowIds.brakk, rowIds.nightgaunt],
            zones: [],
            use: { by: rowIds.brakk, kind: 'shot', to: { x: 8, y: 2 } },
          },
          ...f.log,
        ];
      }, 'test-reduced-attack');
    }, ids);

    await expect
      .poll(() =>
        page.evaluate(rowIds => {
          const box = document.querySelector('#view-combat [data-mapbox]')!;
          const brakkEl = box.querySelector(`[data-tok="${rowIds.brakk}"]`) as HTMLElement;
          return {
            facing: getComputedStyle(brakkEl.querySelector('.mp-fig') as HTMLElement).transform,
            clip: brakkEl.dataset.figClip,
            anims: brakkEl.querySelector('.mp-strip')!.getAnimations().filter(a => a.playState === 'running').length,
          };
        }, ids),
      )
      .toEqual({ facing: 'none', clip: 'idle', anims: 0 });
  });

  test('player room map plays attacker flip and action clip from the synced fight doc', async ({ device }) => {
    const gmDev = await device('gm', { viewport: LAPTOP });
    const playerDev = await device('player', { viewport: SMALL_PHONE });
    const gm = gmDev.page;
    const player = playerDev.page;

    await setupGoblinDenGM(gm);
    const code = await createRoom(gm);

    await onboardPlayer(player, 'Kai Cue', code);
    await expect.poll(() => player.evaluate(() => (window as any).hunterApp.api.sync.room())).toBe(code);
    await dismissAll(player, 4);

    await chooseList(gm);
    await startGoblinDenFight(gm);
    const ids = await gm.evaluate(() => {
      const app = (window as any).hunterApp;
      let out = { brakk: '', igris: '' };
      app.store.update((d: any) => {
        const brakkH = d.hunters.find((h: any) => h.name === 'Brakk Ironhide');
        brakkH.figure = 'hunter-assassin';
        const f = d.fight;
        const brakk = f.rows.find((r: any) => r.name === 'Brakk Ironhide');
        const igris = f.rows.find((r: any) => r.side === 'foe');
        brakk.place = { x: 5, y: 2 };
        igris.name = 'Blood-Red Commander Igris';
        igris.origin.figure = 'enemy-igris';
        igris.place = { x: 2, y: 2 };
        igris.life = { at: 'up', hp: igris.sheet.hpMax };
        out = { brakk: brakk.id, igris: igris.id };
      }, 'test-setup');
      return out;
    });

    // Enable full motion on the player phone and open the player's battle map (table.js inside #view-combat).
    await player.evaluate(() => {
      (window as any).hunterApp.store.setPrefs({ motion: 'full' });
    });
    await go(player, 'combat');
    const pMap = player.locator('#view-combat [data-mapbox]');
    const pTok = (id: string) => pMap.locator(`[data-tok="${id}"]`);
    await expect(pTok(ids.brakk)).toHaveAttribute('data-fig-id', 'hunter-assassin');
    await expect(pTok(ids.igris)).toHaveAttribute('data-fig-id', 'enemy-igris');

    // Watch for the attack clip firing on the player phone when the GM publishes an action cue.
    await player.evaluate(rowIds => {
      const box = document.querySelector('#view-combat [data-mapbox]')!;
      const brakkEl = box.querySelector(`[data-tok="${rowIds.brakk}"]`) as HTMLElement;
      (window as any).__pClipSeen = null;
      const mo = new MutationObserver(() => {
        if (brakkEl.dataset.figClip && brakkEl.dataset.figClip !== 'idle') {
          (window as any).__pClipSeen = brakkEl.dataset.figClip;
        }
      });
      mo.observe(brakkEl, { attributes: true, attributeFilter: ['data-fig-clip'] });
      (window as any).__pClean = () => mo.disconnect();
    }, ids);

    // GM executes a ranged shot from Brakk at (5, 2) -> Igris at (2, 2) to his left.
    await gm.evaluate(rowIds => {
      const app = (window as any).hunterApp;
      app.store.update((d: any) => {
        const f = d.fight;
        const igris = f.rows.find((r: any) => r.id === rowIds.igris);
        igris.life = { at: 'up', hp: Math.max(1, Math.floor(igris.sheet.hpMax * 0.4)) };
        f.log = [
          {
            text: 'R1: Brakk Ironhide uses Throwing Knife on Blood-Red Commander Igris for 60 damage.',
            rows: [rowIds.brakk, rowIds.igris],
            zones: [],
            use: { by: rowIds.brakk, kind: 'shot', to: { x: 2, y: 2 } },
          },
          ...f.log,
        ];
      }, 'test-attack');
    }, ids);

    // Player phone receives the fight doc cue, flips Brakk left, and plays the shot clip.
    await expect
      .poll(() =>
        player.evaluate(rowIds => {
          const box = document.querySelector('#view-combat [data-mapbox]')!;
          const brakkFig = box.querySelector(`[data-tok="${rowIds.brakk}"] .mp-fig`) as HTMLElement;
          return {
            facing: getComputedStyle(brakkFig).transform,
            clipSeen: (window as any).__pClipSeen,
          };
        }, ids),
      )
      .toEqual({ facing: 'matrix(-1, 0, 0, 1, 0, 0)', clipSeen: 'shot' });

    await player.evaluate(() => (window as any).__pClean?.());
  });
});

test.describe('Unit 7: hunter figure and color customization picker', () => {
  test('picker at 360x640 renders Auto chip, 4x2 unscaled 44x44 thumbnails, live 72x72 preview, credits link, stays scrollable with Save reachable, and updates the battle map figure and color', async ({
    device,
  }) => {
    const dev = await device('custom-360', { viewport: { width: 360, height: 640 } });
    const page = dev.page;
    await setupGoblinDenGM(page);
    await chooseList(page);
    await startGoblinDenFight(page);

    // Enable full motion so we also verify hunter-adept animates live in the 72x72 preview.
    const brakkRowId = await page.evaluate(() => {
      const app = (window as any).hunterApp;
      app.store.setPrefs({ motion: 'full' });
      app.store.update(() => {}, 'prefs');
      const f = app.store.get().fight;
      return f.rows.find((r: any) => r.name === 'Brakk Ironhide').id as string;
    });

    // Initially Brakk (Fighter, Auto) mounts hunter-shocktrooper on the map.
    await page.locator('#view-combat [data-fview="map"]').tap();
    const mapTok = page.locator(`#view-combat [data-mapbox] [data-tok="${brakkRowId}"]`);
    await expect(mapTok).toHaveAttribute('data-fig-id', 'hunter-shocktrooper');
    const stripBefore = await mapTok.locator('.mp-strip').evaluate(el => getComputedStyle(el).backgroundImage);

    // Open the Identity picker from Status.
    await go(page, 'status');
    await page.locator('#view-status [data-emblem]').tap();
    const dlg = page.locator('.sys-overlay.show .sys-window');
    await expect(dlg.locator('.cz-pick')).toBeVisible();

    // Wait for preview and all 8 wardrobe thumbnails to finish baking.
    await expect(dlg.locator('[data-cz-prev-box]')).toHaveAttribute('data-fig-id', 'hunter-shocktrooper');
    await expect(dlg.locator('[data-cz-thumb][data-fig-ready="1"]')).toHaveCount(8);

    const layout = await page.evaluate(() => {
      const win = document.querySelector('.sys-overlay.show .sys-window') as HTMLElement;
      const prev = win.querySelector('[data-cz-prev-box]') as HTMLElement;
      const autoBtn = win.querySelector('[data-pf=""]') as HTMLElement;
      const grid = win.querySelector('.cz-fig-grid') as HTMLElement;
      const thumbs = [...win.querySelectorAll('.cz-thumb')] as HTMLElement[];
      const tstrips = [...win.querySelectorAll('[data-cz-thumb]')] as HTMLElement[];
      const saveBtn = win.querySelector('.sys-actions button.primary') as HTMLElement;
      const credits = win.querySelector('[data-cz-credit] a[href="sprites/CREDITS.txt"]') as HTMLAnchorElement | null;
      const winRect = win.getBoundingClientRect();
      const saveRect = saveBtn.getBoundingClientRect();
      const gridCols = getComputedStyle(grid).gridTemplateColumns.trim().split(/\s+/).length;
      return {
        scrollOverflow: document.scrollingElement!.scrollWidth - window.innerWidth,
        winOverflowX: win.scrollWidth - win.clientWidth,
        winHeight: winRect.height,
        winScrollable: win.scrollHeight > win.clientHeight,
        saveInView: saveRect.top >= 0 && saveRect.bottom <= window.innerHeight + 1,
        autoPressed: autoBtn.getAttribute('aria-pressed'),
        autoText: autoBtn.textContent?.trim() ?? '',
        prevW: prev.offsetWidth,
        prevH: prev.offsetHeight,
        gridCols,
        thumbCount: thumbs.length,
        thumbSizes: thumbs.map(t => [t.offsetWidth, t.offsetHeight]),
        tstripUnscaled: tstrips.every(s => {
          const cs = getComputedStyle(s);
          return cs.backgroundSize === `${s.style.width} ${s.style.height}` && cs.imageRendering === 'pixelated';
        }),
        hasCreditsLink: Boolean(credits),
      };
    });

    expect(layout.scrollOverflow).toBeLessThanOrEqual(0);
    expect(layout.winOverflowX).toBeLessThanOrEqual(0);
    expect(layout.winHeight).toBeLessThanOrEqual(640);
    expect(layout.saveInView).toBe(true);
    expect(layout.autoPressed).toBe('true');
    expect(layout.autoText).toContain('Auto (class)');
    expect(layout.autoText).toContain('Shocktrooper');
    expect(layout.prevW).toBe(72);
    expect(layout.prevH).toBe(72);
    expect(layout.gridCols).toBe(4);
    expect(layout.thumbCount).toBe(8);
    expect(layout.thumbSizes).toEqual(Array(8).fill([44, 44]));
    expect(layout.tstripUnscaled).toBe(true);
    expect(layout.hasCreditsLink).toBe(true);

    // Pick hunter-adept (21-frame idle) and gold color (#ffc94d); verify preview animates and all 8 thumbnails recolor.
    await dlg.locator('[data-pf="hunter-adept"]').tap();
    await dlg.locator('[data-pc="#ffc94d"]').tap();
    await expect(dlg.locator('[data-cz-prev-box]')).toHaveAttribute('data-fig-id', 'hunter-adept');
    await expect(dlg.locator('[data-cz-prev-box]')).toHaveAttribute('data-fig-color', '#ffc94d');
    await expect(dlg.locator('[data-cz-thumb][data-fig-color="#ffc94d"]')).toHaveCount(8);
    await expect(dlg.locator('.cz-prev .hb')).toHaveAttribute('style', /#ffc94d/);

    const previewRunning = await dlg
      .locator('[data-cz-prev-fig]')
      .evaluate(el => el.getAnimations().filter(a => a.playState === 'running').length);
    expect(previewRunning).toBe(1);

    // Scroll to the credits link at the bottom and confirm Save stays reachable, then tap Save.
    await dlg.locator('[data-cz-credit]').scrollIntoViewIfNeeded();
    await dlg.locator('.sys-actions button.primary').tap();
    await expect(dlg).toHaveCount(0);

    // Saved hunter carries figure + color, and the battle map updates to the new recolored figure.
    const saved = await page.evaluate(() => {
      const h = (window as any).hunterApp.store.get().hunters.find((x: any) => x.name === 'Brakk Ironhide');
      return { figure: h.figure, color: h.color };
    });
    expect(saved).toEqual({ figure: 'hunter-adept', color: '#ffc94d' });

    await go(page, 'combat');
    await expect(mapTok).toHaveAttribute('data-fig-id', 'hunter-adept');
    const stripAfter = await mapTok.locator('.mp-strip').evaluate(el => getComputedStyle(el).backgroundImage);
    expect(stripAfter).toContain('blob:');
    expect(stripAfter).not.toBe(stripBefore);

    // Reopen picker, tap Auto (class), Save -> map returns to Fighter default (hunter-shocktrooper).
    await go(page, 'status');
    await page.locator('#view-status [data-emblem]').tap();
    await expect(dlg.locator('[data-pf="hunter-adept"]')).toHaveAttribute('aria-pressed', 'true');
    await dlg.locator('[data-pf=""]').tap();
    await expect(dlg.locator('[data-cz-prev-box]')).toHaveAttribute('data-fig-id', 'hunter-shocktrooper');
    await dlg.locator('.sys-actions button.primary').tap();
    await expect(dlg).toHaveCount(0);

    await go(page, 'combat');
    await expect(mapTok).toHaveAttribute('data-fig-id', 'hunter-shocktrooper');
  });
});
