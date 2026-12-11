import { writeFile } from 'node:fs/promises';
import { test as base, expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { STARTER_GEAR, parseItem } from '../../src/core/registry/items.ts';
import type { ItemSeed } from '../../src/core/registry/items.ts';
import { itemDefDataOf, type ItemDefData, type ItemGrant } from '../../src/core/registry/item-book.ts';
import { STARTER_SKILLS, skillOf } from '../../src/core/registry/skills.ts';
import type { SkillDef } from '../../src/core/registry/skills.ts';
import { confirm, raiseMany } from '../../src/core/hunter/progress.ts';
import type { StatPoints } from '../../src/core/hunter/progress.ts';
import { setJob } from '../../src/core/hunter/classes.ts';
import { learnSkill } from '../../src/core/hunter/skills-held.ts';
import { equip, putItem } from '../../src/core/hunter/inventory.ts';
import { refill } from '../../src/core/hunter/vitals.ts';
import { hunterSheet } from '../../src/core/hunter/sheet.ts';
import { issueQuest } from '../../src/core/hunter/quests.ts';
import type { QuestDraft } from '../../src/core/hunter/quests.ts';
import { spawnGate } from '../../src/core/gates/world.ts';
import type { Gate, GateType } from '../../src/core/gates/gate.ts';
import { chooseMode } from '../../src/core/role.ts';
import { onboarded } from '../../src/core/settings.ts';
import { told } from '../../src/core/session-log.ts';
import type { Said, Stamp } from '../../src/core/session-log.ts';
import { isRefused } from '../../src/core/save-step.ts';
import { makeHunter, rulesOf } from '../../src/core/save.ts';
import type { Hunter, Monster, Rank, Save } from '../../src/core/save.ts';
import type { Rules } from '../../src/core/rules.ts';
import { saveId } from '../../src/core/ids.ts';
import type { IdOf } from '../../src/core/ids.ts';

export { expect };
export type { Page, BrowserContext };

/**
 * Test lever, off by default: `E2E_POPUP_DELAY=100` opens every System window and confirm dialog 100 ms late (src/views/ui.js).
 * A test that taps on before the window it expects is on screen then fails every time. This is the one place it is read.
 */
const POPUP_DELAY = Number(process.env.E2E_POPUP_DELAY) || 0;

const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
export const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';
export const PHONE = { width: 390, height: 844 }, SMALL_PHONE = { width: 360, height: 780 }, LANDSCAPE = { width: 844, height: 390 };
export const LAPTOP = { width: 1280, height: 800 }, DESKTOP = { width: 1440, height: 900 }, WIDE = { width: 1920, height: 1080 };
export const ROOM_CODE = /^[A-HJ-NP-Z2-9]{6}$/;

export type Device = { label: string; page: Page; ctx: BrowserContext; errors: string[] };

export type DeviceOptions = {
  viewport?: { width: number; height: number };
  /** localStorage entries written once, before the app first loads. */
  seed?: Record<string, string>;
  /** Freeze Date at this ISO time. Timers keep running. The phone reads it in UTC unless `timezoneId` says otherwise. */
  pinTo?: string;
  /** The zone this phone reads local time in. Default: `noonZone`'s for the test. A test about the day's clock names its own. */
  timezoneId?: string;
  /** Needed for page.route and setOffline to reach app requests. */
  blockServiceWorker?: boolean;
  /** Console lines this test expects. Anything else fails the test. */
  allowConsole?: RegExp[];
  /** A window driven with a mouse rather than a touch screen (a laptop), so the page's pointer is fine, not coarse. */
  mouse?: boolean;
  /** A touch phone's browser, by its user agent (default an iPhone's Safari). */
  userAgent?: string;
};

/**
 * The zone where the test's start is noon, local time. The day turns at the reset hour (midnight by default), so a phone on
 * the box's own zone that runs a test across midnight meets the rollover in the middle of it: a missed daily's PENALTY
 * window then sits in front of the window the test waits for (push 49's two award tests, 23:59:56 to 00:00:16 UTC). In
 * this zone the next midnight is at least eleven hours away, and the local date is the UTC date.
 */
export function noonZone(at: Date): string {
  const ahead = 12 - at.getUTCHours();
  return ahead === 0 ? 'UTC' : `Etc/GMT${ahead > 0 ? '-' : '+'}${Math.abs(ahead)}`;
}

/**
 * A local Date whose calendar date matches the UTC date `noonZone` gives Chromium, so `freshSave({ now: noonDate() })`
 * writes the same `lastDailyKey` and `lastCheckedKey` the browser sees regardless of Node's local time zone.
 */
export function noonDate(at: Date = new Date()): Date {
  return new Date(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate(), 12);
}

type Fixtures = { device: (label: string, options?: DeviceOptions) => Promise<Device> };

/**
 * `device(label)` opens a fresh phone. Every device is closed after the test, and the test fails if any device
 * logged a console error, a console warning or an uncaught exception that the test did not allow.
 */
export const test = base.extend<Fixtures>({
  device: async ({ browser }, use, testInfo) => {
    const made: { device: Device; allow: RegExp[] }[] = [];
    const started = Date.now(), apiLog: string[] = [], zone = noonZone(new Date(started));
    const logApi = (label: string, method: string, url: string, outcome: string | number) => {
      const u = new URL(url);
      if (u.pathname.startsWith('/api/')) apiLog.push(`${((Date.now() - started) / 1000).toFixed(1)}s ${label} ${method} ${u.pathname}${u.search} -> ${outcome}`);
    };
    await use(async (label, options = {}) => {
      const allow = [...(options.allowConsole ?? [])];
      if (options.blockServiceWorker) allow.push(/Service Worker registration blocked by Playwright/);
      const ctx = await browser.newContext({
        viewport: options.viewport ?? PHONE, deviceScaleFactor: 2, isMobile: !options.mouse, hasTouch: !options.mouse, ...(options.mouse ? {} : { userAgent: options.userAgent ?? IPHONE_UA }),
        serviceWorkers: options.blockServiceWorker ? 'block' : 'allow',
        timezoneId: options.timezoneId ?? (options.pinTo ? 'UTC' : zone),
      });
      if (POPUP_DELAY) await ctx.addInitScript(ms => { (globalThis as any).__e2ePopupDelay = ms; }, POPUP_DELAY);
      if (options.seed) {
        await ctx.addInitScript(entries => {
          if (localStorage.getItem('__seeded') !== null) return;
          for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v);
          localStorage.setItem('__seeded', '1');
        }, options.seed);
      }
      if (options.pinTo) {
        // Playwright's fake clock stubs `performance.getEntriesByType` to `() => []`, hiding the server's
        // `hunter-api` Server-Timing tag (`src/edge/sync.ts`) on a fresh save. Preserve the real reader.
        // Relies on context init scripts running before page init scripts (undocumented in Playwright; holds in 1.49.1, and fails loudly if a Playwright upgrade flips the order).
        await ctx.addInitScript(() => { (globalThis as any).__realGetEntriesByType = performance.getEntriesByType.bind(performance); });
      }
      const page = await ctx.newPage();
      const errors: string[] = [];
      page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
      page.on('pageerror', e => errors.push(`[pageerror] ${e.message}`));
      page.on('response', r => logApi(label, r.request().method(), r.url(), r.status()));
      page.on('requestfailed', r => logApi(label, r.method(), r.url(), `FAILED ${r.failure()?.errorText ?? ''}`));
      if (options.pinTo) {
        await page.clock.setFixedTime(new Date(options.pinTo));
        await page.addInitScript(() => {
          const real = (globalThis as any).__realGetEntriesByType;
          if (real) performance.getEntriesByType = real;
        });
      }
      const device = { label, page, ctx, errors };
      made.push({ device, allow });
      return device;
    });
    const unexpected = made.flatMap(({ device, allow }) => device.errors.filter(e => !allow.some(re => re.test(e))).map(e => `${device.label}: ${e}`));
    for (const { device } of made) await device.ctx.close();
    if (testInfo.status !== testInfo.expectedStatus) {
      const file = testInfo.outputPath('api-requests.txt');
      await writeFile(file, apiLog.join('\n'));
      await testInfo.attach('api-requests', { path: file, contentType: 'text/plain' });
    }
    expect(unexpected, 'console errors, warnings or uncaught exceptions').toEqual([]);
  },
});

