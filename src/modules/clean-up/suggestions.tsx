import { useState } from "react";
import { MOST_AT_ONCE } from "../../core/api/cleanup.ts";
import type { ProposalKind } from "../../cleanup/kinds.ts";
import type { Shown } from "../../cleanup/shapes.ts";
import { call, checkFields } from "../../web/api.ts";
import { Field, Form } from "../../web/form.tsx";
import { day, number, plural } from "../../web/format.ts";
import { Icon } from "../../web/icons.tsx";
import { Button, Dialog, Empty, ErrorNote, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useAction } from "../../web/use.ts";
import { RecordName, useCleanUp } from "./shared.tsx";
import { KINDS, nameOf, STATES } from "./words.ts";

const FIRST = 5;

export function Suggestions() {
  const { body: { counts, open, tool }, refresh } = useCleanUp();
  const { say } = useSignedIn();
  const { busy, failure, run } = useAction();
  const look = <Button busy={busy} busyLabel="Looking…" onClick={() => void run(async () => {
    const { added } = await call("lookAgain");
    say(added === 0 ? "Nothing new was found." : `${plural(added, "new suggestion")} found.`);
    await refresh();
  })}>Look again now</Button>;
  if (counts.length === 0) return (
    <>
      {failure && <ErrorNote failure={failure} />}
      <Empty icon="good" title="Nothing to clean up right now" action={look}>Every morning, Groundroot looks for deals that went quiet, dates that have passed and records that are there twice. What it finds is listed here. Nothing changes until you say so.</Empty>
    </>
  );
  return (
    <>
      <div className="strip">
        <span className="tile"><Icon name="safe" size={20} /></span>
        <div className="strip-text">
          <p className="row-title">Nothing changes until you approve it</p>
          <p className="muted">{tool?.writes ? "Then Groundroot changes the close date in HubSpot, nothing else, and you can undo it." : "Groundroot only lists what it finds. It can't change anything in your CRM."} It looks every morning.</p>
        </div>
        <div className="actions">{look}</div>
      </div>
      {failure && <ErrorNote failure={failure} />}
      {counts.map(({ kind, n }) => <Kind key={kind} kind={kind} total={n} rows={open.filter((row) => row.kind === kind)} />)}
    </>
  );
}

function Kind({ kind, total, rows }: { kind: ProposalKind; total: number; rows: Shown[] }) {
  const { body: { tool } } = useCleanUp();
  const { title, note } = KINDS[kind];
  const [all, setAll] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [reviewing, setReviewing] = useState(false);
  const shown = all ? rows : rows.slice(0, FIRST);
  const able = rows.filter(({ canChange }) => canChange);
  const chosen = able.filter(({ id }) => picked.has(id));
  const pick = (id: string, on: boolean) => setPicked((old) => { const next = new Set(old); if (on) next.add(id); else next.delete(id); return next; });
  const date = kind === "stale_deal" || kind === "late_close_date" || kind === "no_close_date";
  return (
    <Section title={title} id={kind} note={note} aside={able.length > 0 && (
      <div className="actions">
        {chosen.length > 0 && <Button kind="quiet" onClick={() => setPicked(new Set())}>Pick none</Button>}
        <Button kind="main" onClick={() => { if (chosen.length === 0) setPicked(new Set(able.map(({ id }) => id))); setReviewing(true); }}>
          {chosen.length === 0 ? `Set new dates for ${able.length === 1 ? "it" : `all ${able.length}`}` : `Set new dates for ${chosen.length}`}
        </Button>
      </div>
    )}>
      {rows.every(({ sample }) => sample) && <p className="muted">From the sample company, so there is nothing to change.</p>}
      {date && able.length === 0 && tool && !tool.writes && <p className="muted">You can change these in HubSpot, or <a href="#permission">let Groundroot change close dates for you</a>.</p>}
      <ul className="tidy">{shown.map((row) => <Suggestion key={row.id} row={row} picked={picked.has(row.id)} pick={pick} />)}</ul>
      {rows.length > FIRST && <div><Button onClick={() => setAll(!all)} expanded={all}>{all ? "Show fewer" : `Show all ${rows.length}`}</Button></div>}
      {total > rows.length && <p className="muted">These are the first {rows.length} of {number(total)}. The others follow as you work through them.</p>}
      {reviewing && chosen.length > 0 && <Review rows={chosen} onClose={() => setReviewing(false)} onDone={() => setPicked(new Set())} />}
    </Section>
  );
}

