import SwiftUI
import TravelCore

/// Eine Reise: Route mit Halten, Abschnitte, gebuchter Eintrag, Korrektur per Tipp.
struct TripDetailView: View {
    @State var trip: Trip
    @State var points: [MovementPoint]
    var onChange: (Trip) -> Void

    private var route: [MovementPoint] { routePoints(points, from: trip.start, to: trip.end) }
    private var found: [Stop] { stops(in: route) }

    var body: some View {
        List {
            Section {
                Text(summary).font(.subheadline).foregroundStyle(.secondary)
                TripMap(trips: [trip], points: points, stops: found)
                    .frame(height: 280)
                    .clipShape(RoundedRectangle(cornerRadius: 16))
                    .listRowInsets(EdgeInsets())
            }
            if !found.isEmpty {
                Section("Abschnitte") {
                    ForEach(Array(legs.enumerated()), id: \.offset) { _, leg in
                        LabeledContent(leg.label, value: leg.value)
                    }
                }
            }
            Section("In r-worktime") {
                if let booking = trip.booking {
                    LabeledContent(booking.projectPath, value: Self.range(booking.start, booking.end))
                } else {
                    StatusLabel(trip: trip)
                }
                TripCorrection(trip: trip) { updated in
                    trip = updated
                    onChange(updated)
                }
            }
        }
        .navigationTitle(trip.route)
        .navigationBarTitleDisplayMode(.inline)
        .task {
            // Aus der Monatsansicht kommen keine Punkte mit: Route selbst laden
            guard route.count < 2 else { return }
            if let loaded = try? await TravelAPI.movement(from: trip.start, to: trip.end) {
                points = loaded
            }
        }
    }

    private var summary: String {
        var parts = [trip.mode.label, Self.range(trip.start, trip.end)]
        if let km = trip.distanceKm {
            parts.append("\(Int(km.rounded())) km")
            if trip.minutes > 0 { parts.append("Ø \(Int((km / Double(trip.minutes) * 60).rounded())) km/h") }
        }
        return parts.joined(separator: " · ")
    }

    /// Fahrt – Halt – Fahrt …
    private var legs: [(label: String, value: String)] {
        var result: [(label: String, value: String)] = []
        var cursor = trip.start
        for stop in found {
            result.append((trip.mode.label, Self.range(cursor, stop.start)))
            result.append(("Halt", "\(Self.range(stop.start, stop.end)) · \(stop.minutes) min"))
            cursor = stop.end
        }
        result.append((trip.mode.label, Self.range(cursor, trip.end)))
        return result
    }

    static func range(_ start: Date, _ end: Date) -> String {
        "\(start.formatted(date: .omitted, time: .shortened))–\(end.formatted(date: .omitted, time: .shortened))"
    }
}
