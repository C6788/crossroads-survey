"""Match extra observations to existing journeys, within the same camera clip."""

from collections import Counter
from itertools import pairwise

import numpy as np
from evidence import LAYOUT, MARKINGS, ROADS, SCALE, select, span
from outlets import relative
from projection import fade, rotate, walk

# Shared with src/friday/replay.ts. Linked detections and observations outside
# the stripe are distinct from interpolated samples between camera frames.
LINK = 128
CONTEXT = 256


def candidates(releases, keys):
    proposals = {
        key: r["union_exit_journey"]
        for key, r in releases.items()
        if r["turn_method"] == "retracked_outlet"
        and r["union_exit_journey"]
        and r["union_exit_journey"] not in keys
        and key[:3] == r["union_exit_journey"][:3]
    }
    owners = Counter(proposals.values())
    return {key: other for key, other in proposals.items() if owners[other] == 1}


def appearance(part, other, body):
    # Require the outlet's most frequent class to match the reconciled
    # class in the survey. Compare hue separately from changes in exposure.
    if Counter(other["class_inferred"]).most_common(1)[0][0] != body:
        return False

    def color(track):
        return np.array([[np.median(track[zone + "_" + c]) for c in "rgb"] for zone in ("top", "mid")])

    delta = (color(part) - color(other)).mean(axis=0)
    return abs(delta.mean()) < 44 and np.linalg.norm(delta - delta.mean()) < 22


def link(part, continuation, release):
    """Check a proposed outlet ID. Never pair arbitrary neighbours in traffic."""
    if not release or not continuation:
        return part
    other = select(continuation, continuation["t"] < span(release["journey_id"])[1])
    if min(len(part["t"]), len(other["t"])) < 12:
        return part
    gap = other["t"][0] - part["t"][-1]
    if not 0 < gap <= 4.5 or not appearance(part, other, release["class_final"]):
        return part

    def point(raw, k):
        return SCALE * np.array([raw["smooth_x"][k], raw["smooth_y"][k]])

    incoming = point(part, -1) - point(part, -min(17, len(part["t"])))
    outgoing = point(other, min(17, len(other["t"]) - 1)) - point(other, 0)
    norm = np.linalg.norm
    if min(norm(incoming), norm(outgoing)) < 0.5:
        return part
    u, v = incoming / norm(incoming), outgoing / norm(outgoing)
    if u @ v < 0.5:
        return part
    # A newly acquired box can be displaced by a fraction of a car length.
    # Compare with motion over the observed gap, allowing for a bend.
    speed = np.nanmedian(np.r_[part["speed"][-10:], other["speed"][:10]])
    direction = (u + v) / norm(u + v)
    error = point(other, 0) - point(part, -1) - direction * speed * gap
    if not np.isfinite(speed) or norm(error) > 8 or abs(error @ [-direction[1], direction[0]]) > 4.8:
        return part
    along, _ = relative(release["exit_final"], other["smooth_x"] * SCALE, other["smooth_y"] * SCALE)
    if along[-1] <= along[0]:
        return part
    # Register only the projection plane at reacquisition. Leave geographic
    # readings, original speeds and timestamps untouched for inspection.
    blend = 1 - fade((other["t"] - other["t"][0]) / max(4, norm(error)))
    for name, delta in zip(("smooth_x", "smooth_y"), error):
        other[name] = other[name] - blend * delta / SCALE
    return {key: np.r_[part[key], other[key]] for key in part}


