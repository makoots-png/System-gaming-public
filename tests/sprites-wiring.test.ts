// sprites-wiring.test.ts: unit tests for sprite map wiring Unit 4 (identity, resolution, figure-sheet geometry,
// clip table, fight-parse/fight-doc round-trip, and map-view scene/topMargin/platesOf).
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildApp } from '../scripts/build.ts';
import { PNG_REPO_ROOT, SERVED_SPRITE_NOTICE_PATHS, decodePngRgba as decodePngDisk } from '../scripts/sprite-png.ts';
import { handler } from '../server.ts';
import { abilityId, combatantId } from '../src/core/combat/ability-types.ts';
import type { Ability } from '../src/core/combat/ability-types.ts';
import { fightDoc, fightWire } from '../src/core/combat/fight-doc.ts';
import { parseFight } from '../src/core/combat/fight-parse.ts';
import { reduce } from '../src/core/combat/fight.ts';
import {
  DEFAULT_MAP_TOP_MARGIN,
  EVERYTHING,
  TOKEN_LABEL_BASE,
  TOKEN_LIFT_Z,
  docBodies,
  fightBodies,
  freshUseCues,
  freshUses,
  mapScene,
  platesOf,
  saidOfDoc,
  saidOfFight,
  tokenDepth,
  topMarginOf,
} from '../src/core/combat/map-view.ts';
import { statusKey } from '../src/core/combat/effect-ops.ts';
import { needs } from '../src/core/combat/resolve.ts';
import { ATTACK_ID } from '../src/core/registry/abilities.ts';
import { DEFAULT_HUNTER_FIGURE, hunterFigure, monsterFigure, rowFigure } from '../src/core/combat/row-figure.ts';
import { hunterRow, monsterRows, npcRows, shadowRow } from '../src/core/combat/rows.ts';
import { openGrid, place, tiles } from '../src/core/combat/space.ts';
import { cost, tick } from '../src/core/combat/timeline.ts';
import { NO_TWEAK } from '../src/core/hunter/derive.ts';
import { newHunter, parseSheetHunter } from '../src/core/hunter/hunter.ts';
import { untouched } from '../src/core/untouched.ts';
import { withBadge, withFigure } from '../src/core/hunter/identity.ts';
import { fightId, parseDeviceId, parseSheetKey, saveId } from '../src/core/ids.ts';
import { DOCS, DOC_MAX } from '../src/core/protocol.ts';
import { seedMonsters, statBlock } from '../src/core/registry/monsters.ts';
import {
  ENEMY_FIGURE_LABELS,
  FIGURE_CHEVRON_ABOVE_HEAD,
  FIGURE_CONTACT_CAP_MS,
  FIGURE_FEET_Y,
  FIGURE_HITSTOP_MS,
  FIGURE_LABELS,
  FIGURE_SHEETS,
  FIGURE_THUMB_SIZE,
  FIGURE_TILE,
  FIGURE_TOP_PAD,
  HUNTER_FIGURE_LABELS,
  clipForAbility,
  figureCanRecolor,
  figureFitsFootprint,
  figureSheetById,
  figureSheetOf,
  figureThumbOffset,
  figuresForFootprint,
  isEnemyFigureId,
  isHunterFigureId,
  isSpritePngId,
  resolveFigureClip,
} from '../src/core/registry/sprites/figure-sheet.ts';
import { PNG_CLASS_DEFAULTS, PNG_ENEMY_IDS, PNG_HUNTER_WARDROBE, PNG_SPRITE_BY_ID } from '../src/core/registry/sprites/figures.ts';
import { MONSTER_FIGURE_COLORS, isFigureColor, isMonsterFigureColor, recolorPngRgba } from '../src/core/registry/sprites/palettes.ts';
import { HUNTER_LOOK_PRESETS, randomHunterLook, randomMonsterLook } from '../src/core/registry/sprites/presets.ts';
import { isIconKey } from '../src/core/registry/icons.ts';
import { HUNTER_COLORS, RULES } from '../src/core/rules.ts';
import { newSave, parseSaveValue } from '../src/core/save.ts';
import {
  SPRITE_NOTICE_PATHS,
  SPRITE_RETRY_BASE_MS,
  SPRITE_RETRY_MAX_MS,
  STRIP_CACHE_MAX,
  clearSpriteCache,
  isSpriteFailed,
  loadSpriteStrip,
  peekSpriteStrip,
  spriteCacheSize,
  stripKey,
  type SpriteEnv,
} from '../src/edge/sprites.ts';
import { idlePhaseMs } from '../src/views/figure.ts';
import { frameKeyframes } from '../src/views/motion.ts';

const DEV = parseDeviceId('d-unit4')!;
const NOW = new Date('2026-12-05T12:00:00Z');
const ENV = { now: NOW, newDeviceId: () => DEV, newDeviceToken: () => 't'.repeat(24) };
const SEEDS_LIST = seedMonsters(RULES);
const seedBySlug = (slug: string) => SEEDS_LIST.find(m => m.id === `seed:${slug}`)!;
const PICK_COLOR = HUNTER_COLORS[0]!;

describe('Unit 4: hunter figure identity and save/sheet repair', () => {
  test('newHunter defaults figure to blank, withFigure sets it cleanly, and repair drops unknown ids', () => {
    const h = newHunter(RULES);
    expect(h.figure).toBe('');

    const picked = withFigure(withBadge(h, 'sword', PICK_COLOR), 'hunter-necromancer');
    expect(picked.figure).toBe('hunter-necromancer');
    expect(picked.emblem).toBe('sword');
    expect(picked.color).toBe(PICK_COLOR);

    // Old save lacking `figure` repairs cleanly to ''.
    const oldSave = newSave(DEV);
    const legacyHunter = { ...newHunter(RULES) } as Record<string, unknown>;
    delete legacyHunter.figure;
    const repairedOld = parseSaveValue({ ...oldSave, hunters: [legacyHunter] }, ENV);
    expect(repairedOld.kind).toBe('save');
    if (repairedOld.kind !== 'save') return;
    expect(repairedOld.save.hunters[0]!.figure).toBe('');

    // Unknown or enemy figure ids repair to ''; valid wardrobe id survives.
    const badSave = parseSaveValue(
      {
        ...oldSave,
        hunters: [
          { ...newHunter(RULES), id: saveId('h', 1), figure: 'enemy-igris' },
          { ...newHunter(RULES), id: saveId('h', 2), figure: 'not-a-figure' },
          { ...newHunter(RULES), id: saveId('h', 3), figure: 'hunter-huntsman' },
        ],
      },
      ENV,
    );
    expect(badSave.kind).toBe('save');
    if (badSave.kind !== 'save') return;
    expect(badSave.save.hunters.map(x => x.figure)).toEqual(['', '', 'hunter-huntsman']);

    // Remote pushed hunter sheet repairs unknown figure to '' and preserves valid figure.
    expect(parseSheetHunter({ ...newHunter(RULES), figure: 'hunter-adept' })?.figure).toBe('hunter-adept');
    expect(parseSheetHunter({ ...newHunter(RULES), figure: 'bogus' })?.figure).toBe('');
  });

  test('hunterFigure resolves explicit pick, earned class, built-in label, unclassed default, and custom label default', () => {
    const base = newHunter(RULES);
    // Unclassed -> hunter-assassin
    expect(hunterFigure(base)).toBe(DEFAULT_HUNTER_FIGURE);
    expect(DEFAULT_HUNTER_FIGURE).toBe('hunter-assassin');

    // Earned built-in class -> PNG_CLASS_DEFAULTS
    const earnedMage = {
      ...base,
      job: 'Necromancer',
      jobDone: 'Necromancer',
      classes: { Necromancer: { unlockedAt: NOW.toISOString(), nodes: [] } },
    };
    expect(hunterFigure(earnedMage)).toBe(PNG_CLASS_DEFAULTS.Necromancer);

    // Pre-chain built-in starter label -> PNG_CLASS_DEFAULTS
    expect(hunterFigure({ ...base, job: 'Fighter', jobDone: null, classes: {} })).toBe(PNG_CLASS_DEFAULTS.Fighter);
    expect(hunterFigure({ ...base, job: 'Healer', jobDone: null, classes: {} })).toBe(PNG_CLASS_DEFAULTS.Healer);

    // Custom GM job label outside the 36 built-in classes -> hunter-assassin
    expect(hunterFigure({ ...base, job: 'Lantern Bearer', jobDone: null, classes: {} })).toBe('hunter-assassin');

    // Explicit pick overrides class default
    expect(hunterFigure(withFigure(earnedMage, 'hunter-shocktrooper'))).toBe('hunter-shocktrooper');
  });
});

