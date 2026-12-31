import unittest

from rworktime_agent.browser import A11yWindow, browser_sample, is_browser, is_chromium, page_title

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
        for zusatz in ("(anonym)", "(Incognito)"):
            self.assertIsNone(self.probe(A11yWindow(f"{T} {zusatz}", "https://example.com")))

    def test_gleicher_titel_eines_privat(self):
        self.assertIsNone(self.probe(A11yWindow(T, "https://a"), A11yWindow(f"{T} (anonym)", "https://b")))

    def test_gleicher_titel_zwei_adressen(self):
        s = self.probe(A11yWindow(T, "https://a"), A11yWindow(T, "https://b"))
        self.assertEqual((s.title, s.path), (T, None))

    def test_profilname_mit_klammern_nur_app_name(self):
        s = self.probe(A11yWindow(f"{T} - Max (Arbeit)", "https://a"))
        self.assertEqual((s.app_name, s.title, s.path), ("Google Chrome", None, None))

    def test_tab_mit_ton_oder_gruppe(self):
        for zusatz in (" – Mikrofon zeichnet auf", " - Playing audio"):
            s = self.probe(A11yWindow(f"Example Domain{zusatz} - Google Chrome", "https://a"))
            self.assertEqual((s.title, s.path), (T, "https://a"))

    def test_privater_tab_mit_ton_neben_normalem(self):
        self.assertIsNone(self.probe(
            A11yWindow(T, "https://a"),
            A11yWindow("Example Domain – Audio wird wiedergegeben - Google Chrome (anonym)", "https://b")))

    def test_anderer_titel_mit_gleichem_anfang(self):
        s = self.probe(A11yWindow(T, "https://a"), A11yWindow("Example Domains - Google Chrome", "https://b"))
        self.assertEqual(s.path, "https://a")

    def test_edge_inprivate(self):
        titel = "Seite - [InPrivate] - Microsoft Edge"
        self.assertIsNone(browser_sample("microsoft-edge", "Microsoft Edge", titel, [A11yWindow(titel, "https://a")]))

    def test_web_app_ohne_browsernamen(self):
        s = browser_sample("chrome-web.whatsapp.com__-Default", "WhatsApp", "WhatsApp", [A11yWindow("WhatsApp", "https://w")])
        self.assertEqual((s.title, s.path), ("WhatsApp", "https://w"))

    def test_seitentitel(self):
        self.assertEqual(page_title("A - B - Google Chrome"), "A - B")
        self.assertEqual(page_title("WhatsApp"), "WhatsApp")

    def test_nicht_zuordenbar(self):
        for fenster in ([], [A11yWindow("Anderes - Google Chrome", "https://a")]):
            s = self.probe(*fenster)
            self.assertEqual((s.app_name, s.title, s.path), ("Google Chrome", None, None))

    def test_unbekannter_zusatz_gilt_als_nicht_zuordenbar(self):
        s = self.probe(A11yWindow(f"{T} [Gast]", "https://a"))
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
        for cls in ("zen", "zen-beta", "firefox-esr", "Tor Browser", "helium", "microsoft-edge-dev", "vivaldi-stable",
                    "org.ladybird.Ladybird", "opera"):
            self.assertTrue(is_browser(cls), cls)
        self.assertFalse(is_browser("foot"))
