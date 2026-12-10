// custom.js: player customization. Device prefs (own localStorage key, never in a save/sheet/event; written by
// store.setPrefs), hunter identity (figure + emblem + color on the sheet, hunter/identity.ts), equipment loadouts
// (hunter/loadouts.ts), and GM room-rule switches (hunter/build.ts). This file draws and taps.
import { iconDef, iconsOf, isIconKey } from '../core/registry/icons.ts';
import { SLOTS, SLOT_LABELS } from '../core/registry/items.ts';
import { HUNTER_COLORS, ACCENTS, TEXT_SCALES, RANKS } from '../edge/rules.ts';
import { cryptoRandom } from '../edge/roll.ts';
import { loadSpriteStrip, peekSpriteStrip } from '../edge/sprites.ts';
import * as motion from './motion.ts';
import { buzz, canVibrate } from './haptics.ts';
import * as ui from './ui.js';
import { oneOf } from '../core/one-of.ts';
import { atHunter } from '../core/save-step.ts';
import { activeClass } from '../core/hunter/class-locker.ts';
import { withBadge, withFigure } from '../core/hunter/identity.ts';
import { hunterFigure } from '../core/combat/row-figure.ts';
import {
  FIGURE_LABELS,
  FIGURE_SHEETS,
  FIGURE_THUMB_SIZE,
  HUNTER_FIGURE_LABELS,
  figureCanRecolor,
  figureThumbOffset,
  figuresForFootprint,
  isHunterFigureId,
  isSpritePngId,
  resolveFigureClip,
} from '../core/registry/sprites/figure-sheet.ts';
import { DEFAULT_SPRITE_LOOK, MONSTER_FIGURE_COLORS, isMonsterFigureColor } from '../core/registry/sprites/palettes.ts';
import { PNG_HUNTER_WARDROBE } from '../core/registry/sprites/figures.ts';
import { HUNTER_LOOK_PRESETS, randomHunterLook, randomMonsterLook } from '../core/registry/sprites/presets.ts';
import { LOADOUT_WORDS, fits, loadoutCap, overwriteLoadout, removeLoadout, renameLoadout, saveLoadout, swapLoadout } from '../core/hunter/loadouts.ts';
import { RULE_SAVE_WORDS, keystoneSwitched, roomRulesOf } from '../core/hunter/build.ts';
import { ruleSwitchSaid, withRuleLog } from '../core/rule-fields.ts';
import { KEYSTONE_SWITCH_WORDS, SPRITE_CREDIT, spriteCreditLine } from '../core/rules-text.ts';

const { esc } = ui;
/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const RANK_C = { E: '#9fb6c9', D: '#59e6a8', C: '#4dd8ff', B: '#4d8cff', A: '#c79bff', S: '#ffc94d' }; // = --rank-* in app.css
const COLOR_NAMES = {
  '#9e222a': 'Blood crimson', '#6a6463': 'Charred ash',
  '#4dd8ff': 'Cyan', '#59e6a8': 'Mint', '#ffc94d': 'Gold', '#ff6b3d': 'Orange', '#ff4d5e': 'Red', '#c79bff': 'Purple', '#4d8cff': 'Blue', '#ff7ad9': 'Pink', '#dff3ff': 'Ice white', '#9fb6c9': 'Silver',
};
const hexRgb = x => [1, 3, 5].map(i => parseInt(x.slice(i, i + 2), 16));
const TOUCH = '@media (pointer:coarse),(max-width:720px)'; // = the app.css touch-sizing block: 44px targets only there

const STYLE = `
.hb{--hc:#9fb6c9;display:inline-flex;align-items:center;justify-content:center;flex:none;width:30px;height:30px;border:1px solid var(--hc);border-radius:50%;color:var(--hc);background:rgba(4,7,15,.6);box-shadow:0 0 6px color-mix(in srgb,var(--hc) 45%,transparent);vertical-align:middle}
.hb svg{width:19px;height:19px;fill:currentColor}.hb text{font:700 15px var(--font-display);fill:currentColor}
.hb-sm{width:22px;height:22px;margin-right:6px}.hb-sm svg{width:14px;height:14px}.hb-lg{width:64px;height:64px}.hb-lg svg{width:40px;height:40px}
.cz-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(48px,1fr));gap:6px;margin:6px 0 12px}
.cz-grid button{min-height:48px;min-width:44px;padding:0;display:flex;align-items:center;justify-content:center}
.cz-grid button[aria-pressed=true],.cz-auto[aria-pressed=true],.cz-fig-btn[aria-pressed=true]{border-color:var(--cyan);background:rgba(77,216,255,.18)}
.cz-sw{display:block;width:26px;height:26px;border-radius:50%;background:var(--sw);border:1px solid rgba(255,255,255,.3)}.cz-sw[data-accent]{background:rgb(var(--acc-rgb))}
.cz-fig-prev{position:relative;flex:none;width:72px;height:72px;overflow:hidden;border:1px solid var(--border-2);border-radius:var(--radius-2);background:var(--surf-2);cursor:pointer}
.cz-fig-prev[data-fig-disc="1"]{display:flex;align-items:center;justify-content:center;cursor:default}
.cz-prev-disc{display:none;color:var(--cyan-dim);font-size:12px;text-align:center;padding:4px}
.cz-fig-prev[data-fig-disc="1"] .cz-prev-disc{display:block}
.cz-fig-strip,.cz-tstrip{position:absolute;top:0;left:0;display:block;background-repeat:no-repeat;image-rendering:pixelated;pointer-events:none}
.cz-prev-side{display:flex;align-items:center;gap:10px;min-width:0;flex:1}
.cz-prev-meta{display:flex;flex-direction:column;gap:2px;min-width:0}
.cz-prev-name{font-size:14px;color:var(--ice);letter-spacing:.04em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cz-auto{width:100%;min-height:44px;margin:6px 0 8px;padding:6px 12px;display:flex;align-items:center;justify-content:space-between;gap:8px;text-align:left}
.cz-auto small{color:var(--muted);font-weight:400}
.cz-auto-row{display:flex;gap:6px;margin:6px 0 8px}
.cz-auto-row .cz-auto{margin:0;flex:1 1 0}
.cz-fig-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;margin:0 0 12px}
.cz-fig-btn{min-height:52px;min-width:44px;padding:4px 0;display:flex;align-items:center;justify-content:center}
.cz-thumb{position:relative;display:block;flex:none;width:${FIGURE_THUMB_SIZE}px;height:${FIGURE_THUMB_SIZE}px;overflow:hidden}
.cz-credit{margin:10px 0 4px;font-size:12px;color:var(--cyan-dim);line-height:1.45;overflow-wrap:anywhere}
.cz-credit a{color:inherit;text-decoration:underline}
.cz-sec{margin:0 0 18px}.cz-sec:last-child{margin-bottom:0}.cz-sec h3{margin:0 0 6px;font-size:14px;letter-spacing:.12em;color:var(--cyan-dim)}
.cz-note{font-size:13px;color:var(--muted);margin:4px 0}
.cz-check{display:flex;align-items:center;gap:10px;min-height:40px;font-size:15px}.cz-check input{width:22px;height:22px;flex:none}
.lo-list{display:flex;flex-direction:column;gap:8px;margin:0 0 10px;padding:0;list-style:none}
.lo-row{display:flex;gap:6px}.lo-row .lo-chip{flex:1 1 auto;min-height:36px;text-align:left;display:flex;justify-content:space-between;align-items:center;gap:8px;min-width:0}
.lo-chip>span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lo-chip small{color:var(--muted);font-weight:400;flex:none}.lo-chip[aria-pressed=true]{border-color:var(--cyan);color:var(--cyan)}
.lo-row .lo-more{min-width:36px}
.lo-acts{display:flex;flex-wrap:wrap;gap:8px}
.lo-pv{list-style:none;margin:0;padding:0;font-size:14px}.lo-pv li{display:flex;justify-content:space-between;gap:10px;padding:5px 0;border-bottom:1px solid var(--line-hair)}
.lo-pv .bad{color:#ff8a96}
.cz-grid [data-pc=""] .cz-sw{border:2px dashed var(--ice)}
.emb-btn{color:var(--ice);border-color:var(--edge);display:inline-flex;align-items:center;gap:8px;padding:4px 12px 4px 6px;flex:0 0 auto;white-space:nowrap}
.emb-btn [data-emb]{display:inline-flex;align-items:center;flex:none}
.id-del .emb-btn{margin-right:auto}
${TOUCH}{.lo-acts button,.lo-row .lo-chip,.emb-btn,.sys-actions button{min-height:44px}
  .lo-row .lo-more{min-width:44px;min-height:44px}.cz-check{min-height:44px}}
@media (min-width:1100px){
  #view-settings [data-set-block="display"] .seg{max-width:440px}
}
`;

