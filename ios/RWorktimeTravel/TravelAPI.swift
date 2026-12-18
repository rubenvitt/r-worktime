import Foundation
import TravelCore

/// Liest Fahrten und Punkte aus r-worktime und schickt Korrekturen zurück.
/// Gleicher API-Token wie der Upload.
enum TravelAPI {
    struct Failure: LocalizedError {
        var message: String
        var errorDescription: String? { message }
    }

    private static let dayFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "Europe/Berlin")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }()

    static func dayKey(_ date: Date) -> String { dayFormatter.string(from: date) }

    private static func request(_ path: String, query: [URLQueryItem] = [], method: String = "GET", body: Data? = nil) throws -> URLRequest {
        var base = Settings.server
        while base.hasSuffix("/") { base.removeLast() }
        guard var components = URLComponents(string: base + path), let token = TokenStore.load() else {
            throw Failure(message: "Server oder Token fehlt (Aufzeichnung → Einstellungen)")
        }
        if !query.isEmpty { components.queryItems = query }
        guard let url = components.url else { throw Failure(message: "Ungültige Server-Adresse") }
        var request = URLRequest(url: url, timeoutInterval: 30)
        request.httpMethod = method
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let body {
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        return request
    }

    private static func load<T: Decodable>(_ request: URLRequest, as _: T.Type) async throws -> T {
        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        let envelope = try? APIDates.decoder.decode(Envelope<T>.self, from: data)
        guard (200..<300).contains(status), let value = envelope?.data else {
            throw Failure(message: envelope?.error ?? "Anfrage fehlgeschlagen (HTTP \(status))")
        }
        return value
    }

    static func trips(from: Date, to: Date) async throws -> [Trip] {
        try await load(
            request("/api/tracking/trips", query: [
                URLQueryItem(name: "from", value: dayKey(from)),
                URLQueryItem(name: "to", value: dayKey(to)),
            ]),
            as: [Trip].self
        )
    }

    static func movement(from: Date, to: Date) async throws -> [MovementPoint] {
        try await load(
            request("/api/tracking/movement", query: [
                URLQueryItem(name: "from", value: dayKey(from)),
                URLQueryItem(name: "to", value: dayKey(to)),
            ]),
            as: Movement.self
        ).points
    }

    static func update(_ trip: Trip, mode: TripMode? = nil, purpose: TripPurpose? = nil) async throws -> Trip {
        var patch: [String: String] = [:]
        if let mode { patch["mode"] = mode.rawValue }
        if let purpose { patch["purpose"] = purpose.rawValue }
        return try await load(
            request("/api/tracking/trips/\(trip.id)", method: "PATCH", body: JSONEncoder().encode(patch)),
            as: Trip.self
        )
    }
}
