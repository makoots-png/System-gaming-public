// overrides.ts: the one reader of a GM's rule overrides (the save repair at load and the rules editor). Each value is read
// against the rule it replaces in RULES: a number in the rule's domain (`domainOf`, declared beside the rule), true or
// false, or text of the rule's type, an object key by key, and each list, each null and each entry of an open map by the
// reader of its rule in `READERS`, so an entry that is not the rule's shape is refused and the GM is told which (its
// path) and, for a number out of its domain, its bounds (`refusalWords`). A refused value is left out, so the rule keeps
// its default: a save that holds one loads with the default. rulesOf in rules.ts merges what is kept. Pure. Its own
// module because the readers of a reward's parts (rewards.ts) import the rules.
import { titleKey } from './ids.ts';
import { OBJECTIVE_TARGET, BONUS_KEYS, PERK_POINTS, RANKS, RULE_OWNER, RULES, domainOf, inDomain } from './rules.ts';
import type { Domain, Perk, Rank, Rules } from './rules.ts';
import { REWARD_ENTRY, parseBand } from './rewards.ts';
import { parseDamageTypes } from './combat/damage-type.ts';

/**
 * Why an override was refused. `statuses`: a status is made in the Status dialog and kept in the library, not here.
 * `entry`: one entry of a list (or of an open map) is not the rule's shape; `length`: a list of a fixed length (a rank's
 * three DCs, a range's two ends) has another; `order`: a range's ends go high to low; `split`: reviveDebtShare and
 * reviveDebtBurn together exceed 1; `range`: a number out of its rule's domain.
 */
export type OverrideReason = 'object' | 'unknown' | 'list' | 'number' | 'boolean' | 'text' | 'statuses' | 'items' | 'entry' | 'length' | 'order' | 'split' | 'range';
/** Every reason but `range`, which carries the domain the number was out of. */
type PlainReason = Exclude<OverrideReason, 'range'>;
/**
 * One refused override: where it was (a dotted path, '' for the whole value; an entry's index or key ends it) and why;
 * a number out of its rule's domain carries the domain, so the editor names its bounds.
 */
export type OverrideRefusal = { path: string; reason: PlainReason } | { path: string; reason: 'range'; domain: Domain };

type Rec = Record<string, unknown>;
const isObj = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v);
/** Notes a refusal at `path`: a reason, or the domain a number was out of. */
type No = (path: string, why: PlainReason | Domain) => undefined;
/** A reader of one rule: the value it keeps, or undefined after noting each refusal with `no`. */
type Reader = (v: unknown, path: string, no: No) => unknown;
/** An entry reader: the entry it keeps, or null when the entry is not the rule's shape. */
type Entry = (v: unknown) => unknown;

/** Text with something in it, as written. */
const text: Entry = v => (typeof v === 'string' && v.trim() ? v : null);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** A perk: points on the bonus keys (BONUS_KEYS), each in PERK_POINTS; any other key refuses it. */
function perk(v: unknown): Perk | null {
  if (!isObj(v)) return null;
  const out: Perk = {};
  for (const [k, n] of Object.entries(v)) {
    const key = BONUS_KEYS.find(x => x === k);
    if (!key || !finite(n) || !inDomain(n, PERK_POINTS)) return null;
    out[key] = n;
  }
  return out;
}
/** A daily objective: a label and a target in OBJECTIVE_TARGET; its progress, when given, a number from 0 (a template starts at 0). */
function objective(v: unknown): { label: string; target: number; progress: number } | null {
  if (!isObj(v) || typeof v.label !== 'string' || !v.label.trim() || !finite(v.target) || !inDomain(v.target, OBJECTIVE_TARGET)) return null;
  const progress = v.progress === undefined ? 0 : v.progress;
  return finite(progress) && progress >= 0 ? { label: v.label, target: v.target, progress } : null;
}
/** A title: a name, and when given a description, a bonus (a perk) and a band (a rank; none is E, the rule titles' type holds one). */
function title(v: unknown): { key: string; name: string; desc: string; bonus: Perk; band: Rank; gmOnly?: true } | null {
  if (!isObj(v) || typeof v.name !== 'string' || !v.name.trim()) return null;
  const desc = v.desc === undefined ? '' : v.desc, bonus = v.bonus === undefined ? {} : perk(v.bonus);
  // its key as written, else one made from its name (an override that renames a title keeps the key it gives)
  const key = titleKey(v.key) ?? titleKey(v.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''));
  const band = parseBand(v.band) ?? 'E';
  return typeof desc === 'string' && bonus && key ? { key, name: v.name, desc, bonus, band, ...(v.gmOnly === true ? { gmOnly: true } : {}) } : null;
}

