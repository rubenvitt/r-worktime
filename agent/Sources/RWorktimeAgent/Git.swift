import Foundation

// Git-Aktivität als Signal für die Zeiterfassung: Commits und Branch-Wechsel aus dem
// HEAD-Reflog lokaler Repos. Nur Metadaten, keine Diffs, Dateinamen oder Commit-Texte.
// Diese Datei ist reine Logik ohne Systemzugriff, damit `selftest` sie prüfen kann.

/// Abschnitt `git` in config.json. Alles optional, weil die Datei von Hand gepflegt wird.
struct GitConfig: Codable, Equatable {
    /// Ordner, die bis Tiefe 4 nach Repos durchsucht werden, z. B. "~/dev". Leer = aus.
    var roots: [String]?
    /// Muster für Ordner und Repos, die nie gelesen werden (relativ zum Ordner aus `roots`)
    var exclude: [String]?
    /// Eigene Autor-Adressen; zusätzlich gilt `user.email` des jeweiligen Repos
    var authors: [String]?
    /// Repo → Projektpfad, der erste Treffer gewinnt
    var projects: [ProjectRule]?
    /// Eigene Ticket-Muster je Repo, der erste Treffer ersetzt die Standardmuster
    var tickets: [TicketRule]?
    /// Zusätzliche feste Läufe als "HH:mm" (Standard 16:30)
    var runAt: [String]?

    struct Match: Codable, Equatable {
        var remote: String?
        var repo: String?

        /// Jedes angegebene Muster muss passen; ohne Muster passt nichts.
        func matches(_ repo: GitRepo) -> Bool {
            if remote == nil && self.repo == nil { return false }
            if let remote, !(repo.remote.map { globMatches(remote, $0) } ?? false) { return false }
            if let name = self.repo, !globMatches(name, repo.name) && !globMatches(name, repo.relativePath) {
                return false
            }
            return true
        }
    }

    struct ProjectRule: Codable, Equatable {
        var match: Match
        var project: String
    }

    struct TicketRule: Codable, Equatable {
        /// Ohne `match` gilt die Regel für alle Repos
        var match: Match?
        var branch: [String]?
        var message: [String]?
    }

    var isEnabled: Bool { !(roots ?? []).isEmpty }

    func project(for repo: GitRepo) -> String? {
        (projects ?? []).first { $0.match.matches(repo) }?.project
    }

    func ticketPatterns(for repo: GitRepo) -> TicketPatterns {
        guard let rule = (tickets ?? []).first(where: { $0.match?.matches(repo) ?? true }) else {
            return .standard
        }
        return TicketPatterns(branch: rule.branch ?? [], message: rule.message ?? [])
    }
}

/// Ein gefundenes Repo. `path` bleibt auf dem Mac, gesendet wird nur `relativePath`.
struct GitRepo: Equatable {
    let path: String
    let name: String
    /// relativ zum Ordner aus `roots`
    let relativePath: String
    var remote: String?
    /// `user.email` des Repos, klein geschrieben
    var email: String?
}

/// So nimmt der Server ein Ereignis an.
struct GitEvent: Codable, Equatable {
    let id: String
    /// commit | checkout
    let type: String
    let occurredAt: Date
    let repo: String
    let repoPath: String
    let remote: String?
    let branch: String?
    let ticket: String?
    let sha: String?
    let subject: String?
    let isMerge: Bool?
    let project: String?
}

/// `*` steht für beliebig viele Zeichen (auch `/`), `?` für genau eines; Groß-/Kleinschreibung egal.
func globMatches(_ pattern: String, _ text: String) -> Bool {
    let p = Array(pattern.lowercased())
    let t = Array(text.lowercased())
    var pi = 0, ti = 0, star = -1, mark = 0
    while ti < t.count {
        if pi < p.count, p[pi] == "*" {
            star = pi
            mark = ti
            pi += 1
        } else if pi < p.count, p[pi] == "?" || p[pi] == t[ti] {
            pi += 1
            ti += 1
        } else if star >= 0 {
            pi = star + 1
            mark += 1
            ti = mark
        } else {
            return false
        }
    }
    while pi < p.count, p[pi] == "*" { pi += 1 }
    return pi == p.count
}

