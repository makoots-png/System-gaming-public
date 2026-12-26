// rulesref.js (U06): searchable Rules reference, rendered live from rules() so GM overrides show immediately. It explains
// the eight stats, their curves, Armor and Resist and the turn order by speed from the numbers of `RULES.fight`.
import { RANKS, RULES, rules } from '../edge/rules.ts';
import { xpToNext as xpToNextOf } from '../core/rules.ts';
import { SLOTS, SLOT_LABELS, WEAR_LIMIT } from '../core/registry/items.ts';
import { STAT_KEYS, STAT_LABELS, STAT_SHORT } from '../core/stats.ts';
import { ICON_CREDIT, KEYSTONE_WORDS, SPRITE_CREDIT, borrowLine, checkExample, crystalLines, crystalRows, deathLine, defenceLines, gateBreakLine, gatePayLines, guildLines, guildStandingRows, guildSummaryRows, restLines, iconCreditLine, keystoneLines, mythicLines, naturalLines, penetrationLine, pointsLine, saleLine, saleRows, dailyPointsLine, dailyRewardsLine, shadowLines, soloLines, spriteCreditLine, statBonusLine, stealthLines } from '../core/rules-text.ts';
import { GUILD_TABLE_PERKS, guildDisplayName, guildSheetLine } from '../core/hunter/guild.ts';
import { describeStatus } from '../core/combat/effect-ops.ts';
import { RULE_CHANGE_WORDS, ruleChangesOf } from '../core/rule-sheet.ts';
import { HOUSE_RULES_WORDS, houseRulesTargetForSection } from '../core/rule-fields.ts';
import { matches, tokens } from '../core/find.ts';
import { placeIcon } from '../core/places.ts';

const STAT_USE = {
  str: 'Physical power, carry, tenacity (with Discipline)',
  agi: 'Speed, Reaction (dodging attacks), finesse power (bows and light melee weapons)',
  vit: 'Max HP, fatigue capacity, a little armor',
  ins: 'Reaction, the opening roll, crits',
  dis: 'Will (resisting curses), resist, tenacity (with Strength), holding a channel',
  pre: 'Support power (heals and shields), threat, shadow capacity',
  pow: 'Arcane power, max mana',
  ctl: 'Accuracy, penetration, crit damage, potency, lower ability costs',
};
const fmtX = n => String(Math.round(n * 100) / 100);

