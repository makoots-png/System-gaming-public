// Place registry (src/core/places.ts): one label and one address (#/view[/tab][/part]) for every screen,
// sub-tab, titled panel, and addressable fold; role-aware nav lists; legacy aliases; non-#/ hashes ignored.
import { describe, expect, test } from 'bun:test';
import {
  MORE_GROUPS,
  PLACE_ALIASES,
  PLACES,
  TAB_ALIASES,
  VIEW_IDS,
  addressOf,
  barCovers,
  barPlaces,
  defaultViewFor,
  deskWorkspaceActive,
  deskWorkspaces,
  drawerPlaces,
  moreGroupsFor,
  navGlyph,
  packDefaultView,
  parseHash,
  placeById,
  placeIcon,
  placeLabel,
  resolvePlace,
  tabAliasOf,
  tabsOfView,
} from '../src/core/places.ts';

describe('place registry data integrity', () => {
  test('every place has a unique id, non-empty label, and valid target view', () => {
    const ids = PLACES.map(p => p.id);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    const viewSet = new Set<string>(VIEW_IDS);
    for (const p of PLACES) {
      expect(p.label.trim().length, `${p.id} has a label`).toBeGreaterThan(0);
      expect(viewSet.has(p.target.view), `${p.id} targets a known view`).toBe(true);
      expect(p.shows.length, `${p.id} declares where it shows`).toBeGreaterThan(0);
    }
  });

  test('every registered view id has exactly one isView row with a unique label and an icon', () => {
    const viewRows = PLACES.filter(p => p.isView);
    expect(viewRows.map(p => p.id).sort()).toEqual([...VIEW_IDS].sort());
    const labels = viewRows.map(p => p.label);
    expect(labels.filter((l, i) => labels.indexOf(l) !== i)).toEqual([]);
    for (const v of viewRows) {
      expect(v.icon && v.icon.length > 0, `${v.id} has an icon`).toBe(true);
    }
  });

  test('every alias in PLACE_ALIASES resolves to a registered place', () => {
    for (const [alias, targetId] of Object.entries(PLACE_ALIASES)) {
      const p = placeById(alias);
      expect(p, `alias ${alias} -> ${targetId}`).not.toBeNull();
      expect(p!.id).toBe(targetId);
    }
  });
});

