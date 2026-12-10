// room-backup.ts: pure rules and copy for saving and restoring the GM's campaign backup in the room store (F28).
// Builds the key-stripped campaign snapshot, prepares a restored save for its room, compares dates so a restore
// over a newer local save shows both dates and asks, and owns all player- and GM-facing words for the flow.
import type { RoomCode } from './ids.ts';
import type { BackupMeta, BackupReason, StoredBackup } from './protocol.ts';
import { exportedSave } from './save.ts';
import type { Save } from './save.ts';
import { atSync } from './save-step.ts';

/** Why uploading a room campaign backup failed (`sync.backupRoom`). */
export const BACKUP_SAVE_ERRORS = ['notGm', 'readOnly', 'offline', 'tooLarge', 'badBackup', 'server'] as const;
export type BackupSaveError = (typeof BACKUP_SAVE_ERRORS)[number];

/** Result of uploading the GM's campaign to the room store (`sync.backupRoom`). */
export type BackupSaveResult =
  | { readonly ok: true; readonly backup: BackupMeta }
  | { readonly ok: false; readonly kind: BackupSaveError };

/** Why fetching the room's campaign backup failed (`sync.fetchRoomBackup`). */
export const BACKUP_FETCH_ERRORS = ['notGm', 'readOnly', 'offline', 'noBackup', 'badBackup', 'server'] as const;
export type BackupFetchError = (typeof BACKUP_FETCH_ERRORS)[number];

/** Result of fetching the GM's campaign backup from the room store (`sync.fetchRoomBackup`). */
export type BackupFetchResult =
  | { readonly ok: true; readonly code: RoomCode; readonly backup: StoredBackup }
  | { readonly ok: false; readonly kind: BackupFetchError };

/** Comparison between this device's current save and the room's stored campaign backup before restoring. */
export type RestoreComparison = {
  readonly localAt: string | null;
  readonly backupAt: string;
  readonly localNewer: boolean;
  readonly localSession: number;
  readonly backupSession: number;
  readonly localHunters: number;
  readonly backupHunters: number;
  readonly localGates: number;
  readonly backupGates: number;
  readonly backupHunterNames: readonly string[];
  readonly localFightRunning: boolean;
  readonly reason: BackupReason;
};

/**
 * Builds the key-stripped campaign payload sent to `PUT /api/rooms/:code/backup`: `exportedSave(save, false)` with
 * `savedAt` stamped to `nowIso` so the backup carries the exact save time even before a deferred storage flush runs.
 * Never carries `deviceId`, `deviceToken`, `gmKey`, `gmKeys`, or `catalogKeys`.
 */
export function campaignBackupData(save: Save, nowIso: string): Record<string, unknown> {
  return { ...exportedSave(save, false), savedAt: nowIso };
}

/**
 * Prepares a parsed room backup save for `store.importSave` in room `code`: ensures the restored campaign stays bound
 * to `code` as GM (`mode: 'gm'`, `onboarded: true`) so `keepPhone` merges this device's GM key and reconnects cleanly.
 */
export function preparedRestoreSave(backupSave: Save, code: RoomCode): Save {
  const withRoom = atSync(sy => ({ ...sy, room: code }))(backupSave);
  return {
    ...withRoom,
    settings: {
      ...withRoom.settings,
      mode: 'gm',
      onboarded: true,
    },
  };
}

/**
 * Compares the current device's save against the room's stored backup so the restore confirmation dialog can show
 * both timestamps, both summaries, and a danger warning whenever this device's save is newer than the room backup.
 * Compares and displays `localSave.savedAt` against `backupSave.savedAt` (falling back to `meta.at` only when
 * `backupSave.savedAt` is missing or invalid) so both displayed timestamps match the warning check.
 */
export function restoreComparison(localSave: Save, meta: BackupMeta, backupSave: Save): RestoreComparison {
  const localRaw = typeof localSave.savedAt === 'string' && localSave.savedAt ? localSave.savedAt : null;
  const localMs = localRaw ? Date.parse(localRaw) : NaN;
  const backupSavedRaw = typeof backupSave.savedAt === 'string' && backupSave.savedAt ? backupSave.savedAt : null;
  const backupSavedMs = backupSavedRaw ? Date.parse(backupSavedRaw) : NaN;
  const backupMs = Number.isFinite(backupSavedMs) ? backupSavedMs : Date.parse(meta.at);
  const backupAt = Number.isFinite(backupSavedMs) ? backupSavedRaw! : meta.at;
  const localAt = Number.isFinite(localMs) ? localRaw : null;
  const localNewer = localAt !== null && Number.isFinite(backupMs) && localMs > backupMs;
  return {
    localAt,
    backupAt,
    localNewer,
    localSession: localSave.world.session,
    backupSession: backupSave.world.session,
    localHunters: localSave.hunters.length,
    backupHunters: backupSave.hunters.length,
    localGates: localSave.gates.length,
    backupGates: backupSave.gates.length,
    backupHunterNames: backupSave.hunters.map(h => h.name),
    localFightRunning: localSave.fight !== null && localSave.fight.phase !== 'ended',
    reason: meta.reason,
  };
}

