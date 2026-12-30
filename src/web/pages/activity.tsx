import { useEffect, useState } from "react";
import type { Returns } from "../../core/contract.ts";
import { call, download } from "../api.ts";
import { zoneName } from "../choices.ts";
import { clock, dayOf, words } from "../format.ts";
import { Button, Empty, ErrorNote, Load, PageHead, Tag } from "../parts.tsx";
import { useSignedIn } from "../session.tsx";
import { useAction, useLoad } from "../use.ts";

type Event = Returns<"audit">["events"][number];

/** Each action as it reads when it worked, and after "Tried to". One that isn't here still shows, from its code. */
const ACTIONS: Record<string, [done: string, tried: string]> = {
  "setup": ["Set up the workspace", "set up the workspace"],
  "sign_in": ["Signed in", "sign in"],
  "sign_out": ["Signed out", "sign out"],
  "sign_out_everywhere": ["Signed out everywhere", "sign out everywhere"],
  "password.change": ["Changed their password", "change their password"],
  "two_step.on": ["Turned on two-step sign-in", "turn on two-step sign-in"],
  "two_step.off": ["Turned off two-step sign-in", "turn off two-step sign-in"],
  "two_step.codes": ["Made new backup codes", "make new backup codes"],
  "two_step.reset": ["Reset someone's two-step sign-in", "reset someone's two-step sign-in"],
  "invite.create": ["Made an invite link", "make an invite link"],
  "answer.save": ["Saved an answer from Ask", "save an answer from Ask"],
  "answer.delete": ["Deleted a saved answer", "delete a saved answer"],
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
  "audit.export": ["Exported the activity log", "export the activity log"],
  "fact.add": ["Added a draft fact", "add a fact"],
  "fact.edit": ["Edited a fact", "edit a fact"],
  "fact.approve": ["Approved a fact", "approve a fact"],
  "fact.retire": ["Retired a fact or set a draft aside", "retire a fact"],
  "fact.review": ["Confirmed that a fact is still right", "confirm a fact"],
  "decision.choose": ["Answered a question about the brain", "answer a question"],
  "decision.dismiss": ["Dismissed a question about the brain", "dismiss a question"],
  "document.save": ["Saved a document", "save a document"],
  "brain.export": ["Exported the brain", "export the brain"],
  "brain.import": ["Imported files into the brain", "import files into the brain"],
  "brain.website": ["Asked for facts from a website", "ask for facts from a website"],
  "platform_key.save": ["Saved the key for sign-ins", "save a key for sign-ins"],
  "connection.connect": ["Started connecting a tool", "connect a tool"],
  "connection.sign_in": ["Signed in to a tool", "sign in to a tool"],
  "connection.choose": ["Picked what a tool shares", "pick what a tool shares"],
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
function inWords({ action, result }: Event): string {
  const known = ACTIONS[action];
  if (!known) return words(action);
  return result === "ok" ? known[0] : `Tried to ${known[1]}`;
}

export default function Activity() {
  const first = useLoad("audit");
  const save = useAction();
  return (
    <>
      <PageHead title="Activity log" lead="Who signed in and who changed what. Nobody can edit it, owners included.">
        <Button busy={save.busy} busyLabel="Exporting…" onClick={() => void save.run(() => download("exportAudit", "groundroot-activity.csv"))}>Export all</Button>
      </PageHead>
      {save.failure && <ErrorNote failure={save.failure} />}
      <Load from={first} name="the activity log" rows={8}>
        {(data) => data.events.length === 0
          ? <Empty title="Nothing has happened yet">Sign-ins and changes show up here as they happen.</Empty>
          : <Events first={data} />}
      </Load>
    </>
  );
}

function Events({ first }: { first: Returns<"audit"> }) {
  const { workspace } = useSignedIn();
  const [pages, setPages] = useState([first]);
  const { busy, failure, run } = useAction();
  useEffect(() => setPages([first]), [first]);
  const before = pages.at(-1)!.before;

  const days = new Map<string, Event[]>();
  for (const event of pages.flatMap((page) => page.events)) {
    const day = dayOf(event.happenedAt, workspace.timeZone);
    days.set(day, [...(days.get(day) ?? []), event]);
  }
  const more = () => void run(async () => {
    const page = await call("audit", { query: { before: before! } });
    setPages((old) => [...old, page]);
  });

  return (
    <>
      <p className="muted">Times are in {zoneName(workspace.timeZone)} time.</p>
      {[...days].map(([day, events]) => (
        <section key={day} aria-label={day} className="day">
          <h2>{day}</h2>
          <ol className="events">
            {events.map((event) => (
              <li key={event.id}>
                <span className="event-time">{clock(event.happenedAt, workspace.timeZone)}</span>
                <span className="event-what">
                  {inWords(event)}
                  {event.targetKind === "module" && event.targetId && `: ${words(event.targetId)}`}
                  {event.result !== "ok" && <Tag tone="bad">{event.result === "refused" ? "Refused" : "Failed"}</Tag>}
                </span>
                <span className="muted">{event.actorName ?? "No signed-in person"}</span>
              </li>
            ))}
          </ol>
        </section>
      ))}
      {failure && <ErrorNote failure={failure} />}
      {before
        ? <div className="actions older"><Button busy={busy} busyLabel="Loading…" onClick={more}>Show older</Button></div>
        : <p className="muted older">That's everything.</p>}
    </>
  );
}
