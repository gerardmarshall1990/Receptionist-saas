"""M3 placement solver: can a granny-flat footprint fit on the site, and how well? Pure geometry (NZTM metres).

buildable = site eroded by the boundary setback
            − the main house and any possible second dwelling grown by the separation distance (2 m)
            − accessory outlines (garage/sleepout, 15–60 m²) grown by the accessory clearance (2 m)
            − sheds (< 15 m²) grown by the shed clearance (2 m)
            − hazard polygons (overland flow path lines are grown into strips)
Each footprint (plus eave allowance on every side) is tried at rotations 0–175° (a rectangle repeats every
180°, so 0–90° alone would miss half the orientations) over a grid of candidate centres. The placement
with the largest spare clearance (distance from the footprint to the edge of the buildable area, i.e. the
largest inward buffer of the buildable area that still fits it) wins. Search is coarse-to-fine.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

import numpy as np
import shapely
from shapely.geometry import LineString, MultiLineString, Point, Polygon
from shapely.ops import unary_union


@dataclass
class Placement:
    fits: bool
    footprint: tuple[float, float] | None = None      # (w, l) nominal, metres
    rotation: float | None = None
    centroid: tuple[float, float] | None = None
    clearance: float | None = None                     # spare clearance, metres
    polygon: Polygon | None = None                     # placed footprint incl. eaves
    tried: list = field(default_factory=list)


def buildable_area(site: Polygon, dwellings: list, others: list, hazards: list, cfg: dict, accessories: list = ()):
    """dwellings: grown by dwelling_separation_m; accessories: grown by accessory_clearance_m;
    others (sheds): grown by shed_clearance_m (0 if unset)."""
    p = cfg["placement"]
    b = site.buffer(-p["boundary_setback_m"], join_style="mitre")
    # clip hazards to the site's surroundings first: flood plains / flow paths can be km-scale polygons and
    # unioning them whole dominated run time. The margin keeps the result inside the site identical.
    minx, miny, maxx, maxy = site.bounds
    m = p["olfp_half_width_m"] + 5
    hazards = [shapely.clip_by_rect(h, minx - m, miny - m, maxx + m, maxy + m) for h in hazards]
    hazards = [h for h in hazards if not h.is_empty]
    cut = ([d.buffer(p["dwelling_separation_m"]) for d in dwellings]
           + [a.buffer(p["accessory_clearance_m"]) for a in accessories]
           + [o.buffer(p.get("shed_clearance_m", 0)) if p.get("shed_clearance_m", 0) else o for o in others])
    for h in hazards:
        if isinstance(h, (LineString, MultiLineString)):
            cut.append(h.buffer(p["olfp_half_width_m"], cap_style="flat"))
        else:
            cut.append(h)
    if cut:
        # clip_by_rect can return invalid polygons from complex hazard shapes; repair before the union
        # (GEOS raises "unable to assign free hole to a shell" otherwise).
        cut = [c if c.is_valid else shapely.make_valid(c) for c in cut]
        try:
            b = b.difference(unary_union(cut))
        except shapely.errors.GEOSException:
            # last resort for robustness failures: snap everything to a 1 cm grid and retry
            g = 0.01
            u = unary_union([shapely.set_precision(c, g) for c in cut])
            b = shapely.set_precision(b, g).difference(u)
    return b if b.is_valid else b.buffer(0)


def _rects(cx: np.ndarray, cy: np.ndarray, w: float, l: float, theta_deg: float):
    t = math.radians(theta_deg)
    c, s = math.cos(t), math.sin(t)
    corners = np.array([[-w / 2, -l / 2], [w / 2, -l / 2], [w / 2, l / 2], [-w / 2, l / 2], [-w / 2, -l / 2]])
    rot = corners @ np.array([[c, s], [-s, c]])
    coords = rot[None, :, :] + np.stack([cx, cy], axis=1)[:, None, :]
    return shapely.polygons(coords)


def _search(buildable, w, l, thetas, cx, cy):
    """Best (clearance, theta, x, y) over the given rotations and centres; None if nothing fits."""
    best = None
    boundary = buildable.boundary
    for th in thetas:
        polys = _rects(cx, cy, w, l, th)
        ok = shapely.contains(buildable, polys)
        if not ok.any():
            continue
        d = shapely.distance(boundary, polys[ok])
        i = int(np.argmax(d))
        if best is None or d[i] > best[0]:
            best = (float(d[i]), th, float(cx[ok][i]), float(cy[ok][i]))
    return best


def place(buildable, footprints: list, cfg: dict) -> Placement:
    p = cfg["placement"]
    eave = p["eave_allowance_m"]
    step = p["rotation_step_deg"]
    grid = p["grid_step_m"]
    if buildable is None or buildable.is_empty:
        return Placement(False)
    shapely.prepare(buildable)
    overall = None
    for (fw, fl) in footprints:
        w, l = fw + 2 * eave, fl + 2 * eave
        region = buildable.buffer(-min(w, l) / 2)          # any valid centre must be in here
        if region.is_empty:
            continue
        minx, miny, maxx, maxy = region.bounds
        # big sites: widen the grid so each pass tries at most ~max_candidates centres
        coarse = max(grid * 2, 1.0, math.sqrt(region.area / p.get("max_candidates", 1500)))
        fine = max(grid, coarse / 2)
        xs, ys = np.meshgrid(np.arange(minx, maxx + coarse, coarse), np.arange(miny, maxy + coarse, coarse))
        cx, cy = xs.ravel(), ys.ravel()
        inside = shapely.contains_xy(region, cx, cy) if len(cx) else np.array([], bool)
        cx, cy = cx[inside], cy[inside]
        if len(cx) == 0:                                    # region thinner than the coarse grid: use its points
            pts = [region.representative_point()]
            cx, cy = np.array([q.x for q in pts]), np.array([q.y for q in pts])
        best = _search(buildable, w, l, list(range(0, 180, step * 2)), cx, cy)
        if best is None:
            # coarse pass can miss tight fits: full rotation set on the fine grid
            xs, ys = np.meshgrid(np.arange(minx, maxx + fine, fine), np.arange(miny, maxy + fine, fine))
            cx, cy = xs.ravel(), ys.ravel()
            inside = shapely.contains_xy(region, cx, cy)
            best = _search(buildable, w, l, list(range(0, 180, step)), cx[inside], cy[inside])
            if best is None:
                continue
        # refine around the best coarse placement
        _, th0, x0, y0 = best
        rstep = max(grid / 2, coarse / 8)
        fx, fy = np.meshgrid(np.arange(x0 - coarse, x0 + coarse + 1e-9, rstep),
                             np.arange(y0 - coarse, y0 + coarse + 1e-9, rstep))
        thetas = sorted({(th0 + k) % 180 for k in range(-2 * step, 2 * step + 1, step)})
        refined = _search(buildable, w, l, thetas, fx.ravel(), fy.ravel())
        if refined and refined[0] >= best[0]:
            best = refined
        clr, th, x, y = best
        if overall is None or clr > overall.clearance:
            overall = Placement(True, (fw, fl), th, (x, y), round(clr, 2),
                                _rects(np.array([x]), np.array([y]), w, l, th)[0])
    return overall or Placement(False)


def rear_yard(footprint: Polygon, house: Polygon | None, frontage_pt: Point | None, site: Polygon) -> bool | None:
    """Is the footprint behind the front line of the main house? The front direction points from the road
    frontage into the site; the front line is the house's nearest face to the road. None if unknown."""
    if footprint is None or house is None or frontage_pt is None:
        return None
    c = site.representative_point()
    d = np.array([c.x - frontage_pt.x, c.y - frontage_pt.y])
    n = np.linalg.norm(d)
    if n < 1e-6:
        return None
    d /= n
    proj = lambda g: np.asarray(g.exterior.coords) @ d  # noqa: E731
    return bool(proj(footprint).min() >= proj(house).min() - 1e-6)


