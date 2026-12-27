import { RegistryContext } from "@effect/atom-react";
import { presentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { useLayoutEffect } from "react";
import { expect, it, vi } from "vite-plus/test";

import { act, fakeTimers, render } from "../../../test/render";
import { latestThreadMessageAtom } from "../../state/threads";
import type { ThreadAgeBasis } from "./thread-age";
import { useThreadAgeFilter } from "./useThreadAgeFilter";

vi.mock("../../state/threads", () => ({ latestThreadMessageAtom: vi.fn() }));

function runningThread(now: number) {
  const id = ThreadId.make("new-thread");
  const providerInstanceId = ProviderInstanceId.make("codex");
  const raw: OrchestrationV2ThreadShell = {
    id,
    projectId: ProjectId.make("project"),
    title: "New thread",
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
    latestRunId: RunId.make("run"),
    activeRunId: RunId.make("run"),
    status: "running",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    hasActionableProposedPlan: false,
    // A reply streams without changing the shell row: its counts and update time stay put.
    itemCount: 2,
    visibleItemCount: 2,
    createdAt: DateTime.makeUnsafe(now - 3 * 60 * 60_000),
    updatedAt: DateTime.makeUnsafe(now),
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    deletedAt: null,
  };
  return presentThreadShell(EnvironmentId.make("test"), raw);
}

it.each<ThreadAgeBasis>(["assistant_reply", "conversation_activity"])(
  "lists a running %s thread once its reply streams in, without touching the filter",
  async (basis) => {
    const now = Date.UTC(2026, 10, 10, 12);
    using _timers = fakeTimers({ now });
    const registry = AtomRegistry.make();
    using _registry = { [Symbol.dispose]: () => registry.dispose() };
    const thread = runningThread(now);
    // Each query version answers once, as the cached lookup does.
    const answers = new Map<string, Atom.Atom<AsyncResult.AsyncResult<number | null, Error>>>();
    let reply: number | null = null;
    vi.mocked(latestThreadMessageAtom).mockImplementation(({ input }) => {
      let answer = answers.get(input.messageVersion);
      if (!answer) {
        answer = Atom.make(AsyncResult.success<number | null>(reply));
        answers.set(input.messageVersion, answer);
      }
      return answer;
    });
    let listed: ReadonlyArray<unknown> = [];
    function Probe() {
      const result = useThreadAgeFilter([thread], "1h", basis);
      useLayoutEffect(() => {
        listed = result.threads;
      });
      return null;
    }
    await using _screen = await render(
      <RegistryContext value={registry}>
        <Probe />
      </RegistryContext>,
      { router: false },
    );
    expect(listed).toEqual([]);
    reply = now + 10_000;
    await act(() => vi.advanceTimersByTime(60_000));
    expect(listed).toEqual([thread]);
  },
);
