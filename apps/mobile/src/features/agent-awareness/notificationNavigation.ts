import * as Notifications from "expo-notifications";

import { whenRootNavigationReady } from "../../lib/rootNavigation";
import { consumeAndroidLaunchIntent } from "../../native/androidLaunchIntent";
import { supportsT4SystemPush } from "../system-push/capability";
import { isRemoteNotification, t4PushTarget } from "../system-push/payload";
import { waitForThreadShell } from "../threads/threadForkNavigation";
import { setAndroidThreadOnScreen } from "./androidNotifications";
import { foregroundNotificationBehavior } from "./foregroundNotificationBehavior";
import { routeAgentNotificationResponseOnce, threadDeepLinkOnScreen } from "./notificationPayload";
import { consumeLastAgentNotificationResponse } from "./notificationResponseConsumer";

let deepLinkOnScreen: string | null = null;

/** Called with the workspace pathname on every root navigation state change. */
export function setAgentNotificationPathname(pathname: string): void {
  deepLinkOnScreen = threadDeepLinkOnScreen(pathname);
  setAndroidThreadOnScreen(deepLinkOnScreen);
}

/**
 * App-lifetime notification presentation and tap routing, including cold starts.
 */
export function installAgentNotificationNavigation(navigate: (href: string) => void): () => void {
  let disposed = false;
  const handledResponseIds = new Set<string>();
  const t4SystemPush = supportsT4SystemPush();
  let latestTap = 0;
  Notifications.setNotificationHandler({
    handleNotification: (notification) =>
      Promise.resolve(foregroundNotificationBehavior(notification, deepLinkOnScreen, t4SystemPush)),
  });

  const handleResponse = (response: Notifications.NotificationResponse): void => {
    if (t4SystemPush && isRemoteNotification(response.notification)) {
      const id = response.notification.request.identifier;
      if (handledResponseIds.has(id)) return;
      handledResponseIds.add(id);
      const tap = ++latestTap;
      const target = t4PushTarget(response);
      if (target) {
        // A cold start can receive the tap before the saved thread shells hydrate.
        void waitForThreadShell(target.ref).then((known) => {
          if (known && tap === latestTap) navigate(target.href);
        });
      }
      return;
    }
    routeAgentNotificationResponseOnce({ handledResponseIds, response, navigate });
  };
  const subscription = Notifications.addNotificationResponseReceivedListener(handleResponse);
  void consumeLastAgentNotificationResponse({
    getLastResponse: () => Notifications.getLastNotificationResponseAsync(),
    clearLastResponse: async () => {
      await Notifications.clearLastNotificationResponseAsync();
      if (disposed) return;
      // Wait for root navigation readiness so Android's ReactContext has an attached currentActivity.
      whenRootNavigationReady(() => {
        if (disposed) return;
        void consumeAndroidLaunchIntent("notification").catch((error: unknown) => {
          console.warn("[notifications] failed to consume launch notification intent", error);
        });
      });
    },
    handleResponse,
  });

  return () => {
    latestTap++;
    disposed = true;
    subscription.remove();
    Notifications.setNotificationHandler(null);
  };
}
