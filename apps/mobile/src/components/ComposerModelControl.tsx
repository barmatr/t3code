import { useAtomValue } from "@effect/atom-react";
import { instanceUsageReader } from "@t3tools/shared/usageLimits";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { useGT, useMessages } from "gt-react-native";
import {
  buildTraitsTriggerDisplay,
  getPromptControlledTraits,
  isReasoningControl,
} from "@t3tools/client-runtime/model-traits";
import type { ModelOption } from "../lib/modelOptions";
import { resolveProviderOptionDescriptors } from "../lib/providerOptions";
import { environmentPresentations } from "../state/presentation";
import { useNowMinuteMs } from "../lib/clock";
import { SubscriptionUsageGauge } from "../features/threads/SubscriptionUsageGauge";
import { ComposerInlineControl } from "./ComposerToolbar";
import { ProviderIcon, ProviderInstanceIcon, providerInstanceNameLabel } from "./ProviderIcon";

function SelectedModelUsage({
  environmentId,
  selection,
}: {
  environmentId: EnvironmentId;
  selection: ModelSelection;
}) {
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const now = useNowMinuteMs();
  const usage = instanceUsageReader(presentations, now)(
    environmentId,
    selection.instanceId,
    selection.model,
  );
  return <SubscriptionUsageGauge usedPercent={usage?.usedPercent ?? null} size={14} />;
}

export function ComposerModelControl(props: {
  readonly environmentId: EnvironmentId;
  readonly modelOption: ModelOption | null;
  readonly selection: ModelSelection | null;
  readonly provider: ProviderDriverKind | undefined;
  readonly reportedSelection?: ModelSelection | null | undefined;
  readonly prompt: string;
  readonly surfaceColor: string;
  readonly disabled?: boolean;
  readonly size?: "regular" | "large";
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const descriptors = resolveProviderOptionDescriptors({
    capabilities: props.modelOption?.capabilities,
    selections: props.selection?.options,
  });
  const promptTraits = getPromptControlledTraits(descriptors, props.prompt);
  const summary = props.provider
    ? buildTraitsTriggerDisplay(
        {
          descriptors: descriptors.filter(isReasoningControl),
          primarySelectDescriptorId: promptTraits.primarySelectDescriptor?.id ?? null,
          ultrathinkPromptControlled: promptTraits.ultrathinkPromptControlled,
          modelSelection: props.selection,
          reportedModelSelection: props.reportedSelection,
        },
        m,
      ).label
    : "";
  const badge = props.modelOption?.providerBadge;
  const label = props.modelOption?.label ?? props.selection?.model ?? gt`Choose model`;
  const providerNameLabel = badge
    ? providerInstanceNameLabel({
        provider: props.modelOption?.providerDriver,
        iconUrl: props.modelOption?.providerIconUrl,
        displayName: badge.displayName,
        showBadge: badge.showBadge,
      })
    : null;
  const shortLabel = props.modelOption?.shortName ?? label;
  const compactReasoning = summary.toLowerCase().replace(/\b(?:extra[ -]high|xhigh)\b/g, "extra-h");
  return (
    <ComposerInlineControl
      accessibilityLabel={[gt`Model and reasoning settings`, label, providerNameLabel, summary]
        .filter(Boolean)
        .join(", ")}
      size={props.size}
      disabled={props.disabled}
      emphasized
      renderIcon={(size) =>
        badge?.showBadge ? (
          <ProviderInstanceIcon
            iconUrl={props.modelOption?.providerIconUrl}
            provider={props.modelOption?.providerDriver}
            displayName={badge.displayName}
            accentColor={badge.accentColor}
            badgeText={badge.initials}
            showBadge
            surfaceColor={props.surfaceColor}
            size={size}
          />
        ) : (
          <ProviderIcon
            iconUrl={props.modelOption?.providerIconUrl}
            provider={props.modelOption?.providerDriver}
            size={size}
          />
        )
      }
      suffix={
        props.selection ? (
          <SelectedModelUsage environmentId={props.environmentId} selection={props.selection} />
        ) : null
      }
      suffixWidth={14}
      label={shortLabel}
      subtitle={
        compactReasoning.length > 10
          ? `${compactReasoning.slice(0, 9)}…`
          : compactReasoning || "n/a"
      }
      maxWidth={150}
      onPress={props.onPress}
    />
  );
}
