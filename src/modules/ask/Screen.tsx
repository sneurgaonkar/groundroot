// A question box, ready-made questions, and answers whose every value opens its source.
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import type { Returns } from "../../core/contract.ts";
import type { ScreenProps } from "../../core/module.ts";
import { ApiFailure, call } from "../../web/api.ts";
import { when } from "../../web/format.ts";
import { Button, Confirm, Empty, ErrorNote, LateNote, Load, Section } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { asFailure, useAction, useLoad } from "../../web/use.ts";
import type { Body } from "./output.ts";

type Answer = Returns<"ask">["answer"];
type Given = { key: number; answer: Answer; sealed: string };
/** `found` is what was looked up, while the AI still writes. */
type Asking = { text: string; slow: boolean; found: Answer | null; stop: () => void };

const SLOW_MS = 8_000;
const TOO_LONG_MS = 100_000;
const FIRST_QUESTIONS = 6;
const FIRST_EXAMPLES = 2;
const HOW = {
  off: ["Typed questions are off.", "The AI is switched off here. The questions below work without it."],
  limit: ["This month's AI limit is used up.", "Typed questions work again next month, or when an owner raises the limit. The questions below are free."],
} as const;

export default function Screen({ body }: ScreenProps<Body>) {
  const [ai, setAi] = useState(body.ai);
  const [text, setText] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [failure, setFailure] = useState<ApiFailure | null>(null);
  const [answers, setAnswers] = useState<Given[]>([]);
  const saved = useLoad("answers");
  const { isOwner, modules, sampleLoaded } = useSignedIn();
  const box = useRef<HTMLTextAreaElement>(null);
  const problem = useRef<HTMLDivElement>(null);
  const current = useRef<AbortController>(null);
  const count = useRef(0);
  const id = useId();

  useEffect(() => () => current.current?.abort(), []);
  useEffect(() => { if (failure) problem.current?.querySelector<HTMLElement>("[role=alert]")?.focus(); }, [failure]);

  async function ask(question: string, ready?: Body["ready"][number]["id"]) {
    if (current.current) return; // One question at a time.
    const controller = new AbortController();
    current.current = controller;
    setFieldError(null);
    setFailure(null);
    setAsking({ text: question, slow: false, found: null, stop: () => { controller.abort(); box.current?.focus(); } });
    const slow = setTimeout(() => setAsking((now) => now && { ...now, slow: true }), SLOW_MS);
    const tooLong = setTimeout(() => controller.abort("too long"), TOO_LONG_MS);
    try {
      const { signal } = controller;
      const given = ready ? await call("askReady", { body: { id: ready }, signal }) : await call("ask", { body: { question }, signal, onEarly: (found) => { if (!signal.aborted) setAsking((now) => now && { ...now, found }); } });
      if (signal.aborted) return;
      setAnswers((old) => [{ ...given, key: ++count.current }, ...old]);
      if (!ready) setText("");
    } catch (error) {
      if (controller.signal.reason === "too long") setFailure(new ApiFailure("slow", "This is taking too long.", "Try again in a minute, or pick one of the questions that use no AI."));
      else if (!controller.signal.aborted) {
        const why = asFailure(error);
        if (why.code === "ai_off") setAi("off");
        if (why.code === "ai_limit") setAi("limit");
        if (why.fields.question) { setFieldError(why.fields.question); box.current?.focus(); }
        else setFailure(why);
      }
    } finally {
      clearTimeout(slow);
      clearTimeout(tooLong);
      current.current = null;
      setAsking(null);
    }
  }

  const connections = modules.find((module) => module.name === "connections" && module.enabled);
  const nothingHere = body.ready.length === 0;
  const free = body.ready.map(({ id: ready, label }): Question => ({ label, free: true, ask: () => void ask(label, ready) }));
  const examples = ai === "on" ? body.examples.map((label): Question => ({ label, free: false, ask: () => void ask(label) })) : [];
  // Mostly the ones that always work, and a few that show what can be typed. Whatever is missing on one side, the other fills up.
  const typed = Math.min(examples.length, Math.max(FIRST_EXAMPLES, FIRST_QUESTIONS - free.length));
  const first = [...free.slice(0, FIRST_QUESTIONS - typed), ...examples.slice(0, typed)];
  const rest = [...free, ...examples].filter((item) => !first.includes(item));
  return (
    <div className="ask">
      {nothingHere && (
        <Empty title="Nothing to ask about yet" action={isOwner && <div className="actions">{connections && <Link className="button main" to="/m/connections">Connect a tool</Link>}{!sampleLoaded && <Link className={`button ${connections ? "" : "main"}`} to="/settings#sample">Try it with sample data</Link>}</div>}>
          Answers come from your own numbers, calls and approved facts. {isOwner ? "Connect a tool first." : "Ask an owner to connect a tool."}
        </Empty>
      )}
      {!nothingHere && ai !== "on" && <LateNote title={HOW[ai][0]}>{HOW[ai][1]}</LateNote>}
      {!nothingHere && ai === "on" && (
        <form className="ask-form" noValidate onSubmit={(event) => { event.preventDefault(); void ask(text); }}>
          <div className="field">
            <label htmlFor={id}>Your question</label>
            <textarea
              ref={box} id={id} name="question" rows={2} maxLength={500} value={text} autoComplete="off"
              aria-describedby={`${id}-hint${fieldError ? ` ${id}-error` : ""}`} aria-invalid={fieldError ? true : undefined}
              onChange={(event) => setText(event.target.value)}
              // Enter sends, as in a chat. Shift and Enter makes a new line. While a word is still being composed, Enter only picks it.
              onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form!.requestSubmit(); } }}
            />
            {fieldError && <p id={`${id}-error`} className="field-error">{fieldError}</p>}
            <p id={`${id}-hint`} className="hint">Press Enter to ask. One question at a time works best: earlier answers aren't remembered.</p>
          </div>
          <div className="actions"><Button type="submit" kind="main" busy={asking !== null} busyLabel="Looking it up…">Ask</Button></div>
        </form>
      )}

      <div ref={problem}>{failure && <ErrorNote failure={failure} />}</div>
      <div role="status">
        {asking && (
          <div className="asking">
            <p><strong>{asking.text}</strong></p>
            <p className="muted">{asking.found ? "This is what we looked up. The AI is still checking that it answers your question, and writing it out." : asking.slow ? "Still working. The AI is slower than usual." : "Looking it up…"}</p>
          </div>
        )}
      </div>
      {/* Outside the status above, so that a screen reader isn't read the same numbers twice. */}
      {asking?.found && <div className="answer early"><AnswerBody answer={asking.found} /></div>}
      {asking && <Button onClick={asking.stop}>Stop</Button>}
      {answers.map((given, i) => <Shown key={given.key} given={given} newest={i === 0} onSaved={() => void saved.reload()} />)}

      {!nothingHere && (
        <Section title="Good questions to start with" note={examples.length > 0 ? "The ones marked “No AI” always work. The others use a little AI." : "These use no AI. They always work."}>
          <Questions items={first} mark={examples.length > 0} />
          {rest.length > 0 && (
            <details className="more">
              <summary>More questions</summary>
              <Questions items={rest} mark={examples.length > 0} />
            </details>
          )}
        </Section>
      )}
      <Section id="saved" title="Saved answers" note="Only you see these. An answer keeps the numbers of the day you asked.">
        <Load from={saved} name="your saved answers" rows={2}>
          {({ answers: kept }) => kept.length === 0 ? <p className="muted">Nothing saved yet. Use "Save" under an answer to keep it.</p> : <ul className="kept">{kept.map((item) => <Kept key={item.id} item={item} onGone={() => void saved.reload()} />)}</ul>}
        </Load>
      </Section>
    </div>
  );
}

