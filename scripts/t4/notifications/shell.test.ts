import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  EnvironmentId,
  type OrchestrationV2ThreadShell,
  ProviderInstanceId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts";
import { createShellReader, projectAlerts } from "./shell.ts";

const environment = EnvironmentId.make("t4-test");
const id = ThreadId.make("fil-test");
const now = Date.parse("2026-12-08T12:15:00Z");
const at = DateTime.makeUnsafe(now);
const thread = {
  id,
  title: "Test T4",
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test" },
  lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
  latestRunId: "run-test",
  latestRunCompletedAt: at,
  latestUserMessageAt: null,
  archivedAt: null,
  deletedAt: null,
  settledAt: null,
  createdAt: at,
  updatedAt: at,
  pendingRuntimeRequest: null,
  status: "running",
} as OrchestrationV2ThreadShell;

function project(patch: Partial<OrchestrationV2ThreadShell>) {
  return projectAlerts(environment, new Map([[id, { ...thread, ...patch }]]), now).get(id);
}

describe("projection des notifications système", () => {
  it.each([
    [
      "approval",
      {
        status: "running",
        pendingRuntimeRequest: { id: "request-1", kind: "command_execution", createdAt: at },
      },
    ],
    [
      "question",
      {
        status: "completed",
        pendingRuntimeRequest: { id: "request-2", kind: "user_input", createdAt: at },
      },
    ],
    ["completed", { status: "completed" }],
    ["failed", { status: "failed" }],
  ])("déduit %s du flux T3", (kind, patch) => {
    expect(project(patch as Partial<OrchestrationV2ThreadShell>)).toMatchObject({
      kind,
      environmentId: environment,
      threadId: id,
      threadTitle: "Test T4",
    });
  });

  it("ignore les fins déjà consultées, les fils réglés, archivés et les arrêts manuels", () => {
    for (const patch of [
      { lastVisitedAt: at },
      { settledOverride: "settled" },
      { archivedAt: at },
      { latestRunStopRequested: true },
      { snoozedUntil: DateTime.makeUnsafe(now + 60_000) },
    ] as const) {
      expect(project({ status: "completed", ...patch })).toBeUndefined();
    }
  });

  it("attend le travail de fond de T3 avant d’annoncer la fin", () => {
    expect(
      project({
        status: "completed",
        latestRunBackgroundWake: true,
        pendingBackgroundTasks: [{ taskId: "monitor", kind: "monitor" }],
      }),
    ).toBeUndefined();
  });

  it("attend le marqueur de synchronisation et ignore l’instantané d’enrichissement des projets", () => {
    const observed: Array<unknown> = [];
    const read = createShellReader(environment, (events) => observed.push([...events]));
    const empty = {
      schemaVersion: 1,
      snapshotSequence: 10,
      projects: [],
      threads: [],
      archivedThreads: [],
    };
    expect(read([{ kind: "snapshot", snapshot: empty }], now)).toBe(false);
    expect(observed).toEqual([]);
    expect(read([{ kind: "synchronized" }], now)).toBe(true);
    expect(
      read([{ kind: "snapshot", snapshot: empty, resolvedRepositoryIdentityRoots: [] }], now),
    ).toBe(true);
    expect(observed).toEqual([[]]);
  });

  describe("fils de la Direction factory", () => {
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
    const waiting: Partial<OrchestrationV2ThreadShell> = {
      status: "running",
      pendingRuntimeRequest: {
        id: RuntimeRequestId.make("request-child"),
        kind: "command",
        createdAt: at,
      },
    };

    function fil(name: string, title: string, patch: Partial<OrchestrationV2ThreadShell> = {}) {
      const threadId = ThreadId.make(name);
      return {
        ...thread,
        id: threadId,
        title,
        lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
        ...patch,
      } as OrchestrationV2ThreadShell;
    }

    function titles(threads: ReadonlyArray<OrchestrationV2ThreadShell>) {
      const events = projectAlerts(
        environment,
        new Map(threads.map((value) => [value.id, value])),
        now,
      );
      return [...events.values()].map((event) => event.threadTitle).sort();
    }

    it.each([
      [
        "approval",
        {
          status: "running",
          pendingRuntimeRequest: { id: "request-1", kind: "command_execution", createdAt: at },
        },
      ],
      [
        "question",
        {
          status: "completed",
          pendingRuntimeRequest: { id: "request-2", kind: "user_input", createdAt: at },
        },
      ],
      ["completed", { status: "completed" }],
      ["failed", { status: "failed" }],
    ])("n’émet aucun événement %s pour un fil muet et garde les autres", (kind, patch) => {
      const threads = [...MUTED, ...ALERTING, ...BOUNDS].map((title, index) =>
        fil(`fil-${index}`, title, patch as Partial<OrchestrationV2ThreadShell>),
      );
      const events = projectAlerts(
        environment,
        new Map(threads.map((value) => [value.id, value])),
        now,
      );
      expect([...events.values()].every((event) => event.kind === kind)).toBe(true);
      expect([...events.values()].map((event) => event.threadTitle).sort()).toEqual(
        [...ALERTING, ...BOUNDS].sort(),
      );
    });

    it("tait un sous-agent en attente sous un expert et l’annonce sous le directeur produit", () => {
      const threads = [
        ["expert", "Factory — Expert technique"],
        ["product", "Factory — Directeur produit"],
      ].flatMap(([name, parentTitle]) => {
        const parent = fil(`parent-${name}`, parentTitle!, { status: "running" });
        const child = fil(`child-${name}`, "Sous-agent", {
          ...waiting,
          activityRunStatus: "running",
          lineage: {
            rootThreadId: parent.id,
            parentThreadId: parent.id,
            relationshipToParent: "subagent",
          },
        } as Partial<OrchestrationV2ThreadShell>);
        return [parent, child];
      });
      expect(titles(threads)).toEqual(["Factory — Directeur produit"]);
    });

    it("juge un fil délégué en attente sur son propre titre, celui de sa notification", () => {
      const expert = fil("parent-expert", "Factory — Expert technique", { status: "running" });
      const product = fil("parent-product", "Factory — Directeur produit", { status: "running" });
      const delegated = (name: string, title: string, parent: OrchestrationV2ThreadShell) =>
        fil(name, title, {
          ...waiting,
          delegatedFrom: { environmentId: environment, threadId: parent.id, title: parent.title },
        });
      expect(
        titles([
          expert,
          product,
          delegated("dev-expert", MUTED[3]!, expert),
          delegated("dev-product", MUTED[3]!, product),
          delegated("fix-product", "Corriger le build", product),
        ]),
      ).toEqual(["Corriger le build"]);
    });
  });
});
