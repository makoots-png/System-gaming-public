// sprites-l9.e2e.ts: Chromium verification of L9 (all 140 PNG files decoded through src/edge/sprites.ts match the
// disk checker path byte-for-byte), notices-before-first-PNG, single-document fetch, server Cache-Control header,
// live strip canvas->blob bake, and single-report failure fallback.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodePngRgba } from '../../scripts/sprite-png.ts';
import { PNG_SPRITE_BY_ID } from '../../src/core/registry/sprites/png-manifest.ts';
import { PNG_PROVENANCE } from '../../src/core/registry/sprites/png-provenance.ts';
import { SPRITE_NOTICE_PATHS } from '../../src/edge/sprites.ts';
import { expect, test } from './helpers.ts';

const sha256Hex = async (bytes: Uint8Array): Promise<string> => {
  const buf = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
};

test.describe('Unit 5a: L9 browser PNG decode and edge/sprites.ts loader in Chromium', () => {
  test('Chromium decodes all 140 shipped sprite PNGs via edge/sprites.ts with byte-for-byte identical RGBA to disk checker (L9)', async ({
    device,
  }) => {
    expect(PNG_PROVENANCE).toHaveLength(140);

    // Compute ground-truth straight 8-bit RGBA hashes from disk via the independent checker decoder in scripts/sprite-png.ts.
    const expected = new Map<string, { w: number; h: number; sha: string }>();
    for (const row of PNG_PROVENANCE) {
      const diskBytes = new Uint8Array(readFileSync(join('public', row.publicPath)));
      const decoded = await decodePngRgba(diskBytes);
      expected.set(row.publicPath, {
        w: decoded.width,
        h: decoded.height,
        sha: await sha256Hex(decoded.rgba),
      });
    }
    const paths = [...expected.keys()];

    const d = await device('l9', { blockServiceWorker: true });
    await d.page.goto('/');
    await d.page.waitForFunction(() => Boolean((window as any).hunterApp?.sprites?.decodeSpriteUrl));

    const results = await d.page.evaluate(async (filePaths: string[]) => {
      const sprites = (window as any).hunterApp.sprites;
      const toHex = (buf: ArrayBuffer) =>
        Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
      const out: { path: string; w: number; h: number; sha: string }[] = [];
      for (const path of filePaths) {
        const decoded = await sprites.decodeSpriteUrl(path);
        const digest = await crypto.subtle.digest('SHA-256', decoded.rgba);
        out.push({ path, w: decoded.width, h: decoded.height, sha: toHex(digest) });
      }
      return out;
    }, paths);

    expect(results).toHaveLength(140);
    for (const got of results) {
      const want = expected.get(got.path)!;
      expect({ w: got.w, h: got.h, sha: got.sha }, `L9 RGBA mismatch for ${got.path}`).toEqual(want);
    }
  });

  test('loadSpriteStrip fetches all six notices before any PNG, fetches only requested doc with max-age header, and bakes a valid blob strip', async ({
    device,
  }) => {
    const d = await device('bake', { blockServiceWorker: true });
    const timeline: string[] = [];
    const pngHeaders: { path: string; status: number; contentType: string | null; cacheControl: string | null; nosniff: string | null }[] = [];

    d.page.on('request', req => {
      const pathname = new URL(req.url()).pathname.replace(/^\/+/, '');
      if (pathname.startsWith('sprites/')) timeline.push(`req:${pathname}`);
    });
    d.page.on('response', res => {
      const pathname = new URL(res.url()).pathname.replace(/^\/+/, '');
      if (pathname.startsWith('sprites/')) {
        timeline.push(`res:${pathname}`);
        if (pathname.endsWith('.png')) {
          pngHeaders.push({
            path: pathname,
            status: res.status(),
            contentType: res.headers()['content-type'] ?? null,
            cacheControl: res.headers()['cache-control'] ?? null,
            nosniff: res.headers()['x-content-type-options'] ?? null,
          });
        }
      }
    });

    await d.page.goto('/');
    await d.page.waitForFunction(() => Boolean((window as any).hunterApp?.sprites?.loadSpriteStrip));

    const baked = await d.page.evaluate(async () => {
      const sprites = (window as any).hunterApp.sprites;
      const strip = await sprites.loadSpriteStrip('hunter-assassin', '#4dd8ff');
      if (!strip) return null;
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('baked strip blob failed to decode as img'));
        img.src = strip.url;
      });
      return {
        id: strip.id,
        color: strip.color,
        url: strip.url,
        cellW: strip.cellW,
        cellH: strip.cellH,
        stripW: strip.stripW,
        stripH: strip.stripH,
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
      };
    });

    expect(baked).not.toBeNull();
    expect(baked!.url.startsWith('blob:')).toBe(true);
    expect(baked!.cellW).toBe(72);
    expect(baked!.cellH).toBe(72);
    expect(baked!.stripW).toBe(9 * 72);
    expect(baked!.stripH).toBe(72);
    expect(baked!.naturalWidth).toBe(9 * 72);
    expect(baked!.naturalHeight).toBe(72);

    // Every notice finished before the first PNG request started.
    const firstPngReq = timeline.findIndex(e => e.startsWith('req:') && e.endsWith('.png'));
    expect(firstPngReq).toBeGreaterThanOrEqual(SPRITE_NOTICE_PATHS.length * 2);
    for (const notice of SPRITE_NOTICE_PATHS) {
      const doneAt = timeline.indexOf(`res:${notice}`);
      expect(doneAt, `${notice} response must arrive before first PNG`).toBeGreaterThan(-1);
      expect(doneAt).toBeLessThan(firstPngReq);
    }

    // Only hunter-assassin's 9 PNGs were fetched, each with the primer max-age cache header.
    const assassinFiles = [...PNG_SPRITE_BY_ID['hunter-assassin']!.files].sort();
    expect(pngHeaders.map(h => h.path).sort()).toEqual(assassinFiles);
    for (const h of pngHeaders) {
      expect(h.status, h.path).toBe(200);
      expect(h.contentType, h.path).toBe('image/png');
      expect(h.cacheControl, h.path).toBe('public, max-age=3600');
      expect(h.nosniff, h.path).toBe('nosniff');
    }
  });

  test('failed sprite PNG fetch reports once and resolves to null', async ({ device }) => {
    const d = await device('fail', {
      blockServiceWorker: true,
      allowConsole: [/\[sprites:enemy-igris\]/, /Failed to load resource: the server responded with a status of 500/],
    });
    const igrisFirst = PNG_SPRITE_BY_ID['enemy-igris']!.files[0]!;
    await d.page.route(`**/${igrisFirst}`, route => route.fulfill({ status: 500, body: 'fail' }));

    await d.page.goto('/');
    await d.page.waitForFunction(() => Boolean((window as any).hunterApp?.sprites?.loadSpriteStrip));

    const results = await d.page.evaluate(async () => {
      const sprites = (window as any).hunterApp.sprites;
      const a = await sprites.loadSpriteStrip('enemy-igris');
      const b = await sprites.loadSpriteStrip('enemy-igris');
      return { a, b };
    });

    expect(results).toEqual({ a: null, b: null });
    const spriteWarns = d.errors.filter(e => e.includes('[sprites:enemy-igris]'));
    expect(spriteWarns).toHaveLength(1);
  });
});
