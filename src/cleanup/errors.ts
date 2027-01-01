// What people read when a change can't be made, or wasn't.
import { defineErrors } from "../core/errors.ts";

export const CLEANUP_ERRORS = defineErrors({
  // Before anything leaves
  cleanup_off: { status: 409, what: "Groundroot may not change anything in this tool right now.", next: "An owner can allow it on the Clean-up page. Nothing was changed." },
  cleanup_no_tool: { status: 409, what: "Changes work only for HubSpot when it is connected with a key, and not for Salesforce, Attio, Pipedrive or another CRM.", next: "Connect HubSpot with a key under Connections, then come back." },
  cleanup_list_changed: { status: 409, what: "Something on this list changed while you were looking at it, so nothing was approved.", next: "Look at the list as it is now, and approve again." },
  cleanup_nothing_to_undo: { status: 409, what: "There is nothing left to undo here.", next: "Reload the page to see how each record stands." },
  cleanup_too_many: { status: 409, what: "There are more than 100 changes in this batch, so none were made.", next: "Approve 100 or fewer at a time." },
  // The second key
  cleanup_same_key: { status: 400, what: "That is the key that Groundroot already reads with.", next: "Make a second service key in HubSpot. Then you can take away the right to change things without stopping your numbers." },
  cleanup_key_wrong: { status: 409, what: "HubSpot didn't accept the key for changes.", next: "In HubSpot, open Development, then Keys, then Service keys, and copy the key again. Then allow changes again on the Clean-up page." },
  cleanup_key_scope: { status: 409, what: "The key for changes isn't allowed to change deals.", next: "In HubSpot, edit that service key and add the scopes crm.objects.deals.read and crm.objects.deals.write. Then try again." },
  cleanup_other_account: { status: 409, what: "That key can't see the deals that Groundroot has, so it may belong to another HubSpot account.", next: "Make the key in the same HubSpot account that is connected under Connections." },
  cleanup_no_deals: { status: 409, what: "No deal has come in from HubSpot yet, so we can't check that the key belongs to the same account.", next: "Wait until the first sync has finished, then try again." },
  // What is noted next to one record
  cleanup_changed_meanwhile: { status: 409, what: "Someone changed this deal in HubSpot after Groundroot last read it, so it was left alone.", next: "It comes back to the list after the next sync if it still needs attention." },
  cleanup_changed_since: { status: 409, what: "Someone changed this date in HubSpot after Groundroot did, so the old one wasn't put back.", next: "Open the deal in HubSpot and decide which date is right." },
  cleanup_gone: { status: 409, what: "This deal isn't in HubSpot any more.", next: "Nothing to do. It leaves Groundroot with the next full sync." },
  cleanup_refused: { status: 409, what: "HubSpot didn't accept this change.", next: "Open the deal in HubSpot and change it there. HubSpot then says what is in the way." },
  cleanup_stopped: { status: 409, what: "It was stopped before it left. Nothing was changed.", next: "Put it back on the list to approve it again." },
  cleanup_too_old: { status: 409, what: "More than an hour passed after the approval, so nothing was changed.", next: "Put it back on the list to approve it again." },
  cleanup_approver: { status: 409, what: "Whoever approved this may not approve changes any more, so nothing was changed.", next: "Put it back on the list, so that someone else can look at it." },
  cleanup_unknown: { status: 409, what: "HubSpot stopped answering, so we can't tell whether this change arrived.", next: "Open the deal in HubSpot to see. Undo puts the old date back if the change did arrive." },
  cleanup_undo_unknown: { status: 409, what: "HubSpot stopped answering, so we can't tell whether the old date is back.", next: "Press Undo again. Groundroot looks first, and only does what is still needed." },
  cleanup_no_answer: { status: 409, what: "HubSpot didn't answer several times in a row, so nothing was changed.", next: "Put it back on the list, and approve it again later." },
  cleanup_daily_limit: { status: 409, what: "HubSpot's limit of requests for today is used up, so this wasn't done.", next: "Try again tomorrow." },
  cleanup_not_started: { status: 503, what: "The changes are approved, but the work couldn't be started.", next: "It starts by itself within 15 minutes. You can also stop it." },
});
