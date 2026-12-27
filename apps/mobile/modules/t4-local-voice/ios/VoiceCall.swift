import Foundation

/// Capture requires a live screen even if React Native cannot call the stop command.
struct VoiceScreenLease {
  private var renewedAt: UInt64?

  mutating func renew(now: UInt64 = DispatchTime.now().uptimeNanoseconds) {
    renewedAt = now
  }

  func isCurrent(now: UInt64 = DispatchTime.now().uptimeNanoseconds) -> Bool {
    guard let renewedAt, now >= renewedAt else { return false }
    return now - renewedAt < 600_000_000
  }
}

#if os(iOS)
import AVFAudio
import UIKit

final class VoiceCall: @unchecked Sendable {
  private let queue = DispatchQueue(label: "com.t4.local-voice")
  private let emit: ([String: Any]) -> Void
  private var id: Int?
  private var wire: VoiceWire?
  private var audio: VoiceAudio?
  private var observations = [NSObjectProtocol]()
  private var deadline: DispatchWorkItem?
  private var ping: DispatchSourceTimer?
  private var screenWatchdog: DispatchSourceTimer?
  private var screenLease = VoiceScreenLease()
  private var screenRenewed = false
  private var active = false
  private var askingPermission = false
  private var permissionGranted = false
  private var ready = false
  private var muted = false
  private var associationPending = false
  private var authorized = false
  private var knownVolume: String?
  private var cutting = false
  private var takingFirstSound = false
  private var activity = VoiceActivity()

  init(emit: @escaping ([String: Any]) -> Void) {
    self.emit = emit
  }

  func start(id: Int, environment: String, url: URL, port: UInt16, foreground: Bool) {
    queue.async { [self] in
      guard self.id == nil, foreground else { return self.emit(["id": id, "state": "unavailable"]) }
      self.id = id
      self.active = foreground
      self.observeLifecycle()
      self.watchScreen()
      do {
        let store = VoiceIdentityStore(environment: environment)
        let identity = try store.read()
        self.knownVolume = identity?.volume
        let wire = VoiceWire(queue: self.queue, identity: identity, storeIdentity: store.save,
                             clearIdentity: store.clear) { [weak self] event in
          self?.receive(event)
        }
        self.wire = wire
        self.report("connecting")
        wire.start(baseURL: url, port: port)
      } catch {
        self.finish("unavailable")
      }
    }
  }

  func confirm(id: Int) {
    queue.async {
      guard self.id == id, self.associationPending else { return }
      self.wire?.confirm()
      self.report("confirming")
    }
  }

  func leaveScreen(id: Int) {
    queue.async { if self.id == id, !self.associationPending { self.finish("ended") } }
  }

  func renewScreen(id: Int) {
    queue.async {
      guard self.id == id else { return }
      self.screenRenewed = true
      self.screenLease.renew()
      self.startAudioIfReady()
    }
  }

  func stop(id: Int?, completion: (@Sendable () -> Void)? = nil) {
    queue.async {
      if id == nil || self.id == id { self.finish("ended") }
      completion?()
    }
  }

  private func watchScreen() {
    screenLease.renew()
    let timer = DispatchSource.makeTimerSource(queue: queue)
    timer.schedule(deadline: .now() + .milliseconds(100), repeating: .milliseconds(100))
    timer.setEventHandler { [weak self] in
      guard let self, !associationPending, active || !askingPermission else { return }
      if !screenLease.isCurrent() { finish("ended") }
    }
    screenWatchdog = timer
    timer.resume()
  }

  func setMuted(id: Int, muted: Bool) {
    queue.async {
      guard self.id == id, let audio = self.audio, self.muted != muted else { return }
      self.muted = muted
      self.activity = VoiceActivity()
      audio.setMuted(muted)
      self.wire?.sendVoice(muted ? 2 : 3)
      if muted { self.sendSilence() } else { self.stopPing() }
      self.report(muted ? "muted" : "listening", extras: ["muted": muted])
    }
  }

  private func observeLifecycle() {
    let center = NotificationCenter.default
    observations.append(center.addObserver(forName: UIApplication.willResignActiveNotification,
                                           object: nil, queue: nil) { [weak self] _ in
      self?.queue.async { [weak self] in
        guard let self else { return }
        active = false
        if !associationPending && (audio != nil || !askingPermission) { finish("ended") }
      }
    })
    observations.append(center.addObserver(forName: UIApplication.didBecomeActiveNotification,
                                           object: nil, queue: nil) { [weak self] _ in
      self?.queue.async { [weak self] in self?.active = true; self?.startAudioIfReady() }
    })
    observations.append(center.addObserver(forName: UIApplication.didEnterBackgroundNotification,
                                           object: nil, queue: nil) { [weak self] _ in
      self?.stop(id: nil)
    })
    for name in [AVAudioSession.interruptionNotification, AVAudioSession.mediaServicesWereLostNotification] {
      observations.append(center.addObserver(forName: name, object: nil, queue: nil) { [weak self] _ in
        self?.stop(id: nil)
      })
    }
    observations.append(center.addObserver(forName: AVAudioSession.routeChangeNotification,
                                           object: nil, queue: nil) { [weak self] notification in
      let reason = notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
      if reason == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue ||
         reason == AVAudioSession.RouteChangeReason.newDeviceAvailable.rawValue {
        self?.stop(id: nil)
      }
    })
  }

