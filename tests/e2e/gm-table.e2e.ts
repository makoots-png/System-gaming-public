// Slice 6 GM Table redesign (Live & Prep sub-tabs, slim Party cards + read-only Hunter Inspector,
// Waiting queue for reported uses & player words excluding trades, and self-contained action sheets).
import { EXAMPLE_STORIES } from '../../src/core/registry/stories.ts';
import { WORD_WORDS } from '../../src/core/sync/word.ts';
import { test, expect, onboardGM, setupGoblinDenGM, onboardPlayer, createRoom, dismissAll, go, statusTab, gmTab, gmAction, gmSection, inspectHunter, activeHunter, answerWindow, bagAct, openRoster, closeRoster, switchHunter, LAPTOP, SMALL_PHONE, adhoc } from './helpers.ts';

test('GM Table is live play only and Prep is its own view with Make row, Story running pill, and Roll table to Quest sheet', async ({ device }) => {
  const gm = (await device('gm', { viewport: SMALL_PHONE })).page;
  await setupGoblinDenGM(gm);
  await go(gm, 'gm');

  await test.step('Table shows live play only with no Prep sub-tab or Prep pane', async () => {
    await expect(gm.locator('#view-gm')).toBeVisible();
    await expect(gm.locator('#view-gm [data-gm-tab]')).toHaveCount(0);
    await expect(gm.locator('#view-gm [data-gm-pane="live"]')).toBeVisible();
    await expect(gm.locator('#view-gm [data-gm-pane="prep"]')).toHaveCount(0);
    await expect(gm.locator('#gm-waiting-queue')).toBeVisible();
    await expect(gm.locator('#gm-waiting-queue')).toHaveAttribute('data-wq-empty', '1');
    await expect(gm.locator('#gm-wq-empty')).toHaveText('Nothing waiting.');
    await expect(gm.locator('#gm-live-day')).toHaveText('Day 1');
    await expect(gm.locator('#gm-s-go')).toBeVisible();
  });

  await test.step('Prep view shows Make row and pointer rows with no duplicate jump strip, and setTab alias works', async () => {
    await gm.evaluate(() => hunterApp.setTab('gm', 'prep'));
    await expect(gm.locator('#view-prep')).toBeVisible();
    await expect(gm.locator('#view-prep [data-gm-pane="prep"]')).toBeVisible();
    await expect(gm.locator('#view-prep #gm-make')).toBeVisible();
    await expect(gm.locator('#gm-prep-jumps')).toHaveCount(0);
    await expect(gm.locator('#gm-prep-rules')).toBeVisible();
    await gm.evaluate(() => hunterApp.setTab('gm', 'live'));
    await expect(gm.locator('#view-gm')).toBeVisible();
  });

  await test.step('Roll table Urgent quest Use in Issue quest opens Quest sheet on Table pre-filled', async () => {
    await gmSection(gm, 'tables');
    await gm.locator('#gm-t-sel').selectOption('urgent');
    await gm.locator('#gm-t-go').tap();
    const useBtn = gm.locator('#gm-t-use');
    await expect(useBtn).toBeVisible();
    await useBtn.tap();
    const sheet = gm.locator('#gm-sheet[data-gm-sheet="quest"]');
    await expect(sheet).toBeVisible();
    await expect(gm.locator('#view-gm')).toBeVisible();
    await expect(sheet.locator('#gm-qf [name="title"]')).not.toHaveValue('');
    await gm.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
  });

  await test.step('starting a story shows Story running pill on Table and Open jumps to Prep Stories', async () => {
    await gm.evaluate(story => hunterApp.store.update((d: any) => {
      d.library.stories = [{ ...story, id: 'st1' }];
    }, 'test-setup'), EXAMPLE_STORIES[0]!.story);
    await gmSection(gm, 'stories');
    await gm.locator('#gm-stories [data-st-turnon]').tap();
    const win = gm.locator('.st-ov [role=dialog]');
    await win.locator('[data-st-story]', { hasText: 'The wager' }).tap();
    await win.locator('[data-st-who]').first().tap();
    await win.locator('[data-st-go]').tap();
    await dismissAll(gm, 4);
    await gmTab(gm, 'live');
    const pill = gm.locator('#gm-story-pill');
    await expect(pill).toBeVisible();
    await expect(pill).toContainText('Story running');
    await pill.locator('[data-gm-open-stories]').tap();
    await expect(gm.locator('#view-prep')).toBeVisible();
    await expect(gm.locator('#gm-b-stories')).toBeVisible();
  });
});

