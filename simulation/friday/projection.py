"""Project Friday SUMO lane progress onto both homepage scenes. No traffic decisions here."""

import json
import math
import runpy
import subprocess
from bisect import bisect_right
from itertools import pairwise
from pathlib import Path

# Reuse only the CAD geometry definitions in the original R2 builder. The
# Windows-only main entry point, routing, simulation and replay are never run.
ROOT = Path(__file__).resolve().parents[2]
R2 = runpy.run_path(str(ROOT / "SUMO仿真全文件/tools/build_four_wheel_viz.py"))
IN = {d: [p[0] for p in R2["R2_LANE_GEOM"][d + "_main"]] for d in "NESW"}
STOP = {d: abs(R2["MAIN_STOP_TARGETS"][d + "_main"][1]) for d in "NESW"}
# Friday has an extra receiving lane at three exits. Keep the order and
# spread them over the existing asphalt, leaving the slip road separate.
OUT = {
    "E": [-10.8, -8.05, -5.3, -2.55],
    "N": [10.05, 7.52, 4.99, 2.46],
    "W": [13.5, 10.76, 8.02, 5.28, 2.54],
    "S": [-9.65, -6.25, -2.84],
}
AXIS = {"E": (1, 0), "S": (0, -1), "W": (-1, 0), "N": (0, 1)}
# Midpoints of the painted zebra stripes, in CAD metres.
SLIP = {"E": (23.45, 36.6), "N": (-25.7, 23.3), "W": (-22.47, -28.79), "S": (28.9, -20.25)}
RAMP = {"E": "NE", "N": "NW", "W": "SW", "S": "SE"}
R2_CENTERS = {
    d: next(r["center"] for r in R2["R2_RAMP_SPECS"] if r["key"] == k) for d, k in RAMP.items()
}


def road(d, dist, lateral):
    x, y = AXIS[d]
    return (x * dist, lateral) if x else (lateral, y * dist)


def lerp(a, b, f):
    return a + (b - a) * f


def point(a, b, f):
    return lerp(a[0], b[0], f), lerp(a[1], b[1], f)


def path(points):
    lengths = [0.0]
    for a, b in pairwise(points):
        lengths.append(lengths[-1] + math.dist(a, b))

    def sample(s):
        i = max(0, min(len(points) - 2, bisect_right(lengths, s) - 1))
        return point(points[i], points[i + 1], (s - lengths[i]) / (lengths[i + 1] - lengths[i]))

    return sample, lengths


def bend(a, b, c, d):
    def xy(t):
        u = 1 - t
        return tuple(
            u**3 * w + 3 * u * u * t * x + 3 * u * t * t * y + t**3 * z
            for w, x, y, z in zip(a, b, c, d)
        )

    return path([xy(i / 100) for i in range(101)])


def main_curve(conn, geom):
    origin, dest = conn.get("from")[0], conn.get("to")[0]
    y0 = geom.inbound[origin][int(conn.get("fromLane")) - 1]
    y1 = geom.outbound[dest][int(conn.get("toLane")) - 1]
    start = road(origin, geom.stop[origin], y0)
    end = road(dest, geom.stop[dest], y1)
    if origin == dest:
        # Keep U-turns inside the median nose, not across the refuge island.
        reach = (10.25 if geom.classic else 11) if origin == "W" else (10 if geom.classic else 14.5)
        radius = abs(y1 - y0) / 2
        straight = geom.stop[origin] - reach - radius
        arc_end = straight + math.pi * radius

        def around(s):
            if s <= straight:
                return road(origin, geom.stop[origin] - s, y0)
            if s >= arc_end:
                return road(origin, reach + radius + s - arc_end, y1)
            theta = (s - straight) / radius
            return road(
                origin, reach + radius * (1 - math.sin(theta)), lerp(y0, y1, (1 - math.cos(theta)) / 2)
            )

        return around, arc_end + straight
    if conn.get("dir") == "s":
        # The west approach median is offset differently in the two models.
        # Taper early in the original view and late on R2 to leave turning room.
        t0, t1 = 0.3, 0.3
        if origin == "W":
            t0, t1 = (0.88, -0.24) if geom.classic else (-0.5, 0.3)
        ca = road(origin, geom.stop[origin] * t0, y0)
        cb = road(dest, geom.stop[dest] * t1, y1)
    else:
        # Orthogonal tangents, joined with the same fractional progress as SUMO.
        corner = (y1, y0) if origin in "EW" else (y0, y1)
        # The east inner left-turn lane runs alongside the U-turn.
        reach, exit_reach = (0.84, 0.76) if origin == "E" else (0.62, 0.62)
        if geom.classic and origin == "E" and conn.get("fromLane") == "6":
            # Allow for the swept path of long vehicles in the outer left turn.
            reach, exit_reach = 0.86, 0.78
        ca, cb = point(start, corner, reach), point(end, corner, exit_reach)
    sample, lengths = bend(start, ca, cb, end)
    return sample, lengths[-1]