const REASON_LABELS: { readonly [R in BackupReason]: string } = {
  'session-start': 'Session start',
  'session-end': 'Session end',
  manual: 'Manual',
};

/** Plain label for why a room campaign backup was saved. */
export const backupReasonLabel = (reason: BackupReason): string => REASON_LABELS[reason];

/** Formats a byte count for the Room backup summary line. */
export const backupSizeLabel = (bytes: number): string =>
  bytes >= 1048576 ? `${(bytes / 1048576).toFixed(2)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

const countWord = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** Plain-English words for the GM Room backup card and restore dialogs. */
export const BACKUP_WORDS = {
  heading: 'Campaign backup',
  noneYet: 'No room backup saved yet. A backup saves to the room when you start a session or end the night.',
  backupBtn: 'Back up to room',
  restoreBtn: 'Restore from room',
  backedUpToast: 'Campaign backed up to the room.',
  restoredToast: 'Campaign restored from the room backup. Your previous save is kept in local backups.',
  keyHint: 'Keep this room code and GM key somewhere safe. You can use them on any device to reopen this room as GM and restore the room backup.',
  rejoinHint: 'Rejoin with your room code and GM key to run the room or restore a saved campaign backup.',
  sessionSaved: 'A copy was saved to the room.',
  unbackedTitle: 'No local backup saved',
  unbackedBody: 'Storage is full, so your current save could not be backed up on this device first. Restore anyway?',
  unbackedConfirm: 'Restore without local backup',
  summary(meta: BackupMeta, fmtDate: (iso: string) => string): string {
    const label = backupReasonLabel(meta.reason);
    const ses = meta.session > 0 ? `Session ${meta.session} (${label})` : label;
    return `Last room backup: ${ses}, ${fmtDate(meta.at)} (${backupSizeLabel(meta.bytes)}).`;
  },
} as const;

const SAVE_ERROR_WORDS: { readonly [K in BackupSaveError]: string } = {
  notGm: 'Only the GM of a live room can save a room backup.',
  readOnly: 'Saving is paused in this tab. Reload and try again.',
  offline: 'Could not reach the room to save the backup. Check your connection and try again.',
  tooLarge: 'This campaign is over the 1 MB room backup limit. Export a local file from Settings instead.',
  badBackup: 'Could not save the room backup. Export a local file from Settings instead.',
  server: 'The room returned an error while saving the backup. Try again.',
};

/** Plain words for why uploading a room campaign backup failed. */
export const backupSaveErrorWords = (kind: BackupSaveError): string => SAVE_ERROR_WORDS[kind];

const FETCH_ERROR_WORDS: { readonly [K in BackupFetchError]: string } = {
  notGm: 'Only the GM of a live room can restore a room backup.',
  readOnly: 'Saving is paused in this tab. Reload and try again.',
  offline: 'Could not reach the room. Check your connection and try again.',
  noBackup: 'There is no campaign backup saved in this room yet.',
  badBackup: 'The saved room backup could not be read.',
  server: 'The room returned an error while loading the backup. Try again.',
};

/** Plain words for why loading a room campaign backup failed. */
export const backupFetchErrorWords = (kind: BackupFetchError): string => FETCH_ERROR_WORDS[kind];

/** Confirmation dialog copy for restoring a room backup, showing both dates and warning when the local save is newer. */
export function restoreConfirmCopy(
  check: RestoreComparison,
  fmtDate: (iso: string) => string,
): { readonly title: string; readonly body: string; readonly lines: readonly string[]; readonly confirmLabel: string } {
  const backupDate = fmtDate(check.backupAt);
  const localDate = check.localAt ? fmtDate(check.localAt) : 'Not saved yet';
  const reason = backupReasonLabel(check.reason);
  const names = check.backupHunterNames.length
    ? ` (${check.backupHunterNames.slice(0, 6).join(', ')}${check.backupHunterNames.length > 6 ? ', ...' : ''})`
    : '';
  const lines = [
    `Room backup: Session ${check.backupSession} (${reason}), ${backupDate}`,
    `Backup contents: ${countWord(check.backupHunters, 'hunter', 'hunters')}${names}, ${countWord(check.backupGates, 'gate', 'gates')}`,
    `This device: Session ${check.localSession}, ${localDate} (${countWord(check.localHunters, 'hunter', 'hunters')}, ${countWord(check.localGates, 'gate', 'gates')})`,
    ...(check.localFightRunning ? ['A fight is running now. Restoring ends or rewinds that fight for the room.'] : []),
  ];
  if (check.localNewer) {
    return {
      title: 'Restore older room backup?',
      body: `This device was saved on ${localDate}, which is newer than the room backup from ${backupDate}. Restoring replaces this device's campaign with the older room backup. Your current save is backed up on this device first.`,
      lines,
      confirmLabel: 'Restore older backup',
    };
  }
  return {
    title: 'Restore campaign from room?',
    body: `Replace this device's campaign with the room backup from ${backupDate}? Your current save is backed up on this device first.`,
    lines,
    confirmLabel: 'Restore campaign',
  };
}
