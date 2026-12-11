// Searchable pickers on long lists (declutter d16, FABLE-7, AW-views-6):
// Skills Add from list, Sheet Add status, Fight Add fold Monster & NPC selects, and Shadows Grant a shadow Monster select.
// Proves pick.js detaches/re-attaches option nodes instead of option.hidden and dynamically wraps/unwraps as lists grow/shrink.
import { test, expect, SMALL_PHONE, onboardPlayer, onboardGM, go, statusTab, openAddStatus, answerWindow, activeHunter, chooseList } from './helpers.ts';

test('Skills Add from list and Sheet Add status use searchable pickers on a 360px phone', async ({ device }) => {
  const page = (await device('player', { viewport: SMALL_PHONE })).page;
  await onboardPlayer(page, 'Kira Pick');

  await test.step('Sheet Add status detaches non-matching option nodes, shows empty state, restores on clear, and resets after Add', async () => {
    await openAddStatus(page);
    const box = page.locator('#view-status [data-cond-box]');
    const sel = box.locator('[data-cond-sel]');
    const search = box.locator('.mk-pick-q');
    await expect(search).toBeVisible();

    const totalBefore = await sel.evaluate((s: HTMLSelectElement) => s.options.length);
    expect(totalBefore).toBeGreaterThan(14);

    // Filter detaches non-matching options from the DOM (not option.hidden)
    await search.fill('pois');
    const filtered = await sel.evaluate((s: HTMLSelectElement) => ({
      vals: [...s.options].map(o => o.value),
      anyHidden: [...s.options].some(o => o.hidden),
    }));
    expect(filtered.anyHidden).toBe(false);
    expect(filtered.vals).toContain('poisoned');
    expect(filtered.vals).not.toContain('hasted');
    expect(filtered.vals.length).toBeLessThan(totalBefore);

    // Unmatched query shows empty hint
    await search.fill('zzzznotastatus');
    await expect(box.locator('.mk-pick-empty')).toBeVisible();
    await expect(box.locator('.mk-pick-empty')).toHaveText('No matches.');

    // Clear restores all options in original order
    await search.fill('');
    await expect(box.locator('.mk-pick-empty')).toBeHidden();
    expect(await sel.evaluate((s: HTMLSelectElement) => s.options.length)).toBe(totalBefore);

    // Search, Enter moves focus to select, select Hasted, Add applies it and resets search for next open
    await search.fill('hasted');
    await search.press('Enter');
    await expect(sel).toBeFocused();
    await sel.selectOption('hasted');
    await box.locator('[data-cond-add]').tap();
    await expect(page.locator('#view-status [data-chips] [data-chip="hasted"]')).toHaveCount(1);
    await expect(box).toBeHidden();

    // Reopening + Status shows a clean search box and full option list
    await openAddStatus(page);
    await expect(search).toHaveValue('');
    expect(await sel.evaluate((s: HTMLSelectElement) => s.options.length)).toBe(totalBefore);
  });

  await test.step('Skills Add from list filters built-in and library skills, shows No matches, Clear restores, and picking learns the skill', async () => {
    // Seed a custom library skill so both built-in and library rows are searchable
    await page.evaluate(() => {
      const s = hunterApp.store.get();
      hunterApp.store.apply('seed-pick-skill', (cur: any) => ({
        ...cur,
        library: {
          ...cur.library,
          skills: [
            ...cur.library.skills,
            { id: 'sk_pick1', name: 'Frost Fang', type: 'passive', level: 1, label: null, desc: 'Adds 1 Agility.', bonus: { agi: 1 } },
          ],
        },
      }));
      return s.library.skills.length;
    });

    await statusTab(page, 'skills');
    await page.locator('#view-status [data-panel="skills"] [data-seeds]').tap();
    const dlg = page.locator('.sys-overlay.show [role="dialog"]');
    await expect(dlg).toBeVisible();
    await expect(dlg.locator('.sys-title')).toHaveText('Add from list');

    const q = dlg.locator('[data-pk-q]');
    const clearBtn = dlg.locator('[data-pk-clear]');
    const emptyEl = dlg.locator('[data-pk-empty]');
    const optBtns = dlg.locator('.sys-actions button:not([data-cancel])');
    const cancelBtn = dlg.locator('.sys-actions button[data-cancel]');

    await expect(q).toBeVisible();
    await expect(clearBtn).toBeHidden();
    const allCount = await optBtns.count();
    expect(allCount).toBeGreaterThan(8);

    // Multi-token search across name + type + library tag
    await q.fill('frost library');
    await expect(clearBtn).toBeVisible();
    await expect(optBtns.locator('visible=true')).toHaveCount(1);
    await expect(optBtns.locator('visible=true').first()).toHaveText('Frost Fang (passive, library)');
    await expect(cancelBtn).toBeVisible();

    // No matches shows calm message while keeping Cancel visible
    await q.fill('zzzznoskill');
    await expect(optBtns.locator('visible=true')).toHaveCount(0);
    await expect(emptyEl).toBeVisible();
    await expect(emptyEl).toHaveText('No matches.');
    await expect(cancelBtn).toBeVisible();

    // Clear restores all choices and focuses search
    await clearBtn.tap();
    await expect(q).toHaveValue('');
    await expect(clearBtn).toBeHidden();
    await expect(emptyEl).toBeHidden();
    await expect(optBtns.locator('visible=true')).toHaveCount(allCount);

    // Search for Stealth, press Enter to focus it, pick it, and confirm Skill acquired
    await q.fill('stealth');
    await expect(optBtns.locator('visible=true')).toHaveCount(1);
    await q.press('Enter');
    await expect(optBtns.locator('visible=true').first()).toBeFocused();
    await optBtns.locator('visible=true').first().tap();
    await answerWindow(page, 'Skill acquired');

    const h = await activeHunter(page);
    expect(h.skills.some((s: any) => s.name === 'Stealth')).toBe(true);
  });
});

