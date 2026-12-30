CREATE TABLE `automation_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`automation_id` text NOT NULL,
	`event_key` text NOT NULL,
	`happened_at` integer NOT NULL,
	`status` text NOT NULL,
	`error_code` text,
	FOREIGN KEY (`automation_id`) REFERENCES `automations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `automation_runs_once` ON `automation_runs` (`automation_id`,`event_key`);--> statement-breakpoint
CREATE INDEX `automation_runs_time` ON `automation_runs` (`happened_at`);--> statement-breakpoint
CREATE TABLE `automations` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`name` text NOT NULL,
	`trigger_kind` text NOT NULL,
	`trigger_json` text NOT NULL,
	`action_kind` text NOT NULL,
	`action_json` text NOT NULL,
	`enabled` integer NOT NULL,
	`created_by` text
);
--> statement-breakpoint
CREATE TABLE `personal_keys` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`user_id` text NOT NULL,
	`label` text NOT NULL,
	`key_hash` text NOT NULL,
	`last_four` text NOT NULL,
	`expires_at` integer NOT NULL,
	`last_used_at` integer,
	`revoked_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `personal_keys_key_hash_unique` ON `personal_keys` (`key_hash`);--> statement-breakpoint
CREATE INDEX `personal_keys_user` ON `personal_keys` (`user_id`);--> statement-breakpoint
CREATE TABLE `shared_links` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`output_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`show_names` integer DEFAULT false NOT NULL,
	`created_by` text,
	`expires_at` integer NOT NULL,
	`revoked_at` integer,
	FOREIGN KEY (`output_id`) REFERENCES `outputs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `shared_links_token_hash_unique` ON `shared_links` (`token_hash`);--> statement-breakpoint
CREATE INDEX `shared_links_output` ON `shared_links` (`output_id`);--> statement-breakpoint
ALTER TABLE `calls` ADD `read_state` text;--> statement-breakpoint
ALTER TABLE `calls` ADD `read_at` integer;--> statement-breakpoint
ALTER TABLE `calls` ADD `transcript_deleted_at` integer;--> statement-breakpoint
CREATE INDEX `calls_read` ON `calls` (`read_state`);--> statement-breakpoint
ALTER TABLE `campaigns` ADD `audience` text;--> statement-breakpoint
ALTER TABLE `campaigns` ADD `owner_id` text;--> statement-breakpoint
ALTER TABLE `campaigns` ADD `checklist_json` text;--> statement-breakpoint
ALTER TABLE `campaigns` ADD `links_json` text;--> statement-breakpoint
ALTER TABLE `outputs` ADD `approved_at` integer;--> statement-breakpoint
ALTER TABLE `outputs` ADD `created_by` text;--> statement-breakpoint
ALTER TABLE `proposals` ADD `kind` text;--> statement-breakpoint
ALTER TABLE `proposals` ADD `connection_id` text;--> statement-breakpoint
ALTER TABLE `proposals` ADD `record_kind` text;--> statement-breakpoint
ALTER TABLE `proposals` ADD `external_id` text;--> statement-breakpoint
ALTER TABLE `proposals` ADD `batch_id` text;--> statement-breakpoint
ALTER TABLE `proposals` ADD `decided_at` integer;--> statement-breakpoint
ALTER TABLE `proposals` ADD `applied_at` integer;--> statement-breakpoint
ALTER TABLE `proposals` ADD `error_code` text;--> statement-breakpoint
CREATE INDEX `proposals_batch` ON `proposals` (`batch_id`);--> statement-breakpoint
CREATE INDEX `proposals_record` ON `proposals` (`connection_id`,`record_kind`,`external_id`);--> statement-breakpoint
ALTER TABLE `quotes` ADD `summary` text;--> statement-breakpoint
ALTER TABLE `quotes` ADD `call_id` text REFERENCES calls(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `quotes` ADD `said_on` text;--> statement-breakpoint
CREATE INDEX `quotes_call` ON `quotes` (`call_id`);--> statement-breakpoint
ALTER TABLE `sources` ADD `write_secret_encrypted` text;--> statement-breakpoint
ALTER TABLE `sources` ADD `writes_on` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `watched_pages` ADD `title` text;--> statement-breakpoint
ALTER TABLE `watched_pages` ADD `misses` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `watched_pages` ADD `last_state` text;--> statement-breakpoint
ALTER TABLE `watched_pages` ADD `added_by` text;--> statement-breakpoint
ALTER TABLE `workspace` ADD `calls_consent_at` integer;--> statement-breakpoint
ALTER TABLE `workspace` ADD `calls_consent_by` text;--> statement-breakpoint
ALTER TABLE `workspace` ADD `transcript_days` integer DEFAULT 180 NOT NULL;--> statement-breakpoint
ALTER TABLE `workspace` ADD `review_to_slack` integer DEFAULT false NOT NULL;