def slip_curve(arm):
    spec = next(r for r in R2["R2_RAMP_SPECS"] if r["key"] == RAMP[arm])
    # Friday has a separate receiving edge for each slip road. Continue
    # alongside the outer exit lane instead of merging actors onto each other.
    positions = R2["R2_RAMP_POLYLINES"][RAMP[arm]][0]
    end = spec["arcEnd"]
    k = min(range(len(positions)), key=lambda i: math.dist(positions[i], end))
    tail = (
        (end[0], math.copysign(170, end[1]))
        if spec["outAxis"] == "y"
        else (math.copysign(170, end[0]), end[1])
    )
    sample, s = path(positions[: k + 1] + [tail])
    near = min(range(k + 1), key=lambda i: math.dist(positions[i], SLIP[arm]))
    return sample, s[near]


def classic_anchors(arms, direction, negative, positive, original):
    lo, hi = arms[negative], arms[positive]
    targets = [
        -lo["zebra"] - lo["width"] / 2,
        -lo["zebra"],
        *arms[direction]["borders"],
        hi["zebra"],
        hi["zebra"] + hi["width"] / 2,
    ]
    assert targets == sorted(targets)
    return [(a[0], target) for a, target in zip(original[direction], targets)]


class Projection:
    def __init__(self, net, classic=False):
        self.classic = classic
        self.lens = {lane.get("id"): float(lane.get("length")) for lane in net.iter("lane")}
        if classic:
            arms = json.loads(
                subprocess.check_output(["node", Path(__file__).with_name("geometry.mjs")])
            )
            self.inbound = {d: r["inbound"] for d, r in arms.items()}
            self.outbound = {d: r["outbound"] for d, r in arms.items()}
            self.stop = {d: r["stop"] for d, r in arms.items()}
            self.centers = {d: r["center"] for d, r in arms.items()}
            self.slip = {}
            self.ramps = {}
            for d, r in arms.items():
                sample, stations = path(r["slip"])
                middle = len(stations) // 2
                self.slip[d] = r["slip"][middle]
                self.ramps[d] = sample, stations[middle]
            self.x = {d: classic_anchors(arms, d, "W", "E", X) for d in "NS"}
            self.y = {d: classic_anchors(arms, d, "S", "N", Y) for d in "EW"}
        else:
            self.inbound, self.outbound, self.stop = IN, OUT, STOP
            self.centers, self.slip = R2_CENTERS, SLIP
            self.x, self.y = X, Y
            self.ramps = {d: slip_curve(d) for d in AXIS}
        self.internal = {}
        self.uturn = {}
        # SUMO can split one turn at an internal waiting point. Concatenate
        # both halves before mapping to avoid a jump at that point.
        onward = {
            c.get("from") + "_" + c.get("fromLane"): c.get("via")
            for c in net.iter("connection")
            if c.get("via") and c.get("from").startswith(":J_")
        }
        for c in net.iter("connection"):
            if c.get("tl") != "J" or c.get("from").startswith(":"):
                continue
            curve, arc = main_curve(c, self)
            chain = [c.get("via")]
            while chain[-1] in onward:
                chain.append(onward[chain[-1]])
            total = sum(self.lens[k] for k in chain)
            if c.get("from")[0] == c.get("to")[0]:
                self.uturn[c.get("from")[0]] = curve, total, arc
            offset = 0
            for k in chain:
                self.internal[k] = (curve, offset, arc / total)
                offset += self.lens[k]

    def car(self, lane, pos, arm, turn, length):
        # Return nose x/y, road heading and distance upstream in the original
        # SUMO metres. Only the first three quantities are display coordinates.
        if turn == "right":
            sample, cross = self.ramps[arm]
            width = self.lens[f":R_{arm}_0_0"]
            d = self.lens[lane] - pos if "_in_" in lane else -pos - (width if "_out_" in lane else 0)
            station = cross - width / 2 - d
        elif turn == "uturn" and "_in_" not in lane:
            # The original U-turn occupies only 8 m. In R2 the median nose
            # is further inside the junction. Spread that extra length along
            # the exit too, so the vehicle does not spin in one time step.
            sample, total, arc = self.uturn[arm]
            internal = lane.startswith(":")
            s = pos + (self.internal[lane][1] if internal else total)
            station = s + (arc - total) * (1 - max(0, 1 - s / 150) ** 2) - length / 2
            # Align with the chord spanned by the axles. A point tangent
            # makes the ends of a long bus swing into the neighbouring lane.
            half_wheelbase = length / 3
            a, b = sample(station - half_wheelbase), sample(station + half_wheelbase)
            x, y = point(a, b, 0.5)
            yaw = math.atan2(b[1] - a[1], b[0] - a[0])
            if not internal and station > arc:
                y = lerp(y, self.outbound[arm][int(lane[-1]) - 1], min(1, (station - arc) / 18))
            return x + math.cos(yaw) * length / 2, y + math.sin(yaw) * length / 2, yaw, -1
        elif lane.startswith(":"):
            sample, offset, ratio = self.internal[lane]
            d, station = -1, (offset + pos) * ratio
        else:
            side, which, i = lane.split("_")
            inbound = which == "in"
            lateral = (self.inbound if inbound else self.outbound)[side][int(i) - 1]
            d = self.lens[lane] - pos if inbound else -1
            x, y = road(side, self.stop[side] + (d if inbound else pos), lateral)
            dx, dy = AXIS[side]
            return x, y, math.atan2(-dy, -dx) if inbound else math.atan2(dy, dx), d
        x, y = sample(station)
        a, b = sample(station - 0.05), sample(station + 0.05)
        return x, y, math.atan2(b[1] - a[1], b[0] - a[0]), d


