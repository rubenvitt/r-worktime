import AppKit
import ApplicationServices

// r-worktime-agent: zeichnet die Bildschirm-Aktivität des Macs (und die Bildschirmzeit anderer Geräte)
// auf und schickt sie an r-worktime. Ohne Argumente Menüleisten-App, sonst Befehle siehe `usage`.

let usage = """
    R-Worktime Agent ohne Argumente startet die Menüleisten-App.

    r-worktime-agent <Befehl>

      configure --server <URL> [--no-titles] [--no-screen-time]
                         Server-Adresse und Optionen speichern
      set-token          API-Token von der Standardeingabe lesen und im Schlüsselbund ablegen
      run                aufzeichnen und senden, ohne Menüleiste
      doctor             Berechtigungen und Datenquellen prüfen, Bericht nach
                         ~/Library/Logs/r-worktime-agent/doctor.json
      selftest           interne Logik prüfen
    """

/// Kommandozeilenmodus ohne Menüleiste, z. B. zum Testen im Terminal.
func runAgent() throws -> Never {
    let core = AgentCore(config: try Config.load())
    try Paths.ensure()
    core.start()
    // Beim Beenden (Strg-C, launchctl) die laufende Aktivität sichern
    let stop: () -> Void = {
        core.finishCurrent()
        log("Beendet, \(core.pendingCount) Aktivitäten offen")
        exit(0)
    }
    var sources: [DispatchSourceSignal] = []
    for signo in [SIGTERM, SIGINT] {
        signal(signo, SIG_IGN)
        let source = DispatchSource.makeSignalSource(signal: signo, queue: .main)
        source.setEventHandler(handler: stop)
        source.resume()
        sources.append(source)
    }
    withExtendedLifetime((core, sources)) { RunLoop.main.run() }
    exit(0)
}

func doctor() throws {
    try Paths.ensure()
    var report: [String: Any] = [
        "accessibility": AXIsProcessTrusted(),
        "token": TokenStore.load() != nil,
        "device": macDeviceName(),
    ]
    if let config = try? Config.load() {
        report["server"] = config.server
        report["sendTitles"] = config.sendTitles
    } else {
        report["server"] = "nicht konfiguriert"
    }
    report["sample"] = MacSampler().sample().map { ["app": $0.appName, "hasTitle": $0.title != nil] } ?? "keine"
    report["screenTime"] = ScreenTime.probe()
    let data = try JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted, .sortedKeys])
    try data.write(to: Paths.doctor, options: .atomic)
    print(String(data: data, encoding: .utf8) ?? "")
}

func argumentValue(_ name: String) -> String? {
    guard let index = CommandLine.arguments.firstIndex(of: name),
          index + 1 < CommandLine.arguments.count else { return nil }
    return CommandLine.arguments[index + 1]
}

do {
    switch CommandLine.arguments.dropFirst().first {
    case "configure":
        guard let server = argumentValue("--server"), let url = URL(string: server),
              url.scheme == "https" || url.host == "localhost" else {
            throw AgentError("--server <https://…> fehlt")
        }
        let args = CommandLine.arguments
        try Config(server: server, sendTitles: !args.contains("--no-titles"),
                   importScreenTime: !args.contains("--no-screen-time"),
                   journalDir: argumentValue("--journal")).save()
        print("Gespeichert: \(Paths.config.path)")
    case "set-token":
        guard let token = readLine(strippingNewline: true)?.trimmingCharacters(in: .whitespaces),
              token.hasPrefix("rwt_") else {
            throw AgentError("Token (rwt_…) auf der Standardeingabe erwartet")
        }
        try TokenStore.save(token)
        print("Token im Schlüsselbund gespeichert")
    case "run":
        try runAgent()
    case "doctor":
        try doctor()
    case "selftest":
        try selfTest()
        print("selftest ok")
    case nil:
        runMenuBarApp()
    case let other? where other.hasPrefix("-psn_"):
        // Ältere macOS-Versionen hängen beim Start aus dem Finder eine Prozessnummer an
        runMenuBarApp()
    default:
        print(usage)
        exit(1)
    }
} catch {
    FileHandle.standardError.write(Data("Fehler: \(error)\n".utf8))
    exit(1)
}
