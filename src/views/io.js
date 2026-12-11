// io.js (U12): Data view. Settings, export/import with preview (the file read as the store reads a save), the backups ring
// (the day's backup is the store's, at load), danger zone, storage meter,
// and sharing the GM's custom content as a pack (src/core/pack.ts), in a code (src/edge/pack-code.ts) or a file (app.api.share).
import { SCHEMA, exportedSave, hunterFile, savedItemBook } from '../core/save.ts';
import { heardStep } from '../core/item-refs.ts';
import { atSettings } from '../core/save-step.ts';
import { withResetHour, withSound } from '../core/settings.ts';
import { withImportedHunters } from '../core/hunter/imported.ts';
import { BACKUP_WORDS } from '../core/room-backup.ts';
import {
  PACK_CAP,
  PACK_KINDS,
  PACK_TABLE_WORDS as TW,
  PACK_WORDS,
  hasPackTable,
  libraryFullWarning,
  mergePack,
  packCounts,
  packOf,
  packRollTableNames,
  packRuleChanges,
  packTableStatus,
  parsePack,
} from '../core/pack.ts';
import { makePackLink, parsePackLink } from '../core/pack-link.ts';
import { canCode, makeCode, readCode } from '../edge/pack-code.ts';
import { oneOf } from '../core/one-of.ts';
import { placeIcon, tabsOfView } from '../core/places.ts';
import * as motion from './motion.ts';
const MAX_IMPORT = 5 * 1024 * 1024; // refuse files over 5 MB
const QUOTA = 5 * 1024 * 1024;      // typical storage budget of a site (bytes), used for the indicator only

const pad = n => String(n).padStart(2, '0');
const localDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'hunter';

