"""Kommandozeile."""

import argparse
import ctypes
import getpass
import json
import subprocess
import sys

from . import VERSION, a11y, core, token_store, trust
from .config import APP, Config, ConfigError, Paths, write_private


def a11y_windows(pid: int) -> int:
    """Interner Kurzprozess, siehe a11y.windows."""
    import resource
    # libatspi beendet sich ohne Bus per abort; das soll keinen Speicherabzug auslösen
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    ctypes.CDLL(None).prctl(4, 0)  # PR_SET_DUMPABLE: auch systemd-coredump bleibt außen vor
    found = a11y.read_windows(pid, sys.stdin.read())
    if found is None:
        return 1
    print(json.dumps([[window.name, window.url] for window in found]))
    return 0


def restart_service() -> None:
    subprocess.run(["systemctl", "--user", "try-restart", f"{APP}.service"], check=False)


def trust_server(paths: Paths, expected: str | None) -> int:
    pem = trust.fetch_certificate(Config.load(paths.config).server)
    found = trust.fingerprint(pem)
    print(f"Fingerabdruck (SHA-256): {found}")
    if expected is not None:
        if expected.strip().upper() != found:
            print("Fehler: Der Server zeigt ein anderes Zertifikat", file=sys.stderr)
            return 1
    else:
        print("Diesem Zertifikat für den Agenten vertrauen? (ja/nein) ", end="", flush=True)
        if sys.stdin.readline().strip().lower() != "ja":
            print("Nichts geändert")
            return 1
    write_private(paths.certificate, pem)
    restart_service()
    print("Gespeichert")
    return 0


def main() -> int:
    if len(sys.argv) == 3 and sys.argv[1] == "a11y-windows":
        return a11y_windows(int(sys.argv[2]))
    parser = argparse.ArgumentParser(prog=APP, description="Zeichnet die Bildschirm-Aktivität für r-worktime auf.")
    parser.add_argument("--version", action="version", version=VERSION)
    commands = parser.add_subparsers(dest="command", required=True)
    configure = commands.add_parser("configure", help="Server-Adresse speichern")
    configure.add_argument("--server", required=True)
    configure.add_argument("--titles", action=argparse.BooleanOptionalAction, default=None,
                           help="Fenstertitel und Webadressen senden (Standard: wie bisher, anfangs an)")
    commands.add_parser("set-token", help="API-Token von der Standardeingabe in den Schlüsselbund legen")
    trusted = commands.add_parser("trust-server", help="selbst ausgestelltem Zertifikat des Servers vertrauen")
    trusted.add_argument("--fingerprint", help="erwarteter SHA-256-Fingerabdruck, statt nachzufragen")
    commands.add_parser("run", help="aufzeichnen und senden")
    commands.add_parser("toggle", help="pausieren oder fortsetzen")
    commands.add_parser("doctor", help="Einrichtung prüfen")
    commands.add_parser("selftest", help="interne Prüfung")
    args = parser.parse_args()
    paths = Paths.from_env()
    try:
        match args.command:
            case "configure":
                titles = args.titles
                if titles is None:
                    try:
                        titles = Config.load(paths.config).send_titles
                    except ConfigError:
                        titles = True
                config = Config(args.server, titles)
                try:
                    same_server = Config.load(paths.config).server == config.server
                except ConfigError:
                    same_server = False
                if not same_server:
                    paths.certificate.unlink(missing_ok=True)
                config.save(paths.config)
                restart_service()
                print(f"Gespeichert: {paths.config}")
            case "set-token":
                token = getpass.getpass("API-Token (rwt_…): ") if sys.stdin.isatty() else sys.stdin.readline()
                token_store.save(token.strip())
                print("Token im Schlüsselbund gespeichert")
            case "trust-server":
                return trust_server(paths, args.fingerprint)
            case "run":
                return core.run(paths)
            case "toggle":
                print("Pausiert" if core.toggle_paused(paths) else "Läuft weiter")
            case "doctor":
                print(json.dumps(core.doctor(paths), indent=2, ensure_ascii=False))
            case "selftest":
                core.selftest()
                print("selftest ok")
    except (ConfigError, ValueError, OSError) as error:
        print(f"Fehler: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
