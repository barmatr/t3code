import { describe, expect, it } from "vite-plus/test";

import { ignoresThreadAge } from "./threadAgeExemption.ts";

describe("ignoresThreadAge", () => {
  it.each([
    "🤖 Agent de test",
    "Relire les notes de l'agent 📚",
    "DIRECTION AGENTIQUE 🧭",
    "Réagents 🧪 du labo",
    "\u{1F6E1}\uFE0F agent",
    "\u{1F6E1} agent",
    "agent 🇫🇷",
    "agent 👩🏽‍💻",
    "agent 1\uFE0F\u20E3",
    "agent \u2194\uFE0F",
  ])("keeps %s", (title) => {
    expect(ignoresThreadAge({ title, settledOverride: null })).toBe(true);
    expect(ignoresThreadAge({ title, settledOverride: "active" })).toBe(true);
    expect(ignoresThreadAge({ title, settledOverride: "settled" })).toBe(false);
  });

  it.each([
    "Agent de test",
    "🤖 Robot de test",
    "Agent 007 #1 *",
    "Agent™ ©2026",
    "Agent A ↔ B → C",
    "",
  ])("leaves %s to the filter", (title) => {
    expect(ignoresThreadAge({ title, settledOverride: null })).toBe(false);
  });
});
