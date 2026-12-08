import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { readPrivateFile } from "./apns.mjs";

export const kinds = ["approval", "question", "completed", "failed"];
const deviceIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const tokenPattern = /^(?:[a-f0-9]{2}){16,256}$/i;
export const fingerprintPattern = /^[a-f0-9]{64}$/;
export const maxDevices = 32;

export function tokenFingerprint(token) {
  return NodeCrypto.createHash("sha256").update(token).digest("hex");
}

export function readJson(path, fallback) {
  try {
    return JSON.parse(readPrivateFile(path));
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw error;
  }
}

export function writeJson(path, value) {
  const temp = `${path}.${NodeCrypto.randomUUID()}.tmp`;
  NodeFS.writeFileSync(temp, JSON.stringify(value) + "\n", { mode: 0o600, flag: "wx" });
  try {
    NodeFS.renameSync(temp, path);
  } catch (error) {
    NodeFS.unlinkSync(temp);
    throw error;
  }
}

export async function readBody(stream, maxBytes) {
  const chunks = [];
  let size = 0;
  // Consuming only the allowed bytes avoids holding arbitrary input in memory.
  for await (const chunk of stream.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBytes) throw new Error("Charge trop volumineuse.");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export function parseRegistration(value) {
  if (
    !value ||
    typeof value.deviceId !== "string" ||
    !deviceIdPattern.test(value.deviceId) ||
    !(
      value.token === null ||
      (typeof value.token === "string" && tokenPattern.test(value.token))
    ) ||
    !value.preferences ||
    !kinds.every((kind) => typeof value.preferences[kind] === "boolean")
  ) {
    throw new Error("Enregistrement T4 invalide.");
  }
  return {
    deviceId: value.deviceId.toLowerCase(),
    token: value.token?.toLowerCase() ?? null,
    preferences: Object.fromEntries(kinds.map((kind) => [kind, value.preferences[kind]])),
  };
}

export function parseRegistry(value) {
  if (!Array.isArray(value) || value.length > maxDevices) throw new Error("Registre T4 invalide.");
  const devices = value.map(parseRegistration);
  if (
    devices.some(({ token }) => token === null) ||
    new Set(devices.map(({ token }) => token)).size !== devices.length ||
    new Set(devices.map(({ deviceId }) => deviceId)).size !== devices.length
  ) {
    throw new Error("Registre T4 invalide.");
  }
  return devices;
}

export function createRegistry(directory) {
  const devicesPath = NodePath.join(directory, "devices.json");
  const invalidPath = NodePath.join(directory, "invalid-tokens.json");
  const invalid = new Set(readJson(invalidPath, []));
  const read = () => parseRegistry(readJson(devicesPath, []));
  const replace = (devices) => writeJson(devicesPath, devices);
  const invalidate = (fingerprint, removeFromRegistry) => {
    if (!invalid.has(fingerprint)) {
      invalid.add(fingerprint);
      writeJson(invalidPath, [...invalid]);
    }
    if (removeFromRegistry) {
      const current = read();
      const next = current.filter(({ token }) => tokenFingerprint(token) !== fingerprint);
      if (next.length !== current.length) replace(next);
    }
  };

  return {
    read,
    replace,
    isInvalid: (token) => invalid.has(tokenFingerprint(token)),
    invalidFingerprints: () => [...invalid],
    invalidate,
    register(device) {
      const rejected = device.token !== null && this.isInvalid(device.token);
      const current = read();
      const next = current.filter(
        ({ deviceId, token }) =>
          deviceId !== device.deviceId && (device.token === null || token !== device.token),
      );
      if (device.token !== null && !rejected) next.push(device);
      next.sort((a, b) => a.deviceId.localeCompare(b.deviceId));
      if (next.length > maxDevices) return "full";
      if (JSON.stringify(next) !== JSON.stringify(current)) replace(next);
      return rejected ? "rejected" : device.token === null ? "removed" : "registered";
    },
  };
}
