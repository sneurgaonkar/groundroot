import { useState } from "react";
import { Link } from "react-router";
import type { AutomationRow } from "../../automations/shapes.ts";
import { inChat, THEN, WHEN } from "../../automations/words.ts";
import { chatNames, NO_CHAT } from "../../core/chat.ts";
import { BY_ADDRESS, FITS, REACTIONS, TRIGGERS, WITH_AMOUNT, type AutomationInput, type Place, type Reaction, type Trigger } from "../../core/api/automations.ts";
import type { Returns } from "../../core/contract.ts";
import { call, checkFields } from "../../web/api.ts";
import { CheckField, Field, Form, SelectField } from "../../web/form.tsx";
import { plural, when as moment } from "../../web/format.ts";
import { Button, Confirm, Dialog, ErrorNote, Load, Section, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useAction, useLoad } from "../../web/use.ts";
import { useCleanUp } from "./shared.tsx";
import { WhereField, whoSees, type Places } from "./where.tsx";

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function Automations() {
  const { body: { automations } } = useCleanUp();
  const { workspace: { chat } } = useSignedIn();
  const [adding, setAdding] = useState(false);
  const add = <Button onClick={() => setAdding(true)}>Add an automation</Button>;
  return (
    <Section title="Automations" id="automations" note="When something happens in Groundroot, do one small thing. They never change anything in your CRM." aside={automations.length > 0 && add}>
      {automations.length === 0 && <p>None yet. One could post to {chatNames(chat)} when a large deal has gone quiet, for example.</p>}
      {automations.length > 0 && <ul className="rows">{automations.map((row) => <Automation key={row.id} row={row} />)}</ul>}
      {automations.length === 0 && <div className="actions">{add}</div>}
      {adding && <Add onClose={() => setAdding(false)} />}
    </Section>
  );
}

