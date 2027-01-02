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
  routine_limit: { status: 409, what: "It didn't run, because this routine had used up its limit for that day.", next: "It runs again the next day. To let it run more often, raise its limit." },
  routine_ai_limit: { status: 429, what: "It didn't run, because the AI's spending limit is used up for now.", next: "It runs again once the limit starts anew. To use the AI sooner, ask an owner to raise the limit in Cloudflare." },
  routine_ai_off: { status: 409, what: "It didn't run, because the AI is switched off here.", next: "An owner switches it on with a monthly limit in Cloudflare, in the setting AI_MONTHLY_LIMIT_USD. Rules work without it." },
  routine_ai_down: { status: 503, what: "The AI didn't answer in time, so nothing was written and nobody got anything.", next: "Nothing to do. It tries again the next time it is due." },
  routine_ai_unreadable: { status: 503, what: "The AI's plan didn't pass our checks, so it stopped there and nobody got anything.", next: "If that happens again, write the instruction in a simpler way, and look at what it may read." },
  routine_refused: { status: 409, what: "The instruction asks for something Groundroot doesn't do, such as a forecast, someone's private details or a change in a tool.", next: "Change the instruction. A routine can look things up and write about them." },
  routine_found_nothing: { status: 409, what: "It found nothing to write about, so nobody got a note.", next: "Nothing to do. If you expected something, look at what it may read." },
  routine_maker_gone: { status: 409, what: "It didn't run, because whoever it belongs to isn't here any more.", next: "Someone who wants to go on with it opens it, checks it and saves it. From then on it's theirs." },
  routine_maker_role: { status: 409, what: "It didn't run, because whoever it belongs to may no longer have routines.", next: "An owner or editor who wants to go on with it opens it, checks it and saves it. From then on it's theirs." },
  routine_not_yours: { status: 403, what: "Only whoever a routine belongs to can run it by hand, because it sees what their role sees.", next: "To make it yours, open it, check it and save it. Then run it." },
  routine_forgotten: { status: 409, what: "Someone was taken out of your data while it ran, so what it wrote was thrown away.", next: "Nothing to do. The next run leaves them out." },
  routine_no_result: { status: 404, what: "There is nothing to show for this run.", next: "Results are kept for up to 90 days. Run it again to get a new one." },
  automation_stopped: { status: 409, what: "It stopped partway, so we can't tell whether this one was done.", next: "Look in the place where it should be. It isn't tried again, so that nothing is done twice." },
});