/** A list whose entries `entry` reads; each entry it refuses is left out and told by its index. */
const entries = (entry: Entry): Reader => (v, path, no) => {
  if (!Array.isArray(v)) return no(path, 'list');
  return v.flatMap((x, i) => { const kept = entry(x); return kept === null ? (no(`${path}.${i}`, 'entry'), []) : [kept]; });
};
/** A number of the rule at `path`, in its domain: the number, or undefined after noting it. No domain there: unknown. */
const numberAt = (v: unknown, path: string, no: No, d: Domain | null = domainOf(path)): number | undefined => {
  if (!d) return no(path, 'unknown'); // never: a lint of tests/lint.test.ts holds that every number of RULES has a domain
  if (!finite(v)) return no(path, 'number');
  return inDomain(v, d) ? v : no(path, d);
};
/** A list of exactly `n` numbers, each in the domain of the rule at `path`; an entry out of it is told by its index. */
const numbers = (n: number): Reader => (v, path, no) => {
  if (!Array.isArray(v)) return no(path, 'list');
  if (v.length !== n) return no(path, 'length');
  const read = v.map((x, i) => numberAt(x, `${path}.${i}`, no, domainOf(path)));
  return read.every(x => x !== undefined) ? read : undefined;
};
/** A range: two numbers in the domain of the rule at `path`, the first at most the second. */
const lowToHigh: Reader = (v, path, no) => {
  const ends = numbers(2)(v, path, no);
  if (!Array.isArray(ends)) return undefined;
  return ends[0] <= ends[1] ? ends : no(path, 'order');
};
/** A value whose rule is null until set: null, or what `entry` reads. */
const nullable = (entry: Entry): Reader => (v, path, no) => (v === null ? null : entry(v) ?? no(path, 'entry'));
/** A rarity: its color and the rank whose Clear prices it; a new one needs both, an override of a shipped one either. */
const rarity = (v: unknown, shipped: boolean): { color?: string; rank?: unknown } | null => {
  if (!isObj(v)) return null;
  if ((v.color !== undefined || !shipped) && typeof v.color !== 'string') return null;
  if (v.rank === undefined && !shipped) return null;
  const { color, rank } = v;
  return { ...(typeof color === 'string' ? { color } : {}), ...(rank !== undefined ? { rank } : {}) };
};
/** The rarities: a map the GM may add entries to, each read as a rarity, its rank one of `RANKS`. */
const rarities: Reader = (v, path, no) => {
  if (!isObj(v)) return no(path, 'object');
  const out: Rec = {};
  for (const [k, x] of Object.entries(v)) {
    if (k === '__proto__') { no(`${path}.${k}`, 'unknown'); continue; }
    const kept = rarity(x, Object.hasOwn(RULES.rarities, k));
    if (!kept) { no(`${path}.${k}`, 'entry'); continue; }
    if (isObj(x)) for (const f of Object.keys(x)) if (f !== 'color' && f !== 'rank') no(`${path}.${k}.${f}`, 'unknown');
    if (kept.rank === undefined) { out[k] = kept; continue; }
    const rank = RANKS.find(r => r === kept.rank);
    if (rank) out[k] = { ...kept, rank }; else no(`${path}.${k}.rank`, 'entry');
  }
  return out;
};

/** A rank: one of `RANKS`, as written. */
const oneRank: Reader = (v, path, no) => RANKS.find(r => r === v) ?? no(path, 'entry');
/** Per-rank System revive debt multiples, validated rank by rank. */
const reviveDebtPrices: Reader = (v, path, no) => {
  if (!isObj(v)) return no(path, 'object');
  const out: Rec = {};
  for (const [k, x] of Object.entries(v)) {
    const p = `${path}.${k}`;
    if (!Object.hasOwn(RULES.reviveDebtPrices, k)) { no(p, 'unknown'); continue; }
    const kept = numberAt(x, p, no);
    if (kept !== undefined) out[k] = kept;
  }
  return out;
};

/** Sparse GM damage-type overrides (`fight.damageTypes`): bounded map of valid keys (refusing `attack`) to damage types. */
const damageTypes: Reader = (v, path, no) => parseDamageTypes(v, (k, reason) => no(`${path}.${k}`, reason)) ?? no(path, 'object');

/**
 * The reader of each rule `against` cannot read from its shipped value: every list, every null and every open map. A
 * `*` stands for any one key (a rank, a path's id). tests/overrides.test.ts walks RULES and fails on such a rule with no
 * reader here.
 */
