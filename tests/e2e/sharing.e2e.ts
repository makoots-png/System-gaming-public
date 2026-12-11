// Sharing custom content (src/core/pack.ts, src/edge/pack-code.ts, the Data view and the Workshop): a code or a file
// made on one phone, read on another, merged with Add or Replace.
import { PACK_CAP, PACK_TABLE_WORDS } from '../../src/core/pack.ts';
import { test, expect, setupGoblinDenGM, createRoom, onboardPlayer, go, workshopTab, answerWindow, save, addLibraryItem, gateAct, type Page } from './helpers.ts';

const FROSTBITE = { label: 'Frostbite', desc: 'Cold eats at you.', ops: [{ op: 'damage', type: 'arcane', amount: { kind: 'number', value: 3 } }] };
/** Frostbite for 2 rounds: a round is 1000 ticks of fight time (RULES.fight.round). */
const FROST_BOMB = {
  name: 'Frost Bomb', type: 'consumable', rar: 'rare', slot: null, dice: '', bonus: {}, value: 0, desc: '', weight: 0, armor: 0, resist: 0, target: 'other',
  effects: [{ op: 'applyStatus', key: 'frostbite', def: FROSTBITE, duration: 2000 }],
};
const ICE_SPIKE = { name: 'Ice Spike', type: 'active', level: 1, label: null, desc: 'A shard of ice.', ability: null };
const ICE_WARDEN = {
  name: 'Ice Warden', rank: 'C', type: '', archetype: 'brute', kind: 'normal', tweak: {}, abilities: [], notes: [], xp: 250, extractable: true, desc: '',
  statuses: [{ key: 'frostbite', rounds: null }], loot: { gold: 0, items: [] },
};
const WOLF_HUNT = { name: 'Wolf hunt', rewards: { xp: 100 } };

const win = (page: Page, title: string) => page.locator('.sys-overlay.show', { hasText: title });
const workshop = (page: Page, kind: string) => page.locator(`#view-workshop [data-ws="${kind}"]`);
/** What the library and the monsters hold, by name (a status by its label), and the status keys. */
const content = (page: Page) => page.evaluate(() => {
  const s = hunterApp.store.get();
  return {
    statuses: Object.keys(s.library.statuses), labels: Object.values(s.library.statuses).map((d: any) => d.label),
    items: Object.values(s.library.items).map((i: any) => i.name), skills: s.library.skills.map((k: any) => k.name),
    rewards: s.library.rewards.map((b: any) => b.name), monsters: s.monsters.map((m: any) => m.name),
  };
});
type Content = Awaited<ReturnType<typeof content>>;
/** What a merge appended to each list (a merge adds at the end; the starter campaign may have made monsters for its gates). */
const added = (before: Content, after: Content): Content =>
  Object.fromEntries(Object.entries(after).map(([k, v]) => [k, v.slice(before[k as keyof Content].length)])) as Content;
const ALL_FIVE = { statuses: ['frostbite'], labels: ['Frostbite'], items: ['Frost Bomb'], skills: ['Ice Spike'], rewards: ['Wolf hunt'], monsters: ['Ice Warden'] };

/** A GM's phone with one custom status, item, skill, enemy and reward bundle and nothing else custom (setup through the store; no gates, so no gate made a monster). */
async function gmWithContent(device: (label: string) => Promise<{ page: Page }>, label = 'gm'): Promise<Page> {
  const { page } = await device(label);
  await setupGoblinDenGM(page);
  await page.evaluate(([st, sk, mo, rb]) => hunterApp.store.update((d: any) => {
    d.library.statuses.frostbite = st;
    d.library.skills.push({ ...sk, id: 's900' });
    d.gates = []; d.monsters = [{ ...mo, id: 'm900' }]; d.library.rewards.push({ ...rb, id: 'rb900' });
  }, 'test-setup'), [FROSTBITE, ICE_SPIKE, ICE_WARDEN, WOLF_HUNT] as const);
  await addLibraryItem(page, FROST_BOMB);
  return page;
}
/** A second phone: a GM with the starter campaign and no custom content. */
async function freshGM(device: (label: string) => Promise<{ page: Page }>, label = 'other'): Promise<Page> {
  const { page } = await device(label);
  await setupGoblinDenGM(page);
  return page;
}

/** Workshop, Share, `what`, Show a code: answers the code the window shows. */
async function codeFor(page: Page, what: string | RegExp): Promise<string> {
  await go(page, 'workshop');
  await page.locator('#view-workshop [data-share-all]').tap();
  await answerWindow(page, 'Share custom content', typeof what === 'string' ? what : undefined);
  await answerWindow(page, 'Share as', 'Show a code');
  return readCodeWindow(page);
}
async function readCodeWindow(page: Page): Promise<string> {
  const box = win(page, 'Share code').locator('[data-pack-code]');
  await expect(box).toHaveValue(/^HS1\./);
  const code = await box.inputValue();
  await answerWindow(page, 'Share code', 'Close');
  return code;
}
/** Workshop Import (or Settings Import custom content for a player), paste `code`, wait for preview or Read code. */
async function paste(page: Page, code: string, o: { asPlayer?: boolean; raw?: boolean } = {}) {
  if (o.asPlayer) {
    await go(page, 'data');
    await page.locator('#view-settings [data-import-pack]').tap();
  } else {
    await go(page, 'workshop');
    await page.locator('#view-workshop [data-import-pack]').tap();
  }
  const w = win(page, 'Import custom content');
  await expect(w).toBeVisible();
  await w.locator('[data-imp-code]').fill(code);
  if (o.raw) await w.locator('[data-imp-read]').tap();
  else await expect(w.locator('[data-imp-preview]')).toBeVisible();
}
async function previewLines(page: Page): Promise<string[]> {
  const w = win(page, 'Import custom content');
  await expect(w).toBeVisible();
  return w.locator('.sys-lines li').allInnerTexts();
}

