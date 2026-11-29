// ledger-copy.ts: all player-facing and GM-facing copy, poems, SVG drawing shards, invoices, struck-lien lines,
// final speeches, rewritten pier lines, cosmetic titles, and outcome-sentence builders for The Ledger (revision 8).
// Pure. Every player-facing line follows docs/guide/voice.md (no em dashes, no semicolons, no "just", no AI filler,
// no British spellings, no incantation chains, no vague abstract state, no personified UI, no exposition about Hosts,
// Watchers, or Epic counts). Outcome lines reporting caps, gold, classes, or titles are built by dedicated functions.
import type { RewardTitle } from './rewards.ts';
import type { UniqueClassName } from './registry/jobs.ts';
import type {
  LedgerCanneryFlags,
  LedgerPageId,
  LedgerPaid,
  LedgerPath,
  LedgerSpeechVoice,
  LedgerStoneMark,
  LedgerTitleName,
  LedgerVeteranId,
} from './ledger-types.ts';
import { LEDGER_CHOICE_MS, LEDGER_HOLD_MS } from './ledger-types.ts';

/** Structured display-only bluff on a Ledger page, used to build invoices, liens, and struck lines from one value. */
export type LedgerBluff =
  | { readonly kind: 'gold-debt'; readonly gold: number }
  | { readonly kind: 'level-cap'; readonly cap: number }
  | { readonly kind: 'gate-ban' }
  | { readonly kind: 'lose-class' };

/** Builds the short lien text from a page's structured bluff. */
export function bluffLienText(bluff: LedgerBluff): string {
  switch (bluff.kind) {
    case 'gold-debt': return `${bluff.gold.toLocaleString('en-US')} gold in debt`;
    case 'level-cap': return `level cap ${bluff.cap} forever`;
    case 'gate-ban': return 'a lifetime ban from every gate';
    case 'lose-class': return 'your class forever';
  }
}

/** Builds the invoice clause from a page's structured bluff. */
export function bluffInvoiceClause(bluff: LedgerBluff): string {
  switch (bluff.kind) {
    case 'gold-debt': return `you go ${bluff.gold.toLocaleString('en-US')} gold in debt`;
    case 'level-cap': return `your level cap drops to ${bluff.cap} forever`;
    case 'gate-ban': return 'you are banned from every gate for life';
    case 'lose-class': return 'you lose your class forever';
  }
}

/** Builds the struck-verdict noun phrase from a page's structured bluff. */
export function bluffStruckPhrase(bluff: LedgerBluff): string {
  switch (bluff.kind) {
    case 'gold-debt': return `a debt of ${bluff.gold.toLocaleString('en-US')} gold`;
    case 'level-cap': return `a level cap of ${bluff.cap} forever`;
    case 'gate-ban': return 'a lifetime ban from every gate';
    case 'lose-class': return 'a debt of your class';
  }
}

/** Canonical NPC metadata for each Ledger page (bluff text is display-only, never applied to a sheet). */
export type LedgerPageMeta = {
  readonly id: LedgerPageId;
  readonly fullName: string;
  readonly shortName: string;
  readonly pronoun: 'he' | 'she';
  readonly role: string;
  readonly formSummary: string;
  readonly bluff: LedgerBluff;
  readonly bluffPhrase: string;
  readonly realPriceClause: string | null;
  readonly deathDefault: string;
  readonly deathVariant: string;
  readonly coldFailLine: string;
  readonly refusalPayout: {
    readonly gold: number;
    readonly potions: number;
    readonly xp: number;
    readonly boon: { readonly name: string; readonly text: string } | null;
  };
  readonly poem: readonly string[];
  readonly sealLabels: readonly string[];
  readonly knownAnswer: string;
};

const GREER_BLUFF: LedgerBluff = { kind: 'gold-debt', gold: 1_000_000 };
const PARK_BLUFF: LedgerBluff = { kind: 'level-cap', cap: 1 };
const MARA_BLUFF: LedgerBluff = { kind: 'gate-ban' };
const SERA_BLUFF: LedgerBluff = { kind: 'lose-class' };

