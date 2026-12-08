import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// Hält Git-Ereignisse auf der Platte, bis der Server sie angenommen hat.
/// Fällt das Netz oder der Server aus, geht nichts verloren. Wie `Uploader` nur auf dem Hauptthread.
final class GitUploader {
    private let config: Config
    private let queue: URL
    private var pending: [GitEvent]
    private var uploading = false
    private let batchSize = 500

    init(config: Config, queue: URL = Paths.gitQueue) {
        self.config = config
        self.queue = queue
        pending = (try? isoDecoder.decode([GitEvent].self, from: Data(contentsOf: queue))) ?? []
    }

    var count: Int { pending.count }

    /// Schon wartende Ereignisse (gleiche ID) werden nicht doppelt aufgenommen.
    func enqueue(_ events: [GitEvent]) {
        var known = Set(pending.map(\.id))
        let new = events.filter { known.insert($0.id).inserted }
        guard !new.isEmpty else { return }
        pending += new
        persist()
    }

    private func persist() {
        do {
            try Paths.ensure()
            try isoEncoder.encode(pending).write(to: queue, options: .atomic)
        } catch {
            log("Git-Warteschlange nicht gespeichert: \(error)")
        }
    }

    /// Schickt den ältesten Stapel. Mit `heartbeat` auch einen leeren: Der Server merkt sich
    /// daran, dass der Collector läuft.
    func flush(heartbeat: Bool = false) {
        guard !uploading, heartbeat || !pending.isEmpty else { return }
        guard let token = TokenStore.load() else {
            log("Kein API-Token im Schlüsselbund: r-worktime-agent set-token")
            return
        }
        guard let url = URL(string: config.server)?.appendingPathComponent("api/tracking/git-events") else {
            log("Ungültige Server-Adresse: \(config.server)")
            return
        }
        let batch = Array(pending.prefix(batchSize))
        var request = URLRequest(url: url, timeoutInterval: 30)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        do {
            request.httpBody = try isoEncoder.encode(["events": batch])
        } catch {
            log("Git-Stapel nicht kodierbar: \(error)")
            return
        }

        uploading = true
        URLSession.shared.dataTask(with: request) { data, response, error in
            DispatchQueue.main.async {
                self.uploading = false
                let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                let sent = Set(batch.map(\.id))
                switch status {
                case 200..<300:
                    guard !batch.isEmpty else { return }
                    self.pending.removeAll { sent.contains($0.id) }
                    self.persist()
                    log("\(batch.count) Git-Ereignisse gesendet, \(self.pending.count) offen")
                    if !self.pending.isEmpty { self.flush() }
                case 400:
                    // Ungültige Daten würden die Warteschlange sonst für immer blockieren
                    let body = data.flatMap { String(data: $0, encoding: .utf8) } ?? ""
                    log("Server lehnt Git-Stapel ab, verworfen: \(body)")
                    self.pending.removeAll { sent.contains($0.id) }
                    self.persist()
                default:
                    log("Git-Versand fehlgeschlagen (HTTP \(status)) \(error.map { "\($0)" } ?? ""), neuer Versuch später")
                }
            }
        }.resume()
    }
}
