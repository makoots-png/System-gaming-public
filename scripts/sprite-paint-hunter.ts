// sprite-paint-hunter.ts: original hand-painted pixel art for all 6 customizable hunter parts
// (body, coat, hairSwept, hairPonytail, sword, bow) in front-3/4 tactical fantasy style.
// Zero procedural shape math: every pixel is placed explicitly by hand in ASCII grids.
// Standing clips (idle, move, hurt, down): strict 40x48 (x in [0, 39], y in [8, 47]).
// One-shot clips (slash, shot, cast): 64x48 on the same feet {x:20,y:48} (x in [-12, 51], y in [0, 47]), last frame inside 40.
import {
  type SpriteClips,
  type SpriteFrame,
  type SpriteHunterLayer,
  type SpriteHunterPartDoc,
  type SpritePalette,
} from '../src/core/registry/sprites/types.ts';
import { PaintCanvas, dedupPaintFrames } from './sprite-import.ts';

export type PaintedHunterPartKey = 'body' | 'coat' | 'hairSwept' | 'hairPonytail' | 'sword' | 'bow';

// ── 1. Palettes (<= 36 entries each; every customizable region uses 6-stop ramps) ──

const BODY_PALETTE: SpritePalette = {
  k: { kind: 'fixed', hex: '#080d1a' }, // crisp outer outline & brow/lash
  o: { kind: 'fixed', hex: '#141e33' }, // internal occlusion crease
  s: { kind: 'ramp', ramp: 'skin', shade: 0 },
  t: { kind: 'ramp', ramp: 'skin', shade: 1 },
  u: { kind: 'ramp', ramp: 'skin', shade: 2 },
  v: { kind: 'ramp', ramp: 'skin', shade: 3 },
  w: { kind: 'ramp', ramp: 'skin', shade: 4 },
  x: { kind: 'ramp', ramp: 'skin', shade: 5 },
  e: { kind: 'fixed', hex: '#f2fbff' }, // eye sclera / bright glint
  i: { kind: 'fixed', hex: '#385580' }, // iris tone
  p: { kind: 'fixed', hex: '#161f33' }, // undersuit / boot dark shadow
  q: { kind: 'fixed', hex: '#24324f' }, // undersuit / boot mid-dark
  r: { kind: 'fixed', hex: '#3a4e73' }, // undersuit / greave base
  y: { kind: 'fixed', hex: '#5c77a3' }, // greave / boot-cuff highlight
  z: { kind: 'fixed', hex: '#9cb8de' }, // crisp metallic boot/knee specular
  b: { kind: 'fixed', hex: '#291e1a' }, // leather dark
  c: { kind: 'fixed', hex: '#4a352a' }, // leather mid
  d: { kind: 'fixed', hex: '#735542' }, // leather highlight
};

const COAT_PALETTE: SpritePalette = {
  k: { kind: 'fixed', hex: '#080d1a' }, // outer outline
  o: { kind: 'fixed', hex: '#121b2e' }, // internal lapel/fold occlusion
  c: { kind: 'fixed', hex: '#141d33' }, // coat crevice
  d: { kind: 'fixed', hex: '#1e2d4a' }, // coat dark shadow
  f: { kind: 'fixed', hex: '#2e446b' }, // coat mid-dark
  g: { kind: 'fixed', hex: '#446191' }, // coat base
  h: { kind: 'fixed', hex: '#6889bd' }, // coat highlight
  j: { kind: 'fixed', hex: '#a3bfe6' }, // pauldron/collar top rim specular
  a: { kind: 'ramp', ramp: 'accent', shade: 0 },
  b: { kind: 'ramp', ramp: 'accent', shade: 1 },
  l: { kind: 'ramp', ramp: 'accent', shade: 2 },
  m: { kind: 'ramp', ramp: 'accent', shade: 3 }, // exact accentHex base
  n: { kind: 'ramp', ramp: 'accent', shade: 4 },
  q: { kind: 'ramp', ramp: 'accent', shade: 5 },
  r: { kind: 'fixed', hex: '#405069' }, // dark steel clasp
  s: { kind: 'fixed', hex: '#6f85a6' }, // mid steel
  z: { kind: 'fixed', hex: '#aec4e0' }, // bright steel buckle
  e: { kind: 'fixed', hex: '#f2faff' }, // specular glint
};

const HAIR_SWEPT_PALETTE: SpritePalette = {
  k: { kind: 'fixed', hex: '#080d1a' },
  0: { kind: 'ramp', ramp: 'hair', shade: 0 },
  h: { kind: 'ramp', ramp: 'hair', shade: 1 },
  i: { kind: 'ramp', ramp: 'hair', shade: 2 },
  j: { kind: 'ramp', ramp: 'hair', shade: 3 },
  l: { kind: 'ramp', ramp: 'hair', shade: 4 },
  v: { kind: 'ramp', ramp: 'hair', shade: 5 },
};

const HAIR_PONYTAIL_PALETTE: SpritePalette = {
  ...HAIR_SWEPT_PALETTE,
  m: { kind: 'ramp', ramp: 'accent', shade: 3 },
  n: { kind: 'ramp', ramp: 'accent', shade: 4 },
};

const WEAPON_PALETTE: SpritePalette = {
  k: { kind: 'fixed', hex: '#080d1a' }, // outer outline
  u: { kind: 'fixed', hex: '#1c263b' }, // steel deep shadow
  x: { kind: 'fixed', hex: '#354766' }, // steel dark bevel
  y: { kind: 'fixed', hex: '#5e779c' }, // steel mid
  o: { kind: 'fixed', hex: '#9cb6d9' }, // steel bright edge
  w: { kind: 'fixed', hex: '#d4e6fa' }, // steel near-white
  e: { kind: 'fixed', hex: '#f7fcff' }, // pure razor glint
  p: { kind: 'fixed', hex: '#2b1d17' }, // grip dark
  r: { kind: 'fixed', hex: '#543a2b' }, // grip mid
  t: { kind: 'fixed', hex: '#856149' }, // grip light
  a: { kind: 'ramp', ramp: 'accent', shade: 0 },
  b: { kind: 'ramp', ramp: 'accent', shade: 1 },
  l: { kind: 'ramp', ramp: 'accent', shade: 2 },
  m: { kind: 'ramp', ramp: 'accent', shade: 3 },
  n: { kind: 'ramp', ramp: 'accent', shade: 4 },
  q: { kind: 'ramp', ramp: 'accent', shade: 5 },
};

// ── 2. Hand-Painted 3/4 Modular Pixel Art Stamps (0 procedural geometry) ─────

// 9x9 front-3/4 head facing right (origin = top-left of head box; jaw at ry=7, neck at ry=8)
const HEAD_34: readonly string[] = [
  '..kkkkk..',
  '.kuvwxvk.',
  'ktvvwwwvk',
  'ktvkkvkkk',
  'ksvkevkek',
  'ktuuvwwuk',
  '.kstvvuk.',
  '..kkstkk.',
  '...kttk..',
];

// Head turned slightly right-up (cast / attack focus)
const HEAD_34_FOCUS: readonly string[] = [
  '..kkkkk..',
  '.kuvwwwk.',
  'ktvwwxwwk',
  'ktvkkvkkk',
  'ksvkivkik',
  'ktuuvwwuk',
  '.kstvvuk.',
  '..kkstkk.',
  '...kttk..',
];

// Head flinching back-left (hurt)
const HEAD_34_HURT: readonly string[] = [
  '..kkkkk..',
  '.ktuvvwk.',
  'ksuvwwwvk',
  'kstkkvkkk',
  'ksvkkvkkk',
  'kstuvvvuk',
  '.kksvvsk.',
  '...kkstk.',
  '...kssk..',
];

// Head bowed downward (down F0 stagger)
const HEAD_34_BOWED: readonly string[] = [
  '..kkkkk..',
  '.ktuvvvk.',
  'kstvwwwvk',
  'kstvvvuvk',
  'ksskkvkkk',
  '.kssuvuk.',
  '..kksskk.',
];

// Swept hair (12x9, stamped at headX - 2, headY - 2)
const HAIR_SWEPT_IDLE: readonly string[] = [
  '....kkkkk...',
  '..kkjlvvjkk.',
  '.khijllvjjk.',
  'k0hiijjlljlk',
  'kk0hijkjijk.',
  '.k0hjk..kk..',
  '..kkk.......',
];

// Swept hair wind-whipped back (move / slash / cast)
const HAIR_SWEPT_WIND: readonly string[] = [
  '.....kkkk...',
  '...kkjlvjkk.',
  '.kkhijllvjjk',
  'k0hiijjlljlk',
  'kk0hiikjijk.',
  'k0hhk...kk..',
  '.kkk........',
];

// Swept hair tossed forward/up (hurt)
const HAIR_SWEPT_HURT: readonly string[] = [
  '...kkkkkk...',
  '..kjlvvvjk..',
  '.khijlljjik.',
  'k0hiij.kjjk.',
  'kk0hk...kk..',
  '..kk........',
];

// Ponytail front crown + bangs (12x7, stamped at headX - 2, headY - 2)
const HAIR_PONY_CROWN: readonly string[] = [
  '....kkkkk...',
  '...kjlvvjkk.',
  '..khijllvjjk',
  '..k0iijjlljk',
  '..k0hkkjijk.',
  '...kk...kk..',
];

// Ponytail flowing tail (drawn behind body/neck where occluded, stamped at headX - 9, headY - 1)
const HAIR_PONY_TAIL_IDLE: readonly string[] = [
  '.......kkk..',
  '.....kkjlmk.',
  '....khjllnk.',
  '...khijljkk.',
  '..k0hijjk...',
  '..k0hiik....',
  '.k0hhik.....',
  '.k0hhk......',
  '..k0k.......',
  '...k........',
];

// Ponytail whipped horizontally back (move / lunge / slash)
const HAIR_PONY_TAIL_WHIP: readonly string[] = [
  '.......kkk..',
  '....kkkjlmk.',
  '..kkhjllvnk.',
  '.khijjlljkk.',
  'k0hiijjkk...',
  'kk0hhikk....',
  '.kkk0kk.....',
];

// Ponytail tossed upward (hurt / leap)
const HAIR_PONY_TAIL_UP: readonly string[] = [
  '..kkk.......',
  '.khjjkk.....',
  'k0hijljkk...',
  '.k0hiijlmk..',
  '..kk0hijnk..',
  '....kkkkkk..',
];

