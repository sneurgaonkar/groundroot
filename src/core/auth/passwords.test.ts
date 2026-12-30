import { expect, test } from "vitest";
import { user } from "../../db/schema.ts";
import { isEasyPassword } from "./passwords.ts";
import { Browser, db, join, PASSWORD, SETUP, setUp, tokenIn } from "./test-client.ts";

const ABOUT = ["Maya Example", "maya@quillmere.example", "Quillmere Shifts"];

test("what a guesser tries first is refused, however it is dressed up", () => {
  for (const easy of [
    "password1234", "P@ssw0rd2026!", "passwordpassword", "Welcome12345", "letmein12345", "iloveyou2025", "admin1234567", "Summer2026!!!", "changeme1234",
    "123456789012", "qwertyuiop12", "1qaz2wsx3edc", "asdfghjkl123", "abcdefghijkl", "aaaaaaaaaaaa", "abcabcabcabc", "121212121212", "210987654321",
    "groundroot2026", "Quillmere2026", "maya.example1", "Quillmere-Shifts-1", "MayaQuillmere!",
  ]) expect(isEasyPassword(easy, ABOUT), easy).toBe(true);
});

test("a fair password passes, also with a known word in it, and other alphabets work", () => {
  for (const fair of ["tangerine bicycle parade", "velvet harbor lantern", PASSWORD, "made-up-password-2", "correct horse battery", "summer river tax 9", "x7Kq-93hd-Lw2p", "493857201936", "лиловый трамвай едет", "quillmere has two goats"])
    expect(isEasyPassword(fair, ABOUT), fair).toBe(false);
  // The same words are only easy where they lead to someone.
  expect(isEasyPassword("Quillmere2026", [])).toBe(false);
});

test("it holds wherever a password is chosen, with the names that belong there", async () => {
  const stranger = new Browser();
  expect((await stranger.call("setup", { ...SETUP, password: "quillmere2026" })).body.error.fields).toEqual({ password: expect.stringContaining("guesser") });
  expect(await db.select().from(user)).toHaveLength(0);
  const owner = await setUp();
  expect((await owner.call("changePassword", { current: PASSWORD, next: "maya-example-1" })).body.error.fields).toEqual({ next: expect.stringContaining("guesser") });

  const invite = tokenIn((await owner.call("invite", { email: "kim@quillmere.example", role: "reader" })).body.url);
  expect((await stranger.call("acceptLink", { token: invite, name: "Kim Vantrell", password: "vantrell2026" })).body.error.fields).toEqual({ password: expect.any(String) });
  // The link isn't used up by it.
  expect((await stranger.call("acceptLink", { token: invite, name: "Kim Vantrell", password: PASSWORD })).status).toBe(200);
  const { id } = await join(owner, "editor");
  const reset = tokenIn((await owner.call("resetLink", {}, { id })).body.url);
  expect((await stranger.call("acceptLink", { token: reset, password: "editor2-2026" })).body.error.fields).toEqual({ password: expect.any(String) });
});
