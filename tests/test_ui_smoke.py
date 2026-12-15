"""Headless browser E2E smoke test that drives the real Nandland Studio UI.

Catches JS boot errors (ReferenceError, SyntaxError, failed fetches), broken
modals, board-picker regressions, tutorial gating, and settings toggles before
any release can ship.
"""

from __future__ import annotations

import socket
import threading
import time

import pytest
import uvicorn

from nandland_studio.boards import list_boards
from nandland_studio.server import app


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _launch_browser(p):
    """Launch Playwright Chromium, falling back to system Chrome/Edge if bundled browser isn't installed."""
    last_err = None
    for kwargs in (
        {"headless": True},
        {"headless": True, "channel": "msedge"},
        {"headless": True, "channel": "chrome"},
    ):
        try:
            return p.chromium.launch(**kwargs)
        except Exception as exc:
            last_err = exc
    pytest.skip(f"No Chromium/Edge/Chrome browser available for Playwright UI smoke test: {last_err}")


@pytest.fixture(scope="module")
def live_server_url() -> str:
    port = _free_port()
    config = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning")
    server = uvicorn.Server(config)
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()

    deadline = time.monotonic() + 10.0
    while time.monotonic() < deadline:
        if server.started:
            break
        time.sleep(0.05)
    assert server.started, "Uvicorn test server failed to start"

    yield f"http://127.0.0.1:{port}"

    server.should_exit = True
    thread.join(timeout=5.0)


def test_ui_boot_boards_tutorials_and_settings(live_server_url: str, monkeypatch: pytest.MonkeyPatch, tmp_path) -> None:
    pw = pytest.importorskip("playwright.sync_api")

    from nandland_studio import telemetry

    monkeypatch.setattr(telemetry, "data_root", lambda: tmp_path)

    page_errors: list[str] = []
    console_errors: list[str] = []

    with pw.sync_playwright() as p:
        browser = _launch_browser(p)
        try:
            page = browser.new_page(viewport={"width": 1440, "height": 900})
            page.on("pageerror", lambda exc: page_errors.append(str(exc)))
            page.on(
                "console",
                lambda msg: console_errors.append(msg.text) if msg.type == "error" else None,
            )

            page.goto(live_server_url, wait_until="networkidle")
            # Wait for /api/boards + /api/templates init to settle
            page.wait_for_function("() => window.boardsMap ? true : document.querySelector('#board-picker-name')?.textContent.length > 0")

            # 1. Board picker lists all registered boards
            page.click("#btn-board-picker")
            page.wait_for_selector("#board-modal-backdrop:not([hidden])")
            board_cards = page.locator("#board-modal-grid .board-card")
            expected_count = len(list_boards())
            assert board_cards.count() == expected_count, f"Expected {expected_count} board cards, got {board_cards.count()}"
            grid_text = page.locator("#board-modal-grid").inner_text()
            for expected_name in ("Go Board", "iCESugar-Pro", "Tang Nano 9K", "Alchitry Cu"):
                assert expected_name in grid_text

            # Board cards must not collapse to fit the modal; the grid should scroll vertically.
            layout = page.evaluate("""() => {
                const grid = document.querySelector('#board-modal-grid');
                const cards = Array.from(document.querySelectorAll('#board-modal-grid .board-card'));
                return {
                    scrollH: grid.scrollHeight,
                    clientH: grid.clientHeight,
                    minCardH: Math.min(...cards.map(c => c.getBoundingClientRect().height)),
                };
            }""")
            assert layout["minCardH"] >= 200, f"Board cards collapsed: {layout}"
            assert layout["scrollH"] > layout["clientH"], f"Board grid is not scrollable: {layout}"

            # Close board modal
            page.click("#board-modal-close")
            page.wait_for_selector("#board-modal-backdrop[hidden]", state="attached")

            # 2. Tutorials modal on Go Board has unlocked tutorials
            page.click("#btn-template")
            page.wait_for_selector("#template-modal-backdrop:not([hidden])")
            assert page.locator("#tpl-modal-list .tpl-card:not(.locked)").count() >= 10
            assert page.locator("#tpl-modal-list .tpl-card.locked").count() == 0
            page.click("#template-modal-close")
            page.wait_for_selector("#template-modal-backdrop[hidden]", state="attached")

            # 3. Open Hardware view and switch to iCESugar-Pro -> Board SVG switches away from Go Board, and Tutorials shows Blinky unlocked + Go Board tutorials locked
            page.click("#btn-pinout")
            page.wait_for_selector(".pinout-wrap:not([hidden])")
            assert page.locator("#board-svg").is_visible()
            assert not page.locator("#generic-board-svg").is_visible()

            page.click("#btn-board-picker")
            page.wait_for_selector("#board-modal-backdrop:not([hidden])")
            page.locator("#board-modal-grid .board-card", has_text="iCESugar-Pro").click()
            page.wait_for_function("() => document.querySelector('#board-picker-name')?.textContent.includes('iCESugar-Pro')")

            assert not page.locator("#board-svg").is_visible(), "Go Board SVG remained visible after switching to iCESugar-Pro"
            assert page.locator("#generic-board-svg").is_visible(), "Target board SVG stayed hidden after switching to iCESugar-Pro"

            page.click("#btn-template")
            page.wait_for_selector("#template-modal-backdrop:not([hidden])")
            assert page.locator("#tpl-modal-list .tpl-card:not(.locked)").count() >= 1
            assert page.locator("#tpl-modal-list .tpl-card.locked").count() >= 10
            assert page.locator("#tpl-modal-list .tpl-goboard-banner").is_visible()
            page.click("#template-modal-close")

            # 4. Settings -> Anonymous usage stats toggle works without errors
            page.click("#btn-settings")
            page.wait_for_selector("#settings:not([hidden])")
            cb = page.locator("#opt-telemetry")
            assert cb.is_visible()
            cb.click()
            page.wait_for_timeout(150)

            assert page_errors == [], f"Uncaught page errors: {page_errors}"
            assert console_errors == [], f"Console errors: {console_errors}"
        finally:
            browser.close()
