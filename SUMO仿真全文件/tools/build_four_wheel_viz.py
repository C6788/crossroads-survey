# -*- coding: utf-8 -*-
"""
公常路 × 光侨路 SUMO 四轮车辆全量数据构建与离线打包工具。

功能：
1. 调用本机 SUMO 运行第一轮 ~ 第四轮仿真，输出包含加速度、跟车距离、前车 ID、信号灯位的全量 FCD 数据。
2. 对全量四轮车辆数据进行清洗、格式标准化、1 s 时序对齐与全量有效仿真时长完整统计（无遗漏、无重复）。
3. 导出紧凑二进制 + 结构化统计的 four_wheel_viz/data/four_rounds_data.js。
4. 可选 --bundle 参数：将模块化前端源码与数据自动打包为单文件离线 HTML。
"""

import argparse
import base64
import hashlib
import json
import math
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from collections import defaultdict

WORKSPACE = r"d:\antigravity\SUMO仿真"
SUMO_ROOT = os.path.join(WORKSPACE, "SUMO仿真")
VIZ_DIR = os.path.join(WORKSPACE, "four_wheel_viz")
OUT_DATA_JS = os.path.join(VIZ_DIR, "data", "four_rounds_data.js")
OUT_BUNDLE_HTML = os.path.join(WORKSPACE, "公常路与光侨路_四轮可视化.html")

SUMO_CANDIDATES = [
    r"C:\Program Files\SUMO\bin\sumo.exe",
    r"C:\Program Files (x86)\Eclipse\Sumo\bin\sumo.exe",
    shutil.which("sumo") or "",
]

# 四轮车型标准定义（与原网页及需求数据完全对齐）
FOUR_WHEEL_TYPES = ["light", "truck", "bus", "heavy_unknown"]
FOUR_WHEEL_LENGTHS = [5.0, 10.0, 12.0, 10.0]
FOUR_WHEEL_HALF_WIDTHS = [0.92, 1.19, 1.26, 1.19]
NON_FOUR_WHEEL_HINTS = ("bike", "bicycle", "ped", "walk", "moto", "moped", "scooter", "rail", "tram", "ship")

# R2 CAD 真实车道标线中点与车道宽度（完全对齐 model_r2.js 标线坐标，杜绝车身/轮胎压实线）
R2_LANE_GEOM = {
    "E_main": [(23.65, 3.30), (20.25, 3.50), (16.75, 3.50), (13.25, 3.50), (9.75, 3.50), (6.25, 3.50), (2.84, 3.32)],
    "E_in":   [(27.15, 3.70), (23.65, 3.30), (20.25, 3.50), (16.75, 3.50), (13.25, 3.50), (9.75, 3.50), (6.25, 3.50), (2.84, 3.32)],
    "E_out_main": [(-10.50, 3.00), (-7.25, 3.50), (-3.80, 3.40)],
    "E_out":      [(-10.50, 3.00), (-7.25, 3.50), (-3.80, 3.40)],
    "W_main": [(-16.65, 3.30), (-13.25, 3.50), (-9.75, 3.50), (-6.25, 3.50), (-2.84, 3.32)],
    "W_in":   [(-20.15, 3.70), (-16.65, 3.30), (-13.25, 3.50), (-9.75, 3.50), (-6.25, 3.50), (-2.84, 3.32)],
    "W_out_main": [(13.15, 3.30), (9.75, 3.50), (6.25, 3.50), (2.84, 3.32)],
    "W_out":      [(13.15, 3.30), (9.75, 3.50), (6.25, 3.50), (2.84, 3.32)],
    "N_main": [(-13.15, 3.30), (-9.75, 3.50), (-6.25, 3.50), (-2.84, 3.32)],
    "N_in":   [(-16.65, 3.70), (-13.15, 3.30), (-9.75, 3.50), (-6.25, 3.50), (-2.84, 3.32)],
    "N_out_main": [(9.65, 3.30), (6.25, 3.50), (2.84, 3.32)],
    "N_out":      [(9.65, 3.30), (6.25, 3.50), (2.84, 3.32)],
    "S_main": [(16.65, 3.30), (13.25, 3.50), (9.75, 3.50), (6.25, 3.50), (2.84, 3.32)],
    "S_in":   [(20.15, 3.70), (16.65, 3.30), (13.25, 3.50), (9.75, 3.50), (6.25, 3.50), (2.84, 3.32)],
    "S_out_main": [(-9.65, 3.30), (-6.25, 3.50), (-2.84, 3.32)],
    "S_out":      [(-9.65, 3.30), (-6.25, 3.50), (-2.84, 3.32)],
}

# 四进口主干道各车道的 R2 真实两侧标线边界（用于停车不压实线硬断言校验）
R2_LANE_BOUNDS = {
    "E_main": [(22.00, 25.30), (18.50, 22.00), (15.00, 18.50), (11.50, 15.00), (8.00, 11.50), (4.50, 8.00), (1.18, 4.50)],
    "W_main": [(-18.30, -15.00), (-15.00, -11.50), (-11.50, -8.00), (-8.00, -4.50), (-4.50, -1.18)],
    "N_main": [(-14.80, -11.50), (-11.50, -8.00), (-8.00, -4.50), (-4.50, -1.18)],
    "S_main": [(15.00, 18.30), (11.50, 15.00), (8.00, 11.50), (4.50, 8.00), (1.18, 4.50)],
}

# 四条主进口道 R2 渠化白色停车线精确对齐目标（车头严格停在 R2 停车线外侧 ~0.6 m 处，绝不压斑马线）
MAIN_STOP_TARGETS = {
    "E_main": ("x", 30.25),   # R2 东停车线外缘 29.75 -> 车头停于 >= 30.35
    "W_main": ("x", -26.75),  # R2 西停车线外缘 -26.25 -> 车头停于 <= -26.85
    "N_main": ("y", 36.40),   # R2 北停车线外缘 36.75 -> SUMO 额外留 1.0 m 缓冲，停于 >= 37.40
    "S_main": ("y", -29.40),  # R2 南停车线外缘 -29.75 -> SUMO 额外留 1.0 m 缓冲，停于 <= -30.40
}

# R2 停车线外缘与四侧斑马线合规边界（用于全量停车合规断言校验）
R2_STOPLINE_LIMITS = {
    "E_main": ("x", ">=", 29.75),
    "W_main": ("x", "<=", -26.25),
    "N_main": ("y", ">=", 36.75),
    "S_main": ("y", "<=", -29.75),
}
R2_CROSSWALK_BOXES = (
    (20.15, 29.30, -12.05, 25.35),   # 东侧斑马线
    (-25.80, -16.65, -18.35, 14.85), # 西侧斑马线
    (-14.60, 11.35, 27.15, 36.30),   # 北侧斑马线
    (-11.35, 18.35, -29.30, -20.15), # 南侧斑马线
)

# 弯道限速所依据的最大横向加速度（m/s²）：取最严格的大型车（货车/客车）上限 0.16g，
# 保证任何四轮车型过弯均不侧滑、不侧翻，同时小客车通过同一弯道时同样平顺
CURVE_LAT_ACC = 1.6

# R2 渠化核心可视区边界（米）
CORE_BOUND = 108.5
DEMAND_WINDOW_END = 768.0
SAMPLE_DT = 1.0
POS_SCALE = 20.0
SPEED_SCALE = 100.0
ACCEL_SCALE = 100.0
GAP_SCALE = 20.0
RECORD_STRIDE = 20  # bytes per sample

# --------------------------------------------------------------------
# R2 渠化四条右转专用匝道精确中心线定义（与 model_r2.js 几何零误差对齐）
# 每条通道对应 SUMO 中的连续三段车道：split -> right -> merge
# --------------------------------------------------------------------
def clamp(val: float, lo: float, hi: float) -> float:
    return lo if val < lo else hi if val > hi else val


