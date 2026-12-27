import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { createLocalVoiceTrial, type VoiceEvent, type VoiceNative } from "./localVoiceTrial";

const target = { environmentId: EnvironmentId.make("fixture"), port: 49_217 };
const secureUrl = "wss://example.test/api/preview/tunnel";

function prepare(
  hasScope: boolean | null,
  readTunnel: () => Promise<string | null> = async () => secureUrl,
  overrides: Partial<VoiceNative> = {},
) {
  let listener: ((event: VoiceEvent) => void) | undefined;
  const calls: string[] = [];
  let startedId: number | undefined;
  const native: VoiceNative = {
    addListener: (_label, callback) => {
      listener = callback;
      return {
        remove: () => {
          listener = undefined;
        },
      };
    },
    start: async (id) => {
      calls.push("start");
      startedId = id;
    },
    confirm: async () => {
      calls.push("confirm");
    },
    knownVolume: async () => null,
    renewScreen: async () => {
      calls.push("renew");
    },
    leaveScreen: async () => {
      calls.push("leave");
    },
    stop: async () => {
      calls.push("stop");
    },
    setMuted: async () => {},
    ...overrides,
  };
  const trial = createLocalVoiceTrial({
    getNative: () => native,
    readTerminalScope: () => (hasScope === null ? "unknown" : hasScope ? "granted" : "denied"),
    readTunnel: async () => {
      calls.push("tunnel");
      return readTunnel();
    },
  });
  return {
    trial,
    calls,
    emit(event: Omit<VoiceEvent, "id">) {
      if (startedId === undefined) throw new Error("The trial never started");
      listener?.({ ...event, id: startedId });
    },
  };
}

describe("local voice trial", () => {
  it("uses the existing scope without requesting another route or starting the native client", async () => {
    const { trial, calls } = prepare(false);
    await trial.start(target);
    expect(trial.getSnapshot().state).toBe("unavailable");
    expect(calls).toEqual([]);
  });

  it("refuses a tunnel without secure WebSocket", async () => {
    const { trial, calls } = prepare(true, async () => "ws://example.test/api/preview/tunnel");
    await trial.start(target);
    expect(trial.getSnapshot()).toMatchObject({ state: "unavailable", verifyHost: true });
    expect(calls).toEqual(["tunnel"]);
  });

  it("keeps the name of the Mac’s SSD when the tunnel cannot be resolved", async () => {
    const { trial } = prepare(
      true,
      async () => {
        throw new Error("Tunnel unavailable");
      },
      { knownVolume: async () => "Test SSD" },
    );
    await trial.start(target);
    expect(trial.getSnapshot()).toMatchObject({
      state: "unavailable",
      verifyHost: true,
      volume: "Test SSD",
    });
  });

  it("offers the same SSD guidance when the Mac is unreachable before reporting its permissions", async () => {
    const { trial, calls } = prepare(null, undefined, { knownVolume: async () => "Test SSD" });
    await trial.start(target);
    expect(trial.getSnapshot()).toMatchObject({
      state: "unavailable",
      verifyHost: true,
      volume: "Test SSD",
    });
    expect(calls).toEqual([]);
  });

  it("cannot connect after leaving Labs while the tunnel is being resolved", async () => {
    let provideUrl: (url: string) => void = () => {};
    const { trial, calls } = prepare(
      true,
      () =>
        new Promise((resolve) => {
          provideUrl = resolve;
        }),
    );
    const connecting = trial.start(target);
    await Promise.resolve();
    await Promise.resolve();
    trial.leaveScreen();
    provideUrl(secureUrl);
    await connecting;
    expect(trial.getSnapshot().state).toBe("ended");
    expect(calls).toEqual(["tunnel"]);
  });

  it("keeps a native association available on return and discards the code after pairing", async () => {
    const { trial, calls, emit } = prepare(true);
    await trial.start(target);
    emit({ state: "association", code: "AAAA-BBBB-CCCC" });
    trial.leaveScreen();
    expect(trial.getSnapshot().state).toBe("association");
    expect(trial.getSnapshot().code).toBe("AAAA-BBBB-CCCC");
    trial.confirm();
    emit({ state: "paired", volume: "Test SSD" });
    expect(trial.getSnapshot().state).toBe("paired");
    expect(trial.getSnapshot().code).toBeUndefined();
    expect(calls).toEqual(["tunnel", "start", "leave", "confirm"]);
  });

  it("discards in-call durations and ignores late events when the call closes", async () => {
    const { trial, calls, emit } = prepare(true);
    await trial.start(target);
    emit({ state: "speaking", firstSoundMs: 2000, cutMs: 100 });
    trial.stop();
    emit({ state: "thinking" });
    expect(trial.getSnapshot()).toMatchObject({ state: "closing", muted: false });
    await Promise.resolve();
    expect(trial.getSnapshot()).toMatchObject({ state: "ended", muted: false });
    expect(trial.getSnapshot().firstSoundMs).toBeUndefined();
    expect(trial.getSnapshot().cutMs).toBeUndefined();
    expect(calls).toEqual(["tunnel", "start", "stop"]);
  });

  it("requests a native stop after a bridge error, then lets the native timeout close capture if needed", async () => {
    let stopRequests = 0;
    const { trial, calls, emit } = prepare(true, undefined, {
      leaveScreen: async () => {
        throw new Error("Bridge error");
      },
      stop: async () => {
        stopRequests += 1;
        throw new Error("Bridge error");
      },
    });
    await trial.start(target);
    emit({ state: "listening" });
    trial.leaveScreen();
    await Promise.resolve();
    expect(stopRequests).toBe(1);
    expect(trial.getSnapshot().state).toBe("closing");
    trial.renewScreen();
    expect(calls).toEqual(["tunnel", "start"]);
    emit({ state: "ended" });
    expect(trial.getSnapshot().state).toBe("unavailable");
  });

  it("recovers after the bridge rejects start and stop before accepting any screen renewal", async () => {
    let startRequests = 0;
    let stopRequests = 0;
    const { trial, calls } = prepare(true, undefined, {
      start: async () => {
        startRequests += 1;
        throw new Error("Bridge error");
      },
      stop: async () => {
        stopRequests += 1;
        throw new Error("Bridge error");
      },
    });
    await trial.start(target);
    expect(trial.getSnapshot().state).toBe("unavailable");
    trial.renewScreen();
    await trial.start(target);
    expect([startRequests, stopRequests]).toEqual([2, 2]);
    expect(calls).toEqual(["tunnel", "tunnel"]);
  });

  it("uses the trusted volume name only for the target that supplied it", async () => {
    const { trial, emit } = prepare(true);
    await trial.start(target);
    emit({ state: "unavailable", verifyHost: true, volume: "Test SSD" });
    expect(trial.getSnapshot()).toMatchObject({
      state: "unavailable",
      verifyHost: true,
      volume: "Test SSD",
    });
    await trial.start({ ...target, environmentId: EnvironmentId.make("another-fixture") });
    emit({ state: "unavailable", verifyHost: true });
    expect(trial.getSnapshot().volume).toBeUndefined();
  });
});
