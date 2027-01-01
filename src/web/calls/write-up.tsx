// The write-up of one call: what it was about, what was agreed, who does what,
// and what to change in the CRM. Under each line stand the words it comes from.
// People copy it. Nothing here changes a record.
import { useState } from "react";
import { Link } from "react-router";
import type { Returns } from "../../core/contract.ts";
import { ApiFailure, call } from "../api.ts";
import { day, dayOf, when } from "../format.ts";
import { Icon } from "../icons.tsx";
import { Button, ErrorNote, Load, Tag } from "../parts.tsx";
import { useCanOpen, useSignedIn } from "../session.tsx";
import { useAction, useLoad } from "../use.ts";
import type { CallItem } from "./match.tsx";

type WriteUp = NonNullable<Returns<"callWriteUp">["writeUp"]>;
type Said = WriteUp["changes"][number]["said"];
type Step = WriteUp["steps"][number];

const WHO = { us: "Us", customer: "Customer" } as const;
const FIELD = { next_step: "Next step", close_date: "Close date", stage: "Stage" } as const;
/** We say so, rather than "empty": the field can be filled in there. */
const BEFORE = { next_step: "Not copied here. Look in your CRM.", close_date: "No date", stage: "No stage" } as const;
const TROUBLE = {
  off: "The AI is switched off here, so nothing is written for you. An owner can switch it on in Cloudflare.",
  limit: "The AI's spending limit is used up, so nothing is written for you. Try again later, or ask an owner to raise the limit in Cloudflare.",
  failed: "The AI didn't give an answer we can trust, so nothing was saved. Try again, or write the note yourself.",
} as const;

/** As they said it, and the day only where the words leave no doubt. */
const byWhen = ({ when: words, day: date }: Step): string | null => words && (date ? `${words}, ${day(date)}` : words);
const time = (second: number) => `${Math.floor(second / 60)}:${String(second % 60).padStart(2, "0")}`;

/** Plain text, for a note in any CRM. The link leads back to who said what. */
export function noteText(view: WriteUp, item: Pick<CallItem, "id" | "title" | "startedAt">, timeZone: string, origin: string): string {
  const part = (title: string, lines: string[]) => (lines.length > 0 ? [`${title}\n${lines.map((line) => `- ${line}`).join("\n")}`] : []);
  return [
    `${item.title}, ${dayOf(item.startedAt, timeZone)}`,
    ...part("Summary", view.summary.map(({ text }) => text)),
    ...part("Agreed", view.agreed.map(({ text }) => text)),
    ...part("Next steps", view.steps.map((step) => { const by = byWhen(step); return `${WHO[step.who]}: ${step.text}${by ? ` (${by})` : ""}`; })),
    // Without the AI, what was picked out of the call is still worth keeping.
    ...(view.state === "ready" ? [] : [...part("Promised on the call", view.promises.map(({ text }) => `“${text}”`)), ...part("What the customer said", view.quotes.map(({ text }) => `“${text}”`))]),
    `The call: ${origin}/m/voices?${new URLSearchParams({ open: item.id })}`,
  ].join("\n\n");
}

export function WriteUpPart({ item, again }: { item: CallItem; /** Changes when the company, the deal or the customers were changed. */ again: string }) {
  const loaded = useLoad("callWriteUp", { params: { id: item.id } }, again);
  return <Load from={loaded} name="the write-up" rows={3}>{({ writeUp }) => writeUp && <View loaded={writeUp} item={item} />}</Load>;
}

