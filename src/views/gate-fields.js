// gate-fields.js: the shared gate form (`mountGateFields`, `readLiveGate`, `readReadyGate`) and the Ready gate maker
// (`readyGateMaker`). Two uses: `live` (inline edit panel on a live gate card in gates.js, with status and breakDay)
// and `ready` (New and Edit ready gate modal via `app.api.maker.open`, without live status or breakDay, validated
// through `parseGateBlueprint` and saved to `library.gates`). Monster, boss, NPC and map picks reuse `select[data-pick]`
// from pick.js. Monster rows sit on one line above 720 px and use full-width Monster over Count/Wave/Remove on phones.
// Keeps zero module-level state.
import { esc, field, h, wrote } from './ui.js';
import { enhance } from './pick.js';
import { bossDifficultyHtml, difficultySliderHtml, readEditDifficultyEvents, wireDifficultyLive } from './difficulty-control.js';
import { RANKS } from '../core/save.ts';
import { oneOf } from '../core/one-of.ts';
import { parseNpcId } from '../core/ids.ts';
import { GATE_BOUNDS, GATE_STATUSES, GATE_TYPES, SPAWN_TYPES, hasGateWaves, monsterId } from '../core/gates/gate.ts';
import { DEFAULT_DIFFICULTY, DIFFICULTY_WORDS, effectiveGateLevel, withDifficulty } from '../core/gates/difficulty.ts';
import { NO_PRESET, PRESET_WORDS } from '../core/gates/preset.ts';
import { SOLO_WORDS } from '../core/gates/solo.ts';
import { GATE_TEMPLATE_WORDS, parseGateBlueprint } from '../core/gates/templates.ts';
import { isSeedMapId } from '../core/registry/maps.ts';
import { MONSTER_BOUNDS, copiesOf } from '../core/registry/monsters.ts';
import { NPC_BOUNDS, NPC_SIDES } from '../core/registry/npcs.ts';
import { saveEntry, savedWords } from '../core/library.ts';
import { atLibrary } from '../core/save-step.ts';
import { startsOf } from '../core/starts.ts';

/** Display labels for gate statuses on live gate cards and the live edit form. */
export const GATE_STATUS_LABEL = { detected: 'Detected', raiding: 'Raiding', cleared: 'Cleared', broken: 'Dungeon break', closed: 'Closed' };
/** Display labels for gate types on cards and in both gate forms. */
export const GATE_TYPE_LABEL = { normal: 'Normal', red: 'Red', double: 'Double', break: 'Break' };

/** Registers the shared gate form styles once. @param {(id: string, text: string) => void} css */
export function gateFieldsCss(css) {
  css('gate-fields', `
.gt-fields{display:flex;flex-direction:column;gap:10px;min-width:0}
.gt-fields .grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px}
.gt-fields input[type=text],.gt-fields input[type=number],.gt-fields select,.gt-fields textarea,.gt-fields button{min-height:var(--ctl-h)}
.gt-fields input[type=text],.gt-fields input[type=number],.gt-fields select,.gt-fields textarea{width:100%;box-sizing:border-box}
.gt-fields textarea{resize:vertical}
.gt-mrows,.gt-nrows{display:flex;flex-direction:column;gap:8px;min-width:0}
.gt-mrow{display:grid;grid-template-columns:minmax(0,1fr) 68px 118px var(--ctl-h);gap:6px;align-items:end;min-width:0}
.gt-mrow>.field{min-width:0}
.gt-mrow input[name="cnt"],.gt-mrow input[name="ncnt"]{text-align:center;padding-left:4px;padding-right:4px}
.gt-mrow .icon-btn{width:var(--ctl-h);min-width:var(--ctl-h);min-height:var(--ctl-h);padding:0;justify-self:end}
.gt-nrow{grid-template-columns:minmax(0,1fr) 68px 136px 112px var(--ctl-h)}
.gt-npcs{border:1px solid var(--line);padding:10px;margin:0;display:flex;flex-direction:column;gap:8px;min-width:0}
.gt-npcs legend{font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:var(--cyan-dim);padding:0 6px}
.gt-fields .gt-chk{display:flex;align-items:center;gap:10px;min-height:var(--ctl-h);min-width:0;overflow-wrap:anywhere;padding:0 10px;border:1px solid var(--border-1);border-radius:var(--radius-2);background:var(--surf-1);cursor:pointer}
.gt-fields .gt-chk input{width:20px;height:20px;flex:0 0 auto}
.gt-fields .gt-notes{margin:0;font-size:13px;color:var(--cyan-dim);overflow-wrap:anywhere}
.gt-fields .diff-reset{min-height:var(--ctl-h);font-size:12px}
.gt-fields .diff-boss{gap:8px}
.gt-fields .diff-boss-body{display:flex;flex-direction:column;gap:4px}
@media (max-width:720px){
  .gt-mrow{grid-template-columns:64px minmax(0,1fr) var(--ctl-h);gap:6px}
  .gt-mrow>.field:first-child{grid-column:1/-1}
  .gt-mrow+.gt-mrow{border-top:1px solid var(--line-hair);padding-top:8px}
  .gt-nrow{grid-template-columns:52px minmax(0,1fr) 86px var(--ctl-h);gap:6px}
  .gt-nrow>.field:not(:first-child) select{padding:0 2px 0 6px;font-size:13px}
}
`);
}

