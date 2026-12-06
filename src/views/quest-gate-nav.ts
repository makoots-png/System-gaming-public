// quest-gate-nav.ts: shared Quests | Gates segmented header for quests.js and gates.js.
// Plain hash links (#/quests and #/gates) with zero module-level state and no route state of its own.

/** Shared styles for the Quests | Gates segmented header, matching `.seg` and desktop density (`--ctl-h`). */
export const QUEST_GATE_NAV_CSS = `
.qg-nav{margin:0 0 12px}
.qg-link{
  flex:1 1 0;display:inline-flex;align-items:center;justify-content:center;min-height:var(--ctl-h);padding:4px 11px;
  font-family:var(--font-display);font-weight:600;letter-spacing:.04em;font-size:var(--fs-13);text-decoration:none;
  background:#152945;color:#e6f1ff;border:1px solid #294c73;border-radius:var(--radius-2);text-align:center;
}
@media (hover:hover){
  .qg-link:hover{background:#1b3559;border-color:var(--cyan);color:var(--ice);box-shadow:none}
}
.qg-link[aria-current=page],.qg-nav .qg-link[aria-current=page]:hover{background:var(--cyan);border-color:var(--cyan);color:var(--ground);font-weight:700;box-shadow:none}
@media (min-width:1100px){
  .qg-nav{width:fit-content}
  .qg-link{flex:0 0 auto;min-width:108px;padding:4px 18px}
}
`;

/** Registers the shared Quests | Gates segmented header styles once. */
export function questGateNavCss(css: (id: string, text: string) => void): void {
  css('quest-gate-nav', QUEST_GATE_NAV_CSS);
}

/** Renders the shared Quests | Gates segmented header with `current` marked as the current page. */
export function questGateNavHtml(current: 'quests' | 'gates'): string {
  return `<nav class="qg-nav seg" aria-label="Quests and Gates" data-qg-nav><a href="#/quests" class="qg-link" data-qg="quests"${current === 'quests' ? ' aria-current="page"' : ''}>Quests</a><a href="#/gates" class="qg-link" data-qg="gates"${current === 'gates' ? ' aria-current="page"' : ''}>Gates</a></nav>`;
}