test('slim Party cards open read-only Hunter Inspector with Quick HP, 8 stats, both snapshot tabs, no Journal, and Escape close', async ({ device }) => {
  const gm = (await device('gm', { viewport: SMALL_PHONE })).page;
  await setupGoblinDenGM(gm);
  await go(gm, 'gm');

  const card = gm.locator('#gm-board .gm-card').first();
  await expect(card).toBeVisible();
  await expect(card.locator('[data-hp]')).toHaveCount(0);
  await expect(card.locator('[data-gmcap]')).toHaveCount(0);

  const sheet = await inspectHunter(gm);
  await expect(sheet).toContainText('Sheet snapshot');
  await expect(sheet.locator('.gm-ins-stat')).toHaveCount(8);

  // d22: HP opens expanded; Mana and Fatigue start folded behind Adjust
  await expect(sheet.locator('[data-hp-adjust]')).toBeVisible();
  await expect(sheet.locator('[data-hp-toggle]')).toHaveAttribute('aria-expanded', 'true');
  await expect(sheet.locator('[data-mana-adjust]')).toBeHidden();
  await expect(sheet.locator('[data-mana-toggle]')).toHaveAttribute('aria-expanded', 'false');
  await expect(sheet.locator('[data-ft-adjust]')).toBeHidden();
  await expect(sheet.locator('[data-ft-toggle]')).toHaveAttribute('aria-expanded', 'false');

  const beforeHp = (await activeHunter(gm)).hp as number;
  await sheet.locator('[data-hp="-5"]').tap();
  await expect(sheet, 'Quick HP keeps Inspector open').toBeVisible();
  expect((await activeHunter(gm)).hp).toBe(beforeHp - 5);

  const beforeMana = await gm.evaluate(() => hunterApp.api.hunter.sheet(hunterApp.store.active()).mana as number);
  await sheet.locator('[data-mana-toggle]').tap();
  await expect(sheet.locator('[data-mana-adjust]')).toBeVisible();
  await sheet.locator('[data-mana="-5"]').tap();
  expect(await gm.evaluate(() => hunterApp.api.hunter.sheet(hunterApp.store.active()).mana)).toBe(beforeMana - 5);
  await expect(sheet.locator('[data-mana-adjust]'), 'Mana adjust stays open after stepping').toBeVisible();

  await sheet.locator('[data-ft-toggle]').tap();
  await expect(sheet.locator('[data-ft-adjust]')).toBeVisible();
  await sheet.locator('[data-va-amt="ft"]').fill('10');
  await sheet.locator('[data-va-main="ft"]').tap();
  expect(await gm.evaluate(() => hunterApp.store.active().fatigue)).toBe(10);

  await sheet.locator('[data-ins-tab="skills"]').tap();
  await expect(sheet.locator('[data-ins-tab="skills"]')).toHaveAttribute('aria-selected', 'true');
  await expect(sheet).toContainText('Skills');
  await expect(sheet).toContainText('Quests');
  await expect(sheet).not.toContainText('Journal');

  await gm.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
});

