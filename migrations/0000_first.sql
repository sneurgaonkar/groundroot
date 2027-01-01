CREATE TABLE `account` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`account_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`user_id` text NOT NULL,
	`access_token` text,
	`refresh_token` text,
	`id_token` text,
	`access_token_expires_at` integer,
	`refresh_token_expires_at` integer,
	`scope` text,
	`password` text,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `account_user` ON `account` (`user_id`);--> statement-breakpoint
CREATE TABLE `ai_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`module` text NOT NULL,
	`model` text NOT NULL,
	`tokens_in` integer NOT NULL,
	`tokens_out` integer NOT NULL,
	`cost_estimate` real NOT NULL,
	`status` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ai_runs_time` ON `ai_runs` (`created_at`);--> statement-breakpoint
CREATE TABLE `alerts` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`kind` text NOT NULL,
	`subject` text DEFAULT '' NOT NULL,
	`opened_at` integer NOT NULL,
	`closed_at` integer,
	`sent_to` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `alerts_one_open` ON `alerts` (`kind`,`subject`) WHERE closed_at is null;--> statement-breakpoint
CREATE TABLE `app_errors` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`fingerprint` text NOT NULL,
	`code` text NOT NULL,
	`route` text NOT NULL,
	`version` text NOT NULL,
	`first_seen` integer NOT NULL,
	`last_seen` integer NOT NULL,
	`times` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `app_errors_fingerprint_unique` ON `app_errors` (`fingerprint`);--> statement-breakpoint
CREATE INDEX `app_errors_last` ON `app_errors` (`last_seen`);--> statement-breakpoint
CREATE TABLE `attempts` (
	`key` text NOT NULL,
	`window_start` integer NOT NULL,
	`times` integer NOT NULL,
	PRIMARY KEY(`key`, `window_start`)
);
--> statement-breakpoint
CREATE TABLE `audit_events` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`happened_at` integer NOT NULL,
	`actor_id` text,
	`action` text NOT NULL,
	`target_kind` text,
	`target_id` text,
	`result` text NOT NULL,
	`ip_hash` text
);
--> statement-breakpoint
CREATE INDEX `audit_events_time` ON `audit_events` (`happened_at`);--> statement-breakpoint
CREATE TABLE `calls` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`source_id` text NOT NULL,
	`external_id` text NOT NULL,
	`company_id` text,
	`deal_id` text,
	`title` text NOT NULL,
	`started_at` integer NOT NULL,
	`minutes` integer,
	`consent_confirmed` integer DEFAULT false NOT NULL,
	`match_confidence` real,
	`file_key` text,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`deal_id`) REFERENCES `deals`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `calls_external` ON `calls` (`source_id`,`external_id`);--> statement-breakpoint
CREATE INDEX `calls_company` ON `calls` (`company_id`,`started_at`);--> statement-breakpoint
CREATE INDEX `calls_started` ON `calls` (`started_at`);--> statement-breakpoint
CREATE TABLE `campaigns` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`name` text NOT NULL,
	`goal` text,
	`channel` text NOT NULL,
	`starts_on` text,
	`ends_on` text,
	`budget` integer,
	`currency` text DEFAULT 'USD' NOT NULL,
	`link_tag` text,
	`status` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `changes` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`happened_on` text NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`channel` text,
	`link` text,
	`origin` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `changes_day` ON `changes` (`happened_on`);--> statement-breakpoint
CREATE TABLE `companies` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`source_id` text NOT NULL,
	`external_id` text NOT NULL,
	`name` text NOT NULL,
	`domain` text,
	`employees` integer,
	`segment` text,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `companies_external` ON `companies` (`source_id`,`external_id`);--> statement-breakpoint
CREATE INDEX `companies_domain` ON `companies` (`domain`);--> statement-breakpoint
CREATE TABLE `daily_metrics` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`source_id` text NOT NULL,
	`external_id` text NOT NULL,
	`day` text NOT NULL,
	`source` text NOT NULL,
	`metric` text NOT NULL,
	`dimensions_json` text NOT NULL,
	`value` real NOT NULL,
	`is_final` integer NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `daily_metrics_external` ON `daily_metrics` (`source_id`,`external_id`);--> statement-breakpoint
CREATE INDEX `daily_metrics_metric` ON `daily_metrics` (`metric`,`day`);--> statement-breakpoint
CREATE TABLE `deal_events` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`source_id` text NOT NULL,
	`external_id` text NOT NULL,
	`deal_id` text NOT NULL,
	`field` text NOT NULL,
	`old_value` text,
	`new_value` text,
	`happened_at` integer NOT NULL,
	`origin` text NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`deal_id`) REFERENCES `deals`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `deal_events_external` ON `deal_events` (`source_id`,`external_id`);--> statement-breakpoint
CREATE INDEX `deal_events_deal` ON `deal_events` (`deal_id`,`happened_at`);--> statement-breakpoint
CREATE INDEX `deal_events_time` ON `deal_events` (`happened_at`);--> statement-breakpoint
CREATE TABLE `deals` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`source_id` text NOT NULL,
	`external_id` text NOT NULL,
	`company_id` text,
	`name` text NOT NULL,
	`owner_ref` text,
	`stage` text NOT NULL,
	`amount` integer,
	`currency` text DEFAULT 'USD' NOT NULL,
	`created_on` integer NOT NULL,
	`closed_at` integer,
	`close_date` text,
	`source` text,
	`is_open` integer NOT NULL,
	`is_won` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `deals_external` ON `deals` (`source_id`,`external_id`);--> statement-breakpoint
CREATE INDEX `deals_open` ON `deals` (`is_open`);--> statement-breakpoint
CREATE INDEX `deals_closed` ON `deals` (`closed_at`);--> statement-breakpoint
CREATE INDEX `deals_company` ON `deals` (`company_id`);--> statement-breakpoint
CREATE TABLE `decisions` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`kind` text NOT NULL,
	`question` text NOT NULL,
	`option_a_json` text NOT NULL,
	`option_b_json` text NOT NULL,
	`evidence_json` text NOT NULL,
	`status` text NOT NULL,
	`chosen` text,
	`reason` text,
	`decided_by` text
);
--> statement-breakpoint
CREATE INDEX `decisions_status` ON `decisions` (`status`);--> statement-breakpoint
CREATE TABLE `documents` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`slug` text NOT NULL,
	`title` text NOT NULL,
	`markdown` text NOT NULL,
	`version` integer NOT NULL,
	`edited_by` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `documents_version` ON `documents` (`slug`,`version`);--> statement-breakpoint
CREATE TABLE `fact_sources` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`fact_id` text NOT NULL,
	`kind` text NOT NULL,
	`ref` text NOT NULL,
	`quote` text,
	`seen_at` integer NOT NULL,
	FOREIGN KEY (`fact_id`) REFERENCES `facts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `fact_sources_fact` ON `fact_sources` (`fact_id`);--> statement-breakpoint
