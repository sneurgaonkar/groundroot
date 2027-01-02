// The docs as a website: the pages of docs/guide and the detailed ones behind
// them, as plain HTML. It has no code of its own and no data, so it can be
// public while the app is private.
//   npm run docs                 only makes it, in dist/docs
//   npm run docs -- --deploy     puts it online, on a free workers.dev address
//   npm run docs -- --deploy --domain docs.example.com
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { addressState, cleanHost, isDocs } from "./address.mjs";
import { readConfig, SOURCE_REPO } from "./config.mjs";
import { DeployError, explain, liveAddress, runCommand } from "./deploy.mjs";

const TEMPORARY_CONFIG = "wrangler.docs.jsonc";
const ON_GITHUB = `https://github.com/${SOURCE_REPO}/blob/main/`;

/** The pages behind the guide. Those for people who build Groundroot stay on GitHub. */
const DETAILS = [
  ["Install and run", ["install", "upgrade", "restore", "runbook"]],
  ["In detail", ["connect", "connect-files", "brain", "numbers", "reports", "ask", "assistant", "voices", "calls", "weekly-review", "leadership-summary", "accounts", "follow-ups", "campaigns", "signals", "write", "clean-up", "automations"]],
  ["Privacy and security", ["privacy-one-page", "privacy", "security-rules"]],
];
const DIRECT = new Set(DETAILS[0][1]);
const addressOf = (name) => (DIRECT.has(name) ? `/${name}` : `/details/${name}`);