test('live room: Inspector reads remoteSheets without extra sends, Waiting takes uses and words but not open trades, and Award/Broadcast/Quest pickers stay independent', async ({ device }) => {
  const gm = (await device('gm', { viewport: LAPTOP })).page;
  const mira = (await device('mira')).page;
  const brakk = (await device('brakk')).page;

  await onboardGM(gm);
  const code = await createRoom(gm);
  await onboardPlayer(mira, 'Mira', code);
  await onboardPlayer(brakk, 'Brakk', code);
  for (const p of [mira, brakk]) {
    await expect.poll(() => p.evaluate(() => hunterApp.api.sync.room())).toBe(code);
    await dismissAll(p, 4);
  }

  await go(gm, 'gm');
  await expect(gm.locator('#gm-board .gm-card.remote')).toHaveCount(2, { timeout: 20_000 });
  await expect(gm.locator('#gm-waiting-queue')).toBeVisible();
  await expect(gm.locator('#gm-wq-empty')).toHaveText('Nothing waiting.');

  await test.step('Inspector opens on Mira from remoteSheets alone without posting any room event', async () => {
    let eventPosts = 0;
    const onReq = (r: import('@playwright/test').Request) => {
      if (r.method() === 'POST' && r.url().includes(`/api/rooms/${code}/events`)) eventPosts++;
    };
    gm.on('request', onReq);
    const sheet = await inspectHunter(gm, 'Mira');
    await expect(sheet).toContainText('Mira');
    await expect(sheet).toContainText('Read-only');
    await expect(sheet.locator('.gm-ins-stat')).toHaveCount(8);
    await sheet.locator('[data-ins-tab="skills"]').tap();
    await expect(sheet).toContainText('Skills');
    await gm.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    gm.off('request', onReq);
    expect(eventPosts, 'opening and browsing Inspector sends nothing to the room').toBe(0);
  });

  await test.step('Waiting fills from a reported use and a player word, and ignores an open trade', async () => {
    await mira.evaluate(() => {
      const s = hunterApp.store;
      s.update(() => {
        s.active().boons.push({ id: s.id('bn'), name: 'Guild favor', text: 'One favor owed.', at: '2026-11-13T00:00:00.000Z' });
      }, 'test-setup');
    });
    await statusTab(mira, 'build');
    await mira.locator('[data-panel="titles"] [data-redeem]').tap();
    await answerWindow(mira, 'Redeem Guild favor?', 'Redeem');

    await expect(gm.locator('#gm-wq-n')).toHaveText('1', { timeout: 20_000 });
    await expect(gm.locator('#gm-wq-use-list .gm-wq-item')).toHaveCount(1);
    const miraName = 'Mira', boonName = 'Guild favor';
    await expect(gm.locator('#gm-wq-use-list')).toContainText(`${miraName} used Boon: ${boonName}`);

    await go(brakk, 'room');
    const wordSec = brakk.locator('#view-room [data-wordsec]');
    await wordSec.getByLabel(WORD_WORDS.field).fill('Can I scout the roof?');
    await wordSec.getByRole('button', { name: 'Send to the GM' }).tap();
    await expect(gm.locator('#gm-wq-n')).toHaveText('2', { timeout: 20_000 });
    await expect(gm.locator('#gm-words')).toContainText('Can I scout the roof?');

    // Open a trade from Mira to Brakk and confirm it stays out of Waiting
    await expect.poll(() => mira.evaluate(() => hunterApp.api.sync.faces().map((f: any) => f.name)), { timeout: 20_000 }).toContain('Brakk');
    await mira.evaluate(item => {
      const hid = hunterApp.store.active().id;
      hunterApp.api.inventory.addItem(hid, item);
    }, adhoc({ name: 'Brass Coin', type: 'consumable', rar: 'common' }));
    await statusTab(mira, 'gear');
    const bagPanel = mira.locator('[data-panel="inventory"]');
    await bagAct(mira, bagPanel.locator('.inv-card', { hasText: 'Brass Coin' }), 'give');
    const tradeWin = mira.locator('.sys-overlay.show', { hasText: 'Give Brass Coin' });
    await expect(tradeWin).toBeVisible();
    await tradeWin.locator('[data-tr-to]', { hasText: 'Brakk' }).tap();
    await tradeWin.getByRole('button', { name: 'Offer to Brakk' }).tap();
    await expect(gm.locator('#gm-hsum-trade')).toContainText('1 open', { timeout: 20_000 });
    await expect(gm.locator('#gm-wq-n'), 'open trade does not enter Waiting').toHaveText('2');

    // Mark reported use seen -> drops to 1; answer Brakk's word inline -> drops to 0
    await gm.locator('#gm-wq-use-list [data-use-seen]').click();
    await expect(gm.locator('#gm-wq-n')).toHaveText('1');
    await gm.locator('#gm-words').getByRole('button', { name: 'Answer: Brakk' }).click();
    await gm.locator('#gm-words').getByLabel('Your answer').fill('Yes, roll Stealth.');
    await gm.locator('#gm-words').getByRole('button', { name: 'Send answer' }).click();
    await expect(gm.locator('#gm-wq-n')).toBeHidden();
  });

  await test.step('Award picker is independent of Broadcast and Quest, and Award reaches only the picked hunter', async () => {
    const miraBefore = (await activeHunter(mira)).gold as number;
    const brakkBefore = (await activeHunter(brakk)).gold as number;

    await gmAction(gm, 'award');
    await gm.locator('#gm-targets label', { hasText: 'Mira' }).locator('input').check();
    await gm.fill('#gm-gold', '50');
    await gm.locator('#gm-award-go').click();
    await expect(gm.locator('#gm-award-msg')).toHaveText('Sent to Mira.');
    await expect(gm.locator('#gm-sheet')).toBeHidden();
    await expect(gm.locator('#gm-sheet-backdrop')).toBeHidden();

    await gmAction(gm, 'bcast');
    await gm.locator('#gm-b-to-sel').check();
    await expect(gm.locator('#gm-b-targets input:checked')).toHaveCount(0);

    await gmAction(gm, 'quest');
    await expect(gm.locator('#gm-q-targets input:checked')).toHaveCount(0);
    await gm.keyboard.press('Escape');

    await expect.poll(async () => (await activeHunter(mira)).gold, { timeout: 20_000 }).toBe(miraBefore + 50);
    expect((await activeHunter(brakk)).gold, 'unpicked hunter receives no gold').toBe(brakkBefore);
  });

  await test.step('GM Journal Send a card stays reachable from Quick Actions', async () => {
    await gm.locator('#gm-send-card').click();
    await expect(gm.locator('.sys-overlay.show')).toBeVisible();
    await gm.keyboard.press('Escape');
  });
});

