// Ready-made automations. Each opens in the builder with everything filled in
// but the places that only the team knows. One more comes with its data: a
// renewal 90 days away (#109).
import type { Place, Rule, Step, When } from "../core/api/automations.ts";
import { textFor } from "./words.ts";

/** A place or a value that someone still has to pick. */
export const PICK_CHANNEL: Place = { to: "channel", id: "", label: "" };
const note = (when: When, to: Place, after: number | null = null): Step => ({ do: "note", after, to, text: textFor(when, false), names: false });
const ready = (id: string, about: string, title: string, when: When, steps: readonly [to: Place, after?: number][], more: Partial<Rule> = {}): { id: string; about: string; rule: Rule } =>
  ({ id, about, rule: { title, when, days: null, move: null, at: null, only: [], anytime: false, steps: steps.map(([to, after]) => note(when, to, after)), ...more } });
const OWNER: Place = { to: "owner" };

export const READY = [
  ready("quiet", "Its owner hears of it, and a channel a week later if nothing has happened.", "Large deals gone quiet", "deal_quiet", [[OWNER], [PICK_CHANNEL, 7]], { days: 14, only: [{ about: "amount_from", value: 10_000 }] }),
  ready("close-passed", "Its owner is asked for a new date.", "Close date has passed", "deal_close_passed", [[OWNER]]),
  ready("no-meeting", "A week after the last meeting, its owner hears that no other is booked.", "No next meeting", "deal_no_meeting", [[OWNER]], { days: 7 }),
  ready("large-forward", "A channel sees when a large deal gets closer.", "Large deal moves forward", "deal_moved", [[PICK_CHANNEL]], { move: "forward", only: [{ about: "amount_from", value: 25_000 }] }),
  ready("large-back", "A channel sees when a large deal falls back.", "Large deal moves back", "deal_moved", [[PICK_CHANNEL]], { move: "back", only: [{ about: "amount_from", value: 25_000 }] }),
  ready("large-won", "Good news for a channel.", "Large deal is won", "deal_moved", [[PICK_CHANNEL]], { move: "won", only: [{ about: "amount_from", value: 25_000 }] }),
  ready("large-lost", "A channel sees when a large deal is lost.", "Large deal is lost", "deal_moved", [[PICK_CHANNEL]], { move: "lost", only: [{ about: "amount_from", value: 25_000 }] }),
  ready("lead", "Its owner hears of it, and a channel a day later if nobody has answered.", "New lead waits too long", "lead_waiting", [[OWNER], [PICK_CHANNEL, 1]]),
  ready("no-owner", "A channel hears how many came in, with a link to who could take them.", "New leads nobody owns", "lead_unowned", [[PICK_CHANNEL]]),
  ready("competitor", "Its owner hears of it the first time, with a link to the plan for the deal.", "Competitor on an open deal", "competitor_named", [[OWNER]]),
  ready("guest", "Whoever held the meeting is reminded to write.", "Guest didn't come", "guest_missed", [[OWNER]]),
  ready("email", "The owner is told that a customer waits.", "Customer's email waits", "email_waiting", [[OWNER]]),
  ready("ad-spend", "Your marketing channel hears when a campaign costs more than its plan.", "Ad spend over plan", "ad_spend_over", [[PICK_CHANNEL]]),
  ready("no-leads", "Your marketing channel hears when a running campaign brings nothing for a week.", "Campaign without leads", "campaign_no_leads", [[PICK_CHANNEL]]),
  ready("unusual", "A channel hears when last week's number is well above or below its usual level.", "Number far from usual", "standout", [[PICK_CHANNEL]]),
  ready("weekly-list", "Every Monday at 9, each owner gets their own.", "Weekly list of quiet deals", "quiet_list", [[OWNER]], { days: 14, at: { weekday: 1, clock: "09:00" } }),
] as const;
