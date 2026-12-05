// provenance.ts: source-kind and licence provenance table for every sprite document.
// Pure core module: keeps copyleft art out unless explicitly approved and records painted vs generated sources.

/** Allowed source authoring mode for a sprite document. */
export type SpriteSourceKind = 'painted' | 'generated';

/** Allowed licences for sprite documents in this repository (round 8 ruling). */
export const SPRITE_ALLOWED_LICENSES = ['original', 'public-domain', 'CC0', 'CC-BY'] as const;

/** One permitted sprite licence value. */
export type SpriteLicense = (typeof SPRITE_ALLOWED_LICENSES)[number];

/** Provenance record for an original sprite document (hand-painted or procedurally generated). */
export type SpriteOriginalProvenance = {
  readonly id: string;
  readonly file: string;
  readonly source: SpriteSourceKind;
  readonly origin: 'original';
  readonly license: 'original';
  readonly notes: string;
};

/** Provenance record for an adapted third-party sprite document under a permitted licence. */
export type SpriteAdaptedProvenance = {
  readonly id: string;
  readonly file: string;
  readonly source: SpriteSourceKind;
  readonly origin: 'adapted';
  readonly license: Exclude<SpriteLicense, 'original'>;
  readonly sourceFile: string;
  readonly upstreamCommit: string;
  readonly author: string;
  readonly changes: string;
};

/** One row of the sprite provenance table. */
export type SpriteProvenanceEntry = SpriteOriginalProvenance | SpriteAdaptedProvenance;

const orig = (id: string, file: string, source: SpriteSourceKind, notes: string): SpriteOriginalProvenance => ({
  id,
  file,
  source,
  origin: 'original',
  license: 'original',
  notes,
});

/** Provenance table covering every shipped sprite document, keyed by document id. */
export const SPRITE_PROVENANCE: Readonly<Record<string, SpriteProvenanceEntry>> = {
  'hunter-body': orig('hunter-body', 'hunter.ts', 'painted', 'Hand-painted original 3/4 hunter base body'),
  'hunter-coat': orig('hunter-coat', 'hunter.ts', 'painted', 'Hand-painted original 3/4 hunter trenchcoat outfit and cast sigil'),
  'hunter-hair-swept': orig('hunter-hair-swept', 'hunter.ts', 'painted', 'Hand-painted original 3/4 swept hunter hair'),
  'hunter-hair-ponytail': orig('hunter-hair-ponytail', 'hunter.ts', 'painted', 'Hand-painted original 3/4 ponytail hunter hair'),
  'hunter-sword': orig('hunter-sword', 'hunter.ts', 'painted', 'Hand-painted original 3/4 hunter runeblade and slash smear'),
  'hunter-bow': orig('hunter-bow', 'hunter.ts', 'painted', 'Hand-painted original 3/4 hunter recurve bow and arrow shot'),
  'enemy-beast': orig('enemy-beast', 'enemy-beast.ts', 'generated', 'Generated original beast sheet (cut 1)'),
  'enemy-undead': orig('enemy-undead', 'enemy-undead.ts', 'generated', 'Generated original undead sheet (cut 1)'),
  'enemy-insect': orig('enemy-insect', 'enemy-insect.ts', 'generated', 'Generated original insect sheet (cut 1)'),
  'enemy-construct': orig('enemy-construct', 'enemy-construct.ts', 'generated', 'Generated original construct sheet (cut 1)'),
  'enemy-demon': orig('enemy-demon', 'enemy-demon.ts', 'painted', 'Hand-painted original 3/4 abyssal horned demon warlord'),
  'enemy-spirit': orig('enemy-spirit', 'enemy-spirit.ts', 'generated', 'Generated original spirit sheet (cut 1)'),
  'enemy-humanoid': orig('enemy-humanoid', 'enemy-humanoid.ts', 'generated', 'Generated original humanoid sheet (cut 1)'),
  'enemy-dragon': orig('enemy-dragon', 'enemy-dragon.ts', 'painted', 'Hand-painted original 3/4 coiled crimson-gold battle drake'),
  'enemy-giant': orig('enemy-giant', 'enemy-giant.ts', 'generated', 'Generated original giant sheet (cut 1)'),
  'enemy-plant': orig('enemy-plant', 'enemy-plant.ts', 'generated', 'Generated original plant sheet (cut 1)'),
  'enemy-elemental': orig('enemy-elemental', 'enemy-elemental.ts', 'generated', 'Generated original elemental sheet (cut 1)'),
  'enemy-fey': orig('enemy-fey', 'enemy-fey.ts', 'generated', 'Generated original fey sheet (cut 1)'),
  'enemy-aquatic': orig('enemy-aquatic', 'enemy-aquatic.ts', 'generated', 'Generated original aquatic sheet (cut 1)'),
  'enemy-aberration': orig('enemy-aberration', 'enemy-aberration.ts', 'generated', 'Generated original aberration sheet (cut 1)'),
  'enemy-ooze': orig('enemy-ooze', 'enemy-ooze.ts', 'generated', 'Generated original ooze sheet (cut 1)'),
  'enemy-celestial': orig('enemy-celestial', 'enemy-celestial.ts', 'generated', 'Generated original celestial sheet (cut 1)'),
};
