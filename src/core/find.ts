// find.ts: shared text-search matcher for list filters, pickers, and global Find.
// Pure logic: splits a query into lowercase tokens and tests whether text contains all of them.

export type FindPart = string | number | null | undefined | false;

/** Splits a user search query into normalized lowercase tokens (empty array for blank input). */
export function tokens(query: string | null | undefined): readonly string[] {
  const q = typeof query === 'string' ? query.trim().toLowerCase() : '';
  return q ? q.split(/\s+/) : [];
}

/** Joins searchable text parts into one normalized lowercase haystack string, skipping empty values. */
export function haystack(...parts: readonly FindPart[]): string {
  const out: string[] = [];
  for (const p of parts) {
    if (p === null || p === undefined || p === false) continue;
    const s = String(p).trim();
    if (s) out.push(s.toLowerCase());
  }
  return out.join(' ');
}

/**
 * True when `text` contains every search token (case-insensitive).
 * Accepts either pre-split `tokens(query)` or a raw query string, and either a string or an array of parts for `text`.
 */
export function matches(
  query: string | readonly string[] | null | undefined,
  text: string | readonly FindPart[],
): boolean {
  const ts = typeof query === 'string' ? tokens(query) : Array.isArray(query) ? query : [];
  if (!ts.length) return true;
  const hay = typeof text === 'string' ? text.toLowerCase() : haystack(...text);
  for (let i = 0; i < ts.length; i++) {
    const t = ts[i]!.toLowerCase();
    if (t && !hay.includes(t)) return false;
  }
  return true;
}