test('GM header roster keeps untouched Hunter when alone in a room, hides it when real players join, and keeps played local hunters', async ({ device }) => {
  const gm = (await device('gm-hdr', { viewport: SMALL_PHONE })).page;
  const p1 = (await device('p1-hdr', { viewport: SMALL_PHONE })).page;
  await onboardGM(gm, '/', { includePregens: false });
  const code = await createRoom(gm);
  await go(gm, 'gm');

  // No players yet: untouched Hunter stays in the header chip and Roster window
  await expect(gm.locator('#hunter-chip')).toBeVisible();
  await expect(gm.locator('#hunter-name')).toHaveText('Hunter');
  let roster = await openRoster(gm);
  await expect(roster.locator('[data-plist] .roster-nm')).toHaveText(['Hunter']);
  await expect(roster.locator('[data-padd]')).toBeVisible();
  await closeRoster(gm);

  // A real player joins: untouched Hunter disappears from the header without being deleted from the save
  await onboardPlayer(p1, 'Sora Header', code);
  await expect.poll(() => p1.evaluate(() => hunterApp.api.sync.room())).toBe(code);
  await dismissAll(p1, 4);
  await expect(gm.locator('#gm-board .gm-card.remote', { hasText: 'Sora Header' })).toHaveCount(1, { timeout: 20_000 });
  await expect(gm.locator('#hunter-chip')).toBeHidden();
  expect(await gm.evaluate(() => ({
    saved: hunterApp.store.get().hunters.map((h: any) => h.name),
    active: hunterApp.store.active().name,
  }))).toEqual({ saved: ['Hunter'], active: 'Hunter' });

  // Adding a played local hunter brings the header chip back while keeping the active hunter shown until switched
  await gm.evaluate(() => {
    const s = hunterApp.store;
    const created = hunterApp.store.apply('new-local', (d: any) => {
      const h = { ...d.hunters[0], id: s.id('h'), name: 'Dolan Local', gold: 25 };
      return { ...d, hunters: [...d.hunters, h] };
    });
    if (!created.ok) throw new Error('failed to add local hunter');
  });
  await expect(gm.locator('#hunter-chip')).toBeVisible();
  await expect(gm.locator('#hunter-name')).toHaveText('Hunter');
  roster = await openRoster(gm);
  await expect(roster.locator('[data-plist] .roster-nm')).toHaveText(['Hunter', 'Dolan Local']);
  await closeRoster(gm);

  // Switching in the Roster window to Dolan Local makes Dolan active and hides the untouched placeholder
  await switchHunter(gm, 'Dolan Local');
  await expect(gm.locator('#hunter-name')).toHaveText('Dolan Local');
  expect(await gm.evaluate(() => hunterApp.store.active().name)).toBe('Dolan Local');
  roster = await openRoster(gm);
  await expect(roster.locator('[data-plist] .roster-nm')).toHaveText(['Dolan Local']);
  await closeRoster(gm);
});

