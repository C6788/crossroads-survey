"""Bake the Friday home page directly from the original TrafficVision Parquet files."""

import gzip
import json
from collections import defaultdict

import numpy as np
from evidence import (
    ARMS,
    CALIBRATION,
    END,
    OUTPUT,
    SOURCES,
    digest,
    load,
    movement,
    project,
    rows,
    select,
    signals,
    span,
)
from outlets import outlet, receiving_lane, references
from pack import STRIDE, pack
from projection import car, fade, outlet_crossing, walk, yield_lines
from registration import SIZES, fit_approach, stop_lanes


def tag(raw):
    r, g, b = [float(np.nanmedian(raw["top_" + c])) for c in "rgb"]
    if r > b + 23 and r > g + 10:
        return "red"
    if b > r + 16 and b > g + 5:
        return "blue"
    if g > r + 10 and g > b:
        return "green"
    if (r + g + b) / 3 > 156:
        return "white"
    if (r + g + b) / 3 < 78:
        return "dark"
    return "grey"


def motors(report):
    entries, releases = [
        {r["journey_id"]: r for r in rows("model/motor_" + name + ".csv") if r["in_hour"] == "True"}
        for name in ("entries", "releases")
    ]
    for key in entries.keys() & releases.keys():
        assert entries[key]["release_event_id"] == releases[key]["event_id"]
    report.update(
        entries=len(entries), releases=len(releases), linked=len(entries.keys() & releases.keys())
    )
    keys = entries.keys() | releases.keys()
    raw, refs = load("vehicle", keys)
    exits = references(refs, releases)
    lines = yield_lines(refs, releases)
    resolved = stop_lanes(releases)
    report["laneTies"] = len(resolved)
    report["exitMatches"] = 0
    report["motorSamples"] = 0
    grouped = defaultdict(list)
    for key in sorted(keys):
        entry, release = entries.get(key), releases.get(key)
        event = entry or release
        times = raw[key]["t"]
        mask = (times >= span(key)[0]) & (times < span(key)[1])
        part = select(raw[key], mask)
        report["motorSamples"] += len(part["t"])
        tr = movement(part)
        paint_event = {**release, "lane": resolved[key]} if key in resolved else release
        if not paint_event:
            paint_event = outlet_crossing(tr, entry, refs[key], lines)
            report["exitMatches"] += int(paint_event is not None)
        exit_lane = receiving_lane(tr, paint_event, exits)
        x, y, d, lane, origin, final, measured = car(tr, entry, paint_event, refs[key], lines, exit_lane)
        if key in resolved:
            tr["quality"] |= 16
        x, y = outlet(tr, paint_event, x, y, exits)
        gate = float(entry["t_project_s"]) if entry else None
        passed = float(release["t_project_s"]) if release else None
        # Standing time only covers the observed section before passing.
        left, right = np.maximum(tr["t"][:-1], gate or 0), np.minimum(tr["t"][1:], passed or END)
        stopped = float(np.maximum(0, right - left)[tr["v"][:-1] < 0.5].sum())
        meta = dict(
            id=key,
            arm=event["arm"],
            body=event["class_final"],
            turn=event["turn_final"],
            src=event["turn_src"],
            filled=event["turn_filled"] == "True",
            gate=gate,
            release=passed,
            stopped=round(stopped, 2),
            paint=tag(part),
            firstLane=origin,
            lastLane=final,
        )
        grouped[meta["arm"]].append((meta, tr, x, y, d, lane, measured))
    del raw, refs
    for arm in ARMS:
        vehicles = grouped.pop(arm)
        fit_approach(arm, vehicles)
        for meta, tr, x, y, d, lane, _ in vehicles:
            yield pack(tr, x, y, d, lane, meta)


