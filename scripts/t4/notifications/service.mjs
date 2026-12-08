import * as NodeChildProcess from "node:child_process";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import { createDecisions } from "./decisions.mjs";
import {
  createRegistry,
  fingerprintPattern,
  parseRegistration,
  parseRegistry,
  readBody,
  readJson,
  tokenFingerprint,
  writeJson,
} from "./registrations.mjs";
import { buildRequest, credentials, providerToken, send } from "./apns.mjs";
import { createShellReader } from "./shell.ts";

const directory = NodePath.join(NodeOS.homedir(), ".config/t4mobile/apns");
const t3Origin = "http://127.0.0.1:3773";
const replicationCommand =
  '"$HOME/.local/share/t4-push/node" "$HOME/.local/share/t4-push/service.mjs" receive';
const maxReplicaBytes = 128 * 1024;
const log = (message) => console.log(new Date().toISOString(), message);

function validId(id) {
  return typeof id === "string" && /^[\w.-]{1,160}$/.test(id);
}

function settings() {
  const config = readJson(NodePath.join(directory, "emitter.json"), null);
  if (
    !config ||
    !validId(config.environmentId) ||
    !["mac", "remote"].includes(config.role) ||
    (config.role === "mac" &&
      (typeof config.tailnetLogin !== "string" || !config.tailnetLogin.trim())) ||
    (config.replica &&
      (!/^agent@[\w.-]+$/.test(config.replica.host) || !validId(config.replica.environmentId)))
  ) {
    throw new Error("Configuration de l’émetteur invalide.");
  }
  return config;
}

function copyToReplica(host, devices) {
  return new Promise((resolve, reject) => {
    const child = NodeChildProcess.spawn(
      "/usr/bin/ssh",
      [
        "-oBatchMode=yes",
        "-oConnectTimeout=8",
        "-oStrictHostKeyChecking=yes",
        host,
        replicationCommand,
      ],
      { stdio: ["pipe", "pipe", "ignore"], timeout: 15_000 },
    );
    let response = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      response += chunk;
      if (response.length > maxReplicaBytes) child.kill();
    });
    child.stdin.on("error", reject);
    child.once("error", reject);
    child.once("close", (status) => {
      if (status !== 0 || response.length > maxReplicaBytes) {
        reject(new Error("Copie SSH indisponible."));
        return;
      }
      try {
        resolve(JSON.parse(response));
      } catch {
        reject(new Error("Réponse SSH invalide."));
      }
    });
    child.stdin.end(JSON.stringify(devices));
  });
}

function startReplica(config, registry) {
  if (!config) return { status: () => "not-configured", trigger: () => {} };
  let acknowledged = "";
  let running = false;
  let nextAttempt = 0;
  let unavailable = false;
  const trigger = async () => {
    if (running) return;
    const devices = registry.read();
    const version = JSON.stringify(devices);
    if (Date.now() < nextAttempt) return;
    running = true;
    const hadReplica = acknowledged !== "";
    try {
      const result = await copyToReplica(config.host, devices);
      if (
        result?.environmentId !== config.environmentId ||
        !Array.isArray(result.invalid) ||
        result.invalid.some((fingerprint) => !fingerprintPattern.test(fingerprint))
      ) {
        throw new Error("Identité du serveur distant inattendue.");
      }
      for (const fingerprint of result.invalid) registry.invalidate(fingerprint, true);
      acknowledged = version;
      nextAttempt = Date.now() + (JSON.stringify(registry.read()) === version ? 60_000 : 0);
      if (!hadReplica) log("Registre synchronisé avec le serveur distant.");
      unavailable = false;
    } catch {
      acknowledged = "";
      nextAttempt = Date.now() + 15_000;
      if (!unavailable) log("Copie du registre vers le serveur distant indisponible.");
      unavailable = true;
    } finally {
      running = false;
    }
  };
  setInterval(
    () => void trigger().catch(() => log("Lecture du registre impossible.")),
    15_000,
  ).unref();
  void trigger().catch(() => log("Lecture du registre impossible."));
  return {
    status: () => (acknowledged === JSON.stringify(registry.read()) ? "registered" : "pending"),
    trigger() {
      if (acknowledged) nextAttempt = 0;
      void trigger().catch(() => log("Lecture du registre impossible."));
    },
  };
}