test('GM launches a ready gate or active gate in 2 taps from GM Live -> Gate sheet, with Edit party and empty-party fallback', async ({ device }) => {
  const gm = (await device('gm', { viewport: SMALL_PHONE })).page;
  await setupGoblinDenGM(gm);
  await go(gm, 'gm');

  await test.step('Tap 1 opens Gate sheet with Active gates and Ready gates; Tap 2 on Start launches straight into Combat on the paired map', async () => {
    const sheet = await gmAction(gm, 'gate');
    const pane = sheet.locator('[data-gm-sh-pane="gate"]');
    await expect(pane.locator('[data-gm-gate-active] [data-gm-gate-row]')).toHaveCount(2);
    await expect(pane.locator('[data-gm-gate-active]')).toContainText('Goblin Den');
    await expect(pane.locator('[data-gm-gate-tpls] [data-gm-tpl-row]')).toHaveCount(10);

    // Filter ready gates to E-rank
    await pane.locator('[data-gm-tpl-rank="E"]').tap();
    await expect(pane.locator('[data-gm-gate-tpls] [data-gm-tpl-row]')).toHaveCount(4);

    // Tap 2: Start on Drainage Culvert Crawl -> clones gate + map and launches straight into Combat without a second confirm
    await pane.locator('[data-gm-tpl-row="drainage-culvert-crawl"] [data-gm-tpl-start]').tap();
    await expect(sheet).toBeHidden();
    await expect(gm.locator('#view-combat')).toBeVisible();
    await expect(gm.locator('.sys-overlay.show')).toHaveCount(0);

    const w1 = await gm.evaluate(() => {
      const s = hunterApp.store.get();
      const g = s.gates.find((x: any) => x.name === 'Drainage Culvert Crawl');
      return {
        phase: s.fight?.phase ?? null,
        gateId: s.fightRefs?.gate ?? null,
        clonedId: g?.id ?? null,
        mapW: s.fight?.grid?.w ?? null,
        mapH: s.fight?.grid?.h ?? null,
        sizedFor: s.fight?.sizedFor ?? null,
        partyCount: s.hunters.length,
        foes: (s.fight?.rows || []).filter((r: any) => r.side === 'foe').map((r: any) => r.name),
      };
    });
    expect(w1.phase).toBe('running');
    expect(w1.gateId).toBe(w1.clonedId);
    expect(w1.mapW).toBe(12);
    expect(w1.mapH).toBe(10);
    expect(w1.sizedFor).toBe(w1.partyCount);
    expect(w1.foes.some((n: string) => n.includes('Tunnel Rat'))).toBe(true);
  });

  await test.step('Edit party opens the Start fight dialog on Wave 2; Start fight on active gate launches Wave 2 with Sump Troll', async () => {
    // End Wave 1 via Fight tools (phone Map) so activeGateWave advances to Wave 2
    await gm.locator('#view-combat [data-tools-open]').tap();
    await gm.locator('#view-combat [data-end]').tap();
    await dismissAll(gm, 6);
    await expect.poll(() => gm.evaluate(() => hunterApp.store.get().fight)).toBeNull();
    await go(gm, 'gm');

    const sheet = await gmAction(gm, 'gate');
    const culvertRow = sheet.locator('[data-gm-gate-active] [data-gm-gate-row]', { hasText: 'Drainage Culvert Crawl' });
    await expect(culvertRow).toContainText('Drainage Culvert');
    await expect(culvertRow).toContainText('Wave 2');

    // Edit party opens the party dialog pre-selected on Wave 2; Cancel leaves no active fight
    await culvertRow.locator('[data-gm-gate-edit]').tap();
    await expect(sheet).toBeHidden();
    const dlg = gm.locator('.sys-overlay.show');
    await expect(dlg).toBeVisible();
    await expect(dlg).toContainText('Start fight: Drainage Culvert Crawl');
    await expect(dlg.locator('input[name="wave"][value="2"]')).toBeChecked();
    await dlg.locator('button[data-cancel]').tap();
    await expect(dlg).toBeHidden();
    expect(await gm.evaluate(() => hunterApp.store.get().fight)).toBeNull();

    // Tap 1 + Tap 2: Start fight on active gate launches Wave 2 directly into Combat with Sump Troll
    const sheet2 = await gmAction(gm, 'gate');
    await sheet2.locator('[data-gm-gate-active] [data-gm-gate-row]', { hasText: 'Drainage Culvert Crawl' }).locator('[data-gm-gate-start]').tap();
    await expect(sheet2).toBeHidden();
    await expect(gm.locator('#view-combat')).toBeVisible();
    const w2 = await gm.evaluate(() => {
      const s = hunterApp.store.get();
      return {
        phase: s.fight?.phase ?? null,
        mapW: s.fight?.grid?.w ?? null,
        mapH: s.fight?.grid?.h ?? null,
        foes: (s.fight?.rows || []).filter((r: any) => r.side === 'foe').map((r: any) => r.name),
      };
    });
    expect(w2.phase).toBe('running');
    expect(w2.mapW).toBe(12);
    expect(w2.mapH).toBe(10);
    expect(w2.foes.some((n: string) => n.includes('Sump Troll'))).toBe(true);
  });

  await test.step('empty default party in a room falls back gracefully to Start fight dialog', async () => {
    const gmEmpty = (await device('gm-empty', { viewport: SMALL_PHONE })).page;
    await onboardGM(gmEmpty, '/', { includePregens: false });
    await createRoom(gmEmpty);
    await dismissAll(gmEmpty, 4);
    await go(gmEmpty, 'gm');

    const sheet = await gmAction(gmEmpty, 'gate');
    await sheet.locator('[data-gm-tpl-row="bart-line-nine-outage"] [data-gm-tpl-start]').tap();
    await expect(sheet).toBeHidden();
    // With 0 room players and only untouched local Hunter, directStart falls back to partyDialog
    const dlg = gmEmpty.locator('.sys-overlay.show');
    await expect(dlg).toBeVisible();
    await expect(dlg).toContainText('Start fight: BART Line Nine Outage');
    await dlg.locator('button[data-cancel]').tap();
  });
});

