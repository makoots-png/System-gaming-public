// cue.ts: GM-only cue data types and branded KeptText. Pure.
// Never imported by protocol.ts, room-events.ts, hunter.ts, journal.ts, or any player view (enforced by tests/lint.test.ts).
// The type boundary prevents a `KeptText` (GM-only text) from being passed as a `ShownText` (player-safe card text).
import { shownText } from './card.ts';
import type { CardKind, CardSkin, NpcCardStatus, ShownText, WireCard } from './card.ts';
import type { Brand, CardId, FactKey } from './ids.ts';
import type { IconKey } from './registry/icons.ts';

/** Branded GM-only text (cues, reminders, what to leave unsaid). Cannot be assigned to `ShownText`. */
export type KeptText = Brand<string, 'KeptText'>;

/** Brands GM-only text as `KeptText`. */
export const keptText = (value: string): KeptText => value as KeptText;

/** Player-safe card template attached to a GM cue. Every field is `ShownText` or a safe enum/key. */
export type CueCard = {
  readonly kind: CardKind;
  readonly skin: CardSkin;
  readonly title: ShownText;
  readonly tag?: ShownText;
  readonly voice?: ShownText;
  readonly art?: IconKey;
  readonly npcStatus?: NpcCardStatus;
  readonly body: ShownText;
  readonly lines: readonly ShownText[];
  readonly private: boolean;
};

/**
 * A cue is the GM-only half of a beat: what to say, what to leave unsaid, and optionally a player-safe card half
 * (`card: null` for aloud-only cues such as the crying man, Sera favor, poem answers, and head tilt).
 * `factKeys` stay on the GM save when the card is sent (Reserve 2) and never appear on `WireCard`.
 */
export type Cue = {
  readonly id: string;
  readonly title: KeptText;
  readonly lines: readonly KeptText[];
  readonly leaveUnsaid: readonly KeptText[];
  readonly card: CueCard | null;
  readonly factKeys: readonly FactKey[];
};

/**
 * Projects a cue's player-safe `CueCard` into a `WireCard` ready to send on the wire.
 * Explicitly drops all GM-only fields (`lines`, `leaveUnsaid`, `factKeys`).
 * Returns `null` if the cue is aloud-only (`cue.card === null`).
 */
export function cueToWireCard(cue: Cue, id: CardId, opts?: { readonly private?: boolean }): WireCard | null {
  const c = cue.card;
  if (!c) return null;
  return {
    id,
    kind: c.kind,
    skin: c.skin,
    title: shownText(c.title),
    ...(c.tag !== undefined ? { tag: shownText(c.tag) } : {}),
    ...(c.voice !== undefined ? { voice: shownText(c.voice) } : {}),
    ...(c.art !== undefined ? { art: c.art } : {}),
    ...(c.npcStatus !== undefined ? { npcStatus: c.npcStatus } : {}),
    private: opts?.private ?? c.private,
    sealed: false,
    body: shownText(c.body),
    lines: c.lines.map(l => shownText(l)),
  };
}
