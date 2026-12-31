"""Fensternamen und Webadressen von Chromium-Browsern über AT-SPI.

Omarchy startet die Browser mit --force-renderer-accessibility, sonst fehlt der Seiteninhalt.
Den Cache von AT-SPI nicht leeren oder abschalten: danach kommen leere Adressen.
"""

import time
import warnings

from .browser import A11yWindow

_CALL_TIMEOUT_MS = 300
_TOTAL_SECONDS = 0.7
_MAX_DEPTH = 12
_MAX_CHILDREN = 80


def windows(pid: int, title: str) -> list[A11yWindow] | None:
    """Fenster des Prozesses, deren Name mit dem Titel beginnt; None, wenn nichts lesbar ist."""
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