// ── 3. Hand-Painted Hunter Standing Body & Coat Torso/Legs ───────────────────

// Ready 3/4 body (headless; head stamps at (16, 14), feet soles land on y=47!)
// Grid origin for these full-body stamps is (0, 21) -> rows cover y=21..47 (27 rows)
const BODY_READY_LOWER: readonly string[] = [
  // y=21..29: shoulders, tactical chest, far arm out right, near arm forward-right
  '...............kkkkkk...................', // 21
  '.............kkpqqrrqkk.................', // 22
  '............kpqrrryyrrqk................', // 23
  '...........kpqrryzzryrrqk...............', // 24
  '...........kpqrrryyryrqpk...............', // 25
  '...........koqqrrrqryqqpk...............', // 26
  '............koqqrrqqoqqvwk..............', // 27 (far hand at x=23..25)
  '............kpqrrrqqkqvwwk..............', // 28
  '.............kpqqqqpk.kkkk..............', // 29
  // y=30..33: belted waist, near hand at x=18..20 y=30..32
  '.............kbbcdbbk...................', // 30
  '.............kpqkvwwk...................', // 31
  '............kpqqkvwwk...................', // 32
  '............kpqrrkkkk...................', // 33
  // y=34..40: wide 3/4 thighs & armored knees
  '...........kpqrrqk.kqrrqk...............', // 34
  '...........kpqryrk.kqryrk...............', // 35
  '..........kpqqryrk.kqrzyk...............', // 36
  '..........kpqqryrk..kqryrk..............', // 37
  '..........kpqyzrqk..kqrzyk..............', // 38 (kneecaps)
  '..........koqqrrpk..kqrrrk..............', // 39
  '..........kpqrrqpk..kqqrrk..............', // 40
  // y=41..47: cuffed tactical boots grounded firmly on y=47
  '.........kbbccdbk....kbcddbk............', // 41 (boot cuffs)
  '.........kpqqrypk....kqryrqk............', // 42
  '.........kpqqrypk....kqryzrk............', // 43
  '.........kpqqryqk....kqryyrrk...........', // 44
  '........kpqqryzqk....kqqryzrqk..........', // 45
  '........kppqqrrqk....kppqqrrqk..........', // 46
  '........kkkkkkkkk....kkkkkkkkk..........', // 47 (sole outline on row 47!)
];

// Trenchcoat for Ready 3/4 stance (stamped at (0, 20), covers y=20..44)
const COAT_READY: readonly string[] = [
  '...............kk..kk...................', // 20 (high collar tips)
  '.............kkghkkgjk..................', // 21 (collar + lapel)
  '............kdfghojhgnk.................', // 22 (pauldrons + accent shoulder pip)
  '...........kdfghjodghnmk................', // 23
  '..........kcdfghodfgmnfk................', // 24 (layered near shoulder + accent trim)
  '..........kcdfgokdfgmngk................', // 25
  '..........kcdffokdfgmngk................', // 26
  '..........kcdffokdfglmfk................', // 27
  '...........kcdfkkdfgmfgk................', // 28
  '...........kccnmkdfgmfgk................', // 29 (near sleeve accent cuff)
  '............kllkkrrzerrk................', // 30 (belt + bright steel/accent clasp)
  '...........kcdfo.kmmnmfk................', // 31 (coat tails start; gap leaves near hand visible)
  '..........kcdfgf..kdfghk................', // 32
  '..........kcdfghk.kdfghk................', // 33
  '.........kcdfghgk.kdfggk................', // 34
  '.........kcdfggfk..kdfggk...............', // 35
  '........kcdfgggfk..kdfgfk...............', // 36
  '........kcdfggfdk..kdfgfk...............', // 37
  '........kcdffgfdk...kdfgfk..............', // 38
  '.......kccdffgfnk...kdfgnk..............', // 39
  '.......kbbdfmnqnk...kmnqnk..............', // 40 (crisp glowing System hem trim)
  '........kkbllllk.....kllmk..............', // 41
  '..........kkkkk.......kkk...............', // 42
];

// Breathing inhale lift (idle F1/F2): upper body shifts up 1px via pose offset while boots stay planted!
// Stride A (move F0: front leg forward right x=23..30, back leg pushing left x=10..16, dynamic coat flare)
const BODY_MOVE_A: readonly string[] = [
  '................kkkkkk..................', // 21
  '..............kkpqqrrqkk................', // 22
  '.............kpqrrryyrrqk...............', // 23
  '............kpqrryzzryrrqk..............', // 24
  '............kpqrrryyryrqpk..............', // 25
  '............koqqrrrqryqqpk..............', // 26
  '.............koqqrrqqoqqvwk.............', // 27
  '.............kpqrrrqqkqvwwk.............', // 28
  '..............kpqqqqpk.kkkk.............', // 29
  '..............kbbcdbbk..................', // 30
  '.............kpqkvwwk...................', // 31
  '............kpqqkvwwk...................', // 32
  '............kpqrrkkkk...................', // 33
  '...........kpqrrqk.kqrrqk...............', // 34
  '..........kpqryrk...kqryrk..............', // 35
  '.........kpqqryrk....kqrzyk.............', // 36
  '........kpqqryrk......kqryrk............', // 37
  '........kpqyzrqk......kqrzyk............', // 38
  '........koqqrrpk.......kqrrrk...........', // 39
  '.......kpqrrqpk........kqqrrk...........', // 40
  '......kbbccdbk..........kbcddbk.........', // 41
  '......kpqqrypk..........kqryrqk.........', // 42
  '......kpqqrypk..........kqryzrk.........', // 43
  '......kpqqryqk..........kqryyrrk........', // 44
  '.....kpqqryzqk..........kqqryzrqk.......', // 45
  '.....kppqqrrqk..........kppqqrrqk.......', // 46
  '.....kkkkkkkkk..........kkkkkkkkk.......', // 47
];

const COAT_MOVE_A: readonly string[] = [
  '................kk..kk..................', // 20
  '..............kkghkkgjk.................', // 21
  '.............kdfghojhgnk................', // 22
  '............kdfghjodghnmk...............', // 23
  '...........kcdfghodfgmnfk...............', // 24
  '...........kcdfgokdfgmngk...............', // 25
  '...........kcdffokdfgmngk...............', // 26
  '...........kcdffokdfglmfk...............', // 27
  '............kcdfkkdfgmfgk...............', // 28
  '............kccnmkdfgmfgk...............', // 29
  '.............kllkkrrzerrk...............', // 30
  '...........kkcdfo.kmmnmfk...............', // 31
  '..........kcdfggk..kdfghk...............', // 32
  '.........kcdfghgk..kdfghk...............', // 33
  '........kcdfgghfk...kdfggk..............', // 34
  '........kcdfggffk...kdfggk..............', // 35
  '.......kcdfggffdk....kdfgfk.............', // 36
  '......kcdfggffdk.....kdfgfk.............', // 37
  '......kcdffgffnk......kdfgnk............', // 38
  '.....kccdfgmnqnk......kmnqnk............', // 39
  '.....kbbllllmk.........kllmk............', // 40
  '......kkkkkkk...........kkk.............', // 41
];

// Passing stride (move F1 & F3: legs crossing near center, tall spring, lifted 1px)
const BODY_MOVE_PASS: readonly string[] = [
  '...............kkkkkk...................', // 21
  '.............kkpqqrrqkk.................', // 22
  '............kpqrrryyrrqk................', // 23
  '...........kpqrryzzryrrqk...............', // 24
  '...........kpqrrryyryrqpk...............', // 25
  '...........koqqrrrqryqqpk...............', // 26
  '............koqqrrqqoqqvwk..............', // 27
  '............kpqrrrqqkqvwwk..............', // 28
  '.............kpqqqqpk.kkkk..............', // 29
  '.............kbbcdbbk...................', // 30
  '.............kpqkvwwk...................', // 31
  '............kpqqkvwwk...................', // 32
  '............kpqrrkkkk...................', // 33
  '............kpqrrqrrqk..................', // 34
  '............kpqryrryrk..................', // 35
  '............kpqqryrzyk..................', // 36
  '............kpqqryryrk..................', // 37
  '............kpqyzrrzyk..................', // 38
  '............koqqrrrrrk..................', // 39
  '............kpqrrqqrrk..................', // 40
  '...........kbbccdbcddbk.................', // 41
  '...........kpqqryqryrqk.................', // 42
  '...........kpqqryqryzrk.................', // 43
  '...........kpqqryqryyrrk................', // 44
  '...........kpqqryzqryzrqk...............', // 45
  '...........kppqqrrppqqrrk...............', // 46
  '...........kkkkkkkkkkkkkk...............', // 47
];

const COAT_MOVE_PASS: readonly string[] = [
  '...............kk..kk...................', // 20
  '.............kkghkkgjk..................', // 21
  '............kdfghojhgnk.................', // 22
  '...........kdfghjodghnmk................', // 23
  '..........kcdfghodfgmnfk................', // 24
  '..........kcdfgokdfgmngk................', // 25
  '..........kcdffokdfgmngk................', // 26
  '..........kcdffokdfglmfk................', // 27
  '...........kcdfkkdfgmfgk................', // 28
  '...........kccnmkdfgmfgk................', // 29
  '............kllkkrrzerrk................', // 30
  '..........kkcdfo.kmmnmfk................', // 31
  '.........kcdfgg..kdfgfk.................', // 32
  '........kcdfghk..kdfghk.................', // 33
  '........kcdfghk..kdfghk.................', // 34
  '.......kcdfgghk..kdfggk.................', // 35
  '.......kcdfggfk..kdfggk.................', // 36
  '......kcdfggffk...kdfggk................', // 37
  '......kcdfggfdk...kdfggk................', // 38
  '......kcdffgfnk...kdfgnk................', // 39
  '.....kccdfmnqnk...kmnqnk................', // 40
  '.....kbbllllmk.....kllmk................', // 41
  '......kkkkkkk.......kkk.................', // 42
];

