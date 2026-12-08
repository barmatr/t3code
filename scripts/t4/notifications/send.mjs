#!/usr/bin/env node
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

import { buildRequest, credentials, providerToken, readPrivateFile, send } from "./apns.mjs";

export { buildRequest, providerToken, readResponse } from "./apns.mjs";

async function main() {
  const { values: options } = NodeUtil.parseArgs({
    options: {
      help: { type: "boolean" },
      "config-dir": {
        type: "string",
        default: NodePath.join(NodeOS.homedir(), ".config/t4mobile/apns"),
      },
      "token-file": { type: "string" },
      "environment-id": { type: "string" },
      "thread-id": { type: "string" },
      "thread-title": { type: "string" },
      kind: { type: "string", default: "completed" },
    },
  });
  const usage =
    "Usage : node scripts/t4/notifications/send.mjs --token-file FICHIER --environment-id ID --thread-id ID --thread-title TITRE [--kind completed] [--config-dir DOSSIER]";
  if (options.help) {
    console.log(usage);
    return;
  }
  if (!options["token-file"]) throw new Error(usage);
  const jwt = providerToken(credentials(options["config-dir"]));
  const result = await send(
    buildRequest({
      token: readPrivateFile(options["token-file"]).trim(),
      jwt,
      environmentId: options["environment-id"],
      threadId: options["thread-id"],
      threadTitle: options["thread-title"],
      kind: options.kind,
    }),
  );
  console.log(JSON.stringify(result));
  if (result.status !== 200) process.exitCode = 1;
}

if (process.argv[1] && NodeURL.pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    // JSON/crypto parser errors can quote input. Only expose a curated message or an error code.
    const message = error.constructor === Error && !error.code ? error.message : error.code;
    console.error(message ?? "Impossible d’envoyer la notification APNs.");
    process.exitCode = 1;
  });
}
