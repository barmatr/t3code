import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { threadSearchMatchKey } from "@t3tools/client-runtime/state/thread-search";
import { getMessages, initializeGT, msg } from "gt-react-native/testing";
import { expect, it, vi } from "vite-plus/test";

import fr from "../../i18n/translations/fr.json";
import ru from "../../i18n/translations/ru.json";

import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import { makeThreadShellFixture } from "../../test-fixtures";
import { NAVIGATION_TAB_LABELS } from "../layout/workspace/navigation-tab-order";
import { buildThreadListRowItems } from "@t3tools/client-runtime/state/thread-list";
import {
  buildThreadListLayout,
  groupThreadListItemsByProject,
  sortFollowUpListItems,
} from "../threads/threadListFollowUp";
import { AGENTS_PROJECT, DIRECTION_PROJECTS, DIRECTION_TABS } from "./agents-project";
import {
  directionGuestThreadKeys,
  groupAgentsHomeItems,
  type HomeListItem,
} from "./agents-home-sections";

const { environmentId, projectId } = AGENTS_PROJECT;
const NOW = "2026-11-22T12:00:00.000Z";

function thread(
  id: string,
  title: string,
  overrides: Parameters<typeof makeThreadShellFixture>[0] = {},
) {
  return makeThreadShellFixture({
    id: ThreadId.make(id),
    title,
    environmentId,
    projectId,
    ...overrides,
  });
}

function homeList(
  threads: Parameters<typeof buildThreadListLayout>[0]["threads"],
  options: Partial<Parameters<typeof buildThreadListLayout>[0]> = {},
  pendingTasks: readonly PendingNewTask[] = [],
) {
  const layout = buildThreadListLayout({
    threads,
    environmentId,
    projectRefs: [AGENTS_PROJECT],
    searchQuery: "",
    now: NOW,
    prioritizeFollowUp: true,
    ...options,
  });
  const items = sortFollowUpListItems(
    buildThreadListRowItems({
      ...layout,
      pendingTasks,
      snoozedShelfExpanded: options.snoozedShelfExpanded,
      settledShelfExpanded: options.settledShelfExpanded,
    }),
  );
  return { layout, items };
}

function labels(items: readonly HomeListItem[]) {
  return items.map((item) =>
    item.type === "list-thread"
      ? item.item.thread.id
      : item.type === "list-pending"
        ? item.pendingTask.key
        : item.key,
  );
}

it("groups by complete French role prefixes and includes Comité de direction", () => {
  const directors = [
    "Directeur technique — semaine du 16/11",
    "Directeur de cabinet",
    "Directeur financier",
    "Directeur commercial",
    "Comité de direction",
    "  DIRECTRICE technique",
    "Directeurs adjoints",
    "Directrices",
    "COMITE\u0301 DE DIRECTION — suivi",
  ];
  const agents = [
    "Agent d'entretien des disques",
    "Agent builder TMP",
    "Agent anti-oubli",
    "AGENTE — entretien",
    "Agents",
    "Agentes",
    "Aiguilleur",
    "Sécurité du Mac — revue",
    "SE\u0301CURITE\u0301 DU serveur",
  ];
  const miscellaneous = [
    "Publication Slack — durcissement contre un agent malveillant",
    "Aiguilleurs du ciel",
    "Sécurité des données",
    "Chantier — vérification avant présentation",
    "Agentique",
    "Agenté",
    "Agent2",
    "Directeurial",
    "Comité de directions",
  ];
  const { items } = homeList(
    [directors, agents, miscellaneous].flatMap((titles, group) =>
      titles.map((title, index) => thread(`${index}-${group}`, title)),
    ),
  );
  expect(labels(groupAgentsHomeItems(items, true))).toEqual([
    "agents-section:directors",
    ...directors.map((_, index) => `${index}-0`),
    "agents-section:agents",
    ...agents.map((_, index) => `${index}-1`),
    "agents-section:miscellaneous",
    ...miscellaneous.map((_, index) => `${index}-2`),
  ]);
});