export async function openApp(page: Page, path = '/'): Promise<void> {
  await page.goto(path, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.hunterApp && document.querySelectorAll('#nav-top a').length > 0, null, { timeout: 15_000 });
}

/** Headers for a room request a test sends itself (`page.request`). The server refuses a room request without the page's build id. */
export const roomHeaders = async (page: Page): Promise<Record<string, string>> => ({ 'X-Hunter-Build': await page.evaluate(() => hunterApp.build as string) });
/** `roomHeaders` with room `code`'s GM key from the GM phone `page`: a read of the room as its GM gets every sheet whole and every message (protocol.ts `servedTo`). */
export const gmRoomHeaders = async (page: Page, code: string): Promise<Record<string, string>> =>
  ({ ...(await roomHeaders(page)), 'X-GM-Key': await page.evaluate(c => hunterApp.store.get().settings.sync.gmKeys[c] as string, code) });

/** Tap the first match if it is on screen. Answers whether it tapped. */
export async function tapIfShown(page: Page, selector: string): Promise<boolean> {
  const target = page.locator(selector).first();
  if (!(await target.count()) || !(await target.isVisible())) return false;
  await target.tap();
  await page.waitForTimeout(300);
  return true;
}

/** Close System windows and the quick-start guide until none is left. */
export async function dismissAll(page: Page, max = 12): Promise<void> {
  for (let i = 0; i < max; i++) {
    if (await tapIfShown(page, '.sys-overlay.show .primary')) continue;
    if (await tapIfShown(page, '.sys-overlay.show button:not(.confirm-all):not(.danger):not([hidden])')) continue;
    if (await tapIfShown(page, '.sys-overlay.show button:not(.confirm-all):not([hidden])')) continue;
    if (await tapIfShown(page, '.ob-overlay [data-ok]')) continue;
    if (await tapIfShown(page, '.ob-overlay [data-obsheet]')) continue;
    if (await tapIfShown(page, '.ob-overlay [data-gmoffline]')) continue;
    if (await tapIfShown(page, '.ob-overlay [data-skip]')) continue;
    break;
  }
}

/**
 * Wait for the System window whose text holds `title`, tap its button `label` (default: its primary, danger, or only
 * visible button), and wait for it to close. Use it after a tap that opens a window: the window comes a moment after
 * the tap, so a look that finds nothing on screen yet does not mean none is coming.
 */
export async function answerWindow(page: Page, title: string | RegExp, label?: string): Promise<void> {
  const win = page.locator('.sys-overlay.show', { hasText: title });
  await expect(win).toBeVisible();
  const id = await win.locator('.sys-window').first().getAttribute('aria-labelledby');
  if (label) {
    await win.locator('.sys-actions button', { hasText: label }).first().tap();
  } else {
    const primary = win.locator('.sys-actions button.primary');
    const danger = win.locator('.sys-actions button.danger');
    const target = (await primary.count()) > 0
      ? primary
      : (await danger.count()) > 0
        ? danger
        : win.locator('.sys-actions button:not(.confirm-all):not([hidden])');
    await target.first().tap();
  }
  await expect(id ? page.locator(`.sys-overlay.show .sys-window[aria-labelledby="${id}"]`) : win).toHaveCount(0);
}

