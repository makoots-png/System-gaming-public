// backup.test.ts: unit tests for room campaign backup rules, parsers, date comparisons, and copy (F28).
import { describe, expect, test } from 'bun:test';
import {
  BACKUP_FETCH_ERRORS,
  BACKUP_SAVE_ERRORS,
  BACKUP_WORDS,
  backupFetchErrorWords,
  backupReasonLabel,
  backupSaveErrorWords,
  backupSizeLabel,
  campaignBackupData,
  preparedRestoreSave,
  restoreComparison,
  restoreConfirmCopy,
} from '../src/core/room-backup.ts';
import {
  BACKUP_MAX,
  BACKUP_REASONS,
  parseBackupAnswer,
  parseBackupData,
  parseBackupMeta,
  parseBackupReason,
  parseRoomCode,
  parseRoomState,
} from '../src/core/protocol.ts';
import type { BackupMeta } from '../src/core/protocol.ts';
import { SYNC_OWNER } from '../src/core/sync-owner.ts';
import { createHunter, freshSave, keepPhone, parseSaveValue } from '../src/core/save.ts';
import type { Save } from '../src/core/save.ts';
import { RULES } from '../src/core/rules.ts';
import { parseCatalogKey } from '../src/core/ids.ts';
import type { CatalogId, CatalogKey, DeviceId, GmKey } from '../src/core/ids.ts';

const ENV = {
  now: new Date('2026-12-09T20:00:00.000Z'),
  newDeviceId: () => 'd-gm01' as DeviceId,
  newDeviceToken: () => 't'.repeat(32),
};

const CODE = parseRoomCode('ABC234')!;
const GM_KEY = 'K'.repeat(32) as GmKey;
const CAT_KEY = parseCatalogKey('ck_test_catalog_key_123456789012')!;

describe('campaign backup payload and protocol validation (F28)', () => {
  test('campaignBackupData strips phone and key secrets, stamps savedAt, and passes parseBackupData', () => {
    let s = freshSave(ENV, { onboarded: true });
    s = createHunter(s, 'Mira', RULES, ENV.now).save;
    s.settings.mode = 'gm';
    s.settings.sync.room = CODE;
    s.settings.sync.gmKey = GM_KEY;
    s.settings.sync.gmKeys = { [CODE]: GM_KEY };
    s.settings.sync.catalogKeys = { ['c1' as CatalogId]: CAT_KEY } as Record<CatalogId, CatalogKey>;
    s.world.session = 3;
    s.savedAt = '';

    const stamp = '2026-12-09T21:15:00.000Z';
    const data = campaignBackupData(s, stamp);
    expect(data.savedAt).toBe(stamp);

    const parsed = parseBackupData(data);
    expect(parsed).not.toBeNull();
    expect(parsed!.bytes).toBeGreaterThan(100);
    expect(parsed!.bytes).toBeLessThan(BACKUP_MAX);

    const settings = parsed!.data.settings as Record<string, unknown>;
    expect('deviceId' in settings).toBe(false);
    const sync = settings.sync as Record<string, unknown>;
    expect(sync.room).toBe(CODE);
    expect('deviceToken' in sync).toBe(false);
    expect('gmKey' in sync).toBe(false);
    expect('gmKeys' in sync).toBe(false);
    expect('catalogKeys' in sync).toBe(false);
  });

  test('parseBackupData rejects hunter files, missing schema, phone/key secrets, and oversized payloads', () => {
    const s = freshSave(ENV, { onboarded: true });
    const base = campaignBackupData(s, '2026-12-09T21:00:00.000Z');
    expect(parseBackupData(base)).not.toBeNull();

    // Reject single-hunter export files
    expect(parseBackupData({ ...base, kind: 'hunter' })).toBeNull();
    // Reject bad schema / missing hunters
    expect(parseBackupData({ ...base, schema: '6' })).toBeNull();
    expect(parseBackupData({ ...base, hunters: null })).toBeNull();
    // Reject every non-campaign sync field derived from SYNC_OWNER (phone and key fields) and unknown sync fields
    expect(parseBackupData({ ...base, settings: { ...(base.settings as object), deviceId: 'd-leak' } })).toBeNull();
    const baseSettings = base.settings as Record<string, unknown>;
    const baseSync = baseSettings.sync as Record<string, unknown>;
    for (const [field, owner] of Object.entries(SYNC_OWNER)) {
      const candidate = { ...base, settings: { ...baseSettings, sync: { ...baseSync, [field]: 'x' } } };
      if (owner === 'campaign') {
        expect(parseBackupData(candidate), `accepts campaign sync field ${field}`).not.toBeNull();
      } else {
        expect(parseBackupData(candidate), `rejects ${owner} sync field ${field}`).toBeNull();
      }
    }
    expect(
      parseBackupData({ ...base, settings: { ...baseSettings, sync: { ...baseSync, unknownFutureKey: 'secret' } } }),
      'rejects unknown sync fields outside SYNC_OWNER campaign set',
    ).toBeNull();
    // Reject oversized payloads past BACKUP_MAX
    const huge = { ...base, pad: 'x'.repeat(BACKUP_MAX) };
    expect(parseBackupData(huge)).toBeNull();
  });

  test('parseBackupMeta, parseBackupAnswer, and parseRoomState read valid backup metadata and reject bad input', () => {
    const s = freshSave(ENV, { onboarded: true });
    const data = campaignBackupData(s, '2026-12-09T21:00:00.000Z');
    const bytes = new TextEncoder().encode(JSON.stringify(data)).length;
    const meta: BackupMeta = { at: '2026-12-09T21:00:00.000Z', session: 2, reason: 'session-end', bytes };

    expect(parseBackupMeta(meta)).toEqual(meta);
    expect(parseBackupMeta({ ...meta, reason: 'bogus' })).toBeNull();
    expect(parseBackupMeta({ ...meta, session: -1 })).toBeNull();
    expect(parseBackupMeta({ ...meta, bytes: 0 })).toBeNull();
    expect(parseBackupMeta({ ...meta, bytes: BACKUP_MAX + 1 })).toBeNull();
    expect(parseBackupMeta({ ...meta, at: 'not-a-date' })).toBeNull();

    for (const r of BACKUP_REASONS) expect(parseBackupReason(r)).toBe(r);
    expect(parseBackupReason('other')).toBeNull();

    const full = parseBackupAnswer({ ...meta, data });
    expect(full).not.toBeNull();
    expect(full!.session).toBe(2);
    expect(full!.reason).toBe('session-end');
    expect(full!.bytes).toBe(bytes);

    const poll = parseRoomState({
      gm: true,
      now: '2026-12-09T21:05:00.000Z',
      events: [],
      next: 0,
      more: false,
      sheets: {},
      docs: {},
      backup: meta,
    });
    expect(poll?.backup).toEqual(meta);

    const samePoll = parseRoomState({
      gm: true,
      now: '2026-12-09T21:05:00.000Z',
      events: [],
      next: 0,
      more: false,
      same: true,
      tag: 'gm:1',
      backup: meta,
    });
    expect(samePoll?.backup).toEqual(meta);
  });
});

