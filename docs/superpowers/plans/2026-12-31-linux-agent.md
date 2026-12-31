# Linux-Agent Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ein Dienst auf Omarchy zeichnet App, Titel und Webadresse auf, schickt sie an r-worktime und aktualisiert sich selbst.

**Architecture:** Python-Dienst als systemd-User-Unit mit GLib-Hauptschleife, Probe alle 5 s. Reine Logik (Recorder, Titel, Browser-Zuordnung, Versionen) ist von Systemzugriffen getrennt. Das Leisten-Widget liest nur Statusdateien.

**Tech Stack:** Python 3.14 (Standardbibliothek, python-gobject: GLib, Gio, Atspi, Secret), QML, systemd, GitHub Actions, `gh`.

**Spec:** `docs/superpowers/specs/2026-12-31-linux-agent-design.md`

## Global Constraints

- Alles unter `agent-linux/`, Python-Paket `rworktime_agent`. Texte und Kommentare auf Deutsch. Keine pip-Abhängigkeiten.
- Tests: `unittest`, ohne Netz, Desktop und `gi`. `gi` nur in Funktionen der Systemmodule importieren.
- Testlauf: `cd agent-linux && python3 -m unittest discover -s tests`
- Werte wie am Mac: Probe 5 s, Untätigkeit 180 s, Lücke 30 s, Teilen nach 300 s, Rückhalt 180 s, Senden alle 60 s, Stapel 1000.
- Feldgrenzen: bundleId 300, appName 300, title 2000, path 4000.
- Token, Titel und URLs nie ins Log.
- Pfade nach XDG; Laufzeitdateien `$XDG_RUNTIME_DIR/r-worktime-agent/{status.json,paused}`.
- Commits auf `feat/linux-agent`; der Pull Request kommt erst nach der Prüfung am echten Desktop.

## Review Focus

1. Zwei Fenster mit gleichem Titel, eines privat: nichts aufzeichnen (Task 2).
2. Beschädigte `queue.json` nach Absturz: als `queue.json.defekt` beiseitelegen, weiterlaufen (Task 3).
3. Ein von Hyprland neu gestarteter Wayland-Socket: Dienst beendet sich mit Fehler, systemd startet ihn neu (Task 4).
4. Hängender Browser: Eine Abfrage blockiert höchstens 1 s, dann nur der App-Name (Task 4).
5. Update-Archiv mit Pfaden außerhalb des Zielordners: verwerfen (Task 6).

---

### Task 1: Recorder und Titel

**Files:** Create `agent-linux/rworktime_agent/{__init__,recorder,titles}.py`; Test `agent-linux/tests/test_{recorder,titles}.py`

**Interfaces (Produces):**
- `__init__.VERSION: str = "0.0.0"` (der Workflow ersetzt es)
- `Sample(bundle_id: str|None, app_name: str, title: str|None, path: str|None)`, frozen dataclass
- `Activity(device, start: datetime, end: datetime, bundle_id, app_name, title, path)` mit `to_json() -> dict` (Schlüssel wie die API: `bundleId`, `appName`, Zeiten ISO 8601 in UTC) und `from_json(dict)`
- `Recorder(device, max_gap=30, split_after=300, hold_back=180)` mit `observe(sample: Sample|None, at: datetime) -> list[Activity]` und `finish(at) -> list[Activity]`
- `titles.clean_title(title: str) -> str|None`

- [ ] **Step 1:** Tests schreiben. Recorder-Fälle aus `agent/Sources/RWorktimeAgent/SelfTest.swift` übertragen (gleiche Proben, Wechsel, Lücke, Rückdatierung, Teilen, unter 1 s, Kürzen). Dazu:

```python
def test_ladezeichen(self):
    for roh in ("◐ r-worktime", "⠋ r-worktime", "✳ r-worktime"):
        self.assertEqual(clean_title(roh), "r-worktime")
    self.assertEqual(clean_title("[1/2] make"), "[1/2] make")
    self.assertIsNone(clean_title("  "))
```