// Stride B (move F2: opposite leg drive, leaning forward slightly more)
const BODY_MOVE_B: readonly string[] = [
  '................kkkkkk..................', // 21
  '..............kkpqqrrqkk................', // 22
  '.............kpqrrryyrrqk...............', // 23
  '............kpqrryzzryrrqk..............', // 24
  '............kpqrrryyryrqpk..............', // 25
  '............koqqrrrqryqqpk..............', // 26
  '.............koqqrrqqoqqvwk.............', // 27
  '.............kpqrrrqqkqvwwk.............', // 28
  '..............kpqqqqpk.kkkk.............', // 29
  '..............kbbcdbbk..................', // 30
  '..............kpqkvwwk..................', // 31
  '.............kpqqkvwwk..................', // 32
  '.............kpqrrkkkk..................', // 33
  '............kpqrrqk.kqrrqk..............', // 34
  '...........kpqryrk..kqryrk..............', // 35
  '..........kpqqryrk...kqrzyk.............', // 36
  '.........kpqqryrk.....kqryrk............', // 37
  '.........kpqyzrqk.....kqrzyk............', // 38
  '.........koqqrrpk......kqrrrk...........', // 39
  '........kpqrrqpk.......kqqrrk...........', // 40
  '.......kbbccdbk.........kbcddbk.........', // 41
  '.......kpqqrypk.........kqryrqk.........', // 42
  '.......kpqqrypk.........kqryzrk.........', // 43
  '.......kpqqryqk.........kqryyrrk........', // 44
  '......kpqqryzqk.........kqqryzrqk.......', // 45
  '......kppqqrrqk.........kppqqrrqk.......', // 46
  '......kkkkkkkkk.........kkkkkkkkk.......', // 47
];

// ── 4. Hand-Painted Combat Poses (Slash, Shot, Cast, Hurt, Down) ─────────────

// SLASH F0: Coiled windup (leaning back-left, near arm raised high-left)
const BODY_SLASH_0: readonly string[] = [
  '.............kkkkkk.....................', // 21
  '...........kkpqqrrqkk...................', // 22
  '........kkkpqrrryyrrqk..................', // 23
  '.......kvwkpqrryzzryrrqk................', // 24 (raised weapon hand at x=8..10)
  '.......kwwkpqrrryyryrqpk................', // 25
  '........kkkkoqqrrrqryqqpk...............', // 26
  '............koqqrrqqoqqvwk..............', // 27
  '............kpqrrrqqkqvwwk..............', // 28
  '.............kpqqqqpk.kkkk..............', // 29
  '.............kbbcdbbk...................', // 30
  '............kpqqrrqqk...................', // 31
  '............kpqrrryqk...................', // 32
  '...........kpqrrq.kqrrk.................', // 33
  '..........kpqrrqk.kqrrqk................', // 34
  '..........kpqryrk.kqryrk................', // 35
  '.........kpqqryrk..kqrzyk...............', // 36
  '.........kpqqryrk..kqryrk...............', // 37
  '.........kpqyzrqk...kqrzyk..............', // 38
  '.........koqqrrpk...kqrrrk..............', // 39
  '.........kpqrrqpk...kqqrrk..............', // 40
  '........kbbccdbk.....kbcddbk............', // 41
  '........kpqqrypk.....kqryrqk............', // 42
  '........kpqqrypk.....kqryzrk............', // 43
  '........kpqqryqk.....kqryyrrk...........', // 44
  '.......kpqqryzqk.....kqqryzrqk..........', // 45
  '.......kppqqrrqk.....kppqqrrqk..........', // 46
  '.......kkkkkkkkk.....kkkkkkkkk..........', // 47
];

const COAT_SLASH_0: readonly string[] = [
  '.............kk..kk.....................', // 20
  '...........kkghkkgjk....................', // 21
  '.........kkdfghojhgnk...................', // 22
  '........kdfgghjodghnmk..................', // 23
  '.........kmnfghodfgmnfk.................', // 24
  '..........kkdfgokdfgmngk................', // 25
  '...........kcdffokdfgmngk...............', // 26
  '...........kcdffokdfglmfk...............', // 27
  '...........kcdfgkkdfgmfgk...............', // 28
  '...........kcdfggkdfgmfgk...............', // 29
  '...........kllkkrrzerrk.................', // 30
  '..........kcdffgkmmnmfk.................', // 31
  '..........kcdfghk.kdfgfk................', // 32
  '.........kcdfghk..kdfghk................', // 33
  '.........kcdfghk..kdfghk................', // 34
  '........kcdfgghk...kdfggk...............', // 35
  '........kcdfggfk...kdfggk...............', // 36
  '........kcdfggffk...kdfggk..............', // 37
  '........kcdfggfdk...kdfggk..............', // 38
  '........kcdffgfnk....kdfgnk.............', // 39
  '.......kccdfmnqnk....kmnqnk.............', // 40
  '.......kbbllllmk......kllmk.............', // 41
  '........kkkkkkk........kkk..............', // 42
];

// SLASH F1: High overhead snap (arm lifted high over head-right, torso coiled)
const BODY_SLASH_1: readonly string[] = [
  '...................kkvwk................', // 21 (hand raised at x=21..23, y=19..21)
  '...............kkkkkkwwk................', // 22
  '.............kkpqqrrqkkk................', // 23
  '............kpqrrryyrrqk................', // 24
  '...........kpqrryzzryrrqk...............', // 25
  '...........kpqrrryyryrqpk...............', // 26
  '...........koqqrrrqryqqvwk..............', // 27
  '............koqqrrqqoqqwwk..............', // 28
  '............kpqrrrqqk.kkkk..............', // 29
  '.............kbbcdbbk...................', // 30
  '.............kpqqrrqk...................', // 31
  '............kpqrrryqk...................', // 32
  '............kpqrrq.kqrk.................', // 33
  '...........kpqrrqk.kqrrqk...............', // 34
  '...........kpqryrk..kqryrk..............', // 35
  '..........kpqqryrk...kqrzyk.............', // 36
  '..........kpqqryrk....kqryrk............', // 37
  '..........kpqyzrqk....kqrzyk............', // 38
  '..........koqqrrpk.....kqrrrk...........', // 39
  '..........kpqrrqpk.....kqqrrk...........', // 40
  '.........kbbccdbk.......kbcddbk.........', // 41
  '.........kpqqrypk.......kqryrqk.........', // 42
  '.........kpqqrypk.......kqryzrk.........', // 43
  '.........kpqqryqk.......kqryyrrk........', // 44
  '........kpqqryzqk.......kqqryzrqk.......', // 45
  '........kppqqrrqk.......kppqqrrqk.......', // 46
  '........kkkkkkkkk.......kkkkkkkkk.......', // 47
];

const COAT_SLASH_1: readonly string[] = [
  '...............kk..kk...................', // 20
  '.............kkghkkgjk..................', // 21
  '............kdfghojhgnk.................', // 22
  '...........kdfghjodghnmk................', // 23
  '..........kcdfghodfgmnfk................', // 24
  '..........kcdfgokdfgmngk................', // 25
  '..........kcdffokdfgmngk................', // 26
  '...........kcdffokdfglmfk...............', // 27
  '...........kcdfgkkdfgmfgk...............', // 28
  '...........kcdfggkdfgmfgk...............', // 29
  '............kllkkrrzerrk................', // 30
  '...........kcdffgkmmnmfk................', // 31
  '..........kcdfghk.kdfgfk................', // 32
  '.........kcdfghk..kdfghk................', // 33
  '........kcdfghgk...kdfghk...............', // 34
  '.......kcdfgghfk....kdfggk..............', // 35
  '......kcdfggffk.....kdfggk..............', // 36
  '......kcdfggfdk......kdfggk.............', // 37
  '......kcdffgfnk......kdfgnk.............', // 38
  '.....kccdfmnqnk.......kmnqnk............', // 39
  '.....kbbllllmk.........kllmk............', // 40
  '......kkkkkkk...........kkk.............', // 41
];

// SLASH F2 (CONTACT): Deep forward lunge, right arm driven straight across-right to (31, 29), coat streaming back!
const BODY_SLASH_2: readonly string[] = [
  '..................kkkkkk................', // 21
  '................kkpqqrrqkk..............', // 22
  '...............kpqrrryyrrqk.............', // 23
  '..............kpqrryzzryrrqk............', // 24
  '.............kpqrrryyryrqrrqk...........', // 25
  '.............koqqrrrqryqqrrrqk..........', // 26
  '..............koqqrrqqoqqrrrvwwk........', // 27 (extended lunge sword hand x=28..31)
  '..............kpqrrrqqkqqqqrvwwk........', // 28
  '...............kpqqqqpk.kkkkkkkk........', // 29
  '...............kbbcdbbk.................', // 30
  '..............kpqqrrqqk.................', // 31
  '.............kpqrrryrqk.................', // 32
  '............kpqrrqk.kqrrk...............', // 33
  '...........kpqrrqk...kqrrqk.............', // 34
  '..........kpqryrk.....kqryrk............', // 35
  '.........kpqqryrk......kqrzyk...........', // 36
  '........kpqqryrk........kqryrk..........', // 37
  '........kpqyzrqk.........kqrzyk.........', // 38
  '.......koqqrrpk...........kqrrrk........', // 39
  '.......kpqrrqpk...........kqqrrk........', // 40
  '......kbbccdbk.............kbcddbk......', // 41
  '......kpqqrypk.............kqryrqk......', // 42
  '......kpqqrypk.............kqryzrk......', // 43
  '......kpqqryqk.............kqryyrrk.....', // 44
  '.....kpqqryzqk.............kqqryzrqk....', // 45
  '.....kppqqrrqk.............kppqqrrqk....', // 46
  '.....kkkkkkkkk.............kkkkkkkkk....', // 47
];

const COAT_SLASH_2: readonly string[] = [
  '..................kk..kk................', // 20
  '................kkghkkgjk...............', // 21
  '...............kdfghojhgnk..............', // 22
  '..............kdfghjodghnmk.............', // 23
  '.............kcdfghodfgmnfgk............', // 24
  '............kcdfggokdfgmnggfk...........', // 25
  '............kcdffgokdfgmngnmk...........', // 26
  '.............kcdffokdfglmfllk...........', // 27
  '..............kcdfkkdfgmfgkk............', // 28
  '..............kccffkdfgmfgk.............', // 29
  '..............kllkkrrzerrk..............', // 30
  '............kkcdffkmmnmfk...............', // 31
  '...........kcdfgghk.kdfghk..............', // 32
  '.........kkcdfgghfk..kdfghk.............', // 33
  '........kcdfgghffk....kdfggk............', // 34
  '.......kcdfggffdk.....kdfggk............', // 35
  '......kcdfggffdk.......kdfgfk...........', // 36
  '.....kcdfggffnnk.......kdfgnk...........', // 37
  '.....kccdfmnqnk........kmnqnk...........', // 38
  '.....kbbllllmk..........kllmk...........', // 39
  '......kkkkkkk............kkk............', // 40
];

