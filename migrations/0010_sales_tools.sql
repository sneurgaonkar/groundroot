CREATE TABLE `account_list_companies` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`list_id` text NOT NULL,
	`company_id` text NOT NULL,
	`added_by` text,
	FOREIGN KEY (`list_id`) REFERENCES `account_lists`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`added_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `account_list_companies_one` ON `account_list_companies` (`list_id`,`company_id`);--> statement-breakpoint
CREATE INDEX `account_list_companies_company` ON `account_list_companies` (`company_id`);--> statement-breakpoint
CREATE TABLE `account_lists` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`name` text NOT NULL,
	`owner_id` text,
	`filter_json` text,
	`watch_news` integer DEFAULT false NOT NULL,
	`created_by` text,
	FOREIGN KEY (`owner_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `automation_mutes` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`automation_id` text NOT NULL,
	`user_id` text NOT NULL,
	FOREIGN KEY (`automation_id`) REFERENCES `automations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `automation_mutes_one` ON `automation_mutes` (`automation_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `automation_mutes_user` ON `automation_mutes` (`user_id`);--> statement-breakpoint
CREATE TABLE `automation_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`automation_id` text NOT NULL,
	`version` integer NOT NULL,
	`body_json` text NOT NULL,
	`changed_by` text,
	FOREIGN KEY (`automation_id`) REFERENCES `automations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`changed_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `automation_versions_one` ON `automation_versions` (`automation_id`,`version`);--> statement-breakpoint
CREATE TABLE `automation_waits` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`automation_id` text NOT NULL,
	`event_key` text NOT NULL,
	`step` integer NOT NULL,
	`subject_ref` text,
	`state_json` text,
	`due_at` integer NOT NULL,
	`status` text NOT NULL,
	FOREIGN KEY (`automation_id`) REFERENCES `automations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `automation_waits_one` ON `automation_waits` (`automation_id`,`event_key`,`step`);--> statement-breakpoint
CREATE INDEX `automation_waits_due` ON `automation_waits` (`status`,`due_at`);--> statement-breakpoint
CREATE TABLE `checked_lists` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`name` text NOT NULL,
	`campaign_id` text,
	`verdict` text,
	`counts_json` text,
	`file_key` text,
	`expires_at` integer NOT NULL,
	`created_by` text,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `checked_lists_expires` ON `checked_lists` (`expires_at`);--> statement-breakpoint
CREATE INDEX `checked_lists_campaign` ON `checked_lists` (`campaign_id`);--> statement-breakpoint
CREATE TABLE `company_news` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`company_id` text NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`sentence` text NOT NULL,
	`url` text NOT NULL,
	`happened_on` text,
	`seen_at` integer NOT NULL,
	`fingerprint` text NOT NULL,
	`dismissed_at` integer,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `company_news_fingerprint_unique` ON `company_news` (`fingerprint`);--> statement-breakpoint
CREATE INDEX `company_news_company` ON `company_news` (`company_id`,`seen_at`);--> statement-breakpoint
CREATE INDEX `company_news_seen` ON `company_news` (`seen_at`);--> statement-breakpoint
CREATE TABLE `deal_people` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`deal_id` text NOT NULL,
	`person_id` text NOT NULL,
	`in_crm` integer NOT NULL,
	`crm_role` text,
	`role` text,
	`set_by` text,
	FOREIGN KEY (`deal_id`) REFERENCES `deals`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`set_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `deal_people_one` ON `deal_people` (`deal_id`,`person_id`);--> statement-breakpoint
CREATE INDEX `deal_people_person` ON `deal_people` (`person_id`);--> statement-breakpoint
CREATE TABLE `email_results` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`campaign_id` text NOT NULL,
	`email_hash` text NOT NULL,
	`person_id` text,
	`step` integer NOT NULL,
	`version` text NOT NULL,
	`event` text NOT NULL,
	`happened_on` text,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `email_results_one` ON `email_results` (`campaign_id`,`email_hash`,`step`,`event`);--> statement-breakpoint
CREATE INDEX `email_results_hash` ON `email_results` (`email_hash`);--> statement-breakpoint
CREATE INDEX `email_results_person` ON `email_results` (`person_id`);--> statement-breakpoint
CREATE TABLE `event_people` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`campaign_id` text NOT NULL,
	`email_hash` text NOT NULL,
	`email_encrypted` text NOT NULL,
	`name_encrypted` text,
	`company_id` text,
	`person_id` text,
	`invited` integer DEFAULT false NOT NULL,
	`signed_up` integer DEFAULT false NOT NULL,
	`came` integer DEFAULT false NOT NULL,
	`talked` integer DEFAULT false NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `event_people_one` ON `event_people` (`campaign_id`,`email_hash`);--> statement-breakpoint
CREATE INDEX `event_people_hash` ON `event_people` (`email_hash`);--> statement-breakpoint
CREATE INDEX `event_people_company` ON `event_people` (`company_id`);--> statement-breakpoint
CREATE INDEX `event_people_person` ON `event_people` (`person_id`);--> statement-breakpoint
CREATE INDEX `event_people_expires` ON `event_people` (`expires_at`);--> statement-breakpoint
CREATE TABLE `notes_waiting` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`automation_id` text NOT NULL,
	`event_key` text NOT NULL,
	`target_kind` text NOT NULL,
	`target_ref` text NOT NULL,
	`subject_ref` text,
	`text` text NOT NULL,
	`due_at` integer NOT NULL,
	`status` text NOT NULL,
	`error_code` text,
	FOREIGN KEY (`automation_id`) REFERENCES `automations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `notes_waiting_one` ON `notes_waiting` (`automation_id`,`event_key`,`target_kind`,`target_ref`);--> statement-breakpoint
