import subprocess
import unittest

from rworktime_agent.hyprland import Window, active_window, is_locked


def antwort(ausgabe):
    def run(befehl, **optionen):
        if isinstance(ausgabe, Exception):
            raise ausgabe
        return subprocess.CompletedProcess(befehl, 0, ausgabe, "")
    return run


class HyprlandTest(unittest.TestCase):
    def test_aktives_fenster(self):
        run = antwort('{"class": "foot", "title": "bash", "pid": 7}')
        self.assertEqual(active_window(run), Window("foot", "bash", 7))

    def test_kein_fenster_oder_fehler(self):
        for ausgabe in ("{}", "Couldn't connect", "[]", subprocess.TimeoutExpired("hyprctl", 2),
                        subprocess.CalledProcessError(1, "hyprctl"), FileNotFoundError()):
            with self.subTest(ausgabe):
                self.assertIsNone(active_window(antwort(ausgabe)))

    def test_sperre(self):
        self.assertTrue(is_locked(antwort('{"locked": true}')))
        self.assertFalse(is_locked(antwort('{"locked": false}')))

    def test_unklare_sperre_gilt_als_gesperrt(self):
        self.assertTrue(is_locked(antwort("kaputt")))