// SLASH F3 (Follow-through low right)
const BODY_SLASH_3: readonly string[] = [
  '.................kkkkkk.................', // 21
  '...............kkpqqrrqkk...............', // 22
  '..............kpqrrryyrrqk..............', // 23
  '.............kpqrryzzryrrqk.............', // 24
  '.............kpqrrryyryrqpk.............', // 25
  '.............koqqrrrqryqqpk.............', // 26
  '..............koqqrrqqoqqrrk............', // 27
  '..............kpqrrrqqkqqrrk............', // 28
  '...............kpqqqqpk.kqrrk...........', // 29
  '...............kbbcdbbk..kvwwk..........', // 30 (low follow-through hand at x=26..29)
  '..............kpqqrrqqk..kvwwk..........', // 31
  '..............kpqrrryqk...kkkk..........', // 32
  '.............kpqrrq.kqrk................', // 33
  '............kpqrrqk.kqrrqk..............', // 34
  '...........kpqryrk...kqryrk.............', // 35
  '..........kpqqryrk....kqrzyk............', // 36
  '.........kpqqryrk......kqryrk...........', // 37
  '.........kpqyzrqk.......kqrzyk..........', // 38
  '........koqqrrpk.........kqrrrk.........', // 39
  '........kpqrrqpk.........kqqrrk.........', // 40
  '.......kbbccdbk...........kbcddbk.......', // 41
  '.......kpqqrypk...........kqryrqk.......', // 42
  '.......kpqqrypk...........kqryzrk.......', // 43
  '.......kpqqryqk...........kqryyrrk......', // 44
  '......kpqqryzqk...........kqqryzrqk.....', // 45
  '......kppqqrrqk...........kppqqrrqk.....', // 46
  '......kkkkkkkkk...........kkkkkkkkk.....', // 47
];

const COAT_SLASH_3: readonly string[] = [
  '.................kk..kk.................', // 20
  '...............kkghkkgjk................', // 21
  '..............kdfghojhgnk...............', // 22
  '.............kdfghjodghnmk..............', // 23
  '............kcdfghodfgmnfk..............', // 24
  '............kcdfgokdfgmngk..............', // 25
  '............kcdffokdfgmnggk.............', // 26
  '.............kcdffokdfglmfk.............', // 27
  '..............kcdfkkdfgmfgk.............', // 28
  '..............kccffkdfgmnmk.............', // 29
  '..............kllkkrrzerrk..............', // 30
  '...........kkcdffk.kmmnmfk..............', // 31
  '.........kkcdfgghk..kdfgfk..............', // 32
  '........kcdfgghfk...kdfghk..............', // 33
  '.......kcdfgghfk.....kdfghk.............', // 34
  '......kcdfggffk......kdfggk.............', // 35
  '.....kcdfggfdk........kdfggk............', // 36
  '.....kcdffgfnk........kdfgnk............', // 37
  '....kccdfmnqnk........kmnqnk............', // 38
  '....kbbllllmk..........kllmk............', // 39
  '.....kkkkkkk............kkk.............', // 40
];

// SHOT F1 (Full bow draw: braced back, far arm extended straight right to hold bow at x=27..29, near hand at cheek x=18..20)
const BODY_SHOT_DRAW: readonly string[] = [
  '..............kkkkkk....................', // 21
  '............kkpqqrrqkk..................', // 22
  '...........kpqrrryyrrqk.................', // 23
  '..........kpqrryzzryrrqqrrk.............', // 24
  '..........kpqrrrvwwryrqrrrvwk...........', // 25 (draw hand at x=16..18, bow hand at x=26..28)
  '..........koqqrrvwwqryqqrrwwk...........', // 26
  '...........koqqrkkkkqoqqkkkk............', // 27
  '...........kpqrrrqqk....................', // 28
  '............kpqqqqpk....................', // 29
  '............kbbcdbbk....................', // 30
  '............kpqqrrqk....................', // 31
  '...........kpqrrryqk....................', // 32
  '...........kpqrrq.kqrk..................', // 33
  '..........kpqrrqk.kqrrqk................', // 34
  '..........kpqryrk.kqryrk................', // 35
  '.........kpqqryrk..kqrzyk...............', // 36
  '.........kpqqryrk..kqryrk...............', // 37
  '.........kpqyzrqk...kqrzyk..............', // 38
  '.........koqqrrpk...kqrrrk..............', // 39
  '.........kpqrrqpk...kqqrrk..............', // 40
  '........kbbccdbk.....kbcddbk............', // 41
  '........kpqqrypk.....kqryrqk............', // 42
  '........kpqqrypk.....kqryzrk............', // 43
  '........kpqqryqk.....kqryyrrk...........', // 44
  '.......kpqqryzqk.....kqqryzrqk..........', // 45
  '.......kppqqrrqk.....kppqqrrqk..........', // 46
  '.......kkkkkkkkk.....kkkkkkkkk..........', // 47
];

const COAT_SHOT_DRAW: readonly string[] = [
  '..............kk..kk....................', // 20
  '............kkghkkgjk...................', // 21
  '...........kdfghojhgnk..................', // 22
  '..........kdfghjodghnmk.................', // 23
  '.........kcdfghodfgmnfgk................', // 24
  '.........kcdfgok.kfgmngfk...............', // 25 (gap for draw hand)
  '.........kcdffk..kfgmnmfk...............', // 26
  '..........kcdfkk.kfgllmk................', // 27
  '...........kcdfkkdfgmfgk................', // 28
  '...........kccffkdfgmfgk................', // 29
  '...........kllkkrrzerrk.................', // 30
  '..........kcdffgkmmnmfk.................', // 31
  '..........kcdfghk.kdfgfk................', // 32
  '.........kcdfghk..kdfghk................', // 33
  '.........kcdfghk..kdfghk................', // 34
  '........kcdfgghk...kdfggk...............', // 35
  '........kcdfggfk...kdfggk...............', // 36
  '........kcdfggffk...kdfggk..............', // 37
  '........kcdfggfdk...kdfggk..............', // 38
  '........kcdffgfnk....kdfgnk.............', // 39
  '.......kccdfmnqnk....kmnqnk.............', // 40
  '.......kbbllllmk......kllmk.............', // 41
  '........kkkkkkk........kkk..............', // 42
];

// SHOT F2 (Release: bow arm firm at x=28..30, draw elbow & hand snapped cleanly back-left connected to shoulder!)
const BODY_SHOT_RELEASE: readonly string[] = [
  '...............kkkkkk...................', // 21
  '.............kkpqqrrqkk.................', // 22
  '............kpqrrryyrrqk................', // 23
  '..........kkpqrryzzryrrqqrrk............', // 24
  '........kvwqqpqrrryyryrqrrrrvwk.........', // 25 (draw hand connected via sleeve arm, bow hand forward x=28..30)
  '........kwwqqoqqrrrqryqqrrrrwwk.........', // 26
  '.........kkkkkoqqrrqqoqqrrkkkk..........', // 27
  '............kpqrrrqqk...................', // 28
  '.............kpqqqqpk...................', // 29
  '.............kbbcdbbk...................', // 30
  '.............kpqqrrqk...................', // 31
  '............kpqrrryqk...................', // 32
  '............kpqrrq.kqrk.................', // 33
  '...........kpqrrqk.kqrrqk...............', // 34
  '...........kpqryrk.kqryrk...............', // 35
  '..........kpqqryrk..kqrzyk..............', // 36
  '..........kpqqryrk..kqryrk..............', // 37
  '..........kpqyzrqk...kqrzyk.............', // 38
  '..........koqqrrpk...kqrrrk.............', // 39
  '..........kpqrrqpk...kqqrrk.............', // 40
  '.........kbbccdbk.....kbcddbk...........', // 41
  '.........kpqqrypk.....kqryrqk...........', // 42
  '.........kpqqrypk.....kqryzrk...........', // 43
  '.........kpqqryqk.....kqryyrrk..........', // 44
  '........kpqqryzqk.....kqqryzrqk.........', // 45
  '........kppqqrrqk.....kppqqrrqk.........', // 46
  '........kkkkkkkkk.....kkkkkkkkk.........', // 47
];

const COAT_SHOT_RELEASE: readonly string[] = [
  '...............kk..kk...................', // 20
  '.............kkghkkgjk..................', // 21
  '............kdfghojhgnk.................', // 22
  '..........kkdfghjodghnmk................', // 23
  '.........kdfgghodfgmnfgk................', // 24 (retracted draw sleeve connected cleanly to shoulder!)
  '.........kmnfgokdfgmngfk................', // 25
  '..........kllfokdfgmngfk................', // 26
  '...........kdfokdfglmfk.................', // 27
  '...........kcdfkkdfgmfgk................', // 28
  '...........kccffkdfgmfgk................', // 29
  '............kllkkrrzerrk................', // 30
  '...........kcdfo.kmmnmfk................', // 31
  '..........kcdfgf..kdfghk................', // 32
  '..........kcdfghk.kdfghk................', // 33
  '.........kcdfghgk.kdfggk................', // 34
  '.........kcdfggfk..kdfggk...............', // 35
  '........kcdfgggfk..kdfgfk...............', // 36
  '........kcdfggfdk..kdfgfk...............', // 37
  '........kcdffgfdk...kdfgfk..............', // 38
  '.......kccdffgfnk...kdfgnk..............', // 39
  '.......kbbdfmnqnk...kmnqnk..............', // 40
  '........kkbllllk.....kllmk..............', // 41
  '..........kkkkk.......kkk...............', // 42
];

// CAST F1 & F2: Heroic spellcast thrust (far arm thrust straight right x=28..30, near hand holding weapon steady at hip)
const BODY_CAST_THRUST: readonly string[] = [
  '................kkkkkk..................', // 21
  '..............kkpqqrrqkk................', // 22
  '.............kpqrrryyrrqk...............', // 23
  '............kpqrryzzryrrqqrrk...........', // 24
  '............kpqrrryyryrqrrrrvwk.........', // 25 (casting palm outstretched x=28..30)
  '............koqqrrrqryqqrrrrwwk.........', // 26
  '.............koqqrrqqoqqrrkkkk..........', // 27
  '.............kpqrrrqqk..................', // 28
  '..............kpqqqqpk..................', // 29
  '..............kbbcdbbk..................', // 30
  '.............kpqkvwwk...................', // 31 (near weapon hand at x=17..19)
  '............kpqqkvwwk...................', // 32
  '............kpqrrkkkk...................', // 33
  '...........kpqrrqk.kqrrqk...............', // 34
  '...........kpqryrk..kqryrk..............', // 35
  '..........kpqqryrk...kqrzyk.............', // 36
  '..........kpqqryrk....kqryrk............', // 37
  '..........kpqyzrqk....kqrzyk............', // 38
  '..........koqqrrpk.....kqrrrk...........', // 39
  '..........kpqrrqpk.....kqqrrk...........', // 40
  '.........kbbccdbk.......kbcddbk.........', // 41
  '.........kpqqrypk.......kqryrqk.........', // 42
  '.........kpqqrypk.......kqryzrk.........', // 43
  '.........kpqqryqk.......kqryyrrk........', // 44
  '........kpqqryzqk.......kqqryzrqk.......', // 45
  '........kppqqrrqk.......kppqqrrqk.......', // 46
  '........kkkkkkkkk.......kkkkkkkkk.......', // 47
];

