import AppKit
import ApplicationServices

/// Aufzeichnen, iPhone-Bildschirmzeit übernehmen, senden. Läuft im App- und im Kommandozeilenmodus.
final class AgentCore {
    private(set) var config: Config
    private let uploader: Uploader
    private var recorder = Recorder(device: macDeviceName())
    private var sampler = MacSampler()
    private var state = State.load()
    private var timers: [Timer] = []
    var paused = false {
        didSet { if paused { uploader.enqueue(recorder.finish(at: Date())) } }
    }

    var pendingCount: Int { uploader.count }

    init(config: Config) {
        self.config = config
        uploader = Uploader(config: config)
        sampler.sendTitles = config.sendTitles
    }

    func start() {
        if config.sendTitles && !AXIsProcessTrusted() {
            log("Ohne Bedienungshilfen-Berechtigung fehlen Fenstertitel (Systemeinstellungen → Datenschutz & Sicherheit)")
        }
        log("Läuft für \(macDeviceName()), \(uploader.count) Aktivitäten offen")
        timers = [
            Timer(timeInterval: 5, repeats: true) { [weak self] _ in self?.tick() },
            Timer(timeInterval: 60, repeats: true) { [weak self] _ in self?.uploader.flush() },
            Timer(timeInterval: 900, repeats: true) { [weak self] _ in self?.importScreenTime() },
        ]
        timers.forEach { RunLoop.main.add($0, forMode: .common) }
        // Vor dem Ruhezustand abschließen, damit die Lücke nicht mitzählt
        NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.willSleepNotification, object: nil, queue: .main
        ) { [weak self] _ in self?.finishCurrent() }
        importScreenTime()
        uploader.flush()
    }

    /// Laufende Aktivität sichern, z. B. vor Beenden, Update oder Ruhezustand.
    func finishCurrent() {
        uploader.enqueue(recorder.finish(at: Date()))
        uploader.persist()
    }

    private func tick() {
        guard !paused else { return }
        let now = Date()
        let idle = sampler.idleSeconds()
        let closed = idle >= sampler.idleThreshold
            ? recorder.observe(nil, at: now.addingTimeInterval(-idle))
            : recorder.observe(sampler.sample(), at: now)
        uploader.enqueue(closed)
    }

    private func importScreenTime() {
        guard config.importScreenTime else { return }
        // Erster Lauf: die letzten 7 Tage
        let since = state.screenTimeImportedUntil ?? Date().addingTimeInterval(-7 * 86_400)
        do {
            let rows = try ScreenTime.remoteUsage(since: since)
            guard let last = rows.last else { return }
            uploader.enqueue(ScreenTime.activities(from: rows))
            state.screenTimeImportedUntil = last.created
            state.save()
            log("\(rows.count) Bildschirmzeit-Einträge anderer Geräte übernommen")
        } catch {
            log("Bildschirmzeit anderer Geräte: \(error)")
        }
    }
}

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