CREATE TABLE `facts` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`key` text NOT NULL,
	`type` text NOT NULL,
	`statement` text NOT NULL,
	`value_json` text,
	`status` text NOT NULL,
	`owner_id` text,
	`approved_by` text,
	`approved_at` integer,
	`review_by` text,
	`supersedes_id` text
);
--> statement-breakpoint
CREATE INDEX `facts_key` ON `facts` (`key`,`status`);--> statement-breakpoint
CREATE UNIQUE INDEX `facts_one_approved` ON `facts` (`key`) WHERE status = 'approved';--> statement-breakpoint
CREATE TABLE `findings` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`output_id` text NOT NULL,
	`metric` text NOT NULL,
	`direction` text NOT NULL,
	`size` real,
	`noise_check` text NOT NULL,
	`contributors_json` text NOT NULL,
	FOREIGN KEY (`output_id`) REFERENCES `outputs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `findings_output` ON `findings` (`output_id`);--> statement-breakpoint
CREATE TABLE `invites` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`purpose` text NOT NULL,
	`token_hash` text NOT NULL,
	`email` text NOT NULL,
	`role` text NOT NULL,
	`user_id` text,
	`created_by` text NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invites_token_hash_unique` ON `invites` (`token_hash`);--> statement-breakpoint
CREATE TABLE `jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`name` text NOT NULL,
	`locked_until` integer,
	`lock_token` text,
	`last_due_key` text,
	`last_ok_at` integer,
	`last_error_code` text,
	`failures_in_a_row` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `jobs_name_unique` ON `jobs` (`name`);--> statement-breakpoint
CREATE TABLE `leads` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`source_id` text NOT NULL,
	`external_id` text NOT NULL,
	`company_id` text,
	`created_on` integer NOT NULL,
	`qualified_on` integer,
	`source` text,
	`campaign` text,
	`created_by_import` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `leads_external` ON `leads` (`source_id`,`external_id`);--> statement-breakpoint
CREATE INDEX `leads_created` ON `leads` (`created_on`);--> statement-breakpoint
CREATE INDEX `leads_qualified` ON `leads` (`qualified_on`);--> statement-breakpoint
CREATE TABLE `meetings` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`source_id` text NOT NULL,
	`external_id` text NOT NULL,
	`company_id` text,
	`starts_at` integer NOT NULL,
	`title` text NOT NULL,
	`guests_hash_json` text NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `meetings_external` ON `meetings` (`source_id`,`external_id`);--> statement-breakpoint
CREATE INDEX `meetings_starts` ON `meetings` (`starts_at`);--> statement-breakpoint
CREATE TABLE `metric_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`week_start` text NOT NULL,
	`metric` text NOT NULL,
	`dimensions_json` text NOT NULL,
	`value` real,
	`definition_version` integer NOT NULL,
	`complete` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `metric_snapshots_one` ON `metric_snapshots` (`week_start`,`metric`,`dimensions_json`,`definition_version`);--> statement-breakpoint