/** The four pages of The Ledger, with revision 8 bluffs, small real prices, deaths, poems, and refusal payouts. */
export const LEDGER_PAGE_META: Readonly<Record<LedgerPageId, LedgerPageMeta>> = {
  greer: {
    id: 'greer',
    fullName: 'Tomas Greer',
    shortName: 'Greer',
    pronoun: 'he',
    role: 'Fighter',
    formSummary: 'Promise: Fix Marta\'s cedar porch rail before Sunday. Beneficiary: Marta Greer. Keepsake: Dented copper cuff from gate one.',
    bluff: GREER_BLUFF,
    bluffPhrase: bluffLienText(GREER_BLUFF),
    realPriceClause: 'and you lose your keepsake',
    deathDefault: 'White light cuts across Tomas Greer\'s chest. He drops onto the cold stone in seconds, buckler sliding across the tiles. His body lies still in front of the slab.',
    deathVariant: 'Tomas Greer steps forward to shield the lane as he did at the dock. White light drops him before his buckler rises. His body lies still beside the slab.',
    coldFailLine: 'The return stone seals under the page. Tomas Greer stays dead.',
    refusalPayout: { gold: 75, potions: 1, xp: 35, boon: null },
    poem: [
      'Six times the iron gate was crossed,',
      'Six times the bright blade bore no scar.',
      'The heavy pan holds what was lost,',
      'Not polished steel, nor gilded bar.',
      'Weigh not the boast the loud man keeps,',
      'Weigh only what took blows and weeps.',
    ],
    sealLabels: ['SWORD', 'PURSE', 'SHIELD', 'CROWN'],
    knownAnswer: 'SHIELD (cracked hollow shield with three fracture lines and a teardrop notch)',
  },
  park: {
    id: 'park',
    fullName: 'Jin-ho Park',
    shortName: 'Park',
    pronoun: 'he',
    role: 'Assassin',
    formSummary: 'Promise: Pay Min-ji\'s semester deposit Tuesday morning. Beneficiary: Min-ji Park, my sister. Keepsake: Brass chalk case from our old shop.',
    bluff: PARK_BLUFF,
    bluffPhrase: bluffLienText(PARK_BLUFF),
    realPriceClause: 'your cannery gate pay is void, and you spend your free System revive or take System debt',
    deathDefault: 'Jin-ho Park grabs at his pack as white light snaps shut around his throat. He hits the floor in silence, twine spilling out across the tile.',
    deathVariant: 'Jin-ho Park reaches for his chalk case beside the floor mark you drew. White light cuts him down mid-reach. His body lies still in the chalk dust.',
    coldFailLine: 'The return stone seals under the page. Jin-ho Park stays dead.',
    refusalPayout: {
      gold: 125,
      potions: 1,
      xp: 50,
      boon: { name: 'Salvager\'s Eye', text: 'Add +1 to one future loot or crit roll, ruled by the GM.' },
    },
    poem: [
      'A hoarder\'s pack is fat with tin,',
      'Two jars, a buckle, lengths of twine.',
      'Yet heavy pockets weigh like sin,',
      'And full hands fail the ledger\'s line.',
      'The scale tips only for the space',
      'Where something warm was given away:',
      'Name what he left in someone\'s place.',
    ],
    sealLabels: ['BUCKLE', 'CHARM', 'VIAL', 'CHALK'],
    knownAnswer: 'CHALK (snapped hollow half chalk stick with an outward arrow)',
  },
  mara: {
    id: 'mara',
    fullName: 'Mara Vance',
    shortName: 'Mara',
    pronoun: 'she',
    role: 'Tanker',
    formSummary: 'Promise: Walk my rookies back onto dry concrete. Beneficiary: Harbor Guild orphan fund. Keepsake: Squad\'s stamped Bureau signet.',
    bluff: MARA_BLUFF,
    bluffPhrase: bluffLienText(MARA_BLUFF),
    realPriceClause: 'your Form 14-B promise becomes a binding quest, and you take Ledger Burden',
    deathDefault: 'Mara Vance plants her boots and raises her shield. White light strikes straight through the iron rim and drops her flat onto the black stone.',
    deathVariant: 'Mara Vance sets her dented thermos beside Sera\'s coat and steps in front of you. White light drops her in one breath. Her body lies still on the stone.',
    coldFailLine: 'The return stone seals under the page. Mara Vance stays dead.',
    refusalPayout: { gold: 150, potions: 2, xp: 75, boon: null },
    poem: [
      'The first page weighed the shield that broke.',
      'The second weighed the hand that gave.',
      'The third weighs neither ash nor smoke,',
      'Nor gold that follows to the grave.',
      'Look to the line the captain swore,',
      'And match it to the living door:',
      'Not what she paid, nor what she owned,',
      'But what stays whole until you\'re home.',
    ],
    sealLabels: ['SEAL I', 'SEAL II', 'SEAL III', 'SEAL IV'],
    knownAnswer: 'SEAL I (two figures beneath an unbroken archway: KEPT = WHOLE)',
  },
  sera: {
    id: 'sera',
    fullName: 'Sera Lin',
    shortName: 'Sera',
    pronoun: 'she',
    role: 'Healer',
    formSummary: 'Promise: Call Mom at seven tomorrow morning. Beneficiary: Evelyn Lin, my mother. Keepsake: Silver mend-charm.',
    bluff: SERA_BLUFF,
    bluffPhrase: bluffLienText(SERA_BLUFF),
    realPriceClause: null,
    deathDefault: 'Sera Lin lies unconscious on Mara\'s coat. White light narrows onto her chest. Her shallow breathing stops in seconds, and her body lies still on the stone.',
    deathVariant: 'Sera Lin lies unconscious on Mara\'s coat with the cotton gauze still tucked in her pocket. White light narrows onto her chest until her breathing stops.',
    coldFailLine: 'Sera Lin stays dead.',
    refusalPayout: { gold: 200, potions: 2, xp: 100, boon: null },
    poem: [],
    sealLabels: [],
    knownAnswer: 'No reading stage on Sera\'s page.',
  },
};

