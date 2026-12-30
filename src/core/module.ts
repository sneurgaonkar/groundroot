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
  roles: Role[];
  /** Kinds of data it can't work without, such as "deals". Empty if none. */
  needs: DataKind[];
  /** For a later module that works without any data: once one of these is there, a new install shows it. Until then an owner finds it in Settings. */
  showsWith?: DataKind[];
  enabledByDefault: boolean;
  /** Its place within its part of the menu. */
  order: number;
  menu?: {
    /** "main", unless it says otherwise: a page people read. "work": one they make something with, such as a draft. "setup": one they visit to change how things work. */
    group?: MenuGroup;
    /** A few words under the title, when the title alone doesn't say what the page is. */
    note?: string;
  };
};
export const DATA_KINDS = ["companies", "leads", "deals", "daily_metrics", "calls", "meetings", "campaigns", "facts"] as const;
export const MENU_GROUPS = ["main", "work", "setup"] as const;
export type MenuGroup = (typeof MENU_GROUPS)[number];
export type DataKind = (typeof DATA_KINDS)[number];

export type ReadContext = {
  db: Db; env: Env; now: Date; workspace: Workspace; role: Role;
  /** What stood behind the "?" when the page was opened. Anyone can type there, so check it. Lets a page answer the first time with what was asked. */
  query?: Readonly<Record<string, string>>;
};
export type JobContext = Omit<ReadContext, "role" | "query">;

/** job.ts: `export const job = defineJob({...})` */
export type ModuleJob<Body> = {
  /** Local time in the workspace's zone. Never between 1:00 and 3:00. null if it never runs by itself. */
  schedule: { at: `${number}:${number}`; weekday?: 0 | 1 | 2 | 3 | 4 | 5 | 6 } | null;
  /** false when no tool's data is on the page, so it has no "as of" and is never late. */
  synced?: false;
  /** Reads the rows behind the page. It must not write. */
  read(ctx: ReadContext): Promise<Body>;
  /** The scheduled work. Safe to repeat. Returns the ids it used. */
  run?(ctx: JobContext): Promise<{ status: "ok" | "partial"; inputIds: string[] }>;
};
export const defineJob = <Body>(job: ModuleJob<Body>): ModuleJob<Body> => job;

/** Every Screen.tsx default-exports a component with these props. */
export type ScreenProps<Body> = { body: Body; asOf: string | null; sample: boolean };

export type LoadedModule = {
  manifest: ModuleManifest;
  job: ModuleJob<unknown>;
  /** output.ts: `export const output = z.object({...})`. Checked before anything reaches a screen. */
  output: z.ZodType;
  /** recipe.md, the AI instruction. The owner's edited copy wins. */
  recipe: string;
};
