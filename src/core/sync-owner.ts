// sync-owner.ts: ownership table for every field of `SyncSettings` (campaign, phone, or key). Pure.
// A leaf module so `save.ts` (`exportedSave`, `keepPhone`) and `protocol.ts` (`parseBackupData`) both read the one
// table: protocol.ts cannot load save.ts, which loads applied.ts, which loads protocol.ts.
import type { SyncSettings } from './save.ts';

/**
 * Whose each field of the sync settings is (docs/agent-handoff/audit/notes-sync-3.md). `campaign`: the room the campaign
 * plays in, its place there and the hunter it sends, which a file or room backup carries and a save swapped in brings.
 * `phone`: this phone's identity to the room and its dealings with rooms under it (the room knows a hunter as this device
 * and the hunter's id), never in a file or room backup and kept across every swap. `key`: a GM or catalog key, this
 * phone's credential, in a file only when asked (never in a room backup) and merged into the ring on a swap (`keepPhone`).
 * Removing or re-owning a `'campaign'` field makes the server refuse stored backups that carry it (`server.ts:645`,
 * `parseBackupData`), so any such change needs a migration of `room_backups`.
 * A new field does not typecheck until it has an owner.
 */
export const SYNC_OWNER: { readonly [K in keyof SyncSettings]-?: 'campaign' | 'phone' | 'key' } = {
  room: 'campaign', cursor: 'campaign', lastRoom: 'campaign', boundHunterId: 'campaign',
  gmKey: 'key', gmKeys: 'key', catalogKeys: 'key',
  deviceToken: 'phone', serverOk: 'phone', joined: 'phone', outbox: 'phone', held: 'phone', applied: 'phone', heard: 'phone', asked: 'phone', offers: 'phone', seen: 'phone',
  weights: 'phone', words: 'phone', pending: 'phone', catalogSent: 'phone',
};
