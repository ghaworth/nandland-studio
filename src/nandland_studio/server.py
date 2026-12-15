"""Localhost FastAPI studio: projects, build, simulate, flash, board monitor, and live WebSocket."""

from __future__ import annotations

import asyncio
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal
from urllib.parse import urlparse

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from nandland_studio import telemetry
from nandland_studio.boards import DEFAULT_BOARD_ID, BoardProfile, get_board, list_boards
from nandland_studio.flasher import (
    FlashError,
    detect_channel_a,
    detect_usb_fpga,
    erase_with_openfpgaloader,
    find_openfpgaloader,
    open_transport,
    program_with_dfu_util,
    program_with_openfpgaloader,
)
from nandland_studio.serial_bridge.uart_ws import BAUD_RATES, UartBridge, find_uart_port
from nandland_studio.toolchain.floorplan import load_build_floorplan
from nandland_studio.toolchain.schematic import parse_rtl_schematic
from nandland_studio.toolchain.paths import (
    build_dir,
    project_dir,
    projects_root,
    resource_root,
    validate_project_name,
)
from nandland_studio.toolchain.pcf_filter import (
    design_ports,
    detect_top,
    is_pcf_name,
    is_testbench_name,
    language_of,
    list_modules,
    master_pins,
    unmapped_ports,
)
from nandland_studio.toolchain.runner import build_project, simulate_project
from nandland_studio.updater import check_for_update, download_and_launch_installer

_NAME = re.compile(r"^[A-Za-z_][\w.\-]*\.(?:v|sv|vhd|vhdl|pcf|lpf|cst)$")
_LOCAL_HOSTS = {"127.0.0.1", "localhost", "::1", "testserver"}
_PULLUP_PREFIXES = ("i_switch_", "io_pmod_", "i_uart_rx")
_TEMPLATE_TITLES = {
    "blinky_verilog.v": "Verilog Blinky",
    "blinky_vhdl.vhd": "VHDL-2008 Blinky",
    "sevenseg_vhdl.vhd": "VHDL-2008 7-Segment",
    "uart_loopback.v": "UART Loopback",
    "blinky_vhdl_tb.vhd": "VHDL-2008 Blinky Testbench (Sim)",
    "blinky_verilog_tb.v": "Verilog Blinky Testbench (Sim)",
}


def web_dir() -> Path:
    import sys

    here = Path(__file__).resolve().parent / "web"
    if getattr(sys, "frozen", False):
        bundled = Path(getattr(sys, "_MEIPASS")) / "nandland_studio" / "web"
        if bundled.exists():
            return bundled
    return here


def _host_allowed(raw_host: str | None) -> bool:
    if not raw_host:
        return True
    host = raw_host.strip()
    if host.startswith("["):
        end = host.find("]")
        hostname = host[1:end] if end != -1 else host
    else:
        hostname = host.split(":", 1)[0]
    return hostname.lower() in _LOCAL_HOSTS


def _origin_allowed(raw_origin: str | None) -> bool:
    if not raw_origin:
        return True
    parsed = urlparse(raw_origin)
    if parsed.scheme not in {"http", "https"}:
        return False
    return (parsed.hostname or "").lower() in _LOCAL_HOSTS


class Hub:
    def __init__(self) -> None:
        self.clients: set[WebSocket] = set()

    async def broadcast(self, message: dict) -> None:
        dead: list[WebSocket] = []
        for socket in list(self.clients):
            try:
                await socket.send_json(message)
            except Exception:
                dead.append(socket)
        for socket in dead:
            self.clients.discard(socket)


class BoardMonitor:
    """Poll FT2232H Channel A/B presence in one place and pause D2XX probing while flashing."""

    def __init__(self, hub: Hub) -> None:
        self.hub = hub
        self.flashing = False
        self.state: dict = {
            "detected": False,
            "label": "Disconnected",
            "uart_port": None,
            "mpsse": False,
            "detail": "",
        }

    def _probe_sync(self) -> dict:
        port = None
        try:
            port = find_uart_port()
        except Exception:
            port = None
        mpsse = False
        detail = ""
        if not self.flashing:
            try:
                mpsse, detail = detect_channel_a()
            except Exception:
                mpsse, detail = False, ""
            if not mpsse and not port:
                try:
                    usb_ok, usb_detail = detect_usb_fpga()
                    if usb_ok:
                        mpsse, detail = True, usb_detail
                except Exception:
                    pass
        else:
            mpsse = bool(self.state.get("mpsse"))
            detail = str(self.state.get("detail") or "")
        detected = bool(port or mpsse)
        return {
            "detected": detected,
            "label": "FPGA Board Detected" if detected else "Disconnected",
            "uart_port": port,
            "mpsse": mpsse,
            "detail": detail,
        }

    async def poll_once(self, *, broadcast_if_changed: bool = True) -> dict:
        fresh = await asyncio.to_thread(self._probe_sync)
        changed = fresh != self.state
        self.state = fresh
        if changed and broadcast_if_changed:
            await self.hub.broadcast({"type": "board", **fresh})
        return fresh

    async def run(self) -> None:
        try:
            while True:
                if self.hub.clients and not self.flashing:
                    await self.poll_once(broadcast_if_changed=True)
                await asyncio.sleep(2.0)
        except asyncio.CancelledError:
            raise


