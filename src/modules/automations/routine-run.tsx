// A routine run once by hand, and what a run wrote.
import { useState } from "react";
import type { AutomationRow } from "../../automations/shapes.ts";
import { call } from "../../web/api.ts";
import { when as moment } from "../../web/format.ts";
import { Button, Dialog, ErrorNote, Load } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { useAction, useLoad } from "../../web/use.ts";
import { AnswerBody } from "../ask/answer.tsx";
import { usePage } from "./shared.tsx";

export function RunDialog({ row: { id, title, runs }, onClose }: { row: AutomationRow; onClose: () => void }) {
  const { done } = usePage();
  const { busy, failure, run } = useAction();
  // The same key for a second try, so that a lost answer doesn't make it run twice.
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [ran, setRan] = useState<string | null>(null);
  const mine = runs.find((one) => one.id === ran);
  return (
    <Dialog title={`Run "${title}" once`} onClose={onClose}>
      <div className="stack">
        <p>It looks at your data now and writes its result, for you alone. Nothing is sent to anyone. It counts toward its daily limit.</p>
        {failure && <ErrorNote failure={failure} />}
        {ran && mine?.problem && <div className="fixed" role="status"><p><strong>{mine.problem.what}</strong> {mine.problem.next}</p></div>}
        {ran && mine?.state === "nothing" && <div className="fixed" role="status"><p><strong>It found nothing to write about.</strong> If you expected something, look at what it may read.</p></div>}
        {ran && mine?.state === "working" && <div className="fixed" role="status"><p><strong>It is still working.</strong> Look under "What it did" in a few minutes.</p></div>}
        {ran && mine?.routine?.result && <Result run={ran} />}
        <div className="actions">
          <Button onClick={onClose}>Close</Button>
          <Button kind="main" busy={busy} busyLabel="Looking and writing…" onClick={() => void run(async () => {
            const made = await call("runRoutine", { params: { id }, body: { key } });
            setKey(crypto.randomUUID());
            setRan(made.run);
            await done("It ran once. Nothing was sent.");
          })}>{ran ? "Run again" : "Run it now"}</Button>
        </div>
      </div>
    </Dialog>
  );
}

export function ResultDialog({ run, onClose }: { run: string; onClose: () => void }) {
  return <Dialog title="What it wrote" onClose={onClose}><div className="stack"><Result run={run} /><div className="actions"><Button onClick={onClose}>Close</Button></div></div></Dialog>;
}

function Result({ run }: { run: string }) {
  const from = useLoad("routineResult", { params: { id: run } });
  const { workspace } = useSignedIn();
  return (
    <Load from={from} name="what it wrote" rows={4}>{({ title, at, byHand, answer, note, looked }) => (
      <div className="stack">
        <p className="muted">{title}, {moment(at, workspace.timeZone)}. {byHand ? "Run by hand, so nobody else sees this." : "Owners and editors see this."} Written by AI from your data.</p>
        <AnswerBody answer={answer} />
        {looked.length > 0 && <details className="more"><summary>What it looked at</summary><ul className="notes">{looked.map((one) => <li key={one}>{one}</li>)}</ul></details>}
        {note !== null && <details className="more" open={byHand}><summary>{byHand ? "The note it would send" : "The note it sent or queued"}</summary><blockquote className="note-text">{note}</blockquote></details>}
      </div>
    )}</Load>
  );
}
