import AppKit
import ApplicationServices

/// Liest App, Fenstertitel und Browser-URL im Vordergrund.
struct MacSampler {
    /// Wie Timing: nach 3 Minuten ohne Eingabe gilt der Mac als untätig.
    var idleThreshold: TimeInterval = 180
    var sendTitles = true

    /// Sekunden seit der letzten Maus- oder Tastatureingabe.
    func idleSeconds() -> TimeInterval {
        // ~0 = kCGAnyInputEventType
        CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: CGEventType(rawValue: ~0)!)
    }

    func sample() -> Sample? {
        guard let app = NSWorkspace.shared.frontmostApplication else { return nil }
        let bundleId = app.bundleIdentifier
        let name = app.localizedName ?? bundleId ?? "Unbekannt"
        guard sendTitles else { return Sample(bundleId: bundleId, appName: name, title: nil, path: nil) }
        return Sample(bundleId: bundleId, appName: name,
                      title: windowTitle(pid: app.processIdentifier),
                      path: bundleId.flatMap(browserURL))
    }

    /// Braucht die Berechtigung „Bedienungshilfen“; ohne sie nil.
    private func windowTitle(pid: pid_t) -> String? {
        guard AXIsProcessTrusted() else { return nil }
        let app = AXUIElementCreateApplication(pid)
        var window: CFTypeRef?
        guard AXUIElementCopyAttributeValue(app, kAXFocusedWindowAttribute as CFString, &window) == .success,
              let window else { return nil }
        var title: CFTypeRef?
        guard AXUIElementCopyAttributeValue(window as! AXUIElement, kAXTitleAttribute as CFString, &title) == .success
        else { return nil }
        let text = (title as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        return text?.isEmpty == false ? text : nil
    }

    private static let chromium: Set<String> = [
        "com.google.Chrome", "company.thebrowser.Browser", "com.microsoft.edgemac",
        "com.brave.Browser", "com.vivaldi.Vivaldi",
    ]

    /// Fragt per AppleScript; macOS fragt beim ersten Mal pro Browser nach der Erlaubnis.
    private func browserURL(bundleId: String) -> String? {
        let source: String
        if bundleId == "com.apple.Safari" {
            source = #"tell application id "com.apple.Safari" to get URL of front document"#
        } else if Self.chromium.contains(bundleId) {
            source = #"tell application id "\#(bundleId)" to get URL of active tab of front window"#
        } else {
            return nil
        }
        var error: NSDictionary?
        let url = NSAppleScript(source: source)?.executeAndReturnError(&error).stringValue
        return error == nil ? url : nil
    }
}