/** First run as a GM with the starter campaign offline (with sample hunters checked by default for test fixtures). */
export async function onboardGM(page: Page, path = '/', opts: { includePregens?: boolean } = {}): Promise<void> {
  await openApp(page, path);
  await tapIfShown(page, '.ob-overlay [data-gm]');
  const pregens = page.locator('.ob-overlay [data-pregens]');
  if (opts.includePregens !== false && await pregens.isVisible().catch(() => false) && !(await pregens.isChecked())) {
    await page.locator('.ob-overlay label.ob-check').tap();
  }
  await tapIfShown(page, '.ob-overlay [data-gmoffline]');
  await expect(page.locator('.ob-overlay')).toHaveCount(0);
  await page.waitForTimeout(500);
  await dismissAll(page);
}

// ── Test-only legacy Goblin Den fixture ──
// Decouples combat, gate, maker, and room E2E tests from `src/core/starter.ts` and onboarding copy so starter
// campaign changes do not break unrelated browser tests. Kept here (non-matcher literals) so `tests/e2e-copy.test.ts`
// recognizes fixture names (`Brakk Ironhide`, `Mira Vale`, `Eldrin Voss`, `Goblin Den`) as test-written data.
const LEGACY_PREGENS: readonly { name: string; job: string; stats: StatPoints; skills: readonly SkillDef[]; item: ItemSeed }[] = [
  { name: 'Brakk Ironhide', job: 'Tanker', stats: { vit: 8, str: 4 }, skills: [STARTER_SKILLS.shieldWall, STARTER_SKILLS.ironSkin], item: STARTER_GEAR.towerShield },
  { name: 'Mira Vale', job: 'Ranger', stats: { agi: 8, ctl: 4 }, skills: [STARTER_SKILLS.markedShot, STARTER_SKILLS.trailsense], item: STARTER_GEAR.huntingBow },
  { name: 'Eldrin Voss', job: 'Mage', stats: { pow: 8, ctl: 4 }, skills: [STARTER_SKILLS.arcBolt, STARTER_SKILLS.manaSense], item: STARTER_GEAR.manaPotion },
];

/** The E monsters the Goblin Den fixture rolls from: the bestiary's non-scripted E seeds when the fixture was written. */
const LEGACY_E_BESTIARY: readonly string[] = ['seed:goblin', 'seed:goblin-shaman', 'seed:giant-centipede'];
const LEGACY_GATES: readonly { name: string; rank: Rank; type: GateType; classOffer?: true }[] = [
  { name: 'Goblin Den', rank: 'E', type: 'normal', classOffer: true },
  { name: 'Double Dungeon (hidden)', rank: 'D', type: 'double' },
];

const LEGACY_ARC: readonly QuestDraft[] = [
  { title: 'Session 1: Goblins at the Gate', desc: 'Reports of goblins raiding a nearby market. Find and clear the Goblin Den.', objectives: [{ label: 'Enter the Goblin Den', target: 1 }, { label: 'Defeat the Goblin Chief', target: 1 }], rewards: { xp: 100, gold: 50 } },
  { title: 'Session 2: The Strange Altar', desc: 'The chief guarded a carved altar that does not belong in an E-rank gate. Someone has been here before.', objectives: [{ label: 'Examine the altar', target: 1 }, { label: 'Question the survivors', target: 3 }], rewards: { xp: 150, points: 1 } },
  { title: 'Session 3: Double Dungeon', desc: 'The altar opens a hidden second dungeon. Descend, and keep your party alive.', objectives: [{ label: 'Find the hidden entrance', target: 1 }, { label: 'Survive the Double Dungeon', target: 1 }], rewards: { xp: 300, gold: 150, title: { name: 'Survivor', desc: '', bonus: {} } } },
].map(q => ({ ...q, kind: 'side', from: 'gm' }));

function buildLegacyGoblinDenSave(
  base: Save,
  made: readonly { gate: Gate; monsters: readonly Monster[] }[],
  stamp: Stamp,
  R: Rules,
): Save {
  let seq = base.seq;
  const next = <P extends string>(prefix: P): IdOf<P> => saveId(prefix, ++seq);
  const now = new Date(stamp.at);
  const browserDayKey = base.hunters[0]?.daily.lastCheckedKey ?? base.world.lastDailyKey;
  const said: Said[] = [];
  const pregens: Hunter[] = [];
  for (const p of LEGACY_PREGENS) {
    const created = makeHunter({ seq, settings: base.settings }, p.name, R, now);
    seq = created.seq;
    const jobbed = setJob(created.hunter, p.job, { held: false, dead: false, at: stamp.at });
    const item: ItemGrant = { kind: 'ref', defId: p.item.defId, qty: 1 };
    if (isRefused(jobbed)) throw new Error(`legacy Goblin Den fixture pregen failed: ${p.name}`);
    const raised = raiseMany(jobbed, p.stats, R);
    if (isRefused(raised)) throw new Error(`legacy Goblin Den fixture raiseMany failed: ${p.name}`);
    let h = confirm(raised);
    if (browserDayKey) h = { ...h, daily: { ...h.daily, lastCheckedKey: browserDayKey } };
    for (const k of p.skills) h = learnSkill(h, { ...skillOf(k, R), label: 'Lv.1' }, next('s'));
    const itemId = next('i');
    h = putItem(h, item, itemId, R);
    if ('slot' in p.item) {
      const worn = equip(h, itemId, itemId, false, R);
      if (isRefused(worn)) throw new Error(`legacy Goblin Den fixture equip failed: ${p.name}`);
      h = worn;
    }
    h = { ...h, ...refill(h, hunterSheet(h, R).sheet) };
    for (const d of LEGACY_ARC) {
      const t = issueQuest(h, d, next('q'), stamp.at);
      h = t.hunter;
      said.push(...t.said);
    }
    pregens.push(h);
  }
  const seed = base.hunters.find(h => h.seed === true) ?? null;
  let s: Save = {
    ...base,
    seq,
    hunters: [...base.hunters.filter(h => h !== seed), ...pregens],
    settings: onboarded(chooseMode({ ...base.settings, activeHunterId: pregens[0]!.id }, 'gm')),
  };
  for (let i = 0; i < made.length; i++) {
    const g = made[i]!;
    const gate: Gate = { ...g.gate, classOffer: LEGACY_GATES[i]?.classOffer === true };
    s = spawnGate(s, gate, g.monsters, stamp);
  }
  return told(s, stamp, ...said, {
    kind: 'system',
    hunterId: null,
    title: 'Campaign begun',
    text: 'Starter campaign loaded with 3 hunters, the Goblin Den (E), a hidden Double Dungeon (D), and 3 linked quests.',
  });
}