describe('Unit 4: monster and row figure resolution + footprint guard', () => {
  test('monsterFigure maps seeded slugs, preserves seeded icon-only monsters, respects GM icon picks, and falls back by type', () => {
    // Seeded monsters with locked horror figures (both with seed: id and after parseMonster strips id)
    expect(monsterFigure(seedBySlug('igris'))).toBe('enemy-igris');
    const { id: _igrisId, ...igrisNoId } = seedBySlug('igris');
    expect(monsterFigure(igrisNoId)).toBe('enemy-igris');
    expect(monsterFigure(seedBySlug('demon-knight'))).toBe('enemy-demon-knight');
    expect(monsterFigure(seedBySlug('usher'))).toBe('enemy-flayed-ghost');
    expect(monsterFigure(seedBySlug('beru'))).toBe('enemy-beru');
    expect(monsterFigure(seedBySlug('sump-troll'))).toBe('enemy-giant');
    expect(monsterFigure(seedBySlug('kamish'))).toBe('enemy-kamish');

    // Newly wired A1 original E-rank monster figures (Tunnel Rat + goblin family)
    expect(monsterFigure(seedBySlug('tunnel-rat'))).toBe('enemy-tunnel-rat');
    expect(monsterFigure(seedBySlug('goblin'))).toBe('enemy-goblin');
    expect(monsterFigure(seedBySlug('goblin-shaman'))).toBe('enemy-gob-shaman');
    expect(monsterFigure(seedBySlug('brine-goblin-scrapper'))).toBe('enemy-brine-gob');
    expect(monsterFigure(seedBySlug('harpoon-skirmisher'))).toBe('enemy-gob-harpoon');
    expect(monsterFigure(seedBySlug('packing-brute'))).toBe('enemy-pack-brute');
    expect(monsterFigure(seedBySlug('bone-shaman'))).toBe('enemy-bone-shaman');
    expect(monsterFigure(seedBySlug('ledger-goblin-chief'))).toBe('enemy-gob-chief');

    // Newly wired A2 original E-rank monster figures (insects, undead, Ash Wisp)
    expect(monsterFigure(seedBySlug('giant-centipede'))).toBe('enemy-centipede');
    expect(monsterFigure(seedBySlug('mire-stalker'))).toBe('enemy-mire-stalk');
    expect(monsterFigure(seedBySlug('chitin-ravager'))).toBe('enemy-chitin-rav');
    expect(monsterFigure(seedBySlug('broodmother-centipede'))).toBe('enemy-broodmother');
    expect(monsterFigure(seedBySlug('hollow-thrall'))).toBe('enemy-thrall');
    expect(monsterFigure(seedBySlug('rustbone-sentinel'))).toBe('enemy-rustbone');
    expect(monsterFigure(seedBySlug('crypt-warden'))).toBe('enemy-crypt-ward');
    expect(monsterFigure(seedBySlug('ash-wisp'))).toBe('enemy-ash-wisp');

    // Newly wired A3 original D- and C-rank monster figures
    expect(monsterFigure(seedBySlug('steel-fanged-lycan'))).toBe('enemy-lycan');
    expect(monsterFigure(seedBySlug('hobgoblin'))).toBe('enemy-hobgoblin');
    expect(monsterFigure(seedBySlug('lizardman'))).toBe('enemy-lizardman');
    expect(monsterFigure(seedBySlug('kasaka'))).toBe('enemy-kasaka');
    expect(monsterFigure(seedBySlug('stone-golem'))).toBe('enemy-golem');
    expect(monsterFigure(seedBySlug('ice-elf'))).toBe('enemy-ice-elf');
    expect(monsterFigure(seedBySlug('high-orc'))).toBe('enemy-high-orc');
    expect(monsterFigure(seedBySlug('cerberus'))).toBe('enemy-cerberus');

    // Newly wired A4 original B-, A-, and S-rank monster figures (zero 'icon' seeds remain)
    expect(monsterFigure(seedBySlug('red-gate-ice-bear'))).toBe('enemy-ice-bear');
    expect(monsterFigure(seedBySlug('vulcan'))).toBe('enemy-vulcan');
    const { id: _vulcanId, ...vulcanNoId } = seedBySlug('vulcan');
    expect(monsterFigure(vulcanNoId)).toBe('enemy-vulcan');
    expect(monsterFigure(seedBySlug('ant-soldier'))).toBe('enemy-ant-soldier');
    expect(monsterFigure(seedBySlug('ant-royal-guard'))).toBe('enemy-ant-guard');
    expect(monsterFigure(seedBySlug('ashen-drake'))).toBe('enemy-ashen-drake');
    expect(monsterFigure(seedBySlug('baran'))).toBe('enemy-baran');
    expect(monsterFigure(seedBySlug('angel-of-the-last-trumpet'))).toBe('enemy-last-angel');
    expect(monsterFigure(seedBySlug('zaratan-the-island-that-wakes'))).toBe('enemy-zaratan');

    // Newly wired A5 original monster figures (eliminating all shared seed figures)
    expect(monsterFigure(seedBySlug('gate-troll'))).toBe('enemy-gate-troll');
    expect(monsterFigure(seedBySlug('giant'))).toBe('enemy-vault-giant');
    expect(monsterFigure(seedBySlug('goblin-chief'))).toBe('enemy-empty-chief');
    expect(monsterFigure(seedBySlug('head-usher'))).toBe('enemy-head-usher');
    expect(monsterFigure(seedBySlug('the-fourth-rider'))).toBe('enemy-fourth-rider');

    // Every bestiary seed resolves to a PNG figure (none fall back to an icon disc; D10 allows variant seeds to share figures)
    for (const seed of SEEDS_LIST) {
      const fig = monsterFigure(seed);
      expect(fig, `seed ${seed.id} must resolve to a PNG figure`).not.toBeNull();
    }

    // Custom monster without GM icon falls back to PNG_TYPE_TABLE
    expect(monsterFigure({ name: 'Crypt Reaver', type: 'Undead' })).toBe('enemy-igris');
    expect(monsterFigure({ name: 'Abyss Stalker', type: 'Demon' })).toBe('enemy-demon-knight');
    expect(monsterFigure({ name: 'Hollow Shade', type: 'Spirit' })).toBe('enemy-nightgaunt');
    expect(monsterFigure({ name: 'Blight Husk', type: 'Insect' })).toBe('enemy-beru');
    expect(monsterFigure({ name: 'Void Eye', type: 'Aberration' })).toBe('enemy-flayed-ghost');
    expect(monsterFigure({ name: 'Cave Wolf', type: 'Beast' })).toBeNull();

    // Custom monster with GM-picked icon keeps its disc
    expect(monsterFigure({ name: 'Crypt Reaver', type: 'Undead', icon: 'skull' })).toBeNull();
  });

  test('rowFigure resolves large figures from row.foot, resolves NPC figures, refuses mismatched footprints, and returns null for shadows, summons, disc NPCs, and missing sheets', () => {
    const h = withFigure(withBadge(newHunter(RULES), 'sword', '#4dd8ff'), 'hunter-adept');
    const hRow = hunterRow(h, combatantId('c1'), RULES);
    const igrisRow = monsterRows(seedBySlug('igris'), [combatantId('c2')], RULES)[0]!;
    const sumpRow = monsterRows(seedBySlug('sump-troll'), [combatantId('c11')], RULES)[0]!;
    const trollRow = monsterRows(seedBySlug('gate-troll'), [combatantId('c8')], RULES)[0]!;
    const giantRow = monsterRows(seedBySlug('giant'), [combatantId('c3')], RULES)[0]!;
    const kamishRow = monsterRows(seedBySlug('kamish'), [combatantId('c4')], RULES)[0]!;
    const goblinRow = monsterRows(seedBySlug('goblin'), [combatantId('c5')], RULES)[0]!;
    const hobgoblinRow = monsterRows(seedBySlug('hobgoblin'), [combatantId('c9')], RULES)[0]!;
    const iceBearRow = monsterRows(seedBySlug('red-gate-ice-bear'), [combatantId('c10')], RULES)[0]!;
    const sRow = shadowRow({ id: saveId('sh', 1), name: 'Igris Shadow', rank: 'A', archetype: 'brute', grade: 'Elite', hp: 20 }, h.id, combatantId('c1'), combatantId('c6'), RULES);
    const nDiscRow = npcRows({ name: 'Captain', rank: 'B', archetype: 'brute', tier: 'elite', tweak: NO_TWEAK, defaultSide: 'party', skill: 3, abilities: [], statuses: [] }, [combatantId('c7')], RULES)[0]!;
    const nIconRow = npcRows({ name: 'Scout', rank: 'E', archetype: 'skirmisher', tier: 'normal', tweak: NO_TWEAK, defaultSide: 'party', skill: 3, abilities: [], statuses: [], figure: 'icon' }, [combatantId('c12')], RULES)[0]!;
    const nAllyRow = npcRows({ name: 'Mara Vance', rank: 'E', archetype: 'brute', tier: 'normal', tweak: NO_TWEAK, defaultSide: 'party', skill: 3, abilities: [], statuses: [], figure: 'hunter-shocktrooper' }, [combatantId('c13')], RULES)[0]!;
    const nFoeRow = npcRows({ name: 'Rival', rank: 'C', archetype: 'skirmisher', tier: 'elite', tweak: NO_TWEAK, defaultSide: 'foe', skill: 4, abilities: [], statuses: [], figure: 'enemy-goblin' }, [combatantId('c14')], RULES)[0]!;
    const nLargeBadRow = npcRows({ name: 'Giant NPC', rank: 'B', archetype: 'brute', tier: 'boss', tweak: NO_TWEAK, defaultSide: 'foe', skill: 3, abilities: [], statuses: [], figure: 'enemy-giant' }, [combatantId('c15')], RULES)[0]!;

    expect(rowFigure(hRow, h)).toEqual({ figure: 'hunter-adept', color: '#4dd8ff' });
    expect(rowFigure(hRow, null)).toBeNull();
    expect(rowFigure(igrisRow, null)).toEqual({ figure: 'enemy-igris', color: null });
    expect(rowFigure(goblinRow, null)).toEqual({ figure: 'enemy-goblin', color: null });
    expect(rowFigure(hobgoblinRow, null)).toEqual({ figure: 'enemy-hobgoblin', color: null });
    expect(rowFigure(iceBearRow, null)).toEqual({ figure: 'enemy-ice-bear', color: null });

    // Large seed rows carry their real footprint and resolve to their large figures directly from row.foot.
    expect(sumpRow.origin.kind === 'monster' && sumpRow.origin.figure).toBe('enemy-giant');
    expect(trollRow.origin.kind === 'monster' && trollRow.origin.figure).toBe('enemy-gate-troll');
    expect(giantRow.origin.kind === 'monster' && giantRow.origin.figure).toBe('enemy-vault-giant');
    expect(kamishRow.origin.kind === 'monster' && kamishRow.origin.figure).toBe('enemy-kamish');
    expect(rowFigure(sumpRow, null)).toEqual({ figure: 'enemy-giant', color: null });
    expect(rowFigure(trollRow, null)).toEqual({ figure: 'enemy-gate-troll', color: null });
    expect(rowFigure(giantRow, null)).toEqual({ figure: 'enemy-vault-giant', color: null });
    expect(rowFigure(kamishRow, null)).toEqual({ figure: 'enemy-kamish', color: null });

    // Footprint guard: a row whose footprint disagrees with the doc's footprint stays a disc (null).
    expect(rowFigure({ kind: 'monster', origin: giantRow.origin }, null)).toBeNull();
    expect(rowFigure({ kind: 'monster', origin: kamishRow.origin, foot: { w: 2, h: 2 } }, null)).toBeNull();
    expect(rowFigure({ kind: 'monster', origin: igrisRow.origin, foot: { w: 2, h: 2 } }, null)).toBeNull();

    // Shadows and summons stay discs; NPCs with a 1x1 figure resolve their sprite while absent/'icon'/non-1x1 stay discs.
    expect(rowFigure(sRow, null)).toBeNull();
    expect(rowFigure({ kind: 'summon', origin: igrisRow.origin }, null)).toBeNull();
    expect(rowFigure(nDiscRow, h)).toBeNull();
    expect(rowFigure(nIconRow, null)).toBeNull();
    expect(rowFigure(nLargeBadRow, null)).toBeNull();
    expect(nAllyRow.origin.kind === 'monster' && nAllyRow.origin.figure).toBe('hunter-shocktrooper');
    expect(rowFigure(nAllyRow, null)).toEqual({ figure: 'hunter-shocktrooper', color: null });
    expect(rowFigure(nFoeRow, null)).toEqual({ figure: 'enemy-goblin', color: null });
  });
});