/// Remote-Adresse als Host/Pfad ohne Schema, Zugangsdaten, Port und `.git`.
/// Lokale Pfade ergeben nil, damit nie ein absoluter Pfad den Mac verlässt.
func normalizeRemote(_ url: String) -> String? {
    var rest = url.trimmingCharacters(in: .whitespacesAndNewlines)
    if let scheme = rest.range(of: "://") {
        guard rest[..<scheme.lowerBound].lowercased() != "file" else { return nil }
        rest = String(rest[scheme.upperBound...])
    } else if let colon = rest.firstIndex(of: ":"), !rest[..<colon].contains("/"), !rest.hasPrefix(".") {
        // scp-Form: git@host:gruppe/repo
        rest.replaceSubrange(colon...colon, with: "/")
    } else {
        return nil
    }
    var host = String(rest.prefix { $0 != "/" })
    var path = rest.dropFirst(host.count).split(separator: "/").map(String.init)
    if let at = host.lastIndex(of: "@") { host = String(host[host.index(after: at)...]) }
    if let port = host.lastIndex(of: ":") { host = String(host[..<port]) }
    // Azure DevOps: SSH- und HTTPS-Adresse desselben Repos sollen gleich aussehen
    if host == "ssh.dev.azure.com", path.first == "v3" {
        host = "dev.azure.com"
        path.removeFirst()
    }
    path.removeAll { $0 == "_git" }
    if let last = path.last, last.hasSuffix(".git") { path[path.count - 1] = String(last.dropLast(4)) }
    guard !host.isEmpty, !path.isEmpty else { return nil }
    return ([host] + path).joined(separator: "/")
}

struct TicketPatterns: Equatable {
    var branch: [String]
    var message: [String]

    static let standard = TicketPatterns(
        branch: [#"(?:^|/)(?:feature|bugfix|fix|hotfix|task)?[/_-]?(\d{4,6})(?=[-_/]|$)"#],
        message: [#"\bAB#(\d{4,6})\b"#, #"\bEHUB[- ]?(\d{4,6})\b"#]
    )

    /// Erst der Branch, dann der Betreff; der erste Treffer zählt.
    func ticket(branch: String?, subject: String?) -> String? {
        if let branch, let found = Self.firstMatch(self.branch, in: branch) { return found }
        if let subject, let found = Self.firstMatch(message, in: subject) { return found }
        return nil
    }

    /// Erste Klammergruppe des ersten passenden Musters, ohne Gruppe der ganze Treffer.
    private static func firstMatch(_ patterns: [String], in text: String) -> String? {
        for pattern in patterns {
            guard let regex = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]),
                  let match = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) else {
                continue
            }
            let group = match.numberOfRanges > 1 ? match.range(at: 1) : match.range
            if let range = Range(group.location == NSNotFound ? match.range : group, in: text),
               !range.isEmpty {
                return String(text[range]).clipped(40)
            }
        }
        return nil
    }
}

enum GitLog {
    /// Felder mit 0x1f getrennt, Einträge mit 0x1e beendet: Commit, Reflog-Zeitpunkt,
    /// Reflog-Text, Autor-Adresse, Betreff.
    static let format = "%H%x1f%gd%x1f%gs%x1f%ae%x1f%s%x1e"

