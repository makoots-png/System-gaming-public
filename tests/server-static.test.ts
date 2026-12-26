import { describe, expect, test } from 'bun:test';
import { brotliDecompressSync } from 'node:zlib';
import { buildApp } from '../scripts/build.ts';
import { SERVED_SPRITE_NOTICE_PATHS } from '../scripts/sprite-png.ts';
import { handler, memoryStore, openDatabase, serverOf } from '../server.ts';

const built = await buildApp();
const CURRENT = { 'x-hunter-build': built.build };

const headerEntries = (res: Response): [string, string][] =>
  [...res.headers.entries()].sort(([a], [b]) => a.localeCompare(b));

describe('static compression, ETags, 304, Vary, and HEAD', () => {
  test('GET /app.js negotiates br, gzip, and identity with distinct ETags and exact decoded bytes', async () => {
    const raw = built.files.get('/app.js')!.body;

    const brRes = await handler(new Request('http://test/app.js', { headers: { 'accept-encoding': 'br' } }));
    expect(brRes.status).toBe(200);
    expect(brRes.headers.get('content-encoding')).toBe('br');
    expect(brRes.headers.get('vary')).toBe('Accept-Encoding');
    expect(brRes.headers.get('cache-control')).toBe('no-cache');
    const brEtag = brRes.headers.get('etag');
    expect(brEtag).toBeTruthy();
    const brBytes = new Uint8Array(await brRes.arrayBuffer());
    expect(brRes.headers.get('content-length')).toBe(String(brBytes.byteLength));
    expect(brBytes.byteLength).toBeLessThan(raw.byteLength);
    expect(new Uint8Array(brotliDecompressSync(brBytes))).toEqual(raw);

    const gzRes = await handler(new Request('http://test/app.js', { headers: { 'accept-encoding': 'gzip' } }));
    expect(gzRes.status).toBe(200);
    expect(gzRes.headers.get('content-encoding')).toBe('gzip');
    expect(gzRes.headers.get('vary')).toBe('Accept-Encoding');
    const gzEtag = gzRes.headers.get('etag');
    expect(gzEtag).toBeTruthy();
    expect(gzEtag).not.toBe(brEtag);
    const gzBytes = new Uint8Array(await gzRes.arrayBuffer());
    expect(gzRes.headers.get('content-length')).toBe(String(gzBytes.byteLength));
    expect(gzBytes.byteLength).toBeLessThan(raw.byteLength);
    expect(Bun.gunzipSync(gzBytes)).toEqual(raw);

    const idRes = await handler(new Request('http://test/app.js'));
    expect(idRes.status).toBe(200);
    expect(idRes.headers.get('content-encoding')).toBeNull();
    expect(idRes.headers.get('vary')).toBe('Accept-Encoding');
    const idEtag = idRes.headers.get('etag');
    expect(idEtag).toBeTruthy();
    expect(idEtag).not.toBe(brEtag);
    expect(idEtag).not.toBe(gzEtag);
    const idBytes = new Uint8Array(await idRes.arrayBuffer());
    expect(idRes.headers.get('content-length')).toBe(String(raw.byteLength));
    expect(idBytes).toEqual(raw);
  });

  test('Accept-Encoding prefers br on ties and respects q-values', async () => {
    const both = await handler(new Request('http://test/app.js', { headers: { 'accept-encoding': 'gzip, deflate, br' } }));
    expect(both.headers.get('content-encoding')).toBe('br');

    const noBr = await handler(new Request('http://test/app.js', { headers: { 'accept-encoding': 'br;q=0, gzip' } }));
    expect(noBr.headers.get('content-encoding')).toBe('gzip');

    const preferGz = await handler(new Request('http://test/app.js', { headers: { 'accept-encoding': 'gzip;q=1, br;q=0.5' } }));
    expect(preferGz.headers.get('content-encoding')).toBe('gzip');

    const none = await handler(new Request('http://test/app.js', { headers: { 'accept-encoding': 'br;q=0, gzip;q=0' } }));
    expect(none.headers.get('content-encoding')).toBeNull();

    const star = await handler(new Request('http://test/app.js', { headers: { 'accept-encoding': '*' } }));
    expect(star.headers.get('content-encoding')).toBe('br');

    const starZero = await handler(new Request('http://test/app.js', { headers: { 'accept-encoding': '*;q=0' } }));
    expect(starZero.headers.get('content-encoding')).toBeNull();

    const xGzip = await handler(new Request('http://test/app.js', { headers: { 'accept-encoding': 'x-gzip' } }));
    expect(xGzip.headers.get('content-encoding')).toBe('gzip');

    const badQ = await handler(new Request('http://test/app.js', { headers: { 'accept-encoding': 'gzip;q=abc' } }));
    expect(badQ.headers.get('content-encoding')).toBeNull();
  });

  test('If-None-Match returns 304 with no body and Vary when matching the chosen encoding ETag', async () => {
    const first = await handler(new Request('http://test/app.js', { headers: { 'accept-encoding': 'br' } }));
    const brEtag = first.headers.get('etag')!;
    expect(brEtag).toBeTruthy();

    // Exact ETag match
    const second = await handler(new Request('http://test/app.js', { headers: { 'accept-encoding': 'br', 'if-none-match': brEtag } }));
    expect(second.status).toBe(304);
    expect(second.headers.get('etag')).toBe(brEtag);
    expect(second.headers.get('vary')).toBe('Accept-Encoding');
    expect(second.headers.get('cache-control')).toBe('no-cache');
    expect(second.headers.get('server-timing')).toBe('hunter-api');
    expect((await second.arrayBuffer()).byteLength).toBe(0);

    // Weak comparison & list match
    const weak = await handler(new Request('http://test/app.js', { headers: { 'accept-encoding': 'br', 'if-none-match': `"other", W/${brEtag}` } }));
    expect(weak.status).toBe(304);
    expect((await weak.arrayBuffer()).byteLength).toBe(0);

    // Wildcard matches any current representation
    const wild = await handler(new Request('http://test/app.js', { headers: { 'accept-encoding': 'br', 'if-none-match': '*' } }));
    expect(wild.status).toBe(304);
    expect(wild.headers.get('server-timing')).toBe('hunter-api');
    expect((await wild.arrayBuffer()).byteLength).toBe(0);

    // Unmatched tag returns 200
    const miss = await handler(new Request('http://test/app.js', { headers: { 'accept-encoding': 'br', 'if-none-match': '"no-such-tag"' } }));
    expect(miss.status).toBe(200);
    expect(miss.headers.get('content-encoding')).toBe('br');

    // ETag for br must not match when client negotiates gzip
    const wrongEnc = await handler(new Request('http://test/app.js', { headers: { 'accept-encoding': 'gzip', 'if-none-match': brEtag } }));
    expect(wrongEnc.status).toBe(200);
    expect(wrongEnc.headers.get('content-encoding')).toBe('gzip');
    expect(wrongEnc.headers.get('etag')).not.toBe(brEtag);
  });

  test('HEAD returns the same status and headers as GET, including Content-Length, with no body', async () => {
    for (const ae of ['br', 'gzip', '']) {
      const headers: Record<string, string> = ae ? { 'accept-encoding': ae } : {};
      const getRes = await handler(new Request('http://test/app.js', { method: 'GET', headers }));
      const headRes = await handler(new Request('http://test/app.js', { method: 'HEAD', headers }));
      expect(headRes.status).toBe(getRes.status);
      expect(headerEntries(headRes)).toEqual(headerEntries(getRes));
      expect(Number(headRes.headers.get('content-length'))).toBeGreaterThan(0);
      expect((await headRes.arrayBuffer()).byteLength).toBe(0);

      // Conditional HEAD -> 304 parity
      const etag = getRes.headers.get('etag')!;
      const condHeaders = { ...headers, 'if-none-match': etag };
      const get304 = await handler(new Request('http://test/app.js', { method: 'GET', headers: condHeaders }));
      const head304 = await handler(new Request('http://test/app.js', { method: 'HEAD', headers: condHeaders }));
      expect(head304.status).toBe(304);
      expect(headerEntries(head304)).toEqual(headerEntries(get304));
      expect((await head304.arrayBuffer()).byteLength).toBe(0);
    }
  });

  test('covers html, css, sw.js, webmanifest, all six sprite notices, icons, intro art, and sprite pngs', async () => {
    const textPaths = [
      '/',
      '/index.html',
      '/app.css',
      '/sw.js',
      '/odds-worker.js',
      '/manifest.webmanifest',
      ...SERVED_SPRITE_NOTICE_PATHS.map(p => `/${p}`),
    ];
    for (const path of textPaths) {
      const filePath = path === '/' ? '/index.html' : path;
      const cacheControl = /\.(html|js|css)$/.test(filePath) ? 'no-cache' : null;
      const expected = built.files.get(filePath)!.body;
      const res = await handler(new Request('http://test' + path, { headers: { 'accept-encoding': 'gzip, deflate, br' } }));
      expect(res.status, path).toBe(200);
      expect(res.headers.get('content-encoding'), path).toBe('br');
      expect(res.headers.get('cache-control'), path).toBe(cacheControl);
      expect(res.headers.get('vary'), path).toBe('Accept-Encoding');
      const etag = res.headers.get('etag');
      expect(etag, path).toBeTruthy();
      const wire = new Uint8Array(await res.arrayBuffer());
      expect(wire.byteLength, path).toBeLessThan(expected.byteLength);
      expect(new Uint8Array(brotliDecompressSync(wire)), path).toEqual(expected);

      const res304 = await handler(new Request('http://test' + path, { headers: { 'accept-encoding': 'br', 'if-none-match': etag! } }));
      expect(res304.status, `${path} 304`).toBe(304);
      expect(res304.headers.get('cache-control'), `${path} 304 cache-control`).toBe(cacheControl);
      expect(res304.headers.get('vary'), `${path} 304 vary`).toBe('Accept-Encoding');
      expect(res304.headers.get('server-timing'), `${path} 304 server-timing`).toBe('hunter-api');
    }

    const binaryCases: readonly [string, string | null][] = [
      ['/icons/icon-192.png', null],
      ['/intro/primer/p1-london-gate.webp', 'public, max-age=3600'],
      ['/sprites/wesnoth-7284df50/data/core/images/units/human-outlaws/assassin.png', 'public, max-age=3600'],
    ];
    for (const [path, cacheControl] of binaryCases) {
      const expected = built.files.get(path)!.body;
      const res = await handler(new Request('http://test' + path, { headers: { 'accept-encoding': 'gzip, deflate, br' } }));
      expect(res.status, path).toBe(200);
      expect(res.headers.get('content-encoding'), path).toBeNull();
      expect(res.headers.get('cache-control'), path).toBe(cacheControl);
      expect(res.headers.get('vary'), path).toBe('Accept-Encoding');
      const etag = res.headers.get('etag');
      expect(etag, path).toBeTruthy();
      const body = new Uint8Array(await res.arrayBuffer());
      expect(res.headers.get('content-length'), path).toBe(String(expected.byteLength));
      expect(body, path).toEqual(expected);

      const res304 = await handler(new Request('http://test' + path, { headers: { 'accept-encoding': 'br', 'if-none-match': etag! } }));
      expect(res304.status, `${path} 304`).toBe(304);
      expect(res304.headers.get('cache-control'), `${path} 304 cache-control`).toBe(cacheControl);
      expect((await res304.arrayBuffer()).byteLength).toBe(0);
    }
  });
});