describe('Unit 4: figure-sheet geometry, placement, overhang, and ability-to-clip table', () => {
  test('figureSheetOf computes uniform cell, troll 104x82 still at x=11, feet at tile y=28, and row-0 overhangs', () => {
    expect(FIGURE_TILE).toBe(40);
    expect(FIGURE_FEET_Y).toBe(28);
    expect(FIGURE_HITSTOP_MS).toBe(50);
    expect(isHunterFigureId('hunter-assassin')).toBe(true);
    expect(isEnemyFigureId('enemy-igris')).toBe(true);
    expect(isSpritePngId('hunter-adept')).toBe(true);
    expect(isSpritePngId('unknown')).toBe(false);

    // Great troll: 82x82 still (offset 0,0) + 104x82 attacks (offset -11,0) -> cell 104x82, still at x=11.
    const giant = figureSheetOf(PNG_SPRITE_BY_ID['enemy-giant']!);
    expect(giant.cellW).toBe(104);
    expect(giant.cellH).toBe(82);
    expect(giant.placements[0]).toEqual({ x: 11, y: 0, w: 82, h: 82 });
    expect(giant.anchor).toEqual({ x: 52, y: 41 });
    expect(giant.feetY).toBe(71);
    expect(giant.offset).toEqual({ left: 40 - 52, top: 40 + 28 - 71 });
    expect(giant.clips.cleave?.contactIndex).toBe(4);
    expect(giant.clips.cleave?.contactMs).toBe(25 + 80 + 75 + 70);

    // 72x72 hunter: feet at y=28 -> top = 28 - feetY.
    const assassin = FIGURE_SHEETS['hunter-assassin'];
    expect(assassin.cellW).toBe(72);
    expect(assassin.cellH).toBe(72);
    expect(assassin.offset).toEqual({ left: 20 - 36, top: 28 - 58 });
    expect(assassin.headTop).toBe(-13);
    expect(assassin.topOverhang).toBe(13);

    // Tall figures (necromancer, igris, nightgaunt) overhang past today's 20 px EDGE margin.
    expect(figureSheetById('hunter-necromancer')!.topOverhang).toBeGreaterThan(DEFAULT_MAP_TOP_MARGIN);
    expect(figureSheetById('enemy-igris')!.topOverhang).toBeGreaterThan(DEFAULT_MAP_TOP_MARGIN);
    expect(figureSheetById('enemy-nightgaunt')!.topOverhang).toBeGreaterThan(DEFAULT_MAP_TOP_MARGIN);
  });

  test('clipForAbility maps Ability.kind, shape, range, and cost.time without reading names', () => {
    const mk = (o: Partial<Ability>): Pick<Ability, 'kind' | 'shape' | 'range' | 'cost'> => ({
      kind: 'strike',
      shape: { kind: 'touch', reach: tiles(1) },
      range: tiles(1),
      cost: { fatigue: 0, mana: 0, time: cost(100), cooldown: tick(0) },
      ...o,
    });
    expect(clipForAbility(mk({ kind: 'shot', shape: { kind: 'line', width: tiles(0), pierce: false }, range: tiles(12) }), RULES)).toBe('shot');
    expect(clipForAbility(mk({ kind: 'blast', shape: { kind: 'radius', radius: tiles(2), ring: null } }), RULES)).toBe('cast');
    expect(clipForAbility(mk({ kind: 'curse' }), RULES)).toBe('cast');
    expect(clipForAbility(mk({ kind: 'support' }), RULES)).toBe('cast');
    expect(clipForAbility(mk({ kind: 'strike' }), RULES)).toBe('slash');
    expect(clipForAbility(mk({ kind: 'strike', shape: { kind: 'touch', reach: tiles(2) }, range: tiles(2) }), RULES)).toBe('thrust');
    expect(clipForAbility(mk({ kind: 'strike', cost: { fatigue: 4, mana: 0, time: cost(125), cooldown: tick(0) } }), RULES)).toBe('cleave');
    expect(clipForAbility(mk({ kind: 'strike', shape: { kind: 'radius', radius: tiles(2), ring: null } }), RULES)).toBe('cleave');
  });
});