test('Fight Add fold Monster/NPC picks and Shadows Grant a shadow Monster pick are searchable and detach options', async ({ device }) => {
  const page = (await device('gm', { viewport: SMALL_PHONE })).page;
  await onboardGM(page);

  await test.step('Fight Add fold Monster select is searchable immediately and detaches non-matching options', async () => {
    await chooseList(page);
    await go(page, 'combat');
    const bld = page.locator('#view-combat [data-build]');
    await expect(bld).toBeVisible();

    const msel = bld.locator('[data-msel]');
    const mbox = msel.locator('xpath=ancestor::span[contains(@class,"mk-pick")]');
    const mq = mbox.locator('.mk-pick-q');
    await expect(mq).toBeVisible();

    const total = await msel.evaluate((s: HTMLSelectElement) => s.options.length);
    expect(total).toBeGreaterThan(30);

    await mq.fill('igris');
    const filt = await msel.evaluate((s: HTMLSelectElement) => ({
      vals: [...s.options].map(o => o.value),
      anyHidden: [...s.options].some(o => o.hidden),
    }));
    expect(filt.anyHidden).toBe(false);
    expect(filt.vals).toContain('seed:igris');
    expect(filt.vals).not.toContain('seed:cerberus');

    await msel.selectOption('seed:igris');
    await bld.locator('[data-addm]').tap();
    await expect(page.locator('#view-combat .cmb-list')).toContainText('Igris');
  });

  await test.step('Fight Add fold NPC select wraps when NPCs exceed 14 and unwraps when trimmed below 15', async () => {
    const bld = page.locator('#view-combat [data-build]');
    const nsel = bld.locator('[data-nsel]');
    // With 0 NPCs, no search box wraps nsel
    await expect(nsel.locator('xpath=ancestor::span[contains(@class,"mk-pick")]')).toHaveCount(0);

    // Seed 15 NPCs (> PICK_LONG = 14)
    await page.evaluate(() => {
      hunterApp.store.apply('seed-15-npcs', (s: any) => ({
        ...s,
        library: {
          ...s.library,
          npcs: Array.from({ length: 15 }, (_, i) => ({
            id: `npc_${901 + i}`,
            name: i === 11 ? 'Sera Vanguard' : `Guild Scout ${i + 1}`,
            rank: 'C' as const,
            tier: 'normal' as const,
            archetype: 'skirmisher' as const,
            defaultSide: (i === 11 ? 'foe' : 'party') as 'party' | 'foe',
            skill: 3,
            tweak: { hp: 1, dealt: 1, traits: [] },
            abilities: [],
            statuses: [],
            notes: [],
          })),
        },
      }));
    });

    const nbox = nsel.locator('xpath=ancestor::span[contains(@class,"mk-pick")]');
    const nq = nbox.locator('.mk-pick-q');
    await expect(nq).toBeVisible();

    await nq.fill('vanguard');
    const nfilt = await nsel.evaluate((s: HTMLSelectElement) => ({
      vals: [...s.options].map(o => o.value),
      anyHidden: [...s.options].some(o => o.hidden),
    }));
    expect(nfilt.anyHidden).toBe(false);
    expect(nfilt.vals).toContain('npc_912');
    expect(nfilt.vals).not.toContain('npc_902');

    await nsel.selectOption('npc_912');
    await expect(bld.locator('[data-nside]')).toHaveValue('foe');
    await bld.locator('[data-addn]').tap();
    await expect(page.locator('#view-combat .cmb-list')).toContainText('Sera Vanguard');

    // Shrink NPCs back to 3 (<= 14): picker cleanly unwraps
    await page.evaluate(() => {
      hunterApp.store.apply('trim-npcs', (s: any) => ({
        ...s,
        library: { ...s.library, npcs: s.library.npcs.slice(0, 3) },
      }));
    });
    await expect(nsel.locator('xpath=ancestor::span[contains(@class,"mk-pick")]')).toHaveCount(0);
    expect(await nsel.evaluate((s: HTMLSelectElement) => s.options.length)).toBe(3);
  });

  await test.step('Shadows Grant a shadow Monster select is searchable, detaches options, and grants the chosen monster', async () => {
    await go(page, 'shadows');
    const gmBox = page.locator('#view-shadows [data-shgm]');
    await expect(gmBox).toBeVisible();

    const sel = gmBox.locator('[data-shmsel]');
    const q = gmBox.locator('.mk-pick-q');
    await expect(q).toBeVisible();

    await q.fill('cerberus');
    const filt = await sel.evaluate((s: HTMLSelectElement) => ({
      vals: [...s.options].map(o => o.value),
      anyHidden: [...s.options].some(o => o.hidden),
    }));
    expect(filt.anyHidden).toBe(false);
    expect(filt.vals).toContain('seed:cerberus');
    expect(filt.vals).not.toContain('seed:igris');

    await sel.selectOption('seed:cerberus');
    await gmBox.locator('[data-shgrant]').tap();
    await answerWindow(page, 'ARISE', 'Arise');
    await expect(page.locator('#view-shadows [data-shroster]')).toContainText('Cerberus');
  });
});
