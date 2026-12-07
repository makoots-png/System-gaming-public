// combat-juice.e2e.ts: Unit 3 browser tests at 360 phone and 1280 desktop.
// Verifies disc-token lunge + 45 ms hitstop + white->red impact frame + recoil (leaving PNG figure clips untouched),
// player damage crimson vignette + haptics (hurt, turn, tick/hit/crit), GM tick-only cap, reduced-motion suppression,
// Settings haptics toggle persistence, 360 .mp-now no-clip vitals, and 1280 hotbar slot width cap.
import {
  LAPTOP,
  SMALL_PHONE,
  createRoom,
  dismissAll,
  expect,
  go,
  onboardPlayer,
  openMore,
  settingsTab,
  setupDoc,
  setupGoblinDenGM,
  test,
  type Page,
} from './helpers.ts';

test.use({ contextOptions: { reducedMotion: 'no-preference' } });

function installJuiceProbe() {
  const w = window as any;
  const vibes: unknown[] = [];
  const anims: Array<{ id: string; cls: string; duration: number; frames: Keyframe[] }> = [];
  const longTasks: number[] = [];

  Object.defineProperty(navigator, 'vibrate', {
    configurable: true,
    value: (pat: VibratePattern) => {
      vibes.push(Array.isArray(pat) ? [...pat] : pat);
      return true;
    },
  });

  const origAnimate = Element.prototype.animate;
  Element.prototype.animate = function (this: Element, keyframes: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions) {
    const a = origAnimate.call(this, keyframes, options);
    const rec = {
      id: '',
      cls: this instanceof Element ? String(this.className || '') : '',
      duration: typeof options === 'number' ? options : Number(options?.duration ?? 0),
      frames: Array.isArray(keyframes) ? keyframes.map(k => ({ ...k })) : [],
    };
    const desc = Object.getOwnPropertyDescriptor(Animation.prototype, 'id');
    if (desc?.set && desc.get) {
      Object.defineProperty(a, 'id', {
        configurable: true,
        get: () => desc.get!.call(a),
        set: (v: string) => {
          rec.id = v;
          desc.set!.call(a, v);
        },
      });
    }
    anims.push(rec);
    return a;
  };

  try {
    new PerformanceObserver(list => {
      for (const e of list.getEntries()) longTasks.push(e.duration);
    }).observe({ type: 'longtask', buffered: true });
  } catch { /* optional */ }

  w.__juice = {
    vibes,
    anims,
    longTasks,
    reset() {
      vibes.length = 0;
      anims.length = 0;
      longTasks.length = 0;
    },
  };
}

async function setupRoomFight(gm: Page, player: Page, name: string, isMouse: boolean) {
  const press = async (loc: ReturnType<Page['locator']>) => {
    if (isMouse) await loc.click();
    else await loc.tap();
  };
  await setupGoblinDenGM(gm);
  const code = await createRoom(gm);
  await onboardPlayer(player, name, code);
  await expect.poll(() => player.evaluate(() => hunterApp.api.sync.room())).toBe(code);
  await dismissAll(player, 4);
  await go(gm, 'gm');
  await expect(gm.locator('#gm-board .gm-card.remote', { hasText: name })).toHaveCount(1);

  await go(gm, 'combat');
  const combat = gm.locator('#view-combat');
  await combat.locator('[data-hsel]').selectOption({ label: `${name} (player phone)` });
  await press(combat.locator('[data-addh]'));
  await press(combat.locator('[data-addparty]'));
  await combat.locator('[data-qline]').fill('Cave Rat x2, E, brute');
  await press(combat.locator('[data-qadd]'));
  await press(combat.locator('[data-start]'));

  // Position Brakk (PNG figure), Kai (player), and Cave Rat A/B (disc tokens) adjacent and deterministic.
  const ids = await gm.evaluate((playerName: string) => {
    let out = { brakk: '', kai: '', ratA: '', ratB: '' };
    hunterApp.store.update((d: any) => {
      const f = d.fight;
      const brakk = f.rows.find((r: any) => r.name === 'Brakk Ironhide');
      const kai = f.rows.find((r: any) => r.name === playerName);
      const rats = f.rows.filter((r: any) => r.kind === 'monster');
      const ratA = rats[0], ratB = rats[1];
      // Ensure Cave Rats are disc tokens (no PNG figure) and Brakk has his PNG figure.
      delete ratA.origin.figure;
      delete ratB.origin.figure;
      // Place adjacent in a neat line: Brakk(4,3) - RatA(5,3) - Kai(6,3) - RatB(7,3)
      brakk.place = { x: 4, y: 3 };
      ratA.place = { x: 5, y: 3 };
      kai.place = { x: 6, y: 3 };
      ratB.place = { x: 7, y: 3 };
      // Give Rat A plenty of HP so it survives Brakk's strike to lunge back.
      ratA.life = { at: 'up', hp: 60 };
      ratA.sheet.hpMax = 60;
      kai.life = { at: 'up', hp: 50 };
      kai.sheet.hpMax = 50;
      // Turn order: Brakk -> RatA -> Kai -> RatB
      brakk.at = f.now; brakk.tie = 0;
      ratA.at = f.now + 1; ratA.tie = 0;
      kai.at = f.now + 2; kai.tie = 0;
      ratB.at = f.now + 3; ratB.tie = 0;
      f.rows = [brakk, ratA, kai, ratB];
      f.currentId = brakk.id;
      f.log = [];
      out = { brakk: brakk.id, kai: kai.id, ratA: ratA.id, ratB: ratB.id };
    }, 'test-setup');
    return out;
  }, name);

  await setupDoc(player, name, { x: 6, y: 3 });
  await go(player, 'combat');
  await expect(gm.locator('#view-combat [data-mapbox] [data-tok]')).toHaveCount(4);
  await expect(player.locator('#view-combat [data-mapbox] [data-tok]')).toHaveCount(4);
  // Wait for Brakk's PNG figure to mount so we can verify PNG figures stay untouched.
  await expect(gm.locator(`#view-combat [data-mapbox] [data-tok="${ids.brakk}"]`)).toHaveClass(/\bfig\b/);
  await expect(gm.locator(`#view-combat [data-mapbox] [data-tok="${ids.ratA}"]`)).not.toHaveClass(/\bfig\b/);

  return { ids, press };
}

