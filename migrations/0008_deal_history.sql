CREATE TABLE `deal_histories` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch('subsec') * 1000) NOT NULL,
	`is_fresh` integer NOT NULL,
	`currency` text NOT NULL,
	`rules` text NOT NULL,
	`last_deal` integer,
	`without_history` integer NOT NULL,
	FOREIGN KEY (`id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `deal_steps` (
	`id` integer NOT NULL,
	`source_id` text NOT NULL,
	`at` integer NOT NULL,
	`close_before` text,
	`close_after` text,
	`s0` integer,
	`a0` integer,
	`s1` integer NOT NULL,
	`a1` integer,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `deal_steps_once` ON `deal_steps` (`id`,`at`);
--> statement-breakpoint
-- The kept history stops holding with every change to what it is made from (src/metrics/deals.ts), whoever makes the
-- change: a sync, an upload, a clean-up, or an older version of the app. A second change finds nothing left to do.
CREATE TRIGGER deals_history_insert AFTER INSERT ON deals
BEGIN
  UPDATE deal_histories SET is_fresh = 0 WHERE is_fresh = 1;
END;
--> statement-breakpoint
CREATE TRIGGER deals_history_delete AFTER DELETE ON deals
BEGIN
  UPDATE deal_histories SET is_fresh = 0 WHERE is_fresh = 1;
END;
--> statement-breakpoint
CREATE TRIGGER deals_history_update AFTER UPDATE OF id, source_id, external_id, stage, amount, currency, created_on, closed_at, is_open, is_won, deleted_at, pipeline_id ON deals
WHEN (OLD.id, OLD.source_id, OLD.external_id, OLD.stage, OLD.amount, OLD.currency, OLD.created_on, OLD.closed_at, OLD.is_open, OLD.is_won, OLD.deleted_at, OLD.pipeline_id)
  IS NOT (NEW.id, NEW.source_id, NEW.external_id, NEW.stage, NEW.amount, NEW.currency, NEW.created_on, NEW.closed_at, NEW.is_open, NEW.is_won, NEW.deleted_at, NEW.pipeline_id)
BEGIN
  UPDATE deal_histories SET is_fresh = 0 WHERE is_fresh = 1;
END;
--> statement-breakpoint
CREATE TRIGGER deal_events_history_insert AFTER INSERT ON deal_events
BEGIN
  UPDATE deal_histories SET is_fresh = 0 WHERE is_fresh = 1;
END;
--> statement-breakpoint
CREATE TRIGGER deal_events_history_delete AFTER DELETE ON deal_events
BEGIN
  UPDATE deal_histories SET is_fresh = 0 WHERE is_fresh = 1;
END;
--> statement-breakpoint
CREATE TRIGGER deal_events_history_update AFTER UPDATE OF id, source_id, external_id, deal_id, field, old_value, new_value, happened_at, origin ON deal_events
WHEN (OLD.id, OLD.source_id, OLD.external_id, OLD.deal_id, OLD.field, OLD.old_value, OLD.new_value, OLD.happened_at, OLD.origin)
  IS NOT (NEW.id, NEW.source_id, NEW.external_id, NEW.deal_id, NEW.field, NEW.old_value, NEW.new_value, NEW.happened_at, NEW.origin)
BEGIN
  UPDATE deal_histories SET is_fresh = 0 WHERE is_fresh = 1;
END;
--> statement-breakpoint
CREATE TRIGGER stages_history_insert AFTER INSERT ON stages
BEGIN
  UPDATE deal_histories SET is_fresh = 0 WHERE is_fresh = 1;
END;
--> statement-breakpoint
CREATE TRIGGER stages_history_delete AFTER DELETE ON stages
BEGIN
  UPDATE deal_histories SET is_fresh = 0 WHERE is_fresh = 1;
END;
--> statement-breakpoint
CREATE TRIGGER stages_history_update AFTER UPDATE OF id, source_id, external_id, pipeline_id, name, is_open, is_won ON stages
WHEN (OLD.id, OLD.source_id, OLD.external_id, OLD.pipeline_id, OLD.name, OLD.is_open, OLD.is_won)
  IS NOT (NEW.id, NEW.source_id, NEW.external_id, NEW.pipeline_id, NEW.name, NEW.is_open, NEW.is_won)
BEGIN
  UPDATE deal_histories SET is_fresh = 0 WHERE is_fresh = 1;
END;
