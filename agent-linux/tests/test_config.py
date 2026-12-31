import tempfile
import unittest
from pathlib import Path

from rworktime_agent.config import Config, ConfigError, Paths


class ConfigTest(unittest.TestCase):
    def setUp(self):
        ordner = tempfile.TemporaryDirectory()
        self.addCleanup(ordner.cleanup)
        self.datei = Path(ordner.name) / "neu" / "config.json"

    def test_speichern_und_laden(self):
        Config("https://worktime.example.org/", send_titles=False).save(self.datei)
        self.assertEqual(Config.load(self.datei), Config("https://worktime.example.org", False))

    def test_nur_verschluesselt_oder_lokal(self):
        self.assertEqual(Config("http://localhost:3000").server, "http://localhost:3000")
        for server in ("http://example.org", "http://localhost.example.org", "worktime", "file:///etc", "https://"):
            with self.subTest(server), self.assertRaises(ConfigError):
                Config(server)

    def test_fehlt_oder_kaputt(self):
        with self.assertRaises(ConfigError):
            Config.load(self.datei)
        self.datei.parent.mkdir()
        for inhalt in ("{", "[]", "{}"):
            self.datei.write_text(inhalt)
            with self.subTest(inhalt), self.assertRaises(ConfigError):
                Config.load(self.datei)

    def test_pfade_nach_xdg(self):
        p = Paths.from_env({"HOME": "/h", "XDG_RUNTIME_DIR": "/run/user/1", "XDG_STATE_HOME": "/s"})
        self.assertEqual(p.config, Path("/h/.config/r-worktime-agent/config.json"))
        self.assertEqual(p.queue, Path("/s/r-worktime-agent/queue.json"))
        self.assertEqual(p.status, Path("/run/user/1/r-worktime-agent/status.json"))
        self.assertEqual(p.current, Path("/h/.local/share/r-worktime-agent/current"))
