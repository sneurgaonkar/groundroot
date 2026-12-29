CREATE INDEX `audit_events_actor` ON `audit_events` (`actor_id`,`happened_at`);--> statement-breakpoint
CREATE INDEX `calls_deal` ON `calls` (`deal_id`);--> statement-breakpoint
CREATE INDEX `leads_company` ON `leads` (`company_id`);--> statement-breakpoint
CREATE INDEX `meetings_company` ON `meetings` (`company_id`);--> statement-breakpoint
CREATE INDEX `quotes_utterance` ON `quotes` (`utterance_id`);