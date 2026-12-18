import MapKit
import SwiftUI
import TravelCore

extension TripMode {
    var color: Color {
        switch self {
        case .car: Color(red: 0.11, green: 0.31, blue: 0.85)
        case .train: Color(red: 0.06, green: 0.46, blue: 0.43)
        case .flight: Color(red: 0.71, green: 0.33, blue: 0.04)
        case .unclear: Color(red: 0.6, green: 0.36, blue: 0)
        }
    }

    var symbol: String {
        switch self {
        case .car: "car.fill"
        case .train: "tram.fill"
        case .flight: "airplane"
        case .unclear: "questionmark"
        }
    }
}

/// Linie einer Fahrt: die Punkte des Handys, sonst gerade von Start nach Ziel.
func routeCoordinates(_ trip: Trip, points: [MovementPoint]) -> [CLLocationCoordinate2D] {
    let route = routePoints(points, from: trip.start, to: trip.end)
    if route.count >= 2 {
        return route.map { CLLocationCoordinate2D(latitude: $0.latitude, longitude: $0.longitude) }
    }
    return [trip.startPoint, trip.endPoint].compactMap { point in
        point.map { CLLocationCoordinate2D(latitude: $0.lat, longitude: $0.lon) }
    }
}

/// Karte mit den Strecken mehrerer Fahrten, Start weiß, Ziel schwarz, Halte orange.
struct TripMap: View {
    var trips: [Trip]
    var points: [MovementPoint]
    var stops: [Stop] = []

    var body: some View {
        Map(interactionModes: [.zoom, .pan]) {
            ForEach(trips) { trip in
                let line = routeCoordinates(trip, points: points)
                if line.count >= 2 {
                    MapPolyline(coordinates: line)
                        .stroke(trip.mode.color, style: StrokeStyle(lineWidth: 4, lineCap: .round, dash: trip.mode == .flight ? [6, 6] : []))
                }
                if let start = line.first {
                    Annotation(Trip.shortName(trip.startName) ?? "", coordinate: start) {
                        Circle().fill(.white).overlay(Circle().stroke(.black, lineWidth: 2)).frame(width: 12, height: 12)
                    }
                }
                if let end = line.last {
                    Annotation(Trip.shortName(trip.endName) ?? "", coordinate: end) {
                        Circle().fill(.black).frame(width: 12, height: 12)
                    }
                }
            }
            ForEach(Array(stops.enumerated()), id: \.offset) { _, stop in
                Annotation(
                    "Halt · \(stop.start.formatted(date: .omitted, time: .shortened))",
                    coordinate: CLLocationCoordinate2D(latitude: stop.latitude, longitude: stop.longitude)
                ) {
                    Circle().fill(.white).overlay(Circle().stroke(.orange, lineWidth: 3)).frame(width: 12, height: 12)
                }
            }
        }
        .mapStyle(.standard(pointsOfInterest: .excludingAll))
        // Neu einpassen, wenn andere Fahrten oder Punkte kommen
        .id(trips.map(\.id).joined(separator: ",") + "#\(points.count)")
        .accessibilityLabel("Karte der Strecken")
    }
}

/// Auswahl für Verkehrsmittel und Einordnung; schickt die Änderung sofort an r-worktime.
struct TripCorrection: View {
    var trip: Trip
    var onChange: (Trip) -> Void
    @State private var saving = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Picker("Verkehrsmittel", selection: Binding(
                get: { trip.mode },
                set: { mode in save { try await TravelAPI.update(trip, mode: mode) } }
            )) {
                ForEach(TripMode.allCases, id: \.self) { Text($0.label).tag($0) }
            }
            .pickerStyle(.segmented)
            Picker("Einordnung", selection: Binding(
                get: { trip.purpose },
                set: { purpose in save { try await TravelAPI.update(trip, purpose: purpose) } }
            )) {
                ForEach(TripPurpose.allCases, id: \.self) { Text($0.label).tag($0) }
            }
            .pickerStyle(.segmented)
            if let error {
                Text(error).font(.footnote).foregroundStyle(.red)
            }
        }
        .disabled(saving)
    }

    private func save(_ action: @escaping () async throws -> Trip) {
        saving = true
        error = nil
        Task {
            do {
                onChange(try await action())
            } catch {
                self.error = error.localizedDescription
            }
            saving = false
        }
    }
}
