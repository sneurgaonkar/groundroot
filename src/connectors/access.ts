// What Groundroot reads, what the key would allow beyond that, and who the
// data passes through. The owner reads this before connecting anything.
import { TOOLS } from "./tools.ts";
import { isCalendar, isTickets, type AccessNote, type RouteName, type ToolKind } from "./types.ts";

type Direct = { company: string; reads: string[]; wider: string; sees?: string };
const DIRECT: Partial<Record<ToolKind, Direct>> = {
  hubspot: {
    company: "HubSpot",
    reads: [
      "Companies: name, website domain, number of employees, industry, owner and country",
      "Contacts: name, email, job title, company, owner, buying role, whether they unsubscribed from all email, created date, qualified date, source and campaign",
      "Deals: name, company, contacts, owner, pipeline, stage, amount, dates, source, why they were lost or won, and earlier values of stage, owner, amount and close date",
      "Only if an owner of Groundroot picks it: fields that your company made for companies and deals. Nothing else of them is kept",
      "Names of your pipelines, stages, forms and deal owners. An owner's email is kept only as a one-way fingerprint",
      "Only if an owner of Groundroot picks it: that an email, call, meeting, note or task took place, when, with whom, its title and how it ended",
      "Only if an owner turns it on for a kind: what was written in notes, meetings, calls and emails. Emails only if they belong to a deal. It is kept as long as call transcripts are",
    ],
    wider: "Only what you tick when you make the key. The box for emails shows the text of all of them, and Groundroot asks for that only if an owner turns it on, and only for emails that belong to a deal. The box for forms would also allow changes to them, which Groundroot never makes. To end the access for good, also delete the key in HubSpot.",
  },
  salesforce: {
    company: "Salesforce",
    reads: [
      "Accounts: name, website domain, number of employees, industry, owner and billing country",
      "Contacts and leads: name, email, title, company, owner, whether they opted out of email, created date, converted date and lead source. A lead that became a contact counts as one person",
      "Opportunities: name, account, contacts with their role, owner, stage, amount, dates, source, and earlier values of stage, amount, close date and, if your company tracks it, owner",
      "Only if an owner of Groundroot picks it: fields that your company made for accounts and opportunities. Nothing else of them is kept",
      "Names of your stages and users. A user's email is kept only as a one-way fingerprint",
      "Only if an owner of Groundroot picks it: that an email, call, meeting or task took place, when, with whom, its title and how it ended. Never what was written",
    ],
    wider: "What the user you made for Groundroot may see. Give that user only Read and View All Records, and then the app can change nothing, whoever has its key. To end the access for good, also delete the app in Salesforce.",
  },
  attio: {
    company: "Attio",
    reads: [
      "Companies: name, website domain, country, and your own attributes for the industry, number of employees, owner, region, contract start and renewal date",
      "People: name, email, job title, company, created date, whether Attio added them by itself, and your own attributes for owner, opt-out, source, qualified date and campaign",
      "Deals: name, company, people, owner, stage, value, created date, your own attributes for close date, source and why they were lost or won, and earlier values of stage, owner, value and close date",
      "Only if an owner of Groundroot picks it: fields that your company made for companies and deals. Nothing else of them is kept",
      "Names of your stages and members. A member's email is kept only as a one-way fingerprint",
      "Attio always sends all attributes of a record. Groundroot keeps the ones above and drops the rest at once",
      "Only if an owner of Groundroot picks it: that a call, meeting or task took place, when, with whom, a call's or meeting's title and how it ended. Never what was written",
    ],
    wider: "Only what you allow when you make the token. Groundroot refuses one that could change anything. With Records on Read, whoever has the token can see every record in Attio, other objects included. To end the access for good, also delete the token in Attio.",
  },
  pipedrive: {
    company: "Pipedrive",
    reads: [
      "Organizations: name, website, industry, number of employees, owner, country, and your own fields for segment, region, contract start and renewal date",
      "People: name, email, job title, organization, owner, whether they unsubscribed, created date, and your own fields for source, qualified date and campaign",
      "Deals: title, organization, people, owner, stage, value, dates, status, channel, why they were lost, your own fields for the source and why they were won, and earlier values of stage, status, owner, value and close date",
      "Only if an owner of Groundroot picks it: fields that your company made for organizations and deals. Nothing else of them is kept",
      "Names of your stages and users. A user's email is kept only as a one-way fingerprint",
      "Pipedrive sends more with each record, such as phone numbers and, for activities, notes. Groundroot drops the rest at once",
      "Only if an owner of Groundroot picks it: that a call, meeting or task took place, when, with whom and its title. Never what was written",
    ],
    wider: "Everything that the user of the token may see and change. Pipedrive has no token that only reads. Groundroot itself can only read: every other request is refused before it leaves. So use a user with few rights, made for Groundroot. To end the access for good, also remove that user in Pipedrive, or make a new token for it. Both stop every other tool that uses the old one.",
  },
  google_analytics: {
    company: "Google",
    reads: ["Visits and key actions per day and channel. Totals only, nothing about single visitors", "The names of your properties, so that you can pick one"],
    wider: "Whoever has the key can see every property that you let the service account into. As a Viewer it can change nothing. To end the access for good, also delete the key in Google Cloud.",
  },
  search_console: {
    company: "Google",
    reads: ["Clicks and views in Google search, per day, and per week for the pages and searches that count most", "Searches that hold an email address or a long number are never kept. Google itself holds back the rarest ones", "Whether Google has your pages in its index", "The list of your websites, so that you can pick one"],
    wider: "Whoever has the key can see every website that you let the service account into. As a Restricted user it can change nothing. To end the access for good, also delete the key in Google Cloud.",
  },
  google_calendar: {
    company: "Google",
    reads: [
      "Meetings with someone from outside, from the last 7 days to the next 14: the title, the start time and who is invited",
      "Guests are kept as one-way fingerprints, never as addresses. The title is kept only if we know the company",
      "Never read: descriptions, attachments, links and places. Left out: private, all-day, canceled and declined events, and meetings only among your team",
    ],
    wider: "Whoever has the key can see every calendar that is shared with the service account, descriptions included. It can change nothing. Each person can stop sharing in their own calendar settings at any time. To end the access for good, also delete the key in Google Cloud.",
  },
  outlook_calendar: {
    company: "Microsoft",
    reads: [
      "Meetings with someone from outside, from the last 7 days to the next 14: the title, the start time and who is invited",
      "Guests are kept as one-way fingerprints, never as addresses. The title is kept only if we know the company",
      "Microsoft sends the whole published calendar, descriptions and places included. Groundroot drops everything else while it reads, and keeps no copy. Left out: private, all-day and canceled events, and meetings only among your team",
    ],
    wider: "Whoever has the link can read that calendar in full, without signing in. It can change nothing. To end the access for good, also unpublish the calendar in Outlook.",
  },
  google_ads: {
    company: "Google",
    reads: [
      "Spend, clicks and conversions per day and campaign, and each campaign's status and budget. Totals only, nothing about single people",
      "The same for the 25 keywords, search terms and landing pages with the most spend. The others are one row a day. A search with an email or a long number in it, or an address with an email, is never kept by name",
      "The names of the ad accounts that let the service account in, so that you can pick one",
    ],
    wider: "Whoever has the key can see every ad account that you let the service account into. With the access level Read only it can change nothing, so pick that one: Google has no key that can only read. To end the access for good, also delete the key in Google Cloud.",
  },
  fireflies: {
    company: "Fireflies",
    reads: ["Calls: title, time, length, the guests' names and email addresses, and the transcript. Only calls with someone from outside your company are kept"],
    wider: "A key sees what its owner sees in Fireflies. The key of a team admin also sees the team's calls. An older kind of key can also change things there, so make one that may only read meetings if your account offers that. To end the access for good, also delete the key in Fireflies.",
  },
  fathom: {
    company: "Fathom",
    reads: ["Calls: title, time, length, the guests' names and email addresses, and the transcript. Only calls with someone from outside your company are kept"],
    wider: "A key sees the calls that its owner recorded, and the ones shared with them or their team. To end the access for good, also delete the key in Fathom.",
  },
  zoom: {
    company: "Zoom",
    reads: ["Meetings with a transcript: title, time, length, the names and email addresses of who was there, and the transcript. Only meetings with someone from outside your company are kept, and for meetings of only your team the transcript isn't asked for", "Never asked for: video, sound, chat, and what Zoom's AI wrote about a meeting"],
    wider: "The app sees the meetings of your whole Zoom account. With the three rights in the steps it can change nothing, whoever has its key. To end the access for good, also delete the app in Zoom.",
  },
  intercom: {
    company: "Intercom",
    reads: [
      "Conversations that customers began, and customers' tickets: the number, when it was opened and closed, whether it is open, whether it is urgent, and one topic. All that are open, and the closed ones that changed in the last year",
      "The topic is the type of a ticket or a topic that your team set up in Intercom. A tag counts only if it is a common word such as Billing",
      "The name and website of the company behind each one, to find it in your CRM. It isn't kept with the ticket",
      "Intercom always sends subjects, messages and names along. Groundroot drops them at once. They are never saved and never logged",
    ],
    wider: "Whatever you tick for the app. The right to read conversations shows all that was ever written in them to whoever has the token. Intercom has none that leaves out the text. To end the access for good, also delete the app in Intercom's Developer Hub.",
  },
  zendesk: {
    company: "Zendesk",
    reads: [
      "Tickets: the number, when it was opened and solved, its status, whether it is urgent, and one topic. All that are open, and the ones solved or closed in the last 120 days",
      "The topic is what your team picked in a drop-down named Topic, Category, Contact reason or the like. Without one, it is Zendesk's own type, such as Question. Tags are never used",
      "The name and email domains of the organization behind each ticket, to find it in your CRM. They aren't kept with the ticket",
      "Zendesk always sends subjects, descriptions and other fields along. Groundroot drops them at once. They are never saved and never logged",
    ],
    wider: "The right to read tickets shows all that was ever written in them to whoever has the secret. Zendesk has none that leaves out the text. With the three scopes in the steps it can change nothing. To end the access for good, also delete the OAuth client in Zendesk's Admin Center.",
  },
  granola: {
    company: "Granola",
    reads: ["Meetings: title, time, length, the names and email addresses of who was there, and the transcript. Only meetings with someone from outside your company are kept", "Granola sends its summary along with each note. It isn't kept"],
    wider: "A workspace key sees the notes in the spaces you pick, and can't change them. Private notes stay out. A personal key can do more: one for personal notes can add notes and delete them, so don't use that one here. To end the access for good, also delete the key in Granola.",
  },
  slack: {
    company: "Slack",
    reads: ["Nothing. It only posts its own notes, to the one channel you pick in Slack"],
    wider: "Whoever has the address can post to that one channel, and nothing else. To end that for good, also remove the webhook in your Slack app.",
    sees: "The notes. They never name a person.",
  },
  teams: {
    company: "Microsoft",
    reads: ["Nothing. It only posts its own notes, to the one channel you pick in the workflow"],
    wider: "Whoever has the address can start that one workflow, and nothing else. What the workflow does is set in Teams: whoever can edit it there can also send the notes somewhere else. To end it for good, also delete the workflow in Teams.",
    sees: "The notes. A deal is named only if you choose that for an automation.",
  },
  slack_channels: {
    company: "Slack",
    reads: [
      "Messages in the channels you pick, from the moment their notice is posted. Kept: single sentences that name one of your features or competitors, or a buyer's question, with the channel, the time and a link",
      "The author's email, to see whether they have an account here. Kept is only that account, or a one-way fingerprint",
      "Never read: direct messages, group messages, channels you didn't pick, replies in threads, files, and channels shared with another company. Left out: what guests and programs write",
      "It posts a fixed notice in each channel that is read, when you press the button",
      "If an automation sends a note to a channel or a person, it posts that note there. For a person, it looks up who in your Slack has the email of their account here, and whether they are a full member. Guests, people of other companies and channels shared with them never get one",
    ],
    wider: "Whoever has the token can read every channel that the app was invited to, post there, write to people in your Slack, and read your member list with its email addresses. It can't read direct messages. To end the access for good, also delete the app in Slack.",
    sees: "It has the messages already. It sees that Groundroot asks for them, and gets the notices and the notes.",
  },
  bigquery: {
    company: "Google",
    reads: [
      "The columns you match, in the tables on your list, each night. Contacts' emails are encrypted here, as with any CRM",
      "The names of the columns of a table you are about to allow",
      "Never read: any other table. Groundroot refuses it itself, before a request leaves. Nothing is ever written there",
    ],
    wider: "Whoever has the key can read every table that you give the service account a role on, so give it one only on the tables you want here. It can change nothing. Google may charge you for each question, and one that would go through more than 10 GB is refused. To end the access for good, also delete the key in Google Cloud.",
  },
  stripe: {
    company: "Stripe",
    reads: [
      "Subscriptions: what each brings each month, its status, when it started, renews and ended, and the names of its products",
      "Invoices of the last three years: the month, the amount without tax, and how much of it was paid",
      "The customer's email address, only to find the company it belongs to. It isn't kept. Kept is Stripe's own ID of the customer",
      "Stripe sends more with each record, such as addresses, phone numbers and the lines of an invoice. Groundroot drops the rest at once",
      "Never asked for: cards, bank accounts, payments and payouts",
    ],
    wider: "Only what you allow when you make the key. Groundroot refuses a key with full access. Whoever has the key can read every customer, subscription and invoice in Stripe, names and addresses included. To end the access for good, also delete the key in Stripe.",
  },
  posthog: {
    company: "PostHog",
    reads: [
      "For each person who signed up: when they signed up, when they first did each step you name, and when they first and last really used the product",
      "Their ID and email, to find their company and contact and to leave out your team. Kept are only one-way fingerprints",
      "The names of your events, so that you can pick, and how many people PostHog itself counts",
      "Only if you turn on daily totals: how often each event happened on each day, and how many different people did it. Just those two numbers, and never who",
      "Never read: what one person did beyond that, what else an event holds, session recordings, and charts you saved",
    ],
    wider: "Whoever has the key can ask PostHog anything about the project you allow, but can change nothing. To end the access for good, also delete the key in PostHog.",
  },
  openai: {
    company: "OpenAI",
    reads: ["The model's answers to the questions on your list, once a month, and the pages it cites", "The names of its models, so that you can pick one"],
    wider: "Whoever has the key can use OpenAI's models at your cost. Set a monthly limit in your account there. To end the access for good, also delete the key in your OpenAI account.",
    sees: "The questions on your list, word for word, and which model you picked. Nothing about your company or your data is sent with them. Groundroot asks it not to store them.",
  },
  anthropic: {
    company: "Anthropic",
    reads: ["The model's answers to the questions on your list, once a month, and the pages it cites", "The names of its models, so that you can pick one"],
    wider: "Whoever has the key can use Anthropic's models at your cost. Set a monthly limit in your account there. To end the access for good, also delete the key in the Claude Console.",
    sees: "The questions on your list, word for word, and which model you picked. Nothing about your company or your data is sent with them.",
  },
  perplexity: {
    company: "Perplexity",
    reads: ["The model's answers to the questions on your list, once a month, and the pages it cites", "The list of its models, only to see that the key works"],
    wider: "Whoever has the key can use Perplexity's models at your cost. Set a monthly limit in your account there. To end the access for good, also delete the key in your Perplexity account.",
    sees: "The questions on your list, word for word. Nothing about your company or your data is sent with them. Groundroot asks it not to store them.",
  },
};

