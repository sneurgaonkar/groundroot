// What a module is. Each one is a folder in src/modules with five files, found
// by scripts/generate.mjs. Nothing here or elsewhere in core names a module.
import type { z } from "zod";
import type { Db } from "../db/index.ts";
import type { workspace } from "../db/schema.ts";
import type { Role } from "./http.ts";

export type Workspace = typeof workspace.$inferSelect;

/** module.json */
export type ModuleManifest = {
  name: string; // same as the folder
  title: string;
  description: string;
  release: 1 | 2 | 3 | 4;
  /** Who can open it. For anyone else it doesn't exist: no menu, search, Ask or assistant names it. */
  roles: Role[];
  /** Kinds of data it can't work without, such as "deals". Empty if none. */
  needs: DataKind[];
  /** Other live data it shows when there is some. With `needs`, it is what the page's age is measured by. */
  reads?: DataKind[];
  /** For a later module that works without any data: once one of these is there, a new install shows it. Until then an owner finds it in Settings. */
  showsWith?: DataKind[];
  /** The name of a module that this one was a part of. Until someone switches this one, the switch of that one counts for both, so an upgrade starts nothing that was off. */
  switchedWith?: string;
  enabledByDefault: boolean;
  /** Its place within its part of the menu. */
  order: number;
  menu?: {
    /** "main", unless it says otherwise: a page people read. "work": one they make something with, such as a draft. "setup": one they visit to change how things work. */
    group?: MenuGroup;
    /** A few words under the title, when the title alone doesn't say what the page is. */
    note?: string;
  };
  /** Its other pages, in the order of the menu. Its own page, at /m/name, is always the first and isn't listed. */
  pages?: SubPage[];
  /** What someone can start here from anywhere, in the box that opens with Command and K. */
  actions?: Action[];
};
/** It opens the page and presses the button or link that has this very name. */
export type Action = {
  title: string;
  /** The name on the button, where it isn't `title`. null only opens the page. */
  button?: string | null;
  /** One of `pages`. Left out for the module's own page. */
  page?: string;
  /** The part of the page that has to be open for the button to be there. The page reads it from its address, as ?section=. */
  section?: string;
  /** Other words that people may type for it. */
  words?: string;
  /** As in SubPage. */
  min_role?: Role;
};
/** One more page of a module, at /m/module/name. The same job.ts and Screen.tsx serve it, and get its name. */
export type SubPage = {
  name: string;
  title: string;
  /** The heading it stands under, next to the module's other pages. */
  section: string;
  /** One sentence on what it shows. People see it, and search and Ask find the page by it. */
  description: string;
  /** Both work as they do for the module. Without `needs`, the module's count. */
  needs?: DataKind[];
  reads?: DataKind[];
  /** The least a person must be, of those in the module's `roles`: "editor" keeps readers out, "owner" everyone but owners. To them the page doesn't exist. */
  min_role?: Role;
  /** The page is there only while this switch in Settings is on. */
  only_if?: OnlyIf;
};
/** Switches of the workspace that a page can hang on. */
export const ONLY_IF = ["sells_by_usage"] as const;
export type OnlyIf = (typeof ONLY_IF)[number];
export const DATA_KINDS = ["companies", "leads", "deals", "daily_metrics", "search_rows", "calls", "meetings", "signups", "revenue_months", "campaigns", "facts"] as const;
export const MENU_GROUPS = ["main", "customers", "work", "setup"] as const;
export type MenuGroup = (typeof MENU_GROUPS)[number];
export type DataKind = (typeof DATA_KINDS)[number];

export type ReadContext = {
  db: Db; env: Env; now: Date; workspace: Workspace; role: Role;
  /** What stood behind the "?" when the page was opened. Anyone can type there, so check it. Lets a page answer the first time with what was asked. */
  query?: Readonly<Record<string, string>>;
  /** Which of the pages in module.json was opened. Left out for the module's own page. */
  page?: string;
  /** Who opened it, for a page that also shows a person what is only theirs. */
  personId?: string;
};
export type JobContext = Omit<ReadContext, "role" | "query" | "page" | "personId">;

/** job.ts: `export const job = defineJob({...})` */
export type ModuleJob<Body> = {
  /** Local time in the workspace's zone. Never between 1:00 and 3:00. null if it never runs by itself. */
  schedule: { at: `${number}:${number}`; weekday?: 0 | 1 | 2 | 3 | 4 | 5 | 6 } | null;
  /** false when no tool's data is on the page, so it has no "as of" and is never late. */
  synced?: false;
  /** Reads the rows behind the page. It must not write. */
  read(ctx: ReadContext): Promise<Body>;
  /** Every table that `run` reads or changes, as the database calls it, in either database. Anything else is refused. Needed with `run`. */
  tables?: readonly string[];
  /** The scheduled work. Safe to repeat. Returns the ids it used. */
  run?(ctx: JobContext): Promise<{ status: "ok" | "partial"; inputIds: string[] }>;
};
export const defineJob = <Body>(job: ModuleJob<Body>): ModuleJob<Body> => job;

/** Every Screen.tsx default-exports a component with these props. */
export type ScreenProps<Body> = { body: Body; asOf: string | null; sample: boolean; /** As in ReadContext. */ page?: string };

/** Ask also has a Panel.tsx, which the frame shows beside any page. */
export type AskPanelProps = {
  /** Asked right away. Empty if someone only opened it. A higher `time` means that it was opened or asked again. */
  question: string; time: number;
  onClose: () => void;
  /** Goes on with this chat on Ask's own page. */
  onLarge: (chat: string | null) => void;
};

export type LoadedModule = {
  manifest: ModuleManifest;
  job: ModuleJob<unknown>;
  /** output.ts: `export const output = z.object({...})`. Checked before anything reaches a screen. */
  output: z.ZodType;
  /** recipe.md, the AI instruction. The owner's edited copy wins. */
  recipe: string;
};