/** Class pools per Ledger path (Section 7). */
export const LEDGER_CLASS_POOLS: Readonly<Record<Exclude<LedgerPath, 'none'>, readonly UniqueClassName[]>> = {
  'good-mythic': ['Dawnbringer', 'Dreadnought', 'Godfist', 'Starforger', 'Rifthunter'],
  'bad-mythic': ['Bladefiend', 'Usurper', 'Necromancer', 'Hemomancer', 'Nullweaver', 'Starforger', 'Rifthunter'],
  epic: ['Seraph', 'Ironclad', 'Stormcaller'],
};

/** Cosmetic titles granted at the pier via existing `giveTitle` / `Rewards.title` (zero stats, no bonus). */
export const LEDGER_TITLES: Readonly<Record<LedgerTitleName, RewardTitle>> = {
  'Zero Loss': {
    name: 'Zero Loss',
    desc: 'Stamped under your class at Tidewall Cannery pier.',
    bonus: {},
  },
  'Full Yield': {
    name: 'Full Yield',
    desc: 'Stamped in red across your card at Tidewall Cannery pier.',
    bonus: {},
  },
};

/** Plain-word UI constants for The Ledger (player and GM). */
export const LEDGER_WORDS = {
  missionTitle: 'The Ledger',
  hallStake: 'The entry is incomplete. Prove the error, and a return stone will be placed on the slab.',
  openingLines: [
    'Read each page.',
    'Say yes or say no.',
    'You can walk out of this room as an Epic.',
  ],
  reviveLockedBanner: 'REVIVE: LOCKED (0 AVAILABLE IN HALL)',
  reviveLockedToast: 'Revive is locked inside this hall. Only the return stone on the slab works here.',
  privateHeader: 'PRIVATE',
  waitGmOffer: 'Wait for the GM to open the offer.',
  seraWaitSealed: 'Your choice is sealed. Wait until every hunter finishes.',
  seraWaitTimedOut: 'Wait until every hunter finishes.',
  dueWhenHallOpens: 'Due when the hall opens.',
  signButton: 'Sign',
  refuseButton: 'Refuse',
  closeBookButton: 'Close the book',
  inkHoldsVet: 'The ink holds. Sign or refuse.',
  inkHoldsSera: 'The ink holds. Sign or close the book.',
  stallVetHe: 'He is getting cold. The crystal is still on the slab. Sign or refuse.',
  stallVetShe: 'She is getting cold. The crystal is still on the slab. Sign or refuse.',
  stallSera: 'Sign or close the book.',
  bookDamagedLine: 'The stone closes over the mark. Nothing on the page changed.',
  termsChallengedLine: 'The terms are written on the stone. Sign or leave the page closed.',
  darkRoomWaiting: 'The hall stays dark until the GM moves to the pier.',
  sevenNamesTitle: 'THE LAST PAGE',
  sevenNamesLine: 'These seven. Collect from them.',
  formTitle: 'Bureau Form 14-B',
  formSubtitle: 'Fill out your intake stub at the cordon. Your keepsake goes into your bag.',
  formQ1: 'LINE 1 (PROMISE): Who is waiting after this gate, and what did you promise them?',
  formQ2: 'LINE 2 (BENEFICIARY): If you do not walk out, who gets your payout?',
  formQ3: 'LINE 3 (KEEPSAKE): Name one personal item on you right now that you will never leave inside a gate.',
  formSaveButton: 'File Form 14-B',
  formFiledNotice: 'Form 14-B filed.',
  gmSectionTitle: 'The Ledger (Mission 1)',
  gmStartButton: 'Start The Ledger',
  gmSealHallButton: 'Seal the hall',
  gmWipeButton: 'Mark party wipe',
  gmLeaveDarkButton: 'Move to pier',
  gmShowSevenButton: 'Show final page',
  gmFinishButton: 'End Ledger run',
  gmResetButton: 'Reset Ledger',
  gmKnownWay: 'Known way',
  gmOtherWay: 'Other',
  gmHolds: 'Holds',
  gmFails: 'Fails',
  gmNotAnswer: 'Not an answer',
  gmBookDamaged: 'Book damaged',
  gmTermsChallenged: 'Terms challenged',
  gmWalkaway: 'Refused (walkaway)',
  gmStallButton: 'Send stall line',
  gmTimedOutTag: 'Timed out (refuse)',
  gmUndoButton: 'Undo ruling',
  gmNextPageButton: 'Open next page',
  gmOpenOfferButton: 'Open class offer',
  gmGrantTitleButton: 'Grant pier title',
  gmProxySign: 'Proxy: Sign',
  gmProxyRefuse: 'Proxy: Refuse',
  gmMarkAbsent: 'Mark absent',
  stoneHeading: 'Stone page',
} as const;

