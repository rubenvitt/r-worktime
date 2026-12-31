"""Hält fertige Aktivitäten auf der Platte, bis der Server sie angenommen hat."""

import json
import os
import ssl
import threading
import urllib.error
import urllib.request
from collections.abc import Callable
from http.client import HTTPException
from pathlib import Path

from .config import write_private
from .recorder import Activity

BATCH_SIZE = 1000
UNTRUSTED = "Zertifikat des Servers nicht vertrauenswürdig"


class NoToken(Exception):
    pass


class Uploader:
    """enqueue läuft im Hauptthread, flush in einem eigenen."""

    def __init__(self, queue_path: Path, post: Callable[[list[dict]], int]):
        self._path = queue_path
        self._post = post
        self._lock = threading.Lock()
        self._pending = self._load()
        # Letztes Speichern gescheitert, etwa bei vollem Datenträger; flush versucht es erneut
        self.unsaved = False

    @property
    def count(self) -> int:
        return len(self._pending)

    def enqueue(self, activities: list[Activity]) -> None:
        if activities:
            with self._lock:
                self._pending += [activity.to_json() for activity in activities]
                self._persist()

    def flush(self) -> str | None:
        """Schickt alles Offene; liefert einen Fehlertext oder None."""
        rejected = 0
        if self.unsaved:
            with self._lock:
                self._persist()
        while batch := self._pending[:BATCH_SIZE]:
            try:
                status = self._post(batch)
            except NoToken:
                return "Token fehlt"
            except (OSError, HTTPException) as error:
                if isinstance(getattr(error, "reason", error), ssl.SSLCertVerificationError):
                    return UNTRUSTED
                return "Server nicht erreichbar"
            if status in (401, 403):
                return "Token ungültig"
            if status == 400:
                # Ungültige Daten würden die Warteschlange sonst für immer blockieren
                rejected += len(batch)
            elif not 200 <= status < 300:
                return f"Server antwortet mit {status}"
            with self._lock:
                del self._pending[:len(batch)]
                self._persist()
        return f"Server hat {rejected} Aktivitäten abgelehnt" if rejected else None

    def _load(self) -> list[dict]:
        try:
            data = json.loads(self._path.read_text(encoding="utf-8"))
            return [Activity.from_json(item).to_json() for item in data]
        except FileNotFoundError:
            return []
        except (ValueError, KeyError, TypeError):
            os.replace(self._path, self._path.with_name(self._path.name + ".defekt"))
            return []

    def _persist(self) -> None:
        try:
            write_private(self._path, json.dumps(self._pending, ensure_ascii=False))
            self.unsaved = False
        except OSError:
            self.unsaved = True


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    # Der Token darf nie an eine andere Adresse gehen
    def redirect_request(self, *args):
        return None


def http_post(server: str, load_token: Callable[[], str | None],
              certificate: Path | None = None) -> Callable[[list[dict]], int]:
    """`certificate` gilt zusätzlich zu den Zertifikaten des Systems, siehe trust.py."""
    context = ssl.create_default_context()
    # Ohne dies (Standard erst ab Python 3.13) zählt nur ein Stammzertifikat als Vertrauensanker
    context.verify_flags |= ssl.VERIFY_X509_PARTIAL_CHAIN
    if certificate and certificate.exists():
        context.load_verify_locations(cafile=certificate)
    opener = urllib.request.build_opener(_NoRedirect, urllib.request.HTTPSHandler(context=context))

    def post(batch: list[dict]) -> int:
        token = load_token()
        if not token:
            raise NoToken
        request = urllib.request.Request(
            f"{server}/api/tracking/activities",
            data=json.dumps({"activities": batch}).encode(),
            headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json",
                     "User-Agent": "r-worktime-agent-linux"},
            method="POST",
        )
        try:
            with opener.open(request, timeout=30) as response:
                return response.status
        except urllib.error.HTTPError as error:
            error.close()
            return error.code

    return post
