import SwiftUI
import TravelCore

/// Ein Tag: Karte mit allen Strecken, darunter die Fahrten.
struct DayView: View {
    @State private var day = Calendar.current.startOfDay(for: Date())
    @State private var trips: [Trip] = []
    @State private var points: [MovementPoint] = []
    @State private var error: String?
    @State private var loading = false

    private var totals: TripTotals { TripTotals(trips) }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(day.formatted(.dateTime.weekday(.wide).day().month(.wide)))
                            .font(.subheadline).foregroundStyle(.secondary)
                        Text("\(totals.durationText) unterwegs · \(Int(totals.km.rounded())) km")
                            .font(.subheadline).foregroundStyle(.secondary)
                    }
                    if !trips.isEmpty {
                        TripMap(trips: trips, points: points)
                            .frame(height: 220)
                            .clipShape(RoundedRectangle(cornerRadius: 16))
                            .listRowInsets(EdgeInsets())
                    }
                }
                Section {
                    if let error {
                        Text(error).foregroundStyle(.red)
                    } else if trips.isEmpty, !loading {
                        Text("Keine Reisen an diesem Tag").foregroundStyle(.secondary)
                    }
                    ForEach(trips) { trip in
                        NavigationLink {
                            TripDetailView(trip: trip, points: points) { updated in replace(updated) }
                        } label: {
                            TripRow(trip: trip)
                        }
                    }
                }
            }
            .navigationTitle(Calendar.current.isDateInToday(day) ? "Reisen heute" : "Reisen")
            .toolbar {
                ToolbarItemGroup(placement: .topBarTrailing) {
                    Button { shift(-1) } label: { Image(systemName: "chevron.left") }
                        .accessibilityLabel("Vorheriger Tag")
                    Button { shift(1) } label: { Image(systemName: "chevron.right") }
                        .accessibilityLabel("Nächster Tag")
                        .disabled(Calendar.current.isDateInToday(day))
                }
            }
            .refreshable { await load() }
            .task(id: day) { await load() }
        }
    }

    private func shift(_ days: Int) {
        day = Calendar.current.date(byAdding: .day, value: days, to: day) ?? day
    }

    private func replace(_ trip: Trip) {
        if let index = trips.firstIndex(where: { $0.id == trip.id }) { trips[index] = trip }
    }

    private func load() async {
        loading = true
        defer { loading = false }
        do {
            async let loadedTrips = TravelAPI.trips(from: day, to: day)
            async let loadedPoints = TravelAPI.movement(from: day, to: day)
            trips = try await loadedTrips
            points = (try? await loadedPoints) ?? []
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }
}

struct TripRow: View {
    var trip: Trip

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: trip.mode.symbol)
                .foregroundStyle(trip.mode.color)
                .frame(width: 36, height: 36)
                .background(trip.mode.color.opacity(0.12), in: RoundedRectangle(cornerRadius: 10))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text("\(trip.mode.label) · \(trip.route)").font(.headline).lineLimit(2)
                    Spacer()
                    Text(trip.start.formatted(date: .omitted, time: .shortened))
                        .font(.subheadline).foregroundStyle(.secondary)
                }
                Text(detail).font(.subheadline).foregroundStyle(.secondary)
                StatusLabel(trip: trip)
            }
        }
        .padding(.vertical, 4)
    }

    private var detail: String {
        var parts = [String(format: "%d:%02d h", trip.minutes / 60, trip.minutes % 60)]
        if let km = trip.distanceKm { parts.append("\(Int(km.rounded())) km") }
        parts.append(trip.source == "skoda" ? "von Skoda" : "vom iPhone")
        return parts.joined(separator: " · ")
    }
}

struct StatusLabel: View {
    var trip: Trip

    var body: some View {
        let (text, color) = describe()
        Text(text)
            .font(.caption.weight(.semibold))
            .foregroundStyle(color)
            .padding(.horizontal, 8).padding(.vertical, 3)
            .background(color.opacity(0.12), in: RoundedRectangle(cornerRadius: 8))
    }

    private func describe() -> (String, Color) {
        switch trip.status {
        case "booked":
            let kind = trip.purpose == .work ? "Dienstreise" : "Privat"
            return trip.mode == .unclear ? ("\(kind) gebucht, prüfen", .orange) : ("\(kind) gebucht", .green)
        case "overlap": return ("schon anders erfasst", .secondary)
        case "short": return ("zu kurz", .secondary)
        case "ignored": return ("ignoriert", .secondary)
        default: return (trip.status, .secondary)
        }
    }
}
