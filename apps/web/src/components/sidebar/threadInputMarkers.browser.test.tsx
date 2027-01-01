import { RegistryContext } from "@effect/atom-react";
import { presentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { useLayoutEffect } from "react";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { threadGuestRequestAtom, threadInputMarkerAtom } from "../../state/threads";
import { readThreadInputMarkers, useThreadInputMarkers } from "./threadInputMarkers";

vi.mock("../../state/threads", () => ({
  threadInputMarkerAtom: vi.fn(),
  threadGuestRequestAtom: vi.fn(),
}));

const ASKED_AT = "2026-12-19T08:00:00.000Z";

function thread(
  name: string,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): EnvironmentThreadShell {
  const id = ThreadId.make(name);
  const providerInstanceId = ProviderInstanceId.make("codex");
  return presentThreadShell(EnvironmentId.make("test"), {
    id,
    projectId: ProjectId.make("project"),
    title: name,
    providerInstanceId,
    modelSelection: { instanceId: providerInstanceId, model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { rootThreadId: id, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    latestRunId: RunId.make(`${name}-run`),
    activeRunId: null,
    status: "completed",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: DateTime.makeUnsafe("2026-12-19T07:00:00.000Z"),
    hasActionableProposedPlan: false,
    itemCount: 4,
    visibleItemCount: 4,
    createdAt: DateTime.makeUnsafe("2026-12-19T06:00:00.000Z"),
    updatedAt: DateTime.makeUnsafe(ASKED_AT),
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    deletedAt: null,
    ...overrides,
  });
}

it("lists a done thread whose reply ends with the marker as Input, and reads only candidates", async () => {
  const registry = AtomRegistry.make();
  using _registry = { [Symbol.dispose]: () => registry.dispose() };
  const asked = thread("asked");
  const done = thread("done");
  const settled = thread("settled", { settledOverride: "settled" });
  const archived = thread("archived", {
    archivedAt: DateTime.makeUnsafe("2026-12-19T08:30:00.000Z"),
  });
  const running = thread("running", { status: "running", activeRunId: RunId.make("running-run") });
  const guest = thread("guest", { pendingGuestMessageCount: 1 });
  const read: string[] = [];
  vi.mocked(threadGuestRequestAtom).mockImplementation(({ input }) => {
    expect(input).toEqual({ threadId: guest.id, pendingCount: 1 });
    return Atom.make(AsyncResult.success({ askedAt: ASKED_AT })) as never;
  });
  vi.mocked(threadInputMarkerAtom).mockImplementation(({ input }) => {
    read.push(input.threadId);
    return Atom.make(
      AsyncResult.success({ askedAt: input.threadId === asked.id ? ASKED_AT : null }),
    ) as never;
  });
  let listed: ReadonlyArray<EnvironmentThreadShell> = [];
  function Probe() {
    const result = useThreadInputMarkers([asked, done, settled, archived, running, guest]);
    useLayoutEffect(() => {
      listed = result;
    });
    return null;
  }
  await using _screen = await render(
    <RegistryContext value={registry}>
      <Probe />
    </RegistryContext>,
    { router: false },
  );

  expect(new Set(read)).toEqual(new Set([asked.id, done.id]));
  expect(listed.map(resolveThreadListStatus)).toEqual([
    "input",
    "ready",
    "ready",
    "ready",
    "working",
    "request",
  ]);
  expect(listed[0]).toMatchObject({ hasPendingUserInput: true, pendingUserInputAt: ASKED_AT });
  // A guest's request keeps its status and only gains the time its row lacks.
  expect(listed.slice(1)).toEqual([
    done,
    settled,
    archived,
    running,
    { ...guest, pendingGuestMessageAt: ASKED_AT },
  ]);
  // Lists read on demand get the same stable copy.
  expect(readThreadInputMarkers(registry, [asked])[0]).toBe(listed[0]);
});
