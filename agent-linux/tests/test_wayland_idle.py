import socket
import struct
import threading
import unittest
from datetime import datetime, timedelta, timezone

from rworktime_agent.wayland_idle import IdleWatcher

JETZT = datetime(2026, 1, 5, 8, 0, tzinfo=timezone.utc)


def nachricht(objekt, code, rumpf=b""):
    return struct.pack("<IHH", objekt, code, 8 + len(rumpf)) + rumpf


def text(wert):
    roh = wert.encode() + b"\0"
    return struct.pack("<I", len(roh)) + roh + b"\0" * (-len(roh) % 4)


def angebot(name, schnittstelle, version):
    return nachricht(2, 0, struct.pack("<I", name) + text(schnittstelle) + struct.pack("<I", version))


FERTIG = nachricht(3, 0, struct.pack("<I", 1))


class IdleWatcherTest(unittest.TestCase):
    def verbinden(self, *stuecke):
        agent, self.compositor = socket.socketpair()
        self.addCleanup(self.compositor.close)
        self.addCleanup(agent.close)

        def senden():
            for stueck in stuecke:
                self.compositor.sendall(stueck)
        threading.Thread(target=senden).start()
        return IdleWatcher(sock=agent, now=lambda: JETZT)

    def bereit(self):
        alles = angebot(1, "wl_seat", 9) + angebot(25, "ext_idle_notifier_v1", 2) + FERTIG
        # Mitten in einer Nachricht getrennt
        return self.verbinden(alles[:13], alles[13:])

    def test_fragt_nur_nach_eingaben(self):
        self.bereit()
        gesendet = self.compositor.recv(65536)
        # get_input_idle_notification(id 6, 180000 ms, seat 4) auf Objekt 5
        self.assertTrue(gesendet.endswith(nachricht(5, 2, struct.pack("<III", 6, 180_000, 4))))

    def test_untaetig_und_zurueck(self):
        w = self.bereit()
        self.assertIsNone(w.idle_since)
        self.compositor.sendall(nachricht(6, 0))
        w.dispatch()
        self.assertEqual(w.idle_since, JETZT - timedelta(minutes=3))
        self.compositor.sendall(nachricht(6, 1))
        w.dispatch()
        self.assertIsNone(w.idle_since)

    def test_abbruch(self):
        w = self.bereit()
        self.compositor.close()
        with self.assertRaises(ConnectionError):
            w.dispatch()

    def test_protokollfehler(self):
        w = self.bereit()
        self.compositor.sendall(nachricht(1, 0, struct.pack("<II", 5, 0) + text("kaputt")))
        with self.assertRaises(ConnectionError):
            w.dispatch()

    def test_compositor_ohne_unterstuetzung(self):
        with self.assertRaises(ConnectionError):
            self.verbinden(angebot(1, "wl_seat", 9) + angebot(2, "ext_idle_notifier_v1", 1) + FERTIG)
