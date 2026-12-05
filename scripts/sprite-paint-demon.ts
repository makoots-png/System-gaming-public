// sprite-paint-demon.ts: original hand-painted pixel art for enemy 'demon' (icon 'horns')
// in Wesnoth-style front-3/4 tactical fantasy language for #04070f.
// Zero procedural shape math: every pixel is placed explicitly by hand in ASCII grids.
// Standing clips (idle, move, hurt, down): strict 40x48 (x in [0, 39], y in [8, 47]).
// One-shot clip (cleave): 64x48 on the same feet {x:20,y:48} (x in [-12, 51], y in [0, 47]), last frame inside 40.
import {
  type SpriteEnemyDoc,
  type SpriteFrame,
  type SpritePalette,
} from '../src/core/registry/sprites/types.ts';
import { PaintCanvas, dedupPaintFrames } from './sprite-import.ts';

// 24-entry high-contrast hue-shifted palette (<= 36)
const DEMON_PALETTE: SpritePalette = {
  k: { kind: 'fixed', hex: '#090610' }, // deep abyssal ink outline
  z: { kind: 'fixed', hex: '#1c0c14' }, // internal warm occlusion
  // Crimson-ember fiend hide (5 stops)
  a: { kind: 'fixed', hex: '#3d0c16' },
  b: { kind: 'fixed', hex: '#701622' },
  c: { kind: 'fixed', hex: '#ad282e' },
  d: { kind: 'fixed', hex: '#e04f3d' },
  e: { kind: 'fixed', hex: '#ff8e66' },
  // Obsidian-violet plate armor with bright metallic speculars (5 stops)
  p: { kind: 'fixed', hex: '#181426' },
  q: { kind: 'fixed', hex: '#2d2745' },
  r: { kind: 'fixed', hex: '#4f4670' },
  s: { kind: 'fixed', hex: '#857ca8' },
  t: { kind: 'fixed', hex: '#d0cce8' },
  // Curved ivory-bone bull horns & fangs (4 stops)
  h: { kind: 'fixed', hex: '#593f2e' },
  i: { kind: 'fixed', hex: '#997250' },
  j: { kind: 'fixed', hex: '#d9b584' },
  w: { kind: 'fixed', hex: '#fff2d6' },
  // Molten furnace fissures, glowing eyes & cleaver hot edge (5 stops)
  f: { kind: 'fixed', hex: '#8f1c12' },
  g: { kind: 'fixed', hex: '#d94814' },
  m: { kind: 'fixed', hex: '#ff8c1a' },
  n: { kind: 'fixed', hex: '#ffd24c' },
  v: { kind: 'fixed', hex: '#fffbe0' },
  // Leather wrap & straps (2 stops)
  u: { kind: 'fixed', hex: '#382018' },
  y: { kind: 'fixed', hex: '#693f2e' },
};

// ── Hand-Painted Modular Demon Head (19x11, heavy curved warlord bull horns + glowing eyes) ──
const DEMON_HEAD: readonly string[] = [
  '..kk...........kk..', // ry=0 (inward-sweeping bull horn tips at y=10!)
  '.kwwk.........kwwk.', // ry=1
  'kjjwk..kkkkk..kwjjk', // ry=2
  'kijjk.bcdeedk.kjjik', // ry=3
  '.khijkbcdeedckjihk.', // ry=4 (thick curved ivory horn bases!)
  '..kkhbcakkkakbhkk..', // ry=5 (heavy armored brow)
  '....kbcknvkknvk....', // ry=6 (blazing molten eyes)
  '....kaccdedcbbk....', // ry=7
  '....kawkwwkwbak....', // ry=8 (fanged snarl)
  '.....kbbccbbak.....', // ry=9 (broad jaw seated solidly on shoulders)
  '......kkkkkkk......', // ry=10
];

const DEMON_HEAD_ROAR: readonly string[] = [
  '..kk...........kk..',
  '.kwwk.........kwwk.',
  'kjjwk..kkkkk..kwjjk',
  'kijjk.bcdeedk.kjjik',
  '.khijkbcdeedckjihk.',
  '..kkhbcakkkakbhkk..',
  '....kbckvvkknvk....',
  '....kaccdedcbbk....',
  '....kawfggggfwk....',
  '.....kawkwwkwk.....',
  '......kkkkkkk......',
];