/** @param {import('./app.ts').App} app */
export function register(app) {
  const { store, rules } = app, A = () => app.api;
  ui.css('custom', STYLE);

  // ── identity ──────────────────────────────────────────────────────────────
  // sheets reach the GM raw, so every value is checked against the registries at render time (no free-form color/markup)
  const colorOf = h => { const o = isObj(h) ? h : {}; return oneOf(o.color, HUNTER_COLORS, null) || RANK_C[oneOf(o.rank, RANKS, 'E')]; };
  const badge = (h, size = '') => {
    h = isObj(h) ? h : {}; const e = isIconKey(h.emblem) ? h.emblem : '';
    const ch = [...String(h.name || '?').trim()][0] || '?';
    const inner = e ? `<path d="${iconDef(e).path}"/>` : `<text x="12" y="17" text-anchor="middle">${esc(ch.toUpperCase())}</text>`;
    return `<span class="hb${size ? ' hb-' + size : ''}" style="--hc:${colorOf(h)}" aria-hidden="true"><svg viewBox="0 0 24 24">${inner}</svg></span>`;
  };
  /**
   * The open identity / monster sprite picker state.
   * @type {{
   *   mode: 'hunter' | 'monster';
   *   e: string; c: string; f: string; gen: number;
   *   hName: string; hJob: string; hRank: string;
   *   mName: string; mFoot: import('../core/registry/sprites/types.ts').SpriteFootprint | null;
   *   mAuto: import('../core/registry/sprites/figure-sheet.ts').SpritePngId | null; mAllowAuto: boolean;
   *   mSubject: 'monster' | 'npc';
   *   mNpcSide: 'party' | 'foe';
   *   undo: { f: string; c: string; e: string }[];
   * }}
   */
  const pick = {
    mode: 'hunter', e: '', c: '', f: '', gen: 0,
    hName: '', hJob: '', hRank: 'E',
    mName: '', mFoot: null, mAuto: null, mAllowAuto: false,
    mSubject: 'monster',
    mNpcSide: 'party',
    undo: [],
  };
  /** Whether the open sprite picker offers a color: a monster's sprite does, an NPC's does not (`Npc` has no `figureColor`). */
  const pickAllowsColor = () => pick.mSubject !== 'npc';
  const pickHunter = () => ({ name: pick.hName, job: pick.hJob, rank: pick.hRank });
  const UNDO_MAX = 20;
  const creditLink = l => `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.text)}</a>`;
  const spriteCreditHtml = () =>
    spriteCreditLine()
      .replace(SPRITE_CREDIT.gpl.text, creditLink(SPRITE_CREDIT.gpl))
      .replace(SPRITE_CREDIT.cc.text, creditLink(SPRITE_CREDIT.cc))
      .replace(SPRITE_CREDIT.credits.text, creditLink(SPRITE_CREDIT.credits));
  const autoFigureOf = h => hunterFigure({ ...(isObj(h) ? h : {}), figure: '' });
  const resolvedPickFigure = h => {
    if (pick.mode === 'monster') {
      if (pick.f === 'icon') return null;
      if (isSpritePngId(pick.f)) return pick.f;
      return isSpritePngId(pick.mAuto) ? pick.mAuto : null;
    }
    return isHunterFigureId(pick.f) ? pick.f : autoFigureOf(h);
  };
  const previewLabelOf = (h, resolvedFig) => {
    if (pick.mode === 'monster') {
      if (pick.f === 'icon') return 'Icon disc';
      if (isSpritePngId(pick.f)) return FIGURE_LABELS[pick.f];
      return resolvedFig ? `Auto (${FIGURE_LABELS[resolvedFig]})` : 'Auto (Icon disc)';
    }
    return pick.f ? HUNTER_FIGURE_LABELS[resolvedFig] : `Auto (${HUNTER_FIGURE_LABELS[resolvedFig]})`;
  };
  const pushUndo = () => {
    pick.undo.push({ f: pick.f, c: pick.c, e: pick.e });
    if (pick.undo.length > UNDO_MAX) pick.undo.splice(0, pick.undo.length - UNDO_MAX);
  };
  const startIdleClip = (el, strip) => {
    const idle = strip.sheet.clips.idle;
    if (idle && idle.cells.length >= 2 && !motion.reduced()) {
      void motion.frames(el, idle.cells, idle.holds, { cellW: strip.cellW, loop: true });
    } else {
      motion.stop(el);
    }
  };
  const paintPreview = (box, strip, gen, playAction) => {
    const el = box.querySelector('[data-cz-prev-fig]');
    if (!el) return;
    if (!strip) {
      motion.stop(el);
      el.style.backgroundImage = '';
      el.style.width = '0px';
      el.style.height = '0px';
      box.dataset.figId = '';
      box.dataset.figColor = '';
      box.dataset.figDisc = '1';
      return;
    }
    delete box.dataset.figDisc;
    const off = figureThumbOffset(strip.sheet, 72);
    el.style.left = `${off.left}px`;
    el.style.top = `${off.top}px`;
    el.style.width = `${strip.stripW}px`;
    el.style.height = `${strip.stripH}px`;
    el.style.backgroundImage = `url("${strip.url}")`;
    el.style.backgroundSize = `${strip.stripW}px ${strip.stripH}px`;
    el.style.transform = 'translateX(0px)';
    box.dataset.figId = strip.id;
    box.dataset.figColor = strip.color;
    const act = playAction ? resolveFigureClip(strip.sheet, 'slash') : null;
    if (act && act.clip.cells.length >= 2 && !motion.reduced()) {
      void motion.frames(el, act.clip.cells, act.clip.holds, { cellW: strip.cellW, loop: false }).then(() => {
        if (pick.gen === gen && el.isConnected) startIdleClip(el, strip);
      });
    } else {
      startIdleClip(el, strip);
    }
  };
  const paintThumb = (el, strip) => {
    el.style.width = `${strip.stripW}px`;
    el.style.height = `${strip.stripH}px`;
    el.style.backgroundImage = `url("${strip.url}")`;
    el.style.backgroundSize = `${strip.stripW}px ${strip.stripH}px`;
    el.dataset.figColor = strip.color;
    el.dataset.figReady = '1';
  };
  const hydratePicker = (root, opts = {}) => {
    if (!root) return;
    const recolorThumbs = opts.recolorThumbs !== false;
    const playAction = Boolean(opts.playAction);
    pick.gen += 1;
    const gen = pick.gen;
    const h = pick.mode === 'hunter' ? pickHunter() : null;
    const figId = resolvedPickFigure(h);
    const color = figId && figureCanRecolor(figId) ? (pick.c || null) : null;
    const prevBox = root.querySelector('[data-cz-prev-box]');
    if (prevBox) {
      if (!figId) {
        paintPreview(prevBox, null, gen, false);
      } else {
        const hit = peekSpriteStrip(figId, color);
        if (hit) paintPreview(prevBox, hit, gen, playAction);
        else {
          delete prevBox.dataset.figId;
          delete prevBox.dataset.figColor;
          void loadSpriteStrip(figId, color).then(strip => { if (strip && pick.gen === gen && prevBox.isConnected) paintPreview(prevBox, strip, gen, playAction); });
        }
      }
    }
    if (recolorThumbs) {
      for (const el of root.querySelectorAll('[data-cz-thumb]')) {
        const id = el.dataset.czThumb;
        if (!isSpritePngId(id)) continue;
        const c = figureCanRecolor(id) ? (pick.c || null) : null;
        const hit = peekSpriteStrip(id, c);
        if (hit) paintThumb(el, hit);
        else void loadSpriteStrip(id, c).then(strip => { if (strip && pick.gen === gen && el.isConnected) paintThumb(el, strip); });
      }
    }
  };
  const canRandomizeMonster = () => {
    const figs = figuresForFootprint(pick.mFoot);
    return figs.length > 1 || (pickAllowsColor() && figs.length === 1 && figureCanRecolor(figs[0]));
  };
  const syncPickerDom = (root, opts = {}) => {
    if (!root) return;
    const h = pick.mode === 'hunter' ? pickHunter() : null;
    const resolvedFig = resolvedPickFigure(h);
    const nameEl = root.querySelector('[data-cz-prev-name]');
    if (nameEl) nameEl.textContent = previewLabelOf(h, resolvedFig);
    if (pick.mode === 'hunter') {
      const badgeWrap = root.querySelector('[data-cz-prev-badge]');
      if (badgeWrap) badgeWrap.innerHTML = badge({ ...(h || {}), emblem: pick.e, color: pick.c });
      const hc = colorOf({ ...(h || {}), color: pick.c });
      for (const emb of root.querySelectorAll('.cz-grid[aria-label="Emblem"] .hb')) emb.style.setProperty('--hc', hc);
      for (const b of root.querySelectorAll('[data-preset]')) {
        const p = HUNTER_LOOK_PRESETS.find(x => x.id === b.dataset.preset);
        b.setAttribute('aria-pressed', String(Boolean(p && p.figure === pick.f && p.color === pick.c && p.emblem === pick.e)));
      }
      for (const b of root.querySelectorAll('[data-pe]')) b.setAttribute('aria-pressed', String(b.dataset.pe === pick.e));
    } else {
      const canCol = pickAllowsColor() && Boolean(resolvedFig && figureCanRecolor(resolvedFig));
      const fixedNote = root.querySelector('[data-cz-fixed-note]');
      if (fixedNote) fixedNote.hidden = !pickAllowsColor() || !resolvedFig || canCol;
      const colSec = root.querySelector('[data-cz-color-sec]');
      if (colSec) colSec.hidden = !canCol;
    }
    for (const b of root.querySelectorAll('[data-pf]')) b.setAttribute('aria-pressed', String(b.dataset.pf === pick.f));
    for (const b of root.querySelectorAll('[data-pc]')) b.setAttribute('aria-pressed', String(b.dataset.pc === pick.c));
    const undoBtn = root.querySelector('[data-cz-undo]');
    if (undoBtn) undoBtn.disabled = pick.undo.length === 0;
    const actBtn = root.querySelector('[data-cz-action]');
    if (actBtn) {
      const act = resolvedFig ? resolveFigureClip(FIGURE_SHEETS[resolvedFig], 'slash') : null;
      actBtn.disabled = !act || act.clip.cells.length < 2;
    }
    const randBtn = root.querySelector('[data-cz-rand]');
    if (randBtn && pick.mode === 'monster') randBtn.disabled = !canRandomizeMonster();
    hydratePicker(root, opts);
  };
  const pickerHtml = () => {
    const isMonster = pick.mode === 'monster';
    const h = isMonster ? null : pickHunter();
    const rank = h ? h.rank : 'E';
    const autoFig = isMonster ? (isSpritePngId(pick.mAuto) ? pick.mAuto : null) : autoFigureOf(h);
    const resolvedFig = resolvedPickFigure(h);
    const prevLabel = previewLabelOf(h, resolvedFig);
    const actClip = resolvedFig ? resolveFigureClip(FIGURE_SHEETS[resolvedFig], 'slash') : null;
    const actDisabled = !actClip || actClip.clip.cells.length < 2;
    const baseFigs = isMonster ? figuresForFootprint(pick.mFoot) : PNG_HUNTER_WARDROBE;
    const figs = isMonster && pick.mSubject === 'npc' && pick.mNpcSide !== 'foe'
      ? [...baseFigs.filter(isHunterFigureId), ...baseFigs.filter(id => !isHunterFigureId(id))]
      : baseFigs;
    const canColor = !isMonster || (pickAllowsColor() && Boolean(resolvedFig && figureCanRecolor(resolvedFig)));
    const palette = isMonster ? MONSTER_FIGURE_COLORS : HUNTER_COLORS;
    const footTag = isMonster && pick.mFoot && (pick.mFoot.w > 1 || pick.mFoot.h > 1) ? `${pick.mFoot.w}×${pick.mFoot.h}` : '1×1';
    const presetsHtml = isMonster ? '' : `<div class="lbl">Presets</div>
      <div class="cz-presets" role="group" aria-label="Style presets">
        ${HUNTER_LOOK_PRESETS.map(p => `<button type="button" class="cz-preset" data-preset="${p.id}" aria-pressed="${p.figure === pick.f && p.color === pick.c && p.emblem === pick.e}"><span class="cz-pdot" style="--sw:${p.color}" aria-hidden="true"></span><span>${esc(p.label)}</span></button>`).join('')}
      </div>`;
    const autoControls = isMonster
      ? `<div class="cz-auto-row">
          ${pick.mAllowAuto ? `<button type="button" class="cz-auto" data-pf="" aria-pressed="${pick.f === ''}"><span>Auto</span><small>${esc(autoFig ? FIGURE_LABELS[autoFig] : 'Icon disc')}</small></button>` : ''}
          <button type="button" class="cz-auto" data-pf="icon" aria-pressed="${pick.f === 'icon'}"><span>Icon disc</span><small>No sprite</small></button>
        </div>`
      : `<button type="button" class="cz-auto" data-pf="" aria-pressed="${!pick.f}"><span>Auto (class)</span><small>${esc(HUNTER_FIGURE_LABELS[autoFig])}</small></button>`;
    const figureGrid = figs.length
      ? `<div class="cz-fig-grid" role="group" aria-label="Figure">
          ${figs.map(id => {
            const off = figureThumbOffset(FIGURE_SHEETS[id], FIGURE_THUMB_SIZE);
            const lbl = FIGURE_LABELS[id];
            return `<button type="button" class="cz-fig-btn" data-pf="${id}" aria-pressed="${pick.f === id}" aria-label="${esc(lbl)}" title="${esc(lbl)}"><span class="cz-thumb"><span class="cz-tstrip" data-cz-thumb="${id}" style="left:${off.left}px;top:${off.top}px"></span></span></button>`;
          }).join('')}
        </div>`
      : `<p class="cz-note">No sprite matches ${footTag} size. Uses the icon disc.</p>`;
    const colorSec = `<div data-cz-color-sec${canColor ? '' : ' hidden'}>
        <div class="lbl">Color</div>
        <div class="cz-grid" role="group" aria-label="Color">
          <button type="button" data-pc="" aria-pressed="${!pick.c}" aria-label="${isMonster ? 'Default color' : 'Rank color'}"><span class="cz-sw" style="--sw:${isMonster ? '#9e222a' : (RANK_C[rank] || RANK_C.E)}"></span></button>
          ${palette.map(c => `<button type="button" data-pc="${c}" aria-pressed="${pick.c === c}" aria-label="Color ${COLOR_NAMES[c] || c}"><span class="cz-sw" style="--sw:${c}"></span></button>`).join('')}
        </div>
      </div>
      ${isMonster ? `<p class="cz-note" data-cz-fixed-note${!pickAllowsColor() || !resolvedFig || canColor ? ' hidden' : ''}>Fixed palette (cannot be recolored).</p>` : ''}`;
    const emblemSec = isMonster ? '' : `<div class="lbl">Emblem</div>
      <div class="cz-grid" role="group" aria-label="Emblem">
        <button type="button" data-pe="" aria-pressed="${!pick.e}" aria-label="Initial">${badge({ ...(h || {}), emblem: '', color: pick.c }, 'sm')}</button>
        ${iconsOf('emblem').map(k => `<button type="button" data-pe="${k}" aria-pressed="${pick.e === k}" aria-label="${esc(iconDef(k).label)}">${badge({ emblem: k, color: pick.c, rank }, 'sm')}</button>`).join('')}
      </div>`;
    return `<div class="cz-pick" data-cz-mode="${pick.mode}">
      <div class="cz-prev-col">
        <div class="cz-prev" data-czprev>
          <span class="cz-fig-prev" data-cz-prev-box aria-hidden="true"><span class="cz-fig-strip" data-cz-prev-fig></span><span class="cz-prev-disc">Icon disc</span></span>
          <div class="cz-prev-side">
            ${isMonster ? '' : `<span data-cz-prev-badge>${badge({ ...(h || {}), emblem: pick.e, color: pick.c })}</span>`}
            <div class="cz-prev-meta"><strong class="cz-prev-name" data-cz-prev-name>${esc(prevLabel)}</strong><span class="cz-note">${isMonster ? (pick.mSubject === 'npc' ? esc(pick.mName || 'NPC') : `${esc(pick.mName || 'Monster')} · ${footTag}`) : 'Shown to your party and the GM.'}</span></div>
          </div>
        </div>
        <div class="cz-prev-tools">
          <button type="button" class="quiet" data-cz-action aria-label="Play attack animation"${actDisabled ? ' disabled' : ''}>Action</button>
          <button type="button" class="quiet" data-cz-rand aria-label="${isMonster && !pickAllowsColor() ? 'Randomize sprite' : 'Randomize sprite and color'}"${isMonster && !canRandomizeMonster() ? ' disabled' : ''}>Randomize</button>
          <button type="button" class="quiet" data-cz-undo${pick.undo.length ? '' : ' disabled'}>Undo</button>
        </div>
      </div>
      <div class="cz-body">
        ${presetsHtml}
        <div class="lbl">Figure</div>
        ${autoControls}
        ${figureGrid}
        ${colorSec}
        ${emblemSec}
        <p class="cz-credit" data-cz-credit>${spriteCreditHtml()}</p>
      </div>
    </div>`;
  };
  document.addEventListener('click', e => {
    const root = e.target.closest('.cz-pick'); if (!root) return;
    if (e.target.closest('[data-cz-action],[data-cz-prev-box]')) {
      hydratePicker(root, { recolorThumbs: false, playAction: true });
      return;
    }
    if (e.target.closest('[data-cz-undo]')) {
      const prev = pick.undo.pop(); if (!prev) return;
      const colorChanged = prev.c !== pick.c;
      Object.assign(pick, prev);
      syncPickerDom(root, { recolorThumbs: colorChanged });
      return;
    }
    if (e.target.closest('[data-cz-rand]')) {
      const h = pick.mode === 'hunter' ? pickHunter() : null;
      const curFig = resolvedPickFigure(h) || pick.f;
      const curCol = pick.c || (pick.mode === 'hunter' ? DEFAULT_SPRITE_LOOK.accentHex : '');
      const next = pick.mode === 'monster'
        ? randomMonsterLook({ figure: curFig, color: pickAllowsColor() ? curCol : '' }, pick.mFoot, cryptoRandom(), cryptoRandom())
        : randomHunterLook({ figure: curFig, color: curCol }, cryptoRandom(), cryptoRandom());
      if (!next) return;
      let nextFig = next.figure;
      if (pick.mode === 'monster' && !pickAllowsColor() && nextFig === curFig) {
        const figs = figuresForFootprint(pick.mFoot);
        const idx = figs.indexOf(nextFig);
        if (figs.length > 1 && idx >= 0) nextFig = figs[(idx + 1) % figs.length];
      }
      const nextCol = pick.mode === 'monster' && !pickAllowsColor() ? '' : next.color;
      pushUndo();
      const colorChanged = nextCol !== pick.c;
      pick.f = nextFig;
      pick.c = nextCol;
      syncPickerDom(root, { recolorThumbs: colorChanged });
      return;
    }
    const presetBtn = e.target.closest('[data-preset]');
    if (presetBtn && pick.mode === 'hunter') {
      const p = HUNTER_LOOK_PRESETS.find(x => x.id === presetBtn.dataset.preset); if (!p) return;
      pushUndo();
      const colorChanged = p.color !== pick.c;
      pick.f = p.figure;
      pick.c = p.color;
      pick.e = p.emblem;
      syncPickerDom(root, { recolorThumbs: colorChanged });
      return;
    }
    const b = e.target.closest('[data-pf],[data-pe],[data-pc]'); if (!b) return;
    const kind = 'pf' in b.dataset ? 'f' : 'pe' in b.dataset ? 'e' : 'c';
    const val = kind === 'f' ? b.dataset.pf : kind === 'e' ? b.dataset.pe : b.dataset.pc;
    if (pick[kind] === val) return;
    pushUndo();
    const prevColor = pick.c;
    pick[kind] = val;
    if (pick.mode === 'monster' && kind === 'f') {
      const res = resolvedPickFigure(null);
      if (!res || !figureCanRecolor(res)) pick.c = '';
    }
    syncPickerDom(root, { recolorThumbs: kind === 'c' || pick.c !== prevColor });
  });
  /** Shared monster and NPC sprite picker helper (exposed on `identity.pickMonsterSprite` in U3). */
  const pickMonsterSprite = async opts => {
    const subject = opts.subject === 'npc' ? /** @type {const} */ ('npc') : /** @type {const} */ ('monster');
    const foot = opts.foot && (opts.foot.w > 1 || opts.foot.h > 1) ? opts.foot : null;
    const allowAuto = Boolean(opts.allowAuto);
    const allowColor = subject !== 'npc';
    const startFig = opts.figure === 'icon' ? 'icon' : isSpritePngId(opts.figure) ? opts.figure : (allowAuto ? '' : 'icon');
    const startAuto = isSpritePngId(opts.autoFigure) ? opts.autoFigure : null;
    const resolved = startFig === 'icon' ? null : isSpritePngId(startFig) ? startFig : startAuto;
    const startCol = allowColor && resolved && figureCanRecolor(resolved) && isMonsterFigureColor(opts.color) ? opts.color : '';
    Object.assign(pick, {
      mode: 'monster', e: '', c: startCol, f: startFig,
      hName: '', hJob: '', hRank: 'E',
      mName: String(opts.name || (subject === 'npc' ? 'NPC' : 'Monster')), mFoot: foot, mAuto: startAuto, mAllowAuto: allowAuto,
      mSubject: subject,
      mNpcSide: subject === 'npc' && opts.side === 'foe' ? 'foe' : 'party',
      undo: [],
    });
    const v = await ui.system({
      tag: '! Monster', title: 'Map sprite', kind: 'info', size: 'form', html: pickerHtml(),
      drawn: win => hydratePicker(win.querySelector('.cz-pick'), { recolorThumbs: true }),
      actions: [{ label: 'Cancel', value: false, cancel: true }, { label: 'Save', value: true, primary: true }],
    });
    pick.gen += 1;
    if (v !== true) return null;
    const finalRes = resolvedPickFigure(null);
    const finalFig = pick.f === 'icon' ? /** @type {const} */ ('icon') : isSpritePngId(pick.f) ? pick.f : /** @type {const} */ ('');
    return {
      figure: finalFig,
      color: allowColor && finalRes && figureCanRecolor(finalRes) && isMonsterFigureColor(pick.c) ? pick.c : '',
    };
  };
  /** Opens the picker over an active onboarding overlay (`openWindow('maker')`) so it does not queue behind onboard. */
  const openLookOverOnboard = () => new Promise(resolve => {
    const trigger = document.activeElement;
    const uid = 'czw' + Math.random().toString(36).slice(2, 7);
    const el = ui.h(`<div class="overlay sys-overlay show" style="z-index:95">
      <div class="sys-window k-info dlg-form" role="dialog" aria-modal="true" aria-labelledby="${uid}-t">
        <span class="cb"></span>
        <div class="n-tag">! Hunter</div>
        <h2 class="n-big sys-title" id="${uid}-t">Appearance</h2>
        <div class="sys-html">${pickerHtml()}</div>
        <div class="sys-actions dlg-actions">
          <button type="button" data-cancel>Cancel</button>
          <button type="button" class="primary" data-save>Save</button>
        </div>
      </div></div>`);
    const win = el.firstElementChild;
    const state = { done: false };
    const finish = value => {
      if (state.done) return;
      state.done = true;
      ui.closeWindow(handle);
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
      resolve(value);
    };
    const handle = ui.openWindow('maker', () => {
      document.body.appendChild(el);
      void motion.enter(el, 'fade');
      if (win) void motion.enter(win);
      return { root: el, win };
    }, e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
      else if (e.key === 'Tab') ui.trapTab(e, el);
    });
    el.addEventListener('click', e => { if (e.target === el) finish(false); });
    el.querySelector('[data-cancel]')?.addEventListener('click', () => finish(false));
    el.querySelector('[data-save]')?.addEventListener('click', () => finish(true));
    if (win) hydratePicker(win.querySelector('.cz-pick'), { recolorThumbs: true });
    const firstBtn = el.querySelector('[data-save]');
    if (firstBtn instanceof HTMLElement) firstBtn.focus();
  });
  /** Pre-save reusable hunter Appearance picker (exposed on `identity.pickLook`). */
  const pickLook = async (initial = {}) => {
    const init = isObj(initial) ? initial : {};
    const startFig = isHunterFigureId(init.figure) ? init.figure : '';
    const startCol = oneOf(init.color, HUNTER_COLORS, '');
    const startEmb = isIconKey(init.emblem) ? init.emblem : '';
    const startRank = oneOf(init.rank, RANKS, 'E');
    Object.assign(pick, {
      mode: 'hunter', e: startEmb, c: startCol, f: startFig,
      hName: String(init.name || ''), hJob: String(init.job || ''), hRank: startRank,
      mName: '', mFoot: null, mAuto: null, mAllowAuto: false,
      undo: [],
    });
    const v = document.querySelector('.ob-overlay')
      ? await openLookOverOnboard()
      : await ui.system({
        tag: '! Hunter', title: 'Appearance', kind: 'info', size: 'form', html: pickerHtml(),
        drawn: win => hydratePicker(win.querySelector('.cz-pick'), { recolorThumbs: true }),
        actions: [{ label: 'Cancel', value: false, cancel: true }, { label: 'Save', value: true, primary: true }],
      });
    pick.gen += 1;
    if (v !== true) return null;
    return {
      figure: isHunterFigureId(pick.f) ? pick.f : /** @type {const} */ (''),
      color: oneOf(pick.c, HUNTER_COLORS, ''),
      emblem: isIconKey(pick.e) ? pick.e : /** @type {const} */ (''),
    };
  };
  A().identity = {
    badge,
    async edit(hid) {
      const h = store.hunter(hid); if (!h) return false;
      const ac = activeClass(h);
      const picked = await A().identity.pickLook({
        name: h.name,
        job: ac.kind !== 'none' ? ac.name : h.job,
        rank: h.rank,
        figure: isHunterFigureId(h.figure) ? h.figure : '',
        color: h.color,
        emblem: h.emblem,
      });
      if (!picked || !store.hunter(hid)) return false;
      return ui.wrote('! Hunter', store.apply('identity', atHunter(hid, x => withFigure(withBadge(x, picked.emblem, picked.color), picked.figure))));
    },
    pickLook,
    pickMonsterSprite,
  };

  // ── device prefs (store.prefs: own key; nothing here touches the save) ───────
  // same attributes as the inline script in index.html: presets and text sizes are CSS rules in app.css; only 'hunter' is computed here
  function applyPrefs() {
    const p = store.prefs(), root = document.documentElement, st = root.style;
    root.dataset.accent = p.accent; root.dataset.ts = String(p.text);
    if (p.accent !== 'hunter') for (const k of ['--acc-rgb', '--acc2-rgb', '--deep-rgb', '--deep2-rgb']) st.removeProperty(k);
    else { const rgb = hexRgb(colorOf(store.active())), m = f => rgb.map(v => Math.round(v * f)).join(','); st.setProperty('--acc-rgb', rgb.join(',')); st.setProperty('--acc2-rgb', m(0.85)); st.setProperty('--deep-rgb', m(0.3)); st.setProperty('--deep2-rgb', m(0.45)); }
    if (p.motion === 'os') delete root.dataset.motion; else root.dataset.motion = p.motion;
    root.dataset.haptics = p.haptics ? 'on' : 'off';
    const sel = document.getElementById('hunter-sel'); if (sel) sel.style.borderColor = colorOf(store.active());
    const chip = document.getElementById('hunter-chip'); if (chip) chip.style.borderColor = colorOf(store.active());
  }
  const setPref = patch => { store.setPrefs(patch); applyPrefs(); app.emit('prefs'); };
  applyPrefs();
  let hpSeen = null;
  store.subscribe(p => {
    if (p && p.reason === 'prefs') app.emit('prefs');
    applyPrefs();
    const h = store.active(), hp = app.api.hunter.sheet(h).hp, k = `${h.id}:${hp}`;
    if (!app.isGM() && !(p && p.replaced) && hpSeen && hpSeen.id === h.id && hp < hpSeen.hp) {
      buzz('hurt');
      void motion.vignette();
    }
    if (!hpSeen || hpSeen.k !== k) hpSeen = { id: h.id, hp, k };
  });
  app.on('levelup', () => { if (!app.isGM()) buzz('crit'); });
  app.on('quest:done', () => { if (!app.isGM()) buzz('hit'); });
  app.on('combat:turn', p => { if (!app.isGM() && p && p.hunterId && store.hunter(p.hunterId)) buzz('turn'); });

  const seg = (key, opts, cur) => `<div class="seg" role="group" data-seg="${key}">${opts.map(([v, l]) => `<button type="button" data-v="${esc(v)}" aria-pressed="${String(v) === String(cur)}">${esc(l)}</button>`).join('')}</div>`;
  function displayUpdate(el) {
    const p = store.prefs();
    el.querySelector('[data-acc]').innerHTML = ACCENTS.map(k => `<button type="button" data-acc="${k}" aria-pressed="${p.accent === k}" aria-label="Accent ${k === 'hunter' ? 'hunter color' : k}">${k === 'hunter'
      ? `<span class="cz-sw" style="--sw:${colorOf(store.active())}"></span>` : `<span class="cz-sw" data-accent="${k}"></span>`}</button>`).join('');
    el.querySelector('[data-text]').innerHTML = seg('text', TEXT_SCALES.map((v, i) => [v, ['Normal', 'Large', 'Larger'][i] || `${v}x`]), p.text);
    el.querySelector('[data-motion]').innerHTML = seg('motion', [['os', 'Follow device'], ['reduce', 'Reduce'], ['full', 'Full']], p.motion);
  }
  function feedbackUpdate(el) {
    const p = store.prefs(), canVib = canVibrate();
    const hp = el.querySelector('[data-pf=haptics]'); hp.checked = p.haptics && canVib; hp.disabled = !canVib;
    el.querySelector('[data-novib]').hidden = canVib;
  }
  app.registerPanel({
    view: 'settings', id: 'settings-display', tab: 'display', order: 10, title: 'Display',
    mount(el) {
      el.closest('.panel')?.setAttribute('data-set-block', 'display');
      el.innerHTML = `<p class="cz-note">Applies to this device only.</p>
        <div class="cz-sec"><h3>Accent color</h3><div class="cz-grid" role="group" aria-label="Accent color" data-acc></div></div>
        <div class="cz-sec"><h3>Text size</h3><div data-text></div></div>
        <div class="cz-sec"><h3>Motion</h3><div data-motion></div></div>`;
      el.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.acc !== undefined) return setPref({ accent: b.dataset.acc });
        const s = b.closest('[data-seg]'); if (!s) return;
        if (s.dataset.seg === 'text') setPref({ text: Number(b.dataset.v) }); else if (s.dataset.seg === 'motion') setPref({ motion: b.dataset.v });
      });
      app.on('prefs', () => { if (el.isConnected) displayUpdate(el); });
    },
    update: el => displayUpdate(el),
  });
  app.registerPanel({
    view: 'settings', id: 'settings-feedback', tab: 'sound', order: 20, title: 'Feedback',
    mount(el) {
      el.closest('.panel')?.setAttribute('data-set-block', 'feedback');
      el.innerHTML = `<p class="cz-note">Off when Motion is set to Reduce.</p>
        <label class="cz-check"><input type="checkbox" data-pf="haptics"><span>Vibrate on hits, damage, your turn, level up, and quests</span></label>
        <p class="cz-note" data-novib hidden>Vibration is unavailable on this device.</p>`;
      el.addEventListener('change', e => {
        const t = e.target; if (!t.dataset || t.dataset.pf !== 'haptics') return;
        setPref({ haptics: t.checked }); if (t.checked) buzz('tick');
      });
      app.on('prefs', () => { if (el.isConnected) feedbackUpdate(el); });
    },
    update: el => feedbackUpdate(el),
  });

  // ── loadouts ─────────────────────────────────────────────────────────────
  // new saves only: a lowered cap (even 0 or negative) never hides or deletes saved sets; never above the store's structural limit
  const loCap = () => loadoutCap(rules());
  const sameSet = (h, l) => { const worn = A().inventory.worn(h); return SLOTS.every(s => (l.slots[s] || null) === (worn[s] || null)); };
  // a fight holds hunter hid (core/combat/fight-save.ts `fightHold`, through the hunter api): its gear and build wait
  const inFight = hid => A().hunter.fightOf({ hid }) !== null;
  const LO = A().loadouts = {
    inFight,
    save: (hid, name) => store.apply('loadout-save', atHunter(hid, h => saveLoadout(h, store.id('lo'), String(name || ''), rules()))),
    overwrite: (hid, id) => store.apply('loadout-save', atHunter(hid, h => overwriteLoadout(h, id, rules()))),
    rename: (hid, id, name) => store.apply('loadout-rename', atHunter(hid, h => renameLoadout(h, id, String(name || '')))),
    remove: (hid, id) => store.apply('loadout-del', atHunter(hid, h => removeLoadout(h, id))),
    // one action. Core (`wearSet` via `swapLoadout`) enforces in-fight refusal, two-handed lock, and the 6-item cap.
    swap(hid, id) {
      const h = store.hunter(hid), l = h && h.loadouts.find(x => x.id === id); if (!l) return null;
      const skipped = [], left = [];
      if (!ui.wrote('Loadout', store.apply('loadout-swap', s => {
        const r = swapLoadout(s, hid, id, rules(), LO.inFight(hid));
        if ('save' in r) { skipped.push(...r.skipped); left.push(...r.left); return r.save; }
        return r;
      }), LOADOUT_WORDS)) return { skipped, kept: [...SLOTS] };
      const msg = [`${l.name} equipped.`];
      if (skipped.length) msg.push(`No longer in the bag: ${skipped.join(', ')}.`);
      if (left.length) msg.push(`Left in your bag: ${left.join(', ')}.`);
      ui.toast('Loadout', msg.join(' '), { kind: skipped.length || left.length ? 'warning' : 'info' });
      return { skipped, kept: [] };
    },
  };
  async function manageLoadout(hid, id) {
    const h = store.hunter(hid), l = h && h.loadouts.find(x => x.id === id); if (!l) return;
    const rows = SLOTS.map(s => {
      const want = l.slots[s], it = want && app.api.inventory.bag(h).find(i => i.id === want);
      return `<li><span>${esc(SLOT_LABELS[s] || s)}</span><span class="${want && !fits(it, s) ? 'bad' : ''}">${it ? esc(it.name) + (fits(it, s) ? '' : ' (cannot equip)') : '<i>empty</i>'}</span></li>`;
    }).join('');
    const v = await ui.system({ tag: '! Loadout', title: l.name, kind: 'info', layout: 'list', html: `<ul class="lo-pv">${rows}</ul>`,
      actions: [{ label: 'Equip', value: 'swap', primary: true }, { label: 'Rename', value: 'ren' }, { label: 'Overwrite with current gear', value: 'ow' },
        { label: 'Delete', value: 'del', danger: true }, { label: 'Close', value: null, cancel: true }] });
    if (v === 'swap') LO.swap(hid, id);
    else if (v === 'ren') { const n = await ui.promptText({ title: 'Rename loadout', label: 'Name', value: l.name, maxlength: 24 }); if (n) ui.wrote('Loadout', LO.rename(hid, id, n), LOADOUT_WORDS); }
    else if (v === 'ow') { if (await ui.confirm({ title: `Overwrite ${l.name}?`, body: 'Overwriting replaces the saved loadout with your equipped gear.', danger: true, confirmLabel: 'Overwrite loadout' })) ui.wrote('Loadout', LO.overwrite(hid, id), LOADOUT_WORDS); }
    else if (v === 'del') { if (await ui.confirm({ title: `Delete ${l.name}?`, body: 'Your items stay in your bag.', danger: true, confirmLabel: 'Delete loadout' })) ui.wrote('Loadout', LO.remove(hid, id), LOADOUT_WORDS); }
  }
  app.registerPanel({
    view: 'status', id: 'loadouts', tab: 'gear', order: 46, title: 'Loadouts',
    mount(el) {
      el.innerHTML = `<ul class="lo-list" data-lolist></ul><p class="cz-note" data-loempty>Save your equipped gear as a loadout so you can swap to it in one tap.</p>
        <div class="lo-acts"><button type="button" data-losave>Save current gear</button></div><p class="cz-note" data-lofight hidden>You cannot change gear during a fight.</p>`;
      el.addEventListener('click', async e => {
        const b = e.target.closest('button'); if (!b) return; const hid = store.active().id;
        if (b.dataset.loswap) return LO.swap(hid, b.dataset.loswap);
        if (b.dataset.lomore) return manageLoadout(hid, b.dataset.lomore);
        if ('losave' in b.dataset) {
          const n = await ui.promptText({ title: 'Save loadout', label: 'Name', value: `Loadout ${store.active().loadouts.length + 1}`, maxlength: 24 });
          if (n) ui.wrote('Loadout', LO.save(hid, n), LOADOUT_WORDS);
        }
      });
    },
    update(el) {
      const h = store.active(), cap = loCap();
      el.querySelector('[data-lolist]').innerHTML = h.loadouts.map(l => {
        const n = Object.keys(l.slots).length;
        return `<li class="lo-row"><button type="button" class="lo-chip" data-loswap="${esc(l.id)}" aria-pressed="${sameSet(h, l)}"><span>${esc(l.name)}</span><small>${n} item${n === 1 ? '' : 's'}</small></button>
          <button type="button" class="lo-more" data-lomore="${esc(l.id)}" aria-label="Manage ${esc(l.name)}">⋯</button></li>`;
      }).join('');
      el.querySelector('[data-loempty]').hidden = h.loadouts.length > 0;
      const sv = el.querySelector('[data-losave]'); sv.disabled = h.loadouts.length >= cap; sv.textContent = h.loadouts.length >= cap ? `Loadouts full (${cap})` : 'Save current gear';
      el.querySelector('[data-lofight]').hidden = !LO.inFight(h.id);
    },
  });

  // ── room rules & GM Keystones switch ─────────────────────────────────────
  // the room's rules doc carries the GM's sparse table-owned overrides (build.ts `roomRulesOf`); a player's phone in
  // the room plays by shipped RULES plus those overrides through rules() (src/edge/rules.ts), and nothing is written to its save
  A().sync.publish('rules', () => roomRulesOf(store.get().rulesOverrides));

  app.registerPanel({
    view: 'status', id: 'build', tab: 'build', order: 13, title: KEYSTONE_SWITCH_WORDS.label, gmOnly: true,
    mount(el) {
      el.innerHTML = '<div class="lo-acts" data-bdgm></div><p class="cz-note" data-ksgm-hint hidden></p>';
      el.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b || !app.isGM()) return;
        if ('kstoggle' in b.dataset) {
          const on = !rules().fight.keystone.on;
          ui.wrote('GM', store.apply('gm-rules', s => withRuleLog(s, keystoneSwitched(s, on), ruleSwitchSaid('fight.keystone.on', on), new Date().toISOString(), rules().logCap)), RULE_SAVE_WORDS);
        }
      });
    },
    update(el) {
      const gm = app.isGM(), ksOn = rules().fight.keystone.on, KW = KEYSTONE_SWITCH_WORDS;
      el.querySelector('[data-bdgm]').innerHTML = gm
        ? `<button type="button" data-kstoggle aria-pressed="${ksOn}">${esc(KW.label)}: ${ksOn ? KW.on : KW.off}</button>`
        : '';
      const kh = el.querySelector('[data-ksgm-hint]');
      kh.hidden = !gm;
      kh.textContent = gm ? KW.hint : '';
    },
  });
}
