// Fast unit round-trip suite for every maker and editor with a pure projection or core edit step, plus regression
// guards for past data-loss bugs: 7e222b1e (feat maker dropped show.at === 'feat'), 4e6be3c8 (story maker dropped
// chapter quest onFail), and 9e57d384 (reward editor dropped title active and band).
import { describe, expect, test } from 'bun:test';
import { RULES, saveRuleNumbers, writeTable } from '../src/core/rules.ts';
import { mapFromForm, mapToForm } from '../src/core/registry/maps.ts';
import { guildFromForm, guildStep, guildToForm } from '../src/core/hunter/guild.ts';
import { rewardForm, rewardOfForm } from '../src/core/reward-rows.ts';
import { parseBundle, parseRewards, parseWords, REWARD_BOUNDS, saveBundle } from '../src/core/rewards.ts';
import { afterChoices, parseFeat } from '../src/core/hunter/feats.ts';
import { BUILT_IN_FEATS } from '../src/core/registry/feats.ts';
import { parseStory } from '../src/core/story/story.ts';
import { storyProblem } from '../src/core/draft.ts';
import { editQuest } from '../src/core/hunter/quests.ts';
import { parseGate } from '../src/core/gates/gate.ts';
import { blueprintFromGate, cloneGateTemplate, parseGateBlueprint } from '../src/core/gates/templates.ts';
import { editGate } from '../src/core/gates/world.ts';
import { gatePreset, payGatePreset, stripPresetState } from '../src/core/gates/preset.ts';
import { giveTitle, writeTitle } from '../src/core/hunter/record.ts';
import { withBadge } from '../src/core/hunter/identity.ts';
import { newHunter } from '../src/core/hunter/hunter.ts';
import { parseOverrides } from '../src/core/overrides.ts';
import { newSave } from '../src/core/save.ts';
import { isRefused } from '../src/core/save-step.ts';
import { dev } from './fixtures/ids.ts';
import { UNIT_MAKER_IDS } from './fixtures/maker-registry.ts';
import type { UnitMakerId } from './fixtures/maker-registry.ts';
import { BUILT_IN_ITEM_IDS, parseItem } from '../src/core/registry/items.ts';
import { builtInDefData, itemDefDataOf } from '../src/core/registry/item-book.ts';
import { saveEntry, saveItemDef } from '../src/core/library.ts';
import { saveId } from '../src/core/ids.ts';
import { GM_CATALOG_ID, OTHER_CATALOG_ID, customId, stampSeq } from './fixtures/items.ts';
import { parseSkill } from '../src/core/registry/skills.ts';
import { parseFormula } from '../src/core/formula.ts';
import { statusKey } from '../src/core/combat/effect-ops.ts';
import { tiles } from '../src/core/combat/space.ts';
import { parseLandOp, parseStatusDef } from '../src/core/combat/fight-parse.ts';
import { rekeyed, statusDef as walkStatusDef } from '../src/core/status-refs.ts';
import { wornWorth } from '../src/core/registry/worth.ts';
import { mergePack, packOf, parsePack } from '../src/core/pack.ts';
import {
  WORST_BUNDLE,
  WORST_FEAT_AFTER,
  WORST_FEAT_COUNT,
  WORST_GUILD,
  WORST_IDENTITY,
  WORST_ITEM_KEY,
  WORST_ITEM_TYPED_WEAPON,
  WORST_MAP,
  WORST_MONSTER_BOSS,
  WORST_MONSTER_MYTHIC,
  WORST_NPC,
  WORST_OVERRIDES,
  WORST_QUEST_GM,
  WORST_QUEST_SELF,
  WORST_REWARDS,
  WORST_ROLL_TABLES,
  WORST_SKILL_DISPEL_HELPFUL,
  WORST_SKILL_GRIEVOUS,
  WORST_SKILL_TRUE,
  WORST_SKILL_ZONE_ERASE,
  WORST_STORY,
  worstGate,
  worstPreset,
} from './fixtures/maker-fixtures.ts';

