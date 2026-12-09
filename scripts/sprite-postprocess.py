#!/usr/bin/env python3
"""
Post-process a raw 1024x1024 generated monster image into a 72x72 (or 82x82 for 2x2)
indexed pixel-art PNG sprite matching Battle for Wesnoth's house style (docs/sprites/style.md):
- Keys out flat background via border flood-fill + enclosed-hole cleanup
- Strips JPEG color-bleed fringe at full resolution before downscaling
- Downscales to native 1:1 sprite pixels using dominant-cluster mode with dark-ink crease
  and bright-specular preservation (eliminates painterly box-filter blur)
- Calibrates dynamic tonal range to Wesnoth's value envelope without crushing dark midtones
- Applies a crisp 1-px near-black (#101010) exterior Wesnoth outline (broken selectively on
  upper bright highlight rims, and shadow-side only on 1-px protruding weapons/antennae)
  plus thin 1-px interior crease seams
- Quantizes to a tight wide-spaced Wesnoth palette (default 16 colors, min_step >= 28 RGB,
  guaranteed #101010 ink anchor, highlight protection, zero error-diffusion dithering)
- Drops stray 1-px anti-alias midtone specks while preserving ink seams and specular glints
- Places feet on feet_y (default 58) centered on anchor_x (36) obeying Rule 27
- Prints JSON measurements (width, height, feetY, standingReach, rule27, bytes, sha256)
"""

from __future__ import annotations

import argparse
import collections
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image


WESNOTH_INK_RGB: tuple[int, int, int] = (16, 16, 16)


def rgb_luma(rgb: np.ndarray) -> np.ndarray:
    """Rec. 601 perceived luminance on the last axis."""
    return 0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2]


