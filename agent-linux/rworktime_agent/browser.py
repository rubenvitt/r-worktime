"""Browserfenster ihrer Webadresse zuordnen und private Fenster aussortieren.

Der Fenstertitel aus Hyprland verrät private Fenster nicht. Der Name für die Bedienungshilfen
(AT-SPI) trägt dagegen einen übersetzten Zusatz in Klammern, etwa „… - Google Chrome (anonym)“.
Im Zweifel wird weniger aufgezeichnet.
"""

import re
from dataclasses import dataclass

from .recorder import Sample

# Adresse und private Fenster sind nur hier zuverlässig lesbar
_CHROMIUM = re.compile(r"google-chrome.*|chromium.*|brave-browser.*|microsoft-edge.*|(chrome|brave|msedge)-.+")
# Alle anderen Browser liefern nur den App-Namen
_OTHER = re.compile(r".*(browser|firefox|mozilla|librewolf|waterfox|floorp|vivaldi|opera|helium|ladybird|epiphany"
                    r"|falkon|qutebrowser|thorium|ungoogled).*|zen(-.*)?|io\.github\.zen.*|app\.zen.*")
_BRAND = re.compile(r" - (Google Chrome|Chromium|Brave|Microsoft\u200b? Edge)(?: (?:Beta|Dev|Canary|Unstable|Nightly))?")
_PRIVATE = re.compile(r"\s*\(.+\)\s*")
# Tab-Zustand vor dem Browsernamen, etwa „ – Mikrofon zeichnet auf“ oder „ – Teil der Gruppe X“
_TAB_STATE = re.compile(r"\s+[–-]\s.+")


@dataclass(frozen=True)
class A11yWindow:
    name: str
    url: str | None


def is_chromium(cls: str) -> bool:
    return bool(_CHROMIUM.fullmatch(cls.lower()))


def is_browser(cls: str) -> bool:
    return is_chromium(cls) or bool(_OTHER.fullmatch(cls.lower()))


def _split(name: str) -> tuple[str, str | None]:
    """Teilt in Seitentitel und alles nach dem Browsernamen; None, wenn keiner vorkommt (Web-App)."""
    found = list(_BRAND.finditer(name))
    return (name[:found[-1].start()], name[found[-1].end():]) if found else (name, None)


def page_title(title: str) -> str:
    return _split(title)[0]


def browser_sample(cls: str, app_name: str, title: str, windows: list[A11yWindow] | None) -> Sample | None:
    """Probe für ein Browserfenster; None heißt privat, also nicht aufzeichnen."""
    only_app = Sample(cls, app_name, None, None)
    page = page_title(title)
    if not is_chromium(cls) or not page.strip():
        return only_app
    # Edge nennt private Fenster schon im Titel
    if "inprivate" in title.lower():
        return None
    matches, unclear = [], False
    for window in windows or []:
        if not window.name.startswith(page):
            continue
        name, tail = _split(window.name)
        if tail is None:
            # Web-App ohne Browsernamen: ein Zusatz hängt direkt am Titel
            name, tail = page, window.name[len(page):]
        if _PRIVATE.fullmatch(tail) or "inprivate" in window.name.lower():
            return None
        if name != page and not _TAB_STATE.fullmatch(name[len(page):]):
            continue
        if not tail or (tail.startswith(" - ") and not tail.rstrip().endswith(")")):
            matches.append(window)
        else:
            unclear = True
    if unclear or not matches:
        return only_app
    urls = {window.url for window in matches}
    # Mehrere Fenster mit gleichem Titel: welche Adresse vorn ist, bleibt offen
    return Sample(cls, app_name, title, urls.pop() if len(urls) == 1 else None)
