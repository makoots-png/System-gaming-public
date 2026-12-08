// Slice 6 GM Table redesign (Live & Prep sub-tabs, slim Party cards + read-only Hunter Inspector,
// Waiting queue for reported uses & player words excluding trades, and self-contained action sheets).
import { EXAMPLE_STORIES } from '../../src/core/registry/stories.ts';
import { WORD_WORDS } from '../../src/core/sync/word.ts';
import { test, expect, onboardGM, setupGoblinDenGM, onboardPlayer, createRoom, dismissAll, go, statusTab, gmTab, gmAction, gmSection, inspectHunter, activeHunter, answerWindow, LAPTOP, SMALL_PHONE, adhoc } from './helpers.ts';

test('GM Table splits Live and Prep with keyboard nav, Story running pill, Prep jumps, and Roll table to Quest sheet', async ({ device }) => {
  const gm = (await device('gm', { viewport: SMALL_PHONE })).page;
  await setupGoblinDenGM(gm);
  await go(gm, 'gm');

  await test.step('Live is active by default and Prep sections are hidden', async () => {
    await expect(gm.locator('[data-gm-tab="live"]')).toHaveAttribute('aria-selected', 'true');
    await expect(gm.locator('[data-gm-pane="live"]')).toBeVisible();
    await expect(gm.locator('[data-gm-pane="prep"]')).toBeHidden();
    await expect(gm.locator('#gm-waiting-queue')).toBeHidden();
    await expect(gm.locator('#gm-live-day')).toHaveText('Day 1');
  });

  await test.step('keyboard arrows switch between Live and Prep and keep focus', async () => {
    const liveTab = gm.locator('[data-gm-tab="live"]');
    const prepTab = gm.locator('[data-gm-tab="prep"]');
    await liveTab.focus();
    await gm.keyboard.press('ArrowRight');
    await expect(prepTab).toHaveAttribute('aria-selected', 'true');
    await expect(prepTab).toBeFocused();
    await expect(gm.locator('[data-gm-pane="prep"]')).toBeVisible();
    await expect(gm.locator('#gm-make')).toBeVisible();
    await expect(gm.locator('#gm-prep-jumps')).toBeVisible();
    await gm.keyboard.press('ArrowLeft');
    await expect(liveTab).toHaveAttribute('aria-selected', 'true');
    await expect(liveTab).toBeFocused();
  });

  await test.step('Prep jump strip routes to Bestiary', async () => {
    await gmTab(gm, 'prep');
    await gm.locator('#gm-prep-jumps [data-prep-go="bestiary"]').tap();
    await expect(gm.locator('#view-bestiary')).toBeVisible();
  });

  await test.step('Roll table Urgent quest Use in Issue quest opens Quest sheet on Live pre-filled', async () => {
    await gmSection(gm, 'tables');
    await gm.locator('#gm-t-sel').selectOption('urgent');
    await gm.locator('#gm-t-go').tap();
    const useBtn = gm.locator('#gm-t-use');
    await expect(useBtn).toBeVisible();
    await useBtn.tap();
    const sheet = gm.locator('#gm-sheet[data-gm-sheet="quest"]');
    await expect(sheet).toBeVisible();
    await expect(gm.locator('[data-gm-tab="live"]')).toHaveAttribute('aria-selected', 'true');
    await expect(sheet.locator('#gm-qf [name="title"]')).not.toHaveValue('');
    await gm.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
  });

  await test.step('starting a story shows Story running pill on Live and Open jumps to Prep Stories', async () => {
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
    await expect(gm.locator('[data-gm-tab="prep"]')).toHaveAttribute('aria-selected', 'true');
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

  const beforeHp = (await activeHunter(gm)).hp as number;
  await sheet.locator('[data-hp="-5"]').tap();
  await expect(sheet, 'Quick HP keeps Inspector open').toBeVisible();
  expect((await activeHunter(gm)).hp).toBe(beforeHp - 5);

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
    await bagPanel.getByRole('button', { name: 'Give Brass Coin' }).tap();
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

test('GM header dropdown keeps untouched Hunter when alone in a room, hides it when real players join, and keeps played local hunters', async ({ device }) => {
  const gm = (await device('gm-hdr', { viewport: SMALL_PHONE })).page;
  const p1 = (await device('p1-hdr', { viewport: SMALL_PHONE })).page;
  await onboardGM(gm, '/', { includePregens: false });
  const code = await createRoom(gm);
  await go(gm, 'gm');

  // No players yet: untouched Hunter stays in the header dropdown
  await expect(gm.locator('#hunter-chip')).toBeVisible();
  await expect(gm.locator('#hunter-sel option')).toHaveText(['Hunter', '+ New hunter']);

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

  // Adding a played local hunter brings the header dropdown back without untouched Hunter and with a valid selection
  await gm.evaluate(() => {
    const s = hunterApp.store;
    s.update((d: any) => {
      const added = hunterApp.api.hunter.sheet(s.active());
      void added;
    }, 'noop');
    const created = hunterApp.store.apply('new-local', (d: any) => {
      const h = { ...d.hunters[0], id: s.id('h'), name: 'Dolan Local', gold: 25 };
      return { ...d, hunters: [...d.hunters, h] };
    });
    if (!created.ok) throw new Error('failed to add local hunter');
  });
  await expect(gm.locator('#hunter-chip')).toBeVisible();
  await expect(gm.locator('#hunter-sel option')).toHaveText(['Dolan Local', '+ New hunter']);
  const selVal = await gm.locator('#hunter-sel').inputValue();
  expect(selVal).not.toBe('');
  expect(await gm.locator('#hunter-sel option:checked').textContent()).toBe('Dolan Local');
});
