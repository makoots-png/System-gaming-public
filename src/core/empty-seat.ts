// empty-seat.ts: the optional 5-chapter alternate Session 1 story (`The Empty Seat`) and the rules-aware Workshop list
// `exampleStories(R)`. Its numbers (cap, entry fee, wages, clear gold, revive ladder) follow `R` so copying it in the
// Workshop always reflects the campaign's current rules. Pure: no DOM, no storage, no network.
import { builtInItemId } from './ids.ts';
import { clearGoldEach } from './gates/pay.ts';
import { capDisplayLevel } from './hunter/progress.ts';
import { newRewards } from './rewards.ts';
import { reviveCardLine } from './revive-card.ts';
import { RULES, clearOf, priceBaseOf } from './rules.ts';
import type { Rules } from './rules.ts';
import type { Chapter, StoryTemplate } from './story/story.ts';
import { SHOP_ITEMS } from './registry/items.ts';
import type { ItemSeed } from './registry/items.ts';
import type { ItemGrant } from './registry/item-book.ts';
import { EXAMPLE_STORIES } from './registry/stories.ts';
import type { ExampleStory } from './registry/stories.ts';

const HEALTH_POTION_E: ItemSeed = (() => {
  const found = SHOP_ITEMS.find(i => i.defId === builtInItemId('health-potion-e'));
  if (!found) throw new Error('missing built-in Health Potion (E)');
  return found;
})();

const chapter = (c: Partial<Chapter> & Pick<Chapter, 'name' | 'words'>): Chapter => ({
  rewards: newRewards(),
  quest: null,
  note: '',
  ...c,
});

/** Name of the optional 5-chapter alternate Session 1 story copyable from the Workshop. */
export const EMPTY_SEAT_NAME = 'The Empty Seat';

/** Key of `The Empty Seat` in `exampleStories(R)`. */
export const EMPTY_SEAT_KEY = 'empty-seat';

