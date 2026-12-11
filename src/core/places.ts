// places.ts: single pure registry of every screen, sub-tab, titled panel, and addressable fold in the app.
// The phone bottom bar, desktop workspaces, More menu, drawer full-screen links, Prep jumps, hash router, and
// app.open(placeId) all draw from here so every place has one label and one address (#/view/tab/part).
// Pure data and pure lookups only: no DOM, no storage, no network.

import type { Role } from './role.ts';
import { CARD_WORDS } from './card.ts';
import { CLASS_UI_WORDS } from './hunter/class-view.ts';
import { CHRONICLE_WORDS } from './hunter/chronicle-view.ts';
import { LEDGER_WORDS } from './ledger-copy.ts';
import { HOUSE_RULES_WORDS } from './rule-fields.ts';
import { KEYSTONE_WORDS } from './rules-text.ts';
import { BACKUP_WORDS } from './room-backup.ts';
import { TUTORIAL_WORDS } from './tutorial-gate.ts';

/** Every registered top-level view id (route ids never change). */
export const VIEW_IDS = [
  'status',
  'gm',
  'prep',
  'combat',
  'quests',
  'gates',
  'dice',
  'journal',
  'shadows',
  'workshop',
  'house-rules',
  'bestiary',
  'rules',
  'keystones',
  'room',
  'settings',
] as const;

export type ViewId = (typeof VIEW_IDS)[number];

/** Who may see or open a place. */
export type PlaceWho = 'both' | 'gm' | 'player';

/** Grouped sections inside the More sheet. */
export type PlaceGroup = 'prep' | 'play' | 'reference' | 'phone';

/** Where a place is surfaced. */
export type PlaceShow = 'bar' | 'more' | 'inside';

/** Special non-route shell actions opened by `app.open` (such as the GM shop stock editor or the hunter roster window). */
export type PlaceAction = 'shop-editor' | 'roster';

/** Target screen, optional sub-tab, and optional in-view part (panel, fold, section, or action sheet). */
export type PlaceTarget = {
  readonly view: ViewId;
  readonly tab?: string;
  readonly part?: string;
};

/** Resolved target returned by `resolvePlace`: a route target plus an optional shell action. */
export type ResolvedPlace = PlaceTarget & {
  readonly action?: PlaceAction;
};

/** One row in the place registry. */
export type PlaceRow = {
  readonly id: string;
  /** The one player-facing label for this place. */
  readonly label: string;
  /** Optional GM-facing label when the same place id serves a different role action (Shop vs Shop stock). */
  readonly gmLabel?: string;
  /** Optional desktop sub-bar label when a view leads its own workspace (e.g. Prep -> Overview). */
  readonly subLabel?: string;
  /** Monochrome nav glyph (guarded with `\uFE0E` by `navGlyph` when rendered). */
  readonly icon?: string;
  /** More menu group when shown in More (null when not in More). */
  readonly group: PlaceGroup | null;
  /** Optional GM-specific More menu group override (Bestiary sits in Prep for GMs, Reference for players). */
  readonly gmGroup?: PlaceGroup | null;
  /** Who can access this place. */
  readonly who: PlaceWho;
  /** Canonical view, optional sub-tab, and optional in-view part. */
  readonly target: PlaceTarget;
  /** Where this place appears: phone bottom bar, More menu, or inside another screen. */
  readonly shows: readonly PlaceShow[];
  /** Optional phone bottom-bar role restriction (defaults to `who`). */
  readonly barWho?: PlaceWho;
  /** Optional More menu role restriction (defaults to `who`). */
  readonly moreWho?: PlaceWho;
  /** Optional More viewport restriction (`'both'` by default; `'desk'` for Dice in desktop More). */
  readonly moreOn?: 'both' | 'phone' | 'desk';
  /** Optional full-width tile in the More grid (for longer labels like Backup and restore). */
  readonly moreWide?: true;
  /** View ids that light this bottom-bar item when active (e.g. Quests covers Gates). */
  readonly barCovers?: readonly ViewId[];
  /** Optional shell action taken by `app.open` instead of routing for every role (e.g. hunter roster window). */
  readonly action?: PlaceAction;
  /** Optional GM-only shell action taken by `app.open` instead of routing (e.g. Shop stock editor). */
  readonly gmAction?: PlaceAction;
  /** Marks this row as the canonical place for a registered top-level view. */
  readonly isView?: true;
  /** Marks this row as the canonical place for a declared sub-tab of `target.view`. */
  readonly isTab?: true;
  /** Registered panel id when this row represents a titled panel (`app.registerPanel`). */
  readonly panel?: string;
  /** Desktop companion drawer full-screen link metadata, for views that also live in `#desk-drawer`. */
  readonly drawer?: { readonly fullLabel: string };
};

