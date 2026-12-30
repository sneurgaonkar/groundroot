import { expect, test } from "vitest";
import { accessNote } from "../core/contract.ts";
import { accessFor, TOOLS } from "./index.ts";

test("every way to connect says what is read and who sees it", () => {
  for (const tool of Object.values(TOOLS)) {
    for (const route of tool.routes) {
      const note = accessNote.parse(accessFor(tool.kind, route));
      expect(note.reads.length, tool.kind).toBeGreaterThan(0);
      const names = note.passesThrough.map((company) => company.name);
      expect(names[0]).toBe("Cloudflare");
      expect(names).toHaveLength(route === "platform" ? 3 : route === "direct" ? 2 : 1);
      // The platform's sign-in always allows more than we use, and the owner has to know.
      if (route === "platform") expect(note.wider).toMatch(/Groundroot refuses/);
    }
  }
});
