// Every error a person can see: what happened, then what to do next. Add new
// ones here, so that the wording stays in one place and logs hold only codes.
type Message = { status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 429 | 500 | 503; what: string; next: string };

export const ERRORS = {
  internal: { status: 500, what: "Something went wrong on our side.", next: "Try again. If it keeps happening, give the reference code to the person who runs Groundroot for you." },
  not_found: { status: 404, what: "We couldn't find that. It may have been deleted, or the address may have a typo in it.", next: "Go back to Home and open it from there." },
  bad_input: { status: 400, what: "Some of what you entered can't be used.", next: "Check the marked fields and try again." },
  too_large: { status: 413, what: "That is more than we can take in at once, so nothing was saved.", next: "Choose a smaller file or shorten your text, then try again." },
  not_json: { status: 415, what: "What your browser sent didn't arrive the way it should, so nothing was saved.", next: "Reload the page and try again." },
  not_form: { status: 415, what: "What the program sent isn't a form, so nothing was done.", next: "Send the fields as application/x-www-form-urlencoded." },
  wrong_origin: { status: 403, what: "This came from another website and not from Groundroot, so nothing was done.", next: "Open Groundroot in a new tab and do it there." },
  signed_out: { status: 401, what: "You're signed out.", next: "Sign in and try again." },
  no_access: { status: 403, what: "Your role doesn't allow that.", next: "Ask an owner to do it, or to change your role." },
  no_rule: { status: 403, what: "Nobody can open this yet, because it doesn't say who may. That is a mistake in Groundroot, not in your account.", next: "Report it to the person who runs Groundroot for you." },
  two_step_needed: { status: 403, what: "Owners and editors need two-step sign-in, and yours isn't set up yet.", next: "Reload the page and follow the steps. Have your phone ready: you need an app on it that shows sign-in codes." },
  too_many_tries: { status: 429, what: "There were too many tries in a short time.", next: "Wait 15 minutes, then try again." },
  encryption_secret_missing: { status: 503, what: "Groundroot is missing its encryption password, or it is shorter than 32 characters.", next: "In Cloudflare, open Workers & Pages, choose your Groundroot, then Settings, Variables and Secrets. Add the secret ENCRYPTION_SECRET with the value it had before, or with at least 32 characters if this is a new install. Then reload this page." },
  decrypt_failed: { status: 500, what: "A saved key or backup can't be opened with the current encryption password.", next: "In Cloudflare, put back the ENCRYPTION_SECRET that you had when it was saved. If you don't have it any more, connect the tool again." },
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
