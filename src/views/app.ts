// The app object `src/app.js` builds and hands to each module's `register(app)`. A view names it in one JSDoc line,
// `/** @param {import('./app.ts').App} app */`, and tsconfig.views.json checks the view's calls against it.
// It lives with the views, not next to `AppApi` in core: it holds the store and the windows (views/ui.js), which core
// may not import. src/edge/sync.ts is registered like a view but takes `SyncHost`, the part of this type it uses, so
// the edge imports nothing from the views.

import type { AppApi } from '../core/api.ts';
import type { FindProvider } from '../core/find.ts';
import type { PanelPlans } from '../core/panel.ts';
import type { Rules } from '../core/rules.ts';
import type { Seat } from '../core/role.ts';
import type { RULES } from '../edge/rules.ts';
import type * as Sprites from '../edge/sprites.ts';
import type { Bus } from '../edge/bus.ts';
import type { store } from '../edge/store.ts';
import type * as Ui from './ui.js';

/** A sub-tab inside a view (for example Status's Live, Gear and Build tabs). */
export type ViewTab = { id: string; label: string };
/** A screen: one entry in the nav. `mount` runs once with the view's element, `update` after each change while shown. */
export type ViewDef = {
  id: string; label: string; icon?: string; order?: number; gmOnly?: boolean; when?: () => boolean;
  /** Optional desktop column plan for this view's panels (applied by the shell at 1100+ and 1500+). */
  panels?: PanelPlans;
  /** Optional sub-tabs for this view. When set, `App.tab(id)` defaults to the first tab's id. */
  tabs?: readonly ViewTab[];
  /** Optional per-tab desktop column plans (applied by the shell at 1100+ and 1500+ for the active sub-tab). */
  tabPanels?: Readonly<Record<string, PanelPlans>>;
  /** Optional handler called by the shell after the view is shown and drawn when a route or `app.open` names an in-view `part`. */
  openPart?(part: string, el: HTMLElement): void;
  mount?(el: HTMLElement): void; update?(el: HTMLElement): void;
};
/** A panel under a view's main part. */
export type PanelDef = {
  id: string; view: string; title?: string; order?: number; gmOnly?: boolean; when?: () => boolean;
  /** Optional sub-tab id of its view. Omitted: shown on every tab of the view (for example a pinned fight banner). */
  tab?: string;
  mount?(el: HTMLElement): void; update?(el: HTMLElement): void;
};
/** What a view or a panel gets for each field it leaves out: listed at order 50, for everyone, always shown. */
export const VIEW_DEFAULTS = { order: 50, gmOnly: false, when: (): boolean => true, icon: '◆' } satisfies Partial<ViewDef>;
export const PANEL_DEFAULTS = { order: 50, gmOnly: false, when: (): boolean => true } satisfies Partial<PanelDef>;

/** A keyboard shortcut. `view`: only while that view is shown. */
export type KeyDef = {
  key: string; label: string; group?: string; view?: string; gmOnly?: boolean; when?: () => boolean;
  run(e: KeyboardEvent): void;
};

/** A tool pane hosted inside the desktop companion drawer (`#desk-drawer`). */
export type DrawerTabId = 'journal' | 'dice' | 'rules';
export type DrawerPaneDef = {
  mount(el: HTMLElement): void;
  update?(el: HTMLElement): void;
  focus?(el: HTMLElement): void;
};

export type App = Bus & {
  store: typeof store;
  rules(): Rules;
  RULES: typeof RULES;
  sprites: typeof Sprites;
  ui: typeof Ui;
  /** What each module registered (`MODULES` in app.js). A read of a name no module registered throws (src/edge/api-table.ts). */
  api: AppApi;
  registerView(v: ViewDef): void;
  registerPanel(p: PanelDef): void;
  /** The active sub-tab id for view `view`, or null when `view` declares no sub-tabs. */
  tab(view: string): string | null;
  /** Switches view `view` to sub-tab `tabId` (when declared on that view) and redraws synchronously if `view` is shown. */
  setTab(view: string, tabId: string): void;
  /** Updates the active in-view `part` and URL address for `view` (when shown) and refreshes nav active states without pushing history. */
  setPart(view: string, part: string | null): void;
  /** Opens a registered place by id or alias (`src/core/places.ts`), navigating to `#/view[/tab][/part]` (or running its role action). */
  open(placeId: string, opts?: { readonly part?: string }): void;
  /** Goes to a view: a tap on a tab, a link, a flow that ends on another screen. Never a redraw: a tab tapped before its `hashchange` would be undone. */
  go(id: string): void;
  /** Draws the shown view, its panels and the header again in the next frame, for a change outside the save (a room doc, a view's own memory). */
  redraw(): void;
  /** Whether this phone is the GM: in a room its seat, alone what it chose (`roleOf` in src/core/role.ts). For GM tools. */
  isGM(): boolean;
  /** Where this phone sits: alone, the room's GM or a player in it (`seatOf` in src/core/role.ts). For anything that depends on a room. */
  seat(): Seat;
  layout: { desktop(): boolean; wide(): boolean };
  drawer: {
    register(tab: DrawerTabId, def: DrawerPaneDef): void;
    open(tab: DrawerTabId): void;
    toggle(tab: DrawerTabId): void;
    close(restoreFocus?: boolean): void;
    active(): DrawerTabId | null;
  };
  keys: { add(def: KeyDef): () => void; list(): { key: string; label: string; group: string }[] };
  /** Global Find service (`src/views/find.js`): modules register `provide({ id, who, rows() })`, built fresh when More opens. */
  find: {
    provide(provider: FindProvider): void;
    open(opts?: { readonly focus?: boolean }): void;
  };
  /** The build id, set by src/edge/sync.ts. */
  build?: string;
};
