// The chart of a card on a player phone (src/core/journal.ts): landed (unread), opened (read), or gone (taken back).
// Walked with the real `cardStep` reducer over open, sealed, and NPC cards.
import { CARD_STATES, shownText } from '../../src/core/card.ts';
import type { CardState, WireCard } from '../../src/core/card.ts';
import { parseCardId } from '../../src/core/ids.ts';
import { cardStep, newJournalEntry } from '../../src/core/journal.ts';
import type { CardMachineEvent, JournalEntry } from '../../src/core/journal.ts';
import { bfs, machine } from '../statecharts.ts';

const CID = parseCardId('c-chart-1')!;
const AT1 = '2026-12-03T12:00:00.000Z';
const AT2 = '2026-12-03T12:01:00.000Z';

const SEALED_COVER: WireCard = {
  id: CID,
  kind: 'handout',
  skin: 'paper',
  title: shownText('Sealed note'),
  private: false,
  sealed: true,
  openWhen: shownText('Opens after Fight 1'),
};

const UPDATED_CARD: WireCard = {
  id: CID,
  kind: 'npc',
  skin: 'paper',
  title: shownText('Sera Lin'),
  npcStatus: 'returned',
  private: false,
  sealed: false,
  body: shownText('Healer of the packing floor.'),
  lines: [shownText('Wrapped scraped knuckles in clean cotton gauze.')],
};

const START_SEALED: JournalEntry = newJournalEntry(SEALED_COVER, AT1);

const EVENTS: readonly CardMachineEvent[] = [
  { type: 'read' },
  { type: 'reveal', body: shownText('Opened body.'), lines: [], roomAt: AT2 },
  { type: 'update', card: UPDATED_CARD, roomAt: AT2 },
  { type: 'takeBack', roomAt: AT2 },
];

const LABEL: { readonly [S in CardState]: string } = {
  landed: 'Landed (unread badge on Journal pill)',
  opened: 'Opened (read in Journal)',
  gone: 'Gone (taken back by GM)',
};

function arrow(e: CardMachineEvent, from: JournalEntry, to: JournalEntry): string | null {
  if (from.state === to.state && from.sealed === to.sealed) return null;
  switch (e.type) {
    case 'read': return 'player opens card in Journal';
    case 'reveal': return 'GM sends cardOpen (body arrives)';
    case 'update': return 'GM sends updated card';
    case 'takeBack': return 'GM sends cardGone';
  }
}

export const cardChart = machine<JournalEntry, CardMachineEvent>({
  name: 'A card in a hunter\'s Journal',
  walked: `Every state reachable from a newly landed sealed card under the ${EVENTS.length} events of cardStep (read, reveal, update, takeBack), breadth first.`,
  walk: () => bfs<JournalEntry, CardMachineEvent>(
    [START_SEALED],
    s => EVENTS.map(event => ({ event, to: cardStep(s, event) })),
    s => `${s.state}|${s.sealed ? 'sealed' : 'open'}|${s.lines.length}`,
  ),
  kinds: CARD_STATES,
  kindsOf: s => [s.state],
  views: [{
    title: 'A card on a player phone, from landed to opened or gone',
    note: 'A card arrives as landed (unread) and stays in the hunter\'s Journal on the save. Opening it moves it to opened without forcing a sheet upload. A sealed cover carries no body until cardOpen arrives, which reveals the body and marks it landed again. cardGone transitions any live card to gone and clears its body.',
    hides: 'Repeated events that do not change state or seal.',
    state: s => LABEL[s.state],
    step: arrow,
  }],
  where: [
    ['The union', '`CardState`, `CARD_STATES` in `src/core/card.ts`; `JournalEntry`, `CardMachineEvent`, `CARD_TABLE` in `src/core/journal.ts`'],
    ['What changes it', '`cardStep`, `journalLandCard`, `journalOpenCard`, `journalTakeBack`, `journalReadCard` in `src/core/journal.ts`'],
    ['Who calls it', 'The `card`, `cardOpen`, and `cardGone` appliers in `src/edge/room-events.ts`; card tap in `src/views/journal.js`'],
    ['The test to copy', '`tests/card-journal.test.ts`'],
    ['The recipe', 'docs/guide/room-sync.md, "A room message"'],
  ],
});
