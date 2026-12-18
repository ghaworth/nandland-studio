"""Unit tests for Linux target detection, toolchain classification, and tarball packaging."""

from __future__ import annotations

import importlib.util
import subprocess
import sys
import tarfile
from pathlib import Path

import pytest

from nandland_studio.toolchain import paths

ROOT = Path(__file__).resolve().parents[1]


def _load_script(name: str):
    path = ROOT / "scripts" / f"{name}.py"
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_host_target_linux(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(paths.platform, "system", lambda: "Linux")
    monkeypatch.setattr(paths.platform, "machine", lambda: "x86_64")
    assert paths.host_target() == "linux-x64"

    monkeypatch.setattr(paths.platform, "machine", lambda: "aarch64")
    assert paths.host_target() == "linux-arm64"


def test_bundle_toolchain_linux_classify() -> None:
    bundler = _load_script("bundle_toolchain")
    assert "linux-x64" in bundler.TARGETS
    assert "linux-arm64" in bundler.TARGETS

    assert bundler.classify("oss-cad-suite/bin/yosys", "linux-x64") == "bin/yosys"
    assert bundler.classify("oss-cad-suite/libexec/yosys", "linux-x64") == "libexec/yosys"
    assert bundler.classify("oss-cad-suite/lib/yosys-abc", "linux-x64") == "lib/yosys-abc"
    assert bundler.classify("oss-cad-suite/libexec/ghdl1-llvm", "linux-x64") == "libexec/ghdl1-llvm"
    assert bundler.classify("oss-cad-suite/lib/libpython3.11.so.1.0", "linux-x64") == "lib/libpython3.11.so.1.0"
    assert bundler.classify("oss-cad-suite/lib/ghdl/v08/ieee/std_logic_1164.o", "linux-x64") == "lib/ghdl/v08/ieee/std_logic_1164.o"
    assert bundler.classify("oss-cad-suite/share/yosys/ice40/cells_sim.v", "linux-x64") == "share/yosys/ice40/cells_sim.v"


def test_build_linux_tarball(tmp_path: Path) -> None:
    pkg = _load_script("build_linux_packages")
    bundle = tmp_path / "NandlandStudio"
    bundle.mkdir()
    (bundle / "NandlandStudio").write_bytes(b"#!/bin/sh\n")

    out_dir = tmp_path / "out"
    out_dir.mkdir()
    tar_path = pkg.build_tarball(bundle, "amd64", out_dir)
    assert tar_path.name == "Nandland-Studio-Linux-x64.tar.gz"
    assert tar_path.is_file()

    with tarfile.open(tar_path, "r:gz") as tar:
        names = set(tar.getnames())
    assert "Nandland-Studio-Linux-x64/NandlandStudio/NandlandStudio" in names
    assert "Nandland-Studio-Linux-x64/install.sh" in names
    assert "Nandland-Studio-Linux-x64/nandland-studio.desktop" in names
    assert "Nandland-Studio-Linux-x64/99-nandland-studio.rules" in names
    assert "Nandland-Studio-Linux-x64/nandland-studio.png" in names
    assert "Nandland-Studio-Linux-x64/README.txt" in names


@pytest.mark.skipif(sys.platform == "win32", reason="bash script test runs on POSIX")
def test_install_sh_detects_source_checkout() -> None:
    script = ROOT / "installer" / "linux" / "install.sh"
    res = subprocess.run(
        ["bash", str(script)],
        cwd=ROOT,
        capture_output=True,
        text=True,
    )
    assert res.returncode != 0
    assert "Source code" in res.stderr
    assert "https://github.com/russell-merrick/nandland-studio/releases/latest" in res.stderr
    assert "Nandland-Studio-Linux-x64.deb" in res.stderr
    assert "Nandland-Studio-Linux-x64.tar.gz" in res.stderr


def test_clean_subprocess_env_strips_pyinstaller_ld_library_path(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(paths.sys, "frozen", True, raising=False)
    monkeypatch.setattr(paths.sys, "_MEIPASS", "/opt/nandland-studio/_internal", raising=False)
    monkeypatch.setattr(paths.sys, "platform", "linux")

    # Restores LD_LIBRARY_PATH_ORIG when present and non-empty
    env = paths.clean_subprocess_env(
        {
            "LD_LIBRARY_PATH": "/opt/nandland-studio/_internal:/usr/local/lib",
            "LD_LIBRARY_PATH_ORIG": "/usr/local/lib",
        }
    )
    assert env["LD_LIBRARY_PATH"] == "/usr/local/lib"

    # Unsets LD_LIBRARY_PATH when LD_LIBRARY_PATH_ORIG is empty
    env2 = paths.clean_subprocess_env(
        {
            "LD_LIBRARY_PATH": "/opt/nandland-studio/_internal",
            "LD_LIBRARY_PATH_ORIG": "",
        }
    )
    assert "LD_LIBRARY_PATH" not in env2

    # Strips _MEIPASS even if LD_LIBRARY_PATH_ORIG is absent
    env3 = paths.clean_subprocess_env({"LD_LIBRARY_PATH": "/opt/nandland-studio/_internal"})
    assert "LD_LIBRARY_PATH" not in env3


def test_linux_open_studio_window_uses_chromeless_firefox(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    from nandland_studio import main as studio_main

    captured: dict = {}

    def fake_which(name: str):
        return "/usr/bin/firefox" if name == "firefox" else None

    def fake_popen(args, **kwargs):
        captured["args"] = args
        captured["kwargs"] = kwargs
        return object()

    monkeypatch.setattr(studio_main.sys, "platform", "linux")
    monkeypatch.setattr(studio_main.shutil, "which", fake_which)
    monkeypatch.setattr(studio_main, "_find_flatpak_chromium", lambda: None)
    monkeypatch.setattr(studio_main, "_firefox_profile_dir", lambda _exe: tmp_path / "ff-profile")
    monkeypatch.setattr(studio_main.subprocess, "Popen", fake_popen)

    studio_main._open_studio_window("http://127.0.0.1:8420")

    args = captured["args"]
    assert args[0] == "/usr/bin/firefox"
    assert "--profile" in args
    assert "--no-remote" in args
    assert "--new-window" in args
    assert "http://127.0.0.1:8420" in args

    profile = tmp_path / "ff-profile"
    assert (profile / "user.js").is_file()
    assert "toolkit.legacyUserProfileCustomizations.stylesheets" in (profile / "user.js").read_text(encoding="utf-8")
    css = (profile / "chrome" / "userChrome.css").read_text(encoding="utf-8")
    assert "#TabsToolbar" in css
    assert "#nav-bar" in css
