import Foundation
import Security

/// Der API-Token liegt im Schlüsselbund, nie in einer Datei.
enum TokenStore {
    private static let base: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "dev.rubeen.r-worktime-agent",
        kSecAttrAccount as String: "api-token",
    ]

    static func save(_ token: String) throws {
        SecItemDelete(base as CFDictionary)
        var item = base
        item[kSecValueData as String] = Data(token.utf8)
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecSuccess else {
            throw AgentError("Schlüsselbund: Speichern fehlgeschlagen (\(status))")
        }
    }

    static func load() -> String? {
        var query = base
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }
}
