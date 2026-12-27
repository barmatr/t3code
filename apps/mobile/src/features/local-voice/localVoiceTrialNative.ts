import { AuthTerminalOperateScope } from "@t3tools/contracts/auth";
import { requireOptionalNativeModule } from "expo";

import { readPreviewTunnelUrl } from "../../state/previewTunnel";
import { readEnvironmentScope, readEnvironmentScopeDenied } from "../../state/session";
import { createLocalVoiceTrial, type VoiceNative } from "./localVoiceTrial";

export const localVoiceTrial = createLocalVoiceTrial({
  getNative: () => requireOptionalNativeModule<VoiceNative>("T4LocalVoice"),
  readTerminalScope: (environmentId) => {
    if (readEnvironmentScope(environmentId, AuthTerminalOperateScope)) return "granted";
    return readEnvironmentScopeDenied(environmentId, AuthTerminalOperateScope)
      ? "denied"
      : "unknown";
  },
  readTunnel: readPreviewTunnelUrl,
});
