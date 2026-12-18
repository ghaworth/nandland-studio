#!/usr/bin/env bash
set -euo pipefail

# Install Nandland Studio for the current user from the extracted tarball.
# Works on any Linux distribution (Fedora, Arch, openSUSE, Ubuntu, Debian, etc.).

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_SRC="$HERE/NandlandStudio"
OPT_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/nandland-studio-app"
BIN_DIR="$HOME/.local/bin"
APPS_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
ICON_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/512x512/apps"

if [ ! -x "$APP_SRC/NandlandStudio" ]; then
    if [ -f "$HERE/../../pyproject.toml" ] || [ -d "$HERE/../../src/nandland_studio" ]; then
        cat >&2 <<'EOF'
Error: It looks like you downloaded the GitHub Source code archive (or cloned the repo),
which does not include the prebuilt Nandland Studio app or FPGA toolchain.

Download a prebuilt Linux package from:
  https://github.com/russell-merrick/nandland-studio/releases/latest

  - Debian / Ubuntu / Mint / Pop!_OS: Nandland-Studio-Linux-x64.deb (or Nandland-Studio-Linux-arm64.deb)
  - Other distros (portable tarball): Nandland-Studio-Linux-x64.tar.gz (or Nandland-Studio-Linux-arm64.tar.gz)

Skip the "Source code (zip)" and "Source code (tar.gz)" links at the bottom of the Releases page.
EOF
        exit 1
    fi
    echo "Error: $APP_SRC/NandlandStudio not found. Run this script from inside the extracted Nandland-Studio-Linux-*.tar.gz folder (next to the NandlandStudio/ directory)." >&2
    exit 1
fi

echo "Installing Nandland Studio to $OPT_DIR..."
rm -rf "$OPT_DIR"
mkdir -p "$OPT_DIR" "$BIN_DIR" "$APPS_DIR" "$ICON_DIR"
cp -a "$APP_SRC/." "$OPT_DIR/"
ln -sf "$OPT_DIR/NandlandStudio" "$BIN_DIR/nandland-studio"

if [ -f "$HERE/nandland-studio.png" ]; then
    cp "$HERE/nandland-studio.png" "$ICON_DIR/nandland-studio.png"
fi

if [ -f "$HERE/nandland-studio.desktop" ]; then
    sed "s|^Exec=.*|Exec=$OPT_DIR/NandlandStudio|" "$HERE/nandland-studio.desktop" > "$APPS_DIR/nandland-studio.desktop"
fi

if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "$APPS_DIR" >/dev/null 2>&1 || true
fi

if [ -f "$HERE/99-nandland-studio.rules" ] && [ ! -f /etc/udev/rules.d/99-nandland-studio.rules ]; then
    echo ""
    echo "To allow programming FPGA boards over USB without root, install the udev rules:"
    echo "  sudo cp \"$HERE/99-nandland-studio.rules\" /etc/udev/rules.d/99-nandland-studio.rules"
    echo "  sudo udevadm control --reload-rules && sudo udevadm trigger"
fi

echo ""
echo "Done! Launch 'Nandland Studio' from your applications menu, or run:"
echo "  $BIN_DIR/nandland-studio"