const DEMON_HEAD_HURT: readonly string[] = [
  '...kk.........kk...',
  '..kwwk.......kwwk..',
  '.kjjwk.kkkkk.kwjjk.',
  '..khjkbcdeedkkhjk..',
  '...kkbcakkkakbkk...',
  '....kbckkkknkk.....',
  '....kaccdedbbk.....',
  '.....kbbccbbk......',
  '......kkkkkk.......',
];

// ── Hand-Painted Demon Standing Body (headless; origin (0, 18), rows cover y=18..47) ──
const DEMON_BODY_READY: readonly string[] = [
  '.........kk.......kk....................', // 18 (spiked pauldron tips)
  '.......kktsk....kktsk...................', // 19
  '......kpqrstkkkkpqrstk..................', // 20 (broad obsidian-violet armored pauldrons)
  '.....kpqrsttqbcdeqrstpk.................', // 21
  '.....kpqrssqbcdedqrrspk.................', // 22
  '.....kppqrrbcdfmncqrrpk.................', // 23 (molten chest furnace core)
  '......kppqkbcgmnvdcqppk.................', // 24
  '......kbcdebcgmnvdcbbck.................', // 25 (muscular crimson arms + furnace chest)
  '......kbcdcbcfmmgdcbbcdkk...............', // 26
  '......kabcbbzaccbbzzbbcdek..............', // 27 (far arm bracing forward-right)
  '.......kabcbbkbbcckkbbcdck..............', // 28
  '.......kpqrsskppppk.kabbck..............', // 29 (bracer + armored belt)
  '.......kpqrstkuyuyk..kkkk...............', // 30 (belt + near weapon hand at x=12..15)
  '........kpqrkbfggfbk....................', // 31 (crimson war-faulds + loinplate)
  '........kbcdebcddcbk....................', // 32
  '.........kkk.kabbck.kk..................', // 33
  '...........kpqrrqk.kpqrrk...............', // 34 (heavy armored thighs)
  '..........kpqrstpk.kpqrstk..............', // 35
  '..........kpqrsspk.kpqrssk..............', // 36
  '.........kpqrstqpk..kpqrstk.............', // 37 (spiked knee guards)
  '.........kpqrrqqpk..kpqrrqk.............', // 38
  '.........kppqrrqpk..kppqrrk.............', // 39
  '........kpqrstqpk....kpqrstk............', // 40 (war greaves)
  '........kpqrssqpk....kpqrssk............', // 41
  '.......kpqqrrrqpk....kpqqrrqk...........', // 42
  '.......kpqrsttqpk....kpqrsttqk..........', // 43
  '......kpqqrrssqpk....kpqqrrssqk.........', // 44
  '......kppqqrrrqpk....kppqqrrrqqk........', // 45
  '......kpppqqrrppk....kpppqqrrppk........', // 46
  '......kkkkkkkkkkk....kkkkkkkkkkk........', // 47 (grounded sole outline on row 47!)
];

// Heavy Abyssal Greataxe held UP-FORWARD-RIGHT in open dark space — completely clear of the legs!
// Origin (15, 13), covers x=15..37, y=13..33 (long wood/iron haft from near hand up to broad glowing axe head!)
const CLEAVER_READY: readonly string[] = [
  '.............kkkkk....', // 13 (top axe horn)
  '............ksttfgk...', // 14
  '...........krsstfmnk..', // 15 (broad steel bevel + molten edge!)
  '..........kqrssstfmnk.', // 16
  '.........kppqrrstfgmvk', // 17
  '........kppqqrrstfgmvk', // 18
  '........kppqqrrstfmnk.', // 19
  '.........kppqrrstfmnk.', // 20
  '.........kykkqrrstfgk.', // 21 (axe notch!)
  '........kyuk.kkppfgk..', // 22
  '.......kyuk.....kkk...', // 23 (long battleaxe haft)
  '......kyuk............', // 24
  '.....kyuk.............', // 25
  '....kyuk..............', // 26
  '...kyuk...............', // 27
  '..kyuk................', // 28 (near hand grip)
  '.kyuk.................', // 29
  'kppk..................', // 30 (iron pommel)
  '.kk...................', // 31
];

