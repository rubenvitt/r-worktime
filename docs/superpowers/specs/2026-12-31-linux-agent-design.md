# Aktivitäts-Agent für Linux (Omarchy)

Stand: 31.12.2026. Entscheidungen im Gespräch freigegeben.

## Ziel

Die Zeit am Omarchy-Rechner fehlt nicht mehr als Lücke in „Unerfasst“: Der Rechner zeichnet wie
der Mac auf, welche App vorn ist, mit Fenstertitel und Webadresse, und schickt es an r-worktime.

## Entscheidungen

| Frage | Entscheidung |
|---|---|
| Git-Aktivität | Vorerst nicht. Der Server kennt nur eine letzte Meldung je Nutzer, nicht je Gerät; „Mac aus“ wäre nicht mehr erkennbar. |
| Updates | Automatisch, wie am Mac. Nie von Hand. |
| Gerät | `linux:<Rechnername>`; am Server ändert sich nichts. |
| Bedienung | Uhr-Symbol in der Omarchy-Leiste: läuft/pausiert/Fehler, Zahl offener Aktivitäten. Klick pausiert. |
| Untätig | Nach 3 Minuten ohne Eingabe (rückdatiert), bei Sperre und im Ruhezustand. |
| App-Namen | Wie am Mac (`Google Chrome`), damit Vorschlagsregeln greifen. |
| Terminaltitel | Führende Ladezeichen (`◐`, Braille, `✳`) entfallen. |
| Private Fenster | Werden nicht aufgezeichnet. |
| Ohne Netz | Lokale Warteschlange, später nachsenden. |
| Token | Einmal eingeben, liegt im Schlüsselbund. |

Nicht dabei: Git, iPhone-Bildschirmzeit (kommt über den Mac), andere Desktops als Hyprland.

## Ansätze

1. **Eigener Dienst in Python plus kleines Leisten-Widget (gewählt).** Nutzt nur, was Omarchy
   mitbringt. Die Aufzeichnung überlebt einen Neustart der Leiste.
2. Alles als Omarchy-Plugin in QML: weniger Teile, aber ein Neustart der Leiste reißt Lücken, und
   Webadressen sind von dort nicht lesbar.
3. Swift-Agent portieren: teilt Code, braucht aber eine Swift-Toolchain auf Arch ARM, und fast alles
   Systemnahe wäre trotzdem neu.

## Geprüft auf dem Zielrechner (31.12.2026)

- **Untätigkeit:** `ext_idle_notifier_v1` Version 2, `get_input_idle_notification`. Zählt nur
  Eingaben und ignoriert Wachhalter wie Videos, also wie am Mac. Braucht keine Zusatzpakete.
- **Webadresse:** Omarchy startet Chrome mit `--force-renderer-accessibility`. Per AT-SPI steht sie im
  Dokument-Attribut `URI` (nicht `DocURL`). Über 25 Sekunden stabil, 30 bis 140 ms je Abfrage. Den
  AT-SPI-Cache nicht leeren oder abschalten, sonst kommen leere Werte.
- **Private Fenster:** Der Titel aus Hyprland verrät sie nicht. Der AT-SPI-Fenstername trägt einen
  Zusatz in Klammern, auf Deutsch `… - Google Chrome (anonym)`.
- **Sperre:** `hyprctl -j locked`. Das `LockedHint` von logind setzt Omarchy nicht.

## Verhalten im Detail

- **Privat, im Zweifel weniger:** Browserfenster und AT-SPI-Fenster werden über Prozess und Titel
  zugeordnet. Trägt eines der passenden Fenster einen Klammerzusatz, wird nichts aufgezeichnet.
  Lässt sich keines zuordnen, nur der App-Name. Browser außerhalb der Chromium-Familie liefern
  immer nur den App-Namen.
- **Pause** gilt bis zum Fortsetzen oder Abmelden.
- **Updates:** beim Start und alle 6 Stunden. Releases heißen `linux-agent-v1.0.<Lauf>`; der
  Mac-Agent sucht nach dem Anfang `agent-v` und sieht sie nicht. Vor der Installation prüft
  `gh attestation verify`, dass das Paket aus dem Workflow dieses Repos auf `main` stammt. Danach
  läuft der Selbsttest der neuen Version. Scheitert etwas, bleibt die alte; der Grund steht im
  Tooltip. Das braucht ein angemeldetes `gh`, aber keine neuen Secrets.
- **Dateien:** `~/.config/r-worktime-agent/config.json`, Warteschlange unter
  `~/.local/state/r-worktime-agent/` (0600), Programm unter `~/.local/share/r-worktime-agent/`.
