// sprite-paint-dragon.ts: original hand-painted pixel art for enemy 'dragon' (icon 'dragon')
// in coiled front-3/4 tactical fantasy style tuned for #04070f.
// Zero procedural shape math: every pixel is placed explicitly by hand in ASCII grids.
// Standing clips (idle, move, hurt, down): strict 40x48 (x in [0, 39], y in [8, 47], zero overflow).
// One-shot clip (cast): 64x48 on the same feet {x:20,y:48} (x in [-12, 51], y in [0, 47]), last frame inside 40.
import {
  type SpriteEnemyDoc,
  type SpriteFrame,
  type SpritePalette,
} from '../src/core/registry/sprites/types.ts';
import { PaintCanvas, dedupPaintFrames } from './sprite-import.ts';

// 21-entry high-contrast hue-shifted palette (<= 36)
const DRAGON_PALETTE: SpritePalette = {
  k: { kind: 'fixed', hex: '#0b0712' }, // crisp plum-black outer ink
  z: { kind: 'fixed', hex: '#240c1a' }, // internal scale/rib occlusion
  // Crimson drake scales (6 stops)
  a: { kind: 'fixed', hex: '#3d0b1a' },
  b: { kind: 'fixed', hex: '#701524' },
  c: { kind: 'fixed', hex: '#a8222a' },
  d: { kind: 'fixed', hex: '#db4132' },
  e: { kind: 'fixed', hex: '#f7744c' },
  f: { kind: 'fixed', hex: '#ffb07a' },
  // Golden belly plates, swept horns & talons (5 stops)
  g: { kind: 'fixed', hex: '#4f2e12' },
  h: { kind: 'fixed', hex: '#8c591e' },
  i: { kind: 'fixed', hex: '#cc9433' },
  j: { kind: 'fixed', hex: '#f5cf64' },
  w: { kind: 'fixed', hex: '#fff6c9' },
  // Leathery ribbed bat-wing membrane (4 stops)
  p: { kind: 'fixed', hex: '#1f1029' },
  q: { kind: 'fixed', hex: '#3e1e4d' },
  r: { kind: 'fixed', hex: '#6b3375' },
  s: { kind: 'fixed', hex: '#a65ba8' },
  // Dragonfire breath & blazing eye (4 stops)
  m: { kind: 'fixed', hex: '#b82514' },
  n: { kind: 'fixed', hex: '#ff5e1f' },
  o: { kind: 'fixed', hex: '#ffc43d' },
  v: { kind: 'fixed', hex: '#fffbd6' },
};

// ── Hand-Painted Sculpted Horned Dragon Head (21x12, facing right) ───────────
const DRAGON_HEAD_IDLE: readonly string[] = [
  '.kk..................', // ry=0 (swept golden horn tip)
  'kwjk.................', // ry=1
  '.kijjk..kkkkk........', // ry=2
  '..khijjbcdeefkk......', // ry=3 (crest ridge + horn base)
  '...kkhibcdefedckk....', // ry=4
  '.....kkcdakkkdefdkk..', // ry=5 (fierce brow + snout bridge)
  '......kcdkovkcdeefdk.', // ry=6 (blazing amber-white eye + flared nostril)
  '......kbccddbcdeekck.', // ry=7
  '......kabcddccddcck..', // ry=8
  '.......kabckwkwwkwk..', // ry=9 (fanged jaw)
  '........kabghijjhkk..', // ry=10 (golden plated chin)
  '.........kkkkkkkk....', // ry=11
];

// Roaring / breath-open jaws (glowing ember throat!)
const DRAGON_HEAD_BREATH: readonly string[] = [
  '.kk..................', // ry=0
  'kwjk.................', // ry=1
  '.kijjk..kkkkk........', // ry=2
  '..khijjbcdeefkk......', // ry=3
  '...kkhibcdefedckk....', // ry=4
  '.....kkcdakkkdefdkk..', // ry=5
  '......kcdkvvkcdeefdk.', // ry=6 (fierce blazing eye)
  '......kbccddbcdeekck.', // ry=7
  '......kabcdfmnokwkwk.', // ry=8 (open glowing throat + upper fangs!)
  '.......kabcmnovvvok..', // ry=9
  '.......kabckwkwghjk..', // ry=10 (lower fanged jaw dropped open)
  '........kkkkkkkkkk...', // ry=11
];

