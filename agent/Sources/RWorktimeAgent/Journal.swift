import Foundation

/// Session-Journal von Claude Code: Tagesdateien `<sphäre>/JJJJ-MM-TT.md` unter einem Ordner.
/// Geänderte Dateien gehen ganz an den Server, der sie zerlegt und je Tag ersetzt.
enum Journal {
    /// Tagesdateien, die in den letzten `days` Tagen geändert und seither nicht gesendet wurden.
    static func changedFiles(in dir: URL, sent: [String: Double], days: Double = 14,
                             now: Date = Date()) -> [(url: URL, modified: Double)] {
        let keys: [URLResourceKey] = [.contentModificationDateKey, .isRegularFileKey]
        guard let walker = FileManager.default.enumerator(at: dir, includingPropertiesForKeys: keys) else {
            return []
        }
        let cutoff = now.addingTimeInterval(-days * 86_400)
        var files: [(URL, Double)] = []
        for case let url as URL in walker {
            guard url.lastPathComponent.range(of: #"^\d{4}-\d{2}-\d{2}\.md$"#, options: .regularExpression) != nil,
                  let values = try? url.resourceValues(forKeys: Set(keys)),
                  values.isRegularFile == true,
                  let modified = values.contentModificationDate,
                  modified > cutoff,
                  sent[url.path].map({ modified.timeIntervalSince1970 > $0 }) ?? true else { continue }
            files.append((url, modified.timeIntervalSince1970))
        }
        return files.sorted { $0.0.path < $1.0.path }
    }

    /// Größer nimmt der Server nicht an (200.000 Zeichen je Datei)
    static let maxCharacters = 190_000

    /// Schickt bis zu 20 geänderte Dateien; `done` bekommt die erledigten mit Änderungszeit.
    static func upload(_ files: [(url: URL, modified: Double)], config: Config,
                       done: @escaping ([String: Double]) -> Void) {
        guard !files.isEmpty, let token = TokenStore.load(),
              let url = URL(string: config.server)?.appendingPathComponent("api/tracking/journal") else { return }
        // Nicht lesbare Dateien bleiben offen; zu große gelten als erledigt, sonst blockieren sie jeden Lauf
        var batch: [(url: URL, modified: Double, content: String)] = []
        var skipped: [String: Double] = [:]
        for file in files where batch.count < 20 {
            guard let content = try? String(contentsOf: file.url, encoding: .utf8) else { continue }
            if content.count > maxCharacters {
                log("Journal-Datei zu groß, übersprungen: \(file.url.lastPathComponent)")
                skipped[file.url.path] = file.modified
            } else {
                batch.append((file.url, file.modified, content))
            }
        }
        guard !batch.isEmpty else {
            if !skipped.isEmpty { done(skipped) }
            return
        }
        let contents = batch.map(\.content)
        var request = URLRequest(url: url, timeoutInterval: 30)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.httpBody = try? JSONEncoder().encode(["files": contents])
        URLSession.shared.dataTask(with: request) { _, response, error in
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            DispatchQueue.main.async {
                guard (200..<300).contains(status) else {
                    log("Journal nicht gesendet (HTTP \(status)) \(error.map { "\($0)" } ?? "")")
                    return
                }
                log("\(batch.count) Journal-Dateien gesendet")
                let sent = Dictionary(batch.map { ($0.url.path, $0.modified) }, uniquingKeysWith: { $1 })
                done(sent.merging(skipped) { $1 })
            }
        }.resume()
    }
}
