// A file, from choosing it to what came in: pick, check the columns, import.
import { Fragment, useEffect, useId, useState, type ReactNode } from "react";
import type { Returns } from "../../core/contract.ts";
import { ApiFailure, call, checkFields } from "../../web/api.ts";
import { Field, Form, SelectField } from "../../web/form.tsx";
import { bytes, number, plural } from "../../web/format.ts";
import { Button, LateNote, Tag } from "../../web/parts.tsx";
import { useSignedIn } from "../../web/session.tsx";
import { Shares, Step } from "./connect.tsx";
import type { ToolShown } from "./output.ts";
import { RejectedRows } from "./rejected.tsx";

type Read = Returns<"uploadFile">;
/** What a file and a sheet both say about their columns. */
type Columns = Pick<Read, "columns" | "examples" | "match" | "fixed">;
type Kind = ToolShown["uploads"][number];
type Props = { tool: ToolShown; refresh: () => Promise<void>; wait: (on: boolean) => void; onClose: () => void };

export function Upload({ tool, refresh, wait, onClose }: Props) {
  const [kind, setKind] = useState<Kind>(tool.uploads[0]!);
  const [read, setRead] = useState<(Read & { id: string }) | null>(null);
  /** The newest run before this import, so that the result shown is its own. */
  const [before, setBefore] = useState<{ sync: string | null } | null>(null);

  if (before) {
    return <Result tool={tool} kind={kind} before={before.sync} wait={wait} onClose={onClose} again={tool.uploads.length > 1 ? () => { setBefore(null); setRead(null); } : undefined} />;
  }
  if (read) {
    return <Match key={read.fileId} kind={kind} file={read} rows={read.rows} back={() => setRead(null)} onImport={async (match, fixed) => {
      const sync = tool.connection?.sync?.id ?? null;
      await call("importFile", { params: { id: read.id }, body: { fileId: read.fileId, object: kind.object, match, fixed } });
      await refresh();
      setBefore({ sync });
    }} />;
  }
  return <Pick tool={tool} kind={kind} setKind={setKind} onClose={onClose} onFile={async (file) => {
    // Until something is imported, whatever is in use now stays in use.
    const ready = tool.connection && (tool.connection.route === "csv" && tool.connection.state !== "disconnected");
    const id = ready ? tool.connection!.id : (await call("connect", { body: { kind: tool.kind, route: "csv" } })).id;
    setRead({ ...(await call("uploadFile", { params: { id }, query: { object: kind.object }, file })), id });
    if (!ready) await refresh();
  }} />;
}