/** Ordered More menu groups (same words everywhere). */
export const MORE_GROUPS: readonly { readonly id: PlaceGroup; readonly label: string }[] = [
  { id: 'prep', label: 'Prep' },
  { id: 'play', label: 'Play' },
  { id: 'reference', label: 'Reference' },
  { id: 'phone', label: 'This phone' },
];

/** Ordered More actions shown at the bottom of the `This phone` group. */
export const MORE_ACTION_WORDS = {
  toPlayer: 'Switch to Player',
  toGm: 'Switch to GM',
  quickstart: 'Quick start',
  keys: 'Keyboard shortcuts',
} as const;

/** Monochrome glyphs that mobile OSes substitute with color emoji unless followed by `\uFE0E`. */
const TEXT_GLYPHS: ReadonlySet<string> = new Set(['\u2694', '\u2692', '\u2620', '\u2699', '\u2328']);

/** Appends text-variation selector `\uFE0E` to emoji-prone monochrome nav glyphs. */
export function navGlyph(g: string): string {
  return TEXT_GLYPHS.has(g) ? `${g}\uFE0E` : g;
}

/** Views whose nav tabs can show live badges (points, active turn/dodge, GM waiting count). */
export const BADGE_VIEWS: readonly ViewId[] = ['status', 'combat', 'gm'];

/** Fallback view when a route is unavailable for the current role or seat. */
export const FALLBACK_VIEW: ViewId = 'status';

/** Default landing view when the URL has no `#/` route. */
export function defaultViewFor(role: Role): ViewId {
  return role === 'gm' ? 'gm' : 'status';
}

/** Default landing view when a `#pack=` link is stripped on cold boot. */
export function packDefaultView(role: Role): ViewId {
  return role === 'gm' ? 'workshop' : 'status';
}

