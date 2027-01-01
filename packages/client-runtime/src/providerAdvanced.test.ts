import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { describe, expect, it } from "vite-plus/test";

import { autoUpdateTargets } from "./providerAdvanced.ts";
import type { ProvidersEnvironment } from "./providersMatrix.ts";

const machine = (id: string, capabilities: { readonly threadGroups?: boolean } | null) =>
  ({
    environmentId: EnvironmentId.make(id),
    label: id,
    canManage: true,
    canWriteSettings: true,
    providers: [],
    config:
      capabilities === null
        ? null
        : { environment: { capabilities }, settings: DEFAULT_SERVER_SETTINGS },
  }) as unknown as ProvidersEnvironment;

describe("autoUpdateTargets", () => {
  it("leaves out offline machines and servers too old to keep the setting", () => {
    const targets = autoUpdateTargets([
      machine("recent", { threadGroups: true }),
      machine("older", {}),
      machine("offline", null),
    ]);
    expect(targets.map(({ environment }) => environment.label)).toEqual(["recent"]);
  });
});
