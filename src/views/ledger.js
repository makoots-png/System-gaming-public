// ledger.js: The Ledger (first mission, revision 8) GM controls and player panel.
// Extends the existing room doc (`DOCS.ledger`), sealed events (`ledgerForm`, `ledgerStance`, `ledgerToll`),
// class offer (`openClassOffer`), and title system (`giveTitle`). Sole save writer: `src/core/ledger.ts`.
import { stepTime } from '../core/day.ts';
import { putItem } from '../core/hunter/inventory.ts';
import { capDisplayLevel } from '../core/hunter/progress.ts';
import { fitted } from '../core/hunter/sheet.ts';
import {
  LEDGER_PAGE_META,
  LEDGER_WORDS,
  clueSvgFor,
  creepingLineStatus,
  inkHoldsLine,
  invoiceLines,
  outcomeSummaryLine,
  parkGatePayVoidLine,
  pierVeteranLine,
  sevenGlyphsSvg,
  stallLineFor,
  stoneMarkText,
  wipeOutcomeLine,
} from '../core/ledger-copy.ts';
import { LEDGER_LINE_MAX, LEDGER_LINE_STEP_MS, LEDGER_VETERAN_PAGES } from '../core/ledger-types.ts';
import {
  ledgerDefiance,
  ledgerEnd,
  ledgerGrantPierTitle,
  ledgerLeaveDark,
  ledgerLineControl,
  ledgerNextPage,
  ledgerOpenOfferFor,
  ledgerRecordStance,
  ledgerRuleReading,
  ledgerShowSevenNames,
  ledgerStall,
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

  // Page-only display memory (registered in tests/lint.test.ts):
  // - inkPage/inkNotice: temporary touch-clause line ("The ink holds...") on the current invoice, never persisted.
  // - gmMethod: GM's current reading method toggle ('known' | 'other') on the active veteran page.
  // - localLockedPage: immediate player waiting feedback between tapping Sign/Refuse and the next room poll.
  let inkPage = '';
  let inkNotice = '';
  let gmMethod = /** @type {'known' | 'other'} */ ('known');
  let localLockedPage = '';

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
.ldg-line-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-family:var(--font-mono);font-size:12px;color:var(--cyan-dim)}
.ldg-pips{display:flex;gap:4px}
.ldg-pip{width:14px;height:8px;border:1px solid var(--line-bright);background:transparent}
.ldg-pip.on{background:var(--gold,#f5c451);border-color:var(--gold,#f5c451)}
.ldg-pip.full{background:#ff5d73;border-color:#ff5d73}
.ldg-inv{display:flex;flex-direction:column;gap:6px;margin:0;padding:0;list-style:none}
.ldg-inv li{font-size:14px;line-height:1.45}
.ldg-bluff-btn{text-align:left;border:1px dashed rgba(255,138,150,.55);background:rgba(50,12,18,.35);color:#ffd6dc;padding:8px 10px;font-size:14px;cursor:pointer}
.ldg-ink{margin:0;font-family:var(--font-mono);font-size:12px;color:#ffd6dc}
.ldg-stall{margin:0;padding:8px 10px;border-left:2px solid var(--gold,#f5c451);background:rgba(245,196,81,.08);color:#ffe9b0;font-size:13px}
.ldg-cold{margin:0;padding:8px 10px;border:1px solid rgba(255,255,255,.18);background:rgba(12,16,24,.75);color:#dbe7f3;font-size:13px}
.ldg-acts{display:flex;gap:8px;flex-wrap:wrap}
.ldg-acts button{flex:1 1 120px}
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

  /** Renders creeping line pips and status string. */
  function lineBarHtml(step, held) {
    const pips = Array.from({ length: LEDGER_LINE_MAX }, (_, i) => {
      const cls = i < step ? (step >= LEDGER_LINE_MAX ? 'ldg-pip full' : 'ldg-pip on') : 'ldg-pip';
      return `<span class="${cls}" aria-hidden="true"></span>`;
    }).join('');
    return `<div class="ldg-line-bar" data-ldg-line><span>${esc(creepingLineStatus(step, held))}</span><span class="ldg-pips">${pips}</span></div>`;
  }

  // ── GM panel (`app.api.ledger.paint`) ──

  function paintGm(box) {
    if (!box) return '';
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
      box.innerHTML = `<div class="ldg-box" data-ldg-gm-idle>
        <p class="ldg-gm-meta">${esc(seatSummary)}</p>
        <div class="ldg-gm-row"><button type="button" class="primary" data-ldg-start>${esc(LEDGER_WORDS.gmStartButton)}</button></div>
      </div>`;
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
      box.innerHTML = `<div class="ldg-box" data-ldg-gm-phase="cannery">
        <p class="ldg-gm-meta">Cannery flags are reversible until the hall seals.</p>
        <div class="ldg-card">${flagHtml}</div>
        ${seatRows}
        <div class="ldg-gm-row">
          <button type="button" class="primary" data-ldg-seal>${esc(LEDGER_WORDS.gmSealHallButton)}</button>
          <button type="button" class="danger" data-ldg-end>${esc(LEDGER_WORDS.gmResetButton)}</button>
        </div>
      </div>`;
      return 'Cannery';
    }

    if (run.phase === 'hall') {
      const page = run.pages[run.currentPage];
      const meta = LEDGER_PAGE_META[page.id];
      const deathText = page.deathVariant === 'flag' ? meta.deathVariant : meta.deathDefault;
      const canUndo = Boolean(run.undo && run.undo.pageIndex === run.currentPage && Object.keys(page.stances).length === 0);

      let controlsHtml = '';
      if (page.state === 'reading') {
        controlsHtml = `<div class="ldg-card" data-ldg-gm-reading>
          ${lineBarHtml(page.lineStep, page.lineHeld)}
          <div class="ldg-gm-row">
            <button type="button" data-ldg-line-act="${page.lineHeld ? 'resume' : 'hold'}">${esc(page.lineHeld ? LEDGER_WORDS.gmResumeLine : LEDGER_WORDS.gmHoldLine)}</button>
            <button type="button" data-ldg-line-act="nudge"${page.lineStep >= LEDGER_LINE_MAX ? ' disabled' : ''}>${esc(LEDGER_WORDS.gmNudgeLine)}</button>
          </div>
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
          return `<div class="ldg-gm-seat" data-ldg-gm-seat="${esc(s.key)}">
            <div class="ldg-gm-row">
              <strong>${esc(s.name)}</strong>
              <span class="ldg-tag">${st ? `Sealed (${esc(st.stance)})` : 'Deciding privately'}</span>
            </div>
            ${st ? '' : `<div class="ldg-gm-row">
              <button type="button" data-ldg-proxy-sign="${esc(s.key)}">${esc(LEDGER_WORDS.gmProxySign)}</button>
              <button type="button" data-ldg-proxy-refuse="${esc(s.key)}">${esc(LEDGER_WORDS.gmProxyRefuse)}</button>
              <button type="button" data-ldg-proxy-absent="${esc(s.key)}">${esc(LEDGER_WORDS.gmMarkAbsent)}</button>
            </div>`}
          </div>`;
        }).join('');
        controlsHtml = `<div class="ldg-card" data-ldg-gm-verdict>
          <p class="ldg-gm-meta">Isolation active. Results resolve automatically once every active hunter seals.</p>
          ${seatControls}
          <div class="ldg-gm-row">
            <button type="button" data-ldg-stall${page.stalled ? ' disabled' : ''}>${esc(LEDGER_WORDS.gmStallButton)}</button>
            <button type="button" data-ldg-walkaway>${esc(LEDGER_WORDS.gmWalkaway)}</button>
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
        controlsHtml = `<div class="ldg-card" data-ldg-gm-resolved>
          <p class="ldg-gm-meta">Page outcome: <strong>${esc(page.outcome)}</strong></p>
          ${page.coldLine ? `<p class="ldg-cold">${esc(page.coldLine)}</p>` : ''}
          ${stoneHtml ? `<div class="ldg-stone"><div class="lbl">${esc(LEDGER_WORDS.stoneHeading)}</div>${stoneHtml}</div>` : ''}
          <div class="ldg-gm-row">
            ${run.currentPage < 3 ? `<button type="button" class="primary" data-ldg-next-page>${esc(LEDGER_WORDS.gmNextPageButton)}</button>` : ''}
            ${canUndo ? `<button type="button" class="ldg-undo" data-ldg-undo>${esc(LEDGER_WORDS.gmUndoButton)}</button>` : ''}
          </div>
        </div>`;
      }

      box.innerHTML = `<div class="ldg-box" data-ldg-gm-phase="hall" data-ldg-page="${esc(page.id)}">
        <div class="ldg-card">
          <div><strong>Page ${run.currentPage + 1} of 4: ${esc(meta.fullName)}</strong> <span class="ldg-tag">${esc(page.state)}</span></div>
          <p class="ldg-death">${esc(deathText)}</p>
          <p class="ldg-gm-meta">${esc(meta.formSummary)}</p>
        </div>
        ${controlsHtml}
        <div class="ldg-gm-row">
          <button type="button" class="danger" data-ldg-wipe>${esc(LEDGER_WORDS.gmWipeButton)}</button>
        </div>
      </div>`;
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
      box.innerHTML = `<div class="ldg-box" data-ldg-gm-phase="dark">
        <p class="ldg-gm-meta">Private struck-lien verdicts and final speeches are on each player's phone. Clean readings: ${ending.read} of 3.</p>
        <p class="ldg-gm-meta">${esc(headTiltNote)}</p>
        ${endingHtml}
        ${seraStoneRows ? `<div class="ldg-stone" data-ldg-gm-sera-stone><div class="lbl">${esc(LEDGER_PAGE_META.sera.fullName)} · ${esc(LEDGER_WORDS.stoneHeading)}</div>${seraStoneRows}</div>` : ''}
        ${verdictRows}
        <div class="ldg-gm-row">
          <button type="button" class="primary" data-ldg-leave-dark>${esc(LEDGER_WORDS.gmLeaveDarkButton)}</button>
        </div>
      </div>`;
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
      box.innerHTML = `<div class="ldg-box" data-ldg-gm-phase="pier">
        <p class="ldg-gm-meta">Deliver class offers one hunter at a time. The first offer lifts the table Cap chip to Cap: none.</p>
        ${gatePayVoidRows ? `<div class="ldg-card" data-ldg-gm-gate-pay>${gatePayVoidRows}</div>` : ''}
        ${pierHtml}
        ${offerRows}
        <div class="ldg-gm-row">
          <button type="button" data-ldg-seven${run.sevenNamesShown ? ' disabled' : ''}>${esc(LEDGER_WORDS.gmShowSevenButton)}</button>
          <button type="button" class="danger" data-ldg-end>${esc(LEDGER_WORDS.gmFinishButton)}</button>
        </div>
      </div>`;
      return 'Pier';
    }

    // Wipe phase
    const firstHunter = S().hunters[0] ?? A().sync.remoteSheets()[0]?.data ?? null;
    box.innerHTML = `<div class="ldg-box" data-ldg-gm-phase="wipe">
      <p class="ldg-gm-meta">${esc(wipeOutcomeLine(capLabelFor(firstHunter), { includeLiens: true }))}</p>
      <div class="ldg-gm-row">
        <button type="button" class="danger" data-ldg-end>${esc(LEDGER_WORDS.gmFinishButton)}</button>
      </div>
    </div>`;
    return 'Wipe';
  }

  function wireGm(box) {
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
      if ('ldgStart' in b.dataset) {
        const room = app.seat() === 'gm' ? A().sync.room() : null;
        gmStep('ledger-start', s => startLedger(s, { at: new Date().toISOString(), room, R: app.rules(), seats: tableSeats() }).save, 'The Ledger started.');
        return;
      }
      if ('ldgSeal' in b.dataset) {
        gmStep('ledger-seal', s => sealHall(s, { at: new Date().toISOString(), R: app.rules(), seats: tableSeats() }), 'Hall sealed. Page 1 opened.');
        return;
      }
      if (b.dataset.ldgLineAct) {
        const act = /** @type {'hold' | 'resume' | 'nudge'} */ (b.dataset.ldgLineAct);
        gmStep('ledger-line', s => ledgerLineControl(s, act));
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
      if ('ldgWalkaway' in b.dataset) {
        gmStep('ledger-walkaway', s => ledgerWalkaway(s, gmCtx(s)));
        return;
      }
      if ('ldgUndo' in b.dataset) {
        gmStep('ledger-undo', s => ledgerUndo(s), 'Last ruling reversed.');
        return;
      }
      if (b.dataset.ldgProxySign) {
        const key = b.dataset.ldgProxySign;
        gmStep('ledger-stance', s => ledgerRecordStance(s, { ...gmCtx(s), hunterKey: key, stance: 'sign', via: 'proxy' }));
        return;
      }
      if (b.dataset.ldgProxyRefuse) {
        const key = b.dataset.ldgProxyRefuse;
        gmStep('ledger-stance', s => ledgerRecordStance(s, { ...gmCtx(s), hunterKey: key, stance: 'refuse', via: 'proxy' }));
        return;
      }
      if (b.dataset.ldgProxyAbsent) {
        const key = b.dataset.ldgProxyAbsent;
        gmStep('ledger-stance', s => ledgerRecordStance(s, { ...gmCtx(s), hunterKey: key, stance: 'absent', via: 'proxy' }));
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

  function playerBodyHtml(doc, seat, myKey, pageSig, showInk) {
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
        return `<div class="ldg-card" data-ldg-player-reading data-ldg-page="${esc(doc.pageId)}">
          <div class="lbl">${esc(meta.fullName)}</div>
          <p class="ldg-death">${esc(deathText)}</p>
          <p class="ldg-stake">${esc(LEDGER_WORDS.hallStake)}</p>
          ${lineBarHtml(doc.lineStep, doc.lineHeld)}
          <div class="ldg-poem" data-ldg-poem>${poemHtml}</div>
          <div data-ldg-shards="${esc(shardMode)}">${svgHtml}</div>
          ${doc.coldLine ? `<p class="ldg-cold">${esc(doc.coldLine)}</p>` : ''}
        </div>${liensHtml}`;
      }
      if (doc.pageState === 'verdict') {
        const isLocked = Boolean(seat?.locked || localLockedPage === pageSig);
        if (isLocked) {
          return `<div class="ldg-iso" data-ldg-isolation data-ldg-locked>
            <div class="ldg-iso-tag">${esc(LEDGER_WORDS.privateHeader)}</div>
            <div class="lbl">${esc(LEDGER_WORDS.lockedHeader)}</div>
            <p class="ldg-death">${esc(LEDGER_WORDS.lockedBody)}</p>
            ${doc.stalled ? `<p class="ldg-stall" data-ldg-stall-line>${esc(stallLineFor(doc.pageId))}</p>` : ''}
          </div>${liensHtml}`;
        }
        const lines = invoiceLines(doc.pageId);
        const refuseLabel = doc.pageId === 'sera' ? LEDGER_WORDS.closeBookButton : LEDGER_WORDS.refuseButton;
        const seraDeath = doc.pageId === 'sera' ? `<p class="ldg-death">${esc(deathText)}</p>` : '';
        return `<div class="ldg-iso" data-ldg-isolation data-ldg-invoice="${esc(doc.pageId)}">
          <div class="ldg-iso-tag">${esc(LEDGER_WORDS.privateHeader)}</div>
          <div class="lbl">${esc(meta.fullName)}</div>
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
          ${doc.stalled ? `<p class="ldg-stall" data-ldg-stall-line>${esc(stallLineFor(doc.pageId))}</p>` : ''}
          ${doc.coldLine ? `<p class="ldg-cold">${esc(doc.coldLine)}</p>` : ''}
          <div class="ldg-acts">
            <button type="button" class="primary" data-ldg-stance="sign">${esc(LEDGER_WORDS.signButton)}</button>
            <button type="button" data-ldg-stance="refuse">${esc(refuseLabel)}</button>
          </div>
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
      if (verdict) {
        const tone = verdict.speechVoice === 'good' ? 'good' : 'bad';
        return `<div class="ldg-verdict ${tone}" data-ldg-player-verdict>
          <div class="ldg-iso-tag">${esc(LEDGER_WORDS.privateHeader)}</div>
          ${verdict.struckLines.length ? `<ul class="ldg-struck">${verdict.struckLines.map(line => `<li>${esc(line)}</li>`).join('')}</ul>` : ''}
          ${verdict.bookAdmission.length ? `<div class="ldg-card">${verdict.bookAdmission.map(line => `<p class="ldg-death">${esc(line)}</p>`).join('')}</div>` : ''}
          ${verdict.speechLines.map(line => `<p class="ldg-speech">${esc(line)}</p>`).join('')}
          <p class="ldg-gm-meta">${esc(LEDGER_WORDS.darkRoomWaiting)}</p>
        </div>`;
      }
      return `<div class="ldg-card"><p class="ldg-gm-meta">${esc(LEDGER_WORDS.darkRoomWaiting)}</p></div>`;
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
    const doc = A().sync.doc('ledger');
    if (!doc || !doc.active) {
      el.innerHTML = '';
      return;
    }
    const pageSig = `${doc.id}:${doc.pageId}:${doc.pageState}`;
    const showInk = inkPage === pageSig ? inkNotice : '';
    const h = store.active();
    const myKey = h ? A().sync.myKey(h.id) : null;
    const seat = ownSeat(doc);
    const reviveBanner = doc.reviveLocked
      ? `<div class="ldg-banner" data-ldg-revive-locked>${esc(LEDGER_WORDS.reviveLockedBanner)}</div>`
      : '';
    const bodyHtml = playerBodyHtml(doc, seat, myKey, pageSig, showInk);
    el.innerHTML = `<div class="ldg-box">${reviveBanner}${bodyHtml}</div>`;
  }

  function wirePlayer(el) {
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
      if (b.dataset.ldgBluff) {
        const doc = A().sync.doc('ledger');
        const pid = /** @type {import('../core/ledger-types.ts').LedgerPageId} */ (b.dataset.ldgBluff);
        inkPage = doc && doc.active ? `${doc.id}:${doc.pageId}:${doc.pageState}` : '';
        inkNotice = inkHoldsLine(pid);
        renderPlayer(el);
        return;
      }
      if (b.dataset.ldgStance) {
        const doc = A().sync.doc('ledger');
        const h = store.active();
        const myKey = h ? A().sync.myKey(h.id) : null;
        if (!doc || !doc.active || doc.phase !== 'hall' || doc.pageState !== 'verdict' || !h || !myKey) return;
        const stance = b.dataset.ldgStance === 'sign' ? 'sign' : 'refuse';
        const ev = A().sync.event('ledgerStance', {
          by: myKey,
          name: h.name,
          ledgerId: doc.id,
          page: doc.pageId,
          stance,
        });
        if (!ev) return;
        localLockedPage = `${doc.id}:${doc.pageId}:${doc.pageState}`;
        A().sync.post(ev);
        A().sync.flush();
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

  // Redraw player panel when room docs update
  app.on('sync:docs', () => {
    if (app.seat() === 'player') app.redraw();
  });

  // Slow creeping-line clock on the GM's phone during a veteran reading stage (registered in tests/lint.test.ts).
  setInterval(() => {
    if (!app.isGM() || document.visibilityState !== 'visible') return;
    const run = S().ledger;
    if (!run || run.phase !== 'hall') return;
    const page = run.pages[run.currentPage];
    if (!page || page.state !== 'reading' || page.lineHeld || page.lineStep >= LEDGER_LINE_MAX) return;
    gmStep('ledger-line-tick', s => ledgerLineControl(s, 'nudge'));
  }, LEDGER_LINE_STEP_MS);

  /** @type {import('../core/api.ts').LedgerApi} */
  app.api.ledger = {
    paint: paintGm,
  };
}