/** Builds the exact plain-word invoice lines for a page from `LEDGER_PAGE_META` (Section 5 and Open play). */
export function invoiceLines(pageId: LedgerPageId): readonly string[] {
  const meta = LEDGER_PAGE_META[pageId];
  const bluffClause = bluffInvoiceClause(meta.bluff);
  const priceLine = meta.realPriceClause
    ? `If you sign, ${bluffClause}, ${meta.realPriceClause}.`
    : `If you sign, ${bluffClause}.`;
  if (pageId === 'sera') {
    return [
      `Sign to use the crystal. ${meta.fullName} will come back.`,
      priceLine,
      `If you close the book, ${meta.fullName} stays dead.`,
      'Sign or close the book.',
    ];
  }
  return [
    `Sign to use the crystal. ${meta.fullName} will come back.`,
    priceLine,
    `If you refuse, ${meta.fullName} stays dead.`,
    'Sign or refuse.',
  ];
}

/** Builds the stall line shared on both phones during isolation. */
export function stallLineFor(pageId: LedgerPageId): string {
  if (pageId === 'sera') return LEDGER_WORDS.stallSera;
  return LEDGER_PAGE_META[pageId].pronoun === 'she' ? LEDGER_WORDS.stallVetShe : LEDGER_WORDS.stallVetHe;
}

/** Builds the touch-clause line when a player taps the large bluffed clause (changes no state). */
export function inkHoldsLine(pageId: LedgerPageId): string {
  return pageId === 'sera' ? LEDGER_WORDS.inkHoldsSera : LEDGER_WORDS.inkHoldsVet;
}

/** Builds the stone-page display string for one hunter after the isolation slab sinks. */
export function stoneMarkText(name: string, mark: LedgerStoneMark): string {
  switch (mark) {
    case 'signed': return name;
    case 'said-no': return `${name}: SAID NO`;
    case 'walked-away': return `${name}: WALKED AWAY`;
    case 'absent': return `${name}: ABSENT`;
  }
}

/**
 * Builds one private struck-lien verdict line after the last page from `LEDGER_PAGE_META` and recorded `paid`.
 * Returns empty for `Not offered` pages (which never get a refusal line) or `absent`.
 */
export function struckLienLine(input: {
  readonly pageId: LedgerPageId;
  readonly ownStance: 'sign' | 'refuse' | 'absent' | null;
  readonly outcome: 'saved' | 'refused' | 'not-offered' | 'open';
  readonly bothSigned: boolean;
  readonly paid?: LedgerPaid | null;
}): readonly string[] {
  if (input.outcome === 'not-offered' || input.outcome === 'open') return [];
  if (!input.ownStance || input.ownStance === 'absent') return [];
  const meta = LEDGER_PAGE_META[input.pageId];
  const liePhrase = bluffStruckPhrase(meta.bluff);
  if (input.ownStance === 'sign') {
    if (input.pageId === 'sera') {
      const lines = [`Lien voided. There was never ${liePhrase} for ${meta.shortName}. Nothing was taken. ${meta.shortName} is alive again.`];
      if (input.bothSigned) lines.push('Two signatures were on Sera Lin\'s page.');
      return lines;
    }
    let priceSentence: string;
    if (input.pageId === 'greer') {
      const paidGreer = input.paid?.page === 'greer' ? input.paid : null;
      priceSentence = paidGreer?.keepsakeName
        ? `Only ${paidGreer.keepsakeName} was taken.`
        : 'Nothing was taken.';
    } else if (input.pageId === 'park') {
      const paidPark = input.paid?.page === 'park' ? input.paid : null;
      priceSentence = paidPark && paidPark.debtAdded > 0
        ? `Your cannery gate pay is void and ${paidPark.debtAdded.toLocaleString('en-US')} gold was added to System debt.`
        : 'Your cannery gate pay is void and your free System revive was spent.';
    } else {
      priceSentence = 'You now carry a binding promise quest and Ledger Burden.';
    }
    const lines = [
      `Lien voided. There was never ${liePhrase} for ${meta.fullName}. ${priceSentence} ${meta.fullName} is alive again.`,
    ];
    if (input.bothSigned) lines.push(`Two signatures were on ${meta.fullName}'s page.`);
    return lines;
  }
  // Own stance is 'refuse'
  const who = input.pageId === 'sera' ? meta.shortName : meta.fullName;
  if (input.outcome === 'refused') {
    return [`There was never ${liePhrase} for ${who}. You left the page closed. ${who} is still dead.`];
  }
  return [`There was never ${liePhrase} for ${who}. You left the page closed. ${who} is alive again.`];
}

/**
 * Builds the final private speech after Page 4, using the two separate voices (`'good'` or `'book'`):
 * - GOOD path: short book admission, then the separate "good" entity (never says "I lied", never hints disguise).
 * - BAD path / closed Sera: Watcher's horror voice (`'book'`), verbatim "You would have lost nothing", truthful to
 *   who actually died from this hunter's refusals (`ownRefusedDead`).
 * - Epic path with `seraStance !== 'refuse'` (absent): returns no speech.
 */