// HURT F0: Recoiling back-left, leaning away from impact
const BODY_HURT_0: readonly string[] = [
  '............kkkkkk......................', // 21
  '..........kkpqqrrqkk....................', // 22
  '.........kpqrrryyrrqk...................', // 23
  '........kpqrryzzryrrqk..................', // 24
  '........kpqrrryyryrqpk..................', // 25
  '.........koqqrrrqryqqvwk................', // 26
  '.........koqqrrqqoqqvwwk................', // 27
  '..........kpqrrrqqk.kkkk................', // 28
  '...........kpqqqqpk.....................', // 29
  '...........kbbcdbbk.....................', // 30
  '...........kpqkvwwk.....................', // 31
  '..........kpqqkvwwk.....................', // 32
  '..........kpqrrkkkk.....................', // 33
  '..........kpqrrqk.kqrrk.................', // 34
  '..........kpqryrk.kqryrk................', // 35
  '.........kpqqryrk.kqrzyk................', // 36
  '.........kpqqryrk..kqryrk...............', // 37
  '.........kpqyzrqk..kqrzyk...............', // 38
  '.........koqqrrpk..kqrrrk...............', // 39
  '.........kpqrrqpk..kqqrrk...............', // 40
  '........kbbccdbk....kbcddbk.............', // 41
  '........kpqqrypk....kqryrqk.............', // 42
  '........kpqqrypk....kqryzrk.............', // 43
  '........kpqqryqk....kqryyrrk............', // 44
  '.......kpqqryzqk....kqqryzrqk...........', // 45
  '.......kppqqrrqk....kppqqrrqk...........', // 46
  '.......kkkkkkkkk....kkkkkkkkk...........', // 47
];

const COAT_HURT_0: readonly string[] = [
  '............kk..kk......................', // 20
  '..........kkghkkgjk.....................', // 21
  '.........kdfghojhgnk....................', // 22
  '........kdfghjodghnmk...................', // 23
  '.......kcdfghodfgmnfk...................', // 24
  '.......kcdfgokdfgmngk...................', // 25
  '.......kcdffokdfgmngk...................', // 26
  '........kcdffokdfglmfk..................', // 27
  '.........kcdfkkdfgmfgk..................', // 28
  '.........kccnmkdfgmfgk..................', // 29
  '..........kllkkrrzerrk..................', // 30
  '.........kcdfo.kmmnmfk..................', // 31
  '.........kcdfg..kdfgfk..................', // 32
  '........kcdfghk.kdfghk..................', // 33
  '........kcdfghk.kdfghk..................', // 34
  '.......kcdfgghk.kdfggk..................', // 35
  '.......kcdfggfk..kdfggk.................', // 36
  '.......kcdfggffk.kdfggk.................', // 37
  '.......kcdfggfdk..kdfggk................', // 38
  '.......kcdffgfnk..kdfgnk................', // 39
  '......kccdfmnqnk..kmnqnk................', // 40
  '......kbbllllmk....kllmk................', // 41
  '.......kkkkkkk......kkk.................', // 42
];

// DOWN F0: Dropping to one knee, bracing right hand toward ground (head bowed at (17, 22))
const BODY_DOWN_0: readonly string[] = [
  '........................................', // 21
  '........................................', // 22
  '........................................', // 23
  '........................................', // 24
  '........................................', // 25
  '........................................', // 26
  '........................................', // 27
  '..............kkkkkkk...................', // 28
  '............kkpqqrrrqkk.................', // 29
  '...........kpqrryzzryrrk................', // 30
  '..........kpqrrryyryrqrrk...............', // 31
  '..........koqqrrrqryqqrrk...............', // 32
  '...........koqqrrqqoqqrrk...............', // 33
  '...........kbbcdbbk.kqqrk...............', // 34
  '..........kpqrrqqpk..kqrk...............', // 35
  '.........kpqrrryrqk..kvwk...............', // 36 (near hand bracing weapon)
  '........kpqqryzrqk...kwwk...............', // 37
  '........kpqqryrrqk....kkk...............', // 38
  '.......kpqyzrrqrrqk.....................', // 39
  '.......koqqrrpkqrzyk....................', // 40
  '......kbbccdbk..kqryrk..................', // 41
  '......kpqqrypk..kbcddbk.................', // 42
  '......kpqqryqk..kqryzrk.................', // 43
  '......kpqqryzqk.kqryyrrk................', // 44
  '.....kpqqryzrpk.kqqryzrqk...............', // 45
  '.....kppqqrrrpk.kppqqrrqk...............', // 46
  '.....kkkkkkkkkk.kkkkkkkkk...............', // 47
];

const COAT_DOWN_0: readonly string[] = [
  '........................................', // 20
  '........................................', // 21
  '........................................', // 22
  '........................................', // 23
  '........................................', // 24
  '........................................', // 25
  '........................................', // 26
  '..............kk...kk...................', // 27
  '............kkghkkggjk..................', // 28
  '...........kdfghojhgnmk.................', // 29
  '..........kdfghjodghnmfk................', // 30
  '.........kcdfghodfgmnfgk................', // 31
  '.........kcdfgokdfgmngfk................', // 32
  '.........kcdffokdfglmfk.................', // 33
  '..........kllkkrrzerrk..................', // 34
  '.........kcdfgfkmmnmfk..................', // 35
  '........kcdfgghk.kdfgfk.................', // 36
  '.......kcdfgghfk..kdfgk.................', // 37
  '......kcdfggffk...kdfgk.................', // 38
  '......kcdfggfnk...kdfnk.................', // 39
  '.....kccdfmnqnk...kmnqk.................', // 40
  '.....kbbllllmk.....kllk.................', // 41
  '......kkkkkkk.......kk..................', // 42
];

// DOWN F1: Distinct collapsed kneeling/slumped-forward defeat pose (NOT a horizontal cigar!)
// Folded torso over bent knees, bowed head resting forward-right at x=21..28 y=36..43, coat draped over slumped back!
const BODY_DOWN_1: readonly string[] = [
  '........................................', // 21
  '........................................', // 22
  '........................................', // 23
  '........................................', // 24
  '........................................', // 25
  '........................................', // 26
  '........................................', // 27
  '........................................', // 28
  '........................................', // 29
  '........................................', // 30
  '........................................', // 31
  '........................................', // 32
  '........................................', // 33
  '........................................', // 34
  '.............kkkkkkkk...................', // 35 (slumped shoulders/upper back)
  '...........kkpqqrrryrkkk................', // 36
  '..........kpqrryzzryrrqkkk..............', // 37
  '.........kpqrrryyryrqrrquvk.............', // 38 (bowed head tucked forward-right)
  '.........koqqrrrqryqqrrtuvwvk...........', // 39
  '........kpqqrrqqoqqrrkstvvwwk...........', // 40
  '........kpqrrqbbcdbbk.kssvvuk...........', // 41
  '.......kpqyzrqqpqqrrk..kksstkk..........', // 42
  '......kbbccdbqqqryrrk...kqqvwwk.........', // 43 (collapsed braced forearm & hand)
  '......kpqqrypqqqryzrk...kqqvwwk.........', // 44
  '.....kpqqryzqqqqryyrrk..kppqkkk.........', // 45
  '.....kppqqrrrrppqqrrqk..kppqqk..........', // 46
  '.....kkkkkkkkkkkkkkkkk..kkkkkk..........', // 47 (grounded sole/knee outline on row 47)
];

const COAT_DOWN_1: readonly string[] = [
  '........................................', // 20
  '........................................', // 21
  '........................................', // 22
  '........................................', // 23
  '........................................', // 24
  '........................................', // 25
  '........................................', // 26
  '........................................', // 27
  '........................................', // 28
  '........................................', // 29
  '........................................', // 30
  '........................................', // 31
  '........................................', // 32
  '........................................', // 33
  '.............kkkkkkkk...................', // 34
  '...........kkdfghjjghkk.................', // 35 (draped trenchcoat pauldrons & high collar)
  '..........kdfghjodghnmgk................', // 36
  '.........kcdfghodfgmnfgk................', // 37
  '........kcdfgghokdfgmngk................', // 38
  '.......kcdfgghffkdfglmfk................', // 39
  '......kcdfggffdkkrrzerrk................', // 40 (cinched belt visible on slumped flank)
  '......kcdfggfnnkkmmnmfk.................', // 41
  '.....kccdfmnqnk..kdfgfk.................', // 42
  '.....kbbllllmk...kdfgnk.................', // 43
  '......kkkkkkk....kmnqnk.................', // 44
  '..................kllmk.................', // 45
  '...................kkk..................', // 46
];

// Hair for collapsed kneeling down F1 (draped cleanly over bowed head at x=21..28, y=35..41)
const HAIR_SWEPT_DOWN_1: readonly string[] = [
  '...kkkkk....',
  '.kkjlvvjkk..',
  'khijllvjjik.',
  'k0hiijjlljk.',
  '.kk0hijkjk..',
  '...kkkk.k...',
];

const HAIR_PONY_DOWN_1: readonly string[] = [
  '.....kkkkk....',
  '...kkjlvvjkk..',
  '.kkhijllvjjik.',
  'k0hjjmnijjlljk',
  'k0hiijjkkjkjk.',
  '.k0hhik..kkk..',
  '..kkkk........',
];

// ── 5. Hand-Painted System Cast Rune Sigil (in coat layer, 64x48 one-shot!) ──

// Cast F0: gathering diamond spark at palm
const CAST_SIGIL_0: readonly string[] = [
  '...k...',
  '..knk..',
  '.knqnk.',
  'knqeqnk',
  '.knqnk.',
  '..knk..',
  '...k...',
];

