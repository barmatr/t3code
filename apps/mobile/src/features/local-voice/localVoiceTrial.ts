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

type VoiceSnapshot = Omit<VoiceEvent, "id"> & {
  readonly muted: boolean;
  readonly target?: VoiceTarget;
};

export type VoiceNative = {
  addListener(name: "onVoiceCall", listener: (event: VoiceEvent) => void): { remove(): void };
  start(id: number, environment: string, url: string, port: number): Promise<void>;
  confirm(id: number): Promise<void>;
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
  readonly hasTerminalScope: (environmentId: EnvironmentId) => boolean;
  readonly readTunnel: (environmentId: EnvironmentId) => Promise<string | null>;
}) {
  const listeners = new Set<() => void>();
  let snapshot: VoiceSnapshot = { state: "idle", muted: false };
  let sequence = 0;
  let current: { id: number; native: VoiceNative; removeListener(): void } | undefined;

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
      finish(event.state, event.volume, event.verifyHost);
      return;
    }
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

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    async start(target: VoiceTarget) {
      if (current) return;
      const native = input.getNative();
      if (!native || !input.hasTerminalScope(target.environmentId)) {
        publish({ state: "unavailable", muted: false, target });
        return;
      }
      const id = ++sequence;
      const listener = native.addListener("onVoiceCall", onEvent);
      current = { id, native, removeListener: () => listener.remove() };
      publish({ state: "checking", muted: false, target });
      try {
        const tunnel = await input.readTunnel(target.environmentId);
        if (current?.id !== id) return;
        if (!tunnel?.startsWith("wss://")) {
          finish("unavailable");
          return;
        }
        publish({ ...snapshot, state: "connecting" });
        await native.start(id, target.environmentId, tunnel, target.port);
      } catch {
        if (current?.id === id) finish("unavailable");
      }
    },
    confirm() {
      if (current && snapshot.state === "association") {
        const { id, native } = current;
        void native.confirm(id).catch(() => {
          if (current?.id === id) finish("unavailable");
        });
      }
    },
    leaveScreen() {
      if (!current) return;
      if (snapshot.state === "checking") {
        finish("ended");
        return;
      }
      const { id, native } = current;
      void native.leaveScreen(id).catch(() => {
        if (current?.id === id) finish("unavailable");
      });
    },
    stop() {
      const call = current;
      if (!call) return;
      finish("ended");
      void call.native.stop(call.id).catch(() => undefined);
    },
    setMuted(muted: boolean) {
      if (!current) return;
      const { id, native } = current;
      void native.setMuted(id, muted).catch(() => {
        if (current?.id === id) finish("unavailable");
      });
    },
  };
}
