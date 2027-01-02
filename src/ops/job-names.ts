// The work that runs by itself, in words: what it is called and what it does.
// Alerts, the Runs page and the morning message all read this list.
type Words = { title: string; /** One sentence, for someone who asks what was read and changed. */ does: string };

const ACTIVITY = { title: "Sync of activity in your CRM", does: "Copies when your team wrote, called or met, for the kinds you picked, and contacts who are new since the night. It reads your CRM and changes only Groundroot." };
export const JOBS: Record<string, Words> = {
  tidy_up: { title: "Nightly tidy-up", does: "Deletes what has run out: old sessions, links, meeting briefs and chats." },
  expire_transcripts: { title: "Deleting old transcripts", does: "Deletes the words of calls that are older than you chose to keep them. Approved quotes stay." },
  expire_crm_texts: { title: "Deleting old text from your CRM", does: "Deletes what was written in notes, meetings, calls and emails that are older than you chose to keep transcripts, and what you turned off." },
  sync_sources: { title: "Nightly sync", does: "Starts a sync of each connected tool. How each one went is in the list of runs." },
  sync_sources_monday: { title: "Monday sync", does: "The same as the nightly sync, an hour later on Mondays." },
  sync_often: { title: "Hourly syncs", does: "Starts a sync of each tool that an owner set to every hour or every few hours, when its time has come." },
  save_weeks: { title: "Saving the finished weeks", does: "Counts the numbers of each week that is over, and keeps them." },
  search_by_meaning: { title: "Search by meaning", does: "Reads new quotes, so that a search also finds other words for the same thing." },
  company_news: { title: "News about companies on your lists", does: "Visits the websites of companies on a list, if an owner turned that on, and keeps what they published about themselves." },
  check_facts: { title: "Nightly check of the facts", does: "Looks for facts that are due for a review or don't agree, and opens a question for each." },
  links_between_pages: { title: "Places for internal links", does: "Once someone has looked for them, opens your own pages again every four weeks and lists new places for a link. A person approves each." },
  morning_briefs: { title: "Morning meeting briefs", does: "Writes a brief for today's meetings with companies you know." },
  sync_calendars: { title: "Afternoon calendar sync", does: "Reads your calendar again, so that tomorrow's meetings are there." },
  sync_activity_07: ACTIVITY, sync_activity_11: ACTIVITY, sync_activity_15: ACTIVITY, sync_activity_19: ACTIVITY,
  read_own_website: { title: "Look at your own website", does: "Reads the list of your website's pages, and some of the pages, for their titles, dates and length." },
  check_page_groups: { title: "Check of your page groups", does: "Asks Google which pages of your page groups are in its index. It changes nothing on your website or at Google." },
  start_backup: { title: "Weekly backup", does: "Starts a backup of everything on Sunday mornings." },
  start_copy: { title: "Daily copy to BigQuery", does: "Starts the copy to your own BigQuery. Nothing happens unless an owner turned it on." },
  // Longer work, which a job or a person starts and which then runs by itself.
  backup: { title: "Backup", does: "Copies everything into one encrypted file, and keeps the newest eight." },
  export: { title: "Export of everything", does: "Puts all your data into one file for you to download." },
  weekly_review: { title: "Weekly review", does: "Compares last week with the weeks before and drafts a review. Nobody sees it until someone approves it." },
  leadership_summary: { title: "Leadership summary", does: "Drafts one page about last month for leaders. Only owners see it, until one of them approves and shares it." },
  read_calls: { title: "Reading new calls", does: "Looks for quotes in calls that came in. A person decides which may be used." },
  keep_current: { title: "Look for facts to update", does: "Compares what is new with your approved facts and suggests changes. It can't change a fact." },
  copy_out: { title: "Copy to BigQuery", does: "Replaces Groundroot's own tables in your BigQuery, or deletes them once you turned it off." },
  cleanup: { title: "Clean-up", does: "Makes the changes in your CRM that a person approved." },
};

/** What each part of Groundroot does when its own time comes. */
export const MODULE_JOBS: Record<string, string> = {
  accounts: "Writes briefs for tomorrow's meetings with companies you know.",
  ask: "Keeps the search over calls and quotes up to date, and the search over text from your CRM.",
  brain: "Starts the nightly look for facts to update.",
  "clean-up": "Looks for deals and contacts to tidy up, and lists what it would change. A person approves each change.",
  "leadership-summary": "Starts the draft of last month's summary.",
  reports: "Makes the content report again after the look at your website, and words the reasons in it.",
  signals: "Looks at each page you watch and notes what changed. If you switched it on, it also asks AI models the questions on your list that this month still lacks.",
  voices: "Starts reading the calls that are new.",
  "weekly-review": "Starts the draft of last week's review.",
};