/** The one place registry: every view, sub-tab, titled panel, and addressable GM/Rules fold. */
export const PLACES: readonly PlaceRow[] = [
  // ── top-level views (16) and primary shop entry ──
  {
    id: 'status',
    label: 'Sheet',
    icon: '◈',
    group: 'play',
    who: 'both',
    target: { view: 'status' },
    shows: ['bar', 'more'],
    barWho: 'player',
    moreWho: 'gm',
    isView: true,
  },
  {
    id: 'gm',
    label: 'Table',
    icon: '♛',
    group: null,
    who: 'gm',
    target: { view: 'gm' },
    shows: ['bar'],
    isView: true,
  },
  {
    id: 'combat',
    label: 'Fight',
    icon: '⚔',
    group: null,
    who: 'both',
    target: { view: 'combat' },
    shows: ['bar'],
    isView: true,
  },
  {
    id: 'quests',
    label: 'Quests',
    icon: '✦',
    group: null,
    who: 'both',
    target: { view: 'quests' },
    shows: ['bar'],
    barCovers: ['quests', 'gates'],
    isView: true,
  },
  {
    id: 'dice',
    label: 'Dice',
    icon: '⚄',
    group: null,
    who: 'both',
    target: { view: 'dice' },
    shows: ['bar'],
    drawer: { fullLabel: 'Open Dice tab' },
    isView: true,
  },
  {
    id: 'prep',
    label: 'Prep',
    subLabel: 'Overview',
    icon: '⚒',
    group: 'prep',
    who: 'gm',
    target: { view: 'prep' },
    shows: ['more'],
    isView: true,
  },
  {
    id: 'workshop',
    label: 'Workshop',
    icon: '⚒',
    group: 'prep',
    who: 'gm',
    target: { view: 'workshop' },
    shows: ['more'],
    isView: true,
  },
  {
    id: 'house-rules',
    label: HOUSE_RULES_WORDS.sectionTitle,
    icon: '¶',
    group: 'prep',
    who: 'gm',
    target: { view: 'house-rules' },
    shows: ['more'],
    isView: true,
  },
  {
    id: 'shop',
    label: 'Shop',
    gmLabel: 'Shop stock',
    icon: '¤',
    group: 'play',
    gmGroup: 'prep',
    who: 'both',
    target: { view: 'status', tab: 'gear', part: 'shop' },
    shows: ['more', 'inside'],
    gmAction: 'shop-editor',
  },
  {
    id: 'rules',
    label: 'Rules',
    icon: '§',
    group: 'reference',
    who: 'both',
    target: { view: 'rules' },
    shows: ['more'],
    drawer: { fullLabel: 'Full screen' },
    isView: true,
  },
  {
    id: 'bestiary',
    label: 'Bestiary',
    icon: '☠',
    group: 'reference',
    gmGroup: 'prep',
    who: 'both',
    target: { view: 'bestiary' },
    shows: ['more'],
    isView: true,
  },
  {
    id: 'keystones',
    label: KEYSTONE_WORDS.codexTitle,
    icon: '✦',
    group: 'reference',
    who: 'both',
    target: { view: 'keystones' },
    shows: ['more'],
    isView: true,
  },
  {
    id: 'journal',
    label: CARD_WORDS.journalTitle,
    icon: '▤',
    group: 'play',
    who: 'both',
    target: { view: 'journal' },
    shows: ['more'],
    drawer: { fullLabel: 'Full screen' },
    isView: true,
  },
  {
    id: 'gates',
    label: 'Gates',
    icon: '◎',
    group: null,
    who: 'both',
    target: { view: 'gates' },
    shows: ['inside'],
    isView: true,
  },
  {
    id: 'shadows',
    label: 'Shadows',
    icon: '☽',
    group: 'play',
    who: 'both',
    target: { view: 'shadows' },
    shows: ['more'],
    isView: true,
  },
  {
    id: 'room',
    label: 'Room',
    icon: '◉',
    group: null,
    who: 'both',
    target: { view: 'room' },
    shows: ['inside'],
    isView: true,
  },
  {
    id: 'settings',
    label: 'Settings',
    icon: '⚙',
    group: 'phone',
    who: 'both',
    target: { view: 'settings' },
    shows: ['more'],
    isView: true,
  },

  // ── sub-tabs: Sheet (status) ──
  { id: 'status:live', label: 'Live', group: null, who: 'both', target: { view: 'status', tab: 'live' }, shows: ['inside'], isTab: true },
  { id: 'status:gear', label: 'Gear', group: null, who: 'both', target: { view: 'status', tab: 'gear' }, shows: ['inside'], isTab: true },
  { id: 'status:skills', label: 'Skills', group: null, who: 'both', target: { view: 'status', tab: 'skills' }, shows: ['inside'], isTab: true, panel: 'skills' },
  { id: 'status:build', label: 'Build', group: null, who: 'both', target: { view: 'status', tab: 'build' }, shows: ['inside'], isTab: true },

  // ── sub-tabs: Settings ──
  { id: 'settings:general', label: 'General', group: null, who: 'both', target: { view: 'settings', tab: 'general' }, shows: ['inside'], isTab: true },
  { id: 'settings:display', label: 'Display', group: null, who: 'both', target: { view: 'settings', tab: 'display' }, shows: ['inside'], isTab: true },
  { id: 'settings:sound', label: 'Sound & Alerts', group: null, who: 'both', target: { view: 'settings', tab: 'sound' }, shows: ['inside'], isTab: true },
  {
    id: 'backup',
    label: 'Backup and restore',
    icon: '↺',
    group: 'phone',
    who: 'both',
    target: { view: 'settings', tab: 'backup' },
    shows: ['more', 'inside'],
    moreWide: true,
    isTab: true,
  },

  // ── sub-tabs: Workshop (10 kinds) ──
  { id: 'workshop:status', label: 'Statuses', group: null, who: 'gm', target: { view: 'workshop', tab: 'status' }, shows: ['inside'], isTab: true },
  { id: 'workshop:item', label: 'Items', group: null, who: 'gm', target: { view: 'workshop', tab: 'item' }, shows: ['inside'], isTab: true },
  { id: 'workshop:skill', label: 'Skills', group: null, who: 'gm', target: { view: 'workshop', tab: 'skill' }, shows: ['inside'], isTab: true },
  { id: 'workshop:monster', label: 'Monsters', group: null, who: 'gm', target: { view: 'workshop', tab: 'monster' }, shows: ['inside'], isTab: true },
  { id: 'workshop:npc', label: 'NPCs', group: null, who: 'gm', target: { view: 'workshop', tab: 'npc' }, shows: ['inside'], isTab: true },
  { id: 'workshop:bundle', label: 'Bundles', group: null, who: 'gm', target: { view: 'workshop', tab: 'bundle' }, shows: ['inside'], isTab: true },
  { id: 'workshop:map', label: 'Maps', group: null, who: 'gm', target: { view: 'workshop', tab: 'map' }, shows: ['inside'], isTab: true },
  { id: 'workshop:feat', label: 'Feats', group: null, who: 'gm', target: { view: 'workshop', tab: 'feat' }, shows: ['inside'], isTab: true },
  { id: 'workshop:story', label: 'Stories', group: null, who: 'gm', target: { view: 'workshop', tab: 'story' }, shows: ['inside'], isTab: true },
  { id: 'workshop:gate', label: 'Ready gates', group: null, who: 'gm', target: { view: 'workshop', tab: 'gate' }, shows: ['inside'], isTab: true },

  // ── titled panels: Sheet (status) ──
  { id: 'status:status-window', label: 'Status Window', group: null, who: 'both', target: { view: 'status', tab: 'live', part: 'status-window' }, shows: ['inside'], panel: 'status-window' },
  { id: 'status:ledger', label: LEDGER_WORDS.missionTitle, group: null, who: 'player', target: { view: 'status', tab: 'live', part: 'ledger' }, shows: ['inside'], panel: 'ledger' },
  { id: 'status:derived', label: 'Combat stats', group: null, who: 'both', target: { view: 'status', tab: 'live', part: 'derived' }, shows: ['inside'], panel: 'derived' },
  { id: 'status:equipment', label: 'Gear', group: null, who: 'both', target: { view: 'status', tab: 'gear', part: 'equipment' }, shows: ['inside'], panel: 'equipment' },
  { id: 'status:inventory', label: 'Bag', group: null, who: 'both', target: { view: 'status', tab: 'gear', part: 'inventory' }, shows: ['inside'], panel: 'inventory' },
  { id: 'status:loadouts', label: 'Loadouts', group: null, who: 'both', target: { view: 'status', tab: 'gear', part: 'loadouts' }, shows: ['inside'], panel: 'loadouts' },
  { id: 'status:attributes', label: 'Attributes', group: null, who: 'both', target: { view: 'status', tab: 'build', part: 'attributes' }, shows: ['inside'], panel: 'attributes' },
  { id: 'status:keystones', label: KEYSTONE_WORDS.panelTitle, group: null, who: 'both', target: { view: 'status', tab: 'build', part: 'keystones' }, shows: ['inside'], panel: 'keystones' },
  { id: 'status:classes', label: CLASS_UI_WORDS.panelTitle, group: null, who: 'both', target: { view: 'status', tab: 'build', part: 'classes' }, shows: ['inside'], panel: 'classes' },
  { id: 'status:titles', label: 'Titles', group: null, who: 'both', target: { view: 'status', tab: 'build', part: 'titles' }, shows: ['inside'], panel: 'titles' },
  { id: 'status:chronicle', label: CHRONICLE_WORDS.title, group: null, who: 'both', target: { view: 'status', tab: 'build', part: 'chronicle' }, shows: ['inside'], panel: 'chronicle' },
  { id: 'roster', label: 'Roster', icon: '◈', group: null, who: 'both', target: { view: 'status', tab: 'build' }, shows: ['inside'], action: 'roster' },
  { id: 'status:gm-edit', label: 'GM: Edit hunter', group: null, who: 'gm', target: { view: 'status', tab: 'build', part: 'gm-edit' }, shows: ['inside'], panel: 'gm-edit' },

  // ── titled panels: Fight (combat) ──
  { id: 'combat:table-hud', label: 'Fight', group: null, who: 'player', target: { view: 'combat', part: 'table-hud' }, shows: ['inside'], panel: 'table-hud' },
  { id: 'combat:tutorial-warmup', label: TUTORIAL_WORDS.title, group: null, who: 'player', target: { view: 'combat', part: 'tutorial-warmup' }, shows: ['inside'], panel: 'tutorial-warmup' },
  { id: 'combat:table-feed', label: 'Table feed', group: null, who: 'gm', target: { view: 'combat', part: 'table-feed' }, shows: ['inside'], panel: 'table-feed' },

  // ── titled panels: Settings ──
  { id: 'settings:settings-general', label: 'Hunter & Day', group: null, who: 'both', target: { view: 'settings', tab: 'general', part: 'settings-general' }, shows: ['inside'], panel: 'settings-general' },
  { id: 'settings:settings-display', label: 'Display', group: null, who: 'both', target: { view: 'settings', tab: 'display', part: 'settings-display' }, shows: ['inside'], panel: 'settings-display' },
  { id: 'settings:settings-sound', label: 'Sound & Alerts', group: null, who: 'both', target: { view: 'settings', tab: 'sound', part: 'settings-sound' }, shows: ['inside'], panel: 'settings-sound' },
  { id: 'settings:settings-feedback', label: 'Feedback', group: null, who: 'both', target: { view: 'settings', tab: 'sound', part: 'settings-feedback' }, shows: ['inside'], panel: 'settings-feedback' },
  { id: 'settings:settings-export', label: 'Export / Import', group: null, who: 'both', target: { view: 'settings', tab: 'backup', part: 'settings-export' }, shows: ['inside'], panel: 'settings-export' },
  { id: 'settings:settings-backups', label: 'Backups', group: null, who: 'both', target: { view: 'settings', tab: 'backup', part: 'settings-backups' }, shows: ['inside'], panel: 'settings-backups' },
  { id: 'settings:settings-share', label: 'Custom content', group: null, who: 'both', target: { view: 'settings', tab: 'backup', part: 'settings-share' }, shows: ['inside'], panel: 'settings-share' },
  { id: 'settings:settings-danger', label: 'Danger zone', group: null, who: 'both', target: { view: 'settings', tab: 'backup', part: 'settings-danger' }, shows: ['inside'], panel: 'settings-danger' },

  // ── in-view addressable parts & folds ──
  { id: 'room:backup', label: BACKUP_WORDS.heading, group: null, who: 'gm', target: { view: 'room', part: 'backup' }, shows: ['inside'] },
  { id: 'rules:cheat', label: 'GM quick card', group: 'reference', who: 'gm', target: { view: 'rules', part: 'cheat' }, shows: ['inside'] },
  { id: 'gm:party', label: 'Party board', group: null, who: 'gm', target: { view: 'gm', part: 'party' }, shows: ['inside'] },
  { id: 'gm:ledger', label: LEDGER_WORDS.gmSectionTitle, group: null, who: 'gm', target: { view: 'gm', part: 'ledger' }, shows: ['inside'] },
  { id: 'gm:cards', label: 'Cards', group: null, who: 'gm', target: { view: 'gm', part: 'cards' }, shows: ['inside'] },
  { id: 'gm:log', label: 'Session log', group: null, who: 'gm', target: { view: 'gm', part: 'log' }, shows: ['inside'] },
  { id: 'gm:trade', label: 'Trades and stash', group: null, who: 'gm', target: { view: 'gm', part: 'trade' }, shows: ['inside'] },
  { id: 'gm:waiting', label: 'Waiting', group: null, who: 'gm', target: { view: 'gm', part: 'waiting' }, shows: ['inside'] },
  { id: 'gm:words', label: 'Words from players', group: null, who: 'gm', target: { view: 'gm', part: 'words' }, shows: ['inside'] },
  { id: 'gm:award', label: 'Award', group: null, who: 'gm', target: { view: 'gm', part: 'award' }, shows: ['inside'] },
  { id: 'gm:bcast', label: 'System broadcast', group: null, who: 'gm', target: { view: 'gm', part: 'bcast' }, shows: ['inside'] },
  { id: 'gm:quest', label: 'Issue quest', group: null, who: 'gm', target: { view: 'gm', part: 'quest' }, shows: ['inside'] },
  { id: 'gm:gate', label: 'Gates and world day', group: null, who: 'gm', target: { view: 'gm', part: 'gate' }, shows: ['inside'] },
  { id: 'gm:stories', label: 'Stories', group: null, who: 'gm', target: { view: 'prep', part: 'stories' }, shows: ['inside'] },
  { id: 'gm:classes', label: 'Unique classes', group: null, who: 'gm', target: { view: 'prep', part: 'classes' }, shows: ['inside'] },
  { id: 'gm:tables', label: 'Roll tables', group: null, who: 'gm', target: { view: 'prep', part: 'tables' }, shows: ['inside'] },
];

