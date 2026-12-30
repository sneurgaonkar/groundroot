// How each way of connecting is described before anyone picks it.
import type { ToolKind } from "../../connectors/index.ts";
import type { ToolShown } from "./output.ts";

type Way = Omit<ToolShown["routes"][number], "access">;

export const platformWay = (tool: string, platform: string): Way =>
  ({ route: "platform", title: `Sign in with ${tool}`, how: `You sign in to ${tool} as usual. A company called ${platform} handles the sign-in.`, needsKey: null });

export const fileWay: Way =
  { route: "csv", title: "Use a file", how: "You save your records as a file and upload it. The numbers change when you upload a newer one.", needsKey: null };

/** Each line of `help` is one step. The menu names are HubSpot's own. */
const KEYS: Partial<Record<ToolKind, NonNullable<Way["needsKey"]>>> = {
  hubspot: {
    label: "HubSpot service key",
    link: "https://developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/account-service-keys",
    help: [
      "In HubSpot, open Development. You need to be a super admin, or have the “Developer tools access” permission.",
      "Open Keys, then Service keys, and press Create service key. Name it Groundroot.",
      "Press Add new scope and tick exactly these three: crm.objects.companies.read, crm.objects.contacts.read and crm.objects.deals.read. Then press Update.",
      "Press Create and confirm. Open the key, press Show, then Copy, and paste it below.",
    ].join("\n"),
  },
};
export function keyWay(kind: ToolKind, tool: string): Way {
  const needsKey = KEYS[kind];
  if (!needsKey) throw new Error(`${kind} can be connected with a key, but ways.ts has no steps for it`);
  return { route: "direct", title: `Paste a key from ${tool}`, how: `You make a key in ${tool} that can only read, and paste it here. The data comes straight to Groundroot.`, needsKey };
}
