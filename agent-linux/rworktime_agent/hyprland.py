"""Aktives Fenster und Bildschirmsperre von Hyprland."""

import json
import subprocess
from dataclasses import dataclass


@dataclass(frozen=True)
class Window:
    cls: str
    title: str
    pid: int


def _query(command: str, run) -> dict:
    try:
        result = run(["hyprctl", "-j", command], capture_output=True, text=True, timeout=2, check=True)
        data = json.loads(result.stdout)
    except (OSError, ValueError, subprocess.SubprocessError):
        return {}
    return data if isinstance(data, dict) else {}


def active_window(run=subprocess.run) -> Window | None:
    data = _query("activewindow", run)
    if "class" not in data:
        return None
    return Window(data["class"], data.get("title", ""), data.get("pid", 0))


def is_locked(run=subprocess.run) -> bool:
    """Ohne klare Antwort gilt der Bildschirm als gesperrt."""
    return _query("locked", run).get("locked", True) is not False


if __name__ == "__main__":
    window = active_window()
    print("Klasse:", window and window.cls, "| Titel lesbar:", bool(window and window.title), "| gesperrt:", is_locked())
