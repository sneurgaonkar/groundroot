// What a key may not read, and which activity an owner wants from the CRM.
import { API } from "../../core/contract.ts";
import { call } from "../../web/api.ts";
import { Form } from "../../web/form.tsx";
import { Dialog } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { Steps } from "./connect.tsx";
import type { Connection, ToolShown } from "./output.ts";

type MissingProps = { tool: ToolShown; missing: NonNullable<Connection["missing"]> };
export function Missing({ tool, missing }: MissingProps) {
  const { isOwner } = useSignedIn();
  return (
    <details className="more">
      <summary>Your key can't read everything</summary>
      <div className="stack">
        <p>{missing.stillWorks}</p>
        <ul>{missing.what.map((item) => <li key={item}>{item}</li>)}</ul>
        {isOwner ? <><p>To add it, change the key in {tool.title}. The key itself stays the same, so there is nothing to paste here.</p><Steps items={missing.steps} /></> : <p>An owner can change that.</p>}
      </div>
    </details>
  );
}

type PickProps = { tool: ToolShown; activity: NonNullable<Connection["activity"]>; onClose: () => void; refresh: () => Promise<void> };
export function PickActivity({ tool, activity, onClose, refresh }: PickProps) {
  const { say } = useSignedIn();
  return (
    <Dialog title={`Activity from ${tool.title}`} onClose={onClose}>
      <div className="stack">
        <p>Groundroot can note when someone wrote, called or met, with whom, and how it ended. It copies the title and never what was written or said.</p>
        <Form submit="Save" busyLabel="Saving…" onCancel={onClose} onSubmit={async (_read, form) => {
          const kinds = API.saveActivityKinds.body.parse({ kinds: new FormData(form).getAll("kinds") }).kinds;
          await call("saveActivityKinds", { params: { id: tool.connection!.id }, body: { kinds } });
          await refresh();
          say(kinds.length > 0 ? "Saved. The last 26 weeks come in over the next minutes." : "Saved. No activity is copied.");
          onClose();
        }}>
          <fieldset className="field">
            <legend>Copy from {tool.title}</legend>
            <div className="checks">{activity.map(({ kind, label, chosen }) => <label key={kind} className="check"><input type="checkbox" name="kinds" value={kind} defaultChecked={chosen} />{label}</label>)}</div>
          </fieldset>
          <p className="muted">Emails need one more box for your key: sales-email-read. What you untick is deleted here, and stays in {tool.title}.</p>
        </Form>
      </div>
    </Dialog>
  );
}
