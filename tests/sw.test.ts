// The built service worker (the sw.js scripts/build.ts serves) run in a scope of fakes: a cache whose `add` fails for
// the files a test names, one page that keeps what the worker posts, and a count of `skipWaiting`. What the browser does
// with an install that rejects (the worker is dropped and the old one stays) is the browser's rule, not tested here;
// tests/e2e/upgrade.e2e.ts sees it in Chromium.
import { beforeAll, describe, expect, test } from 'bun:test';
import { buildApp, isShellPath, typeOf } from '../scripts/build.ts';
import { SERVED_SPRITE_NOTICE_PATHS } from '../scripts/sprite-png.ts';
import { INTRO_CARDS, introImagePath } from '../src/core/intro-cards.ts';
import { NO_UPDATE, countOf, updateStep } from '../src/core/upgrade.ts';
import type { Update } from '../src/core/upgrade.ts';

type Built = { code: string; build: string; shell: string[]; files: Awaited<ReturnType<typeof buildApp>>['files'] };
let built: Built;

beforeAll(async () => {
  const { build, files } = await buildApp();
  const code = new TextDecoder().decode(files.get('/sw.js')!.body);
  const shell = ['./', ...[...files.keys()].filter(isShellPath).map(p => p.slice(1))];
  built = { code, build, shell, files };
});

type Installed = { outcome: 'resolved' | 'rejected'; posted: unknown[]; caches: Map<string, Set<string>>; skipped: number };

/** Installs the built worker with `fails` failing to fetch, and answers what it did. */
async function install(fails: ReadonlySet<string>): Promise<Installed> {
  const listeners = new Map<string, (e: unknown) => void>();
  const posted: unknown[] = [], stored = new Map<string, Set<string>>();
  let skipped = 0, waited: Promise<unknown> | null = null;
  const caches = {
    open: async (name: string) => {
      const files = stored.get(name) ?? new Set<string>();
      stored.set(name, files);
      return { add: async (url: string) => { await Promise.resolve(); if (fails.has(url)) throw new TypeError(`Failed to fetch ${url}`); files.add(url); } };
    },
    delete: async (name: string) => stored.delete(name),
  };
  const self = {
    addEventListener: (type: string, f: (e: unknown) => void) => { listeners.set(type, f); },
    clients: { matchAll: async () => [{ postMessage: (m: unknown) => { posted.push(m); } }] },
    skipWaiting: async () => { skipped++; },
  };
  new Function('self', 'caches', built.code)(self, caches);
  listeners.get('install')!({ waitUntil: (p: Promise<unknown>) => { waited = p; } });
  const outcome = await waited!.then(() => 'resolved' as const, () => 'rejected' as const);
  return { outcome, posted, caches: stored, skipped };
}

/** What a refused tab's update machine makes of the messages, as src/edge/upgrade.ts feeds them. */
function tabAfter(posted: readonly unknown[]): Update {
  let u = updateStep(updateStep(NO_UPDATE, { type: 'refused', decision: { to: 'reload', build: built.build } }).state, { type: 'noted', kept: true }).state;
  for (const m of posted) { const count = countOf(m); if (count) u = updateStep(u, { type: 'caching', count }).state; }
  return u;
}

