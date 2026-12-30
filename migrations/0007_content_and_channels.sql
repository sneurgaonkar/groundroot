CREATE TABLE `ai_answers` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`question_id` text NOT NULL,
	`provider` text NOT NULL,
	`model` text,
	`month` text NOT NULL,
	`asked_at` integer NOT NULL,
	`answer` text NOT NULL,
	`named_json` text NOT NULL,
	`cited_json` text NOT NULL,
	`claims_json` text NOT NULL,
	FOREIGN KEY (`question_id`) REFERENCES `ai_questions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_answers_one` ON `ai_answers` (`question_id`,`provider`,`month`);--> statement-breakpoint
CREATE TABLE `ai_questions` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`question` text NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_by` text,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_questions_question_unique` ON `ai_questions` (`question`);--> statement-breakpoint
CREATE TABLE `library_items` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`purpose` text NOT NULL,
	`needs` text,
	`works_with` text NOT NULL,
	`body` text NOT NULL,
	`status` text NOT NULL,
	`created_by` text,
	`approved_by` text,
	`approved_at` integer,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`approved_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `library_items_status` ON `library_items` (`status`);--> statement-breakpoint
CREATE TABLE `link_suggestions` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`from_url` text NOT NULL,
	`to_url` text NOT NULL,
	`phrase` text NOT NULL,
	`sentence` text NOT NULL,
	`status` text NOT NULL,
	`decided_by` text,
	`decided_at` integer,
	FOREIGN KEY (`decided_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `link_suggestions_one` ON `link_suggestions` (`from_url`,`to_url`);--> statement-breakpoint
CREATE INDEX `link_suggestions_status` ON `link_suggestions` (`status`);--> statement-breakpoint
CREATE TABLE `page_groups` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`name` text NOT NULL,
	`pattern` text,
	`urls_json` text,
	`launched_on` text NOT NULL,
	`rule_json` text NOT NULL,
	`decision` text,
	`decided_by` text,
	`decided_at` integer,
	`created_by` text,
	FOREIGN KEY (`decided_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `review_comments` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`output_id` text NOT NULL,
	`text_hash` text NOT NULL,
	`pass` text NOT NULL,
	`grade` text NOT NULL,
	`quote` text NOT NULL,
	`note` text NOT NULL,
	`status` text NOT NULL,
	`decided_by` text,
	FOREIGN KEY (`output_id`) REFERENCES `outputs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`decided_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `review_comments_output` ON `review_comments` (`output_id`,`text_hash`);--> statement-breakpoint
CREATE TABLE `search_rows` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`source_id` text NOT NULL,
	`week_start` text NOT NULL,
	`page` text DEFAULT '' NOT NULL,
	`query` text DEFAULT '' NOT NULL,
	`is_brand` integer DEFAULT false NOT NULL,
	`clicks` integer NOT NULL,
	`impressions` integer NOT NULL,
	`position` real NOT NULL,
	`is_final` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `search_rows_one` ON `search_rows` (`source_id`,`week_start`,`page`,`query`);--> statement-breakpoint
CREATE INDEX `search_rows_page` ON `search_rows` (`page`,`week_start`);--> statement-breakpoint
CREATE TABLE `signups` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`source_id` text NOT NULL,
	`external_id` text NOT NULL,
	`signed_up_at` integer NOT NULL,
	`last_seen_at` integer,
	`company_id` text,
	`lead_id` text,
	`steps_json` text NOT NULL,
	`left_out` text,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`lead_id`) REFERENCES `leads`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `signups_source` ON `signups` (`source_id`,`external_id`);--> statement-breakpoint
CREATE INDEX `signups_at` ON `signups` (`signed_up_at`);--> statement-breakpoint
CREATE INDEX `signups_company` ON `signups` (`company_id`);--> statement-breakpoint
CREATE INDEX `signups_lead` ON `signups` (`lead_id`);--> statement-breakpoint
CREATE TABLE `site_pages` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`url` text NOT NULL,
	`title` text,
	`kind` text,
	`published_on` text,
	`changed_on` text,
	`words` integer,
	`first_seen_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	`links_in` integer,
	`links_on` text,
	`index_state` text,
	`index_checked_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `site_pages_url_unique` ON `site_pages` (`url`);--> statement-breakpoint
CREATE INDEX `site_pages_checked` ON `site_pages` (`index_checked_at`);--> statement-breakpoint
CREATE TABLE `team_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`source_id` text NOT NULL,
	`external_id` text NOT NULL,
	`channel` text NOT NULL,
	`text` text NOT NULL,
	`link` text,
	`said_at` integer NOT NULL,
	`user_id` text,
	`role_group` text,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `team_messages_source` ON `team_messages` (`source_id`,`external_id`);--> statement-breakpoint
CREATE INDEX `team_messages_said` ON `team_messages` (`said_at`);--> statement-breakpoint
CREATE INDEX `team_messages_user` ON `team_messages` (`user_id`);--> statement-breakpoint
CREATE TABLE `topics` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`title` text NOT NULL,
	`brief` text,
	`status` text NOT NULL,
	`origin` text NOT NULL,
	`origin_ref` text,
	`fingerprint` text NOT NULL,
	`due_on` text,
	`owner_id` text,
	`output_id` text,
	FOREIGN KEY (`owner_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`output_id`) REFERENCES `outputs`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `topics_fingerprint_unique` ON `topics` (`fingerprint`);--> statement-breakpoint
CREATE INDEX `topics_status` ON `topics` (`status`);--> statement-breakpoint
CREATE INDEX `topics_owner` ON `topics` (`owner_id`);--> statement-breakpoint
CREATE INDEX `topics_output` ON `topics` (`output_id`);--> statement-breakpoint
CREATE TABLE `voice_profiles` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`user_id` text NOT NULL,
	`how_json` text NOT NULL,
	`stories_json` text NOT NULL,
	`approved_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `voice_profiles_user_id_unique` ON `voice_profiles` (`user_id`);--> statement-breakpoint
ALTER TABLE `outputs` ADD `signed_off_by` text;--> statement-breakpoint
ALTER TABLE `outputs` ADD `signed_off_at` integer;--> statement-breakpoint
ALTER TABLE `workspace` ADD `morning_note` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `workspace` ADD `sells_by_usage` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `workspace` ADD `signup_rules_json` text;