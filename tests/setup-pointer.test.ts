// Standing setup-pointer lint: first-run setup and starter-load modules point at The Ledger only, never import
// The Empty Seat or name it, and no source file instructs the GM to "Start a story for ...".
import { readdir } from 'node:fs/promises';
import { describe, expect, test } from 'bun:test';

const ROOT = `${import.meta.dir}/..`;

const SETUP_FILES = [
  'src/core/starter.ts',
  'src/core/first-run.ts',
  'src/views/onboard.js',
  'src/views/starter.js',
  'src/views/room.js',
] as const;

const importsEmptySeat = (src: string): boolean => /['"][^'"]*empty-seat(?:\.ts)?['"]/.test(src);
const namesEmptySeat = (src: string): boolean => /\bThe Empty Seat\b/.test(src);
const hasStartStoryFor = (src: string): boolean => /\bStart a story for\b/.test(src);

describe('setup points at The Ledger only', () => {
  test('the setup-pointer checks catch synthetic violations', () => {
    expect(importsEmptySeat("import { emptySeatStory } from './registry/empty-seat.ts';")).toBe(true);
    expect(importsEmptySeat("import { LEDGER_WORDS } from './ledger-copy.ts';")).toBe(false);
    expect(namesEmptySeat("const x = 'Load The Empty Seat now';")).toBe(true);
    expect(namesEmptySeat("const x = 'The Ledger (Mission 1)';")).toBe(false);
    expect(hasStartStoryFor('Tap Start a story for The Empty Seat.')).toBe(true);
    expect(hasStartStoryFor('Tap Start a story.')).toBe(false);
  });

  test('setup and starter-load modules neither import empty-seat nor contain "The Empty Seat"', async () => {
    const hits: string[] = [];
    for (const rel of SETUP_FILES) {
      const src = await Bun.file(`${ROOT}/${rel}`).text();
      if (importsEmptySeat(src)) hits.push(`${rel}: imports empty-seat`);
      if (namesEmptySeat(src)) hits.push(`${rel}: mentions "The Empty Seat"`);
    }
    expect(hits).toEqual([]);
  });

  test('"Start a story for" appears nowhere in src/', async () => {
    const hits: string[] = [];
    const names = (await readdir(`${ROOT}/src`, { recursive: true })).filter(name => /\.(ts|js)$/.test(name)).sort();
    for (const name of names) {
      const src = await Bun.file(`${ROOT}/src/${name}`).text();
      if (hasStartStoryFor(src)) hits.push(`src/${name}`);
    }
    expect(hits).toEqual([]);
  });

  test('GM Stories keeps Load starter campaign, Start a story, and New story non-primary while no story runs', async () => {
    const src = await Bun.file(`${ROOT}/src/views/stories.js`).text();
    const start = src.indexOf('function bodyHtml()');
    expect(start).toBeGreaterThan(-1);
    const body = src.slice(start, src.indexOf('function wire(', start));
    expect(body).not.toContain('primary');
  });
});
