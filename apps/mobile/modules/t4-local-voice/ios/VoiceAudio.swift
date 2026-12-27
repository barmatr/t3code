#if os(iOS)
import AVFAudio
import Foundation

final class VoiceAudio: @unchecked Sendable {
  private let queue: DispatchQueue
  private let session = AVAudioSession.sharedInstance()
  private let engine = AVAudioEngine()
  private let player = AVAudioPlayerNode()
  private let pcmFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 24_000,
                                       channels: 1, interleaved: false)!
  private var previousSession: (category: AVAudioSession.Category, mode: AVAudioSession.Mode,
                                options: AVAudioSession.CategoryOptions, duration: TimeInterval)?
  private var tapped = false
  private var scheduledFrames = 0
  private var scheduledAudibleFrames = 0
  private var audiblePlaybackAt: DispatchTime?
  private var generation = 0
  private var capture: VoiceCapture?

  init(queue: DispatchQueue) { self.queue = queue }

  var playing: Bool { scheduledFrames > 0 }
  var playingAudible: Bool {
    guard let audiblePlaybackAt else { return false }
    return DispatchTime.now() >= audiblePlaybackAt
  }
  var outputDelay: Double { session.outputLatency + session.ioBufferDuration }
  var queuedOutputDelay: Double { outputDelay + Double(scheduledFrames) / pcmFormat.sampleRate }

  func start(onFrame: @escaping @Sendable (Data, UInt64) -> Void) throws {
    previousSession = (session.category, session.mode, session.categoryOptions, session.preferredIOBufferDuration)
    do {
      try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker])
      try session.setPreferredIOBufferDuration(0.02)
      try session.setActive(true)
      let input = engine.inputNode
      try input.setVoiceProcessingEnabled(true)
      let source = input.outputFormat(forBus: 0)
      guard source.sampleRate > 0, source.channelCount > 0,
            let capture = VoiceCapture(source: source, target: pcmFormat, onFrame: onFrame) else {
        throw VoiceWireFailure.unavailable
      }
      self.capture = capture
      engine.attach(player)
      engine.connect(player, to: engine.mainMixerNode, format: pcmFormat)
      input.installTap(onBus: 0, bufferSize: 960, format: source) { buffer, time in
        capture.receive(buffer, time: time)
      }
      tapped = true
      engine.prepare()
      try engine.start()
    } catch {
      close()
      throw error
    }
  }

  func setMuted(_ muted: Bool) {
    capture?.setMuted(muted)
    engine.inputNode.isVoiceProcessingInputMuted = muted
  }

  func play(_ data: Data, audible: Bool) -> Bool {
    let count = data.count / 2
    guard count > 0, scheduledFrames + count <= 96_000,
          let buffer = AVAudioPCMBuffer(pcmFormat: pcmFormat, frameCapacity: AVAudioFrameCount(count)),
          let samples = buffer.floatChannelData?[0] else { return false }
    buffer.frameLength = AVAudioFrameCount(count)
    data.withUnsafeBytes { bytes in
      for index in 0..<count {
        let sample = Int16(bitPattern: UInt16(bytes[2 * index]) | (UInt16(bytes[2 * index + 1]) << 8))
        samples[index] = Float(sample) / 32768
      }
    }
    if audible {
      if scheduledAudibleFrames == 0 { audiblePlaybackAt = .now() + queuedOutputDelay }
      scheduledAudibleFrames += count
    }
    scheduledFrames += count
    let generation = self.generation
    player.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { [weak self] _ in
      self?.queue.async { [weak self] in
        guard let self, self.generation == generation else { return }
        self.scheduledFrames = max(0, self.scheduledFrames - count)
        if audible {
          self.scheduledAudibleFrames = max(0, self.scheduledAudibleFrames - count)
          if self.scheduledAudibleFrames == 0 { self.audiblePlaybackAt = nil }
        }
      }
    }
    if !player.isPlaying { player.play() }
    return true
  }

  func cut() {
    generation += 1
    scheduledFrames = 0
    scheduledAudibleFrames = 0
    audiblePlaybackAt = nil
    player.stop()
  }

  func close() {
    guard let previousSession else { return }
    self.previousSession = nil
    capture?.setMuted(true)
    if tapped {
      engine.inputNode.isVoiceProcessingInputMuted = true
      engine.inputNode.removeTap(onBus: 0)
      tapped = false
    }
    engine.stop()
    cut()
    capture = nil
    try? session.setActive(false, options: .notifyOthersOnDeactivation)
    try? session.setCategory(previousSession.category, mode: previousSession.mode, options: previousSession.options)
    try? session.setPreferredIOBufferDuration(previousSession.duration)
  }
}

/// The tap owns the converter. The lock only coordinates capture with mute and immediate teardown.
private final class VoiceCapture: @unchecked Sendable {
  private let lock = NSLock()
  private let converter: AVAudioConverter
  private let target: AVAudioFormat
  private let onFrame: @Sendable (Data, UInt64) -> Void
  private var muted = false
  private var pending = Data()

  init?(source: AVAudioFormat, target: AVAudioFormat,
        onFrame: @escaping @Sendable (Data, UInt64) -> Void) {
    guard let converter = AVAudioConverter(from: source, to: target) else { return nil }
    self.converter = converter
    self.target = target
    self.onFrame = onFrame
  }

  func setMuted(_ value: Bool) {
    lock.withLock {
      muted = value
      pending.removeAll()
      converter.reset()
    }
  }

  func receive(_ buffer: AVAudioPCMBuffer, time: AVAudioTime) {
    lock.withLock {
      guard !muted else { return }
      let capacity = AVAudioFrameCount(ceil(Double(buffer.frameLength) * 24_000 / buffer.format.sampleRate)) + 32
      guard let output = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else { return }
      var used = false
      var error: NSError?
      let result = converter.convert(to: output, error: &error) { _, status in
        status.pointee = used ? .noDataNow : .haveData
        if used { return nil }
        used = true
        return buffer
      }
      guard result != .error, let samples = output.floatChannelData?[0] else { return }
      for index in 0..<Int(output.frameLength) {
        let value = samples[index]
        let sample = value.isFinite ? Int16(min(1, max(-1, value)) * 32767) : 0
        var littleEndian = sample.littleEndian
        withUnsafeBytes(of: &littleEndian) { pending.append(contentsOf: $0) }
      }
      let now = DispatchTime.now().uptimeNanoseconds
      let capture = time.isHostTimeValid ? AVAudioTime.seconds(forHostTime: time.hostTime) : Double(now) / 1e9
      var stamp = min(now, UInt64(max(0, capture) * 1e9))
      while pending.count >= 960 {
        let frame = Data(pending.prefix(960))
        pending.removeFirst(960)
        onFrame(frame, stamp)
        stamp = min(now, stamp + 20_000_000)
      }
    }
  }
}
#endif