function Automation({ row }: { row: AutomationRow }) {
  const { refresh, body: { slack } } = useCleanUp();
  const { say, workspace } = useSignedIn();
  const { busy, failure, run } = useAction();
  const [open, setOpen] = useState<"remove" | "try" | null>(null);
  const { id, on, rule, runs, by } = row;
  const sentence = inChat(row.sentence, chatNames(workspace.chat));
  const [last] = runs;
  return (
    <li>
      <div className="row-main automation">
        <span className="row-title" id={`automation-${id}`}>{sentence}</span>
        {rule === null && <span className="muted">A newer version of Groundroot made this one. It doesn't run in this version.</span>}
        {on && rule?.then === "slack_note" && ["chat", "slack", "teams"].includes(rule.to.to) && !slack && <span className="muted">{NO_CHAT}, so no note can be sent. <Link to="/m/connections#slack">Open Connections</Link></span>}
        <span className="muted">{by && `Added by ${by}. `}{last ? `Last time: ${moment(last.at, workspace.timeZone)}.` : on ? "Nothing has set it off yet." : ""}</span>
        {last?.problem && <span className="tool-state"><Tag tone="bad">Didn't work</Tag><span className="muted">{last.problem.what} {last.problem.next}</span></span>}
        {failure && <ErrorNote failure={failure} />}
        <span className="actions">
          {rule && <Button kind="quiet" label={`Test it: ${sentence}`} onClick={() => setOpen("try")}>Test it</Button>}
          <Button kind="quiet" label={`Remove: ${sentence}`} onClick={() => setOpen("remove")}>Remove</Button>
        </span>
        {runs.length > 0 && (
          <details className="more">
            <summary>What it did ({row.total})</summary>
            <ul className="rows">
              {runs.map((one) => (
                <li key={one.id}>
                  <div className="row-main"><span>{moment(one.at, workspace.timeZone)}</span>{one.problem && <span className="muted">{one.problem.what}</span>}</div>
                  <div className="row-aside"><Tag tone={one.waits || one.done === null ? "plain" : one.done ? "good" : "bad"}>{one.waits ? "In the next morning message" : one.done === null ? "Working" : one.done ? "Done" : "Not done"}</Tag></div>
                </li>
              ))}
            </ul>
            {row.total > runs.length && <p className="muted">These are the last {runs.length}. It keeps 90 days.</p>}
          </details>
        )}
      </div>
      <div className="row-aside">
        <button type="button" role="switch" className="switch" aria-checked={on} aria-labelledby={`automation-${id}`} aria-disabled={busy || undefined} onClick={() => void run(async () => {
          await call("switchAutomation", { params: { id }, body: { on: !on } });
          say(on ? "The automation is off." : rule?.when === "standout" ? "The automation is on. It starts with last week's numbers." : "The automation is on. It acts on what happens from now on.");
          await refresh();
        })}>
          <span className="knob" aria-hidden="true" />{busy ? "Saving…" : on ? "On" : "Off"}
        </button>
      </div>
      {open === "remove" && (
        <Confirm title="Remove this automation?" yes="Remove" busyLabel="Removing…" onClose={() => setOpen(null)} onYes={async () => { await call("removeAutomation", { params: { id } }); say("The automation is removed."); await refresh(); }}>
          <p>{sentence}</p>
          <p>Its history goes too. What it already posted, asked or wrote down stays.</p>
        </Confirm>
      )}
      {open === "try" && rule && <TryDialog rule={rule} sentence={sentence} onClose={() => setOpen(null)} />}
    </li>
  );
}

/** The sentence is the form: pick what happens, then what Groundroot does. */
function Add({ onClose }: { onClose: () => void }) {
  const places = useLoad("automationPlaces");
  return <Dialog title="Add an automation" onClose={onClose}><Load from={places} name="the places for a note" rows={3}>{(list) => <Build places={list} onClose={onClose} />}</Load></Dialog>;
}
function Build({ places, onClose }: { places: Places; onClose: () => void }) {
  const { body: { currency }, refresh } = useCleanUp();
  const { say, workspace: { chat } } = useSignedIn();
  const [when, setWhen] = useState<Trigger>("deal_stale");
  const [then, setThen] = useState<Reaction>("slack_note");
  const [picked, setPicked] = useState<Place>(BY_ADDRESS);
  const withAmount = WITH_AMOUNT.includes(when);
  const possible = REACTIONS.filter((one) => FITS[when].includes(one));
  const chosen = possible.includes(then) ? then : possible[0]!;
  // Only a deal has an owner.
  const to = picked.to === "owner" && !withAmount ? BY_ADDRESS : picked;
  return (
      <Form submit="Add it, switched off" busyLabel="Adding…" onCancel={onClose} onSubmit={async (read) => {
        const typed = read("amount").replace(/[$,\s]/g, "");
        if (withAmount && !/^\d{1,10}$/.test(typed)) throw checkFields({ amount: "Enter a whole amount, such as 25000, or 0 for every deal." });
        await call("addAutomation", { body: { when, then: chosen, amount: withAmount ? Number(typed) : null, names: withAmount && chosen === "slack_note" && read("names") === "yes", to: chosen === "slack_note" ? to : BY_ADDRESS } });
        say("Added. Test it if you like, then turn it on in the list.");
        await refresh();
        onClose();
      }}>
        <SelectField name="when" label="When" value={when} onChange={(value) => setWhen(value as Trigger)} options={TRIGGERS.map((value) => ({ value, label: WHEN[value](0, currency) }))} />
        {withAmount && <Field name="amount" inputMode="numeric" label={`Only for deals of at least this amount, in ${currency}`} defaultValue="0" hint="Use 0 for every deal." />}
        <SelectField key={when} name="then" label="Then" value={chosen} onChange={(value) => setThen(value as Reaction)} options={possible.map((value) => ({ value, label: value === "slack_note" ? "Send a note" : capital(THEN[value]) }))} />
        {chosen === "slack_note" && <WhereField key={`where-${withAmount}`} name="to" places={places} owner={withAmount} value={to} onChange={setPicked} />}
        {withAmount && chosen === "slack_note" && <CheckField name="names" label="Name the deal in the note" checked={false} hint={`Off by default, because a deal's name often is a customer's name. ${whoSees(to)}`} />}
        {chosen === "slack_note" && ["chat", "slack", "teams"].includes(to.to) && chat.length === 0 && <p className="muted">{NO_CHAT} yet. You can add this now, and connect one under Connections later.</p>}
      </Form>
  );
}

function TryDialog({ rule, sentence, onClose }: { rule: AutomationInput; sentence: string; onClose: () => void }) {
  const { busy, failure, run } = useAction();
  const [tried, setTried] = useState<Returns<"tryAutomation"> | null>(null);
  return (
    <Dialog title="Test this automation" onClose={onClose}>
      <div className="stack">
        <p>{sentence}</p>
        <p>The test looks at the last 30 days, the sample company included. It sends nothing and saves nothing.</p>
        {failure && <ErrorNote failure={failure} />}
        {tried && <Tried result={tried} />}
        <div className="actions">
          <Button onClick={onClose}>Close</Button>
          <Button kind="main" busy={busy} busyLabel="Looking…" onClick={() => void run(async () => setTried(await call("tryAutomation", { body: rule })))}>{tried ? "Test again" : "Test it"}</Button>
        </div>
      </div>
    </Dialog>
  );
}

function Tried({ result: { total, examples } }: { result: Returns<"tryAutomation"> }) {
  const { workspace } = useSignedIn();
  return (
    <div className="fixed" role="status">
      <p><strong>{total === 0 ? "Nothing in the last 30 days would have set it off." : `It would have acted ${plural(total, "time")} in the last 30 days.`}</strong> Nothing was sent.</p>
      {examples.length > 0 && <ul className="stack">{examples.map(({ at, text }, n) => <li key={n}><span className="muted">{moment(at, workspace.timeZone)}</span><blockquote>{text}</blockquote></li>)}</ul>}
    </div>
  );
}