it("leaves Fils, other project scopes and project heading groups intact", () => {
  const first = thread("directeur", "Directeur technique");
  const { items } = homeList([first]);
  expect(groupAgentsHomeItems(items, false)).toBe(items);
  expect(labels(groupAgentsHomeItems(items, true))).toEqual([
    "agents-section:directors",
    "directeur",
  ]);

  const factoryHomonym = thread("other-machine-factory", "Factory — homonyme", {
    environmentId: EnvironmentId.make("other"),
  });
  for (const other of [
    thread("other-machine", "Agent", { environmentId: EnvironmentId.make("other") }),
    thread("other-project", "Agent", { projectId: ProjectId.make("other") }),
    factoryHomonym,
  ]) {
    const mixed = homeList([first, other], { environmentId: null, projectRefs: null }).items;
    expect(groupAgentsHomeItems(mixed, true)).toBe(mixed);
  }
  expect(labels(groupAgentsHomeItems(homeList([first, factoryHomonym]).items, true))).toEqual([
    "agents-section:directors",
    "directeur",
  ]);

  const grouped = groupThreadListItemsByProject(items, [
    { key: "direction", title: AGENTS_PROJECT.title, projectRefs: [AGENTS_PROJECT] },
  ]);
  expect(groupAgentsHomeItems(grouped, true)).toBe(grouped);
});

it("keeps row states, priorities, drafts and separate snoozed and settled shelves", () => {
  const creation = { projectId, workspaceMode: "local" as const, branch: null, worktreePath: null };
  const pending: readonly PendingNewTask[] = [
    {
      kind: "draft",
      key: "draft",
      environmentId,
      projectId,
      projectTitle: undefined,
      projectCwd: undefined,
      title: "Agente en préparation",
      createdAt: NOW,
      draftKey: "new-task:draft",
      draft: { text: "Directrice mentionnée dans le brouillon", attachments: [] },
    },
    {
      kind: "pending",
      key: "queued",
      environmentId,
      projectId,
      projectTitle: undefined,
      projectCwd: undefined,
      branch: null,
      title: "Chantier en attente",
      createdAt: NOW,
      creation,
      message: {
        environmentId,
        threadId: ThreadId.make("pending-thread"),
        messageId: MessageId.make("pending-message"),
        commandId: CommandId.make("pending-command"),
        text: "Directeur mentionné dans le message",
        attachments: [],
        createdAt: NOW,
        creation,
      },
    },
  ];
  const threads = [
    thread("pinned", "Directeur de cabinet", { pinnedAt: NOW }),
    thread("input", "Directeur financier", { hasPendingUserInput: true }),
    thread("agent", "Agent builder TMP"),
    thread("paused", "Agent anti-oubli", {
      snoozedAt: NOW,
      snoozedUntil: "2026-11-23T12:00:00.000Z",
      hasPendingUserInput: true,
      pendingUserInputAt: NOW,
    }),
    thread("settled-a", "Directrice", { settledOverride: "settled", settledAt: NOW }),
    thread("settled-b", "Agent", { settledOverride: "settled", settledAt: NOW }),
  ];
  const { items, layout } = homeList(
    threads,
    { settledLimit: 1, snoozedShelfExpanded: true },
    pending,
  );
  const grouped = groupAgentsHomeItems(items, true);
  const shelfStart = items.findIndex((item) => item.type === "list-settled-shelf");
  expect(labels(grouped.slice(0, -2))).toEqual([
    "agents-section:directors",
    "input",
    "pinned",
    "agents-section:agents",
    "draft",
    "agent",
    "agents-section:miscellaneous",
    "queued",
    "list-snoozed-shelf",
    "paused",
  ]);
  expect(layout.hiddenSettledCount).toBe(1);
  expect(grouped.slice(-2)).toEqual(items.slice(shelfStart));
  expect(grouped.at(-2)).toBe(items[shelfStart]);
  const rows = grouped.filter((item) => item.type !== "agents-section-header");
  expect(rows.map((item) => item.key).sort()).toEqual(items.map((item) => item.key).sort());
  for (const item of rows) {
    const original = items.find((candidate) => candidate.key === item.key);
    expect(item).toEqual({
      ...original,
      ...("showTrailingDivider" in item ? { showTrailingDivider: item.showTrailingDivider } : {}),
    });
  }
  expect(
    grouped.find((item) => item.type === "list-thread" && item.item.thread.id === "pinned"),
  ).toMatchObject({ showTrailingDivider: false, item: { pinned: true } });
  const collapsed = groupAgentsHomeItems(
    homeList(threads, { settledLimit: 1, settledShelfExpanded: false }, pending).items,
    true,
  );
  expect(labels(collapsed)).not.toContain("paused");
  expect(collapsed.at(-2)).toMatchObject({ type: "list-snoozed-shelf", count: 1, expanded: false });
  expect(collapsed.at(-1)).toMatchObject({ type: "list-settled-shelf", count: 2, expanded: false });
  const more = homeList(threads, { settledLimit: 2, now: "2026-11-23T12:00:00.000Z" }, pending);
  const afterWake = labels(groupAgentsHomeItems(more.items, true));
  expect(afterWake).not.toContain("list-snoozed-shelf");
  expect(afterWake.indexOf("paused")).toBe(afterWake.indexOf("agents-section:agents") + 1);
  expect(afterWake.slice(-3)).toEqual(labels(more.items.slice(-3)));
  expect(more.layout.hiddenSettledCount).toBe(0);
});

