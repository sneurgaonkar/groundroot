// Asks Salesforce questions, and turns every refusal into one of our own
// errors. The one thing it posts is the request for a token, which Salesforce
// gives to an app that acts as one user, the integration user.
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { expectShape } from "../records.ts";
import { send, throwIfBusy, type Answer } from "../send.ts";
import { TryAgain, type ConnectionSettings } from "../types.ts";
import { MAIN_OBJECTS, NEEDED, noField, noObject, type MainObject } from "./fields.ts";
import { readSalesforceKey } from "./key.ts";

/** Salesforce keeps each version for at least three years. */
const VERSION = "v68.0";

const row = z.record(z.string(), z.unknown());
export type Row = z.output<typeof row>;
const found = z.object({ totalSize: z.number().int().nonnegative(), done: z.boolean(), records: z.array(row) });
export type Found = z.output<typeof found>;

/** The user may not read this kind of record or one of the fields asked for, or this Salesforce doesn't have it. */
export class NotVisible extends Error {
  constructor() {
    super("not_visible");
    this.name = "NotVisible";
  }
}

export type SalesforceApi = {
  /** `deleted`: also what is in the recycle bin. That is where a merge leaves the records it used up. */
  ask(question: string, deleted?: boolean): Promise<Found>;
  /** The fields that the user may see. null if they may not read this kind of record at all. */
  fields(object: MainObject): Promise<Set<string> | null>;
  /** The same with what people call each one and what it holds. */
  about(object: MainObject): Promise<Described[] | null>;
};

const tokenAnswer = z.object({ access_token: z.string().min(1).max(5000), instance_url: z.string().max(300) });
const tokenRefusal = z.object({ error: z.string(), error_description: z.string().optional() });

/** A token for the user that the app acts as. */
async function getToken({ host, id, secret }: ReturnType<typeof readSalesforceKey>): Promise<string> {
  const { status, body, waitSeconds } = await send("salesforce", `https://${host}/services/oauth2/token`, { method: "POST", form: { grant_type: "client_credentials", client_id: id, client_secret: secret } });
  if (status === 200) {
    const { access_token, instance_url } = expectShape(tokenAnswer, body);
    // The token would go to whoever is named there. So only the address that the owner gave counts.
    if (instance_url !== `https://${host}`) throw new AppError("salesforce_other_address");
    return access_token;
  }
  throwIfBusy(status, waitSeconds);
  // A company that changed its name has a new address, and the old one only points there.
  if ((status >= 300 && status < 400) || status === 404) throw new AppError("salesforce_other_address");
  const refusal = tokenRefusal.safeParse(body);
  const { error = "", error_description: said = "" } = refusal.success ? refusal.data : {};
  if (/rate exceeded|too many/i.test(said)) throw new TryAgain("tool_slow_down", waitSeconds);
  if (error === "invalid_client_id" || error === "invalid_client") throw new AppError("salesforce_key_wrong");
  if (error === "invalid_grant" && /\bip\b|login hours/i.test(said)) throw new AppError("salesforce_login_blocked");
  if (/^(?:invalid_grant|unsupported_grant_type|invalid_request|invalid_scope|inactive_\w+|unauthorized_client|invalid_app_access)$/.test(error)) throw new AppError("salesforce_app_setup");
  throw new AppError("tool_refused");
}

const refusals = z.array(z.object({ errorCode: z.string(), message: z.string().optional() })).min(1);
function refuse({ status, body, waitSeconds }: Answer): never {
  const parsed = refusals.safeParse(body);
  const { errorCode: code, message = "" } = parsed.success ? parsed.data[0]! : { errorCode: "" };
  if (code === "REQUEST_LIMIT_EXCEEDED") {
    // The same code for too many at this moment and for too many today.
    if (/concurrent/i.test(message)) throw new TryAgain("tool_slow_down", waitSeconds);
    throw new AppError("tool_daily_limit");
  }
  if (code === "QUERY_TIMEOUT" || code === "SERVER_UNAVAILABLE" || code === "UNABLE_TO_LOCK_ROW") throw new TryAgain("tool_unavailable", waitSeconds);
  throwIfBusy(status, waitSeconds);
  if (code === "API_DISABLED_FOR_ORG" || code === "API_CURRENTLY_DISABLED") throw new AppError("salesforce_api_off");
  if (/^(?:INVALID_TYPE|INVALID_FIELD|NOT_FOUND|INSUFFICIENT_ACCESS\w*)$/.test(code) || status === 404) throw new NotVisible();
  if (status >= 300 && status < 400) throw new AppError("salesforce_other_address");
  if (status === 401) throw new AppError("salesforce_app_setup");
  if (status === 403) throw new AppError("tool_no_permission");
  throw new AppError("tool_refused");
}

export type Described = { name: string; label?: string | null; type?: string | null };
const described = z.object({ queryable: z.boolean(), fields: z.array(z.object({ name: z.string(), label: z.string().nullish(), type: z.string().nullish() })) });

export function salesforceApi({ key }: ConnectionSettings): SalesforceApi {
  let token: Promise<string> | null = null;
  const current = (): Promise<string> => {
    const mine = (token ??= getToken(readSalesforceKey(key)));
    // One that failed isn't kept.
    mine.catch(() => { if (token === mine) token = null; });
    return mine;
  };
  const get = async (path: string): Promise<unknown> => {
    const { host } = readSalesforceKey(key);
    for (let again = false; ; again = true) {
      const mine = current();
      const answer = await send("salesforce", `https://${host}/services/data/${VERSION}${path}`, { method: "GET", key: await mine });
      if (answer.status === 200) return answer.body;
      if (answer.status !== 401 || again) return refuse(answer);
      // An admin sets how long a token lasts, and it can be a few minutes.
      if (token === mine) token = null;
    }
  };
  async function about(object: MainObject): Promise<Described[] | null> {
    try {
      const { queryable, fields } = expectShape(described, await get(`/sobjects/${object}/describe`));
      return queryable ? fields : null;
    } catch (error) {
      if (error instanceof NotVisible) return null;
      throw error;
    }
  }
  return {
    ask: async (question, deleted = false) => expectShape(found, await get(`/${deleted ? "queryAll" : "query"}?${new URLSearchParams({ q: question })}`)),
    fields: async (object) => { const all = await about(object); return all && new Set(all.map(({ name }) => name)); },
    about,
  };
}

/** Throws if the user can't see all of this, and says what exactly. */
export async function checkObject(api: SalesforceApi, object: MainObject): Promise<Set<string>> {
  const seen = await api.fields(object);
  if (!seen) throw new AppError(noObject(object));
  for (const field of Object.keys(NEEDED[object].fields)) if (!seen.has(field)) throw new AppError(noField(object, field));
  return seen;
}
export const checkAll = async (api: SalesforceApi): Promise<void> => {
  for (const object of MAIN_OBJECTS) await checkObject(api, object);
};