const CSS = `
.rr-head{flex-wrap:wrap;gap:8px}
.rr-hr-btn{margin-left:auto;min-height:var(--ctl-h);padding:4px 10px;font-size:13px;font-weight:600;letter-spacing:0;text-transform:none}
.rr-hr-btn[hidden]{display:none}
.rr-search{display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap}
.rr-search .field{flex:1 1 220px}
.rr-search input{width:100%}
.rr-credit{margin:14px 0 4px;font-size:12px;color:var(--cyan-dim);text-align:center;overflow-wrap:anywhere}
.rr-credit a{color:inherit;display:inline-flex;align-items:center;justify-content:center;min-height:44px;min-width:44px}
.rr-toc{display:flex;flex-wrap:nowrap;overflow-x:auto;gap:6px;margin-top:10px;padding-bottom:2px;-webkit-overflow-scrolling:touch;scrollbar-width:thin}
.rr-toc a{flex:none;white-space:nowrap;font-size:12px;letter-spacing:.08em;color:var(--cyan-dim);border:1px solid var(--border-1);border-radius:var(--radius-2);padding:4px 8px;text-decoration:none;min-height:32px;display:inline-flex;align-items:center;gap:6px}
.rr-toc a[hidden]{display:none}
.rr-toc a[data-rr-mod="1"]{border-color:var(--cyan);border-left-width:3px;color:var(--ice)}
.rr-toc-n{font-family:var(--font-mono);font-size:12px;color:var(--cyan);font-variant-numeric:tabular-nums;margin-left:auto}
@media (hover:hover){.rr-toc a:hover{color:var(--cyan);border-color:var(--cyan)}}
.rr-changed{margin-top:10px;padding:8px 10px;border-left:3px solid var(--cyan);border-radius:0 var(--radius-2) var(--radius-2) 0;background:var(--surf-2);display:flex;flex-direction:column;gap:6px}
.rr-changed[hidden]{display:none}
.rr-chg-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.rr-chg-count{font-size:13px;font-weight:600;color:var(--ice)}
.rr-chg-only{display:inline-flex;align-items:center;gap:6px;min-height:var(--ctl-h);font-size:13px;color:var(--cyan);cursor:pointer}
.rr-chg-only input{width:18px;height:18px;accent-color:var(--cyan);flex:none}
.rr-chg-fold>summary{cursor:pointer;min-height:var(--ctl-h);display:flex;align-items:center;gap:6px;font-size:13px;color:var(--cyan-dim)}
.rr-chg-list{margin:4px 0 0;padding-left:18px;font-size:13px;display:flex;flex-direction:column;gap:3px}
.rr-chg-list li{overflow-wrap:anywhere}
.rr-chg-def{color:var(--muted);font-size:12px}
[data-rr-body]{display:flex;flex-direction:column;gap:6px;margin-top:8px}
details.rr-sec{padding:0;scroll-margin-top:12px}
.rr-sec[data-rr-mod="1"]{border-left:3px solid var(--cyan)}
.rr-sum{display:flex;align-items:center;gap:8px;min-height:var(--ctl-h);padding:4px 14px;font-family:var(--font-display);font-weight:600;font-size:14px;letter-spacing:0;color:var(--ice);border-radius:var(--radius-1)}
.rr-sec[open]>.rr-sum{color:var(--cyan);border-bottom:1px solid var(--line-hair);border-radius:var(--radius-1) var(--radius-1) 0 0}
.rr-sec-t{flex:1 1 0;min-width:0;overflow-wrap:anywhere}
.rr-sec-body{padding:10px 14px 12px;min-width:0}
.rr-sec-foot{display:flex;justify-content:flex-end;margin-top:8px;padding-top:6px;border-top:1px solid var(--line-hair)}
.rr-top{min-height:var(--ctl-h);padding:4px 10px;font-size:12px;font-weight:600;letter-spacing:0;text-transform:none}
.rr-edit{flex:none;min-height:var(--ctl-h);padding:4px 10px;font-size:13px;font-weight:600;letter-spacing:0;text-transform:none}
.rr-mark{flex:none;font-family:var(--font-body,inherit);font-size:12px;font-weight:600;letter-spacing:.04em;text-transform:none;padding:2px 8px;border:1px solid var(--cyan);border-radius:var(--radius-2);color:var(--cyan);white-space:nowrap}
.rr-chg-note{border-left:2px solid var(--cyan);border-radius:0 var(--radius-2) var(--radius-2) 0;background:var(--surf-2);padding:6px 10px;margin:0 0 10px;font-size:13px;color:var(--ice);overflow-wrap:anywhere}
.rr-sec h3{margin:14px 0 6px;font-size:13px;letter-spacing:.16em;text-transform:uppercase;color:var(--cyan-dim)}
.rr-sec ul{margin:0 0 10px;padding-left:20px}
.rr-sec li{margin:3px 0}
.rr-sec p{margin:0 0 8px}
.rr-ex{border-left:3px solid var(--cyan);border-radius:0 var(--radius-2) var(--radius-2) 0;background:var(--surf-2);padding:8px 12px;margin:8px 0;font-size:14px}
.rr-tw{overflow-x:auto;margin:6px 0 10px;max-width:100%}
.rr-tw table{border-collapse:collapse;font-size:13px;min-width:100%}
.rr-tw th,.rr-tw td{border:1px solid var(--border-1);padding:5px 8px;text-align:left;white-space:nowrap}
.rr-tw th{color:var(--cyan-dim);font-weight:600;letter-spacing:.08em;font-size:12px;text-transform:uppercase;background:var(--surf-2)}
.rr-tw td.n{font-family:var(--font-mono);font-variant-numeric:tabular-nums}
.rr-tw td.w{white-space:normal;min-width:120px}
.cs{font-size:13px}.cs-fx{color:var(--cyan-dim)}.cs h3{margin:10px 0 4px}.cs-t{border-collapse:collapse;width:100%}.cs-t caption{text-align:left;color:var(--cyan-dim);font-size:12px;letter-spacing:.08em;padding-bottom:4px}.cs-t th,.cs-t td{border:1px solid var(--line);padding:3px 6px;text-align:center}.cs-t thead th{font-size:12px;color:var(--cyan-dim)}.cs-l{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:2px 12px}.cs-l li{overflow-wrap:anywhere}.cs p{margin:0}
.rr-none{color:var(--muted);font-style:italic}
.dr-pane[data-drawer-pane="rules"] [data-rr-body]{gap:6px;margin-top:8px}
.dr-pane[data-drawer-pane="rules"] .win{padding:12px}
.dr-pane[data-drawer-pane="rules"] details.rr-sec{padding:0}
.dr-pane[data-drawer-pane="rules"] .rr-sum{padding:4px 10px;font-size:13px}
.dr-pane[data-drawer-pane="rules"] .rr-sec-body{padding:8px 10px 10px}
@media (pointer:coarse),(max-width:720px){.rr-toc a{min-height:44px}.rr-sum{padding:2px 12px}.rr-sec-body{padding:10px 12px 12px}}
@media (min-width:1100px){
  #view-rules > .view-main{max-width:min(calc(260px + 18px + 74ch),100%);margin-inline:auto;display:grid;grid-template-columns:260px minmax(0,1fr);gap:14px 18px;align-items:start}
  #view-rules > .view-main > section.win:first-child{grid-column:1;grid-row:1 / span 3;position:sticky;top:12px;max-height:calc(100vh - 24px);max-height:calc(100dvh - 24px);overflow-y:auto}
  #view-rules .rr-search .field{flex:1 1 180px;min-width:0}
  #view-rules .rr-toc{flex-direction:column;flex-wrap:nowrap;overflow-x:visible;gap:4px;padding-bottom:0}
  #view-rules .rr-toc a{width:100%;white-space:normal}
  #view-rules [data-rr-body],#view-rules [data-rr-none],#view-rules .rr-credit{grid-column:2;min-width:0}
  #view-rules [data-rr-body]{display:flex;flex-direction:column;gap:8px;margin-top:0}
}
`;

// Overrides are free-form JSON: any leaf whose type differs from the default falls back to the default.
const guard = (def, v) => {
  if (Array.isArray(def)) return Array.isArray(v) ? v.map((x, i) => (def.length ? guard(def[Math.min(i, def.length - 1)], x) : x)) : def;
  if (def && typeof def === 'object') {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return def;
    const out = {};
    for (const k of Object.keys(def)) out[k] = k in v ? guard(def[k], v[k]) : def[k];
    for (const k of Object.keys(v)) if (!(k in def) && k !== '__proto__') out[k] = v[k];
    return out;
  }
  return typeof v === typeof def && (typeof def !== 'number' || Number.isFinite(v)) ? v : def;
};

/** The rules this page reads: each number guarded, the statuses as the rules hold them (each def was read by its parser at load). */
const current = () => ({ ...guard(RULES, rules()), conditions: rules().conditions });
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtN = n => Number(n).toLocaleString('en-US');