describe('the service worker\'s install', () => {
  test('with every file cached it counts each one, keeps its cache and takes over', async () => {
    const r = await install(new Set());
    const n = built.shell.length;
    expect(r.outcome).toBe('resolved');
    expect(r.skipped).toBe(1);
    expect([...r.caches.get(`hunter-system-${built.build}`)!].sort()).toEqual([...built.shell].sort());
    expect(r.posted).toEqual(Array.from({ length: n + 1 }, (_, done) => ({ type: 'caching', done, failed: 0, of: n })));
    expect(tabAfter(r.posted)).toEqual({ at: 'ready', build: built.build });
  });

  test('a file that does not cache is counted as failed, and the worker drops its cache and does not take over', async () => {
    const lost = built.shell.includes('index.html') ? 'index.html' : built.shell[1]!;
    const r = await install(new Set([lost]));
    const n = built.shell.length, last = r.posted.at(-1);
    expect(r.outcome).toBe('rejected');
    expect(r.skipped).toBe(0);
    expect(r.caches.has(`hunter-system-${built.build}`)).toBe(false);
    expect(last).toEqual({ type: 'caching', done: n - 1, failed: 1, of: n });
    expect(r.posted.length).toBe(n + 1);
    expect(tabAfter(r.posted)).toEqual({ at: 'reloading', build: built.build });
  });

  test('the precache shell excludes intro/primer/ art while the build still serves all 9 WebPs', async () => {
    const r = await install(new Set());
    expect(r.outcome).toBe('resolved');
    const cached = [...r.caches.get(`hunter-system-${built.build}`)!];
    expect(cached.filter(p => p.includes('intro/primer/'))).toEqual([]);
    expect(built.code).not.toContain('intro/primer/');

    const artPaths = INTRO_CARDS.map(introImagePath).filter((p): p is string => p !== null);
    expect(artPaths).toHaveLength(9);
    for (const rel of artPaths) {
      const served = built.files.get(`/${rel}`);
      expect(served, `buildApp must still serve /${rel}`).toBeDefined();
      expect(served!.type).toBe('image/webp');
      expect(served!.body.byteLength).toBeGreaterThan(0);
      expect(served!.body.byteLength).toBeLessThan(250 * 1024);
    }
  });

  test('the precache shell excludes /sprites/ art while the build still serves sprite PNGs on demand', async () => {
    const sample = '/sprites/wesnoth-7284df50/data/core/images/units/human-outlaws/assassin.png';
    expect(isShellPath(sample)).toBe(false);
    expect(built.shell.filter(p => p.startsWith('sprites/'))).toEqual([]);
    expect(built.code).not.toContain('sprites/wesnoth-');

    const r = await install(new Set());
    expect(r.outcome).toBe('resolved');
    const cached = [...r.caches.get(`hunter-system-${built.build}`)!];
    expect(cached.filter(p => p.startsWith('sprites/'))).toEqual([]);

    const served = built.files.get(sample);
    expect(served, `buildApp must still serve ${sample}`).toBeDefined();
    expect(served!.type).toBe('image/png');
    expect(served!.body.byteLength).toBeGreaterThan(0);
  });

  test('the build serves all six sprite notices as strict UTF-8 plain text outside the precache shell, and refuses unknown extensionless paths', () => {
    const strictUtf8 = new TextDecoder('utf-8', { fatal: true });
    for (const rel of SERVED_SPRITE_NOTICE_PATHS) {
      const urlPath = `/${rel}`;
      expect(isShellPath(urlPath), `${urlPath} must stay out of SW shell`).toBe(false);
      expect(built.shell.includes(rel)).toBe(false);
      const served = built.files.get(urlPath);
      expect(served, `buildApp must serve ${urlPath}`).toBeDefined();
      expect(served!.type).toBe('text/plain; charset=utf-8');
      expect(served!.body.byteLength).toBeGreaterThan(0);
      expect(() => strictUtf8.decode(served!.body), `${urlPath} must decode as strict UTF-8`).not.toThrow();
    }

    expect(typeOf('/sprites/CREDITS.txt')).toBe('text/plain; charset=utf-8');
    expect(typeOf('/sprites/crawl-tiles-a6ea1655/ARTISTS.md')).toBe('text/plain; charset=utf-8');
    expect(typeOf('/sprites/wesnoth-7284df50/copyright')).toBe('text/plain; charset=utf-8');
    expect(typeOf('/sprites/dcss-6c740408/LICENSE')).toBe('text/plain; charset=utf-8');
    expect(() => typeOf('/LICENSE')).toThrow(/no content type/);
    expect(() => typeOf('/copyright')).toThrow(/no content type/);
    expect(() => typeOf('/sprites/README')).toThrow(/no content type/);
    expect(() => typeOf('/sprites/unknown.bin')).toThrow(/no content type/);
  });
});

