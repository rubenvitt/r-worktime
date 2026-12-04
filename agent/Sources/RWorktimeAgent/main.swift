import AppKit
import ApplicationServices

// r-worktime-agent: zeichnet die Bildschirm-Aktivität des Macs (und die iPhone-Bildschirmzeit)
// auf und schickt sie an r-worktime. Befehle siehe `usage`.

let usage = """
    r-worktime-agent <Befehl>

      configure --server <URL> [--no-titles] [--no-screen-time]
                         Server-Adresse und Optionen speichern
      set-token          API-Token von der Standardeingabe lesen und im Schlüsselbund ablegen
      run                aufzeichnen und senden (so startet ihn launchd)
      doctor             Berechtigungen und Datenquellen prüfen, Bericht nach
                         ~/Library/Logs/r-worktime-agent/doctor.json
      install            LaunchAgent-Datei schreiben (startet nichts)
      selftest           interne Logik prüfen
    """

struct State: Codable {
    /// Bis hierhin (Erstellungszeit in knowledgeC) ist die iPhone-Bildschirmzeit übernommen
    var screenTimeImportedUntil: Date?

    static func load() -> State {
        (try? isoDecoder.decode(State.self, from: Data(contentsOf: Paths.state))) ?? State()
    }

    func save() {
        try? isoEncoder.encode(self).write(to: Paths.state, options: .atomic)
    }
}

func macDeviceName() -> String {
    "mac:" + (Host.current().localizedName ?? ProcessInfo.processInfo.hostName)
}

func runAgent() throws -> Never {
    let config = try Config.load()
    try Paths.ensure()
    let uploader = Uploader(config: config)
    var recorder = Recorder(device: macDeviceName())
    var sampler = MacSampler()
    sampler.sendTitles = config.sendTitles
    var state = State.load()

    if config.sendTitles && !AXIsProcessTrusted() {
        log("Ohne Bedienungshilfen-Berechtigung fehlen Fenstertitel (Systemeinstellungen → Datenschutz & Sicherheit)")
    }
    log("Läuft für \(macDeviceName()), \(uploader.count) Aktivitäten offen")

    func tick() {
        let now = Date()
        let idle = sampler.idleSeconds()
        let closed = idle >= sampler.idleThreshold
            ? recorder.observe(nil, at: now.addingTimeInterval(-idle))
            : recorder.observe(sampler.sample(), at: now)
        uploader.enqueue(closed)
    }

    func importScreenTime() {
        guard config.importScreenTime else { return }
        // Erster Lauf: die letzten 7 Tage
        let since = state.screenTimeImportedUntil ?? Date().addingTimeInterval(-7 * 86_400)
        do {
            let rows = try ScreenTime.remoteUsage(since: since)
            guard let last = rows.last else { return }
            uploader.enqueue(ScreenTime.activities(from: rows))
            state.screenTimeImportedUntil = last.created
            state.save()
            log("\(rows.count) iPhone-Einträge übernommen")
        } catch {
            log("iPhone-Bildschirmzeit: \(error)")
        }
    }

    let timers = [
        Timer(timeInterval: 5, repeats: true) { _ in tick() },
        Timer(timeInterval: 60, repeats: true) { _ in uploader.flush() },
        Timer(timeInterval: 900, repeats: true) { _ in importScreenTime() },
    ]
    timers.forEach { RunLoop.main.add($0, forMode: .common) }

    // Beim Beenden (launchctl, Abmelden) die laufende Aktivität sichern
    let stop: () -> Void = {
        uploader.enqueue(recorder.finish(at: Date()))
        uploader.persist()
        log("Beendet, \(uploader.count) Aktivitäten offen")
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
    // Vor dem Ruhezustand abschließen, damit die Lücke nicht mitzählt
    NSWorkspace.shared.notificationCenter.addObserver(
        forName: NSWorkspace.willSleepNotification, object: nil, queue: .main
    ) { _ in uploader.enqueue(recorder.finish(at: Date())) }

    importScreenTime()
    uploader.flush()
    withExtendedLifetime((timers, sources)) { RunLoop.main.run() }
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

func install() throws {
    // argv[0] ist beim Aufruf über PATH nur der Name; der echte Pfad kommt vom Bundle
    guard let binary = Bundle.main.executableURL?.resolvingSymlinksInPath() else {
        throw AgentError("Programmpfad nicht ermittelbar")
    }
    let label = "dev.rubeen.r-worktime-agent"
    let plist: [String: Any] = [
        "Label": label,
        "ProgramArguments": [binary.path, "run"],
        "RunAtLoad": true,
        "KeepAlive": true,
        "ProcessType": "Interactive",
        "StandardOutPath": Paths.logs.appendingPathComponent("agent.log").path,
        "StandardErrorPath": Paths.logs.appendingPathComponent("agent.log").path,
    ]
    try Paths.ensure()
    let target = FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent("Library/LaunchAgents/\(label).plist")
    try FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
    let data = try PropertyListSerialization.data(fromPropertyList: plist, format: .xml, options: 0)
    try data.write(to: target, options: .atomic)
    print("""
        LaunchAgent geschrieben: \(target.path)
        Starten mit:  launchctl bootstrap gui/\(getuid()) \(target.path)
        Stoppen mit:  launchctl bootout gui/\(getuid())/\(label)
        Danach in Systemeinstellungen → Datenschutz & Sicherheit erlauben:
          Bedienungshilfen (Fenstertitel) und Festplattenvollzugriff (iPhone) für
          \(binary.path)
        """)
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
                   importScreenTime: !args.contains("--no-screen-time")).save()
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
    case "install":
        try install()
    case "selftest":
        try selfTest()
        print("selftest ok")
    default:
        print(usage)
        exit(CommandLine.arguments.count > 1 ? 1 : 0)
    }
} catch {
    FileHandle.standardError.write(Data("Fehler: \(error)\n".utf8))
    exit(1)
}
