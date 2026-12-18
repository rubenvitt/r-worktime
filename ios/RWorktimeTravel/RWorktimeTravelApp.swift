import SwiftUI

@main
struct RWorktimeTravelApp: App {
    @Environment(\.scenePhase) private var scenePhase

    init() {
        // Weckt iOS die App für einen Standort, muss die Aufzeichnung sofort wieder laufen
        Recorder.shared.resume()
    }

    var body: some Scene {
        WindowGroup {
            ContentView(recorder: .shared)
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Recorder.shared.uploadNow() }
        }
    }
}
