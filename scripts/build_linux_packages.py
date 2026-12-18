"""Build easy-to-install Linux distribution packages (.deb and .tar.gz) from dist/NandlandStudio."""

from __future__ import annotations

import argparse
import os
import platform
import shutil
import subprocess
import tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LINUX_ASSETS = ROOT / "installer" / "linux"


def _default_arch() -> str:
    machine = platform.machine().lower()
    if machine in {"arm64", "aarch64"}:
        return "arm64"
    return "amd64"


def _asset_suffix(arch: str) -> str:
    return "arm64" if arch == "arm64" else "x64"


def _write_exec(path: Path, content: str) -> None:
    path.write_text(content, encoding="utf-8", newline="\n")
    os.chmod(path, 0o755)


def build_deb(bundle_dir: Path, version: str, arch: str, out_dir: Path) -> Path:
    """Build a Debian/Ubuntu .deb package with desktop entry, icon, CLI symlink, and udev rules."""
    pkg_root = out_dir / "_deb_stage"
    if pkg_root.exists():
        shutil.rmtree(pkg_root)

    debian_dir = pkg_root / "DEBIAN"
    opt_dir = pkg_root / "opt" / "nandland-studio"
    bin_dir = pkg_root / "usr" / "bin"
    apps_dir = pkg_root / "usr" / "share" / "applications"
    icon_dir = pkg_root / "usr" / "share" / "icons" / "hicolor" / "512x512" / "apps"
    udev_dir = pkg_root / "etc" / "udev" / "rules.d"

    for folder in (debian_dir, bin_dir, apps_dir, icon_dir, udev_dir):
        folder.mkdir(parents=True, exist_ok=True)

    shutil.copytree(bundle_dir, opt_dir, symlinks=True)
    os.chmod(opt_dir / "NandlandStudio", 0o755)
    os.symlink("/opt/nandland-studio/NandlandStudio", bin_dir / "nandland-studio")

    shutil.copy2(LINUX_ASSETS / "nandland-studio.desktop", apps_dir / "nandland-studio.desktop")
    shutil.copy2(ROOT / "resources" / "icons" / "nandland_studio.png", icon_dir / "nandland-studio.png")
    shutil.copy2(LINUX_ASSETS / "99-nandland-studio.rules", udev_dir / "99-nandland-studio.rules")

    control = (
        "Package: nandland-studio\n"
        f"Version: {version}\n"
        f"Architecture: {arch}\n"
        "Maintainer: Nandland <support@nandland.com>\n"
        "Depends: libusb-1.0-0\n"
        "Section: electronics\n"
        "Priority: optional\n"
        "Homepage: https://nandland.com\n"
        "Description: Local beginner-friendly IDE for open-source FPGAs\n"
        " Nandland Studio bundles Yosys, nextpnr, Project IceStorm, Project Trellis,\n"
        " Apicula, GHDL, Icarus Verilog, and openFPGALoader so you can write, simulate,\n"
        " build, and program Lattice iCE40, Lattice ECP5, and Gowin FPGA boards from\n"
        " one window.\n"
    )
    (debian_dir / "control").write_text(control, encoding="utf-8", newline="\n")

    postinst = (
        "#!/bin/sh\n"
        "set -e\n"
        "if command -v udevadm >/dev/null 2>&1; then\n"
        "    udevadm control --reload-rules >/dev/null 2>&1 || true\n"
        "    udevadm trigger >/dev/null 2>&1 || true\n"
        "fi\n"
        "if command -v update-desktop-database >/dev/null 2>&1; then\n"
        "    update-desktop-database /usr/share/applications >/dev/null 2>&1 || true\n"
        "fi\n"
        "if command -v gtk-update-icon-cache >/dev/null 2>&1; then\n"
        "    gtk-update-icon-cache -q /usr/share/icons/hicolor >/dev/null 2>&1 || true\n"
        "fi\n"
    )
    _write_exec(debian_dir / "postinst", postinst)

    postrm = (
        "#!/bin/sh\n"
        "set -e\n"
        "if command -v udevadm >/dev/null 2>&1; then\n"
        "    udevadm control --reload-rules >/dev/null 2>&1 || true\n"
        "fi\n"
        "if command -v update-desktop-database >/dev/null 2>&1; then\n"
        "    update-desktop-database /usr/share/applications >/dev/null 2>&1 || true\n"
        "fi\n"
    )
    _write_exec(debian_dir / "postrm", postrm)

    deb_name = f"Nandland-Studio-Linux-{_asset_suffix(arch)}.deb"
    deb_path = out_dir / deb_name
    subprocess.run(
        ["dpkg-deb", "--build", "--root-owner-group", str(pkg_root), str(deb_path)],
        check=True,
    )
    shutil.rmtree(pkg_root)
    return deb_path


