import { EnvironmentId, RunId, RuntimeRequestId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";

import { presentThreadShell } from "./models.ts";
import { v2ThreadShell } from "./orchestrationV2TestFixtures.ts";
import { resolveThreadStatusSince } from "./threadStatusSince.ts";

const environmentId = EnvironmentId.make("environment-v2");
const time = (value: string) => DateTime.makeUnsafe(value);
const ENDED = "2026-12-23T08:00:00.000Z";
const ASKED = "2026-12-23T08:30:00.000Z";
const base = {
  ...v2ThreadShell,
  latestRunId: RunId.make("run"),
  latestRunCompletedAt: time(ENDED),
  // A later write, such as a rename, moves only this.
  updatedAt: time("2026-12-23T09:59:00.000Z"),
};
const request = (kind: "command" | "user_input" | "auth_refresh") => ({
  id: RuntimeRequestId.make("request"),
  kind,
  createdAt: time(ASKED),
});

it("dates each status from its own event, never from the row's last write", () => {
  const done = presentThreadShell(environmentId, { ...base, status: "completed" });
  const failed = presentThreadShell(environmentId, { ...base, status: "failed" });
  expect(resolveThreadStatusSince(done, "done")).toBe(ENDED);
  expect(resolveThreadStatusSince(failed, "failed")).toBe(ENDED);
  expect(resolveThreadStatusSince(failed, "limited")).toBe(ENDED);

  const approval = presentThreadShell(environmentId, {
    ...base,
    pendingRuntimeRequest: request("command"),
  });
  expect(resolveThreadStatusSince(approval, "approval")).toBe(ASKED);
  const question = presentThreadShell(environmentId, {
    ...base,
    pendingRuntimeRequest: request("user_input"),
  });
  expect(resolveThreadStatusSince(question, "input")).toBe(ASKED);
  expect(resolveThreadStatusSince(question, "action")).toBe(ASKED);
  expect(resolveThreadStatusSince({ ...done, pendingGuestMessageAt: ASKED }, "request")).toBe(
    ASKED,
  );
  expect(resolveThreadStatusSince({ ...done, snoozedUntil: ASKED }, "woke", ASKED)).toBe(ASKED);
});

it("dates a parent from its child, and its own request first", () => {
  for (const [kind, status] of [
    ["user_input", "input"],
    ["approval", "approval"],
  ] as const) {
    const parent = presentThreadShell(environmentId, base, kind, ENDED);
    expect(resolveThreadStatusSince(parent, status)).toBe(ENDED);
  }
  const both = presentThreadShell(
    environmentId,
    { ...base, pendingRuntimeRequest: request("command") },
    "approval",
    ENDED,
  );
  expect(resolveThreadStatusSince(both, "approval")).toBe(ASKED);
});

it("has no time for what the client cannot date", () => {
  const undated = presentThreadShell(environmentId, {
    ...base,
    status: "failed",
    latestRunCompletedAt: null,
    pendingGuestMessageCount: 1,
  });
  for (const status of ["done", "failed", "limited", "request", "offline", "connecting"])
    expect(resolveThreadStatusSince(undated, status)).toBeNull();
  // A runtime failure without a failed run.
  const run = undated.latestRun!;
  expect(
    resolveThreadStatusSince(
      { ...undated, latestRun: { ...run, status: "completed", completedAt: ENDED } },
      "failed",
    ),
  ).toBeNull();
  // An early wake falls back to the row's last write.
  expect(resolveThreadStatusSince(undated, "woke", undated.updatedAt)).toBeNull();
});
