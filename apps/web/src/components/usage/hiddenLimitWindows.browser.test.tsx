import { RegistryContext, RegistryProvider } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  ServerProviderUsageWindow,
  UsageLimitSourceSnapshot,
} from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import { UsageLimitSourceId } from "@t3tools/contracts/usageLimitSourceId";
import { collectProviderUsageLimits } from "@t3tools/shared/usageLimits";
import { expect, it } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { serverEnvironment } from "../../state/server";
import { ComposerBannerStack } from "../chat/ComposerBannerStack";
import { usageLimitsBannerItem } from "../chat/ComposerUsageLimits";
import { ThreadDetailsUsage } from "../chat/ThreadDetailsUsage";
import { shownLimitsReport } from "./hiddenLimitWindows";
import { UsageLimitsPooled } from "./UsageLimitsPooled";

const now = Date.parse("2026-12-27T12:00:00.000Z");
const checkedAt = "2026-12-27T12:00:00.000Z";
const environmentId = EnvironmentId.make("environment");

const quota = (
  id: string,
  kind: ServerProviderUsageWindow["kind"],
  label: string,
  usedPercent: number,
): ServerProviderUsageWindow => ({
  id,
  kind,
  label,
  usedPercent,
  resetsAt: "2099-01-01T00:00:00.000Z",
});
const session = quota("five_hour", "session", "Session", 12);
const weekly = quota("seven_day", "weekly", "Weekly", 34);
const fable = quota("seven_day_fable", "weekly", "Weekly · Fable", 100);
const geminiSession = quota("gemini-5h", "session", "Gemini Model 5 Hours", 100);
const geminiWeekly = quota("gemini-weekly", "weekly", "Gemini Model Weekly", 56);

function provider(driver: string, windows: ServerProviderUsageWindow[]): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(driver),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", email: `${driver}@example.com` },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: { checkedAt, windows },
  };
}

function httpSource(windows: ServerProviderUsageWindow[]): UsageLimitSourceSnapshot {
  return {
    id: UsageLimitSourceId.make("quota"),
    kind: "http",
    label: "Quota server",
    checkedAt,
    accounts: [],
    quotaAccounts: [
      {
        id: "account",
        label: "HTTP account",
        providerInstanceId: ProviderInstanceId.make("antigravity"),
        windows,
      },
    ],
  };
}

const usagePage = (providers: ServerProvider[], usageLimitSources: UsageLimitSourceSnapshot[]) => (
  <RegistryContext value={appAtomRegistry}>
    <UsageLimitsPooled
      now={now}
      presentations={
        new Map([
          [
            environmentId,
            {
              entry: { target: { label: "Local" } },
              serverConfig: { providers, usageLimitSources },
            },
          ],
        ])
      }
    />
  </RegistryContext>
);

function detailsPanel(target: ServerProvider, sources: UsageLimitSourceSnapshot[] = []) {
  return (
    <RegistryProvider
      initialValues={[[serverEnvironment.providersValueAtom(environmentId), [target]]]}
    >
      <ThreadDetailsUsage
        environmentId={environmentId}
        providerInstanceId={target.instanceId}
        model={null}
        sources={sources}
        cwd={null}
      />
    </RegistryProvider>
  );
}

const reportOf = (target: ServerProvider) =>
  shownLimitsReport(collectProviderUsageLimits(target.instanceId, [target], [], now, null) ?? null);

it("leaves both quotas out of the Usage page's pools and HTTP accounts", async () => {
  await using screen = await render(
    usagePage(
      [
        provider("claudeAgent", [session, weekly, fable]),
        provider("antigravity", [geminiSession, geminiWeekly]),
      ],
      [httpSource([geminiSession, geminiWeekly])],
    ),
  );
  await expect.element(screen.getByText("Session", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Weekly", { exact: true })).toBeVisible();
  // Once in the Antigravity pool, once in the HTTP account.
  expect(screen.getByText("Gemini Model Weekly", { exact: true }).elements()).toHaveLength(2);
  expect(screen.container.textContent).not.toMatch(/Fable|5 Hours/);
});

it("shows no empty title and no missing-limit notice for a hidden quota on the Usage page", async () => {
  await using screen = await render(
    usagePage(
      [provider("claudeAgent", [fable]), provider("antigravity", [geminiWeekly])],
      [httpSource([geminiSession])],
    ),
  );
  await expect.element(screen.getByText("Gemini Model Weekly", { exact: true })).toBeVisible();
  expect(screen.getByRole("heading").elements()).toHaveLength(1);
  expect(screen.container.textContent).not.toMatch(/Fable|5 Hours|Claude|Quota server/);
});

it("leaves both quotas out of the composer panel", async () => {
  for (const [target, shown] of [
    [provider("claudeAgent", [session, weekly, fable]), ["Session", "Weekly"]],
    [provider("antigravity", [geminiSession, geminiWeekly]), ["Gemini Model Weekly"]],
  ] as const) {
    const report = reportOf(target)!;
    // The exhausted quota is still in the data that alerts read.
    expect(report.accounts[0]!.limits.windows.some((window) => window.usedPercent === 100)).toBe(
      true,
    );
    await using screen = await render(
      <RegistryContext value={appAtomRegistry}>
        <ComposerBannerStack
          items={[usageLimitsBannerItem("limits", report, environmentId, () => {})]}
        />
      </RegistryContext>,
    );
    for (const label of shown) {
      await expect.element(screen.getByText(label, { exact: true })).toBeVisible();
    }
    expect(screen.container.textContent).not.toMatch(/Fable|5 Hours/);
  }
  expect(reportOf(provider("claudeAgent", [fable]))).toBeNull();
});

it("leaves both quotas out of the thread details", async () => {
  for (const [target, sources, shown] of [
    [provider("claudeAgent", [session, weekly, fable]), [], [/^Session: 12%/, /^Weekly: 34%/]],
    [provider("antigravity", [geminiSession, geminiWeekly]), [], [/^Gemini Model Weekly: 56%/]],
    [
      provider("antigravity", []),
      [httpSource([geminiSession, geminiWeekly])],
      [/^Gemini Model Weekly: 56%/],
    ],
  ] as const) {
    await using screen = await render(detailsPanel(target, [...sources]));
    await screen.getByRole("button").click();
    for (const name of shown) {
      await expect.element(screen.getByRole("link", { name })).toBeVisible();
    }
    expect(screen.getByRole("link").elements()).toHaveLength(shown.length);
    expect(screen.container.textContent).not.toMatch(/Fable|5 Hours|\+1/);
  }
  await using empty = await render(detailsPanel(provider("claudeAgent", [fable])));
  expect(empty.container.textContent).toBe("");
});
