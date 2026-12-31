import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DATA_KINDS, MENU_GROUPS, ONLY_IF, ROLES, checkManifest, checkRecipes, generateModuleList, generateRecipeList } from "./generate.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = { name: "team-news", title: "Team news", description: "What the team is running.", release: 1, roles: ["owner"], needs: [], enabledByDefault: true, order: 900 };

function temp(t) {
  const root = mkdtempSync(join(tmpdir(), "groundroot-module-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
function folderWith(t, name, more = {}) {
  const modules = join(temp(t), "modules");
  cpSync(join(repo, "src/modules/_template"), join(modules, name), { recursive: true });
  writeFileSync(join(modules, name, "module.json"), JSON.stringify({ ...manifest, name, ...more }));
  return modules;
}

test("following docs/write-a-module.md adds a page without touching anything else", { skip: !existsSync(join(repo, "node_modules")) && "needs npm ci", timeout: 60_000 }, async (t) => {
  const root = temp(t);
  for (const path of ["src", "sample", "scripts/generate.mjs", "package.json", "vite.config.ts", "tsconfig.json"]) cpSync(join(repo, path), join(root, path), { recursive: true });
  symlinkSync(join(repo, "node_modules"), join(root, "node_modules"), "junction");

  // Steps 1 and 2, with the module.json printed in the guide.
  cpSync(join(root, "src/modules/_template"), join(root, "src/modules/team-news"), { recursive: true });
  const shown = readFileSync(join(repo, "docs/write-a-module.md"), "utf8").match(/```json\n([\s\S]*?)```/)[1];
  writeFileSync(join(root, "src/modules/team-news/module.json"), shown);

  // Step 3: what `npm run dev` does.
  const run = (...args) => execFileSync(process.execPath, args, { cwd: root, stdio: "pipe" });
  run("scripts/generate.mjs");
  run("node_modules/vite/bin/vite.js", "build");
  assert.ok(readdirSync(join(root, "dist/web/assets")).some((file) => readFileSync(join(root, "dist/web/assets", file), "utf8").includes("Latest campaigns")), "the page is in the built screens");

  run("node_modules/vite/bin/vite.js", "build", "--config", "vite.config.ts", "--ssr", "../modules/index.gen.ts", "--outDir", join(root, "dist/list"));
  const built = readdirSync(join(root, "dist/list")).find((file) => file.endsWith(".js"));
  const { modules } = await import(pathToFileURL(join(root, "dist/list", built)).href);
  const added = modules.find((module) => module.manifest.name === "team-news");
  assert.equal(added.manifest.title, "Team news");
  assert.equal(typeof added.job.read, "function");
  assert.ok(added.output.safeParse({ campaigns: [] }).success);
  assert.match(added.recipe, /uses no AI/);
  assert.ok(!modules.some((module) => module.manifest.name === "my-module"), "the template itself isn't loaded");
  assert.match(readFileSync(join(root, "src/modules/manifests.gen.ts"), "utf8"), /from "\.\/team-news\/module\.json"/);
  assert.doesNotMatch(readFileSync(join(root, "src/modules/manifests.gen.ts"), "utf8"), /job\.ts|my-module/);
});

test("a missing file is named", (t) => {
  const modules = folderWith(t, "team-news");
  rmSync(join(modules, "team-news/recipe.md"));
  assert.throws(() => generateModuleList(modules), /src\/modules\/team-news is missing recipe\.md/);
});

test("a folder name that can't be an address is refused", (t) => {
  assert.throws(() => generateModuleList(folderWith(t, "Team News")), /use small letters/);
});

test("each mistake in module.json is explained", () => {
  assert.deepEqual(checkManifest(manifest, "team-news"), []);
  for (const menu of [{}, { group: "setup" }, { note: "Who does what" }, { group: "main", note: "x".repeat(30) }]) assert.deepEqual(checkManifest({ ...manifest, menu }, "team-news"), []);
  const wrong = [{ menu: "setup" }, { menu: null }, { menu: ["setup"] }, { menu: { place: 1 } }, { menu: { group: "bottom" } }, { menu: { note: " " } }, { menu: { note: "x".repeat(31) } }, { name: "other" }, { title: " " }, { description: undefined }, { release: 5 }, { roles: [] }, { roles: ["admin"] }, { needs: ["contacts"] }, { needs: undefined }, { showsWith: [] }, { showsWith: ["contacts"] }, { showsWith: "deals" }, { enabledByDefault: "yes" }, { order: "1" }];
  const page = { name: "events", title: "Events", section: "This month", description: "What is coming up." };
  for (const pages of [[], [page], [page, { ...page, name: "people", needs: [], reads: ["meetings"], min_role: "owner", only_if: "sells_by_usage" }]]) assert.deepEqual(checkManifest({ ...manifest, reads: ["deals"], pages }, "team-news"), []);
  for (const actions of [[], [{ title: "Add one" }], [{ title: "Add one", button: "Add", page: page.name, words: "new", min_role: "editor" }, { title: "Look", button: null }]]) assert.deepEqual(checkManifest({ ...manifest, pages: [page], actions }, "team-news"), []);
  wrong.push({ actions: "Add" }, { actions: [null] }, { actions: [{ title: " " }] }, { actions: [{ title: "Add", button: "" }] }, { actions: [{ title: "Add", page: "nowhere" }] }, { actions: [{ title: "Add", words: "" }] }, { actions: [{ title: "Add", min_role: "admin" }] }, { actions: [{ title: "Add", then: "stop" }] });
  wrong.push({ reads: ["contacts"] }, { pages: "events" }, { pages: [null] }, { pages: [page, page] }, ...[{ name: "My events" }, { name: undefined }, { title: "" }, { section: undefined }, { description: " " }, { needs: ["contacts"] }, { reads: "deals" }, { min_role: "boss" }, { only_if: "full_moon" }, { order: 1 }].map((change) => ({ pages: [{ ...page, ...change }] })));
  for (const change of wrong) assert.equal(checkManifest({ ...manifest, ...change }, "team-news").length, 1, JSON.stringify(change));
});

test("a mistake stops the command with plain words and no stack trace", (t) => {
  const root = temp(t);
  mkdirSync(join(root, "scripts"));
  cpSync(join(repo, "scripts/generate.mjs"), join(root, "scripts/generate.mjs"));
  mkdirSync(join(root, "src/modules/broken"), { recursive: true });
  for (const file of ["job.ts", "recipe.md", "output.ts", "Screen.tsx"]) writeFileSync(join(root, "src/modules/broken", file), "");
  writeFileSync(join(root, "src/modules/broken/module.json"), "{ nope");
  const { status, stderr } = spawnSync(process.execPath, [join(root, "scripts/generate.mjs")], { encoding: "utf8" });
  assert.equal(status, 1);
  assert.match(stderr, /src\/modules\/broken\/module\.json isn't valid JSON/);
  assert.doesNotMatch(stderr, /\n\s+at /);
});

test("a recipe is found by itself, and a wrong one stops the build and names the file", { skip: !existsSync(join(repo, "node_modules")) && "needs npm ci" }, (t) => {
  const root = temp(t), recipes = join(root, "src/recipes");
  cpSync(join(repo, "src"), join(root, "src"), { recursive: true });
  symlinkSync(join(repo, "node_modules"), join(root, "node_modules"), "junction");
  // The recipe printed in the guide.
  const shown = readFileSync(join(repo, "docs/write-a-recipe.md"), "utf8").match(/```text\n([\s\S]*?)```/)[1];
  const make = () => { writeFileSync(join(recipes, "index.gen.ts"), generateRecipeList(recipes)); checkRecipes(recipes); };
  writeFileSync(join(recipes, "event-invitation.md"), shown);
  make();
  assert.match(readFileSync(join(recipes, "index.gen.ts"), "utf8"), /"event-invitation": "---/);
  writeFileSync(join(recipes, "event-invitation.md"), shown.replace(/^group: .*$/m, "group: Misc"));
  assert.throws(make, (error) => /src\/recipes\/event-invitation\.md:\n- group: Use one of: Selling/.test(error.message) && !/\n\s+at /.test(error.message));
  writeFileSync(join(recipes, "Event.md"), shown);
  assert.throws(make, /use small letters/);
});

test("the lists here match the ones the app uses", () => {
  const listed = (file, name) => JSON.parse(readFileSync(join(repo, file), "utf8").match(new RegExp(`${name} = (\\[[^\\]]*\\])`))[1]);
  assert.deepEqual(DATA_KINDS, listed("src/core/module.ts", "DATA_KINDS"));
  assert.deepEqual(ONLY_IF, listed("src/core/module.ts", "ONLY_IF"));
  assert.deepEqual(MENU_GROUPS, listed("src/core/module.ts", "MENU_GROUPS"));
  assert.deepEqual(ROLES, listed("src/db/schema.ts", "ROLES"));
});
