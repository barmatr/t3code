import Foundation
import Security

struct VoiceIdentityStore {
  let environment: String

  private var query: [String: Any] {
    [kSecClass as String: kSecClassGenericPassword,
     kSecAttrService as String: "T4.LocalVoice.Pairing.v1",
     kSecAttrAccount as String: environment,
     kSecAttrSynchronizable as String: false]
  }

  func read() throws -> VoiceIdentity? {
    var query = self.query
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let value = result as? Data, (64...112).contains(value.count) else {
      throw VoiceWireFailure.unavailable
    }
    let name = value.count > 64 ? String(data: value.dropFirst(64), encoding: .utf8) : nil
    return VoiceIdentity(fingerprint: Data(value.prefix(32)), token: value.subdata(in: 32..<64), volume: name)
  }

  func save(_ identity: VoiceIdentity) throws {
    var query = self.query
    query[kSecValueData as String] = identity.fingerprint + identity.token + Data((identity.volume ?? "").utf8)
    query[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    guard SecItemAdd(query as CFDictionary, nil) == errSecSuccess else {
      throw VoiceWireFailure.unavailable
    }
  }

  func clear() throws {
    let status = SecItemDelete(query as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else {
      throw VoiceWireFailure.unavailable
    }
  }
}
