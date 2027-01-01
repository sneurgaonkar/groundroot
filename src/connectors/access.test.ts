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
      // The tool itself, and no company in between.
      expect(names).toHaveLength(route === "direct" ? 2 : 1);
      // A key keeps working at the tool after a disconnect here, and the owner has to know.
      if (route === "direct") expect(note.wider).toMatch(/To end .* for good, also (delete|remove|unpublish) /);
    }
  }
});
