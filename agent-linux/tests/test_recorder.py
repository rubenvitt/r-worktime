import unittest
from datetime import datetime, timedelta, timezone

from rworktime_agent.recorder import Activity, Recorder, Sample

T0 = datetime(2026, 1, 5, 8, 0, tzinfo=timezone.utc)
EDITOR = Sample("a", "Editor", "x", None)
BROWSER = Sample("b", "Browser", None, "https://example.org")


def at(seconds):
    return T0 + timedelta(seconds=seconds)


class RecorderTest(unittest.TestCase):
    def setUp(self):
        self.recorder = Recorder("linux:test")

    def test_wechsel_schliesst_die_aktivitaet(self):
        self.assertEqual(self.recorder.observe(EDITOR, at(0)), [])
        self.assertEqual(self.recorder.observe(EDITOR, at(5)), [])
        self.assertEqual(
            self.recorder.observe(BROWSER, at(10)),
            [Activity("linux:test", at(0), at(10), "a", "Editor", "x", None)],
        )

    def test_untaetigkeit_endet_bei_der_letzten_eingabe(self):
        self.recorder.observe(BROWSER, at(0))
        self.recorder.observe(BROWSER, at(15))
        self.assertEqual([a.end for a in self.recorder.observe(None, at(12))], [at(12)])
        self.assertEqual(self.recorder.observe(None, at(200)), [])

    def test_luecke_endet_beim_letzten_sehen(self):
        self.recorder.observe(EDITOR, at(0))
        self.recorder.observe(EDITOR, at(5))
        self.assertEqual([a.end for a in self.recorder.observe(EDITOR, at(1000))], [at(5)])

    def test_lange_aktivitaet_wird_lueckenlos_geteilt(self):
        teile = []
        for sekunde in range(0, 701, 5):
            teile += self.recorder.observe(EDITOR, at(sekunde))
        teile += self.recorder.finish(at(700))
        self.assertEqual([(a.start, a.end) for a in teile], [(at(0), at(300)), (at(300), at(700))])

    def test_untaetigkeit_vor_der_teilung_wird_zurueckdatiert(self):
        teile = []
        for sekunde in range(0, 301, 5):
            teile += self.recorder.observe(EDITOR, at(sekunde))
        teile += self.recorder.observe(None, at(125))
        self.assertEqual([a.end for a in teile], [at(125)])

    def test_unter_einer_sekunde_entfaellt(self):
        self.recorder.observe(EDITOR, at(0))
        self.assertEqual(self.recorder.observe(BROWSER, at(0.5)), [])

    def test_felder_werden_gekuerzt(self):
        self.recorder.observe(Sample("b" * 999, "a" * 999, "t" * 5000, "p" * 5000), at(0))
        a = self.recorder.finish(at(10))[0]
        self.assertEqual([len(f) for f in (a.bundle_id, a.app_name, a.title, a.path)], [300, 300, 2000, 4000])

    def test_json_wie_die_api(self):
        a = Activity("linux:test", at(0), at(10), "a", "Editor", None, None)
        self.assertEqual(a.to_json(), {
            "device": "linux:test", "start": "2026-01-05T08:00:00.000Z", "end": "2026-01-05T08:00:10.000Z",
            "bundleId": "a", "appName": "Editor", "title": None, "path": None})
        self.assertEqual(Activity.from_json(a.to_json()), a)