// Cast F1: crisp rotating diamond-hex System rune ring
const CAST_SIGIL_1: readonly string[] = [
  '.....m.....',
  '....mnm....',
  '...mnqnm...',
  '..mn.q.nm..',
  '.mn.nqn.nm.',
  'mnqnqeqnqnm',
  '.mn.nqn.nm.',
  '..mn.q.nm..',
  '...mnqnm...',
  '....mnm....',
  '.....m.....',
];

// Cast F2 (CONTACT): Focused crisp System spellburst reaching cleanly into +8..+10 px one-shot space!
const CAST_SIGIL_2: readonly string[] = [
  '......m...........',
  '.....mnm....n.....',
  '....mnqnm.........',
  '...mn.q.nm...q....',
  '..mn.nqn.nmnqen...',
  '.mn.nqeqnnqeeqnm..',
  'mnqnqeeeqeeeeeqnm.',
  '.mn.nqeqnnqeeqnm..',
  '..mn.nqn.nmnqen...',
  '...mn.q.nm...q....',
  '....mnqnm.........',
  '.....mnm....n.....',
  '......m...........',
];

// Cast F3: fading sparks (strictly inside x < 40!)
const CAST_SIGIL_3: readonly string[] = [
  '..n....',
  '.....m.',
  '.m.qn..',
  '....e..',
  '..n..m.',
  '....n..',
];

// ── 6. Hand-Painted Runeblade (Sword) Stamps & Thin Sharp Slash Smears ───────

// Ready sword held diagonally up-right from near hand (hilt at ry=13, rx=1; tip at ry=0, rx=14)
const SWORD_READY: readonly string[] = [
  '.............kk',
  '............kek',
  '...........kewk',
  '..........keowk',
  '.........keoyk.',
  '........keoyk..',
  '.......keoyk...',
  '......keoyk....',
  '.....keoyk.....',
  '....kmnxk......',
  '...kmqnk.......',
  '..kmnmk........',
  '.krtkk.........',
  'kpk............',
  'kk.............',
];

// Sword lowered slightly during cast (keeps front casting space totally clear!)
const SWORD_LOW: readonly string[] = [
  'kk.............',
  'kpk............',
  '.krtk..........',
  '..kmnmk........',
  '...kmqnk.......',
  '....kmnxk......',
  '.....keoyk.....',
  '......keoyk....',
  '.......keoyk...',
  '........keowk..',
  '.........kewk..',
  '..........kek..',
  '...........kk..',
];

// Slash F0: Sword pulled high back-left behind shoulder (reaches slightly left to x ~ 0..1)
const SWORD_SLASH_0: readonly string[] = [
  'kk.............',
  'kek............',
  'kewk...........',
  '.keowk.........',
  '..keoyk........',
  '...keoyk.......',
  '....keoyk......',
  '.....keoyk.....',
  '......keoyk....',
  '.......kmnxk...',
  '........kmqnk..',
  '........kmnmk..',
  '.........krtk..',
  '..........kpk..',
];

// Slash F1: Sword snapped straight up overhead (y = 3..20, crisp silhouette!)
const SWORD_SLASH_1: readonly string[] = [
  '..kk..',
  '..kek.',
  '.kewk.',
  '.kewk.',
  '.keowk',
  '.keoyk',
  '.keoyk',
  '.keoyk',
  '.keoyk',
  '.keoyk',
  '.keoyk',
  '.keoyk',
  '.kmnxk',
  'kmqnmk',
  '.krtk.',
  '.kpk..',
  '..kk..',
];

// Slash F2 (CONTACT, 64x48 one-shot!): Gleaming runeblade extended right to x=50 + sleek razor arc smear!
// Stamped at (26, 9) -> covers x=26..50 (+11 px sideways reach!), y=9..35! Face stays 100% UNOBSCURED!
const SWORD_SLASH_2: readonly string[] = [
  '.....m...................', // y=9
  '........mn...............', // y=10
  '..........mnq............', // y=11
  '............mnq..........', // y=12
  '..............mnqe.......', // y=13
  '................mnqe.....', // y=14
  '.................mnqe....', // y=15
  '...................nqe...', // y=16
  '....................nqe..', // y=17
  '.....................nqe.', // y=18
  '......................nqe', // y=19
  '......................nqe', // y=20
  '......................nqe', // y=21
  '.....................mnqe', // y=22
  '....................mnqe.', // y=23
  '....kk............kmnqe..', // y=24
  '...kmnk..........kewnqe..', // y=25
  '..kmqnkkkkkkkkkkkeewwqe..', // y=26 (bold gleaming steel runeblade reaching x=50!)
  '.krtkmnxeewwwoooeeewqqk..', // y=27
  'kpk.kmnxooyyyyooowwwnm...', // y=28
  'kk...kkkkkkkkkkkkkmnq....', // y=29
  '................mnq......', // y=30
  '..............lmn........', // y=31
  '...........blm...........', // y=32
];

// Slash F3 (Follow-through low right, x=24..45, fading whisper smear)
const SWORD_SLASH_3: readonly string[] = [
  '.................n....', // y=24
  '..................m...', // y=25
  '..................q...', // y=26
  '....kk............n...', // y=27
  '...krtk..........m....', // y=28
  '..kmnmk.........n.....', // y=29
  '...kmqnk.......m......', // y=30
  '....kmnxkk............', // y=31
  '.....kxoeykk..........', // y=32
  '.......kxoeykk........', // y=33
  '.........kxoeykk......', // y=34
  '...........kxoeekk....', // y=35
  '.............kxeewk...', // y=36
  '...............kewk...', // y=37
  '................kek...', // y=38
  '.................kk...', // y=39
];

// Sword resting diagonally on floor beside collapsed hunter in down F1 (x=24..37, y=41..46)
const SWORD_DOWN_1: readonly string[] = [
  '.....kk.......',
  '....kmnk......',
  '..krtmqnkkkk..',
  '.kpkkmnxooeekk',
  '..kk.kxyyooewk',
  '......kkkkkkkk',
];

// ── 7. Hand-Painted System Recurve Bow & Sharp Arrow Shot ────────────────────

// Ready recurve bow held cleanly in far hand (grip at rx=3, ry=8; bow spans 7x18)
const BOW_READY: readonly string[] = [
  '.kk....',
  'knmk...',
  'kmoxk..',
  '.lkyok.',
  '.l.kyok',
  '.l..kok',
  '.l..kok',
  '.l..kmk',
  '.l..knk', // grip (ry=8)
  '.l..kmk',
  '.l..kok',
  '.l..kok',
  '.l.kyok',
  '.lkyok.',
  'kmoxk..',
  'knmk...',
  '.kk....',
];

// Bow lowered/angled during cast
const BOW_CAST: readonly string[] = [
  '.kk...',
  'knmk..',
  'kmoxk.',
  '.lkyok',
  '.l.kok',
  '.l.kmk',
  '.l.knk',
  '.l.kmk',
  '.l.kok',
  '.lkyok',
  'kmoxk.',
  'knmk..',
  '.kk...',
];

// Shot F0: Bow raised & glowing energy arrow nocked (inside 40x48)
const BOW_SHOT_0: readonly string[] = [
  '...kk......',
  '..knmk.....',
  '..kmoxk....',
  '..l.kyok...',
  '..l..kyok..',
  '..l...kok..',
  '..l...kmk..',
  'kmmnnqenqek', // nocked glowing arrow
  '..l...kmk..',
  '..l...kok..',
  '..l..kyok..',
  '..l.kyok...',
  '..kmoxk....',
  '..knmk.....',
  '...kk......',
];

// Shot F1: Full tense draw! String pulled back left to cheek (rx=0), bow limbs bent, bright glowing arrowhead!
const BOW_SHOT_1: readonly string[] = [
  '.......kk.....',
  '......knmk....',
  '.....kmoxk....',
  '....l..kyok...',
  '...l....kyok..',
  '..l......kok..',
  '.l.......kmk..',
  'kllmmnnqqeeqek', // full draw glowing arrow
  '.l.......kmk..',
  '..l......kok..',
  '...l....kyok..',
  '....l..kyok...',
  '.....kmoxk....',
  '......knmk....',
  '.......kk.....',
];

// Shot F2 (CONTACT, 64x48 one-shot!): Released bow + SLEEK ENERGY ARROW + CLEAN SPEED STREAK to x=51!
// Stamped at (24, 18) -> bow at x=24..31, glowing arrow & clean horizontal speed lines x=31..51!
const BOW_SHOT_2: readonly string[] = [
  '..kk........................', // y=18
  '.knmk.......................', // y=19
  '.kmoxk......................', // y=20
  '..lkyok.....................', // y=21
  '..l.kyok....................', // y=22
  '..l..kok........m..n........', // y=23 (clean offset horizontal speed wisps)
  '..l..kmk..........m....nnq..', // y=24 (sleek swept arrowhead upper fin)
  '..l..knk.lmmnnqqeeeeqqeeeeek', // y=25 (blazing energy arrow shaft & tip to x=51!)
  '..l..kmk..........m....nnq..', // y=26 (sleek swept arrowhead lower fin)
  '..l..kok........m..n........', // y=27
  '..l.kyok....................', // y=28
  '..lkyok.....................', // y=29
  '.kmoxk......................', // y=30
  '.knmk.......................', // y=31
  '..kk........................', // y=32
];

// Shot F3 (Follow-through: strictly back inside 40x48!)
const BOW_SHOT_3: readonly string[] = [
  '..kk.....',
  '.knmk....',
  '.kmoxk...',
  '..lkyok..',
  '..l.kyok.',
  '..l..kok.',
  '..l..kmk.',
  '..l..knkm',
  '..l..kmk.',
  '..l..kok.',
  '..l.kyok.',
  '..lkyok..',
  '.kmoxk...',
  '.knmk....',
  '..kk.....',
];

// Bow resting on floor beside collapsed hunter in down F1 (x=25..36, y=39..46)
const BOW_DOWN_1: readonly string[] = [
  '..kkkkkkk...',
  '.knmoxxmnk..',
  'kmok...komk.',
  'kl.......lk.',
  '.lllllllll..',
];

// ── 8. Frame Assembly (Pure Pixel-Grid Stamping, Zero Shape Math) ────────────