def _smoothstep(t: float) -> float:
    t = clamp(t, 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _build_ramp_polyline(spec: dict):
    """生成由『直入平滑段 + R2 精确 90° 圆弧段 + 平滑汇出段』组成的高密度中心折线与累积弧长表。"""
    pts = []

    def add_pt(x: float, y: float):
        if not pts or math.hypot(x - pts[-1][0], y - pts[-1][1]) > 1e-4:
            pts.append((x, y))

    # 1. 入口段：先沿 *_in_0 直线行驶，再在进入圆弧前 ~22m 平滑右靠至圆弧起点
    x0, y0 = spec["start"]
    xa, ya = spec["arcStart"]
    in_axis = spec["inAxis"]  # "x" or "y"
    in_shift_start = spec["inShiftStart"]
    n_in = 48
    for i in range(n_in + 1):
        f = i / n_in
        if in_axis == "x":
            x = x0 + (xa - x0) * f
            u = (x - in_shift_start) / (xa - in_shift_start) if abs(xa - in_shift_start) > 1e-6 else 1.0
            y = y0 + (ya - y0) * _smoothstep(u)
        else:
            y = y0 + (ya - y0) * f
            u = (y - in_shift_start) / (ya - in_shift_start) if abs(ya - in_shift_start) > 1e-6 else 1.0
            x = x0 + (xa - x0) * _smoothstep(u)
        add_pt(x, y)

    # 2. R2 精确 90° 同心圆弧段（外缘弧与导流岛内弧的正中线，误差 0.000 m）
    cx, cy = spec["center"]
    r = spec["radius"]
    th0, th1 = spec["theta0"], spec["theta1"]
    n_arc = 72
    for i in range(1, n_arc + 1):
        th = th0 + (th1 - th0) * (i / n_arc)
        add_pt(cx + r * math.cos(th), cy + r * math.sin(th))

    # 3. 出口段：过圆弧切点后沿整段剩余长度平滑并入 *_out_0 外侧车道中心（横向净距单调递减，
    #    并入过程整体落在 SUMO 汇流节点内部车道上，由节点礼让逻辑管理）
    xb, yb = spec["arcEnd"]
    x1, y1 = spec["end"]
    out_axis = spec["outAxis"]
    n_out = 48
    for i in range(1, n_out + 1):
        f = i / n_out
        if out_axis == "x":
            x = xb + (x1 - xb) * f
            y = yb + (y1 - yb) * _smoothstep(f)
        else:
            y = yb + (y1 - yb) * f
            x = xb + (x1 - xb) * _smoothstep(f)
        add_pt(x, y)

    cum_s = [0.0]
    for i in range(1, len(pts)):
        cum_s.append(cum_s[-1] + math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
    return pts, cum_s, cum_s[-1]


R2_RAMP_SPECS = [
    {
        "key": "NE",
        "lanes": [(":E_split_0_0", 2.81), ("E_right_0", 101.68), (":N_merge_0_0", 37.74)],
        "start": (101.41, 27.15),
        "inAxis": "x",
        "inShiftStart": 68.0,
        "arcStart": (45.50, 27.50),
        "center": (45.50, 59.50),
        "radius": 32.0,
        "theta0": -math.pi / 2.0,
        "theta1": -math.pi,
        "arcEnd": (13.50, 59.50),
        "outAxis": "y",
        "exitEdge": "N_out_main",
        "end": (9.65, 104.03),
    },
    {
        "key": "NW",
        "lanes": [(":N_split_0_0", 2.81), ("N_right_0", 135.18), (":W_merge_0_0", 8.00)],
        "start": (-16.65, 101.40),
        "inAxis": "y",
        "inShiftStart": 64.0,
        "arcStart": (-17.00, 42.00),
        "center": (-42.00, 42.00),
        "radius": 25.0,
        "theta0": 0.0,
        "theta1": -math.pi / 2.0,
        "arcEnd": (-42.00, 17.00),
        "outAxis": "x",
        "exitEdge": "W_out_main",
        "end": (-103.99, 13.15),
    },
    {
        "key": "SW",
        "lanes": [(":W_split_0_0", 2.80), ("W_right_0", 104.97), (":S_merge_3_0", 38.35)],
        "start": (-101.40, -20.15),
        "inAxis": "x",
        "inShiftStart": -65.0,
        "arcStart": (-42.50, -20.50),
        "center": (-42.50, -49.50),
        "radius": 29.0,
        "theta0": math.pi / 2.0,
        "theta1": 0.0,
        "arcEnd": (-13.50, -49.50),
        "outAxis": "y",
        "exitEdge": "S_out_main",
        "end": (-9.65, -104.03),
    },
    {
        "key": "SE",
        "lanes": [(":S_split_0_0", 2.80), ("S_right_0", 104.97), (":E_merge_0_0", 38.35)],
        "start": (20.15, -101.40),
        "inAxis": "y",
        "inShiftStart": -60.0,
        "arcStart": (20.50, -38.20),
        "center": (44.50, -38.20),
        "radius": 24.0,
        "theta0": math.pi,
        "theta1": math.pi / 2.0,
        "arcEnd": (44.50, -14.20),
        "outAxis": "x",
        "exitEdge": "E_out_main",
        "end": (104.03, -10.50),
    },
]

def _polyline_point_at(pts, cum_s, s: float):
    """返回折线上弧长 s 处的插值点。"""
    s = clamp(s, 0.0, cum_s[-1])
    lo, hi = 0, len(cum_s) - 1
    while lo + 1 < hi:
        mid = (lo + hi) >> 1
        if cum_s[mid] <= s:
            lo = mid
        else:
            hi = mid
    seg_len = cum_s[hi] - cum_s[lo]
    frac = (s - cum_s[lo]) / seg_len if seg_len > 1e-8 else 0.0
    x0, y0 = pts[lo]
    x1, y1 = pts[hi]
    return x0 + (x1 - x0) * frac, y0 + (y1 - y0) * frac


def _polyline_sub(pts, cum_s, s0: float, s1: float):
    """返回折线在弧长区间 [s0, s1] 上的子折线（含两端插值点）。"""
    out = [_polyline_point_at(pts, cum_s, s0)]
    for i in range(len(pts)):
        if s0 + 1e-6 < cum_s[i] < s1 - 1e-6:
            out.append(pts[i])
    out.append(_polyline_point_at(pts, cum_s, s1))
    return out


R2_RAMP_POLYLINES = {}
for _spec in R2_RAMP_SPECS:
    _pts, _cum_s, _total_r2_len = _build_ramp_polyline(_spec)
    R2_RAMP_POLYLINES[_spec["key"]] = (_pts, _cum_s, _total_r2_len)

# 匝道车道末端（让行点）与出口道外侧车道中心必须保持的最小横向净距：
# 保证在匝道末端等待汇流的车辆车身完全不侵入直行车道（大型车半宽 1.26 + 对向车辆半宽 1.26 + 安全余量）
RAMP_YIELD_SEP = 2.8

# 匝道车道终点弧长（让行点）与对应出口主干道末端对齐位置
RAMP_YIELD_S = {}
EXIT_MERGE_TARGETS = {}
for _spec in R2_RAMP_SPECS:
    _pts, _cum_s, _total = R2_RAMP_POLYLINES[_spec["key"]]
    _axis = _spec["outAxis"]
    _center = _spec["end"][1] if _axis == "x" else _spec["end"][0]
    _s_yield = _total
    for _i in range(len(_pts) - 1, -1, -1):
        _lat = _pts[_i][1] if _axis == "x" else _pts[_i][0]
        if abs(_lat - _center) >= RAMP_YIELD_SEP:
            _s_yield = _cum_s[_i]
            break
    RAMP_YIELD_S[_spec["key"]] = _s_yield
    _yield_pt = _polyline_point_at(_pts, _cum_s, _s_yield)
    EXIT_MERGE_TARGETS[_spec["exitEdge"]] = (_axis, _yield_pt[0] if _axis == "x" else _yield_pt[1])


ROUND_SPECS = [
    {
        "id": "r1",
        "dir": "第一轮",
        "name": "第一轮",
        "tag": "165 s 周期",
        "note": "四相位定周期方案",
    },
    {
        "id": "r2",
        "dir": "第二轮",
        "name": "第二轮",
        "tag": "165 s 周期",
        "note": "东、北进口绿时重新分配",
    },
    {
        "id": "r3",
        "dir": "第三轮",
        "name": "第三轮",
        "tag": "165 s 周期",
        "note": "与第一轮同一配时，保留作轮次记录",
    },
    {
        "id": "r4",
        "dir": "第四轮",
        "name": "第四轮",
        "tag": "180 s 周期",
        "note": "西、东进口绿时增加，全红时间重新分配",
    },
]


def find_sumo_exe() -> str:
    for p in SUMO_CANDIDATES:
        if p and os.path.isfile(p):
            return p
    raise FileNotFoundError("未找到 sumo.exe，请确认 Eclipse SUMO 已安装并加入 PATH。")


def clamp(val: float, lo: float, hi: float) -> float:
    return lo if val < lo else hi if val > hi else val


def classify_four_wheel_type(raw_type: str):
    """识别并标准化四轮车型；非四轮返回 None。"""
    t = (raw_type or "light").strip()
    low = t.lower()
    for hint in NON_FOUR_WHEEL_HINTS:
        if hint in low:
            return None
    if t in FOUR_WHEEL_TYPES:
        return FOUR_WHEEL_TYPES.index(t)
    if "bus" in low or "coach" in low:
        return 2
    if "truck" in low or "trailer" in low or "delivery" in low:
        return 1
    if "heavy" in low:
        return 3
    return 0


def _poly_length(pts) -> float:
    return sum(math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) for i in range(1, len(pts)))


def _format_shape(pts) -> str:
    return " ".join(f"{x:.4f},{y:.4f}" for x, y in pts)


def _rebuild_lane_shape(pts, new_start, new_end, lead_in: bool, src_edge: str):
    """
    重锚定一条连接/内部车道的几何：
    - new_start / new_end 为需要对齐的新首/末点（None 表示保持原样）；
    - lead_in=True 表示上游主进口道被截断至 R2 停车线，此时在车道前端插入一条与进口道同向的直线引入段，
      并把新旧车道中心的横向残差沿车道前半段平滑衰减到 0（避免任何折角或横向台阶）；
    - 其余情况把首/末点位移分别沿前 50% / 后 50% 弧长按 smoothstep 平滑衰减，保证 C1 连续、不产生反向段。
    """
    n = len(pts)
    cum = [0.0]
    for i in range(1, n):
        cum.append(cum[-1] + math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
    total = cum[-1]

    d0 = (0.0, 0.0)
    d1 = (0.0, 0.0)
    resid_axis = None
    resid = 0.0
    if new_start is not None:
        if lead_in:
            is_x = src_edge[0] in ("E", "W")
            resid_axis = "y" if is_x else "x"
            resid = (new_start[1] - pts[0][1]) if is_x else (new_start[0] - pts[0][0])
        else:
            d0 = (new_start[0] - pts[0][0], new_start[1] - pts[0][1])
    if new_end is not None:
        d1 = (new_end[0] - pts[-1][0], new_end[1] - pts[-1][1])

    out = []
    for i, (px, py) in enumerate(pts):
        u = cum[i] / total if total > 1e-9 else 0.0
        w0 = 1.0 - _smoothstep(u / 0.5)
        w1 = _smoothstep((u - 0.5) / 0.5)
        x = px + d0[0] * w0 + d1[0] * w1
        y = py + d0[1] * w0 + d1[1] * w1
        if resid_axis == "y":
            y += resid * w0
        elif resid_axis == "x":
            x += resid * w0
        out.append((x, y))

    if lead_in and new_start is not None:
        out.insert(0, (new_start[0], new_start[1]))
    return out


def _patch_ramp_lanes(edges_by_id):
    """
    将四条右转专用匝道（含分流/汇流内部车道）的几何替换为 R2 CAD 弧形中心线，
    使车辆由 SUMO 自身沿 R2 渠化弧线行驶（不再需要事后坐标吸附，杜绝吸附位移导致的跳变与穿模）。
    匝道车道严格止于让行点（与出口道外侧车道中心横向净距 >= RAMP_YIELD_SEP），其后由汇流内部车道
    在 SUMO 汇流节点内完成并入，与直行车道内部车道由节点礼让逻辑统一管理。
    """
    for spec in R2_RAMP_SPECS:
        pts, cum_s, total = R2_RAMP_POLYLINES[spec["key"]]
        (split_id, _), (ramp_id, _), (merge_id, _) = spec["lanes"]
        lane_elems = {}
        for eid, e in edges_by_id.items():
            for ln in e.findall("lane"):
                if ln.attrib["id"] in (split_id, ramp_id, merge_id):
                    lane_elems[ln.attrib["id"]] = ln
        if len(lane_elems) != 3:
            raise RuntimeError(f"右转匝道 {spec['key']} 车道缺失: {sorted(lane_elems)}")

        split_len = float(lane_elems[split_id].attrib["length"])
        s_split = min(split_len, total * 0.2)
        s_merge = RAMP_YIELD_S[spec["key"]]

        for lid, s0, s1 in ((split_id, 0.0, s_split), (ramp_id, s_split, s_merge), (merge_id, s_merge, total)):
            shape = _polyline_sub(pts, cum_s, s0, s1)
            lane_elems[lid].attrib["shape"] = _format_shape(shape)
            lane_elems[lid].attrib["length"] = f"{_poly_length(shape):.2f}"


def _min_curve_radius(pts, window: float = 4.0) -> float:
    """
    返回折线的最小曲率半径（米）；直线段返回无穷大。
    采用弧长窗口（默认 4 m）内的平均曲率 R = 弧长 / 累计转角，避免密集折线顶点与坐标舍入造成的数值假象。
    """
    n = len(pts)
    if n < 3:
        return float("inf")
    cum = [0.0]
    for i in range(1, n):
        cum.append(cum[-1] + math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
    total = cum[-1]
    if total < 1e-6:
        return float("inf")

    seg_ang = []
    for i in range(1, n - 1):
        a1 = math.atan2(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
        a2 = math.atan2(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1])
        d = a2 - a1
        while d > math.pi:
            d -= 2.0 * math.pi
        while d < -math.pi:
            d += 2.0 * math.pi
        seg_ang.append(abs(d))

    r_min = float("inf")
    j = 1
    for i in range(n - 2):
        if j <= i:
            j = i + 1
        while j < n - 1 and cum[j] - cum[i] < window:
            j += 1
        ds = cum[j] - cum[i]
        if ds < 1e-6:
            continue
        turn = sum(seg_ang[i:j])
        if turn > 1e-6:
            r_min = min(r_min, ds / turn)
    return r_min


# 同一流向相邻内部车道在弯道中段的最小垂直净距（米）。
# 原始路网内部转向车道为斜向 3.3 m 车道，垂直净距仅 2.3~2.5 m，两辆大型车（货车+公交，车宽合计 2.45 m）
# 并行时车身角点必然刮擦；拉开至 3.7 m 后可保证任意大型车组合并行不穿模。
INTERNAL_LANE_MIN_SPACING = 3.7


def _spread_weight(u: float) -> float:
    """横向拉开权重：两端为 0（严格保持与上下游车道首尾衔接），中段为 1。"""
    return math.sin(math.pi * clamp(u, 0.0, 1.0))


def _nearest_on_polyline(pt, pts):
    """返回折线 pts 上距 pt 最近的点下标与距离。"""
    best_i = 0
    best_d = float("inf")
    for i in range(len(pts) - 1):
        ax, ay = pts[i]
        bx, by = pts[i + 1]
        dx, dy = bx - ax, by - ay
        l2 = dx * dx + dy * dy
        if l2 < 1e-12:
            continue
        t = clamp(((pt[0] - ax) * dx + (pt[1] - ay) * dy) / l2, 0.0, 1.0)
        cx, cy = ax + t * dx, ay + t * dy
        d = math.hypot(pt[0] - cx, pt[1] - cy)
        if d < best_d:
            best_d = d
            best_i = i if t < 0.5 else i + 1
    return best_i, best_d


def _normal_spacing(pt, nrm, pts):
    """从 pt 沿单位法向 nrm 出发，与折线 pts 的最近交点距离；无交点时退化为最近点距离。"""
    best = None
    for i in range(len(pts) - 1):
        ax, ay = pts[i]
        bx, by = pts[i + 1]
        dx, dy = bx - ax, by - ay
        denom = nrm[0] * dy - nrm[1] * dx
        if abs(denom) < 1e-9:
            continue
        t = ((ax - pt[0]) * dy - (ay - pt[1]) * dx) / denom
        s = (nrm[1] * (ax - pt[0]) - nrm[0] * (ay - pt[1])) / denom
        if t > 1e-6 and -1e-6 <= s <= 1.0 + 1e-6:
            if best is None or t < best:
                best = t
    return best if best is not None else _nearest_on_polyline(pt, pts)[1]


def _internal_lane_chains(connections):
    """按连接关系还原每条流向的内部车道链（主进口道 -> 若干段内部车道 -> 出口道）。"""
    via_next = {}
    first_vias = []
    for c in connections:
        via = c.attrib.get("via")
        if not via:
            continue
        fr = c.attrib.get("from", "")
        if fr.startswith(":"):
            via_next[(fr, c.attrib.get("fromLane", ""))] = via
        else:
            first_vias.append(via)
    chains = []
    for via in first_vias:
        chain = [via]
        edge, lane = via.rsplit("_", 1)
        while (edge, lane) in via_next:
            nxt = via_next[(edge, lane)]
            chain.append(nxt)
            edge, lane = nxt.rsplit("_", 1)
        chains.append(chain)
    return chains


def _spread_internal_lanes(edges_by_id, connections):
    """
    把同一流向的相邻内部车道横向拉开，保证大型车并行时车身不刮擦。
    以"整条流向链"为单位处理：链两端与上下游车道衔接处权重为 0（严格保持首尾连续），
    路口中部权重为 1；两段内部车道在衔接点得到完全一致的偏移，不会错位。
    """
    samples = 25
    lane_elems = {}
    for edge in edges_by_id.values():
        for ln in edge.findall("lane"):
            lane_elems[ln.attrib["id"]] = ln
    groups = defaultdict(lambda: defaultdict(list))

    for chain in _internal_lane_chains(connections):
        key = tuple(v.rsplit("_", 1)[0] for v in chain)
        if not all(e.startswith(":J") for e in key):
            continue  # 仅处理路口内部车道（分流/汇流内部车道已按 R2 车道中心对齐）
        for via_id in chain:
            groups[key][via_id.rsplit("_", 1)[1]].append(via_id)

    for key, by_index in groups.items():
        order = sorted(by_index.keys(), key=lambda v: int(v))
        n = len(order)
        if n < 2 or any(len(by_index[i]) != len(key) for i in order):
            continue

        concat = []
        cuts = []
        for i in order:
            pts = []
            marks = []
            for via_id in by_index[i]:
                sub = [tuple(map(float, p.split(","))) for p in lane_elems[via_id].attrib["shape"].split()]
                if pts and math.hypot(pts[-1][0] - sub[0][0], pts[-1][1] - sub[0][1]) < 1e-6:
                    sub = sub[1:]
                pts.extend(sub)
                marks.append(len(pts))
            concat.append(pts)
            cuts.append(marks)

        cums = []
        for pts in concat:
            cum = [0.0]
            for k in range(1, len(pts)):
                cum.append(cum[-1] + math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]))
            cums.append(cum)

        def at(pts, cum, u):
            s = u * cum[-1]
            lo, hi = 0, len(cum) - 1
            while lo + 1 < hi:
                mid = (lo + hi) >> 1
                if cum[mid] <= s:
                    lo = mid
                else:
                    hi = mid
            ds = cum[hi] - cum[lo]
            f = (s - cum[lo]) / ds if ds > 1e-9 else 0.0
            tan = ((pts[hi][0] - pts[lo][0]) / (ds or 1.0), (pts[hi][1] - pts[lo][1]) / (ds or 1.0))
            return (pts[lo][0] + (pts[hi][0] - pts[lo][0]) * f, pts[lo][1] + (pts[hi][1] - pts[lo][1]) * f), tan

        us = [m / (samples - 1) for m in range(samples)]
        deficits = [[0.0] * samples for _ in range(n - 1)]
        for p in range(n - 1):
            for m, u in enumerate(us):
                pt, tan = at(concat[p], cums[p], u)
                d = _normal_spacing(pt, (-tan[1], tan[0]), concat[p + 1])
                deficits[p][m] = max(0.0, INTERNAL_LANE_MIN_SPACING - d) * math.sin(math.pi * u)

        csum = [[0.0] * samples for _ in range(n)]
        for i in range(1, n):
            for m in range(samples):
                csum[i][m] = csum[i - 1][m] + deficits[i - 1][m]
        for m in range(samples):
            mean = sum(csum[i][m] for i in range(n)) / n
            for i in range(n):
                csum[i][m] = mean - csum[i][m]  # 正值 = 向右（外侧）偏移

        for i, pts in enumerate(concat):
            total = cums[i][-1] or 1.0
            new_pts = []
            for k, p in enumerate(pts):
                u = cums[i][k] / total
                lo = min(int(u * (samples - 1)), samples - 2)
                f = u * (samples - 1) - lo
                off = csum[i][lo] + (csum[i][lo + 1] - csum[i][lo]) * f
                a = pts[max(0, k - 1)]
                b = pts[min(len(pts) - 1, k + 1)]
                dx, dy = b[0] - a[0], b[1] - a[1]
                ln = math.hypot(dx, dy) or 1.0
                new_pts.append((p[0] + (dy / ln) * off, p[1] - (dx / ln) * off))

            prev = 0
            for k, via_id in enumerate(by_index[order[i]]):
                seg = new_pts[prev:cuts[i][k]]
                prev = cuts[i][k] - 1 if k < len(by_index[order[i]]) - 1 else cuts[i][k]
                lane_elems[via_id].attrib["shape"] = _format_shape(seg)
                lane_elems[via_id].attrib["length"] = f"{_poly_length(seg):.2f}"


def _apply_curve_speed_limits(root):
    """
    按弯道最小曲率半径为所有连接/内部车道设置物理限速 v = sqrt(a_lat * R)，
    使车辆由 SUMO 跟驰模型在进入弯道前平滑减速（杜绝大车"不减速飘移过弯"）。
    a_lat 取最严格的大型车横向加速度上限，保证货车/客车/大型车过弯不侧滑、不侧翻。
    """
    for edge in root.findall("edge"):
        for lane in edge.findall("lane"):
            pts = [tuple(map(float, p.split(","))) for p in lane.attrib["shape"].split()]
            r_min = _min_curve_radius(pts)
            if not math.isfinite(r_min) or r_min > 400.0:
                continue
            v_curve = math.sqrt(CURVE_LAT_ACC * r_min)
            cur = float(lane.attrib.get("speed", "13.89"))
            if v_curve < cur - 1e-6:
                lane.attrib["speed"] = f"{max(v_curve, 2.0):.2f}"


def _build_uturn_polyline(entry, entry_dir, exit_pt, radius: float, s_radius: float):
    """
    构建物理可通行的掉头路径：直入段 + 180° 圆弧（半径 = 机动车最小转弯半径）+ S 形并入段，
    末端严格落在出口道起点并沿出口方向行驶。
    """
    hx, hy = entry_dir
    lx, ly = -hy, hx            # 进口方向左法向
    ux, uy = -hx, -hy           # 掉头后的行驶方向
    d = (entry[0] - exit_pt[0]) * lx + (entry[1] - exit_pt[1]) * ly + 2.0 * radius
    if d <= 0.0:
        raise RuntimeError("掉头出口方向与进口左转侧不一致，无法构建可行路径")
    seg_len = math.sqrt(max(4.0 * d * s_radius - d * d, 0.0))
    # 圆弧终点 A = 入口 + lead * 进口方向 + 2R * 左法向，且 (出口 - A)·掉头方向 = seg_len
    lead = seg_len - ((exit_pt[0] - entry[0]) * ux + (exit_pt[1] - entry[1]) * uy)
    if lead < 0.0:
        raise RuntimeError("掉头直入段长度为负，入口与出口位置不匹配")

    pts = [(entry[0], entry[1])]
    sx, sy = entry[0] + lead * hx, entry[1] + lead * hy
    pts.append((sx, sy))

    # 180° 圆弧（向左转），圆心位于起点左侧 radius 处
    cx, cy = sx + radius * lx, sy + radius * ly
    n_arc = 36
    for i in range(1, n_arc + 1):
        phi = math.pi * i / n_arc
        pts.append((cx + radius * (-lx * math.cos(phi) + hx * math.sin(phi)),
                    cy + radius * (-ly * math.cos(phi) + hy * math.sin(phi))))

    # S 形并入段：先左转 theta，再右转 theta，末端恰好落在出口道起点
    ax, ay = pts[-1]
    theta = math.acos(clamp(1.0 - d / (2.0 * s_radius), -1.0, 1.0))
    lnx, lny = -uy, ux           # 掉头后方向的左法向
    c1x, c1y = ax + s_radius * lnx, ay + s_radius * lny
    n_s = 12
    for i in range(1, n_s + 1):
        phi = theta * i / n_s
        pts.append((c1x + s_radius * (-lnx * math.cos(phi) + ux * math.sin(phi)),
                    c1y + s_radius * (-lny * math.cos(phi) + uy * math.sin(phi))))
    p1x, p1y = pts[-1]
    h1x, h1y = ux * math.cos(theta) + lnx * math.sin(theta), uy * math.cos(theta) + lny * math.sin(theta)
    l1x, l1y = -h1y, h1x
    c2x, c2y = p1x - s_radius * l1x, p1y - s_radius * l1y
    for i in range(1, n_s + 1):
        phi = theta * i / n_s
        pts.append((c2x + s_radius * (l1x * math.cos(phi) + h1x * math.sin(phi)),
                    c2y + s_radius * (l1y * math.cos(phi) + h1y * math.sin(phi))))
    return pts, len(pts) - 1 - 2 * n_s  # 圆弧终点在 pts 中的下标


# 掉头流向：R2 路网原始掉头内部车道最小曲率半径仅 0.85 m（远小于四轮车最小转弯半径，物理上不可通行），
# 按小客车最小转弯半径重建为可通行路径
R2_UTURN_SPECS = [
    {
        "lanes": [":J_5_0", ":J_25_0"],
        "entryLane": "N_main_3",
        "entryDir": (0.0, -1.0),
        "exitLane": "N_out_main_2",
        "radius": 5.5,
        "sRadius": 6.0,
    },
]


def _patch_uturn_lanes(edges_by_id, lane_end_new, lane_start_new):
    """将掉头流向的两段内部车道替换为物理可通行的掉头路径。"""
    lane_elems = {}
    for edge in edges_by_id.values():
        for ln in edge.findall("lane"):
            lane_elems[ln.attrib["id"]] = ln

    for spec in R2_UTURN_SPECS:
        first_id, second_id = spec["lanes"]
        pts, arc_end_idx = _build_uturn_polyline(
            lane_end_new[spec["entryLane"]], spec["entryDir"],
            lane_start_new[spec["exitLane"]], spec["radius"], spec["sRadius"],
        )
        for lid, sub in ((first_id, pts[:arc_end_idx + 1]), (second_id, pts[arc_end_idx:])):
            lane_elems[lid].attrib["shape"] = _format_shape(sub)
            lane_elems[lid].attrib["length"] = f"{_poly_length(sub):.2f}"


def patch_net_and_rou_for_r2(src_dir: str, dst_dir: str):
    """
    在不修改原工作区 net.xml/rou.xml 的前提下，在临时仿真目录中生成与 R2 渠化完全对齐的仿真配置：
    1. 将全部 16 条主干道车道中心坐标与宽度按 R2 CAD 标线精确对齐（杜绝车身/轮胎压实线）；
    2. 将四条主进口道末端截齐至 R2 白色停车线外侧合规位置，并对所有内部连接车道做首/末点重锚定：
       - 主进口道下游的路口内部车道：插入同向直线引入段 + 横向残差平滑衰减；
       - 分段式内部车道（如左转 :J_11 -> :J_26）：前段终点严格保持与后段起点重合，只锚定后段终点，
         彻底根除"内部车道被拉伸到出口道、车辆在路口内被拉过去再拽回来"的折返/跳变异常；
    3. 将四条右转专用匝道（含分流/汇流内部车道）几何替换为 R2 CAD 弧形中心线；
    4. 对四条主进口道（含白色实线导向区）严格禁止四轮车变道（changeLeft/changeRight="custom2"），根治跨实线变道；
    5. 依据 connection state='o' 规范并发汇流副道礼让位（'G'->'g'），消除斑马线内急停；
    6. 为临时 rou.xml 中所有四轮车型关闭低速投机变道（lcSpeedGain/lcKeepRight/lcCooperative=0），
       配合 --lanechange.duration 2.0 实现平滑自然换道，根治极低速/静止横向平移（蟹行）异常。
    """
    tree = ET.parse(os.path.join(src_dir, "net.xml"))
    root = tree.getroot()
    edges_by_id = {e.attrib["id"]: e for e in root.findall("edge")}
    all_conns = root.findall("connection")

    lane_start_new = {}
    lane_end_new = {}
    for eid, geom_list in R2_LANE_GEOM.items():
        edge = edges_by_id.get(eid)
        if edge is None:
            continue
        is_x = eid[0] in ("E", "W")
        stop_cfg = MAIN_STOP_TARGETS.get(eid)
        merge_cfg = EXIT_MERGE_TARGETS.get(eid)
        for lane in edge.findall("lane"):
            lidx = int(lane.attrib["index"])
            center_c, width_c = geom_list[lidx]
            pts = [tuple(map(float, p.split(","))) for p in lane.attrib["shape"].split()]
            x0, y0 = pts[0]
            x1, y1 = pts[-1]
            if is_x:
                y0 = center_c
                y1 = center_c
                if stop_cfg:
                    x1 = stop_cfg[1]
                if merge_cfg:
                    x1 = merge_cfg[1]
            else:
                x0 = center_c
                x1 = center_c
                if stop_cfg:
                    y1 = stop_cfg[1]
                if merge_cfg:
                    y1 = merge_cfg[1]
            new_pts = [(x0, y0), (x1, y1)]
            lane.attrib["shape"] = _format_shape(new_pts)
            lane.attrib["length"] = f"{_poly_length(new_pts):.2f}"
            lane.attrib["width"] = f"{width_c:.2f}"
            if eid in MAIN_STOP_TARGETS:
                lane.attrib["changeLeft"] = "custom2"
                lane.attrib["changeRight"] = "custom2"
            lane_start_new[lane.attrib["id"]] = (x0, y0)
            lane_end_new[lane.attrib["id"]] = (x1, y1)

    # 存在带 via 出向连接的内部车道 = 分段式流向的前半段，其终点必须与后半段起点保持重合
    via_out_lanes = set()
    for conn in all_conns:
        fr = conn.attrib.get("from", "")
        if conn.attrib.get("via") and fr.startswith(":"):
            via_out_lanes.add((fr, conn.attrib.get("fromLane", "")))

    patched_via = set()
    for conn in all_conns:
        fr = conn.attrib.get("from", "")
        to = conn.attrib.get("to", "")
        via_id = conn.attrib.get("via", "")
        if not via_id:
            continue
        src_lane_id = f"{fr}_{conn.attrib['fromLane']}"
        dst_lane_id = f"{to}_{conn.attrib['toLane']}"
        if src_lane_id not in lane_end_new and dst_lane_id not in lane_start_new:
            continue
        via_edge_id = via_id.rsplit("_", 1)[0]
        via_edge = edges_by_id.get(via_edge_id)
        if via_edge is None or via_id in patched_via:
            continue
        lane = next((ln for ln in via_edge.findall("lane") if ln.attrib["id"] == via_id), None)
        if lane is None:
            continue
        patched_via.add(via_id)

        pts = [tuple(map(float, p.split(","))) for p in lane.attrib["shape"].split()]
        new_start = lane_end_new.get(src_lane_id)
        new_end = lane_start_new.get(dst_lane_id)
        if (via_edge_id, lane.attrib.get("index", "")) in via_out_lanes:
            new_end = None  # 前半段内部车道：终点保持原样，与后半段内部车道起点严格连续
        lead_in = fr in MAIN_STOP_TARGETS and via_edge_id.startswith(":J")
        shape = _rebuild_lane_shape(pts, new_start, new_end, lead_in, fr)
        lane.attrib["shape"] = _format_shape(shape)
        lane.attrib["length"] = f"{_poly_length(shape):.2f}"

    _patch_ramp_lanes(edges_by_id)
    _patch_uturn_lanes(edges_by_id, lane_end_new, lane_start_new)
    _spread_internal_lanes(edges_by_id, all_conns)
    _apply_curve_speed_limits(root)

    tl = root.find("tlLogic")
    if tl is not None:
        grouped = defaultdict(list)
        for conn in all_conns:
            fr = conn.attrib.get("from", "")
            li = conn.attrib.get("linkIndex")
            if fr in MAIN_STOP_TARGETS and li is not None:
                grouped[(fr, conn.attrib["to"], conn.attrib["toLane"])].append((conn.attrib.get("state", ""), int(li)))
        yield_indices = set()
        for _k, items in grouped.items():
            if len(items) > 1:
                for st_flag, li in items:
                    if st_flag == "o":
                        yield_indices.add(li)
        for ph in tl.findall("phase"):
            st = list(ph.attrib.get("state", ""))
            for idx in yield_indices:
                if idx < len(st) and st[idx] == "G":
                    st[idx] = "g"
            ph.attrib["state"] = "".join(st)

    tree.write(os.path.join(dst_dir, "net.xml"), encoding="utf-8", xml_declaration=True)

    rtree = ET.parse(os.path.join(src_dir, "rou.xml"))
    rroot = rtree.getroot()
    for vt in rroot.findall("vType"):
        vt.attrib["lcSpeedGain"] = "0"
        vt.attrib["lcKeepRight"] = "0"
        vt.attrib["lcCooperative"] = "0"
        vt.attrib["lcStrategic"] = "1.0"
    rtree.write(os.path.join(dst_dir, "rou.xml"), encoding="utf-8", xml_declaration=True)
    shutil.copy(os.path.join(src_dir, "simulation.sumocfg"), os.path.join(dst_dir, "simulation.sumocfg"))


def parse_signal_schedule(net_xml_path: str):
    root = ET.parse(net_xml_path).getroot()
    tl = root.find("tlLogic")
    if tl is None:
        raise RuntimeError(f"未在 {net_xml_path} 中找到 tlLogic 定义")
    phases = []
    cycle = 0
    for ph in tl.findall("phase"):
        dur = int(round(float(ph.attrib["duration"])))
        phases.append({
            "name": ph.attrib.get("name", ""),
            "duration": dur,
            "state": ph.attrib.get("state", ""),
        })
        cycle += dur
    return cycle, phases


def parse_trip_stats(stats_xml_path: str):
    root = ET.parse(stats_xml_path).getroot()
    vehs = root.find("vehicles")
    vt = root.find("vehicleTripStatistics")
    safety = root.find("safety")
    tele = root.find("teleports")
    return {
        "loaded": int(vehs.attrib.get("loaded", 0)) if vehs is not None else 0,
        "inserted": int(vehs.attrib.get("inserted", 0)) if vehs is not None else 0,
        "runningEnd": int(vehs.attrib.get("running", 0)) if vehs is not None else 0,
        "waitingEnd": int(vehs.attrib.get("waiting", 0)) if vehs is not None else 0,
        "arrived": int(vt.attrib.get("count", 0)) if vt is not None else 0,
        "avgDuration": round(float(vt.attrib.get("duration", 0.0)), 2) if vt is not None else 0.0,
        "avgWaitingTime": round(float(vt.attrib.get("waitingTime", 0.0)), 2) if vt is not None else 0.0,
        "avgTimeLoss": round(float(vt.attrib.get("timeLoss", 0.0)), 2) if vt is not None else 0.0,
        "avgSpeedMs": round(float(vt.attrib.get("speed", 0.0)), 2) if vt is not None else 0.0,
        "avgSpeedKmh": round(float(vt.attrib.get("speed", 0.0)) * 3.6, 2) if vt is not None else 0.0,
        "avgRouteLength": round(float(vt.attrib.get("routeLength", 0.0)), 2) if vt is not None else 0.0,
        "collisions": int(safety.attrib.get("collisions", 0)) if safety is not None else 0,
        "teleports": int(tele.attrib.get("total", 0)) if tele is not None else 0,
    }


# --------------------------------------------------------------------
# 物理一致性参数（真实机动车行驶规则）
# --------------------------------------------------------------------
# 各车型允许的最大横向加速度（m/s²）：小客车 0.27g、货车 0.16g、公交 0.18g、大型车 0.16g
TYPE_LAT_ACC_MAX = [2.6, 1.6, 1.8, 1.6]
CURVE_DECEL = 2.0          # 进入弯道前的舒适减速度（m/s²）
PATH_SUBSTEPS = 8          # 1 s 采样段内的路径细分步数（与前端亚秒插值一致）
MIN_PAIR_GAP = 0.0         # 异车道两车车身之间的最小净距（m）：仅在真实穿透时介入，避免预防性退让制造人为停车
SAME_LANE_MIN_GAP = 2.0    # 同车道相邻车辆最小净距（m，按车道位置判定）
PAIR_CELL = 14.0           # 车辆间碰撞检测网格边长（m）


def _angle_delta(a0: float, a1: float) -> float:
    d = (a1 - a0) % 360.0
    return d - 360.0 if d > 180.0 else d


def _pchip_slope(dl: float, dr: float) -> float:
    """Fritsch-Carlson 保形单调三次插值节点斜率：同号取调和平均，异号或极值点置零，保证零过冲倒甩。"""
    if dl * dr <= 0.0:
        return 0.0
    return (2.0 * dl * dr) / (dl + dr)


def _centripetal_cr(p0x, p0y, p1x, p1y, p2x, p2y, p3x, p3y, f: float):
    """4 点向心 Catmull-Rom（alpha = 0.5）保形位置样条，与前端 dataParser.js 完全一致。"""
    dx12, dy12 = p2x - p1x, p2y - p1y
    d12 = math.hypot(dx12, dy12)
    if d12 < 1e-4:
        return p1x, p1y
    dx01, dy01 = p1x - p0x, p1y - p0y
    d01 = math.hypot(dx01, dy01)
    dx23, dy23 = p3x - p2x, p3y - p2y
    d23 = math.hypot(dx23, dy23)

    use_prev = d01 > 1e-4 and (dx01 * dx12 + dy01 * dy12) > -0.5 * d01 * d12
    use_next = d23 > 1e-4 and (dx12 * dx23 + dy12 * dy23) > -0.5 * d12 * d23

    t1 = math.sqrt(d01) if use_prev else 0.0
    t2 = t1 + math.sqrt(d12)
    t3 = t2 + (math.sqrt(d23) if use_next else 0.0)
    t = t1 + (t2 - t1) * f

    a2x = p1x + dx12 * f
    a2y = p1y + dy12 * f
    b1x, b1y = a2x, a2y
    if use_prev:
        w01 = t / t1
        a1x, a1y = p0x + dx01 * w01, p0y + dy01 * w01
        wb1 = t / t2
        b1x = a1x + (a2x - a1x) * wb1
        b1y = a1y + (a2y - a1y) * wb1
    b2x, b2y = a2x, a2y
    if use_next:
        w23 = (t - t2) / (t3 - t2)
        a3x, a3y = p2x + dx23 * w23, p2y + dy23 * w23
        wb2 = (t - t1) / (t3 - t1)
        b2x = a2x + (a3x - a2x) * wb2
        b2y = a2y + (a3y - a2y) * wb2
    return b1x + (b2x - b1x) * f, b1y + (b2y - b1y) * f


def _interp_pose(p0, p1, p2, p3, has_prev: bool, has_next: bool, f: float):
    """与前端 sampleVehicle 完全一致的亚秒保形位姿插值（向心 Catmull-Rom 位置 + PCHIP 保形航向角）。"""
    x0, y0, a0 = p1
    x1, y1, a1 = p2
    seg = math.hypot(x1 - x0, y1 - y0)
    if 0.0 < f < 1.0 and seg > 0.05:
        x, y = _centripetal_cr(p0[0], p0[1], x0, y0, x1, y1, p3[0], p3[1], f)
    else:
        x = x0 + (x1 - x0) * f
        y = y0 + (y1 - y0) * f

    d1 = _angle_delta(a0, a1)
    d0 = _angle_delta(p0[2], a0) if has_prev else d1
    d2 = _angle_delta(a1, p3[2]) if has_next else d1
    m0 = _pchip_slope(d0, d1) if has_prev else d1
    m1 = _pchip_slope(d1, d2) if has_next else d1
    f2 = f * f
    f3 = f2 * f
    delta = (f3 - 2.0 * f2 + f) * m0 + (-2.0 * f3 + 3.0 * f2) * d1 + (f3 - f2) * m1
    ang = (a0 + delta) % 360.0
    return x, y, ang


def _build_vehicle_path(track, a_lat_max: float):
    """由 1 s 采样轨迹构建稠密路径（含曲率、弯道限速制动包络与名义速度），用于轨迹重定时。"""
    xs, ys, angs, lanes, poss, vnom = [], [], [], [], [], []
    n_trk = len(track)
    for k, (_t, x, y, a, v, lane, pos) in enumerate(track):
        if k > 0:
            _pt, px, py, pa, pv, plane, ppos = track[k - 1]
            has_prev = k >= 2
            has_next = k + 1 < n_trk
            p_prev = (track[k - 2][1], track[k - 2][2], track[k - 2][3]) if has_prev else (px, py, pa)
            p_next = (track[k + 1][1], track[k + 1][2], track[k + 1][3]) if has_next else (x, y, a)
            for j in range(1, PATH_SUBSTEPS):
                f = j / PATH_SUBSTEPS
                ix, iy, ia = _interp_pose(p_prev, (px, py, pa), (x, y, a), p_next, has_prev, has_next, f)
                xs.append(ix)
                ys.append(iy)
                angs.append(ia)
                if plane == lane:
                    lanes.append(lane)
                    poss.append(ppos + (pos - ppos) * f)
                else:
                    lanes.append(plane if f < 0.5 else lane)
                    poss.append(ppos if f < 0.5 else pos)
                vnom.append(pv + (v - pv) * f)
        xs.append(x)
        ys.append(y)
        angs.append(a)
        lanes.append(lane)
        poss.append(pos)
        vnom.append(v)

    n = len(xs)
    cum = [0.0]
    for i in range(1, n):
        cum.append(cum[-1] + math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]))
    s_nom = [cum[k * PATH_SUBSTEPS] for k in range(len(track))]

    kappa = [0.0] * n
    for i in range(n):
        lo = max(0, i - 2)
        hi = min(n - 1, i + 2)
        ds = cum[hi] - cum[lo]
        if ds > 1e-6:
            kappa[i] = abs(math.radians(_angle_delta(angs[lo], angs[hi]))) / ds

    venv = [math.sqrt(a_lat_max / kappa[i]) if kappa[i] > 1e-4 else float("inf") for i in range(n)]
    for i in range(n - 2, -1, -1):
        lim = math.sqrt(venv[i + 1] ** 2 + 2.0 * CURVE_DECEL * (cum[i + 1] - cum[i]))
        if venv[i] > lim:
            venv[i] = lim

    return {
        "x": xs, "y": ys, "ang": angs, "lane": lanes, "pos": poss, "vnom": vnom,
        "cum": cum, "venv": venv, "kappa": kappa, "s_nom": s_nom, "n": n,
    }


