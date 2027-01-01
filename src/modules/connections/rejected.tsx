import { number, plural } from "../../web/format.ts";
import { Button, Dialog, Load } from "../../web/parts.tsx";
import { useLoad } from "../../web/use.ts";

/** The rows of a file that were left out or came in without a detail, each with the reason. */
export function RejectedRows({ id, sheet = false }: { id: string; sheet?: boolean }) {
  const list = useLoad("rejectedRows", { params: { id } });
  return (
    <Load from={list} name="the rows" rows={2}>
      {({ rows, more }) => rows.length === 0 ? <p>Every row came in as it is.</p> : (
        <>
          <div className="scroll rejected" role="region" aria-label="Rows to look at" tabIndex={0}>
            <table className="table">
              <thead><tr><th scope="col">Row</th><th scope="col">What happened</th></tr></thead>
              <tbody>{rows.map((row, i) => <tr key={i}><td>{row.ref}</td><td>{row.why}</td></tr>)}</tbody>
            </table>
          </div>
          {more > 0 && <p className="muted">And {plural(more, "more row")}. These are the first {number(rows.length)}.</p>}
          <p>{sheet ? "Fix them in the Google Sheet, then press Sync now." : "Fix them in the file, then upload it again."} Rows that already came in are updated, never doubled.</p>
        </>
      )}
    </Load>
  );
}

export function Rejected({ id, sheet, onClose }: { id: string; sheet: boolean; onClose: () => void }) {
  return (
    <Dialog title="Rows to look at" onClose={onClose}>
      <div className="stack">
        <RejectedRows id={id} sheet={sheet} />
        <div className="actions"><Button onClick={onClose}>Close</Button></div>
      </div>
    </Dialog>
  );
}
