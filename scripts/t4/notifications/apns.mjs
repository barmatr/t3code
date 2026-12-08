import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp2 from "node:http2";
import * as NodePath from "node:path";

const ORIGIN = "https://api.push.apple.com";
const TOPIC = "fr.emaxconseils.t4";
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

export function readPrivateFile(path) {
  if ((NodeFS.statSync(path).mode & 0o077) !== 0)
    throw new Error("Accès privé requis pour le fichier de configuration.");
  return NodeFS.readFileSync(path, "utf8");
}

export function credentials(directory) {
  const { keyId, teamId } = JSON.parse(
    readPrivateFile(NodePath.join(directory, "credentials.json")),
  );
  if (![keyId, teamId].every((id) => typeof id === "string" && /^[A-Z0-9]{10}$/.test(id))) {
    throw new Error("Identifiants de clé APNs et d’équipe Apple attendus.");
  }
  const key = NodeCrypto.createPrivateKey(
    readPrivateFile(NodePath.join(directory, `AuthKey_${keyId}.p8`)),
  );
  if (key.asymmetricKeyDetails?.namedCurve !== "prime256v1") {
    throw new Error("Clé APNs ES256 attendue.");
  }
  return { key, keyId, teamId };
}

export async function send({ origin, headers, body }) {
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
