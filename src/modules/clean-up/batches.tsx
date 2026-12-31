import { useState } from "react";
import type { Batch, Shown } from "../../cleanup/shapes.ts";
import { call } from "../../web/api.ts";
import { day, plural, when } from "../../web/format.ts";
import { Icon } from "../../web/icons.tsx";
import { Button, Confirm, ErrorNote, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useAction } from "../../web/use.ts";
import { RecordName, useCleanUp } from "./shared.tsx";
import { Sort } from "./suggestions.tsx";
import { nameOf, ORDER, STATES } from "./words.ts";

/** What is on its way comes first on the page. What is over comes after the suggestions. */
export function Batches({ running }: { running: boolean }) {
  const { body: { batches } } = useCleanUp();
  const mine = batches.filter((batch) => batch.running === running);
  if (mine.length === 0) return null;
  return running
    ? <Section title="Changing now" id="running" note="You can leave this page. The work goes on.">{mine.map((batch) => <One key={batch.id} batch={batch} />)}<Stop /></Section>
    : <Section title="Changes made" id="changes" note="The last few batches. Groundroot keeps the old dates, so you can undo any of these.">{mine.map((batch) => <One key={batch.id} batch={batch} />)}</Section>;
}

function Stop() {
  const { refresh } = useCleanUp();
  const { say } = useSignedIn();
  const { busy, failure, run } = useAction();
  return (
    <>
      {failure && <ErrorNote failure={failure} />}
      <div className="actions"><Button busy={busy} busyLabel="Stopping…" onClick={() => void run(async () => { await call("stopChanges"); say("Stopped. What had already changed is listed, and you can undo it."); await refresh(); })}>Stop what hasn't changed yet</Button></div>
    </>
  );
}

function One({ batch }: { batch: Batch }) {
  const { workspace } = useSignedIn();
  const [undoing, setUndoing] = useState<Shown[] | null>(null);
  const rows = ORDER.flatMap((state) => batch.rows.filter((row) => row.state === state));
  const canUndo = rows.filter((row) => row.canUndo);
  const back = rows.filter(({ state }) => state === "not_changed");
  const undo = canUndo.length === 1 ? "Undo this change" : `Undo all ${canUndo.length}`;
  const named = when(batch.at, workspace.timeZone);
  return (
    <div className="batch stack">
      <div>
        <h3>{named}{batch.by && <span className="muted"> by {batch.by}</span>}</h3>
        <p className="tool-state">
          {ORDER.map((state) => ({ state, n: rows.filter((row) => row.state === state).length })).filter(({ n }) => n > 0).map(({ state, n }) => <Tag key={state} tone={STATES[state][0]}>{STATES[state][1]}: {n}</Tag>)}
        </p>
      </div>
      <details className="more" open={rows.some(({ problem }) => problem !== null) || rows.length <= 3}>
        <summary>{plural(rows.length, "deal")}, old and new dates</summary>
        <ul className="rows">
          {rows.map((row) => (
            <li key={row.id}>
              <div className="row-main">
                <span className="row-title"><RecordName record={row.records[0]!} /></span>
                <span className="old-new"><span className="old">{row.old ? day(row.old) : "No date"}</span><Icon name="to" size={14} /><span className="hidden"> to </span><span className="new">{row.next ? day(row.next) : "no date"}</span></span>
                {row.problem && <span className="muted">{row.problem.what} {row.problem.next}</span>}
              </div>
              <div className="row-aside">
                <Tag tone={STATES[row.state][0]}>{STATES[row.state][1]}</Tag>
                {row.canUndo && row.state !== "undoing" && !batch.running && rows.length > 1 && <Button kind="quiet" label={`Undo: ${nameOf(row)}`} onClick={() => setUndoing([row])}>Undo</Button>}
              </div>
            </li>
          ))}
        </ul>
      </details>
      <div className="actions">
        {canUndo.length > 0 && <Button label={`${undo}: ${named}`} onClick={() => setUndoing(canUndo)}>{undo}</Button>}
        {!batch.running && back.length > 0 && <Sort ids={back.map(({ id }) => id)} as="open" name={named}>{`Put ${back.length} back on the list`}</Sort>}
      </div>
      {undoing && <Undo rows={undoing} onClose={() => setUndoing(null)} />}
    </div>
  );
}

function Undo({ rows, onClose }: { rows: Shown[]; onClose: () => void }) {
  const { refresh } = useCleanUp();
  const { say } = useSignedIn();
  const [row] = rows;
  return (
    <Confirm title={rows.length === 1 ? `Undo the change to ${nameOf(row!)}?` : `Undo ${rows.length} changes?`} yes="Put the old dates back" busyLabel="Starting…" onClose={onClose} onYes={async () => {
      try {
        await call("undoChanges", { body: { ids: rows.map(({ id }) => id) } });
        say("Groundroot is putting the old dates back.");
      } finally {
        await refresh();
      }
    }}>
      <p>Each deal gets the exact close date it had before. If someone changed the date after that, it stays as they left it.</p>
    </Confirm>
  );
}
