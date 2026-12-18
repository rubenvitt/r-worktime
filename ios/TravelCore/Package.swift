// swift-tools-version:5.10
import PackageDescription

// Plattformunabhängige Logik der Reise-App: Datenformat, Warteschlange, wann das
// genaue GPS läuft. Ohne CoreLocation, damit `swift test` überall läuft.
let package = Package(
    name: "TravelCore",
    platforms: [.iOS(.v17), .macOS(.v13)],
    products: [.library(name: "TravelCore", targets: ["TravelCore"])],
    targets: [
        .target(name: "TravelCore"),
        .testTarget(name: "TravelCoreTests", dependencies: ["TravelCore"]),
    ]
)
