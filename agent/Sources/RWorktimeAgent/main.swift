import AppKit
import ApplicationServices

// r-worktime-agent: zeichnet die Bildschirm-Aktivität des Macs (und die Bildschirmzeit anderer Geräte)
// auf und schickt sie an r-worktime. Ohne Argumente Menüleisten-App, sonst Befehle siehe `usage`.

let usage = """
    R-Worktime Agent ohne Argumente startet die Menüleisten-App.

    r-worktime-agent <Befehl>

      configure --server <URL> [--no-titles] [--no-screen-time] [--git-roots <Ordner,Ordner>]
                         Server-Adresse und Optionen speichern
      set-token          API-Token von der Standardeingabe lesen und im Schlüsselbund ablegen
      run                aufzeichnen und senden, ohne Menüleiste
      git-scan [--days <n>]
                         Git-Aktivität der letzten Tage (Standard 7) als JSON zeigen, ohne zu senden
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
    report["git"] = gitProbe()
    let data = try JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted, .sortedKeys])
    try data.write(to: Paths.doctor, options: .atomic)
    print(String(data: data, encoding: .utf8) ?? "")
}

/// Für `doctor`: Ist das Sammeln an, findet es git und Repos?
func gitProbe() -> Any {
    guard let git = (try? Config.load())?.git, git.isEnabled else { return "aus (kein git.roots in config.json)" }
    let repos = GitCollector.discover(roots: git.roots ?? [], exclude: git.exclude ?? [])
    return [
        "git": GitCollector.executable?.path ?? "nicht gefunden",
        "roots": git.roots ?? [],
        "repos": repos.count,
        "reposOhneAutor": repos.filter { $0.email == nil && (git.authors ?? []).isEmpty }.map(\.relativePath),
        "queue": (try? isoDecoder.decode([GitEvent].self, from: Data(contentsOf: Paths.gitQueue)))?.count ?? 0,
    ] as [String: Any]
}

/// Zeigt, was der Collector sammeln würde, ohne Stand und Warteschlange anzufassen.
func gitScan() throws {
    guard let git = try Config.load().git, git.isEnabled else {
        throw AgentError("Kein git.roots in \(Paths.config.path)")
    }
    let days = argumentValue("--days").flatMap { Double($0) } ?? 7
    // Stand-Datei, die es nicht gibt: so beginnt der Lauf beim ersten Lauf (60 Tage)
    let scratch = FileManager.default.temporaryDirectory.appendingPathComponent("r-worktime-git-scan-\(UUID().uuidString)")
    let run = GitCollector(config: git, stateURL: scratch).collect()
    let since = Date().addingTimeInterval(-days * 86_400)
    let encoder = JSONEncoder()
    encoder.dateEncodingStrategy = .iso8601
    encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
    let events = run.events.filter { $0.occurredAt >= since }.sorted { $0.occurredAt < $1.occurredAt }
    print(String(data: try encoder.encode(events), encoding: .utf8) ?? "")
    FileHandle.standardError.write(Data("\(events.count) Ereignisse aus \(run.repoCount) Repos\n".utf8))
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
        // Vom bisherigen Stand ausgehen, damit der Abschnitt git erhalten bleibt
        var config = (try? Config.load()) ?? Config(server: server)
        config.server = server
        config.sendTitles = !args.contains("--no-titles")
        config.importScreenTime = !args.contains("--no-screen-time")
        if let roots = argumentValue("--git-roots") {
            var git = config.git ?? GitConfig()
            git.roots = roots.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
            config.git = git
        }
        try config.save()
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
    case "git-scan":
        try gitScan()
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