// Flinching head (hurt)
const DRAGON_HEAD_HURT: readonly string[] = [
  '..kk.................',
  '.kwjk................',
  '..kijjk.kkkkk........',
  '...khijbcdeefkk......',
  '....kkhbcdefedck.....',
  '......kcdakkkdefdk...',
  '......kcdkkkkcdeedk..',
  '......kbccddbcdecck..',
  '.......kabcddccddk...',
  '........kabghijjkk...',
  '.........kkkkkkkk....',
];

// ── Hand-Painted Ribbed Bat-Wing Stamps (stamped behind torso/neck) ──────────

// Arched folded wing (18x22, origin (2, 8) -> wingtip at y=8 = exact 12px standing cap!)
const DRAGON_WING_IDLE: readonly string[] = [
  '.....kk...........', // y=8  (taloned wing spur at peak!)
  '....kwjk..........', // y=9
  '...kcdefkk........', // y=10 (upper wing bone)
  '..kcdsrqdekk......', // y=11 (ribbed plum-violet membrane catching rim light)
  '.kcdsrrqppdekk....', // y=12
  'kcdsrrqqppzcdkk...', // y=13
  'kcrsrqqppzqrqdkk..', // y=14
  'kcrqqppzqrssqqdk..', // y=15
  'kcpqppzqrrsqppcdk.', // y=16
  '.kcpzzqrrqqppzcdk.', // y=17
  '.kcpzqrrqqppzqrdk.', // y=18
  '..kczqrqqppzqrrdk.', // y=19
  '..kczqqpppzqrqqdk.', // y=20
  '...kczpppkzqppcdk.', // y=21
  '...kckk..kczpcdk..', // y=22 (scalloped lower wing edge!)
  '....k.....kczcdk..', // y=23
  '...........kcck...', // y=24
  '............kk....', // y=25
];

// Wing lifted & flared high for inhale/breath (one-shot cast F0/F1/F2: reaches y=4 -> 16px overhang!)
const DRAGON_WING_FLARE: readonly string[] = [
  '....kk............', // y=4
  '...kwjk...........', // y=5
  '..kcdefkkk........', // y=6
  '.kcdssrqdekk......', // y=7
  'kcdssrrqppdekk....', // y=8
  'kcrsrrqqppzcdkk...', // y=9
  'kcrrqqppzqrqqdkk..', // y=10
  'kcpqqppzqrrsqqdkk.', // y=11
  'kcpqppzqrrsqppcdk.', // y=12
  '.kcpzzqrrqqppzcdk.', // y=13
  '.kcpzqrrqqppzqrdk.', // y=14
  '..kczqrqqppzqrrdk.', // y=15
  '..kczqqpppzqrqqdk.', // y=16
  '...kczpppkzqppcdk.', // y=17
  '...kckk..kczpcdk..', // y=18
  '....k.....kczcdk..', // y=19
  '...........kcck...', // y=20
];

// ── Hand-Painted Coiled Drake Body, Ribbed Belly, Foreclaws, Hind Legs & Tail ─

// Ready coiled body (headless & wingless; origin (0, 19), rows cover y=19..47, strict 40 wide!)
const DRAGON_BODY_READY: readonly string[] = [
  '..................kkkkk.................', // 19 (muscular S-curved neck)
  '.................kbcdefk................', // 20
  '................kbcdefgik...............', // 21
  '...............kbcdefghjk...............', // 22
  '..............kbcdeefghwjk..............', // 23 (golden ribbed belly plates start)
  '.............kbcdeedzghijk..............', // 24
  '............kbcdeedczghwjk..............', // 25
  '...........kbcdeedcbzghijk..............', // 26 (broad scaled chest + forelimb shoulder)
  '..........kbcdeedcbazghwjkk.............', // 27
  '.........kbcdeedcbazghijcdekk...........', // 28 (reaching clawed forelimbs)
  '........kbcdeedcbazghwjkbcdefk..........', // 29
  '........kbcdddcbbazghijkkbcdek..........', // 30
  '.......kbcdddcbbaazghwjk.kwkwk..........', // 31 (ivory foreclaws!)
  '.......kabcddcbbaazghijk..kkk...........', // 32
  '..kk....kabcddcbbaazghjk................', // 33 (curled barbed tail rising behind-left!)
  '.kwjk...kabcddccbbazghik................', // 34
  '.kcdek...kabcddccbbzghk.................', // 35
  '..kcdck..kbcdeedcbabbbk.................', // 36 (powerful coiled haunch & hind thighs)
  '..kbcdek.kbcdefedcbzbcdek...............', // 37
  '...kbcdekbcdeedcbazkbcdefk..............', // 38
  '....kbcddbcdddcbaz..kbcdek..............', // 39
  '.....kbbbbcddcbaz...kbcddk..............', // 40
  '......kkkkbcddcbk....kbcddk.............', // 41
  '.........kbcdecdk....kbcdecdk...........', // 42 (digitigrade ankles)
  '.........kbcdccdk....kbcdccdk...........', // 43
  '........kbcdeccdk....kbcdeccdk..........', // 44
  '.......kwjbcddwjk...kwjbcddwjwk.........', // 45 (3 ivory talons gripping ground!)
  '.......kijbcddijk...kijbcddijik.........', // 46
  '.......kkkkkkkkkk...kkkkkkkkkkk.........', // 47 (grounded sole outline on row 47!)
];

