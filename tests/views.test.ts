// Every view and panel the modules register, read from the source as the dependency map reads it (scripts/deps.ts).
// A new view or panel is checked here with no new test. Then the life of a view's part or a panel on the page.
import { expect, test } from 'bun:test';
import { buildMap } from '../scripts/deps.ts';
import { PANEL_SAID, PANEL_STATES, packPanels, panelDraw, panelDrawn, panelPlanFor } from '../src/core/panel.ts';
import type { PanelCall, PanelPlan, PanelPlans, PanelSaid, PanelState } from '../src/core/panel.ts';

const map = await buildMap();
const appJs = await Bun.file(`${import.meta.dir}/../src/app.js`).text();
const dupes = (xs: string[]): string[] => xs.filter((x, i) => xs.indexOf(x) !== i);

test('the modules register views and panels the map can read', () => {
  expect(map.views.length).toBeGreaterThan(0);
  expect(map.panels.length).toBeGreaterThan(0);
  expect(map.unresolved.filter(u => /register(View|Panel)/.test(u.what))).toEqual([]);
});

test('no two views share an id, and no two panels: the nav and the router find each by its id', () => {
  expect(dupes(map.views.map(v => v.id))).toEqual([]);
  expect(dupes(map.panels.map(p => p.id))).toEqual([]);
});

test('every panel names a view that some module registers, or it is never shown', () => {
  const ids = new Set(map.views.map(v => v.id));
  expect(map.panels.filter(p => !ids.has(p.view!)).map(p => `${p.id} -> ${p.view}`)).toEqual([]);
});

test('every module in MODULES is imported in src/app.js, and every module that registers a view or panel is in MODULES', () => {
  const modules = appJs.match(/const MODULES = \{([^}]*)\}/)![1]!.split(',').map(s => s.trim()).filter(Boolean);
  const imported = new Map([...appJs.matchAll(/^import \* as (\w+) from '\.\/([^']+)';$/gm)].map(m => [m[1]!, `src/${m[2]}`]));
  expect(modules.filter(m => !imported.has(m))).toEqual([]);
  const registered = new Set(modules.map(m => imported.get(m)));
  const registering = [...new Set([...map.views, ...map.panels].map(s => s.at.file))];
  expect(registering.filter(f => !registered.has(f))).toEqual([]);
});

// A view's main part or a panel on the page (src/core/panel.ts): its `when` is asked once a draw, and its answer and
// where the part is say which calls run. The expected table is the rule: a part is mounted once, the first time it
// shows; updated each draw it shows after; a `when` or a call that throws fails it, and a failed part runs nothing more.

/** One draw of a part at `at` whose `when` said `said`: the calls made, in order, and where the part is after. `throws` is the call that throws. */
function drawOnce(at: PanelState, said: PanelSaid, throws: PanelCall | null = null): { calls: PanelCall[]; to: PanelState; shown: boolean } {
  const calls: PanelCall[] = [];
  const to = panelDrawn(at, said, c => { calls.push(c); return c !== throws; });
  return { calls, to, shown: panelDraw(at, said).shown };
}

test('every place a part can be, against every answer of its when: the calls it makes, where it is after, and whether it shows', () => {
  const table = Object.fromEntries(PANEL_STATES.map(at => [at, Object.fromEntries(PANEL_SAID.map(said => {
    const d = drawOnce(at, said);
    return [said, `${d.calls.join('+') || 'nothing'} -> ${d.to}${d.shown ? '' : ', hidden'}`];
  }))]));
  expect(table).toEqual({
    asked: { yes: 'mount+update -> live', no: 'nothing -> asked, hidden', threw: 'nothing -> failed' },
    live: { yes: 'update -> live', no: 'nothing -> live, hidden', threw: 'nothing -> failed' },
    failed: { yes: 'nothing -> failed', no: 'nothing -> failed, hidden', threw: 'nothing -> failed' },
  });
});

test('a panel whose when throws before it ever showed is never mounted: it shows failed', () => {
  expect(drawOnce('asked', 'threw')).toEqual({ calls: [], to: 'failed', shown: true });
});

test('a part whose mount throws is not updated, and one whose update throws fails', () => {
  expect(drawOnce('asked', 'yes', 'mount')).toEqual({ calls: ['mount'], to: 'failed', shown: true });
  expect(drawOnce('live', 'yes', 'update')).toEqual({ calls: ['update'], to: 'failed', shown: true });
});

test('panelPlanFor returns null below desktop, picks desktop at 1100 to 1499 and wide at 1500+', () => {
  const plans: PanelPlans = {
    top: ['table-banner', 'ledger'],
    desktop: [['status-window', 'derived'], ['attributes', 'equipment']],
    wide: [['status-window'], ['attributes'], ['equipment']],
  };
  expect(panelPlanFor(undefined, { desktop: true, wide: true })).toBeNull();
  expect(panelPlanFor(plans, { desktop: false, wide: false })).toBeNull();
  expect(panelPlanFor(plans, { desktop: false, wide: true })).toBeNull();
  expect(panelPlanFor(plans, { desktop: true, wide: false })).toEqual({
    top: ['table-banner', 'ledger'],
    cols: [['status-window', 'derived'], ['attributes', 'equipment']],
  });
  expect(panelPlanFor(plans, { desktop: true, wide: true })).toEqual({
    top: ['table-banner', 'ledger'],
    cols: [['status-window'], ['attributes'], ['equipment']],
  });
  const desktopOnly: PanelPlans = { desktop: [['a'], ['b']] };
  expect(panelPlanFor(desktopOnly, { desktop: true, wide: true })).toEqual({ cols: [['a'], ['b']] });
});

