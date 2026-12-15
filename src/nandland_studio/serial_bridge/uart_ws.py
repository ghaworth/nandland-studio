"""Stream FT2232H Channel B (8N1) to and from the browser with thread-safe serial access."""

from __future__ import annotations

import asyncio
import threading

FTDI_VID = 0x0403
FTDI_PID = 0x6010
# Single-port USB-UART adapters used by supported non-FT2232H FPGA boards.
SINGLE_UART_VID_PIDS: dict[tuple[int, int], str] = {
    (0x1D50, 0x602B): "iCELink (iCESugar-Pro)",
    (0x0403, 0x6015): "FT231X (ULX3S)",
    (0x0403, 0x6014): "FT232H (UPduino)",
    (0x359F, 0x0300): "Sipeed USB-UART (Tang Nano)",
}
BAUD_RATES = (9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600)


def find_uart_port() -> str | None:
    """Return the COM/tty for a supported FPGA board UART (leaving FT2232H Channel A for MPSSE)."""
    import sys

    if sys.platform == "win32":
        from nandland_studio.flasher.d2xx_mpsse import find_channel_b_com_port

        try:
            com = find_channel_b_com_port()
            if com:
                return com
        except Exception:
            pass

    from serial.tools import list_ports

    ports = list(list_ports.comports())
    for port in ports:
        if (port.vid, port.pid) != (FTDI_VID, FTDI_PID):
            continue
        serial = port.serial_number or ""
        description = (port.description or "").rstrip()
        if serial.endswith("A") or description.endswith(" A"):
            continue
        if serial.endswith("B") or description.endswith(" B") or description.endswith("B"):
            return port.device
        # Linux gives both channels the same name when the FTDI has no serial number (Go Board).
        # The USB interface number still tells them apart: ":1.0" is Channel A, ":1.1" is Channel B.
        if (port.location or "").endswith(":1.1"):
            return port.device

    for port in ports:
        if (port.vid, port.pid) in SINGLE_UART_VID_PIDS:
            return port.device
    return None


class UartBridge:
    def __init__(self, hub) -> None:
        self.hub = hub
        self._lock = threading.RLock()
        self.serial = None
        self.port: str | None = None
        self.baud = 115200
        self.paused = False

    def status_message(self) -> dict:
        with self._lock:
            is_open = self.serial is not None
            return {
                "type": "uart_status",
                "open": is_open,
                "port": self.port if is_open else None,
                "baud": self.baud,
                "paused": self.paused,
            }

    def close(self) -> None:
        with self._lock:
            if self.serial is not None:
                try:
                    self.serial.close()
                except Exception:
                    pass
                self.serial = None
                self.port = None

    def _open_port(self, port: str) -> None:
        import serial

        with self._lock:
            if self.paused:
                return
            self.close()
            self.serial = serial.Serial(port, self.baud, timeout=0.02, write_timeout=0.5)
            self.port = port

    def _read_some(self) -> bytes:
        with self._lock:
            if self.serial is None:
                return b""
            waiting = self.serial.in_waiting
            if not waiting:
                return b""
            return self.serial.read(waiting)

    def _write(self, data: bytes) -> None:
        with self._lock:
            if self.serial is None:
                raise RuntimeError("Board UART is not open")
            self.serial.write(data)

    async def try_open(self) -> None:
        with self._lock:
            if self.paused or self.serial is not None:
                return
        port = await asyncio.to_thread(find_uart_port)
        if not port:
            return
        try:
            await asyncio.to_thread(self._open_port, port)
        except Exception as exc:
            self.close()
            await self.hub.broadcast({"type": "log", "line": f"UART open failed: {exc}"})
            return
        await self.hub.broadcast(self.status_message())

    async def set_baud(self, baud: int) -> None:
        if baud not in BAUD_RATES:
            raise ValueError(f"UART rate {baud} is not supported")
        with self._lock:
            if baud == self.baud:
                return
            self.baud = baud
            was_open = self.serial is not None
        self.close()
        if was_open and not self.paused:
            await self.try_open()
            return
        await self.hub.broadcast(self.status_message())

    async def set_paused(self, paused: bool) -> None:
        with self._lock:
            self.paused = bool(paused)
        if self.paused:
            self.close()
            await self.hub.broadcast(self.status_message())
        else:
            await self.try_open()
            if self.serial is None:
                await self.hub.broadcast(self.status_message())

    async def write_bytes(self, data: bytes, display_text: str | None = None) -> None:
        if not self.paused:
            await self.try_open()
        with self._lock:
            is_open = self.serial is not None
        if not is_open:
            reason = "UART is disconnected" if self.paused else "UART: Channel B COM port was not found"
            await self.hub.broadcast({"type": "log", "line": reason})
            return
        try:
            await asyncio.to_thread(self._write, data)
        except Exception as exc:
            self.close()
            await self.hub.broadcast(self.status_message())
            await self.hub.broadcast({"type": "log", "line": f"UART write failed: {exc}"})
            return
        await self.hub.broadcast({
            "type": "uart",
            "dir": "tx",
            "text": display_text if display_text is not None else data.decode("latin1"),
            "hex": data.hex(" "),
        })

    async def write_text(self, text: str) -> None:
        data = text.encode("utf-8", "replace")
        await self.write_bytes(data, display_text=text)

    async def run(self) -> None:
        try:
            while True:
                if self.paused:
                    await asyncio.sleep(0.25)
                    continue
                if self.serial is None:
                    await self.try_open()
                    if self.serial is None:
                        await asyncio.sleep(1.0)
                        continue
                try:
                    data = await asyncio.to_thread(self._read_some)
                except Exception:
                    self.close()
                    await self.hub.broadcast(self.status_message())
                    await asyncio.sleep(1.0)
                    continue
                if data:
                    await self.hub.broadcast({
                        "type": "uart",
                        "dir": "rx",
                        "text": data.decode("latin1"),
                        "hex": data.hex(" "),
                    })
                else:
                    await asyncio.sleep(0.02)
        except asyncio.CancelledError:
            self.close()
            raise
