// house-rules.js: the GM's House rules view (`#/house-rules`). Renders a live filter over switches and fields, the four
// Table style cards (Standard, Fast One-Shot, Gritty, Solo-Friendly) with diff preview and Undo, the nine table switches
// in Neon's order, the 38 curated plain-form rule fields in five groups (with bounds, defaults, per-field Reset, percent
// display for shares, Rank E gold hints for priceBase multiples, and switch-driven muting for keystones and timed
// personal gates), folded Damage types (with Keystone rows hidden while Keystones are off), Grievous Wounds, and folded
// Advanced raw JSON. Every rule write goes through src/core/hunter/build.ts (`ruleSet`, `rulesSaved`, `rulesReset`).
import { RANKS, parseOverrides, refusalWords } from '../edge/rules.ts';
import { tableOverrides } from '../core/overrides.ts';
import { sent } from '../core/award.ts';
import {
  RULE_SAVE_WORDS,
  roomRulesFits,
  ruleSet,
  rulesReset,
  rulesSaved,
  rulesWritten,
} from '../core/hunter/build.ts';
import {
  RULE_PRESETS,
  RULE_PRESET_WORDS as PW,
  activeRulePreset,
  applyTableOverrides,
  rulePresetById,
  rulePresetPreview,
  rulePresetSaid,
  rulePresetUndoSaid,
} from '../core/rule-presets.ts';
import {
  HOUSE_RULES_WORDS as W,
  MUTE_SWITCH_PATH,
  RULE_FIELDS,
  RULE_FIELD_GROUPS,
  RULE_SWITCHES,
  fieldHelpText,
  fieldInputBounds,
  fieldInputValue,
  fieldLabel,
  fieldPriceHint,
  filterHouseRules,
  houseRulesTargetForSection,
  isFieldChanged,
  isFieldMuted,
  isSwitchChanged,
  isSwitchOn,
  parseFieldNumber,
  parseFieldRange,
  parseFieldRank,
  rangeInputValues,
  ruleFieldByPath,
  ruleFieldSaid,
  ruleSwitchByPath,
  ruleSwitchSaid,
  ruleValueAt,
} from '../core/rule-fields.ts';
import { GM_RULE_CHANGES_OPTIONS, RULE_CHANGE_WORDS, changedOverrideCount, ruleChangesOf } from '../core/rule-sheet.ts';
import { DAMAGE_HELP_LINE, DAMAGE_SHORT, DAMAGE_TYPES, DAMAGE_WORD, damageTypeOf, isDamage } from '../core/combat/damage-type.ts';
import { DEFAULT_GRIEVOUS_PCT, GRIEVOUS_MIN, grievousCapPct, grievousCutOf, hasTieredGrievousCut, parseGrievousCut, withGrievousCut } from '../core/combat/grievous.ts';
import { BUILT_IN_ABILITY_DAMAGE_ROWS, DAMAGING_STATUS_KEYS, DEFAULT_ATTACK_ROWS, KEYSTONE_DAMAGE_ROWS, isShippedStatusDef, statusDamageTypeOf, statusWithDamageType } from '../core/registry/damage-catalog.ts';
import { BUILT_IN_STATUSES } from '../core/registry/statuses.ts';
import { removeStatus, saveStatus } from '../core/library.ts';
import { atLibrary, isRefused } from '../core/save-step.ts';
import { matches, tokens } from '../core/find.ts';

const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const domId = (prefix, path) => `${prefix}-${path.replace(/[^a-zA-Z0-9_-]/g, '_')}`;

