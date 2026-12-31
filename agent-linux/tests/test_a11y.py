import subprocess
import unittest

from rworktime_agent.a11y import windows
from rworktime_agent.browser import A11yWindow


class A11yTest(unittest.TestCase):
    def test_ergebnis_des_kurzprozesses(self):
        def run(befehl, **optionen):
            # Der Titel darf nicht in der Prozessliste stehen
            self.assertNotIn("Geheim", " ".join(map(str, befehl)))
            self.assertEqual((optionen["input"], optionen["timeout"]), ("Geheim", 1))
            return subprocess.CompletedProcess(befehl, 0, '[["Geheim", "https://a"], ["Geheim (x)", null]]', "")
        self.assertEqual(windows(7, "Geheim", run), [A11yWindow("Geheim", "https://a"), A11yWindow("Geheim (x)", None)])

    def test_absturz_haenger_oder_unsinn(self):
        def antwort(code, ausgabe):
            return lambda befehl, **optionen: subprocess.CompletedProcess(befehl, code, ausgabe, "")

        def haengt(befehl, **optionen):
            raise subprocess.TimeoutExpired(befehl, 1)
        for run in (antwort(-6, ""), antwort(0, "?"), antwort(0, "[1]"), haengt):
            self.assertIsNone(windows(7, "x", run))
