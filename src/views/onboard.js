// onboard.js (U15): first-run System-window sequence + the "?" quick-start. Exposes app.api.onboard = { quickstart }.
// Its words (what the site is, what a room is, the next steps, the tips) are src/core/first-run.ts's.
import { CODE_LEN, parseRoomCode } from '../core/ids.ts';
import { tapWords } from '../core/sync/taps.ts';
import { starterStep } from './starter.js';
import { atSettings, both, isRefused } from '../core/save-step.ts';
import { RULE_PRESETS, applyTableOverrides, rulePresetById, rulePresetSaid } from '../core/rule-presets.ts';
import { told } from '../core/session-log.ts';
import { createShows, joinShows, onboardStep } from '../core/onboarding.ts';
import { ownSeed } from '../core/starter.ts';
import { onboarded } from '../core/settings.ts';
import { READ_ONLY } from '../core/store-life.ts';
import { chooseMode } from '../core/role.ts';
import { ABOUT, AWAKENING_WORDS, BUILDER_WORDS, GM_SETUP_WORDS, TIPS, WELCOME_WORDS, WORLD_PRIMER, nextSteps, showsPrimer } from '../core/first-run.ts';
import { available } from '../core/hunter/progress.ts';
import { bagOf } from '../core/hunter/inventory.ts';
import { hunterSheet } from '../core/hunter/sheet.ts';
import { isJobName } from '../core/registry/jobs.ts';
import {
  STARTER_TEMPLATES,
  STAT_PLAIN_EFFECTS,
  applyScratchHunter,
  applyStarterTemplate,
  previewStarterHunter,
  rollHunterName,
  starterStatPlan,
  starterTemplateById,
} from '../core/hunter/templates.ts';
import { hunterFigure } from '../core/combat/row-figure.ts';
import {
  FIGURE_SHEETS,
  FIGURE_THUMB_SIZE,
  figureCanRecolor,
  figureThumbOffset,
  isHunterFigureId,
  resolveFigureClip,
} from '../core/registry/sprites/figure-sheet.ts';
import { HUNTER_LOOK_PRESETS, randomHunterLook } from '../core/registry/sprites/presets.ts';
import { STAT_KEYS } from '../core/stats.ts';
import { TUTORIAL_WORDS } from '../core/tutorial-gate.ts';
import { cryptoRandom } from '../edge/roll.ts';
import { loadSpriteStrip, peekSpriteStrip } from '../edge/sprites.ts';
import * as motion from './motion.ts';
import { closeWindow, openWindow, trapTab } from './ui.js';

