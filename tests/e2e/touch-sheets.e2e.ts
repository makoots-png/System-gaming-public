// U2 E2E proofs: frame-1 touch press with scroll/slop cancellation, interruptible GM & More sheets (no backdrop soft-lock),
// swipe-to-dismiss with inner-scroll disambiguation, rubber-band and pointercancel rollback, and reduced-motion parity.
import { test, expect, chooseList, setupGoblinDenGM, onboardPlayer, gmTab, go, startGoblinDenFight, SMALL_PHONE, LAPTOP } from './helpers.ts';

test.describe('live motion: interruptible sheets, touch press, and swipe-to-dismiss', () => {
  test.use({ contextOptions: { reducedMotion: 'no-preference' } });

  for (const cfg of [
    { name: '360px phone', vp: SMALL_PHONE, mouse: false },
    { name: '1280px desktop', vp: LAPTOP, mouse: true },
  ]) {
    test(`GM sheet mid-close interrupt never soft-locks behind a stuck backdrop (${cfg.name})`, async ({ device }) => {
      const { page } = await device(`gm-${cfg.vp.width}`, { viewport: cfg.vp, mouse: cfg.mouse });
      await setupGoblinDenGM(page);
      await gmTab(page, 'live');

      const awardBtn = page.locator('#gm-actions [data-gm-act="award"]');
      const bcastBtn = page.locator('#gm-actions [data-gm-act="bcast"]');
      const sheet = page.locator('#gm-sheet');
      const backdrop = page.locator('#gm-sheet-backdrop');

      if (cfg.mouse) await awardBtn.click();
      else await awardBtn.tap();
      await expect(page.locator('#gm-sheet[data-gm-sheet="award"]')).toBeVisible();

      // Close Award, then 35 ms later (mid sheetLeave animation) open Broadcast.
      // On main, sheet.hidden stayed false during leave so openAction skipped enter and leave hid the sheet while leaving #gm-sheet-backdrop stuck open.
      if (cfg.mouse) await sheet.locator('[data-gm-sh-close]').click();
      else await sheet.locator('[data-gm-sh-close]').tap();
      await page.waitForTimeout(35);

      const occluded = await page.evaluate(() => {
        const btn = document.querySelector('#gm-actions [data-gm-act="bcast"]') as HTMLElement | null;
        if (!btn) return true;
        const r = btn.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return !hit || !!hit.closest('#gm-sheet');
      });
      expect(occluded, 'leaving GM sheet must not occlude controls behind it').toBe(false);

      if (cfg.mouse) await bcastBtn.click();
      else await bcastBtn.tap();
      await page.waitForTimeout(260);

      await expect(page.locator('#gm-sheet[data-gm-sheet="bcast"]')).toBeVisible();
      await expect(backdrop).toBeVisible();

      // Close Broadcast and verify a control behind the backdrop is immediately interactive (zero soft-lock).
      if (cfg.mouse) await sheet.locator('[data-gm-sh-close]').click();
      else await sheet.locator('[data-gm-sh-close]').tap();
      await expect(sheet).toBeHidden();
      await expect(backdrop).toBeHidden();

      const prepTab = page.locator('#view-gm [data-gm-tab="prep"]');
      if (cfg.mouse) await prepTab.click();
      else await prepTab.tap();
      await expect(prepTab).toHaveAttribute('aria-selected', 'true');
    });
  }

  test('360px touch press depresses on frame 1, lets native click pass past 10px slop (D3), exempts .danger from coyote tap (D2), and never activates on scroll', async ({ device }) => {
    const { page } = await device('gm-touch', { viewport: SMALL_PHONE, mouse: false });
    await setupGoblinDenGM(page);
    await gmTab(page, 'live');

    // 1. Frame-1 touch press avoids DOM writes inside pointerdown (zero forced layout for downstream handlers) and applies .m-down + scale(0.97) on the very next animation frame before paint.
    const downCheck = await page.evaluate(async () => {
      const btn = document.querySelector('#gm-actions [data-gm-act="award"]') as HTMLElement;
      const r = btn.getBoundingClientRect();
      btn.dispatchEvent(new PointerEvent('pointerdown', {
        pointerId: 11, pointerType: 'touch', clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true,
      }));
      const syncClass = btn.classList.contains('m-down');
      await new Promise(res => requestAnimationFrame(() => res(undefined)));
      const hasClass = btn.classList.contains('m-down');
      const tf = getComputedStyle(btn).transform;
      btn.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 11, pointerType: 'touch', bubbles: true }));
      const clearedOnCancel = !btn.classList.contains('m-down');
      return { syncClass, hasClass, tf, clearedOnCancel };
    });
    expect(downCheck.syncClass, 'touch pointerdown does not mutate DOM synchronously (no forced layout inside pointerdown)').toBe(false);
    expect(downCheck.hasClass, 'touch pointerdown applies .m-down by the first animation frame before paint').toBe(true);
    expect(downCheck.tf, 'touch pointerdown scales button on frame 1').not.toBe('none');
    expect(downCheck.clearedOnCancel, 'pointercancel clears .m-down immediately').toBe(true);

    // 2. D3: Touch moving past 10 px tolerance clears .m-down and skips coyote tap, while letting a browser-judged native click straight after pointerup (before the next frame) pass through.
    const slopResult = await page.evaluate(async () => {
      const btn = document.querySelector('#gm-actions [data-gm-act="award"]') as HTMLElement;
      let count = 0;
      const seen = () => { count++; };
      btn.addEventListener('click', seen);
      const r = btn.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      btn.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 12, pointerType: 'touch', clientX: x, clientY: y, bubbles: true }));
      await new Promise(res => requestAnimationFrame(() => res(undefined)));
      const downBefore = btn.classList.contains('m-down');
      window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 12, pointerType: 'touch', clientX: x, clientY: y + 18, bubbles: true }));
      const downAfterSlop = btn.classList.contains('m-down');
      // Lift 3 px outside the bottom edge after exceeding 10 px slop, then dispatch the native click BEFORE the frame.
      window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 12, pointerType: 'touch', clientX: x, clientY: r.bottom + 3, bubbles: true }));
      btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      const clicksAfterNative = count;
      await new Promise(res => requestAnimationFrame(() => res(undefined)));
      const clicksAfterFrame = count;
      const sheetOpen = !document.getElementById('gm-sheet')?.hidden;
      btn.removeEventListener('click', seen);
      return { downBefore, downAfterSlop, clicksAfterNative, clicksAfterFrame, sheetOpen };
    });
    expect(slopResult.downBefore).toBe(true);
    expect(slopResult.downAfterSlop, '.m-down clears once touch moves past 10 px').toBe(false);
    expect(slopResult.clicksAfterNative, 'native click straight after pointerup passes through past 10 px slop (D3)').toBe(1);
    expect(slopResult.clicksAfterFrame, 'coyote tap stays off past 10 px slop after the frame').toBe(1);
    expect(slopResult.sheetOpen, 'native click opens sheet').toBe(true);
    await page.locator('#gm-sheet [data-gm-sh-close]').tap();
    await expect(page.locator('#gm-sheet')).toBeHidden();

    // 3. Edge-slip coyote time: touch starts near bottom edge, moves 5 px (within 10 px slop) to 3 px outside box, and lifts -> activates once, and drops a late duplicate native click (U2-1).
    const coyoteDedup = await page.evaluate(async () => {
      const btn = document.querySelector('#gm-actions [data-gm-act="bcast"]') as HTMLElement;
      let count = 0;
      const seen = () => { count++; };
      btn.addEventListener('click', seen);
      const r = btn.getBoundingClientRect();
      const x = r.left + r.width / 2;
      btn.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 13, pointerType: 'touch', clientX: x, clientY: r.bottom - 2, bubbles: true }));
      window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 13, pointerType: 'touch', clientX: x, clientY: r.bottom + 3, bubbles: true }));
      window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 13, pointerType: 'touch', clientX: x, clientY: r.bottom + 3, bubbles: true }));
      await new Promise(res => requestAnimationFrame(() => res(undefined)));
      const afterCoyote = count;
      btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      const afterLateNative = count;
      btn.removeEventListener('click', seen);
      return { afterCoyote, afterLateNative };
    });
    expect(coyoteDedup.afterCoyote, 'coyote tap activates non-danger button').toBe(1);
    expect(coyoteDedup.afterLateNative, 'late duplicate click within 400 ms is dropped').toBe(1);
    await expect(page.locator('#gm-sheet[data-gm-sheet="bcast"]')).toBeVisible();
    await page.locator('#gm-sheet [data-gm-sh-close]').tap();
    await expect(page.locator('#gm-sheet')).toBeHidden();

    // 3b. D2: .danger button is exempt from coyote tap so sliding a finger off a destructive button aborts it.
    const dangerCoyote = await page.evaluate(async () => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'danger';
      btn.textContent = 'Delete test';
      btn.style.cssText = 'position:fixed;left:40px;top:120px;width:120px;height:44px;z-index:9999';
      document.body.appendChild(btn);
      let clicks = 0;
      btn.addEventListener('click', () => { clicks++; });
      const r = btn.getBoundingClientRect();
      const x = r.left + r.width / 2;
      btn.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 14, pointerType: 'touch', clientX: x, clientY: r.bottom - 2, bubbles: true }));
      window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 14, pointerType: 'touch', clientX: x, clientY: r.bottom + 3, bubbles: true }));
      window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 14, pointerType: 'touch', clientX: x, clientY: r.bottom + 3, bubbles: true }));
      await new Promise(res => requestAnimationFrame(() => res(undefined)));
      btn.remove();
      return clicks;
    });
    expect(dangerCoyote, '.danger button never fires coyote tap on edge slip (D2)').toBe(0);

    // 4. Real CDP touch scroll starting on a button clears .m-down during the scroll and never activates it.
    const cdp = await page.context().newCDPSession(page);
    const box = (await page.locator('#gm-actions [data-gm-act="award"]').boundingBox())!;
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2), id: 1 }],
    });
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2 - 48), id: 1 }],
    });
    const pressedDuringScroll = await page.locator('#gm-actions [data-gm-act="award"]').evaluate(el => el.classList.contains('m-down'));
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
    expect(pressedDuringScroll, 'scroll gesture clears .m-down before lift').toBe(false);
    await expect(page.locator('#gm-sheet'), 'scroll starting on Award button never opens sheet').toBeHidden();
  });

  test('360px swipe-to-dismiss protects inner scroll, rubber-bands upward, snaps back on pointercancel, and dismisses past threshold', async ({ device }) => {
    const { page } = await device('gm-swipe', { viewport: SMALL_PHONE, mouse: false });
    await setupGoblinDenGM(page);
    await gmTab(page, 'live');

    await page.locator('#gm-actions [data-gm-act="award"]').tap();
    const sheet = page.locator('#gm-sheet[data-gm-sheet="award"]');
    await expect(sheet).toBeVisible();
    // Wait for entrance spring to settle before measuring transforms
    await page.waitForTimeout(300);

    // 1. Inner scroll protection: when scrolled down, dragging down in content never drags the sheet.
    const innerScroll = await page.evaluate(() => {
      const sh = document.getElementById('gm-sheet')!;
      sh.scrollTop = 60;
      const r = sh.getBoundingClientRect();
      const body = sh.querySelector('#gm-rw') as HTMLElement;
      const x = r.left + r.width / 2, y = r.top + Math.min(200, r.height / 2);
      body.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 21, pointerType: 'touch', clientX: x, clientY: y, bubbles: true }));
      window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 21, pointerType: 'touch', clientX: x, clientY: y + 140, bubbles: true }));
      const tf = sh.style.transform;
      window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 21, pointerType: 'touch', clientX: x, clientY: y + 140, bubbles: true }));
      sh.scrollTop = 0;
      return tf;
    });
    expect(innerScroll, 'scrolled sheet content never drags the sheet').toBe('');
    await expect(sheet).toBeVisible();

    // 2. Upward rubber-band from handle: resists at ~0.25x and snaps back on lift.
    const rubber = await page.evaluate(() => {
      const sh = document.getElementById('gm-sheet')!;
      const r = sh.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + 12;
      sh.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 22, pointerType: 'touch', clientX: x, clientY: y, bubbles: true }));
      window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 22, pointerType: 'touch', clientX: x, clientY: y - 50, bubbles: true }));
      const tf = sh.style.transform;
      window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 22, pointerType: 'touch', clientX: x, clientY: y - 50, bubbles: true }));
      return tf;
    });
    const rubberMatch = /translateY\((-?[\d.]+)px\)/.exec(rubber);
    expect(rubberMatch, 'upward handle pull applies rubber-band transform').not.toBeNull();
    const rubberPx = Number(rubberMatch![1]);
    expect(rubberPx).toBeLessThan(0);
    expect(rubberPx).toBeGreaterThan(-20);
    await expect(sheet).toBeVisible();

    // 3. pointercancel mid-drag snaps back and keeps sheet open.
    const cancelMid = await page.evaluate(() => {
      const sh = document.getElementById('gm-sheet')!;
      const r = sh.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + 12;
      sh.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 23, pointerType: 'touch', clientX: x, clientY: y, bubbles: true }));
      window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 23, pointerType: 'touch', clientX: x, clientY: y + 160, bubbles: true }));
      const midTf = sh.style.transform;
      window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 23, pointerType: 'touch', bubbles: true }));
      return { midTf, afterTf: sh.style.transform };
    });
    expect(cancelMid.midTf).toContain('translateY(');
    expect(cancelMid.afterTf, 'pointercancel clears drag inline transform').toBe('');
    await expect(sheet).toBeVisible();

    // 4. Swipe down from handle past threshold dismisses sheet and hides backdrop.
    await page.evaluate(() => {
      const sh = document.getElementById('gm-sheet')!;
      const r = sh.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + 12;
      sh.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 24, pointerType: 'touch', clientX: x, clientY: y, bubbles: true }));
      window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 24, pointerType: 'touch', clientX: x, clientY: y + 180, bubbles: true }));
      window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 24, pointerType: 'touch', clientX: x, clientY: y + 180, bubbles: true }));
    });
    await expect(page.locator('#gm-sheet')).toBeHidden();
    await expect(page.locator('#gm-sheet-backdrop')).toBeHidden();
  });

  test('360px GM compact token sheet animates, shows Quick HP without clipping, and swipes down to dismiss', async ({ device }) => {
    const { page } = await device('gm-tok', { viewport: SMALL_PHONE, mouse: false });
    await setupGoblinDenGM(page);
    await chooseList(page);
    await startGoblinDenFight(page);
    await page.locator('#view-combat [data-fview="map"]').tap();
    const map = page.locator('#view-combat [data-mapbox]');
    await expect(map.locator('.mp-tok').first()).toBeVisible();

    await map.locator('.mp-tok').first().tap();
    const sheet = page.locator('#view-combat [data-cardbox].sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet).toHaveClass(/\bcompact\b/);
    await page.waitForTimeout(280);

    // Quick HP buttons sit fully inside the visible compact sheet without clipping
    const quickVis = await page.evaluate(() => {
      const sh = document.querySelector('#view-combat [data-cardbox].sheet') as HTMLElement;
      const q = sh.querySelector('[data-q="-5"]') as HTMLElement | null;
      if (!q) return { found: false, clipped: true };
      const sr = sh.getBoundingClientRect(), qr = q.getBoundingClientRect();
      return { found: true, clipped: qr.bottom > sr.bottom + 2 };
    });
    expect(quickVis.found).toBe(true);
    expect(quickVis.clipped, 'QUICK HP row must not clip in compact mobile token sheet').toBe(false);

    // Swipe down from the token sheet header dismisses it
    await page.evaluate(() => {
      const sh = document.querySelector('#view-combat [data-cardbox].sheet') as HTMLElement;
      const r = sh.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + 12;
      sh.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 31, pointerType: 'touch', clientX: x, clientY: y, bubbles: true }));
      window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 31, pointerType: 'touch', clientX: x, clientY: y + 140, bubbles: true }));
      window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 31, pointerType: 'touch', clientX: x, clientY: y + 140, bubbles: true }));
    });
    await expect(page.locator('#view-combat [data-cardbox].sheet')).toHaveCount(0);
  });
});