/** Old route ids, GM section ids, and shorthand aliases mapped to canonical place ids. */
export const PLACE_ALIASES: Readonly<Record<string, string>> = {
  device: 'settings:display',
  data: 'backup',
  'settings:backup': 'backup',
  'gm:live': 'gm',
  'gm:prep': 'prep',
  overview: 'prep',
  'gm:rules': 'house-rules',
  'gm:cheat': 'rules:cheat',
  cheat: 'rules:cheat',
  'prep:stories': 'gm:stories',
  'prep:classes': 'gm:classes',
  'prep:tables': 'gm:tables',
  stories: 'gm:stories',
  'unique-classes': 'gm:classes',
  tables: 'gm:tables',
  'roll-tables': 'gm:tables',
  'shop-stock': 'shop',
  party: 'roster',
  'status:party': 'roster',
  hunters: 'roster',
};

/** Legacy multi-segment hash paths mapped to canonical place ids (e.g. Prep and House rules when they lived inside GM Table). */
const HASH_ALIASES: Readonly<Record<string, string>> = {
  'gm/live': 'gm',
  'gm/prep': 'prep',
  'gm/prep/stories': 'gm:stories',
  'gm/prep/classes': 'gm:classes',
  'gm/prep/tables': 'gm:tables',
  'gm/stories': 'gm:stories',
  'gm/classes': 'gm:classes',
  'gm/tables': 'gm:tables',
  'gm/rules': 'house-rules',
  'gm/prep/rules': 'house-rules',
  'gm/cheat': 'rules:cheat',
  'gm/prep/cheat': 'rules:cheat',
  'status/gear/skills': 'status:skills',
};

