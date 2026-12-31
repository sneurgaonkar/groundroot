// How an answer looks: its lines, where each value comes from and what was looked at. Everything is plain text, so nothing in it can be a picture or a page of its own.
import { Fragment, type ReactNode } from "react";
import { Link } from "react-router";
import type { Returns } from "../../core/contract.ts";
import { ApiFailure } from "../../web/api.ts";
import { Icon } from "../../web/icons.tsx";
import { Button, ErrorNote } from "../../web/parts.tsx";
import { useOpenLink, useSignedIn } from "../../web/session.tsx";
import { useAction } from "../../web/use.ts";

export type Turn = Returns<"chat">["turns"][number];
export type Answer = Turn["answer"];

export function AnswerBody({ answer }: { answer: Answer }) {
  const opens = useOpenLink();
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
      {answer.page?.draft && opens(answer.page.link) && <p><Link className="button main" to={answer.page.link}>{`Start with "${answer.page.title}"`}</Link></p>}
      {answer.page && !answer.page.draft && opens(answer.page.link) && <p>The page most likely to have something on it: <Link to={answer.page.link}>{answer.page.title}</Link>. <span className="muted">{answer.page.description}</span></p>}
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
export function Copy({ answer }: { answer: Answer }) {
  const { say } = useSignedIn();
  const { busy, failure, run } = useAction();
  return (
    <>
      <Button
        kind="quiet" busy={busy} busyLabel="Copying…"
        onClick={() => void run(async () => {
          try {
            await navigator.clipboard.writeText(asText(answer));
          } catch {
            throw new ApiFailure("copy_blocked", "Your browser didn't let us copy.", "Select the text and copy it yourself.");
          }
          say("Copied, with its sources.");
        })}
      >
        <Icon name="copy" size={16} />Copy
      </Button>
      {failure && <ErrorNote failure={failure} />}
    </>
  );
}

/** Which pages were looked at, also when nothing was found there. */
export function Looked({ looked }: { looked: Turn["looked"] }) {
  const opens = useOpenLink();
  if (looked.length === 0) return null;
  return (
    <details className="looked">
      <summary>What I looked at</summary>
      <ul className="notes">{looked.map(({ what, link }) => <li key={what + link}>{opens(link) ? <Link to={link!}>{what}</Link> : what}</li>)}</ul>
    </details>
  );
}

const DRAFTS = [["cold-email", "an email"], ["linkedin-post", "a post"], ["objection-answers", "talking points"]] as const;
/** Starts a draft in Write from this answer. Only what is approved goes along, so without a fact or a quote there is nothing to start from. */
export function DraftLinks({ id, answer }: { id: string; answer: Answer }) {
  const { person, modules } = useSignedIn();
  const has = answer.lines.flat().some((part) => part.kind === "fact" || part.kind === "quote");
  if (!has || person.role === "reader" || !modules.some((module) => module.name === "write")) return null;
  return <p className="draft-links">Draft from this: {DRAFTS.map(([recipe, what], i) => <Fragment key={recipe}>{i > 0 && ", "}<Link to={`/m/write?${new URLSearchParams({ recipe, answer: id })}`}>{what}</Link></Fragment>)}</p>;
}
