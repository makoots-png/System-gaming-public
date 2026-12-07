import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect, openApp, tapIfShown, onboardGM, onboardPlayer, createRoom, go, activeHunter, dismissAll } from './helpers.ts';
import {
  LEDGER_LIED_LINE,
  LEDGER_PAGE_META,
  LEDGER_WORDS,
  WORLD_PRIMER_SUMMARY,
  choiceTimeoutLine,
  gmMaraSettledCue,
  gmVerdictHelperLine,
  holdCueLine,
  invoiceLines,
  pendingResultsLine,
  pierVeteranLine,
  timeoutReceiptLine,
} from '../../src/core/ledger-copy.ts';
import { LEDGER_HOOK_WORDS, ledgerHooksOf } from '../../src/core/ledger-hooks.ts';
import { STRIP_WORDS } from '../../src/core/ledger-strip.ts';
import { STARTER_GATE } from '../../src/core/starter.ts';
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
 * Waits until the GM's Ledger panel names the expected player phones as its ready seats. The Ledger seats the phones the
 * GM's phone has heard from at the tap on Start, so starting before a phone arrives runs without that seat.
 */
async function expectSeatsReady(gm: import('@playwright/test').Page, names: readonly string[] = ['Aria', 'Bram']): Promise<void> {
  await openGmLedgerSection(gm);
  const pattern = names.length === 1
    ? new RegExp(`^Ready seats: ${names[0]}\\.$`)
    : new RegExp(`^Ready seats: (${names[0]}, ${names[1]}|${names[1]}, ${names[0]})\\.$`);
  await expect(gm.locator('#gm-ledger [data-ldg-gm-idle] [data-ldg-ready-seats]')).toHaveText(pattern, { timeout: 20_000 });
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
  test.setTimeout(150_000);
  await mkdir(SHOTS_DIR, { recursive: true });

  const gmDev = await device('gm', { blockServiceWorker: true });
  const p1Dev = await device('aria', { blockServiceWorker: true });
  const p2Dev = await device('bram', { blockServiceWorker: true });
  const gm = gmDev.page, p1 = p1Dev.page, p2 = p2Dev.page;

  await onboardGM(gm);
  const code = await createRoom(gm);
  await onboardPlayer(p1, 'Aria', code);
  await onboardPlayer(p2, 'Bram', code);

  // Strip leads Live on the GM tab, mounts open while Tidewall is still to be cleared, and current pill is visible without scrolling.
  await go(gm, 'gm');
  await gm.evaluate(() => scrollTo(0, 0)); // createRoom tapped the Room section lower on the page; the check is about the strip at the top
  const firstChildSec = await gm.locator('#view-gm [data-gm-pane="live"] > :not([hidden])').first().getAttribute('data-sec');
  expect(firstChildSec).toBe('ledger');
  await expect(gm.locator('[data-tog="ledger"]')).toHaveAttribute('aria-expanded', 'true');
  await expect(gm.locator('#gm-ledger [data-ldg-step="primer"]')).toHaveAttribute('aria-current', 'step');
  await expect(gm.locator('#gm-ledger [data-ldg-step="primer"]')).toBeInViewport();

  // Opening Read aloud: World primer marks Step 1 done and advances highlight to 2. Start.
  await gm.locator('#gm-ledger [data-ldg-primer] > summary').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-primer] > summary')).toHaveText(WORLD_PRIMER_SUMMARY);
  await expect(gm.locator('#gm-ledger [data-ldg-step="start"]')).toHaveAttribute('aria-current', 'step');
  await expectSeatsReady(gm);
  await expect(gm.locator('#gm-ledger [data-ldg-seat-from="room"]')).toHaveText(STRIP_WORDS.seatChipRoom);
  await gm.screenshot({ path: join(SHOTS_DIR, 'strip-start.png') });

  // ── Beat 1: Cannery (reversible judgment flags + fight link + hook persistence + Form 14-B on both phones) ──
  await openGmLedgerSection(gm);
  await gm.locator('#gm-ledger [data-ldg-start]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-gm-phase="cannery"]')).toBeVisible();
  await expect(gm.locator('#gm-ledger [data-ldg-step="flags"]')).toHaveAttribute('aria-current', 'step');

  // Hook drawer: tick Hook 1, reload GM page, and confirm tick survives reload (device-local only).
  const hooksDetails = gm.locator('#gm-ledger [data-ldg-hooks]');
  if ((await hooksDetails.getAttribute('open')) === null) {
    await gm.locator('#gm-ledger [data-ldg-hooks-sum]').tap();
  }
  await expect(gm.locator('#gm-ledger [data-ldg-hooks-sum]')).toContainText(LEDGER_HOOK_WORDS.drawerTitle);
  await gm.locator('#gm-ledger [data-ldg-hook-chk="pim-revive"]').check();
  await expect(gm.locator('#gm-ledger [data-ldg-hooks-count]')).toHaveText('1 of 7 checked');
  await gm.reload();
  await go(gm, 'gm');
  await expect(gm.locator('#gm-ledger [data-ldg-hook-chk="pim-revive"]')).toBeChecked({ timeout: 15_000 });
  await expect(gm.locator('#gm-ledger [data-ldg-hooks-count]')).toHaveText('1 of 7 checked');

  // Staged Cannery fights list Fight 1 and Fight 2; Edit party opens Start fight: Tidewall Cannery Gate with Wave 1 allies pre-checked from waveRoster, and Cancel leaves gate detected.
  await expect(gm.locator('#gm-ledger [data-ldg-fight="1"]')).toBeVisible();
  await expect(gm.locator('#gm-ledger [data-ldg-fight="2"]')).toBeVisible();
  await gm.locator('#gm-ledger [data-ldg-stage-edit="1"]').tap();
  const fightDialog = gm.locator('[aria-modal="true"]');
  await expect(fightDialog).toBeVisible({ timeout: 15_000 });
  await expect(fightDialog).toContainText(`Start fight: ${STARTER_GATE.name}`);
  await expect(fightDialog).toContainText('Aria');
  await expect(fightDialog).toContainText('Bram');
  await fightDialog.getByRole('button', { name: 'Cancel' }).tap();
  await expect(fightDialog).toHaveCount(0);
  const tidewallStatus = await gm.evaluate(name => {
    const g = hunterApp.store.get().gates.find((x: { name: string; status: string }) => x.name === name);
    return g?.status ?? null;
  }, STARTER_GATE.name);
  expect(tidewallStatus).toBe('detected');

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

  // Neither player phone has the GM rail or any GM hook label.
  const hookTitles = ledgerHooksOf(null).map(h => h.title);
  for (const playerPage of [p1, p2]) {
    await expect(playerPage.locator('[data-ldg-rail]')).toHaveCount(0);
    await expect(playerPage.locator('[data-ldg-hooks]')).toHaveCount(0);
    const bodyText = await playerPage.locator('body').innerText();
    for (const title of hookTitles) {
      expect(bodyText).not.toContain(title);
    }
  }

  // GM panel shows both forms filed and advances the rail to 4. Seal.
  await expect(gm.locator('#gm-ledger')).toContainText('Silver Locket', { timeout: 15_000 });
  await expect(gm.locator('#gm-ledger')).toContainText('Brass Compass', { timeout: 15_000 });
  await expect(gm.locator('#gm-ledger [data-ldg-step="seal"]')).toHaveAttribute('aria-current', 'step');
  await gm.locator('#gm-ledger').scrollIntoViewIfNeeded();
  await gm.screenshot({ path: join(SHOTS_DIR, 'cannery.png') });

  // Snapshot both hunters right before sealing the hall so we can prove signing leaves them untouched at the pier.
  const beforeSeal1 = await activeHunter(p1);
  const beforeSeal2 = await activeHunter(p2);

  // ── Beat 2: Hall sealed (Page 1 Greer reading: death staging, poem, 2-phone SVG shards, revive locked) ──
  await gm.locator('#gm-ledger [data-ldg-seal]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-gm-phase="hall"]')).toBeVisible();
  await expect(gm.locator('#gm-ledger [data-ldg-gm-reading]')).toBeVisible();
  await expect(gm.locator('#gm-ledger [data-ldg-step="readings"]')).toHaveAttribute('aria-current', 'step');

  await expect(p1.locator('[data-ldg-player-reading]')).toBeVisible({ timeout: 15_000 });
  await expect(p2.locator('[data-ldg-player-reading]')).toBeVisible({ timeout: 15_000 });
  await expect(p1.locator('[data-ldg-revive-locked]')).toHaveText(LEDGER_WORDS.reviveLockedBanner);
  await expect(p1.locator('[data-ldg-shards="p1"]')).toBeVisible();
  await expect(p2.locator('[data-ldg-shards="p2"]')).toBeVisible();
  // Phones hold clues only: zero text input box in the hall reading screen.
  await expect(p1.locator('[data-ldg-player-reading] input, [data-ldg-player-reading] textarea')).toHaveCount(0);

  await p1.locator('[data-panel="ledger"]').scrollIntoViewIfNeeded();
  await p1.screenshot({ path: join(SHOTS_DIR, 'hall.png') });

  // ── Beat 3: Private Invoice + 45 s timer + collapsed GM clock + touch bluffed clause ──
  await gm.locator('#gm-ledger [data-ldg-rule="holds"]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-gm-verdict]')).toBeVisible();
  await expect(gm.locator('#gm-ledger [data-ldg-step="timer"]')).toHaveAttribute('aria-current', 'step');

  // Collapsing the strip keeps the live countdown clock ticking in #gm-hsum-ledger.
  await gm.locator('[data-tog="ledger"]').tap();
  await expect(gm.locator('#gm-hsum-ledger')).toHaveText(/^Hall · Page 1 of 4 \(Greer\) · 0:\d{2}$/);
  await gm.screenshot({ path: join(SHOTS_DIR, 'strip-timer-collapsed.png') });
  await gm.locator('[data-tog="ledger"]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-gm-verdict]')).toBeVisible();

  await expect(p1.locator('[data-ldg-invoice="greer"]')).toBeVisible({ timeout: 15_000 });
  await expect(p2.locator('[data-ldg-invoice="greer"]')).toBeVisible({ timeout: 15_000 });
  await expect(p1.locator('[data-ldg-timer-note]')).toHaveText(choiceTimeoutLine('greer'));
  await expect(p1.locator('[data-ldg-hold-cue]')).toHaveText(holdCueLine());
  await expect(p1.locator('[data-ldg-bluff="greer"]')).toHaveText(invoiceLines('greer')[1]!);
  await expect(p1.locator('[data-ldg-invoice="greer"]')).not.toContainText(/keepsake|gate pay|revive|System debt/i);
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
  await expect(p1.locator('[data-ldg-liens]')).toHaveCount(0);
  await expect(p2.locator('[data-ldg-liens]')).toHaveCount(0);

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
  await expect(gm.locator('#gm-ledger [data-ldg-step="next"]')).toHaveAttribute('aria-current', 'step');
  await expect(gm.locator('#gm-ledger [data-ldg-gm-mara-cue]')).toHaveText(gmMaraSettledCue());
  // No modal blocks Page 4 after Mara settles: wait line shows immediately with no tap.
  await expect(p1.locator('[data-ldg-wait-offer]')).toHaveText(LEDGER_WORDS.waitGmOffer, { timeout: 15_000 });
  await expect(p2.locator('[data-ldg-wait-offer]')).toHaveText(LEDGER_WORDS.waitGmOffer, { timeout: 15_000 });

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

  // ── Beat 5: Dark room private verdict + GOOD final speech + GM ending cues & Sera stone page ──
  await expect(gm.locator('#gm-ledger [data-ldg-gm-phase="dark"]')).toBeVisible({ timeout: 15_000 });
  await expect(gm.locator('#gm-ledger [data-ldg-step="next"]')).toHaveAttribute('aria-current', 'step');
  await expect(gm.locator('#gm-ledger [data-ldg-gm-ending]')).toContainText('Kneel: Yes');
  await expect(gm.locator('#gm-ledger [data-ldg-gm-ending]')).toContainText('Sera light: gold');
  await expect(gm.locator('#gm-ledger [data-ldg-gm-sera-stone]')).toContainText('Aria');
  await expect(p1.locator('[data-ldg-revive-locked]')).toHaveText(LEDGER_WORDS.reviveLockedBanner);
  await expect(p1.locator('[data-ldg-player-verdict]')).toBeVisible({ timeout: 15_000 });
  await expect(p1.locator('[data-ldg-player-verdict]')).not.toContainText(/\blien/i);
  await expect(p1.locator('.ldg-struck')).toHaveCount(0);
  await expect(p1.locator('[data-ldg-player-verdict] [data-ldg-book-admission]')).toContainText(LEDGER_LIED_LINE);
  await expect(p1.locator('[data-ldg-player-verdict] [data-ldg-book-admission]')).toContainText('Sera Lin is alive.');
  await expect(p1.locator('[data-ldg-player-verdict] .ldg-speech')).toContainText('Take this Mythic class as your reward.');
  await expect(p1.locator('[data-ldg-player-verdict] .ldg-speech')).not.toContainText('I lied');
  await p1.locator('[data-panel="ledger"]').scrollIntoViewIfNeeded();
  await p1.screenshot({ path: join(SHOTS_DIR, 'verdict.png') });

  // ── Beat 6: Pier returned veteran lines + untouched sheets + one-at-a-time class offer + Zero Loss stamp ──
  await gm.locator('#gm-ledger [data-ldg-leave-dark]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-gm-phase="pier"]')).toBeVisible();
  await expect(gm.locator('#gm-ledger [data-ldg-step="pier"]')).toHaveAttribute('aria-current', 'step');
  await expect(gm.locator('#gm-ledger [data-ldg-gm-gate-pay]')).toHaveCount(0);
  await expect(p1.locator('[data-ldg-player-pier]')).toBeVisible({ timeout: 15_000 });
  await expect(p1.locator('[data-ldg-pier="greer"]')).toContainText('Marta gets her porch rail Sunday.');

  // Signing all four pages left both hunters' keepsake, revive standing, debt, gold, quests, and conditions untouched.
  const h1AtPier = await activeHunter(p1);
  const h2AtPier = await activeHunter(p2);
  expect(h1AtPier.bag.some((b: { name: string }) => b.name === 'Silver Locket')).toBe(true);
  expect(h2AtPier.bag.some((b: { name: string }) => b.name === 'Brass Compass')).toBe(true);
  expect(h1AtPier.reviveLeft).toBe('free');
  expect(h2AtPier.reviveLeft).toBe('free');
  expect(h1AtPier.debt).toBe(0);
  expect(h2AtPier.debt).toBe(0);
  expect(h1AtPier.gold).toBe(beforeSeal1.gold);
  expect(h2AtPier.gold).toBe(beforeSeal2.gold);
  expect(h1AtPier.quests).toEqual(beforeSeal1.quests);
  expect(h2AtPier.quests).toEqual(beforeSeal2.quests);
  expect(h1AtPier.conditions).toEqual(beforeSeal1.conditions);
  expect(h2AtPier.conditions).toEqual(beforeSeal2.conditions);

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
  // Show final page moves rail to 9. End and captures final pier screenshot.
  await gm.locator('#gm-ledger [data-ldg-seven]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-step="end"]')).toHaveAttribute('aria-current', 'step');
  await gm.screenshot({ path: join(SHOTS_DIR, 'strip-pier.png') });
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
  await expect(p1.locator('[data-ldg-player-verdict] [data-ldg-book-admission]')).toHaveCount(0);
  await expect(p1.locator('[data-ldg-player-verdict] .ldg-speech')).toContainText(LEDGER_LIED_LINE, { timeout: 15_000 });
  await expect(p1.locator('[data-ldg-player-verdict] .ldg-speech')).toContainText('You killed your friend and teammate for nothing.', { timeout: 15_000 });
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

