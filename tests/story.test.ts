// A story as content (src/core/story/story.ts): its one reader, its bounds, its size against the room's body, its words.
import { describe, expect, test } from 'bun:test';
import { CHAPTERS_MAX, CHAPTER_MAX, STORY_BOUNDS, chapterBody, chapterLanded, chapterSize, chapterWindow, whoseLine, parseChapterQuest, parseStory, storyLines, storyMeta } from '../src/core/story/story.ts';
import type { Chapter, StoryTemplate } from '../src/core/story/story.ts';
import { REWARD_BOUNDS, WORDS_BOUNDS, grantLines, newRewards } from '../src/core/rewards.ts';
import { RULES, clearOf, priceBaseOf } from '../src/core/rules.ts';
import type { Rules } from '../src/core/rules.ts';
import { statusKey } from '../src/core/combat/effect-ops.ts';
import { EXAMPLE_STORIES } from '../src/core/registry/stories.ts';
import { EMPTY_SEAT_KEY, EMPTY_SEAT_NAME, emptySeatStory, exampleStories } from '../src/core/empty-seat.ts';
import { resolveGrant } from '../src/core/registry/item-book.ts';
import { capDisplayLevel } from '../src/core/hunter/progress.ts';
import { debtPayoffClears, raiseOwes } from '../src/core/hunter/revive-standing.ts';
import { clearGoldEach } from '../src/core/gates/pay.ts';
import { missingRequired, runStep, storyMove, storyRefusalWords } from '../src/core/story/run.ts';
import type { MoveCtx } from '../src/core/story/run.ts';
import { claimUniqueClass, holderOf, uniqueJobBlock } from '../src/core/hunter/class-holders.ts';
import { uniqueJobRefusalText } from '../src/core/hunter/grant.ts';
import { DEFAULT_OFFER_POOL, EPIC_OFFER_POOL, MYTHIC_OFFER_POOL, openClassOffer, pickClassFromOffer } from '../src/core/hunter/class-offer.ts';
import { chooseMode } from '../src/core/role.ts';
import { freshSave, newHunter } from '../src/core/save.ts';
import type { Hunter, ParseEnv, Save } from '../src/core/save.ts';
import { isRefused } from '../src/core/save-step.ts';
import type { Refused } from '../src/core/save-step.ts';
import { dayKey } from '../src/core/day.ts';
import type { HunterRef, SheetKey } from '../src/core/ids.ts';
import { dev, hid, room, srid, stid } from './fixtures/ids.ts';

const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const many = <T>(n: number, make: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => make(i));
const BIG = 'x'.repeat(100_000);
const OFFER: Chapter = {
  name: 'The offer', words: { title: 'THE DEEP HAS NOTICED YOU', line: 'A voice offers strength for a debt.' },
  rewards: { ...newRewards(), title: { name: 'Owed to the Deep', desc: 'Strong, and owing.', bonus: { str: 4, pre: -2 } } }, quest: null,
  note: 'Ask whether the hunter takes the offer.',
};
const ASK: Chapter = {
  name: '', words: { title: 'THE DEEP ASKS FOR A GATE', line: '' }, rewards: { ...newRewards(), points: -1, statuses: [{ key: statusKey('hasted'), rounds: 3 }] },
  quest: { kind: 'urgent', title: 'Clear a gate for the Deep', desc: 'Any gate of your rank.', objectives: [{ label: 'Gate cleared', target: 1, progress: 0 }],
    rewards: { ...newRewards(), gold: 100 }, onFail: newRewards(), dueHours: 48, penaltyText: 'The Deep collects.' },
  note: '',
};
/** A story that uses every field, as a GM would write one. */
const DEEP: StoryTemplate = { name: 'The deep keeps accounts', when: 'When a hunter is close to death and alone.', for: 'hunters', chapters: [OFFER, ASK] };
const read = (fields: Record<string, unknown>) => parseStory({ ...copy(DEEP), ...fields });
const chapter = (fields: Record<string, unknown>) => read({ chapters: [{ ...copy(OFFER), ...fields }] })!.chapters[0]!;
const quest = (fields: Record<string, unknown>) => parseChapterQuest({ ...copy(ASK.quest), ...fields });

