import Foundation

/// Einstellungen der App. Server-Adresse und Gerätename in den UserDefaults,
/// der Token im Schlüsselbund.
enum Settings {
    private static let defaults = UserDefaults.standard

    static var server: String {
        get { defaults.string(forKey: "server") ?? "" }
        set { defaults.set(newValue.trimmingCharacters(in: .whitespacesAndNewlines), forKey: "server") }
    }

    /// Name des Geräts beim Server (iOS verrät den echten Namen nicht mehr).
    static var device: String {
        get { defaults.string(forKey: "device") ?? "iPhone" }
        set {
            let trimmed = newValue.trimmingCharacters(in: .whitespacesAndNewlines)
            defaults.set(trimmed.isEmpty ? "iPhone" : trimmed, forKey: "device")
        }
    }

    static var recording: Bool {
        get { defaults.bool(forKey: "recording") }
        set { defaults.set(newValue, forKey: "recording") }
    }

    /// Bis wohin Core Motion schon abgefragt wurde.
    static var motionQueriedUntil: Date? {
        get { defaults.object(forKey: "motionQueriedUntil") as? Date }
        set { defaults.set(newValue, forKey: "motionQueriedUntil") }
    }

    static var lastUpload: Date? {
        get { defaults.object(forKey: "lastUpload") as? Date }
        set { defaults.set(newValue, forKey: "lastUpload") }
    }

    static var lastUploadError: String? {
        get { defaults.string(forKey: "lastUploadError") }
        set { defaults.set(newValue, forKey: "lastUploadError") }
    }

    static var movementURL: URL? {
        var base = server
        while base.hasSuffix("/") { base.removeLast() }
        guard base.hasPrefix("https://") || base.hasPrefix("http://") else { return nil }
        return URL(string: base + "/api/tracking/movement")
    }

    static var isConfigured: Bool { movementURL != nil && TokenStore.load() != nil }
}
