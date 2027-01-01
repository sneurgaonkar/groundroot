// The only way to log. It accepts a short list of fields and refuses the rest,
// so customer text, names, emails, prompts and keys can't reach the logs.
import { VERSION } from "./version.ts";

const CODE = /^[A-Za-z0-9_./:*-]{1,100}$/;
const checks = {
  code: (v: unknown) => typeof v === "string" && CODE.test(v),
  route: (v: unknown) => typeof v === "string" && CODE.test(v),
  method: (v: unknown) => typeof v === "string" && /^[A-Z]{3,7}$/.test(v),
  status: (v: unknown) => Number.isInteger(v),
  ms: (v: unknown) => Number.isFinite(v),
  count: (v: unknown) => Number.isFinite(v),
  trips: (v: unknown) => Number.isInteger(v),
  inRow: (v: unknown) => Number.isInteger(v),
  dbMs: (v: unknown) => Number.isFinite(v),
  id: (v: unknown) => typeof v === "string" && CODE.test(v),
  ref: (v: unknown) => typeof v === "string" && CODE.test(v),
};
export type LogFields = {
  /** The route's pattern, such as /api/people/:id. Never the address as typed. */
  route?: string; method?: string; status?: number; ms?: number; count?: number;
  /** Trips to the databases, how many of them waited for the one before, and the time with any on its way. */
  trips?: number; inRow?: number; dbMs?: number;
  /** An id made by this app. */
  id?: string; ref?: string;
};

export function log(level: "info" | "warn" | "error", code: string, fields: LogFields = {}): void {
  const line: Record<string, unknown> = { level, version: VERSION };
  let refused = false;
  for (const [name, value] of Object.entries({ code, ...fields })) {
    if (value === undefined) continue;
    const check = Object.hasOwn(checks, name) ? checks[name as keyof typeof checks] : undefined;
    if (check?.(value)) line[name] = value;
    else refused = true;
  }
  // Say that something was refused, never what.
  if (refused) line.refused = true;
  console[level](JSON.stringify(line));
}
