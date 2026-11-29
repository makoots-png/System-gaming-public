// Consistency guards for the world S-rank figures (the owner's 29 Nov 2026 ruling).
// Reads docs/world/prices.ts and world docs as text without importing prices.ts (which runs its CLI).
import { readdir } from 'node:fs/promises';
import { describe, expect, test } from 'bun:test';

const ROOT = `${import.meta.dir}/..`;
const SEARCH_ROOTS = ['docs/world', 'docs/gm', 'src', 'public'] as const;
const BINARY_EXT = /\.(?:png|jpe?g|gif|ico|webp|woff2?|ttf|otf|mp3|wav|ogg|pdf|zip)$/i;

type RankKey = 'E' | 'D' | 'C' | 'B' | 'A' | 'S';
const RANKS: readonly RankKey[] = ['E', 'D', 'C', 'B', 'A', 'S'];

function parseRankMap(source: string, fieldName: string): Record<RankKey, number> {
  const re = new RegExp(`${fieldName}:\\s*\\{([^}]+)\\}`);
  const match = re.exec(source);
  if (!match) throw new Error(`Could not find ${fieldName} in docs/world/prices.ts`);
  const body = match[1]!;
  const out = {} as Record<RankKey, number>;
  for (const r of RANKS) {
    const entry = new RegExp(`\\b${r}:\\s*([0-9._]+)`).exec(body);
    if (!entry) throw new Error(`Missing rank ${r} in ${fieldName}`);
    out[r] = Number(entry[1]!.replace(/_/g, ''));
  }
  return out;
}

function parseNumberField(source: string, fieldName: string): number {
  const match = new RegExp(`\\b${fieldName}:\\s*([0-9._]+)`).exec(source);
  if (!match) throw new Error(`Could not find ${fieldName} in docs/world/prices.ts`);
  return Number(match[1]!.replace(/_/g, ''));
}

function nice(n: number): string {
  if (n >= 100) {
    const p = 10 ** (Math.floor(Math.log10(n)) - 1);
    return (Math.round(n / p) * p).toLocaleString('en-US');
  }
  if (n >= 10) return String(Math.round(n));
  return n.toFixed(1).replace(/\.0$/, '');
}

async function listTextFiles(roots: readonly string[]): Promise<string[]> {
  const files: string[] = [];
  for (const dir of roots) {
    const entries = (await readdir(`${ROOT}/${dir}`, { recursive: true })).sort();
    for (const entry of entries) {
      if (BINARY_EXT.test(entry)) continue;
      const rel = `${dir}/${entry}`;
      const stat = await Bun.file(`${ROOT}/${rel}`).stat();
      if (stat.isFile()) files.push(rel);
    }
  }
  return files;
}