describe('Neon labels and nav lists', () => {
  test('uses Neon vocabulary across views, More groups, and Shop/Shop stock', () => {
    expect(placeLabel('status')).toBe('Sheet');
    expect(placeLabel('gm', 'gm')).toBe('Table');
    expect(placeLabel('combat')).toBe('Fight');
    expect(placeLabel('prep', 'gm')).toBe('Prep');
    expect(placeLabel('shop', 'player')).toBe('Shop');
    expect(placeLabel('shop', 'gm')).toBe('Shop stock');
    expect(placeLabel('backup')).toBe('Backup and restore');
    expect(MORE_GROUPS.map(g => g.label)).toEqual(['Prep', 'Play', 'Reference', 'This phone']);
  });

  test('phone bottom bar draws Sheet/Fight/Quests/Dice for players and Table/Fight/Quests/Dice for GMs', () => {
    expect(barPlaces('player').map(p => [p.id, placeLabel(p.id, 'player')])).toEqual([
      ['status', 'Sheet'],
      ['combat', 'Fight'],
      ['quests', 'Quests'],
      ['dice', 'Dice'],
    ]);
    expect(barPlaces('gm').map(p => [p.id, placeLabel(p.id, 'gm')])).toEqual([
      ['gm', 'Table'],
      ['combat', 'Fight'],
      ['quests', 'Quests'],
      ['dice', 'Dice'],
    ]);
    const quests = placeById('quests')!;
    expect(barCovers(quests, 'quests')).toBe(true);
    expect(barCovers(quests, 'gates')).toBe(true);
    expect(barCovers(quests, 'combat')).toBe(false);
  });

  test('desktop workspaces draw labels, targets, sub-bars, and active state from the registry', () => {
    const gmWs = deskWorkspaces('gm');
    expect(gmWs.map(w => [w.id, w.label])).toEqual([
      ['gm', 'Table'],
      ['combat', 'Fight'],
      ['quests', 'Quests'],
      ['prep', 'Prep'],
      ['status', 'Sheet'],
    ]);
    expect(gmWs.find(w => w.id === 'prep')!.sub).toEqual([
      { id: 'prep', label: 'Overview' },
      { id: 'workshop', label: 'Workshop' },
      { id: 'house-rules', label: 'House rules' },
      { id: 'bestiary', label: 'Bestiary' },
    ]);

    const plWs = deskWorkspaces('player');
    expect(plWs.map(w => [w.id, w.label])).toEqual([
      ['status', 'Sheet'],
      ['combat', 'Fight'],
      ['quests', 'Quests'],
      ['rules', 'Reference'],
      ['shop', 'Shop'],
    ]);
    expect(plWs.find(w => w.id === 'rules')!.sub).toEqual([
      { id: 'rules', label: 'Rules' },
      { id: 'bestiary', label: 'Bestiary' },
      { id: 'keystones', label: 'Keystones' },
      { id: 'shadows', label: 'Shadows' },
    ]);
    expect(addressOf(plWs.find(w => w.id === 'shop')!.target)).toBe('#/status/gear/shop');

    // Place-specific Shop workspace wins over Sheet when on part 'shop'
    const sheetW = plWs.find(w => w.id === 'status')!;
    const shopW = plWs.find(w => w.id === 'shop')!;
    expect(deskWorkspaceActive(plWs, sheetW, 'status', null)).toBe(true);
    expect(deskWorkspaceActive(plWs, shopW, 'status', null)).toBe(false);
    expect(deskWorkspaceActive(plWs, sheetW, 'status', 'shop')).toBe(false);
    expect(deskWorkspaceActive(plWs, shopW, 'status', 'shop')).toBe(true);
    // Room leaves the top bar (no top-bar tab active on room)
    expect(gmWs.some(w => deskWorkspaceActive(gmWs, w, 'room', null))).toBe(false);
    expect(plWs.some(w => deskWorkspaceActive(plWs, w, 'room', null))).toBe(false);
  });

  test('More groups put Prep first for phone GMs, give GMs Keystones, omit Room/Gates/Dice, and prune desktop duplicates', () => {
    const gmPhone = moreGroupsFor('gm', false);
    expect(gmPhone.map(g => g.title)).toEqual(['Prep', 'Play', 'Reference', 'This phone']);
    expect(gmPhone.find(g => g.id === 'prep')!.places.map(p => p.id)).toEqual(['prep', 'workshop', 'house-rules', 'shop', 'bestiary']);
    expect(gmPhone.find(g => g.id === 'play')!.places.map(p => p.id)).toEqual(['status', 'journal', 'shadows']);
    expect(gmPhone.find(g => g.id === 'reference')!.places.map(p => p.id)).toEqual(['rules', 'keystones']);
    expect(gmPhone.find(g => g.id === 'phone')!.places.map(p => p.id)).toEqual(['settings', 'backup']);

    const gmDesk = moreGroupsFor('gm', true);
    expect(gmDesk.map(g => g.title)).toEqual(['Prep', 'Play', 'Reference', 'This phone']);
    expect(gmDesk.find(g => g.id === 'prep')!.places.map(p => p.id)).toEqual(['shop']);
    expect(gmDesk.find(g => g.id === 'play')!.places.map(p => p.id)).toEqual(['shadows']);
    expect(gmDesk.find(g => g.id === 'reference')!.places.map(p => p.id)).toEqual(['keystones']);
    expect(gmDesk.find(g => g.id === 'phone')!.places.map(p => p.id)).toEqual(['settings', 'backup']);

    const playerPhone = moreGroupsFor('player', false);
    expect(playerPhone.map(g => g.title)).toEqual(['Play', 'Reference', 'This phone']);
    expect(playerPhone.find(g => g.id === 'play')!.places.map(p => p.id)).toEqual(['shop', 'journal', 'shadows']);
    expect(playerPhone.find(g => g.id === 'reference')!.places.map(p => p.id)).toEqual(['rules', 'bestiary', 'keystones']);
    expect(playerPhone.find(g => g.id === 'phone')!.places.map(p => p.id)).toEqual(['settings', 'backup']);

    const playerDesk = moreGroupsFor('player', true);
    expect(playerDesk.map(g => g.title)).toEqual(['This phone']);
    expect(playerDesk.find(g => g.id === 'phone')!.places.map(p => p.id)).toEqual(['settings', 'backup']);
  });

  test('navGlyph appends \\uFE0E to emoji-prone glyphs and leaves plain glyphs untouched', () => {
    expect(navGlyph('⚔')).toBe('⚔\uFE0E');
    expect(navGlyph('⚒')).toBe('⚒\uFE0E');
    expect(navGlyph('☠')).toBe('☠\uFE0E');
    expect(navGlyph('⚙')).toBe('⚙\uFE0E');
    expect(navGlyph('⌨')).toBe('⌨\uFE0E');
    expect(navGlyph('◈')).toBe('◈');
    expect(placeIcon('combat')).toBe('⚔\uFE0E');
    expect(placeIcon('quests')).toBe('✦');
  });

  test('drawerPlaces and default views come from PLACES', () => {
    expect(drawerPlaces()).toEqual({
      dice: { route: 'dice', label: 'Open Dice tab' },
      rules: { route: 'rules', label: 'Full screen' },
      journal: { route: 'journal', label: 'Full screen' },
    });
    expect(defaultViewFor('gm')).toBe('gm');
    expect(defaultViewFor('player')).toBe('status');
    expect(packDefaultView('gm')).toBe('workshop');
    expect(packDefaultView('player')).toBe('status');
  });
});

