// What a key may not read, and which activity an owner wants from the CRM.
import { useState } from "react";
import { API } from "../../core/contract.ts";
import { call } from "../../web/api.ts";
import { Form } from "../../web/form.tsx";
import { Dialog } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { Steps } from "./connect.tsx";
import type { Connection, ToolShown } from "./output.ts";

/** What isn't in the list, and why, for each tool that offers less than HubSpot. */
const NOT_OFFERED: Partial<Record<ToolShown["kind"], string>> = {
  salesforce: "Notes and the text of emails aren’t offered, because Groundroot doesn’t read them in Salesforce. Emails that Einstein Activity Capture shows can’t be read either.",
  pipedrive: "Lunch counts as a meeting, and every type of activity that your company made itself counts as a task. Emails and notes aren’t offered: Pipedrive has no list of all emails, and a note is nothing but its text.",
  attio: "Calls, meetings and tasks need more scopes for your token. The guide says which. Emails and notes aren’t offered: Attio opens its list of emails only to programs it has let in, and a note is nothing but its text. Meetings with nobody from Attio in them are left out.",
};
type MissingProps = { missing: NonNullable<Connection["missing"]> };
export function Missing({ missing }: MissingProps) {
  const { isOwner } = useSignedIn();
  return (
    <details className="more">
      <summary>{missing.title}</summary>
      <div className="stack">
        <p>{missing.stillWorks}</p>
        <ul>{missing.what.map((item) => <li key={item}>{item}</li>)}</ul>
        {isOwner ? <><p>{missing.how}</p><Steps items={missing.steps} /></> : <p>An owner can change that.</p>}
      </div>
    </details>
  );
}

type PickProps = { tool: ToolShown; activity: NonNullable<Connection["activity"]>; onClose: () => void; refresh: () => Promise<void> };
export function PickActivity({ tool, activity, onClose, refresh }: PickProps) {
  const { say } = useSignedIn();
  const [picked, setPicked] = useState(() => new Set(activity.filter((one) => one.chosen).map((one) => one.kind)));
  const [texts, setTexts] = useState(() => new Set(activity.filter((one) => one.chosen && one.text).map((one) => one.kind)));
  const withText = activity.filter(({ text }) => text !== null);
  const change = (set: typeof picked, kind: (typeof activity)[number]["kind"], on: boolean) => { const next = new Set(set); if (on) next.add(kind); else next.delete(kind); return next; };
  return (
    <Dialog title={`Activity from ${tool.title}`} onClose={onClose}>
      <div className="stack">
        <p>Groundroot can note when someone wrote, called or met, with whom, and how it ended. It copies the title, and never what was written or said{withText.length > 0 && ", unless you turn that on below"}.</p>
        <Form submit="Save" busyLabel="Saving…" onCancel={onClose} onSubmit={async () => {
          const inOrder = (set: typeof picked) => activity.filter(({ kind }) => set.has(kind)).map(({ kind }) => kind);
          const kinds = inOrder(picked);
          await call("saveActivityKinds", { params: { id: tool.connection!.id }, body: API.saveActivityKinds.body.parse({ kinds, texts: inOrder(texts) }) });
          await refresh();
          say(kinds.length > 0 ? "Saved. The last 26 weeks come in over the next minutes." : "Saved. No activity is copied.");
          onClose();
        }}>
          <fieldset className="field">
            <legend>Copy from {tool.title}</legend>
            <div className="checks">{activity.map(({ kind, label }) => <label key={kind} className="check"><input type="checkbox" name="kinds" value={kind} checked={picked.has(kind)} onChange={({ target }) => { setPicked(change(picked, kind, target.checked)); if (!target.checked) setTexts(change(texts, kind, false)); }} />{label}</label>)}</div>
          </fieldset>
          {withText.length > 0 && <fieldset className="field" aria-describedby="crm-text-about">
            <legend>Also copy what was written, so that Ask can search it</legend>
            <div className="checks">{withText.map(({ kind, label }) => <label key={kind} className="check"><input type="checkbox" name="texts" value={kind} checked={texts.has(kind)} disabled={!picked.has(kind)} onChange={({ target }) => setTexts(change(texts, kind, target.checked))} />{kind === "email" ? "Email text, only if it belongs to a deal" : `${label.slice(0, -1)} text`}</label>)}</div>
            <div id="crm-text-about" className="stack">
              <p className="muted">This is off until you turn it on, one kind at a time. The text is stored in your company’s own Cloudflare account, and it can hold anything that people wrote. The outside security test of Groundroot is still to come, so turn on only what you would store before that.</p>
              <p className="muted">It is deleted after as many days as your call transcripts. Editors can find it with Ask. Readers can too, if you let them open call transcripts in Settings. Other emails are never copied.</p>
            </div>
          </fieldset>}
          <p className="muted">{NOT_OFFERED[tool.kind] ?? "Emails need one more box for your key: sales-email-read."} What you untick is deleted here, and stays in {tool.title}.</p>
        </Form>
      </div>
    </Dialog>
  );
}
