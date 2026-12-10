// ledger.js: The Ledger (first mission, revision 8 + 45 s threat-page timer and 1 s press-and-hold) GM controls and player panel.
// Extends the existing room doc (`DOCS.ledger`), sealed events (`ledgerForm`, `ledgerStance`),
// class offer (`openClassOffer`), and title system (`giveTitle`). Sole save writer: `src/core/ledger.ts`.
import { stepTime } from '../core/day.ts';
import { WORLD_PRIMER } from '../core/first-run.ts';
import { HOLD_IDLE, holdProgress, holdStep } from '../core/hold.ts';
import { putItem } from '../core/hunter/inventory.ts';
import { capDisplayLevel } from '../core/hunter/progress.ts';
import { fitted } from '../core/hunter/sheet.ts';
import {
  LEDGER_PAGE_META,
  LEDGER_WORDS,
  WORLD_PRIMER_SUMMARY,
  choiceTimeReadout,
  choiceTimeoutLine,
  clueSvgFor,
  gmHoldCueLine,
  holdCueLine,
  inkHoldsLine,
  invoiceLines,
  outcomeSummaryLine,
  pendingResultsLine,
  pierVeteranLine,
  sevenGlyphsSvg,
  stallLineFor,
  stoneMarkText,
  timeoutReceiptLine,
  wipeOutcomeLine,
} from '../core/ledger-copy.ts';
import {
  CANNERY_FLAG_LABELS,
  LEDGER_HOOK_IDS,
  LEDGER_HOOK_WORDS,
  STRIP_WORDS,
  hooksCheckedLine,
  hooksKept,
  ledgerHooksOf,
  parseHooksMemory,
  session1Strip,
  stripFightStateOf,
  stripHeaderSummary,
} from '../core/ledger-strip.ts';
import {
  LEDGER_CHOICE_MS,
  LEDGER_HOLD_MS,
  LEDGER_VETERAN_PAGES,
  LEDGER_WARN_MS,
  ledgerChoiceDueMs,
  ledgerChoiceLeftMs,
  ledgerChoiceStage,
} from '../core/ledger-types.ts';
import {
  formFiled,
  isLedgerSoloPlayer,
  ledgerDefiance,
  ledgerEnd,
  ledgerGrantPierTitle,
  ledgerLeaveDark,
  ledgerNextPage,
  ledgerOpenOfferFor,
  ledgerRecordStance,
  ledgerRuleReading,
  ledgerSeatsOf,
  ledgerShowSevenNames,
  ledgerStall,
  ledgerTimeout,
  ledgerUndo,
  ledgerWalkaway,
  ledgerWipe,
  partyEndingOf,
  recordForm14B,
  sealHall,
  setCanneryFlag,
  startLedger,
} from '../core/ledger.ts';
import {
  LEDGER_LOAD_WORDS,
  ledgerBeforeStagedFight,
  ledgerFightPartyKeys,
  ledgerLoad,
  ledgerNpcCount,
  ledgerStagedFights,
} from '../core/ledger-load.ts';
import { oneOf } from '../core/one-of.ts';
import { atHunter, isRefused } from '../core/save-step.ts';
import { clearedStarterGate, legacyStarterGateState, starterGate } from '../core/starter.ts';