class AutoExitWatcher:
    """Gracefully shut down the local server shortly after the last browser window closes."""

    def __init__(self, hub: Hub, *, grace_s: float = 5.0) -> None:
        self.hub = hub
        self.grace_s = grace_s
        self.enabled = False
        self.had_client = False
        self._handle: asyncio.TimerHandle | None = None

    def cancel(self) -> None:
        if self._handle is not None:
            self._handle.cancel()
            self._handle = None

    def on_connect(self) -> None:
        self.had_client = True
        self.cancel()

    def on_disconnect(self) -> None:
        if not self.enabled or not self.had_client or self.hub.clients:
            return
        self.cancel()
        loop = asyncio.get_running_loop()
        self._handle = loop.call_later(self.grace_s, self._maybe_exit)

    def _is_busy(self) -> bool:
        return bool(board_monitor.flashing or build_lock.locked())

    def _trigger_exit(self) -> None:
        import os
        import signal

        try:
            os.kill(os.getpid(), signal.SIGTERM)
        except Exception:
            os._exit(0)

    def _maybe_exit(self) -> None:
        self._handle = None
        if not self.enabled or self.hub.clients:
            return
        if self._is_busy():
            loop = asyncio.get_running_loop()
            self._handle = loop.call_later(2.0, self._maybe_exit)
            return
        self._trigger_exit()


hub = Hub()
auto_exit = AutoExitWatcher(hub)
uart = UartBridge(hub)
board_monitor = BoardMonitor(hub)
build_lock = asyncio.Lock()
_active_cancel: asyncio.Event | None = None


@asynccontextmanager
async def lifespan(_app: FastAPI):
    uart_task = asyncio.create_task(uart.run())
    board_task = asyncio.create_task(board_monitor.run())
    try:
        yield
    finally:
        for task in (uart_task, board_task):
            task.cancel()
        for task in (uart_task, board_task):
            try:
                await task
            except asyncio.CancelledError:
                pass


app = FastAPI(title="Nandland Studio", lifespan=lifespan)
app.state.token = secrets.token_urlsafe(24)


@app.middleware("http")
async def localhost_security(request: Request, call_next):
    if not _host_allowed(request.headers.get("host")):
        return JSONResponse({"detail": "Host not allowed"}, status_code=403)
    if not _origin_allowed(request.headers.get("origin")):
        return JSONResponse({"detail": "Cross-origin requests are not allowed"}, status_code=403)
    if request.method in {"POST", "PUT", "DELETE", "PATCH"} and request.url.path.startswith("/api/"):
        supplied = request.headers.get("x-studio-token") or ""
        if not secrets.compare_digest(supplied, app.state.token):
            return JSONResponse({"detail": "Missing or invalid studio session token"}, status_code=403)
    return await call_next(request)


class ProjectRequest(BaseModel):
    action: Literal[
        "list",
        "load",
        "save",
        "new",
        "rename",
        "delete",
        "templates",
        "template",
        "projects",
        "create_project",
        "delete_project",
        "open_folder",
        "meta",
    ]
    project: str = "default"
    name: str | None = None
    new_name: str | None = None
    content: str | None = None
    template: str | None = None
    replace: bool = False
    top: str | None = None
    pullups: list[str] | None = None
    board: str | None = None


class SourceFile(BaseModel):
    name: str
    content: str


class BuildRequest(BaseModel):
    files: list[SourceFile] = Field(min_length=1)
    top: str | None = None
    project: str = "default"
    pullups: list[str] | None = None
    board: str | None = None


class SimulateRequest(BaseModel):
    files: list[SourceFile] = Field(min_length=1)
    top: str | None = None
    project: str = "default"
    stop_time_ns: int = 2000


class FlashRequest(BaseModel):
    bin_file: str | None = None
    project: str = "default"
    board: str | None = None
    action: Literal["program", "erase"] = "program"
    sectors: int = 1


class PinoutRequest(BaseModel):
    files: list[SourceFile] = Field(default_factory=list)
    top: str | None = None
    project: str = "default"
    pullups: list[str] | None = None
    board: str | None = None


def _resolve_project(project: str) -> str:
    try:
        return validate_project_name(project)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


def _safe_name(name: str, project: str = "default") -> Path:
    if not name or not _NAME.fullmatch(name):
        raise HTTPException(status_code=400, detail="File name must be a Verilog or VHDL source")
    root = project_dir(_resolve_project(project)).resolve()
    path = (root / name).resolve()
    try:
        path.relative_to(root)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid file path") from exc
    return path


def _meta_path(project: str) -> Path:
    return project_dir(_resolve_project(project)) / "project.json"


