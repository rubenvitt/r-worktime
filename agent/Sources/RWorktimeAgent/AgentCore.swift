import AppKit
import ApplicationServices

/// Aufzeichnen, Bildschirmzeit anderer Geräte übernehmen, senden. Läuft im App- und im Kommandozeilenmodus.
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
            Timer(timeInterval: 900, repeats: true) { [weak self] _ in
                self?.importScreenTime()
                self?.uploadJournal()
            },
        ]
        timers.forEach { RunLoop.main.add($0, forMode: .common) }
        // Vor dem Ruhezustand abschließen, damit die Lücke nicht mitzählt
        NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.willSleepNotification, object: nil, queue: .main
        ) { [weak self] _ in self?.finishCurrent() }
        importScreenTime()
        uploadJournal()
        uploader.flush()
    }

    private func uploadJournal() {
        guard let dir = config.journalURL else { return }
        let files = Journal.changedFiles(in: dir, sent: state.journalSent)
        Journal.upload(files, config: config) { [weak self] accepted in
            guard let self else { return }
            self.state.journalSent.merge(accepted) { $1 }
            self.state.save()
        }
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
        do {
            // Erster Lauf: die letzten 7 Tage
            let byDevice = try ScreenTime.remoteActivities(
                importedUntil: state.biomeImportedUntil,
                defaultSince: Date().addingTimeInterval(-7 * 86_400)
            )
            for (device, entry) in byDevice {
                uploader.enqueue(entry.activities)
                state.biomeImportedUntil[device] = entry.resumeFrom
                if !entry.activities.isEmpty {
                    log("\(entry.activities.count) Aktivitäten von \(entry.activities[0].device) übernommen")
                }
            }
            state.save()
        } catch {
            log("Bildschirmzeit anderer Geräte: \(error)")
        }
    }
}

struct State: Codable {
    /// Je Biome-Gerät: ab hier beim nächsten Mal lesen (ältester offener Start oder letztes Ende)
    var biomeImportedUntil: [String: Date] = [:]
    /// Je Journal-Datei: Änderungszeit (Sekunden seit 1970, mit Bruchteilen) beim letzten Senden
    var journalSent: [String: Double] = [:]

    init() {}

    /// Fehlende Felder älterer Zustandsdateien sind leer, statt alles zu verwerfen.
    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        biomeImportedUntil = try container.decodeIfPresent([String: Date].self, forKey: .biomeImportedUntil) ?? [:]
        journalSent = try container.decodeIfPresent([String: Double].self, forKey: .journalSent) ?? [:]
    }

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
