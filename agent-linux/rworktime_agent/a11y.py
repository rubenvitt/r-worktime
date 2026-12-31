"""Fensternamen und Webadressen von Chromium-Browsern über AT-SPI.

Omarchy startet die Browser mit --force-renderer-accessibility, sonst fehlt der Seiteninhalt.
Den Cache von AT-SPI nicht leeren oder abschalten: danach kommen leere Adressen.

Die Abfrage läuft in einem eigenen Kurzprozess: libatspi bricht den ganzen Prozess ab, wenn der
Bus fehlt, und ein hängender Browser darf die Aufzeichnung nicht aufhalten.
"""

import json
import subprocess
import time
import warnings
from pathlib import Path

from .browser import A11yWindow

_CALL_TIMEOUT_MS = 300
_TOTAL_SECONDS = 0.7
_MAX_DEPTH = 12
_MAX_CHILDREN = 80


def windows(pid: int, title: str, run=subprocess.run) -> list[A11yWindow] | None:
    """Fenster des Prozesses, deren Name mit dem Titel beginnt; None, wenn nichts lesbar ist."""
    if not title.strip():
        return None
    program = Path(__file__).resolve().parent.parent / "r-worktime-agent"
    try:
        result = run([program, "a11y-windows", str(pid)], input=title, capture_output=True, text=True, timeout=1)
        if result.returncode != 0:
            return None
        return [A11yWindow(name, url) for name, url in json.loads(result.stdout)]
    except (OSError, ValueError, TypeError, subprocess.SubprocessError):
        return None


def read_windows(pid: int, title: str) -> list[A11yWindow] | None:
    """Die eigentliche Abfrage, nur im Kurzprozess aufrufen."""
    import gi
    gi.require_version("Atspi", "2.0")
    from gi.repository import Atspi, GLib

    Atspi.set_timeout(_CALL_TIMEOUT_MS, _CALL_TIMEOUT_MS)
    deadline = time.monotonic() + _TOTAL_SECONDS

    def children(node):
        for index in range(min(node.get_child_count(), _MAX_CHILDREN)):
            if time.monotonic() > deadline:
                raise TimeoutError
            if child := node.get_child_at_index(index):
                yield child

    def document_url(node, depth=0) -> str | None:
        if node.get_role_name() == "document web":
            return node.get_document_attribute_value("URI") or None
        if depth < _MAX_DEPTH:
            for child in children(node):
                if url := document_url(child, depth + 1):
                    return url
        return None

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", DeprecationWarning)
            return [
                A11yWindow(window.get_name(), document_url(window))
                for app in children(Atspi.get_desktop(0)) if app.get_process_id() == pid
                for window in children(app) if (window.get_name() or "").startswith(title)
            ]
    except (GLib.Error, TimeoutError):
        return None
