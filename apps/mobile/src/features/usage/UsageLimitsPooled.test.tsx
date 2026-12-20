import { act, createContext, useLayoutEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";
import type { LimitAccount } from "@t3tools/shared/usageLimits";

const NOW = Date.parse("2026-12-20T06:00:00.000Z");
const WEEK_MINUTES = 7 * 24 * 60;
// Halfway through the week, so the pace tick sits at 50% of each segment.
const RESETS_AT = new Date(NOW + (WEEK_MINUTES / 2) * 60_000).toISOString();
const SEGMENT = { width: 150, height: 36 };
const LABEL = { x: 8, y: 8, width: 100, height: 20 };

type LayoutProps = {
  readonly className?: string;
  readonly style?: object;
  readonly children?: ReactNode;
  readonly onLayout?: (event: { nativeEvent: { layout: object } }) => void;
};

// Stands in for native layout: each measured view reports the size the real screen would give it.
function layoutFor(className = "") {
  if (className === "flex-row gap-1") return { x: 0, y: 0, width: 2 * SEGMENT.width, height: 36 };
  if (className === "absolute inset-0") return { x: 0, y: 0, ...SEGMENT };
  if (className.startsWith("min-w-0 shrink flex-row items-center")) return LABEL;
  return { x: 0, y: 0, width: 0, height: 0 };
}

function MeasuredView({ className, style, children, onLayout }: LayoutProps) {
  useLayoutEffect(() => {
    onLayout?.({ nativeEvent: { layout: layoutFor(className) } });
  }, [className, onLayout]);
  return (
    <div data-class={className} style={style as never}>
      {children}
    </div>
  );
}

vi.mock("react-native", () => ({
  View: MeasuredView,
  Pressable: MeasuredView,
}));
vi.mock("react-native-svg", () => ({
  Svg: ({ children }: { children?: ReactNode }) => <svg>{children}</svg>,
  Defs: () => null,
  Pattern: () => null,
  Path: () => null,
  Rect: (props: { width?: string; x?: string; fill?: string }) => (
    <rect data-width={props.width} data-x={props.x ?? "0"} data-fill={props.fill} />
  ),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ProviderIcon", () => ({ ProviderIcon: () => null }));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: () => null }));
vi.mock("../settings/components/SettingsScreen", () => ({ SettingsScreen: () => null }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: vi.fn() }));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: vi.fn() }) }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("../../lib/clock", () => ({ useNowMinuteMs: () => NOW }));
vi.mock("../../lib/openExternalUrl", () => ({ tryOpenExternalUrl: vi.fn() }));
vi.mock("../../state/presentation", () => ({
  environmentPresentations: { presentationsWithProvidersAtom: {} },
}));
vi.mock("../../native/v5-workspace-context", () => ({
  NativeWorkspaceTabActivityContext: createContext(null),
}));
vi.mock("../home/home-route-visibility", () => ({
  useAtomValueWhileVisible: () => new Map([["environment", {}]]),
}));
vi.mock("./UsageLimitsSection", () => ({
  refillLabel: () => null,
  resetLabels: () => null,
  ResetCredits: () => null,
}));
vi.mock("./usageProviders", () => ({
  usageProviderKind: () => "claude",
  useProviderColors: () => ({ claude: "#d97757" }),
}));
vi.mock("@t3tools/client-runtime/provider-clients", () => ({
  providerClients: new Map([["claudeAgent", { label: "Claude" }]]),
}));
vi.mock("@t3tools/client-runtime/state/provider-instance-display", () => ({
  normalizeProviderAccentColor: () => null,
}));
vi.mock("@t3tools/shared/usageLimitsCopy", () => ({
  collectLimitNotices: () => [],
  collectExternalUsageLinks: () => [],
  cursorUsageWindowDetails: () => undefined,
}));
vi.mock("@t3tools/shared/usageLimits", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@t3tools/shared/usageLimits")>()),
  collectLimitAccounts: () => [account("low@example.com", 12), account("high@example.com", 88)],
  collectHttpQuotaSources: () => [],
}));

function account(email: string, usedPercent: number): LimitAccount {
  return {
    key: email,
    driver: "claudeAgent" as LimitAccount["driver"],
    displayName: null,
    email,
    plan: undefined,
    accentColor: undefined,
    environments: [],
    sourceLabel: null,
    redeem: null,
    limits: {
      checkedAt: new Date(NOW).toISOString(),
      windows: [
        {
          id: "weekly",
          kind: "weekly",
          label: "Weekly",
          usedPercent,
          resetsAt: RESETS_AT,
          windowDurationMins: WEEK_MINUTES,
        },
      ],
    },
  } as LimitAccount;
}

import { UsageLimitsSection } from "./UsageLimitsPooled";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement | null = null;
afterEach(() => host?.remove());

async function renderUsage() {
  host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <UsageLimitsSection now={NOW} failedLabels={[]} selectedEnvironmentIds={null} wide />,
    );
  });
  return host;
}

it("says and fills the used share for a low and a high account, never what is left", async () => {
  const screen = await renderUsage();
  const text = screen.textContent ?? "";
  // Header: the pool's used share in large type, then "used".
  expect(text).toMatch(/50%\s*used/);
  // Each bar labels its own used share.
  expect(text).toContain("12% used");
  expect(text).toContain("88% used");
  expect(text).not.toMatch(/left/i);

  // Each segment fills with the share its own label says is used.
  const segments = [...screen.querySelectorAll<HTMLElement>("[data-class^='h-9 ']")];
  expect(segments).toHaveLength(2);
  const drawn = segments.map((segment) => {
    const widths = [...segment.querySelectorAll("rect")]
      .filter((rect) => !rect.getAttribute("data-fill")?.startsWith("url("))
      .map((rect) => rect.getAttribute("data-width"));
    // The tick's gap draws the segment twice, clipped on either side of it.
    expect(new Set(widths).size).toBe(1);
    return { label: segment.textContent?.match(/\d+% used/)?.[0], fill: widths[0] };
  });
  expect(drawn).toEqual(
    expect.arrayContaining([
      { label: "12% used", fill: "12%" },
      { label: "88% used", fill: "88%" },
    ]),
  );
});

it("breaks the pace tick around the label it crosses instead of striking the figure", async () => {
  const screen = await renderUsage();
  const ticks = [...screen.querySelectorAll<HTMLElement>("[data-class*='w-0.5']")];
  // Two segments, each with a tick broken into a stub above and a stub below the label.
  expect(ticks).toHaveLength(4);
  const tickX = SEGMENT.width / 2;
  for (const [above, below] of [ticks.slice(0, 2), ticks.slice(2)] as const) {
    expect(Number.parseFloat(above!.style.left) + 1).toBe(tickX);
    expect(Number.parseFloat(below!.style.left) + 1).toBe(tickX);
    // The upper stub starts at top-0.5 (2px) and ends above the label.
    expect(2 + Number.parseFloat(above!.style.height)).toBeLessThanOrEqual(LABEL.y);
    expect(Number.parseFloat(below!.style.top)).toBeGreaterThanOrEqual(LABEL.y + LABEL.height);
  }
});