describe('Unit 4: fight-parse, fight-doc round-trip, and map-view scene/topMargin/platesOf', () => {
  test('Origin.figure survives parseFight, old saved fights without it parse as discs, and fightDoc round-trips figure + color', () => {
    const h = withFigure(withBadge(newHunter(RULES), 'sword', PICK_COLOR), 'hunter-necromancer');
    const hRow = hunterRow(h, combatantId('c1'), RULES);
    const igrisRow = monsterRows(seedBySlug('igris'), [combatantId('c2')], RULES)[0]!;
    const giantRow = monsterRows(seedBySlug('giant'), [combatantId('c3')], RULES)[0]!;
    const customUndead = { ...statBlock(RULES, 'C', { name: 'Bone Stalker', type: 'Undead' }), id: null };
    const undeadRow = monsterRows(customUndead, [combatantId('c4')], RULES)[0]!;
    const allyNpcRow = npcRows({ name: 'Mara Vance', rank: 'E', archetype: 'brute', tier: 'normal', tweak: NO_TWEAK, defaultSide: 'party', skill: 3, abilities: [], statuses: [], figure: 'hunter-shocktrooper' }, [combatantId('c5')], RULES)[0]!;

    const added = reduce(null, { type: 'add', fightId: fightId('f1'), rows: [hRow, igrisRow, giantRow, undeadRow, allyNpcRow], openings: [] }, { rules: RULES });
    const started = reduce(added.fight!, { type: 'start', openings: [] }, { rules: RULES }).fight!;

    // parseFight round-trip preserves Origin.figure (including on NPC rows)
    const parsed = parseFight(JSON.parse(JSON.stringify(started)), RULES)!;
    expect(parsed.rows.find(r => r.id === 'c2')!.origin).toMatchObject({ figure: 'enemy-igris' });
    expect(parsed.rows.find(r => r.id === 'c3')!.origin).toMatchObject({ figure: 'enemy-vault-giant' });
    expect(parsed.rows.find(r => r.id === 'c4')!.origin).toMatchObject({ figure: 'enemy-igris' });
    expect(parsed.rows.find(r => r.id === 'c5')!.origin).toMatchObject({ figure: 'hunter-shocktrooper' });

    // Old saved fight missing Origin.figure parses cleanly and draws as disc (null)
    const legacyRaw = JSON.parse(JSON.stringify(started));
    delete legacyRaw.rows[1].origin.figure;
    const parsedLegacy = parseFight(legacyRaw, RULES)!;
    const legacyIgris = parsedLegacy.rows.find(r => r.id === 'c2')!;
    expect(legacyIgris.origin.kind === 'monster' && legacyIgris.origin.figure).toBeUndefined();
    expect(rowFigure(legacyIgris, null)).toBeNull();

    // fightDoc -> fightWire -> DOCS.fight round-trip
    const doc = fightDoc(started, RULES, {
      by: DEV,
      at: NOW.toISOString(),
      was: null,
      keyOf: () => parseSheetKey('d-unit4:h1'),
      hunterOf: b => (b.id === 'c1' ? h : null),
    })!;
    expect(doc.ended).toBe(false);
    const wire = JSON.parse(JSON.stringify(fightWire(doc)));
    expect(JSON.stringify(wire).length).toBeLessThan(DOC_MAX);
    const read = DOCS.fight(wire)!;
    expect(read.ended).toBe(false);
    if (read.ended) return;
    expect(read.rows.find(r => r.id === 'c1')).toMatchObject({ figure: 'hunter-necromancer', figureColor: PICK_COLOR });
    expect(read.rows.find(r => r.id === 'c2')).toMatchObject({ figure: 'enemy-igris', figureColor: null });
    // 2x2 giant carries both its footprint and its 2x2 figure across the fight doc wire
    expect(read.rows.find(r => r.id === 'c3')).toMatchObject({ foot: { w: 2, h: 2 }, figure: 'enemy-vault-giant', figureColor: null });
    expect(read.rows.find(r => r.id === 'c4')).toMatchObject({ figure: 'enemy-igris', figureColor: null });
    expect(read.rows.find(r => r.id === 'c5')).toMatchObject({ kind: 'hunter', side: 'party', figure: 'hunter-shocktrooper', figureColor: null });

    // Unknown figure/color on wire degrade cleanly to null without refusing the doc
    const wireUnknown = JSON.parse(JSON.stringify(wire));
    wireUnknown.rows[0].fg = 'future-figure';
    wireUnknown.rows[0].fc = '#123456';
    const readUnknown = DOCS.fight(wireUnknown)!;
    expect(readUnknown && !readUnknown.ended && readUnknown.rows[0]!.figure).toBeNull();
    expect(readUnknown && !readUnknown.ended && readUnknown.rows[0]!.figureColor).toBeNull();

    // fightBodies and docBodies both propagate figure, figureColor, facing, and topMargin
    const gmBodies = fightBodies(started, RULES, b => b.id === 'c1', EVERYTHING, b => (b.id === 'c1' ? h : null));
    const playerBodies = docBodies(read.rows, r => r.id === 'c1', openGrid(started.grid.w, started.grid.h));
    const gmScene = mapScene({ bodies: gmBodies, grid: started.grid, currentId: null, actor: null }, { kind: 'none' }, RULES);
    const playerScene = mapScene({ bodies: playerBodies, grid: started.grid, currentId: null, actor: null }, { kind: 'none' }, RULES);

    expect(gmScene.tokens.find(t => t.id === 'c1')).toMatchObject({ figure: 'hunter-necromancer', figureColor: PICK_COLOR, facing: 1 });
    expect(gmScene.tokens.find(t => t.id === 'c2')).toMatchObject({ figure: 'enemy-igris', figureColor: null, facing: -1 });
    expect(gmScene.tokens.find(t => t.id === 'c5')).toMatchObject({ figure: 'hunter-shocktrooper', figureColor: null, facing: 1 });
    expect(playerScene.tokens.find(t => t.id === 'c1')).toMatchObject({ figure: 'hunter-necromancer', figureColor: PICK_COLOR, facing: 1 });
    expect(playerScene.tokens.find(t => t.id === 'c2')).toMatchObject({ figure: 'enemy-igris', figureColor: null, facing: -1 });
    expect(playerScene.tokens.find(t => t.id === 'c5')).toMatchObject({ figure: 'hunter-shocktrooper', figureColor: null, facing: 1 });
    // Non-palette color on hunter normalizes to null in rowFigure
    const offColor = withFigure(withBadge(newHunter(RULES), 'sword', '#123456'), 'hunter-necromancer');
    expect(rowFigure(hRow, offColor)).toEqual({ figure: 'hunter-necromancer', color: null });
  });

  test('tokenDepth orders by foot bottom row, then current turn, then x, and stays below label and lift bands (unit Z)', () => {
    const w = 12;
    // Lower row strictly beats upper row, even when the upper token is current at the far right edge.
    const upperCurRight = tokenDepth({ place: place(w - 1, 2), current: true }, w);
    const lowerLeft = tokenDepth({ place: place(0, 3), current: false }, w);
    expect(lowerLeft).toBeGreaterThan(upperCurRight);

    // Same row breaks ties deterministically by x (and current beats non-current on the same row).
    expect(tokenDepth({ place: place(5, 2) }, w)).toBeGreaterThan(tokenDepth({ place: place(4, 2) }, w));
    expect(tokenDepth({ place: place(1, 2), current: true }, w)).toBeGreaterThan(tokenDepth({ place: place(9, 2), current: false }, w));

    // Multi-tile footprints use their bottom/foot row (place.y + foot.h - 1):
    // a 3x3 at y=1 (bottom row 3) paints in front of a 1x1 standing behind its feet at y=2 (bottom row 2),
    // and behind a 1x1 standing in front of its feet at y=4.
    const dragon = tokenDepth({ place: place(4, 1), foot: { w: 3, h: 3 } }, w);
    const troll = tokenDepth({ place: place(2, 1), foot: { w: 2, h: 2 } }, w);
    const behind = tokenDepth({ place: place(3, 2) }, w);
    const inFront = tokenDepth({ place: place(4, 4) }, w);
    expect(dragon).toBeGreaterThan(behind);
    expect(dragon).toBeGreaterThan(troll);
    expect(inFront).toBeGreaterThan(dragon);
    // Same bottom row (troll at y=1 2x2 has bottom row 2; behind at y=2 1x1 has bottom row 2): tie breaks by x (3 > 2).
    expect(behind).toBeGreaterThan(troll);

    // Worst-case 30x30 grid stays strictly under TOKEN_LABEL_BASE, and labels stay strictly under TOKEN_LIFT_Z.
    const maxZ = tokenDepth({ place: place(29, 29), current: true }, 30);
    expect(maxZ).toBeLessThan(TOKEN_LABEL_BASE);
    expect(TOKEN_LABEL_BASE + maxZ).toBeLessThan(TOKEN_LIFT_Z);
  });

  test('topMarginOf includes chevron room, attack overhang, and top pad, and platesOf never leaves a figure without a label', () => {
    expect(topMarginOf([])).toBe(DEFAULT_MAP_TOP_MARGIN);
    const asnSheet = figureSheetById('hunter-assassin')!;
    const asnNeed = Math.max(asnSheet.fullTopOverhang, asnSheet.topOverhang + FIGURE_CHEVRON_ABOVE_HEAD) + FIGURE_TOP_PAD;
    expect(topMarginOf([{ place: place(2, 0), figure: 'hunter-assassin' }])).toBe(asnNeed);
    expect(asnNeed).toBeGreaterThan(DEFAULT_MAP_TOP_MARGIN);
    expect(topMarginOf([{ place: place(2, 1), figure: 'hunter-necromancer' }])).toBe(DEFAULT_MAP_TOP_MARGIN);
    const necSheet = figureSheetById('hunter-necromancer')!;
    const necNeed = Math.max(necSheet.fullTopOverhang, necSheet.topOverhang + FIGURE_CHEVRON_ABOVE_HEAD) + FIGURE_TOP_PAD;
    expect(topMarginOf([{ place: place(2, 0), figure: 'hunter-necromancer' }])).toBe(necNeed);
    expect(necSheet.fullTopOverhang).toBeGreaterThan(necSheet.topOverhang);
    expect(necNeed).toBeGreaterThanOrEqual(necSheet.fullTopOverhang + FIGURE_TOP_PAD);

    // Bottom row: disc token flips 'above', figure token with figuresBelow stays 'below'.
    const grid = openGrid(5, 4);
    const discBody = { id: combatantId('d1'), place: place(1, 3), name: 'Goblin A', pack: true, figure: null };
    const figBody = { id: combatantId('f1'), place: place(3, 3), name: 'Igris', pack: true, figure: 'enemy-igris' as const };
    const plates = platesOf([discBody, figBody], grid, [], { figuresBelow: true });
    expect(plates.get(combatantId('d1'))?.side).toBe('above');
    expect(plates.get(combatantId('f1'))?.side).toBe('below');

    // Melee column: figure with another token directly below falls back to 'above'; sandwiched above & below falls back to 'foot'.
    const topFig = { id: combatantId('m0'), place: place(2, 0), name: 'Brakk', pack: false, figure: 'hunter-assassin' as const };
    const midFig = { id: combatantId('m1'), place: place(2, 1), name: 'Mira', pack: false, figure: 'hunter-adept' as const };
    const botFig = { id: combatantId('m2'), place: place(2, 2), name: 'Igris', pack: true, figure: 'enemy-igris' as const };
    const colPlates = platesOf([topFig, midFig, botFig], grid, [], { figuresBelow: true });
    // topFig at row 0 has midFig below and nothing above (row -1 out of bounds) -> compact 'foot' plate.
    expect(colPlates.get(combatantId('m0'))).toEqual({ side: 'foot', text: 'Brakk', span: 1 });
    // midFig at row 1 is sandwiched between topFig (y=0) and botFig (y=2) -> compact 'foot' plate.
    expect(colPlates.get(combatantId('m1'))).toEqual({ side: 'foot', text: 'Mira', span: 1 });
    // botFig at row 2 has free row 3 below -> 'below'.
    expect(colPlates.get(combatantId('m2'))?.side).toBe('below');
    // A figure with a token directly below and free row above falls back to 'above'.
    const meleePlates = platesOf([midFig, botFig], grid, [], { figuresBelow: true });
    expect(meleePlates.get(combatantId('m1'))?.side).toBe('above');
  });
});

// Sanity guard: abilityId import used cleanly for type/runtime check
expect(abilityId('a1')).toBeDefined();

