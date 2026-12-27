import CryptoKit
import Foundation
import Network
import Security

struct VoiceIdentity {
  let fingerprint: Data
  let token: Data
  let volume: String?
}

enum VoiceWireEvent {
  case association(String)
  case paired(String)
  case authorized(String)
  case frame(UInt8, Data)
  case failed(VoiceWireFailure)
}

enum VoiceWireFailure: Error {
  case unavailable, ssd(String), disk, build
}

final class VoiceWire: @unchecked Sendable {
  private enum Phase { case new, waiting, comparing, confirmed, storing, acknowledging, authorized, ready, closed }
  private let queue: DispatchQueue
  private let identity: VoiceIdentity?
  private let storeIdentity: (VoiceIdentity) throws -> Void
  private let clearIdentity: () throws -> Void
  private let event: (VoiceWireEvent) -> Void
  private var phase = Phase.new
  private var tunnel: VoiceTunnel?
  private var connection: NWConnection?
  private var fingerprint: Data?
  private var proposedToken: Data?
  private var associationVolume: String?
  private var buffer = Data()
  private var deadline: DispatchWorkItem?
  private var pendingWrites = 0

  private static let signature = Data("T4FR/1".utf8)

  init(queue: DispatchQueue, identity: VoiceIdentity?, storeIdentity: @escaping (VoiceIdentity) throws -> Void,
       clearIdentity: @escaping () throws -> Void = {},
       event: @escaping (VoiceWireEvent) -> Void) {
    self.queue = queue
    self.identity = identity
    self.storeIdentity = storeIdentity
    self.clearIdentity = clearIdentity
    self.event = event
  }

  func start(baseURL: URL, port: UInt16) {
    guard phase == .new, port != 0, var url = URLComponents(url: baseURL, resolvingAgainstBaseURL: false),
          url.host != nil, url.user == nil, url.password == nil, url.fragment == nil,
          url.path.hasSuffix("/api/preview/tunnel"),
          url.queryItems?.filter({ $0.name == "wsTicket" && !($0.value ?? "").isEmpty }).count == 1,
          url.queryItems?.contains(where: { $0.name == "port" }) == false else { return fail() }
    #if os(macOS)
    let isolated = url.scheme == "ws" && url.host == "127.0.0.1"
    #else
    let isolated = false
    #endif
    guard url.scheme == "wss" || isolated else { return fail() }
    url.queryItems?.append(URLQueryItem(name: "port", value: String(port)))
    guard let endpoint = url.url else { return fail() }
    phase = .waiting
    setDeadline(seconds: 12)
    let tunnel = VoiceTunnel(url: endpoint, queue: queue, ready: { [weak self] in self?.connect($0) },
                             failed: { [weak self] in self?.fail() })
    self.tunnel = tunnel
    do { try tunnel.start() } catch { fail() }
  }

  func confirm() {
    guard phase == .comparing else { return }
    phase = .confirmed
    send(227)
  }

  func sendVoice(_ type: UInt8, _ body: Data = Data()) {
    guard phase == .ready, [1, 2, 3, 4, 5].contains(type), body.count == (type == 1 ? 960 : 0) else { return }
    send(type, body)
  }

  func close() {
    guard phase != .closed else { return }
    phase = .closed
    deadline?.cancel()
    connection?.cancel()
    tunnel?.close()
    connection = nil
    tunnel = nil
    buffer.removeAll()
    proposedToken = nil
    associationVolume = nil
  }

  private func connect(_ port: NWEndpoint.Port) {
    guard phase == .waiting else { return }
    let tls = NWProtocolTLS.Options()
    let settings = tls.securityProtocolOptions
    sec_protocol_options_set_min_tls_protocol_version(settings, .TLSv13)
    sec_protocol_options_set_max_tls_protocol_version(settings, .TLSv13)
    sec_protocol_options_set_tls_resumption_enabled(settings, false)
    sec_protocol_options_set_tls_tickets_enabled(settings, false)
    sec_protocol_options_set_tls_server_name(settings, "t4-voice.localhost")
    sec_protocol_options_set_verify_block(settings, { [weak self] _, trust, verified in
      guard let self, phase == .waiting,
            let chain = SecTrustCopyCertificateChain(sec_trust_copy_ref(trust).takeRetainedValue()) as? [SecCertificate],
            let leaf = chain.first else { return verified(false) }
      let fingerprint = Data(SHA256.hash(data: SecCertificateCopyData(leaf) as Data))
      self.fingerprint = fingerprint
      verified(identity == nil || identity?.fingerprint == fingerprint)
    }, queue)
    let tcp = NWProtocolTCP.Options()
    tcp.noDelay = true
    let connection = NWConnection(host: "127.0.0.1", port: port, using: NWParameters(tls: tls, tcp: tcp))
    self.connection = connection
    connection.stateUpdateHandler = { [weak self] state in
      guard let self else { return }
      switch state {
      case .ready:
        guard phase == .waiting, fingerprint != nil else { return fail() }
        if let identity { send(225, identity.token) } else { send(224) }
        receive()
      case .failed, .cancelled: fail()
      default: break
      }
    }
    connection.start(queue: queue)
  }

