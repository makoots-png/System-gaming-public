// Browser tests for the House rules screen (unit c1): nine switches in Neon's order, 38 curated plain-form fields in
// five groups, percent share display, Rank E gold hints, switch-driven muting, per-field Reset, GM-only Rules page
// Edit links, folded Advanced JSON, live room sync, and silent rankColors retirement on old saves.
import { HOUSE_RULES_WORDS, RULE_FIELDS, RULE_FIELD_GROUPS, RULE_SWITCHES } from '../../src/core/rule-fields.ts';
import { SCHEMA } from '../../src/core/save.ts';
import {
  test,
  expect,
  onboardGM,
  onboardPlayer,
  createRoom,
  dismissAll,
  go,
  gmSection,
  openApp,
  SMALL_PHONE,
  LAPTOP,
} from './helpers.ts';

test('GM changes switches and plain rule fields without JSON, sees muting and hints, syncs to a player, and jumps from Rules Edit links', async ({ device }) => {
  const gm = (await device('gm', { viewport: SMALL_PHONE })).page;
  const player = (await device('player', { viewport: SMALL_PHONE })).page;
  await onboardGM(gm);
  const code = await createRoom(gm);
  await onboardPlayer(player, 'Sora', code);
  await dismissAll(player, 4);

  await test.step('House rules opens with nine switches in Neon order and Advanced JSON folded', async () => {
    await gmSection(gm, 'rules');
    const swPaths = await gm.locator('#hr-switches [data-hr-sw]').evaluateAll(els =>
      els.map(el => (el as HTMLElement).dataset.hrSw),
    );
    expect(swPaths).toEqual(RULE_SWITCHES.map(s => s.path));

    const grpIds = await gm.locator('#hr-groups [data-hr-group]').evaluateAll(els =>
      els.map(el => (el as HTMLElement).dataset.hrGroup),
    );
    expect(grpIds).toEqual(RULE_FIELD_GROUPS.map(g => g.id));
    await expect(gm.locator('#hr-groups [data-hr-field]')).toHaveCount(RULE_FIELDS.length);
    await expect(gm.locator('#gm-r-adv')).not.toHaveAttribute('open', '');
    await expect(gm.locator('#gm-r-text')).toBeHidden();
  });

  await test.step('Keystones and Timed personal gates switches unmute their fields while solo.autoHarder stays active', async () => {
    // Open Leveling and builds: keystone rank selects are muted while Keystones is Off
    await gm.locator('[data-hr-group="leveling"] > summary').tap();
    await expect(gm.locator('[data-hr-mute-note="keystoneOff"]')).toBeVisible();
    await expect(gm.locator('[data-hr-rank="fight.keystone.markRank"]')).toBeDisabled();

    // Turn Keystones On -> unmutes keystone rank selects and allows changing markRank to C
    await gm.locator('[data-hr-sw-set="fight.keystone.on"][data-hr-sw-val="on"]').tap();
    await expect(gm.locator('[data-hr-mute-note="keystoneOff"]')).toBeHidden();
    const markSel = gm.locator('[data-hr-rank="fight.keystone.markRank"]');
    await expect(markSel).toBeEnabled();
    await markSel.selectOption('C');
    expect(await gm.evaluate(() => hunterApp.rules().fight.keystone.markRank)).toBe('C');

    // Open Gates and solo runs: only solo.hours is muted while Timed personal gates is off; Gate Key solo fields stay enabled
    await gm.locator('[data-hr-group="gates"] > summary').tap();
    await expect(gm.locator('[data-hr-mute-note="soloPersonalOff"]')).toBeVisible();
    await expect(gm.locator('[data-hr-num="solo.hours"]')).toBeDisabled();
    await expect(gm.locator('[data-hr-num="solo.held"]')).toBeEnabled();
    await expect(gm.locator('[data-hr-num="solo.stays"]')).toBeEnabled();
    await expect(gm.locator('[data-hr-lo="solo.pack"]')).toBeEnabled();
    await expect(gm.locator('[data-hr-num="solo.lootShare"]')).toBeEnabled();
    await expect(gm.locator('[data-hr-num="solo.autoHarder"]')).toBeEnabled();

    // Turn Timed personal gates On -> unmutes solo.hours; range validates min <= max and saves
    await gm.locator('[data-hr-sw-set="solo.personal"][data-hr-sw-val="on"]').tap();
    await expect(gm.locator('[data-hr-mute-note="soloPersonalOff"]')).toBeHidden();
    await expect(gm.locator('[data-hr-num="solo.hours"]')).toBeEnabled();

    const lo = gm.locator('[data-hr-lo="solo.pack"]');
    const hi = gm.locator('[data-hr-hi="solo.pack"]');
    await lo.fill('4');
    await lo.press('Enter');
    await expect(gm.locator('[data-hr-field="solo.pack"] [data-hr-err]')).toHaveText(HOUSE_RULES_WORDS.rangeOrderError);
    await expect(lo).toHaveValue('4');

    // Force an external repaint (unrelated rule write) while lo is unfocused and in an error state:
    // the uncommitted low value and its inline error must survive until the GM finishes editing high.
    await gm.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur?.();
      hunterApp.store.apply('test-repaint', (s: any) => ({
        ...s,
        rulesOverrides: { ...(s.rulesOverrides || {}), pointsPerLevel: 4 },
      }));
    });
    await expect(gm.locator('[data-hr-num="pointsPerLevel"]')).toHaveValue('4');
    await expect(lo).toHaveValue('4');
    await expect(gm.locator('[data-hr-field="solo.pack"] [data-hr-err]')).toHaveText(HOUSE_RULES_WORDS.rangeOrderError);

    await hi.fill('5');
    await hi.press('Enter');
    await expect(gm.locator('[data-hr-field="solo.pack"] [data-hr-err]')).toBeHidden();
    await expect.poll(() => gm.evaluate(() => hunterApp.rules().solo.pack)).toEqual([4, 5]);
    await expect(lo).toHaveValue('4');
    await expect(hi).toHaveValue('5');
    await gm.locator('[data-hr-reset="pointsPerLevel"]').tap();
    await expect(gm.locator('[data-hr-num="pointsPerLevel"]')).toHaveValue('3');

    // Reverting a typed edit back to its original value before blur must not leave the field stuck
    // and ignore an outside rule update (e.g. changing solo.hours on Gates).
    const hoursInp = gm.locator('[data-hr-num="solo.hours"]');
    const origHours = await hoursInp.inputValue();
    const otherHours = origHours === '12' ? '8' : '12';
    await hoursInp.focus();
    await hoursInp.fill(otherHours);
    await hoursInp.fill(origHours);
    await hoursInp.blur();
    await gm.evaluate(nextH => {
      hunterApp.store.apply('test-outside-hours', (s: any) => ({
        ...s,
        rulesOverrides: {
          ...(s.rulesOverrides || {}),
          solo: { ...((s.rulesOverrides && s.rulesOverrides.solo) || {}), hours: nextH },
        },
      }));
    }, Number(otherHours));
    await expect(hoursInp).toHaveValue(otherHours);
    await gm.locator('[data-hr-reset="solo.hours"]').tap();
    await expect(hoursInp).toHaveValue(origHours);
  });

  await test.step('shares edit as percent, untouched rounded share skips commit, priceBase multiples show Rank E hints, and per-field Reset clears the override', async () => {
    await gm.locator('[data-hr-group="rest"] > summary').tap();
    // Pressing Enter on untouched reviveLevelShare (1/30 shown as 3.3%) must not store a false 0.033 change
    const reviveShare = gm.locator('[data-hr-num="reviveLevelShare"]');
    await expect(reviveShare).toHaveValue('3.3');
    await reviveShare.focus();
    await reviveShare.press('Enter');
    await expect(gm.locator('[data-hr-field="reviveLevelShare"] [data-hr-f-mod]')).toBeHidden();
    expect(await gm.evaluate(() => 'reviveLevelShare' in (hunterApp.store.get().rulesOverrides || {}))).toBe(false);

    const restHp = gm.locator('[data-hr-num="rest.hp"]');
    await expect(restHp).toHaveValue('25');
    await restHp.fill('50');
    await restHp.press('Enter');
    expect(await gm.evaluate(() => hunterApp.rules().rest.hp)).toBe(0.5);
    expect(await gm.evaluate(() => hunterApp.store.get().log.some((l: any) => l.text === 'Rest HP recovery set to 50%.'))).toBe(true);

    // Shop borrowing switch Off sets borrowCapPrices to 0 and shows Off hint in Shop group
    await gm.locator('[data-hr-group="shop"] > summary').tap();
    await expect(gm.locator('[data-hr-field="borrowCapPrices"] [data-hr-hint]')).toHaveText('150 gold at Rank E');
    await gm.locator('[data-hr-sw-set="borrowCapPrices"][data-hr-sw-val="off"]').tap();
    await expect(gm.locator('[data-hr-num="borrowCapPrices"]')).toHaveValue('0');
    await expect(gm.locator('[data-hr-field="borrowCapPrices"] [data-hr-hint]')).toHaveText('Off (0 gold at Rank E)');

    // Turning Shop borrowing back On restores shipped 1.5
    await gm.locator('[data-hr-sw-set="borrowCapPrices"][data-hr-sw-val="on"]').tap();
    await expect(gm.locator('[data-hr-num="borrowCapPrices"]')).toHaveValue('1.5');
    await expect(gm.locator('[data-hr-field="borrowCapPrices"] [data-hr-hint]')).toHaveText('150 gold at Rank E');

    // Sync reaches player phone without touching JSON
    await expect.poll(() => player.evaluate(() => ({
      restHp: hunterApp.rules().rest.hp,
      soloPersonal: hunterApp.rules().solo.personal,
      pack: hunterApp.rules().solo.pack,
    })), { timeout: 20_000 }).toEqual({ restHp: 0.5, soloPersonal: true, pack: [4, 5] });

    // Per-field Reset restores rest.hp back to 25% and removes its override
    await gm.locator('[data-hr-reset="rest.hp"]').tap();
    await expect(restHp).toHaveValue('25');
    expect(await gm.evaluate(() => hunterApp.rules().rest.hp)).toBe(0.25);
  });

  await test.step('Rules page shows GM-only Edit links that jump and scroll to the target group both warm and after a cold reload on #/rules, hidden for players', async () => {
    await go(player, 'rules');
    await expect(player.locator('#view-rules [data-rr-edit]')).toHaveCount(0);

    // Warm jump from #/rules -> #/gm
    await go(gm, 'rules');
    const shadowsEdit = gm.locator('#rr-shadows [data-rr-edit="shadows"]');
    await expect(shadowsEdit).toBeVisible();
    await shadowsEdit.tap();
    await expect(gm.locator('#view-gm')).toBeVisible();
    await expect(gm.locator('[data-hr-group="shadows"]')).toHaveAttribute('open', '');
    await expect(gm.locator('[data-hr-num="shadow.maxAttempts"]')).toBeVisible();
    await expect.poll(() => gm.evaluate(() => {
      const r = document.querySelector('[data-hr-group="shadows"]')?.getBoundingClientRect();
      return r ? r.top >= -4 && r.top < window.innerHeight : false;
    })).toBe(true);

    // Cold reload directly on #/rules (before #view-gm has ever mounted) -> Edit link opens and scrolls to Shadows
    await gm.goto('/#/rules', { waitUntil: 'networkidle' });
    await gm.reload({ waitUntil: 'networkidle' });
    await gm.waitForFunction(() => window.hunterApp && document.querySelectorAll('#nav-top a').length > 0, null, { timeout: 15_000 });
    await dismissAll(gm, 4);
    expect(await gm.locator('#gm-rules').count(), 'GM view is truly cold before tapping Edit').toBe(0);
    const coldEdit = gm.locator('#rr-shadows [data-rr-edit="shadows"]');
    await expect(coldEdit).toBeVisible();
    await coldEdit.tap();
    await expect(gm.locator('#view-gm')).toBeVisible();
    await expect(gm.locator('[data-hr-group="shadows"]')).toHaveAttribute('open', '');
    await expect(gm.locator('[data-hr-num="shadow.maxAttempts"]')).toBeVisible();
    await expect.poll(() => gm.evaluate(() => {
      const r = document.querySelector('[data-hr-group="shadows"]')?.getBoundingClientRect();
      return r ? r.top >= -4 && r.top < window.innerHeight : false;
    })).toBe(true);
  });
});

