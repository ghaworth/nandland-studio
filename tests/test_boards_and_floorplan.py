"""Tests for multi-FPGA board profiles, PLL policy per board, die floorplan, and RTL schematic parsing."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from nandland_studio.boards import DEFAULT_BOARD_ID, get_board, list_boards
from nandland_studio.server import app
from nandland_studio.toolchain.floorplan import (
    parse_asc_floorplan,
    parse_ecp5_config_floorplan,
    parse_nextpnr_json_floorplan,
)
from nandland_studio.toolchain.pcf_filter import PllNotSupported, guard_pll
from nandland_studio.toolchain.schematic import parse_rtl_schematic

ROOT = Path(__file__).resolve().parents[1]


def test_board_registry_exposes_all_supported_boards():
    ids = [b.id for b in list_boards()]
    assert DEFAULT_BOARD_ID == "goboard"
    assert ids[:4] == ["goboard", "icestick", "icebreaker", "upduino3"]

    gb = get_board("goboard")
    assert gb.part_number == "iCE40HX1K-VQ100"
    assert gb.clock_mhz == 25.0
    assert gb.has_pll is False
    assert gb.package_pins == 100
    assert gb.flash_driver == "ft2232h"
    assert gb.purchase_url == "https://nandland.com/the-go-board/"
    assert gb.pcf_path().is_file()

    stick = get_board("icestick")
    assert stick.part_number == "iCE40HX1K-TQ144"
    assert stick.clock_mhz == 12.0
    assert stick.has_pll is True
    assert stick.package_pins == 144
    assert stick.flash_driver == "ft2232h"
    assert stick.pcf_path().is_file()

    breaker = get_board("icebreaker")
    assert breaker.part_number == "iCE40UP5K-SG48"
    assert breaker.device == "up5k"
    assert breaker.package == "sg48"
    assert breaker.lut4_max == 5280
    assert breaker.clock_mhz == 12.0
    assert breaker.has_pll is True
    assert breaker.package_pins == 48
    assert breaker.flash_driver == "ft2232h"
    assert breaker.pcf_path().is_file()

    upduino = get_board("upduino3")
    assert upduino.part_number == "iCE40UP5K-SG48"
    assert upduino.device == "up5k"
    assert upduino.package == "sg48"
    assert upduino.lut4_max == 5280
    assert upduino.clock_mhz == 12.0
    assert upduino.has_pll is True
    assert upduino.package_pins == 48
    assert upduino.flash_driver == "openfpgaloader"
    assert upduino.openfpgaloader_board == "ice40_generic"
    assert upduino.openfpgaloader_args == ("-b", "ice40_generic", "-c", "ft232")
    assert upduino.pcf_path().is_file()

    with pytest.raises(ValueError, match="Unknown board profile"):
        get_board("nonexistent_fpga")


def test_board_registry_keys_match_profile_ids():
    from nandland_studio.boards.registry import BOARDS

    for key, profile in BOARDS.items():
        assert key == profile.id
        assert key == key.lower()


def test_ulx3s_variants_share_the_board_but_target_their_own_die():
    from nandland_studio.toolchain.floorplan import parse_ecp5_config_floorplan

    base = get_board("ulx3s")
    expected = {
        # id: (nextpnr device, part number, LUT4, EBR, user I/O in CABGA381, floorplan cols/rows)
        "ulx3s": ("85k", "LFE5U-85F-6BG381C", 83640, 208, 205, (127, 96)),
        "ulx3s_12f": ("12k", "LFE5U-12F-6BG381C", 12000, 32, 197, (73, 51)),
        "ulx3s_45f": ("45k", "LFE5U-45F-6BG381C", 43848, 108, 203, (91, 72)),
    }
    for bid, (device, part, luts, ebr, io, grid) in expected.items():
        b = get_board(bid)
        assert (b.family, b.device, b.part_number, b.package) == ("ecp5", device, part, "CABGA381")
        assert (b.lut4_max, b.dff_max, b.bram_max, b.io_max) == (luts, luts, ebr, io)
        # Same PCB: pinout, clock, board graphic and programmer are shared with the 85F.
        assert b.pcf_relpath == base.pcf_relpath
        assert (b.clock_pin, b.clock_mhz) == (base.clock_pin, base.clock_mhz)
        assert b.board_svg == base.board_svg
        assert b.openfpgaloader_board == "ulx3s"
        # nextpnr writes ".device LFE5U-<n>F" into the textcfg; the floorplan sizes the die from it.
        die = part.rsplit("-", 1)[0]
        floorplan = parse_ecp5_config_floorplan(f".device {die}\n.tile R1C1:PLC2\narc: A B\n")
        assert (floorplan["cols"], floorplan["rows"]) == grid


def test_pll_guard_respects_board_capability():
    src = [("top.v", "module top(input i_Clk); SB_PLL40_CORE pll(.REFERENCECLK(i_Clk)); endmodule\n")]
    with pytest.raises(PllNotSupported):
        guard_pll(src, has_pll=False)
    # Boards with PLL tiles (such as iCEstick) pass without raising.
    guard_pll(src, has_pll=True)


def test_parse_asc_floorplan_extracts_tiles_and_critical_path():
    # Synthetic 16-row logic tile with 2 logic cells active (rows 0/1 and 2/3 in cols 36..53)
    zero_row = "0" * 54
    lc_row = "0" * 36 + "1" + "0" * 17
    rows = [lc_row, zero_row, lc_row, zero_row] + [zero_row] * 12
    asc = "\n".join([
        ".io_tile 0 1",
        "00001000",
        ".logic_tile 1 1",
        *rows,
        ".ramb_tile 3 1",
        "00000000",
    ])
    report = """
