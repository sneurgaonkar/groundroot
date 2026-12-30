// The sentences that state something: first the ones without a source, with what
// to do about each, then the ones a source backs.
import { useRef, useState } from "react";
import { type ApiFailure, call, checkFields } from "../../web/api.ts";
import { Field, Form, SelectField, TextAreaField } from "../../web/form.tsx";
import { plural } from "../../web/format.ts";
import { Button, Dialog, ErrorNote } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { keyFrom, TYPES } from "../brain/words.ts";
import type { Placed } from "./copy.ts";
import type { ClaimShown } from "./shared.tsx";

type Blank = { text: string; start: number; end: number };
type Props = {
  placed: Placed<ClaimShown>[]; blanks: Blank[]; checking: boolean; failure: ApiFailure | null; retry: () => void;
  onShow: (start: number, end: number) => void; onDelete: (start: number, end: number) => void; onFact: () => void;
};
export function Claims({ placed, blanks, checking, failure, retry, onShow, onDelete, onFact }: Props) {
  const { modules } = useSignedIn();
  const [adding, setAdding] = useState<ClaimShown | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const open = placed.filter(({ claim }) => claim.why !== null), backed = placed.filter(({ claim }) => claim.why === null);
  const opens = (link: string | null) => link !== null && modules.some((module) => module.enabled && link.startsWith(`/m/${module.name}?`));
  return (
    <section className="write-claims">
      <h3 ref={heading} tabIndex={-1}>{open.length === 0 ? "No claims without a source" : open.length === 1 ? "1 claim needs a source" : `${open.length} claims need a source`}</h3>
      <p role="status" className="muted">{checking ? "Checking your changes…" : open.length === 0 ? "We compare words, so read it yourself too." : "They are underlined in the text. Fix them or delete them."}</p>
      {failure && <ErrorNote failure={failure} retry={retry} />}
      {open.length > 0 && (
        <ul className="write-items">
          {open.map(({ claim, start, end }) => (
            <li key={start}>
              <p><q>{short(claim.text)}</q></p>
              <p className="muted">{claim.why}</p>
              <div className="actions">
                <Button kind="quiet" label={`Show in the text: ${short(claim.text)}`} onClick={() => onShow(start, end)}>Show</Button>
                <Button kind="quiet" label={`Delete the sentence: ${short(claim.text)}`} onClick={() => { onDelete(start, end); heading.current?.focus(); }}>Delete</Button>
                {claim.kind !== "quote" && <Button kind="quiet" label={`Add as a fact: ${short(claim.text)}`} onClick={() => setAdding(claim)}>Add as a fact</Button>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {blanks.length > 0 && (
        <details className="more">
          <summary>{plural(blanks.length, "blank")} to fill in</summary>
          <ul className="write-items">{blanks.map((blank) => <li key={blank.start}><button type="button" className="as-link" onClick={() => onShow(blank.start, blank.end)}>{short(blank.text)}</button></li>)}</ul>
        </details>
      )}
      {backed.length > 0 && (
        <details className="more">
          <summary>{plural(backed.length, "sentence")} with a source</summary>
          <ul className="write-items">
            {backed.map(({ claim, start }) => (
              <li key={start}>
                <p><q>{short(claim.text)}</q></p>
                {claim.sources.map((source) => <p key={source.label} className="muted">{opens(source.link) ? <a href={source.link!} target="_blank" rel="noopener">{source.label} (opens a new tab)</a> : source.label}</p>)}
              </li>
            ))}
          </ul>
        </details>
      )}
      {adding && <AddFact claim={adding} onClose={() => setAdding(null)} onAdded={onFact} />}
    </section>
  );
}
const short = (text: string) => (text.length > 160 ? `${text.slice(0, 157).trimEnd()}…` : text);

const KINDS = ["proof", "product", "positioning", "company", "ideal_customer", "competitor"] as const;
/** A draft in the Brain. It backs nothing until someone approves it there. */
function AddFact({ claim, onClose, onAdded }: { claim: ClaimShown; onClose: () => void; onAdded: () => void }) {
  const { say } = useSignedIn();
  return (
    <Dialog title="Add this as a fact" onClose={onClose}>
      <Form submit="Save as a draft" busyLabel="Saving…" onCancel={onClose} onSubmit={async (read) => {
        const type = read("type") as (typeof KINDS)[number], key = keyFrom(type, read("name"));
        if (key.endsWith(".")) throw checkFields({ name: "Give it a short name with letters or digits, such as Setup time." });
        await call("saveFact", { body: { key, type, statement: read("statement"), value: null, ownerId: null, reviewBy: null, basedOn: null, seen: null, approve: false } });
        say("Saved as a draft in the Brain. The sentence stays marked until someone approves it there.");
        onAdded();
        onClose();
      }}>
        <p>Only add what you can prove. It counts once someone approves it in the Brain.</p>
        <TextAreaField name="statement" label="The fact, in a sentence" defaultValue={claim.text.replace(/\*\*/g, "")} maxLength={2000} />
        <SelectField name="type" label="What it is about" value={claim.kind === "competitor" ? "competitor" : "proof"} options={KINDS.map((value) => ({ value, label: `${TYPES[value].title}: ${TYPES[value].hint.toLowerCase()}` }))} />
        <Field name="name" label="Short name" maxLength={60} autoComplete="off" hint="Such as Setup time. You'll find the fact by it." />
      </Form>
    </Dialog>
  );
}
