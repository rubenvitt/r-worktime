import Foundation
import SQLite3

/// iPhone-Bildschirmzeit, die macOS über „Geräteübergreifend teilen“ lokal ablegt.
/// Liest knowledgeC.db (Festplattenvollzugriff nötig). Neuere Systeme legen die Daten
/// teils nur noch in Biome ab; `doctor` zeigt, welche Quelle hier Daten hat.
enum ScreenTime {
    static let knowledgeDB = FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent("Library/Application Support/Knowledge/knowledgeC.db")
    static let biomeInFocus = FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent("Library/Biome/streams/restricted/App.InFocus")

    struct Row {
        let deviceId: String
        let model: String?
        let bundleId: String
        let start: Date
        let end: Date
        let created: Date
    }

    /// App-Nutzung fremder Geräte, die nach `since` in die Datenbank kam.
    static func remoteUsage(since: Date) throws -> [Row] {
        var db: OpaquePointer?
        let uri = "file:\(knowledgeDB.path)?mode=ro"
        guard sqlite3_open_v2(uri, &db, SQLITE_OPEN_READONLY | SQLITE_OPEN_URI, nil) == SQLITE_OK else {
            let message = db.map { String(cString: sqlite3_errmsg($0)) } ?? "unbekannt"
            sqlite3_close(db)
            throw AgentError("knowledgeC.db nicht lesbar: \(message)")
        }
        defer { sqlite3_close(db) }

        let sql = """
            SELECT s.ZDEVICEID, p.ZMODEL, o.ZVALUESTRING, o.ZSTARTDATE, o.ZENDDATE, o.ZCREATIONDATE
            FROM ZOBJECT o
            JOIN ZSOURCE s ON o.ZSOURCE = s.Z_PK
            LEFT JOIN ZSYNCPEER p ON p.ZDEVICEID = s.ZDEVICEID
            WHERE o.ZSTREAMNAME = '/app/usage' AND s.ZDEVICEID IS NOT NULL
              AND o.ZVALUESTRING IS NOT NULL AND o.ZCREATIONDATE > ?
            ORDER BY o.ZCREATIONDATE
            """
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &statement, nil) == SQLITE_OK else {
            throw AgentError("knowledgeC.db: Abfrage passt nicht zum Schema: \(String(cString: sqlite3_errmsg(db)))")
        }
        defer { sqlite3_finalize(statement) }
        sqlite3_bind_double(statement, 1, since.timeIntervalSinceReferenceDate)

        func text(_ column: Int32) -> String? {
            sqlite3_column_text(statement, column).map { String(cString: $0) }
        }
        func date(_ column: Int32) -> Date {
            Date(timeIntervalSinceReferenceDate: sqlite3_column_double(statement, column))
        }

        var rows: [Row] = []
        while sqlite3_step(statement) == SQLITE_ROW {
            guard let device = text(0), let bundle = text(2) else { continue }
            rows.append(Row(deviceId: device, model: text(1), bundleId: bundle,
                            start: date(3), end: date(4), created: date(5)))
        }
        return rows
    }

    static func activities(from rows: [Row]) -> [Activity] {
        rows.compactMap { row in
            let span = row.end.timeIntervalSince(row.start)
            guard span >= 1, span <= 86_400 else { return nil }
            return Activity(device: "\(devicePrefix(model: row.model)):\(row.deviceId)", start: row.start, end: row.end,
                            bundleId: row.bundleId, appName: row.bundleId, title: nil, path: nil)
        }
    }

    /// Geräteart aus dem Modell (iPhone14,3 → iphone); andere synchronisierte Geräte nicht als iPhone ausgeben.
    static func devicePrefix(model: String?) -> String {
        let model = model?.lowercased() ?? ""
        for prefix in ["iphone", "ipad", "mac"] where model.hasPrefix(prefix) { return prefix }
        return "device"
    }

    /// Nur Zahlen, keine Inhalte: Welche Quelle hat iPhone-Daten?
    static func probe() -> [String: Any] {
        var report: [String: Any] = [:]
        do {
            let rows = try remoteUsage(since: Date().addingTimeInterval(-30 * 86_400))
            var devices: [String: [String: Any]] = [:]
            for row in rows {
                var entry = devices[row.deviceId] ?? ["model": row.model ?? "?", "rows": 0]
                entry["rows"] = (entry["rows"] as? Int ?? 0) + 1
                entry["newest"] = ISO8601DateFormatter().string(from: row.start)
                devices[row.deviceId] = entry
            }
            report["knowledgeC"] = ["readable": true, "remoteDevicesLast30Days": devices]
        } catch {
            report["knowledgeC"] = ["readable": false, "error": "\(error)"]
        }

        var biome: [String: Any] = [:]
        for sub in ["local", "remote"] {
            let dir = biomeInFocus.appendingPathComponent(sub)
            var failed = false
            guard let files = FileManager.default.enumerator(
                at: dir, includingPropertiesForKeys: [.contentModificationDateKey],
                errorHandler: { _, _ in failed = true; return false }
            ) else {
                biome[sub] = "nicht lesbar"
                continue
            }
            var count = 0
            var newest = Date.distantPast
            for case let file as URL in files {
                count += 1
                let modified = (try? file.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
                newest = max(newest, modified ?? .distantPast)
            }
            biome[sub] = failed && count == 0
                ? "nicht lesbar"
                : ["files": count, "newest": count > 0 ? ISO8601DateFormatter().string(from: newest) : "-"]
        }
        report["biomeAppInFocus"] = biome
        return report
    }
}
