// What stands behind a number: its rows, a page at a time. Numbers and Reports share it.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import type { z } from "zod";
import type { rowsView } from "../core/contract.ts";
import { formatValue } from "../metrics/format.ts";
import { day, number, plural } from "./format.ts";
import { Icon } from "./icons.tsx";
import { Button, ErrorNote } from "./parts.tsx";
import { useAction } from "./use.ts";

export function List({ notes }: { notes: string[] }) {
  return notes.length === 0 ? null : <ul className="notes">{notes.map((note) => <li key={note}>{note}</li>)}</ul>;
}

/** Takes focus when it opens, so a keyboard or screen reader lands on what was asked for. */
export function Detail({ title, back, to, children }: { title: string; back: string; /** What the way back leads to. */ to: string; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); window.scrollTo(0, 0); }, [title]);
  return (
    <div className="stack detail">
      <p><Link className="back" to={back}><Icon name="back" size={16} />Back to {to}</Link></p>
      <h2 ref={heading} tabIndex={-1}>{title}</h2>
      {children}
    </div>
  );
}

type Found = Pick<z.output<typeof rowsView>, "rows" | "total" | "next" | "currency">;
/** Rows a page at a time. Asking for more keeps what is there, also when it fails. */
export function Behinds({ from, unit }: { from: (after?: string) => Promise<Found>; unit: "count" | "money" | "rate" }) {
  const [pages, setPages] = useState<Found[]>([]);
  const { busy, failure, run } = useAction();
  const next = pages.at(-1)?.next ?? undefined;
  const more = (after?: string) => run(async () => { const page = await from(after); setPages((old) => (after ? [...old, page] : [page])); });
  useEffect(() => { void more(); }, []); // Another number or part is another component, by its key.
  const rows = pages.flatMap((page) => page.rows);
  const [first] = pages;
  if (!first) return failure ? <ErrorNote failure={failure} retry={() => void more()} busy={busy} /> : <p role="status" className="muted">Loading the rows…</p>;
  if (rows.length === 0) return <p className="muted">There are no rows in these days.</p>;
  return (
    <>
      <p className="muted" role="status">{rows.length < first.total ? `Showing ${number(rows.length)} of ${plural(first.total, "row")}.` : plural(first.total, "row")}</p>
      <div className="scroll" tabIndex={0} role="region" aria-label="Rows">
        <table className="table">
          <thead><tr><th scope="col">{rows[0]!.kind === "deal" ? "Deal" : ["lead", "company", "signup"].includes(rows[0]!.kind) ? "Company" : "What"}</th><th scope="col">Day</th>{unit !== "rate" && <th scope="col" className="num">{unit === "money" ? "Value" : "Count"}</th>}</tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className="wrap">{row.title}{row.detail && <span className="muted under">{row.detail}</span>}</td>
                <td>{day(row.on)}</td>
                {unit !== "rate" && <td className="num">{formatValue(row.value, unit, first.currency)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {failure && <ErrorNote failure={failure} />}
      {next && <div className="actions"><Button onClick={() => void more(next)} busy={busy} busyLabel="Loading…">Show more</Button></div>}
    </>
  );
}
