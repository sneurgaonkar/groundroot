// "Open it in your mail program": the server says whether this draft may go,
// and the browser opens an empty mail with its words. A person sends it.
import { useState } from "react";
import { call } from "../../web/api.ts";
import { Button, ErrorNote } from "../../web/parts.tsx";
import { useAction } from "../../web/use.ts";
import { choicesIn, firstPick, type Mail, mailLink } from "./mail.ts";
import { type Draft, putOnClipboard } from "./shared.tsx";

/** A click on a link, so that the page and what isn't saved elsewhere stay as they are. */
function open(href: string): void {
  const link = document.createElement("a");
  link.href = href;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export function HandOver({ draft, changed }: { draft: Draft; changed: boolean }) {
  return (
    <section>
      <h3>Open it in your mail program</h3>
      {draft.status === "approved" && !changed
        // Another version of the text is another list to pick from.
        ? <Ready key={draft.mark} draft={draft} />
        : <p className="muted">{changed ? "Save your changes and mark the draft ready first." : "Mark the draft ready first."} Only a ready draft can go there.</p>}
    </section>
  );
}

function Ready({ draft }: { draft: Draft }) {
  const choices = choicesIn(draft.text);
  const [pick, setPick] = useState(() => firstPick(choices));
  const [mail, setMail] = useState<Mail | null>(null);
  const [copied, setCopied] = useState(false);
  const asking = useAction(), copying = useAction();
  const choose = (next: Partial<typeof pick>) => { setPick({ ...pick, ...next }); setMail(null); setCopied(false); };
  const start = () => void asking.run(async () => {
    setMail(null);
    setCopied(false);
    const next = await call("handOverDraft", { params: { id: draft.id }, body: { mark: draft.mark, ...pick } });
    setMail(next);
    const { href, whole } = mailLink(next);
    if (whole) open(href);
  });
  const link = mail && mailLink(mail);
  // Copying comes first. If the browser refuses it, no mail opens without its text.
  const copy = () => void copying.run(async () => { await putOnClipboard(() => navigator.clipboard.writeText(mail!.text)); setCopied(true); if (!link!.whole) open(link!.href); });
  return (
    <>
      <p className="muted">It fills in the words. You add the address and press Send there. Groundroot never sends.</p>
      {choices.subjects.length > 1 && (
        <div className="field">
          <label htmlFor="mail-subject">Subject</label>
          <select id="mail-subject" value={pick.subject ?? ""} onChange={(event) => choose({ subject: Number(event.target.value) })}>
            {choices.subjects.map((subject, i) => <option key={i} value={i}>{subject}</option>)}
          </select>
        </div>
      )}
      {choices.parts.length > 1 && (
        <div className="field">
          <label htmlFor="mail-part">Which part</label>
          <select id="mail-part" value={pick.part ?? ""} onChange={(event) => choose({ part: event.target.value === "" ? null : Number(event.target.value) })}>
            {choices.parts.map(({ name }, i) => <option key={i} value={i}>{name}</option>)}
            <option value="">The whole draft</option>
          </select>
        </div>
      )}
      {choices.subjects.length === 0 && <p className="muted">This draft has no subject line, so add one in the mail.</p>}
      {asking.failure && <ErrorNote failure={asking.failure} />}
      <div className="actions"><Button busy={asking.busy} busyLabel="Checking the draft…" onClick={start}>Open in your mail program</Button></div>
      <p role="status" className={link ? undefined : "hidden"}>
        {!link ? "" : link.whole
          ? copied ? "The text is copied. Paste it into a new mail." : "Your mail program should open now. If nothing happens, this computer may have none set up. Then copy the text."
          : copied ? "The text is copied, and a mail with only the subject should open now. Paste the text into it." : "This text is too long to hand over in one go: some mail programs would cut it off. Copy it, then paste it into the mail that opens."}
      </p>
      {copying.failure && <ErrorNote failure={copying.failure} />}
      {link && <div className="actions"><Button kind={link.whole ? "quiet" : "plain"} busy={copying.busy} busyLabel="Copying…" onClick={copy}>{link.whole ? "Copy the text of this mail" : "Copy the text and open the mail"}</Button></div>}
    </>
  );
}
