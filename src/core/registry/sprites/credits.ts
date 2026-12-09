// credits.ts: hand-written plain-text formatter for public/sprites/CREDITS.txt (Fable review-5 ruling (a)).
// Pure core module (no DOM, no fs, no module-level let). Not bundled into app.js.
import { PNG_LICENSE_URLS, type SpritePngProvenanceRow } from './png-provenance.ts';
import { PNG_ORIGINAL_PROVENANCE, type SpritePngOriginalRow } from './png-original-provenance.ts';

/** Formats the deterministic plain-text `public/sprites/CREDITS.txt` file from upstream and original provenance rows. */
export function formatPngCredits(
  rows: readonly SpritePngProvenanceRow[],
  originals: readonly SpritePngOriginalRow[] = PNG_ORIGINAL_PROVENANCE,
): string {
  const out: string[] = [
    'THE HUNTER SYSTEM: SPRITE CREDITS',
    'Generated from src/core/registry/sprites/png-provenance.ts. Do not edit by hand.',
    'Upstream PNGs under public/sprites/wesnoth-7284df50/ and public/sprites/dcss-6c740408/ are unchanged upstream files. Each keeps its own upstream license.',
    'Original PNGs under public/sprites/original/ were created for this app with Nano Banana 3 via Antigravity.',
    'License texts beside this file: licenses/GPL-2.0.txt and licenses/CC-BY-SA-4.0.txt.',
    'Upstream notices beside this file: wesnoth-7284df50/copyright, dcss-6c740408/LICENSE, and crawl-tiles-a6ea1655/ARTISTS.md.',
    '',
  ];
  for (const row of rows) {
    const upstreamUrl = `${row.repo}/blob/${row.commit}/${row.upstreamPath}`;
    const licenseUrl = PNG_LICENSE_URLS[row.license];
    out.push(
      `${row.publicPath} | artist: ${row.artist} | license: ${row.license} (${licenseUrl}) | upstream: ${upstreamUrl} | changes: ${row.drawEffects}`,
    );
  }
  if (originals.length > 0) {
    out.push('', 'ORIGINAL SPRITE ART');
    for (const row of originals) {
      out.push(
        `${row.publicPath} | source: ${row.generator} | date: ${row.createdDate} | prompt: ${row.prompt} | changes: ${row.drawEffects}`,
      );
    }
  }
  return `${out.join('\n')}\n`;
}
