import * as NodeAssert from "node:assert/strict";
import * as NodeCrypto from "node:crypto";
import * as NodeTest from "node:test";

import { buildRequest, providerToken, readResponse } from "./send.mjs";

NodeTest.test("the APNs JWT uses ES256 with an IEEE P1363 signature and Apple claims", () => {
  const { privateKey, publicKey } = NodeCrypto.generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const jwt = providerToken({
    key: privateKey,
    keyId: "ABCDEFGHIJ",
    teamId: "ZXYWVUTSRQ",
    now: 1_800_000_000_999,
  });
  const [header, claims, signature] = jwt.split(".");
  const decode = (part) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
  NodeAssert.deepEqual(decode(header), { alg: "ES256", kid: "ABCDEFGHIJ" });
  NodeAssert.deepEqual(decode(claims), { iss: "ZXYWVUTSRQ", iat: 1_800_000_000 });
  const bytes = Buffer.from(signature, "base64url");
  NodeAssert.equal(bytes.length, 64);
  NodeAssert.ok(
    NodeCrypto.verify(
      "sha256",
      Buffer.from(`${header}.${claims}`),
      {
        key: publicKey,
        dsaEncoding: "ieee-p1363",
      },
      bytes,
    ),
  );
});

const sample = {
  token: "AABBCC",
  jwt: "header.claims.signature",
  environmentId: "mon/mac",
  threadId: "fil test",
  threadTitle: "Fil de recette",
  kind: "completed",
};

NodeTest.test("the HTTP/2 request carries the T4 alert contract to production APNs", () => {
  const request = buildRequest(sample);
  NodeAssert.equal(request.origin, "https://api.push.apple.com");
  NodeAssert.deepEqual(request.headers, {
    ":method": "POST",
    ":path": "/3/device/AABBCC",
    authorization: "bearer header.claims.signature",
    "content-type": "application/json",
    "apns-topic": "fr.emaxconseils.t4",
    "apns-push-type": "alert",
    "apns-priority": "10",
    "apns-expiration": "0",
  });
  NodeAssert.deepEqual(JSON.parse(request.body), {
    aps: {
      alert: { title: "Tour terminé", body: "Fil de recette" },
      sound: "default",
      "thread-id": "mon%2Fmac/fil%20test",
    },
    t4: { v: 1, environmentId: "mon/mac", threadId: "fil test", kind: "completed" },
  });
});

NodeTest.test("bad input and oversized payloads are refused before any network call", () => {
  NodeAssert.throws(() => buildRequest({ ...sample, token: "not a token" }), /hexadécimal/);
  NodeAssert.throws(() => buildRequest({ ...sample, threadId: "" }), /identifiant/);
  NodeAssert.throws(() => buildRequest({ ...sample, kind: "progress" }), /événement/);
  NodeAssert.throws(
    () => buildRequest({ ...sample, threadTitle: "é".repeat(2200) }),
    /4 096 octets/,
  );
});

NodeTest.test("APNs success and error status, identifier and reason are returned safely", () => {
  NodeAssert.deepEqual(readResponse({ ":status": 200, "apns-id": "sent" }, ""), {
    status: 200,
    reason: null,
    apnsId: "sent",
  });
  NodeAssert.deepEqual(
    readResponse({ ":status": 410 }, '{"reason":"Unregistered","timestamp":123}'),
    {
      status: 410,
      reason: "Unregistered",
      apnsId: null,
    },
  );
  NodeAssert.deepEqual(readResponse({ ":status": 503 }, "upstream unavailable"), {
    status: 503,
    reason: null,
    apnsId: null,
  });
});