// Stalking stride A (move F0/F2: hind legs striding wide, tail whipping)
const DRAGON_BODY_MOVE_A: readonly string[] = [
  '...................kkkkk................', // 19
  '..................kbcdefk...............', // 20
  '.................kbcdefgik..............', // 21
  '................kbcdefghjk..............', // 22
  '...............kbcdeefghwjk.............', // 23
  '..............kbcdeedzghijk.............', // 24
  '.............kbcdeedczghwjk.............', // 25
  '............kbcdeedcbzghijk.............', // 26
  '...........kbcdeedcbazghwjkk............', // 27
  '..........kbcdeedcbazghijcdekk..........', // 28
  '.........kbcdeedcbazghwjkbcdefk.........', // 29
  '.........kbcdddcbbazghijkkbcdek.........', // 30
  '........kbcdddcbbaazghwjk.kwkwk.........', // 31
  '........kabcddcbbaazghijk..kkk..........', // 32
  '.kk.....kabcddcbbaazghjk................', // 33
  'kwjk....kabcddccbbazghik................', // 34
  'kcdek....kabcddccbbzghk.................', // 35
  '.kcdck...kbcdeedcbabbbk.................', // 36
  '..kbcdek.kbcdefedcbzbcdek...............', // 37
  '...kbcdekbcdeedcbazkbcdefk..............', // 38
  '....kbcddbcdddcbaz..kbcdefk.............', // 39
  '.....kbbbbcddcbaz....kbcddk.............', // 40
  '......kkkkbcddcbk.....kbcddk............', // 41
  '........kbcdecdk......kbcdecdk..........', // 42
  '.......kbcdccdk........kbcdccdk.........', // 43
  '......kbcdeccdk........kbcdeccdk........', // 44
  '.....kwjbcddwjk.......kwjbcddwjwk.......', // 45
  '.....kijbcddijk.......kijbcddijik.......', // 46
  '.....kkkkkkkkkk.......kkkkkkkkkkk.......', // 47
];

// Passing stride (move F1/F3: coiled mid-step)
const DRAGON_BODY_MOVE_PASS: readonly string[] = [
  '..................kkkkk.................', // 19
  '.................kbcdefk................', // 20
  '................kbcdefgik...............', // 21
  '...............kbcdefghjk...............', // 22
  '..............kbcdeefghwjk..............', // 23
  '.............kbcdeedzghijk..............', // 24
  '............kbcdeedczghwjk..............', // 25
  '...........kbcdeedcbzghijk..............', // 26
  '..........kbcdeedcbazghwjkk.............', // 27
  '.........kbcdeedcbazghijcdekk...........', // 28
  '........kbcdeedcbazghwjkbcdefk..........', // 29
  '........kbcdddcbbazghijkkbcdek..........', // 30
  '.......kbcdddcbbaazghwjk.kwkwk..........', // 31
  '.......kabcddcbbaazghijk..kkk...........', // 32
  '...kk...kabcddcbbaazghjk................', // 33
  '..kwjk..kabcddccbbazghik................', // 34
  '..kcdek..kabcddccbbzghk.................', // 35
  '...kcdck.kbcdeedcbabbbk.................', // 36
  '...kbcdekkbcdefedcbzbcdek...............', // 37
  '....kbcdebcdeedcbazkbcdefk..............', // 38
  '.....kbbbbcdddcbaz.kbcdek...............', // 39
  '......kkkkbcddcbk..kbcddk...............', // 40
  '..........kbcdecdk.kbcddk...............', // 41
  '..........kbcdccdkkbcdecdk..............', // 42
  '..........kbcdeccdkbcdccdk..............', // 43
  '..........kbcdeccdkbcdecck..............', // 44
  '.........kwjbcddwjkwjbcddwk.............', // 45
  '.........kijbcddijkijbcddik.............', // 46
  '.........kkkkkkkkkkkkkkkkkk.............', // 47
];

