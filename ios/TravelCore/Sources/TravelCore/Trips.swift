import Foundation

/// Verkehrsmittel wie in r-worktime (`trips.mode`).
public enum TripMode: String, Codable, CaseIterable, Sendable {
    case car, train, flight, unclear

    public var label: String {
        switch self {
        case .car: "Auto"
        case .train: "Zug"
        case .flight: "Flug"
        case .unclear: "Unklar"
        }
    }
}

/// Einordnung wie in r-worktime (`trips.purpose`).
public enum TripPurpose: String, Codable, CaseIterable, Sendable {
    case work, personal, ignore

    public var label: String {
        switch self {
        case .work: "Dienstreise"
        case .personal: "Privat"
        case .ignore: "Ignorieren"
        }
    }
}

public struct Coordinate: Codable, Equatable, Sendable {
    public var lat: Double
    public var lon: Double

    public init(lat: Double, lon: Double) {
        self.lat = lat
        self.lon = lon
    }
}

/// Der gebuchte Eintrag einer Fahrt.
public struct Booking: Codable, Equatable, Sendable {
    public var projectPath: String
    public var start: Date
    public var end: Date
}

/// Eine Fahrt aus `GET /api/tracking/trips` (TripView).
public struct Trip: Codable, Equatable, Identifiable, Sendable {
    public var id: String
    public var source: String
    public var vehicle: String?
    public var mode: TripMode
    public var start: Date
    public var end: Date
    public var minutes: Int
    public var distanceKm: Double?
    public var startName: String?
    public var endName: String?
    public var startPoint: Coordinate?
    public var endPoint: Coordinate?
    public var purpose: TripPurpose
    public var status: String
    public var booking: Booking?

    /// "Bruchsal → Uelzen", "nach Uelzen" oder das Verkehrsmittel
    public var route: String {
        let from = Self.shortName(startName)
        let to = Self.shortName(endName)
        if let from, let to { return "\(from) → \(to)" }
        if let to { return "nach \(to)" }
        return mode.label
    }

    /// Ortsname ohne Straße und Postleitzahl ("Hauptstraße 3, 30880 Laatzen" → "Laatzen").
    public static func shortName(_ name: String?) -> String? {
        guard let name else { return nil }
        let parts = name.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        guard var city = parts.last else { return nil }
        if let range = city.range(of: #"^\d{4,5}\s+"#, options: .regularExpression) {
            city.removeSubrange(range)
        }
        return city.isEmpty ? nil : city
    }
}

/// Ein Punkt aus `GET /api/tracking/movement`.
public struct MovementPoint: Codable, Equatable, Sendable {
    public var device: String?
    public var time: Date
    public var latitude: Double
    public var longitude: Double
    public var speedMps: Double?
    public var kind: String

    public init(time: Date, latitude: Double, longitude: Double, speedMps: Double? = nil, kind: String = "location") {
        self.time = time
        self.latitude = latitude
        self.longitude = longitude
        self.speedMps = speedMps
        self.kind = kind
        device = nil
    }
}

public struct Movement: Codable, Sendable {
    public var points: [MovementPoint]
}

/// Antwortformat der r-worktime-API.
public struct Envelope<T: Decodable>: Decodable {
    public var success: Bool
    public var data: T?
    public var error: String?
}

public enum APIDates {
    /// Server schickt ISO 8601 mit und ohne Millisekunden.
    public static let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        let plain = ISO8601DateFormatter()
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        decoder.dateDecodingStrategy = .custom { decoder in
            let text = try decoder.singleValueContainer().decode(String.self)
            if let date = fractional.date(from: text) ?? plain.date(from: text) { return date }
            throw DecodingError.dataCorrupted(.init(
                codingPath: decoder.codingPath, debugDescription: "Kein ISO-8601-Datum: \(text)"
            ))
        }
        return decoder
    }()
}
