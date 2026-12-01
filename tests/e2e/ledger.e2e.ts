import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect, onboardGM, onboardPlayer, createRoom, go, activeHunter, answerWindow, dismissAll } from './helpers.ts';
import {
  LEDGER_PAGE_META,
  LEDGER_WORDS,
  choiceTimeoutLine,
  gmMaraSettledCue,
  holdCueLine,
  pendingResultsLine,
  timeoutReceiptLine,
} from '../../src/core/ledger-copy.ts';
import {
  LEDGER_CHOICE_GRACE_MS,
  LEDGER_CHOICE_MS,
  LEDGER_HOLD_MS,
} from '../../src/core/ledger-types.ts';
import { POLL_TURN_MS } from '../../src/core/sync/link.ts';
import { PUBLISH_FIGHT_MS } from '../../src/core/sync/publish.ts';
import { OFFER_WORDS } from '../../src/core/hunter/class-offer.ts';

const SHOTS_DIR = join('tests', 'e2e', 'shots', 'ledger');

async function openGmLedgerSection(gm: import('@playwright/test').Page): Promise<void> {
  await go(gm, 'gm');
  const tog = gm.locator('[data-tog="ledger"]');
  await expect(tog).toBeVisible({ timeout: 15_000 });
  if ((await tog.getAttribute('aria-expanded')) !== 'true') {
    await tog.tap();
  }
  await expect(gm.locator('#gm-ledger')).toBeVisible();
}

/**
 * Waits until the GM's Ledger panel names both players' phones as its ready seats. The Ledger seats the phones the GM's
 * phone has heard from at the tap on Start, so a start before Bram's sheet arrives runs a one-seat mission, and Aria's
 * choice alone settles each page. The board's text cannot say Bram's phone arrived: the GM's own sample hunter is named
 * Bram Halstead.
 */
async function expectSeatsReady(gm: import('@playwright/test').Page): Promise<void> {
  await openGmLedgerSection(gm);
  await expect(gm.locator('#gm-ledger [data-ldg-gm-idle] .ldg-gm-meta')).toHaveText(/^Ready seats: (Aria, Bram|Bram, Aria)\.$/, { timeout: 20_000 });
}

/** Press-and-hold helper delivering bubbling pointerdown/pointerup on the button for `ms` milliseconds (default: full 1 s hold + buffer). */
async function holdButton(
  page: import('@playwright/test').Page,
  locator: import('@playwright/test').Locator,
  ms = LEDGER_HOLD_MS + 150,
): Promise<void> {
  await expect(locator).toBeVisible({ timeout: 15_000 });
  await locator.scrollIntoViewIfNeeded();
  const handle = await locator.elementHandle();
  expect(handle).not.toBeNull();
  const rootHandle = await handle!.evaluateHandle(el => el.closest('[data-panel="ledger"] .panel-body, #gm-ledger'));
  const init = {
    bubbles: true,
    cancelable: true,
    pointerId: 1,
    pointerType: 'mouse',
    button: 0,
    isPrimary: true,
  };
  try {
    await handle!.evaluate((el, opts) => {
      el.dispatchEvent(new PointerEvent('pointerdown', opts));
    }, init);
    await page.waitForTimeout(ms);
    const releasedOnBtn = await handle!.evaluate((el, opts) => {
      if (!el.isConnected) return false;
      el.dispatchEvent(new PointerEvent('pointerup', opts));
      return true;
    }, init);
    if (!releasedOnBtn) {
      await rootHandle.evaluate((root, opts) => {
        if (root) root.dispatchEvent(new PointerEvent('pointerup', opts));
      }, init);
    }
  } finally {
    await rootHandle.dispose();
    await handle!.dispose();
  }
}

/**
 * Waits for `check` while stepping a paused GM clock in bounded ticks.
 * Playwright's `clock.install()` leaves fake timers running on real time, so Test 3 pauses the GM
 * clock via `pauseAt` and uses this helper to drive rAF paints, doc publishes, and room polls at
 * known fake times without racing the 45 s verdict deadline.
 */
