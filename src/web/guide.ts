// The guide: the pages in docs/guide, which GitHub shows too. This list only
// says which one belongs to which screen. A test keeps it and the files the same.
import type { LinkRule } from "./markdown.ts";

/** `about` are the addresses it explains. `words` help the search box. */
export const GUIDE: readonly { name: string; title: string; about: readonly string[]; words: string }[] = [
  { name: "what-it-is", title: "What Groundroot is, and what you get from it", about: [], words: "benefits features overview why" },
  { name: "get-started", title: "Your first hour", about: ["/m/home"], words: "begin setup onboarding start first steps" },
  { name: "by-role", title: "Where to start in your job", about: [], words: "marketing sales support product founder role team" },
  { name: "brain", title: "Build your knowledge base", about: ["/m/brain"], words: "facts website files approve competitors faq features playbook documents" },
  { name: "connections", title: "Connect your tools", about: ["/m/connections"], words: "hubspot salesforce attio pipedrive google slack key file csv sync disconnect" },
  { name: "salesforce", title: "Connect Salesforce", about: [], words: "crm external client app consumer key secret integration user permission opportunities leads accounts" },
  { name: "pipedrive", title: "Connect Pipedrive", about: [], words: "crm api token personal preferences permission set user deals people organizations" },
  { name: "attio", title: "Connect Attio", about: [], words: "crm access token scopes developers attributes deals people companies" },
  { name: "numbers", title: "See your numbers", about: ["/m/numbers", "/m/reports"], words: "home reports leads pipeline spend visits" },
  { name: "ask", title: "Ask a question", about: ["/m/ask", "/assistant"], words: "chat answer claude cursor codex chatgpt assistant" },
  { name: "voices", title: "Hear what customers say", about: ["/m/voices"], words: "calls transcripts quotes consent topics" },
  { name: "weekly-review", title: "Run the weekly review", about: ["/m/weekly-review", "/m/leadership-summary"], words: "monday board leadership summary share link" },
  { name: "accounts", title: "Get ready for a meeting, and follow up", about: ["/m/accounts", "/m/follow-ups"], words: "brief company calendar follow-ups" },
  { name: "campaigns", title: "Plan campaigns, and watch the market", about: ["/m/campaigns", "/m/signals"], words: "tagged links utm launch signals competitors watch" },
  { name: "write", title: "Write first drafts", about: ["/m/write"], words: "draft email post topics voice recipe library" },
  { name: "clean-up", title: "Clean up your CRM", about: ["/m/clean-up"], words: "deals close dates duplicates undo" },
  { name: "automations", title: "Automations", about: ["/m/automations"], words: "automation rule routine instruction AI notify alert note reminder owner channel mute ready-made skill file" },
  { name: "team", title: "Your team, and who may do what", about: ["/people", "/settings", "/activity"], words: "roles owner editor reader invite password two-step dark keyboard" },
  { name: "privacy", title: "Your data and the AI", about: ["/your-data"], words: "delete export forget backup stored security" },
  { name: "common-questions", title: "Common questions", about: ["/health", "/runs"], words: "faq cost price broken trouble problem help" },
];

const DOCS = "https://github.com/sneurgaonkar/groundroot/blob/main/docs/";

/** The guide page for the screen at this address. Without one, the list of all pages. */
export function helpFor(path: string): string {
  const here = path === "/" ? "/m/home" : path;
  const found = GUIDE.find(({ about }) => about.some((one) => here === one || here.startsWith(`${one}/`)));
  return found ? `/help/${found.name}` : "/help";
}

/** Links in the files are written for GitHub. Here, guide pages open in the app and everything else on GitHub. */
export const guideLink: LinkRule = (address) => {
  const [, up, name] = /^(\.\.\/)?([a-z-]+|README)\.md$/.exec(address) ?? [];
  if (name === undefined) return address.startsWith("https://") && URL.canParse(address) ? address : null;
  if (up) return `${DOCS}${name}.md`;
  return name === "README" ? "/help" : GUIDE.some((page) => page.name === name) ? `/help/${name}` : null;
};
