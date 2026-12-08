import Foundation

/// Ergebnis eines Laufs. Der Stand (`collectedUntil`) wird erst mit `confirm` gespeichert,
/// wenn die Ereignisse sicher in der Warteschlange liegen.
struct GitRun {
    let events: [GitEvent]
    let collectedUntil: [String: Date]
    let repoCount: Int
}

/// Findet Repos unter den konfigurierten Ordnern und liest je Repo das HEAD-Reflog seit dem
/// letzten Lauf. Nicht threadsicher: alle Aufrufe auf derselben Queue.
final class GitCollector {
    static let maxDepth = 4
    /// Erster Lauf eines Repos: so weit zurück, wie der Server aufbewahrt
    static let firstRunDays: TimeInterval = 60
    /// Überlappung gegen Rundungen an der Grenze; doppelte Ereignisse haben dieselbe ID
    static let overlap: TimeInterval = 5

    private let config: GitConfig
    private let stateURL: URL
    private var repos: [GitRepo] = []
    private var scannedAt: Date?
    private var rootStamps: [String: Date] = [:]
    /// Je Repo-Pfad: bis hierhin ist das Reflog übernommen
    private var collectedUntil: [String: Date]

    init(config: GitConfig, stateURL: URL) {
        self.config = config
        self.stateURL = stateURL
        collectedUntil = (try? JSONDecoder().decode([String: Date].self, from: Data(contentsOf: stateURL))) ?? [:]
    }

    func collect(now: Date = Date()) -> GitRun {
        if needsScan(now) {
            repos = Self.discover(roots: config.roots ?? [], exclude: config.exclude ?? [])
            scannedAt = now
            rootStamps = Self.stamps(config.roots ?? [])
        }
        var events: [GitEvent] = []
        var until: [String: Date] = [:]
        let configured = Set((config.authors ?? []).map { $0.lowercased() })
        for repo in repos {
            // Ohne eigene Adresse kein Lesen: fremde Commits werden nie übernommen
            let authors = configured.union(repo.email.map { [$0] } ?? [])
            guard !authors.isEmpty else { continue }
            let known = collectedUntil[repo.path]
            // Scheitert git, bleibt der alte Stand und der nächste Lauf holt nach
            until[repo.path] = known
            let since = known ?? now.addingTimeInterval(-Self.firstRunDays * 86_400)
            let from = ISO8601DateFormatter().string(from: since.addingTimeInterval(-Self.overlap))
            guard let log = Self.git(["log", "-g", "--since=\(from)", "--date=iso-strict",
                                      "--format=\(GitLog.format)", "HEAD"], in: repo.path) else { continue }
            let head = Self.git(["symbolic-ref", "--short", "-q", "HEAD"], in: repo.path)?
                .trimmingCharacters(in: .whitespacesAndNewlines)
            events += GitLog.events(log: log, headBranch: head?.isEmpty == false ? head : nil, repo: repo,
                                    authors: authors, project: config.project(for: repo),
                                    tickets: config.ticketPatterns(for: repo))
            until[repo.path] = now
        }
        return GitRun(events: events, collectedUntil: until, repoCount: repos.count)
    }

    func confirm(_ run: GitRun) {
        collectedUntil = run.collectedUntil
        do {
            try JSONEncoder().encode(collectedUntil).write(to: stateURL, options: .atomic)
        } catch {
            log("Git-Stand nicht gespeichert: \(error)")
        }
    }

    /// Neu suchen einmal am Tag oder wenn sich einer der Ordner geändert hat.
    private func needsScan(_ now: Date) -> Bool {
        guard let scannedAt, now.timeIntervalSince(scannedAt) < 86_400 else { return true }
        return rootStamps != Self.stamps(config.roots ?? [])
    }

    private static func stamps(_ roots: [String]) -> [String: Date] {
        var result: [String: Date] = [:]
        for root in roots {
            let path = expand(root).path
            result[root] = (try? FileManager.default.attributesOfItem(atPath: path)[.modificationDate]) as? Date
        }
        return result
    }

    static func expand(_ root: String) -> URL {
        URL(fileURLWithPath: NSString(string: root).expandingTildeInPath).standardizedFileURL
    }

    /// Repos unter den Ordnern bis Tiefe `maxDepth`. In ein Repo, in versteckte Ordner,
    /// node_modules und ausgeschlossene Ordner wird nicht hinabgestiegen; Links werden nicht verfolgt.
    static func discover(roots: [String], exclude: [String]) -> [GitRepo] {
        var found: [GitRepo] = []
        let files = FileManager.default
        func excluded(_ relative: String, _ name: String) -> Bool {
            exclude.contains { globMatches($0, relative) || globMatches($0, name) }
        }
        func walk(_ directory: URL, relative: String, depth: Int) {
            if files.fileExists(atPath: directory.appendingPathComponent(".git").path) {
                let name = directory.lastPathComponent
                let path = relative.isEmpty ? name : relative
                guard !excluded(path, name) else { return }
                var repo = GitRepo(path: directory.path, name: name, relativePath: path)
                repo.remote = git(["config", "--get", "remote.origin.url"], in: directory.path)
                    .flatMap(normalizeRemote)
                let email = git(["config", "--get", "user.email"], in: directory.path)?
                    .trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                repo.email = email?.isEmpty == false ? email : nil
                found.append(repo)
                return
            }
            guard depth < maxDepth,
                  let children = try? files.contentsOfDirectory(
                      at: directory, includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey],
                      options: [.skipsHiddenFiles]) else { return }
            for child in children.sorted(by: { $0.lastPathComponent < $1.lastPathComponent }) {
                let values = try? child.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
                let name = child.lastPathComponent
                guard values?.isDirectory == true, values?.isSymbolicLink != true, name != "node_modules" else {
                    continue
                }
                let path = relative.isEmpty ? name : "\(relative)/\(name)"
                if !excluded(path, name) { walk(child, relative: path, depth: depth + 1) }
            }
        }
        for root in roots { walk(expand(root), relative: "", depth: 0) }
        return found
    }

    static let executable: URL? = ["/opt/homebrew/bin/git", "/usr/local/bin/git", "/usr/bin/git"]
        .first { FileManager.default.isExecutableFile(atPath: $0) }
        .map { URL(fileURLWithPath: $0) }

    /// Ausgabe eines git-Befehls im Repo oder nil bei Fehler. Bricht nach 20 Sekunden ab.
    static func git(_ arguments: [String], in directory: String, environment: [String: String] = [:]) -> String? {
        guard let executable else { return nil }
        let process = Process()
        process.executableURL = executable
        process.arguments = ["-C", directory, "--no-pager"] + arguments
        var variables = ProcessInfo.processInfo.environment
        variables["GIT_OPTIONAL_LOCKS"] = "0"
        variables["GIT_TERMINAL_PROMPT"] = "0"
        variables.merge(environment) { _, new in new }
        process.environment = variables
        let output = Pipe()
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        process.standardInput = FileHandle.nullDevice
        do {
            try process.run()
        } catch {
            return nil
        }
        let watchdog = DispatchWorkItem { if process.isRunning { process.terminate() } }
        DispatchQueue.global().asyncAfter(deadline: .now() + 20, execute: watchdog)
        // Erst lesen, dann warten: ein voller Puffer würde git sonst blockieren
        let data = output.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        watchdog.cancel()
        guard process.terminationStatus == 0 else { return nil }
        return String(decoding: data, as: UTF8.self)
    }
}
