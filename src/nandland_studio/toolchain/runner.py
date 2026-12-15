"""Run GHDL, Yosys, nextpnr-ice40, icetime, icepack, and HDL simulation."""

from __future__ import annotations

import asyncio
import inspect
import json
import re
import subprocess
import sys
import threading
from dataclasses import dataclass, field
from pathlib import Path

from nandland_studio.boards import DEFAULT_BOARD_ID, get_board
from nandland_studio.toolchain.floorplan import load_build_floorplan
from nandland_studio.toolchain.schematic import parse_rtl_schematic
from nandland_studio.toolchain.parser import (
    build_vhdl_source_map,
    empty_stats,
    parse_diagnostics,
    parse_stats,
    parse_timing_report,
)
from nandland_studio.toolchain.paths import (
    find_optional_tool,
    host_target,
    missing_tools,
    missing_tools_for_family,
    tool_env,
    tool_path,
)
from nandland_studio.toolchain.pcf_filter import (
    PllNotSupported,
    design_ports,
    detect_top,
    guard_pll,
    is_pcf_name,
    is_testbench_name,
    language_of,
    render_constraints,
    render_cst_constraints,
    render_icetime_constraints,
    render_lpf_constraints,
)
from nandland_studio.toolchain.vcd import parse_vcd

_MODULE_RE = re.compile(r"(?m)^\s*module\s+\\?([A-Za-z_]\w*)\b")
_INCLUDE_RE = re.compile(r'(?m)^\s*`include\s+"([^"]+)"')
_CANCELLED_CODE = -2


def _exclude_included_verilog(sources: list[Path]) -> list[Path]:
    """Omit sibling files that another Verilog/SV file already pulls in via `include."""
    included: set[str] = set()
    for path in sources:
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        for match in _INCLUDE_RE.finditer(text):
            included.add(Path(match.group(1)).name.lower())
    if not included:
        return sources
    filtered = [p for p in sources if p.name.lower() not in included]
    return filtered or sources


@dataclass
class BuildResult:
    ok: bool
    message: str
    bin_path: Path | None = None
    bin_size: int = 0
    stats: dict = field(default_factory=empty_stats)
    errors: list = field(default_factory=list)
    warnings: list = field(default_factory=list)
    timing: dict | None = None
    floorplan: dict | None = None
    schematic: dict | None = None
    logs: list = field(default_factory=list)
    cancelled: bool = False
    top: str | None = None
    board: str = DEFAULT_BOARD_ID

    def to_dict(self) -> dict:
        logs = self.logs[-4000:]
        return {
            "ok": self.ok,
            "message": self.message,
            "bin_size": self.bin_size,
            "bin_file": f"build/{self.bin_path.name}" if self.bin_path else None,
            "stats": self.stats,
            "errors": self.errors,
            "warnings": self.warnings,
            "timing": self.timing,
            "floorplan": self.floorplan,
            "schematic": self.schematic,
            "logs": logs,
            "cancelled": self.cancelled,
            "top": self.top,
            "board": self.board,
        }


@dataclass
class SimResult:
    ok: bool
    message: str
    vcd: dict | None = None
    errors: list = field(default_factory=list)
    warnings: list = field(default_factory=list)
    logs: list = field(default_factory=list)
    top: str | None = None
    stop_time_ns: int = 2000
    simulator: str | None = None
    cancelled: bool = False

    def to_dict(self) -> dict:
        return {
            "ok": self.ok,
            "message": self.message,
            "vcd": self.vcd,
            "errors": self.errors,
            "warnings": self.warnings,
            "logs": self.logs[-4000:],
            "top": self.top,
            "stop_time_ns": self.stop_time_ns,
            "simulator": self.simulator,
            "cancelled": self.cancelled,
        }


async def _emit(logs: list[str], on_line, line: str) -> None:
    logs.append(line)
    if on_line is None:
        return
    result = on_line(line)
    if inspect.isawaitable(result):
        await result


async def _stage(on_stage, stage: str, status: str) -> None:
    if on_stage is None:
        return
    result = on_stage(stage, status)
    if inspect.isawaitable(result):
        await result


def _kill_proc(proc: subprocess.Popen | None) -> None:
    if proc is None or proc.poll() is not None:
        return
    try:
        proc.terminate()
    except Exception:
        pass
    try:
        proc.kill()
    except Exception:
        pass


