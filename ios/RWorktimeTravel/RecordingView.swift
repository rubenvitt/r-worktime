import CoreLocation
import SwiftUI

struct RecordingView: View {
    @Bindable var recorder: Recorder
    @State private var showSettings = !Settings.isConfigured

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Toggle("Reisen aufzeichnen", isOn: Binding(
                        get: { recorder.recording },
                        set: { recorder.setRecording($0) }
                    ))
                    if recorder.recording, recorder.authorization != .authorizedAlways {
                        permissionHint
                    }
                } footer: {
                    Text("Die App merkt sich, wo du warst und wie du unterwegs warst, und schickt das an r-worktime. Daraus werden dort Fahrten, Zug- und Flugreisen.")
                }

                Section("Status") {
                    LabeledContent("GPS", value: recorder.precise ? "genau (unterwegs)" : "sparsam")
                    LabeledContent("Wartet auf Versand", value: "\(recorder.pending)")
                    LabeledContent("Letzter Punkt", value: recorder.lastPoint.map { $0.time.formatted(date: .omitted, time: .shortened) } ?? "–")
                    LabeledContent("Letzter Versand", value: lastUploadText)
                    if let error = Settings.lastUploadError {
                        Text(error).font(.footnote).foregroundStyle(.red)
                    }
                    Button("Jetzt senden") { recorder.uploadNow() }
                        .disabled(!Settings.isConfigured)
                }
                .id(recorder.revision)
            }
            .navigationTitle("Aufzeichnung")
            .toolbar {
                Button {
                    showSettings = true
                } label: {
                    Image(systemName: "gearshape")
                }
                .accessibilityLabel("Einstellungen")
            }
            .sheet(isPresented: $showSettings) {
                SettingsView { showSettings = false }
            }
        }
    }

    private var lastUploadText: String {
        Settings.lastUpload.map { $0.formatted(.relative(presentation: .named)) } ?? "noch nie"
    }

    @ViewBuilder private var permissionHint: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Für Fahrten im Hintergrund braucht die App „Standort: Immer“.")
                .font(.footnote)
            if recorder.authorization == .authorizedWhenInUse || recorder.authorization == .notDetermined {
                Button("Erlauben") { recorder.requestAlways() }
            } else {
                Button("In den Einstellungen öffnen") {
                    if let url = URL(string: UIApplication.openSettingsURLString) {
                        UIApplication.shared.open(url)
                    }
                }
            }
        }
    }
}

struct SettingsView: View {
    var done: () -> Void
    @State private var server = Settings.server
    @State private var token = ""
    @State private var device = Settings.device
    private let hasToken = TokenStore.load() != nil

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("https://worktime.example.de", text: $server)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                } header: {
                    Text("Server")
                }
                Section {
                    SecureField(hasToken ? "gespeichert, zum Ändern neu eingeben" : "API-Token", text: $token)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                } header: {
                    Text("API-Token")
                } footer: {
                    Text("In r-worktime unter Einstellungen → Erfassung & API → API-Tokens anlegen und hier einfügen.")
                }
                Section {
                    TextField("iPhone", text: $device)
                } header: {
                    Text("Gerätename")
                } footer: {
                    Text("So erscheint dieses Gerät in r-worktime.")
                }
            }
            .navigationTitle("Einstellungen")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Fertig") {
                        Settings.server = server
                        Settings.device = device
                        let trimmed = token.trimmingCharacters(in: .whitespacesAndNewlines)
                        if !trimmed.isEmpty { TokenStore.save(trimmed) }
                        done()
                    }
                }
            }
        }
    }
}