test('a GM copies the code for everything; on a second phone it shows what it holds, Add brings all five to the Workshop, and the item\'s card there says what its status does', async ({ device }) => {
  const gm = await gmWithContent(device);
  let code = '';
  await test.step('the GM copies the code for everything', async () => {
    await gm.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await go(gm, 'workshop');
    await gm.locator('#view-workshop [data-share-all]').tap();
    await answerWindow(gm, 'Share custom content', 'Everything (5)');
    await answerWindow(gm, 'Share as', 'Show a code');
    const w = win(gm, 'Share code');
    await expect(w).toContainText('This code contains 1 status, 1 item, 1 skill, 1 monster and 1 bundle.');
    await w.locator('[data-pack-copy]').tap();
    await expect(w.locator('[data-pack-copy]')).toHaveText('Copied');
    code = await gm.evaluate(() => navigator.clipboard.readText());
    expect(code).toBe(await w.locator('[data-pack-code]').inputValue());
    expect(code).toMatch(/^HS1\.[A-Za-z0-9_-]+\.[0-9a-f]{8}$/);
    await answerWindow(gm, 'Share code', 'Close');
  });

  const other = await freshGM(device);
  const before = await content(other);
  await test.step('the second phone pastes it and sees one of each kind', async () => {
    await paste(other, code);
    expect(await previewLines(other)).toEqual(['Statuses: 1', 'Items: 1', 'Skills: 1', 'Monsters: 1', 'Bundles: 1']);
    await answerWindow(other, 'Import custom content', 'Add');
    expect(await other.evaluate(() => hunterApp.store.backups()[0].reason)).toBe('pre-import');
  });

  await test.step('its Workshop lists all five', async () => {
    await workshopTab(other, 'status');
    await expect(workshop(other, 'status').locator('.ws-list li', { hasText: 'Frostbite' })).toHaveCount(1);
    await workshopTab(other, 'item');
    await expect(workshop(other, 'item').locator('li', { hasText: 'Frost Bomb' })).toHaveCount(1);
    await workshopTab(other, 'skill');
    await expect(workshop(other, 'skill').locator('li', { hasText: 'Ice Spike' })).toHaveCount(1);
    await workshopTab(other, 'monster');
    await expect(workshop(other, 'monster').locator('li', { hasText: 'Ice Warden' })).toContainText('C-rank normal brute');
    await workshopTab(other, 'bundle');
    await expect(workshop(other, 'bundle').locator('li', { hasText: 'Wolf hunt' })).toContainText('+100 XP');
    expect(added(before, await content(other))).toEqual(ALL_FIVE);
  });

  await test.step('the Frost Bomb\'s row says it applies the Frostbite it came with: 3 arcane damage a round for 2 rounds', async () => {
    await workshopTab(other, 'item');
    await expect(workshop(other, 'item').locator('li', { hasText: 'Frost Bomb' })).toContainText('Applies Frostbite (2 rounds): 3 arcane damage a round');
  });
});

test('pasting the same code again with Add makes "… 2" copies, and with Replace makes none', async ({ device }) => {
  const gm = await gmWithContent(device);
  const code = await codeFor(gm, 'Everything (5)');
  await test.step('Add: each of the five arrives again numbered, and the copied item applies the copied status', async () => {
    await paste(gm, code);
    await answerWindow(gm, 'Import custom content', 'Add');
    expect(await content(gm)).toEqual({
      statuses: ['frostbite', 'frostbite-2'], labels: ['Frostbite', 'Frostbite 2'], items: ['Frost Bomb', 'Frost Bomb 2'], skills: ['Ice Spike', 'Ice Spike 2'],
      rewards: ['Wolf hunt', 'Wolf hunt 2'], monsters: ['Ice Warden', 'Ice Warden 2'],
    });
    const s = await save(gm);
    expect((Object.values(s.library.items)[1] as any).effects).toMatchObject([{ op: 'applyStatus', key: 'frostbite-2', duration: 2000 }]);
    expect(s.monsters[1].statuses).toEqual([{ key: 'frostbite-2', rounds: null }]);
  });
  await test.step('Replace: nothing new arrives', async () => {
    const before = await content(gm);
    await paste(gm, code);
    await answerWindow(gm, 'Import custom content', 'Replace');
    expect(await content(gm)).toEqual(before);
  });
});

test('a code with one damaged character is refused with a message, and nothing changes', async ({ device }) => {
  const gm = await gmWithContent(device);
  const code = await codeFor(gm, 'Everything (5)');
  const at = Math.floor(code.length / 2), bad = code.slice(0, at) + (code[at] === 'A' ? 'B' : 'A') + code.slice(at + 1);
  const before = JSON.stringify((await save(gm)).library), backups = await gm.evaluate(() => hunterApp.store.backups().length);
  await paste(gm, bad, { raw: true });
  const w = win(gm, 'Import custom content');
  await expect(w.locator('[data-imp-err]')).toContainText('This code is damaged or cut short. Copy the whole code again.');
  await expect(w.locator('[data-imp-code]')).toHaveValue(bad);
  await expect(w.locator('.sys-actions button', { hasText: 'Add alongside existing' })).toBeDisabled();
  await answerWindow(gm, 'Import custom content', 'Cancel');
  expect(JSON.stringify((await save(gm)).library)).toBe(before);
  expect(await gm.evaluate(() => hunterApp.store.backups().length)).toBe(backups);
});