    /// Ereignisse aus der Ausgabe von `git log -g --date=iso-strict --format=<format> HEAD`
    /// (neueste zuerst). `headBranch` ist der aktuelle Branch, nil bei losgelöstem HEAD.
    /// Der Branch jedes Eintrags ergibt sich rückwärts aus den Checkouts.
    static func events(log: String, headBranch: String?, repo: GitRepo, authors: Set<String>,
                       project: String?, tickets: TicketPatterns) -> [GitEvent] {
        var events: [GitEvent] = []
        var seen = Set<String>()
        // Branch nach dem gerade betrachteten Eintrag; ein Commit-Hash heißt losgelöster HEAD
        var current = headBranch
        func event(type: String, key: String, at time: Date, sha: String?, subject: String?, isMerge: Bool) {
            let branch = current.flatMap { isCommitHash($0) ? nil : $0 }
            let id = sha256Hex([repo.relativePath, type, key].joined(separator: "\u{1f}"))
            guard seen.insert(id).inserted else { return }
            events.append(GitEvent(
                id: id, type: type, occurredAt: time, repo: repo.name, repoPath: repo.relativePath,
                remote: repo.remote, branch: branch?.clipped(300),
                ticket: tickets.ticket(branch: branch, subject: subject), sha: sha,
                subject: subject?.clipped(120), isMerge: isMerge ? true : nil, project: project
            ))
        }
        for record in log.components(separatedBy: "\u{1e}") {
            let fields = record.trimmingCharacters(in: .newlines).components(separatedBy: "\u{1f}")
            guard fields.count == 5, let time = reflogTime(fields[1]) else { continue }
            let (sha, action, email, subject) = (fields[0], fields[2], fields[3].lowercased(), fields[4])
            if let move = parseCheckout(action) {
                if move.from != move.to {
                    let key = "\(Int(time.timeIntervalSince1970))\u{1f}\(move.from)\u{1f}\(move.to)"
                    event(type: "checkout", key: key, at: time, sha: nil, subject: nil, isMerge: false)
                }
                current = move.from
            } else if let rename = parseRename(action) {
                if current == rename.to { current = rename.from }
            } else if let merge = commitKind(action), authors.contains(email) {
                event(type: "commit", key: sha, at: time, sha: sha, subject: subject, isMerge: merge)
            }
        }
        return events
    }

    /// "HEAD@{2026-12-07T08:52:00+01:00}" → Zeitpunkt
    static func reflogTime(_ selector: String) -> Date? {
        guard let open = selector.range(of: "@{"), selector.hasSuffix("}") else { return nil }
        return ISO8601DateFormatter().date(from: String(selector[open.upperBound...].dropLast()))
    }

    /// "checkout: moving from a to b"; Branch-Namen enthalten keine Leerzeichen.
    static func parseCheckout(_ action: String) -> (from: String, to: String)? {
        let prefix = "checkout: moving from "
        guard action.hasPrefix(prefix) else { return nil }
        let parts = action.dropFirst(prefix.count).components(separatedBy: " to ")
        return parts.count == 2 ? (parts[0], parts[1]) : nil
    }

    /// "Branch: renamed refs/heads/alt to refs/heads/neu"
    static func parseRename(_ action: String) -> (from: String, to: String)? {
        let prefix = "Branch: renamed refs/heads/"
        guard action.hasPrefix(prefix) else { return nil }
        let parts = action.dropFirst(prefix.count).components(separatedBy: " to refs/heads/")
        return parts.count == 2 ? (parts[0], parts[1]) : nil
    }

    /// nil: kein selbst erzeugter Commit (Rebase, Pull, Reset …); sonst, ob es ein Merge ist.
    static func commitKind(_ action: String) -> Bool? {
        if action.hasPrefix("commit (merge):") { return true }
        if action.hasPrefix("commit:") || action.hasPrefix("commit (") { return false }
        if action.hasPrefix("merge ") || action.hasPrefix("pull"), action.contains(": Merge made by") { return true }
        return nil
    }

    static func isCommitHash(_ name: String) -> Bool {
        (name.count == 40 || name.count == 64) && name.allSatisfy(\.isHexDigit)
    }
}

enum GitSchedule {
    static let interval: TimeInterval = 900
    static let defaultRunAt = ["16:30"]

    /// Fällig alle 15 Minuten und zusätzlich, sobald seit dem letzten Lauf eine der festen
    /// Uhrzeiten ("HH:mm", Ortszeit) verstrichen ist.
    static func isDue(now: Date, lastRun: Date?, runAt: [String], calendar: Calendar = .current) -> Bool {
        guard let lastRun else { return true }
        if now.timeIntervalSince(lastRun) >= interval { return true }
        return runAt.contains { time in
            let parts = time.split(separator: ":").compactMap { Int($0) }
            guard parts.count == 2,
                  let moment = calendar.date(bySettingHour: parts[0], minute: parts[1], second: 0, of: now) else {
                return false
            }
            return lastRun < moment && moment <= now
        }
    }
}
