// workshop.js: the Workshop, the GM's one screen for what the GM has made, with kind tabs showing entry counts and one
// search box across all ten kinds (statuses, items, skills, monsters, NPCs, bundles, maps, feats, stories, ready gates).
// A tap on an entry edits it, "⋯" holds Duplicate, Share and Delete (Reset for a changed built-in), and a skill keeps
// Give to…, a reward bundle Award…, a story Start story… (stories.js), a ready gate Add to gates, beside it. New and
// Edit open the kind's maker (forge.js, loot.js, skills.js, bestiary.js, npc-maker.js, map-maker.js, feat-maker.js,
// story-maker.js, and for a bundle `bundleMaker` in reward-editor.js), which saves through the kind's parser; Duplicate
// and Delete write the library here. `WORKSHOP_KINDS` is the single source of truth shared with GM Prep's Make row
// (gm.js). Share shows one entry's code, and Share custom content at the top shares many (app.api.share, io.js). The
// Bestiary keeps the full monster list.
import { oneOf } from '../core/one-of.ts';
import { BUILT_IN_STATUSES } from '../core/registry/statuses.ts';
import { monsterSheetOf } from '../core/registry/monsters.ts';
import { NPC_BOUNDS, NPC_SKILL_INFO, copyNpc, npcPresetOf, npcWorth } from '../core/registry/npcs.ts';
import { GATE_BOUNDS, npcDeleteConfirmBody } from '../core/gates/gate.ts';
import { GATE_TEMPLATE_WORDS, templateRows } from '../core/gates/templates.ts';
import { LIMITS } from '../core/save.ts';
import { atLibrary } from '../core/save-step.ts';
import { ITEM_DEL_WORDS, copyName, duplicateEntry, namedLike, removeEntry, removeItemDef, removeStatus, removeStory, saveEntry, saveItemDef, saveStatus, savedWords } from '../core/library.ts';
import { builtInItems } from '../core/registry/items.ts';
import { refGrant } from '../core/registry/item-book.ts';
import { SHOP_STOCK_WORDS, inShop, shopToggled } from '../core/hunter/inventory.ts';
import { isBuiltInItemId, isCustomItemDefId, parseItemDefId } from '../core/ids.ts';
import { exampleSkills, exampleStatuses } from '../core/registry/kit-examples.ts';
import { BUILT_IN_BUNDLES, MOMENT_WORDS } from '../core/registry/bundles.ts';
import { rewardLines } from '../core/rewards.ts';
import { bundleMaker } from './reward-editor.js';
import { featMaker } from './feat-maker.js';
import { BUILT_IN_FEATS } from '../core/registry/feats.ts';
import { featsDoc, ruleLine } from '../core/hunter/feats.ts';
import { FEATS_SWITCH_WORDS } from '../core/hunter/chronicle-view.ts';
import { CATALOG_MAX, DOC_MAX, catalogDoc } from '../core/protocol.ts';
import { CATALOG_CONFLICT_WORDS } from '../core/sync/catalog-publish.ts';
import { duplicateFeat, featOff, featOn, removeFeat } from '../core/library.ts';
import { storyMaker } from './story-maker.js';
import { exampleStories } from '../core/empty-seat.ts';
import { MAP_BOUNDS, exampleMapBySlug, exampleMaps, mapId } from '../core/registry/maps.ts';
import { storyMeta } from '../core/story/story.ts';
import { STORY_WORDS, isRunning } from '../core/story/run.ts';

/**
 * The ten Workshop content kinds, in display order: single source of truth for Workshop tabs, sections,
 * and GM Prep's Make row (`src/views/gm.js`).
 */
export const WORKSHOP_KINDS = [
  { id: 'status', title: 'Statuses', singular: 'Status', empty: 'A status, such as Poisoned or Slowed, adds effects to a hunter or monster.', newLabel: 'New status' },
  { id: 'item', title: 'Items', singular: 'Item', empty: 'An item is gear, a potion, or loot that a hunter carries, equips, or uses.', newLabel: 'New item' },
  { id: 'skill', title: 'Skills', singular: 'Skill', empty: 'A skill is an ability a hunter or monster uses in a fight. It can deal damage, heal, shield, or apply a status.', newLabel: 'New skill' },
  { id: 'monster', title: 'Monsters', singular: 'Monster', empty: 'Create a custom monster with its own rank, archetype, tier, abilities, starting statuses, and loot.', newLabel: 'New monster' },
  { id: 'npc', title: 'NPCs', singular: 'NPC', empty: 'An NPC is a hunter that no player controls. It fights for the hunters or for the foes, and it takes its turns automatically.', newLabel: 'New NPC' },
  { id: 'bundle', title: 'Bundles', singular: 'Bundle', empty: 'A bundle is a saved reward you can give again, including XP, gold, items, titles, skills, statuses, or custom favors (boons).', newLabel: 'New bundle' },
  { id: 'map', title: 'Maps', singular: 'Map', empty: 'A map with walls, cover, rough ground, pits, lasting fields, starting spots, and fog. You can assign a map to a gate.', newLabel: 'New map' },
  { id: 'feat', title: 'Feats', singular: 'Feat', empty: 'A feat tracks something a hunter does, like defeating 100 beasts, and rewards them automatically. Create your own, or edit or turn off a built-in feat.', newLabel: 'New feat' },
  { id: 'story', title: 'Stories', singular: 'Story', empty: 'A story is a set of chapters that you open one at a time over several sessions. When you open a chapter, you can display a window to players, send a reward, and issue a quest. Nothing in a story happens until you open its chapter.', newLabel: 'New story' },
  { id: 'gate', title: 'Ready gates', singular: 'Ready gate', empty: 'A ready gate saves a gate\'s map, monsters, NPCs, difficulty, notes, and clear rewards so you can reuse or share it. Save any gate from the Gates screen.', newLabel: '' },
];
const WORKSHOP_TABS = WORKSHOP_KINDS.map(k => ({ id: k.id, label: k.title }));
const WORKSHOP_TAB_IDS = WORKSHOP_KINDS.map(k => k.id);
/** Input debounce for cross-kind search (measured 180 ms max / 53 ms avg on a 1,220-entry library at 360 px). */
const SEARCH_DEBOUNCE_MS = 120;
/** The fold of examples to copy under a section: its heading, by kind. */
const EXAMPLES_LABEL = { status: 'Example statuses to copy', skill: 'Example skills to copy', bundle: 'Awards for roleplay to copy', map: 'Battle maps to copy', story: 'Stories to copy' };
/** Each section's kind in a pack (src/core/pack.ts). */
const PACK_KIND = { status: 'statuses', item: 'items', skill: 'skills', monster: 'monsters', npc: 'npcs', bundle: 'rewards', map: 'maps', feat: 'feats', story: 'stories', gate: 'gates' };