// Demon Move A (wide heavy stomp right)
const DEMON_BODY_MOVE_A: readonly string[] = [
  '..........kk.......kk...................', // 18
  '........kktsk....kktsk..................', // 19
  '.......kpqrstkkkkpqrstk.................', // 20
  '......kpqrsttqbcdeqrstpk................', // 21
  '......kpqrssqbcdedqrrspk................', // 22
  '......kppqrrbcdfmncqrrpk................', // 23
  '.......kppqkbcgmnvdcqppk................', // 24
  '.......kbcdebcgmnvdcbbck................', // 25
  '.......kbcdcbcfmmgdcbbcdkk..............', // 26
  '.......kabcbbzaccbbzzbbcdek.............', // 27
  '........kabcbbkbbcckkbbcdck.............', // 28
  '........kpqrsskppppk.kabbck.............', // 29
  '........kpqrstkuyuyk..kkkk..............', // 30
  '.........kpqrkbfggfbk...................', // 31
  '.........kbcdebcddcbk...................', // 32
  '..........kkk.kabbck....................', // 33
  '..........kpqrrqk..kpqrrk...............', // 34
  '.........kpqrstpk...kpqrstk.............', // 35
  '........kpqrsspk.....kpqrssk............', // 36
  '.......kpqrstqpk......kpqrstk...........', // 37
  '.......kpqrrqqpk.......kpqrrqk..........', // 38
  '......kppqrrqpk........kppqrrk..........', // 39
  '.....kpqrstqpk..........kpqrstk.........', // 40
  '.....kpqrssqpk..........kpqrssk.........', // 41
  '....kpqqrrrqpk..........kpqqrrqk........', // 42
  '....kpqrsttqpk..........kpqrsttqk.......', // 43
  '...kpqqrrssqpk..........kpqqrrssqk......', // 44
  '...kppqqrrrqpk..........kppqqrrrqqk.....', // 45
  '...kpppqqrrppk..........kpppqqrrppk.....', // 46
  '...kkkkkkkkkkk..........kkkkkkkkkkk.....', // 47
];

// Demon Move Pass (heavy central gathering stride)
const DEMON_BODY_MOVE_PASS: readonly string[] = [
  '.........kk.......kk....................', // 18
  '.......kktsk....kktsk...................', // 19
  '......kpqrstkkkkpqrstk..................', // 20
  '.....kpqrsttqbcdeqrstpk.................', // 21
  '.....kpqrssqbcdedqrrspk.................', // 22
  '.....kppqrrbcdfmncqrrpk.................', // 23
  '......kppqkbcgmnvdcqppk.................', // 24
  '......kbcdebcgmnvdcbbck.................', // 25
  '......kbcdcbcfmmgdcbbcdkk...............', // 26
  '......kabcbbzaccbbzzbbcdek..............', // 27
  '.......kabcbbkbbcckkbbcdck..............', // 28
  '.......kpqrsskppppk.kabbck..............', // 29
  '.......kpqrstkuyuyk..kkkk...............', // 30
  '........kpqrkbfggfbk....................', // 31
  '........kbcdebcddcbk....................', // 32
  '.........kkk.kabbck.....................', // 33
  '...........kpqrrqrrk....................', // 34
  '..........kpqrstqrstk...................', // 35
  '..........kpqrssqrssk...................', // 36
  '..........kpqrstqrstk...................', // 37
  '..........kpqrrqqrrqk...................', // 38
  '..........kppqrrpqrrk...................', // 39
  '..........kpqrstqrstk...................', // 40
  '..........kpqrssqrssk...................', // 41
  '.........kpqqrrrqrrqk...................', // 42
  '.........kpqrsttqrstqk..................', // 43
  '.........kpqqrrssrssqk..................', // 44
  '.........kppqqrrrqrrqqk.................', // 45
  '.........kpppqqrrprrppk.................', // 46
  '.........kkkkkkkkkkkkkk.................', // 47
];