Report for critical path:
-------------------------
        lc40_1_1_0 (LogicCell40) [clk] -> lcout: 0.640 ns
        io_0_1_0 (IoSpan) -> out: 1.200 ns
Resolvable net names on path:
"""
    fp = parse_asc_floorplan(asc, report)
    assert fp is not None
    assert fp["cols"] == 4
    assert fp["rows"] == 2
    assert fp["summary"]["logic_tiles_used"] == 1
    assert fp["summary"]["total_lcs"] == 2
    assert fp["critical_path"] == [[1, 1], [0, 1]]


def test_boards_api_and_icestick_pinout(auth_headers):
    with TestClient(app) as client:
        resp = client.get("/api/boards")
        assert resp.status_code == 200
        boards = {b["id"]: b for b in resp.json()["boards"]}
        assert "goboard" in boards
        assert "icestick" in boards

        pin_resp = client.post(
            "/api/pinout",
            headers=auth_headers,
            json={
                "board": "icestick",
                "files": [{"name": "top.v", "content": "module top(input i_Clk, output o_LED_5); endmodule\n"}],
            },
        )
        assert pin_resp.status_code == 200
        body = pin_resp.json()
        assert body["board"]["id"] == "icestick"
        pins = {p["port"]: p for g in body["groups"] for p in g["pins"]}
        assert pins["i_Clk"]["pin"] == 21
        assert pins["i_Clk"]["used"] is True
        assert pins["o_LED_5"]["pin"] == 95
        assert pins["o_LED_5"]["used"] is True


def test_icestick_real_build_and_floorplan_endpoint(auth_headers):
    src = (ROOT / "resources" / "templates" / "blinky_verilog.v").read_text(encoding="utf-8")
    with TestClient(app) as client:
        resp = client.post(
            "/api/build",
            headers=auth_headers,
            json={
                "board": "icestick",
                "top": "top",
                "files": [{"name": "blinky_verilog.v", "content": src}],
            },
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["ok"] is True, body.get("message")
        assert body["board"] == "icestick"
        assert body["bin_size"] == 32220
        assert body["timing"]["target_mhz"] == 12.0
        assert body["timing"]["source"] == "icetime"
        assert body["floorplan"] is not None
        assert body["floorplan"]["cols"] == 14
        assert body["floorplan"]["rows"] == 18
        assert body["floorplan"]["summary"]["total_lcs"] >= 20
        assert len(body["floorplan"]["critical_path"]) >= 1

        fp_resp = client.get("/api/floorplan")
        assert fp_resp.status_code == 200
        assert fp_resp.json()["floorplan"]["cols"] == 14


def test_parse_rtl_schematic_extracts_blocks_constants_and_feedback():
    rtl = {
        "modules": {
            "top": {
                "attributes": {"top": "00000000000000000000000000000001"},
                "ports": {
                    "i_Clk": {"direction": "input", "bits": [2]},
                    "o_LED_1": {"direction": "output", "bits": [3]},
                },
                "cells": {
                    "$add$1": {
                        "type": "$add",
                        "port_directions": {"A": "input", "B": "input", "Y": "output"},
                        "connections": {
                            "A": [4, 5, 6, 7],
                            "B": ["1"],
                            "Y": [8, 9, 10, 11],
                        },
                    },
                    "$dff$counter": {
                        "type": "$dff",
                        "port_directions": {"CLK": "input", "D": "input", "Q": "output"},
                        "connections": {
                            "CLK": [2],
                            "D": [8, 9, 10, 11],
                            "Q": [4, 5, 6, 7],
                        },
                    },
                    "$dff$led": {
                        "type": "$dff",
                        "port_directions": {"CLK": "input", "D": "input", "Q": "output"},
                        "connections": {
                            "CLK": [2],
                            "D": [7],
                            "Q": [3],
                        },
                    },
                },
                "netnames": {
                    "i_Clk": {"bits": [2]},
                    "o_LED_1": {"bits": [3]},
                    "counter": {"bits": [4, 5, 6, 7]},
                },
            }
        }
    }
    sch = parse_rtl_schematic(json.dumps(rtl), top="top")
    assert sch is not None
    assert sch["module"] == "top"
    assert sch["truncated"] is False
    assert sch["summary"]["inputs"] == 1
    assert sch["summary"]["outputs"] == 1
    assert sch["summary"]["registers"] == 2
    assert sch["summary"]["logic"] == 1

    by_title = {n["title"]: n for n in sch["nodes"]}
    assert "i_Clk" in by_title
    assert "Adder" in by_title
    assert "counter" in by_title

    # Inline constant B = 1 on Adder
    adder_b = [p for p in by_title["Adder"]["inputs"] if p["name"] == "B"][0]
    assert adder_b["const"] == "1"

    # Feedback loop counter -> Adder must be flagged as feedback, and clock edges flagged
    fb_edges = [e for e in sch["edges"] if e["feedback"]]
    assert len(fb_edges) == 1
    assert fb_edges[0]["width"] == 4
    clk_edges = [e for e in sch["edges"] if e["is_clock"]]
    assert len(clk_edges) == 2

    # Output port lands in the rightmost column
    out_nodes = [n for n in sch["nodes"] if n["kind"] == "output"]
    assert len(out_nodes) == 1
    assert out_nodes[0]["col"] == sch["columns"] - 1


def test_icebreaker_up5k_real_build_and_schematic_endpoint(auth_headers):
    src = (ROOT / "resources" / "templates" / "blinky_verilog.v").read_text(encoding="utf-8")
    with TestClient(app) as client:
        boards_resp = client.get("/api/boards")
        assert boards_resp.status_code == 200
        boards_json = boards_resp.json()
        assert "openfpgaloader_available" in boards_json
        ids = {b["id"] for b in boards_json["boards"]}
        assert {"goboard", "icestick", "icebreaker", "upduino3"}.issubset(ids)

        resp = client.post(
            "/api/build",
            headers=auth_headers,
            json={
                "board": "icebreaker",
                "top": "top",
                "files": [{"name": "blinky_verilog.v", "content": src}],
            },
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["ok"] is True, body.get("message")
        assert body["board"] == "icebreaker"
        assert body["bin_size"] == 104090
        assert body["timing"]["target_mhz"] == 12.0
        assert body["schematic"] is not None
        assert body["schematic"]["summary"]["registers"] >= 1
        assert body["schematic"]["summary"]["logic"] >= 1
        assert len(body["schematic"]["edges"]) >= 3

        sch_resp = client.get("/api/schematic")
        assert sch_resp.status_code == 200
        sch = sch_resp.json()["schematic"]
        assert sch is not None
        assert sch["module"] == "top"
        assert sch["columns"] >= 3


def test_upduino_real_build_and_openfpgaloader_dispatch(auth_headers, monkeypatch):
    from nandland_studio import server as server_mod
    from nandland_studio.flasher import openfpgaloader as ofl_mod

    src = (ROOT / "resources" / "templates" / "blinky_verilog.v").read_text(encoding="utf-8")
    with TestClient(app) as client:
        build_resp = client.post(
            "/api/build",
            headers=auth_headers,
            json={
                "board": "upduino3",
                "top": "top",
                "files": [{"name": "blinky_verilog.v", "content": src}],
            },
        )
        assert build_resp.status_code == 200, build_resp.text
        build_body = build_resp.json()
        assert build_body["ok"] is True, build_body.get("message")
        assert build_body["board"] == "upduino3"
        assert build_body["bin_size"] == 104090

        # When openFPGALoader is not installed, flashing returns a calm, helpful message
        monkeypatch.setattr(ofl_mod, "find_openfpgaloader", lambda: None)
        missing_resp = client.post(
            "/api/flash",
            headers=auth_headers,
            json={"board": "upduino3", "action": "program"},
        )
        assert missing_resp.status_code == 200
        missing_body = missing_resp.json()
        assert missing_body["ok"] is False
        assert "openFPGALoader" in missing_body["message"]

        # When openFPGALoader is available, server dispatches with board_arg="upduino3"
        captured: dict = {}

        def fake_program(bitstream_path, *, board_arg, board_name, extra_args=(), progress=None, on_line=None):
            captured["bitstream_path"] = bitstream_path
            captured["board_arg"] = board_arg
            captured["board_name"] = board_name
            captured["extra_args"] = extra_args
            if progress:
                progress(100, "Done")
            return {"bytes": bitstream_path.stat().st_size, "jedec_name": "openFPGALoader (ice40_generic)"}

        monkeypatch.setattr(server_mod, "program_with_openfpgaloader", fake_program)
        ok_resp = client.post(
            "/api/flash",
            headers=auth_headers,
            json={"board": "upduino3", "action": "program"},
        )
        assert ok_resp.status_code == 200
        ok_body = ok_resp.json()
        assert ok_body["ok"] is True
        assert captured["board_arg"] == "ice40_generic"
        assert captured["extra_args"] == ("-b", "ice40_generic", "-c", "ft232")
        assert "UPduino" in captured["board_name"]
        assert ok_body["bytes"] == 104090


def test_multifamily_boards_constraints_and_stats():
    from nandland_studio.toolchain.parser import parse_stats
    from nandland_studio.toolchain.pcf_filter import (
        is_pcf_name,
        master_pins,
        render_cst_constraints,
        render_lpf_constraints,
    )

    expected_new = {
        "alchitry_cu": ("ice40", "top.bin"),
        "icesugar_pro": ("ecp5", "top.bit"),
        "ulx3s": ("ecp5", "top.bit"),
        "ulx3s_12f": ("ecp5", "top.bit"),
        "ulx3s_45f": ("ecp5", "top.bit"),
        "orangecrab": ("ecp5", "top.bit"),
        "tang_nano_9k": ("gowin", "top.fs"),
        "tang_nano_20k": ("gowin", "top.fs"),
    }
    for bid, (family, bitname) in expected_new.items():
        b = get_board(bid)
        assert b.family == family
        assert b.bitstream_filename == bitname
        assert b.pcf_path().is_file()
        pins = master_pins(b.pcf_path().read_text(encoding="utf-8"))
        assert len(pins) >= 5

    assert is_pcf_name("board.pcf")
    assert is_pcf_name("icesugar-pro.lpf")
    assert is_pcf_name("tang.cst")

    # ECP5 LPF generation from master PCF (iCESugar-Pro)
    sp = get_board("icesugar_pro")
    lpf = render_lpf_constraints(
        {"i_Clk", "o_LED_1", "i_UART_RX"},
        sp.pcf_path().read_text(encoding="utf-8"),
        pullups={"i_uart_rx"},
        clock_port=sp.clock_port,
        clock_mhz=sp.clock_mhz,
    )
    assert 'LOCATE COMP "i_Clk" SITE "P6";' in lpf
    assert 'FREQUENCY PORT "i_Clk" 25 MHZ;' in lpf
    assert 'LOCATE COMP "o_LED_1" SITE "B11";' in lpf
    assert 'IOBUF PORT "i_UART_RX" PULLMODE=UP IO_TYPE=LVCMOS33;' in lpf

    # Native .lpf passthrough
    native_lpf = 'LOCATE COMP "CLK" SITE "P6";\n'
    assert render_lpf_constraints({"CLK"}, native_lpf) == native_lpf

    # Gowin CST generation from master PCF (Tang Nano 9K)
    t9 = get_board("tang_nano_9k")
    cst = render_cst_constraints(
        {"i_Clk", "o_LED_1", "i_Switch_1"},
        t9.pcf_path().read_text(encoding="utf-8"),
        pullups={"i_switch_1"},
    )
    assert 'IO_LOC "i_Clk" 52;' in cst
    assert 'IO_LOC "o_LED_1" 10;' in cst
    assert 'IO_PORT "i_Switch_1" IO_TYPE=LVCMOS33 PULL_MODE=UP;' in cst

    # Native .cst passthrough
    native_cst = 'IO_LOC "clk" 52;\n'
    assert render_cst_constraints({"clk"}, native_cst) == native_cst

    # ECP5 & Gowin nextpnr resource parsing
    ecp5_log = """
