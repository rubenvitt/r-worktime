import Foundation

/// Prüft die Git-Logik: erst rein, dann der Collector gegen ein echtes Wegwerf-Repo.
func gitSelfTest() throws {
    func check(_ condition: Bool, _ message: String) throws {
        if !condition { throw AgentError("selftest git: \(message)") }
    }

    // Muster
    try check(globMatches("dev.azure.com/sew-tis4future/*", "dev.azure.com/sew-tis4future/TIS/t4f-landingpage"),
              "Stern passt auch über Schrägstriche")
    try check(globMatches("FORKS/*", "forks/x") && !globMatches("forks/*", "forks") && globMatches("a?c", "abc")
              && !globMatches("restauranteur2", "restauranteur"), "Muster ohne Rücksicht auf Groß-/Kleinschreibung")

    // Remote ohne Schema, Zugangsdaten, Port und .git; lokale Pfade nie
    let remotes: [(String, String?)] = [
        ("https://ruben:geheim@dev.azure.com/sew-tis4future/TIS/_git/t4f-landingpage",
         "dev.azure.com/sew-tis4future/TIS/t4f-landingpage"),
        ("git@ssh.dev.azure.com:v3/sew-tis4future/TIS/t4f-landingpage",
         "dev.azure.com/sew-tis4future/TIS/t4f-landingpage"),
        ("git@github.com:rubenvitt/r-worktime.git", "github.com/rubenvitt/r-worktime"),
        ("ssh://git@gitlab.example.org:2222/gruppe/projekt.git", "gitlab.example.org/gruppe/projekt"),
        ("/Users/ruben/dev/bare.git", nil),
        ("file:///Users/ruben/dev/bare.git", nil),
        ("../nachbar", nil),
    ]
    for (url, expected) in remotes {
        try check(normalizeRemote(url) == expected, "Remote \(url) → \(normalizeRemote(url) ?? "nil")")
    }

    // Tickets: erst Branch, dann Betreff
    let standard = TicketPatterns.standard
    let tickets: [(String?, String?, String?)] = [
        ("feature/13769-redis-ablösen", nil, "13769"),
        ("13769-redis", nil, "13769"),
        ("bugfix/4711", "AB#99999 egal", "4711"),
        ("main", "AB#13769 use jdbc sessions", "13769"),
        ("main", "EHUB-13769: fix", "13769"),
        ("main", "ehub 13769", "13769"),
        ("main", "chore: bump to 1.2.3", nil),
        (nil, nil, nil),
    ]
    for (branch, subject, expected) in tickets {
        let found = standard.ticket(branch: branch, subject: subject)
        try check(found == expected, "Ticket aus \(branch ?? "-") / \(subject ?? "-") → \(found ?? "nil")")
    }

    // Zuordnung und eigene Ticket-Muster aus der Konfiguration (so wie sie in config.json steht)
    let json = """
        {"roots": ["~/dev"],
         "projects": [{"match": {"remote": "dev.azure.com/sew-tis4future/*"}, "project": "Work ▸ SEW"},
                      {"match": {"repo": "restauranteur2"}, "project": "Work ▸ Intern"},
                      {"match": {}, "project": "nie"}],
         "tickets": [{"match": {"remote": "gitlab.example.org/*"}, "message": ["#(\\\\d+)"]}]}
        """
    let config = try JSONDecoder().decode(GitConfig.self, from: Data(json.utf8))
    let sew = GitRepo(path: "/x/sew/t4f-landingpage", name: "t4f-landingpage", relativePath: "sew/t4f-landingpage",
                      remote: "dev.azure.com/sew-tis4future/TIS/t4f-landingpage", email: "me@example.org")
    let intern = GitRepo(path: "/x/restauranteur2", name: "restauranteur2", relativePath: "restauranteur2")
    let gitlab = GitRepo(path: "/x/g", name: "g", relativePath: "g", remote: "gitlab.example.org/gruppe/g")
    try check(config.project(for: sew) == "Work ▸ SEW" && config.project(for: intern) == "Work ▸ Intern"
              && config.project(for: gitlab) == nil, "Projekt: erster Treffer gewinnt, leere Regel passt nie")
    try check(config.ticketPatterns(for: sew) == .standard
              && config.ticketPatterns(for: gitlab).ticket(branch: "feature/13769-x", subject: "fix #123") == "123",
              "eigene Ticket-Muster ersetzen die Standardmuster")
    try check(!GitConfig().isEnabled && config.isEnabled, "ohne roots ist das Sammeln aus")

    // Reflog: Branch rückwärts aus den Checkouts, fremde Autoren und Rebase-Einträge übersprungen
    func line(_ sha: String, _ time: String, _ action: String, _ email: String, _ subject: String) -> String {
        [sha, "HEAD@{\(time)}", action, email, subject].joined(separator: "\u{1f}") + "\u{1e}\n"
    }
    let detached = String(repeating: "a", count: 40)
    let log = [
        line("s9", "2026-12-07T12:00:00+01:00", "Branch: renamed refs/heads/main to refs/heads/trunk", "me@example.org", "x"),
        line("s8", "2026-12-07T11:00:00+01:00", "checkout: moving from \(detached) to main", "me@example.org", "x"),
        line("s7", "2026-12-07T10:30:00+01:00", "checkout: moving from main to v1.0", "me@example.org", "x"),
        line("s6", "2026-12-07T10:05:00+01:00", "merge feature/13769-redis: Merge made by the 'ort' strategy.", "me@example.org", "Merge"),
        line("s5", "2026-12-07T10:00:00+01:00", "checkout: moving from feature/13769-redis to main", "me@example.org", "x"),
        line("s4", "2026-12-07T09:45:00+01:00", "rebase (pick): feat: remove redis", "me@example.org", "feat: remove redis"),
        line("s3", "2026-12-07T09:30:00+01:00", "commit: fremd", "other@example.org", "fremd"),
        line("s2", "2026-12-07T08:52:00+01:00", "commit (amend): feat: remove redis & use jdbc", "Me@Example.org",
             String(repeating: "x", count: 200)),
        line("s1", "2026-12-07T08:10:00+01:00", "checkout: moving from main to feature/13769-redis", "me@example.org", "x"),
        line("s0", "2026-12-07T08:00:00+01:00", "commit (initial): AB#4711 init", "me@example.org", "AB#4711 init"),
        "kaputt\u{1e}",
    ].joined()
    let parsed = GitLog.events(log: log, headBranch: "trunk", repo: sew, authors: ["me@example.org"],
                               project: "Work ▸ SEW", tickets: .standard)
    let summary = parsed.map { "\($0.type) \($0.branch ?? "-") \($0.ticket ?? "-")" }
    try check(summary == ["checkout main -", "checkout - -", "commit main -", "checkout main -",
                          "commit feature/13769-redis 13769", "checkout feature/13769-redis 13769",
                          "commit main 4711"], "Reflog gelesen: \(summary)")
    try check(parsed[2].isMerge == true && parsed[4].isMerge == nil && parsed[4].subject?.count == 120
              && parsed[4].sha == "s2" && parsed[1].sha == nil, "Merge markiert, Betreff gekürzt")
    try check(parsed.allSatisfy { $0.repoPath == "sew/t4f-landingpage" && $0.project == "Work ▸ SEW" }
              && Set(parsed.map(\.id)).count == parsed.count && parsed.allSatisfy { $0.id.count == 64 },
              "relative Pfade, eindeutige IDs")
    let again = GitLog.events(log: log, headBranch: "trunk", repo: sew, authors: ["me@example.org"],
                              project: nil, tickets: .standard)
    try check(again.map(\.id) == parsed.map(\.id), "IDs sind stabil")
    let eventJson = String(data: try isoEncoder.encode(parsed[4]), encoding: .utf8) ?? ""
    try check(eventJson.contains("\"occurredAt\":\"2026-12-07T07:52:00Z\"") && !eventJson.contains("isMerge")
              && !eventJson.contains("/x/sew"), "Ereignis als JSON ohne absoluten Pfad: \(eventJson)")

    // Zeitplan: alle 15 Minuten und zusätzlich zur festen Uhrzeit
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "Europe/Berlin") ?? .current
    let clock = { (time: String) in ISO8601DateFormatter().date(from: "2026-12-07T\(time):00+01:00") ?? Date() }
    let due = { (now: String, last: String?) in
        GitSchedule.isDue(now: clock(now), lastRun: last.map(clock), runAt: ["16:30"], calendar: calendar)
    }
    try check(due("09:00", nil) && !due("09:10", "09:00") && due("09:15", "09:00"), "alle 15 Minuten")
    try check(!due("16:29", "16:20") && due("16:30", "16:20") && !due("16:31", "16:30"), "zusätzlich um 16:30")

    try gitRepositorySelfTest()
}