async def _stream(
    args: list[str],
    *,
    cwd: Path,
    env: dict,
    logs: list[str],
    on_line,
    stdout_path: Path | None = None,
    cancel_event: asyncio.Event | None = None,
    timeout_s: float = 600.0,
) -> int:
    if cancel_event is not None and cancel_event.is_set():
        await _emit(logs, on_line, "Build cancelled.")
        return _CANCELLED_CODE

    await _emit(logs, on_line, "$ " + " ".join(args))
    loop = asyncio.get_running_loop()
    queue: asyncio.Queue = asyncio.Queue()
    holder: dict = {}

    def worker() -> None:
        stdout_handle = None
        try:
            stdout_handle = open(stdout_path, "w", encoding="utf-8", newline="\n") if stdout_path else subprocess.PIPE
            popen_kwargs: dict = {
                "cwd": str(cwd),
                "env": env,
                "stdout": stdout_handle,
                "stderr": subprocess.PIPE if stdout_path else subprocess.STDOUT,
                "text": True,
                "encoding": "utf-8",
                "errors": "replace",
            }
            if sys.platform == "win32":
                popen_kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
            proc = subprocess.Popen(args, **popen_kwargs)
        except Exception as exc:
            if stdout_path and stdout_handle is not None and not isinstance(stdout_handle, int):
                stdout_handle.close()
            loop.call_soon_threadsafe(queue.put_nowait, ("line", f"ERROR: failed to start {args[0]}: {exc}"))
            loop.call_soon_threadsafe(queue.put_nowait, ("exit", 127))
            return
        holder["proc"] = proc
        stream = proc.stderr if stdout_path else proc.stdout
        code = 1
        try:
            if stream is None:
                raise RuntimeError("tool produced no output stream")
            for line in stream:
                loop.call_soon_threadsafe(queue.put_nowait, ("line", line.rstrip("\r\n")))
            code = proc.wait()
        except Exception as exc:
            loop.call_soon_threadsafe(queue.put_nowait, ("line", f"ERROR: {exc}"))
        finally:
            if stdout_path and stdout_handle is not None and not isinstance(stdout_handle, int):
                stdout_handle.close()
        loop.call_soon_threadsafe(queue.put_nowait, ("exit", code))

    thread = threading.Thread(target=worker, daemon=True)
    thread.start()
    deadline = loop.time() + timeout_s
    code = 124
    cancel_task = asyncio.create_task(cancel_event.wait()) if cancel_event is not None else None
    try:
        while True:
            remaining = deadline - loop.time()
            if remaining <= 0:
                _kill_proc(holder.get("proc"))
                await _emit(logs, on_line, f"ERROR: tool timed out after {int(timeout_s)}s")
                break
            get_task = asyncio.create_task(queue.get())
            wait_set = {get_task} if cancel_task is None else {get_task, cancel_task}
            done, pending = await asyncio.wait(wait_set, timeout=remaining, return_when=asyncio.FIRST_COMPLETED)
            if not done:
                get_task.cancel()
                _kill_proc(holder.get("proc"))
                await _emit(logs, on_line, f"ERROR: tool timed out after {int(timeout_s)}s")
                break
            if cancel_task is not None and cancel_task in done:
                if get_task in pending:
                    get_task.cancel()
                _kill_proc(holder.get("proc"))
                await _emit(logs, on_line, "Operation cancelled by user.")
                code = _CANCELLED_CODE
                break
            kind, payload = get_task.result()
            if kind == "line":
                await _emit(logs, on_line, payload)
            else:
                code = int(payload)
                break
    finally:
        if cancel_task is not None and not cancel_task.done():
            cancel_task.cancel()
    await asyncio.to_thread(thread.join, 5)
    return code


def _ports_from_json(path: Path, top: str) -> set[str]:
    if not path.exists():
        return set()
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return set()
    modules = data.get("modules") or {}
    module = modules.get(top)
    if module is None:
        for name, mod in modules.items():
            if name.lower() == top.lower():
                module = mod
                break
    if module is None and len(modules) == 1:
        module = next(iter(modules.values()))
    if not isinstance(module, dict):
        return set()
    return set((module.get("ports") or {}).keys())


def _clean(workdir: Path) -> None:
    for name in (
        "rtl.json",
        "top.json",
        "top_pnr.json",
        "top.asc",
        "top.config",
        "top.bin",
        "top.bit",
        "top.fs",
        "synthesized_vhdl.v",
        "timing.rpt",
        "active_constraints.pcf",
        "active_constraints.lpf",
        "active_constraints.cst",
        "icetime.pcf",
        "synth.ys",
        "work-obj08.cf",
        "sim.vcd",
        "sim.vvp",
    ):
        (workdir / name).unlink(missing_ok=True)
    # Remove stale copied source files and GHDL work artifacts from previous builds.
    for pattern in ("*.v", "*.sv", "*.vhd", "*.vhdl", "*.cf", "*.vcd"):
        for stale in workdir.glob(pattern):
            stale.unlink(missing_ok=True)


