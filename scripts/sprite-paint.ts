// sprite-paint.ts: builds and writes the hand-painted proof sprite documents
// (hunter.ts, enemy-demon.ts, enemy-dragon.ts). Never uses procedural shape math.
// Bare run writes nothing; pass --write to emit the painted TypeScript documents.
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type {
  SpriteClips,
  SpriteEnemyDoc,
  SpriteFrame,
  SpriteHunterPartDoc,
  SpritePalette,
} from '../src/core/registry/sprites/types.ts';
import { buildPaintedDemonDoc } from './sprite-paint-demon.ts';
import { buildPaintedDragonDoc } from './sprite-paint-dragon.ts';
import { buildPaintedHunterParts, type PaintedHunterPartKey } from './sprite-paint-hunter.ts';

const REPO_ROOT = dirname(import.meta.dir);
const SPRITES_DIR = join(REPO_ROOT, 'src/core/registry/sprites');

function formatPalette(palette: SpritePalette): string {
  const lines = Object.entries(palette).map(([k, v]) => {
    const key = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(k) ? k : `'${k}'`;
    if (v.kind === 'fixed') return `    ${key}: { kind: 'fixed', hex: '${v.hex}' },`;
    return `    ${key}: { kind: 'ramp', ramp: '${v.ramp}', shade: ${v.shade} },`;
  });
  return `{\n${lines.join('\n')}\n  }`;
}

function formatFrames(frames: readonly SpriteFrame[]): string {
  const blocks = frames.map(f => {
    const rows = f.rows.map(r => `        '${r}',`).join('\n');
    return `    {\n      x: ${f.x}, y: ${f.y},\n      rows: [\n${rows}\n      ],\n    },`;
  });
  return `[\n${blocks.join('\n')}\n  ]`;
}

function formatClips(clips: SpriteClips): string {
  const lines: string[] = [];
  for (const [name, clip] of Object.entries(clips)) {
    if (!clip) continue;
    const contact = clip.contact !== undefined ? `, contact: ${clip.contact}` : '';
    lines.push(`    ${name}: { frames: [${clip.frames.join(', ')}]${contact} },`);
  }
  return `{\n${lines.join('\n')}\n  }`;
}

/** Formats the painted hunter.ts document module. */
export function emitPaintedHunterModule(parts: Readonly<Record<PaintedHunterPartKey, SpriteHunterPartDoc>>): string {
  const order: readonly PaintedHunterPartKey[] = ['body', 'coat', 'hairSwept', 'hairPonytail', 'sword', 'bow'];
  const blocks = order.map(key => {
    const doc = parts[key];
    return `  ${key}: {
    kind: 'hunter-part',
    id: '${doc.id}',
    layer: '${doc.layer}',
    density: '${doc.density}',
    grid: { w: ${doc.grid.w}, h: ${doc.grid.h}, scale: ${doc.grid.scale} },
    feet: { x: ${doc.feet.x}, y: ${doc.feet.y} },
    groundWidth: ${doc.groundWidth},
    palette: ${formatPalette(doc.palette)},
    frames: ${formatFrames(doc.frames)},
    clips: ${formatClips(doc.clips)},
  },`;
  });
  return `// hunter.ts: modular customizable hunter sprite parts (40x48 standing / 64x48 one-shot at 1:1).
// Source: painted (original hand-painted pixel art; scripts/sprite-gen.ts never rewrites this file).
import type { SpriteHunterPartDoc } from './types.ts';

/** Canonical keys for the built-in hunter part library. */
export type SpriteHunterPartKey = 'body' | 'coat' | 'hairSwept' | 'hairPonytail' | 'sword' | 'bow';

/** Modular hunter parts: base body, trenchcoat outfit, two hairstyles (swept, ponytail) and two weapons (sword, bow). */
export const HUNTER_PARTS: Readonly<Record<SpriteHunterPartKey, SpriteHunterPartDoc>> = {
${blocks.join('\n')}
};

/** Ordered list of every built-in hunter part document. */
export const HUNTER_PART_LIST: readonly SpriteHunterPartDoc[] = [
  HUNTER_PARTS.body,
  HUNTER_PARTS.coat,
  HUNTER_PARTS.hairSwept,
  HUNTER_PARTS.hairPonytail,
  HUNTER_PARTS.sword,
  HUNTER_PARTS.bow,
];
`;
}

/** Formats one painted enemy sprite document module. */
export function emitPaintedEnemyModule(doc: SpriteEnemyDoc, typeName: string): string {
  const constName = `ENEMY_${typeName.toUpperCase()}`;
  return `// enemy-${typeName}.ts: ${typeName} enemy sprite document (icon '${doc.icon}', 40x48 standing / 64x48 one-shot at 1:1).
// Source: painted (original hand-painted pixel art; scripts/sprite-gen.ts never rewrites this file).
import type { SpriteEnemyDoc } from './types.ts';

/** Enemy sprite sheet for monster type '${typeName}' (icon '${doc.icon}'). */
export const ${constName}: SpriteEnemyDoc = {
  kind: 'enemy',
  id: '${doc.id}',
  icon: '${doc.icon}',
  density: '${doc.density}',
  grid: { w: ${doc.grid.w}, h: ${doc.grid.h}, scale: ${doc.grid.scale} },
  feet: { x: ${doc.feet.x}, y: ${doc.feet.y} },
  groundWidth: ${doc.groundWidth},
  palette: ${formatPalette(doc.palette)},
  frames: ${formatFrames(doc.frames)},
  clips: ${formatClips(doc.clips)},
};
`;
}

/** Builds all hand-painted proof documents in memory without writing to disk. */
export function buildPaintedProofDocs(): {
  readonly hunterParts: Readonly<Record<PaintedHunterPartKey, SpriteHunterPartDoc>>;
  readonly demon: SpriteEnemyDoc;
  readonly dragon: SpriteEnemyDoc;
} {
  return {
    hunterParts: buildPaintedHunterParts(),
    demon: buildPaintedDemonDoc(),
    dragon: buildPaintedDragonDoc(),
  };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let write = false;
  for (const arg of args) {
    if (arg === '--write') write = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!write) {
    console.log('No action flags given; wrote nothing. Pass --write to write painted proof sprite documents.');
    return;
  }
  const { hunterParts, demon, dragon } = buildPaintedProofDocs();
  await mkdir(SPRITES_DIR, { recursive: true });
  await Bun.write(join(SPRITES_DIR, 'hunter.ts'), emitPaintedHunterModule(hunterParts));
  await Bun.write(join(SPRITES_DIR, 'enemy-demon.ts'), emitPaintedEnemyModule(demon, 'demon'));
  await Bun.write(join(SPRITES_DIR, 'enemy-dragon.ts'), emitPaintedEnemyModule(dragon, 'dragon'));
  console.log('Wrote painted proof documents: hunter.ts, enemy-demon.ts, enemy-dragon.ts');
}

if (import.meta.main) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}
