import contextlib
import io
import os
import ssl
import subprocess
import tempfile
import threading
import unittest
import unittest.mock
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.error import URLError

from rworktime_agent.__main__ import main
from rworktime_agent.config import Paths
from rworktime_agent.trust import fetch_certificate, fingerprint
from rworktime_agent.uploader import http_post


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        self.rfile.read(int(self.headers["Content-Length"]))
        self.send_response(201)
        self.end_headers()

    def log_message(self, *args):
        pass


class TrustTest(unittest.TestCase):
    def setUp(self):
        ordner = tempfile.TemporaryDirectory()
        self.addCleanup(ordner.cleanup)
        self.dir = Path(ordner.name)
        self.env = {"HOME": ordner.name, "XDG_RUNTIME_DIR": ordner.name}
        self.paths = Paths.from_env(self.env)
        self.server = self.starten("a")
        self.assertEqual(self.agent("configure", "--server", self.server), 0)

    def starten(self, name):
        cert, key = self.dir / f"{name}.crt", self.dir / f"{name}.key"
        subprocess.run(["openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes",
                        "-days", "2", "-subj", f"/CN={name}", "-addext", "subjectAltName=DNS:localhost",
                        "-addext", "basicConstraints=critical,CA:FALSE",
                        "-keyout", key, "-out", cert], check=True, capture_output=True)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(cert, key)
        server = HTTPServer(("localhost", 0), Handler)
        server.handle_error = lambda *args: None
        server.socket = context.wrap_socket(server.socket, server_side=True)
        self.addCleanup(server.server_close)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)
        return f"https://localhost:{server.server_port}"

    def agent(self, *argumente, antwort=""):
        with unittest.mock.patch.dict(os.environ, self.env, clear=True), unittest.mock.patch("sys.argv", ["agent", *argumente]), \
                unittest.mock.patch("rworktime_agent.__main__.restart_service"), \
                unittest.mock.patch("sys.stdin", io.StringIO(antwort)), \
                contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            return main()

    def senden(self, server):
        return http_post(server, lambda: "rwt_x", self.paths.certificate)([])

    def test_ohne_zustimmung_kein_vertrauen(self):
        self.assertEqual(self.agent("trust-server", antwort="nein\n"), 1)
        self.assertEqual(self.agent("trust-server", "--fingerprint", "00:11"), 1)
        self.assertFalse(self.paths.certificate.exists())
        with self.assertRaises(URLError):
            self.senden(self.server)

    def test_nur_dieses_zertifikat(self):
        self.assertEqual(self.agent("trust-server", antwort="ja\n"), 0)
        self.assertEqual(self.senden(self.server), 201)
        with self.assertRaises(URLError):
            self.senden(self.starten("b"))

    def test_fingerabdruck_statt_rueckfrage(self):
        wert = fingerprint(fetch_certificate(self.server))
        self.assertEqual(self.agent("trust-server", "--fingerprint", wert.lower()), 0)
        self.assertEqual(self.senden(self.server), 201)

    def test_neue_adresse_vergisst_das_zertifikat(self):
        self.agent("trust-server", antwort="ja\n")
        self.agent("configure", "--server", self.server)
        self.assertTrue(self.paths.certificate.exists())
        self.agent("configure", "--server", "https://anderer.example")
        self.assertFalse(self.paths.certificate.exists())