// ── Hand-Painted Demon Cleave (64x48 one-shot, 5 frames, contact = 2) ────────

// Cleave F0: Massive backswing — greataxe pulled back left to x=-8!
const CLEAVER_BACKSWING: readonly string[] = [
  '..kkkkk.............', // y=17 (reaches x=-8)
  '.kfmnvvk............', // y=18
  'kfgmnvvpk...........', // y=19
  'kfgmrrqppk..........', // y=20
  '.kffrrssqpk.........', // y=21
  '..kkrrsttqpk........', // y=22
  '....kkttsrqpk.......', // y=23
  '......kktsrqpk......', // y=24
  '........kksrqpk.....', // y=25
  '..........kppkkk....', // y=26
  '............kkyuk...', // y=27
  '..............kyuk..', // y=28
  '...............kk...', // y=29
];

// Cleave F1: Towering overhead broad battleaxe raise (blade reaches y=1 -> 19 px overhang!)
const CLEAVER_OVERHEAD: readonly string[] = [
  '...kkkkkkk......', // y=1
  '..kfmnvvttkkk...', // y=2 (razor molten upper edge + broad steel axe head!)
  '.kfgmnvrssttkk..', // y=3
  'kfgmrrrsssttpk..', // y=4
  'kffrrqqrrssqpk..', // y=5
  '.kffqqppqqqppk..', // y=6
  '..kkkppkkyukkk..', // y=7
  '........kyuk....', // y=8
  '........kyuk....', // y=9
  '........kyuk....', // y=10
  '........kyuk....', // y=11
  '........kyuk....', // y=12
  '........kyuk....', // y=13
  '........kyuk....', // y=14
  '........kppk....', // y=15
  '.........kk.....', // y=16
];

// Cleave F1 body (arms raised up gripping overhead shaft)
const DEMON_BODY_OVERHEAD: readonly string[] = [
  '.........kk....kkk.kk...................', // 18
  '.......kktskkbcdekktsk..................', // 19
  '......kpqrstkbcdekpqrstk................', // 20
  '.....kpqrsttqbcdeqrstpk.................', // 21
  '.....kpqrssqbcdedqrrspk.................', // 22
  '.....kppqrrbcdfmncqrrpk.................', // 23
  '......kppqkbcgmnvdcqppk.................', // 24
  '.......kzzkbcgmnvdcbbk..................', // 25
  '........kkkbcfmmgdcbbk..................', // 26
  '.........kbbzaccbbzzbk..................', // 27
  '..........kbbkbbcckkbk..................', // 28
  '..........kpqkppppk.....................', // 29
  '..........kpqkuyuyk.....................', // 30
  '..........kbfggfbk......................', // 31
  '..........kbcddcbk......................', // 32
  '...........kabbck.......................', // 33
  '..........kpqrrqk.kpqrrk................', // 34
  '.........kpqrstpk..kpqrstk..............', // 35
  '.........kpqrsspk...kpqrssk.............', // 36
  '........kpqrstqpk....kpqrstk............', // 37
  '........kpqrrqqpk.....kpqrrqk...........', // 38
  '........kppqrrqpk.....kppqrrk...........', // 39
  '.......kpqrstqpk.......kpqrstk..........', // 40
  '.......kpqrssqpk.......kpqrssk..........', // 41
  '......kpqqrrrqpk.......kpqqrrqk.........', // 42
  '......kpqrsttqpk.......kpqrsttqk........', // 43
  '.....kpqqrrssqpk.......kpqqrrssqk.......', // 44
  '.....kppqqrrrqpk.......kppqqrrrqqk......', // 45
  '.....kpppqqrrppk.......kpppqqrrppk......', // 46
  '.....kkkkkkkkkkk.......kkkkkkkkkkk......', // 47
];

