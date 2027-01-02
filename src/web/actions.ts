// The activity log in plain words. test/audit.test.ts fails for an action without them.
import { callsActions } from "../core/api/calls.ts";
import { voicesActions } from "../core/api/voices.ts";
import { reviewActions } from "../core/api/review.ts";
import { leadershipActions } from "../core/api/leadership.ts";
import { accountListsActions } from "../core/api/account-lists.ts";
import { newsActions } from "../core/api/news.ts";
import { accountsActions } from "../core/api/accounts.ts";
import { followupsActions } from "../core/api/followups.ts";
import { writeActions } from "../core/api/write.ts";
import { campaignsActions } from "../core/api/campaigns.ts";
import { eventsActions } from "../core/api/events.ts";
import { listsActions } from "../core/api/lists.ts";
import { outreachActions } from "../core/api/outreach.ts";
import { groupsActions } from "../core/api/groups.ts";
import { answersActions } from "../core/api/answers.ts";
import { linksActions } from "../core/api/links.ts";
import { signalsActions } from "../core/api/signals.ts";
import { cleanupActions } from "../core/api/cleanup.ts";
import { copyOutActions } from "../core/api/copy-out.ts";
import { learnActions } from "../core/api/learn.ts";
import { automationsActions } from "../core/api/automations.ts";
import { routinesActions } from "../core/api/routines.ts";
import { assistantActions } from "../core/api/assistant.ts";
import { askActions } from "../core/api/ask.ts";
import { syncingActions } from "../core/api/syncing.ts";
import { opsActions } from "../core/api/ops.ts";

/** Each action as it reads when it worked, and after "Tried to". One that isn't here still shows, from its code. */
export const ACTIONS: Record<string, [done: string, tried: string]> = {
  ...callsActions,
  ...syncingActions,
  ...voicesActions,
  ...reviewActions,
  ...leadershipActions,
  ...accountsActions, ...accountListsActions, ...newsActions,
  ...followupsActions,
  ...writeActions,
  ...campaignsActions,
  ...listsActions,
  ...eventsActions,
  ...outreachActions,
  ...groupsActions,
  ...answersActions,
  ...linksActions,
  ...signalsActions,
  ...cleanupActions,
  ...copyOutActions,
  ...learnActions,
  ...automationsActions,
  ...routinesActions,
  ...assistantActions,
  ...askActions,
  ...opsActions,
  "setup": ["Set up the workspace", "set up the workspace"],
  "sign_in": ["Signed in", "sign in"],
  "sign_out": ["Signed out", "sign out"],
  "sign_out_everywhere": ["Signed out everywhere", "sign out everywhere"],
  "session.end": ["Signed out one of their devices", "sign out one of their devices"],
  "person.sign_out": ["Signed someone out everywhere", "sign someone out everywhere"],
  "password.change": ["Changed their password", "change their password"],
  "two_step.on": ["Turned on two-step sign-in", "turn on two-step sign-in"],
  "two_step.off": ["Turned off two-step sign-in", "turn off two-step sign-in"],
  "two_step.codes": ["Made new backup codes", "make new backup codes"],
  "two_step.reset": ["Reset someone's two-step sign-in", "reset someone's two-step sign-in"],
  "invite.create": ["Made an invite link", "make an invite link"],
  "invite.cancel": ["Canceled a link", "cancel a link"],
  "invite.accept": ["Joined with an invite", "join with an invite"],
  "reset_link.create": ["Made a password reset link", "make a password reset link"],
  "password.reset": ["Set a new password with a reset link", "use a password reset link"],
  "role.change": ["Changed someone's role", "change someone's role"],
  "person.remove": ["Removed someone", "remove someone"],
  "settings.change": ["Changed workspace settings", "change workspace settings"],
  "module.switch": ["Turned a module on or off", "turn a module on or off"],
  "backup.start": ["Started a backup", "start a backup"],
  "backup.finish": ["Finished a backup", "finish a backup"],
  "backup.download": ["Downloaded a backup", "download a backup"],
  "backup.restore": ["Restored a backup", "restore a backup"],
  "backup.restore_checked": ["Confirmed who is forgotten after a restore", "confirm who is forgotten after a restore"],
  "export.start": ["Started an export of everything", "start an export of everything"],
  "export.finish": ["Finished an export of everything", "finish an export of everything"],
  "export.download": ["Downloaded an export of everything", "download an export of everything"],
  "person.forget": ["Forgot a person", "forget a person"],
  "workspace.delete": ["Deleted everything", "delete everything"],
  "workspace.delete_finish": ["Finished deleting everything", "finish deleting everything"],
  "audit.export": ["Exported the activity log", "export the activity log"],
  "price_calculator.share": ["Changed whether the price calculator may be shown to customers", "change whether the price calculator may be shown to customers"],
  "fact.add": ["Added a draft fact", "add a fact"],
  "fact.edit": ["Edited a fact", "edit a fact"],
  "fact.approve": ["Approved a fact", "approve a fact"],
  "fact.retire": ["Retired a fact or set a draft aside", "retire a fact"],
  "fact.review": ["Confirmed that a fact is still right", "confirm a fact"],
  "change.accept": ["Accepted a suggested change to the brain", "accept a suggested change"],
  "change.reject": ["Turned down a suggested change to the brain", "turn down a suggested change"],
  "decision.choose": ["Answered a question about the brain", "answer a question"],
  "decision.dismiss": ["Dismissed a question about the brain", "dismiss a question"],
  "document.save": ["Saved a document", "save a document"],
  "brain.export": ["Exported the brain", "export the brain"],
  "brain.import": ["Imported files into the brain", "import files into the brain"],
  "brain.website": ["Asked for facts from a website", "ask for facts from a website"],
  "platform_key.save": ["Saved the key for sign-ins", "save a key for sign-ins"],
  "connection.connect": ["Started connecting a tool", "connect a tool"],
  "connection.sign_in": ["Signed in to a tool", "sign in to a tool"],
  "connection.notice": ["Posted the notice in a Slack channel", "post the notice in a Slack channel"],
  "connection.choose": ["Picked what a tool shares", "pick what a tool shares"],
  "connection.reload_days": ["Changed how many days a tool reads again", "change how many days a tool reads again"],
  "connection.activity_text": ["Chose for which activity to copy what was written", "choose for which activity to copy what was written"],
  "connection.activity": ["Chose which activity to copy from a CRM", "choose which activity to copy"],
  "connection.sync": ["Started an update from a tool", "start an update from a tool"],
  "connection.disconnect": ["Disconnected a tool", "disconnect a tool"],
  "connection.delete": ["Asked to delete a tool's data", "delete a tool's data"],
  "connection.test_note": ["Sent a test note", "send a test note"],
  "upload.file": ["Uploaded a file", "upload a file"],
  "upload.import": ["Imported a file", "import a file"],
  "source.delete": ["Finished deleting a tool's data", "delete a tool's data"],
  "sample.load": ["Loaded the sample company", "load the sample company"],
  "sample.remove": ["Removed the sample company", "remove the sample company"],
};
