"""Aufzeichnen und senden. `Agent` ist die Logik, `run` hängt sie an GLib und systemd."""

import functools
import json
import os
import shutil
import signal
import socket
import sys
import threading
import time
from collections.abc import Callable
from datetime import datetime, timezone
from pathlib import Path

from . import VERSION, a11y, hyprland, token_store
from .apps import app_name, declares_browser
from .browser import A11yWindow, browser_sample, is_browser, page_title
from .config import Config, ConfigError, Paths, write_private
from .hyprland import Window
from .recorder import Recorder, Sample
from .titles import clean_title
from .updater import Updater
from .uploader import UNTRUSTED, Uploader, http_post
from .wayland_idle import IdleWatcher

A11yReader = Callable[[int, str], list[A11yWindow] | None]
_NOT_CONFIGURED = "Nicht eingerichtet"
_UNSAVED = "Warteschlange nicht gespeichert"
# Hier muss der Nutzer etwas tun; ein fehlendes Netz erledigt sich von selbst
_NEEDS_ATTENTION = {_NOT_CONFIGURED, "Token fehlt", "Token ungültig", _UNSAVED, UNTRUSTED}


def log(message: str) -> None:
    print(message, flush=True)


def device_name() -> str:
    return f"linux:{socket.gethostname()}"


@functools.lru_cache(maxsize=256)
def _app(cls: str) -> tuple[str, bool]:
    """Name und ob es ein Browser ist."""
    dirs = [Path.home() / ".local/share", *map(Path, (os.environ.get("XDG_DATA_DIRS") or "/usr/local/share:/usr/share").split(":"))]
    dirs = [directory / "applications" for directory in dirs]
    return app_name(cls, dirs), is_browser(cls) or declares_browser(cls, dirs)


def next_sample(window: Window | None, locked: bool, idle_since: datetime | None, paused: bool,
                read_a11y: A11yReader, send_titles: bool) -> Sample | None:
    if window is None or locked or idle_since or paused:
        return None
    name, browser = _app(window.cls)
    if browser:
        # Auch ohne Titel nachsehen: private Fenster zählen nie
        sample = browser_sample(window.cls, name, window.title, read_a11y(window.pid, page_title(window.title)))
    else:
        sample = Sample(window.cls or None, name, clean_title(window.title), None)
    if sample and not send_titles:
        return Sample(sample.bundle_id, sample.app_name, None, None)
    return sample


def toggle_paused(paths: Paths) -> bool:
    """Schaltet um; True heißt jetzt pausiert."""
    if paths.paused.exists():
        paths.paused.unlink()
        return False
    write_private(paths.paused, "")
    return True


def sync_plugin(source: Path, target: Path) -> bool:
    """Bringt das Leisten-Widget auf den Stand dieser Version; ein entferntes bleibt entfernt."""
    if not target.is_dir():
        return False

    def files(root: Path) -> dict[Path, bytes]:
        return {file.relative_to(root): file.read_bytes() for file in root.rglob("*") if file.is_file()}

    wanted, present = files(source), files(target)
    if wanted == present:
        return False
    for name in present.keys() - wanted.keys():
        (target / name).unlink()
    for name in wanted:
        if wanted[name] != present.get(name):
            (target / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source / name, target / name)
    return True