  private func receive() {
    connection?.receive(minimumIncompleteLength: 1, maximumLength: 32 * 1024) { [weak self] data, _, eof, error in
      guard let self, phase != .closed else { return }
      if let data { buffer.append(data) }
      do {
        while phase != .closed, buffer.count >= 3 {
          let start = buffer.startIndex
          let length = Int(buffer[start + 1]) * 256 + Int(buffer[start + 2])
          guard length <= 7680 else { throw VoiceWireFailure.unavailable }
          if buffer.count < length + 3 { break }
          let type = buffer[start]
          let payload = buffer.subdata(in: start + 3..<start + 3 + length)
          buffer.removeFirst(length + 3)
          try handle(type, payload)
        }
      } catch let failure as VoiceWireFailure { return fail(failure) }
      catch { return fail() }
      if phase == .closed { return }
      if eof || error != nil { fail() } else { receive() }
    }
  }

  private func handle(_ type: UInt8, _ body: Data) throws {
    if type == 230 {
      guard phase == .authorized || phase == .ready, let reason = String(data: body, encoding: .utf8) else {
        throw VoiceWireFailure.unavailable
      }
      if reason.hasPrefix("ssd:"), let name = Self.volumeName(Data(reason.dropFirst(4).utf8)) {
        throw VoiceWireFailure.ssd(name)
      }
      if reason == "disque" { throw VoiceWireFailure.disk }
      if reason == "build" { throw VoiceWireFailure.build }
      throw VoiceWireFailure.unavailable
    }
    switch (phase, type) {
    case (.waiting, 226):
      guard body.isEmpty, identity == nil, let code = pairingCode() else { throw VoiceWireFailure.unavailable }
      phase = .comparing
      setDeadline(seconds: 600)
      event(.association(code))
    case (.confirmed, 228):
      guard body.count == 32 else { throw VoiceWireFailure.unavailable }
      proposedToken = body
      phase = .storing
    case (.storing, 229):
      guard let name = Self.volumeName(body), let fingerprint, let token = proposedToken else {
        throw VoiceWireFailure.unavailable
      }
      try storeIdentity(VoiceIdentity(fingerprint: fingerprint, token: token, volume: name))
      associationVolume = name
      proposedToken = nil
      phase = .acknowledging
      send(231)
    case (.acknowledging, 232):
      guard body.isEmpty, let name = associationVolume else { throw VoiceWireFailure.unavailable }
      close()
      event(.paired(name))
    case (.waiting, 233):
      guard body.isEmpty, identity != nil else { throw VoiceWireFailure.unavailable }
      try clearIdentity()
      throw VoiceWireFailure.unavailable
    case (.waiting, 229):
      guard identity != nil, let name = Self.volumeName(body) else {
        throw VoiceWireFailure.unavailable
      }
      phase = .authorized
      setDeadline(seconds: 300)
      event(.authorized(name))
      send(0, Self.signature)
    case (.authorized, 128):
      guard body == Self.signature else { throw VoiceWireFailure.unavailable }
      phase = .ready
      event(.frame(type, body))
    case (.ready, 129):
      guard !body.isEmpty, body.count.isMultiple(of: 2) else { throw VoiceWireFailure.unavailable }
      event(.frame(type, body))
    case (.ready, 130), (.ready, 133):
      guard body.isEmpty else { throw VoiceWireFailure.unavailable }
      event(.frame(type, body))
    case (.authorized, 131), (.ready, 131):
      guard let state = String(data: body, encoding: .utf8),
            ["loading", "thinking", "speaking", "muted", "listening", "error"].contains(state) else {
        throw VoiceWireFailure.unavailable
      }
      event(.frame(type, body))
    case (.ready, 132):
      guard body.isEmpty else { throw VoiceWireFailure.unavailable }
      close()
      event(.frame(type, body))
    default: throw VoiceWireFailure.unavailable
    }
  }

  private static func volumeName(_ body: Data) -> String? {
    guard (1...48).contains(body.count), let value = String(data: body, encoding: .utf8),
          !value.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains) else { return nil }
    return value
  }

  private func pairingCode() -> String? {
    guard let metadata = connection?.metadata(definition: NWProtocolTLS.definition) as? NWProtocolTLS.Metadata else {
      return nil
    }
    return T4VoicePairingCode(metadata.securityProtocolMetadata)
  }

  private func send(_ type: UInt8, _ body: Data = Data()) {
    guard phase != .closed, let connection, pendingWrites < 12 else { return fail() }
    let length = body.count
    pendingWrites += 1
    connection.send(content: Data([type, UInt8(length >> 8), UInt8(length & 255)]) + body,
                    completion: .contentProcessed { [weak self] error in
      guard let self else { return }
      pendingWrites -= 1
      if error != nil { fail() }
    })
  }

  private func setDeadline(seconds: Int) {
    deadline?.cancel()
    let deadline = DispatchWorkItem { [weak self] in self?.fail() }
    self.deadline = deadline
    queue.asyncAfter(deadline: .now() + .seconds(seconds), execute: deadline)
  }

  private func fail(_ error: VoiceWireFailure = .unavailable) {
    guard phase != .closed else { return }
    close()
    event(.failed(error))
  }
}
