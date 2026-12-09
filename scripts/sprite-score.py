#!/usr/bin/env python3
"""
Score upstream (13 Battle for Wesnoth + 2 DCSS) and original sprites against
docs/sprites/style.md, including:
- Mean luminance and mean saturation of non-team opaque pixels vs Wesnoth band
- Texture crispness / mottling (3x3 non-ink luminance relief, same-hue local
  variance, 4-neighbor all-different midtone noise, and silhouette solidity/mass)
- Dark battle map contrast (figure mean and outline-adjacent pixels vs #060d16)
- Palette discipline, outer/interior ink linework, value range, and technical checks
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import numpy as np
from PIL import Image


# Exact battle map floor color: --ground (#04070f) + .mp-floor 3% --cyan (#4dd8ff) mix
MAP_BG_RGB = np.array([6.0, 13.0, 22.0], dtype=np.float32)

WESNOTH_TEAM = {
    (244, 154, 193), (63, 0, 22), (85, 0, 42), (105, 0, 57), (123, 0, 69),
    (140, 0, 81), (158, 0, 93), (177, 0, 105), (195, 0, 116), (214, 0, 127),
    (236, 0, 140), (238, 61, 150), (239, 91, 161), (241, 114, 172),
    (242, 135, 182), (246, 173, 205), (248, 193, 217), (250, 213, 229),
    (253, 233, 241),
}

UPSTREAM_SPRITES: list[tuple[str, str, bool]] = [
    ("hunter-assassin", "public/sprites/wesnoth-7284df50/data/core/images/units/human-outlaws/assassin.png", True),
    ("hunter-assassin-female", "public/sprites/wesnoth-7284df50/data/core/images/units/human-outlaws/assassin+female.png", True),
    ("hunter-huntsman", "public/sprites/wesnoth-7284df50/data/core/images/units/human-outlaws/huntsman.png", True),
    ("hunter-adept", "public/sprites/wesnoth-7284df50/data/core/images/units/undead-necromancers/adept.png", True),
    ("hunter-adept-female", "public/sprites/wesnoth-7284df50/data/core/images/units/undead-necromancers/adept+female.png", True),
    ("hunter-necromancer", "public/sprites/wesnoth-7284df50/data/core/images/units/undead-necromancers/necromancer.png", True),
    ("hunter-necromancer-female", "public/sprites/wesnoth-7284df50/data/core/images/units/undead-necromancers/necromancer+female.png", True),
    ("hunter-shocktrooper", "public/sprites/wesnoth-7284df50/data/core/images/units/human-loyalists/shocktrooper.png", True),
    ("enemy-demon-knight", "public/sprites/wesnoth-7284df50/data/core/images/units/human-loyalists/siegetrooper.png", True),
    ("enemy-igris", "public/sprites/wesnoth-7284df50/data/core/images/units/undead-skeletal/deathknight.png", True),
    ("enemy-nightgaunt", "public/sprites/wesnoth-7284df50/data/core/images/units/undead-spirit/nightgaunt.png", True),
    ("enemy-giant", "public/sprites/wesnoth-7284df50/data/core/images/units/trolls/great-troll.png", True),
    ("enemy-kamish", "public/sprites/wesnoth-7284df50/data/core/images/units/monsters/skeletal-dragon/skeletal-dragon.png", True),
    ("enemy-beru", "public/sprites/dcss-6c740408/crawl-ref/source/rltiles/mon/nonliving/shadows/shadow_formicid.png", False),
    ("enemy-flayed-ghost", "public/sprites/dcss-6c740408/crawl-ref/source/rltiles/mon/undead/flayed_ghost.png", False),
]

A6_REGEN_STEMS = {
    "head-usher",
    "ant-royal-guard",
    "cerberus",
    "angel-of-the-last-trumpet",
    "red-gate-ice-bear",
}

A7A_STEMS = {
    "tunnel-rat",
    "goblin",
    "goblin-shaman",
    "brine-goblin-scrapper",
    "harpoon-skirmisher",
    "packing-brute",
    "bone-shaman",
    "goblin-chief",
    "giant-centipede",
    "mire-stalker",
    "chitin-ravager",
    "broodmother-centipede",
    "hollow-thrall",
    "rustbone-sentinel",
    "crypt-warden",
    "ash-wisp",
}


def clamp(x: float, lo: float = 0.0, hi: float = 1.0) -> float:
    return max(lo, min(hi, x))


def band_score(val: float, lo: float, hi: float, margin_lo: float, margin_hi: float, pts: float) -> float:
    if lo <= val <= hi:
        return pts
    if val < lo:
        return pts * clamp(1.0 - (lo - val) / max(1e-6, margin_lo))
    return pts * clamp(1.0 - (val - hi) / max(1e-6, margin_hi))


def srgb_rel_lum(rgb_arr: np.ndarray) -> np.ndarray:
    s = rgb_arr / 255.0
    lin = np.where(s <= 0.03928, s / 12.92, ((s + 0.055) / 1.055) ** 2.4)
    return 0.2126 * lin[..., 0] + 0.7152 * lin[..., 1] + 0.0722 * lin[..., 2]


BG_REL_LUM = float(srgb_rel_lum(MAP_BG_RGB))


def score_png(path: Path, is_wesnoth: bool = False, label: str | None = None) -> dict:
    im = Image.open(path).convert("RGBA")
    arr = np.asarray(im)
    h, w, _ = arr.shape
    r, g, b, a = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2], arr[:, :, 3]
    if is_wesnoth:
        sh = (a > 0) & (a < 250) & (
            ((r == 23) & (g == 0) & (b == 53)) | ((r == 22) & (g == 0) & (b == 52))
        )
        fg = (a >= 128) & (~sh)
        semi = (a > 0) & (a < 250) & (~sh)
    else:
        fg = a >= 128
        semi = (a > 0) & (a < 250)

    ys, xs = np.where(fg)
    bw = int(xs.max() - xs.min() + 1)
    bh = int(ys.max() - ys.min() + 1)
    feet_y = int(ys.max())
    rgb_f = arr[:, :, :3].astype(np.float32)
    lum = 0.299 * rgb_f[:, :, 0] + 0.587 * rgb_f[:, :, 1] + 0.114 * rgb_f[:, :, 2]

    # Non-team foreground mask (excludes Wesnoth magenta team pixels for fair hue/lum/sat stats)
    nt = fg.copy()
    if is_wesnoth:
        for y, x in zip(ys, xs):
            if (int(r[y, x]), int(g[y, x]), int(b[y, x])) in WESNOTH_TEAM:
                nt[y, x] = False
    if int(nt.sum()) < 4:
        nt = fg.copy()

    # Palette count & median nearest-neighbor RGB step
    cols_all = np.unique(arr[fg, :3].reshape(-1, 3), axis=0)
    cols_eval = np.unique(arr[nt, :3].reshape(-1, 3), axis=0)
    n_colors = len(cols_eval)
    if len(cols_all) > 1:
        dm = np.sqrt(
            np.sum((cols_all[:, None, :].astype(float) - cols_all[None, :, :].astype(float)) ** 2, axis=2)
        )
        np.fill_diagonal(dm, 999.0)
        pal_step = float(np.median(dm.min(axis=1)))
    else:
        pal_step = 0.0

    # Outer outline & interior ink creases
    pad = np.pad(fg, 1, constant_values=False)
    interior = pad[:-2, 1:-1] & pad[2:, 1:-1] & pad[1:-1, :-2] & pad[1:-1, 2:]
    edge = fg & (~interior)
    out_dark = float(np.mean(lum[edge] < 45)) * 100.0
    out_med_l = float(np.median(lum[edge]))
    ink_in = float(np.mean(lum[interior] < 35)) * 100.0 if interior.sum() else 0.0

    # Mean luminance, dynamic range, and HSV saturation (non-team opaque pixels)
    mean_lum = float(np.mean(lum[nt]))
    p05, p50, p95 = [float(v) for v in np.percentile(lum[nt], [5, 50, 95])]
    lum_rng = p95 - p05
    cmax = np.max(rgb_f, axis=2)
    cmin = np.min(rgb_f, axis=2)
    delta = cmax - cmin
    sat = np.where(cmax > 0, delta / np.maximum(cmax, 1.0), 0.0)
    mean_sat = float(np.mean(sat[nt]))

    # Hue (for same-hue local variance reporting)
    hue = np.zeros_like(cmax)
    hm = delta > 8.0
    rm = hm & (cmax == rgb_f[:, :, 0])
    gm = hm & (cmax == rgb_f[:, :, 1]) & (~rm)
    bm = hm & (~rm) & (~gm)
    hue[rm] = (60.0 * ((rgb_f[:, :, 1][rm] - rgb_f[:, :, 2][rm]) / delta[rm])) % 360.0
    hue[gm] = 60.0 * ((rgb_f[:, :, 2][gm] - rgb_f[:, :, 0][gm]) / delta[gm]) + 120.0
    hue[bm] = 60.0 * ((rgb_f[:, :, 0][bm] - rgb_f[:, :, 1][bm]) / delta[bm]) + 240.0

    # Mottling / texture-noise & crisp shading relief:
    # - local_std: 3x3 non-ink local luminance std (Wesnoth crisp relief 32..49; flat/muddy 19..29)
    # - same_hue_std: local luminance std among same-hue 4-neighbors
    # - mid_mottle: share of interior midtone pixels (35 <= lum < 145) whose 4 neighbors are all different RGB
    l_std_3: list[float] = []
    sh_std_list: list[float] = []
    mid_all4 = 0
    mid_cnt = 0
    for y in range(1, h - 1):
        for x in range(1, w - 1):
            if not (interior[y, x] and lum[y, x] >= 35.0):
                continue
            patch_m = fg[y - 1 : y + 2, x - 1 : x + 2] & (lum[y - 1 : y + 2, x - 1 : x + 2] >= 35.0)
            if int(patch_m.sum()) >= 4:
                l_std_3.append(float(np.std(lum[y - 1 : y + 2, x - 1 : x + 2][patch_m])))
            # Same-hue 4-neighborhood luminance std
            h0, ch0 = float(hue[y, x]), float(delta[y, x])
            sh_l = [float(lum[y, x])]
            for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                ny, nx = y + dy, x + dx
                if not fg[ny, nx] or lum[ny, nx] < 35.0:
                    continue
                ch1 = float(delta[ny, nx])
                if ch0 <= 18.0 and ch1 <= 18.0:
                    same = True
                elif ch0 > 18.0 and ch1 > 18.0:
                    dh = abs(h0 - float(hue[ny, nx]))
                    same = min(dh, 360.0 - dh) <= 35.0
                else:
                    same = False
                if same:
                    sh_l.append(float(lum[ny, nx]))
            if len(sh_l) >= 3:
                sh_std_list.append(float(np.std(sh_l)))
            if lum[y, x] < 145.0:
                mid_cnt += 1
                c0 = arr[y, x, :3]
                if (
                    not np.array_equal(c0, arr[y - 1, x, :3])
                    and not np.array_equal(c0, arr[y + 1, x, :3])
                    and not np.array_equal(c0, arr[y, x - 1, :3])
                    and not np.array_equal(c0, arr[y, x + 1, :3])
                ):
                    mid_all4 += 1

    local_std = float(np.mean(l_std_3)) if l_std_3 else 0.0
    same_hue_std = float(np.mean(sh_std_list)) if sh_std_list else 0.0
    mid_mottle = 100.0 * mid_all4 / max(1, mid_cnt)

    # Checkerboard dither rate
    m2 = fg[:-1, :-1] & fg[:-1, 1:] & fg[1:, :-1] & fg[1:, 1:]
    c00, c01, c10, c11 = arr[:-1, :-1, :3], arr[:-1, 1:, :3], arr[1:, :-1, :3], arr[1:, 1:, :3]
    chk = m2 & np.all(c00 == c11, axis=2) & np.all(c01 == c10, axis=2) & (~np.all(c00 == c01, axis=2))
    dith = 100.0 * float(chk.sum()) / max(1, int(m2.sum()))

    # Dark battle map contrast against #060d16 (figure mean + outline-adjacent band)
    epad = np.pad(edge, 1, constant_values=False)
    near_out = interior & (epad[:-2, 1:-1] | epad[2:, 1:-1] | epad[1:-1, :-2] | epad[1:-1, 2:])
    near_body = (near_out & (lum >= 35.0)) | (edge & (lum >= 45.0))
    fg_rl = srgb_rel_lum(rgb_f[nt])
    cr_fig = float(np.mean((fg_rl + 0.05) / (BG_REL_LUM + 0.05)))
    near_rl = srgb_rel_lum(rgb_f[near_out]) if near_out.sum() else fg_rl
    cr_near = float(np.mean((near_rl + 0.05) / (BG_REL_LUM + 0.05)))
    rim_rl = srgb_rel_lum(rgb_f[near_body]) if near_body.sum() else fg_rl
    cr_rim = float(np.mean((rim_rl + 0.05) / (BG_REL_LUM + 0.05)))

    area = int(fg.sum())
    solidity = 100.0 * float(interior.sum()) / max(1, area)
    semi_pct = 100.0 * float(semi.sum()) / max(1, area)
    n_bytes = path.stat().st_size

    # 7-pillar Wesnoth style-match rubric (total 100 pts; matches docs/sprites/style.md)
    # 1. Palette discipline (10 pts): count in 10..26 (4), step >= 26 (4), dither <= 9% (2)
    s_pal = (
        band_score(n_colors, 10.0, 26.0, 8.0, 22.0, 4.0)
        + 4.0 * clamp((pal_step - 8.0) / 18.0)
        + 2.0 * clamp(1.0 - max(0.0, dith - 9.0) / 15.0)
    )
    # 2. Ink outline & interior creases (10 pts): outDark 68..98% (4), outMedL <= 30 (2), inkIn 12..42% (4)
    s_ink = (
        band_score(out_dark, 68.0, 98.0, 45.0, 10.0, 4.0)
        + 2.0 * clamp(1.0 - max(0.0, out_med_l - 30.0) / 40.0)
        + band_score(ink_in, 12.0, 42.0, 12.0, 25.0, 4.0)
    )
    # 3. Value dynamic range & highlight punch (16 pts): p05 <= 22 (2), p95 >= 195 (8), span >= 175 (6)
    s_val = (
        2.0 * clamp(1.0 - max(0.0, p05 - 22.0) / 25.0)
        + 8.0 * clamp((p95 - 130.0) / 65.0)
        + 6.0 * clamp((lum_rng - 110.0) / 65.0)
    )
    # 4. Mean luminance & saturation vs Wesnoth non-team band (18 pts):
    #    meanLum in 68..120 (10 pts), meanSat in 0.15..0.42 (8 pts)
    s_col = (
        band_score(mean_lum, 68.0, 120.0, 22.0, 55.0, 10.0)
        + band_score(mean_sat, 0.15, 0.42, 0.11, 0.30, 8.0)
    )
    # 5. Texture crispness, anti-mottling & chunky silhouette (22 pts):
    #    3x3 non-ink relief localStd in 33..52 (10 pts), 4-nbr midtone mottle <= 52% (4 pts),
    #    silhouette solidity >= 78% (4 pts), foreground pixel mass >= 900 (4 pts)
    s_tex = (
        band_score(local_std, 33.0, 52.0, 15.0, 25.0, 10.0)
        + 4.0 * clamp(1.0 - max(0.0, mid_mottle - 52.0) / 20.0)
        + 4.0 * clamp((solidity - 58.0) / 20.0)
        + 4.0 * clamp((area - 450.0) / 450.0)
    )
    # 6. Dark battle map contrast vs #060d16 (18 pts):
    #    figure mean WCAG contrast >= 3.2 (9 pts), outline-adjacent interior >= 3.3 (5 pts),
    #    outline-adjacent non-ink rim >= 4.0 (4 pts)
    s_map = (
        9.0 * clamp((cr_fig - 1.7) / 1.5)
        + 5.0 * clamp((cr_near - 1.5) / 1.8)
        + 4.0 * clamp((cr_rim - 2.0) / 2.0)
    )
    # 7. Technical hygiene (6 pts): 0% semi-alpha (3 pts) + <= 8192 bytes (3 pts)
    s_tech = 3.0 * clamp(1.0 - semi_pct / 5.0) + (3.0 if n_bytes <= 8192 else 0.0)

    total = round(s_pal + s_ink + s_val + s_col + s_tex + s_map + s_tech, 1)
    return {
        "file": label or path.stem,
        "stem": path.stem,
        "box": f"{bw}x{bh}",
        "area": area,
        "solidity": round(solidity, 1),
        "feetY": feet_y,
        "colors": n_colors,
        "step": round(pal_step, 1),
        "outDark": round(out_dark, 1),
        "outMedL": round(out_med_l, 1),
        "inkIn": round(ink_in, 1),
        "meanLum": round(mean_lum, 1),
        "meanSat": round(mean_sat, 3),
        "p05": round(p05, 1),
        "p50": round(p50, 1),
        "p95": round(p95, 1),
        "lumRng": round(lum_rng, 1),
        "localStd": round(local_std, 1),
        "sameHueStd": round(same_hue_std, 1),
        "midMottle": round(mid_mottle, 1),
        "dith": round(dith, 1),
        "crFig": round(cr_fig, 2),
        "crNear": round(cr_near, 2),
        "crRim": round(cr_rim, 2),
        "bytes": n_bytes,
        "score": total,
        "parts": {
            "pal": round(s_pal, 1),
            "ink": round(s_ink, 1),
            "val": round(s_val, 1),
            "col": round(s_col, 1),
            "tex": round(s_tex, 1),
            "map": round(s_map, 1),
            "tech": round(s_tech, 1),
        },
    }


def fmt_row(r: dict) -> str:
    return (
        f"  {r['file']:28s} score={r['score']:5.1f} | "
        f"mL={r['meanLum']:5.1f} mS={r['meanSat']:.2f} p95={r['p95']:5.1f} "
        f"lStd={r['localStd']:4.1f} mot={r['midMottle']:4.1f}% "
        f"px={r['area']:4d} sol={r['solidity']:4.1f}% "
        f"crF={r['crFig']:.2f} crN={r['crNear']:.2f} {r['bytes']:4d}B"
    )


def default_repo() -> Path:
    here = Path(__file__).resolve()
    if (here.parent.parent / "public" / "sprites").is_dir():
        return here.parent.parent
    return Path("/workspace/sg-art-a7a")


def main() -> int:
    ap = argparse.ArgumentParser(description="Score sprites against docs/sprites/style.md")
    ap.add_argument("files", nargs="*", type=Path, help="Optional individual PNG files to score")
    ap.add_argument("--repo", type=Path, default=default_repo(), help="Repo root path")
    ap.add_argument("--out", type=Path, default=None, help="Optional JSON output path")
    args = ap.parse_args()

    if args.files:
        rows = [score_png(p, is_wesnoth=False) for p in args.files]
        for r in rows:
            print(fmt_row(r))
        if args.out is not None:
            args.out.write_text(json.dumps(rows, indent=2) + "\n", encoding="utf-8")
        return 0

    repo = args.repo
    upstream_wes = [score_png(repo / rel, is_wesnoth=True, label=name) for name, rel, is_w in UPSTREAM_SPRITES if is_w]
    upstream_dcss = [score_png(repo / rel, is_wesnoth=False, label=name) for name, rel, is_w in UPSTREAM_SPRITES if not is_w]
    orig_files = sorted((repo / "public/sprites/original").glob("*.png"))
    orig_scores = [score_png(p, is_wesnoth=False) for p in orig_files]

    if args.out is not None:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(
            json.dumps(
                {
                    "mapBgRgb": MAP_BG_RGB.tolist(),
                    "wesnoth": upstream_wes,
                    "dcss": upstream_dcss,
                    "originals": orig_scores,
                },
                indent=2,
            )
            + "\n",
            encoding="utf-8",
        )

    print("=== UPSTREAM WESNOTH (13) ===")
    for r in sorted(upstream_wes, key=lambda x: x["score"]):
        print(fmt_row(r))
    wv = [r["score"] for r in upstream_wes]
    print(f"  Wesnoth (13): mean={np.mean(wv):.1f}, med={np.median(wv):.1f}, min={min(wv):.1f}, max={max(wv):.1f}")

    print("\n=== UPSTREAM DCSS (2) ===")
    for r in upstream_dcss:
        print(fmt_row(r))

    reg = [r for r in orig_scores if r["stem"] in A6_REGEN_STEMS]
    a7a = [r for r in orig_scores if r["stem"] in A7A_STEMS]
    a7b = [r for r in orig_scores if r["stem"] not in A7A_STEMS and r["stem"] not in A6_REGEN_STEMS]

    for title, grp in [
        ("A6 REGENERATED REFERENCE BAR (5)", reg),
        ("A7a TARGETS (16)", a7a),
        ("A7b REMAINING (16)", a7b),
    ]:
        vs = [r["score"] for r in grp]
        print(f"\n=== {title}: mean={np.mean(vs):.1f}, med={np.median(vs):.1f}, min={min(vs):.1f}, max={max(vs):.1f}, >=85: {sum(v >= 85 for v in vs)}/{len(vs)} ===")
        for r in sorted(grp, key=lambda x: x["score"]):
            print(fmt_row(r))

    vals = [r["score"] for r in orig_scores]
    print(
        f"\nAll 37 originals: mean={np.mean(vals):.1f}, med={np.median(vals):.1f}, "
        f"min={min(vals):.1f}, max={max(vals):.1f}, >=85: {sum(v >= 85 for v in vals)}/37"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
