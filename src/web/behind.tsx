// What stands behind a number: its rows, a page at a time. Numbers and Reports share it.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import type { z } from "zod";
import type { rowsView } from "../core/contract.ts";
import { formatValue } from "../metrics/format.ts";
import { day, number, plural } from "./format.ts";
import { Icon } from "./icons.tsx";
import { Button, ErrorNote } from "./parts.tsx";
import { useAction, type Loaded } from "./use.ts";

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
/** Rows a page at a time. Asking for more keeps what is there, also when it fails. `first` comes with useLoad, so going back to rows shows them at once. */
export function Behinds({ first: loaded, more: from, unit }: { first: Loaded<Found>; more: (after: string) => Promise<Found>; unit: "count" | "money" | "rate" }) {
  // The pages below the first belong to one first page. When that one changed, they are too old.
  const [rest, setRest] = useState<{ of: Found; pages: Found[] } | null>(null);
  const { busy, failure, run } = useAction();
  const first = loaded.data;
  const pages = first ? [first, ...(rest?.of === first ? rest.pages : [])] : [];
  const next = pages.at(-1)?.next ?? undefined;
  const more = (after: string) => run(async () => { const page = await from(after); setRest((old) => ({ of: first!, pages: [...(old?.of === first ? old!.pages : []), page] })); });
  const rows = pages.flatMap((page) => page.rows);
  // A deal has no rate of its own. An email does.
  const valued = (unit !== "rate" || rows[0]?.kind === "day") && rows[0]?.kind !== "quote";
  if (!first) return loaded.failure ? <ErrorNote failure={loaded.failure} retry={() => void loaded.reload()} busy={loaded.busy} /> : <p role="status" className="muted">Loading the rows…</p>;
  if (rows.length === 0) return <p className="muted">There are no rows in these days.</p>;
  return (
    <>
      <p className="muted" role="status">{rows.length < first.total ? `Showing ${number(rows.length)} of ${plural(first.total, "row")}.` : plural(first.total, "row")}</p>
      <div className="scroll" tabIndex={0} role="region" aria-label="Rows">
        <table className="table">
          <thead><tr><th scope="col">{rows[0]!.kind === "deal" ? "Deal" : ["lead", "company", "signup"].includes(rows[0]!.kind) ? "Company" : rows[0]!.kind === "quote" ? "Quote" : "What"}</th><th scope="col">Day</th>{valued && <th scope="col" className="num">{unit === "money" ? "Value" : unit === "rate" ? "Rate" : "Count"}</th>}</tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className="wrap">{row.title}{row.detail && <span className="muted under">{row.detail}</span>}</td>
                <td>{day(row.on)}</td>
                {valued && <td className="num">{formatValue(row.value, unit, first.currency)}</td>}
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