// GM cheat-sheet card (U19): one compact block, every number from rules() so GM overrides show.
function cheatSheet() {
  const R = current(), sg = n => (n >= 0 ? '+' : '') + n;
  const rows = RANKS.filter(r => R.rankTable[r]).map(r => { const t = R.rankTable[r];
    return `<tr><th scope="row">${esc(r)}</th>${t.dc.map(d => `<td>${esc(d)}</td>`).join('')}<td>${esc(fmtN(t.xp))}</td><td>${esc(sg(R.rankBonus[r]))}</td></tr>`; }).join('');
  const loot = RANKS.filter(r => R.loot[r]).map(r => { const w = R.loot[r].weights, tot = Object.values(w).reduce((a, b) => a + b, 0) || 1;
    return `<li><b>${esc(r)}</b> ${Object.entries(w).map(([k, v]) => `${esc(k[0].toUpperCase() + k.slice(1))} ${Math.round(100 * v / tot)}%`).join(' · ')}</li>`; }).join('');
  const cond = Object.entries(R.conditions).map(([k, c]) => { const fx = describeStatus(c, null, R, k).join('; ');
    return `<li><b>${esc((c && c.label) || k)}</b> ${esc((c && c.desc) || '')}${fx ? ` <span class="cs-fx">${esc(fx)}</span>` : ''}</li>`; }).join('');
  return `<div class="cs">
    <table class="cs-t"><caption>DC, monster XP and rank bonus by rank</caption><thead><tr><th scope="col">Rank</th><th scope="col">Easy</th><th scope="col">Standard</th><th scope="col">Hard</th><th scope="col">XP</th><th scope="col">Bonus</th></tr></thead><tbody>${rows}</tbody></table>
    <h3>Loot odds by gate rank</h3><ul class="cs-l">${loot}</ul>
    <h3>Rests</h3><p>${esc(restLines(R).slice(0, 2).join(' '))}</p>
    <h3>Statuses</h3><ul class="cs-l">${cond}</ul></div>`;
}

