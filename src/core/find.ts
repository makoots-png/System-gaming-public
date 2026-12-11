// find.ts: shared text-search matcher for list filters, pickers, and global Find.
// Pure logic: splits a query into lowercase tokens, tests whether text contains all of them,
// builds the ephemeral global Find index from places and providers, and ranks matches.
// Never stored in the save or synced across rooms.

import type { Role } from './role.ts';
import type { PlaceWho, ViewId } from './places.ts';
import { PLACE_ALIASES, PLACES, placeIcon, placeLabel } from './places.ts';
import type { Quest } from './hunter/hunter.ts';

export type FindPart = string | number | null | undefined | false;

/** Who may see a Find provider or row (`'both'`, `'gm'`, or `'player'`). */
export type FindWho = PlaceWho;

/** One searchable item in global Find. */
export type FindRow = {
  readonly label: string;
  readonly who: FindWho;
  readonly open: () => void;
  /** Optional short context line shown beside the label (e.g. "Screen", "Rule", "Bestiary · Rank E"). */
  readonly meta?: string;
  /** Optional extra searchable words (aliases, rank, type, tags) not printed in the label. */
  readonly keywords?: readonly FindPart[];
  /** Optional category label for display and matching (e.g. "Places", "Rules", "Workshop", "Monsters"). */
  readonly group?: string;
  /** Optional monochrome glyph (already guarded via `navGlyph`). */
  readonly icon?: string;
  /** Ordering priority: places use 0 so matching places show before content rows (default 1). */
  readonly priority?: number;
};

/** A module's Find provider registered through `app.find.provide`. */
export type FindProvider = {
  readonly id: string;
  readonly who: FindWho;
  readonly rows: () => readonly FindRow[];
};

/** Result of searching a built Find index. */
export type FindSearchResult = {
  readonly results: readonly FindRow[];
  readonly total: number;
};

/** Player- and GM-facing copy for global Find (voice.md compliant). */
export const FIND_WORDS = {
  label: 'Find',
  placeholder: 'Find a screen, rule, monster, item, or tool',
  clear: 'Clear',
  clearAria: 'Clear search',
  resultsAria: 'Find results',
  shortcutLabel: 'Find a screen, rule, monster, item, or tool',
  empty: (q: string): string => `No matches for "${q}".`,
  count: (shown: number, total: number): string =>
    total > shown
      ? `Showing ${shown} of ${total} matches`
      : shown === 1
        ? '1 match'
        : `${shown} matches`,
} as const;

/** Default cap on visible rows per Find query so phone and desk lists stay fast and scannable. */
export const FIND_RESULT_LIMIT = 40;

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

/** Whether a Find provider or row with audience `who` is visible to `role`. */
export function whoMatches(who: FindWho, role: Role): boolean {
  return who === 'both' || who === role;
}

const ALIASES_BY_PLACE: ReadonlyMap<string, readonly string[]> = (() => {
  const m = new Map<string, string[]>();
  for (const [alias, target] of Object.entries(PLACE_ALIASES)) {
    let list = m.get(target);
    if (!list) {
      list = [];
      m.set(target, list);
    }
    list.push(alias);
    const spaced = alias.replace(/[:-]+/g, ' ').trim();
    if (spaced && spaced !== alias) list.push(spaced);
  }
  return m;
})();

/**
 * Builds global Find rows from the single place registry (`src/core/places.ts`) for `role`.
 * When `available` is provided, places whose target view is currently unavailable (e.g. Keystones when off) are omitted.
 */
export function placeFindRows(
  role: Role,
  openPlace: (placeId: string) => void,
  available?: (viewId: ViewId) => boolean,
): readonly FindRow[] {
  const out: FindRow[] = [];
  for (const p of PLACES) {
    if (!whoMatches(p.who, role)) continue;
    if (available && !available(p.target.view)) continue;
    const label = placeLabel(p.id, role);
    const viewLabel = placeLabel(p.target.view, role);
    const meta = p.isView ? 'Screen' : p.isTab ? `${viewLabel} tab` : viewLabel;
    const rawAliases = ALIASES_BY_PLACE.get(p.id) ?? [];
    const aliases = role === 'gm'
      ? rawAliases
      : rawAliases.filter(a => !a.startsWith('gm') && a !== 'shop-stock' && a !== 'shop stock');
    const keywords: FindPart[] = [
      p.id,
      p.target.view,
      p.target.tab,
      p.target.part,
      ...aliases,
    ];
    out.push({
      label,
      who: p.who,
      meta,
      group: 'Places',
      icon: placeIcon(p.icon ? p.id : p.target.view),
      keywords,
      priority: 0,
      open: () => openPlace(p.id),
    });
  }
  return out;
}

const QUEST_STATUS_WORD: Readonly<Record<Quest['status'], string>> = {
  active: 'Active',
  done: 'Completed',
  failed: 'Failed',
};

/**
 * Builds Find rows for a quest list.
 * Secret quests (`q.secret === true`) are always marked `who: 'gm'` so a player Find never returns a secret quest.
 */
export function questFindRows(
  quests: readonly Pick<Quest, 'id' | 'title' | 'desc' | 'kind' | 'status' | 'secret'>[],
  openQuest: (qid: string) => void,
  icon?: string,
): readonly FindRow[] {
  return quests.map(q => ({
    label: q.title,
    who: q.secret ? 'gm' : 'both',
    meta: `Quest · ${QUEST_STATUS_WORD[q.status] ?? q.status}${q.secret ? ' · Secret' : ''}`,
    group: 'Quests',
    ...(icon ? { icon } : {}),
    keywords: ['quest', q.kind, q.status, q.desc || ''],
    priority: 1,
    open: () => openQuest(q.id),
  }));
}

/**
 * Builds the ephemeral Find index on open for `role`.
 * Skips providers whose `who` does not match `role`, and filters every returned row by `row.who` too.
 */
export function buildFindIndex(providers: readonly FindProvider[], role: Role): readonly FindRow[] {
  const rows: FindRow[] = [];
  for (const p of providers) {
    if (!whoMatches(p.who, role)) continue;
    for (const r of p.rows()) {
      if (!whoMatches(r.who, role)) continue;
      rows.push(r);
    }
  }
  return rows;
}

/**
 * Searches a built Find index for `query`, returning up to `limit` ranked matches plus the total count.
 * Exact label matches rank first, then places ahead of content rows, then prefix and label matches.
 */
export function searchFind(
  index: readonly FindRow[],
  query: string | null | undefined,
  limit: number = FIND_RESULT_LIMIT,
): FindSearchResult {
  const ts = tokens(query);
  if (!ts.length) return { results: [], total: 0 };
  const qNorm = ts.join(' ');
  const hits: { row: FindRow; exact: number; prio: number; tier: number; idx: number }[] = [];
  for (let i = 0; i < index.length; i++) {
    const row = index[i]!;
    const ok = matches(ts, [row.label, row.meta, row.group, ...(row.keywords ?? [])]);
    if (!ok) continue;
    const labelLow = row.label.trim().toLowerCase();
    const exact = labelLow === qNorm ? 0 : 1;
    const prio = row.priority ?? 1;
    const tier = exact === 0
      ? 0
      : labelLow.startsWith(qNorm)
        ? 1
        : matches(ts, labelLow)
          ? 2
          : 3;
    hits.push({ row, exact, prio, tier, idx: i });
  }
  hits.sort((a, b) => a.exact - b.exact || a.prio - b.prio || a.tier - b.tier || a.idx - b.idx);
  return {
    results: hits.slice(0, Math.max(0, limit)).map(h => h.row),
    total: hits.length,
  };
}
