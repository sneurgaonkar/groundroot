// Every error a person can see: what happened, then what to do next. Add new
// ones here, so that the wording stays in one place and logs hold only codes.
type Message = { status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 429 | 500 | 503; what: string; next: string };

export const ERRORS = {
  internal: { status: 500, what: "Something went wrong on our side.", next: "Try again. If it keeps happening, give the reference code to the person who runs Groundroot for you." },
  not_found: { status: 404, what: "We couldn't find that.", next: "Check the address, or go back to Home." },
  bad_input: { status: 400, what: "Some of what you entered can't be used.", next: "Check the marked fields and try again." },
  too_large: { status: 413, what: "That is too large to accept.", next: "Send a smaller file or less text." },
  not_json: { status: 415, what: "The request wasn't in a form we accept.", next: "Reload the page and try again." },
  wrong_origin: { status: 403, what: "That request came from another website, so we refused it.", next: "Open Groundroot directly and try again." },
  signed_out: { status: 401, what: "You're signed out.", next: "Sign in and try again." },
  no_access: { status: 403, what: "Your role doesn't allow that.", next: "Ask an owner to do it, or to change your role." },
  no_rule: { status: 403, what: "Nobody is allowed to open this yet.", next: "Report it: this page is missing its access rule." },
  two_step_needed: { status: 403, what: "Owners and editors need two-step sign-in, and yours isn't set up yet.", next: "Reload the page. Groundroot then takes you through it. It needs an authenticator app on your phone." },
  too_many_tries: { status: 429, what: "There were too many tries.", next: "Wait 15 minutes and try again." },
  encryption_secret_missing: { status: 503, what: "Groundroot is missing its encryption password, or it is shorter than 32 characters.", next: "In Cloudflare, open this Worker's Settings, add a secret named ENCRYPTION_SECRET with at least 32 characters, then reload." },
  decrypt_failed: { status: 500, what: "A saved key or backup can't be opened with the current encryption password.", next: "Put back the ENCRYPTION_SECRET that was in use when it was saved, or connect the tool again." },
} as const satisfies Record<string, Message>;

/** Areas add their own codes by extending this table in their own file. */
const registry = new Map<string, Message>(Object.entries(ERRORS));
export function defineErrors<T extends Record<string, Message>>(messages: T): T {
  for (const [code, message] of Object.entries(messages)) {
    if (registry.has(code) && registry.get(code) !== message) throw new Error(`Error code used twice: ${code}`);
    registry.set(code, message);
  }
  return messages;
}

export class AppError extends Error {
  readonly status: Message["status"];
  readonly what: string;
  readonly next: string;
  constructor(readonly code: string, readonly fields?: Record<string, string>) {
    super(code);
    this.name = "AppError";
    const message = registry.get(code) ?? ERRORS.internal;
    this.status = message.status;
    this.what = message.what;
    this.next = message.next;
  }
}
