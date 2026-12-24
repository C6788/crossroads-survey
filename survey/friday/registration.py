"""Resolve ambiguous projection of two observed vehicle bodies on an approach.

Fitting idealised car bodies to a skew camera plane can draw them on top of
each other. This offline geometric correction never alters the video clock,
speed, raw world position, crossing events, or the recorded queue distance.
"""

import numpy as np
from evidence import ARMS, ROADS
from projection import fade, rotate
from scipy.ndimage import gaussian_filter1d
from scipy.spatial import cKDTree

SIZES = dict(car=[4.12, 1.84], van=[4.85, 1.98], truck=[6.65, 2.34], bus=[10.4, 2.45])


def fit_approach(arm, vehicles):
    # Smoothing a correction over the whole length of a standing queue
    # can introduce a smaller overlap with its other neighbour. Check the
    # smoothed paths once, with a tighter bound on residual corrections.
    for refine in (False, True):
        _fit_pass(arm, vehicles, refine)


def _fit_pass(arm, vehicles, refine):
    road = ROADS[arm]
    co, si = rotate(arm, 1.0, 0.0)
    # Only modify the approach, taper to the exact painted centre by the
    # stop bar. At a stationary plateau a given offset is constant over time.
    pieces = []
    for idx, (meta, tr, x, y, d, lane, measured) in enumerate(vehicles):
        if meta["turn"] == "right":
            continue
        mask = d > 0
        if mask.sum() < 3:
            continue
        t = tr["t"][mask]
        tick = np.arange(np.ceil(t[0] * 3), np.floor(t[-1] * 3) + 1)
        if not len(tick):
            continue
        length, width = SIZES[meta["body"]]
        z = -co * y + si * x

        def at(p):
            return np.interp(tick / 3, t, p[mask])

        pieces.append(
            np.column_stack(
                [
                    tick,
                    at(-co * x - si * y - road["stop"]),
                    at(z),
                    at(measured),
                    np.full_like(tick, idx),
                    np.full_like(tick, length),
                    np.full_like(tick, width),
                ]
            )
        )
    if not pieces:
        return
    frames = np.concatenate(pieces)
    tick, d, z, u, index, length, width = frames.T
    # Spatial search is confined to the same frame and approach.
    pairs = cKDTree(np.c_[tick * 16, d, z * 2]).query_pairs(12.0, output_type="ndarray")
    a, b = pairs.T
    nearby = (np.abs(d[a] - d[b]) < (length[a] + length[b]) * 0.5 + 0.5) & (np.abs(z[a] - z[b]) < 3.2)
    a, b = a[nearby], b[nearby]
    # Look at each pair over its encounter. A noisy frame can put the two
    # silhouettes on the wrong side of each other, especially in a queue.
    # Keep ordering consistent over adjacent observations of the same pair.
    _, pair, count = np.unique(
        index[a] * len(vehicles) + index[b], return_inverse=True, return_counts=True
    )

    def separation(p):
        return (np.bincount(pair, p[a] - p[b]) / count)[pair]

    du, dz, dd = separation(u), separation(z), separation(d)
    adj = (np.abs(du) > 1.05) | ((np.abs(du) > 0.60) & (np.abs(dd) < 2.0))
    side = np.sign(np.where(np.abs(dz) > 1.0, dz, du))
    front = np.sign(dd)
    dw = 0.5 * (width[a] + width[b]) + (0.25 if refine else 0.50)
    dl = 0.5 * (length[a] + length[b]) + (0.14 if refine else 0.25)
    left = road["inboundStart"] + width * 0.5 + 0.08
    right = road["halfWidth"] - width * 0.5 - 0.08
    right = np.where(z > road["halfWidth"], right + 4.2, right)
    offsets = np.zeros((2, len(d)))
    mx, mz = (0.72, 0.85) if refine else (1.65, 2.25)
    for _ in range(6):
        s, z1 = d + offsets[0], z + offsets[1]
        overlap = dl - np.abs(s[a] - s[b])
        lateral = dw - np.abs(z1[a] - z1[b])
        across = np.where(adj & (overlap > 0), np.maximum(0, dw - side * (z1[a] - z1[b])) * side, 0)
        along = np.where(~adj & (lateral > 0), np.maximum(0, dl - front * (s[a] - s[b])) * front, 0)
        for k, delta in enumerate((along, across)):
            i = delta != 0
            step = np.bincount(a[i], delta[i], len(d)) - np.bincount(b[i], delta[i], len(d))
            offsets[k] += step * 0.45
        offsets[0] = np.clip(offsets[0], -mx, mx)
        offsets[1] = np.clip(offsets[1], np.minimum(0, left - z), np.maximum(0, right - z)).clip(-mz, mz)
    # Fit displacement over *distance*, not playback time. Repeated points
    # in a standing queue get a single value; surrounding samples ease in.
    grid = np.arange(0, 206, 0.5)
    order = np.r_[0, 1 + np.flatnonzero(index[1:] != index[:-1]), len(index)]
    for i, j in zip(order, order[1:]):
        _, tr, x, y, dist, lane, _ = vehicles[int(index[i])]
        if np.max(np.abs(offsets[:, i:j])) < 0.035:
            continue
        bins = np.rint(d[i:j] * 2).astype(int).clip(0, len(grid) - 1)
        # An outbound trajectory can occupy the same arm again. Never
        # propagate the inbound correction beyond its gate.
        station = np.where(dist > 0, -co * x - si * y - road["stop"], 0)

        def shift(c):
            # Do not wash out a short overlap by averaging in a long wait.
            importance = 1.0 + 6.0 * np.abs(offsets[c, i:j])
            amount = np.bincount(bins, weights=offsets[c, i:j] * importance, minlength=len(grid))
            weights = np.bincount(bins, weights=importance, minlength=len(grid))
            smoothed = gaussian_filter1d(amount, 6) / np.maximum(0.04, gaussian_filter1d(weights, 6))
            # Ease both ends of the correction, including where a track
            # starts halfway along an approach. Keep the centre at the bar.
            delta = gaussian_filter1d(smoothed, 3.2, mode="nearest")
            return np.interp(station, grid, delta * fade(grid / 8))

        along, side = shift(0), shift(1)
        dx, dy = rotate(arm, -along, side)
        x += dx
        y += dy
        lane += side / road["laneWidth"]
        tr["quality"][(np.abs(side) + np.abs(along)) > 0.10] |= 16