describe('service worker sprite PNG caching and activate carryover', () => {
  type FakeRes = { ok: boolean; type: string; status: number; body: string; clone: () => FakeRes };
  const fakeRes = (body: string, status = 200): FakeRes => {
    const r: FakeRes = { ok: status >= 200 && status < 300, type: 'basic', status, body, clone: () => fakeRes(body, status) };
    return r;
  };
  const keyOf = (req: string | { url: string }) => (typeof req === 'string' ? req : req.url);

  function mountWorker(opts: {
    initialCaches?: Record<string, Record<string, FakeRes>>;
    onFetch?: (req: { url: string }) => Promise<FakeRes>;
  } = {}) {
    const listeners = new Map<string, (e: unknown) => void>();
    const store = new Map<string, Map<string, FakeRes>>();
    for (const [name, entries] of Object.entries(opts.initialCaches ?? {})) {
      store.set(name, new Map(Object.entries(entries)));
    }
    let claimed = 0;
    const fetched: string[] = [];
    const openCache = (name: string) => {
      let map = store.get(name);
      if (!map) {
        map = new Map();
        store.set(name, map);
      }
      const m = map;
      return {
        keys: async () => [...m.keys()].map(url => ({ url })),
        match: async (req: string | { url: string }) => m.get(keyOf(req)),
        put: async (req: string | { url: string }, res: FakeRes) => { m.set(keyOf(req), res); },
        add: async (url: string) => { m.set(url, fakeRes(url)); },
      };
    };
    const caches = {
      keys: async () => [...store.keys()],
      open: async (name: string) => openCache(name),
      delete: async (name: string) => store.delete(name),
      match: async (req: string | { url: string }) => {
        const k = keyOf(req);
        for (const m of store.values()) {
          const hit = m.get(k);
          if (hit) return hit;
        }
        return undefined;
      },
    };
    const self = {
      addEventListener: (type: string, f: (e: unknown) => void) => { listeners.set(type, f); },
      clients: { matchAll: async () => [], claim: async () => { claimed++; } },
      skipWaiting: async () => {},
    };
    const location = { origin: 'https://hunter.test' };
    const fetchFn = async (req: { url: string }) => {
      fetched.push(req.url);
      if (opts.onFetch) return opts.onFetch(req);
      return fakeRes(`net:${req.url}`);
    };
    new Function('self', 'caches', 'location', 'fetch', built.code)(self, caches, location, fetchFn);
    return { listeners, store, fetched, claimed: () => claimed };
  }

  test('serves /sprites/**.png cache-first while keeping notices and app assets network-first', async () => {
    const pngUrl = 'https://hunter.test/sprites/wesnoth-7284df50/data/core/images/units/human-outlaws/assassin.png';
    const noticeUrl = 'https://hunter.test/sprites/CREDITS.txt';
    const w = mountWorker();

    const runFetch = async (url: string) => {
      let out: Promise<unknown> | null = null;
      w.listeners.get('fetch')!({
        request: { url, method: 'GET', mode: 'cors' },
        respondWith: (p: Promise<unknown>) => { out = p; },
      });
      return out!;
    };

    // 1. Cache miss on sprite PNG fetches from network and populates the build cache.
    const first = (await runFetch(pngUrl)) as FakeRes;
    expect(first.body).toBe(`net:${pngUrl}`);
    expect(w.fetched).toEqual([pngUrl]);
    await Promise.resolve();
    expect(w.store.get(`hunter-system-${built.build}`)?.has(pngUrl)).toBe(true);

    // 2. Cache hit on sprite PNG returns cached copy without touching the network.
    const second = (await runFetch(pngUrl)) as FakeRes;
    expect(second.body).toBe(`net:${pngUrl}`);
    expect(w.fetched).toEqual([pngUrl]);

    // 3. Non-PNG notice under /sprites/ remains network-first even when already cached.
    w.store.get(`hunter-system-${built.build}`)!.set(noticeUrl, fakeRes('cached-old-credits'));
    const noticeRes = (await runFetch(noticeUrl)) as FakeRes;
    expect(noticeRes.body).toBe(`net:${noticeUrl}`);
    expect(w.fetched).toEqual([pngUrl, noticeUrl]);

    // 4. Offline cache miss on sprite PNG answers 503 Offline cleanly.
    const offlineW = mountWorker({
      onFetch: async () => { throw new TypeError('offline'); },
    });
    let offlineOut: Promise<Response> | null = null;
    offlineW.listeners.get('fetch')!({
      request: { url: pngUrl, method: 'GET', mode: 'cors' },
      respondWith: (p: Promise<Response>) => { offlineOut = p; },
    });
    const offlineRes = await offlineOut!;
    expect(offlineRes.status).toBe(503);
  });

  test('activate copies all /sprites/ entries (PNGs and notices) from old caches into the new cache before deleting old caches', async () => {
    const oldCache = 'hunter-system-oldbuild0001';
    const png1 = 'https://hunter.test/sprites/wesnoth-7284df50/data/core/images/units/human-outlaws/assassin.png';
    const png2 = 'https://hunter.test/sprites/dcss-6c740408/crawl-ref/source/rltiles/mon/undead/flayed_ghost.png';
    const credits = 'https://hunter.test/sprites/CREDITS.txt';
    const gpl = 'https://hunter.test/sprites/licenses/GPL-2.0.txt';
    const appJs = 'https://hunter.test/app.js';

    const w = mountWorker({
      initialCaches: {
        [oldCache]: {
          [png1]: fakeRes('png1-bytes'),
          [png2]: fakeRes('png2-bytes'),
          [credits]: fakeRes('old-credits'),
          [gpl]: fakeRes('gpl-text'),
          [appJs]: fakeRes('old-app'),
        },
        [`hunter-system-${built.build}`]: {
          [appJs]: fakeRes('new-app'),
        },
      },
    });

    let waited: Promise<unknown> | null = null;
    w.listeners.get('activate')!({ waitUntil: (p: Promise<unknown>) => { waited = p; } });
    await waited!;

    expect(w.claimed()).toBe(1);
    expect(w.store.has(oldCache)).toBe(false);
    const next = w.store.get(`hunter-system-${built.build}`)!;
    expect(next.get(png1)?.body).toBe('png1-bytes');
    expect(next.get(png2)?.body).toBe('png2-bytes');
    expect(next.get(credits)?.body).toBe('old-credits');
    expect(next.get(gpl)?.body).toBe('gpl-text');
    expect(next.get(appJs)?.body).toBe('new-app');
  });
});