CREATE TABLE `module_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`module` text NOT NULL,
	`started` integer NOT NULL,
	`finished` integer,
	`status` text NOT NULL,
	`input_ids_json` text NOT NULL,
	`error_plain` text
);
--> statement-breakpoint
CREATE INDEX `module_runs_module` ON `module_runs` (`module`,`started`);--> statement-breakpoint
CREATE TABLE `module_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`enabled` integer NOT NULL,
	`recipe` text
);
--> statement-breakpoint
CREATE TABLE `outputs` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`module` text NOT NULL,
	`kind` text NOT NULL,
	`subject_ref` text,
	`body_json` text NOT NULL,
	`sources_json` text NOT NULL,
	`status` text NOT NULL,
	`approved_by` text
);
--> statement-breakpoint
CREATE INDEX `outputs_module` ON `outputs` (`module`,`kind`,`created_at`);--> statement-breakpoint
CREATE TABLE `people` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`source_id` text NOT NULL,
	`external_id` text NOT NULL,
	`company_id` text,
	`name` text,
	`email_hash` text,
	`email_encrypted` text,
	`is_internal` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `people_external` ON `people` (`source_id`,`external_id`);--> statement-breakpoint
CREATE INDEX `people_email` ON `people` (`email_hash`);--> statement-breakpoint
CREATE INDEX `people_company` ON `people` (`company_id`);--> statement-breakpoint
CREATE TABLE `proposals` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`target_tool` text NOT NULL,
	`record_ref` text NOT NULL,
	`field` text NOT NULL,
	`old_value` text,
	`new_value` text,
	`why` text NOT NULL,
	`status` text NOT NULL,
	`decided_by` text,
	`undone_at` integer
);
--> statement-breakpoint
CREATE INDEX `proposals_status` ON `proposals` (`status`);--> statement-breakpoint
CREATE TABLE `quotes` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`utterance_id` text,
	`company_id` text,
	`topic` text NOT NULL,
	`text` text NOT NULL,
	`start_second` integer,
	`approved_for_use` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`utterance_id`) REFERENCES `utterances`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `quotes_topic` ON `quotes` (`topic`);--> statement-breakpoint
CREATE INDEX `quotes_company` ON `quotes` (`company_id`);--> statement-breakpoint
CREATE TABLE `reasons` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`finding_id` text NOT NULL,
	`grade` text NOT NULL,
	`statement_json` text NOT NULL,
	`evidence_ids_json` text NOT NULL,
	`owner_verdict` text,
	FOREIGN KEY (`finding_id`) REFERENCES `findings`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `reasons_finding` ON `reasons` (`finding_id`);--> statement-breakpoint
CREATE TABLE `session` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`expires_at` integer NOT NULL,
	`token` text NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`user_id` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `session_token_unique` ON `session` (`token`);--> statement-breakpoint
CREATE INDEX `session_user` ON `session` (`user_id`);--> statement-breakpoint
CREATE TABLE `sources` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`kind` text NOT NULL,
	`route` text NOT NULL,
	`label` text NOT NULL,
	`status` text NOT NULL,
	`secret_encrypted` text,
	`allowed_actions` text NOT NULL,
	`last_ok_at` integer
);
--> statement-breakpoint
CREATE TABLE `sync_cursors` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`source_id` text NOT NULL,
	`object` text NOT NULL,
	`position` text,
	`updated_through` integer,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sync_cursors_one` ON `sync_cursors` (`source_id`,`object`);--> statement-breakpoint
CREATE TABLE `sync_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`source_id` text NOT NULL,
	`workflow_id` text,
	`started` integer NOT NULL,
	`finished` integer,
	`rows_in` integer DEFAULT 0 NOT NULL,
	`rows_skipped` integer DEFAULT 0 NOT NULL,
	`status` text NOT NULL,
	`error_plain` text,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `sync_runs_source` ON `sync_runs` (`source_id`,`started`);--> statement-breakpoint
CREATE TABLE `user` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`email_verified` integer DEFAULT false NOT NULL,
	`image` text,
	`role` text DEFAULT 'reader' NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_email_unique` ON `user` (`email`);--> statement-breakpoint
CREATE TABLE `utterances` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`call_id` text NOT NULL,
	`position` integer NOT NULL,
	`speaker_ref` text NOT NULL,
	`is_customer` integer NOT NULL,
	`start_second` integer,
	`text` text NOT NULL,
	FOREIGN KEY (`call_id`) REFERENCES `calls`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `utterances_position` ON `utterances` (`call_id`,`position`);--> statement-breakpoint
CREATE TABLE `verification` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`identifier` text NOT NULL,
	`value` text NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `verification_identifier` ON `verification` (`identifier`);--> statement-breakpoint
CREATE TABLE `watched_pages` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`url` text NOT NULL,
	`kind` text NOT NULL,
	`last_hash` text,
	`last_seen_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `watched_pages_url_unique` ON `watched_pages` (`url`);--> statement-breakpoint
CREATE TABLE `workspace` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`name` text NOT NULL,
	`currency` text DEFAULT 'USD' NOT NULL,
	`time_zone` text DEFAULT 'America/New_York' NOT NULL,
	`week_starts_on` integer DEFAULT 1 NOT NULL,
	`fiscal_year_start_month` integer DEFAULT 1 NOT NULL,
	`readers_see_transcripts` integer DEFAULT false NOT NULL
);
