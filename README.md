# Nandland Studio

Getting your first FPGA project to blink an LED shouldn't take an afternoon of installing gigabyte vendor tools, chasing license files, and fighting USB drivers.

Nandland Studio is a free, open-source browser IDE for learning and building with FPGAs. It runs locally on your computer with the open-source toolchain bundled inside, so you can write Verilog or VHDL, simulate your design, see what your code turns into on the chip, and program your board from one window.

![Nandland Studio showing Verilog code alongside the interactive Go Board view](docs/screenshot.png)

## Guiding Principles

- **Accessible for beginners, powerful for experts.** Simple to start, with real engineering tools when you need them.
- **Teaches as much as it enables.** Shows you what your code actually builds instead of hiding it behind a black box.
- **Open source.** Free and open end to end, powered by Yosys, nextpnr, Project IceStorm, Project Trellis, Apicula, GHDL, Icarus Verilog, and openFPGALoader.
- **Multi-board.** Designed so adding new FPGA boards is straightforward.

## Getting Started

1. **Download the latest release** from [GitHub Releases](https://github.com/russell-merrick/nandland-studio/releases/latest) *(skip the `Source code (zip)` and `Source code (tar.gz)` links at the bottom of the Releases page — those do not include the built app or FPGA toolchain)*:
   - **Windows:** Download and run [**`Nandland-Studio-Setup.exe`**](https://github.com/russell-merrick/nandland-studio/releases/latest/download/Nandland-Studio-Setup.exe). No admin rights and no Zadig driver swap required — plug in your board and go.
   - **macOS (Apple Silicon):** Download and open [**`Nandland-Studio-macOS-arm64.dmg`**](https://github.com/russell-merrick/nandland-studio/releases/latest/download/Nandland-Studio-macOS-arm64.dmg) and drag **Nandland Studio** into Applications. Since the macOS build isn't notarized yet, try opening it once and then allow it under **System Settings → Privacy & Security → Open Anyway** (or run `xattr -cr /Applications/NandlandStudio.app`).
   - **Linux (x64 and arm64):**
     - **Debian / Ubuntu / Mint / Pop!_OS:** Download [**`Nandland-Studio-Linux-x64.deb`**](https://github.com/russell-merrick/nandland-studio/releases/latest/download/Nandland-Studio-Linux-x64.deb) (or [**`Nandland-Studio-Linux-arm64.deb`**](https://github.com/russell-merrick/nandland-studio/releases/latest/download/Nandland-Studio-Linux-arm64.deb) for Raspberry Pi / ARM Linux) and install it with `cd ~/Downloads && sudo apt install ./Nandland-Studio-Linux-x64.deb` (or double-click it). The `./` is required so `apt` installs the local file instead of searching remote repositories. Includes the app menu entry and USB udev rules so your board works out of the box.
     - **Other distros / portable:** Download [**`Nandland-Studio-Linux-x64.tar.gz`**](https://github.com/russell-merrick/nandland-studio/releases/latest/download/Nandland-Studio-Linux-x64.tar.gz) (or [**`Nandland-Studio-Linux-arm64.tar.gz`**](https://github.com/russell-merrick/nandland-studio/releases/latest/download/Nandland-Studio-Linux-arm64.tar.gz)), extract it, and run `./install.sh` (or launch `./NandlandStudio/NandlandStudio` directly).
     - *Note for Linux arm64:* Upstream `oss-cad-suite` does not ship a prebuilt `ghdl` binary for ARM64 yet, so Verilog and SystemVerilog work out of the box; install `ghdl` from your distro package manager if you want VHDL on ARM64.
2. **Pick a project.** Open **Tutorials…** in the left sidebar to load one of 10 guided Verilog and VHDL projects, or create your own file.
3. **Simulate, Build, and Program.** Click **Simulate** to check your testbench waveforms, **Build** to synthesize and inspect the hardware views, and **Program** to flash your board over USB.

Your projects are saved in `Documents/NandlandStudio` (`~/.local/share/nandland-studio` on Linux), so updating to a newer version won't touch your code.

## Features

- **Verilog and VHDL-2008 editor** with syntax highlighting, multi-file projects, clickable build errors, and editable pin constraints (`.pcf`, `.lpf`, `.cst`).
- **One-click Build and Program.** Synthesize your design, check *Fmax* (the fastest clock speed your design can safely run at), and program your FPGA over USB without extra setup.
- **Four hardware views.** Inspect your design on the **Board PCB**, **Chip Package**, **Die Floorplan** (showing where logic lands on the chip and highlighting the slowest path), and **RTL Schematic** (turning your code into readable blocks like adders, muxes, and flip-flops).
- **Simulation with waveforms and a virtual board.** Run a testbench, measure signals in the waveform viewer, and watch the virtual board's LEDs and 7-segment displays respond in real time.
- **Built-in UART console.** Send and receive serial data (ASCII or hex) right inside the IDE.
- **Automatic updates.** Studio checks GitHub Releases quietly in the background and lets you upgrade with one click.

## Supported Boards

Nandland Studio ships with 12 boards across three open-source FPGA families (**Lattice iCE40**, **Lattice ECP5**, and **Gowin**):

| Board | Family | Chip | Clock | LUTs |
|---|---|---|---|---|
| [Nandland Go Board](https://nandland.com/the-go-board/) | Lattice iCE40 | iCE40HX1K-VQ100 | 25 MHz | 1,280 |
| Lattice iCEstick | Lattice iCE40 | iCE40HX1K-TQ144 | 12 MHz | 1,280 |
| 1BitSquared iCEBreaker | Lattice iCE40 | iCE40UP5K-SG48 | 12 MHz | 5,280 |
| tinyVision UPduino v3.1 | Lattice iCE40 | iCE40UP5K-SG48 | 12 MHz | 5,280 |
| Alchitry Cu | Lattice iCE40 | iCE40HX8K-CB132 | 100 MHz | 7,680 |
| MuseLab iCESugar-Pro | Lattice ECP5 | LFE5U-25F-6BG256C | 25 MHz | 24,288 |
| Radiona ULX3S (85F) | Lattice ECP5 | LFE5U-85F-6BG381C | 25 MHz | 83,640 |
| Radiona ULX3S (12F) | Lattice ECP5 | LFE5U-12F-6BG381C | 25 MHz | 12K |
| Radiona ULX3S (45F) | Lattice ECP5 | LFE5U-45F-6BG381C | 25 MHz | 43,848 |
| GsD OrangeCrab r0.2 | Lattice ECP5 | LFE5U-25F-8MG285C | 48 MHz | 24,288 |
| Sipeed Tang Nano 9K | Gowin | GW1NR-LV9QN88PC6/I5 | 27 MHz | 8,640 |
| Sipeed Tang Nano 20K | Gowin | GW2AR-LV18QN88C8/I7 | 27 MHz | 20,736 |

*The 10 guided tutorials are written for the Go Board's built-in switches, LEDs, 7-segment displays, and VGA port. All other boards include a ready-to-build Blinky starter.*

## Learn More

- **[Getting Started with FPGAs](https://nandland.com/book-getting-started-with-fpga/)** — Russell Merrick's beginner book walking through Verilog, VHDL, and hands-on projects.
- **[Nandland FPGA 101](https://nandland.com/fpga-101/)** — Free articles on LUTs, flip-flops, timing, testbenches, block RAM, and UART.
- **[The Nandland Go Board](https://nandland.com/the-go-board/)** — Hardware specs, projects, and where to pick up a board.

## License

MIT — see [LICENSE](LICENSE). Bundled open-source tools keep their respective licenses (ISC for Yosys, nextpnr, Project IceStorm, and Project Trellis; GPL for GHDL, Icarus Verilog, and dfu-util; Apache-2.0 for openFPGALoader; MIT for Apicula).
