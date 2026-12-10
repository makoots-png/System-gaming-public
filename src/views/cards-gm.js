// cards-gm.js: GM-only "Send a card" composer (with "What the players see" preview), Session 1 cue sender,
// and GM tab Cards section (sent cards with "Landed on X of Y phones", Open card for sealed cards, Take back).
// Never imported by player views or wire modules.
import {
  CARD_BOUNDS,
  CARD_KINDS,
  CARD_SKINS,
  CARD_WORDS,
  NPC_CARD_STATUSES,
  shownText,
} from '../core/card.ts';
import { cueToWireCard } from '../core/cue.ts';
import { parseCardId, parseFactKey, parseSheetKey } from '../core/ids.ts';
import { NIGHT_WORDS, nightEnded, nightOf, nightRecapCard, nightRecapDraft, nightReportText } from '../core/night.ts';
import { BACKUP_WORDS, backupSaveErrorWords } from '../core/room-backup.ts';
import { oneOf } from '../core/one-of.ts';
import { visibleLocalHunters } from '../core/party.ts';
import {
  FACT_KEYS_MAX,
  markSentCardGone,
  markSentCardOpened,
  recordSentCard,
  sentLandingCount,
  sentLandingLine,
} from '../core/sent-cards.ts';
import { enter } from './motion.ts';
import { closeWindow, openWindow, trapTab } from './ui.js';

const CSS = `
.cg-win{max-width:560px;width:100%}
.cg-form{display:flex;flex-direction:column;gap:10px}
.cg-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.cg-chk{display:flex;align-items:center;gap:8px;min-height:var(--ctl-h);font-size:var(--fs-13);cursor:pointer}
.cg-chk input{width:20px;height:20px;margin:0;flex:0 0 auto}
.cg-targets{display:flex;flex-wrap:wrap;gap:6px}
.cg-prev{padding:12px;border:1px solid var(--line-bright);display:flex;flex-direction:column;gap:6px}
.cg-prev-paper{background:#181611;border-color:#8d7b58;color:#f3ead7}
.cg-prev-system{background:rgba(6,18,34,.85);border-color:var(--cyan)}
.cg-prev-stone{background:#11151b;border-color:#647589;color:#e4ecf4}
.cg-prev-stamp{background:#160b10;border-color:#d46878;color:#fce8eb}
.cg-prev h4{margin:0;font-size:calc(15px*var(--ts))}
.cg-prev p{margin:0;font-size:var(--fs-13);line-height:1.45;white-space:pre-wrap}
.cg-prev ul{margin:0;padding-left:18px;font-size:var(--fs-13);line-height:1.4}
.cg-list{list-style:none;margin:8px 0 0;padding:0;display:flex;flex-direction:column;gap:8px}
.cg-item{border:1px solid var(--line);background:rgba(10,26,46,.52);padding:10px;display:flex;flex-direction:column;gap:6px}
.cg-item.is-gone{opacity:.6}
.cg-item-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.cg-item-title{font-size:var(--fs-14);font-weight:600;color:var(--ice)}
.cg-meta{font-family:var(--font-mono);font-size:var(--fs-12);color:var(--cyan-dim);margin:0}
.cg-acts{display:flex;gap:8px;flex-wrap:wrap}
.cg-acts button{min-height:var(--ctl-h)}
#gm-cards-list .gm-row button{min-height:var(--ctl-h)}
.nt-sec{display:flex;flex-direction:column;gap:8px}
.nt-sec+.nt-sec{margin-top:6px;padding-top:12px;border-top:1px solid var(--border-1)}
.nt-h{margin:0;font-size:var(--fs-14);font-weight:600;color:var(--ice)}
.nt-hint{margin:0;font-size:var(--fs-13);line-height:1.4;color:var(--muted)}
.nt-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.nt-row button{min-height:var(--ctl-h)}
.nt-msg{margin:0;font-size:var(--fs-13);color:var(--cyan-dim);min-height:1.2em}
.nt-msg.err{color:var(--red)}
.nt-cut{margin:0;padding:8px 10px;border:1px solid rgba(245,196,81,.55);border-radius:var(--radius-2);background:rgba(40,30,10,.3);font-size:var(--fs-13);line-height:1.4;color:#ffe29a}
.nt-report{width:100%;font-family:var(--font-mono);font-size:var(--fs-12);line-height:1.45;padding:10px;border:1px solid var(--border-1);border-radius:var(--radius-2);background:var(--surf-0);color:var(--ice);resize:vertical;white-space:pre-wrap;overflow-wrap:anywhere}
@media (pointer:coarse),(max-width:720px){.nt-row button{min-height:44px}.nt-report{font-size:13px}}
`;

