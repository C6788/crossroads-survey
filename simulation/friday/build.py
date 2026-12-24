"""Run Friday L5 unmodified, then package a half-second replay for the web."""

import argparse
import base64
import csv
import gzip
import hashlib
import json
import math
import struct
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from pathlib import Path

from projection import Projection, pedestrian, smooth_walk

HERE = Path(__file__).resolve().parent
SUMO = HERE / "sumo"
TICK = 0.5
# One half-second sample includes R2 and original homepage poses (x, y in
# 1/50 m, yaw in 1/10000 rad), followed by a shared native SUMO speed
# (mm/s) and nose distance to the line (1/50 m, -1 after crossing).
RECORD = struct.Struct("<8h")


def table(name):
    with (HERE / name).open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def signal_plan(net):
    lights = table("sumo/friday_program.csv")
    phases = net.findall("tlLogic/phase")
    assert len(lights) == len(phases)
    signals = []
    last = 0
    for r, p in zip(lights, phases):
        assert r["state"] == p.get("state") and len(r["state"]) == 41
        assert float(r["start_s"]) == last
        last += float(p.get("duration"))
        assert last == float(r["end_s"])
        if float(r["start_s"]) <= 3600:
            signals.append(
                {
                    "end": last,
                    "dir": r["arm"],
                    "light": r["light"],
                    "state": r["state"],
                    "cycle": r["cycle_id"],
                    "basis": r["motor_basis"],
                }
            )
    # A pedestrian phase can change without ending a vehicle green.
    end = 0
    prev = None
    for s in reversed(signals):
        key = s["dir"], s["light"]
        if key != prev:
            end, prev = s["end"], key
        s["motorEnd"] = end
    return signals


def extract(fcd, roster, projection, sizes):
    paths = defaultdict(list)
    steps = {}
    for _, frame in ET.iterparse(fcd):
        if frame.tag != "timestep":
            continue
        step = round(float(frame.get("time")) / TICK)
        for obj in frame:
            key = obj.get("id")
            row = roster[key]
            if key not in steps:
                steps[key] = step
            assert steps[key] + len(paths[key]) == step, (key, step)
            v = float(obj.get("speed"))
            if obj.tag == "person":
                x, y = pedestrian(projection, obj.get("edge"), float(obj.get("x")), float(obj.get("y")))
                angle = math.radians(90 - float(obj.get("angle")))
                d = -1
            else:
                x, y, angle, d = projection.car(
                    obj.get("lane"),
                    float(obj.get("pos")),
                    row["arm"],
                    row["turn"],
                    sizes[row["body"]][0],
                )
            paths[key].append((x, y, angle, v, d))
        frame.clear()
    assert paths.keys() == roster.keys()
    return paths, steps


def poses(pts, length, turn, classic):
    if not length:
        smooth_walk(pts)
    pixels = []
    for i, (x, y, angle, _, _) in enumerate(pts):
        if length and turn != "uturn":
            # SUMO reports the front bumper. Follow a chord on bends,
            # including when the rear axle is still on the incoming road.
            for j in range(i - 1, max(-1, i - 18), -1):
                a, b = pts[j][:2]
                if math.hypot(x - a, y - b) > length * 0.64:
                    old = pts[j][2]
                    delta = math.remainder(angle - old, math.tau)
                    angle -= 0.4 * delta
                    break
        x -= math.cos(angle) * length / 2
        y -= math.sin(angle) * length / 2
        pixels.append((x, y, angle))
    for i, (x, y, angle) in enumerate(pixels):
        if length and i:
            # A discrete lane change comes as a 1-frame lateral step. Smooth
            # the lateral component only; clock, speed and queue stay native.
            dx, dy = -math.sin(angle), math.cos(angle)
            # A neighbouring car may only just have left the network when
            # SUMO changes lanes on the final step. Do not show that change
            # early while both cars are still side by side at the exit.
            if i >= len(pts) - 5:
                near = pixels[max(0, i - 5) : i]
            else:
                near = pixels[max(0, i - 2) : i + 3]
            if all(abs(math.remainder(q[2] - angle, math.tau)) < 0.045 for q in near):
                shift = sum((a - x) * dx + (b - y) * dy for a, b, _ in near) / len(near)
                x, y = x + shift * dx, y + shift * dy
        if classic:
            # Original scene puts the north arm along world -X.
            x, y, angle = -y, x, angle + math.pi / 2
        yield round(x * 50), round(y * 50), round(math.remainder(angle, math.tau) * 10000)


def encode(r2, classic, length, turn):
    packed = bytearray()
    assert len(r2) == len(classic)
    for a, b, raw in zip(poses(r2, length, turn, False), poses(classic, length, turn, True), r2):
        v, d = raw[3:]
        packed.extend(RECORD.pack(*a, *b, math.floor(v * 1000 + 1e-7), -1 if d < 0 else round(d * 50)))
    return base64.b64encode(packed).decode("ascii")


def verify_signals(states_file, lights):
    # Compare against SUMO's actual TLS trace, not just the phase table.
    step = phase = 0
    for lamp in ET.parse(states_file).iter("tlsState"):
        t = float(lamp.get("time"))
        if t > 3600:
            break
        assert t == step * TICK
        while t >= lights[phase]["end"]:
            phase += 1
        assert lamp.get("state") == lights[phase]["state"], ("signal mismatch", t)
        step += 1
    assert step == 1 + int(3600 / TICK)


