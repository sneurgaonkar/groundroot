import { expect, test } from "vitest";
import { say } from "./company.ts";

test("two people in the made-up company hardly ever say the same eight words in a row", () => {
  const saidBy = new Map<string, number>();
  let shared = 0;
  for (let n = 0; n < 20_000; n++) {
    const words = say(n).toLowerCase().match(/[a-z0-9]+/g)!;
    for (let i = 0; i + 8 <= words.length; i++) {
      const run = words.slice(i, i + 8).join(" ");
      const first = saidBy.get(run);
      if (first === undefined) saidBy.set(run, n);
      else if (first !== n) shared++;
    }
  }
  expect(shared / saidBy.size).toBeLessThan(0.01);
});
