"""Parse FPGA place-and-route outputs into a die floorplan heatmap.

Supports:
- Lattice iCE40 IceStorm `.asc` + `icetime` timing reports
- Lattice ECP5 Project Trellis `.config` text bitstreams
- Gowin / generic `nextpnr` routed `.json` files
"""

from __future__ import annotations

import json
import re
from pathlib import Path

_TILE_HEADER_RE = re.compile(r"^\.(logic_tile|io_tile|ramb_tile|ramt_tile)\s+(\d+)\s+(\d+)\s*$")
_CRIT_LC_RE = re.compile(r"\blc40_(\d+)_(\d+)_(\d+)\b")
_CRIT_IO_RE = re.compile(r"\bio_(\d+)_(\d+)_(\d+)\b")

_ECP5_DEVICE_RE = re.compile(r"^\.device\s+(\S+)")
_ECP5_TILE_RE = re.compile(r"^\.tile\s+\S*?R(\d+)C(\d+):(\S+)")
_ECP5_LUT_INIT_RE = re.compile(r"^word:\s+(SLICE[A-D]\.K[01])\.INIT\s+([01]+)")
_ECP5_SLICE_REG_RE = re.compile(r"^enum:\s+(SLICE[A-D])\.REG([01])\.USED\s+1\b")
_ECP5_GRID_SIZES: dict[str, tuple[int, int]] = {
    "12F": (73, 51),
    "25F": (73, 51),
    "45F": (91, 72),
    "85F": (127, 96),
}
_NEXTPNR_XY_RE = re.compile(r"X(\d+)Y(\d+)")
_NEXTPNR_RC_RE = re.compile(r"R(\d+)C(\d+)")


def parse_asc_floorplan(asc_text: str, timing_report: str = "") -> dict | None:
    """Extract placed logic/IO/BRAM tile occupancy and critical-path tile coordinates."""
    if not asc_text:
        return None

    tiles: list[dict] = []
    max_x = 0
    max_y = 0
    current_kind: str | None = None
    current_x = 0
    current_y = 0
    current_rows: list[str] = []

    def _flush() -> None:
        nonlocal current_kind, current_rows
        if current_kind is None:
            return
        if current_kind == "logic_tile":
            lcs_used = 0
            route_bits = 0
            if len(current_rows) >= 16:
                for lc in range(8):
                    pair = current_rows[2 * lc][36:] + current_rows[2 * lc + 1][36:]
                    if "1" in pair:
                        lcs_used += 1
                route_bits = sum(row[:36].count("1") for row in current_rows[:16])
            tiles.append({
                "x": current_x,
                "y": current_y,
                "kind": "logic",
                "lcs": lcs_used,
                "routed": route_bits > 0,
                "active": lcs_used > 0 or route_bits > 0,
            })
        elif current_kind == "io_tile":
            ones = sum(row.count("1") for row in current_rows)
            tiles.append({
                "x": current_x,
                "y": current_y,
                "kind": "io",
                "lcs": 0,
                "routed": ones > 0,
                "active": ones > 0,
            })
        else:
            ones = sum(row.count("1") for row in current_rows)
            tiles.append({
                "x": current_x,
                "y": current_y,
                "kind": "ram",
                "lcs": 0,
                "routed": ones > 0,
                "active": ones > 0,
            })
        current_kind = None
        current_rows = []

    for raw in asc_text.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith("."):
            _flush()
            match = _TILE_HEADER_RE.match(line)
            if match:
                current_kind = match.group(1)
                current_x = int(match.group(2))
                current_y = int(match.group(3))
                if current_x > max_x:
                    max_x = current_x
                if current_y > max_y:
                    max_y = current_y
            continue
        if current_kind is not None and set(line) <= {"0", "1"}:
            current_rows.append(line)
    _flush()

    if not tiles:
        return None

    # Extract ordered unique (x, y) tile coordinates along icetime's critical path
    crit_path: list[list[int]] = []
    if timing_report:
        in_crit = False
        for line in timing_report.splitlines():
            stripped = line.strip()
            if stripped.startswith("Report for critical path:"):
                in_crit = True
                continue
            if stripped.startswith("Resolvable net names"):
                break
            if not in_crit:
                continue
            m = _CRIT_LC_RE.search(stripped) or _CRIT_IO_RE.search(stripped)
            if m:
                pt = [int(m.group(1)), int(m.group(2))]
                if not crit_path or crit_path[-1] != pt:
                    crit_path.append(pt)

    logic_tiles_used = sum(1 for t in tiles if t["kind"] == "logic" and t["lcs"] > 0)
    total_lcs = sum(t["lcs"] for t in tiles if t["kind"] == "logic")
    return {
        "cols": max_x + 1,
        "rows": max_y + 1,
        "tiles": tiles,
        "critical_path": crit_path,
        "summary": {
            "logic_tiles_used": logic_tiles_used,
            "total_lcs": total_lcs,
        },
    }


