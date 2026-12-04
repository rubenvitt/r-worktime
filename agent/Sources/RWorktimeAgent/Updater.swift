import AppKit
import Security

/// Automatische Updates über GitHub Releases (Tag `agent-v<Version>`, Asset `R-Worktime-Agent.zip`).
/// Ein Update wird nur installiert, wenn es mit derselben Developer ID signiert ist wie diese App.
final class Updater {
    static let releasesURL = URL(string: "https://api.github.com/repos/rubenvitt/r-worktime/releases?per_page=30")!
    static let assetName = "R-Worktime-Agent.zip"
    /// Bundle-ID und Team müssen passen; „anchor apple generic“ verlangt eine Apple-Zertifikatskette.
    static let requirement = #"anchor apple generic and identifier "dev.rubeen.r-worktime-agent" and certificate leaf[subject.OU] = "H95J852PKP""#

    let currentVersion: String
    /// Wird vor dem Neustart aufgerufen, damit die laufende Aktivität gesichert ist.
    var beforeRelaunch: () -> Void = {}
    private(set) var lastStatus = "Noch nicht geprüft"
    private var busy = false
    private var timer: Timer?

    init(currentVersion: String) {
        self.currentVersion = currentVersion
    }

    /// Nur eine mit der Developer ID signierte App aktualisiert sich; lokale Ad-hoc-Builds nie.
    lazy var isEnabled: Bool = Bundle.main.bundleURL.pathExtension == "app"
        && (try? Self.verifySignature(of: Bundle.main.bundleURL)) != nil

    func startSchedule() {
        guard isEnabled else { return }
        check()
        let timer = Timer(timeInterval: 6 * 3600, repeats: true) { [weak self] _ in self?.check() }
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
    }

    func check() {
        guard isEnabled, !busy else { return }
        busy = true
        var request = URLRequest(url: Self.releasesURL, timeoutInterval: 30)
        request.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        URLSession.shared.dataTask(with: request) { data, _, error in
            let result = Result { () -> (String, URL)? in
                if let error { throw error }
                return try Self.newestRelease(in: data ?? Data(), newerThan: self.currentVersion)
            }
            DispatchQueue.main.async {
                switch result {
                case .success(nil):
                    self.finish("Aktuell (\(self.currentVersion))")
                case let .success(.some((version, url))):
                    self.lastStatus = "Lade \(version) …"
                    self.download(version: version, from: url)
                case let .failure(error):
                    self.finish("Prüfung fehlgeschlagen: \(error.localizedDescription)")
                }
            }
        }.resume()
    }

    private func finish(_ status: String) {
        lastStatus = status
        busy = false
        log("Update: \(status)")
    }

    struct Release: Decodable {
        struct Asset: Decodable {
            let name: String
            let browser_download_url: URL
        }
        let tag_name: String
        let draft: Bool
        let prerelease: Bool
        let assets: [Asset]
    }

    /// Neueste veröffentlichte Agent-Version, falls neuer als `current`.
    static func newestRelease(in data: Data, newerThan current: String) throws -> (String, URL)? {
        let releases = try JSONDecoder().decode([Release].self, from: data)
        return releases
            .filter { !$0.draft && !$0.prerelease && $0.tag_name.hasPrefix("agent-v") }
            .compactMap { release -> (String, URL)? in
                let version = String(release.tag_name.dropFirst("agent-v".count))
                guard let asset = release.assets.first(where: { $0.name == assetName }) else { return nil }
                return (version, asset.browser_download_url)
            }
            .filter { isVersion($0.0, newerThan: current) }
            .max { isVersion($1.0, newerThan: $0.0) }
    }

    static func isVersion(_ a: String, newerThan b: String) -> Bool {
        let parse = { (v: String) in v.split(separator: ".").map { Int($0) ?? 0 } }
        let (x, y) = (parse(a), parse(b))
        for i in 0..<max(x.count, y.count) {
            let (l, r) = (i < x.count ? x[i] : 0, i < y.count ? y[i] : 0)
            if l != r { return l > r }
        }
        return false
    }

    private func download(version: String, from url: URL) {
        URLSession.shared.downloadTask(with: url) { file, _, error in
            let result = Result { () -> URL in
                if let error { throw error }
                guard let file else { throw AgentError("kein Download") }
                return try Self.unpackAndVerify(zip: file)
            }
            DispatchQueue.main.async {
                switch result {
                case let .success(app):
                    self.install(app, version: version)
                case let .failure(error):
                    self.finish("Update \(version) verworfen: \(error)")
                }
            }
        }.resume()
    }

    /// Entpackt das Archiv und prüft Signatur, Bundle-ID und Team. Wirft bei jeder Abweichung.
    static func unpackAndVerify(zip: URL) throws -> URL {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("r-worktime-agent-update-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let ditto = Process()
        ditto.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
        ditto.arguments = ["-x", "-k", zip.path, dir.path]
        try ditto.run()
        ditto.waitUntilExit()
        guard ditto.terminationStatus == 0 else { throw AgentError("Archiv nicht entpackbar") }
        guard let app = try FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)
            .first(where: { $0.pathExtension == "app" }) else { throw AgentError("keine App im Archiv") }
        try verifySignature(of: app)
        return app
    }

    static func verifySignature(of app: URL) throws {
        var code: SecStaticCode?
        var requirement: SecRequirement?
        guard SecStaticCodeCreateWithPath(app as CFURL, [], &code) == errSecSuccess, let code,
              SecRequirementCreateWithString(Self.requirement as CFString, [], &requirement) == errSecSuccess
        else { throw AgentError("Signatur nicht lesbar") }
        let flags = SecCSFlags(rawValue: kSecCSCheckAllArchitectures | kSecCSStrictValidate | kSecCSCheckNestedCode)
        let status = SecStaticCodeCheckValidity(code, flags, requirement)
        guard status == errSecSuccess else { throw AgentError("Signatur ungültig oder fremd (\(status))") }
    }

    /// Ersetzt das laufende Bundle und startet die neue Version.
    private func install(_ app: URL, version: String) {
        let target = Bundle.main.bundleURL
        do {
            _ = try FileManager.default.replaceItemAt(target, withItemAt: app)
        } catch {
            finish("Update \(version) nicht installierbar (Schreibrechte für \(target.path)?): \(error)")
            return
        }
        finish("Installiert: \(version), Neustart")
        beforeRelaunch()
        relaunchApp()
    }
}

/// Beendet die App und öffnet sie neu, sobald dieser Prozess weg ist.
func relaunchApp() {
    guard Bundle.main.bundleURL.pathExtension == "app" else { return NSApp.terminate(nil) }
    let relaunch = Process()
    relaunch.executableURL = URL(fileURLWithPath: "/bin/sh")
    relaunch.arguments = ["-c", "sleep 1; /usr/bin/open \"$0\"", Bundle.main.bundleURL.path]
    try? relaunch.run()
    NSApp.terminate(nil)
}