def walkers(report):
    trips, slips = rows("source/friday/walk/trips.csv"), rows("model/slip_walks.csv")
    tracks, _ = load("pedestrian", {i["journey_id"] for i in trips + slips})
    by_person = defaultdict(list)
    report.update(main=0, slip=0, walkSamples=0)
    for slip, source in [(False, trips), (True, slips)]:
        for row in source:
            key = row["journey_id"]
            raw = tracks[key]
            if slip:
                lo, hi = project(row, "start_clip_s"), project(row, "end_clip_s")
                mask = (raw["t"] >= lo) & (raw["t"] <= hi)
            else:
                mask = (raw["frame_id"] >= int(row["start_frame"])) & (
                    raw["frame_id"] <= int(row["end_frame"])
                )
            mask &= (raw["t"] >= span(key)[0]) & (raw["t"] < span(key)[1])
            if mask.sum() < 2:
                continue
            label = "slip" if slip else "main"
            report[label] += 1
            info = dict(
                kind=label,
                arm=row["direction"][0],
                direction=row["direction"],
                journey=key,
                start=round(float(raw["t"][mask][0]), 6),
                end=round(float(raw["t"][mask][-1]), 6),
                inferred=slip and (row["start_src"] == "C" or row["end_src"] == "C"),
            )
            by_person[row.get("person_key") or key].append((info, row, slip))
    report["people"] = len(by_person)
    for person, legs in sorted(by_person.items()):
        # Only bridge a short adjacent island transfer for the same identified
        # person. Keep different video IDs and long absences as separate spans.
        groups = []
        for leg in sorted(legs, key=lambda item: item[0]["start"]):
            info = leg[0]
            if (
                not groups
                or info["journey"] != groups[-1][-1][0]["journey"]
                or info["start"] - groups[-1][-1][0]["end"] > 12
            ):
                groups.append([])
            groups[-1].append(leg)
        for group in groups:
            infos = [leg[0] for leg in group]
            raw = tracks[infos[0]["journey"]]
            mask = (raw["t"] >= infos[0]["start"] - 0.00001) & (raw["t"] <= infos[-1]["end"] + 0.00001)
            source = select(raw, mask)
            report["walkSamples"] += len(source["t"])
            tr = movement(source, True)
            t = tr["t"]
            x, y, d = [np.zeros_like(t) for _ in range(3)]
            joins = []
            for i, (info, row, slip) in enumerate(group):
                k = (t >= info["start"] - 0.00001) & (t <= info["end"] + 0.00001)
                x[k], y[k], d[k] = walk(select(tr, k), row, slip)
                if info["inferred"]:
                    tr["quality"][k] |= 8
                if i:
                    joins.append((infos[i - 1]["end"], info["start"]))
            for lo, hi in joins:
                # There is no painted line between these two measured legs.
                # Blend positions on the island and explicitly tag the link.
                a = max(0, np.searchsorted(t, lo - 1.65) - 1)
                b = min(len(t) - 1, np.searchsorted(t, hi + 1.65))
                sl = slice(a, b + 1)
                f = (t[sl] - t[a]) / (t[b] - t[a])
                for p in (x, y, d):
                    p[sl] = p[a] + (p[b] - p[a]) * (0.55 * f + 0.45 * fade(f))
                tr["quality"][sl] |= 8
            yield pack(
                tr,
                x,
                y,
                d,
                np.zeros_like(t),
                dict(id=person, arm=infos[0]["arm"], body="walk", legs=infos),
            )


def main():
    report = dict(checkError=round(CALIBRATION["map_check_rmse_est_m"], 2))
    packed = list(motors(report)) + list(walkers(report))
    agents, tracks = zip(*sorted(packed, key=lambda p: (p[0]["start"], p[0]["id"])))
    phases = signals()
    inputs = {
        name: digest(name)
        for name in (
            "src/friday/roads.ts",
            "src/scene/slip.ts",
            "src/scene/lanes.ts",
            "survey/friday/build.py",
            "survey/friday/projection.py",
            "survey/friday/evidence.py",
            "survey/friday/pack.py",
            "survey/friday/outlets.py",
            "survey/friday/registration.py",
        )
    }
    data = dict(
        version="L5-video-1",
        step=1,
        stride=STRIDE,
        agents=agents,
        tracks=tracks,
        inputs=inputs,
        evidence=SOURCES,
        signals=phases,
        report=report,
        sizes=SIZES,
    )
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    tmp = OUTPUT.with_suffix(".tmp")
    tmp.write_bytes(gzip.compress(payload, compresslevel=6, mtime=0))
    tmp.replace(OUTPUT)
    print(report)
    print(
        len(agents),
        "spans",
        sum(a["points"] for a in agents),
        "key frames",
        round(len(payload) / 1e6, 2),
        "MB standalone",
        round(OUTPUT.stat().st_size / 1e6, 2),
        "MB gzip",
    )


if __name__ == "__main__":
    main()