describe('API JSON gzip compression and uncompressed /stream', () => {
  test('gzips JSON replies over 1 KB, leaves small replies and unchanged polls uncompressed, and never compresses /stream', async () => {
    const srv = serverOf(openDatabase(memoryStore()));
    try {
      // Create room (small reply < 1 KB -> stays uncompressed even with Accept-Encoding: gzip)
      const created = await srv(new Request('http://test/api/rooms', {
        method: 'POST',
        headers: { ...CURRENT, 'accept-encoding': 'gzip' },
      }));
      expect(created.status).toBe(200);
      expect(created.headers.get('content-encoding')).toBeNull();
      expect(created.headers.get('vary')).toBe('Accept-Encoding');
      const { code, gmKey } = await created.json() as { code: string; gmKey: string };
      const gm = { ...CURRENT, 'x-gm-key': gmKey };

      // 426 upgrade reply (< 1 KB) stays uncompressed
      const upg = await srv(new Request(`http://test/api/rooms/${code}`, { headers: { 'accept-encoding': 'gzip' } }));
      expect(upg.status).toBe(426);
      expect(upg.headers.get('content-encoding')).toBeNull();
      expect(upg.headers.get('vary')).toBe('Accept-Encoding');

      // Mid-sized reply (gzip shrinks it, yet under 1 KB) stays uncompressed only because of the 1 KB floor
      for (let i = 1; i <= 3; i++) {
        const dev = `d-p${i}`;
        const putSmall = await srv(new Request(`http://test/api/rooms/${code}/sheets/${dev}:h1`, {
          method: 'PUT',
          headers: { ...gm, 'content-type': 'application/json' },
          body: JSON.stringify({
            from: dev,
            data: { hunter: { id: 'h1', name: `Hunter ${i}`, items: [{ id: 'i1', name: `Hunter Relic Blade ${i}`, qty: 1, rar: 'rare', type: 'weapon', slot: 'weapon' }] } },
          }),
        }));
        expect(putSmall.status).toBe(200);
      }

      const midRes = await srv(new Request(`http://test/api/rooms/${code}?after=0&dev=d-p9`, {
        headers: { ...CURRENT, 'accept-encoding': 'gzip' },
      }));
      expect(midRes.status).toBe(200);
      expect(midRes.headers.get('content-encoding')).toBeNull();
      expect(midRes.headers.get('vary')).toBe('Accept-Encoding');
      const midRaw = new TextEncoder().encode(await midRes.text());
      expect(midRaw.byteLength).toBeGreaterThan(300);
      expect(midRaw.byteLength).toBeLessThan(1024);
      expect(Bun.gzipSync(midRaw, { level: 3 }).byteLength).toBeLessThan(midRaw.byteLength);

      // Populate room with enough hunter sheets to exceed 1 KB
      for (let i = 1; i <= 6; i++) {
        const dev = `d-p${i}`;
        const items = Array.from({ length: 12 }, (_, j) => ({
          id: `i${j + 1}`,
          name: `Hunter Relic Blade ${i}-${j + 1}`,
          qty: 1,
          rar: 'rare',
          type: 'weapon',
          slot: 'weapon',
        }));
        const put = await srv(new Request(`http://test/api/rooms/${code}/sheets/${dev}:h1`, {
          method: 'PUT',
          headers: { ...gm, 'content-type': 'application/json' },
          body: JSON.stringify({ from: dev, data: { hunter: { id: 'h1', name: `Hunter ${i}`, items } } }),
        }));
        expect(put.status).toBe(200);
      }

      // Uncompressed reference poll
      const plainRes = await srv(new Request(`http://test/api/rooms/${code}?after=0`, { headers: gm }));
      expect(plainRes.status).toBe(200);
      expect(plainRes.headers.get('content-encoding')).toBeNull();
      expect(plainRes.headers.get('vary')).toBe('Accept-Encoding');
      const plainText = await plainRes.text();
      expect(new TextEncoder().encode(plainText).byteLength).toBeGreaterThan(1024);
      const plainJson = JSON.parse(plainText) as { tag: string; sheets: Record<string, unknown> };

      // Gzipped poll (> 1 KB) decodes to the exact same JSON
      const gzRes = await srv(new Request(`http://test/api/rooms/${code}?after=0`, {
        headers: { ...gm, 'accept-encoding': 'gzip, deflate, br' },
      }));
      expect(gzRes.status).toBe(200);
      expect(gzRes.headers.get('content-encoding')).toBe('gzip');
      expect(gzRes.headers.get('vary')).toBe('Accept-Encoding');
      expect(gzRes.headers.get('cache-control')).toBe('no-store');
      const gzBytes = new Uint8Array(await gzRes.arrayBuffer());
      expect(gzBytes.byteLength).toBeLessThan(new TextEncoder().encode(plainText).byteLength);
      const decodedJson = JSON.parse(new TextDecoder().decode(Bun.gunzipSync(gzBytes))) as { tag: string; sheets: Record<string, unknown> };
      expect({ ...decodedJson, now: '' }).toEqual({ ...plainJson, now: '' });

      // Unchanged poll (`have=<tag>`) is under 1 KB -> stays uncompressed
      const sameRes = await srv(new Request(`http://test/api/rooms/${code}?after=0&have=${encodeURIComponent(plainJson.tag)}`, {
        headers: { ...gm, 'accept-encoding': 'gzip' },
      }));
      expect(sameRes.status).toBe(200);
      expect(sameRes.headers.get('content-encoding')).toBeNull();
      expect(sameRes.headers.get('vary')).toBe('Accept-Encoding');
      expect(await sameRes.json()).toMatchObject({ same: true, tag: plainJson.tag });

      // SSE /stream is NEVER compressed even when client accepts gzip and br
      const streamRes = await srv(new Request(`http://test/api/rooms/${code}/stream?b=${encodeURIComponent(built.build)}`, {
        headers: { 'accept-encoding': 'gzip, deflate, br' },
      }));
      expect(streamRes.status).toBe(200);
      expect(streamRes.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
      expect(streamRes.headers.get('content-encoding')).toBeNull();
      expect(streamRes.headers.get('cache-control')).toBe('no-cache, no-transform');
      await streamRes.body?.cancel();
    } finally {
      srv.closeStreams();
    }
  });
});