- [ ] **Step 2:** Testlauf, erwartet: Importfehler.
- [ ] **Step 3:** Implementieren; `Recorder` ist eine Übertragung von `Recorder.swift`. Entfernt werden nur führende Zeichen aus U+2800–28FF, `◐◓◑◒`, `✳✶✻✽✢·`.
- [ ] **Step 4:** Testlauf, erwartet: OK. Commit `feat(agent-linux): Aktivitäten zusammenfassen`.

### Task 2: Apps und Browser zuordnen

**Files:** Create `agent-linux/rworktime_agent/{apps,browser}.py`; Test `agent-linux/tests/test_{apps,browser}.py`

**Interfaces (Produces):**
- `apps.app_name(window_class: str, desktop_dirs: list[Path]) -> str`: feste Namen (`google-chrome` → `Google Chrome`), dann `Name=` der Desktop-Datei mit passender ID oder `StartupWMClass`, sonst die Klasse
- `browser.is_chromium(cls) -> bool` (auch Web-Apps `chrome-…`), `browser.is_browser(cls) -> bool` (zusätzlich firefox, zen, librewolf)
- `browser.A11yWindow(name: str, url: str|None)`
- `browser.browser_sample(cls, app_name, title, windows: list[A11yWindow]|None) -> Sample|None`; `None` heißt privat

- [ ] **Step 1:** Tests:

```python
T = "Example Domain - Google Chrome"
def probe(self, *fenster): return browser_sample("google-chrome", "Google Chrome", T, list(fenster))
def test_normal(self):
    s = self.probe(A11yWindow(T, "https://example.com/a"))
    self.assertEqual((s.title, s.path), (T, "https://example.com/a"))
def test_privat(self):
    for zusatz in ("(anonym)", "(Incognito)"):
        self.assertIsNone(self.probe(A11yWindow(f"{T} {zusatz}", "https://example.com")))
def test_gleicher_titel_eines_privat(self):
    self.assertIsNone(self.probe(A11yWindow(T, "https://a"), A11yWindow(f"{T} (anonym)", "https://b")))
def test_nicht_zuordenbar(self):
    s = self.probe()
    self.assertEqual((s.app_name, s.title, s.path), ("Google Chrome", None, None))
```

  Außerdem: zwei normale Fenster mit gleichem Titel und verschiedenen URLs → Titel ja, `path` None; `firefox` → nur App-Name; Desktop-Datei per `StartupWMClass`; unbekannte Klasse.
- [ ] **Step 2:** Testlauf, erwartet: Importfehler. **Step 3:** Implementieren. **Step 4:** Testlauf OK, Commit `feat(agent-linux): Apps und Browserfenster zuordnen`.

### Task 3: Konfiguration, Token, Versand

**Files:** Create `agent-linux/rworktime_agent/{config,token,uploader}.py`; Test `agent-linux/tests/test_{config,uploader}.py`

**Interfaces (Produces):**
- `config.Paths` (`config`, `queue`, `runtime`, `versions`, `current`), `Config(server: str, send_titles: bool = True)` mit `load()`/`save()`; erlaubt sind nur `https://` und `http://localhost`
- `token.save(token)`, `token.load() -> str|None` (libsecret, Schema `dev.rubeen.r-worktime-agent`); Token beginnt mit `rwt_`
- `Uploader(queue_path, post: Callable[[list[dict]], int])` mit `enqueue(list[Activity])`, `flush() -> str|None` (Fehlertext), `count: int`
- `uploader.http_post(server, token) -> Callable`: `POST /api/tracking/activities`, Bearer, 30 s Timeout, folgt keinen Weiterleitungen

- [ ] **Step 1:** Tests mit falschem `post`: 201 leert die Warteschlange; 500 und `OSError` behalten sie; 400 verwirft den Stapel; 401 behält sie und meldet `Token ungültig`; 1500 Einträge gehen als 1000 und 500; Neustart liest sie wieder; Datei hat Modus 0600; beschädigte Datei wird zu `queue.json.defekt`; `http://example.org` wird abgelehnt.
- [ ] **Step 2:** Testlauf, erwartet: Importfehler. **Step 3:** Implementieren, Schreiben atomar über Temp-Datei und `os.replace`. **Step 4:** Testlauf OK, Commit `feat(agent-linux): Aktivitäten sicher versenden`.

