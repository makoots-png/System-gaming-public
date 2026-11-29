// ledger.js: The Ledger (first mission, revision 8 + 45 s threat-page timer and 1 s press-and-hold) GM controls and player panel.
// Extends the existing room doc (`DOCS.ledger`), sealed events (`ledgerForm`, `ledgerStance`, `ledgerToll`),
// class offer (`openClassOffer`), and title system (`giveTitle`). Sole save writer: `src/core/ledger.ts`.
import { stepTime } from '../core/day.ts';
import { HOLD_IDLE, holdProgress, holdStep } from '../core/hold.ts';
import { putItem } from '../core/hunter/inventory.ts';
import { capDisplayLevel } from '../core/hunter/progress.ts';
import { fitted } from '../core/hunter/sheet.ts';
import {
  LEDGER_PAGE_META,
  LEDGER_WORDS,
  choiceTimeReadout,
  choiceTimeoutLine,
  clueSvgFor,
  gmHoldCueLine,
  gmMaraSettledCue,
  gmVerdictHelperLine,
  holdCueLine,
  inkHoldsLine,
  invoiceLines,
  outcomeSummaryLine,
  parkGatePayVoidLine,
  pendingResultsLine,
  pierVeteranLine,
  sevenGlyphsSvg,
  stallLineFor,
  stoneMarkText,
  timeoutReceiptLine,
  wipeOutcomeLine,
} from '../core/ledger-copy.ts';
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
  ledgerDefiance,
  ledgerEnd,
  ledgerGrantPierTitle,
  ledgerLeaveDark,
  ledgerNextPage,
  ledgerOpenOfferFor,
  ledgerRecordStance,
  ledgerRuleReading,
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
import { atHunter, isRefused } from '../core/save-step.ts';

/** Reversible Cannery judgment flags rendered on the owner's panel until the hall seals. */
const CANNERY_FLAG_ROWS = [
  ['greerSharedCover', 'Greer shared cover at the dock'],
  ['parkChalkMarked', 'Park floor chalk mark used'],
  ['maraTeaShared', 'Mara shared tea at the cordon'],
  ['seraBondNamed', 'Sera bond named before the gate'],
  ['slabWedge', 'Wedge placed under the stone slab'],
];

