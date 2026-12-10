// reward-editor.js: the reward editor, app.api.maker.rewards. One component the GM's Award form (gm.js), the quest form
// (quests.js) and the Workshop's bundle maker (workshop.js) embed. It edits a whole `Rewards` (src/core/rewards.ts): XP,
// gold and points in one row, then a row per part (an item, a title, a skill, a status, a boon, a job) added by its chip,
// a Bundle row that loads a saved bundle and saves the editor as one (app.api.bundles), and a live preview of the reward
// window's lines (`grantLines`). Its answer is what `parseRewards` reads, so it passes the parser unchanged.
import { refGrant } from '../core/registry/item-book.ts';
import { parseItemDefId } from '../core/ids.ts';
import { esc, field } from './ui.js';
import { rewardJobs, rules } from '../edge/rules.ts';
import { ACTIVE_WORDS, REPLACES_WORDS, REWARD_BOUNDS, WORN_WORDS, bandOf, WORDS_BOUNDS, grantLines, isEmptyReward, newRewards, parseRewards, parseWords } from '../core/rewards.ts';
import { savedWords } from '../core/library.ts';
import { ITEM_BOUNDS, parseItem } from '../core/registry/items.ts';
import { SKILL_SEEDS, parseSkill, skillOf } from '../core/registry/skills.ts';
import { isStateChip } from '../core/hunter/chips.ts';
import { ROW_KINDS, blankRow, pickTitle, rewardForm, rewardOfForm, rowError } from '../core/reward-rows.ts';
import { oneOf } from '../core/one-of.ts';
import { titleLine } from '../core/registry/item-budget.ts';
import { titlePowerLines } from '../core/title-card.ts';
import { RANKS } from '../core/rules.ts';
import { abilityId } from '../core/combat/ability-types.ts';
import { startsOf } from '../core/starts.ts';

const ADD = [['item', 'Item'], ['title', 'Title'], ['skill', 'Skill'], ['status', 'Status'], ['boon', 'Boon'], ['job', 'Job']];
const CAP = { item: REWARD_BOUNDS.items, skill: REWARD_BOUNDS.skills, status: REWARD_BOUNDS.statuses, boon: REWARD_BOUNDS.boons, title: 1, job: 1 };
const NEW = '__new';
const int = v => { const n = Math.trunc(Number(v)); return Number.isFinite(n) ? n : 0; };
/** Keys sorted, so two rewards compare by what they hold. */
const canon = v => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

/**
 * The reward editor in `box`. `id` names the three number fields (`<id>-xp`, `<id>-gold`, `<id>-pts`); `floor` keeps
 * them at 0 or more (a quest's reward); `bundles: false` leaves out the Bundle row (the bundle maker names its own).
 * @param {import('./app.ts').App} app @param {HTMLElement} box
 * @param {{ initial?: unknown; id?: string; floor?: boolean; bundles?: boolean }} [o]
 * @returns {import('../core/api.ts').RewardEditor}
 */