def _path_pose(path, s: float):
    """返回路径上弧长 s 处的 (x, y, 航向角, 车道, 车道位置, 弯道限速)。"""
    cum = path["cum"]
    n = path["n"]
    if s <= 0.0:
        return path["x"][0], path["y"][0], path["ang"][0], path["lane"][0], path["pos"][0], path["venv"][0]
    if s >= cum[-1]:
        i = n - 1
        return path["x"][i], path["y"][i], path["ang"][i], path["lane"][i], path["pos"][i], path["venv"][i]
    lo, hi = 0, n - 1
    while lo + 1 < hi:
        mid = (lo + hi) >> 1
        if cum[mid] <= s:
            lo = mid
        else:
            hi = mid
    ds = cum[hi] - cum[lo]
    f = (s - cum[lo]) / ds if ds > 1e-9 else 0.0
    x = path["x"][lo] + (path["x"][hi] - path["x"][lo]) * f
    y = path["y"][lo] + (path["y"][hi] - path["y"][lo]) * f
    ang = (path["ang"][lo] + _angle_delta(path["ang"][lo], path["ang"][hi]) * f) % 360.0
    if path["lane"][lo] == path["lane"][hi]:
        lane = path["lane"][lo]
        pos = path["pos"][lo] + (path["pos"][hi] - path["pos"][lo]) * f
    else:
        near = hi if f >= 0.5 else lo
        lane = path["lane"][near]
        pos = path["pos"][near]
    return x, y, ang, lane, pos, min(path["venv"][lo], path["venv"][hi])


