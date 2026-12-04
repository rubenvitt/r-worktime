import Foundation
import SQLite3

/// App-Nutzung anderer Geräte (iPhone, iPad, Watch), die macOS über „Geräteübergreifend teilen“
/// in Biome ablegt: `~/Library/Biome/streams/restricted/App.InFocus/remote/<Gerät>/`.
/// Braucht Festplattenvollzugriff. Das Format ist undokumentiert und an echten Dateien ermittelt.
enum ScreenTime {
    static let biome = ProcessInfo.processInfo.environment["RWT_BIOME_ROOT"].map(URL.init(fileURLWithPath:))
        ?? FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Biome")
    static var remoteDir: URL { biome.appendingPathComponent("streams/restricted/App.InFocus/remote") }
    static var syncDB: URL { biome.appendingPathComponent("sync/sync.db") }

    /// Systemoberflächen, die keine App-Nutzung sind
    static let ignoredBundles: [String] = ["com.apple.SleepLockScreen", "com.apple.carousel."]

    struct Event: Equatable {
        let bundleId: String
        let starting: Bool
        let time: Date
    }

    // MARK: SEGB v2

    /// Datei: 32 Byte Kopf („SEGB“, Anzahl, …), dann Einträge ab Offset 32, je auf 4 Byte ausgerichtet,
    /// mit 8 Byte Präfix (CRC, ?) und Protobuf. Am Dateiende eine Tabelle mit 16 Byte je Eintrag
    /// (Ende relativ zu Offset 32, Status, Zeit), rückwärts gespeichert. Status 1 = gültig, 3 = gelöscht,
    /// 4 = reserviert (ohne Daten).
    static func events(segb data: Data) throws -> [Event] {
        let bytes = [UInt8](data)
        guard bytes.count >= 32, bytes[0..<4] == [0x53, 0x45, 0x47, 0x42] else { throw AgentError("kein SEGB v2") }
        let count = Int(readInt32(bytes, 4))
        guard count >= 0, count * 16 + 32 <= bytes.count else { throw AgentError("SEGB-Tabelle passt nicht") }
        let table = bytes.count - count * 16
        var events: [Event] = []
        var start = 32
        for index in 0..<count {
            let entry = bytes.count - (index + 1) * 16
            let end = 32 + Int(readInt32(bytes, entry))
            let state = readInt32(bytes, entry + 4)
            guard end <= table else { throw AgentError("SEGB-Eintrag \(index) außerhalb") }
            // Status 4 mit Ende 0 reserviert nur einen Platz und belegt keine Daten
            guard end >= start + 8 else { continue }
            if state == 1, let event = parseInFocus(Array(bytes[(start + 8)..<end])) {
                events.append(event)
            }
            start = (end + 3) & ~3
        }
        return events
    }

    private static func readInt32(_ bytes: [UInt8], _ offset: Int) -> Int32 {
        Int32(bitPattern: UInt32(bytes[offset]) | UInt32(bytes[offset + 1]) << 8
            | UInt32(bytes[offset + 2]) << 16 | UInt32(bytes[offset + 3]) << 24)
    }

    /// Protobuf eines App.InFocus-Eintrags: 2 Art (1 = App, 3 = Systemoberfläche), 3 Start (1) oder Ende (0),
    /// 4 Zeit (Double, seit 2001), 6 Bundle-ID. Andere Felder werden übersprungen.
    static func parseInFocus(_ bytes: [UInt8]) -> Event? {
        var i = 0
        func varint() -> UInt64? {
            var result: UInt64 = 0
            var shift: UInt64 = 0
            while i < bytes.count, shift < 64 {
                let byte = bytes[i]
                i += 1
                result |= UInt64(byte & 0x7F) << shift
                if byte < 0x80 { return result }
                shift += 7
            }
            return nil
        }
        var kind: UInt64?, starting: UInt64?, time: Double?, bundle: String?
        while i < bytes.count {
            guard let key = varint() else { return nil }
            switch (key >> 3, key & 7) {
            case (_, 0):
                guard let value = varint() else { return nil }
                if key >> 3 == 2 { kind = value }
                if key >> 3 == 3 { starting = value }
            case (let field, 1):
                guard i + 8 <= bytes.count else { return nil }
                let raw = bytes[i..<(i + 8)].reversed().reduce(UInt64(0)) { $0 << 8 | UInt64($1) }
                if field == 4 { time = Double(bitPattern: raw) }
                i += 8
            case (let field, 2):
                guard let length = varint(), length <= UInt64(bytes.count - i) else { return nil }
                if field == 6 { bundle = String(decoding: bytes[i..<(i + Int(length))], as: UTF8.self) }
                i += Int(length)
            case (_, 5):
                i += 4
            default:
                return nil
            }
        }
        guard kind == 1, let starting, let time, let bundle, !bundle.isEmpty,
              !ignoredBundles.contains(where: { bundle.hasPrefix($0) }) else { return nil }
        return Event(bundleId: bundle, starting: starting == 1, time: Date(timeIntervalSinceReferenceDate: time))
    }

