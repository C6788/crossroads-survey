"""Read only camera tracks, gate annotations and fitted lamp times from TrafficVision."""

import csv
import hashlib
import json
import subprocess
from pathlib import Path

import duckdb
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "survey/raw/TrafficVision_L5_Friday"
OUTPUT = ROOT / "survey/friday/video.json.gz"
SOURCES = {}
GAP_START = 2956.273333  # End of L5A relative to 17:00, from the last exposure.
GAP_END = 3051  # L5B begins at 17:50:51.
END = 3600


def read(name):
    path = SOURCE / name
    with path.open("rb") as f:
        SOURCES[name] = hashlib.file_digest(f, "sha256").hexdigest()
    return path


def rows(name):
    with read(name).open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def digest(path):
    with (ROOT / path).open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def geometry():
    command = "import {layout} from './src/intersection/roads.ts'; console.log(JSON.stringify(layout))"
    return json.loads(subprocess.check_output(["node", "--input-type=module", "-e", command], cwd=ROOT))


LAYOUT = geometry()
ROADS = {road["direction"]: road for road in LAYOUT["roads"]}
MARKINGS = json.loads(read("source/evidence/road_geometry.json").read_text())
CALIBRATION = json.loads(read("docs/reference/camera_calibration.json").read_text())
SCALE = CALIBRATION["local_m_per_plan_pixel"]
ARMS = "NESW"
for arm, road in ROADS.items():
    arrows = {"left": "L", "shared": "LT", "straight": "T"}
    assert [arrows[l["marking"]] for l in road["lanes"]] == MARKINGS["arms"][arm]["function_from_median"]


def signals():
    out = []
    for row in rows("input/camera/signals_fit.csv"):
        assert row["independent_right"] == "yield_uncontrolled"
        start, end = float(row["start_s"]), float(row["end_s"])
        previous = out[-1]["end"] if out else 0
        assert row["clock"] == "camera"
        assert end <= GAP_START or start >= GAP_END
        assert abs(previous - start) < 1e-5 or (previous, start) == (GAP_START, GAP_END)
        # Two pedestrian half-crossings per arm, in N E S W order.
        state = "".join(
            "1" if row["ped_" + d + (suffix if d in "NS" else "")] == "permitted" else "0"
            for d in ARMS
            for suffix in ("_in", "_out")
        )
        out.append(
            dict(
                start=start,
                end=end,
                motorEnd=end,
                dir=row["phase_arm"],
                light=row["phase_light"],
                walk=state,
                cycle=row["cycle_id"],
            )
        )
    assert out[-1]["end"] == END
    for p, q in zip(out[-2::-1], out[:0:-1]):
        if p["dir"] == q["dir"] and p["light"] == q["light"] and p["end"] == q["start"]:
            p["motorEnd"] = q["motorEnd"]
    return out


def by_id(table):
    ids = table.pop("journey_id")
    indices = np.r_[0, 1 + np.flatnonzero(ids[1:] != ids[:-1]), len(ids)]
    return {ids[i]: {k: v[i:j] for k, v in table.items()} for i, j in zip(indices, indices[1:])}