/** @param {import('./app.ts').App} app */
export function register(app) {
  const { store, ui } = app;
  const { esc, h } = ui;
  const A = () => app.api;
  const S = () => store.get();

  ui.css('cards-gm', CSS);

  function roomTimeIso() {
    return new Date(A().sync.serverNow()).toISOString();
  }

  function mintCardId() {
    const st = A().sync.stamp();
    const id = parseCardId(`c-${st.now.toString(36)}`);
    if (!id) throw new Error('could not mint card id');
    return id;
  }

  function parseFactKeyList(raw) {
    const out = [];
    for (const part of String(raw || '').split(/[\s,]+/)) {
      if (out.length >= FACT_KEYS_MAX) break;
      const slug = part.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
      const fk = parseFactKey(slug);
      if (fk && !out.includes(fk)) out.push(fk);
    }
    return out;
  }

  /**
   * Posts a `card` event (if in a room as GM) and records it in `Save.sentCards` with room time and GM-only fact keys.
   * Returns whether the save write succeeded.
   */
  function dispatchCard(opts) {
    const room = app.seat() === 'gm' ? A().sync.room() : null;
    const roomAt = roomTimeIso();
    const cardId = opts.card.id;
    const to = opts.to && opts.to.length ? opts.to : null;
    const ev = A().sync.event('card', {
      ...(to ? { to } : {}),
      card: opts.card,
    });
    if (!ev) {
      ui.toast('Cards', 'This card is too large or incomplete to send.', { kind: 'warning' });
      return false;
    }
    if (room) {
      const posted = A().sync.post(ev);
      if (!posted.ok) {
        ui.toast('Cards', 'Could not send this card to the room.', { kind: 'warning' });
        return false;
      }
    }
    const eventId = ev.payload.eid;

    const ok = ui.wrote('Cards', store.apply('card-sent', s => recordSentCard(s, {
      id: cardId,
      eventId,
      room,
      roomAt,
      to,
      kind: opts.card.kind,
      title: opts.card.title,
      sealed: opts.card.sealed,
      cueId: opts.cueId ?? null,
      factKeys: opts.factKeys ?? [],
      ...(opts.card.sealed && opts.sealedBody !== undefined ? { sealedBody: opts.sealedBody } : {}),
      ...(opts.card.sealed && opts.sealedLines !== undefined ? { sealedLines: opts.sealedLines } : {}),
    })));
    if (ok) {
      ui.toast('Cards', room ? `Card sent: ${opts.card.title}.` : `Card recorded locally: ${opts.card.title}.`, { kind: 'good' });
    }
    return ok;
  }

  /** Sends a Session 1 cue's player-safe card directly to seated room phones (or `targetKeys`). */
  function sendCue(cue, targetKeys = null) {
    if (!app.isGM() || !cue || !cue.card) return false;
    const cardId = mintCardId();
    const to = targetKeys && targetKeys.length ? [...targetKeys] : null;
    const card = cueToWireCard(cue, cardId, { private: to !== null && cue.card.private });
    if (!card) return false;
    return dispatchCard({
      card,
      to,
      cueId: cue.id,
      factKeys: cue.factKeys,
    });
  }

  /** Opens a previously sent sealed card by sending `cardOpen` with its GM-held body and lines. */
  function openSealed(cardId) {
    if (!app.isGM()) return false;
    const entry = S().sentCards.find(c => c.id === cardId);
    if (!entry || entry.gone || !entry.sealed) return false;
    const body = entry.sealedBody ?? shownText('');
    const lines = entry.sealedLines ?? [];
    if (!body.trim() && lines.length === 0) {
      ui.toast('Cards', 'No sealed body is stored for this card.', { kind: 'warning' });
      return false;
    }
    const room = app.seat() === 'gm' ? A().sync.room() : null;
    const roomAt = roomTimeIso();
    const ev = A().sync.event('cardOpen', {
      ...(entry.to ? { to: [...entry.to] } : {}),
      cardId: entry.id,
      body,
      lines,
    });
    if (!ev) {
      ui.toast('Cards', 'Could not build the open message for this card.', { kind: 'warning' });
      return false;
    }
    if (room) {
      const posted = A().sync.post(ev);
      if (!posted.ok) {
        ui.toast('Cards', 'Could not send the open message to the room.', { kind: 'warning' });
        return false;
      }
    }
    const ok = ui.wrote('Cards', store.apply('card-open', s => markSentCardOpened(s, entry.id, ev.payload.eid, roomAt)));
    if (ok) ui.toast('Cards', `Card opened: ${entry.title}.`, { kind: 'good' });
    return ok;
  }

  /** Takes back a previously sent card by sending `cardGone`. */
  function takeBack(cardId) {
    if (!app.isGM()) return false;
    const entry = S().sentCards.find(c => c.id === cardId);
    if (!entry || entry.gone) return false;
    const room = app.seat() === 'gm' ? A().sync.room() : null;
    const ev = A().sync.event('cardGone', {
      ...(entry.to ? { to: [...entry.to] } : {}),
      cardId: entry.id,
    });
    if (!ev) return false;
    if (room) {
      const posted = A().sync.post(ev);
      if (!posted.ok) {
        ui.toast('Cards', 'Could not take back this card.', { kind: 'warning' });
        return false;
      }
    }
    const ok = ui.wrote('Cards', store.apply('card-gone', s => markSentCardGone(s, entry.id)));
    if (ok) ui.toast('Cards', `Card taken back: ${entry.title}.`, { kind: 'info' });
    return ok;
  }

  /** Opens the improvised "Send a card" composer with a live "What the players see" preview. */
  function compose() {
    if (!app.isGM()) return Promise.resolve();
    return new Promise(resolve => {
      const trigger = document.activeElement;
      const remotes = A().sync.remoteSheets();
      const uid = `cg${A().sync.stamp().now.toString(36)}`;
      const kindOpts = CARD_KINDS.map(k => `<option value="${k}"${k === 'handout' ? ' selected' : ''}>${esc(CARD_WORDS.kinds[k])}</option>`).join('');
      const skinOpts = CARD_SKINS.map(sk => `<option value="${sk}"${sk === 'paper' ? ' selected' : ''}>${esc(CARD_WORDS.skins[sk])}</option>`).join('');
      const statusOpts = NPC_CARD_STATUSES.map(st => `<option value="${st}">${esc(CARD_WORDS.npcStatuses[st])}</option>`).join('');
      const targetsHtml = remotes.length
        ? `<div class="cg-targets" data-cg-targets hidden>${remotes.map(r => `<label class="cg-chk"><input type="checkbox" value="${esc(r.key)}" data-cg-who><span>${esc(r.data.name)}</span></label>`).join('')}</div>`
        : '';

      const el = h(`<div class="overlay sys-overlay show">
        <div class="sys-window dlg-plain k-info dlg-form cg-win" role="dialog" aria-modal="true" aria-labelledby="${uid}-t">
          <h2 class="n-big sys-title" id="${uid}-t">Send a card</h2>
          <div class="cg-form">
            <div class="cg-grid">
              ${ui.field('Card type', `<select data-cg-kind>${kindOpts}</select>`)}
              ${ui.field('Look', `<select data-cg-skin>${skinOpts}</select>`)}
            </div>
            <div data-cg-npc-wrap hidden>
              ${ui.field('Person status', `<select data-cg-npc-status>${statusOpts}</select>`)}
            </div>
            ${remotes.length ? `<div class="cg-grid">
              ${ui.field('Send to', `<select data-cg-audience><option value="all" selected>Everyone in room</option><option value="sel">Selected hunters (private)</option></select>`)}
              <div></div>
            </div>${targetsHtml}` : ''}
            ${ui.field('Title', `<input type="text" data-cg-title maxlength="${CARD_BOUNDS.title}" autocomplete="off">`)}
            ${ui.field('Speaker or source (optional)', `<input type="text" data-cg-voice maxlength="${CARD_BOUNDS.voice}" autocomplete="off">`)}
            ${ui.field('Text', `<textarea data-cg-body rows="4" maxlength="${CARD_BOUNDS.body}"></textarea>`)}
            ${ui.field('Extra lines, one per line (optional)', `<textarea data-cg-lines rows="2"></textarea>`)}
            <label class="cg-chk"><input type="checkbox" data-cg-sealed><span>Send sealed (cover only until you open it)</span></label>
            <div data-cg-openwhen-wrap hidden>
              ${ui.field('What opens it (shown on cover)', `<input type="text" data-cg-openwhen maxlength="${CARD_BOUNDS.openWhen}" autocomplete="off">`)}
            </div>
            ${ui.field('Fact keys for GM record (optional, never sent to players)', `<input type="text" data-cg-facts placeholder="hilt-wrap, pim-revive" autocomplete="off">`)}
            <div class="lbl">What the players see</div>
            <div class="cg-prev cg-prev-paper" data-cg-prev></div>
            <div class="sys-err" role="alert" data-cg-err></div>
          </div>
          <div class="sys-actions dlg-actions">
            <button type="button" data-cg-cancel>Cancel</button>
            <button type="button" class="primary" data-cg-send>Send card</button>
          </div>
        </div>
      </div>`);

      const win = /** @type {HTMLElement} */ (el.firstElementChild);
      const q = sel => win.querySelector(sel);
      const kindEl = /** @type {HTMLSelectElement} */ (q('[data-cg-kind]'));
      const skinEl = /** @type {HTMLSelectElement} */ (q('[data-cg-skin]'));
      const npcWrap = /** @type {HTMLElement} */ (q('[data-cg-npc-wrap]'));
      const npcStatusEl = /** @type {HTMLSelectElement} */ (q('[data-cg-npc-status]'));
      const audEl = /** @type {HTMLSelectElement | null} */ (q('[data-cg-audience]'));
      const targetsEl = /** @type {HTMLElement | null} */ (q('[data-cg-targets]'));
      const titleEl = /** @type {HTMLInputElement} */ (q('[data-cg-title]'));
      const voiceEl = /** @type {HTMLInputElement} */ (q('[data-cg-voice]'));
      const bodyEl = /** @type {HTMLTextAreaElement} */ (q('[data-cg-body]'));
      const linesEl = /** @type {HTMLTextAreaElement} */ (q('[data-cg-lines]'));
      const sealedEl = /** @type {HTMLInputElement} */ (q('[data-cg-sealed]'));
      const openWhenWrap = /** @type {HTMLElement} */ (q('[data-cg-openwhen-wrap]'));
      const openWhenEl = /** @type {HTMLInputElement} */ (q('[data-cg-openwhen]'));
      const factsEl = /** @type {HTMLInputElement} */ (q('[data-cg-facts]'));
      const prevEl = /** @type {HTMLElement} */ (q('[data-cg-prev]'));
      const errEl = /** @type {HTMLElement} */ (q('[data-cg-err]'));

      const close = () => {
        closeWindow(me);
        if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
        resolve(undefined);
      };

      const linesFromInput = () => linesEl.value
        .split('\n')
        .map(s => s.trim().slice(0, CARD_BOUNDS.line))
        .filter(Boolean)
        .slice(0, CARD_BOUNDS.linesMax);

      function updatePreview() {
        const kind = oneOf(kindEl.value, CARD_KINDS, 'handout');
        const skin = oneOf(skinEl.value, CARD_SKINS, 'paper');
        const sealed = sealedEl.checked;
        npcWrap.hidden = kind !== 'npc';
        openWhenWrap.hidden = !sealed;
        if (targetsEl && audEl) targetsEl.hidden = audEl.value !== 'sel';
        prevEl.className = `cg-prev cg-prev-${skin}`;
        const title = titleEl.value.trim() || 'Untitled card';
        const voice = voiceEl.value.trim();
        const body = bodyEl.value.trim();
        const lines = linesFromInput();
        const openWhen = openWhenEl.value.trim();
        const inner = sealed
          ? `<p><strong>${esc(CARD_WORDS.sealedBadge)}</strong></p><p>${esc(openWhen ? `${CARD_WORDS.openWhenPrefix}${openWhen}` : CARD_WORDS.sealedBodyFallback)}</p>`
          : `${body ? `<p>${esc(body)}</p>` : ''}${lines.length ? `<ul>${lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}${!body && !lines.length ? '<p class="empty">Enter card text above.</p>' : ''}`;
        prevEl.innerHTML = `<h4>${esc(title)}</h4>${voice ? `<p class="jr-voice">${esc(voice)}</p>` : ''}${inner}`;
      }

      const me = openWindow('story', () => {
        document.body.appendChild(el);
        return { root: el, win };
      }, e => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
        if (e.key === 'Tab') trapTab(e, win);
      });

      win.addEventListener('input', () => { errEl.textContent = ''; updatePreview(); });
      win.addEventListener('change', () => { errEl.textContent = ''; updatePreview(); });
      el.addEventListener('click', e => {
        if (e.target === el) { close(); return; }
        const b = /** @type {Element | null} */ (e.target)?.closest?.('button');
        if (!b || !win.contains(b)) return;
        if ('cgCancel' in b.dataset) { close(); return; }
        if ('cgSend' in b.dataset) {
          const title = titleEl.value.trim().slice(0, CARD_BOUNDS.title);
          const body = bodyEl.value.trim().slice(0, CARD_BOUNDS.body);
          const lines = linesFromInput().map(shownText);
          const sealed = sealedEl.checked;
          if (!title) { errEl.textContent = 'Enter a title for this card.'; titleEl.focus(); return; }
          if (!body && lines.length === 0) {
            errEl.textContent = sealed ? 'Enter the sealed text to reveal when you open this card.' : 'Enter text or at least one line for this card.';
            bodyEl.focus();
            return;
          }
          let to = null;
          let isPrivate = false;
          if (audEl && audEl.value === 'sel') {
            const checked = [...win.querySelectorAll('[data-cg-who]:checked')]
              .map(el2 => parseSheetKey(el2.value))
              .filter(Boolean);
            if (!checked.length) { errEl.textContent = 'Select at least one hunter.'; return; }
            to = checked;
            isPrivate = true;
          }
          const kind = oneOf(kindEl.value, CARD_KINDS, 'handout');
          const skin = oneOf(skinEl.value, CARD_SKINS, 'paper');
          const voice = voiceEl.value.trim().slice(0, CARD_BOUNDS.voice);
          const npcStatus = kind === 'npc' ? oneOf(npcStatusEl.value, NPC_CARD_STATUSES, 'alive') : undefined;
          const cardId = mintCardId();
          const base = {
            id: cardId,
            kind,
            skin,
            title: shownText(title),
            ...(voice ? { voice: shownText(voice) } : {}),
            ...(npcStatus ? { npcStatus } : {}),
            private: isPrivate,
          };
          const wireCard = sealed
            ? { ...base, sealed: true, openWhen: shownText(openWhenEl.value.trim().slice(0, CARD_BOUNDS.openWhen)) }
            : { ...base, sealed: false, body: shownText(body), lines };
          const factKeys = parseFactKeyList(factsEl.value);
          if (dispatchCard({
            card: wireCard,
            to,
            factKeys,
            ...(sealed ? { sealedBody: shownText(body), sealedLines: lines } : {}),
          })) {
            close();
          }
        }
      });

      updatePreview();
      void enter(win);
      void enter(el, 'fade');
      titleEl.focus();
    });
  }

  /** Opens the GM "End the night" modal: fact-filled Journal recap card sender and copyable GM night report. */
  function endNight() {
    if (!app.isGM()) return Promise.resolve();
    return new Promise(resolve => {
      const trigger = document.activeElement;
      const room = app.seat() === 'gm' ? A().sync.room() : null;
      const remotes = A().sync.remoteSheets();
      const nowIso = roomTimeIso();
      const summary = nightOf(S(), S().world.session, { sheets: remotes, R: app.rules(), nowIso });
      const draft = nightRecapDraft(summary);
      const reportText = nightReportText(summary);
      const cardId = mintCardId();
      let modalBackup = /** @type {boolean | null} */ (null);
      let sentOnce = false;
      const uid = `nt${A().sync.stamp().now.toString(36)}`;
      const sendLabel = room ? NIGHT_WORDS.sendRoom : NIGHT_WORDS.sendLocal;
      const cutHtml = summary.cut.length > 0
        ? `<p class="nt-cut" data-nt-cut>${esc(NIGHT_WORDS.cutNotice(summary.cut))}</p>`
        : '';

      const el = h(`<div class="overlay sys-overlay show">
        <div class="sys-window dlg-plain k-info dlg-form cg-win" role="dialog" aria-modal="true" aria-labelledby="${uid}-t" data-end-night-dialog>
          <h2 class="n-big sys-title" id="${uid}-t">${esc(NIGHT_WORDS.title(summary.session))}</h2>
          <div class="cg-form">
            <section class="nt-sec" aria-labelledby="${uid}-recap-h">
              <h3 class="nt-h" id="${uid}-recap-h">${esc(NIGHT_WORDS.recapSection)}</h3>
              <p class="nt-hint">${esc(NIGHT_WORDS.recapHint)}</p>
              ${ui.field(NIGHT_WORDS.titleLabel, `<input type="text" data-nt-title maxlength="${CARD_BOUNDS.title}" autocomplete="off">`)}
              ${ui.field(NIGHT_WORDS.noteLabel, `<textarea data-nt-note rows="2" maxlength="${CARD_BOUNDS.body}" placeholder="${esc(NIGHT_WORDS.notePlaceholder)}"></textarea>`)}
              ${cutHtml}
              <div class="lbl">${esc(NIGHT_WORDS.previewLabel)}</div>
              <div class="cg-prev cg-prev-system" data-nt-prev></div>
              <div class="nt-row">
                <button type="button" class="primary" data-nt-send>${esc(sendLabel)}</button>
              </div>
              <p class="nt-msg" role="status" data-nt-send-msg></p>
            </section>
            <section class="nt-sec" aria-labelledby="${uid}-report-h">
              <h3 class="nt-h" id="${uid}-report-h">${esc(NIGHT_WORDS.reportSection)}</h3>
              <p class="nt-hint">${esc(NIGHT_WORDS.reportHint)}</p>
              <textarea class="nt-report" data-nt-report readonly rows="10" aria-label="${esc(NIGHT_WORDS.reportSection)}"></textarea>
              <div class="nt-row">
                <button type="button" data-nt-copy>${esc(NIGHT_WORDS.copyReport)}</button>
              </div>
              <p class="nt-msg" role="status" data-nt-copy-msg></p>
            </section>
          </div>
          <div class="sys-actions dlg-actions">
            <button type="button" data-nt-close>${esc(NIGHT_WORDS.close)}</button>
          </div>
        </div>
      </div>`);

      const win = /** @type {HTMLElement} */ (el.firstElementChild);
      const q = sel => win.querySelector(sel);
      const titleEl = /** @type {HTMLInputElement} */ (q('[data-nt-title]'));
      const noteEl = /** @type {HTMLTextAreaElement} */ (q('[data-nt-note]'));
      const prevEl = /** @type {HTMLElement} */ (q('[data-nt-prev]'));
      const sendBtn = /** @type {HTMLButtonElement} */ (q('[data-nt-send]'));
      const sendMsgEl = /** @type {HTMLElement} */ (q('[data-nt-send-msg]'));
      const reportEl = /** @type {HTMLTextAreaElement} */ (q('[data-nt-report]'));
      const copyMsgEl = /** @type {HTMLElement} */ (q('[data-nt-copy-msg]'));

      titleEl.value = draft.title;
      reportEl.value = reportText;

      const close = () => {
        closeWindow(me);
        if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
        resolve(undefined);
      };

      function updatePreview() {
        const title = titleEl.value.trim() || draft.title;
        const note = noteEl.value.trim();
        const body = note || (draft.lines.length === 0 ? NIGHT_WORDS.emptyRecapBody : '');
        const linesHtml = draft.lines.length
          ? `<ul>${draft.lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>`
          : '';
        prevEl.innerHTML = `<h4>${esc(title)}</h4>${body ? `<p>${esc(body)}</p>` : ''}${linesHtml}`;
      }

      async function copyReport() {
        copyMsgEl.classList.remove('err');
        try {
          if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            await navigator.clipboard.writeText(reportText);
            copyMsgEl.textContent = NIGHT_WORDS.copied;
            return;
          }
        } catch { /* fall back to textarea select copy */ }
        try {
          reportEl.focus();
          reportEl.select();
          const ok = document.execCommand && document.execCommand('copy');
          if (ok) {
            copyMsgEl.textContent = NIGHT_WORDS.copied;
            return;
          }
        } catch { /* show manual copy guidance */ }
        copyMsgEl.classList.add('err');
        copyMsgEl.textContent = NIGHT_WORDS.copyFailed;
      }

      function sendRecap() {
        if (sendBtn.disabled) return;
        sendMsgEl.classList.remove('err');
        if (modalBackup === null) modalBackup = store.backupNow('session-end');
        const backup = modalBackup;
        const wireCard = nightRecapCard(summary, {
          id: cardId,
          title: titleEl.value,
          note: noteEl.value,
        });
        const ev = A().sync.event('card', { card: wireCard });
        if (!ev) {
          sendMsgEl.classList.add('err');
          sendMsgEl.textContent = NIGHT_WORDS.tooLarge;
          return;
        }
        const liveRoom = app.seat() === 'gm' ? A().sync.room() : null;
        if (liveRoom) {
          const posted = A().sync.post(ev);
          if (!posted.ok) {
            sendMsgEl.classList.add('err');
            sendMsgEl.textContent = NIGHT_WORDS.postFailed;
            return;
          }
        }
        const roomAt = roomTimeIso();
        const localHunterIds = visibleLocalHunters(S().hunters, { hasRemotes: remotes.length > 0, R: app.rules() }).map(x => x.id);
        const stamp = { at: roomAt, cap: app.rules().logCap };
        const ok = ui.wrote(NIGHT_WORDS.button, store.apply('night-end', s => nightEnded(
          recordSentCard(s, {
            id: cardId,
            eventId: ev.payload.eid,
            room: liveRoom,
            roomAt,
            to: null,
            kind: wireCard.kind,
            title: wireCard.title,
            sealed: false,
            cueId: null,
            factKeys: [],
          }),
          { card: wireCard, localHunterIds, roomAt, summary, backup, stamp, logEnd: !sentOnce },
        )));
        if (ok) {
          sentOnce = true;
          sendBtn.disabled = true;
          sendBtn.textContent = liveRoom ? NIGHT_WORDS.sentRoomBtn : NIGHT_WORDS.sentLocalBtn;
          const msg = liveRoom ? NIGHT_WORDS.sentRoom(summary.session, backup) : NIGHT_WORDS.sentLocal(summary.session, backup);
          sendMsgEl.textContent = msg;
          ui.toast(NIGHT_WORDS.button, msg, { kind: 'good' });
          if (liveRoom) {
            void A().sync.backupRoom('session-end').then(res => {
              const err = 'kind' in res ? backupSaveErrorWords(res.kind) : null;
              if (sendMsgEl.isConnected) {
                sendMsgEl.classList.toggle('err', err !== null);
                sendMsgEl.textContent = err === null ? `${msg} ${BACKUP_WORDS.sessionSaved}` : `${msg} ${err}`;
              } else if (err !== null) {
                ui.toast(BACKUP_WORDS.heading, err, { kind: 'warning' });
              }
            });
          }
        }
      }

      const me = openWindow('story', () => {
        document.body.appendChild(el);
        return { root: el, win };
      }, e => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
        if (e.key === 'Tab') trapTab(e, win);
      });

      win.addEventListener('input', e => {
        updatePreview();
        const t = /** @type {EventTarget | null} */ (e.target);
        if (sentOnce && (t === titleEl || t === noteEl)) {
          sendBtn.disabled = false;
          sendBtn.textContent = room ? NIGHT_WORDS.updateRoom : NIGHT_WORDS.updateLocal;
        }
      });
      el.addEventListener('click', e => {
        if (e.target === el) { close(); return; }
        const b = /** @type {Element | null} */ (e.target)?.closest?.('button');
        if (!b || !win.contains(b)) return;
        if ('ntClose' in b.dataset) { close(); return; }
        if ('ntSend' in b.dataset) { sendRecap(); return; }
        if ('ntCopy' in b.dataset) { void copyReport(); }
      });

      updatePreview();
      void enter(win);
      void enter(el, 'fade');
      noteEl.focus({ preventScroll: true });
      win.scrollTop = 0;
    });
  }

  /** Paints the GM tab's Cards section (sent cards list, landing badges, Open card, Take back) and returns its header summary. */
  function paint(box) {
    if (!box.dataset.cgWired) {
      box.dataset.cgWired = '1';
      box.addEventListener('click', e => {
        const b = /** @type {Element | null} */ (e.target)?.closest?.('button');
        if (!b || !box.contains(b)) return;
        if ('cgCompose' in b.dataset) { void compose(); return; }
        if (b.dataset.cgOpen) {
          const cid = parseCardId(b.dataset.cgOpen);
          if (cid) openSealed(cid);
          return;
        }
        if (b.dataset.cgGone) {
          const cid = parseCardId(b.dataset.cgGone);
          if (cid) takeBack(cid);
        }
      });
    }
    const room = app.seat() === 'gm' ? A().sync.room() : null;
    const remotes = A().sync.remoteSheets();
    const sent = S().sentCards.filter(c => c.room === room).slice().reverse();
    const liveCount = sent.filter(c => !c.gone).length;
    const listHtml = sent.length === 0
      ? '<p class="empty">No cards sent in this room yet.</p>'
      : `<ul class="cg-list">${sent.map(c => {
          const { landed, total } = sentLandingCount(c, remotes);
          const landing = c.gone ? 'Taken back' : sentLandingLine(landed, total);
          const sealedTag = c.sealed && !c.gone ? ' · Sealed' : '';
          const openBtn = c.sealed && !c.gone ? `<button type="button" class="primary" data-cg-open="${esc(c.id)}">Open card</button>` : '';
          const goneBtn = !c.gone ? `<button type="button" data-cg-gone="${esc(c.id)}">Take back</button>` : '';
          return `<li class="cg-item${c.gone ? ' is-gone' : ''}" data-cg-sent="${esc(c.id)}">
            <div class="cg-item-head">
              <span class="cg-item-title">${esc(c.title)}</span>
              <span class="cg-meta">${esc(CARD_WORDS.kinds[c.kind])}${esc(sealedTag)}</span>
            </div>
            <p class="cg-meta" data-cg-landed="${esc(c.id)}">${esc(landing)}</p>
            ${openBtn || goneBtn ? `<div class="cg-acts">${openBtn}${goneBtn}</div>` : ''}
          </li>`;
        }).join('')}</ul>`;
    const html = `<div class="gm-row"><button type="button" class="primary" data-cg-compose>Send a card</button></div>${listHtml}`;
    if (box.dataset.sig !== html) {
      box.dataset.sig = html;
      box.innerHTML = html;
    }
    return liveCount > 0 ? `${liveCount} sent` : '';
  }

  app.api.cards = { compose, sendCue, endNight, paint };
}
