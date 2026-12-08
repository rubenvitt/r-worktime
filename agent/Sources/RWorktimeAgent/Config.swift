import Foundation

enum Paths {
    static let support = FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent("Library/Application Support/r-worktime-agent")
    static let logs = FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent("Library/Logs/r-worktime-agent")
    static let config = support.appendingPathComponent("config.json")
    static let queue = support.appendingPathComponent("queue.json")
    static let state = support.appendingPathComponent("state.json")
    static let gitQueue = support.appendingPathComponent("git-queue.json")
    static let gitState = support.appendingPathComponent("git-state.json")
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
    /// Git-Aktivität lokaler Repos sammeln; fehlt der Abschnitt oder `roots`, ist das aus
    var git: GitConfig?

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

// In einer Erweiterung, damit der elementweise Initialisierer erhalten bleibt
extension Config {
    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        server = try values.decode(String.self, forKey: .server)
        sendTitles = try values.decodeIfPresent(Bool.self, forKey: .sendTitles) ?? true
        importScreenTime = try values.decodeIfPresent(Bool.self, forKey: .importScreenTime) ?? true
        do {
            git = try values.decodeIfPresent(GitConfig.self, forKey: .git)
        } catch {
            // Ein Tippfehler im von Hand gepflegten Abschnitt darf die Aufzeichnung nicht anhalten
            log("config.json: Abschnitt git ungültig, Git-Aktivität aus (\(error))")
            git = nil
        }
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