    /// Start und Ende je App paaren. Ein Start ohne Ende zählt erst, wenn das Ende synchronisiert ist.
    /// `resumeFrom` ist der nächste Startpunkt: der älteste noch offene Start (sonst ginge eine App verloren,
    /// die vor einer anderen begann und nach ihr endete), ohne offene Starts das letzte Ende.
    static func activities(device: String, events: [Event], after: Date) -> (activities: [Activity], resumeFrom: Date) {
        var open: [String: Date] = [:]
        var result: [Activity] = []
        let sorted = events.sorted(by: { $0.time < $1.time })
        for event in sorted {
            if event.starting {
                open[event.bundleId] = event.time
            } else if let start = open.removeValue(forKey: event.bundleId) {
                let span = event.time.timeIntervalSince(start)
                guard start >= after, span >= 1, span <= 86_400 else { continue }
                result.append(Activity(device: device, start: start, end: event.time,
                                       bundleId: event.bundleId, appName: event.bundleId, title: nil, path: nil))
            }
        }
        // Starts, deren Ende nach einem Tag noch fehlt, kommen nicht mehr (Akku leer, Neustart)
        let latest = sorted.last?.time ?? after
        let stillOpen = open.values.filter { $0 >= after && latest.timeIntervalSince($0) < 86_400 }
        let resumeFrom = stillOpen.min() ?? result.map(\.end).max() ?? after
        return (result, max(resumeFrom, after))
    }

    // MARK: Geräte

    /// Gerätenamen für die API: „ios:<ID>“ für iPhone und iPad, sonst „device:<ID>“ (z. B. die Watch,
    /// die nicht als eigener Partner in sync.db steht).
    static func deviceNames() -> [String: String] {
        var db: OpaquePointer?
        defer { sqlite3_close(db) }
        guard sqlite3_open_v2("file:\(syncDB.path)?mode=ro", &db, SQLITE_OPEN_READONLY | SQLITE_OPEN_URI, nil) == SQLITE_OK
        else { return [:] }
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(db, "SELECT device_identifier, platform FROM DevicePeer", -1, &statement, nil) == SQLITE_OK
        else { return [:] }
        defer { sqlite3_finalize(statement) }
        var names: [String: String] = [:]
        while sqlite3_step(statement) == SQLITE_ROW {
            guard let id = sqlite3_column_text(statement, 0).map({ String(cString: $0) }) else { continue }
            // platform 2 = iOS/iPadOS, 3 = macOS (an Beispieldaten beobachtet)
            names[id] = sqlite3_column_int(statement, 1) == 2 ? "ios:\(id)" : "device:\(id)"
        }
        return names
    }

    /// Neue App-Nutzung je Gerät seit dem Stand in `importedUntil`. Liest nur Dateien, die sich seitdem geändert haben.
    /// Bereits gesendete Abschnitte können wiederkommen; der Server verwirft Duplikate (Gerät + Start).
    static func remoteActivities(importedUntil: [String: Date], defaultSince: Date) throws
        -> [String: (activities: [Activity], resumeFrom: Date)] {
        let fm = FileManager.default
        let devices = try fm.contentsOfDirectory(at: remoteDir, includingPropertiesForKeys: nil)
            .filter { $0.hasDirectoryPath }
        let names = deviceNames()
        var result: [String: (activities: [Activity], resumeFrom: Date)] = [:]
        for dir in devices {
            let id = dir.lastPathComponent
            let since = importedUntil[id] ?? defaultSince
            let files = (try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
            var events: [Event] = []
            for file in files where Int(file.lastPathComponent) != nil {
                let modified = (try? file.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
                guard (modified ?? .distantFuture) > since else { continue }
                do {
                    events += try ScreenTime.events(segb: Data(contentsOf: file))
                } catch {
                    log("Biome \(id)/\(file.lastPathComponent): \(error)")
                }
            }
            guard !events.isEmpty else { continue }
            result[id] = ScreenTime.activities(device: names[id] ?? "device:\(id)", events: events, after: since)
        }
        return result
    }

    /// Nur Zahlen, keine Inhalte: Was liegt in Biome für die letzten 30 Tage?
    static func probe() -> [String: Any] {
        do {
            let monthAgo = Date().addingTimeInterval(-30 * 86_400)
            let byDevice = try remoteActivities(importedUntil: [:], defaultSince: monthAgo)
            return ["readable": true, "devices": byDevice.filter { !$0.value.activities.isEmpty }.mapValues { entry -> [String: Any] in
                let activities = entry.activities
                return [
                    "device": activities[0].device,
                    "activities": activities.count,
                    "minutes": Int(activities.reduce(0) { $0 + $1.end.timeIntervalSince($1.start) } / 60),
                    "newest": ISO8601DateFormatter().string(from: activities.map(\.end).max()!),
                ]
            }]
        } catch {
            return ["readable": false, "error": "\(error)"]
        }
    }
}