function Pick({ tool, kind, setKind, onFile, onClose }: { tool: ToolShown; kind: Kind; setKind: (kind: Kind) => void; onFile: (file: File) => Promise<void>; onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [over, setOver] = useState(false);
  const id = useId();
  const needed = kind.columns.filter((column) => column.required).map((column) => column.label);
  const has = (object: string) => tool.uploads.some((upload) => upload.object === object);
  return (
    <Step title="Choose a file">
      <Form submit="Continue" busyLabel="Reading the file…" onCancel={onClose} onSubmit={async () => {
        if (!file) throw new ApiFailure("no_file", "No file is chosen yet.", "Choose a file that ends in .csv, then continue.");
        await onFile(file);
      }}>
        {tool.uploads.length > 1 && (
          <fieldset className="field">
            <legend>What is in it?</legend>
            {tool.uploads.map((upload) => <label key={upload.object} className="check"><input type="radio" name="object" value={upload.object} checked={upload.object === kind.object} onChange={() => setKind(upload)} />{upload.title}</label>)}
            {has("companies") && <p className="hint">Upload companies first, so that contacts and deals can find theirs.</p>}
          </fieldset>
        )}
        <div className={over ? "drop over" : "drop"} onDragOver={(event) => { event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(event) => {
          event.preventDefault();
          setOver(false);
          setFile(event.dataTransfer.files[0] ?? null);
        }}>
          <label htmlFor={id}>File to upload</label>
          <input id={id} type="file" accept=".csv,text/csv" aria-describedby={`${id}-hint`} onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
          <p id={`${id}-hint`} className="hint">Choose it, or drop it here. It has to be a CSV file, which any CRM, ad tool or spreadsheet can save.</p>
          {file && <p role="status">Ready: <strong>{file.name}</strong>, {bytes(file.size)}</p>}
        </div>
        {tool.connection?.sheet && <LateNote title="This ends reading your Google Sheet.">Groundroot forgets the key and the sheet. The numbers then change only when you upload a newer file. What came from the sheet stays.</LateNote>}
        <p>It needs {needed.length === 1 ? "a column" : "columns"} for {new Intl.ListFormat("en-US").format(needed.map((label) => label.toLowerCase()))}. The names can differ. You check that next.</p>
      </Form>
      <Shares tool={tool} route="csv" />
    </Step>
  );
}

/** Which column is which. A sheet is checked the same way as a file. */
export function Match({ kind, file, rows, from = "file", back, onImport }: { kind: Kind; file: Columns; rows?: number; from?: "file" | "sheet"; back: () => void; onImport: (match: Record<string, string>, fixed: Record<string, string>) => Promise<void> }) {
  const [match, setMatch] = useState(file.match);
  /** Our columns that have one answer for the whole file. */
  const [whole, setWhole] = useState<string[]>(Object.keys(file.fixed));
  const options = ({ required, perFile }: Kind["columns"][number]) => [{ value: "", label: required ? "Choose a column" : `Not in my ${from}` }, ...(perFile ? [{ value: WHOLE, label: `The whole ${from} is from…` }] : []), ...file.columns.map((name) => ({ value: name, label: name }))];
  const example = (name: string | undefined) => {
    if (!name) return null;
    const at = file.columns.indexOf(name);
    const values = [...new Set(file.examples.map((row) => row[at]).filter(Boolean))].slice(0, 3);
    return values.length > 0 ? `In your ${from}: ${values.join(", ")}` : "It's empty in the first rows.";
  };
  const draw = (column: Kind["columns"][number]) => (
    <Fragment key={column.name}>
      <SelectField name={column.name} label={column.required ? `${column.label} (needed)` : column.label} options={options(column)} value={whole.includes(column.name) ? WHOLE : match[column.name] ?? ""}
        onChange={(value) => {
          setWhole((old) => [...old.filter((name) => name !== column.name), ...(value === WHOLE ? [column.name] : [])]);
          setMatch((old) => ({ ...old, [column.name]: value === WHOLE ? "" : value }));
        }}
        hint={<>{column.help}{column.help && match[column.name] && <br />}{match[column.name] && <span className="example">{example(match[column.name])}</span>}</>} />
      {whole.includes(column.name) && <OneForAll column={column} from={from} last={file.fixed[column.name]} />}
    </Fragment>
  );
  // Matched at first or needed: shown. The rest waits behind one line.
  const shown = kind.columns.filter((column) => column.required || file.match[column.name] || file.fixed[column.name]);
  const rest = kind.columns.filter((column) => !shown.includes(column));
  return (
    <Step title="Check the columns" at={from === "sheet" ? 2 : 1}>
      <p>{rows !== undefined && `Your file has ${plural(rows, "row")}. `}This is how we read {rows === undefined ? `your ${from}` : "it"}. Fix any line that is wrong.</p>
      <Form submit={from === "sheet" ? "Save and load" : `Import ${kind.title.toLowerCase()}`} busyLabel={from === "sheet" ? "Checking every row…" : "Importing…"} onCancel={back} onSubmit={async (read) => {
        const fixed: Record<string, string> = {};
        const missing: Record<string, string> = {};
        for (const name of whole) {
          const picked = read(pickName(name));
          const field = picked === OTHER ? typedName(name) : pickName(name);
          const value = read(field).trim();
          if (value) fixed[name] = value;
          else missing[field] = picked === OTHER ? "Type the name." : "Pick one.";
        }
        if (Object.keys(missing).length > 0) throw checkFields(missing);
        await onImport(Object.fromEntries(Object.entries(match).filter(([, column]) => column !== "")), fixed);
      }}>
        {shown.map(draw)}
        {rest.length > 0 && <Rest count={rest.length} from={from} names={rest.map((column) => column.label)}>{rest.map(draw)}</Rest>}
      </Form>
    </Step>
  );
}

/** Not a heading: those never hold a line break. */
const WHOLE = "\nwhole file";
const OTHER = "\nother";
const pickName = (name: string) => `${name}-whole`;
const typedName = (name: string) => `${name}-typed`;

/** One answer for every row, for exports that never say it because it seems obvious there. */
function OneForAll({ column, from, last }: { column: Kind["columns"][number]; from: string; last?: string }) {
  const known = column.perFile!;
  const [picked, setPicked] = useState(!last ? "" : known.includes(last) ? last : OTHER);
  return (
    <div className="stack within">
      <SelectField name={pickName(column.name)} label={`The whole ${from} is from`} value={picked} onChange={setPicked} hint={last ? `This is what you said last time. Check that it's right for this ${from} too.` : undefined}
        options={[{ value: "", label: "Choose one" }, ...known.map((name) => ({ value: name, label: name })), { value: OTHER, label: "Other" }]} />
      {picked === OTHER && <Field name={typedName(column.name)} label="Its name" defaultValue={last && !known.includes(last) ? last : ""} maxLength={100} hint="Write it the same way each time, so that its numbers stay together." />}
    </div>
  );
}

const Rest = ({ count, from, names, children }: { count: number; from: string; names: string[]; children: ReactNode }) => (
  <details className="more">
    <summary>{plural(count, "more column")} you can add</summary>
    <div className="stack"><p className="muted">We didn't find these in your {from}: {names.join(", ")}.</p>{children}</div>
  </details>
);

function Result({ tool, kind, before, wait, onClose, again }: { tool: ToolShown; kind: Kind; before: string | null; wait: (on: boolean) => void; onClose: () => void; again?: () => void }) {
  const { say } = useSignedIn();
  const sync = tool.connection?.sync ?? null;
  const done = sync !== null && sync.id !== before && sync.status !== "running";
  useEffect(() => {
    wait(!done);
    return () => wait(false);
  }, [done, wait]);
  if (!done) {
    return (
      <Step title="Reading your file" at={2}>
        <p role="status">This takes a few seconds to a few minutes. You can close this and carry on. It finishes by itself.</p>
        <div className="actions"><Button onClick={() => { say("Your file is being read. You can use Groundroot meanwhile."); onClose(); }}>Close</Button></div>
      </Step>
    );
  }
  return (
    <Step key="done" at={2} title={sync.status === "failed" ? "The file didn't come in" : sync.rowsSkipped > 0 ? sync.rowsIn === 0 ? "No row could be used" : "Part of it came in" : "Everything came in"}>
      {sync.status === "failed"
        ? <LateNote title="Nothing you had before is lost.">{sync.missing ?? "Upload the file again. If it keeps happening, open Health and note the error code."}</LateNote>
        : <p className="tool-state"><Tag tone="good">{kind.title}: {number(sync.rowsIn)} in</Tag>{sync.rowsSkipped > 0 && <Tag tone="warn">{number(sync.rowsSkipped)} left out</Tag>}</p>}
      {sync.status !== "ok" && <RejectedRows id={tool.connection!.id} />}
      <div className="actions">
        {again && <Button onClick={again}>Upload another file</Button>}
        <Button kind="main" onClick={onClose}>Done</Button>
      </div>
    </Step>
  );
}
