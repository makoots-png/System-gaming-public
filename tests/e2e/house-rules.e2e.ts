// Browser tests for the House rules screen (units c1 and c3): four Table style cards with diff preview and Undo,
// nine switches in Neon's order, 38 curated plain-form fields in five groups, percent share display, Rank E gold
// hints, switch-driven muting, per-field Reset, GM-only Rules page Edit links, folded Advanced JSON, live room sync,
// and silent rankColors retirement on old saves.
import { HOUSE_RULES_WORDS, RULE_FIELDS, RULE_FIELD_GROUPS, RULE_SWITCHES } from '../../src/core/rule-fields.ts';
import { RULE_PRESETS, RULE_PRESET_WORDS } from '../../src/core/rule-presets.ts';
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
  gmTab,
  openApp,
  openMore,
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

    // Warm jump from #/rules -> #/house-rules
    await go(gm, 'rules');
    const shadowsEdit = gm.locator('#rr-shadows [data-rr-edit="shadows"]');
    await expect(shadowsEdit).toBeVisible();
    await shadowsEdit.tap();
    await expect(gm.locator('#view-house-rules')).toBeVisible();
    await expect(gm.locator('[data-hr-group="shadows"]')).toHaveAttribute('open', '');
    await expect(gm.locator('[data-hr-num="shadow.maxAttempts"]')).toBeVisible();
    await expect.poll(() => gm.evaluate(() => {
      const r = document.querySelector('[data-hr-group="shadows"]')?.getBoundingClientRect();
      return r ? r.top >= -4 && r.top < window.innerHeight : false;
    })).toBe(true);

    // Cold reload directly on #/rules (before #view-house-rules has ever mounted) -> Edit link opens and scrolls to Shadows
    await gm.goto('/#/rules', { waitUntil: 'networkidle' });
    await gm.reload({ waitUntil: 'networkidle' });
    await gm.waitForFunction(() => window.hunterApp && document.querySelectorAll('#nav-top a').length > 0, null, { timeout: 15_000 });
    await dismissAll(gm, 4);
    expect(await gm.locator('#gm-rules').count(), 'House rules view is truly cold before tapping Edit').toBe(0);
    const coldEdit = gm.locator('#rr-shadows [data-rr-edit="shadows"]');
    await expect(coldEdit).toBeVisible();
    await coldEdit.tap();
    await expect(gm.locator('#view-house-rules')).toBeVisible();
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

