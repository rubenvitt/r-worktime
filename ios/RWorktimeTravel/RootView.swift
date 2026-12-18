import SwiftUI

struct RootView: View {
    @Bindable var recorder: Recorder

    var body: some View {
        TabView {
            DayView()
                .tabItem { Label("Heute", systemImage: "map") }
            MonthView()
                .tabItem { Label("Monat", systemImage: "calendar") }
            RecordingView(recorder: recorder)
                .tabItem { Label("Aufzeichnung", systemImage: "location") }
        }
    }
}