describe('a story read back', () => {
  test('a story with every field comes through as it was written, its costs kept', () => {
    expect(parseStory(copy(DEEP))).toEqual(DEEP);
  });

  test('a story read twice is the same as read once', () => {
    const once = read({ name: BIG, chapters: many(40, () => ({ ...copy(ASK), note: BIG })) })!;
    expect(parseStory(copy(once))).toEqual(once);
  });

  test('every key a story does not have is dropped, and no prototype changes', () => {
    const r = parseStory(JSON.parse(`{"__proto__": {"polluted": 1}, "name": "Odd", "stray": 1, "chapters": [{"words": {"title": "Hi"}, "secret": 2}]}`))!;
    expect(r).toEqual({ name: 'Odd', when: '', for: 'table', chapters: [{ name: '', words: { title: 'HI', line: '' }, rewards: newRewards(), quest: null, note: '' }] });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('what is refused and what takes its default', () => {
  test('a value that is not an object, a story with no name and a story with no chapter are refused', () => {
    for (const v of [null, 'story', 5, [DEEP]]) expect(parseStory(v)).toBeNull();
    expect(read({ name: '   ' })).toBeNull();
    expect(read({ chapters: [] })).toBeNull();
    expect(read({ chapters: 'x' })).toBeNull();
  });

  test('a chapter without a window title is dropped; a story whose every chapter lacks one is refused', () => {
    expect(read({ chapters: [{ ...copy(OFFER), words: { title: '  ', line: 'No title' } }, copy(ASK), 'junk', { name: 'No words' }] })!.chapters).toEqual([ASK]);
    expect(read({ chapters: [{ name: 'No words' }, { words: { line: 'Only a line' } }] })).toBeNull();
  });

  test('a field of the wrong type takes its default: no "when", the whole table, no reward, no quest, no note, no name', () => {
    const r = read({ when: 7, for: 'everyone', chapters: [{ name: 3, words: { title: 'T', line: 9 }, rewards: 'lots', quest: 'go', note: {} }] })!;
    expect(r).toEqual({ name: DEEP.name, when: '', for: 'table', chapters: [{ name: '', words: { title: 'T', line: '' }, rewards: newRewards(), quest: null, note: '' }] });
  });

  test('a window title is in the System\'s voice: upper case', () => {
    expect(chapter({ words: { title: 'the deep is patient', line: 'Nothing is asked.' } }).words).toEqual({ title: 'THE DEEP IS PATIENT', line: 'Nothing is asked.' });
  });

  test('a chapter\'s quest without a title is no quest, and the chapter keeps its words and reward', () => {
    const c = chapter({ quest: { ...copy(ASK.quest), title: ' ' } });
    expect([c.quest, c.words, c.rewards]).toEqual([null, OFFER.words, OFFER.rewards]);
  });

  test('a quest kind the GM may not issue (a penalty, or none) is a side quest', () => {
    expect([quest({ kind: 'penalty' })!.kind, quest({ kind: 7 })!.kind, quest({ kind: 'main' })!.kind]).toEqual(['side', 'side', 'main']);
  });

  test('a quest written ahead starts with no progress on any objective, and an objective without a label is dropped', () => {
    expect(quest({ objectives: [{ label: 'Gate cleared', target: 3, progress: 2 }, { label: '', target: 1 }, 'x'] })!.objectives).toEqual([{ label: 'Gate cleared', target: 3, progress: 0 }]);
  });

  test('a due time is hours above 0, a fraction kept; 0, a negative or no number is none', () => {
    expect([1.5, 48, 0, -3, '12', null, Number.NaN].map(h => quest({ dueHours: h })!.dueHours)).toEqual([1.5, 48, null, null, null, null, null]);
  });
});

describe('the bounds', () => {
  test('a story\'s name is 60, its "when" line 200; a chapter\'s name 60, its window title 60 and line 200, its note 1200', () => {
    const r = read({ name: BIG, when: BIG, chapters: [{ name: BIG, words: { title: BIG, line: BIG }, note: BIG }] })!, c = r.chapters[0]!;
    expect([r.name.length, r.when.length, c.name.length, c.words.title.length, c.words.line.length, c.note.length]).toEqual([60, 200, 60, 60, 200, 1200]);
  });

  test('a required chapter keeps its GM-only flag through parseStory and adds no bytes to chapterSize', () => {
    const req = chapter({ required: true });
    expect(req.required).toBe(true);
    expect(chapterSize(req)).toBe(chapterSize(OFFER));
    expect('required' in chapter({ required: false })).toBe(false);
    expect('required' in chapter({ required: 'yes' })).toBe(false);
  });

  test(`at most ${CHAPTERS_MAX} chapters: the first that read are kept`, () => {
    const r = read({ chapters: [{ name: 'dropped' }, ...many(40, i => ({ name: `C${i}`, words: { title: `T${i}` } }))] })!;
    expect([r.chapters.length, r.chapters[0]!.name, r.chapters[15]!.name]).toEqual([16, 'C0', 'C15']);
  });

  test('a chapter\'s quest: its title 120, description 500, penalty text 300, at most 10 objectives, at most 999 hours', () => {
    const q = quest({ title: BIG, desc: BIG, penaltyText: BIG, objectives: many(30, i => ({ label: `O${i}`, target: 1 })), dueHours: 5000 })!;
    expect([q.title.length, q.desc.length, q.penaltyText.length, q.objectives.length, q.objectives[9]!.label, q.dueHours]).toEqual([120, 500, 300, 10, 'O9', 999]);
  });

  test('a chapter\'s reward and its quest\'s reward keep the bounds of every reward', () => {
    const c = chapter({ rewards: { xp: -1e12, items: many(30, i => ({ kind: 'adhoc', qty: 1, item: { name: `P${i}`, type: 'misc' } })) }, quest: { ...copy(ASK.quest), rewards: { points: 5000 } } });
    expect([c.rewards.xp, c.rewards.items.length, c.quest!.rewards.points]).toEqual([-1e9, 20, 999]);
  });
});

describe('a chapter\'s size against the room\'s body', () => {
  const sized = (line: string) => chapterSize({ words: { title: 'T', line }, rewards: newRewards(), quest: null });

  test('a chapter of plain letters is as many bytes as its JSON has characters', () => {
    const c = { words: { title: 'T', line: 'abc' }, rewards: newRewards(), quest: null };
    expect(chapterSize(c)).toBe(JSON.stringify({ words: c.words, rewards: c.rewards, quest: c.quest }).length);
  });

  test('a letter outside plain English counts its UTF-8 bytes: é two, 日 three, an emoji four', () => {
    const base = sized('e');
    expect([sized('é') - base, sized('日') - base, sized('😀') - base]).toEqual([1, 2, 3]);
  });

  test('the name and the note stay on the GM\'s phone and are not counted', () => {
    const named: Chapter = { ...OFFER, name: BIG, note: BIG };
    expect(chapterSize(named)).toBe(chapterSize(OFFER));
  });

  test(`the limit leaves 16 KiB of the server's 64 KiB body for the message's wrapper: ${CHAPTER_MAX} bytes`, () => {
    expect(CHAPTER_MAX).toBe(65_536 - 16 * 1024);
  });
});

describe('a story in words', () => {
  test('a chapter\'s window: its title, its line, what the reward gave, then the quest it issues', () => {
    expect(chapterWindow(ASK.words, grantLines(RULES, ASK.rewards), ASK.quest)).toEqual({
      tag: '! Story', title: 'THE DEEP ASKS FOR A GATE', body: '', lines: ['Loses 1 ability point', 'Status: Hasted (3 rounds)', 'Quest: Clear a gate for the Deep'],
    });
    expect(chapterWindow(OFFER.words, [], null)).toEqual({ tag: '! Story', title: OFFER.words.title, body: OFFER.words.line, lines: [] });
  });

  test('the maker\'s preview: a line a chapter with its number, name, window title, reward and quest', () => {
    expect(storyLines(DEEP, RULES)).toEqual([
      'Chapter 1, The offer: THE DEEP HAS NOTICED YOU. Title: Owed to the Deep.',
      'Chapter 2: THE DEEP ASKS FOR A GATE. Loses 1 ability point. Status: Hasted (3 rounds). Quest: Clear a gate for the Deep.',
    ]);
  });

  test('the Workshop\'s line says how many chapters and who the story is for', () => {
    expect([storyMeta(DEEP), storyMeta({ chapters: [OFFER], for: 'table' })]).toEqual(['2 chapters · for chosen hunters', '1 chapter · for the table']);
  });

  test('a title that ends in its own question or exclamation mark takes no full stop after it', () => {
    expect(storyLines({ chapters: [{ ...OFFER, name: '', words: { title: 'WHAT DO YOU OWE?', line: '' }, rewards: newRewards() }] }, RULES)).toEqual(['Chapter 1: WHAT DO YOU OWE?']);
  });
});

describe('whose window it is', () => {
  test('on a phone of several hunters a chapter\'s line names its hunter first; on a phone of one it is as written', () => {
    const two = [{ id: 'h1', name: 'Brakk' }, { id: 'h2', name: 'Mira' }];
    expect([whoseLine('You lost a run.', two, 'h2'), whoseLine('', two, 'h1'), whoseLine('You lost a run.', [two[0]!], 'h1')]).toEqual(['Mira: You lost a run.', 'Brakk', 'You lost a run.']);
  });
});

describe('the stories to copy (src/core/registry/stories.ts)', () => {
  test('there are three, each with a key of its own', () => {
    expect(EXAMPLE_STORIES.map(e => e.key)).toEqual(['wager', 'spared', 'empty-throne']);
  });

  for (const { key, story } of EXAMPLE_STORIES) {
    test(`${story.name} comes back whole through the one reader`, () => {
      expect(parseStory(copy(story))).toEqual(story);
    });

    test(`${story.name}: every chapter can be sent to a player's phone`, () => {
      for (const c of story.chapters) expect(chapterSize(c)).toBeLessThan(CHAPTER_MAX);
    });

    test(`${story.name}: no line has an em dash, an exclamation mark or a semicolon (${key})`, () => {
      const lines = [story.name, story.when, ...story.chapters.flatMap(c => [c.name, c.words.title, c.words.line, c.note, ...(c.quest ? [c.quest.title, c.quest.desc, ...c.quest.objectives.map(o => o.label)] : []),
        ...(c.rewards.title ? [c.rewards.title.name, c.rewards.title.desc] : []), ...c.rewards.boons.flatMap(b => [b.name, b.text])])];
      for (const l of lines) expect(l).not.toMatch(/[—!;]/);
    });
  }

  test('each runs on today\'s game: a cost, a branch as two chapters, a quest, a boon and a title', () => {
    const [wager, spared] = EXAMPLE_STORIES.map(e => e.story);
    expect(wager!.chapters.map(c => c.rewards.points)).toEqual([0, -1, 5, 0]);
    expect(storyLines(spared!, RULES)).toEqual([
      'Chapter 1, Let go: IT WILL REMEMBER YOUR FACE.',
      'Chapter 2, Rumor: SOMETHING YOU SPARED HAS BEEN SEEN. Quest: Find it.',
      'Chapter 3, The meeting: IT IS HERE.',
      'Chapter 4, An ally: IT CHOSE YOUR SIDE. Boon: A Monster\'s Favor.',
      'Chapter 5, A second mercy: YOU LET IT GO TWICE. Title: The Spared One\'s Shadow.',
    ]);
  });

  test('exampleStories(RULES) holds four keys with empty-seat last and every story passes parseStory', () => {
    const all = exampleStories(RULES);
    expect(all.map(e => e.key)).toEqual(['wager', 'spared', 'empty-throne', EMPTY_SEAT_KEY]);
    for (const { key, story } of all) {
      expect(parseStory(copy(story)), key).toEqual(story);
      for (const c of story.chapters) expect(chapterSize(c), `${key}:${c.name}`).toBeLessThan(CHAPTER_MAX);
      const lines = [story.name, story.when, ...story.chapters.flatMap(c => [c.name, c.words.title, c.words.line, c.note, ...(c.quest ? [c.quest.title, c.quest.desc, ...c.quest.objectives.map(o => o.label)] : []),
        ...(c.rewards.title ? [c.rewards.title.name, c.rewards.title.desc] : []), ...c.rewards.boons.flatMap(b => [b.name, b.text])])];
      for (const l of lines) expect(l, key).not.toMatch(/[—!;]/);
    }
  });
});

describe('The Empty Seat (src/core/empty-seat.ts)', () => {
  test('passes parseStory and STORY_BOUNDS, warns not to start alongside The Ledger, and carries its 5 chapters and rewards', () => {
    const template = emptySeatStory(RULES);
    expect(template.name).toBe(EMPTY_SEAT_NAME);
    expect(template.for).toBe('table');
    expect(template.when).toContain('in place of The Ledger (Mission 1)');
    expect(template.when).toContain('Head Usher gate in Gates');
    expect(template.when).toContain('Do not start both in one campaign.');
    expect(template.chapters[1]!.note).toContain('Goblin Chief (Empty Seat)');
    expect(template.chapters[4]!.note).toContain('Offer classes in GM -> Classes');
    expect(template.chapters).toHaveLength(5);
    expect(template.name.length).toBeLessThanOrEqual(STORY_BOUNDS.name);
    expect(template.when.length).toBeLessThanOrEqual(STORY_BOUNDS.when);
    for (const c of template.chapters) {
      expect(c.name.length).toBeGreaterThan(0);
      expect(c.name.length).toBeLessThanOrEqual(STORY_BOUNDS.chapterName);
      expect(c.words.title.length).toBeGreaterThan(0);
      expect(c.words.title.length).toBeLessThanOrEqual(WORDS_BOUNDS.title);
      expect(c.words.title).toBe(c.words.title.toUpperCase());
      expect(c.words.line.length).toBeGreaterThan(0);
      expect(c.words.line.length).toBeLessThanOrEqual(WORDS_BOUNDS.line);
      expect(c.note.length).toBeGreaterThan(0);
      expect(c.note.length).toBeLessThanOrEqual(STORY_BOUNDS.note);
      expect(chapterSize(c)).toBeLessThanOrEqual(CHAPTER_MAX);
      if (c.quest) {
        expect(c.quest.title.length).toBeLessThanOrEqual(STORY_BOUNDS.questTitle);
        expect(c.quest.desc.length).toBeLessThanOrEqual(STORY_BOUNDS.questDesc);
        expect(c.quest.objectives.length).toBeLessThanOrEqual(STORY_BOUNDS.objectives);
      }
      if (c.rewards.title) {
        expect(c.rewards.title.name.length).toBeLessThanOrEqual(REWARD_BOUNDS.title);
        expect(c.rewards.title.desc.length).toBeLessThanOrEqual(REWARD_BOUNDS.titleDesc);
      }
    }
    expect(parseStory(copy(template))).toEqual(template);

    expect(template.chapters[0]!.rewards.items).toHaveLength(1);
    expect(resolveGrant(template.chapters[0]!.rewards.items[0]!, RULES)).toMatchObject({ name: 'Health Potion (E)', qty: 2, rankCap: true });
    expect(template.chapters[0]!.quest?.title).toBe("Thursday's Gate");
    expect(template.chapters[0]!.quest?.rewards.xp).toBe(50);
    expect(template.chapters[1]!.quest?.title).toBe('Tidewall Cannery Gate');
    expect(template.chapters[1]!.quest?.rewards).toMatchObject({ xp: 100, points: 1 });
    expect(template.chapters[4]!.rewards.title).toMatchObject({ name: 'Guest', bonus: { dis: 1 } });
  });

  test('Pim\'s Beat 1 card is required, bridges from awakening to the Bureau seat, and stays pinned to RULES for wages, poverty, revive ladder, and level cap', () => {
    const story = { ...emptySeatStory(RULES), id: stid('st1') };
    const beat1 = story.chapters[0]!;
    expect(beat1.required).toBe(true);
    expect(beat1.note).toContain('Required (do not skip).');

    const ref: HunterRef = { kind: 'local', hunterId: hid('h1') };
    const at = '2026-11-12T12:00:00.000Z';
    const started = runStep(null, { type: 'turnOn', id: srid('sr1'), story: story.id, who: { at: 'table' }, to: [ref], at, session: 1 }, story);
    expect(isRefused(started)).toBe(false);
    if (!isRefused(started)) {
      expect(started.run.state).toEqual({ at: 'running', chapter: 0 });
      expect(started.fx).toEqual({ type: 'deliver', chapter: 0, to: [ref] });
      expect(missingRequired(started.run, story, 1)).toBeNull();
    }
    const withoutBeat1 = { id: srid('sr1'), story: story.id, name: story.name, who: { at: 'table' as const }, state: { at: 'running' as const, chapter: 0 }, opens: 1, opened: [] };
    expect(missingRequired(withoutBeat1, story, 1)).toBe(0);
    expect(runStep(withoutBeat1, { type: 'open', chapter: 1, seen: 1, to: [ref], at, session: 1 }, story)).toEqual({ ok: false, why: 'required' });

    expect(beat1.note).toContain('three-day fever');
    expect(beat1.note).toContain("San Francisco's Bureau hall");
    expect(beat1.note).toContain('public board');

    const eCap = capDisplayLevel('E', RULES)!;
    const eGold = clearGoldEach(RULES, 'E', RULES.gateParty);
    const eMid = Math.round(clearOf(RULES, 'E'));
    const eBase = priceBaseOf(RULES, 'E');
    const laborerDay = Math.round(eBase * 0.12);
    const entryFee = Math.round(eBase * 0.1);
    const eDebt = raiseOwes('debt', 'E', RULES);
    const eClears = debtPayoffClears(eDebt, 'E', RULES)!;
    const eCrystal = Math.round(RULES.revivePrices * eBase);

    expect(beat1.words.line).toContain(`Cap: ${eCap}.`);
    expect(beat1.quest?.desc).toContain(`${entryFee}-gold entry fee`);
    expect(beat1.quest?.desc).toContain(`${eGold.low} to ${eGold.high} gold`);
    expect(beat1.quest?.desc).toContain(`${laborerDay} gold a day`);
    expect(beat1.note).toContain(`a laborer earns ${laborerDay} gold a day`);
    expect(beat1.note).toContain(`${eGold.low} to ${eGold.high} gold per hunter (average ${eMid})`);
    expect(beat1.note).toContain('most stay poor');
    expect(beat1.note).toContain('first return within an hour is free');
    expect(beat1.note).toContain(`${eDebt.toLocaleString('en-US')} gold in debt (about ${eClears} E-rank clears to pay off)`);
    expect(beat1.note).toContain(`${eCrystal.toLocaleString('en-US')}-gold Resurrection Crystal`);
    expect(beat1.note).toContain('None of it works on anyone who never awakened.');
    expect(beat1.note).toContain(`stops at level ${eCap} (Cap: ${eCap})`);

    const custom: Rules = {
      ...RULES,
      rankLevels: { ...RULES.rankLevels, D: 13 },
      priceBase: { ...RULES.priceBase, E: 200 },
      loot: { ...RULES.loot, E: { ...RULES.loot.E, gold: [300, 700] } },
      reviveDebtPrices: { ...RULES.reviveDebtPrices, E: 6 },
      revivePrices: 15,
    };
    const customStory = exampleStories(custom).find(e => e.key === EMPTY_SEAT_KEY)!.story;
    const customBeat1 = customStory.chapters[0]!;
    expect(parseStory(copy(customStory))).toEqual(customStory);
    expect(customBeat1.words.line).toContain('Cap: 12.');
    expect(customBeat1.quest?.desc).toContain('20-gold entry fee');
    expect(customBeat1.quest?.desc).toContain('300 to 700 gold');
    expect(customBeat1.quest?.desc).toContain('24 gold a day');
    expect(customBeat1.note).toContain('a laborer earns 24 gold a day');
    expect(customBeat1.note).toContain('300 to 700 gold per hunter (average 500)');
    expect(customBeat1.note).toContain('1,200 gold in debt (about 5 E-rank clears to pay off)');
    expect(customBeat1.note).toContain('3,000-gold Resurrection Crystal');
    expect(customBeat1.note).toContain('stops at level 12 (Cap: 12)');
  });
});

describe('a chapter given to a hunter (chapterLanded)', () => {
  const AT = '2026-11-19T10:00:00.000Z', DAY = { at: AT, today: dayKey(new Date(AT), 0), R: RULES };
  const ENV: ParseEnv = { now: new Date(AT), newDeviceToken: () => 'test-device-token-0123456789abcd', newDeviceId: () => dev('d-gm') };
  const H1 = hid('h1');
  const ok = <T>(r: T | Refused): T => { if (isRefused(r)) throw new Error(`refused: ${r.why}`); return r as T; };
  /** Brakk with 2 ability points to spend. */
  const brakk = (): Hunter => ({ ...newHunter(RULES), id: H1, name: 'Brakk', bonusPoints: newHunter(RULES).bonusPoints + 2 });
  const saveOf = (h: Hunter): Save => ({ ...freshSave(ENV, { onboarded: true }), hunters: [h] });

  test('its reward, its quest from the GM due 48 hours after it opens, and its fact, in one step; the window says what reached the sheet and the quest', () => {
    const before = saveOf(brakk()), g = ok(chapterLanded(before, H1, chapterBody(ASK, AT), { ...DAY, vitals: 'sheet' }));
    const h = g.save.hunters[0]!, h0 = before.hunters[0]!;
    expect(h.bonusPoints).toBe(h0.bonusPoints - 1);
    expect(h.conditions.map(c => [c.key, c.rounds])).toEqual([['hasted', 3]]);
    const q = h.quests.find(x => x.title === 'Clear a gate for the Deep')!;
    expect([q.kind, q.from, q.status, q.issuedAt, q.dueAt, q.desc, q.penaltyText, q.rewards.gold, q.objectives]).toEqual(
      ['urgent', 'gm', 'active', AT, '2026-11-21T10:00:00.000Z', 'Any gate of your rank.', 'The Deep collects.', 100, [{ label: 'Gate cleared', target: 1, progress: 0 }]]);
    expect(h.chronicle.inbox).toEqual([{ kind: 'chapter', title: 'THE DEEP ASKS FOR A GATE', line: '' }]);
    expect(g.save.log[0]).toMatchObject({ kind: 'quest', title: 'Quest issued', text: 'Clear a gate for the Deep' });
    expect(g.window).toEqual({ tag: '! Story', title: 'THE DEEP ASKS FOR A GATE', body: '', lines: ['Loses 1 ability point', 'Status: Hasted (3 rounds)', 'Quest: Clear a gate for the Deep'] });
  });

  test('a chapter of words alone records its fact and issues nothing; a quest without hours has no due time', () => {
    const words = ok(chapterLanded(saveOf(brakk()), H1, { words: OFFER.words, rewards: newRewards(), quest: null }, { ...DAY, vitals: 'sheet' }));
    expect([words.save.hunters[0]!.quests.length, words.lines, words.window.lines]).toEqual([saveOf(brakk()).hunters[0]!.quests.length, [], []]);
    const noHours = ok(chapterLanded(saveOf(brakk()), H1, chapterBody({ ...ASK, quest: { ...ASK.quest!, dueHours: null } }, AT), { ...DAY, vitals: 'sheet' }));
    expect(noHours.save.hunters[0]!.quests.find(x => x.title === 'Clear a gate for the Deep')!.dueAt).toBeNull();
  });

  test('a hunter a fight holds gets its statuses handed back for its row, and the sheet keeps none of them', () => {
    const g = ok(chapterLanded(saveOf(brakk()), H1, chapterBody(ASK, AT), { ...DAY, vitals: 'fight' }));
    expect(g.save.hunters[0]!.conditions).toEqual([]);
    expect(g.fight.statuses.map(s => [s.key, s.rounds])).toEqual([['hasted', 3]]);
    expect(g.window.lines, 'the window says only what reached the sheet; the row\'s statuses are told when the row takes them').toEqual(['Loses 1 ability point', 'Quest: Clear a gate for the Deep']);
  });

  test('a hunter that is not there is refused', () => {
    expect(chapterLanded(saveOf(brakk()), hid('h9'), chapterBody(ASK, AT), { ...DAY, vitals: 'sheet' })).toEqual({ ok: false, why: 'no-hunter' });
  });
});

describe('The Empty Throne and unique-class story pre-check (Wave 2 PR 4)', () => {
  const AT = '2026-11-26T12:00:00.000Z', DAY = { at: AT, today: dayKey(new Date(AT), 0), R: RULES };
  const ENV: ParseEnv = { now: new Date(AT), newDeviceToken: () => 'test-device-token-0123456789abcd', newDeviceId: () => dev('d-gm') };
  const H1 = hid('h1'), H2 = hid('h2');
  const MIRA: HunterRef = { kind: 'local', hunterId: H1 }, TEO: HunterRef = { kind: 'local', hunterId: H2 };
  const KAI_KEY = 'd-player1:h1' as SheetKey;
  const KAI: HunterRef = { kind: 'remote', remote: KAI_KEY };
  const THRONE = { ...EXAMPLE_STORIES.find(e => e.key === 'empty-throne')!.story, id: stid('st9') };
  const R1 = srid('sr9');
  const ok = <T>(r: T | Refused): T => { if (isRefused(r)) throw new Error(`refused: ${r.why}`); return r as T; };

  function gmWithThrone(): Save {
    const base = freshSave(ENV, { onboarded: true });
    const mira: Hunter = { ...newHunter(RULES), id: H1, name: 'Mira' };
    const teo: Hunter = { ...newHunter(RULES), id: H2, name: 'Teo' };
    return {
      ...base,
      settings: chooseMode(base.settings, 'gm'),
      hunters: [mira, teo],
      library: { ...base.library, stories: [THRONE] },
    };
  }
  const baseCtx = (o: Partial<MoveCtx> = {}): MoveCtx => ({ day: DAY, vitals: () => 'sheet', room: null, ...o });
  const startThrone = (s: Save, who: HunterRef = MIRA, ctx = baseCtx()) =>
    ok(storyMove(s, R1, { type: 'turnOn', id: R1, story: THRONE.id, who: { at: 'hunters', refs: [who] }, to: [who], at: AT, session: 1 }, ctx));

  test('multi-hunter: opening chapter 2 for more than one hunter is refused one-for-unique and delivers nothing', () => {
    const s1 = startThrone(gmWithThrone()).save;
    const res = storyMove(s1, R1, { type: 'open', chapter: 1, seen: 1, to: [MIRA, TEO], at: AT, session: 1 }, baseCtx());
    expect(res).toEqual({ ok: false, why: 'one-for-unique' });
    if (!isRefused(res)) return;
    expect(storyRefusalWords(res, 2)).toBe('This chapter grants a class only one hunter can hold. Pick one hunter.');
    expect(holderOf(s1, 'Necromancer')).toBeNull();
    expect(s1.storyRuns[0]!.state.chapter).toBe(0);
  });

  test('taken: opening chapter 2 when another hunter holds Necromancer is refused unique-job and delivers nothing', () => {
    const s0 = startThrone(gmWithThrone()).save;
    const claimed = ok(claimUniqueClass(s0, 'Necromancer', { kind: 'local', hunterId: H2 }, { at: AT, room: null, stamp: null, R: RULES, heldLocal: () => false, heldRemote: () => false })).save;
    const res = storyMove(claimed, R1, { type: 'open', chapter: 1, seen: 1, to: [MIRA], at: AT, session: 1 }, baseCtx());
    expect(res).toEqual({
      ok: false,
      why: 'unique-job',
      refusal: { className: 'Necromancer', why: 'class-taken', holderName: 'Teo' },
      targetName: 'Mira',
    });
    if (!isRefused(res)) return;
    expect(storyRefusalWords(res, 2)).toBe(uniqueJobRefusalText({ className: 'Necromancer', why: 'class-taken', holderName: 'Teo' }, 'Mira'));
    expect(storyRefusalWords(res, 2)).toBe('Necromancer was not granted to Mira. Teo holds it. Release or reassign it first.');
    // Nothing delivered: Mira has no King of Shadows title and run stays at chapter 1
    expect(claimed.hunters[0]!.titles.some(t => t.name === 'King of Shadows')).toBe(false);
    expect(claimed.storyRuns[0]!.opens).toBe(1);
  });

  test('held & dead: opening chapter 2 while target is in a fight (local or remote) or dead is refused unique-job and delivers nothing', () => {
    const s1 = startThrone(gmWithThrone()).save;
    // Local held in a fight
    const heldLocal = storyMove(s1, R1, { type: 'open', chapter: 1, seen: 1, to: [MIRA], at: AT, session: 1 }, baseCtx({ vitals: id => (id === H1 ? 'fight' : 'sheet') }));
    expect(heldLocal).toEqual({
      ok: false,
      why: 'unique-job',
      refusal: { className: 'Necromancer', why: 'held', holderName: null },
      targetName: 'Mira',
    });
    // Local dead
    const sDead: Save = { ...s1, hunters: s1.hunters.map(h => (h.id === H1 ? { ...h, life: { at: 'dead' as const } } : h)) };
    const deadLocal = storyMove(sDead, R1, { type: 'open', chapter: 1, seen: 1, to: [MIRA], at: AT, session: 1 }, baseCtx());
    expect(deadLocal).toEqual({
      ok: false,
      why: 'unique-job',
      refusal: { className: 'Necromancer', why: 'dead', holderName: null },
      targetName: 'Mira',
    });
    // Remote held in GM fight
    const roomCtx = (onRow: (k: SheetKey) => boolean): MoveCtx => baseCtx({
      room: { code: room('ABC234'), sheets: [{ key: KAI_KEY, data: { name: 'Kai', rank: 'B' } }], onRow, stamp: { device: 'd-gm', now: Date.parse(AT), rand: 0.2 } },
    });
    const sRem = startThrone(gmWithThrone(), KAI, roomCtx(() => false)).save;
    const heldRem = storyMove(sRem, R1, { type: 'open', chapter: 1, seen: 1, to: [KAI], at: AT, session: 1 }, roomCtx(k => k === KAI_KEY));
    expect(heldRem).toEqual({
      ok: false,
      why: 'unique-job',
      refusal: { className: 'Necromancer', why: 'held', holderName: null },
      targetName: 'Kai',
    });
  });

  test('reopen: chapter 2 grants Necromancer + King of Shadows, and reopening for the current holder delivers safely without re-claiming or duplicating title (local & remote)', () => {
    const s1 = startThrone(gmWithThrone()).save;
    const first = ok(storyMove(s1, R1, { type: 'open', chapter: 1, seen: 1, to: [MIRA], at: AT, session: 1 }, baseCtx()));
    const mira1 = first.save.hunters.find(h => h.id === H1)!;
    expect(holderOf(first.save, 'Necromancer')).toMatchObject({ kind: 'local', hunterId: H1 });
    expect(mira1.job).toBe('Necromancer');
    expect(mira1.titles.filter(t => t.name === 'King of Shadows')).toHaveLength(1);
    expect(mira1.titles.find(t => t.name === 'King of Shadows')!.bonus).toEqual({ pow: 5 });

    // Pre-check returns 'already' for the current holder
    expect(uniqueJobBlock(first.save, 'Necromancer', { kind: 'local', hunterId: H1 }, { heldLocal: () => true, heldRemote: () => false })).toBe('already');

    // Reopen chapter 2 for Mira -> delivers window without re-claiming or changing class state or duplicating title
    const reopen = ok(storyMove(first.save, R1, { type: 'open', chapter: 1, seen: 2, to: [MIRA], at: AT, session: 1 }, baseCtx()));
    const mira2 = reopen.save.hunters.find(h => h.id === H1)!;
    expect(reopen.granted[0]!.g.jobRefused).toBeNull();
    expect(reopen.save.classHolders).toEqual(first.save.classHolders);
    expect(mira2.classes).toEqual(mira1.classes);
    expect(mira2.titles.filter(t => t.name === 'King of Shadows')).toHaveLength(1);
    expect(reopen.run.opens).toBe(3);

    // Remote claim + reopen changes no classHolders and emits no class-taken refusal
    const roomCtx = (rand: number): MoveCtx => baseCtx({
      room: { code: room('ABC234'), sheets: [{ key: KAI_KEY, data: { name: 'Kai', rank: 'B' } }], onRow: () => false, stamp: { device: 'd-gm', now: Date.parse(AT), rand } },
    });
    const sr1 = startThrone(gmWithThrone(), KAI, roomCtx(0.3)).save;
    const remFirst = ok(storyMove(sr1, R1, { type: 'open', chapter: 1, seen: 1, to: [KAI], at: AT, session: 1 }, roomCtx(0.4)));
    expect(remFirst.remoteClaimed).toEqual([KAI_KEY]);
    expect(holderOf(remFirst.save, 'Necromancer')).toMatchObject({ kind: 'remote', sheetKey: KAI_KEY });
    const remReopen = ok(storyMove(remFirst.save, R1, { type: 'open', chapter: 1, seen: 2, to: [KAI], at: AT, session: 1 }, roomCtx(0.5)));
    expect(remReopen.remoteClaimed).toEqual([]);
    expect(remReopen.remoteJobRefused).toEqual([]);
    expect(remReopen.posted).toEqual([KAI_KEY]);
    expect(remReopen.save.classHolders).toEqual(remFirst.save.classHolders);
  });

  test('offer pool (t207u): Necromancer is in the derived Mythic offer pool and default offer', () => {
    expect(MYTHIC_OFFER_POOL).toContain('Necromancer');
    expect(DEFAULT_OFFER_POOL).toContain('Necromancer');
    expect((EPIC_OFFER_POOL as readonly string[]).includes('Necromancer')).toBe(false);
    const opened = openClassOffer(gmWithThrone(), { at: AT, room: null, R: RULES });
    expect(opened.offer.pool).toContain('Necromancer');
  });

  test('offer then The Empty Throne: claiming Necromancer from the offer refuses turnOn up front for another hunter, still refuses chapter 2 if claimed mid-trial, and lets the same holder run cleanly', () => {
    const holderCtx = { at: AT, room: null, stamp: null, R: RULES, heldLocal: () => false, heldRemote: () => false };

    // 1a. Teo claims Necromancer first; turning on The Empty Throne for Mira is refused up front with class-taken words and delivers nothing.
    const opened = openClassOffer(gmWithThrone(), { at: AT, room: null, R: RULES });
    const teoPicked = ok(pickClassFromOffer(opened.save, { kind: 'local', hunterId: H2 }, 'Necromancer', opened.offer.id, holderCtx));
    const refusedTurnOn = storyMove(
      teoPicked.save,
      R1,
      { type: 'turnOn', id: R1, story: THRONE.id, who: { at: 'hunters', refs: [MIRA] }, to: [MIRA], at: AT, session: 1 },
      baseCtx(),
    );
    expect(refusedTurnOn).toEqual({
      ok: false,
      why: 'unique-job',
      refusal: { className: 'Necromancer', why: 'class-taken', holderName: 'Teo' },
      targetName: 'Mira',
    });
    if (isRefused(refusedTurnOn)) {
      expect(storyRefusalWords(refusedTurnOn, 1)).toBe('Necromancer was not granted to Mira. Teo holds it. Release or reassign it first.');
    }
    expect(teoPicked.save.storyRuns).toEqual([]);
    expect(teoPicked.save.hunters.find(h => h.id === H1)!.quests.some(q => q.title === 'Win the trial alone')).toBe(false);

    // 1b. If The Empty Throne starts while Necromancer is open and Teo claims it mid-trial, chapter 2 is still refused cleanly.
    const startedOpen = startThrone(gmWithThrone(), MIRA).save;
    const openedMid = openClassOffer(startedOpen, { at: AT, room: null, R: RULES });
    const teoMid = ok(pickClassFromOffer(openedMid.save, { kind: 'local', hunterId: H2 }, 'Necromancer', openedMid.offer.id, holderCtx));
    const refusedCh2 = storyMove(teoMid.save, R1, { type: 'open', chapter: 1, seen: 1, to: [MIRA], at: AT, session: 1 }, baseCtx());
    expect(refusedCh2).toEqual({
      ok: false,
      why: 'unique-job',
      refusal: { className: 'Necromancer', why: 'class-taken', holderName: 'Teo' },
      targetName: 'Mira',
    });
    expect(holderOf(teoMid.save, 'Necromancer')).toEqual(teoMid.holder);
    expect(Object.hasOwn(teoMid.save.hunters.find(h => h.id === H1)!.classes, 'Necromancer')).toBe(false);

    // 2. Mira claims Necromancer from the offer, then starts and opens chapter 2 for herself: skips re-claiming, keeps grantId, delivers King of Shadows, no duplicate holder.
    const openedSame = openClassOffer(gmWithThrone(), { at: AT, room: null, R: RULES });
    const miraPicked = ok(pickClassFromOffer(openedSame.save, { kind: 'local', hunterId: H1 }, 'Necromancer', openedSame.offer.id, holderCtx));
    const sSame = startThrone(miraPicked.save, MIRA).save;
    const delivered = ok(storyMove(sSame, R1, { type: 'open', chapter: 1, seen: 1, to: [MIRA], at: AT, session: 1 }, baseCtx()));
    expect(delivered.granted[0]!.g.jobRefused).toBeNull();
    expect(delivered.save.classHolders).toEqual(miraPicked.save.classHolders);
    expect(holderOf(delivered.save, 'Necromancer')).toEqual(miraPicked.holder);
    const miraAfter = delivered.save.hunters.find(h => h.id === H1)!;
    expect(miraAfter.classes.Necromancer?.grantId).toBe(miraPicked.holder.grantId);
    expect(miraAfter.titles.filter(t => t.name === 'King of Shadows')).toHaveLength(1);
    expect(delivered.save.hunters.filter(h => Object.hasOwn(h.classes, 'Necromancer')).map(h => h.id)).toEqual([H1]);

    // 3. Remote player Kai claims Necromancer from the offer, then opens chapter 2 for Kai: skips re-claiming with zero class-taken refusal.
    const roomCode = room('ABC234');
    const roomCtx = (rand: number): MoveCtx => baseCtx({
      room: { code: roomCode, sheets: [{ key: KAI_KEY, data: { name: 'Kai', rank: 'B' } }], onRow: () => false, stamp: { device: dev('d-gm'), now: Date.parse(AT), rand } },
    });
    const openedRem = openClassOffer(gmWithThrone(), { at: AT, room: roomCode, R: RULES });
    const kaiPicked = ok(pickClassFromOffer(
      openedRem.save,
      { kind: 'remote', sheetKey: KAI_KEY, name: 'Kai' },
      'Necromancer',
      openedRem.offer.id,
      { at: AT, room: roomCode, stamp: { device: dev('d-gm'), now: Date.parse(AT), rand: 0.2 }, R: RULES, heldLocal: () => false, heldRemote: () => false },
    ));
    const sRem = startThrone(kaiPicked.save, KAI, roomCtx(0.3)).save;
    const remDelivered = ok(storyMove(sRem, R1, { type: 'open', chapter: 1, seen: 1, to: [KAI], at: AT, session: 1 }, roomCtx(0.4)));
    expect(remDelivered.remoteClaimed).toEqual([]);
    expect(remDelivered.remoteJobRefused).toEqual([]);
    expect(remDelivered.posted).toEqual([KAI_KEY]);
    expect(remDelivered.save.classHolders).toEqual(kaiPicked.save.classHolders);
    expect(holderOf(remDelivered.save, 'Necromancer')).toEqual(kaiPicked.holder);
  });
});
