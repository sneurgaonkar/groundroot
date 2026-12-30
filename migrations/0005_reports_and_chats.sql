CREATE TABLE `activities` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`source_id` text NOT NULL,
	`external_id` text NOT NULL,
	`kind` text NOT NULL,
	`direction` text,
	`happened_at` integer NOT NULL,
	`owner_id` text,
	`company_id` text,
	`deal_id` text,
	`person_id` text,
	`outcome` text,
	`subject` text,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`owner_id`) REFERENCES `owners`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`deal_id`) REFERENCES `deals`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `activities_external` ON `activities` (`source_id`,`external_id`);--> statement-breakpoint
CREATE INDEX `activities_company` ON `activities` (`company_id`,`happened_at`);--> statement-breakpoint
CREATE INDEX `activities_deal` ON `activities` (`deal_id`,`happened_at`);--> statement-breakpoint
CREATE INDEX `activities_owner` ON `activities` (`owner_id`,`happened_at`);--> statement-breakpoint
CREATE INDEX `activities_time` ON `activities` (`happened_at`);--> statement-breakpoint
CREATE INDEX `activities_person` ON `activities` (`person_id`);--> statement-breakpoint
CREATE TABLE `chat_turns` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`chat_id` text NOT NULL,
	`position` integer NOT NULL,
	`question` text NOT NULL,
	`answer_json` text,
	`looked_at_json` text NOT NULL,
	FOREIGN KEY (`chat_id`) REFERENCES `chats`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `chat_turns_position` ON `chat_turns` (`chat_id`,`position`);--> statement-breakpoint
CREATE TABLE `chats` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`user_id` text NOT NULL,
	`title` text NOT NULL,
	`last_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `chats_user` ON `chats` (`user_id`,`last_at`);--> statement-breakpoint
CREATE TABLE `forms` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`source_id` text NOT NULL,
	`external_id` text NOT NULL,
	`name` text NOT NULL,
	`kind` text,
	`is_active` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `forms_external` ON `forms` (`source_id`,`external_id`);--> statement-breakpoint
CREATE TABLE `owners` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`source_id` text NOT NULL,
	`external_id` text NOT NULL,
	`name` text,
	`email_hash` text,
	`is_active` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `owners_external` ON `owners` (`source_id`,`external_id`);--> statement-breakpoint
CREATE TABLE `pipelines` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`source_id` text NOT NULL,
	`external_id` text NOT NULL,
	`name` text NOT NULL,
	`position` integer NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `pipelines_external` ON `pipelines` (`source_id`,`external_id`);--> statement-breakpoint
CREATE TABLE `report_cache` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`report` text NOT NULL,
	`built_at` integer NOT NULL,
	`data_through` text,
	`body_json` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `report_cache_report` ON `report_cache` (`report`);--> statement-breakpoint
CREATE TABLE `settings_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`source_id` text NOT NULL,
	`external_id` text NOT NULL,
	`day` text NOT NULL,
	`campaign_ref` text NOT NULL,
	`name` text NOT NULL,
	`status` text,
	`budget` integer,
	`currency` text,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `settings_snapshots_external` ON `settings_snapshots` (`source_id`,`external_id`);--> statement-breakpoint
CREATE INDEX `settings_snapshots_campaign` ON `settings_snapshots` (`campaign_ref`,`day`);--> statement-breakpoint
CREATE TABLE `stages` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`source_id` text NOT NULL,
	`external_id` text NOT NULL,
	`pipeline_id` text NOT NULL,
	`name` text NOT NULL,
	`position` integer NOT NULL,
	`is_open` integer NOT NULL,
	`is_won` integer NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`pipeline_id`) REFERENCES `pipelines`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `stages_external` ON `stages` (`source_id`,`external_id`);--> statement-breakpoint
CREATE INDEX `stages_pipeline` ON `stages` (`pipeline_id`,`position`);--> statement-breakpoint
ALTER TABLE `deals` ADD `owner_id` text REFERENCES owners(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `deals` ADD `pipeline_id` text REFERENCES pipelines(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `deals` ADD `stage_id` text REFERENCES stages(id) ON DELETE set null;--> statement-breakpoint
CREATE INDEX `deals_owner` ON `deals` (`owner_id`);--> statement-breakpoint
CREATE INDEX `deals_stage` ON `deals` (`stage_id`);--> statement-breakpoint
ALTER TABLE `sources` ADD `reload_days` integer;--> statement-breakpoint
ALTER TABLE `sources` ADD `activity_kinds` text;--> statement-breakpoint
ALTER TABLE `sources` ADD `missing_rights` text;--> statement-breakpoint
ALTER TABLE `workspace` ADD `chat_days` integer DEFAULT 90 NOT NULL;