test('packPanels packs shown panels into top and columns, omits hidden panels, avoids duplicates, and keeps unlisted ids', () => {
  const status2: PanelPlan = {
    top: ['table-banner', 'ledger'],
    cols: [
      ['status-window', 'derived', 'skills', 'inventory', 'party', 'titles', 'chronicle', 'gm-edit'],
      ['attributes', 'keystones', 'build', 'classes', 'equipment', 'loadouts'],
    ],
  };
  // Player subset: no table-banner, ledger, keystones, build, or gm-edit
  const playerIds = [
    'status-window', 'attributes', 'classes', 'derived', 'titles', 'chronicle',
    'party', 'skills', 'equipment', 'loadouts', 'inventory',
  ];
  expect(packPanels(playerIds, status2)).toEqual({
    top: [],
    cols: [
      ['status-window', 'derived', 'skills', 'inventory', 'party', 'titles', 'chronicle'],
      ['attributes', 'classes', 'equipment', 'loadouts'],
    ],
  });

  // Top alerts stay full width above columns; unlisted ids append to the last column; duplicates are ignored
  expect(packPanels(
    ['table-banner', 'status-window', 'attributes', 'extra-a', 'status-window', 'extra-b'],
    { top: ['table-banner', 'ledger'], cols: [['status-window', 'status-window'], ['attributes', 'status-window']] },
  )).toEqual({
    top: ['table-banner'],
    cols: [['status-window'], ['attributes', 'extra-a', 'extra-b']],
  });

  // With no columns planned, unlisted ids land in top
  expect(packPanels(['a', 'b'], { top: ['b'], cols: [] })).toEqual({ top: ['b', 'a'], cols: [] });
});

test('PLACE_ALIASES in src/core/places.ts maps device and data to settings tabs and src/app.js routes through places.ts', async () => {
  const { resolvePlace, parseHash } = await import('../src/core/places.ts');
  expect(resolvePlace('device')).toEqual({ view: 'settings', tab: 'display' });
  expect(resolvePlace('data')).toEqual({ view: 'settings', tab: 'backup' });
  expect(parseHash('#/device')).toEqual({ view: 'settings', tab: 'display', part: null, aliased: true });
  expect(parseHash('#/data')).toEqual({ view: 'settings', tab: 'backup', part: null, aliased: true });
  expect(appJs).toMatch(/open\(placeId,\s*opts\)\s*\{[\s\S]*?resolvePlace\(placeId/);
  expect(appJs).toMatch(/go\(id\)\s*\{[\s\S]*?resolvePlace\(id/);
  expect(appJs).toMatch(/function route\(\)\s*\{[\s\S]*?parseHash\(location\.hash\)[\s\S]*?history\.replaceState\(/);
  expect(map.views.some(v => v.id === 'settings')).toBe(true);
  expect(map.views.some(v => v.id === 'device' || v.id === 'data')).toBe(false);
});

test('per-tab PanelPlans pack each Status sub-tab with no empty columns at desktop and wide', () => {
  const plans: Record<string, PanelPlans> = {
    live: { top: ['table-banner', 'ledger'], desktop: [['status-window'], ['derived']] },
    gear: {
      top: ['table-banner'],
      desktop: [['equipment', 'loadouts'], ['inventory']],
    },
    skills: {
      top: ['table-banner'],
      desktop: [['skills']],
    },
    build: {
      top: ['table-banner'],
      desktop: [['attributes', 'keystones', 'build', 'classes'], ['titles', 'chronicle', 'party', 'gm-edit']],
      wide: [['attributes', 'keystones', 'build'], ['classes', 'titles'], ['chronicle', 'party', 'gm-edit']],
    },
  };
  const liveDesk = packPanels(['table-banner', 'status-window', 'derived'], panelPlanFor(plans.live, { desktop: true, wide: false })!);
  expect(liveDesk).toEqual({ top: ['table-banner'], cols: [['status-window'], ['derived']] });
  const liveWide = packPanels(['status-window', 'derived'], panelPlanFor(plans.live, { desktop: true, wide: true })!);
  expect(liveWide).toEqual({ top: [], cols: [['status-window'], ['derived']] });
  const gearWide = packPanels(['equipment', 'loadouts', 'inventory'], panelPlanFor(plans.gear, { desktop: true, wide: true })!);
  expect(gearWide).toEqual({ top: [], cols: [['equipment', 'loadouts'], ['inventory']] });
  const skillsDesk = packPanels(['table-banner', 'skills'], panelPlanFor(plans.skills, { desktop: true, wide: false })!);
  expect(skillsDesk).toEqual({ top: ['table-banner'], cols: [['skills']] });
  const buildDesk = packPanels(['attributes', 'classes', 'titles', 'chronicle', 'party'], panelPlanFor(plans.build, { desktop: true, wide: false })!);
  expect(buildDesk).toEqual({ top: [], cols: [['attributes', 'classes'], ['titles', 'chronicle', 'party']] });
});
