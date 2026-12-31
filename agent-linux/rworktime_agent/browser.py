"""Browserfenster ihrer Webadresse zuordnen und private Fenster aussortieren.

Der Fenstertitel aus Hyprland verrät private Fenster nicht. Der Name für die Bedienungshilfen
(AT-SPI) trägt dagegen einen übersetzten Zusatz in Klammern, etwa „… - Google Chrome (anonym)“.
Im Zweifel wird weniger aufgezeichnet.
"""

import re
from dataclasses import dataclass

from .recorder import Sample

_CHROMIUM = {"google-chrome", "google-chrome-beta", "google-chrome-unstable", "chromium", "brave-browser",
             "microsoft-edge", "vivaldi-stable"}
_OTHER = {"firefox", "firefox-developer-edition", "org.mozilla.firefox", "zen", "zen-browser", "librewolf", "opera"}
# Nur hier heißt ein Zusatz mit Bindestrich sicher Profilname
_PROFILE_SUFFIX = {"google-chrome", "google-chrome-beta", "google-chrome-unstable", "chromium"}


@dataclass(frozen=True)
class A11yWindow:
    name: str
    url: str | None


def is_chromium(cls: str) -> bool:
    cls = cls.lower()
    # Web-Apps heißen chrome-<Adresse>-<Profil>, bei Brave und Edge entsprechend
    return cls in _CHROMIUM or cls.startswith(("chrome-", "brave-", "msedge-"))


def is_browser(cls: str) -> bool:
    return is_chromium(cls) or cls.lower() in _OTHER


def browser_sample(cls: str, app_name: str, title: str, windows: list[A11yWindow] | None) -> Sample | None:
    """Probe für ein Browserfenster; None heißt privat, also nicht aufzeichnen."""
    only_app = Sample(cls, app_name, None, None)
    if not is_chromium(cls) or not windows or not title:
        return only_app
    matches = []
    for window in windows:
        if not window.name.startswith(title):
            continue
        suffix = window.name[len(title):]
        if re.search(r"\(.+\)\s*$", suffix):
            return None
        if not suffix or (cls.lower() in _PROFILE_SUFFIX and suffix.startswith(" - ")):
            matches.append(window)
    if not matches:
        return only_app
    urls = {window.url for window in matches}
    # Mehrere Fenster mit gleichem Titel: welche Adresse vorn ist, bleibt offen
    return Sample(cls, app_name, title, urls.pop() if len(urls) == 1 else None)