/** @param {import('./app.ts').App} app */
export function register(app) {
  const { store, ui } = app;
  const { esc } = ui;
  const A = () => app.api;
  const lib = () => store.get().library;
  const tabMemory = store.device('workshop-tab');
  let searchTimer = 0;
  const clearSearchTimer = () => { if (searchTimer) { clearTimeout(searchTimer); searchTimer = 0; } };
  const isBuiltIn = key => Object.hasOwn(BUILT_IN_STATUSES, key);
  const isBuiltInFeat = key => BUILT_IN_FEATS.some(([k]) => k === key);

  ui.css('workshop', `
.ws-top{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.ws-top h2{flex:1 1 auto;margin:0}.ws-top button{min-height:var(--ctl-h)}
.ws-bar{display:flex;flex-direction:column;gap:8px;margin-top:8px}
.ws-search{display:flex;flex-direction:column;gap:4px}
.ws-search-row{display:flex;align-items:center;gap:6px}
.ws-search-row input{flex:1 1 auto;min-width:0;min-height:var(--ctl-h)}
.ws-q-clear{flex:0 0 auto;min-height:var(--ctl-h);min-width:var(--ctl-h)}
.ws-tabs.seg{flex-wrap:nowrap;overflow-x:auto;overscroll-behavior-x:contain;gap:6px;padding:2px 0 6px;scrollbar-width:thin}
.ws-tabs.seg>button{flex:0 0 auto;display:inline-flex;align-items:center;gap:6px;min-height:var(--ctl-h);white-space:nowrap;padding:0 12px}
.ws-tabs.seg>button[data-zero="1"]{opacity:.52}
.ws-cnt{font-family:var(--font-mono);font-size:12px;font-variant-numeric:tabular-nums;opacity:.72}
.ws-tabs.seg>button[data-has="1"] .ws-cnt,.ws-tabs.seg>button[aria-selected="true"] .ws-cnt{opacity:1}
.ws-q-note{margin:0;font-size:13px;color:var(--cyan-dim)}
.ws-body{display:flex;flex-direction:column;gap:14px;margin-top:10px}
.ws-sec{display:flex;flex-direction:column;gap:8px}
.ws-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.ws-head h2{flex:1 1 auto;margin:0}
.ws-head button,.ws-acts button,.ws-more{min-height:var(--ctl-h)}
.ws-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.ws-list li{border:1px solid var(--border-1);border-radius:var(--radius-2);background:var(--surf-2);display:flex;flex-wrap:wrap;align-items:stretch;gap:6px;min-width:0}
.ws-row{flex:1 1 60%;min-width:0;min-height:var(--ctl-h);display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:4px;padding:8px 12px;background:none;border:0;box-shadow:none;text-align:left;font:inherit;letter-spacing:normal;text-transform:none;color:inherit}
.ws-row:hover{box-shadow:none;background:rgba(77,216,255,.06)}
.ws-list .nm{font-weight:600;overflow-wrap:anywhere}.ws-list .tag{font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:var(--cyan-dim);margin-left:8px}
.ws-list .meta{font-size:13px;color:var(--cyan-dim);overflow-wrap:anywhere}
.ws-acts{display:flex;gap:6px;align-items:center;padding:6px 6px 6px 0;flex:0 0 auto;margin-left:auto}
@media (min-width:900px){.ws-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr))}.ws-acts{align-items:flex-start}} /* A20: entries are cards on a desktop */
.ws-empty{margin:0;font-size:14px;color:var(--muted)}
.ws-fold summary{min-height:var(--ctl-h);display:flex;align-items:center;cursor:pointer;color:var(--cyan)}
.ws-acts button{white-space:nowrap}
.ws-no-match-acts{display:flex;gap:8px;flex-wrap:wrap}.ws-no-match-acts button{min-height:var(--ctl-h)}
.ws-warn{border:1px solid var(--gold,#f5c24b);border-radius:var(--radius-2);background:rgba(245,194,75,.09);padding:12px;display:flex;flex-direction:column;gap:8px;margin-top:8px}
.ws-warn h3{margin:0;color:var(--gold,#f5c24b);font-size:15px}.ws-warn p{margin:0;font-size:14px}
.ws-warn-acts{display:flex;gap:8px;flex-wrap:wrap}.ws-warn-acts button{min-height:var(--ctl-h)}
@media (min-width:1100px){
  .ws-tabs.seg{flex-wrap:wrap;overflow-x:visible;padding:2px 0}
  .ws-search{max-width:440px}
}
`);

  // ── each kind's rows: [id, name, tag, meta, actions] ──
  const ACTS = { edit: 'Edit', dup: 'Duplicate', copyNpc: 'Copy NPC', del: 'Delete', reset: 'Reset', give: 'Give to…', award: 'Award…', turnOn: 'Start story…', addGate: 'Add to gates', startGate: 'Start fight', share: 'Share', off: 'Turn off', on: 'Turn on', shopAdd: 'Add to shop', shopDel: 'Remove from shop' };
  function rowsOf(kind, catLeft) {
    const L = lib();
    if (kind === 'status') {
      const conds = app.rules().conditions;
      return Object.keys(L.statuses).filter(k => conds[k]).map(k => [k, String(conds[k].label || k),
        [isBuiltIn(k) ? 'changed built-in' : '', catLeft.includes(k) ? 'too large to send to players' : ''].filter(Boolean).join(', '),
        A().effects.describe(conds[k], null, k).join(' · ') || conds[k].desc || '', ['edit', 'dup', isBuiltIn(k) ? 'reset' : 'del', 'share']]);
    }
    if (kind === 'item') {
      const s = store.get();
      const ids = Object.keys(L.items).flatMap(k => { const id = parseItemDefId(k); return id ? [id] : []; });
      return [...ids.filter(isCustomItemDefId), ...ids.filter(isBuiltInItemId)].map(id => {
        const it = A().inventory.grant(refGrant(id)), builtIn = isBuiltInItemId(id), stocked = inShop(s, id);
        const shopAct = stocked ? 'shopDel' : 'shopAdd';
        return [id, it.name, [builtIn ? 'changed built-in' : '', it.rar, stocked ? 'in shop' : '', catLeft.includes(id) ? 'too large to send to players' : ''].filter(Boolean).join(', '),
          [it.type, ...A().effects.describeItem(it)].filter(Boolean).join(' · '),
          builtIn ? ['edit', shopAct, 'reset'] : ['edit', shopAct, 'dup', 'del', 'share']];
      });
    }
    if (kind === 'skill') return L.skills.map(k => [k.id, k.name, k.type, A().skills.lines(k).join(' · '), ['edit', 'dup', 'del', 'give', 'share']]);
    if (kind === 'map') return L.maps.map(m => [m.id, m.name, `${m.w} by ${m.h}`, [m.zones.length ? m.zones.map(z => z.name).join(', ') : '', m.fog ? `fog, sight ${m.sight}` : ''].filter(Boolean).join(' · '), ['edit', 'dup', 'del', 'share']]);
    if (kind === 'feat') {
      const left = featsDoc(L.feats, DOC_MAX).left;
      return Object.entries(L.feats).map(([k, d]) => [k, d.name,
        [isBuiltInFeat(k) ? (d.off ? 'built-in' : 'changed built-in') : '', d.off ? 'off' : '', left.includes(k) ? 'too large to send to players' : ''].filter(Boolean).join(', '),
        d.off ? '' : d.desc || ruleLine(d.rule), ['edit', 'dup', isBuiltInFeat(k) ? 'reset' : 'del', d.off ? 'on' : 'off', 'share']]);
    }
    if (kind === 'bundle') return A().bundles.list().map(b => [b.id, b.name, '', rewardLines(app.rules(), b.rewards).join(' · '), ['award', 'edit', 'dup', 'del', 'share']]);
    if (kind === 'story') return L.stories.map(st => [st.id, st.name, isRunning(store.get().storyRuns, st.id) ? STORY_WORDS.running : '', storyMeta(st), ['turnOn', 'edit', 'dup', 'del', 'share']]);
    if (kind === 'gate') {
      const s = store.get(), R = app.rules();
      return templateRows(R, 'all', s).filter(r => r.custom).map(r => {
        const d = r.design;
        const monCount = d.monsters.reduce((n, m) => n + m.count, 0);
        const boss = d.bossId ? A().bestiary.get(d.bossId)?.name : null;
        const npcCount = d.npcs.reduce((n, x) => n + x.count, 0);
        const meta = [
          r.mapName,
          r.wavesText,
          monCount ? `${monCount} monster${monCount === 1 ? '' : 's'}` : '',
          boss ? `Boss: ${boss}` : '',
          npcCount ? `${npcCount} NPC${npcCount === 1 ? '' : 's'}` : '',
        ].filter(Boolean).join(' · ');
        return [r.slug, r.name, `${r.rank}-rank ${r.type}`, meta, ['addGate', 'startGate', 'dup', 'del', 'share']];
      });
    }
    if (kind === 'npc') {
      const R = app.rules();
      const SIDE_TAG = { party: 'Ally', foe: 'Foe' };
      const PRESET_WORD = { support: 'support ally', standard: 'standard', elite: 'elite', boss: 'boss' };
      return A().npcs.list().map(n => {
        const w = npcWorth(n, R), s = w.sheet, sk = NPC_SKILL_INFO[n.skill];
        const tag = `${n.rank}-rank ${SIDE_TAG[n.defaultSide]} · ${PRESET_WORD[npcPresetOf(n, R)]} ${n.archetype}`;
        const meta = `HP ${ui.fmt(s.hpMax)} · Armor ${s.armor} · Resist ${s.resist} · Speed ${s.speed} · Plays ${sk.name.toLowerCase()}${n.abilities.length ? ` · ${n.abilities.map(a => a.name).join(', ')}` : ''}`;
        return [n.id, n.name, tag, meta, ['edit', 'copyNpc', 'del', 'share']];
      });
    }
    return store.get().monsters.map(m => {
      const s = monsterSheetOf(m, app.rules());
      return [m.id, m.name, `${m.rank}-rank ${m.kind} ${m.archetype}`, `HP ${ui.fmt(s.hpMax)} · Armor ${s.armor} · Resist ${s.resist} · Speed ${s.speed}${m.abilities.length ? ` · ${m.abilities.map(a => a.name).join(', ')}` : ''}`, ['edit', 'dup', 'del', 'share']];
    });
  }
  /** What a row shows beside it: Give to…, Award…, Start story…, Add to gates, and Add/Remove from shop stay in sight; Start fight, Duplicate, Copy NPC, Share, Delete and Reset are behind "⋯". */
  const INLINE = ['give', 'award', 'turnOn', 'addGate', 'shopAdd', 'shopDel'], MORE = ['startGate', 'dup', 'copyNpc', 'share', 'off', 'on', 'reset', 'del'];
  const actAria = (a, name) => (a === 'shopAdd' ? `Add ${name} to shop` : a === 'shopDel' ? `Remove ${name} from shop` : `${ACTS[a].replace('…', '')} ${name}`);
  const rowHtml = ([id, name, tag, meta, acts]) => {
    const inline = acts.filter(a => INLINE.includes(a)), more = MORE.filter(a => acts.includes(a));
    const body = `<span><span class="nm">${esc(name)}</span>${tag ? `<span class="tag">${esc(tag)}</span>` : ''}</span>${meta ? `<span class="meta">${esc(meta)}</span>` : ''}`;
    const main = acts.includes('edit')
      ? `<button type="button" class="ws-row" data-act="edit" aria-label="Edit ${esc(name)}">${body}</button>`
      : `<div class="ws-row">${body}</div>`;
    return `<li data-id="${esc(id)}" data-more="${more.join(' ')}">${main}
      ${inline.length || more.length ? `<div class="ws-acts">${inline.map(a => `<button type="button" data-act="${a}" aria-label="${esc(actAria(a, name))}">${ACTS[a]}</button>`).join('')}${more.length ? `<button type="button" class="icon-btn" data-act="more" aria-label="More for ${esc(name)}" aria-haspopup="dialog">⋯</button>` : ''}</div>` : ''}</li>`;
  };
  // ── the kits' examples (registry/kit-examples.ts): a GM copies one into the library and changes it there ──
  /** The examples of a kind as rows: [id, name, tag, meta]. */
  function examplesOf(kind) {
    const R = app.rules();
    if (kind === 'status') return Object.entries(exampleStatuses(R)).map(([k, d]) => [k, d.label, 'example', A().effects.describe(d, null, k).join(' · ') || d.desc]);
    if (kind === 'skill') return exampleSkills(R).map((k, i) => [String(i), k.name, k.type, k.desc]);
    // the GM's awards for roleplay (registry/bundles.ts): given from a hunter's card as they are, copied here to change one
    if (kind === 'bundle') return BUILT_IN_BUNDLES.map(b => [b.key, b.name, MOMENT_WORDS[b.moment], [b.window.title, ...rewardLines(R, b.rewards)].join(' · ')]);
    if (kind === 'map') return exampleMaps(R).map(e => {
      const zones = [...new Set(e.map.zones.map(z => z.name))];
      const meta = [e.summary, zones.length ? zones.join(', ') : '', e.map.fog ? `fog, sight ${e.map.sight}` : ''].filter(Boolean).join(' · ');
      return [e.slug, e.map.name, `${e.rank} · ${e.map.w} by ${e.map.h}`, meta];
    });
    if (kind === 'story') return exampleStories(R).map(e => [e.key, e.story.name, '', `${storyMeta(e.story)} · ${e.story.when}`]);
    return [];
  }
  function examplesHtml(kind, rows, open) {
    if (!rows.length) return '';
    return `<details class="ws-fold ws-ex" data-examples data-fold="examples"${open ? ' open' : ''}><summary>${EXAMPLES_LABEL[kind]} (${rows.length})</summary><ul class="ws-list">${rows.map(([id, name, tag, meta]) =>
      `<li data-id="${esc(id)}" data-example><div class="ws-row"><span><span class="nm">${esc(name)}</span><span class="tag">${esc(tag)}</span></span>${meta ? `<span class="meta">${esc(meta)}</span>` : ''}</div>
        <div class="ws-acts"><button type="button" data-act="example" aria-label="Duplicate ${esc(name)}">Duplicate</button></div></li>`).join('')}</ul></details>`;
  }
  /** Copies an example into the library: a status under its own key when that is free, a skill, a bundle or a story under its name ("… (copy)" when taken). */
  function copyExample(kind, id) {
    const R = app.rules(), L = lib();
    if (kind === 'status') {
      const def = exampleStatuses(R)[id]; if (!def) return;
      const key = Object.hasOwn(L.statuses, id) || isBuiltIn(id) ? A().effects.slug(def.label, { ...R.conditions, ...L.statuses }) : id;
      const done = store.apply('library-example-status', atLibrary(l => saveStatus(l, key, def)));
      if (ui.wrote('Workshop', done, { full: `You can save up to ${LIMITS.libraryStatuses} statuses.` })) ui.toast('Workshop', `${def.label} is in your statuses.`);
      return;
    }
    if (kind === 'bundle') {
      const b = BUILT_IN_BUNDLES.find(x => x.key === id); if (!b) return;
      const name = namedLike(L.rewards, b.name, null) ? copyName(b.name, L.rewards.map(x => x.name), 60) : b.name;
      const done = A().bundles.save(name, b.rewards, null, b.window);
      if (ui.wrote('Workshop', done, savedWords('bundle', name))) ui.toast('Workshop', `${name} is in your bundles.`);
      return;
    }
    if (kind === 'map') {
      const e = exampleMapBySlug(id, R); if (!e) return;
      const name = namedLike(L.maps, e.map.name, null) ? copyName(e.map.name, L.maps.map(x => x.name), MAP_BOUNDS.name) : e.map.name;
      const done = store.apply('library-example-map', atLibrary(l => saveEntry(l, 'maps', { ...e.map, id: mapId(store.id('mp')), name })));
      if (ui.wrote('Workshop', done, savedWords('map', name))) ui.toast('Workshop', `${name} is in your maps.`);
      return;
    }
    if (kind === 'story') {
      const e = exampleStories(R).find(x => x.key === id); if (!e) return;
      const name = namedLike(L.stories, e.story.name, null) ? copyName(e.story.name, L.stories.map(x => x.name), 60) : e.story.name;
      const done = store.apply('library-example-story', atLibrary(l => saveEntry(l, 'stories', { ...e.story, name, id: store.id('st') })));
      if (ui.wrote('Workshop', done, { full: `You already have ${LIMITS.libraryStories} stories, which is the maximum.` })) ui.toast('Workshop', `${name} is in your stories.`);
      return;
    }
    const k = exampleSkills(R)[Number(id)]; if (!k) return;
    const name = namedLike(L.skills, k.name, null) ? copyName(k.name, L.skills.map(x => x.name), 60) : k.name;
    const done = store.apply('library-example-skill', atLibrary(l => saveEntry(l, 'skills', /** @type {any} */ ({ ...k, name, id: store.id('s') }))));
    if (ui.wrote('Workshop', done, { full: `You can save up to ${LIMITS.librarySkills} skills.` })) ui.toast('Workshop', `${name} is in your skills.`);
  }

  /** The "⋯" window of a row: its other actions, Delete and Reset as danger (each still asks before it acts). */
  async function more(kind, li) {
    const name = li.querySelector('.nm') ? li.querySelector('.nm').textContent : '';
    const acts = (li.dataset.more || '').split(' ').filter(Boolean);
    const a = await ui.system({ tag: 'Workshop', title: name, layout: 'list',
      actions: [...acts.map(x => ({ label: ACTS[x], value: x, danger: x === 'del' || x === 'reset' })), { label: 'Cancel', value: null, cancel: true }] });
    if (a) await act(kind, a, li.dataset.id);
  }
  /** Whether every whitespace-separated search token appears in the joined entry text. */
  const matchesTokens = (tokens, parts) => {
    if (!tokens.length) return true;
    const hay = parts.filter(Boolean).join(' ').toLowerCase();
    return tokens.every(t => hay.includes(t));
  };
  function builtRowsOf(kind, tokens) {
    const searching = tokens.length > 0;
    if (kind === 'status') {
      const list = Object.keys(BUILT_IN_STATUSES).filter(k => !Object.hasOwn(lib().statuses, k));
      return list.flatMap(k => {
        const d = BUILT_IN_STATUSES[k];
        const label = String(d.label);
        const desc = searching ? (A().effects.describe(d, null, k).join(' · ') || d.desc || '') : '';
        if (searching && !matchesTokens(tokens, [k, label, desc, d.desc || ''])) return [];
        return [[k, label, '', desc, ['edit']]];
      });
    }
    if (kind === 'item') {
      const s = store.get();
      return builtInItems(app.rules()).filter(i => !Object.hasOwn(lib().items, i.defId)).flatMap(i => {
        const stocked = inShop(s, i.defId);
        const tag = [i.rar, stocked ? 'in shop' : ''].filter(Boolean).join(', ');
        const meta = [i.type, ...A().effects.describeItem(i)].filter(Boolean).join(' · ');
        if (searching && !matchesTokens(tokens, [i.name, tag, meta])) return [];
        return [[i.defId, i.name, tag, meta, ['edit', stocked ? 'shopDel' : 'shopAdd']]];
      });
    }
    if (kind === 'feat') {
      return BUILT_IN_FEATS.filter(([k]) => !Object.hasOwn(lib().feats, k)).flatMap(([k, d]) => {
        if (searching && !matchesTokens(tokens, [d.name, d.desc || ''])) return [];
        return [[k, d.name, '', d.desc, ['edit', 'off']]];
      });
    }
    return [];
  }
  const BUILT_LABEL = { status: 'Built-in statuses', item: 'Built-in items', feat: 'Built-in feats' };
  function sectionData(spec, catLeft, tokens) {
    const searching = tokens.length > 0;
    const allRows = rowsOf(spec.id, catLeft);
    const rows = searching ? allRows.filter(([, name, tag, meta]) => matchesTokens(tokens, [name, tag, meta])) : allRows;
    const built = builtRowsOf(spec.id, tokens);
    const examples = examplesOf(spec.id).filter(([, name, tag, meta]) => !searching || matchesTokens(tokens, [name, tag, meta]));
    const count = searching ? rows.length + built.length + examples.length : allRows.length;
    return { spec, rows, built, examples, count };
  }
  function sectionHtml(data, searching) {
    const { spec, rows, built, examples } = data;
    const { id: kind, title, empty, newLabel } = spec;
    const headBtn = newLabel
      ? `${kind === 'item' ? '<button type="button" data-open-shop>Stock shop</button>' : ''}<button type="button" class="primary" data-new>${esc(newLabel)}</button>`
      : kind === 'gate' ? '<button type="button" data-open-gates>Open Gates</button>' : '';
    const builtFold = built.length
      ? `<details class="ws-fold ws-built" data-fold="built"${searching ? ' open' : ''}><summary>${BUILT_LABEL[kind]} (${built.length})</summary><ul class="ws-list">${built.map(rowHtml).join('')}</ul></details>`
      : '';
    return `<section class="win ws-sec" data-ws="${kind}" aria-label="${esc(title)}"><span class="cb"></span>
      <div class="ws-head"><h2>${esc(title)}</h2>${headBtn}</div>
      ${kind === 'feat' && !app.rules().feats.on ? `<p class="ws-empty" data-ws-featsoff>${esc(FEATS_SWITCH_WORDS.workshopOff)}</p>` : ''}
      ${rows.length ? `<ul class="ws-list">${rows.map(rowHtml).join('')}</ul>` : searching ? '' : `<p class="ws-empty">${esc(empty)}</p>`}
      ${builtFold}
      ${examplesHtml(kind, examples, searching)}
      ${kind === 'monster' ? '<button type="button" class="ws-more" data-bestiary>Open Bestiary</button>' : ''}</section>`;
  }

  // ── what a button does ──
  async function act(kind, a, id) {
    const L = lib();
    if (a === 'share') return void await A().share.entry(PACK_KIND[kind], id);
    if (kind === 'status') {
      if (a === 'new') return void await A().forge.status({ mode: 'library' });
      const def = L.statuses[id];
      if (a === 'edit') return void await A().forge.status({ mode: 'library', edit: id });
      if (a === 'dup' && def) {
        if (Object.keys(L.statuses).length >= LIMITS.libraryStatuses) return void ui.toast('Workshop', `You can save up to ${LIMITS.libraryStatuses} statuses.`, { kind: 'warning' });
        const label = copyName(def.label || id, Object.values({ ...app.rules().conditions, ...L.statuses }).map(d => d.label), 40), key = A().effects.slug(label, { ...app.rules().conditions, ...L.statuses });
        return void ui.wrote('Workshop', store.apply('library-status-dup', atLibrary(l => saveStatus(l, key, { ...def, label }))), { full: `You can save up to ${LIMITS.libraryStatuses} statuses.` });
      }
      if ((a === 'del' || a === 'reset') && def) {
        const ok = a === 'reset'
          ? await ui.confirm({ title: `Reset ${def.label || id}?`, body: `Resetting restores the default ${BUILT_IN_STATUSES[id].label} status. Active copies already on combatants keep their current version.`, danger: true, confirmLabel: 'Reset status' })
          : await ui.confirm({ title: `Delete ${def.label || id}?`, body: 'Deleting removes the status from your lists. Active copies already on combatants keep working.', danger: true, confirmLabel: 'Delete status' });
        if (ok) ui.wrote('Workshop', store.apply('library-status-del', atLibrary(l => removeStatus(l, id))));
      }
      return;
    }
    if (kind === 'feat') {
      if (a === 'new' || a === 'edit') return void await featMaker(app, a === 'new' ? null : id);
      const d = L.feats[id] || (BUILT_IN_FEATS.find(([k]) => k === id) || [])[1];
      if (!d) return;
      if (a === 'off' || a === 'on' || a === 'dup') {
        const step = a === 'off' ? featOff : a === 'on' ? featOn : duplicateFeat;
        ui.wrote('Workshop', store.apply(`library-feat-${a}`, atLibrary(l => step(l, id))), { full: `You can save up to ${LIMITS.libraryFeats} feats.` });
        return;
      }
      if (a === 'reset' && await ui.confirm({ title: `Reset ${d.name}?`, body: 'Resetting restores the default built-in feat. Hunters keep their current progress toward it.', danger: true, confirmLabel: 'Reset feat' })) ui.wrote('Workshop', store.apply('library-feat-reset', atLibrary(l => removeFeat(l, id))));
      if (a === 'del' && await ui.confirm({ title: `Delete ${d.name}?`, body: 'Hunters stop tracking progress toward this feat. Anyone who already earned it keeps it.', danger: true, confirmLabel: 'Delete feat' })) ui.wrote('Workshop', store.apply('library-feat-del', atLibrary(l => removeFeat(l, id))));
      return;
    }
    if (kind === 'item') {
      const defId = parseItemDefId(id), def = defId && Object.hasOwn(L.items, defId) ? L.items[defId] : null;
      if (a === 'new') return void await A().loot.ref({});
      if (!defId) return;
      const it = A().inventory.grant(refGrant(defId));
      if (a === 'shopAdd' || a === 'shopDel') {
        if (!def && !isBuiltInItemId(defId)) return;
        const wasIn = inShop(store.get(), defId);
        if (ui.wrote('Workshop', store.apply('shop-edit', s => shopToggled(s, defId)), SHOP_STOCK_WORDS)) {
          ui.toast('Workshop', wasIn ? `${it.name} removed from the shop.` : `${it.name} added to the shop.`);
        }
        return;
      }
      if (a === 'edit' && (def || isBuiltInItemId(defId))) return void await A().loot.edit(defId, it);
      if (!def) return;
      if (a === 'dup') {
        const nid = store.itemDefId(), names = Object.values(L.items).map(d => d.name);
        if (nid) ui.wrote('Workshop', store.apply('library-items-dup', s => saveItemDef(s, nid, { ...def, name: copyName(def.name, names, 60) }, app.rules())), savedWords('item', def.name));
        return;
      }
      if (a === 'reset' && await ui.confirm({ title: `Reset ${it.name}?`, body: ITEM_DEL_WORDS.reset, danger: true, confirmLabel: 'Reset item' })) ui.wrote('Workshop', store.apply('library-del', s => removeItemDef(s, defId, app.rules())));
      if (a === 'del' && await ui.confirm({ title: 'Delete from library?', body: `${it.name}. ${ITEM_DEL_WORDS.del}`, danger: true, confirmLabel: 'Delete item' })) ui.wrote('Workshop', store.apply('library-del', s => removeItemDef(s, defId, app.rules())));
      return;
    }
    if (kind === 'skill') {
      const k = L.skills.find(x => x.id === id);
      if (a === 'new') return void await A().skills.make({ give: [] });
      if (!k) return;
      if (a === 'edit') return void await A().skills.make({ initial: k });
      if (a === 'give') return void await A().skills.give(k);
      if (a === 'dup') return void dup('skills', k, 's', 60, LIMITS.librarySkills);
      if (a === 'del' && await ui.confirm({ title: 'Delete from library?', body: `${k.name}. Hunters and monsters who have it keep it.`, danger: true, confirmLabel: 'Delete skill' })) ui.wrote('Workshop', store.apply('library-skill-del', atLibrary(l => removeEntry(l, 'skills', id))));
      return;
    }
    if (kind === 'bundle') {
      const b = A().bundles.list().find(x => x.id === id);
      if (a === 'new') return void await bundleMaker(app, null);
      if (!b) return;
      if (a === 'award') return A().award.open(b.rewards, b.id);
      if (a === 'edit') return void await bundleMaker(app, b);
      if (a === 'dup') {
        if (L.rewards.length >= LIMITS.libraryRewards) return void ui.toast('Workshop', `You can save up to ${LIMITS.libraryRewards} bundles.`, { kind: 'warning' });
        { const name = copyName(b.name, L.rewards.map(x => x.name), 60); return void ui.wrote('Workshop', A().bundles.save(name, b.rewards, null, b.window || null), savedWords('bundle', name)); }
      }
      if (a === 'del' && await ui.confirm({ title: 'Delete bundle?', body: `${b.name}. Hunters keep any rewards already given from this bundle.`, danger: true, confirmLabel: 'Delete bundle' })) A().bundles.remove(b.id);
      return;
    }
    if (kind === 'story') {
      const st = L.stories.find(x => x.id === id);
      if (a === 'new') return void await storyMaker(app, null);
      if (!st) return;
      if (a === 'turnOn') return void await A().stories.turnOn(st.id);
      if (a === 'edit') return void await storyMaker(app, st);
      if (a === 'dup') return void dup('stories', st, 'st', 60, LIMITS.libraryStories);
      // a story on the table is not deleted under the GM (library.ts `removeStory`): it is ended first, in the GM view
      if (a === 'del' && isRunning(store.get().storyRuns, st.id)) return void ui.toast('Workshop', STORY_WORDS.deleteRunning(st.name), { kind: 'warning' });
      if (a === 'del' && await ui.confirm({ title: `Delete ${st.name}?`, body: 'Chapters already opened stay with the hunters.', danger: true, confirmLabel: 'Delete story' })) ui.wrote('Workshop', store.apply('library-story-del', s => removeStory(s, st.id)));
      return;
    }
    if (kind === 'gate') {
      const bp = L.gates.find(x => x.id === id);
      if (!bp) return;
      if (a === 'addGate') {
        const g = A().gates.addTemplate(bp.id);
        if (!g) return;
        const map = g.mapId ? A().maps.get(g.mapId) : null;
        ui.toast('Workshop', GATE_TEMPLATE_WORDS.addedToast(g.name, map ? map.name : GATE_TEMPLATE_WORDS.openArena));
        return;
      }
      if (a === 'startGate') return void await A().gates.startTemplate(bp.id);
      if (a === 'dup') return void dup('gates', bp, 'gt', GATE_BOUNDS.name, LIMITS.libraryGates);
      if (a === 'del' && await ui.confirm({ title: GATE_TEMPLATE_WORDS.deleteTitle(bp.name), body: GATE_TEMPLATE_WORDS.deleteBody, danger: true, confirmLabel: GATE_TEMPLATE_WORDS.deleteConfirm })) {
        if (ui.wrote('Workshop', store.apply('library-gate-del', atLibrary(l => removeEntry(l, 'gates', bp.id))))) {
          ui.toast('Workshop', GATE_TEMPLATE_WORDS.deletedToast(bp.name));
        }
      }
      return;
    }
    if (kind === 'map') {
      const mp = L.maps.find(x => x.id === id);
      if (a === 'new') return void await A().maps.make(null);
      if (!mp) return;
      if (a === 'edit') return void await A().maps.make(mp);
      if (a === 'dup') return void dup('maps', mp, 'mp', 40, LIMITS.libraryMaps);
      if (a === 'del' && await ui.confirm({ title: 'Delete map?', body: `${mp.name}. Any gate using this map will use the open arena instead.`, danger: true, confirmLabel: 'Delete map' })) A().maps.remove(mp.id);
      return;
    }
    if (kind === 'npc') {
      const N = A().npcs;
      if (a === 'new') return void await N.make(null);
      const n = id ? N.get(id) : null;
      if (!n) return;
      if (a === 'edit') return void await N.make(n);
      if (a === 'copyNpc') {
        const name = copyName(n.name, L.npcs.map(x => x.name), NPC_BOUNDS.name);
        const copied = copyNpc(n, store.id('npc_'), name);
        if (ui.wrote('Workshop', store.apply('library-npcs-dup', atLibrary(l => saveEntry(l, 'npcs', copied))), savedWords('npc', name))) {
          ui.toast('Workshop', `${name} added to your NPCs.`);
        }
        return;
      }
      if (a === 'del' && await ui.confirm({ title: `Delete ${n.name}?`, body: npcDeleteConfirmBody(n.id, store.get().gates), danger: true, confirmLabel: 'Delete NPC' })) N.remove(n.id);
      return;
    }
    const B = A().bestiary, m = id ? B.get(id) : null;
    if (a === 'new') return void await B.make(null);
    if (!m) return;
    if (a === 'edit') return void await B.make(m);
    if (a === 'dup') return void B.save({ ...m, name: copyName(m.name, store.get().monsters.map(x => x.name), 60) }, true);
    if (a === 'del' && await ui.confirm({ title: 'Delete monster?', body: m.name, danger: true, confirmLabel: 'Delete monster' })) B.remove(m.id);
  }
  /** Plain plural labels for each library list shown in Duplicate cap toasts. */
  const LIST_MANY = { skills: 'skills', maps: 'maps', stories: 'stories', npcs: 'NPCs', gates: 'ready gates' };
  /** A copy of a library entry under a new id and "(copy)" after its name; nothing at the cap, with a toast that says so. */
  function dup(list, x, prefix, n, cap) {
    const newId = store.id(prefix);
    ui.wrote('Workshop', store.apply(`library-${list}-dup`, atLibrary(l => duplicateEntry(l, list, x.id, { newId, name: copyName(x.name, l[list].map(e => e.name), n) }))), { full: `You can save up to ${cap} ${LIST_MANY[list] || list}.` });
  }

  function activateTab(el, tabId, focusBtn) {
    if (searchTimer) paint(el);
    const qInput = el.querySelector('[data-ws-q]');
    const hadQuery = !!(qInput && qInput.value.trim());
    // While searching, tapping a kind chip that has matches keeps the query and jumps to that kind's results.
    if (hadQuery) {
      const hitSec = el.querySelector(`[data-ws-body] [data-ws="${tabId}"]`);
      if (hitSec) {
        hitSec.scrollIntoView({ block: 'start' });
        const btn = el.querySelector(`[data-ws-tab="${tabId}"]`);
        if (btn) {
          btn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          if (focusBtn) btn.focus({ preventScroll: true });
        }
        return;
      }
    }
    if (qInput && qInput.value) qInput.value = '';
    tabMemory.write(tabId);
    const same = app.tab('workshop') === tabId;
    app.setTab('workshop', tabId);
    if (same && hadQuery) paint(el);
    const btn = el.querySelector(`[data-ws-tab="${tabId}"]`);
    if (btn) {
      btn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      if (focusBtn) btn.focus({ preventScroll: true });
    }
  }
  function paint(el) {
    clearSearchTimer();
    const active = oneOf(app.tab('workshop'), WORKSHOP_TAB_IDS, 'status');
    const qInput = el.querySelector('[data-ws-q]');
    const qRaw = qInput ? qInput.value.trim() : '';
    const tokens = qRaw ? qRaw.toLowerCase().split(/\s+/).filter(Boolean) : [];
    const searching = tokens.length > 0;
    const catLeft = catalogDoc(store.get(), CATALOG_MAX).left;
    const conflictHtml = A().sync.catalogConflict()
      ? `<section class="win ws-warn" role="alert" data-ws-cat-conflict><span class="cb"></span><h3>${esc(CATALOG_CONFLICT_WORDS.title)}</h3><p>${esc(CATALOG_CONFLICT_WORDS.body)}</p><div class="ws-warn-acts"><button type="button" class="primary" data-cat-resolve="mine">${esc(CATALOG_CONFLICT_WORDS.keepMine)}</button><button type="button" data-cat-resolve="theirs">${esc(CATALOG_CONFLICT_WORDS.useTheirs)}</button></div></section>`
      : '';
    const leftHtml = catLeft.length
      ? `<div class="win ws-warn" role="alert" data-ws-cat-left><span class="cb"></span><p>${esc(CATALOG_CONFLICT_WORDS.leftWarning(catLeft.length))}</p></div>`
      : '';
    const warnsEl = el.querySelector('[data-ws-warns]');
    const warnsHtml = conflictHtml + leftHtml;
    if (warnsEl && warnsEl.dataset.sig !== warnsHtml) {
      warnsEl.dataset.sig = warnsHtml;
      warnsEl.innerHTML = warnsHtml;
    }

    const allData = WORKSHOP_KINDS.map(spec => sectionData(spec, catLeft, tokens));
    const clearBtn = el.querySelector('[data-ws-clear]');
    if (clearBtn) clearBtn.hidden = !searching;

    const tabsNav = el.querySelector('[data-ws-tabs]');
    if (tabsNav) tabsNav.dataset.searching = searching ? '1' : '0';
    for (const d of allData) {
      const btn = el.querySelector(`[data-ws-tab="${d.spec.id}"]`);
      if (!btn) continue;
      const isActive = d.spec.id === active;
      btn.setAttribute('aria-selected', String(!searching && isActive));
      btn.tabIndex = isActive ? 0 : -1;
      btn.dataset.has = d.count > 0 ? '1' : '0';
      btn.dataset.zero = searching && d.count === 0 ? '1' : '0';
      const cnt = btn.querySelector('[data-ws-cnt]');
      const cntText = String(d.count);
      if (cnt && cnt.textContent !== cntText) cnt.textContent = cntText;
    }

    const noteEl = el.querySelector('[data-ws-q-note]');
    const matched = searching ? allData.filter(d => d.count > 0) : [];
    const total = matched.reduce((sum, d) => sum + d.count, 0);
    const hasBuilt = matched.some(d => d.built.length > 0);
    const hasExamples = matched.some(d => d.examples.length > 0);
    const extra = hasBuilt && hasExamples ? ' (including built-ins and examples)'
      : hasBuilt ? ' (including built-ins)'
        : hasExamples ? ' (including examples)' : '';
    if (noteEl) {
      noteEl.hidden = !searching;
      noteEl.textContent = !searching ? ''
        : total === 0 ? `No matches across the ${WORKSHOP_KINDS.length} kinds.`
          : matched.length === 1
            ? `${total} ${total === 1 ? 'match' : 'matches'} in ${matched[0].spec.title}${extra}.`
            : `${total} ${total === 1 ? 'match' : 'matches'} across ${matched.length} kinds${extra}.`;
    }
    const current = allData.find(d => d.spec.id === active) || allData[0];
    const bodyHtml = searching
      ? (matched.length
        ? matched.map(d => sectionHtml(d, true)).join('')
        : `<section class="win ws-sec ws-no-match" data-ws-empty><span class="cb"></span><p class="ws-empty">No Workshop entries match "${esc(qRaw)}".</p><div class="ws-no-match-acts"><button type="button" data-ws-clear>Clear search</button></div></section>`)
      : sectionHtml(current, false);

    const bodyEl = el.querySelector('[data-ws-body]');
    if (!bodyEl) return;
    if (searching) {
      bodyEl.setAttribute('role', 'region');
      bodyEl.setAttribute('aria-label', 'Workshop search results');
      bodyEl.removeAttribute('aria-labelledby');
    } else {
      bodyEl.setAttribute('role', 'tabpanel');
      bodyEl.setAttribute('aria-labelledby', `ws-tab-${active}`);
      bodyEl.removeAttribute('aria-label');
    }
    const prevSig = bodyEl.dataset.sig || '';
    const sig = `${searching ? 'q:' + qRaw : 't:' + active}|${bodyHtml}`;
    if (prevSig === sig) return;
    // keep the built-in and example folds open only across redraws of the same non-search tab (never carry search-forced open folds)
    const openFolds = new Set();
    if (!searching && prevSig.startsWith(`t:${active}|`)) {
      for (const f of bodyEl.querySelectorAll('.ws-fold[open]')) {
        const sec = f.closest('[data-ws]');
        if (sec) openFolds.add(`${sec.dataset.ws}:${f.dataset.fold || ''}`);
      }
    }
    bodyEl.dataset.sig = sig;
    bodyEl.innerHTML = bodyHtml;
    if (!searching && openFolds.size) {
      for (const f of bodyEl.querySelectorAll('.ws-fold')) {
        const sec = f.closest('[data-ws]');
        if (sec && openFolds.has(`${sec.dataset.ws}:${f.dataset.fold || ''}`)) f.setAttribute('open', '');
      }
    }
  }

  app.registerView({
    id: 'workshop', label: 'Workshop', icon: '⚒', order: 62, gmOnly: true, tabs: WORKSHOP_TABS,
    mount(el) {
      el.innerHTML = `<div class="ws-top"><h2>Workshop</h2><button type="button" data-share-all>Share custom content</button></div>
        <div data-ws-warns></div>
        <div class="ws-bar">
          <div class="ws-search" role="search">
            <label class="lbl" for="ws-q">Search Workshop</label>
            <div class="ws-search-row">
              <input type="text" id="ws-q" data-ws-q maxlength="60" placeholder="Name, type, or effect" autocomplete="off" spellcheck="false">
              <button type="button" class="quiet ws-q-clear" data-ws-clear hidden>Clear</button>
            </div>
          </div>
          <nav class="ws-tabs seg" role="tablist" aria-label="Workshop kinds" data-ws-tabs>${WORKSHOP_KINDS.map(k =>
            `<button type="button" role="tab" id="ws-tab-${k.id}" aria-controls="ws-panel" data-ws-tab="${k.id}" aria-selected="${k.id === 'status'}" tabindex="${k.id === 'status' ? 0 : -1}"><span class="ws-tl">${esc(k.title)}</span><span class="ws-cnt" data-ws-cnt="${k.id}">0</span></button>`).join('')}</nav>
          <p class="ws-q-note" data-ws-q-note role="status" aria-live="polite" hidden></p>
        </div>
        <div class="ws-body" id="ws-panel" role="tabpanel" aria-labelledby="ws-tab-status" data-ws-body></div>`;
      el.addEventListener('input', e => {
        if (!e.target || !e.target.matches || !e.target.matches('[data-ws-q]')) return;
        clearSearchTimer();
        searchTimer = setTimeout(() => { searchTimer = 0; paint(el); }, SEARCH_DEBOUNCE_MS);
      });
      el.addEventListener('keydown', e => {
        if (e.key === 'Escape' && e.target && e.target.matches && e.target.matches('[data-ws-q]') && e.target.value) {
          e.preventDefault();
          e.target.value = '';
          paint(el);
          return;
        }
        const tabBtn = e.target && e.target.closest && e.target.closest('[data-ws-tab]');
        if (!tabBtn) return;
        const i = WORKSHOP_TAB_IDS.indexOf(tabBtn.dataset.wsTab);
        if (i < 0) return;
        const next = e.key === 'ArrowRight' ? WORKSHOP_TAB_IDS[(i + 1) % WORKSHOP_TAB_IDS.length]
          : e.key === 'ArrowLeft' ? WORKSHOP_TAB_IDS[(i + WORKSHOP_TAB_IDS.length - 1) % WORKSHOP_TAB_IDS.length]
            : e.key === 'Home' ? WORKSHOP_TAB_IDS[0]
              : e.key === 'End' ? WORKSHOP_TAB_IDS[WORKSHOP_TAB_IDS.length - 1]
                : null;
        if (!next) return;
        e.preventDefault();
        const qInput = el.querySelector('[data-ws-q]');
        if (qInput && qInput.value.trim()) {
          if (searchTimer) paint(el);
          for (const b of el.querySelectorAll('[data-ws-tab]')) b.tabIndex = b.dataset.wsTab === next ? 0 : -1;
          const nextBtn = el.querySelector(`[data-ws-tab="${next}"]`);
          if (nextBtn) {
            nextBtn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            nextBtn.focus({ preventScroll: true });
          }
          return;
        }
        activateTab(el, next, true);
      });
      el.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.wsTab) { activateTab(el, oneOf(b.dataset.wsTab, WORKSHOP_TAB_IDS, 'status'), false); return; }
        if (b.hasAttribute('data-ws-clear')) {
          const qInput = el.querySelector('[data-ws-q]');
          if (qInput) { qInput.value = ''; qInput.focus({ preventScroll: true }); }
          paint(el);
          return;
        }
        if (b.hasAttribute('data-bestiary')) { app.go('bestiary'); return; }
        if (b.hasAttribute('data-open-gates')) { app.go('gates'); return; }
        if (b.hasAttribute('data-open-shop')) { void A().inventory.openShopEditor(); return; }
        if (b.hasAttribute('data-share-all')) { void A().share.open(); return; }
        if (b.dataset.catResolve) { A().sync.resolveCatalog(b.dataset.catResolve === 'theirs' ? 'theirs' : 'mine'); return; }
        const kind = b.closest('[data-ws]') && b.closest('[data-ws]').dataset.ws; if (!kind) return;
        const li = b.closest('li'), id = li ? li.dataset.id : null;
        if (b.dataset.act === 'more' && li) { void more(kind, li); return; }
        if (b.dataset.act === 'example' && li) { copyExample(kind, id); return; }
        void act(kind, b.hasAttribute('data-new') ? 'new' : b.dataset.act, id);
      });
    },
    update(el) { paint(el); },
  });
  const savedTab = oneOf(tabMemory.read(), WORKSHOP_TAB_IDS, '');
  if (savedTab) app.setTab('workshop', savedTab);
}