test('one item shared from the Workshop arrives alone with the status it applies', async ({ device }) => {
  const gm = await gmWithContent(device);
  await workshopTab(gm, 'item');
  await workshop(gm, 'item').locator('li', { hasText: 'Frost Bomb' }).locator('[data-act="more"]').tap();
  await gm.locator('.sys-overlay.show', { hasText: 'Frost Bomb' }).locator('.sys-actions button', { hasText: 'Share' }).tap();
  await expect(win(gm, 'Share code')).toContainText('This code contains 1 status and 1 item.');
  const code = await readCodeWindow(gm);

  const other = await freshGM(device);
  const before = await content(other);
  await paste(other, code);
  expect(await previewLines(other)).toEqual(['Statuses: 1', 'Items: 1']);
  await answerWindow(other, 'Import custom content', 'Add');
  expect(added(before, await content(other))).toEqual({ statuses: ['frostbite'], labels: ['Frostbite'], items: ['Frost Bomb'], skills: [], rewards: [], monsters: [] });
});

test('a library file saved from the Workshop imports through the Data view\'s file picker the same way', async ({ device }) => {
  const gm = await gmWithContent(device);
  await go(gm, 'workshop');
  await gm.locator('#view-workshop [data-share-all]').tap();
  await answerWindow(gm, 'Share custom content', 'Everything (5)');
  const download = gm.waitForEvent('download');
  await answerWindow(gm, 'Share as', 'Save a file');
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^hunter-library-\d{4}-\d{2}-\d{2}\.json$/);
  const path = (await file.path()) ?? '';

  const other = await freshGM(device);
  const before = await content(other);
  await go(other, 'data');
  await other.locator('#view-settings [data-import]').setInputFiles(path);
  expect(await previewLines(other)).toEqual(['Statuses: 1', 'Items: 1', 'Skills: 1', 'Monsters: 1', 'Bundles: 1']);
  await answerWindow(other, 'Import custom content', 'Add');
  expect(added(before, await content(other))).toEqual(ALL_FIVE);
});

test('adding the hunters of a campaign file also offers its custom content, and Add brings it', async ({ device }) => {
  const gm = await gmWithContent(device);
  await go(gm, 'data');
  const download = gm.waitForEvent('download');
  await gm.locator('#view-settings [data-export]').tap();
  const path = (await (await download).path()) ?? '';

  const other = await freshGM(device);
  const hunters = (await save(other)).hunters.length, before = await content(other);
  await go(other, 'data');
  await other.locator('#view-settings [data-import]').setInputFiles(path);
  await expect(win(other, 'Import preview')).toContainText('Custom content: 1 status, 1 item, 1 skill, 1 monster and 1 bundle');
  await answerWindow(other, 'Import preview', 'Add hunters to party');
  const offer = win(other, 'Bring its custom content too?');
  await expect(offer.locator('.sys-lines li')).toHaveText(['Statuses: 1', 'Items: 1', 'Skills: 1', 'Monsters: 1', 'Bundles: 1']);
  await answerWindow(other, 'Bring its custom content too?', 'Add');
  expect(added(before, await content(other))).toEqual(ALL_FIVE);
  expect((await save(other)).hunters.length).toBeGreaterThan(hunters);
});

test('a GM with a feat of their own and a story shares everything: the list names Feats and Stories, and Add on a second phone brings both', async ({ device }) => {
  const gm = await freshGM(device, 'gm-story');
  await gm.evaluate(() => hunterApp.store.update((d: any) => {
    d.library.feats['frost-ward'] = { name: 'Frost Ward', window: 'COLD HANDS', desc: 'Ten wolves defeated.', show: { at: 'start' }, rule: { on: 'kill', where: [], reach: 10 }, rewards: { xp: 50 } };
    d.library.stories.push({ id: 'st900', name: 'The wager', chapters: [{ words: { title: 'The house offers a bet', line: 'Win a solo run of your rank.' }, rewards: { points: -1 } }] });
  }, 'test-setup'));

  const code = await test.step('Share custom content lists Feats (1) and Stories (1); Everything makes a code', async () => {
    await go(gm, 'workshop');
    await gm.locator('#view-workshop [data-share-all]').tap();
    const list = win(gm, 'Share custom content');
    for (const label of ['Feats (1)', 'Stories (1)']) await expect(list.locator('.sys-actions button', { hasText: label })).toHaveCount(1);
    await answerWindow(gm, 'Share custom content');
    await answerWindow(gm, 'Share as', 'Show a code');
    return readCodeWindow(gm);
  });

  await test.step('the second phone sees a feat and a story in the code, and Add brings them', async () => {
    const other = await freshGM(device, 'other-story');
    await paste(other, code);
    expect(await previewLines(other)).toEqual(expect.arrayContaining(['Feats: 1', 'Stories: 1']));
    await answerWindow(other, 'Import custom content', 'Add');
    const lib = await other.evaluate(() => { const l = hunterApp.store.get().library; return { feats: Object.keys(l.feats), stories: l.stories.map((s: any) => [s.name, s.chapters[0].words.title, s.chapters[0].rewards.points]) }; });
    expect(lib).toEqual({ feats: ['frost-ward'], stories: [['The wager', 'THE HOUSE OFFERS A BET', -1]] });
  });
});

