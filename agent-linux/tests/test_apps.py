import tempfile
import unittest
from pathlib import Path

from rworktime_agent.apps import app_name, declares_browser


class AppNameTest(unittest.TestCase):
    def setUp(self):
        ordner = tempfile.TemporaryDirectory()
        self.addCleanup(ordner.cleanup)
        self.dir = Path(ordner.name)

    def desktop(self, datei, inhalt):
        (self.dir / datei).write_text("[Desktop Entry]\n" + inhalt, encoding="utf-8")

    def test_chrome_heisst_wie_am_mac(self):
        self.desktop("google-chrome.desktop", "Name=Chrome Browser\n")
        self.assertEqual(app_name("google-chrome", [self.dir]), "Google Chrome")

    def test_name_aus_der_desktop_datei(self):
        self.desktop("org.gnome.Nautilus.desktop", "Name[de]=Dateien\nName=Files\n[Desktop Action neu]\nName=Neu\n")
        self.assertEqual(app_name("org.gnome.Nautilus", [self.dir]), "Files")

    def test_name_per_startup_wm_class(self):
        self.desktop("irgendwas.desktop", "Name=Obsidian\nStartupWMClass=obsidian-app\n")
        self.assertEqual(app_name("obsidian-app", [self.dir]), "Obsidian")

    def test_unbekannte_klasse(self):
        self.assertEqual(app_name("org.omarchy.claude", [self.dir, self.dir / "fehlt"]), "org.omarchy.claude")

    def test_klasse_mit_pfad_liest_nichts_fremdes(self):
        self.assertEqual(app_name("../geheim", [self.dir]), "../geheim")

    def test_unbekannter_browser_laut_desktop_datei(self):
        self.desktop("neu.desktop", "Name=Neu\nCategories=Network;WebBrowser;\n")
        self.desktop("mail.desktop", "Name=Mail\nCategories=Network;Email;\n")
        self.assertTrue(declares_browser("neu", [self.dir]))
        self.assertFalse(declares_browser("mail", [self.dir]))
        self.assertFalse(declares_browser("fehlt", [self.dir]))

    def test_leere_klasse(self):
        self.assertEqual(app_name("", [self.dir]), "Unbekannt")
