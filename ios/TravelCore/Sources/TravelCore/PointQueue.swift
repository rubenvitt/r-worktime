import Foundation

/// Hält gesammelte Punkte auf der Platte, bis der Server sie angenommen hat.
/// Fällt das Netz aus oder beendet iOS die App, geht nichts verloren.
public final class PointQueue: @unchecked Sendable {
    private struct Stored: Codable {
        var points: [LocationSample]
        var activities: [MotionSample]
    }

    private let file: URL
    private let lock = NSLock()
    private var stored: Stored
    /// Ältestes zuerst; darüber hinaus wird das Älteste verworfen (rund 2 Wochen GPS-Fahrt).
    public let maxPoints: Int

    public init(file: URL, maxPoints: Int = 200_000) {
        self.file = file
        self.maxPoints = maxPoints
        if let data = try? Data(contentsOf: file),
           let decoded = try? MovementBatch.decoder.decode(Stored.self, from: data)
        {
            stored = decoded
        } else {
            stored = Stored(points: [], activities: [])
        }
    }

    public var pointCount: Int { lock.withLock { stored.points.count } }
    public var activityCount: Int { lock.withLock { stored.activities.count } }

    public func append(points: [LocationSample] = [], activities: [MotionSample] = []) {
        guard !points.isEmpty || !activities.isEmpty else { return }
        lock.withLock {
            stored.points += points
            stored.activities += activities
            if stored.points.count > maxPoints {
                stored.points.removeFirst(stored.points.count - maxPoints)
            }
            persist()
        }
    }

    /// Das älteste Paket, ohne es zu entfernen.
    public func peek(device: String, maxPoints: Int = 1000, maxActivities: Int = 500) -> MovementBatch {
        lock.withLock {
            MovementBatch(
                device: device,
                points: Array(stored.points.prefix(maxPoints)),
                activities: Array(stored.activities.prefix(maxActivities))
            )
        }
    }

    /// Nach erfolgreichem Versand: genau dieses Paket entfernen.
    public func remove(_ batch: MovementBatch) {
        lock.withLock {
            stored.points.removeFirst(min(batch.points.count, stored.points.count))
            stored.activities.removeFirst(min(batch.activities.count, stored.activities.count))
            persist()
        }
    }

    private func persist() {
        do {
            try FileManager.default.createDirectory(
                at: file.deletingLastPathComponent(), withIntermediateDirectories: true
            )
            try MovementBatch.encoder.encode(stored).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        } catch {
            // Bleibt im Speicher; der nächste Aufruf versucht es wieder
        }
    }
}