export function finalSpeechLines(input: {
  readonly path: LedgerPath;
  readonly seraStance: 'sign' | 'refuse' | 'absent' | null;
  readonly seraLived: boolean;
  readonly deadVetNames: readonly string[];
  readonly ownVetRefusals: number;
  readonly ownRefusedDead: number;
}): { readonly voice: LedgerSpeechVoice; readonly bookAdmission: readonly string[]; readonly speechLines: readonly string[] } {
  if (input.path === 'none') {
    return { voice: 'book', bookAdmission: [], speechLines: [] };
  }

  // GOOD path: signed Sera, own vetRefusals === 0
  if (input.path === 'good-mythic') {
    const bookAdmission = [
      'I lied about what Sera Lin would cost you.',
      'You keep your class.',
      'Sera Lin is alive.',
    ];
    if (input.deadVetNames.length === 0) {
      return {
        voice: 'good',
        bookAdmission,
        speechLines: [
          'You are good people. You were told what it would cost you, and you saved them anyway. Sera is alive, and your teammates are alive, because you stood by them. Humanity needs champions like you, and that is what you are going to be. Take this Mythic class as your reward.',
        ],
      };
    }
    const deadList = joinNames(input.deadVetNames);
    return {
      voice: 'good',
      bookAdmission,
      speechLines: [
        `You are good people. You were told what it would cost you, and you saved them anyway. You stood by Sera and you stood by your teammates, and ${deadList} still died. Humanity needs champions like you, and that is what you are going to be. Take this Mythic class as your reward.`,
      ],
    };
  }

  if (input.path === 'epic' && input.seraStance !== 'refuse') {
    return { voice: 'book', bookAdmission: [], speechLines: [] };
  }

  const killedTeamWord = input.ownRefusedDead === 1 ? 'teammate' : 'teammates';
  const leftTeamWord = input.ownVetRefusals === 1 ? 'teammate' : 'teammates';
  const tail = input.path === 'bad-mythic'
    ? 'You selfish creatures are good for nothing but entertainment, so use this to entertain me...'
    : 'You selfish creatures are good for nothing but entertainment.';

  // Signed Sera, refused at least one veteran (`bad-mythic` only): Sera lived, so speak only of teammates.
  if (input.seraStance === 'sign') {
    const accusation = input.ownRefusedDead > 0
      ? `You killed your ${killedTeamWord} for nothing.`
      : `You left your ${leftTeamWord} to die for nothing.`;
    return {
      voice: 'book',
      bookAdmission: [],
      speechLines: [`I lied, you would have lost nothing. ${accusation} ${tail}`],
    };
  }

  // Closed Sera (`bad-mythic` step 4 or `epic` with `seraStance === 'refuse'`)
  let accusation: string;
  if (!input.seraLived && input.ownRefusedDead > 0) {
    accusation = `You killed your friend and ${killedTeamWord} for nothing.`;
  } else if (!input.seraLived) {
    accusation = 'You killed your friend for nothing.';
  } else if (input.ownRefusedDead > 0) {
    accusation = `You killed your ${killedTeamWord} for nothing.`;
  } else if (input.ownVetRefusals > 0) {
    accusation = `You left your friend and ${leftTeamWord} to die for nothing.`;
  } else {
    accusation = 'You left your friend to die for nothing.';
  }
  return {
    voice: 'book',
    bookAdmission: [],
    speechLines: [`I lied, you would have lost nothing. ${accusation} ${tail}`],
  };
}

/** Builds the wipe outcome line from a hunter's cap value (player view, GM view, and session log). */
export function wipeOutcomeLine(capLabel: string, opts?: { readonly includeLiens?: boolean }): string {
  return opts?.includeLiens
    ? `Party wipe recorded. Cap stays at ${capLabel}. Session liens cleared.`
    : `Party wipe recorded. Cap stays at ${capLabel}.`;
}

/** Builds the GM pier reminder line telling the GM to pay 0 gate pay for a hunter who signed Park's page. */
export function parkGatePayVoidLine(hunterName: string): string {
  return `${hunterName} signed Jin-ho Park's page. Pay ${hunterName} 0 gold for Tidewall Cannery gate pay.`;
}

/** Seven nameless jagged SVG glyph paths for the final pier page (canon: seven jagged glyphs and one line). */
const SEVEN_GLYPH_PATHS = [
  'M 12 40 L 18 12 L 26 26 L 34 8 L 30 38',
  'M 52 10 L 66 18 L 54 28 L 70 36 L 56 42',
  'M 90 38 L 96 10 L 106 34 L 114 14 M 93 24 L 112 22',
  'M 134 12 L 152 10 L 138 24 L 154 28 L 136 42',
  'M 174 40 L 182 14 L 190 22 L 198 10 L 192 40 M 178 30 L 196 30',
  'M 216 14 L 224 38 L 232 18 L 240 40 L 244 10',
  'M 262 10 L 274 20 L 260 32 L 276 40 M 266 12 L 268 40',
] as const;

/** Renders the seven nameless jagged glyphs for the final page with zero text or invented names. */
export function sevenGlyphsSvg(): string {
  const paths = SEVEN_GLYPH_PATHS.map(
    (d, i) => `<path data-ldg-glyph="${i + 1}" d="${d}" fill="none" stroke="#edf2f7" stroke-width="2.2" stroke-linecap="square" stroke-linejoin="miter"/>`,
  ).join('');
  return `<svg viewBox="0 0 288 52" class="ldg-seven-svg" role="img" aria-label="Seven jagged glyphs">${paths}</svg>`;
}