export const READERS: Readonly<Record<string, Reader>> = {
  'rankTable.*.dc': numbers(3),
  'dailyTemplate.objectives': entries(objective),
  'dailyTemplate.rewards.items': entries(v => REWARD_ENTRY.items(v)),
  'dailyTemplate.rewards.skills': entries(v => REWARD_ENTRY.skills(v)),
  'dailyTemplate.rewards.statuses': entries(v => REWARD_ENTRY.statuses(v)),
  'dailyTemplate.rewards.boons': entries(v => REWARD_ENTRY.boons(v)),
  'dailyTemplate.rewards.title': nullable(v => REWARD_ENTRY.title(v)),
  'dailyTemplate.rewards.job': nullable(text),
  jobs: entries(text),
  extractJobs: entries(text),
  titles: entries(title),
  'loot.*.gold': lowToHigh,
  'gateSpawn.regulars.*': lowToHigh,
  gateNames: entries(text),
  rarities,
  reviveDebtPrices,
  'solo.pack': lowToHigh,
  // text, but only a kind of `fight.kinds`: item-budget.ts weighs a penetration against a same-rank monster of this kind
  'itemBudget.penFoe': (v, path, no) => (typeof v === 'string' && Object.hasOwn(RULES.fight.kinds, v) ? v : no(path, 'entry')),
  // the rank each keystone tier opens at: text, but only a rank, which keystones.ts compares by its place in RANKS
  'fight.keystone.markRank': oneRank,
  'fight.keystone.pairRank': oneRank,
  'fight.keystone.apexRank': oneRank,
  // text, but only a pace of `fight.cost`: the time an omen's announce and a mythic's phase change take (timeline.ts `paceCost`)
  'fight.mythic.turnPace': (v, path, no) => (typeof v === 'string' && Object.hasOwn(RULES.fight.cost, v) ? v : no(path, 'entry')),
  // each bound a script is checked against: a least and a most in its rule's domain
  'fight.mythic.bounds.*': lowToHigh,
  // gate and boss difficulty curves: 10 steps (levels 1 to 10), each entry in its rule's domain
  'fight.difficulty.targets': numbers(10),
  'fight.difficulty.boss': numbers(10),
  'fight.difficulty.pack': numbers(10),
  // gate party-size scaling curves: 6 steps (headcounts 1 to 6), each entry in its rule's domain
  'fight.partyScale.hp': numbers(6),
  'fight.partyScale.dealt': numbers(6),
  'fight.partyScale.packHp': numbers(6),
  'fight.partyScale.packDealt': numbers(6),
  classTreeDepthMult: numbers(9),
  // sparse map of GM ability/reserved damage-type overrides (`attack` refused)
  'fight.damageTypes': damageTypes,
};
const PATTERNS = Object.keys(READERS).map(k => ({ re: new RegExp(`^${k.replace(/\./g, '\\.').replace(/\*/g, '[^.]+')}$`), read: READERS[k]! }));
/** The reader of the rule at `path`, or null when its shipped value reads it. */
export const readerOf = (path: string): Reader | null => PATTERNS.find(p => p.re.test(path))?.read ?? null;

/** The roll tables' own lines (gm.js), not a rule: each table a list of text, `encounter` a list per rank. */
const GM_TABLE_LINE = 300, GM_TABLE_LINES = 200;
const tableLines = (v: unknown): string[] | null => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, GM_TABLE_LINES).map(x => x.slice(0, GM_TABLE_LINE)) : null);
function gmTables(v: unknown): Rec | null {
  if (!isObj(v)) return null;
  const out: Rec = {};
  for (const [id, t] of Object.entries(v)) {
    if (id === 'encounter' && isObj(t)) {
      const byRank: Record<string, string[]> = {};
      for (const rank of RANKS) { const lines = Object.hasOwn(t, rank) ? tableLines(t[rank]) : null; if (lines) byRank[rank] = lines; }
      out[id] = byRank;
    } else { const lines = tableLines(t); if (lines && /^[\w-]{1,40}$/.test(id) && id !== '__proto__') out[id] = lines; }
  }
  return out;
}
/** `v` checked against the rule `base` it overrides at `path`: the value it keeps, or undefined after noting a refusal. */
function against(v: unknown, base: unknown, path: string, refused: OverrideRefusal[]): unknown {
  const no: No = (p, why) => { refused.push(typeof why === 'string' ? { path: p, reason: why } : { path: p, reason: 'range', domain: why }); return undefined; };
  const read = readerOf(path);
  if (read) return read(v, path, no);
  if (isObj(base)) {
    if (!isObj(v)) return no(path, 'object');
    const out: Rec = {};
    for (const [k, x] of Object.entries(v)) {
      const p = path ? `${path}.${k}` : k;
      if (!Object.hasOwn(base, k)) { no(p, 'unknown'); continue; }
      const kept = against(x, base[k], p, refused);
      if (kept !== undefined) out[k] = kept;
    }
    return out;
  }
  if (typeof base === 'number') return numberAt(v, path, no);
  if (typeof base === 'boolean') return typeof v === 'boolean' ? v : no(path, 'boolean');
  if (typeof base === 'string') return typeof v === 'string' ? v : no(path, 'text');
  return no(path, 'unknown');
}
/**
 * A GM's rule overrides read against the shape of RULES: the overrides it keeps, and what it refused. A key RULES does not
 * have, a value of another type than the rule's, or an entry of a list that is not the rule's shape is refused and left
 * out; the rest is kept. `conditions` is refused: statuses live in the save's `library.statuses`. `gmTables` (the roll
 * tables' lines) is kept beside the rules.
 */
