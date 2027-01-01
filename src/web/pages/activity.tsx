import { useEffect, useState } from "react";
import type { Returns } from "../../core/contract.ts";
import { ACTIONS } from "../actions.ts";
import { call, download } from "../api.ts";
import { zoneName } from "../choices.ts";
import { clock, dayOf, words } from "../format.ts";
import { Button, Empty, ErrorNote, Load, PageHead, Tag } from "../parts.tsx";
import { useSignedIn } from "../session.tsx";
import { useAction, useLoad } from "../use.ts";

type Event = Returns<"audit">["events"][number];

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
          ? <Empty icon="/activity" title="Nothing has happened yet">Sign-ins and changes show up here as they happen.</Empty>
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
      <p className="muted log-zone">Times are in {zoneName(workspace.timeZone)} time.</p>
      {[...days].map(([day, events]) => (
        <section key={day} aria-label={day} className="log-day">
          <h2>{day}</h2>
          <ol className="log">
            {events.map((event) => (
              <li key={event.id}>
                <span className="event-time">{clock(event.happenedAt, workspace.timeZone)}</span>
                <span className="event-what">
                  {inWords(event)}
                  {event.targetKind === "module" && event.targetId && `: ${words(event.targetId)}`}
                  {event.result !== "ok" && <Tag tone="bad">{event.result === "refused" ? "Refused" : "Failed"}</Tag>}
                </span>
                <span className="log-who">{event.actorName ?? "No signed-in person"}</span>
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