def _ecp5_tile_kind(tile_type: str) -> str:
    upper = tile_type.upper()
    if upper == "PLC2" or upper.startswith("PLC"):
        return "logic"
    if "PIO" in upper or "PIC" in upper:
        return "io"
    if "EBR" in upper or "DSP" in upper:
        return "ram"
    return "route"


def parse_ecp5_config_floorplan(config_text: str) -> dict | None:
    """Extract placed logic/IO/EBR/routing tiles from an ECP5 Trellis `.config` file."""
    if not config_text:
        return None

    cols = 0
    rows = 0
    parsed_tiles: list[tuple[int, int, str, int, bool]] = []
    cur_row = -1
    cur_col = -1
    cur_type = ""
    cur_luts: set[str] = set()
    cur_has_arc = False

    def _flush() -> None:
        nonlocal cur_row, cur_col, cur_type, cur_luts, cur_has_arc
        if cur_row < 0 or cur_col < 0 or not cur_type:
            return
        parsed_tiles.append((cur_col, cur_row, cur_type, min(8, len(cur_luts)), cur_has_arc))
        cur_row = -1
        cur_col = -1
        cur_type = ""
        cur_luts = set()
        cur_has_arc = False

    for raw in config_text.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith(".device"):
            m = _ECP5_DEVICE_RE.match(line)
            if m:
                dev = m.group(1).upper()
                for key, dims in _ECP5_GRID_SIZES.items():
                    if key in dev:
                        cols, rows = dims
                        break
            continue
        if line.startswith(".tile"):
            _flush()
            m = _ECP5_TILE_RE.match(line)
            if m:
                cur_row = int(m.group(1))
                cur_col = int(m.group(2))
                cur_type = m.group(3)
            continue
        if cur_row < 0:
            continue
        if line.startswith("arc:"):
            cur_has_arc = True
            continue
        m_lut = _ECP5_LUT_INIT_RE.match(line)
        if m_lut:
            # Non-trivial LUT init or configured slice LUT
            if "1" in m_lut.group(2):
                cur_luts.add(m_lut.group(1))
            continue
        m_reg = _ECP5_SLICE_REG_RE.match(line)
        if m_reg:
            cur_luts.add(f"{m_reg.group(1)}.K{m_reg.group(2)}")

    _flush()
    if not parsed_tiles:
        return None

    max_col = max((c for c, _, _, _, _ in parsed_tiles), default=0)
    max_row = max((r for _, r, _, _, _ in parsed_tiles), default=0)
    cols = max(cols, max_col + 1)
    rows = max(rows, max_row + 1)

    # Merge multiple Trellis tile entries that share a (col, row) coordinate.
    # Flip row so R0 (top IO bank) displays at the top of the floorplan canvas.
    cell_map: dict[tuple[int, int], dict] = {}
    for col, row, tile_type, lcs, has_arc in parsed_tiles:
        y = rows - 1 - row
        kind = _ecp5_tile_kind(tile_type)
        key = (col, y)
        existing = cell_map.get(key)
        if kind == "logic":
            entry = {
                "x": col,
                "y": y,
                "kind": "logic",
                "lcs": max(lcs, existing["lcs"] if existing else 0),
                "routed": has_arc or (existing["routed"] if existing else False),
                "active": lcs > 0 or has_arc or (existing["active"] if existing else False),
            }
            cell_map[key] = entry
        elif kind in ("io", "ram"):
            if existing is None or existing["kind"] != "logic" or existing["lcs"] == 0:
                cell_map[key] = {
                    "x": col,
                    "y": y,
                    "kind": kind,
                    "lcs": 0,
                    "routed": True,
                    "active": True,
                }
        else:
            if existing is None:
                cell_map[key] = {
                    "x": col,
                    "y": y,
                    "kind": "logic",
                    "lcs": 0,
                    "routed": has_arc,
                    "active": has_arc,
                }
            elif has_arc:
                existing["routed"] = True
                existing["active"] = True

    # Populate full die grid so idle logic and IO perimeter tiles are visible.
    tiles: list[dict] = []
    for y in range(rows):
        for x in range(cols):
            existing = cell_map.get((x, y))
            if existing is not None:
                tiles.append(existing)
            else:
                is_edge = x == 0 or x == cols - 1 or y == 0 or y == rows - 1
                tiles.append({
                    "x": x,
                    "y": y,
                    "kind": "io" if is_edge else "logic",
                    "lcs": 0,
                    "routed": False,
                    "active": False,
                })

    logic_tiles_used = sum(1 for t in tiles if t["kind"] == "logic" and t["lcs"] > 0)
    total_lcs = sum(t["lcs"] for t in tiles if t["kind"] == "logic")
    return {
        "cols": cols,
        "rows": rows,
        "tiles": tiles,
        "critical_path": [],
        "summary": {
            "logic_tiles_used": logic_tiles_used,
            "total_lcs": total_lcs,
        },
    }