/**
 * Mounts the shared gate form into `box` for either a `live` gate card edit panel or a `ready` blueprint maker.
 * `live` includes Status, Breaks on day, and inline Cancel/Save buttons; `ready` omits live state and relies on
 * `openMaker`'s Save/Cancel footer.
 *
 * Host contract:
 * - For `use: 'live'`, the host view (`src/views/gates.js`) owns `wireDifficultyLive`, `cancel-panel` clicks, and form
 *   `submit` (reading edits through `readLiveGate`); `mountGateFields` handles add/remove monster and NPC rows and
 *   syncing an NPC row's side to `npc.defaultSide`.
 * - For `use: 'ready'`, `mountGateFields` wires `wireDifficultyLive` and prevents native form submit itself.
 *
 * @param {import('./app.ts').App} app
 * @param {HTMLElement} box
 * @param {{ use: 'live' | 'ready'; initial?: any; idPrefix: string; prefillMonsterId?: string | null; onChange?: () => void }} o
 * @returns {ViewElement}
 */
export function mountGateFields(app, box, o) {
  gateFieldsCss(app.ui.css);
  const api = app.api, R = app.rules();
  const isLive = o.use === 'live';
  const init = o.initial || null;
  const all = api.bestiary.list();
  const allNpcs = api.npcs.list();
  const allMaps = api.maps.list();
  const baseMonsters = init && Array.isArray(init.monsters) ? init.monsters : [];
  const baseBoss = init ? init.bossId || null : null;
  const prefill = isLive && o.prefillMonsterId ? api.bestiary.get(o.prefillMonsterId) : null;
  const prefillBoss = prefill && (prefill.kind === 'boss' || prefill.kind === 'mythic') ? prefill.id : baseBoss;
  const prefillMonsters = prefill && prefill.kind !== 'boss' && prefill.kind !== 'mythic' && !baseMonsters.some(x => x.monsterId === prefill.id)
    ? [...baseMonsters, { monsterId: prefill.id, count: 1 }]
    : baseMonsters;
  const gNpcs = init && Array.isArray(init.npcs) ? init.npcs : [];
  const diff = init && init.difficulty ? init.difficulty : DEFAULT_DIFFICULTY;
  const mapId = init && init.mapId ? init.mapId : null;
  const preset = !isLive && init && init.preset ? init.preset : NO_PRESET;

  const mopt = sel => {
    const missing = sel && !all.some(m => m.id === sel) ? `<option value="${esc(sel)}" selected>Unknown monster</option>` : '';
    return missing + all.map(m => `<option value="${esc(m.id)}"${m.id === sel ? ' selected' : ''}>${esc(m.name)} (${esc(m.rank)}${m.kind === 'normal' ? '' : `, ${m.kind}`})</option>`).join('');
  };
  const wopt = w => `<option value="">Single fight</option><option value="1"${w === 1 ? ' selected' : ''}>Wave 1</option><option value="2"${w === 2 ? ' selected' : ''}>Wave 2</option>`;
  const row = m => `<div class="gt-mrow" data-mrow>${field('Monster', `<select name="mid" data-pick aria-label="Monster">${mopt(m.monsterId)}</select>`)}${field('Count', `<input type="number" name="cnt" min="1" max="${MONSTER_BOUNDS.copies}" inputmode="numeric" value="${esc(m.count)}">`).replace('class="field"', 'class="field n"')}${field('Wave', `<select name="wave">${wopt(m.wave)}</select>`).replace('class="field"', 'class="field w"')}<button type="button" class="danger icon-btn" data-act="rm-row" aria-label="Remove this monster">&times;</button></div>`;
  const nopt = sel => {
    const missing = sel && !allNpcs.some(n => n.id === sel) ? `<option value="${esc(sel)}" selected>Unknown NPC</option>` : '';
    return missing + allNpcs.map(n => `<option value="${esc(n.id)}"${n.id === sel ? ' selected' : ''}>${esc(n.name)} (${esc(n.rank)}${n.tier === 'normal' ? '' : `, ${n.tier}`})</option>`).join('');
  };
  const nsopt = side => `<option value="party"${side === 'party' ? ' selected' : ''}>Hunters (ally)</option><option value="foe"${side === 'foe' ? ' selected' : ''}>Foes</option>`;
  const nwopt = w => `<option value=""${!w ? ' selected' : ''}>All waves</option><option value="1"${w === 1 ? ' selected' : ''}>Wave 1</option><option value="2"${w === 2 ? ' selected' : ''}>Wave 2</option>`;
  const nrow = x => `<div class="gt-mrow gt-nrow" data-nrow>${field('NPC', `<select name="nid" data-pick aria-label="NPC">${nopt(x.npcId)}</select>`)}${field('Count', `<input type="number" name="ncnt" min="1" max="${NPC_BOUNDS.copies}" inputmode="numeric" value="${esc(x.count)}">`).replace('class="field"', 'class="field n"')}${field('Fights for', `<select name="nside">${nsopt(x.side)}</select>`).replace('class="field"', 'class="field s"')}${field('Wave', `<select name="nwave">${nwopt(x.wave)}</select>`).replace('class="field"', 'class="field w"')}<button type="button" class="danger icon-btn" data-act="rm-npc" aria-label="Remove this NPC">&times;</button></div>`;
  const sOpt = (list, sel, label = v => v) => list.map(v => `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(label(v))}</option>`).join('');

  const customMaps = allMaps.filter(m => !isSeedMapId(m.id));
  const seedList = allMaps.filter(m => isSeedMapId(m.id));
  const missingMap = mapId && !allMaps.some(m => m.id === mapId) ? `<option value="${esc(mapId)}" selected>Unknown map</option>` : '';
  const mapOpt = m => `<option value="${esc(m.id)}"${m.id === mapId ? ' selected' : ''}>${esc(m.name)}</option>`;
  const mapGrp = (label, list) => (list.length ? `<optgroup label="${esc(label)}">${list.map(mapOpt).join('')}</optgroup>` : '');

  const types = isLive ? GATE_TYPES : SPAWN_TYPES;
  const curType = init ? oneOf(init.type, types, 'normal') : 'normal';
  const curRank = init ? oneOf(init.rank, RANKS, 'E') : 'E';
  const liveFields = isLive
    ? `${field('Status', `<select name="status">${sOpt(Object.keys(GATE_STATUS_LABEL), init.status, v => GATE_STATUS_LABEL[v] || v)}</select>`)}
       ${field('Breaks on day', `<input type="number" name="breakDay" min="1" inputmode="numeric" value="${esc(init.breakDay)}">`)}`
    : '';
  const presetNote = !isLive && preset.at !== 'none'
    ? `<div class="gt-notes" data-ready-preset>${esc(PRESET_WORDS.summary(preset, false, app.ui.fmt))}</div>`
    : '';

  const form = h(`<form class="${isLive ? 'gt-panel ' : ''}gt-fields" data-form="${isLive ? 'edit' : 'ready-gate'}" aria-label="${isLive ? 'Edit gate' : 'Ready gate'}">
    <div class="grid2">${field('Name', `<input type="text" name="name" maxlength="${GATE_BOUNDS.name}" autocomplete="off" value="${esc(init ? init.name : '')}">`)}
      ${field('Rank', `<select name="rank">${sOpt(RANKS, curRank)}</select>`)}
      ${field('Type', `<select name="type">${sOpt(types, curType, v => GATE_TYPE_LABEL[v] || v)}</select>`)}
      ${liveFields}</div>
    <div class="lbl">Monsters</div><div class="gt-mrows" data-rows>${prefillMonsters.map(row).join('')}</div>
    <div><button type="button" data-act="add-row">+ Add monster</button></div>
    ${field('Boss', `<select name="boss" data-pick aria-label="Boss"><option value="">No boss</option>${mopt(prefillBoss)}</select>`)}
    <fieldset class="gt-npcs" data-gate-npcs><legend>NPCs in this gate</legend>
      <div class="gt-nrows" data-nrows>${gNpcs.map(nrow).join('')}</div>
      ${!allNpcs.length && !gNpcs.length ? '<p class="empty" data-npcs-empty>No NPCs in your library yet. Build one in the Workshop first.</p>' : ''}
      <div><button type="button" data-act="add-npc"${allNpcs.length ? '' : ' disabled'}>Add NPC to raid</button></div>
    </fieldset>
    ${difficultySliderHtml({ idPrefix: o.idPrefix, name: 'difficulty', label: DIFFICULTY_WORDS.gateLabel, level: effectiveGateLevel(diff, R), isSet: diff.gate.at === 'set', R })}
    ${bossDifficultyHtml({ idPrefix: o.idPrefix, gateLevel: effectiveGateLevel(diff, R), bossTrack: diff.boss, hasBoss: !!prefillBoss, R })}
    ${field('Battle map', `<select name="map" data-pick aria-label="Battle map"><option value="">Open arena</option>${missingMap}${mapGrp('Library', customMaps)}${mapGrp('Built-in', seedList)}</select>`)}
    ${field('Notes', `<textarea name="notes" rows="2" maxlength="${GATE_BOUNDS.notes}">${esc(init ? init.notes || '' : '')}</textarea>`)}
    <label class="gt-chk"><input type="checkbox" name="solo"${init && init.solo ? ' checked' : ''}><span>${esc(SOLO_WORDS.open)}</span></label>
    <div class="gt-notes" data-solo-npc-note>${esc(SOLO_WORDS.openNpcNote)}</div>
    ${presetNote}
    <template data-row-tpl>${row({ monsterId: all[0]?.id || '', count: 1 })}</template>
    <template data-npc-tpl>${nrow({ npcId: allNpcs[0]?.id || '', count: 1, side: allNpcs[0]?.defaultSide || 'party' })}</template>
    ${isLive ? '<div class="dlg-actions"><button type="button" data-act="cancel-panel">Cancel</button><button type="submit" class="primary">Save gate</button></div>' : ''}</form>`);

  form.addEventListener('click', e => {
    const b = e.target instanceof Element ? e.target.closest('button[data-act]') : null;
    if (!b || !form.contains(b)) return;
    const act = b.dataset.act;
    if (act === 'add-row') {
      const tpl = form.querySelector('[data-row-tpl]');
      if (tpl) {
        const added = h(tpl.innerHTML);
        form.querySelector('[data-rows]').appendChild(added);
        enhance(added);
      }
      o.onChange?.();
    } else if (act === 'rm-row') {
      b.closest('[data-mrow]')?.remove();
      o.onChange?.();
    } else if (act === 'add-npc') {
      const tpl = form.querySelector('[data-npc-tpl]');
      if (tpl) {
        form.querySelector('[data-npcs-empty]')?.remove();
        const added = h(tpl.innerHTML);
        form.querySelector('[data-nrows]').appendChild(added);
        enhance(added);
      }
      o.onChange?.();
    } else if (act === 'rm-npc') {
      b.closest('[data-nrow]')?.remove();
      o.onChange?.();
    }
  });
  form.addEventListener('change', e => {
    const t = e.target;
    if (t instanceof HTMLSelectElement && t.matches('[data-nrow] select[name=nid]')) {
      const npc = api.npcs.get(t.value);
      const sideSel = t.closest('[data-nrow]')?.querySelector('select[name=nside]');
      if (npc && sideSel) sideSel.value = npc.defaultSide;
    }
  });
  if (!isLive) {
    wireDifficultyLive(form, () => app.rules());
    form.addEventListener('submit', e => e.preventDefault());
  }
  box.replaceChildren(form);
  enhance(form);
  return form;
}

