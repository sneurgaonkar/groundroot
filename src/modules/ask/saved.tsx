// Saved answers: single ones that someone keeps for good.
import { useState } from "react";
import { Link } from "react-router";
import type { Returns } from "../../core/contract.ts";
import { call } from "../../web/api.ts";
import { when } from "../../web/format.ts";
import { Button, Confirm, Load, Section } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import type { Loaded } from "../../web/use.ts";
import { AnswerBody, Copy } from "./answer.tsx";

export function Saved({ from }: { from: Loaded<Returns<"answers">> }) {
  return (
    <Section id="saved" title="Saved answers" note="Only you see these. An answer keeps the numbers of the day you asked, and stays until you delete it.">
      <Load from={from} name="your saved answers" rows={2}>
        {({ answers }) => answers.length === 0 ? <p className="muted">Nothing saved yet. Use "Save" under an answer to keep it.</p> : <ul className="kept">{answers.map((item) => <Kept key={item.id} item={item} onGone={() => void from.reload()} />)}</ul>}
      </Load>
    </Section>
  );
}

function Kept({ item, onGone }: { item: Returns<"answers">["answers"][number]; onGone: () => void }) {
  const { workspace, modules, person, say } = useSignedIn();
  const canWrite = person.role !== "reader" && modules.some((module) => module.name === "write");
  const [asking, setAsking] = useState(false);
  const { answer } = item;
  return (
    <li>
      <details>
        <summary>{answer.question} <span className="muted">Asked {when(answer.askedAt, workspace.timeZone)}</span></summary>
        <div className="answer">
          <AnswerBody answer={answer} />
          <div className="actions">
            <Copy answer={answer} />
            {canWrite && <Link className="button quiet" to={`/m/write?answer=${encodeURIComponent(item.id)}`}>Turn into a draft</Link>}
            <Button kind="quiet" onClick={() => setAsking(true)} label={`Delete the answer to: ${answer.question}`}>Delete</Button>
          </div>
        </div>
      </details>
      {asking && (
        <Confirm title="Delete this saved answer?" yes="Delete it" busyLabel="Deleting…" danger onClose={() => setAsking(false)} onYes={async () => { await call("deleteAnswer", { params: { id: item.id } }); say("The saved answer is deleted."); onGone(); }}>
          <p>{answer.question}</p>
          <p>You can ask the question again, but its numbers may have changed since.</p>
        </Confirm>
      )}
    </li>
  );
}
