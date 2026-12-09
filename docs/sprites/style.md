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

### Dithering, Detail Budget, Pose, and Facing
- **Dithering**: **None to sparse** (`0%–8%` checkerboard 2x2 incidence). Never apply Floyd-Steinberg error-diffusion noise; flat crisp pixel clusters beat noisy speckles at 360 px.
- **Detail budget**: 2 to 4 distinct material color blocks per sprite. Features (head, weapon, shield, horns, legs) must read cleanly in 2–5 px wide clusters; drop sub-pixel painterly textures that collapse into muddy noise at 40–55 px height.
- **Pose & proportions**: Heroic chunky tactical-miniature proportions (~3.5–4.5 heads tall for humanoids, broad shoulders, bold readable weapons, slight high-3/4 isometric camera angle looking down at planted feet).
- **Facing**: Drawn facing **3/4 right** (`east-southeast`) with feet centered on `anchor.x` (`36` for 1x1, `41` for 2x2) obeying Rule 27 contact (`left <= 20, right <= 19` for 1x1; `left <= 40, right <= 39` for 2x2) and Reading B box. The battle map mirrors enemies left (`scaleX(-1)`) toward the party.
- **Quiet UI rule**: Strictly **no glow, no blur, no halo, no bloom, no sparkles, no ground shadow** baked into the PNG.

## 4. Style-Match Score (0–100)

Each original sprite is scored automatically against 6 measured Wesnoth pillars (total 100 points):
1. **Palette discipline (20 pts)**: color count in `12–22` (10 pts) and median palette step `>= 26` RGB (10 pts).
2. **Outer ink outline (20 pts)**: outer contour `luma < 45` in `72%–96%` with median outer luma `<= 28`.
3. **Interior ink & seams (15 pts)**: interior `luma < 35` in `12%–42%` (not flat/un-inked `< 8%` and not crushed black `> 50%`).
4. **Value dynamic range (20 pts)**: `p05 <= 22` (6 pts), `p95 >= 145` (7 pts), and span `p95 - p05 >= 130` (7 pts).
5. **Crisp pixel stepping / anti-smear (15 pts)**: `iso>28% >= 20%` and checker-dither `<= 9%` (no error-diffusion noise, no muddy painterly gradients).
6. **File size & binary alpha (10 pts)**: 0% semi-alpha pixels and PNG size `<= 8,192` bytes (ideally `<= 2,600` B).

Target threshold for acceptance: **>= 85 / 100** plus side-by-side visual sign-off at 360 px and 1280 px next to upstream Wesnoth sprites on the live battle map.