class Agent:
    def __init__(self, config: Config | None, paths: Paths, device: str, post: Callable[[list[dict]], int],
                 window: Callable[[], Window | None], locked: Callable[[], bool], read_a11y: A11yReader,
                 now: Callable[[], datetime] = lambda: datetime.now(timezone.utc)):
        self.config = config
        self.update_status = ""
        self._paths = paths
        self._recorder = Recorder(device)
        self._uploader = Uploader(paths.queue, post)
        self._window, self._locked, self._read_a11y, self._now = window, locked, read_a11y, now
        self._error = None if config else _NOT_CONFIGURED
        self._state = "idle"
        self._written = None

    @property
    def pending(self) -> int:
        return self._uploader.count

    def tick(self, idle_since: datetime | None) -> None:
        if self.config:
            paused = self._paths.paused.exists()
            sample = None
            if not paused and not idle_since:
                sample = next_sample(self._window(), self._locked(), None, False, self._read_a11y,
                                     self.config.send_titles)
            self._uploader.enqueue(self._recorder.observe(sample, idle_since or self._now()))
            self._state = "paused" if paused else "recording" if sample else "idle"
        self.write_status()

    def finish(self) -> None:
        """Laufende Aktivität sichern, z. B. vor Beenden, Update oder Ruhezustand."""
        self._uploader.enqueue(self._recorder.finish(self._now()))

    def flush(self) -> None:
        if not self.config:
            return
        error = self._uploader.flush()
        if error and error != self._error:
            log(f"Versand: {error}, {self.pending} offen")
        self._error = error
        self.write_status()

    def write_status(self) -> None:
        error = _UNSAVED if self._uploader.unsaved else self._error
        attention = error in _NEEDS_ATTENTION and self._state != "paused"
        status = {
            "state": "error" if attention else self._state,
            "pending": self.pending,
            "error": error,
            "version": VERSION,
            "update": self.update_status,
        }
        if status != self._written:
            try:
                write_private(self._paths.status, json.dumps(status, ensure_ascii=False))
                self._written = status
            except OSError:
                pass  # nur die Anzeige; der nächste Takt versucht es erneut


def run(paths: Paths) -> int:
    from gi.repository import GLib

    loop = GLib.MainLoop()
    updater = Updater(paths, VERSION)
    agent = _agent(paths)

    def stop():
        loop.quit()
        return GLib.SOURCE_REMOVE

    def update():
        agent.update_status = updater.check()
        log(f"Update: {agent.update_status}")
        agent.write_status()
        if updater.restart_needed:
            # systemd startet danach die neue Version
            GLib.idle_add(stop)

    # Zuerst nach Updates sehen: So kommt auch eine Version weg, die danach nicht startet.
    # Nur die installierte Version aktualisiert sich, nicht ein Lauf aus dem Repo.
    first_update = threading.Thread(target=update, daemon=True)
    installed = Path(__file__).resolve().is_relative_to(paths.versions.resolve())
    if installed:
        first_update.start()
    try:
        exit_code = _record(paths, agent, loop, stop, update if installed else None)
    except Exception as error:  # Inhalt könnte Titel enthalten, deshalb nur die Art
        log(f"Start gescheitert: {type(error).__name__}")
        exit_code = 1
    agent.finish()
    log(f"Beendet, {agent.pending} Aktivitäten offen")
    if exit_code and installed:
        # systemd darf den Dienst auch während des Wartens beenden
        for signo in (signal.SIGINT, signal.SIGTERM):
            signal.signal(signo, signal.SIG_DFL)
        first_update.join(300)
        # Jeder Neustart fragt GitHub; das Limit liegt bei 60 Anfragen je Stunde
        time.sleep(0 if updater.restart_needed else 60)
    return exit_code


def _agent(paths: Paths) -> Agent:
    try:
        config = Config.load(paths.config)
    except ConfigError as error:
        log(str(error))
        config = None
    post = http_post(config.server, token_store.load, paths.certificate) if config else (lambda batch: 0)
    return Agent(config, paths, device_name(), post, hyprland.active_window, hyprland.is_locked, a11y.windows)


