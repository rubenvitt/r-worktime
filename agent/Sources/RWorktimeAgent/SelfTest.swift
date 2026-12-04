import Foundation

/// Prüft die reine Logik ohne Testframework (läuft auch nur mit den Command Line Tools).
func selfTest() throws {
    func check(_ condition: Bool, _ message: String) throws {
        if !condition { throw AgentError("selftest: \(message)") }
    }
    let t0 = Date(timeIntervalSince1970: 1_767_600_000)
    let at = { (seconds: Double) in t0.addingTimeInterval(seconds) }
    let editor = Sample(bundleId: "a", appName: "Editor", title: "x", path: nil)
    let browser = Sample(bundleId: "b", appName: "Browser", title: nil, path: "https://example.org")

    // Gleiche Proben werden zusammengefasst, ein Wechsel schließt ab
    var recorder = Recorder(device: "mac:test", maxGap: 30, splitAfter: 300)
    try check(recorder.observe(editor, at: at(0)).isEmpty, "Start erzeugt nichts")
    try check(recorder.observe(editor, at: at(5)).isEmpty, "gleiche Probe erzeugt nichts")
    let switched = recorder.observe(browser, at: at(10))
    try check(switched.count == 1 && switched[0].start == at(0) && switched[0].end == at(10)
              && switched[0].appName == "Editor", "Wechsel schließt die erste Aktivität")

    // Untätigkeit endet zum Zeitpunkt der letzten Eingabe
    _ = recorder.observe(browser, at: at(15))
    let idle = recorder.observe(nil, at: at(12))
    try check(idle.count == 1 && idle[0].end == at(12), "Untätigkeit endet bei der letzten Eingabe")
    try check(recorder.observe(nil, at: at(200)).isEmpty, "weitere Untätigkeit erzeugt nichts")

    // Lücke (Ruhezustand) endet beim letzten Sehen
    _ = recorder.observe(editor, at: at(300))
    _ = recorder.observe(editor, at: at(305))
    let gap = recorder.observe(editor, at: at(1000))
    try check(gap.count == 1 && gap[0].end == at(305), "Lücke endet beim letzten Sehen")

    // Lange Aktivitäten werden geteilt, das rückdatierbare Fenster bleibt offen
    var long = Recorder(device: "mac:test", maxGap: 30, splitAfter: 300, holdBack: 180)
    var parts: [Activity] = []
    for second in stride(from: 0.0, through: 700, by: 5) { parts += long.observe(editor, at: at(second)) }
    parts += long.finish(at: at(700))
    try check(parts.count == 2 && parts[0].end == at(300) && parts[1].start == at(300)
              && parts.last?.end == at(700), "lange Aktivität wird lückenlos geteilt: \(parts.map { ($0.start.timeIntervalSince(t0), $0.end.timeIntervalSince(t0)) })")

    // Pause kurz vor der Teilungsgrenze: die Untätigkeit wird nicht mitgezählt
    var paused = Recorder(device: "mac:test", maxGap: 30, splitAfter: 300, holdBack: 180)
    var pausedParts: [Activity] = []
    for second in stride(from: 0.0, through: 300, by: 5) { pausedParts += paused.observe(editor, at: at(second)) }
    pausedParts += paused.observe(nil, at: at(125))
    try check(pausedParts.count == 1 && pausedParts[0].end == at(125), "Untätigkeit vor der Teilung wird zurückdatiert")

    // Überlange Felder werden gekürzt statt abgelehnt
    var clip = Recorder(device: "mac:test")
    _ = clip.observe(Sample(bundleId: "a", appName: "A", title: String(repeating: "x", count: 5000), path: nil), at: at(0))
    let clipped = clip.finish(at: at(10))
    try check(clipped.first?.title?.count == 2000, "Titel auf 2000 Zeichen gekürzt")
    try check(ScreenTime.devicePrefix(model: "iPad13,1") == "ipad" && ScreenTime.devicePrefix(model: nil) == "device",
              "Geräteart aus dem Modell")

    // iPhone-Zeilen: unplausible Längen fallen weg
    let rows = [
        ScreenTime.Row(deviceId: "D", model: "iPhone", bundleId: "com.example", start: at(0), end: at(60), created: at(61)),
        ScreenTime.Row(deviceId: "D", model: nil, bundleId: "com.example", start: at(0), end: at(0), created: at(61)),
    ]
    let phone = ScreenTime.activities(from: rows)
    try check(phone.count == 1 && phone[0].device == "iphone:D", "iPhone-Zeilen werden übernommen")

    // Datumsformat passt zur API (ISO 8601)
    let json = String(data: try isoEncoder.encode(switched[0]), encoding: .utf8) ?? ""
    try check(json.contains("\"start\":\"2026-01-05T08:00:00Z\""), "ISO-8601-Datum: \(json)")

    // Updater: Versionsvergleich und Auswahl des Releases
    try check(Updater.isVersion("1.0.10", newerThan: "1.0.9") && !Updater.isVersion("1.0", newerThan: "1.0.0"),
              "Versionen numerisch verglichen")
    let releases = """
        [{"tag_name":"v2.0.0","draft":false,"prerelease":false,"assets":[{"name":"R-Worktime-Agent.zip","browser_download_url":"https://x/a"}]},
         {"tag_name":"agent-v1.0.12","draft":false,"prerelease":true,"assets":[{"name":"R-Worktime-Agent.zip","browser_download_url":"https://x/b"}]},
         {"tag_name":"agent-v1.0.11","draft":false,"prerelease":false,"assets":[{"name":"R-Worktime-Agent.zip","browser_download_url":"https://x/c"}]},
         {"tag_name":"agent-v1.0.10","draft":false,"prerelease":false,"assets":[{"name":"R-Worktime-Agent.zip","browser_download_url":"https://x/d"}]}]
        """
    let newest = try Updater.newestRelease(in: Data(releases.utf8), newerThan: "1.0.10")
    try check(newest?.0 == "1.0.11" && newest?.1.absoluteString == "https://x/c", "neuestes Agent-Release ohne Vorabversion")
    try check(try Updater.newestRelease(in: Data(releases.utf8), newerThan: "1.0.11") == nil, "kein Update, wenn aktuell")
    // Unsignierte App wird abgelehnt
    try check((try? Updater.verifySignature(of: URL(fileURLWithPath: "/System/Applications/Calculator.app"))) == nil,
              "fremd signierte App wird abgelehnt")
}