// Cleave F2 (CONTACT): Heavy forward lunge body (arm slamming right to x=32)
const DEMON_BODY_CLEAVE_2: readonly string[] = [
  '............kk.......kk.................', // 18
  '..........kktsk....kktsk................', // 19
  '.........kpqrstkkkkpqrstk...............', // 20
  '........kpqrsttqbcdeqrstpk..............', // 21
  '........kpqrssqbcdedqrrspk..............', // 22
  '........kppqrrbcdfmncqrrpk..............', // 23
  '.........kppqkbcgmnvdcqppk..............', // 24
  '.........kbcdebcgmnvdcbbcdkk............', // 25
  '..........kbcbbcfmmgdcbbcdedk...........', // 26
  '...........kabbzaccbbzzkpqrstk..........', // 27 (extended slamming arm to x=31)
  '............kkbkbbcckk.kpqrstk..........', // 28
  '..............kppppk....kbcdek..........', // 29
  '..............kuyuyk.....kkkk...........', // 30
  '.............kbfggfbk...................', // 31
  '.............kbcddcbk...................', // 32
  '..............kabbck....................', // 33
  '...........kpqrrqk..kpqrrk..............', // 34
  '..........kpqrstpk...kpqrstk............', // 35
  '.........kpqrsspk.....kpqrssk...........', // 36
  '........kpqrstqpk......kpqrstk..........', // 37
  '........kpqrrqqpk.......kpqrrqk.........', // 38
  '.......kppqrrqpk.........kppqrrk........', // 39
  '......kpqrstqpk...........kpqrstk.......', // 40
  '......kpqrssqpk...........kpqrssk.......', // 41
  '.....kpqqrrrqpk...........kpqqrrqk......', // 42
  '.....kpqrsttqpk...........kpqrsttqk.....', // 43
  '....kpqqrrssqpk...........kpqqrrssqk....', // 44
  '....kppqqrrrqpk...........kppqqrrrqqk...', // 45
  '....kpppqqrrppk...........kpppqqrrppk...', // 46
  '....kkkkkkkkkkk...........kkkkkkkkkkk...', // 47
];

// Cleave F2 (CONTACT): Heavy notched battleaxe slamming to x=51 (+12 px reach!) + THIN SHARP MOLTEN ARC SMEAR!
// Stamped at (27, 6) -> covers x=27..51, y=6..36; demon face stays 100% CLEAR!
const CLEAVER_CLEAVE_2: readonly string[] = [
  '.....g...................', // y=6  (thin fiery upper smear tail)
  '.......gm................', // y=7
  '.........gmn.............', // y=8
  '...........mnv...........', // y=9
  '.............mnv.........', // y=10
  '...............mnv.......', // y=11
  '.................mnv.....', // y=12
  '..................mnv....', // y=13
  '...................mnv...', // y=14
  '....................mnv..', // y=15
  '.....................mnv.', // y=16
  '......................mnv', // y=17
  '......................mnv', // y=18
  '.......................nv', // y=19
  '.......................nv', // y=20
  '......................mnv', // y=21
  '...............kkk...kmnv', // y=22 (broad gleaming battleaxe head!)
  '..............ksttk.ktmnv', // y=23
  '...kk........krssttkttmnv', // y=24
  '..kyuk......kqrssssttfmnv', // y=25
  '.kyuyuykkkkkppqrrssttfmnv', // y=26 (heavy haft + broad notched axe head slamming to x=51!)
  'kppkyuyuyuyyppqqrrsttfmv.', // y=27
  '.kk.kkkkkkkkppqqrrstfgmv.', // y=28
  '............kkppqrrgfmnv.', // y=29
  '..............kkppgfmnv..', // y=30
  '................kfgmn....', // y=31
  '...............fgmn......', // y=32
  '.............fgm.........', // y=33
  '..........fgm............', // y=34
  '.......fg................', // y=35
];