// ── Hand-Painted Sculpted Dragonfire Breath (64x48 one-shot!) ────────────────

// Cast F1: Initial roaring jet from open jaws (stamped at (34, 15) -> reaches x=44)
const DRAGON_FIRE_1: readonly string[] = [
  '.....m....',
  '...mnom...',
  '.mnovvon..',
  'novvvvonm.',
  '.mnovvon..',
  '...mnom...',
  '....m.....',
];

// Cast F2 (CONTACT): Full roaring dragonfire torrent reaching x=51 (+12 px sideways reach!)
// Stamped at (33, 13) -> covers x=33..51, y=13..25! Body stays completely grounded inside 40x48!
const DRAGON_FIRE_2: readonly string[] = [
  '...........m......', // y=13
  '.......m..mn..n...', // y=14
  '.....mnonmnom.....', // y=15
  '...mnovvononm..o..', // y=16
  '.mnovvvovvononm...', // y=17
  'novvvvvvvovvvonm..', // y=18
  'ovvvvvvvvvvvvonom.', // y=19 (blazing white-gold fire jet to x=51!)
  'novvvvvvvovvvonm..', // y=20
  '.mnovvvovvononm...', // y=21
  '...mnovvononm..n..', // y=22
  '.....mnonmnom.....', // y=23
  '.......m..mn......', // y=24
  '...........m......', // y=25
];

// Cast F3: Dissipating wisps & sparks (strictly back inside x < 40!)
const DRAGON_FIRE_3: readonly string[] = [
  '..n..',
  '....m',
  '.o.n.',
  '..m..',
  'n...o',
];

// ── Hand-Painted Dragon Collapsed Down Poses (NOT a horizontal cigar!) ───────

// Down F0: Collapsing crouch, wings drooping, head lowered
const DRAGON_DOWN_0: readonly string[] = [
  '........................................', // 20
  '........................................', // 21
  '......kk................................', // 22
  '.....kwjk...............................', // 23
  '....kcdefkk........kk...................', // 24
  '...kcdsrqdekk.....kwjk..................', // 25
  '..kcdsrrqppdekk....kijjk..kkkkk.........', // 26
  '..kcrsrqqppzcdkk....khijjbcdeefkk.......', // 27
  '...kcrqqppzqrqdkk....kkhibcdefedckk.....', // 28
  '...kcpqppzqrrsqdkk...kbcdecdakkkdefdk...', // 29
  '....kcpzzqrrqqppcdk.kbcdeecdkokkcdeedk..', // 30
  '....kczqrqqppzqrddkkbcdeedzghijkcdecck..', // 31
  '.....kczqqppzbcdeedbcdeedczghwjkccddk...', // 32
  '..kk..kczppkbcdeedcbzghijkzghijkwkwk....', // 33
  '.kwjk..kckkbcdeedcbazghwjkbcdefkhhh.....', // 34
  '.kcdek...kbcdddcbbaazghijkkbcdek........', // 35
  '..kcdck..kabcddcbbaazghwjk.kwkwk........', // 36
  '..kbcdek.kabcddccbbazghijk..kkk.........', // 37
  '...kbcdekbcdeedcbabbbk..................', // 38
  '....kbcddbcdefedcbzbcdek................', // 39
  '.....kbbbbcdeedcbazkbcdefk..............', // 40
  '......kkkkbcdddcbaz.kbcddk..............', // 41
  '.........kbcdecdbk...kbcddk.............', // 42
  '........kbcdccddk....kbcdecdk...........', // 43
  '........kbcdeccdk....kbcdccdk...........', // 44
  '.......kwjbcddwjk...kwjbcddwjwk.........', // 45
  '.......kijbcddijk...kijbcddijik.........', // 46
  '.......kkkkkkkkkk...kkkkkkkkkkk.........', // 47
];