/** @param {import('./app.ts').App} app */
export function register(app) {
  const { store, ui } = app;
  const { esc, h } = ui;

  ui.css('onboard', `.ob-overlay,.ob-gone{position:fixed;inset:0;z-index:70;background:rgba(2,6,12,.96);display:flex;align-items:center;justify-content:center;padding:calc(16px + var(--sat)) calc(16px + var(--sar)) calc(16px + var(--sab)) calc(16px + var(--sal));overflow:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch}
    .ob-win{position:relative;background:var(--panel-solid);border:1px solid var(--border-2);border-radius:var(--radius-1);box-shadow:0 12px 36px rgba(0,0,0,.62);padding:24px 22px 20px;width:min(520px,100%);max-height:100%;overflow:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;text-align:center;margin:auto}
    .ob-win.ob-system{border-color:var(--border-3)}
    .ob-win.ob-qs{text-align:left}
    .ob-win h2{font-size:22px;letter-spacing:-.01em;text-transform:none;margin:0 0 12px;color:var(--ice)}
    .ob-win.ob-system h2{font-size:26px;letter-spacing:.12em;text-transform:uppercase}
    .ob-win p{color:var(--cyan-dim);margin:0 0 14px;font-size:15px;line-height:1.45}
    .ob-win .n-tag{font-size:12px;letter-spacing:.22em;text-transform:uppercase;color:var(--cyan);margin-bottom:10px}
    .ob-act{display:flex;flex-wrap:wrap;gap:10px;justify-content:center;margin-top:14px}
    .ob-act button{min-height:46px;min-width:120px;flex:1 1 120px}
    .ob-opt{text-align:left;margin:0 0 12px}
    .ob-check{display:flex;align-items:center;gap:10px;min-height:44px;padding:8px 12px;box-sizing:border-box;border:1px solid var(--line);background:rgba(10,26,46,.45);color:var(--ice);font-size:14px;line-height:1.35;cursor:pointer}
    .ob-check input{width:20px;height:20px;min-height:20px;margin:0;flex:none;accent-color:var(--cyan)}
    .ob-steps{text-align:left;margin:0 0 12px}
    .ob-steps p{color:var(--ice);font-size:14px;line-height:1.45;margin:0 0 6px}
    .ob-primer-wrap{margin:12px 0;display:flex;flex-direction:column;gap:8px}
    .ob-primer{text-align:left;margin:0;border:1px solid var(--line);background:rgba(10,26,46,.45)}
    .ob-primer-actions{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-start}
    .ob-primer-actions button{min-height:44px}
    .ob-primer summary{display:flex;align-items:center;gap:8px;min-height:44px;padding:8px 12px;box-sizing:border-box;cursor:pointer;font-size:14px;font-weight:600;color:var(--gold)}
    .ob-primer-body{padding:4px 12px 12px;border-top:1px solid var(--line)}
    .ob-primer-gm{margin:10px 0 4px}
    .ob-primer-gm button{min-height:44px;width:100%}
    .ob-primer-body p{color:var(--ice);font-size:14px;line-height:1.5;margin:10px 0 0}
    .ob-form{text-align:left;display:grid;gap:12px}
    .ob-form .field{display:block}.ob-form input,.ob-form select{width:100%;min-height:44px;box-sizing:border-box;font-size:16px}
    .ob-tips{text-align:left;margin:0 0 12px;padding-left:20px;color:var(--ice);font-size:14px;line-height:1.45}
    .ob-tips li{margin-bottom:6px}.ob-h3{text-align:left;font-size:12px;letter-spacing:.2em;text-transform:uppercase;color:var(--gold);margin:12px 0 6px}
    .ob-err{color:var(--red);min-height:1.2em;font-size:13px}
    .ob-chip{display:flex;gap:14px;justify-content:center;margin:0 0 10px;font-family:var(--font-mono);font-size:32px;letter-spacing:.2em;color:var(--gold);line-height:1.1}
    .ob-chk{min-height:1.2em;margin:0 0 10px;font-size:13px;color:var(--cyan-dim)}.ob-form .ob-chk{margin:0}
    .ob-overlay.ob-welcome-bg,.ob-gone.ob-welcome-bg{background:var(--ground)}
    .ob-win.ob-welcome{text-align:left;padding:28px 22px 20px;border:1px solid var(--border-2);box-shadow:0 12px 36px rgba(0,0,0,.62)}
    .ob-win.ob-welcome h2{font-size:clamp(24px,6.8vw,30px);letter-spacing:-.01em;text-transform:none;line-height:1.15;margin:0 0 10px;color:var(--ice)}
    .ob-win.ob-welcome .ob-lead{color:var(--ice);font-size:calc(16px*var(--ts));line-height:1.45;margin:0 0 18px}
    .ob-roles{list-style:none;margin:0 0 14px;padding:0;display:grid;gap:10px}
    .ob-roles li{display:flex;padding:0;border:0;background:none}
    .ob-role-btn{width:100%;min-height:76px;padding:14px 16px;text-align:left;display:flex;flex-direction:column;justify-content:center;align-items:flex-start;gap:4px;border:1px solid var(--line);background:rgba(10,26,46,.62);color:var(--ice);cursor:pointer;text-transform:none;letter-spacing:0}
    .ob-role-btn.primary{border-color:var(--cyan);background:rgba(20,76,120,.38)}
    .ob-role-btn:hover,.ob-role-btn:focus-visible{border-color:var(--cyan);background:rgba(26,90,140,.46)}
    .ob-roles strong{display:block;font-size:calc(15px*var(--ts));letter-spacing:.06em;text-transform:uppercase;color:var(--gold);margin-bottom:2px}
    .ob-role-btn.primary strong{color:var(--cyan)}
    .ob-roles span{display:block;color:var(--ice);font-size:calc(14px*var(--ts));line-height:1.35;font-weight:400}
    .ob-gm-cards{display:grid;gap:8px;margin:0 0 12px}
    .ob-gm-card{width:100%;min-height:58px;padding:10px 14px;text-align:left;display:flex;flex-direction:column;justify-content:center;align-items:flex-start;gap:2px;border:1px solid var(--line);background:rgba(10,26,46,.52);color:var(--ice);cursor:pointer;text-transform:none;letter-spacing:0}
    .ob-gm-card[aria-pressed="true"]{border-color:var(--cyan);background:rgba(20,76,120,.38)}
    .ob-gm-card strong{display:block;font-size:calc(14px*var(--ts));letter-spacing:.06em;text-transform:uppercase;color:var(--gold)}
    .ob-gm-card[aria-pressed="true"] strong{color:var(--cyan)}
    .ob-gm-card span{display:block;font-size:calc(13px*var(--ts));line-height:1.35;color:var(--ice);font-weight:400}
    .ob-gm-styles-wrap{text-align:left;margin:0 0 12px}
    .ob-gm-styles-wrap[hidden]{display:none}
    .ob-gm-style-lbl{display:block;font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:var(--cyan-dim);margin:0 0 6px}
    .ob-gm-styles{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
    .ob-gm-style-chip{min-height:44px;padding:6px 8px;font-size:13px;font-weight:600;border:1px solid var(--line);background:rgba(10,26,46,.5);color:var(--ice);text-transform:none;letter-spacing:0;white-space:normal;line-height:1.2}
    .ob-gm-style-chip[aria-pressed="true"]{border-color:var(--cyan);background:rgba(20,76,120,.42);color:var(--cyan)}
    .ob-win .ob-gm-style-desc{margin:6px 0 0;font-size:12px;line-height:1.35;color:var(--cyan-dim)}
    .ob-gm-foot{display:flex;justify-content:center;gap:16px;margin-top:6px}
    .ob-welcome-act{display:flex;flex-direction:row;flex-wrap:wrap;justify-content:center;align-items:center;gap:6px 18px;margin-top:0}
    .ob-welcome-act .primary{width:100%;min-height:48px;font-size:calc(16px*var(--ts))}
    .ob-next{list-style:none;padding-left:0}.ob-next li{display:flex;gap:8px}.ob-next .ob-mark{flex:none;width:1.2em;color:var(--cyan-dim)}.ob-next [data-done] .ob-mark{color:var(--green)}
    .ob-help{display:block;margin-top:4px;font-size:13px;color:var(--cyan-dim)}
    .ob-skip{background:none;border:0;color:var(--cyan-dim);text-decoration:underline;min-height:44px;margin-top:6px;font-size:13px}
    .ob-gm-foot .ob-skip{margin-top:0}
    .ob-win.ob-builder{width:min(560px,100%);text-align:left;padding:20px 16px 16px}
    .ob-win.ob-builder h2{font-size:20px;margin:0 0 10px;text-align:center}
    .ob-win.ob-builder .n-tag{text-align:center;margin-bottom:6px}
    .ob-invbar{display:flex;align-items:center;justify-content:center;gap:10px;flex-wrap:wrap;margin:0 0 10px;padding:6px 10px;border:1px solid var(--line);background:rgba(10,26,46,.52)}
    .ob-chip-sm{display:inline-flex;gap:8px;font-family:var(--font-mono);font-size:18px;font-weight:700;letter-spacing:.14em;color:var(--gold)}
    .ob-invbar .ob-chk{margin:0;min-height:0;font-size:13px}
    .ob-mode-seg{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;margin:0 0 12px}
    .ob-mode-seg button{min-height:44px;padding:8px 10px;border:1px solid var(--line);background:rgba(10,26,46,.52);color:var(--ice);font-size:14px;font-weight:600;text-transform:none;letter-spacing:0}
    .ob-mode-seg button[aria-selected="true"]{border-color:var(--cyan);background:rgba(20,76,120,.42);color:var(--cyan)}
    .ob-hero{display:flex;align-items:flex-start;gap:12px;padding:0 0 12px;border-bottom:1px solid var(--border-1);margin:0 0 12px}
    .ob-fig-box{position:relative;flex:none;width:72px;height:72px;overflow:hidden;border:1px solid var(--border-2);border-radius:var(--radius-2);background:var(--surf-2);cursor:pointer;padding:0}
    .ob-fig-strip,.ob-tpl-strip{position:absolute;top:0;left:0;display:block;background-repeat:no-repeat;image-rendering:pixelated;pointer-events:none}
    .ob-hero-meta{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}
    .ob-hero-top{display:flex;align-items:center;gap:8px;min-width:0}
    .ob-hero-title{font-size:14px;font-weight:700;color:var(--ice);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .ob-readout{font-size:12px;line-height:1.4;color:var(--cyan-dim);margin:0}
    .ob-look-bar{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:4px}
    .ob-dot{min-width:44px;min-height:44px;padding:0;display:inline-flex;align-items:center;justify-content:center;border:1px solid var(--line);background:rgba(10,26,46,.45)}
    .ob-dot[aria-pressed="true"]{border-color:var(--cyan);background:rgba(77,216,255,.18)}
    .ob-dot-sw{display:block;width:20px;height:20px;border-radius:50%;background:var(--sw);border:1px solid rgba(255,255,255,.35)}
    .ob-look-btn{min-height:44px;padding:6px 10px;font-size:13px}
    .ob-name-row{display:flex;gap:8px;align-items:stretch}
    .ob-name-row input{flex:1 1 0;min-width:0}
    .ob-roll-btn{flex:none;min-height:44px;padding:0 12px;font-size:13px;white-space:nowrap}
    .ob-tpl-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:0}
    .ob-tpl-card{display:flex;align-items:center;gap:8px;min-height:66px;padding:8px;text-align:left;border:1px solid var(--line);background:rgba(10,26,46,.52);color:var(--ice);text-transform:none;letter-spacing:0}
    .ob-tpl-card[aria-pressed="true"]{border-color:var(--cyan);background:rgba(20,76,120,.42)}
    .ob-tpl-thumb{position:relative;flex:none;width:${FIGURE_THUMB_SIZE}px;height:${FIGURE_THUMB_SIZE}px;overflow:hidden}
    .ob-tpl-info{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
    .ob-tpl-info strong{font-size:13px;letter-spacing:.04em;text-transform:uppercase;color:var(--gold);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .ob-tpl-card[aria-pressed="true"] .ob-tpl-info strong{color:var(--cyan)}
    .ob-tpl-info span{font-size:12px;line-height:1.25;color:var(--ice);font-weight:400}
    .ob-tpl-kit{font-size:12px;line-height:1.25;color:var(--cyan-dim);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .ob-chip-row{display:flex;flex-wrap:wrap;gap:6px;margin:4px 0 8px}
    .ob-chip-btn{min-height:44px;padding:6px 10px;font-size:13px;border:1px solid var(--line);background:rgba(10,26,46,.5);color:var(--ice);text-transform:none;letter-spacing:0}
    .ob-chip-btn[aria-pressed="true"]{border-color:var(--cyan);background:rgba(20,76,120,.42);color:var(--cyan)}
    .ob-pts-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin:4px 0 8px}
    .ob-pts-bar strong{font-size:14px;color:var(--ice)}
    .ob-pts-acts{display:flex;gap:6px}
    .ob-pts-acts button{min-height:44px;padding:6px 10px;font-size:13px}
    .ob-stat-grid{display:grid;grid-template-columns:1fr;gap:6px}
    .ob-stat-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;border:1px solid var(--line);background:rgba(10,26,46,.42)}
    .ob-stat-meta{min-width:0;display:flex;flex-direction:column;gap:1px}
    .ob-stat-meta strong{font-size:13px;color:var(--ice);font-family:var(--font-mono)}
    .ob-stat-meta small{font-size:12px;color:var(--cyan-dim)}
    .ob-stat-ctl{display:flex;gap:4px;flex:none}
    .ob-st-btn{min-width:44px;min-height:44px;padding:0 8px;font-size:13px;font-family:var(--font-mono)}
    .ob-awake-hero{display:flex;flex-direction:column;align-items:center;gap:8px;padding:12px;margin:0 0 12px;border:1px solid var(--border-2);border-radius:var(--radius-2);background:var(--surf-2)}
    .ob-rank-stamp{display:inline-block;padding:2px 10px;border:1px solid var(--gold);font-family:var(--font-mono);font-size:12px;font-weight:700;letter-spacing:.16em;text-transform:uppercase;color:var(--gold)}
    .ob-awake-id{display:flex;align-items:center;gap:8px;font-size:16px;font-weight:700;color:var(--ice)}
    .ob-awake-kit{font-size:13px;color:var(--cyan-dim);margin:0}
    .ob-awake-reward{font-size:13px;color:var(--gold);margin:0 0 8px}
    .ob-qs-practice{margin:10px 0;padding:10px 12px;border:1px solid var(--line-bright);background:rgba(10,26,46,.52);text-align:left;display:flex;flex-direction:column;gap:6px}
    .ob-qs-practice p{margin:0;font-size:13px;color:var(--gold)}
    .ob-qs-practice button{min-height:44px;width:100%}
    @media (max-height:500px){.ob-chip{font-size:24px;margin-bottom:4px}}
    @media (min-width:721px) and (max-width:1099px) and (max-height:500px){.ob-overlay{padding:calc(8px + var(--sat)) calc(8px + var(--sar)) calc(8px + var(--sab)) calc(8px + var(--sal))}.ob-win{padding:14px 20px 12px}.ob-win.ob-welcome{padding:16px 20px 12px}.ob-win h2{font-size:20px;margin-bottom:8px}.ob-win p{margin-bottom:8px}.ob-roles{grid-template-columns:repeat(2,minmax(0,1fr));margin-bottom:10px}.ob-gm-cards{grid-template-columns:repeat(3,minmax(0,1fr));margin-bottom:10px}.ob-gm-styles{grid-template-columns:repeat(4,minmax(0,1fr))}.ob-role-btn{min-height:60px;padding:10px 12px}.ob-act{margin-top:8px}.ob-tpl-grid{grid-template-columns:repeat(3,minmax(0,1fr))}}
    @media (min-width:1100px){.ob-win.ob-welcome{width:min(640px,100%);padding:32px 30px 24px}.ob-win.ob-gm{width:min(680px,100%);padding:26px 26px 22px}.ob-win.ob-builder{width:min(760px,100%);padding:24px 26px 20px}.ob-roles{grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}.ob-gm-cards{grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.ob-gm-card{justify-content:flex-start}.ob-gm-styles{grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}.ob-tpl-grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.ob-stat-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}}`);

  /** The first-run window: one overlay on the window stack (ui.js), its content swapped per step. */
  let root = null, me = null;
  /** The window leaves as every window does (ui.js `closeWindow`); its leaving copy is no longer an `.ob-overlay`. */
  function close() {
    if (!root) return;
    const el = root; root = null;
    el.classList.replace('ob-overlay', 'ob-gone');
    closeWindow(me); me = null;
  }
  function key(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); ESC[at.at](); return; }
    if (e.key === 'Tab') trapTab(e, root);
  }
  // one overlay, content swapped per step; focus goes to [data-focus] or the first button. `plain`: uses the calm
  // front-door card style without System-window corner brackets. `opaque`: hides the seed app behind setup steps.
  function step(html, { plain = false, opaque = true, wide = false, gm = false, system = false, qs = false } = {}) {
    const fresh = !root;
    if (fresh) me = openWindow('onboard', () => {
      root = h('<div class="ob-overlay" role="presentation"></div>');
      root.addEventListener('click', e => {
        const t = e.target instanceof Element ? e.target : null;
        if (!t) return;
        if (t.closest('[data-intro-solo]')) {
          if (at.at === 'quickstart') gotIt();
          app.api.intro.openSolo();
          return;
        }
        if (t.closest('[data-intro-table]')) {
          if (at.at === 'quickstart') gotIt();
          void app.api.intro.startTable();
        }
      });
      document.body.appendChild(root);
      return { root, win: null };
    }, key);
    const id = 'ob' + Math.random().toString(36).slice(2, 7);
    const winClass = plain ? 'ob-win ob-welcome' : wide ? 'ob-win ob-builder' : gm ? 'ob-win ob-gm' : system ? 'ob-win ob-system' : qs ? 'ob-win ob-qs' : 'ob-win';
    const corners = system ? '<span class="cb"></span>' : '';
    root.innerHTML = `<div class="${winClass}" role="dialog" aria-modal="true" aria-labelledby="${id}">${corners}${html.replace('{id}', id)}</div>`;
    root.classList.toggle('ob-welcome-bg', opaque);
    me.win = root.firstElementChild;
    // each step's window rises as every window does; the backdrop fades in once
    void motion.enter(root.firstElementChild);
    if (fresh) void motion.enter(root, 'fade');
    const f = root.querySelector('[data-focus]') || root.querySelector('button');
    if (f) f.focus();
    return root.firstElementChild;
  }

  // the seed hunter a new install starts with becomes the player's own, neutral (no Wolf Slayer title, no canon items, skills or quest)
  const owned = (name, job = '') => s => ownSeed(s, name || 'Hunter', job);
  /** The window on screen: its step, what the step's tap has under way, the ? guide (src/core/onboarding.ts), moved only by `go`. @type {import('../core/onboarding.ts').OnboardingAt<Element>} */
  let at = { at: 'shut' };
  /**
   * Sends `e` to the window's machine. `write` is what the tap changes; on the transition that leaves setup it is written
   * with the onboarded mark in one `store.apply`, so a reload sees both or neither. A write the save refused is told
   * (ui.js `wrote`) and sent as `refused`: the step stays, and a check under way goes back to how it was before the tap.
   * Answers the write's answer, or `stale` where `e` does not apply (a late answer, a second tap).
   */
  function go(e, write = null) {
    const t = onboardStep(at, e);
    if (!t) return { ok: false, why: 'stale' };
    const change = t.marks ? (write ? both(write, atSettings(onboarded)) : atSettings(onboarded)) : write;
    if (change) {
      const r = store.apply(`onboard-${e.type}`, change);
      if (!ui.wrote('System', r)) { const back = onboardStep(at, { type: 'refused' }); if (back) moved(back); return r; }
    }
    moved(t);
    return { ok: true };
  }
  /** Takes the transition: a new step draws its window, every state paints its tap's progress, then the effects run. */
  function moved(t) {
    const was = at.at;
    at = t.to;
    if (at.at !== was) DRAW[at.at]();
    paint();
    for (const fx of t.fx) {
      if (fx.type === 'dropInvite') app.api.sync.dropInvite();
      else if (fx.type === 'cancelCreate') app.api.sync.leave();
      else if (fx.back instanceof HTMLElement && fx.back.isConnected) fx.back.focus();
    }
  }
  const busy = (b, on) => { b.disabled = on; if (on) b.setAttribute('aria-busy', 'true'); else b.removeAttribute('aria-busy'); };
  /** Paints what the step's tap has under way on the window drawn for the step: a check or a create out, a failure. */
  function paint() {
    if (at.at === 'player') busy(root.querySelector('[data-go]'), at.begin === 'checking');
    else if (at.at === 'invite') {
      const v = joinShows(at.join), q = s => root.querySelector(s), b = q('[data-go]'), mo = q('[data-obmore]');
      busy(b, v.busy); b.textContent = v.tried ? BUILDER_WORDS.tryAgain : BUILDER_WORDS.awakenJoin;
      if (v.busy) q('[data-err]').textContent = '';
      if (v.why) { q('[data-err]').textContent = why(v.why, invited()); q('[data-check]').textContent = ''; }
      if (v.tried && mo.className) { mo.textContent = BUILDER_WORDS.continueSolo; mo.className = ''; q('.ob-act').appendChild(mo); }
    } else if (at.at === 'gm') {
      const v = createShows(at.create), b = root.querySelector('[data-obcreate]');
      if (b) busy(b, v.busy);
      for (const c of root.querySelectorAll('[data-gm-kind]')) c.disabled = v.busy;
      for (const s of root.querySelectorAll('[data-gm-style]')) s.disabled = v.busy;
      const pg = root.querySelector('[data-pregens]');
      if (pg) pg.disabled = v.busy;
      root.querySelector('[data-msg]').textContent = v.why ? why(v.why) : '';
    }
  }
  /** What a failed check or join for room `code` says (src/core/sync/taps.ts). */
  const why = (kind, code = '') => tapWords(kind, code) ?? '';
  // an invite link was opened before onboarding finished and the player did not take the join path: offer it now
  const invited = () => app.api.sync.invite();
  const offerJoin = () => { const c = invited(), sy = app.api.sync; if (c && sy.conn() !== 'off' && sy.room() !== c) app.go('room'); };
  // each one's Escape too (ESC below); Skip goes on to the invite's room only once its write is saved
  const skip = () => { if (go({ type: 'skip' }, owned('Hunter')).ok) offerJoin(); };
  const more = () => { go({ type: 'more' }); };
  const sheet = () => { if (go({ type: 'sheet' }).ok) app.go('status'); };
  const gotIt = () => { go({ type: 'gotIt' }); };

  /** This phone's facts now for `role`'s next steps (src/core/first-run.ts): read, never stored. `rooms`: false hides the room steps. */
  function facts(role, rooms = app.api.sync.conn() !== 'off') {
    const sy = app.api.sync, d = sy.detail();
    if (role === 'gm') return { role, rooms, room: d.conn === 'creating' ? null : sy.room(), players: sy.remoteSheets().length };
    const h = store.active(), R = app.rules();
    return { role, rooms, points: available(h, R), room: d.joining ? null : sy.room(), joining: d.joining };
  }
  /** The next steps as list items: a done step says so in words for a screen reader and with a mark for the eye. */
  const stepsHtml = f => nextSteps(f, app.rules()).map(s => `<li data-k="${s.key}"${s.done ? ' data-done' : ''}><span class="ob-mark" aria-hidden="true">${s.done ? '✓' : '○'}</span><span>${s.done ? '<span class="sr-only">Done: </span>' : ''}${esc(s.words)}</span></li>`).join('');
  const nextHtml = (f, hideWhenAllDone = false) => {
    const steps = nextSteps(f, app.rules());
    if (!steps.length) return '';
    const allDone = hideWhenAllDone && steps.every(s => s.done);
    return `<div data-obnext-wrap${allDone ? ' hidden' : ''}><div class="ob-h3">Next steps</div><ol class="ob-tips ob-next" data-obnext${hideWhenAllDone ? ' data-hide-done="1"' : ''}>${stepsHtml(f)}</ol></div>`;
  };
  /** Whether Hunter created still offers Join a room: the join step is listed, not done and not under way. */
  const mayJoin = f => f.rooms && f.room === null && f.joining === null;
  // the open window's next steps and primer drawer follow the room as it changes
  function freshen() {
    const list = root && root.querySelector('[data-obnext]');
    if (list) {
      const f = facts(list.closest('[data-role]').dataset.role, list.closest('[data-rooms]') ? list.closest('[data-rooms]').dataset.rooms === 'yes' : undefined);
      const li = stepsHtml(f); if (list.innerHTML !== li) list.innerHTML = li;
      const wrap = list.closest('[data-obnext-wrap]');
      if (wrap && list.dataset.hideDone === '1') wrap.hidden = nextSteps(f, app.rules()).every(s => s.done);
      const j = root.querySelector('[data-objoin]'); if (j) j.hidden = !mayJoin(f);
    }
    syncPrimer();
  }
  app.on('sync:room', freshen);
  app.on('sync:status', freshen);
  app.on('sync:docs', freshen);
  app.on('change', freshen);

  /** Collapsible 4-minute world primer read aloud before Session 1 (src/core/first-run.ts `WORLD_PRIMER`). */
  const primerHtml = () => {
    const gmTable = app.seat() === 'gm'
      ? '<div class="ob-primer-gm"><button type="button" class="primary" data-intro-table>Show pictures to the table</button></div>'
      : '';
    return `<div class="ob-primer-wrap"><details class="ui-fold ob-primer" data-primer><summary>Read aloud: World primer</summary><div class="ob-primer-body">${gmTable}${WORLD_PRIMER.map(p => `<p>${esc(p)}</p>`).join('')}</div></details><div class="ob-primer-actions"><button type="button" data-intro-solo>Play intro cards</button></div></div>`;
  };
  /** Shows or hides the primer drawer inside an open ? Quick Start window based on seat and room rules. */
  function syncPrimer() {
    const slot = root && root.querySelector('[data-primer-slot]');
    if (!slot) return;
    const seat = app.seat();
    const show = showsPrimer(seat, app.rules());
    slot.hidden = !show;
    const has = !!slot.querySelector('[data-primer]');
    if (show && (!has || slot.dataset.seat !== seat)) {
      slot.dataset.seat = seat;
      slot.innerHTML = primerHtml();
    } else if (!show && has) {
      delete slot.dataset.seat;
      slot.innerHTML = '';
    }
  }

  function welcome() {
    const W = WELCOME_WORDS;
    const inviteNote = invited() && app.api.sync.conn() !== 'off'
      ? `<p class="ob-invite">You were invited to room <b>${esc(invited())}</b>. Choose <b>${esc(W.playerLabel)}</b> to join it.</p>`
      : '';
    const hasServer = app.api.sync.conn() !== 'off';
    const w = step(`<h2 id="{id}">${esc(W.title)}</h2>
      <p class="ob-lead">${esc(W.lead)}</p>${inviteNote}
      <ul class="ob-roles">
        <li><button type="button" class="ob-role-btn primary" data-focus data-player><strong>${esc(W.playerLabel)}</strong><span>${esc(W.playerLine)}</span></button></li>
        <li><button type="button" class="ob-role-btn" data-gm><strong>${esc(W.gmLabel)}</strong><span>${esc(W.gmLine)}</span></button></li>
      </ul>
      <div class="ob-welcome-act">
        ${hasServer ? `<button type="button" class="ob-skip" data-recover>${esc(W.recover)}</button>` : ''}
        <button type="button" class="ob-skip" data-skip>${esc(W.skip)}</button>
      </div>`, { plain: true, opaque: true });
    w.querySelector('[data-player]').addEventListener('click', () => go({ type: 'player' }));
    w.querySelector('[data-gm]').addEventListener('click', () => go({ type: 'gm' }));
    w.querySelector('[data-recover]')?.addEventListener('click', () => { if (go({ type: 'skip' }, owned('Hunter')).ok) app.go('room'); });
    w.querySelector('[data-skip]').addEventListener('click', skip);
  }

  /** Paints a 72px animated Wesnoth sprite preview into `box`, optionally playing its attack clip once before idle. */
  function paintHeroSprite(box, figId, color, playAction, isAlive) {
    const el = box && box.querySelector('[data-ob-fig]');
    if (!el || !figId) return;
    const c = figureCanRecolor(figId) ? (color || null) : null;
    const apply = strip => {
      if (!strip || !isAlive() || !el.isConnected) return;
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
      const startIdle = () => {
        const idle = strip.sheet.clips.idle;
        if (idle && idle.cells.length >= 2 && !motion.reduced()) {
          void motion.frames(el, idle.cells, idle.holds, { cellW: strip.cellW, loop: true });
        } else {
          motion.stop(el);
        }
      };
      const act = playAction ? resolveFigureClip(strip.sheet, 'slash') : null;
      if (act && act.clip.cells.length >= 2 && !motion.reduced()) {
        void motion.frames(el, act.clip.cells, act.clip.holds, { cellW: strip.cellW, loop: false }).then(() => {
          if (isAlive() && el.isConnected) startIdle();
        });
      } else {
        startIdle();
      }
    };
    const hit = peekSpriteStrip(figId, c);
    if (hit) apply(hit);
    else void loadSpriteStrip(figId, c).then(apply);
  }

  /** Builds a concise 1-line combat readout for a hunter + its derived sheet. */
  function combatReadout(h, sh, R) {
    const parts = [`HP ${sh.hpMax}`, `Mana ${sh.manaMax}`, `Speed ${sh.speed}`];
    const bag = bagOf(h, R);
    const weapon = h.equipped.weapon ? bag.find(i => i.id === h.equipped.weapon) : null;
    const offhand = h.equipped.offhand ? bag.find(i => i.id === h.equipped.offhand) : null;
    const chest = h.equipped.chest ? bag.find(i => i.id === h.equipped.chest) : null;
    if (weapon) parts.push(weapon.dice ? `${weapon.name} (${weapon.dice})` : weapon.name);
    else if (offhand) parts.push(offhand.name);
    else if (chest) parts.push(chest.name);
    if (h.skills.length) parts.push(h.skills.map(s => s.name).join(', '));
    return parts.join(' · ');
  }

  /** Unified Template / Scratch hunter builder shared by invite links (`invite`) and direct player setup (`player`). */
  function hunterBuilder(invitedCode) {
    const B = BUILDER_WORDS, sy = app.api.sync, R = app.rules();
    const isInvite = Boolean(invitedCode);
    const hasServer = sy.status() !== 'off';
    const budget = Math.max(0, Math.trunc(R.fight.creationPoints));

    /** @type {{ mode: 'template' | 'scratch'; templateId: import('../core/hunter/templates.ts').StarterTemplateId; scratchJob: import('../core/registry/jobs.ts').CommonClassName | ''; scratchStats: Partial<Record<import('../core/stats.ts').StatKey, number>>; look: import('../core/hunter/templates.ts').HunterLook; customLook: boolean; heroGen: number; seq: number; tm: ReturnType<typeof setTimeout> | 0 }} */
    const form = {
      mode: 'template',
      templateId: STARTER_TEMPLATES[0].id,
      scratchJob: '',
      scratchStats: {},
      look: { ...STARTER_TEMPLATES[0].look },
      customLook: false,
      heroGen: 0,
      seq: 0,
      tm: 0,
    };

    const invBar = isInvite
      ? `<div class="ob-invbar"><span class="ob-chip-sm" data-roomchip aria-label="Room code ${esc(invitedCode)}"><span>${esc(invitedCode.slice(0, 3))}</span><span>${esc(invitedCode.slice(3))}</span></span><span class="ob-chk" role="status" data-check>Checking the room...</span></div>`
      : '';
    const paletteHtml = HUNTER_LOOK_PRESETS.map(p =>
      `<button type="button" class="ob-dot" data-ob-color="${p.color}" aria-pressed="${form.look.color === p.color}" aria-label="Color ${esc(p.label)}"><span class="ob-dot-sw" style="--sw:${p.color}" aria-hidden="true"></span></button>`).join('');
    const tplCardsHtml = STARTER_TEMPLATES.map(t => {
      const off = figureThumbOffset(FIGURE_SHEETS[t.look.figure], FIGURE_THUMB_SIZE);
      const gearLbl = t.items[0] ? t.items[0].name : '';
      return `<button type="button" class="ob-tpl-card" data-tpl="${t.id}" aria-pressed="${t.id === form.templateId}">
        <span class="ob-tpl-thumb"><span class="ob-tpl-strip" data-ob-tpl-thumb="${t.id}" style="left:${off.left}px;top:${off.top}px"></span></span>
        <span class="ob-tpl-info"><strong>${esc(t.job)}</strong><span>${esc(t.role)}</span><span class="ob-tpl-kit">${esc(t.skills[0].name)} · ${esc(gearLbl)}</span></span>
      </button>`;
    }).join('');
    const scratchJobsHtml = [
      `<button type="button" class="ob-chip-btn" data-scratch-job="" aria-pressed="true">${esc(B.scratchNoClass)}</button>`,
      ...STARTER_TEMPLATES.map(t => `<button type="button" class="ob-chip-btn" data-scratch-job="${t.job}" aria-pressed="false">${esc(t.job)}</button>`),
    ].join('');
    const scratchStatsHtml = STAT_KEYS.map(k => `<div class="ob-stat-row" data-st-row="${k}">
      <div class="ob-stat-meta"><strong data-st-val="${k}">${k.toUpperCase()} 10</strong><small>${esc(STAT_PLAIN_EFFECTS[k])}</small></div>
      <div class="ob-stat-ctl">
        <button type="button" class="ob-st-btn" data-st-dec="${k}" aria-label="Lower ${k.toUpperCase()} by 1">-1</button>
        <button type="button" class="ob-st-btn" data-st-inc="${k}" aria-label="Raise ${k.toUpperCase()} by 1">+1</button>
        <button type="button" class="ob-st-btn" data-st-inc4="${k}" aria-label="Raise ${k.toUpperCase()} by 4">+4</button>
      </div>
    </div>`).join('');

    const roomField = !isInvite && hasServer
      ? `<div class="field"><label><span class="lbl">${esc(B.roomLabel)}</span><input type="text" data-room autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABC234" aria-describedby="ob-room-help"></label><small class="ob-help" id="ob-room-help">${esc(B.roomHelp)}</small><small class="ob-chk" role="status" data-check></small></div>`
      : '';
    const actButtons = isInvite
      ? `<div class="ob-act"><button type="button" class="primary" data-go>${esc(B.awakenJoin)}</button></div><button type="button" class="ob-skip" data-obmore>${esc(B.otherOptions)}</button>`
      : `<div class="ob-act"><button type="button" data-back>Back</button><button type="button" class="primary" data-go>${esc(B.awakenSolo)}</button></div><button type="button" class="ob-skip" data-skip>Skip</button>`;

    const w = step(`<h2 id="{id}">${esc(isInvite ? B.titleInvite : B.titleDirect)}</h2>${invBar}
      <div class="ob-mode-seg" role="tablist" aria-label="Build method">
        <button type="button" role="tab" data-ob-mode="template" aria-selected="true">${esc(B.tabTemplate)}</button>
        <button type="button" role="tab" data-ob-mode="scratch" aria-selected="false">${esc(B.tabScratch)}</button>
      </div>
      <div class="ob-hero">
        <button type="button" class="ob-fig-box" data-ob-prev-box aria-label="Play attack animation"><span class="ob-fig-strip" data-ob-fig></span></button>
        <div class="ob-hero-meta">
          <div class="ob-hero-top"><span data-ob-badge></span><span class="ob-hero-title" data-ob-hero-title></span></div>
          <p class="ob-readout" data-ob-readout></p>
          <div class="ob-look-bar">
            ${paletteHtml}
            <button type="button" class="ob-look-btn" data-ob-shuffle>${esc(B.shuffleLook)}</button>
            <button type="button" class="ob-look-btn" data-ob-appearance>${esc(B.fullAppearance)}</button>
          </div>
        </div>
      </div>
      <div class="ob-form">
        <div class="field"><label class="lbl" for="ob-name-in">${esc(B.nameLabel)}</label><div class="ob-name-row"><input id="ob-name-in" type="text" data-name data-focus maxlength="60" autocomplete="off" enterkeyhint="go" placeholder="${esc(B.namePlaceholder)}"><button type="button" class="ob-roll-btn" data-roll-name>${esc(B.rollName)}</button></div></div>
        <div data-ob-pane="template">
          <div class="ob-tpl-grid" role="group" aria-label="Starter templates">${tplCardsHtml}</div>
        </div>
        <div data-ob-pane="scratch" hidden>
          <div class="field"><span class="lbl">${esc(B.scratchClassLabel)}</span><div class="ob-chip-row" role="group" aria-label="Starting class">${scratchJobsHtml}</div></div>
          <div class="ob-pts-bar"><strong data-scratch-left></strong><div class="ob-pts-acts"><button type="button" data-scratch-auto>${esc(B.autoFill)}</button><button type="button" data-scratch-reset>${esc(B.resetPoints)}</button></div></div>
          <div class="ob-stat-grid">${scratchStatsHtml}</div>
        </div>
        ${roomField}
        <div class="ob-err" role="alert" data-err></div>
      </div>${actButtons}`, { opaque: true, wide: true });

    const q = s => w.querySelector(s), err = q('[data-err]'), nm = q('[data-name]');
    const room = q('[data-room]'), chk = q('[data-check]');

    const spentNow = () => STAT_KEYS.reduce((n, k) => n + (form.scratchStats[k] || 0), 0);
    const pointsLeft = () => Math.max(0, budget - spentNow());

    const syncSubmitLabel = () => {
      if (isInvite) return;
      const hasCode = room && Boolean(sy.parseInvite(room.value) || room.value.trim());
      q('[data-go]').textContent = hasCode ? B.awakenJoin : B.awakenSolo;
    };

    const syncBuilder = (playAction = false) => {
      const curR = app.rules();
      const curName = nm.value.trim() || 'Hunter';
      const pv = form.mode === 'template'
        ? previewStarterHunter({ name: curName, templateId: form.templateId, look: form.look }, curR)
        : previewStarterHunter({ name: curName, job: form.scratchJob, stats: { ...form.scratchStats }, look: form.look }, curR);
      const figId = hunterFigure(pv.hunter);
      const badgeHtml = app.api.identity.badge({ name: nm.value.trim() || '?', emblem: form.look.emblem, color: form.look.color, rank: 'E' });
      q('[data-ob-badge]').innerHTML = badgeHtml;
      if (form.mode === 'template') {
        const tpl = starterTemplateById(form.templateId) || STARTER_TEMPLATES[0];
        q('[data-ob-hero-title]').textContent = `${tpl.job} · ${tpl.role}`;
      } else {
        q('[data-ob-hero-title]').textContent = form.scratchJob ? `${form.scratchJob} · From scratch` : 'Custom hunter · From scratch';
      }
      q('[data-ob-readout]').textContent = combatReadout(pv.hunter, pv.sheet.sheet, curR);
      for (const dot of w.querySelectorAll('[data-ob-color]')) {
        dot.setAttribute('aria-pressed', String(dot.dataset.obColor === form.look.color));
      }
      for (const tab of w.querySelectorAll('[data-ob-mode]')) {
        tab.setAttribute('aria-selected', String(tab.dataset.obMode === form.mode));
      }
      q('[data-ob-pane="template"]').hidden = form.mode !== 'template';
      q('[data-ob-pane="scratch"]').hidden = form.mode !== 'scratch';
      for (const card of w.querySelectorAll('[data-tpl]')) {
        card.setAttribute('aria-pressed', String(card.dataset.tpl === form.templateId));
      }
      for (const chip of w.querySelectorAll('[data-scratch-job]')) {
        chip.setAttribute('aria-pressed', String(chip.dataset.scratchJob === form.scratchJob));
      }
      const left = pointsLeft();
      q('[data-scratch-left]').textContent = `${B.scratchPointsLabel}: ${left} left`;
      q('[data-scratch-reset]').disabled = spentNow() === 0;
      for (const k of STAT_KEYS) {
        const placed = form.scratchStats[k] || 0;
        q(`[data-st-val="${k}"]`).textContent = `${k.toUpperCase()} ${10 + placed}`;
        q(`[data-st-dec="${k}"]`).disabled = placed <= 0;
        q(`[data-st-inc="${k}"]`).disabled = left < 1;
        q(`[data-st-inc4="${k}"]`).disabled = left < 1;
      }
      const gen = ++form.heroGen;
      paintHeroSprite(q('[data-ob-prev-box]'), figId, form.look.color, playAction, () => gen === form.heroGen && w.isConnected);
      syncSubmitLabel();
    };

    // Hydrate all 6 template card Wesnoth thumbnails once.
    for (const t of STARTER_TEMPLATES) {
      const el = w.querySelector(`[data-ob-tpl-thumb="${t.id}"]`);
      if (!el) continue;
      const paintThumb = strip => {
        if (!strip || !el.isConnected) return;
        el.style.width = `${strip.stripW}px`;
        el.style.height = `${strip.stripH}px`;
        el.style.backgroundImage = `url("${strip.url}")`;
        el.style.backgroundSize = `${strip.stripW}px ${strip.stripH}px`;
        el.dataset.figReady = '1';
      };
      const hit = peekSpriteStrip(t.look.figure, t.look.color);
      if (hit) paintThumb(hit);
      else void loadSpriteStrip(t.look.figure, t.look.color).then(paintThumb);
    }

    syncBuilder(false);

    // Event delegation inside builder
    w.addEventListener('click', async e => {
      const t = e.target instanceof Element ? e.target : null;
      if (!t) return;
      const modeBtn = t.closest('[data-ob-mode]');
      if (modeBtn) {
        const nextMode = modeBtn.dataset.obMode === 'scratch' ? 'scratch' : 'template';
        if (nextMode !== form.mode) { form.mode = nextMode; syncBuilder(false); }
        return;
      }
      const tplBtn = t.closest('[data-tpl]');
      if (tplBtn) {
        const found = starterTemplateById(tplBtn.dataset.tpl);
        if (found) {
          form.templateId = found.id;
          if (!form.customLook) form.look = { ...found.look };
          syncBuilder(true);
        }
        return;
      }
      const dotBtn = t.closest('[data-ob-color]');
      if (dotBtn) {
        form.customLook = true;
        form.look = { ...form.look, color: dotBtn.dataset.obColor };
        syncBuilder(false);
        return;
      }
      if (t.closest('[data-ob-prev-box]')) {
        syncBuilder(true);
        return;
      }
      if (t.closest('[data-ob-shuffle]')) {
        const next = randomHunterLook({ figure: form.look.figure, color: form.look.color }, cryptoRandom(), cryptoRandom());
        form.customLook = true;
        form.look = { ...form.look, figure: next.figure, color: next.color };
        syncBuilder(true);
        return;
      }
      if (t.closest('[data-ob-appearance]')) {
        const activeJob = form.mode === 'template' ? (starterTemplateById(form.templateId)?.job || '') : form.scratchJob;
        const picked = await app.api.identity.pickLook({
          name: nm.value.trim() || 'Hunter',
          job: activeJob,
          rank: 'E',
          figure: isHunterFigureId(form.look.figure) ? form.look.figure : '',
          color: form.look.color,
          emblem: form.look.emblem,
        });
        if (picked && w.isConnected) {
          form.customLook = true;
          form.look = { figure: picked.figure, color: picked.color, emblem: picked.emblem };
          syncBuilder(true);
        }
        return;
      }
      if (t.closest('[data-roll-name]')) {
        nm.value = rollHunterName(cryptoRandom(), nm.value);
        err.textContent = '';
        syncBuilder(false);
        return;
      }
      const jobBtn = t.closest('[data-scratch-job]');
      if (jobBtn) {
        const rawJob = jobBtn.dataset.scratchJob || '';
        form.scratchJob = isJobName(rawJob) ? rawJob : '';
        const matched = STARTER_TEMPLATES.find(x => x.job === form.scratchJob);
        if (matched && !form.customLook) form.look = { ...matched.look };
        syncBuilder(true);
        return;
      }
      if (t.closest('[data-scratch-auto]')) {
        for (const k of STAT_KEYS) delete form.scratchStats[k];
        const plan = form.scratchJob ? starterStatPlan(form.scratchJob, app.rules()) : { str: 4, agi: 4, vit: 4 };
        let left = budget;
        for (const k of STAT_KEYS) {
          const n = Math.min(left, Math.max(0, Math.trunc(plan[k] || 0)));
          if (n > 0) { form.scratchStats[k] = n; left -= n; }
        }
        syncBuilder(false);
        return;
      }
      if (t.closest('[data-scratch-reset]')) {
        for (const k of STAT_KEYS) delete form.scratchStats[k];
        syncBuilder(false);
        return;
      }
      const decBtn = t.closest('[data-st-dec]');
      if (decBtn) {
        const k = decBtn.dataset.stDec;
        const cur = form.scratchStats[k] || 0;
        if (cur > 1) form.scratchStats[k] = cur - 1; else delete form.scratchStats[k];
        syncBuilder(false);
        return;
      }
      const incBtn = t.closest('[data-st-inc]');
      if (incBtn) {
        const k = incBtn.dataset.stInc;
        if (pointsLeft() >= 1) { form.scratchStats[k] = (form.scratchStats[k] || 0) + 1; syncBuilder(false); }
        return;
      }
      const inc4Btn = t.closest('[data-st-inc4]');
      if (inc4Btn) {
        const k = inc4Btn.dataset.stInc4;
        const add = Math.min(4, pointsLeft());
        if (add > 0) { form.scratchStats[k] = (form.scratchStats[k] || 0) + add; syncBuilder(false); }
      }
    });

    nm.addEventListener('input', () => {
      if (err.textContent) err.textContent = '';
      q('[data-ob-badge]').innerHTML = app.api.identity.badge({ name: nm.value.trim() || '?', emblem: form.look.emblem, color: form.look.color, rank: 'E' });
    });

    // Room check wiring (invite link checks at once; direct field debounces 300 ms)
    const codeIn = () => (room ? room.value.trim().toUpperCase() : '');
    const showCheck = () => {
      clearTimeout(form.tm); const n = ++form.seq, c = codeIn(); chk.textContent = '';
      if (parseRoomCode(c) !== null) form.tm = setTimeout(async () => { const r = await sy.check(c); if (n === form.seq && w.isConnected) chk.textContent = !r.ok ? why('net') : r.exists ? 'Room found.' : why('notfound', c); }, 300);
      syncSubmitLabel();
    };
    if (isInvite) {
      sy.check(invitedCode).then(r => { if (!w.isConnected) return; chk.textContent = !r.ok ? why('net') : r.exists ? 'Room found.' : why('notfound', invitedCode); });
    } else if (room) {
      room.addEventListener('input', e => {
        let v = room.value; if (!/^[A-Za-z0-9]{0,6}$/.test(v)) v = sy.parseInvite(v) || v;
        v = v.toUpperCase(); if (!e.isComposing && room.value !== v) { const a = room.selectionStart, z = room.selectionEnd, same = v.length === room.value.length; room.value = v; if (same && a != null) room.setSelectionRange(a, z); } showCheck();
      });
      if (invited()) { room.value = invited(); showCheck(); }
    }

    const submit = async () => {
      const name = nm.value.trim();
      if (!name) { err.textContent = 'Enter a name for your hunter.'; nm.focus(); return; }
      const code = isInvite ? invitedCode : (room ? (sy.parseInvite(room.value) || codeIn()) : '');
      if (!isInvite && code && parseRoomCode(code) === null) { err.textContent = `Room codes are ${CODE_LEN} characters.`; room.focus(); return; }
      err.textContent = '';
      if (code) {
        if (!go({ type: 'try' }).ok) return;
        const r = await sy.check(code);
        if (!r.ok || !r.exists) {
          if (isInvite) { go({ type: 'missed', why: r.ok ? 'notfound' : 'net' }); return; }
          if (go({ type: 'missed', why: r.ok ? 'notfound' : 'net' }).ok) { err.textContent = `${r.ok ? why('notfound', code) : why('net')} Or clear the room code to awaken without a room.`; room.focus(); }
          return;
        }
      }
      const curR = app.rules();
      const at = new Date().toISOString();
      const write = form.mode === 'template'
        ? s => applyStarterTemplate(s, { name, templateId: form.templateId, look: form.look }, curR, at)
        : s => applyScratchHunter(s, { name, job: form.scratchJob, stats: { ...form.scratchStats }, look: form.look }, curR, at);
      if (!go({ type: isInvite ? 'joined' : 'begun' }, write).ok) return;
      if (code) await joinBehind(code);
    };

    q('[data-go]').addEventListener('click', submit);
    nm.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
    if (isInvite) {
      q('[data-obmore]').addEventListener('click', more);
    } else {
      q('[data-back]').addEventListener('click', () => go({ type: 'back' }));
      q('[data-skip]').addEventListener('click', skip);
    }
  }

  // opened from an invite link on a new device: unified builder with room code pinned, nothing saved until room exists
  function invite() { hunterBuilder(invited()); }

  // opened from Front Door -> Play as a Hunter: unified builder with optional room code
  function player() { hunterBuilder(''); }

  function gm() {
    const G = GM_SETUP_WORDS, sy = app.api.sync, offer = sy.conn() !== 'off' && !invited();
    const stylesHtml = RULE_PRESETS.map(p =>
      `<button type="button" class="ob-gm-style-chip" data-gm-style="${esc(p.id)}" aria-pressed="${p.id === 'standard'}">${esc(p.name)}</button>`).join('');
    const w = step(`<h2 id="{id}">${esc(G.title)}</h2>
      <div class="ob-gm-cards">
        <button type="button" class="ob-gm-card" data-gm-kind="starter" aria-pressed="true"><strong>${esc(G.starterLabel)}</strong><span>${esc(G.starterLine)}</span></button>
        <button type="button" class="ob-gm-card" data-gm-kind="blank" aria-pressed="false"><strong>${esc(G.blankLabel)}</strong><span>${esc(G.blankLine)}</span></button>
        <button type="button" class="ob-gm-card" data-gm-kind="shared" aria-pressed="false"><strong>${esc(G.sharedLabel)}</strong><span>${esc(G.sharedLine)}</span></button>
      </div>
      <div class="ob-gm-styles-wrap" data-gm-styles-wrap>
        <span class="ob-gm-style-lbl" id="ob-gm-style-lbl">${esc(G.styleLabel)}</span>
        <div class="ob-gm-styles" role="group" aria-labelledby="ob-gm-style-lbl">${stylesHtml}</div>
        <p class="ob-gm-style-desc" data-gm-style-desc>${esc(RULE_PRESETS[0].line)}</p>
      </div>
      <div class="ob-opt" data-pregens-wrap>
        <label class="ob-check"><input type="checkbox" data-pregens><span>${esc(G.pregensLabel)}</span></label>
      </div>
      <p class="ob-err" role="status" data-msg></p>
      <div class="ob-act">${offer
        ? `<button type="button" class="primary" data-focus data-obcreate>${esc(G.createAndStart)}</button><button type="button" data-gmoffline>${esc(G.startOffline)}</button>`
        : `<button type="button" class="primary" data-focus data-gmoffline>${esc(G.startCampaign)}</button>`}</div>
      <div class="ob-gm-foot"><button type="button" class="ob-skip" data-back>Back</button><button type="button" class="ob-skip" data-skip>Skip</button></div>`, { opaque: true, gm: true });
    const q = s => w.querySelector(s);
    const kindBtns = [...w.querySelectorAll('[data-gm-kind]')];
    const styleBtns = [...w.querySelectorAll('[data-gm-style]')];
    const createBtn = q('[data-obcreate]');
    const offlineBtn = q('[data-gmoffline]');
    const pickedKind = () => {
      const k = kindBtns.find(b => b.getAttribute('aria-pressed') === 'true')?.dataset.gmKind;
      return k === 'blank' || k === 'shared' ? k : 'starter';
    };
    const pickedStyle = () => {
      const id = styleBtns.find(b => b.getAttribute('aria-pressed') === 'true')?.dataset.gmStyle;
      return rulePresetById(id || '') || RULE_PRESETS[0];
    };
    const syncGmChoice = () => {
      const k = pickedKind();
      q('[data-pregens-wrap]').hidden = k !== 'starter';
      q('[data-gm-styles-wrap]').hidden = k === 'shared';
      if (createBtn) createBtn.textContent = k === 'shared' ? G.createAndImport : G.createAndStart;
      if (offlineBtn) offlineBtn.textContent = offer ? (k === 'shared' ? G.importOffline : G.startOffline) : (k === 'shared' ? G.importCampaign : G.startCampaign);
    };
    for (const b of kindBtns) {
      b.addEventListener('click', () => {
        for (const other of kindBtns) other.setAttribute('aria-pressed', String(other === b));
        syncGmChoice();
      });
    }
    for (const b of styleBtns) {
      b.addEventListener('click', () => {
        for (const other of styleBtns) other.setAttribute('aria-pressed', String(other === b));
        const p = pickedStyle();
        q('[data-gm-style-desc]').textContent = p ? p.line : '';
      });
    }
    const styleStep = () => {
      const preset = pickedStyle();
      if (!preset || preset.id === 'standard') return s => s;
      const R = app.rules();
      return s => {
        const next = applyTableOverrides(s, preset.ov);
        if (isRefused(next) || next === s) return next;
        return told(next, { at: new Date().toISOString(), cap: R.logCap }, rulePresetSaid(preset));
      };
    };
    const campaignStep = () => {
      const k = pickedKind();
      if (k === 'starter') return both(starterStep(app, { includePregens: !!q('[data-pregens]').checked }), styleStep());
      const blank = both(owned('Hunter'), atSettings(st => chooseMode(st, 'gm')));
      return k === 'blank' ? both(blank, styleStep()) : blank;
    };
    if (createBtn) createBtn.addEventListener('click', async () => {
      const k = pickedKind();
      if (!go({ type: 'create' }).ok) return;
      try { await sy.create(); }
      catch (e) { go({ type: 'createFailed', why: e && e.kind ? e.kind : 'net' }); return; }
      const g = go({ type: 'created' }, campaignStep());
      if (g.ok) {
        app.go('room');
        if (k === 'shared' && !ui.modalOpen()) void app.api.share.openImport();
      } else if ('why' in g && g.why !== READ_ONLY && root) {
        const msg = root.querySelector('[data-msg]');
        if (msg) msg.textContent = 'Could not load the starter campaign. Choose Blank campaign instead.';
      }
    });
    offlineBtn.addEventListener('click', () => {
      const k = pickedKind();
      const g = go({ type: k === 'starter' ? 'starter' : 'blank' }, campaignStep());
      if (g.ok) {
        if (invited() && sy.conn() !== 'off') offerJoin();
        else app.go('gm');
        if (k === 'shared' && !ui.modalOpen()) void app.api.share.openImport();
      } else if ('why' in g && g.why !== READ_ONLY) {
        q('[data-msg]').textContent = 'Could not load the starter campaign. Choose Blank campaign instead.';
      }
    });
    q('[data-back]').addEventListener('click', () => go({ type: 'back' }));
    q('[data-skip]').addEventListener('click', skip);
  }

  // a join typed or invited during setup runs behind Hunter created: its list says Joining, then In room; a failed join
  // is a toast, and the join step stays not done with Join a room offered again. Nothing navigates under the window.
  async function joinBehind(code) {
    const sy = app.api.sync, joining = sy.joinRoom(code, { hunterId: store.active().id });
    freshen();
    try { await joining; } // rejects only with a tap's kind (src/edge/sync.ts)
    catch (e) { ui.toast('System', why(e && e.kind ? e.kind : 'net', code), { kind: 'warning' }); freshen(); return; }
    ui.toast('System', `Joined room ${code}.`, { kind: 'info' });
    freshen();
  }

  // System Awakening beat: shown right after creating a hunter; the save is already onboarded, so a reload skips setup
  function hunterCreated() {
    const AW = AWAKENING_WORDS, h = store.active(), R = app.rules(), f = facts('player');
    const sh = hunterSheet(h, R).sheet;
    const badgeHtml = app.api.identity.badge({ name: h.name, emblem: h.emblem, color: h.color, rank: h.rank });
    const canPractice = app.api.tutorialGate.available();
    const rewardLine = canPractice ? `<p class="ob-awake-reward">${esc(TUTORIAL_WORDS.offerReward)}</p>` : '';
    const actsHtml = canPractice
      ? `<button type="button" class="primary" data-focus data-ob-practice>${esc(TUTORIAL_WORDS.offerCta)}</button><button type="button" data-obsheet>${esc(AW.openSheet)}</button><button type="button" data-objoin${mayJoin(f) ? '' : ' hidden'}>${esc(AW.joinRoom)}</button>`
      : `<button type="button" class="primary" data-focus data-obsheet>${esc(AW.openSheet)}</button><button type="button" data-objoin${mayJoin(f) ? '' : ' hidden'}>${esc(AW.joinRoom)}</button>`;
    const w = step(`<div class="n-tag">${esc(AW.tag)}</div><h2 id="{id}">${esc(AW.title)}</h2>
      <div class="ob-awake-hero" data-ob-awakened>
        <span class="ob-rank-stamp">${esc(AW.rankBadge)}</span>
        <span class="ob-fig-box" data-ob-awake-box aria-hidden="true"><span class="ob-fig-strip" data-ob-fig></span></span>
        <div class="ob-awake-id">${badgeHtml}<span>${esc(h.name)}${h.job ? ` · ${esc(h.job)}` : ''}</span></div>
        <p class="ob-awake-kit">${esc(combatReadout(h, sh, R))}</p>
      </div>
      <div data-role="player">${nextHtml(f, true)}</div>
      ${rewardLine}
      <div class="ob-act">${actsHtml}</div>`, { opaque: true, system: true });
    paintHeroSprite(w.querySelector('[data-ob-awake-box]'), hunterFigure(h), h.color, true, () => w.isConnected);
    const practiceBtn = w.querySelector('[data-ob-practice]');
    if (practiceBtn) practiceBtn.addEventListener('click', () => { sheet(); app.api.tutorialGate.start(); });
    w.querySelector('[data-obsheet]').addEventListener('click', sheet);
    w.querySelector('[data-objoin]').addEventListener('click', () => { if (go({ type: 'join' }).ok) app.go('room'); });
  }

  // the ? guide: it opens over no other window, and gives the focus back to what had it (onboarding.ts `quickstart`)
  function quickstart() {
    const role = app.isGM() ? 'gm' : 'player';
    const canPractice = role === 'player' && app.api.tutorialGate.available();
    const practiceHtml = canPractice
      ? `<div class="ob-qs-practice" data-qs-practice><p>${esc(TUTORIAL_WORDS.offerReward)}</p><button type="button" class="primary" data-quickstart-practice>${esc(TUTORIAL_WORDS.offerCta)}</button></div>`
      : '';
    const w = step(`<h2 id="{id}">How it works</h2>
      <p>${esc(ABOUT)}</p>
      <div data-role="${role}">${nextHtml(facts(role), true)}</div>
      <div class="ob-h3">Tips</div><ol class="ob-tips">${TIPS[role].map(t => `<li>${esc(t)}</li>`).join('')}</ol>
      ${practiceHtml}
      <div data-primer-slot></div>
      <div class="ob-act"><button type="button" class="primary" data-focus data-ok>Close</button></div>`, { opaque: false, qs: true });
    syncPrimer();
    const replayBtn = w.querySelector('[data-quickstart-practice]');
    if (replayBtn) replayBtn.addEventListener('click', () => { gotIt(); app.api.tutorialGate.start(); });
    w.querySelector('[data-ok]').addEventListener('click', gotIt);
  }

  /** Each state's window; `shut` takes the window away. */
  const DRAW = { shut: close, quickstart, welcome, invite, player, gm, hunterCreated };
  /** What Escape does on each window: a setup step's Skip, the invite's other options, the confirmation's first way out, the guide's Close. */
  const ESC = { shut: () => {}, quickstart: gotIt, welcome: skip, invite: more, player: skip, gm: skip, hunterCreated: sheet };
  app.api.onboard = { quickstart: () => { go({ type: 'help', back: document.activeElement }); } };
  app.on('ready', () => {
    if (!store.get().settings.onboarded && !store.readOnly) go({ type: 'start', invited: !!invited() && app.api.sync.conn() !== 'off' });
  });
}
