// How a review reads, for the team and behind a private link alike.
import type { ReactNode } from "react";
import type { z } from "zod";
import type { reviewFinding, reviewText } from "../../core/api/review.ts";
import { day, plural } from "../../web/format.ts";
import { Tag } from "../../web/parts.tsx";
import { type Target, Targets } from "../../web/targets.tsx";

type Shown = Omit<z.output<typeof reviewFinding>, "id">;
export type Reason = Shown["reasons"][number];

/** Numbers stand out, because the code put them there and not the AI. */
export const Words = ({ of }: { of: z.output<typeof reviewText> }) => of.map((part, i) => (part.kind === "number" ? <strong key={i}>{part.text}</strong> : part.text));

const GRADE = {
  shown: { word: "Shown in the numbers", tone: "strong" },
  said: { word: "Customers said it", tone: "good" },
  same_time: { word: "Happened at the same time", tone: "plain" },
} as const;
const BY = { channel: "By channel", campaign: "By campaign", segment: "By segment", deal: "By deal" };
const ARROW = { up: "↑", down: "↓", flat: "" };

export function Summary({ notes, summary }: Readonly<{ notes: string[]; summary: Shown["text"] }>) {
  return (
    <>
      {notes.length > 0 && <ul className="notes review-notes">{notes.map((note) => <li key={note}>{note}</li>)}</ul>}
      <p className="review-summary"><Words of={summary} /></p>
    </>
  );
}

export const ReviewTargets = ({ of, brain }: { of: readonly Target[]; brain: boolean }) => (of.length === 0 ? null : (
  <section className="sheet review-targets" aria-labelledby="review-targets">
    <h3 id="review-targets">Targets</h3>
    <p className="muted">As they stood at the end of this week.</p>
    <Targets of={of} brain={brain} />
  </section>
));

type Props = { finding: Shown; judge?: (reason: Reason) => ReactNode; children?: ReactNode };
export function FindingView({ finding, judge, children }: Props) {
  const { kind, title, direction, number, usual, before, change, text, next, where, splits, reasons, unknown } = finding;
  return (
    <li className="sheet finding">
      <h3>{title}</h3>
      {kind === "move" && number !== null && (
        <p className="finding-number">
          <span className="card-value"><span aria-hidden="true">{ARROW[direction]} </span>{number}</span>
          <span className="muted">{[change && `${change} usual`, usual && `usually ${usual}`, before && `${before} the week before`].filter(Boolean).join(" · ")}</span>
        </p>
      )}
      <p><Words of={text} /></p>
      {(where || reasons.length > 0 || unknown) && (
        <div className="finding-part">
          <h4>{kind === "move" ? "Where it sits, and what goes with it" : "What was said"}</h4>
          {where && <p>{where}</p>}
          {reasons.length > 0 && (
            <ul className="reasons">
              {reasons.map((reason) => (
                <li key={reason.id}>
                  <Tag tone={GRADE[reason.grade].tone}>{GRADE[reason.grade].word}</Tag>
                  <p>{reason.text}</p>
                  {reason.quotes.map((quote, i) => (
                    <figure key={i}><blockquote>{quote.text}</blockquote><figcaption className="muted">{quote.company}{quote.on && `, ${day(quote.on)}`}</figcaption></figure>
                  ))}
                  {reason.hidden > 0 && <p className="muted">{plural(reason.hidden, "quote")} not shown here: not cleared for you to read, or deleted since.</p>}
                  {judge?.(reason)}
                </li>
              ))}
            </ul>
          )}
          {unknown && <p>{unknown}</p>}
        </div>
      )}
      <div className="finding-part decide"><h4>What to decide or check</h4><p><Words of={next} /></p></div>
      {splits.length > 0 && (
        <details className="more">
          <summary>The parts of {title.toLowerCase()}</summary>
          <div className="stack">{splits.map((split) => <Split key={split.by} split={split} />)}</div>
        </details>
      )}
      {children}
    </li>
  );
}

function Split({ split: { by, rows, total } }: { split: Shown["splits"][number] }) {
  const compared = total.usual !== null;
  const cells = (row: typeof total) => <><td className="num">{row.value}</td>{compared && <><td className="num">{row.usual}</td><td className="num">{row.difference}</td></>}</>;
  return (
    <div className="scroll" tabIndex={0} role="region" aria-label={BY[by]}>
      <table className="table">
        <thead><tr><th scope="col">{BY[by]}</th><th scope="col" className="num">This week</th>{compared && <><th scope="col" className="num">Usual</th><th scope="col" className="num">Difference</th></>}</tr></thead>
        <tbody>{rows.map((row, i) => <tr key={i}><th scope="row">{row.label}</th>{cells(row)}</tr>)}</tbody>
        <tfoot><tr><th scope="row">{total.label}</th>{cells(total)}</tr></tfoot>
      </table>
    </div>
  );
}
