"""macOS/Linux MPSSE backend. Opens FT2232H interface 1 (Channel A) and leaves Channel B as a tty."""

from __future__ import annotations

import sys
import time

from nandland_studio.flasher.spi_flash import FlashError

# pyftdi interface numbers are 1-based. Interface 1 is Channel A.
CHANNEL_A_URL = "ftdi://ftdi:2232h/1"


def _flush_usb_cache() -> None:
    """Forget pyftdi's cached USB scan so boards plugged in or moved since the last scan are found."""
    from pyftdi.usbtools import UsbTools

    UsbTools.flush_cache()


class PyFtdiTransport:
    def __init__(self, ftdi) -> None:
        self.ftdi = ftdi

    @classmethod
    def open(cls) -> "PyFtdiTransport":
        try:
            from pyftdi.ftdi import Ftdi
        except ImportError as exc:
            raise FlashError(
                "pyftdi is not installed. On Linux/macOS, install libusb and the Python dependencies, "
                "or provide libftd2xx."
            ) from exc
        _flush_usb_cache()
        ftdi = Ftdi()
        try:
            ftdi.open_from_url(CHANNEL_A_URL)
        except Exception as exc:
            msg = str(exc)
            if sys.platform.startswith("linux") and ("access denied" in msg.lower() or "permission" in msg.lower() or "errno 13" in msg.lower()):
                raise FlashError(
                    f"USB permission denied opening FT2232H Channel A ({CHANNEL_A_URL}). "
                    "Install the Nandland Studio .deb package or add the udev rules in /etc/udev/rules.d/99-nandland-studio.rules and replug your board."
                ) from exc
            raise FlashError(f"Could not open FT2232H Channel A via pyftdi ({CHANNEL_A_URL}): {exc}") from exc
        try:
            ftdi.set_bitmode(0x00, Ftdi.BitMode.RESET)
            time.sleep(0.05)
            ftdi.set_bitmode(0x00, Ftdi.BitMode.MPSSE)
            time.sleep(0.05)
            ftdi.purge_buffers()
        except Exception as exc:
            ftdi.close()
            raise FlashError(f"Failed to enter MPSSE mode: {exc}") from exc
        transport = cls(ftdi)
        try:
            transport._sync()
        except Exception:
            transport.close()
            raise
        return transport

    def _sync(self) -> None:
        self.ftdi.purge_buffers()
        for _ in range(4):
            self.write(bytes((0xAA,)))
            try:
                resp = self.read(2)
            except FlashError:
                continue
            if resp == bytes((0xFA, 0xAA)):
                return
        raise FlashError("Channel A did not enter MPSSE mode (bad-command sync failed).")

    def write(self, data: bytes) -> None:
        wrote = self.ftdi.write_data(data)
        if wrote != len(data):
            raise FlashError(f"pyftdi short write: {wrote}/{len(data)}")

    def read(self, n: int) -> bytes:
        out = bytearray()
        deadline = time.monotonic() + 2.0
        while len(out) < n:
            if time.monotonic() > deadline:
                raise FlashError(f"Timed out reading MPSSE response ({len(out)}/{n})")
            chunk = self.ftdi.read_data(n - len(out)) or b""
            if not chunk:
                time.sleep(0.001)
                continue
            out += chunk
        return bytes(out)

    def sleep(self, seconds: float) -> None:
        if seconds > 0:
            time.sleep(seconds)

    def close(self) -> None:
        self.ftdi.close()


def open_pyftdi() -> PyFtdiTransport:
    return PyFtdiTransport.open()


def pyftdi_channel_a_present() -> bool:
    try:
        from pyftdi.ftdi import Ftdi
    except ImportError:
        return False
    try:
        _flush_usb_cache()
        return bool(Ftdi.list_devices(CHANNEL_A_URL))
    except Exception:
        return False