/// Collector gegen ein echtes Repo in einem temporären Ordner (braucht git).
private func gitRepositorySelfTest() throws {
    func check(_ condition: Bool, _ message: String) throws {
        if !condition { throw AgentError("selftest git: \(message)") }
    }
    guard GitCollector.executable != nil else {
        print("selftest: git nicht gefunden, Repo-Prüfung übersprungen")
        return
    }
    let files = FileManager.default
    let base = files.temporaryDirectory.appendingPathComponent("r-worktime-selftest-\(UUID().uuidString)")
    defer { try? files.removeItem(at: base) }
    let root = base.appendingPathComponent("root")
    let demo = root.appendingPathComponent("kunde/demo")
    let fork = root.appendingPathComponent("forks/fremd")
    let deep = root.appendingPathComponent("a/b/c/d/zu-tief")
    let hidden = root.appendingPathComponent(".cache/versteckt")

    let now = Date()
    let stamp = { (minutes: Double) in
        ISO8601DateFormatter().string(from: now.addingTimeInterval(-7200 + minutes * 60))
    }
    func git(_ directory: URL, at minutes: Double, _ arguments: String...) throws {
        let time = stamp(minutes)
        let environment = ["GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_NOSYSTEM": "1",
                           "GIT_AUTHOR_DATE": time, "GIT_COMMITTER_DATE": time]
        let options = ["-c", "user.name=Selftest", "-c", "user.email=me@example.org",
                       "-c", "init.defaultBranch=main", "-c", "commit.gpgsign=false"]
        guard GitCollector.git(options + arguments, in: directory.path, environment: environment) != nil else {
            throw AgentError("selftest git: git \(arguments.joined(separator: " ")) fehlgeschlagen")
        }
    }
    for directory in [demo, fork, deep, hidden] {
        try files.createDirectory(at: directory, withIntermediateDirectories: true)
        try git(directory, at: 0, "init", "-q", ".")
        try git(directory, at: 0, "config", "user.email", "Me@Example.org")
        try git(directory, at: 0, "commit", "-q", "--allow-empty", "-m", "init")
    }
    try git(demo, at: 0, "remote", "add", "origin", "https://ruben:geheim@dev.azure.com/org/projekt/_git/demo")
    try git(demo, at: 10, "checkout", "-q", "-b", "feature/13769-redis")
    try git(demo, at: 52, "commit", "-q", "--allow-empty", "-m", "feat: remove redis")
    try git(demo, at: 60, "commit", "-q", "--allow-empty", "-m", "fremd", "--author", "Other <other@example.org>")
    try git(demo, at: 70, "checkout", "-q", "main")

    let config = GitConfig(
        roots: [root.path], exclude: ["forks/*"],
        projects: [.init(match: .init(remote: "dev.azure.com/org/*"), project: "Work ▸ Demo")]
    )
    let found = GitCollector.discover(roots: config.roots ?? [], exclude: config.exclude ?? [])
    try check(found.map(\.relativePath) == ["kunde/demo"] && found[0].remote == "dev.azure.com/org/projekt/demo"
              && found[0].email == "me@example.org",
              "Repos gefunden ohne ausgeschlossene, versteckte und zu tiefe: \(found)")

    let stateURL = base.appendingPathComponent("git-state.json")
    let collector = GitCollector(config: config, stateURL: stateURL)
    let first = collector.collect(now: now)
    let summary = first.events.map { "\($0.type) \($0.branch ?? "-") \($0.ticket ?? "-") \($0.subject ?? "-")" }
    try check(summary == ["checkout main - -", "commit feature/13769-redis 13769 feat: remove redis",
                          "checkout feature/13769-redis 13769 -", "commit main - init"],
              "Commits und Checkouts des eigenen Autors: \(summary)")
    try check(first.events.allSatisfy { $0.project == "Work ▸ Demo" && $0.repo == "demo" }, "Projekt zugeordnet")
    let sent = String(data: try isoEncoder.encode(first.events), encoding: .utf8) ?? ""
    try check(!sent.contains(base.path) && !sent.contains("geheim") && !sent.contains("other@"),
              "kein absoluter Pfad, keine Zugangsdaten, kein fremder Autor: \(sent)")

    // Zweiter Lauf direkt danach: nichts Neues; ein Lauf ohne Stand ergibt dieselben IDs
    collector.confirm(first)
    try check(collector.collect(now: now.addingTimeInterval(1)).events.isEmpty, "zweiter Lauf bringt nichts Neues")
    let resumed = GitCollector(config: config, stateURL: stateURL)
    try check(resumed.collect(now: now.addingTimeInterval(2)).events.isEmpty, "Stand übersteht den Neustart")
    try files.removeItem(at: stateURL)
    let fresh = GitCollector(config: config, stateURL: stateURL).collect(now: now)
    try check(fresh.events.map(\.id) == first.events.map(\.id), "erneutes Lesen ergibt dieselben IDs")

    // Neuer Commit nach dem ersten Lauf kommt allein
    try git(demo, at: 121, "commit", "-q", "--allow-empty", "-m", "AB#4711 später")
    let later = collector.collect(now: now.addingTimeInterval(120))
    try check(later.events.map(\.ticket) == ["4711"] && later.events[0].branch == "main",
              "nur der neue Commit: \(later.events)")
}
