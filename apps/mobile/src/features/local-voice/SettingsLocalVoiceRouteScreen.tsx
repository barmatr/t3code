import { useFocusEffect } from "@react-navigation/native";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react-native";
import { useState, useSyncExternalStore } from "react";
import { Linking, Platform, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useEnvironments } from "../../state/environments";
import { mobilePreferencesAtom } from "../../state/preferences";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { useGlobalVoiceInput } from "../voice-input/VoiceInputProvider";
import { voiceTrialBusy } from "./localVoiceTrial";
import { localVoiceTrial } from "./localVoiceTrialNative";

export function SettingsLocalVoiceRouteScreen() {
  const gt = useGT();
  const enabled = useAtomValue(
    mobilePreferencesAtom,
    (result) => AsyncResult.isSuccess(result) && result.value.localVoiceTrialEnabled === true,
  );
  return (
    <SettingsScreen title={gt`Local conversation (trial)`}>
      {enabled && Platform.OS === "ios" ? <LocalVoiceTrialContent /> : null}
    </SettingsScreen>
  );
}

function keepVoiceScreenOpen() {
  const timer = setInterval(localVoiceTrial.renewScreen, 150);
  return () => {
    clearInterval(timer);
    localVoiceTrial.leaveScreen();
  };
}

function LocalVoiceTrialContent() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { environments } = useEnvironments();
  const dictation = useGlobalVoiceInput();
  const session = useSyncExternalStore(localVoiceTrial.subscribe, localVoiceTrial.getSnapshot);
  const [pickedEnvironment, setPickedEnvironment] = useState<EnvironmentId | null>(
    session.target?.environmentId ?? null,
  );
  const [portInput, setPortInput] = useState(String(session.target?.port ?? 49217));
  const busy = voiceTrialBusy(session.state);
  const pair = session.state === "association" || session.state === "confirming";
  const inCall = ["listening", "thinking", "speaking", "muted"].includes(session.state);
  const environmentId =
    pickedEnvironment ?? (environments.length === 1 ? environments[0]?.environmentId : undefined);
  const port = /^\d{4,5}$/.test(portInput) ? Number(portInput) : 0;
  const canStart =
    Boolean(environmentId && environments.some((item) => item.environmentId === environmentId)) &&
    !dictation.isBusy &&
    port >= 1024 &&
    port <= 65535;
  const settingsLabel = gt`Settings`;
  const environmentsLabel = gt`Environments`;

  useFocusEffect(keepVoiceScreenOpen);

  const status = {
    idle: "",
    checking: gt`Checking the connection`,
    connecting: gt`Connecting to the Mac`,
    association: gt`Confirm the first connection`,
    confirming: gt`Confirming the connection`,
    paired: gt`iPhone paired. You can call Sophon.`,
    loading: gt`Sophon is getting ready`,
    listening: gt`Listening`,
    thinking: gt`I’m thinking`,
    speaking: gt`Speaking`,
    muted: gt`Microphone muted`,
    closing: gt`Closing the connection`,
    ended: gt`Connection closed`,
    unavailable: gt`Private connection unavailable`,
    microphoneDenied: gt`Microphone access is denied for T4.`,
    audioFailed: gt`Microphone or speaker unavailable`,
    ssd: gt`Connect SSD ${{ volume: session.volume ?? "" }}`,
    disk: gt`The Mac has less than 10 GB of free internal storage.`,
    build: gt`An iOS build is running on the Mac.`,
  }[session.state];

  return (
    <ScreenScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      className="flex-1"
      contentContainerClassName="gap-6 px-5 pt-4"
      contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
    >
      <AppText className="text-base text-foreground-muted">
        {gt`Try a model running on your Mac. It has no access to your threads or agents.`}
      </AppText>
      {!busy ? (
        <View className="gap-4">
          {dictation.isBusy ? (
            <AppText className="text-foreground-muted">{gt`Finish dictation before calling Sophon.`}</AppText>
          ) : null}
          <ListSection title={gt`Mac`}>
            {environments.map((environment, index) => (
              <ListChoiceRow
                key={environment.environmentId}
                label={environment.label}
                selected={environment.environmentId === environmentId}
                separated={index > 0}
                onPress={() => setPickedEnvironment(environment.environmentId)}
              />
            ))}
            {environments.length === 0 ? (
              <AppText className="px-4 py-3 text-foreground-muted">
                {gt`Connect your Mac in ${{ settings: settingsLabel }} → ${{ environments: environmentsLabel }} first.`}
              </AppText>
            ) : null}
          </ListSection>
          <View className="gap-2">
            <AppText className="text-sm text-foreground-muted">{gt`Trial port on the Mac`}</AppText>
            <TextInput
              accessibilityLabel={gt`Trial port on the Mac`}
              className="min-h-12 rounded-xl bg-grouped-card px-4 text-foreground"
              value={portInput}
              onChangeText={setPortInput}
              inputMode="numeric"
              maxLength={5}
            />
          </View>
        </View>
      ) : null}
      {status ? (
        <View className="gap-3 rounded-2xl bg-grouped-card p-5">
          <AppText
            accessibilityLiveRegion="polite"
            className="text-lg font-t3-semibold text-foreground"
          >
            {status}
          </AppText>
          {session.state === "unavailable" && session.verifyHost ? (
            <AppText className="text-foreground-muted">
              {session.volume
                ? gt`Check that SSD ${{ volume: session.volume }} is connected and that the trial is open on the Mac.`
                : gt`Check that the SSD is connected and that the trial is open on the Mac.`}
            </AppText>
          ) : null}
          {pair ? (
            <>
              <AppText className="text-3xl font-t3-semibold tracking-widest text-foreground">
                {session.code}
              </AppText>
              <AppText className="text-foreground-muted">
                {gt`Compare this code with the one in the window on your Mac. Confirm on the Mac first, then here.`}
              </AppText>
            </>
          ) : null}
          {inCall ? (
            <>
              <AppText className="text-foreground-muted">
                {session.muted ? gt`Microphone muted` : gt`Microphone on`}
              </AppText>
              {session.firstSoundMs !== undefined ? (
                <AppText className="text-foreground-muted">{gt`Estimated time to first sound · ${{ milliseconds: session.firstSoundMs }} ms`}</AppText>
              ) : null}
              {session.cutMs !== undefined ? (
                <AppText className="text-foreground-muted">{gt`Estimated time to silence after interruption · ${{ milliseconds: session.cutMs }} ms`}</AppText>
              ) : null}
            </>
          ) : null}
        </View>
      ) : null}
      <View className="flex-row flex-wrap gap-3">
        {!busy ? (
          <Button
            tone="primary"
            label={gt`Connect to Sophon`}
            disabled={!canStart}
            onPress={() => {
              if (environmentId && canStart) void localVoiceTrial.start({ environmentId, port });
            }}
          />
        ) : null}
        {session.state === "association" ? (
          <Button tone="primary" label={gt`The codes match`} onPress={localVoiceTrial.confirm} />
        ) : null}
        {inCall ? (
          <Button
            label={session.muted ? gt`Unmute microphone` : gt`Mute microphone`}
            onPress={() => localVoiceTrial.setMuted(!session.muted)}
          />
        ) : null}
        {busy && session.state !== "closing" ? (
          <Button
            tone={inCall ? "danger" : "secondary"}
            label={inCall ? gt`Hang up` : gt`Cancel`}
            onPress={localVoiceTrial.stop}
          />
        ) : null}
        {session.state === "microphoneDenied" ? (
          <Button label={gt`Open Settings`} onPress={() => void Linking.openSettings()} />
        ) : null}
      </View>
    </ScreenScrollView>
  );
}
