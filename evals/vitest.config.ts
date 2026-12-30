import { mkdir, readFile, writeFile } from "node:fs/promises";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

/** How many seconds to wait for each answer file. 0 writes the questions and stops. */
const waitSeconds = Number(process.env.EVALS_WAIT ?? 0);
const folder = new URL("./", import.meta.url);
/** The questions, or one other area such as "review". */
const recordingOf = (area: string | null) => {
  if (area !== null && !/^[a-z]{1,20}$/.test(area)) throw new Error("a bad area");
  return new URL(area ? `recorded-${area}.json` : "recorded.json", folder);
};
const REQUESTS = new URL("live/requests/", folder), ANSWERS = new URL("live/answers/", folder);

const readJson = async (file: URL): Promise<unknown> => {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    // Someone may be writing it right now. The next look reads all of it.
    if (error instanceof SyntaxError && file.href.startsWith(ANSWERS.href)) return null;
    throw error;
  }
};

/** Worker code can't touch files, so this small helper does, outside of it. */
const files = (mode: "live" | "recorded") => async (request: Request): Promise<Response> => {
  const path = new URL(request.url).pathname;
  const body = (await request.json()) as { hash: string; question: string; model: string; body: unknown; text: string; done: boolean; recording: object | null; area: string | null };
  if (path === "/start") {
    if (mode === "live") await Promise.all([REQUESTS, ANSWERS].map((place) => mkdir(place, { recursive: true })));
    return Response.json({ mode, recording: mode === "recorded" && !process.env.EVALS_BY_HAND ? await readJson(recordingOf(body.area)) : null });
  }
  if (path === "/ask") {
    if (!/^[0-9a-f]{24}$/.test(body.hash)) return new Response("a bad hash", { status: 400 });
    const answer = new URL(`${body.hash}.json`, ANSWERS);
    await writeFile(new URL(`${body.hash}.json`, REQUESTS), JSON.stringify({ id: body.hash, question: body.question, model: body.model, request: body.body }, null, 2));
    for (const end = Date.now() + waitSeconds * 1000; ; await new Promise((resolve) => setTimeout(resolve, 500))) {
      const found = await readJson(answer);
      if (found || Date.now() >= end) return Response.json(found);
    }
  }
  if (path === "/report") {
    process.stdout.write(`\n${body.text}\n\n`);
    if (body.recording) await writeFile(recordingOf(body.area), `${JSON.stringify({ recordedOn: new Date().toISOString().slice(0, 10), ...body.recording }, null, 1)}\n`);
    if (!body.done) process.exitCode = 2;
    return Response.json({});
  }
  return new Response("no such path", { status: 404 });
};

export default defineConfig(({ mode }) => ({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: "./wrangler.jsonc" },
      remoteBindings: false,
      miniflare: {
        serviceBindings: { EVALS: files(mode === "live" ? "live" : "recorded") as never },
        bindings: {
          SETUP_CODE: "test-setup-code",
          ENCRYPTION_SECRET: "test-only-secret-that-is-long-enough-000",
          TEST_MIGRATIONS: await readD1Migrations("migrations"),
          TEST_MIGRATIONS_SEARCH: await readD1Migrations("migrations-search"),
        },
      },
    })),
  ],
  test: { include: ["evals/**/*.eval.ts"], setupFiles: ["./test/setup.ts"] },
}));
