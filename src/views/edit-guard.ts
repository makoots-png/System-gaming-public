// edit-guard.ts: ephemeral live-play guard for destructive delete controls.
// Starts off, never persists across reloads, and resets off on route or sub-tab change so live play stays safe.
import type { App } from './app.ts';

let on = false;

/** Whether destructive delete buttons are currently revealed on screen. */
export function editModeOn(): boolean { return on; }

/** Switches edit mode on or off, syncing body[data-edit-mode] and every toggle button on the page. */
export function setEditMode(next: boolean): void {
  on = next;
  if (on) document.body.dataset.editMode = 'on';
  else delete document.body.dataset.editMode;
  for (const b of document.querySelectorAll<HTMLButtonElement>('button[data-edit-mode]')) {
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.setAttribute('aria-label', on ? 'Hide delete buttons' : 'Show delete buttons');
    b.textContent = on ? 'Done' : 'Edit';
  }
}

/** Quiet toolbar button that toggles delete-button visibility on a guarded screen. */
export function editToggleHtml(cls = '', attrs = ''): string {
  const classes = cls ? `quiet edit-toggle ${cls}` : 'quiet edit-toggle';
  const extra = attrs ? ` ${attrs}` : '';
  return `<button type="button" class="${classes}" data-edit-mode${extra} aria-pressed="${on ? 'true' : 'false'}" aria-label="${on ? 'Hide delete buttons' : 'Show delete buttons'}">${on ? 'Done' : 'Edit'}</button>`;
}

/** Wires the delegated toggle click listener and route-change auto-reset. */
export function register(app: App): void {
  document.addEventListener('click', e => {
    const b = e.target instanceof Element ? e.target.closest('button[data-edit-mode]') : null;
    if (!b) return;
    setEditMode(!on);
  });
  app.on('view', () => { if (on) setEditMode(false); });
}
