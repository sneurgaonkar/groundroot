// What an owner pastes for PostHog: a personal key, and the address of the
// project. Only PostHog's own two clouds are allowed. A copy that a company
// runs itself has an address of its own, and the list of addresses is fixed.
// https://posthog.com/docs/api and https://posthog.com/docs/api/personal-api-keys
import { z } from "zod";
import { AppError } from "../../core/errors.ts";

const saved = z.strictObject({ key: z.string().regex(/^phx_[A-Za-z0-9_-]{20,250}$/), region: z.enum(["us", "eu"]), project: z.string().regex(/^\d{1,12}$/) });
export type PosthogKey = z.output<typeof saved>;

/** The three belong together: a key for one cloud means nothing at the other. */
export function tidyPosthogKey(pasted: string, address = ""): string {
  const key = pasted.trim();
  // The key that a website sends events with can't read anything.
  if (!saved.shape.key.safeParse(key).success) throw new AppError("posthog_key_form");
  const url = URL.canParse(address.trim()) ? new URL(address.trim()) : null;
  const region = url && url.protocol === "https:" && !url.port && !url.username ? /^(?:(us|eu)|app)\.posthog\.com$/.exec(url.hostname) : null;
  if (!region) throw new AppError("posthog_address");
  const project = /^\/project\/(\d{1,12})(?:\/|$)/.exec(url!.pathname)?.[1];
  if (!project) throw new AppError("posthog_no_project");
  // app.posthog.com is the old name of the cloud in the US.
  return JSON.stringify({ key, region: region[1] ?? "us", project });
}

export function readPosthogKey(key: string | undefined): PosthogKey {
  let parsed: unknown;
  try {
    parsed = JSON.parse(key ?? "");
  } catch {
    throw new AppError("tool_signed_out");
  }
  const checked = saved.safeParse(parsed);
  if (!checked.success) throw new AppError("tool_signed_out");
  return checked.data;
}
/** What tells two projects apart. */
export const projectOf = (key: string | undefined): string => { const { region, project } = readPosthogKey(key); return `${region}:${project}`; };