/** A Google Sheet that stands in for the file. */
const SHEET: Direct = {
  company: "Google",
  reads: [
    "The one tab you name, in one spreadsheet, each night and when you press Sync now. All its cells arrive, and the columns you don't match are deleted right after",
    "What it read stays here, encrypted, until the next sync replaces it, so that you can see which rows were left out",
    "The name of that spreadsheet and of its tabs, so that you can pick one",
    "Never read: any other spreadsheet or tab. Nothing is ever written there",
  ],
  wider: "Whoever has the key can read every spreadsheet that is shared with the service account, all of its tabs included. Google can't limit it to one tab, so keep the rest in another spreadsheet. As a Viewer it can change nothing. To end the access at once, take the address off the sheet. To end it for good, also delete the key in Google Cloud.",
};

export function accessFor(kind: ToolKind, route: RouteName): AccessNote {
  const cloudflare = { name: "Cloudflare", sees: "Everything, because your Groundroot and its data run in your own Cloudflare account." };
  const direct = TOOLS[kind].sheet ? SHEET : DIRECT[kind];
  if (route === "csv" && isCalendar(kind)) return { reads: ["The file is read once and not kept. From it: meetings with someone from outside, from the last 7 days to the next 14, with title, start time and guests", "Guests are kept as one-way fingerprints, never as addresses. Private and all-day events, descriptions, attachments and links are left out"], wider: null, passesThrough: [cloudflare] };
  if (kind === "call_files") return { reads: ["The transcript files that people upload, with the names of who speaks. The original file is kept, encrypted, for as long as the transcript"], wider: null, passesThrough: [cloudflare] };
  if (kind === "other_product" && route === "csv") return { reads: ["The columns you match in the files you upload. The other columns are deleted after the import", "IDs and emails are kept as one-way fingerprints in the numbers. The file itself stays, encrypted, until a newer one replaces it"], wider: null, passesThrough: [cloudflare] };
  if (isTickets(kind) && route === "csv") return { reads: ["The columns you match in the files you upload: a ticket's number, dates, status, priority, topic and company. The other columns are deleted after the import", "Subjects and messages are emptied while the file is read, before anything is stored. Of a customer's email only the part behind the @ is used"], wider: null, passesThrough: [cloudflare] };
  if (route === "csv" || !direct) return { reads: ["The columns you match in the files you upload. The other columns are deleted after the import"], wider: null, passesThrough: [cloudflare] };
  return { reads: direct.reads, wider: direct.wider, passesThrough: [cloudflare, { name: direct.company, sees: direct.sees ?? "The data is already there. It sees that Groundroot asks for it." }] };
}
