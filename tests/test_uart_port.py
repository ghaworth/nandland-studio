"""Unit tests for picking the FPGA board UART port from the serial port list."""

from __future__ import annotations

import sys
from types import SimpleNamespace

import pytest
from serial.tools import list_ports

from nandland_studio.serial_bridge.uart_ws import find_uart_port


def _port(device: str, *, serial: str | None, description: str, location: str | None) -> SimpleNamespace:
    return SimpleNamespace(
        device=device,
        vid=0x0403,
        pid=0x6010,
        serial_number=serial,
        description=description,
        location=location,
    )


@pytest.fixture(autouse=True)
def _not_windows(monkeypatch) -> None:
    monkeypatch.setattr(sys, "platform", "linux")


def test_linux_go_board_without_serial_uses_interface_number(monkeypatch) -> None:
    # Go Board on Linux: no EEPROM serial, both channels share one description.
    ports = [
        _port("/dev/ttyUSB1", serial=None, description="Dual RS232-HS - Dual RS232-HS", location="3-9:1.1"),
        _port("/dev/ttyUSB0", serial=None, description="Dual RS232-HS - Dual RS232-HS", location="3-9:1.0"),
    ]
    monkeypatch.setattr(list_ports, "comports", lambda: ports)
    assert find_uart_port() == "/dev/ttyUSB1"


def test_linux_go_board_never_picks_channel_a(monkeypatch) -> None:
    ports = [_port("/dev/ttyUSB0", serial=None, description="Dual RS232-HS - Dual RS232-HS", location="3-9:1.0")]
    monkeypatch.setattr(list_ports, "comports", lambda: ports)
    assert find_uart_port() is None


def test_channel_b_by_serial_suffix_still_works(monkeypatch) -> None:
    ports = [
        _port("/dev/ttyUSB0", serial="FT1234A", description="Dual RS232-HS", location=None),
        _port("/dev/ttyUSB1", serial="FT1234B", description="Dual RS232-HS", location=None),
    ]
    monkeypatch.setattr(list_ports, "comports", lambda: ports)
    assert find_uart_port() == "/dev/ttyUSB1"