/** Reads monster rows, boss id and NPC rows from a gate form. */
function readRoster(form) {
  const monsters = [...form.querySelectorAll('[data-mrow]:not([data-nrow])')].map(r => {
    const mid = monsterId(r.querySelector('[name=mid]')?.value);
    const w = Number(r.querySelector('[name=wave]')?.value);
    return mid ? { monsterId: mid, count: copiesOf(r.querySelector('[name=cnt]')?.value), ...(w === 1 || w === 2 ? { wave: /** @type {import('../core/gates/gate.ts').GateWave} */ (w) } : {}) } : null;
  }).filter(Boolean);
  const npcs = [...form.querySelectorAll('[data-nrow]')].map(r => {
    const nid = parseNpcId(r.querySelector('[name=nid]')?.value);
    if (!nid) return null;
    const count = Math.max(1, Math.min(NPC_BOUNDS.copies, Math.trunc(Number(r.querySelector('[name=ncnt]')?.value)) || 1));
    const side = oneOf(r.querySelector('[name=nside]')?.value, NPC_SIDES, 'party');
    const w = Number(r.querySelector('[name=nwave]')?.value);
    return { npcId: nid, count, side, ...(w === 1 || w === 2 ? { wave: /** @type {import('../core/gates/gate.ts').GateWave} */ (w) } : {}) };
  }).filter(Boolean);
  const bossId = monsterId(form.boss?.value);
  return { monsters, bossId, npcs };
}