const STAMP = { at: '2029-05-10T12:00:00.000Z', cap: 200 };
const saveWithHunter = () => {
  const h = newHunter(RULES);
  return { ...newSave(dev('d-rt')), hunters: [h], activeId: h.id };
};

/** Every unit-covered registry id maps to its worst-case round-trip assertion below. */
const UNIT_CASES: Record<UnitMakerId, () => void> = {
  rewards() {
    // Regression guard for 9e57d384: title active, band, key, replaces, worn, and every reward part survive unchanged.
    const form = rewardForm(WORST_REWARDS);
    const back = parseRewards(rewardOfForm(form, RULES));
    expect(back).toEqual(WORST_REWARDS);
    expect(back?.title?.active).toEqual(WORST_REWARDS.title?.active);
    expect(back?.title?.band).toBe('A');
  },

  bundle() {
    const rw = parseRewards(rewardOfForm(rewardForm(WORST_BUNDLE.rewards), RULES))!;
    const words = parseWords(WORST_BUNDLE.window);
    const saved = saveBundle({ rewards: [WORST_BUNDLE] }, WORST_BUNDLE.id, WORST_BUNDLE.name, rw, 50, words);
    expect(isRefused(saved)).toBe(false);
    if (!isRefused(saved)) {
      const after = saved.rewards.find(b => b.id === WORST_BUNDLE.id);
      expect(after).toEqual(WORST_BUNDLE);
      const { id: _id, ...tpl } = WORST_BUNDLE;
      expect(parseBundle(after)).toEqual(tpl);
    }
  },

  map() {
    const form = mapToForm(WORST_MAP);
    const back = mapFromForm(form, WORST_MAP.id, RULES);
    expect(back).toEqual(WORST_MAP);
  },

  feat() {
    // Regression guard for 7e222b1e: show.at === 'feat' keeps its prerequisite key in afterChoices and parseFeat.
    const libFeats = { 'silent-sovereign': WORST_FEAT_AFTER, 'gate-runner': WORST_FEAT_COUNT };
    const afterKey = WORST_FEAT_AFTER.show.at === 'feat' ? WORST_FEAT_AFTER.show.key : null;
    const choices = afterChoices(BUILT_IN_FEATS, libFeats, 'silent-sovereign', afterKey);
    expect(choices.some(([k]) => k === afterKey)).toBe(true);
    const formRaw = {
      name: WORST_FEAT_AFTER.name,
      window: WORST_FEAT_AFTER.window,
      desc: WORST_FEAT_AFTER.desc,
      rule: WORST_FEAT_AFTER.rule,
      show: WORST_FEAT_AFTER.show,
      rewards: parseRewards(rewardOfForm(rewardForm(WORST_FEAT_AFTER.rewards), RULES))!,
      ...(WORST_FEAT_AFTER.off ? { off: true } : {}),
    };
    expect(parseFeat(formRaw)).toEqual(WORST_FEAT_AFTER);
    expect(parseFeat(WORST_FEAT_COUNT)).toEqual(WORST_FEAT_COUNT);
  },

  story() {
    // Regression guard for 4e6be3c8: chapter quest onFail, counted objectives, dueHours, and rewards round-trip whole.
    const { id: _id, ...tpl } = WORST_STORY;
    expect(storyProblem(tpl)).toBeNull();
    const back = parseStory(tpl);
    expect(back).toEqual(tpl);
    expect(back?.chapters[0]?.quest?.onFail).toEqual(WORST_STORY.chapters[0]?.quest?.onFail);
  },

  quest() {
    const h0 = { ...newHunter(RULES), quests: [WORST_QUEST_GM, WORST_QUEST_SELF] };
    const gmEdited = editQuest(h0, WORST_QUEST_GM.id, {
      kind: WORST_QUEST_GM.kind,
      title: WORST_QUEST_GM.title,
      desc: WORST_QUEST_GM.desc,
      objectives: WORST_QUEST_GM.objectives,
      rewards: parseRewards(rewardOfForm(rewardForm(WORST_QUEST_GM.rewards), RULES, true))!,
      onFail: parseRewards(rewardOfForm(rewardForm(WORST_QUEST_GM.onFail), RULES, false))!,
      dueAt: WORST_QUEST_GM.dueAt,
      penaltyText: WORST_QUEST_GM.penaltyText,
    }, 'gm');
    expect(isRefused(gmEdited)).toBe(false);
    if (!isRefused(gmEdited)) {
      expect(gmEdited.quests.find(q => q.id === WORST_QUEST_GM.id)).toEqual(WORST_QUEST_GM);
    }

    const playerEdited = editQuest(h0, WORST_QUEST_SELF.id, {
      kind: WORST_QUEST_SELF.kind,
      title: WORST_QUEST_SELF.title,
      desc: WORST_QUEST_SELF.desc,
      objectives: WORST_QUEST_SELF.objectives,
      rewards: WORST_QUEST_SELF.rewards,
      onFail: WORST_QUEST_SELF.onFail,
      dueAt: WORST_QUEST_SELF.dueAt,
      penaltyText: WORST_QUEST_SELF.penaltyText,
    }, 'player');
    expect(isRefused(playerEdited)).toBe(false);
    if (!isRefused(playerEdited)) {
      expect(playerEdited.quests.find(q => q.id === WORST_QUEST_SELF.id)).toEqual(WORST_QUEST_SELF);
    }
  },

  gate() {
    const base = saveWithHunter();
    const h = base.hunters[0]!;
    const gate = worstGate(h.id);
    expect(gate.npcs).toHaveLength(2);
    const save = {
      ...base,
      monsters: [WORST_MONSTER_MYTHIC, WORST_MONSTER_BOSS],
      library: { ...base.library, maps: [WORST_MAP], npcs: [WORST_NPC] },
      gates: [{ ...gate, npcs: [] }],
    };
    const edit = {
      name: gate.name,
      rank: gate.rank,
      type: gate.type,
      breakDay: gate.breakDay,
      monsters: [...gate.monsters],
      bossId: gate.bossId,
      notes: gate.notes,
      mapId: gate.mapId,
      status: gate.status,
      solo: gate.solo,
      difficultyEvents: [],
    };
    // Prove editGate actually writes edit.npcs (starting from npcs: []), preserves on omit, clears on [], and parseGate round-trips it.
    const written = editGate(save, gate.id, { ...edit, npcs: [...gate.npcs] }, STAMP, RULES);
    expect(isRefused(written)).toBe(false);
    if (!isRefused(written)) {
      expect(written.gates[0]).toEqual(gate);
      expect(parseGate(JSON.parse(JSON.stringify(written.gates[0])))).toEqual(gate);
      const kept = editGate(written, gate.id, edit, STAMP, RULES);
      expect(isRefused(kept)).toBe(false);
      if (!isRefused(kept)) expect(kept.gates[0]!.npcs).toEqual(gate.npcs);
      const cleared = editGate(written, gate.id, { ...edit, npcs: [] }, STAMP, RULES);
      expect(isRefused(cleared)).toBe(false);
      if (!isRefused(cleared)) expect(cleared.gates[0]!.npcs).toEqual([]);
    }
  },

  preset() {
    const base = saveWithHunter();
    const h = base.hunters[0]!;
    const preset = worstPreset(h.id);
    expect(preset.at).toBe('edited');
    if (preset.at !== 'edited') return;
    const gate = worstGate(h.id);
    const save = { ...base, gates: [gate] };
    const afterXp = gatePreset(save, gate.id, { type: 'setXp', xp: preset.xp });
    expect(isRefused(afterXp)).toBe(false);
    if (!isRefused(afterXp)) {
      const afterGold = gatePreset(afterXp, gate.id, { type: 'setGold', gold: preset.gold });
      expect(isRefused(afterGold)).toBe(false);
      if (!isRefused(afterGold)) {
        const afterCrystal = gatePreset(afterGold, gate.id, { type: 'setCrystal', crystal: preset.crystal });
        expect(isRefused(afterCrystal)).toBe(false);
        if (!isRefused(afterCrystal)) {
          expect(afterCrystal.gates[0]?.preset).toEqual(preset);
        }
      }
    }
  },

  title() {
    const longDesc = 'T'.repeat(REWARD_BOUNDS.titleDesc + 50);
    const tSpec = WORST_REWARDS.title!;
    const h0 = giveTitle(newHunter(RULES), { ...tSpec, desc: longDesc }, 't-rt-1', RULES.titles);
    const saved = h0.titles.find(t => t.id === 't-rt-1')!;
    expect(saved.desc.length).toBe(REWARD_BOUNDS.titleDesc);
    const h1 = writeTitle(h0, saved.id, { name: saved.name, desc: saved.desc, bonus: saved.bonus });
    expect(isRefused(h1)).toBe(false);
    if (!isRefused(h1)) {
      expect(h1.titles.find(t => t.id === 't-rt-1')).toEqual(saved);
    }
  },

  guild() {
    const form = guildToForm(WORST_GUILD);
    expect(form.goldCut).toBe('12.34');
    expect(form.crystalShare).toBe('37.65');
    const back = guildFromForm(form, RULES);
    expect(back).toEqual({ ok: true, guild: WORST_GUILD });
    expect(guildFromForm(guildToForm(null), RULES)).toEqual({ ok: true, guild: null });

    const base = saveWithHunter();
    const h = base.hunters[0]!;
    const set1 = guildStep(base, h.id, WORST_GUILD, STAMP, RULES);
    expect(isRefused(set1)).toBe(false);
    if (!isRefused(set1)) {
      const set2 = guildStep(set1.save, h.id, back.ok ? back.guild : null, STAMP, RULES);
      expect(isRefused(set2)).toBe(false);
      if (!isRefused(set2)) {
        expect(set2.changed).toBe(false);
        expect(set2.hunter.guild).toEqual(WORST_GUILD);
      }
    }
  },

  identity() {
    const h0 = withBadge(newHunter(RULES), WORST_IDENTITY.emblem, WORST_IDENTITY.color);
    expect(h0.emblem).toBe(WORST_IDENTITY.emblem);
    expect(h0.color).toBe(WORST_IDENTITY.color);
    expect(withBadge(h0, h0.emblem, h0.color)).toEqual(h0);
  },

  'rules-overrides'() {
    const baseOv = saveRuleNumbers({ gmTables: { urgent: [...WORST_ROLL_TABLES.urgent] } }, WORST_OVERRIDES);
    const { gmTables: _drop, ...shown } = baseOv;
    const text = JSON.stringify(shown, null, 2);
    const parsed = parseOverrides(JSON.parse(text));
    expect(parsed.refused).toEqual([]);
    const after = saveRuleNumbers(baseOv, parsed.overrides);
    expect(after).toEqual(baseOv);
  },

  'roll-tables'() {
    const ov0 = writeTable(
      writeTable(WORST_OVERRIDES, 'urgent', '', [...WORST_ROLL_TABLES.urgent]),
      'encounter',
      'B',
      [...WORST_ROLL_TABLES.encounterB],
    );
    const linesOf = (s: string) => s.split('\n').map(x => x.trim()).filter(Boolean).slice(0, 200).map(x => x.slice(0, 300));
    const ov1 = writeTable(ov0, 'urgent', '', linesOf(WORST_ROLL_TABLES.urgent.join('\n')));
    const ov2 = writeTable(ov1, 'encounter', 'B', linesOf(WORST_ROLL_TABLES.encounterB.join('\n')));
    expect(ov2).toEqual(ov0);
  },

  'item-def'() {
    // every built-in saved untouched in the item maker (its form is what parseItem reads back) leaves no library entry
    for (const id of BUILT_IN_ITEM_IDS) {
      const shipped = builtInDefData(id, RULES)!, form = parseItem(JSON.parse(JSON.stringify({ ...shipped, qty: 1 })))!;
      const saved = saveItemDef(newSave(dev('d-maker')), id, itemDefDataOf(form), RULES);
      expect(isRefused(saved) ? saved : saved.library.items, id).toEqual({});
    }
    // a custom def saved, opened and saved again is the def it was
    const cid = customId('roundtrip'), def = itemDefDataOf(parseItem({ name: 'Round Trip', rar: 'rare', type: 'armor', slot: 'chest', kit: 'heavy', desc: 'x' })!);
    const once = saveItemDef(newSave(dev('d-maker')), cid, def, RULES);
    if (isRefused(once)) throw new Error(once.why);
    const twice = saveItemDef(once, cid, itemDefDataOf(parseItem(JSON.parse(JSON.stringify({ ...once.library.items[cid], qty: 1 })))!), RULES);
    expect(isRefused(twice) ? twice : twice.library.items).toEqual(once.library.items);
  },

  'typed-weapon'() {
    const { id: _id, ...tpl } = WORST_ITEM_TYPED_WEAPON;
    const back = parseItem(JSON.parse(JSON.stringify(tpl)));
    expect(back).toEqual(tpl);
    expect(back?.damageType).toBe('true');
  },

  'gate-key'() {
    const { id: _id, ...tpl } = WORST_ITEM_KEY;
    const back = parseItem(JSON.parse(JSON.stringify(tpl)));
    expect(back).toEqual(tpl);
    expect(back?.key).toEqual({ rank: 'C' });
    expect(back).not.toHaveProperty('tell');
  },

  'true-ability'() {
    const { id: _id, ...tpl } = WORST_SKILL_TRUE;
    const back = parseSkill(JSON.parse(JSON.stringify(tpl)));
    expect(back).toEqual(tpl);
    expect(back?.type === 'active' && back.ability?.effect?.type).toBe('true');
  },

  'grievous-cut'() {
    const { id: _id, ...tpl } = WORST_SKILL_GRIEVOUS;
    const back = parseSkill(JSON.parse(JSON.stringify(tpl)));
    expect(back).toEqual(tpl);
    const op = back?.type === 'active' ? back.ability?.ops[0] : null;
    expect(op?.op === 'applyStatus' ? op.def.ops : null).toEqual([{ op: 'share', on: 'healed', pct: -25 }]);
  },

  'dispel-helpful'() {
    const { id: _id, ...tpl } = WORST_SKILL_DISPEL_HELPFUL;
    const back = parseSkill(JSON.parse(JSON.stringify(tpl)));
    expect(back).toEqual(tpl);
    const ops = back?.type === 'active' ? back.ability?.ops : null;
    expect(ops).toEqual([
      { op: 'dispel', which: 'first', kind: 'helpful' },
      { op: 'dispel', which: 'all' },
    ]);
    expect(ops?.[1] && 'kind' in ops[1]).toBe(false);
  },

  'zone-erase'() {
    const { id: _id, ...tpl } = WORST_SKILL_ZONE_ERASE;
    const back = parseSkill(JSON.parse(JSON.stringify(tpl)));
    expect(back).toEqual(tpl);
    expect(back?.type === 'active' ? back.ability?.zoneAct : null).toEqual({ act: 'erase', name: 'Mire', by: 2 });
  },

  'stacks-by'() {
    const f = (text: string) => { const p = parseFormula(text, RULES); if (!p.ok) throw new Error(p.error); return p.formula; };
    const wrath = parseStatusDef({
      label: 'Wrath',
      desc: 'Banked mitigation stacks.',
      ops: [],
      stack: { cap: 20, leave: { kind: 'never' }, keep: 'fight', threshold: null },
    }, RULES)!;
    const raw = {
      label: 'Bastion Hull',
      desc: 'Banks Wrath from blocked and lost damage, and reflects blocked physical hits.',
      ops: [],
      triggers: [
        {
          on: 'struck',
          tag: null,
          to: 'self',
          limit: { kind: 'round' },
          ops: [
            { op: 'applyStatus', key: statusKey('wrath'), def: wrath, duration: null, stacksBy: f('(blocked + 0.5 * lost) / (0.025 * hpmax)') },
            { op: 'refund', pct: 25 },
          ],
        },
        {
          on: 'struck',
          tag: null,
          to: 'other',
          limit: { kind: 'round' },
          ops: [
            { op: 'damage', type: 'physical', amount: f('0.25 * blocked'), when: 'use' },
            { op: 'reform', hpShare: 0.5, mana: 15 },
          ],
        },
      ],
    };
    const parsed = parseStatusDef(raw, RULES)!;
    expect(parseStatusDef(JSON.parse(JSON.stringify(parsed)), RULES)).toEqual(parsed);
    const op = parsed.triggers?.[0]?.ops[0];
    expect(op?.op === 'applyStatus' ? op.stacksBy : undefined).toEqual(f('(blocked + 0.5 * lost) / (0.025 * hpmax)'));
    expect(parsed.triggers?.[0]?.ops[1]).toEqual({ op: 'refund', pct: 25 });
    expect(parsed.triggers?.[1]?.ops[1]).toEqual({ op: 'reform', hpShare: 0.5, mana: 15 });
    const plain = parseLandOp({ op: 'applyStatus', key: statusKey('wrath'), def: wrath, duration: null }, RULES)!;
    expect('stacksBy' in plain).toBe(false);
    expect(parseLandOp({ op: 'refund', pct: 25 }, RULES)).toEqual({ op: 'refund', pct: 25 });
    expect(parseLandOp({ op: 'reform', hpShare: 0.5, mana: 15 }, RULES)).toEqual({ op: 'reform', hpShare: 0.5, mana: 15 });
  },

  overhealed() {
    const f = (text: string) => { const p = parseFormula(text, RULES); if (!p.ok) throw new Error(p.error); return p.formula; };
    const raw = {
      label: 'Solar Overflow',
      desc: 'Converts excess healing into solar fire on the healthiest foe in range.',
      ops: [],
      stack: { cap: 3, leave: { kind: 'event', event: 'overhealed' }, keep: 'fight', threshold: null },
      triggers: [
        {
          on: 'overhealed',
          to: { kind: 'most', of: 'hp', radius: tiles(6), on: 'foes' },
          limit: { kind: 'round' },
          ops: [{ op: 'damage', type: 'arcane', amount: f('0.75 * over'), when: 'use' }],
        },
      ],
    };
    const parsed = parseStatusDef(raw, RULES)!;
    expect(parsed).toEqual(raw as typeof parsed);
    expect(parseStatusDef(JSON.parse(JSON.stringify(parsed)), RULES)).toEqual(parsed);
    expect(rekeyed(walkStatusDef, parsed, new Map())).toEqual(parsed);
    const worth = wornWorth(parsed, RULES);
    expect(worth.worth).toBe(0);
    expect(worth.unweighed).toContain('count');
  },

  npc() {
    const base = newSave(dev('d-npc-src'));
    const src = { ...base, library: { ...base.library, npcs: [WORST_NPC] } };
    const doc = packOf(src, STAMP.at, 'npcs', WORST_NPC.id);
    const read = parsePack(JSON.parse(JSON.stringify(doc)));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    const merged = mergePack(newSave(dev('d-npc-dst')), read.pack, 'add', stampSeq('rt'));
    expect(merged.save.library.npcs).toHaveLength(1);
    const got = merged.save.library.npcs[0]!;
    expect(got.name).toBe('Captain Sera Vance');
    expect(got.rank).toBe('B');
    expect(got.archetype).toBe('skirmisher');
    expect(got.tier).toBe('elite');
    expect(got.tweak).toEqual({ hp: 1.15, dealt: 0.95, stats: { agi: 6, ins: 4 }, traits: ['fast', 'warded'] });
    expect(got.defaultSide).toBe('foe');
    expect(got.skill).toBe(4);
    expect(got.abilities.map(a => [String(a.id), a.name, a.kind])).toEqual([
      ['ab-npc-1', 'Silver Bolt', 'shot'],
      ['ab-npc-2', 'Field Mend', 'support'],
    ]);
    expect(got.statuses).toEqual([
      { key: 'hasted', rounds: 2 },
      { key: 'burning', rounds: null, stacks: 3 },
    ]);
    expect(got.icon).toBe('bow');
    expect(got.notes).toBe('Stays behind the front line and prioritizes healing injured rookies.');
    expect(got).toEqual({ ...WORST_NPC, id: got.id });
  },

  'gate-blueprint'() {
    const h = newHunter(RULES);
    const live = worstGate(h.id);
    // Mark the live gate cleared with paid preset, fought history, xpPaid, bossFell, and hunter assignment to prove state stripping.
    const withPaid = payGatePreset({ ...newSave(dev('d-gb')), hunters: [h], gates: [live] }, live.id, STAMP.at);
    expect(isRefused(withPaid)).toBe(false);
    if (isRefused(withPaid)) return;
    const paidGate = { ...withPaid.gates[0]!, status: 'cleared' as const, clearedDay: 5, xpPaid: 900, bossFell: true, classOffer: true };
    const bpData = blueprintFromGate(paidGate);
    expect(bpData).not.toBeNull();
    if (!bpData) return;
    expect(parseGateBlueprint(bpData)).toEqual(bpData);
    // Live state stripped: paid preset becomes edited with to: null, no status/fought/xpPaid/bossFell.
    expect(bpData.preset).toEqual(stripPresetState(paidGate.preset));
    expect(bpData.preset.at).toBe('edited');
    if (bpData.preset.at !== 'none') expect(bpData.preset.items.every(l => l.to === null)).toBe(true);
    expect('status' in bpData).toBe(false);
    expect('fought' in bpData).toBe(false);
    expect('xpPaid' in bpData).toBe(false);
    expect('bossFell' in bpData).toBe(false);

    const bp = { ...bpData, id: saveId('gt', 1) };
    const src = newSave(dev('d-gb-src'));
    src.library.catalogId = GM_CATALOG_ID;
    src.library.maps = [WORST_MAP];
    src.library.npcs = [WORST_NPC];
    src.monsters = [WORST_MONSTER_BOSS, WORST_MONSTER_MYTHIC];
    const savedLib = saveEntry(src.library, 'gates', bp);
    expect(isRefused(savedLib)).toBe(false);
    if (isRefused(savedLib)) return;
    src.library = savedLib;

    const doc = packOf(src, STAMP.at, 'gates', bp.id);
    const parsed = parsePack(JSON.parse(JSON.stringify(doc)));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const dst = newSave(dev('d-gb-dst'));
    dst.library.catalogId = OTHER_CATALOG_ID;
    const merged = mergePack(dst, parsed.pack, 'add', stampSeq('gb'));
    expect(merged.save.library.gates).toHaveLength(1);
    const arrived = merged.save.library.gates[0]!;
    expect(arrived.name).toBe(bp.name);
    expect(arrived.rank).toBe(bp.rank);
    expect(arrived.type).toBe(bp.type);
    expect(arrived.difficulty).toEqual(bp.difficulty);
    expect(arrived.solo).toBe(bp.solo);
    expect(arrived.notes).toBe(bp.notes);
    expect(arrived.preset).toEqual(bp.preset);

    const cloned = cloneGateTemplate(merged.save, arrived.id, STAMP, RULES);
    expect(isRefused(cloned)).toBe(false);
    if (isRefused(cloned)) return;
    expect(cloned.dropped).toEqual({ monsters: 0, boss: false, npcs: 0, map: false });
    expect(cloned.gate.status).toBe('detected');
    expect(cloned.gate.xpPaid).toBe(0);
    expect(cloned.gate.fought).toEqual([]);
    expect(cloned.gate.bossFell).toBe(false);
    expect(cloned.gate.mapId).toBe(merged.save.library.maps[0]!.id);
    expect(cloned.gate.monsters).toHaveLength(2);
    expect(cloned.gate.bossId).toBe(merged.save.monsters[1]!.id);
    expect(cloned.gate.npcs).toHaveLength(live.npcs.length);
    expect(cloned.gate.preset).toEqual(bp.preset);
  },
};

describe('maker and editor unit round-trips (all unit-registered surfaces)', () => {
  test('UNIT_CASES covers every unit-registered id in ROUNDTRIP_REGISTRY', () => {
    expect(Object.keys(UNIT_CASES).sort()).toEqual([...UNIT_MAKER_IDS].sort());
  });

  for (const id of UNIT_MAKER_IDS) {
    test(`${id}: worst-case saved value round-trips unchanged`, () => {
      UNIT_CASES[id]();
    });
  }
});
