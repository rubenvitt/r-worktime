import json
import ssl
import tempfile
import threading
import unittest
import unittest.mock
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.error import URLError

from rworktime_agent.recorder import Activity
from rworktime_agent.uploader import NoToken, Uploader, http_post

T0 = datetime(2026, 1, 5, 8, 0, tzinfo=timezone.utc)


def aktivitaeten(anzahl):
    return [Activity("linux:t", T0 + timedelta(minutes=i), T0 + timedelta(minutes=i + 1), "a", "A", None, None)
            for i in range(anzahl)]


class UploaderTest(unittest.TestCase):
    def setUp(self):
        ordner = tempfile.TemporaryDirectory()
        self.addCleanup(ordner.cleanup)
        self.datei = Path(ordner.name) / "state" / "queue.json"
        self.stapel = []

    def uploader(self, antwort=201):
        def post(stapel):
            self.stapel.append(len(stapel))
            if isinstance(antwort, Exception):
                raise antwort
            return antwort
        return Uploader(self.datei, post)

    def test_angenommen(self):
        u = self.uploader()
        u.enqueue(aktivitaeten(2))
        self.assertIsNone(u.flush())
        self.assertEqual((u.count, self.uploader().count), (0, 0))

    def test_fehler_behalten_die_warteschlange(self):
        for antwort, text in ((500, "Server antwortet mit 500"), (OSError("x"), "Server nicht erreichbar"),
                              (401, "Token ungültig"),
                              (URLError(ssl.SSLCertVerificationError("x")), "Zertifikat des Servers nicht vertrauenswürdig"),
                              (NoToken(), "Token fehlt")):
            with self.subTest(antwort):
                self.datei.unlink(missing_ok=True)
                u = self.uploader(antwort)
                u.enqueue(aktivitaeten(2))
                self.assertEqual(u.flush(), text)
                self.assertEqual((u.count, self.uploader().count), (2, 2))

    def test_abgelehnter_stapel_blockiert_nicht(self):
        u = self.uploader(400)
        u.enqueue(aktivitaeten(2))
        self.assertEqual(u.flush(), "Server hat 2 Aktivitäten abgelehnt")
        self.assertEqual(u.count, 0)

    def test_stapelgroesse(self):
        u = self.uploader()
        u.enqueue(aktivitaeten(1500))
        u.flush()
        self.assertEqual(self.stapel, [1000, 500])

    def test_waehrend_des_versands_kommt_neues_dazu(self):
        u = Uploader(self.datei, lambda stapel: (u.enqueue(aktivitaeten(1)) if len(stapel) == 2 else None, 201)[1])
        u.enqueue(aktivitaeten(2))
        u.flush()
        self.assertEqual(u.count, 0)

    def test_nur_fuer_den_nutzer_lesbar(self):
        self.uploader().enqueue(aktivitaeten(1))
        self.assertEqual(self.datei.stat().st_mode & 0o777, 0o600)

    def test_voller_datentraeger_verliert_nichts(self):
        u = self.uploader(500)
        with unittest.mock.patch("rworktime_agent.uploader.write_private", side_effect=OSError(28, "voll")):
            u.enqueue(aktivitaeten(2))
            self.assertTrue(u.unsaved)
            self.assertEqual(u.count, 2)
        u.flush()
        self.assertFalse(u.unsaved)
        self.assertEqual(self.uploader().count, 2)

    def test_beschaedigte_datei_wird_beiseitegelegt(self):
        self.datei.parent.mkdir()
        self.datei.write_text('[{"device":')
        self.assertEqual(self.uploader().count, 0)
        self.assertTrue(self.datei.with_name("queue.json.defekt").exists())


class HttpPostTest(unittest.TestCase):
    def test_anfrage_und_keine_weiterleitung(self):
        anfragen = []

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                anfragen.append((self.path, self.headers["Authorization"], body))
                self.send_response(302 if len(anfragen) == 2 else 201)
                self.send_header("Location", "/fremd")
                self.end_headers()
            do_GET = do_POST

            def log_message(self, *args):
                pass

        server = HTTPServer(("localhost", 0), Handler)
        self.addCleanup(server.server_close)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)
        post = http_post(f"http://localhost:{server.server_port}", lambda: "rwt_x")
        self.assertEqual(post([{"a": 1}]), 201)
        self.assertEqual(anfragen, [("/api/tracking/activities", "Bearer rwt_x", {"activities": [{"a": 1}]})])
        self.assertEqual(post([]), 302)
        self.assertEqual(len(anfragen), 2)

    def test_ohne_token(self):
        with self.assertRaises(NoToken):
            http_post("http://localhost:1", lambda: None)([])
