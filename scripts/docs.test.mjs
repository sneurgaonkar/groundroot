import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildDocs, deployDocs, documentOf, pagesOf, slugOf } from "./docs.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** A folder of our own, so that this never empties the dist of someone at work. */
function copy(t) {
  const root = mkdtempSync(join(tmpdir(), "groundroot-docs-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const name of ["docs", "src", "scripts", "node_modules", "package.json", "wrangler.jsonc"]) symlinkSync(join(repo, name), join(root, name));
  return root;
}

test("every page is made, and every link and heading link in it leads somewhere", async (t) => {
  const { out, count } = await buildDocs({ root: copy(t), domain: "docs.example.com" });
  const files = readdirSync(out, { recursive: true }).filter((file) => file.endsWith(".html"));
  assert.equal(files.length, count + 1, "and one for an address that isn't there");
  const pages = new Map(files.map((file) => [`/${file.replaceAll("\\", "/").replace(/(^index)?\.html$/, "")}`, readFileSync(join(out, file), "utf8")]));
  const marks = new Map([...pages].map(([path, html]) => [path, new Set([...html.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id))]));
  for (const [path, html] of pages) {
    assert.match(html, /<h1 /.test(html) ? /<h1 id=/ : /<h1>Page not found/);
    assert.doesNotMatch(html, /<script|style="| on\w+="/, `${path} has nothing that runs`);
    for (const [, href] of html.matchAll(/ href="([^"]+)"/g)) {
      if (href.startsWith("https://") || ["/docs.css", "/icon.svg"].includes(href)) continue;
      const [to, mark] = href.split("#");
      assert.ok(pages.has(to || path), `${path} links to ${href}`);
      if (mark) assert.ok(marks.get(to || path).has(mark), `${path} links to ${href}`);
    }
  }
  const guide = readdirSync(join(repo, "docs/guide")).filter((file) => file !== "README.md").map((file) => `/${file.slice(0, -3)}`);
  for (const path of guide) assert.ok(pages.has(path), path);
  const listed = [...readFileSync(join(out, "sitemap.xml"), "utf8").matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, address]) => new URL(address));
  assert.ok(listed.every(({ origin }) => origin === "https://docs.example.com"));
  assert.ok(listed.some(({ pathname }) => pathname === "/get-started"));
});

test("text is written as text, and links stay on the website where they can", async () => {
  const { runnerImport } = await import("vite");
  const { parseMarkdown } = (await runnerImport(join(repo, "src/web/markdown.ts"), { configFile: false, logLevel: "error" })).module;
  const text = "# A <b>title</b> & more\n\nSee [install](../install.md#before), [the plan](../plan.md), [bad](javascript:alert) and `<i>`.\n\n## Twice\n\n## Twice\n";
  const pages = await pagesOf({ guide: [{ name: "one" }], parseMarkdown, read: () => text });
  const page = pages.find(({ path }) => path === "/one");
  const html = documentOf(page, pages, { version: "1.0.0", domain: null });
  assert.doesNotMatch(html, /<b>|<i>|javascript:[^<]*"/);
  assert.match(html, /A &lt;b&gt;title&lt;\/b&gt; &amp; more/);
  assert.match(html, /href="\/install#before"/);
  assert.match(html, /href="https:\/\/github\.com\/sneurgaonkar\/groundroot\/blob\/main\/docs\/plan\.md"/);
  assert.match(html, /id="twice".*\n.*id="twice-1"/);
  assert.doesNotMatch(html, /alpha<\/span>/);
  assert.equal(slugOf("I lost my phone!"), "i-lost-my-phone");
});

const FREE = "https://groundroot-docs.team.workers.dev";
function world(t, { taken = false, answer = () => new Response("", { headers: { "x-groundroot-docs": "0.1.0" } }), code = 0, output = "" } = {}) {
  const root = mkdtempSync(join(tmpdir(), "groundroot-docs-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "dist"));
  writeFileSync(join(root, "wrangler.jsonc"), '{ "name": "groundroot", "compatibility_date": "2026-12-17" }');
  const state = { config: null, built: [], said: [] };
  const none = async () => { throw Object.assign(new Error("no"), { code: "ENOTFOUND" }); };
  const start = (options = {}) => deployDocs({
    root, sleep: async () => {}, say: (line) => state.said.push(line),
    resolver: { resolve4: taken ? async () => ["192.0.2.1"] : none, resolve6: none, resolveCname: none },
    fetch: async (address) => (new URL(address).origin === FREE ? answer() : new Response("A shop")),
    build: async ({ domain }) => { state.built.push(domain); return { version: "0.1.0", count: 3 }; },
    run: async (_command, args, { env }) => {
      state.config = JSON.parse(readFileSync(args[args.indexOf("--config") + 1], "utf8"));
      if (code === 0) writeFileSync(env.WRANGLER_OUTPUT_FILE_PATH, `${JSON.stringify({ type: "deploy", targets: [FREE, ...(state.config.routes ?? []).map(({ pattern }) => `${pattern} (custom domain)`)] })}\n`);
      return { code, output, stdout: "" };
    },
    ...options,
  });
  return { root, state, start };
}

test("the docs go online as files only, with no code and nothing of the app", async (t) => {
  const { root, state, start } = world(t);
  assert.deepEqual(await start({ environment: "staging" }), { url: FREE });
  assert.equal(state.config.name, "groundroot-docs-staging");
  assert.deepEqual(Object.keys(state.config).sort(), ["assets", "compatibility_date", "name", "preview_urls", "send_metrics", "workers_dev"]);
  assert.ok(!existsSync(join(root, "wrangler.docs.jsonc")));
  assert.deepEqual(await start({ domain: "docs.example.com" }), { url: "https://docs.example.com" });
  assert.deepEqual(state.config.routes, [{ pattern: "docs.example.com", custom_domain: true }]);
});

test("the docs never take an address that is in use, unless a person said so", async (t) => {
  const { state, start } = world(t, { taken: true });
  await assert.rejects(start({ domain: "docs.example.com" }), /already leads to something else/);
  assert.equal(state.config, null);
  await start({ domain: "docs.example.com", mayReplace: true });
  assert.equal(state.config.routes[0].pattern, "docs.example.com");
});

test("a docs deploy that fails, or doesn't show, says so", async (t) => {
  await assert.rejects(world(t, { code: 1, output: "Authentication error [code: 10000]" }).start(), /The app isn't affected[\s\S]*isn't allowed/);
  await assert.rejects(world(t, { answer: () => new Response("", { headers: { "x-groundroot-docs": "0.0.9" } }) }).start(), /doesn't show this version yet/);
});
