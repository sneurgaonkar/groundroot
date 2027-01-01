// One call: who spoke, what was said, and the way to put things right or delete it.
import { useState } from "react";
import type { Returns } from "../../core/contract.ts";
import { call } from "../api.ts";
import { dayOf, number, plural } from "../format.ts";
import { Button, Dialog, ErrorNote, Load } from "../parts.tsx";
import { useSignedIn } from "../session.tsx";
import { useAction, useLoad } from "../use.ts";
import { Form } from "../form.tsx";
import { MatchDialog, type CallItem } from "./match.tsx";
import { WriteUpPart } from "./write-up.tsx";

type Transcript = NonNullable<Returns<"callDetail">["transcript"]>;
type Part = "read" | "customers" | "match" | "delete";

const time = (second: number) => `${Math.floor(second / 60)}:${String(second % 60).padStart(2, "0")}`;

export function CallDialog({ item, onChanged, onClose }: { item: CallItem; onChanged: () => Promise<unknown>; onClose: () => void }) {
  const { workspace, person, say } = useSignedIn();
  const [part, setPart] = useState<Part>("read");
  const [changes, setChanges] = useState(0);
  const detail = useLoad("callDetail", { params: { id: item.id } });
  const canEdit = person.role !== "reader";
  const now = detail.data?.call ?? item;
  const changed = async () => { setChanges((n) => n + 1); await Promise.all([detail.reload(), onChanged()]); };
  if (part === "match") return <MatchDialog item={now} onSaved={changed} onClose={() => setPart("read")} />;
  if (part === "delete") return <Delete item={now} onClose={() => setPart("read")} onDeleted={async () => { await onChanged(); say("The call and everything taken from it is deleted."); onClose(); }} />;
  return (
    <Dialog title={now.title} onClose={onClose}>
      <div className="wide stack">
        <p className="muted">{[dayOf(now.startedAt, workspace.timeZone), now.minutes !== null && plural(now.minutes, "minute"), now.source].filter(Boolean).join(" · ")}</p>
        <dl className="details">
          <div><dt>Company</dt><dd>{now.company?.name ?? "Not matched"}</dd></div>
          <div><dt>Deal</dt><dd>{now.deal?.name ?? (now.asks ? "Waiting for your answer" : "None")}</dd></div>
        </dl>
        {part === "read" && (detail.data?.transcript?.speakers.length ?? 0) > 0 && <WriteUpPart item={now} again={String(changes)} />}
        {part === "read" && (detail.data?.transcript?.speakers.length ?? 0) > 0 && <h3>What was said</h3>}
        <Load from={detail} name="the transcript" rows={5}>
          {({ transcript, call: { transcript: state } }) => transcript === null ? <p>Only owners and editors can read what was said. An owner can change that in Settings.</p>
            : transcript.speakers.length === 0 ? <p>{state === "gone" ? "The transcript was deleted, because it was older than your company keeps them. The call stays, with the quotes that were approved." : "There is no transcript for this call."}</p>
              : part === "customers" ? <Customers id={item.id} speakers={transcript.speakers} onClose={() => setPart("read")} onSaved={async () => { await changed(); setPart("read"); say("Saved. The call is read again."); }} />
                : <Words id={item.id} first={transcript} />}
        </Load>
        {part === "read" && (
          <div className="actions">
            <Button onClick={onClose}>Close</Button>
            {canEdit && <Button onClick={() => setPart("match")}>Change the company or deal</Button>}
            {canEdit && (detail.data?.transcript?.speakers.length ?? 0) > 0 && <Button onClick={() => setPart("customers")}>Change who the customers are</Button>}
            {canEdit && <Button kind="quiet" onClick={() => setPart("delete")}>Delete this call</Button>}
          </div>
        )}
      </div>
    </Dialog>
  );
}

function Words({ id, first }: { id: string; first: Transcript }) {
  const [more, setMore] = useState<Transcript[]>([]);
  const { busy, failure, run } = useAction();
  const last = more.at(-1) ?? first;
  return (
    <>
      <div className="paper">
        {[first, ...more].flatMap((part) => part.lines).map((line) => (
          <p key={line.position}><strong>{line.speaker}</strong>{line.isCustomer && " (customer)"}{line.startSecond !== null && <span className="muted"> {time(line.startSecond)}</span>}<br />{line.text}</p>
        ))}
      </div>
      {failure && <ErrorNote failure={failure} />}
      {last.after !== null && <div className="actions"><Button busy={busy} busyLabel="Loading…" onClick={() => void run(async () => {
        const next = await call("callDetail", { params: { id }, query: { after: String(last.after) } });
        if (next.transcript) setMore((old) => [...old, next.transcript!]);
      })}>Show more</Button></div>}
    </>
  );
}

function Customers({ id, speakers, onSaved, onClose }: { id: string; speakers: Transcript["speakers"]; onSaved: () => Promise<void>; onClose: () => void }) {
  const [picked, setPicked] = useState(() => new Set(speakers.filter((one) => one.isCustomer).map((one) => one.ref)));
  return (
    <Form submit="Save" busyLabel="Saving…" onCancel={onClose} onSubmit={async () => {
      await call("setCustomers", { params: { id }, body: { customers: [...picked] } });
      await onSaved();
    }}>
      <fieldset className="field">
        <legend>Who are the customers?</legend>
        <p className="hint">Only their words are counted and quoted. When you save, quotes from this call that nobody approved go away, and it is read again.</p>
        {speakers.map((one) => (
          <label key={one.ref} className="check"><input type="checkbox" checked={picked.has(one.ref)} onChange={(event) => setPicked((old) => { const next = new Set(old); if (event.target.checked) next.add(one.ref); else next.delete(one.ref); return next; })} />
            <span>{one.name}<span className="muted"> · {number(one.lines)} {one.lines === 1 ? "line" : "lines"}</span></span></label>
        ))}
      </fieldset>
    </Form>
  );
}

function Delete({ item, onDeleted, onClose }: { item: CallItem; onDeleted: () => Promise<void>; onClose: () => void }) {
  return (
    <Dialog title="Delete this call and everything taken from it?" onClose={onClose}>
      <Form submit="Delete the call" busyLabel="Deleting…" danger onCancel={onClose} onSubmit={async () => {
        await call("deleteCall", { params: { id: item.id } });
        await onDeleted();
      }}>
        <p><strong>{item.title}</strong></p>
        <p>Its transcript, its file and all its quotes go, the approved ones too. So do saved answers and drafts that repeat what the customers said on it. It doesn't come back with the next sync.</p>
        <p>This can't be undone. Backups made before today still hold it until they are replaced. {item.source} keeps its own copy, if it has one.</p>
      </Form>
    </Dialog>
  );
}
