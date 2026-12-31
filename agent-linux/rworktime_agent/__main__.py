"""Kommandozeile."""

import argparse
import getpass
import json
import subprocess
import sys

from . import VERSION, core, token_store
from .config import APP, Config, ConfigError, Paths


def main() -> int:
    parser = argparse.ArgumentParser(prog=APP, description="Zeichnet die Bildschirm-Aktivität für r-worktime auf.")
    parser.add_argument("--version", action="version", version=VERSION)
    commands = parser.add_subparsers(dest="command", required=True)
    configure = commands.add_parser("configure", help="Server-Adresse speichern")
    configure.add_argument("--server", required=True)
    configure.add_argument("--no-titles", action="store_true", help="nur App-Namen senden")
    commands.add_parser("set-token", help="API-Token von der Standardeingabe in den Schlüsselbund legen")
    commands.add_parser("run", help="aufzeichnen und senden")
    commands.add_parser("toggle", help="pausieren oder fortsetzen")
    commands.add_parser("doctor", help="Einrichtung prüfen")
    commands.add_parser("selftest", help="interne Prüfung")
    args = parser.parse_args()
    paths = Paths.from_env()
    try:
        match args.command:
            case "configure":
                Config(args.server, not args.no_titles).save(paths.config)
                subprocess.run(["systemctl", "--user", "try-restart", f"{APP}.service"], check=False)
                print(f"Gespeichert: {paths.config}")
            case "set-token":
                token = getpass.getpass("API-Token (rwt_…): ") if sys.stdin.isatty() else sys.stdin.readline()
                token_store.save(token.strip())
                print("Token im Schlüsselbund gespeichert")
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