describe('world S-rank figures', () => {
  test('WORLD.rankShare sums to 1,000,000 millionths and matches power.md rate and population bounds', async () => {
    const pricesText = await Bun.file(`${ROOT}/docs/world/prices.ts`).text();
    const powerText = await Bun.file(`${ROOT}/docs/world/power.md`).text();

    const rankShare = parseRankMap(pricesText, 'rankShare');
    const millionths = RANKS.reduce((sum, r) => sum + Math.round(rankShare[r] * 1_000_000), 0);
    expect(millionths).toBe(1_000_000);

    const roundedOneIn = Math.round(1 / rankShare.S / 1000) * 1000;
    expect(roundedOneIn).toBe(27_000);

    const sRow = powerText.split(/\r?\n/).find(line => line.startsWith('| S |'));
    expect(sRow).toBeDefined();
    expect(sRow!).toContain(`| 1 in ${roundedOneIn.toLocaleString('en-US')} |`);

    const usSRanks = 680_000 * rankShare.S;
    expect(usSRanks).toBeGreaterThanOrEqual(24);
    expect(usSRanks).toBeLessThanOrEqual(26);

    const worldSRanks = 16_000_000 * rankShare.S;
    expect(worldSRanks).toBeGreaterThanOrEqual(575);
    expect(worldSRanks).toBeLessThanOrEqual(625);
  });

  test('economy.md gate-count S row matches values computed from prices.ts constants', async () => {
    const pricesText = await Bun.file(`${ROOT}/docs/world/prices.ts`).text();
    const economyText = await Bun.file(`${ROOT}/docs/world/economy.md`).text();

    const cityPeople = parseNumberField(pricesText, 'cityPeople');
    const awakenedOneIn = parseNumberField(pricesText, 'awakenedOneIn');
    const worldGatesAMonth = parseNumberField(pricesText, 'worldGatesAMonth');
    const rankShare = parseRankMap(pricesText, 'rankShare');
    const worldGateShare = parseRankMap(pricesText, 'worldGateShare');

    const h = (cityPeople / awakenedOneIn) * rankShare.S;
    const g = worldGatesAMonth * worldGateShare.S;
    const gatesCol = g >= 1 ? nice(g) : g.toFixed(2);
    const seatsCol = g * 4 >= 1 ? nice(g * 4) : (g * 4).toFixed(2);
    const expectedRow = `| S | ${nice(h)} | ${gatesCol} | ${seatsCol} | ${((g * 4) / h).toFixed(2)} |`;

    const blockMatch = /<!-- prices:gate-count -->([\s\S]*?)<!-- \/prices:gate-count -->/.exec(economyText);
    expect(blockMatch).not.toBeNull();
    const sRow = blockMatch![1]!.split(/\r?\n/).find(line => line.startsWith('| S |'));
    expect(sRow).toBe(expectedRow);
  });

  test('13.5 million and 340 million appear only in docs/world/power.md across docs/world, docs/gm, src, and public', async () => {
    const files = await listTextFiles(SEARCH_ROOTS);
    const mathHits: string[] = [];
    const mathOnlyRe = /\b(?:13\.5|340)\s+million\b/i;

    for (const rel of files) {
      const text = await Bun.file(`${ROOT}/${rel}`).text();
      if (mathOnlyRe.test(text)) mathHits.push(rel);
    }

    expect(mathHits).toEqual(['docs/world/power.md']);

    const powerText = await Bun.file(`${ROOT}/docs/world/power.md`).text();
    expect(powerText).toMatch(/\b13\.5\s+million\b/i);
    expect(powerText).toMatch(/\b340\s+million\b/i);
  });

  test('careers.md and power.md state the 600 world S-rank figure', async () => {
    for (const rel of ['docs/world/careers.md', 'docs/world/power.md']) {
      const text = await Bun.file(`${ROOT}/${rel}`).text();
      expect(text, `${rel} should state about 600 world S-ranks`).toMatch(/\babout\s+600\b/i);
    }
  });

  test('no file under docs/world, docs/gm, src, or public holds retired world S-rank figures', async () => {
    const retiredPatterns: readonly { readonly label: string; readonly re: RegExp }[] = [
      { label: 'old world word count', re: new RegExp(['fourteen', 'hundred'].join('\\s+'), 'i') },
      { label: 'old numeric rate', re: new RegExp(['1', 'in', '10,000'].join('\\s+'), 'i') },
      { label: 'old worded rate', re: new RegExp(['one', 'in', 'ten', 'thousand'].join('\\s+'), 'i') },
      { label: 'old numeric world count', re: new RegExp(['1,400', 'S-rank'].join('\\s+'), 'i') },
      { label: 'old rankShare S constant', re: new RegExp(`S:\\s*0\\.00${'01'}\\b`, 'i') },
    ];

    const files = await listTextFiles(SEARCH_ROOTS);
    const hits: string[] = [];

    for (const rel of files) {
      const lines = (await Bun.file(`${ROOT}/${rel}`).text()).split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        for (const { label, re } of retiredPatterns) {
          if (re.test(line)) hits.push(`${rel}:${i + 1} (${label}): ${line.trim()}`);
        }
      }
    }

    expect(hits).toEqual([]);
  });
});