async function expectWithGmClock(
  gm: import('@playwright/test').Page,
  check: () => Promise<boolean>,
  opts: { stepMs?: number; maxSteps?: number } = {},
): Promise<void> {
  const stepMs = opts.stepMs ?? POLL_TURN_MS;
  const maxSteps = opts.maxSteps ?? 12;
  let steps = 0;
  await expect.poll(async () => {
    if (await check()) return true;
    if (steps < maxSteps) {
      steps += 1;
      await gm.clock.runFor(stepMs);
      if (await check()) return true;
    }
    return false;
  }, { timeout: 15_000, intervals: [250, 500, 1_000] }).toBe(true);
}

test('2-player Ledger mission runs Cannery, Hall, Isolation, Double-Sign, Dark Room verdicts, and Pier one-at-a-time offers with beat screenshots', async ({ device }) => {
  test.setTimeout(120_000);
  await mkdir(SHOTS_DIR, { recursive: true });

  const gmDev = await device('gm', { blockServiceWorker: true });
  const p1Dev = await device('aria', { blockServiceWorker: true });
  const p2Dev = await device('bram', { blockServiceWorker: true });
  const gm = gmDev.page, p1 = p1Dev.page, p2 = p2Dev.page;

  await onboardGM(gm);
  const code = await createRoom(gm);
  await onboardPlayer(p1, 'Aria', code);
  await onboardPlayer(p2, 'Bram', code);

  // Both players' phones are seated before The Ledger starts.
  await go(gm, 'gm');
  await expectSeatsReady(gm);

  // ── Beat 1: Cannery (reversible judgment flags + Form 14-B on both phones) ──
  await openGmLedgerSection(gm);
  await gm.locator('#gm-ledger [data-ldg-start]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-gm-phase="cannery"]')).toBeVisible();

  // GM toggles a reversible Cannery judgment flag.
  await gm.locator('#gm-ledger [data-ldg-flag="greerSharedCover"]').check();
  await expect(gm.locator('#gm-ledger [data-ldg-flag="greerSharedCover"]')).toBeChecked();

  // Both players file Bureau Form 14-B on their Status screens.
  await go(p1, 'status');
  await expect(p1.locator('[data-ldg-form]')).toBeVisible({ timeout: 15_000 });
  await p1.locator('[data-ldg-form] input[name="promise"]').fill('Bring back the harbor lantern');
  await p1.locator('[data-ldg-form] input[name="beneficiary"]').fill('Hana');
  await p1.locator('[data-ldg-form] input[name="keepsake"]').fill('Silver Locket');
  await p1.locator('[data-ldg-form-save]').tap();
  await expect(p1.locator('[data-ldg-form-done]')).toBeVisible({ timeout: 15_000 });

  await go(p2, 'status');
  await expect(p2.locator('[data-ldg-form]')).toBeVisible({ timeout: 15_000 });
  await p2.locator('[data-ldg-form] input[name="promise"]').fill('Pay the boatyard balance');
  await p2.locator('[data-ldg-form] input[name="beneficiary"]').fill('Tomas');
  await p2.locator('[data-ldg-form] input[name="keepsake"]').fill('Brass Compass');
  await p2.locator('[data-ldg-form-save]').tap();
  await expect(p2.locator('[data-ldg-form-done]')).toBeVisible({ timeout: 15_000 });

  // GM panel shows both forms filed alongside the reversible Cannery flags.
  await expect(gm.locator('#gm-ledger')).toContainText('Silver Locket', { timeout: 15_000 });
  await expect(gm.locator('#gm-ledger')).toContainText('Brass Compass', { timeout: 15_000 });
  await gm.locator('#gm-ledger').scrollIntoViewIfNeeded();
  await gm.screenshot({ path: join(SHOTS_DIR, 'cannery.png') });

  // ── Beat 2: Hall sealed (Page 1 Greer reading: death staging, poem, 2-phone SVG shards, revive locked) ──
  await gm.locator('#gm-ledger [data-ldg-seal]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-gm-phase="hall"]')).toBeVisible();
  await expect(gm.locator('#gm-ledger [data-ldg-gm-reading]')).toBeVisible();

  await expect(p1.locator('[data-ldg-player-reading]')).toBeVisible({ timeout: 15_000 });
  await expect(p2.locator('[data-ldg-player-reading]')).toBeVisible({ timeout: 15_000 });
  await expect(p1.locator('[data-ldg-revive-locked]')).toHaveText(LEDGER_WORDS.reviveLockedBanner);
  await expect(p1.locator('[data-ldg-shards="p1"]')).toBeVisible();
  await expect(p2.locator('[data-ldg-shards="p2"]')).toBeVisible();
  // Phones hold clues only: zero text input box in the hall reading screen.
  await expect(p1.locator('[data-ldg-player-reading] input, [data-ldg-player-reading] textarea')).toHaveCount(0);

  await p1.locator('[data-panel="ledger"]').scrollIntoViewIfNeeded();
  await p1.screenshot({ path: join(SHOTS_DIR, 'hall.png') });

  // ── Beat 3: Private Invoice + 45 s timer + touch bluffed clause ("The ink holds. Sign or refuse.") ──
  await gm.locator('#gm-ledger [data-ldg-rule="holds"]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-gm-verdict]')).toBeVisible();

  await expect(p1.locator('[data-ldg-invoice="greer"]')).toBeVisible({ timeout: 15_000 });
  await expect(p2.locator('[data-ldg-invoice="greer"]')).toBeVisible({ timeout: 15_000 });
  await expect(p1.locator('[data-ldg-timer-note]')).toHaveText(choiceTimeoutLine('greer'));
  await expect(p1.locator('[data-ldg-hold-cue]')).toHaveText(holdCueLine());
  await p1.locator('[data-ldg-bluff="greer"]').tap();
  await expect(p1.locator('[data-ldg-ink]')).toHaveText(LEDGER_WORDS.inkHoldsVet);
  await p1.locator('[data-panel="ledger"]').scrollIntoViewIfNeeded();
  await p1.screenshot({ path: join(SHOTS_DIR, 'invoice.png') });

  // ── Beat 4: Isolation (Aria holds Sign -> moves to Park death-only preview; Bram still deciding with zero leak) ──
  await holdButton(p1, p1.locator('[data-ldg-stance="sign"]'));
  await expect(p1.locator('[data-ldg-preview="park"]')).toBeVisible();
  await expect(p1.locator('[data-ldg-pending]')).toHaveText(pendingResultsLine('greer'));
  await expect(p1.locator('[data-ldg-poem], [data-ldg-shards], [data-ldg-timer-box]')).toHaveCount(0);
  await p1.locator('[data-panel="ledger"]').scrollIntoViewIfNeeded();
  await p1.screenshot({ path: join(SHOTS_DIR, 'isolation.png') });

  // Verify Bram still sees his own invoice and zero leak of Aria's choice.
  await expect(p2.locator('[data-ldg-invoice="greer"]')).toBeVisible();
  await expect(p2.locator('[data-panel="ledger"]')).not.toContainText(pendingResultsLine('greer'));

  // Bram also holds Sign (double-Sign): Greer settles AND auto-opens Park in reading!
  await holdButton(p2, p2.locator('[data-ldg-stance="sign"]'));
  await expect(gm.locator('#gm-ledger [data-ldg-page="park"]')).toBeVisible({ timeout: 15_000 });
  await expect(gm.locator('#gm-ledger [data-ldg-gm-reading]')).toBeVisible({ timeout: 15_000 });
  await expect(p1.locator('[data-ldg-stone]')).toContainText('Aria', { timeout: 15_000 });
  await expect(p1.locator('[data-ldg-stone]')).toContainText('Bram');
  await expect(p1.locator('[data-ldg-lien="greer"]')).toContainText(LEDGER_PAGE_META.greer.bluffPhrase);

  const h1AfterGreer = await activeHunter(p1);
  const h2AfterGreer = await activeHunter(p2);
  expect(h1AfterGreer.debt).toBe(0);
  expect(h2AfterGreer.debt).toBe(0);

  // ── Page 2 (Park, already auto-opened in reading): Holds -> Double-Sign -> auto-opens Mara in reading ──
  await gm.locator('#gm-ledger [data-ldg-rule="holds"]').tap();
  await expect(p1.locator('[data-ldg-invoice="park"]')).toBeVisible({ timeout: 15_000 });
  await expect(p2.locator('[data-ldg-invoice="park"]')).toBeVisible({ timeout: 15_000 });
  await holdButton(p1, p1.locator('[data-ldg-stance="sign"]'));
  await holdButton(p2, p2.locator('[data-ldg-stance="sign"]'));
  await expect(gm.locator('#gm-ledger [data-ldg-page="mara"]')).toBeVisible({ timeout: 15_000 });
  await expect(gm.locator('#gm-ledger [data-ldg-gm-reading]')).toBeVisible({ timeout: 15_000 });

  // ── Page 3 (Mara, auto-opened in reading): Holds -> Double-Sign -> stays resolved for GM Sera tap ──
  await gm.locator('#gm-ledger [data-ldg-rule="holds"]').tap();
  await expect(p1.locator('[data-ldg-invoice="mara"]')).toBeVisible({ timeout: 15_000 });
  await expect(p2.locator('[data-ldg-invoice="mara"]')).toBeVisible({ timeout: 15_000 });
  await holdButton(p1, p1.locator('[data-ldg-stance="sign"]'));
  await holdButton(p2, p2.locator('[data-ldg-stance="sign"]'));
  await expect(gm.locator('#gm-ledger [data-ldg-gm-resolved]')).toBeVisible({ timeout: 15_000 });
  await expect(gm.locator('#gm-ledger [data-ldg-gm-mara-cue]')).toHaveText(gmMaraSettledCue());
  // Mara's sealed Binding Promise quest arrives on both signers' phones; acknowledge it before Page 4.
  await answerWindow(p1, 'Binding Promise');
  await answerWindow(p2, 'Binding Promise');
  await expect(p1.locator('[data-ldg-wait-offer]')).toHaveText(LEDGER_WORDS.waitGmOffer, { timeout: 15_000 });

  // ── Page 4 (Sera): GM taps Open next page to start Sera's 45 s timer -> both Sign -> Dark room ──
  await gm.locator('#gm-ledger [data-ldg-next-page]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-page="sera"]')).toBeVisible();
  await expect(p1.locator('[data-ldg-invoice="sera"]')).toBeVisible({ timeout: 15_000 });
  await expect(p2.locator('[data-ldg-invoice="sera"]')).toBeVisible({ timeout: 15_000 });
  await dismissAll(p1);
  await dismissAll(p2);
  await holdButton(p1, p1.locator('[data-ldg-stance="sign"]'));
  await expect(p1.locator('[data-ldg-sera-wait]')).toContainText(LEDGER_WORDS.seraWaitSealed);
  await holdButton(p2, p2.locator('[data-ldg-stance="sign"]'));
  await expect(
    p2.locator('[data-ldg-sera-wait]').filter({ hasText: LEDGER_WORDS.seraWaitSealed })
      .or(p2.locator('[data-ldg-player-verdict]')),
  ).toBeVisible();

  // ── Beat 5: Dark room private struck-lien verdict + GOOD final speech + GM ending cues & Sera stone page ──
  await expect(gm.locator('#gm-ledger [data-ldg-gm-phase="dark"]')).toBeVisible({ timeout: 15_000 });
  await expect(gm.locator('#gm-ledger [data-ldg-gm-ending]')).toContainText('Kneel: Yes');
  await expect(gm.locator('#gm-ledger [data-ldg-gm-ending]')).toContainText('Sera light: gold');
  await expect(gm.locator('#gm-ledger [data-ldg-gm-sera-stone]')).toContainText('Aria');
  await expect(p1.locator('[data-ldg-revive-locked]')).toHaveText(LEDGER_WORDS.reviveLockedBanner);
  await expect(p1.locator('[data-ldg-player-verdict]')).toBeVisible({ timeout: 15_000 });
  await expect(p1.locator('[data-ldg-player-verdict]')).toContainText('Lien voided.');
  await expect(p1.locator('[data-ldg-player-verdict]')).toContainText('Take this Mythic class as your reward.');
  await p1.locator('[data-panel="ledger"]').scrollIntoViewIfNeeded();
  await p1.screenshot({ path: join(SHOTS_DIR, 'verdict.png') });

  // ── Beat 6: Pier returned veteran lines + Park 0 gate pay reminder + one-at-a-time class offer + Zero Loss stamp ──
  await gm.locator('#gm-ledger [data-ldg-leave-dark]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-gm-phase="pier"]')).toBeVisible();
  await expect(gm.locator('#gm-ledger [data-ldg-gm-gate-pay]')).toContainText('Pay Aria 0 gold');
  await expect(p1.locator('[data-ldg-player-pier]')).toBeVisible({ timeout: 15_000 });
  await expect(p1.locator('[data-ldg-pier="greer"]')).toContainText('Marta gets her porch rail Sunday.');

  // GM opens class offer for Aria ONLY (first offer lifts table cap to Cap: none).
  const ariaOfferBtn = gm.locator('#gm-ledger [data-ldg-gm-offer]', { hasText: 'Aria' }).locator('[data-ldg-open-offer]');
  await ariaOfferBtn.tap();

  // Aria receives the targeted class offer modal with Zero Loss title stamp; Bram sees NO offer!
  const modal = p1.locator('[data-co-modal]');
  await expect(modal).toBeVisible({ timeout: 15_000 });
  await expect(modal.locator('[data-co-title-stamp]')).toHaveText('Zero Loss');
  await expect(p2.locator('[data-co-modal]')).toHaveCount(0);
  await p1.screenshot({ path: join(SHOTS_DIR, 'offer.png') });

  // Aria picks her first offered Mythic class and receives Zero Loss cosmetic title (zero stats).
  await modal.locator('[data-co-pick]').first().tap();
  await expect(modal.locator('[data-co-picked]')).toBeVisible({ timeout: 15_000 });
  await modal.locator('[data-co-dismiss]').tap();

  const ariaGrantTitleBtn = gm.locator('#gm-ledger [data-ldg-gm-offer]', { hasText: 'Aria' }).locator('[data-ldg-grant-title]');
  await ariaGrantTitleBtn.tap();
  await expect(ariaGrantTitleBtn).toBeDisabled();

  // Wait for reward/title award to land on Aria's phone and verify Cap: none + zero-stat title.
  await expect.poll(async () => {
    const h = await activeHunter(p1);
    return {
      cap: h.capDisplay,
      hasZeroLoss: h.titles.some((t: { name: string; bonus: Record<string, number> }) => t.name === 'Zero Loss' && Object.keys(t.bonus).length === 0),
    };
  }, { timeout: 15_000 }).toEqual({ cap: 'none', hasZeroLoss: true });
  await dismissAll(p1);
  expect(OFFER_WORDS.title.length).toBeGreaterThan(0);
});

