import Foundation
import Security

enum Paths {
    static let support = FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent("Library/Application Support/r-worktime-agent")
    static let logs = FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent("Library/Logs/r-worktime-agent")
    static let config = support.appendingPathComponent("config.json")
    static let queue = support.appendingPathComponent("queue.json")
    static let state = support.appendingPathComponent("state.json")
    static let doctor = logs.appendingPathComponent("doctor.json")

    static func ensure() throws {
        for dir in [support, logs] {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        }
    }
}

struct Config: Codable {
    /// z. B. https://worktime.example.org
    var server: String
    /// Fenstertitel und URLs mitschicken (für Regeln wie „Ticket aus dem Fenstertitel“)
    var sendTitles: Bool = true
    /// Bildschirmzeit anderer Geräte aus Biome übernehmen (braucht Festplattenvollzugriff)
    var importScreenTime: Bool = true
    /// Ordner des Session-Journals (Claude Code), z. B. ~/notes/_System/journal; leer = aus
    var journalDir: String?

    var journalURL: URL? {
        guard let dir = journalDir?.trimmingCharacters(in: .whitespaces), !dir.isEmpty else { return nil }
        return URL(fileURLWithPath: (dir as NSString).expandingTildeInPath, isDirectory: true)
    }

    static func load() throws -> Config {
        try JSONDecoder().decode(Config.self, from: Data(contentsOf: Paths.config))
    }

    func save() throws {
        try Paths.ensure()
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        try encoder.encode(self).write(to: Paths.config, options: .atomic)
    }
}

/// Der API-Token liegt im Schlüsselbund, nie in einer Datei.
enum TokenStore {
    private static let base: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "dev.rubeen.r-worktime-agent",
        kSecAttrAccount as String: "api-token",
    ]

    static func save(_ token: String) throws {
        SecItemDelete(base as CFDictionary)
        var item = base
        item[kSecValueData as String] = Data(token.utf8)
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecSuccess else {
            throw AgentError("Schlüsselbund: Speichern fehlgeschlagen (\(status))")
        }
    }

    static func load() -> String? {
        var query = base
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }
}

struct AgentError: Error, CustomStringConvertible {
    let description: String
    init(_ description: String) { self.description = description }
}

func log(_ message: String) {
    let stamp = ISO8601DateFormatter().string(from: Date())
    print("\(stamp) \(message)")
    fflush(stdout)
}

/// ISO 8601 mit Offset, wie die API sie erwartet.
let isoEncoder: JSONEncoder = {
    let encoder = JSONEncoder()
    encoder.dateEncodingStrategy = .iso8601
    return encoder
}()

let isoDecoder: JSONDecoder = {
    let decoder = JSONDecoder()
    decoder.dateDecodingStrategy = .iso8601
    return decoder
}()
