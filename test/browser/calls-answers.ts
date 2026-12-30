// Made-up calls for the browser tests, and a page of its own for the calls panel.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import type { Page } from "@playwright/test";
import { build } from "vite";
import type { Returns } from "../../src/core/contract.ts";
import { type Answers, askModule, CALLS_STATE, OWNER } from "./mock.ts";

const at = (day: string) => `${day}T17:00:00.000Z`;
type Item = Returns<"calls">["calls"][number];
const LARK = { id: "c1", name: "Larkhollow Clinic" };
const item = (id: string, title: string, more: Partial<Item> = {}): Item => ({ id, title, startedAt: at("2027-02-26"), minutes: 30, source: "Fireflies", company: LARK, deal: { id: "d1", name: "Larkhollow, 40 seats" }, transcript: "read", asks: null, noCustomer: false, ...more });
export const ITEMS: Item[] = [
  item("k1", "Shift planning with Larkhollow", { deal: null, asks: "deal", transcript: "waiting" }),
  item("k2", "Fennimore, first call", { company: null, deal: null, source: "Uploaded calls", noCustomer: true, minutes: null }),
  item("k3", "Renewal talk", { transcript: "gone" }),
];
export const DETAIL: Returns<"callDetail"> = {
  call: ITEMS[0]!,
  transcript: {
    speakers: [{ ref: "Maya Ortiz", name: "Maya Ortiz", isCustomer: false, lines: 2 }, { ref: "p1", name: "Bram Tallowell", isCustomer: true, lines: 1 }],
    lines: [
      { position: 1, speaker: "Maya Ortiz", isCustomer: false, startSecond: 0, text: "How do you plan shifts today?" },
      { position: 2, speaker: "Bram Tallowell", isCustomer: true, startSecond: 66, text: "We use a spreadsheet, and it takes two days a week." },
    ],
    after: 2,
  },
};
export const PREVIEW: Returns<"previewCall"> = {
  title: "Shift planning, Larkhollow Clinic", day: "2027-02-26", minutes: 30, lines: 4, already: false,
  speakers: [{ name: "Maya Ortiz", lines: 2, example: "How do you plan shifts today?", customer: false }, { name: "Bram Tallowell", lines: 2, example: "We use a spreadsheet.", customer: true }],
  companies: [{ ...LARK, why: "Its name is in the file" }],
};
export const CALLS: Answers = {
  callsState: CALLS_STATE,
  calls: ({ query }) => (query.only ? { calls: [ITEMS[0]!], before: null } : query.before ? { calls: [item("k9", "An older call")], before: null } : { calls: ITEMS, before: "1|k3" }),
  callDetail: ({ query }) => (query.after ? { call: ITEMS[0]!, transcript: { ...DETAIL.transcript!, lines: [{ position: 3, speaker: "Maya Ortiz", isCustomer: false, startSecond: null, text: "What would change?" }], after: null } } : DETAIL),
  callChoices: ({ query }) => ({ companies: [LARK], deals: query.company === "c2" ? [] : [{ id: "d1", name: "Larkhollow, 40 seats", stage: "Demo", fits: true }, { id: "d2", name: "Larkhollow, second site", stage: "Proposal", fits: true }, { id: "d0", name: "Larkhollow, 2025", stage: "Closed lost", fits: false }] }),
  findCompanies: { companies: [{ id: "c2", name: "Fennimore" }] },
  matchCall: { ok: true }, setCustomers: { ok: true }, deleteCall: { ok: true }, confirmConsent: { ok: true }, withdrawConsent: { ok: true }, keepCalls: { ok: true }, olderCalls: { calls: 0 },
  previewCall: PREVIEW, saveCall: { id: "k5", added: true, asks: false },
};

const voices = { ...askModule, name: "voices", title: "Voices", description: "What customers say on calls, in their own words." };
export const withVoices = (session: Returns<"session"> = OWNER): Returns<"session"> => ({ ...session, modules: [...session.modules, voices] });
export const VOICES_PAGE: Returns<"module"> = { module: voices, state: "ready", asOf: null, sample: false, body: {} };

/**
 * The panel is a part of the Voices page. Here it stands alone on that page: the
 * screens are built once more, in a folder of their own, with a Voices page that
 * holds nothing else.
 */
export async function buildPanel(): Promise<{ folder: string; remove: () => void }> {
  const repo = resolve(import.meta.dirname, "../..");
  const folder = mkdtempSync(join(tmpdir(), "groundroot-calls-"));
  for (const path of ["src", "tsconfig.json", "vite.config.ts", "package.json"]) cpSync(join(repo, path), join(folder, path), { recursive: true });
  symlinkSync(join(repo, "node_modules"), join(folder, "node_modules"), "junction");
  mkdirSync(join(folder, "src/modules/voices"), { recursive: true });
  writeFileSync(join(folder, "src/modules/voices/Screen.tsx"), `import { CallsPanel } from "../../web/calls/panel.tsx";\nexport default function Screen() { return <CallsPanel />; }\n`);
  await build({ root: join(folder, "src/web"), configFile: join(folder, "vite.config.ts"), logLevel: "warn" });
  return { folder: join(folder, "dist/web"), remove: () => rmSync(folder, { recursive: true, force: true }) };
}
const TYPES: Record<string, string> = { ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".html": "text/html" };
/** Call this before `api()`, whose answers come first then. */
export async function serve(page: Page, folder: string): Promise<void> {
  const policy = /content-security-policy:\s*(.+)/i.exec(readFileSync(join(folder, "_headers"), "utf8"))![1]!;
  await page.route("**/*", (route) => {
    const { pathname } = new URL(route.request().url());
    const file = join(folder, pathname);
    const path = extname(pathname) && file.startsWith(folder) && existsSync(file) ? file : join(folder, "index.html");
    return route.fulfill({ body: readFileSync(path), headers: { "content-type": TYPES[extname(path)] ?? "application/octet-stream", "content-security-policy": policy } });
  });
}