/**
 * Sets up a GM device with the test-only legacy Goblin Den fixture (Brakk Ironhide, Mira Vale, Eldrin Voss, Goblin
 * Den, Double Dungeon (hidden), and the 3 legacy ARC quests, with an empty story library) without depending on
 * `src/core/starter.ts` or clicking through onboarding. Lands on `#/status` when `path` names no hash.
 */
export async function setupGoblinDenGM(page: Page, path = '/'): Promise<void> {
  await openApp(page, path);
  const { base, gates, nowIso } = await page.evaluate(([specs, legacy]) => {
    // the fixture's gates roll from the bestiary they were written against (three E regulars and a placeholder boss), not
    // from every seed shipped since: an E monster that leaves no corpse, or a real 2x2 boss, would change the fights
    const bestiary = hunterApp.api.bestiary, list = bestiary.list;
    bestiary.list = () => list().filter((m: { id: string; rank: string; kind?: string }) => m.kind !== 'boss' && (m.rank !== 'E' || legacy.includes(m.id)));
    let rolled;
    try { rolled = specs.map(g => hunterApp.api.gates.roll(g)); } finally { bestiary.list = list; }
    return {
      base: JSON.parse(JSON.stringify(hunterApp.store.get())) as Save,
      gates: JSON.parse(JSON.stringify(rolled)) as { gate: Gate; monsters: Monster[] }[],
      nowIso: new Date().toISOString(),
    };
  }, [LEGACY_GATES, LEGACY_E_BESTIARY] as const);
  const R = rulesOf(base.rulesOverrides, base.library.statuses);
  const built = buildLegacyGoblinDenSave(base, gates, { at: nowIso, cap: R.logCap }, R);
  await page.evaluate(([next, setHash]) => {
    localStorage.setItem('hunter-system-v5', JSON.stringify(next));
    localStorage.removeItem('hunter-system-told');
    if (setHash) location.hash = '#/status';
  }, [built, !path.includes('#')] as const);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.hunterApp && document.querySelectorAll('#nav-top a').length > 0, null, { timeout: 15_000 });
}

/**
 * First run as a player with one new hunter, answering Open my sheet on Awakened. Defaults to unclassed From scratch
 * (12 unspent creation points) so existing test fixtures stay unchanged; pass `{ mode: 'template', template: 'assassin' }`
 * for the template path. Under U5, the immediate "A GATE HAS APPEARED" personal-gate popup is deferred while
 * `Hunter.tutorial === 'new'` and `RULES.tutorial.on` is on.
 */
export async function onboardPlayer(
  page: Page,
  name: string,
  roomCode = '',
  opts: { mode?: 'scratch' | 'template'; template?: string } = {},
): Promise<void> {
  await openApp(page);
  await tapIfShown(page, '.ob-overlay [data-player]');
  if (opts.mode !== 'template') {
    await page.locator('.ob-overlay [data-ob-mode="scratch"]').tap();
    await expect(page.locator('.ob-overlay [data-ob-pane="scratch"]')).toBeVisible();
  } else if (opts.template) {
    await page.locator(`.ob-overlay [data-tpl="${opts.template}"]`).tap();
  }
  await page.fill('.ob-overlay [data-name]', name);
  if (roomCode) await page.fill('.ob-overlay [data-room]', roomCode);
  await page.locator('.ob-overlay [data-go]').tap();
  const created = page.locator('.ob-overlay', { has: page.locator('[data-ob-awakened]') });
  await expect(created).toBeVisible();
  await created.locator('[data-obsheet]').tap();
  await expect(page.locator('.ob-overlay')).toHaveCount(0);
  await page.waitForTimeout(400);
}

/**
 * First run as a player on a mouse device (`mouse: true`, where `.tap()` is not supported): creates one hunter and
 * opens their sheet with no ambush personal-gate popup.
 */
export async function onboardDesktopPlayer(
  page: Page,
  name: string,
  opts: { mode?: 'scratch' | 'template'; template?: string } = {},
): Promise<void> {
  await openApp(page);
  await page.locator('.ob-overlay [data-player]').click();
  if (opts.mode !== 'template') {
    await page.locator('.ob-overlay [data-ob-mode="scratch"]').click();
    await expect(page.locator('.ob-overlay [data-ob-pane="scratch"]')).toBeVisible();
  } else if (opts.template) {
    await page.locator(`.ob-overlay [data-tpl="${opts.template}"]`).click();
  }
  await page.fill('.ob-overlay [data-name]', name);
  await page.locator('.ob-overlay [data-go]').click();
  const created = page.locator('.ob-overlay', { has: page.locator('[data-ob-awakened]') });
  await expect(created).toBeVisible();
  await created.locator('[data-obsheet]').click();
  await expect(page.locator('.ob-overlay')).toHaveCount(0);
  await page.waitForTimeout(400);
}

export async function go(page: Page, view: string): Promise<void> {
  await page.evaluate(v => hunterApp.go(v), view);
  await page.waitForTimeout(300);
}

export type StatusTab = 'live' | 'gear' | 'skills' | 'build';