def walk_windows(by_person, tracks):
    """Disjoint slices for both person_key and raw journey_id.

    The annotations sometimes reference the same raw ID from two person
    records. Give either side of the intervening observations to the nearest
    leg, never to both. Stop at a missing stretch rather than extending it.
    """
    groups = []
    owners = {}
    for person, legs in sorted(by_person.items()):
        for leg in sorted(legs, key=lambda item: item[0]["start"]):
            info = leg[0]
            key = info["journey"]
            if (
                not groups
                or groups[-1][:2] != (person, key)
                or info["start"] - groups[-1][2][-1][0]["end"] > 12
            ):
                groups.append((person, key, []))
                for identity in (("person", person), ("journey", key)):
                    owners.setdefault(identity, []).append(len(groups) - 1)
            groups[-1][2].append(leg)

    bounds = [list(span(key)) for _, key, _ in groups]
    for ids in owners.values():
        ids.sort(key=lambda i: groups[i][2][0][0]["start"])
        for left, right in pairwise(ids):
            end = groups[left][2][-1][0]["end"]
            start = groups[right][2][0][0]["start"]
            assert start > end
            cut = (start + end) / 2
            bounds[left][1] = min(bounds[left][1], cut)
            bounds[right][0] = max(bounds[right][0], cut)

    for (person, key, legs), (low, high) in zip(groups, bounds):
        raw = tracks[key]
        t = raw["t"]
        first, last = legs[0][0]["start"] - 1e-5, legs[-1][0]["end"] + 1e-5
        inside = (t >= first) & (t <= last)
        for k in np.flatnonzero(np.diff(t) > 1.5):
            if t[k] < first:
                low = max(low, t[k + 1])
            if t[k + 1] > last:
                high = min(high, t[k + 1])
        mask = (t >= low) & (t < high)
        assert not (inside & ~mask).any()
        yield person, legs, select(raw, mask), int(inside.sum())


def footway(tr, x, y, d, leg, before):
    """Register actual camera displacements against the end of a crossing.

    The inner side is a triangular refuge. On the outside, the footway
    follows the same quarter circle and tangents as the painted slip lane.
    Constrain only the transverse position, without inventing destinations.
    """
    t = tr["t"]
    k = np.argmin(abs(t - leg["start" if before else "end"]))
    sl = slice(0, k) if before else slice(k + 1, len(t))
    if not t[sl].size:
        return
    if leg["kind"] == "main":
        # A marked half-crossing can end on the central refuge. Continue
        # using its measured crosswalk coordinate, not the opposite kerb.
        full = slice(0, k + 1) if before else slice(k, len(t))
        u, v, dist = walk(select(tr, full), leg, False)
        anchor = -1 if before else 0
        keep = slice(None, -1) if before else slice(1, None)
        x[sl] = x[k] + u[keep] - u[anchor]
        y[sl] = y[k] + v[keep] - v[anchor]
        d[sl] = dist[keep]
        tr["quality"][sl] |= CONTEXT
        return
    arm = leg["arm"]
    sidewalk = before == leg["direction"].endswith("corner")
    co, si = rotate(arm, 1, 0)
    road = ROADS[arm]
    a, *_, b = np.array(MARKINGS["arms"][arm]["stop_plan"])
    u, v = (b - a) / np.linalg.norm(b - a)
    dx, dy = tr["x"][sl] - tr["x"][k], tr["y"][sl] - tr["y"][k]
    # Coordinates relative to the bend centre, positive towards the junction.
    cx, cz = LAYOUT["bend"] + road["dx"], LAYOUT["bend"] + road["dz"]
    px = cx + co * x[k] + si * y[k] + v * dx - u * dy
    pz = cz - si * x[k] + co * y[k] - u * dx - v * dy
    radius = LAYOUT["radius"]
    half = LAYOUT["slipWidth"] / 2
    if sidewalk:
        # Project onto the outer sidewalk, including both straight approaches.
        length = np.hypot(np.maximum(0, px), np.maximum(0, pz))
        factor = np.clip(length, radius - half - 2.7, radius - half - 0.2) / np.maximum(length, 1e-5)
        px = np.where(px < 0, px, px * factor)
        pz = np.where(pz < 0, pz, pz * factor)
    else:
        edge = radius + half
        # At a refuge, preserve the approach to the kerb. Do not move a
        # pedestrian onto another motor lane when the detection drifts.
        limit = LAYOUT["bend"] - (road["halfWidth"] - road["dz"]) - 0.18
        px, pz = px.clip(0.1, limit), pz.clip(0.1, limit)
        ratio = np.maximum(1, (edge + 0.18) / np.hypot(px, pz))
        px, pz = np.minimum(limit, px * ratio), np.minimum(limit, pz * ratio)
    wx, wy = rotate(arm, px - cx, cz - pz)
    # Join at exactly the same pose even if a partial leg ends short of
    # the kerb. The blend weights depend on observed displacement only.
    a, b = rotate(arm, v * dx - u * dy, u * dx + v * dy)
    weight = fade(np.hypot(dx, dy) / 2.5)
    x[sl] = (x[k] + a) * (1 - weight) + wx * weight
    y[sl] = (y[k] + b) * (1 - weight) + wy * weight
    d[sl] = d[k]
    tr["quality"][sl] |= CONTEXT
