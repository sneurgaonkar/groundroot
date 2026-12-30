// A connector to copy: one tool, one pasted key, one kind of record. The tool
// here is made up. docs/write-a-connector.md explains each step.
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { reader } from "../reader.ts";
import { collect, expectShape, shortText } from "../records.ts";
import { send, throwIfBusy } from "../send.ts";
import { stateOf } from "../status.ts";
import { companyRecord, type AccessNote, type CompanyRecord, type Connector, type ConnectionSettings, type Page } from "../types.ts";

const API = "https://api.crm.example/v1";
/** Every path this connector may ask for. Reading only. */
const ALLOWED = ["/companies"] as const;

// What the tool sends, as far as we use it. Anything that doesn't fit is refused.
const answer = z.object({ items: z.array(z.unknown()), nextPage: z.string().nullable() });
const company = z.object({ id: z.string(), title: z.unknown(), website: z.unknown(), staff: z.number().nullish() });

export const ACCESS: AccessNote = {
  reads: ["Companies: name, website domain and number of employees"],
  wider: null,
  passesThrough: [{ name: "Cloudflare", sees: "Everything, because your Groundroot and its data run in your own Cloudflare account." }, { name: "Example CRM", sees: "The data is already there. It sees that Groundroot asks for it." }],
};

async function ask(settings: ConnectionSettings, path: (typeof ALLOWED)[number], query: Record<string, string>): Promise<z.output<typeof answer>> {
  if (!ALLOWED.includes(path)) throw new AppError("tool_action_refused");
  if (!settings.key) throw new AppError("tool_signed_out");
  const { status, body, waitSeconds } = await send(`${API}${path}?${new URLSearchParams(query)}`, { method: "GET", key: settings.key });
  throwIfBusy(status, waitSeconds);
  if (status === 401) throw new AppError("tool_signed_out");
  if (status === 403) throw new AppError("tool_no_permission");
  if (status !== 200) throw new AppError("tool_refused");
  return expectShape(answer, body);
}

/** One of their companies as ours. null if it isn't a company at all. */
function toCompany(item: unknown): object | null {
  const parsed = company.safeParse(item);
  if (!parsed.success) return null;
  const { id, title, website, staff } = parsed.data;
  return { externalId: id, name: shortText(title), domain: shortText(website), employees: staff ?? null, segment: null };
}

export function templateConnector(settings: ConnectionSettings): Connector {
  const check = () => ask(settings, "/companies", { limit: "1" });
  return {
    async connect() {
      await check();
      return { next: "ready" };
    },
    status: () => stateOf(async () => {
      await check();
      return { state: "connected" };
    }),
    read: reader({
      "companies.page": async ({ position }): Promise<Page<CompanyRecord>> => {
        const page = await ask(settings, "/companies", { limit: "100", ...(position ? { page: position } : {}) });
        return { ...collect(page.items, companyRecord, toCompany, (item) => company.safeParse(item).data?.id ?? null), next: page.nextPage };
      },
      count: async () => null,
    }),
    describeAccess: () => ACCESS,
    // If the tool can end the access, ask it to here. It must be safe to repeat.
    disconnect: async () => {},
  };
}