it.each([false, true])(
  "keeps title and message search matches with HOT %s and excludes subagents",
  (hot) => {
    const titleMatch = thread("title-match", "Agent budget", { hasPendingApprovals: true });
    const contentMatch = thread("content-match", "Publication Slack", {
      hasPendingUserInput: true,
    });
    const hiddenChild = thread("child", "Directeur budget", {
      hasPendingApprovals: true,
      lineage: {
        rootThreadId: titleMatch.id,
        parentThreadId: titleMatch.id,
        relationshipToParent: "subagent",
      },
    });
    const coldMatch = thread("cold", "Agent suivi budget");
    const matchKey = threadSearchMatchKey({ environmentId, threadId: contentMatch.id });
    const { layout, items } = homeList([titleMatch, contentMatch, hiddenChild, coldMatch], {
      hot,
      searchQuery: "budget",
      messageMatches: new Map([[matchKey, {}]]),
    });
    expect(layout.contentOnlyThreadKeys).toEqual(new Set([matchKey]));
    expect(labels(groupAgentsHomeItems(items, true))).toEqual([
      "agents-section:agents",
      "title-match",
      ...(hot ? [] : ["cold"]),
      "agents-section:miscellaneous",
      "content-match",
    ]);
  },
);

const FACTORY_SECTION_ENTERS = [
  "Factory — Directeur produit",
  "Factory — Expert technique",
  "Factory — Expert QA",
  "Factory — Expert recette",
  "Factory - x",
  "factory : x",
  "Factory",
  "FACTORY".normalize("NFD"),
  "  Factory",
];
const FACTORY_SECTION_STAYS_OUT = [
  "Factorybot",
  "Factory2",
  "Factory_x",
  "Usine — Factory",
  "Direction factory : cadrage…",
  "",
  "   ",
];
const FACTORY_ORDER_INPUT = [
  "Factory — Expert recette",
  "Factory — autre",
  "Factory — Expert QA",
  "factory — directeur produit",
  "Factory — Expert technique",
];
const FACTORY_ORDER_EXPECTED = [
  "factory — directeur produit",
  "Factory — Expert technique",
  "Factory — Expert QA",
  "Factory — Expert recette",
  "Factory — autre",
];

