import Foundation

/// Was gerade im Vordergrund ist.
struct Sample: Equatable {
    let bundleId: String?
    let appName: String
    let title: String?
    let path: String?
}

/// Abgeschlossene Aktivität, so wie der Server sie annimmt.
struct Activity: Codable, Equatable {
    let device: String
    let start: Date
    let end: Date
    let bundleId: String?
    let appName: String
    let title: String?
    let path: String?
}

/// Fasst gleiche aufeinanderfolgende Proben zu Aktivitäten zusammen.
/// Reine Logik ohne Systemzugriff, damit `selftest` sie prüfen kann.
struct Recorder {
    let device: String
    /// Längere Lücke zwischen zwei Proben (Ruhezustand) beendet die Aktivität beim letzten Sehen.
    let maxGap: TimeInterval
    /// Lange Aktivitäten werden geteilt, damit sie zeitnah beim Server ankommen.
    let splitAfter: TimeInterval
    /// So weit kann die Untätigkeits-Erkennung zurückdatieren; dieser Teil bleibt beim Teilen offen.
    let holdBack: TimeInterval

    private var current: (sample: Sample, start: Date, lastSeen: Date)?

    init(device: String, maxGap: TimeInterval = 30, splitAfter: TimeInterval = 300,
         holdBack: TimeInterval = 180) {
        self.device = device
        self.maxGap = maxGap
        self.splitAfter = splitAfter
        self.holdBack = holdBack
    }

    /// `sample == nil` heißt untätig; `now` ist dann der Zeitpunkt der letzten Eingabe.
    mutating func observe(_ sample: Sample?, at now: Date) -> [Activity] {
        var closed: [Activity] = []
        if let cur = current {
            let gap = now.timeIntervalSince(cur.lastSeen) > maxGap
            if gap || sample != cur.sample {
                closed += close(cur, at: gap ? cur.lastSeen : now)
                current = nil
            } else if now.timeIntervalSince(cur.start) >= splitAfter + holdBack {
                // Nur bis vor das Fenster teilen, in dem Untätigkeit noch rückdatiert werden kann
                let cut = now.addingTimeInterval(-holdBack)
                closed += close(cur, at: cut)
                current = (cur.sample, cut, now)
                return closed
            } else {
                current = (cur.sample, cur.start, now)
                return closed
            }
        }
        if let sample { current = (sample, now, now) }
        return closed
    }

    /// Schließt die laufende Aktivität, z. B. beim Beenden.
    mutating func finish(at now: Date) -> [Activity] {
        guard let cur = current else { return [] }
        current = nil
        return close(cur, at: min(now, cur.lastSeen.addingTimeInterval(maxGap)))
    }

    private func close(_ cur: (sample: Sample, start: Date, lastSeen: Date), at end: Date) -> [Activity] {
        // Unter einer Sekunde lohnt nicht
        guard end.timeIntervalSince(cur.start) >= 1 else { return [] }
        return [Activity(device: device, start: cur.start, end: end, bundleId: cur.sample.bundleId?.clipped(300),
                         appName: cur.sample.appName.clipped(300), title: cur.sample.title?.clipped(2000),
                         path: cur.sample.path?.clipped(4000))]
    }
}

extension String {
    /// Auf die Feldgrenzen der API kürzen, damit ein langer Titel keinen Stapel scheitern lässt.
    func clipped(_ max: Int) -> String {
        count > max ? String(prefix(max)) : self
    }
}