// Cleave F3: Grounded heavy follow-through low-right (reaches x=46, cooling ember sparks)
const CLEAVER_CLEAVE_3: readonly string[] = [
  '.................m....', // y=25
  '..................n...', // y=26
  '.................g....', // y=27
  '..kk..................', // y=28
  '.kyuk.................', // y=29
  'kyukk.................', // y=30
  '.kkkppk...............', // y=31
  '....kpqrkkk...........', // y=32
  '.....kpqrstkkkk.......', // y=33
  '......kpqrsttttkkk....', // y=34
  '.......kpqrrssstttkk..', // y=35
  '........kpqqrrsssttkk.', // y=36
  '.........kppqqrrrstfgk', // y=37
  '..........kkppqrrgfmnk', // y=38
  '............kkppgfmnvk', // y=39
  '..............kkfgmnk.', // y=40
  '................kkkk..', // y=41
];

// ── Hand-Painted Demon Hurt & Collapsed Down Poses (NOT a horizontal cigar!) ──

const DEMON_BODY_HURT: readonly string[] = [
  '.......kk.......kk......................', // 18
  '.....kktsk....kktsk.....................', // 19
  '....kpqrstkkkkpqrstk....................', // 20
  '...kpqrsttqbcdeqrstpk...................', // 21
  '...kpqrssqbcdedqrrspk...................', // 22
  '...kppqrrbcdfmncqrrpk...................', // 23
  '....kppqkbcgmnvdcqppk...................', // 24
  '....kbcdebcgmnvdcbbck...................', // 25
  '....kbcdcbcfmmgdcbbcdkk.................', // 26
  '.....kabcbbzaccbbzzbbcdek...............', // 27
  '......kabcbbkbbcckkbbcdck...............', // 28
  '.......kpqrsskppppk.kabbck..............', // 29
  '.......kpqrstkuyuyk..kkkk...............', // 30
  '........kpqrkbfggfbk....................', // 31
  '........kbcdebcddcbk....................', // 32
  '.........kkk.kabbck.....................', // 33
  '..........kpqrrqk.kpqrrk................', // 34
  '.........kpqrstpk.kpqrstk...............', // 35
  '.........kpqrsspk.kpqrssk...............', // 36
  '........kpqrstqpk..kpqrstk..............', // 37
  '........kpqrrqqpk..kpqrrqk..............', // 38
  '........kppqrrqpk..kppqrrk..............', // 39
  '.......kpqrstqpk....kpqrstk.............', // 40
  '.......kpqrssqpk....kpqrssk.............', // 41
  '......kpqqrrrqpk....kpqqrrqk............', // 42
  '......kpqrsttqpk....kpqrsttqk...........', // 43
  '.....kpqqrrssqpk....kpqqrrssqk..........', // 44
  '.....kppqqrrrqpk....kppqqrrrqqk.........', // 45
  '.....kpppqqrrppk....kpppqqrrppk.........', // 46
  '.....kkkkkkkkkkk....kkkkkkkkkkk.........', // 47
];

// Down F0: Heavy stagger onto one knee (origin (0, 21), rows cover y=21..47)
const DEMON_DOWN_0: readonly string[] = [
  '.............kk...........kk............', // 21
  '............kwk..........kwwk...........', // 22
  '............kjk.........kjjwk...........', // 23
  '.............kijk.kkkkk.kijk............', // 24
  '.........kk...khkbcddedckihk...kk.......', // 25
  '.......kktsk...kkbcddedcbkk..kktsk......', // 26
  '......kpqrstkkkkkbcakkkakbkkkpqrstk.....', // 27
  '.....kpqrsttqbcdebckfmkknfkbcdqrstpk....', // 28
  '.....kpqrssqbcdedkaccdedcbkdedqrrspk....', // 29
  '.....kppqrrbcdfmnc.kkkkkkk.mncqrrpk.....', // 30
  '......kppqkbcgmnvdcbbccddcbbdcqppk......', // 31
  '......kbcdebcgfmgdcbbccddcbbcdbbk.......', // 32
  '.......kabcbbzaccbbzzuyuyzzbbcdek.......', // 33
  '........kpqrsskbfggfbkppppk.kbbck.......', // 34
  '........kpqrstkbcddcbkpqrrk..kkk........', // 35
  '.........kpqrrk.kabbckpqrstk............', // 36
  '........kpqrstqk.kpqrrkqrssk............', // 37
  '.......kpqrssqpk.kpqrstkqrrk............', // 38
  '......kpqrsttqpk..kpqrsskqrrk...........', // 39
  '......kpqqrrrqpk..kpqrsttqrrk...........', // 40
  '.....kpqrsttqpk....kpqqrrssqk...........', // 41
  '.....kpqqrrssqk....kpqrsttqqk...........', // 42
  '....kpqqrrssqpk....kpqqrrssqqk..........', // 43
  '....kppqqrrrqpk....kppqqrrrqqk..........', // 44
  '....kpppqqrrppk....kpppqqrrppk..........', // 45
  '....kpppqqrrppk....kpppqqrrppk..........', // 46
  '....kkkkkkkkkkk....kkkkkkkkkkk..........', // 47
];