function titled(items: readonly HomeListItem[]) {
  return items.map((item) =>
    item.type === "list-thread"
      ? item.item.thread.title
      : item.type === "list-pending"
        ? item.pendingTask.title
        : item.key,
  );
}

it("puts Factory titles in Direction factory, with the word boundary of the other roles", () => {
  const { items } = homeList(
    [...FACTORY_SECTION_ENTERS, ...FACTORY_SECTION_STAYS_OUT].map((title, index) =>
      thread(`factory-${String(index).padStart(2, "0")}`, title),
    ),
  );
  expect(titled(groupAgentsHomeItems(items, true))).toEqual([
    "agents-section:factory",
    ...FACTORY_SECTION_ENTERS,
    "agents-section:miscellaneous",
    ...FACTORY_SECTION_STAYS_OUT,
  ]);
});

it("places Direction factory between Directeurs and Agents, and only when it has a thread", () => {
  const others = [
    thread("misc", "Corriger le build"),
    thread("agent", "Agent anti-oubli"),
    thread("director", "Directeur technique"),
  ];
  const withFactory = homeList([...others, thread("factory", "Factory — Expert QA")]).items;
  expect(
    groupAgentsHomeItems(withFactory, true)
      .filter((item) => item.type === "agents-section-header")
      .map((item) => item.key),
  ).toEqual([
    "agents-section:directors",
    "agents-section:factory",
    "agents-section:agents",
    "agents-section:miscellaneous",
  ]);
  expect(labels(groupAgentsHomeItems(homeList(others).items, true))).toEqual([
    "agents-section:directors",
    "director",
    "agents-section:agents",
    "agent",
    "agents-section:miscellaneous",
    "misc",
  ]);
});

it.each([
  ["unpinned", () => ({})],
  ["pinned", () => ({ pinnedAt: NOW })],
  ["partly pinned", (index: number) => (index % 2 === 0 ? { pinnedAt: NOW } : {})],
  [
    "urgent last profile",
    (index: number) => (index === 0 ? { hasPendingUserInput: true, pendingUserInputAt: NOW } : {}),
  ],
] as const)("orders the four factory profiles first when %s", (_case, overrides) => {
  const { items } = homeList(
    FACTORY_ORDER_INPUT.map((title, index) => thread(`order-${index}`, title, overrides(index))),
  );
  expect(titled(groupAgentsHomeItems(items, true))).toEqual([
    "agents-section:factory",
    ...FACTORY_ORDER_EXPECTED,
  ]);
});

it("keeps a working profile or director in its section", () => {
  const running = {
    runtime: {
      status: "running" as const,
      activeRunId: RunId.make("run-working"),
      providerInstanceId: ProviderInstanceId.make("codex"),
      providerName: null,
      lastError: null,
      updatedAt: NOW,
    },
  };
  const { items } = homeList([
    thread("working-qa", "Factory — Expert QA", running),
    thread("working-director", "Directeur technique", running),
    thread("idle-product", "Factory — Directeur produit"),
  ]);
  expect(labels(groupAgentsHomeItems(items, true))).toEqual([
    "agents-section:directors",
    "working-director",
    "agents-section:factory",
    "idle-product",
    "working-qa",
  ]);
});

it("sends snoozed and settled factory threads to their shelves, and back on waking", () => {
  const threads = [
    thread("product", "Factory — Directeur produit"),
    thread("snoozed-qa", "Factory — Expert QA", {
      snoozedAt: NOW,
      snoozedUntil: "2026-11-23T12:00:00.000Z",
    }),
    thread("settled-recette", "Factory — Expert recette", {
      settledOverride: "settled",
      settledAt: NOW,
    }),
  ];
  // The list reads the time it is given: each step pins the clock.
  const at = (now: string) =>
    labels(
      groupAgentsHomeItems(
        homeList(threads, { now, snoozedShelfExpanded: true, settledShelfExpanded: true }).items,
        true,
      ),
    );
  const asleep = [
    "agents-section:factory",
    "product",
    "list-snoozed-shelf",
    "snoozed-qa",
    "list-settled-shelf",
    "settled-recette",
  ];
  expect(at(NOW)).toEqual(asleep);
  expect(at("2026-11-23T11:59:59.000Z")).toEqual(asleep);
  expect(at("2026-11-23T12:00:00.000Z")).toEqual([
    "agents-section:factory",
    "product",
    "snoozed-qa",
    "list-settled-shelf",
    "settled-recette",
  ]);
});