describe('hash addresses and aliases', () => {
  test('ignores empty hashes and non-#/ hashes (invite links, #pack= links, anchors)', () => {
    expect(parseHash('')).toBeNull();
    expect(parseHash('#')).toBeNull();
    expect(parseHash('#pack=HS1.eJxLTEpOSU0.12345678')).toBeNull();
    expect(parseHash('#room=ABCDEF')).toBeNull();
    expect(parseHash('#main')).toBeNull();
  });

  test('parses #/view, #/view/tab, #/view/part, and #/view/tab/part and round-trips through addressOf', () => {
    expect(parseHash('#/status')).toEqual({ view: 'status', tab: null, part: null, aliased: false });
    expect(parseHash('#/status/gear')).toEqual({ view: 'status', tab: 'gear', part: null, aliased: false });
    expect(parseHash('#/status/gear/shop')).toEqual({ view: 'status', tab: 'gear', part: 'shop', aliased: false });
    expect(parseHash('#/status/skills')).toEqual({ view: 'status', tab: 'skills', part: null, aliased: false });
    expect(parseHash('#/prep')).toEqual({ view: 'prep', tab: null, part: null, aliased: false });
    expect(parseHash('#/prep/stories')).toEqual({ view: 'prep', tab: null, part: 'stories', aliased: false });
    expect(parseHash('#/rules/cheat')).toEqual({ view: 'rules', tab: null, part: 'cheat', aliased: false });
    expect(parseHash('#/house-rules/damage')).toEqual({ view: 'house-rules', tab: null, part: 'damage', aliased: false });
    expect(parseHash('#/workshop/monster')).toEqual({ view: 'workshop', tab: 'monster', part: null, aliased: false });
    expect(parseHash('#/room/backup')).toEqual({ view: 'room', tab: null, part: 'backup', aliased: false });

    expect(addressOf({ view: 'status' })).toBe('#/status');
    expect(addressOf({ view: 'status', tab: 'gear' })).toBe('#/status/gear');
    expect(addressOf({ view: 'status', tab: 'gear', part: 'shop' })).toBe('#/status/gear/shop');
    expect(addressOf({ view: 'rules', part: 'cheat' })).toBe('#/rules/cheat');

    for (const p of PLACES) {
      const addr = addressOf(p.target);
      const parsed = parseHash(addr);
      expect(parsed, `${p.id} -> ${addr}`).not.toBeNull();
      expect(parsed!.view).toBe(p.target.view);
      expect(parsed!.tab).toBe(p.target.tab ?? null);
      expect(parsed!.part).toBe(p.target.part ?? null);
    }
  });

  test('resolves legacy route, tab, and GM section aliases and degrades gracefully on unknown extra segments', () => {
    expect(parseHash('#/device')).toEqual({ view: 'settings', tab: 'display', part: null, aliased: true });
    expect(parseHash('#/data')).toEqual({ view: 'settings', tab: 'backup', part: null, aliased: true });
    expect(parseHash('#/overview')).toEqual({ view: 'prep', tab: null, part: null, aliased: true });
    expect(parseHash('#/gm/live')).toEqual({ view: 'gm', tab: null, part: null, aliased: true });
    expect(parseHash('#/gm/prep')).toEqual({ view: 'prep', tab: null, part: null, aliased: true });
    expect(parseHash('#/gm/prep/stories')).toEqual({ view: 'prep', tab: null, part: 'stories', aliased: true });
    expect(parseHash('#/gm/stories')).toEqual({ view: 'prep', tab: null, part: 'stories', aliased: true });
    expect(parseHash('#/gm/rules')).toEqual({ view: 'house-rules', tab: null, part: null, aliased: true });
    expect(parseHash('#/gm/prep/rules')).toEqual({ view: 'house-rules', tab: null, part: null, aliased: true });
    expect(parseHash('#/gm/prep/cheat')).toEqual({ view: 'rules', tab: null, part: 'cheat', aliased: true });
    expect(parseHash('#/status/gear/skills')).toEqual({ view: 'status', tab: 'skills', part: null, aliased: true });
    expect(parseHash('#/shop')).toEqual({ view: 'status', tab: 'gear', part: 'shop', aliased: true });
    expect(parseHash('#/roster')).toEqual({ view: 'status', tab: 'build', part: null, aliased: true });
    expect(parseHash('#/party')).toEqual({ view: 'status', tab: 'build', part: null, aliased: true });
    expect(parseHash('#/status/unknown-tab')).toEqual({ view: 'status', tab: null, part: null, aliased: false });
    expect(TAB_ALIASES['gm:prep']).toBe('prep');
    expect(tabAliasOf('gm', 'prep')).toBe('prep');
    expect(tabAliasOf('gm', 'live')).toBe('gm');
    expect(tabAliasOf('status', 'gear')).toBeNull();
  });

  test('resolvePlace handles aliases, role-aware shop, and explicit part overrides', () => {
    expect(resolvePlace('device')).toEqual({ view: 'settings', tab: 'display' });
    expect(resolvePlace('data')).toEqual({ view: 'settings', tab: 'backup' });
    expect(resolvePlace('gm:prep', 'gm')).toEqual({ view: 'prep' });
    expect(resolvePlace('overview', 'gm')).toEqual({ view: 'prep' });
    expect(resolvePlace('gm:rules', 'gm')).toEqual({ view: 'house-rules' });
    expect(resolvePlace('gm:cheat', 'gm')).toEqual({ view: 'rules', part: 'cheat' });
    expect(resolvePlace('stories', 'gm')).toEqual({ view: 'prep', part: 'stories' });
    expect(resolvePlace('tables', 'gm')).toEqual({ view: 'prep', part: 'tables' });
    expect(resolvePlace('shop', 'player')).toEqual({ view: 'status', tab: 'gear', part: 'shop' });
    expect(resolvePlace('shop', 'gm')).toEqual({ view: 'status', tab: 'gear', part: 'shop', action: 'shop-editor' });
    expect(resolvePlace('roster', 'player')).toEqual({ view: 'status', tab: 'build', action: 'roster' });
    expect(resolvePlace('roster', 'gm')).toEqual({ view: 'status', tab: 'build', action: 'roster' });
    expect(resolvePlace('party', 'player')).toEqual({ view: 'status', tab: 'build', action: 'roster' });
    expect(resolvePlace('status:party', 'gm')).toEqual({ view: 'status', tab: 'build', action: 'roster' });
    expect(resolvePlace('hunters', 'player')).toEqual({ view: 'status', tab: 'build', action: 'roster' });
    expect(resolvePlace('rules', 'gm', 'damage')).toEqual({ view: 'rules', part: 'damage' });
    expect(resolvePlace('house-rules', 'gm', 'damage')).toEqual({ view: 'house-rules', part: 'damage' });
    expect(resolvePlace('room:backup', 'gm')).toEqual({ view: 'room', part: 'backup' });
    expect(resolvePlace('no-such-place')).toBeNull();
  });

  test('tabsOfView exposes declared tabs in order', () => {
    expect(tabsOfView('status').map(t => t.id)).toEqual(['live', 'gear', 'skills', 'build']);
    expect(tabsOfView('gm')).toEqual([]);
    expect(tabsOfView('prep')).toEqual([]);
    expect(tabsOfView('settings').map(t => t.id)).toEqual(['general', 'display', 'sound', 'backup']);
    expect(tabsOfView('workshop').length).toBe(10);
    expect(tabsOfView('combat')).toEqual([]);
  });
});
