import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { call } from "../../web/api.ts";
import { Form, TextAreaField } from "../../web/form.tsx";
import { dayOf } from "../../web/format.ts";
import { Button, Dialog, Section } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { Acts, useBrain } from "./shared.tsx";

export function Questions() {
  const { body, done } = useBrain();
  const { timeZone } = useSignedIn().workspace;
  const [dismiss, setDismiss] = useState<string | null>(null);
  // The morning message links to one question.
  const wanted = useSearchParams()[0].get("question");
  const linked = useRef<HTMLLIElement>(null);
  useEffect(() => { linked.current?.focus(); linked.current?.scrollIntoView(); }, [wanted]);
  const gone = body.canEdit && wanted !== null && !body.questions.some(({ id }) => id === wanted) && <p className="note" role="status">The question you followed a link to isn't open any more. Someone answered it, or the facts changed.</p>;
  if (body.questions.length === 0) return gone || null;
  const answer = async (id: string, which: "a" | "b" | "neither", reason: string | null, message: string) => {
    await call("answerDecision", { params: { id }, body: { answer: which, reason } });
    await done(message);
  };
  return (
    <Section open title="Needs your answer" note="The facts below stay in use until someone answers.">
      {gone}
      <ul className="ask-you">
        {body.questions.map((item) => (
          <li key={item.id} className="question on-card" ref={item.id === wanted ? linked : undefined} tabIndex={item.id === wanted ? -1 : undefined}>
            <h3>{item.question}</h3>
            {item.evidence.length > 0 && <dl className="details">{item.evidence.map((one, i) => <div key={i}><dt>{one.label}</dt><dd>{one.text}</dd></div>)}</dl>}
            <div className="sides">
              {(["a", "b"] as const).map((which) => (
                <div key={which} className="choose">
                  <p className="says">{item[which].label}</p>
                  {item[which].detail && <p>{item[which].detail}</p>}
                  <p className="muted">{item[which].then}</p>
                  <Acts acts={[{ name: "Choose this", about: item[which].label, busy: "Saving…", run: () => answer(item.id, which, null, "Your answer is saved.") }]} />
                </div>
              ))}
            </div>
            <div className="actions">
              <Button kind="quiet" label={`Neither: ${item.question}`} onClick={() => setDismiss(item.id)}>Neither</Button>
              <span className="muted">Asked {dayOf(item.askedAt, timeZone)}</span>
            </div>
          </li>
        ))}
      </ul>
      {dismiss && (
        <Dialog title="Close this question" onClose={() => setDismiss(null)}>
          <Form submit="Close it" busyLabel="Closing…" onCancel={() => setDismiss(null)} onSubmit={async (read) => { await answer(dismiss, "neither", read("reason"), "The question is closed. No fact changed."); setDismiss(null); }}>
            <p>No fact changes, and this question isn't asked again.</p>
            <TextAreaField name="reason" label="Why neither is right" maxLength={500} />
          </Form>
        </Dialog>
      )}
    </Section>
  );
}
