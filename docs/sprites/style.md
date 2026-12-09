# Sprite Style Spec (Wesnoth-Matched Pixel Art)

This spec defines the visual standard for all original sprites under `public/sprites/original/` so they match the upstream pixel art in `public/sprites/` on the battle map at both 360 px (phone) and 1280 px (desktop).

All numbers below were measured directly from the committed upstream still PNGs with `python3` (PIL + numpy) after applying the same Rule 11 ground-shadow drop (`#170035` / `#160034` at `alpha < 250`) used at render time.

## 1. Upstream Sprite Audit

The repository ships 15 upstream sprite documents: 13 from **Battle for Wesnoth** (`wesnoth-7284df50`: all 8 hunters plus `enemy-demon-knight`, `enemy-igris`, `enemy-nightgaunt`, `enemy-giant`, and `enemy-kamish`) and 2 from **Dungeon Crawl Stone Soup** (`dcss-6c740408`: `enemy-beru` and `enemy-flayed-ghost`).

| Doc ID | Family | Canvas | Figure Box | `feetY` | Colors (non-team) | Med Palette Step (RGB) | Outer Edge `<45` Luma | Interior Ink `<35` Luma | Checker Dither | Luma `p05/p50/p95` (Range) | Semi-Alpha % |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---|---:|
| `hunter-assassin` | Wesnoth 1x1 | 72x72 | 43x42 | 58 | 27 (22) | 32.4 | 86.4% | 37.9% | 2.3% | 16 / 37 / 186 (170) | 0.0% |
| `hunter-assassin-female` | Wesnoth 1x1 | 72x72 | 43x42 | 58 | 28 (23) | 33.8 | 85.1% | 39.5% | 2.1% | 16 / 37 / 186 (170) | 0.0% |
| `hunter-huntsman` | Wesnoth 1x1 | 72x72 | 42x48 | 59 | 32 (28) | 31.6 | 79.3% | 30.8% | 3.1% | 16 / 56 / 154 (138) | 0.0% |
| `hunter-adept` | Wesnoth 1x1 | 72x72 | 31x42 | 57 | 24 (19) | 37.7 | 93.4% | 19.0% | 8.4% | 7 / 54 / 158 (151) | 0.0% |
| `hunter-adept-female` | Wesnoth 1x1 | 72x72 | 30x42 | 57 | 25 (20) | 37.7 | 92.6% | 15.9% | 8.1% | 7 / 68 / 175 (168) | 0.0% |
| `hunter-necromancer` | Wesnoth 1x1 | 72x72 | 56x53 | 62 | 31 (26) | 30.3 | 74.7% | 22.8% | 5.2% | 7 / 65 / 196 (189) | 0.0% |
| `hunter-necromancer-female` | Wesnoth 1x1 | 72x72 | 56x53 | 62 | 26 (21) | 34.4 | 71.9% | 20.0% | 5.9% | 7 / 65 / 203 (196) | 0.0% |
| `hunter-shocktrooper` | Wesnoth 1x1 | 72x72 | 53x47 | 59 | 11 (7) | 59.1 | 92.1% | 21.3% | 2.8% | 16 / 39 / 236 (220) | 0.0% |
| `enemy-demon-knight` | Wesnoth 1x1 | 72x72 | 58x52 | 59 | 14 (10) | 62.8 | 95.3% | 29.5% | 1.6% | 16 / 39 / 236 (220) | 0.0% |
| `enemy-igris` | Wesnoth 1x1 | 72x72 | 43x55 | 60 | 23 (17) | 46.6 | 69.5% | 30.9% | 4.6% | 7 / 65 / 207 (200) | 0.0% |
| `enemy-nightgaunt` | Wesnoth 1x1 | 72x72 | 49x60 | 66 | 12 (10) | 49.5 | 80.7% | 29.9% | 3.9% | 16 / 44 / 224 (208) | 0.0% |
| `enemy-giant` (Great Troll) | Wesnoth 2x2 | 82x82 | 58x71 | 71 | 22 (18) | 47.7 | 95.9% | 12.6% | 2.2% | 15 / 74 / 205 (190) | 0.0% |
| `enemy-kamish` (Skeletal Dragon) | Wesnoth 3x3 | 152x154 | 142x153 | 152 | 7 (7) | 58.9 | 55.8% | 12.3% | 2.1% | 17 / 87 / 239 (222) | 0.0% |
| `enemy-beru` (`shadow_formicid`) | DCSS 1x1 | 32x32 | 30x29 | 30 | 56 (56) | 2.9 | 100.0% | 32.8% | 1.3% | 4 / 32 / 96 (92) | 1.1% |
| `enemy-flayed-ghost` | DCSS 1x1 | 32x32 | 24x32 | 31 | 58 (58) | 7.3 | 89.3% | 29.6% | 0.3% | 0 / 34 / 217 (217) | 61.6% |

