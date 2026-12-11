import { test, expect, onboardGM, onboardPlayer, openApp, go, dismissAll, answerWindow, roomHeaders, ROOM_CODE, type Device } from './helpers.ts';
import { BACKUP_WORDS } from '../../src/core/room-backup.ts';
import { NIGHT_WORDS } from '../../src/core/night.ts';
import type { Page } from '@playwright/test';

const V = '#view-room ';
const roomOf = (page: Page) => page.evaluate(() => hunterApp.api.sync.room());
const text = async (page: Page, selector: string) => ((await page.locator(V + selector).first().textContent()) ?? '').replace(/\s/g, '');

async function openRoomView(page: Page): Promise<void> {
  await page.locator('#sync-pill button').first().tap();
  await expect(page).toHaveURL(/#\/room$/);
}

async function gmCreatesRoomInView(gm: Page): Promise<string> {
  await onboardGM(gm);
  await openRoomView(gm);
  await gm.locator(V + '[data-create]').tap();
  const shown = gm.locator(V + '[data-roomcode]');
  await expect(shown).toHaveText(ROOM_CODE);
  return ((await shown.textContent()) ?? '').trim();
}

async function playerJoinsInView(player: Page, code: string): Promise<void> {
  await openRoomView(player);
  await player.locator(V + '[data-code]').fill(code);
  await expect(player.locator(V + '[data-check]')).toContainText('Room found');
  await player.locator(V + '[data-join]').tap();
  await expect.poll(() => roomOf(player)).toBe(code);
}

test('a GM opens a room from the Room view and sees the code, the QR and link feedback', async ({ device }) => {
  const gm = (await device('gm', { blockServiceWorker: true })).page;
  const code = await gmCreatesRoomInView(gm);

  await test.step('the code is shown bare and the QR is on screen', async () => {
    expect(await gm.evaluate(() => document.querySelector('[data-roomcode]')?.textContent)).toBe(code);
    await expect(gm.locator(V + '[data-qr] svg')).toBeVisible();
  });

  await test.step('tapping the QR opens an enlarged copy that closes again, by Close or by Enter', async () => {
    await gm.locator(V + '[data-qr]').tap();
    await expect(gm.locator('.sys-overlay .rm-sys-qr svg')).toBeVisible();
    await gm.locator('.sys-overlay.show button').first().tap();
    await expect(gm.locator('.sys-overlay.show')).toHaveCount(0);
    await gm.locator(V + '[data-qr]').tap();
    await expect(gm.locator('.sys-overlay .rm-sys-qr svg')).toBeVisible();
    await gm.keyboard.press('Enter');
    await expect(gm.locator('.sys-overlay.show')).toHaveCount(0);
  });

  await test.step('Copy link answers on the button itself', async () => {
    await gm.locator(V + '[data-copyinvite]').tap();
    await expect(gm.locator(V + '[data-copyinvite]')).toContainText(/Copied|Select and copy/);
  });

  await test.step('top GM bar shows joined count and Open GM Table opens the GM view', async () => {
    await expect(gm.locator(V + '[data-gmtablebar]')).toBeVisible();
    await expect(gm.locator(V + '[data-gmjoined]')).toHaveText('0 players joined');
    await gm.locator(V + '[data-opentable]').tap();
    await expect(gm).toHaveURL(/#\/gm$/);
  });
});

test('the enlarged QR fills its window on a 390 px phone the first time it opens, even when the window is drawn late', async ({ device }) => {
  const gmDevice = await device('gm', { blockServiceWorker: true });
  await gmDevice.ctx.addInitScript(() => { (globalThis as any).__e2ePopupDelay = 150; });
  const gm = gmDevice.page;
  await gmCreatesRoomInView(gm);
  await gm.locator(V + '[data-qr]').tap();
  const qr = gm.locator('.sys-overlay.show .rm-sys-qr svg');
  await expect(qr).toBeVisible();
  const fit = () => gm.evaluate(() => {
    const box = document.querySelector('.sys-overlay.show .rm-sys-qr')!, svg = box.querySelector('svg')!, win = box.closest('.sys-window')!;
    const modules = Number(svg.getAttribute('viewBox')!.split(' ')[2]);
    const code = svg.getBoundingClientRect(), shown = win.getBoundingClientRect();
    const inside = code.left >= shown.left && code.right <= shown.right && code.top >= shown.top && code.bottom <= shown.bottom && code.right <= innerWidth && code.bottom <= innerHeight;
    return { width: code.width, most: modules * Math.floor(Math.min(box.clientWidth, 560) / modules), inside };
  });
  await expect.poll(async () => { const f = await fit(); return { width: f.width, inside: f.inside }; }, { message: 'the code is the largest whole number of modules the window holds, all of it on screen' })
    .toEqual({ width: (await fit()).most, inside: true });
});

test('a player types a wrong code, fixes it, joins, and the GM sees them under Who is here', async ({ device }) => {
  const gm = (await device('gm', { blockServiceWorker: true })).page, player = (await device('player', { blockServiceWorker: true })).page;
  const code = await gmCreatesRoomInView(gm);
  await onboardPlayer(player, 'Kai Test');
  await openRoomView(player);
  const field = player.locator(V + '[data-code]');

  await test.step('a wrong code says there is no such room and Join stays usable', async () => {
    await field.fill('ZZZZZZ');
    await expect(player.locator(V + '[data-check]')).toContainText('There is no room ZZZZZZ.');
    await expect(player.locator(V + '[data-join]')).toBeEnabled();
  });

  await test.step('the corrected code in the same field finds the room', async () => {
    await field.fill(code);
    await expect(player.locator(V + '[data-check]')).toContainText('Room found');
    await expect(player.locator(V + '[data-hunter]')).toBeHidden();
  });

  await test.step('Join puts both phones in one room', async () => {
    await player.locator(V + '[data-join]').tap();
    await expect.poll(() => roomOf(player)).toBe(code);
    await expect(player.locator(V + '[data-roomcode]')).toBeVisible();
    await expect(player.locator(V + '[data-lobby]')).toBeHidden();
    await expect.poll(() => roomOf(gm)).toBe(code);
    await expect(gm.locator(V + '[data-roster]')).toContainText('Kai');
  });
});

test('pasting an invite link, a sentence or a dashed code leaves the bare code, and Enter joins', async ({ device }) => {
  const gm = (await device('gm', { blockServiceWorker: true })).page, player = (await device('player', { blockServiceWorker: true })).page;
  const code = await gmCreatesRoomInView(gm);
  await onboardPlayer(player, 'Paste Test');
  await openRoomView(player);
  const field = player.locator(V + '[data-code]');
  const origin = new URL(player.url()).origin;

  await test.step('pasted text is cleaned down to the code', async () => {
    await field.fill(`${origin}/?room=${code}`);
    await expect(field).toHaveValue(code);
    await field.fill(`join my room: ${code.toLowerCase()}`);
    await expect(field).toHaveValue(code);
    await field.fill(`${code.slice(0, 3)}-${code.slice(3)}`);
    await expect(field).toHaveValue(code);
  });

  await test.step('typing upper-cases and other text is left alone', async () => {
    await field.fill('ab');
    await expect(field).toHaveValue('AB');
    await field.fill('hello world, nothing here');
    await expect(field).toHaveValue('HELLO WORLD, NOTHING HERE');
  });

  await test.step('Enter in the field joins the room', async () => {
    await field.fill(code);
    await expect(player.locator(V + '[data-check]')).toContainText('Room found');
    await field.press('Enter');
    await expect.poll(() => roomOf(player)).toBe(code);
  });
});

test('a GM removes a player from the room, the player is told, and Allow back clears the removal', async ({ device }) => {
  const gm = (await device('gm', { blockServiceWorker: true })).page, player = (await device('player', { blockServiceWorker: true })).page;
  const code = await gmCreatesRoomInView(gm);
  await onboardPlayer(player, 'Kai Test');
  await playerJoinsInView(player, code);
  await expect(gm.locator(V + '[data-roster]')).toContainText('Kai');

  await test.step('Manage reveals Remove and Release', async () => {
    await gm.locator(V + '[data-manage]').first().tap();
    await expect(gm.locator(V + '[data-gmkick]').first()).toBeVisible();
    await expect(gm.locator(V + '[data-gmrelease]').first()).toBeVisible();
  });

  await test.step('Remove and confirm shows the player a removed window', async () => {
    await gm.locator(V + '[data-gmkick]').first().tap();
    await gm.locator('.sys-overlay.show button.danger').tap();
    await expect(player.locator('.sys-overlay.show', { hasText: /Removed from room/ })).toBeVisible();
    await dismissAll(player, 4);
  });

  await test.step('Recently removed lists them and Allow back clears the line', async () => {
    await expect(gm.locator(V + '[data-gmallow]').first()).toBeVisible();
    await gm.locator(V + '[data-gmallow]').first().tap();
    await expect(gm.locator(V + '[data-gmallow]')).toHaveCount(0);
  });
});

test('a device with several hunters picks who to play as and joins as a player', async ({ device }) => {
  const gm = (await device('gm', { blockServiceWorker: true })).page, multi = (await device('multi', { blockServiceWorker: true })).page;
  const code = await gmCreatesRoomInView(gm);
  await onboardGM(multi);
  await multi.evaluate(() => hunterApp.store.update((d: any) => { d.hunters.push({ name: 'Second One', daily: { lastCheckedKey: d.world.lastDailyKey } }); }, 'test'));
  const secondId = await multi.evaluate(() => hunterApp.store.get().hunters.find((h: any) => h.name === 'Second One').id);
  await openRoomView(multi);
  await multi.locator(V + '[data-code]').fill(code);
  await expect(multi.locator(V + '[data-check]')).toContainText('Room found');
  await expect(multi.locator(V + '[data-hunter]')).toBeVisible();
  await multi.locator(V + '[data-hunter]').selectOption(secondId);
  await multi.locator(V + '[data-join]').tap();
  await expect.poll(() => roomOf(multi)).toBe(code);
  await expect(multi.locator(V + '[data-hunter]')).toBeVisible();
  await expect(multi.locator(V + '[data-roomcode]')).toBeVisible();
  await expect(gm.locator(V + '[data-roster]')).toContainText('Second One');
  await go(multi, 'status');
  await expect(multi.locator('#view-status')).toContainText('Second One');
});

test('an invite link shows an invite card that joins in one tap and does not come back', async ({ device }) => {
  const gm = (await device('gm', { blockServiceWorker: true })).page, player = (await device('player', { blockServiceWorker: true })).page;
  const code = await gmCreatesRoomInView(gm);
  await onboardPlayer(player, 'Link Test');

  await test.step('the link lands on the Room view with the code on an invite card', async () => {
    await openApp(player, `/?room=${code}`);
    await expect(player).toHaveURL(/#\/room$/);
    await expect(player.locator(V + '[data-invite]')).toBeVisible();
    expect(await text(player, '[data-invcode]')).toBe(code);
  });

  await test.step('one tap joins and the card goes away', async () => {
    await player.locator(V + '[data-joininvite]').tap();
    await expect.poll(() => roomOf(player)).toBe(code);
    await expect(player.locator(V + '[data-invite]')).toBeHidden();
  });

  await test.step('the same link again shows no card for a room already joined, and says so once', async () => {
    await openApp(player, `/?room=${code}`);
    await expect.poll(() => roomOf(player)).toBe(code);
    await expect(player.locator(V + '[data-invite]')).toBeHidden();
    const already = player.locator('#toasts .toast', { hasText: `You are already in room ${code}` });
    await expect(already).toHaveCount(1);
    await go(player, 'status');
    await go(player, 'room');
    await expect(already, 'drawing the Room view again says nothing more').toHaveCount(1);
  });

  await test.step('Not this room drops a card for a missing room', async () => {
    await player.evaluate(() => { hunterApp.api.sync.leave(); });
    await openApp(player, '/?room=ABC234');
    await expect(player.locator(V + '[data-invite]')).toBeVisible();
    await expect(player.locator(V + '[data-invcheck]')).toContainText('There is no room ABC234.');
    await player.locator(V + '[data-notthis]').tap();
    await expect(player.locator(V + '[data-invite]')).toBeHidden();
  });

  await test.step('the room button at the top is the way into the Room view, from the Data page too', async () => {
    await go(player, 'data');
    await player.locator('#sync-pill [data-roompill]').tap();
    await expect(player).toHaveURL(/#\/room$/);
  });
});

test('a join under way from another window keeps the Room view from starting a second one until it ends', async ({ device }) => {
  // The player's page has no service worker: once one controls the page it fetches /api itself, and page.route below
  // would not hold the join (a race on how soon the worker claims the page).
  const gm = (await device('gm')).page, player = (await device('player', { blockServiceWorker: true })).page;
  const code = await gmCreatesRoomInView(gm);
  await onboardPlayer(player, 'Wait Test');
  await openRoomView(player);
  await player.locator(V + '[data-code]').fill(code);
  await expect(player.locator(V + '[data-check]')).toContainText('Room found');
  await expect(player.locator(V + '[data-join]')).toBeEnabled();
  let release = (): void => {};
  const held = new Promise<void>(r => { release = r; });
  const toRoom = (u: URL) => u.pathname === `/api/rooms/${code}`;
  await player.route(toRoom, async route => { await held; await route.continue(); });

  await test.step('while a join started elsewhere waits on the server, Join and Create are disabled and Join shows it is busy', async () => {
    await player.evaluate(c => { hunterApp.api.sync.joinRoom(c).catch(() => {}); }, code);
    await expect(player.locator(V + '[data-join]')).toBeDisabled();
    await expect(player.locator(V + '[data-join]')).toHaveAttribute('aria-busy', 'true');
    await expect(player.locator(V + '[data-create]')).toBeDisabled();
  });

  await test.step('when the server answers, the join lands and the room card shows', async () => {
    release();
    await expect.poll(() => roomOf(player)).toBe(code);
    await player.unroute(toRoom);
    await expect.poll(() => text(player, '[data-roomcode]')).toBe(code);
  });
});

test('a player who taps Leave room while switching to an invite\'s room is in neither room once the server answers, and is told nothing', async ({ device }) => {
  const gm = (await device('gm', { blockServiceWorker: true })).page, player = (await device('player', { blockServiceWorker: true })).page;
  const a = await gmCreatesRoomInView(gm);
  await onboardPlayer(player, 'Leave Test');
  await playerJoinsInView(player, a);
  const made = await player.request.post('/api/rooms', { headers: await roomHeaders(player) });
  const b = String((await made.json()).code);
  await openApp(player, `/?room=${b}`);
  await expect(player.locator(V + '[data-invcheck]')).toContainText('Room found');
  let release = (): void => {}, askedIt = (): void => {};
  const held = new Promise<void>(r => { release = r; }), asked = new Promise<void>(r => { askedIt = r; });
  const answered: Promise<void>[] = [];
  await player.route(u => u.pathname === `/api/rooms/${b}`, route => {
    answered.push((async () => {
      const answer = await route.fetch();
      askedIt(); await held;
      await route.fulfill({ response: answer }).catch(() => {}); // the page dropped the request on Leave
    })());
  });

  await test.step('Switch rooms, then Leave room before the room answers', async () => {
    await player.locator(V + '[data-joininvite]').tap();
    await asked;
    await expect(player.locator(V + '[data-joininvite]')).toHaveAttribute('aria-busy', 'true');
    await player.locator(V + '[data-leave]').tap();
  });

  await test.step('the room\'s answer lands on a phone in no room, which says nothing about the server', async () => {
    release();
    await Promise.all(answered);
    await expect.poll(() => player.evaluate(() => hunterApp.api.sync.detail().conn)).not.toBe('joining');
    expect(await player.evaluate(() => [hunterApp.api.sync.room(), hunterApp.seat()])).toEqual([null, 'alone']);
    await expect(player.locator(V + '[data-rejoinlast]'), 'the room the player was in is the last room').toContainText(a);
    await expect(player.locator(V + '[data-ierr]')).toHaveText('');
    await expect(player.locator('#toasts .toast', { hasText: 'Could not reach the server' })).toHaveCount(0);
  });
});

test('leaving and rejoining the last room works for a player and a GM, and a dropped link recovers', async ({ device }) => {
  const gm = (await device('gm', { blockServiceWorker: true })).page;
  const playerDevice: Device = await device('player', { blockServiceWorker: true, allowConsole: [/ERR_INTERNET_DISCONNECTED|Failed to fetch|net::ERR|404/] });
  const player = playerDevice.page;
  const code = await gmCreatesRoomInView(gm);
  await onboardPlayer(player, 'Link Test');
  await playerJoinsInView(player, code);

  await test.step('a player leaves with one tap and no window, then Rejoin last brings them back', async () => {
    await player.locator(V + '[data-leave]').tap();
    await expect.poll(() => roomOf(player)).toBeNull();
    await expect(player.locator('.sys-overlay.show')).toHaveCount(0);
    await expect(player.locator(V + '[data-rejoinlast]')).toBeVisible();
    await player.locator(V + '[data-rejoinlast]').tap();
    await expect.poll(() => roomOf(player)).toBe(code);
  });

  await test.step('a GM leaves, Rejoin last says as GM, and they are the GM of the same room again', async () => {
    await gm.locator(V + '[data-leave]').tap();
    await expect(gm.locator(V + '[data-rejoinlast]')).toContainText('as GM');
    await gm.locator(V + '[data-rejoinlast]').tap();
    await expect.poll(() => roomOf(gm)).toBe(code);
    await expect(gm.locator(V + '[data-roster]')).toBeVisible();
    await expect(gm.locator(V + '[data-qr]')).toBeVisible();
  });

  await test.step('going offline shows Reconnecting with Try now, and coming back collapses the Connection card', async () => {
    await expect(gm.locator(V + '[data-conncard]')).toBeHidden();
    await expect(player.locator(V + '[data-conncard]')).toBeHidden();
    await playerDevice.ctx.setOffline(true);
    await expect(player.locator(V + '[data-conncard]')).toBeVisible();
    await expect(player.locator(V + '[data-conncard]')).toHaveAttribute('data-conn', 'reconnecting');
    await expect(player.locator(V + '[data-conntext]')).toContainText('Reconnecting');
    await expect(player.locator(V + '[data-retry]')).toBeVisible();
    await playerDevice.ctx.setOffline(false);
    await expect(player.locator(V + '[data-conncard]')).toBeHidden();
    await expect(player.locator(V + '[data-conntext]')).toContainText(/^\s*Live/);
    await expect(player.locator(V + '[data-retry]')).toBeHidden();
  });

  await test.step('a room the server no longer knows shows a gone notice that Dismiss clears', async () => {
    let hit = 0;
    const poll = new RegExp(`/api/rooms/${code}\\?after`);
    await player.route(poll, route => { if (!hit++) route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"no such room"}' }); else route.continue(); });
    await answerWindow(player, 'This room no longer exists', 'Close');
    await expect(player.locator(V + '[data-forgetlast]')).toBeVisible();
    await expect(player.locator(V + '[data-lastgone]')).toContainText(/no longer exists/);
    await player.locator(V + '[data-forgetlast]').tap();
    await expect(player.locator(V + '[data-forgetlast]')).toBeHidden();
    await player.unroute(poll);
  });

  await test.step('a 404 with code NO_SUCH_ROOM and reworded error prose still marks the room gone', async () => {
    await playerJoinsInView(player, code);
    let hit = 0;
    const poll = new RegExp(`/api/rooms/${code}\\?after`);
    await player.route(poll, route => { if (!hit++) route.fulfill({ status: 404, contentType: 'application/json', body: '{"code":"NO_SUCH_ROOM","error":"Room expired."}' }); else route.continue(); });
    await answerWindow(player, 'This room no longer exists', 'Close');
    await expect(player.locator(V + '[data-forgetlast]')).toBeVisible();
    await expect(player.locator(V + '[data-lastgone]')).toContainText(/no longer exists/);
    await player.locator(V + '[data-forgetlast]').tap();
    await expect(player.locator(V + '[data-forgetlast]')).toBeHidden();
    await player.unroute(poll);
  });
});

test('the GM roster keeps focus across polls in the same age bucket and redraws when the bucket changes', async ({ device }) => {
  const gm = (await device('gm', { blockServiceWorker: true })).page;
  const player = (await device('player', { blockServiceWorker: true })).page;
  const code = await gmCreatesRoomInView(gm);
  await onboardPlayer(player, 'Kai Test');
  await playerJoinsInView(player, code);
  await expect(gm.locator(V + '[data-roster]')).toContainText('Kai');

  let ageMs = 45_000;
  let intercepted = 0;
  const poll = new RegExp(`/api/rooms/${code}\\?after`);
  await gm.route(poll, async route => {
    const res = await route.fetch();
    const json = await res.json();
    const now = Date.parse(json.now || new Date().toISOString());
    const stamped = new Date(now - ageMs).toISOString();
    if (json.presence) {
      for (const dev of Object.keys(json.presence)) {
        json.presence[dev] = stamped;
      }
    }
    if (json.sheets) {
      for (const k of Object.keys(json.sheets)) {
        json.sheets[k].at = stamped;
      }
    }
    intercepted++;
    await route.fulfill({ status: res.status(), contentType: 'application/json', body: JSON.stringify(json) });
  });

  await expect(gm.locator(V + '[data-roster] .rm-pi small')).toContainText(/· away 1 min$/);
  await gm.locator(V + '[data-manage]').first().tap();
  const kick = gm.locator(V + '[data-gmkick]').first();
  await expect(kick).toBeVisible();
  await kick.focus();
  await gm.evaluate(() => {
    const btn = document.querySelector('#view-room [data-gmkick]');
    (window as any).__keptKickBtn = btn;
  });

  ageMs = 50_000;
  const beforePoll = intercepted;
  await expect.poll(() => intercepted).toBeGreaterThan(beforePoll + 1);
  const check = await gm.evaluate(() => {
    const btn = document.querySelector('#view-room [data-gmkick]');
    return {
      sameNode: btn !== null && btn === (window as any).__keptKickBtn,
      focused: btn !== null && document.activeElement === btn,
    };
  });
  expect(check, 'a poll inside the same age bucket keeps the Manage panel DOM and focus').toEqual({ sameNode: true, focused: true });

  ageMs = 180_000;
  await expect(gm.locator(V + '[data-roster] .rm-pi small')).toContainText(/· away 3 min$/);
  await gm.unroute(poll);
});

test('the GM tab room strip makes one room on a double tap and drops a room the server lost', async ({ device }) => {
  const gmDevice = await device('gm', { blockServiceWorker: true, allowConsole: [/404/] });
  const gm = gmDevice.page;
  await onboardGM(gm);
  let posts = 0;
  gm.on('request', r => { if (r.method() === 'POST' && /\/api\/rooms$/.test(r.url())) posts++; });

  await test.step('two quick taps on Create room make one room', async () => {
    await gm.route(/\/api\/rooms$/, async route => {
      if (route.request().method() === 'POST') await new Promise(r => setTimeout(r, 800));
      await route.continue().catch(() => {});
    });
    await go(gm, 'room');
    const create = gm.locator('#view-room [data-create]');
    await expect(create).toBeVisible();
    await create.tap();
    await gm.evaluate(() => (document.querySelector('#view-room [data-create]') as HTMLElement | null)?.click());
    await expect(gm.locator('#view-room [data-roomcode]')).toHaveText(ROOM_CODE);
    await gm.unroute(/\/api\/rooms$/);
    expect(posts).toBe(1);
  });

  await test.step('a remembered room that the server lost is offered once, then the header pill carries Create room without a duplicate', async () => {
    await gm.evaluate(() => hunterApp.api.sync.leave());
    await gm.evaluate(() => hunterApp.store.update((d: any) => { d.settings.sync.gmKeys = { ZZZZ22: 'nokey' }; d.settings.sync.lastRoom = null; }, 'test'));
    await go(gm, 'status');
    await go(gm, 'gm');
    const rejoin = gm.locator('#gm-room [data-gmrejoin="ZZZZ22"]');
    await expect(rejoin).toBeVisible();
    await rejoin.tap();
    await expect(rejoin).toHaveCount(0);
    await expect(gm.locator('#gm-room [data-gmcreate]')).toHaveCount(0);
    await expect(gm.locator('#sync-pill [data-roompill]')).toHaveText('Create room');
  });

  await test.step('after a reload the lost room is still not offered: its key left the ring with it', async () => {
    expect(await gm.evaluate(() => hunterApp.store.get().settings.sync.gmKeys)).toEqual({});
    await openApp(gm);
    await dismissAll(gm);
    await go(gm, 'gm');
    await expect(gm.locator('#gm-room [data-gmcreate]')).toHaveCount(0);
    await expect(gm.locator('#gm-room [data-gmrejoin]')).toHaveCount(0);
    await expect(gm.locator('#sync-pill [data-roompill]')).toHaveText('Create room');
  });
});

test('a GM who leaves the room in one tab sees the second tab of the same browser leave it too', async ({ device }) => {
  const first = await device('gm');
  const code = await gmCreatesRoomInView(first.page);
  const second = await first.ctx.newPage();
  await openApp(second);
  await expect.poll(() => roomOf(second)).toBe(code);
  await first.page.locator(V + '[data-leave]').tap();
  await expect.poll(() => roomOf(first.page)).toBeNull();
  await expect.poll(() => roomOf(second)).toBeNull();
  await expect.poll(() => second.evaluate(() => hunterApp.store.get().settings.sync.room)).toBeNull();
});

test('a GM who double taps Release sends one request, sees one toast, and the waiting row still fits a phone', async ({ device }) => {
  const gm = (await device('gm', { blockServiceWorker: true })).page, player = (await device('player', { blockServiceWorker: true })).page;
  const code = await gmCreatesRoomInView(gm);
  await onboardPlayer(player, 'Kai Test');
  await playerJoinsInView(player, code);
  await expect(gm.locator(V + '[data-roster]')).toContainText('Kai');
  let releases = 0;
  gm.on('request', r => { if (r.method() === 'POST' && /\/release$/.test(r.url())) releases++; });
  await gm.route(/\/release$/, async route => { await new Promise(r => setTimeout(r, 800)); await route.continue().catch(() => {}); });
  await gm.locator(V + '[data-manage]').first().tap();
  const release = gm.locator(V + '[data-gmrelease]').first();

  await test.step('the second tap while the first is out sends nothing, and the button waits', async () => {
    await release.tap();
    await gm.evaluate(() => (document.querySelector('#view-room [data-gmrelease]') as HTMLElement | null)?.click());
    await expect(release).toBeDisabled();
    await expect(release).toHaveAttribute('aria-busy', 'true');
    expect(await gm.evaluate(() => document.scrollingElement!.scrollWidth <= innerWidth), 'the page does not scroll sideways').toBe(true);
    const box = await release.boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 390, 'the waiting button is inside the screen').toBe(true);
  });

  await test.step('one answer comes back as one toast, and the button is usable again', async () => {
    await expect(gm.locator('#toasts .toast', { hasText: 'Released.' })).toHaveCount(1);
    await expect(release).toBeEnabled();
    await gm.unroute(/\/release$/);
    expect(releases).toBe(1);
    await expect(gm.locator('#toasts .toast', { hasText: 'Released.' })).toHaveCount(1);
  });
});

test('a code typed just before Create room is never asked of the server once the room is made', async ({ device }) => {
  const gm = (await device('gm', { blockServiceWorker: true })).page;
  await onboardGM(gm);
  await openRoomView(gm);
  const peeks: string[] = [];
  gm.on('request', r => { if (r.method() === 'GET' && /\/api\/rooms\/ZZZ999\?peek=1/.test(r.url())) peeks.push(r.url()); });
  await gm.route(/\/api\/rooms$/, async route => {
    if (route.request().method() === 'POST') await new Promise(r => setTimeout(r, 800));
    await route.continue().catch(() => {});
  });
  await gm.locator(V + '[data-code]').fill('ZZZ999');
  await gm.locator(V + '[data-create]').tap();
  await expect(gm.locator(V + '[data-roomcode]')).toHaveText(ROOM_CODE);
  await gm.unroute(/\/api\/rooms$/);
  await expect(gm.locator(V + '[data-roomcode]')).toHaveText(ROOM_CODE);
  expect(peeks).toEqual([]);
});

test('GM sees live sprite Arrival Cards, Show QR full-screen, Start with N players, and Practice Gate toggle, while players see zero GM-only controls', async ({ device }) => {
  const gm = (await device('gm', { blockServiceWorker: true })).page;
  const p1 = (await device('p1', { blockServiceWorker: true })).page;
  const p2 = (await device('p2', { blockServiceWorker: true })).page;
  const code = await gmCreatesRoomInView(gm);

  await test.step('explicit Show QR full-screen button opens and closes the enlarged QR modal', async () => {
    const qrBtn = gm.locator(V + '[data-qrfull]');
    await expect(qrBtn).toBeVisible();
    await expect(qrBtn).toHaveText('Show QR full-screen');
    const box = await qrBtn.boundingBox();
    expect(box && box.height >= 44 && box.width >= 44).toBe(true);
    await qrBtn.tap();
    await expect(gm.locator('.sys-overlay.show .rm-sys-qr svg')).toBeVisible();
    await gm.locator('.sys-overlay.show button').first().tap();
    await expect(gm.locator('.sys-overlay.show')).toHaveCount(0);
  });

  await test.step('friends arriving from templates render Wesnoth sprite Arrival Cards and update Start with N players', async () => {
    await expect(gm.locator(V + '[data-opentable]')).toHaveText('Open GM Table');
    await onboardPlayer(p1, 'Jae Arrival', code, { mode: 'template', template: 'assassin' });
    await expect.poll(() => roomOf(p1)).toBe(code);
    await expect(gm.locator(V + '[data-gmjoined]')).toHaveText('1 player joined');
    await expect(gm.locator(V + '[data-opentable]')).toHaveText('Start with 1 player');

    const card1 = gm.locator(V + '[data-roster] [data-arrival]').first();
    await expect(card1).toContainText('Jae Arrival');
    await expect(card1).toContainText('Assassin');
    await expect(card1.locator('.rm-chip')).toHaveText('Ready');
    await expect(card1.locator('[data-rm-fig]')).toHaveAttribute('data-rm-baked', 'hunter-assassin');

    await onboardPlayer(p2, 'Kira Arrival', code, { mode: 'template', template: 'ranger' });
    await expect.poll(() => roomOf(p2)).toBe(code);
    await expect(gm.locator(V + '[data-gmjoined]')).toHaveText('2 players joined');
    await expect(gm.locator(V + '[data-opentable]')).toHaveText('Start with 2 players');
    await expect(gm.locator(V + '[data-roster] [data-arrival]')).toHaveCount(2);

    // Updating a player's tutorial state to done updates their Arrival Card live to Practice done.
    await p1.evaluate(() => {
      hunterApp.store.update((d: any) => { d.hunters[0].tutorial = 'done'; }, 'test-tutorial-done');
    });
    const jaeCard = gm.locator(V + '[data-roster] [data-arrival]', { hasText: 'Jae Arrival' });
    await expect(jaeCard.locator('.rm-chip')).toHaveText('Practice done', { timeout: 20_000 });
  });

  await test.step('GM toggles the Practice Gate room rule via Room link to House rules and players receive it live', async () => {
    const chip = gm.locator(V + '[data-rmtutorial] [data-hr-chip="tutorial.on"]');
    await expect(chip).toHaveAttribute('data-hr-state', 'on');
    await expect(chip.locator('[data-hr-chip-val]')).toHaveText('On');
    await expect.poll(() => p1.evaluate(() => (hunterApp.api.sync.doc('rules') ? hunterApp.rules().tutorial.on : null)), { timeout: 20_000 }).toBe(true);

    await chip.locator('[data-hr-sw-go="tutorial.on"]').tap();
    await expect(gm.locator('#view-house-rules')).toBeVisible();
    await gm.locator('#view-house-rules [data-hr-sw-set="tutorial.on"][data-hr-sw-val="off"]').tap();
    await openRoomView(gm);
    await expect(gm.locator(V + '[data-rmtutorial] [data-hr-chip="tutorial.on"]')).toHaveAttribute('data-hr-state', 'off');
    await expect.poll(() => p1.evaluate(() => (hunterApp.api.sync.doc('rules') ? hunterApp.rules().tutorial.on : null)), { timeout: 20_000 }).toBe(false);

    await gm.locator(V + '[data-rmtutorial] [data-hr-sw-go="tutorial.on"]').tap();
    await expect(gm.locator('#view-house-rules')).toBeVisible();
    await gm.locator('#view-house-rules [data-hr-sw-set="tutorial.on"][data-hr-sw-val="on"]').tap();
    await openRoomView(gm);
    await expect(gm.locator(V + '[data-rmtutorial] [data-hr-chip="tutorial.on"]')).toHaveAttribute('data-hr-state', 'on');
    await expect.poll(() => p1.evaluate(() => (hunterApp.api.sync.doc('rules') ? hunterApp.rules().tutorial.on : null)), { timeout: 20_000 }).toBe(true);
  });

  await test.step('player Room view hides every GM-only control, including Show QR full-screen', async () => {
    await dismissAll(p1, 4);
    await openRoomView(p1);
    await expect(p1.locator(V + '[data-roomcode]')).toBeVisible();
    for (const sel of ['[data-gmtablebar]', '[data-opentable]', '[data-who]', '[data-rmrules]', '[data-tools]', '[data-gmkey]', '[data-qrfull]']) {
      await expect(p1.locator(V + sel), `${sel} hidden on player screen`).toBeHidden();
    }
    await p1.locator(V + '[data-invitedet] summary').tap();
    await expect(p1.locator(V + '[data-copyinvite]')).toBeVisible();
    await expect(p1.locator(V + '[data-qrfull]'), 'Show QR full-screen stays hidden inside Invite a friend').toBeHidden();
  });
});

test('a GM\'s Room view updates "away N min" in a quiet room via sync:presence', async ({ device }) => {
  const gm = (await device('gm', { blockServiceWorker: true })).page;
  const player = (await device('player', { blockServiceWorker: true })).page;
  const code = await gmCreatesRoomInView(gm);
  await onboardPlayer(player, 'Kai Away');
  await playerJoinsInView(player, code);
  await expect(gm.locator(V + '[data-roster]')).toContainText('Kai Away');

  const playerDev = await player.evaluate(() => hunterApp.store.get().settings.deviceId);
  await player.close();
  // Let any initial GM join-weight write settle so the room is completely quiet.
  await expect.poll(() => gm.evaluate(() => hunterApp.store.get().settings.sync.outbox.length)).toBe(0);

  let ageMs = 65_000;
  let quietSamePolls = 0;
  await gm.route(new RegExp(`/api/rooms/${code}\\?after=`), async route => {
    const resp = await route.fetch();
    const body = await resp.json();
    if (body && body.presence && body.now) {
      const nowMs = Date.parse(body.now);
      if (Number.isFinite(nowMs)) body.presence[playerDev] = new Date(nowMs - ageMs).toISOString();
    }
    if (ageMs === 240_000 && body?.same === true) quietSamePolls++;
    await route.fulfill({ response: resp, json: body });
  });

  await expect(gm.locator(V + '[data-roster]')).toContainText('away 1 min', { timeout: 20_000 });

  await gm.evaluate(() => {
    (globalThis as any).__fxCounts = { presence: 0, sheets: 0 };
    hunterApp.on('sync:presence', () => { (globalThis as any).__fxCounts.presence++; });
    hunterApp.on('sync:sheets', () => { (globalThis as any).__fxCounts.sheets++; });
  });

  ageMs = 240_000;
  await expect(gm.locator(V + '[data-roster]')).toContainText('away 4 min', { timeout: 20_000 });
  const counts = await gm.evaluate(() => (globalThis as any).__fxCounts as { presence: number; sheets: number });
  expect(quietSamePolls, 'server answered with conditional same:true in the quiet room').toBeGreaterThanOrEqual(1);
  expect(counts.sheets, 'quiet room did not re-emit sync:sheets').toBe(0);
  expect(counts.presence, 'moving away 1 min -> away 4 min emitted sync:presence').toBeGreaterThanOrEqual(1);
  await gm.unroute(new RegExp(`/api/rooms/${code}\\?after=`));
});

test('a wiped phone recovers a released hunter through a one-time claim code from Front Door to live room sync (F29)', async ({ device }) => {
  const gm = (await device('gm', { blockServiceWorker: true })).page;
  const oldPhone = (await device('old-player', { blockServiceWorker: true })).page;
  const newPhone = (await device('new-player', { blockServiceWorker: true })).page;
  const thirdPhone = (await device('third-player', { blockServiceWorker: true, allowConsole: [/404/] })).page;

  const code = await gmCreatesRoomInView(gm);
  await onboardPlayer(oldPhone, 'Mira Lost');
  await oldPhone.evaluate(() => {
    hunterApp.store.update((d: any) => {
      d.hunters[0].level = 4;
      d.hunters[0].gold = 320;
    }, 'test-setup');
  });
  await playerJoinsInView(oldPhone, code);
  await expect(gm.locator(V + '[data-roster]')).toContainText('Mira Lost');
  const origKey = await oldPhone.evaluate(() => {
    const s = hunterApp.store.get();
    return `${s.settings.deviceId}:${s.hunters[0].id}`;
  });
  await oldPhone.close();

  // GM releases Mira Lost and gets the one-time claim code dialog
  await gm.locator(V + '[data-manage]').first().tap();
  await gm.locator(V + '[data-gmrelease]').first().tap();
  const claimShown = gm.locator('[data-claimshown]');
  await expect(claimShown).toBeVisible();
  const claimCode = ((await claimShown.textContent()) ?? '').trim();
  expect(claimCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  await gm.getByRole('button', { name: 'Done' }).tap();
  await expect(claimShown).toHaveCount(0);

  // Wiped phone opens app fresh -> taps Recover a hunter on Front Door -> enters room + claim code
  await newPhone.goto('/');
  await newPhone.waitForFunction(() => window.hunterApp && document.querySelectorAll('#nav-top a').length > 0);
  await newPhone.locator('.ob-overlay [data-recover]').tap();
  await expect(newPhone.locator(V)).toBeVisible();
  await newPhone.locator(V + '[data-s="claim"] summary').tap();
  await newPhone.locator(V + '[data-ccode]').fill(code);
  await newPhone.locator(V + '[data-ctoken]').fill(claimCode);
  await newPhone.locator(V + '[data-claimseat]').tap();

  await expect.poll(() => roomOf(newPhone)).toBe(code);
  const recovered = await newPhone.evaluate(() => {
    const s = hunterApp.store.get();
    return {
      count: s.hunters.length,
      name: s.hunters[0]?.name,
      level: s.hunters[0]?.level,
      gold: s.hunters[0]?.gold,
      key: `${s.settings.deviceId}:${s.hunters[0]?.id}`,
    };
  });
  expect(recovered).toEqual({ count: 1, name: 'Mira Lost', level: 4, gold: 320, key: origKey });
  await expect(gm.locator(V + '[data-roster] li')).toHaveCount(1);
  await expect(gm.locator(V + '[data-roster]')).toContainText('Mira Lost');

  // Reusing the same one-time claim code on another phone fails cleanly
  await thirdPhone.goto('/');
  await thirdPhone.waitForFunction(() => window.hunterApp && document.querySelectorAll('#nav-top a').length > 0);
  await thirdPhone.locator('.ob-overlay [data-recover]').tap();
  await thirdPhone.locator(V + '[data-s="claim"] summary').tap();
  await thirdPhone.locator(V + '[data-ccode]').fill(code);
  await thirdPhone.locator(V + '[data-ctoken]').fill(claimCode);
  await thirdPhone.locator(V + '[data-claimseat]').tap();
  await expect(thirdPhone.locator(V + '[data-clerr]')).toContainText('expired, already used, or not valid for this room');
  expect(await roomOf(thirdPhone)).toBeNull();
});

test('a phone that already built a hunter is refused locally before POST /claim, leaving the one-time code usable on a blank phone (F29)', async ({ device }) => {
  const gm = (await device('gm', { blockServiceWorker: true })).page;
  const oldPhone = (await device('old-player', { blockServiceWorker: true })).page;
  const busyPhone = (await device('busy-player', { blockServiceWorker: true })).page;
  const blankPhone = (await device('blank-player', { blockServiceWorker: true })).page;

  const code = await gmCreatesRoomInView(gm);
  await onboardPlayer(oldPhone, 'Mira Active');
  await oldPhone.evaluate(() => {
    hunterApp.store.update((d: any) => { d.hunters[0].level = 5; d.hunters[0].gold = 250; }, 'test-setup');
  });
  await playerJoinsInView(oldPhone, code);
  await expect(gm.locator(V + '[data-roster]')).toContainText('Mira Active');
  await oldPhone.close();

  await gm.locator(V + '[data-manage]').first().tap();
  await gm.locator(V + '[data-gmrelease]').first().tap();
  const claimCode = ((await gm.locator('[data-claimshown]').textContent()) ?? '').trim();
  await gm.getByRole('button', { name: 'Done' }).tap();

  // Phone that already built a hunter tries to claim -> refused locally with ZERO /claim POST requests
  await onboardPlayer(busyPhone, 'Existing Hero');
  let claimPosts = 0;
  busyPhone.on('request', r => { if (r.method() === 'POST' && /\/claim$/.test(r.url())) claimPosts++; });
  await openRoomView(busyPhone);
  await busyPhone.locator(V + '[data-s="claim"] summary').tap();
  await busyPhone.locator(V + '[data-ccode]').fill(code);
  await busyPhone.locator(V + '[data-ctoken]').fill(claimCode);
  await busyPhone.locator(V + '[data-claimseat]').tap();
  await expect(busyPhone.locator(V + '[data-clerr]')).toContainText('Delete the hunter on this device first');
  expect(claimPosts, 'local blank-phone check refused before hitting POST /claim').toBe(0);
  expect(await roomOf(busyPhone)).toBeNull();

  // The unconsumed code still works on a blank wiped phone
  await blankPhone.goto('/');
  await blankPhone.waitForFunction(() => window.hunterApp && document.querySelectorAll('#nav-top a').length > 0);
  await blankPhone.locator('.ob-overlay [data-recover]').tap();
  await blankPhone.locator(V + '[data-s="claim"] summary').tap();
  await blankPhone.locator(V + '[data-ccode]').fill(code);
  await blankPhone.locator(V + '[data-ctoken]').fill(claimCode);
  await blankPhone.locator(V + '[data-claimseat]').tap();
  await expect.poll(() => roomOf(blankPhone)).toBe(code);
  expect(await blankPhone.evaluate(() => hunterApp.store.get().hunters[0]?.name)).toBe('Mira Active');
});

test('a GM saves a campaign backup at session start and End the night, wipes storage, rejoins with the GM key, and restores gates, hunters, and seat (F28)', async ({ device }) => {
  const gm = (await device('gm', { blockServiceWorker: true })).page;
  const player = (await device('player', { blockServiceWorker: true })).page;
  const wipedGm = (await device('wiped-gm', { blockServiceWorker: true })).page;

  const code = await gmCreatesRoomInView(gm);
  const gmKey = await gm.evaluate(() => hunterApp.store.get().settings.sync.gmKey as string);
  expect(gmKey.length).toBeGreaterThanOrEqual(20);

  // Add a local hunter and spawn a gate so the campaign has real state to recover
  await gm.evaluate(() => {
    hunterApp.api.gates.spawn({ rank: 'D', name: 'Ash Vault Gate' });
    hunterApp.store.update((d: any) => {
      d.hunters[0].name = 'Captain Jin';
      d.hunters[0].level = 5;
      d.stash.gold = 420;
    }, 'test-setup');
  });
  await dismissAll(gm);

  // Seat a remote player so we prove the seat stays intact after GM recovery
  await onboardPlayer(player, 'Sora Guard');
  await playerJoinsInView(player, code);
  await expect(gm.locator(V + '[data-roster]')).toContainText('Sora Guard');

  // Start session -> saves room backup automatically ('session-start')
  await go(gm, 'gm');
  await gm.locator('#gm-s-go').tap();
  await expect(gm.locator('#gm-s-msg')).toContainText('Session 1 began');
  await expect(gm.locator('#gm-s-msg')).toContainText(BACKUP_WORDS.sessionSaved);
  await dismissAll(gm);

  await openRoomView(gm);
  await expect(gm.locator(V + '[data-backupstate]')).toContainText('Session 1 (Session start)');
  await expect(gm.locator(V + '[data-restorebackup]')).toBeEnabled();

  // End the night -> saves updated room backup automatically ('session-end')
  await go(gm, 'gm');
  await gm.locator('#gm-end-night').tap();
  const endDlg = gm.locator('[data-end-night-dialog]');
  await expect(endDlg).toBeVisible();
  await endDlg.locator('[data-nt-send]').tap();
  await expect(endDlg.locator('[data-nt-send-msg]')).toContainText(NIGHT_WORDS.sentRoom(1, true));
  await expect(endDlg.locator('[data-nt-send-msg]')).toContainText(BACKUP_WORDS.sessionSaved);
  await endDlg.locator('[data-nt-close]').tap();
  await expect(endDlg).toHaveCount(0);

  await openRoomView(gm);
  await expect(gm.locator(V + '[data-backupstate]')).toContainText('Session 1 (Session end)');
  await expect(gm.locator(V + '[data-localbackup-ptr]')).toContainText('Backups on this device and export files are separate from the room backup.');
  await gm.locator(V + '[data-openbackups]').tap();
  await expect(gm).toHaveURL(/#\/settings\/backup$/);
  await expect(gm.locator('#back-bar [data-back-lbl]')).toHaveText('Back to Room');
  await expect(gm.locator('#view-settings [data-room-backup]')).toBeVisible();
  await expect(gm.locator('#view-settings [data-room-backup-note]')).toContainText(`Room ${code}:`);
  await expect(gm.locator('#view-settings [data-room-backup-note]')).toContainText('Session 1 (Session end)');
  await gm.locator('#back-bar [data-back-go]').tap();
  await expect(gm).toHaveURL(/#\/room$/);
  await expect(gm.locator('#back-bar')).toBeHidden();
  await go(gm, 'data');
  await gm.locator('#view-settings [data-open-room-backup]').tap();
  await expect(gm).toHaveURL(/#\/room\/backup$/);
  await expect(gm.locator('#back-bar [data-back-lbl]')).toHaveText('Back to Settings');
  await expect(gm.locator(V + '[data-backupbox]')).toBeVisible();
  await gm.close();

  // Wiped GM device opens fresh, rejoins with room code + GM key, and restores from room
  await onboardGM(wipedGm);
  await openRoomView(wipedGm);
  await wipedGm.locator(V + '[data-s="key"] summary').tap();
  await wipedGm.locator(V + '[data-rcode]').fill(code);
  await wipedGm.locator(V + '[data-rkey]').fill(gmKey);
  await wipedGm.locator(V + '[data-rejoingm]').tap();
  await expect.poll(() => roomOf(wipedGm)).toBe(code);

  await expect(wipedGm.locator(V + '[data-backupstate]')).toContainText('Session 1 (Session end)');
  await expect(wipedGm.locator(V + '[data-restorebackup]')).toBeEnabled();
  await wipedGm.locator(V + '[data-restorebackup]').tap();

  const confirm = wipedGm.locator('.sys-overlay.show');
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText('Captain Jin');
  await expect(confirm).toContainText('Session 1 (Session end)');
  await expect(confirm).toContainText(/\b2 gates\b/);
  await confirm.getByRole('button', { name: /Restore (campaign|older backup)/ }).tap();
  await expect(confirm).toHaveCount(0);

  await expect.poll(() => roomOf(wipedGm)).toBe(code);
  const restored = await wipedGm.evaluate(() => {
    const s = hunterApp.store.get();
    return {
      seat: hunterApp.seat(),
      room: s.settings.sync.room,
      session: s.world.session,
      hunter: s.hunters[0]?.name,
      level: s.hunters[0]?.level,
      hasGate: s.gates.some((g: { name?: string }) => g.name === 'Ash Vault Gate'),
      stashGold: s.stash.gold,
    };
  });
  expect(restored).toEqual({
    seat: 'gm',
    room: code,
    session: 1,
    hunter: 'Captain Jin',
    level: 5,
    hasGate: true,
    stashGold: 420,
  });
  await expect(wipedGm.locator(V + '[data-roster]')).toContainText('Sora Guard');

  // Verify the player's own phone stays live in the room with their hunter and room state intact after GM restore.
  await expect.poll(() => player.evaluate(() => ({
    seat: hunterApp.seat(),
    room: hunterApp.api.sync.room(),
    conn: hunterApp.api.sync.conn(),
    hunter: hunterApp.store.active().name,
    bound: hunterApp.api.sync.bound()?.name ?? null,
    stashGold: hunterApp.api.sync.doc('stash')?.gold ?? null,
    hasGate: (hunterApp.api.sync.doc('world')?.gates ?? []).some((g: { name?: string }) => g.name === 'Ash Vault Gate'),
  }))).toEqual({
    seat: 'player',
    room: code,
    conn: 'live',
    hunter: 'Sora Guard',
    bound: 'Sora Guard',
    stashGold: 420,
    hasGate: true,
  });
});

test('restoring an older room backup over a newer local save shows both dates and warns before overwriting (F28)', async ({ device }) => {
  const gm = (await device('gm', { blockServiceWorker: true })).page;
  const code = await gmCreatesRoomInView(gm);

  await gm.evaluate(() => {
    hunterApp.store.update((d: any) => {
      d.hunters[0].name = 'Week 1 Hero';
      d.world.session = 1;
    }, 'test-setup');
  });

  // Back up Week 1 manually from the Room view
  await gm.locator(V + '[data-backupnow]').tap();
  await expect(gm.locator(V + '[data-backupstate]')).toContainText('Session 1 (Manual)');
  await expect(gm.locator(V + '[data-restorebackup]')).toBeEnabled();

  // Advance local save to a newer date (1 hour ahead) and new progress
  const futureIso = new Date(Date.now() + 3600_000).toISOString();
  await gm.evaluate((iso: string) => {
    hunterApp.store.update((d: any) => {
      d.hunters[0].name = 'Week 2 Hero';
      d.world.session = 2;
    }, 'test-setup');
    // Stamp savedAt explicitly ahead of the room backup timestamp
    (hunterApp.store.get() as any).savedAt = iso;
  }, futureIso);

  // Tap Restore from room -> must warn that this device is newer and show both dates
  await gm.locator(V + '[data-restorebackup]').tap();
  const warnDlg = gm.locator('.sys-overlay.show');
  await expect(warnDlg).toBeVisible();
  await expect(warnDlg).toContainText('Restore older room backup?');
  await expect(warnDlg).toContainText('newer than the room backup');
  await expect(warnDlg).toContainText('Session 1 (Manual)');
  await expect(warnDlg).toContainText('Session 2');

  // Cancel leaves the newer local campaign untouched
  await warnDlg.getByRole('button', { name: 'Cancel' }).tap();
  await expect(warnDlg).toHaveCount(0);
  expect(await gm.evaluate(() => ({ name: hunterApp.store.get().hunters[0]?.name, session: hunterApp.store.get().world.session }))).toEqual({
    name: 'Week 2 Hero',
    session: 2,
  });

  // Confirming Restore older backup replaces with Week 1 and stays live in the room
  await gm.locator(V + '[data-restorebackup]').tap();
  const warnDlg2 = gm.locator('.sys-overlay.show');
  await expect(warnDlg2).toBeVisible();
  await warnDlg2.getByRole('button', { name: 'Restore older backup' }).tap();
  await expect(warnDlg2).toHaveCount(0);

  await expect.poll(() => roomOf(gm)).toBe(code);
  expect(await gm.evaluate(() => ({ name: hunterApp.store.get().hunters[0]?.name, session: hunterApp.store.get().world.session }))).toEqual({
    name: 'Week 1 Hero',
    session: 1,
  });
});