const STYLE = `
#view-house-rules > .view-main{max-width:920px;margin-inline:auto}
.hr-wrap{display:flex;flex-direction:column;gap:14px;min-width:0}
.hr-filter{display:flex;flex-direction:column;gap:6px;min-width:0}
.hr-filter-row{display:flex;align-items:flex-end;gap:8px;min-width:0}
.hr-filter-row .field{flex:1 1 0;min-width:0}
.hr-filter-row input{width:100%;min-height:var(--ctl-h)}
.hr-filter-clear{flex:0 0 auto;min-height:var(--ctl-h);padding:4px 12px}
.hr-filter-clear[hidden]{display:none}
.hr-filter-count{font-size:12px;color:var(--cyan-dim);min-height:0}
.hr-filter-count:empty{display:none}
.hr-filter-empty{margin:0}
.hr-filter-empty[hidden]{display:none}
.hr-styles-sec{display:flex;flex-direction:column;gap:8px;min-width:0}
.hr-styles-sec[hidden],.gm-r-chg[hidden],.hr-sec-h[hidden],.hr-switches[hidden],.hr-groups[hidden],.hr-group[hidden],.hr-sw[hidden],.hr-field[hidden],.gm-dt[hidden],.hr-adv[hidden],.hr-foot[hidden]{display:none}
.hr-styles{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
@media (min-width:1100px){.hr-styles{grid-template-columns:repeat(4,minmax(0,1fr))}}
.hr-style-card{display:flex;flex-direction:column;align-items:flex-start;justify-content:flex-start;gap:4px;min-height:var(--ctl-h);padding:10px;text-align:left;background:var(--surf-2);border:1px solid var(--border-1);border-radius:var(--radius-2);color:var(--ice);font-family:inherit;letter-spacing:normal;white-space:normal;min-width:0}
.hr-style-card:hover{border-color:var(--border-2)}
.hr-style-card.is-active{border:2px solid var(--cyan);padding:9px}
.hr-style-card.is-preview{border-color:var(--cyan);background:var(--surf-1)}
.hr-style-head{display:flex;align-items:center;justify-content:space-between;gap:6px;width:100%;flex-wrap:wrap}
.hr-style-name{font-family:var(--font-display);font-size:14px;font-weight:600;letter-spacing:.02em;color:var(--ice);overflow-wrap:anywhere}
.hr-style-line{font-size:12px;line-height:1.35;color:var(--cyan-dim);font-weight:400;overflow-wrap:anywhere}
.hr-style-panel{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border:1px solid var(--border-2);border-left:2px solid var(--cyan);border-radius:var(--radius-2);background:var(--surf-1);min-width:0}
.hr-style-panel[hidden]{display:none}
.hr-style-phead{font-size:13px;font-weight:600;color:var(--ice);overflow-wrap:anywhere}
.hr-style-note{margin:0;font-size:12px;color:var(--muted);overflow-wrap:anywhere}
.hr-style-live{margin:0;font-size:12px;color:var(--amber,var(--xp));overflow-wrap:anywhere}
.hr-style-diff{margin:0;padding-left:18px;font-size:13px;display:flex;flex-direction:column;gap:3px}
.hr-style-diff li{overflow-wrap:anywhere}
.hr-style-from{color:var(--muted)}
.hr-style-to{color:var(--cyan);font-weight:600}
.hr-style-acts{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.hr-style-acts button,.hr-style-undo button{min-height:var(--ctl-h)}
.hr-style-undo{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.hr-style-undo-txt{font-size:13px;color:var(--ice);overflow-wrap:anywhere}
.gm-r-chg{display:flex;flex-direction:column;gap:6px}
.gm-r-chg-n{font-size:13px;font-weight:600;color:var(--ice)}
.gm-r-chg-list{margin:4px 0 0;padding-left:18px;font-size:13px;display:flex;flex-direction:column;gap:3px}
.gm-r-chg-list li{overflow-wrap:anywhere}
.gm-r-chg-def{color:var(--muted);font-size:12px}
.hr-sec-h{margin:2px 0 0;font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:var(--cyan-dim)}
.hr-switches{display:flex;flex-direction:column}
.hr-sw{display:flex;flex-direction:column;gap:6px;padding:10px 0;border-bottom:1px solid var(--line-hair);min-width:0}
.hr-sw:first-child{padding-top:2px}
.hr-sw:last-child{border-bottom:0;padding-bottom:2px}
.hr-sw-top{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.hr-sw-name{display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}
.hr-sw-lbl{font-size:14px;font-weight:600;color:var(--ice);overflow-wrap:anywhere}
.hr-sw .seg{flex:0 0 auto;display:inline-flex;gap:4px}
.hr-sw .seg button{min-height:var(--ctl-h);min-width:56px;padding:4px 10px;font-size:13px}
.hr-sw-line{margin:0;font-size:13px;color:var(--cyan-dim);overflow-wrap:anywhere}
.hr-mod{font-size:12px;font-weight:600;padding:1px 7px;border:1px solid var(--cyan);border-radius:var(--radius-2);color:var(--cyan);white-space:nowrap}
.hr-groups{display:flex;flex-direction:column;gap:8px}
.hr-group,.hr-adv{border:1px solid var(--border-1);border-radius:var(--radius-2);background:var(--surf-2);padding:0 10px;min-width:0}
.hr-group>summary,.hr-adv>summary{cursor:pointer;min-height:var(--ctl-h);display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:14px;font-weight:600;color:var(--ice);list-style:none}
.hr-group>summary::-webkit-details-marker,.hr-adv>summary::-webkit-details-marker{display:none}
.hr-group-meta{display:inline-flex;align-items:center;gap:6px;flex:0 0 auto}
.hr-group-n{font-size:12px;font-weight:400;color:var(--muted);font-family:var(--font-mono);font-variant-numeric:tabular-nums}
.hr-group-body{display:flex;flex-direction:column;border-top:1px solid var(--line-hair);padding:4px 0 8px}
.hr-mute-note{margin:8px 0 4px;padding:6px 10px;border-left:2px solid var(--border-2);background:var(--surf-1);font-size:12px;color:var(--cyan-dim);overflow-wrap:anywhere}
.hr-mute-note[hidden]{display:none}
.hr-field{display:flex;flex-direction:column;gap:5px;padding:10px 0;border-bottom:1px solid var(--line-hair);min-width:0}
.hr-field:last-child{border-bottom:0;padding-bottom:4px}
.hr-field.hr-muted{opacity:.62}
.hr-f-head{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap}
.hr-f-lbl{font-size:13px;font-weight:600;color:var(--ice);overflow-wrap:anywhere}
.hr-f-ctrl{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
#gm-rules .hr-f-ctrl input[type="number"]{width:108px;flex:0 0 auto;max-width:100%;min-height:var(--ctl-h);font-family:var(--font-mono);font-variant-numeric:tabular-nums}
#gm-rules .hr-f-ctrl select{width:auto;min-width:116px;flex:0 0 auto;min-height:var(--ctl-h)}
.hr-f-range{display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap}
#gm-rules .hr-f-range input[type="number"]{width:74px;flex:0 0 auto}
.hr-f-unit{font-size:13px;color:var(--cyan-dim);white-space:nowrap}
.hr-f-hint{font-size:12px;color:var(--cyan);font-family:var(--font-mono);font-variant-numeric:tabular-nums}
.hr-reset{min-height:var(--ctl-h);padding:4px 10px;font-size:13px;margin-left:auto}
.hr-f-help{margin:0;font-size:12px;color:var(--muted);overflow-wrap:anywhere}
.hr-f-err{margin:0;font-size:12px;color:#ff8a96;overflow-wrap:anywhere}
.hr-f-err[hidden]{display:none}
.gm-dt{display:flex;flex-direction:column;gap:8px}
.gm-dt-list{display:flex;flex-direction:column;gap:8px}
.gm-dt-row{display:flex;flex-direction:column;gap:4px;padding:8px 0;border-bottom:1px solid var(--line-hair);min-width:0}
.gm-dt-row:last-child{border-bottom:0}
.gm-dt-lbl{font-size:13px;color:var(--ice);overflow-wrap:anywhere}
.gm-dt-sub{font-size:12px;color:var(--cyan-dim);margin-left:6px;letter-spacing:.04em}
.gm-dt-seg{display:flex;gap:4px;width:100%}.gm-dt-seg button{flex:1 1 0;min-width:0;min-height:var(--ctl-h);padding:6px 4px;font-size:13px}
.gm-dt-fold{border:1px solid var(--border-1);border-radius:var(--radius-2);background:var(--surf-2);padding:6px 10px}
.gm-dt-fold>summary{cursor:pointer;min-height:var(--ctl-h);display:flex;align-items:center;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:var(--cyan-dim)}
.gm-dt-fold[open]>summary{margin-bottom:8px}
.gm-dt-q{margin-bottom:8px}
.gm-gw-ctrl{display:flex;gap:6px;align-items:center;flex-wrap:wrap}#gm-rules .gm-gw-ctrl input[type="number"]{width:92px;flex:0 0 auto;min-height:var(--ctl-h)}.gm-gw-ctrl button{min-height:var(--ctl-h)}
.gm-gw-note{font-size:12px;color:var(--cyan-dim)}
.hr-adv-body{display:flex;flex-direction:column;gap:8px;border-top:1px solid var(--line-hair);padding:10px 0 12px}
.hr-adv-body textarea{width:100%;font-family:var(--font-mono);font-size:13px}
.hr-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.hr-row button,.hr-foot button{min-height:var(--ctl-h)}
.hr-foot{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding-top:4px;border-top:1px solid var(--line-hair)}
.hr-msg{min-height:20px;font-size:13px;color:var(--green);overflow-wrap:anywhere}
.hr-msg.bad{color:#ff8a96}
.hr-sw-ctl{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin:0 0 10px;min-width:0}
.hr-sw-ctl .seg{flex:0 0 auto;display:inline-flex;gap:4px}
.hr-sw-ctl .seg button{min-height:var(--ctl-h);min-width:56px;padding:4px 10px;font-size:13px}
.hr-chip{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;min-width:0;width:100%}
.hr-chip-txt{font-size:13px;color:var(--cyan-dim);overflow-wrap:anywhere;min-width:0;flex:1 1 160px}
.hr-chip-txt b{color:var(--ice);font-weight:600}
.hr-chip-det{color:var(--muted)}
.hr-chip-link{flex:0 0 auto;min-height:var(--ctl-h);padding:4px 10px;font-size:13px}
.hr-chip-wrap{margin-top:10px;padding-top:8px;border-top:1px solid var(--line-hair)}
.hr-chip-wrap[hidden]{display:none}
`;

