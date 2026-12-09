#!/usr/bin/env python3
"""
Post-process a raw 1024x1024 generated monster image into a 72x72 (or custom)
indexed pixel-art PNG sprite matching The Hunter System's PNG sprite pipeline:
- Keys out flat background via border flood-fill + optional enclosed-hole cleanup
- Strips JPEG color-bleed fringe at full resolution before downscaling
- Downscales with mask-weighted area averaging (zero background bleed into edges)
- Optional crisp 1-px dark silhouette edge pass for dark-map legibility
- Quantizes to a tight N-color palette (indexed PNG with transparent index 0)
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


def sample_border_bg(rgb: np.ndarray) -> np.ndarray:
    """Median RGB of the outer 12-pixel border strips (robust against stray corner noise)."""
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
        # When generating on flat magenta (#FF00FF), catch JPEG-compressed pinkish-magenta fringes
        # where R and B are both much higher than G.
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


def masked_box_downscale(rgb: np.ndarray, fg: np.ndarray, dst_w: int, dst_h: int, alpha_cut: float) -> tuple[np.ndarray, np.ndarray]:
    """
    Downscales cropped RGB + binary foreground mask into (dst_h, dst_w) using exact
    area-weighted averaging over foreground pixels only, so zero background color bleeds
    into the downscaled sprite silhouette.
    """
    src_h, src_w, _ = rgb.shape
    out_rgb = np.zeros((dst_h, dst_w, 3), dtype=np.uint8)
    out_fg = np.zeros((dst_h, dst_w), dtype=bool)

    y_edges = np.linspace(0, src_h, dst_h + 1)
    x_edges = np.linspace(0, src_w, dst_w + 1)

    for dy in range(dst_h):
        y0 = int(np.floor(y_edges[dy]))
        y1 = max(y0 + 1, int(np.ceil(y_edges[dy + 1])))
        y1 = min(src_h, y1)
        for dx in range(dst_w):
            x0 = int(np.floor(x_edges[dx]))
            x1 = max(x0 + 1, int(np.ceil(x_edges[dx + 1])))
            x1 = min(src_w, x1)

            patch_fg = fg[y0:y1, x0:x1]
            cov = float(np.mean(patch_fg))
            if cov >= alpha_cut:
                out_fg[dy, dx] = True
                patch_rgb = rgb[y0:y1, x0:x1][patch_fg]
                # Use median for crisp flat-shaded pixel art (avoids muddy mixed edges)
                out_rgb[dy, dx] = np.median(patch_rgb, axis=0).astype(np.uint8)

    return out_rgb, out_fg


def apply_dark_outline(rgb: np.ndarray, fg: np.ndarray, outline_rgb: tuple[int, int, int]) -> tuple[np.ndarray, np.ndarray]:
    """
    Adds a clean 1-px dark pixel-art outline around the sprite on the 4-connected exterior
    for high legibility on dark and medium battle-map tiles (Wesnoth style).
    """
    h, w = fg.shape
    new_rgb = np.zeros((h + 2, w + 2, 3), dtype=np.uint8)
    new_fg = np.zeros((h + 2, w + 2), dtype=bool)
    new_rgb[1:-1, 1:-1] = rgb
    new_fg[1:-1, 1:-1] = fg

    padded = np.pad(new_fg, 1, mode="constant", constant_values=False)
    adj4 = padded[:-2, 1:-1] | padded[2:, 1:-1] | padded[1:-1, :-2] | padded[1:-1, 2:]
    ring = adj4 & (~new_fg)
    new_rgb[ring] = np.array(outline_rgb, dtype=np.uint8)
    new_fg[ring] = True
    return new_rgb, new_fg


def defringe_magenta(rgb: np.ndarray, fg: np.ndarray, bg: np.ndarray) -> np.ndarray:
    """
    Neutralizes any residual magenta tint on boundary pixels of `fg` when keyed from magenta.
    """
    if not (bg[0] > 180 and bg[2] > 180 and bg[1] < 80):
        return rgb
    out = rgb.copy()
    padded = np.pad(fg, 1, mode="constant", constant_values=False)
    interior = padded[:-2, 1:-1] & padded[2:, 1:-1] & padded[1:-1, :-2] & padded[1:-1, 2:]
    edge = fg & (~interior)
    ys, xs = np.where(edge)
    for y, x in zip(ys, xs):
        r, g, b = int(out[y, x, 0]), int(out[y, x, 1]), int(out[y, x, 2])
        if r - g > 30 and b - g > 30 and abs(r - b) < 60:
            # Replace magenta-tinted rim pixel with dark outline tone matching adjacent interior
            out[y, x] = (20, 16, 24)
    return out


def boost_pixel_crispness(rgb: np.ndarray, fg: np.ndarray, contrast: float, dark_edge: bool) -> np.ndarray:
    """
    Slightly deepens darks and lifts highlights for small-scale 16-bit legibility,
    and optionally darkens pale outer contour pixels so sprites read sharply on dark tiles.
    """
    out = rgb.astype(np.float32)
    if contrast != 1.0:
        # Pivot around mid-dark tone (110) so shadows deepen cleanly while highlights pop.
        out = np.clip((out - 110.0) * contrast + 110.0, 0, 255)
    if dark_edge:
        padded = np.pad(fg, 1, mode="constant", constant_values=False)
        interior = padded[:-2, 1:-1] & padded[2:, 1:-1] & padded[1:-1, :-2] & padded[1:-1, 2:]
        edge = fg & (~interior)
        # Gently darken outer contour pixels toward Wesnoth ink outline without crushing dark pixels.
        out[edge] = np.clip(out[edge] * 0.62, 10, 255)
    return out.astype(np.uint8)


def quantize_indexed_png(
    canvas_rgb: np.ndarray,
    canvas_fg: np.ndarray,
    max_colors: int,
    out_path: Path,
) -> None:
    """Quantizes foreground pixels to at most `max_colors` and writes an optimized indexed PNG (index 0 = transparent)."""
    h, w = canvas_fg.shape
    fg_pixels = canvas_rgb[canvas_fg]
    if len(fg_pixels) == 0:
        raise RuntimeError("No foreground pixels remaining after post-processing")

    # Pack foreground pixels into a 1D strip image for clean PIL quantization without background contamination.
    strip = Image.fromarray(fg_pixels.reshape(1, len(fg_pixels), 3), mode="RGB")
    q_strip = strip.quantize(colors=max(2, min(255, max_colors)), method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE)
    raw_pal = q_strip.getpalette() or []
    n_used = max(1, min(255, max_colors))
    pal_entries = raw_pal[: n_used * 3]
    if len(pal_entries) < n_used * 3:
        pal_entries.extend([0] * (n_used * 3 - len(pal_entries)))

    # Index 0 is reserved for full transparency; foreground colors occupy indices 1..n_used.
    full_palette = [0, 0, 0] + pal_entries
    if len(full_palette) < 256 * 3:
        full_palette.extend([0] * (256 * 3 - len(full_palette)))

    idx_canvas = np.zeros((h, w), dtype=np.uint8)
    q_indices = np.asarray(q_strip, dtype=np.uint8).reshape(-1)
    idx_canvas[canvas_fg] = q_indices + 1

    img = Image.fromarray(idx_canvas, mode="P")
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
    colors: int = 28,
    bg_tol: float = 55.0,
    hole_tol: float = 34.0,
    erode_px: int = 2,
    alpha_cut: float = 0.35,
    flip: bool = False,
    outline: bool = False,
    contrast: float = 1.12,
    dark_edge: bool = True,
    center_mode: str = "feet",
    outline_rgb: tuple[int, int, int] = (18, 14, 22),
) -> dict:
    im = Image.open(src).convert("RGB")
    rgb = np.asarray(im, dtype=np.uint8)
    h, w, _ = rgb.shape

    bg = sample_border_bg(rgb)
    cand_outer = is_bg_mask(rgb, bg, bg_tol, magenta_boost=True)
    bg_outer = flood_fill_border(cand_outer)

    # Also knock out interior enclosed background holes (e.g. gap between legs or handle loop)
    # using a tighter tolerance so interior highlights/colors stay untouched.
    cand_holes = is_bg_mask(rgb, bg, hole_tol, magenta_boost=True)
    bg_mask = bg_outer | cand_holes

    if erode_px > 0:
        # Gently expand background into 1-2px JPEG transition fringe at 1024 resolution
        bg_mask = dilate_mask(bg_mask, erode_px)

    fg = ~bg_mask
    # Remove tiny disconnected JPEG specks at high resolution (< 0.04% of image area)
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

    # Reserve 2px for 1px outline on each side if outline is enabled.
    inner_h = target_h - (2 if outline else 0)
    inner_w = max_w - (2 if outline else 0)
    ch, cw = crop_fg.shape
    scale = min(inner_h / ch, inner_w / cw)
    dst_w = max(8, int(round(cw * scale)))
    dst_h = max(8, int(round(ch * scale)))

    small_rgb, small_fg = masked_box_downscale(crop_rgb, crop_fg, dst_w, dst_h, alpha_cut)
    small_fg = remove_small_components(small_fg, 3)
    small_rgb = defringe_magenta(small_rgb, small_fg, bg)
    small_rgb = boost_pixel_crispness(small_rgb, small_fg, contrast=contrast, dark_edge=dark_edge)

    if outline:
        small_rgb, small_fg = apply_dark_outline(small_rgb, small_fg, outline_rgb)

    # Trim final small sprite tightly
    sy, sx = np.where(small_fg)
    if len(sy) == 0:
        raise RuntimeError(f"{src}: empty sprite after downscale")
    sy0, sy1 = int(sy.min()), int(sy.max()) + 1
    sx0, sx1 = int(sx.min()), int(sx.max()) + 1
    small_rgb = small_rgb[sy0:sy1, sx0:sx1]
    small_fg = small_fg[sy0:sy1, sx0:sx1]
    sh, sw = small_fg.shape

    # Center horizontally on the lowest 3 rows (feet) or overall sprite bounding box (`bbox` for quadrupeds with trailing tails).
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

    canvas_rgb = np.zeros((canvas_h, canvas_w, 3), dtype=np.uint8)
    canvas_fg = np.zeros((canvas_h, canvas_w), dtype=bool)
    canvas_rgb[place_y : place_y + sh, place_x : place_x + sw] = small_rgb
    canvas_fg[place_y : place_y + sh, place_x : place_x + sw] = small_fg

    quantize_indexed_png(canvas_rgb, canvas_fg, colors, dst)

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
        "rule27": {"left": r27_left, "right": r27_right, "ok1x1": r27_left <= 20 and r27_right <= 19},
        "bgSampled": [round(float(v), 1) for v in bg],
        "bytes": len(raw_bytes),
        "sha256": sha256,
    }


def main() -> int:
    ap = argparse.ArgumentParser(description="Post-process a raw generated monster image into a 72x72 sprite PNG.")
    ap.add_argument("src", type=Path, help="Input raw 1024 image (JPEG or PNG)")
    ap.add_argument("dst", type=Path, help="Output sprite PNG path")
    ap.add_argument("--canvas-w", type=int, default=72)
    ap.add_argument("--canvas-h", type=int, default=72)
    ap.add_argument("--anchor-x", type=int, default=36)
    ap.add_argument("--feet-y", type=int, default=58)
    ap.add_argument("--target-h", type=int, default=38)
    ap.add_argument("--max-w", type=int, default=44)
    ap.add_argument("--colors", type=int, default=28)
    ap.add_argument("--bg-tol", type=float, default=55.0)
    ap.add_argument("--hole-tol", type=float, default=34.0)
    ap.add_argument("--erode", type=int, default=2)
    ap.add_argument("--alpha-cut", type=float, default=0.35)
    ap.add_argument("--contrast", type=float, default=1.12)
    ap.add_argument("--no-dark-edge", action="store_true")
    ap.add_argument("--center-mode", choices=["feet", "bbox"], default="feet")
    ap.add_argument("--flip", action="store_true")
    ap.add_argument("--outline", action="store_true")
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
        bg_tol=args.bg_tol,
        hole_tol=args.hole_tol,
        erode_px=args.erode,
        alpha_cut=args.alpha_cut,
        contrast=args.contrast,
        dark_edge=not args.no_dark_edge,
        center_mode=args.center_mode,
        flip=args.flip,
        outline=args.outline,
    )
    print(json.dumps(info, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