/** Open Status (if not already visible) and switch to the named sub-tab (`live`, `gear`, `skills`, or `build`). */
export async function statusTab(page: Page, tab: StatusTab): Promise<void> {
  if (!(await page.locator('#view-status').isVisible())) await go(page, 'status');
  const btn = page.locator(`#view-status [data-status-tab="${tab}"]`);
  if ((await btn.getAttribute('aria-selected')) !== 'true') await btn.click();
  await expect(btn).toHaveAttribute('aria-selected', 'true');
}

/** Open the Status Live `Adjust` panel for HP if it is collapsed (reveals `-5/-1/+1/+5/Full` and manual amount). */
export async function openHpAdjust(page: Page): Promise<void> {
  const tog = page.locator('#view-status [data-hp-toggle]');
  if ((await tog.getAttribute('aria-expanded')) !== 'true') await tog.click();
  await expect(page.locator('#view-status [data-hp-adjust]')).toBeVisible();
}

/** Open the Status Live `Adjust` panel for Mana if it is collapsed. */
export async function openManaAdjust(page: Page): Promise<void> {
  const tog = page.locator('#view-status [data-mana-toggle]');
  if ((await tog.getAttribute('aria-expanded')) !== 'true') await tog.click();
  await expect(page.locator('#view-status [data-mana-adjust]')).toBeVisible();
}

/** Open the Status Live `Adjust` panel for Fatigue if it is collapsed. */
export async function openFatigueAdjust(page: Page): Promise<void> {
  const tog = page.locator('#view-status [data-ft-toggle]');
  if ((await tog.getAttribute('aria-expanded')) !== 'true') await tog.click();
  await expect(page.locator('#view-status [data-ft-adjust]')).toBeVisible();
}

/** Open the Status Live `+ Status` picker if it is collapsed. */
export async function openAddStatus(page: Page): Promise<void> {
  const tog = page.locator('#view-status [data-cond-toggle]');
  if ((await tog.getAttribute('aria-expanded')) !== 'true') await tog.click();
  await expect(page.locator('#view-status [data-cond-box]')).toBeVisible();
}

export type GmTab = 'live' | 'prep';
export type GmActionKind = 'award' | 'bcast' | 'quest' | 'gate';
const GM_PREP_SECS = new Set(['stories', 'classes', 'tables']);
const GM_ACTION_SECS = new Set<string>(['award', 'bcast', 'quest', 'gate']);

/** Open GM Table (`live`) or Prep (`prep`) view and close any open GM sheet. */
export async function gmTab(page: Page, tab: GmTab): Promise<void> {
  const view = tab === 'prep' ? 'prep' : 'gm';
  const openSheet = page.locator('#gm-sheet');
  if (await openSheet.isVisible()) await openSheet.locator('[data-gm-sh-close]').click();
  if (!(await page.locator(`#view-${view}`).isVisible())) await go(page, view);
  await expect(page.locator(`#view-${view}`)).toBeVisible();
}

/** Open GM Table Live tab and open one of the self-contained action sheets (`award`, `bcast`, `quest`, `gate`). */
export async function gmAction(page: Page, kind: GmActionKind): Promise<Locator> {
  if (!(await page.locator('#view-gm').isVisible())) await go(page, 'gm');
  const sheet = page.locator(`#gm-sheet[data-gm-sheet="${kind}"]`);
  if (!(await sheet.isVisible())) {
    await gmTab(page, 'live');
    await page.locator(`#gm-actions [data-gm-act="${kind}"]`).click();
  }
  await expect(sheet).toBeVisible();
  return sheet;
}

/** Open GM Table, switch to the tab owning `sec`, and expand that section (or open House rules / action sheet). */
export async function gmSection(page: Page, sec: string): Promise<Locator> {
  if (GM_ACTION_SECS.has(sec)) return gmAction(page, sec as GmActionKind);
  if (sec === 'rules') {
    if (!(await page.locator('#view-house-rules').isVisible())) await go(page, 'house-rules');
    await expect(page.locator('#gm-rules')).toBeVisible();
    return page.locator('#view-house-rules');
  }
  if (sec === 'cheat') {
    await go(page, 'rules');
    const card = page.locator('#rr-cheat');
    await expect(card).toBeVisible();
    if (!(await card.evaluate((el: HTMLDetailsElement) => el.open))) {
      await card.locator(':scope > summary').click();
    }
    return card;
  }
  if (sec === 'waiting' || sec === 'words') {
    await gmTab(page, 'live');
    const inbox = page.locator('#gm-waiting-queue');
    await expect(inbox).toBeVisible();
    return inbox;
  }
  const isPrep = GM_PREP_SECS.has(sec);
  await gmTab(page, isPrep ? 'prep' : 'live');
  const host = isPrep ? '#view-prep' : '#view-gm';
  const tog = page.locator(`${host} [data-tog="${sec}"]`);
  if ((await tog.getAttribute('aria-expanded')) !== 'true') await tog.click();
  const body = page.locator(`#gm-b-${sec}`);
  await expect(body).toBeVisible();
  return page.locator(`${host} .gm-sec[data-sec="${sec}"]`);
}

/** Open GM House rules and expand the folded Advanced (raw JSON) block. */
export async function gmRulesAdvanced(page: Page): Promise<Locator> {
  await gmSection(page, 'rules');
  const adv = page.locator('#gm-r-adv');
  if (!(await adv.evaluate((el: HTMLDetailsElement) => el.open))) {
    await adv.locator(':scope > summary').click();
  }
  await expect(page.locator('#gm-r-text')).toBeVisible();
  return adv;
}

/** Open GM Table Live tab, tap the matching Party card (`name` or first card), and wait for Hunter Inspector. */
export async function inspectHunter(page: Page, match?: string | { remote?: boolean; hid?: string }): Promise<Locator> {
  await gmTab(page, 'live');
  const tog = page.locator('#view-gm [data-tog="party"]');
  if ((await tog.getAttribute('aria-expanded')) !== 'true') await tog.click();
  let card: Locator;
  if (typeof match === 'string') card = page.locator('#gm-board .gm-card', { hasText: match }).first();
  else if (match?.hid) card = page.locator(`#gm-board .gm-card[data-hid="${match.hid}"]`);
  else if (match?.remote === true) card = page.locator('#gm-board .gm-card.remote').first();
  else if (match?.remote === false) card = page.locator('#gm-board .gm-card:not(.remote)').first();
  else card = page.locator('#gm-board .gm-card').first();
  await expect(card).toBeVisible();
  await card.locator('[data-inspect]').click();
  const sheet = page.locator('#gm-sheet[data-gm-sheet="inspect"]');
  await expect(sheet).toBeVisible();
  return sheet;
}