type PoseDef = {
  readonly head: readonly string[];
  readonly headX: number;
  readonly headY: number;
  readonly bodyLower: readonly string[];
  readonly bodyY: number;
  readonly coat: readonly string[];
  readonly coatY: number;
  readonly hairSwept: readonly string[];
  readonly hairSweptOff: readonly [number, number];
  readonly hairPonyCrown: readonly string[];
  readonly hairPonyTail?: readonly string[];
  readonly hairPonyTailOff?: readonly [number, number];
  readonly sword?: { readonly rows: readonly string[]; readonly x: number; readonly y: number };
  readonly bow?: { readonly rows: readonly string[]; readonly x: number; readonly y: number };
  readonly castSigil?: { readonly rows: readonly string[]; readonly x: number; readonly y: number };
  readonly downHair?: boolean;
};

function renderHunterPose(p: PoseDef): Record<PaintedHunterPartKey, SpriteFrame> {
  // 1. Body
  const body = new PaintCanvas();
  body.stamp(p.bodyLower, 0, p.bodyY);
  if (p.head.length > 0) body.stamp(p.head, p.headX, p.headY);

  // 2. Coat (depends only on body + coat shape; cast sigil lives in coat)
  const coat = new PaintCanvas();
  coat.stamp(p.coat, 0, p.coatY);
  if (p.castSigil) coat.stamp(p.castSigil.rows, p.castSigil.x, p.castSigil.y);

  // 3. Hair Swept (depends only on body + swept hair shape)
  const hairSwept = new PaintCanvas();
  hairSwept.stamp(p.hairSwept, p.headX + p.hairSweptOff[0], p.headY + p.hairSweptOff[1]);

  // 4. Hair Ponytail (tail sits behind body silhouette, crown sits in front of head — depends ONLY on body + hair!)
  const hairPonytail = new PaintCanvas();
  if (p.hairPonyTail && p.hairPonyTailOff) {
    hairPonytail.stamp(p.hairPonyTail, p.headX + p.hairPonyTailOff[0], p.headY + p.hairPonyTailOff[1], { behind: body });
  }
  hairPonytail.stamp(p.hairPonyCrown, p.headX + p.hairSweptOff[0], p.headY + p.hairSweptOff[1]);

  // 5. Sword (depends only on body + sword shape)
  const sword = new PaintCanvas();
  if (p.sword) sword.stamp(p.sword.rows, p.sword.x, p.sword.y);

  // 6. Bow (depends only on body + bow shape)
  const bow = new PaintCanvas();
  if (p.bow) bow.stamp(p.bow.rows, p.bow.x, p.bow.y);

  return {
    body: body.trim(),
    coat: coat.trim(),
    hairSwept: hairSwept.trim(),
    hairPonytail: hairPonytail.trim(),
    sword: sword.trim(),
    bow: bow.trim(),
  };
}

function makeReadyPose(bobY: number, hairWind = false): PoseDef {
  return {
    head: HEAD_34,
    headX: 16,
    headY: 14 + bobY,
    bodyLower: BODY_READY_LOWER,
    bodyY: 21,
    coat: COAT_READY,
    coatY: 20 + bobY,
    hairSwept: hairWind ? HAIR_SWEPT_WIND : HAIR_SWEPT_IDLE,
    hairSweptOff: [-2, -2],
    hairPonyCrown: HAIR_PONY_CROWN,
    hairPonyTail: hairWind ? HAIR_PONY_TAIL_WHIP : HAIR_PONY_TAIL_IDLE,
    hairPonyTailOff: [-9, -1],
    sword: { rows: SWORD_READY, x: 18, y: 18 + bobY },
    bow: { rows: BOW_READY, x: 24, y: 20 + bobY },
  };
}

