import Foundation

/// Entscheidet, wann das genaue GPS läuft. Sonst reichen Significant Location Changes
/// und Visits, die kaum Akku kosten.
///
/// - an: Core Motion meldet „Fahrzeug“ (mindestens mittlere Sicherheit) oder das Tempo
///   liegt über `startSpeedMps` (25 km/h)
/// - aus: `stopAfter` lang langsamer als `slowSpeedMps` und kein „Fahrzeug“, oder
///   `stopAfter` lang gar kein Punkt mehr (mit Distanzfilter kommt im Stand keiner;
///   ohne diese Regel blieb das GPS nach dem Parken an und mit ihm das Standort-Symbol)
///
/// `tick(now:)` muss regelmäßig laufen, solange das GPS an ist: Im Stand kommen weder
/// Punkte noch neue Bewegungsarten, die das Abschalten auslösen könnten.
public struct TrackingPolicy: Equatable, Sendable {
    public var startSpeedMps: Double = 25 / 3.6
    public var slowSpeedMps: Double = 2
    public var stopAfter: TimeInterval = 10 * 60

    public private(set) var precise = false
    private var slowSince: Date?
    /// Letzter Punkt oder letzte Bewegungsart
    private var lastSign: Date?
    private var automotive = false
    private var since: Date?

    public init() {}

    /// Neue Bewegungsart; Rückgabe: Soll das genaue GPS laufen?
    @discardableResult
    public mutating func observe(activity: MotionSample) -> Bool {
        if activity.activity != .unknown { note(activity.startTime) }
        switch activity.activity {
        case .automotive:
            guard activity.confidence >= 1 else { break }
            automotive = true
            slowSince = nil
            turnOn(at: activity.startTime)
        case .stationary, .walking, .running, .cycling:
            automotive = false
            if precise { slowSince = slowSince ?? activity.startTime }
        case .unknown:
            break
        }
        return evaluate(now: activity.startTime)
    }

    /// Neuer Punkt; Rückgabe: Soll das genaue GPS laufen?
    @discardableResult
    public mutating func observe(sample: LocationSample) -> Bool {
        let speed = sample.speedMps ?? 0
        note(sample.time)
        if speed >= startSpeedMps {
            slowSince = nil
            turnOn(at: sample.time)
            return precise
        }
        guard precise else { return false }
        if speed < slowSpeedMps {
            slowSince = slowSince ?? sample.time
        } else {
            slowSince = nil
        }
        return evaluate(now: sample.time)
    }

    /// Prüft ohne neues Ereignis, ob das GPS aus kann; Rückgabe: Soll es laufen?
    @discardableResult
    public mutating func tick(now: Date) -> Bool {
        evaluate(now: now)
    }

    private mutating func note(_ time: Date) {
        lastSign = max(lastSign ?? time, time)
    }

    private mutating func turnOn(at time: Date) {
        if !precise { since = time }
        precise = true
    }

    private mutating func evaluate(now: Date) -> Bool {
        guard precise else { return false }
        let slowLongEnough = !automotive && slowSince.map { now.timeIntervalSince($0) >= stopAfter } == true
        // Kein Punkt und keine Bewegungsart mehr seit `stopAfter`: Stillstand.
        // Meldet Core Motion zuletzt „Fahrzeug“, doppelt so lange warten.
        let last = max(lastSign ?? .distantPast, since ?? .distantPast)
        let silence = now.timeIntervalSince(last)
        let silentLongEnough = silence >= (automotive ? 2 * stopAfter : stopAfter)
        if slowLongEnough || silentLongEnough {
            precise = false
            slowSince = nil
            since = nil
            automotive = false
            lastSign = nil
        }
        return precise
    }
}