def stop_lanes(releases):
    """Break a lane-label tie only when two simultaneous detections support it.

    Across the camera's oblique stop bar two adjacent vehicles can be labelled
    as crossing the same lane in the same frame. Fit the lane centres using
    the measured lateral offsets, without editing the original video labels.
    """
    pitch = {"N": (1.43, 2.92), "E": (2.05, 2.96), "S": (0.92, 2.94), "W": (2.12, 2.95)}
    resolved = {}
    for arm in ARMS:
        first, width = pitch[arm]
        road = ROADS[arm]
        events = sorted(
            (r for r in releases.values() if r["arm"] == arm and r["turn_final"] == "through"),
            key=lambda r: float(r["t_project_s"]),
        )
        for i, r in enumerate(events):
            time = float(r["t_project_s"])
            near = [
                e for e in events[max(0, i - 10) : i + 11] if abs(float(e["t_project_s"]) - time) < 0.86
            ]
            lane = int(r["lane"])
            same = [e for e in near if resolved.get(e["journey_id"], int(e["lane"])) == lane]
            if len(same) != 2 or any(not e["lateral_m_est"] for e in same):
                continue
            a, b = sorted(same, key=lambda e: float(e["lateral_m_est"]))
            if float(b["lateral_m_est"]) - float(a["lateral_m_est"]) < 1.35:
                continue
            occupied = {resolved.get(e["journey_id"], int(e["lane"])) for e in near}
            candidates = []
            for other, target in [(a, lane - 1), (b, lane + 1)]:
                if target in occupied or target <= road["left"] or target > len(road["lanes"]):
                    continue
                error = abs(first + (target - 1) * width - float(other["lateral_m_est"]))
                if error < width * 0.84:
                    candidates.append((error, other["journey_id"], target))
            if candidates:
                _, key, target = min(candidates)
                resolved[key] = target
    return resolved
