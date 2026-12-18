import Foundation
import Security

/// Der API-Token liegt im Schlüsselbund, nie in den UserDefaults.
/// Nach dem ersten Entsperren lesbar, damit Uploads auch im Hintergrund laufen.
enum TokenStore {
    private static let base: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "dev.rubeen.worktime.travel",
        kSecAttrAccount as String: "api-token",
    ]

    static func save(_ token: String?) {
        SecItemDelete(base as CFDictionary)
        guard let token, !token.isEmpty else { return }
        var item = base
        item[kSecValueData as String] = Data(token.utf8)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(item as CFDictionary, nil)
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
