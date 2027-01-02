import { useState } from "react";
import { ruleSentence } from "../../automations/words.ts";
import type { Rule } from "../../core/api/automations.ts";
import type { Returns } from "../../core/contract.ts";
import { call } from "../../web/api.ts";
import { plural, when as moment } from "../../web/format.ts";
import { Button, Dialog, ErrorNote } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useAction } from "../../web/use.ts";
import { useNames } from "./shared.tsx";

export function TryDialog({ rule, onClose }: { rule: Rule; onClose: () => void }) {
  const { busy, failure, run } = useAction();
  const names = useNames();
  const [tried, setTried] = useState<Returns<"tryAutomation"> | null>(null);
  return (
    <Dialog title="Test this automation" onClose={onClose}>
      <div className="stack">
        <p>{ruleSentence(rule, names)}</p>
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

function Tried({ result: { total, blind, examples } }: { result: Returns<"tryAutomation"> }) {
  const { workspace } = useSignedIn();
  if (blind) return <div className="fixed" role="status"><p><strong>This can't find anything yet.</strong> Your CRM doesn't tell Groundroot about emails, calls and meetings. An owner can look under Connections, at what it copies.</p></div>;
  return (
    <div className="fixed" role="status">
      <p><strong>{total === 0 ? "Nothing in the last 30 days would have set it off." : `It would have acted ${plural(total, "time")} in the last 30 days.`}</strong> Nothing was sent.</p>
      {examples.length > 0 && <ul className="stack">{examples.map(({ at, steps }, n) => (
        <li key={n} className="stack">
          <span className="muted">{moment(at, workspace.timeZone)}</span>
          {steps.map(({ after, text, to }, i) => <div key={i}>{after !== null && <p>{plural(after, "day")} later, if it was still true:</p>}<blockquote className="note-text">{text}</blockquote>{to.length > 0 && <p className="muted">{to.join(". ")}</p>}</div>)}
        </li>
      ))}</ul>}
      {total > examples.length && <p className="muted">These are the newest {examples.length}.</p>}
    </div>
  );
}
