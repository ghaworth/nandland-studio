"""pyftdi caches the USB device list; boards plugged in after the first scan must still be found."""

from __future__ import annotations

import pytest

pyftdi_ftdi = pytest.importorskip("pyftdi.ftdi")
from pyftdi.usbtools import UsbTools  # noqa: E402

from nandland_studio.flasher import pyftdi_mpsse  # noqa: E402
from nandland_studio.flasher.spi_flash import FlashError  # noqa: E402

GO_BOARD = (0x0403, 0x6010)


@pytest.fixture
def board_plugged_in_after_first_scan(monkeypatch) -> None:
    """Mimic pyftdi: a cached (empty) scan hides the board until the cache is flushed."""
    monkeypatch.setattr(UsbTools, "UsbDevices", {GO_BOARD: set()})

    def fake_list_devices(url=None):
        return [] if GO_BOARD in UsbTools.UsbDevices else [("go-board", 2)]

    def fake_open_from_url(self, url):
        if GO_BOARD in UsbTools.UsbDevices:
            raise OSError("No USB device matches URL")
        raise RuntimeError("reached the board")

    monkeypatch.setattr(pyftdi_ftdi.Ftdi, "list_devices", staticmethod(fake_list_devices))
    monkeypatch.setattr(pyftdi_ftdi.Ftdi, "open_from_url", fake_open_from_url)


def test_channel_a_found_after_replug(board_plugged_in_after_first_scan) -> None:
    assert pyftdi_mpsse.pyftdi_channel_a_present() is True


def test_flash_open_rescans_after_replug(board_plugged_in_after_first_scan) -> None:
    with pytest.raises(FlashError, match="reached the board"):
        pyftdi_mpsse.PyFtdiTransport.open()
