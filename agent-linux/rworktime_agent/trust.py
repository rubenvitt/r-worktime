"""Einem selbst ausgestellten Serverzertifikat vertrauen, nur für diesen Agenten."""

import hashlib
import ssl
from urllib.parse import urlsplit


def fetch_certificate(server: str) -> str:
    """Zertifikat des Servers als PEM, ungeprüft. Es zählt erst nach Vergleich oder Zustimmung."""
    url = urlsplit(server)
    return ssl.get_server_certificate((url.hostname, url.port or 443), timeout=10)


def fingerprint(pem: str) -> str:
    digest = hashlib.sha256(ssl.PEM_cert_to_DER_cert(pem)).hexdigest().upper()
    return ":".join(digest[i:i + 2] for i in range(0, len(digest), 2))
