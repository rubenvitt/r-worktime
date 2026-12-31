# r-worktime-agent für Linux

Zeichnet unter Omarchy (Hyprland) auf, welche App vorn ist, mit Fenstertitel und Webadresse, und
schickt es an r-worktime. Gegenstück zum [Mac-Agenten](../agent/README.md), ohne Git-Aktivität und
iPhone-Bildschirmzeit. Aktivität ist ein Rohsignal: Sie zählt nirgends als Arbeitszeit.

- Abgetastet wird alle 5 Sekunden, gleiche Abschnitte werden zusammengefasst. Gerät: `linux:<Rechnername>`.
- Nach 3 Minuten ohne Eingabe, bei Sperre und im Ruhezustand stoppt die Aufzeichnung.
- **Webadressen** kommen aus Chrome und verwandten Browsern über die Bedienungshilfen. Omarchy
  startet sie passend (`--force-renderer-accessibility`).
- **Private Fenster** werden nicht aufgezeichnet. Lässt sich ein Browserfenster nicht sicher
  zuordnen, bleibt nur der App-Name. Andere Browser wie Firefox liefern immer nur den App-Namen.
- Ohne Netz warten die Aktivitäten in `~/.local/state/r-worktime-agent/queue.json`.

## Installieren

```bash
agent-linux/install.sh
r-worktime-agent configure --server https://<dein-host>   # --no-titles: nur App-Namen, --titles: wieder alles
r-worktime-agent set-token                                # Einstellungen → Erfassung & API
```

Der Agent startet mit jeder Anmeldung. Das Uhr-Symbol in der Leiste zeigt den Zustand, ein Klick
pausiert bis zum Fortsetzen oder Abmelden. Der Token liegt im Schlüsselbund.

Nutzt der Server ein selbst ausgestelltes Zertifikat (etwa von mkcert), einmalig `r-worktime-agent
trust-server` ausführen und den gezeigten Fingerabdruck vergleichen. Das gilt nur für den Agenten und
nur für dieses Zertifikat; nach einem neuen Zertifikat ist der Schritt noch einmal nötig.

## Updates

Beim Start und alle 6 Stunden sucht der Agent nach einem neueren Release `linux-agent-v…` und
installiert es selbst. Vorher prüft `gh attestation verify`, dass das Paket vom Workflow
`agent-linux.yml` auf `main` gebaut wurde; dafür muss `gh` angemeldet sein. Danach läuft der
Selbsttest der neuen Version. Scheitert etwas, bleibt die alte, und der Grund steht im Tooltip.
Ein Release entsteht bei jeder Änderung an `agent-linux/` auf `main`.

## Prüfen

```bash
r-worktime-agent doctor                 # Einrichtung, ohne Titel und Adressen zu zeigen
journalctl --user -u r-worktime-agent   # Protokoll
python3 -m unittest discover -s tests -t .   # Tests, in agent-linux/
```

## Entfernen

```bash
systemctl --user disable --now r-worktime-agent
omarchy plugin remove rubenvitt.worktime
rm -r ~/.local/share/r-worktime-agent ~/.local/state/r-worktime-agent ~/.config/r-worktime-agent
rm ~/.local/bin/r-worktime-agent ~/.config/systemd/user/r-worktime-agent.service
```
