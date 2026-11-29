// Shared mechanical voice rules for `tests/lint.test.ts` and `scripts/voice-check.ts`.
// Pure module: no filesystem access and no imports from `tests/`.

/** One rejected line used as a self-test fixture for a voice rule, with where it came from. */
export type VoiceExample = {
  readonly text: string;
  readonly source: string;
};

/** One mechanical voice rule shared by `tests/lint.test.ts` and `scripts/voice-check.ts`. */
export type VoiceRule = {
  readonly id: string;
  readonly re: RegExp;
  readonly fix: string;
  readonly bad: readonly VoiceExample[];
  readonly fine: readonly string[];
};

/** One rule match in a text or markdown input, with its 1-based line number and matched span. */
export type VoiceHit = {
  readonly ruleId: string;
  readonly line: number;
  readonly match: string;
  readonly fix: string;
};

/** One parsed row from `tests/voice-exceptions.tsv`. */
export type VoiceException = {
  readonly ruleId: string;
  readonly path: string;
  readonly match: string;
  readonly expires: string;
  readonly reason: string;
  readonly line: number;
};

/** Parse and expiry validation result from `parseVoiceExceptions`. */
export type VoiceExceptionParse = {
  readonly rows: readonly VoiceException[];
  readonly errors: readonly string[];
};

/** One source literal or GM markdown file passed into `scanVoiceTargets`. */
export type VoiceRepoTarget = {
  readonly kind: 'prose' | 'markdown';
  readonly path: string;
  readonly line: number;
  readonly text: string;
};

/** One match produced by `scanVoiceTargets`, with repo-relative path and 1-based line. */
export type VoiceRepoHit = VoiceHit & {
  readonly path: string;
};

/** Result of applying `tests/voice-exceptions.tsv` rows to hits for one rule. */
export type VoiceExceptionResult = {
  readonly unexcused: readonly VoiceRepoHit[];
  readonly unused: readonly VoiceException[];
};

/** Em dash, spaced en dash, or spaced double hyphen in prose (`docs/guide/voice.md` section 3). */
export const EM_DASH = /\u2014|\s\u2013\s|\s--\s/;

/** Semicolon joining two clauses in prose (`docs/guide/voice.md` section 3). */
export const SEMICOLON_CLAUSE = /[A-Za-z0-9)"'.]\s*;\s+[A-Za-z]/;

/** Filler word "just" in prose (`docs/guide/voice.md` section 3). */
export const JUST_FILLER = /\bjust\b/i;

/** Pruned list of AI-ism and marketing filler words (`docs/guide/voice.md` section 3). */
export const AI_FILLER = /\b(seamlessly|effortlessly|dive\s+in|empower(?:s|ed|ing)?|tapestry|streamlin(?:e|es|ed|ing))\b/i;

/** British spellings banned in favor of American spelling (`docs/guide/voice.md` section 3). */
export const BRITISH = /\b(colou?r(?<=colour)\w*|centre\w*|defence\w*|armour\w*|harbour\w*|honour\w*|favour\w*|behaviour\w*|cancell(ed|ing)|travell(ed|ing)|levell(ed|ing)|labell(ed|ing)|modell(ed|ing)|realis(e|ed|es|ing)|recognis(e|ed|es|ing)|organis(e|ed|es|ing)|apologis(e|ed|es|ing)|analys(e|ed|es|ing)|grey\w*|catalogue\w*|licence|offence|metre\w*|theatre|labour\w*|rumour\w*|valour|splendour|armoury|judgement\w*|programme\w*|whilst|amongst|learnt|spelt|dreamt|fulfil|enrol|vigour|rigour|odour|saviour|neighbour\w*|flavour\w*|humour\w*|mould\w*|plough\w*|sceptic\w*|tyres?|jewellery|marvellous|practis(e|ed|es|ing))\b/i;

