"""Lesbare App-Namen zu Fensterklassen."""

from pathlib import Path

# Wie am Mac, damit Vorschlagsregeln auf beiden Rechnern greifen
_FIXED = {
    "google-chrome": "Google Chrome",
    "brave-browser": "Brave Browser",
    "microsoft-edge": "Microsoft Edge",
    "com.anthropic.claude": "Claude",
    "code": "Code",
    "1password": "1Password",
}


def app_name(window_class: str, desktop_dirs: list[Path]) -> str:
    if not window_class:
        return "Unbekannt"
    if fixed := _FIXED.get(window_class.lower()):
        return fixed
    if "/" in window_class:
        return window_class
    for directory in desktop_dirs:
        if name := _entry(directory / f"{window_class}.desktop").get("Name"):
            return name
    for directory in desktop_dirs:
        for file in sorted(directory.glob("*.desktop")):
            entry = _entry(file)
            if entry.get("StartupWMClass", "").lower() == window_class.lower() and entry.get("Name"):
                return entry["Name"]
    return window_class


def _entry(file: Path) -> dict[str, str]:
    """Schlüssel aus [Desktop Entry]; leer, wenn die Datei fehlt."""
    try:
        lines = file.read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return {}
    result: dict[str, str] = {}
    active = False
    for line in lines:
        if line.startswith("["):
            active = line.strip() == "[Desktop Entry]"
        elif active and "=" in line:
            key, value = line.split("=", 1)
            result.setdefault(key.strip(), value.strip())
    return result