### Task 4: Desktop lesen

**Files:** Create `agent-linux/rworktime_agent/{wayland_idle,hyprland,a11y}.py`; Test `agent-linux/tests/test_{wayland_idle,hyprland}.py`

**Interfaces (Produces):**
- `wayland_idle.IdleWatcher(timeout_ms=180_000)` mit `fileno()`, `dispatch()` (wirft `ConnectionError` bei Abbruch), `idle_since: datetime|None` (Meldezeit minus 180 s)
- `hyprland.active_window() -> Window|None` (`cls, title, pid`), `hyprland.is_locked() -> bool`; `hyprctl -j` mit 2 s Timeout
- `a11y.windows(pid: int) -> list[A11yWindow]|None`; AT-SPI-Timeout insgesamt 1 s, danach `None`

- [ ] **Step 1:** Tests: Wayland-Nachrichten packen und zerlegen, auch über zwei `recv` verteilt; `IdleWatcher` gegen ein `socketpair` mit nachgespieltem Registry-Ablauf (idled setzt, resumed löscht, geschlossener Socket wirft); `{}` als aktives Fenster → `None`; hyprctl-Fehler → `None`.
- [ ] **Step 2:** Testlauf, erwartet: Importfehler.
- [ ] **Step 3:** Implementieren. Wayland direkt über den Socket: `wl_seat` v1 und `ext_idle_notifier_v1` v2 binden, Request 2 (`get_input_idle_notification`), Ereignisse 0 idled und 1 resumed. AT-SPI: Dokumente mit Rolle `document web`, Attribut `URI`, Cache unverändert lassen.
- [ ] **Step 4:** Testlauf OK. Von Hand: `python3 -m rworktime_agent.hyprland` zeigt das aktive Fenster. Commit `feat(agent-linux): Fenster, Sperre und Untätigkeit lesen`.

### Task 5: Dienst und Kommandozeile

**Files:** Create `agent-linux/rworktime_agent/{core,__main__}.py`, `agent-linux/r-worktime-agent.service`, `agent-linux/install.sh`; Test `agent-linux/tests/test_core.py`

**Interfaces:**
- Consumes: alles aus Task 1–4
- Produces: `core.next_sample(window, locked, idle_since, paused, a11y, send_titles) -> Sample|None`; Befehle `configure --server <URL> [--no-titles]`, `set-token` (Standardeingabe), `run`, `toggle`, `doctor`, `selftest`; `status.json` = `{"state": "recording|idle|error", "pending": int, "error": str|null, "version": str, "update": str}`

- [ ] **Step 1:** Tests für `next_sample`: gesperrt, untätig, pausiert, kein Fenster → `None`; Terminal → bereinigter Titel; privates Fenster → `None`; `send_titles=False` → nur App-Name, privat weiterhin `None`. `toggle` legt `paused` an und entfernt es.
- [ ] **Step 2:** Testlauf, erwartet: Importfehler.
- [ ] **Step 3:** Implementieren. Versand in einem Thread. logind-Signal `PrepareForSleep`, SIGTERM und SIGINT sichern die laufende Aktivität. `selftest` prüft Importe samt `gi` und einen Recorder-Durchlauf; `doctor` zeigt nur, ob Titel und URL lesbar sind, nicht ihren Inhalt. Unit: `PartOf=graphical-session.target`, `Restart=always`, `RestartSec=5`. `install.sh` kopiert nach `versions/<VERSION>`, setzt `current`, verlinkt `~/.local/bin/r-worktime-agent` und aktiviert die Unit.
- [ ] **Step 4:** Testlauf OK, `selftest` gibt `selftest ok` aus. Commit `feat(agent-linux): Dienst und Kommandozeile`.

### Task 6: Automatische Updates

**Files:** Create `agent-linux/rworktime_agent/updater.py`, `agent-linux/scripts/package.sh`, `.github/workflows/agent-linux.yml`; Modify `agent-linux/rworktime_agent/core.py`; Test `agent-linux/tests/test_updater.py`