def _resolve_board(board_id: str | None) -> BoardProfile:
    try:
        return get_board(board_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


def _load_meta(project: str) -> dict:
    path = _meta_path(project)
    default = {"top": None, "pullups": [], "board": DEFAULT_BOARD_ID}
    if not path.is_file():
        return default
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            return default
        pullups = data.get("pullups")
        board_id = data.get("board")
        try:
            board_id = get_board(board_id).id
        except ValueError:
            board_id = DEFAULT_BOARD_ID
        return {
            "top": data.get("top") if isinstance(data.get("top"), str) else None,
            "pullups": [str(p) for p in pullups] if isinstance(pullups, list) else [],
            "board": board_id,
        }
    except Exception:
        return default


def _save_meta(project: str, meta: dict) -> dict:
    board = _resolve_board(meta.get("board"))
    clean = {
        "top": meta.get("top") if isinstance(meta.get("top"), str) and meta.get("top") else None,
        "pullups": sorted({str(p) for p in (meta.get("pullups") or []) if isinstance(p, str) and p}),
        "board": board.id,
    }
    _meta_path(project).write_text(json.dumps(clean, indent=2) + "\n", encoding="utf-8", newline="\n")
    return clean


def _list_projects() -> list[str]:
    project_dir("default")
    root = projects_root()
    names = [p.name for p in sorted(root.iterdir()) if p.is_dir() and not p.name.startswith(".")]
    if "default" not in names:
        names.insert(0, "default")
    return names


def _templates() -> list[dict]:
    folder = resource_root() / "templates"
    items: list[dict] = []

    catalog_path = folder / "tutorials" / "catalog.json"
    if catalog_path.is_file():
        try:
            raw = json.loads(catalog_path.read_text(encoding="utf-8"))
        except Exception:
            raw = []
        for entry in raw:
            if not isinstance(entry, dict) or not entry.get("id"):
                continue
            has_build = bool(entry.get("has_build", True))
            has_sim = bool(entry.get("has_sim", False))
            items.append({
                "id": entry["id"],
                "step": entry.get("step"),
                "title": entry.get("title") or entry["id"],
                "file": entry.get("active_file") or (entry.get("files") or [""])[0],
                "files": list(entry.get("files") or []),
                "language": entry.get("language") or "verilog",
                "category": "tutorial",
                "kind": "design" if has_build else "testbench",
                "has_build": has_build,
                "has_sim": has_sim,
                "sim_stop_ns": int(entry.get("sim_stop_ns") or 2000),
                "summary": entry.get("summary") or "",
                "lesson_url": entry.get("lesson_url") or "",
            })

    for path in sorted(folder.glob("*")):
        if not path.is_file() or path.suffix.lower() not in {".v", ".sv", ".vhd", ".vhdl"}:
            continue
        language = "vhdl" if path.suffix.lower() in {".vhd", ".vhdl"} else "verilog"
        is_tb = path.stem.lower().endswith("_tb")
        items.append({
            "id": path.stem,
            "step": None,
            "title": _TEMPLATE_TITLES.get(path.name, path.stem),
            "file": path.name,
            "files": [path.name],
            "language": language,
            "category": "starter",
            "kind": "testbench" if is_tb else "design",
            "has_build": not is_tb,
            "has_sim": is_tb,
            "sim_stop_ns": 2000,
            "summary": "",
            "lesson_url": "",
        })
    return items


def _load_template_pack(template_id: str) -> tuple[dict, list[tuple[str, str]]]:
    for item in _templates():
        if item["id"] == template_id or item["file"] == template_id:
            if item.get("category") == "tutorial":
                pack_dir = resource_root() / "templates" / "tutorials" / item["id"]
                loaded = [
                    (fname, (pack_dir / fname).read_text(encoding="utf-8"))
                    for fname in item["files"]
                    if (pack_dir / fname).is_file()
                ]
                if loaded:
                    return item, loaded
            else:
                path = resource_root() / "templates" / item["file"]
                if path.is_file():
                    return item, [(path.name, path.read_text(encoding="utf-8"))]
    raise HTTPException(status_code=404, detail="Unknown template")


def _parse_hex_payload(raw: str) -> bytes:
    cleaned = re.sub(r"0x", "", raw, flags=re.IGNORECASE)
    cleaned = re.sub(r"[,;\s]+", " ", cleaned).strip()
    if not cleaned:
        return b""
    tokens = cleaned.split(" ")
    out = bytearray()
    for tok in tokens:
        if len(tok) % 2 == 1:
            tok = "0" + tok
        try:
            out.extend(bytes.fromhex(tok))
        except ValueError as exc:
            raise ValueError(f"Invalid hex byte '{tok}'") from exc
    return bytes(out)


@app.get("/")
def index() -> HTMLResponse:
    html = (web_dir() / "index.html").read_text(encoding="utf-8")
    meta_tag = f'<meta name="studio-token" content="{app.state.token}">'
    if "</head>" in html:
        html = html.replace("</head>", f"  {meta_tag}\n</head>", 1)
    else:
        html = meta_tag + html
    return HTMLResponse(html, headers={"Cache-Control": "no-store"})


@app.get("/favicon.ico")
def favicon():
    ico = web_dir() / "favicon.ico"
    if ico.is_file():
        return FileResponse(ico, media_type="image/x-icon")
    raise HTTPException(status_code=404, detail="Favicon not found")


@app.post("/api/shutdown")
async def api_shutdown() -> dict:
    """Gracefully stop the background studio server when requested by an authenticated UI session."""
    import os
    import signal

    def _stop() -> None:
        try:
            os.kill(os.getpid(), signal.SIGTERM)
        except Exception:
            os._exit(0)

    loop = asyncio.get_running_loop()
    loop.call_later(0.25, _stop)
    return {"ok": True, "message": "Shutting down studio server"}


@app.get("/api/telemetry")
async def api_telemetry_get() -> dict:
    return {"enabled": telemetry.is_enabled()}


@app.post("/api/telemetry")
async def api_telemetry_set(body: dict) -> dict:
    return telemetry.set_enabled(bool(body.get("enabled", True)))


@app.get("/api/boards")
def boards() -> dict:
    return {
        "boards": [item.to_dict() for item in list_boards()],
        "default": DEFAULT_BOARD_ID,
        "openfpgaloader_available": find_openfpgaloader() is not None,
    }


@app.get("/api/floorplan")
def floorplan(project: str = "default") -> dict:
    proj = _resolve_project(project)
    bdir = build_dir(proj)
    meta = _load_meta(proj)
    board = get_board(meta.get("board"))
    return {"floorplan": load_build_floorplan(bdir, family=board.family)}


@app.get("/api/schematic")
def schematic(project: str = "default") -> dict:
    proj = _resolve_project(project)
    bdir = build_dir(proj)
    rtl = bdir / "rtl.json"
    if not rtl.is_file():
        return {"schematic": None}
    meta = _load_meta(proj)
    return {"schematic": parse_rtl_schematic(rtl.read_text(encoding="utf-8", errors="replace"), top=meta.get("top"))}


@app.get("/api/board")
async def board() -> dict:
    if board_monitor.flashing:
        return dict(board_monitor.state)
    return await board_monitor.poll_once(broadcast_if_changed=False)


@app.get("/api/update/check")
async def update_check(force: bool = False) -> dict:
    return await asyncio.to_thread(check_for_update, force=force)


@app.post("/api/update/apply")
async def update_apply() -> dict:
    if build_lock.locked():
        raise HTTPException(status_code=409, detail="Wait for the active build or flash to finish before updating.")
    info = await asyncio.to_thread(check_for_update, force=True)
    if not info.get("ok"):
        raise HTTPException(status_code=502, detail=info.get("error") or "Could not reach GitHub Releases.")
    if not info.get("update_available"):
        return {"ok": True, "installing": False, "up_to_date": True, "version": info.get("current_version")}
    if not info.get("can_auto_install"):
        return {
            "ok": True,
            "installing": False,
            "release_url": info.get("release_url"),
            "asset_url": info.get("asset_url"),
            "version": info.get("latest_version"),
        }
    try:
        await asyncio.to_thread(
            download_and_launch_installer,
            str(info["asset_url"]),
            str(info["asset_name"]),
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Update failed: {exc}") from exc

    loop = asyncio.get_running_loop()
    loop.call_later(0.6, os._exit, 0)
    return {"ok": True, "installing": True, "version": info.get("latest_version")}


def _project_pcf_text(
    proj: str,
    profile: BoardProfile,
    files: list[tuple[str, str]] | None = None,
) -> tuple[str, list[str]]:
    """Return (pcf_text, custom_pcf_names). Uses project .pcf file(s) if present, else board master."""
    if files is not None:
        pcf_files = [(name, content) for name, content in files if is_pcf_name(name)]
        if pcf_files:
            return "\n".join(content for _n, content in pcf_files), [n for n, _c in pcf_files]
    else:
        root = project_dir(proj)
        disk_pcfs = sorted(p for p in root.iterdir() if p.is_file() and is_pcf_name(p.name))
        if disk_pcfs:
            return (
                "\n".join(p.read_text(encoding="utf-8", errors="replace") for p in disk_pcfs),
                [p.name for p in disk_pcfs],
            )
    return profile.pcf_path().read_text(encoding="utf-8"), []


def _pinout_groups(
    profile: BoardProfile,
    pullups: set[str] | None = None,
    pcf_text: str | None = None,
) -> list[dict]:
    text = pcf_text if pcf_text is not None else profile.pcf_path().read_text(encoding="utf-8")
    pullup_set = {p.lower() for p in (pullups or set())}
    groups: list[dict] = []
    current = {"name": "Pins", "pins": []}
    known = {name: pin for name, pin in master_pins(text)}
    for line in text.splitlines():
        stripped = line.strip()
        if stripped.startswith("#"):
            if current["pins"]:
                groups.append(current)
            current = {"name": stripped.lstrip("#").strip(), "pins": []}
            continue
        match = re.match(
            r"set_io\s+((?:-\S+(?:\s+(?:yes|no|1|0))?\s+)*)([A-Za-z_][\w\[\]]*)\s+([A-Za-z0-9]+)",
            stripped,
        )
        if match and match.group(2) in known:
            flags = (match.group(1) or "").lower()
            port = match.group(2)
            raw_pin = match.group(3)
            lower = port.lower()
            pcf_pullup = bool(re.search(r"-pullup\s+(?:yes|1)\b", flags))
            current["pins"].append({
                "port": port,
                "pin": int(raw_pin) if raw_pin.isdigit() else raw_pin,
                "used": False,
                "pullup": pcf_pullup or (lower in pullup_set),
                "pullup_eligible": any(lower.startswith(pref) for pref in profile.pullup_prefixes),
            })
    if current["pins"]:
        groups.append(current)
    return groups


def _mark_used(groups: list[dict], files: list[tuple[str, str]], top: str | None = None) -> list[dict]:
    used = {name.lower() for name in design_ports(files, top=top)}
    for group in groups:
        for pin in group["pins"]:
            pin["used"] = pin["port"].lower() in used
    return groups


@app.get("/api/pinout")
def pinout(project: str = "default", board: str | None = None) -> dict:
    proj = _resolve_project(project)
    meta = _load_meta(proj)
    profile = _resolve_board(board or meta["board"])
    pcf_text, custom_pcf = _project_pcf_text(proj, profile)
    return {
        "board": profile.to_dict(),
        "groups": _pinout_groups(profile, set(meta["pullups"]), pcf_text=pcf_text),
        "modules": [],
        "detected_top": None,
        "unmapped": [],
        "custom_pcf": custom_pcf,
    }


@app.post("/api/pinout")
def pinout_for_design(body: PinoutRequest) -> dict:
    proj = _resolve_project(body.project)
    all_files = [(item.name, item.content) for item in body.files]
    hdl_files = [item for item in all_files if not is_pcf_name(item[0])]
    meta = _load_meta(proj)
    profile = _resolve_board(body.board or meta["board"])
    pullups = set(body.pullups if body.pullups is not None else meta["pullups"])
    design_files = [item for item in hdl_files if not is_testbench_name(item[0])] or hdl_files
    modules = list_modules(hdl_files)
    detected_top: str | None = None
    langs = set()
    for name, _content in design_files:
        try:
            langs.add(language_of(name))
        except ValueError:
            pass
    if len(langs) == 1 and design_files:
        try:
            detected_top = detect_top(design_files, next(iter(langs)), prefer_testbench=False)
        except ValueError:
            detected_top = None
    chosen_top = body.top or detected_top
    pcf_text, custom_pcf = _project_pcf_text(proj, profile, files=all_files)
    unmapped = unmapped_ports(design_files, pcf_text, top=chosen_top) if design_files else []
    groups = _mark_used(_pinout_groups(profile, pullups, pcf_text=pcf_text), design_files, top=chosen_top)
    return {
        "board": profile.to_dict(),
        "groups": groups,
        "modules": modules,
        "detected_top": detected_top,
        "unmapped": unmapped,
        "custom_pcf": custom_pcf,
    }


@app.post("/api/project/files")
def project_files(body: ProjectRequest) -> dict:
    proj = _resolve_project(body.project)

    if body.action == "projects":
        return {"projects": _list_projects(), "project": proj}

    if body.action == "create_project":
        target = _resolve_project(body.name or body.project)
        project_dir(target)
        if body.board:
            _save_meta(target, {"top": None, "pullups": [], "board": body.board})
        return {"ok": True, "project": target, "projects": _list_projects()}

    if body.action == "delete_project":
        target = _resolve_project(body.name or body.project)
        if target == "default":
            raise HTTPException(status_code=400, detail="The default project cannot be deleted.")
        folder = projects_root() / target
        if not folder.is_dir():
            raise HTTPException(status_code=404, detail="Project not found")
        shutil.rmtree(folder)
        return {"ok": True, "project": "default", "projects": _list_projects()}

    if body.action == "open_folder":
        folder = project_dir(proj)
        try:
            if sys.platform == "win32":
                subprocess.Popen(["explorer.exe", str(folder)])
            elif sys.platform == "darwin":
                subprocess.Popen(["open", str(folder)])
            else:
                subprocess.Popen(["xdg-open", str(folder)])
        except OSError as exc:
            raise HTTPException(status_code=500, detail=f"Could not open folder: {exc}") from exc
        return {"ok": True, "path": str(folder)}

    if body.action == "templates":
        return {"templates": _templates()}

    if body.action == "template":
        item, loaded = _load_template_pack(body.template or "")
        telemetry.track(
            "tutorial_opened",
            language=item.get("language"),
            detail=item.get("id"),
        )
        root = project_dir(proj)
        if body.replace:
            for existing in list(root.iterdir()):
                if existing.is_file() and _NAME.fullmatch(existing.name):
                    existing.unlink()
            existing_meta = _load_meta(proj)
            _save_meta(proj, {"top": None, "pullups": [], "board": existing_meta["board"]})
        written: list[dict[str, str]] = []
        for fname, content in loaded:
            dest = _safe_name(fname, proj)
            dest.write_text(content, encoding="utf-8", newline="\n")
            written.append({"name": dest.name, "content": content})
        active_name = item["file"]
        active_entry = next((w for w in written if w["name"] == active_name), written[0])
        return {
            "name": active_entry["name"],
            "content": active_entry["content"],
            "files": written,
            "language": item["language"],
            "has_build": item["has_build"],
            "has_sim": item["has_sim"],
            "sim_stop_ns": item["sim_stop_ns"],
            "project": proj,
        }

    if body.action == "list":
        root = project_dir(proj)
        files = []
        for path in sorted(root.iterdir()):
            if path.is_file() and _NAME.fullmatch(path.name):
                files.append({"name": path.name, "bytes": path.stat().st_size})
        meta = _load_meta(proj)
        profile = _resolve_board(meta["board"])
        bin_path = build_dir(proj) / profile.bitstream_filename
        if not bin_path.is_file():
            for alt in ("top.bin", "top.bit", "top.fs"):
                cand = build_dir(proj) / alt
                if cand.is_file():
                    bin_path = cand
                    break
        has_bin = bin_path.is_file()
        return {
            "files": files,
            "project": proj,
            "projects": _list_projects(),
            "meta": meta,
            "has_bitstream": has_bin,
            "bin_file": bin_path.name if has_bin else profile.bitstream_filename,
            "bin_size": bin_path.stat().st_size if has_bin else 0,
        }

    if body.action == "load":
        path = _safe_name(body.name or "", proj)
        if not path.exists():
            raise HTTPException(status_code=404, detail="File not found")
        return {"name": path.name, "content": path.read_text(encoding="utf-8"), "project": proj}

    if body.action == "new":
        path = _safe_name(body.name or "", proj)
        if path.exists():
            raise HTTPException(status_code=409, detail=f"{path.name} already exists")
        starter = body.content
        if starter is None:
            stem = re.sub(r"[^A-Za-z0-9_]", "_", path.stem) or "module_name"
            if path.suffix.lower() == ".pcf":
                meta = _load_meta(proj)
                profile = _resolve_board(body.board or meta["board"])
                master_body = profile.pcf_path().read_text(encoding="utf-8")
                starter = (
                    f"# Custom pin constraints for {profile.name} ({profile.part_number}).\n"
                    "# While this .pcf file is in your project, Studio uses it instead of the built-in board master.\n"
                    "# Delete this file anytime to go back to the default board constraints.\n\n"
                    f"{master_body}"
                )
            elif path.suffix.lower() in {".vhd", ".vhdl"}:
                starter = (
                    "library ieee;\n"
                    "use ieee.std_logic_1164.all;\n\n"
                    f"entity {stem} is\n"
                    "  port (\n"
                    "    i_Clk   : in  std_logic;\n"
                    "    o_LED_1 : out std_logic\n"
                    "  );\n"
                    f"end entity {stem};\n\n"
                    f"architecture rtl of {stem} is\n"
                    "begin\n"
                    "  o_LED_1 <= '0';\n"
                    "end architecture rtl;\n"
                )
            else:
                starter = (
                    f"module {stem} (\n"
                    "    input  wire i_Clk,\n"
                    "    output wire o_LED_1\n"
                    ");\n"
                    "    assign o_LED_1 = 1'b0;\n"
                    "endmodule\n"
                )
        path.write_text(starter, encoding="utf-8", newline="\n")
        return {"ok": True, "name": path.name, "content": starter, "project": proj}

    if body.action == "save":
        path = _safe_name(body.name or "", proj)
        if body.content is None:
            raise HTTPException(status_code=400, detail="Missing file content")
        path.write_text(body.content, encoding="utf-8", newline="\n")
        return {"ok": True, "name": path.name, "project": proj}

    if body.action == "rename":
        src = _safe_name(body.name or "", proj)
        dst = _safe_name(body.new_name or "", proj)
        if not src.is_file():
            raise HTTPException(status_code=404, detail="File not found")
        if dst.exists() and dst.resolve() != src.resolve():
            raise HTTPException(status_code=409, detail=f"{dst.name} already exists")
        src.rename(dst)
        return {"ok": True, "old_name": src.name, "name": dst.name, "project": proj}

    if body.action == "delete":
        path = _safe_name(body.name or "", proj)
        if not path.is_file():
            raise HTTPException(status_code=404, detail="File not found")
        path.unlink()
        return {"ok": True, "name": path.name, "project": proj}

    if body.action == "meta":
        meta = _load_meta(proj)
        if body.top is not None:
            meta["top"] = body.top.strip() or None
        if body.pullups is not None:
            meta["pullups"] = body.pullups
        if body.board is not None:
            meta["board"] = _resolve_board(body.board).id
        saved = _save_meta(proj, meta)
        return {"ok": True, "meta": saved, "project": proj}

    raise HTTPException(status_code=400, detail="Unknown action")


@app.post("/api/build")
async def api_build(body: BuildRequest) -> dict:
    global _active_cancel
    proj = _resolve_project(body.project)
    if build_lock.locked():
        raise HTTPException(status_code=409, detail="A build, simulation, or flash operation is already in progress.")

    async def on_line(line: str) -> None:
        await hub.broadcast({"type": "log", "line": line})

    async def on_stage(stage: str, status: str) -> None:
        await hub.broadcast({"type": "stage", "stage": stage, "status": status})

    async with build_lock:
        files: list[tuple[str, str]] = []
        for item in body.files:
            path = _safe_name(item.name, proj)
            path.write_text(item.content, encoding="utf-8", newline="\n")
            files.append((path.name, item.content))
        meta = _load_meta(proj)
        profile = _resolve_board(body.board or meta["board"])
        pullups = set(body.pullups if body.pullups is not None else meta["pullups"])
        if body.top is not None or body.pullups is not None or body.board is not None:
            _save_meta(proj, {
                "top": body.top if body.top is not None else meta["top"],
                "pullups": list(pullups),
                "board": profile.id,
            })
        cancel_event = asyncio.Event()
        _active_cancel = cancel_event
        try:
            result = await build_project(
                files,
                body.top,
                build_dir(proj),
                on_line,
                on_stage=on_stage,
                cancel_event=cancel_event,
                pullups=pullups,
                board_id=profile.id,
            )
        finally:
            _active_cancel = None
    build_lang = "vhdl" if any(name.lower().endswith((".vhd", ".vhdl")) for name, _ in files) else "verilog"
    telemetry.track("build", board=profile.id, family=profile.family, language=build_lang, ok=result.ok)
    return result.to_dict()


@app.post("/api/build/cancel")
async def api_build_cancel() -> dict:
    if _active_cancel is not None:
        _active_cancel.set()
        return {"ok": True, "cancelled": True}
    return {"ok": True, "cancelled": False}


@app.post("/api/simulate")
async def api_simulate(body: SimulateRequest) -> dict:
    global _active_cancel
    proj = _resolve_project(body.project)
    if build_lock.locked():
        raise HTTPException(status_code=409, detail="A build, simulation, or flash operation is already in progress.")

    async def on_line(line: str) -> None:
        await hub.broadcast({"type": "log", "line": line})

    async def on_stage(stage: str, status: str) -> None:
        await hub.broadcast({"type": "stage", "stage": stage, "status": status})

    async with build_lock:
        files: list[tuple[str, str]] = []
        for item in body.files:
            path = _safe_name(item.name, proj)
            path.write_text(item.content, encoding="utf-8", newline="\n")
            files.append((path.name, item.content))
        cancel_event = asyncio.Event()
        _active_cancel = cancel_event
        try:
            result = await simulate_project(
                files,
                body.top,
                build_dir(proj),
                stop_time_ns=body.stop_time_ns,
                on_line=on_line,
                on_stage=on_stage,
                cancel_event=cancel_event,
            )
        finally:
            _active_cancel = None
    sim_lang = "vhdl" if any(name.lower().endswith((".vhd", ".vhdl")) for name, _ in files) else "verilog"
    telemetry.track("simulate", language=sim_lang, ok=result.ok)
    return result.to_dict()


@app.post("/api/flash")
async def api_flash(body: FlashRequest | None = None) -> dict:
    req = body or FlashRequest()
    proj = _resolve_project(req.project)
    if build_lock.locked():
        raise HTTPException(status_code=409, detail="A build, simulation, or flash operation is already in progress.")

    bdir = build_dir(proj).resolve()
    meta = _load_meta(proj)
    profile = _resolve_board(req.board or meta["board"])
    bitstream_path: Path | None = None
    bitstream_bytes = b""
    if req.action == "program":
        name = req.bin_file or profile.bitstream_filename
        if name == "top.bin" and not (bdir / name).exists() and (bdir / profile.bitstream_filename).exists():
            name = profile.bitstream_filename
        if Path(name).name != name or not name.endswith((".bin", ".bit", ".fs")):
            raise HTTPException(status_code=400, detail="bin_file must be a bitstream file name inside the build directory")
        path = (bdir / name).resolve()
        try:
            path.relative_to(bdir)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="Invalid bitstream path") from exc
        if not path.exists():
            return {"ok": False, "message": "No bitstream yet. Synthesize the design first."}
        bitstream_path = path
        bitstream_bytes = path.read_bytes()

    loop = asyncio.get_running_loop()

    def progress(percent: int, note: str = "") -> None:
        asyncio.run_coroutine_threadsafe(
            hub.broadcast({"type": "flash", "percent": percent, "note": note}),
            loop,
        )

    def log_line(line: str) -> None:
        asyncio.run_coroutine_threadsafe(
            hub.broadcast({"type": "log", "line": line}),
            loop,
        )

    def work() -> dict:
        if profile.flash_driver == "dfu":
            if req.action == "erase":
                raise FlashError(
                    f"{profile.name} uses a USB DFU bootloader that overwrites the gateware slot directly — "
                    "no separate erase step is needed. Just click Build & Flash."
                )
            assert bitstream_path is not None
            return program_with_dfu_util(
                bitstream_path,
                vid_pid=profile.dfu_vid_pid,
                board_name=profile.name,
                progress=progress,
                on_line=log_line,
            )
        if profile.flash_driver == "openfpgaloader":
            board_arg = profile.openfpgaloader_board or profile.id
            if req.action == "erase":
                return erase_with_openfpgaloader(
                    board_arg=board_arg,
                    board_name=profile.name,
                    extra_args=profile.openfpgaloader_args,
                    progress=progress,
                    on_line=log_line,
                )
            assert bitstream_path is not None
            return program_with_openfpgaloader(
                bitstream_path,
                board_arg=board_arg,
                board_name=profile.name,
                extra_args=profile.openfpgaloader_args,
                progress=progress,
                on_line=log_line,
            )
        transport = open_transport()
        try:
            from nandland_studio.flasher.spi_flash import FlashProgrammer

            prog = FlashProgrammer(transport, progress=progress)
            if req.action == "erase":
                return prog.erase_flash(sectors=req.sectors)
            return prog.program_and_verify(bitstream_bytes)
        finally:
            transport.close()

    async with build_lock:
        board_monitor.flashing = True
        await hub.broadcast({"type": "stage", "stage": "flash", "status": "running"})
        try:
            info = await asyncio.to_thread(work)
        except (FlashError, OSError) as exc:
            await hub.broadcast({"type": "stage", "stage": "flash", "status": "error"})
            await hub.broadcast({"type": "log", "line": f"ERROR: {exc}"})
            if req.action == "program":
                telemetry.track("flash", board=profile.id, family=profile.family, ok=False)
            return {"ok": False, "message": str(exc)}
        finally:
            board_monitor.flashing = False

    await hub.broadcast({"type": "stage", "stage": "flash", "status": "done"})
    if req.action == "erase":
        await hub.broadcast({"type": "log", "line": f"Erased {info['sectors_erased']} flash sector(s) ({info['jedec_name']})."})
    else:
        telemetry.track("flash", board=profile.id, family=profile.family, ok=True)
        await hub.broadcast({"type": "log", "line": f"Flash verified {info['bytes']} bytes, CDONE high ({info['jedec_name']})."})
    return {"ok": True, **info}


@app.websocket("/ws/stream")
async def stream(socket: WebSocket) -> None:
    if not _host_allowed(socket.headers.get("host")) or not _origin_allowed(socket.headers.get("origin")):
        await socket.close(code=1008)
        return
    token = socket.query_params.get("token") or ""
    if not secrets.compare_digest(token, app.state.token):
        await socket.close(code=1008)
        return

    await socket.accept()
    hub.clients.add(socket)
    auto_exit.on_connect()
    try:
        await socket.send_json({"type": "hello", "baud": uart.baud})
        await socket.send_json(uart.status_message())
        await socket.send_json({"type": "board", **board_monitor.state})
        while True:
            raw = await socket.receive_text()
            try:
                message = json.loads(raw)
            except json.JSONDecodeError:
                await socket.send_json({"type": "log", "line": "Ignored malformed WebSocket frame."})
                continue
            if not isinstance(message, dict):
                continue
            kind = message.get("type")
            if kind == "ping":
                await socket.send_json({"type": "pong"})
            elif kind == "baud":
                try:
                    baud = int(message.get("baud"))
                except (TypeError, ValueError):
                    continue
                if baud not in BAUD_RATES:
                    await socket.send_json({"type": "log", "line": f"UART rate {baud} is not supported"})
                    continue
                await uart.set_baud(baud)
            elif kind == "uart":
                if message.get("hex"):
                    try:
                        payload = _parse_hex_payload(str(message.get("data", "")))
                    except ValueError as exc:
                        await socket.send_json({"type": "log", "line": f"UART hex error: {exc}"})
                        continue
                    if payload:
                        await uart.write_bytes(payload)
                else:
                    await uart.write_text(str(message.get("data", "")))
            elif kind == "uart_connect":
                await uart.set_paused(False)
            elif kind == "uart_disconnect":
                await uart.set_paused(True)
    except WebSocketDisconnect:
        pass
    finally:
        hub.clients.discard(socket)
        auto_exit.on_disconnect()


app.mount("/static", StaticFiles(directory=web_dir()), name="static")
