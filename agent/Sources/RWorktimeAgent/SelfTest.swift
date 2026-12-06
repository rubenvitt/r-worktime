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

    // Biome: synthetische SEGB-Datei (Aufbau wie echte App.InFocus-Dateien, Inhalte erfunden)
    func inFocus(kind: UInt8 = 1, starting: Bool, at seconds: TimeInterval, bundle: String) -> [UInt8] {
        let time = at(seconds).timeIntervalSinceReferenceDate.bitPattern
        let timeBytes = (0..<8).map { UInt8(truncatingIfNeeded: time >> (8 * UInt64($0))) }
        // Einzeln zusammensetzen: eine lange Kette aus + überfordert die Typprüfung des Compilers
        var bytes: [UInt8] = [0x10, kind, 0x18, starting ? 1 : 0, 0x21]
        bytes += timeBytes
        bytes += [0x32, UInt8(bundle.utf8.count)]
        bytes += Array(bundle.utf8)
        bytes += [0x4A, 3] + Array("1.0".utf8) // unbekanntes Feld wird übersprungen
        return bytes
    }
    func segb(_ records: [(state: Int32, payload: [UInt8])], reserved: Int = 0) -> Data {
        func le32(_ v: Int32) -> [UInt8] { (0..<4).map { UInt8(truncatingIfNeeded: v >> (8 * Int32($0))) } }
        var body: [UInt8] = []
        var table: [[UInt8]] = []
        for record in records {
            while body.count % 4 != 0 { body.append(0) }
            body += [0, 0, 0, 0, 1, 0, 0, 0] + record.payload
            table.append(le32(Int32(body.count)) + le32(record.state) + [UInt8](repeating: 0, count: 8))
        }
        // Reservierte Einträge: Status 4, Ende 0, wie am Ende voller Dateien
        table += Array(repeating: le32(0) + le32(4) + [UInt8](repeating: 0, count: 8), count: reserved)
        let header = Array("SEGB".utf8) + le32(Int32(table.count)) + [UInt8](repeating: 0, count: 24)
        return Data(header + body + [UInt8](repeating: 0, count: 64) + table.reversed().flatMap { $0 })
    }
    let file = segb([
        (1, inFocus(starting: true, at: 0, bundle: "com.example.mail")),
        (1, inFocus(starting: false, at: 90, bundle: "com.example.mail")),
        (1, inFocus(starting: true, at: 90, bundle: "com.example.chat")),
        (3, inFocus(starting: false, at: 95, bundle: "com.example.chat")), // gelöscht
        (1, inFocus(kind: 3, starting: true, at: 100, bundle: "com.apple.control-center")),
        (1, inFocus(starting: true, at: 100, bundle: "com.apple.SleepLockScreen")),
        (1, inFocus(starting: false, at: 120, bundle: "com.example.chat")),
        (1, inFocus(starting: true, at: 130, bundle: "com.example.mail")), // Ende noch nicht synchronisiert
    ], reserved: 1)
    let events = try ScreenTime.events(segb: file)
    try check(events.count == 5 && events[0] == ScreenTime.Event(bundleId: "com.example.mail", starting: true, time: at(0)),
              "SEGB-Einträge gelesen, gelöschte und Systemoberflächen übersprungen: \(events)")
    let (phone, resume) = ScreenTime.activities(device: "ios:D", events: events, after: at(0))
    try check(phone.map(\.bundleId) == ["com.example.mail", "com.example.chat"] && phone[1].end == at(120),
              "Start und Ende gepaart, offener Start wartet: \(phone)")
    try check(resume == at(130), "weiter ab dem offenen Start")
    try check(ScreenTime.activities(device: "ios:D", events: events, after: at(60)).activities.count == 1,
              "schon übernommene Abschnitte werden nicht wiederholt")
    // Überlappung (Split View): A beginnt vor B und endet nach B; A darf beim zweiten Import nicht fehlen
    let early = [ScreenTime.Event(bundleId: "a", starting: true, time: at(0)),
                 ScreenTime.Event(bundleId: "b", starting: true, time: at(10)),
                 ScreenTime.Event(bundleId: "b", starting: false, time: at(20))]
    let first = ScreenTime.activities(device: "ios:D", events: early, after: at(0))
    let later = early + [ScreenTime.Event(bundleId: "a", starting: false, time: at(30))]
    let second = ScreenTime.activities(device: "ios:D", events: later, after: first.resumeFrom)
    try check(first.activities.map(\.bundleId) == ["b"] && Set(second.activities.map(\.bundleId)) == ["a", "b"],
              "überlappende App kommt beim nächsten Import (b doppelt, der Server verwirft es)")
    // Kaputte Protobuf-Länge (riesiger Varint) darf nicht abstürzen
    try check(ScreenTime.parseInFocus([0x32] + [UInt8](repeating: 0xFF, count: 9) + [0x01]) == nil, "kaputte Länge abgefangen")
    try check((try? ScreenTime.events(segb: Data("SEGX".utf8))) == nil, "fremde Datei wird abgelehnt")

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

    // Journal: nur Tagesdateien, nur geänderte
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent("rwt-journal-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: dir.appendingPathComponent("privat"), withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: dir) }
    let day = dir.appendingPathComponent("privat/2026-01-05.md")
    try "---\ndate: 2026-01-05\nsphere: privat\n---\n".write(to: day, atomically: true, encoding: .utf8)
    try "x".write(to: dir.appendingPathComponent("privat/notizen.md"), atomically: true, encoding: .utf8)
    let found = Journal.changedFiles(in: dir, sent: [:])
    try check(found.count == 1 && found[0].url.lastPathComponent == "2026-01-05.md", "nur Tagesdateien")
    let roundTrip = try isoDecoder.decode(State.self, from: isoEncoder.encode({
        var state = State(); state.journalSent = [found[0].url.path: found[0].modified]; return state
    }()))
    try check(Journal.changedFiles(in: dir, sent: roundTrip.journalSent).isEmpty,
              "gesendete Datei bleibt auch nach Speichern und Laden liegen")
    let legacy = try isoDecoder.decode(State.self, from: Data(#"{"biomeImportedUntil":{"x":"2026-01-05T00:00:00Z"}}"#.utf8))
    try check(legacy.biomeImportedUntil.count == 1 && legacy.journalSent.isEmpty, "alte Zustandsdatei bleibt lesbar")
}
