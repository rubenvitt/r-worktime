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
        if core == nil { showWindow() }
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

    /// Ein Eintrag für Menü und Fenster; ohne action ist es reine Statusanzeige.
    private struct Entry {
        let title: String
        var action: Selector?
        var key = ""
        static let separator = Entry(title: "-")
    }

    private func entries() -> [Entry] {
        var list: [Entry] = []
        if let core {
            list.append(Entry(title: core.paused ? "Pausiert" : "Zeichnet auf"))
            list.append(Entry(title: "\(core.pendingCount) Aktivitäten noch nicht gesendet"))
            if core.gitEnabled {
                let repos = core.gitRepoCount.map { "\($0) Repos" } ?? "noch kein Lauf"
                list.append(Entry(title: "Git: \(repos), \(core.gitPendingCount) Ereignisse noch nicht gesendet"))
            }
            list.append(Entry(title: "Server: \(core.config.server)"))
        } else {
            list.append(Entry(title: "Nicht eingerichtet"))
        }
        if !AXIsProcessTrusted() {
            list.append(Entry(title: "Fenstertitel fehlen: Bedienungshilfen erlauben"))
        }
        list.append(.separator)
        list.append(Entry(title: "Server einrichten …", action: #selector(configure)))
        if let core {
            list.append(Entry(title: core.paused ? "Fortsetzen" : "Pausieren", action: #selector(togglePause)))
        }
        list.append(Entry(title: "Bedienungshilfen öffnen …", action: #selector(openAccessibility)))
        list.append(Entry(title: "Festplattenvollzugriff öffnen …", action: #selector(openFullDiskAccess)))
        list.append(Entry(title: "Diagnose schreiben", action: #selector(writeDiagnosis)))
        list.append(.separator)
        list.append(Entry(title: "Version \(updater.currentVersion) · \(updater.lastStatus)"))
        if updater.isEnabled {
            list.append(Entry(title: "Nach Updates suchen", action: #selector(checkForUpdates)))
        }
        list.append(Entry(title: "Beenden", action: #selector(quit), key: "q"))
        return list
    }

    // Menü bei jedem Öffnen neu aufbauen, damit der Status stimmt
    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        for entry in entries() {
            if entry.title == Entry.separator.title {
                menu.addItem(.separator())
                continue
            }
            let item = NSMenuItem(title: entry.title, action: entry.action, keyEquivalent: entry.key)
            item.target = self
            item.isEnabled = entry.action != nil
            menu.addItem(item)
        }
    }

    // MARK: Fenster – für ausgeblendete Menüleisten, geöffnet über Spotlight, Raycast oder Finder

    private var window: NSWindow?
    private var windowActions: [Selector] = []

    func applicationShouldHandleReopen(_: NSApplication, hasVisibleWindows _: Bool) -> Bool {
        showWindow()
        return false
    }

    private func showWindow() {
        if window == nil {
            let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 340, height: 300),
                                  styleMask: [.titled, .closable], backing: .buffered, defer: false)
            window.title = "R-Worktime Agent"
            window.isReleasedWhenClosed = false
            window.center()
            self.window = window
        }
        refreshWindow()
        NSApp.activate(ignoringOtherApps: true)
        window?.makeKeyAndOrderFront(nil)
    }

    private func refreshWindow() {
        guard let window else { return }
        windowActions = []
        let stack = NSStackView()
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 6
        stack.edgeInsets = NSEdgeInsets(top: 16, left: 20, bottom: 16, right: 20)
        for entry in entries() {
            if entry.title == Entry.separator.title {
                let line = NSBox()
                line.boxType = .separator
                stack.addArrangedSubview(line)
                line.widthAnchor.constraint(equalTo: stack.widthAnchor, constant: -40).isActive = true
            } else if let action = entry.action {
                let button = NSButton(title: entry.title, target: self, action: #selector(windowButton(_:)))
                button.tag = windowActions.count
                button.keyEquivalent = entry.key
                if !entry.key.isEmpty { button.keyEquivalentModifierMask = .command }
                windowActions.append(action)
                stack.addArrangedSubview(button)
            } else {
                stack.addArrangedSubview(label(entry.title))
            }
        }
        window.contentView = stack
        window.setContentSize(stack.fittingSize)
    }

    @objc private func windowButton(_ sender: NSButton) {
        perform(windowActions[sender.tag])
        refreshWindow()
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
        let gitRoots = NSTextField(string: (current?.git?.roots ?? []).joined(separator: ", "))
        gitRoots.placeholderString = "leer = aus, z. B. ~/dev"
        let stack = NSStackView(views: [label("Server"), server, label("API-Token (Einstellungen → Erfassung & API)"), token, titles, screenTime,
                                        label("Git-Aktivität aus diesen Ordnern (mit Komma getrennt)"), gitRoots])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.frame = NSRect(x: 0, y: 0, width: 360, height: 220)
        [server, token, gitRoots].forEach { $0.widthAnchor.constraint(equalToConstant: 360).isActive = true }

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
            // Vom bisherigen Stand ausgehen: der Abschnitt git wird sonst von Hand gepflegt
            var updated = current ?? Config(server: address)
            updated.server = address
            updated.sendTitles = titles.state == .on
            updated.importScreenTime = screenTime.state == .on
            let roots = gitRoots.stringValue.split(separator: ",")
                .map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
            if !roots.isEmpty || updated.git != nil {
                var git = updated.git ?? GitConfig()
                git.roots = roots
                updated.git = git
            }
            try updated.save()
            if core == nil {
                startCore()
                refreshWindow()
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
        refreshWindow()  // auch wenn die Aktion aus dem Menü kam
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
