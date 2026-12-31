import tempfile
import unittest
from pathlib import Path

from rworktime_agent.core import sync_plugin


class PluginTest(unittest.TestCase):
    def setUp(self):
        ordner = tempfile.TemporaryDirectory()
        self.addCleanup(ordner.cleanup)
        self.quelle, self.ziel = Path(ordner.name) / "quelle", Path(ordner.name) / "ziel"
        (self.quelle / "i18n").mkdir(parents=True)
        (self.quelle / "i18n/de.json").write_text("neu")

    def test_abweichung_wird_uebernommen(self):
        self.ziel.mkdir()
        (self.ziel / "alt.qml").write_text("weg")
        self.assertTrue(sync_plugin(self.quelle, self.ziel))
        self.assertEqual((self.ziel / "i18n/de.json").read_text(), "neu")
        self.assertFalse((self.ziel / "alt.qml").exists())
        self.assertFalse(sync_plugin(self.quelle, self.ziel))

    def test_entferntes_widget_bleibt_entfernt(self):
        self.assertFalse(sync_plugin(self.quelle, self.ziel))
        self.assertFalse(self.ziel.exists())