/** @param {import('./app.ts').App} app */
export function register(app) {
  const { store, ui } = app;
  const { esc } = ui;
  const A = () => app.api;
  const S = () => store.get();

  const hooksMemory = store.device('ledger-hooks');

  // Page-only display memory and gesture/timer handles (registered in tests/lint.test.ts):
  // - inkPage/inkNotice: temporary touch-clause line ("The ink holds...") on the current invoice, never persisted.
  // - gmMethod: GM's current reading method toggle ('known' | 'other') on the active veteran page.
  // - localDone: immediate player completion state (chosen or timed out at 0:00) before the next room poll.
  // - hold: active press-and-hold machine state (`src/core/hold.ts`), its button/root, hold timer, fill rAF id, and starting player page signature.
  // - lastStep: strip rail step last centered on screen so unchanged redraws do not re-scroll.
  // - primerOpen: whether the GM's Read aloud: World primer disclosure is open in this tab.
  // - viewHandles: mounted player/GM boxes and header summary node, last rendered markup, deferred-rebuild flags (skip innerHTML rebuild mid-hold), deadline timer, countdown tick timer, and short-press cue highlight expiry.
  let inkPage = '';
  let inkNotice = '';
  let gmMethod = /** @type {'known' | 'other'} */ ('known');
  let localDone = /** @type {{ sig: string; kind: 'chosen' | 'timeout' } | null} */ (null);
  let hold = /** @type {{ state: import('../core/hold.ts').HoldState; btn: HTMLButtonElement | null; root: HTMLElement | null; timer: ReturnType<typeof setTimeout> | null; raf: number; pageSig: string }} */ ({
    state: HOLD_IDLE,
    btn: null,
    root: null,
    timer: null,
    raf: 0,
    pageSig: '',
  });
  let lastStep = '';
  let primerOpen = false;
  let viewHandles = /** @type {{ playerEl: HTMLElement | null; gmBox: HTMLElement | null; gmSum: HTMLElement | null; playerHtml: string; gmHtml: string; playerDeferred: boolean; gmDeferred: boolean; deadlineTimer: ReturnType<typeof setTimeout> | null; tickTimer: ReturnType<typeof setInterval> | null; cueHotUntil: number }} */ ({
    playerEl: null,
    gmBox: null,
    gmSum: null,
    playerHtml: '',
    gmHtml: '',
    playerDeferred: false,
    gmDeferred: false,
    deadlineTimer: null,
    tickTimer: null,
    cueHotUntil: 0,
  });

  ui.css('ledger', `
.ldg-box{display:flex;flex-direction:column;gap:10px}
.ldg-banner{border:1px solid var(--danger,#ff5d73);background:rgba(90,14,24,.45);color:#ffd6dc;padding:8px 10px;font-family:var(--font-mono);font-size:12px;letter-spacing:.08em;text-transform:uppercase}
.ldg-card{border:1px solid var(--line);background:rgba(10,26,46,.55);padding:12px;display:flex;flex-direction:column;gap:8px}
.ldg-iso{border:1px solid rgba(255,255,255,.22);background:#07090d;color:#edf2f7;padding:14px;display:flex;flex-direction:column;gap:10px}
.ldg-iso-tag{font-family:var(--font-mono);font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:#9fb6c9}
.ldg-death{margin:0;color:var(--ice);font-size:14px;line-height:1.45}
.ldg-stake{margin:0;color:var(--cyan);font-size:13px;font-weight:600}
.ldg-poem{margin:0;padding:10px 12px;border-left:2px solid var(--cyan);background:rgba(5,12,24,.7);font-size:14px;line-height:1.5;color:var(--ice)}
.ldg-poem p{margin:0}
.ldg-svg{width:100%;max-width:340px;height:auto;display:block;border:1px solid var(--line);background:#07111f;padding:6px}
.ldg-timer{display:flex;flex-direction:column;gap:6px;padding:8px 10px;border:1px solid rgba(255,255,255,.16);background:rgba(14,20,30,.75)}
.ldg-timer-head{display:flex;align-items:center;justify-content:space-between;gap:8px;font-family:var(--font-mono);font-size:13px;letter-spacing:.06em;color:#edf2f7}
.ldg-timer-track{width:100%;height:7px;background:rgba(255,255,255,.12);overflow:hidden}
.ldg-timer-bar{width:100%;height:100%;transform-origin:left center;transform:scaleX(1);background:#edf2f7}
.ldg-timer[data-ldg-stage="warn"]{border-color:rgba(245,196,81,.55)}
.ldg-timer[data-ldg-stage="warn"] .ldg-timer-head{color:#ffe29a}
.ldg-timer[data-ldg-stage="warn"] .ldg-timer-bar{background:#f5c451}
.ldg-timer[data-ldg-stage="crit"]{border-color:rgba(255,93,115,.7)}
.ldg-timer[data-ldg-stage="crit"] .ldg-timer-head{color:#ffb3be}
.ldg-timer[data-ldg-stage="crit"] .ldg-timer-bar{background:#ff5d73}
.ldg-timer-note{margin:0;font-size:12px;color:#b8c7d9}
.ldg-gm-timer{font-family:var(--font-mono);font-size:13px;letter-spacing:.06em;color:var(--ice);font-weight:600}
.ldg-inv{display:flex;flex-direction:column;gap:6px;margin:0;padding:0;list-style:none}
.ldg-inv li{font-size:14px;line-height:1.45}
.ldg-bluff-btn{text-align:left;border:1px dashed rgba(255,138,150,.55);background:rgba(50,12,18,.35);color:#ffd6dc;padding:8px 10px;font-size:14px;cursor:pointer}
.ldg-ink{margin:0;font-family:var(--font-mono);font-size:12px;color:#ffd6dc}
.ldg-stall{margin:0;padding:8px 10px;border-left:2px solid var(--gold,#f5c451);background:rgba(245,196,81,.08);color:#ffe9b0;font-size:13px}
.ldg-cold{margin:0;padding:8px 10px;border:1px solid rgba(255,255,255,.18);background:rgba(12,16,24,.75);color:#dbe7f3;font-size:13px}
.ldg-timeout{margin:0;padding:8px 10px;border:1px solid rgba(255,93,115,.55);background:rgba(90,14,24,.38);color:#ffd6dc;font-size:13px}
.ldg-pending{margin:0;font-family:var(--font-mono);font-size:12px;color:#9fb6c9}
.ldg-hold-cue{margin:0;font-family:var(--font-mono);font-size:12px;color:#9fb6c9}
.ldg-hold-cue.is-hot{color:#ffffff;font-weight:600}
.ldg-acts{display:flex;gap:8px;flex-wrap:wrap}
.ldg-acts button{flex:1 1 120px}
.ldg-hold-btn{position:relative;overflow:hidden;isolation:isolate;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;touch-action:manipulation}
.ldg-hold-fill{position:absolute;inset:0;transform-origin:left center;transform:scaleX(0);pointer-events:none;z-index:0}
.ldg-hold-sign .ldg-hold-fill{background:linear-gradient(180deg,rgba(145,244,255,.88) 0%,rgba(77,216,255,.38) 18%,rgba(77,216,255,.38) 82%,rgba(145,244,255,.88) 100%);box-shadow:inset 0 2px 0 rgba(190,250,255,.95),inset 0 -2px 0 rgba(190,250,255,.95)}
.ldg-hold-refuse .ldg-hold-fill{background:linear-gradient(180deg,rgba(255,165,175,.8) 0%,rgba(176,56,70,.42) 18%,rgba(122,68,74,.42) 82%,rgba(255,165,175,.8) 100%);box-shadow:inset 0 2px 0 rgba(255,180,190,.92),inset 0 -2px 0 rgba(255,180,190,.92)}
.ldg-hold-btn.is-holding.ldg-hold-sign{border-color:#7be8ff;box-shadow:inset 0 2px 0 rgba(190,250,255,.9),inset 0 -2px 0 rgba(190,250,255,.9)}
.ldg-hold-btn.is-holding.ldg-hold-refuse{border-color:#ff8a96;box-shadow:inset 0 2px 0 rgba(255,180,190,.88),inset 0 -2px 0 rgba(255,180,190,.88)}
.ldg-hold-label{position:relative;z-index:1;pointer-events:none}
.ldg-stone{border:1px solid var(--line-bright);background:rgba(14,22,34,.75);padding:10px;display:flex;flex-direction:column;gap:4px}
.ldg-stone-row{font-family:var(--font-mono);font-size:13px;color:var(--ice)}
.ldg-verdict{border:1px solid rgba(255,255,255,.2);background:#07090d;color:#edf2f7;padding:14px;display:flex;flex-direction:column;gap:10px}
.ldg-verdict.good{border-color:rgba(77,216,255,.45)}
.ldg-verdict.bad{border-color:rgba(255,93,115,.5)}
.ldg-speech{margin:0;font-size:15px;line-height:1.5;color:#ffffff}
.ldg-pier-row{border:1px solid var(--line);background:rgba(10,26,46,.55);padding:10px;display:flex;flex-direction:column;gap:4px}
.ldg-pier-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-weight:600}
.ldg-tag{font-family:var(--font-mono);font-size:11px;letter-spacing:.08em;text-transform:uppercase;border:1px solid var(--line);padding:1px 6px;color:var(--cyan-dim)}
.ldg-tag.ret{border-color:rgba(77,216,255,.5);color:var(--cyan)}
.ldg-tag.dead{border-color:rgba(255,93,115,.45);color:#ff9ba8}
.ldg-seven{border:1px solid rgba(255,255,255,.3);background:#05070b;color:#edf2f7;padding:14px;display:flex;flex-direction:column;gap:8px}
.ldg-seven-svg{width:100%;max-width:320px;height:auto;display:block}
.ldg-gm-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.ldg-gm-row button{min-height:var(--control-h,44px)}
.ldg-trail{margin-left:auto}
.ldg-gm-chk{display:flex;align-items:center;gap:8px;min-height:var(--control-h,44px);font-size:13px;cursor:pointer}
.ldg-gm-chk input{width:20px;height:20px;flex:0 0 auto;margin:0}
.ldg-gm-seat{border:1px solid var(--line);background:rgba(10,26,46,.45);padding:8px 10px;display:flex;flex-direction:column;gap:6px}
.ldg-gm-meta{font-size:12px;color:var(--cyan-dim);margin:0}
.ldg-undo{font-size:12px;opacity:.85}
.ldg-strip{display:flex;flex-direction:column;gap:10px}
.ldg-rail{position:relative;list-style:none;margin:0;padding:2px 0;display:flex;flex-wrap:nowrap;gap:6px;overflow-x:auto;scrollbar-width:thin}
.ldg-pill{position:relative;flex:0 0 auto;display:inline-flex;align-items:center;gap:4px;padding:5px 9px;border:1px solid var(--line);background:rgba(10,20,34,.75);color:var(--muted);font-family:var(--font-mono);font-size:12px;line-height:1.2;white-space:nowrap}
.ldg-pill.is-done{border-color:rgba(77,216,255,.35);color:var(--cyan-dim);background:rgba(10,30,48,.55)}
.ldg-pill.is-now{border-color:var(--cyan);background:var(--cyan);color:#04121f;font-weight:700}
.ldg-pill.is-now[data-ldg-stage="warn"]{border-color:#f5c451;background:#f5c451;color:#1b1200}
.ldg-pill.is-now[data-ldg-stage="crit"]{border-color:#ff5d73;background:#ff5d73;color:#1b0206}
#gm-hsum-ledger[data-ldg-stage="warn"]{color:#ffe29a;font-weight:600}
#gm-hsum-ledger[data-ldg-stage="crit"]{color:#ff9ba8;font-weight:600}
.ldg-gm-timer[data-ldg-stage="warn"]{color:#ffe29a}
.ldg-gm-timer[data-ldg-stage="crit"]{color:#ff9ba8}
.ldg-strip-body{display:flex;flex-direction:column;gap:10px}
.ldg-step-area{display:flex;flex-direction:column;gap:10px;min-width:0}
.ldg-step-note{margin:0;font-size:13px;line-height:1.45;color:var(--ice)}
.ldg-note{margin:0;font-size:13px;line-height:1.45;color:var(--cyan-dim)}
.ldg-seat-row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.ldg-seat-chip{font-family:var(--font-mono);font-size:12px;letter-spacing:.06em;text-transform:uppercase;padding:2px 7px;border:1px solid var(--line);color:var(--cyan-dim)}
.ldg-seat-chip[data-ldg-seat-from="room"]{border-color:rgba(77,216,255,.5);color:var(--cyan)}
.ldg-seat-chip[data-ldg-seat-from="phone"]{border-color:rgba(245,196,81,.55);color:#ffe29a}
.ldg-seat-chip[data-ldg-seat-from="none"]{border-color:rgba(255,93,115,.5);color:#ff9ba8}
.ldg-primer{border-top:1px solid var(--border-1);padding:2px 0 0}
.ldg-primer>summary{cursor:pointer;min-height:var(--control-h,44px);display:flex;align-items:center;font-size:13px;font-weight:600;color:var(--cyan)}
.ldg-primer-body{padding:0 0 10px;display:flex;flex-direction:column;gap:8px;font-size:13px;line-height:1.5;color:var(--ice)}
.ldg-primer-body p{margin:0}
.ldg-hooks-wrap{min-width:0}
.ldg-hooks{border-top:1px solid var(--border-1)}
.ldg-hooks-sum{cursor:pointer;min-height:var(--control-h,44px);padding:6px 2px;display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:13px;font-weight:600;color:var(--ice);list-style:none}
.ldg-hooks-sum::-webkit-details-marker{display:none}
.ldg-hooks-cnt{font-family:var(--font-mono);font-size:12px;color:var(--cyan-dim);font-weight:400}
.ldg-hooks-list{display:flex;flex-direction:column;gap:0;padding:0 0 4px}
.ldg-hook{border-bottom:1px solid var(--line-hair);border-left:2px solid transparent;padding:8px 8px 8px 10px;display:flex;flex-direction:column;gap:6px}
.ldg-hook:last-child{border-bottom:0}
.ldg-hook.is-now{border-left-color:var(--cyan);background:var(--surf-2)}
.ldg-hook.is-done{opacity:.72}
.ldg-hook-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-height:var(--control-h,44px);cursor:pointer;font-size:13px;font-weight:600;color:var(--ice)}
.ldg-hook-head input{width:20px;height:20px;flex:0 0 auto;margin:0;accent-color:var(--cyan)}
.ldg-hook-lines{display:flex;flex-direction:column;gap:6px;padding-left:28px;font-size:13px;line-height:1.45;color:var(--cyan-dim)}
.ldg-hook-lines p{margin:0}
.ldg-hook-acts{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding-left:28px}
.ldg-hook-acts button{min-height:var(--ctl-h)}
.ldg-tag.warn{border-color:rgba(245,196,81,.55);color:#ffe29a}
.ldg-tag.done{border-color:rgba(120,230,170,.45);color:var(--green,#6be6a3)}
.ldg-fights-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.ldg-fights{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.ldg-fight-row{border-bottom:1px solid var(--line-hair);border-left:2px solid transparent;padding:8px 8px 8px 10px;display:flex;flex-direction:column;gap:6px}
.ldg-fight-row:last-child{border-bottom:0}
.ldg-fight-row.is-active{border-left-color:var(--cyan);background:var(--surf-2)}
.ldg-fight-row.is-done{opacity:.82}
.ldg-fight-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:14px;color:var(--ice)}
.ldg-ending-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 12px}
@media (min-width:1100px){.ldg-strip-body{display:grid;grid-template-columns:minmax(0,3fr) minmax(0,2fr);gap:14px;align-items:start;max-height:280px;overflow-y:auto;overscroll-behavior:contain;padding-right:4px}.ldg-hooks-list{max-height:210px;overflow-y:auto}}
@media (min-width:1500px){.ldg-strip-body{max-height:320px}.ldg-hooks-list{max-height:250px}}
.co-stamps{display:flex;gap:8px;flex-wrap:wrap;margin:4px 0 6px}
.co-stamp{font-family:var(--font-mono);font-size:12px;letter-spacing:.1em;text-transform:uppercase;padding:3px 8px;border:1px solid #ff8a96;color:#ffd6dc;background:rgba(70,12,20,.45)}
.co-title-stamp{font-family:var(--font-mono);font-size:12px;letter-spacing:.1em;text-transform:uppercase;padding:3px 8px;border:1px solid #cbd8e6;color:#f5f8fc;background:#0a0d12}
.co-title-stamp.tone-red{border-color:#ff5d73;color:#ff9ba8;background:rgba(90,12,24,.55)}
`);

  /** Collects current remote sheets + local hunters (when alone) via shared core rule `ledgerSeatsOf`. */
  function tableSeats() {
    return ledgerSeatsOf(A().sync.remoteSheets(), S().hunters);
  }

  /** Reads and reconciles phone-local GM hooks memory (`store.device('ledger-hooks')`) for `runId`. */
  function readHooksMemory(runId) {
    const parsed = parseHooksMemory(hooksMemory.read());
    const kept = hooksKept(parsed, runId);
    if (kept !== parsed) hooksMemory.write(kept);
    return kept;
  }

  /** Marks Step 1 (`1. Primer`) read on this GM phone so the rail advances to Step 2 (`2. Start`). */
  function markPrimerRead() {
    const runId = S().ledger?.id ?? null;
    const cur = readHooksMemory(runId);
    if (!cur.primerRead) {
      hooksMemory.write({ ...cur, primerRead: true });
      if (viewHandles.gmBox?.isConnected) paintGm(viewHandles.gmBox);
    }
  }

  /** Collects remote hunter sheets keyed by SheetKey for stat-fit pools and pier summaries. */
  function remoteHuntersMap() {
    /** @type {Record<string, import('../core/save.ts').Hunter>} */
    const out = {};
    for (const r of A().sync.remoteSheets()) out[r.key] = r.data;
    return out;
  }

  /** Formats a hunter's current cap value as a plain label ("9", "19", or "none"). */
  function capLabelFor(h) {
    const R = app.rules();
    const cap = h?.capDisplay ?? 'E';
    if (cap === 'none') return 'none';
    const lvl = capDisplayLevel(cap, R);
    return String(lvl ?? capDisplayLevel('E', R) ?? 9);
  }

  /** Builds shared step context for GM Ledger mutations. */
  function gmCtx(s) {
    const { at, today } = stepTime(s, new Date());
    const room = app.seat() === 'gm' ? A().sync.room() : null;
    const remotes = remoteHuntersMap();
    /** @type {Record<string, Partial<import('../core/stats.ts').Stats>>} */
    const remoteStats = {};
    for (const [k, h] of Object.entries(remotes)) remoteStats[k] = h.stats;
    return {
      at,
      today,
      R: app.rules(),
      room,
      stamp: room ? A().sync.stamp() : null,
      remoteStats,
    };
  }

  /** Helper for running a GM Ledger step and flushing outbox when in a room. */
  function gmStep(why, fn, toastMsg) {
    const w = store.apply(why, fn);
    if (!ui.wrote('GM', w)) return false;
    if (app.seat() === 'gm') A().sync.flush();
    if (toastMsg) ui.toast('GM', toastMsg, { kind: 'info' });
    return true;
  }

  /** Computes remaining ms on the player's phone from `choiceLeftMs` and the room doc's server timestamp. */
  function playerChoiceLeftMs(doc) {
    if (!doc || !doc.active || doc.phase !== 'hall' || doc.pageState !== 'verdict' || doc.choiceLeftMs == null) {
      return null;
    }
    const storedAt = Date.parse(A().sync.docAt('ledger') || doc.at);
    if (!Number.isFinite(storedAt)) return Math.max(0, doc.choiceLeftMs);
    const elapsed = Math.max(0, A().sync.serverNow() - storedAt);
    return Math.max(0, doc.choiceLeftMs - elapsed);
  }

  /** Renders one press-and-hold button with a script-painted fill layer. */
  function holdBtnHtml(opts) {
    const extraCls = opts.cls ? ` ${opts.cls}` : '';
    const extraAttrs = opts.attrs ? ` ${opts.attrs}` : '';
    return `<button type="button" class="ldg-hold-btn${extraCls}" data-ldg-hold="${esc(opts.holdId)}"${extraAttrs}><span class="ldg-hold-fill" aria-hidden="true"></span><span class="ldg-hold-label">${esc(opts.label)}</span></button>`;
  }

  // ── Press-and-hold controller (`src/core/hold.ts`) ──

  function paintHoldFill(btn, progress) {
    if (!btn || !btn.isConnected) return;
    const fill = /** @type {HTMLElement | null} */ (btn.querySelector('.ldg-hold-fill'));
    if (fill) fill.style.transform = `scaleX(${progress})`;
    btn.classList.toggle('is-holding', progress > 0);
  }

  function clearHoldTimer() {
    if (hold.timer !== null) {
      clearTimeout(hold.timer);
      hold.timer = null;
    }
    if (hold.raf) {
      cancelAnimationFrame(hold.raf);
      hold.raf = 0;
    }
  }

  function flushDeferredRender(root) {
    if (root && root === viewHandles.playerEl && viewHandles.playerDeferred) {
      viewHandles.playerDeferred = false;
      if (viewHandles.playerEl.isConnected) renderPlayer(viewHandles.playerEl);
    }
    if (root && root === viewHandles.gmBox && viewHandles.gmDeferred) {
      viewHandles.gmDeferred = false;
      if (viewHandles.gmBox.isConnected) paintGm(viewHandles.gmBox);
    }
  }

  function cancelHold(skipFlush = false) {
    const root = hold.root;
    clearHoldTimer();
    if (hold.btn) paintHoldFill(hold.btn, 0);
    hold = {
      state: holdStep(hold.state, { type: 'cancel' }, LEDGER_HOLD_MS).state,
      btn: null,
      root: null,
      timer: null,
      raf: 0,
      pageSig: '',
    };
    if (!skipFlush) flushDeferredRender(root);
  }

  function brightenHoldCue(root) {
    if (!root || !root.isConnected) return;
    const cue = root.querySelector('[data-ldg-hold-cue]');
    if (!cue) return;
    cue.classList.add('is-hot');
    viewHandles.cueHotUntil = Date.now() + 1_200;
    syncCountdownTimer();
  }

  function stepHoldFrame() {
    hold.raf = 0;
    if (hold.state.at !== 'holding' || !hold.btn || !hold.btn.isConnected) return;
    paintHoldFill(hold.btn, holdProgress(hold.state, Date.now(), LEDGER_HOLD_MS));
    if (hold.state.at === 'holding') {
      hold.raf = requestAnimationFrame(stepHoldFrame);
    }
  }

  function armHoldTimer(ms) {
    if (hold.timer !== null) clearTimeout(hold.timer);
    // Named timer #2 (registered in tests/lint.test.ts): press-and-hold completion (`LEDGER_HOLD_MS`).
    hold.timer = setTimeout(onHoldDue, Math.max(1, ms));
  }

  function commitHoldAction(id, expectedPageSig = '') {
    if (id === 'player:sign' || id === 'player:refuse') {
      const doc = A().sync.doc('ledger');
      const h = store.active();
      const myKey = h ? A().sync.myKey(h.id) : null;
      if (!doc || !doc.active || doc.phase !== 'hall' || doc.pageState !== 'verdict' || !h || !myKey) return;
      const docSig = `${doc.id}:${doc.pageId}:${doc.pageState}`;
      if (expectedPageSig && docSig !== expectedPageSig) {
        if (viewHandles.playerEl?.isConnected) renderPlayer(viewHandles.playerEl);
        return;
      }
      const left = playerChoiceLeftMs(doc);
      if (left !== null && left <= 0) {
        if (viewHandles.playerEl?.isConnected) renderPlayer(viewHandles.playerEl);
        return;
      }
      const stance = id === 'player:sign' ? 'sign' : 'refuse';
      const ev = A().sync.event('ledgerStance', {
        by: myKey,
        name: h.name,
        ledgerId: doc.id,
        page: doc.pageId,
        stance,
      });
      if (!ev) return;
      localDone = { sig: docSig, kind: 'chosen' };
      A().sync.post(ev);
      A().sync.flush();
      if (viewHandles.playerEl?.isConnected) renderPlayer(viewHandles.playerEl);
      return;
    }
    if (id === 'gm:walkaway') {
      gmStep('ledger-walkaway', s => ledgerWalkaway(s, gmCtx(s)));
      return;
    }
    if (id.startsWith('gm:sign:')) {
      const key = id.slice('gm:sign:'.length);
      gmStep('ledger-stance', s => ledgerRecordStance(s, { ...gmCtx(s), hunterKey: key, stance: 'sign', via: 'proxy' }));
      return;
    }
    if (id.startsWith('gm:refuse:')) {
      const key = id.slice('gm:refuse:'.length);
      gmStep('ledger-stance', s => ledgerRecordStance(s, { ...gmCtx(s), hunterKey: key, stance: 'refuse', via: 'proxy' }));
      return;
    }
    if (id.startsWith('gm:absent:')) {
      const key = id.slice('gm:absent:'.length);
      gmStep('ledger-stance', s => ledgerRecordStance(s, { ...gmCtx(s), hunterKey: key, stance: 'absent', via: 'proxy' }));
    }
  }

  function onHoldDue() {
    hold.timer = null;
    if (hold.state.at !== 'holding') return;
    if (hold.state.id.startsWith('player:')) {
      const left = playerChoiceLeftMs(A().sync.doc('ledger'));
      if (left !== null && left <= 0) {
        cancelHold();
        tickCountdown();
        return;
      }
    }
    const now = Date.now();
    const res = holdStep(hold.state, { type: 'due', t: now }, LEDGER_HOLD_MS);
    if (res.state.at === 'holding') {
      armHoldTimer(LEDGER_HOLD_MS - (now - res.state.t0));
      return;
    }
    const root = hold.root;
    const btn = hold.btn;
    const pageSig = hold.pageSig;
    clearHoldTimer();
    hold = { state: res.state, btn: null, root: null, timer: null, raf: 0, pageSig: '' };
    if (res.outcome.kind === 'commit') {
      paintHoldFill(btn, 1);
      commitHoldAction(res.outcome.id, pageSig);
    } else {
      paintHoldFill(btn, 0);
    }
    flushDeferredRender(root);
  }

  function startHold(root, btn, pointerId) {
    const id = btn.dataset.ldgHold;
    if (!id || btn.disabled) return;
    const doc = id.startsWith('player:') ? A().sync.doc('ledger') : null;
    if (id.startsWith('player:')) {
      if (!doc || !doc.active || doc.phase !== 'hall' || doc.pageState !== 'verdict') return;
      const left = playerChoiceLeftMs(doc);
      if (left !== null && left <= 0) return;
    }
    const pageSig = doc && doc.active ? `${doc.id}:${doc.pageId}:${doc.pageState}` : '';
    const prev = hold.state;
    const res = holdStep(prev, { type: 'down', id, pointerId, t: Date.now() }, LEDGER_HOLD_MS);
    if (res.state === prev || res.state.at !== 'holding') return;
    if (typeof pointerId === 'number' && btn.setPointerCapture) {
      try {
        btn.setPointerCapture(pointerId);
      } catch { /* synthetic or already-gone pointer has no capture to hold */ }
    }
    hold = { state: res.state, btn, root, timer: null, raf: 0, pageSig };
    paintHoldFill(btn, 0.01);
    armHoldTimer(LEDGER_HOLD_MS);
    hold.raf = requestAnimationFrame(stepHoldFrame);
  }

  function releaseHold(pointerId) {
    if (hold.state.at !== 'holding') return;
    const root = hold.root;
    const btn = hold.btn;
    const pageSig = hold.pageSig;
    const res = holdStep(hold.state, { type: 'up', pointerId, t: Date.now() }, LEDGER_HOLD_MS);
    if (res.state.at === 'holding') return;
    clearHoldTimer();
    hold = { state: res.state, btn: null, root: null, timer: null, raf: 0, pageSig: '' };
    if (res.outcome.kind === 'commit') {
      if (res.outcome.id.startsWith('player:')) {
        const left = playerChoiceLeftMs(A().sync.doc('ledger'));
        if (left !== null && left <= 0) {
          paintHoldFill(btn, 0);
          tickCountdown();
          flushDeferredRender(root);
          return;
        }
      }
      paintHoldFill(btn, 1);
      commitHoldAction(res.outcome.id, pageSig);
      flushDeferredRender(root);
      return;
    }
    paintHoldFill(btn, 0);
    flushDeferredRender(root);
    if (res.outcome.kind === 'short') brightenHoldCue(root);
  }

  /** Delegated press-and-hold binder for `[data-ldg-hold]` buttons inside `root` (pointer + Space/Enter; click does nothing). */
  function wireHold(root) {
    root.addEventListener('pointerdown', e => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const b = /** @type {HTMLButtonElement | null} */ (e.target.closest('button[data-ldg-hold]'));
      if (!b || !root.contains(b)) return;
      startHold(root, b, e.pointerId);
    });
    root.addEventListener('pointerup', e => {
      releaseHold(e.pointerId);
    });
    root.addEventListener('pointercancel', e => {
      if (hold.state.at === 'holding' && hold.state.pointerId === e.pointerId) cancelHold();
    });
    root.addEventListener('lostpointercapture', e => {
      if (hold.state.at === 'holding' && hold.state.pointerId === e.pointerId) cancelHold();
    });
    root.addEventListener('keydown', e => {
      if (e.key !== ' ' && e.key !== 'Enter') return;
      const b = /** @type {HTMLButtonElement | null} */ (e.target.closest('button[data-ldg-hold]'));
      if (!b || !root.contains(b)) return;
      e.preventDefault();
      if (e.repeat) return;
      startHold(root, b, `key:${e.key}`);
    });
    root.addEventListener('keyup', e => {
      if (e.key !== ' ' && e.key !== 'Enter') return;
      const pid = `key:${e.key}`;
      if (hold.state.at === 'holding' && hold.state.pointerId === pid) {
        e.preventDefault();
        releaseHold(pid);
      }
    });
    root.addEventListener('blur', e => {
      if (hold.state.at === 'holding' && typeof hold.state.pointerId === 'string' && hold.btn === e.target) {
        cancelHold();
      }
    }, true);
    root.addEventListener('contextmenu', e => {
      if (e.target.closest('button[data-ldg-hold]')) e.preventDefault();
    });
  }

  // ── GM deadline timer (`ledgerChoiceDueMs`, with late-wake poll guard in a room) ──

  function clearDeadlineTimer() {
    if (viewHandles.deadlineTimer !== null) {
      clearTimeout(viewHandles.deadlineTimer);
      viewHandles.deadlineTimer = null;
    }
  }

  function tryTimeout() {
    viewHandles.deadlineTimer = null;
    if (!app.isGM()) return;
    const run = S().ledger;
    if (!run || run.phase !== 'hall') return;
    const page = run.pages[run.currentPage];
    const dueMs = page ? ledgerChoiceDueMs(page) : null;
    if (dueMs === null) return;
    const now = Date.now();
    if (now < dueMs) {
      armDeadline();
      return;
    }
    if (run.room) {
      if (app.seat() !== 'gm' || A().sync.room() !== run.room) return;
      const polledAt = A().sync.lastPollStartedAt();
      if (polledAt === null || polledAt < dueMs) return;
    } else if (app.seat() === 'gm') {
      const polledAt = A().sync.lastPollStartedAt();
      if (polledAt === null || polledAt < dueMs) return;
    }
    gmStep('ledger-timeout', s => ledgerTimeout(s, gmCtx(s)));
  }

  function armDeadline() {
    clearDeadlineTimer();
    if (!app.isGM()) return;
    const run = S().ledger;
    if (!run || run.phase !== 'hall') return;
    const page = run.pages[run.currentPage];
    const dueMs = page ? ledgerChoiceDueMs(page) : null;
    if (dueMs === null) return;
    const wait = dueMs - Date.now();
    if (wait <= 0) {
      tryTimeout();
      return;
    }
    // Named timer #1 (registered in tests/lint.test.ts): GM verdict deadline (`ledgerChoiceDueMs`).
    viewHandles.deadlineTimer = setTimeout(tryTimeout, wait);
  }

  // ── Live countdown tick (updates one node in place on player and GM screens) ──

  function updateGmTimer(box) {
    if (!box || !box.isConnected) return;
    const run = S().ledger;
    const now = Date.now();
    const head = stripHeaderSummary(run, now);
    const sum = viewHandles.gmSum?.isConnected
      ? viewHandles.gmSum
      : /** @type {HTMLElement | null} */ (box.closest('.gm-sec')?.querySelector('#gm-hsum-ledger') ?? null);
    if (sum) {
      viewHandles.gmSum = sum;
      if (sum.textContent !== head.summary) sum.textContent = head.summary;
      if (head.timerStage) sum.dataset.ldgStage = head.timerStage;
      else delete sum.dataset.ldgStage;
    }
    if (!run || run.phase !== 'hall') return;
    const page = run.pages[run.currentPage];
    if (!page || page.state !== 'verdict') return;
    const left = head.timerLeftMs ?? ledgerChoiceLeftMs(page, now) ?? 0;
    const stage = head.timerStage ?? ledgerChoiceStage(left);
    const el = /** @type {HTMLElement | null} */ (box.querySelector('[data-ldg-gm-timer]'));
    if (el) {
      el.textContent = choiceTimeReadout(left);
      el.dataset.ldgStage = stage;
    }
    const pill = /** @type {HTMLElement | null} */ (box.querySelector('[data-ldg-step="timer"][aria-current="step"]'));
    if (pill) pill.dataset.ldgStage = stage;
  }

  function updatePlayerTimer(el, doc) {
    if (!el || !el.isConnected || !doc || !doc.active || doc.phase !== 'hall' || doc.pageState !== 'verdict') return;
    const left = playerChoiceLeftMs(doc);
    if (left === null) return;
    const timerBox = /** @type {HTMLElement | null} */ (el.querySelector('[data-ldg-timer-box]'));
    if (!timerBox) return;
    if (left <= 0) {
      const pageSig = `${doc.id}:${doc.pageId}:${doc.pageState}`;
      if (hold.root === el && hold.state.at === 'holding') cancelHold(true);
      if (!localDone || localDone.sig !== pageSig) {
        localDone = { sig: pageSig, kind: 'timeout' };
      }
      renderPlayer(el);
      return;
    }
    const readout = timerBox.querySelector('[data-ldg-timer-readout]');
    if (readout) readout.textContent = choiceTimeReadout(left);
    const bar = /** @type {HTMLElement | null} */ (timerBox.querySelector('[data-ldg-timer-bar]'));
    if (bar) bar.style.transform = `scaleX(${Math.max(0, Math.min(1, left / LEDGER_CHOICE_MS))})`;
    timerBox.dataset.ldgStage = ledgerChoiceStage(left);
    const stallSlot = /** @type {HTMLElement | null} */ (el.querySelector('[data-ldg-stall-slot]'));
    if (stallSlot) stallSlot.hidden = !(doc.stalled || left <= LEDGER_WARN_MS);
  }

  function needsCountdownTick() {
    if (viewHandles.cueHotUntil > Date.now()) return true;
    const run = S().ledger;
    if (app.isGM() && viewHandles.gmBox?.isConnected && run?.phase === 'hall' && run.pages[run.currentPage]?.state === 'verdict') {
      return true;
    }
    if (app.seat() === 'player' && viewHandles.playerEl?.isConnected) {
      const doc = A().sync.doc('ledger');
      if (doc && doc.active && doc.phase === 'hall' && doc.pageState === 'verdict') {
        const seat = ownSeat(doc);
        const pageSig = `${doc.id}:${doc.pageId}:${doc.pageState}`;
        const done = Boolean(seat?.locked || (localDone && localDone.sig === pageSig));
        if (!done) return true;
      }
    }
    return false;
  }

  function tickCountdown() {
    if (viewHandles.playerEl && !viewHandles.playerEl.isConnected) {
      viewHandles.playerEl = null;
      viewHandles.playerHtml = '';
      viewHandles.playerDeferred = false;
    }
    if (viewHandles.gmBox && !viewHandles.gmBox.isConnected) {
      viewHandles.gmBox = null;
      viewHandles.gmSum = null;
      viewHandles.gmHtml = '';
      viewHandles.gmDeferred = false;
      lastStep = '';
    }
    if (viewHandles.cueHotUntil > 0 && Date.now() >= viewHandles.cueHotUntil) {
      viewHandles.cueHotUntil = 0;
      for (const root of [viewHandles.playerEl, viewHandles.gmBox]) {
        const cue = root?.querySelector('[data-ldg-hold-cue]');
        if (cue) cue.classList.remove('is-hot');
      }
    }
    if (viewHandles.gmBox) updateGmTimer(viewHandles.gmBox);
    if (viewHandles.playerEl && app.seat() === 'player') {
      updatePlayerTimer(viewHandles.playerEl, A().sync.doc('ledger'));
    }
    if (!needsCountdownTick() && viewHandles.tickTimer !== null) {
      clearInterval(viewHandles.tickTimer);
      viewHandles.tickTimer = null;
    }
  }

  function syncCountdownTimer() {
    if (needsCountdownTick()) {
      if (viewHandles.tickTimer === null) {
        // Named timer #3 (registered in tests/lint.test.ts): verdict countdown tick updating readout, bar, stage, 0:15 stall line, and 0:00 lockout in place.
        viewHandles.tickTimer = setInterval(tickCountdown, 100);
      }
    } else if (viewHandles.tickTimer !== null) {
      clearInterval(viewHandles.tickTimer);
      viewHandles.tickTimer = null;
    }
  }

  // ── GM panel (`app.api.ledger.paint`) ──

  function setGmHtml(box, html, canDefer = false) {
    if (viewHandles.gmBox === box && viewHandles.gmHtml === html) {
      viewHandles.gmDeferred = false;
      return;
    }
    if (hold.root === box && hold.state.at === 'holding') {
      if (canDefer && hold.btn && hold.btn.isConnected && box.contains(hold.btn)) {
        viewHandles.gmDeferred = true;
        return;
      }
      cancelHold(true);
    }
    viewHandles.gmDeferred = false;
    viewHandles.gmBox = box;
    viewHandles.gmHtml = html;
    box.innerHTML = html;
  }

  function centerRailIfChanged(box, stepId) {
    if (lastStep === stepId) return;
    lastStep = stepId;
    const rail = box.querySelector('[data-ldg-rail]');
    const cur = rail?.querySelector('[aria-current="step"]');
    if (rail instanceof HTMLElement && cur instanceof HTMLElement) {
      const target = cur.offsetLeft - (rail.clientWidth - cur.offsetWidth) / 2;
      rail.scrollLeft = Math.max(0, Math.min(rail.scrollWidth - rail.clientWidth, target));
    }
  }

  function railHtml(strip) {
    const items = strip.steps.map(st => {
      const isNow = st.state === 'now';
      const curAttr = isNow ? ' aria-current="step"' : '';
      const stageAttr = isNow && st.id === 'timer' && strip.timerStage ? ` data-ldg-stage="${esc(strip.timerStage)}"` : '';
      const prefix = st.state === 'done'
        ? `<span class="ldg-pill-chk" aria-hidden="true">✓</span><span class="sr-only">${esc(STRIP_WORDS.donePrefix)}</span>`
        : '';
      return `<li class="ldg-pill is-${esc(st.state)}" data-ldg-step="${esc(st.id)}" data-ldg-step-state="${esc(st.state)}"${curAttr}${stageAttr}>${prefix}<span>${esc(st.label)}</span></li>`;
    }).join('');
    return `<ol class="ldg-rail" data-ldg-rail aria-label="${esc(STRIP_WORDS.railLabel)}">${items}</ol>`;
  }

  function hooksDrawerHtml(strip, drawerOpen) {
    const openAttr = drawerOpen ? ' open' : '';
    const items = strip.hooks.map(h => {
      const cls = `ldg-hook${h.now ? ' is-now' : ''}${h.checked ? ' is-done' : ''}`;
      const nowTag = h.now ? ` <span class="ldg-tag ret" data-ldg-hook-now>${esc(LEDGER_HOOK_WORDS.nowTag)}</span>` : '';
      const badgeTag = h.badge ? ` <span class="ldg-tag warn" data-ldg-hook-badge>${esc(h.badge)}</span>` : '';
      const lines = h.lines.map(line => `<p>${esc(line)}</p>`).join('');
      const sendHtml = h.cue.card
        ? `<div class="ldg-hook-acts">
            <button type="button" class="primary" data-ldg-hook-send="${esc(h.id)}">${esc(h.landedLine ? LEDGER_HOOK_WORDS.resendButton : LEDGER_HOOK_WORDS.sendButton)}</button>
            ${h.landedLine ? `<span class="ldg-tag done" data-ldg-hook-landed="${esc(h.id)}">${esc(h.landedLine)}</span>` : ''}
          </div>`
        : '';
      return `<div class="${cls}" data-ldg-hook="${esc(h.id)}">
        <label class="ldg-hook-head">
          <input type="checkbox" data-ldg-hook-chk="${esc(h.id)}"${h.checked ? ' checked' : ''}>
          <span>${esc(h.title)}</span>${nowTag}${badgeTag}
        </label>
        <div class="ldg-hook-lines">${lines}</div>${sendHtml}
      </div>`;
    }).join('');
    return `<aside class="ldg-hooks-wrap">
      <details class="ldg-hooks" data-ldg-hooks data-ldg-hooks-painted="${drawerOpen ? '1' : '0'}"${openAttr}>
        <summary class="ldg-hooks-sum" data-ldg-hooks-sum>
          <span>${esc(LEDGER_HOOK_WORDS.drawerTitle)}</span>
          <span class="ldg-hooks-cnt" data-ldg-hooks-count>${esc(hooksCheckedLine(strip.hooksDoneCount, strip.hooksTotal))}</span>
        </summary>
        <div class="ldg-hooks-list">${items}</div>
      </details>
    </aside>`;
  }

  function fightLinkHtml(strip) {
    const link = strip.fightLink;
    if (strip.stagedFights.length > 0) {
      const anyActive = link.kind === 'active-fight';
      const stagedActive = strip.stagedFights.some(f => f.status === 'active');
      const otherBanner = anyActive && !stagedActive
        ? `<p class="ldg-note">${esc(LEDGER_LOAD_WORDS.otherFightHelp)}</p><div class="ldg-gm-row"><button type="button" class="primary" data-ldg-open-combat>${esc(STRIP_WORDS.activeFightButton)}</button></div>`
        : '';
      const rows = strip.stagedFights.map(f => {
        const cls = `ldg-fight-row${f.status === 'active' ? ' is-active' : f.status === 'done' ? ' is-done' : ''}`;
        const statusCls = f.status === 'active' ? ' ret' : f.status === 'done' ? ' done' : '';
        const statusLabel = f.status === 'active'
          ? LEDGER_LOAD_WORDS.statusActive
          : f.status === 'done'
            ? LEDGER_LOAD_WORDS.statusDone
            : LEDGER_LOAD_WORDS.statusReady;
        const startLabel = f.status === 'done'
          ? LEDGER_LOAD_WORDS.rerunFightButton(f.wave)
          : LEDGER_LOAD_WORDS.startFightButton(f.wave);
        const startCls = f.recommended && !anyActive ? ' class="primary"' : '';
        const dis = anyActive ? ' disabled' : '';
        const acts = f.status === 'active'
          ? `<button type="button" class="primary" data-ldg-open-combat>${esc(STRIP_WORDS.activeFightButton)}</button>`
          : `<button type="button"${startCls} data-ldg-stage-start="${f.wave}"${dis}>${esc(startLabel)}</button><button type="button" class="quiet" data-ldg-stage-edit="${f.wave}"${dis}>${esc(LEDGER_LOAD_WORDS.editPartyButton)}</button>`;
        const alliesLine = f.allyNames.length > 0 ? `<p class="ldg-gm-meta">Allies: ${esc(f.allyNames.join(', '))}</p>` : '';
        return `<li class="${cls}" data-ldg-fight="${f.wave}" data-ldg-fight-status="${esc(f.status)}">
          <div class="ldg-fight-head"><strong>${esc(f.title)}</strong><span class="ldg-tag${statusCls}" data-ldg-fight-tag="${f.wave}">${esc(statusLabel)}</span></div>
          <p class="ldg-gm-meta">Foes: ${esc(f.foesSummary)}</p>
          ${alliesLine}
          <div class="ldg-gm-row">${acts}</div>
        </li>`;
      }).join('');
      return `<div class="ldg-card ldg-fight-card" data-ldg-staged-fights data-ldg-fight-link="${esc(link.kind)}">
        <div class="ldg-fights-head">
          <span class="lbl">${esc(LEDGER_LOAD_WORDS.stagedHeading)}</span>
          <span class="ldg-tag" data-ldg-npcs-ready>${esc(LEDGER_LOAD_WORDS.npcsReadyChip(strip.npcCount, strip.npcTotal))}</span>
        </div>
        ${otherBanner}
        <ol class="ldg-fights">${rows}</ol>
      </div>`;
    }
    const isCleared = link.kind === 'cleared-gate';
    const headHtml = isCleared
      ? `<div class="ldg-fights-head"><span class="lbl">${esc(LEDGER_LOAD_WORDS.stagedHeading)}</span><span class="ldg-tag done" data-ldg-cleared-tag>${esc(LEDGER_LOAD_WORDS.statusDone)}</span></div>`
      : '';
    const buttons = link.kind === 'active-fight'
      ? `<button type="button" class="primary" data-ldg-open-combat>${esc(link.button)}</button>`
      : `<button type="button"${isCleared ? '' : ' class="primary"'} data-ldg-reload>${esc(link.reloadButton)}</button><button type="button" data-ldg-open-gates>${esc(link.button)}</button>`;
    return `<div class="ldg-card ldg-fight-card" data-ldg-fight-link="${esc(link.kind)}">
      ${headHtml}
      <p class="ldg-note">${esc(link.helper)}</p>
      <div class="ldg-gm-row">${buttons}</div>
    </div>`;
  }

  function gmStepBody(s, run, strip, inRoom, roomsOn) {
    if (!run) {
      const primerActs = [
        inRoom
          ? `<button type="button" data-ldg-intro-table>${esc(STRIP_WORDS.showPicturesButton)}</button>`
          : `<button type="button" data-ldg-intro-solo>${esc(STRIP_WORDS.playIntroButton)}</button>`,
        ...(!inRoom && roomsOn
          ? [`<button type="button" data-gmcreate>${esc(STRIP_WORDS.createRoomButton)}</button>`]
          : []),
      ].join('');
      const seatNotice = strip.currentStep === 'primer'
        ? `<p class="ldg-note" data-ldg-seat-note>${esc(strip.seatSource.notice)}</p>`
        : '';
      return {
        canDefer: false,
        stepHtml: `<div class="ldg-box" data-ldg-gm-idle>
          <p class="ldg-step-note" data-ldg-step-note>${esc(strip.instruction)}</p>
          <details class="ldg-primer" data-ldg-primer data-ldg-primer-painted="${primerOpen ? '1' : '0'}"${primerOpen ? ' open' : ''}>
            <summary>${esc(WORLD_PRIMER_SUMMARY)}</summary>
            <div class="ldg-primer-body">${WORLD_PRIMER.map(p => `<p>${esc(p)}</p>`).join('')}</div>
          </details>
          <div class="ldg-gm-row">${primerActs}</div>
          <div class="ldg-card">
            <div class="ldg-seat-row">
              <p class="ldg-gm-meta" data-ldg-ready-seats>${esc(strip.seatSource.readyLine)}</p>
              <span class="ldg-seat-chip" data-ldg-seat-from="${esc(strip.seatSource.from)}">${esc(strip.seatSource.chip)}</span>
            </div>
            ${seatNotice}
            <p class="ldg-gm-meta" data-ldg-load-note>${esc(LEDGER_LOAD_WORDS.startLoadsNote)}</p>
            <div class="ldg-gm-row"><button type="button" class="primary" data-ldg-start>${esc(LEDGER_WORDS.gmStartButton)}</button></div>
          </div>
        </div>`,
      };
    }
    if (run.phase === 'cannery') {
      const flagHtml = CANNERY_FLAG_LABELS.map(([key, label]) => {
        const checked = run.canneryFlags[key] ? ' checked' : '';
        return `<label class="ldg-gm-chk"><input type="checkbox" data-ldg-flag="${esc(key)}"${checked}><span>${esc(label)}</span></label>`;
      }).join('');
      const seatRows = run.seats.map(seat => {
        const filed = formFiled(seat);
        return `<div class="ldg-gm-seat" data-ldg-gm-seat="${esc(seat.key)}">
          <div><strong>${esc(seat.name)}</strong> <span class="ldg-tag">${filed ? 'Form 14-B filed' : 'Waiting on Form 14-B'}</span></div>
          ${filed ? `<p class="ldg-gm-meta">Promise: ${esc(seat.form.promise || 'None')} · Keepsake: ${esc(seat.form.keepsake || 'None')}</p>` : ''}
        </div>`;
      }).join('');
      return {
        canDefer: false,
        stepHtml: `<div class="ldg-box" data-ldg-gm-phase="cannery">
          <p class="ldg-step-note" data-ldg-step-note>${esc(strip.instruction)}</p>
          ${fightLinkHtml(strip)}
          <div class="ldg-card">${flagHtml}</div>
          ${seatRows}
          <div class="ldg-gm-row">
            <button type="button" class="primary" data-ldg-seal>${esc(LEDGER_WORDS.gmSealHallButton)}</button>
            <button type="button" class="danger ldg-trail" data-ldg-end>${esc(LEDGER_WORDS.gmResetButton)}</button>
          </div>
        </div>`,
      };
    }
    if (run.phase === 'hall') {
      const page = run.pages[run.currentPage];
      const meta = LEDGER_PAGE_META[page.id];
      const deathText = page.deathVariant === 'flag' ? meta.deathVariant : meta.deathDefault;
      const canUndo = Boolean(run.undo && run.undo.pageIndex === run.currentPage && Object.keys(page.stances).length === 0);

      let controlsHtml = '';
      if (page.state === 'reading') {
        let prevSettledHtml = '';
        if (run.currentPage > 0) {
          const prev = run.pages[run.currentPage - 1];
          if (prev && prev.state === 'resolved' && prev.outcome !== 'not-offered') {
            const prevMeta = LEDGER_PAGE_META[prev.id];
            const prevStone = run.seats
              .filter(seat => Boolean(prev.stoneMarks[seat.key]))
              .map(seat => `<div class="ldg-stone-row">${esc(stoneMarkText(seat.name, prev.stoneMarks[seat.key]))}</div>`)
              .join('');
            prevSettledHtml = `<div class="ldg-card" data-ldg-gm-settled="${esc(prev.id)}">
              <p class="ldg-gm-meta">${esc(prevMeta.fullName)} settled: <strong>${esc(prev.outcome)}</strong></p>
              ${prevStone ? `<div class="ldg-stone"><div class="lbl">${esc(LEDGER_WORDS.stoneHeading)}</div>${prevStone}</div>` : ''}
            </div>`;
          }
        }
        controlsHtml = `${prevSettledHtml}<div class="ldg-card" data-ldg-gm-reading>
          <p class="ldg-step-note" data-ldg-step-note>${esc(strip.instruction)}</p>
          <p class="ldg-gm-meta">Known answer: ${esc(meta.knownAnswer)}</p>
          <div class="ldg-gm-row" role="group" aria-label="Reading method">
            <button type="button" data-ldg-method="known" aria-pressed="${gmMethod === 'known'}">${esc(LEDGER_WORDS.gmKnownWay)}</button>
            <button type="button" data-ldg-method="other" aria-pressed="${gmMethod === 'other'}">${esc(LEDGER_WORDS.gmOtherWay)}</button>
          </div>
          <div class="ldg-gm-row">
            <button type="button" class="primary" data-ldg-rule="holds">${esc(LEDGER_WORDS.gmHolds)}</button>
            <button type="button" class="danger" data-ldg-rule="fails">${esc(LEDGER_WORDS.gmFails)}</button>
            <button type="button" data-ldg-rule="not-an-answer">${esc(LEDGER_WORDS.gmNotAnswer)}${page.notAnAnswerCount ? ` (${page.notAnAnswerCount})` : ''}</button>
          </div>
          <div class="ldg-gm-row">
            <button type="button" data-ldg-defy="bookDamaged">${esc(LEDGER_WORDS.gmBookDamaged)}</button>
            <button type="button" data-ldg-defy="termsChallenged">${esc(LEDGER_WORDS.gmTermsChallenged)}</button>
          </div>
        </div>`;
      } else if (page.state === 'verdict') {
        const seatControls = run.seats.map(seat => {
          const st = page.stances[seat.key];
          const tagText = !st
            ? 'Deciding privately'
            : st.via === 'timeout'
              ? LEDGER_WORDS.gmTimedOutTag
              : `Sealed (${st.stance})`;
          return `<div class="ldg-gm-seat" data-ldg-gm-seat="${esc(seat.key)}">
            <div class="ldg-gm-row">
              <strong>${esc(seat.name)}</strong>
              <span class="ldg-tag">${esc(tagText)}</span>
            </div>
            ${st ? '' : `<div class="ldg-gm-row">
              ${holdBtnHtml({ holdId: `gm:sign:${seat.key}`, cls: 'ldg-hold-sign', attrs: `data-ldg-proxy-sign="${esc(seat.key)}"`, label: LEDGER_WORDS.gmProxySign })}
              ${holdBtnHtml({ holdId: `gm:refuse:${seat.key}`, cls: 'ldg-hold-refuse', attrs: `data-ldg-proxy-refuse="${esc(seat.key)}"`, label: LEDGER_WORDS.gmProxyRefuse })}
              ${holdBtnHtml({ holdId: `gm:absent:${seat.key}`, cls: 'ldg-hold-refuse', attrs: `data-ldg-proxy-absent="${esc(seat.key)}"`, label: LEDGER_WORDS.gmMarkAbsent })}
            </div>`}
          </div>`;
        }).join('');
        controlsHtml = `<div class="ldg-card" data-ldg-gm-verdict>
          <div class="ldg-gm-timer" data-ldg-gm-timer data-ldg-stage="${esc(strip.timerStage ?? 'normal')}"></div>
          <p class="ldg-step-note" data-ldg-step-note>${esc(strip.instruction)}</p>
          <p class="ldg-hold-cue" data-ldg-hold-cue>${esc(gmHoldCueLine())}</p>
          ${seatControls}
          <div class="ldg-gm-row">
            <button type="button" data-ldg-stall${page.stalled ? ' disabled' : ''}>${esc(LEDGER_WORDS.gmStallButton)}</button>
            ${holdBtnHtml({ holdId: 'gm:walkaway', cls: 'ldg-hold-refuse', attrs: 'data-ldg-walkaway', label: LEDGER_WORDS.gmWalkaway })}
            <button type="button" data-ldg-defy="bookDamaged">${esc(LEDGER_WORDS.gmBookDamaged)}</button>
            <button type="button" data-ldg-defy="termsChallenged">${esc(LEDGER_WORDS.gmTermsChallenged)}</button>
            ${canUndo ? `<button type="button" class="ldg-undo" data-ldg-undo>${esc(LEDGER_WORDS.gmUndoButton)}</button>` : ''}
          </div>
        </div>`;
      } else {
        const stoneHtml = run.seats
          .filter(seat => Boolean(page.stoneMarks[seat.key]))
          .map(seat => `<div class="ldg-stone-row">${esc(stoneMarkText(seat.name, page.stoneMarks[seat.key]))}</div>`)
          .join('');
        const maraAttr = page.id === 'mara' ? ' data-ldg-gm-mara-cue' : '';
        controlsHtml = `<div class="ldg-card" data-ldg-gm-resolved>
          <p class="ldg-gm-meta">Page outcome: <strong>${esc(page.outcome)}</strong></p>
          ${page.coldLine ? `<p class="ldg-cold">${esc(page.coldLine)}</p>` : ''}
          ${stoneHtml ? `<div class="ldg-stone"><div class="lbl">${esc(LEDGER_WORDS.stoneHeading)}</div>${stoneHtml}</div>` : ''}
          <p class="ldg-step-note" data-ldg-step-note${maraAttr}>${esc(strip.instruction)}</p>
          <div class="ldg-gm-row">
            ${run.currentPage < 3 ? `<button type="button" class="primary" data-ldg-next-page>${esc(LEDGER_WORDS.gmNextPageButton)}</button>` : ''}
            ${canUndo ? `<button type="button" class="ldg-undo" data-ldg-undo>${esc(LEDGER_WORDS.gmUndoButton)}</button>` : ''}
          </div>
        </div>`;
      }

      return {
        canDefer: page.state === 'verdict',
        stepHtml: `<div class="ldg-box" data-ldg-gm-phase="hall" data-ldg-page="${esc(page.id)}">
          <div class="ldg-card">
            <div><strong>Page ${run.currentPage + 1} of 4: ${esc(meta.fullName)}</strong> <span class="ldg-tag">${esc(page.state)}</span></div>
            <p class="ldg-death">${esc(deathText)}</p>
            <p class="ldg-gm-meta">${esc(meta.formSummary)}</p>
          </div>
          ${controlsHtml}
          <div class="ldg-gm-row">
            <button type="button" class="danger ldg-trail" data-ldg-wipe>${esc(LEDGER_WORDS.gmWipeButton)}</button>
          </div>
        </div>`,
      };
    }
    if (run.phase === 'dark') {
      const ending = partyEndingOf(run);
      const seraPage = run.pages[3];
      const seraStoneRows = run.seats
        .filter(seat => Boolean(seraPage.stoneMarks[seat.key]))
        .map(seat => `<div class="ldg-stone-row">${esc(stoneMarkText(seat.name, seraPage.stoneMarks[seat.key]))}</div>`)
        .join('');
      const endingHtml = `<div class="ldg-card" data-ldg-gm-ending>
        <div class="lbl">Hall ending cues</div>
        <div class="ldg-ending-grid">
          <p class="ldg-gm-meta" data-ldg-cue-kneel>Kneel: ${ending.kneel ? 'Yes' : 'No'}</p>
          <p class="ldg-gm-meta" data-ldg-cue-honor>Honor guard: ${ending.honorGuard ? 'Yes' : 'No'}</p>
          <p class="ldg-gm-meta" data-ldg-cue-sentinels>Sentinels: ${ending.sentinels}</p>
          <p class="ldg-gm-meta" data-ldg-cue-light>Sera light: ${esc(ending.seraLight ?? 'none')}</p>
        </div>
      </div>`;
      const verdictRows = run.seats.map(seat => {
        const v = run.verdicts[seat.key];
        if (!v) return '';
        return `<div class="ldg-gm-seat" data-ldg-gm-verdict-row="${esc(seat.key)}">
          <div><strong>${esc(v.hunterName)}</strong> <span class="ldg-tag">${esc(v.path)}</span>${v.title ? ` <span class="ldg-tag ret">${esc(v.title)}</span>` : ''}${v.wrongStamp ? ` <span class="ldg-tag dead">${esc(v.wrongStamp)}</span>` : ''}</div>
          <p class="ldg-gm-meta">Offer pool: ${esc(v.offerPool.join(', ') || 'None')}</p>
        </div>`;
      }).join('');
      return {
        canDefer: false,
        stepHtml: `<div class="ldg-box" data-ldg-gm-phase="dark">
          <p class="ldg-step-note" data-ldg-step-note>${esc(strip.instruction)}</p>
          <p class="ldg-gm-meta" data-ldg-head-tilt-note>${esc(strip.headTiltNote)}</p>
          ${endingHtml}
          ${seraStoneRows ? `<div class="ldg-stone" data-ldg-gm-sera-stone><div class="lbl">${esc(LEDGER_PAGE_META.sera.fullName)} · ${esc(LEDGER_WORDS.stoneHeading)}</div>${seraStoneRows}</div>` : ''}
          ${verdictRows}
          <div class="ldg-gm-row">
            <button type="button" class="primary" data-ldg-leave-dark>${esc(LEDGER_WORDS.gmLeaveDarkButton)}</button>
          </div>
        </div>`,
      };
    }
    if (run.phase === 'pier') {
      const remotes = remoteHuntersMap();
      const pierHtml = LEDGER_VETERAN_PAGES.map((vid, idx) => {
        const returned = run.pages[idx].outcome === 'saved';
        return `<div class="ldg-pier-row">
          <div class="ldg-pier-head"><span>${esc(LEDGER_PAGE_META[vid].fullName)}</span><span class="ldg-tag ${returned ? 'ret' : 'dead'}">${returned ? 'Returned' : 'Did not return'}</span></div>
          <p class="ldg-gm-meta">${esc(pierVeteranLine(vid, returned, run.canneryFlags, run.seats.length))}</p>
        </div>`;
      }).join('');
      const offerRows = run.seats.map(seat => {
        const v = run.verdicts[seat.key];
        if (!v) return '';
        const h = s.hunters.find(x => x.id === seat.key) ?? remotes[seat.key] ?? null;
        const goldDelta = run.pages.reduce((sum, pg) => (
          pg.outcome === 'refused' && pg.stances[seat.key]?.stance === 'refuse'
            ? sum + LEDGER_PAGE_META[pg.id].refusalPayout.gold
            : sum
        ), 0);
        const heldCls = Object.entries(s.classHolders.held).find(([, entry]) => (
          entry && (
            (entry.kind === 'local' && entry.hunterId === seat.key)
            || (entry.kind === 'remote' && entry.sheetKey === seat.key)
          )
        ))?.[0] ?? null;
        const summary = outcomeSummaryLine({
          hunterName: v.hunterName,
          capLabel: capLabelFor(h),
          goldDelta,
          className: heldCls,
          titleName: v.title,
          wrongStamp: v.wrongStamp,
        });
        const activeTag = run.activeOfferKey === seat.key ? ' <span class="ldg-tag ret">Active offer</span>' : '';
        return `<div class="ldg-gm-seat" data-ldg-gm-offer="${esc(seat.key)}">
          <div><strong>${esc(v.hunterName)}</strong> <span class="ldg-tag">${esc(v.path)}</span>${activeTag}</div>
          <p class="ldg-gm-meta">${esc(summary)}</p>
          <p class="ldg-gm-meta">Pool: ${esc(v.offerPool.join(', ') || 'None')}</p>
          <div class="ldg-gm-row">
            <button type="button" class="primary" data-ldg-open-offer="${esc(seat.key)}"${v.path === 'none' ? ' disabled' : ''}>${esc(LEDGER_WORDS.gmOpenOfferButton)}</button>
            ${v.title ? `<button type="button" data-ldg-grant-title="${esc(seat.key)}"${v.titleGranted ? ' disabled' : ''}>${esc(v.titleGranted ? `${v.title} granted` : `${LEDGER_WORDS.gmGrantTitleButton} (${v.title})`)}</button>` : ''}
          </div>
        </div>`;
      }).join('');
      return {
        canDefer: false,
        stepHtml: `<div class="ldg-box" data-ldg-gm-phase="pier">
          <p class="ldg-step-note" data-ldg-step-note>${esc(strip.instruction)}</p>
          ${pierHtml}
          ${offerRows}
          <div class="ldg-gm-row">
            <button type="button" data-ldg-seven${run.sevenNamesShown ? ' disabled' : ''}>${esc(LEDGER_WORDS.gmShowSevenButton)}</button>
            <button type="button" class="danger ldg-trail" data-ldg-end>${esc(LEDGER_WORDS.gmFinishButton)}</button>
          </div>
        </div>`,
      };
    }
    return {
      canDefer: false,
      stepHtml: `<div class="ldg-box" data-ldg-gm-phase="wipe">
        <p class="ldg-step-note" data-ldg-step-note>${esc(strip.instruction)}</p>
        <div class="ldg-gm-row">
          <button type="button" class="danger ldg-trail" data-ldg-end>${esc(LEDGER_WORDS.gmFinishButton)}</button>
        </div>
      </div>`,
    };
  }

  function paintGm(box) {
    if (!box || !app.isGM()) return '';
    viewHandles.gmBox = box;
    const sumEl = /** @type {HTMLElement | null} */ (box.closest('.gm-sec')?.querySelector('#gm-hsum-ledger') ?? null);
    viewHandles.gmSum = sumEl;
    if (!box.dataset.ldgWired) {
      box.dataset.ldgWired = '1';
      wireGm(box);
    }

    const s = S();
    const run = s.ledger;
    const seats = tableSeats();
    const gate = starterGate(s);
    const legacyGate = legacyStarterGateState(s);
    const inRoom = app.seat() === 'gm';
    const roomsOn = A().sync.status() !== 'off';
    const primerOn = app.rules().primer.on;
    const mem = readHooksMemory(run?.id ?? null);
    const firstSeatKey = run?.seats[0]?.key ?? null;
    const remotes = A().sync.remoteSheets();
    const firstHunter = (firstSeatKey
      ? (remotes.find(r => r.key === firstSeatKey)?.data ?? s.hunters.find(h => h.id === firstSeatKey))
      : null) ?? remotes[0]?.data ?? s.hunters[0] ?? null;
    const strip = session1Strip({
      run,
      seats,
      inRoom,
      roomsOn,
      primerOn,
      primerRead: mem.primerRead,
      gate,
      clearedGate: clearedStarterGate(s),
      legacyGate,
      libraryNpcs: s.library.npcs,
      fight: stripFightStateOf(s.fight, s.fightRefs, gate),
      nowMs: Date.now(),
      capLabel: capLabelFor(firstHunter),
      hooksDone: mem.done,
      stagedFights: ledgerStagedFights(s),
      npcCount: ledgerNpcCount(s),
      room: inRoom ? A().sync.room() : null,
      sentCards: s.sentCards,
      receiptSheets: A().sync.remoteSheets(),
    }, app.rules());

    const desktop = Boolean(app.layout?.desktop?.());
    const drawerOpen = mem.open !== null ? mem.open : desktop;
    const { stepHtml, canDefer } = gmStepBody(s, run, strip, inRoom, roomsOn);

    const fullHtml = `<div class="ldg-strip" data-ldg-strip>
      ${railHtml(strip)}
      <div class="ldg-strip-body">
        <div class="ldg-step-area" data-ldg-step-area>${stepHtml}</div>
        ${hooksDrawerHtml(strip, drawerOpen)}
      </div>
    </div>`;

    setGmHtml(box, fullHtml, canDefer);
    centerRailIfChanged(box, strip.currentStep);
    if (sumEl) {
      sumEl.textContent = strip.summary;
      if (strip.timerStage) sumEl.dataset.ldgStage = strip.timerStage;
      else delete sumEl.dataset.ldgStage;
    }
    updateGmTimer(box);
    syncCountdownTimer();
    return strip.summary;
  }

  /** One-action Ledger load and start (repairs/upgrades without spawning when already running); optionally focuses the GM strip. */
  function startLedgerRun(opts = {}) {
    if (!app.isGM()) return false;
    const cur = S();
    const wasRunning = Boolean(cur.ledger);
    const room = app.seat() === 'gm' ? A().sync.room() : null;
    const R = app.rules();
    const at = new Date().toISOString();
    if (wasRunning && ledgerLoad(cur, R, { at, cap: R.logCap }, { allowSpawn: false }).save === cur) {
      if (opts && opts.focus) {
        A().gm.openSection('ledger');
      }
      return true;
    }
    const loaded = { result: /** @type {import('../core/ledger-load.ts').LedgerLoadOutcome | null} */ (null) };
    const ok = gmStep('ledger-start', s => {
      if (s.ledger) {
        const res = ledgerLoad(s, R, { at, cap: R.logCap }, { allowSpawn: false });
        loaded.result = res;
        return res.save;
      }
      const res = startLedger(s, { at, room, R, seats: tableSeats().seats });
      loaded.result = res.load;
      return res.save;
    });
    if (!ok) return false;
    const r = loaded.result;
    if (!wasRunning && r) {
      ui.toast('GM', LEDGER_LOAD_WORDS.outcomeLine(r, true), { kind: 'info' });
    } else if (wasRunning && r && (r.addedGate || r.upgradedGate || r.repairedRoster || r.addedNpcs.length > 0)) {
      ui.toast('GM', LEDGER_LOAD_WORDS.outcomeLine(r, false), { kind: 'info' });
    }
    if (opts && opts.focus) {
      A().gm.openSection('ledger');
    }
    return true;
  }

  /**
   * Launches or edits a staged Cannery fight (`wave`: 1 or 2) via `A().gates.startFight` using the gate's wave roster,
   * after writing `ledgerBeforeStagedFight` (the ally figure repair) when it changes the save.
   */
  function launchStagedFight(wave, directStart) {
    if (directStart && S().fight) {
      app.go('combat');
      return;
    }
    const R = app.rules();
    const stamp = { at: new Date().toISOString(), cap: R.logCap };
    const cur = S();
    if (ledgerBeforeStagedFight(cur, R, stamp) !== cur && !gmStep('ledger-load', s => ledgerBeforeStagedFight(s, R, stamp))) return;
    const staged = ledgerStagedFights(S());
    const fight = staged.find(f => f.wave === wave);
    if (!fight) return;
    const partyKeys = ledgerFightPartyKeys(tableSeats(), S().ledger?.seats ?? []);
    void A().gates.startFight(fight.gateId, {
      wave: String(fight.wave),
      partyKeys,
      directStart,
    });
  }

  function wireGm(box) {
    wireHold(box);
    box.addEventListener('toggle', e => {
      const t = e.target;
      if (!(t instanceof HTMLDetailsElement)) return;
      if ('ldgHooks' in t.dataset) {
        const nowStr = t.open ? '1' : '0';
        if (t.dataset.ldgHooksPainted === nowStr) return;
        t.dataset.ldgHooksPainted = nowStr;
        const cur = readHooksMemory(S().ledger?.id ?? null);
        hooksMemory.write({ ...cur, open: t.open });
        return;
      }
      if ('ldgPrimer' in t.dataset) {
        const nowStr = t.open ? '1' : '0';
        if (t.dataset.ldgPrimerPainted === nowStr) return;
        t.dataset.ldgPrimerPainted = nowStr;
        primerOpen = t.open;
        if (t.open) markPrimerRead();
      }
    }, true);
    box.addEventListener('change', e => {
      const t = e.target;
      if (!(t instanceof HTMLInputElement)) return;
      if (t.dataset.ldgHookChk) {
        const hid = oneOf(t.dataset.ldgHookChk, LEDGER_HOOK_IDS, null);
        if (!hid) return;
        const cur = readHooksMemory(S().ledger?.id ?? null);
        const set = new Set(cur.done);
        if (t.checked) set.add(hid);
        else set.delete(hid);
        const done = LEDGER_HOOK_IDS.filter(id => set.has(id));
        hooksMemory.write({ ...cur, done });
        paintGm(box);
        return;
      }
      if (t.dataset.ldgFlag) {
        const flag = /** @type {keyof import('../core/ledger-types.ts').LedgerCanneryFlags} */ (t.dataset.ldgFlag);
        gmStep('ledger-flag', s => setCanneryFlag(s, flag, t.checked));
      }
    });
    box.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b || !box.contains(b)) return;
      if (b.dataset.ldgHold) return;
      if (b.dataset.ldgHookSend) {
        const hid = oneOf(b.dataset.ldgHookSend, LEDGER_HOOK_IDS, null);
        if (!hid) return;
        const s = S();
        const mem = readHooksMemory(s.ledger?.id ?? null);
        const hook = ledgerHooksOf(s.ledger, mem.done, app.rules()).find(h => h.id === hid);
        if (!hook || !hook.cue.card) return;
        if (A().cards.sendCue(hook.cue)) paintGm(box);
        return;
      }
      if ('ldgIntroTable' in b.dataset) {
        markPrimerRead();
        void A().intro.startTable();
        return;
      }
      if ('ldgIntroSolo' in b.dataset) {
        markPrimerRead();
        A().intro.openSolo();
        return;
      }
      if (b.dataset.ldgStageStart) {
        launchStagedFight(Number(b.dataset.ldgStageStart), true);
        return;
      }
      if (b.dataset.ldgStageEdit) {
        launchStagedFight(Number(b.dataset.ldgStageEdit), false);
        return;
      }
      if ('ldgReload' in b.dataset) {
        const R = app.rules();
        const loaded = { result: /** @type {import('../core/ledger-load.ts').LedgerLoadResult | null} */ (null) };
        if (gmStep('ledger-load', s => {
          const res = ledgerLoad(s, R, { at: new Date().toISOString(), cap: R.logCap });
          loaded.result = res;
          return res.save;
        }) && loaded.result) {
          ui.toast('GM', LEDGER_LOAD_WORDS.outcomeLine(loaded.result, false), { kind: 'info' });
        }
        return;
      }
      if ('ldgOpenCombat' in b.dataset) {
        app.go('combat');
        return;
      }
      if ('ldgOpenGates' in b.dataset) {
        app.go('gates');
        return;
      }
      if ('ldgStart' in b.dataset) {
        startLedgerRun();
        return;
      }
      if ('ldgSeal' in b.dataset) {
        gmStep('ledger-seal', s => sealHall(s, { at: new Date().toISOString(), R: app.rules(), seats: tableSeats().seats }), 'Hall sealed. Page 1 opened.');
        return;
      }
      if (b.dataset.ldgMethod) {
        gmMethod = b.dataset.ldgMethod === 'other' ? 'other' : 'known';
        paintGm(box);
        return;
      }
      if (b.dataset.ldgRule) {
        const ruling = /** @type {'holds' | 'fails' | 'not-an-answer'} */ (b.dataset.ldgRule);
        gmStep('ledger-rule', s => ledgerRuleReading(s, { ruling, method: gmMethod, at: new Date().toISOString(), R: app.rules() }));
        return;
      }
      if (b.dataset.ldgDefy) {
        const kind = /** @type {'bookDamaged' | 'termsChallenged'} */ (b.dataset.ldgDefy);
        gmStep('ledger-defy', s => ledgerDefiance(s, kind));
        return;
      }
      if ('ldgStall' in b.dataset) {
        gmStep('ledger-stall', s => ledgerStall(s), 'Stall line sent.');
        return;
      }
      if ('ldgUndo' in b.dataset) {
        gmStep('ledger-undo', s => ledgerUndo(s), 'Last ruling reversed.');
        return;
      }
      if ('ldgNextPage' in b.dataset) {
        gmMethod = 'known';
        gmStep('ledger-next', s => ledgerNextPage(s, { at: new Date().toISOString(), R: app.rules() }));
        return;
      }
      if ('ldgLeaveDark' in b.dataset) {
        gmStep('ledger-pier', s => {
          const ctx = gmCtx(s);
          return ledgerLeaveDark(s, { at: ctx.at, R: ctx.R });
        }, 'Moved to Tidewall Cannery pier.');
        return;
      }
      if (b.dataset.ldgOpenOffer) {
        const key = b.dataset.ldgOpenOffer;
        gmStep('ledger-offer', s => {
          const ctx = gmCtx(s);
          return ledgerOpenOfferFor(s, key, { at: ctx.at, room: ctx.room, R: ctx.R, stamp: ctx.stamp, remoteStats: ctx.remoteStats });
        }, 'Class offer opened for hunter.');
        return;
      }
      if (b.dataset.ldgGrantTitle) {
        const key = b.dataset.ldgGrantTitle;
        gmStep('ledger-title', s => ledgerGrantPierTitle(s, key, gmCtx(s)), 'Cosmetic title granted.');
        return;
      }
      if ('ldgSeven' in b.dataset) {
        gmStep('ledger-seven', s => ledgerShowSevenNames(s));
        return;
      }
      if ('ldgWipe' in b.dataset) {
        gmStep('ledger-wipe', s => ledgerWipe(s, { at: new Date().toISOString(), R: app.rules() }), 'Party wipe recorded.');
        return;
      }
      if ('ldgEnd' in b.dataset) {
        gmStep('ledger-end', s => ledgerEnd(s, { at: new Date().toISOString(), R: app.rules() }), 'Ledger run closed.');
      }
    });
  }

  // ── Player panel on Status view ──

  function ownSeat(doc) {
    const h = store.active();
    if (!h || !doc || !doc.active) return null;
    const myKey = A().sync.myKey(h.id);
    if (!myKey) return null;
    return doc.seats.find(s => s.key === myKey) ?? null;
  }

  function settledBannerHtml(settled, timedOutPage) {
    if (!settled) return '';
    const timeoutHtml = timedOutPage === settled.pageId
      ? `<p class="ldg-timeout" data-ldg-timeout-receipt>${esc(timeoutReceiptLine(settled.pageId))}</p>`
      : '';
    const stoneHtml = settled.stoneRows.length
      ? `<div class="ldg-stone" data-ldg-stone>
          <div class="lbl">${esc(LEDGER_WORDS.stoneHeading)}</div>
          ${settled.stoneRows.map(r => `<div class="ldg-stone-row">${esc(stoneMarkText(r.name, r.mark))}</div>`).join('')}
        </div>`
      : '';
    const coldHtml = settled.coldLine ? `<p class="ldg-cold">${esc(settled.coldLine)}</p>` : '';
    if (!timeoutHtml && !stoneHtml && !coldHtml) return '';
    return `<div class="ldg-card" data-ldg-settled="${esc(settled.pageId)}">
      <div class="lbl">${esc(LEDGER_PAGE_META[settled.pageId].fullName)}</div>
      ${timeoutHtml}${coldHtml}${stoneHtml}
    </div>`;
  }

  function playerBodyHtml(doc, seat, myKey, pageSig, showInk, leftMs) {
    if (doc.phase === 'cannery') {
      if (seat?.formFiled) {
        return `<div class="ldg-card" data-ldg-form-done>
          <div class="lbl">${esc(LEDGER_WORDS.formTitle)}</div>
          <p class="ldg-stake">${esc(LEDGER_WORDS.formFiledNotice)}</p>
          <p class="ldg-gm-meta">Promise: ${esc(seat.promise || 'Recorded')}</p>
          <p class="ldg-gm-meta">Keepsake: ${esc(seat.keepsake || 'Recorded')}</p>
        </div>`;
      }
      return `<form class="ldg-card" data-ldg-form>
        <div class="lbl">${esc(LEDGER_WORDS.formTitle)}</div>
        <p class="ldg-gm-meta">${esc(LEDGER_WORDS.formSubtitle)}</p>
        ${ui.field(LEDGER_WORDS.formQ1, '<input type="text" name="promise" maxlength="140" required placeholder="Who is waiting and what you promised">')}
        ${ui.field(LEDGER_WORDS.formQ2, '<input type="text" name="beneficiary" maxlength="140" required placeholder="Who receives your payout">')}
        ${ui.field(LEDGER_WORDS.formQ3, '<input type="text" name="keepsake" maxlength="140" required placeholder="One personal item on you right now">')}
        <div class="ldg-acts"><button type="submit" class="primary" data-ldg-form-save>${esc(LEDGER_WORDS.formSaveButton)}</button></div>
      </form>`;
    }
    if (doc.phase === 'hall') {
      const meta = LEDGER_PAGE_META[doc.pageId];
      const deathText = doc.deathVariant === 'flag' ? meta.deathVariant : meta.deathDefault;

      if (doc.pageState === 'reading' && doc.pageId !== 'sera') {
        const shardMode = seat ? seat.shardMode : 'all';
        const svgHtml = clueSvgFor(doc.pageId, shardMode, seat?.promise ?? '');
        const poemHtml = meta.poem.map(line => `<p>${esc(line)}</p>`).join('');
        const settledHtml = settledBannerHtml(doc.settled, seat?.timedOutPage ?? null);
        return `${settledHtml}<div class="ldg-card" data-ldg-player-reading data-ldg-page="${esc(doc.pageId)}">
          <div class="lbl">${esc(meta.fullName)}</div>
          <p class="ldg-death">${esc(deathText)}</p>
          <p class="ldg-stake">${esc(LEDGER_WORDS.hallStake)}</p>
          <div class="ldg-poem" data-ldg-poem>${poemHtml}</div>
          <div data-ldg-shards="${esc(shardMode)}">${svgHtml}</div>
          ${doc.coldLine ? `<p class="ldg-cold">${esc(doc.coldLine)}</p>` : ''}
        </div>`;
      }
      if (doc.pageState === 'verdict') {
        const localHere = localDone && localDone.sig === pageSig ? localDone : null;
        const timedOutHere = Boolean(
          seat?.timedOutPage === doc.pageId
          || localHere?.kind === 'timeout'
          || (!seat?.locked && localHere?.kind !== 'chosen' && leftMs !== null && leftMs <= 0),
        );
        const chosenHere = Boolean(
          !timedOutHere && (seat?.locked || localHere?.kind === 'chosen'),
        );

        if (timedOutHere || chosenHere) {
          const solo = isLedgerSoloPlayer(seat);
          const timeoutHtml = timedOutHere
            ? `<p class="ldg-timeout" data-ldg-timeout-receipt>${esc(timeoutReceiptLine(doc.pageId))}</p>`
            : '';
          if (doc.next) {
            const nextMeta = LEDGER_PAGE_META[doc.next.pageId];
            const nextDeath = doc.next.deathVariant === 'flag' ? nextMeta.deathVariant : nextMeta.deathDefault;
            return `<div class="ldg-card" data-ldg-preview="${esc(doc.next.pageId)}" data-ldg-locked>
              ${timeoutHtml}
              <div class="lbl">${esc(nextMeta.fullName)}</div>
              <p class="ldg-death">${esc(nextDeath)}</p>
              <p class="ldg-pending" data-ldg-pending>${esc(pendingResultsLine(doc.pageId, solo))}</p>
            </div>`;
          }
          // After Sera (Page 4): no next page, dark-room wait card.
          const waitLine = timedOutHere
            ? (solo ? LEDGER_WORDS.seraWaitTimedOutSolo : LEDGER_WORDS.seraWaitTimedOut)
            : (solo ? LEDGER_WORDS.seraWaitSealedSolo : LEDGER_WORDS.seraWaitSealed);
          return `<div class="ldg-iso" data-ldg-sera-wait data-ldg-locked>
            <div class="ldg-iso-tag">${esc(LEDGER_WORDS.privateHeader)}</div>
            ${timeoutHtml}
            <p class="ldg-death">${esc(waitLine)}</p>
          </div>`;
        }

        const lines = invoiceLines(doc.pageId);
        const refuseLabel = doc.pageId === 'sera' ? LEDGER_WORDS.closeBookButton : LEDGER_WORDS.refuseButton;
        const seraDeath = doc.pageId === 'sera' ? `<p class="ldg-death">${esc(deathText)}</p>` : '';
        return `<div class="ldg-iso" data-ldg-isolation data-ldg-invoice="${esc(doc.pageId)}">
          <div class="ldg-iso-tag">${esc(LEDGER_WORDS.privateHeader)}</div>
          <div class="lbl">${esc(meta.fullName)}</div>
          <div class="ldg-timer" data-ldg-timer-box data-ldg-stage="normal">
            <div class="ldg-timer-head"><span data-ldg-timer-readout></span></div>
            <div class="ldg-timer-track" aria-hidden="true"><div class="ldg-timer-bar" data-ldg-timer-bar></div></div>
            <p class="ldg-timer-note" data-ldg-timer-note>${esc(choiceTimeoutLine(doc.pageId))}</p>
          </div>
          ${seraDeath}
          <ul class="ldg-inv">
            <li>${esc(lines[0])}</li>
          </ul>
          <button type="button" class="ldg-bluff-btn" data-ldg-bluff="${esc(doc.pageId)}">${esc(lines[1])}</button>
          ${showInk ? `<p class="ldg-ink" data-ldg-ink role="status">${esc(showInk)}</p>` : ''}
          <ul class="ldg-inv">
            <li>${esc(lines[2])}</li>
            <li>${esc(lines[3])}</li>
          </ul>
          <div data-ldg-stall-slot hidden><p class="ldg-stall" data-ldg-stall-line>${esc(stallLineFor(doc.pageId))}</p></div>
          ${doc.coldLine ? `<p class="ldg-cold">${esc(doc.coldLine)}</p>` : ''}
          <p class="ldg-hold-cue" data-ldg-hold-cue>${esc(holdCueLine())}</p>
          <div class="ldg-acts">
            ${holdBtnHtml({ holdId: 'player:sign', cls: 'primary ldg-hold-sign', attrs: 'data-ldg-stance="sign"', label: LEDGER_WORDS.signButton })}
            ${holdBtnHtml({ holdId: 'player:refuse', cls: 'ldg-hold-refuse', attrs: 'data-ldg-stance="refuse"', label: refuseLabel })}
          </div>
        </div>`;
      }

      // Resolved page: either Mara waiting for the GM's Sera tap (`doc.next` is Sera), or a Fails page.
      if (doc.pageId === 'mara' && doc.next) {
        const seraMeta = LEDGER_PAGE_META[doc.next.pageId];
        const seraDeath = doc.next.deathVariant === 'flag' ? seraMeta.deathVariant : seraMeta.deathDefault;
        const settledHtml = settledBannerHtml(doc.settled, seat?.timedOutPage ?? null);
        return `${settledHtml}<div class="ldg-card" data-ldg-preview="sera" data-ldg-player-resolved>
          <div class="lbl">${esc(seraMeta.fullName)}</div>
          <p class="ldg-death">${esc(seraDeath)}</p>
          <p class="ldg-pending" data-ldg-wait-offer>${esc(LEDGER_WORDS.waitGmOffer)}</p>
        </div>`;
      }

      const stoneHtml = doc.stoneRows.length
        ? `<div class="ldg-stone" data-ldg-stone>
            <div class="lbl">${esc(LEDGER_WORDS.stoneHeading)}</div>
            ${doc.stoneRows.map(r => `<div class="ldg-stone-row">${esc(stoneMarkText(r.name, r.mark))}</div>`).join('')}
          </div>`
        : '';
      return `<div class="ldg-card" data-ldg-player-resolved>
        <div class="lbl">${esc(meta.fullName)}</div>
        ${doc.coldLine ? `<p class="ldg-cold">${esc(doc.coldLine)}</p>` : ''}
        ${stoneHtml}
      </div>`;
    }
    if (doc.phase === 'dark') {
      const verdict = doc.verdicts.find(v => v.hunterKey === myKey) ?? null;
      const seraTimeoutHtml = seat?.timedOutPage === 'sera'
        ? `<p class="ldg-timeout" data-ldg-timeout-receipt>${esc(timeoutReceiptLine('sera'))}</p>`
        : '';
      if (verdict) {
        const tone = verdict.speechVoice === 'good' ? 'good' : 'bad';
        return `<div class="ldg-verdict ${tone}" data-ldg-player-verdict>
          <div class="ldg-iso-tag">${esc(LEDGER_WORDS.privateHeader)}</div>
          ${seraTimeoutHtml}
          ${verdict.bookAdmission.length ? `<div class="ldg-card" data-ldg-book-admission>${verdict.bookAdmission.map(line => `<p class="ldg-death">${esc(line)}</p>`).join('')}</div>` : ''}
          ${verdict.speechLines.map(line => `<p class="ldg-speech">${esc(line)}</p>`).join('')}
          <p class="ldg-gm-meta">${esc(LEDGER_WORDS.darkRoomWaiting)}</p>
        </div>`;
      }
      return `<div class="ldg-card">${seraTimeoutHtml}<p class="ldg-gm-meta">${esc(LEDGER_WORDS.darkRoomWaiting)}</p></div>`;
    }
    if (doc.phase === 'pier') {
      const pierHtml = doc.pierLines.map(p => `<div class="ldg-pier-row" data-ldg-pier="${esc(p.veteranId)}">
        <div class="ldg-pier-head"><span>${esc(p.name)}</span><span class="ldg-tag ${p.returned ? 'ret' : 'dead'}">${p.returned ? 'Returned' : 'Did not return'}</span></div>
        <p class="ldg-death">${esc(p.line)}</p>
      </div>`).join('');
      const sevenHtml = doc.sevenNamesShown
        ? `<div class="ldg-seven" data-ldg-seven-card>
            <div class="lbl">${esc(LEDGER_WORDS.sevenNamesTitle)}</div>
            <p class="ldg-speech">${esc(LEDGER_WORDS.sevenNamesLine)}</p>
            ${sevenGlyphsSvg()}
          </div>`
        : '';
      return `<div class="ldg-box" data-ldg-player-pier>${pierHtml}${sevenHtml}</div>`;
    }
    return `<div class="ldg-card" data-ldg-player-wipe><p class="ldg-death">${esc(wipeOutcomeLine(capLabelFor(store.active())))}</p></div>`;
  }

  function renderPlayer(el) {
    viewHandles.playerEl = el;
    const doc = A().sync.doc('ledger');
    if (!doc || !doc.active) {
      localDone = null;
      viewHandles.playerDeferred = false;
      if (viewHandles.playerHtml !== '') {
        if (hold.root === el && hold.state.at === 'holding') cancelHold(true);
        viewHandles.playerHtml = '';
        el.innerHTML = '';
      }
      syncCountdownTimer();
      return;
    }
    if (doc.phase !== 'hall' || doc.pageState !== 'verdict') {
      localDone = null;
    }
    const pageSig = `${doc.id}:${doc.pageId}:${doc.pageState}`;
    if (localDone && localDone.sig !== pageSig) localDone = null;
    const showInk = inkPage === pageSig ? inkNotice : '';
    const h = store.active();
    const myKey = h ? A().sync.myKey(h.id) : null;
    const seat = ownSeat(doc);
    const leftMs = playerChoiceLeftMs(doc);
    const reviveBanner = doc.reviveLocked
      ? `<div class="ldg-banner" data-ldg-revive-locked>${esc(LEDGER_WORDS.reviveLockedBanner)}</div>`
      : '';
    const bodyHtml = playerBodyHtml(doc, seat, myKey, pageSig, showInk, leftMs);
    const html = `<div class="ldg-box">${reviveBanner}${bodyHtml}</div>`;
    if (html !== viewHandles.playerHtml) {
      const canDefer = doc.phase === 'hall'
        && doc.pageState === 'verdict'
        && hold.pageSig === pageSig
        && !seat?.locked
        && !(leftMs !== null && leftMs <= 0);
      if (hold.root === el && hold.state.at === 'holding') {
        if (canDefer && hold.btn && hold.btn.isConnected && el.contains(hold.btn)) {
          viewHandles.playerDeferred = true;
        } else {
          cancelHold(true);
          viewHandles.playerDeferred = false;
          viewHandles.playerHtml = html;
          el.innerHTML = html;
        }
      } else {
        viewHandles.playerDeferred = false;
        viewHandles.playerHtml = html;
        el.innerHTML = html;
      }
    } else {
      viewHandles.playerDeferred = false;
    }
    updatePlayerTimer(el, doc);
    syncCountdownTimer();
  }

  function wirePlayer(el) {
    wireHold(el);
    el.addEventListener('submit', e => {
      const form = e.target;
      if (!(form instanceof HTMLFormElement) || !('ldgForm' in form.dataset)) return;
      e.preventDefault();
      const h = store.active();
      const myKey = h ? A().sync.myKey(h.id) : null;
      if (!h || !myKey) return;
      const fd = new FormData(form);
      const promise = String(fd.get('promise') || '').trim();
      const beneficiary = String(fd.get('beneficiary') || '').trim();
      const keepsake = String(fd.get('keepsake') || '').trim();
      if (!promise || !beneficiary || !keepsake) return;

      const itemId = store.id('i');
      const keepsakeGrant = {
        kind: /** @type {const} */ ('adhoc'),
        qty: 1,
        item: {
          name: keepsake.slice(0, 60),
          rar: /** @type {const} */ ('common'),
          type: /** @type {const} */ ('misc'),
          slot: null,
          dice: '',
          bonus: {},
          desc: 'Personal keepsake listed on Bureau Form 14-B.',
          armor: 0,
          resist: 0,
        },
      };
      const w = store.apply('ledger-keepsake', atHunter(h.id, x => fitted(putItem(x, keepsakeGrant, itemId, app.rules()), app.rules())));
      if (!ui.wrote('The Ledger', w)) return;
      const ev = A().sync.event('ledgerForm', {
        by: myKey,
        name: h.name,
        promise,
        beneficiary,
        keepsake,
      });
      if (ev) {
        A().sync.post(ev);
        A().sync.flush();
      }
      ui.toast('The Ledger', LEDGER_WORDS.formFiledNotice, { kind: 'good' });
    });

    el.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b || !el.contains(b)) return;
      if (b.dataset.ldgHold) return;
      if (b.dataset.ldgBluff) {
        const doc = A().sync.doc('ledger');
        const pid = /** @type {import('../core/ledger-types.ts').LedgerPageId} */ (b.dataset.ldgBluff);
        inkPage = doc && doc.active ? `${doc.id}:${doc.pageId}:${doc.pageState}` : '';
        inkNotice = inkHoldsLine(pid);
        renderPlayer(el);
      }
    });
  }

  app.registerPanel({
    view: 'status',
    id: 'ledger',
    tab: 'live',
    title: LEDGER_WORDS.missionTitle,
    order: 5,
    when: () => app.seat() === 'player' && Boolean(A().sync.doc('ledger')?.active),
    mount(el) {
      wirePlayer(el);
      renderPlayer(el);
    },
    update(el) {
      renderPlayer(el);
    },
  });

  // ── GM incoming sealed player events (`ledgerForm`, `ledgerStance`) ──
  app.on('sync:event', ({ event: ev }) => {
    if (app.seat() !== 'gm') return;
    if (ev.type === 'ledgerForm') {
      const p = ev.payload;
      if (!A().sync.once(p.eid, s => recordForm14B(s, {
        key: p.by,
        name: p.name,
        promise: p.promise,
        beneficiary: p.beneficiary,
        keepsake: p.keepsake,
      }))) return;
      app.redraw();
      return;
    }
    if (ev.type === 'ledgerStance') {
      const p = ev.payload;
      const cur = S().ledger;
      if (!cur || cur.id !== p.ledgerId || cur.pages[cur.currentPage].id !== p.page) return;
      if (!A().sync.once(p.eid, s => ledgerRecordStance(s, {
        ...gmCtx(s),
        hunterKey: p.by,
        stance: p.stance,
        via: 'book',
      }))) return;
      A().sync.flush();
      app.redraw();
    }
  });

  // Redraw player panel on room docs update; on GM phone, re-check deadline after each applied poll (late-wake guard).
  app.on('sync:docs', () => {
    if (app.seat() === 'player') app.redraw();
    else armDeadline();
  });

  app.on('change', () => {
    armDeadline();
    syncCountdownTimer();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      cancelHold();
    } else {
      armDeadline();
      tickCountdown();
    }
  });

  armDeadline();
  syncCountdownTimer();

  /** @type {import('../core/api.ts').LedgerApi} */
  app.api.ledger = {
    paint: paintGm,
    start: startLedgerRun,
    summary: () => (S().ledger ? stripHeaderSummary(S().ledger, Date.now()).summary : ''),
  };
}
