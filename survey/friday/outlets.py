"""Recover changes of lane through and beyond the intersection from camera tracks."""

import numpy as np
from evidence import ARMS, LAYOUT, MARKINGS, ROADS, SCALE, project
from projection import fade
from scipy.ndimage import gaussian_filter1d


def relative(arm, x, y):
    # Coordinates along and across the outgoing carriageway in the camera
    # plane. Their origin is the near-median end of this arm's stop bar.
    a, *_, b = np.array(MARKINGS["arms"][arm]["stop_plan"]) * SCALE
    u, v = (b - a) / np.linalg.norm(b - a)
    return -v * (x - a[0]) + u * (y - a[1]), -u * (x - a[0]) - v * (y - a[1])


def references(labels, releases):
    """Estimate the direction and scale of each exit from identified through trips."""
    groups = {a: [] for a in ARMS}
    for key, r in releases.items():
        if r["turn_final"] != "through" or not r["exit_t_clip_s"]:
            continue
        destination = r["exit_final"]
        src = ROADS[r["arm"]]
        lane = int(r["lane"]) - src["left"]
        if not 1 <= lane <= src["straight"]:
            continue
        ref = labels[key]
        at_exit = ref["t"] >= float(r["t_clip_s"]) - 0.4
        d, u = relative(destination, ref["mx"][at_exit], ref["my"][at_exit])
        groups[destination].append(np.c_[d, u, np.full_like(d, lane)])
    result = {}
    for arm, group in groups.items():
        d, u, lane = np.concatenate(group).T
        stations = np.arange(-60.0, 175.0, 10.0)
        count = ROADS[arm]["outbound"] - 1
        centres = []
        for s in stations:
            observed = []
            for i in range(1, count + 1):
                val = u[(np.abs(d - s) < 6) & (lane == i)]
                if len(val) >= 12:
                    observed.append((i - 1, np.median(val)))
            if len(observed) >= 2:
                k, b = np.polyfit(*zip(*observed), 1)
                centres.append((s, b, np.clip(k, 2.1, 3.4)))
        result[arm] = np.array(centres).T
    return result


def receiving_lane(tr, release, refs):
    """Use the observed receiving lane for a turn when several samples agree."""
    if not release or release["turn_final"] != "left" or not release["exit_t_clip_s"]:
        return None
    dest = release["exit_final"]
    baseline, first, pitch = refs[dest]
    exit_time = project(release, "exit_t_clip_s")
    d, u = relative(dest, tr["x"], tr["y"])
    near = (tr["t"] >= exit_time - 0.25) & (tr["t"] <= exit_time + 3) & (d >= -2) & (d <= 18)
    near &= (tr["quality"] & 1) == 0
    if near.sum() < 5:
        return None
    lane = (u[near] - np.interp(d[near], baseline, first)) / np.interp(d[near], baseline, pitch)
    if np.ptp(np.percentile(lane, [10, 90])) > 0.65:
        return None
    return int(np.clip(1 + np.rint(np.median(lane)), 1, ROADS[dest]["outbound"] - 1))


def outlet(tr, release, X, Y, refs):
    if not release or not release["exit_t_clip_s"]:
        return X, Y
    dest = release["exit_final"]
    road = ROADS[dest]
    i = ARMS.index(dest)
    co, si = (1, 0, -1, 0)[i], (0, 1, 0, -1)[i]
    station = -co * X + si * Y - road["stop"]
    # Straight lanes line up across the box. A sustained observed lateral
    # displacement can still change lanes between the two crossings.
    slip = release["turn_final"] == "right"
    through = release["turn_final"] == "through"
    tangent = LAYOUT["bend"] + road["dx"] - road["stop"] if slip else 0
    if through:
        tangent = -2 * road["stop"]
    mask = (station > tangent) & (tr["t"] > float(release["t_project_s"]))
    if mask.sum() < 4:
        return X, Y
    s = station[mask] - tangent
    if s[-1] < 2:
        return X, Y
    d, u = relative(dest, tr["x"][mask], tr["y"][mask])
    baseline, first, pitch = refs[dest]
    if len(baseline) < 2:
        return X, Y
    lane = (u - np.interp(d, baseline, first)) / np.interp(d, baseline, pitch)
    n = road["outbound"] - 1
    lane = np.clip(lane, 0, n if slip else n - 1)
    whole = np.floor(lane)
    lane = whole + 0.2 * (lane - whole) + 0.8 * fade(lane - whole)
    observed = road["outboundStart"] + (lane + 0.5) * road["laneWidth"]
    if slip:
        observed += np.maximum(0, lane - n + 1) * (LAYOUT["slipWidth"] - road["laneWidth"]) / 2
    nominal = si * X[mask] + co * Y[mask]
    points = np.arange(0, 270, 0.5)
    delta = np.interp(points, s, observed - nominal)
    delta = gaussian_filter1d(np.clip(delta, -6.4, 6.4), 10, mode="nearest")
    if through:
        # Ignore sub-lane jitter inside the junction and keep the exact
        # approach tangent. A real change of lane persists over several metres.
        signal = fade((np.abs(delta) - 0.68) / 1.54)
        weight = np.maximum(gaussian_filter1d(signal, 9), fade((points + tangent) / 26))
        delta *= weight
    delta *= fade(points / 26)
    correction = np.interp(s, points, delta)
    X[mask] += si * correction
    Y[mask] += co * correction
    return X, Y