/**
 * Legacy `app.setTab(view, tab)` calls that redirect to a place after a tab becomes its own view.
 * `setTab('gm', 'prep')` and `setTab('gm', 'live')` keep working as aliases now that Prep is its own view.
 */
export const TAB_ALIASES: Readonly<Record<string, string>> = {
  'gm:live': 'gm',
  'gm:prep': 'prep',
};

const BY_ID: ReadonlyMap<string, PlaceRow> = new Map(PLACES.map(p => [p.id, p]));
const VIEW_ID_SET: ReadonlySet<string> = new Set<string>(VIEW_IDS);

/** Tabs declared for each view, in registry order, cached once from `PLACES`. */
const TABS_BY_VIEW: ReadonlyMap<ViewId, readonly { readonly id: string; readonly label: string }[]> = (() => {
  const m = new Map<ViewId, { id: string; label: string }[]>();
  for (const p of PLACES) {
    if (!p.isTab || !p.target.tab) continue;
    let list = m.get(p.target.view);
    if (!list) {
      list = [];
      m.set(p.target.view, list);
    }
    list.push({ id: p.target.tab, label: p.label });
  }
  return m;
})();

const matchesWho = (who: PlaceWho, role: Role): boolean => who === 'both' || who === role;

/** Looks up a place by canonical id or alias, or null when unknown. */
export function placeById(id: string): PlaceRow | null {
  const direct = BY_ID.get(id);
  if (direct) return direct;
  const alias = Object.prototype.hasOwnProperty.call(PLACE_ALIASES, id) ? PLACE_ALIASES[id] : undefined;
  return alias ? BY_ID.get(alias) ?? null : null;
}