def _record(paths: Paths, agent: Agent, loop, stop: Callable[[], bool], update: Callable[[], None] | None) -> int:
    """Hängt den Agenten an Uhr, Eingaben und Ruhezustand, bis `loop` endet."""
    import gi
    gi.require_version("GLibUnix", "2.0")
    from gi.repository import Gio, GLib, GLibUnix

    idle = IdleWatcher()
    exit_code = 0
    sending = threading.Lock()

    def guarded(work):
        """GLib entfernt einen Takt, dessen Funktion scheitert. Dann lieber ganz neu starten."""
        def call(*_):
            nonlocal exit_code
            try:
                work()
                return GLib.SOURCE_CONTINUE
            except Exception as error:
                log(f"Aufzeichnung gescheitert: {type(error).__name__}")
                exit_code = 1
                return stop()
        return call

    def tick():
        agent.tick(idle.idle_since)

    def on_idle_event():
        idle.dispatch()
        tick()

    def flush():
        with sending:
            agent.flush()

    def start_flush():
        # Läuft noch ein Versand, reicht der nächste Takt
        if not sending.locked():
            threading.Thread(target=flush, daemon=True).start()

    def on_sleep(_bus, _sender, _path, _interface, _signal, parameters):
        if parameters.unpack()[0]:
            agent.finish()

    # Referenzen halten, sonst enden Bus und Dateiüberwachung
    bus = Gio.bus_get_sync(Gio.BusType.SYSTEM, None)
    bus.signal_subscribe("org.freedesktop.login1", "org.freedesktop.login1.Manager", "PrepareForSleep",
                         "/org/freedesktop/login1", None, Gio.DBusSignalFlags.NONE, on_sleep)
    paths.paused.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    monitor = Gio.File.new_for_path(str(paths.paused)).monitor_file(Gio.FileMonitorFlags.NONE, None)
    monitor.connect("changed", guarded(tick))
    GLibUnix.fd_add_full(GLib.PRIORITY_DEFAULT, idle.fileno(), GLib.IOCondition.IN | GLib.IOCondition.HUP,
                         guarded(on_idle_event))
    for signo in (signal.SIGINT, signal.SIGTERM):
        GLibUnix.signal_add(GLib.PRIORITY_HIGH, signo, stop)
    GLib.timeout_add_seconds(5, guarded(tick))
    GLib.timeout_add_seconds(60, guarded(start_flush))
    if update:
        try:
            sync_plugin(Path(__file__).resolve().parent.parent / "plugin", paths.plugin)
        except OSError as error:
            log(f"Leisten-Widget nicht aktualisiert: {error.strerror}")
        GLib.timeout_add_seconds(6 * 3600, guarded(lambda: threading.Thread(target=update, daemon=True).start()))
    log(f"Version {VERSION} läuft für {device_name()}, {agent.pending} Aktivitäten offen")
    tick()
    start_flush()
    loop.run()
    return exit_code


def selftest() -> None:
    """Prüft vor einem Update, ob diese Version hier überhaupt laufen kann."""
    import gi
    for module, version in (("Atspi", "2.0"), ("Secret", "1"), ("GLibUnix", "2.0")):
        gi.require_version(module, version)
    from gi.repository import Atspi, Gio, GLibUnix, Secret  # noqa: F401
    recorder = Recorder("linux:selftest")
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)
    recorder.observe(Sample("a", "A", None, None), start)
    if len(recorder.observe(None, start.replace(second=10))) != 1:
        sys.exit("selftest: Aufzeichnung fehlerhaft")


def doctor(paths: Paths) -> dict:
    """Zustand ohne Inhalte: keine Titel, keine Adressen, kein Token."""
    try:
        server = Config.load(paths.config).server
    except ConfigError as error:
        server = str(error)
    window = hyprland.active_window()
    report = {
        "version": VERSION,
        "device": device_name(),
        "server": server,
        "token": bool(token_store.load()),
        "fenster": bool(window),
        "titel": bool(window and window.title),
        "gesperrt": hyprland.is_locked(),
    }
    if window and is_browser(window.cls):
        found = a11y.windows(window.pid, page_title(window.title))
        report["webadresse"] = bool(found and any(item.url for item in found))
    try:
        IdleWatcher()
        report["untaetigkeit"] = True
    except (OSError, ConnectionError) as error:
        report["untaetigkeit"] = str(error)
    return report
