import Foundation

/// Ein Standortpunkt, wie ihn `POST /api/tracking/movement` erwartet.
public struct LocationSample: Codable, Equatable, Sendable {
    public enum Kind: String, Codable, Sendable {
        case location
        case visitArrival = "visit_arrival"
        case visitDeparture = "visit_departure"
    }

    public var time: Date
    public var latitude: Double
    public var longitude: Double
    public var accuracyM: Double?
    public var speedMps: Double?
    public var courseDeg: Double?
    public var altitudeM: Double?
    public var kind: Kind

    public init(
        time: Date, latitude: Double, longitude: Double,
        accuracyM: Double? = nil, speedMps: Double? = nil, courseDeg: Double? = nil,
        altitudeM: Double? = nil, kind: Kind = .location
    ) {
        self.time = time
        self.latitude = latitude
        self.longitude = longitude
        // Core Location meldet Unbekanntes negativ
        self.accuracyM = accuracyM.flatMap { $0 < 0 ? nil : $0 }
        self.speedMps = speedMps.flatMap { $0 < 0 ? nil : $0 }
        self.courseDeg = courseDeg.flatMap { $0 < 0 ? nil : $0 }
        self.altitudeM = altitudeM
        self.kind = kind
    }
}

/// Bewegungsart aus Core Motion, ab `startTime` gültig bis zum nächsten Eintrag.
public struct MotionSample: Codable, Equatable, Sendable {
    public enum Activity: String, Codable, Sendable {
        case stationary, walking, running, cycling, automotive, unknown
    }

    public var startTime: Date
    public var activity: Activity
    /// 0 niedrig, 1 mittel, 2 hoch (wie CMMotionActivityConfidence)
    public var confidence: Int

    public init(startTime: Date, activity: Activity, confidence: Int) {
        self.startTime = startTime
        self.activity = activity
        self.confidence = max(0, min(2, confidence))
    }
}

/// Ein Paket für den Server.
public struct MovementBatch: Codable, Equatable, Sendable {
    public var device: String
    public var points: [LocationSample]
    public var activities: [MotionSample]

    public init(device: String, points: [LocationSample], activities: [MotionSample]) {
        self.device = device
        self.points = points
        self.activities = activities
    }

    public var isEmpty: Bool { points.isEmpty && activities.isEmpty }

    public static let encoder: JSONEncoder = {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        return encoder
    }()

    public static let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return decoder
    }()
}

/// Folgen gleicher Bewegungsart zusammenfassen: Core Motion meldet oft mehrfach dasselbe.
public func collapseActivities(_ samples: [MotionSample]) -> [MotionSample] {
    var result: [MotionSample] = []
    for sample in samples.sorted(by: { $0.startTime < $1.startTime }) {
        if let last = result.last, last.activity == sample.activity {
            if sample.confidence > last.confidence {
                result[result.count - 1].confidence = sample.confidence
            }
            continue
        }
        result.append(sample)
    }
    return result
}