/**
 * Reads a `live` gate edit form into the edit payload `editGate` (`src/core/gates/world.ts`) takes.
 * @param {any} form
 * @param {import('../core/gates/gate.ts').Gate} current
 * @param {import('../core/rules.ts').Rules} R
 */
export function readLiveGate(form, current, R) {
  const { monsters, bossId, npcs } = readRoster(form);
  return {
    name: form.name.value,
    rank: oneOf(form.rank.value, RANKS, current.rank),
    type: oneOf(form.type.value, GATE_TYPES, current.type),
    breakDay: Number(form.breakDay.value),
    monsters,
    bossId,
    npcs,
    notes: form.notes.value,
    mapId: form.map.value || null,
    status: oneOf(form.status.value, GATE_STATUSES, current.status),
    solo: form.solo ? form.solo.checked : current.solo,
    difficultyEvents: readEditDifficultyEvents(form, current.difficulty, R),
  };
}

/** Computes a ready gate's `GateDifficulty` from form controls via `withDifficulty` (shared by `readReadyGate` and preview). */
function readyDifficulty(form, current, bossId, R) {
  const base = current ? current.difficulty : DEFAULT_DIFFICULTY;
  const events = [
    ...readEditDifficultyEvents(form, base, R),
    ...(!bossId && base.boss.at === 'own' ? [{ type: /** @type {const} */ ('bossRemoved') }] : []),
  ];
  return withDifficulty({ difficulty: base }, events).difficulty;
}