const HUNTER_CLIP_POSES: Readonly<Record<'idle' | 'move' | 'slash' | 'shot' | 'cast' | 'hurt' | 'down', { readonly poses: readonly PoseDef[]; readonly contact?: number }>> = {
  idle: {
    poses: [
      makeReadyPose(0, false),
      makeReadyPose(-1, false),
      makeReadyPose(-1, true),
      makeReadyPose(0, false),
    ],
  },
  move: {
    poses: [
      {
        head: HEAD_34,
        headX: 17,
        headY: 14,
        bodyLower: BODY_MOVE_A,
        bodyY: 21,
        coat: COAT_MOVE_A,
        coatY: 20,
        hairSwept: HAIR_SWEPT_WIND,
        hairSweptOff: [-2, -2],
        hairPonyCrown: HAIR_PONY_CROWN,
        hairPonyTail: HAIR_PONY_TAIL_WHIP,
        hairPonyTailOff: [-9, -1],
        sword: { rows: SWORD_READY, x: 18, y: 18 },
        bow: { rows: BOW_READY, x: 25, y: 20 },
      },
      {
        head: HEAD_34,
        headX: 16,
        headY: 13,
        bodyLower: BODY_MOVE_PASS,
        bodyY: 21,
        coat: COAT_MOVE_PASS,
        coatY: 19,
        hairSwept: HAIR_SWEPT_IDLE,
        hairSweptOff: [-2, -2],
        hairPonyCrown: HAIR_PONY_CROWN,
        hairPonyTail: HAIR_PONY_TAIL_IDLE,
        hairPonyTailOff: [-9, -1],
        sword: { rows: SWORD_READY, x: 18, y: 17 },
        bow: { rows: BOW_READY, x: 24, y: 19 },
      },
      {
        head: HEAD_34,
        headX: 17,
        headY: 14,
        bodyLower: BODY_MOVE_B,
        bodyY: 21,
        coat: COAT_MOVE_A,
        coatY: 20,
        hairSwept: HAIR_SWEPT_WIND,
        hairSweptOff: [-2, -2],
        hairPonyCrown: HAIR_PONY_CROWN,
        hairPonyTail: HAIR_PONY_TAIL_WHIP,
        hairPonyTailOff: [-9, -1],
        sword: { rows: SWORD_READY, x: 19, y: 18 },
        bow: { rows: BOW_READY, x: 25, y: 20 },
      },
      {
        head: HEAD_34,
        headX: 16,
        headY: 13,
        bodyLower: BODY_MOVE_PASS,
        bodyY: 21,
        coat: COAT_MOVE_PASS,
        coatY: 19,
        hairSwept: HAIR_SWEPT_IDLE,
        hairSweptOff: [-2, -2],
        hairPonyCrown: HAIR_PONY_CROWN,
        hairPonyTail: HAIR_PONY_TAIL_IDLE,
        hairPonyTailOff: [-9, -1],
        sword: { rows: SWORD_READY, x: 18, y: 17 },
        bow: { rows: BOW_READY, x: 24, y: 19 },
      },
    ],
  },
  slash: {
    contact: 2,
    poses: [
      // F0: Coiled back windup (blade pulled back-left to x=0)
      {
        head: HEAD_34_FOCUS,
        headX: 14,
        headY: 14,
        bodyLower: BODY_SLASH_0,
        bodyY: 21,
        coat: COAT_SLASH_0,
        coatY: 20,
        hairSwept: HAIR_SWEPT_IDLE,
        hairSweptOff: [-2, -2],
        hairPonyCrown: HAIR_PONY_CROWN,
        hairPonyTail: HAIR_PONY_TAIL_IDLE,
        hairPonyTailOff: [-9, -1],
        sword: { rows: SWORD_SLASH_0, x: -1, y: 12 },
      },
      // F1: High overhead raise (blade tip up to y=3)
      {
        head: HEAD_34_FOCUS,
        headX: 16,
        headY: 14,
        bodyLower: BODY_SLASH_1,
        bodyY: 21,
        coat: COAT_SLASH_1,
        coatY: 20,
        hairSwept: HAIR_SWEPT_WIND,
        hairSweptOff: [-2, -2],
        hairPonyCrown: HAIR_PONY_CROWN,
        hairPonyTail: HAIR_PONY_TAIL_WHIP,
        hairPonyTailOff: [-9, -1],
        sword: { rows: SWORD_SLASH_1, x: 20, y: 4 },
      },
      // F2 (CONTACT): Explosive lunge cleave reaching x=50 (+11 px past tile edge!) with crisp razor smear
      {
        head: HEAD_34_FOCUS,
        headX: 19,
        headY: 14,
        bodyLower: BODY_SLASH_2,
        bodyY: 21,
        coat: COAT_SLASH_2,
        coatY: 20,
        hairSwept: HAIR_SWEPT_WIND,
        hairSweptOff: [-2, -2],
        hairPonyCrown: HAIR_PONY_CROWN,
        hairPonyTail: HAIR_PONY_TAIL_WHIP,
        hairPonyTailOff: [-9, -1],
        sword: { rows: SWORD_SLASH_2, x: 26, y: 9 },
      },
      // F3: Follow-through low right (reaches x=45)
      {
        head: HEAD_34_FOCUS,
        headX: 18,
        headY: 14,
        bodyLower: BODY_SLASH_3,
        bodyY: 21,
        coat: COAT_SLASH_3,
        coatY: 20,
        hairSwept: HAIR_SWEPT_WIND,
        hairSweptOff: [-2, -2],
        hairPonyCrown: HAIR_PONY_CROWN,
        hairPonyTail: HAIR_PONY_TAIL_WHIP,
        hairPonyTailOff: [-9, -1],
        sword: { rows: SWORD_SLASH_3, x: 24, y: 24 },
      },
      // F4: Recovery guard — strictly back inside 40x48!
      makeReadyPose(0, false),
    ],
  },
  shot: {
    contact: 2,
    poses: [
      // F0: Raise bow & nock
      {
        head: HEAD_34_FOCUS,
        headX: 15,
        headY: 14,
        bodyLower: BODY_SHOT_DRAW,
        bodyY: 21,
        coat: COAT_SHOT_DRAW,
        coatY: 20,
        hairSwept: HAIR_SWEPT_IDLE,
        hairSweptOff: [-2, -2],
        hairPonyCrown: HAIR_PONY_CROWN,
        hairPonyTail: HAIR_PONY_TAIL_IDLE,
        hairPonyTailOff: [-9, -1],
        bow: { rows: BOW_SHOT_0, x: 24, y: 18 },
      },
      // F1: Full tense draw
      {
        head: HEAD_34_FOCUS,
        headX: 15,
        headY: 14,
        bodyLower: BODY_SHOT_DRAW,
        bodyY: 21,
        coat: COAT_SHOT_DRAW,
        coatY: 20,
        hairSwept: HAIR_SWEPT_WIND,
        hairSweptOff: [-2, -2],
        hairPonyCrown: HAIR_PONY_CROWN,
        hairPonyTail: HAIR_PONY_TAIL_WHIP,
        hairPonyTailOff: [-9, -1],
        bow: { rows: BOW_SHOT_1, x: 18, y: 18 },
      },
      // F2 (CONTACT): Release! Arrow & sleek speed streak shoot to x=51 (+12 px reach!)
      {
        head: HEAD_34_FOCUS,
        headX: 16,
        headY: 14,
        bodyLower: BODY_SHOT_RELEASE,
        bodyY: 21,
        coat: COAT_SHOT_RELEASE,
        coatY: 20,
        hairSwept: HAIR_SWEPT_WIND,
        hairSweptOff: [-2, -2],
        hairPonyCrown: HAIR_PONY_CROWN,
        hairPonyTail: HAIR_PONY_TAIL_WHIP,
        hairPonyTailOff: [-9, -1],
        bow: { rows: BOW_SHOT_2, x: 24, y: 18 },
      },
      // F3: Follow-through — strictly back inside 40x48!
      {
        head: HEAD_34,
        headX: 16,
        headY: 14,
        bodyLower: BODY_READY_LOWER,
        bodyY: 21,
        coat: COAT_READY,
        coatY: 20,
        hairSwept: HAIR_SWEPT_IDLE,
        hairSweptOff: [-2, -2],
        hairPonyCrown: HAIR_PONY_CROWN,
        hairPonyTail: HAIR_PONY_TAIL_IDLE,
        hairPonyTailOff: [-9, -1],
        bow: { rows: BOW_SHOT_3, x: 24, y: 19 },
      },
    ],
  },
  cast: {
    contact: 2,
    poses: [
      // F0: Gather spark
      {
        head: HEAD_34_FOCUS,
        headX: 16,
        headY: 14,
        bodyLower: BODY_READY_LOWER,
        bodyY: 21,
        coat: COAT_READY,
        coatY: 20,
        hairSwept: HAIR_SWEPT_IDLE,
        hairSweptOff: [-2, -2],
        hairPonyCrown: HAIR_PONY_CROWN,
        hairPonyTail: HAIR_PONY_TAIL_IDLE,
        hairPonyTailOff: [-9, -1],
        sword: { rows: SWORD_LOW, x: 17, y: 31 },
        bow: { rows: BOW_CAST, x: 14, y: 26 },
        castSigil: { rows: CAST_SIGIL_0, x: 26, y: 24 },
      },
      // F1: Focus crisp System rune sigil
      {
        head: HEAD_34_FOCUS,
        headX: 17,
        headY: 14,
        bodyLower: BODY_CAST_THRUST,
        bodyY: 21,
        coat: COAT_MOVE_A,
        coatY: 20,
        hairSwept: HAIR_SWEPT_WIND,
        hairSweptOff: [-2, -2],
        hairPonyCrown: HAIR_PONY_CROWN,
        hairPonyTail: HAIR_PONY_TAIL_WHIP,
        hairPonyTailOff: [-9, -1],
        sword: { rows: SWORD_LOW, x: 16, y: 31 },
        bow: { rows: BOW_CAST, x: 14, y: 27 },
        castSigil: { rows: CAST_SIGIL_1, x: 29, y: 20 },
      },
      // F2 (CONTACT): Radiant System sigil burst reaching x=47 (+8 px past tile edge!)
      {
        head: HEAD_34_FOCUS,
        headX: 17,
        headY: 14,
        bodyLower: BODY_CAST_THRUST,
        bodyY: 21,
        coat: COAT_MOVE_A,
        coatY: 20,
        hairSwept: HAIR_SWEPT_WIND,
        hairSweptOff: [-2, -2],
        hairPonyCrown: HAIR_PONY_CROWN,
        hairPonyTail: HAIR_PONY_TAIL_WHIP,
        hairPonyTailOff: [-9, -1],
        sword: { rows: SWORD_LOW, x: 16, y: 31 },
        bow: { rows: BOW_CAST, x: 14, y: 27 },
        castSigil: { rows: CAST_SIGIL_2, x: 30, y: 19 },
      },
      // F3: Dissipate — strictly back inside 40x48!
      {
        head: HEAD_34,
        headX: 16,
        headY: 14,
        bodyLower: BODY_READY_LOWER,
        bodyY: 21,
        coat: COAT_READY,
        coatY: 20,
        hairSwept: HAIR_SWEPT_IDLE,
        hairSweptOff: [-2, -2],
        hairPonyCrown: HAIR_PONY_CROWN,
        hairPonyTail: HAIR_PONY_TAIL_IDLE,
        hairPonyTailOff: [-9, -1],
        sword: { rows: SWORD_READY, x: 18, y: 18 },
        bow: { rows: BOW_READY, x: 24, y: 20 },
        castSigil: { rows: CAST_SIGIL_3, x: 31, y: 22 },
      },
    ],
  },
  hurt: {
    poses: [
      {
        head: HEAD_34_HURT,
        headX: 13,
        headY: 14,
        bodyLower: BODY_HURT_0,
        bodyY: 21,
        coat: COAT_HURT_0,
        coatY: 20,
        hairSwept: HAIR_SWEPT_HURT,
        hairSweptOff: [-2, -2],
        hairPonyCrown: HAIR_PONY_CROWN,
        hairPonyTail: HAIR_PONY_TAIL_UP,
        hairPonyTailOff: [-7, -2],
        sword: { rows: SWORD_READY, x: 16, y: 18 },
        bow: { rows: BOW_READY, x: 22, y: 20 },
      },
      {
        head: HEAD_34_HURT,
        headX: 15,
        headY: 14,
        bodyLower: BODY_READY_LOWER,
        bodyY: 21,
        coat: COAT_READY,
        coatY: 20,
        hairSwept: HAIR_SWEPT_IDLE,
        hairSweptOff: [-2, -2],
        hairPonyCrown: HAIR_PONY_CROWN,
        hairPonyTail: HAIR_PONY_TAIL_IDLE,
        hairPonyTailOff: [-9, -1],
        sword: { rows: SWORD_READY, x: 17, y: 18 },
        bow: { rows: BOW_READY, x: 23, y: 20 },
      },
    ],
  },
  down: {
    poses: [
      // F0: Dropping to one knee
      {
        head: HEAD_34_BOWED,
        headX: 16,
        headY: 22,
        bodyLower: BODY_DOWN_0,
        bodyY: 21,
        coat: COAT_DOWN_0,
        coatY: 20,
        hairSwept: HAIR_SWEPT_IDLE,
        hairSweptOff: [-2, -2],
        hairPonyCrown: HAIR_PONY_CROWN,
        hairPonyTail: HAIR_PONY_TAIL_IDLE,
        hairPonyTailOff: [-9, -1],
        sword: { rows: SWORD_LOW, x: 20, y: 34 },
        bow: { rows: BOW_DOWN_1, x: 22, y: 40 },
      },
      // F1: Collapsed kneeling/slumped-forward defeat pose (distinct from a horizontal cigar!)
      {
        head: [], // sculpted directly inside BODY_DOWN_1
        headX: 21,
        headY: 36,
        bodyLower: BODY_DOWN_1,
        bodyY: 21,
        coat: COAT_DOWN_1,
        coatY: 20,
        hairSwept: HAIR_SWEPT_DOWN_1,
        hairSweptOff: [-1, 0],
        hairPonyCrown: HAIR_PONY_DOWN_1,
        sword: { rows: SWORD_DOWN_1, x: 24, y: 41 },
        bow: { rows: BOW_DOWN_1, x: 25, y: 42 },
        downHair: true,
      },
    ],
  },
};

/** Builds all 6 hand-painted customizable hunter part documents. */
export function buildPaintedHunterParts(): Readonly<Record<PaintedHunterPartKey, SpriteHunterPartDoc>> {
  const allClips = ['idle', 'move', 'slash', 'shot', 'cast', 'hurt', 'down'] as const;
  const swordClips = ['idle', 'move', 'slash', 'cast', 'hurt', 'down'] as const;
  const bowClips = ['idle', 'move', 'shot', 'cast', 'hurt', 'down'] as const;

  const renderedByClip = new Map<string, readonly Record<PaintedHunterPartKey, SpriteFrame>[]>();
  for (const clipName of allClips) {
    renderedByClip.set(clipName, HUNTER_CLIP_POSES[clipName].poses.map(renderHunterPose));
  }

  const buildDoc = (
    key: PaintedHunterPartKey,
    id: string,
    layer: SpriteHunterLayer,
    palette: SpritePalette,
    clipNames: readonly (typeof allClips)[number][],
  ): SpriteHunterPartDoc => {
    const rawFrames: SpriteFrame[] = [];
    const spans: { readonly name: (typeof allClips)[number]; readonly start: number; readonly len: number; readonly contact: number | undefined }[] = [];
    for (const clipName of clipNames) {
      const list = renderedByClip.get(clipName)!;
      spans.push({ name: clipName, start: rawFrames.length, len: list.length, contact: HUNTER_CLIP_POSES[clipName].contact });
      for (const item of list) rawFrames.push(item[key]);
    }
    const { pool, indices } = dedupPaintFrames(rawFrames);
    const clips: Record<string, { readonly frames: readonly number[]; readonly contact?: number }> = {};
    for (const sp of spans) {
      const frames = indices.slice(sp.start, sp.start + sp.len);
      clips[sp.name] = sp.contact !== undefined ? { frames, contact: sp.contact } : { frames };
    }
    return {
      kind: 'hunter-part',
      id,
      layer,
      density: 'fine',
      grid: { w: 40, h: 48, scale: 1 },
      feet: { x: 20, y: 48 },
      groundWidth: 22,
      palette,
      frames: pool,
      clips: clips as SpriteClips,
    };
  };

  return {
    body: buildDoc('body', 'hunter-body', 'body', BODY_PALETTE, allClips),
    coat: buildDoc('coat', 'hunter-coat', 'outfit', COAT_PALETTE, allClips),
    hairSwept: buildDoc('hairSwept', 'hunter-hair-swept', 'hair', HAIR_SWEPT_PALETTE, allClips),
    hairPonytail: buildDoc('hairPonytail', 'hunter-hair-ponytail', 'hair', HAIR_PONYTAIL_PALETTE, allClips),
    sword: buildDoc('sword', 'hunter-sword', 'weapon', WEAPON_PALETTE, swordClips),
    bow: buildDoc('bow', 'hunter-bow', 'weapon', WEAPON_PALETTE, bowClips),
  };
}
