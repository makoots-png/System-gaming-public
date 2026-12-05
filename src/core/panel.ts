// panel.ts: a view's main part or a panel on the page (audit SMX-sync-10, SMX-views-9), one table. Each draw of its view
// asks the part's `when` once; that answer and where the part is say whether it shows and which of its calls run. A part
// is mounted once, the first time it shows, and updated each draw it shows after. A `when` or a call that throws is a
// bug: the part fails, shows "This section failed to load" and runs nothing more until a reload. A part whose `when`
// threw before it ever showed is never mounted. src/app.js keeps each part's place and moves it only by `panelDrawn`.

/** Where a part is: `asked` until it first shows, `live` once mounted, `failed` once its `when` or a call threw. */
export type PanelState = 'asked' | 'live' | 'failed';
export const PANEL_STATES = ['asked', 'live', 'failed'] as const satisfies readonly PanelState[];
/** What the part's `when` answered this draw: show it, hide it, or it threw. */
export type PanelSaid = 'yes' | 'no' | 'threw';
export const PANEL_SAID = ['yes', 'no', 'threw'] as const satisfies readonly PanelSaid[];
/** A call of the part's own code. */
export type PanelCall = 'mount' | 'update';
/** One draw: whether the part is on the page, the calls it runs in order, and where it is once they all return. */
export type PanelDraw = { readonly shown: boolean; readonly runs: readonly PanelCall[]; readonly to: PanelState };

const hidden = (to: PanelState): PanelDraw => ({ shown: false, runs: [], to });
const FAILED: PanelDraw = { shown: true, runs: [], to: 'failed' };
/** Each place against each answer of `when`. A failed part shows failed while its `when` does not say no. */
const TABLE: { readonly [A in PanelState]: { readonly [S in PanelSaid]: PanelDraw } } = {
  asked: { yes: { shown: true, runs: ['mount', 'update'], to: 'live' }, no: hidden('asked'), threw: FAILED },
  live: { yes: { shown: true, runs: ['update'], to: 'live' }, no: hidden('live'), threw: FAILED },
  failed: { yes: FAILED, no: hidden('failed'), threw: FAILED },
};

/** The draw of a part at `at` whose `when` answered `said`. */
export const panelDraw = (at: PanelState, said: PanelSaid): PanelDraw => TABLE[at][said];

/**
 * Where a part at `at` is after a draw whose `when` answered `said`: `ran` makes each call in order and answers false
 * when it threw; the first that throws fails the part and no call after it runs.
 */
export function panelDrawn(at: PanelState, said: PanelSaid, ran: (call: PanelCall) => boolean): PanelState {
  const d = TABLE[at][said];
  return d.runs.every(ran) ? d.to : 'failed';
}

/** A desktop column plan for a view's panels: full-width ids above the columns, and each column's ordered ids. */
export type PanelPlan = {
  readonly top?: readonly string[];
  readonly cols: readonly (readonly string[])[];
};

/** A view's panel plans across desktop breakpoints (1100 to 1499, and 1500+ when `wide` is given). */
export type PanelPlans = {
  readonly top?: readonly string[];
  readonly desktop: readonly (readonly string[])[];
  readonly wide?: readonly (readonly string[])[];
};

/** The shown panel ids packed into a full-width top list and ordered column lists. */
export type PackedPanels = {
  readonly top: readonly string[];
  readonly cols: readonly (readonly string[])[];
};

/** The column plan in force for `plans` at the current layout, or null below desktop (single stack). */
export function panelPlanFor(
  plans: PanelPlans | undefined,
  layout: { readonly desktop: boolean; readonly wide: boolean },
): PanelPlan | null {
  if (!plans || !layout.desktop) return null;
  const cols = layout.wide && plans.wide ? plans.wide : plans.desktop;
  return plans.top ? { top: plans.top, cols } : { cols };
}

/**
 * Packs the shown panel `ids` into `plan`'s full-width top list and column lists. Each id present in `ids` appears once;
 * ids absent from `ids` are omitted; any shown id missing from `plan` is appended to the last column (or `top` if no
 * columns are planned) in its input order so nothing is ever dropped.
 */
export function packPanels(ids: readonly string[], plan: PanelPlan): PackedPanels {
  const present = new Set(ids);
  const placed = new Set<string>();
  const take = (list: readonly string[] | undefined): string[] => {
    const out: string[] = [];
    for (const id of list ?? []) {
      if (present.has(id) && !placed.has(id)) {
        placed.add(id);
        out.push(id);
      }
    }
    return out;
  };
  const top = take(plan.top);
  const cols = plan.cols.map(col => take(col));
  for (const id of ids) {
    if (!placed.has(id)) {
      placed.add(id);
      if (cols.length > 0) cols[cols.length - 1]!.push(id);
      else top.push(id);
    }
  }
  return { top, cols };
}