test('Settings Custom content points GMs to the Workshop and names NPCs and ready gates alongside the empty share toast', async ({ device }) => {
  const gm = await freshGM(device, 'gm-empty-share');
  await gm.evaluate(() => hunterApp.store.update((d: any) => { d.monsters = []; d.gates = []; }, 'test-setup'));
  await go(gm, 'data');
  await expect(gm.locator('#view-settings [data-io-share]')).toContainText('Share or import custom statuses, items, skills, monsters, NPCs, bundles, maps, feats, stories, ready gates, and table settings in the Workshop.');
  await expect(gm.locator('#view-settings [data-share]')).toHaveCount(0);
  await expect(gm.locator('#view-settings [data-paste]')).toHaveCount(0);
  await gm.locator('#view-settings [data-open-workshop]').tap();
  await expect(gm).toHaveURL(/#\/workshop$/);
  await expect(gm.locator('#back-bar [data-back-lbl]')).toHaveText('Back to Settings');
  await gm.locator('#view-workshop [data-share-all]').tap();
  await expect(gm.locator('#toasts')).toContainText('Nothing to share yet. Create custom content (a status, item, skill, monster, NPC, bundle, map, feat, story, or ready gate) in the Workshop first.');
});

test('a GM saves a custom gate as a ready gate, shares its HS1 code with its monster, NPC, and map, and a second phone starts its fight', async ({ device }) => {
  const gm = await freshGM(device, 'gm-gate-pack');
  await gm.evaluate(() => {
    hunterApp.store.update((d: any) => {
      d.gates = [];
      d.monsters = [{
        id: 'm910', name: 'Rift Stalker', rank: 'C', type: 'Beast', archetype: 'skirmisher', kind: 'normal',
        tweak: {}, abilities: [], notes: [], xp: 220, extractable: true, desc: '', statuses: [], loot: { gold: 0, items: [] },
      }];
      d.library.maps = [{
        id: 'mp910', name: 'Ash Crossing', w: 10, h: 8, tiles: '.'.repeat(80), zones: [],
        starts: { party: [{ x: 1, y: 3 }, { x: 1, y: 4 }], foe: [{ x: 8, y: 3 }, { x: 8, y: 4 }] }, sight: 10, fog: false,
      }];
      d.library.npcs = [{
        id: 'npc_910', name: 'Scout Rin', rank: 'C', archetype: 'skirmisher', tier: 'normal', tweak: {},
        defaultSide: 'party', skill: 3, abilities: [], statuses: [], notes: '',
      }];
      d.gates = [{
        id: 'g910', name: 'Ash Crossing Raid', rank: 'C', type: 'red', status: 'raiding',
        createdDay: 1, breakDay: 4, xpPaid: 100, fought: ['h1'], bossFell: false, classOffer: false,
        monsters: [{ monsterId: 'm910', count: 2 }], bossId: null,
        npcs: [{ npcId: 'npc_910', count: 1, side: 'party' }],
        mapId: 'mp910', notes: 'Hold the east bridge.', solo: false,
        preset: { at: 'none' }, difficulty: { gate: { at: 'set', level: 6 }, boss: { at: 'follows' } },
      }];
    }, 'test-setup');
  });

  await go(gm, 'gates');
  const card = gm.locator('#view-gates .gate[data-id="g910"]');
  await gateAct(gm, card, 'save-ready');
  await answerWindow(gm, 'Save as ready gate', 'Save ready gate');

  const fold = gm.locator('#view-gates #gt-tpls');
  await expect(fold.locator('summary')).toContainText('Ready gates (11)');
  await fold.locator('summary').tap();
  const savedCard = fold.locator('[data-tpl-custom="true"]', { hasText: 'Ash Crossing Raid' });
  await expect(savedCard).toBeVisible();
  await savedCard.locator('[data-act="tpl-share"]').tap();
  await expect(win(gm, 'Share code')).toContainText('1 monster, 1 NPC, 1 map and 1 ready gate');
  const code = await readCodeWindow(gm);

  const other = await freshGM(device, 'other-gate-pack');
  await paste(other, code);
  expect(await previewLines(other)).toEqual(['Monsters: 1', 'NPCs: 1', 'Maps: 1', 'Ready gates: 1']);
  await answerWindow(other, 'Import custom content', 'Add');

  await workshopTab(other, 'gate');
  await expect(workshop(other, 'gate').locator('li', { hasText: 'Ash Crossing Raid' })).toContainText('Ash Crossing');

  await go(other, 'gates');
  const otherFold = other.locator('#view-gates #gt-tpls');
  await expect(otherFold.locator('summary')).toContainText('Ready gates (11)');
  await otherFold.locator('summary').tap();
  const importedCard = otherFold.locator('[data-tpl-custom="true"]', { hasText: 'Ash Crossing Raid' });
  await expect(importedCard).toContainText('Rift Stalker');
  await expect(importedCard).toContainText('Scout Rin');
  await importedCard.locator('[data-act="tpl-start"]').tap();
  await expect(other.locator('#view-combat')).toBeVisible();
  const fightInfo = await other.evaluate(() => {
    const f = hunterApp.store.get().fight;
    return { phase: f?.phase, names: (f?.rows || []).map((r: any) => r.name) };
  });
  expect(fightInfo.phase).toBe('running');
  expect(fightInfo.names.some((n: string) => n.startsWith('Rift Stalker'))).toBe(true);
  expect(fightInfo.names).toContain('Scout Rin');
});

test('Library full window gives trimmed ready gates their own sentence beside skipped entries', async ({ device }) => {
  const gm = await freshGM(device, 'gm-trimmed-src');
  await gm.evaluate(() => {
    hunterApp.store.update((d: any) => {
      d.gates = [];
      d.monsters = [{
        id: 'm920', name: 'Ash Fang', rank: 'C', type: 'Beast', archetype: 'brute', kind: 'normal',
        tweak: {}, abilities: [], notes: [], xp: 200, extractable: true, desc: '', statuses: [], loot: { gold: 0, items: [] },
      }];
      d.library.gates = [{
        id: 'gt920', name: 'Ash Fang Lair', rank: 'C', type: 'normal', mapId: null,
        monsters: [{ monsterId: 'm920', count: 2 }], bossId: null, npcs: [],
        difficulty: { gate: { at: 'default' }, boss: { at: 'follows' } }, solo: false, notes: '', preset: { at: 'none' },
      }];
    }, 'test-setup');
  });
  await go(gm, 'gates');
  const fold = gm.locator('#view-gates #gt-tpls');
  await fold.locator('summary').tap();
  await fold.locator('[data-tpl-custom="true"]', { hasText: 'Ash Fang Lair' }).locator('[data-act="tpl-share"]').tap();
  const code = await readCodeWindow(gm);

  const fullPhone = await freshGM(device, 'gm-trimmed-full');
  await fullPhone.evaluate(cap => {
    hunterApp.store.update((d: any) => {
      d.monsters = Array.from({ length: cap }, (_, i) => ({
        id: `m${1000 + i}`, name: `Filler ${i + 1}`, rank: 'E', type: 'Beast', archetype: 'brute', kind: 'normal',
        tweak: {}, abilities: [], notes: [], xp: 40, extractable: false, desc: '', statuses: [], loot: { gold: 0, items: [] },
      }));
    }, 'test-setup');
  }, PACK_CAP.monsters);

  await paste(fullPhone, code);
  await answerWindow(fullPhone, 'Import custom content', 'Add');
  const fullWin = win(fullPhone, 'Some did not fit');
  await expect(fullWin).toBeVisible();
  await expect(fullWin.locator('.n-body p')).toHaveCount(2);
  await expect(fullWin.locator('.n-body p').nth(0)).toHaveText('Your library was full, so the skipped entries below were not imported.');
  await expect(fullWin.locator('.n-body p').nth(1)).toHaveText('The ready gates listed below were imported without links to full lists. Delete some entries in the Workshop and import again.');
  await expect(fullWin.locator('.sys-lines')).toContainText(`Monsters: 1 skipped (library limit is ${PACK_CAP.monsters})`);
  await expect(fullWin.locator('.sys-lines')).toContainText('Ready gate "Ash Fang Lair": imported without linked monsters, NPCs, or map because their lists were full');
  await answerWindow(fullPhone, 'Some did not fit', 'Close');
});

test('Workshop Import accepts a pasted code or a pack file in one window with live preview', async ({ device }) => {
  const gm = await gmWithContent(device, 'gm-ws-imp-src');
  const code = await codeFor(gm, 'Everything (5)');
  await go(gm, 'workshop');
  await gm.locator('#view-workshop [data-share-all]').tap();
  await answerWindow(gm, 'Share custom content', 'Everything (5)');
  const dl = gm.waitForEvent('download');
  await answerWindow(gm, 'Share as', 'Save a file');
  const filePath = (await (await dl).path()) ?? '';

  const other = await freshGM(device, 'gm-ws-imp-dst');
  const before = await content(other);
  await go(other, 'workshop');

  await test.step('Import sits beside Share; damaged text shows inline error and keeps Add disabled', async () => {
    await expect(other.locator('#view-workshop [data-import-pack]')).toHaveText('Import');
    await expect(other.locator('#view-workshop [data-share-all]')).toHaveText('Share');
    await other.locator('#view-workshop [data-import-pack]').tap();
    const w = win(other, 'Import custom content');
    await expect(w).toBeVisible();
    await expect(w.locator('.sys-actions button', { hasText: 'Add alongside existing' })).toBeDisabled();
    await w.locator('[data-imp-code]').fill('HS1.cutshort');
    await w.locator('[data-imp-read]').tap();
    await expect(w.locator('[data-imp-err]')).toContainText('This code is damaged or cut short. Copy the whole code again.');
    await expect(w.locator('.sys-actions button', { hasText: 'Add alongside existing' })).toBeDisabled();
  });

  await test.step('pasting a valid code reveals the live preview and enables one-tap Add', async () => {
    const w = win(other, 'Import custom content');
    await w.locator('[data-imp-code]').fill(code);
    await expect(w.locator('[data-imp-preview]')).toBeVisible();
    await expect(w.locator('[data-imp-lines] li')).toHaveText(['Statuses: 1', 'Items: 1', 'Skills: 1', 'Monsters: 1', 'Bundles: 1']);
    await expect(w.locator('.sys-actions button', { hasText: 'Add alongside existing' })).toBeEnabled();
    await answerWindow(other, 'Import custom content', 'Add alongside existing');
    expect(added(before, await content(other))).toEqual(ALL_FIVE);
  });

  await test.step('picking a pack file in the same Workshop Import window previews and imports it', async () => {
    const third = await freshGM(device, 'gm-ws-imp-file');
    const beforeFile = await content(third);
    await go(third, 'workshop');
    await third.locator('#view-workshop [data-import-pack]').tap();
    const w = win(third, 'Import custom content');
    await w.locator('[data-imp-file]').setInputFiles(filePath);
    await expect(w.locator('[data-imp-preview]')).toBeVisible();
    await expect(w.locator('[data-imp-lines] li')).toHaveText(['Statuses: 1', 'Items: 1', 'Skills: 1', 'Monsters: 1', 'Bundles: 1']);
    await answerWindow(third, 'Import custom content', 'Add alongside existing');
    expect(added(beforeFile, await content(third))).toEqual(ALL_FIVE);
  });
});

test('a #pack= share link opens the import preview on one tap, strips the hash, and handles damaged links safely', async ({ device }) => {
  const gm = await gmWithContent(device, 'gm-link-src');
  await gm.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await go(gm, 'workshop');
  await gm.locator('#view-workshop [data-share-all]').tap();
  await answerWindow(gm, 'Share custom content', 'Everything (5)');
  await answerWindow(gm, 'Share as', 'Show a code');
  const shareWin = win(gm, 'Share code');
  await expect(shareWin.locator('[data-pack-copy-link]')).toBeVisible();
  await shareWin.locator('[data-pack-copy-link]').tap();
  await expect(shareWin.locator('[data-pack-copy-link]')).toHaveText('Link copied');
  const link = await gm.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(/#pack=HS1\.[A-Za-z0-9_-]+\.[0-9a-f]{8}$/);
  await answerWindow(gm, 'Share code', 'Close');

  const friend = await freshGM(device, 'gm-link-dst');
  const before = await content(friend);
  await test.step('opening the #pack= link on a cold load lands on #/workshop with the preview open, backs up, and imports on Add', async () => {
    await friend.goto('about:blank');
    await friend.goto(link);
    const w = win(friend, 'Import custom content');
    await expect(w).toBeVisible();
    expect(await friend.evaluate(() => location.hash)).toBe('#/workshop');
    expect(await previewLines(friend)).toEqual(['Statuses: 1', 'Items: 1', 'Skills: 1', 'Monsters: 1', 'Bundles: 1']);
    await answerWindow(friend, 'Import custom content', 'Add alongside existing');
    expect(added(before, await content(friend))).toEqual(ALL_FIVE);
    expect(await friend.evaluate(() => hunterApp.store.backups()[0].reason)).toBe('pre-import');
  });

  await test.step('a phone that is not onboarded finishes setup first, then opens the pack preview automatically', async () => {
    const fresh = (await device('unboarded-link-dst')).page;
    await fresh.goto(link);
    await expect(fresh.locator('.ob-overlay')).toBeVisible();
    await expect(win(fresh, 'Import custom content')).toHaveCount(0);
    await fresh.locator('.ob-overlay [data-gm]').tap();
    await fresh.locator('.ob-overlay [data-gmoffline]').tap();
    await expect(fresh.locator('.ob-overlay')).toHaveCount(0);
    const w = win(fresh, 'Import custom content');
    await expect(w).toBeVisible();
    expect(await previewLines(fresh)).toEqual(['Statuses: 1', 'Items: 1', 'Skills: 1', 'Monsters: 1', 'Bundles: 1']);
    await answerWindow(fresh, 'Import custom content', 'Add alongside existing');
    const lib = await content(fresh);
    expect(lib.labels).toContain('Frostbite');
    expect(lib.items).toContain('Frost Bomb');
    expect(lib.skills).toContain('Ice Spike');
    expect(lib.monsters).toContain('Ice Warden');
    expect(lib.rewards).toContain('Wolf hunt');
  });

  await test.step('opening a damaged #pack= link opens the Import window with an inline error and changes nothing', async () => {
    const beforeLib = JSON.stringify((await save(friend)).library);
    await friend.evaluate(() => { location.hash = '#pack=HS1.cutshort'; });
    const w = win(friend, 'Import custom content');
    await expect(w).toBeVisible();
    await expect(w.locator('[data-imp-err]')).toContainText('This code is damaged or cut short. Copy the whole code again.');
    await expect(w.locator('[data-imp-code]')).toBeVisible();
    await answerWindow(friend, 'Import custom content', 'Cancel');
    expect(JSON.stringify((await save(friend)).library)).toBe(beforeLib);
  });
});

test('a pack past the link length limit offers Save a file instead of Copy link, and Backups prints the live backupCap', async ({ device }) => {
  const gm = await freshGM(device, 'gm-big-pack');
  await gm.evaluate(() => {
    let seed = 1337;
    const rand = (n: number) => {
      let out = '';
      for (let k = 0; k < n; k++) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; out += String.fromCharCode(65 + (seed % 26)); }
      return out;
    };
    hunterApp.store.update((d: any) => {
      d.gates = [];
      d.monsters = Array.from({ length: 40 }, (_, i) => ({
        id: `m95${i}`, name: `Rift Behemoth ${i + 1} ${rand(8)}`, rank: 'B', type: 'Beast',
        archetype: 'brute', kind: 'normal', tweak: {}, abilities: [], notes: [rand(80)],
        xp: 400 + i, extractable: true, desc: rand(140),
        statuses: [], loot: { gold: 0, items: [] },
      }));
    }, 'test-setup');
  });

  await go(gm, 'workshop');
  await gm.locator('#view-workshop [data-share-all]').tap();
  await answerWindow(gm, 'Share custom content', 'Everything');
  await answerWindow(gm, 'Share as', 'Show a code');
  const w = win(gm, 'Share code');
  await expect(w).toContainText('link limit');
  await expect(w.locator('[data-pack-copy-link]')).toHaveCount(0);
  await expect(w.locator('[data-pack-save-file]')).toBeVisible();
  const dl = gm.waitForEvent('download');
  await w.locator('[data-pack-save-file]').tap();
  const file = await dl;
  expect(file.suggestedFilename()).toMatch(/^hunter-library-\d{4}-\d{2}-\d{2}\.json$/);
  await answerWindow(gm, 'Share code', 'Close');

  await test.step('Settings > Save & Backup prints the live backupCap instead of hardcoded 8', async () => {
    await go(gm, 'data');
    const note = gm.locator('#view-settings [data-backup-cap-note]');
    await expect(note).toContainText('The newest 8 backups are kept.');
    await gm.evaluate(() => hunterApp.store.update((d: any) => { d.rulesOverrides = { ...(d.rulesOverrides || {}), backupCap: 12 }; }, 'test-setup'));
    await expect(note).toContainText('The newest 12 backups are kept.');
    await gm.evaluate(() => hunterApp.store.update((d: any) => { d.rulesOverrides = { ...(d.rulesOverrides || {}), backupCap: 1 }; }, 'test-setup'));
    await expect(note).toContainText('The newest backup is kept.');
  });
});

test('Table pack: house rules, shop stock, and roll tables export with checkboxes and import opt-in with View changes and backup', async ({ device }) => {
  const gm = await gmWithContent(device, 'gm-table-src');
  await gm.evaluate(() => {
    hunterApp.store.update((d: any) => {
      const customId = Object.keys(d.library.items)[0];
      d.rulesOverrides = {
        xpPerLevel: 50,
        pointsPerLevel: 4,
        backupCap: 15,
        gateNames: ['Glass Spire', 'Ashen Vault'],
        gmTables: { urgent: ['Hold the breach | Keep the line | 250'] },
      };
      d.shop = ['b:dagger', customId];
    }, 'test-setup');
  });

  let code = '';
  await test.step('GM ticks all three export options and generates a table pack code', async () => {
    await go(gm, 'workshop');
    await gm.locator('#view-workshop [data-share-all]').tap();
    const shareWin = win(gm, 'Share custom content');
    await expect(shareWin.locator('[data-share-table="rules"]')).not.toBeChecked();
    await expect(shareWin.locator('[data-share-table="shop"]')).not.toBeChecked();
    await expect(shareWin.locator('[data-share-table="tables"]')).not.toBeChecked();
    await shareWin.locator('[data-share-table="rules"]').check();
    await shareWin.locator('[data-share-table="shop"]').check();
    await shareWin.locator('[data-share-table="tables"]').check();
    await answerWindow(gm, 'Share custom content', 'Everything (5)');
    await answerWindow(gm, 'Share as', 'Show a code');
    const codeWin = win(gm, 'Share code');
    await expect(codeWin).toContainText('house rules');
    await expect(codeWin).toContainText('shop stock');
    await expect(codeWin).toContainText('roll tables');
    code = await readCodeWindow(gm);
  });

  const other = await freshGM(device, 'gm-table-dst');
  await other.evaluate(() => {
    hunterApp.store.update((d: any) => {
      d.rulesOverrides = {
        gateParty: 6,
        backupCap: 12,
        gmTables: { whisper: ['Old whisper.'] },
      };
      d.shop = ['b:dagger'];
    }, 'test-setup');
  });

  await test.step('import options start unchecked, View changes expands the rule diff, and leaving them unchecked leaves table settings untouched', async () => {
    await paste(other, code);
    const w = win(other, 'Import custom content');
    await expect(w).toBeVisible();
    await expect(w.locator('[data-imp-room-warn]')).toHaveCount(0);
    await expect(w.locator('[data-imp-table-row="rules"]')).toContainText(PACK_TABLE_WORDS.importRules(2));
    await expect(w.locator('[data-imp-table-row="shop"]')).toContainText(PACK_TABLE_WORDS.importShop(2));
    await expect(w.locator('[data-imp-table-row="tables"]')).toContainText(PACK_TABLE_WORDS.importTables);
    await expect(w.locator('[data-imp-table-opt="rules"]')).not.toBeChecked();
    await expect(w.locator('[data-imp-table-opt="shop"]')).not.toBeChecked();
    await expect(w.locator('[data-imp-table-opt="tables"]')).not.toBeChecked();

    await w.locator('[data-imp-rules-diff] summary').tap();
    await expect(w.locator('[data-imp-rules-diff]')).toContainText('XP per level');
    await expect(w.locator('[data-imp-rules-diff]')).toContainText('Ability points per level');

    await answerWindow(other, 'Import custom content', 'Add alongside existing');
    const afterKeep = await save(other);
    expect(afterKeep.rulesOverrides.gateParty).toBe(6);
    expect(afterKeep.rulesOverrides.xpPerLevel).toBeUndefined();
    expect(afterKeep.shop).toEqual(['b:dagger']);
    expect(afterKeep.rulesOverrides.gmTables).toEqual({ whisper: ['Old whisper.'] });
  });

  await test.step('checking all three replaces rules whole (preserving phone backupCap), rekeys custom shop stock, replaces roll tables, and saves a backup', async () => {
    await paste(other, code);
    const w = win(other, 'Import custom content');
    await w.locator('[data-imp-table-opt="rules"]').check();
    await w.locator('[data-imp-table-opt="shop"]').check();
    await w.locator('[data-imp-table-opt="tables"]').check();
    await answerWindow(other, 'Import custom content', 'Replace matching entries');

    const after = await save(other);
    expect(after.rulesOverrides.xpPerLevel).toBe(50);
    expect(after.rulesOverrides.pointsPerLevel).toBe(4);
    expect(after.rulesOverrides.gateParty).toBeUndefined();
    expect(after.rulesOverrides.backupCap).toBe(12);
    expect(after.rulesOverrides.gateNames).toEqual(['Glass Spire', 'Ashen Vault']);
    expect(after.rulesOverrides.gmTables).toEqual({ urgent: ['Hold the breach | Keep the line | 250'] });
    const frostId = Object.entries(after.library.items).find(([, def]: any) => def.name === 'Frost Bomb')?.[0];
    expect(frostId).toBeTruthy();
    expect(after.shop).toEqual(['b:dagger', frostId]);
    expect(await other.evaluate(() => hunterApp.store.backups()[0].reason)).toBe('pre-import');
  });
});

test('Table pack in a live room warns before apply and syncs house rules and shop stock to players right away', async ({ device }) => {
  const src = await gmWithContent(device, 'gm-room-src');
  await src.evaluate(() => {
    hunterApp.store.update((d: any) => {
      const customId = Object.keys(d.library.items)[0];
      d.rulesOverrides = { xpPerLevel: 60 };
      d.shop = ['b:dagger', customId];
    }, 'test-setup');
  });
  await go(src, 'workshop');
  await src.locator('#view-workshop [data-share-all]').tap();
  const shareWin = win(src, 'Share custom content');
  await shareWin.locator('[data-share-table="rules"]').check();
  await shareWin.locator('[data-share-table="shop"]').check();
  await answerWindow(src, 'Share custom content', PACK_TABLE_WORDS.exportOnlyBtn);
  await answerWindow(src, 'Share as', 'Show a code');
  const code = await readCodeWindow(src);

  const gm = await freshGM(device, 'gm-room-live');
  const roomCode = await createRoom(gm);
  const { page: player } = await device('player-room-live');
  await onboardPlayer(player, 'Sera', roomCode);

  await paste(gm, code);
  const w = win(gm, 'Import custom content');
  await expect(w.locator('[data-imp-room-warn]')).toHaveText(PACK_TABLE_WORDS.roomWarning);
  await w.locator('[data-imp-table-opt="rules"]').check();
  await w.locator('[data-imp-table-opt="shop"]').check();
  await answerWindow(gm, 'Import custom content', 'Add alongside existing');

  await expect.poll(() => player.evaluate(() => hunterApp.rules().xpPerLevel)).toBe(60);
  await expect.poll(() => player.evaluate(() => hunterApp.api.sync.catalogShop()?.length ?? 0)).toBe(2);
  const playerShop = await player.evaluate(() => hunterApp.api.sync.catalogShop());
  expect(playerShop?.[0]).toBe('b:dagger');

  await test.step('on a seated player phone, table options are never offered while library entries still import', async () => {
    await paste(player, code, { asPlayer: true });
    const pw = win(player, 'Import custom content');
    await expect(pw).toBeVisible();
    await expect(pw.locator('[data-imp-table-opt]')).toHaveCount(0);
    await expect(pw.locator('[data-imp-room-warn]')).toHaveCount(0);
    expect(await previewLines(player)).toEqual(['Statuses: 1', 'Items: 1']);
    await answerWindow(player, 'Import custom content', 'Add alongside existing');
    const pSave = await save(player);
    expect(Object.keys(pSave.library.statuses)).toContain('frostbite');
    expect(pSave.rulesOverrides.xpPerLevel).toBeUndefined();
    expect(pSave.shop).toBeNull();
  });
});

test('Workshop Import focuses the window without raising a keyboard, supports table-only packs, and toasts on a dropped #pack= link when read-only', async ({ device }) => {
  const src = await freshGM(device, 'gm-table-only-src');
  await src.evaluate(() => {
    hunterApp.store.update((d: any) => {
      d.gates = [];
      d.monsters = [];
      d.rulesOverrides = { xpPerLevel: 75 };
    }, 'test-setup');
  });
  await go(src, 'workshop');
  await src.locator('#view-workshop [data-share-all]').tap();
  const shareWin = win(src, 'Share custom content');
  await expect(shareWin.locator('[data-share-table="rules"]')).toBeChecked();
  await answerWindow(src, 'Share custom content', PACK_TABLE_WORDS.exportOnlyBtn);
  await answerWindow(src, 'Share as', 'Show a code');
  const code = await readCodeWindow(src);

  const dst = await freshGM(device, 'gm-table-only-dst');
  await go(dst, 'workshop');
  await dst.locator('#view-workshop [data-import-pack]').tap();
  const w = win(dst, 'Import custom content');
  await expect(w).toBeVisible();
  // focus: 'window' keeps initial focus on the dialog window rather than raising the phone keyboard on the textarea
  const activeTag = await dst.evaluate(() => ({
    isWin: document.activeElement?.classList.contains('sys-window') ?? false,
    tag: document.activeElement?.tagName ?? '',
  }));
  expect(activeTag.isWin).toBe(true);
  expect(activeTag.tag).not.toBe('TEXTAREA');

  await w.locator('[data-imp-code]').fill(code);
  await expect(w.locator('[data-imp-table-row="rules"]')).toContainText(PACK_TABLE_WORDS.importRules(1));
  const importBtn = w.locator('.sys-actions button.primary');
  await expect(importBtn).toHaveText(PACK_TABLE_WORDS.importSelected);
  await expect(importBtn).toBeDisabled();
  await w.locator('[data-imp-table-opt="rules"]').check();
  await expect(importBtn).toBeEnabled();
  await importBtn.tap();
  await expect(w).toHaveCount(0);
  expect((await save(dst)).rulesOverrides.xpPerLevel).toBe(75);

  await test.step('a preloaded table-only pack focuses the window instead of the disabled Import selected button', async () => {
    await dst.evaluate(c => { location.hash = `#pack=${c}`; }, code);
    const pw = win(dst, 'Import custom content');
    await expect(pw).toBeVisible();
    await expect(pw.locator('.sys-actions button.primary')).toBeDisabled();
    const preFocus = await dst.evaluate(() => document.activeElement?.classList.contains('sys-window') ?? false);
    expect(preFocus).toBe(true);
    await answerWindow(dst, 'Import custom content', 'Cancel');
  });

  await test.step('read-only tab strips a #pack= link and shows a short warning toast instead of opening the preview', async () => {
    await go(dst, 'data');
    await dst.evaluate(() => {
      Object.defineProperty(hunterApp.store, 'readOnly', { value: true, configurable: true });
      location.hash = '#pack=HS1.cutshort';
    });
    await expect(dst.locator('#toasts')).toContainText('This tab is read-only, so the pack link was not opened.');
    expect(await dst.evaluate(() => location.hash)).toBe('#/settings');
    await expect(win(dst, 'Import custom content')).toHaveCount(0);
  });
});
