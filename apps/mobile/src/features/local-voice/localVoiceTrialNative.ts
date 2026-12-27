import { AuthTerminalOperateScope } from "@t3tools/contracts/auth";
import { requireOptionalNativeModule } from "expo";

import { readPreviewTunnelUrl } from "../../state/previewTunnel";
import { readEnvironmentScope } from "../../state/session";
import { createLocalVoiceTrial, type VoiceNative } from "./localVoiceTrial";

export const localVoiceTrial = createLocalVoiceTrial({
  getNative: () => requireOptionalNativeModule<VoiceNative>("T4LocalVoice"),
  hasTerminalScope: (environmentId) =>
    readEnvironmentScope(environmentId, AuthTerminalOperateScope),
  readTunnel: readPreviewTunnelUrl,
});
