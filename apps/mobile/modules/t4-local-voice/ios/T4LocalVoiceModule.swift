import ExpoModulesCore
import UIKit

public final class T4LocalVoiceModule: Module {
  private lazy var call = VoiceCall { [weak self] in self?.sendEvent("onVoiceCall", $0) }

  public func definition() -> ModuleDefinition {
    Name("T4LocalVoice")
    Events("onVoiceCall")

    AsyncFunction("start") { (id: Int, environment: String, url: URL, port: Int) in
      guard (1024...65535).contains(port), !environment.isEmpty, environment.count <= 256 else {
        self.sendEvent("onVoiceCall", ["id": id, "state": "unavailable"])
        return
      }
      let foreground = MainActor.assumeIsolated { UIApplication.shared.applicationState == .active }
      self.call.start(id: id, environment: environment, url: url, port: UInt16(port), foreground: foreground)
    }.runOnQueue(.main)

    AsyncFunction("confirm") { (id: Int) in self.call.confirm(id: id) }.runOnQueue(.main)
    AsyncFunction("knownVolume") { (environment: String) in
      try VoiceIdentityStore(environment: environment).read()?.volume
    }.runOnQueue(.main)
    AsyncFunction("renewScreen") { (id: Int) in self.call.renewScreen(id: id) }.runOnQueue(.main)
    AsyncFunction("leaveScreen") { (id: Int) in self.call.leaveScreen(id: id) }.runOnQueue(.main)
    AsyncFunction("stop") { (id: Int, promise: Promise) in
      self.call.stop(id: id) { promise.resolve(nil) }
    }.runOnQueue(.main)
    AsyncFunction("setMuted") { (id: Int, muted: Bool) in self.call.setMuted(id: id, muted: muted) }.runOnQueue(.main)
    OnDestroy { self.call.stop(id: nil) }
  }
}
