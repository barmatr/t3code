import type { Notification, NotificationBehavior, NotificationResponse } from "expo-notifications";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const native = vi.hoisted(() => ({
  permission: vi.fn(),
  request: vi.fn(),
  getToken: vi.fn(),
  onToken: vi.fn(),
  onAppState: vi.fn(),
  handler: vi.fn(),
  onResponse: vi.fn(),
  lastResponse: vi.fn(),
  clearResponse: vi.fn(),
  waitForThread: vi.fn(),
  remove: vi.fn(),
  supported: true,
}));

vi.mock("expo-notifications", () => ({
  DEFAULT_ACTION_IDENTIFIER: "default",
  IosAuthorizationStatus: {
    NOT_DETERMINED: 0,
    DENIED: 1,
    AUTHORIZED: 2,
    PROVISIONAL: 3,
    EPHEMERAL: 4,
  },
  getPermissionsAsync: native.permission,
  requestPermissionsAsync: native.request,
  getDevicePushTokenAsync: native.getToken,
  addPushTokenListener: native.onToken,
  setNotificationHandler: native.handler,
  addNotificationResponseReceivedListener: native.onResponse,
  getLastNotificationResponseAsync: native.lastResponse,
  clearLastNotificationResponseAsync: native.clearResponse,
}));
vi.mock("react-native", () => ({ AppState: { addEventListener: native.onAppState } }));
vi.mock("./capability", () => ({ supportsT4SystemPush: () => native.supported }));
vi.mock("../threads/threadForkNavigation", () => ({ waitForThreadShell: native.waitForThread }));
vi.mock("../../native/androidLaunchIntent", () => ({
  consumeAndroidLaunchIntent: vi.fn(() => Promise.resolve()),
}));
vi.mock("../../lib/rootNavigation", () => ({
  whenRootNavigationReady: (callback: () => void) => callback(),
}));
vi.mock("../agent-awareness/androidNotifications", () => ({
  setAndroidThreadOnScreen: vi.fn(),
}));

const granted = { ios: { status: 2 }, canAskAgain: true };
const undetermined = { ios: { status: 0 }, canAskAgain: true };
const denied = { ios: { status: 1 }, canAskAgain: false };
const metadata = { v: 1, environmentId: "mac/1", threadId: "fil 1", kind: "completed" };
const fixture = (t4: unknown = metadata) =>
  ({
    actionIdentifier: "default",
    notification: {
      date: 1,
      request: {
        identifier: "received-1",
        trigger: { type: "push", payload: { t4 } },
        content: { data: { deepLink: "/threads/other/route" } },
      },
    },
  }) as unknown as NotificationResponse;

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  native.supported = true;
  native.onToken.mockReturnValue({ remove: native.remove });
  native.onAppState.mockReturnValue({ remove: native.remove });
  native.onResponse.mockReturnValue({ remove: native.remove });
  native.permission.mockResolvedValue(undetermined);
  native.request.mockResolvedValue(granted);
  native.getToken.mockResolvedValue({ type: "ios", data: "0123AB" });
  native.lastResponse.mockResolvedValue(null);
  native.clearResponse.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("T4 APNs device token", () => {
  it("only requests permission from the explicit action, then tracks token rotations", async () => {
    const runtime = await import("./deviceToken");
    const dispose = runtime.installT4DeviceTokenRegistration();
    await runtime.refreshT4NotificationPermission();
    expect(runtime.getT4PushState().authorization).toBe(0);
    expect(native.request).not.toHaveBeenCalled();
    expect(native.getToken).not.toHaveBeenCalled();
    await runtime.requestT4NotificationPermission();
    expect(native.request).toHaveBeenCalledOnce();
    expect(native.getToken).toHaveBeenCalledOnce();
    expect(runtime.getT4PushState().token).toBe("0123AB");

    const onToken = native.onToken.mock.calls[0]![0];
    onToken({ type: "android", data: "AABB" });
    expect(runtime.getT4PushState().token).toBe("0123AB");
    onToken({ type: "ios", data: "CAFE" });
    expect(runtime.getT4PushState().token).toBe("CAFE");
    expect(native.getToken).toHaveBeenCalledOnce();

    native.permission.mockResolvedValue(denied);
    native.onAppState.mock.calls[0]![1]("active");
    await runtime.refreshT4NotificationPermission();
    expect(runtime.getT4PushState().authorization).toBe(1);
    expect(runtime.getT4PushState().token).toBeNull();
    onToken({ type: "ios", data: "DADA" });
    expect(runtime.getT4PushState().token).toBeNull();
    dispose();
    expect(native.remove).toHaveBeenCalledTimes(2);
  });

  it("registers on launch with prior authorization and can retry a failed registration", async () => {
    native.permission.mockResolvedValue(granted);
    native.getToken.mockRejectedValueOnce(new Error("network unavailable"));
    const runtime = await import("./deviceToken");
    const dispose = runtime.installT4DeviceTokenRegistration();
    await runtime.refreshT4NotificationPermission();
    expect(native.request).not.toHaveBeenCalled();
    expect(runtime.getT4PushState().registrationError).toBe(true);
    await runtime.registerT4DeviceToken();
    expect(runtime.getT4PushState().token).toBe("0123AB");
    expect(runtime.getT4PushState().registrationError).toBe(false);
    dispose();
  });

  it("does not install the APNs runtime on an unsupported build", async () => {
    native.supported = false;
    const runtime = await import("./deviceToken");
    runtime.installT4DeviceTokenRegistration()();
    expect(native.permission).not.toHaveBeenCalled();
    expect(native.onToken).not.toHaveBeenCalled();
  });
});