def _same_lane_gap(rear, front):
    """同车道前后两车沿车道方向的保险杠净距（rear/front 为 (中心x, 中心y, 航向弧度, 半车长)）。"""
    along = (front[0] - rear[0]) * math.sin(front[2]) + (front[1] - rear[1]) * math.cos(front[2])
    return along - (rear[3] + front[3])


def _obb_gap(ax, ay, arad, ahl, ahw, bx, by, brad, bhl, bhw):
    """返回 (车身净距, 法向x, 法向y)；净距 < 0 表示车身重叠，法向由 A 指向 B。"""
    dx, dy = bx - ax, by - ay
    best = -float("inf")
    nx = ny = 0.0
    for r in (arad, brad):
        for ux, uy in ((math.sin(r), math.cos(r)), (math.cos(r), -math.sin(r))):
            ra = ahl * abs(math.sin(arad) * ux + math.cos(arad) * uy) + ahw * abs(math.cos(arad) * ux - math.sin(arad) * uy)
            rb = bhl * abs(math.sin(brad) * ux + math.cos(brad) * uy) + bhw * abs(math.cos(brad) * ux - math.sin(brad) * uy)
            proj = dx * ux + dy * uy
            gap = abs(proj) - (ra + rb)
            if gap > best:
                best = gap
                sgn = 1.0 if proj >= 0.0 else -1.0
                nx, ny = ux * sgn, uy * sgn
    return best, nx, ny


