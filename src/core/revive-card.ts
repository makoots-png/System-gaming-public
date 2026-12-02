// revive-card.ts: the revive ladder Pim Aldous reads off a card at the Halfway House, built from the rules so the
// gold, debt and crystal numbers follow the campaign's Rules. Shared by the starter story notes and the GM's
// Session 1 hooks. GM-facing only.
import { debtPayoffClears, raiseOwes } from './hunter/revive-standing.ts';
import { RULES, priceBaseOf } from './rules.ts';
import type { Rules } from './rules.ts';

/** The revive ladder line Pim reads off the card, with numbers from `R`. */
export function reviveCardLine(R: Rules = RULES): string {
  const eBase = priceBaseOf(R, 'E');
  const eDebt = raiseOwes('debt', 'E', R);
  const eDebtClears = debtPayoffClears(eDebt, 'E', R);
  const eCrystal = Math.round(R.revivePrices * eBase);
  const debtText = eDebtClears !== null
    ? `${eDebt.toLocaleString('en-US')} gold in debt (about ${eDebtClears} E-rank clear${eDebtClears === 1 ? '' : 's'} to pay off)`
    : `${eDebt.toLocaleString('en-US')} gold in debt`;
  return `Revive ladder (Pim reads the card): first return within an hour is free (takes a memory), second puts you ${debtText}, and third and after need a pre-bought ${eCrystal.toLocaleString('en-US')}-gold Resurrection Crystal within an hour (gold after death does not help). None of it works on anyone who never awakened.`;
}
