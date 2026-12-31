"""Untätigkeit über das Wayland-Protokoll ext-idle-notify-v1, direkt über den Socket.

Version 2 meldet mit get_input_idle_notification nur echte Eingaben. Wachhalter wie laufende
Videos zählen dadurch nicht als Aktivität, wie beim Mac-Agenten.
"""

import os
import socket
import struct
from collections.abc import Callable
from datetime import datetime, timedelta, timezone

_DISPLAY, _REGISTRY, _SYNC, _SEAT, _NOTIFIER, _NOTIFICATION = range(1, 7)


def _connect() -> socket.socket:
    path = os.path.join(os.environ["XDG_RUNTIME_DIR"], os.environ.get("WAYLAND_DISPLAY", "wayland-0"))
    sock = socket.socket(socket.AF_UNIX)
    sock.connect(path)
    return sock


def _string(value: str) -> bytes:
    raw = value.encode() + b"\0"
    return struct.pack("<I", len(raw)) + raw + b"\0" * (-len(raw) % 4)


class IdleWatcher:
    def __init__(self, timeout_ms: int = 180_000, sock: socket.socket | None = None,
                 now: Callable[[], datetime] = lambda: datetime.now(timezone.utc)):
        self.idle_since: datetime | None = None
        self._timeout = timedelta(milliseconds=timeout_ms)
        self._now = now
        self._buffer = b""
        self._globals: dict[str, tuple[int, int]] = {}
        self._ready = False
        self._sock = sock or _connect()
        self._sock.settimeout(5)
        self._request(_DISPLAY, 1, struct.pack("<I", _REGISTRY))
        self._request(_DISPLAY, 0, struct.pack("<I", _SYNC))
        while not self._ready:
            self._receive()
        if "wl_seat" not in self._globals or self._globals.get("ext_idle_notifier_v1", (0, 0))[1] < 2:
            raise ConnectionError("Compositor meldet keine Untätigkeit (ext_idle_notifier_v1 ab Version 2)")
        self._bind("wl_seat", 1, _SEAT)
        self._bind("ext_idle_notifier_v1", 2, _NOTIFIER)
        self._request(_NOTIFIER, 2, struct.pack("<III", _NOTIFICATION, timeout_ms, _SEAT))

    def fileno(self) -> int:
        return self._sock.fileno()

    def dispatch(self) -> None:
        """Verarbeitet, was anliegt. Aufrufen, wenn der Socket lesbar ist."""
        self._receive()

    def _request(self, target: int, opcode: int, body: bytes) -> None:
        self._sock.sendall(struct.pack("<IHH", target, opcode, 8 + len(body)) + body)

    def _bind(self, interface: str, version: int, new_id: int) -> None:
        body = struct.pack("<I", self._globals[interface][0]) + _string(interface) + struct.pack("<II", version, new_id)
        self._request(_REGISTRY, 0, body)

    def _receive(self) -> None:
        data = self._sock.recv(65536)
        if not data:
            raise ConnectionError("Verbindung zum Compositor beendet")
        self._buffer += data
        while len(self._buffer) >= 8:
            target, opcode, size = struct.unpack("<IHH", self._buffer[:8])
            if size < 8:
                raise ConnectionError("Ungültige Wayland-Nachricht")
            if len(self._buffer) < size:
                break
            body, self._buffer = self._buffer[8:size], self._buffer[size:]
            self._handle(target, opcode, body)

    def _handle(self, target: int, opcode: int, body: bytes) -> None:
        if target == _DISPLAY and opcode == 0:
            raise ConnectionError("Wayland-Protokollfehler")
        if target == _REGISTRY and opcode == 0:
            name, length = struct.unpack("<II", body[:8])
            self._globals[body[8:8 + length - 1].decode()] = (name, struct.unpack("<I", body[-4:])[0])
        elif target == _SYNC:
            self._ready = True
        elif target == _NOTIFICATION:
            self.idle_since = self._now() - self._timeout if opcode == 0 else None
