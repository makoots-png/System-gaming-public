// tutorial-gate.js: 3-beat optional Practice Gate UI, 5x4 Wesnoth mini-arena, idle Fight warmup card, and
// non-blocking Status offer banner. Delegates all combat steps and once-per-hunter rewards to src/core/tutorial-gate.ts.
// Never writes save.fight or touches a GM fight in the room.
import { isRefused } from '../core/save-step.ts';
import { rowHp, isUp } from '../core/combat/row-hp.ts';
import { hunterFigure } from '../core/combat/row-figure.ts';
import { rowIcon } from '../core/combat/row-icon.ts';
import {
  clipForAbility,
  figureCanRecolor,
  figureThumbOffset,
  resolveFigureClip,
} from '../core/registry/sprites/figure-sheet.ts';
import { STAT_SHORT } from '../core/stats.ts';
import {
  PRACTICE_GOBLIN_HP,
  PRACTICE_GOBLIN_ID,
  PRACTICE_GRID,
  PRACTICE_HUNTER_ID,
  TUTORIAL_WORDS,
  canRunPracticeGate,
  completeTutorialGate,
  practiceAttackAbility,
  practiceSupportAbility,
  skipTutorialGate,
  startPracticeGate,
  stepPracticeGate,
} from '../core/tutorial-gate.ts';
import { loadSpriteStrip, peekSpriteStrip } from '../edge/sprites.ts';
import { icon, sprite } from './icons.ts';
import * as motion from './motion.ts';
import { closeWindow, openWindow, trapTab } from './ui.js';

const REFUSAL_WORDS = {
  off: 'Practice Gate is off.',
  'no-hunter': 'Hunter not found.',
  already: 'Practice Gate reward already claimed.',
};