// Down F1: Distinct collapsed armored ruin — slumped forward on knees/elbows, horned head bowed right, dimmed chest, cleaver fallen beside!
// Origin (0, 29), covers y=29..47 (19 rows)
const DEMON_DOWN_1: readonly string[] = [
  '........................................', // 29
  '........................................', // 30
  '........................................', // 31
  '............kkkkkkk.....................', // 32 (slumped spiked pauldron ridge)
  '..........kkpqrstttkk...................', // 33
  '........kkpqrstssrrqqkk.................', // 34
  '.......kpqrstsqqbcddcbqkk.....kk........', // 35 (bowed bull horn tip!)
  '......kpqrssqqbcdfggfcbqkk...kwwk.......', // 36
  '.....kpqqrrqbcdfggffgfcbbk..kjjwk.......', // 37 (dimmed chest furnace)
  '....kpqqrrqbbccaaabbbccabkk.kijk........', // 38
  '....kppqrrkuyuykbfggfbkbcddckihk........', // 39 (bowed horned demon head at x=22..31!)
  '...kpqrstkppqqkbcddcbkbcdeedcbk.........', // 40
  '...kpqrsskpqrrk.kabbkkbcakkkakbk........', // 41
  '..kpqrsttkpqrstk.kpqrkbckffkkffk.kkk....', // 42 (fallen cleaver blade forward-right)
  '..kpqqrrskpqrssk.kpqrskaccdedcbkksttkk..', // 43
  '.kpqqrrsskpqrstqkkpqrstkawkwwkwkqrrsttk.', // 44
  '.kppqqrrrkppqqrrqkkpqrrskkkkkkkppqqrrfgk', // 45
  '.kpppqqrrkpppqqrrqkkppqqrryyuk.kkppgfmnk', // 46
  '.kkkkkkkkkkkkkkkkkkkkkkkkkkkk....kkkkkk.', // 47 (grounded sole/knee/cleaver outline on row 47!)
];

function stampDemon(
  body: readonly string[],
  bodyY: number,
  head?: { readonly rows: readonly string[]; readonly x: number; readonly y: number },
  cleaver?: { readonly rows: readonly string[]; readonly x: number; readonly y: number },
  cleaverBehind = false,
): SpriteFrame {
  const c = new PaintCanvas();
  if (cleaver && cleaverBehind) c.stamp(cleaver.rows, cleaver.x, cleaver.y);
  c.stamp(body, 0, bodyY);
  if (head) c.stamp(head.rows, head.x, head.y);
  if (cleaver && !cleaverBehind) c.stamp(cleaver.rows, cleaver.x, cleaver.y);
  return c.trim();
}

