// The charts of The Ledger mission phase machine and page state machine (src/core/ledger.ts),
// walked directly through the real core steps on a one-hunter local save.
import { dayKey } from '../../src/core/day.ts';
import { parseDeviceId } from '../../src/core/ids.ts';
import { LEDGER_CHOICE_GRACE_MS, LEDGER_CHOICE_MS, LEDGER_PAGE_STATES, LEDGER_PHASES } from '../../src/core/ledger-types.ts';
import type { LedgerPageState, LedgerPhase } from '../../src/core/ledger-types.ts';
import {
  ledgerEnd,
  ledgerLeaveDark,
  ledgerNextPage,
  ledgerRecordStance,
  ledgerRuleReading,
  ledgerTimeout,
  ledgerUndo,
  ledgerWipe,
  sealHall,
  startLedger,
} from '../../src/core/ledger.ts';
import { RULES } from '../../src/core/rules.ts';
import { createHunter, newSave } from '../../src/core/save.ts';
import type { Save } from '../../src/core/save.ts';
import { isRefused } from '../../src/core/save-step.ts';
import { bfs, machine } from '../statecharts.ts';

const AT = '2026-11-29T12:00:00.000Z';
const AT_DUE = new Date(Date.parse(AT) + LEDGER_CHOICE_MS + LEDGER_CHOICE_GRACE_MS).toISOString();
const TODAY = dayKey(new Date(AT), 0);
const GM_DEV = parseDeviceId('d-gm1')!;

function baseSave(): { readonly save: Save; readonly hid: string } {
  const s0 = newSave(GM_DEV);
  const gm: Save = { ...s0, settings: { ...s0.settings, mode: 'gm', sync: { ...s0.settings.sync, room: null } } };
  const c = createHunter(gm, 'Aria', RULES, new Date(AT));
  return { save: c.save, hid: c.hunter.id };
}

type PhaseEv = 'start' | 'seal' | 'fails' | 'next' | 'sera-sign' | 'leave-dark' | 'wipe' | 'end';

const PHASE_LABEL: { readonly [K in LedgerPhase | 'none']: string } = {
  none: 'No run',
  cannery: 'Cannery',
  hall: 'Hall',
  dark: 'Dark room',
  pier: 'Pier',
  wipe: 'Wipe',
};

function phaseStep(e: PhaseEv): string {
  switch (e) {
    case 'start': return 'GM starts The Ledger';
    case 'seal': return 'GM seals the hall';
    case 'fails': return 'GM rules reading failed';
    case 'next': return 'GM opens next page';
    case 'sera-sign': return 'all seats seal Page 4 (Sera)';
    case 'leave-dark': return 'GM moves to pier';
    case 'wipe': return 'GM marks party wipe';
    case 'end': return 'GM ends or resets run';
  }
}

export const ledgerPhase = machine<Save, PhaseEv>({
  name: 'The Ledger mission phase',
  walked: 'Every mission phase reachable from no run on a one-hunter save by stepping through startLedger, sealHall, ledgerRuleReading, ledgerNextPage, ledgerRecordStance, ledgerLeaveDark, ledgerWipe, and ledgerEnd.',
  walk: () => {
    const { save: start, hid } = baseSave();
    return bfs<Save, PhaseEv>(
      [start],
      s => {
        const out: { event: PhaseEv; to: Save }[] = [];
        const run = s.ledger;
        if (!run) {
          out.push({ event: 'start', to: startLedger(s, { at: AT, room: null, R: RULES, seats: [{ key: hid, name: 'Aria' }] }).save });
          return out;
        }
        const sealed = sealHall(s, { at: AT, R: RULES });
        if (!isRefused(sealed)) out.push({ event: 'seal', to: sealed });
        const failed = ledgerRuleReading(s, { ruling: 'fails', at: AT, R: RULES });
        if (!isRefused(failed)) out.push({ event: 'fails', to: failed });
        const next = ledgerNextPage(s, { at: AT, R: RULES });
        if (!isRefused(next)) out.push({ event: 'next', to: next });
        if (run.phase === 'hall' && run.currentPage === 3) {
          const signed = ledgerRecordStance(s, { at: AT, today: TODAY, R: RULES, hunterKey: hid, stance: 'sign' });
          if (!isRefused(signed)) out.push({ event: 'sera-sign', to: signed });
        }
        const pier = ledgerLeaveDark(s, { at: AT, R: RULES });
        if (!isRefused(pier)) out.push({ event: 'leave-dark', to: pier });
        const wiped = ledgerWipe(s, { at: AT, R: RULES });
        if (!isRefused(wiped)) out.push({ event: 'wipe', to: wiped });
        const ended = ledgerEnd(s, { at: AT, R: RULES });
        if (ended.ledger === null) out.push({ event: 'end', to: ended });
        return out;
      },
      s => {
        const run = s.ledger;
        if (!run) return 'none';
        if (run.phase === 'hall') return `hall:${run.currentPage}:${run.pages[run.currentPage]!.state}`;
        return run.phase;
      },
    );
  },
  kinds: ['none', ...LEDGER_PHASES],
  kindsOf: s => [s.ledger ? s.ledger.phase : 'none'],
  views: [{
    title: 'The Ledger mission phases',
    note: 'A run moves from Cannery to Hall when sealed, to Dark room automatically when every seat seals Page 4 (Sera), and to Pier when the GM leaves the dark room. Marking a party wipe moves any active phase to Wipe. Ending or resetting drops Save.ledger back to null.',
    hides: '',
    state: s => PHASE_LABEL[s.ledger ? s.ledger.phase : 'none'],
    step: phaseStep,
  }],
  where: [
    ['The union', '`LedgerPhase`, `LEDGER_PHASES`, and `LedgerRun` in `src/core/ledger-types.ts`'],
    ['What changes it', '`startLedger`, `sealHall`, `ledgerRecordStance`, `ledgerLeaveDark`, `ledgerWipe`, and `ledgerEnd` in `src/core/ledger.ts`'],
    ['Who calls it', '`src/views/ledger.js` (GM Ledger section and sealed player `ledgerStance` events)'],
    ['The test to copy', '`tests/ledger.test.ts` and `tests/e2e/ledger.e2e.ts`'],
    ['The recipe', 'docs/guide/feats-stories.md ("The Ledger") and docs/guide/machines.md'],
  ],
});