const PAST_VERB = String.raw`(?:[a-z]{2,}ed|fell|broke|bled|fled|shook|sank|struck|tore|woke|spoke|stole|froze|rose|chose|drove|rode|wrote|bore|swore|wore|held|left|lost|kept|slept|wept|crept|swept|bent|lent|sent|spent|built|burnt|dealt|felt|knelt|meant|met|lit|bit|hid|slid|split|cut|shut|hurt|hit|let|set|put|cast|cost|burst|thrust|hung|clung|flung|slung|stung|strung|swung|wrung|dug|spun|stuck|won|ran|began|drank|rang|sang|shrank|sprang|stank|swam|came|became|gave|forgave|took|forsook|mistook|stood|went|saw|knew|grew|blew|flew|threw|drew|slew|lay|paid|said|made|had|did|was|were|got|shot|forgot|sat|ate|beat|caught|taught|bought|brought|fought|sought|thought|bound|found|ground|wound|told|sold|heard)`;
const NO_NOUN_PAST = String.raw`\bno\s+[a-z]+\s+${PAST_VERB}\b`;
const CHAIN_SEP = String.raw`[\`"'”]*\s*[,;.!:]?\s*[\`"'“]*(?:and\s+)?`;

/** Two or more consecutive "no <noun> <past verb>" clauses. */
export const INCANTATION_CHAIN = new RegExp(
  String.raw`${NO_NOUN_PAST}(?:${CHAIN_SEP}${NO_NOUN_PAST})+(?:${CHAIN_SEP}none\s+ever\s+would\s+have\b)?`,
  'i',
);

