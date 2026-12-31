"""Fenstertitel bereinigen."""

import re

# Ladezeichen am Anfang wechseln ständig und würden eine Sitzung in viele Aktivitäten zerlegen
_SPINNER = re.compile(r"^(?:[\u2800-\u28ff◐◓◑◒✳✶✻✽✢·]\s*)+")


def clean_title(title: str) -> str | None:
    return _SPINNER.sub("", title.strip()).strip() or None