type Question = { label: string; free: boolean; ask: () => void };
const Questions = ({ items, mark }: { items: Question[]; mark: boolean }) => (
  <ul className="questions">{items.map((item) => <li key={item.label}><button type="button" className="as-link" onClick={item.ask}>{item.label}</button>{mark && item.free && <> <span className="no-ai">No AI</span></>}</li>)}</ul>
);

/** A fresh answer. Focus moves to its question, so a screen reader starts reading there. */
function Shown({ given, newest, onSaved }: { given: Given; newest: boolean; onSaved: () => void }) {
  const { answer, sealed } = given;
  const heading = useRef<HTMLHeadingElement>(null);
  const [saved, setSaved] = useState(false);
  const { busy, failure, run } = useAction();
  const { say } = useSignedIn();
  const headingId = useId();
  useEffect(() => { if (newest) heading.current?.focus(); }, [newest]);
  const worthKeeping = answer.kind === "answer" || answer.kind === "plain";
  return (
    <article className="answer" aria-labelledby={headingId}>
      <h2 id={headingId} ref={heading} tabIndex={-1}>{answer.question}</h2>
      <AnswerBody answer={answer} />
      {failure && <ErrorNote failure={failure} />}
      {worthKeeping && (
        <div className="actions">
          {saved
            ? <p className="muted" role="status">Saved. It's in the list below.</p>
            : <Button busy={busy} busyLabel="Saving…" onClick={() => void run(() => call("saveAnswer", { body: { sealed } })).then((ok) => { if (ok) { setSaved(true); onSaved(); } })}>Save</Button>}
          <Copy answer={answer} say={say} />
        </div>
      )}
    </article>
  );
}

