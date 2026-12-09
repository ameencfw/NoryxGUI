// What the empty chat shows: a headline and a few prompt ideas, picked at random each time,
// with ideas for what the open project is built with mixed in.

/** Headlines under welcome.titles.*. "project" ones mention the project; "morning"/"evening" only show then. */
export const TITLES: { key: string; when?: "project" | "morning" | "evening" }[] = [
  { key: "build" },
  { key: "workingOn" },
  { key: "ready" },
  { key: "ship" },
  { key: "start" },
  { key: "mind" },
  { key: "makeGreat" },
  { key: "next", when: "project" },
  { key: "improve", when: "project" },
  { key: "morning", when: "morning" },
  { key: "evening", when: "evening" },
];

/** Ideas under welcome.ideas.*, with the icon name the welcome screen shows. */
export type IdeaIcon = "book" | "search" | "check" | "file" | "code" | "gauge" | "shield" | "tree" | "brush" | "terminal" | "layers" | "magic";

export const GENERAL_IDEAS: [key: string, icon: IdeaIcon][] = [
  ["explain", "book"],
  ["bugs", "search"],
  ["tests", "check"],
  ["readme", "file"],
  ["refactor", "code"],
  ["performance", "gauge"],
  ["security", "shield"],
  ["structure", "tree"],
  ["todo", "check"],
  ["deps", "layers"],
  ["errors", "shield"],
  ["comments", "file"],
  ["onboarding", "book"],
  ["quickWin", "magic"],
  ["deadCode", "search"],
  ["scripts", "terminal"],
];

export const STACK_IDEAS: Record<string, [key: string, icon: IdeaIcon][]> = {
  react: [
    ["reactComponents", "code"],
    ["reactRenders", "gauge"],
    ["a11y", "brush"],
  ],
  nextjs: [
    ["nextServer", "layers"],
    ["nextSeo", "search"],
  ],
  tailwind: [["tailwindDark", "brush"]],
  typescript: [
    ["tsStrict", "shield"],
    ["tsAny", "code"],
  ],
  rust: [
    ["rustUnwrap", "shield"],
    ["rustClippy", "check"],
    ["rustDocs", "file"],
  ],
  tauri: [
    ["tauriCommands", "shield"],
    ["tauriSize", "gauge"],
  ],
  python: [
    ["pyTypes", "code"],
    ["pyTests", "check"],
  ],
  "node-api": [
    ["apiValidate", "shield"],
    ["apiDocs", "file"],
  ],
  go: [
    ["goErrors", "shield"],
    ["goTests", "check"],
  ],
  docker: [["dockerSlim", "layers"]],
  database: [["dbQueries", "gauge"]],
  testing: [["coverage", "check"]],
};

export function timeOfDay(hour: number): "morning" | "evening" | "day" {
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 18 || hour < 2) return "evening";
  return "day";
}

/** A random headline that fits: project headlines need a project, greetings need the right time. */
export function pickTitle(hasProject: boolean, hour: number, random = Math.random): string {
  const tod = timeOfDay(hour);
  const fits = TITLES.filter((t) => !t.when || (t.when === "project" ? hasProject : t.when === tod));
  return fits[Math.floor(random() * fits.length)].key;
}

function shuffle<T>(list: T[], random: () => number): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** `count` different ideas: up to half for the project's stack, the rest general, in random order. */
export function pickIdeas(stacks: string[], count = 4, random = Math.random): [string, IdeaIcon][] {
  const stackPool = shuffle(
    stacks.flatMap((s) => STACK_IDEAS[s] ?? []),
    random,
  ).slice(0, Math.floor(count / 2));
  const general = shuffle(GENERAL_IDEAS, random).slice(0, count - stackPool.length);
  return shuffle([...stackPool, ...general], random);
}
