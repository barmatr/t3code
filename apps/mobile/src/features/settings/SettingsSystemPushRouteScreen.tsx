import { IosAuthorizationStatus } from "expo-notifications";
import { msg, useGT, useMessages } from "gt-react-native";
import { useSyncExternalStore } from "react";
import { Linking } from "react-native";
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
import {
  getEmitterRegistration,
  retryEmitterRegistration,
  setSystemAlertPreference,
  subscribeEmitterRegistration,
  SYSTEM_ALERT_KINDS,
  t4PushHost,
} from "../system-push/emitterRegistration";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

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
  const allowed = permitsT4Notifications(state.authorization);
  const authorizationLabel = state.permissionError
    ? gt`Could not read iOS permission`
    : state.authorization === null
      ? gt`Checking`
      : m(AUTHORIZATION_LABEL[state.authorization]);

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
      <EmitterSettings allowed={allowed} />
    </>
  );
}

const ALERT_LABEL = {
  approval: msg("Approvals"),
  question: msg("Questions"),
  completed: msg("Finished turns"),
  failed: msg("Failed turns"),
};
const ALERT_ICON = {
  approval: "exclamationmark.shield",
  question: "questionmark.bubble",
  completed: "checkmark.circle",
  failed: "exclamationmark.circle",
} as const;
const ERROR_LABEL = {
  forbidden: msg("Tailscale did not authorize this device."),
  unreachable: msg("Could not reach the Mac. Check your Tailscale connection."),
  expired: msg("Apple rejected this device token."),
  storage: msg("Could not save your notification settings."),
  unavailable: msg("The registration server could not save this device."),
};

function EmitterSettings({ allowed }: { readonly allowed: boolean }) {
  const gt = useGT();
  const m = useMessages();
  const native = useSyncExternalStore(subscribeT4PushState, getT4PushState, getT4PushState);
  const state = useSyncExternalStore(
    subscribeEmitterRegistration,
    getEmitterRegistration,
    getEmitterRegistration,
  );
  const status = !t4PushHost
    ? gt`Registration server is not configured.`
    : state.status === "registered"
      ? gt`Registered with the Mac`
      : state.status === "syncing"
        ? gt`Syncing`
        : native.registrationError
          ? gt`Could not get the APNs token.`
          : allowed && !native.token
            ? gt`Waiting for an APNs token…`
            : gt`Not registered`;
  return (
    <>
      <SettingsSection title={gt`Device registration`}>
        <Text className="px-4 pt-3 text-foreground" accessibilityLiveRegion="polite">
          {status}
        </Text>
        {t4PushHost ? (
          <Text className="px-4 pb-3 text-sm text-foreground-muted">{t4PushHost}</Text>
        ) : null}
        {state.status === "registered" && state.replica === "registered" ? (
          <Text className="px-4 pb-3 text-sm text-foreground">
            {gt`Registered with the remote server`}
          </Text>
        ) : state.status === "registered" && state.replica === "pending" ? (
          <Text className="px-4 pb-3 text-sm text-foreground-muted">
            {gt`Waiting to sync with the remote server`}
          </Text>
        ) : null}
        {state.error ? (
          <Text
            className="px-4 pb-3 text-sm text-foreground-muted"
            accessibilityLiveRegion="polite"
          >
            {m(ERROR_LABEL[state.error])}
          </Text>
        ) : null}
        {native.registrationError || state.error || state.replica === "pending" ? (
          <SettingsRow
            icon="arrow.clockwise"
            label={gt`Try again`}
            onPress={() => {
              if (native.registrationError) void registerT4DeviceToken();
              else retryEmitterRegistration();
            }}
          />
        ) : null}
      </SettingsSection>
      <SettingsSection title={gt`Announce`}>
        {SYSTEM_ALERT_KINDS.map((kind) => (
          <SettingsSwitchRow
            key={kind}
            icon={ALERT_ICON[kind]}
            label={m(ALERT_LABEL[kind])}
            disabled={!state.preferences}
            value={state.preferences?.[kind] ?? true}
            onValueChange={(enabled) => setSystemAlertPreference(kind, enabled)}
          />
        ))}
      </SettingsSection>
    </>
  );
}