/** The canonical display label for a place id or view id (role-aware for Shop / Shop stock). */
export function placeLabel(id: string, role: Role = 'player'): string {
  const p = placeById(id);
  if (!p) return id;
  return role === 'gm' && p.gmLabel ? p.gmLabel : p.label;
}

/** The monochrome nav glyph for a place id (guarded with `\uFE0E`), or `'◆'` when absent. */
export function placeIcon(id: string): string {
  const p = placeById(id);
  return navGlyph(p?.icon ?? '◆');
}

/** Declared sub-tabs (`{ id, label }`) for view `viewId`, in display order. */
export function tabsOfView(viewId: ViewId): readonly { readonly id: string; readonly label: string }[] {
  return TABS_BY_VIEW.get(viewId) ?? [];
}

/** Canonical place id for a redirected `setTab(view, tab)` call, or null when the tab stays on `view`. */
export function tabAliasOf(view: string, tab: string): string | null {
  const key = `${view}:${tab}`;
  return Object.prototype.hasOwnProperty.call(TAB_ALIASES, key) ? TAB_ALIASES[key] ?? null : null;
}

/** Formats a target into a `#/view[/tab][/part]` URL hash. */
export function addressOf(target: { readonly view: string; readonly tab?: string; readonly part?: string }): string {
  const segs: string[] = [target.view];
  if (target.tab) segs.push(target.tab);
  if (target.part) segs.push(target.part);
  return '#/' + segs.join('/');
}

/** Resolves a place id or alias to its target (plus any role-specific shell action and optional part override). */
export function resolvePlace(id: string, role: Role = 'player', partOverride?: string): ResolvedPlace | null {
  const p = placeById(id);
  if (!p) return null;
  if (p.action && !partOverride) {
    return { ...p.target, action: p.action };
  }
  if (role === 'gm' && p.gmAction && !partOverride) {
    return { ...p.target, action: p.gmAction };
  }
  if (partOverride) {
    return {
      view: p.target.view,
      ...(p.target.tab ? { tab: p.target.tab } : {}),
      part: partOverride,
    };
  }
  return p.target;
}