def package(fcd, stats, states_file):
    net = ET.parse(SUMO / "friday.net.xml")
    rou = ET.parse(SUMO / "friday.rou.xml")
    lights = signal_plan(net)
    verify_signals(states_file, lights)
    sizes = {
        v.get("id"): [float(v.get("length")), float(v.get("width"))]
        for v in rou.iter("vType")
        if v.get("vClass") != "pedestrian"
    }
    roster = {r["agent_id"]: r for r in table("sumo/friday_agents.csv")}
    source = {r["event_id"]: r for r in table("model/motor_entries.csv") if r["in_hour"] == "True"}
    assert len(roster) == 3684 and len(source) == 3436
    expected = next(r for r in table("validation/sumo_runs.csv") if r["case"] == "friday")
    config = ET.parse(SUMO / "friday.sumocfg")
    assert float(config.find("time/step-length").get("value")) == TICK
    assert config.find("random_number/seed").get("value") == expected["seed"]
    assert float(stats.find("performance").get("end")) == float(expected["horizon_s"])
    assert len({r["input_reference_id"] for r in roster.values() if r["kind"] == "vehicle"}) == len(
        source
    )
    for section, field in [
        ("safety", "collisions"),
        ("personTeleports", "total"),
        ("safety", "emergencyStops"),
        ("safety", "emergencyBraking"),
        ("teleports", "total"),
        ("vehicles", "running"),
        ("persons", "running"),
        ("persons", "jammed"),
        ("vehicles", "waiting"),
    ]:
        assert stats.find(section).get(field) == "0", (section, field)
    assert stats.find("vehicles").get("inserted") == expected["vehicles"]
    assert stats.find("persons").get("loaded") == expected["people"]
    paths, steps = extract(fcd, roster, Projection(net), sizes)
    classic, first_steps = extract(fcd, roster, Projection(net, classic=True), sizes)
    assert first_steps == steps
    agents, tracks = [], []
    for key, r in roster.items():
        pts = paths[key]
        first = steps[key]
        base = {"id": key, "body": r["body"], "arm": r["arm"], "start": first, "end": first + len(pts)}
        length = 0
        if r["kind"] == "vehicle":
            entry = source[r["input_reference_id"]]
            assert abs(float(entry["t_project_s"]) - float(r["reference_s"])) < 0.001
            assert entry["turn_final"] == r["turn"] and entry["arm"] == r["arm"]
            length = sizes[r["body"]][0]
            idx = next(i for i, p in enumerate(pts) if p[4] < 0)
            base.update(
                turn=r["turn"],
                gate=float(r["reference_s"]),
                src=entry["turn_src"],
                filled=entry["turn_filled"] == "True",
                release=(first + idx) * TICK,
                stopped=sum(p[3] < 0.5 for p in pts[:idx]) * TICK,
            )
        else:
            base.update(walk=r["kind"], src=r["time_src"])
        agents.append(base)
        tracks.append(encode(pts, classic[key], length, r["turn"]))
    print(
        f"SUMO: {len(source)} vehicles, {len(agents)-len(source)} people, "
        f"{sum(map(len, paths.values()))} half-second positions"
    )
    walks = table("sumo/friday_walks.csv")
    return {
        "agents": agents,
        "tracks": tracks,
        "signals": lights,
        "sizes": sizes,
        "stride": RECORD.size // 2,
        "walkTimes": Counter(w["time_src"] for w in walks if w["kind"] == "main"),
        "step": TICK,
        "seed": int(expected["seed"]),
        "version": expected["version"],
        "inputs": {
            p.relative_to(HERE).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in sorted(HERE.rglob("*"))
            if p.suffix in (".xml", ".sumocfg", ".csv")
        },
    }


def main():
    args = argparse.ArgumentParser()
    args.add_argument("--sumo", default="sumo")
    exe = args.parse_args().sumo
    try:
        version = subprocess.check_output([exe, "--version"], text=True).splitlines()[0]
    except FileNotFoundError:
        args.error("未找到 SUMO 1.29.0，可通过 --sumo 指定路径。预制回放可直接用 npm run build 打包。")
    if "1.29.0" not in version:
        raise RuntimeError("Use eclipse-sumo 1.29.0 to reproduce the Friday reference")
    with tempfile.TemporaryDirectory(prefix="sumo-friday-") as tmp:
        fcd, stats = Path(tmp) / "fcd.xml", Path(tmp) / "stats.xml"
        # This observer only writes a trace. It does not change the lights.
        observer = Path(tmp) / "states.add.xml"
        observer.write_text(
            '<additional><timedEvent type="SaveTLSStates" source="J" dest="lights.xml"/></additional>',
            encoding="utf-8",
        )
        subprocess.run(
            [
                exe,
                "-c",
                SUMO / "friday.sumocfg",
                "--precision",
                "4",
                "--additional-files",
                observer,
                "--fcd-output",
                fcd,
                "--statistic-output",
                stats,
            ],
            check=True,
        )
        data = package(fcd, ET.parse(stats), Path(tmp) / "lights.xml")
    raw = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()
    out = HERE / "replay.json.gz"
    out.write_bytes(gzip.compress(raw, compresslevel=6, mtime=0))
    print("Wrote", out, out.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
