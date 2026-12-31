import json
import ssl
import tempfile
import unittest
import unittest.mock
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.error import URLError

from rworktime_agent.browser import A11yWindow
from rworktime_agent.config import Config, Paths
from rworktime_agent.core import Agent, next_sample, toggle_paused
from rworktime_agent.hyprland import Window
from rworktime_agent.uploader import NoToken

T0 = datetime(2026, 1, 5, 8, 0, tzinfo=timezone.utc)
FOOT = Window("foot", "◐ r-worktime", 1)
CHROME = Window("google-chrome", "Seite - Google Chrome", 2)


def keine(pid, title):
    return []


def privat(pid, title):
    return [A11yWindow(f"{title} - Google Chrome (anonym)", "https://geheim")]


class NextSampleTest(unittest.TestCase):
    def probe(self, window=FOOT, locked=False, idle_since=None, paused=False, a11y=keine, send_titles=True):
        return next_sample(window, locked, idle_since, paused, a11y, send_titles)

    def test_terminal(self):
        s = self.probe()
        self.assertEqual((s.bundle_id, s.title, s.path), ("foot", "r-worktime", None))

    def test_nichts_aufzeichnen(self):
        for lage in ({"locked": True}, {"idle_since": T0}, {"paused": True}, {"window": None}):
            with self.subTest(lage):
                self.assertIsNone(self.probe(**lage))

    def test_browser_mit_adresse(self):
        s = self.probe(CHROME, a11y=lambda pid, title: [A11yWindow(CHROME.title, f"https://x/{pid}")])
        self.assertEqual((s.app_name, s.title, s.path), ("Google Chrome", CHROME.title, "https://x/2"))

    def test_privat_auch_ohne_titel(self):
        self.assertIsNone(self.probe(CHROME, a11y=privat))
        self.assertIsNone(self.probe(CHROME, a11y=privat, send_titles=False))

    def test_browser_bekommt_nur_den_seitentitel_als_suche(self):
        gesucht = []
        self.probe(CHROME, a11y=lambda pid, title: gesucht.append(title))
        self.assertEqual(gesucht, ["Seite"])

    def test_ohne_titel(self):
        s = self.probe(CHROME, a11y=lambda pid, title: [A11yWindow(CHROME.title, "https://x")], send_titles=False)
        self.assertEqual((s.app_name, s.title, s.path), ("Google Chrome", None, None))


class AgentTest(unittest.TestCase):
    def setUp(self):
        ordner = tempfile.TemporaryDirectory()
        self.addCleanup(ordner.cleanup)
        stumm = unittest.mock.patch("rworktime_agent.core.log")
        stumm.start()
        self.addCleanup(stumm.stop)
        o = ordner.name
        self.paths = Paths.from_env({"HOME": o, "XDG_RUNTIME_DIR": f"{o}/run"})
        self.jetzt, self.fenster, self.gesperrt, self.antwort = T0, FOOT, False, 201
        self.gesendet = []

    def agent(self, config=Config("https://example.org")):
        def post(stapel):
            if isinstance(self.antwort, Exception):
                raise self.antwort
            self.gesendet += stapel
            return self.antwort
        return Agent(config, self.paths, "linux:t", post, lambda: self.fenster, lambda: self.gesperrt, keine,
                     now=lambda: self.jetzt)

    def ticks(self, agent, sekunden, idle_since=None):
        for _ in range(0, sekunden, 5):
            agent.tick(idle_since)
            self.jetzt += timedelta(seconds=5)

    def status(self):
        return json.loads(self.paths.status.read_text())

    def test_aufzeichnen_und_senden(self):
        a = self.agent()
        self.ticks(a, 60)
        self.assertEqual(self.status()["state"], "recording")
        self.gesperrt = True
        self.ticks(a, 5)
        self.assertEqual((self.status()["state"], self.status()["pending"]), ("idle", 1))
        a.flush()
        self.assertEqual([(e["device"], e["start"], e["end"]) for e in self.gesendet],
                         [("linux:t", "2026-01-05T08:00:00.000Z", "2026-01-05T08:01:00.000Z")])
        self.assertEqual(self.status()["pending"], 0)

    def test_untaetigkeit_wird_zurueckdatiert(self):
        a = self.agent()
        self.ticks(a, 200)
        self.ticks(a, 5, idle_since=T0 + timedelta(seconds=20))
        a.flush()
        self.assertEqual(self.gesendet[0]["end"], "2026-01-05T08:00:20.000Z")

    def test_pause(self):
        a = self.agent()
        self.assertTrue(toggle_paused(self.paths))
        self.ticks(a, 30)
        self.assertEqual(self.status()["state"], "paused")
        self.assertFalse(toggle_paused(self.paths))
        self.ticks(a, 5)
        self.assertEqual(self.status()["state"], "recording")

    def test_fehler(self):
        a = self.agent()
        self.ticks(a, 30)
        a.finish()
        for antwort, state, text in ((OSError(), "recording", "Server nicht erreichbar"),
                                     (NoToken(), "error", "Token fehlt"), (401, "error", "Token ungültig"),
                                     (URLError(ssl.SSLCertVerificationError("x")), "error",
                                      "Zertifikat des Servers nicht vertrauenswürdig")):
            self.antwort = antwort
            a.flush()
            self.ticks(a, 5)
            self.assertEqual((self.status()["state"], self.status()["error"]), (state, text))

    def test_voller_datentraeger_haelt_nicht_an(self):
        a = self.agent()
        with unittest.mock.patch("rworktime_agent.uploader.write_private", side_effect=OSError(28, "voll")):
            self.ticks(a, 30)
            self.fenster = Window("andere", "x", 3)
            self.ticks(a, 5)
        self.assertEqual((self.status()["state"], self.status()["error"]), ("error", "Warteschlange nicht gespeichert"))
        with unittest.mock.patch("rworktime_agent.core.write_private", side_effect=OSError(28, "voll")):
            self.ticks(a, 5)

    def test_pause_bleibt_bei_fehler_sichtbar(self):
        a = self.agent()
        self.ticks(a, 30)
        a.finish()
        self.antwort = 401
        a.flush()
        toggle_paused(self.paths)
        self.ticks(a, 5)
        self.assertEqual((self.status()["state"], self.status()["error"]), ("paused", "Token ungültig"))

    def test_ohne_einrichtung(self):
        a = self.agent(config=None)
        self.ticks(a, 30)
        a.finish()
        self.assertEqual((self.status()["state"], self.status()["error"], self.status()["pending"]),
                         ("error", "Nicht eingerichtet", 0))