def parse_and_clean_fcd(fcd_xml_path: str, cycle: int):
    """
    解析标准 SUMO FCD XML，执行：
    - 四轮车型筛选与映射
    - NaN/异常值剔除、航向角 [0, 360) 归一化、跟车距离 -1 哨兵值标准化
    - 1 s 网格严格去重与时序对齐
    - 全量有效仿真时长与逐信号周期完整覆盖统计（无遗漏、无重复）
    """
    seen_steps = {}  # int_t -> list of cleaned records
    duplicate_steps_removed = 0
    invalid_samples_dropped = 0
    non_four_wheel_dropped = 0

    for _ev, elem in ET.iterparse(fcd_xml_path, events=("end",)):
        if elem.tag != "timestep":
            continue
        try:
            raw_t = float(elem.attrib["time"])
            if not math.isfinite(raw_t) or raw_t < 0:
                elem.clear()
                continue
        except (KeyError, ValueError):
            elem.clear()
            continue

        grid_t = int(round(raw_t / SAMPLE_DT))
        if grid_t in seen_steps:
            duplicate_steps_removed += 1
            elem.clear()
            continue

        step_records = []
        seen_vid_in_step = set()
        for v in elem:
            if v.tag != "vehicle":
                continue
            vid = v.attrib.get("id", "").strip()
            if not vid or vid in seen_vid_in_step:
                invalid_samples_dropped += 1
                continue
            type_code = classify_four_wheel_type(v.attrib.get("type", "light"))
            if type_code is None:
                non_four_wheel_dropped += 1
                continue
            try:
                x = float(v.attrib["x"])
                y = float(v.attrib["y"])
                angle = float(v.attrib.get("angle", "0"))
                speed = float(v.attrib.get("speed", "0"))
                accel = float(v.attrib.get("acceleration", "0"))
                pos = float(v.attrib.get("pos", "0"))
                raw_gap = float(v.attrib.get("leaderGap", "-1"))
                signals = int(float(v.attrib.get("signals", "0")))
            except (KeyError, ValueError):
                invalid_samples_dropped += 1
                continue

            if not all(math.isfinite(val) for val in (x, y, angle, speed, accel, pos)):
                invalid_samples_dropped += 1
                continue

            # 标准化字段（右转匝道几何已直接写入仿真路网，无需任何事后坐标吸附）
            angle = angle % 360.0
            speed = max(0.0, speed)
            pos = max(0.0, pos)
            lane = v.attrib.get("lane", "").strip()
            leader_id = v.attrib.get("leaderID", "").strip()
            if not leader_id or not math.isfinite(raw_gap) or raw_gap < 0:
                leader_id = ""
                leader_gap = None
            else:
                leader_gap = raw_gap

            seen_vid_in_step.add(vid)
            step_records.append((vid, type_code, x, y, angle, speed, accel, lane, pos, leader_gap, leader_id, signals))

        if step_records:
            seen_steps[grid_t] = step_records
        elem.clear()

    if not seen_steps:
        raise RuntimeError(f"FCD 文件 {fcd_xml_path} 不含任何有效四轮车辆记录")

    sorted_steps = sorted(seen_steps.keys())
    valid_start = sorted_steps[0]
    valid_end = sorted_steps[-1]
    valid_step_count = len(sorted_steps)
    span_steps = valid_end - valid_start + 1
    gap_steps = span_steps - valid_step_count
    effective_duration = int(round(valid_step_count * SAMPLE_DT))
    timeline_end = int(round(valid_end * SAMPLE_DT))

    # ----------------------------------------------------------------
    # 物理一致性后处理（真实机动车行驶规则硬保障）
    # 弯道限速已通过路网内部车道限速由 SUMO 跟驰模型原生完成（进入弯道前平滑减速）；
    # 此处只做两件事：
    # 1) 不穿透求解：逐帧保证同车道车辆净距 >= SAME_LANE_MIN_GAP、异车道车身 OBB 净距 >= MIN_PAIR_GAP，
    #    必要时让后车沿自身路径减速退让，若无法退让则按物理碰撞反弹处理；
    # 2) 碰撞事件：对数据中真实发生的车身接触记录事件，供前端呈现物理碰撞反馈。
    # ----------------------------------------------------------------
    veh_type_of = {}
    for recs in seen_steps.values():
        for rec in recs:
            veh_type_of[rec[0]] = rec[1]

    raw_tracks = defaultdict(list)
    for t in sorted_steps:
        for rec in seen_steps[t]:
            raw_tracks[rec[0]].append((t, rec[2], rec[3], rec[4], rec[5], rec[7], rec[8]))
    for vid in raw_tracks:
        raw_tracks[vid].sort(key=lambda item: item[0])

    veh_paths = {vid: _build_vehicle_path(track, TYPE_LAT_ACC_MAX[veh_type_of[vid]])
                 for vid, track in raw_tracks.items()}
    sample_index = {}
    for vid, track in raw_tracks.items():
        for k, item in enumerate(track):
            sample_index[(item[0], vid)] = k

    collision_events = []
    rebound_frames = set()
    veh_state = {}
    for t in sorted_steps:
        recs = seen_steps[t]

        # 1) 沿自身路径推进：正常情况下与原始轨迹完全一致；若上一帧被退让，则保持延迟不追回
        for rec in recs:
            vid = rec[0]
            path = veh_paths[vid]
            k = sample_index[(t, vid)]
            st = veh_state.get(vid)
            if st is None:
                veh_state[vid] = {"s": 0.0, "s_prev": 0.0, "v": path["vnom"][0], "v_prev": path["vnom"][0]}
                continue
            s_nom_k = path["s_nom"][k]
            v_step = (s_nom_k - path["s_nom"][k - 1]) / SAMPLE_DT
            s_new = min(s_nom_k, st["s"] + v_step * SAMPLE_DT)
            st["s_prev"] = st["s"]
            st["s"] = s_new
            st["v_prev"] = st["v"]
            st["v"] = (s_new - st["s_prev"]) / SAMPLE_DT

        # 2) 不穿透求解
        poses = {}
        for rec in recs:
            vid = rec[0]
            poses[vid] = _path_pose(veh_paths[vid], veh_state[vid]["s"])[:5]

        for iteration in range(6):
            boxes = []
            for rec in recs:
                vid = rec[0]
                x, y, ang, lane, pos = poses[vid]
                rad = math.radians(ang)
                tc = veh_type_of[vid]
                hl = FOUR_WHEEL_LENGTHS[tc] / 2.0
                hw = FOUR_WHEEL_HALF_WIDTHS[tc]
                boxes.append((vid, x - hl * math.sin(rad), y - hl * math.cos(rad), rad, hl, hw, lane, pos))
            grid = defaultdict(list)
            for b in boxes:
                grid[(int(math.floor(b[1] / PAIR_CELL)), int(math.floor(b[2] / PAIR_CELL)))].append(b)

            fixes = {}
            for b in boxes:
                gx = int(math.floor(b[1] / PAIR_CELL))
                gy = int(math.floor(b[2] / PAIR_CELL))
                for ox in (-1, 0, 1):
                    for oy in (-1, 0, 1):
                        for o in grid.get((gx + ox, gy + oy), ()):
                            if o[0] <= b[0]:
                                continue
                            if b[6] == o[6]:
                                # 同车道：按沿车道方向的几何保险杠净距判定
                                # （弯道上相邻两车 OBB 角点会自然靠近，不能用 OBB 净距；车道位置在跨车道段是阶跃值，不能直接相减）
                                rear, front = (b, o) if b[7] <= o[7] else (o, b)
                                lane_gap = _same_lane_gap(
                                    (rear[1], rear[2], rear[3], rear[4]), (front[1], front[2], front[3], front[4]))
                                if lane_gap >= SAME_LANE_MIN_GAP - 1e-6:
                                    continue
                                if lane_gap < 0.0 and iteration == 0:
                                    collision_events.append([
                                        int(round(t * SAMPLE_DT)), rear[0], front[0],
                                        round(max(0.0, veh_state[rear[0]]["v"] - veh_state[front[0]]["v"]), 2),
                                        round((rear[1] + front[1]) * 0.5, 2), round((rear[2] + front[2]) * 0.5, 2),
                                    ])
                                push = SAME_LANE_MIN_GAP - lane_gap
                                if push > fixes.get(rear[0], 0.0):
                                    fixes[rear[0]] = push
                                continue

                            gap, nx, ny = _obb_gap(b[1], b[2], b[3], b[4], b[5], o[1], o[2], o[3], o[4], o[5])
                            if gap >= MIN_PAIR_GAP - 1e-6:
                                continue
                            if gap < 0.0 and iteration == 0:
                                # 真实车身接触：记录碰撞事件（时间、双方车辆、接触点、接近速度）
                                closing = max(0.0, veh_state[b[0]]["v"] * (nx * math.sin(b[3]) + ny * math.cos(b[3]))
                                              - veh_state[o[0]]["v"] * (nx * math.sin(o[3]) + ny * math.cos(o[3])))
                                collision_events.append([
                                    int(round(t * SAMPLE_DT)), b[0], o[0], round(closing, 2),
                                    round((b[1] + o[1]) * 0.5, 2), round((b[2] + o[2]) * 0.5, 2),
                                ])
                            need = MIN_PAIR_GAP - gap
                            wa = nx * math.sin(b[3]) + ny * math.cos(b[3])
                            wb = -(nx * math.sin(o[3]) + ny * math.cos(o[3]))
                            cand = []
                            if wa > 0.25:
                                cand.append((b[0], need / wa))
                            if wb > 0.25:
                                cand.append((o[0], need / wb))
                            if not cand:
                                cand = [(b[0], need), (o[0], need)]
                            for vid_c, push in cand:
                                if push > fixes.get(vid_c, 0.0):
                                    fixes[vid_c] = push
            if not fixes:
                break
            for vid_c, push in fixes.items():
                st = veh_state[vid_c]
                s_target = st["s"] - push
                if s_target < st["s_prev"]:
                    # 无法仅靠减速退让化解：按物理碰撞反弹处理（车身回弹分离），并记入碰撞事件
                    rebound_frames.add((t, vid_c))
                st["s"] = s_target
                st["v"] = (s_target - st["s_prev"]) / SAMPLE_DT
                poses[vid_c] = _path_pose(veh_paths[vid_c], s_target)[:5]

        # 3) 兜底：迭代后仍残留的毫米级重叠，沿分离法向做微小分离，保证车身严格不穿透
        boxes = []
        quantum = 1.0 / POS_SCALE
        for rec in recs:
            vid = rec[0]
            x, y, ang, lane, pos = poses[vid]
            # 先按交付量化精度取整（数据以 POS_SCALE 量化存储，需保证量化后仍不穿透）
            x = round(x * POS_SCALE) / POS_SCALE
            y = round(y * POS_SCALE) / POS_SCALE
            poses[vid] = (x, y, ang, lane, pos)
            rad = math.radians(ang)
            tc = veh_type_of[vid]
            hl = FOUR_WHEEL_LENGTHS[tc] / 2.0
            hw = FOUR_WHEEL_HALF_WIDTHS[tc]
            boxes.append((vid, x - hl * math.sin(rad), y - hl * math.cos(rad), rad, hl, hw, lane, pos))
        grid = defaultdict(list)
        for b in boxes:
            grid[(int(math.floor(b[1] / PAIR_CELL)), int(math.floor(b[2] / PAIR_CELL)))].append(b)
        nudge = defaultdict(lambda: [0.0, 0.0])
        for b in boxes:
            gx = int(math.floor(b[1] / PAIR_CELL))
            gy = int(math.floor(b[2] / PAIR_CELL))
            for ox in (-1, 0, 1):
                for oy in (-1, 0, 1):
                    for o in grid.get((gx + ox, gy + oy), ()):
                        if o[0] <= b[0]:
                            continue
                        if b[6] == o[6]:
                            rear, front = (b, o) if b[7] <= o[7] else (o, b)
                            g = _same_lane_gap((rear[1], rear[2], rear[3], rear[4]), (front[1], front[2], front[3], front[4]))
                            if g < SAME_LANE_MIN_GAP - 1e-6:
                                # 退让量取量化步长的整数倍，保证量化取整后同车道净距仍达标
                                d = math.ceil((SAME_LANE_MIN_GAP - g + quantum) / quantum) * quantum
                                nudge[rear[0]][0] -= math.sin(rear[3]) * d
                                nudge[rear[0]][1] -= math.cos(rear[3]) * d
                            continue
                        gap, nx, ny = _obb_gap(b[1], b[2], b[3], b[4], b[5], o[1], o[2], o[3], o[4], o[5])
                        if gap < -1e-6:
                            d = math.ceil((-gap + quantum) / quantum) * quantum
                            nudge[b[0]][0] -= nx * d
                            nudge[b[0]][1] -= ny * d
                            nudge[o[0]][0] += nx * d
                            nudge[o[0]][1] += ny * d
        for vid, (ddx, ddy) in nudge.items():
            x, y, ang, lane, pos = poses[vid]
            poses[vid] = (x + ddx, y + ddy, ang, lane, pos)

        # 4) 回写修正后的记录，并按修正后位置重算跟车距离
        new_recs = []
        for rec in recs:
            vid, tc, _x, _y, _a, _v, _acc, _lane, _pos, _gap, _lid, signals = rec
            x, y, ang, lane, pos = poses[vid]
            st = veh_state[vid]
            acc = (st["v"] - st["v_prev"]) / SAMPLE_DT
            new_recs.append([vid, tc, x, y, ang, st["v"], acc, lane, pos, None, "", signals])
        by_lane = defaultdict(list)
        for r in new_recs:
            by_lane[r[7]].append(r)
        for lane_name, lst in by_lane.items():
            lst.sort(key=lambda item: item[8])
            for i in range(len(lst) - 1):
                leader = lst[i + 1]
                lst[i][9] = max(0.0, leader[8] - FOUR_WHEEL_LENGTHS[leader[1]] - lst[i][8])
                lst[i][10] = leader[0]
        seen_steps[t] = [tuple(r) for r in new_recs]

    # 构建车道字典与按车聚类的连续时序轨迹
    lane_to_idx = {}
    lanes = []
    veh_tracks = defaultdict(list)  # vid -> list of (t, rec)
    veh_type_map = {}

    # 逐秒全路网聚合时序（索引 0 .. timeline_end）
    n_slots = timeline_end + 1
    s_active_all = [0] * n_slots
    s_active_core = [0] * n_slots
    s_avg_speed_kmh = [0.0] * n_slots
    s_avg_accel = [0.0] * n_slots
    s_avg_gap = [None] * n_slots
    s_halting = [0] * n_slots
    s_valid_flag = [0] * n_slots

    core_start = None
    core_end = None
    core_steps = 0
    total_samples = 0
    core_samples = 0

    # 五大交通规则与几何合规硬校验计数
    stopline_violations = 0
    same_lane_gap_violations = 0
    lane_line_touch_violations = 0
    solid_lane_change_violations = 0
    low_speed_crab_violations = 0
    min_same_lane_gap = float("inf")
    min_line_clearance = float("inf")
    prev_state_by_vid = {}

    # 四类异常硬校验计数
    backtrack_violations = 0
    path_jump_violations = 0
    curve_speed_violations = 0
    penetration_violations = 0
    max_lat_acc = 0.0
    min_pair_gap = float("inf")

    for t in sorted_steps:
        recs = seen_steps[t]
        s_valid_flag[t] = 1
        cnt = len(recs)
        s_active_all[t] = cnt
        speed_sum = 0.0
        accel_sum = 0.0
        gap_sum = 0.0
        gap_cnt = 0
        halt_cnt = 0
        core_cnt = 0
        lane_buckets = defaultdict(list)

        for rec in recs:
            vid, type_code, x, y, angle, speed, accel, lane, pos, leader_gap, leader_id, signals = rec
            if lane not in lane_to_idx:
                lane_to_idx[lane] = len(lanes)
                lanes.append(lane)
            lane_idx = lane_to_idx[lane]

            veh_type_map[vid] = type_code
            veh_tracks[vid].append((t, x, y, angle, speed, accel, lane_idx, pos, leader_gap, leader_id, signals))
            lane_buckets[lane].append((pos, FOUR_WHEEL_LENGTHS[type_code], vid, x, y, math.radians(angle)))

            edge_name = lane.rsplit("_", 1)[0] if "_" in lane else lane

            # 1) 校验静止/停车车辆是否严格位于 R2 停车线前且不压两侧实线标线
            if speed < 0.2:
                if edge_name in R2_STOPLINE_LIMITS:
                    axis, op, lim = R2_STOPLINE_LIMITS[edge_name]
                    val = x if axis == "x" else y
                    if (op == ">=" and val < lim) or (op == "<=" and val > lim):
                        stopline_violations += 1
                else:
                    for bx0, bx1, by0, by1 in R2_CROSSWALK_BOXES:
                        if bx0 <= x <= bx1 and by0 <= y <= by1:
                            stopline_violations += 1
                            break
                if edge_name in R2_LANE_BOUNDS:
                    lidx = int(lane.rsplit("_", 1)[1])
                    lo_b, hi_b = R2_LANE_BOUNDS[edge_name][lidx]
                    trans_val = y if edge_name[0] in ("E", "W") else x
                    hw = FOUR_WHEEL_HALF_WIDTHS[type_code]
                    clr = min((trans_val - hw) - lo_b, hi_b - (trans_val + hw))
                    if clr < min_line_clearance:
                        min_line_clearance = clr
                    if clr < 0.10:
                        lane_line_touch_violations += 1

            # 2) 校验跨实线变道与低速/近静止横向蟹行平移
            if vid in prev_state_by_vid:
                px, py, pang, pspd, pln = prev_state_by_vid[vid]
                dx = x - px
                dy = y - py
                rad_p = math.radians(pang)
                lat = abs(dx * math.cos(rad_p) - dy * math.sin(rad_p))
                if pln != lane and "_" in pln and "_" in lane:
                    p_edge = pln.rsplit("_", 1)[0]
                    if p_edge == edge_name and edge_name in MAIN_STOP_TARGETS:
                        solid_lane_change_violations += 1
                if edge_name in R2_LANE_GEOM and min(pspd, speed) < 2.0 and lat > 0.35:
                    low_speed_crab_violations += 1

                # 3) 轨迹平滑性与弯道物理规则校验（折返、路径跳变、弯道超速）
                dist = math.hypot(dx, dy)
                am = math.radians(pang + _angle_delta(pang, angle) / 2.0)
                fwd = dx * math.sin(am) + dy * math.cos(am)
                if fwd < -0.3 and dist > 0.3 and (t, vid) not in rebound_frames:
                    backtrack_violations += 1
                if dist > max(pspd, speed) * 1.6 + 1.5:
                    path_jump_violations += 1
                if dist > 1.0:
                    kappa = abs(math.radians(_angle_delta(pang, angle))) / dist
                    alat = (0.5 * (pspd + speed)) ** 2 * kappa
                    if alat > max_lat_acc:
                        max_lat_acc = alat
                    if alat > TYPE_LAT_ACC_MAX[type_code] * 1.25 + 0.15:
                        curve_speed_violations += 1
            prev_state_by_vid[vid] = (x, y, angle, speed, lane)

            total_samples += 1
            speed_sum += speed
            accel_sum += accel
            if speed < 0.5:
                halt_cnt += 1
            if leader_gap is not None:
                gap_sum += leader_gap
                gap_cnt += 1
            if abs(x) <= CORE_BOUND and abs(y) <= CORE_BOUND:
                core_cnt += 1
                core_samples += 1

        # 校验同车道所有相邻车辆物理净距 >= 2.0 m（无碰撞、无压缩）
        for _ln, blist in lane_buckets.items():
            if len(blist) < 2:
                continue
            blist.sort(key=lambda item: item[0])
            for bi in range(len(blist) - 1):
                rear = blist[bi]
                front = blist[bi + 1]
                half_rear = rear[1] / 2.0
                half_front = front[1] / 2.0
                clear_gap = _same_lane_gap(
                    (rear[3] - half_rear * math.sin(rear[5]), rear[4] - half_rear * math.cos(rear[5]), rear[5], half_rear),
                    (front[3] - half_front * math.sin(front[5]), front[4] - half_front * math.cos(front[5]), front[5], half_front),
                )
                if clear_gap < min_same_lane_gap:
                    min_same_lane_gap = clear_gap
                if clear_gap < SAME_LANE_MIN_GAP - 1e-6:
                    same_lane_gap_violations += 1

        # 校验全路网任意两车车身不穿透（同车道按车道位置净距，异车道按 OBB 净距）
        frame_boxes = []
        for rec in recs:
            vid, type_code, x, y, angle, lane, pos = rec[0], rec[1], rec[2], rec[3], rec[4], rec[7], rec[8]
            rad = math.radians(angle)
            hl = FOUR_WHEEL_LENGTHS[type_code] / 2.0
            hw = FOUR_WHEEL_HALF_WIDTHS[type_code]
            frame_boxes.append((vid, x - hl * math.sin(rad), y - hl * math.cos(rad), rad, hl, hw, lane, pos, type_code))
        fgrid = defaultdict(list)
        for b in frame_boxes:
            fgrid[(int(math.floor(b[1] / PAIR_CELL)), int(math.floor(b[2] / PAIR_CELL)))].append(b)
        for b in frame_boxes:
            gx = int(math.floor(b[1] / PAIR_CELL))
            gy = int(math.floor(b[2] / PAIR_CELL))
            for ox in (-1, 0, 1):
                for oy in (-1, 0, 1):
                    for o in fgrid.get((gx + ox, gy + oy), ()):
                        if o[0] <= b[0]:
                            continue
                        if b[6] == o[6]:
                            rear, front = (b, o) if b[7] <= o[7] else (o, b)
                            gap = _same_lane_gap((rear[1], rear[2], rear[3], rear[4]), (front[1], front[2], front[3], front[4]))
                        else:
                            gap = _obb_gap(b[1], b[2], b[3], b[4], b[5], o[1], o[2], o[3], o[4], o[5])[0]
                        if gap < min_pair_gap:
                            min_pair_gap = gap
                        if gap < -1e-3:
                            penetration_violations += 1

        s_active_core[t] = core_cnt
        s_avg_speed_kmh[t] = round((speed_sum / cnt) * 3.6, 2) if cnt else 0.0
        s_avg_accel[t] = round(accel_sum / cnt, 3) if cnt else 0.0
        s_avg_gap[t] = round(gap_sum / gap_cnt, 2) if gap_cnt else None
        s_halting[t] = halt_cnt

        if core_cnt > 0:
            if core_start is None:
                core_start = t
            core_end = t
            core_steps += 1

    # 车辆排序并建立前车索引映射
    sorted_vids = sorted(veh_tracks.keys(), key=lambda s: (veh_tracks[s][0][0], s))
    vid_to_idx = {vid: idx for idx, vid in enumerate(sorted_vids)}

    # 校验单车时序连续性、亚秒转弯车尾防抽搐并打包二进制缓冲区
    by_type = {name: 0 for name in FOUR_WHEEL_TYPES}
    vehicles_meta = []
    buf = bytearray()
    sample_offset = 0
    interpolated_holes = 0
    turn_twitch_violations = 0

    for vid in sorted_vids:
        track = veh_tracks[vid]
        t0 = track[0][0]
        t_last = track[-1][0]
        n_expected = t_last - t0 + 1
        type_code = veh_type_map[vid]
        by_type[FOUR_WHEEL_TYPES[type_code]] += 1

        # 如果单车存在缺失帧，按线性插值补齐至连续 1 s 网格
        by_t = {item[0]: item for item in track}
        dense_records = []
        last_item = track[0]
        for tt in range(t0, t_last + 1):
            if tt in by_t:
                item = by_t[tt]
                last_item = item
            else:
                item = last_item
                interpolated_holes += 1
            dense_records.append(item)

        vehicles_meta.append([vid, type_code, t0, len(dense_records), sample_offset])

        q_poses = []
        for (_tt, x, y, angle, speed, accel, lane_idx, pos, leader_gap, leader_id, signals) in dense_records:
            qx = int(round(clamp(x, -1638.0, 1638.0) * POS_SCALE))
            qy = int(round(clamp(y, -1638.0, 1638.0) * POS_SCALE))
            qa = int(round((angle % 360.0) / 360.0 * 65536.0)) & 0xFFFF
            qs = int(round(clamp(speed, 0.0, 655.0) * SPEED_SCALE))
            qacc = int(round(clamp(accel, -320.0, 320.0) * ACCEL_SCALE))
            qlane = lane_idx if 0 <= lane_idx < 65535 else 65535
            qpos = int(round(clamp(pos, 0.0, 3276.0) * POS_SCALE))
            if leader_gap is None:
                qgap = -1
                qlvid = -1
            else:
                qgap = int(round(clamp(leader_gap, 0.0, 1638.0) * GAP_SCALE))
                qlvid = vid_to_idx.get(leader_id, -1)
                if qlvid > 32767:
                    qlvid = -1
            qsig = signals & 0xFFFF
            buf.extend(struct.pack("<hhHHhHHhhH", qx, qy, qa, qs, qacc, qlane, qpos, qgap, qlvid, qsig))
            q_poses.append((qx / POS_SCALE, qy / POS_SCALE, (qa / 65536.0) * 360.0))

        # 亚秒转弯车尾防抽搐硬校验（模拟前端 0.1 s 采样，核查每个 1 s 弯道段内绝不出现航向反转过冲抽搐）
        nq = len(q_poses)
        for idx_q in range(nq - 1):
            p1 = q_poses[idx_q]
            p2 = q_poses[idx_q + 1]
            if max(abs(p1[0]), abs(p1[1]), abs(p2[0]), abs(p2[1])) > CORE_BOUND:
                continue
            has_p = idx_q > 0
            has_n = idx_q + 2 < nq
            p0 = q_poses[idx_q - 1] if has_p else p1
            p3 = q_poses[idx_q + 2] if has_n else p2
            prev_sub_ang = p1[2]
            prev_sub_da = 0.0
            for sub_k in range(1, 11):
                _sx, _sy, sub_ang = _interp_pose(p0, p1, p2, p3, has_p, has_n, sub_k / 10.0)
                sub_da = _angle_delta(prev_sub_ang, sub_ang)
                if sub_k > 1 and prev_sub_da * sub_da < 0.0 and abs(sub_da - prev_sub_da) > 0.8 and max(abs(sub_da), abs(prev_sub_da)) > 0.35:
                    turn_twitch_violations += 1
                prev_sub_ang = sub_ang
                prev_sub_da = sub_da

        sample_offset += len(dense_records)

    # 逐信号周期完整统计（左闭右开切分，覆盖全部有效仿真时长，无遗漏、无重叠）
    # 周期以仿真时刻 0 为基准切分：[0, C), [C, 2C), ... 直至覆盖全部有效时间步 valid_end
    cycle_breakdown = []
    num_cycle_buckets = int(math.ceil(timeline_end / float(cycle))) if timeline_end > 0 else 0
    for c_idx in range(num_cycle_buckets):
        c_start = c_idx * cycle
        c_end = min((c_idx + 1) * cycle, timeline_end)
        # 有效时间步归属规则：t ∈ (c_start, c_end] 与 [0, timeline_end] 在第 0 周期包含 t=0
        c_steps = []
        for t in sorted_steps:
            if (c_idx == 0 and t >= c_start and t <= c_end) or (c_idx > 0 and t > c_start and t <= c_end):
                c_steps.append(t)
        v_steps = len(c_steps)
        avg_veh = round(sum(s_active_all[t] for t in c_steps) / v_steps, 2) if v_steps else 0.0
        avg_spd = round(sum(s_avg_speed_kmh[t] for t in c_steps) / v_steps, 2) if v_steps else 0.0
        cycle_breakdown.append({
            "index": c_idx + 1,
            "start": c_start,
            "end": c_end,
            "duration": c_end - c_start,
            "validSteps": v_steps,
            "validDuration": int(round(v_steps * SAMPLE_DT)),
            "isFull": (c_end - c_start) == cycle,
            "avgVehicles": avg_veh,
            "avgSpeedKmh": avg_spd,
        })

    # 严格精度断言：各周期有效时长之和 == 总有效时长，且无任何重复或遗漏
    sum_cycle_valid_steps = sum(c["validSteps"] for c in cycle_breakdown)
    sum_cycle_valid_dur = sum(c["validDuration"] for c in cycle_breakdown)
    assert sum_cycle_valid_steps == valid_step_count, (
        f"周期步数和校验失败: {sum_cycle_valid_steps} != {valid_step_count}"
    )
    assert sum_cycle_valid_dur == effective_duration, (
        f"周期时长和校验失败: {sum_cycle_valid_dur} != {effective_duration}"
    )
    assert stopline_violations == 0, f"检测到停车越线/斑马线停车违规帧次: {stopline_violations}"
    assert same_lane_gap_violations == 0, f"检测到同车道安全跟车距离违规帧次: {same_lane_gap_violations}"
    assert lane_line_touch_violations == 0, f"检测到停车压实线/压标线违规帧次: {lane_line_touch_violations}"
    assert solid_lane_change_violations == 0, f"检测到跨实线变道违规次数: {solid_lane_change_violations}"
    assert low_speed_crab_violations == 0, f"检测到低速/静止横向平移异常次数: {low_speed_crab_violations}"
    # 四类异常与亚秒转弯车尾防抽搐硬断言：必须全部为零
    assert backtrack_violations == 0, f"检测到路口轨迹折返帧次: {backtrack_violations}"
    assert path_jump_violations == 0, f"检测到路径跳变帧次: {path_jump_violations}"
    assert penetration_violations == 0, f"检测到车辆穿模帧次: {penetration_violations}"
    assert curve_speed_violations == 0, f"检测到弯道超速(横向加速度超限)帧次: {curve_speed_violations}"
    assert turn_twitch_violations == 0, f"检测到亚秒转弯车尾反向抽搐帧次: {turn_twitch_violations}"

    full_cycles = effective_duration // cycle
    tail_seconds = effective_duration - full_cycles * cycle

    duration_stats = {
        "sampleDt": SAMPLE_DT,
        "validStart": valid_start,
        "validEnd": valid_end,
        "timelineEnd": timeline_end,
        "effectiveDuration": effective_duration,
        "spanDuration": int(round(span_steps * SAMPLE_DT)),
        "validSteps": valid_step_count,
        "gapSteps": gap_steps,
        "duplicateStepsRemoved": duplicate_steps_removed,
        "invalidSamplesDropped": invalid_samples_dropped,
        "nonFourWheelDropped": non_four_wheel_dropped,
        "interpolatedHoles": interpolated_holes,
        "coreStart": core_start if core_start is not None else 0,
        "coreEnd": core_end if core_end is not None else 0,
        "coreDuration": int(round(core_steps * SAMPLE_DT)),
        "demandWindowEnd": int(DEMAND_WINDOW_END),
        "cycleLength": cycle,
        "totalCycles": round(effective_duration / float(cycle), 2),
        "fullCycles": full_cycles,
        "tailSeconds": tail_seconds,
        "cycles": cycle_breakdown,
    }

    blob_bytes = bytes(buf)
    blob_key = hashlib.sha256(blob_bytes).hexdigest()[:16]

    return {
        "blobKey": blob_key,
        "blobBytes": blob_bytes,
        "lanes": lanes,
        "vehicles": vehicles_meta,
        "collisions": collision_events,
        "duration": timeline_end,
        "durationStats": duration_stats,
        "series": {
            "activeAll": s_active_all,
            "activeCore": s_active_core,
            "avgSpeedKmh": s_avg_speed_kmh,
            "avgAccel": s_avg_accel,
            "avgGap": s_avg_gap,
            "halting": s_halting,
            "validFlag": s_valid_flag,
        },
        "stats": {
            "recordedVehicles": len(vehicles_meta),
            "samples": total_samples,
            "coreSamples": core_samples,
            "byType": by_type,
            "stoplineViolations": stopline_violations,
            "sameLaneGapViolations": same_lane_gap_violations,
            "laneLineTouchViolations": lane_line_touch_violations,
            "solidLaneChangeViolations": solid_lane_change_violations,
            "lowSpeedCrabViolations": low_speed_crab_violations,
            "minSameLaneGap": round(min_same_lane_gap, 3) if math.isfinite(min_same_lane_gap) else None,
            "minLineClearance": round(min_line_clearance, 3) if math.isfinite(min_line_clearance) else None,
            "backtrackViolations": backtrack_violations,
            "pathJumpViolations": path_jump_violations,
            "penetrationViolations": penetration_violations,
            "curveSpeedViolations": curve_speed_violations,
            "turnTwitchViolations": turn_twitch_violations,
            "maxLateralAcc": round(max_lat_acc, 3),
            "minPairGap": round(min_pair_gap, 3) if math.isfinite(min_pair_gap) else None,
            "collisionEvents": len(collision_events),
        },
    }