test('d5 Table Live: session strip, Prep GM quick card pointer, unified Waiting inbox, starter/Create room trim, and 3+2 quick actions at 360px', async ({ device }) => {
  const gm = (await device('gm-d5', { viewport: SMALL_PHONE })).page;
  const player = (await device('pl-d5', { viewport: SMALL_PHONE })).page;

  await test.step('loaded starter campaign hides Load starter campaign and duplicate Create room, keeps Start session on Live, and arranges 5 actions in 3+2 rows with no orphan', async () => {
    await onboardGM(gm);
    await go(gm, 'gm');

    await expect(gm.locator('#gm-room [data-gmstarter]')).toHaveCount(0);
    await expect(gm.locator('#gm-room [data-gmcreate]')).toHaveCount(0);
    await expect(gm.locator('#sync-pill [data-roompill]')).toHaveText('Create room');
    await expect(gm.locator('#gm-s-go')).toBeVisible();
    await expect(gm.locator('#gm-end-night')).toBeHidden();
    await expect(gm.locator('#gm-s-end')).toHaveCount(0);

    // 5 quick actions sit in 2 balanced rows (3 + 2), no orphan full-width row
    const rows = await gm.locator('#gm-actions > button').evaluateAll(els => {
      const byRow = new Map<number, number>();
      for (const el of els) {
        const y = Math.round(el.getBoundingClientRect().top);
        const key = [...byRow.keys()].find(k => Math.abs(k - y) <= 4) ?? y;
        byRow.set(key, (byRow.get(key) ?? 0) + 1);
      }
      return [...byRow.entries()].sort((a, b) => a[0] - b[0]).map(([, n]) => n);
    });
    expect(rows).toEqual([3, 2]);

    // Waiting inbox is one quiet line when empty, and no separate Pending rewards fold exists
    await expect(gm.locator('#view-gm .gm-sec[data-sec="waiting"]')).toHaveCount(0);
    await expect(gm.locator('#gm-waiting-queue')).toBeVisible();
    await expect(gm.locator('#gm-waiting-queue')).toHaveAttribute('data-wq-empty', '1');
    await expect(gm.locator('#gm-wq-empty')).toHaveText('Nothing waiting.');

    // Prep has no GM cheat sheet fold; GM quick card pointer opens Rules at #rr-cheat (clearing any prior filter)
    await gmTab(gm, 'prep');
    await expect(gm.locator('#view-prep .gm-sec[data-sec="cheat"]')).toHaveCount(0);
    await go(gm, 'rules');
    await gm.locator('#view-rules [data-rr-q]').fill('fatigue');
    await gmTab(gm, 'prep');
    await gm.locator('#gm-prep-rules [data-prep-go="cheat"]').tap();
    await expect(gm.locator('#view-rules')).toBeVisible();
    await expect(gm.locator('#view-rules [data-rr-q]')).toHaveValue('');
    await expect(gm.locator('#rr-cheat')).toBeVisible();
    await expect(gm.locator('#rr-cheat')).toHaveAttribute('open', '');
  });

  await test.step('unified Waiting inbox merges pending rewards, reported uses, and player words, and aliases waiting/words open it', async () => {
    const code = await createRoom(gm);
    await onboardPlayer(player, 'Nori', code);
    await expect.poll(() => player.evaluate(() => hunterApp.api.sync.room())).toBe(code);
    await dismissAll(player, 4);
    await gm.evaluate(() => hunterApp.store.update((d: any) => { d.rulesOverrides.feats = { on: false }; }, 'test-setup'));
    await go(gm, 'gm');
    await expect(gm.locator('#gm-board .gm-card.remote', { hasText: 'Nori' })).toHaveCount(1, { timeout: 20_000 });

    // Issue a counted rest quest so Nori creates a pending reward
    await gmAction(gm, 'quest');
    const form = gm.locator('#gm-qf');
    await form.locator('[name=title]').fill('Quick breather');
    await form.locator('[name=olabel]').fill('Rests');
    await form.locator('[data-ocb]').selectOption('system');
    await form.locator('[data-ocount] [data-ck]').selectOption('rest');
    await form.locator('#gmq-gold').fill('25');
    await gm.locator('#gm-q-targets label', { hasText: 'Nori' }).tap();
    await gm.locator('#gm-q-go').tap();
    await answerWindow(player, 'Quick breather');
    await dismissAll(player, 4);

    // Player rests -> pending reward arrives in unified Waiting inbox (#gm-wq-n = 1)
    await go(player, 'status');
    await player.locator('#view-status [data-rest]').tap();
    await answerWindow(player, 'QUEST COMPLETE');
    await expect(gm.locator('#gm-wq-n')).toHaveText('1', { timeout: 20_000 });
    await expect(gm.locator('#gm-pw [data-pw]', { hasText: 'Quick breather' })).toBeVisible();

    // Player sends a word -> #gm-wq-n rises to 2 in the same inbox
    await go(player, 'room');
    const wordSec = player.locator('#view-room [data-wordsec]');
    await wordSec.getByLabel(WORD_WORDS.field).fill('Ready at the pier.');
    await wordSec.getByRole('button', { name: 'Send to the GM' }).tap();
    await expect(gm.locator('#gm-wq-n')).toHaveText('2', { timeout: 20_000 });

    // openSection('waiting') and openSection('words') both switch to Table and keep #gm-waiting-queue visible
    await gmTab(gm, 'prep');
    await gm.evaluate(() => hunterApp.api.gm.openSection('waiting'));
    await expect(gm.locator('#view-gm')).toBeVisible();
    await expect(gm.locator('#gm-waiting-queue')).toBeVisible();
    await gmTab(gm, 'prep');
    await gm.evaluate(() => hunterApp.api.gm.openSection('words'));
    await expect(gm.locator('#view-gm')).toBeVisible();
    await expect(gm.locator('#gm-waiting-queue')).toBeVisible();
  });
});
