"""Pfade und Einstellungen."""

import json
import os
import tempfile
from collections.abc import Mapping
from dataclasses import asdict, dataclass
from pathlib import Path
from urllib.parse import urlsplit

APP = "r-worktime-agent"


class ConfigError(Exception):
    pass


@dataclass(frozen=True)
class Paths:
    config: Path
    certificate: Path
    queue: Path
    status: Path
    paused: Path
    versions: Path
    current: Path
    plugin: Path

    @classmethod
    def from_env(cls, env: Mapping[str, str] = os.environ) -> "Paths":
        home = Path(env["HOME"])
        config = Path(env.get("XDG_CONFIG_HOME") or home / ".config")
        state = Path(env.get("XDG_STATE_HOME") or home / ".local/state") / APP
        data = home / ".local/share" / APP  # fest, die systemd-Unit verweist darauf
        runtime = Path(env["XDG_RUNTIME_DIR"]) / APP
        return cls(config / APP / "config.json", config / APP / "server.pem", state / "queue.json", runtime / "status.json", runtime / "paused",
                   data / "versions", data / "current", config / "omarchy/plugins/rubenvitt.worktime")


@dataclass(frozen=True)
class Config:
    server: str
    # Fenstertitel und Webadressen mitschicken
    send_titles: bool = True

    def __post_init__(self):
        url = urlsplit(self.server)
        if not url.hostname or not (url.scheme == "https" or (url.scheme == "http" and url.hostname == "localhost")):
            raise ConfigError("Server-Adresse muss mit https:// beginnen")
        object.__setattr__(self, "server", self.server.rstrip("/"))

    @classmethod
    def load(cls, file: Path) -> "Config":
        try:
            data = json.loads(file.read_text(encoding="utf-8"))
            return cls(data["server"], bool(data.get("send_titles", True)))
        except OSError:
            raise ConfigError("Nicht eingerichtet: r-worktime-agent configure --server <URL>") from None
        except (ValueError, KeyError, TypeError, AttributeError):
            raise ConfigError(f"{file} ist ungültig") from None

    def save(self, file: Path) -> None:
        write_private(file, json.dumps(asdict(self), indent=2) + "\n")


def write_private(file: Path, text: str) -> None:
    """Atomar schreiben, nur für den Nutzer lesbar."""
    file.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    # mkstemp legt die Datei mit 0600 an
    handle, temp = tempfile.mkstemp(dir=file.parent, prefix=f".{file.name}.")
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as stream:
            stream.write(text)
        os.replace(temp, file)
    except BaseException:
        Path(temp).unlink(missing_ok=True)
        raise
