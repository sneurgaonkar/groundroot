// What is left of a review after the people and calls behind it are deleted.
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { STORIES } from "../../sample/answer-key.ts";
import { decryptText } from "../core/crypto.ts";
import { API } from "../core/contract.ts";
import { people, quotes, utterances } from "../db/schema.ts";
import { request } from "../ops/test-helpers.ts";
import { yourDataRoutes } from "../your-data/routes.ts";
import { whereIs } from "../your-data/test-kit.ts";
import { loadReview } from "./store.ts";
import { addSample, db, makeWeek, NOW, settings } from "./test-kit.ts";
import { viewReview } from "./view.ts";

const { week } = STORIES.pushedToApril;
async function start() {
  await addSample();
  const made = await makeWeek(week);
  const read = async () => (await viewReview(db, await settings(), "owner", (await loadReview(db, made.id))!, NOW))!;
  const said = (view: Awaited<ReturnType<typeof read>>) => view.findings.flatMap((finding) => finding.reasons.filter((reason) => reason.grade === "said"));
  return { made, read, said, ids: made.findings.flatMap((finding) => finding.reasons.filter((reason) => reason.grade === "said").flatMap((reason) => reason.evidence)) };
}

test("forgetting someone takes their words out of a review, and the numbers stay", async () => {
  const { read, said, ids } = await start();
  const before = await read();
  expect(said(before)[0]!.quotes).toHaveLength(2);
  const [speaker] = await db.select({ id: people.id, name: people.name, sealed: people.emailEncrypted, text: quotes.text }).from(quotes).innerJoin(utterances, eq(utterances.id, quotes.utteranceId)).innerJoin(people, eq(people.id, utterances.speakerRef)).where(eq(quotes.id, ids[0]!));
  const email = await decryptText(env.ENCRYPTION_SECRET, `person:${speaker!.id}`, speaker!.sealed!);
  const response = await request("POST", API.forgetPerson.path, "owner", { body: JSON.stringify({ email, name: "", picked: [], confirm: "forget" }), headers: { "content-type": "application/json" } }, env, yourDataRoutes);
  expect(response.status).toBe(200);

  expect(await whereIs([speaker!.name!, email, speaker!.text, ids[0]!])).toEqual([]);
  const after = await read();
  // Two companies are needed for "customers said it". With one gone, the reason goes.
  expect(said(after)).toEqual([]);
  expect(after.findings.map(({ number, splits }) => [number, splits])).toEqual(before.findings.map(({ number, splits }) => [number, splits]));
});