export function parseOverrides(v: unknown): { overrides: Rec; refused: OverrideRefusal[] } {
  const refused: OverrideRefusal[] = [];
  if (!isObj(v)) return { overrides: {}, refused: [{ path: '', reason: 'object' }] };
  const { conditions, items, gmTables: tables, rankColors: _legacyRankColors, ...rawRest } = v;
  if (conditions !== undefined) refused.push({ path: 'conditions', reason: 'statuses' });
  if (items !== undefined) refused.push({ path: 'items', reason: 'items' });
  // Legacy rankColors and shadow.adjustMax were retired; strip both silently on load/parse so old saves load clean.
  let rest: Rec = rawRest;
  if (isObj(rawRest.shadow) && Object.hasOwn(rawRest.shadow, 'adjustMax')) {
    const { adjustMax: _legacy, ...shadowLeft } = rawRest.shadow;
    if (Object.keys(shadowLeft).length > 0) rest = { ...rawRest, shadow: shadowLeft };
    else { const { shadow: _emptyShadow, ...withoutShadow } = rawRest; rest = withoutShadow; }
  }
  const kept = against(rest, RULES, '', refused), overrides: Rec = isObj(kept) ? kept : {};
  const debtShare = typeof overrides.reviveDebtShare === 'number' ? overrides.reviveDebtShare : RULES.reviveDebtShare;
  const debtBurn = typeof overrides.reviveDebtBurn === 'number' ? overrides.reviveDebtBurn : RULES.reviveDebtBurn;
  if (debtShare + debtBurn > 1 + 1e-9) {
    if ('reviveDebtShare' in overrides) { delete overrides.reviveDebtShare; refused.push({ path: 'reviveDebtShare', reason: 'split' }); }
    if ('reviveDebtBurn' in overrides) { delete overrides.reviveDebtBurn; refused.push({ path: 'reviveDebtBurn', reason: 'split' }); }
  }
  if (tables !== undefined) { const t = gmTables(tables); if (t) overrides.gmTables = t; else refused.push({ path: 'gmTables', reason: 'object' }); }
  return { overrides, refused };
}

/** What the Rules editor says of each reason an override was refused, after the rule's path. */
export const OVERRIDE_REFUSAL_WORDS: Readonly<Record<Exclude<PlainReason, 'unknown'>, string>> = {
  object: 'must be an object', list: 'must be a list', number: 'must be a number', boolean: 'must be true or false', text: 'must be text',
  statuses: 'statuses are made in the Workshop', items: 'items are made in the Workshop', entry: 'does not match the format for this rule', length: 'has the wrong number of entries',
  order: 'must go from low to high', split: 'reviveDebtShare and reviveDebtBurn together must be at most 1',
};
/**
 * The Rules editor's sentence for a refused override. A number out of its domain names the bounds and why they are
 * there: "fight.round: must be a whole number from 100 to 10000. Ticks in a round: ...".
 */
export function refusalWords(r: OverrideRefusal): string {
  if (r.reason === 'unknown') return `Unknown rule: ${r.path}`;
  if (!r.path) return 'Overrides must be a JSON object.';
  if (r.reason !== 'range') return `${r.path}: ${OVERRIDE_REFUSAL_WORDS[r.reason]}.`;
  const d = r.domain;
  return `${r.path}: must be ${d.whole ? 'a whole number' : 'a number'} from ${d.least} to ${d.most}. ${d.why.charAt(0).toUpperCase()}${d.why.slice(1)}.`;
}