def sample_border_bg(rgb: np.ndarray) -> np.ndarray:
    """Median RGB of the outer border strips (robust against stray corner noise)."""
    h, w, _ = rgb.shape
    pad = max(4, min(16, h // 32, w // 32))
    strips = np.concatenate(
        [
            rgb[:pad, :, :].reshape(-1, 3),
            rgb[h - pad :, :, :].reshape(-1, 3),
            rgb[:, :pad, :].reshape(-1, 3),
            rgb[:, w - pad :, :].reshape(-1, 3),
        ],
        axis=0,
    )
    return np.median(strips, axis=0).astype(np.float32)


def is_bg_mask(rgb: np.ndarray, bg: np.ndarray, tol: float, magenta_boost: bool) -> np.ndarray:
    """Boolean mask of pixels matching the flat background color."""
    diff = rgb.astype(np.float32) - bg[None, None, :]
    dist = np.sqrt(np.sum(diff * diff, axis=2))
    mask = dist <= tol
    if magenta_boost:
        r = rgb[:, :, 0].astype(np.float32)
        g = rgb[:, :, 1].astype(np.float32)
        b = rgb[:, :, 2].astype(np.float32)
        if bg[0] > 180 and bg[2] > 180 and bg[1] < 80:
            chroma_mag = (r - g > 65) & (b - g > 65) & (np.abs(r - b) < 75)
            mask = mask | chroma_mag
    return mask


def flood_fill_border(candidate: np.ndarray) -> np.ndarray:
    """4-connected flood fill of candidate==True starting from all border pixels."""
    h, w = candidate.shape
    visited = np.zeros((h, w), dtype=bool)
    q: collections.deque[tuple[int, int]] = collections.deque()

    for x in range(w):
        if candidate[0, x]:
            visited[0, x] = True
            q.append((0, x))
        if candidate[h - 1, x] and not visited[h - 1, x]:
            visited[h - 1, x] = True
            q.append((h - 1, x))
    for y in range(1, h - 1):
        if candidate[y, 0] and not visited[y, 0]:
            visited[y, 0] = True
            q.append((y, 0))
        if candidate[y, w - 1] and not visited[y, w - 1]:
            visited[y, w - 1] = True
            q.append((y, w - 1))

    while q:
        y, x = q.popleft()
        if y > 0 and candidate[y - 1, x] and not visited[y - 1, x]:
            visited[y - 1, x] = True
            q.append((y - 1, x))
        if y + 1 < h and candidate[y + 1, x] and not visited[y + 1, x]:
            visited[y + 1, x] = True
            q.append((y + 1, x))
        if x > 0 and candidate[y, x - 1] and not visited[y, x - 1]:
            visited[y, x - 1] = True
            q.append((y, x - 1))
        if x + 1 < w and candidate[y, x + 1] and not visited[y, x + 1]:
            visited[y, x + 1] = True
            q.append((y, x + 1))

    return visited


def dilate_mask(mask: np.ndarray, radius: int) -> np.ndarray:
    """Simple binary dilation by `radius` iterations of 3x3 max."""
    out = mask.copy()
    for _ in range(radius):
        padded = np.pad(out, 1, mode="constant", constant_values=False)
        out = (
            padded[:-2, :-2]
            | padded[:-2, 1:-1]
            | padded[:-2, 2:]
            | padded[1:-1, :-2]
            | padded[1:-1, 1:-1]
            | padded[1:-1, 2:]
            | padded[2:, :-2]
            | padded[2:, 1:-1]
            | padded[2:, 2:]
        )
    return out


def remove_small_components(fg: np.ndarray, min_pixels: int) -> np.ndarray:
    """Drops tiny disconnected foreground specks smaller than `min_pixels`."""
    h, w = fg.shape
    seen = np.zeros((h, w), dtype=bool)
    out = np.zeros((h, w), dtype=bool)
    for sy in range(h):
        for sx in range(w):
            if not fg[sy, sx] or seen[sy, sx]:
                continue
            comp: list[tuple[int, int]] = []
            q: collections.deque[tuple[int, int]] = collections.deque([(sy, sx)])
            seen[sy, sx] = True
            while q:
                y, x = q.popleft()
                comp.append((y, x))
                for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                    ny, nx = y + dy, x + dx
                    if 0 <= ny < h and 0 <= nx < w and fg[ny, nx] and not seen[ny, nx]:
                        seen[ny, nx] = True
                        q.append((ny, nx))
            if len(comp) >= min_pixels:
                for y, x in comp:
                    out[y, x] = True
    return out


def wesnoth_cluster_downscale(
    rgb: np.ndarray,
    fg: np.ndarray,
    dst_w: int,
    dst_h: int,
    alpha_cut: float,
) -> tuple[np.ndarray, np.ndarray]:
    """
    Downscales cropped RGB + binary foreground mask into (dst_h, dst_w) using dominant
    color-cluster mode with dark-ink seam and specular-highlight preservation so thin
    linework and glints survive downscaling without painterly edge blending.
    """
    src_h, src_w, _ = rgb.shape
    out_rgb = np.zeros((dst_h, dst_w, 3), dtype=np.uint8)
    out_fg = np.zeros((dst_h, dst_w), dtype=bool)

    fg_lum_all = rgb_luma(rgb[fg].astype(np.float32))
    hi_p10 = float(np.percentile(fg_lum_all, 10))
    hi_p92 = float(np.percentile(fg_lum_all, 92))
    dark_cut = min(38.0, max(18.0, hi_p10 + 8.0))

    y_edges = np.linspace(0, src_h, dst_h + 1)
    x_edges = np.linspace(0, src_w, dst_w + 1)

    for dy in range(dst_h):
        y0 = int(np.floor(y_edges[dy]))
        y1 = min(src_h, max(y0 + 1, int(np.ceil(y_edges[dy + 1]))))
        for dx in range(dst_w):
            x0 = int(np.floor(x_edges[dx]))
            x1 = min(src_w, max(x0 + 1, int(np.ceil(x_edges[dx + 1]))))

            patch_fg = fg[y0:y1, x0:x1]
            if float(np.mean(patch_fg)) < alpha_cut:
                continue
            out_fg[dy, dx] = True
            prgb = rgb[y0:y1, x0:x1][patch_fg].astype(np.float32)
            plum = rgb_luma(prgb)
            med_l = float(np.median(plum))

            dark_mask = plum <= dark_cut
            bright_mask = plum >= hi_p92
            if float(np.mean(dark_mask)) >= 0.30 and med_l < 165.0:
                out_rgb[dy, dx] = np.median(prgb[dark_mask], axis=0).astype(np.uint8)
            elif float(np.mean(bright_mask)) >= 0.20 and (float(np.percentile(plum, 88)) - med_l) > 18.0:
                out_rgb[dy, dx] = np.median(prgb[bright_mask], axis=0).astype(np.uint8)
            else:
                # Coarse-bin mode selects the dominant material instead of blurring across seams.
                q = (prgb // 24).astype(np.int32)
                keys = q[:, 0] * 144 + q[:, 1] * 12 + q[:, 2]
                vals, counts = np.unique(keys, return_counts=True)
                best = vals[int(np.argmax(counts))]
                center = np.median(prgb[keys == best], axis=0)
                close = np.sqrt(np.sum((prgb - center[None, :]) ** 2, axis=1)) <= 30.0
                out_rgb[dy, dx] = np.median(prgb[close], axis=0).astype(np.uint8)

    return out_rgb, out_fg


def defringe_magenta(rgb: np.ndarray, fg: np.ndarray, bg: np.ndarray) -> np.ndarray:
    """Neutralizes residual magenta tint on boundary pixels when keyed from magenta."""
    if not (bg[0] > 180 and bg[2] > 180 and bg[1] < 80):
        return rgb
    out = rgb.copy()
    padded = np.pad(fg, 1, mode="constant", constant_values=False)
    interior = padded[:-2, 1:-1] & padded[2:, 1:-1] & padded[1:-1, :-2] & padded[1:-1, 2:]
    edge = fg & (~interior)
    ys, xs = np.where(edge)
    for y, x in zip(ys, xs):
        r, g, b = int(out[y, x, 0]), int(out[y, x, 1]), int(out[y, x, 2])
        if r - g > 26 and b - g > 26 and abs(r - b) < 65:
            out[y, x] = WESNOTH_INK_RGB
    return out


def calibrate_wesnoth_tones(
    rgb: np.ndarray,
    fg: np.ndarray,
    target_p95: float = 186.0,
    sat_boost: float = 1.12,
    contrast: float = 1.0,
) -> np.ndarray:
    """
    Calibrates sprite dynamic range to Battle for Wesnoth's crisp contrast envelope
    (black floor near L=14, punchy specular highlights >= 165-210) while keeping dark
    creatures' midtones rich and readable instead of black-crushed.
    """
    out = rgb.astype(np.float32)
    lum = rgb_luma(out)
    fl = lum[fg]
    p04, p50, p96 = [float(v) for v in np.percentile(fl, [4, 50, 96])]

    lo = max(10.0, min(p04, 38.0))
    hi = max(lo + 24.0, p96)

    if p96 >= 195.0:
        dst_hi = min(238.0, max(p96, 204.0))
    elif p96 < 125.0:
        # Dark creature (cerberus, drake, ant, vulcan, brute): lift highlights cleanly while keeping dark vibe.
        dst_hi = min(195.0, max(168.0, target_p95 - 12.0))
    else:
        dst_hi = max(p96, target_p95)
    dst_lo = 14.0

    t = np.clip((lum - lo) / max(1.0, hi - lo), 0.0, 1.25)
    # Gentle midtone lift on very dark sprites so dark fur/crimson/armor reads clearly beside #101010 ink.
    if p50 < 52.0 and p96 < 135.0:
        gamma = 0.86
    elif contrast != 1.0:
        gamma = 1.0 / max(0.6, min(1.5, contrast))
    else:
        gamma = 0.96
    t_mapped = np.power(np.clip(t, 0.0, 1.25), gamma)
    new_lum = np.clip(dst_lo + t_mapped * (dst_hi - dst_lo), 10.0, 248.0)

    scale = new_lum / np.maximum(lum, 1.0)
    res = out * scale[:, :, None]
    if sat_boost != 1.0:
        rl = rgb_luma(res)[:, :, None]
        res = rl + (res - rl) * sat_boost
    res = np.clip(res, 0.0, 255.0)
    out[fg] = res[fg]
    return out.astype(np.uint8)


def apply_wesnoth_ink_and_outline(
    rgb: np.ndarray,
    fg: np.ndarray,
    ink_rgb: tuple[int, int, int] = WESNOTH_INK_RGB,
    break_lum: float = 182.0,
    exterior_outline: bool = True,
    max_interior_ink: float = 0.28,
) -> tuple[np.ndarray, np.ndarray]:
    """
    Adds Battle for Wesnoth's crisp 1-px near-black ink architecture:
    1. Thin 1-px interior crease lines along real structural valleys (capped so dark bodies
       never collapse into black blobs).
    2. Crisp 1-px exterior near-black outline around the silhouette, broken selectively on
       upper bright highlight rims (blades, white crests, bone/frost tips), and applied only
       to the shadow/bottom side of 1-px protruding weapons/antennae so thin details stay sharp.
    """
    ink_arr = np.array(ink_rgb, dtype=np.uint8)
    out = rgb.copy()
    lum = rgb_luma(out.astype(np.float32))

    pad = np.pad(fg, 1, mode="constant", constant_values=False)
    interior = pad[:-2, 1:-1] & pad[2:, 1:-1] & pad[1:-1, :-2] & pad[1:-1, 2:]

    # 1. Thin 1-px interior dark creases (real valleys only, never solid black blotches).
    if int(interior.sum()) > 0:
        lp = np.pad(lum, 1, mode="edge")
        nb_mean = (lp[:-2, 1:-1] + lp[2:, 1:-1] + lp[1:-1, :-2] + lp[1:-1, 2:]) * 0.25
        nb_max = np.maximum(
            np.maximum(lp[:-2, 1:-1], lp[2:, 1:-1]),
            np.maximum(lp[1:-1, :-2], lp[1:-1, 2:]),
        )
        int_lums = lum[interior]
        valley_cut = max(34.0, min(68.0, float(np.percentile(int_lums, 26))))
        valleys = interior & (
            (lum <= 24.0)
            | ((lum <= valley_cut) & ((nb_mean - lum >= 12.0) | (nb_max - lum >= 26.0)))
        )
        # Keep interior ink strictly thin: if > max_interior_ink, take only the deepest creases.
        frac = float(valleys.sum()) / max(1, int(interior.sum()))
        if frac > max_interior_ink:
            vy, vx = np.where(valleys)
            # Rank by darkness + valley depth
            depth = (nb_mean[vy, vx] - lum[vy, vx]) - 0.6 * lum[vy, vx]
            keep_n = max(1, int(round(max_interior_ink * int(interior.sum()))))
            top_idx = np.argsort(depth)[-keep_n:]
            valleys = np.zeros_like(valleys)
            valleys[vy[top_idx], vx[top_idx]] = True

        # Anti-blob guard: avoid filling 3x3 solid black cores unless already near-black (< 20).
        vpad = np.pad(valleys, 1, mode="constant", constant_values=False)
        all4 = vpad[:-2, 1:-1] & vpad[2:, 1:-1] & vpad[1:-1, :-2] & vpad[1:-1, 2:]
        valleys = valleys & (~(all4 & (lum > 20.0)))
        out[valleys] = ink_arr

    # 2. Outer 1-px Wesnoth ink outline.
    if not exterior_outline:
        edge = fg & (~interior)
        ys, xs = np.where(fg)
        ymin, ymax = int(ys.min()), int(ys.max())
        bh = max(1, ymax - ymin)
        int_pad = np.pad(interior, 1, mode="constant", constant_values=False)
        touches_int = int_pad[:-2, 1:-1] | int_pad[2:, 1:-1] | int_pad[1:-1, :-2] | int_pad[1:-1, 2:]
        ey, ex = np.where(edge)
        for y, x in zip(ey, ex):
            ny = (y - ymin) / bh
            L = float(lum[y, x])
            if not touches_int[y, x]:
                if L < 95.0:
                    out[y, x] = ink_arr
            elif not (L >= break_lum and ny <= 0.56):
                out[y, x] = ink_arr
        return out, fg

    h, w = fg.shape
    new_rgb = np.zeros((h + 2, w + 2, 3), dtype=np.uint8)
    new_fg = np.zeros((h + 2, w + 2), dtype=bool)
    new_rgb[1:-1, 1:-1] = out
    new_fg[1:-1, 1:-1] = fg

    new_lum = rgb_luma(new_rgb.astype(np.float32))
    new_int = np.zeros((h + 2, w + 2), dtype=bool)
    new_int[1:-1, 1:-1] = interior

    # Classify foreground pixels as thick body vs 1-px thin protruding strokes
    ip = np.pad(new_int, 1, mode="constant", constant_values=False)
    fg_touches_int = new_fg & (new_int | ip[:-2, 1:-1] | ip[2:, 1:-1] | ip[1:-1, :-2] | ip[1:-1, 2:])

    ys, xs = np.where(new_fg)
    ymin, ymax = int(ys.min()), int(ys.max())
    bh = max(1, ymax - ymin)

    # Candidate exterior 4-connected ring pixels
    fp = np.pad(new_fg, 1, mode="constant", constant_values=False)
    adj4 = fp[:-2, 1:-1] | fp[2:, 1:-1] | fp[1:-1, :-2] | fp[1:-1, 2:]
    ring = adj4 & (~new_fg)

    # For each ring pixel, inspect its adjacent foreground pixels
    ry, rx = np.where(ring)
    add_ink = np.zeros_like(ring)
    for y, x in zip(ry, rx):
        ny = (y - ymin) / bh
        nbr_lums: list[float] = []
        nbr_thick = False
        has_above = y > 0 and new_fg[y - 1, x]
        has_right = x + 1 < w + 2 and new_fg[y, x + 1]
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            yy, xx = y + dy, x + dx
            if 0 <= yy < h + 2 and 0 <= xx < w + 2 and new_fg[yy, xx]:
                nbr_lums.append(float(new_lum[yy, xx]))
                if fg_touches_int[yy, xx]:
                    nbr_thick = True
        if not nbr_lums:
            continue
        max_l = max(nbr_lums)
        min_l = min(nbr_lums)
        # If adjacent body pixel is already near-black ink, don't double-thicken the outer outline!
        if min_l <= 26.0:
            continue
        if not nbr_thick:
            # Thin 1-px protruding blade/spear/antenna: outline underside/left-shadow side only.
            if (has_above or has_right) and max_l < 210.0:
                add_ink[y, x] = True
            continue
        # Main silhouette: break outline ONLY on upper bright highlight rims (authentic Wesnoth).
        if max_l >= break_lum and ny <= 0.50:
            continue
        add_ink[y, x] = True

    new_rgb[add_ink] = ink_arr
    new_fg[add_ink] = True

    # Also ensure outer silhouette pixels that skipped exterior ink because min_l <= 26 stay crisp ink.
    return new_rgb, new_fg


def quantize_wesnoth_palette(
    rgb: np.ndarray,
    fg: np.ndarray,
    max_colors: int = 16,
    min_step: float = 28.0,
    ink_rgb: tuple[int, int, int] = WESNOTH_INK_RGB,
) -> tuple[np.ndarray, np.ndarray]:
    """
    Quantizes foreground pixels into a tight, wide-spaced Wesnoth pixel-art palette:
    - Slot 0 is reserved for exact Wesnoth ink (#101010)
    - Deterministic farthest-point seeding + perceptual weighted k-means with highlight boost
    - Merges overly close clusters until nearest-neighbor RGB spacing >= min_step
    - Zero error-diffusion dithering; cleans isolated 1-px midtone anti-alias specks
    Returns (index_map_0_based_with_neg1_for_bg, palette_rgb_u8).
    """
    h, w = fg.shape
    pix = rgb[fg].astype(np.float32)
    if len(pix) == 0:
        raise RuntimeError("No foreground pixels remaining before quantization")

    ink = np.array(ink_rgb, dtype=np.float32)
    d_ink = np.sqrt(np.sum((pix - ink) ** 2, axis=1))
    non_ink = pix[d_ink > 22.0]
    if len(non_ink) == 0:
        pal_u8 = np.array([ink_rgb], dtype=np.uint8)
        idx_map = np.full((h, w), -1, dtype=np.int16)
        idx_map[fg] = 0
        return idx_map, pal_u8

    lum_ni = rgb_luma(non_ink)
    # Perceptual weight: boost bright specular highlights AND saturated accents so key colors survive.
    p86 = float(np.percentile(lum_ni, 86))
    chroma = np.max(non_ink, axis=1) - np.min(non_ink, axis=1)
    weights = np.where(lum_ni >= p86, 2.8, 1.0) + np.where(chroma >= 55.0, 0.7, 0.0)
    weights = weights.astype(np.float32)

    # Weighted perceptual distance vector (emphasizes green/luma slightly like human vision)
    pw = np.array([0.85, 1.15, 0.75], dtype=np.float32)

    uniq_ni = np.unique(non_ink.astype(np.uint8), axis=0)
    k = max(3, min(max_colors - 1, len(uniq_ni)))

    # Deterministic farthest-point seeding starting from the brightest specular pixel
    centers = [non_ink[int(np.argmax(lum_ni))].copy()]
    d_from_ink = np.sqrt(np.sum(((non_ink - ink) * pw) ** 2, axis=1))
    min_d = np.sqrt(np.sum(((non_ink - centers[0]) * pw) ** 2, axis=1))
    for _ in range(k - 1):
        score = min_d * np.where(d_from_ink > 24.0, 1.0, 0.15)
        nxt = int(np.argmax(score))
        if score[nxt] < 8.0:
            break
        c = non_ink[nxt].copy()
        centers.append(c)
        min_d = np.minimum(min_d, np.sqrt(np.sum(((non_ink - c) * pw) ** 2, axis=1)))
    centers_arr = np.array(centers, dtype=np.float32)

    # 14 iterations of weighted k-means
    for _ in range(14):
        dists = np.sqrt(np.sum(((non_ink[:, None, :] - centers_arr[None, :, :]) * pw) ** 2, axis=2))
        labels = np.argmin(dists, axis=1)
        for ci in range(len(centers_arr)):
            m = labels == ci
            if np.any(m):
                w_m = weights[m][:, None]
                centers_arr[ci] = np.sum(non_ink[m] * w_m, axis=0) / np.sum(w_m)

    # Merge pairs closer than min_step in plain RGB space (keep slot 0 = ink and brightest specular)
    pal = np.vstack([ink[None, :], centers_arr])
    while len(pal) > 7:
        dm = np.sqrt(np.sum((pal[:, None, :] - pal[None, :, :]) ** 2, axis=2))
        np.fill_diagonal(dm, 999.0)
        flat = int(np.argmin(dm))
        i, j = divmod(flat, len(pal))
        if dm[i, j] >= min_step:
            break
        d_all = np.sqrt(np.sum((pix[:, None, :] - pal[None, :, :]) ** 2, axis=2))
        lbl = np.argmin(d_all, axis=1)
        ci, cj = int(np.sum(lbl == i)), int(np.sum(lbl == j))
        bright_idx = int(np.argmax(rgb_luma(pal)))
        if i == 0:
            drop = j
        elif j == 0:
            drop = i
        elif i == bright_idx and dm[i, j] > 18.0:
            drop = j
        elif j == bright_idx and dm[i, j] > 18.0:
            drop = i
        else:
            drop = j if ci >= cj else i
        pal = np.delete(pal, drop, axis=0)

    pal_u8 = np.clip(np.round(pal), 0, 255).astype(np.uint8)
    pal_u8[0] = np.array(ink_rgb, dtype=np.uint8)

    d_all = np.sqrt(np.sum((pix[:, None, :] - pal_u8[None, :, :].astype(np.float32)) ** 2, axis=2))
    lbl = np.argmin(d_all, axis=1)

    idx_map = np.full((h, w), -1, dtype=np.int16)
    idx_map[fg] = lbl

    # Clean isolated 1-px midtone anti-alias specks (never remove ink=0 or bright highlights)
    pal_lum = rgb_luma(pal_u8.astype(np.float32))
    bright_set = set(np.where(pal_lum >= float(np.percentile(pal_lum, 80)))[0].tolist())
    pad = np.pad(fg, 1, mode="constant", constant_values=False)
    interior = pad[:-2, 1:-1] & pad[2:, 1:-1] & pad[1:-1, :-2] & pad[1:-1, 2:]
    iy, ix = np.where(interior)
    cleaned = idx_map.copy()
    for y, x in zip(iy, ix):
        c = int(idx_map[y, x])
        if c == 0 or c in bright_set:
            continue
        nbrs = [int(idx_map[y - 1, x]), int(idx_map[y + 1, x]), int(idx_map[y, x - 1]), int(idx_map[y, x + 1])]
        if c not in nbrs:
            vals, cnts = np.unique(nbrs, return_counts=True)
            best_i = int(np.argmax(cnts))
            if cnts[best_i] >= 3 and vals[best_i] >= 0:
                cleaned[y, x] = vals[best_i]

    # Compact palette to only used indices (preserves clean minimal indexed PNG)
    used = sorted(int(v) for v in np.unique(cleaned[fg]) if v >= 0)
    remap = {old: new for new, old in enumerate(used)}
    compact_pal = pal_u8[used]
    compact_map = np.full((h, w), -1, dtype=np.int16)
    ys_f, xs_f = np.where(fg)
    for y, x in zip(ys_f, xs_f):
        compact_map[y, x] = remap[int(cleaned[y, x])]
    return compact_map, compact_pal


def write_indexed_png(
    canvas_idx: np.ndarray,
    palette_u8: np.ndarray,
    out_path: Path,
) -> None:
    """Writes an optimized indexed PNG where index 0 is transparent and 1..N hold `palette_u8`."""
    h, w = canvas_idx.shape
    n_used = len(palette_u8)
    if n_used == 0 or n_used > 255:
        raise RuntimeError(f"Invalid palette size {n_used}")

    full_palette = [0, 0, 0] + palette_u8.reshape(-1).tolist()
    if len(full_palette) < 256 * 3:
        full_palette.extend([0] * (256 * 3 - len(full_palette)))

    idx_u8 = np.where(canvas_idx >= 0, canvas_idx + 1, 0).astype(np.uint8)
    img = Image.fromarray(idx_u8, mode="P")
    img.putpalette(full_palette)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path, format="PNG", transparency=0, optimize=True)


def process_sprite(
    src: Path,
    dst: Path,
    canvas_w: int = 72,
    canvas_h: int = 72,
    anchor_x: int = 36,
    feet_y: int = 58,
    target_h: int = 38,
    max_w: int = 44,
    colors: int = 16,
    min_step: float = 28.0,
    target_p95: float = 186.0,
    sat_boost: float = 1.12,
    break_lum: float = 182.0,
    max_interior_ink: float = 0.28,
    bg_tol: float = 55.0,
    hole_tol: float = 34.0,
    erode_px: int = 1,
    alpha_cut: float = 0.25,
    flip: bool = False,
    exterior_outline: bool = True,
    contrast: float = 1.0,
    center_mode: str = "feet",
    ink_rgb: tuple[int, int, int] = WESNOTH_INK_RGB,
) -> dict:
    im = Image.open(src).convert("RGB")
    rgb = np.asarray(im, dtype=np.uint8)
    h, w, _ = rgb.shape

    bg = sample_border_bg(rgb)
    cand_outer = is_bg_mask(rgb, bg, bg_tol, magenta_boost=True)
    bg_outer = flood_fill_border(cand_outer)
    cand_holes = is_bg_mask(rgb, bg, hole_tol, magenta_boost=True)
    bg_mask = bg_outer | cand_holes

    if erode_px > 0:
        bg_mask = dilate_mask(bg_mask, erode_px)

    fg = ~bg_mask
    min_hi_area = max(30, int(h * w * 0.0004))
    fg = remove_small_components(fg, min_hi_area)

    ys, xs = np.where(fg)
    if len(ys) == 0:
        raise RuntimeError(f"{src}: foreground is empty after keying (bg={bg.tolist()}, tol={bg_tol})")

    y0, y1 = int(ys.min()), int(ys.max()) + 1
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    crop_rgb = rgb[y0:y1, x0:x1]
    crop_fg = fg[y0:y1, x0:x1]

    if flip:
        crop_rgb = crop_rgb[:, ::-1, :]
        crop_fg = crop_fg[:, ::-1]

    # Reserve 2 px for exterior 1-px Wesnoth ink outline so final silhouette fits target_h x max_w.
    pad_out = 2 if exterior_outline else 0
    inner_h = max(8, target_h - pad_out)
    inner_w = max(8, max_w - pad_out)
    ch, cw = crop_fg.shape
    scale = min(inner_h / ch, inner_w / cw)
    dst_w = max(8, int(round(cw * scale)))
    dst_h = max(8, int(round(ch * scale)))

    small_rgb, small_fg = wesnoth_cluster_downscale(crop_rgb, crop_fg, dst_w, dst_h, alpha_cut)
    small_fg = remove_small_components(small_fg, 3)
    small_rgb = defringe_magenta(small_rgb, small_fg, bg)
    small_rgb = calibrate_wesnoth_tones(
        small_rgb,
        small_fg,
        target_p95=target_p95,
        sat_boost=sat_boost,
        contrast=contrast,
    )
    small_rgb, small_fg = apply_wesnoth_ink_and_outline(
        small_rgb,
        small_fg,
        ink_rgb=ink_rgb,
        break_lum=break_lum,
        exterior_outline=exterior_outline,
        max_interior_ink=max_interior_ink,
    )

    # Trim tightly after outline
    sy, sx = np.where(small_fg)
    if len(sy) == 0:
        raise RuntimeError(f"{src}: empty sprite after downscale")
    sy0, sy1 = int(sy.min()), int(sy.max()) + 1
    sx0, sx1 = int(sx.min()), int(sx.max()) + 1
    small_rgb = small_rgb[sy0:sy1, sx0:sx1]
    small_fg = small_fg[sy0:sy1, sx0:sx1]
    sh, sw = small_fg.shape

    idx_small, pal_u8 = quantize_wesnoth_palette(
        small_rgb,
        small_fg,
        max_colors=colors,
        min_step=min_step,
        ink_rgb=ink_rgb,
    )

    # Center horizontally on lowest 3 rows (feet) or overall bbox
    if center_mode == "bbox":
        center_x = sw // 2
    else:
        low_band = small_fg[max(0, sh - 3) : sh, :]
        _, low_xs = np.where(low_band)
        center_x = int(round((int(low_xs.min()) + int(low_xs.max())) / 2.0)) if len(low_xs) > 0 else sw // 2

    place_x = anchor_x - center_x
    place_x = max(0, min(canvas_w - sw, place_x))
    place_y = feet_y - sh + 1
    if place_y < 0:
        raise RuntimeError(f"{src}: sprite height {sh} exceeds feet_y+1 ({feet_y + 1})")

    canvas_idx = np.full((canvas_h, canvas_w), -1, dtype=np.int16)
    canvas_fg = np.zeros((canvas_h, canvas_w), dtype=bool)
    canvas_idx[place_y : place_y + sh, place_x : place_x + sw] = idx_small
    canvas_fg[place_y : place_y + sh, place_x : place_x + sw] = small_fg

    write_indexed_png(canvas_idx, pal_u8, dst)

    raw_bytes = dst.read_bytes()
    sha256 = hashlib.sha256(raw_bytes).hexdigest()

    cy, cx = np.where(canvas_fg)
    min_x, max_x = int(cx.min()), int(cx.max())
    min_y, max_y = int(cy.min()), int(cy.max())
    low_rows = canvas_fg[max(0, max_y - 2) : max_y + 1, :]
    _, r27_xs = np.where(low_rows)
    r27_left = anchor_x - int(r27_xs.min())
    r27_right = int(r27_xs.max()) - anchor_x

    return {
        "src": str(src),
        "dst": str(dst),
        "canvas": {"w": canvas_w, "h": canvas_h},
        "anchor": {"x": anchor_x, "y": canvas_h // 2},
        "feetY": max_y,
        "standingReach": {"minX": min_x, "maxX": max_x, "minY": min_y, "maxY": max_y},
        "spriteSize": {"w": max_x - min_x + 1, "h": max_y - min_y + 1},
        "colors": len(pal_u8),
        "rule27": {"left": r27_left, "right": r27_right, "ok1x1": r27_left <= 20 and r27_right <= 19},
        "bgSampled": [round(float(v), 1) for v in bg],
        "bytes": len(raw_bytes),
        "sha256": sha256,
    }


def main() -> int:
    ap = argparse.ArgumentParser(description="Post-process a raw generated monster image into a Wesnoth-style sprite PNG.")
    ap.add_argument("src", type=Path, help="Input raw 1024 image (JPEG or PNG)")
    ap.add_argument("dst", type=Path, help="Output sprite PNG path")
    ap.add_argument("--canvas-w", type=int, default=72)
    ap.add_argument("--canvas-h", type=int, default=72)
    ap.add_argument("--anchor-x", type=int, default=36)
    ap.add_argument("--feet-y", type=int, default=58)
    ap.add_argument("--target-h", type=int, default=38)
    ap.add_argument("--max-w", type=int, default=44)
    ap.add_argument("--colors", type=int, default=16)
    ap.add_argument("--min-step", type=float, default=28.0)
    ap.add_argument("--target-p95", type=float, default=186.0)
    ap.add_argument("--sat-boost", type=float, default=1.12)
    ap.add_argument("--break-lum", type=float, default=182.0)
    ap.add_argument("--max-interior-ink", type=float, default=0.28)
    ap.add_argument("--bg-tol", type=float, default=55.0)
    ap.add_argument("--hole-tol", type=float, default=34.0)
    ap.add_argument("--erode", type=int, default=1)
    ap.add_argument("--alpha-cut", type=float, default=0.25)
    ap.add_argument("--contrast", type=float, default=1.0)
    ap.add_argument("--no-exterior-outline", action="store_true")
    ap.add_argument("--center-mode", choices=["feet", "bbox"], default="feet")
    ap.add_argument("--flip", action="store_true")
    args = ap.parse_args()

    info = process_sprite(
        src=args.src,
        dst=args.dst,
        canvas_w=args.canvas_w,
        canvas_h=args.canvas_h,
        anchor_x=args.anchor_x,
        feet_y=args.feet_y,
        target_h=args.target_h,
        max_w=args.max_w,
        colors=args.colors,
        min_step=args.min_step,
        target_p95=args.target_p95,
        sat_boost=args.sat_boost,
        break_lum=args.break_lum,
        max_interior_ink=args.max_interior_ink,
        bg_tol=args.bg_tol,
        hole_tol=args.hole_tol,
        erode_px=args.erode,
        alpha_cut=args.alpha_cut,
        contrast=args.contrast,
        exterior_outline=not args.no_exterior_outline,
        center_mode=args.center_mode,
        flip=args.flip,
    )
    print(json.dumps(info, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