it("keeps factory search matches under Direction factory, in profile order", () => {
  const { items } = homeList(
    [
      thread("search-qa", "Factory — Expert QA"),
      thread("search-agent", "Agent expert"),
      thread("search-technique", "Factory — Expert technique"),
      thread("search-director", "Directeur expert"),
    ],
    { searchQuery: "expert" },
  );
  expect(labels(groupAgentsHomeItems(items, true))).toEqual([
    "agents-section:directors",
    "search-director",
    "agents-section:factory",
    "search-technique",
    "search-qa",
    "agents-section:agents",
    "search-agent",
  ]);
});

it.each([
  ["fr", fr, "Agents"],
  ["ru", ru, "Агенты"],
] as const)(
  "names Direction factory alike in %s, and the Agents tab like the Agents section",
  async (locale, translations, agents) => {
    initializeGT({ defaultLocale: "en", locale, translations: { [locale]: translations } });
    try {
      const m = await getMessages();
      expect(m(msg("Direction factory"))).toBe("Direction factory");
      expect(m(NAVIGATION_TAB_LABELS.pullRequests)).toBe(agents);
      expect(NAVIGATION_TAB_LABELS.directionEmax).toBe("EMAX");
      expect(NAVIGATION_TAB_LABELS.directionImagine).toBe("Imagine-App");
      expect(m(msg("Agents"))).toBe(agents);
    } finally {
      initializeGT({ defaultLocale: "en" });
    }
  },
);

it("normalizes each thread title once while grouping", () => {
  const { items } = homeList(
    [...FACTORY_ORDER_INPUT, "Directeur technique", "Agent anti-oubli", "Corriger le build"].map(
      (title, index) => thread(`normalize-${index}`, title),
    ),
  );
  const normalize = vi.spyOn(String.prototype, "normalize");
  try {
    groupAgentsHomeItems(items, true);
    expect(normalize).toHaveBeenCalledTimes(items.length);
  } finally {
    normalize.mockRestore();
  }
});

const MODEL = { instanceId: ProviderInstanceId.make("codex"), model: "test-model" };
const lot = { id: "lot", name: "Lot" };
const makers = { id: "makers", name: "Factory" };

function member(
  id: string,
  title: string,
  group: typeof lot | null,
  overrides: Parameters<typeof makeThreadShellFixture>[0] = {},
) {
  return thread(id, title, { modelSelection: MODEL, group, ...overrides });
}

function sections(
  threads: Parameters<typeof homeList>[0],
  options: Parameters<typeof groupAgentsHomeItems>[2] = {},
  layout: Parameters<typeof homeList>[1] = {},
) {
  const { guestThreadKeys } = options;
  const { items } = homeList(threads, { guestThreadKeys, ...layout });
  return groupAgentsHomeItems(items, true, { threads, ...options });
}

