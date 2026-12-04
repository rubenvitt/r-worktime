import Foundation

/// Hält fertige Aktivitäten auf der Platte, bis der Server sie angenommen hat.
/// Fällt das Netz oder der Server aus, geht nichts verloren.
final class Uploader {
    private let config: Config
    private var pending: [Activity]
    private var uploading = false
    private let batchSize = 1000

    init(config: Config) {
        self.config = config
        pending = (try? isoDecoder.decode([Activity].self, from: Data(contentsOf: Paths.queue))) ?? []
    }

    var count: Int { pending.count }

    func enqueue(_ activities: [Activity]) {
        guard !activities.isEmpty else { return }
        pending += activities
        persist()
    }

    func persist() {
        do {
            try Paths.ensure()
            try isoEncoder.encode(pending).write(to: Paths.queue, options: .atomic)
        } catch {
            log("Warteschlange nicht gespeichert: \(error)")
        }
    }

    /// Schickt den ältesten Stapel; läuft schon ein Versand, passiert nichts.
    func flush() {
        guard !uploading, !pending.isEmpty else { return }
        guard let token = TokenStore.load() else {
            log("Kein API-Token im Schlüsselbund: r-worktime-agent set-token")
            return
        }
        guard let url = URL(string: config.server)?.appendingPathComponent("api/tracking/activities") else {
            log("Ungültige Server-Adresse: \(config.server)")
            return
        }
        let batch = Array(pending.prefix(batchSize))
        var request = URLRequest(url: url, timeoutInterval: 30)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        do {
            request.httpBody = try isoEncoder.encode(["activities": batch])
        } catch {
            log("Stapel nicht kodierbar: \(error)")
            return
        }

        uploading = true
        URLSession.shared.dataTask(with: request) { data, response, error in
            DispatchQueue.main.async {
                self.uploading = false
                let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                switch status {
                case 200..<300:
                    self.pending.removeFirst(batch.count)
                    self.persist()
                    log("\(batch.count) Aktivitäten gesendet, \(self.pending.count) offen")
                    if !self.pending.isEmpty { self.flush() }
                case 400:
                    // Ungültige Daten würden die Warteschlange sonst für immer blockieren
                    let body = data.flatMap { String(data: $0, encoding: .utf8) } ?? ""
                    log("Server lehnt Stapel ab, verworfen: \(body)")
                    self.pending.removeFirst(batch.count)
                    self.persist()
                default:
                    log("Versand fehlgeschlagen (HTTP \(status)) \(error.map { "\($0)" } ?? ""), neuer Versuch später")
                }
            }
        }.resume()
    }
}
