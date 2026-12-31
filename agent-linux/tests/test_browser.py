import unittest

from rworktime_agent.browser import A11yWindow, browser_sample, is_browser, is_chromium

T = "Example Domain - Google Chrome"


class BrowserTest(unittest.TestCase):
    def probe(self, *fenster, cls="google-chrome"):
        return browser_sample(cls, "Google Chrome", T, list(fenster))

    def test_normal(self):
        s = self.probe(A11yWindow(T, "https://example.com/a"))
        self.assertEqual((s.title, s.path), (T, "https://example.com/a"))

    def test_mehrere_profile(self):
        s = self.probe(A11yWindow(f"{T} - Arbeit", "https://example.com/a"))
        self.assertEqual((s.title, s.path), (T, "https://example.com/a"))

    def test_privat(self):
        for zusatz in ("(anonym)", "(Incognito)", "- Arbeit (anonym)"):
            self.assertIsNone(self.probe(A11yWindow(f"{T} {zusatz}", "https://example.com")))

    def test_gleicher_titel_eines_privat(self):
        self.assertIsNone(self.probe(A11yWindow(T, "https://a"), A11yWindow(f"{T} (anonym)", "https://b")))

    def test_gleicher_titel_zwei_adressen(self):
        s = self.probe(A11yWindow(T, "https://a"), A11yWindow(T, "https://b"))
        self.assertEqual((s.title, s.path), (T, None))

    def test_nicht_zuordenbar(self):
        for fenster in ([], [A11yWindow("Anderes - Google Chrome", "https://a")]):
            s = self.probe(*fenster)
            self.assertEqual((s.app_name, s.title, s.path), ("Google Chrome", None, None))

    def test_unbekannter_zusatz_gilt_als_nicht_zuordenbar(self):
        s = self.probe(A11yWindow(f"{T} - [InPrivate]", "https://a"), cls="microsoft-edge")
        self.assertEqual((s.title, s.path), (None, None))

    def test_ohne_bedienungshilfen(self):
        s = browser_sample("google-chrome", "Google Chrome", T, None)
        self.assertEqual((s.title, s.path), (None, None))

    def test_leerer_titel_passt_zu_nichts(self):
        s = browser_sample("google-chrome", "Google Chrome", "", [A11yWindow("X - Google Chrome", "https://a")])
        self.assertEqual((s.title, s.path), (None, None))

    def test_andere_browser_nur_mit_namen(self):
        s = browser_sample("firefox", "Firefox", "Geheim", [A11yWindow("Geheim", "https://a")])
        self.assertEqual((s.app_name, s.title, s.path), ("Firefox", None, None))

    def test_erkennung(self):
        self.assertTrue(is_chromium("google-chrome"))
        self.assertTrue(is_chromium("chrome-web.whatsapp.com__-Default"))
        self.assertTrue(is_chromium("Brave-browser"))
        self.assertFalse(is_chromium("firefox"))
        self.assertTrue(is_browser("firefox"))
        self.assertTrue(is_browser("zen"))
        self.assertFalse(is_browser("foot"))
