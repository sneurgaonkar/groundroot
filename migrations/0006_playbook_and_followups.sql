CREATE TABLE `followup_marks` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`item` text NOT NULL,
	`action` text NOT NULL,
	`until` integer,
	`user_id` text,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `followup_marks_item_unique` ON `followup_marks` (`item`);--> statement-breakpoint
CREATE INDEX `followup_marks_until` ON `followup_marks` (`until`);--> statement-breakpoint
CREATE TABLE `proposed_changes` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`fact_id` text,
	`kind` text NOT NULL,
	`change_json` text NOT NULL,
	`evidence_json` text NOT NULL,
	`said_by_role` text,
	`fingerprint` text NOT NULL,
	`status` text NOT NULL,
	`decided_by` text,
	`decided_at` integer,
	FOREIGN KEY (`fact_id`) REFERENCES `facts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`decided_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `proposed_changes_fingerprint_unique` ON `proposed_changes` (`fingerprint`);--> statement-breakpoint
CREATE INDEX `proposed_changes_status` ON `proposed_changes` (`status`);--> statement-breakpoint
CREATE INDEX `proposed_changes_fact` ON `proposed_changes` (`fact_id`);--> statement-breakpoint
ALTER TABLE `calls` ADD `left_out` text;--> statement-breakpoint
ALTER TABLE `campaigns` ADD `planned_leads` integer;--> statement-breakpoint
ALTER TABLE `campaigns` ADD `match_rules` text;--> statement-breakpoint
ALTER TABLE `campaigns` ADD `form_ids` text;--> statement-breakpoint
ALTER TABLE `facts` ADD `audience` text DEFAULT 'public' NOT NULL;--> statement-breakpoint
ALTER TABLE `facts` ADD `say_line` text;--> statement-breakpoint
ALTER TABLE `facts` ADD `last_confirmed_at` integer;--> statement-breakpoint
ALTER TABLE `owners` ADD `user_id` text REFERENCES user(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `quotes` ADD `theme` text;--> statement-breakpoint
ALTER TABLE `quotes` ADD `speaker_role_group` text;--> statement-breakpoint
ALTER TABLE `quotes` ADD `company_type` text;--> statement-breakpoint
ALTER TABLE `quotes` ADD `call_type` text;--> statement-breakpoint
ALTER TABLE `quotes` ADD `is_strong` integer;--> statement-breakpoint
ALTER TABLE `quotes` ADD `exact` integer;