async def build_project(
    files: list[tuple[str, str]],
    top: str | None,
    workdir: Path,
    on_line=None,
    *,
    on_stage=None,
    cancel_event: asyncio.Event | None = None,
    pullups: set[str] | None = None,
    board_id: str | None = None,
) -> BuildResult:
    logs: list[str] = []
    workdir.mkdir(parents=True, exist_ok=True)
    try:
        board = get_board(board_id)
    except ValueError as exc:
        return BuildResult(False, str(exc), logs=logs)
    pcf_files = [(name, content) for name, content in files if is_pcf_name(name)]
    files = [(name, content) for name, content in files if not is_pcf_name(name)]
    if not files:
        return BuildResult(False, "Add at least one Verilog or VHDL file to build.", logs=logs, board=board.id)
    try:
        languages = {language_of(name) for name, _content in files}
    except ValueError as exc:
        return BuildResult(False, str(exc), logs=logs, board=board.id)
    if len(languages) != 1:
        return BuildResult(False, "Build Verilog or VHDL, not both in the same run.", logs=logs, board=board.id)
    language = next(iter(languages))

    # Skip simulation testbench files (*_tb.*) during synthesis unless the user explicitly targets one.
    if not top or not is_testbench_name(str(top)):
        non_tb = [item for item in files if not is_testbench_name(item[0])]
        if non_tb:
            files = non_tb

    try:
        guard_pll(
            files,
            has_pll=board.has_pll,
            board_label=f"{board.name}'s {board.part_number} package",
            clock_desc=f"{board.clock_port} (pin {board.clock_pin}, {board.clock_mhz:g} MHz)",
        )
    except PllNotSupported as exc:
        await _emit(logs, on_line, f"ERROR: {exc}")
        return BuildResult(
            False,
            str(exc),
            stats=empty_stats(board.limits),
            errors=[{"severity": "error", "file": None, "line": None, "column": None, "message": str(exc)}],
            logs=logs,
            board=board.id,
        )

    missing = missing_tools_for_family(board.family, language=language)
    if missing:
        message = (
            "Toolchain is not bundled. Missing "
            + ", ".join(missing)
            + f". Run: python scripts/bundle_toolchain.py --target {host_target()}"
        )
        await _emit(logs, on_line, f"ERROR: {message}")
        return BuildResult(False, message, stats=empty_stats(board.limits), logs=logs, board=board.id)

    if top is None or not str(top).strip():
        try:
            top = detect_top(files, language, prefer_testbench=False)
        except ValueError as exc:
            await _emit(logs, on_line, f"ERROR: {exc}")
            return BuildResult(
                False,
                str(exc),
                stats=empty_stats(board.limits),
                errors=[{"severity": "error", "file": None, "line": None, "column": None, "message": str(exc)}],
                logs=logs,
                board=board.id,
            )
    elif not re.fullmatch(r"[A-Za-z_]\w*", top):
        return BuildResult(False, f"Invalid top name: {top}", stats=empty_stats(board.limits), logs=logs, board=board.id)

    _clean(workdir)
    for name, content in files:
        (workdir / name).write_text(content, encoding="utf-8", newline="\n")

    env = tool_env()
    if pcf_files:
        pcf_names = ", ".join(name for name, _content in pcf_files)
        await _emit(logs, on_line, f"Using project constraints: {pcf_names}")
        master_text = "\n".join(content for _name, content in pcf_files)
    else:
        master = board.pcf_path()
        if not master.exists():
            return BuildResult(False, f"Master pinout is missing: {master}", stats=empty_stats(board.limits), logs=logs, board=board.id)
        master_text = master.read_text(encoding="utf-8")
    rtl_json_path = workdir / "rtl.json"
    json_path = workdir / "top.json"
    pnr_json_path = workdir / "top_pnr.json"
    asc_path = workdir / "top.asc"
    config_path = workdir / "top.config"
    bin_path = workdir / board.bitstream_filename
    timing_path = workdir / "timing.rpt"
    pcf_path = workdir / "active_constraints.pcf"
    lpf_path = workdir / "active_constraints.lpf"
    cst_path = workdir / "active_constraints.cst"
    icetime_pcf_path = workdir / "icetime.pcf"
    sources = [workdir / name for name, _content in files]
    vhdl_source_map: dict[int, tuple[str, int]] | None = None
    requested_top = top

    if language == "vhdl":
        await _stage(on_stage, "analyze", "running")
        # Import all files regardless of order, then let GHDL resolve dependencies via -m.
        imp = [
            str(tool_path("ghdl")),
            "-i",
            "--std=08",
            f"--workdir={workdir.as_posix()}",
            *[path.as_posix() for path in sources],
        ]
        code = await _stream(imp, cwd=workdir, env=env, logs=logs, on_line=on_line, cancel_event=cancel_event)
        if code == _CANCELLED_CODE:
            await _stage(on_stage, "analyze", "cancelled")
            return _cancelled(logs, top=requested_top, board=board.id, limits=board.limits)
        if code != 0:
            await _stage(on_stage, "analyze", "error")
            return _failed(logs, "GHDL import failed", top=requested_top, board=board.id, limits=board.limits)

        make = [
            str(tool_path("ghdl")),
            "-m",
            "--std=08",
            f"--workdir={workdir.as_posix()}",
            top,
        ]
        code = await _stream(make, cwd=workdir, env=env, logs=logs, on_line=on_line, cancel_event=cancel_event)
        if code == _CANCELLED_CODE:
            await _stage(on_stage, "analyze", "cancelled")
            return _cancelled(logs, top=requested_top, board=board.id, limits=board.limits)
        if code != 0:
            await _stage(on_stage, "analyze", "error")
            return _failed(logs, "GHDL analyze failed", top=requested_top, board=board.id, limits=board.limits)

        synth_v = workdir / "synthesized_vhdl.v"
        synth = [
            str(tool_path("ghdl")),
            "--synth",
            "--std=08",
            f"--workdir={workdir.as_posix()}",
            "--out=verilog",
            top,
        ]
        code = await _stream(
            synth,
            cwd=workdir,
            env=env,
            logs=logs,
            on_line=on_line,
            stdout_path=synth_v,
            cancel_event=cancel_event,
        )
        if code == _CANCELLED_CODE:
            await _stage(on_stage, "analyze", "cancelled")
            return _cancelled(logs, top=requested_top, board=board.id, limits=board.limits)
        if code != 0:
            await _stage(on_stage, "analyze", "error")
            return _failed(logs, "GHDL synthesis failed", top=requested_top, board=board.id, limits=board.limits)

        verilog = synth_v.read_text(encoding="utf-8", errors="replace")
        matches = list(_MODULE_RE.finditer(verilog))
        if not matches:
            await _stage(on_stage, "analyze", "error")
            return _failed(logs, "GHDL did not emit a Verilog module", top=requested_top, board=board.id, limits=board.limits)
        # GHDL emits submodules before the top module. Match requested top (case-insensitive) or pick last.
        matched_top = next((m.group(1) for m in matches if m.group(1).lower() == requested_top.lower()), None)
        top = matched_top or matches[-1].group(1)
        trimmed = verilog[matches[0].start():] if matches[0].start() else verilog
        if matches[0].start():
            synth_v.write_text(trimmed, encoding="utf-8", newline="\n")
        vhdl_source_map = build_vhdl_source_map(trimmed)
        read_files = [synth_v]
        await _stage(on_stage, "analyze", "done")
    else:
        await _stage(on_stage, "analyze", "done")
        read_files = _exclude_included_verilog(sources)

    await _stage(on_stage, "synth", "running")
    script = workdir / "synth.ys"
    body = [f"read_verilog -sv { _ys(path) }" for path in read_files]
    body.append(f"hierarchy -check -top {top}")
    body.append("proc; opt_expr; opt_clean")
    body.append(f"write_json { _ys(rtl_json_path) }")
    family = (board.family or "ice40").lower()
    if family == "ecp5":
        body.append(f"synth_ecp5 -top {top} -json { _ys(json_path) }")
    elif family == "gowin":
        body.append(f"synth_gowin -top {top} -json { _ys(json_path) }")
    else:
        body.append(f"synth_ice40 -top {top} -json { _ys(json_path) }")
    body.append("stat")
    script.write_text("\n".join(body) + "\n", encoding="utf-8", newline="\n")
    code = await _stream(
        [str(tool_path("yosys")), "-s", str(script)],
        cwd=workdir,
        env=env,
        logs=logs,
        on_line=on_line,
        cancel_event=cancel_event,
    )
    if code == _CANCELLED_CODE:
        await _stage(on_stage, "synth", "cancelled")
        return _cancelled(logs, source_map=vhdl_source_map, top=top, board=board.id, limits=board.limits)
    if code != 0:
        await _stage(on_stage, "synth", "error")
        return _failed(logs, "Yosys synthesis failed", source_map=vhdl_source_map, top=top, board=board.id, limits=board.limits)
    await _stage(on_stage, "synth", "done")

    await _stage(on_stage, "pnr", "running")
    ports = _ports_from_json(json_path, top) or design_ports(files, top=top)
    timing_report_text = ""
    timing_data = None

    if family == "ecp5":
        lpf_path.write_text(
            render_lpf_constraints(
                ports,
                master_text,
                pullups=pullups,
                clock_port=board.clock_port,
                clock_mhz=board.clock_mhz,
            ),
            encoding="utf-8",
            newline="\n",
        )
        nextpnr = [
            str(tool_path("nextpnr-ecp5")),
            f"--{board.device}",
            "--package",
            board.package,
            "--json",
            str(json_path),
            "--lpf",
            str(lpf_path),
            "--textcfg",
            str(config_path),
            "--freq",
            f"{board.clock_mhz:g}",
        ]
        if board.speed_grade:
            nextpnr.extend(["--speed", str(board.speed_grade)])
        code = await _stream(nextpnr, cwd=workdir, env=env, logs=logs, on_line=on_line, cancel_event=cancel_event)
        if code == _CANCELLED_CODE:
            await _stage(on_stage, "pnr", "cancelled")
            return _cancelled(logs, source_map=vhdl_source_map, top=top, board=board.id, limits=board.limits)
        if code != 0:
            await _stage(on_stage, "pnr", "error")
            return _failed(logs, "nextpnr-ecp5 failed", source_map=vhdl_source_map, top=top, board=board.id, limits=board.limits)
        await _stage(on_stage, "pnr", "done")
        await _stage(on_stage, "timing", "done")

        await _stage(on_stage, "pack", "running")
        code = await _stream(
            [str(tool_path("ecppack")), "--compress", str(config_path), str(bin_path)],
            cwd=workdir,
            env=env,
            logs=logs,
            on_line=on_line,
            cancel_event=cancel_event,
        )
        if code == _CANCELLED_CODE:
            await _stage(on_stage, "pack", "cancelled")
            return _cancelled(logs, source_map=vhdl_source_map, top=top, board=board.id, limits=board.limits)
        if code != 0:
            await _stage(on_stage, "pack", "error")
            return _failed(logs, "ecppack failed", source_map=vhdl_source_map, top=top, board=board.id, limits=board.limits)
        if not bin_path.exists():
            await _stage(on_stage, "pack", "error")
            return _failed(logs, f"ecppack did not write {bin_path.name}", source_map=vhdl_source_map, top=top, board=board.id, limits=board.limits)
        await _stage(on_stage, "pack", "done")
    elif family == "gowin":
        cst_path.write_text(
            render_cst_constraints(ports, master_text, pullups=pullups),
            encoding="utf-8",
            newline="\n",
        )
        gowin_fam = board.gowin_family or "GW1N-9C"
        nextpnr = [
            str(tool_path("nextpnr-himbaechel")),
            "--json",
            str(json_path),
            "--write",
            str(pnr_json_path),
            "--device",
            board.device,
            "--vopt",
            f"family={gowin_fam}",
            "--vopt",
            f"cst={cst_path}",
            "--freq",
            f"{board.clock_mhz:g}",
        ]
        code = await _stream(nextpnr, cwd=workdir, env=env, logs=logs, on_line=on_line, cancel_event=cancel_event)
        if code == _CANCELLED_CODE:
            await _stage(on_stage, "pnr", "cancelled")
            return _cancelled(logs, source_map=vhdl_source_map, top=top, board=board.id, limits=board.limits)
        if code != 0:
            await _stage(on_stage, "pnr", "error")
            return _failed(logs, "nextpnr-himbaechel failed", source_map=vhdl_source_map, top=top, board=board.id, limits=board.limits)
        await _stage(on_stage, "pnr", "done")
        await _stage(on_stage, "timing", "done")

        await _stage(on_stage, "pack", "running")
        code = await _stream(
            [str(tool_path("gowin_pack")), "-d", gowin_fam, "-o", str(bin_path), str(pnr_json_path)],
            cwd=workdir,
            env=env,
            logs=logs,
            on_line=on_line,
            cancel_event=cancel_event,
        )
        if code == _CANCELLED_CODE:
            await _stage(on_stage, "pack", "cancelled")
            return _cancelled(logs, source_map=vhdl_source_map, top=top, board=board.id, limits=board.limits)
        if code != 0:
            await _stage(on_stage, "pack", "error")
            return _failed(logs, "gowin_pack failed", source_map=vhdl_source_map, top=top, board=board.id, limits=board.limits)
        if not bin_path.exists():
            await _stage(on_stage, "pack", "error")
            return _failed(logs, f"gowin_pack did not write {bin_path.name}", source_map=vhdl_source_map, top=top, board=board.id, limits=board.limits)
        await _stage(on_stage, "pack", "done")
    else:
        pcf_path.write_text(
            render_constraints(ports, master_text, include_unused=True, pullups=pullups),
            encoding="utf-8",
            newline="\n",
        )
        icetime_pcf_path.write_text(
            render_icetime_constraints(ports, master_text),
            encoding="utf-8",
            newline="\n",
        )
        nextpnr = [
            str(tool_path("nextpnr-ice40")),
            f"--{board.device}",
            "--package",
            board.package,
            "--json",
            str(json_path),
            "--pcf",
            str(pcf_path),
            "--asc",
            str(asc_path),
            "--freq",
            f"{board.clock_mhz:g}",
        ]
        code = await _stream(nextpnr, cwd=workdir, env=env, logs=logs, on_line=on_line, cancel_event=cancel_event)
        if code == _CANCELLED_CODE:
            await _stage(on_stage, "pnr", "cancelled")
            return _cancelled(logs, source_map=vhdl_source_map, top=top, board=board.id, limits=board.limits)
        if code != 0:
            await _stage(on_stage, "pnr", "error")
            return _failed(logs, "nextpnr-ice40 failed", source_map=vhdl_source_map, top=top, board=board.id, limits=board.limits)
        await _stage(on_stage, "pnr", "done")

        await _stage(on_stage, "timing", "running")
        icetime = [
            str(tool_path("icetime")),
            "-d",
            board.device,
            "-P",
            board.package,
            "-p",
            str(icetime_pcf_path),
            "-m",
            "-t",
            "-r",
            str(timing_path),
            str(asc_path),
        ]
        icetime_code = await _stream(icetime, cwd=workdir, env=env, logs=logs, on_line=on_line, cancel_event=cancel_event)
        if icetime_code == _CANCELLED_CODE:
            await _stage(on_stage, "timing", "cancelled")
            return _cancelled(logs, source_map=vhdl_source_map, top=top, board=board.id, limits=board.limits)
        if timing_path.exists():
            timing_report_text = timing_path.read_text(encoding="utf-8", errors="replace")
            for line in timing_report_text.splitlines():
                await _emit(logs, on_line, line)
        timing_data = parse_timing_report(timing_report_text, target_mhz=board.clock_mhz)
        if icetime_code != 0:
            await _emit(logs, on_line, f"Warning: icetime exited with code {icetime_code}; falling back to nextpnr Fmax estimate.")
            await _stage(on_stage, "timing", "error")
        else:
            await _stage(on_stage, "timing", "done")

        await _stage(on_stage, "pack", "running")
        code = await _stream(
            [str(tool_path("icepack")), str(asc_path), str(bin_path)],
            cwd=workdir,
            env=env,
            logs=logs,
            on_line=on_line,
            cancel_event=cancel_event,
        )
        if code == _CANCELLED_CODE:
            await _stage(on_stage, "pack", "cancelled")
            return _cancelled(logs, source_map=vhdl_source_map, top=top, board=board.id, limits=board.limits)
        if code != 0:
            await _stage(on_stage, "pack", "error")
            return _failed(logs, "icepack failed", source_map=vhdl_source_map, top=top, board=board.id, limits=board.limits)
        if not bin_path.exists():
            await _stage(on_stage, "pack", "error")
            return _failed(logs, "icepack did not write top.bin", source_map=vhdl_source_map, top=top, board=board.id, limits=board.limits)
        await _stage(on_stage, "pack", "done")

    floorplan_data = None
    try:
        floorplan_data = load_build_floorplan(workdir, family=family, timing_report=timing_report_text)
    except Exception:
        floorplan_data = None

    schematic_data = None
    if rtl_json_path.exists():
        try:
            schematic_data = parse_rtl_schematic(rtl_json_path.read_text(encoding="utf-8", errors="replace"), top=top)
        except Exception:
            schematic_data = None

    full_log = "\n".join(logs)
    stats = parse_stats(full_log, limits=board.limits)
    diags = parse_diagnostics(full_log, source_map=vhdl_source_map)
    size = bin_path.stat().st_size
    fmax = stats.get("fmax_mhz")
    target_period = round(1000.0 / board.clock_mhz, 3)
    if timing_data is None and isinstance(fmax, float):
        delay_ns = round(1000.0 / fmax, 3) if fmax > 0 else 0.0
        timing_data = {
            "delay_ns": delay_ns,
            "fmax_mhz": fmax,
            "target_mhz": board.clock_mhz,
            "target_period_ns": target_period,
            "slack_ns": round(target_period - delay_ns, 3),
            "meets_timing": fmax >= board.clock_mhz,
            "logic_levels": None,
            "start_net": None,
            "end_net": None,
            "path_nets": [],
            "source": "nextpnr",
        }
    fmax_text = f"{fmax:.2f} MHz" if isinstance(fmax, float) else "n/a"
    luts = stats.get("lut4_used")
    message = f"Built {size}-byte bitstream for {board.short_name}. LUT4 {luts}/{stats['lut4_max']}, Fmax {fmax_text}."
    await _emit(logs, on_line, message)
    return BuildResult(
        True,
        message,
        bin_path=bin_path,
        bin_size=size,
        stats=stats,
        errors=diags["errors"],
        warnings=diags["warnings"],
        timing=timing_data,
        floorplan=floorplan_data,
        schematic=schematic_data,
        logs=logs,
        top=top,
        board=board.id,
    )