type PageEv = 'open' | 'holds' | 'fails' | 'seal-stance' | 'timeout' | 'undo';

const PAGE_LABEL: { readonly [K in LedgerPageState]: string } = {
  pending: 'Pending',
  reading: 'Reading',
  verdict: 'Isolation (verdict)',
  resolved: 'Resolved',
};

function pageStep(e: PageEv): string {
  switch (e) {
    case 'open': return 'GM opens page';
    case 'holds': return 'GM rules reading holds (starts 45 s timer)';
    case 'fails': return 'GM rules reading fails';
    case 'seal-stance': return 'all seats seal stance (auto-opens next veteran reading)';
    case 'timeout': return '45 s timer expires after grace (records Refuse)';
    case 'undo': return 'GM undoes ruling before any stance seals';
  }
}

export const ledgerPage = machine<Save, PageEv>({
  name: 'A Ledger veteran page',
  walked: 'Every page state of Page 2 (Jin-ho Park) reachable from sealing the hall through ledgerNextPage, ledgerRuleReading, ledgerRecordStance, ledgerTimeout, and ledgerUndo.',
  walk: () => {
    const { save: s0, hid } = baseSave();
    const started = startLedger(s0, { at: AT, room: null, R: RULES, seats: [{ key: hid, name: 'Aria' }] }).save;
    const sealed = sealHall(started, { at: AT, R: RULES });
    if (isRefused(sealed)) throw new Error('ledgerPage chart failed to seal hall');
    const p0Failed = ledgerRuleReading(sealed, { ruling: 'fails', at: AT, R: RULES });
    if (isRefused(p0Failed)) throw new Error('ledgerPage chart failed to resolve page 0');
    return bfs<Save, PageEv>(
      [p0Failed],
      s => {
        const out: { event: PageEv; to: Save }[] = [];
        const run = s.ledger;
        if (!run || run.phase !== 'hall') return out;
        if (run.currentPage === 0) {
          const opened = ledgerNextPage(s, { at: AT, R: RULES });
          if (!isRefused(opened)) out.push({ event: 'open', to: opened });
          return out;
        }
        if (run.currentPage !== 1) return out;
        const held = ledgerRuleReading(s, { ruling: 'holds', at: AT, R: RULES });
        if (!isRefused(held)) out.push({ event: 'holds', to: held });
        const failed = ledgerRuleReading(s, { ruling: 'fails', at: AT, R: RULES });
        if (!isRefused(failed)) out.push({ event: 'fails', to: failed });
        const sealedStance = ledgerRecordStance(s, { at: AT, today: TODAY, R: RULES, hunterKey: hid, stance: 'sign' });
        if (!isRefused(sealedStance)) out.push({ event: 'seal-stance', to: sealedStance });
        const timedOut = ledgerTimeout(s, { at: AT_DUE, today: TODAY, R: RULES });
        if (!isRefused(timedOut)) out.push({ event: 'timeout', to: timedOut });
        const undone = ledgerUndo(s);
        if (!isRefused(undone)) out.push({ event: 'undo', to: undone });
        return out;
      },
      s => {
        const run = s.ledger!;
        const p = run.pages[1];
        return `${run.currentPage}:${p.state}:${p.outcome}:${Object.keys(p.stances).length}:${Boolean(run.undo)}`;
      },
    );
  },
  kinds: LEDGER_PAGE_STATES,
  kindsOf: s => [s.ledger!.pages[1].state],
  views: [{
    title: 'A Ledger veteran page in the hall',
    note: 'Veteran pages (Greer, Park, Mara) move from Pending to Reading when opened, then either to Isolation (verdict) on Holds with a 45 s timer or directly to Resolved (not offered) on Fails. Once all seated hunters seal a stance or the timer expires after grace (`ledgerTimeout`), the page resolves automatically and clears undo; Greer and Park also open the next veteran reading in the same write. Page 4 (Sera) skips Reading and opens directly in Isolation on the GM Open next page tap.',
    hides: '',
    state: s => PAGE_LABEL[s.ledger!.pages[1].state],
    step: pageStep,
  }],
  where: [
    ['The union', '`LedgerPageState`, `LEDGER_PAGE_STATES`, and `LedgerPage` in `src/core/ledger-types.ts`'],
    ['What changes it', '`sealHall`, `ledgerNextPage`, `ledgerRuleReading`, `ledgerRecordStance`, `ledgerTimeout`, and `ledgerUndo` in `src/core/ledger.ts`'],
    ['Who calls it', '`src/views/ledger.js` (GM page controls, GM deadline timer, and sealed player `ledgerStance` events)'],
    ['The test to copy', '`tests/ledger.test.ts` and `tests/e2e/ledger.e2e.ts`'],
    ['The recipe', 'docs/guide/feats-stories.md ("The Ledger") and docs/guide/machines.md'],
  ],
});