CREATE INDEX `notes_waiting_due` ON `notes_waiting` (`status`,`due_at`);--> statement-breakpoint
CREATE TABLE `opt_outs` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`email_hash` text NOT NULL,
	`origin` text NOT NULL,
	`opted_out_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `opt_outs_email_hash_unique` ON `opt_outs` (`email_hash`);--> statement-breakpoint
CREATE TABLE `play_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`play` text NOT NULL,
	`subject_ref` text,
	`status` text NOT NULL,
	`steps_json` text NOT NULL,
	`outcome` text,
	`error_code` text,
	`started_by` text,
	FOREIGN KEY (`started_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `play_runs_play` ON `play_runs` (`play`,`created_at`);--> statement-breakpoint
CREATE TABLE `revenue_months` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`source_id` text NOT NULL,
	`external_id` text NOT NULL,
	`customer_ref` text NOT NULL,
	`company_id` text,
	`month` text NOT NULL,
	`currency` text NOT NULL,
	`recurring` integer NOT NULL,
	`billed` integer NOT NULL,
	`paid` integer NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `revenue_months_external` ON `revenue_months` (`source_id`,`external_id`);--> statement-breakpoint
CREATE INDEX `revenue_months_month` ON `revenue_months` (`month`);--> statement-breakpoint
CREATE INDEX `revenue_months_company` ON `revenue_months` (`company_id`,`month`);--> statement-breakpoint
CREATE TABLE `routing_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`position` integer NOT NULL,
	`name` text NOT NULL,
	`enabled` integer NOT NULL,
	`conditions_json` text NOT NULL,
	`owner_ids_json` text NOT NULL,
	`created_by` text,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `routing_rules_position` ON `routing_rules` (`position`);--> statement-breakpoint
CREATE TABLE `subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`source_id` text NOT NULL,
	`external_id` text NOT NULL,
	`customer_ref` text NOT NULL,
	`company_id` text,
	`product` text,
	`status` text NOT NULL,
	`monthly_amount` integer NOT NULL,
	`currency` text NOT NULL,
	`started_on` text NOT NULL,
	`renews_on` text,
	`ended_on` text,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `subscriptions_external` ON `subscriptions` (`source_id`,`external_id`);--> statement-breakpoint
CREATE INDEX `subscriptions_company` ON `subscriptions` (`company_id`);--> statement-breakpoint
CREATE TABLE `tickets` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`source_id` text NOT NULL,
	`external_id` text NOT NULL,
	`company_id` text,
	`opened_at` integer NOT NULL,
	`closed_at` integer,
	`state` text NOT NULL,
	`is_urgent` integer DEFAULT false NOT NULL,
	`topic` text,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tickets_external` ON `tickets` (`source_id`,`external_id`);--> statement-breakpoint
CREATE INDEX `tickets_company` ON `tickets` (`company_id`,`opened_at`);--> statement-breakpoint
CREATE INDEX `tickets_opened` ON `tickets` (`opened_at`);--> statement-breakpoint
ALTER TABLE `automation_runs` ADD `output_id` text REFERENCES outputs(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `automation_runs` ADD `read_json` text;--> statement-breakpoint
ALTER TABLE `automation_runs` ADD `cost_estimate` real;--> statement-breakpoint
CREATE INDEX `automation_runs_output` ON `automation_runs` (`output_id`);--> statement-breakpoint
ALTER TABLE `automations` ADD `mode` text DEFAULT 'rule' NOT NULL;--> statement-breakpoint
ALTER TABLE `automations` ADD `skill_text` text;--> statement-breakpoint
ALTER TABLE `automations` ADD `schedule_json` text;--> statement-breakpoint
ALTER TABLE `automations` ADD `conditions_json` text;--> statement-breakpoint
ALTER TABLE `automations` ADD `steps_json` text;--> statement-breakpoint
ALTER TABLE `automations` ADD `target_json` text;--> statement-breakpoint
ALTER TABLE `automations` ADD `daily_limit_usd` real;--> statement-breakpoint
ALTER TABLE `companies` ADD `owner_id` text REFERENCES owners(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `companies` ADD `region` text;--> statement-breakpoint
ALTER TABLE `companies` ADD `contract_starts_on` text;--> statement-breakpoint
ALTER TABLE `companies` ADD `renews_on` text;--> statement-breakpoint
ALTER TABLE `companies` ADD `extra_json` text;--> statement-breakpoint
CREATE INDEX `companies_owner` ON `companies` (`owner_id`);--> statement-breakpoint
CREATE INDEX `companies_renews` ON `companies` (`renews_on`);--> statement-breakpoint
ALTER TABLE `deals` ADD `close_reason` text;--> statement-breakpoint
ALTER TABLE `deals` ADD `extra_json` text;--> statement-breakpoint
ALTER TABLE `leads` ADD `person_id` text REFERENCES people(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `leads` ADD `owner_id` text REFERENCES owners(id) ON DELETE set null;--> statement-breakpoint
CREATE INDEX `leads_person` ON `leads` (`person_id`);--> statement-breakpoint
CREATE INDEX `leads_owner` ON `leads` (`owner_id`);--> statement-breakpoint
ALTER TABLE `people` ADD `job_title` text;--> statement-breakpoint
ALTER TABLE `people` ADD `owner_id` text REFERENCES owners(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `people` ADD `opted_out_at` integer;--> statement-breakpoint
CREATE INDEX `people_owner` ON `people` (`owner_id`);--> statement-breakpoint
ALTER TABLE `sources` ADD `sync_hours` integer;--> statement-breakpoint
ALTER TABLE `sources` ADD `sync_rules_json` text;