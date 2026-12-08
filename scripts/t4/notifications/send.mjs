#!/usr/bin/env node
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp2 from "node:http2";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

const ORIGIN = "https://api.push.apple.com";
const TOPIC = "fr.emaxconseils.t4";
const TEAM = "GY9P9U75F3";
const TITLES = new Map([
  ["approval", "Validation en attente"],
  ["question", "Question en attente"],
  ["completed", "Tour terminé"],
  ["failed", "Tour en échec"],
]);

export function providerToken({ key, keyId, teamId, now = Date.now() }) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "ES256", kid: keyId });
  const claims = encode({ iss: teamId, iat: Math.floor(now / 1000) });
  const unsigned = `${header}.${claims}`;
  const signature = NodeCrypto.sign("sha256", Buffer.from(unsigned), {
    key,
    dsaEncoding: "ieee-p1363",
  });
  return `${unsigned}.${signature.toString("base64url")}`;
}

export function buildRequest({ token, jwt, environmentId, threadId, threadTitle, kind }) {
  // Apple does not promise a fixed device-token length.
  if (!token || !/^(?:[a-f0-9]{2})+$/i.test(token))
    throw new Error("Jeton APNs hexadécimal attendu.");
  const title = TITLES.get(kind);
  if (!title)
    throw new Error("Type d’événement attendu : approval, question, completed ou failed.");
  if (
    ![environmentId, threadId, threadTitle].every(
      (value) => value && value === value.trim() && value.isWellFormed(),
    )
  ) {
    throw new Error("Renseigner l’environnement, l’identifiant du fil et son titre.");
  }
  const body = JSON.stringify({
    aps: {
      alert: { title, body: threadTitle },
      sound: "default",
      "thread-id": `${encodeURIComponent(environmentId)}/${encodeURIComponent(threadId)}`,
    },
    t4: { v: 1, environmentId, threadId, kind },
  });
  if (Buffer.byteLength(body) > 4096) throw new Error("La charge utile APNs dépasse 4 096 octets.");
  return {
    origin: ORIGIN,
    headers: {
      ":method": "POST",
      ":path": `/3/device/${token}`,
      authorization: `bearer ${jwt}`,
      "content-type": "application/json",
      "apns-topic": TOPIC,
      "apns-push-type": "alert",
      "apns-priority": "10",
      "apns-expiration": "0",
    },
    body,
  };
}

export function readResponse(headers, body) {
  let reason = null;
  try {
    const data = body && JSON.parse(body);
    if (typeof data?.reason === "string") reason = data.reason;
  } catch {
    // Preserve the HTTP status when an intermediary supplies an empty or non-JSON body.
  }
  return { status: Number(headers[":status"]), reason, apnsId: headers["apns-id"] ?? null };
}

function readPrivateFile(path) {
  if ((NodeFS.statSync(path).mode & 0o077) !== 0)
    throw new Error(`Accès privé requis pour ${path}.`);
  return NodeFS.readFileSync(path, "utf8");
}

function credentials(directory) {
  const { keyId, teamId } = JSON.parse(
    readPrivateFile(NodePath.join(directory, "credentials.json")),
  );
  if (teamId !== TEAM || !/^[A-Z0-9]{10}$/.test(keyId)) {
    throw new Error("Identifiants de clé APNs et d’équipe EMAX attendus.");
  }
  const key = NodeCrypto.createPrivateKey(
    readPrivateFile(NodePath.join(directory, `AuthKey_${keyId}.p8`)),
  );
  if (key.asymmetricKeyDetails?.namedCurve !== "prime256v1") {
    throw new Error("Clé APNs ES256 attendue.");
  }
  return { key, keyId, teamId };
}

async function send({ origin, headers, body }) {
  const client = NodeHttp2.connect(origin);
  try {
    return await new Promise((resolve, reject) => {
      client.on("error", reject);
      const request = client.request({
        ...headers,
        [NodeHttp2.sensitiveHeaders]: ["authorization"],
      });
      let responseHeaders;
      let responseBody = "";
      request.setTimeout(15000, () => request.destroy(new Error("Délai de réponse APNs dépassé.")));
      request.setEncoding("utf8");
      request.on("response", (received) => (responseHeaders = received));
      request.on("data", (chunk) => (responseBody += chunk));
      request.on("error", reject);
      request.on("end", () => {
        if (responseHeaders) resolve(readResponse(responseHeaders, responseBody));
        else reject(new Error("Connexion APNs fermée sans réponse HTTP."));
      });
      request.end(body);
    });
  } finally {
    client.destroy();
  }
}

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
