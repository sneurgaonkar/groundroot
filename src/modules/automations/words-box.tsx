// The box: someone writes what they want, and the form opens with what was
// understood. What was typed stays until something is saved.
import { useEffect, useRef, useState } from "react";
import { MOST_INSTRUCTION, type Understood } from "../../core/api/routines.ts";
import { call, checkFields } from "../../web/api.ts";
import { Form, TextAreaField } from "../../web/form.tsx";
import { Button, Section } from "../../web/parts.tsx";

type Questions = Extract<Understood, { kind: "question" }>["questions"];
const EXAMPLE = `For example: "When a deal over $10,000 has been quiet for 14 days, tell its owner." Or: "Every Monday at 9 AM, write what moved in our pipeline last week and send it to me."`;

export function Words({ text, onText, onUnderstood }: { text: string; onText: (text: string) => void; onUnderstood: (one: Exclude<Understood, { kind: "question" }>) => void }) {
  const [questions, setQuestions] = useState<Questions | null>(null);
  const asked = useRef<HTMLDivElement>(null);
  useEffect(() => { if (questions) asked.current?.focus(); }, [questions]);
  return (
    <Section title="Say it in your own words" note="You see what was understood and check it. Nothing runs before you turn it on.">
      <div className="builder stack">
        {questions && <div className="fixed stack" ref={asked} tabIndex={-1} role="group" aria-label="Still to say">{questions.map(({ ask, add }) => (
          <div key={ask} className="stack"><p><strong>{ask}</strong></p>{add.length > 0 && <div className="actions">{add.map((one) => <Button key={one} label={`Add: ${one}`} onClick={() => {
            onText(`${text.trim().replace(/([^.!?])$/, "$1.")} ${one}`.trim());
            setQuestions((old) => old?.filter((other) => other.ask !== ask) ?? null);
          }}>{one}</Button>)}</div>}</div>
        ))}{questions.length === 0 && <p>That is added. Go on when you're ready.</p>}</div>}
        <Form submit="Show me" busyLabel="Reading…" onSubmit={async () => {
          if (text.trim().length < 10) throw checkFields({ text: "Write a whole sentence." });
          setQuestions(null);
          const found = await call("sayAutomation", { body: { text: text.trim() } });
          if (found.kind === "question") setQuestions(found.questions); else onUnderstood(found);
        }}>
          <TextAreaField name="text" label="What should happen, and when?" rows={3} maxLength={MOST_INSTRUCTION} value={text} hint={EXAMPLE} onChange={(event) => onText(event.target.value)} />
        </Form>
      </div>
    </Section>
  );
}
