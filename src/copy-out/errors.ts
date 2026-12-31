import { defineErrors } from "../core/errors.ts";

defineErrors({
  copy_same_key: { status: 409, what: "This service account already reads for Groundroot, so its key can't also be used to copy out.", next: "In Google Cloud, make a service account of its own for the copy, and use the key of that one." },
  copy_key_reads: { status: 409, what: "This service account is the one that copies to your BigQuery, so it can't also read.", next: "In Google Cloud, make another service account for reading, and use the key of that one." },
  copy_no_access: { status: 409, what: "Google didn't let the service account do that.", next: "In Google Cloud, under IAM, give it the role BigQuery User on its own project. If the dataset's name is in use already, choose another. Then try again in a minute." },
  copy_dataset_taken: { status: 409, what: "A dataset with this name is there already, and this Groundroot didn't make it.", next: "Choose another name. Groundroot makes the dataset itself and never writes to one it didn't make." },
  copy_table_taken: { status: 409, what: "The dataset holds a table that Groundroot didn't make, under a name that it needs. So nothing was copied.", next: "In BigQuery, move or rename that table. Groundroot never replaces a table it didn't make." },
  copy_dataset_gone: { status: 409, what: "The dataset isn't in BigQuery any more.", next: "If someone deleted it on purpose, turn the copy off. If not, turn it off and on again, and Groundroot makes a new one." },
  copy_other_project: { status: 409, what: "This key belongs to another Google Cloud project than the dataset.", next: "Use a key from the same project. To move the copy to another project, turn it off first." },
  copy_other_place: { status: 409, what: "The dataset is in another place than the one you picked, and Google can't move it.", next: "Pick the place it is in, or choose another name." },
  copy_refused: { status: 409, what: "BigQuery didn't accept the copy.", next: "The last good copy is still there. Try again. If it keeps happening, check for an update of Groundroot." },
  copy_too_slow: { status: 409, what: "BigQuery took longer than half an hour for one table.", next: "Nothing to do yet: Groundroot tries again by itself. The last good copy is still there." },
  copy_no_answer: { status: 503, what: "BigQuery didn't answer in time.", next: "Nothing to do yet: Groundroot tries again by itself." },
  copy_unsteady: { status: 503, what: "The upload to BigQuery broke off several times.", next: "Nothing to do yet: Groundroot tries again by itself. The last good copy is still there." },
  copy_changed: { status: 409, what: "The copy was changed or asked for again while it ran.", next: "Nothing to do: Groundroot starts it again by itself." },
  copy_lost_lock: { status: 409, what: "Another run took over this copy.", next: "Nothing to do: the other one goes on." },
  copy_not_started: { status: 503, what: "The copy couldn't be started just now.", next: "Nothing to do: Groundroot tries again within 15 minutes." },
  copy_state_changed: { status: 409, what: "Someone else changed the copy a moment ago, so yours wasn't saved.", next: "Reload the page and look at how it is now." },
});