function View({ loaded, item }: { loaded: WriteUp; item: CallItem }) {
  const { workspace, person, say } = useSignedIn();
  // What was just written holds until the page is asked for again.
  const [made, setMade] = useState<{ of: WriteUp; view: WriteUp } | null>(null);
  const view = made?.of === loaded ? made.view : loaded;
  const making = useAction(), copying = useAction();
  const canEdit = person.role !== "reader";
  const make = () => void making.run(async () => {
    const { writeUp } = await call("writeUpCall", { params: { id: item.id } });
    setMade({ of: loaded, view: writeUp });
    if (writeUp.state === "ready") say("The call is written up.");
  });
  const copy = () => void copying.run(async () => {
    try {
      await navigator.clipboard.writeText(noteText(view, item, workspace.timeZone, location.origin));
    } catch {
      throw new ApiFailure("copy_blocked", "Your browser didn't let us copy.", "Select the text and copy it yourself.");
    }
    say("Copied. Paste it into your CRM.");
  });
  const ready = view.state === "ready";
  const trouble = view.trouble ?? (!ready && view.ai !== "on" ? view.ai : null);
  const something = ready ? view.summary.length + view.agreed.length + view.steps.length > 0 : view.promises.length + view.quotes.length > 0;
  if (!canEdit && !ready) return null; // Only owners and editors can have one written.
  return (
    <section className="write-up" aria-labelledby="write-up">
      <h3 id="write-up">Write-up</h3>
      {view.state === "changed" && <p>The transcript or the deal changed since this was written, so the old one isn't shown.</p>}
      {view.state === "none" && !trouble && <p>A short summary, what was agreed, and what to change in your CRM. Each line shows the words it comes from.</p>}
      {trouble && <p role={view.trouble ? "alert" : undefined}>{TROUBLE[trouble]}{something && " Below is what was already picked out of this call."}</p>}
      {ready && <Points title="Summary" items={view.summary} />}
      {ready && <Points title="Agreed" items={view.agreed} />}
      {view.steps.length > 0 && (
        <div>
          <h4>Next steps</h4>
          <ul>{view.steps.map((step, i) => { const by = byWhen(step); return <li key={i}><p><Tag tone={step.who === "us" ? "strong" : "plain"}>{WHO[step.who]}</Tag> {step.text}{by && <span className="muted"> ({by})</span>}</p><From said={step.said} /><Promise view={view} id={step.promise} /></li>; })}</ul>
        </div>
      )}
      {view.changes.length > 0 && (
        <div>
          <h4>To change in your CRM</h4>
          <p className="muted">Groundroot changes nothing there. Open the deal and make the changes you agree with.</p>
          <ul>{view.changes.map(({ field, before, after, said }) => (
            <li key={field}>
              <dl className="now-new"><div><dt>{FIELD[field]} now</dt><dd className={before ? undefined : "muted"}>{before ?? BEFORE[field]}</dd></div><Icon name="to" size={14} /><div><dt>From this call</dt><dd><strong>{after}</strong></dd></div></dl>
              <From said={said} />
            </li>
          ))}</ul>
        </div>
      )}
      {!ready && view.promises.length > 0 && <div><h4>Promised on the call</h4><ul>{view.promises.map(({ id, text }) => <li key={id}><q>{text}</q><Promise view={view} id={id} /></li>)}</ul></div>}
      {!ready && view.quotes.length > 0 && <div><h4>What the customer said</h4><ul>{view.quotes.map(({ id, text }) => <li key={id}><q>{text}</q></li>)}</ul></div>}
      {view.notes.length > 0 && <ul className="notes">{view.notes.map((note) => <li key={note}>{note}</li>)}</ul>}
      {making.failure && <ErrorNote failure={making.failure} />}
      {copying.failure && <ErrorNote failure={copying.failure} />}
      <div className="actions">
        {canEdit && !ready && view.ai === "on" && <Button kind="main" busy={making.busy} busyLabel="Writing it. This can take a minute…" onClick={make}>{view.trouble ? "Try again" : view.state === "changed" ? "Write it again" : "Write it up"}</Button>}
        {something && <Button kind={ready ? "main" : "plain"} busy={copying.busy} busyLabel="Copying…" onClick={copy}>Copy the note</Button>}
        {view.deal?.link && <a className="button plain" href={view.deal.link} target="_blank" rel="noreferrer">Open the deal in HubSpot<span className="hidden"> (new tab)</span></a>}
        {ready && view.writtenAt && <span className="muted">By AI, {when(view.writtenAt, workspace.timeZone)}. Check it before you use it.</span>}
      </div>
    </section>
  );
}

const Points = ({ title, items }: { title: string; items: WriteUp["summary"] }) => items.length > 0 && (
  <div><h4>{title}</h4><ul>{items.map(({ text, said }, i) => <li key={i}><p>{text}</p><From said={said} /></li>)}</ul></div>
);

const From = ({ said: { text, speaker, isCustomer, startSecond } }: { said: Said }) => (
  <blockquote className="muted"><q>{text}</q> {speaker}{isCustomer && " (customer)"}{startSecond !== null && `, ${time(startSecond)}`}</blockquote>
);

/** The same line stands on the company's page, where it can be ticked off. */
function Promise({ view, id }: { view: WriteUp; id: string | null }) {
  const canOpen = useCanOpen();
  const promise = id && view.promises.find((one) => one.id === id);
  if (!promise) return null;
  return <p className="muted">{promise.done ? "Ticked off as done. " : "Not ticked off yet. "}{view.company && canOpen("accounts") && <Link to={`/m/accounts?${new URLSearchParams({ company: view.company.id })}#quote-${promise.id}`}>Open it on the company's page</Link>}</p>;
}
