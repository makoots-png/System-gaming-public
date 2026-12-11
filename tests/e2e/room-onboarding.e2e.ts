import type { Page } from '@playwright/test';
import { test, expect, onboardGM, onboardPlayer, createRoom, dismissAll, go, openApp, openQuickstart, activeHunter, noonDate, ROOM_CODE } from './helpers.ts';
import { ABOUT, AWAKENING_WORDS, BUILDER_WORDS, GM_SETUP_WORDS, ROOM_IS, ROOM_PATH, TIPS, WELCOME_WORDS, WORLD_PRIMER } from '../../src/core/first-run.ts';
import { RULE_PRESETS, activeRulePreset } from '../../src/core/rule-presets.ts';
import { PREGENS, STARTER_GATE } from '../../src/core/starter.ts';
import { TAKEOVER_WORDS } from '../../src/core/store-life.ts';
import { freshSave } from '../../src/core/save.ts';
import { parseDeviceId } from '../../src/core/ids.ts';

const SAVE_KEY = 'hunter-system-v5';
const OB = '.ob-overlay';
const NO_ROOM = /no room/i;

/** A new install's save as a newer app wrote it: this app opens it read-only, and setup has not run. */
function newerFreshSave(): string {
  const env = { now: noonDate(), newDeviceId: () => parseDeviceId('d-e2e-readonly')!, newDeviceToken: () => 'test-device-token-0123456789abcd' };
  return JSON.stringify({ ...freshSave(env, { onboarded: false }), schema: 99 });
}

const rawSave = (page: Page) => page.evaluate((k: string) => localStorage.getItem(k), SAVE_KEY);

async function gmWithRoom(device: (label: string) => Promise<{ page: Page }>): Promise<{ gm: Page; code: string }> {
  const gm = (await device('gm')).page;
  await onboardGM(gm);
  const code = await createRoom(gm);
  return { gm, code };
}

async function openInvite(page: Page, code: string): Promise<void> {
  await openApp(page, `/?room=${code}`);
  await expect(page.locator(`${OB} [data-roomchip]`)).toHaveText(code);
}

async function toPlayerStep(page: Page): Promise<void> {
  await page.locator(`${OB} [data-player]`).tap();
}

/** The setup window titled `title`, once it is on screen. */
async function windowTitled(page: Page, title: string) {
  const win = page.locator(OB, { has: page.locator('h2', { hasText: title }) });
  await expect(win).toBeVisible();
  return win;
}

/** The next steps a window lists, each as its words and whether it is marked done. */
const nextOf = (page: Page): Promise<{ text: string; done: boolean }[]> => page.locator(`${OB} [data-obnext] li`).evaluateAll(lis => lis.map(li => ({ text: (li.lastElementChild?.textContent ?? '').trim(), done: li.hasAttribute('data-done') })));

