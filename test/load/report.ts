// Turns measured times into the table that `npm run load` prints.
export type Line = {
  what: string; target: string; measured: string;
  /** Left out for a line that has no target in docs/plan.md. */
  pass?: boolean; note?: string;
};

/** The time that `share` of the loads stayed within, by the nearest-rank rule: for 95 in 100, the 95th of 100. */
export function within(times: readonly number[], share = 0.95): number {
  if (times.length === 0) throw new Error("Nothing was measured.");
  return [...times].sort((a, b) => a - b)[Math.ceil(times.length * share) - 1]!;
}

export const seconds = (ms: number): string => `${(ms / 1000).toFixed(2)} s`;

/** A miss is measured again before it is believed. Both times stay in the table. */
export function timed(what: string, tries: readonly (readonly number[])[], targetMs: number | null): Line {
  const last = tries.at(-1)!;
  const line: Line = {
    what, target: targetMs === null ? "none" : `under ${seconds(targetMs)}`, measured: seconds(within(last)),
    note: [`middle ${seconds(within(last, 0.5))}, slowest ${seconds(Math.max(...last))}, ${last.length} times`, ...tries.slice(0, -1).map((times) => `first try ${seconds(within(times))}`)].join("; "),
  };
  return targetMs === null ? line : { ...line, pass: within(last) < targetMs };
}

/** At least one request in 1,000 going wrong is a miss, and so is a run without requests. */
export const errorLine = (what: string, requests: number, wrong: number): Line => ({
  what, target: "under 1 error in 1,000", measured: `${wrong} in ${requests}`, pass: requests > 0 && wrong / requests < 0.001,
});

export function table(lines: readonly Line[]): string {
  const rows = [["What", "Target", "Measured", "Result", "More"], ...lines.map(({ what, target, measured, pass, note }) => [what, target, measured, pass === undefined ? "-" : pass ? "pass" : "MISS", note ?? ""])];
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((row) => row[i]!.length)));
  const text = rows.map((row) => `| ${row.map((cell, i) => cell.padEnd(widths[i]!)).join(" | ")} |`);
  return [text[0], `| ${widths.map((width) => "-".repeat(width)).join(" | ")} |`, ...text.slice(1)].join("\n");
}

export const missed = (lines: readonly Line[]): Line[] => lines.filter(({ pass }) => pass === false);