# The axes below join the kerbs, island noses, and landing points in the two
# geometries. Piecewise interpolation preserves each person's lateral offset.
def scale(v, anchors):
    i = 1
    while i < len(anchors) - 1 and v > anchors[i][0]:
        i += 1
    (a, x), (b, y) = anchors[i - 1 : i + 1]
    return lerp(x, y, (v - a) / (b - a))


X = {
    "N": [
        (-21.56, -23.4),
        (-19.24, -21.15),
        (-12.93, -15),
        (-1.08, -1),
        (1.08, 1),
        (11.93, 11.5),
        (20.67, 24.65),
        (23.57, 26.9),
    ],
    "S": [
        (-21.56, -23.4),
        (-18.71, -21.15),
        (-12.45, -11.5),
        (-1.15, -1),
        (1.15, 1),
        (16.90, 18.5),
        (20.67, 24.65),
        (23.57, 26.9),
    ],
}
Y = {
    "E": [
        (-22.68, -26.9),
        (-20.38, -24.65),
        (-13.3, -12.2),
        (-1.15, -1),
        (1.15, 1),
        (21.75, 25.5),
        (24.2, 31.65),
        (26.67, 33.9),
    ],
    "W": [
        (-22.68, -26.9),
        (-20.43, -24.65),
        (-16.08, -18.5),
        (-1.18, -1),
        (1.18, 1),
        (18.38, 15),
        (24.17, 31.65),
        (26.67, 33.9),
    ],
}
# Direction from traffic island to sidewalk on the four unsignalized crossings.
SLIP_SOURCE = {
    "E": ((21.54, 30.13), (24.71, 35.35)),
    "N": ((-21.24, 27.65), (-25.09, 29.95)),
    "S": ((25.39, -22.90), (30.51, -26.00)),
    "W": ((-21.96, -24.50), (-24.75, -29.14)),
}


def pedestrian(geom, edge, x, y):
    main = scale(x, geom.x["N" if y > 0 else "S"]), scale(y, geom.y["E" if x > 0 else "W"])
    if not edge.startswith(("foot_", ":R_")):
        return main
    d = edge.split("_")[1]
    a, b = SLIP_SOURCE[d]
    u, v = b[0] - a[0], b[1] - a[1]
    h = math.hypot(u, v)
    along = ((x - a[0]) * u + (y - a[1]) * v) / h - h / 2
    lateral = ((y - a[1]) * u - (x - a[0]) * v) / h
    tx, ty = geom.slip[d]
    dx, dy = geom.centers[d][0] - tx, geom.centers[d][1] - ty
    r = math.hypot(dx, dy)
    mapped = tx + (dx * along - dy * lateral * 0.77) / r, ty + (dy * along + dx * lateral * 0.77) / r
    if edge.endswith("_corner"):
        return point(main, mapped, max(0, min(1, (along + h / 2 + 4) / 3)))
    return mapped


def smooth_walk(pts):
    # SUMO can switch from the last walking strip to a different point on a
    # corner polygon. Ease only these position jumps using both neighbours.
    def limit(seq):
        result = []
        for x, y, *_ in seq:
            xy = (x, y)
            if result:
                d = math.dist(xy, result[-1])
                if d > 1.25:
                    xy = point(result[-1], xy, 1.25 / d)
            result.append(xy)
        return result

    path = [point(a, b, 0.5) for a, b in zip(limit(pts), reversed(limit(reversed(pts))))]
    for i, (x, y) in enumerate(path):
        a, b = path[max(0, i - 1)], path[min(len(pts) - 1, i + 1)]
        _, _, angle, v, d = pts[i]
        if math.dist(a, b) > 0.1:
            angle = math.atan2(b[1] - a[1], b[0] - a[0])
        pts[i] = x, y, angle, v, d