### Native Pixel Grid
- Every upstream sprite is **true 1:1 native pixel art** drawn at `draw.scale = 1` with `image-rendering: pixelated` on the battle map (horizontal adjacent exact-match rate is 20%–37%, confirming single-pixel strokes with zero 2x2 upscaling).
- **Wesnoth 1x1 units** sit on a **72x72** canvas (`anchor: (36, 36)`, `feetY: 57–62`, figure box `30–58 px wide x 42–60 px tall`, `770–1,650` opaque pixels).
- **Wesnoth 2x2 units** (`great-troll`) sit on an **82x82** canvas (`anchor: (41, 41)`, `feetY: 71`, figure box `58x71`, `1,904` opaque pixels).
- **DCSS tiles** sit on a **32x32** canvas (`24–30 px wide x 29–32 px tall`, `455–471` pixels), using 56–58 tightly spaced colors (`step 2.9–7.3`) and, on `flayed_ghost`, 61.6% semi-transparent pixels.

## 2. Chosen Reference Family: Battle for Wesnoth

All original sprites in `public/sprites/original/` match the **Battle for Wesnoth** family:
- **1x1 monsters** match the **72x72 Wesnoth unit** scale (`anchor: (36, 36)`, `feetY: 58`, figure height `28–56 px` depending on creature size class: small beasts/rats `28–34 px`, goblins/mobs `37–44 px`, elites/bosses `46–56 px`).
- **2x2 monsters** (`gate-troll`, `vault-giant`) match the **82x82 Wesnoth Great Troll** scale (`anchor: (41, 41)`, `feetY: 71–79`, figure height `57–78 px`).

**Why Wesnoth over DCSS:**
1. **Majority & party anchor**: 13 of 15 upstream docs—including all 8 hunter wardrobe sprites (`Brakk`, `Mira`, etc.) and 5 of 7 upstream enemies (`Igris`, `Siegetrooper`, `Nightgaunt`, `Great Troll`, `Kamish`)—are Wesnoth. Every fight places enemies directly beside Wesnoth hunters.
2. **Phone-scale readability**: At 360 px viewport width, `40–55 px` tall Wesnoth figures read crisply with distinct weapons and faces, whereas `32x32` DCSS tiles appear visibly smaller beside hunters.
3. **Dark-map contrast**: Wesnoth's binary alpha, hard near-black ink lines, tight stepped color ramps, and bright specular peaks separate cleanly from the dark navy map (`#0d1522`) without relying on blur, glow, or semi-transparent alpha halos.

## 3. Target Style Specification

Original sprites are scored against these measured Wesnoth bounds:

