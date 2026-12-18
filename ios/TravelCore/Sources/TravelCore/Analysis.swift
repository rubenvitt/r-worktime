import Foundation

/// Ein Halt unterwegs (Rastplatz, Bahnhof): mindestens `minPause` ohne Bewegung.
public struct Stop: Equatable, Sendable {
    public var start: Date
    public var end: Date
    public var latitude: Double
    public var longitude: Double

    public var minutes: Int { Int((end.timeIntervalSince(start) / 60).rounded()) }
}

/// Punkte einer Fahrt, nach Zeit sortiert.
public func routePoints(_ points: [MovementPoint], from start: Date, to end: Date) -> [MovementPoint] {
    points.filter { $0.time >= start && $0.time <= end }.sorted { $0.time < $1.time }
}

/// Halte innerhalb einer Route: Folgen von Punkten langsamer als 2 m/s (oder innerhalb
/// von 150 m), die mindestens `minPause` dauern. Start und Ziel zählen nicht.
public func stops(in route: [MovementPoint], minPause: TimeInterval = 5 * 60) -> [Stop] {
    guard route.count > 2 else { return [] }
    var result: [Stop] = []
    var anchor: MovementPoint?
    var last: MovementPoint?

    func close() {
        if let anchor, let last, last.time.timeIntervalSince(anchor.time) >= minPause,
           anchor.time > route.first!.time, last.time < route.last!.time
        {
            result.append(Stop(start: anchor.time, end: last.time, latitude: anchor.latitude, longitude: anchor.longitude))
        }
    }

    for point in route {
        let slow = (point.speedMps ?? 0) < 2
        if let current = anchor, slow, meters(current, point) <= 150 {
            last = point
            continue
        }
        close()
        anchor = slow ? point : nil
        last = slow ? point : nil
    }
    close()
    return result
}

func meters(_ a: MovementPoint, _ b: MovementPoint) -> Double {
    let rad = Double.pi / 180
    let dLat = (b.latitude - a.latitude) * rad
    let dLon = (b.longitude - a.longitude) * rad
    let h = sin(dLat / 2) * sin(dLat / 2)
        + cos(a.latitude * rad) * cos(b.latitude * rad) * sin(dLon / 2) * sin(dLon / 2)
    return 2 * 6_371_000 * asin(min(1, sqrt(h)))
}

/// Summen für Tag und Monat; ignorierte Fahrten zählen nicht.
public struct TripTotals: Equatable, Sendable {
    public var count: Int
    public var minutes: Int
    public var km: Double
    public var kmByMode: [TripMode: Double]

    public init(_ trips: [Trip]) {
        let counted = trips.filter { $0.purpose != .ignore }
        count = counted.count
        minutes = counted.reduce(0) { $0 + $1.minutes }
        km = counted.reduce(0) { $0 + ($1.distanceKm ?? 0) }
        kmByMode = counted.reduce(into: [:]) { $0[$1.mode, default: 0] += $1.distanceKm ?? 0 }
    }

    /// "5:40 h"
    public var durationText: String {
        String(format: "%d:%02d h", minutes / 60, minutes % 60)
    }
}