/**
 * Reads a `ready` gate form through `parseGateBlueprint` (`src/core/gates/templates.ts`).
 * Preserves any saved `preset` from `current` and routes difficulty edits through `withDifficulty`.
 * @param {any} form
 * @param {import('../core/gates/templates.ts').GateBlueprintData | null} current
 * @param {import('../core/rules.ts').Rules} R
 */
export function readReadyGate(form, current, R) {
  const { monsters, bossId, npcs } = readRoster(form);
  const difficulty = readyDifficulty(form, current, bossId, R);
  return parseGateBlueprint({
    name: form.name.value,
    rank: oneOf(form.rank.value, RANKS, 'E'),
    type: oneOf(form.type.value, SPAWN_TYPES, 'normal'),
    mapId: form.map.value || null,
    monsters,
    bossId,
    npcs,
    difficulty,
    solo: form.solo ? form.solo.checked : false,
    notes: form.notes.value,
    preset: current ? current.preset : NO_PRESET,
  });
}

/**
 * Opens the Ready gate maker modal for creating a new saved ready gate (`initial === null`) or editing an existing
 * blueprint in `save.library.gates`. Answers the saved `GateBlueprintId`, or null when canceled.
 * @param {import('./app.ts').App} app
 * @param {import('../core/gates/templates.ts').GateBlueprint | null} initial
 * @returns {Promise<import('../core/ids.ts').GateBlueprintId | null>}
 */
