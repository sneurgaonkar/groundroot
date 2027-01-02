// What an export holds, column by column. Each column is on one of the two
// lists, and a test fails for a new one that is on neither: whoever adds a
// column decides whether it may leave Groundroot.

/** Every table has these. */
const ALWAYS = "id created_at updated_at";
const words = (text: string) => text.split(" ").filter(Boolean);
const table = (out: string, refused = "") => ({ out: words(`${ALWAYS} ${out}`), refused: words(refused) });

export const COLUMNS: Record<string, { out: string[]; refused: string[] }> = {
  // What was written in the CRM, for the kinds that an owner turned on.
  activity_text: table("activity_id text expires_at"),
  // Without who did it: no export shows one person what a colleague did all day.
  activities: table("source_id external_id kind direction happened_at company_id deal_id person_id outcome subject", "owner_id"),
  account_list_companies: table("list_id company_id added_by"),
  account_lists: table("name owner_id filter_json watch_news created_by"),
  ai_answers: table("question_id provider model month asked_at answer named_json cited_json claims_json"),
  ai_questions: table("question is_active created_by"),
  ai_runs: table("module model tokens_in tokens_out cost_estimate status"),
  alerts: table("kind subject opened_at closed_at sent_to"),
  app_errors: table("code route version first_seen last_seen times", "fingerprint"),
  audit_events: table("happened_at actor_id action target_kind target_id result", "ip_hash"),
  calls: table("source_id external_id company_id deal_id title started_at minutes consent_confirmed match_confidence file_key read_state read_at transcript_deleted_at left_out"),
  automation_mutes: table("automation_id user_id"),
  automation_runs: table("automation_id event_key happened_at status error_code output_id read_json cost_estimate"),
  automation_versions: table("automation_id version body_json changed_by"),
  automation_waits: table("automation_id event_key step subject_ref state_json due_at status"),
  automations: table("name trigger_kind trigger_json action_kind action_json enabled created_by mode skill_text schedule_json conditions_json steps_json target_json daily_limit_usd"),
  campaigns: table("name goal channel starts_on ends_on budget currency link_tag status audience owner_id checklist_json links_json planned_leads match_rules form_ids"),
  changes: table("happened_on kind title channel link origin"),
  /** The file itself is deleted after a day, and its place leads nowhere. */
  checked_lists: table("name campaign_id verdict counts_json expires_at created_by", "file_key"),
  companies: table("source_id external_id name domain employees segment owner_id region contract_starts_on renews_on extra_json"),
  company_news: table("company_id kind title sentence url happened_on seen_at dismissed_at", "fingerprint"),
  daily_metrics: table("source_id external_id day source metric dimensions_json value is_final"),
  deal_events: table("source_id external_id deal_id field old_value new_value happened_at origin"),
  deal_people: table("deal_id person_id in_crm crm_role role set_by"),
  deals: table("source_id external_id company_id name owner_ref stage amount currency created_on closed_at close_date source is_open is_won deleted_at owner_id pipeline_id stage_id close_reason extra_json"),
  decisions: table("kind question option_a_json option_b_json evidence_json status chosen reason decided_by"),
  documents: table("slug title markdown version edited_by"),
  email_results: table("campaign_id person_id step version event happened_on", "email_hash"),
  /** The name and the address are made readable again. */
  event_people: table("campaign_id email_encrypted name_encrypted company_id person_id invited signed_up came talked expires_at", "email_hash"),
  fact_sources: table("fact_id kind ref quote seen_at"),
  facts: table("key type statement value_json status owner_id approved_by approved_at review_by supersedes_id audience say_line last_confirmed_at"),
  findings: table("output_id metric direction size noise_check contributors_json"),
  followup_marks: table("item action until user_id"),
  forms: table("source_id external_id name kind is_active"),
  invites: table("purpose email role user_id created_by expires_at used_at", "token_hash"),
  jobs: table("name last_due_key last_ok_at last_error_code failures_in_a_row", "locked_until lock_token"),
  leads: table("source_id external_id company_id created_on qualified_on source campaign created_by_import person_id owner_id"),
  library_items: table("kind title purpose needs works_with body status created_by approved_by approved_at"),
  link_suggestions: table("from_url to_url phrase sentence status decided_by decided_at"),
  meetings: table("source_id external_id company_id starts_at title", "guests_hash_json"),
  metric_snapshots: table("week_start metric dimensions_json value definition_version complete"),
  module_runs: table("module started finished status input_ids_json error_plain"),
  module_settings: table("enabled recipe"),
  notes_waiting: table("automation_id event_key target_kind target_ref subject_ref text due_at status error_code"),
  opt_outs: table("origin opted_out_at", "email_hash"),
  owners: table("source_id external_id name is_active user_id", "email_hash"),
  outputs: table("module kind subject_ref body_json sources_json status approved_by approved_at created_by signed_off_by signed_off_at"),
  /** The address is made readable again. */
  page_groups: table("name pattern urls_json launched_on rule_json decision decided_by decided_at created_by"),
  people: table("source_id external_id company_id name email_encrypted is_internal job_title owner_id opted_out_at", "email_hash"),
  /** What a program holds is refused as a whole, below. */
  oauth_clients: table("client_id name redirect_uris_json fetched_at"),
  oauth_consents: table("client_id user_id resource expires_at last_used_at ended_at"),
  personal_keys: table("user_id label last_four expires_at last_used_at revoked_at", "key_hash"),
  pipelines: table("source_id external_id name position is_active"),
  play_runs: table("play subject_ref status steps_json outcome error_code started_by"),
  proposals: table("target_tool record_ref field old_value new_value why status decided_by undone_at kind connection_id record_kind external_id batch_id decided_at applied_at error_code"),
  quotes: table("utterance_id company_id topic text start_second approved_for_use summary call_id said_on theme speaker_role_group company_type call_type is_strong exact"),
  reasons: table("finding_id grade statement_json evidence_ids_json owner_verdict"),
  revenue_months: table("source_id external_id customer_ref company_id month currency recurring billed paid"),
  review_comments: table("output_id pass grade quote note status decided_by", "text_hash"),
  routing_rules: table("position name enabled conditions_json owner_ids_json created_by"),
  search_rows: table("source_id week_start page query is_brand clicks impressions position is_final"),
  settings_snapshots: table("source_id external_id day campaign_ref name status budget currency"),
  shared_links: table("output_id show_names created_by expires_at revoked_at", "token_hash"),
  signups: table("source_id signed_up_at last_seen_at company_id lead_id steps_json left_out", "external_id"),
  site_pages: table("url title kind published_on changed_on words first_seen_at last_seen_at links_in links_on index_state index_checked_at"),
  sources: table("kind route label status allowed_actions last_ok_at writes_on reload_days activity_kinds missing_rights sync_hours sync_rules_json", "secret_encrypted write_secret_encrypted"),
  proposed_changes: table("fact_id kind change_json evidence_json said_by_role status decided_by decided_at", "fingerprint"),
  /** A tool's bookmark can hold a key to its next page. */
  sync_cursors: table("source_id object updated_through", "position"),
  stages: table("source_id external_id pipeline_id name position is_open is_won is_active"),
  sync_runs: table("source_id workflow_id started finished rows_in rows_skipped status error_plain"),
  subscriptions: table("source_id external_id customer_ref company_id product status monthly_amount currency started_on renews_on ended_on"),
  team_messages: table("source_id channel text link said_at user_id role_group", "external_id"),
  tickets: table("source_id external_id company_id opened_at closed_at state is_urgent topic"),
  topics: table("title brief status origin origin_ref due_on owner_id output_id", "fingerprint"),
  user: table("name email email_verified image role two_factor_enabled"),
  utterances: table("call_id position speaker_ref is_customer start_second text"),
  // How someone writes, and their own stories, are theirs.
  voice_profiles: table("user_id approved_at", "how_json stories_json"),
  watched_pages: table("url kind last_seen_at title misses last_state added_by", "last_hash"),
  workspace: table("name currency time_zone week_starts_on fiscal_year_start_month readers_see_transcripts calls_consent_at calls_consent_by transcript_days review_to_slack chat_days morning_note sells_by_usage signup_rules_json"),
};

/** Tables that stay out as a whole: passwords, sign-ins, second steps, codes, counters and fingerprints, chats that only the person who had them may read, and reports and a history of deals that can be made again. */
export const REFUSED_TABLES = ["account", "session", "oauth_tokens", "two_factor", "verification", "attempts", "forgotten", "chats", "chat_turns", "report_cache", "deal_histories", "deal_steps"];
