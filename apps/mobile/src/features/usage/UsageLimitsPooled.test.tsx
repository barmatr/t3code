import { act, createContext, useLayoutEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

const NOW = Date.parse("2026-12-20T06:00:00.000Z");
const WEEK_MINUTES = 7 * 24 * 60;
// Halfway through the week, so the pace tick sits at 50% of each segment.
const RESETS_AT = new Date(NOW + (WEEK_MINUTES / 2) * 60_000).toISOString();
const SEGMENT = { width: 150, height: 36 };

const state = vi.hoisted(() => ({ presentations: new Map<string, object>() }));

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
  Rect: (props: { width?: number; x?: number; fill?: string }) => (
    <rect data-width={props.width} data-x={props.x ?? 0} data-fill={props.fill} />
  ),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ProviderIcon", () => ({ ProviderIcon: () => null }));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: () => null }));
vi.mock("../settings/components/SettingsScreen", () => ({ SettingsScreen: () => null }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => true }));
vi.mock("../../state/preferences", () => ({ usageLimitsShowUsedAtom: {} }));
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
  useAtomValueWhileVisible: () => state.presentations,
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
vi.mock("@t3tools/client-runtime/state/provider-instance-display", () => ({
  normalizeProviderAccentColor: () => null,
}));

import { UsageLimitsSection } from "./UsageLimitsPooled";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type WindowKind = "session" | "weekly";
const quota = (id: string, label: string, usedPercent: number, kind: WindowKind = "weekly") => ({
  id,
  kind,
  label,
  usedPercent,
  resetsAt: RESETS_AT,
  windowDurationMins: kind === "weekly" ? WEEK_MINUTES : 300,
});

type Quota = ReturnType<typeof quota>;
const provider = (driver: string, email: string, windows: readonly Quota[]) => ({
  instanceId: `${driver}-${email}`,
  driver,
  enabled: true,
  installed: true,
  status: "ready",
  auth: { status: "authenticated", email },
  models: [],
  usageLimits: { checkedAt: new Date(NOW).toISOString(), windows },
});

function report(providers: readonly object[], usageLimitSources: readonly object[] = []) {
  state.presentations = new Map([
    [
      "environment",
      { entry: { target: { label: "Mac" } }, serverConfig: { providers, usageLimitSources } },
    ],
  ]);
}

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
  report([
    provider("claudeAgent", "low@example.com", [quota("seven_day", "Weekly", 12)]),
    provider("claudeAgent", "high@example.com", [quota("seven_day", "Weekly", 88)]),
  ]);
  const screen = await renderUsage();
  const text = screen.textContent ?? "";
  expect(text).toContain("50% used");
  expect(text).not.toMatch(/left/i);

  // Each segment fills with the share its own label says is used.
  const segments = [...screen.querySelectorAll<HTMLElement>("[data-class^='h-9 ']")];
  const drawn = segments.map((segment) => ({
    label: segment.textContent?.match(/\d+%/)?.[0],
    fill: [...segment.querySelectorAll("rect")]
      .filter((rect) => !rect.getAttribute("data-fill")?.startsWith("url("))
      .map((rect) => Number(rect.getAttribute("data-width")) / SEGMENT.width),
  }));
  expect(drawn).toHaveLength(2);
  expect(drawn).toEqual(
    expect.arrayContaining([
      { label: "12%", fill: [0.12] },
      { label: "88%", fill: [0.88] },
    ]),
  );
});

it("leaves Fable's week and Gemini's five hours out for every account, and nothing else", async () => {
  report([
    provider("codex", "codex@example.com", [
      quota("primary", "Session", 21, "session"),
      quota("secondary", "Weekly", 22),
    ]),
    ...["one", "two"].map((name) =>
      provider("claudeAgent", `${name}@example.com`, [
        quota("five_hour", "Session", 31, "session"),
        quota("seven_day", "Weekly", 32),
        quota("seven_day_opus", "Weekly · Opus", 34),
        quota("seven_day_fable", "Weekly · Fable", 77),
      ]),
    ),
    provider("antigravity", "agy@example.com", [
      quota("gemini-5h", "Gemini · 5-hour", 78, "session"),
      quota("gemini-weekly", "Gemini · Weekly", 42),
    ]),
  ]);
  const text = (await renderUsage()).textContent ?? "";
  expect(text).not.toMatch(/Fable|5 Hours|77%|78%/);
  for (const shown of ["Codex", "21% used", "22% used", "Claude", "31% used", "32% used", "Opus"])
    expect(text).toContain(shown);
  expect(text).toContain("Gemini Model Weekly");
  expect(text).toContain("42% used");
});

it("leaves no empty title, and no notice for the quota it hides", async () => {
  report(
    [
      provider("claudeAgent", "fable@example.com", [
        quota("seven_day_fable", "Weekly · Fable", 77),
      ]),
      provider("antigravity", "agy@example.com", []),
    ],
    [
      {
        id: "hub",
        kind: "http",
        label: "Quota hub",
        origin: "http://hub.test",
        checkedAt: new Date(NOW).toISOString(),
        accounts: [],
        quotaAccounts: [
          {
            id: "agy",
            label: "Hidden account",
            providerInstanceId: "antigravity-agy@example.com",
            windows: [quota("gemini-5h", "Gemini · 5-hour", 78, "session")],
          },
        ],
      },
    ],
  );
  const text = (await renderUsage()).textContent ?? "";
  expect(text).not.toMatch(/Fable|5 Hours|Claude/);
  // The weekly quota of the same account is still announced as missing.
  expect(text).toContain("Gemini Model Weekly: No limits reported.");
});
