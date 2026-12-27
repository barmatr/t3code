import { EnvironmentId, RunId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { threadKey } from "@t3tools/client-runtime/state/entities";
import { presentThreadShell } from "@t3tools/client-runtime/state/models";

import { makeRawThreadShell } from "../../test-fixtures";

const fixture = vi.hoisted(() => ({
  appState: "active" as string,
  listeners: [] as Array<(status: string) => void>,
}));

vi.mock("react-native", () => ({
  AppState: {
    get currentState() {
      return fixture.appState;
    },
    addEventListener: (_event: string, listener: (status: string) => void) => {
      fixture.listeners.push(listener);
      return { remove: () => {} };
    },
  },
}));
vi.mock("../agent-awareness/notificationPayload", () => ({
  threadDeepLinkOnScreen: (pathname: string) =>
    pathname.startsWith("/threads/") ? pathname : null,
}));
vi.mock("../../connection/catalog", async () => {
  const Atom = await import("effect/reactivity/Atom");
  const { EnvironmentId } = await import("@t3tools/contracts/baseSchemas");
  return {
    environmentCatalog: {
      catalogValueAtom: Atom.make({
        isReady: true,
        entries: new Map([[EnvironmentId.make("env-1"), { enabled: true }]]),
      }),
    },
  };
});
vi.mock("../../state/preferences", async () => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  return { mobilePreferencesAtom: Atom.make(AsyncResult.success({})) };
});
vi.mock("../../state/shell", async () => {
  const Atom = await import("effect/reactivity/Atom");
  const Option = await import("effect/Option");
  const state = Atom.make({
    snapshot: Option.none(),
    status: "empty",
    error: Option.none(),
    generation: 0,
  });
  return { environmentShell: { stateValueAtom: () => state } };
});
vi.mock("../../state/threads", async () => {
  const Atom = await import("effect/reactivity/Atom");
  const requests = Atom.make(new Map());
  return {
    environmentThreadShells: {
      pendingSubagentRequestsAtom: () => requests,
      delegatedUnderParentAtom: Atom.make(new Set()),
      hiddenThreadKeysAtom: Atom.make(new Set()),
    },
  };
});

const { environmentShell } = await import("../../state/shell");
const { mobilePreferencesAtom } = await import("../../state/preferences");
const { environmentThreadShells } = await import("../../state/threads");
const {
  dismissInAppAlert,
  inAppAlertsAtom,
  installInAppAlerts,
  openInAppAlert,
  setInAppAlertPathname,
} = await import("./inAppAlerts");
const { discussionsBadgeValue } = await import("./inAppAlertModel");

const environmentId = EnvironmentId.make("env-1");
const threadId = ThreadId.make("thread-1");
const shellAtom = environmentShell.stateValueAtom(environmentId) as unknown as Atom.Writable<
  unknown,
  unknown
>;

function rawThread(
  status: "running" | "completed",
  completedAt?: string,
): OrchestrationV2ThreadShell {
  const base = makeRawThreadShell({ id: threadId, title: "Refonte du bandeau" });
  return {
    ...base,
    status,
    latestRunId: RunId.make("run-1"),
    activeRunId: status === "running" ? RunId.make("run-1") : null,
    updatedAt: DateTime.makeUnsafe(completedAt ?? "2026-11-25T10:00:00.000Z"),
    ...(completedAt === undefined
      ? {}
      : { latestRunCompletedAt: DateTime.makeUnsafe(completedAt) }),
  };
}

function publish(
  registry: AtomRegistry.AtomRegistry,
  threads: ReadonlyArray<OrchestrationV2ThreadShell>,
  status = "live",
) {
  registry.set(shellAtom, {
    snapshot: Option.some({ threads, projects: [] }),
    status,
    error: Option.none(),
    generation: 1,
  });
}

function setAppState(status: string) {
  fixture.appState = status;
  for (const listener of fixture.listeners) listener(status);
}

