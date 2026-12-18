import Foundation
import TravelCore
import UIKit

/// Schickt die Warteschlange paketweise an r-worktime.
/// Fehlschläge lassen die Punkte liegen; der nächste Anlass versucht es wieder.
@MainActor
final class Uploader {
    private let queue: PointQueue
    private var running = false
    var onChange: () -> Void = {}

    init(queue: PointQueue) {
        self.queue = queue
    }

    /// Nicht öfter als alle 5 Minuten, außer es hat sich viel angesammelt oder `force`.
    func flushIfDue(force: Bool = false) {
        let due = Settings.lastUpload.map { Date().timeIntervalSince($0) > 5 * 60 } ?? true
        guard force || due || queue.pointCount >= 500 else { return }
        Task { await flush() }
    }

    func flush() async {
        guard !running else { return }
        guard let url = Settings.movementURL, let token = TokenStore.load() else {
            Settings.lastUploadError = "Server oder Token fehlt"
            onChange()
            return
        }
        running = true
        // Im Hintergrund gibt iOS uns so noch etwas Zeit
        let task = UIApplication.shared.beginBackgroundTask(withName: "upload")
        defer {
            running = false
            UIApplication.shared.endBackgroundTask(task)
            onChange()
        }

        while true {
            let batch = queue.peek(device: Settings.device)
            if batch.isEmpty { break }
            var request = URLRequest(url: url, timeoutInterval: 30)
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            do {
                request.httpBody = try MovementBatch.encoder.encode(batch)
                let (data, response) = try await URLSession.shared.data(for: request)
                let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                switch status {
                case 200..<300:
                    queue.remove(batch)
                    Settings.lastUpload = Date()
                    Settings.lastUploadError = nil
                case 400:
                    // Ungültige Daten würden die Warteschlange sonst für immer blockieren
                    queue.remove(batch)
                    Settings.lastUploadError = "Server lehnte ein Paket ab: \(String(decoding: data.prefix(300), as: UTF8.self))"
                case 401, 403:
                    Settings.lastUploadError = "Token ungültig (HTTP \(status))"
                    return
                default:
                    Settings.lastUploadError = "HTTP \(status)"
                    return
                }
            } catch {
                Settings.lastUploadError = error.localizedDescription
                return
            }
        }
    }
}