export async function openMore(page: Page): Promise<void> {
  const desk = page.locator('#desk-more-btn');
  const btn = (await desk.isVisible()) ? desk : page.locator('#more-btn');
  await btn.click();
  await expect(page.locator('#more-sheet')).toBeVisible();
}

export async function openQuickstart(page: Page): Promise<void> {
  await openMore(page);
  await page.locator('#more-sheet [data-more-action="quickstart"]').click();
}

export type SettingsTab = 'general' | 'display' | 'sound' | 'backup';

/** Open Settings (if not already visible) and switch to the named sub-tab (`general`, `display`, `sound`, or `backup`). */
export async function settingsTab(page: Page, tab: SettingsTab): Promise<void> {
  if (!(await page.locator('#view-settings').isVisible())) await go(page, 'settings');
  const btn = page.locator(`#view-settings [data-settings-tab="${tab}"]`);
  if ((await btn.getAttribute('aria-selected')) !== 'true') await btn.click();
  await expect(btn).toHaveAttribute('aria-selected', 'true');
}

export type WorkshopTab = 'status' | 'item' | 'skill' | 'monster' | 'npc' | 'bundle' | 'map' | 'feat' | 'story' | 'gate';

/** Open Workshop (if not already visible) and switch to the named kind tab. */
export async function workshopTab(page: Page, tab: WorkshopTab): Promise<void> {
  if (!(await page.locator('#view-workshop').isVisible())) await go(page, 'workshop');
  const q = page.locator('#view-workshop [data-ws-q]');
  if (await q.inputValue()) await page.locator('#view-workshop [data-ws-clear]').first().click();
  const btn = page.locator(`#view-workshop [data-ws-tab="${tab}"]`);
  if ((await btn.getAttribute('aria-selected')) !== 'true') await btn.click();
  await expect(btn).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator(`#view-workshop [data-ws="${tab}"]`)).toBeVisible();
}

/**
 * The GM's "Waiting for you" row of a reward for `name` (gm.js, hunter/pending.ts): the GM view shown and its section
 * opened, the row there once the GM's phone has heard of the reward.
 */
