// What the load test has to know about the app and can't import, because plain
// Node can't load those files. A test holds all of it against the real ones.
export const CORE_JOBS = ["tidy_up", "expire_transcripts", "expire_crm_texts", "sync_sources", "sync_sources_monday", "save_weeks", "company_news", "check_facts", "read_own_website", "check_page_groups", "links_between_pages", "morning_briefs", "sync_calendars", "sync_activity_07", "sync_activity_11", "sync_activity_15", "sync_activity_19", "search_by_meaning", "start_backup", "start_copy"];
export const MODULE_JOBS = ["accounts", "ask", "brain", "clean-up", "leadership-summary", "reports", "signals", "voices", "weekly-review"].map((name) => `module:${name}`);
/** How long team messages and the runs of automations stay, and how often one automation acts in a day. */
export const KEPT = { messageDays: 90, runDays: 90, runsADay: 10 };
