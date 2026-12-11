// pack-link.ts: pure builder and parser for `#pack=<code>` share links and pasted `HS1.` codes.
// The pack payload stays in the URL fragment (`#pack=...`) so it never reaches the server. Past `PACK_LINK_MAX`,
// callers offer a file download instead of a link that messaging apps or mobile browsers may truncate.

/** Prefix of every share code produced by `src/edge/pack-code.ts`. */
export const PACK_CODE_PREFIX = 'HS1.';
/** Fragment prefix for a one-tap pack share link (`<app-url>#pack=<HS1-code>`). */
export const PACK_HASH_PREFIX = '#pack=';
/**
 * Maximum total URL length for a `#pack=` link. Messaging apps and mobile browsers can truncate or refuse to linkify
 * URLs past a few thousand characters; past this cap the Share window offers Save a file instead.
 */
export const PACK_LINK_MAX = 4000;

/** Single HS1 share-code grammar (`HS1.<base64url>.<8-hex-crc32>`), shared by `pack-link.ts` and `pack-code.ts`. */
export const PACK_CODE_RE = /HS1\.([A-Za-z0-9_-]+)\.([0-9a-f]{8})/;
const PACK_HASH_RE = /^#pack=/i;
const PACK_FRAGMENT_RE = /#pack=/i;

export type PackLinkResult =
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly why: 'invalid' | 'too-long'; readonly length: number; readonly max: number };

/** Whether a URL hash (such as `location.hash`) is a `#pack=` share link. */
export function isPackHash(hash: string): boolean {
  return PACK_HASH_RE.test(String(hash ?? '').trim());
}

/**
 * Extracts an `HS1.` share code from a full `#pack=` URL, a bare `#pack=` fragment, or a pasted `HS1.` code
 * (including codes wrapped across lines or surrounded by chat text). Returns a truncated `HS1....` slice when a code
 * prefix is present without a complete checksum so `readCode` reports it as damaged rather than missing; returns null
 * when no `HS1.` code is present.
 */
export function parsePackLink(input: string): string | null {
  const raw = String(input ?? '');
  const frag = PACK_FRAGMENT_RE.exec(raw);
  let text = raw;
  if (frag) {
    text = raw.slice(frag.index + PACK_HASH_PREFIX.length);
    const amp = text.indexOf('&');
    if (amp >= 0) text = text.slice(0, amp);
    if (text.includes('%')) {
      try {
        text = decodeURIComponent(text);
      } catch {
        // malformed percent-encoding in the fragment: fall back to the raw text
      }
    }
  }
  const flat = text.replace(/\s+/g, '');
  const full = PACK_CODE_RE.exec(flat);
  if (full) return full[0];
  const at = flat.indexOf(PACK_CODE_PREFIX);
  return at >= 0 ? flat.slice(at) : null;
}

/**
 * Builds `<base>#pack=<code>` after stripping any query or fragment from `baseUrl` so room invites or routes never
 * ride along. Refuses non-`HS1.` codes (`invalid`) and links longer than `max` (`too-long`, default `PACK_LINK_MAX`).
 */
export function makePackLink(baseUrl: string, code: string, max: number = PACK_LINK_MAX): PackLinkResult {
  const base = String(baseUrl ?? '').trim().split('#')[0]!.split('?')[0]!;
  const clean = String(code ?? '').trim();
  const matched = PACK_CODE_RE.exec(clean);
  if (!base || !matched || matched[0] !== clean) {
    return { ok: false, why: 'invalid', length: 0, max };
  }
  const url = `${base}${PACK_HASH_PREFIX}${clean}`;
  if (url.length > max) {
    return { ok: false, why: 'too-long', length: url.length, max };
  }
  return { ok: true, url };
}