/** Result of parsing a `#/` URL hash. */
export type ParsedHash = {
  readonly view: string;
  readonly tab: string | null;
  readonly part: string | null;
  /** True when the hash matched an alias and should be normalized via `history.replaceState`. */
  readonly aliased: boolean;
};

const SEG_RE = /^[\w-]+$/;

/**
 * Parses a URL hash of the form `#/view`, `#/view/tab`, `#/view/part`, or `#/view/tab/part`.
 * Returns null for empty hashes or any hash not starting with `#/` (such as invite links or `#pack=`).
 * Old single-segment aliases (`#/device`, `#/data`) and legacy paths (`#/gm/prep/rules`) resolve with `aliased: true`.
 */
export function parseHash(hash: string): ParsedHash | null {
  if (!hash.startsWith('#/')) return null;
  const raw = hash.slice(2).split('/').filter(Boolean);
  if (raw.length === 0 || !raw.every(seg => SEG_RE.test(seg))) return null;

  const joined = raw.join('/');
  if (Object.prototype.hasOwnProperty.call(HASH_ALIASES, joined)) {
    const p = placeById(HASH_ALIASES[joined]!);
    if (p) {
      return { view: p.target.view, tab: p.target.tab ?? null, part: p.target.part ?? null, aliased: true };
    }
  }

  const head = raw[0]!;
  if (raw.length === 1 && Object.prototype.hasOwnProperty.call(PLACE_ALIASES, head)) {
    const p = placeById(PLACE_ALIASES[head]!);
    if (p) {
      return { view: p.target.view, tab: p.target.tab ?? null, part: p.target.part ?? null, aliased: true };
    }
  }
  if (raw.length === 1 && !VIEW_ID_SET.has(head)) {
    const p = placeById(head);
    if (p) {
      return { view: p.target.view, tab: p.target.tab ?? null, part: p.target.part ?? null, aliased: true };
    }
  }

  const tabs = VIEW_ID_SET.has(head) ? tabsOfView(head as ViewId) : [];
  if (raw.length === 1) {
    return { view: head, tab: null, part: null, aliased: false };
  }
  const seg1 = raw[1]!;
  const seg2 = raw[2] ?? null;
  if (tabs.length > 0) {
    if (tabs.some(t => t.id === seg1)) {
      return { view: head, tab: seg1, part: seg2, aliased: false };
    }
    // Second segment is not a declared tab: treat as an in-view part if a place matches, else ignore gracefully so old links still land.
    const partPlace = PLACES.find(p => p.target.view === head && p.target.part === seg1);
    if (partPlace) {
      return { view: head, tab: partPlace.target.tab ?? null, part: seg1, aliased: false };
    }
    return { view: head, tab: null, part: null, aliased: false };
  }
  return { view: head, tab: null, part: seg1, aliased: false };
}

/** Phone bottom-bar places for `role`, in display order. */
export function barPlaces(role: Role): readonly PlaceRow[] {
  return PLACES.filter(p => p.shows.includes('bar') && matchesWho(p.barWho ?? p.who, role));
}

/** Whether bottom-bar place `p` should show as active when view `current` is shown. */
export function barCovers(p: PlaceRow, current: string | null): boolean {
  if (!current) return false;
  if (p.barCovers) return (p.barCovers as readonly string[]).includes(current);
  return p.target.view === current;
}

/** Desktop workspace sub-bar item derived from `PLACES`. */
export type DeskSubItem = {
  readonly id: ViewId;
  readonly label: string;
};

/** Desktop workspace definition derived from `PLACES`. */
export type DeskWorkspace = {
  readonly id: string;
  readonly view: ViewId;
  readonly target: PlaceTarget;
  readonly label: string;
  readonly icon: string;
  readonly covers: readonly ViewId[];
  readonly sub?: readonly DeskSubItem[];
};

const DESK_GM_SPEC: readonly { readonly id: string; readonly covers: readonly ViewId[]; readonly sub?: readonly ViewId[] }[] = [
  { id: 'gm', covers: ['gm'] },
  { id: 'combat', covers: ['combat'] },
  { id: 'quests', covers: ['quests', 'gates'] },
  { id: 'prep', covers: ['prep', 'workshop', 'house-rules', 'bestiary'], sub: ['prep', 'workshop', 'house-rules', 'bestiary'] },
  { id: 'status', covers: ['status'] },
];

