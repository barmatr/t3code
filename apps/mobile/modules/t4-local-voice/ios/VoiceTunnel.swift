import Foundation
import Network

/// Gives Network.framework a TCP stream without exposing TLS or its verification to the relay.
final class VoiceTunnel: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
  private let queue: DispatchQueue
  private let url: URL
  private let ready: (NWEndpoint.Port) -> Void
  private let failed: () -> Void
  private var listener: NWListener?
  private var peer: NWConnection?
  private var session: URLSession?
  private var webSocket: URLSessionWebSocketTask?
  private var closed = false

  init(url: URL, queue: DispatchQueue, ready: @escaping (NWEndpoint.Port) -> Void,
       failed: @escaping () -> Void) {
    self.url = url
    self.queue = queue
    self.ready = ready
    self.failed = failed
  }

  func start() throws {
    let parameters = NWParameters.tcp
    parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
    let listener = try NWListener(using: parameters)
    self.listener = listener
    listener.stateUpdateHandler = { [weak self, weak listener] state in
      guard let self, !closed else { return }
      switch state {
      case .ready: if let port = listener?.port { ready(port) }
      case .failed: fail()
      default: break
      }
    }
    listener.newConnectionHandler = { [weak self] connection in
      guard let self, !closed, peer == nil else { return connection.cancel() }
      self.listener?.cancel()
      self.listener = nil
      open(connection)
    }
    listener.start(queue: queue)
  }

  func close() {
    guard !closed else { return }
    closed = true
    listener?.cancel()
    peer?.cancel()
    webSocket?.cancel(with: .normalClosure, reason: nil)
    session?.invalidateAndCancel()
    listener = nil
    peer = nil
    webSocket = nil
    session = nil
  }

  private func fail() {
    guard !closed else { return }
    close()
    failed()
  }

  private func open(_ connection: NWConnection) {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpShouldSetCookies = false
    configuration.urlCache = nil
    configuration.urlCredentialStorage = nil
    configuration.timeoutIntervalForRequest = 12
    configuration.timeoutIntervalForResource = 640
    let session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
    let webSocket = session.webSocketTask(with: url)
    webSocket.maximumMessageSize = 128 * 1024
    self.peer = connection
    self.session = session
    self.webSocket = webSocket
    connection.stateUpdateHandler = { [weak self] state in
      switch state {
      case .failed, .cancelled: self?.fail()
      default: break
      }
    }
    connection.start(queue: queue)
    webSocket.resume()
    pumpToMac()
    pumpToPhone()
  }

  private func pumpToMac() {
    peer?.receive(minimumIncompleteLength: 1, maximumLength: 64 * 1024) { [weak self] data, _, eof, error in
      guard let self, !closed, let webSocket, error == nil, !eof else { return self?.fail() ?? () }
      guard let data, !data.isEmpty else { return pumpToMac() }
      webSocket.send(.data(data)) { [weak self] error in
        self?.queue.async { [weak self] in
          guard let self, !closed else { return }
          if error != nil { fail() } else { pumpToMac() }
        }
      }
    }
  }

  private func pumpToPhone() {
    webSocket?.receive { [weak self] result in
      self?.queue.async { [weak self] in
        guard let self, !closed, let peer else { return }
        guard case .success(.data(let data)) = result, !data.isEmpty else { return fail() }
        peer.send(content: data, completion: .contentProcessed { [weak self] error in
          guard let self, !closed else { return }
          if error != nil { fail() } else { pumpToPhone() }
        })
      }
    }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask,
                  willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                  completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
    completionHandler(nil)
  }
}