function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const kb = b => (b >= 1048576 ? (b / 1048576).toFixed(2) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
const BACKUP_REASON = { manual: 'Manual', daily: 'Daily', session: 'Session start', 'session-end': 'Session end', 'pre-import': 'Before import', 'pre-restore': 'Before restore', 'pre-reset': 'Before reset', 'pre-delete-hunter': 'Before deleting hunter', unreadable: 'Unreadable save' };
const backupLabel = r => BACKUP_REASON[r] || r;

const joinList = parts => (parts.length ? (parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`) : 'nothing');
/** "1 status, 2 items and 1 monster" for the kinds that have any, or "nothing". */
function summary(counts) {
  return joinList(PACK_KINDS.filter(k => counts[k]).map(k => `${counts[k]} ${PACK_WORDS[k][counts[k] === 1 ? 0 : 1]}`));
}
const total = counts => PACK_KINDS.reduce((n, k) => n + counts[k], 0);
const CODE_ERROR = {
  'no-code': 'This is not a share code. A share code starts with HS1.',
  damaged: 'This code is damaged or cut short. Copy the whole code again.',
  unsupported: 'Share codes are unavailable on this device. Ask for a file instead.',
  'not-a-pack': 'This code does not contain custom content.',
  newer: 'This code is from a newer version of the app. Update the app, then try again.',
  older: 'This code is from an older version and cannot be imported. Ask for a new share code from the current version, or create it fresh in the Workshop.',
};
const FILE_ERROR = {
  newer: 'This file is from a newer version of the app.',
  older: 'This file is from an older version and cannot be imported. Export it again from the current version, or create it fresh in the Workshop.',
  'not-a-pack': 'This file does not contain custom content.',
};
/** Plain note showing the live `backupCap` rule on the Backups panel. */
const backupCapNote = cap => `${cap === 1 ? 'The newest backup is kept.' : `The newest ${cap} backups are kept.`} One is taken automatically on the first load of each day.`;
const parseJson = text => {
  try { return JSON.parse(text); }
  catch { return null; } // malformed JSON is handled by the caller's import error
};
/** The custom content of a campaign file, read as a pack: its library (with gate designs packed by index) and its monsters. */
const campaignPack = save => parsePack(packOf(save, save.savedAt || ''));
const flash = (b, t) => { if (!b.dataset.lbl) b.dataset.lbl = b.textContent; b.textContent = t; clearTimeout(b._t); b._t = setTimeout(() => { b.textContent = b.dataset.lbl; }, 2000); };

/** @param {import('./app.ts').App} app */
export function register(app) {
  const { store, ui } = app;

  // ── sharing custom content ──
  const libraryCounts = () => { const s = store.get(); return packCounts({ ...s.library, monsters: s.monsters }); };
  /** Plain summary of a pack doc's contents, including any bundled house rules, shop stock, or roll tables. */
  function docSummary(doc) {
    const r = parsePack(doc);
    const counts = r.ok ? packCounts(r.pack) : libraryCounts();
    const parts = PACK_KINDS.filter(k => counts[k]).map(k => `${counts[k]} ${PACK_WORDS[k][counts[k] === 1 ? 0 : 1]}`);
    const t = r.ok ? r.pack.table : doc.table;
    if (t) {
      if (t.rules !== undefined) parts.push('house rules');
      if (t.shop !== undefined) parts.push('shop stock');
      if (t.tables !== undefined) parts.push('roll tables');
    }
    return joinList(parts);
  }
  function savePackFile(doc) {
    download(`hunter-library-${localDate(new Date())}.json`, JSON.stringify(doc, null, 2));
    ui.toast('System', `Saved a file with ${docSummary(doc)}.`);
  }
  /** The window with a pack's code, optional #pack= link (within PACK_LINK_MAX), and Copy / Save file controls. */
  async function showCode(doc) {
    if (!canCode()) return void ui.warn({ tag: 'Share error', title: 'Share codes unavailable', body: 'Share codes are unavailable on this device. Save a file instead.' });
    const code = await makeCode(doc);
    const link = makePackLink(`${location.origin}${location.pathname}`, code);
    const countsText = docSummary(doc);
    const body = 'url' in link
      ? `This code contains ${countsText}. Copy the link for one-tap import on another device, or paste the code under Import in the Workshop.`
      : link.why === 'too-long'
        ? `This code contains ${countsText}. It is ${ui.fmt(link.length)} characters long, above the ${ui.fmt(link.max)}-character link limit. Save a file instead, or copy the code.`
        : `This code contains ${countsText}. Copy the code and paste it under Import in the Workshop.`;
    const actionsHtml = 'url' in link
      ? `<div class="data-actions"><button type="button" class="primary" data-pack-copy-link>Copy link</button><button type="button" data-pack-copy>Copy code</button></div>
         <div class="io-link-box" data-pack-link-box hidden>${ui.field('Share link', `<input type="text" class="io-link-in" readonly spellcheck="false" aria-label="Share link" value="${ui.esc(link.url)}" data-pack-link-in>`)}</div>
         <p class="io-help">Open the link on another device to see a preview before anything changes.</p>`
      : link.why === 'too-long'
        ? `<div class="data-actions"><button type="button" class="primary" data-pack-save-file>Save a file</button><button type="button" data-pack-copy>Copy code</button></div>`
        : `<div class="data-actions"><button type="button" class="primary" data-pack-copy>Copy code</button></div>`;
    await ui.system({
      tag: 'Share',
      title: 'Share code',
      chrome: 'dialog',
      body,
      html: `<textarea class="io-code" readonly rows="${Math.min(12, Math.max(4, Math.ceil(code.length / 36)))}" spellcheck="false" aria-label="Share code" data-pack-code>${ui.esc(code)}</textarea>${actionsHtml}`,
      actions: [{ label: 'Close', value: null, cancel: true }],
      drawn(win) {
        const box = win.querySelector('[data-pack-code]');
        const copyCodeBtn = win.querySelector('[data-pack-copy]');
        const copyLinkBtn = win.querySelector('[data-pack-copy-link]');
        const saveFileBtn = win.querySelector('[data-pack-save-file]');
        if (copyCodeBtn && box) {
          copyCodeBtn.addEventListener('click', async () => {
            try { await navigator.clipboard.writeText(box.value); flash(copyCodeBtn, 'Copied'); }
            catch { box.focus(); box.select(); flash(copyCodeBtn, 'Select and copy'); } // the browser refused the clipboard: the code is selected for the GM to copy
          });
        }
        if (copyLinkBtn && 'url' in link) {
          const shareUrl = link.url;
          copyLinkBtn.addEventListener('click', async () => {
            try { await navigator.clipboard.writeText(shareUrl); flash(copyLinkBtn, 'Link copied'); }
            catch {
              // the browser refused the clipboard: reveal and select the share link input for the GM to copy
              const lb = win.querySelector('[data-pack-link-box]');
              const inp = win.querySelector('[data-pack-link-in]');
              if (lb) lb.hidden = false;
              if (inp) { inp.focus(); inp.select(); }
              flash(copyLinkBtn, 'Select and copy');
            }
          });
        }
        if (saveFileBtn) saveFileBtn.addEventListener('click', () => { savePackFile(doc); });
      },
    });
  }
  async function shareOpen() {
    const s = store.get();
    const c = libraryCounts(), libTotal = total(c);
    const status = packTableStatus(s);
    const hasTable = status.rulesCount > 0 || status.shopCustom || status.tablesCount > 0;
    if (!libTotal && !hasTable) {
      return void ui.toast('System', 'Nothing to share yet. Create custom content (a status, item, skill, monster, NPC, bundle, map, feat, story, or ready gate) in the Workshop first.', { kind: 'warning' });
    }
    const rulesMeta = status.rulesCount === 0
      ? 'Standard defaults'
      : `${status.rulesCount} ${status.rulesCount === 1 ? 'change' : 'changes'}`;
    const shopMeta = `${status.shopCount} ${status.shopCount === 1 ? 'item' : 'items'}${status.shopCustom ? '' : ', default'}`;
    const tablesMeta = status.tablesCount === 0 ? 'none customized' : `${status.tablesCount} custom`;
    const tableOnly = libTotal === 0;
    const shareTableHtml = `<div class="io-share-table" data-share-table-box>
      <div class="lbl">${ui.esc(tableOnly ? TW.exportOnlyHeading : TW.exportHeading)}</div>
      <label class="io-check"><input type="checkbox" data-share-table="rules"${tableOnly && status.rulesCount > 0 ? ' checked' : ''}><span>${ui.esc(TW.exportRules)} <span class="io-opt-meta">(${ui.esc(rulesMeta)})</span></span></label>
      <label class="io-check"><input type="checkbox" data-share-table="shop"${tableOnly && status.shopCustom ? ' checked' : ''}><span>${ui.esc(TW.exportShop)} <span class="io-opt-meta">(${ui.esc(shopMeta)})</span></span></label>
      <label class="io-check${status.tablesCount ? '' : ' is-disabled'}"><input type="checkbox" data-share-table="tables"${status.tablesCount ? '' : ' disabled'}${tableOnly && status.tablesCount > 0 ? ' checked' : ''}><span>${ui.esc(TW.exportTables)} <span class="io-opt-meta">(${ui.esc(tablesMeta)})</span></span></label>
    </div>`;
    /** @type {import('./ui.js').SystemAction[]} */
    const kinds = tableOnly
      ? [{ label: 'Cancel', value: null, cancel: true }, { label: TW.exportOnlyBtn, value: 'none', primary: true }]
      : [
        { label: 'Cancel', value: null, cancel: true },
        { label: `Everything (${libTotal})`, value: 'all', primary: true },
        ...PACK_KINDS.filter(k => c[k]).map(k => ({ label: `${PACK_WORDS[k][2]} (${c[k]})`, value: k })),
        { label: TW.exportOnlyBtn, value: 'none' },
      ];
    const tableOpts = {
      rules: tableOnly && status.rulesCount > 0,
      shop: tableOnly && status.shopCustom,
      tables: tableOnly && status.tablesCount > 0,
    };
    const kind = await ui.system({
      tag: 'Share',
      title: 'Share custom content',
      chrome: 'dialog',
      body: 'Choose what to share. Shared content never includes hunters or room keys.',
      html: shareTableHtml,
      layout: 'list',
      actions: kinds,
      drawn(win) {
        const boxes = [...win.querySelectorAll('[data-share-table]')];
        const onlyBtn = [...win.querySelectorAll('.sys-actions button')].find(b => b.textContent === TW.exportOnlyBtn);
        const syncOnly = () => {
          for (const b of boxes) {
            if (b instanceof HTMLInputElement && b.dataset.shareTable) tableOpts[b.dataset.shareTable] = b.checked;
          }
          const any = tableOpts.rules || tableOpts.shop || tableOpts.tables;
          if (!onlyBtn) return;
          if (tableOnly) onlyBtn.disabled = !any;
          else onlyBtn.hidden = !any;
        };
        for (const b of boxes) b.addEventListener('change', syncOnly);
        syncOnly();
      },
    });
    if (!kind) return;
    const how = await ui.system({ tag: 'Share', title: 'Share as', chrome: 'dialog', body: 'A code or link can be pasted in a message. A file works better for large amounts of content.',
      actions: [{ label: 'Cancel', value: null, cancel: true }, { label: 'Save a file', value: 'file' }, { label: 'Show a code', value: 'code', primary: true }] });
    if (!how) return;
    const doc = packOf(store.get(), new Date().toISOString(), kind, null, tableOpts);
    if (how === 'code') return void await showCode(doc);
    savePackFile(doc);
  }
  /**
   * Whether to go on although storage was too full to back up the current save first (`store.backupNow` answered false,
   * or a replace answered `unkept`): the player is asked, as before deleting a hunter.
   */
  const goOnUnbacked = what => ui.confirm({ title: 'No backup saved', body: `Storage is full, so your current save could not be backed up first. ${what} anyway?`, danger: true, confirmLabel: `${what} without backup` });
  /** A restore, an import or a reset (`go(anyway)`), asked again when it could not back up first. Answers what it did. */
  async function replaceAsking(go, what) {
    const r = go(false);
    return r === 'unkept' && await goOnUnbacked(what) ? go(true) : r;
  }

  /** Builds preview counts and bullet lines for a parsed pack. */
  function packPreview(r) {
    const allowTable = app.seat() !== 'player';
    const kept = packCounts(r.pack), n = total(kept), hasTable = allowTable && hasPackTable(r.pack);
    const lines = PACK_KINDS.filter(k => kept[k]).map(k => `${PACK_WORDS[k][2]}: ${kept[k]}`);
    for (const k of PACK_KINDS) {
      const { unreadable, over } = r.counts[k], w = c => PACK_WORDS[k][c === 1 ? 0 : 1];
      if (unreadable) lines.push(`Refused: ${unreadable} ${w(unreadable)} that could not be read`);
      if (over) lines.push(`Skipped: ${over} ${w(over)} over the ${PACK_CAP[k]} share limit`);
    }
    if (allowTable && r.tableNotes) lines.push(...r.tableNotes);
    return { kept, n, hasTable, hasAny: n > 0 || hasTable, lines };
  }
  /** Renders optional Table settings checkboxes (all unchecked by default) for the Import preview window. Never offered to a seated player. */
  function tableImportHtml(pack) {
    if (app.seat() === 'player') return '';
    const t = pack.table;
    if (!t || (t.rules === undefined && t.shop === undefined && t.tables === undefined)) return '';
    const showRoomWarn = app.seat() === 'gm' && (t.rules !== undefined || t.shop !== undefined);
    const parts = [`<div class="lbl">${ui.esc(TW.importHeading)}</div>`];
    if (showRoomWarn) {
      parts.push(`<p class="io-table-warn" data-imp-room-warn>${ui.esc(TW.roomWarning)}</p>`);
    }
    if (t.rules !== undefined) {
      const changes = packRuleChanges(t.rules);
      const diffInner = changes.length
        ? `<ul class="io-diff-list">${changes.map(ch =>
          `<li><strong>${ui.esc(ch.label)}</strong>: ${ui.esc(ch.current)} <span class="io-diff-def">(default ${ui.esc(ch.shipped)})</span></li>`).join('')}</ul>`
        : `<p class="io-help">${ui.esc(TW.resetToDefaultNote)}</p>`;
      parts.push(`<div class="io-table-opt" data-imp-table-row="rules">
        <label class="io-check"><input type="checkbox" data-imp-table-opt="rules"><span>${ui.esc(TW.importRules(changes.length))}</span></label>
        <details class="io-table-fold" data-imp-rules-diff><summary>${ui.esc(TW.viewChanges)}</summary>${diffInner}</details>
      </div>`);
    }
    if (t.shop !== undefined) {
      parts.push(`<div class="io-table-opt" data-imp-table-row="shop">
        <label class="io-check"><input type="checkbox" data-imp-table-opt="shop"><span>${ui.esc(TW.importShop(t.shop.length))}</span></label>
      </div>`);
    }
    if (t.tables !== undefined) {
      const names = packRollTableNames(t.tables);
      const sub = names.length ? `<p class="io-help io-table-sub">Includes: ${ui.esc(names.join(', '))}</p>` : '';
      parts.push(`<div class="io-table-opt" data-imp-table-row="tables">
        <label class="io-check"><input type="checkbox" data-imp-table-opt="tables"><span>${ui.esc(TW.importTables)}</span></label>${sub}
      </div>`);
    }
    return parts.join('');
  }
  /** Backs up the save and merges a parsed pack under `mode` and optional `tableApply`, then shows the toast and any Library full warning. */
  async function applyPackMerge(r, mode, tableApply = {}) {
    const backedUp = store.backupNow('pre-import');
    if (!backedUp && !(await goOnUnbacked('Import'))) return false;
    let merged = null;
    // a custom item in the pack becomes one of this campaign's catalog (pack.ts `mergeItems`), minted here if it has none
    if (Object.keys(r.pack.items).some(k => k.startsWith('c:')) && !store.catalog()) return false;
    const applyTable = app.seat() === 'player' ? {} : tableApply;
    if (!ui.wrote('System', store.apply('import-library', s => { const m = mergePack(s, r.pack, mode, store.stamp, applyTable); merged = { report: m.report, trimmedGates: m.trimmedGates, table: m.table }; return m.save; }))) return false;
    const { report, trimmedGates, table: tApplied } = merged;
    const sum = f => PACK_KINDS.reduce((x, k) => x + report[k][f], 0);
    const added = sum('added'), replaced = sum('replaced');
    const tParts = [];
    if (tApplied.rules) tParts.push('house rules');
    if (tApplied.shop) tParts.push('shop stock');
    if (tApplied.tables) tParts.push('roll tables');
    const bkNote = backedUp ? ' Previous save kept in backups.' : '';
    const msg = added + replaced > 0
      ? `Custom content imported: ${added} added${replaced ? `, ${replaced} replaced` : ''}.${tParts.length ? ` Replaced ${joinList(tParts)}.` : ''}${bkNote}`
      : tParts.length
        ? `Imported ${joinList(tParts)}.${bkNote}`
        : `Custom content imported: 0 added.${bkNote}`;
    ui.toast('System', msg);
    const full = libraryFullWarning(report, trimmedGates);
    if (full) await ui.warn({ tag: 'Library full', title: 'Some did not fit', body: full.body, lines: full.lines });
    return true;
  }
  /** Reads a pasted HS1 code or #pack= link through `parsePackLink`, `readCode`, and `parsePack`. */
  async function decodePackText(text) {
    const code = parsePackLink(text);
    if (!code) return { ok: false, why: 'no-code' };
    const c = await readCode(code);
    return c.ok ? parsePack(c.value) : c;
  }
  /** Reads a picked pack JSON file through `parsePack`. */
  async function decodePackFile(file) {
    if (file.size > MAX_IMPORT) return { ok: false, error: 'Files over 5 MB are not accepted.' };
    const text = await readFile(file);
    const raw = parseJson(text);
    if (isObj(raw) && raw.kind === 'library') {
      const r = parsePack(raw);
      return 'why' in r ? { ok: false, error: FILE_ERROR[r.why] } : r;
    }
    if (store.read(text).ok) return { ok: false, error: 'This is a campaign or hunter file, not a custom content pack. Open Settings > Backup and restore to import it.' };
    return { ok: false, error: FILE_ERROR['not-a-pack'] };
  }
  const MERGE_HELP = 'Tap Add alongside existing to keep your entries and add these (duplicates get numbered, like "Frostbite 2"). Tap Replace matching entries to overwrite entries with the same name. Your save is backed up first.';
  const TABLE_ONLY_HELP = 'Choose which table settings to replace. Your save is backed up first.';
  /**
   * The one Import custom content window: takes a pre-parsed pack (`loaded`, from Settings or a campaign file),
   * a `#pack=` link (`link`), or opens blank for Workshop Import (paste a code/link or pick a pack file with live preview).
   * Answers whether a pack was merged.
   */
  async function openImportWindow(opts = {}) {
    const initial = { loaded: null, error: '', extraLines: [], sourceHidden: false };
    if (opts.loaded) {
      const p = packPreview(opts.loaded);
      if (!p.hasAny) { await ui.warn({ tag: 'Import error', title: 'Nothing to import', body: 'No readable custom content was found in this file or code.', lines: p.lines }); return false; }
      initial.loaded = opts.loaded;
      initial.sourceHidden = true;
    } else if (opts.link !== undefined) {
      const r = await decodePackText(opts.link);
      if ('why' in r) {
        initial.error = CODE_ERROR[r.why];
      } else {
        const p = packPreview(r);
        if (!p.hasAny) {
          initial.error = 'No readable custom content was found in this file or code.';
          initial.extraLines = p.lines;
        } else {
          initial.loaded = r;
          initial.sourceHidden = true;
        }
      }
    }
    let loaded = initial.loaded;
    let seq = 0;
    const tableApply = { rules: false, shop: false, tables: false };
    const resetTableApply = () => { tableApply.rules = false; tableApply.shop = false; tableApply.tables = false; };
    const syncTableTicks = box => {
      tableApply.rules = Boolean(box?.querySelector('[data-imp-table-opt="rules"]')?.checked);
      tableApply.shop = Boolean(box?.querySelector('[data-imp-table-opt="shop"]')?.checked);
      tableApply.tables = Boolean(box?.querySelector('[data-imp-table-opt="tables"]')?.checked);
    };
    const pre = loaded ? packPreview(loaded) : null;
    const preTableHtml = loaded ? tableImportHtml(loaded.pack) : '';
    const preTableOnly = Boolean(pre && pre.n === 0 && pre.hasTable);
    const bodyText = initial.sourceHidden
      ? (opts.body ? opts.body + ' ' : '') + (preTableOnly ? TABLE_ONLY_HELP : MERGE_HELP)
      : 'Paste a share code or link, or pick a pack file. You see a preview before anything changes.';
    const html = initial.sourceHidden
      ? (preTableHtml ? `<div class="io-imp-table" data-imp-table>${preTableHtml}${preTableOnly ? `<p class="io-help" data-imp-table-need>${ui.esc(TW.selectAtLeastOne)}</p>` : ''}</div>` : '')
      : `
      <div class="io-imp-src" data-imp-source>
        ${ui.field('Paste a code or link', '<textarea class="io-code io-imp-code" rows="2" spellcheck="false" autocomplete="off" placeholder="HS1.… or #pack=…" data-imp-code></textarea>')}
        <div class="data-actions"><button type="button" data-imp-read>Read code</button></div>
        ${ui.field('Or pick a pack file', '<input type="file" accept="application/json,.json" data-imp-file>')}
      </div>
      <div class="sys-err io-imp-err" role="alert" data-imp-err>${ui.esc(initial.error)}</div>
      <div class="io-imp-prev" data-imp-preview hidden>
        <div class="lbl" data-imp-prev-lbl>Preview</div>
        <ul class="sys-lines" data-imp-lines></ul>
        <div class="io-imp-table" data-imp-table hidden></div>
        <p class="io-help" data-imp-note>${MERGE_HELP}</p>
      </div>`;
    /** @type {import('./ui.js').SystemAction[]} */
    const actions = initial.sourceHidden && preTableOnly
      ? [
        { label: opts.skip || 'Cancel', value: null, cancel: true },
        { label: TW.importSelected, value: 'add', primary: true },
      ]
      : [
        { label: opts.skip || 'Cancel', value: null, cancel: true },
        { label: 'Replace matching entries', value: 'replace', danger: true },
        { label: 'Add alongside existing', value: 'add', primary: true },
      ];
    const mode = await ui.system({
      tag: 'Import',
      title: opts.title || 'Import custom content',
      chrome: 'dialog',
      body: bodyText,
      ...(pre && pre.lines.length ? { lines: pre.lines } : {}),
      ...(html ? { html } : {}),
      ...(!initial.sourceHidden || preTableOnly ? { focus: 'window' } : {}),
      actions,
      drawn(win) {
        const tableBox = win.querySelector('[data-imp-table]');
        const anyTableChecked = () => tableApply.rules || tableApply.shop || tableApply.tables;
        const actBtns = [...win.querySelectorAll('.sys-actions button:not([data-cancel])')];
        if (initial.sourceHidden) {
          if (tableBox) {
            const needEl = win.querySelector('[data-imp-table-need]');
            const syncPre = () => {
              syncTableTicks(tableBox);
              if (preTableOnly) {
                const any = anyTableChecked();
                for (const b of actBtns) b.disabled = !any;
                if (needEl) needEl.hidden = any;
              }
            };
            tableBox.addEventListener('change', syncPre);
            syncPre();
          }
          return;
        }
        const codeBox = win.querySelector('[data-imp-code]');
        const readBtn = win.querySelector('[data-imp-read]');
        const fileIn = win.querySelector('[data-imp-file]');
        const errEl = win.querySelector('[data-imp-err]');
        const prevBox = win.querySelector('[data-imp-preview]');
        const prevLbl = win.querySelector('[data-imp-prev-lbl]');
        const linesEl = win.querySelector('[data-imp-lines]');
        const tableEl = tableBox;
        const noteEl = win.querySelector('[data-imp-note]');
        const replaceBtn = actBtns.find(b => b.classList.contains('danger')) || null;
        const addBtn = actBtns.find(b => b.classList.contains('primary')) || null;

        const syncActions = () => {
          syncTableTicks(tableEl);
          if (!loaded) {
            if (replaceBtn) { replaceBtn.hidden = false; replaceBtn.disabled = true; }
            if (addBtn) { addBtn.textContent = 'Add alongside existing'; addBtn.disabled = true; }
            return;
          }
          const p = packPreview(loaded);
          if (p.n === 0 && p.hasTable) {
            const any = anyTableChecked();
            if (replaceBtn) { replaceBtn.hidden = true; replaceBtn.disabled = true; }
            if (addBtn) { addBtn.textContent = TW.importSelected; addBtn.disabled = !any; }
            if (noteEl) { noteEl.textContent = any ? TABLE_ONLY_HELP : TW.selectAtLeastOne; noteEl.hidden = false; }
          } else {
            if (replaceBtn) { replaceBtn.hidden = false; replaceBtn.disabled = false; }
            if (addBtn) { addBtn.textContent = 'Add alongside existing'; addBtn.disabled = false; }
            if (noteEl) { noteEl.textContent = MERGE_HELP; noteEl.hidden = false; }
          }
        };
        const clearTable = () => {
          resetTableApply();
          if (tableEl) { tableEl.innerHTML = ''; tableEl.hidden = true; }
        };
        const showError = (msg, extraLines = []) => {
          loaded = null;
          clearTable();
          syncActions();
          if (errEl) errEl.textContent = msg;
          if (prevBox) prevBox.hidden = extraLines.length === 0;
          if (prevLbl) prevLbl.textContent = extraLines.length ? 'Details' : 'Preview';
          if (linesEl) {
            linesEl.innerHTML = extraLines.map(l => `<li>${ui.esc(l)}</li>`).join('');
            linesEl.hidden = extraLines.length === 0;
          }
          if (noteEl) noteEl.hidden = true;
        };
        const showPack = (r, label = 'Preview') => {
          const p = packPreview(r);
          if (!p.hasAny) { showError('No readable custom content was found in this file or code.', p.lines); return; }
          loaded = r;
          resetTableApply();
          if (errEl) errEl.textContent = '';
          if (prevLbl) prevLbl.textContent = label;
          if (linesEl) {
            linesEl.innerHTML = p.lines.map(l => `<li>${ui.esc(l)}</li>`).join('');
            linesEl.hidden = p.lines.length === 0;
          }
          const th = tableImportHtml(r.pack);
          if (tableEl) {
            tableEl.innerHTML = th;
            tableEl.hidden = !th;
          }
          if (prevBox) prevBox.hidden = false;
          syncActions();
        };

        if (tableEl) tableEl.addEventListener('change', syncActions);
        syncActions();
        if (initial.extraLines.length) showError(initial.error, initial.extraLines);

        const loadText = async strict => {
          const raw = codeBox ? codeBox.value.trim() : '';
          const ticket = ++seq;
          loaded = null;
          clearTable();
          syncActions();
          if (!raw) {
            if (prevBox) prevBox.hidden = true;
            if (errEl) errEl.textContent = strict ? CODE_ERROR['no-code'] : '';
            return;
          }
          const r = await decodePackText(raw);
          if (ticket !== seq) return;
          if ('why' in r) {
            if (strict) showError(CODE_ERROR[r.why]);
            else { if (prevBox) prevBox.hidden = true; if (errEl) errEl.textContent = ''; }
            return;
          }
          showPack(r, 'Preview');
        };

        if (readBtn) readBtn.addEventListener('click', () => { void loadText(true); });
        if (codeBox) codeBox.addEventListener('input', () => { void loadText(false); });
        if (fileIn) {
          fileIn.addEventListener('change', async e => {
            if (!(e.target instanceof HTMLInputElement)) return;
            const f = e.target.files && e.target.files[0]; if (!f) return;
            const ticket = ++seq;
            loaded = null;
            clearTable();
            syncActions();
            try {
              const r = await decodePackFile(f);
              if (ticket !== seq) return;
              if ('error' in r) showError(r.error);
              else showPack(r, `Preview (${f.name})`);
            } finally {
              e.target.value = '';
            }
          });
        }
      },
    });
    if ((mode !== 'add' && mode !== 'replace') || !loaded) return false;
    return applyPackMerge(loaded, mode, tableApply);
  }
  const importPack = (r, o = {}) => openImportWindow({ loaded: r, ...o });

  app.api.share = {
    open: shareOpen,
    entry: (kind, id) => showCode(packOf(store.get(), new Date().toISOString(), kind, id)),
    openImport: () => openImportWindow(),
    openLink: hash => openImportWindow({ link: hash }),
  };

  ui.css('io', `
    #view-settings > .view-main{margin-bottom:14px}
    .settings-tabs{position:sticky;top:0;z-index:20;display:flex;flex-wrap:nowrap;gap:6px;padding:4px 0 6px;margin:0;background:var(--surf-0);border-bottom:1px solid var(--border-1)}
    .settings-tabs>button{flex:1 1 0;min-height:var(--ctl-h);min-width:0;display:inline-flex;align-items:center;justify-content:center;padding:0 10px}
    #view-settings > .panels{display:flex;flex-direction:column;align-items:stretch;gap:14px}
    .io-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;align-items:end}
    .io-check{display:flex;align-items:center;gap:10px;min-height:40px;cursor:pointer}
    .io-check+.io-grid{margin-top:10px}
    .io-check input{width:22px;height:22px;accent-color:var(--cyan,#4dd8ff);flex:none}
    .io-help{color:var(--muted);font-size:13px;margin:6px 0 0}
    .io-bk{list-style:none;margin:10px 0 0;padding:0;display:flex;flex-direction:column;gap:6px}
    .io-bk li{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:6px 8px;border:1px solid var(--border-1);border-radius:var(--radius-2);background:var(--surf-2)}
    .io-bk .bk-t{font-family:var(--font-mono);font-size:13px;font-variant-numeric:tabular-nums;flex:1 1 150px;min-width:0}
    .io-bk .bk-r{color:var(--cyan-dim);letter-spacing:.08em;text-transform:uppercase;font-size:12px}
    .io-sub{margin-top:16px;padding-top:14px;border-top:1px solid var(--border-1)}
    .io-sub h3{margin:0 0 6px;font-size:14px;letter-spacing:.08em;text-transform:uppercase;color:var(--cyan-dim)}
    .io-ptr{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
    .io-ptr[hidden]{display:none}
    .io-ptr .io-help{margin:0;flex:1 1 200px;min-width:0}
    .io-ptr button{flex:0 0 auto;min-height:var(--ctl-h)}
    .io-meter{height:10px;border:1px solid var(--border-1);border-radius:4px;overflow:hidden;margin-top:6px;background:var(--surf-2)}
    .io-meter i{display:block;height:100%;width:100%;transform-origin:0 50%;transform:scaleX(var(--f,0));background:var(--cyan,#4dd8ff)}
    .io-meter.warn i{background:var(--red,#ff4d5e)}
    #view-settings .danger-zone{border-color:rgba(255,77,94,.5)}
    #view-settings input[type=file]{max-width:100%;min-height:40px}
    .io-code{width:100%;font-family:var(--font-mono);font-size:12px;word-break:break-all;resize:vertical;min-height:88px;max-height:45vh;overflow-y:auto}  /* rows fit the code up to 12 lines; a longer one scrolls */
    .io-link-box{margin-top:10px}
    .io-link-in{width:100%;font-family:var(--font-mono);font-size:12px;min-height:var(--ctl-h)}
    .io-imp-src{display:flex;flex-direction:column;gap:10px;margin-bottom:8px}
    .io-imp-src .data-actions{margin-top:0}
    .io-imp-code{min-height:60px}
    .io-imp-err:empty{display:none}
    .io-imp-src button,.io-imp-src input[type=file]{max-width:100%;min-height:var(--ctl-h)}
    .io-imp-prev{margin-top:8px;padding-top:10px;border-top:1px solid var(--border-1)}
    .io-imp-prev .sys-lines{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:2px 12px;margin:6px 0 8px}
    .io-imp-prev .sys-lines[hidden]{display:none}
    .io-share-table,.io-imp-table{display:flex;flex-direction:column;gap:4px;margin:8px 0 10px;padding-top:8px;border-top:1px solid var(--border-1);min-width:0}
    .io-imp-table[hidden]{display:none}
    .io-share-table .io-check,.io-imp-table .io-check{min-height:var(--ctl-h);font-size:13px;overflow-wrap:anywhere}
    .io-share-table .io-check.is-disabled{opacity:.6;cursor:default}
    .io-opt-meta{color:var(--muted);font-size:12px}
    .io-table-opt{display:flex;flex-direction:column;gap:4px;min-width:0}
    .io-table-warn{margin:4px 0 6px;padding:8px 10px;border-left:2px solid var(--amber,var(--xp));background:var(--surf-1);font-size:13px;color:var(--ice);overflow-wrap:anywhere}
    .io-table-fold{margin:0 0 4px 32px;border:1px solid var(--border-1);border-radius:var(--radius-2);background:var(--surf-2);padding:0 10px;min-width:0}
    .io-table-fold>summary{cursor:pointer;min-height:var(--ctl-h);display:flex;align-items:center;font-size:13px;color:var(--cyan);list-style:none}
    .io-table-fold>summary::-webkit-details-marker{display:none}
    .io-diff-list{margin:0 0 8px;padding:6px 0 0 18px;border-top:1px solid var(--line-hair);font-size:13px;max-height:220px;overflow-y:auto;display:flex;flex-direction:column;gap:3px}
    .io-diff-list li{overflow-wrap:anywhere}
    .io-diff-def{color:var(--muted);font-size:12px}
    .io-table-sub{margin:0 0 4px 32px;font-size:12px}
@media (max-width:720px){
  .settings-tabs{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
}
@media (pointer:coarse),(max-width:720px){
  .settings-tabs>button{min-height:44px}
  #view-settings input[type=file]{min-height:44px}
  #view-settings .io-ptr button{min-height:44px}
}
@media (min-width:1100px){
  .settings-tabs{width:fit-content;border-bottom:0;gap:6px;padding:4px 0 6px}
  .settings-tabs>button{flex:0 0 auto;min-width:120px;padding:0 16px}
  #view-settings[data-settings-tab="general"] > .panels,
  #view-settings[data-settings-tab="display"] > .panels,
  #view-settings[data-settings-tab="sound"] > .panels{max-width:800px;margin-inline:auto;gap:18px}
  #view-settings[data-settings-tab="backup"] > .panels{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px;align-items:start}
  #view-settings[data-settings-tab="backup"] [data-io-share],
  #view-settings[data-settings-tab="backup"] .danger-zone{grid-column:1/-1}
}
  `);

  /** A file's text, read in chunks so Settings shows how much of it is read: a real fraction, bytes of its size. */
  async function readFile(file) {
    const box = document.querySelector('#view-settings [data-io-prog]'), show = f => { if (box) { box.hidden = false; motion.progress(box, f, `Reading ${file.name}`); } };
    if (!file.stream || !file.size) return file.text();
    const reader = file.stream().getReader(), parts = []; let got = 0;
    show(0);
    for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.byteLength; show(got / file.size); }
    if (box) motion.progress(box, 1, `Read ${file.name}`);
    return new TextDecoder().decode(await new Blob(parts).arrayBuffer());
  }

  async function doImport(file) {
    if (file.size > MAX_IMPORT) return ui.warn({ tag: 'Import error', title: 'File too large', body: 'Save files over 5 MB are not accepted.' });
    const text = await readFile(file);
    const raw = parseJson(text);
    if (isObj(raw) && raw.kind === 'library') {
      const r = parsePack(raw);
      if ('why' in r) return ui.warn({ tag: 'Import error', title: 'Import failed', body: FILE_ERROR[r.why] });
      return void await importPack(r);
    }
    const r = store.read(text);
    if (r.ok === false) return ui.warn({ tag: 'Import error', title: 'Import failed', body: r.error });
    const got = r.save, names = got.hunters.map(h => h.name), hunterFile = r.kind === 'hunter';
    const lines = [`Hunters: ${names.length} (${names.slice(0, 6).join(', ')}${names.length > 6 ? ', …' : ''})`, `Quests: ${got.hunters.reduce((n, h) => n + h.quests.length, 0)}`];
    if (!hunterFile) lines.push(`Gates: ${got.gates.length}`);
    const read = hunterFile ? null : campaignPack(got), extra = read && 'pack' in read ? read : null;
    const extraCount = extra ? total(packCounts(extra.pack)) : 0;
    if (extraCount) lines.push(`Custom content: ${summary(packCounts(extra.pack))}`);
    /** @type {import('./ui.js').SystemAction[]} */
    const actions = [{ label: 'Cancel', value: null, cancel: true },
      { label: hunterFile ? 'Add to party' : 'Add hunters to party', value: 'add', primary: hunterFile },
      { label: 'Replace campaign', value: 'replace', danger: true }];
    const choice = await ui.system({ tag: 'Import', title: 'Import preview', chrome: 'dialog', body: hunterFile
      ? 'This file contains one hunter. Add them to your party, or replace the whole campaign. Your current save is backed up first.'
      : 'Replace your campaign with this file, or add its hunters to your party. Your current save is backed up first.', lines, actions });
    if (choice === 'replace') {
      if (await replaceAsking(anyway => store.importSave(got, anyway), 'Replace') === 'replaced') ui.toast('System', 'Import complete. Previous save kept in backups.');
    } else if (choice === 'add') {
      if (!store.backupNow('pre-import') && !(await goOnUnbacked('Add'))) return;
      // the file's custom items its hunters hold are read on this phone as heard defs (item-refs.ts `heardStep`)
      if (!ui.wrote('System', store.apply('import-hunter', sv => heardStep(withImportedHunters(sv, got.hunters), savedItemBook(got))))) return;
      ui.toast('System', `${names.length} hunter${names.length === 1 ? '' : 's'} added to the party.`);
      if (extraCount) await importPack(extra, { title: 'Bring its custom content too?', body: 'This file also contains custom content.', skip: 'Skip' });
    }
  }

  const SETTINGS_TABS = tabsOfView('settings');
  const SETTINGS_TAB_IDS = SETTINGS_TABS.map(t => t.id);

  function drawSettingsTabs(el) {
    const active = app.tab('settings') || 'general';
    const sec = el.closest('#view-settings');
    if (sec) sec.dataset.settingsTab = active;
    for (const b of el.querySelectorAll('[data-settings-tab]')) {
      const on = b.dataset.settingsTab === active;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    }
  }
  function activateSettingsTab(el, tabId, focusBtn) {
    const sec = el.closest('#view-settings');
    app.setTab('settings', tabId);
    if (sec && sec.getBoundingClientRect().top < 0) window.scrollTo(0, 0);
    if (focusBtn) el.querySelector(`[data-settings-tab="${tabId}"]`)?.focus({ preventScroll: true });
  }

  app.registerView({
    id: 'settings', label: 'Settings', icon: '⚙', order: 98, tabs: SETTINGS_TABS,
    mount(el) {
      el.innerHTML = `<nav class="settings-tabs seg" role="tablist" aria-label="Settings sections">${SETTINGS_TABS.map(t =>
        `<button type="button" role="tab" data-settings-tab="${t.id}" aria-selected="${t.id === 'general'}" tabindex="${t.id === 'general' ? 0 : -1}">${ui.esc(t.label)}</button>`).join('')}</nav>`;
      drawSettingsTabs(el);
      el.addEventListener('click', e => {
        const b = e.target.closest('[data-settings-tab]'); if (!b) return;
        activateSettingsTab(el, oneOf(b.dataset.settingsTab, SETTINGS_TAB_IDS, 'general'), false);
      });
      el.addEventListener('keydown', e => {
        const b = e.target.closest('[data-settings-tab]'); if (!b) return;
        const i = SETTINGS_TAB_IDS.indexOf(b.dataset.settingsTab);
        if (i < 0) return;
        const next = e.key === 'ArrowRight' ? SETTINGS_TAB_IDS[(i + 1) % SETTINGS_TAB_IDS.length]
          : e.key === 'ArrowLeft' ? SETTINGS_TAB_IDS[(i + SETTINGS_TAB_IDS.length - 1) % SETTINGS_TAB_IDS.length]
            : e.key === 'Home' ? SETTINGS_TAB_IDS[0]
              : e.key === 'End' ? SETTINGS_TAB_IDS[SETTINGS_TAB_IDS.length - 1]
                : null;
        if (!next) return;
        e.preventDefault();
        activateSettingsTab(el, next, true);
      });
    },
    update(el) { drawSettingsTabs(el); },
  });

  function fillGeneral(el, force = false) {
    const s = store.get(), act = store.active(), q = x => el.querySelector(x), focus = force ? null : document.activeElement;
    const put = (sel, prop, val) => { const n = q(sel); if (n && n !== focus && n[prop] !== val) n[prop] = val; };
    const nameEl = q('[data-active-hunter]');
    if (nameEl && nameEl.textContent !== act.name) nameEl.textContent = act.name;
    put('[data-set=resetHour]', 'value', String(s.settings.dailyResetHour));
  }

  function fillSound(el, force = false) {
    const s = store.get(), q = x => el.querySelector(x), focus = force ? null : document.activeElement;
    const put = (sel, prop, val) => { const n = q(sel); if (n && n !== focus && n[prop] !== val) n[prop] = val; };
    put('[data-set=sound]', 'checked', !!s.settings.sound);
  }

  function fillBackups(el) {
    const q = x => el.querySelector(x);
    const capNote = q('[data-backup-cap-note]');
    if (capNote) {
      const want = backupCapNote(app.rules().backupCap);
      if (capNote.textContent !== want) capNote.textContent = want;
    }
    const bks = store.backups(), list = q('[data-backups]');
    const sig = JSON.stringify(bks);
    if (list.dataset.sig !== sig) {
      list.dataset.sig = sig;
      list.innerHTML = bks.length ? bks.map((b, i) => `<li><span class="bk-t">${ui.esc(new Date(b.at).toLocaleString())}</span><span class="bk-r">${ui.esc(backupLabel(b.reason))}</span><button type="button" data-restore="${i}" aria-label="Restore backup from ${ui.esc(new Date(b.at).toLocaleString())}, ${ui.esc(backupLabel(b.reason))}">Restore</button></li>`).join('')
        : '<li class="empty">No backups yet.</li>';
    }
    const roomBox = q('[data-room-backup]');
    if (roomBox) {
      const seat = app.seat();
      if (seat === 'gm') {
        const code = app.api.sync.room() || '';
        const bk = app.api.sync.roomBackup();
        const note = bk
          ? `Room ${code}: ${BACKUP_WORDS.summary(bk, iso => new Date(iso).toLocaleString())} Stored in the room, separate from backups on this device.`
          : `Room ${code}: No room backup saved yet. Room backups are stored in the room, separate from backups on this device.`;
        if (roomBox.dataset.sig !== note) {
          roomBox.dataset.sig = note;
          roomBox.innerHTML = `<h3>Room backup</h3><div class="io-ptr"><p class="io-help" data-room-backup-note>${ui.esc(note)}</p><button type="button" data-open-room-backup>Open Room backup</button></div>`;
        }
        roomBox.hidden = false;
      } else {
        if (roomBox.dataset.sig !== '') {
          roomBox.dataset.sig = '';
          roomBox.innerHTML = '';
        }
        roomBox.hidden = true;
      }
    }
    const used = store.used(), txt = q('[data-usage-text]'), meter = q('[data-meter]');
    if (used === null) { txt.textContent = 'Storage usage is unavailable.'; meter.hidden = true; return; }
    const pct = Math.min(100, Math.round(used / QUOTA * 100));
    txt.textContent = `${kb(used)} of about ${kb(QUOTA)} used (${pct}%)${store.saveOk ? '' : ' · saving failed, export your data'}`;
    meter.hidden = false; meter.classList.toggle('warn', pct >= 80);
    meter.setAttribute('aria-label', `Storage used: ${pct}%`); void motion.fillTo(meter, pct / 100, { trail: false });
  }

  app.registerPanel({
    view: 'settings', id: 'settings-general', tab: 'general', order: 10, title: 'Hunter & Day',
    mount(el) {
      el.closest('.panel')?.setAttribute('data-set-block', 'hunter-day');
      el.innerHTML = `<div class="io-grid">
          ${ui.field('Daily reset hour (0-23)', '<input type="number" data-set="resetHour" min="0" max="23" step="1" inputmode="numeric">')}
        </div>
        <p class="io-help">Daily quests reset at this hour.</p>
        <div class="io-sub io-ptr" data-roster-ptr>
          <p class="io-help">Active hunter: <strong data-active-hunter></strong>. Switch, add, or rename hunters in the roster.</p>
          <button type="button" class="quiet" data-open-roster>Open roster</button>
        </div>`;
      el.addEventListener('click', e => {
        if (e.target.closest('[data-open-roster]')) app.open('roster');
      });
      el.addEventListener('change', e => {
        const k = e.target.dataset && e.target.dataset.set; if (!k) return;
        const t = e.target;
        const step = k === 'resetHour' ? atSettings(st => withResetHour(st, t.value)) : null;
        // a refused setting is told, and the fields are drawn again from the save
        if (step && !ui.wrote('Settings', store.apply('settings', step))) fillGeneral(el, true);
      });
    },
    update(el) { fillGeneral(el); },
  });

  app.registerPanel({
    view: 'settings', id: 'settings-sound', tab: 'sound', order: 10, title: 'Sound & Alerts',
    mount(el) {
      el.closest('.panel')?.setAttribute('data-set-block', 'sound-alerts');
      el.innerHTML = '<label class="io-check"><input type="checkbox" data-set="sound"><span>Sound on</span></label>';
      el.addEventListener('change', e => {
        const k = e.target.dataset && e.target.dataset.set; if (!k) return;
        const t = e.target;
        const step = k === 'sound' ? atSettings(st => withSound(st, t.checked)) : null;
        // a refused setting is told, and the fields are drawn again from the save
        if (step && !ui.wrote('Settings', store.apply('settings', step))) fillSound(el, true);
      });
    },
    update(el) { fillSound(el); },
  });

  app.registerPanel({
    view: 'settings', id: 'settings-export', tab: 'backup', order: 10, title: 'Export / Import',
    mount(el) {
      el.closest('.panel')?.setAttribute('data-set-block', 'save-backup');
      el.innerHTML = `<div class="data-actions">
          <button type="button" class="primary" data-export>Export campaign</button>
          <button type="button" data-export-hunter>Export active hunter</button>
        </div>
        <label class="io-check"><input type="checkbox" data-export-key><span>Include GM key (anyone with this file can be GM of your room)</span></label>
        <div class="data-actions">${ui.field('Import file', '<input type="file" accept="application/json,.json" data-import>')}</div>
        <div class="io-prog" data-io-prog hidden></div>
        <p class="io-help">When you import a file, you see a preview first and your current campaign is backed up. You can add a hunter file to your party instead of replacing your campaign.</p>`;
      const $ = s => el.querySelector(s);
      $('[data-export]').addEventListener('click', () => {
        // the file leaves this phone: never its device id or token, and its GM keys only when asked (save.ts `exportedSave`)
        download(`hunter-system-${localDate(new Date())}.json`, JSON.stringify(exportedSave(store.get(), $('[data-export-key]').checked), null, 2));
      });
      $('[data-export-hunter]').addEventListener('click', () => {
        const h = store.active();
        // the custom items it holds travel with it, so another campaign reads them (save.ts `hunterFile`)
        const doc = hunterFile(h, app.rules(), new Date().toISOString());
        download(`hunter-${slug(h.name)}-${localDate(new Date())}.json`, JSON.stringify(doc, null, 2));
      });
      $('[data-import]').addEventListener('change', async e => {
        const f = e.target.files[0]; if (!f) return;
        try { await doImport(f); } finally { e.target.value = ''; }
      });
    },
  });

  app.registerPanel({
    view: 'settings', id: 'settings-backups', tab: 'backup', order: 20, title: 'Backups',
    mount(el) {
      el.closest('.panel')?.setAttribute('data-set-block', 'save-backup');
      el.innerHTML = `<div class="data-actions"><button type="button" class="primary" data-backup-now>Back up now</button></div>
        <ul class="io-bk" data-backups></ul>
        <p class="io-help" data-backup-cap-note>${ui.esc(backupCapNote(app.rules().backupCap))}</p>
        <div class="io-sub" data-room-backup hidden></div>
        <div class="io-sub"><h3>Storage</h3>
          <div data-usage-text></div>
          <div class="io-meter" data-meter role="img" aria-label="Storage used"><i></i></div>
        </div>`;
      const $ = s => el.querySelector(s);
      el.addEventListener('click', e => {
        if (e.target.closest('[data-open-room-backup]')) app.open('room:backup');
      });
      app.on('sync:room', () => { if (el.isConnected) fillBackups(el); });
      app.on('sync:status', () => { if (el.isConnected) fillBackups(el); });
      $('[data-backup-now]').addEventListener('click', () => {
        if (store.backupNow('manual')) ui.toast('System', 'Backup saved.');
        else ui.warn({ tag: 'Storage full', title: 'No backup saved', body: 'Storage is full, so a backup could not be saved. Export your data to keep a copy.' });
        fillBackups(el);
      });
      $('[data-backups]').addEventListener('click', async e => {
        const b = e.target.closest('[data-restore]'); if (!b) return;
        const i = Number(b.dataset.restore);
        const bk = store.backups()[i]; if (!bk) return;
        const ok = await ui.confirm({ title: 'Restore this backup?', body: `Your current save will be replaced by the "${backupLabel(bk.reason)}" backup from ${new Date(bk.at).toLocaleString()}. The current save is backed up first.`, danger: true, confirmLabel: 'Restore backup' });
        if (!ok) return;
        const r = await replaceAsking(anyway => store.restore(i, anyway), 'Restore');
        if (r === 'replaced') ui.toast('System', 'Backup restored.');
        else if (r === 'old') ui.warn({ tag: 'Restore error', title: 'Restore failed', body: 'That backup is from an older version and cannot be restored. Keep your current save or use Reset campaign to start fresh.' });
        else if (r === 'unreadable') ui.warn({ tag: 'Restore error', title: 'Restore failed', body: 'That backup could not be read.' });
      });
    },
    update(el) { fillBackups(el); },
  });

  function fillShare(el) {
    const gm = app.isGM();
    const gmRow = el.querySelector('[data-share-gm]');
    const plRow = el.querySelector('[data-share-player]');
    if (gmRow) gmRow.hidden = !gm;
    if (plRow) plRow.hidden = gm;
  }

  app.registerPanel({
    view: 'settings', id: 'settings-share', tab: 'backup', order: 30, title: 'Custom content',
    mount(el) {
      const box = el.closest('.panel');
      if (box) { box.setAttribute('data-set-block', 'save-backup'); box.setAttribute('data-io-share', ''); }
      el.innerHTML = `<div class="io-ptr" data-share-gm>
          <p class="io-help">Share or import custom statuses, items, skills, monsters, NPCs, bundles, maps, feats, stories, ready gates, and table settings in the Workshop. You can also import a pack file under Export / Import above.</p>
          <button type="button" class="primary" data-open-workshop>Open Workshop</button>
        </div>
        <div class="io-ptr" data-share-player hidden>
          <p class="io-help">Custom content is created and shared in the Workshop (GM mode). If someone sent you a pack code or link, tap Import custom content below or open the link directly.</p>
          <button type="button" data-import-pack>Import custom content</button>
        </div>`;
      el.addEventListener('click', e => {
        if (e.target.closest('[data-open-workshop]')) { app.open('workshop'); return; }
        if (e.target.closest('[data-import-pack]')) { void openImportWindow(); }
      });
      fillShare(el);
    },
    update(el) { fillShare(el); },
  });

  app.registerPanel({
    view: 'settings', id: 'settings-danger', tab: 'backup', order: 40, title: 'Danger zone',
    mount(el) {
      const box = el.closest('.panel');
      if (box) { box.setAttribute('data-set-block', 'save-backup'); box.classList.add('danger-zone'); }
      el.innerHTML = `<p>Reset the whole campaign to a fresh start. A backup is kept, and you must type RESET to confirm.</p>
        <div class="data-actions"><button type="button" class="danger" data-reset>Reset campaign</button></div>`;
      el.querySelector('[data-reset]').addEventListener('click', async () => {
        const v = await ui.promptText({
          danger: true,
          tag: 'Reset campaign',
          title: 'Reset campaign?',
          body: 'Resetting replaces every hunter in this campaign. A backup is saved first.',
          label: 'Type RESET to confirm',
          value: '',
          maxlength: 10,
          confirmLabel: 'Reset campaign',
          match: { word: 'RESET', error: 'Type RESET to confirm.' },
        });
        if (v === null) return;
        if (await replaceAsking(anyway => store.reset(anyway), 'Reset') === 'replaced') ui.toast('System', 'Campaign has been reset.');
      });
    },
  });

  app.find.provide({
    id: 'io',
    who: 'both',
    rows: () => {
      const ic = placeIcon('backup');
      return [
        { label: 'Export campaign', who: 'both', meta: 'Backup and restore', group: 'This phone', icon: ic, keywords: ['save', 'download', 'json', 'backup'], open: () => app.open('settings:settings-export') },
        { label: 'Export active hunter', who: 'both', meta: 'Backup and restore', group: 'This phone', icon: ic, keywords: ['save', 'download', 'hunter', 'backup'], open: () => app.open('settings:settings-export') },
        { label: 'Import save or pack file', who: 'both', meta: 'Backup and restore', group: 'This phone', icon: ic, keywords: ['import', 'restore', 'file', 'pack'], open: () => app.open('settings:settings-export') },
        { label: 'Back up now', who: 'both', meta: 'Backup and restore', group: 'This phone', icon: ic, keywords: ['backup', 'snapshot', 'save'], open: () => app.open('settings:settings-backups') },
        { label: 'Share custom content', who: 'gm', meta: 'Workshop', group: 'Prep', icon: placeIcon('workshop'), keywords: ['pack', 'code', 'link', 'share', 'homebrew'], open: () => { void shareOpen(); } },
        { label: 'Import custom content', who: 'both', meta: 'Workshop · Custom content', group: 'This phone', icon: ic, keywords: ['pack', 'code', 'link', 'import', 'homebrew'], open: () => { void openImportWindow(); } },
        { label: 'Reset campaign', who: 'both', meta: 'Danger zone', group: 'This phone', icon: placeIcon('settings'), keywords: ['reset', 'wipe', 'fresh'], open: () => app.open('settings:settings-danger') },
      ];
    },
  });
}