describe("T4 direct APNs presentation and navigation", () => {
  it("suppresses the system UI and sound in foreground independently of the displayed thread", async () => {
    const { installAgentNotificationNavigation } =
      await import("../agent-awareness/notificationNavigation");
    const dispose = installAgentNotificationNavigation(vi.fn());
    const handler = native.handler.mock.calls[0]![0] as {
      handleNotification: (notification: Notification) => Promise<NotificationBehavior>;
    };
    expect(await handler.handleNotification(fixture().notification)).toEqual({
      shouldShowBanner: false,
      shouldShowList: false,
      shouldPlaySound: false,
      shouldSetBadge: false,
    });
    dispose();
  });

  it("routes a cold-start tap once after the thread is known, using only t4 metadata", async () => {
    const response = fixture();
    native.lastResponse.mockResolvedValue(response);
    let resolveKnown: (known: boolean) => void = () => {};
    native.waitForThread.mockReturnValue(
      new Promise<boolean>((resolve) => (resolveKnown = resolve)),
    );
    const { installAgentNotificationNavigation } =
      await import("../agent-awareness/notificationNavigation");
    const navigate = vi.fn();
    const dispose = installAgentNotificationNavigation(navigate);
    native.onResponse.mock.calls[0]![0](response);
    await Promise.resolve();
    expect(native.waitForThread).toHaveBeenCalledExactlyOnceWith({
      environmentId: "mac/1",
      threadId: "fil 1",
    });
    expect(native.clearResponse).toHaveBeenCalledOnce();
    expect(navigate).not.toHaveBeenCalled();
    resolveKnown(true);
    await Promise.resolve();
    expect(navigate).toHaveBeenCalledExactlyOnceWith("/threads/mac%2F1/fil%201");
    dispose();
  });

  it.each([
    null,
    { ...metadata, v: 2 },
    { ...metadata, kind: "progress" },
    { ...metadata, threadId: "" },
  ])("ignores missing or invalid T4 metadata (%j) on a remote tap", async (t4) => {
    const { installAgentNotificationNavigation } =
      await import("../agent-awareness/notificationNavigation");
    const navigate = vi.fn();
    const dispose = installAgentNotificationNavigation(navigate);
    native.onResponse.mock.calls[0]![0](fixture(t4));
    expect(native.waitForThread).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    dispose();
  });

  it("does not navigate to an unknown thread", async () => {
    native.waitForThread.mockResolvedValue(false);
    const { installAgentNotificationNavigation } =
      await import("../agent-awareness/notificationNavigation");
    const navigate = vi.fn();
    const dispose = installAgentNotificationNavigation(navigate);
    native.onResponse.mock.calls[0]![0](fixture());
    await Promise.resolve();
    expect(native.waitForThread).toHaveBeenCalledOnce();
    expect(navigate).not.toHaveBeenCalled();
    dispose();
  });
});