export function readyGateMaker(app, initial) {
  const { store, ui } = app;
  const api = app.api;
  gateFieldsCss(ui.css);
  return api.maker.open({
    tag: 'Workshop',
    title: initial ? 'Edit ready gate' : 'New ready gate',
    save: 'Save ready gate',
    cls: 'gfm',
    starts: !initial ? startsOf('gate', app.rules()) : undefined,
    build(body, shell, started) {
      const cur = started || initial;
      const form = mountGateFields(app, body, {
        use: 'ready',
        initial: cur,
        idPrefix: 'gfm',
        onChange: () => shell.changed(),
      });
      const q = sel => form.querySelector(sel);
      return {
        preview() {
          const R = app.rules();
          const rank = oneOf(q('select[name=rank]')?.value, RANKS, 'E');
          const type = oneOf(q('select[name=type]')?.value, SPAWN_TYPES, 'normal');
          const { monsters, bossId, npcs } = readRoster(form);
          const waved = hasGateWaves({ monsters, bossId, npcs });
          const monCount = monsters.reduce((n, m) => n + m.count, 0);
          const npcCount = npcs.reduce((n, x) => n + x.count, 0);
          const boss = bossId ? api.bestiary.get(bossId) : null;
          const mapId = q('select[name=map]')?.value || null;
          const map = mapId ? api.maps.get(mapId) : null;
          const rosterParts = [
            monCount ? `${monCount} monster${monCount === 1 ? '' : 's'}` : '',
            bossId ? `Boss: ${boss ? boss.name : 'Unknown boss'}` : '',
            npcCount ? `${npcCount} NPC${npcCount === 1 ? '' : 's'}` : '',
          ].filter(Boolean);
          const diff = readyDifficulty(form, cur, bossId, R);
          const lines = [
            `${rank}-rank ${(GATE_TYPE_LABEL[type] || type).toLowerCase()} gate · ${waved ? GATE_TEMPLATE_WORDS.twoWaves : GATE_TEMPLATE_WORDS.singleFight}`,
            `Map: ${map ? map.name : mapId ? 'Unknown map' : GATE_TEMPLATE_WORDS.openArena}`,
            rosterParts.length ? rosterParts.join(' · ') : 'No monsters or NPCs yet.',
          ];
          if (diff.gate.at === 'set' || diff.boss.at === 'own') {
            lines.push(DIFFICULTY_WORDS.cardSummary(diff, !!bossId, R));
          }
          if (q('input[name=solo]')?.checked) lines.push(SOLO_WORDS.open);
          if (cur && cur.preset && cur.preset.at !== 'none') {
            const rosterChanged = rank !== cur.rank
              || bossId !== cur.bossId
              || JSON.stringify(monsters) !== JSON.stringify(cur.monsters)
              || JSON.stringify(npcs) !== JSON.stringify(cur.npcs);
            const sum = PRESET_WORDS.summary(cur.preset, false, ui.fmt);
            lines.push(rosterChanged ? `${sum} (set for the previous roster)` : sum);
          }
          return lines;
        },
        save() {
          const nameIn = form.querySelector('input[name=name]');
          const name = nameIn ? nameIn.value.trim() : '';
          if (!name) {
            shell.error(savedWords('gate', '').blank);
            if (nameIn) nameIn.focus();
            return undefined;
          }
          const data = readReadyGate(form, cur, app.rules());
          if (!data) {
            shell.error(savedWords('gate', name).blank);
            if (nameIn) nameIn.focus();
            return undefined;
          }
          const id = initial ? initial.id : store.id('gt');
          const bp = { ...data, id };
          if (!wrote('Workshop', store.apply('library-gate-save', atLibrary(l => saveEntry(l, 'gates', bp))), savedWords('gate', bp.name))) return undefined;
          return bp.id;
        },
      };
    },
  });
}