function registrationServer(config, registry, replica, status) {
  const reply = (response, code, body) => {
    response.writeHead(code, {
      "content-type": "application/json",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
    response.end(JSON.stringify(body));
  };
  let windowStarted = Date.now();
  let requestsInWindow = 0;
  const server = NodeHttp.createServer(
    { requestTimeout: 10_000, headersTimeout: 5_000, connectionsCheckingInterval: 1000 },
    async (request, response) => {
      if (
        request.headers["tailscale-user-login"] !== config.tailnetLogin ||
        request.headers.origin
      ) {
        return reply(response, 403, { error: "forbidden" });
      }
      if (Date.now() - windowStarted >= 60_000) {
        windowStarted = Date.now();
        requestsInWindow = 0;
      }
      if (++requestsInWindow > 180) return reply(response, 429, { error: "too_many_requests" });
      if (request.method === "GET" && request.url === "/v1/health") {
        return reply(response, 200, {
          t3: status.t3,
          apns: status.apns,
          replica: replica.status(),
        });
      }
      if (request.method !== "PUT" || request.url !== "/v1/device") {
        return reply(response, 404, { error: "not_found" });
      }
      if (request.headers["content-type"] !== "application/json") {
        return reply(response, 415, { error: "invalid" });
      }
      let device;
      try {
        device = parseRegistration(await readBody(request, 2048));
      } catch {
        response.setHeader("connection", "close");
        return reply(response, 400, { error: "invalid" });
      }
      try {
        const before = replica.status();
        const result = registry.register(device);
        const remote = replica.status();
        if (before !== remote || remote === "pending") replica.trigger();
        if (result === "full") return reply(response, 409, { error: "full" });
        if (result === "rejected") return reply(response, 410, { error: "expired" });
        return reply(response, 200, { status: result, replica: remote });
      } catch {
        log("Enregistrement impossible.");
        return reply(response, 503, { error: "unavailable" });
      }
    },
  );
  server.listen(18774, "127.0.0.1", () =>
    log("Inscription des appareils prête sur la boucle locale."),
  );
  return server;
}

function apnsDelivery(config, registry, replica, status) {
  const deliveredPath = NodePath.join(directory, "deliveries.json");
  const recent = new Map(Object.entries(readJson(deliveredPath, {})));
  let signedAt = 0;
  let jwt;
  const refresh = () => {
    const now = Date.now();
    if (jwt && now - signedAt < 50 * 60_000) return jwt;
    jwt = providerToken({ ...credentials(directory), now });
    signedAt = now;
    return jwt;
  };
  const ready = () => {
    try {
      refresh();
      status.apns = "ready";
    } catch {
      status.apns = "unavailable";
    }
  };
  ready();
  setInterval(ready, 30_000).unref();
  let queue = Promise.resolve();
  return (event, stillRelevant) => {
    queue = queue
      .then(async () => {
        const now = Date.now();
        const fingerprint = tokenFingerprint(event.key);
        if (!stillRelevant() || recent.has(fingerprint)) return;
        const devices = registry.read();
        const targets = devices.filter(
          ({ token, preferences }) => preferences[event.kind] && !registry.isInvalid(token),
        );
        if (targets.length === 0) {
          log(`Événement ${event.kind} sans appareil destinataire.`);
          return;
        }
        ready();
        if (status.apns !== "ready") {
          log("Notification ignorée : configuration APNs indisponible.");
          return;
        }
        // Mark before sending. A broken connection can leave Apple holding an accepted request.
        for (const [key, at] of recent) if (now - at > 7 * 86400_000) recent.delete(key);
        recent.set(fingerprint, now);
        writeJson(deliveredPath, Object.fromEntries(recent));
        await Promise.all(
          targets.map(async ({ token }) => {
            if (!stillRelevant()) return;
            try {
              const result = await send(buildRequest({ ...event, token, jwt }));
              if (result.status === 200) {
                log(`APNs a accepté un événement ${event.kind}.`);
                return;
              }
              if (result.status === 410 && result.reason === "Unregistered") {
                registry.invalidate(tokenFingerprint(token), true);
                replica.trigger();
                log("Jeton APNs périmé retiré de la distribution.");
                return;
              }
              log(`Notification ${event.kind} refusée par APNs (HTTP ${result.status}).`);
            } catch {
              log(`Livraison APNs ${event.kind} indéterminée.`);
            }
          }),
        );
      })
      .catch(() => log("Notification impossible : état local indisponible."));
  };
}

async function requestT3(path, options = {}) {
  const response = await fetch(t3Origin + path, {
    ...options,
    redirect: "error",
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) throw new Error(`T3 HTTP ${response.status}.`);
  return response.json();
}

async function connectToT3(config, decisions, status, signal) {
  const identity = await requestT3("/.well-known/t3/environment");
  if (
    identity.environmentId !== config.environmentId ||
    identity.orchestrationProtocolVersion !== 2
  )
    throw new Error("Identité ou protocole T3 différent de la configuration.");
  const credential = readJson(NodePath.join(directory, "t3-session.json"), null);
  if (!credential?.token || credential.scopes?.join(" ") !== "orchestration:read")
    throw new Error("Session T3 de lecture manquante.");
  if (Date.parse(credential.expiresAt) <= Date.now())
    throw new Error("Session T3 de lecture expirée.");
  const { ticket } = await requestT3("/api/auth/websocket-ticket/rpc", {
    method: "POST",
    headers: { authorization: `Bearer ${credential.token}` },
  });
  if (signal.aborted) return;
  const url = new URL("/ws?orchestrationProtocol=2", t3Origin.replace(/^http/, "ws"));
  url.searchParams.set("wsTicket", ticket);
  await new Promise((resolve) => {
    const ws = new WebSocket(url);
    const read = createShellReader(config.environmentId, decisions.apply);
    let lastFrameAt = Date.now();
    let disconnectReason = "Connexion T3 interrompue.";
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearInterval(health);
      signal.removeEventListener("abort", finish);
      decisions.disconnect();
      if (ws.readyState < WebSocket.CLOSING) ws.close();
      if (!signal.aborted) log(disconnectReason);
      status.t3 = "disconnected";
      resolve();
    };
    const health = setInterval(() => {
      if (Date.now() - lastFrameAt > 30_000) finish();
      else if (ws.readyState === WebSocket.OPEN) ws.send('{"_tag":"Ping"}');
    }, 10_000);
    const fail = () => {
      disconnectReason = "Abonnement T3 refusé ou incompatible.";
      finish();
    };
    signal.addEventListener("abort", finish, { once: true });
    ws.addEventListener("open", () =>
      ws.send(
        JSON.stringify({
          _tag: "Request",
          id: "1",
          tag: "orchestration.subscribeShell",
          payload: { requestCompletionMarker: true },
          headers: [],
        }),
      ),
    );
    ws.addEventListener("message", ({ data }) => {
      if (finished) return;
      lastFrameAt = Date.now();
      try {
        const message = JSON.parse(data);
        if (message._tag === "Exit" || message._tag === "Defect") return fail();
        if (message._tag !== "Chunk" || message.requestId !== "1") return;
        const live = read(message.values, Date.now());
        ws.send(JSON.stringify({ _tag: "Ack", requestId: "1" }));
        if (live && status.t3 !== "live") {
          status.t3 = "live";
          status.connectedAt = Date.now();
          log("Flux du serveur T3 synchronisé.");
        }
      } catch {
        fail();
      }
    });
    ws.addEventListener("error", finish, { once: true });
    ws.addEventListener("close", finish, { once: true });
  });
}

async function main() {
  const config = settings();
  const registry = createRegistry(directory);
  if (process.argv[2] === "receive") {
    if (config.role !== "remote") throw new Error("Cette instance ne reçoit pas de registre.");
    const incoming = parseRegistry(await readBody(process.stdin, maxReplicaBytes));
    registry.replace(incoming.filter(({ token }) => !registry.isInvalid(token)));
    process.stdout.write(
      JSON.stringify({
        environmentId: config.environmentId,
        invalid: registry.invalidFingerprints(),
      }),
    );
    return;
  }
  const status = { t3: "disconnected", apns: "unavailable", connectedAt: 0 };
  const replica = startReplica(config.replica, registry);
  const decisions = createDecisions({ deliver: apnsDelivery(config, registry, replica, status) });
  const control = new AbortController();
  const server =
    config.role === "mac" ? registrationServer(config, registry, replica, status) : null;
  const stop = () => {
    control.abort();
    server?.close();
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  let retry = 1000;
  while (!control.signal.aborted) {
    try {
      await connectToT3(config, decisions, status, control.signal);
    } catch {
      log("Connexion à l’API officielle T3 indisponible. Renouvellement ou reprise en attente.");
    }
    if (Date.now() - status.connectedAt < 30_000) retry = 1000;
    await NodeTimersPromises.setTimeout(retry, undefined, { signal: control.signal }).catch(
      () => {},
    );
    retry = Math.min(retry * 2, 30_000);
  }
}

main().catch(() => {
  log("Arrêt de l’émetteur : vérifier la configuration et les permissions des fichiers.");
  process.exitCode = 1;
});