function Suggestion({ row, picked, pick }: { row: Shown; picked: boolean; pick: (id: string, on: boolean) => void }) {
  const name = nameOf(row);
  return (
    <li className={picked ? "picked" : undefined}>
      {row.canChange && <label className="check pick"><input type="checkbox" checked={picked} onChange={(event) => pick(row.id, event.target.checked)} /><span className="hidden">Pick {name}</span></label>}
      <div className="tidy-text">
        {row.records.length === 1 ? row.records.map((record, n) => <p key={n}><span className="row-title"><RecordName record={record} /></span>{record.detail && <span className="muted"> {record.detail}</span>}</p>) : (
          <div className="twins">
            {row.records.map((record, n) => <p key={n}><span className="muted">{n === 0 ? "The newer one" : "The older one"}</span> <span className="row-title"><RecordName record={record} /></span>{record.detail && <span className="muted"> {record.detail}</span>}</p>)}
          </div>
        )}
        <p className="muted">{row.why}</p>
        {row.next && <p>Missing website: <strong>{row.next}</strong></p>}
      </div>
      <div className="actions"><Sort ids={[row.id]} as="done" name={name} /><Sort ids={[row.id]} as="left_out" name={name} /></div>
    </li>
  );
}

const SORT = {
  done: ["I fixed it", "Marked as fixed."], left_out: ["It's fine", "Left out. It comes back only if the record changes."], open: ["Put back", "Back on the list."],
} as const;
export function Sort({ ids, as, name, children }: { ids: string[]; as: keyof typeof SORT; name: string; children?: string }) {
  const { refresh } = useCleanUp();
  const { say } = useSignedIn();
  const { busy, failure, run } = useAction();
  const [label, done] = SORT[as];
  return (
    <>
      <Button kind="quiet" label={`${children ?? label}: ${name}`} busy={busy} busyLabel="Saving…" onClick={() => void run(async () => { await call("sortProposals", { body: { ids, as } }); say(done); await refresh(); })}>{children ?? label}</Button>
      {failure && <ErrorNote failure={failure} />}
    </>
  );
}

/** Old and new next to each other, and nothing leaves before the button at the end. */
function Review({ rows, onClose, onDone }: { rows: Shown[]; onClose: () => void; onDone: () => void }) {
  const { body: { today }, refresh } = useCleanUp();
  const { say } = useSignedIn();
  // What was picked when the dialog opened. A refresh behind it changes nothing in here.
  const [list] = useState(() => rows.slice(0, MOST_AT_ONCE));
  const [dates, setDates] = useState<Record<string, string>>({});
  const count = plural(list.length, "deal");
  return (
    <Dialog title={`New close dates for ${count}`} onClose={onClose}>
      <Form submit={`Change ${count} in HubSpot`} busyLabel="Approving…" onCancel={onClose} onSubmit={async () => {
        const missing = list.flatMap(({ id }, n) => (dates[id] ? [] : [[`changes.${n}.to`, "Enter a day."] as const]));
        if (missing.length > 0) throw checkFields(Object.fromEntries(missing));
        try {
          await call("approveChanges", { body: { changes: list.map(({ id, old }) => ({ id, was: old, to: dates[id]! })) } });
        } finally {
          await refresh(); // Even a refusal can mean that the list has changed.
        }
        say(`Approved. Groundroot is changing ${count} in HubSpot now.`);
        onDone();
        onClose();
      }}>
        <div className="wide stack new-dates">
          <ul className="what-happens">
            <li><Icon name="good" size={16} />Groundroot changes the close date and nothing else.</li>
            <li><Icon name="good" size={16} />It skips any deal that someone has changed meanwhile.</li>
            <li><Icon name="good" size={16} />It keeps the old dates, so that you can undo it.</li>
          </ul>
          {list.length > 1 && (
            <Field name="every" type="date" label="One date for all of them" hint="Or enter a date for each deal below." min={today} onChange={(event) => { const to = event.target.value; if (to) setDates(Object.fromEntries(list.map(({ id }) => [id, to]))); }} />
          )}
          <ul className="before-after">
            {list.map((row, n) => (
              <li key={row.id}>
                <span className="row-title">{nameOf(row)}</span>
                <span className="was">Now: {row.old ? day(row.old) : "no date"}</span>
                <Icon name="to" size={16} />
                <Field name={`changes.${n}.to`} type="date" label="New date" aria-label={`New date for ${nameOf(row)}`} min={today} value={dates[row.id] ?? ""} onChange={(event) => { const to = event.target.value; setDates((old) => ({ ...old, [row.id]: to })); }} />
              </li>
            ))}
          </ul>
        </div>
      </Form>
    </Dialog>
  );
}

/** What someone marked as fixed or fine, in case that was a mistake. */
export function Sorted() {
  const { body: { sorted } } = useCleanUp();
  if (sorted.length === 0) return null;
  return (
    <Section title="Dealt with by you" id="sorted" note="What you marked as fixed, or as fine the way it is.">
      <details className="more">
        <summary>Show the last {sorted.length}</summary>
        <ul className="rows">
          {sorted.map((row) => (
            <li key={row.id}>
              <div className="row-main"><span className="row-title">{nameOf(row)}</span><span className="muted">{KINDS[row.kind].title}</span></div>
              <div className="row-aside"><Tag tone={STATES[row.state][0]}>{STATES[row.state][1]}</Tag><Sort ids={[row.id]} as="open" name={nameOf(row)} /></div>
            </li>
          ))}
        </ul>
      </details>
    </Section>
  );
}