  private func receive(_ event: VoiceWireEvent) {
    switch event {
    case .association(let code):
      associationPending = true
      report("association", extras: ["code": code])
    case .paired(let volume): finish("paired", extras: ["volume": volume])
    case .authorized(let volume):
      guard active else { return finish("ended") }
      authorized = true
      let deadline = DispatchWorkItem { [weak self] in self?.finish("ended") }
      self.deadline = deadline
      queue.asyncAfter(deadline: .now() + .seconds(300), execute: deadline)
      report("loading", extras: ["volume": volume])
      if AVAudioApplication.shared.recordPermission == .granted {
        permissionGranted = true
      } else {
        requestPermission()
      }
    case .frame(128, _):
      ready = true
      startAudioIfReady()
      if id != nil && audio == nil {
        startPing(every: .seconds(1)) { [weak self] in self?.wire?.sendVoice(5) }
      }
    case .frame(129, let pcm):
      guard !cutting, let audio else { return }
      let audible = VoiceActivity.isAudible(pcm, threshold: 0.007)
      if audible, let speech = activity.activeSpeechOnset {
        cut(audio, since: speech)
        return
      }
      let queuedDelay = audio.queuedOutputDelay
      guard audio.play(pcm, audible: audible) else { return finish("unavailable") }
      if takingFirstSound, audible, let voiced = activity.voicedAt {
        takingFirstSound = false
        report("speaking", extras: ["firstSoundMs": milliseconds(since: voiced, extra: queuedDelay)])
      }
    case .frame(130, _):
      audio?.cut()
      if !muted { report("listening") }
    case .frame(131, let data):
      switch String(decoding: data, as: UTF8.self) {
      case "thinking":
        takingFirstSound = true
        cutting = false
        report("thinking")
      case "speaking": if !cutting { report("speaking") }
      case "error": finish("unavailable")
      default: break
      }
    case .frame(132, _): finish("ended")
    case .frame: break
    case .failed(let reason):
      switch reason {
      case .ssd(let volume): finish("ssd", extras: ["volume": volume])
      case .disk: finish("disk")
      case .build: finish("build")
      case .unavailable:
        var extras: [String: Any] = ["verifyHost": !authorized]
        if !authorized, let knownVolume { extras["volume"] = knownVolume }
        finish("unavailable", extras: extras)
      }
    }
  }

  private func requestPermission() {
    guard let id else { return }
    askingPermission = true
    AVAudioApplication.requestRecordPermission { [weak self] granted in
      self?.queue.async { [weak self] in
        guard let self, self.id == id else { return }
        permissionGranted = granted
        if granted {
          startAudioIfReady()
        } else {
          finish("microphoneDenied")
        }
      }
    }
  }

  private func startAudioIfReady() {
    guard let id, active, ready, permissionGranted, audio == nil,
          screenRenewed, screenLease.isCurrent() else { return }
    askingPermission = false
    let audio = VoiceAudio(queue: queue)
    do {
      try audio.start { [weak self] pcm, timestamp in
        self?.queue.async { [weak self] in self?.capture(id: id, pcm: pcm, timestamp: timestamp) }
      }
      self.audio = audio
      stopPing()
      report("listening", extras: ["muted": false])
    } catch {
      finish("audioFailed")
    }
  }

  private func capture(id: Int, pcm: Data, timestamp: UInt64) {
    guard self.id == id, active, !muted, let audio else { return }
    let speech = activity.process(loud: VoiceActivity.isAudible(pcm, threshold: 0.018), at: timestamp)
    if let speech, audio.playing { cut(audio, since: speech) }
    wire?.sendVoice(1, pcm)
  }

  private func cut(_ audio: VoiceAudio, since speech: UInt64) {
    let audible = audio.playingAudible
    audio.cut()
    cutting = true
    takingFirstSound = false
    if audible {
      report("listening", extras: ["cutMs": milliseconds(since: speech, extra: audio.outputDelay)])
    } else {
      report("listening")
    }
  }

  private func sendSilence() {
    let silence = Data(count: 960)
    startPing(every: .milliseconds(20)) { [weak self] in self?.wire?.sendVoice(1, silence) }
  }

  private func startPing(every interval: DispatchTimeInterval, _ action: @escaping @Sendable () -> Void) {
    stopPing()
    let timer = DispatchSource.makeTimerSource(queue: queue)
    timer.setEventHandler(handler: action)
    timer.schedule(deadline: .now() + interval, repeating: interval)
    ping = timer
    timer.resume()
  }

  private func stopPing() {
    ping?.cancel()
    ping = nil
  }

  private func milliseconds(since time: UInt64, extra: Double) -> Int {
    let now = DispatchTime.now().uptimeNanoseconds
    return Int(Double(now - min(now, time)) / 1e6 + extra * 1000)
  }

  private func report(_ state: String, extras: [String: Any] = [:]) {
    guard let id else { return }
    var data = extras
    data["id"] = id
    data["state"] = state
    emit(data)
  }

  private func finish(_ state: String, extras: [String: Any] = [:]) {
    guard id != nil else { return }
    audio?.close()
    audio = nil
    wire?.close()
    wire = nil
    for observation in observations { NotificationCenter.default.removeObserver(observation) }
    observations.removeAll()
    deadline?.cancel()
    deadline = nil
    stopPing()
    screenWatchdog?.cancel()
    screenWatchdog = nil
    screenRenewed = false
    active = false
    ready = false
    askingPermission = false
    permissionGranted = false
    muted = false
    associationPending = false
    authorized = false
    knownVolume = nil
    cutting = false
    takingFirstSound = false
    activity = VoiceActivity()
    report(state, extras: extras)
    id = nil
  }
}
#endif