def load(kind, keys):
    db = duckdb.connect()
    db.execute("set threads=4; set memory_limit='1600MB'")
    db.execute("create temp table roster (journey_id varchar primary key)")
    db.executemany("insert into roster values (?)", [(key,) for key in sorted(keys)])
    raw = read("tracks/" + kind + "_tracks.parquet")
    data = db.execute(
        """
       SELECT journey_id, frame_id, t_camera_s AS t, smooth_x, smooth_y,
              east_m_est AS east, north_m_est AS north, speed_est_mps AS speed,
              heading_deg_est AS heading, confidence, top_r, top_g, top_b, mid_r, mid_g, mid_b, class_inferred
       FROM read_parquet(?) SEMI JOIN roster USING (journey_id)
       ORDER BY journey_id, t_camera_s, frame_id
    """,
        [str(raw)],
    ).fetchnumpy()
    for name, col in data.items():
        if np.ma.isMaskedArray(col):
            data[name] = col.astype(float).filled(np.nan)
    tracks = by_id(data)
    assert tracks.keys() == keys
    print(
        kind,
        len(tracks),
        "matched IDs,",
        sum(len(v["t"]) for v in tracks.values()),
        "source rows",
        flush=True,
    )
    anchors = None
    if kind == "vehicle":
        # These sparse labels define the reference axes of each physical arm.
        # Never replace the original high-rate motion with 2 Hz samples.
        labels = read("source/evidence/motor_positions.csv.gz")
        anchors = by_id(
            db.execute(
                """
            SELECT journey_id, t_clip_s AS t, mx, my, d_m, lane_m, out_distance_m
            FROM read_csv_auto(?) SEMI JOIN roster USING (journey_id)
            ORDER BY journey_id, t_clip_s
        """,
                [str(labels)],
            ).fetchnumpy()
        )
    db.close()
    return tracks, anchors


def offset(key):
    return -54 if key.startswith("L5A-") else GAP_END


def span(key):
    return (0, GAP_START) if key.startswith("L5A-") else (GAP_END, END)


def project(row, column):
    return float(row[column]) + offset(row["journey_id"]) if row and row.get(column) else None


def select(data, mask):
    return {k: v[mask] for k, v in data.items()}


def movement(raw, walk=False):
    """Use the detector's timestamps, with virtual samples only across missed frames."""
    t = raw["t"]
    assert np.all(np.diff(t) > 0)
    # For curved motion do not draw a long chord across missing detections.
    lost = np.flatnonzero(np.diff(t) > 0.21)
    if len(lost):
        missing = [np.arange(t[i] + 1 / 12, t[i + 1] - 0.035, 1 / 12) for i in lost]
        times = np.sort(np.r_[t, np.concatenate(missing)])
    else:
        times = t

    def interp(field):
        return np.interp(times, t, raw[field])

    x, y = interp("smooth_x") * SCALE, interp("smooth_y") * SCALE
    east, north = interp("east"), interp("north")
    v = raw["speed"]
    ok = np.isfinite(v)
    if ok.any():
        speed = np.interp(times, t[ok], v[ok])
    else:
        speed = np.hypot(np.gradient(x, times), np.gradient(y, times))
    # Fit speed = b + a*t over one second on actual measurements only.
    # Subtract the origin before accumulating moments to keep precision at 18:00.
    u = t[ok] - t[0]
    lo, hi = np.searchsorted(u, [times - t[0] - 0.501, times - t[0] + 0.501])

    def sums(array):
        s = np.r_[0.0, array.cumsum(dtype=float)]
        return s[hi] - s[lo]

    n = hi - lo
    su, sv = sums(u), sums(v[ok])
    var = n * sums(u * u) - su**2
    accel = np.divide(n * sums(u * v[ok]) - su * sv, var, out=np.zeros(len(times)), where=var > 1e-7)
    # Heading in the camera calibration is clockwise from true north.
    # Unwrap before interpolating across north. Never invent a bearing at rest.
    heading = raw["heading"]
    valid = np.isfinite(heading) & (v > (0.22 if walk else 0.45))
    angle = (
        np.rad2deg(np.interp(times, t[valid], np.unwrap(np.deg2rad(heading[valid]))))
        if valid.any()
        else np.zeros(len(times))
    )
    idx = np.searchsorted(t, times)
    estimated = (t[idx] != times) | ~ok[idx]
    hov = ~np.isfinite(heading[idx]) | (speed < (0.22 if walk else 0.45))
    quality = (
        estimated.astype(int) | (hov.astype(int) << 1) | (((n < 5) | (var < 0.05)).astype(int) << 2)
    )
    # Keep the acquisition clock and the estimated world position independent
    # of all presentation changes, including stationary and occlusion handling.
    return dict(
        t=times,
        x=x,
        y=y,
        east=east,
        north=north,
        v=speed,
        heading=angle,
        a=accel,
        quality=quality,
        confidence=interp("confidence"),
    )