/** Vague abstract nouns ("schedule" or "signature" as empty, or "does not / doesn't cover this/that/your schedule/signature"). */
export const ABSTRACT_STATE = /\b(?:(?:schedule|signature)\s+(?:was|is|were|are)\s+empty|(?:does\s+not|doesn't)\s+cover\s+(?:this|that|your)\s+(?:schedule|signature))\b/i;

const CONTRACTION_PREFIX = String.raw`(?:that|what|where|how|when|why|it|let|who|there|here|he|she)`;
const POSSESSIVE_WORD = String.raw`(?!(?:${CONTRACTION_PREFIX})['\u2019]s\b)[A-Za-z]+['\u2019]s\b`;

/** Stacked possessives ("X's Y's" or nested "X's <noun> on/of/in/for its/their/his/her Y's"), excluding contractions. */
export const POSSESSIVE_CHAIN = new RegExp(
  String.raw`\b${POSSESSIVE_WORD}(?:\s+\b${POSSESSIVE_WORD}|\s+[A-Za-z0-9-]+\s+(?:on|of|in|for)\s+(?:its|their|his|her)\s+\b${POSSESSIVE_WORD})`,
  'i',
);

const OLD_VOICE_RULES: readonly VoiceRule[] = [
  {
    id: 'em-dash',
    re: EM_DASH,
    fix: 'Replace em dashes, spaced en dashes, and " -- " with a period, comma, colon, or parentheses (write "to" for a range). State the literal fact (what changed, by how much, for whom) with the number or name in the sentence. Run: bun scripts/voice-check.ts <file>',
    bad: [
      { text: 'Skill levels run 1 \u2013 10.', source: 'docs/guide/voice.md section 3 (spaced en dash)' },
      { text: 'The gate closed \u2014 no reward was paid.', source: 'docs/guide/voice.md section 3 (em dash)' },
      { text: 'Wait here -- the GM calls the roll.', source: 'docs/guide/voice.md section 3 (double hyphen)' },
    ],
    fine: [
      'Skill levels run from 1 to 10. Level 10 shows MAX.',
      'The gate closed. No reward was paid.',
    ],
  },
  {
    id: 'semicolon-clause',
    re: SEMICOLON_CLAUSE,
    fix: 'Split the clauses into two sentences instead of joining them with a semicolon. State the literal fact (what changed, by how much, for whom) with the number or name in the sentence. Run: bun scripts/voice-check.ts <file>',
    bad: [
      { text: 'A hidden second dungeon; the GM reveals it.', source: 'src/views/rulesref.js via docs/guide/voice.md section 3' },
      { text: 'Approve gives it to Mira; fold Award to leave it waiting.', source: 'src/core/hunter/pending.ts via docs/guide/voice.md section 3' },
    ],
    fine: [
      'A hidden second dungeon. The GM reveals it.',
      'Tap Approve to give it to Mira. Close Award to leave it waiting.',
    ],
  },
  {
    id: 'just-filler',
    re: JUST_FILLER,
    fix: 'Cut "just", or name the exact time or limit ("right before", "only"). State the literal fact (what changed, by how much, for whom) with the number or name in the sentence. Run: bun scripts/voice-check.ts <file>',
    bad: [
      { text: 'No DC (just roll)', source: 'src/core/dc-pick.ts via docs/guide/voice.md section 3' },
      { text: 'It fires just before the turn of the target you pick.', source: 'src/core/combat/fight-view.ts via docs/guide/voice.md section 3' },
    ],
    fine: [
      'No DC (roll only)',
      "It fires right before that target's turn.",
    ],
  },
  {
    id: 'ai-filler',
    re: AI_FILLER,
    fix: 'Replace AI-ism filler with a plain, literal verb or noun. State the literal fact (what changed, by how much, for whom) with the number or name in the sentence. Run: bun scripts/voice-check.ts <file>',
    bad: [
      { text: 'Syncs seamlessly across phones.', source: 'tests/lint.test.ts AI_FILLER fixture' },
      { text: 'Effortlessly manage your party.', source: 'tests/lint.test.ts AI_FILLER fixture' },
      { text: 'Dive in and start the session.', source: 'tests/lint.test.ts AI_FILLER fixture' },
      { text: 'Empowers Shield Slam on hit.', source: 'tests/lint.test.ts AI_FILLER fixture' },
      { text: 'A rich tapestry of guilds.', source: 'tests/lint.test.ts AI_FILLER fixture' },
      { text: 'Streamlines your party setup.', source: 'tests/lint.test.ts AI_FILLER fixture' },
    ],
    fine: [
      'In GM mode, you can grant XP on this device.',
      'Second chamber unlocks after the first boss falls.',
      'A three-day journey through the gate.',
      'Delve deeper to unleash the boss.',
      'Monster info recorded: Goblin (E).',
    ],
  },
  {
    id: 'british-spelling',
    re: BRITISH,
    fix: 'Use American spelling (color, center, defense, armor, harbor, canceled, gray, judgment). State the literal fact (what changed, by how much, for whom) with the number or name in the sentence. Run: bun scripts/voice-check.ts <file>',
    bad: [
      { text: 'Put a shield on a hunter standing on its centre tile.', source: 'src/core/combat/fight-view.ts via docs/guide/voice.md section 3' },
      { text: 'Advantage on its next defence roll.', source: 'src/core/registry/keystones.ts via docs/guide/voice.md section 3' },
      { text: 'The action is cancelled.', source: 'src/core/combat/fight-turn.ts via docs/guide/voice.md section 3' },
    ],
    fine: [
      'Put a shield on a hunter standing on its center tile.',
      'Advantage on its next defense roll.',
      'The action is canceled.',
    ],
  },
];

/** The three new rules that run over `proseLiterals()` and GM markdown under `docs/world` and `docs/gm`. */
export const NEW_VOICE_RULES: readonly VoiceRule[] = [
  {
    id: 'incantation-chain',
    re: INCANTATION_CHAIN,
    fix: 'Drop the "no <noun> <past verb>" incantation chain. State the literal fact (what changed, by how much, for whom) with the number or name in the sentence, e.g. "Your level cap is still 20. You paid 0 gold. Your class is unchanged." Run: bun scripts/voice-check.ts <file>',
    bad: [
      { text: 'NO CAP FELL, NO GOLD BLED, NO CLASS BROKE, AND NONE EVER WOULD HAVE.', source: 'neon-bluff.md:28, design-ledger-v2.md:288, neon-epic.md:12' },
      { text: 'NO CAP FELL, NO GOLD BLED, NO CLASS BROKE.', source: 'design-ledger.md:41, the owner Nov 28 22:21' },
      { text: 'No shield broke, no blade moved.', source: 'synthetic' },
      { text: 'NO CAP **FELL**, NO GOLD **BLED**.', source: 'synthetic (emphasis variant)' },
    ],
    fine: [
      'Your level cap is still 20. You paid 0 gold. Your class is unchanged.',
      'No backup saved',
      'No hunters selected',
      'No System debt, no keepsake loss, and no promise quest.',
      'Second chamber unlocks after the first boss falls.',
    ],
  },
  {
    id: 'abstract-state',
    re: ABSTRACT_STATE,
    fix: 'Replace vague abstract state ("schedule", "signature", "does not cover ...") with the literal fact (what changed, by how much, for whom) and put the number or name in the sentence. Add a word to ABSTRACT_STATE in scripts/voice-rules.ts when the owner rejects a line using it. Run: bun scripts/voice-check.ts <file>',
    bad: [
      { text: 'THE PENALTY SCHEDULE WAS EMPTY.', source: 'design-ledger.md:284, neon-v3.md:51, the owner Nov 28 22:34' },
      { text: 'NOTE FOR YOUR FILE: THE PAGE 4 PENALTY SCHEDULE WAS EMPTY.', source: 'design-ledger.md:295, neon-v3.md:62' },
      { text: 'EPIC RANK DOES NOT COVER THIS SIGNATURE.', source: 'design-ledger.md:285, neon-v3.md:52, the owner Nov 28 22:34' },
      { text: 'This contract does not cover this signature.', source: 'synthetic' },
      { text: '_The penalty schedule was empty._', source: 'synthetic (emphasis variant)' },
      { text: 'The penalty schedule was **empty**.', source: 'synthetic (emphasis variant)' },
      { text: 'your hunter\u2019s schedule was empty', source: 'synthetic (emphasis variant)' },
    ],
    fine: [
      'The schedule is on page 2.',
      'Your signature is on page 4.',
      'Your level cap is still 20. You paid 0 gold. Your class is unchanged.',
      'EPIC WAS TOO SMALL.',
      'You kept your class, your level cap, and your gold.',
    ],
  },
  {
    id: 'possessive-chain',
    re: POSSESSIVE_CHAIN,
    fix: 'Do not stack possessives ("X\'s Y\'s" or nested "X\'s <noun> on its Y\'s"). Rewrite with "of" or split into two sentences, stating the literal fact (what changed, by how much, for whom) with the number or name in the sentence. Run: bun scripts/voice-check.ts <file>',
    bad: [
      { text: "a grade's factor on its tier's price", source: 'src/core/rules.ts via docs/guide/voice.md section 3' },
      { text: "the gate's Clear's pot", source: 'docs/guide/voice.md section 3' },
      { text: "the fight's weight's", source: 'docs/guide/voice.md section 3' },
    ],
    fine: [
      "That's what's left.",
      "It's the GM's call.",
      "Let's check Mira's bag.",
      "There's Kai's shield.",
      "He's the guild's lead.",
      "Where's Mira's bag?",
      "How's Kai's HP?",
      "The roll compares the target's Will with the user's Accuracy.",
    ],
  },
];

/** Full mechanical voice rule table shared by `scripts/voice-check.ts` and `tests/lint.test.ts`. */
export const VOICE_RULES: readonly VoiceRule[] = [...OLD_VOICE_RULES, ...NEW_VOICE_RULES];

/** Rule IDs added by the Nov 28 vague/noun-verb/possessive-chain check, derived from `NEW_VOICE_RULES`. */
export const NEW_VOICE_RULE_IDS: readonly string[] = NEW_VOICE_RULES.map(r => r.id);

/** Normalizes a matched span for baseline and exception comparison: lowercased with whitespace collapsed. */
export function normalizeVoiceMatch(span: string): string {
  return span.replace(/\s+/g, ' ').trim().toLowerCase();
}

type ParagraphLine = { readonly line: number; readonly text: string };

function normalizeScanText(text: string): string {
  return text
    .replace(/[*_~`]/g, '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"');
}

function scanParagraph(lines: readonly ParagraphLine[], rules: readonly VoiceRule[]): VoiceHit[] {
  if (lines.length === 0) return [];
  const offsets: { readonly start: number; readonly line: number }[] = [];
  let joined = '';
  for (const item of lines) {
    const piece = normalizeScanText(item.text).replace(/[ \t]+/g, ' ').trim();
    if (!piece) continue;
    if (joined.length > 0) joined += ' ';
    offsets.push({ start: joined.length, line: item.line });
    joined += piece;
  }
  if (!joined) return [];

  const lineOfOffset = (offset: number): number => {
    let line = offsets[0]!.line;
    for (const o of offsets) {
      if (o.start <= offset) line = o.line;
      else break;
    }
    return line;
  };

  const found: { readonly line: number; readonly offset: number; readonly hit: VoiceHit }[] = [];
  for (const rule of rules) {
    const flags = rule.re.flags.includes('g') ? rule.re.flags : `${rule.re.flags}g`;
    const re = new RegExp(rule.re.source, flags);
    for (const m of joined.matchAll(re)) {
      const offset = m.index ?? 0;
      const line = lineOfOffset(offset);
      found.push({
        line,
        offset,
        hit: {
          ruleId: rule.id,
          line,
          match: m[0].replace(/\s+/g, ' ').trim(),
          fix: rule.fix,
        },
      });
    }
  }
  found.sort((a, b) => a.line - b.line || a.offset - b.offset || a.hit.ruleId.localeCompare(b.hit.ruleId));
  return found.map(f => f.hit);
}

/**
 * Checks plain text against `rules` (default: all `VOICE_RULES`).
 * Splits on blank lines and collapses wrapped lines within a paragraph while reporting each hit's 1-based start line.
 */
export function checkText(text: string, rules: readonly VoiceRule[] = VOICE_RULES): VoiceHit[] {
  const rawLines = text.split(/\r?\n/);
  const hits: VoiceHit[] = [];
  let para: ParagraphLine[] = [];
  const flush = (): void => {
    if (para.length > 0) {
      hits.push(...scanParagraph(para, rules));
      para = [];
    }
  };
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i]!;
    if (line.trim() === '') {
      flush();
      continue;
    }
    para.push({ line: i + 1, text: line });
  }
  flush();
  return hits;
}

/** Options for `scanMarkdown`. */
export type ScanMarkdownOptions = {
  readonly skipFences?: boolean;
};

/**
 * Checks markdown against `rules` (default: all `VOICE_RULES`).
 * Skips fenced code blocks (` ``` ` / `~~~`) when `options.skipFences` is true (the default), scans by paragraph
 * with newlines collapsed so a hard wrap cannot hide a phrase, strips leading blockquote markers (`>`), and never
 * skips lines because they contain "Bad:" or "banned".
 */
export function scanMarkdown(
  text: string,
  rules: readonly VoiceRule[] = VOICE_RULES,
  options: ScanMarkdownOptions = {},
): VoiceHit[] {
  const skipFences = options.skipFences ?? true;
  const rawLines = text.split(/\r?\n/);
  const hits: VoiceHit[] = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let para: ParagraphLine[] = [];

  const flush = (): void => {
    if (para.length > 0) {
      hits.push(...scanParagraph(para, rules));
      para = [];
    }
  };

  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i]!;
    const stripped = raw.replace(/^\s*(?:>\s*)+/, '');
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(stripped);
    if (fenceMatch) {
      const marker = fenceMatch[1]!;
      if (!inFence) {
        flush();
        inFence = true;
        fenceChar = marker[0]!;
        fenceLen = marker.length;
        continue;
      }
      if (marker[0] === fenceChar && marker.length >= fenceLen && /^\s*(`{3,}|~{3,})\s*$/.test(stripped)) {
        flush();
        inFence = false;
        continue;
      }
    }
    if (inFence && skipFences) continue;
    if (stripped.trim() === '' || /^\s*(?:---+|\*\*\*+|___+)\s*$/.test(stripped)) {
      flush();
      continue;
    }
    if (/^\s*#{1,6}\s/.test(stripped)) {
      flush();
      hits.push(...scanParagraph([{ line: i + 1, text: stripped }], rules));
      continue;
    }
    if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(stripped)) {
      flush();
    }
    para.push({ line: i + 1, text: stripped });
  }
  flush();
  return hits;
}

const EXCEPTION_RULE_IDS = new Set<string>(NEW_VOICE_RULE_IDS);
const MS_PER_DAY = 86_400_000;
const MAX_EXCEPTION_DAYS = 366;

function parseIsoDateMs(raw: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const ms = Date.UTC(year, month - 1, day);
  const dt = new Date(ms);
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) return null;
  return ms;
}

/**
 * Parses and validates `tests/voice-exceptions.tsv` content (`rule-id<TAB>path<TAB>matched text<TAB>YYYY-MM-DD<TAB>reason`).
 * Fails any row with missing fields, an id outside `NEW_VOICE_RULE_IDS`, an invalid date, an expiry earlier than
 * `today`, or an expiry more than 366 days after `today`.
 */
export function parseVoiceExceptions(tsv: string, today: string): VoiceExceptionParse {
  const todayMs = parseIsoDateMs(today);
  if (todayMs === null) throw new Error(`invalid today date: ${today}`);
  const rows: VoiceException[] = [];
  const errors: string[] = [];
  const lines = tsv.split(/\r?\n/);
  const validIds = NEW_VOICE_RULE_IDS.join(', ');

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const lineNum = i + 1;
    const parts = raw.split('\t');
    if (parts.length !== 5) {
      errors.push(`tests/voice-exceptions.tsv:${lineNum}: expected 5 tab-separated fields (rule-id, path, matched text, YYYY-MM-DD, reason), found ${parts.length}. Fix or delete the row, then run: bun scripts/voice-check.ts <file>`);
      continue;
    }
    const ruleId = parts[0]!.trim();
    const path = parts[1]!.trim();
    const match = parts[2]!.trim();
    const expires = parts[3]!.trim();
    const reason = parts[4]!.trim();

    if (!ruleId || !path || !match || !expires || !reason) {
      errors.push(`tests/voice-exceptions.tsv:${lineNum}: missing field in exception row (rule-id, path, matched text, YYYY-MM-DD, reason are all required). Fix or delete the row, then run: bun scripts/voice-check.ts <file>`);
      continue;
    }
    if (!EXCEPTION_RULE_IDS.has(ruleId)) {
      errors.push(`tests/voice-exceptions.tsv:${lineNum}: unsupported rule-id "${ruleId}" (valid ids: ${validIds}). Fix or delete the row. Run: bun scripts/voice-check.ts <file>`);
      continue;
    }
    const expiresMs = parseIsoDateMs(expires);
    if (expiresMs === null) {
      errors.push(`tests/voice-exceptions.tsv:${lineNum}: invalid expiry date "${expires}" for ${ruleId} (expected YYYY-MM-DD). Fix or delete the row. Run: bun scripts/voice-check.ts <file>`);
      continue;
    }
    if (expires < today) {
      errors.push(`tests/voice-exceptions.tsv:${lineNum}: exception for ${ruleId} in ${path} expired on ${expires} (today is ${today}). Rewrite the line to state the literal fact (what changed, by how much, for whom) with the number or name in the sentence, or renew the exception. Run: bun scripts/voice-check.ts <file>`);
      continue;
    }
    const diffDays = (expiresMs - todayMs) / MS_PER_DAY;
    if (diffDays > MAX_EXCEPTION_DAYS) {
      errors.push(`tests/voice-exceptions.tsv:${lineNum}: exception for ${ruleId} in ${path} expires on ${expires} (${diffDays} days after ${today}); exceptions last at most a year (366 days). Shorten the expiry or rewrite the line. Run: bun scripts/voice-check.ts <file>`);
      continue;
    }
    rows.push({ ruleId, path, match: normalizeVoiceMatch(match), expires, reason, line: lineNum });
  }

  return { rows, errors };
}

/**
 * Scans repo prose literals and GM markdown files for one rule, skipping `docs/guide/voice.md`.
 */
export function scanVoiceTargets(rule: VoiceRule, targets: readonly VoiceRepoTarget[]): VoiceRepoHit[] {
  const out: VoiceRepoHit[] = [];
  for (const target of targets) {
    if (target.kind === 'markdown' && target.path === 'docs/guide/voice.md') continue;
    const hits = target.kind === 'markdown'
      ? scanMarkdown(target.text, [rule])
      : checkText(target.text, [rule]);
    for (const hit of hits) {
      out.push({
        ...hit,
        path: target.path,
        line: target.kind === 'markdown' ? hit.line : target.line + hit.line - 1,
      });
    }
  }
  return out;
}

/**
 * Filters hits for one rule against parsed exception rows, returning unexcused hits and any exception row for
 * `rule.id` that matched nothing.
 */
export function applyVoiceExceptions(
  rule: VoiceRule,
  hits: readonly VoiceRepoHit[],
  exceptions: readonly VoiceException[],
): VoiceExceptionResult {
  const mine = exceptions.filter(e => e.ruleId === rule.id);
  const used = new Set<VoiceException>();
  const unexcused: VoiceRepoHit[] = [];

  for (const hit of hits) {
    const norm = normalizeVoiceMatch(hit.match);
    const matched = mine.filter(e => e.path === hit.path && e.match === norm);
    if (matched.length > 0) {
      for (const e of matched) used.add(e);
    } else {
      unexcused.push(hit);
    }
  }

  return {
    unexcused,
    unused: mine.filter(e => !used.has(e)),
  };
}
