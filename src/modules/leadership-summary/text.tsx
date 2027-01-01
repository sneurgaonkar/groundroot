// How a summary reads, for its owners, behind a private link and on paper alike.
import type { ReactNode } from "react";
import { Link } from "react-router";
import type { Returns } from "../../core/contract.ts";
import { day, days } from "../../web/format.ts";
import { Targets } from "../../web/targets.tsx";

type Of = Pick<Returns<"sharedSummary">, "sample" | "period" | "notes" | "sections" | "numbers" | "targets">;
type Section = Of["sections"][number];
type Props = { of: Of; frozenOn: string; /** Whether a target leads to its fact in the Brain. */ brain?: boolean; /** What an owner can do with one part. */ act?: (section: Section) => ReactNode };

const Shown = ({ text, to, about }: { text: string; to: string | null; about?: string }) => (to ? <Link to={to} aria-label={about ? `${about}: ${text}` : undefined}>{text}</Link> : <strong>{text}</strong>);

export function SummaryText({ of: { sample, period, notes, sections, numbers, targets }, frozenOn, brain = false, act }: Props) {
  return (
    <>
      <p className="muted frozen">The numbers are from {days(period)}. They were frozen on {day(frozenOn)} and don't change anymore. "Before" is the four weeks before those.</p>
      {sample && <p><strong>These are the numbers of the made-up sample company.</strong></p>}
      {notes.length > 0 && <ul className="notes review-notes">{notes.map((note) => <li key={note}>{note}</li>)}</ul>}
      {sections.map((section) => (
        <section key={section.id} aria-labelledby={`part-${section.id}`}>
          <h3 id={`part-${section.id}`}>{section.title}</h3>
          <div>
          {section.lines.length === 0 ? <p className="muted">Nobody has written this yet.</p> : (
            <ul>{section.lines.map((line, i) => <li key={i}>{line.map((piece, n) => (piece.kind === "number" ? <Shown key={n} {...piece} /> : piece.text))}</li>)}</ul>
          )}
          {act?.(section)}
          </div>
        </section>
      ))}
      {targets.length > 0 && (
        <section aria-labelledby="part-targets">
          <h3 id="part-targets">Targets</h3>
          <div><p className="muted">As they stood on {day(period.to)}.</p><Targets of={targets} brain={brain} /></div>
        </section>
      )}
      {numbers.length > 0 && (
        <section className="all-numbers" aria-labelledby="part-numbers">
          <h3 id="part-numbers">The numbers</h3>
          <div className="scroll" tabIndex={0} role="group" aria-label="The numbers">
            <table className="table">
              <thead><tr><th scope="col">Number</th><th scope="col">Report</th><th scope="col" className="num">Now</th><th scope="col" className="num">Before</th><th scope="col">Against usual</th></tr></thead>
              <tbody>{numbers.map(({ report, title, value, before, say, to }) => <tr key={`${report}-${title}`}><th scope="row">{title}</th><td>{report}</td><td className="num"><Shown text={value} to={to} about={title} /></td><td className="num">{before ?? "–"}</td><td className="wrap">{say}</td></tr>)}</tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
