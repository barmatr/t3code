import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";

import {
  createRegistry,
  parseRegistration,
  parseRegistry,
  tokenFingerprint,
} from "./registrations.mjs";

const preferences = { approval: false, question: true, completed: true, failed: false };
const duo = {
  deviceId: "00000000-0000-4000-8000-000000000001",
  token: "aa".repeat(32),
  preferences,
};
const other = {
  deviceId: "00000000-0000-4000-8000-000000000002",
  token: "bb".repeat(32),
  preferences,
};

NodeTest.test(
  "preferences are explicit and a replication snapshot rejects duplicate tokens",
  () => {
    NodeAssert.deepEqual(parseRegistration(duo), duo);
    NodeAssert.throws(() => parseRegistration({ ...duo, preferences: {} }));
    NodeAssert.throws(() => parseRegistration({ ...duo, token: "abc" }));
    NodeAssert.throws(() => parseRegistry([duo, { ...other, token: duo.token }]));
  },
);

NodeTest.test(
  "stores preferences per device, rotates tokens, deletes revocations and remembers Apple's rejection",
  (t) => {
    const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t4-push-test-"));
    t.after(() => NodeFS.rmSync(directory, { recursive: true, force: true }));
    const registry = createRegistry(directory);
    NodeAssert.equal(registry.register(duo), "registered");
    NodeAssert.equal(registry.register(other), "registered");
    NodeAssert.deepEqual(registry.read(), [duo, other]);
    NodeAssert.equal(NodeFS.statSync(NodePath.join(directory, "devices.json")).mode & 0o777, 0o600);
    const updated = {
      ...duo,
      token: "cc".repeat(32),
      preferences: { ...preferences, failed: true },
    };
    registry.register(updated);
    NodeAssert.deepEqual(registry.read(), [updated, other]);
    registry.invalidate(tokenFingerprint(updated.token), true);
    NodeAssert.deepEqual(registry.read(), [other]);
    NodeAssert.equal(createRegistry(directory).register(updated), "rejected");
    NodeAssert.equal(registry.register({ ...other, token: null }), "removed");
    NodeAssert.deepEqual(registry.read(), []);
  },
);