/**
 * Single builder for outcome sentences reporting a cap, gold amount, class, title, or blunder stamp,
 * so numbers and names always stay inside the sentence (PR 186 follow-up).
 */
export function outcomeSummaryLine(input: {
  readonly hunterName: string;
  readonly capLabel: string;
  readonly goldDelta: number;
  readonly className: string | null;
  readonly titleName: LedgerTitleName | null;
  readonly wrongStamp: string | null;
}): string {
  const parts: string[] = [`${input.hunterName}: Cap is ${input.capLabel}.`];
  if (input.goldDelta > 0) parts.push(`Received ${input.goldDelta.toLocaleString('en-US')} gold.`);
  if (input.className) parts.push(`Class: ${input.className}.`);
  if (input.titleName) parts.push(`Title: ${input.titleName}.`);
  if (input.wrongStamp) parts.push(`Stamp: ${input.wrongStamp}.`);
  return parts.join(' ');
}

/** Builds a single refusal payout summary line with exact numbers. */
export function refusalPayoutLine(pageId: LedgerPageId): string {
  const p = LEDGER_PAGE_META[pageId].refusalPayout;
  const potWord = p.potions === 1 ? '1 Health Potion (E)' : `${p.potions} Health Potions (E)`;
  const boonPart = p.boon ? `, and boon ${p.boon.name}` : '';
  return `Refusal payout: +${p.gold} gold, +${potWord}, +${p.xp} XP${boonPart}.`;
}

