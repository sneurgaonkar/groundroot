CREATE TABLE `activity_text` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`activity_id` text NOT NULL,
	`text` text NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`activity_id`) REFERENCES `activities`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `activity_text_activity` ON `activity_text` (`activity_id`);--> statement-breakpoint
CREATE INDEX `activity_text_expires` ON `activity_text` (`expires_at`);