function AnswerBody({ answer }: { answer: Answer }) {
  const { modules } = useSignedIn();
  // A page that is switched off, or closed to this role, gets no link.
  const opens = (link: string | null) => (link !== null && modules.some((module) => module.enabled && link.startsWith(`/m/${module.name}?`)) ? link : null);
  const sources = answer.sources.map((source) => ({ ...source, link: opens(source.link) }));
  const links = new Map(sources.map((source) => [source.id, source]));
  const order = new Map(answer.sources.map((source, i) => [source.id, i + 1]));
  const part = ({ kind, text, source }: Answer["lines"][number][number], i: number): ReactNode => {
    if (kind === "text") return <Fragment key={i}>{text}</Fragment>;
    const from = source === null ? undefined : links.get(source);
    const mark = source !== null && order.has(source) ? <sup aria-hidden="true">{order.get(source)}</sup> : null;
    const shown = kind === "quote" ? <q>{text}</q> : kind === "number" ? <strong>{text}</strong> : text;
    return <Fragment key={i}>{from?.link ? <Link to={from.link} title={from.label}>{shown}</Link> : shown}{mark}</Fragment>;
  };
  const stopped = answer.kind === "not_found" || answer.kind === "refused";
  // Several plain lines are a list. The AI's sentences are one text.
  const list = answer.kind === "plain" && answer.lines.length > 1;
  return (
    <>
      {list ? <ul className="answer-lines">{answer.lines.map((line, i) => <li key={i}>{line.map(part)}</li>)}</ul> : <div className="answer-text">{answer.lines.map((line, i) => <p key={i}>{line.map(part)}</p>)}</div>}
      {stopped && answer.next && <p>{answer.next}</p>}
      {answer.notes.length > 0 && <ul className="notes">{answer.notes.map((note) => <li key={note}>{note}</li>)}</ul>}
      {answer.table && (
        <details>
          <summary>{answer.table.title}</summary>
          <div className="scroll">
            <table className="table">
              <thead><tr><th scope="col">Week</th><th scope="col" className="num">Value</th></tr></thead>
              <tbody>{answer.table.rows.map((row) => <tr key={row.label}><th scope="row">{row.label}</th><td className="num">{row.value}</td></tr>)}</tbody>
            </table>
          </div>
        </details>
      )}
      {answer.sources.length > 0 && (
        <div className="sources">
          <h3>Where this comes from</h3>
          <ol>
            {sources.map((source) => (
              <li key={source.id}>
                {source.link ? <Link to={source.link}>{source.label}</Link> : <span>{source.label}</span>}
                {source.detail && <span className="muted">{source.detail}</span>}
              </li>
            ))}
          </ol>
        </div>
      )}
      {answer.sample && !stopped && <p className="muted">Sample data was loaded, so this can include the made-up company.</p>}
    </>
  );
}

/** Plain text, with the sources under it, so that a pasted number keeps its origin. */
function asText({ question, lines, notes, sources, sample }: Answer): string {
  return [
    question, "", ...lines.map((line) => line.map((part) => (part.kind === "quote" ? `"${part.text}"` : part.text)).join("")),
    ...(notes.length > 0 ? ["", ...notes] : []),
    ...(sources.length > 0 ? ["", "Sources:", ...sources.map((source) => `- ${source.label}${source.link ? `: ${location.origin}${source.link}` : ""}`)] : []),
    ...(sample ? ["", "Sample data was loaded, so this can include the made-up company."] : []),
  ].join("\n");
}
function Copy({ answer, say }: { answer: Answer; say: (message: string) => void }) {
  const { busy, failure, run } = useAction();
  return (
    <>
      <Button
        busy={busy} busyLabel="Copying…"
        onClick={() => void run(async () => {
          try {
            await navigator.clipboard.writeText(asText(answer));
          } catch {
            throw new ApiFailure("copy_blocked", "Your browser didn't let us copy.", "Select the text and copy it yourself.");
          }
          say("Copied, with its sources.");
        })}
      >
        Copy
      </Button>
      {failure && <ErrorNote failure={failure} />}
    </>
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
            <Copy answer={answer} say={say} />
            {canWrite && <Link className="button" to={`/m/write?answer=${encodeURIComponent(item.id)}`}>Turn into a draft</Link>}
            <Button onClick={() => setAsking(true)} label={`Delete the answer to: ${answer.question}`}>Delete</Button>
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