test('2-player Ledger handles Fails page, Refuse, stall line on open phone only, and Sera Close the book', async ({ device }) => {
  test.setTimeout(120_000);

  const gmDev = await device('gm-fail', { blockServiceWorker: true });
  const p1Dev = await device('aria-fail', { blockServiceWorker: true });
  const p2Dev = await device('bram-fail', { blockServiceWorker: true });
  const gm = gmDev.page, p1 = p1Dev.page, p2 = p2Dev.page;

  await onboardGM(gm);
  const code = await createRoom(gm);
  await onboardPlayer(p1, 'Aria', code);
  await onboardPlayer(p2, 'Bram', code);

  await go(gm, 'gm');
  await expectSeatsReady(gm);

  await openGmLedgerSection(gm);
  await gm.locator('#gm-ledger [data-ldg-start]').tap();
  await gm.locator('#gm-ledger [data-ldg-seal]').tap();
  await go(p1, 'status');
  await go(p2, 'status');
  await expect(p1.locator('[data-ldg-player-reading]')).toBeVisible({ timeout: 15_000 });
  await expect(p2.locator('[data-ldg-player-reading]')).toBeVisible({ timeout: 15_000 });

  // Page 1 (Greer): Fails -> neither phone gets an invoice or Sign/Refuse buttons; GM keeps Open next page.
  await gm.locator('#gm-ledger [data-ldg-rule="fails"]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-gm-resolved]')).toBeVisible();
  await expect(p1.locator('[data-ldg-player-resolved]')).toBeVisible({ timeout: 15_000 });
  await expect(p2.locator('[data-ldg-player-resolved]')).toBeVisible({ timeout: 15_000 });
  await expect(p1.locator('[data-ldg-invoice], [data-ldg-stance]')).toHaveCount(0);
  await expect(p2.locator('[data-ldg-invoice], [data-ldg-stance]')).toHaveCount(0);
  await expect(p1.locator('[data-ldg-player-resolved]')).toContainText(LEDGER_PAGE_META.greer.coldFailLine);

  // Page 2 (Park): Holds -> Aria holds Refuse (moves to Mara preview); GM sends stall line -> only Bram sees it!
  await gm.locator('#gm-ledger [data-ldg-next-page]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-page="park"]')).toBeVisible();
  await gm.locator('#gm-ledger [data-ldg-rule="holds"]').tap();
  await expect(p1.locator('[data-ldg-invoice="park"]')).toBeVisible({ timeout: 15_000 });
  await expect(p2.locator('[data-ldg-invoice="park"]')).toBeVisible({ timeout: 15_000 });

  await holdButton(p1, p1.locator('[data-ldg-stance="refuse"]'));
  await expect(p1.locator('[data-ldg-preview="mara"]')).toBeVisible();
  await expect(gm.locator('#gm-ledger [data-ldg-gm-seat]', { hasText: 'Aria' })).toContainText('Sealed (refuse)', { timeout: 15_000 });

  await gm.locator('#gm-ledger [data-ldg-stall]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-stall]')).toBeDisabled();
  await expect(p2.locator('[data-ldg-invoice="park"] [data-ldg-stall-line]')).toBeVisible({ timeout: 15_000 });
  await expect(p2.locator('[data-ldg-invoice="park"] [data-ldg-stall-line]')).toHaveText(LEDGER_WORDS.stallVetHe);
  await expect(p1.locator('[data-ldg-stall-line]')).toHaveCount(0);

  // Bram also holds Refuse -> Park settles as refused with SAID NO marks AND auto-opens Mara in reading!
  await holdButton(p2, p2.locator('[data-ldg-stance="refuse"]'));
  await expect(gm.locator('#gm-ledger [data-ldg-page="mara"]')).toBeVisible({ timeout: 15_000 });
  await expect(gm.locator('#gm-ledger [data-ldg-gm-reading]')).toBeVisible({ timeout: 15_000 });
  await expect(p1.locator('[data-ldg-stone]')).toContainText('SAID NO', { timeout: 15_000 });
  await dismissAll(p1);
  await dismissAll(p2);

  // Page 3 (Mara, already open in reading): Fails -> GM taps Open next page -> Page 4 (Sera).
  await gm.locator('#gm-ledger [data-ldg-rule="fails"]').tap();
  await gm.locator('#gm-ledger [data-ldg-next-page]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-page="sera"]')).toBeVisible();

  // Page 4 (Sera): button says "Close the book" on both phones; holding it moves to dark with WALKED AWAY marks.
  await expect(p1.locator('[data-ldg-invoice="sera"] [data-ldg-stance="refuse"]')).toHaveText(LEDGER_WORDS.closeBookButton, { timeout: 15_000 });
  await expect(p2.locator('[data-ldg-invoice="sera"] [data-ldg-stance="refuse"]')).toHaveText(LEDGER_WORDS.closeBookButton, { timeout: 15_000 });
  await holdButton(p1, p1.locator('[data-ldg-stance="refuse"]'));
  await holdButton(p2, p2.locator('[data-ldg-stance="refuse"]'));

  await expect(gm.locator('#gm-ledger [data-ldg-gm-phase="dark"]')).toBeVisible({ timeout: 15_000 });
  await expect(gm.locator('#gm-ledger [data-ldg-gm-sera-stone]')).toContainText('WALKED AWAY');
  await expect(gm.locator('#gm-ledger [data-ldg-gm-ending]')).toContainText('Sera light: none');
  await expect(p1.locator('[data-ldg-revive-locked]')).toHaveText(LEDGER_WORDS.reviveLockedBanner, { timeout: 15_000 });
  await expect(p1.locator('[data-ldg-player-verdict]')).toContainText('I lied, you would have lost nothing.', { timeout: 15_000 });
  await expect(p1.locator('[data-ldg-player-verdict]')).toContainText('You killed your friend and teammate for nothing.', { timeout: 15_000 });
});