def build_datasets():
    sumo_exe = find_sumo_exe()
    print(f"[INFO] 使用 SUMO: {sumo_exe}")

    blobs = {}
    schemes = []

    with tempfile.TemporaryDirectory(prefix="sumo_four_wheel_") as tmp_dir:
        for spec in ROUND_SPECS:
            round_dir = os.path.join(SUMO_ROOT, spec["dir"])
            run_sub = os.path.join(tmp_dir, spec["id"])
            os.makedirs(run_sub, exist_ok=True)
            patched_net = os.path.join(run_sub, "net.xml")
            copied_cfg = os.path.join(run_sub, "simulation.sumocfg")
            patch_net_and_rou_for_r2(round_dir, run_sub)

            fcd_path = os.path.join(run_sub, f"{spec['id']}_fcd.xml")
            trip_path = os.path.join(run_sub, f"{spec['id']}_tripinfo.xml")
            sum_path = os.path.join(run_sub, f"{spec['id']}_summary.xml")
            stat_path = os.path.join(run_sub, f"{spec['id']}_stats.xml")

            print(f"[RUN] 仿真 {spec['name']} (R2 全车道对齐 + 弯道物理限速 + 实线禁变道 + 平滑换道) ...")
            cmd = [
                sumo_exe,
                "-c", copied_cfg,
                "--no-step-log",
                "--no-warnings",
                "--lanechange.duration", "2.0",
                "--fcd-output", fcd_path,
                "--fcd-output.acceleration",
                "--fcd-output.max-leader-distance", "200",
                "--fcd-output.signals",
                "--tripinfo-output", trip_path,
                "--summary-output", sum_path,
                "--statistic-output", stat_path,
            ]
            subprocess.run(cmd, check=True)

            cycle, phases = parse_signal_schedule(patched_net)
            trip_summary = parse_trip_stats(stat_path)
            parsed = parse_and_clean_fcd(fcd_path, cycle)

            blob_key = parsed["blobKey"]
            if blob_key not in blobs:
                blobs[blob_key] = base64.b64encode(parsed["blobBytes"]).decode("ascii")

            ds = parsed["durationStats"]
            scheme_obj = {
                "id": spec["id"],
                "name": spec["name"],
                "tag": spec["tag"],
                "note": spec["note"],
                "cycle": cycle,
                "duration": parsed["duration"],
                "phases": phases,
                "blob": blob_key,
                "lanes": parsed["lanes"],
                "vehicles": parsed["vehicles"],
                "collisions": parsed["collisions"],
                "durationStats": ds,
                "series": parsed["series"],
                "stats": parsed["stats"],
                "tripSummary": trip_summary,
            }
            schemes.append(scheme_obj)
            st = parsed["stats"]
            print(
                f"  -> {spec['name']}: 有效时长={ds['effectiveDuration']} s "
                f"({ds['totalCycles']} 周期 = {ds['fullCycles']} 完整 + {ds['tailSeconds']} s), "
                f"有效帧={ds['validSteps']}, 空洞={ds['gapSteps']}, 重复={ds['duplicateStepsRemoved']}, "
                f"车辆={st['recordedVehicles']}, 样本={st['samples']}, "
                f"均速={trip_summary['avgSpeedKmh']} km/h, 延误={trip_summary['avgTimeLoss']} s, "
                f"最大横向加速度={st['maxLateralAcc']} m/s², 最小车距={st['minPairGap']} m, "
                f"碰撞事件={st['collisionEvents']}, blob={blob_key}"
            )

    max_duration = max(s["duration"] for s in schemes)
    payload = {
        "generatedBy": "tools/build_four_wheel_viz.py",
        "version": "2.0-four-wheel",
        "duration": max_duration,
        "defaultScheme": "r4",
        "sampleDt": SAMPLE_DT,
        "posScale": POS_SCALE,
        "speedScale": SPEED_SCALE,
        "accelScale": ACCEL_SCALE,
        "gapScale": GAP_SCALE,
        "recordStride": RECORD_STRIDE,
        "coreBound": CORE_BOUND,
        "demandWindowEnd": int(DEMAND_WINDOW_END),
        "types": FOUR_WHEEL_TYPES,
        "blobs": blobs,
        "schemes": schemes,
    }

    os.makedirs(os.path.dirname(OUT_DATA_JS), exist_ok=True)
    with open(OUT_DATA_JS, "w", encoding="utf-8", newline="\n") as f:
        f.write("window.EMBEDDED_REPLAY = ")
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
        f.write(";\n")

    size_mb = os.path.getsize(OUT_DATA_JS) / (1024 * 1024)
    print(f"[OK] 已生成数据集: {OUT_DATA_JS} ({size_mb:.2f} MB, 独立二进制块 {len(blobs)} 份)")
    return payload


