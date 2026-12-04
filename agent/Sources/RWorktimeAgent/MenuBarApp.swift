import AppKit
import ApplicationServices
import ServiceManagement

/// Menüleisten-App: zeichnet auf, sobald Server und Token eingerichtet sind, und aktualisiert sich selbst.
final class MenuBarApp: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private var statusItem: NSStatusItem!
    private var core: AgentCore?
    private let updater = Updater(
        currentVersion: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0.0.0"
    )

    func applicationDidFinishLaunching(_: Notification) {
        try? Paths.ensure()
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        statusItem.button?.image = NSImage(systemSymbolName: "timer", accessibilityDescription: "r-worktime")
        let menu = NSMenu()
        menu.delegate = self
        statusItem.menu = menu

        registerLoginItem()
        updater.beforeRelaunch = { [weak self] in self?.core?.finishCurrent() }
        updater.startSchedule()
        startCore()
    }

    func applicationWillTerminate(_: Notification) {
        core?.finishCurrent()
    }

    private func startCore() {
        guard core == nil, let config = try? Config.load(), TokenStore.load() != nil else { return }
        let core = AgentCore(config: config)
        core.start()
        self.core = core
    }

    private func registerLoginItem() {
        guard Bundle.main.bundleURL.pathExtension == "app",
              SMAppService.mainApp.status != .enabled else { return }
        do {
            try SMAppService.mainApp.register()
        } catch {
            log("Anmeldeobjekt nicht registriert: \(error)")
        }
    }

    // Menü bei jedem Öffnen neu aufbauen, damit der Status stimmt
    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        let version = updater.currentVersion
        if let core {
            menu.addItem(info(core.paused ? "Pausiert" : "Zeichnet auf"))
            menu.addItem(info("\(core.pendingCount) Aktivitäten noch nicht gesendet"))
            menu.addItem(info("Server: \(core.config.server)"))
        } else {
            menu.addItem(info("Nicht eingerichtet"))
        }
        if !AXIsProcessTrusted() {
            menu.addItem(info("Fenstertitel fehlen: Bedienungshilfen erlauben"))
        }
        menu.addItem(.separator())
        menu.addItem(item("Server einrichten …", #selector(configure)))
        if let core {
            menu.addItem(item(core.paused ? "Fortsetzen" : "Pausieren", #selector(togglePause)))
        }
        menu.addItem(item("Bedienungshilfen öffnen …", #selector(openAccessibility)))
        menu.addItem(item("Festplattenvollzugriff öffnen …", #selector(openFullDiskAccess)))
        menu.addItem(item("Diagnose schreiben", #selector(writeDiagnosis)))
        menu.addItem(.separator())
        menu.addItem(info("Version \(version) · \(updater.lastStatus)"))
        if updater.isEnabled {
            menu.addItem(item("Nach Updates suchen", #selector(checkForUpdates)))
        }
        menu.addItem(item("Beenden", #selector(quit), key: "q"))
    }

    private func info(_ title: String) -> NSMenuItem {
        let item = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        item.isEnabled = false
        return item
    }

    private func item(_ title: String, _ action: Selector, key: String = "") -> NSMenuItem {
        let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
        item.target = self
        return item
    }

    @objc private func configure() {
        let current = try? Config.load()
        let server = NSTextField(string: current?.server ?? "https://")
        let token = NSSecureTextField(string: "")
        token.placeholderString = TokenStore.load() == nil ? "rwt_…" : "leer lassen = bisheriger Token"
        let titles = NSButton(checkboxWithTitle: "Fenstertitel und URLs senden", target: nil, action: nil)
        titles.state = current?.sendTitles ?? true ? .on : .off
        let screenTime = NSButton(checkboxWithTitle: "Bildschirmzeit anderer Geräte übernehmen", target: nil, action: nil)
        screenTime.state = current?.importScreenTime ?? true ? .on : .off
        let stack = NSStackView(views: [label("Server"), server, label("API-Token (Einstellungen → Erfassung & API)"), token, titles, screenTime])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.frame = NSRect(x: 0, y: 0, width: 360, height: 170)
        [server, token].forEach { $0.widthAnchor.constraint(equalToConstant: 360).isActive = true }

        let alert = NSAlert()
        alert.messageText = "r-worktime einrichten"
        alert.accessoryView = stack
        alert.addButton(withTitle: "Speichern")
        alert.addButton(withTitle: "Abbrechen")
        NSApp.activate(ignoringOtherApps: true)
        alert.window.initialFirstResponder = server
        guard alert.runModal() == .alertFirstButtonReturn else { return }

        do {
            let address = server.stringValue.trimmingCharacters(in: .whitespaces)
            guard let url = URL(string: address), url.scheme == "https" || url.host == "localhost" else {
                throw AgentError("Server muss mit https:// beginnen")
            }
            let newToken = token.stringValue.trimmingCharacters(in: .whitespaces)
            if !newToken.isEmpty {
                guard newToken.hasPrefix("rwt_") else { throw AgentError("Token beginnt mit rwt_") }
                try TokenStore.save(newToken)
            }
            guard TokenStore.load() != nil else { throw AgentError("Token fehlt") }
            try Config(server: address, sendTitles: titles.state == .on,
                       importScreenTime: screenTime.state == .on).save()
            if core == nil {
                startCore()
            } else {
                // Neustart statt Austausch: ein laufender Upload darf den neuen Token nicht an den alten Server schicken
                relaunchApp()
            }
        } catch {
            let failure = NSAlert()
            failure.messageText = "Nicht gespeichert"
            failure.informativeText = "\(error)"
            failure.runModal()
        }
    }

    private func label(_ text: String) -> NSTextField {
        NSTextField(labelWithString: text)
    }

    @objc private func togglePause() {
        core?.paused.toggle()
    }

    @objc private func openAccessibility() {
        // Fügt die App zur Liste hinzu, falls sie dort noch fehlt
        _ = AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue(): true] as CFDictionary)
        openSettings("Privacy_Accessibility")
    }

    @objc private func openFullDiskAccess() {
        openSettings("Privacy_AllFiles")
    }

    private func openSettings(_ anchor: String) {
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?\(anchor)") {
            NSWorkspace.shared.open(url)
        }
    }

    /// Wie `doctor`, aber mit den Berechtigungen der App statt des Terminals.
    @objc private func writeDiagnosis() {
        do {
            try doctor()
            NSWorkspace.shared.activateFileViewerSelecting([Paths.doctor])
        } catch {
            log("Diagnose: \(error)")
        }
    }

    @objc private func checkForUpdates() {
        updater.check()
    }

    @objc private func quit() {
        NSApp.terminate(nil)
    }
}

func runMenuBarApp() -> Never {
    try? Paths.ensure()
    let logFile = Paths.logs.appendingPathComponent("agent.log")
    // shortcut: keine Rotation, Datei beginnt nur über 5 MB neu
    let size = (try? FileManager.default.attributesOfItem(atPath: logFile.path)[.size] as? Int) ?? 0
    freopen(logFile.path, size > 5_000_000 ? "w" : "a", stdout)
    let app = NSApplication.shared
    let delegate = MenuBarApp()
    app.delegate = delegate
    app.setActivationPolicy(.accessory)
    withExtendedLifetime(delegate) { app.run() }
    exit(0)
}