Info: Device utilisation:
Info:         TRELLIS_COMB:    142/24288     0%
Info:           TRELLIS_FF:     64/24288     0%
Info:               DP16KD:      2/   56     3%
Info:           TRELLIS_IO:      8/  197     4%
Info: Max frequency for clock 'i_Clk$TRELLIS_IO_IN': 142.50 MHz (PASS at 25.00 MHz)
"""
    s_ecp5 = parse_stats(ecp5_log, limits=sp.limits)
    assert s_ecp5["lut4_used"] == 142
    assert s_ecp5["dff_used"] == 64
    assert s_ecp5["bram_used"] == 2
    assert s_ecp5["io_used"] == 8
    assert s_ecp5["fmax_mhz"] == 142.5

    gowin_log = """
Info: Device utilisation:
Info:                 LUT4:     95/ 8640     1%
Info:                  DFF:     32/ 6480     0%
Info:                BSRAM:      1/   26     3%
Info:                  IOB:      7/   69    10%
Info: Max frequency for clock 'i_Clk': 88.40 MHz (PASS at 27.00 MHz)
"""
    s_gowin = parse_stats(gowin_log, limits=t9.limits)
    assert s_gowin["lut4_used"] == 95
    assert s_gowin["dff_used"] == 32
    assert s_gowin["bram_used"] == 1
    assert s_gowin["io_used"] == 7
    assert s_gowin["fmax_mhz"] == 88.4


def test_ecp5_and_gowin_floorplan_parsers():
    ecp5_cfg = """