test.describe('reduced motion: no scale, no spring, no drag animation, swipe still dismisses', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  test('under reduced motion touch press uses opacity/border tint without scale and swipe closes without drag animation', async ({ device }) => {
    const { page } = await device('pl-reduce', { viewport: SMALL_PHONE, mouse: false });
    await onboardPlayer(page, 'Still Walker');

    // 1. Touch press uses opacity/border tint with transform: none on frame 1
    const pressCheck = await page.evaluate(async () => {
      const btn = document.getElementById('more-btn')!;
      const r = btn.getBoundingClientRect();
      btn.dispatchEvent(new PointerEvent('pointerdown', {
        pointerId: 41, pointerType: 'touch', clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true,
      }));
      await new Promise(res => requestAnimationFrame(() => res(undefined)));
      const cs = getComputedStyle(btn);
      const res = { down: btn.classList.contains('m-down'), transform: cs.transform, opacity: Number(cs.opacity) };
      btn.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 41, pointerType: 'touch', bubbles: true }));
      return res;
    });
    expect(pressCheck.down).toBe(true);
    expect(pressCheck.transform, 'reduced motion press must not scale').toBe('none');
    expect(pressCheck.opacity, 'reduced motion press uses opacity feedback').toBeLessThan(0.95);

    // 2. Opening More sheet runs 0 WAAPI animations, dragging applies no inline transform, and swiping past threshold still closes it.
    await page.locator('#more-btn').tap();
    const more = page.locator('#more-sheet');
    await expect(more).toBeVisible();
    const openAnims = await more.evaluate(el => el.getAnimations().length);
    expect(openAnims, 'reduced motion sheet snaps open with zero WAAPI animations').toBe(0);

    const midDragTransform = await page.evaluate(() => {
      const sh = document.getElementById('more-sheet')!;
      const r = sh.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + 12;
      sh.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 42, pointerType: 'touch', clientX: x, clientY: y, bubbles: true }));
      window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 42, pointerType: 'touch', clientX: x, clientY: y + 180, bubbles: true }));
      const tf = sh.style.transform;
      window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 42, pointerType: 'touch', clientX: x, clientY: y + 180, bubbles: true }));
      return tf;
    });
    expect(midDragTransform, 'reduced motion swipe applies no drag transform animation').toBe('');
    await expect(more, 'swipe past threshold still closes sheet under reduced motion').toBeHidden();
    const closeAnims = await more.evaluate(el => el.getAnimations().length);
    expect(closeAnims, 'reduced motion close runs zero WAAPI animations').toBe(0);
  });
});
