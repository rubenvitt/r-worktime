import AppKit
import ApplicationServices

/// Aufzeichnen, Bildschirmzeit anderer Geräte und Git-Aktivität übernehmen, senden.
/// Läuft im App- und im Kommandozeilenmodus.
final class AgentCore {
    private(set) var config: Config
    private let uploader: Uploader
    private let gitUploader: GitUploader
    private let gitCollector: GitCollector?
    /// git läuft abseits des Hauptthreads, damit die Menüleiste nicht hängt
    private let gitQueue = DispatchQueue(label: "dev.rubeen.r-worktime-agent.git", qos: .utility)
    private var gitLastRun: Date?
    private var gitRunning = false
    private(set) var gitRepoCount: Int?
    private var recorder = Recorder(device: macDeviceName())
    private var sampler = MacSampler()
    private var state = State.load()
    private var timers: [Timer] = []
    var paused = false {
        didSet { if paused { uploader.enqueue(recorder.finish(at: Date())) } }
    }

    var pendingCount: Int { uploader.count }
    var gitPendingCount: Int { gitUploader.count }
    var gitEnabled: Bool { gitCollector != nil }

    init(config: Config) {
        self.config = config
        uploader = Uploader(config: config)
        gitUploader = GitUploader(config: config)
        gitCollector = config.git.flatMap { $0.isEnabled ? GitCollector(config: $0, stateURL: Paths.gitState) : nil }
        sampler.sendTitles = config.sendTitles
    }

    func start() {
        if config.sendTitles && !AXIsProcessTrusted() {
            log("Ohne Bedienungshilfen-Berechtigung fehlen Fenstertitel (Systemeinstellungen → Datenschutz & Sicherheit)")
        }
        log("Läuft für \(macDeviceName()), \(uploader.count) Aktivitäten offen")
        timers = [
            Timer(timeInterval: 5, repeats: true) { [weak self] _ in self?.tick() },
            Timer(timeInterval: 60, repeats: true) { [weak self] _ in self?.everyMinute() },
            Timer(timeInterval: 900, repeats: true) { [weak self] _ in self?.importScreenTime() },
        ]
        timers.forEach { RunLoop.main.add($0, forMode: .common) }
        // Vor dem Ruhezustand abschließen, damit die Lücke nicht mitzählt
        NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.willSleepNotification, object: nil, queue: .main
        ) { [weak self] _ in self?.finishCurrent() }
        importScreenTime()
        everyMinute()
    }

    private func everyMinute() {
        uploader.flush()
        gitUploader.flush()
        collectGitIfDue()
    }

    /// Git-Aktivität alle 15 Minuten und zu den festen Uhrzeiten sammeln. Jeder Lauf meldet sich
    /// beim Server, auch ohne neue Ereignisse (collectorLastSeen).
    private func collectGitIfDue() {
        guard let collector = gitCollector, !paused, !gitRunning,
              GitSchedule.isDue(now: Date(), lastRun: gitLastRun,
                                runAt: config.git?.runAt ?? GitSchedule.defaultRunAt) else { return }
        gitRunning = true
        let started = Date()
        gitQueue.async { [weak self] in
            let run = collector.collect(now: started)
            DispatchQueue.main.async {
                guard let self else { return }
                // Erst in die Warteschlange (auf der Platte), dann den Stand fortschreiben
                self.gitUploader.enqueue(run.events)
                self.gitQueue.async { collector.confirm(run) }
                self.gitLastRun = started
                self.gitRunning = false
                self.gitRepoCount = run.repoCount
                if !run.events.isEmpty {
                    log("\(run.events.count) Git-Ereignisse aus \(run.repoCount) Repos gesammelt")
                }
                self.gitUploader.flush(heartbeat: true)
            }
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