export function rewardEditor(app, box, o = {}) {
  const { store, ui } = app;
  const id = o.id || 'rw' + Math.random().toString(36).slice(2, 7), withBundles = o.bundles !== false;
  /** @type {any[]} the part rows, in the order the GM added them */
  let rows = [];
  let nums = { xp: 0, gold: 0, crystal: 0, points: 0 };
  let say = { text: '', bad: false };

  // ── the lists a row picks from ──
  /** The item a row's grant gives, as it reads now. */
  const shown = g => app.api.inventory.grant(g);
  const libSkills = () => store.get().library.skills;
  const statusKeys = () => Object.keys(rules().conditions).filter(k => !isStateChip(k));
  /** The status key whose def a title's worn status is, by its words and ops; '' when none is. */
  const wornKey = def => statusKeys().find(k => JSON.stringify(rules().conditions[k]) === JSON.stringify(def)) || '';
  const bundleList = () => app.api.bundles.list();
  /** The library's skills a title's active may be copied from, with their place in the library's list. */
  const activeSkills = () => libSkills().flatMap((s, n) => (s.type === 'active' && s.ability ? [{ n, s }] : []));
  /** The library choice (`L:n`) whose ability is `a`, or '' when the title keeps an ability the library no longer holds. */
  const activeKey = a => { const hit = activeSkills().find(x => canon(x.s.ability) === canon(a)); return hit ? `L:${hit.n}` : ''; };
  const opt = (v, l, on = false) => `<option value="${esc(v)}"${on ? ' selected' : ''}>${esc(l)}</option>`;
  const group = (label, list) => (list.length ? `<optgroup label="${esc(label)}">${list.join('')}</optgroup>` : '');

  /** What the editor holds, before the parser reads it. */
  const raw = () => rewardOfForm({ nums, rows }, rules(), !!o.floor);
  function value() {
    const r = raw(), rw = parseRewards(r) || newRewards();
    if (canon(rw) !== canon(r)) console.error('reward editor: the form has a reward the parser reads differently', r, rw);
    return rw;
  }

  // ── drawing ──
  const itemOpt = defId => { const t = shown(refGrant(defId)); return opt(`def:${defId}`, `${t.name} (${t.rar})`); };
  const itemPicker = i => { const c = app.api.inventory.choices(); return `<select data-f="pick" aria-label="Item ${i + 1}">${opt('', 'Pick an item', true)}
    ${group('Library', c.library.map(x => itemOpt(x.defId)))}${group('Shop', app.api.inventory.shop().map(t => itemOpt(t.defId)))}
    ${group('Built-in', c.builtIn.map(x => itemOpt(x.defId)))}${opt(NEW, 'New item…')}</select>`; };
  const skillPicker = i => `<select data-f="pick" aria-label="Skill ${i + 1}">${opt('', 'Pick a skill', true)}
    ${group('Built-in', SKILL_SEEDS.map((s, n) => opt(`B:${n}`, `${s.name} (${s.type})`)))}${group('Library', libSkills().map((s, n) => opt(`L:${n}`, `${s.name} (${s.type})`)))}${opt(NEW, 'New skill…')}</select>`;
  const itemMeta = it => [it.type, ...app.api.effects.describeItem({ id: '', ...it })].filter(Boolean).join(' · ');
  const skillMeta = k => app.api.skills.lines(k).join(' · ');
  const rm = what => `<button type="button" class="icon-btn" data-rm aria-label="Remove ${esc(what)}">&times;</button>`;
  function rowHtml(r, i) {
    let body = '', head = '';
    if (r.kind === 'item') {
      const it = r.item ? shown(r.item) : null;
      head = it ? `<span class="rw-nm">Item: ${esc(it.name)} <span class="rw-tag">${esc(it.rar)}</span></span>` : '<span class="rw-nm">Item</span>';
      body = !it ? itemPicker(i) : `<div class="rw-meta">${esc(itemMeta(it))}</div>
        <div class="rw-two">${field('Quantity', `<input type="number" min="1" max="${ITEM_BOUNDS.qty}" step="1" inputmode="numeric" data-f="qty" value="${esc(r.item.qty)}">`)}</div>`;
    } else if (r.kind === 'skill') {
      head = r.skill ? `<span class="rw-nm">Skill: ${esc(r.skill.name)} <span class="rw-tag">${esc(r.skill.type)}</span></span>` : '<span class="rw-nm">Skill</span>';
      body = r.skill ? `<div class="rw-meta">${esc(skillMeta(r.skill))}</div>` : skillPicker(i);
    } else if (r.kind === 'title') {
      head = '<span class="rw-nm">Title</span>';
      body = `<select data-f="tpick" aria-label="Title">${opt('', 'A new title', !r.pick)}${group('Built-in', rules().titles.map(t => opt(t.key, t.name, r.pick === t.key)))}</select>
        ${field('Title name', `<input type="text" maxlength="${REWARD_BOUNDS.title}" autocomplete="off" data-f="name" value="${esc(r.name)}">`)}
        ${field('Description', `<input type="text" maxlength="${REWARD_BOUNDS.titleDesc}" autocomplete="off" data-f="desc" value="${esc(r.desc)}">`)}
        ${field(REPLACES_WORDS.label, `<input type="text" maxlength="${REWARD_BOUNDS.title}" autocomplete="off" data-f="replaces" value="${esc(r.replaces)}">`)}
        <p class="rw-hint">${esc(REPLACES_WORDS.hint)}</p>
        <div class="lbl">Stat bonuses while title is active</div><div data-tbonus>${app.api.maker.bonus(r.bonus)}</div>
        ${field(WORN_WORDS.label, `<select data-f="tworn">${opt('', WORN_WORDS.none, !r.worn)}${r.worn && !wornKey(r.worn) ? opt('=', r.worn.label, true) : ''}${statusKeys().map(k => opt(k, rules().conditions[k].label || k, !!r.worn && wornKey(r.worn) === k)).join('')}</select>`)}
        <p class="rw-hint">${esc(WORN_WORDS.hint)}</p>
        ${field(ACTIVE_WORDS.label, `<select data-f="tactive">${opt('', ACTIVE_WORDS.none, !r.active)}${r.active && !activeKey(r.active) ? opt('=', r.active.name, true) : ''}${activeSkills().map(({ n, s }) => opt(`L:${n}`, s.name, !!r.active && activeKey(r.active) === `L:${n}`)).join('')}</select>`)}
        <p class="rw-hint">${esc(ACTIVE_WORDS.hint)}</p>
        <div class="lbl" id="${esc(id)}-band">Title rank budget</div>
        <div class="mk-chips seg" role="group" aria-labelledby="${esc(id)}-band">${RANKS.map(k => `<button type="button" class="mk-chip" data-band="${k}" aria-pressed="${(r.band ?? 'E') === k}">${k}</button>`).join('')}</div>
        <p class="rw-hint">Sets the suggested bonus budget for this rank. Does not restrict who can equip the title.</p>
        <div data-tinfo></div>`;
    } else if (r.kind === 'status') {
      const keys = statusKeys(); if (r.key && !keys.includes(r.key)) keys.push(r.key);
      const label = k => String((rules().conditions[k] && rules().conditions[k].label) || (r.def && r.key === k && r.def.label) || k);
      head = '<span class="rw-nm">Status</span>';
      body = `<div class="rw-two"><select data-f="key" aria-label="Status ${i + 1}">${keys.map(k => opt(k, label(k), k === r.key)).join('')}</select>
        <input type="number" min="1" max="${REWARD_BOUNDS.rounds}" step="1" inputmode="numeric" data-f="rounds" aria-label="Rounds of status ${i + 1}" placeholder="Until removed" value="${esc(r.rounds)}"></div>`;
    } else if (r.kind === 'boon') {
      head = '<span class="rw-nm">Boon</span>';
      body = `${field('Boon name', `<input type="text" maxlength="${REWARD_BOUNDS.boonName}" autocomplete="off" data-f="name" value="${esc(r.name)}">`)}
        ${field('Effect description', `<textarea rows="2" maxlength="${REWARD_BOUNDS.boonText}" data-f="text">${esc(r.text)}</textarea>`)}
        <p class="rw-hint">A one-time custom favor the GM honors. When the player redeems it on their sheet, you get notified.</p>`;
    } else {
      head = '<span class="rw-nm">Job</span>';
      body = field('Job', `<input type="text" maxlength="${REWARD_BOUNDS.job}" autocomplete="off" data-f="job" data-rw-job list="${esc(id)}-jobs" value="${esc(r.job)}">`);
    }
    return `<div class="rw-row" data-row="${i}" data-kind="${r.kind}"><div class="rw-top">${head}${rm(r.kind)}</div>${body}<p class="rw-err" data-err role="alert"></p></div>`;
  }
  function bundleRow() {
    if (!withBundles) return '';
    const list = bundleList();
    return `<div class="rw-bundle">${field('Bundle', `<select data-rw-bundle>${opt('', list.length ? 'Choose a bundle…' : 'No bundles yet')}${list.map(b => opt(b.id, b.name)).join('')}</select>`)}
      <button type="button" data-rw-save>Save as bundle…</button></div>`;
  }
  const count = k => rows.filter(r => r.kind === k).length;
  /** Why the Add chip of `k` is off: the reward holds as many as it may. */
  const full = (k, l) => CAP[k] === 1 ? `One ${l.toLowerCase()} per reward.` : `At most ${CAP[k]} ${k === 'status' ? 'statuses' : l.toLowerCase() + 's'} per reward.`;
  function render(focus) {
    const was = withBundles ? box.querySelector('[data-rw-bundle]') : null, pick = was ? was.value : '';
    box.innerHTML = `<div class="rw">${bundleRow()}
      <div class="rw-nums">${field('XP', `<input type="number" step="1" inputmode="numeric" id="${esc(id)}-xp" data-n="xp" placeholder="0" value="${nums.xp || ''}">`)}
        ${field('Gold', `<input type="number" step="1" inputmode="numeric" id="${esc(id)}-gold" data-n="gold" placeholder="0" value="${nums.gold || ''}">`)}
        ${field('Mana crystal', `<input type="number" step="1" inputmode="numeric" id="${esc(id)}-crystal" data-n="crystal" placeholder="0" value="${nums.crystal || ''}">`)}
        ${field('Ability points', `<input type="number" step="1" inputmode="numeric" id="${esc(id)}-pts" data-n="points" placeholder="0" value="${nums.points || ''}">`)}</div>
      <div class="rw-rows">${rows.map(rowHtml).join('')}</div>
      <div class="rw-add" role="group" aria-label="Add to the reward"><span class="lbl">Add reward</span>${ADD.map(([k, l]) => `<button type="button" class="mk-chip" data-add="${k}"${count(k) >= CAP[k] ? ` disabled title="${esc(full(k, l))}"` : ''}>${l}</button>`).join('')}</div>
      ${ADD.some(([k]) => count(k) >= CAP[k]) ? `<p class="rw-hint" data-rw-full>${esc(ADD.filter(([k]) => count(k) >= CAP[k]).map(([k, l]) => full(k, l)).join(' '))}</p>` : ''}
      <datalist id="${esc(id)}-jobs">${rewardJobs(rules()).map(j => `<option value="${esc(j)}">`).join('')}</datalist>
      <div class="rw-preview" aria-live="polite"></div>
      <p class="rw-say" data-rw-say role="status"></p></div>`;
    if (withBundles && pick) { const s = box.querySelector('[data-rw-bundle]'); if (bundleList().some(b => b.id === pick)) s.value = pick; }
    rows.forEach((_, i) => mark(i));
    paint();
    if (focus !== undefined) { const f = box.querySelector(`[data-row="${focus}"] select, [data-row="${focus}"] input`); if (f) f.focus(); }
  }
  function mark(i) {
    const el = box.querySelector(`[data-row="${i}"]`); if (!el) return;
    const e = rowError(rows[i]);
    el.querySelector('[data-err]').textContent = e; el.classList.toggle('bad', !!e);
  }
  /** The preview and the message line, redrawn on every change. */
  function paint() {
    const lines = grantLines(rules(), parseRewards(raw()) || newRewards()), p = box.querySelector('.rw-preview');
    if (p) p.innerHTML = `<div class="lbl">Reward preview</div>${lines.length ? `<ul class="mk-lines">${lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : '<p class="mk-none">Nothing yet.</p>'}`;
    const info = box.querySelector('[data-tinfo]');
    if (info) {
      const t = parseRewards(raw())?.title ?? null;
      info.innerHTML = t ? `${titlePowerLines(t, bandOf(t), null, rules()).map(l => `<p class="rw-meta">${esc(l)}</p>`).join('')}<p class="rw-spend${titleLine(t, rules()).over ? ' over' : ''}" data-tspend>${esc(titleLine(t, rules()).words)}</p>` : '';
    }
    const s = box.querySelector('[data-rw-say]'); if (s) { s.textContent = say.text; s.classList.toggle('bad', say.bad); }
  }
  const raise = () => box.dispatchEvent(new Event('input', { bubbles: true }));
  const tell = (text, bad = false) => { say = { text, bad }; paint(); };

  // ── what a row picks ──
  async function pickItem(i, v) {
    if (v === NEW) {
      const made = await app.api.loot.ref({});
      if (made && rows[i]) rows[i].item = made;
    } else {
      const id = v.startsWith('def:') ? parseItemDefId(v.slice(4)) : null;
      if (id && rows[i]) rows[i].item = refGrant(id);
    }
    render(); raise();
  }
  async function pickSkill(i, v) {
    if (v === NEW) {
      const made = await app.api.skills.make({});
      if (made && rows[i]) rows[i].skill = rewardSkill(made);
    } else {
      const [k, n] = v.split(':'), src = k === 'B' ? (SKILL_SEEDS[int(n)] ? skillOf(SKILL_SEEDS[int(n)], rules()) : null) : libSkills()[int(n)];
      if (src && rows[i]) rows[i].skill = rewardSkill(src);
    }
    render(); raise();
  }
  /** A skill as a reward carries it: through the parser, without the id it had. */
  const rewardSkill = s => { const { id: _drop, ...t } = s; return parseSkill(t); };

  async function saveBundle() {
    const rw = value();
    if (isEmptyReward(rw)) return tell('Add something to the reward before saving it as a bundle.', true);
    const name = await ui.promptText({ title: 'Save as bundle', label: 'Bundle name', value: '', maxlength: 60 });
    if (!name || !name.trim()) return;
    // saving again under a name the library holds replaces that bundle, after the GM says so (a bundle is saved by its id)
    const same = app.api.bundles.list().find(b => b.name.toLowerCase() === name.trim().toLowerCase());
    if (same && !await ui.confirm({ title: 'Replace bundle?', body: `A bundle named "${same.name}" already exists. Replace it with this reward?`, danger: true, confirmLabel: 'Replace bundle' })) return;
    const r = app.api.bundles.save(name, rw, same ? same.id : null);
    if (!ui.wrote('Workshop', r, savedWords('bundle', name.trim()))) return;
    render(); const s = box.querySelector('[data-rw-bundle]'); if (s) s.value = r.id;
    tell(`Saved bundle "${name.trim().slice(0, 60)}".`);
  }
  function set(rw, bundleId) {
    const r = parseRewards(rw) || newRewards();
    ({ nums, rows } = rewardForm(r)); say = { text: '', bad: false };
    render();
    const s = box.querySelector('[data-rw-bundle]'); if (s) s.value = bundleId && bundleList().some(b => b.id === bundleId) ? bundleId : '';
    raise();
  }

  box.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || !box.contains(b)) return;
    const rowEl = b.closest('[data-row]'), i = rowEl ? Number(rowEl.dataset.row) : -1;
    if (b.dataset.add) { const k = oneOf(b.dataset.add, ROW_KINDS, null); if (!k || count(k) >= CAP[k]) return; rows.push(blankRow(k, statusKeys())); say = { text: '', bad: false }; render(rows.length - 1); raise(); return; }
    if (b.dataset.band) {
      const k = oneOf(b.dataset.band, RANKS, 'E'), row = rows[i]; if (!row || row.kind !== 'title') return;
      row.band = k === 'E' ? null : k;
      rowEl.querySelectorAll('[data-band]').forEach(c => c.setAttribute('aria-pressed', String(c.dataset.band === k)));
      paint(); raise(); return;
    }
    if (b.hasAttribute('data-rm')) { rows.splice(i, 1); render(); raise(); return; }
    if (b.hasAttribute('data-rw-save')) void saveBundle();
  });
  box.addEventListener('change', e => {
    const t = e.target;
    if (t.matches('[data-rw-bundle]')) { const bl = bundleList().find(x => x.id === t.value); if (bl) set(bl.rewards, bl.id); return; }
    const rowEl = t.closest && t.closest('[data-row]'); if (!rowEl) return;
    const i = Number(rowEl.dataset.row), r = rows[i];
    if (t.dataset.f === 'pick' && t.value) { void (r.kind === 'item' ? pickItem(i, t.value) : pickSkill(i, t.value)); return; }
    if (t.dataset.f === 'tpick') {
      // a rule title is picked by its key, which the reward carries so the hunter's title records it
      rows[i] = pickTitle(r, rules(), t.value);
      render(); raise(); return;
    }
    if (t.dataset.f === 'key') { r.key = t.value; r.def = null; }
    // a title's worn status is its def by value, as a reward's status travels (`=` keeps the one it came with)
    if (t.dataset.f === 'tworn' && t.value !== '=') r.worn = t.value ? { ...rules().conditions[t.value] } : null;
    if (t.dataset.f === 'tactive' && t.value !== '=') {
      const src = t.value ? libSkills()[int(t.value.split(':')[1])] : null;
      r.active = src && src.type === 'active' && src.ability ? src.ability : null;
    }
    mark(i); paint();
  });
  box.addEventListener('input', e => {
    const t = e.target;
    if (t.dataset.n) { const B = REWARD_BOUNDS[t.dataset.n]; nums[t.dataset.n] = Math.max(-B, Math.min(B, int(t.value))); paint(); return; }
    const rowEl = t.closest && t.closest('[data-row]'); if (!rowEl) return;
    const r = rows[Number(rowEl.dataset.row)]; if (!r) return;
    const f = t.dataset.f;
    if (r.kind === 'item' && f === 'qty' && r.item) r.item = { ...r.item, qty: Math.max(1, Math.min(ITEM_BOUNDS.qty, int(t.value) || 1)) };
    else if (r.kind === 'title' && t.dataset.bonus) r.bonus = Object.fromEntries(Object.entries(app.api.maker.readBonus(rowEl)).map(([k, n]) => [k, Math.max(-REWARD_BOUNDS.bonus, Math.min(REWARD_BOUNDS.bonus, n))]));
    else if (f === 'rounds' || f === 'name' || f === 'desc' || f === 'replaces' || f === 'text' || f === 'job') r[f] = t.value;
    if (r.kind === 'title' && (f === 'name' || f === 'desc' || t.dataset.bonus)) r.pick = '';
    mark(Number(rowEl.dataset.row)); paint();
  });

  const start = parseRewards(o.initial);
  if (start) ({ nums, rows } = rewardForm(start));
  render();

  return {
    value,
    set,
    blocked: () => rows.some(r => !!rowError(r)),
    /** Draws the bundle select again when the bundles changed; nothing else moves. */
    refresh() {
      const s = box.querySelector('[data-rw-bundle]'); if (!s) return;
      const list = bundleList(), sig = list.map(b => b.id + b.name).join('|');
      if (s.dataset.sig === sig) return;
      const cur = s.value; s.dataset.sig = sig;
      s.innerHTML = opt('', list.length ? 'Choose a bundle…' : 'No bundles yet') + list.map(b => opt(b.id, b.name)).join('');
      s.value = list.some(b => b.id === cur) ? cur : '';
    },
    /** Adds an empty row of `kind` when there is none, and puts the cursor in it (the quest form's Job Change). */
    ensure(kind) {
      let i = rows.findIndex(r => r.kind === kind);
      if (i < 0) { rows.push(blankRow(kind, statusKeys())); i = rows.length - 1; render(i); raise(); }
      else { const f = box.querySelector(`[data-row="${i}"] input, [data-row="${i}"] select`); if (f) f.focus(); }
    },
    message: tell,
  };
}

/** The editor's look, once. @param {(id: string, text: string) => void} css */
export function rewardEditorCss(css) {
  css('reward-editor', `
.rw{display:flex;flex-direction:column;gap:8px;min-width:0}
.rw input[type=text],.rw input[type=number],.rw select,.rw textarea{width:100%;box-sizing:border-box;min-height:var(--ctl-h)}
.rw-bundle{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;align-items:end}
.rw-bundle button{min-height:var(--ctl-h)}
.rw-nums{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.rw-rows{display:flex;flex-direction:column;gap:8px}
.rw-row{display:flex;flex-direction:column;gap:6px;border:1px solid var(--line);background:rgba(10,26,46,.55);padding:8px;min-width:0}
.rw-row.bad{border-color:var(--red)}
.rw-top{display:flex;align-items:center;gap:6px}.rw-nm{flex:1 1 auto;min-width:0;font-weight:600;overflow-wrap:anywhere}
.rw-tag{font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:var(--cyan-dim);font-weight:400}
.rw-meta,.rw-hint{margin:0;font-size:13px;color:var(--cyan-dim);overflow-wrap:anywhere}
.rw-two{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.4fr);gap:8px;align-items:end}
.rw-chk{display:flex;align-items:center;gap:8px;min-height:var(--ctl-h);padding:0 10px;border:1px solid var(--line);cursor:pointer}
.rw-chk input{width:20px;height:20px;flex:0 0 auto;margin:0}
.rw-spend{margin:0;font-size:13px;color:var(--green);overflow-wrap:anywhere}.rw-spend.over{color:var(--gold)}
.rw-row .mk-chips{display:flex;gap:6px}.rw-row .mk-chips .mk-chip{flex:1 1 0;min-width:0;min-height:var(--ctl-h);padding:0}
.rw-err{margin:0;font-size:13px;color:#ff8a96}.rw-err:empty{display:none}
.rw-add{display:flex;flex-wrap:wrap;gap:6px;align-items:center}.rw-add .lbl{margin-right:4px}
.rw-preview{border:1px solid var(--line);background:rgba(10,26,46,.55);padding:6px 10px}
.rw-say{margin:0;min-height:0;font-size:13px;color:var(--green)}.rw-say.bad{color:#ff8a96}.rw-say:empty{display:none}`);
}

/**
 * The bundle maker (the Workshop's New reward and Edit, the GM view's Make row): a name, the words of the window it is
 * given with (rewards.ts `SystemWords`, for the GM's awards for roleplay) and the reward editor, in a maker shell. Save
 * keeps the bundle under its name (the same name replaces, as everywhere); an edit that renames the bundle removes the
 * old one. Answers the bundle's id, or null.
 * @param {import('./app.ts').App} app
 * @param {{ id: string; name: string; rewards: import('../core/rewards.ts').Rewards; window?: import('../core/rewards.ts').SystemWords } | null} b
 */
export function bundleMaker(app, b) {
  const A = app.api;
  return A.maker.open({
    tag: 'Workshop', title: b ? 'Edit bundle' : 'New bundle', save: 'Save bundle', cls: 'rwm',
    starts: !b ? startsOf('bundle', app.rules()) : undefined,
    build(body, shell, started) {
      const cur = started
        ? {
          ...started,
          rewards: {
            ...started.rewards,
            skills: started.rewards.skills.map(sk => (sk.type === 'active' && sk.ability
              ? { ...sk, ability: { ...sk.ability, id: abilityId(app.store.id('ab')) } }
              : sk)),
          },
        }
        : b;
      const w = cur && cur.window ? cur.window : { title: '', line: '' };
      body.innerHTML = `${field('Name', `<input type="text" id="rwm-name" maxlength="60" autocomplete="off" value="${esc(cur ? cur.name : '')}">`)}
        ${field('Popup title', `<input type="text" id="rwm-wtitle" maxlength="${WORDS_BOUNDS.title}" autocomplete="off" placeholder="THE SYSTEM TOOK NOTE" value="${esc(w.title)}">`)}
        ${field('Popup message', `<input type="text" id="rwm-wline" maxlength="${WORDS_BOUNDS.line}" autocomplete="off" placeholder="Message shown to the player" value="${esc(w.line)}">`)}
        <p class="rw-hint">If you set a popup title, the hunter sees this message when awarded, even if the bundle has no other rewards.</p><div data-rwm-ed></div>`;
      const ed = A.maker.rewards(body.querySelector('[data-rwm-ed]'), { initial: cur ? cur.rewards : undefined, bundles: false });
      return {
        blocked: () => ed.blocked(),
        save() {
          const name = body.querySelector('#rwm-name').value.trim(), rw = ed.value();
          const words = parseWords({ title: body.querySelector('#rwm-wtitle').value, line: body.querySelector('#rwm-wline').value });
          if (!name) { shell.error('Name the bundle.'); return undefined; }
          if (isEmptyReward(rw) && !words) { shell.error('Add something to the reward, or a popup title.'); return undefined; }
          // by its id: a rename is one write, and a name another reward holds is refused, never overwritten
          const saved = A.bundles.save(name, rw, b ? b.id : null, words);
          if (!app.ui.wrote('Workshop', saved, savedWords('bundle', name))) return undefined;
          return saved.id;
        },
      };
    },
  });
}