def parse_nextpnr_json_floorplan(pnr_json_text: str) -> dict | None:
    """Extract placed cell coordinates from a routed `nextpnr` JSON (e.g., Gowin)."""
    if not pnr_json_text:
        return None
    try:
        data = json.loads(pnr_json_text)
    except ValueError:
        return None
    modules = data.get("modules") or {}
    if not isinstance(modules, dict):
        return None

    cell_counts: dict[tuple[int, int], tuple[str, int]] = {}
    max_x = 0
    max_y = 0
    for mod in modules.values():
        if not isinstance(mod, dict):
            continue
        cells = mod.get("cells") or {}
        if not isinstance(cells, dict):
            continue
        for cell in cells.values():
            if not isinstance(cell, dict):
                continue
            attrs = cell.get("attributes") or {}
            bel = str(attrs.get("NEXTPNR_BEL") or "")
            if not bel:
                continue
            m_xy = _NEXTPNR_XY_RE.search(bel)
            m_rc = _NEXTPNR_RC_RE.search(bel)
            if m_xy:
                x, y = int(m_xy.group(1)), int(m_xy.group(2))
            elif m_rc:
                y, x = int(m_rc.group(1)), int(m_rc.group(2))
            else:
                continue
            max_x = max(max_x, x)
            max_y = max(max_y, y)
            bel_u = bel.upper()
            if "IOB" in bel_u or "PIO" in bel_u:
                kind = "io"
            elif "BSRAM" in bel_u or "RAM" in bel_u or "DSP" in bel_u:
                kind = "ram"
            else:
                kind = "logic"
            prev_kind, prev_cnt = cell_counts.get((x, y), (kind, 0))
            if kind == "logic":
                cell_counts[(x, y)] = ("logic", min(8, prev_cnt + 1))
            elif prev_kind != "logic":
                cell_counts[(x, y)] = (kind, prev_cnt + 1)

    if not cell_counts:
        return None

    cols = max(max_x + 2, 16)
    rows = max(max_y + 2, 16)
    tiles: list[dict] = []
    for y in range(rows):
        for x in range(cols):
            hit = cell_counts.get((x, y))
            if hit is not None:
                kind, cnt = hit
                tiles.append({
                    "x": x,
                    "y": y,
                    "kind": kind,
                    "lcs": cnt if kind == "logic" else 0,
                    "routed": True,
                    "active": True,
                })
            else:
                is_edge = x == 0 or x == cols - 1 or y == 0 or y == rows - 1
                tiles.append({
                    "x": x,
                    "y": y,
                    "kind": "io" if is_edge else "logic",
                    "lcs": 0,
                    "routed": False,
                    "active": False,
                })

    logic_tiles_used = sum(1 for t in tiles if t["kind"] == "logic" and t["lcs"] > 0)
    total_lcs = sum(t["lcs"] for t in tiles if t["kind"] == "logic")
    return {
        "cols": cols,
        "rows": rows,
        "tiles": tiles,
        "critical_path": [],
        "summary": {
            "logic_tiles_used": logic_tiles_used,
            "total_lcs": total_lcs,
        },
    }


def load_build_floorplan(bdir: Path, *, family: str | None = None, timing_report: str = "") -> dict | None:
    """Load the floorplan heatmap for a build directory matching the board family."""
    asc_path = bdir / "top.asc"
    config_path = bdir / "top.config"
    pnr_json_path = bdir / "top_pnr.json"

    def _from_asc() -> dict | None:
        if not asc_path.is_file():
            return None
        rpt = timing_report
        if not rpt:
            timing_rpt = bdir / "timing.rpt"
            if timing_rpt.is_file():
                rpt = timing_rpt.read_text(encoding="utf-8", errors="replace")
        return parse_asc_floorplan(asc_path.read_text(encoding="utf-8", errors="replace"), rpt)

    def _from_config() -> dict | None:
        if not config_path.is_file():
            return None
        return parse_ecp5_config_floorplan(config_path.read_text(encoding="utf-8", errors="replace"))

    def _from_pnr_json() -> dict | None:
        if not pnr_json_path.is_file():
            return None
        return parse_nextpnr_json_floorplan(pnr_json_path.read_text(encoding="utf-8", errors="replace"))

    if family == "ice40":
        return _from_asc()
    if family == "ecp5":
        return _from_config()
    if family == "gowin":
        return _from_pnr_json()
    return _from_asc() or _from_config() or _from_pnr_json()
