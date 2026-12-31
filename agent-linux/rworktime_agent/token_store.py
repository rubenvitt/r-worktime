"""Der API-Token liegt im Schlüsselbund, nie in einer Datei."""

_ATTRIBUTES = {"account": "api-token"}


def _secret():
    import gi
    gi.require_version("Secret", "1")
    from gi.repository import Secret
    schema = Secret.Schema.new("dev.rubeen.r-worktime-agent", Secret.SchemaFlags.NONE,
                               {"account": Secret.SchemaAttributeType.STRING})
    return Secret, schema


def save(token: str) -> None:
    if not token.startswith("rwt_"):
        raise ValueError("Token (rwt_…) erwartet")
    from gi.repository import GLib
    secret, schema = _secret()
    try:
        secret.password_store_sync(schema, _ATTRIBUTES, secret.COLLECTION_DEFAULT, "R-Worktime Agent", token, None)
    except GLib.Error as error:
        raise OSError(f"Schlüsselbund: {error.message}") from None


def load() -> str | None:
    """None, wenn keiner gespeichert oder der Schlüsselbund nicht erreichbar ist."""
    from gi.repository import GLib
    secret, schema = _secret()
    try:
        return secret.password_lookup_sync(schema, _ATTRIBUTES, None)
    except GLib.Error:
        return None