const escape = (text) => text.replace(/[&<>"]/g, (sign) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[sign]);
const plain = (parts) => parts.map((part) => (typeof part === "string" ? part : part.kind === "code" ? part.text : plain(part.parts))).join("");
/** The same names that GitHub gives to headings, so that a link works in both places. */
export const slugOf = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-");

const inline = (parts) => parts.map((part) => (
  typeof part === "string" ? escape(part)
  : part.kind === "code" ? `<code>${escape(part.text)}</code>`
  : part.kind === "link" ? `<a href="${escape(part.href)}"${part.href.startsWith("http") ? ' rel="noopener"' : ""}>${inline(part.parts)}</a>`
  : `<${part.kind}>${inline(part.parts)}</${part.kind}>`)).join("");

function block(one, used) {
  switch (one.kind) {
    case "heading": {
      const slug = slugOf(plain(one.parts)), count = used.get(slug) ?? 0;
      used.set(slug, count + 1);
      return `<h${one.level} id="${escape(count ? `${slug}-${count}` : slug)}">${inline(one.parts)}</h${one.level}>`;
    }
    case "paragraph": return `<p>${inline(one.parts)}</p>`;
    case "code": return `<pre tabindex="0"><code>${escape(one.text)}</code></pre>`;
    case "quote": return `<blockquote>${one.blocks.map((inner) => block(inner, used)).join("\n")}</blockquote>`;
    case "rule": return "<hr>";
    case "list": { const tag = one.ordered ? "ol" : "ul"; return `<${tag}>${one.items.map((item) => `<li>${inline(item)}</li>`).join("")}</${tag}>`; }
    case "table": {
      const cells = (row, cell) => `<tr>${row.map(cell).join("")}</tr>`;
      return `<div class="table" tabindex="0" role="group" aria-label="Table"><table><thead>${cells(one.head, (cell) => (cell.length ? `<th scope="col">${inline(cell)}</th>` : "<td></td>"))}</thead><tbody>${one.rows.map((row) => cells(row, (cell, i) => (i === 0 ? `<th scope="row">${inline(cell)}</th>` : `<td>${inline(cell)}</td>`))).join("")}</tbody></table></div>`;
    }
    default: throw new Error(`The docs website can't draw "${one.kind}" yet.`);
  }
}

/** Every page with its address, in the order of the menu. `read` gives a file under docs/. */
export async function pagesOf({ guide, parseMarkdown, read }) {
  const pages = [
    { file: "guide/README", path: "/", section: null },
    ...guide.map(({ name }) => ({ file: `guide/${name}`, path: `/${name}`, section: "Use it" })),
    ...DETAILS.flatMap(([section, names]) => names.map((name) => ({ file: name, path: addressOf(name), section }))),
  ];
  const places = new Map(pages.map(({ file, path }) => [file, path]));
  /** A link as it is written in the file, to where it leads on the website. */
  const leadsTo = (from) => (address) => {
    if (/^https:\/\//.test(address)) return URL.canParse(address) ? address : null;
    const [to, anchor] = address.split("#");
    const mark = anchor ? `#${anchor}` : "";
    if (to === "") return mark || null;
    const file = new URL(to, `file:///docs/${from}.md`).pathname.slice(1);
    const place = places.get(file.replace(/^docs\/(.*)\.md$/, "$1"));
    return place ? place + mark : `${ON_GITHUB}${file}${mark}`;
  };
  return pages.map((page) => {
    const text = read(`${page.file}.md`), blocks = parseMarkdown(text, 0, leadsTo(page.file));
    const title = plain(blocks[0].parts), first = blocks.find(({ kind }) => kind === "paragraph");
    const used = new Map();
    return { ...page, title, about: first ? plain(first.parts).slice(0, 200) : title, body: blocks.map((one) => block(one, used)).join("\n"), anchors: [...used.keys()] };
  });
}

/** One page as a whole document. */
export function documentOf(page, pages, { version, domain }) {
  const link = ({ path, title }) => `<li><a href="${path}"${path === page.path ? ' aria-current="page"' : ""}>${escape(title)}</a></li>`;
  const sections = [...new Set(pages.map(({ section }) => section))].filter(Boolean);
  const menu = sections.map((section) => `<p>${section}</p><ul>${pages.filter((one) => one.section === section).map(link).join("")}</ul>`).join("");
  const at = pages.indexOf(page), next = at >= 0 ? pages[at + 1] : undefined;
  const title = page.path === "/" ? "Groundroot docs" : `${page.title} · Groundroot docs`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<meta name="description" content="${escape(page.about)}">
${domain && at >= 0 ? `<link rel="canonical" href="https://${domain}${page.path}">\n` : ""}<link rel="icon" href="/icon.svg">
<link rel="stylesheet" href="/docs.css">
</head>
<body>
<a class="skip" href="#main">Skip to the page</a>
<header><a class="brand" href="/"><img src="/icon.svg" alt="" width="24" height="24">Groundroot docs</a><span>${escape(version)} alpha</span><a href="https://github.com/${SOURCE_REPO}">GitHub</a></header>
<div class="frame">
<nav aria-label="Pages"><details class="small"><summary>All pages</summary>${menu}</details><div class="large">${menu}</div></nav>
<main id="main" tabindex="-1">
${page.body}
${next ? `<p class="next"><a href="${next.path}">Next: ${escape(next.title)}</a></p>` : ""}
</main>
</div>
</body>
</html>
`.replace(" alpha</span>", version.startsWith("0.") ? " alpha</span>" : "</span>");
}

const HEADERS = (version) => `/*
  Content-Security-Policy: default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
  Strict-Transport-Security: max-age=31536000
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  X-Groundroot-Docs: ${version}
`;

/** Writes the whole website into dist/docs, and answers how many pages it has. */
export async function buildDocs({ root, domain = null }) {
  const { runnerImport } = await import("vite");
  const load = async (file) => (await runnerImport(join(root, file), { configFile: false, logLevel: "error" })).module;
  const [{ GUIDE }, { parseMarkdown }] = await Promise.all([load("src/web/guide.ts"), load("src/web/markdown.ts")]);
  const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const pages = await pagesOf({ guide: GUIDE, parseMarkdown, read: (file) => readFileSync(join(root, "docs", file), "utf8") });
  const out = join(root, "dist/docs");
  rmSync(out, { recursive: true, force: true });
  const write = (file, text) => { mkdirSync(dirname(join(out, file)), { recursive: true }); writeFileSync(join(out, file), text); };
  for (const page of pages) write(page.path === "/" ? "index.html" : `${page.path.slice(1)}.html`, documentOf(page, pages, { version, domain }));
  write("404.html", documentOf({ path: "", title: "Page not found", about: "There is no page at this address.", body: "<h1>Page not found</h1>\n<p>There is no page at this address. Pick one from the menu, or go to <a href=\"/\">the first page</a>.</p>" }, pages, { version, domain }));
  write("docs.css", readFileSync(join(root, "scripts/docs.css"), "utf8"));
  write("icon.svg", readFileSync(join(root, "src/web/public/icon.svg"), "utf8"));
  write("_headers", HEADERS(version));
  if (domain) {
    write("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${pages.map(({ path }) => `<url><loc>https://${domain}${path}</loc></url>`).join("")}</urlset>\n`);
    write("robots.txt", `User-agent: *\nAllow: /\nSitemap: https://${domain}/sitemap.xml\n`);
  }
  return { out, version, count: pages.length };
}

/** Puts the website online. `mayReplace` is a person's yes to taking over an address that is in use. */
export async function deployDocs({ root, environment = "", domain = null, mayReplace = false, run, fetch, resolver, sleep, say, build = buildDocs }) {
  if (domain && !mayReplace) {
    const state = await addressState({ host: domain, isOurs: isDocs, fetch, resolver });
    if (state === "taken") throw new DeployError(`${domain} already leads to something else, so the docs were not put there. Nothing changed. Pick another address, or remove that one in Cloudflare under DNS first.`);
    if (state === "unknown") throw new DeployError(`We couldn't check whether ${domain} is free, so the docs were not put there. Nothing changed. Check your internet connection, then try again.`);
  }
  const { version, count } = await build({ root, domain });
  const name = `groundroot-docs${environment ? `-${environment}` : ""}`;
  const configFile = join(root, TEMPORARY_CONFIG), scratch = mkdtempSync(join(tmpdir(), "groundroot-docs-")), outputFile = join(scratch, "wrangler.ndjson");
  try {
    writeFileSync(configFile, JSON.stringify({
      // No "main": there is no code here, and nothing of the app is connected to it.
      name, compatibility_date: readConfig(join(root, "wrangler.jsonc")).compatibility_date, send_metrics: false, workers_dev: true, preview_urls: false,
      assets: { directory: "dist/docs", html_handling: "drop-trailing-slash", not_found_handling: "404-page" },
      ...(domain && { routes: [{ pattern: domain, custom_domain: true }] }),
    }, null, 2));
    say(`Putting ${count} pages of docs online.`);
    const done = await run("wrangler", ["deploy", "--config", configFile], { env: { WRANGLER_HIDE_BANNER: "true", WRANGLER_SEND_METRICS: "false", WRANGLER_OUTPUT_FILE_PATH: outputFile } });
    if (done.code !== 0) throw new DeployError(`The docs couldn't be put online. The app isn't affected.\n${explain(done.output)}`);
    const entries = existsSync(outputFile) ? readFileSync(outputFile, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
    const free = liveAddress(entries.findLast((entry) => entry.type === "deploy")?.targets ?? []);
    const url = domain ? `https://${domain}` : free;
    if (!url) throw new DeployError("The docs are up, but Cloudflare gave them no address. In Cloudflare, open the Worker groundroot-docs, then Settings, Domains & Routes, and turn on workers.dev.");
    // A new address can take some minutes. The free one is ready sooner, so that one is checked.
    const look = free ?? url;
    let answers = false;
    for (let i = 0; i < 36 && !answers; i++) {
      if (i > 0) await sleep(5_000);
      answers = await fetch(look, { redirect: "manual", signal: AbortSignal.timeout(10_000) }).then((answer) => answer.status === 200 && answer.headers.get("x-groundroot-docs") === version, () => false);
    }
    if (!answers) throw new DeployError(`The docs were put online, but ${look} doesn't show this version yet. Open it in a few minutes. If it still doesn't, run this again.`);
    say(`The docs are online: ${url}`);
    return { url };
  } finally {
    rmSync(configFile, { force: true });
    rmSync(scratch, { recursive: true, force: true });
  }
}

async function main() {
  const args = process.argv.slice(2), root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const typed = value("--domain") ?? process.env.DOCS_DOMAIN;
  const domain = typed ? cleanHost(typed) : null;
  if (typed && !domain) throw new DeployError(`"${typed}" isn't an address we can use. Type it like docs.example.com.`);
  if (!args.includes("--deploy")) {
    const { out, count } = await buildDocs({ root, domain });
    console.log(`Made ${count} pages in ${out}.`);
    return;
  }
  await deployDocs({ root, environment: value("--env") ?? "", domain, run: runCommand, fetch: globalThis.fetch, sleep: (ms) => new Promise((done) => setTimeout(done, ms)), say: (line) => console.log(`\n>> ${line}`) });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch((error) => {
    console.error(`\n>> ${error instanceof DeployError ? error.message : error.stack}`);
    process.exitCode = 1;
  });
}