test('opening an invite link shows a one-field join window and joins the room with the typed name', async ({ device }) => {
  const { gm, code } = await gmWithRoom(device);
  const phone = (await device('phone')).page;

  await test.step('the window shows the code, finds the room and has no role picker', async () => {
    await openInvite(phone, code);
    await expect(phone.locator(`${OB} [data-player]`)).toHaveCount(0);
    await expect(phone.locator(`${OB} [data-check]`)).toContainText(/found/i);
  });

  await test.step('joining with a name shows Awakened, and Open my sheet lands on the status tab with that geared hunter', async () => {
    await phone.locator(`${OB} [data-name]`).fill('Mira Vale');
    await phone.locator(`${OB} [data-go]`).tap();
    const win = await windowTitled(phone, AWAKENING_WORDS.title);
    await expect(win.locator('[data-obnext] [data-k=join] > span:last-child')).toHaveText(`Done: In room ${code}.`);
    await win.locator('[data-obsheet]').tap();
    await expect(phone.locator(OB)).toHaveCount(0);
    await expect(phone).toHaveURL(/#\/status$/);
    await expect(phone.locator('#view-status')).toBeVisible();
    expect((await activeHunter(phone)).name).toBe('Mira Vale');
    expect(await phone.evaluate(() => hunterApp.store.get().hunters.length)).toBe(1);
    const kit = await phone.evaluate(() => {
      const h = hunterApp.store.active();
      return { job: h.job, items: h.items.length, skills: h.skills.length };
    });
    expect(kit).toEqual({ job: 'Fighter', items: 3, skills: 1 });
  });

  await test.step('the GM party board shows the player', async () => {
    await go(gm, 'gm');
    await expect(gm.locator('#gm-board .gm-card.remote', { hasText: 'Mira Vale' })).toHaveCount(1);
  });
});

test('an invite link to a room that does not exist says so, keeps the name, and lets the player go on without a room', async ({ device }) => {
  const phone = (await device('phone')).page;
  await openApp(phone, '/?room=ZZZZ99');
  const before = await rawSave(phone);

  await test.step('the window says there is no such room and Join shows the error', async () => {
    await expect(phone.locator(`${OB} [data-check]`)).toHaveText(NO_ROOM);
    await phone.locator(`${OB} [data-name]`).fill('Nobody');
    await phone.locator(`${OB} [data-go]`).tap();
    await expect(phone.locator(`${OB} [data-err]`)).toHaveText(NO_ROOM);
    await expect(phone.locator(`${OB} [data-name]`)).toHaveValue('Nobody');
    await expect(phone.locator(`${OB} [data-go]`)).toHaveText('Try again');
    await expect(phone.locator(`${OB} [data-obmore]`)).toHaveText('Continue without a room');
    expect(await rawSave(phone)).toBe(before);
  });

  await test.step('continuing without a room reaches the Front Door and a solo hunter can be made', async () => {
    await phone.locator(`${OB} [data-obmore]`).tap();
    await phone.locator(`${OB} [data-player]`).tap();
    await expect(phone.locator(`${OB} [data-room]`)).toHaveValue('');
    await phone.locator(`${OB} [data-name]`).fill('Solo');
    await phone.locator(`${OB} [data-go]`).tap();
    await (await windowTitled(phone, AWAKENING_WORDS.title)).locator('[data-obsheet]').tap();
    await expect(phone.locator(OB)).toHaveCount(0);
    expect((await activeHunter(phone)).name).toBe('Solo');
  });
});

test('typing or pasting a room code while naming a hunter finds the room and joins it', async ({ device }) => {
  const { gm, code } = await gmWithRoom(device);
  const phone = (await device('phone')).page;

  await openApp(phone);
  await toPlayerStep(phone);
  const field = phone.locator(`${OB} [data-room]`);

  await test.step('a pasted invite link leaves only the code and the window says the room was found', async () => {
    await phone.locator(`${OB} [data-name]`).fill('Typed Code');
    await field.fill(`Join here: http://localhost:3217/?room=${code.toLowerCase()} thanks`);
    await expect(field).toHaveValue(code);
    await expect(phone.locator(`${OB} [data-check]`)).toContainText(/found/i);
  });

  await test.step('Awaken joins the room behind Awakened and the GM board shows the hunter', async () => {
    await phone.locator(`${OB} [data-go]`).tap();
    await windowTitled(phone, AWAKENING_WORDS.title);
    await expect(phone.locator('#view-room')).toBeHidden();
    await go(gm, 'gm');
    await expect(gm.locator('#gm-board .gm-card.remote', { hasText: 'Typed Code' })).toHaveCount(1);
  });
});

test('a wrong room code during onboarding shows an error and saves nothing, and clearing the field finishes without a room', async ({ device }) => {
  const phone = (await device('phone')).page;
  await openApp(phone);
  await toPlayerStep(phone);
  await phone.locator(`${OB} [data-name]`).fill('Wrong');
  const before = await rawSave(phone);

  await test.step('the error shows, the window stays and the save is untouched', async () => {
    await phone.locator(`${OB} [data-room]`).fill('ZZZZ99');
    await phone.locator(`${OB} [data-go]`).tap();
    await expect(phone.locator(`${OB} [data-err]`)).toContainText(NO_ROOM);
    await expect(phone.locator(`${OB} [data-room]`)).toBeFocused();
    expect(await rawSave(phone)).toBe(before);
  });

  await test.step('an empty room field awakens with the typed name and no room', async () => {
    await phone.locator(`${OB} [data-room]`).fill('');
    await phone.locator(`${OB} [data-go]`).tap();
    await windowTitled(phone, AWAKENING_WORDS.title);
    expect((await activeHunter(phone)).name).toBe('Wrong');
  });
});

test('backing out of an invite through other options leaves the player outside the room', async ({ device }) => {
  const { gm, code } = await gmWithRoom(device);
  const phone = (await device('phone')).page;

  await test.step('other options leads to the welcome window and the player step offers the invited code', async () => {
    await openInvite(phone, code);
    await phone.locator(`${OB} [data-obmore]`).tap();
    await toPlayerStep(phone);
    await expect(phone.locator(`${OB} [data-room]`)).toHaveValue(code);
  });

  await test.step('Back returns to the Front Door and the invite is still mentioned', async () => {
    await phone.locator(`${OB} [data-back]`).tap();
    await expect(phone.locator(`${OB} .ob-invite`)).toContainText(code);
    await phone.locator(`${OB} [data-player]`).tap();
  });

  await test.step('clearing the code and beginning keeps the hunter out of the GM board', async () => {
    await phone.locator(`${OB} [data-name]`).fill('Outsider');
    await phone.locator(`${OB} [data-room]`).fill('');
    await phone.locator(`${OB} [data-go]`).tap();
    await (await windowTitled(phone, AWAKENING_WORDS.title)).locator('[data-obsheet]').tap();
    await expect(phone.locator(OB)).toHaveCount(0);
    expect((await activeHunter(phone)).name).toBe('Outsider');
    await go(gm, 'gm');
    await expect(gm.locator('#gm-board .gm-card.remote')).toHaveCount(0);
    await expect(gm.locator('[data-gmroomcode]')).toHaveText(ROOM_CODE);
  });
});

test('a GM who left a room can open it again from the GM tab and the players are still there', async ({ device }) => {
  const { gm, code } = await gmWithRoom(device);
  const player = (await device('player')).page;
  const card = gm.locator('#gm-board .gm-card.remote', { hasText: 'Pia Strip' });

  await test.step('a player joins and shows on the GM board', async () => {
    await onboardPlayer(player, 'Pia Strip', code);
    await dismissAll(player, 4);
    await go(gm, 'gm');
    await expect(card).toHaveCount(1);
  });

  await test.step('after leaving, the GM tab offers to open the same room as GM, not to make a new one first', async () => {
    await gm.evaluate(() => hunterApp.api.sync.leave());
    const reopen = gm.locator('#gm-room [data-gmrejoin]');
    await expect(reopen).toContainText(code);
    await expect(reopen).toHaveClass(/primary/);
    await expect(gm.locator('#gm-room [data-gmcreate]')).toHaveText('New room');
  });

  await test.step('opening it shows the same code and the player card again', async () => {
    await gm.locator('#gm-room [data-gmrejoin]').tap();
    await expect(gm.locator('#gm-room [data-gmroomcode]')).toHaveText(code);
    await expect(card).toHaveCount(1);
  });
});

test('the Front Door explains the app with clickable role cards and fits on a small phone without scrolling', async ({ device }) => {
  const phone = (await device('phone', { viewport: { width: 360, height: 640 } })).page;
  await openApp(phone);
  const win = await windowTitled(phone, WELCOME_WORDS.title);
  await expect(win).toContainText(WELCOME_WORDS.lead);
  await expect(win.locator('[data-player]')).toContainText(WELCOME_WORDS.playerLabel);
  await expect(win.locator('[data-player]')).toContainText(WELCOME_WORDS.playerLine);
  await expect(win.locator('[data-gm]')).toContainText(WELCOME_WORDS.gmLabel);
  await expect(win.locator('[data-gm]')).toContainText(WELCOME_WORDS.gmLine);
  await expect(win.locator('[data-skip]')).toHaveText(WELCOME_WORDS.skip);
  await expect(win.locator('[data-no]')).toHaveCount(0);
  await expect(phone.locator(`${OB} .ob-about`)).toHaveCount(0);
  const dialog = await win.locator('[role=dialog]').boundingBox();
  expect(dialog && dialog.y + dialog.height <= 640).toBe(true);
  expect(await phone.locator(OB).evaluate(o => o.scrollHeight <= o.clientHeight)).toBe(true);

  await test.step('tapping Play as a Hunter moves directly to Build your hunter with the opaque backdrop kept', async () => {
    await phone.locator(`${OB} [data-player]`).tap();
    await windowTitled(phone, BUILDER_WORDS.titleDirect);
    await expect(phone.locator(`${OB}.ob-welcome-bg`)).toHaveCount(1);
  });
});

test('a new player who builds a hunter sees Awakened with next steps, and Open my sheet lands on Status', async ({ device }) => {
  const phone = (await device('phone')).page;
  await openApp(phone);
  await toPlayerStep(phone);
  await expect(phone.locator(`${OB} label`, { hasText: BUILDER_WORDS.roomLabel })).toBeVisible();
  await expect(phone.locator(`${OB} .ob-help`)).toHaveText(BUILDER_WORDS.roomHelp);
  await phone.locator(`${OB} [data-name]`).fill('Nova Reed');
  await phone.locator(`${OB} [data-go]`).tap();

  const win = await windowTitled(phone, AWAKENING_WORDS.title);
  await expect(win.locator('[data-ob-awakened]')).toContainText('Nova Reed · Fighter');
  const steps = await nextOf(phone);
  expect(steps.map(s => s.done)).toEqual([true, false]);
  expect(steps[0]!.text).toMatch(/^Done: Ability points spent\. Each level gives \d+ more\.$/);
  expect(steps.slice(1).map(s => s.text)).toEqual(['Join your GM\'s room. Ask the GM for the room code or an invite link.']);
  await expect(win.locator('[data-objoin]')).toBeVisible();

  await win.locator('[data-obsheet]').tap();
  await expect(phone.locator(OB)).toHaveCount(0);
  await expect(phone).toHaveURL(/#\/status$/);
  expect(await phone.evaluate(() => hunterApp.store.get().settings.onboarded)).toBe(true);
});

test('a player who typed the GM\'s room code sees the join step done with the code, and no Join a room button', async ({ device }) => {
  const { code } = await gmWithRoom(device);
  const phone = (await device('phone')).page;
  await openApp(phone);
  await toPlayerStep(phone);
  await phone.locator(`${OB} [data-name]`).fill('Coded');
  await phone.locator(`${OB} [data-room]`).fill(code);
  await expect(phone.locator(`${OB} [data-check]`)).toContainText(/found/i);
  await phone.locator(`${OB} [data-go]`).tap();

  const win = await windowTitled(phone, AWAKENING_WORDS.title);
  await expect(win.locator('[data-obnext] [data-k=join] > span:last-child')).toHaveText(`Done: In room ${code}.`);
  await expect(win.locator('[data-obnext] [data-k=join]')).toHaveAttribute('data-done', '');
  await expect(win.locator('[data-obnext-wrap]')).toBeHidden();
  await expect(win.locator('[data-objoin]')).toBeHidden();
});

test('a new GM taps Run a Game, creates a room in one modal, lands on Room with code, QR, link, and Open GM Table', async ({ device }) => {
  const gm = (await device('gm')).page;
  await openApp(gm);
  await gm.locator(`${OB} [data-gm]`).tap();

  const win = await windowTitled(gm, GM_SETUP_WORDS.title);
  await expect(win.locator('[data-gm-kind="starter"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(win.locator('[data-gm-kind="shared"]')).toContainText(GM_SETUP_WORDS.sharedLabel);
  await expect(win.locator('[data-gm-style="standard"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(win.locator('[data-pregens]')).not.toBeChecked();
  const modalWords = ((await win.locator('[role="dialog"]').innerText()).trim().split(/\s+/)).length;
  expect(modalWords).toBeLessThanOrEqual(65);
  await win.locator('[data-obcreate]').tap();

  await expect(gm.locator(OB)).toHaveCount(0);
  await expect(gm).toHaveURL(/#\/room$/);
  await expect(gm.locator('#view-room [data-roomcode]')).toHaveText(ROOM_CODE);
  await expect(gm.locator('#view-room [data-qr]')).toBeVisible();
  const code = (await gm.evaluate(() => hunterApp.api.sync.room())) as string;
  await expect(gm.locator('#view-room [data-link]')).toContainText(`room=${code}`);
  await expect(gm.locator('#view-room [data-gmjoined]')).toHaveText('0 players joined');
  const openTable = gm.locator('#view-room [data-opentable]');
  await expect(openTable).toHaveText('Open GM Table');
  await openTable.tap();
  await expect(gm).toHaveURL(/#\/gm$/);
  await expect(gm.locator('#view-gm')).toBeVisible();
});

test('the ? guide lists this role\'s next steps and tips only: a player\'s, then a GM\'s', async ({ device }) => {
  const player = (await device('player')).page, gm = (await device('gm')).page;

  await test.step('a player reads what the site is, the player\'s next steps and no GM tip', async () => {
    await onboardPlayer(player, 'Guide Reader');
    await openQuickstart(player);
    const win = await windowTitled(player, 'How it works');
    await expect(win).toContainText(ABOUT);
    expect((await nextOf(player)).map(s => s.text.replace(/^Done: /, '').split('.')[0])).toEqual([expect.stringMatching(/^Spend your \d+ ability points?$/), 'Join your GM\'s room']);
    for (const t of TIPS.player) await expect(win).toContainText(t);
    for (const t of TIPS.gm) await expect(win).not.toContainText(t);
  });

  await test.step('a GM reads the GM\'s next steps and no player tip', async () => {
    await onboardGM(gm);
    await openQuickstart(gm);
    const win = await windowTitled(gm, 'How it works');
    await expect(win).toContainText(ABOUT);
    expect((await nextOf(gm)).map(s => s.text)).toEqual(['Create a room.', 'Invite your players. Share the room code, link, or QR code.']);
    for (const t of TIPS.gm) await expect(win).toContainText(t);
    for (const t of TIPS.player) await expect(win).not.toContainText(t);
  });
});

test('a player who did not join taps Join a room and lands on the Room page, which says what a room is and offers Join first', async ({ device }) => {
  const phone = (await device('phone')).page;
  await openApp(phone);
  await toPlayerStep(phone);
  await phone.locator(`${OB} [data-name]`).fill('Late Joiner');
  await phone.locator(`${OB} [data-go]`).tap();
  await (await windowTitled(phone, AWAKENING_WORDS.title)).locator('[data-objoin]').tap();

  await expect(phone.locator(OB)).toHaveCount(0);
  await expect(phone).toHaveURL(/#\/room$/);
  const lobby = phone.locator('#view-room [data-lobby]');
  await expect(lobby.locator('[data-roomis]')).toHaveText(ROOM_IS);
  const first = lobby.locator('section:visible').first();
  await expect(first.locator('h2')).toHaveText('Join a room');
  await expect(first).toContainText(ROOM_PATH.player);
  const create = lobby.locator('[data-s=create]');
  await expect(create.locator('h2')).toHaveText('Create a room');
  await expect(create).toContainText('Only the GM creates a room. Creating one sets this device as the GM.');
  await expect(create.locator('[data-create]')).toHaveText('Create room as GM');
});

test('the button at the top says Join room on a player\'s phone and Create room on a GM\'s, and the Data page has no room panel', async ({ device }) => {
  const player = (await device('player')).page, gm = (await device('gm')).page;
  await onboardPlayer(player, 'Pill Reader');
  await onboardGM(gm);
  const pill = (page: Page) => page.locator('#sync-pill [data-roompill]');
  await expect(pill(player)).toHaveText('Join room');
  await expect(pill(player)).toHaveAttribute('aria-label', 'Join a room');
  await expect(pill(gm)).toHaveText('Create room');
  await expect(pill(gm)).toHaveAttribute('aria-label', 'Create a room');

  await test.step('the GM\'s button leads to the Room page, whose first section creates a room', async () => {
    await pill(gm).tap();
    await expect(gm).toHaveURL(/#\/room$/);
    const first = gm.locator('#view-room [data-lobby] section:visible').first();
    await expect(first.locator('h2')).toHaveText('Create a room');
    await expect(first).toContainText(ROOM_PATH.gm);
  });

  await test.step('the Data page has no room panel', async () => {
    for (const page of [player, gm]) {
      await go(page, 'data');
      await expect(page.locator('#view-settings')).toBeVisible();
      await expect(page.locator('#view-settings [data-panel="sync"]')).toHaveCount(0);
      await expect(page.locator('#view-settings')).not.toContainText('Campaign Room');
    }
  });
});

test('in a tab that cannot save, opening an invite link shows the blocking takeover screen instead of onboarding and keeps storage untouched', async ({ device }) => {
  const { code } = await gmWithRoom(device);
  const seeded = newerFreshSave();
  const phone = (await device('phone', { seed: { [SAVE_KEY]: seeded }, viewport: { width: 390, height: 844 } })).page;
  await openApp(phone, `/?room=${code}`);
  const win = phone.locator('.tk-overlay.show .tk-win');
  await expect(win).toBeVisible();
  await expect(win).toContainText(TAKEOVER_WORDS.causes.newer.heading);
  await expect(win.getByRole('button', { name: TAKEOVER_WORDS.takeOver })).toHaveCount(0);
  await expect(phone.locator(OB)).toHaveCount(0);
  expect(await phone.evaluate(() => hunterApp.store.get().settings.onboarded)).toBe(false);
  expect(await rawSave(phone)).toBe(seeded);
  const box = await win.boundingBox();
  expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true);
  expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

/**
 * A GM on Start your table whose Create room and start the server has answered, but whose answer reaches the phone
 * only once `release` is called. `made` is the code of the room the server made; `answered` settles once the answer
 * was handed on (or refused, the page having dropped the request).
 */
async function gmSetupWithHeldCreate(device: (label: string, o?: object) => Promise<{ page: Page }>) {
  const gm = (await device('gm', { blockServiceWorker: true })).page;
  let release = () => {}, madeIt = (_: string) => {}, handedOn = () => {};
  const held = new Promise<void>(r => { release = r; }), made = new Promise<string>(r => { madeIt = r; }), answered = new Promise<void>(r => { handedOn = r; });
  await gm.route('**/api/rooms', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    const answer = await route.fetch();
    madeIt(String((await answer.json()).code));
    await held;
    try { await route.fulfill({ response: answer }); } finally { handedOn(); }
  });
  await openApp(gm);
  await gm.locator(`${OB} [data-gm]`).tap();
  const win = await windowTitled(gm, GM_SETUP_WORDS.title);
  await win.locator('[data-obcreate]').tap();
  await expect(win.locator('[data-obcreate]')).toHaveAttribute('aria-busy', 'true');
  return { gm, release, made, answered };
}

test('a GM who taps Start offline while Create room and start is under way closes the window and stays on the GM table when the create answers', async ({ device }) => {
  const { gm, release } = await gmSetupWithHeldCreate(device);
  await gm.locator(`${OB} [data-gmoffline]`).tap();
  await expect(gm.locator(OB)).toHaveCount(0);
  await expect(gm).toHaveURL(/#\/gm$/);
  release();
  await expect.poll(() => gm.evaluate(() => hunterApp.api.sync.detail().conn)).not.toBe('creating');
  await expect(gm).toHaveURL(/#\/gm$/);
  await expect(gm.locator('#view-room')).toBeHidden();
  await expect(gm.locator(OB)).toHaveCount(0);
});

test('a GM who taps Start offline while Create room and start is under way is in no room once the server answers, and keeps nothing of the room it made', async ({ device }) => {
  const { gm, release, made, answered } = await gmSetupWithHeldCreate(device);
  const code = await made;
  await gm.locator(`${OB} [data-gmoffline]`).tap();
  release();
  await answered;
  await expect.poll(() => gm.evaluate(() => hunterApp.api.sync.detail().conn)).not.toBe('creating');
  expect(await gm.evaluate(() => [hunterApp.api.sync.room(), hunterApp.seat()])).toEqual([null, 'alone']);
  expect(await rawSave(gm), 'neither the room\'s code nor its GM key is in the save').not.toContain(code);
});

test('the quick start guide closes with Escape and gives the focus back to the More button', async ({ device }) => {
  const phone = (await device('phone')).page;
  await onboardPlayer(phone, 'Focus Back');
  await openQuickstart(phone);
  await windowTitled(phone, 'How it works');
  await phone.keyboard.press('Escape');
  await expect(phone.locator(OB)).toHaveCount(0);
  await expect(phone.locator('#more-btn')).toBeFocused();
});

test('GM setup leaves 4 sample hunters unchecked by default so a live table starts clean, and lets solo testers opt in', async ({ device }) => {
  const gm = (await device('gm', { viewport: { width: 360, height: 640 } })).page;
  await openApp(gm);
  await gm.locator(`${OB} [data-gm]`).tap();
  const win = await windowTitled(gm, GM_SETUP_WORDS.title);

  const toggle = win.getByRole('checkbox', { name: GM_SETUP_WORDS.pregensLabel });
  await expect(toggle).not.toBeChecked();
  const labelBox = await win.locator('label.ob-check').boundingBox();
  expect(labelBox && labelBox.height >= 44).toBe(true);

  await win.locator('[data-gmoffline]').tap();
  await expect(gm.locator(OB)).toHaveCount(0);
  await expect(gm).toHaveURL(/#\/gm$/);

  const state = await gm.evaluate(() => {
    const s = hunterApp.store.get();
    return {
      hunters: s.hunters.map((h: any) => h.name),
      activeValid: s.hunters.some((h: any) => h.id === s.settings.activeHunterId),
      gates: s.gates.map((g: any) => g.name),
      stories: s.library.stories.map((st: any) => st.name),
      mode: s.settings.mode,
    };
  });
  expect(state.mode).toBe('gm');
  expect(state.activeValid).toBe(true);
  expect(state.hunters).toEqual(['Hunter']);
  for (const p of PREGENS) expect(state.hunters).not.toContain(p.name);
  expect(state.gates).toEqual([STARTER_GATE.name]);
  expect(state.stories).toEqual([]);
});

test('Read aloud: World primer is collapsible inside the ? Quick Start guide', async ({ device }) => {
  const gm = (await device('gm', { viewport: { width: 360, height: 640 } })).page;
  await openApp(gm);
  await gm.locator(`${OB} [data-gm]`).tap();
  await gm.locator(`${OB} [data-gmoffline]`).tap();
  await expect(gm.locator(OB)).toHaveCount(0);

  await test.step('? Quick Start renders the primer collapsed by default and opens it on tap', async () => {
    await openQuickstart(gm);
    const guide = await windowTitled(gm, 'How it works');
    const drawer = guide.locator('[data-primer]');
    const summary = drawer.locator('summary');
    await expect(summary).toHaveText('Read aloud: World primer');
    await expect(drawer).not.toHaveAttribute('open', '');
    const box = await summary.boundingBox();
    expect(box && box.height >= 44).toBe(true);
    await summary.tap();
    await expect(drawer).toHaveAttribute('open', '');
    for (const para of WORLD_PRIMER) await expect(drawer).toContainText(para);
    await guide.locator('[data-ok]').tap();
    await expect(gm.locator(OB)).toHaveCount(0);
  });
});

test('first-arrival A GATE HAS APPEARED personal-gate popup is deferred while tutorial is new when timed personal gates are enabled, and returns when GM turns Practice Gate off', async ({ device }) => {
  const { gm, code } = await gmWithRoom(device);
  await go(gm, 'gates');
  await gm.locator('#view-gates [data-hr-sw-go="solo.personal"]').tap();
  await expect(gm.locator('#view-house-rules')).toBeVisible();
  await gm.locator('#view-house-rules [data-hr-sw-set="solo.personal"][data-hr-sw-val="on"]').tap();
  const solo = (await device('solo')).page;
  const player = (await device('room-player')).page;

  await test.step('solo player lands on Status with zero ambush popups when timed personal gates are enabled, while their personal gate opens quietly on Gates', async () => {
    await onboardPlayer(solo, 'Calm Solo', '', { mode: 'template', template: 'fighter' });
    await solo.evaluate(() => {
      hunterApp.store.update((d: any) => { d.rulesOverrides.solo = { personal: true }; }, 'test-setup');
      hunterApp.api.gates.tick();
    });
    await expect(solo.locator('.sys-overlay.show')).toHaveCount(0);
    await expect.poll(() => solo.evaluate(() => hunterApp.store.active().solo.gates.length)).toBe(1);
    await expect(solo.locator('.sys-overlay.show', { hasText: 'A GATE HAS APPEARED' })).toHaveCount(0);
  });

  await test.step('room player lands with zero ambush popups while RULES.tutorial.on is on, and sees the popup once GM turns Practice Gate off', async () => {
    await onboardPlayer(player, 'Calm Room', code, { mode: 'template', template: 'assassin' });
    await expect.poll(() => player.evaluate(() => hunterApp.api.sync.room())).toBe(code);
    await expect.poll(() => player.evaluate(() => hunterApp.store.active().solo.gates.length), { timeout: 20_000 }).toBe(1);
    await expect(player.locator('.sys-overlay.show', { hasText: 'A GATE HAS APPEARED' })).toHaveCount(0);

    // GM turns Practice Gate off -> old personal-gate popup behavior returns live.
    await go(gm, 'room');
    await gm.locator('#view-room [data-hr-sw-go="tutorial.on"]').tap();
    await expect(gm.locator('#view-house-rules')).toBeVisible();
    await gm.locator('#view-house-rules [data-hr-sw-set="tutorial.on"][data-hr-sw-val="off"]').tap();
    const popup = player.locator('.sys-overlay.show', { hasText: 'A GATE HAS APPEARED' });
    await expect(popup).toBeVisible({ timeout: 20_000 });
    await popup.locator('.sys-actions button.primary').first().tap();
    await expect(popup).toHaveCount(0);
  });

  await test.step('GM phone never defers A GATE HAS APPEARED for its tracked hunters even when tutorial is new and Practice Gate is on', async () => {
    await go(gm, 'room');
    await gm.locator('#view-room [data-hr-sw-go="tutorial.on"]').tap();
    await expect(gm.locator('#view-house-rules')).toBeVisible();
    await gm.locator('#view-house-rules [data-hr-sw-set="tutorial.on"][data-hr-sw-val="on"]').tap();
    await gm.evaluate(() => {
      hunterApp.store.update((d: any) => {
        const h = d.hunters[0];
        h.tutorial = 'new';
        h.solo.gates = [{
          id: 'pg1',
          name: 'GM Tracked Gate',
          rank: 'E',
          monsters: [{ monsterId: 'seed:goblin', count: 1 }],
          at: new Date().toISOString(),
          closesAt: new Date(Date.now() + 86400_000).toISOString(),
        }];
      }, 'test-gm-personal-gate');
      hunterApp.api.gates.tick();
    });
    const gmPopup = gm.locator('.sys-overlay.show', { hasText: 'A GATE HAS APPEARED' });
    await expect(gmPopup).toBeVisible({ timeout: 5_000 });
    await gmPopup.locator('.sys-actions button.primary').first().tap();
    await expect(gmPopup).toHaveCount(0);
  });
});

test('GM setup offers three cards and a 4-chip Table Style row on Starter and Blank, applying the chosen style to the campaign and live room', async ({ device }) => {
  await test.step('Blank campaign with Fast One-Shot applies its table rules and marks it Active on House rules', async () => {
    const gm = (await device('gm-style-blank', { viewport: { width: 360, height: 640 } })).page;
    await openApp(gm);
    await gm.locator(`${OB} [data-gm]`).tap();
    const win = await windowTitled(gm, GM_SETUP_WORDS.title);

    await expect(win.locator('[data-gm-kind]')).toHaveCount(3);
    await expect(win.locator('[data-gm-kind="shared"]')).toContainText(GM_SETUP_WORDS.sharedLabel);
    await expect(win.locator('[data-gm-kind="shared"]')).toContainText(GM_SETUP_WORDS.sharedLine);
    await expect(win.locator('[data-gm-style]')).toHaveCount(RULE_PRESETS.length);
    await expect(win.locator('[data-gm-style="standard"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(win.locator('[data-gm-style-desc]')).toHaveText(RULE_PRESETS[0]!.line);
    expect(await gm.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

    await win.locator('[data-gm-kind="blank"]').tap();
    await expect(win.locator('[data-gm-styles-wrap]')).toBeVisible();
    await expect(win.locator('[data-pregens-wrap]')).toBeHidden();

    const oneshot = RULE_PRESETS.find(p => p.id === 'oneshot')!;
    await win.locator('[data-gm-style="oneshot"]').tap();
    await expect(win.locator('[data-gm-style="oneshot"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(win.locator('[data-gm-style-desc]')).toHaveText(oneshot.line);

    await win.locator('[data-gmoffline]').tap();
    await expect(gm.locator(OB)).toHaveCount(0);
    await expect(gm).toHaveURL(/#\/gm$/);

    const state = await gm.evaluate(() => {
      const s = hunterApp.store.get();
      return {
        mode: s.settings.mode,
        onboarded: s.settings.onboarded,
        gates: s.gates.length,
        ov: s.rulesOverrides,
        xpPerLevel: hunterApp.rules().xpPerLevel,
        creationPoints: hunterApp.rules().fight.creationPoints,
      };
    });
    expect(state.mode).toBe('gm');
    expect(state.onboarded).toBe(true);
    expect(state.gates).toBe(0);
    expect(activeRulePreset(state.ov)).toBe('oneshot');
    expect(state.xpPerLevel).toBe(50);
    expect(state.creationPoints).toBe(18);

    await go(gm, 'house-rules');
    await expect(gm.locator('#hr-styles [data-hr-style="oneshot"] [data-hr-style-active]')).toBeVisible();
  });

  await test.step('Starter campaign with Gritty creates a live room whose rules sync to a joining player', async () => {
    const gm = (await device('gm-style-room')).page;
    await openApp(gm);
    await gm.locator(`${OB} [data-gm]`).tap();
    const win = await windowTitled(gm, GM_SETUP_WORDS.title);

    await win.locator('[data-gm-style="gritty"]').tap();
    await win.locator('[data-obcreate]').tap();
    await expect(gm.locator(OB)).toHaveCount(0);
    await expect(gm).toHaveURL(/#\/room$/);
    await expect(gm.locator('#view-room [data-roomcode]')).toHaveText(ROOM_CODE);
    const code = (await gm.evaluate(() => hunterApp.api.sync.room())) as string;

    const gmSnap = await gm.evaluate(() => ({
      gates: hunterApp.store.get().gates.map((g: any) => g.name),
      ov: hunterApp.store.get().rulesOverrides,
      restPerGate: hunterApp.rules().rest.perGate,
    }));
    expect(gmSnap.gates).toEqual([STARTER_GATE.name]);
    expect(activeRulePreset(gmSnap.ov)).toBe('gritty');
    expect(gmSnap.restPerGate).toBe(1);

    const player = (await device('player-style-room')).page;
    await onboardPlayer(player, 'Gritty Guest', code);
    await expect.poll(() => player.evaluate(() => hunterApp.rules().rest.perGate), { timeout: 15_000 }).toBe(1);
    expect(await player.evaluate(() => hunterApp.rules().levelUpRestore)).toBe(false);
  });
});

test('GM setup Use a shared table starts a blank campaign and opens the Import window to bring in a friend\'s pack code', async ({ device }) => {
  // Build a valid HS1 pack code on a friend's phone first.
  const friend = (await device('friend-pack')).page;
  await onboardGM(friend);
  await friend.evaluate(() => {
    hunterApp.store.update((d: any) => {
      d.library.npcs = [];
      d.library.statuses.ember = { label: 'Ember', desc: 'Slow burn.', ops: [{ op: 'damage', type: 'arcane', amount: { kind: 'number', value: 2 } }] };
      d.monsters = [{
        id: 'm991', name: 'Cinder Hound', rank: 'E', type: 'Beast', archetype: 'skirmisher', kind: 'normal',
        tweak: {}, abilities: [], notes: [], xp: 80, extractable: true, desc: '', statuses: [], loot: { gold: 0, items: [] },
      }];
    }, 'test-setup');
  });
  await go(friend, 'workshop');
  await friend.locator('#view-workshop [data-share-all]').tap();
  await friend.locator('.sys-overlay.show .sys-actions button', { hasText: 'Everything' }).tap();
  await friend.locator('.sys-overlay.show .sys-actions button', { hasText: 'Show a code' }).tap();
  const codeBox = friend.locator('.sys-overlay.show [data-pack-code]');
  await expect(codeBox).toHaveValue(/^HS1\./);
  const code = await codeBox.inputValue();

  await test.step('Use a shared table offline hides Table Style, opens Import custom content on a blank GM campaign, and imports the pasted code', async () => {
    const gm = (await device('gm-shared-offline', { viewport: { width: 360, height: 640 } })).page;
    await openApp(gm);
    await gm.locator(`${OB} [data-gm]`).tap();
    const win = await windowTitled(gm, GM_SETUP_WORDS.title);

    await win.locator('[data-gm-kind="shared"]').tap();
    await expect(win.locator('[data-gm-styles-wrap]')).toBeHidden();
    await expect(win.locator('[data-pregens-wrap]')).toBeHidden();
    await expect(win.locator('[data-obcreate]')).toHaveText(GM_SETUP_WORDS.createAndImport);
    await expect(win.locator('[data-gmoffline]')).toHaveText(GM_SETUP_WORDS.importOffline);

    await win.locator('[data-gmoffline]').tap();
    await expect(gm.locator(OB)).toHaveCount(0);
    await expect(gm).toHaveURL(/#\/gm$/);

    const impWin = gm.locator('.sys-overlay.show', { hasText: 'Import custom content' });
    await expect(impWin).toBeVisible();
    await impWin.locator('[data-imp-code]').fill(code);
    await expect(impWin.locator('[data-imp-preview]')).toBeVisible();
    await expect(impWin.locator('[data-imp-lines] li')).toHaveText(['Statuses: 1', 'Monsters: 1']);
    await impWin.locator('.sys-actions button', { hasText: 'Add alongside existing' }).tap();
    await expect(impWin).toHaveCount(0);

    const snap = await gm.evaluate(() => {
      const s = hunterApp.store.get();
      return {
        mode: s.settings.mode,
        onboarded: s.settings.onboarded,
        gates: s.gates.length,
        statuses: Object.keys(s.library.statuses),
        monsters: s.monsters.map((m: any) => m.name),
      };
    });
    expect(snap).toEqual({
      mode: 'gm',
      onboarded: true,
      gates: 0,
      statuses: ['ember'],
      monsters: ['Cinder Hound'],
    });
  });

  await test.step('Use a shared table with Create room and import lands on Room with the Import window open', async () => {
    const gm = (await device('gm-shared-room')).page;
    await openApp(gm);
    await gm.locator(`${OB} [data-gm]`).tap();
    const win = await windowTitled(gm, GM_SETUP_WORDS.title);

    await win.locator('[data-gm-kind="shared"]').tap();
    await win.locator('[data-obcreate]').tap();
    await expect(gm.locator(OB)).toHaveCount(0);
    await expect(gm).toHaveURL(/#\/room$/);
    await expect(gm.locator('#view-room [data-roomcode]')).toHaveText(ROOM_CODE);

    const impWin = gm.locator('.sys-overlay.show', { hasText: 'Import custom content' });
    await expect(impWin).toBeVisible();
    await impWin.locator('.sys-actions button[data-cancel]').tap();
    await expect(impWin).toHaveCount(0);
    await expect(gm.locator('#view-room [data-roomcode]')).toHaveText(ROOM_CODE);
  });
});
