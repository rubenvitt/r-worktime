import io
import json
import tarfile
import tempfile
import unittest
from pathlib import Path

from rworktime_agent.config import Paths
from rworktime_agent.updater import ASSET, Updater, newest_release

URL = "https://github.com/rubenvitt/r-worktime/releases/download/x/" + ASSET


def release(tag, **extra):
    return {"tag_name": tag, "draft": False, "prerelease": False,
            "assets": [{"name": ASSET, "browser_download_url": f"{URL}?{tag}"}], **extra}


def archiv(version, selbsttest=0, zusatz=None):
    """Kleines Paket, dessen Programm sich wie der Agent aufrufen lässt."""
    skript = f'#!/bin/sh\n[ "$1" = --version ] && echo {version} && exit 0\nexit {selbsttest}\n'.encode()
    puffer = io.BytesIO()
    with tarfile.open(fileobj=puffer, mode="w:gz") as tar:
        for name, inhalt in {"r-worktime-agent": skript, **(zusatz or {})}.items():
            info = tarfile.TarInfo(name)
            info.size, info.mode = len(inhalt), 0o755
            tar.addfile(info, io.BytesIO(inhalt))
    return puffer.getvalue()


class ReleaseTest(unittest.TestCase):
    def test_numerischer_vergleich(self):
        liste = [release("linux-agent-v1.0.9"), release("linux-agent-v1.0.10"), release("linux-agent-v1.0.2")]
        self.assertEqual(newest_release(liste, "1.0.9"), ("1.0.10", f"{URL}?linux-agent-v1.0.10"))
        self.assertIsNone(newest_release(liste, "1.0.10"))

    def test_andere_releases_zaehlen_nicht(self):
        liste = [release("agent-v9.0.0"), release("linux-agent-v9.0.0", draft=True),
                 release("linux-agent-v9.0.0", prerelease=True), release("linux-agent-v9.0.0", assets=[]),
                 release("linux-agent-v9.0/../../x"), release("linux-agent-v")]
        self.assertIsNone(newest_release(liste, "0.0.0"))


class UpdaterTest(unittest.TestCase):
    def setUp(self):
        ordner = tempfile.TemporaryDirectory()
        self.addCleanup(ordner.cleanup)
        self.paths = Paths.from_env({"HOME": ordner.name, "XDG_RUNTIME_DIR": ordner.name})
        for version in ("0.9.0", "1.0.0"):
            (self.paths.versions / version).mkdir(parents=True)
        self.paths.current.symlink_to("versions/1.0.0")

    def updater(self, paket, echt=True, version="1.0.1"):
        def fetch(url):
            if url.startswith("https://api.github.com/"):
                return json.dumps([release(f"linux-agent-v{version}")]).encode()
            if isinstance(paket, Exception):
                raise paket
            return paket
        return Updater(self.paths, "1.0.0", lambda datei: echt and datei.read_bytes() == paket, fetch)

    def aktuell(self):
        return self.paths.current.resolve().name

    def test_erfolg(self):
        u = self.updater(archiv("1.0.1"))
        self.assertEqual(u.check(), "Installiert: 1.0.1")
        self.assertTrue(u.restart_needed)
        self.assertEqual(self.aktuell(), "1.0.1")
        self.assertEqual(sorted(p.name for p in self.paths.versions.iterdir()), ["1.0.0", "1.0.1"])

    def test_schon_aktuell(self):
        u = self.updater(archiv("1.0.0"), version="1.0.0")
        self.assertEqual(u.check(), "Aktuell")
        self.assertFalse(u.restart_needed)

    def test_bei_problemen_bleibt_die_alte_version(self):
        faelle = {
            "Herkunft": (self.updater(archiv("1.0.1"), echt=False), "Update 1.0.1 verworfen: Herkunft nicht bestätigt"),
            "Selbsttest": (self.updater(archiv("1.0.1", selbsttest=1)), "Update 1.0.1 verworfen: Selbsttest gescheitert"),
            "Version": (self.updater(archiv("0.5.0")), "Update 1.0.1 verworfen: falsche Version im Paket"),
            "Pfad": (self.updater(archiv("1.0.1", zusatz={"../x": b"x"})), "Update 1.0.1 verworfen: Paket beschädigt"),
            "Kaputt": (self.updater(b"kein Archiv"), "Update 1.0.1 verworfen: Paket beschädigt"),
            "Netz": (self.updater(OSError("weg")), "Prüfung fehlgeschlagen"),
        }
        for name, (u, text) in faelle.items():
            with self.subTest(name):
                self.assertEqual(u.check(), text)
                self.assertFalse(u.restart_needed)
                self.assertEqual(self.aktuell(), "1.0.0")
                self.assertEqual(sorted(p.name for p in self.paths.versions.iterdir()), ["0.9.0", "1.0.0"])
                self.assertFalse((self.paths.versions / "x").exists())
