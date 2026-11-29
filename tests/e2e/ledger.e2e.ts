import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect, onboardGM, onboardPlayer, createRoom, go, activeHunter, answerWindow, dismissAll } from './helpers.ts';
import { LEDGER_PAGE_META, LEDGER_WORDS } from '../../src/core/ledger-copy.ts';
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

  // Wait for both players to appear on GM's board before starting The Ledger.
  await go(gm, 'gm');
  await expect(gm.locator('#gm-board')).toContainText('Aria', { timeout: 20_000 });
  await expect(gm.locator('#gm-board')).toContainText('Bram', { timeout: 20_000 });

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

  // ── Beat 3: Private Invoice + touch bluffed clause ("The ink holds. Sign or refuse.") ──
  await gm.locator('#gm-ledger [data-ldg-rule="holds"]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-gm-verdict]')).toBeVisible();

  await expect(p1.locator('[data-ldg-invoice="greer"]')).toBeVisible({ timeout: 15_000 });
  await expect(p2.locator('[data-ldg-invoice="greer"]')).toBeVisible({ timeout: 15_000 });
  await p1.locator('[data-ldg-bluff="greer"]').tap();
  await expect(p1.locator('[data-ldg-ink]')).toHaveText(LEDGER_WORDS.inkHoldsVet);
  await p1.locator('[data-panel="ledger"]').scrollIntoViewIfNeeded();
  await p1.screenshot({ path: join(SHOTS_DIR, 'invoice.png') });

  // ── Beat 4: Isolation (Aria signs -> LOCKED; Bram still deciding privately with zero partner leak) ──
  await p1.locator('[data-ldg-stance="sign"]').tap();
  await expect(p1.locator('[data-ldg-locked]')).toBeVisible();
  await expect(p1.locator('[data-ldg-locked]')).toContainText(LEDGER_WORDS.lockedBody);
  await p1.locator('[data-panel="ledger"]').scrollIntoViewIfNeeded();
  await p1.screenshot({ path: join(SHOTS_DIR, 'isolation.png') });

  // Verify Bram still sees his own invoice and zero leak of Aria's choice.
  await expect(p2.locator('[data-ldg-invoice="greer"]')).toBeVisible();
  await expect(p2.locator('[data-panel="ledger"]')).not.toContainText(LEDGER_WORDS.lockedBody);

  // Bram also signs (double-Sign): Greer resolves automatically, both pay their own keepsake, zero 1M gold debt.
  await p2.locator('[data-ldg-stance="sign"]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-gm-resolved]')).toBeVisible({ timeout: 15_000 });
  await expect(p1.locator('[data-ldg-stone]')).toContainText('Aria', { timeout: 15_000 });
  await expect(p1.locator('[data-ldg-stone]')).toContainText('Bram');
  await expect(p1.locator('[data-ldg-lien="greer"]')).toContainText(LEDGER_PAGE_META.greer.bluffPhrase);

  const h1AfterGreer = await activeHunter(p1);
  const h2AfterGreer = await activeHunter(p2);
  expect(h1AfterGreer.debt).toBe(0);
  expect(h2AfterGreer.debt).toBe(0);

  // ── Page 2 (Park): Holds -> Double-Sign (both spend free System revive) ──
  await gm.locator('#gm-ledger [data-ldg-next-page]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-page="park"]')).toBeVisible();
  await gm.locator('#gm-ledger [data-ldg-rule="holds"]').tap();
  await expect(p1.locator('[data-ldg-invoice="park"]')).toBeVisible({ timeout: 15_000 });
  await expect(p2.locator('[data-ldg-invoice="park"]')).toBeVisible({ timeout: 15_000 });
  await p1.locator('[data-ldg-stance="sign"]').tap();
  await p2.locator('[data-ldg-stance="sign"]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-gm-resolved]')).toBeVisible({ timeout: 15_000 });

  // ── Page 3 (Mara): Holds -> Double-Sign (both receive Binding Promise quest + Ledger Burden) ──
  await gm.locator('#gm-ledger [data-ldg-next-page]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-page="mara"]')).toBeVisible();
  await gm.locator('#gm-ledger [data-ldg-rule="holds"]').tap();
  await expect(p1.locator('[data-ldg-invoice="mara"]')).toBeVisible({ timeout: 15_000 });
  await expect(p2.locator('[data-ldg-invoice="mara"]')).toBeVisible({ timeout: 15_000 });
  await p1.locator('[data-ldg-stance="sign"]').tap();
  await p2.locator('[data-ldg-stance="sign"]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-gm-resolved]')).toBeVisible({ timeout: 15_000 });
  // Mara's sealed Binding Promise quest arrives on both signers' phones; acknowledge it before Page 4.
  await answerWindow(p1, 'Binding Promise');
  await answerWindow(p2, 'Binding Promise');

  // ── Page 4 (Sera): opens directly in verdict -> both Sign -> Dark room private verdicts ──
  await gm.locator('#gm-ledger [data-ldg-next-page]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-page="sera"]')).toBeVisible();
  await expect(p1.locator('[data-ldg-invoice="sera"]')).toBeVisible({ timeout: 15_000 });
  await expect(p2.locator('[data-ldg-invoice="sera"]')).toBeVisible({ timeout: 15_000 });
  await dismissAll(p1);
  await dismissAll(p2);
  await p1.locator('[data-ldg-stance="sign"]').tap();
  await p2.locator('[data-ldg-stance="sign"]').tap();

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