// Down F1: Distinct curled-up fallen wyrm — coiled crimson body, folded tattered wing draped over flank,
// horned head resting low-right with closed eye, barbed tail curled around back!
// Origin (0, 31), rows cover y=31..47 (17 rows)
const DRAGON_DOWN_1: readonly string[] = [
  '........................................', // 31
  '.............kkkkkk.....................', // 32 (folded wing crest draped over coiled back)
  '..........kkkwjccdefkk..................', // 33
  '........kkcdssrrqppdekk.................', // 34
  '......kkcdsrrqqppzqrrdkk................', // 35
  '.....kbcdeedrqqppzqrrqdkk...kk..........', // 36 (swept horn on resting head!)
  '....kbcdefedzppzzqrrqppdkk.kwjk.........', // 37
  '..kkbcdeedcbczpzqrqqppcdk.kijjkkkkk.....', // 38
  '.kwjkbcddcbbaakzqppzbcdekkhijbcdeefkk...', // 39 (resting horned dragon head at x=25..38!)
  '.kcdekabcddcbbaakzbcdeedcbhbcdefedckk...', // 40
  '..kcdckabcddccbbabcdeedzghcdakkkdefdk...', // 41
  '..kbcdekkbcdeedcbzghwjkghicdkkkkcdeedk..', // 42 (closed eye!)
  '...kbcdekkbcdefedzghijkghwbccddbcdecck..', // 43
  '....kbcddkkbcdeedzghwjkghikbcddccddcck..', // 44
  '.....kbbbkwjbcddwjghijkghikabckwkwwkwk..', // 45 (curled claws & resting fanged jaw)
  '......kkkkijbcddijghijkghikabghijjhhkk..', // 46
  '.........kkkkkkkkkkkkkkkkkkkkkkkkkkkk...', // 47 (grounded curled outline on row 47!)
];

function stampDragon(opts: {
  readonly body: readonly string[];
  readonly bodyY: number;
  readonly wing?: { readonly rows: readonly string[]; readonly x: number; readonly y: number };
  readonly head?: { readonly rows: readonly string[]; readonly x: number; readonly y: number };
  readonly fire?: { readonly rows: readonly string[]; readonly x: number; readonly y: number };
}): SpriteFrame {
  const c = new PaintCanvas();
  if (opts.wing) c.stamp(opts.wing.rows, opts.wing.x, opts.wing.y);
  c.stamp(opts.body, 0, opts.bodyY);
  if (opts.head) c.stamp(opts.head.rows, opts.head.x, opts.head.y);
  if (opts.fire) c.stamp(opts.fire.rows, opts.fire.x, opts.fire.y);
  return c.trim();
}