/** @param {import('./app.ts').App} app */
export function register(app) {
  const { store, ui } = app;
  const { esc } = ui;
  const A = () => app.api;
  const S = () => store.get();
  let root = null;
  /** @type {{ previewId: string | null; undo: { id: string; name: string; prev: Record<string, unknown> } | null }} */
  let stylePanel = { previewId: null, undo: null };

  ui.css('house-rules', STYLE);

  const $ = sl => (root ? root.querySelector(sl) : null);
  const ov = () => (isObj(S().rulesOverrides) ? S().rulesOverrides : {});
  const ovPublic = () => { const o = { ...ov() }; delete o.gmTables; return o; };
  const rulesJson = () => JSON.stringify(ovPublic(), null, 2);
  const line = (title, text) => ({ kind: 'system', hunterId: null, title: String(title), text: String(text) });

  function say(text, bad = false) {
    const e = $('#gm-r-msg');
    if (e) { e.textContent = text; e.classList.toggle('bad', !!bad); }
  }

  function hrWrite(why, change, said = []) {
    const out = { changed: false };
    const w = store.apply(why, s => {
      const next = change(s);
      if (isRefused(next) || next === s) return next;
      out.changed = true;
      if (!said.length) return next;
      return sent(next, { room: null, events: [], said }, { at: new Date().toISOString(), cap: app.rules().logCap });
    });
    return ui.wrote('GM', w, RULE_SAVE_WORDS) && out.changed;
  }

  function checkRules() {
    const ta = $('#gm-r-text');
    const raw = (ta ? ta.value : '').trim() || '{}';
    let parsed;
    try { parsed = JSON.parse(raw); } catch (e) { return { err: `Invalid JSON: ${e.message}` }; }
    const { overrides, refused } = parseOverrides(parsed);
    if (refused.length) return { err: refusalWords(refused[0]) };
    if (!roomRulesFits(overrides)) return { err: RULE_SAVE_WORDS['too-big'] };
    return { parsed: overrides, diff: changedOverrideCount(overrides) };
  }

  function liveRules() {
    const ta = $('#gm-r-text'), saveBtn = $('#gm-r-save');
    if (!ta || !saveBtn) return;
    const r = checkRules();
    saveBtn.disabled = !!r.err;
    say(r.err || `Valid JSON. ${r.diff} ${r.diff === 1 ? 'setting' : 'settings'} in this box differ${r.diff === 1 ? 's' : ''} from default.`, !!r.err);
    ta.setAttribute('aria-invalid', r.err ? 'true' : 'false');
  }

  function toggleStylePreview(id) {
    const preset = rulePresetById(id);
    if (!preset) return;
    stylePanel = {
      ...stylePanel,
      previewId: stylePanel.previewId === preset.id ? null : preset.id,
    };
    syncStyles();
  }

  async function applyStyle(id) {
    const preset = rulePresetById(id);
    if (!preset) return;
    const ta = $('#gm-r-text');
    if (ta && ta.dataset.dirty === '1') {
      if (!await ui.confirm({
        title: PW.discardJsonTitle,
        body: PW.discardJsonBody(preset.name),
        confirmLabel: PW.applyLabel(preset.name),
      })) return;
    }
    const prev = tableOverrides(parseOverrides(ov()).overrides);
    if (!hrWrite('gm-rules', s => applyTableOverrides(s, preset.ov), [rulePresetSaid(preset)])) return;
    const taNow = $('#gm-r-text');
    if (taNow) { taNow.dataset.dirty = ''; taNow.value = rulesJson(); }
    clearAllFieldErrors();
    stylePanel = { previewId: null, undo: { id: preset.id, name: preset.name, prev } };
    say(PW.applied(preset.name));
    syncStyles();
  }

  async function undoStyle() {
    if (!stylePanel.undo) return;
    if (activeRulePreset(ov()) !== stylePanel.undo.id) {
      stylePanel = { ...stylePanel, undo: null };
      syncStyles();
      return;
    }
    const ta = $('#gm-r-text');
    if (ta && ta.dataset.dirty === '1') {
      if (!await ui.confirm({
        title: PW.discardJsonTitle,
        body: PW.discardJsonUndoBody,
        confirmLabel: PW.undoConfirmLabel,
      })) return;
    }
    if (!stylePanel.undo || activeRulePreset(ov()) !== stylePanel.undo.id) {
      stylePanel = { ...stylePanel, undo: null };
      syncStyles();
      return;
    }
    const { name, prev } = stylePanel.undo;
    if (!hrWrite('gm-rules', s => applyTableOverrides(s, prev), [rulePresetUndoSaid(name)])) return;
    const taNow = $('#gm-r-text');
    if (taNow) { taNow.dataset.dirty = ''; taNow.value = rulesJson(); }
    clearAllFieldErrors();
    stylePanel = { previewId: null, undo: null };
    say(PW.restored);
    syncStyles();
  }

  function saveRules() {
    const r = checkRules();
    if (r.err) return liveRules();
    if (!hrWrite('gm-rules', d => rulesWritten(d, s => rulesSaved(s, r.parsed)), [
      line('Rules overrides saved', `${r.diff} setting${r.diff === 1 ? '' : 's'} differ${r.diff === 1 ? 's' : ''} from the defaults.`),
    ])) return;
    const ta = $('#gm-r-text');
    if (ta) { ta.dataset.dirty = ''; ta.value = rulesJson(); }
    clearAllFieldErrors();
    syncFields(app.rules());
    say(`Saved. ${r.diff} setting${r.diff === 1 ? '' : 's'} overridden.`);
  }

  async function resetAllRules() {
    if (!await ui.confirm({
      title: 'Reset rules?',
      body: 'Every rule number goes back to its default. Your roll tables and everything in the Workshop stay.',
      danger: true,
      confirmLabel: 'Reset rules',
    })) return;
    if (!hrWrite('gm-rules', d => rulesReset(d), [
      line('Rules reset', 'Every rule number is back to its default.'),
    ])) return;
    const ta = $('#gm-r-text');
    if (ta) { ta.dataset.dirty = ''; ta.value = rulesJson(); }
    clearAllFieldErrors();
    syncFields(app.rules());
    say('Every rule number is back to its default.');
  }

  function toggleSwitch(path, on) {
    const sw = ruleSwitchByPath(path);
    if (!sw) return;
    const R = app.rules();
    if (isSwitchOn(sw, R) === on) return;
    const nextVal = on ? sw.onValue : sw.offValue;
    if (hrWrite('gm-rules', s => ruleSet(s, sw.path, nextVal), [ruleSwitchSaid(sw.path, on)])) {
      const nextR = app.rules();
      setFieldError(sw.path, '');
      syncSwitches(nextR);
      syncExternalSwitches(nextR);
      syncFields(nextR);
      applyFilter();
      say(`${sw.label}: ${on ? 'On' : 'Off'}.`);
    }
  }

  function syncExternalSwitches(R) {
    document.querySelectorAll('[data-hr-sw-ctl]').forEach(el => {
      if (!(el instanceof HTMLElement)) return;
      const sw = ruleSwitchByPath(el.dataset.hrSwCtl || '');
      if (!sw) return;
      const on = isSwitchOn(sw, R);
      const onBtn = el.querySelector('[data-hr-sw-val="on"]');
      const offBtn = el.querySelector('[data-hr-sw-val="off"]');
      if (onBtn) onBtn.setAttribute('aria-pressed', String(on));
      if (offBtn) offBtn.setAttribute('aria-pressed', String(!on));
    });
  }

  function switchControl(path) {
    const sw = ruleSwitchByPath(path);
    if (!sw) {
      const empty = document.createElement('div');
      empty.hidden = true;
      return empty;
    }
    const on = isSwitchOn(sw, app.rules());
    const lid = domId('hr-ctl', sw.path);
    const el = ui.h(`<div class="gm-switch hr-sw-ctl" data-hr-sw-ctl="${esc(sw.path)}">
      <span class="lbl" id="${lid}">${esc(sw.label)}</span>
      <div class="seg" role="group" aria-labelledby="${lid}">
        <button type="button" data-hr-sw-set="${esc(sw.path)}" data-hr-sw-val="on" aria-pressed="${on}">On</button>
        <button type="button" data-hr-sw-set="${esc(sw.path)}" data-hr-sw-val="off" aria-pressed="${!on}">Off</button>
      </div>
    </div>`);
    el.addEventListener('click', e => {
      const b = e.target instanceof Element ? e.target.closest('button[data-hr-sw-set]') : null;
      if (!(b instanceof HTMLElement) || !el.contains(b)) return;
      toggleSwitch(b.dataset.hrSwSet || '', b.dataset.hrSwVal === 'on');
    });
    return el;
  }

  function openSwitch(path) {
    const sw = ruleSwitchByPath(path);
    const part = sw ? `sw-${sw.path.replace(/\./g, '-')}` : 'switches';
    app.open('house-rules', { part });
  }

  function paintSwitchChip(box, path, opts) {
    const sw = ruleSwitchByPath(path);
    if (!box || !sw) return;
    if (!box.dataset.hrChipWired) {
      box.dataset.hrChipWired = '1';
      box.addEventListener('click', e => {
        const b = e.target instanceof Element ? e.target.closest('button[data-hr-sw-go]') : null;
        if (b instanceof HTMLElement && box.contains(b) && app.isGM()) openSwitch(b.dataset.hrSwGo || '');
      });
    }
    const on = isSwitchOn(sw, app.rules());
    const gm = app.isGM();
    const detail = opts && opts.detail ? String(opts.detail) : '';
    const html = `<div class="hr-chip" data-hr-chip="${esc(sw.path)}" data-hr-state="${on ? 'on' : 'off'}">
      <span class="hr-chip-txt">${esc(sw.label)}: <b data-hr-chip-val>${on ? 'On' : 'Off'}</b>${detail ? ` <span class="hr-chip-det">(${esc(detail)})</span>` : ''}</span>
      ${gm ? `<button type="button" class="quiet hr-chip-link" data-hr-sw-go="${esc(sw.path)}" aria-label="${esc(`Change ${sw.label} in ${W.sectionTitle}`)}">${esc(W.sectionTitle)}</button>` : ''}
    </div>`;
    if (box.dataset.hrChipSig !== html) {
      box.dataset.hrChipSig = html;
      box.innerHTML = html;
    }
  }

  app.on('change', () => syncExternalSwitches(app.rules()));
  app.on('sync:docs', () => syncExternalSwitches(app.rules()));

  function setFieldError(path, msg) {
    const row = root?.querySelector(`[data-hr-field="${path}"]`);
    if (!row) return;
    const errEl = row.querySelector('[data-hr-err]');
    if (errEl) { errEl.textContent = msg; errEl.hidden = !msg; }
    row.querySelectorAll('input, select').forEach(inp => inp.setAttribute('aria-invalid', msg ? 'true' : 'false'));
  }

  function clearAllFieldErrors() {
    if (!root) return;
    root.querySelectorAll('[data-hr-err]').forEach(el => { el.textContent = ''; el.hidden = true; });
    root.querySelectorAll('[data-hr-field] input, [data-hr-field] select').forEach(inp => inp.setAttribute('aria-invalid', 'false'));
  }

  function commitNumberField(path, raw) {
    const f = ruleFieldByPath(path);
    if (!f || f.kind !== 'number') return;
    if (raw.trim() === fieldInputValue(f, app.rules())) {
      setFieldError(path, '');
      syncFields(app.rules());
      return;
    }
    const parsed = parseFieldNumber(f, raw);
    if ('error' in parsed) {
      setFieldError(path, parsed.error);
      return;
    }
    setFieldError(path, '');
    const said = ruleFieldSaid(f, parsed.value);
    if (hrWrite('gm-rules', s => ruleSet(s, f.path, parsed.value), [said])) {
      syncFields(app.rules());
      say(said.text);
    }
  }

  function commitRankField(path, raw) {
    const f = ruleFieldByPath(path);
    if (!f || f.kind !== 'rank') return;
    if (raw === fieldInputValue(f, app.rules())) {
      setFieldError(path, '');
      return;
    }
    const parsed = parseFieldRank(f, raw);
    if ('error' in parsed) {
      setFieldError(path, parsed.error);
      return;
    }
    setFieldError(path, '');
    const said = ruleFieldSaid(f, parsed.value);
    if (hrWrite('gm-rules', s => ruleSet(s, f.path, parsed.value), [said])) {
      say(said.text);
    }
  }

  function commitRangeField(path) {
    const f = ruleFieldByPath(path);
    if (!f || f.kind !== 'range') return;
    const row = root?.querySelector(`[data-hr-field="${path}"]`);
    if (!row) return;
    const loEl = row.querySelector('[data-hr-lo]'), hiEl = row.querySelector('[data-hr-hi]');
    const loRaw = loEl ? loEl.value : '', hiRaw = hiEl ? hiEl.value : '';
    const [curLo, curHi] = rangeInputValues(f, app.rules());
    if (loRaw.trim() === curLo && hiRaw.trim() === curHi) {
      setFieldError(path, '');
      syncFields(app.rules());
      return;
    }
    const parsed = parseFieldRange(f, loRaw, hiRaw);
    if ('error' in parsed) {
      setFieldError(path, parsed.error);
      return;
    }
    setFieldError(path, '');
    const said = ruleFieldSaid(f, parsed.value);
    if (hrWrite('gm-rules', s => ruleSet(s, f.path, [...parsed.value]), [said])) {
      syncFields(app.rules());
      say(said.text);
    }
  }

  function resetField(path) {
    const f = ruleFieldByPath(path);
    if (!f) return;
    setFieldError(path, '');
    const said = ruleFieldSaid(f, null);
    if (hrWrite('gm-rules', s => ruleSet(s, f.path, null), [said])) {
      syncFields(app.rules());
      say(said.text);
    }
  }

  // ── Damage types & Grievous Wounds (moved from gm.js) ──
  function dtRowHtml({ kind, key, label, sub = '', current, shipped }) {
    const lid = domId('gm-dt-l', `${kind}-${key}`);
    return `<div class="gm-dt-row" data-dt-row="${esc(label.toLowerCase())}">
      <span class="gm-dt-lbl" id="${lid}">${esc(label)} deals${sub ? `<span class="gm-dt-sub">${esc(sub)}</span>` : ''}</span>
      <div class="seg gm-dt-seg" role="group" aria-labelledby="${lid}">${DAMAGE_TYPES.map(t => `<button type="button" data-dt-kind="${kind}" data-dt-key="${esc(key)}" data-dt-label="${esc(label)}" data-dt-shipped="${shipped}" data-dt-val="${t}" aria-pressed="${t === current}">${esc(DAMAGE_SHORT[t])}</button>`).join('')}</div>
    </div>`;
  }

  function renderDamageTypes() {
    const statusBox = $('#gm-dt-statuses'), atkBox = $('#gm-dt-attacks'), abBox = $('#gm-dt-abilities');
    if (!statusBox || !atkBox || !abBox) return;
    const R = app.rules();
    const keystoneOn = Boolean(R.fight.keystone.on);
    const statusSum = $('#gm-dt-statuses-fold > summary');
    if (statusSum) statusSum.textContent = keystoneOn ? W.damageStatusesKeystoneSummary : W.damageStatusesSummary;
    const statusHtml = [
      ...DAMAGING_STATUS_KEYS.map(key => {
        const curDef = R.conditions[key] || BUILT_IN_STATUSES[key];
        const shipped = statusDamageTypeOf(BUILT_IN_STATUSES[key]) || DAMAGE_TYPES[0];
        const current = statusDamageTypeOf(curDef) || shipped;
        return dtRowHtml({ kind: 'status', key, label: curDef.label || key, current, shipped });
      }),
      ...(keystoneOn
        ? KEYSTONE_DAMAGE_ROWS.map(r => dtRowHtml({ kind: 'rule', key: r.key, label: r.label, sub: 'Keystone', current: damageTypeOf(r.key, r.shipped, R), shipped: r.shipped }))
        : []),
    ].join('');
    if (statusBox.dataset.sig !== statusHtml) { statusBox.dataset.sig = statusHtml; statusBox.innerHTML = statusHtml; }

    const atkHtml = DEFAULT_ATTACK_ROWS.map(r => dtRowHtml({ kind: 'rule', key: r.key, label: r.label, current: damageTypeOf(r.key, r.shipped, R), shipped: r.shipped })).join('');
    if (atkBox.dataset.sig !== atkHtml) { atkBox.dataset.sig = atkHtml; atkBox.innerHTML = atkHtml; }

    const ts = tokens($('#gm-dt-q')?.value || '');
    const customSkills = S().library.skills.flatMap(k =>
      k.type === 'active' && k.ability?.effect && isDamage(k.ability.effect.type)
        ? [{ id: k.ability.id, label: k.name, group: 'Custom', shipped: k.ability.effect.type }]
        : []);
    const allAbilities = [...BUILT_IN_ABILITY_DAMAGE_ROWS.filter(r => keystoneOn || r.group !== 'Keystone'), ...customSkills]
      .filter(r => matches(ts, [r.label, r.group]));
    const abHtml = allAbilities.length
      ? allAbilities.map(r => dtRowHtml({ kind: 'rule', key: r.id, label: r.label, sub: r.group, current: damageTypeOf(r.id, r.shipped, R), shipped: r.shipped })).join('')
      : '<p class="empty">No matching abilities.</p>';
    if (abBox.dataset.sig !== abHtml) { abBox.dataset.sig = abHtml; abBox.innerHTML = abHtml; }
  }

  function setDamageType(kind, key, val, label, shipped) {
    if (!isDamage(val)) return;
    if (kind === 'status') {
      const builtInKey = DAMAGING_STATUS_KEYS.find(k => k === key);
      if (!builtInKey) return;
      const cur = app.rules().conditions[builtInKey] || BUILT_IN_STATUSES[builtInKey];
      if (statusDamageTypeOf(cur) === val) return;
      const next = statusWithDamageType(cur, val);
      const step = isShippedStatusDef(builtInKey, next)
        ? atLibrary(l => (Object.hasOwn(l.statuses, builtInKey) ? removeStatus(l, builtInKey) : l))
        : atLibrary(l => saveStatus(l, builtInKey, next));
      if (hrWrite('gm-damage-type', step, [line('Damage type updated', `${label} deals ${DAMAGE_WORD[val].toLowerCase()}.`)])) {
        say(`${label} now deals ${DAMAGE_WORD[val].toLowerCase()}.`);
      }
      return;
    }
    const cur = damageTypeOf(key, isDamage(shipped) ? shipped : DAMAGE_TYPES[0], app.rules());
    if (cur === val) return;
    if (hrWrite('gm-rules', s => ruleSet(s, `fight.damageTypes.${key}`, val === shipped ? null : val), [
      line('Damage type updated', `${label} deals ${DAMAGE_WORD[val].toLowerCase()}.`),
    ])) {
      say(`${label} now deals ${DAMAGE_WORD[val].toLowerCase()}.`);
    }
  }

  function renderGrievousCuts(force = false) {
    const box = $('#gm-gw-list');
    if (!box) return;
    const R = app.rules(), cap = grievousCapPct();
    const gwDef = R.conditions.grievous || BUILT_IN_STATUSES.grievous;
    const tiered = hasTieredGrievousCut(gwDef);
    const flatCut = tiered ? null : grievousCutOf(gwDef);
    const editable = flatCut !== null;
    const shown = editable ? Math.min(flatCut, cap) : null;
    const resetTarget = DEFAULT_GRIEVOUS_PCT;
    const label = gwDef.label || 'Grievous Wounds';
    const note = editable ? `Healing received −${shown}%` : tiered ? 'Varies by rank (edit in Status Maker)' : 'No flat healing cut (edit in Status Maker)';
    const html = `<div class="gm-dt-row" data-gw-row="grievous">
      <span class="gm-dt-lbl" id="gm-gw-l-grievous">${esc(label)}<span class="gm-dt-sub">Default for new sources</span></span>
      <span class="gm-gw-note">${esc(note)}</span>
      <div class="gm-gw-ctrl">
        <input type="number" min="${GRIEVOUS_MIN}" max="${cap}" step="1" inputmode="numeric" data-gw-input="grievous" data-gw-label="${esc(label)}" aria-labelledby="gm-gw-l-grievous" aria-label="${esc(label)} healing cut (%)" value="${shown === null ? '' : shown}"${editable ? '' : ' disabled'}>
        <button type="button" data-gw-apply data-gw-key="grievous" data-gw-label="${esc(label)}"${editable ? '' : ' disabled'}>Apply</button>
        <button type="button" data-gw-reset data-gw-key="grievous" data-gw-label="${esc(label)}"${!editable || flatCut === resetTarget ? ' disabled' : ''}>Reset</button>
      </div>
    </div>`;
    const typing = document.activeElement instanceof HTMLInputElement && box.contains(document.activeElement);
    if (force || (box.dataset.sig !== html && !typing)) { box.dataset.sig = html; box.innerHTML = html; }
  }

  function setGrievousCut(rawVal, label) {
    const cap = grievousCapPct(), pct = parseGrievousCut(Number(String(rawVal).trim()));
    if (pct === null || pct > cap) { say(`Healing cut must be a whole number from ${GRIEVOUS_MIN} to ${cap}.`, true); return; }
    const cur = app.rules().conditions.grievous || BUILT_IN_STATUSES.grievous;
    if (hasTieredGrievousCut(cur) || grievousCutOf(cur) === null) return;
    const next = withGrievousCut(cur, pct);
    if (grievousCutOf(next) === grievousCutOf(cur)) return;
    const step = isShippedStatusDef('grievous', next)
      ? atLibrary(l => (Object.hasOwn(l.statuses, 'grievous') ? removeStatus(l, 'grievous') : l))
      : atLibrary(l => saveStatus(l, 'grievous', next));
    if (hrWrite('gm-grievous-cut', step, [line('Grievous Wounds updated', `${label}: Healing received −${pct}%.`)])) {
      renderGrievousCuts(true);
      say(`${label}: Healing received −${pct}%.`);
    }
  }

  // ── DOM structure (built once, updated in place) ──
  function styleCardHtml(p) {
    return `<button type="button" class="hr-style-card" data-hr-style="${esc(p.id)}" aria-expanded="false">
      <span class="hr-style-head"><span class="hr-style-name">${esc(p.name)}</span><span class="hr-mod" data-hr-style-active hidden>${esc(PW.activeBadge)}</span></span>
      <span class="hr-style-line">${esc(p.line)}</span>
    </button>`;
  }

  function switchHtml(sw) {
    const lid = domId('hr-sw', sw.path);
    const isFeats = sw.path === 'feats.on';
    const onAttr = isFeats ? ' data-feats="on"' : '';
    const offAttr = isFeats ? ' data-feats="off"' : '';
    return `<div class="hr-sw${isFeats ? ' gm-switch' : ''}" data-hr-sw="${esc(sw.path)}">
      <div class="hr-sw-top">
        <span class="hr-sw-name"><span class="hr-sw-lbl" id="${lid}">${esc(sw.label)}</span><span class="hr-mod" data-hr-sw-mod hidden>${esc(W.changedBadge)}</span></span>
        <div class="seg" role="group" aria-labelledby="${lid}">
          <button type="button" data-hr-sw-set="${esc(sw.path)}" data-hr-sw-val="on"${onAttr} aria-pressed="false">On</button>
          <button type="button" data-hr-sw-set="${esc(sw.path)}" data-hr-sw-val="off"${offAttr} aria-pressed="false">Off</button>
        </div>
      </div>
      <p class="hr-sw-line">${esc(sw.line)}</p>
    </div>`;
  }

  function fieldHtml(f) {
    const lid = domId('hr-f', f.path);
    const lbl = fieldLabel(f);
    let ctrl = '';
    if (f.kind === 'rank') {
      const opts = RANKS.map(r => `<option value="${r}">Rank ${r}</option>`).join('');
      ctrl = `<select id="${lid}" data-hr-rank="${esc(f.path)}" aria-labelledby="${lid}-l">${opts}</select>`;
    } else if (f.kind === 'range') {
      const b = fieldInputBounds(f);
      ctrl = `<span class="hr-f-range">
        <input type="number" id="${lid}-lo" min="${b.min}" max="${b.max}" step="${b.step}" inputmode="numeric" data-hr-lo="${esc(f.path)}" aria-label="${esc(lbl)} minimum">
        <span class="hr-f-unit">to</span>
        <input type="number" id="${lid}-hi" min="${b.min}" max="${b.max}" step="${b.step}" inputmode="numeric" data-hr-hi="${esc(f.path)}" aria-label="${esc(lbl)} maximum">
      </span>`;
    } else {
      const b = fieldInputBounds(f);
      const im = f.display === 'share' || b.step !== '1' ? 'decimal' : 'numeric';
      const unit = f.display === 'share' || f.display === 'pct'
        ? '<span class="hr-f-unit">%</span>'
        : f.display === 'priceBase'
          ? `<span class="hr-f-unit">${esc(W.basePriceUnit)}</span>`
          : '';
      const hint = f.display === 'priceBase' ? '<span class="hr-f-hint" data-hr-hint></span>' : '';
      ctrl = `<input type="number" id="${lid}" min="${b.min}" max="${b.max}" step="${b.step}" inputmode="${im}" data-hr-num="${esc(f.path)}" aria-labelledby="${lid}-l">${unit}${hint}`;
    }
    return `<div class="hr-field" data-hr-field="${esc(f.path)}">
      <div class="hr-f-head">
        <label class="hr-f-lbl" id="${lid}-l" for="${f.kind === 'range' ? `${lid}-lo` : lid}">${esc(lbl)}</label>
        <span class="hr-mod" data-hr-f-mod hidden>${esc(W.changedBadge)}</span>
      </div>
      <div class="hr-f-ctrl">${ctrl}<button type="button" class="quiet hr-reset" data-hr-reset="${esc(f.path)}" aria-label="Reset ${esc(lbl)} to default" disabled>${esc(W.resetField)}</button></div>
      <p class="hr-f-help">${esc(fieldHelpText(f))}</p>
      <p class="hr-f-err" data-hr-err hidden></p>
    </div>`;
  }

  function groupHtml(g) {
    const fields = RULE_FIELDS.filter(f => f.group === g.id);
    const bodyParts = [];
    let addedMute = null;
    for (const f of fields) {
      if (f.mutedWhen && f.mutedWhen !== addedMute) {
        addedMute = f.mutedWhen;
        bodyParts.push(`<p class="hr-mute-note" data-hr-mute-note="${f.mutedWhen}" hidden>${esc(W.muteNote[f.mutedWhen])}</p>`);
      }
      bodyParts.push(fieldHtml(f));
    }
    return `<details class="hr-group" data-hr-group="${g.id}">
      <summary>
        <span>${esc(g.title)}</span>
        <span class="hr-group-meta">
          <span class="hr-mod" data-hr-g-mod hidden></span>
          <span class="hr-group-n">${fields.length}</span>
        </span>
      </summary>
      <div class="hr-group-body">${bodyParts.join('')}</div>
    </details>`;
  }

  const currentFilterQuery = () => {
    const inp = $('#hr-filter');
    return inp instanceof HTMLInputElement ? inp.value : '';
  };

  function syncMuteNotes(R, res = filterHouseRules(currentFilterQuery())) {
    if (!root) return;
    for (const key of Object.keys(MUTE_SWITCH_PATH)) {
      const note = root.querySelector(`[data-hr-mute-note="${key}"]`);
      if (!note) continue;
      const sw = ruleSwitchByPath(MUTE_SWITCH_PATH[key]);
      const swOn = sw ? isSwitchOn(sw, R) : true;
      const hasField = !res.active || RULE_FIELDS.some(f => f.mutedWhen === key && res.fieldPaths.has(f.path));
      note.hidden = swOn || !hasField;
    }
  }

  function applyFilter() {
    if (!root) return;
    const q = currentFilterQuery();
    const prevQuery = root.dataset.hrLastQuery ?? '';
    const queryChanged = q !== prevQuery;
    root.dataset.hrLastQuery = q;
    const res = filterHouseRules(q);
    const R = app.rules();
    const clearBtn = $('#hr-filter-clear');
    const countEl = $('#hr-filter-count');
    const emptyEl = $('#hr-filter-empty');
    if (clearBtn) clearBtn.hidden = !res.active;
    if (countEl) countEl.textContent = res.active ? W.filterCount(res.total) : '';
    if (emptyEl) emptyEl.hidden = !res.active || res.total > 0;

    for (const sel of ['#hr-styles-sec', '#gm-r-changed', '.hr-foot']) {
      const el = $(sel);
      if (el) el.hidden = res.active;
    }
    const extraMap = /** @type {const} */ ([['#gm-dt', 'damage'], ['#gm-gw', 'grievous'], ['#gm-r-adv', 'advanced']]);
    for (const [sel, id] of extraMap) {
      const el = $(sel);
      if (el) el.hidden = res.active && !res.sectionIds.has(id);
    }

    const swHead = $('[data-hr-switches-h]'), swBox = $('#hr-switches');
    if (swHead) swHead.hidden = res.active && res.switchPaths.size === 0;
    if (swBox) swBox.hidden = res.active && res.switchPaths.size === 0;
    root.querySelectorAll('[data-hr-sw]').forEach(row => {
      if (row instanceof HTMLElement) row.hidden = res.active && !res.switchPaths.has(row.dataset.hrSw || '');
    });

    const fHead = $('[data-hr-fields-h]'), grpBox = $('#hr-groups');
    if (fHead) fHead.hidden = res.active && res.fieldPaths.size === 0;
    if (grpBox) grpBox.hidden = res.active && res.fieldPaths.size === 0;

    const trackedFolds = () => root.querySelectorAll('[data-hr-group], #gm-dt-statuses-fold, #gm-dt-attacks-fold, #gm-dt-abilities-fold, #gm-r-adv');
    const wasFiltering = root.dataset.hrFiltering === '1';
    if (res.active && !wasFiltering) {
      root.dataset.hrFiltering = '1';
      trackedFolds().forEach(fold => {
        if (fold instanceof HTMLDetailsElement) fold.dataset.hrWasOpen = fold.open ? '1' : '0';
      });
    } else if (!res.active && wasFiltering) {
      root.dataset.hrFiltering = '';
      trackedFolds().forEach(fold => {
        if (fold instanceof HTMLDetailsElement) {
          fold.open = fold.dataset.hrWasOpen === '1';
          delete fold.dataset.hrWasOpen;
        }
      });
    }

    root.querySelectorAll('[data-hr-group]').forEach(grp => {
      if (!(grp instanceof HTMLDetailsElement)) return;
      const gid = /** @type {import('../core/rule-fields.ts').RuleGroupId} */ (grp.dataset.hrGroup || '');
      const hasMatch = !res.active || res.groupIds.has(gid);
      grp.hidden = !hasMatch;
      if (res.active && hasMatch && queryChanged) grp.open = true;
      grp.querySelectorAll('[data-hr-field]').forEach(row => {
        if (row instanceof HTMLElement) row.hidden = res.active && !res.fieldPaths.has(row.dataset.hrField || '');
      });
    });

    if (res.active && queryChanged) {
      const damageFoldEls = /** @type {const} */ ([['#gm-dt-statuses-fold', 'statuses'], ['#gm-dt-attacks-fold', 'attacks'], ['#gm-dt-abilities-fold', 'abilities']]);
      for (const [sel, fid] of damageFoldEls) {
        const fold = $(sel);
        if (fold instanceof HTMLDetailsElement) fold.open = res.damageFolds.has(fid);
      }
      if (res.sectionIds.has('advanced')) {
        const advFold = $('#gm-r-adv');
        if (advFold instanceof HTMLDetailsElement) advFold.open = true;
      }
    }

    syncMuteNotes(R, res);
  }

  function clearFilter(focusInput = false) {
    const inp = $('#hr-filter');
    if (inp instanceof HTMLInputElement) {
      if (inp.value) inp.value = '';
      applyFilter();
      if (focusInput) inp.focus({ preventScroll: true });
    }
  }

  function mountInto(box) {
    root = box;
    box.innerHTML = `<div class="hr-wrap">
      <div class="hr-filter" id="hr-filter-bar">
        <div class="hr-filter-row">
          ${ui.field(W.filterLabel, `<input type="text" id="hr-filter" maxlength="60" placeholder="${esc(W.filterPlaceholder)}" autocomplete="off">`)}
          <button type="button" class="quiet hr-filter-clear" id="hr-filter-clear" hidden>${esc(W.filterClear)}</button>
        </div>
        <span class="hr-filter-count" id="hr-filter-count" aria-live="polite"></span>
      </div>
      <p class="empty hr-filter-empty" id="hr-filter-empty" hidden>${esc(W.filterEmpty)}</p>
      <div class="hr-styles-sec" id="hr-styles-sec" data-hr-styles-sec>
        <h3 class="hr-sec-h">${esc(PW.heading)}</h3>
        <div class="hr-styles" id="hr-styles" data-hr-styles>${RULE_PRESETS.map(styleCardHtml).join('')}</div>
        <div class="hr-style-panel" id="hr-style-panel" data-hr-style-panel hidden></div>
      </div>
      <div class="gm-r-chg" id="gm-r-changed" data-gm-rules-changed></div>
      <h3 class="hr-sec-h" data-hr-switches-h>${esc(W.switchesHeading)}</h3>
      <div class="hr-switches" id="hr-switches" data-hr-switches>${RULE_SWITCHES.map(switchHtml).join('')}</div>
      <h3 class="hr-sec-h" data-hr-fields-h>${esc(W.fieldsHeading)}</h3>
      <div class="hr-groups" id="hr-groups" data-hr-groups>${RULE_FIELD_GROUPS.map(groupHtml).join('')}</div>
      <div class="gm-dt" id="gm-dt">
        <span class="lbl">${esc(W.damageHeading)}</span>
        <p class="empty">${esc(DAMAGE_HELP_LINE)}</p>
        <p class="empty">Fights already running and saved copies of skills or monsters keep their current damage type.</p>
        <details class="gm-dt-fold" id="gm-dt-statuses-fold"><summary>${esc(W.damageStatusesSummary)}</summary><div class="gm-dt-list" id="gm-dt-statuses"></div></details>
        <details class="gm-dt-fold" id="gm-dt-attacks-fold"><summary>Default attacks</summary><div class="gm-dt-list" id="gm-dt-attacks"></div></details>
        <details class="gm-dt-fold" id="gm-dt-abilities-fold"><summary>Abilities</summary>
          <div class="gm-dt-q">${ui.field('Filter abilities', '<input type="text" id="gm-dt-q" maxlength="60" placeholder="Search skills, monsters, or mythic moves" autocomplete="off">')}</div>
          <div class="gm-dt-list" id="gm-dt-abilities"></div></details>
        <p class="empty">To change a weapon's damage type, edit the weapon in the Workshop or in a hunter's bag.</p>
      </div>
      <div class="gm-dt" id="gm-gw">
        <span class="lbl">${esc(W.grievousHeading)}</span>
        <p class="empty">Default healing cut (%) for built-in Grievous Wounds. Items, skills, and monster statuses set to the default use this cut. Sources with a custom cut stay at their set value. When several sources hit one target, the strongest cut applies.</p>
        <div class="gm-dt-list" id="gm-gw-list"></div>
      </div>
      <details class="hr-adv" id="gm-r-adv" data-hr-adv>
        <summary>${esc(W.advancedSummary)}</summary>
        <div class="hr-adv-body">
          <p class="empty">Enter JSON overrides for rare or advanced rules, such as {"pointsPerLevel":5}. Unknown rules and invalid values are rejected.</p>
          ${ui.field('Rules overrides (JSON)', '<textarea id="gm-r-text" rows="9" spellcheck="false" autocomplete="off"></textarea>')}
          <div class="hr-row"><button type="button" id="gm-r-val">Validate</button><button type="button" class="primary" id="gm-r-save">Save</button></div>
        </div>
      </details>
      <div class="hr-msg" id="gm-r-msg" role="status"></div>
      <div class="hr-foot"><button type="button" class="danger" id="gm-r-reset">${esc(W.resetAll)}</button></div>
    </div>`;

    const ta = $('#gm-r-text');
    if (ta) ta.value = rulesJson();

    box.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.id === 'hr-filter-clear') { clearFilter(true); return; }
      if (b.dataset.hrStyle) { toggleStylePreview(b.dataset.hrStyle); return; }
      if (b.dataset.hrStyleApply) { void applyStyle(b.dataset.hrStyleApply); return; }
      if (b.hasAttribute('data-hr-style-cancel')) { stylePanel = { ...stylePanel, previewId: null }; syncStyles(); return; }
      if (b.hasAttribute('data-hr-style-undo')) { void undoStyle(); return; }
      if (b.dataset.hrSwSet) { toggleSwitch(b.dataset.hrSwSet, b.dataset.hrSwVal === 'on'); return; }
      if (b.dataset.hrReset) { resetField(b.dataset.hrReset); return; }
      if (b.dataset.dtKind) { setDamageType(b.dataset.dtKind, b.dataset.dtKey, b.dataset.dtVal, b.dataset.dtLabel || b.dataset.dtKey, b.dataset.dtShipped); return; }
      if (b.hasAttribute('data-gw-apply')) { const inp = b.closest('[data-gw-row]')?.querySelector('[data-gw-input]'); setGrievousCut(inp ? inp.value : '', b.dataset.gwLabel || 'Grievous Wounds'); return; }
      if (b.hasAttribute('data-gw-reset')) { setGrievousCut(DEFAULT_GRIEVOUS_PCT, b.dataset.gwLabel || 'Grievous Wounds'); return; }
      if (b.id === 'gm-r-val') { liveRules(); return; }
      if (b.id === 'gm-r-save') { saveRules(); return; }
      if (b.id === 'gm-r-reset') { void resetAllRules(); }
    });

    box.addEventListener('change', e => {
      const t = e.target;
      if (!t || !(t instanceof HTMLElement)) return;
      if (t instanceof HTMLInputElement && t.dataset.hrNum) { commitNumberField(t.dataset.hrNum, t.value); return; }
      if (t instanceof HTMLSelectElement && t.dataset.hrRank) { commitRankField(t.dataset.hrRank, t.value); return; }
      if (t instanceof HTMLInputElement && (t.dataset.hrLo || t.dataset.hrHi)) {
        commitRangeField(t.dataset.hrLo || t.dataset.hrHi);
      }
    });

    box.addEventListener('input', e => {
      const t = e.target;
      if (!t || !(t instanceof HTMLElement)) return;
      if (t.id === 'hr-filter') { applyFilter(); return; }
      if (t.id === 'gm-r-text') { t.dataset.dirty = '1'; liveRules(); return; }
      if (t.id === 'gm-dt-q') { renderDamageTypes(); return; }
      if (t instanceof HTMLInputElement && (t.dataset.hrLo || t.dataset.hrHi)) {
        return;
      }
      if (t instanceof HTMLInputElement && t.dataset.hrNum) {
        const f = ruleFieldByPath(t.dataset.hrNum);
        if (f && f.display === 'priceBase') {
          const hintEl = t.closest('[data-hr-field]')?.querySelector('[data-hr-hint]');
          const n = Number(t.value.trim());
          if (hintEl) hintEl.textContent = Number.isFinite(n) && t.value.trim() ? fieldPriceHint(f, n, app.rules()) : '';
        }
      }
    });

    box.addEventListener('keydown', e => {
      const t = e.target;
      if (e.key === 'Escape' && t instanceof HTMLInputElement && t.id === 'hr-filter' && t.value) {
        e.preventDefault();
        clearFilter(true);
        return;
      }
      if (e.key !== 'Enter') return;
      if (t instanceof HTMLInputElement && t.matches('[data-gw-input]')) {
        e.preventDefault();
        setGrievousCut(t.value, t.dataset.gwLabel || 'Grievous Wounds');
        return;
      }
      if (t instanceof HTMLInputElement && t.dataset.hrNum) {
        e.preventDefault();
        commitNumberField(t.dataset.hrNum, t.value);
        return;
      }
      if (t instanceof HTMLInputElement && (t.dataset.hrLo || t.dataset.hrHi)) {
        e.preventDefault();
        commitRangeField(t.dataset.hrLo || t.dataset.hrHi);
      }
    });
  }

  function syncStyles() {
    const curOv = ov();
    const activeId = activeRulePreset(curOv);
    if (stylePanel.undo && activeId !== stylePanel.undo.id) stylePanel = { ...stylePanel, undo: null };
    const previewId = stylePanel.previewId;
    for (const p of RULE_PRESETS) {
      const card = root?.querySelector(`[data-hr-style="${p.id}"]`);
      if (!card) continue;
      const isAct = activeId === p.id;
      const isPre = previewId === p.id;
      card.classList.toggle('is-active', isAct);
      card.classList.toggle('is-preview', isPre);
      card.setAttribute('aria-expanded', String(isPre));
      const badge = card.querySelector('[data-hr-style-active]');
      if (badge) badge.hidden = !isAct;
    }
    const panel = $('#hr-style-panel');
    if (!panel) return;
    if (!previewId) {
      if (!stylePanel.undo) {
        panel.hidden = true;
        if (panel.dataset.sig) { panel.dataset.sig = ''; panel.innerHTML = ''; }
        return;
      }
      const sig = `undo:${stylePanel.undo.id}:${stylePanel.undo.name}`;
      panel.hidden = false;
      if (panel.dataset.sig !== sig) {
        panel.dataset.sig = sig;
        panel.innerHTML = `<div class="hr-style-undo"><span class="hr-style-undo-txt">${esc(PW.applied(stylePanel.undo.name))}</span><button type="button" data-hr-style-undo>${esc(PW.undo)}</button></div>`;
      }
      return;
    }
    const preset = rulePresetById(previewId);
    if (!preset) {
      stylePanel = { ...stylePanel, previewId: null };
      syncStyles();
      return;
    }
    const rows = rulePresetPreview(curOv, preset);
    const liveFight = Boolean(S().fight && S().fight.phase !== 'ended');
    const sig = `preview:${preset.id}:${liveFight ? '1' : '0'}:${JSON.stringify(rows)}`;
    panel.hidden = false;
    if (panel.dataset.sig !== sig) {
      panel.dataset.sig = sig;
      if (rows.length === 0) {
        panel.innerHTML = `<div class="hr-style-phead">${esc(PW.alreadyActive(preset.name))}</div>
          <p class="hr-style-note">${esc(PW.scopeNote)}</p>
          <div class="hr-style-acts"><button type="button" data-hr-style-cancel>${esc(PW.close)}</button></div>`;
      } else {
        const items = rows.map(r =>
          `<li><b>${esc(r.label)}</b>: <span class="hr-style-from">${esc(r.from)}</span> to <span class="hr-style-to">${esc(r.to)}</span>${r.resetsToDefault ? ` <span class="gm-r-chg-def">(${esc(PW.defaultTag)})</span>` : ''}</li>`
        ).join('');
        const liveLine = liveFight ? `<p class="hr-style-live" data-hr-style-live>${esc(PW.liveFightNote)}</p>` : '';
        panel.innerHTML = `<div class="hr-style-phead">${esc(PW.changeCount(preset.name, rows.length))}</div>
          <ul class="hr-style-diff">${items}</ul>
          ${liveLine}
          <p class="hr-style-note">${esc(PW.scopeNote)}</p>
          <div class="hr-style-acts"><button type="button" data-hr-style-cancel>${esc(PW.cancel)}</button><button type="button" class="primary" data-hr-style-apply="${esc(preset.id)}">${esc(PW.applyLabel(preset.name))}</button></div>`;
      }
    }
  }

  function syncRuleChanges(R) {
    const ch = ruleChangesOf(R, GM_RULE_CHANGES_OPTIONS);
    const box = $('#gm-r-changed');
    if (box) {
      const sig = JSON.stringify(ch.changes);
      if (box.dataset.sig !== sig) {
        box.dataset.sig = sig;
        if (ch.count === 0) {
          box.innerHTML = `<p class="empty" data-gm-rules-count>${esc(RULE_CHANGE_WORDS.editorDefault)}</p>`;
        } else {
          const wasOpen = Boolean(box.querySelector('[data-gm-rules-fold]')?.hasAttribute('open'));
          const items = ch.changes
            .map(c => `<li><b>${esc(c.label)}</b>: ${esc(c.current)} <span class="gm-r-chg-def">(${esc(RULE_CHANGE_WORDS.defaultTag(c.shipped))})</span></li>`)
            .join('');
          box.innerHTML = `<span class="gm-r-chg-n" data-gm-rules-count>${esc(RULE_CHANGE_WORDS.editorCount(ch.count))}</span>
            <details class="gm-dt-fold" data-gm-rules-fold${wasOpen ? ' open' : ''}><summary>${esc(RULE_CHANGE_WORDS.viewChanges(ch.count))}</summary>
              <ul class="gm-r-chg-list">${items}</ul>
            </details>`;
        }
      }
    }
  }

  function syncSwitches(R) {
    for (const sw of RULE_SWITCHES) {
      const row = root?.querySelector(`[data-hr-sw="${sw.path}"]`);
      if (!row) continue;
      const on = isSwitchOn(sw, R);
      const onBtn = row.querySelector('[data-hr-sw-val="on"]');
      const offBtn = row.querySelector('[data-hr-sw-val="off"]');
      if (onBtn) onBtn.setAttribute('aria-pressed', String(on));
      if (offBtn) offBtn.setAttribute('aria-pressed', String(!on));
      const mod = row.querySelector('[data-hr-sw-mod]');
      if (mod) mod.hidden = !isSwitchChanged(sw, R);
    }
  }

  const fieldInputLocked = el => el.matches(':focus') || el.getAttribute('aria-invalid') === 'true';

  function syncFields(R) {
    for (const g of RULE_FIELD_GROUPS) {
      const grpEl = root?.querySelector(`[data-hr-group="${g.id}"]`);
      if (!grpEl) continue;
      const fields = RULE_FIELDS.filter(f => f.group === g.id);
      let changedCount = 0;
      for (const f of fields) {
        const changed = isFieldChanged(f, R);
        if (changed) changedCount++;
        const muted = isFieldMuted(f, R);
        const row = grpEl.querySelector(`[data-hr-field="${f.path}"]`);
        if (!row) continue;
        row.classList.toggle('hr-muted', muted);
        row.dataset.hrMuted = muted ? '1' : '0';
        if (muted) setFieldError(f.path, '');
        const mod = row.querySelector('[data-hr-f-mod]');
        if (mod) mod.hidden = !changed;
        const resetBtn = row.querySelector('[data-hr-reset]');
        if (resetBtn) resetBtn.disabled = !changed;

        if (f.kind === 'rank') {
          const sel = row.querySelector('[data-hr-rank]');
          if (sel instanceof HTMLSelectElement) {
            sel.disabled = muted;
            const want = fieldInputValue(f, R);
            if (!fieldInputLocked(sel) && sel.value !== want) sel.value = want;
          }
        } else if (f.kind === 'range') {
          const loEl = row.querySelector('[data-hr-lo]');
          const hiEl = row.querySelector('[data-hr-hi]');
          const [loVal, hiVal] = rangeInputValues(f, R);
          if (loEl instanceof HTMLInputElement) {
            loEl.disabled = muted;
            if (!fieldInputLocked(loEl) && loEl.value !== loVal) loEl.value = loVal;
          }
          if (hiEl instanceof HTMLInputElement) {
            hiEl.disabled = muted;
            if (!fieldInputLocked(hiEl) && hiEl.value !== hiVal) hiEl.value = hiVal;
          }
        } else {
          const inp = row.querySelector('[data-hr-num]');
          if (inp instanceof HTMLInputElement) {
            inp.disabled = muted;
            const want = fieldInputValue(f, R);
            if (!fieldInputLocked(inp) && inp.value !== want) inp.value = want;
          }
          if (f.display === 'priceBase') {
            const hintEl = row.querySelector('[data-hr-hint]');
            const rawVal = ruleValueAt(R, f.path);
            if (hintEl && typeof rawVal === 'number' && !(inp instanceof HTMLInputElement && fieldInputLocked(inp))) {
              hintEl.textContent = fieldPriceHint(f, rawVal, R);
            }
          }
        }
      }
      const gMod = grpEl.querySelector('[data-hr-g-mod]');
      if (gMod) {
        gMod.hidden = changedCount === 0;
        if (changedCount > 0) gMod.textContent = RULE_CHANGE_WORDS.summaryChip(changedCount);
      }
    }
    syncMuteNotes(R);
  }

  function syncJson() {
    const ta = $('#gm-r-text');
    if (!ta) return;
    const json = rulesJson();
    if (document.activeElement !== ta && !ta.dataset.dirty && ta.value !== json) {
      ta.value = json;
      const r = checkRules();
      const saveBtn = $('#gm-r-save');
      if (saveBtn) saveBtn.disabled = !!r.err;
      ta.setAttribute('aria-invalid', r.err ? 'true' : 'false');
    } else if (!ta.dataset.init) {
      ta.dataset.init = '1';
      const r = checkRules();
      const saveBtn = $('#gm-r-save');
      if (saveBtn) saveBtn.disabled = !!r.err;
      ta.setAttribute('aria-invalid', r.err ? 'true' : 'false');
    }
  }

  function openPart(target) {
    if (!target || !root) return;
    clearFilter(false);
    if (target === 'switches') {
      $('#hr-switches')?.scrollIntoView({ block: 'start' });
      return;
    }
    if (target.startsWith('sw-')) {
      const slug = target.slice(3);
      const sw = RULE_SWITCHES.find(s => s.path.replace(/\./g, '-') === slug);
      const row = sw ? root.querySelector(`[data-hr-sw="${sw.path}"]`) : null;
      (row || $('#hr-switches'))?.scrollIntoView({ block: 'start' });
      return;
    }
    if (target === 'damage') {
      const fold = $('#gm-dt-statuses-fold');
      if (fold instanceof HTMLDetailsElement) fold.open = true;
      $('#gm-dt')?.scrollIntoView({ block: 'start' });
      return;
    }
    if (target === 'abilities') {
      const fold = $('#gm-dt-abilities-fold');
      if (fold instanceof HTMLDetailsElement) fold.open = true;
      (fold || $('#gm-dt'))?.scrollIntoView({ block: 'start' });
      return;
    }
    if (target === 'grievous') {
      $('#gm-gw')?.scrollIntoView({ block: 'start' });
      return;
    }
    const grp = root.querySelector(`[data-hr-group="${target}"]`);
    if (grp instanceof HTMLDetailsElement) {
      grp.open = true;
      grp.scrollIntoView({ block: 'start' });
    }
  }

  app.api.houseRules = {
    paint(box) {
      if (!box) return;
      if (box !== root || !box.querySelector('.hr-wrap')) mountInto(box);
      const R = app.rules();
      syncStyles();
      syncRuleChanges(R);
      syncSwitches(R);
      syncFields(R);
      applyFilter();
      renderDamageTypes();
      renderGrievousCuts();
      syncJson();
    },
    open(sectionId) {
      const target = sectionId ? houseRulesTargetForSection(sectionId) : null;
      app.open('house-rules', target ? { part: target } : undefined);
    },
    switchControl,
    paintSwitchChip,
  };

  app.registerView({
    id: 'house-rules',
    label: W.sectionTitle,
    icon: '¶',
    order: 63,
    gmOnly: true,
    openPart,
    mount(el) {
      el.innerHTML = `<section class="win"><span class="cb"></span><h2>${esc(W.sectionTitle)}</h2><div id="gm-rules"></div></section>`;
      const box = el.querySelector('#gm-rules');
      if (box instanceof HTMLElement) A().houseRules.paint(box);
    },
    update(el) {
      const box = el.querySelector('#gm-rules');
      if (box instanceof HTMLElement) A().houseRules.paint(box);
    },
  });
}