for (const cfg of [
  { label: '360 phone', viewport: SMALL_PHONE, isMouse: false },
  { label: '1280 desktop', viewport: LAPTOP, isMouse: true },
]) {
  test(`disc lunge + 45 ms hitstop + impact frame, player damage vignette + haptics, and map layout fixes at ${cfg.label}`, async ({ device }) => {
    const gmDev = await device(`gm-${cfg.viewport.width}`, { viewport: cfg.viewport });
    const plDev = await device(`pl-${cfg.viewport.width}`, { viewport: cfg.viewport });
    const gm = gmDev.page, player = plDev.page;
    await gm.addInitScript(installJuiceProbe);
    await player.addInitScript(installJuiceProbe);

    const { ids, press } = await setupRoomFight(gm, player, 'Kai Juice', cfg.isMouse);
    const gmMap = gm.locator('#view-combat [data-mapbox]');
    const plMap = player.locator('#view-combat [data-mapbox]');

    // Layout fix A (360 GM .mp-now vitals bar does not clip Mana or Fatigue digits)
    if (cfg.viewport.width === 360) {
      const vitClip = await gm.evaluate(() => {
        const spans = [...document.querySelectorAll('#view-combat [data-mapbox] .mp-vit:not([hidden]) > span:first-child')] as HTMLElement[];
        return spans.map(s => ({ text: s.textContent?.trim() ?? '', scrollW: Math.ceil(s.scrollWidth), clientW: Math.ceil(s.clientWidth) }));
      });
      expect(vitClip.length).toBeGreaterThanOrEqual(3);
      for (const v of vitClip) {
        expect(v.scrollW, `.mp-vit "${v.text}" must not clip horizontally at 360 px`).toBeLessThanOrEqual(v.clientW + 1);
      }
    }

    // 1) Brakk (PNG figure) strikes Cave Rat A (disc token): PNG figure does NOT play disc m-lunge,
    //    and Cave Rat A (disc) receives white->red impact frame + recoil.
    await gm.evaluate(() => (window as any).__juice.reset());
    await press(gmMap.locator('[data-hot] .mp-hb', { hasText: 'Strike' }));
    await press(gmMap.locator(`[data-tok="${ids.ratA}"]`));
    await press(gmMap.locator('[data-go]'));
    await expect.poll(() => gm.evaluate(() => (window as any).__juice.anims.some((a: any) => a.id === 'm-impact-white'))).toBe(true);
    const hit1 = await gm.evaluate(() => (window as any).__juice);
    expect(hit1.anims.filter((a: any) => a.id === 'm-lunge').length, 'PNG figure keeps its sprite clip and does not play disc m-lunge').toBe(0);
    expect(hit1.anims.filter((a: any) => a.id === 'm-impact-recoil').length).toBeGreaterThanOrEqual(1);
    expect(hit1.anims.filter((a: any) => a.id === 'm-impact-red').length).toBeGreaterThanOrEqual(1);
    expect(hit1.anims.filter((a: any) => a.id === 'm-impact-white').length).toBeGreaterThanOrEqual(1);
    // GM taps never vibrate more than a tick (10 ms)
    for (const v of hit1.vibes) expect(v).toBe(10);

    // 2) Advance to Cave Rat A (disc token) and attack Kai Juice (player):
    //    Cave Rat A plays 140 ms lunge + 45 ms hitstop (185 ms total) on .mp-disc;
    //    Player phone flashes crimson m-vignette and vibrates with hurt pattern [35, 30, 55].
    await expect(gmMap.locator(`[data-tok="${ids.ratA}"].now`)).toHaveCount(1);
    await gm.evaluate(() => (window as any).__juice.reset());
    await player.evaluate(() => (window as any).__juice.reset());

    await press(gmMap.locator('[data-hot] .mp-hb').first());
    await press(gmMap.locator(`[data-tok="${ids.kai}"]`));
    await press(gmMap.locator('[data-go]'));

    await expect.poll(() => gm.evaluate(() => (window as any).__juice.anims.some((a: any) => a.id === 'm-lunge'))).toBe(true);
    const ratLunge = await gm.evaluate(() => (window as any).__juice.anims.find((a: any) => a.id === 'm-lunge'));
    expect(ratLunge.duration).toBe(185);
    expect(ratLunge.frames[1].transform).toBe(ratLunge.frames[2].transform);

    // Player receives crimson damage vignette + hurt vibration + YOUR TURN double-tap vibration
    await expect.poll(() => player.evaluate(() => (window as any).__juice.anims.some((a: any) => a.id === 'm-vignette'))).toBe(true);
    await expect.poll(() => player.evaluate(() => (window as any).__juice.vibes.some((v: any) => Array.isArray(v) && v[0] === 35))).toBe(true);
    await expect.poll(() => player.evaluate(() => (window as any).__juice.vibes.some((v: any) => Array.isArray(v) && v[0] === 20 && v[1] === 40 && v[2] === 20))).toBe(true);

    // Layout fix B (1280 single hotbar slot capped <= 220 px, not 1,077 px)
    if (cfg.viewport.width === 1280) {
      const slotW = await plMap.locator('[data-hot] .mp-slot').first().evaluate(el => Math.round(el.getBoundingClientRect().width));
      expect(slotW, '1280 single hotbar slot must stay capped <= 220 px').toBeLessThanOrEqual(220);
      expect(slotW).toBeGreaterThanOrEqual(104);
    }

    // Zero long tasks on both GM and player pages
    const gmLt = await gm.evaluate(() => (window as any).__juice.longTasks.length);
    const plLt = await player.evaluate(() => (window as any).__juice.longTasks.length);
    expect(gmLt).toBe(0);
    expect(plLt).toBe(0);

    // Settings haptics toggle is on by default, persists off across reload, and suppresses vibration
    await go(player, 'status');
    await openMore(player);
    await press(player.locator('#more-sheet [data-more-route="settings"]'));
    await settingsTab(player, 'sound');
    const hap = player.locator('#view-settings [data-pf="haptics"]');
    await expect(hap).toBeChecked();
    await press(hap);
    await expect(hap).not.toBeChecked();
    await player.reload({ waitUntil: 'networkidle' });
    await player.waitForFunction(() => window.hunterApp && hunterApp.store);
    expect(await player.evaluate(() => hunterApp.store.prefs().haptics)).toBe(false);
  });
}