it.each(DIRECTION_TABS)("keeps the sections and lists each group whole in %s", (tab) => {
  const ref = DIRECTION_PROJECTS[tab];
  const scope = { environmentId: ref.environmentId, projectId: ref.projectId };
  const threads = [
    // The urgent thread sorts first, so its group leads the list.
    member("agent", "Agent veille", lot, { ...scope, hasPendingUserInput: true }),
    member("alone", "Agent seul", null, scope),
    member("misc", "Compte rendu", lot, scope),
    member("director", "Directeur technique", lot, scope),
    member("product", "Factory — Directeur produit", null, scope),
  ];
  const list = sections(threads, {}, { projectRefs: [scope] });
  expect(labels(list)).toEqual([
    "agents-section:directors",
    "list-group:active:lot",
    "agent",
    "director",
    "misc",
    "agents-section:factory",
    "product",
    "agents-section:agents",
    "alone",
  ]);
  const rows = list.flatMap((item) => (item.type === "list-thread" ? [item.item] : []));
  expect(rows.map((row) => row.outline !== undefined)).toEqual([true, true, true, false, false]);
  expect(rows.map((row) => row.groupEnd === true)).toEqual([false, false, true, false, false]);
});

it("keeps a collapsed group's section, and its selected thread in the list", () => {
  const threads = [
    member("misc", "Compte rendu", lot),
    member("director", "Directeur technique", lot),
    member("alone", "Agent seul", null),
  ];
  const toggledGroupKeys = new Set(["lot"]);
  const collapsed = sections(threads, { toggledGroupKeys });
  expect(labels(collapsed)).toEqual([
    "agents-section:directors",
    "list-group:active:lot",
    "agents-section:agents",
    "alone",
  ]);
  expect(collapsed[1]).toMatchObject({ heading: { count: 2, collapsed: true } });
  const selectedThreadKey = `${environmentId}:misc`;
  expect(labels(sections(threads, { toggledGroupKeys, selectedThreadKey }))).toEqual([
    "agents-section:directors",
    "list-group:active:lot",
    "misc",
    "agents-section:agents",
    "alone",
  ]);
});

it("marks a collapsed group whose thread waits for an answer, and lists it first", () => {
  const threads = [
    member("alone", "Directeur de cabinet", null),
    member("director", "Directeur technique", lot),
    member("waiting", "Compte rendu", lot, { hasPendingUserInput: true }),
  ];
  const collapsed = sections(threads, { toggledGroupKeys: new Set(["lot"]) });
  expect(labels(collapsed)).toEqual(["agents-section:directors", "list-group:active:lot", "alone"]);
  expect(collapsed[1]).toMatchObject({ heading: { collapsed: true, dot: "attention" } });
});

it("leaves snoozed and settled members on their shelves, and search results flat", () => {
  const threads = [
    member("agent", "Agent veille", lot, { pinnedAt: NOW }),
    member("asleep", "Directeur technique", lot, {
      snoozedAt: NOW,
      snoozedUntil: "2026-11-23T12:00:00.000Z",
    }),
    member("closed", "Agent clos", lot, { settledOverride: "settled", settledAt: NOW }),
  ];
  expect(labels(sections(threads, {}, { snoozedShelfExpanded: true }))).toEqual([
    "agents-section:agents",
    // Pinned, so that its menu offers Unpin.
    "list-group:pinned:lot",
    "agent",
    "list-snoozed-shelf",
    "asleep",
    "list-settled-shelf",
    "closed",
  ]);
  expect(labels(sections(threads, { searching: true }, { searchQuery: "veille" }))).toEqual([
    "agents-section:agents",
    "agent",
  ]);
});

const SCRATCH = { projectId: ProjectId.make("scratch") };
const REPOSITORY = { projectId: ProjectId.make("repository") };