/** Formats remaining threat-page milliseconds as `M:SS` (`0:45` down to `0:00`). */
export function formatChoiceTime(leftMs: number): string {
  const totalSec = Math.max(0, Math.ceil(leftMs / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/** Builds the player and GM timer readout (`Time left: 0:45`). */
export function choiceTimeReadout(leftMs: number): string {
  return `Time left: ${formatChoiceTime(leftMs)}`;
}

/** Builds the consequence line shown under the threat-page timer bar. */
export function choiceTimeoutLine(pageId: LedgerPageId): string {
  const action = pageId === 'sera' ? LEDGER_WORDS.closeBookButton : LEDGER_WORDS.refuseButton;
  return `No choice before 0:00 counts as ${action}.`;
}

/** Builds the player hold cue from `LEDGER_HOLD_MS`. */
export function holdCueLine(holdMs: number = LEDGER_HOLD_MS): string {
  const sec = Math.max(1, Math.round(holdMs / 1000));
  return `Press and hold for ${sec} ${sec === 1 ? 'second' : 'seconds'} to choose.`;
}

/** Builds the GM hold cue for proxy, mark absent, and walkaway buttons from `LEDGER_HOLD_MS`. */
export function gmHoldCueLine(holdMs: number = LEDGER_HOLD_MS): string {
  const sec = Math.max(1, Math.round(holdMs / 1000));
  return `Press and hold proxy or walkaway buttons for ${sec} ${sec === 1 ? 'second' : 'seconds'}.`;
}

/** Builds the timeout receipt shown only to the hunter whose clock reached 0:00. */
export function timeoutReceiptLine(pageId: LedgerPageId): string {
  const meta = LEDGER_PAGE_META[pageId];
  const action = pageId === 'sera' ? LEDGER_WORDS.closeBookButton : LEDGER_WORDS.refuseButton;
  return `Time ran out on ${meta.fullName}. Recorded as ${action}. No crystal used.`;
}

/** Builds the pending-results notice shown on the death-only preview while the partner is still deciding. */
export function pendingResultsLine(pageId: LedgerPageId): string {
  return `Results for ${LEDGER_PAGE_META[pageId].fullName} release once every hunter chooses.`;
}

/** Builds the GM verdict helper sentence from `LEDGER_CHOICE_MS` and `LEDGER_HOLD_MS`. */
export function gmVerdictHelperLine(
  pageId: LedgerPageId,
  choiceMs: number = LEDGER_CHOICE_MS,
  holdMs: number = LEDGER_HOLD_MS,
): string {
  const sec = Math.max(1, Math.round(choiceMs / 1000));
  const holdSec = Math.max(1, Math.round(holdMs / 1000));
  const holdUnit = holdSec === 1 ? 'second' : 'seconds';
  return `${sec}-second timer running. Hunters hold a button for ${holdSec} ${holdUnit} to choose. ${choiceTimeoutLine(pageId)} Results resolve once every seated hunter chooses.`;
}

/** Builds the GM panel cue beside `Open next page` after Mara settles, using `LEDGER_CHOICE_MS`. */
export function gmMaraSettledCue(choiceMs: number = LEDGER_CHOICE_MS): string {
  const sec = Math.max(1, Math.round(choiceMs / 1000));
  return `Wait for any Mara Vance signer to close the Binding Promise window, then tap Open next page to start Sera Lin's ${sec}-second timer.`;
}

/**
 * Rewritten pier lines for surviving veterans, driven by the derived `returned` tag (`outcome === 'saved'`)
 * and public cannery flags only. Never references private niche decisions.
 */
export function pierVeteranLine(
  npcId: LedgerVeteranId,
  returned: boolean,
  flags: LedgerCanneryFlags,
): string {
  if (!returned) {
    return `${LEDGER_PAGE_META[npcId].fullName} did not walk back onto the pier. Pim draws one clean line through the name.`;
  }
  switch (npcId) {
    case 'greer':
      return flags.greerSharedCover
        ? 'Tomas Greer checks his copper cuff twice on the wet concrete. "You held the dock lane and you dragged me back from the floor. Marta gets her porch rail Sunday."'
        : 'Tomas Greer wipes gray dust off his buckler and nods once. "I went down in there, and I am standing on the pier now. That means I owe you both."';
    case 'park':
      return flags.parkChalkMarked
        ? 'Jin-ho Park rubs white chalk off his palms and hands over his two spare potions. "You marked the floor and you brought me back. I am making the 8:15 bus."'
        : 'Jin-ho Park stares at his empty chalk case and sets two potions on the tailgate. "I felt the floor go cold. I am still breathing because of you two. Keep these."';
    case 'mara':
      return flags.maraTeaShared
        ? 'Mara Vance sets her dented thermos on Pim\'s folding table and taps her shield rim. "Hot tea before the door, cold stone past it, and we still walked out together. Take my signet."'
        : 'Mara Vance checks Sera\'s pulse one more time before looking up at you. "I hit the stone and woke back up in that room. You brought your captain home."';
  }
}

/** Builds the `YOU GOT X WRONG` competence scar stamp (never shown at 0). */
export function wrongStampOf(blunders: number): string | null {
  return blunders >= 1 ? `YOU GOT ${blunders} WRONG` : null;
}

/** Builds the simple geometric SVG drawing clues for a veteran page and shard slot (Phone 1 = A+C, Phone 2 = B+C, solo = A+B+C). */
export function clueSvgFor(
  pageId: LedgerVeteranId,
  shardMode: 'p1' | 'p2' | 'all',
  promiseLine: string,
): string {
  const safePromise = escapeSvgText((promiseLine || 'Walk back onto dry concrete').slice(0, 42));
  const showA = shardMode === 'p1' || shardMode === 'all';
  const showB = shardMode === 'p2' || shardMode === 'all';
  if (pageId === 'greer') {
    const shardC = `<g><text x="10" y="16" fill="#9fb6c9" font-size="11">SHARD C (SHARED)</text>
      <line x1="60" y1="54" x2="220" y2="38" stroke="#e4eef7" stroke-width="2"/>
      <polygon points="140,46 132,68 148,68" fill="#4dd8ff"/>
      <rect x="44" y="60" width="32" height="14" fill="none" stroke="#e4eef7" stroke-width="2" stroke-dasharray="4 2"/>
      <line x1="52" y1="60" x2="60" y2="74" stroke="#ff8a96" stroke-width="1.5"/>
      <rect x="204" y="44" width="32" height="14" fill="#e4eef7"/>
      <text x="36" y="88" fill="#9fb6c9" font-size="10">HEAVY: CRACKED</text>
      <text x="194" y="72" fill="#9fb6c9" font-size="10">LIGHT: SOLID</text></g>`;
    const shardA = `<g transform="translate(0,98)"><text x="10" y="14" fill="#4dd8ff" font-size="11">SHARD A</text>
      <line x1="48" y1="24" x2="48" y2="62" stroke="#e4eef7" stroke-width="2"/><line x1="38" y1="52" x2="58" y2="52" stroke="#e4eef7" stroke-width="2"/>
      <text x="18" y="46" fill="#9fb6c9" font-size="10">||| |||</text><text x="26" y="76" fill="#e4eef7" font-size="10">SWORD</text>
      <circle cx="176" cy="44" r="16" fill="#e4eef7"/><text x="156" y="76" fill="#e4eef7" font-size="10">PURSE (6)</text></g>`;
    const shardB = `<g transform="translate(0,${showA ? 186 : 98})"><text x="10" y="14" fill="#4dd8ff" font-size="11">SHARD B</text>
      <polygon points="48,22 68,30 64,54 48,66 32,54 28,30" fill="none" stroke="#e4eef7" stroke-width="2"/>
      <polyline points="42,26 52,38 40,48 54,58" fill="none" stroke="#ff8a96" stroke-width="1.5"/>
      <circle cx="48" cy="61" r="2.5" fill="#4dd8ff"/>
      <text x="28" y="80" fill="#e4eef7" font-size="10">SHIELD</text>
      <polygon points="154,56 160,30 174,44 188,30 194,56" fill="#e4eef7"/><text x="156" y="80" fill="#e4eef7" font-size="10">CROWN</text></g>`;
    const h = showA && showB ? 276 : 186;
    return `<svg viewBox="0 0 280 ${h}" class="ldg-svg" role="img" aria-label="Greer balance beam and seal shards">${shardC}${showA ? shardA : ''}${showB ? shardB : ''}</svg>`;
  }
  if (pageId === 'park') {
    const shardC = `<g><text x="10" y="16" fill="#9fb6c9" font-size="11">SHARD C (SHARED)</text>
      <rect x="44" y="28" width="44" height="44" rx="8" fill="none" stroke="#e4eef7" stroke-width="2"/>
      <circle cx="66" cy="50" r="10" fill="none" stroke="#4dd8ff" stroke-width="1.5" stroke-dasharray="3 2"/>
      <line x1="98" y1="50" x2="148" y2="50" stroke="#4dd8ff" stroke-width="2"/>
      <polygon points="148,45 158,50 148,55" fill="#4dd8ff"/>
      <text x="166" y="54" fill="#9fb6c9" font-size="10">OUTWARD</text></g>`;
    const shardA = `<g transform="translate(0,86)"><text x="10" y="14" fill="#4dd8ff" font-size="11">SHARD A</text>
      <rect x="30" y="24" width="32" height="24" fill="#e4eef7"/><text x="70" y="40" fill="#9fb6c9" font-size="10">&lt;- IN</text>
      <text x="26" y="64" fill="#e4eef7" font-size="10">BUCKLE</text>
      <polygon points="166,24 182,36 166,48 150,36" fill="none" stroke="#e4eef7" stroke-width="2"/><text x="190" y="40" fill="#9fb6c9" font-size="10">&lt;- IN</text>
      <text x="148" y="64" fill="#e4eef7" font-size="10">CHARM</text></g>`;
    const shardB = `<g transform="translate(0,${showA ? 162 : 86})"><text x="10" y="14" fill="#4dd8ff" font-size="11">SHARD B</text>
      <circle cx="48" cy="40" r="18" fill="none" stroke="#9fb6c9" stroke-width="1.5"/><rect x="41" y="30" width="14" height="20" fill="#e4eef7"/>
      <text x="34" y="70" fill="#e4eef7" font-size="10">VIAL</text>
      <rect x="150" y="32" width="32" height="12" fill="none" stroke="#e4eef7" stroke-width="2"/>
      <line x1="188" y1="38" x2="218" y2="38" stroke="#4dd8ff" stroke-width="2"/><polygon points="218,34 226,38 218,42" fill="#4dd8ff"/>
      <text x="150" y="70" fill="#e4eef7" font-size="10">CHALK</text></g>`;
    const h = showA && showB ? 244 : 168;
    return `<svg viewBox="0 0 280 ${h}" class="ldg-svg" role="img" aria-label="Park open palm and seal shards">${shardC}${showA ? shardA : ''}${showB ? shardB : ''}</svg>`;
  }
  const shardC = `<g><text x="10" y="16" fill="#9fb6c9" font-size="11">SHARD C (SHARED)</text>
    <text x="10" y="34" fill="#e4eef7" font-size="10">${safePromise}</text>
    <text x="10" y="54" fill="#ff8a96" font-size="10">PAST = SPLIT</text>
    <text x="128" y="54" fill="#4dd8ff" font-size="10">KEPT = WHOLE</text></g>`;
  const shardA = `<g transform="translate(0,68)"><text x="10" y="14" fill="#4dd8ff" font-size="11">SHARD A</text>
    <path d="M 28 60 L 28 36 A 20 20 0 0 1 68 36 L 68 60" fill="none" stroke="#e4eef7" stroke-width="2"/>
    <circle cx="42" cy="48" r="4" fill="#4dd8ff"/><circle cx="54" cy="48" r="4" fill="#4dd8ff"/>
    <text x="28" y="76" fill="#e4eef7" font-size="10">SEAL I</text>
    <line x1="158" y1="24" x2="158" y2="56" stroke="#ff8a96" stroke-width="2" stroke-dasharray="6 4"/>
    <circle cx="176" cy="48" r="6" fill="#e4eef7"/><circle cx="190" cy="48" r="6" fill="#e4eef7"/>
    <text x="156" y="76" fill="#e4eef7" font-size="10">SEAL II</text></g>`;
  const shardB = `<g transform="translate(0,${showA ? 156 : 68})"><text x="10" y="14" fill="#4dd8ff" font-size="11">SHARD B</text>
    <circle cx="48" cy="42" r="18" fill="none" stroke="#e4eef7" stroke-width="2"/>
    <circle cx="48" cy="42" r="7" fill="none" stroke="#9fb6c9" stroke-width="2"/>
    <text x="26" y="76" fill="#e4eef7" font-size="10">SEAL III</text>
    <polyline points="154,54 170,30 186,54" fill="none" stroke="#ff8a96" stroke-width="2" stroke-dasharray="5 3"/>
    <text x="152" y="76" fill="#e4eef7" font-size="10">SEAL IV</text></g>`;
  const h = showA && showB ? 246 : 158;
  return `<svg viewBox="0 0 280 ${h}" class="ldg-svg" role="img" aria-label="Mara promise key and seal shards">${shardC}${showA ? shardA : ''}${showB ? shardB : ''}</svg>`;
}

function escapeSvgText(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`;
}
