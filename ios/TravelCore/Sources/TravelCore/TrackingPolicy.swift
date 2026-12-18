import Foundation

/// Entscheidet, wann das genaue GPS läuft. Sonst reichen Significant Location Changes
/// und Visits, die kaum Akku kosten.
///
/// - an: Core Motion meldet „Fahrzeug“ (mindestens mittlere Sicherheit) oder das Tempo
///   liegt über `startSpeedMps` (25 km/h)
/// - aus: `stopAfter` lang langsamer als `slowSpeedMps` und kein „Fahrzeug“
public struct TrackingPolicy: Equatable, Sendable {
    public var startSpeedMps: Double = 25 / 3.6
    public var slowSpeedMps: Double = 2
    public var stopAfter: TimeInterval = 10 * 60

    public private(set) var precise = false
    private var slowSince: Date?

    public init() {}

    /// Neue Bewegungsart; Rückgabe: Soll das genaue GPS laufen?
    @discardableResult
    public mutating func observe(activity: MotionSample) -> Bool {
        if activity.activity == .automotive, activity.confidence >= 1 {
            precise = true
            slowSince = nil
        } else if precise, activity.activity == .stationary || activity.activity == .walking {
            slowSince = slowSince ?? activity.startTime
        }
        return precise
    }

    /// Neuer Punkt; Rückgabe: Soll das genaue GPS laufen?
    @discardableResult
    public mutating func observe(sample: LocationSample) -> Bool {
        let speed = sample.speedMps ?? 0
        if speed >= startSpeedMps {
            precise = true
            slowSince = nil
            return precise
        }
        guard precise else { return false }
        if speed < slowSpeedMps {
            let since = slowSince ?? sample.time
            slowSince = since
            if sample.time.timeIntervalSince(since) >= stopAfter {
                precise = false
                slowSince = nil
            }
        } else {
            slowSince = nil
        }
        return precise
    }
}