describe('Unit 5a: sprite loader, notices-first, failure reporting, LRU cache, bundle, and server cache headers', () => {
  const diskResponse = (url: string): Response => {
    const clean = url.replace(/^\/+/, '');
    const bytes = new Uint8Array(readFileSync(join(PNG_REPO_ROOT, 'public', clean)));
    return new Response(bytes, { status: 200 });
  };

  test('SPRITE_NOTICE_PATHS matches SERVED_SPRITE_NOTICE_PATHS and all six notices finish before any PNG fetch', async () => {
    expect([...SPRITE_NOTICE_PATHS]).toEqual([...SERVED_SPRITE_NOTICE_PATHS]);
    clearSpriteCache();

    const events: string[] = [];
    const pngUrls: string[] = [];
    let bakedFrames: readonly Uint8Array[] = [];
    let bakedIndex = 0;

    const env: SpriteEnv = {
      fetch: async (url: string) => {
        events.push(`start:${url}`);
        if (url.endsWith('.png')) pngUrls.push(url);
        await Promise.resolve();
        const res = diskResponse(url);
        events.push(`done:${url}`);
        return res;
      },
      bake: async (_sheet, frames) => {
        bakedFrames = frames;
        bakedIndex += 1;
        return `blob:test-strip-${bakedIndex}`;
      },
      revoke: () => {},
    };

    try {
      const strip = await loadSpriteStrip('hunter-assassin', '#4dd8ff', env);
      expect(strip).not.toBeNull();
      expect(strip!.id).toBe('hunter-assassin');
      expect(strip!.color).toBe('#4dd8ff');
      expect(strip!.url).toBe('blob:test-strip-1');
      expect(strip!.cellW).toBe(72);
      expect(strip!.cellH).toBe(72);
      expect(strip!.stripW).toBe(9 * 72);
      expect(strip!.stripH).toBe(72);

      // Every notice finished before the first PNG even started.
      const firstPngStart = events.findIndex(e => e.startsWith('start:') && e.endsWith('.png'));
      expect(firstPngStart).toBeGreaterThanOrEqual(SPRITE_NOTICE_PATHS.length * 2);
      for (const notice of SPRITE_NOTICE_PATHS) {
        const doneAt = events.indexOf(`done:${notice}`);
        expect(doneAt, `notice ${notice} must complete before first PNG`).toBeGreaterThan(-1);
        expect(doneAt).toBeLessThan(firstPngStart);
      }

      // Only hunter-assassin's 9 files were fetched (never all 140).
      const assassin = PNG_SPRITE_BY_ID['hunter-assassin']!;
      expect(pngUrls).toEqual([...assassin.files]);

      // Frame 0 bytes handed to bake match pure core decode + recolorPngRgba byte-for-byte.
      const diskStill = await decodePngDisk(new Uint8Array(readFileSync(join(PNG_REPO_ROOT, 'public', assassin.files[0]!))));
      const expectedStill = recolorPngRgba(diskStill.rgba, assassin.draw, assassin.accent, '#4dd8ff');
      expect(bakedFrames[0]).toEqual(expectedStill);
    } finally {
      clearSpriteCache();
    }
  });

  test('failed notice fetch fetches zero PNGs, reports once, returns null, and retries cleanly once online', async () => {
    clearSpriteCache();
    const warns: unknown[][] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => { warns.push(args); };
    let online = false;
    const requested: string[] = [];

    const env: SpriteEnv = {
      fetch: async (url: string) => {
        requested.push(url);
        if (!online && url === 'sprites/CREDITS.txt') return new Response('missing', { status: 503 });
        return diskResponse(url);
      },
      bake: async () => 'blob:recovered',
      revoke: () => {},
    };

    try {
      const first = await loadSpriteStrip('enemy-flayed-ghost', null, env);
      const second = await loadSpriteStrip('enemy-flayed-ghost', null, env);
      expect(first).toBeNull();
      expect(second).toBeNull();
      expect(requested.filter(u => u.endsWith('.png'))).toEqual([]);
      expect(warns.filter(w => String(w[0]).includes('[sprites:notices]'))).toHaveLength(1);

      online = true;
      globalThis.dispatchEvent(new Event('online'));
      const recovered = await loadSpriteStrip('enemy-flayed-ghost', null, env);
      expect(recovered?.url).toBe('blob:recovered');
    } finally {
      console.warn = origWarn;
      clearSpriteCache();
    }
  });

  test('failed PNG fetch reports once via report.ts and resolves to null', async () => {
    clearSpriteCache();
    const warns: unknown[][] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => { warns.push(args); };

    const env: SpriteEnv = {
      fetch: async (url: string) => {
        if (url.endsWith('shadow_formicid.png')) return new Response('gone', { status: 500 });
        return diskResponse(url);
      },
      bake: async () => 'blob:never',
      revoke: () => {},
    };

    try {
      const first = await loadSpriteStrip('enemy-beru', null, env);
      const second = await loadSpriteStrip('enemy-beru', null, env);
      expect(first).toBeNull();
      expect(second).toBeNull();
      expect(peekSpriteStrip('enemy-beru')).toBeNull();
      expect(warns.filter(w => String(w[0]).includes('[sprites:enemy-beru]'))).toHaveLength(1);
    } finally {
      console.warn = origWarn;
      clearSpriteCache();
    }
  });

  test('LRU cache keys by doc|color, refreshes on hit/peek, revokes evicted blob URLs, and shares enemy bakes across colors', async () => {
    clearSpriteCache();
    const revoked: string[] = [];
    let bakes = 0;

    const env: SpriteEnv = {
      fetch: async (url: string) => diskResponse(url),
      bake: async () => `blob:lru-${++bakes}`,
      revoke: (url: string) => { revoked.push(url); },
      maxCache: 2,
    };

    try {
      const c1 = HUNTER_COLORS[0]!;
      const c2 = HUNTER_COLORS[1]!;
      expect(stripKey('enemy-flayed-ghost', c1)).toEqual(stripKey('enemy-flayed-ghost', c2));

      const s1 = await loadSpriteStrip('enemy-flayed-ghost', c1, env);
      const s1Again = await loadSpriteStrip('enemy-flayed-ghost', c2, env);
      expect(s1Again).toBe(s1);
      expect(bakes).toBe(1);

      const s2 = await loadSpriteStrip('enemy-beru', null, env);
      expect(spriteCacheSize()).toBe(2);
      expect(revoked).toEqual([]);

      // Touch s1 via peekSpriteStrip so s2 becomes oldest and gets evicted when s3 loads.
      expect(peekSpriteStrip('enemy-flayed-ghost')).toBe(s1);
      const s3 = await loadSpriteStrip('hunter-assassin', c1, env);
      expect(s3?.url).toBe('blob:lru-3');
      expect(spriteCacheSize()).toBe(2);
      expect(revoked).toEqual([s2!.url]);
      expect(peekSpriteStrip('enemy-beru')).toBeNull();
      expect(peekSpriteStrip('enemy-flayed-ghost')).toBe(s1);
      expect(peekSpriteStrip('hunter-assassin', c1)).toBe(s3);
    } finally {
      clearSpriteCache();
    }
    // Clearing cache revokes the remaining 2 cached blob URLs.
    expect(revoked).toHaveLength(3);
  });

  test('built app.js bundles edge/sprites.ts, figures.ts, png-manifest.ts and png-original.ts but excludes provenance, credits, and painted sprite docs', async () => {
    const built = await buildApp();
    const appJs = new TextDecoder().decode(built.files.get('/app.js')!.body);
    const appMap = built.files.get('/app.js.map') ? new TextDecoder().decode(built.files.get('/app.js.map')!.body) : '';

    // Manifest, original figures, and edge loader are in the bundle.
    expect(appJs).toContain('hunter-assassin');
    expect(appJs).toContain('enemy-tunnel-rat');
    expect(appJs).toContain('sprites/CREDITS.txt');

    // Provenance, credits formatter, and legacy painted docs must NOT be bundled into app.js.
    for (const forbidden of [
      'png-provenance.ts',
      'PNG_PROVENANCE',
      'png-original-provenance.ts',
      'PNG_ORIGINAL_PROVENANCE',
      'sprites/credits.ts',
      'formatPngCredits',
      'HUNTER_BODY_PARTS',
      'ENEMY_SPRITE_DOCS',
      'sprites/hunter.ts',
      'sprites/enemies.ts',
      'sprites/enemy-goblin.ts',
      'sprites/enemy-igris.ts',
      'sprites/enemy-kamish.ts',
    ]) {
      expect(appJs, `app.js must not contain ${forbidden}`).not.toContain(forbidden);
      if (appMap) expect(appMap, `app.js.map must not reference ${forbidden}`).not.toContain(forbidden);
    }
  });

  test('server serves sprite PNGs with primer max-age cache header and nosniff, and notices as plain text', async () => {
    const pngRes = await handler(
      new Request('http://test/sprites/wesnoth-7284df50/data/core/images/units/human-outlaws/assassin.png'),
    );
    expect(pngRes.status).toBe(200);
    expect(pngRes.headers.get('content-type')).toBe('image/png');
    expect(pngRes.headers.get('cache-control')).toBe('public, max-age=3600');
    expect(pngRes.headers.get('x-content-type-options')).toBe('nosniff');

    const creditsRes = await handler(new Request('http://test/sprites/CREDITS.txt'));
    expect(creditsRes.status).toBe(200);
    expect(creditsRes.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(creditsRes.headers.get('cache-control')).toBeNull();
    expect(creditsRes.headers.get('x-content-type-options')).toBe('nosniff');
  });
});

describe('Unit 5b: motion.frameKeyframes and figure.idlePhaseMs', () => {
  test('frameKeyframes builds step-end cumulative offsets and skips 1-frame clips', () => {
    expect(frameKeyframes([0], [1000], 72)).toEqual({ frames: [], totalMs: 1000 });
    expect(frameKeyframes([], [], 72)).toEqual({ frames: [], totalMs: 0 });
    const built = frameKeyframes([0, 2, 1], [200, 300, 500], 72);
    expect(built.totalMs).toBe(1000);
    expect(built.frames).toEqual([
      { transform: 'translateX(0px)', offset: 0, easing: 'step-end' },
      { transform: 'translateX(-144px)', offset: 0.2, easing: 'step-end' },
      { transform: 'translateX(-72px)', offset: 0.5, easing: 'step-end' },
      { transform: 'translateX(-72px)', offset: 1 },
    ]);
  });

  test('idlePhaseMs is deterministic, bounded to 0..totalMs-1, and differentiates token ids', () => {
    expect(idlePhaseMs('c1', 0)).toBe(0);
    const p1 = idlePhaseMs('c1', 2625);
    const p2 = idlePhaseMs('c2', 2625);
    expect(p1).toBe(idlePhaseMs('c1', 2625));
    expect(p1).toBeGreaterThanOrEqual(0);
    expect(p1).toBeLessThan(2625);
    expect(p2).toBeGreaterThanOrEqual(0);
    expect(p2).toBeLessThan(2625);
    expect(p1).not.toBe(p2);
  });
});

describe('Unit 6: action cues, fight-parse/fight-doc round-trip, hidden filter, freshUseCues, and clip fallback', () => {
  test('reduce writes structured LogLine.use on landed acts, round-trips parseFight, and keeps legacy use: true readable', () => {
    const h = withFigure(newHunter(RULES), 'hunter-assassin');
    const hRow = { ...hunterRow(h, combatantId('c1'), RULES), place: place(2, 2) };
    const foe = { ...monsterRows(seedBySlug('igris'), [combatantId('c2')], RULES)[0]!, place: place(3, 2) };
    const added = reduce(null, { type: 'add', fightId: fightId('f6'), rows: [hRow, foe], openings: [] }, { rules: RULES });
    const started = reduce(
      added.fight!,
      { type: 'start', openings: [{ id: combatantId('c1'), d20: 20, tie: 0 }, { id: combatantId('c2'), d20: 1, tie: 0 }] },
      { rules: RULES },
    ).fight!;
    if (started.phase !== 'running') throw new Error('expected running fight');
    const withTurn = {
      ...started,
      currentId: combatantId('c1'),
      rows: started.rows.map(r => ({
        ...r,
        place: r.id === 'c1' ? place(2, 2) : place(3, 2),
        at: r.id === 'c1' ? started.now : tick(started.now + 50),
      })),
    };

    // Land a melee strike from c1 -> c2 at (3, 2).
    const actor = withTurn.rows.find(r => r.id === 'c1')!;
    const strike = actor.abilities.find(a => a.id === ATTACK_ID)!;
    const req = needs(strike, actor, withTurn.rows, combatantId('c2'), withTurn.grid, withTurn.now, RULES);
    const diceRolls = Object.fromEntries(
      Object.entries(req.dice).map(([k, list]) => [k, list.map(d => d.count * Math.max(1, Math.floor(d.sides / 2)))]),
    );
    const hit = reduce(
      withTurn,
      { type: 'act', by: combatantId('c1'), ability: ATTACK_ID, aim: combatantId('c2'), rolls: { dice: diceRolls, react: { [combatantId('c2')]: 5 } } },
      { rules: RULES },
    );
    const useEntry = hit.fight?.log.find(l => l.use);
    expect(useEntry?.use).toEqual({
      by: combatantId('c1'),
      kind: 'slash',
      to: place(3, 2),
    });

    // parseFight round-trip preserves structured UseCue.
    const parsed = parseFight(JSON.parse(JSON.stringify(hit.fight)), RULES)!;
    expect(parsed.log.find(l => l.use)?.use).toEqual({ by: combatantId('c1'), kind: 'slash', to: place(3, 2) });

    // Legacy saved fight with `use: true` still parses cleanly; malformed cue degrades to `use: true` without dropping the use flag.
    const raw = JSON.parse(JSON.stringify(hit.fight));
    raw.log = [
      { text: 'Legacy hit.', rows: ['c1', 'c2'], zones: [], use: true },
      { text: 'Bad cue.', rows: ['c1'], zones: [], use: { by: 'c1', kind: 'bogus', to: null } },
      { text: 'Out of bounds cue.', rows: ['c1'], zones: [], use: { by: 'c1', kind: 'slash', to: { x: 99, y: 99 } } },
    ];
    const parsedLegacy = parseFight(raw, RULES)!;
    expect(parsedLegacy.log[0]?.use).toBe(true);
    expect(parsedLegacy.log[1]?.use).toBe(true);
    expect(parsedLegacy.log[2]?.use).toBe(true);
  });

  test('fightDoc carries cues through wire, drops hidden-row cues under the existing filter, and drops bad wire cues cleanly', () => {
    const h = withFigure(newHunter(RULES), 'hunter-assassin');
    const hRow = { ...hunterRow(h, combatantId('c1'), RULES), place: place(2, 2) };
    const visFoe = { ...monsterRows(seedBySlug('igris'), [combatantId('c2')], RULES)[0]!, place: place(3, 2) };
    const hidFoe = {
      ...monsterRows(seedBySlug('igris'), [combatantId('c3')], RULES)[0]!,
      place: place(6, 2),
      statuses: [{
        key: statusKey('stealth'),
        def: { label: 'Stealth', desc: 'Hidden.', ops: [{ op: 'hidden' as const, level: 4 as never, start: 'anywhere' as const, ends: { dealt: true, hurt: false, revealed: true } }] },
        until: null,
        since: tick(0),
        settledAt: tick(0),
        source: { id: combatantId('c3'), tier: 1 as const },
      }],
    };
    const added = reduce(null, { type: 'add', fightId: fightId('f6d'), rows: [hRow, visFoe, hidFoe], openings: [] }, { rules: RULES });
    const started = reduce(
      added.fight!,
      {
        type: 'start',
        openings: [
          { id: combatantId('c1'), d20: 20, tie: 0 },
          { id: combatantId('c2'), d20: 10, tie: 0 },
          { id: combatantId('c3'), d20: 1, tie: 0 },
        ],
      },
      { rules: RULES },
    ).fight!;
    if (started.phase !== 'running') throw new Error('expected running fight');

    const withLogs = {
      ...started,
      log: [
        { text: 'Hidden foe strikes.', rows: [combatantId('c3'), combatantId('c1')], zones: [], use: { by: combatantId('c3'), kind: 'cleave' as const, to: place(2, 2) } },
        { text: 'Hunter slashes Igris.', rows: [combatantId('c1'), combatantId('c2')], zones: [], use: { by: combatantId('c1'), kind: 'slash' as const, to: place(3, 2) } },
        { text: 'Hunter focuses.', rows: [combatantId('c1')], zones: [], use: { by: combatantId('c1'), kind: 'cast' as const, to: null } },
      ],
    };
    const doc = fightDoc(withLogs, RULES, {
      by: DEV,
      at: NOW.toISOString(),
      was: null,
      keyOf: () => parseSheetKey('d-unit4:h1'),
      hunterOf: b => (b.id === 'c1' ? h : null),
    })!;
    expect(doc.ended).toBe(false);
    if (doc.ended) return;

    // Hidden foe's line and cue are stripped; visible lines keep cues at reindexed positions 0 and 1.
    expect(doc.log).toEqual(['Hunter slashes Igris.', 'Hunter focuses.']);
    expect(doc.uses).toEqual([0, 1]);
    expect(doc.cues).toEqual([
      { i: 0, by: combatantId('c1'), kind: 'slash', to: { x: 3, y: 2 } },
      { i: 1, by: combatantId('c1'), kind: 'cast', to: null },
    ]);

    // Round-trip via fightWire -> DOCS.fight preserves cues and drops malformed entries cleanly.
    const wire = JSON.parse(JSON.stringify(fightWire(doc)));
    const read = DOCS.fight(wire)!;
    expect(read.ended).toBe(false);
    if (read.ended) return;
    expect(read.cues).toEqual(doc.cues);

    const badWire = {
      ...wire,
      cues: [
        { i: 0, b: 'c1', k: 0, t: [3, 2] },
        { i: 0, b: 'c1', k: 1 }, // duplicate index dropped
        { i: 4, b: 'c1', k: 0 }, // index >= log.length dropped
        { i: 1, b: 'c1', k: 99 }, // bad kind index dropped
        { i: 1, b: 'c1', k: 4, t: [99, 99] }, // out-of-grid tile dropped
      ],
    };
    const readBad = DOCS.fight(badWire)!;
    expect(readBad.ended).toBe(false);
    if (readBad.ended) return;
    expect(readBad.cues).toEqual([{ i: 0, by: combatantId('c1'), kind: 'slash', to: { x: 3, y: 2 } }]);
  });

  test('saidOfFight, saidOfDoc, and freshUseCues stay empty on first read and return new cues oldest-first', () => {
    const f0 = { log: [{ text: 'R1: Fight starts.', rows: [], zones: [] }] };
    const s0 = saidOfFight(f0);
    expect(freshUseCues(null, s0)).toEqual([]);

    const f1 = {
      log: [
        { text: 'R1: Igris cleaves Brakk.', rows: [combatantId('c2'), combatantId('c1')], zones: [], use: { by: combatantId('c2'), kind: 'cleave' as const, to: place(2, 2) } },
        { text: 'R1: Brakk slashes Igris.', rows: [combatantId('c1'), combatantId('c2')], zones: [], use: { by: combatantId('c1'), kind: 'slash' as const, to: place(3, 2) } },
        ...f0.log,
      ],
    };
    const s1 = saidOfFight(f1);
    expect(freshUses(s0, s1)).toEqual(['Brakk slashes Igris.', 'Igris cleaves Brakk.']);
    expect(freshUseCues(s0, s1)).toEqual([
      { by: combatantId('c1'), kind: 'slash', to: place(3, 2) },
      { by: combatantId('c2'), kind: 'cleave', to: place(2, 2) },
    ]);
    // Re-reading the same log yields no fresh cues.
    expect(freshUseCues(s1, s1)).toEqual([]);

    // Player phone doc path matches GM fight path.
    const d0 = saidOfDoc({ log: ['Round 1: Fight starts.'] });
    const d1 = saidOfDoc({
      log: ['Round 1: Brakk slashes Igris.', 'Round 1: Fight starts.'],
      uses: [0],
      cues: [{ i: 0, by: combatantId('c1'), kind: 'slash', to: { x: 3, y: 2 } }],
    });
    expect(freshUseCues(null, d1)).toEqual([]);
    expect(freshUseCues(d0, d1)).toEqual([{ by: combatantId('c1'), kind: 'slash', to: place(3, 2) }]);
  });

  test('resolveFigureClip resolves exact clip, falls back across attack clips, caps contactMs, and returns null when absent', () => {
    expect(FIGURE_CONTACT_CAP_MS).toBe(350);
    // Exact clip on hunter-assassin
    expect(resolveFigureClip(FIGURE_SHEETS['hunter-assassin'], 'shot')?.name).toBe('shot');
    // Fallback across attack clips on hunter-shocktrooper (only has cleave)
    expect(resolveFigureClip(FIGURE_SHEETS['hunter-shocktrooper'], 'slash')?.name).toBe('cleave');
    expect(resolveFigureClip(FIGURE_SHEETS['hunter-shocktrooper'], 'cast')?.name).toBe('cleave');
    // Non-attack missing clip does not fall back to attack clip
    expect(resolveFigureClip(FIGURE_SHEETS['hunter-assassin'], 'move')).toBeNull();
    // Nightgaunt has a real move clip and a 400 ms contact that playFigureAction caps at 350 ms
    const ngMove = resolveFigureClip(FIGURE_SHEETS['enemy-nightgaunt'], 'move');
    expect(ngMove?.clip.cells.length).toBeGreaterThanOrEqual(2);
    expect(resolveFigureClip(FIGURE_SHEETS['enemy-nightgaunt'], 'slash')?.clip.contactMs).toBe(400);
    // Figures without attack clips return null cleanly
    expect(resolveFigureClip(FIGURE_SHEETS['enemy-flayed-ghost'], 'slash')).toBeNull();
    expect(resolveFigureClip(FIGURE_SHEETS['enemy-beru'], 'cleave')).toBeNull();
  });
});

describe('Unit 7: hunter figure labels and 1:1 thumbnail crop offsets', () => {
  test('every wardrobe figure has a plain label and a 1:1 44x44 standing-reach crop keeping the head unclipped', () => {
    expect(FIGURE_THUMB_SIZE).toBe(44);
    expect(PNG_HUNTER_WARDROBE).toHaveLength(8);
    for (const id of PNG_HUNTER_WARDROBE) {
      expect(HUNTER_FIGURE_LABELS[id].length).toBeGreaterThan(0);
      const sheet = FIGURE_SHEETS[id];
      const off = figureThumbOffset(sheet, FIGURE_THUMB_SIZE);
      expect(Number.isInteger(off.left)).toBe(true);
      expect(Number.isInteger(off.top)).toBe(true);
      // Standing head stays inside the 44x44 thumbnail top edge (Rule 17 1:1 crop).
      expect(off.top + sheet.standingReach.minY).toBeGreaterThanOrEqual(0);
      expect(off.top + sheet.standingReach.minY).toBeLessThan(FIGURE_THUMB_SIZE);
      const reachH = sheet.standingReach.maxY - sheet.standingReach.minY + 1;
      if (reachH <= FIGURE_THUMB_SIZE) {
        expect(off.top + sheet.standingReach.maxY).toBeLessThan(FIGURE_THUMB_SIZE);
      } else {
        expect(off.top + sheet.standingReach.minY).toBe(0);
      }
    }
  });

  test('picking a figure leaves a new hunter untouched, and STRIP_CACHE_MAX is at least 128', () => {
    const fresh = newHunter(RULES);
    expect(untouched(fresh, RULES)).toBe(true);
    expect(untouched(withFigure(fresh, 'hunter-adept'), RULES)).toBe(true);
    expect(untouched(withBadge(withFigure(fresh, 'hunter-necromancer'), 'sword', PICK_COLOR), RULES)).toBe(true);
    expect(STRIP_CACHE_MAX).toBeGreaterThanOrEqual(128);
  });
});

describe('Unit 10: failed-load latch with stepped backoff, online clear, and single report', () => {
  const diskResponse = (url: string): Response => {
    const clean = url.replace(/^\/+/, '');
    const bytes = new Uint8Array(readFileSync(join(PNG_REPO_ROOT, 'public', clean)));
    return new Response(bytes, { status: 200 });
  };

  test('sprite failure backs off 30 s -> 60 s -> 120 s -> 240 s -> 300 s cap, reports once per key, and clears on online', async () => {
    expect(SPRITE_RETRY_BASE_MS).toBe(30_000);
    expect(SPRITE_RETRY_MAX_MS).toBe(300_000);
    clearSpriteCache();

    const warns: unknown[][] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => { warns.push(args); };

    let nowMs = 1_000_000;
    const clock = () => nowMs;
    const statuses = [500, 503, 502, 504, 500, 503];
    let failCount = 0;
    let shouldFail = true;
    let pngAttempts = 0;
    const targetFile = PNG_SPRITE_BY_ID['enemy-nightgaunt']!.files[0]!;

    const env: SpriteEnv = {
      now: clock,
      fetch: async (url: string) => {
        if (url === targetFile) {
          pngAttempts += 1;
          if (shouldFail) {
            const code = statuses[Math.min(failCount, statuses.length - 1)]!;
            failCount += 1;
            return new Response(`err ${code}`, { status: code });
          }
        }
        return diskResponse(url);
      },
      bake: async () => 'blob:unit10-nightgaunt',
      revoke: () => {},
    };

    try {
      // Fail #1 at t0: wait 30 s.
      expect(await loadSpriteStrip('enemy-nightgaunt', null, env)).toBeNull();
      expect(pngAttempts).toBe(1);
      expect(isSpriteFailed('enemy-nightgaunt', null, clock)).toBe(true);

      // At +29 s: still failed, no refetch.
      nowMs += 29_000;
      expect(isSpriteFailed('enemy-nightgaunt', null, clock)).toBe(true);
      expect(await loadSpriteStrip('enemy-nightgaunt', null, env)).toBeNull();
      expect(pngAttempts).toBe(1);

      // At +30 s: wait elapsed, retries -> Fail #2 -> wait 60 s.
      nowMs += 1_000;
      expect(isSpriteFailed('enemy-nightgaunt', null, clock)).toBe(false);
      expect(await loadSpriteStrip('enemy-nightgaunt', null, env)).toBeNull();
      expect(pngAttempts).toBe(2);
      expect(isSpriteFailed('enemy-nightgaunt', null, clock)).toBe(true);

      // Verify exponential doubling: 60 s, 120 s, 240 s, 300 s (cap), 300 s (stays capped).
      const expectedWaits = [60_000, 120_000, 240_000, 300_000, 300_000];
      for (const wait of expectedWaits) {
        const beforeAttempts = pngAttempts;
        nowMs += wait - 1_000;
        expect(isSpriteFailed('enemy-nightgaunt', null, clock)).toBe(true);
        expect(await loadSpriteStrip('enemy-nightgaunt', null, env)).toBeNull();
        expect(pngAttempts).toBe(beforeAttempts);

        nowMs += 1_000;
        expect(isSpriteFailed('enemy-nightgaunt', null, clock)).toBe(false);
        expect(await loadSpriteStrip('enemy-nightgaunt', null, env)).toBeNull();
        expect(pngAttempts).toBe(beforeAttempts + 1);
      }

      // Report stayed once for this key across all failures and differing status codes.
      expect(warns.filter(w => String(w[0]).includes('[sprites:enemy-nightgaunt]'))).toHaveLength(1);

      // Right inside the 5-minute wait, `online` clears the latch immediately so the next draw retries and mounts.
      nowMs += 1_000;
      expect(isSpriteFailed('enemy-nightgaunt', null, clock)).toBe(true);
      shouldFail = false;
      globalThis.dispatchEvent(new Event('online'));
      expect(isSpriteFailed('enemy-nightgaunt', null, clock)).toBe(false);
      const recovered = await loadSpriteStrip('enemy-nightgaunt', null, env);
      expect(recovered?.url).toBe('blob:unit10-nightgaunt');
    } finally {
      console.warn = origWarn;
      clearSpriteCache();
    }
  });

  test('notices failure follows the same 30 s doubling wait and blocks PNG fetches until expiry or online', async () => {
    clearSpriteCache();
    const warns: unknown[][] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => { warns.push(args); };

    let nowMs = 5_000_000;
    const clock = () => nowMs;
    let failNotices = true;
    let noticeAttempts = 0;
    let pngAttempts = 0;

    const env: SpriteEnv = {
      now: clock,
      fetch: async (url: string) => {
        if (url === 'sprites/CREDITS.txt') {
          noticeAttempts += 1;
          if (failNotices) return new Response('unavailable', { status: 503 });
        }
        if (url.endsWith('.png')) pngAttempts += 1;
        return diskResponse(url);
      },
      bake: async () => 'blob:unit10-notices-ok',
      revoke: () => {},
    };

    try {
      // Fail #1 at t0 -> waits 30 s, 0 PNGs fetched.
      expect(await loadSpriteStrip('enemy-giant', null, env)).toBeNull();
      expect(noticeAttempts).toBe(1);
      expect(pngAttempts).toBe(0);
      expect(isSpriteFailed('enemy-giant', null, clock)).toBe(true);
      expect(isSpriteFailed('enemy-kamish', null, clock)).toBe(true);

      // At +29 s: still waiting, zero extra notice fetches.
      nowMs += 29_000;
      expect(await loadSpriteStrip('enemy-giant', null, env)).toBeNull();
      expect(noticeAttempts).toBe(1);

      // At +30 s: retries notices -> Fail #2 -> waits 60 s.
      nowMs += 1_000;
      expect(await loadSpriteStrip('enemy-giant', null, env)).toBeNull();
      expect(noticeAttempts).toBe(2);
      expect(isSpriteFailed('enemy-giant', null, clock)).toBe(true);

      // At +59 s after Fail #2: still waiting.
      nowMs += 59_000;
      expect(await loadSpriteStrip('enemy-giant', null, env)).toBeNull();
      expect(noticeAttempts).toBe(2);

      // At +60 s after Fail #2: notices recover and PNGs load cleanly.
      failNotices = false;
      nowMs += 1_000;
      expect(isSpriteFailed('enemy-giant', null, clock)).toBe(false);
      const loaded = await loadSpriteStrip('enemy-giant', null, env);
      expect(loaded?.url).toBe('blob:unit10-notices-ok');
      expect(noticeAttempts).toBe(3);
      expect(pngAttempts).toBeGreaterThan(0);
    } finally {
      console.warn = origWarn;
      clearSpriteCache();
    }
  });
});

describe('Sprites Custom U1: monster recolor, presets, monsterFigure precedence, setLook, and stripKey', () => {
  test('MONSTER_FIGURE_COLORS has 12 closed hexes, figure helpers match all 15 PNG docs, and presets are valid', () => {
    expect(MONSTER_FIGURE_COLORS).toHaveLength(12);
    expect(MONSTER_FIGURE_COLORS[0]).toBe('#9e222a');
    expect(MONSTER_FIGURE_COLORS[1]).toBe('#6a6463');
    for (const c of HUNTER_COLORS) expect(isMonsterFigureColor(c)).toBe(true);
    expect(isFigureColor('#9e222a')).toBe(true);
    expect(isFigureColor('#123456')).toBe(false);

    expect(figuresForFootprint(null)).toHaveLength(48);
    expect(figuresForFootprint({ w: 2, h: 2 })).toEqual(['enemy-giant', 'enemy-gate-troll', 'enemy-vault-giant']);
    expect(figuresForFootprint({ w: 3, h: 3 })).toEqual(['enemy-kamish']);
    expect(figuresForFootprint({ w: 4, h: 4 })).toEqual([]);
    expect(figureCanRecolor('enemy-igris')).toBe(true);
    expect(figureCanRecolor('enemy-giant')).toBe(true);
    expect(figureCanRecolor('enemy-gate-troll')).toBe(false);
    expect(figureCanRecolor('enemy-vault-giant')).toBe(false);
    expect(figureCanRecolor('enemy-empty-chief')).toBe(false);
    expect(figureCanRecolor('enemy-head-usher')).toBe(false);
    expect(figureCanRecolor('enemy-fourth-rider')).toBe(false);
    expect(figureCanRecolor('hunter-assassin')).toBe(true);
    expect(figureCanRecolor('enemy-kamish')).toBe(false);
    expect(figureCanRecolor('enemy-flayed-ghost')).toBe(false);
    expect(figureCanRecolor('enemy-beru')).toBe(false);
    expect(figureCanRecolor('enemy-goblin')).toBe(false);
    expect(figureCanRecolor('enemy-tunnel-rat')).toBe(false);
    expect(figureCanRecolor('enemy-centipede')).toBe(false);
    expect(figureCanRecolor('enemy-ash-wisp')).toBe(false);
    expect(figureCanRecolor('enemy-hobgoblin')).toBe(false);
    expect(figureCanRecolor('enemy-kasaka')).toBe(false);
    expect(figureCanRecolor('enemy-cerberus')).toBe(false);
    expect(figureCanRecolor('enemy-vulcan')).toBe(false);
    expect(figureCanRecolor('enemy-baran')).toBe(false);
    expect(figureCanRecolor('enemy-last-angel')).toBe(false);
    expect(figureCanRecolor('enemy-zaratan')).toBe(false);
    expect(Object.keys(ENEMY_FIGURE_LABELS)).toHaveLength(PNG_ENEMY_IDS.length);
    expect(Object.keys(FIGURE_LABELS)).toHaveLength(52);

    expect(HUNTER_LOOK_PRESETS).toHaveLength(6);
    for (const p of HUNTER_LOOK_PRESETS) {
      expect(isHunterFigureId(p.figure)).toBe(true);
      expect(HUNTER_COLORS.includes(p.color)).toBe(true);
      expect(isIconKey(p.emblem)).toBe(true);
    }

    const r1 = randomHunterLook({ figure: 'hunter-assassin', color: '#4dd8ff' }, 0, 0);
    expect(r1.figure === 'hunter-assassin' && r1.color === '#4dd8ff').toBe(false);
    const rm1 = randomMonsterLook({ figure: 'enemy-giant', color: '#9e222a' }, { w: 2, h: 2 }, 0, 0);
    expect(rm1).toEqual({ figure: 'enemy-gate-troll', color: '' });
    expect(randomMonsterLook({ figure: 'enemy-kamish', color: '' }, { w: 3, h: 3 }, 0, 0)).toEqual({ figure: 'enemy-kamish', color: '' });
    expect(randomMonsterLook({ figure: '', color: '' }, { w: 4, h: 4 }, 0, 0)).toBeNull();
  });

  test('recolorPngRgba overrides enemy-ramp when accentHex is passed and preserves default horror ramp when omitted', async () => {
    const igris = PNG_SPRITE_BY_ID['enemy-igris']!;
    const disk = await decodePngDisk(readFileSync(join(PNG_REPO_ROOT, 'public', igris.files[0]!)));
    const defaultRecolor = recolorPngRgba(disk.rgba, igris.draw, igris.accent);
    const bloodRecolor = recolorPngRgba(disk.rgba, igris.draw, igris.accent, '#9e222a');
    const cyanRecolor = recolorPngRgba(disk.rgba, igris.draw, igris.accent, '#4dd8ff');
    expect(bloodRecolor).toEqual(defaultRecolor);
    expect(cyanRecolor).not.toEqual(defaultRecolor);

    // Fixed-palette enemies ignore accentHex completely.
    const ghost = PNG_SPRITE_BY_ID['enemy-flayed-ghost']!;
    const ghostDisk = await decodePngDisk(readFileSync(join(PNG_REPO_ROOT, 'public', ghost.files[0]!)));
    const gDef = recolorPngRgba(ghostDisk.rgba, ghost.draw, ghost.accent);
    const gCyan = recolorPngRgba(ghostDisk.rgba, ghost.draw, ghost.accent, '#4dd8ff');
    expect(gCyan).toEqual(gDef);
  });

  test('stripKey separates recolored enemy-ramp variants and keeps fixed-palette enemies keyed once', () => {
    expect(stripKey('enemy-igris', null)).toEqual({ key: 'enemy-igris|', color: '' });
    expect(stripKey('enemy-igris', '#4dd8ff')).toEqual({ key: 'enemy-igris|#4dd8ff', color: '#4dd8ff' });
    expect(stripKey('enemy-giant', '#ff4d5e')).toEqual({ key: 'enemy-giant|#ff4d5e', color: '#ff4d5e' });
    expect(stripKey('enemy-kamish', '#4dd8ff')).toEqual({ key: 'enemy-kamish|', color: '' });
    expect(stripKey('enemy-flayed-ghost', '#4dd8ff')).toEqual({ key: 'enemy-flayed-ghost|', color: '' });
    expect(stripKey('enemy-beru', '#4dd8ff')).toEqual({ key: 'enemy-beru|', color: '' });
  });

  test('monsterFigure honors explicit SpritePngId over icon, icon forces null, and monsterRows/rowFigure/parseFight carry figureColor', () => {
    expect(monsterFigure({ name: 'Cultist', icon: 'skull', figure: 'hunter-assassin' })).toBe('hunter-assassin');
    expect(monsterFigure({ id: 'seed:igris', name: 'Igris', figure: 'icon' })).toBeNull();
    expect(monsterFigure({ name: 'BigBoy', foot: { w: 2, h: 2 }, figure: 'enemy-igris' })).toBeNull();
    expect(monsterFigure({ name: 'BigBoy', foot: { w: 2, h: 2 }, figure: 'enemy-giant' })).toBe('enemy-giant');

    const custom = { ...statBlock(RULES, 'C'), name: 'Crimson Cultist', icon: 'skull' as const, figure: 'hunter-necromancer' as const, figureColor: '#ff4d5e' };
    const [mRow] = monsterRows(custom, [combatantId('m1')], RULES);
    expect(mRow!.origin.kind === 'monster' && mRow!.origin.figure).toBe('hunter-necromancer');
    expect(mRow!.origin.kind === 'monster' && mRow!.origin.figureColor).toBe('#ff4d5e');

    const hRow = hunterRow(newHunter(RULES), combatantId('h1'), RULES);
    const added = reduce(null, { type: 'add', fightId: fightId('f-look'), rows: [hRow, mRow!], openings: [] }, { rules: RULES }).fight!;
    expect(rowFigure(added.rows[1]!, null)).toEqual({ figure: 'hunter-necromancer', color: '#ff4d5e' });

    const reparsed = parseFight(JSON.parse(JSON.stringify(added)), RULES)!;
    expect(reparsed.rows[1]!.origin).toMatchObject({ figure: 'hunter-necromancer', figureColor: '#ff4d5e' });
  });

  test('setLook updates monster sprite and color in setup and running, refuses invalid/mismatched/non-monster/ended', () => {
    const hRow = hunterRow(newHunter(RULES), combatantId('h1'), RULES);
    const [m1] = monsterRows(seedBySlug('goblin'), [combatantId('m1')], RULES);
    const [troll] = monsterRows(seedBySlug('gate-troll'), [combatantId('m2')], RULES);
    const setup = reduce(null, { type: 'add', fightId: fightId('f-setlook'), rows: [hRow, m1!, troll!], openings: [] }, { rules: RULES }).fight!;

    const refOf = (f: typeof setup | typeof started | typeof ended, cmd: Parameters<typeof reduce>[1]) => {
      const res = reduce(f, cmd, { rules: RULES });
      const ref = res.effects.find(e => e.type === 'refused');
      return ref && ref.type === 'refused' ? ref.reason : null;
    };

    // Setup: valid 1x1 hunter figure + color on Goblin.
    const r1 = reduce(setup, { type: 'setLook', id: combatantId('m1'), figure: 'hunter-assassin', color: '#c79bff' }, { rules: RULES });
    expect(r1.effects).toEqual([]);
    expect(r1.fight!.log).toHaveLength(setup.log.length);
    expect(rowFigure(r1.fight!.rows[1]!, null)).toEqual({ figure: 'hunter-assassin', color: '#c79bff' });
    // Repeating identical setLook returns same reference.
    expect(reduce(r1.fight!, { type: 'setLook', id: combatantId('m1'), figure: 'hunter-assassin', color: '#c79bff' }, { rules: RULES }).fight).toBe(r1.fight);

    // Switch back to icon disc (figure: null, color: null).
    const rDisc = reduce(r1.fight!, { type: 'setLook', id: combatantId('m1'), figure: null, color: null }, { rules: RULES });
    expect(rowFigure(rDisc.fight!.rows[1]!, null)).toBeNull();

    // Refusals: unknown, non-monster, footprint mismatch, fixed-palette color, bad color, color without figure.
    expect(refOf(setup, { type: 'setLook', id: combatantId('missing'), figure: 'enemy-igris', color: null })).toBe('unknown');
    expect(refOf(setup, { type: 'setLook', id: combatantId('h1'), figure: 'hunter-assassin', color: null })).toBe('notMonster');
    expect(refOf(setup, { type: 'setLook', id: combatantId('m1'), figure: 'enemy-giant', color: null })).toBe('lookValue');
    expect(refOf(setup, { type: 'setLook', id: combatantId('m2'), figure: 'enemy-igris', color: null })).toBe('lookValue');
    expect(refOf(setup, { type: 'setLook', id: combatantId('m1'), figure: 'enemy-flayed-ghost', color: '#4dd8ff' })).toBe('lookValue');
    expect(refOf(setup, { type: 'setLook', id: combatantId('m1'), figure: 'enemy-igris', color: '#123456' })).toBe('lookValue');
    expect(refOf(setup, { type: 'setLook', id: combatantId('m1'), figure: null, color: '#4dd8ff' })).toBe('lookValue');

    // Running: 2x2 troll recolor works, footprint stays 2x2; ended refuses notNow.
    const started = reduce(r1.fight!, {
      type: 'start',
      openings: [{ id: combatantId('h1'), d20: 20, tie: 0 }, { id: combatantId('m1'), d20: 10, tie: 0 }, { id: combatantId('m2'), d20: 5, tie: 0 }],
    }, { rules: RULES }).fight!;
    const r2 = reduce(started, { type: 'setLook', id: combatantId('m2'), figure: 'enemy-giant', color: '#4dd8ff' }, { rules: RULES });
    expect(r2.effects).toEqual([]);
    expect(r2.fight!.rows[2]!.foot).toEqual({ w: 2, h: 2 });
    expect(rowFigure(r2.fight!.rows[2]!, null)).toEqual({ figure: 'enemy-giant', color: '#4dd8ff' });

    const ended = reduce(r2.fight!, { type: 'end' }, { rules: RULES }).fight!;
    expect(refOf(ended, { type: 'setLook', id: combatantId('m2'), figure: 'enemy-giant', color: '#9e222a' })).toBe('notNow');
  });
});