test('solo Ledger mission runs from setup (no sample hunters) through NPC Ally picker, all 4 pages, dark room, pier, and End Ledger run', async ({ device }) => {
  test.setTimeout(150_000);
  await mkdir(SHOTS_DIR, { recursive: true });

  const gmDev = await device('gm-solo', { blockServiceWorker: true });
  const p1Dev = await device('aria-solo', { blockServiceWorker: true });
  const gm = gmDev.page, p1 = p1Dev.page;

  // Solo GM setup: uncheck Include 4 sample hunters so no sample hunters are created and only the 4 Ledger NPCs seed into library.npcs.
  await openApp(gm, '/');
  for (const step of ['[data-yes]', '[data-gm]']) await tapIfShown(gm, `.ob-overlay ${step}`);
  await gm.locator('.ob-overlay [data-pregens]').uncheck();
  await gm.locator('.ob-overlay [data-starter]').tap();
  const ready = gm.locator('.ob-overlay', { has: gm.locator('h2', { hasText: 'Campaign ready' }) });
  await expect(ready).toBeVisible();
  await ready.locator('[data-oblater]').tap();
  await expect(gm.locator('.ob-overlay')).toHaveCount(0);
  await dismissAll(gm);

  const seeded = await gm.evaluate(() => {
    const s = hunterApp.store.get();
    return {
      hunters: s.hunters.map((h: { name: string }) => h.name),
      npcs: s.library.npcs.map((n: { name: string }) => n.name),
    };
  });
  expect(seeded.hunters).toEqual(['Hunter']);
  expect(seeded.npcs).toEqual(['Tomas Greer', 'Jin-ho Park', 'Mara Vance', 'Sera Lin']);

  const code = await createRoom(gm);
  await onboardPlayer(p1, 'Aria', code);

  // Ready seats names only the 1 human player phone with the singular Player phone badge (never NPCs or local Hunter).
  await expectSeatsReady(gm, ['Aria']);
  await expect(gm.locator('#gm-ledger [data-ldg-seat-from="room"]')).toHaveText(STRIP_WORDS.seatChipRoomSolo);
  await gm.screenshot({ path: join(SHOTS_DIR, 'solo-start.png') });

  // Start The Ledger -> Cannery with solo wording and Edit party showing the 4 seeded Ledger NPCs under Ally NPCs (Greer and Mara pre-checked for Wave 1).
  await gm.locator('#gm-ledger [data-ldg-start]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-gm-phase="cannery"]')).toBeVisible();
  await expect(gm.locator('#gm-ledger [data-ldg-step-note]')).toContainText('Form 14-B filed: 0 of 1.');

  await expect(gm.locator('#gm-ledger [data-ldg-fight="1"]')).toBeVisible();
  await expect(gm.locator('#gm-ledger [data-ldg-fight="2"]')).toBeVisible();
  await gm.locator('#gm-ledger [data-ldg-stage-edit="1"]').tap();
  const fightDialog = gm.locator('[aria-modal="true"]');
  await expect(fightDialog).toBeVisible({ timeout: 15_000 });
  await expect(fightDialog).toContainText(`Start fight: ${STARTER_GATE.name}`);
  await expect(fightDialog.locator('[data-npc-pick]')).toContainText('Tomas Greer');
  await expect(fightDialog.locator('[data-npc-pick]')).toContainText('Jin-ho Park');
  await expect(fightDialog.locator('[data-npc-pick]')).toContainText('Mara Vance');
  await expect(fightDialog.locator('[data-npc-pick]')).toContainText('Sera Lin');
  await expect(fightDialog.locator('[data-autoplay-pick]')).toBeVisible();
  await expect(fightDialog.locator('[data-npc-pick] label', { hasText: 'Tomas Greer' }).locator('input')).toBeChecked();
  await expect(fightDialog.locator('[data-npc-pick] label', { hasText: 'Mara Vance' }).locator('input')).toBeChecked();
  await gm.screenshot({ path: join(SHOTS_DIR, 'solo-fight-dialog.png') });
  await fightDialog.getByRole('button', { name: 'Cancel' }).tap();
  await expect(fightDialog).toHaveCount(0);

  // Solo player files Bureau Form 14-B -> rail advances to 4. Seal.
  await go(p1, 'status');
  await expect(p1.locator('[data-ldg-form]')).toBeVisible({ timeout: 15_000 });
  await p1.locator('[data-ldg-form] input[name="promise"]').fill('Bring back the harbor lantern');
  await p1.locator('[data-ldg-form] input[name="beneficiary"]').fill('Hana');
  await p1.locator('[data-ldg-form] input[name="keepsake"]').fill('Silver Locket');
  await p1.locator('[data-ldg-form-save]').tap();
  await expect(p1.locator('[data-ldg-form-done]')).toBeVisible({ timeout: 15_000 });
  await expect(gm.locator('#gm-ledger [data-ldg-step="seal"]')).toHaveAttribute('aria-current', 'step', { timeout: 15_000 });

  // Seal the hall -> solo player sees all three clue shards with SHARD C (not SHARED), SHARD A, and SHARD B.
  await gm.locator('#gm-ledger [data-ldg-seal]').tap();
  await expect(p1.locator('[data-ldg-player-reading][data-ldg-page="greer"]')).toBeVisible({ timeout: 15_000 });
  await expect(p1.locator('[data-ldg-shards="all"]')).toBeVisible();
  const shardText = await p1.locator('[data-ldg-shards="all"]').innerText();
  expect(shardText).toContain('SHARD C');
  expect(shardText).not.toContain('SHARD C (SHARED)');
  expect(shardText).toContain('SHARD A');
  expect(shardText).toContain('SHARD B');
  await p1.locator('[data-panel="ledger"]').scrollIntoViewIfNeeded();
  await p1.screenshot({ path: join(SHOTS_DIR, 'solo-hall.png') });

  // Page 1 (Greer): Holds -> solo helper line -> Aria holds Sign -> settles immediately and auto-opens Park.
  await gm.locator('#gm-ledger [data-ldg-rule="holds"]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-step-note]')).toHaveText(gmVerdictHelperLine('greer', undefined, undefined, true));
  await expect(p1.locator('[data-ldg-invoice="greer"]')).toBeVisible({ timeout: 15_000 });
  await holdButton(p1, p1.locator('[data-ldg-stance="sign"]'));
  await expect(gm.locator('#gm-ledger [data-ldg-page="park"]')).toBeVisible({ timeout: 15_000 });
  await expect(p1.locator('[data-ldg-player-reading][data-ldg-page="park"]')).toBeVisible({ timeout: 15_000 });

  // Page 2 (Park): Holds -> Aria holds Refuse -> settles immediately as refused (no partner bailout), pays refusal gold, auto-opens Mara.
  await gm.locator('#gm-ledger [data-ldg-rule="holds"]').tap();
  await expect(p1.locator('[data-ldg-invoice="park"]')).toBeVisible({ timeout: 15_000 });
  await holdButton(p1, p1.locator('[data-ldg-stance="refuse"]'));
  await expect(gm.locator('#gm-ledger [data-ldg-page="mara"]')).toBeVisible({ timeout: 15_000 });
  await expect(gm.locator('#gm-ledger [data-ldg-gm-settled="park"]')).toContainText('Aria: SAID NO');
  await expect(p1.locator('[data-ldg-player-reading][data-ldg-page="mara"]')).toBeVisible({ timeout: 15_000 });
  await dismissAll(p1);

  // Page 3 (Mara): Holds -> Aria holds Sign -> stays resolved for GM Open next page.
  await gm.locator('#gm-ledger [data-ldg-rule="holds"]').tap();
  await expect(p1.locator('[data-ldg-invoice="mara"]')).toBeVisible({ timeout: 15_000 });
  await holdButton(p1, p1.locator('[data-ldg-stance="sign"]'));
  await expect(gm.locator('#gm-ledger [data-ldg-gm-resolved]')).toBeVisible({ timeout: 15_000 });
  await expect(p1.locator('[data-ldg-wait-offer]')).toHaveText(LEDGER_WORDS.waitGmOffer, { timeout: 15_000 });

  // Page 4 (Sera): GM taps Open next page -> Aria holds Sign -> settles immediately into dark room.
  await gm.locator('#gm-ledger [data-ldg-next-page]').tap();
  await expect(p1.locator('[data-ldg-invoice="sera"]')).toBeVisible({ timeout: 15_000 });
  await dismissAll(p1);
  await holdButton(p1, p1.locator('[data-ldg-stance="sign"]'));

  // Dark room: solo Bad Mythic speech (verbatim lied line + singular creature) + Sentinels: 1 + pale Sera light.
  await expect(gm.locator('#gm-ledger [data-ldg-gm-phase="dark"]')).toBeVisible({ timeout: 15_000 });
  await expect(gm.locator('#gm-ledger [data-ldg-gm-ending]')).toContainText('Sentinels: 1');
  await expect(gm.locator('#gm-ledger [data-ldg-gm-ending]')).toContainText('Sera light: pale');
  await expect(p1.locator('[data-ldg-player-verdict] .ldg-speech')).toContainText(LEDGER_LIED_LINE, { timeout: 15_000 });
  await expect(p1.locator('[data-ldg-player-verdict] .ldg-speech')).toContainText('You killed your teammate for nothing.');
  await expect(p1.locator('[data-ldg-player-verdict] .ldg-speech')).toContainText('You selfish creature.');
  await p1.locator('[data-panel="ledger"]').scrollIntoViewIfNeeded();
  await p1.screenshot({ path: join(SHOTS_DIR, 'solo-verdict.png') });

  // Pier: solo Greer line ("I owe you."), class offer lifts Cap: none, seven glyphs, and End Ledger run.
  await gm.locator('#gm-ledger [data-ldg-leave-dark]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-gm-phase="pier"]')).toBeVisible();
  const soloGreerLine = pierVeteranLine('greer', true, { greerSharedCover: false, parkChalkMarked: false, maraTeaShared: false, seraBondNamed: false, slabWedge: false }, 1);
  await expect(p1.locator('[data-ldg-pier="greer"]')).toContainText(soloGreerLine, { timeout: 15_000 });
  await expect(p1.locator('[data-ldg-pier="park"]')).toContainText('Did not return');

  await gm.locator('#gm-ledger [data-ldg-open-offer]').tap();
  const modal = p1.locator('[data-co-modal]');
  await expect(modal).toBeVisible({ timeout: 15_000 });
  await modal.locator('[data-co-pick]').first().tap();
  await expect(modal.locator('[data-co-picked]')).toBeVisible({ timeout: 15_000 });
  await modal.locator('[data-co-dismiss]').tap();

  await expect.poll(async () => (await activeHunter(p1)).capDisplay, { timeout: 15_000 }).toBe('none');
  await dismissAll(p1);
  await gm.locator('#gm-ledger [data-ldg-seven]').tap();
  await expect(p1.locator('[data-ldg-seven-card]')).toBeVisible({ timeout: 15_000 });
  await p1.locator('[data-panel="ledger"]').scrollIntoViewIfNeeded();
  await p1.screenshot({ path: join(SHOTS_DIR, 'solo-pier.png') });

  await gm.locator('#gm-ledger [data-ldg-end]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-gm-idle]')).toBeVisible({ timeout: 15_000 });
});
