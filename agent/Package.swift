// swift-tools-version:5.10
import PackageDescription

let package = Package(
    name: "r-worktime-agent",
    platforms: [.macOS(.v13)],
    targets: [
        .executableTarget(
            name: "r-worktime-agent",
            path: "Sources/RWorktimeAgent",
            linkerSettings: [.linkedLibrary("sqlite3")]
        ),
    ]
)
