import { describe, expect, it } from "vite-plus/test";

import { agentRole, groupAgentThreads } from "./sidebarFilters";

const titles = (threads: ReadonlyArray<{ readonly title: string }>) =>
  threads.map((thread) => thread.title);

describe("Direction factory section", () => {
  it.each([
    "Factory — Directeur produit",
    "Factory — Expert technique",
    "Factory — Expert QA",
    "Factory — Expert recette",
    "Factory - x",
    "factory : x",
    "Factory",
    "FACTORY".normalize("NFD"),
    "  Factory",
  ])("files %j under Direction factory", (title) => {
    expect(agentRole(title)).toBe("Direction factory");
  });

  it.each([
    "Factorybot",
    "Factory2",
    "Factory_x",
    "Usine — Factory",
    "Direction factory : cadrage…",
    "",
    "   ",
  ])("keeps %j out of Direction factory", (title) => {
    expect(agentRole(title)).not.toBe("Direction factory");
  });

  it.each([
    { pinned: "none", split: 0 },
    { pinned: "some", split: 2 },
    { pinned: "all", split: 5 },
  ])("orders the four profiles first whether pinned or not ($pinned)", ({ split }) => {
    const section = [
      "Factory — Expert recette",
      "Factory — autre",
      "Factory — Expert QA",
      "factory — directeur produit",
      "Factory — Expert technique",
    ].map((title) => ({ title }));
    const pinned = section.slice(0, split);
    const active = section.slice(split);
    expect(titles(groupAgentThreads([...pinned, ...active]))).toEqual([
      "factory — directeur produit",
      "Factory — Expert technique",
      "Factory — Expert QA",
      "Factory — Expert recette",
      "Factory — autre",
    ]);
  });

  it("places Direction factory between Directeurs and Agents, and only when it has a thread", () => {
    const others = ["Corriger le build", "Agent anti-oubli", "Comité de direction"].map(
      (title) => ({ title }),
    );
    const grouped = groupAgentThreads([{ title: "Factory — Expert QA" }, ...others]);
    expect(titles(grouped)).toEqual([
      "Comité de direction",
      "Factory — Expert QA",
      "Agent anti-oubli",
      "Corriger le build",
    ]);
    expect([...new Set(grouped.map((thread) => agentRole(thread.title)))]).toEqual([
      "Directeurs",
      "Direction factory",
      "Agents",
      "Divers",
    ]);
    expect(groupAgentThreads(others).map((thread) => agentRole(thread.title))).not.toContain(
      "Direction factory",
    );
  });
});
