// The unit tests run where there is no unzip, so this checks with the system's
// own that a .zip put together the way an export is opens without a complaint.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { crc32, ZipWriter } from "../src/brain/zip-writer.ts";

const NO_UNZIP = spawnSync("unzip", ["-v"]).status !== 0 && "unzip isn't installed here";

test("the system's unzip opens a file made from parts, with names in other letters", { skip: NO_UNZIP }, () => {
  const folder = mkdtempSync(join(tmpdir(), "groundroot-zip-"));
  try {
    const zip = new ZipWriter();
    const parts = ["first part, ", "zweiter Teil é, ", "x".repeat(3_000_000)].map((part) => Buffer.from(part));
    const about = { path: "tables/deals.csv", crc: parts.reduce((crc, part) => crc32(part, crc), 0), size: parts.reduce((sum, part) => sum + part.length, 0) };
    const file = Buffer.concat([zip.head(about), ...parts, zip.add("brain/documents/größe.md", "# Größe\n"), zip.add("README.txt", ""), zip.end()]);
    const path = join(folder, "export.zip");
    writeFileSync(path, file);
    assert.match(execFileSync("unzip", ["-t", path], { encoding: "utf8" }), /No errors detected/);
    execFileSync("unzip", ["-q", path, "-d", folder]);
    assert.deepEqual(readFileSync(join(folder, "tables/deals.csv")), Buffer.concat(parts));
    assert.equal(readFileSync(join(folder, "README.txt"), "utf8"), "");
    assert.match(execFileSync("unzip", ["-l", path], { encoding: "utf8" }), /3 files/);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