test('GM previews, applies, and undoes Table styles in a 2x2 phone grid while keeping non-table rules and syncing to players', async ({ device }) => {
  const gm = (await device('gm-styles', { viewport: SMALL_PHONE })).page;
  const player = (await device('player-styles', { viewport: SMALL_PHONE })).page;
  await onboardGM(gm);
  const code = await createRoom(gm);
  await onboardPlayer(player, 'Rina', code);
  await dismissAll(player, 4);

  // Seed GM-only gateNames, roll table, and phone backupCap alongside a custom table rule
  await gm.evaluate(() => {
    hunterApp.store.apply('test-seed', (s: any) => ({
      ...s,
      rulesOverrides: {
        ...s.rulesOverrides,
        xpPerLevel: 80,
        gateNames: ['Iron Spire'],
        gmTables: { loot: ['Sunstone'] },
        backupCap: 12,
      },
    }));
  });

  await gmSection(gm, 'rules');

  await test.step('four style cards sit in a 2x2 grid on 360px phones with no style active when custom table rules exist', async () => {
    const ids = await gm.locator('#hr-styles [data-hr-style]').evaluateAll(els =>
      els.map(el => (el as HTMLElement).dataset.hrStyle),
    );
    expect(ids).toEqual(RULE_PRESETS.map(p => p.id));

    const cols = await gm.locator('#hr-styles').evaluate(el => {
      const cards = [...el.querySelectorAll('[data-hr-style]')].map(c => c.getBoundingClientRect());
      return {
        row1SameY: Math.abs(cards[0]!.top - cards[1]!.top) <= 2,
        row2Below: cards[2]!.top > cards[0]!.bottom,
        row2SameY: Math.abs(cards[2]!.top - cards[3]!.top) <= 2,
        minH: Math.min(...cards.map(c => c.height)),
      };
    });
    expect(cols.row1SameY).toBe(true);
    expect(cols.row2Below).toBe(true);
    expect(cols.row2SameY).toBe(true);
    expect(cols.minH).toBeGreaterThanOrEqual(44);
    await expect(gm.locator('#hr-styles [data-hr-style-active]:not([hidden])')).toHaveCount(0);
  });

  await test.step('tapping Gritty previews the diff, Apply updates table rules and syncs to the player while keeping non-table rules', async () => {
    await gm.locator('[data-hr-style="gritty"]').tap();
    const panel = gm.locator('#hr-style-panel');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText(RULE_PRESET_WORDS.changeCount('Gritty', 12));
    await expect(panel).toContainText(RULE_PRESET_WORDS.scopeNote);
    await expect(panel.locator('.hr-style-diff li')).toHaveCount(12);

    await gm.locator('[data-hr-style-apply="gritty"]').tap();
    await expect(gm.locator('[data-hr-style="gritty"] [data-hr-style-active]')).toBeVisible();
    await expect(panel).toContainText(RULE_PRESET_WORDS.applied('Gritty'));
    await expect(gm.locator('[data-hr-style-undo]')).toBeVisible();

    const afterApply = await gm.evaluate(() => ({
      ov: hunterApp.store.get().rulesOverrides,
      R: {
        diff: hunterApp.rules().fight.difficulty.default,
        levelUpRestore: hunterApp.rules().levelUpRestore,
        borrowCap: hunterApp.rules().borrowCapPrices,
        xpPerLevel: hunterApp.rules().xpPerLevel,
      },
    }));
    expect(afterApply.R).toEqual({ diff: 7, levelUpRestore: false, borrowCap: 0, xpPerLevel: 100 });
    expect((afterApply.ov as any).gateNames).toEqual(['Iron Spire']);
    expect((afterApply.ov as any).gmTables).toEqual({ loot: ['Sunstone'] });
    expect((afterApply.ov as any).backupCap).toBe(12);

    await expect.poll(() => player.evaluate(() => ({
      diff: hunterApp.rules().fight.difficulty.default,
      levelUpRestore: hunterApp.rules().levelUpRestore,
    })), { timeout: 20_000 }).toEqual({ diff: 7, levelUpRestore: false });
  });

  await test.step('Undo restores the prior custom table rules while preserving non-table rules', async () => {
    await gm.locator('[data-hr-style-undo]').tap();
    await expect(gm.locator('#hr-style-panel')).toBeHidden();
    await expect(gm.locator('#hr-styles [data-hr-style-active]:not([hidden])')).toHaveCount(0);

    const afterUndo = await gm.evaluate(() => ({
      xpPerLevel: hunterApp.rules().xpPerLevel,
      diff: hunterApp.rules().fight.difficulty.default,
      gateNames: (hunterApp.store.get().rulesOverrides as any).gateNames,
      gmTables: (hunterApp.store.get().rulesOverrides as any).gmTables,
      backupCap: (hunterApp.store.get().rulesOverrides as any).backupCap,
    }));
    expect(afterUndo).toEqual({
      xpPerLevel: 80,
      diff: 5,
      gateNames: ['Iron Spire'],
      gmTables: { loot: ['Sunstone'] },
      backupCap: 12,
    });
  });

  await test.step('applying Standard marks Standard active, peeking preserves Undo, and a manual switch edit clears active and Undo', async () => {
    await gm.locator('[data-hr-style="standard"]').tap();
    await expect(gm.locator('#hr-style-panel .hr-style-diff li')).toHaveCount(1);
    await gm.locator('[data-hr-style-apply="standard"]').tap();
    await expect(gm.locator('[data-hr-style="standard"] [data-hr-style-active]')).toBeVisible();
    await expect(gm.locator('[data-hr-style-undo]')).toBeVisible();

    // Peeking at another style and canceling keeps Undo alive while Standard is still active
    await gm.locator('[data-hr-style="oneshot"]').tap();
    await expect(gm.locator('#hr-style-panel')).toContainText(RULE_PRESET_WORDS.changeCount('Fast One-Shot', 9));
    await gm.locator('[data-hr-style-cancel]').tap();
    await expect(gm.locator('[data-hr-style-undo]')).toBeVisible();

    // Tapping Standard while already active reports already active with Close button, and Close returns to Undo
    await gm.locator('[data-hr-style="standard"]').tap();
    await expect(gm.locator('#hr-style-panel')).toContainText(RULE_PRESET_WORDS.alreadyActive('Standard'));
    await gm.locator('[data-hr-style-cancel]').tap();
    await expect(gm.locator('[data-hr-style-undo]')).toBeVisible();

    // Apply Solo-Friendly, then flip a switch inside House rules -> active badge and Undo bar clear
    await gm.locator('[data-hr-style="solo"]').tap();
    await gm.locator('[data-hr-style-apply="solo"]').tap();
    await expect(gm.locator('[data-hr-style="solo"] [data-hr-style-active]')).toBeVisible();
    await gm.locator('[data-hr-sw-set="feats.on"][data-hr-sw-val="off"]').tap();
    await expect(gm.locator('#hr-styles [data-hr-style-active]:not([hidden])')).toHaveCount(0);
    await expect(gm.locator('#hr-style-panel')).toBeHidden();
  });

  await test.step('a table-rule write outside House rules clears Undo and keeps the outside change', async () => {
    await gm.locator('[data-hr-style="gritty"]').tap();
    await gm.locator('[data-hr-style-apply="gritty"]').tap();
    await expect(gm.locator('[data-hr-style-undo]')).toBeVisible();

    await gm.evaluate(() => {
      hunterApp.store.apply('outside-trade', (s: any) => ({
        ...s,
        rulesOverrides: {
          ...s.rulesOverrides,
          trade: { on: false },
        },
      }));
    });
    await gmSection(gm, 'rules');
    await expect(gm.locator('[data-hr-style-undo]')).toHaveCount(0);
    expect(await gm.evaluate(() => hunterApp.rules().trade.on)).toBe(false);
  });

  await test.step('unsaved Advanced JSON edits prompt before a style apply overwrites them', async () => {
    await gm.locator('#gm-r-adv > summary').tap();
    const ta = gm.locator('#gm-r-text');
    await ta.fill('{"xpPerLevel": 77}');
    await gm.locator('[data-hr-style="oneshot"]').tap();
    await gm.locator('[data-hr-style-apply="oneshot"]').tap();

    // Confirm modal appears; Cancel keeps dirty JSON text untouched
    const dlg = gm.locator('.sys-window');
    await expect(dlg).toContainText(RULE_PRESET_WORDS.discardJsonTitle);
    await dlg.getByRole('button', { name: 'Cancel' }).tap();
    await expect(ta).toHaveValue('{"xpPerLevel": 77}');
    expect(await gm.evaluate(() => hunterApp.rules().xpPerLevel)).toBe(100);

    // Confirming discards dirty JSON and applies Fast One-Shot
    await gm.locator('[data-hr-style-apply="oneshot"]').tap();
    await expect(dlg).toContainText(RULE_PRESET_WORDS.discardJsonTitle);
    await dlg.getByRole('button', { name: RULE_PRESET_WORDS.applyLabel('Fast One-Shot') }).tap();
    await expect(gm.locator('[data-hr-style="oneshot"] [data-hr-style-active]')).toBeVisible();
    expect(await gm.evaluate(() => hunterApp.rules().xpPerLevel)).toBe(50);
  });
});