def build_tarball(bundle_dir: Path, arch: str, out_dir: Path) -> Path:
    """Build a portable .tar.gz with an optional user-local install.sh helper."""
    suffix = _asset_suffix(arch)
    folder_name = f"Nandland-Studio-Linux-{suffix}"
    stage = out_dir / "_tar_stage" / folder_name
    if stage.parent.exists():
        shutil.rmtree(stage.parent)
    stage.mkdir(parents=True, exist_ok=True)

    shutil.copytree(bundle_dir, stage / "NandlandStudio", symlinks=True)
    os.chmod(stage / "NandlandStudio" / "NandlandStudio", 0o755)
    shutil.copy2(LINUX_ASSETS / "install.sh", stage / "install.sh")
    os.chmod(stage / "install.sh", 0o755)
    shutil.copy2(LINUX_ASSETS / "nandland-studio.desktop", stage / "nandland-studio.desktop")
    shutil.copy2(LINUX_ASSETS / "99-nandland-studio.rules", stage / "99-nandland-studio.rules")
    shutil.copy2(ROOT / "resources" / "icons" / "nandland_studio.png", stage / "nandland-studio.png")

    readme_txt = (
        "Nandland Studio (Portable Linux Build)\n"
        "======================================\n\n"
        "Install for the current user (app menu entry + ~/.local/bin/nandland-studio):\n"
        "  ./install.sh\n\n"
        "Or run directly without installing:\n"
        "  ./NandlandStudio/NandlandStudio\n\n"
        "To program FPGA boards over USB without root, install the udev rules:\n"
        "  sudo cp 99-nandland-studio.rules /etc/udev/rules.d/99-nandland-studio.rules\n"
        "  sudo udevadm control --reload-rules && sudo udevadm trigger\n"
    )
    (stage / "README.txt").write_text(readme_txt, encoding="utf-8", newline="\n")

    tar_path = out_dir / f"{folder_name}.tar.gz"
    with tarfile.open(tar_path, "w:gz") as tar:
        tar.add(stage, arcname=folder_name)
    shutil.rmtree(stage.parent)
    return tar_path


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build Linux .deb and .tar.gz packages")
    parser.add_argument("--bundle", type=Path, default=ROOT / "dist" / "NandlandStudio")
    parser.add_argument("--out-dir", type=Path, default=ROOT)
    parser.add_argument("--arch", default=_default_arch(), choices=("amd64", "arm64"))
    parser.add_argument("--version", default=None)
    args = parser.parse_args(argv)

    if not args.bundle.is_dir():
        raise SystemExit(f"Bundle directory not found: {args.bundle}")

    version = args.version
    if not version:
        from nandland_studio import __version__

        version = __version__

    args.out_dir.mkdir(parents=True, exist_ok=True)
    deb_path = build_deb(args.bundle, version, args.arch, args.out_dir)
    tar_path = build_tarball(args.bundle, args.arch, args.out_dir)
    print(f"Built {deb_path}")
    print(f"Built {tar_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