/** Builds the hand-painted 'dragon' enemy sprite document (icon 'dragon'). */
export function buildPaintedDragonDoc(): SpriteEnemyDoc {
  const clipsSpec: readonly { readonly name: 'idle' | 'move' | 'cast' | 'hurt' | 'down'; readonly frames: readonly SpriteFrame[]; readonly contact?: number }[] = [
    {
      name: 'idle',
      frames: [
        stampDragon({ body: DRAGON_BODY_READY, bodyY: 19, wing: { rows: DRAGON_WING_IDLE, x: 2, y: 9 }, head: { rows: DRAGON_HEAD_IDLE, x: 17, y: 11 } }),
        stampDragon({ body: DRAGON_BODY_READY, bodyY: 19, wing: { rows: DRAGON_WING_IDLE, x: 2, y: 8 }, head: { rows: DRAGON_HEAD_IDLE, x: 17, y: 10 } }),
        stampDragon({ body: DRAGON_BODY_READY, bodyY: 19, wing: { rows: DRAGON_WING_IDLE, x: 3, y: 8 }, head: { rows: DRAGON_HEAD_IDLE, x: 18, y: 10 } }),
        stampDragon({ body: DRAGON_BODY_READY, bodyY: 19, wing: { rows: DRAGON_WING_IDLE, x: 2, y: 9 }, head: { rows: DRAGON_HEAD_IDLE, x: 17, y: 11 } }),
      ],
    },
    {
      name: 'move',
      frames: [
        stampDragon({ body: DRAGON_BODY_MOVE_A, bodyY: 19, wing: { rows: DRAGON_WING_IDLE, x: 3, y: 9 }, head: { rows: DRAGON_HEAD_IDLE, x: 18, y: 11 } }),
        stampDragon({ body: DRAGON_BODY_MOVE_PASS, bodyY: 19, wing: { rows: DRAGON_WING_IDLE, x: 2, y: 8 }, head: { rows: DRAGON_HEAD_IDLE, x: 17, y: 10 } }),
        stampDragon({ body: DRAGON_BODY_MOVE_A, bodyY: 19, wing: { rows: DRAGON_WING_IDLE, x: 3, y: 8 }, head: { rows: DRAGON_HEAD_IDLE, x: 18, y: 10 } }),
        stampDragon({ body: DRAGON_BODY_MOVE_PASS, bodyY: 19, wing: { rows: DRAGON_WING_IDLE, x: 2, y: 8 }, head: { rows: DRAGON_HEAD_IDLE, x: 17, y: 10 } }),
      ],
    },
    {
      name: 'cast',
      contact: 2,
      frames: [
        // F0: Inhale & rear back — wings flare high (y=5), glowing open jaws inside 40x48
        stampDragon({ body: DRAGON_BODY_READY, bodyY: 19, wing: { rows: DRAGON_WING_FLARE, x: 1, y: 5 }, head: { rows: DRAGON_HEAD_BREATH, x: 15, y: 10 } }),
        // F1: Neck lunges forward, initial flame bursts to x=44
        stampDragon({
          body: DRAGON_BODY_MOVE_A,
          bodyY: 19,
          wing: { rows: DRAGON_WING_FLARE, x: 2, y: 4 },
          head: { rows: DRAGON_HEAD_BREATH, x: 18, y: 11 },
          fire: { rows: DRAGON_FIRE_1, x: 34, y: 16 },
        }),
        // F2 (CONTACT): Full roaring dragonfire jet reaching x=51 (+12 px sideways reach!)
        stampDragon({
          body: DRAGON_BODY_MOVE_A,
          bodyY: 19,
          wing: { rows: DRAGON_WING_FLARE, x: 2, y: 4 },
          head: { rows: DRAGON_HEAD_BREATH, x: 18, y: 11 },
          fire: { rows: DRAGON_FIRE_2, x: 33, y: 13 },
        }),
        // F3: Dissipate wisps — strictly back inside 40x48!
        stampDragon({
          body: DRAGON_BODY_READY,
          bodyY: 19,
          wing: { rows: DRAGON_WING_IDLE, x: 2, y: 9 },
          head: { rows: DRAGON_HEAD_IDLE, x: 17, y: 11 },
          fire: { rows: DRAGON_FIRE_3, x: 34, y: 17 },
        }),
      ],
    },
    {
      name: 'hurt',
      frames: [
        stampDragon({ body: DRAGON_BODY_READY, bodyY: 19, wing: { rows: DRAGON_WING_IDLE, x: 1, y: 10 }, head: { rows: DRAGON_HEAD_HURT, x: 14, y: 11 } }),
        stampDragon({ body: DRAGON_BODY_READY, bodyY: 19, wing: { rows: DRAGON_WING_IDLE, x: 2, y: 9 }, head: { rows: DRAGON_HEAD_HURT, x: 16, y: 11 } }),
      ],
    },
    {
      name: 'down',
      frames: [
        stampDragon({ body: DRAGON_DOWN_0, bodyY: 20 }),
        stampDragon({ body: DRAGON_DOWN_1, bodyY: 31 }),
      ],
    },
  ];

  const allRaw: SpriteFrame[] = [];
  const spans: { readonly name: 'idle' | 'move' | 'cast' | 'hurt' | 'down'; readonly start: number; readonly len: number; readonly contact: number | undefined }[] = [];
  for (const c of clipsSpec) {
    spans.push({ name: c.name, start: allRaw.length, len: c.frames.length, contact: c.contact });
    for (const f of c.frames) allRaw.push(f);
  }
  const { pool, indices } = dedupPaintFrames(allRaw);
  const clips: Record<string, { readonly frames: readonly number[]; readonly contact?: number }> = {};
  for (const sp of spans) {
    const frames = indices.slice(sp.start, sp.start + sp.len);
    clips[sp.name] = sp.contact !== undefined ? { frames, contact: sp.contact } : { frames };
  }

  return {
    kind: 'enemy',
    id: 'enemy-dragon',
    icon: 'dragon',
    density: 'fine',
    grid: { w: 40, h: 48, scale: 1 },
    feet: { x: 20, y: 48 },
    groundWidth: 30,
    palette: DRAGON_PALETTE,
    frames: pool,
    clips,
  };
}