/** Builds the hand-painted 'demon' enemy sprite document (icon 'horns'). */
export function buildPaintedDemonDoc(): SpriteEnemyDoc {
  const clipsSpec: readonly { readonly name: 'idle' | 'move' | 'cleave' | 'hurt' | 'down'; readonly frames: readonly SpriteFrame[]; readonly contact?: number }[] = [
    {
      name: 'idle',
      frames: [
        stampDemon(DEMON_BODY_READY, 18, { rows: DEMON_HEAD, x: 11, y: 10 }, { rows: CLEAVER_READY, x: 15, y: 13 }),
        stampDemon(DEMON_BODY_READY, 18, { rows: DEMON_HEAD, x: 11, y: 9 }, { rows: CLEAVER_READY, x: 15, y: 12 }),
        stampDemon(DEMON_BODY_READY, 18, { rows: DEMON_HEAD_ROAR, x: 11, y: 9 }, { rows: CLEAVER_READY, x: 15, y: 12 }),
        stampDemon(DEMON_BODY_READY, 18, { rows: DEMON_HEAD, x: 11, y: 10 }, { rows: CLEAVER_READY, x: 15, y: 13 }),
      ],
    },
    {
      name: 'move',
      frames: [
        stampDemon(DEMON_BODY_MOVE_A, 18, { rows: DEMON_HEAD, x: 12, y: 10 }, { rows: CLEAVER_READY, x: 16, y: 13 }),
        stampDemon(DEMON_BODY_MOVE_PASS, 18, { rows: DEMON_HEAD, x: 11, y: 9 }, { rows: CLEAVER_READY, x: 15, y: 12 }),
        stampDemon(DEMON_BODY_MOVE_A, 18, { rows: DEMON_HEAD, x: 12, y: 10 }, { rows: CLEAVER_READY, x: 17, y: 13 }),
        stampDemon(DEMON_BODY_MOVE_PASS, 18, { rows: DEMON_HEAD, x: 11, y: 9 }, { rows: CLEAVER_READY, x: 15, y: 12 }),
      ],
    },
    {
      name: 'cleave',
      contact: 2,
      frames: [
        // F0: Heavy backswing (cleaver reaches left to x=-8)
        stampDemon(DEMON_BODY_HURT, 18, { rows: DEMON_HEAD_ROAR, x: 9, y: 10 }, { rows: CLEAVER_BACKSWING, x: -8, y: 17 }, true),
        // F1: Overhead two-handed raise (blade reaches y=1 -> 19px overhang!)
        stampDemon(DEMON_BODY_OVERHEAD, 18, { rows: DEMON_HEAD_ROAR, x: 11, y: 10 }, { rows: CLEAVER_OVERHEAD, x: 13, y: 1 }),
        // F2 (CONTACT): Brutal forward cleave to x=51 (+12 px reach!) + sharp molten arc smear
        stampDemon(DEMON_BODY_CLEAVE_2, 18, { rows: DEMON_HEAD_ROAR, x: 14, y: 10 }, { rows: CLEAVER_CLEAVE_2, x: 27, y: 6 }),
        // F3: Follow-through low right (reaches x=46)
        stampDemon(DEMON_BODY_MOVE_A, 18, { rows: DEMON_HEAD, x: 12, y: 10 }, { rows: CLEAVER_CLEAVE_3, x: 24, y: 25 }),
        // F4: Recovery guard — strictly back inside 40x48!
        stampDemon(DEMON_BODY_READY, 18, { rows: DEMON_HEAD, x: 11, y: 10 }, { rows: CLEAVER_READY, x: 15, y: 13 }),
      ],
    },
    {
      name: 'hurt',
      frames: [
        stampDemon(DEMON_BODY_HURT, 18, { rows: DEMON_HEAD_HURT, x: 9, y: 10 }, { rows: CLEAVER_READY, x: 13, y: 13 }),
        stampDemon(DEMON_BODY_READY, 18, { rows: DEMON_HEAD_HURT, x: 10, y: 10 }, { rows: CLEAVER_READY, x: 14, y: 13 }),
      ],
    },
    {
      name: 'down',
      frames: [
        stampDemon(DEMON_DOWN_0, 21, undefined, { rows: CLEAVER_READY, x: 17, y: 16 }),
        stampDemon(DEMON_DOWN_1, 29),
      ],
    },
  ];

  const allRaw: SpriteFrame[] = [];
  const spans: { readonly name: 'idle' | 'move' | 'cleave' | 'hurt' | 'down'; readonly start: number; readonly len: number; readonly contact: number | undefined }[] = [];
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
    id: 'enemy-demon',
    icon: 'horns',
    density: 'fine',
    grid: { w: 40, h: 48, scale: 1 },
    feet: { x: 20, y: 48 },
    groundWidth: 28,
    palette: DEMON_PALETTE,
    frames: pool,
    clips,
  };
}
