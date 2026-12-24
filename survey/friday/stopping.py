"""Distinguish a video-supported halt from momentary low velocity."""

import numpy as np
from evidence import project
from scipy.ndimage import median_filter
from scipy.optimize import isotonic_regression


def intervals(tr):
    """Separate stop annotations so they do not change video keyframe selection."""
    t = tr["t"] - tr["t"][0]
    changes = np.diff(np.r_[False, tr["waiting"], False])
    return [
        [round(float(t[a]), 6), round(float(t[min(b, len(t) - 1)]), 6)]
        for a, b in np.flatnonzero(changes).reshape(-1, 2)
    ]


def recorded_bouts(raw, entry, first, last, duration):
    """Resolve repeated stops using the original samples, before clip cropping."""
    if abs(last - first - duration) < 0.002:
        return [(first, last)]
    # At ~12 Hz, take a 3-of-5 vote on the binary low-speed flag. Bridge
    # at most three sample periods including timestamp jitter. This only
    # locates pauses and never filters the speed readout or supplies motion.
    t = raw["t"]
    low = raw["speed"] < float(entry["stopped_threshold_est_mps"])
    low = median_filter(low, size=5, mode="nearest")
    points = t[low & (t >= first - 1e-5) & (t <= last + 1e-5)]
    minimum = float(entry["minimum_bout_s"])
    groups = np.split(points, np.flatnonzero(np.diff(points) > 0.26) + 1)
    bouts = [(g[0], g[-1]) for g in groups if len(g) and g[-1] - g[0] >= minimum - 1e-5]
    # Validate all three annotations before using any inferred boundaries.
    if (
        not bouts
        or abs(bouts[0][0] - first) > 1e-5
        or abs(bouts[-1][1] - last) > 1e-5
        or abs(sum(b - a for a, b in bouts) - duration) > 0.002
    ):
        raise ValueError("Stop intervals disagree with the survey for " + entry["journey_id"])
    return bouts


def stops(tr, raw, entry, gate, passed):
    """Record the survey duration, including explicit zero, without summing isolated frames."""
    t = tr["t"]
    tr["waiting"] = np.zeros(len(t), dtype=bool)
    # The survey clock starts at the upstream gate. A queue may already
    # extend beyond it. Mark those frames without adding time to the label.
    if gate is not None and gate > t[0]:
        mark_bouts(tr, t[0], gate)
    measured = entry is not None and entry["strict_stop_s"] != ""
    recorded = float(entry["strict_stop_s"]) if measured else None
    if recorded == 0:
        return 0.0, False

    first, last = project(entry, "first_stop_clip_s"), project(entry, "last_stop_end_clip_s")
    lo, hi = gate if gate is not None else t[0], passed if passed is not None else t[-1]
    if measured and first is not None and last is not None:
        for a, b in recorded_bouts(raw, entry, first, last, recorded):
            tr["waiting"][(t >= max(a, lo) - 1e-5) & (t < min(b, hi) - 1e-5)] = True
        return recorded, False

    duration = mark_bouts(tr, lo, hi)
    return (recorded if measured else float(duration)), True


def mark_bouts(tr, lo, hi):
    t = tr["t"]
    # With missing labels require BOTH sustained low speed and low net travel.
    dt = np.maximum(0, np.minimum(t[1:], hi) - np.maximum(t[:-1], lo))
    low = (tr["v"][:-1] < 0.5) & (dt > 1e-5)
    low &= ((tr["quality"][:-1] | tr["quality"][1:]) & 1) == 0
    duration = 0.0
    for a, b in np.flatnonzero(np.diff(np.r_[False, low, False])).reshape(-1, 2):
        length = dt[a:b].sum()
        if length < 1 - 0.002:
            continue
        move = np.hypot(tr["x"][b] - tr["x"][a], tr["y"][b] - tr["y"][a])
        if move > 0.5 * length:
            continue
        tr["waiting"][a:b] = True
        duration += length
    return duration


def right_progress(tr, travel, gate, passed):
    """Remove false plateaus only on the right-turn approach.

    Keep observed progress at each boundary. Confirmed waits remain still.
    On unconfirmed flat spots redistribute a little of the same distance
    from nearby frames. Do not edit the camera velocity or the event clock.
    """
    t = tr["t"]
    start = 0 if gate is None else np.searchsorted(t, gate)
    end = len(t) - 1 if passed is None else min(len(t) - 1, np.searchsorted(t, passed))
    if end <= start:
        return travel
    result = travel.copy()
    waiting = tr["waiting"][start:end]
    breaks = np.flatnonzero(np.diff(np.r_[False, waiting, False])).reshape(-1, 2) + start
    for a, b in breaks:
        result[a : b + 1] = np.median(travel[a : b + 1])
    for a, b in zip(np.r_[start, breaks[:, 1]], np.r_[breaks[:, 0], end]):
        if b <= a + 1:
            continue
        pace = min(0.18, 0.5 * (result[b] - result[a]) / (t[b] - t[a]))
        if pace <= 0:
            continue
        sl = slice(a, b + 1)
        floor = pace * (t[sl] - t[a])
        moving = result[sl] - floor
        result[sl] = isotonic_regression(moving).x.clip(moving[0], moving[-1]) + floor
    return result


def occupied_crossing(release, start, end, distance, times, length, walks):
    """Reject an uncertain link through a pedestrian instead of inventing a stop."""
    if release["turn_final"] != "right":
        return False
    for lo, hi in walks[release["arm"]]:
        a, b = max(start, lo), min(end, hi)
        if a >= b:
            continue
        # The short zebra is 3.14 m deep, centred 2.90 m past the yield line.
        first, last = -np.interp([a, b], times, distance)
        if first - length / 2 < 2.90 + 1.57 and last + length / 2 > 2.90 - 1.57:
            return True
    return False