async def simulate_project(
    files: list[tuple[str, str]],
    top: str | None,
    workdir: Path,
    *,
    stop_time_ns: int = 2000,
    on_line=None,
    on_stage=None,
    cancel_event: asyncio.Event | None = None,
) -> SimResult:
    """Run an HDL testbench with GHDL (VHDL) or Icarus Verilog and parse the VCD."""
    logs: list[str] = []
    stop_ns = max(10, min(int(stop_time_ns or 2000), 10_000_000))
    simdir = workdir / "sim"
    simdir.mkdir(parents=True, exist_ok=True)
    _clean(simdir)

    files = [(name, content) for name, content in files if not is_pcf_name(name)]
    if not files:
        return SimResult(False, "Add at least one Verilog or VHDL file to simulate.", logs=logs, stop_time_ns=stop_ns)

    try:
        languages = {language_of(name) for name, _content in files}
    except ValueError as exc:
        return SimResult(False, str(exc), logs=logs, stop_time_ns=stop_ns)
    if len(languages) != 1:
        return SimResult(False, "Simulate Verilog or VHDL, not both in the same run.", logs=logs, stop_time_ns=stop_ns)
    language = next(iter(languages))

    if top is None or not str(top).strip():
        try:
            top = detect_top(files, language, prefer_testbench=True)
        except ValueError as exc:
            await _emit(logs, on_line, f"ERROR: {exc}")
            return SimResult(False, str(exc), logs=logs, stop_time_ns=stop_ns)
    elif not re.fullmatch(r"[A-Za-z_]\w*", top):
        return SimResult(False, f"Invalid testbench top name: {top}", logs=logs, stop_time_ns=stop_ns)

    for name, content in files:
        (simdir / name).write_text(content, encoding="utf-8", newline="\n")
    sources = [simdir / name for name, _content in files]
    env = tool_env()
    vcd_path = simdir / "sim.vcd"

    await _stage(on_stage, "sim", "running")
    if language == "vhdl":
        ghdl = tool_path("ghdl")
        if not ghdl.exists():
            await _stage(on_stage, "sim", "error")
            return SimResult(False, "GHDL is not bundled.", logs=logs, top=top, stop_time_ns=stop_ns)
        imp = [str(ghdl), "-i", "--std=08", f"--workdir={simdir.as_posix()}", *[p.as_posix() for p in sources]]
        code = await _stream(imp, cwd=simdir, env=env, logs=logs, on_line=on_line, cancel_event=cancel_event, timeout_s=120)
        if code == _CANCELLED_CODE:
            await _stage(on_stage, "sim", "cancelled")
            return _sim_cancelled(logs, top, stop_ns, "ghdl")
        if code != 0:
            await _stage(on_stage, "sim", "error")
            return _sim_failed(logs, "GHDL simulation import failed", top, stop_ns, "ghdl")

        make = [str(ghdl), "-m", "--std=08", f"--workdir={simdir.as_posix()}", top]
        code = await _stream(make, cwd=simdir, env=env, logs=logs, on_line=on_line, cancel_event=cancel_event, timeout_s=120)
        if code == _CANCELLED_CODE:
            await _stage(on_stage, "sim", "cancelled")
            return _sim_cancelled(logs, top, stop_ns, "ghdl")
        if code != 0:
            await _stage(on_stage, "sim", "error")
            return _sim_failed(logs, "GHDL simulation elaboration failed", top, stop_ns, "ghdl")

        run = [
            str(ghdl),
            "-r",
            "--std=08",
            f"--workdir={simdir.as_posix()}",
            top,
            f"--vcd={vcd_path.as_posix()}",
            f"--stop-time={stop_ns}ns",
        ]
        code = await _stream(run, cwd=simdir, env=env, logs=logs, on_line=on_line, cancel_event=cancel_event, timeout_s=120)
        if code == _CANCELLED_CODE:
            await _stage(on_stage, "sim", "cancelled")
            return _sim_cancelled(logs, top, stop_ns, "ghdl")
        if code != 0:
            await _stage(on_stage, "sim", "error")
            return _sim_failed(logs, "GHDL simulation run failed", top, stop_ns, "ghdl")
        simulator = "ghdl"
    else:
        iverilog = find_optional_tool("iverilog")
        vvp = find_optional_tool("vvp")
        if not iverilog or not vvp:
            await _stage(on_stage, "sim", "error")
            msg = (
                "Icarus Verilog (iverilog/vvp) is not bundled yet. "
                f"Re-run: python scripts/bundle_toolchain.py --target {host_target()} --force"
            )
            await _emit(logs, on_line, f"ERROR: {msg}")
            return SimResult(False, msg, logs=logs, top=top, stop_time_ns=stop_ns)

        # If the Verilog testbench has no $dumpfile/$dumpvars, compile a small companion dumper.
        combined = "\n".join(content for _name, content in files)
        compile_sources = _exclude_included_verilog(list(sources))
        if "$dumpfile" not in combined:
            wrapper = simdir / "_nandland_vcd_dump.v"
            wrapper.write_text(
                "`timescale 1ns/1ps\n"
                "module _nandland_vcd_dump;\n"
                "  initial begin\n"
                f'    $dumpfile("{vcd_path.name}");\n'
                f"    $dumpvars(0, {top});\n"
                f"    #{stop_ns} $finish;\n"
                "  end\n"
                "endmodule\n",
                encoding="utf-8",
                newline="\n",
            )
            compile_sources.append(wrapper)
            top_args = ["-s", top, "-s", "_nandland_vcd_dump"]
        else:
            top_args = ["-s", top]

        out_vvp = simdir / "sim.vvp"
        cmd = [str(iverilog), "-g2012", *top_args, "-o", str(out_vvp), *[str(p) for p in compile_sources]]
        code = await _stream(cmd, cwd=simdir, env=env, logs=logs, on_line=on_line, cancel_event=cancel_event, timeout_s=120)
        if code == _CANCELLED_CODE:
            await _stage(on_stage, "sim", "cancelled")
            return _sim_cancelled(logs, top, stop_ns, "iverilog")
        if code != 0:
            await _stage(on_stage, "sim", "error")
            return _sim_failed(logs, "iverilog compilation failed", top, stop_ns, "iverilog")

        code = await _stream([str(vvp), str(out_vvp)], cwd=simdir, env=env, logs=logs, on_line=on_line, cancel_event=cancel_event, timeout_s=60)
        if code == _CANCELLED_CODE:
            await _stage(on_stage, "sim", "cancelled")
            return _sim_cancelled(logs, top, stop_ns, "iverilog")
        if code != 0:
            await _stage(on_stage, "sim", "error")
            return _sim_failed(logs, "vvp simulation failed", top, stop_ns, "iverilog")
        simulator = "iverilog"

    if not vcd_path.exists():
        found_vcds = sorted(simdir.glob("*.vcd"), key=lambda p: p.stat().st_mtime, reverse=True)
        if found_vcds:
            vcd_path = found_vcds[0]

    if not vcd_path.exists():
        await _stage(on_stage, "sim", "error")
        return _sim_failed(logs, "Simulation ran but did not write a VCD file.", top, stop_ns, simulator)

    vcd_data = parse_vcd(vcd_path.read_text(encoding="utf-8", errors="replace"))
    full_log = "\n".join(logs)
    diags = parse_diagnostics(full_log)
    await _stage(on_stage, "sim", "done")
    sig_count = len(vcd_data.get("signals") or [])
    message = f"Simulated {top} with {simulator}: captured {sig_count} signals."
    await _emit(logs, on_line, message)
    return SimResult(
        True,
        message,
        vcd=vcd_data,
        errors=diags["errors"],
        warnings=diags["warnings"],
        logs=logs,
        top=top,
        stop_time_ns=stop_ns,
        simulator=simulator,
    )


