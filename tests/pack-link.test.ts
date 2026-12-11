// Unit tests for `#pack=` share links and pure `parsePackLink` / `makePackLink` / `isPackHash` (src/core/pack-link.ts).
import { describe, expect, test } from 'bun:test';
import { PACK_CODE_RE, PACK_HASH_PREFIX, PACK_LINK_MAX, isPackHash, makePackLink, parsePackLink } from '../src/core/pack-link.ts';
import { makeCode, readCode } from '../src/edge/pack-code.ts';

const SAMPLE_CODE = 'HS1.eJzLSM3JyQcAA_sBvw.1a2b3c4d';
const SAMPLE_BASE = 'https://hunter.example/app/';

describe('isPackHash', () => {
  test('recognizes #pack= hashes case-insensitively and ignores routes or empty hashes', () => {
    expect(isPackHash(`${PACK_HASH_PREFIX}${SAMPLE_CODE}`)).toBe(true);
    expect(isPackHash('#PACK=HS1.abc.01234567')).toBe(true);
    expect(isPackHash('#pack=')).toBe(true);
    expect(isPackHash('#/workshop')).toBe(false);
    expect(isPackHash('#/status')).toBe(false);
    expect(isPackHash('')).toBe(false);
  });
});

describe('makePackLink', () => {
  test('builds <base>#pack=<code> and strips existing query strings and fragments', () => {
    const r = makePackLink('https://hunter.example/app/?room=ABCD#/workshop', SAMPLE_CODE);
    expect(r).toEqual({ ok: true, url: `${SAMPLE_BASE}#pack=${SAMPLE_CODE}` });
    expect(r.ok && r.url.includes('?room=')).toBe(false);
  });

  test('refuses invalid codes or empty base URLs', () => {
    expect(makePackLink('', SAMPLE_CODE)).toEqual({ ok: false, why: 'invalid', length: 0, max: PACK_LINK_MAX });
    expect(makePackLink(SAMPLE_BASE, 'not-a-code')).toEqual({ ok: false, why: 'invalid', length: 0, max: PACK_LINK_MAX });
    expect(makePackLink(SAMPLE_BASE, 'HS1.cut')).toEqual({ ok: false, why: 'invalid', length: 0, max: PACK_LINK_MAX });
  });

  test('enforces PACK_LINK_MAX and reports exact length when past the cap', () => {
    const exactBodyLen = PACK_LINK_MAX - SAMPLE_BASE.length - PACK_HASH_PREFIX.length - 'HS1.'.length - '.01234567'.length;
    const atCap = `HS1.${'a'.repeat(exactBodyLen)}.01234567`;
    const okRes = makePackLink(SAMPLE_BASE, atCap);
    expect(okRes.ok).toBe(true);
    if (okRes.ok) expect(okRes.url.length).toBe(PACK_LINK_MAX);

    const overCap = `HS1.${'a'.repeat(exactBodyLen + 1)}.01234567`;
    expect(makePackLink(SAMPLE_BASE, overCap)).toEqual({
      ok: false,
      why: 'too-long',
      length: PACK_LINK_MAX + 1,
      max: PACK_LINK_MAX,
    });
  });
});

describe('parsePackLink', () => {
  test('extracts a code from a full #pack= URL, a bare hash, or chat text around a link', () => {
    expect(parsePackLink(`${SAMPLE_BASE}#pack=${SAMPLE_CODE}`)).toBe(SAMPLE_CODE);
    expect(parsePackLink(`#pack=${SAMPLE_CODE}`)).toBe(SAMPLE_CODE);
    expect(parsePackLink(`#pack=${SAMPLE_CODE}&extra=1`)).toBe(SAMPLE_CODE);
    expect(parsePackLink(`Grab my dungeon pack: ${SAMPLE_BASE}#pack=${SAMPLE_CODE}. Enjoy!`)).toBe(SAMPLE_CODE);
  });

  test('handles percent-encoded #pack= links and malformed percent sequences without throwing', () => {
    const encoded = `${SAMPLE_BASE}#pack=${encodeURIComponent(SAMPLE_CODE).replaceAll('.', '%2E')}`;
    expect(parsePackLink(encoded)).toBe(SAMPLE_CODE);
    expect(parsePackLink(`${SAMPLE_BASE}#pack=%ZZ${SAMPLE_CODE}`)).toBe(SAMPLE_CODE);
  });

  test('extracts a bare HS1 code including wrapped lines and surrounding chat words', () => {
    expect(parsePackLink(SAMPLE_CODE)).toBe(SAMPLE_CODE);
    expect(parsePackLink(`Here is my pack:\n${SAMPLE_CODE.slice(0, 12)}\n  ${SAMPLE_CODE.slice(12)} enjoy`)).toBe(SAMPLE_CODE);
  });

  test('preserves a truncated or damaged HS1 prefix so readCode reports damaged instead of missing', () => {
    expect(parsePackLink(`${SAMPLE_BASE}#pack=HS1.cutshort`)).toBe('HS1.cutshort');
    expect(parsePackLink('HS1.bad!char.01234567')).toBe('HS1.bad!char.01234567');
  });

  test('returns null when no HS1 code is present', () => {
    expect(parsePackLink('')).toBeNull();
    expect(parsePackLink('#pack=')).toBeNull();
    expect(parsePackLink('#pack=garbage')).toBeNull();
    expect(parsePackLink('#/workshop')).toBeNull();
    expect(parsePackLink('{"kind":"library"}')).toBeNull();
  });

  test('round-trips a real compressed pack through makeCode -> makePackLink -> parsePackLink -> readCode', async () => {
    const doc = { schema: 6, kind: 'library', savedAt: '2026-12-10T00:00:00.000Z', library: { statuses: { frost: { label: 'Frost', desc: 'Cold.', ops: [] } } } };
    const code = await makeCode(doc);
    expect(PACK_CODE_RE.exec(code)?.[0]).toBe(code);
    const link = makePackLink(SAMPLE_BASE, code);
    expect(link.ok).toBe(true);
    if (!link.ok) return;
    const extracted = parsePackLink(link.url);
    expect(extracted).toBe(code);
    expect(await readCode(extracted!)).toEqual({ ok: true, value: doc });
  });
});
