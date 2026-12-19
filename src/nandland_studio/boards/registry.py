"""Declarative FPGA board profiles (pinout, chip limits, package layout, and virtual board mapping)."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

from nandland_studio.toolchain.paths import resource_root

DEFAULT_BOARD_ID = "goboard"


@dataclass(frozen=True)
class BoardProfile:
    id: str
    name: str
    short_name: str
    brand_mark: str
    family: str
    device: str
    part_number: str
    package: str
    package_type: str
    package_pins: int
    clock_port: str
    clock_pin: int | str
    clock_mhz: float
    has_pll: bool
    lut4_max: int
    dff_max: int
    bram_max: int
    io_max: int
    pcf_relpath: str
    board_svg: str
    speed_grade: str = ""
    gowin_family: str = ""
    pullup_prefixes: tuple[str, ...] = ()
    uart_info: str = "8N1 · Channel B"
    flash_info: str = "FT2232H Channel A"
    flash_driver: str = "ft2232h"
    openfpgaloader_board: str = ""
    openfpgaloader_args: tuple[str, ...] = ()
    dfu_vid_pid: str = ""
    badge: str = ""
    tagline: str = ""
    description: str = ""
    features: tuple[str, ...] = ()
    purchase_url: str = ""
    purchase_label: str = ""
    sim_widgets: dict = field(default_factory=dict)

    @property
    def limits(self) -> dict:
        return {
            "lut4_max": self.lut4_max,
            "dff_max": self.dff_max,
            "bram_max": self.bram_max,
            "io_max": self.io_max,
            "fmax_target_mhz": self.clock_mhz,
        }

    @property
    def bitstream_filename(self) -> str:
        fam = (self.family or "ice40").lower()
        if fam == "ecp5":
            return "top.bit"
        if fam == "gowin":
            return "top.fs"
        return "top.bin"

    def pcf_path(self) -> Path:
        return resource_root() / self.pcf_relpath

    @property
    def specs(self) -> list[dict[str, str]]:
        fam = (self.family or "ice40").lower()
        if not self.has_pll:
            pll_text = "None on this package"
        elif fam == "ecp5":
            pll_text = "Available (EHXPLLL)"
        elif fam == "gowin":
            pll_text = "Available (rPLL)"
        else:
            pll_text = "Available (SB_PLL40)"
        return [
            {"label": "Board", "value": self.name},
            {"label": "FPGA", "value": self.part_number},
            {"label": "Clock", "value": f"{self.clock_mhz:g} MHz · {self.clock_port} pin {self.clock_pin}"},
            {"label": "PLL", "value": pll_text},
            {"label": "Logic", "value": f"{self.lut4_max:,} LUT4 · {self.bram_max} BRAM"},
            {"label": "UART", "value": self.uart_info},
            {"label": "Flash", "value": self.flash_info},
        ]

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "name": self.name,
            "short_name": self.short_name,
            "brand_mark": self.brand_mark,
            "family": self.family,
            "device": self.device,
            "part_number": self.part_number,
            "package": self.package,
            "package_type": self.package_type,
            "package_pins": self.package_pins,
            "clock_port": self.clock_port,
            "clock_pin": self.clock_pin,
            "clock_mhz": self.clock_mhz,
            "has_pll": self.has_pll,
            "limits": self.limits,
            "board_svg": self.board_svg,
            "bitstream_filename": self.bitstream_filename,
            "flash_driver": self.flash_driver,
            "openfpgaloader_board": self.openfpgaloader_board,
            "badge": self.badge,
            "tagline": self.tagline,
            "description": self.description,
            "features": list(self.features),
            "purchase_url": self.purchase_url,
            "purchase_label": self.purchase_label,
            "specs": self.specs,
            "sim_widgets": self.sim_widgets,
        }


BOARDS: dict[str, BoardProfile] = {
    "goboard": BoardProfile(
        id="goboard",
        name="Nandland Go Board",
        short_name="Go Board",
        brand_mark="GB",
        family="ice40",
        device="hx1k",
        part_number="iCE40HX1K-VQ100",
        package="vq100",
        package_type="QFP",
        package_pins=100,
        clock_port="i_Clk",
        clock_pin=15,
        clock_mhz=25.0,
        has_pll=False,
        lut4_max=1280,
        dff_max=1280,
        bram_max=16,
        io_max=72,
        pcf_relpath="Go_Board_Master.pcf",
        board_svg="goboard",
        pullup_prefixes=("i_switch_", "io_pmod_", "i_uart_rx"),
        uart_info="8N1 · FT2232H Channel B",
        flash_info="Built-in FT2232H SPI",
        flash_driver="ft2232h",
        openfpgaloader_board="ice40_generic",
        badge="Beginner Favorite",
        tagline="All-in-one learning board with built-in I/O and VGA",
        description="Everything you need to learn Verilog or VHDL on one board — no breadboard or extra parts required.",
        features=(
            "4 LEDs, 4 pushbuttons, and two 7-segment displays",
            "512-color VGA port and a 12-pin PMOD header",
            "25 MHz clock, Micro-USB flasher, and built-in UART",
        ),
        purchase_url="https://nandland.com/the-go-board/",
        purchase_label="Buy Go Board on Nandland",
        sim_widgets={
            "leds": [
                {"port": "o_LED_1", "active_low": False},
                {"port": "o_LED_2", "active_low": False},
                {"port": "o_LED_3", "active_low": False},
                {"port": "o_LED_4", "active_low": False},
            ],
            "segments": [
                {"port": f"o_Segment{d}_{s}", "active_low": True}
                for d in (1, 2)
                for s in ("A", "B", "C", "D", "E", "F", "G")
            ],
            "switches": [
                {"port": f"i_Switch_{i}", "active_low": False}
                for i in (1, 2, 3, 4)
            ],
        },
    ),
    "icestick": BoardProfile(
        id="icestick",
        name="Lattice iCEstick",
        short_name="iCEstick",
        brand_mark="IS",
        family="ice40",
        device="hx1k",
        part_number="iCE40HX1K-TQ144",
        package="tq144",
        package_type="QFP",
        package_pins=144,
        clock_port="i_Clk",
        clock_pin=21,
        clock_mhz=12.0,
        has_pll=True,
        lut4_max=1280,
        dff_max=1280,
        bram_max=16,
        io_max=95,
        pcf_relpath="boards/iCEstick_Master.pcf",
        board_svg="icestick",
        pullup_prefixes=("io_pmod_", "io_j1_", "io_j3_", "i_uart_rx"),
        uart_info="8N1 · FT2232H Channel B",
        flash_info="Built-in FT2232H SPI",
        flash_driver="ft2232h",
        openfpgaloader_board="ice40_generic",
        badge="USB Stick",
        tagline="USB-stick FPGA board with hardware PLL and 16 raw I/O pins",
        description="Lattice's plug-in USB evaluation board. Includes a hardware PLL and breaks out 16 extra I/O pins.",
        features=(
            "5 LEDs in a compass cross (4 red, 1 green) plus IrDA",
            "12 MHz clock with hardware PLL (SB_PLL40)",
            "12-pin PMOD and 16 through-hole 3.3V pins (J1 and J3)",
        ),
        sim_widgets={
            "leds": [
                {"port": f"o_LED_{i}", "active_low": False}
                for i in (1, 2, 3, 4, 5)
            ],
            "segments": [],
            "switches": [],
        },
    ),
    "icebreaker": BoardProfile(
        id="icebreaker",
        name="1BitSquared iCEBreaker",
        short_name="iCEBreaker",
        brand_mark="IB",
        family="ice40",
        device="up5k",
        part_number="iCE40UP5K-SG48",
        package="sg48",
        package_type="QFN",
        package_pins=48,
        clock_port="i_Clk",
        clock_pin=35,
        clock_mhz=12.0,
        has_pll=True,
        lut4_max=5280,
        dff_max=5280,
        bram_max=30,
        io_max=39,
        pcf_relpath="boards/iCEBreaker_Master.pcf",
        board_svg="icebreaker",
        pullup_prefixes=("i_switch_", "io_pmod", "i_uart_rx"),
        uart_info="8N1 · FT2232H Channel B",
        flash_info="Built-in FT2232H SPI",
        flash_driver="ft2232h",
        openfpgaloader_board="ice40_generic",
        badge="5K Logic + DSP",
        tagline="Open-hardware UP5K board with 5,280 LUTs and a snap-off PMOD",
        description="Open-hardware UP5K board with 5,280 LUTs and 128 KB of RAM — plenty of room for soft-core CPUs, audio, and video.",
        features=(
            "5,280 LUTs, 30 BRAM blocks, 128 KB SPRAM, and 8 DSP blocks",
            "2 onboard LEDs plus a snap-off 5-LED, 3-button PMOD",
            "USB-C power with built-in FT2232H flasher and UART",
        ),
        sim_widgets={
            "leds": [
                {"port": "o_LED_1", "active_low": True},
                {"port": "o_LED_2", "active_low": True},
                {"port": "o_LED_3", "active_low": False},
                {"port": "o_LED_4", "active_low": False},
                {"port": "o_LED_5", "active_low": False},
                {"port": "o_LED_6", "active_low": False},
                {"port": "o_LED_7", "active_low": False},
            ],
            "segments": [],
            "switches": [
                {"port": "i_Switch_1", "active_low": True},
                {"port": "i_Switch_2", "active_low": False},
                {"port": "i_Switch_3", "active_low": False},
                {"port": "i_Switch_4", "active_low": False},
            ],
        },
    ),
    "upduino3": BoardProfile(
        id="upduino3",
        name="tinyVision UPduino v3.1",
        short_name="UPduino v3.1",
        brand_mark="UP",
        family="ice40",
        device="up5k",
        part_number="iCE40UP5K-SG48",
        package="sg48",
        package_type="QFN",
        package_pins=48,
        clock_port="i_Clk",
        clock_pin=20,
        clock_mhz=12.0,
        has_pll=True,
        lut4_max=5280,
        dff_max=5280,
        bram_max=30,
        io_max=39,
        pcf_relpath="boards/UPduino_v3_Master.pcf",
        board_svg="upduino3",
        pullup_prefixes=("io_gpio_",),
        uart_info="External / GPIO",
        flash_info="openFPGALoader (FT232H)",
        flash_driver="openfpgaloader",
        openfpgaloader_board="ice40_generic",
        openfpgaloader_args=("-b", "ice40_generic", "-c", "ft232"),
        badge="Breadboard Friendly",
        tagline="Small breadboard UP5K board with 31 I/O pins and an RGB LED",
        description="Low-cost UP5K board that plugs straight into a breadboard with 31 I/O pins and an RGB LED. Flashes via openFPGALoader.",
        features=(
            "5,280 LUTs, 30 BRAM blocks, 128 KB SPRAM, and hardware PLL",
            "Onboard RGB LED with high-current drivers",
            "31 breadboard-friendly 3.3V I/O pins and Micro-USB",
        ),
        sim_widgets={
            "leds": [
                {"port": "o_LED_1", "active_low": True},
                {"port": "o_LED_2", "active_low": True},
                {"port": "o_LED_3", "active_low": True},
            ],
            "segments": [],
            "switches": [],
        },
    ),
    "alchitry_cu": BoardProfile(
        id="alchitry_cu",
        name="Alchitry Cu",
        short_name="Alchitry Cu",
        brand_mark="CU",
        family="ice40",
        device="hx8k",
        part_number="iCE40HX8K-CB132",
        package="cb132",
        package_type="BGA",
        package_pins=132,
        clock_port="i_Clk",
        clock_pin="P7",
        clock_mhz=100.0,
        has_pll=True,
        lut4_max=7680,
        dff_max=7680,
        bram_max=32,
        io_max=95,
        pcf_relpath="boards/Alchitry_Cu_Master.pcf",
        board_svg="alchitry_cu",
        pullup_prefixes=("i_switch_", "i_uart_rx"),
        uart_info="8N1 · FT2232H Channel B",
        flash_info="Built-in FT2232H SPI",
        flash_driver="ft2232h",
        openfpgaloader_board="alchitry_cu",
        badge="8K iCE40",
        tagline="100 MHz iCE40HX8K board with 8 LEDs and USB-C FT2232H",
        description="SparkFun / Alchitry iCE40HX8K board with 7,680 LUTs, 100 MHz clock, 8 LEDs, and a built-in FT2232H flasher.",
        features=(
            "7,680 LUTs, 32 BRAM blocks, and 100 MHz clock with PLL",
            "8 general-purpose LEDs and a reset pushbutton",
            "USB-C power, built-in FT2232H flasher, and UART",
        ),
        sim_widgets={
            "leds": [
                {"port": f"o_LED_{i}", "active_low": False}
                for i in range(1, 9)
            ],
            "segments": [],
            "switches": [{"port": "i_Switch_1", "active_low": True}],
        },
    ),
    "icesugar_pro": BoardProfile(
        id="icesugar_pro",
        name="MuseLab iCESugar-Pro",
        short_name="iCESugar-Pro",
        brand_mark="SP",
        family="ecp5",
        device="25k",
        part_number="LFE5U-25F-6BG256C",
        package="CABGA256",
        package_type="BGA",
        package_pins=256,
        clock_port="i_Clk",
        clock_pin="P6",
        clock_mhz=25.0,
        has_pll=True,
        lut4_max=24288,
        dff_max=24288,
        bram_max=56,
        io_max=197,
        pcf_relpath="boards/iCESugar_Pro_Master.pcf",
        board_svg="icesugar_pro",
        speed_grade="6",
        pullup_prefixes=("io_pmod_", "i_uart_rx"),
        uart_info="8N1 · Built-in iCELink",
        flash_info="openFPGALoader (iCELink)",
        flash_driver="openfpgaloader",
        openfpgaloader_board="",
        openfpgaloader_args=("-c", "cmsisdap", "--vid", "0x1d50", "--pid", "0x602b", "--verify", "--file-type", "bin"),
        badge="ECP5 · 25K",
        tagline="SO-DIMM Lattice ECP5-25F board with 32 MB SDRAM and iCELink debugger",
        description="Compact Lattice ECP5-25F board with 24,288 LUTs, 32 MB SDRAM, RGB LED, PMOD headers, and built-in USB-C iCELink programmer & UART.",
        features=(
            "24,288 LUTs, 56 EBR RAM blocks, DSP slices, and 2 PLLs",
            "25 MHz clock, RGB LED, 32 MB SDRAM, and PMOD headers",
            "USB-C iCELink drag-and-drop / openFPGALoader flasher + UART",
        ),
        sim_widgets={
            "leds": [
                {"port": "o_LED_1", "active_low": False},
                {"port": "o_LED_2", "active_low": False},
                {"port": "o_LED_3", "active_low": False},
            ],
            "segments": [],
            "switches": [],
        },
    ),
    "ulx3s": BoardProfile(
        id="ulx3s",
        name="Radiona ULX3S (85F)",
        short_name="ULX3S 85F",
        brand_mark="UL",
        family="ecp5",
        device="85k",
        part_number="LFE5U-85F-6BG381C",
        package="CABGA381",
        package_type="BGA",
        package_pins=381,
        clock_port="i_Clk",
        clock_pin="G2",
        clock_mhz=25.0,
        has_pll=True,
        lut4_max=83640,
        dff_max=83640,
        bram_max=208,
        io_max=205,
        pcf_relpath="boards/ULX3S_Master.pcf",
        board_svg="ulx3s",
        speed_grade="6",
        pullup_prefixes=("i_switch_", "i_uart_rx"),
        uart_info="8N1 · FT231X USB-UART",
        flash_info="openFPGALoader (FT231X)",
        flash_driver="openfpgaloader",
        openfpgaloader_board="ulx3s",
        badge="ECP5 · 85K",
        tagline="Open-hardware ECP5-85F powerhouse with 8 LEDs, 6 buttons, and HDMI",
        description="Feature-packed open-hardware Lattice ECP5-85F board with 83,640 LUTs, 8 LEDs, 6 pushbuttons, 32 MB SDRAM, GPDI video, audio, and ESP32.",
        features=(
            "83,640 LUTs, 208 EBR RAM blocks, and 4 PLLs",
            "8 LEDs, 6 pushbuttons, 25 MHz clock, and FT231X UART",
            "Flashes directly over USB via openFPGALoader",
        ),
        sim_widgets={
            "leds": [
                {"port": f"o_LED_{i}", "active_low": False}
                for i in range(1, 9)
            ],
            "segments": [],
            "switches": [
                {"port": f"i_Switch_{i}", "active_low": False}
                for i in range(1, 7)
            ],
        },
    ),
    "ulx3s_12f": BoardProfile(
        id="ulx3s_12f",
        name="Radiona ULX3S (12F)",
        short_name="ULX3S 12F",
        brand_mark="UL",
        family="ecp5",
        device="12k",
        part_number="LFE5U-12F-6BG381C",
        package="CABGA381",
        package_type="BGA",
        package_pins=381,
        clock_port="i_Clk",
        clock_pin="G2",
        clock_mhz=25.0,
        has_pll=True,
        # Lattice rates the 12F at 12K LUTs. nextpnr's --12k reuses the 25F die
        # model and would place up to 24,288, so budget to the rated figure.
        lut4_max=12000,
        dff_max=12000,
        bram_max=32,
        io_max=197,
        pcf_relpath="boards/ULX3S_Master.pcf",
        board_svg="ulx3s",
        speed_grade="6",
        pullup_prefixes=("i_switch_", "i_uart_rx"),
        uart_info="8N1 · FT231X USB-UART",
        flash_info="openFPGALoader (FT231X)",
        flash_driver="openfpgaloader",
        openfpgaloader_board="ulx3s",
        badge="ECP5 · 12K",
        tagline="Entry-level open-hardware ECP5-12F board with 8 LEDs, 6 buttons, and HDMI",
        description="Open-hardware Lattice ECP5-12F board with 12K LUTs, 8 LEDs, 6 pushbuttons, 32 MB SDRAM, GPDI video, audio, and ESP32.",
        features=(
            "12K LUTs, 32 EBR RAM blocks, and 2 PLLs",
            "8 LEDs, 6 pushbuttons, 25 MHz clock, and FT231X UART",
            "Flashes directly over USB via openFPGALoader",
        ),
        sim_widgets={
            "leds": [
                {"port": f"o_LED_{i}", "active_low": False}
                for i in range(1, 9)
            ],
            "segments": [],
            "switches": [
                {"port": f"i_Switch_{i}", "active_low": False}
                for i in range(1, 7)
            ],
        },
    ),
    "ulx3s_45f": BoardProfile(
        id="ulx3s_45f",
        name="Radiona ULX3S (45F)",
        short_name="ULX3S 45F",
        brand_mark="UL",
        family="ecp5",
        device="45k",
        part_number="LFE5U-45F-6BG381C",
        package="CABGA381",
        package_type="BGA",
        package_pins=381,
        clock_port="i_Clk",
        clock_pin="G2",
        clock_mhz=25.0,
        has_pll=True,
        lut4_max=43848,
        dff_max=43848,
        bram_max=108,
        io_max=203,
        pcf_relpath="boards/ULX3S_Master.pcf",
        board_svg="ulx3s",
        speed_grade="6",
        pullup_prefixes=("i_switch_", "i_uart_rx"),
        uart_info="8N1 · FT231X USB-UART",
        flash_info="openFPGALoader (FT231X)",
        flash_driver="openfpgaloader",
        openfpgaloader_board="ulx3s",
        badge="ECP5 · 45K",
        tagline="Mid-range open-hardware ECP5-45F board with 8 LEDs, 6 buttons, and HDMI",
        description="Open-hardware Lattice ECP5-45F board with 43,848 LUTs, 8 LEDs, 6 pushbuttons, 32 MB SDRAM, GPDI video, audio, and ESP32.",
        features=(
            "43,848 LUTs, 108 EBR RAM blocks, and 4 PLLs",
            "8 LEDs, 6 pushbuttons, 25 MHz clock, and FT231X UART",
            "Flashes directly over USB via openFPGALoader",
        ),
        sim_widgets={
            "leds": [
                {"port": f"o_LED_{i}", "active_low": False}
                for i in range(1, 9)
            ],
            "segments": [],
            "switches": [
                {"port": f"i_Switch_{i}", "active_low": False}
                for i in range(1, 7)
            ],
        },
    ),
    "orangecrab": BoardProfile(
        id="orangecrab",
        name="GsD OrangeCrab r0.2",
        short_name="OrangeCrab",
        brand_mark="OC",
        family="ecp5",
        device="25k",
        part_number="LFE5U-25F-8MG285C",
        package="CSFBGA285",
        package_type="BGA",
        package_pins=285,
        clock_port="i_Clk",
        clock_pin="A9",
        clock_mhz=48.0,
        has_pll=True,
        lut4_max=24288,
        dff_max=24288,
        bram_max=56,
        io_max=118,
        pcf_relpath="boards/OrangeCrab_Master.pcf",
        board_svg="orangecrab",
        speed_grade="8",
        pullup_prefixes=("i_switch_", "io_gpio_", "i_uart_rx"),
        uart_info="USB-CDC / GPIO",
        flash_info="dfu-util (USB-C DFU)",
        flash_driver="dfu",
        openfpgaloader_board="orangeCrab",
        dfu_vid_pid="1209:5af0",
        badge="ECP5 · Feather",
        tagline="Adafruit Feather-sized ECP5-25F board with 48 MHz clock and DDR3L",
        description="Ultra-compact Lattice ECP5-25F board in the Feather form factor with 128 MB DDR3L RAM, RGB LED, and USB-C DFU bootloader.",
        features=(
            "24,288 LUTs, 56 EBR RAM blocks, and 48 MHz clock",
            "Onboard RGB LED, pushbutton, and Feather GPIO headers",
            "Flashes over USB-C DFU via openFPGALoader",
        ),
        sim_widgets={
            "leds": [
                {"port": "o_LED_1", "active_low": True},
                {"port": "o_LED_2", "active_low": True},
                {"port": "o_LED_3", "active_low": True},
            ],
            "segments": [],
            "switches": [{"port": "i_Switch_1", "active_low": True}],
        },
    ),
    "tang_nano_9k": BoardProfile(
        id="tang_nano_9k",
        name="Sipeed Tang Nano 9K",
        short_name="Tang Nano 9K",
        brand_mark="T9",
        family="gowin",
        device="GW1NR-LV9QN88PC6/I5",
        part_number="GW1NR-LV9QN88PC6/I5",
        package="QFN88",
        package_type="QFN",
        package_pins=88,
        clock_port="i_Clk",
        clock_pin=52,
        clock_mhz=27.0,
        has_pll=True,
        lut4_max=8640,
        dff_max=6480,
        bram_max=26,
        io_max=69,
        pcf_relpath="boards/Tang_Nano_9K_Master.pcf",
        board_svg="tang_nano_9k",
        gowin_family="GW1N-9C",
        pullup_prefixes=("i_switch_", "io_gpio_", "i_uart_rx"),
        uart_info="8N1 · USB-C BL702 UART",
        flash_info="openFPGALoader (BL702 JTAG)",
        flash_driver="openfpgaloader",
        openfpgaloader_board="tangnano9k",
        badge="Gowin · 9K",
        tagline="Low-cost breadboard Gowin GW1NR-9C board with 6 LEDs, 2 buttons, and HDMI",
        description="Popular breadboard-friendly Gowin FPGA board with 8,640 LUTs, 6 LEDs, 2 buttons, 64 Mbit PSRAM, and built-in USB-C JTAG & UART.",
        features=(
            "8,640 LUTs, 26 BSRAM blocks, 20 DSPs, and 2 rPLLs",
            "6 LEDs, 2 pushbuttons, 27 MHz clock, and HDMI connector",
            "USB-C BL702 programmer & UART via openFPGALoader",
        ),
        sim_widgets={
            "leds": [
                {"port": f"o_LED_{i}", "active_low": True}
                for i in range(1, 7)
            ],
            "segments": [],
            "switches": [
                {"port": "i_Switch_1", "active_low": True},
                {"port": "i_Switch_2", "active_low": True},
            ],
        },
    ),
    "tang_nano_20k": BoardProfile(
        id="tang_nano_20k",
        name="Sipeed Tang Nano 20K",
        short_name="Tang Nano 20K",
        brand_mark="20K",
        family="gowin",
        device="GW2AR-LV18QN88C8/I7",
        part_number="GW2AR-LV18QN88C8/I7",
        package="QFN88",
        package_type="QFN",
        package_pins=88,
        clock_port="i_Clk",
        clock_pin=4,
        clock_mhz=27.0,
        has_pll=True,
        lut4_max=20736,
        dff_max=15552,
        bram_max=46,
        io_max=67,
        pcf_relpath="boards/Tang_Nano_20K_Master.pcf",
        board_svg="tang_nano_20k",
        gowin_family="GW2A-18C",
        pullup_prefixes=("io_gpio_", "i_uart_rx"),
        uart_info="8N1 · USB-C BL616 UART",
        flash_info="openFPGALoader (BL616 JTAG)",
        flash_driver="openfpgaloader",
        openfpgaloader_board="tangnano20k",
        badge="Gowin · 20K",
        tagline="20K-LUT Gowin GW2AR-18C board with 64 Mbit SDRAM, 6 LEDs, and audio",
        description="High-capacity breadboard Gowin FPGA board with 20,736 LUTs, 64 Mbit SDRAM, 6 LEDs, WS2812 RGB LED, HDMI, and USB-C JTAG & UART.",
        features=(
            "20,736 LUTs, 46 BSRAM blocks, 48 DSPs, and 2 rPLLs",
            "6 LEDs, 2 buttons, WS2812 RGB LED, and 27 MHz clock",
            "USB-C BL616 programmer & UART via openFPGALoader",
        ),
        sim_widgets={
            "leds": [
                {"port": f"o_LED_{i}", "active_low": True}
                for i in range(1, 7)
            ],
            "segments": [],
            "switches": [
                {"port": "i_Switch_1", "active_low": False},
                {"port": "i_Switch_2", "active_low": False},
            ],
        },
    ),
}


def get_board(board_id: str | None = None) -> BoardProfile:
    key = (board_id or DEFAULT_BOARD_ID).strip().lower()
    if key not in BOARDS:
        raise ValueError(f"Unknown board profile: {board_id!r}. Available: {', '.join(BOARDS)}")
    return BOARDS[key]


def list_boards() -> list[BoardProfile]:
    return list(BOARDS.values())
