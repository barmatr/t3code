import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

export type VoiceTrialState =
  | "idle"
  | "checking"
  | "connecting"
  | "association"
  | "confirming"
  | "paired"
  | "loading"
  | "listening"
  | "thinking"
  | "speaking"
  | "muted"
  | "closing"
  | "ended"
  | "unavailable"
  | "microphoneDenied"
  | "audioFailed"
  | "ssd"
  | "disk"
  | "build";

export type VoiceEvent = {
  readonly id: number;
  readonly state: VoiceTrialState;
  readonly code?: string;
  readonly volume?: string;
  readonly verifyHost?: boolean;
  readonly muted?: boolean;
  readonly firstSoundMs?: number;
  readonly cutMs?: number;
};

type VoiceTarget = { readonly environmentId: EnvironmentId; readonly port: number };
type TerminalScope = "granted" | "denied" | "unknown";

type VoiceSnapshot = Omit<VoiceEvent, "id"> & {
  readonly muted: boolean;
  readonly target?: VoiceTarget;
};

export type VoiceNative = {
  addListener(name: "onVoiceCall", listener: (event: VoiceEvent) => void): { remove(): void };
  start(id: number, environment: string, url: string, port: number): Promise<void>;
  confirm(id: number): Promise<void>;
  knownVolume(environment: string): Promise<string | null>;
  renewScreen(id: number): Promise<void>;
  leaveScreen(id: number): Promise<void>;
  stop(id: number): Promise<void>;
  setMuted(id: number, muted: boolean): Promise<void>;
};

const END_STATES = new Set<VoiceTrialState>([
  "paired",
  "ended",
  "unavailable",
  "microphoneDenied",
  "audioFailed",
  "ssd",
  "disk",
  "build",
]);

export function voiceTrialBusy(state: VoiceTrialState): boolean {
  return state !== "idle" && !END_STATES.has(state);
}

export function createLocalVoiceTrial(input: {
  readonly getNative: () => VoiceNative | null;
  readonly readTerminalScope: (environmentId: EnvironmentId) => TerminalScope;
  readonly readTunnel: (environmentId: EnvironmentId) => Promise<string | null>;
}) {
  const listeners = new Set<() => void>();
  let snapshot: VoiceSnapshot = { state: "idle", muted: false };
  let sequence = 0;
  let current:
    | {
        id: number;
        native: VoiceNative;
        startAccepted: boolean;
        closingAs?: "ended" | "unavailable";
        removeListener(): void;
      }
    | undefined;

  function publish(next: VoiceSnapshot) {
    snapshot = next;
    for (const listener of listeners) listener();
  }

  function finish(state: VoiceTrialState, volume = snapshot.volume, verifyHost = false) {
    current?.removeListener();
    current = undefined;
    publish({ state, muted: false, target: snapshot.target, volume, verifyHost });
  }

  function onEvent(event: VoiceEvent) {
    if (event.id !== current?.id) return;
    if (END_STATES.has(event.state)) {
      const state = event.state === "ended" ? (current.closingAs ?? event.state) : event.state;
      finish(state, event.volume, event.verifyHost);
      return;
    }
    if (current.closingAs) return;
    publish({
      ...snapshot,
      state: event.state,
      code:
        event.state === "association" || event.state === "confirming"
          ? (event.code ?? snapshot.code)
          : undefined,
      volume: event.volume ?? snapshot.volume,
      muted: event.muted ?? snapshot.muted,
      firstSoundMs: event.firstSoundMs ?? snapshot.firstSoundMs,
      cutMs: event.cutMs ?? snapshot.cutMs,
    });
  }

  async function close(id: number, as: "ended" | "unavailable") {
    const call = current;
    if (call?.id !== id || call.closingAs) return;
    if (snapshot.state === "checking") return finish(as);
    call.closingAs = as;
    publish({ state: "closing", muted: false, target: snapshot.target, volume: snapshot.volume });
    try {
      await call.native.stop(id);
      if (current?.id === id) finish(as);
    } catch {
      // Capture cannot begin before the first renewal, which requires an accepted start.
      if (current?.id === id && !call.startAccepted) finish("unavailable", snapshot.volume, true);
      // During a call the native screen lease expires even if the bridge cannot acknowledge stop.
    }
  }

  async function command(id: number, perform: () => Promise<void>) {
    try {
      await perform();
    } catch {
      await close(id, "unavailable");
    }
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    async start(target: VoiceTarget) {
      if (current) return;
      const native = input.getNative();
      if (!native || input.readTerminalScope(target.environmentId) === "denied") {
        publish({ state: "unavailable", muted: false, target });
        return;
      }
      const id = ++sequence;
      const listener = native.addListener("onVoiceCall", onEvent);
      current = { id, native, startAccepted: false, removeListener: () => listener.remove() };
      publish({ state: "checking", muted: false, target });
      try {
        const volume =
          (await native.knownVolume(target.environmentId).catch(() => null)) ?? undefined;
        if (current?.id !== id) return;
        publish({ ...snapshot, volume });
        const scope = input.readTerminalScope(target.environmentId);
        if (scope !== "granted") {
          finish("unavailable", volume, scope === "unknown");
          return;
        }
        const tunnel = await input.readTunnel(target.environmentId);
        if (current?.id !== id) return;
        if (!tunnel?.startsWith("wss://")) {
          finish("unavailable", volume, true);
          return;
        }
        publish({ ...snapshot, state: "connecting" });
        await native.start(id, target.environmentId, tunnel, target.port);
        if (current?.id === id && !current.closingAs) current.startAccepted = true;
      } catch {
        if (current?.id !== id) return;
        if (snapshot.state === "checking") finish("unavailable", snapshot.volume, true);
        else await close(id, "unavailable");
      }
    },
    confirm() {
      if (current && snapshot.state === "association") {
        const { id, native } = current;
        void command(id, () => native.confirm(id));
      }
    },
    renewScreen() {
      if (!current?.startAccepted || current.closingAs) return;
      const { id, native } = current;
      void command(id, () => native.renewScreen(id));
    },
    leaveScreen() {
      if (!current) return;
      if (snapshot.state === "checking") {
        finish("ended");
        return;
      }
      const { id, native } = current;
      void command(id, () => native.leaveScreen(id));
    },
    stop() {
      if (current) void close(current.id, "ended");
    },
    setMuted(muted: boolean) {
      if (!current) return;
      const { id, native } = current;
      void command(id, () => native.setMuted(id, muted));
    },
  };
}
