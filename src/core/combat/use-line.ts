// use-line.ts: the sentence a use writes to the fight's log, the one place its words are built from its values (voice.md
// section 7: an outcome line is one function that takes the numbers). The log line, the room doc's copy of it and the
// line over the battle map all read it, so the GM and every player read the same words. Pure.
import type { Avoid, Outcome } from './ability-types.ts';

/**
 * Who used what, and how: on its turn (`used`), made to by the GM out of its turn (`forced`), or a channel that went off
 * at its charge (`charge`).
 */
export type UseHead = { readonly user: string; readonly ability: string; readonly how: 'used' | 'forced' | { readonly charge: number } };
/** What a use did to one body: its name, where it ended against the use, whether it was a crit, the amount and its kind. */
export type UseOutcome = { readonly target: string; readonly self: boolean } & Pick<Outcome, 'avoid' | 'crit' | 'dealt' | 'type'>;

/** "a", "a and b", "a, b, and c". */
const listed = (xs: readonly string[]): string =>
  xs.length <= 2 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')}, and ${xs[xs.length - 1]!}`;

/** Who used what, as the start of the sentence: "Kai used Strike", "Kai used Strike (GM)", "Kai released Fireball at charge 3". */
function head(h: UseHead): string {
  if (h.how === 'used') return `${h.user} used ${h.ability}`;
  if (h.how === 'forced') return `${h.user} used ${h.ability} (GM)`;
  return `${h.user} released ${h.ability} at charge ${h.how.charge}`;
}

/** What the use did to one body it reached, as its verb and the rest of the phrase; null for a body that got out of it or resisted it. */
function didTo(t: UseOutcome): { readonly verb: string; readonly rest: string } | null {
  const caught: readonly Avoid[] = ['caught', 'ring'];
  if (!caught.includes(t.avoid)) return null;
  const ring = t.avoid === 'ring' ? ' in the outer ring' : '';
  const crit = t.crit ? ' (critical hit)' : '';
  if (t.type === 'heal') return { verb: 'healed', rest: `${t.target}${ring} for ${t.dealt}${crit}` };
  if (t.type === 'shield') return { verb: 'shielded', rest: `${t.target}${ring} for ${t.dealt}${crit}` };
  if (t.type === null) return { verb: 'reached', rest: `${t.target}${ring}${crit}` };
  return { verb: 'hit', rest: `${t.target}${ring} for ${t.dealt}${crit}` };
}
/** The phrases in order, a verb said once for a run of phrases that share it: "hit A for 9 and B in the outer ring for 4". */
const phrased = (did: readonly { readonly verb: string; readonly rest: string }[]): string[] =>
  did.map((d, i) => (i > 0 && did[i - 1]!.verb === d.verb ? d.rest : `${d.verb} ${d.rest}`));

/**
 * The sentence of one use, from what it did to each body (`told`, in the order it landed): who used what, then what it
 * did to each body it reached ("Kai used Strike and hit Cave Rat A for 9."), a use with no amount on the bodies it
 * reached naming them ("Kai used Taunt on Cave Rat A."), then the bodies that dodged or resisted it ("Cave Rat B dodged
 * it."). A use aimed at a place or a body that reached nobody says so ("and hit nobody"); one with no target, such as a
 * rise, or only on its own user with no amount, is told as used ("Kai used Stealth.").
 */
export function useSentence(h: UseHead, told: readonly UseOutcome[], aimed: boolean): string {
  const quiet = told.filter(t => !(t.self && t.type === null && t.avoid === 'caught'));
  const did = quiet.flatMap(t => { const p = didTo(t); return p === null ? [] : [p]; });
  const dodged = quiet.filter(t => t.avoid === 'out').map(t => t.target), resisted = quiet.filter(t => t.avoid === 'resisted').map(t => t.target);
  const after = [...(dodged.length ? [`${listed(dodged)} dodged it.`] : []), ...(resisted.length ? [`${listed(resisted)} resisted it.`] : [])];
  const first = did.length && did.every(d => d.verb === 'reached') ? `${head(h)} on ${listed(did.map(d => d.rest))}.`
    : did.length ? `${head(h)} and ${listed(phrased(did))}.`
      : aimed && told.length === 0 ? `${head(h)} and hit nobody.` : `${head(h)}.`;
  return [first, ...after].join(' ');
}
