import SwiftUI
import TravelCore

/// Ein Monat: Kilometer je Verkehrsmittel, alle Reisen, Karte.
struct MonthView: View {
    @State private var month = Calendar.current.dateInterval(of: .month, for: Date())!.start
    @State private var trips: [Trip] = []
    @State private var error: String?

    private var totals: TripTotals { TripTotals(trips) }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Text("\(Int(totals.km.rounded())) km unterwegs · \(totals.count) Reisen")
                        .font(.subheadline).foregroundStyle(.secondary)
                    if let error { Text(error).foregroundStyle(.red) }
                }
                Section("Kilometer nach Verkehrsmittel") {
                    let maxKm = max(totals.kmByMode.values.max() ?? 0, 1)
                    ForEach(TripMode.allCases, id: \.self) { mode in
                        let km = totals.kmByMode[mode] ?? 0
                        if km > 0 {
                            VStack(alignment: .leading, spacing: 6) {
                                HStack {
                                    Text(mode.label)
                                    Spacer()
                                    Text("\(Int(km.rounded())) km").fontWeight(.semibold)
                                }
                                ProgressView(value: km, total: maxKm).tint(mode.color)
                            }
                            .accessibilityElement(children: .combine)
                        }
                    }
                }
                if !trips.isEmpty {
                    Section {
                        TripMap(trips: trips, points: [])
                            .frame(height: 200)
                            .clipShape(RoundedRectangle(cornerRadius: 16))
                            .listRowInsets(EdgeInsets())
                    }
                }
                Section("Reisen") {
                    ForEach(trips.reversed()) { trip in
                        NavigationLink {
                            TripDetailView(trip: trip, points: []) { updated in replace(updated) }
                        } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(trip.route).font(.headline)
                                Text("\(trip.start.formatted(.dateTime.weekday(.abbreviated).day().month(.twoDigits))) · \(trip.mode.label) · \(String(format: "%d:%02d h", trip.minutes / 60, trip.minutes % 60))")
                                    .font(.subheadline).foregroundStyle(.secondary)
                                StatusLabel(trip: trip)
                            }
                        }
                    }
                }
            }
            .navigationTitle(month.formatted(.dateTime.month(.wide).year()))
            .toolbar {
                ToolbarItemGroup(placement: .topBarTrailing) {
                    Button { shift(-1) } label: { Image(systemName: "chevron.left") }
                        .accessibilityLabel("Vorheriger Monat")
                    Button { shift(1) } label: { Image(systemName: "chevron.right") }
                        .accessibilityLabel("Nächster Monat")
                        .disabled(Calendar.current.isDate(month, equalTo: Date(), toGranularity: .month))
                }
            }
            .refreshable { await load() }
            .task(id: month) { await load() }
        }
    }

    private func shift(_ months: Int) {
        month = Calendar.current.date(byAdding: .month, value: months, to: month) ?? month
    }

    private func replace(_ trip: Trip) {
        if let index = trips.firstIndex(where: { $0.id == trip.id }) { trips[index] = trip }
    }

    private func load() async {
        let end = Calendar.current.date(byAdding: DateComponents(month: 1, day: -1), to: month) ?? month
        do {
            trips = try await TravelAPI.trips(from: month, to: end)
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }
}