test('2-player Ledger handles Fails page, Refuse, stall line on both phones, and Sera Close the book', async ({ device }) => {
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
  await expect(gm.locator('#gm-board')).toContainText('Aria', { timeout: 20_000 });
  await expect(gm.locator('#gm-board')).toContainText('Bram', { timeout: 20_000 });

  await openGmLedgerSection(gm);
  await gm.locator('#gm-ledger [data-ldg-start]').tap();
  await gm.locator('#gm-ledger [data-ldg-seal]').tap();
  await go(p1, 'status');
  await go(p2, 'status');
  await expect(p1.locator('[data-ldg-player-reading]')).toBeVisible({ timeout: 15_000 });
  await expect(p2.locator('[data-ldg-player-reading]')).toBeVisible({ timeout: 15_000 });

  // Page 1 (Greer): Fails -> neither phone gets an invoice or Sign/Refuse buttons.
  await gm.locator('#gm-ledger [data-ldg-rule="fails"]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-gm-resolved]')).toBeVisible();
  await expect(p1.locator('[data-ldg-player-resolved]')).toBeVisible({ timeout: 15_000 });
  await expect(p2.locator('[data-ldg-player-resolved]')).toBeVisible({ timeout: 15_000 });
  await expect(p1.locator('[data-ldg-invoice], [data-ldg-stance]')).toHaveCount(0);
  await expect(p2.locator('[data-ldg-invoice], [data-ldg-stance]')).toHaveCount(0);
  await expect(p1.locator('[data-ldg-player-resolved]')).toContainText(LEDGER_PAGE_META.greer.coldFailLine);

  // Page 2 (Park): Holds -> Aria taps Refuse (locked), GM sends stall line -> stall line renders on BOTH phones.
  await gm.locator('#gm-ledger [data-ldg-next-page]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-page="park"]')).toBeVisible();
  await gm.locator('#gm-ledger [data-ldg-rule="holds"]').tap();
  await expect(p1.locator('[data-ldg-invoice="park"]')).toBeVisible({ timeout: 15_000 });
  await expect(p2.locator('[data-ldg-invoice="park"]')).toBeVisible({ timeout: 15_000 });

  await p1.locator('[data-ldg-stance="refuse"]').tap();
  await expect(p1.locator('[data-ldg-locked]')).toBeVisible();

  await gm.locator('#gm-ledger [data-ldg-stall]').tap();
  await expect(p1.locator('[data-ldg-locked] [data-ldg-stall-line]')).toHaveText(LEDGER_WORDS.stallVetHe, { timeout: 15_000 });
  await expect(p2.locator('[data-ldg-invoice="park"] [data-ldg-stall-line]')).toHaveText(LEDGER_WORDS.stallVetHe, { timeout: 15_000 });

  // Bram also taps Refuse -> Park resolves as refused with SAID NO stone marks.
  await p2.locator('[data-ldg-stance="refuse"]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-gm-resolved]')).toBeVisible({ timeout: 15_000 });
  await expect(p1.locator('[data-ldg-stone]')).toContainText('SAID NO', { timeout: 15_000 });
  await dismissAll(p1);
  await dismissAll(p2);

  // Page 3 (Mara): Fails -> advance to Page 4 (Sera).
  await gm.locator('#gm-ledger [data-ldg-next-page]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-page="mara"]')).toBeVisible();
  await gm.locator('#gm-ledger [data-ldg-rule="fails"]').tap();
  await gm.locator('#gm-ledger [data-ldg-next-page]').tap();
  await expect(gm.locator('#gm-ledger [data-ldg-page="sera"]')).toBeVisible();

  // Page 4 (Sera): button says "Close the book" on both phones; closing moves to dark with WALKED AWAY marks.
  await expect(p1.locator('[data-ldg-invoice="sera"] [data-ldg-stance="refuse"]')).toHaveText(LEDGER_WORDS.closeBookButton, { timeout: 15_000 });
  await expect(p2.locator('[data-ldg-invoice="sera"] [data-ldg-stance="refuse"]')).toHaveText(LEDGER_WORDS.closeBookButton, { timeout: 15_000 });
  await p1.locator('[data-ldg-stance="refuse"]').tap();
  await p2.locator('[data-ldg-stance="refuse"]').tap();

  await expect(gm.locator('#gm-ledger [data-ldg-gm-phase="dark"]')).toBeVisible({ timeout: 15_000 });
  await expect(gm.locator('#gm-ledger [data-ldg-gm-sera-stone]')).toContainText('WALKED AWAY');
  await expect(gm.locator('#gm-ledger [data-ldg-gm-ending]')).toContainText('Sera light: none');
  await expect(p1.locator('[data-ldg-revive-locked]')).toHaveText(LEDGER_WORDS.reviveLockedBanner, { timeout: 15_000 });
  await expect(p1.locator('[data-ldg-player-verdict]')).toContainText('You killed your friend and teammate for nothing.', { timeout: 15_000 });
});