export async function waitingRow(gm: Page, name: string): Promise<Locator> {
  await gmTab(gm, 'live');
  const row = gm.locator('#gm-pw [data-pw]', { hasText: name }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  return row;
}
/** The GM approves the reward waiting for `name` as it stands (its row's Approve). */
export async function approveWaiting(gm: Page, name: string): Promise<void> {
  const row = await waitingRow(gm, name), id = await row.getAttribute('data-pw');
  await row.locator('[data-pw-approve]').tap();
  await expect(gm.locator(`#gm-pw [data-pw="${id}"]`), 'an approved reward leaves the list').toHaveCount(0);
}

/** The sheet shows name, job and title as text: Edit opens the inputs, a change saves, Done closes them. */
export async function editIdentity(page: Page, field: 'name' | 'job' | 'title', value: string): Promise<void> {
  await page.locator('#view-status [data-idedit]').tap();
  const input = page.locator(`#view-status [data-idform] [data-f="${field}"]`);
  await input.fill(value);
  await input.press('Enter');
  await page.locator('#view-status [data-iddone]').tap();
}

/** The whole save as the app holds it. */
export const save = (page: Page): Promise<any> => page.evaluate(() => JSON.parse(JSON.stringify(hunterApp.store.get())));

/**
 * The active hunter, with HP and mana as its sheet shows them, `derived`: its sheet's numbers and its stats after perks
 * and conditions, and `bag`: its bag lines as the app reads them (`inventory.bag`, each with its name, rarity and count).
 */
export const activeHunter = (page: Page): Promise<any> => page.evaluate(() => {
  const h = hunterApp.store.active(), s = hunterApp.api.hunter.sheet(h);
  return { ...JSON.parse(JSON.stringify(h)), hp: s.hp, mana: s.mana, derived: { ...s.sheet, stats: s.stats }, bag: JSON.parse(JSON.stringify(hunterApp.api.inventory.bag(h))) };
});

/** An item's fields (any the item maker leaves out take the parser's defaults) as the def the one item parser reads. */
export function itemDef(t: Record<string, unknown>): ItemDefData {
  const p = parseItem(t);
  if (!p) throw new Error(`not an item: ${JSON.stringify(t)}`);
  return itemDefDataOf(p);
}
/** A player's own item of `qty` (its fields as `itemDef` reads them), as an ad hoc grant for `inventory.addItem`. */
export const adhoc = (t: Record<string, unknown>, qty = 1): ItemGrant => ({ kind: 'adhoc', qty, item: itemDef(t) });

/** The library's items, each def with its id as `defId`. */
export const libraryItems = (page: Page): Promise<any[]> => page.evaluate(() =>
  Object.entries(JSON.parse(JSON.stringify(hunterApp.store.get().library.items))).map(([defId, d]: [string, any]) => ({ defId, ...d })));
/** The library's item named `name`, with its id as `defId`, or undefined. */
export const libraryItem = async (page: Page, name: string): Promise<any> => (await libraryItems(page)).find(i => i.name === name);
/**
 * Puts `def` (an item's fields, no `id` or `qty`) in the library as a custom item of this campaign's catalog, as the item
 * maker's Save to library would; answers its def id.
 */
export const addLibraryItem = (page: Page, def: Record<string, unknown>): Promise<string> => page.evaluate(d => {
  const id = hunterApp.store.itemDefId() as string;
  hunterApp.store.update((s: any) => { s.library.items[id] = d; }, 'test-setup');
  return id;
}, def);

/** The GM creates a room via the header Create room pill, then returns to GM Table Live with its code. */
export async function createRoom(gm: Page): Promise<string> {
  await gm.locator('#sync-pill [data-roompill]').click();
  const createBtn = gm.locator('#view-room [data-create]');
  await expect(createBtn).toBeVisible();
  await createBtn.click();
  const codeEl = gm.locator('#view-room [data-roomcode]');
  await expect(codeEl).toHaveText(ROOM_CODE);
  const code = ((await codeEl.textContent()) ?? '').trim();
  await gmTab(gm, 'live');
  await expect(gm.locator('[data-gmroomcode]')).toHaveText(code);
  return code;
}

/** A gate on the GM's Gates tab, by name: its id and the base gate XP its card shows. */
export async function gateByName(page: Page, name: string): Promise<{ id: string; xp: number }> {
  await go(page, 'gates');
  const card = page.locator('#view-gates .gate').filter({ has: page.locator('.gt-name').getByText(name, { exact: true }) });
  const id = (await card.getAttribute('data-id')) ?? '';
  const xp = Number((await card.locator('[data-xp-val]').innerText()).replace(/\D/g, ''));
  return { id, xp };
}

/**
 * The legacy Goblin Den fixture's fight (`setupGoblinDenGM`), started from the Gates tab, with the turn order set to: a
 * monster, then the named hunters, then the rest. The start rolls the openings; this setup then gives each row a turn
 * time one tick after the one before it, so the order does not depend on the dice. Answers the gate's id and XP.
 */
export async function startGoblinDenFight(page: Page, hunters: string[] = ['Brakk Ironhide', 'Mira Vale']): Promise<{ id: string; xp: number }> {
  const gate = await gateByName(page, 'Goblin Den');
  await gateAct(page, page.locator(`#view-gates .gate[data-id="${gate.id}"]`), 'encounter');
  await page.locator('[aria-modal="true"] [data-apply]').tap();
  await expect(page.locator('#view-combat .cmb-row.cur')).toHaveCount(1);
  await page.evaluate(names => hunterApp.store.update((d: any) => {
    const f = d.fight, ms = f.rows.filter((r: any) => r.kind !== 'hunter');
    const picked = names.map((n: string) => f.rows.find((r: any) => r.name === n));
    const rest = f.rows.filter((r: any) => r.kind === 'hunter' && !names.includes(r.name));
    [ms[0], ...picked, ...ms.slice(1), ...rest].forEach((r: any, i: number) => { r.at = f.now + i; r.tie = 0; });
    f.currentId = ms[0].id; f.log = [];
  }, 'test-setup'), hunters);
  await expect(page.locator('#view-combat .cmb-row.cur .cmb-nm').first()).toContainText(await page.evaluate(() => {
    const f = hunterApp.store.get().fight;
    return f.rows.find((r: any) => r.id === f.currentId).name;
  }));
  return gate;
}

/**
 * This phone shows the fight as a list: the map is the default view, and a test that drives the list's rows, card or kit
 * chooses it first. A device preference, set as setup before the fight screen draws.
 */
export async function chooseList(...pages: Page[]): Promise<void> {
  for (const p of pages) await p.evaluate(() => hunterApp.store.setPrefs({ fightView: 'list' }));
}

/** The fight's row named `name`, as the save holds it, with `hp`: its HP as `rowHp` reads it from its life (up has its HP, any other state 0). */
export const fightRow = (page: Page, name: string): Promise<any> =>
  page.evaluate(n => JSON.parse(JSON.stringify(hunterApp.store.get().fight.rows.find((r: any) => r.name === n) ?? null)), name)
    .then(r => r && { ...r, hp: r.life.at === 'up' ? r.life.hp : 0 });

/** Under 1100 px the GM's Table feed in Combat is one line: open it so its rows show. */
export async function openFeed(page: Page): Promise<void> {
  const toggle = page.locator('#view-combat [data-tb-open]');
  await expect(toggle).toBeAttached();
  if (await toggle.isVisible() && (await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.tap();
}

/** Flip a device that onboarded as GM into player mode (setup only) and reload so the player view shows. */
export async function switchToPlayerMode(page: Page): Promise<void> {
  await page.evaluate(() => hunterApp.store.update((s: any) => { s.settings.mode = 'player'; }, 'test-mode'));
  await openApp(page);
  await dismissAll(page, 4);
}

/**
 * Waits until the player's phone holds the fight doc of a test's setup: the row named `name` at `place`. The doc of the
 * fight's start may already call that hunter's turn from where the fight first stood it, so "YOUR TURN" alone lets a
 * tap through that was worked out from the older doc, and the GM's phone refuses it (too far).
 */
export async function setupDoc(player: Page, name: string, place: { x: number; y: number }): Promise<void> {
  await expect.poll(() => player.evaluate(n => (hunterApp.api.sync.doc('fight') as any)?.rows.find((r: any) => r.name === n)?.place ?? null, name)).toEqual(place);
}

/** Reveals guarded delete controls by tapping the local Edit toggle (inside `scope`, or the first visible toggle on the page). */
export async function enableEditMode(page: Page, scope?: Locator): Promise<void> {
  const btn = (scope ?? page).locator('button[data-edit-mode]:visible').first();
  await expect(btn).toBeVisible();
  if ((await btn.getAttribute('aria-pressed')) !== 'true') await btn.tap();
  await expect(btn).toHaveAttribute('aria-pressed', 'true');
}

const GATE_ACT_LABELS = {
  'quick-start': 'Quick start',
  encounter: 'Start fight',
  clear: 'Clear gate',
  enter: 'Mark as raiding',
  preset: 'Set clear rewards',
  edit: 'Edit',
  'save-ready': 'Save as ready gate',
  close: 'Close gate',
  delete: 'Delete',
} as const;

/** Opens a card's "⋯" overflow menu and taps the action matching `label`. */
export async function rowMore(page: Page, card: Locator, label: string | RegExp, mouse = false): Promise<void> {
  const press = (loc: Locator) => (mouse ? loc.click() : loc.tap());
  await press(card.locator('[data-act="more"]'));
  const menu = page.locator('.sys-overlay.show .sys-window');
  await expect(menu).toBeVisible();
  const btn = typeof label === 'string'
    ? menu.locator('.sys-actions button').getByText(label, { exact: true })
    : menu.locator('.sys-actions button', { hasText: label }).first();
  await press(btn);
}

/** Opens a card's "⋯" overflow menu, returns all non-Cancel action labels, and closes it via Cancel. */
export async function rowMoreLabels(page: Page, card: Locator, mouse = false): Promise<string[]> {
  const press = (loc: Locator) => (mouse ? loc.click() : loc.tap());
  await press(card.locator('[data-act="more"]'));
  const menu = page.locator('.sys-overlay.show .sys-window');
  await expect(menu).toBeVisible();
  const labels = await menu.locator('.sys-actions button:not([data-cancel])').allInnerTexts();
  await press(menu.locator('.sys-actions button[data-cancel]'));
  await expect(menu).toHaveCount(0);
  return labels.map(s => s.trim());
}

/** Triggers a gate card action: inline when shown on the card, otherwise via the card's "⋯" overflow menu. */
export async function gateAct(page: Page, card: Locator, act: keyof typeof GATE_ACT_LABELS, mouse = false): Promise<void> {
  const press = (loc: Locator) => (mouse ? loc.click() : loc.tap());
  const inline = card.locator(`[data-act="${act}"]`);
  if (await inline.count()) {
    await press(inline);
    return;
  }
  await rowMore(page, card, GATE_ACT_LABELS[act], mouse);
}

const QUEST_ACT_LABELS = {
  fail: 'Fail',
  reopen: 'Reopen',
  issue: 'Issue to…',
  del: 'Delete',
} as const;

/** Triggers a quest card action: inline for Complete/Edit, otherwise via the card's "⋯" overflow menu. */
export async function questAct(page: Page, card: Locator, act: 'done' | 'edit' | keyof typeof QUEST_ACT_LABELS, mouse = false): Promise<void> {
  const press = (loc: Locator) => (mouse ? loc.click() : loc.tap());
  if (act === 'done' || act === 'edit') {
    await press(card.locator(`[data-${act}]`));
    return;
  }
  await rowMore(page, card, QUEST_ACT_LABELS[act], mouse);
}

const BAG_ACT_LABELS = {
  edit: 'Edit',
  sell: /^Sell for /,
  give: 'Give',
  del: 'Remove',
} as const;

/** Triggers a secondary bag item action via the item card's "⋯" overflow menu. */
export async function bagAct(page: Page, card: Locator, act: keyof typeof BAG_ACT_LABELS, mouse = false): Promise<void> {
  await rowMore(page, card, BAG_ACT_LABELS[act], mouse);
}

const SKILL_ACT_LABELS = {
  lvup: 'Level up',
  edit: 'Edit',
  del: 'Remove',
} as const;

/** Triggers a skill card action: inline for Use, otherwise via the card's "⋯" overflow menu. */
export async function skillAct(page: Page, card: Locator, act: 'use' | keyof typeof SKILL_ACT_LABELS, mouse = false): Promise<void> {
  const press = (loc: Locator) => (mouse ? loc.click() : loc.tap());
  if (act === 'use') {
    await press(card.locator('[data-use]'));
    return;
  }
  await rowMore(page, card, SKILL_ACT_LABELS[act], mouse);
}

/** Opens the header Roster window (`#hunter-chip` -> `.roster-ov.show .roster-win`) if not already open. */
export async function openRoster(page: Page, mouse = false): Promise<Locator> {
  const win = page.locator('.roster-ov.show .roster-win');
  if (await win.count()) {
    await expect(win).toBeVisible();
    return win;
  }
  const chip = page.locator('#hunter-chip');
  if (mouse) await chip.click(); else await chip.tap();
  await expect(win).toBeVisible();
  return win;
}

/** Closes the Roster window if open. */
export async function closeRoster(page: Page, mouse = false): Promise<void> {
  const done = page.locator('.roster-ov.show [data-roster-done]');
  if (!(await done.count())) return;
  if (mouse) await done.click(); else await done.tap();
  await expect(page.locator('.roster-ov.show')).toHaveCount(0);
}

/** Finds a hunter row in the open Roster window by hunter id (`h...`) or visible name. */
export function rosterRow(win: Locator, who: string): Locator {
  return /^h\d+$/.test(who)
    ? win.locator(`[data-plist] li[data-hunter="${who}"]`)
    : win.locator('[data-plist] li', { hasText: who });
}

/** Opens the Roster window and switches to `who` (hunter id or name). Leaves any follow-up "PLAY AS ...?" window open. */
export async function switchHunter(page: Page, who: string, mouse = false): Promise<void> {
  const press = (loc: Locator) => (mouse ? loc.click() : loc.tap());
  const win = await openRoster(page, mouse);
  const row = rosterRow(win, who);
  await expect(row).toBeVisible();
  const btn = row.locator('[data-pset]');
  if (await btn.count()) {
    await press(btn);
  } else {
    await closeRoster(page, mouse);
  }
}

/** Opens the Roster window, taps "⋯" on `who`'s row, and picks `Rename` or `Delete`. */
export async function rosterMore(page: Page, who: string, label: 'Rename' | 'Delete', mouse = false): Promise<void> {
  const win = await openRoster(page, mouse);
  const row = rosterRow(win, who);
  await expect(row).toBeVisible();
  await rowMore(page, row, label, mouse);
}
