"""Aerial crops from LINZ's open imagery bucket (no key): Auckland 0.075 m urban aerials 2024-25, NZTM COGs.

Tiles follow the NZ 1:1000 grid: 480 m (E) x 720 m (N) tiles, 50 x 50 per Topo50 sheet (24 km x 36 km), named
<sheet>_1000_<row><col>, e.g. BA31_1000_2310. The tile for any point is computed, not looked up.
Crops are cached as PNG under <storage>/crops/<building_id>.png and never re-downloaded.
"""
from __future__ import annotations

import math
import os
import string
import threading

import numpy as np

TILE_W, TILE_H = 480, 720
SHEET_W, SHEET_H = 24000, 36000
# calibrated from the bucket: sheet AZ31 starts at E 1,732,000 / N 5,982,000 (top-left)
_REF_COL, _REF_X0 = 31, 1732000
_REF_ROW, _REF_Y0 = "AZ", 5982000
_LETTERS = [c for c in string.ascii_uppercase if c not in "IO"]     # Topo50 sheet letters skip I and O
_LOCK = threading.Lock()


def _row_index(code: str) -> int:
    return _LETTERS.index(code[0]) * len(_LETTERS) + _LETTERS.index(code[1])


def _row_code(i: int) -> str:
    return _LETTERS[i // len(_LETTERS)] + _LETTERS[i % len(_LETTERS)]


SCALES = {1000: 50, 5000: 10, 10000: 5}   # tiles per sheet side (columns = rows)


def tile_name(x: float, y: float, scale: int = 1000) -> str:
    """NZ map-sheet tile containing NZTM point (x, y): 1:1000 = 480 x 720 m, 1:10000 = 4800 x 7200 m."""
    n = SCALES[scale]
    tw, th = SHEET_W / n, SHEET_H / n
    sc = _REF_COL + math.floor((x - _REF_X0) / SHEET_W)
    sr = _row_index(_REF_ROW) + math.floor((_REF_Y0 - y) / SHEET_H)
    sx0 = _REF_X0 + (sc - _REF_COL) * SHEET_W
    sy0 = _REF_Y0 - (sr - _row_index(_REF_ROW)) * SHEET_H
    col = math.floor((x - sx0) / tw) + 1
    row = math.floor((sy0 - y) / th) + 1
    return f"{_row_code(sr)}{sc:02d}_{scale}_{row:02d}{col:02d}"


def tiles_for_bounds(minx, miny, maxx, maxy, scale: int = 1000) -> list[str]:
    tw, th = SHEET_W / SCALES[scale], SHEET_H / SCALES[scale]
    names = set()
    for x in np.arange(minx, maxx + tw, tw / 2):
        for y in np.arange(miny, maxy + th, th / 2):
            names.add(tile_name(min(x, maxx), min(y, maxy), scale))
    return sorted(names)


def _gdal_env():
    os.environ.setdefault("CURL_CA_BUNDLE", "/root/.ccr/ca-bundle.crt")
    if os.environ.get("HTTPS_PROXY"):
        os.environ.setdefault("GDAL_HTTP_PROXY", os.environ["HTTPS_PROXY"])
    os.environ.setdefault("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR")
    os.environ.setdefault("CPL_VSIL_CURL_ALLOWED_EXTENSIONS", ".tiff,.tif")


def crop(outline, building_id, cfg: dict, context: list = ()) -> str | None:
    """PNG crop around `outline` (NZTM polygon) with the outline drawn in red and other outlines on the site in
    yellow. Returns the cached path, or None if no imagery covers it."""
    import rasterio
    from PIL import Image, ImageDraw
    from rasterio.merge import merge

    v = cfg["buildings"]["vision"]
    out_dir = os.path.join(cfg["storage"]["dir"], "crops")
    path = os.path.join(out_dir, f"{building_id}.png")
    if os.path.exists(path):
        return path
    _gdal_env()
    pad = v["crop_padding_m"]
    minx, miny, maxx, maxy = outline.bounds
    minx, miny, maxx, maxy = minx - pad, miny - pad, maxx + pad, maxy + pad
    srcs = []
    for name in tiles_for_bounds(minx, miny, maxx, maxy):
        try:
            srcs.append(rasterio.open(f"/vsicurl/{v['imagery']}/{name}.tiff"))
        except rasterio.errors.RasterioIOError:
            continue                                     # tile outside the collection
    if not srcs:
        return None
    try:
        arr, trans = merge(srcs, bounds=(minx, miny, maxx, maxy), indexes=[1, 2, 3])
    finally:
        for s in srcs:
            s.close()
    img = Image.fromarray(np.moveaxis(arr, 0, -1).astype(np.uint8))
    draw = ImageDraw.Draw(img)
    inv = ~trans

    def px(geom):
        rings = [geom] if geom.geom_type == "Polygon" else list(geom.geoms)
        return [[inv * xy for xy in r.exterior.coords] for r in rings]

    for g in context:
        for ring in px(g):
            draw.line(ring, fill=(255, 220, 0), width=2)
    for ring in px(outline):
        draw.line(ring, fill=(255, 0, 0), width=3)
    m = v["crop_max_px"]
    if max(img.size) > m:
        k = m / max(img.size)
        img = img.resize((max(1, int(img.width * k)), max(1, int(img.height * k))))
    with _LOCK:
        os.makedirs(out_dir, exist_ok=True)
    img.save(path)
    return path