/** @param {import('./app.ts').App} app */
export function register(app) {
  const { store, ui } = app;
  const { esc } = ui;
  const A = () => app.api;
  const S = () => store.get();

  // Page-only display memory and gesture/timer handles (registered in tests/lint.test.ts):
  // - inkPage/inkNotice: temporary touch-clause line ("The ink holds...") on the current invoice, never persisted.
  // - gmMethod: GM's current reading method toggle ('known' | 'other') on the active veteran page.
  // - localDone: immediate player completion feedback (chosen or timed out at 0:00) before the next room poll.
  // - hold: active press-and-hold machine state (`src/core/hold.ts`), its button/root, hold timer, fill rAF id, and starting player page signature.
  // - viewHandles: mounted player/GM boxes, last rendered markup and deferred-rebuild flags (skip innerHTML rebuild mid-hold), deadline timer, countdown tick timer, and short-press cue highlight expiry.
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
  let viewHandles = /** @type {{ playerEl: HTMLElement | null; gmBox: HTMLElement | null; playerHtml: string; gmHtml: string; playerDeferred: boolean; gmDeferred: boolean; deadlineTimer: ReturnType<typeof setTimeout> | null; tickTimer: ReturnType<typeof setInterval> | null; cueHotUntil: number }} */ ({
    playerEl: null,
    gmBox: null,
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
.ldg-liens{border:1px solid rgba(255,138,150,.35);background:rgba(36,10,16,.38);padding:10px;display:flex;flex-direction:column;gap:6px}
.ldg-lien-row{font-size:13px;color:#ffd6dc}
.ldg-lien-due{font-family:var(--font-mono);font-size:11px;color:var(--muted);margin-left:6px}
.ldg-stone{border:1px solid var(--line-bright);background:rgba(14,22,34,.75);padding:10px;display:flex;flex-direction:column;gap:4px}
.ldg-stone-row{font-family:var(--font-mono);font-size:13px;color:var(--ice)}
.ldg-verdict{border:1px solid rgba(255,255,255,.2);background:#07090d;color:#edf2f7;padding:14px;display:flex;flex-direction:column;gap:10px}
.ldg-verdict.good{border-color:rgba(77,216,255,.45)}
.ldg-verdict.bad{border-color:rgba(255,93,115,.5)}
.ldg-struck{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:6px;font-size:13px;color:#cbd8e6}
.ldg-speech{margin:0;font-size:15px;line-height:1.5;color:#ffffff}
.ldg-pier-row{border:1px solid var(--line);background:rgba(10,26,46,.55);padding:10px;display:flex;flex-direction:column;gap:4px}
.ldg-pier-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-weight:600}
.ldg-tag{font-family:var(--font-mono);font-size:11px;letter-spacing:.08em;text-transform:uppercase;border:1px solid var(--line);padding:1px 6px;color:var(--cyan-dim)}
.ldg-tag.ret{border-color:rgba(77,216,255,.5);color:var(--cyan)}
.ldg-tag.dead{border-color:rgba(255,93,115,.45);color:#ff9ba8}
.ldg-seven{border:1px solid rgba(255,255,255,.3);background:#05070b;color:#edf2f7;padding:14px;display:flex;flex-direction:column;gap:8px}
.ldg-seven-svg{width:100%;max-width:320px;height:auto;display:block}
.ldg-gm-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.ldg-gm-chk{display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer}
.ldg-gm-seat{border:1px solid var(--line);background:rgba(10,26,46,.45);padding:8px 10px;display:flex;flex-direction:column;gap:6px}
.ldg-gm-meta{font-size:12px;color:var(--cyan-dim);margin:0}
.ldg-undo{font-size:12px;opacity:.85}
.co-stamps{display:flex;gap:8px;flex-wrap:wrap;margin:4px 0 6px}
.co-stamp{font-family:var(--font-mono);font-size:12px;letter-spacing:.1em;text-transform:uppercase;padding:3px 8px;border:1px solid #ff8a96;color:#ffd6dc;background:rgba(70,12,20,.45)}
.co-title-stamp{font-family:var(--font-mono);font-size:12px;letter-spacing:.1em;text-transform:uppercase;padding:3px 8px;border:1px solid #cbd8e6;color:#f5f8fc;background:#0a0d12}
.co-title-stamp.tone-red{border-color:#ff5d73;color:#ff9ba8;background:rgba(90,12,24,.55)}
`);

  /** Collects current remote sheets + local hunters (when alone) as Ledger seat inputs. */
  function tableSeats() {
    const remotes = A().sync.remoteSheets();
    if (remotes.length) {
      return remotes.map(r => ({ key: r.key, name: r.data.name, stats: r.data.stats }));
    }
    return S().hunters.map(h => ({ key: h.id, name: h.name, stats: h.stats }));
  }

  /** Collects remote hunter sheets keyed by SheetKey for toll accounting and stat-fit pools. */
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
    const remoteHunters = remoteHuntersMap();
    /** @type {Record<string, Partial<import('../core/stats.ts').Stats>>} */
    const remoteStats = {};
    for (const [k, h] of Object.entries(remoteHunters)) remoteStats[k] = h.stats;
    return {
      at,
      today,
      R: app.rules(),
      room,
      stamp: room ? A().sync.stamp() : null,
      remoteStats,
      remoteHunters,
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
    if (!run || run.phase !== 'hall') return;
    const page = run.pages[run.currentPage];
    if (!page || page.state !== 'verdict') return;
    const el = box.querySelector('[data-ldg-gm-timer]');
    if (!el) return;
    const left = ledgerChoiceLeftMs(page, Date.now()) ?? 0;
    el.textContent = choiceTimeReadout(left);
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
      viewHandles.gmHtml = '';
      viewHandles.gmDeferred = false;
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

  function paintGm(box) {
    if (!box) return '';
    viewHandles.gmBox = box;
    if (!box.dataset.ldgWired) {
      box.dataset.ldgWired = '1';
      wireGm(box);
    }
    const run = S().ledger;
    if (!run) {
      const seats = tableSeats();
      const seatSummary = seats.length
        ? `Ready seats: ${seats.map(x => x.name).join(', ')}.`
        : 'Join players to the room (or add local hunters) before starting.';
      setGmHtml(box, `<div class="ldg-box" data-ldg-gm-idle>
        <p class="ldg-gm-meta">${esc(seatSummary)}</p>
        <div class="ldg-gm-row"><button type="button" class="primary" data-ldg-start>${esc(LEDGER_WORDS.gmStartButton)}</button></div>
      </div>`);
      syncCountdownTimer();
      return 'Not started';
    }

    if (run.phase === 'cannery') {
      const flagHtml = CANNERY_FLAG_ROWS.map(([key, label]) => {
        const checked = run.canneryFlags[key] ? ' checked' : '';
        return `<label class="ldg-gm-chk"><input type="checkbox" data-ldg-flag="${esc(key)}"${checked}><span>${esc(label)}</span></label>`;
      }).join('');
      const seatRows = run.seats.map(s => {
        const filed = Boolean(s.form.promise || s.form.beneficiary || s.form.keepsake);
        return `<div class="ldg-gm-seat" data-ldg-gm-seat="${esc(s.key)}">
          <div><strong>${esc(s.name)}</strong> <span class="ldg-tag">${filed ? 'Form 14-B filed' : 'Waiting on Form 14-B'}</span></div>
          ${filed ? `<p class="ldg-gm-meta">Promise: ${esc(s.form.promise || 'None')} · Keepsake: ${esc(s.form.keepsake || 'None')}</p>` : ''}
        </div>`;
      }).join('');
      setGmHtml(box, `<div class="ldg-box" data-ldg-gm-phase="cannery">
        <p class="ldg-gm-meta">Cannery flags are reversible until the hall seals.</p>
        <div class="ldg-card">${flagHtml}</div>
        ${seatRows}
        <div class="ldg-gm-row">
          <button type="button" class="primary" data-ldg-seal>${esc(LEDGER_WORDS.gmSealHallButton)}</button>
          <button type="button" class="danger" data-ldg-end>${esc(LEDGER_WORDS.gmResetButton)}</button>
        </div>
      </div>`);
      syncCountdownTimer();
      return 'Cannery';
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
              .filter(s => Boolean(prev.stoneMarks[s.key]))
              .map(s => `<div class="ldg-stone-row">${esc(stoneMarkText(s.name, prev.stoneMarks[s.key]))}</div>`)
              .join('');
            prevSettledHtml = `<div class="ldg-card" data-ldg-gm-settled="${esc(prev.id)}">
              <p class="ldg-gm-meta">${esc(prevMeta.fullName)} settled: <strong>${esc(prev.outcome)}</strong></p>
              ${prevStone ? `<div class="ldg-stone"><div class="lbl">${esc(LEDGER_WORDS.stoneHeading)}</div>${prevStone}</div>` : ''}
            </div>`;
          }
        }
        controlsHtml = `${prevSettledHtml}<div class="ldg-card" data-ldg-gm-reading>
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
        const seatControls = run.seats.map(s => {
          const st = page.stances[s.key];
          const tagText = !st
            ? 'Deciding privately'
            : st.via === 'timeout'
              ? LEDGER_WORDS.gmTimedOutTag
              : `Sealed (${st.stance})`;
          return `<div class="ldg-gm-seat" data-ldg-gm-seat="${esc(s.key)}">
            <div class="ldg-gm-row">
              <strong>${esc(s.name)}</strong>
              <span class="ldg-tag">${esc(tagText)}</span>
            </div>
            ${st ? '' : `<div class="ldg-gm-row">
              ${holdBtnHtml({ holdId: `gm:sign:${s.key}`, cls: 'ldg-hold-sign', attrs: `data-ldg-proxy-sign="${esc(s.key)}"`, label: LEDGER_WORDS.gmProxySign })}
              ${holdBtnHtml({ holdId: `gm:refuse:${s.key}`, cls: 'ldg-hold-refuse', attrs: `data-ldg-proxy-refuse="${esc(s.key)}"`, label: LEDGER_WORDS.gmProxyRefuse })}
              ${holdBtnHtml({ holdId: `gm:absent:${s.key}`, cls: 'ldg-hold-refuse', attrs: `data-ldg-proxy-absent="${esc(s.key)}"`, label: LEDGER_WORDS.gmMarkAbsent })}
            </div>`}
          </div>`;
        }).join('');
        controlsHtml = `<div class="ldg-card" data-ldg-gm-verdict>
          <div class="ldg-gm-timer" data-ldg-gm-timer></div>
          <p class="ldg-gm-meta">${esc(gmVerdictHelperLine(page.id))}</p>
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
          .filter(s => Boolean(page.stoneMarks[s.key]))
          .map(s => `<div class="ldg-stone-row">${esc(stoneMarkText(s.name, page.stoneMarks[s.key]))}</div>`)
          .join('');
        const maraCueHtml = page.id === 'mara' && page.outcome !== 'not-offered'
          ? `<p class="ldg-gm-meta" data-ldg-gm-mara-cue>${esc(gmMaraSettledCue())}</p>`
          : '';
        controlsHtml = `<div class="ldg-card" data-ldg-gm-resolved>
          <p class="ldg-gm-meta">Page outcome: <strong>${esc(page.outcome)}</strong></p>
          ${page.coldLine ? `<p class="ldg-cold">${esc(page.coldLine)}</p>` : ''}
          ${stoneHtml ? `<div class="ldg-stone"><div class="lbl">${esc(LEDGER_WORDS.stoneHeading)}</div>${stoneHtml}</div>` : ''}
          ${maraCueHtml}
          <div class="ldg-gm-row">
            ${run.currentPage < 3 ? `<button type="button" class="primary" data-ldg-next-page>${esc(LEDGER_WORDS.gmNextPageButton)}</button>` : ''}
            ${canUndo ? `<button type="button" class="ldg-undo" data-ldg-undo>${esc(LEDGER_WORDS.gmUndoButton)}</button>` : ''}
          </div>
        </div>`;
      }

      setGmHtml(box, `<div class="ldg-box" data-ldg-gm-phase="hall" data-ldg-page="${esc(page.id)}">
        <div class="ldg-card">
          <div><strong>Page ${run.currentPage + 1} of 4: ${esc(meta.fullName)}</strong> <span class="ldg-tag">${esc(page.state)}</span></div>
          <p class="ldg-death">${esc(deathText)}</p>
          <p class="ldg-gm-meta">${esc(meta.formSummary)}</p>
        </div>
        ${controlsHtml}
        <div class="ldg-gm-row">
          <button type="button" class="danger" data-ldg-wipe>${esc(LEDGER_WORDS.gmWipeButton)}</button>
        </div>
      </div>`, page.state === 'verdict');
      updateGmTimer(box);
      syncCountdownTimer();
      return `Hall · Page ${run.currentPage + 1} (${meta.shortName})`;
    }

    if (run.phase === 'dark') {
      const ending = partyEndingOf(run);
      const anyOther = run.pages.some(p => p.readMethod === 'other');
      const headTiltNote = (run.bookDamaged || run.termsChallenged || anyOther || run.canneryFlags.slabWedge)
        ? 'GM note: One unscripted public act occurred. Deliver the single unremarked head tilt once in the good-entity scene (never explain it).'
        : 'GM note: No unscripted public act recorded for head tilt.';
      const seraPage = run.pages[3];
      const seraStoneRows = run.seats
        .filter(s => Boolean(seraPage.stoneMarks[s.key]))
        .map(s => `<div class="ldg-stone-row">${esc(stoneMarkText(s.name, seraPage.stoneMarks[s.key]))}</div>`)
        .join('');
      const endingHtml = `<div class="ldg-card" data-ldg-gm-ending>
        <div class="lbl">Hall ending cues</div>
        <p class="ldg-gm-meta" data-ldg-cue-kneel>Kneel: ${ending.kneel ? 'Yes' : 'No'}</p>
        <p class="ldg-gm-meta" data-ldg-cue-honor>Honor guard: ${ending.honorGuard ? 'Yes' : 'No'}</p>
        <p class="ldg-gm-meta" data-ldg-cue-sentinels>Sentinels: ${ending.sentinels}</p>
        <p class="ldg-gm-meta" data-ldg-cue-light>Sera light: ${esc(ending.seraLight ?? 'none')}</p>
      </div>`;
      const verdictRows = run.seats.map(s => {
        const v = run.verdicts[s.key];
        if (!v) return '';
        return `<div class="ldg-gm-seat" data-ldg-gm-verdict-row="${esc(s.key)}">
          <div><strong>${esc(v.hunterName)}</strong> <span class="ldg-tag">${esc(v.path)}</span>${v.title ? ` <span class="ldg-tag ret">${esc(v.title)}</span>` : ''}${v.wrongStamp ? ` <span class="ldg-tag dead">${esc(v.wrongStamp)}</span>` : ''}</div>
          <p class="ldg-gm-meta">Offer pool: ${esc(v.offerPool.join(', ') || 'None')}</p>
        </div>`;
      }).join('');
      setGmHtml(box, `<div class="ldg-box" data-ldg-gm-phase="dark">
        <p class="ldg-gm-meta">Private struck-lien verdicts and final speeches are on each player's phone. Clean readings: ${ending.read} of 3.</p>
        <p class="ldg-gm-meta">${esc(headTiltNote)}</p>
        ${endingHtml}
        ${seraStoneRows ? `<div class="ldg-stone" data-ldg-gm-sera-stone><div class="lbl">${esc(LEDGER_PAGE_META.sera.fullName)} · ${esc(LEDGER_WORDS.stoneHeading)}</div>${seraStoneRows}</div>` : ''}
        ${verdictRows}
        <div class="ldg-gm-row">
          <button type="button" class="primary" data-ldg-leave-dark>${esc(LEDGER_WORDS.gmLeaveDarkButton)}</button>
        </div>
      </div>`);
      syncCountdownTimer();
      return 'Dark room';
    }

    if (run.phase === 'pier') {
      const remotes = remoteHuntersMap();
      const pierHtml = LEDGER_VETERAN_PAGES.map((vid, idx) => {
        const returned = run.pages[idx].outcome === 'saved';
        return `<div class="ldg-pier-row">
          <div class="ldg-pier-head"><span>${esc(LEDGER_PAGE_META[vid].fullName)}</span><span class="ldg-tag ${returned ? 'ret' : 'dead'}">${returned ? 'Returned' : 'Did not return'}</span></div>
          <p class="ldg-gm-meta">${esc(pierVeteranLine(vid, returned, run.canneryFlags))}</p>
        </div>`;
      }).join('');
      const parkPaid = run.pages[1].paid;
      const gatePayVoidRows = run.seats
        .filter(s => {
          const p = parkPaid[s.key];
          return Boolean(p && p.page === 'park' && p.gatePayVoid);
        })
        .map(s => `<p class="ldg-gm-meta" data-ldg-gm-gate-pay-void="${esc(s.key)}">${esc(parkGatePayVoidLine(s.name))}</p>`)
        .join('');
      const offerRows = run.seats.map(s => {
        const v = run.verdicts[s.key];
        if (!v) return '';
        const h = S().hunters.find(x => x.id === s.key) ?? remotes[s.key] ?? null;
        const goldDelta = run.pages.reduce((sum, pg) => (
          pg.outcome === 'refused' && pg.stances[s.key]?.stance === 'refuse'
            ? sum + LEDGER_PAGE_META[pg.id].refusalPayout.gold
            : sum
        ), 0);
        const heldCls = Object.entries(S().classHolders.held).find(([, entry]) => (
          entry && (
            (entry.kind === 'local' && entry.hunterId === s.key)
            || (entry.kind === 'remote' && entry.sheetKey === s.key)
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
        const activeTag = run.activeOfferKey === s.key ? ' <span class="ldg-tag ret">Active offer</span>' : '';
        return `<div class="ldg-gm-seat" data-ldg-gm-offer="${esc(s.key)}">
          <div><strong>${esc(v.hunterName)}</strong> <span class="ldg-tag">${esc(v.path)}</span>${activeTag}</div>
          <p class="ldg-gm-meta">${esc(summary)}</p>
          <p class="ldg-gm-meta">Pool: ${esc(v.offerPool.join(', ') || 'None')}</p>
          <div class="ldg-gm-row">
            <button type="button" class="primary" data-ldg-open-offer="${esc(s.key)}"${v.path === 'none' ? ' disabled' : ''}>${esc(LEDGER_WORDS.gmOpenOfferButton)}</button>
            ${v.title ? `<button type="button" data-ldg-grant-title="${esc(s.key)}"${v.titleGranted ? ' disabled' : ''}>${esc(v.titleGranted ? `${v.title} granted` : `${LEDGER_WORDS.gmGrantTitleButton} (${v.title})`)}</button>` : ''}
          </div>
        </div>`;
      }).join('');
      setGmHtml(box, `<div class="ldg-box" data-ldg-gm-phase="pier">
        <p class="ldg-gm-meta">Deliver class offers one hunter at a time. The first offer lifts the table Cap chip to Cap: none.</p>
        ${gatePayVoidRows ? `<div class="ldg-card" data-ldg-gm-gate-pay>${gatePayVoidRows}</div>` : ''}
        ${pierHtml}
        ${offerRows}
        <div class="ldg-gm-row">
          <button type="button" data-ldg-seven${run.sevenNamesShown ? ' disabled' : ''}>${esc(LEDGER_WORDS.gmShowSevenButton)}</button>
          <button type="button" class="danger" data-ldg-end>${esc(LEDGER_WORDS.gmFinishButton)}</button>
        </div>
      </div>`);
      syncCountdownTimer();
      return 'Pier';
    }

    // Wipe phase
    const firstHunter = S().hunters[0] ?? A().sync.remoteSheets()[0]?.data ?? null;
    setGmHtml(box, `<div class="ldg-box" data-ldg-gm-phase="wipe">
      <p class="ldg-gm-meta">${esc(wipeOutcomeLine(capLabelFor(firstHunter), { includeLiens: true }))}</p>
      <div class="ldg-gm-row">
        <button type="button" class="danger" data-ldg-end>${esc(LEDGER_WORDS.gmFinishButton)}</button>
      </div>
    </div>`);
    syncCountdownTimer();
    return 'Wipe';
  }

  function wireGm(box) {
    wireHold(box);
    box.addEventListener('change', e => {
      const t = e.target;
      if (t instanceof HTMLInputElement && t.dataset.ldgFlag) {
        const flag = /** @type {keyof import('../core/ledger-types.ts').LedgerCanneryFlags} */ (t.dataset.ldgFlag);
        gmStep('ledger-flag', s => setCanneryFlag(s, flag, t.checked));
      }
    });
    box.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b || !box.contains(b)) return;
      if (b.dataset.ldgHold) return;
      if ('ldgStart' in b.dataset) {
        const room = app.seat() === 'gm' ? A().sync.room() : null;
        gmStep('ledger-start', s => startLedger(s, { at: new Date().toISOString(), room, R: app.rules(), seats: tableSeats() }).save, 'The Ledger started.');
        return;
      }
      if ('ldgSeal' in b.dataset) {
        gmStep('ledger-seal', s => sealHall(s, { at: new Date().toISOString(), R: app.rules(), seats: tableSeats() }), 'Hall sealed. Page 1 opened.');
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
          return ledgerLeaveDark(s, { at: ctx.at, R: ctx.R, room: ctx.room, stamp: ctx.stamp });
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
      const ownLiens = doc.liens.filter(l => l.hunterKey === myKey);
      const liensHtml = ownLiens.length
        ? `<div class="ldg-liens" data-ldg-liens>
            <div class="lbl">Pending claims</div>
            ${ownLiens.map(l => `<div class="ldg-lien-row" data-ldg-lien="${esc(l.page)}"><strong>${esc(l.personName)}:</strong> ${esc(l.bluffText)}<span class="ldg-lien-due">${esc(l.dueText)}</span></div>`).join('')}
          </div>`
        : '';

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
        </div>${liensHtml}`;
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
              <p class="ldg-pending" data-ldg-pending>${esc(pendingResultsLine(doc.pageId))}</p>
            </div>${liensHtml}`;
          }
          // After Sera (Page 4): no next page, dark-room wait card.
          const waitLine = timedOutHere ? LEDGER_WORDS.seraWaitTimedOut : LEDGER_WORDS.seraWaitSealed;
          return `<div class="ldg-iso" data-ldg-sera-wait data-ldg-locked>
            <div class="ldg-iso-tag">${esc(LEDGER_WORDS.privateHeader)}</div>
            ${timeoutHtml}
            <p class="ldg-death">${esc(waitLine)}</p>
          </div>${liensHtml}`;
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
        </div>${liensHtml}`;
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
        </div>${liensHtml}`;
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
      </div>${liensHtml}`;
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
          ${verdict.struckLines.length ? `<ul class="ldg-struck">${verdict.struckLines.map(line => `<li>${esc(line)}</li>`).join('')}</ul>` : ''}
          ${verdict.bookAdmission.length ? `<div class="ldg-card">${verdict.bookAdmission.map(line => `<p class="ldg-death">${esc(line)}</p>`).join('')}</div>` : ''}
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

      const keepsakeItemId = store.id('i');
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
      const w = store.apply('ledger-keepsake', atHunter(h.id, x => fitted(putItem(x, keepsakeGrant, keepsakeItemId, app.rules()), app.rules())));
      if (!ui.wrote('The Ledger', w)) return;
      const ev = A().sync.event('ledgerForm', {
        by: myKey,
        name: h.name,
        promise,
        beneficiary,
        keepsake,
        keepsakeItemId,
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
    title: LEDGER_WORDS.missionTitle,
    jump: 'Ledger',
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
        keepsakeItemId: p.keepsakeItemId,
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
  };
}
