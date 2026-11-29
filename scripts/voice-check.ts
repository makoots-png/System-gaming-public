// CLI voice checker for draft markdown and text files anywhere on disk.
// Usage: bun scripts/voice-check.ts <file...>
// Runs the full VOICE_RULES table from scripts/voice-rules.ts, prints `file:line: rule-id: matched text`
// followed by the fix, and exits 1 on any hit. Refuses .ts/.js/.json because tests/lint.test.ts covers src.

import { VOICE_RULES, checkText, scanMarkdown, type VoiceHit } from './voice-rules.ts';

const REFUSED_EXT = /\.(?:ts|js|json)$/i;
const MARKDOWN_EXT = /\.(?:md|markdown)$/i;

/** Checks one text or markdown string using the scanner matching `filePath`'s extension. */
export function checkFileContent(filePath: string, content: string): VoiceHit[] {
  return MARKDOWN_EXT.test(filePath)
    ? scanMarkdown(content, VOICE_RULES, { skipFences: false })
    : checkText(content, VOICE_RULES);
}

/** Formats one hit as `file:line: rule-id: matched text` followed by its fix line. */
export function formatVoiceHit(filePath: string, hit: VoiceHit): string {
  return `${filePath}:${hit.line}: ${hit.ruleId}: ${hit.match}\n  fix: ${hit.fix}`;
}

/** Returns an error message when `filePath` has a source extension covered by `tests/lint.test.ts`, else null. */
export function refusedSourceError(filePath: string): string | null {
  if (!REFUSED_EXT.test(filePath)) return null;
  return `Refused ${filePath}: tests/lint.test.ts covers src (.ts/.js/.json). Run: bun test tests/lint.test.ts`;
}

async function runCli(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.error('Usage: bun scripts/voice-check.ts <file...>');
    process.exit(1);
  }

  let failed = false;
  for (const filePath of args) {
    const refused = refusedSourceError(filePath);
    if (refused) {
      console.error(refused);
      failed = true;
      continue;
    }
    const file = Bun.file(filePath);
    if (!(await file.exists())) {
      console.error(`File not found: ${filePath}`);
      failed = true;
      continue;
    }
    const content = await file.text();
    const hits = checkFileContent(filePath, content);
    for (const hit of hits) {
      console.log(formatVoiceHit(filePath, hit));
      failed = true;
    }
  }

  if (failed) process.exit(1);
}

if (import.meta.main) {
  await runCli();
}