test('threat-page timer and 1 s hold: short press does nothing, 1 s hold previews next page, and fake-clock 45 s timeout records Refuse and advances', async ({ device }) => {
  test.setTimeout(120_000);

  const gmDev = await device('gm-timer', { blockServiceWorker: true });
  const p1Dev = await device('aria-timer', { blockServiceWorker: true });
  const p2Dev = await device('bram-timer', { blockServiceWorker: true });
  const gm = gmDev.page, p1 = p1Dev.page, p2 = p2Dev.page;

  await onboardGM(gm);
  const code = await createRoom(gm);
  await onboardPlayer(p1, 'Aria', code);
  await onboardPlayer(p2, 'Bram', code);

  await go(gm, 'gm');
  await expectSeatsReady(gm);

  await openGmLedgerSection(gm);
  await gm.locator('#gm-ledger [data-ldg-start]').tap();
  await gm.locator('#gm-ledger [data-ldg-seal]').tap();
  await go(p1, 'status');
  await go(p2, 'status');
  await expect(p1.locator('[data-ldg-player-reading]')).toBeVisible({ timeout: 15_000 });
  await expect(p2.locator('[data-ldg-player-reading]')).toBeVisible({ timeout: 15_000 });

  // Install and pause the fake clock on the GM phone before starting Greer's 45-second verdict window.
  // `clock.install()` resumes timers on real time, so pausing lets us step GM paints, publishes, and
  // polls at known fake times without racing the 45 s deadline (bounded to <= 14 s before fastForward).
  await gm.clock.install();
  await gm.clock.pauseAt(Date.now());
  await gm.locator('#gm-ledger [data-ldg-rule="holds"]').tap();
  await expectWithGmClock(gm, async () => (
    await gm.locator('#gm-ledger [data-ldg-gm-verdict]').isVisible()
    && await gm.evaluate(() => {
      const d = hunterApp.api.sync.doc('ledger');
      return Boolean(d && d.active && d.phase === 'hall' && d.pageId === 'greer' && d.pageState === 'verdict');
    })
  ), { stepMs: PUBLISH_FIGHT_MS + 50, maxSteps: 8 });
  await expect(p1.locator('[data-ldg-invoice="greer"]')).toBeVisible({ timeout: 15_000 });
  await expect(p2.locator('[data-ldg-invoice="greer"]')).toBeVisible({ timeout: 15_000 });

  // 1. Plain tap and 400 ms short press leave the invoice open and GM still shows "Deciding privately".
  await p1.locator('[data-ldg-stance="sign"]').tap();
  await expect(p1.locator('[data-ldg-invoice="greer"]')).toBeVisible();
  await holdButton(p1, p1.locator('[data-ldg-stance="sign"]'), 400);
  await expect(p1.locator('[data-ldg-invoice="greer"]')).toBeVisible();
  await expect(gm.locator('#gm-ledger [data-ldg-gm-seat]', { hasText: 'Aria' })).toContainText('Deciding privately');

  // 2. Full 1 s hold moves Aria straight to Park's death-only preview; Bram sees no change.
  await holdButton(p1, p1.locator('[data-ldg-stance="sign"]'));
  await expect(p1.locator('[data-ldg-preview="park"]')).toBeVisible();
  await expect(p1.locator('[data-ldg-pending]')).toHaveText(pendingResultsLine('greer'));
  await expect(p2.locator('[data-ldg-invoice="greer"]')).toBeVisible();
  await expect(p2.locator('[data-panel="ledger"]')).not.toContainText(pendingResultsLine('greer'));
  // Step the paused GM clock in bounded poll ticks so GM polls Aria's stance and repaints
  // without approaching the 45 s deadline (at most 12 * POLL_TURN_MS = 12 s).
  const ariaSeat = gm.locator('#gm-ledger [data-ldg-gm-seat]', { hasText: 'Aria' });
  await expectWithGmClock(gm, async () => (
    (await ariaSeat.allTextContents()).some(t => t.includes('Sealed (sign)'))
  ), { stepMs: POLL_TURN_MS, maxSteps: 12 });
  await expect(gm.locator('#gm-ledger [data-ldg-gm-seat]', { hasText: 'Bram' })).toContainText('Deciding privately');

  // 3. Fast-forward GM clock past CHOICE + GRACE; step the paused GM clock so a poll past the
  //    deadline applies, Bram times out as Refuse, Greer settles (saved by Aria), Park auto-opens
  //    in reading, and GM publishes the Park `_ledger` doc.
  await gm.clock.fastForward(LEDGER_CHOICE_MS + LEDGER_CHOICE_GRACE_MS + 1_000);
  await expectWithGmClock(gm, async () => (
    await gm.locator('#gm-ledger [data-ldg-page="park"]').isVisible()
    && await gm.evaluate(() => {
      const d = hunterApp.api.sync.doc('ledger');
      return Boolean(d && d.active && d.phase === 'hall' && d.pageId === 'park' && d.pageState === 'reading');
    })
  ), { stepMs: POLL_TURN_MS, maxSteps: 12 });
  await expect(gm.locator('#gm-ledger [data-ldg-gm-settled="greer"]')).toContainText('Bram: SAID NO');

  // Bram sees the timeout receipt above Park's reading; Aria does not see Bram's timeout receipt.
  await expect(p2.locator('[data-ldg-player-reading][data-ldg-page="park"]')).toBeVisible({ timeout: 15_000 });
  await expect(p1.locator('[data-ldg-player-reading][data-ldg-page="park"]')).toBeVisible({ timeout: 15_000 });
  await expect(p2.locator('[data-ldg-timeout-receipt]')).toHaveText(timeoutReceiptLine('greer'));
  await expect(p1.locator('[data-ldg-timeout-receipt]')).toHaveCount(0);
});