test('House rules opens from More, Prep, and Rules header, filters switches and fields, folds Damage types, and hides Keystone rows while off', async ({ device }) => {
  const gm = (await device('gm-d1', { viewport: SMALL_PHONE })).page;
  const player = (await device('player-d1', { viewport: SMALL_PHONE })).page;
  await onboardGM(gm);
  const code = await createRoom(gm);
  await onboardPlayer(player, 'Taro', code);
  await dismissAll(player, 4);

  await test.step('player sees no House rules button in Rules header or More', async () => {
    await go(player, 'rules');
    await expect(player.locator('#view-rules [data-rr-hr]')).toBeHidden();
    await openMore(player);
    await expect(player.locator('#more-sheet [data-more-route="house-rules"]')).toHaveCount(0);
    await player.locator('#more-sheet [data-more-close]').tap();
  });

  await test.step('GM opens House rules in one tap from More, Prep pointer row, and Rules header, and open load at 360 is compact', async () => {
    // From More
    await openMore(gm);
    await gm.locator('#more-sheet [data-more-route="house-rules"]').tap();
    await expect(gm.locator('#view-house-rules')).toBeVisible();

    const openControls = await gm.evaluate(() => {
      const main = document.getElementById('main')!;
      return [...main.querySelectorAll('button, input, select, textarea, details > summary, a[href]')]
        .filter(el => {
          if (!(el instanceof HTMLElement)) return false;
          if (el.hidden || el.closest('[hidden]') || el.closest('[inert]')) return false;
          const closed = el.closest('details:not([open])');
          if (closed) {
            const sum = closed.querySelector(':scope > summary');
            if (!sum || (el !== sum && !sum.contains(el))) return false;
          }
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        })
        .length;
    });
    expect(openControls, 'open load drops from 88 to about 40 at 360px').toBeLessThanOrEqual(42);
    await expect(gm.locator('#gm-dt-statuses-fold')).not.toHaveAttribute('open', '');

    // From Rules header
    await go(gm, 'rules');
    await expect(gm.locator('#view-rules [data-rr-hr]')).toBeVisible();
    await gm.locator('#view-rules [data-rr-hr]').tap();
    await expect(gm.locator('#view-house-rules')).toBeVisible();

    // Flip one rule, then verify Prep has no House rules fold and shows one pointer row with live change count
    await gm.locator('[data-hr-sw-set="feats.on"][data-hr-sw-val="off"]').tap();
    await gmTab(gm, 'prep');
    await expect(gm.locator('#view-prep .gm-sec[data-sec="rules"]')).toHaveCount(0);
    await expect(gm.locator('#gm-prep-rules')).toBeVisible();
    await expect(gm.locator('#gm-hsum-rules')).toHaveText('1 changed');
    await gm.locator('#gm-prep-rules [data-prep-go="house-rules"]').tap();
    await expect(gm.locator('#view-house-rules')).toBeVisible();
    await gm.locator('[data-hr-sw-set="feats.on"][data-hr-sw-val="on"]').tap();
  });

  await test.step('typing in Filter rules filters switches, fields, group titles, and sections, respects manual fold on repaint, and restores on Clear or Escape', async () => {
    const filter = gm.locator('#hr-filter');
    await expect(gm.locator('[data-hr-group="rest"]')).not.toHaveAttribute('open', '');
    await filter.fill('rest');
    await expect(gm.locator('#hr-filter-count')).toHaveText('13 matches');
    await expect(gm.locator('#hr-styles-sec')).toBeHidden();
    await expect(gm.locator('#gm-dt')).toBeHidden();
    await expect(gm.locator('#hr-switches [data-hr-sw]:not([hidden])')).toHaveCount(1);
    await expect(gm.locator('[data-hr-sw="levelUpRestore"]')).toBeVisible();
    await expect(gm.locator('[data-hr-group="rest"]')).toHaveAttribute('open', '');
    await expect(gm.locator('[data-hr-group="rest"] [data-hr-field]:not([hidden])')).toHaveCount(12);
    await expect(gm.locator('[data-hr-group="shadows"]')).toBeHidden();

    // Narrowing with two words keeps only matching field, and folding the group stays folded across a repaint
    await filter.fill('rest hp');
    await expect(gm.locator('#hr-filter-count')).toHaveText('2 matches');
    await expect(gm.locator('[data-hr-group="rest"] [data-hr-field]:not([hidden])')).toHaveCount(1);
    await gm.locator('[data-hr-group="rest"] > summary').tap();
    await expect(gm.locator('[data-hr-group="rest"]')).not.toHaveAttribute('open', '');
    await gm.evaluate(() => new Promise<void>(resolve => {
      hunterApp.store.update(() => {}, 'test-repaint');
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    }));
    await expect(gm.locator('[data-hr-group="rest"]')).not.toHaveAttribute('open', '');

    // Pressing Enter on an unchanged number field while filtered does not show the unrelated Keystones mute note
    await filter.fill('xp per level');
    await expect(gm.locator('[data-hr-mute-note="keystoneOff"]')).toBeHidden();
    const xpInp = gm.locator('[data-hr-num="xpPerLevel"]');
    await xpInp.focus();
    await xpInp.press('Enter');
    await expect(gm.locator('[data-hr-mute-note="keystoneOff"]')).toBeHidden();

    // Group titles ("loot", "death") and extra sections ("poison", "grievous", "json") match
    await filter.fill('loot');
    await expect(gm.locator('[data-hr-group="shop"]')).toBeVisible();
    await expect(gm.locator('[data-hr-group="shop"]')).toHaveAttribute('open', '');
    await filter.fill('poison');
    await expect(gm.locator('#gm-dt')).toBeVisible();
    await expect(gm.locator('#gm-dt-statuses-fold')).toHaveAttribute('open', '');
    await expect(gm.locator('#gm-dt-abilities-fold')).not.toHaveAttribute('open', '');
    await filter.fill('abilities');
    await expect(gm.locator('#gm-dt')).toBeVisible();
    await expect(gm.locator('#gm-dt-abilities-fold')).toHaveAttribute('open', '');
    await expect(gm.locator('#gm-dt-statuses-fold')).not.toHaveAttribute('open', '');
    await filter.fill('grievous');
    await expect(gm.locator('#gm-gw')).toBeVisible();
    await filter.fill('json');
    await expect(gm.locator('#gm-r-adv')).toBeVisible();
    await expect(gm.locator('#gm-r-adv')).toHaveAttribute('open', '');

    // Escape clears the filter and restores pre-filter closed state
    await filter.focus();
    await filter.press('Escape');
    await expect(filter).toHaveValue('');
    await expect(gm.locator('#hr-styles-sec')).toBeVisible();
    await expect(gm.locator('[data-hr-group="rest"]')).not.toHaveAttribute('open', '');
    await expect(gm.locator('#gm-r-adv')).not.toHaveAttribute('open', '');
    await expect(gm.locator('#gm-dt-statuses-fold')).not.toHaveAttribute('open', '');
    await expect(gm.locator('#gm-dt-abilities-fold')).not.toHaveAttribute('open', '');

    // No-match message and Clear button
    await filter.fill('zzzznotarule');
    await expect(gm.locator('#hr-filter-count')).toHaveText('0 matches');
    await expect(gm.locator('#hr-filter-empty')).toBeVisible();
    await gm.locator('#hr-filter-clear').tap();
    await expect(filter).toHaveValue('');
    await expect(gm.locator('#hr-filter-empty')).toBeHidden();
    await expect(gm.locator('#hr-styles-sec')).toBeVisible();
    await expect(gm.locator('#gm-dt')).toBeVisible();
    await expect(gm.locator('[data-hr-group="rest"]')).not.toHaveAttribute('open', '');
  });

  await test.step('Keystone damage-type rows hide while Keystones are off, preserve overrides, and Rules Edit link opens the fold', async () => {
    // Open Damage types statuses fold with Keystones off -> only 4 built-in status rows
    await gm.locator('#gm-dt-statuses-fold > summary').tap();
    await expect(gm.locator('#gm-dt-statuses [data-dt-row]')).toHaveCount(4);

    // Turn Keystones on -> 4 statuses + 7 Keystone rows = 11 rows; override Executioner -> True
    await gm.locator('[data-hr-sw-set="fight.keystone.on"][data-hr-sw-val="on"]').tap();
    await expect(gm.locator('#gm-dt-statuses [data-dt-row]')).toHaveCount(11);
    await gm.locator('[data-dt-kind="rule"][data-dt-key="keystone-executioner"][data-dt-val="true"]').tap();

    // Turn Keystones off -> 7 Keystone rows hide again, override untouched
    await gm.locator('[data-hr-sw-set="fight.keystone.on"][data-hr-sw-val="off"]').tap();
    await expect(gm.locator('#gm-dt-statuses [data-dt-row]')).toHaveCount(4);
    const kept = await gm.evaluate(() => hunterApp.store.get().rulesOverrides?.fight?.damageTypes?.['keystone-executioner']);
    expect(kept).toBe('true');

    // Close fold, set a filter, jump to Rules, tap Edit on Armor and Resist -> clears filter and opens Damage types fold
    await gm.locator('#gm-dt-statuses-fold > summary').tap();
    await expect(gm.locator('#gm-dt-statuses-fold')).not.toHaveAttribute('open', '');
    await gm.locator('#hr-filter').fill('rest');
    await go(gm, 'rules');
    await gm.locator('#rr-armor [data-rr-edit="armor"]').tap();
    await expect(gm.locator('#view-house-rules')).toBeVisible();
    await expect(gm.locator('#hr-filter')).toHaveValue('');
    await expect(gm.locator('#gm-dt-statuses-fold')).toHaveAttribute('open', '');
    await expect(gm.locator('#gm-dt-statuses [data-dt-row]').first()).toBeVisible();
  });

  await test.step('desktop Prep workspace sub-bar includes House rules, and desk Rules drawer Edit opens target fold while already on House rules', async () => {
    await gm.setViewportSize(LAPTOP);
    await go(gm, 'workshop');
    const subLink = gm.locator('#nav-sub a[href="#/house-rules"]');
    await expect(subLink).toBeVisible();
    await subLink.click();
    await expect(gm.locator('#view-house-rules')).toBeVisible();
    await expect(subLink).toHaveAttribute('aria-current', 'page');

    // Open the desk Rules drawer while already on House rules and tap Skills Edit -> closes drawer and opens Abilities fold
    await gm.locator('#hr-filter').fill('rest');
    await gm.locator('#rules-toggle').click();
    await expect(gm.locator('#desk-drawer')).toBeVisible();
    await gm.locator('#desk-drawer [data-rr-edit="skills"]').click();
    await expect(gm.locator('#desk-drawer')).toBeHidden();
    await expect(gm.locator('#view-house-rules')).toBeVisible();
    await expect(gm.locator('#hr-filter')).toHaveValue('');
    await expect(gm.locator('#gm-dt-abilities-fold')).toHaveAttribute('open', '');
  });
});