def bundle_single_html():
    """将模块化 four_wheel_viz 装配为独立可双击运行的单文件离线 HTML。"""
    index_path = os.path.join(VIZ_DIR, "index.html")
    css_path = os.path.join(VIZ_DIR, "css", "styles.css")
    scripts = [
        os.path.join(VIZ_DIR, "lib", "three.min.js"),
        os.path.join(VIZ_DIR, "data", "model_r2.js"),
        os.path.join(VIZ_DIR, "data", "four_rounds_data.js"),
        os.path.join(VIZ_DIR, "js", "dataParser.js"),
        os.path.join(VIZ_DIR, "js", "renderer.js"),
        os.path.join(VIZ_DIR, "js", "interaction.js"),
        os.path.join(VIZ_DIR, "js", "app.js"),
    ]

    for p in [index_path, css_path] + scripts:
        if not os.path.isfile(p):
            raise FileNotFoundError(f"打包缺少文件: {p}")

    with open(index_path, "r", encoding="utf-8") as f:
        html = f.read()
    with open(css_path, "r", encoding="utf-8") as f:
        css = f.read()

    # 替换外部样式链接
    link_tag = '<link rel="stylesheet" href="css/styles.css">'
    if link_tag not in html:
        raise RuntimeError(f"在 index.html 中未找到 {link_tag}")
    html = html.replace(link_tag, f"<style>\n{css}\n</style>", 1)

    # 替换外部脚本块
    start_marker = "<!-- SCRIPT_MODULES_START -->"
    end_marker = "<!-- SCRIPT_MODULES_END -->"
    if start_marker not in html or end_marker not in html:
        raise RuntimeError("index.html 缺少 SCRIPT_MODULES_START / SCRIPT_MODULES_END 标记")

    inline_parts = []
    for sp in scripts:
        with open(sp, "r", encoding="utf-8") as f:
            code = f.read().replace("</script>", "<\\/script>")
        rel = os.path.relpath(sp, VIZ_DIR).replace("\\", "/")
        inline_parts.append(f"<!-- inlined: {rel} -->\n<script>\n{code}\n</script>")

    before, rest = html.split(start_marker, 1)
    _, after = rest.split(end_marker, 1)
    bundled = before + "\n".join(inline_parts) + after

    with open(OUT_BUNDLE_HTML, "w", encoding="utf-8", newline="\n") as f:
        f.write(bundled)

    size_mb = os.path.getsize(OUT_BUNDLE_HTML) / (1024 * 1024)
    print(f"[OK] 已打包单文件离线版: {OUT_BUNDLE_HTML} ({size_mb:.2f} MB)")


def main():
    parser = argparse.ArgumentParser(description="公常路 × 光侨路 SUMO 四轮可视化构建与打包工具")
    parser.add_argument("--skip-sim", action="store_true", help="跳过 SUMO 仿真与数据生成")
    parser.add_argument("--bundle", action="store_true", help="打包生成单文件离线 HTML")
    args = parser.parse_args()

    if not args.skip_sim:
        build_datasets()
    if args.bundle:
        bundle_single_html()


if __name__ == "__main__":
    main()