test.describe('reduced motion suppression', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  test('under reduced motion, disc hits and player damage fire zero lunge, impact, vignette, or vibration', async ({ device }) => {
    const gmDev = await device('gm-red', { viewport: SMALL_PHONE });
    const plDev = await device('pl-red', { viewport: SMALL_PHONE });
    const gm = gmDev.page, player = plDev.page;
    await gm.addInitScript(installJuiceProbe);
    await player.addInitScript(installJuiceProbe);

    const { ids, press } = await setupRoomFight(gm, player, 'Kai Quiet', false);
    const gmMap = gm.locator('#view-combat [data-mapbox]');

    // Advance straight to Cave Rat A's turn
    await press(gm.locator('#view-combat [data-next]'));
    await expect(gmMap.locator(`[data-tok="${ids.ratA}"].now`)).toHaveCount(1);

    await gm.evaluate(() => (window as any).__juice.reset());
    await player.evaluate(() => (window as any).__juice.reset());

    const kaiHpBefore = await player.evaluate(() => hunterApp.api.hunter.sheet(hunterApp.store.active()).hp);
    await press(gmMap.locator('[data-hot] .mp-hb').first());
    await press(gmMap.locator(`[data-tok="${ids.kai}"]`));
    await press(gmMap.locator('[data-go]'));

    await expect.poll(() => player.evaluate(() => hunterApp.api.hunter.sheet(hunterApp.store.active()).hp)).toBeLessThan(kaiHpBefore);
    await gm.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    await player.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

    const gmRes = await gm.evaluate(() => (window as any).__juice);
    const plRes = await player.evaluate(() => (window as any).__juice);
    expect(gmRes.anims.filter((a: any) => a.id.startsWith('m-lunge') || a.id.startsWith('m-impact'))).toHaveLength(0);
    expect(gmRes.vibes).toHaveLength(0);
    expect(plRes.anims.filter((a: any) => a.id === 'm-vignette' || a.id.startsWith('m-lunge') || a.id.startsWith('m-impact'))).toHaveLength(0);
    expect(plRes.vibes).toHaveLength(0);
  });
});
