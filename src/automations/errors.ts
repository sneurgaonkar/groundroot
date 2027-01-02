import { NO_CHAT } from "../core/chat.ts";
import { defineErrors } from "../core/errors.ts";

/** Not a problem: a note that waits for the morning message. */
export const HELD = "automation_in_morning";
/** Nor these: its notes are on their way, or there was nobody left who wanted one. */
export const WAITS = "automation_waits", DROPPED = "automation_dropped";

export const AUTOMATION_ERRORS = defineErrors({
  automation_too_many: { status: 409, what: "There are 50 automations already, which is the most.", next: "Remove one you don't need, then add this one." },
  automation_waits: { status: 409, what: "Its note is on the way.", next: "Nothing to do. It goes out in working hours, together with others for the same place." },
  automation_dropped: { status: 409, what: "No note was sent, because nobody wanted it any more.", next: "Nothing to do. It was muted, turned off, or the deal was deleted." },
  automation_newer: { status: 409, what: "A newer version of Groundroot made this one, and this version can't run it.", next: "Ask whoever runs Groundroot for you to upgrade it." },
  automation_slack_silent: { status: 503, what: "Slack didn't answer, so we can't tell who would get it.", next: "Try again in a minute." },
  automation_changed: { status: 409, what: "Someone else changed this automation in the meantime.", next: "Reload the page and look at it again." },
  automation_exists: { status: 409, what: "You already have this automation.", next: "Find it in the list. If it is off, turn it on there." },
  automation_no_slack: { status: 409, what: `${NO_CHAT}, so the note wasn't sent.`, next: "Connect one under Connections. The next event sends a note again." },
  automation_no_owner: { status: 409, what: "Your CRM names no owner for this one, so nobody got the note.", next: "Give it an owner in your CRM, or pick another place for the note." },
  automation_owner_unknown: { status: 409, what: "The owner in your CRM has no account here that we know of, so nobody got the note.", next: "An owner can say who is who under Follow-ups, or invite them under People." },
  automation_no_person: { status: 409, what: "Nobody here gets this note any more.", next: "Pick someone else, or another place." },
  automation_no_list: { status: 503, what: "Slack didn't answer, so your channels aren't listed.", next: "Try again in a minute." },
  automation_write_off: { status: 409, what: "The Write page is switched off, so no draft was started.", next: "Switch Write on in Settings, or remove this automation. The next event starts a draft again." },
  automation_slack_busy: { status: 503, what: "Your team's chat didn't take notes just then, so this one wasn't sent.", next: "Nothing to do. The next event sends a note of its own." },
  automation_daily_limit: { status: 409, what: "This automation had already acted as often as it may that day, so it left this one out.", next: "If that happens often, raise the amount or remove the automation." },
  automation_in_morning: { status: 409, what: "This one waits for the morning message.", next: "Nothing to do. It goes to your team's chat at 8 AM." },
  automation_morning_off: { status: 409, what: "It waited for the morning message, which was then turned off, so no note was sent.", next: "Nothing to do. The next event sends a note of its own." },
  automation_stopped: { status: 409, what: "It stopped partway, so we can't tell whether this one was done.", next: "Look in the place where it should be. It isn't tried again, so that nothing is done twice." },
});