it.each(DIRECTION_TABS)("lists every open thread of a group in %s", (tab) => {
  const ref = DIRECTION_PROJECTS[tab];
  const scope = { environmentId: ref.environmentId, projectId: ref.projectId };
  const otherTab = DIRECTION_TABS.find((candidate) => candidate !== tab)!;
  const settled = { settledOverride: "settled", settledAt: NOW } as const;
  const host = member("host", "Directeur technique", lot, scope);
  const invited = [
    member("no-project", "Box internet", lot, SCRATCH),
    member("repository", "Relecture", lot, REPOSITORY),
    member("maker", "Factory — besoin-a", lot, REPOSITORY),
  ];
  const left = [
    member("ungrouped", "Sans groupe", null, SCRATCH),
    member("other-group", "Autre groupe", makers, SCRATCH),
    member("settled", "Réglé", lot, { ...SCRATCH, ...settled }),
    member("archived", "Archivé", lot, { ...SCRATCH, archivedAt: NOW }),
    member("other-machine", "Autre machine", lot, {
      ...SCRATCH,
      environmentId: EnvironmentId.make("other"),
    }),
    member("other-tab", "Autre onglet", lot, {
      projectId: DIRECTION_PROJECTS[otherTab].projectId,
    }),
  ];
  const threads = [host, ...invited, ...left];
  const guestThreadKeys = directionGuestThreadKeys(threads, tab);
  expect([...guestThreadKeys]).toEqual(invited.map(({ id }) => `${environmentId}:${id}`));
  const list = sections(threads, { guestThreadKeys }, { projectRefs: [scope] });
  expect(labels(list).slice(0, 2)).toEqual(["agents-section:directors", "list-group:active:lot"]);
  expect(labels(list).slice(2).toSorted()).toEqual(["host", "maker", "no-project", "repository"]);
  expect(list[1]).toMatchObject({ heading: { count: 4 } });

  // The tab needs an open thread of its own in the group, and Chats invites none.
  for (const closed of [settled, { archivedAt: NOW }])
    expect(directionGuestThreadKeys([{ ...host, ...closed }, ...invited], tab).size).toBe(0);
  expect(directionGuestThreadKeys(invited, tab).size).toBe(0);
  expect(directionGuestThreadKeys(threads, undefined).size).toBe(0);
});

it("keeps a group's section whatever its guests are called, in HOT too", () => {
  const waiting = { hasPendingUserInput: true };
  const threads = [
    member("guest-director", "Directeur invité", makers, { ...SCRATCH, ...waiting }),
    member("maker", "Factory — besoin-a", makers, REPOSITORY),
    member("expert", "Factory — Expert QA", makers),
    member("product", "Factory — Directeur produit", null),
    member("guest-factory", "Factory — besoin-b", lot, { ...SCRATCH, ...waiting }),
    member("agent", "Agent veille", lot),
  ];
  const guestThreadKeys = directionGuestThreadKeys(threads, "pullRequests");
  const list = labels(sections(threads, { guestThreadKeys }));
  expect(list).toEqual([
    "agents-section:factory",
    "product",
    "list-group:active:makers",
    "expert",
    "guest-director",
    "maker",
    "agents-section:agents",
    "list-group:active:lot",
    "guest-factory",
    "agent",
  ]);
  // Only the guests are hot, so the group stays where its own threads put it.
  expect(labels(sections(threads, { guestThreadKeys }, { hot: true }))).toEqual([
    "agents-section:factory",
    "list-group:active:makers",
    "guest-director",
    "agents-section:agents",
    "list-group:active:lot",
    "guest-factory",
  ]);
});

it("folds, selects and finds a guest like the group's other threads", () => {
  const threads = [
    member("director", "Directeur technique", lot),
    member("guest", "Box internet", lot, { ...SCRATCH, hasPendingUserInput: true }),
  ];
  const guestThreadKeys = directionGuestThreadKeys(threads, "pullRequests");
  const folded = { guestThreadKeys, toggledGroupKeys: new Set(["lot"]) };
  const collapsed = sections(threads, folded);
  expect(labels(collapsed)).toEqual(["agents-section:directors", "list-group:active:lot"]);
  expect(collapsed[1]).toMatchObject({ heading: { count: 2, collapsed: true, dot: "attention" } });
  expect(
    labels(sections(threads, { ...folded, selectedThreadKey: `${environmentId}:guest` })),
  ).toEqual(["agents-section:directors", "list-group:active:lot", "guest"]);
  expect(
    labels(sections(threads, { guestThreadKeys, searching: true }, { searchQuery: "internet" })),
  ).toEqual(["agents-section:miscellaneous", "guest"]);
});