describe("installInAppAlerts", () => {
  let registry: AtomRegistry.AtomRegistry;
  let navigate: ReturnType<typeof vi.fn<(href: string) => void>>;
  let dispose: () => void;

  beforeEach(() => {
    fixture.appState = "active";
    fixture.listeners.length = 0;
    registry = AtomRegistry.make();
    navigate = vi.fn<(href: string) => void>();
    setInAppAlertPathname("/");
    publish(registry, [rawThread("running")]);
    dispose = installInAppAlerts({ registry, navigate });
  });

  afterEach(() => dispose());

  it("stays quiet about the state found at launch, then announces a finished turn", () => {
    expect(registry.get(inAppAlertsAtom).banner).toBeNull();
    publish(registry, [rawThread("completed", "2026-11-25T10:05:00.000Z")]);
    const banner = registry.get(inAppAlertsAtom).banner;
    expect(banner?.type).toBe("single");
    expect(banner?.type === "single" ? banner.alert.kind : null).toBe("completion");
    expect(banner?.type === "single" ? banner.alert.threadTitle : null).toBe("Refonte du bandeau");

    openInAppAlert(registry, banner!);
    expect(navigate).toHaveBeenCalledWith(`/threads/env-1/thread-1`);
    expect(registry.get(inAppAlertsAtom).banner).toBeNull();
  });

  it("shows the alert that waited once the one before it is opened", () => {
    const second = { ...rawThread("running"), id: ThreadId.make("thread-2") };
    publish(registry, [rawThread("running"), second]);
    publish(registry, [rawThread("completed", "2026-11-25T10:05:00.000Z"), second]);
    publish(registry, [
      rawThread("completed", "2026-11-25T10:05:00.000Z"),
      { ...rawThread("completed", "2026-11-25T10:06:00.000Z"), id: ThreadId.make("thread-2") },
    ]);
    openInAppAlert(registry, registry.get(inAppAlertsAtom).banner!);
    const next = registry.get(inAppAlertsAtom).banner;
    expect(next?.type === "single" ? next.alert.threadId : null).toBe("thread-2");
  });

  it("says nothing about the thread already on screen", () => {
    setInAppAlertPathname("/threads/env-1/thread-1");
    publish(registry, [rawThread("completed", "2026-11-25T10:05:00.000Z")]);
    expect(registry.get(inAppAlertsAtom).banner).toBeNull();
  });

  it("keeps what happened in the background for Discussions, not for a burst of banners", () => {
    setAppState("background");
    publish(registry, [rawThread("completed", "2026-11-25T10:05:00.000Z")]);
    expect(registry.get(inAppAlertsAtom).banner).toBeNull();
    setAppState("active");
    expect(registry.get(inAppAlertsAtom).banner).toBeNull();
  });

  it("announces an approval, then drops the banner once it is answered elsewhere", () => {
    const waiting: OrchestrationV2ThreadShell = {
      ...rawThread("running"),
      updatedAt: DateTime.makeUnsafe("2026-11-25T10:01:00.000Z"),
      pendingRuntimeRequest: {
        id: RuntimeRequestId.make("request-1"),
        kind: "command",
        createdAt: DateTime.makeUnsafe("2026-11-25T10:01:00.000Z"),
      },
    };
    publish(registry, [waiting]);
    const banner = registry.get(inAppAlertsAtom).banner;
    expect(banner?.type === "single" ? banner.alert.kind : null).toBe("approval");

    publish(registry, [{ ...waiting, pendingRuntimeRequest: null }]);
    expect(registry.get(inAppAlertsAtom).banner).toBeNull();
  });

  it("follows the main switch", () => {
    registry.set(
      mobilePreferencesAtom as unknown as Atom.Writable<unknown, unknown>,
      AsyncResult.success({ inAppAlerts: { enabled: false } }),
    );
    publish(registry, [rawThread("completed", "2026-11-25T10:05:00.000Z")]);
    expect(registry.get(inAppAlertsAtom).banner).toBeNull();
  });

  describe("Direction factory", () => {
    const MUTED = [
      "Factory — Expert technique",
      "Factory — Expert QA",
      "Factory — Expert recette",
      "Factory — t4-section-direction-factory — Développeur lot A",
      "factory - x",
    ];
    const ALERTING = [
      "Factory — Directeur produit",
      "factory — directeur produit",
      "Directeur technique",
      "Comité de direction",
      "Agent anti-oubli",
      "Corriger le build",
    ];
    const BOUNDS = ["Factorybot", "Direction factory : cadrage…"];
    const subagentRequests = environmentThreadShells.pendingSubagentRequestsAtom(
      environmentId,
    ) as unknown as Atom.Writable<ReadonlyMap<ThreadId, string>, ReadonlyMap<ThreadId, string>>;
    const delegatedUnderParent =
      environmentThreadShells.delegatedUnderParentAtom as unknown as Atom.Writable<
        ReadonlySet<string>,
        ReadonlySet<string>
      >;

    afterEach(() => {
      registry.set(subagentRequests, new Map());
      registry.set(delegatedUnderParent, new Set());
    });

    function titledThread(
      id: string,
      title: string,
      patch: Partial<OrchestrationV2ThreadShell> = {},
    ): OrchestrationV2ThreadShell {
      return {
        ...makeRawThreadShell({ id: ThreadId.make(id), title }),
        status: "running",
        latestRunId: RunId.make(`run-${id}`),
        activeRunId: RunId.make(`run-${id}`),
        updatedAt: DateTime.makeUnsafe("2026-11-25T10:00:00.000Z"),
        ...patch,
      };
    }

    function moved(
      thread: OrchestrationV2ThreadShell,
      kind: "completion" | "approval" | "question" | "failed",
    ): OrchestrationV2ThreadShell {
      const at = DateTime.makeUnsafe("2026-11-25T10:05:00.000Z");
      if (kind === "completion" || kind === "failed") {
        return {
          ...thread,
          status: kind === "completion" ? "completed" : "failed",
          activeRunId: null,
          updatedAt: at,
          latestRunCompletedAt: at,
        };
      }
      return {
        ...thread,
        updatedAt: at,
        pendingRuntimeRequest: {
          id: RuntimeRequestId.make(`request-${thread.id}`),
          kind: kind === "approval" ? "command" : "user_input",
          createdAt: at,
        },
      };
    }

    function alertedTitles(): ReadonlyArray<string> {
      const { banner, queue } = registry.get(inAppAlertsAtom);
      const shown =
        banner === null ? [] : banner.type === "single" ? [banner.alert] : banner.alerts;
      return [...shown, ...queue].map((alert) => alert.threadTitle).sort();
    }

    it.each(["completion", "approval", "question", "failed"] as const)(
      "shows no %s banner for a muted factory thread and keeps the others",
      (kind) => {
        const threads = [...MUTED, ...ALERTING, ...BOUNDS].map((title, index) =>
          titledThread(`factory-${index}`, title),
        );
        publish(registry, threads);
        expect(alertedTitles()).toEqual([]);
        publish(
          registry,
          threads.map((thread) => moved(thread, kind)),
        );
        expect(alertedTitles()).toEqual([...ALERTING, ...BOUNDS].sort());
      },
    );

    it.each(["subagent", "delegated"] as const)(
      "speaks for a waiting %s through its parent: muted under an expert, heard under the product director",
      (relation) => {
        const witness = titledThread("witness", "Corriger le build");
        const families = [
          ["expert", "Factory — Expert technique"],
          ["product", "Factory — Directeur produit"],
        ].map(([name, parentTitle]) => {
          const parent = titledThread(`parent-${name}`, parentTitle!);
          const child = titledThread(
            `child-${name}`,
            relation === "subagent"
              ? "Sous-agent"
              : "Factory — t4-section-direction-factory — Développeur lot A",
            relation === "subagent"
              ? {
                  lineage: {
                    rootThreadId: parent.id,
                    parentThreadId: parent.id,
                    relationshipToParent: "subagent",
                  },
                }
              : { delegatedFrom: { environmentId, threadId: parent.id, title: parentTitle! } },
          );
          return { parent, child };
        });
        if (relation === "delegated") {
          registry.set(
            delegatedUnderParent,
            new Set(families.map(({ child }) => threadKey({ environmentId, threadId: child.id }))),
          );
        }
        publish(registry, [witness, ...families.flatMap(({ parent, child }) => [parent, child])]);
        registry.set(
          subagentRequests,
          new Map(families.map(({ parent }) => [parent.id, "approval"])),
        );
        publish(registry, [
          moved(witness, "completion"),
          ...families.flatMap(({ parent, child }) => [parent, moved(child, "approval")]),
        ]);
        expect(alertedTitles()).toEqual(["Corriger le build", "Factory — Directeur produit"]);
      },
    );

    it("skips a queued alert whose thread became muted while it waited", () => {
      const first = titledThread("first", "Directeur technique");
      const renamed = titledThread("renamed", "Agent anti-oubli");
      const witness = titledThread("witness", "Corriger le build");
      publish(registry, [first, renamed, witness]);
      publish(registry, [moved(first, "approval"), renamed, witness]);
      publish(registry, [
        moved(first, "approval"),
        moved(renamed, "approval"),
        moved(witness, "approval"),
      ]);
      expect(registry.get(inAppAlertsAtom).queue.map((alert) => alert.threadTitle)).toEqual([
        "Agent anti-oubli",
        "Corriger le build",
      ]);
      publish(registry, [
        moved(first, "approval"),
        { ...moved(renamed, "approval"), title: "Factory — Expert QA" },
        moved(witness, "approval"),
      ]);
      dismissInAppAlert(registry);
      const { banner, queue } = registry.get(inAppAlertsAtom);
      expect(banner).toMatchObject({ type: "single", alert: { threadTitle: "Corriger le build" } });
      expect(queue).toEqual([]);
    });

    it.each([
      ["request", "approval", "1"],
      ["unread completion", "completion", ""],
    ] as const)(
      "keeps a muted expert's %s in the Discussions badge without a banner",
      (_case, kind, badge) => {
        const visited = { lastVisitedAt: DateTime.makeUnsafe("2026-11-25T09:00:00.000Z") };
        const expert = titledThread("expert", "Factory — Expert QA", visited);
        const witness = titledThread("witness", "Corriger le build");
        publish(registry, [expert, witness]);
        const threads = [moved(expert, kind), moved(witness, "completion")];
        publish(registry, threads);
        expect(alertedTitles()).toEqual(["Corriger le build"]);
        expect(
          discussionsBadgeValue(
            threads.map((thread) => presentThreadShell(environmentId, thread)),
            "2026-11-25T10:06:00.000Z",
          ),
        ).toBe(badge);
      },
    );
  });
});
