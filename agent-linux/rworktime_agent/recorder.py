"""Fasst gleiche aufeinanderfolgende Proben zu Aktivitäten zusammen.

Übertragung von agent/Sources/RWorktimeAgent/Recorder.swift, reine Logik ohne Systemzugriff.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone


@dataclass(frozen=True)
class Sample:
    """Was gerade im Vordergrund ist."""

    bundle_id: str | None
    app_name: str
    title: str | None
    path: str | None


@dataclass(frozen=True)
class Activity:
    """Abgeschlossene Aktivität, so wie der Server sie annimmt."""

    device: str
    start: datetime
    end: datetime
    bundle_id: str | None
    app_name: str
    title: str | None
    path: str | None

    def to_json(self) -> dict:
        return {
            "device": self.device,
            "start": _iso(self.start),
            "end": _iso(self.end),
            "bundleId": self.bundle_id,
            "appName": self.app_name,
            "title": self.title,
            "path": self.path,
        }

    @classmethod
    def from_json(cls, data: dict) -> "Activity":
        return cls(
            data["device"], datetime.fromisoformat(data["start"]), datetime.fromisoformat(data["end"]),
            data.get("bundleId"), data["appName"], data.get("title"), data.get("path"),
        )


def _iso(moment: datetime) -> str:
    return moment.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _clip(text: str | None, limit: int) -> str | None:
    return text[:limit] if text else text


class Recorder:
    def __init__(self, device: str, max_gap: float = 30, split_after: float = 300, hold_back: float = 180):
        self.device = device
        # Längere Lücke zwischen zwei Proben (Ruhezustand) beendet die Aktivität beim letzten Sehen
        self.max_gap = timedelta(seconds=max_gap)
        # Lange Aktivitäten werden geteilt, damit sie zeitnah beim Server ankommen
        self.split_after = timedelta(seconds=split_after)
        # So weit kann die Untätigkeits-Erkennung zurückdatieren; dieser Teil bleibt beim Teilen offen
        self.hold_back = timedelta(seconds=hold_back)
        self._current: tuple[Sample, datetime, datetime] | None = None

    def observe(self, sample: Sample | None, at: datetime) -> list[Activity]:
        """`sample is None` heißt untätig; `at` ist dann der Zeitpunkt der letzten Eingabe."""
        closed: list[Activity] = []
        if self._current:
            current, start, last_seen = self._current
            gap = at - last_seen > self.max_gap
            if not gap and sample == current:
                if at - start >= self.split_after + self.hold_back:
                    cut = at - self.hold_back
                    closed = self._close(current, start, cut)
                    start = cut
                self._current = (current, start, at)
                return closed
            closed = self._close(current, start, last_seen if gap else at)
            self._current = None
        if sample:
            self._current = (sample, at, at)
        return closed

    def finish(self, at: datetime) -> list[Activity]:
        """Schließt die laufende Aktivität, z. B. beim Beenden."""
        if not self._current:
            return []
        sample, start, last_seen = self._current
        self._current = None
        return self._close(sample, start, min(at, last_seen + self.max_gap))

    def _close(self, sample: Sample, start: datetime, end: datetime) -> list[Activity]:
        if end - start < timedelta(seconds=1):
            return []
        # Feldgrenzen der API
        return [Activity(self.device, start, end, _clip(sample.bundle_id, 300), sample.app_name[:300],
                         _clip(sample.title, 2000), _clip(sample.path, 4000))]
