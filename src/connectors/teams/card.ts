// The form of a Teams workflow's address, and of the one card that may go
// there. The list of what may leave checks both right before each note.
import { z } from "zod";

/**
 * Made by the Workflows app in Teams: a host for each company's environment, the workflow's ID, and a signature.
 * https://learn.microsoft.com/en-us/microsoftteams/platform/webhooks-and-connectors/how-to/add-incoming-webhook
 */
export const WORKFLOW = /^https:\/\/[a-z0-9]{20,60}\.[a-z0-9]{1,2}\.environment\.api\.powerplatform\.com\/powerautomate\/automations\/direct(?:\/cu\/\d{1,3})?\/workflows\/[0-9a-f]{32}\/triggers\/manual\/paths\/invoke$/;
const QUERY: Record<string, RegExp> = { "api-version": /^(?:1|\d{4}-\d{2}-\d{2})$/, sp: /^\/triggers\/manual\/run$/, sv: /^1\.0$/, sig: /^[\w-]{20,200}$/ };
/** These four, each once, and nothing else. Something more could change what the workflow does. */
export function isSigned({ searchParams }: URL): boolean {
  const names = [...searchParams.keys()];
  return names.length === Object.keys(QUERY).length && Object.entries(QUERY).every(([name, form]) => searchParams.getAll(name).length === 1 && form.test(searchParams.get(name)!));
}

export const MOST_TEXT = 3000;
export const MOST_LINES = 60;
const run = z.strictObject({ type: z.literal("TextRun"), text: z.string().min(1).max(MOST_TEXT), selectAction: z.strictObject({ type: z.literal("Action.OpenUrl"), url: z.string().regex(/^https:\/\/[^\s"<>]{1,2000}$/) }).optional() });
/** Text and links. A TextRun shows signs such as * and [ as they are, and can't mention anyone. */
export const teamsCard = z.strictObject({
  type: z.literal("message"),
  attachments: z.tuple([z.strictObject({
    contentType: z.literal("application/vnd.microsoft.card.adaptive"), contentUrl: z.null(),
    content: z.strictObject({
      $schema: z.literal("http://adaptivecards.io/schemas/adaptive-card.json"), type: z.literal("AdaptiveCard"), version: z.literal("1.2"),
      body: z.array(z.strictObject({ type: z.literal("RichTextBlock"), spacing: z.enum(["None", "Medium"]), inlines: z.array(run).min(1).max(2) })).min(1).max(MOST_LINES),
    }),
  })]),
});
export type TeamsCard = z.output<typeof teamsCard>;