/** @param {import('./app.ts').App} app */
export function register(app) {
  const { store, ui } = app;
  const { esc, h } = ui;
  sprite();

  ui.css('tutorial-gate', `
    .tg-card{display:flex;flex-direction:column;gap:8px}
    .tg-card-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
    .tg-card-tag{font-family:var(--font-mono);font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:var(--cyan)}
    .tg-card-reward{font-size:13px;color:var(--gold);margin:0}
    .tg-card-copy{font-size:14px;line-height:1.4;color:var(--ice);margin:0}
    .tg-card-acts{display:flex;flex-wrap:wrap;gap:8px}
    .tg-card-acts button{min-height:44px;flex:1 1 130px}
    .tg-coach{position:fixed;left:calc(12px + var(--sal));right:calc(12px + var(--sar));bottom:calc(74px + var(--sab));z-index:65;margin:0 auto;max-width:540px;padding:12px 14px;border:1px solid var(--cyan);background:var(--panel-solid);box-shadow:0 10px 32px rgba(0,0,0,.65),0 0 18px rgba(77,216,255,.32);display:flex;flex-direction:column;gap:8px;box-sizing:border-box}
    @media (min-width:1100px){.tg-coach{bottom:20px}}
    .tg-coach-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
    .tg-step-pill{font-family:var(--font-mono);font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:var(--cyan)}
    .tg-skip-btn{min-height:44px;padding:6px 12px;font-size:13px;background:none;border:1px solid var(--line);color:var(--cyan-dim);flex:none;white-space:nowrap}
    .tg-coach-line{margin:0;font-size:14px;line-height:1.4;color:var(--ice)}
    .tg-coach-acts{display:flex;flex-wrap:wrap;gap:8px}
    .tg-coach-acts button{min-height:44px;flex:1 1 140px}
    .tg-hl{outline:2px solid var(--cyan) !important;outline-offset:2px;box-shadow:0 0 0 4px rgba(77,216,255,.28) !important}
    .tg-overlay,.tg-gone{position:fixed;inset:0;z-index:95;background:rgba(2,6,12,.94);display:flex;align-items:center;justify-content:center;padding:calc(12px + var(--sat)) calc(12px + var(--sar)) calc(12px + var(--sab)) calc(12px + var(--sal));overflow:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch}
    .tg-win{position:relative;background:var(--panel-solid);border:1px solid var(--line-bright);box-shadow:0 0 36px rgba(63,192,255,.42),inset 0 0 30px rgba(20,80,130,.28);padding:16px;width:min(540px,100%);max-height:100%;overflow:auto;display:flex;flex-direction:column;gap:10px;box-sizing:border-box;margin:auto}
    .tg-top{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;flex-wrap:nowrap}
    .tg-top > div{flex:1 1 auto;min-width:0}
    .tg-top h2{margin:0;font-size:18px;letter-spacing:.08em;text-transform:uppercase;color:var(--ice)}
    .tg-arena{display:grid;grid-template-columns:repeat(${PRACTICE_GRID.w},minmax(0,1fr));gap:4px;padding:8px;border:1px solid var(--line-bright);background:radial-gradient(circle at 50% 40%,rgba(24,78,128,.36),rgba(5,12,24,.94) 76%)}
    .tg-cell{position:relative;aspect-ratio:1/1;min-height:52px;border:1px solid rgba(77,216,255,.16);background:rgba(8,22,40,.52);display:flex;align-items:center;justify-content:center;overflow:hidden}
    .tg-cell.ally{border-color:rgba(77,216,255,.55);background:rgba(20,66,110,.36)}
    .tg-cell.foe{border-color:rgba(255,95,95,.55);background:rgba(110,24,36,.32)}
    .tg-cell.dead{opacity:.42;filter:grayscale(.7)}
    .tg-sprite-box{position:relative;width:52px;height:52px;overflow:hidden;pointer-events:none}
    .tg-sprite-strip{position:absolute;top:0;left:0;display:block;background-repeat:no-repeat;image-rendering:pixelated}
    .tg-foe-disc{width:40px;height:40px;border-radius:50%;border:2px solid var(--red);background:rgba(48,12,20,.9);display:flex;align-items:center;justify-content:center;color:var(--ice)}
    .tg-foe-disc .ic{--ic:24px}
    .tg-pop{position:absolute;top:2px;right:4px;padding:1px 5px;border-radius:4px;font-family:var(--font-mono);font-size:12px;font-weight:700;line-height:1.2;pointer-events:none}
    .tg-pop.dmg{background:rgba(180,26,38,.92);color:#fff}
    .tg-pop.heal{background:rgba(22,126,74,.92);color:#fff}
    .tg-pop.blk{background:rgba(26,96,154,.92);color:#fff}
    .tg-bars{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
    .tg-bar-card{padding:8px;border:1px solid var(--line);background:rgba(10,26,46,.58);display:flex;flex-direction:column;gap:4px;min-width:0}
    .tg-bar-top{display:flex;align-items:baseline;justify-content:space-between;gap:6px;font-size:13px;color:var(--ice)}
    .tg-bar-top strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .tg-bar-top span{font-family:var(--font-mono);font-size:12px;color:var(--cyan-dim);white-space:nowrap}
    .tg-meter{height:8px;background:rgba(255,255,255,.12);overflow:hidden}
    .tg-meter i{display:block;height:100%;background:var(--cyan)}
    .tg-meter.foe i{background:var(--red)}
    .tg-shield{font-size:12px;color:var(--gold)}
    .tg-log{margin:0;padding:8px 10px;border-left:2px solid var(--cyan);background:rgba(10,26,46,.52);font-size:13px;line-height:1.4;color:var(--cyan-dim)}
    .tg-prompt{margin:0;font-size:15px;line-height:1.4;color:var(--ice);font-weight:600}
    .tg-reward-box{padding:10px 12px;border:1px solid var(--gold);background:rgba(60,46,12,.28);color:var(--ice);font-size:14px;line-height:1.45}
    .tg-reward-box strong{display:block;color:var(--gold);margin-bottom:4px;font-size:15px}
    .tg-acts{display:flex;flex-wrap:wrap;gap:8px}
    .tg-acts button{min-height:46px;flex:1 1 140px}
    @media (max-width:720px){.tg-bars{grid-template-columns:1fr}.tg-cell{min-height:46px}.tg-sprite-box{width:44px;height:44px}}
  `);

  /**
   * Active ephemeral Practice Gate UI session (core state machine plus open coach bar or mini-arena window refs).
   * @type {{ hunterId: string; state: import('../core/tutorial-gate.ts').TutorialGateState; root: HTMLElement | null; winHandle: any; coach: HTMLElement | null; hlEl: HTMLElement | null; clipGen: number; claimBusy: boolean; popHunter: string; popFoe: string } | null}
   */
  let session = null;

  const activeGmFight = () => {
    const e = app.api.sync.doc('fight');
    return app.seat() === 'player' && Boolean(e && !e.ended && e.active);
  };
  const localFightOpen = () => {
    const f = store.get().fight;
    return Boolean(f && f.phase !== 'ended');
  };
  const canRunNow = () => {
    if (app.isGM() || store.readOnly) return false;
    const h = store.active();
    return Boolean(h && canRunPracticeGate(h, app.rules()));
  };
  const showStatusOffer = () => {
    if (session || app.isGM() || store.readOnly || activeGmFight()) return false;
    const h = store.active();
    if (!h || !app.rules().tutorial.on || h.tutorial !== 'new') return false;
    // Never compete with a dead, collapsed, penalized, or conditioned hunter's recovery/status sheet.
    if (h.life.at !== 'up' || h.collapsed || h.penalty || (h.conditions && h.conditions.length > 0)) return false;
    return true;
  };

  function clearHighlight() {
    if (session && session.hlEl) {
      session.hlEl.classList.remove('tg-hl');
      session.hlEl = null;
    }
  }

  function applyHighlight(stat) {
    clearHighlight();
    if (!session) return;
    const btn = document.querySelector(`#view-status .stat[data-k="${stat}"] .s-roll`);
    if (btn instanceof HTMLElement) {
      btn.classList.add('tg-hl');
      session.hlEl = btn;
    }
  }

  function closeSession() {
    if (!session) return;
    clearHighlight();
    if (session.coach) {
      session.coach.remove();
      session.coach = null;
    }
    if (session.root) {
      const el = session.root;
      session.root = null;
      el.classList.replace('tg-overlay', 'tg-gone');
      if (session.winHandle) closeWindow(session.winHandle);
      session.winHandle = null;
    }
    session = null;
  }

  function skipActive() {
    const h = store.active();
    const wasCheck = Boolean(session && session.state.beat === 'check');
    closeSession();
    if (wasCheck) app.setTab('status', 'live');
    if (!h || store.readOnly || h.tutorial === 'done') return false;
    const ok = ui.wrote('Practice Gate', store.apply('tutorial-gate-skip', s => skipTutorialGate(s, h.id)), REFUSAL_WORDS);
    if (ok) ui.toast('Practice Gate', 'Tutorial skipped. Replay it anytime from Quick start or Fight.', { kind: 'info' });
    return ok;
  }

  function paintArenaSprite(box, figId, color, clipName, isAlive) {
    const el = box && box.querySelector('[data-tg-fig]');
    if (!el || !figId) return;
    const size = box.clientWidth || 52;
    const c = figureCanRecolor(figId) ? (color || null) : null;
    const apply = strip => {
      if (!strip || !isAlive() || !el.isConnected) return;
      const off = figureThumbOffset(strip.sheet, size);
      el.style.left = `${off.left}px`;
      el.style.top = `${off.top}px`;
      el.style.width = `${strip.stripW}px`;
      el.style.height = `${strip.stripH}px`;
      el.style.backgroundImage = `url("${strip.url}")`;
      el.style.backgroundSize = `${strip.stripW}px ${strip.stripH}px`;
      el.style.transform = 'translateX(0px)';
      box.dataset.figId = strip.id;
      const startIdle = () => {
        const idle = strip.sheet.clips.idle;
        if (idle && idle.cells.length >= 2 && !motion.reduced()) {
          void motion.frames(el, idle.cells, idle.holds, { cellW: strip.cellW, loop: true });
        } else {
          motion.stop(el);
        }
      };
      const act = clipName ? resolveFigureClip(strip.sheet, clipName) : null;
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

  function renderBeat1Coach() {
    if (!session || session.state.beat !== 'check') return;
    if (session.root) {
      const el = session.root;
      session.root = null;
      el.classList.replace('tg-overlay', 'tg-gone');
      if (session.winHandle) closeWindow(session.winHandle);
      session.winHandle = null;
    }
    const st = session.state;
    const label = STAT_SHORT[st.stat] || st.stat.toUpperCase();
    if (!session.coach) {
      session.coach = h('<aside class="tg-coach" data-tg-coach role="region" aria-label="Practice Gate step 1"></aside>');
      session.coach.addEventListener('click', e => {
        const t = e.target instanceof Element ? e.target : null;
        if (!t || !session) return;
        if (t.closest('[data-tg-skip]')) { skipActive(); return; }
        if (t.closest('[data-tg-roll]')) {
          const cur = session.state;
          if (cur.beat !== 'check') return;
          const hCur = store.active();
          if (!hCur) return;
          const statLbl = STAT_SHORT[cur.stat] || cur.stat.toUpperCase();
          app.api.dice.check(hCur.id, cur.stat, { dc: cur.dc, label: `${statLbl} check` });
        }
      });
      document.body.appendChild(session.coach);
    }
    session.coach.innerHTML = `<div class="tg-coach-head">
      <span class="tg-step-pill">${esc(TUTORIAL_WORDS.title)} · 1 / 3</span>
      <button type="button" class="tg-skip-btn" data-tg-skip>${esc(TUTORIAL_WORDS.skip)}</button>
    </div>
    <p class="tg-coach-line">${esc(TUTORIAL_WORDS.step1Prompt(st.stat, st.dc))}</p>
    <div class="tg-coach-acts">
      <button type="button" class="primary" data-tg-roll>Roll ${esc(label)} check</button>
    </div>`;
    applyHighlight(st.stat);
  }

  function key(e) {
    if (!session || !session.root) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); skipActive(); return; }
    if (e.key === 'Tab') trapTab(e, session.root);
  }

  function renderArena(clipName) {
    if (!session) return;
    const st = session.state;
    if (st.beat === 'check') { renderBeat1Coach(); return; }
    if (st.beat === 'skipped' || st.beat === 'done') { closeSession(); return; }
    clearHighlight();
    if (session.coach) { session.coach.remove(); session.coach = null; }

    const curHunter = store.get().hunters.find(x => x.id === session.hunterId) || store.active();
    const hRow = st.fight.rows.find(r => r.id === PRACTICE_HUNTER_ID);
    const gRow = st.fight.rows.find(r => r.id === PRACTICE_GOBLIN_ID);
    const hHp = hRow && isUp(hRow) ? rowHp(hRow) : 0;
    const hMax = hRow ? hRow.sheet.hpMax : 45;
    const gHp = gRow && isUp(gRow) ? rowHp(gRow) : 0;
    const gMax = PRACTICE_GOBLIN_HP;
    const hPct = Math.max(0, Math.min(100, Math.round((hHp / Math.max(1, hMax)) * 100)));
    const gPct = Math.max(0, Math.min(100, Math.round((gHp / Math.max(1, gMax)) * 100)));
    const shieldAmt = hRow && hRow.shield ? Math.max(0, Math.round(hRow.shield.amount)) : 0;

    const attack = st.beat !== 'claim' ? practiceAttackAbility(st.fight) : null;
    const support = st.beat !== 'claim' ? practiceSupportAbility(st.fight, st.role) : null;

    const beatView = () => {
      if (st.beat === 'strike' && attack) {
        if (st.role === 'tanker' && !st.shielded && support) {
          return {
            stepBadge: '2 / 3',
            promptLine: TUTORIAL_WORDS.step2TankShield,
            actsHtml: `<button type="button" class="primary" data-focus data-tg-act="${esc(support.id)}">Cast ${esc(support.name)}</button>
              <button type="button" data-tg-act="${esc(attack.id)}">Use ${esc(attack.name)}</button>`,
            rewardHtml: '',
          };
        }
        return {
          stepBadge: '2 / 3',
          promptLine: TUTORIAL_WORDS.step2Attack(attack.name),
          actsHtml: `<button type="button" class="primary" data-focus data-tg-act="${esc(attack.id)}">Use ${esc(attack.name)}</button>`,
          rewardHtml: '',
        };
      }
      if (st.beat === 'heal' && attack) {
        if (!st.healed) {
          if (st.role === 'healer' && support) {
            return {
              stepBadge: '3 / 3',
              promptLine: TUTORIAL_WORDS.step3HealAura,
              actsHtml: `<button type="button" class="primary" data-focus data-tg-heal="skill">Cast ${esc(support.name)}</button>
                <button type="button" data-tg-heal="potion">Practice Potion (free)</button>`,
              rewardHtml: '',
            };
          }
          return {
            stepBadge: '3 / 3',
            promptLine: TUTORIAL_WORDS.step3HealPotion,
            actsHtml: '<button type="button" class="primary" data-focus data-tg-heal="potion">Practice Potion (free)</button>',
            rewardHtml: '',
          };
        }
        return {
          stepBadge: '3 / 3',
          promptLine: TUTORIAL_WORDS.step3Finish(attack.name),
          actsHtml: `<button type="button" class="primary" data-focus data-tg-act="${esc(attack.id)}">Finish with ${esc(attack.name)}</button>`,
          rewardHtml: '',
        };
      }
      return {
        stepBadge: 'Cleared',
        promptLine: TUTORIAL_WORDS.clearedLine,
        actsHtml: `<button type="button" class="primary" data-focus data-tg-claim${session.claimBusy ? ' disabled' : ''}>${esc(TUTORIAL_WORDS.claimCta)}</button>`,
        rewardHtml: `<div class="tg-reward-box" data-tg-reward><strong>${esc(TUTORIAL_WORDS.clearedTitle)}</strong>${esc(TUTORIAL_WORDS.rewardSummary)}</div>`,
      };
    };
    const { stepBadge, promptLine, actsHtml, rewardHtml } = beatView();

    const cells = [];
    for (let y = 0; y < PRACTICE_GRID.h; y++) {
      for (let x = 0; x < PRACTICE_GRID.w; x++) {
        const isHunterCell = hRow && hRow.place.x === x && hRow.place.y === y;
        const isGoblinCell = gRow && gRow.place.x === x && gRow.place.y === y;
        if (isHunterCell) {
          const pop = session.popHunter ? `<span class="tg-pop ${session.popHunter.startsWith('+') ? 'heal' : session.popHunter === 'Blocked' ? 'blk' : 'dmg'}">${esc(session.popHunter)}</span>` : '';
          cells.push(`<div class="tg-cell ally" data-tg-cell="hunter"><span class="tg-sprite-box" data-tg-hero-box aria-hidden="true"><span class="tg-sprite-strip" data-tg-fig></span></span>${pop}</div>`);
        } else if (isGoblinCell) {
          const pop = session.popFoe ? `<span class="tg-pop dmg">${esc(session.popFoe)}</span>` : '';
          const gIc = gRow ? rowIcon(gRow, null) : null;
          const foeIcon = icon(gIc || 'skull');
          cells.push(`<div class="tg-cell foe${gHp <= 0 ? ' dead' : ''}" data-tg-cell="goblin"><span class="tg-foe-disc" aria-hidden="true">${foeIcon}</span>${pop}</div>`);
        } else {
          cells.push('<div class="tg-cell" aria-hidden="true"></div>');
        }
      }
    }

    const fresh = !session.root;
    if (fresh) {
      session.winHandle = openWindow('onboard', () => {
        const el = h('<div class="tg-overlay" role="presentation"></div>');
        el.addEventListener('click', onArenaClick);
        document.body.appendChild(el);
        session.root = el;
        return { root: el, win: null };
      }, key);
    }

    const id = 'tg-' + st.beat;
    session.root.innerHTML = `<div class="tg-win" role="dialog" aria-modal="true" aria-labelledby="${id}" data-tg-beat="${esc(st.beat)}">
      <div class="tg-top">
        <div>
          <span class="tg-step-pill">${esc(TUTORIAL_WORDS.title)} · ${esc(stepBadge)}</span>
          <h2 id="${id}">${esc(st.beat === 'claim' ? TUTORIAL_WORDS.clearedTitle : TUTORIAL_WORDS.title)}</h2>
        </div>
        <button type="button" class="tg-skip-btn" data-tg-skip>${esc(TUTORIAL_WORDS.skip)}</button>
      </div>
      <div class="tg-arena" data-tg-arena aria-label="Practice Gate mini-arena">${cells.join('')}</div>
      <div class="tg-bars">
        <div class="tg-bar-card">
          <div class="tg-bar-top"><strong>${esc(curHunter ? curHunter.name : 'Hunter')}</strong><span data-tg-hp="hunter">${hHp} / ${hMax} HP</span></div>
          <div class="tg-meter"><i style="width:${hPct}%"></i></div>
          ${shieldAmt > 0 ? `<span class="tg-shield" data-tg-shield>Shield ${shieldAmt}</span>` : ''}
        </div>
        <div class="tg-bar-card">
          <div class="tg-bar-top"><strong>Stray Goblin</strong><span data-tg-hp="goblin">${gHp > 0 ? `${gHp} / ${gMax} HP` : 'Defeated'}</span></div>
          <div class="tg-meter foe"><i style="width:${gPct}%"></i></div>
        </div>
      </div>
      <p class="tg-log" data-tg-log role="status">${esc(st.lastLine)}</p>
      <p class="tg-prompt" data-tg-prompt>${esc(promptLine)}</p>
      ${rewardHtml}
      <div class="tg-acts">${actsHtml}</div>
    </div>`;

    if (session.winHandle) session.winHandle.win = session.root.firstElementChild;
    if (fresh) {
      void motion.enter(session.root.firstElementChild);
      void motion.enter(session.root, 'fade');
    }

    const gen = ++session.clipGen;
    const heroBox = session.root.querySelector('[data-tg-hero-box]');
    if (heroBox && curHunter) {
      paintArenaSprite(heroBox, hunterFigure(curHunter), curHunter.color, clipName || null, () => Boolean(session && session.clipGen === gen));
    }
    const f = session.root.querySelector('[data-focus]') || session.root.querySelector('button');
    if (f instanceof HTMLElement) f.focus();
  }

  function onArenaClick(e) {
    const t = e.target instanceof Element ? e.target : null;
    if (!t || !session) return;
    if (t.closest('[data-tg-skip]')) { skipActive(); return; }

    const actBtn = t.closest('[data-tg-act]');
    if (actBtn instanceof HTMLElement) {
      const aid = actBtn.dataset.tgAct;
      const prev = session.state;
      if (prev.beat !== 'strike' && prev.beat !== 'heal') return;
      const R = app.rules();
      const hRow = prev.fight.rows.find(r => r.id === PRACTICE_HUNTER_ID);
      const chosen = hRow ? hRow.abilities.find(a => a.id === aid) : null;
      const clip = chosen ? clipForAbility(chosen, R) : 'slash';
      const next = stepPracticeGate(prev, { type: 'act', ...(chosen ? { abilityId: chosen.id } : {}) }, R);
      session.state = next;
      session.popFoe = next.beat === 'heal' || next.beat === 'claim' ? (next.lastDamage > 0 ? `-${next.lastDamage}` : '') : '';
      session.popHunter = next.beat === 'heal' ? (next.goblinHit > 0 ? `-${next.goblinHit}` : 'Blocked') : '';
      renderArena(clip);
      return;
    }

    const healBtn = t.closest('[data-tg-heal]');
    if (healBtn instanceof HTMLElement) {
      const useSkill = healBtn.dataset.tgHeal === 'skill';
      const next = stepPracticeGate(session.state, { type: 'heal', useSkill }, app.rules());
      session.state = next;
      session.popFoe = '';
      session.popHunter = '+10';
      renderArena(useSkill ? 'cast' : null);
      return;
    }

    if (t.closest('[data-tg-claim]')) {
      if (session.claimBusy) return;
      session.claimBusy = true;
      const claimBtn = session.root && session.root.querySelector('[data-tg-claim]');
      if (claimBtn instanceof HTMLButtonElement) claimBtn.disabled = true;
      const hid = session.hunterId;
      const R = app.rules();
      const stamp = { at: new Date().toISOString(), cap: R.logCap };
      const held = activeGmFight() || localFightOpen();
      const ok = ui.wrote(
        'Practice Gate',
        store.apply('tutorial-gate-complete', s => {
          const r = completeTutorialGate(s, hid, { R, stamp, held });
          return isRefused(r) ? r : r.save;
        }),
        REFUSAL_WORDS,
      );
      closeSession();
      if (ok) {
        ui.toast('Practice Gate', `Reward claimed: ${TUTORIAL_WORDS.offerReward}.`, { kind: 'info' });
        app.setTab('status', 'live');
        app.go('status');
      }
    }
  }

  function start() {
    if (!canRunNow() || activeGmFight()) return false;
    const hCur = store.active();
    if (!hCur) return false;
    closeSession();
    app.setTab('status', 'build');
    app.go('status');
    const st = startPracticeGate(hCur, app.rules());
    session = {
      hunterId: hCur.id,
      state: st,
      root: null,
      winHandle: null,
      coach: null,
      hlEl: null,
      clipGen: 0,
      claimBusy: false,
      popHunter: '',
      popFoe: '',
    };
    renderBeat1Coach();
    return true;
  }

  // Beat 1 listens for any real stat check roll from the Status sheet or the coach bar.
  app.on('roll', ({ roll }) => {
    if (!session || session.state.beat !== 'check') return;
    session.state = stepPracticeGate(session.state, { type: 'checked', total: roll.total }, app.rules());
    session.popHunter = '';
    session.popFoe = '';
    renderArena(null);
  });

  // Auto-close Practice Gate if a real GM fight starts, Practice Gate is turned off, or active hunter changes/completes.
  function guardOpenSession(reason) {
    if (!session) return;
    if (activeGmFight()) {
      closeSession();
      ui.toast('Practice Gate', 'GM started a fight. Practice Gate closed.', { kind: 'info' });
      return;
    }
    const hCur = store.active();
    if (!hCur || hCur.id !== session.hunterId || !canRunPracticeGate(hCur, app.rules())) {
      closeSession();
      return;
    }
    if (reason === 'view' && session.state.beat === 'check') {
      applyHighlight(session.state.stat);
    }
  }

  app.on('sync:docs', () => guardOpenSession('docs'));
  app.on('sync:room', () => guardOpenSession('room'));
  app.on('change', () => {
    guardOpenSession('change');
    if (session && session.state.beat === 'check') applyHighlight(session.state.stat);
  });
  app.on('view', ({ id }) => {
    if (session && session.state.beat === 'check') {
      if (id === 'status') applyHighlight(session.state.stat);
      else clearHighlight();
    }
  });

  // Non-blocking Status offer banner below Status Window on the Live tab (hidden when dead/penalized/conditioned, skipped, done, or off).
  app.registerPanel({
    id: 'tutorial-offer',
    view: 'status',
    tab: 'live',
    order: 12,
    when: showStatusOffer,
    mount(el) {
      el.innerHTML = `<div class="tg-card" data-tg-offer>
        <div class="tg-card-head">
          <span class="tg-card-tag">${esc(TUTORIAL_WORDS.title)}</span>
          <span class="tg-card-reward">${esc(TUTORIAL_WORDS.offerReward)}</span>
        </div>
        <p class="tg-card-copy">Optional 3-step warmup: roll a check, strike a Stray Goblin, and heal up.</p>
        <div class="tg-card-acts">
          <button type="button" class="primary" data-tg-start>${esc(TUTORIAL_WORDS.offerCta)}</button>
          <button type="button" data-tg-skip>${esc(TUTORIAL_WORDS.skip)}</button>
        </div>
      </div>`;
      el.addEventListener('click', e => {
        const t = e.target instanceof Element ? e.target : null;
        if (!t) return;
        if (t.closest('[data-tg-start]')) start();
        else if (t.closest('[data-tg-skip]')) skipActive();
      });
    },
    update() {},
  });

  // Idle Fight warmup card while waiting for the GM (never hides [data-idle], hides when GM fight starts or tutorial done/off).
  app.registerPanel({
    id: 'tutorial-warmup',
    view: 'combat',
    order: 10,
    title: TUTORIAL_WORDS.title,
    when: () => !app.isGM() && !activeGmFight() && canRunNow() && !session,
    mount(el) {
      el.addEventListener('click', e => {
        const t = e.target instanceof Element ? e.target : null;
        if (!t) return;
        if (t.closest('[data-tg-start]')) start();
        else if (t.closest('[data-tg-skip]')) skipActive();
      });
    },
    update(el) {
      const hCur = store.active();
      const canSkip = Boolean(hCur && hCur.tutorial === 'new');
      const sig = canSkip ? 'new' : 'skipped';
      if (el.dataset.tgSig === sig) return;
      el.dataset.tgSig = sig;
      el.innerHTML = `<div class="tg-card" data-tg-warmup>
        <p class="tg-card-copy">No fight is running yet. Try the 3-step Practice Gate while you wait.</p>
        <p class="tg-card-reward">${esc(TUTORIAL_WORDS.offerReward)}</p>
        <div class="tg-card-acts">
          <button type="button" class="primary" data-tg-start>${esc(TUTORIAL_WORDS.offerCta)}</button>
          ${canSkip ? `<button type="button" data-tg-skip>${esc(TUTORIAL_WORDS.skip)}</button>` : ''}
        </div>
      </div>`;
    },
  });

  app.api.tutorialGate = {
    start,
    available: () => canRunNow() && !activeGmFight(),
  };
}