### Palette Size, Spacing, and Shared Anchor Tones
- **Color count**: **12 to 20 opaque colors** per sprite (indexed PNG with transparent index 0; hard cap 24 for complex multi-material bosses). Matches Wesnoth enemies' non-team range of 7–18 colors (`shocktrooper` 7, `siegetrooper` 10, `nightgaunt` 10, `igris` 17, `great-troll` 18).
- **Palette step (critical anti-painterly rule)**: Median nearest-neighbor RGB distance between palette entries **>= 24** (target **28–55**, matching Wesnoth's 30–63). Avoid wasting palette slots on near-duplicate midtones 6–12 RGB units apart; give each material 3 to 4 clearly separated tonal stops (deep shadow -> midtone -> highlight -> crisp specular).
- **Shared Wesnoth anchor tones**:
  - Ink / deep shadow: `#101010`, `#09060a`, `#191915` (luminance 7–25).
  - Specular glint: `#e0e0e8`, `#ececec`, `#faf3c9`, `#ffffff` (only where light hits sharp metal, bone, horns, teeth, or pale cloth edges).
  - Dark-fantasy material bias: muted, earthy, gritty midtones (steel `#73697e` / `#a3a7ab`, bronze/gold `#653f16` / `#ce8f50` / `#ffe970`, leather `#4e2009` / `#a9794f`, moss/slate `#283028` / `#506858` / `#889880`)—never neon-saturated or glowing.

### Outline & Interior Ink Linework
- **Hard binary silhouette**: **0% semi-transparent pixels** (no soft anti-aliased fringes).
- **Outer outline**: **1 px thick**, near-black ink (`#101010` / `#09060a`, luma `< 45`) covering **72%–95%** of the outer 4-connected contour.
- **Where the outline breaks**: Only the remaining **5%–28%** of outer edge pixels may be non-dark (`luma >= 45`), restricted to **upper/front bright rims** (weapon edges, raised horns/crests, white bone/ice/feather tips, bright shoulder peaks). Lower limbs, feet, undersides, and mid-to-dark forms keep an unbroken dark 1 px outline.
- **Interior dark creases**: **12%–38%** of interior pixels are near-black ink (`luma < 35`), drawing crisp 1 px separation seams between limbs, armor plates, weapons, jaws, and cloak folds so forms never blend into painterly smears.

### Shading, Value Range, and Light Direction
- **Light direction**: **Overhead and slightly front-upper** (`top - bottom` mean luma positive on upright figures, typically `+5` to `+40`; left-vs-right near-balanced so `scaleX(-1)` horizontal mirroring never breaks shading).
- **Dynamic value range**:
  - `p05` luminance: **<= 20** (anchored to true near-black ink, never washed-out dark gray `36–41`).
  - `p50` luminance: **35–95** (grounded dark-fantasy midtones).
  - `p95` luminance: **>= 145** (punchy specular/highlight peaks on ridges, weapons, fangs, armor edges—even dark monsters like `Nightgaunt`, `Cerberus`, or `Ashen Drake` need crisp pale highlights on bone, claws, eyes/fangs, or ridge rims so they read at 360 px).
  - Total contrast span `p95 - p05`: **>= 130** (Wesnoth range: `138–222`, median `190`).
- **Stepped pixel shading (local contrast)**: Adjacent-pixel step rate (`iso>28`, fraction of interior pixels > 28 RGB from their nearest 4-neighbor) targets **>= 20%** (Wesnoth range `23%–45%`), replacing smooth gradients with crisp pixel clusters.

### Mean Luminance, Saturation, Mottling, and Dark-Map Contrast (Measured Wesnoth Band)
Measured directly from all 13 upstream Wesnoth sprites (team-color magenta pixels excluded) against the live battle map floor color `#060d16` (`--ground: #04070f` with `.mp-floor`'s 3% `--cyan` mix):
- **Mean luminance (`meanLum`)**: **68 to 120** (Wesnoth range `56.2–106.7`, median `76.6`, mean `76.8`). Dark-themed monsters should stay above `65` via bright bone, steel, ivory teeth, or specular armor rims so they do not sink into the dark floor.
- **Mean HSV saturation (`meanSat`)**: **0.15 to 0.42** (Wesnoth non-team range `0.11–0.41`, median `0.27`, mean `0.25`). Even ash, undead, or iron monsters need distinct warm/cool material hues (tarnished verdigris, burnt rust, slate-indigo, parchment bone) rather than monochrome gray mud (`< 0.10`).
- **Texture crispness & anti-mottling**:
  - **Local 3x3 non-ink luminance relief (`localStd`)**: **33 to 52** (Wesnoth range `32.4–48.8`, median `41.7`). Measures crisp stepped highlight-to-shadow pixel clusters rather than flat muddy midtones (`19–28`).
  - **4-neighbor midtone noise (`midMottle`)**: **<= 52%** of interior midtone pixels (`35 <= luma < 145`) whose 4 cardinal neighbors are all different colors (Wesnoth `27%–59%`; noisy DCSS tiles `84%–91%`). `sameHueStd` (local luminance std among same-hue 4-neighbors) is reported alongside it for spotting noisy mottling.
  - **Chunky silhouette presence**: interior solidity (`interior / total fg`) **>= 78%** (Wesnoth `73.8%–85.8%`, median `82.2%`) and opaque pixel mass **>= 900 px** for standard 1x1 figures (Wesnoth `767–1,904 px`, median `1,351 px`), avoiding skinny 1-px stick limbs that vanish at 360 px.
- **Dark battle map contrast (WCAG relative luminance ratio vs `#060d16`)**:
  - **Figure mean contrast (`crFig`)**: **>= 3.20** (Wesnoth `2.63–5.28`, median `3.22`).
  - **Outline-adjacent interior contrast (`crNear`)**: **>= 3.30** (Wesnoth `3.05–6.01`, median `3.52`).
  - **Outline-adjacent non-ink rim contrast (`crRim`)**: **>= 4.00** (Wesnoth `3.78–4.99`, median `4.22`).

### Dithering, Detail Budget, Pose, and Facing
- **Dithering**: **None to sparse** (`0%–8%` checkerboard 2x2 incidence). Never apply Floyd-Steinberg error-diffusion noise; flat crisp pixel clusters beat noisy speckles at 360 px.
- **Detail budget**: 2 to 4 distinct material color blocks per sprite. Features (head, weapon, shield, horns, legs) must read cleanly in 2–5 px wide clusters; drop sub-pixel painterly textures that collapse into muddy noise at 40–55 px height.
- **Pose & proportions**: Heroic chunky tactical-miniature proportions (~3.5–4.5 heads tall for humanoids, broad shoulders, bold readable weapons, slight high-3/4 isometric camera angle looking down at planted feet).
- **Facing**: Drawn facing **3/4 right** (`east-southeast`) with feet centered on `anchor.x` (`36` for 1x1, `41` for 2x2) obeying Rule 27 contact (`left <= 20, right <= 19` for 1x1; `left <= 40, right <= 39` for 2x2) and Reading B box. The battle map mirrors enemies left (`scaleX(-1)`) toward the party.
- **Quiet UI rule**: Strictly **no glow, no blur, no halo, no bloom, no sparkles, no ground shadow** baked into the PNG.

## 4. Style-Match Score (0–100)

Run `python3 scripts/sprite-score.py` to score all 15 upstream sprites and all 37 originals against 7 measured Wesnoth pillars (total 100 points):
1. **Palette discipline (10 pts)**: non-team color count in `10–26` (4 pts), median palette step `>= 26` RGB (4 pts), and checker-dither `<= 9%` (2 pts).
2. **Ink outline & interior creases (10 pts)**: outer contour `luma < 45` in `68%–98%` (4 pts), median outer luma `<= 30` (2 pts), and interior creases `luma < 35` in `12%–42%` (4 pts).
3. **Value dynamic range & highlight punch (16 pts)**: `p05 <= 22` (2 pts), `p95 >= 195` (8 pts), and span `p95 - p05 >= 175` (6 pts).
4. **Luminance & saturation vs Wesnoth band (18 pts)**: non-team `meanLum` in `68–120` (10 pts) and non-team `meanSat` in `0.15–0.42` (8 pts).
5. **Texture crispness, anti-mottling & silhouette mass (22 pts)**: 3x3 non-ink luminance relief `localStd` in `33–52` (10 pts), 4-neighbor midtone noise `midMottle <= 52%` (4 pts), silhouette solidity `>= 78%` (4 pts), and foreground mass `>= 900 px` (4 pts).
6. **Dark battle map contrast vs `#060d16` (18 pts)**: figure mean contrast `crFig >= 3.2` (9 pts), outline-adjacent interior contrast `crNear >= 3.3` (5 pts), and outline-adjacent non-ink rim contrast `crRim >= 4.0` (4 pts).
7. **Technical hygiene (6 pts)**: `0%` semi-alpha pixels (3 pts) and PNG size `<= 8,192` bytes (3 pts).

Reference benchmark: the 13 upstream Wesnoth sprites score **mean 95.2, min 85.9, max 100.0** (the 2 tiny 32x32 DCSS sprites score 26.1 and 76.7, confirming why Wesnoth is the house style). Target threshold for acceptance: **>= 88 / 100** (matching or beating the Wesnoth-referenced A6 regeneration bar) plus 4x zoomed comparison against the Wesnoth references and side-by-side live battle map sign-off at 360 px and 1280 px.