describe('restore preparation, date comparison, and copy (F28)', () => {
  test('preparedRestoreSave binds the room and GM mode so keepPhone preserves the restoring device GM key', () => {
    const backed = freshSave(ENV, { onboarded: true });
    backed.world.session = 4;
    backed.settings.mode = 'player';
    backed.settings.sync.room = null;
    const raw = campaignBackupData(backed, '2026-12-09T21:00:00.000Z');
    const parsed = parseSaveValue(raw, ENV);
    expect(parsed.kind).toBe('save');
    if (parsed.kind !== 'save') return;

    const prepared = preparedRestoreSave(parsed.save, CODE);
    expect(prepared.settings.mode).toBe('gm');
    expect(prepared.settings.onboarded).toBe(true);
    expect(prepared.settings.sync.room).toBe(CODE);

    // Simulate a wiped device that already rejoined room CODE with GM_KEY
    const wiped = freshSave({ ...ENV, newDeviceId: () => 'd-new99' as DeviceId }, { onboarded: true });
    wiped.settings.sync.room = CODE;
    wiped.settings.sync.gmKey = GM_KEY;
    wiped.settings.sync.gmKeys = { [CODE]: GM_KEY };

    const merged = keepPhone(prepared, wiped);
    expect(merged.settings.deviceId).toBe('d-new99' as DeviceId);
    expect(merged.settings.sync.room).toBe(CODE);
    expect(merged.settings.sync.gmKey).toBe(GM_KEY);
    expect(merged.settings.sync.gmKeys?.[CODE]).toBe(GM_KEY);
    expect(merged.world.session).toBe(4);
  });

  test('restoreComparison detects newer local save and restoreConfirmCopy shows both dates', () => {
    const local = freshSave(ENV, { onboarded: true });
    local.world.session = 3;
    local.savedAt = '2026-12-10T18:30:00.000Z';

    const backup = freshSave(ENV, { onboarded: true });
    backup.world.session = 2;
    backup.savedAt = '2026-12-09T22:00:00.000Z';
    const meta: BackupMeta = { at: '2026-12-09T22:00:00.000Z', session: 2, reason: 'session-end', bytes: 12345 };

    const cmp = restoreComparison(local, meta, backup);
    expect(cmp.localNewer).toBe(true);
    expect(cmp.localAt).toBe('2026-12-10T18:30:00.000Z');
    expect(cmp.backupAt).toBe('2026-12-09T22:00:00.000Z');

    const fmt = (iso: string) => iso.slice(0, 16);
    const copy = restoreConfirmCopy(cmp, fmt);
    expect(copy.title).toBe('Restore older room backup?');
    expect(copy.body).toContain('2026-12-10T18:30');
    expect(copy.body).toContain('2026-12-09T22:00');
    expect(copy.lines.some(l => l.includes('2026-12-09T22:00'))).toBe(true);
    expect(copy.lines.some(l => l.includes('2026-12-10T18:30'))).toBe(true);
    expect(copy.confirmLabel).toBe('Restore older backup');

    // Older local save does not trigger older-backup warning, still shows both dates
    local.savedAt = '2026-12-08T10:00:00.000Z';
    const cmpOlder = restoreComparison(local, meta, backup);
    expect(cmpOlder.localNewer).toBe(false);
    const copyOlder = restoreConfirmCopy(cmpOlder, fmt);
    expect(copyOlder.title).toBe('Restore campaign from room?');
    expect(copyOlder.confirmLabel).toBe('Restore campaign');
    expect(copyOlder.lines.some(l => l.includes('2026-12-08T10:00'))).toBe(true);

    // Missing savedAt is treated as not newer
    local.savedAt = '';
    expect(restoreComparison(local, meta, backup).localNewer).toBe(false);
  });

  test('restoreComparison compares and displays backupSave.savedAt (falling back to meta.at) and notes a running local fight', () => {
    const local = freshSave(ENV, { onboarded: true });
    local.savedAt = '2026-12-09T22:02:00.000Z';

    const backup = freshSave(ENV, { onboarded: true });
    backup.savedAt = '2026-12-09T22:00:00.000Z';
    // Server clock (meta.at) is 5 minutes ahead of this device's clock.
    const metaAhead: BackupMeta = { at: '2026-12-09T22:05:00.000Z', session: 2, reason: 'manual', bytes: 8000 };

    const cmpAhead = restoreComparison(local, metaAhead, backup);
    expect(cmpAhead.localNewer, 'same-device rollback still warns even when server clock meta.at is ahead').toBe(true);
    expect(cmpAhead.backupAt, 'uses backupSave.savedAt so displayed dates match the warning').toBe('2026-12-09T22:00:00.000Z');
    expect(cmpAhead.localFightRunning).toBe(false);

    // Reverse skew: server clock behind, but backupSave.savedAt is actually newer than localSave.savedAt.
    local.savedAt = '2026-12-09T21:58:00.000Z';
    const metaBehind: BackupMeta = { at: '2026-12-09T21:55:00.000Z', session: 2, reason: 'manual', bytes: 8000 };
    const cmpBehind = restoreComparison(local, metaBehind, backup);
    expect(cmpBehind.localNewer, 'newer backupSave.savedAt does not warn even when server clock meta.at is behind').toBe(false);
    expect(cmpBehind.backupAt, 'uses backupSave.savedAt so displayed dates match the warning').toBe('2026-12-09T22:00:00.000Z');

    // Falls back to meta.at only when backupSave.savedAt is missing or invalid.
    const backupNoDate = { ...backup, savedAt: '' };
    expect(restoreComparison(local, metaAhead, backupNoDate).backupAt).toBe(metaAhead.at);

    // Running or setup local fight appends the running-fight warning line; ended fight does not.
    const fmt = (iso: string) => iso.slice(0, 16);
    const localRunning = { ...local, fight: { phase: 'running' } as unknown as Save['fight'] };
    const copyRunning = restoreConfirmCopy(restoreComparison(localRunning, metaBehind, backup), fmt);
    expect(copyRunning.lines).toContain('A fight is running now. Restoring ends or rewinds that fight for the room.');
    const localEnded = { ...local, fight: { phase: 'ended' } as unknown as Save['fight'] };
    const copyEnded = restoreConfirmCopy(restoreComparison(localEnded, metaBehind, backup), fmt);
    expect(copyEnded.lines.some(l => l.includes('fight is running'))).toBe(false);
    expect(BACKUP_WORDS.sessionSaved).toBe('A copy was saved to the room.');
  });

  test('every backup error kind and reason produces non-empty plain words', () => {
    for (const k of BACKUP_SAVE_ERRORS) expect(backupSaveErrorWords(k).length).toBeGreaterThan(10);
    for (const k of BACKUP_FETCH_ERRORS) expect(backupFetchErrorWords(k).length).toBeGreaterThan(10);
    for (const r of BACKUP_REASONS) expect(backupReasonLabel(r).length).toBeGreaterThan(3);
    expect(backupSizeLabel(500)).toBe('1 KB');
    expect(backupSizeLabel(25_600)).toBe('25 KB');
    expect(backupSizeLabel(1_048_576)).toBe('1.00 MB');
    const line = BACKUP_WORDS.summary({ at: '2026-12-09T21:00:00.000Z', session: 2, reason: 'session-start', bytes: 15_360 }, s => s);
    expect(line).toContain('Session 2 (Session start)');
    expect(line).toContain('15 KB');
  });
});