const DESK_PLAYER_SPEC: readonly { readonly id: string; readonly labelGroup?: PlaceGroup; readonly iconPlace?: ViewId; readonly covers: readonly ViewId[]; readonly sub?: readonly ViewId[] }[] = [
  { id: 'status', covers: ['status'] },
  { id: 'combat', covers: ['combat'] },
  { id: 'quests', covers: ['quests', 'gates'] },
  { id: 'rules', labelGroup: 'reference', iconPlace: 'rules', covers: ['rules', 'bestiary', 'keystones', 'shadows'], sub: ['rules', 'bestiary', 'keystones', 'shadows'] },
  { id: 'shop', covers: ['status'] },
];

const deskSubItems = (ids: readonly ViewId[], role: Role): readonly DeskSubItem[] =>
  ids.map(id => {
    const p = placeById(id);
    return { id, label: p?.subLabel ?? placeLabel(id, role) };
  });

/** Desktop top-bar workspaces for `role`, drawing labels, targets, and glyphs from `PLACES` and `MORE_GROUPS`. */
export function deskWorkspaces(role: Role): readonly DeskWorkspace[] {
  if (role === 'gm') {
    return DESK_GM_SPEC.map(s => {
      const target = placeById(s.id)?.target ?? { view: s.covers[0]! };
      return {
        id: s.id,
        view: target.view,
        target,
        label: placeLabel(s.id, role),
        icon: placeIcon(s.id),
        covers: s.covers,
        ...(s.sub ? { sub: deskSubItems(s.sub, role) } : {}),
      };
    });
  }
  return DESK_PLAYER_SPEC.map(s => {
    const target = placeById(s.id)?.target ?? { view: s.covers[0]! };
    return {
      id: s.id,
      view: target.view,
      target,
      label: s.labelGroup ? (MORE_GROUPS.find(g => g.id === s.labelGroup)?.label ?? placeLabel(s.id, role)) : placeLabel(s.id, role),
      icon: placeIcon(s.iconPlace ?? s.id),
      covers: s.covers,
      ...(s.sub ? { sub: deskSubItems(s.sub, role) } : {}),
    };
  });
}

/** Whether desktop workspace `w` in `ws` is active for `(currentView, currentPart)` (a part-specific workspace wins over a view-wide one). */
export function deskWorkspaceActive(
  ws: readonly DeskWorkspace[],
  w: DeskWorkspace,
  currentView: string | null,
  currentPart: string | null,
): boolean {
  if (!currentView) return false;
  const partMatch = ws.find(x => x.target.part && x.target.view === currentView && x.target.part === currentPart);
  if (partMatch) return partMatch.id === w.id;
  if (w.target.part) return false;
  return (w.covers as readonly string[]).includes(currentView);
}

/** More menu groups and their place items for `role` and viewport (`desktop`). On desktop, places already in the top bar, its sub-bar, or the header drawer are omitted. */
export function moreGroupsFor(role: Role, desktop: boolean): readonly { readonly id: PlaceGroup; readonly title: string; readonly places: readonly PlaceRow[] }[] {
  const deskPinned = desktop
    ? new Set<string>([
        ...deskWorkspaces(role).flatMap(w => [w.id, ...(w.sub ? w.sub.map(s => s.id) : [])]),
        ...Object.keys(drawerPlaces()),
      ])
    : null;
  const byGroup = new Map<PlaceGroup, PlaceRow[]>();
  for (const p of PLACES) {
    if (!p.shows.includes('more')) continue;
    if (!matchesWho(p.moreWho ?? p.who, role)) continue;
    const on = p.moreOn ?? 'both';
    if (on === 'desk' && !desktop) continue;
    if (on === 'phone' && desktop) continue;
    if (deskPinned && (deskPinned.has(p.id) || (p.isView && deskPinned.has(p.target.view)))) continue;
    const grp = role === 'gm' && p.gmGroup !== undefined ? p.gmGroup : p.group;
    if (!grp) continue;
    let list = byGroup.get(grp);
    if (!list) {
      list = [];
      byGroup.set(grp, list);
    }
    list.push(p);
  }
  const out: { id: PlaceGroup; title: string; places: PlaceRow[] }[] = [];
  for (const g of MORE_GROUPS) {
    const list = byGroup.get(g.id);
    if (list && list.length > 0) out.push({ id: g.id, title: g.label, places: list });
  }
  return out;
}

/** Desktop companion drawer places (`journal`, `dice`, `rules`) and their full-screen link labels. */
export function drawerPlaces(): Readonly<Record<string, { readonly route: ViewId; readonly label: string }>> {
  const out: Record<string, { route: ViewId; label: string }> = {};
  for (const p of PLACES) {
    if (p.isView && p.drawer) {
      out[p.target.view] = { route: p.target.view, label: p.drawer.fullLabel };
    }
  }
  return out;
}