**Interfaces (Produces):**
- `newest_release(releases: list[dict], current: str) -> tuple[str, str]|None` (Version, URL des Assets `r-worktime-agent-linux.tar.gz`)
- `Updater(paths, current, verify, fetch).check() -> str` (Statustext), `Updater.restart_needed: bool`

- [ ] **Step 1:** Tests: `1.0.10` ist neuer als `1.0.9`; `agent-v9.0.0`, Entwürfe und Vorabversionen zählen nicht; bei gescheiterter Prüfung, gescheitertem Selbsttest oder Archivpfad `../x` bleibt `current` unverändert; Erfolg setzt `current` atomar um und behält die vorige Version.
- [ ] **Step 2:** Testlauf, erwartet: Importfehler.
- [ ] **Step 3:** Implementieren. Entpacken mit `tarfile` und `filter="data"`. Prüfung vor dem Entpacken:

```bash
gh attestation verify <datei> --repo rubenvitt/r-worktime \
  --signer-workflow rubenvitt/r-worktime/.github/workflows/agent-linux.yml \
  --source-ref refs/heads/main
```

  Nach Erfolg sichert der Dienst die laufende Aktivität und beendet sich; systemd startet die neue Version.
- [ ] **Step 4:** Workflow: bei PRs mit Änderungen in `agent-linux/**` Tests und Paket; auf `main` zusätzlich `actions/attest-build-provenance` und `gh release create linux-agent-v1.0.<Lauf> --latest=false`. Rechte: `contents: write`, `id-token: write`, `attestations: write`, nur im Release-Job.
- [ ] **Step 5:** Testlauf OK, `scripts/package.sh 0.0.1` erzeugt das Archiv. Commit `feat(agent-linux): automatische Updates`.

### Task 7: Leisten-Widget und Anleitung

**Files:** Create `agent-linux/plugin/{manifest.json,BarWidget.qml,i18n/de.json,i18n/en.json}`, `agent-linux/README.md`; Modify `agent-linux/install.sh`, `agent-linux/rworktime_agent/core.py`, `README.md`

**Interfaces:** Consumes `status.json`, `paused` und `toggle` aus Task 5. Plugin-ID `rubenvitt.worktime`. Produces `core.sync_plugin(source: Path, target: Path) -> bool`: kopiert beim Dienststart nur bei Abweichung, damit Updates auch das Widget erreichen.

- [ ] **Step 1:** Test für `sync_plugin`: kopiert bei Abweichung, meldet sonst `False`.
- [ ] **Step 2:** Widget nach Skill `omarchy-make-plugin`: `FileView` statt Abfragetakt; Uhr-Symbol, pausiert als Pausensymbol, `active: true` nur bei Fehler; Tooltip mit Zustand, offenen Aktivitäten, Version und Update-Status. Fehlertexte kommen aus festen, eigenen Texten, nie aus Serverantworten.
- [ ] **Step 3:** `omarchy plugin validate agent-linux/plugin` ohne Fehler; `omarchy agent look plugin agent-linux/plugin` mit `--set` für läuft, pausiert und Fehler, Bilder ansehen.
- [ ] **Step 4:** `install.sh` setzt das Widget mit `omarchy bar put rubenvitt.worktime --section right`. README mit Einrichtung, Datenumfang, Updates und Prüfen. Commit `feat(agent-linux): Anzeige in der Omarchy-Leiste`.

### Task 8: Prüfung am echten Desktop

- [ ] **Step 1:** `install.sh`; der Nutzer gibt Server-Adresse und Token selbst ein.
- [ ] **Step 2:** Prüfen: Terminal, Chrome mit Testseite, privates Fenster (nichts in der Warteschlange), Sperre, Pause, Untätigkeit, Dienst-Neustart.
- [ ] **Step 3:** Abfrage per `activities_list`: Gerät `linux:<Rechnername>` ist da, App-Name `Google Chrome`.
- [ ] **Step 4:** Pull Request öffnen. Das erste echte Update lässt sich erst nach dem Merge prüfen: Die lokal installierte `0.0.0` muss auf `1.0.<Lauf>` wechseln.