def _failed(
    logs: list[str],
    message: str,
    *,
    source_map: dict[int, tuple[str, int]] | None = None,
    top: str | None = None,
    board: str = DEFAULT_BOARD_ID,
    limits: dict | None = None,
) -> BuildResult:
    full = "\n".join(logs)
    diags = parse_diagnostics(full, source_map=source_map)
    return BuildResult(
        False,
        message,
        stats=parse_stats(full, limits=limits),
        errors=diags["errors"],
        warnings=diags["warnings"],
        logs=logs,
        top=top,
        board=board,
    )


def _cancelled(
    logs: list[str],
    *,
    source_map: dict[int, tuple[str, int]] | None = None,
    top: str | None = None,
    board: str = DEFAULT_BOARD_ID,
    limits: dict | None = None,
) -> BuildResult:
    full = "\n".join(logs)
    diags = parse_diagnostics(full, source_map=source_map)
    return BuildResult(
        False,
        "Build cancelled.",
        stats=parse_stats(full, limits=limits),
        errors=diags["errors"],
        warnings=diags["warnings"],
        logs=logs,
        cancelled=True,
        top=top,
        board=board,
    )


def _sim_failed(logs: list[str], message: str, top: str | None, stop_ns: int, simulator: str) -> SimResult:
    full = "\n".join(logs)
    diags = parse_diagnostics(full)
    return SimResult(
        False,
        message,
        errors=diags["errors"],
        warnings=diags["warnings"],
        logs=logs,
        top=top,
        stop_time_ns=stop_ns,
        simulator=simulator,
    )


def _sim_cancelled(logs: list[str], top: str | None, stop_ns: int, simulator: str) -> SimResult:
    full = "\n".join(logs)
    diags = parse_diagnostics(full)
    return SimResult(
        False,
        "Simulation cancelled.",
        errors=diags["errors"],
        warnings=diags["warnings"],
        logs=logs,
        top=top,
        stop_time_ns=stop_ns,
        simulator=simulator,
        cancelled=True,
    )


def _ys(path: Path) -> str:
    return '"' + path.as_posix().replace('"', "") + '"'
