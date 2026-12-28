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
import type { ThreadAge, ThreadAgeBasis } from "./thread-age";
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

it("keeps open agent threads under every age without reading their messages", async () => {
  const now = Date.UTC(2026, 10, 10, 12);
  using _timers = fakeTimers({ now });
  const registry = AtomRegistry.make();
  using _registry = { [Symbol.dispose]: () => registry.dispose() };
  const lookup = vi.mocked(latestThreadMessageAtom).mockReset();
  const unread = Atom.make(AsyncResult.initial<number | null, Error>());
  lookup.mockReturnValue(unread);
  const plain = runningThread(now);
  const agent = { ...plain, title: "🤖 Agent de test" };
  let current: ReturnType<typeof useThreadAgeFilter> | undefined;
  function Probe(props: { thread: typeof plain; age: ThreadAge }) {
    const result = useThreadAgeFilter([props.thread], props.age, "assistant_reply");
    useLayoutEffect(() => {
      current = result;
    });
    return null;
  }
  const probe = (thread: typeof plain, age: ThreadAge) => (
    <RegistryContext value={registry}>
      <Probe thread={thread} age={age} />
    </RegistryContext>
  );
  await using screen = await render(probe(agent, "10m"), { router: false });
  for (const age of ["10m", "1h", "1d", "5d", "older5d"] as const) {
    await screen.rerender(probe(agent, age));
    expect(current).toMatchObject({ threads: [agent], checking: false, failed: false });
  }
  expect(lookup).not.toHaveBeenCalled();
  await screen.rerender(probe(plain, "older5d"));
  expect(current).toMatchObject({ threads: [], checking: true });
  await screen.rerender(probe(agent, "older5d"));
  expect(current).toMatchObject({ threads: [agent], checking: false });
  await screen.rerender(probe({ ...agent, settledOverride: "settled" }, "older5d"));
  expect(current).toMatchObject({ threads: [], checking: true });
});
