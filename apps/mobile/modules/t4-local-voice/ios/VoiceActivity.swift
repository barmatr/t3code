import Foundation

/// Three consecutive 20 ms frames separate speech from isolated peaks in the echo-cancelled input.
struct VoiceActivity {
  private var run = 0
  private var quiet = 0
  private var onset: UInt64 = 0
  private(set) var voicedAt: UInt64?

  var activeSpeechOnset: UInt64? { run == 3 ? onset : nil }

  mutating func process(loud: Bool, at time: UInt64) -> UInt64? {
    guard loud else {
      if quiet < 9 { quiet += 1 }
      if run < 3 || quiet >= 9 { run = 0 }
      return nil
    }
    quiet = 0
    if run == 0 { onset = time }
    let newSpeech = run == 2
    if run < 3 { run += 1 }
    if run == 3 { voicedAt = time }
    return newSpeech ? onset : nil
  }

  static func isAudible(_ pcm: Data, threshold: Double) -> Bool {
    guard !pcm.isEmpty, pcm.count.isMultiple(of: 2) else { return false }
    return pcm.withUnsafeBytes { bytes in
      var energy = 0.0
      for index in stride(from: 0, to: bytes.count, by: 2) {
        let sample = Int16(bitPattern: UInt16(bytes[index]) | (UInt16(bytes[index + 1]) << 8))
        let level = Double(sample) / 32768
        energy += level * level
      }
      return energy / Double(bytes.count / 2) >= threshold * threshold
    }
  }
}
