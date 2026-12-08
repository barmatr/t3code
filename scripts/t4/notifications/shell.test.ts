import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  EnvironmentId,
  type OrchestrationV2ThreadShell,
  ProviderInstanceId,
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
});
