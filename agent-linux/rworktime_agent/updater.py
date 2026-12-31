"""Automatische Updates über GitHub Releases (Tag `linux-agent-v<Version>`).

Installiert wird nur, was nachweislich der Workflow dieses Repos auf main gebaut hat
(`gh attestation verify`) und dessen Selbsttest auf diesem Rechner läuft.
"""

import json
import os
import re
import shutil
import subprocess
import tarfile
import tempfile
import urllib.request
from collections.abc import Callable
from http.client import HTTPException
from pathlib import Path

from .config import Paths

REPO = "rubenvitt/r-worktime"
TAG = "linux-agent-v"
ASSET = "r-worktime-agent-linux.tar.gz"
_RELEASES = f"https://api.github.com/repos/{REPO}/releases?per_page=50"
_MAX_BYTES = 20_000_000


class Rejected(Exception):
    pass


def _parts(version: str) -> tuple[int, ...]:
    return tuple(int(part) for part in version.split("."))


def newest_release(releases: list[dict], current: str) -> tuple[str, str] | None:
    """Neueste veröffentlichte Version mit Paket, falls neuer als `current`."""
    found = []
    for release in releases:
        match = re.fullmatch(re.escape(TAG) + r"(\d+\.\d+\.\d+)", release["tag_name"])
        if not match or release["draft"] or release["prerelease"]:
            continue
        for asset in release["assets"]:
            if asset["name"] == ASSET:
                found.append((match[1], asset["browser_download_url"]))
    newest = max(found, key=lambda item: _parts(item[0]), default=None)
    return newest if newest and _parts(newest[0]) > _parts(current) else None


def fetch(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "r-worktime-agent-linux"})
    with urllib.request.urlopen(request, timeout=30) as response:
        data = response.read(_MAX_BYTES + 1)
    if len(data) > _MAX_BYTES:
        raise OSError("Antwort zu groß")
    return data


def verify(file: Path) -> bool:
    """Prüft die Herkunft; braucht ein angemeldetes gh."""
    command = ["gh", "attestation", "verify", str(file), "--repo", REPO,
               "--signer-workflow", f"{REPO}/.github/workflows/agent-linux.yml", "--source-ref", "refs/heads/main"]
    try:
        return subprocess.run(command, capture_output=True, timeout=120).returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


class Updater:
    def __init__(self, paths: Paths, current: str, verify: Callable[[Path], bool] = verify,
                 fetch: Callable[[str], bytes] = fetch):
        self.restart_needed = False
        self._paths = paths
        self._current = current
        self._verify = verify
        self._fetch = fetch

    def check(self) -> str:
        """Sucht und installiert ein Update; liefert den Status für den Nutzer."""
        try:
            newest = newest_release(json.loads(self._fetch(_RELEASES)), self._current)
            if not newest:
                return "Aktuell"
            version, url = newest
            package = self._fetch(url)
        except (OSError, HTTPException, ValueError, KeyError, TypeError):
            return "Prüfung fehlgeschlagen"
        try:
            self._install(version, package)
        except Rejected as reason:
            return f"Update {version} verworfen: {reason}"
        except OSError:
            return f"Update {version} nicht installierbar"
        self.restart_needed = True
        return f"Installiert: {version}"

    def _install(self, version: str, package: bytes) -> None:
        versions = self._paths.versions
        with tempfile.TemporaryDirectory(dir=versions, prefix=".neu.") as temp:
            file = Path(temp) / ASSET
            file.write_bytes(package)
            if not self._verify(file):
                raise Rejected("Herkunft nicht bestätigt")
            stage = Path(temp) / "stage"
            try:
                with tarfile.open(file) as tar:
                    tar.extractall(stage, filter="data")
            except (tarfile.TarError, EOFError, OSError):
                raise Rejected("Paket beschädigt") from None
            self._try_out(stage / "r-worktime-agent", version)
            target = versions / version
            shutil.rmtree(target, ignore_errors=True)
            os.replace(stage, target)
        previous = self._paths.current.resolve().name
        link = self._paths.current.with_name(".current.neu")
        link.unlink(missing_ok=True)
        link.symlink_to(f"versions/{version}")
        os.replace(link, self._paths.current)
        for old in versions.iterdir():
            if old.name not in (version, previous):
                shutil.rmtree(old, ignore_errors=True)

    @staticmethod
    def _try_out(program: Path, version: str) -> None:
        def call(argument: str):
            return subprocess.run([program, argument], capture_output=True, text=True, timeout=60)
        try:
            if call("--version").stdout.strip() != version:
                raise Rejected("falsche Version im Paket")
            if call("selftest").returncode != 0:
                raise Rejected("Selbsttest gescheitert")
        except (OSError, subprocess.SubprocessError):
            raise Rejected("Selbsttest gescheitert") from None
