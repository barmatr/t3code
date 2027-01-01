import { describe, expect, it, vi } from "vite-plus/test";

import { sortPinnedThreadsForSidebar } from "../Sidebar.logic";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";

import {
  agentRole,
  agentSections,
  agentsProject,
  directionEntities,
  factoryGuestThreads,
  groupAgentThreads,
  isAgentsProject,
} from "./sidebarFilters";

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
    { pinned: "none", keys: {} },
    {
      pinned: "two, in reverse order",
      keys: { "Factory — Expert recette": "a0", "Factory — Expert QA": "a1" },
    },
    {
      pinned: "all, in reverse order",
      keys: {
        "Factory — autre": "a0",
        "Factory — Expert recette": "a1",
        "Factory — Expert QA": "a2",
        "Factory — Expert technique": "a3",
        "factory — directeur produit": "a4",
      },
    },
  ])("orders the four profiles first whether pinned or not ($pinned)", ({ keys }) => {
    const pinOrderKeys: Record<string, string> = keys;
    const section = [
      "Factory — Expert recette",
      "Factory — autre",
      "Factory — Expert QA",
      "factory — directeur produit",
      "Factory — Expert technique",
    ].map((title, index) => ({
      id: "factory-" + index,
      createdAt: "2026-12-10T00:00:00.000Z",
      title,
      pinnedAt: pinOrderKeys[title] === undefined ? null : "2026-12-10T00:00:00.000Z",
      pinOrderKey: pinOrderKeys[title] ?? null,
    }));
    // The same split and pin sort as the sidebar's partition.
    const pinned = sortPinnedThreadsForSidebar(
      section.filter((thread) => thread.pinnedAt !== null),
    );
    const active = section.filter((thread) => thread.pinnedAt === null);
    expect(titles(pinned)).toEqual(
      Object.entries(pinOrderKeys)
        .toSorted(([, a], [, b]) => a.localeCompare(b))
        .map(([title]) => title),
    );
    expect(titles(groupAgentThreads([...pinned, ...active]))).toEqual([
      "factory — directeur produit",
      "Factory — Expert technique",
      "Factory — Expert QA",
      "Factory — Expert recette",
      "Factory — autre",
    ]);
  });

  it("reads each title once and keeps arrival order within a rank", () => {
    const reads = new Map<string, number>();
    const counted = (title: string, id: string) => ({
      id,
      get title() {
        reads.set(id, (reads.get(id) ?? 0) + 1);
        return title;
      },
    });
    const grouped = groupAgentThreads([
      counted("Factory — autre", "other-1"),
      counted("Factory — Expert QA", "qa-1"),
      counted("Corriger le build", "misc"),
      counted("Factory — Expert QA (relance)", "qa-2"),
      counted("Factory — autre encore", "other-2"),
      counted("Factory — Directeur produit", "director"),
    ]);
    expect(grouped.map((thread) => thread.id)).toEqual([
      "director",
      "qa-1",
      "qa-2",
      "other-1",
      "other-2",
      "misc",
    ]);
    expect(Object.fromEntries(reads)).toEqual({
      "other-1": 1,
      "qa-1": 1,
      misc: 1,
      "qa-2": 1,
      "other-2": 1,
      director: 1,
    });
  });

  it("normalizes each title once, whatever its role", () => {
    const threads = [
      "Comité de direction",
      "Factory — Expert QA",
      "Corriger le build",
      "Agent anti-oubli",
      "Factory — autre",
    ].map((title) => ({ title }));
    const normalize = vi.spyOn(String.prototype, "normalize");
    try {
      groupAgentThreads(threads);
      expect(normalize).toHaveBeenCalledTimes(threads.length);
    } finally {
      normalize.mockRestore();
    }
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

describe("Direction entities", () => {
  it("routes the dispatcher and the security agent to Agents, not Divers", () => {
    for (const title of [
      "Aiguilleur",
      "  aiguilleur — demandes du jour",
      "Sécurité du Mac",
      "Se\u0301curite\u0301 du serveur",
      "SÉCURITÉ DU VPS",
    ])
      expect(agentRole(title)).toBe("Agents");
    for (const title of ["Aiguilleurs du ciel", "Sécurité", "Sécurité des données", "Aiguille"])
      expect(agentRole(title)).toBe("Divers");
    expect(agentRole("Directeur commercial — semaine 12")).toBe("Directeurs");
    expect(agentRole("Comité de direction — Imagine-App")).toBe("Directeurs");
  });

  it("keeps the three Direction projects on the Mac out of the ordinary threads", () => {
    expect(directionEntities.map((entity) => entity.label)).toEqual([
      "EMAX Conseils",
      "Imagine-App",
      "Agents",
    ]);
    expect(directionEntities[2]!.project).toBe(agentsProject);
    for (const { project } of directionEntities) expect(isAgentsProject(project)).toBe(true);
    const [emax] = directionEntities;
    expect(
      isAgentsProject({
        environmentId: EnvironmentId.make("remote"),
        projectId: emax.project.projectId,
      }),
    ).toBe(false);
    expect(
      isAgentsProject({
        environmentId: emax.project.environmentId,
        projectId: ProjectId.make("other"),
      }),
    ).toBe(false);
    expect(isAgentsProject(null)).toBe(false);
  });
});

describe("thread groups in Direction agentique", () => {
  const lot = { id: "lot" };
  const thread = (title: string, group: { readonly id: string } | null = null) => ({
    title,
    group,
  });
  const listed = (threads: Parameters<typeof agentSections>[0]) =>
    agentSections(threads).map(({ role, threads: rows }) => [role, titles(rows)]);

  it("lists a group whole in the highest section of its threads, where its first one arrives", () => {
    const threads = [
      thread("Agent veille", lot),
      thread("Agent seul"),
      thread("Directeur de cabinet"),
      thread("Compte rendu", lot),
      thread("Directeur technique", lot),
      thread("Factory — Directeur produit"),
    ];
    expect(listed(threads)).toEqual([
      [
        "Directeurs",
        ["Agent veille", "Compte rendu", "Directeur technique", "Directeur de cabinet"],
      ],
      ["Direction factory", ["Factory — Directeur produit"]],
      ["Agents", ["Agent seul"]],
    ]);
  });

  it("orders factory groups by their best profile, then the threads inside each", () => {
    const makers = { id: "makers" };
    expect(
      listed([
        thread("Factory — Expert recette"),
        thread("Factory — besoin-a", makers),
        thread("Factory — Expert QA", lot),
        thread("Relecture", makers),
        thread("Factory — Directeur produit", makers),
        thread("Factory — Expert technique", lot),
      ]),
    ).toEqual([
      [
        "Direction factory",
        [
          "Factory — Directeur produit",
          "Factory — besoin-a",
          "Relecture",
          "Factory — Expert technique",
          "Factory — Expert QA",
          "Factory — Expert recette",
        ],
      ],
    ]);
  });

  it("keeps search results flat, each under its own role", () => {
    expect(
      titles(groupAgentThreads([thread("Compte rendu", lot), thread("Directeur technique", lot)])),
    ).toEqual(["Directeur technique", "Compte rendu"]);
  });

  it("lists the product director's makers from other projects, and nothing else from there", () => {
    const makers = { id: "makers" };
    const repository = ProjectId.make("repository");
    const [emax] = directionEntities;
    const member = (
      title: string,
      group: { readonly id: string } | null,
      overrides: Partial<{
        environmentId: EnvironmentId;
        projectId: ProjectId;
        archivedAt: string | null;
        settledOverride: string | null;
      }> = {},
    ) => ({
      ...agentsProject,
      title,
      group,
      archivedAt: null,
      settledOverride: null,
      ...overrides,
    });
    const other = { projectId: repository };
    const product = member("Factory — Directeur produit", makers);
    const makersOnly = [
      member("Factory — besoin-a", makers, other),
      member("Factory — besoin-b", makers, { ...other, settledOverride: "settled" }),
      member("Factory — besoin-c", makers, { ...other, archivedAt: "2026-11-22T12:00:00.000Z" }),
      member("Factory — besoin-d", null, other),
      member("Factory — besoin-e", lot, other),
      member("Relecture", makers, other),
      member("Factory reset", makers, other),
      member("Factory — besoin-f", makers, {
        ...other,
        environmentId: EnvironmentId.make("other"),
      }),
      member("Factory — besoin-g", makers, { projectId: emax.project.projectId }),
    ];
    const director = member("Directeur technique", lot);
    expect(titles(factoryGuestThreads([product, director, ...makersOnly]))).toEqual([
      "Factory — besoin-a",
    ]);
    // Without an open Factory thread of the Agents project in the group, no maker enters.
    expect(factoryGuestThreads([director, ...makersOnly])).toEqual([]);
    expect(
      factoryGuestThreads([{ ...product, archivedAt: "2026-11-22T12:00:00.000Z" }, ...makersOnly]),
    ).toEqual([]);
  });
});