const UNCHANGED = Symbol('unchanged');
/** Structural equality for JSON-shaped rule values: the one test of whether a rule's value equals another (shipped `RULES`). */
export function sameVal(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => sameVal(x, b[i]));
  if (isObj(a) && isObj(b)) {
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every(k => Object.hasOwn(b, k) && sameVal(a[k], b[k]));
  }
  return false;
}
/** Returns `v` with every nested plain object's keys sorted so Postgres jsonb key ordering never disturbs doc comparison. */
function canonicalVal(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonicalVal);
  if (!isObj(v)) return v;
  const out: Rec = {};
  for (const k of Object.keys(v).sort()) out[k] = canonicalVal(v[k]);
  return out;
}
/** Canonicalizes an override map by sorting object keys recursively. */
export const canonicalOverrides = (ov: Rec): Rec => canonicalVal(ov) as Rec;

/**
 * The one walk of what an override `v` changes from the rule `base` it overrides (shipped `RULES` or a part of it): calls
 * `changed` with the keys from `v`'s root and the value of each leaf that differs, in sorted key order. An object over an
 * object is walked by `v`'s own keys only (a key `base` lacks is compared with undefined); anything else is one leaf
 * compared whole with `sameVal`. A subtree that is `base` itself is skipped, so an untouched part kept by reference costs nothing.
 */
export function eachChange(v: unknown, base: unknown, changed: (keys: readonly string[], value: unknown) => void, keys: readonly string[] = []): void {
  if (v === base) return;
  if (isObj(v) && isObj(base)) {
    for (const k of Object.keys(v).sort()) eachChange(v[k], Object.hasOwn(base, k) ? base[k] : undefined, changed, [...keys, k]);
    return;
  }
  if (!sameVal(v, base)) changed(keys, v);
}

/** Prunes any leaf or subtree of `v` that equals `base`, keeping only changed leaves in canonical key order. */
function pruneDefaults(v: unknown, base: unknown): unknown {
  let out: unknown = UNCHANGED;
  eachChange(v, base, (keys, value) => {
    const last = keys.at(-1);
    if (last === undefined) { out = canonicalVal(value); return; }
    if (!isObj(out)) out = {};
    let at = out as Rec;
    for (const k of keys.slice(0, -1)) {
      const next = Object.hasOwn(at, k) ? at[k] : undefined;
      at = isObj(next) ? next : (at[k] = {}) as Rec;
    }
    at[last] = canonicalVal(value);
  });
  return out;
}

/**
 * Projects validated overrides `ov` down to sparse table-owned overrides (`RULE_OWNER[k] === 'table'`), omitting any
 * value equal to shipped `RULES` and keeping only shipped rarities' `rank` (rarity `color` is phone-owned). Canonical key order.
 */
export function tableOverrides(ov: Readonly<Rec>): Rec {
  const out: Rec = {};
  for (const k of Object.keys(ov).sort()) {
    if (!Object.hasOwn(RULE_OWNER, k) || RULE_OWNER[k as keyof Rules] !== 'table') continue;
    if (k === 'rarities') {
      const raw = ov.rarities;
      if (!isObj(raw)) continue;
      const rars: Rec = {};
      for (const r of Object.keys(raw).sort()) {
        if (!Object.hasOwn(RULES.rarities, r)) continue;
        const entry = raw[r];
        if (!isObj(entry) || typeof entry.rank !== 'string') continue;
        const shipped = RULES.rarities[r as keyof typeof RULES.rarities];
        if (entry.rank !== shipped.rank) rars[r] = { rank: entry.rank };
      }
      if (Object.keys(rars).length > 0) out.rarities = rars;
      continue;
    }
    const pruned = pruneDefaults(ov[k], RULES[k as keyof Rules]);
    if (pruned !== UNCHANGED) out[k] = pruned;
  }
  return out;
}

/**
 * Whether parsed overrides `ov` contain only table-owned rules (no `gm` or `phone` keys, no `gmTables`, and for
 * `rarities` only shipped rarities with `rank` and no phone-owned `color`). Used by `DOCS.rules` in `protocol.ts`.
 */
export function isTableOverrides(ov: Readonly<Rec>): boolean {
  for (const [k, v] of Object.entries(ov)) {
    if (!Object.hasOwn(RULE_OWNER, k) || RULE_OWNER[k as keyof Rules] !== 'table') return false;
    if (k === 'rarities') {
      if (!isObj(v)) return false;
      for (const [r, entry] of Object.entries(v)) {
        if (!Object.hasOwn(RULES.rarities, r) || !isObj(entry)) return false;
        for (const f of Object.keys(entry)) if (f !== 'rank') return false;
      }
    }
  }
  return true;
}