/** Builds the 5-chapter `The Empty Seat` Story template from `R` (Health Potion (E) travels as a built-in ref grant). */
export function emptySeatStory(R: Rules = RULES): StoryTemplate {
  const twoPotions: ItemGrant = { kind: 'ref', defId: HEALTH_POTION_E.defId, qty: 2 };
  const eCap = capDisplayLevel('E', R) ?? 9;
  const eGold = clearGoldEach(R, 'E', R.gateParty);
  const eMid = Math.round(clearOf(R, 'E'));
  const eBase = priceBaseOf(R, 'E');
  const laborerDay = Math.max(1, Math.round(eBase * 0.12));
  const entryFee = Math.max(1, Math.round(eBase * 0.1));
  return {
    name: EMPTY_SEAT_NAME,
    when: 'Run this in place of The Ledger (Mission 1) after setting up a Head Usher gate in Gates (see Chapter 2 and 4 notes). Do not start both in one campaign.',
    for: 'table',
    chapters: [
      chapter({
        name: 'Seat Assigned',
        required: true,
        words: {
          title: 'SEAT ASSIGNED',
          line: `The Bureau assigned your party to Tidewall Cannery Gate (E-rank, breaks tomorrow). Collect your license from Pim Aldous at the Halfway House. Level 1. Cap: ${eCap}.`,
        },
        rewards: { ...newRewards(), items: [twoPotions] },
        quest: {
          kind: 'main',
          title: "Thursday's Gate",
          desc: `Collect your license from seat clerk Pim Aldous at the Halfway House, pay the ${entryFee}-gold entry fee, and reach Tidewall Cannery Gate before dark. An E-rank Clear pays ${eGold.low} to ${eGold.high} gold per hunter (a laborer earns ${laborerDay} gold a day). Your daily quest does not heal wounds.`,
          objectives: [
            { label: 'Collect your license from Pim Aldous', target: 1, progress: 0 },
            { label: 'Reach Tidewall Cannery Gate', target: 1, progress: 0 },
          ],
          rewards: { ...newRewards(), xp: 50 },
          onFail: newRewards(),
          dueHours: null,
          penaltyText: '',
        },
        note: [
          'Required (do not skip).',
          "Bridge: you survived the three-day fever a few weeks back, registered as E-rank at San Francisco's Bureau hall, and got your license. This morning your names came up on the public board.",
          `Halfway House scene. Wages and poverty: a laborer earns ${laborerDay} gold a day. An E-rank Clear pays ${eGold.low} to ${eGold.high} gold per hunter (average ${eMid}) after a ${entryFee}-gold entry fee, but unsigned hunters wait months for seats and spend gold on potions and gear, so most stay poor while a few at the top grow rich.`,
          reviveCardLine(R),
          `Level cap: an E-rank hunter stops at level ${eCap} (Cap: ${eCap}).`,
          'An older man does squats in the queue. The license has one extra paid line with no name. Pim assumes someone is late. At the cordon, watches stop near the light.',
        ].join(' '),
      }),
      chapter({
        name: 'Gate Entered',
        words: {
          title: 'GATE ENTERED',
          line: 'You entered Tidewall Cannery Gate. Your party holds one more seat than it has hunters. The entry fee for the extra seat is paid. The seat holder is present.',
        },
        quest: {
          kind: 'main',
          title: 'Tidewall Cannery Gate',
          desc: 'Defeat the goblins inside the cannery tunnels and clear the gate before it breaks tomorrow.',
          objectives: [
            { label: 'Defeat the outer goblin pack', target: 1, progress: 0 },
            { label: 'Defeat the Goblin Chief', target: 1, progress: 0 },
          ],
          rewards: { ...newRewards(), xp: 100, points: 1 },
          onFail: newRewards(),
          dueHours: null,
          penaltyText: '',
        },
        note: 'Setup in Gates: Tidewall Cannery Gate loads with The Ledger waves, so add a separate E-rank gate with Wave 1: 1 Goblin, 1 Goblin Shaman, 1 Goblin Chief (Empty Seat), and Wave 2: 2 Ushers with Head Usher as boss. Open Gates, tap Mark as raiding on that gate, and tap Start fight (Wave 1 is preselected). Do not explain the extra seat. The Goblin Chief (Empty Seat) backs from an empty tile and counts one finger too many as it dies. Settle with Award XP, then say the extra seat declined its share.',
      }),
      chapter({
        name: 'The Stone Hall',
        words: {
          title: 'TRIAL ISSUED',
          line: 'Party incomplete. Exit locked until all seated hunters assemble. Take your seat, answer when asked, and remain seated. Reward: not stated. Penalty: not stated.',
        },
        note: 'Exit locked. Past the boss room: stone hall, fitted chairs, one extra chair facing the wall, 3 lamps. Pay 20 gold per answer (GM -> Award), kill a lamp each round, turn the extra chair. Ask: (1) Who is waiting outside? (2) What were you before the fever? (3) What will you not do for gold?',
      }),
      chapter({
        name: 'Final Objective',
        words: {
          title: 'FINAL OBJECTIVE',
          line: 'When the lights return, one seat at this table must be empty. Time: 03:14.',
        },
        note: 'Kill the last lamp, start a 3:14 timer, stay silent. No forced-stand roll. Standing starts Fight 2 free. Staying seated starts one restrained. Tap Gates -> Start fight on your Empty Seat gate (Wave 2: 2 Ushers and Head Usher as boss). Revive downed hunters free (Collateral taken) before the offer. A wipe wakes everyone in chairs.',
      }),
      chapter({
        name: 'Trial Complete',
        words: {
          title: 'TRIAL COMPLETE',
          line: 'The seat holder left. One seat is empty. Remain seated: failed (no penalty stated). Cost paid by seat holder. Your cap is removed (Cap: none).',
        },
        rewards: {
          ...newRewards(),
          title: {
            name: 'Guest',
            desc: 'Someone paid for your trial inside Tidewall Cannery Gate. You do not know who.',
            bonus: { dis: 1 },
          },
        },
        note: 'Revive downed hunters first. Tap Lift cap and offer classes on the gate (or Offer classes in GM -> Classes if your gate has no class offer, then set Cap display to None for each hunter in GM), wait for picks, tap Close offer, then Clear gate. Local 7 cuts crystal in the boss room with solid brick behind them. Outside, Pim notes 12 minutes and one line fewer. End on one blank line below Cap: none.',
      }),
    ],
  };
}

/** The stories to copy in the Workshop, with `The Empty Seat` built from `R` and appended last. */
export function exampleStories(R: Rules = RULES): readonly ExampleStory[] {
  return [...EXAMPLE_STORIES, { key: EMPTY_SEAT_KEY, story: emptySeatStory(R) }];
}