def access_width(free_space, frontage, footprint: Polygon, max_w: float = 8.0, tol: float = 0.05) -> float | None:
    """Narrowest clear width on the best route from the street frontage to the placement: the largest w such
    that the free space eroded by w/2 still connects the frontage to the footprint. None if no frontage."""
    if frontage is None or frontage.is_empty or footprint is None:
        return None

    def connects(w: float) -> bool:
        er = free_space.buffer(-w / 2)
        if er.is_empty:
            return False
        parts = list(getattr(er, "geoms", [er]))
        target = footprint.buffer(0.05)
        for part in parts:
            if part.distance(frontage) <= w / 2 + 0.1 and part.intersects(target):
                return True
        return False
    if not connects(0.2):
        return 0.0
    lo, hi = 0.2, max_w
    if connects(hi):
        return hi
    while hi - lo > tol:
        mid = (lo + hi) / 2
        lo, hi = (mid, hi) if connects(mid) else (lo, mid)
    return round(lo, 2)


def slope_under(footprint: Polygon, dem: np.ndarray, transform, nodata=-9999.0) -> tuple[float | None, float | None]:
    """Mean and max gradient (rise/run) of the DEM under the footprint."""
    from rasterio.features import geometry_mask
    from rasterio.windows import from_bounds
    if footprint is None or transform is None:
        return None, None
    win = from_bounds(*footprint.buffer(2).bounds, transform=transform).round_offsets().round_lengths()
    r0, c0 = int(win.row_off), int(win.col_off)
    sub = dem[max(r0, 0): r0 + int(win.height), max(c0, 0): c0 + int(win.width)].astype("float64")
    if sub.size < 9:
        return None, None
    sub = np.where(sub == nodata, np.nan, sub)
    res = abs(transform.a)
    gy, gx = np.gradient(sub, res)
    grad = np.hypot(gx, gy)
    from rasterio.transform import Affine
    t = transform @ Affine.translation(max(c0, 0), max(r0, 0))
    mask = ~geometry_mask([footprint.__geo_interface__], out_shape=sub.shape, transform=t)
    vals = grad[mask]
    vals = vals[~np.isnan(vals)]
    if vals.size == 0:
        return None, None
    return round(float(vals.mean()), 4), round(float(vals.max()), 4)