/** @param {import('./app.ts').App} app */
export function register(app) {
  const { store, ui } = app;
  const { esc, fmt } = ui;
  const st = document.createElement('style'); st.dataset.css = 'rulesref'; st.textContent = ui.themed(CSS); document.head.appendChild(st);

  const sg = n => (n >= 0 ? '+' : '') + n;
  const li = t => `<li class="rr">${t}</li>`;
  const ul = items => `<ul>${items.map(li).join('')}</ul>`;
  const p = t => `<p class="rr">${t}</p>`;
  const table = (head, rows) => `<div class="rr-tw"><table><thead><tr>${head.map(h => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr class="rr">${r.map((c, i) => `<${i ? 'td' : 'th scope="row"'}${i ? ' class="n"' : ''}>${c}</${i ? 'td' : 'th'}>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  const dcNames = ['Easy', 'Standard', 'Hard'];

  function sections() {
    const R = current(), F = R.fight, kit = F.kits, xpToNext = l => xpToNextOf(R, l), rt = R.rankTable, rb = R.rankBonus, rl = R.rankLevels;
    const resetHour = store.get().settings.dailyResetHour;
    const ex = checkExample(R), exMod = ex.stat, exRb = ex.rankBonus, exDc = ex.dc, need = ex.need;
    const rankEnd = i => (i < RANKS.length - 1 ? `${rl[RANKS[i + 1]] - 1}` : '+');
    const tr = k => R.conditions[k] || { label: k, desc: '' };
    const lootRows = RANKS.filter(r => R.loot[r]).map(r => {
      const l = R.loot[r], tot = Object.values(l.weights).reduce((a, b) => a + b, 0) || 1;
      return [esc(r), `${fmt(l.gold[0])}–${fmt(l.gold[1])}`, Object.entries(l.weights).map(([k, w]) => `${esc(k)} ${Math.round(100 * w / tot)}%`).join(', ')];
    });
    const sumW = o => Object.values(o).reduce((a, b) => a + b, 0) || 1;
    const pct = (o, k) => Math.round(100 * o[k] / sumW(o));
    return [
      ...(app.isGM() ? [{ id: 'cheat', title: 'GM quick card', body: [`<div class="rr">${cheatSheet()}</div>`] }] : []),
      { id: 'checks', title: 'How checks work', body: [
        p('Roll <b>d20 + check bonus</b> and compare the total to the <b>DC</b> (difficulty class). Meet or beat the DC to succeed.'),
        p(`Check bonus = floor(the stat's effective points above ${F.statBase} / 2) + rank bonus. Rank bonus: ${RANKS.map(r => `${esc(r)} ${sg(rb[r])}`).join(', ')}. ${esc(statBonusLine(R))}`),
        ul([`Fatigue at ${R.fatigue.penaltyAt}% of your fatigue capacity or more: −${R.fatigue.penalty} to all checks. At ${R.fatigue.disAt}%: disadvantage on checks.`,
          `Penalized (failed Daily Quest): −${R.penaltyCheck} to all checks.`,
          'Advantage: roll two d20 and keep the higher. Disadvantage: keep the lower.',
          ...naturalLines().map(esc)]),
        `<div class="rr-ex rr"><b>Worked example.</b> A rank ${esc(ex.rank)} hunter with Strength ${ex.score} (${fmtX(ex.above)} effective points above ${F.statBase}, for a ${sg(exMod)} stat bonus) climbs a wall (${esc(dcNames[1])} ${esc(ex.rank)}-rank DC ${exDc}). Their check bonus is ${sg(exMod)} + ${exRb} (rank) = ${sg(exMod + exRb)}. They need a ${need} or higher on the d20. Rolling ${need} gives ${need} ${sg(exMod + exRb)} = ${need + exMod + exRb}, which meets DC ${exDc}.</div>`,
        `<h3>DC presets by rank</h3>` + table(['Rank', ...dcNames], RANKS.filter(r => rt[r]).map(r => [esc(r), ...rt[r].dc.map(esc)])),
      ] },
      { id: 'stats', title: 'The eight stats', body: [
        p(`Every stat starts at ${F.statBase}. A new hunter has ${F.creationPoints} ability points to spend, and gains ${R.pointsPerLevel} more each level.`),
        table(['Stat', 'Short', 'What it gives'], STAT_KEYS.map(k => [esc(STAT_LABELS[k]), esc(STAT_SHORT[k]), esc(STAT_USE[k])])),
      ] },
      { id: 'curves', title: 'How a stat turns into numbers', body: [ul([
        `<b>Effective points</b> = ${F.statBase} × (score / ${F.statBase}) ^ ${F.effExp}. Doubling a stat gives ${fmtX(Math.pow(2, F.effExp))} times as many effective points, not double. ${keystoneLines(R).length ? esc(keystoneLines(R).join(' ')) : 'Spreading points across several stats is worth about as much as focusing on one.'}`,
        `Physical, arcane, and support power equal ${F.powerK} × the effective points of Strength, Power, and Presence. These have no cap, so damage grows with rank.`,
        `<b>Capped stats</b> (such as carry, speed, stat armor, resist, crits, and tenacity) grow from effective points above ${F.statBase}. They reach half their cap at ${F.half} effective points above ${F.statBase} and never reach the full cap.`,
        `<b>Tenacity</b> combines Strength and Discipline using the square root of their product. Equal scores count as that same score, while leaving either stat at ${F.statBase} keeps tenacity low. Control statuses on you last their base duration × (100 + caster's potency) / (100 + your tenacity).`,
        `Max HP = ${F.hpBase} × (1 + (level − 1) / ${F.growthDiv}) × (1 + Vitality's capped share, up to ${F.hpVitCap * 100}%), plus bonuses. Most of it comes from level, so a fight takes about the same number of hits at every rank.`,
        `Max mana = ${F.manaBase} + Power's capped share (up to ${F.manaCap}). Fatigue capacity = ${F.fatigueBase} + Vitality's capped share (up to ${F.fatigueCap}).`,
        'Bonuses come from your active title, equipped gear, and passive skills. Open the Status view to see all your numbers.']),
        ...(keystoneLines(R).length ? [p(`<button type="button" data-rr-ks>${esc(KEYSTONE_WORDS.browseAll)}</button>`)] : []),
      ] },
      { id: 'armor', title: 'Armor and Resist', body: [ul([
        ...defenceLines(R).map(esc),
        `Before that reduction, ${Math.round(F.armorFlat * 100)}% of your defense subtracts directly from each hit, so small hits lose more than large ones.`,
        esc(penetrationLine(R)),
        `Most defense comes from gear. A full six-piece set of light gear weighs ${kit.light.weight} (armor ${kit.light.armor}, resist ${kit.light.resist}). Medium weighs ${kit.medium.weight} (${kit.medium.armor}, ${kit.medium.resist}), and heavy weighs ${kit.heavy.weight} (${kit.heavy.armor}, ${kit.heavy.resist}). Higher-rarity gear has the same base armor and resist as common gear, but can have more bonuses and costs more. Carrying more than half your limit slows you, up to ${Math.round(F.loadSlow * 100)}% at full carry.`]),
      ] },
      { id: 'leveling', title: 'Leveling and points', body: [
        p(`XP needed to advance: <b>${esc(R.xpPerLevel)} × current level</b>. XP shows as progress within the current level.`),
        ul([`Level 1 → 2: ${fmt(xpToNext(1))} XP`, `Level 2 → 3: ${fmt(xpToNext(2))} XP`, `Level 9 → 10: ${fmt(xpToNext(9))} XP`, `Level 19 → 20: ${fmt(xpToNext(19))} XP`]),
        ul([`Each level above 1 gives <b>${R.pointsPerLevel}</b> ability points. ${dailyPointsLine(R)}`,
          'Losing a level removes its ability points. Points you already spent stay in your stats, so you do not gain new points until your level catches back up.',
          esc(pointsLine(R)),
          R.levelUpRestore ? 'Reaching a level for the first time fully restores HP and mana. Regaining a lost level does not.' : 'Leveling up does not restore HP and mana.']),
      ] },
      { id: 'ranks', title: 'Ranks and re-evaluation', body: [
        p('Rank does not increase automatically. When a hunter\'s level reaches the next rank threshold, you see <b>Re-evaluation available</b> in Status. Tap <b>Re-evaluate</b> to promote them.'),
        table(['Rank', 'Levels', 'Rank bonus'], RANKS.map((r, i) => [ui.rankBadge(r), `${esc(rl[r])}${i < RANKS.length - 1 ? '–' + rankEnd(i) : '+'}`, esc(sg(rb[r]))])),
      ] },
      { id: 'ranktable', title: 'Rank table', body: [
        p('DCs, a normal monster\'s XP and the days a gate stays open, by rank.'),
        table(['Rank', 'DC E/S/H', 'XP', 'Break days'], RANKS.filter(r => rt[r]).map(r => [esc(r), rt[r].dc.join('/'), fmt(rt[r].xp), rt[r].breakDays])),
        ul(['Defeated monsters award XP to the hunters who fought them. Outside a gate, each hunter gets the full XP. Inside a gate, hunters split the gate\'s XP (see Gates).']),
      ] },
      { id: 'monsters', title: 'Monsters', body: [
        p(`A monster starts with the stats of a hunter at the lowest level of its rank, split 2 to 1 by archetype. Brutes focus on Strength and Vitality in medium gear, skirmishers on Agility and Strength in light gear, and casters on Power and Control in light gear. Monster kind multiplies max HP, power, armor, and resist. Bosses are tougher because of these higher numbers, not immunity. Stuns, pushes, and curses work on elites and bosses the same way they work on normal monsters.`),
        table(['Monster kind', 'Max HP', 'Power', 'Armor', 'Resist', 'Stagger bar (hits)', 'XP'], Object.entries(F.kinds).map(([k, v]) => [esc(k), `×${v.hp}`, `×${v.power}`, `×${v.armor}`, `×${v.resist}`, v.stagger ? esc(v.stagger) : '-', `×${v.xp}`])),
        p('A trait modifies a monster on top of its kind. It multiplies max HP, armor, and resist, and shifts speed by a percentage.'),
        table(['Trait', 'Max HP', 'Armor', 'Resist', 'Speed', 'XP'], Object.entries(F.traits).map(([k, v]) => [esc(k), `×${v.hp}`, `×${v.armor}`, `×${v.resist}`, v.speed ? `${v.speed > 0 ? '+' : ''}${v.speed}%` : '-', `×${v.xp}`])),
        p('Each monster uses its archetype attack (strike, shot, or curse) plus its own abilities. The monster maker previews the HP, armor, resist, and speed for any rank, archetype, kind, and traits.'),
      ] },
      { id: 'daily', title: 'Daily quests and penalty', body: [
        p(`The daily cycle resets at ${esc(String(resetHour).padStart(2, '0'))}:00 local time. Default daily: <b>${esc(R.dailyTemplate.title)}</b>.`),
        ul(R.dailyTemplate.objectives.map(o => `${esc(o.label)}: ${esc(o.target)}`)),
        p(esc(dailyRewardsLine(R))),
        ul(['If the cycle changes with dailies unfinished, the System issues <b>one</b> penalty (even after several missed days) and the streak resets to 0.',
          `The Penalty Zone quest ("Survive for 4 hours") must be completed to clear the penalty. While penalized: −${R.penaltyCheck} to all checks.`]),
      ] },
      { id: 'rest', title: 'Fatigue and rests', body: [
        ul([`Fatigue runs from 0 to your fatigue capacity. At ${R.fatigue.penaltyAt}%, you take −${R.fatigue.penalty} to all checks. At ${R.fatigue.disAt}%, you have disadvantage on checks. At ${R.fatigue.collapseAt}%, you collapse and become Exhausted, unable to act until you rest or clear a gate.`,
          ...restLines(R).map(l => esc(l)),
          esc(deathLine(R))]),
      ] },
      { id: 'conditions', title: 'Statuses', body: [
        table(['Status', 'Effect', 'Mechanics'], Object.keys(R.conditions).map(k => [esc(tr(k).label), esc(tr(k).desc), esc(describeStatus(tr(k), null, R, k).join('; ') || '-')])),
        p('Numbers that scale by rank use the rank of whoever applied the status.'),
        '<h3>Hiding</h3>' + ul(stealthLines(R).map(esc)),
      ] },
      { id: 'combat', title: 'Fight turn order', body: [
        ul([`Turn order uses <b>speed</b> instead of fixed table rounds. One round is the time a speed-100 fighter needs for one standard action. At speed 200 you act twice per round, and at speed ${F.speedMin} you act once every ${fmtX(100 / F.speedMin)} rounds.`,
          `Speed = ${F.speedBase} + Agility's capped share (up to ${F.speedCap}), slowed by the weight you carry, between ${F.speedMin} and ${F.speedMax}.`,
          `Actions take time. A quick action takes ${F.cost.quick}% of a standard action, and a heavy action takes ${F.cost.heavy}%. Your next turn comes after that delay.`,
          'On your turn you can move once, up to your Stride, and then take one action. The action ends your turn.',
          'Walking before an action delays your next turn a little.',
          `A dash is your action. It moves you in a straight line up to your full Move, less any tiles you already walked this turn, and costs ${F.dashFatigue} fatigue.`,
          'You can end your turn after moving without acting. Your next turn then comes sooner.',
          'Everyone starts a fight by rolling a d20 plus their Instinct opening bonus. The highest total acts first.',
          `Strikes, shots, and blasts can be dodged. The target rolls a d20 plus Reaction against your Accuracy to avoid the hit. Curses cannot be dodged, so the target rolls Will and resists on ${F.resistDc} or higher.`,
          'Timed statuses tick in fight time. Their per-round effects apply at the start of the affected target\'s turn based on elapsed time, and the status ends once its rounds run out.']),
      ] },
      ...(R.fight.mythic.scripts ? [{ id: 'mythic', title: 'How a mythic fights', body: mythicLines(R).map(l => p(esc(l))) }] : []),
      { id: 'skills', title: 'Skills and abilities', body: [
        ul([`<b>Active</b> skills are abilities of five kinds: a strike (reach ${F.abilityKinds.strike.range} tile), a shot (range ${F.abilityKinds.shot.range}), a blast (a radius at range ${F.abilityKinds.blast.range}), a curse (range ${F.abilityKinds.curse.range}) and a support (range ${F.abilityKinds.support.range}, on an ally or the user).`,
          'Each ability has a fatigue and mana cost, a speed, and a formula for damage, healing, or shields. Cooldowns are measured in rounds.',
          `<b>Lifesteal</b> from items and perks heals you for that percentage of damage your abilities deal, with no cap (150% heals 1.5 times the damage dealt). Effects that reduce healing also reduce lifesteal. <b>Ability haste</b> divides cooldowns by 1 + (haste / 100). At 100 haste, cooldowns are halved, and at 200 haste they are one-third as long. Cooldowns never drop to zero.`,
          '<b>Passive</b> skills grant their bonus permanently.', 'Skill levels run from 1 to 10. Level 10 shows MAX. Raise skill levels from the Skills panel.']),
      ] },
      { id: 'shadows', title: 'Shadows', body: [
        ul(shadowLines(R).map(esc)),
      ] },
      { id: 'gates', title: 'Gates', body: [
        table(['Type', 'Notes'], [['Normal', 'A standard dungeon. You may leave at any time.'],
          ['Red', `No exit until the boss dies. DCs inside +${R.gateSpawn.redDcBonus}. Time inside runs ×10.`], ['Double', 'A hidden second dungeon. The GM reveals it.'],
          ['Break', 'A gate that is not cleared by its break day. Its monsters break out into the world.']]),
        p(esc(gateBreakLine(R))),
        ...gatePayLines(R).map(l => p(esc(l))),
        ...soloLines(R).map(l => p(esc(l))),
      ] },
      { id: 'loot', title: 'Loot and rarity', body: [
        table(['Rarity', 'Price', 'Sells for'], saleRows(R).map(r => [`<span style="color:${esc(R.rarities[r.rar].color)}">${esc(r.rar)}</span>`, fmt(r.price), fmt(r.sell)])),
        p(`Prices are in gold. ${esc(saleLine(R))} Gear slots (${WEAR_LIMIT} worn at once): ${SLOTS.map(s => esc(SLOT_LABELS[s])).join(', ')}.`),
        p(esc(borrowLine(R))),
        p(`Clearing a gate awards gold plus one weighted item roll, and a boss adds one extra item roll. Gold is rolled once per clear and split using the Gates rules, so each hunter in a party of ${esc(R.gateParty)} gets the full rolled amount.`),
        table(['Rank', 'Gold', 'Item odds'], lootRows),
      ] },
      { id: 'crystal', title: 'Mana crystal', body: [
        ...crystalLines(R).map(l => p(esc(l))),
        table(['Rank', 'World pool', `Normal (of ${R.gateParty})`, `Red / Double (of ${R.gateParty})`, 'Personal (solo)'],
          crystalRows(R).map(r => [esc(r.rank), fmt(r.pool), fmt(r.normal), fmt(r.special), fmt(r.personal)])),
      ] },
      { id: 'guilds', title: 'Guilds', body: (() => {
        const activeH = store.active();
        const own = activeH && activeH.guild ? activeH.guild : null;
        const ownBlock = own
          ? [
              p(`<b>Your guild:</b> ${esc(guildSheetLine(activeH, R))}. Table perks (GM-run): ${esc(GUILD_TABLE_PERKS[own.archetype].summary)}`),
              `<h3>${esc(guildDisplayName(own))} rates (gold cut by rank and crystal share)</h3>` + table(['Standing', ...RANKS, 'Crystal'],
                guildStandingRows(own.archetype, R).map(row => [esc(row.label), ...RANKS.map(rk => esc(row.goldCuts[rk])), esc(row.crystalShare)])),
            ]
          : [p(`<b>Your guild:</b> ${esc(guildSheetLine(activeH || { rank: 'E', guild: null }, R))}.`)];
        const summary = `<div class="rr-tw"><table><thead><tr><th scope="col">Guild</th><th scope="col">Core C cut</th><th scope="col">Crystal (R / C / A)</th><th scope="col">GM-run table perks</th></tr></thead><tbody>${
          guildSummaryRows(R).map(row => `<tr class="rr"><th scope="row">${esc(row.name)}</th><td class="n">${esc(row.coreCGoldCut)}</td><td class="n">${esc(row.crystalShares)}</td><td class="w">${esc(row.tablePerks)}</td></tr>`).join('')
        }</tbody></table></div>`;
        return [
          ...guildLines(R).map(l => p(esc(l))),
          ...ownBlock,
          '<h3>Guild archetypes (Core C gold cut, crystal share, and GM-run perks)</h3>' + summary,
        ];
      })() },
      ...(app.isGM() ? [{ id: 'gm', title: 'GM cheat-sheet', body: [
        ul([`<b>Setting a DC:</b> use the rank table. E-rank uses Easy ${rt.E.dc[0]}, Standard ${rt.E.dc[1]}, and Hard ${rt.E.dc[2]}. Scale up for the party's rank.`,
          '<b>Monster stats on the fly:</b> tap Generate in the Bestiary to build a monster from a rank, archetype, and kind. The monster maker previews its HP, armor, resist, and speed.',
          `<b>Awarding XP:</b> use the monster XP column for each defeated monster. In a fight outside a gate, each hunter gets the full amount. In a fight inside a gate, hunters split the gate's XP (see Gates). A hunter levels up at ${esc(R.xpPerLevel)} × level.`,
          `<b>Random gate:</b> rank odds ${RANKS.map(r => `${esc(r)} ${pct(R.gateSpawn.rank, r)}%`).join(', ')}. Type odds: ${Object.keys(R.gateSpawn.type).map(k => `${esc(k)} ${pct(R.gateSpawn.type, k)}%`).join(', ')}.`,
          'Roll from the Dice tab or the Dice button. Every roll is logged with who rolled it.',
          'To switch this phone to GM mode, open More and tap Switch to GM. GM mode has XP grants, free stat edits, and gate and fight tools. In a room, the GM is the person who created it.',
          'The GM can change any number on this page in House rules, and updates appear here right away.']),
      ] }] : []),
    ];
  }

  const link = l => `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.text)}</a>`;
  const creditHtml = () =>
    `${iconCreditLine().replace(ICON_CREDIT.site.text, link(ICON_CREDIT.site)).replace(ICON_CREDIT.licence.text, link(ICON_CREDIT.licence))} ${spriteCreditLine().replace(SPRITE_CREDIT.gpl.text, link(SPRITE_CREDIT.gpl)).replace(SPRITE_CREDIT.cc.text, link(SPRITE_CREDIT.cc)).replace(SPRITE_CREDIT.credits.text, link(SPRITE_CREDIT.credits))}`;
  const render = (prefix = 'rr-', ch = ruleChangesOf(current())) => {
    const gm = app.isGM();
    return sections().map(s => {
      const secChanges = ch.bySection[s.id] || [];
      const mod = secChanges.length > 0;
      const editBtn = gm && houseRulesTargetForSection(s.id)
        ? `<button type="button" class="quiet rr-edit" data-rr-edit="${esc(s.id)}" aria-label="Edit ${esc(s.title)} house rules">${esc(HOUSE_RULES_WORDS.editLink)}</button>`
        : '';
      const note = mod
        ? `<p class="rr-chg-note rr" data-rr-sec-changes><b>${esc(RULE_CHANGE_WORDS.sectionLead(secChanges.length))}</b> ${secChanges.map(c => `${esc(c.label)}: ${esc(c.current)} (${esc(RULE_CHANGE_WORDS.defaultTag(c.shipped))})`).join(' · ')}</p>`
        : '';
      return `<details class="win rr-sec ui-fold" id="${prefix}${s.id}" data-sec="${esc(s.title)}"${mod ? ' data-rr-mod="1"' : ''}><summary class="rr-sum"><span class="rr-sec-t">${esc(s.title)}</span>${mod ? `<span class="rr-mark" data-rr-mark>${esc(RULE_CHANGE_WORDS.badge)}</span>` : ''}${editBtn}</summary><div class="rr-sec-body">${note}${s.body.join('')}<div class="rr-sec-foot"><button type="button" class="quiet rr-top" data-rr-top>Back to top</button></div></div></details>`;
    }).join('');
  };

  /** Opens a Rules section `<details>` fold; optionally scrolls it into view without shifting the page behind the desk drawer. */
  function openSection(sec, { scroll = false } = {}) {
    if (!(sec instanceof HTMLDetailsElement)) return;
    sec.open = true;
    if (!scroll) return;
    const drBody = sec.closest('.dr-body');
    if (drBody) {
      const top = sec.getBoundingClientRect().top - drBody.getBoundingClientRect().top + drBody.scrollTop - 8;
      drBody.scrollTop = Math.max(0, top);
    } else {
      sec.scrollIntoView({ block: 'start' });
    }
  }

  function applyFilter(root) {
    const q = root.querySelector('[data-rr-q]').value.trim();
    const ts = tokens(q);
    const only = Boolean(root.querySelector('[data-rr-only]')?.checked);
    const filtering = Boolean(ts.length || only);
    const wasFiltered = root.dataset.rrFiltered === '1';
    if (filtering && !wasFiltered) {
      root.querySelectorAll('.rr-sec').forEach(sec => {
        if (sec instanceof HTMLDetailsElement) sec.dataset.rrWasOpen = sec.open ? '1' : '0';
      });
      root.dataset.rrFiltered = '1';
    }
    let shown = 0;
    root.querySelectorAll('.rr-sec').forEach(sec => {
      const rows = sec.querySelectorAll('.rr');
      if (only && sec.dataset.rrMod !== '1') { sec.hidden = true; return; }
      if (!ts.length) {
        sec.hidden = false;
        rows.forEach(r => { r.hidden = false; });
        sec.querySelectorAll('.rr-tw').forEach(t => { t.hidden = false; });
        if (only) openSection(sec);
        shown++;
        return;
      }
      const headHit = matches(ts, sec.dataset.sec || '');
      let hit = 0;
      rows.forEach(r => { const m = headHit || matches(ts, r.textContent || ''); r.hidden = !m; if (m) hit++; });
      sec.querySelectorAll('.rr-tw').forEach(t => { t.hidden = !t.querySelector('tr.rr:not([hidden])'); });
      sec.hidden = !headHit && !hit;
      if (!sec.hidden) { openSection(sec); shown++; }
    });
    if (!filtering && wasFiltered) {
      root.querySelectorAll('.rr-sec').forEach(sec => {
        if (sec instanceof HTMLDetailsElement) {
          sec.open = sec.dataset.rrWasOpen === '1';
          delete sec.dataset.rrWasOpen;
        }
      });
      delete root.dataset.rrFiltered;
    }
    const toc = root.querySelector('[data-rr-toc]');
    if (toc) {
      toc.querySelectorAll('a').forEach(a => {
        const sec = root.querySelector(a.getAttribute('data-to'));
        a.hidden = !sec || sec.hidden;
      });
      toc.scrollLeft = 0;
    }
    const noneBox = root.querySelector('[data-rr-none]');
    noneBox.hidden = shown > 0;
    const noneP = noneBox.querySelector('.rr-none');
    if (noneP) noneP.textContent = only ? (q ? RULE_CHANGE_WORDS.noChangedMatch : RULE_CHANGE_WORDS.noChangedSections) : 'No rules match that search.';
    root.querySelector('[data-rr-count]').textContent = q ? `${shown} section${shown === 1 ? '' : 's'} match` : only ? `${shown} changed section${shown === 1 ? '' : 's'}` : '';
  }

  function mountRules(el, compact) {
    el.innerHTML = `<section class="win"><span class="cb"></span><h2 class="rr-head"><span>Rules</span><button type="button" class="quiet rr-hr-btn" data-rr-hr hidden>${esc(HOUSE_RULES_WORDS.sectionTitle)}</button></h2>
      <div class="rr-search">${ui.field('Search the rules', '<input type="text" data-rr-q maxlength="60" placeholder="e.g. fatigue, DC, shadow" autocomplete="off">')}<span class="empty" data-rr-count aria-live="polite"></span></div>
      <div class="rr-changed" data-rr-changed hidden></div>
      <nav class="rr-toc" aria-label="Rules sections" data-rr-toc></nav></section>
      <div data-rr-body></div>
      <section class="win" data-rr-none hidden><span class="cb"></span><p class="rr-none">No rules match that search.</p></section>
      ${compact ? '' : `<p class="rr-credit" data-rr-credit>${creditHtml()}</p>`}`;
    el.querySelector('[data-rr-hr]')?.addEventListener('click', () => {
      if (!app.isGM()) return;
      if (app.drawer.active() === 'rules') app.drawer.close(false);
      app.api.houseRules.open();
    });
    const qInput = el.querySelector('[data-rr-q]');
    qInput.addEventListener('input', () => applyFilter(el));
    qInput.addEventListener('keydown', e => {
      if (e.key === 'Escape' && qInput.value) {
        e.preventDefault();
        e.stopPropagation();
        qInput.value = '';
        applyFilter(el);
      }
    });
    el.querySelector('[data-rr-changed]').addEventListener('change', e => {
      if (e.target && e.target.matches('[data-rr-only]')) applyFilter(el);
    });
    el.querySelector('[data-rr-toc]').addEventListener('click', e => {
      const a = e.target.closest('a'); if (!a) return; e.preventDefault();
      const t = el.querySelector(a.getAttribute('data-to'));
      if (t) openSection(t, { scroll: true });
    });
    el.querySelector('[data-rr-body]').addEventListener('click', e => {
      if (e.target.closest('[data-rr-ks]')) { app.go('keystones'); return; }
      if (e.target.closest('[data-rr-top]')) {
        const drBody = el.closest('.dr-body');
        if (drBody) drBody.scrollTop = 0;
        else window.scrollTo({ top: 0 });
        return;
      }
      const ed = e.target.closest('[data-rr-edit]');
      if (ed && app.isGM()) {
        e.preventDefault();
        e.stopPropagation();
        if (app.drawer.active() === 'rules') app.drawer.close(false);
        app.api.houseRules.open(/** @type {import('../core/rule-sheet.ts').RuleSectionId} */ (ed.dataset.rrEdit));
      }
    });
  }

  function updateRules(el, compact) {
    const hrBtn = el.querySelector('[data-rr-hr]');
    if (hrBtn) hrBtn.hidden = !app.isGM();
    const h = store.active();
    const sig = JSON.stringify(rules()) + '|' + store.get().settings.dailyResetHour + '|' + app.isGM() + '|' + (h ? `${h.rank}:${JSON.stringify(h.guild)}` : '');
    const body = el.querySelector('[data-rr-body]');
    if (body.dataset.sig === sig) return; body.dataset.sig = sig;
    const prefix = compact ? 'rrd-' : 'rr-';
    const wasFiltered = el.dataset.rrFiltered === '1';
    const openIds = new Set();
    body.querySelectorAll('.rr-sec').forEach(sec => {
      if (!(sec instanceof HTMLDetailsElement)) return;
      if (wasFiltered ? sec.dataset.rrWasOpen === '1' : sec.open) openIds.add(sec.id);
    });
    const ch = ruleChangesOf(current());
    const chgBox = el.querySelector('[data-rr-changed]');
    if (ch.count === 0) {
      chgBox.hidden = true;
      chgBox.innerHTML = '';
    } else {
      const hasSectionChanges = Object.keys(ch.bySection).length > 0;
      const wasOnly = hasSectionChanges && Boolean(chgBox.querySelector('[data-rr-only]')?.checked);
      const wasOpen = Boolean(chgBox.querySelector('.rr-chg-fold')?.hasAttribute('open'));
      const items = ch.changes
        .map(c => `<li><b>${esc(c.label)}</b>: ${esc(c.current)} <span class="rr-chg-def">(${esc(RULE_CHANGE_WORDS.defaultTag(c.shipped))})</span></li>`)
        .join('');
      chgBox.hidden = false;
      chgBox.innerHTML = `<div class="rr-chg-bar">
        <span class="rr-chg-count" data-rr-changed-count>${esc(RULE_CHANGE_WORDS.rulesPageCount(ch.count))}</span>
        ${hasSectionChanges ? `<label class="rr-chg-only"><input type="checkbox" data-rr-only${wasOnly ? ' checked' : ''}><span>${esc(RULE_CHANGE_WORDS.onlyChanged)}</span></label>` : ''}
      </div>
      <details class="ui-fold rr-chg-fold"${wasOpen ? ' open' : ''}><summary>${esc(RULE_CHANGE_WORDS.viewChanges(ch.count))}</summary>
        <ul class="rr-chg-list">${items}</ul>
      </details>`;
    }
    body.innerHTML = render(prefix, ch);
    if (openIds.size) {
      body.querySelectorAll('.rr-sec').forEach(sec => {
        if (openIds.has(sec.id)) openSection(sec);
      });
    }
    delete el.dataset.rrFiltered;
    el.querySelector('[data-rr-toc]').innerHTML = sections().map(s => {
      const n = (ch.bySection[s.id] || []).length;
      const mod = n > 0;
      return `<a href="#/rules" data-to="#${prefix}${esc(s.id)}"${mod ? ` data-rr-mod="1" aria-label="${esc(RULE_CHANGE_WORDS.sectionAria(s.title, n))}"` : ''}>${esc(s.title)}${mod ? `<span class="rr-toc-n" aria-hidden="true">${n}</span>` : ''}</a>`;
    }).join('');
    applyFilter(el);
  }

  function openPart(secId) {
    if (!secId) return;
    const el = document.getElementById('view-rules');
    if (!el) return;
    const q = el.querySelector('[data-rr-q]');
    if (q instanceof HTMLInputElement && q.value) q.value = '';
    const only = el.querySelector('[data-rr-only]');
    if (only instanceof HTMLInputElement && only.checked) only.checked = false;
    applyFilter(el);
    openSection(el.querySelector(`#rr-${secId}`), { scroll: true });
  }

  app.drawer.register('rules', {
    mount: el => mountRules(el, true),
    update: el => updateRules(el, true),
    focus: el => { el.querySelector('[data-rr-q]')?.focus({ preventScroll: true }); },
  });

  app.registerView({
    id: 'rules', label: 'Rules', icon: '§', order: 80, openPart,
    mount: el => mountRules(el, false),
    update: el => updateRules(el, false),
  });

  app.find.provide({
    id: 'rules',
    who: 'both',
    rows: () => sections().filter(s => s.id !== 'cheat').map(s => ({
      label: s.title,
      who: s.id === 'gm' ? 'gm' : 'both',
      meta: 'Rule',
      group: 'Rules',
      icon: placeIcon('rules'),
      keywords: [s.id, 'rule', 'rules'],
      open: () => app.open('rules', { part: s.id }),
    })),
  });
}
