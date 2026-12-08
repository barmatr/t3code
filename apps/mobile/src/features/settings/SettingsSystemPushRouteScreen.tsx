import * as Clipboard from "expo-clipboard";
import { IosAuthorizationStatus } from "expo-notifications";
import { msg, useGT, useMessages } from "gt-react-native";
import { useState, useSyncExternalStore } from "react";
import { Linking, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { supportsT4SystemPush } from "../system-push/capability";
import {
  getT4PushState,
  permitsT4Notifications,
  refreshT4NotificationPermission,
  registerT4DeviceToken,
  requestT4NotificationPermission,
  subscribeT4PushState,
} from "../system-push/deviceToken";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";

const AUTHORIZATION_LABEL = {
  [IosAuthorizationStatus.NOT_DETERMINED]: msg("Not requested"),
  [IosAuthorizationStatus.DENIED]: msg("Denied"),
  [IosAuthorizationStatus.AUTHORIZED]: msg("Allowed"),
  [IosAuthorizationStatus.PROVISIONAL]: msg("Provisional"),
  [IosAuthorizationStatus.EPHEMERAL]: msg("Temporary"),
};

export function SettingsSystemPushRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();

  return (
    <SettingsScreen title={gt`System notifications`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-3 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {supportsT4SystemPush() ? (
          <SystemPushSettings />
        ) : (
          <Text className="px-2 text-sm text-foreground-muted">
            {gt`System notifications are unavailable in this build.`}
          </Text>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}

function SystemPushSettings() {
  const gt = useGT();
  const m = useMessages();
  const state = useSyncExternalStore(subscribeT4PushState, getT4PushState, getT4PushState);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const allowed = permitsT4Notifications(state.authorization);
  const authorizationLabel = state.permissionError
    ? gt`Could not read iOS permission`
    : state.authorization === null
      ? gt`Checking`
      : m(AUTHORIZATION_LABEL[state.authorization]);

  async function copy(token: string): Promise<void> {
    const copied = await Clipboard.setStringAsync(token).catch(() => false);
    setCopyFailed(!copied);
    if (copied) setCopiedToken(token);
  }

  return (
    <>
      <SettingsSection title={gt`iOS permission`}>
        <Text className="px-4 py-3 text-foreground" accessibilityLiveRegion="polite">
          {authorizationLabel}
        </Text>
        {state.permissionError ? (
          <SettingsRow
            icon="arrow.clockwise"
            label={gt`Try again`}
            onPress={() => void refreshT4NotificationPermission()}
          />
        ) : state.authorization !== null && !allowed ? (
          state.canAskAgain ? (
            <SettingsRow
              icon="bell.badge"
              label={gt`Allow notifications`}
              onPress={() => void requestT4NotificationPermission()}
            />
          ) : (
            <SettingsRow
              icon="gearshape"
              label={gt`Open iOS Settings`}
              onPress={() => void Linking.openSettings().catch(() => {})}
            />
          )
        ) : null}
      </SettingsSection>
      {allowed ? (
        <SettingsSection title={gt`APNs device token`}>
          {state.token ? (
            <>
              <View className="px-4 py-3">
                <Text selectable className="font-mono text-foreground">
                  {state.token}
                </Text>
              </View>
              <SettingsRow
                icon="doc.on.doc"
                label={copiedToken === state.token ? gt`Token copied` : gt`Copy token`}
                onPress={() => {
                  if (state.token) void copy(state.token);
                }}
              />
              {copyFailed ? (
                <Text className="px-4 pb-3 text-foreground-muted">
                  {gt`Could not copy the token.`}
                </Text>
              ) : null}
            </>
          ) : (
            <>
              <Text className="px-4 py-3 text-foreground-muted" accessibilityLiveRegion="polite">
                {state.registrationError
                  ? gt`Could not get the APNs token.`
                  : gt`Waiting for an APNs token…`}
              </Text>
              {state.registrationError ? (
                <SettingsRow
                  icon="arrow.clockwise"
                  label={gt`Try again`}
                  onPress={() => void registerT4DeviceToken()}
                />
              ) : null}
            </>
          )}
        </SettingsSection>
      ) : null}
    </>
  );
}