.device LFE5U-25F

.tile CIB_R1C49:CIB
arc: H00L0000 V02N0001

.tile MIB_R0C49:PIOT0
enum: PIOA.BASE_TYPE OUTPUT_LVCMOS33

.tile R2C49:PLC2
arc: A0 W1_H02E0701
word: SLICEA.K0.INIT 0000000000001010
word: SLICEA.K1.INIT 1111111111111111
word: SLICEB.K0.INIT 0110011001101010
"""
    fp = parse_ecp5_config_floorplan(ecp5_cfg)
    assert fp is not None
    assert fp["cols"] == 73
    assert fp["rows"] == 51
    assert fp["summary"]["logic_tiles_used"] == 1
    assert fp["summary"]["total_lcs"] == 3
    by_xy = {(t["x"], t["y"]): t for t in fp["tiles"]}
    # R2C49 flipped to y = 51 - 1 - 2 = 48
    assert by_xy[(49, 48)]["kind"] == "logic"
    assert by_xy[(49, 48)]["lcs"] == 3
    # R0C49 (top IO) flipped to y = 50
    assert by_xy[(49, 50)]["kind"] == "io"
    assert by_xy[(49, 50)]["active"] is True
    # R1C49 routing tile
    assert by_xy[(49, 49)]["routed"] is True

    gowin_json = json.dumps({
        "modules": {
            "top": {
                "cells": {
                    "u_lut": {"attributes": {"NEXTPNR_BEL": "X12Y10/LUT4_0"}},
                    "u_dff": {"attributes": {"NEXTPNR_BEL": "X12Y10/DFF_0"}},
                    "u_io": {"attributes": {"NEXTPNR_BEL": "X0Y5/IOBA"}},
                }
            }
        }
    })
    gfp = parse_nextpnr_json_floorplan(gowin_json)
    assert gfp is not None
    assert gfp["summary"]["logic_tiles_used"] == 1
    assert gfp["summary"]["total_lcs"] == 2