test('old save with rankColors in rulesOverrides loads cleanly with no error line and fits 360px and 1280px with 44px targets', async ({ device }) => {
  const gm = (await device('gm-legacy', { viewport: SMALL_PHONE })).page;
  await onboardGM(gm);

  // Inject legacy rankColors alongside a real rule override in storage and reload
  await gm.evaluate(schema => {
    const raw = JSON.parse(localStorage.getItem('hunter-system-v5')!);
    raw.schema = schema;
    raw.rulesOverrides = { ...(raw.rulesOverrides || {}), rankColors: { E: '#112233', S: '#ff0000' }, pointsPerLevel: 5 };
    localStorage.setItem('hunter-system-v5', JSON.stringify(raw));
  }, SCHEMA);
  await openApp(gm);
  await dismissAll(gm, 4);

  const loaded = await gm.evaluate(() => ({
    ov: hunterApp.store.get().rulesOverrides,
    notices: hunterApp.store.notices(),
  }));
  expect(loaded.ov).toEqual({ pointsPerLevel: 5 });
  expect(loaded.notices).toEqual([]);

  // Check 360px and 1280px fit: zero horizontal overflow and >= 44px tap targets
  for (const vp of [SMALL_PHONE, LAPTOP]) {
    await gm.setViewportSize(vp);
    await gmSection(gm, 'rules');
    const grp = gm.locator('[data-hr-group="leveling"]');
    if (!(await grp.evaluate((el: HTMLDetailsElement) => el.open))) {
      await grp.locator(':scope > summary').click();
    }
    const metrics = await gm.evaluate(() => {
      const ctls = [...document.querySelectorAll('#gm-rules button:not([hidden]), #gm-rules input:not([hidden]), #gm-rules select:not([hidden]), #gm-rules details > summary')]
        .filter(el => (el as HTMLElement).offsetParent !== null)
        .map(el => {
          const r = el.getBoundingClientRect();
          return { tag: el.tagName, h: Math.round(r.height), right: Math.round(r.right) };
        });
      return {
        innerW: window.innerWidth,
        scrollW: document.documentElement.scrollWidth,
        minH: Math.min(...ctls.map(c => c.h)),
        maxRight: Math.max(...ctls.map(c => c.right)),
      };
    });
    expect(metrics.scrollW, `no sideways scroll at ${vp.width}px`).toBeLessThanOrEqual(metrics.innerW);
    expect(metrics.minH, `all House rules controls >= 44px at ${vp.width}px`).toBeGreaterThanOrEqual(44);
    expect(metrics.maxRight, `all controls inside viewport at ${vp.width}px`).toBeLessThanOrEqual(metrics.innerW + 1);
  }
});
